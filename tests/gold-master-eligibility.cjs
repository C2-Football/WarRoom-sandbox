'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), Babel = require('@babel/standalone');
const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children }),
    useState: initial => [initial, () => {}], useEffect() {}, useRef: initial => ({ current: initial }),
};
const window = { App: {} };
const context = vm.createContext({ window, React, console });
function load(path, jsx = false) {
    const source = fs.readFileSync(path, 'utf8');
    vm.runInContext(jsx ? Babel.transform(source, { presets: ['react'] }).code : source, context, { filename:path });
}
load('reconai-shared/team-assess.js');
for (const module of ['league-live-scores','startsit-engine','commish-rulelab','chopped','league-workspaces','faab-policy','waiver-roster-read','faab-engine']) load('js/shared/' + module + '.js');
load('js/components/mission-alex.js');
for (const tab of ['league-central', 'dashboard']) load('js/tabs/' + tab + '.js',true);
const { StartSit:SS, Chopped, RecommendationEligibility, Faab, calcOptimalPPG } = window.App;
const pool = [['WR',20],['RB',19],['TE',15],['K',7],['DEF',6],['QB',18],['DE',11],['CB',10],['LB',9]]
    .map(([position,pts]) => ({ pid:position, position, pts }));
const historical = (players, slots, roster) => calcOptimalPPG(players.map(p=>p.pid), Object.fromEntries(players.map(p=>[p.pid,p])),
    Object.fromEntries(players.map(p=>[p.pid,{seasonAvg:p.pts,prevAvg:90}])), slots, roster);
const ids = lineup => Array.from(lineup.slots,s=>s.pid);
test('GM04 current-season averages and weekly projections select the same legal starters', () => {
    for (const [slots,expected,total] of [
        [['WR','PK','D/ST'],['WR','K','DEF'],33],
        [['WR','REC_FLEX'],['WR','TE'],35],
        [['WR','W/R','OP','BN'],['WR','RB','QB'],57],
        [['DL','CB','IDP'],['DE','CB','LB'],30],
        [['DB','IDP_FLEX','LB'],['CB','DE','LB'],30],
    ]) {
        const out = SS.optimalLineupWeekly(pool,slots);
        assert.equal(out.complete,true);
        assert.deepEqual(ids(out),expected);
        assert.equal(out.total,total);
        assert.equal(historical(pool,slots),total);
    }
    assert.equal(historical([{pid:'a',position:'K',pts:-3}],['K']),-3);
    assert.equal(historical([{pid:'a',position:'K',pts:0}],['K']),0);
    assert.equal(historical([{pid:'a',position:'K',pts:null}],['K']),null);
    assert.equal(historical(pool,['DE','DT']),null);
    assert.deepEqual(Array.from(SS.optimalLineupWeekly(pool,['WR','???']).unknownSlots),['???']);
    assert.equal(historical(pool,['WR','???']),null);
});
test('GM04 dual eligibility, locks, reserve, IR, taxi, alternate IDs and missing data', () => {
    const players = [
        {pid:1,position:'WR',fantasy_positions:['WR','TE'],pts:21},
        {pid:'1',position:'WR',fantasy_positions:['WR','TE'],pts:21}, {pid:'x',position:'WR',pts:17}, {pid:'y',position:'TE',pts:9},
        {pid:4,position:'TE',pts:35}, {pid:'5',position:'WR',pts:55}, {pid:'6',position:'TE',pts:45},
    ];
    const r = {reserve:['4'],ir:[5],taxi:[6]};
    const slots = ['WR','TE'];
    assert.deepEqual(ids(SS.optimalLineupWeekly(players,slots,r)),['x',1]);
    assert.equal(historical(players,slots,r),38);
    const locked = {...r,starters:['1','y'],locked_players:['1','x']};
    assert.deepEqual(ids(SS.optimalLineupWeekly(players,slots,locked)),[1,'y']);
    assert.equal(historical(players,slots,locked),30);
    const missing = SS.optimalLineupWeekly(players.slice(2),slots,locked);
    assert.equal(missing.complete,false);
    assert.equal(missing.invalidLock,true);
    const delta = SS.lineupDelta(['1','y'],missing,()=>9);
    assert.equal(delta.isOptimal,null);
    assert.equal(delta.delta,null);
    assert.equal(delta.startInstead.length + delta.benchInstead.length,0);
    assert.deepEqual(ids(missing),[null,'y']);
    assert.deepEqual(ids(SS.optimalLineupWeekly(players.slice(0,2),slots)),[1,null]);
});
const make = () => {
    const mine = {owner_id:'me', roster_id:1, settings:{eliminated:10,locked:1,waiver_budget_used:0},players:[],starters:[]};
    const league = { league_id:'chopped',season:2026,settings:{type:3,waiver_budget:100},total_rosters:6,
        roster_positions:['QB'],scoring_settings:{pass_td:4},
        rosters:[mine,...[2,3,4,5,6].map(roster_id=>({roster_id,players:[],settings:{}}))] };
    return {mine,league};
};
test('GM24 last scoring week, active manager with empty slot, reversal, automatic lineups and roster lock', () => {
    const {mine,league}=make();
    const read = () => window.buildLeagueOverviewDecision({league,roster:mine,week:14});
    assert.equal(Chopped.isAliveInWeek(mine,10),true);
    assert.equal(Chopped.isAliveInWeek(mine,11),false);
    assert.equal(read().flags.length,0);
    assert.equal(read().spectator.remaining,5);
    for(const kind of ['trade','waiver']) assert.equal(RecommendationEligibility.check(league,mine,kind).ok,false);
    const bids = Faab.analyze({league,myRosterId:1,horizonWeeks:3});
    assert.equal(bids.pacing,null);
    assert.equal(bids.rec,null);
    assert.equal(bids.ladder.length,0);
    const props = { currentLeague:league,myRoster:mine };
    const scope = window.WR.MissionAlex.scopeFor(props);
    assert.equal(window.WR.MissionAlex.buildContext(props,[]),'Eliminated in Week 10. Spectator only.');
    delete mine.settings.eliminated;
    assert.equal(Chopped.spectator(league,mine),null);
    assert.notEqual(window.WR.MissionAlex.scopeFor(props).key,scope.key);
    assert.equal(read().flags[0].kind,'empty');
    assert.equal(RecommendationEligibility.check(league,mine).ok,true);
    assert.equal(Faab.analyze({league,myRosterId:1,horizonWeeks:3}).pacing.horizonWeeks,3);
    league.settings.best_ball = 1;
    assert.equal(read().flags.length,0);
});
test('GM24 Overview skips a reported zero and routes to the field without generating personal instructions', () => {
    const {mine,league}=make();
    window.App.LeagueLiveScores = {
        currentWeek:()=>14,
        useScores:({enabled})=>{assert.equal(enabled,false);return {groups:[{teams:[{roster_id:1,points:0}]}]};},
        rosterPoints(){throw Error('No current score for an eliminated owner');},
    };
    let to;
    const tree = context.LeagueOverviewHome({currentLeague:league,myRoster:mine,leagueSkin:{type:'chopped'},weeklyView:()=> 'Live race',setActiveTab:tab=>to=tab});
    assert.match(JSON.stringify(tree),/Eliminated in Week 10/);
    assert.match(JSON.stringify(tree),/Live race/);
    assert.doesNotMatch(JSON.stringify(tree),/0\.00|Fill your|waivers|Game Day|Locked|bids/i);
    function find(n) {
        if (n?.type==='button' && n.children[0]==='Follow the 5 remaining teams') return n;
        return n?.children?.map(find).find(Boolean);
    }
    find(tree).props.onClick();
    assert.equal(to,'central');
    const W = window.WR.LeagueWorkspaces;
    for (const isPhone of [true,false]) {
        const opts = { spectator:true, leagueType:'chopped',isPhone };
        for(const tab of ['lineup','myteam','fa','targets','trades']) assert.equal(W.resolve(tab,opts).tab,'central');
        for(const tab of ['league-team','trophies','central','wire']) assert.equal(W.resolve(tab,opts).tab,tab);
        assert(!W.dockChoices(opts).some(choice=>['team','market'].includes(choice.workspace)));
    }
});

test('GM04 Rule Lab rejects unknown positions and invalid locks, retaining legal short-handed rosters', () => {
    const rescore = (slots, row={}) => window.App.Commish.RuleLab.rescoreSeason({
        mode:'optimal', rosterPositions:slots, lineups:{1:[{players:['p'], ...row}]},
        seasonStats:{1:{p:{pts:12}}}, playersData:{p:{position:'WR'}}, calcFn:s=>s.pts,
    });
    assert.throws(() => rescore(['WR','unsupported']), /unsupported slot/);
    assert.throws(() => rescore(['RB','WR'],{locked_players:['p'],starters:['p']}), /invalid lock/);
    assert.equal(rescore(['RB','WR']).weeklyScores[1][0].points,12);
});

test('trade review uses player age and the actual position curve, keeping missing age distinct', () => {
    const host = {App: {LI: {playerMeta: {}, playerScores: {p: 1250}}}};
    vm.runInNewContext(fs.readFileSync('reconai-shared/team-assess.js', 'utf8'), { window: host, console, dynastyValue: pid => host.App.LI.playerScores[pid] });
    function call(age, trend, declineEnd = 31) {
        host.App.LI.playerMeta.p = {pos:'TE', age, trend, declineEnd, peakYrsLeft: 0};
        return host.App.getPlayerAction('p');
    }
    assert.equal(call(28, 0).action, 'HOLD');
    assert.equal(call(31, 0).action, 'SELL');
    assert.equal(call(35, 0, 33).reason, 'Age 35 · TE value window ends at 33');
    assert.match(call(36, -12).reason, /Trend -12%/);
    for (const missing of [null, undefined, 0, '0', ' ', 'bad', -1, Infinity, true]) {
        assert.equal(call(missing, -20).reason, 'Age unavailable');
        host.S = {players: {p: {age: missing}}};
        for (const imputed of [23, 26]) {
            host.App.LI.playerMeta.p = {pos:'RB', age:imputed, peakYrsLeft:4, trend:20};
            assert.equal(host.App.getPlayerAction('p').reason, 'Age unavailable');
            host.WR = {GmMode:{effects:()=>({hasStrategy:true, mode:'win_now'})}};
            assert.equal(host.App.getPlayerAction('p').action, 'HOLD');
            delete host.WR;
        }
        delete host.S;
    }
    host.S = {players: {p: {age:'35'}}};
    assert.equal(call(35, -20).action, 'SELL');
    assert.equal(call(34, -20).reason, 'Age unavailable');
});
test('a dedicated kicker or team defense slot needs one playable owner asset without a generic depth premium', () => {
    for (const [role, aliases] of [['K',['K','PK']],['DEF',['DEF','D/ST','D-ST','DST']]]) for (const key of aliases) {
        const players={ a:{position:key,team:'SEA',active:true}, b:{position:key,team:'BAL'} };
        const read=(ids,n=1,other={})=>{
            const league={season:2026,roster_positions:Array(n).fill(key).concat('BN'),settings:{}};
            return window.App.assessTeam({roster_id:1,players:ids,...other},players,{},league,[],{},[],[]).posAssessment[role];
        };
        for (const n of [1,2]) for(const ids of [[],['a'],['a','b']]) {
            const result=read(ids,n);
            assert.equal(result.ideal,n,key); assert.equal(result.minQuality,n,key);
            assert.equal(result.status,ids.length<n?'deficit':ids.length===n?'ok':'surplus',key);
        }
        for(const field of ['reserve','ir','taxi']) assert.equal(read(['a'],1,{[field]:['a']}).status,'deficit');
        if(role==='K'){
            players.a.depth_chart_order=2;
            assert.equal(read(['a']).status,'deficit');
        }
        players.a.active=false; assert.equal(read(['a']).status,'deficit');
    }
});
