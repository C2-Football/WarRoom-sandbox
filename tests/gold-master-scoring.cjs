'use strict';
// Cross-surface fixtures use production modules and the actual UI callbacks.
// Hand-calculated observations here are independent of the implementation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const read = file => fs.readFileSync(file, 'utf8');
const root = { currentLeague: {}, playersData: {}, App: {}, S: { season: 2026 }, console, React: { useCallback: fn => fn }, season: 2026, statWeek: 1,
    _getPlayerName: id => id, ppgWindow: 'season', observedYear: 2026, previousYear: 2025 };
root.window = root;
vm.createContext(root);
const run = (source, filename) => vm.runInContext(source, root, { filename });
function section(file, from, to) {
    const source = read(file), start = source.indexOf(from), end = source.indexOf(to, start + from.length);
    assert(start >= 0 && end > start, 'Missing integration boundary in ' + file);
    run(source.slice(start, end), file);
}
const score = require('./helpers/production-scorer.cjs')(root);
section('reconai-shared/utils.js', 'function calcRawPts(', '// ── Elite player');
root.App.calcRawPts = root.calcRawPts;
section('js/core.js', '    window.App.calcRawPts =', '    // ─── Storage Keys');
for (const file of ['js/shared/league-stats.js', 'js/shared/fa-market-data.js', 'js/utils/player-comparison.js',
    'js/utils/gamelog-engine.js', 'js/shared/weekly-proj.js']) run(read(file), file);
section('reconai-shared/dhq-engine.js', 'function _liScoringScope(', 'function loadLICache(');
section('reconai-shared/dhq-engine.js', 'function scorePts(', '  try{\n    const t0=');
section('js/tabs/my-team.js', 'function rosterRate(', '  function getPlayerName(');
section('js/tabs/league-map.js', 'function seasonRate(', '  const sameId =');
section('js/free-agency.js', 'function seasonPpgFor(', '        function ageCurveFor');
root.useMemo = fn => fn();
root.selectedYear = 2026;
section('draft-warroom.html', 'function draftProduction(id)', '            function getPts(id)');
const standalone = read('free-agency.html').split('            const observation = useMemo(')[1].split('            function rosterStatusClass')[0];
const leaders = read('js/tabs/league-central.js').split('const buildLeaderRows = ')[1].split('\n\n    React.useEffect')[0];
run('globalThis.leaders = ' + leaders, 'js/tabs/league-central.js');
const rules = { rec: 1, rec_yd: 0.1, bonus_rec_te: 0.5, sack: 1, idp_sack: 3, fum_lost: -1 };
const league = { league_id: 'L', season: 2026, scoring_settings: rules, rosters: [{ roster_id: 1, players: ['p'] }] };
const App = root.App;
Object.assign(root, { currentLeague: league, scoring: rules, sc: rules });
for (const [pos, raw, points, ppg] of [
    ['TE', { gp: 4, rec: 20, rec_yd: 200 }, 50, 12.5],
    ['TE', { gp: 4, rec: 20, rec_yd: 200, bonus_rec_te: 20 }, 50, 12.5],
    ['TE', { gp: 4, rec: 20, rec_yd: 200, bonus_rec_te: 0 }, 40, 10],
    ['WR', { gp: 4, rec: 20, rec_yd: 200, bonus_rec_te: 20 }, 40, 10],
    ['LB', { gp: 4, sack: 4, idp_sack: 4 }, 12, 3],
    ['EDGE', { games_played: 3, sack: 0.5 }, 1.5, 0.5],
    ['D/ST', { gp: 4, sack: 4, idp_sack: 4 }, 4, 1],
    ['RB', { gp: 4, fum_lost: 4 }, -4, -1],
    ['WR', { gp: 4, rec: 0 }, 0, 0],
    ['WR', { gp: 0, rec: 0 }, null, null],
    ['WR', { gp: 4 }, null, null],
]) {
    const statsData = { p: raw }, playersData = { p: { position: pos } };
    Object.assign(root, { statsData, playersData, leagueInfo: league });
    const single = run('(() => { const observation = useMemo(' + standalone + ' return getStats("p"); })()', 'free-agency.html');
    assert.equal(single.pts, points?.toFixed(1) ?? '—');
    assert.equal(single.avg, ppg?.toFixed(1) ?? '—');
    const row = App.LeagueStats.buildRows({ playersData, statsByPid: statsData, league })[0];
    const comparison = App.PlayerComparison.summarize({ pid: 'p', season: 2026, position: pos, statsData, scoring: rules });
    const totals = [root.draftProduction('p').points, row.fantasyPoints, App.calcRawPts(raw, rules, pos), root.scorePts(raw, pos, 2026), root.leaders(statsData, 'season')[0]?.pts ?? null];
    const rates = [root.draftProduction('p').ppg, App.LeagueStats.value(row, 'fantasyPoints', { perGame: true }), App.calcPPG(raw, rules, pos),
        root.rosterRate(raw, pos, 2026), root.seasonRate(raw, pos), root.seasonPpgFor('p'), App.FAMarketData.ppg(raw, rules, pos),
        comparison.ppg, root.tableAverage({ curPPG: ppg, prevPPG: 8 }).value];
    assert.deepEqual(totals, totals.map(() => points), pos + ' season totals ' + JSON.stringify(raw));
    assert.deepEqual(rates, rates.map(() => ppg), pos + ' season rates ' + JSON.stringify(raw));
}
// Trevor Lawrence, 2026 Week 14. Psycho credits his solo tackle and forced fumble.
const turnover = { gp: 1, pass_yd: 175, pass_td: 1, pass_int: 1, rush_yd: 2, rush_fd: 2,
    fum: 1, fum_lost: 1, idp_tkl_solo: 1, idp_ff: 1 };
const psycho = { pass_yd: 0.04, pass_td: 6, pass_int: -1, rush_yd: 0.1, rush_fd: 0.5,
    fum_lost: -0.5, idp_tkl_solo: 0.5, idp_ff: 3 };
const weekly = { period: 'week', season: 2026, week: 14 };
assert.equal(score.observed(turnover, psycho, 'QB', weekly).points, 16.20);
assert.equal(score.observed(turnover, { pass_yd: 1 / 30, pass_td: 6, pass_int: -3, rush_yd: 0.1, fum: -1, ff: 1 }, 'QB', weekly).points.toFixed(2), '8.03');
assert.equal(score(turnover, psycho, 'QB', 'projection'), 12.70);
const mixed = { ff: 1, idp_ff: 3 };
assert.equal(score({ ff: 1 }, mixed, 'WR'), 0);
assert.equal(score({ ff: 1, idp_ff: 0 }, mixed, 'WR'), 0);
assert.equal(score({ ff: 1, idp_ff: 1 }, mixed, 'WR'), 3);
assert.equal(score({ ff: 1, idp_ff: 1 }, mixed, 'D/ST'), 1);
assert.equal(score({ ff: 1 }, mixed, 'LB'), 3);
const thresholds = { pass_yd: .04, bonus_pass_yd_300: 3 };
assert.equal(score.observed({ gp: 3, pass_yd: 600 }, thresholds, 'QB').points, null);
assert.equal(score.detailed({ gp: 3, pass_yd: 600 }, thresholds, 'QB', 'season').points, 24, 'known subtotal');
assert.equal(score.observed({ gp: 3, pass_yd: 600, bonus_pass_yd_300: 2 }, thresholds, 'QB').points, 30);
assert.equal(score.observed({ gp: 3, pass_yd: 600, bonus_pass_yd_300: 0 }, thresholds, 'QB').points, 24);
assert.equal(score({ pass_yd: 300 }, thresholds, 'QB', 'week'), 15);
assert.equal(score({ pass_yd: 300 }, thresholds, 'QB', 'projection'), 15);
assert.equal(score({ pts_allow: 0 }, { pts_allow_0: 10 }, 'D/ST', 'week'), 10);
assert.equal(score({ gp: 3, pts_allow: 0 }, { pts_allow_0: 10 }, 'D/ST', 'season'), null);
assert.equal(score({ gp: 3, pts_allow_0: 3 }, { pts_allow_0: 10 }, 'D/ST', 'season'), 30);
assert.equal(score.observed({ gp: 3, rec: 5 }, { unsupported: 1 }, 'TE').points, null);
const native = { gp: 4, _mflScoring: { season: 2026, average: 8.2, points: 30, scoringKey: JSON.stringify(Object.entries(rules).sort(([a], [b]) => a.localeCompare(b))) } };
const opts = { league, statsByPid: { p: native }, playersData: { p: { position: 'TE' } } };
assert.equal(App.LeagueStats.value(App.LeagueStats.buildRows(opts)[0], 'fantasyPoints', { perGame: true }), 8.2);
assert.equal(App.calcPPG(native, rules, 'TE', { season: 2026 }), 8.2);
assert.equal(App.calcPPG(native, rules, 'TE', { season: 2025 }), null);
assert.equal(App.calcPPG(native, { ...rules, rec: 0.5 }, 'TE', { season: 2026 }), null);
assert.equal(App.calcPPG({ ...native, _mflScoring: { ...native._mflScoring, average: null } }, rules, 'TE', { season: 2026 }), null);
const scope = rules => root._liScoringScope({ currentLeagueId: 'L', leagues: [{ ...league, scoring_settings: rules }] });
assert.equal(scope(rules), scope(Object.fromEntries(Object.entries(rules).reverse())));
assert.notEqual(scope(rules), scope({ ...rules, bonus_rec_te: 0 }));
root.currentLeague = { ...league, scoring_settings: { pass_yd: .04 }, rosters: [{ roster_id: 1, players: ['a','b','c','d'] }] };
root.playersData = Object.fromEntries(['a','b','c','d'].map(pid => [pid, { position: 'QB' }]));
const rows = root.leaders({ a: { pass_yd: 0 }, b: { pass_yd: 1 }, c: { pass_yd: -1 }, d: { pass_yd: 0, gp: 0 } }, 'week');
assert.equal(rows.map(row => row.pid).join(','), 'b,a,c', 'rank ahead of display rounding, retain zero/negative, exclude inactive');
(async () => {
    App.SOS = { getWeekStats: async (_, w) => ({ p: w === 1 ? { gp: 1, rec: 5, rec_yd: 50 } : { gp: 0, rec: 0 } }) };
    const log = await App.GameLog.buildPlayerLog('p', 2026, { playersData: opts.playersData, scoring: rules, upToWeek: 2 });
    assert.equal(log[0].pts, 12.5);
    assert.equal(log[1].played, false);
    assert.equal(log[1].pts, null);
    console.log('PASS GM03 scoring across Research, cards, roster, waivers, Compare, scouting, leaders and valuation inputs');
})().catch(error => { console.error(error); process.exitCode = 1; });
