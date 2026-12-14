'use strict';
const assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const root = { fetch: async () => { throw Error('Unexpected network call'); }, setTimeout, clearTimeout, setInterval, clearInterval, AbortController };
const context = { window: root, AbortController, console };
vm.createContext(context);
for (const file of ['js/shared/league-live-scores.js', 'js/shared/league-live-table.js', 'js/shared/luck-engine.js']) vm.runInContext(fs.readFileSync(file, 'utf8'), context);
const E = root.App.LeagueLiveTable;
const fixture = suffix => ({ league_id: '123456789012' + suffix, season: '2026', rosters: [{ roster_id: 1 }, { roster_id: 2 }], settings: {} });
const rows = [{ roster_id: 1, points: 0 }, { roster_id: 2, points: -3.5 }];
const response = data => ({ ok: true, json: async () => data });
const plain = value => JSON.parse(JSON.stringify(value));
(async () => {
    let calls = 0;
    const opening = await E.loadHistory({ league: fixture('01'), week: 1, fetcher: async () => { calls++; return response(rows); } });
    assert.equal(calls, 0, 'Week 1 needs no historical requests');
    assert.deepEqual(plain(opening.priorWeeks), []);
    let active = 0, peak = 0, seen = [], tick = 1000;
    const league = fixture('02');
    const fetcher = async (url, opts) => { active++; peak = Math.max(peak, active); const week = Number(url.split('/').at(-1)); seen.push(week); assert.equal(opts.cache, 'no-store'); await new Promise(resolve => setImmediate(resolve)); active--; return response(rows); };
    const loaded = await E.loadHistory({ league, week: 9, fetcher, now: () => tick });
    assert.deepEqual(plain(loaded.priorWeeks.map(r => r.week)), [1, 2, 3, 4, 5, 6, 7, 8]);
    assert.deepEqual(seen.slice().sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8], 'Never request current or future week');
    assert(peak <= 4 && peak > 1, 'Historical requests use bounded parallelism');
    await E.loadHistory({ league, week: 9, fetcher, now: () => tick }); assert.equal(seen.length, 8, 'Successful history reused within TTL');
    await E.loadHistory({ league, week: 9, force: true, fetcher, now: () => tick }); assert.equal(seen.length, 16, 'Explicit force bypasses cache');
    tick += 300001; await E.loadHistory({ league, week: 9, fetcher, now: () => tick }); assert.equal(seen.length, 24, 'Expired history refreshes');
    const delayed = fixture('03'); delayed.settings.start_week = 3; const delayedWeeks = [];
    await E.loadHistory({ league: delayed, week: 5, fetcher: async url => { delayedWeeks.push(Number(url.split('/').at(-1))); return response(rows); } });
    assert.deepEqual(delayedWeeks.sort(), [3, 4], 'Respect late league start');
    const replay = fixture('replay');
    replay.settings = { start_week: 2, playoff_week_start: 4 };
    const results = {
        2: [{ roster_id: 1, matchup_id: 1, points: 100, custom_points: 80.04 }, { roster_id: 2, matchup_id: 1, points: 90 }],
        3: [{ roster_id: 1, matchup_id: 1, points: 110 }, { roster_id: 2, matchup_id: 1, points: 120 }],
    };
    const requested = [];
    const read = async url => {
        const week = Number(url.split('/').pop());
        requested.push(week);
        return response(structuredClone(results[week]));
    };
    const own = ledger => ledger.rows.find(t => t.rosterId === 1);
    const build = extra => root.App.Luck.build({ league:replay, throughWeek:4, fetcher:read, ...extra });
    assert.deepEqual(plain((await build({throughWeek:0})).weeks), [], 'an explicit preseason cutoff requests no scores');
    const first = await build();
    assert(first.complete);
    assert.deepEqual(plain(first.weeks), [2,3], 'only the configured regular season is used');
    assert.deepEqual([own(first).wins, own(first).losses, own(first).pf], [0,2,190.04]);
    assert.deepEqual(plain(own(first).weekly.map(g => [g.week,g.pts,g.opponentId,g.opponentPoints,g.median])), [[2,80.04,'2',90,85.02],[3,110,'2',120,115]]);
    await E.loadHistory({league:replay,week:4,fetcher:read});
    assert.deepEqual(requested, [2,3], 'Luck and the newsroom share one successful history read');
    results[2][0].custom_points = 0;
    results[2][1].points = -0.01;
    const adjusted = await build({force:true});
    assert.deepEqual([own(adjusted).wins,own(adjusted).losses,own(adjusted).pf], [1,1,110], 'zero and signed scores survive a correction');
    assert.equal((await E.loadHistory({league:replay,week:4,fetcher:read})).priorWeeks[0].rows[0].custom_points, 0);
    results[2][0].custom_points = null;
    results[2][0].points = null;
    const missing = await build({force:true});
    assert.equal(missing.complete, false);
    assert.equal(own(missing).weekly.length, 0, 'a missing score never becomes a loss or a zero');
    const invalid = root.App.Luck.buildLedger({league:replay,weeklyScores:{2:results[2],3:results[3]},throughWeek:3});
    assert.equal(invalid.complete, false);
    assert.equal(invalid.weeks.length, 0, 'no advance past a gap');
    results[2][0].points = 100;
    let lastCount = requested.length;
    for (const change of [() => replay.rosters[0].owner_id = 'replacement', () => replay.rosters[0].settings = {division:0},
        () => replay.rosters[0].settings.fpts = 81, () => replay.scoring_settings = {rec:1}, () => replay.settings.playoff_teams = 2,
        () => replay.settings.playoff_round_type = 0, () => replay.settings.leg = 3, () => replay.status = 'complete']) {
        change();
        await build();
        assert.equal(requested.length, lastCount += 2, 'a changed league input invalidates cached evidence');
    }
    const parallel = fixture('parallel');
    let finish;
    const slow = E.loadHistory({league:parallel, week:2, fetcher:()=>new Promise(resolve=>{finish=resolve;})});
    const latest = await E.loadHistory({league:parallel, week:2, force:true, fetcher:async()=>response(results[3])});
    finish(response(results[2]));
    await slow;
    assert.equal(await E.loadHistory({league:parallel,week:2}), latest, 'a late response cannot replace the refreshed cache');

    const badPayloads = [null, {}, [], [null], [{ points: 10 }], [{ roster_id: 1, points: 5 }], [{ roster_id: 1 }, { roster_id: 2, points: 5 }]];
    for (let i = 0; i < badPayloads.length; i++) {
        const badLeague = fixture('bad' + i); let attempts = 0;
        await assert.rejects(E.loadHistory({ league: badLeague, week: 2, fetcher: async () => { attempts++; return response(badPayloads[i]); } }), 'Invalid/incomplete history rejects');
        await E.loadHistory({ league: badLeague, week: 2, fetcher: async () => { attempts++; return response(rows); } });
        assert.equal(attempts, 2, 'A failed response never becomes the cached baseline');
    }
    const errorLeague = fixture('http');
    await assert.rejects(E.loadHistory({ league: errorLeague, week: 2, fetcher: async () => ({ ok: false, status: 500 }) }));
    let recovered = 0; await E.loadHistory({ league: errorLeague, week: 2, fetcher: async () => { recovered++; return response(rows); } }); assert.equal(recovered, 1);
    const abortLeague = fixture('abort'), controller = new AbortController(); controller.abort();
    await assert.rejects(E.loadHistory({ league: abortLeague, week: 2, signal: controller.signal, fetcher: async (_url, opts) => { assert(opts.signal.aborted); throw Object.assign(Error('Aborted'), { name: 'AbortError' }); } }));
    await E.loadHistory({ league: abortLeague, week: 2, fetcher: async () => response(rows) });

    const data = { live: { team: 'BUF' }, final: { team: 'CHI' }, delayed: { team: 'DAL' }, scheduled: { team: 'KC' }, bench: { team: 'BUF' } };
    const games = [{ home: 'BUF', away: 'NYJ', state: 'in' }, { home: 'CHI', away: 'GB', completed: true, state: 'post' }, { home: 'DAL', away: 'WAS', state: 'in', statusName: 'STATUS_DELAYED' }, { home: 'KC', away: 'LV', state: 'pre' }];
    const rosterRows = [
        { roster_id: 1, points: 0, starters: ['live'], players_points: { live: 0 } },
        { roster_id: 2, points: 0, starters: ['final'] },
        { roster_id: 3, points: 0, starters: ['delayed'] },
        { roster_id: 4, points: 0, starters: ['scheduled'], players_points: { bench: 10 } },
        { roster_id: 5, points: -2, starters: [] },
        { roster_id: 6, points: 10, custom_points: 0, starters: [] },
        { roster_id: 7, points: 0, custom_points: -1, starters: [] },
        { roster_id: 8, points: 0, starters: ['unknown'], players_points: { unknown: -0.5 } },
        { roster_id: 9, points: 0, starters: ['0', null] },
        { roster_id: 10, points: '10', starters: [] },
    ];
    assert.deepEqual(plain(E.startedRosters({ rows: rosterRows, games, playersData: data })), ['1', '2', '5', '7', '8'], 'Started evidence uses real numeric scoring and starters only; scheduled/delayed/bench are insufficient');
    assert.deepEqual(plain(E.startedRosters({ rows: rosterRows, historical: true })), rosterRows.map(r => String(r.roster_id)));
    assert.deepEqual(plain(E.startedRosters({})), []);
    assert.deepEqual(plain(E.startedRosters({ rows: [{ roster_id: 1 }], games: [], playersData: {} })), []);

    // A disappearing table cancels its active request/timer/listener and never
    // applies a late response to the new league's UI.
    let effect, signal, stateWrites = 0, clearCount = 0, removed = 0;
    root.React = { useState: initial => [initial, () => stateWrites++], useEffect: fn => { effect = fn; } };
    root.S = { nflState: { season: '2026', week: 2, season_type: 'regular' } };
    root.document = { hidden: false, addEventListener() {}, removeEventListener() { removed++; } };
    root.setTimeout = () => 42; root.clearTimeout = () => {}; root.setInterval = () => 9; root.clearInterval = () => { clearCount++; };
    root.App.NflContext = { loadScores: async () => [] };
    root.fetch = (_url, opts) => { signal = opts.signal; return new Promise((_resolve, reject) => opts.signal.addEventListener('abort', () => reject(Object.assign(Error('Aborted'), { name: 'AbortError' })))); };
    E.useContext({ league: fixture('99'), board: { week: 2, rows: [] }, playersData: {} });
    const cleanup = effect(); assert.equal(typeof cleanup, 'function'); assert(signal && !signal.aborted);
    const writesBeforeCleanup = stateWrites; cleanup(); await new Promise(resolve => setImmediate(resolve));
    assert(signal.aborted); assert.equal(clearCount, 1); assert.equal(removed, 1); assert.equal(stateWrites, writesBeforeCleanup, 'No async state writes after cleanup');
    signal = null;
    const disabled = E.useContext({ league: fixture('disabled'), board: { week: 2, rows: [] }, playersData: {}, enabled: false });
    assert.equal(disabled.enabled, false);
    assert.equal(effect(), undefined, 'An unused secondary Overview hook creates no request or timer');
    assert.equal(signal, null);
    console.log('PASS live standings context: bounded/cached history, incomplete/error/abort recovery, started roster evidence and effect cleanup');
})().catch(error => { console.error(error); process.exitCode = 1; });
