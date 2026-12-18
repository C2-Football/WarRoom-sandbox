const assert = require('node:assert/strict');
require('../js/shared/league-live-scores.js');
const L = globalThis.App.LeagueLiveScores;
const league = { league_id: '123', season: '2026' };
assert.equal(L.rosterPoints({ points: 10, custom_points: 0 }), 0);
assert.equal(L.playerPoints({ players_points: { a: -2, b: 0 } }, 'a'), -2);
assert.equal(L.playerPoints({ players_points: { b: 0 } }, 'b'), 0);
assert.equal(L.playerPoints({}, 'a'), null);
assert.equal(L.rosterPoints({ points: null }), null);
assert.equal(L.supported({ league_id: '123', _espn: true }), false);
{
    const settings = Object.freeze({ ff: 1, sack: 1, idp_sack: 5, pass_td: 6 });
    const trace = (raw, rules, position) => ({ rules, position });
    const score = L.rosterScorer({ ...league, scoring_settings: settings }, trace);
    assert.deepEqual(score({ idp_ff: 1 }, 'QB', '7523'), {
        rules: { idp_sack: 5, pass_td: 6 }, position: 'QB'
    }, 'a forced fumble by a quarterback cannot earn the team-defense bonus');
    assert.equal(score({}, 'LB', '123').rules.idp_sack, 5);
    assert.equal(score({}, 'DEF', 'DEN').rules, settings);
    assert.deepEqual(score({}, undefined, 'PHI'), { rules: settings, position: 'DEF' });
    const imported = L.rosterScorer({ ...league, _mfl: true, scoring_settings: settings }, trace);
    assert.equal(imported({}, 'QB', '7523').rules, settings);
}
const rows = [{ roster_id: 1, matchup_id: 1, points: 0 }, { roster_id: 2, matchup_id: '1', points: -1 }, { roster_id: 3, matchup_id: null }, { roster_id: 4, matchup_id: null }];
assert.deepEqual(L.groupRows(rows).map(g => g.teams.length), [2, 1, 1]);
globalThis.S = { nflState: { season: '2026', week: 2, display_week: 2, season_type: 'regular' } };
{
    const rules = { ...league, roster_positions: ['QB','RB','WR','BN','TAXI','IR'] };
    const roster = { roster_id: 1, starters: ['old','b','c'] };
    const weekly = { ...rows[0], starters: ['new','b',0] };
    const board = { supported: true, week: 2, status: 'ready', updatedAt: Date.now(), rows: [weekly, rows[1]] };
    assert.deepEqual(L.submittedRoster(rules,roster,board).starters, ['new','b','0']);
    assert.deepEqual(roster.starters, ['old','b','c'], 'no source mutation');
    for (const starters of [['a','b'],['a','b','b'],['a',null,'c'],['a',' ','c']]) {
        assert.equal(L.submittedLineup({ starters },rules), null);
        assert.equal(L.submittedRoster(rules,roster,{ ...board, rows: [{ ...weekly, starters }] }), null);
    }
    for (const overrides of [{ week: 1 }, { updatedAt: null }, { updatedAt: Date.now()+60000 }, { updatedAt: Date.now() - 120000 }, { status: 'stale' }, { error: 'Offline' }, { rows: [weekly, weekly] }]) {
        assert.equal(L.submittedRoster(rules,roster,{ ...board, ...overrides }),null);
    }
    assert.equal(L.submittedRoster(rules,roster,{ ...board, rows: [{ ...weekly, status: 'suspended' }] }),null);
    assert.ok(!L.freshScores({ ...board, updatedAt: Date.now() - 180000 }));
    assert.equal(L.pairFor(rows,1).opponent.roster_id,2);
    for (const bad of [[rows[0]], [...rows,rows[1]], [...rows,{ roster_id: 9, matchup_id: 1 }], rows.map(r => ({...r,matchup_id:' '}))]) {
        assert.equal(L.pairFor(bad,1),null);
    }
    assert.equal(L.rosterPoints({ points: 21, custom_points: -1 }), -1);
    assert.equal(L.rosterPoints({ points: 21, custom_points: 'bad' }), null);
    for (const status of ['cancelled','suspended','postponed']) assert.equal(L.rosterPoints({ points: 21, status }),null);
}
assert.equal(L.currentWeek(league), 2);
assert.equal(L.currentWeek({ season: '2025', settings: { leg: 17 } }), 17);
assert.equal(L.currentWeek({ season: '2027' }), 1);
globalThis.S.nflState.season_type = 'post';
assert.equal(L.currentWeek(league), 18);

async function run() {
    let clock = 1000, calls = 0, fail = false, release;
    const timers = new Map(), events = new Set(); let timerId = 0;
    const doc = { hidden: false, addEventListener: (_, cb) => events.add(cb), removeEventListener: (_, cb) => events.delete(cb) };
    const client = L.createClient({
        now: () => clock,
        document: doc,
        setTimeout: (cb, delay) => { const id = ++timerId; timers.set(id, { cb, delay }); return id; },
        clearTimeout: id => timers.delete(id),
        fetch: () => { calls++; return new Promise(resolve => { release = () => resolve({ ok: !fail, json: async () => rows }); }); }
    });
    const first = [], second = [];
    const off1 = client.subscribe(league, 2, s => first.push(s));
    const off2 = client.subscribe(league, 2, s => second.push(s));
    await Promise.resolve();
    assert.equal(calls, 1, 'concurrent subscribers share a request');
    const pending = client.refresh(league, 2); release(); await pending;
    assert.equal(first.at(-1).status, 'ready');
    assert.equal(second.at(-1).updatedAt, 1000);
    assert.equal([...timers.values()].filter(t => t.delay === 30000).length, 1, 'one shared poll');
    clock += 30000; fail = true;
    const failure = client.refresh(league, 2); await Promise.resolve(); release(); await failure;
    assert.equal(first.at(-1).status, 'stale');
    assert.equal(first.at(-1).updatedAt, 1000, 'failed attempts never advance freshness');
    assert.deepEqual(first.at(-1).rows, rows, 'retain the last successful scores');
    doc.hidden = true; events.forEach(cb => cb());
    assert.equal(timers.size, 0, 'hidden pages pause polling');
    doc.hidden = false; fail = false; events.forEach(cb => cb()); await Promise.resolve();
    assert.equal(calls, 3, 'return to page shares one refresh');
    const resumed = client.refresh(league, 2); release(); await resumed;
    off1(); assert.equal(events.size, 1);
    const count = first.length;
    off2(); assert.equal(events.size, 0); assert.equal(timers.size, 0, 'last unsubscribe clears polling');
    const next = client.refresh(league, 2); await Promise.resolve(); release(); await next;
    assert.equal(first.length, count, 'unmounted subscribers get no later updates');
    assert.equal(timers.size, 0, 'manual refresh without subscribers does not leave a timer');
    let unsupported;
    client.subscribe({ id: 'espn_2' }, 1, state => { unsupported = state; })();
    assert.equal(unsupported.status, 'unsupported');
    let resolveFetch, signal, transfers = 0;
    const shared = L.createClient({ document: doc, setTimeout: callback => { timers.set(callback, callback); return callback; },
        clearTimeout: callback => timers.delete(callback),
        fetch: (_, options) => new Promise(resolve => { transfers++; signal = options.signal; resolveFetch = resolve; }) });
    const stop = shared.subscribe(league, 2, () => {});
    await Promise.resolve();
    stop();
    let replacement;
    const leave = shared.subscribe(league, 2, value => { replacement = value; });
    const schedule = shared.loadWeek(league, 2);
    await Promise.resolve();
    assert.equal(signal.aborted, false, 'in-flight request handed to replacement');
    resolveFetch({ ok: true, json: async () => rows });
    assert.equal(await schedule, rows);
    assert.equal(replacement.rows, rows);
    leave();
    assert.equal(await shared.loadWeek(league,2),rows);
    assert.equal(transfers,1,'score, schedule, and the fresh cache share a request');
    assert.equal(timers.size,0,'reader-only access leaves no polling timer');
    console.log('League live scores: scoring, season selection, sharing, stale recovery, visibility and cleanup passed.');
}
run().catch(error => { console.error(error); process.exitCode = 1; });
// Questionable participation has a usable conditional forecast, not missing stats.
{
    globalThis.App.NflContext = { gameStatus: game => game?.status || 'unknown' };
    const players={a:{team:'BUF'},b:{team:'KC'}},games=[{home:'BUF',away:'KC',status:'upcoming'}];
    const row={points:0,starters:['a','b']};
    const forecasts={a:{availabilityUnknown:true,points:{median:null},conditionalPoints:{median:12},statLine:{median:{rush_yd:120}},scoringSupport:{supported:true}},b:{points:{median:10},statLine:{median:{rec:5}}}};
    assert.equal(L.projectedFinish(row,players,games,league,8,forecasts),22);
    assert.equal(L.finishAssumption(row,forecasts),'If questionable players play');
    assert.equal(forecasts.a.points.median,null,'canonical unknown stays unknown');
    forecasts.a.scoringSupport.supported=false;
    assert.equal(L.projectedFinish(row,players,games,league,8,forecasts),null);
    forecasts.a.scoringSupport.supported=true;forecasts.a.statLine.median=null;
    assert.equal(L.projectedFinish(row,players,games,league,8,forecasts),null,'missing baseline is not zero');
    forecasts.a.statLine.median={rush_yd:120};games[0].status='final';
    assert.equal(L.projectedFinish({...row,points:31},players,games,league,8,forecasts),31,'final actuals stay authoritative');
}
