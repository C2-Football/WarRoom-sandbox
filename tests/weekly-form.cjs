'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = { window: { App: {}, S: {} } };
require('./helpers/production-scorer.cjs')(ctx.window);
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('js/shared/weekly-proj.js', 'utf8'), ctx);
const W = ctx.window.App.WeeklyProj;
const scoring = { rec: 0.5, rec_yd: 0.1, rush_yd: 0.1, rec_fd: 0.25, kr_yd: 0.04, st_tkl_solo: 0.75, fum_lost: -0.5 };
// Badie's Week 2 raw line, while absent from prior fantasy roster history.
const raw = { 1: { zero: { gp: 1 }, negative: { gp: 1, fum_lost: 2 }, starter: { gp: 1, rec: 1 }, idle: { gms_active: 1, pos_rank_ppr: 999 } },
    2: { '8208': { gp: 1, rec: 2, rec_yd: 28, rush_yd: 1, rec_fd: 1, kr_yd: 84, st_tkl_solo: 1 }, zero: { gp: 1 }, negative: { gp: 1 }, starter: { gp: 1, rec: 2 } } };
const matchups = { 1: [{ players_points: { zero: 0, negative: -1, starter: 12.34, idle: 0 } }], 2: [{ players_points: { zero: 0, negative: 0, starter: 16.78, idle: 0 } }] };
const requests = [];
const fetcher = async url => { requests.push(url); const week = Number(url.split('/').pop()); return { ok: true, json: async () => url.includes('/matchups/') ? matchups[week] : raw[week] }; };
const options = { leagueId: 'league', season: 2026, throughWeek: 2, scoring, fetcher };
(async () => {
    const history = await W.loadWeeklyPoints(options);
    assert.equal(history.points[2]['8208'], 8.26, 'pickup history includes custom return / special-teams scoring');
    assert.equal(history.points[1].starter, 12.34, 'platform actuals take precedence');
    assert.equal(history.points[1].idle, undefined, 'active-but-did-not-play is not a zero-point game');
    assert.equal(history.points[1].zero, 0, 'played zero is retained');
    assert(requests.every(url => !url.endsWith('/3')), 'current pregame week is never loaded into recent form');
    ctx.window.S = { currentLeagueId: 'league', season: 2026, currentWeek: 3, weeklyPlayerPointsLeagueId: 'league', weeklyPlayerPointsSeason: 2026, weeklyPlayerPointsThroughWeek: 2, weeklyPlayerPoints: history.points, weeklyPlayerPlayed: history.played };
    assert.equal(W.formStats('8208', 5).rollingPPG, 8.3);
    assert.equal(W.formStats('8208', 5).recentCount, 1);
    assert.equal(W.formStats('negative', 5).rollingPPG, -0.5, 'negative and zero games both contribute');
    assert.equal(W.formStats('negative', 1).rollingPPG, 0, 'last game can be a genuine zero');
    assert.equal(W.formStats('negative', 'season').low, -1);
    assert.equal(W.recentPPG('negative', 3, 3), -0.5);
    assert.equal(W.formStats('idle', 5), null);
    assert.equal(W.formStats('missing', 5), null);
    history.points[3] = { '8208': 0 };
    history.points[1].invalid = 'not-a-number';
    history.points[2].invalid = null;
    assert.equal(W.formStats('8208', 5).rollingPPG, 8.3);
    assert.equal(W.formStats('invalid', 5), null);
    ctx.window.S.currentLeagueId = 'other';
    assert.equal(W.formStats('8208', 5), null, 'old league history cannot leak');
    ctx.window.S.currentLeagueId = 'league'; ctx.window.S.season = 2027;
    assert.equal(W.formStats('8208', 5), null, 'old season history cannot leak');
    assert.equal(W.weeklyPointsScope('league',2026,{rec:1,rush_yd:0.1}), W.weeklyPointsScope('league',2026,{rush_yd:0.1,rec:1}));
    assert.notEqual(W.weeklyPointsScope('league',2026,{rec:1}), W.weeklyPointsScope('league',2026,{rec:0.5}));
    const failure = await W.loadWeeklyPoints({ ...options, previousPoints: history.points, previousPlayed: history.played, fetcher: async () => { throw Error('offline'); } });
    assert.equal(failure.complete, false);
    assert.equal(failure.points[2]['8208'], 8.26, 'network failure preserves last good data');
    const partial = await W.loadWeeklyPoints({ ...options, previousPoints: history.points, previousPlayed: history.played, fetcher: async url => url.includes('/stats/') ? { ok: false } : fetcher(url) });
    assert.equal(partial.points[2]['8208'], 8.26, 'missing raw stats cannot erase a pickup history');
    assert.equal(partial.complete, false);
    const noMatchups = await W.loadWeeklyPoints({ ...options, previousPoints: history.points, previousPlayed: history.played, fetcher: async url => url.includes('/matchups/') ? { ok: false } : fetcher(url) });
    assert.equal(noMatchups.points[1].starter, 12.34, 'raw fallback must not overwrite a saved platform actual during a matchup outage');
    const empty = await W.loadWeeklyPoints({ ...options, throughWeek: 0, fetcher: async () => { throw Error('should not fetch'); } });
    assert.equal(Object.keys(empty.points).length, 0);
    console.log('PASS weekly form: Badie pickup history, exact league scoring, played zero/negative games, unavailable data, pregame exclusion, scope isolation and failed-refresh retention');
})().catch(error => { console.error(error); process.exitCode = 1; });

// Cold-open overlap between SOS, weekly form and the standings workers.
(async () => {
    const league = { league_id: 'league', season: '2026', rosters: [{ roster_id: 1 }] };
    const root = { App: {}, S: { leagues: [league] }, sessionStorage: {
        getItem(key) { return this[key]; }, setItem(key, value) { this[key] = value; }, removeItem(key) { delete this[key]; },
    } };
    root.window = root;
    vm.createContext(root);
    for (const file of ['shared/weekly-proj', 'shared/league-live-scores', 'shared/league-live-table', 'utils/sos-engine']) {
        vm.runInContext(fs.readFileSync('js/' + file + '.js', 'utf8'), root);
    }
    const { SOS, WeeklyProj: form, LeagueLiveTable: table } = root.App;
    const inputs = { leagueId: 'league', season: 2026, scoring, throughWeek: 2 };
    const rows = points => [{ roster_id: 1, points, players_points: { starter: points } }];
    const answer = body => ({ ok: true, json: async () => body });
    let parses = 0, fail = false, release;
    const stats = [], matchups = [];
    root.fetch = async (url, opts) => {
        if (url.includes('/stats/')) {
            stats.push(url);
            if (fail) return { ok: false };
            return { ok: true, json: async () => { parses++; return raw[1]; } };
        }
        if (opts?.signal) return url.endsWith('/1') ? answer(rows(14)) : new Promise(resolve => { release = resolve; });
        matchups.push(url);
        return answer(rows(7));
    };
    const controller = new AbortController();
    const history = table.loadHistory({ league, week: 3, signal: controller.signal });
    await new Promise(resolve => setImmediate(resolve));
    const [result] = await Promise.all([form.loadWeeklyPoints(inputs), SOS.getWeekStats(2026, 1), SOS.getWeekStats(2026, 2)]);
    assert.equal(stats.length, 2);
    assert.equal(parses, 2);
    assert.deepEqual(matchups, ['https://api.sleeper.app/v1/league/league/matchups/2']);
    assert.equal(result.points[1].starter, 14);
    assert.equal(result.points[2].starter, 7);
    assert.equal((await form.loadWeeklyPoints(options)).points[1].starter, 12.34, 'injected reads stay independent');
    assert.equal(table.loadedWeeks({ ...league, season: '2025' }, 3, 0).length, 0);
    form.invalidate();
    assert.equal((await form.loadWeeklyPoints(inputs)).points[1].starter, 7, 'manual refresh bypasses older workers');
    controller.abort();
    assert.equal(table.loadedWeeks(league, 3, 0).length, 0);
    release(answer(rows(14)));
    await assert.rejects(history, { name: 'AbortError' });
    await SOS.getWeekStats(2026, 1);
    assert.equal(stats.length, 4, 'form fetched fresh stats and SOS retained its own cache');
    await Promise.all([SOS.getWeekStats(2026, 1, 'pre'), SOS.getWeekStats(2025, 1)]);
    assert.equal(stats.length, 6, 'season and season type remain separate');
    SOS.invalidate();
    fail = true;
    const [failed] = await Promise.all([form.loadWeeklyPoints(inputs), SOS.getWeekStats(2026, 1)]);
    assert.equal(failed.complete, false);
    fail = false;
    assert.equal((await form.loadWeeklyPoints(inputs)).complete, true);
    assert.equal(stats.length, 10, 'failed requests can be retried');
    let finish;
    root.fetch = () => new Promise(resolve => { finish = resolve; });
    const late = SOS.getWeekStats(2026, 3);
    SOS.invalidate();
    root.fetch = async () => answer(raw[2]);
    await SOS.getWeekStats(2026, 3);
    finish(answer(raw[1]));
    await late;
    assert.equal((await SOS.getWeekStats(2026, 3)).starter.rec, 2, 'late data cannot replace refreshed stats');
    console.log('PASS weekly read sharing, scope isolation, canceled standings, retries and cache invalidation');
})().catch(error => { console.error(error); process.exitCode = 1; });
