'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/standalone');
const root = {
    React:{createElement:(type, props, ...children)=>({type, props, children:children.flat(Infinity)})}
};
root.window = root;
vm.createContext(root);
for (const mod of ['league-wire-graphics', 'league-wire-identity','wire-field-seeding']) {
    vm.runInContext(fs.readFileSync('js/shared/'+mod+'.js','utf8'),root);
}
for (const name of ['league-wire-features', 'wire-field-desk']) {
    vm.runInContext(babel.transform(fs.readFileSync('js/components/'+name+'.js','utf8'),{presets:['react']}).code,root);
}
const text = tree=>tree == null || typeof tree==='boolean' ? '' :
    typeof tree==='object' ? tree.children.map(text).join('') : String(tree);
const team = 'LongName'.repeat(20);
const league = {league_id:'x',season:2026,rosters:[1,2,3].map(roster_id=>({roster_id})),
    settings:{start_week:1,league_average_match:1,divisions:2}};
const row = (rid,rank,pointsThroughWeek)=>({rid,rank,pointsThroughWeek,wins:pointsThroughWeek,losses:pointsThroughWeek,ties:0});
const edition = {completedThrough:3,table:[row(1,1,3),row(2,1,3),row(3,3,3)],
    previousTable:[row(3,1,2),row(1,2,2),row(2,2,2)]};
const movement = (e,l=league)=>root.WrWireGraphics.movement(e,l,id=>id===1?team:'Team '+id);

test('Movement follows roster IDs across order changes and shared ranks, without inventing opponents',()=>{
    const view=movement(edition);
    assert.equal(view.rows[2].before,1);
    assert.equal(view.rows[2].after,3);
    assert.equal(view.rows[0].tiedBefore,true);
    const chart=root.WrWireMovement({movement:view});
    assert(text(chart).includes(team));
    assert.match(text(chart),/Includes median.*Excludes division seeding.*Wk 2Wk 3.*T2T1/);
    assert.doesNotMatch(text(chart),/vs\.|seed #/);
    assert.equal(movement({...edition,previousTable:edition.table.map(t=>({...t,pointsThroughWeek:2}))}),null);
    assert.equal(movement(edition,{...league,type:'chopped'}),null);
    for (const change of [{rid:9},{rid:1},{pointsThroughWeek:1},{rank:0},{wins:-1}]) {
        const broken=structuredClone(edition);
        Object.assign(broken.previousTable[0],change);
        assert.equal(movement(broken),null);
    }
    assert.equal(movement({...edition,table:edition.table.slice(1)}),null);
});

test('A missing grant never triggers an external portrait or avatar request',()=>{
    const asset='https://invalid.example/image.jpg';
    assert.equal(root.WrWireIdentity.logoSources({...league,avatar:asset}).length,0);
    const mark=root.WrWireLogo({initials:'AB',label:team,sources:[asset]});
    assert.equal(text(mark),'AB');
    assert.doesNotMatch(JSON.stringify(mark),/invalid\.example|"img"|onError/);
    assert.equal(mark.props.title,team);
});

test('Finals distinguish verified results, source conflicts and winner-only seasons',()=>{
    const one={season:2024,winner:'First',loser:'Second',scores:[100.125,0],sources:[{workbook:'Records'}],classification:'documented'};
    const view=(...finals)=>root.WrWireFinals({finals});
    assert.equal(view(one,{...one,winner:'Other'}),null);
    assert.equal(view({...one,sources:[]}),null);
    assert.equal(view({...one,classification:'unverified'}),null);
    assert.equal(view({...one,season:null}),null);
    assert.match(text(view(one)),/First100\.13Second0\.00/);
    assert.match(text(view({...one,scores:[8,9]})),/Score unverified/);
    const solo=text(view({...one,loser:null,scores:null}));
    assert.match(solo,/2024FirstScore unverified/);
    assert.doesNotMatch(solo,/Second|0\.00/);
});

test('The shared schedule lists known opponents by difficulty and withholds incomplete rates',()=>{
    const schedule=(opponentId,opponentWinPct)=>({available:true,total:1,covered:1,medianDecisions:1,games:[{week:14,opponentId}],opponentWinPct});
    const rows=[{name:'Able',id:'1',remainingSchedule:schedule('2',32.56)},
        {name:'Baker',id:'2',remainingSchedule:schedule('1',67.44)}];
    const content=()=>text(root.WrRemainingSchedule({rows}));
    assert.match(content(),/50% average.*Median games excluded.*Week 14.*BakerAble67\.4%AbleBaker32\.6%/);
    rows[1].remainingSchedule.covered=0;
    assert.doesNotMatch(content(),/67\.4%/);
    rows[0].remainingSchedule.games[0].opponentId='3';
    assert.match(content(),/Opponent ratings unavailable/);
});

test('Unknown renewals of both confirmed leagues cannot receive a standard bracket',()=>{
    for(const previous_league_id of ['1180557728257867776','1312100327931019264','1257747955041976320','1356311207652360192']) {
        const input={...league,previous_league_id,settings:{...league.settings,playoff_seed_type:1}};
        assert.match(root.App.PlayoffSeeding.formatHold(input),/unverified/);
    }
});
