/* One moving selection per row. Existing controls still own all state and input. */
(() => {
    'use strict';
    const selector = [
        ['#burnaby-mobile-dock', 'button[aria-current]:not([hidden])'],
        ['#desktop-nav nav', 'button[aria-current]:not([hidden])'],
        ['[id^="match-view-team-a"], [id^="fixtures-view-team-a"], [id^="setup-view-team-a"]',
            'button.bg-emerald-600:not(:disabled)', true],
        ['nav[aria-label="Fixture Tabs"]', 'button.border-emerald-500:not(:disabled)']
    ];
    const rows = [];
    let frame = 0;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const geometry = ({x,y,w,h}) => ({
        transform: `translate3d(${x}px, ${y}px, 0)`,
        width: `${w}px`, height: `${h}px`
    });

    function update({group, active, pill, state}) {
        const selected = group.querySelector(active);
        const bounds = group.getBoundingClientRect();
        const target = selected?.getBoundingClientRect();
        if (!bounds.width || !target?.width || !target.height) {
            state.animation?.cancel();
            state.target = null;
            pill.hidden = true;
            delete group.dataset.movingGlass;
            return;
        }
        const originX = bounds.left + group.clientLeft, originY = bounds.top + group.clientTop;
        const next = {x:target.left-originX, y:target.top-originY, w:target.width, h:target.height};
        const changed = state.target !== selected;
        if (!pill.hidden && !changed && state.rect && Object.keys(next).every(k => Math.abs(next[k]-state.rect[k])<.1)) return;
        const prior = pill.hidden ? null : pill.getBoundingClientRect();
        const old = prior ? {x:prior.left-originX, y:prior.top-originY, w:prior.width, h:prior.height} : null;
        state.animation?.cancel();
        pill.hidden = false;
        group.dataset.movingGlass = '';
        Object.assign(pill.style, geometry(next));
        state.target = selected;
        state.rect = next;
        if (!changed || !old || reduced.matches || typeof pill.animate !== 'function') return;

        const extra = Math.min(13, Math.abs(next.x - old.x) * .15);
        const stretch = {x:(old.x+next.x)/2-extra/2, y:(old.y+next.y)/2,
            w:(old.w+next.w)/2+extra, h:Math.max(old.h,next.h)};
        state.animation = pill.animate([geometry(old), {...geometry(stretch), offset:.39}, geometry(next)],
            {duration:325,easing:'cubic-bezier(.18,.72,.24,1)'});
    }

    function sync() {
        if (frame) return;
        frame = requestAnimationFrame(() => {
            frame = 0;
            rows.forEach(update);
        });
    }

    const observer = new MutationObserver(sync);
    const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
    for (const [query, active, useParent] of selector) {
        for (const node of document.querySelectorAll(query)) {
            const group = useParent ? node.parentElement : node;
            if (!group || rows.some(row => row.group === group)) continue;
            const pill = document.createElement('span');
            pill.className = 'sliding-glass-indicator';
            pill.setAttribute('aria-hidden','true');
            pill.hidden = true;
            group.prepend(pill);
            rows.push({group,active,pill,state:{}});
            // Only observe control state, never our own layout writes.
            group.querySelectorAll('button').forEach(button => observer.observe(button, {
                attributes:true,attributeFilter:['aria-current','class','disabled','hidden','style']
            }));
            resize?.observe(group);
        }
    }
    window.addEventListener('resize',sync);
    if (typeof reduced.addEventListener === 'function') reduced.addEventListener('change',sync);
    sync();
})();
