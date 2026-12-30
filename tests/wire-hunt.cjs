'use strict';
const assert = require('node:assert/strict');
require('../js/shared/league-live-scores');
require('../js/shared/matchup');
require('../js/shared/league-wire-journal');
require('../js/shared/league-wire-playoffs');
require('../js/shared/wire-field-seeding');
require('../js/shared/wire-hunt');
const odds = require('../js/shared/playoff-odds');
const api = global.WrWireHunt;
const league = {league_id:'qa-race', season:'2026', settings:{start_week:1, playoff_teams:2, playoff_week_start:5, playoff_seed_type:0}, rosters:[1,2,3,4].map(i => ({roster_id:i, owner_id:'o'+i}))};
const weeks = [1,2,3,4].map(week => ({week,rows:league.rosters.map((r,i) => ({...r, matchup_id:i<2?1:2, points:100+i+week}))}));
const ledger = api.ledger(league,weeks,3);
assert.deepEqual(ledger.rows.map(t => t.weekly.length),[3,3,3,3]);
assert.equal(api.ledger(league,weeks.slice(1),3),null);
const race = {rows:ledger.rows.map(r => ({id:r.rosterId})), throughWeek:3, remainingWeeks:1};
const futurePairs = {4:[[1,3],[2,4]]};
assert.ok(api.fullSchedule(futurePairs,race));
assert.equal(api.fullSchedule({4:[[1,2],[2,4]]},race),false);
assert.equal(api.fullSchedule({},race),false);
const opponents = api.nextOpponents(futurePairs,{...race,remainingWeeks:2});
assert.equal(opponents.get('3').id,'1', 'the coming week can be reported even without a later schedule');
assert.equal(opponents.get('1').id,'3');
assert.equal(api.nextOpponents({4:[[1,2],[2,4]]},race).size,0);
assert.equal(api.nextOpponents(futurePairs,{...race,remainingWeeks:0}).size,0);
const scores = new Map(ledger.rows.map(t => [t.rosterId,t]));
const team = n => ({id:String(n),name:'Team '+n});
assert.match(api.matchupHistory(team(1),team(2),scores),/Team 2 won their last meeting 104.00–103.00 in Week 3/);
assert.match(api.matchupHistory(team(1),team(3),scores),/Team 3 posted the higher score in 3 of 3 completed weeks/);
const overlap = new Map([['1',{weekly:[{week:2,pts:90},{week:3,pts:115}]}],['3',{weekly:[{week:1,pts:200},{week:3,pts:105}]}]]);
assert.match(api.matchupHistory(team(1),team(3),overlap),/Team 1 scored more in Week 3/);
const records = [23,18,17,17,16,15,13,12,8,6,6,5];
const ctb = {
    league_id:'1356311207652360192', season:'2026',
    settings:{start_week:1, playoff_teams:6, playoff_week_start:15, divisions:3, league_average_match:1},
    rosters:records.map((_,i) => ({roster_id:i+1, owner_id:'o'+i})),
    users:[
        {user_id:'o5',metadata:{team_name:'Dirty Mike and the boys'}},
        {user_id:'o6',metadata:{team_name:'Agamemnonmaxxing'}},
    ],
};
const ctbTable = records.map((wins,i) => ({
    rid:i+1, wins, losses:26-wins, ties:0,
    pf:i===5 ? 1497.68 : i===6 ? 1513.28 : 1500,
}));
const medianRace = global.WrWirePlayoffs.race({league:ctb,edition:{table:ctbTable,completedThrough:13}});
const ctbOpponents = new Map([
    ['6',{name:'Reid em and Weep'}],
    ['7',{name:'The Fighting Mongooses'}],
]);
const dispatch = api.recordRace(medianRace, ctbOpponents);
const report = [dispatch.text, dispatch.body, ...dispatch.steps, dispatch.result].join(' ');
assert.match(report,/final playoff (spot|place)|last playoff (spot|place)|sixth (seed|place)|No\. 6/i);
assert.match(report,/Week 14/);
assert.match(report,/15–11/);
assert.match(report,/13–13/);
assert.equal(dispatch.steps.length,2);
assert.match(dispatch.steps[0],/Agamemnonmaxxing.*The Fighting Mongooses/);
assert.match(dispatch.steps[0],/above .*median|beat(?:s|ing)? .*median|top half/i);
assert.match(dispatch.steps[1],/Dirty Mike and the boys.*Reid em and Weep/);
assert.match(dispatch.steps[1],/below .*median|bottom half/i);
assert.match(dispatch.result,/15–13/);
assert.match(dispatch.result,/15\.60/);
assert.match(dispatch.result,/Agamemnonmaxxing.*No\. 6 seed/i);
assert.match(dispatch.result,/tiebreak|total points/i);
assert.doesNotMatch(report,/finish level|draw level|The overall standings have|Dirty Mike and the boys loses both/i);
const noSchedule = api.recordRace(medianRace);
assert.equal(noSchedule.steps.length,2);
assert.match(noSchedule.steps.join(' '),/matchup|opponent/i);
assert.doesNotMatch(noSchedule.steps.join(' '),/Reid em and Weep|The Fighting Mongooses|undefined/);
// With another 13–13 team in the chase, passing Dirty Mike alone cannot guarantee the berth.
const crowdedTable = ctbTable.map(row => row.rid===8 ? {...row,wins:13,losses:13} : row);
const crowdedRace = global.WrWirePlayoffs.race({league:ctb,edition:{table:crowdedTable,completedThrough:13}});
const crowded = api.recordRace(crowdedRace);
assert.notEqual(crowded.result,dispatch.result);
assert.match(crowded.result,/Agamemnonmaxxing.*ahead of Dirty Mike and the boys/);
assert.doesNotMatch(crowded.result,/No\. 6 seed|last playoff spot/i);
const behindOnPoints = {...medianRace,rows:medianRace.rows.map(r => r.id==='7' ? {...r,pointsFor:1482.08} : r)};
assert.match(api.recordRace(behindOnPoints).result,/more than 15\.60 in Week 14/);
const customRules = api.recordRace({...medianRace,supported:false});
assert.match(customRules.result,/league’s seeding rules/);
assert.doesNotMatch(customRules.result,/total points|No\. 6 seed/);
assert.equal(api.recordRace({...medianRace,rows:[]}),null);
const result = odds.simulate({league,ledger,futurePairs,sims:500,weeklyExit:true});
for (const row of result.rows) {
    assert.ok(Math.abs(row.playoffPct+row.weeklyExitPct-100)<=1);
    if (row.firstOpponent) assert.notEqual(row.firstOpponent.id,row.rosterId);
}
const a={weekly:[{pts:10},{pts:20}]}, b={weekly:[{pts:10},{pts:10}]};
assert.equal(api.advantage(a,b),75);
assert.equal(api.advantage(b,a),25);
const older = {...league,season:'2025',rosters:league.rosters.map(r => ({...r,owner_id:r.roster_id===1?'old':r.owner_id}))};
const prior = api.history(league,3,[{league:older,weeks},{league,weeks}]);
assert.equal(prior.get('o1'),undefined);
assert.equal(prior.get('old').record,'0–3');
assert.equal(prior.get('old').status,'Eliminated');
assert.equal(prior.get('o2').status,'Clinched');
console.log('PASS Wire playoff hunt: edition cutoff, verified schedule, weekly elimination, simulated draws, matchup odds and owner history');

// Render the normal desk for both halves of the handoff, including the first
// render before asynchronous schedule and bracket data are available.
const babel = require('@babel/standalone');
const source = babel.transform(require('fs').readFileSync('js/components/wire-hunt.js','utf8'),{presets:['react']}).code;
const context = {window:global, React:{
    createElement: (tag,props,...children) => ({tag,props,children}),
    useMemo: fn => fn(), useEffect: () => {}, useState: initial => [initial, () => {}],
}};
require('vm').runInNewContext(source,context);
const raceTable = ledger.rows.map(t => ({rid:t.rosterId,...t})).sort((x,y) => y.wins-x.wins || y.pf-x.pf);
const editionRace = global.WrWirePlayoffs.race({league,edition:{table:raceTable,completedThrough:3}});
function render(postseason, states, props = {}) {
    let index=0;
    context.React.useState = () => [states[index++], () => {}];
    return JSON.stringify(global.WrWireHuntDesk({league,weeks,race:editionRace,seasons:[],postseason,teamFilter:'all',...props}));
}
const ctbView = render(false,[null,null,null],{league:ctb,race:medianRace,weeks:[]});
for (const paragraph of [...noSchedule.steps,noSchedule.result]) assert(ctbView.includes(paragraph));
const schedule = {key:'qa-race|2026|3|1||||'+global.App.LeagueLiveScores.scoreScope(league),pairs:futurePairs};
const waiting = render(false,[null,null,null]);
assert.match(waiting,/Checking remaining matchups/);
assert.equal((waiting.match(/"className":"wr-hunt-standing"/g)||[]).length,4);
const supported = render(false,[schedule,null,null]);
assert.match(supported,/%"," to make playoffs/);
const division = {race:{...editionRace,supported:false,rows:editionRace.rows.map(t => ({...t,status:'Record range'}))}};
const complete = render(false,[schedule,null,null],division);
assert.match(complete,/All 4 teams by record/);
assert.match(complete,/Games to watch/);
assert.match(complete,/Points for/);
assert.match(complete,/wr-hunt-next/);
assert.doesNotMatch(complete,/The Verdict|Make field|Out W|Where the field stands|Fewer teams/);
assert.equal((complete.match(/"className":"wr-hunt-standing"/g)||[]).length,4);
const filtered = render(false,[schedule,null,null],{...division,teamFilter:'1'});
assert.equal((filtered.match(/"className":"wr-hunt-standing"/g)||[]).length,1);
const stale = render(false,[{...schedule,key:'other|2026|3|1'},null,null],division);
assert.match(stale,/Checking remaining matchups/);
assert.match(stale,/wr-hunt-next/, 'show the last scored game while the new schedule loads');
assert.doesNotMatch(stale,/Games to watch/);
const champion={team:{id:'2',name:'Sunday Drivers'},champion:true,rounds:[]};
assert.match(render(true,[null,{paths:[champion],rounds:[]},null]),/2026 champion · Sunday Drivers/);

global.WrWireFieldDesk = 'playoff-simulator';
const interactive = render(false,[schedule,null,null],division);
assert.match(interactive,/"tag":"playoff-simulator"/);
assert.match(interactive,/"schedule":\{"4":\[\[1,3\],\[2,4\]\]\}/);
assert.match(interactive,/Full standings, points and opponents/);
const frontPage = render(false,[schedule,null,null],{...division,openForecast() {}});
assert.match(frontPage,/Explore playoff odds/);
assert.doesNotMatch(frontPage,/All 4 teams by record|The Verdict/);
assert.doesNotMatch(interactive,/The Verdict/);
assert.doesNotMatch(frontPage,/"tag":"playoff-simulator"/);
assert.doesNotMatch(render(true,[null,{paths:[champion],rounds:[]},null]),/"tag":"playoff-simulator"/);

const postseasonLeague={...league,settings:{...league.settings,playoff_round_type:0}};
const pendingRound={label:'Championship',byes:[],games:[{teams:[team(1),team(4)],id:'A'}]};
const historyView=render(true,[null,{paths:[],rounds:[pendingRound]},null],{league:postseasonLeague});
assert.match(historyView,/Past score comparisons · Team 4 100%/);
assert.match(historyView,/Ties count half/);
assert.doesNotMatch(historyView,/% to advance|Round odds/);
const weekRound = {label:'First round',weeks:[5],byes:[team(4)],games:[{teams:[team(1),team(2)],id:'A'}]};
const thisWeek = (props = {}, data = {}) => render(true, [null, {paths:[],rounds:[weekRound],...data},null],
    {league:postseasonLeague,matchupWeek:5,leagueLabel:'Morning edition',...props});
assert.match(thisWeek(), /Morning edition.*First round.*Team 1.*Team 2.*last meeting 104.00–103.00.*Team 4.*first-round bye/);
assert.doesNotMatch(thisWeek(), /Past score comparisons|Score comparison method|Playoff odds/);
assert.doesNotMatch(thisWeek({search:'team 4'}), /last meeting/);
assert.doesNotMatch(thisWeek({teamFilter:'1'}), /first-round bye/);
assert.match(thisWeek({matchupWeek:6}), /No championship games this week/);
assert.doesNotMatch(thisWeek({matchupWeek:6}), /Team 1|last meeting/);
assert.doesNotMatch(thisWeek({}, {provisional:true,message:'Provisional field'}), /last meeting|first-round bye/);
assert.match(thisWeek({}, {rounds:[],message:'Bracket unavailable'}), /Bracket unavailable/);

// Read the visible scoreboard separately from aria labels and hidden record/score prefixes.
function visible(node) {
    if (Array.isArray(node)) return node.map(visible).filter(Boolean).join(' ');
    if (typeof node === 'string' || typeof node === 'number') return String(node).trim();
    return node?.children && node.props?.className !== 'wr-wire-sr-only' && !node.props?.hidden ? visible(node.children) : '';
}
const scoredGame = (id,left,right,x,y) => ({id,status:'final',winnerId:String(x>y?left:right),
    teams:[{...team(left),points:x},{...team(right),points:y}]});
const opener = {...weekRound,byes:[team(3),team(4),team(5)],games:[scoredGame('A',1,2,100,101)]};
const semis = {label:'Semifinals',weeks:[6],byes:[],games:[scoredGame('B',2,4,132,121),scoredGame('C',3,5,115,90)]};
const titleGame = scoredGame('D',3,2,100,102.005);
const titleRound = {label:'Championship',weeks:[7,8],byes:[],games:[titleGame]};
const bracket = {rounds:[opener,semis,titleRound],paths:[
    {team:team(2),champion:true,rounds:[
        {label:opener.label,outcome:'advanced',opponent:team(1),points:[101,100]},
        {label:semis.label,outcome:'advanced',opponent:team(4),points:[132,121]}]},
    {team:team(3),rounds:[{label:opener.label,bye:true},
        {label:semis.label,outcome:'advanced',opponent:team(5),points:[115,90]}]},
]};
const fiveTeamLeague = {...postseasonLeague,settings:{...postseasonLeague.settings,playoff_teams:5,playoff_round_type:1},
    rosters:[...league.rosters,{roster_id:5,owner_id:'o5'},{roster_id:6,owner_id:'o6'}]};
const finishedRace = {...editionRace,slots:5,remainingWeeks:0,
    rows:[...editionRace.rows,...[5,6].map(id=>({...team(id),record:'0–3',wins:0,losses:3,ties:0}))]};
// Game C feeds the first place in the final, despite being listed second.
// Its two byes must follow it to the top of the visible tree.
const connected = {...bracket,rounds:[opener,
    {...semis,games:[{...semis.games[0],fromGames:[{id:'A',side:0}]},semis.games[1]]},
    {...titleRound,games:[{...titleGame,fromGames:[{id:'C',side:0},{id:'B',side:1}]}]}]};
const treeView = (data = connected, props = {}) =>
    render(true,[null,data,null,null,false],{league:fiveTeamLeague,race:finishedRace,...props});
const tree = treeView();
assert.match(tree, /"className":"wr-play-tree"/);
assert.doesNotMatch(tree, /"className":"wr-play-games"/);
assert.equal((tree.match(/"className":"wr-tree-game"/g)||[]).length,4);
assert.equal((tree.match(/"className":"wr-tree-bye"/g)||[]).length,3);
assert.deepEqual([...tree.matchAll(/"data-to":"(.)"/g)].map(m=>m[1]),['C','C','B','B','D','D']);
assert.match(visible(JSON.parse(tree)),/First-round bye.*Team 3.*First-round bye.*Team 5.*Game A.*Game C.*Game B.*Team 2 Champion 102\.00/);
// A recorded result alone must not predict the next draw in a reseeded league.
const unassigned = treeView(bracket);
assert.equal((unassigned.match(/"className":"wr-tree-link"/g)||[]).length,3,'Only the three named byes have destinations');
assert.match(unassigned,/Lines appear as next-round matchups are confirmed/);
for (const props of [{teamFilter:'2'},{matchupWeek:6},{search:'Team 2'}]) {
    assert.doesNotMatch(treeView(connected,props),/wr-play-tree/);
}
assert.doesNotMatch(treeView({...connected,provisional:true}),/wr-play-tree|102\.00/);
assert.doesNotMatch(treeView({...connected,rounds:[titleRound]}),/wr-play-tree/);
assert.doesNotMatch(treeView({...connected,rounds:[opener,semis,{...titleRound,games:[{...titleGame,status:'pending'}]}]}),/102\.00/);
console.log('PASS Wire knockout bracket: real routes, byes, unassigned draws, filtered views and unverified scores');
const scoreboard = (round = null,props = {},data = bracket) =>
    render(true,[null,data,null,round,true],{league:fiveTeamLeague,race:finishedRace,...props});
// Keep the postseason desk focused on the bracket and round scores, even
// when the app loads the regular-season widgets and records an elimination.
global.WrWireMatchupCompare = 'team-comparison';
global.WrWireAccuracy = 'forecast-scorecard';
const afterLoss = {...connected, paths:[...connected.paths,{team:team(1),rounds:[
    {label:opener.label,outcome:'eliminated',opponent:team(2),points:[100,101]}]}]};
for (const view of [treeView(afterLoss),scoreboard(0,{},afterLoss),scoreboard(2,{},afterLoss)]) {
    assert.doesNotMatch(view,/team-comparison|Elimination notebook|forecast-scorecard/);
    assert.match(view,/Bracket details & team paths/);
}
delete global.WrWireMatchupCompare;
delete global.WrWireAccuracy;
const screen = (...args) => visible(JSON.parse(scoreboard(...args)));
const title = screen();
assert.match(title,/2026 champion Team 2.*Weeks 7–8 total Final.*Team 3 .*100\.00.*Team 2 .*Champion 102\.00/);
assert.match(title,/Title decided by 2\.00 points/, 'the margin agrees with both displayed scores');
assert.match(title,/Road to the final Team 3 First round Bye Semifinals Beat Team 5 115\.00–90\.00.*Team 2 First round Beat Team 1.*Semifinals Beat Team 4/);
assert.match(scoreboard(),/Regular season record .*Playoff points /);
assert.deepEqual([...scoreboard(0).matchAll(/"aria-pressed":(true|false)/g)].map(m=>m[1]),['true','false','false']);
assert.match(screen(0),/Game A Final.*Team 2 .*Advanced 101\.00 Winning margin · 1\.00 point First-round byes.*Team 3.*Team 4.*Team 5/);
assert.doesNotMatch(screen(0),/2026 champion|Road to the final|Weeks 7–8 total/);
assert.match(screen(1,{teamFilter:'2'}),/Game B Final.*132\.00.*121\.00/);
assert.doesNotMatch(screen(1,{teamFilter:'2'}),/Game C|Team 5|First-round byes/);
assert.doesNotMatch(screen(0,{teamFilter:'4'}),/Game A|Team 3|Team 5/);
assert.match(screen(0,{teamFilter:'4'}),/First-round bye.*Team 4/);
assert.match(screen(0,{matchupWeek:8}),/Championship · Week 8.*Weeks 7–8 total Final/);
assert.doesNotMatch(screen(0,{matchupWeek:8}),/Game A|Road to the final/);
const provisional = screen(null,{}, {...bracket,provisional:true,message:'Provisional field'});
assert.match(provisional,/Provisional field/);
assert.doesNotMatch(provisional,/Team [1-5]|2026 champion|Road to the final|102\.00|Advanced/);
const withTitle = game => screen(null,{}, {...bracket,rounds:[opener,semis,{...titleRound,games:[game]}]});
const partial = withTitle({...titleGame,status:'pending',note:'Final score unavailable',teams:[team(3),{...team(2),points:102}]});
assert.match(partial,/Result confirmed.*Team 2 .*Champion.*Final score unavailable/);
assert.doesNotMatch(partial,/Weeks 7–8 total|102\.00|Title decided by/);
assert.doesNotMatch(withTitle({...titleGame,teams:[team(3),{...team(2),points:102}]}),/Weeks 7–8 total|102\.00|Title decided by/);
assert.doesNotMatch(withTitle({...titleGame,status:'pending'}),/Weeks 7–8 total|102\.00|Title decided by/);
assert.doesNotMatch(withTitle(scoredGame('D',3,2,100,100)),/Title decided by/);
const scheduled = {...semis,games:[{id:'B',teams:[team(2),team(4)],status:'scheduled'}]};
const future = {...titleRound,games:[{id:'D',teams:[{id:null,name:'To be decided'},team(3)],status:'pending',fromGames:[{id:'B',side:0}]}]};
const inProgress = {rounds:[opener,scheduled,future],paths:[
    {team:team(2),rounds:[bracket.paths[0].rounds[0]]},{team:team(4),rounds:[{label:opener.label,bye:true}]}]};
const upcoming = screen(null,{},inProgress);
assert.match(upcoming,/Game B Scheduled.*Team 2 .*Beat Team 1.*Team 4 .*First-round bye/);
assert.doesNotMatch(upcoming,/Game A|Advanced|Winning margin/);
assert.match(screen(2,{},inProgress),/Matchup pending.*Winner of Game B.*Team 3/);
assert.doesNotMatch(screen(2,{},inProgress),/Road to the final|Team 2|Team 4/);
console.log('PASS Wire postseason scoreboard: round selection, filtered games and byes, title routes, verified totals and missing scores');

const tiedRace={...editionRace,rows:[1,2,3,4].map(id=>({...team(id),record:id===4?'6–7':'7–6',wins:id===4?6:7,ties:0})),
    seedReport:{winnerId:'1',comparison:[team(1),team(2),team(3)],rosterIds:['1','2','3'],finalWeek:{paths:[],twoWinners:[]}}};
const lead=render(false,[null,null,null],{race:tiedRace,openForecast(){},showRuleStory:false});
assert.match(lead,/Three teams tied at 7–6 for seventh, Team 4 one win back/);
assert.doesNotMatch(lead,/three-way race/);
