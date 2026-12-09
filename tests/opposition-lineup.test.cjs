const {test}=require('node:test');
const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
function code(a,b) {const start=html.indexOf(a),end=html.indexOf(b,start);assert(start>=0&&end>start);return html.slice(start,end);}
function harness(){
    const state={isLoggedIn:true,userRole:'member',userTeam:'B',db:{},players:[{id:'a',name:'Jake',team:'B'},{id:'b',name:'Sam',team:'B'}]};
    state.fixture={status:'live',id:'fixture',team:'B',games:[
        {type:'singles',title:'Singles 1',playerIds:['a'],legsWon:2,legsLost:1},
        {type:'doubles',title:'Doubles 1',playerIds:['a','b'],legsWon:1,legsLost:0}
    ]};
    let remote=structuredClone(state.fixture), patch;
    const els=new Map();
    class Element {
        constructor(tag){this.tag=tag;this.children=[];this.value='';this.dataset={};this.events={};this.textContent='';this.style={};}
        append(...els){this.children.push(...els);}
        appendChild(el){this.append(el);}
        replaceChildren(){this.children=[];}
        querySelectorAll(tag){return this.children.flatMap(c=>[...((tag==='[data-lineup-field]'?c.dataset.lineupField:c.tag===tag)?[c]:[]),...c.querySelectorAll(tag)]);}
        setAttribute(){}
        addEventListener(name,cb){this.events[name]=cb;}
    }
    const element=id=>{if(!els.has(id))els.set(id,new Element('div'));return els.get(id);};
    const document={createElement:tag=>new Element(tag),getElementById:element,activeElement:null};
    const ctx=vm.createContext({state,document,console:{error(){}},ui:{fixtureForm:element('fixture-setup-form')},FIXTURES_COLLECTION:'fixtures',doc:(_db,_c,id)=>id,
         runTransaction:async(_db,cb)=>cb({get:async()=>({exists:()=>true,data:()=>remote}),update:(id,data)=>{assert.equal(id,'fixture');patch=data;remote={...remote,...data};}})});
    vm.runInContext(code('        const lineupDrafts', '        function renderFixtureSetup()')+
        code('        function renderSpectatorGame(', '        function renderCurrentMatch()'),ctx);
    return {ctx,state,element,document,updated:()=>patch,
      setup:()=>ctx.renderMatchLineup(state.fixture),getFields:()=>element('fixture-setup-form').querySelectorAll('input').filter(input=>input.dataset.side==='opposition'),forms:()=>element('fixture-setup-form').children};
}
test('setup offers one singles name and two doubles names and retains drafts through a refresh',()=>{
    const h=harness();h.setup();const [single,first,second]=h.getFields();
    assert.equal(h.getFields().length,3);
    assert.equal(first.dataset.gameIndex,'1');assert.equal(second.dataset.slot,'1');
    single.value=' Nick ';single.events.input();h.setup();
    assert.equal(h.getFields()[0],single);assert.equal(single.value,' Nick ');
});
test('save writes only the opposition lineup, not Burnaby players, legs or scoring',async()=>{
    const h=harness();h.setup();const [single,first,second]=h.getFields();
    for(const [field,name] of [[single,' Riley '],[first,'Pat'],[second,'Lee']]){field.value=name;field.events.input();}
    await h.ctx.saveMatchLineup();
    assert.deepEqual(Object.keys(h.updated()),['oppositionLineup']);
    assert.deepEqual(JSON.parse(JSON.stringify(h.updated().oppositionLineup)),{0:['Riley'],1:['Pat','Lee']});
    assert.equal(h.element('match-lineup-status').textContent,'Lineup saved.');
});
test('spectator view shows names as text, preserves score and omits empty opposition',()=>{
    const h=harness(), game=h.state.fixture.games[1], node=h.document.createElement('div');
    const fixture={...h.state.fixture,oppositionLineup:{1:['Pat & Co','Lee']}};
    h.ctx.renderSpectatorGame(node,fixture,game,1);
    assert.equal(node.querySelectorAll('p')[1].textContent,'Jake & Sam vs Pat & Co & Lee');
    assert.equal(node.querySelectorAll('p')[2].textContent,'1 - 0');
    const unknown=h.document.createElement('div');
    h.ctx.renderSpectatorGame(unknown,h.state.fixture,game,1);
    assert.equal(unknown.querySelectorAll('p')[1].textContent,'Jake & Sam');
});
test('view-only users cannot edit the lineup',async()=>{
    const h=harness();h.setup();const [input]=h.getFields();input.value='Test';input.events.input();
    h.state.userRole='viewer';h.setup();await h.ctx.saveMatchLineup();
    assert(h.getFields().every(input=>input.disabled));assert.equal(h.updated(),undefined);
});

test('each singles or doubles row has Burnaby and opposition fields together',()=>{
    const h=harness();h.setup();const [singles,doubles]=h.forms();
    assert.deepEqual(singles.querySelectorAll('input').map(x=>x.dataset.side),['burnaby','opposition']);
    assert.deepEqual(doubles.querySelectorAll('input').map(x=>x.dataset.side),['burnaby','burnaby','opposition','opposition']);
});
test('same save can update both sides before a game without resetting another game',async()=>{
    const h=harness();h.state.fixture.games.push({type:'singles',title:'Singles 2',playerIds:[],playerScores:[],legsWon:0,legsLost:0});
    const fixture=h.state.fixture;
    const homeChanges=new Map([[2,{before:[],ids:['a']}]]);
    const patch=h.ctx.buildMatchLineupPatch(fixture,homeChanges,[{index:2,slot:0,value:'Riley'}]);
    assert.equal(patch.games[0],fixture.games[0]);assert.equal(patch.games[0].legsWon,2);
    assert.equal(patch.games[2].playerIds[0],'a');assert.equal(patch.oppositionLineup[2][0],'Riley');
    assert.throws(()=>h.ctx.buildMatchLineupPatch(fixture,new Map([[0,{before:['a'],ids:['b']}]]),[]),/once scores are entered/);
});
