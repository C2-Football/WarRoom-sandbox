'use strict';
// Render the normal React entry point and operate its controls across all five views.
const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const fs = require('node:fs');
const babel = require('@babel/standalone');
const script = babel.transform(fs.readFileSync('js/components/wire-field-desk.js','utf8'),{presets:['react']}).code;

function harness(mode = 'psycho', available = true, playoffOdds = (id,picked) => id === '1' && picked ? 92 : 60, extra = {}) {
    const names = ['Alpha','Bravo','Charlie','Delta','Echo',...(extra.names || [])];
    const rows=names.map((name,i)=>({id:String(i+1),name,record:'8–5',wins:8,losses:5,ties:0,pointsFor:2000-i,needed:'Win the next game.'}));
    const game={week:14,key:'14|1|5',a:'1',b:'5',scoreA:120,scoreB:118,winPctA:55,winPctB:45};
    const divisions=[{id:'1',name:'West',ids:['1','2','3']},{id:'2',name:'East',ids:['4','5']}];
    const model={statusById:extra.statusById,mode,automaticBerths:mode==='ctb'?0:2,divisions,note:'Confirmed rules.',available:mode!=='unavailable',
        current:mode!=='unavailable'?{seeds:['1','4','3'],divisionWinners:mode==='ctb'?[]:['1','4']}:null};
    let slots=[],cursor=0;
    const root={App:{PlayoffOdds:{formatPct:require('../js/shared/playoff-odds').formatPct}},React:{
        useState(value){const n=cursor++; if(!(n in slots))slots[n]=value;return [slots[n],v=>{slots[n]=typeof v==='function'?v(slots[n]):v;}];},
        useRef:()=>({current:null}),useMemo:fn=>fn(),useEffect:()=>{},
        createElement(type,props,...children){return typeof type==='function'?type({...props,children}):{type,props:props||{},children:children.flat(Infinity)};},
    },WrWireFieldSeeding:{prepare:()=>model},WrWireFieldForecast:{
        matchup:({a,b})=>({...game,a,b}),
        build:({picks={}})=>({available,snapshot:{version:extra.version || 'a'},rows:available?rows.map((r,i)=>({
            id:r.id,seedPcts:[40-i*7,30-i*4,20-i*2],playoffPct:playoffOdds(r.id,picks[game.key]),
            divisionPct:mode==='ctb'?null:30,wildcardPct:mode==='ctb'?null:30,byePct:20,missPct:40,
            games:[{...game,opponentId:r.id==='1'?'5':'1',ifWin:85,ifLoss:15}],paths:[{wins:9,losses:5,ties:0,chancePct:55,playoffPct:85}],
            medianTies:extra.ties, swingGame:extra.swing, medianPaths:mode==='ctb'?[{matchupWon:true,aboveMedian:true,playoffPct:90,chancePct:43,count:860}]:[],
        })):[],games:[game],simCount:available?(extra.sims||2000):0,reason:available?'':mode==='unavailable'?'Saved commissioner ruling.':'Remaining schedule unavailable.'})
    }};
    root.window=root;
    vm.runInNewContext(script,root);
    const render=()=>{cursor=0;return root.WrWireFieldDesk({league:{},race:{rows,slots:3,throughWeek:13,remainingWeeks:1,decisionsPerWeek:mode==='ctb'?2:1},ledger:{},schedule:{14:[['1','5']]}});};
    const nodes=n=>n && typeof n==='object'?[n,...n.children.flatMap(nodes)]:[];
    const text=n=>n==null || typeof n==='boolean'?'':typeof n==='object'?n.children.map(text).join(''):String(n);
    const find=(type,label)=>nodes(render()).find(n=>n.type===type && (n.props['aria-label']===label || text(n)===label));
    const click=label=>{const b=find('button',label);assert(b,'Missing button '+label);b.props.onClick();};
    const select=(label,id)=>{const l=nodes(render()).find(n=>n.type==='label' && n.children.some(c=>text(c)===label));assert(l,label);nodes(l).find(n=>n.type==='select').props.onChange({target:{value:id}});};
    const compare=(defaultId,opponentId,n=rows.length)=>{cursor=0;slots=[];return root.WrWireMatchupCompare({rows:rows.slice(0,n),ledger:{},defaultId,opponentId});};
    return {render,nodes,text,find,click,select,compare};
}
test('full field, division ranks, seed highlighting, conditional team paths and picks share one desk',()=>{
    const h=harness();
    assert(h.find('button','Wild card'));
    assert(h.find('h5','Wild cards'));
    assert.equal(h.nodes(h.render()).filter(n=>n.props.className==='wr-field-row' && n.type==='button').length,5);
    h.click('Divisions'); assert(h.find('h5','West')); assert(h.find('h5','East'));
    h.click('Seed odds'); h.select('Highlight a team','5');
    const featured=h.nodes(h.render()).filter(n=>n.props.className==='wr-field-highlight' && n.type==='li');
    assert.equal(featured.length,3); assert(featured.every(n=>h.text(n).includes('Echo')));
    const matrix=h.nodes(h.render()).find(n=>n.props.className==='sports-seed-matrix');
    const teamRows=h.nodes(matrix).filter(n=>n.type==='tr' && n.props.className==='wr-field-highlight');
    assert.equal(teamRows.length,1); assert.match(h.text(teamRows[0]),/Echo.*12%.*14%.*12%/);
    assert.equal(h.nodes(matrix).filter(n=>n.type==='td').length,15);
    h.click('Echo');
    assert(h.find('h5','Echo')); assert(h.find('h5','Paths by final record')); assert(h.find('h5','Playoff odds by game result'));
    h.click('Predict Week 14 →'); assert(h.find('summary','Compare any two teams'));
    const picks=h.nodes(h.render());
    const firstPick=picks.findIndex(n=>n.props.className==='wr-field-games');
    const ranking=picks.findIndex(n=>n.props.className==='wr-field-group');
    const compare=picks.findIndex(n=>n.props.className==='wr-field-compare');
    assert.ok(firstPick >= 0 && firstPick < ranking && ranking < compare);
    h.select('First team','1'); h.select('Opponent','4');
    const comparison=h.nodes(h.render()).find(n=>n.props.className==='wr-field-comparison');
    assert.match(h.text(comparison),/Alpha.*55%.*Delta.*45%/);
    h.click('Pick Alpha to win in Week 14');
    assert.equal(h.find('button','Pick Alpha to win in Week 14').props['aria-pressed'],true);
    assert.match(h.text(h.render()),/Playoffs 60% → 92%/);
    h.click('Team paths'); h.select('Explore a team','1'); assert.match(h.text(h.render()),/Before picks 60%.*32 pts/);
    const paths=h.nodes(h.render());
    const picker=paths.find(n=>n.props.className==='wr-field-team-picker');
    assert.equal(h.text(h.nodes(picker).find(n=>n.type==='h5')),'Alpha');
    const selects=paths.filter(n=>n.type==='select' && n.children.some(o=>h.text(o)==='Alpha'));
    assert.equal(selects.length,1);
    assert(h.nodes(picker).includes(selects[0]),'team selector shares the wrapping heading');
    h.click('Reset picks'); assert.doesNotMatch(h.text(h.render()),/Before picks|Scenario ·/);
});
test('CTB keeps division standings separate from the overall cut and displays median paths',()=>{
    const h=harness('ctb');
    assert(h.find('button','Playoff field')); assert(!h.find('h5','Wild cards'));
    assert.match(h.text(h.render()),/Overall record, then points scored .* No automatic division berths .* Head-to-head \+ median/);
    h.click('Divisions');h.click('View team paths for Alpha');
    assert(h.find('h5','Week 14 matchup and median')); assert(!h.find('dt','Win division'));
});
test('the outside chase follows raw playoff odds and picks while seed and division order stay fixed',()=>{
    const standings = (h, title) => {
        const section = h.nodes(h.render()).find(n => n.props.className === 'wr-field-group' &&
            n.children.some(c => c?.type === 'h5' && h.text(c) === title));
        assert(section, title);
        return h.nodes(section).filter(n => n.type === 'button').map(n => n.props['aria-label'].replace('View team paths for ', ''));
    };
    const baseline = {'1':60, '2':35.6, '3':92, '4':90, '5':36.4};
    const h = harness('ctb',true,(id,picked) => picked && id === '2' ? 51 : baseline[id]);
    // Both outside teams display 36%. Echo's unrounded odds put it ahead of Bravo.
    assert.deepEqual(standings(h,'Outside the field'),['Echo','Bravo']);
    assert.deepEqual(standings(h,'Inside the field'),['Alpha','Delta','Charlie']);
    h.click('Divisions');
    assert.deepEqual(standings(h,'West'),['Alpha','Bravo','Charlie']);
    h.click('Predict matchups');
    h.click('Pick Alpha to win in Week 14');
    h.click('Playoff field');
    assert.deepEqual(standings(h,'Outside the field'),['Bravo','Echo']);
    h.click('Reset picks');
    assert.deepEqual(standings(h,'Outside the field'),['Echo','Bravo']);

    const level = harness('psycho',true,() => 15);
    assert.deepEqual(standings(level,'Outside the field'),['Bravo','Echo']);
    const noForecast = harness('psycho',false);
    assert.deepEqual(standings(noForecast,'Outside the field'),['Bravo','Echo']);
});
test('a ruling withholds guessed odds while preserving standings and independent matchup projections',()=>{
    const h=harness('unavailable',false);
    assert(h.find('h5','Teams by record')); assert.match(h.text(h.render()),/Saved commissioner ruling/);
    h.click('Seed odds'); assert(!h.find('h5','Seed 1'));
    h.click('Predict matchups');assert(h.find('summary','Compare any two teams'));
    assert.equal(h.find('button','Pick Echo to win in Week 14').props.disabled,true);
});
test('the postseason predictor starts with the actual pair and recovers from stale or identical roster IDs',()=>{
    const h=harness();
    const ids=tree=>h.nodes(tree).filter(n=>n.type==='select').map(n=>n.props.value);
    assert.deepEqual(ids(h.compare(5,3)),['5','3']);
    assert.deepEqual(ids(h.compare('5','5')),['5','1']);
    assert.deepEqual(ids(h.compare('gone',3)),['1','3']);
    assert.equal(h.compare('1','1',1),null);
});

test('Predict shows picks before every team’s qualification chance, with current records intact',()=>{
    const h=harness('ctb',true,(id,picked)=>({'1':80,'2':picked?85:30,'3':70,'4':60,'5':15,'6':8.55,'7':0})[id],
        {names:['Foxtrot','Golf'],statusById:{7:'Eliminated'}});
    const ranking=()=>h.nodes(h.render()).find(n=>n.props.className==='wr-field-group');
    const names=()=>h.nodes(ranking()).filter(n=>n.type==='button').map(n=>n.props['aria-label'].replace('View team paths for ',''));
    h.click('Predict matchups');
    assert(h.find('h5','Chance to qualify'));
    const tree=h.render(), elements=h.nodes(tree);
    const controls=elements.findIndex(n=>n.props.className==='wr-field-games');
    assert(controls>=0 && controls<elements.findIndex(n=>n.props.className==='wr-field-group'));
    assert.doesNotMatch(h.text(tree),/On the bubble|Projected playoff field/);
    assert(!elements.some(n=>n.props.className==='wr-field-rank'), 'individual odds never become projected seeds');
    assert.deepEqual(names(),['Alpha','Charlie','Delta','Bravo','Echo','Foxtrot','Golf']);
    assert.match(h.find('button','View team paths for Golf').props['aria-description'],/Eliminated/);
    h.click('Pick Alpha to win in Week 14');
    assert.match(h.text(h.render()),/Scenario · 1 pick/);
    assert.deepEqual(names(),['Bravo','Alpha','Charlie','Delta','Echo','Foxtrot','Golf']);
    assert.match(h.find('button','View team paths for Bravo').props['aria-description'],/Current record 8–5, 85% to qualify with picks/);
    h.click('Reset picks');
    assert.deepEqual(names(),['Alpha','Charlie','Delta','Bravo','Echo','Foxtrot','Golf']);
    h.click('View team paths for Foxtrot');
    assert(h.find('h5','Foxtrot'));
});
test('Team paths separate outside results from actual records and inflect a single finish',()=>{
    const h=harness('ctb',true,()=>60,{ties:1,sims:1,swing:{week:14,winnerId:'1',otherId:'2',ifWin:75,ifLoss:20}});
    h.click('Team paths');
    const copy=h.text(h.render());
    assert.match(copy,/1 simulated finish with a matchup or median tie/);
    assert.doesNotMatch(copy,/1 simulated finishes|Percentages show|makes the field/);
    assert.match(copy,/Playoff odds for Charlie.*Alpha75%.*Bravo20%/);
});
test('an unchanged baseline retains picks and a corrected score expires them',()=>{
    const extra={version:'before'};
    const h=harness('psycho',true,undefined,extra);
    h.click('Predict matchups');
    h.click('Pick Alpha to win in Week 14');
    assert(h.find('button','Reset picks'));
    extra.version='after';
    assert(!h.find('button','Reset picks'));
    assert.equal(h.find('button','Pick Alpha to win in Week 14').props['aria-pressed'],false);
});
