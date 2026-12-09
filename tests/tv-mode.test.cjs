const {test}=require('node:test');
const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
const cut=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i);assert(i>=0&&j>i);return html.slice(i,j)};
function harness(){
    const els=new Map();
    class El {constructor(tag){this.tag=tag;this.children=[];this.events={};this.textContent='';}
        appendChild(child){this.children.push(child);}
        replaceChildren(...nodes){this.children=nodes;}
        addEventListener(event,fn){this.events[event]=fn;}
        focus(){this.focused=true;}
        labels(){return [this.textContent,...this.children.flatMap(c=>c.labels())].filter(Boolean);}
    }
    const el=id=>{if(!els.has(id))els.set(id,new El('div'));return els.get(id);};
    const document=new El('document');document.createElement=tag=>new El(tag);document.getElementById=el;
    const state={players:[{id:'a',name:'Jake',nickname:'Fordy'},{id:'b',name:'Sam'},{id:'c',name:'Alex'}],allFixtures:[]};
    const main=new El('main');
    const ctx=vm.createContext({document,state,ui:{mainApp:main},window:new El('window'),navigator:{},Intl,Date});
    vm.runInContext(cut('        function oppositionSlotCount(', '        function canEditOppositionLineup(')+
        cut('        function getOppositionNames(', '        function mergeOppositionLineup(')+
        cut('        const tvDayFormatter', '        function renderOverallScore('),ctx);
    return {ctx,el,state,main};
}
const s=(title,id,legsWon,legsLost)=>({type:'singles',title,playerIds:[id],legsWon,legsLost});
const now=new Date('2026-12-09T20:00:00Z');
test('A and B show their own current game, lineups and scores side by side',()=>{
  const h=harness();
  h.state.allFixtures=[
    {team:'A',status:'live',oppositionName:'Kings Arms',activeGameIndex:1,games:[s('Singles 1','b',2,1),s('Singles 2','a',1,0)],oppositionLineup:{1:['Pat']}},
    {team:'B',status:'live',oppositionName:'The Swan',activeGameIndex:0,games:[{type:'doubles',title:'Doubles 1',playerIds:['b','c'],legsWon:0,legsLost:1}],oppositionLineup:{0:['Jordan','Lee']}}
  ];
  h.ctx.renderTvDisplay();
  const [a,b]=h.el('tv-team-panels').children;
  assert(a.labels().includes('Fordy'));assert(a.labels().includes('vs Pat'));assert(a.labels().includes('3 – 1'));
  assert(a.labels().includes('1 – 0 legs in this game'));assert(!a.labels().includes('Sam'));
  assert(b.labels().includes('Sam & Alex'));assert(b.labels().includes('vs Jordan & Lee'));
  assert(b.labels().includes('0 – 1 legs in this game'));assert(!b.labels().includes('Fordy'));
  assert.equal(h.el('tv-team-panels').children.length,2);
});
test('finished matches retain today’s result but do not pretend a game is still on',()=>{
  const h=harness(), f={team:'A',status:'finished',oppositionName:'Kings Arms',finishedAt:'2026-12-09T19:00:00Z',games:[s('Singles 1','a',2,1)]};
  const result=h.ctx.tvFixtureForTeam([f],'A',now);assert.equal(result.kind,'finished');
  const card=h.ctx.renderTvTeam('A',result);
  assert(card.labels().includes('Final result'));assert(card.labels().includes('2 – 1'));assert(!card.labels().includes('Fordy'));
  assert.equal(h.ctx.tvFixtureForTeam([f],'B',now).kind,'idle');
});
test('without a live match, show a scheduled opponent without an invented score',()=>{
  const h=harness(), f={team:'B',status:'scheduled',oppositionName:'The Swan',scheduledDate:'2026-12-09T19:00:00Z'};
  const result=h.ctx.tvFixtureForTeam([f],'B',now);assert.equal(result.kind,'scheduled');
  const card=h.ctx.renderTvTeam('B',result);assert(card.labels().includes('vs The Swan'));assert(!card.labels().includes('0 – 0'));
  assert.equal(h.ctx.tvFixtureForTeam([{...f,scheduledDate:'2026-12-08T19:00:00Z'}],'B',now).kind,'idle');
});
test('open and exit isolate TV controls; a cached feed is clearly identified',()=>{
  const h=harness();h.ctx.bindTvDisplay();
  h.el('open-tv-display').events.click();assert.equal(h.el('tv-display').hidden,false);assert.equal(h.main.inert,true);
  vm.runInContext("tvFeedState = 'cached'; renderTvDisplay();",h.ctx);
  assert.match(h.el('tv-feed-status').textContent,/last received scores/);
  h.el('tv-exit').events.click();assert.equal(h.el('tv-display').hidden,true);assert.equal(h.main.inert,false);
  assert.equal(h.el('open-tv-display').focused,true);
});
