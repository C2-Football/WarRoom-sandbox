'use strict';
// A known starter, his retained cover, and an available alternative. The
// reference calculation scores each week independently of the market engine.
const assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs');
const window = { App:{ NFLByes:{weekForPlayer:p=>p.bye} }, S:{season:'2026',nflState:{season:2026},user:{user_id:'u'}} };
const context = vm.createContext({window});
for (const name of ['startsit-engine','waiver-roster-read','roster-waiver-lens'])
    vm.runInContext(fs.readFileSync('js/shared/'+name+'.js','utf8'), context);
const lens = window.App.RosterWaiverLens;
function run({week=13, bye, wireBye, current=11, future=15, keep=16, cover=10, prices={}, omit, locked, open=false}={}) {
    const wr = (full_name,off) => ({full_name,position:'WR',team:full_name,bye:off});
    const players = {star:wr('A',bye),bench:wr('B'),wire:wr('C',wireBye)};
    const roster = {roster_id:1,owner_id:'u',players:open ? ['star'] : ['star','bench']};
    const league = {league_id:'L',season:2026,total_rosters:1,scoring_settings:{rec:1},settings:{type:2},roster_positions:['WR','BN']};
    const weeks = Array.from({length:18-week},(_,i)=>i+week);
    const perWeek = {star:keep,bench:cover,wire:future};
    const points = Object.fromEntries(Object.entries(perWeek).map(([id,val])=>[id,val*weeks.length]));
    if (omit) delete perWeek[omit];
    window.App.WeeklyProj = {gameStatusFor:team=>team===locked ? 'final':'upcoming'};
    return lens.evaluate({userId:'u',week,league,roster,rosters:[roster],players,skin:{type:'dynasty',phase:'in_season'},
        valuesByPid:{star:7000,bench:100,wire:1500,...prices},projectionsByPid:{star:keep,bench:cover,wire:current},
        rosState:{leagueId:'L',season:2026,week,points,perWeek,horizon:{weeks}}});
}
const first = (out,horizon) => lens.rank(out,horizon)[0];
for (const [bye,wireBye,expected] of [[13,null,1],[14,null,5],[14,14,0],[15,16,5],[16,16,0]]) {
    const out = run({bye,wireBye}), pick = first(out,'season');
    assert.equal(pick?.season.delta ?? 0,expected);
    assert.equal(first(out,'week')?.weekly.delta ?? 0,bye===13?1:0);
    if (expected) {
        assert.equal(pick.dropPid,'bench');
        assert.equal(pick.seasonChanges.length,1);
        const change = pick.seasonChanges[0];
        assert.equal(change.week,bye); assert.equal(change.delta,expected);
        assert.equal(change.entered.join(','),'wire'); assert.equal(change.left.join(','),'bench');
    }
}
for (const [current,future,wanted] of [[18,7,-34],[14,25,34]]) {
    const out = run({current,future,prices:{star:100,bench:3000},cover:0});
    const h = current===18 ? 'week':'season', pick = first(out,h);
    assert.equal(pick.dropPid,'star'); assert.equal(pick.weekly.delta,current-16);
    assert.equal(pick.season.delta,wanted);
    assert.equal(pick.seasonChanges.reduce((s,row)=>s+row.delta,0),wanted);
    assert.equal(first(out,current===18?'season':'week'),undefined);
    assert.match(pick.handoff.reason, current===18 ? /-34/ : /-2/);
    assert.equal(lens.rank(out,'both').length,0);
}
const final = run({week:17,current:18,future:5,omit:'wire'});
assert.equal(first(final,'season').season.delta,2);
assert.equal(first(final,'week').weekly.delta,2);
const stash = run({current:1,future:1});
assert.equal(first(stash,'week'),undefined); assert.equal(first(stash,'season'),undefined);
assert.equal(first(stash,'dynasty').dynasty.delta,1400);
assert.equal(first(run({current:18,omit:'wire'}),'week').season.delta,null);
assert.equal(first(run({current:18,locked:'C'}),'week'),undefined);
assert.equal(first(run({current:20,open:true,prices:{bench:0}}),'week').dropPid,null);
console.log('PASS byes, held alternatives, championship week, signed tradeoffs, lock, missing data, open slot and dynasty scope.');
