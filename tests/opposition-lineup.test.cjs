const {test}=require('node:test');
const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
function code(a,b) {const start=html.indexOf(a),end=html.indexOf(b,start);assert(start>=0&&end>start);return html.slice(start,end);}
function harness(){
    const state={isLoggedIn:true,userRole:'member',userTeam:'B',db:{},players:[{id:'a',name:'Jake'},{id:'b',name:'Sam'}]};
    state.fixture={status:'live',id:'fixture',team:'B',games:[
        {type:'singles',title:'Singles 1',playerIds:['a'],legsWon:2,legsLost:1},
        {type:'doubles',title:'Doubles 1',playerIds:['a','b'],legsWon:1,legsLost:0}
    ]};
    let remote=structuredClone(state.fixture), patch;
    const els=new Map();
    class Element {
        constructor(tag){this.tag=tag;this.children=[];this.value='';this.dataset={};this.events={};this.textContent='';}
        append(...els){this.children.push(...els);}
        appendChild(el){this.append(el);}
        replaceChildren(){this.children=[];}
        querySelectorAll(tag){return this.children.flatMap(c=>[...(c.tag===tag?[c]:[]),...c.querySelectorAll(tag)]);}
        addEventListener(name,cb){this.events[name]=cb;}
    }
    const element=id=>{if(!els.has(id))els.set(id,new Element('div'));return els.get(id);};
    const document={createElement:tag=>new Element(tag),getElementById:element,activeElement:null};
    const ctx=vm.createContext({state,document,console,FIXTURES_COLLECTION:'fixtures',doc:(_db,_c,id)=>id,
         runTransaction:async(_db,cb)=>cb({get:async()=>({exists:()=>true,data:()=>remote}),update:(id,data)=>{assert.equal(id,'fixture');patch=data;remote={...remote,...data};}})});
    vm.runInContext(code('        const oppositionDrafts', '        function renderFixtureSetup()')+
        code('        function renderSpectatorGame(', '        function renderCurrentMatch()'),ctx);
    return {ctx,state,element,document,updated:()=>patch,
      setup:()=>ctx.renderOppositionLineupSetup(state.fixture),getFields:()=>element('opposition-lineup-fields').querySelectorAll('input')};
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
    await h.ctx.saveOppositionLineup();
    assert.deepEqual(Object.keys(h.updated()),['oppositionLineup']);
    assert.deepEqual(JSON.parse(JSON.stringify(h.updated().oppositionLineup)),{0:['Riley'],1:['Pat','Lee']});
    assert.equal(h.element('opposition-lineup-status').textContent,'Opposition names saved.');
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
    h.state.userRole='viewer';h.setup();await h.ctx.saveOppositionLineup();
    assert.equal(h.element('opposition-lineup-setup').hidden,true);assert.equal(h.updated(),undefined);
});
