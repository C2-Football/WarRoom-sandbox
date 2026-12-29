'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('js/free-agency.js', 'utf8');
const scores = { mahomes: 5000, stafford: 3000, mendoza: 10000, starter: 6000, unknown: 9000 };
const window = { App: { LI: { playerScores: scores }, PlayerValue: { getValue: pid => scores[pid] || 0 } }, WR: {}, S: {} };
const c = vm.createContext({ window, localStorage: { getItem: () => null }, console });
vm.runInContext(fs.readFileSync('js/shared/faab-policy.js','utf8'),c);
vm.runInContext(fs.readFileSync('js/shared/startsit-engine.js','utf8'), c);
vm.runInContext(fs.readFileSync('js/shared/waiver-roster-read.js','utf8'), c);
vm.runInContext(source.slice(0, source.indexOf('    // ── UDFA craze')), c);
const players = {
  mahomes: { full_name: 'Patrick Mahomes', position: 'QB', team: 'KC', depth_chart_order: 1 },
  stafford: { full_name: 'Matthew Stafford', position: 'QB', team: 'LA', depth_chart_order: 1 },
  mendoza: { full_name: 'Fernando Mendoza', position: 'QB', team: 'LV', depth_chart_order: 3, depth_chart_position: 'QB', age: 23 },
  starter: { full_name: 'Available Starter', position: 'QB', team: 'OTHER', depth_chart_order: 1 },
  unknown: { full_name: 'Unknown Role', position: 'QB', team: 'OTHER' },
};
const roster = { owner_id:'me', roster_id: 1, players: ['mahomes','stafford'], settings: { waiver_budget_used: 0 } };
const league = { league_id: '1356311207652360192', total_rosters: 1, scoring_settings: { pass_yd: 0.04 }, settings: { type: 0, max_keepers: 1, waiver_budget: 100 }, roster_positions: ['QB','BN','BN'], rosters: [roster] };
const build = type => c.buildFreeAgencyActionBoard({ currentLeague: { ...league, settings: { ...league.settings, type } }, leagueSkin: { type: type === 2 ? 'dynasty' : 'redraft' }, myRoster: roster, playersData: players });
let board = build(0);
assert(board.availablePlayers.some(p => p.pid === 'mendoza'), 'backup remains searchable');
assert(!board.priorityAdds.some(p => p.pid === 'mendoza'), 'inflated score cannot turn a backup into a redraft upgrade');
assert(!board.actionBoardPlayers.some(p => p.pid === 'unknown'), 'unknown role requires verification');
assert(board.priorityAdds.some(p => p.pid === 'starter'), 'a measured starting-QB upgrade remains possible');
assert(build(2).priorityAdds.some(p => p.pid === 'mendoza'), 'dynasty stash eligibility is preserved');
players.mendoza.depth_chart_order = 1;
assert(build(0).priorityAdds.some(p => p.pid === 'mendoza'), 'promotion changes eligibility without a name blacklist');
players.mendoza.depth_chart_order = 2;
const missingRoster = c.buildFreeAgencyActionBoard({ currentLeague: {...league, rosters: []}, leagueSkin: {type:'redraft'}, myRoster: {players:[],settings:{}}, playersData: players });
assert(!missingRoster.priorityAdds.some(p => p.pid === 'mendoza'), 'a backup does not cover an empty QB starting slot');
assert.equal(c.matchWaiverRecommendations([{name:'Fernando Mendoza',reason:'Add him'}, {name:'Available Starter',reason:'Upgrade'}, {name:'Available Starter',reason:'Duplicate'}], [{name:'Available Starter'}]).length, 1);
console.log('PASS backup/unknown QB exclusion, available-pool retention, promotion, dynasty stashes, empty slots, and AI candidate validation');

const stream={pid:'k',name:'Available kicker',pos:'K',fit:{dropPid:'oldK',dropName:'Existing kicker',label:'K for K'}};
const forged={name:stream.name,reason:'Drop the quarterback',dropPid:'q'};
assert.equal(c.matchWaiverRecommendations([forged],[stream]).length,0);
assert.equal(c.matchWaiverRecommendations([{...forged,dropPid:'oldK'}],[stream])[0].reason,stream.fit.label,'Unstructured text cannot replace the selected kicker drop');
assert.equal(c.matchWaiverRecommendations([{name:stream.name,reason:'Drop a QB'}],[stream,{...stream,pid:'another'}]).length,0,'Ambiguous names are never silently reassigned');
assert.equal(c.matchWaiverRecommendations([{name:stream.name,pid:'other',reason:'Upgrade'}],[stream]).length,0);

const here = {league_id:'active',settings:{type:2}};
window._wrGmStrategy = {leagueId:'foreign',faFilters:{excludePositions:['K']}};
assert.equal(c.getGmFaFilters(here).excludePositions.length,0);
window.WR.GmMode = {effects:id=>({faFilters:id==='active'?null:{excludePositions:['WR']}})};
assert.equal(c.getGmFaFilters(here).excludePositions.length,0);
assert.equal(c.getGmFaFilters({league_id:'another'}).excludePositions.join(','),'WR');
window.App.LI._projectedYear = 2029;
window.App.PlayerValue.quote = () => ({value:3000});
for (const type of ['keeper','dynasty']) assert.equal(c.waiverValue('stafford',here,{type}),null);
assert.equal(c.waiverValue('stafford',here,{type:'redraft'}),3000,'An unrelated future year does not block season-only values');
delete window.App.LI._projectedYear;
assert.equal(c.waiverValue('stafford',here,{type:'keeper'}),3000);

// Profile builds scale with boards instead of player count. Only the
// priority list gets published, even though every eligible player ranks.
delete window.App.PlayerValue.quote;
let profileReads = 0, contexts = 0;
window.App.LeagueSkin = {build({league}) {
    profileReads++;
    return {type: league.settings.type === 2 ? 'dynasty' : 'redraft'};
}};
window.App.Intelligence = {
    buildPlayerContext({pid}) { contexts++; return {pid}; },
    buildWaiverRecommendation({pid,playerContext}) { return {pid,playerContext}; }
};
for (let i=0; i<20; i++) {
    const pid='available-'+i;
    players[pid]={...players.starter,full_name:'Available '+i};
    scores[pid]=7000+i;
}
const args = {currentLeague:league,leagueSkin:{type:'redraft'},myRoster:roster,playersData:players};
const full = c.buildFreeAgencyActionBoard(args);
assert.ok(full.actionBoardPlayers.length > 5);
assert.equal(contexts,full.actionBoardPlayers.length);
profileReads=0;
contexts=0;
const tab = c.buildFreeAgencyActionBoard({...args,priorityContextOnly:true});
assert.equal(profileReads,2,'one for board pricing and one for the independent roster check');
assert.equal(contexts,5);
assert.deepEqual(tab.priorityAdds,full.priorityAdds);
assert.deepEqual(tab.actionBoardPlayers.map(p=>[p.pid,p.fit,p.dhq]),full.actionBoardPlayers.map(p=>[p.pid,p.fit,p.dhq]));
assert(!tab.actionBoardPlayers.some(p=>p.pid==='mendoza'));
assert(build(2).actionBoardPlayers.some(p=>p.pid==='mendoza'),'new league uses its own format');
console.log('PASS bounded profile reads per waiver board, complete rankings, unchanged priority recommendations and league switching');
