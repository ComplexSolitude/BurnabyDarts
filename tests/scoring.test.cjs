const {test}=require('node:test');
const a=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
const cut=(start,end)=>{const i=html.indexOf(start), j=html.indexOf(end,i+1);a(i>=0&&j>i);return html.slice(i,j)};
function harness(legsWon=0,legsLost=0){
  const game={type:'singles',playerIds:['a'],playerScores:[{}],legsWon,legsLost};
  const fixture={id:'fixture',status:'live',team:'B',seasonId:'season',activeGameIndex:0,games:[game]};
  const state={db:{},fixture,currentGameIndex:0,players:[{id:'a',name:'One',team:'B'},{id:'b',name:'Two',team:'B'},{id:'c',name:'Three',team:'B'}],seasons:[]};
  let remote=structuredClone(fixture), player={}, writes=0;
  const toasts=[], listeners={}, elements={};
  const cls={add(){},remove(){},toggle(){}};
  function el(id){return elements[id]??={classList:cls,value:'',addEventListener(_n,f){listeners[id]=f;}}}
  const ui={highCheckoutInput:el('high-checkout-input'),dotdModal:{overlay:{classList:cls}}};
  const doc=(...v)=>v.at(-1)??'auditDoc';
  const read=(ref)=>({id:ref,exists:()=>true,data:()=>structuredClone(ref==='fixture'?remote:{stats:player})});
  const ctx=vm.createContext({state,ui,doc,collection:(_db,x)=>x,serverTimestamp:()=>null,console:{log(){},error(){}},
    navigator:{userAgent:'test'},document:{getElementById:el,body:{classList:cls}},
    showToast:m=>toasts.push(m),render(){},switchTab(){},closeChangePlayersModal(){},
    PLAYERS_COLLECTION:'players',FIXTURES_COLLECTION:'fixtures',getDocFromServer:async ref=>read(ref),
    runTransaction:async(_db,fn)=>fn({get:async ref=>read(ref),set(){},update:(ref,value)=>{
      if(ref==='fixture'){remote={...remote,...structuredClone(value)};writes++;}
      else player=structuredClone(value.stats);
    }})
  });
  vm.runInContext(cut('        function scoreSnapshot(', '        async function addFine(')+cut('        let finishingMatch', '        // --- FIX ENDS HERE ---')+
    cut('        function addScoreEntry(', '        function renderScoreLists(')+cut('        async function saveChangedPlayers(', '        function removeFine(')+
    cut("            document.getElementById('log-hc-btn').addEventListener", "            ui.highCheckoutInput.addEventListener"),ctx);
  ctx.adoptLiveFixture(fixture);
  return {ctx,game,state,el,toasts,remote:()=>remote,stats:()=>player,writes:()=>writes,
    sync:()=>vm.runInContext('scoreQueue',ctx),checkout(v){ui.highCheckoutInput.value=String(v);listeners['log-hc-btn']();}};
}
test('checkout keeps the highest value, rejects impossible and decimal checkouts',async()=>{
  const h=harness();h.checkout(120);h.checkout(101);h.checkout(169);h.checkout(145.5);await h.sync();
  a.equal(h.remote().games[0].highCheckout,120);a.equal(h.writes(),1);
  a.equal(h.ctx.validHighCheckout(170),true);
});
test('incomplete game does not finalise and a completed game counts only once',async()=>{
  const h=harness();await h.ctx.finishMatch(null);
  a.equal(h.remote().status,'live');a.equal(h.stats().season,undefined);
  h.ctx.updateStat('legsWon',1);h.ctx.updateStat('legsLost',1);h.ctx.updateStat('legsWon',1);
  await h.ctx.finishMatch(null);await h.ctx.finishMatch(null);
  a.equal(h.remote().status,'finished');a.equal(h.stats().season.singles.gamesWon,1);
});
test('a newer score on another device is not overwritten',async()=>{
  const h=harness();h.remote().games[0].legsLost=1;
  h.ctx.updateStat('legsWon',1);a.equal(await h.sync(),false);a.equal(h.remote().games[0].legsLost,1);a.equal(h.writes(),0);
  await h.ctx.reloadSavedScores();h.ctx.updateStat('legsWon',1);a.equal(await h.sync(),true);
  a.equal(h.remote().games[0].legsLost,1);a.equal(h.remote().games[0].legsWon,1);
});
test('one-tap scores retain player attribution and undo only the last addition',async()=>{
  const h=harness();h.ctx.addScoreEntry('scores180',1);h.ctx.addScoreEntry('scores180',1);h.ctx.undoLastScore();
  await h.sync();
  a.equal(h.remote().games[0].playerScores[1].scores180,1);a.equal(h.remote().games[0].playerScores[0].scores180,undefined);
});
test('changing partners cannot wipe existing scores or fines',async()=>{
  const h=harness();h.game.type='doubles';h.game.playerIds=['a','b'];h.game.playerScores=[{scores180:1},{}];
  h.el('change-player-p1-input').value='One';h.el('change-player-p2-input').value='Three';
  await h.ctx.saveChangedPlayers();
  a.equal(h.game.playerScores[0].scores180,1);a.equal(h.game.playerIds[1],'b');a.equal(h.writes(),0);
});
