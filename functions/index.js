const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

const SUMUP_API_KEY = defineSecret("SUMUP_API_KEY");
const MERCHANT_CODE = "MWPF6QTA";
const FINES_RETURN_URL = "https://burnabydarts.co.uk/payment-complete.html";

// --- Create a Hosted Checkout for a player's outstanding fine ---
exports.createFineCheckout = onCall(
  { secrets: [SUMUP_API_KEY], cors: true },
  async (request) => {
    const { playerId } = request.data;
    if (!playerId) {
      throw new HttpsError("invalid-argument", "playerId is required.");
    }

    // Read the fine total server-side (never trust an amount from the client)
    const playerSnap = await db.collection("players").doc(playerId).get();
    if (!playerSnap.exists) {
      throw new HttpsError("not-found", "Player not found.");
    }
    const stats = playerSnap.data().stats || {};
    const amountsBySeason = Object.fromEntries(Object.entries(stats)
      .map(([seasonId, season]) => [seasonId, season?.singles?.outstandingFines || 0])
      .filter(([, amount]) => Number.isSafeInteger(amount) && amount > 0));
    const totalPence = Object.values(amountsBySeason).reduce((sum, amount) => sum + amount, 0);

    if (totalPence <= 0) {
      throw new HttpsError("failed-precondition", "No outstanding fines.");
    }

    const reference = `fine_${playerId}_${Date.now()}`;
    const amountMajor = (totalPence / 100).toFixed(2);

    const resp = await fetch("https://api.sumup.com/v0.1/checkouts", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SUMUP_API_KEY.value()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        checkout_reference: reference,
        amount: Number(amountMajor),
        currency: "GBP",
        merchant_code: MERCHANT_CODE,
        description: "Darts fine payment",
        hosted_checkout: { enabled: true },
        redirect_url: FINES_RETURN_URL,
        return_url: "https://us-central1-darts-app-9e752.cloudfunctions.net/sumupWebhook",
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      console.error("SumUp checkout creation failed:", errText);
      throw new HttpsError("internal", "Could not create checkout.");
    }

    const checkout = await resp.json();

    // Remember which player this checkout is for, so the webhook can clear them
    await db.collection("pending_fine_payments").doc(checkout.id).set({
      playerId,
      amountPence: totalPence,
      amountsBySeason,
      reference,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });

    return { hostedCheckoutUrl: checkout.hosted_checkout_url };
  }
);

// --- Webhook: SumUp calls this when the checkout status changes ---
exports.sumupWebhook = onRequest(
  { secrets: [SUMUP_API_KEY] },
  async (req, res) => {
    try {
      console.log("Webhook received. Body:", JSON.stringify(req.body));
      const checkoutId = req.body?.id || req.body?.checkout_id;
      if (!checkoutId) {
        console.log("No checkout id found in body.");
        res.status(400).send("No checkout id.");
        return;
      }

      // Verify the real status with SumUp (don't trust the webhook body alone)
      const verify = await fetch(
        `https://api.sumup.com/v0.1/checkouts/${checkoutId}`,
        { headers: { Authorization: `Bearer ${SUMUP_API_KEY.value()}` } }
      );
      if (!verify.ok) throw new Error('Could not verify checkout with SumUp.');
      const checkout = await verify.json();
      if (checkout.status !== 'PAID') {
        res.status(200).send('Not paid; ignoring.');
        return;
      }

      const pendingRef = db.collection('pending_fine_payments').doc(checkoutId);
      const result = await db.runTransaction(async transaction => {
        const pendingSnap = await transaction.get(pendingRef);
        if (!pendingSnap.exists) return 'Already processed or unknown.';
        const pending = pendingSnap.data();
        if (checkout.checkout_reference !== pending.reference || checkout.currency !== 'GBP' ||
            Math.round(Number(checkout.amount) * 100) !== pending.amountPence) {
          throw new Error('Verified checkout does not match pending payment.');
        }
        const playerRef = db.collection('players').doc(pending.playerId);
        const playerSnap = await transaction.get(playerRef);
        if (!playerSnap.exists) throw new Error('Player not found for paid checkout.');
        const player = playerSnap.data();
        const stats = player.stats || {};
        let allocation = pending.amountsBySeason;
        if (!allocation) {
          // Old checkouts did not record season allocations. Never guess how to
          // credit one if the outstanding balance has changed since checkout.
          allocation = Object.fromEntries(Object.entries(stats)
            .map(([seasonId, season]) => [seasonId, season?.singles?.outstandingFines || 0])
            .filter(([, amount]) => Number.isSafeInteger(amount) && amount > 0));
          if (Object.values(allocation).reduce((sum, amount) => sum + amount, 0) !== pending.amountPence) {
            transaction.update(pendingRef, { needsReconciliation: true });
            return 'Paid; needs manual reconciliation.';
          }
        }
        const updates = {};
        let creditedPence = 0;
        for (const [seasonId, paidAmount] of Object.entries(allocation)) {
          const outstanding = stats[seasonId]?.singles?.outstandingFines || 0;
          const credited = Math.min(outstanding, paidAmount);
          if (credited > 0) {
            updates[`stats.${seasonId}.singles.outstandingFines`] = outstanding - credited;
            creditedPence += credited;
          }
        }
        if (Object.keys(updates).length) transaction.update(playerRef, updates);
        transaction.set(db.collection('audit_logs').doc(), {
          action: 'fines_payment_reconciled',
          targetPlayerId: pending.playerId,
          checkoutId,
          amountPence: pending.amountPence,
          creditedPence,
          needsReconciliation: creditedPence !== pending.amountPence,
          timestamp: admin.firestore.FieldValue.serverTimestamp(),
        });
        transaction.delete(pendingRef);
        return 'Payment reconciled.';
      });
      res.status(200).send(result);
    } catch (err) {
      console.error("Webhook error:", err);
      res.status(500).send("Webhook error.");
    }
  }
);