'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const babel = require('@babel/standalone');
const source = babel.transform(fs.readFileSync('js/tabs/lineup.js', 'utf8'), { presets: ['react'] }).code;

// Render the real mobile branch with state/effects, so navigation and lock
// behavior are checked alongside score provenance and absent projections.
async function fixture({ upcoming = false, matchupId = 7, width = 390, rosterView = false, noProjection = false, supported = true, stale = false, withMatchup = false, withBasis = false, withMetrics = false, pro = true, storage = new Map(), seasonData = null, seasonView = null, initialView = 'week', forecasts = {}, forecastsByWeek = {}, scoreRowsByWeek = {}, scoreStatus = 'ready', scoreError = null, lensContext = null } = {}) {
    const state = [], deps = [], pending = [];
    const events = {};
    const loadedForm = {};
    const projectionWeeks = [], scoreWeeks = [], contextWeeks = [], opponentWeeks = [], scoreFeedCalls = [], forecastCaptures = [], planWrites = [];
    let cursor = 0, effectCursor = 0, changed = true, out, refresh;
    const h = (type, props, ...children) => typeof type === 'function'
        ? type({ ...(props || {}), children }) : { type, props: props || {}, children: children.flat(Infinity).filter(x => x != null && x !== false) };
    const React = {
        createElement: h, Fragment: 'fragment',
        useState(initial) {
            const index = cursor++;
            if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
            return [state[index], update => { const next = typeof update === 'function' ? update(state[index]) : update; if (next !== state[index]) { state[index] = next; changed = true; } }];
        },
        useRef(initial) { const index = cursor++; if (!(index in state)) state[index] = { current: initial }; return state[index]; },
        useMemo: fn => fn(), useCallback: fn => fn,
        useEffect(fn, next = []) {
            const index = effectCursor++;
            if (!deps[index] || next.some((x, i) => x !== deps[index][i])) { deps[index] = next; pending.push(fn); }
        },
    };
    const projection = points => ({ available: true, points: { median: points, floor: points, ceiling: points }, matchupGrade: 'B' });
    const result = { week: 2, objective: 'median', mode: 'balanced', projections: { a: projection(0), b: projection(-2.5), c: { available: false, points: { median: 100, floor: 100, ceiling: 100 } }, d: projection(12) }, optimal: { total: 20, starters: [{ slot: 'QB', pid: 'a' }, { slot: 'RB', pid: 'b' }, { slot: 'WR', pid: 'c' }] } };
    const games = ['KC', 'BUF', 'ATL', 'NYJ'].map(team => ({ home: team, away: 'MIA', state: upcoming ? 'upcoming' : 'final', kickoff: new Date(Date.now() + 86400000).toISOString() }));
    const ctx = {
        React, console, setInterval: fn => { refresh = fn; return 1; }, clearInterval() {},
        document: { hidden: false, addEventListener() {}, removeEventListener() {} },
        window: {
            addEventListener: (name, fn) => { events[name] = fn; }, removeEventListener() {},
            wrIsPro: () => pro,
            S: { nflState: { season: 2026 } },
            localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => { planWrites.push({ key, value }); storage.set(key, value); } },
            WR: {
                lineupLensContext: lensContext,
                WaiverPlans: { account: () => 'account:viewer' },
                useViewport: () => ({ width, isPhone: width < 768 }), HeroCard: true, AssetRow: true, CardList: true,
                Sheet: ({ open, children }) => open ? h('dialog', {}, children) : null,
                ActionBar: ({ visible, ...props }) => visible ? h('actionbar', props) : null,
            },
            App: {
                WeeklyProj: { optimalForRoster: (roster, league, options) => { projectionWeeks.push(options.week); return noProjection ? null : { ...result, week: options.week, projections: options.week > 2 ? { ...result.projections, d: projection(30) } : result.projections }; }, formStats: (pid, win) => typeof loadedForm[pid] === 'function' ? loadedForm[pid](win) : loadedForm[pid] || (pid === 'c' ? null : { rollingPPG: pid === 'a' ? 0 : -2.5, high: 0, low: -2.5, games: 2, recentCount: 2 }) },
                StartSit: { normSlot: s => s, FLEX_ALLOWED: {}, BASE_POSITIONS: new Set(['QB', 'RB', 'WR']) },
                NflContext: { loadScores: async week => { scoreWeeks.push(week); return stale ? [] : week > 2 ? games.map(game => ({ ...game, state: 'upcoming', away: 'SEA' })) : games; }, load: async weeks => { contextWeeks.push(...weeks); return {}; }, gameStatus: game => game?.state || 'unknown' },
                Schedule: seasonData ? { buildSeason: async () => seasonData } : undefined,
                LeagueLiveScores: {
                    currentWeek: () => 2,
                    useScores: ({ week, enabled = true }) => { scoreFeedCalls.push({ week, enabled }); return { supported, week, status: scoreStatus, error: scoreError, updatedAt: Date.now(), rows: scoreRowsByWeek[week] || [
                        { roster_id: 1, matchup_id: matchupId, starters: ['a', 'b', 'c'], players_points: { a: 0, b: -2.5 }, points: upcoming ? 0 : -2.5 },
                        { roster_id: 2, matchup_id: matchupId, starters: ['d'], players_points: { d: 0 }, points: 0 },
                    ] }; },
                    rosterPoints: row => row.points,
                    playerPoints: (row, pid) => typeof row?.players_points?.[pid] === 'number' ? row.players_points[pid] : null,
                },
            },
        },
    };
    vm.createContext(ctx);
    const corePositions=fs.readFileSync('js/core.js','utf8');
    vm.runInContext(corePositions.slice(corePositions.indexOf('    // Position colors —'),corePositions.indexOf('    // Age curves default')),ctx);
    vm.runInContext(corePositions.slice(corePositions.indexOf('    window.App.normPos ='),corePositions.indexOf('    // posLabel —')),ctx);
    vm.runInContext(fs.readFileSync('js/shared/scoring-visuals.js', 'utf8'), ctx);
    const fixtureScores = ctx.window.App.LeagueLiveScores;
    vm.runInContext(fs.readFileSync('js/shared/league-live-scores.js', 'utf8'), ctx);
    Object.assign(ctx.window.App.LeagueLiveScores, { currentWeek: fixtureScores.currentWeek, useScores: fixtureScores.useScores });
    vm.runInContext(fs.readFileSync('js/shared/matchup-score-comparison.js', 'utf8'), ctx);
    if (withBasis) {
        ctx.window.App.LeagueStats = { score: raw => raw.pts };
        vm.runInContext(fs.readFileSync('js/shared/roster-lens-basis.js', 'utf8'), ctx);
    }
    const savedForecasts = { players: forecasts, persistent: true };
    const forecastsForWeek = week => forecastsByWeek[week] ? { players: forecastsByWeek[week], persistent: true } : savedForecasts;
    ctx.window.App.LineupForecastSnapshots = { read: (league, week) => forecastsForWeek(week), capture: options => { forecastCaptures.push(options.week); return forecastsForWeek(options.week); } };
    delete ctx.window.App.StartSit;
    vm.runInContext(fs.readFileSync('js/shared/startsit-engine.js', 'utf8'), ctx);
    vm.runInContext(fs.readFileSync('js/shared/roster-lineup-lens.js', 'utf8'), ctx);
    if (withMetrics) {
        ctx.window.React = React;
        vm.runInContext(fs.readFileSync('js/shared/player-metrics.js', 'utf8'), ctx);
    }
    if (withMatchup) {
        vm.runInContext(fs.readFileSync('js/shared/matchup.js', 'utf8'), ctx);
        ctx.window.App.Matchup.resolveOpponentRosterId = async ({ week }) => { opponentWeeks.push(week); return 2; };
    }
    vm.runInContext(fs.readFileSync('js/components/sports-score.js', 'utf8'), ctx);
    vm.runInContext(source, ctx);
    const props = {
        initialView,
        seasonView,
        rosterView,
        myRoster: { roster_id: 1, starters: ['a', 'b', 'c'], players: ['a', 'b', 'c', 'd'] },
        currentLeague: { league_id: '123', season: 2026, scoring_settings: { pts: 1 }, roster_positions: ['QB', 'RB', 'WR'], rosters: [{ roster_id: 2, owner_id: 'owner2' }], users: [{ user_id: 'owner2', display_name: 'Opponent Name' }] },
        playersData: { a: { full_name: 'Zero Starter', team: 'KC', position: 'QB' }, b: { full_name: 'Negative Starter', team: 'BUF', position: 'RB' }, c: { full_name: 'Missing Starter', team: 'ATL', position: 'WR' }, d: { full_name: 'Bench Option', team: 'NYJ', position: 'QB' } },
        statsData: { a: { pts: 40, gp: 4, season: 2026 }, b: { pts: -8, gp: 4, season: 2026 }, c: { pts: 0, gp: 4, season: 2026 }, d: { pts: 20, gp: 4, season: 2026 } },
        statsSeason: 2026,
    };
    async function render() {
        for (let cycle = 0; cycle < 12; cycle++) {
            changed = false; cursor = 0; effectCursor = 0;
            out = ctx.LineupTab(props);
            pending.splice(0).forEach(fn => fn());
            await Promise.resolve(); await Promise.resolve();
            await new Promise(setImmediate);
            if (!changed) return out;
        }
        throw Error('Render did not settle');
    }
    await render();
    return { get out() { return out; }, render, games, props, result, storage, projectionWeeks, scoreWeeks, contextWeeks, opponentWeeks, scoreFeedCalls, forecastCaptures, planWrites, async openLens(context) { events['wr:open-lineup-lens']({ detail: context }); await render(); }, scorePresentation: values => ctx.lineupScorePresentation(values), async loadForm(pid, value) { loadedForm[pid] = value; events['wr:weekly-points-loaded']({ detail: { leagueId: '123' } }); await render(); }, async kickoff(team) { games.find(g => g.home === team).state = 'live'; await refresh(); await render(); } };
}
const all = node => node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(all)] : [];
const textOf = node => node == null ? '' : typeof node === 'object' ? (node.children || []).map(textOf).join('') : String(node);
const select = (out, predicate) => all(out).find(predicate);
const button = (out, label) => select(out, n => n.type === 'button' && textOf(n) === label);
const matchupPanel = node => String(node?.props?.className || '').split(/\s+/).includes('gd-matchup');

async function checkScheduleForecastCoverage() {
    const window = { App: {} };
    const ctx = vm.createContext({ window });
    for (const file of ['js/shared/matchup.js', 'js/utils/schedule-engine.js']) {
        vm.runInContext(fs.readFileSync(file, 'utf8'), ctx, { filename: file });
    }
    const { Matchup, Schedule } = window.App;
    const mine = { roster_id: 1, players: ['a', 'b'], settings: { wins: 1, fpts: 94 } };
    const theirs = { roster_id: 2, players: ['c', 'd'] };
    const league = { id: 'coverage-test', settings: { playoff_week_start: 4 }, rosters: [mine, theirs] };
    Matchup.resolveSeasonOpponents = async () => ({
        1: { oppRosterId: 2, myPts: 94, oppPts: 88 },
        2: { oppRosterId: 2 },
        3: { oppRosterId: 2 },
    });
    let ready = false;
    window.App.WeeklyProj = {
        currentWeek: () => 2,
        optimalForRoster(roster, _league, { week }) {
            const slots = roster.players.map(pid => ({ pid }));
            const projections = Object.fromEntries(roster.players.map(pid => [
                pid,
                { available: true, points: pid === 'd' && week === 2 ? (ready ? { median: 0 } : {}) : { median: 10 } },
            ]));
            return { optimal: { starters: slots, slots }, projections };
        },
    };
    const partial = await Schedule.buildSeason({ league, myRoster: mine });
    assert.equal(partial.summary.record, '1-0');
    assert.equal(partial.weeks[1].winPct, null, 'missing coverage cannot make one side the favorite');
    assert.equal(partial.weeks[2].winPct, 50, 'complete weeks still show their odds');
    assert.equal(partial.summary.projRecord, null);
    assert.equal(partial.summary.projPF, null);
    assert.equal(partial.summary.winPct, null);

    ready = true;
    const recovered = await Schedule.buildSeason({ league, myRoster: mine });
    assert.equal(recovered.weeks[1].oppProj, 10, 'a measured zero counts toward coverage');
    assert.equal(recovered.summary.remainingWeeks, 2, 'partial forecasts do not block a fresh attempt');
    assert.notEqual(recovered.summary.projRecord, null);
}

async function checkKickoffPermutations() {
    const key = 'wr-lineup-plan-v1|123|2026|1|2', ids = ['a','b','c','d'], teams = ['KC','BUF','ATL','NYJ'];
    let count = 0;
    for (const a of ids) for (const b of ids) for (const c of ids) {
        const planned = [a,b,c];
        if (new Set(planned).size !== 3) continue;
        const storage = new Map([[key, JSON.stringify({ 0: a, 1: b, 2: c })]]);
        const h = await fixture({ upcoming: true, rosterView: true, storage });
        h.props.currentLeague.roster_positions = ['WR','WR','WR'];
        for (const player of Object.values(h.props.playersData)) player.position = 'WR';
        h.props.standardLeague = true;
        await h.render();
        const names = Object.fromEntries(Object.entries(h.props.playersData).map(([id, m]) => [m.full_name, id]));
        const read = () => all(h.out).filter(n => n.props.className === 'roster-lineup-player').map(n => names[textOf(n.children[0])]);
        assert.deepEqual(read(), planned);
        for (let mask = 1; mask <= 15; mask++) {
            h.games.forEach((g,i) => { g.state = mask & (1 << i) ? 'live' : 'upcoming'; });
            await h.kickoff(teams[Math.log2(mask & -mask)]);
            const actual = read(), locks = ids.filter((_,i) => mask & (1 << i));
            const label = 'Plan ' + planned + ', locked ' + locks + ', displayed ' + actual;
            assert.ok(actual.length === 3 && actual.every(id => ids.includes(id)) && new Set(actual).size === 3, label);
            const respectsLocks = list => locks.every(id => id === 'd' ? !list.includes(id) : list[ids.indexOf(id)] === id);
            assert.ok(respectsLocks(actual), label);
            if (respectsLocks(planned)) assert.deepEqual(actual, planned, label);
            assert.equal(h.planWrites.length, 0, 'refresh cannot persist ephemeral changes');
            count++;
        }
    }
    assert.equal(count, 360);
}

(async () => {
    await checkScheduleForecastCoverage();
    await checkKickoffPermutations();
    {
    const handoff = { source: 'roster-lineup-lens', accountKey: 'account:viewer', leagueId: '123', season: '2026', rosterId: '1',
        week: 2, slotIndex: 0, incomingPid: 'd', outgoingPid: 'a', ts: Date.now() };
    const review = await fixture({ upcoming: true, lensContext: handoff, initialView: 'matchup' });
    assert.match(textOf(review.out), /From Lineup lens: start Bench Option over Zero Starter/);
    assert.match(textOf(review.out), /LINEUP LENS/);
    assert.equal(review.planWrites.length, 0, 'Reviewing the lens never changes a saved lineup');
    await review.kickoff('NYJ');
    assert.match(textOf(review.out), /suggested swap changed or is locked/);
    assert.doesNotMatch(textOf(review.out), /From Lineup lens: start/);
    const futureReview = await fixture({ upcoming: true, lensContext: { ...handoff, week: 3 } });
    assert.equal(select(futureReview.out, node => node.props['aria-label'] === 'Lineup week').props.value, 3);
    assert.match(textOf(futureReview.out), /From Lineup lens: start Bench Option/);
    assert.equal(futureReview.planWrites.length, 0, 'Future-week handoff is also read-only');
    for (const [basis, averageWindow, label, buttonLabel] of [
        ['average', '3', 'last 3 games average', 'L3'],
        ['average', 'season', 'season average', 'SZN'],
        ['idp-average', '5', 'IDP last 5 games average + projections', 'L5'],
        ['average', 'invalid', 'season average', 'SZN'],
    ]) {
        const averageReview = await fixture({ upcoming: true, lensContext: { ...handoff, basis, averageWindow, comparison: { before: 6, after: 16, delta: 10 } } });
        assert(textOf(averageReview.out).includes('From Lineup lens (' + label + '): start Bench Option'), 'Review names the exact average window');
        assert.match(textOf(averageReview.out), /6\.0 → 16\.0\(\+10\.0\)|6\.0 → 16\.0 \(\+10\.0\)/, 'The original average comparison remains visible beside independent projection metrics');
        const formControls = all(averageReview.out).filter(node => ['Player form window', 'Optimizer form window'].includes(node.props['aria-label']));
        assert(formControls.length > 0);
        for (const controls of formControls) assert.equal(button(controls, buttonLabel)?.props['aria-pressed'], true, 'The Game Day picker uses the same average window');
        assert.equal(averageReview.planWrites.length, 0, 'Choosing an average window for review does not write a lineup');
    }
    const projectedReview = await fixture({ upcoming: true, lensContext: { ...handoff, basis: 'projected', averageWindow: '3' } });
    const projectedForm = select(projectedReview.out, node => node.props['aria-label'] === 'Optimizer form window');
    assert.equal(button(projectedForm, 'L5')?.props['aria-pressed'], true, 'Projected review does not change the independent form window');
    for (const invalid of [{ accountKey: 'account:other' }, { leagueId: 'elsewhere' }, { season: '2025' }, { rosterId: '99' }, { week: 1 }, { ts: Date.now() - 600000 }]) {
        const rejected = await fixture({ upcoming: true, lensContext: { ...handoff, ...invalid } });
        assert(!select(rejected.out, node => node.props.className === 'gd-mobile-sheet'), 'A stale or out-of-scope handoff cannot open a picker');
        assert.equal(rejected.planWrites.length, 0);
    }
    const mountedReview = await fixture({ upcoming: true });
    await mountedReview.openLens(handoff);
    assert.match(textOf(mountedReview.out), /From Lineup lens: start Bench Option/);
    const multiPosition = await fixture({ upcoming: true });
    multiPosition.props.playersData.d.position = 'LB';
    multiPosition.props.playersData.d.fantasy_positions = ['LB', 'QB'];
    await multiPosition.openLens(handoff);
    assert.match(textOf(multiPosition.out), /From Lineup lens: start Bench Option/);
    const multiSheet = select(multiPosition.out, node => node.props.className === 'gd-mobile-sheet');
    select(multiSheet, node => node.type === 'button' && textOf(node).includes('Bench Option')).props.onClick();
    await multiPosition.render();
    assert.equal(JSON.parse(multiPosition.planWrites.at(-1).value)['0'], 'd', 'The same secondary-position swap remains legal when explicitly added to the plan');
    const aliasReview = await fixture({ upcoming: true });
    aliasReview.props.currentLeague.roster_positions = ['QB', 'RB', 'WRRB_FLEX'];
    aliasReview.props.playersData.d.position = 'RB';
    await aliasReview.render();
    await aliasReview.openLens({ ...handoff, slotIndex: 2, outgoingPid: 'c' });
    assert.match(textOf(aliasReview.out), /From Lineup lens: start Bench Option over Missing Starter/);
    }

    const fromOverview = await fixture({ initialView: 'matchup', withMatchup: true });
    assert.equal(button(fromOverview.out, 'Matchup').props['aria-pressed'], true, 'Overview entry opens the matchup immediately');
    assert(select(fromOverview.out, matchupPanel));
    assert(!select(fromOverview.out, n => n.props.id === 'gameday-starting-lineup'), 'Overview entry does not show lineup planning first');
    assert.match(textOf(fromOverview.out), /Opponent Name/, 'The selected league opponent is retained');
    button(fromOverview.out, 'Lineup').props.onClick(); await fromOverview.render();
    assert(select(fromOverview.out, n => n.props.id === 'gameday-starting-lineup'), 'Lineup remains available from the matchup');
    assert(!button(fromOverview.out, 'Season') && !button(fromOverview.out, 'Odds'), 'Game Day keeps only Lineup and Matchup');
    button(fromOverview.out, 'Matchup').props.onClick(); await fromOverview.render();
    fromOverview.props.initialView = 'week'; await fromOverview.render();
    assert.equal(button(fromOverview.out, 'Lineup').props['aria-pressed'], true, 'Ordinary entry resets a mounted destination to Lineup');
    const withoutOpponent = await fixture({ initialView: 'matchup', matchupId: null });
    assert.equal(button(withoutOpponent.out, 'Matchup').props['aria-pressed'], true);
    assert.match(textOf(withoutOpponent.out), /The matchup appears when an opponent and projections are available/, 'Missing opponent context stays in the requested view');

    const idp = await fixture({upcoming:true});
    idp.props.currentLeague.roster_positions=['DL','LB','DB'];
    idp.props.playersData.a.position='EDGE';idp.props.playersData.b.position='MLB';idp.props.playersData.c.position='SS';
    await idp.render();
    for(const [alias,color] of [['EDGE','var(--k-e67e22, #e67e22)'],['MLB','var(--k-1abc9c, #1abc9c)'],['SS','var(--k-e91e63, #e91e63)']]) {
        const badge=select(idp.out,n=>n.props.className==='gd-player-initial gd-pos-'+alias.toLowerCase());
        assert(badge,'Game Day retains '+alias+' as a visible player role');assert.equal(textOf(badge),alias);
        assert.equal(badge.props.style['--gd-position-ink'],color,'Game Day uses the same defensive family color as My Roster');
    }
    const partialProjection = await fixture({ width: 1440, upcoming: true });
    partialProjection.props.standardLeague = true;
    partialProjection.result.projections.a.points = { median: 0, floor: null, ceiling: 11 };
    partialProjection.result.projections.b.points = { median: null, floor: null, ceiling: null };
    await partialProjection.render();
    const partialCell = select(partialProjection.out, n => n.props['aria-label'] === 'Projection breakdown for Zero Starter');
    assert.match(textOf(partialCell), /0\.0—–11/, 'A genuine zero estimate and reported upper bound remain visible');
    const missingCell = select(partialProjection.out, n => n.props['aria-label'] === 'Projection breakdown for Negative Starter');
    assert.equal(textOf(missingCell), '—', 'A published empty points object has no made-up estimate or range');
    const active = await fixture();
    const currentWeekOption = all(active.out).find(node => node.type === 'option' && textOf(node) === 'Wk 2 · Now');
    assert(currentWeekOption, 'the phone week picker identifies the current week with its compact label');
    assert.equal(all(active.out).filter(n => n.props.className === 'gd-scoreboard').length, 1, 'one scoreboard in the existing lineup');
    assert.doesNotMatch(textOf(active.out), /FOLLOW YOUR LINEUP|Submitted starters/);
    assert.equal(select(active.out, n => n.props.className === 'gd-planning-focus'), undefined, 'mobile lineup opens directly on the actionable lineup surface');
    const plan = select(active.out, n => n.props.className === 'gd-working-lineup');
    assert(plan); assert.match(textOf(plan), /partial/);
    const controls = select(active.out, n => n.props.className === 'gd-lineup-controls');
    assert(select(controls, n => n.props['aria-label'] === 'Lineup week'), 'The compact controls keep week navigation');
    assert(select(controls, n => n.props['aria-label'] === 'Optimizer form window'), 'The same compact control group keeps the PPG window');
    assert(select(select(plan, n => n.props.className === 'gd-list-heading mc-lineup-heading'), n => n.props.className === 'mc-lineup-total'), 'Lineup total shares the heading instead of a separate control row');
    assert.doesNotMatch(textOf(plan), /Plan here\. Set your final starters|Only players with verified upcoming games/, 'redundant planning instructions stay out of the mobile lineup');
    assert(select(plan, n => n.props.className === 'gd-scoreboard'), 'live scores stay inside starting lineup');
    assert.match(textOf(plan), /Locked0\.00Final pts/);
    assert.match(textOf(plan), /Locked-2\.50Final pts/);
    const missingRow = select(plan, n => n.type === 'button' && textOf(n).includes('Missing Starter'));
    assert.match(textOf(missingRow), /—Proj—L5 PPG/);
    const starter = select(plan, n => n.type === 'button' && textOf(n).includes('Zero Starter'));
    assert(select(starter, n => n.props.className === 'gd-player-initial gd-pos-qb'), 'Game Day uses the quarterback position color hook');
    assert.match(textOf(starter), /0\.0Proj0\.0L5 PPG/, 'projection and zero PPG are visible without opening the player');
    assert.match(textOf(missingRow), /—Proj—L5 PPG/, 'missing PPG stays unavailable');
    const negativeRow = select(plan, n => n.type === 'button' && textOf(n).includes('Negative Starter'));
    assert(select(negativeRow, n => n.props.className === 'gd-player-initial gd-pos-rb'), 'Game Day uses the running-back position color hook');
    assert(select(missingRow, n => n.props.className === 'gd-player-initial gd-pos-wr'));
    assert.match(textOf(negativeRow), /-2\.5Proj-2\.5L5 PPG/, 'negative PPG is preserved');
    assert.equal(select(starter, n => n.props.className === 'gd-player-actual is-neutral').children[0].children[0], '0.00', 'real zero actual leads the row without a fabricated grade');
    assert(select(missingRow, n => n.props.className === 'gd-player-actual is-neutral' && textOf(n) === '—Final pts'), 'missing final remains a dash in the actual score card');
    assert(!select(starter, n => String(n.props.className).includes('gd-score-comparison')), 'no saved pregame means no comparison');

    const graded = await fixture({ forecasts: { a: { kind: 'pregame', points: 0 }, b: { kind: 'pregame', points: -5 }, c: { kind: 'pregame', points: 12 } } });
    const gradedRows = all(graded.out).filter(n => n.type === 'button' && String(n.props.className).includes('has-actual-score'));
    assert(select(gradedRows[0], n => n.props.className === 'gd-player-actual is-typical'), 'a completed zero can be near a zero forecast');
    assert.match(textOf(gradedRows[0]), /Near forecast · vs saved pregame 0\.0/);
    assert(select(gradedRows[1], n => n.props.className === 'gd-player-actual is-strong'), 'a negative actual above a more negative forecast preserves signed comparison');
    assert(select(gradedRows[2], n => n.props.className === 'gd-player-actual is-neutral'), 'missing final actual cannot be graded');
    const compare = values => active.scorePresentation({ tracking: true, submitted: true, state: 'final', gamesFresh: true, scoreStatus: 'ready', scoreError: null, scoresSupported: true, actual: 20, forecast: { kind: 'pregame', points: 10 }, ...values });
    assert.equal(compare({}).tone, 'strong');
    assert.equal(compare({ actual: 2 }).tone, 'quiet');
    assert.equal(compare({ actual: 12 }).tone, 'typical', 'the twenty percent boundary stays in the typical band');
    for (const values of [{ state: 'live' }, { state: 'locked' }, { state: 'unknown' }, { gamesFresh: false }, { scoreStatus: 'stale' }, { scoreStatus: 'refreshing' }, { scoreStatus: 'error' }, { scoreError: 'Refresh failed' }, { scoresSupported: false }, { forecast: { kind: 'first-view', points: 10 } }, { forecast: { kind: 'pregame', points: null } }, { actual: null }]) {
        assert.equal(compare(values).tone, 'neutral', 'only a fresh final with a finite saved pregame score can receive a grade');
        assert.equal(compare(values).comparison, null);
    }
    assert.equal(compare({ state: 'upcoming' }), null, 'a later kickoff never becomes an invented zero actual');
    assert.equal(compare({ submitted: false }), null, 'a locally assigned bench player cannot inherit submitted starter points');
    assert.equal(compare({ tracking: false }), null, 'future planning cannot display current actual points');
    const staleFantasy = await fixture({ forecasts: { a: { kind: 'pregame', points: 12 } }, scoreStatus: 'stale', scoreError: 'Refresh failed' });
    const staleFantasyRow = select(staleFantasy.out, n => n.type === 'button' && textOf(n).includes('Zero Starter'));
    assert(select(staleFantasyRow, n => n.props.className === 'gd-player-actual is-neutral' && textOf(n) === '0.00Last available pts'), 'fresh final NFL status cannot grade an old fantasy-feed zero');
    assert(!select(staleFantasyRow, n => String(n.props.className).includes('gd-score-comparison')), 'stale fantasy feed removes the pregame comparison');
    await graded.kickoff('KC');
    const liveCard = select(graded.out, n => n.props.className === 'gd-player-actual is-neutral' && /Live pts/.test(textOf(n)));
    assert(liveCard, 'the live card stays neutral blue even with a saved pregame forecast');
    starter.props.onClick(); await active.render();
    assert.equal(button(active.out, 'Empty this slot').props.disabled, true);
    assert(!all(active.out).some(n => n.type === 'button' && textOf(n).includes('Bench Option')));

    const roster = await fixture({ rosterView: true });
    const board = select(roster.out, n => n.props.className === 'gd-scoreboard');
    assert.match(textOf(board), /Week 2.*Opponent Name/);
    assert.match(textOf(board), /-2\.50/);
    assert.match(textOf(board), /0\.00/);
    const rows = out => all(out).filter(n => n.props.className === 'roster-lineup-row');
    assert.equal(rows(roster.out).length, 3);
    assert(rows(roster.out).every(n => n.props.disabled));
    assert.match(textOf(rows(roster.out)[0]), /Final · Locked.*0\.00Actual/);
    assert.match(textOf(rows(roster.out)[1]), /-2\.50Actual/);
    assert.match(textOf(rows(roster.out)[2]), /—Actual/);
    assert(select(roster.out, n => n.type === 'details' && textOf(n).includes('Scoring & lineup rules')));

    await roster.loadForm('a', { rollingPPG: 8.3, high: 8.3, low: 8.3, games: 1, recentCount: 1 });
    assert.match(textOf(roster.out), /8\.3L5 PPG/, 'weekly history arrival updates roster PPG without leaving the page');
    const pregame = await fixture({ upcoming: true, rosterView: true });
    assert.equal(select(pregame.out, n => n.props.className === 'gd-scoreboard'), undefined, 'no scoreboard before kickoff');
    assert.doesNotMatch(textOf(pregame.out), /Actual|Saved proj/);
    assert(rows(pregame.out).every(n => !n.props.disabled));
    assert.match(textOf(rows(pregame.out)[0]), /0\.0Proj0\.0L5 PPG/);
    rows(pregame.out)[0].props.onClick(); await pregame.render();
    const replacement = rows(pregame.out).find(n => textOf(n).includes('Bench Option'));
    assert(replacement, 'pregame picker offers eligible bench player');
    replacement.props.onClick(); await pregame.render();
    assert.match(textOf(rows(pregame.out)[0]), /Bench Option.*Local plan/);
    await pregame.kickoff('KC');
    assert.match(textOf(rows(pregame.out)[0]), /Zero Starter.*Live · Locked/);
    assert(rows(pregame.out)[0].props.disabled, 'submitted starter replaces unsubmitted draft at kickoff');
    assert(!rows(pregame.out)[1].props.disabled, 'later game remains editable');
    assert(select(pregame.out, n => n.props.className === 'gd-scoreboard'), 'scoreboard appears automatically at kickoff');
    assert.match(textOf(rows(pregame.out)[1]), /—Actual/, 'later games are not misleading zero scores');

    const stale = await fixture({ upcoming: true, rosterView: true, stale: true });
    assert(rows(stale.out).every(n => n.props.disabled), 'unknown status cannot unlock players');
    const missing = await fixture({ rosterView: true, noProjection: true });
    assert.match(textOf(missing.out), /Zero Starter.*0\.00Actual/);
    const unsupported = await fixture({ rosterView: true, supported: false });
    assert.match(textOf(unsupported.out), /Scoring unavailable/);
    const bye = await fixture({ matchupId: null, rosterView: true });
    assert.doesNotMatch(textOf(select(bye.out, n => n.props.className === 'gd-scoreboard')), /Opponent Name/);
    const unreported = await fixture({ width: 1440, scoreRowsByWeek: { 2: [] } });
    unreported.props.standardLeague = true;
    await unreported.render();
    assert.match(textOf(unreported.out), /Awaiting scores/);
    assert.doesNotMatch(textOf(unreported.out), /Last available scores/);
    const disconnected = await fixture({ width: 1440, scoreRowsByWeek: { 2: [] }, scoreStatus: 'error', scoreError: 'Offline' });
    disconnected.props.standardLeague = true;
    await disconnected.render();
    assert.match(textOf(disconnected.out), /Scores unavailable/);
    unreported.props.myRoster = null;
    await unreported.render();
    assert.match(textOf(unreported.out), /No team is linked/);
    assert(button(unreported.out, 'League standings'));
    assert(!select(unreported.out, n => n.props['aria-label'] === 'Lineup week'));
    const desktop = await fixture({ width: 1280 });
    assert.doesNotMatch(textOf(desktop.out), /FOLLOW YOUR LINEUP/);
    assert(select(select(desktop.out, n => n.props.id === 'gameday-starting-lineup'), n => n.props.className === 'gd-scoreboard'));
    for (const width of [390,768,1440]) {
        const fallback = await fixture({ width, noProjection: true });
        fallback.props.standardLeague = true;
        await fallback.render();
        const submitted = select(fallback.out, n => n.props.className === 'gd-submitted-lineup');
        assert.match(textOf(submitted), /Zero StarterKC0\.00/);
        assert.match(textOf(submitted), /Negative StarterBUF-2\.50/);
        assert.match(textOf(submitted), /Missing StarterATL—/);
        assert.match(textOf(fallback.out), /Weekly projections are unavailable/);
        assert.equal(all(fallback.out).filter(n => n.props.className === 'gd-scoreboard').length, 1);
        button(fallback.out, 'Matchup').props.onClick(); await fallback.render();
        assert.equal(button(fallback.out, 'Matchup').props['aria-pressed'], true);
        assert(select(fallback.out,n => n.props['aria-label'] === 'Matchup week'));
        assert.equal(fallback.planWrites.length, 0);
    }
    const linkedMatchup = await fixture({ width: 1440, initialView: 'matchup', withMatchup: true });
    linkedMatchup.props.standardLeague = true; await linkedMatchup.render();
    assert.equal(button(linkedMatchup.out, 'Matchup').props['aria-pressed'], true);
    assert(select(linkedMatchup.out,n => n.props['aria-label'] === 'Weekly matchup breakdown'));
    button(linkedMatchup.out, 'Lineup').props.onClick(); await linkedMatchup.render();
    assert(select(linkedMatchup.out,n => n.props.id === 'gameday-starting-lineup'));
    const widePlanner = await fixture({ width: 1440, upcoming: true });
    widePlanner.props.standardLeague = true;
    await widePlanner.render();
    const slotGroup = () => select(widePlanner.out, n => n.props['data-gd-slot'] === 0);
    const slotToggle = () => select(slotGroup(), n => n.props.className === 'gd-slot-toggle');
    assert.equal(slotToggle().type, 'button');
    assert.match(slotToggle().props['aria-label'], /QB lineup slot, Zero Starter/);
    select(slotGroup(), n => typeof n.props.onClick === 'function').props.onClick();
    await widePlanner.render();
    assert.equal(slotToggle().props['aria-expanded'], true);
    const choice = select(slotGroup(), n => n.props['aria-label'] === 'Start Bench Option at QB');
    assert.equal(choice.type, 'button');
    assert.equal(choice.props.disabled, false);
    assert(!widePlanner.planWrites.length, 'opening a slot with the keyboard leaves the plan unchanged');
    for (const width of [820,1180]) {
        const season = await fixture({ width, noProjection: true });
        season.props.standardLeague = true;
        season.props.leagueSkin = { type: 'dynasty', features: { showPlayoffOdds: false } };
        await season.render();
        assert(!button(season.out, 'Survival odds') && !button(season.out, 'Season odds'));
        season.props.leagueSkin.features.showPlayoffOdds = true;
        await season.render();
        button(season.out, 'Season odds').props.onClick(); await season.render();
        assert.match(textOf(season.out), /Season odds are unavailable/);
        season.props.seasonView = 'season'; await season.render();
        assert(select(season.out, n => n.props.className === 'gd-season-rail'));
        assert(!select(season.out,n => n.props['aria-label'] === 'Game Day views'));
        season.props.seasonView = 'odds'; await season.render();
        assert.match(textOf(season.out), /Season odds are unavailable/);
        assert(!select(season.out,n => n.props['aria-label'] === 'Lineup week'));
        assert.equal(season.planWrites.length,0);
    }
    const beforeKickoff = await fixture({ upcoming: true });
    assert(!select(beforeKickoff.out, n => n.props.className === 'gd-scoreboard'), 'no pregame score panel');
    const upcomingRow = select(beforeKickoff.out, n => n.type === 'button' && textOf(n).includes('Zero Starter'));
    const upcomingKickoff = new Date(beforeKickoff.games[0].kickoff).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    assert(textOf(upcomingRow).includes(upcomingKickoff), 'scheduled players show their verified game date and kickoff time');
    assert.doesNotMatch(textOf(upcomingRow), /Upcoming/, 'scheduled player rows no longer use the vague upcoming label');
    const tablet = await fixture({ width: 768, rosterView: true });
    assert.match(textOf(tablet.out), /Starting lineup/);
    assert.equal(select(tablet.out, n => n.props.className === 'gd-mobile'), undefined);
    for (const width of [390, 1280]) {
        const forecast = await fixture({ width, withMatchup: true });
        if (width < 768) {
            assert(!select(forecast.out, matchupPanel), 'lineup opens directly without a duplicate matchup analysis above players');
            button(forecast.out, 'Matchup').props.onClick(); await forecast.render();
        }
        const breakdown = select(forecast.out, matchupPanel);
        assert(breakdown, 'matchup is visible on both viewport branches');
        assert.match(textOf(breakdown), /Position strength.*Show all players/);
        assert.doesNotMatch(textOf(breakdown), /Slot by slot/);
        assert.equal(all(breakdown).filter(n => n.props['data-slot-index'] != null).length, 0, 'Player comparisons wait inside their position rows');
        button(forecast.out, 'Show all players').props.onClick(); await forecast.render();
        const expandedBreakdown = select(forecast.out, matchupPanel);
        const comparisonRows = all(expandedBreakdown).filter(n => n.props['data-slot-index'] != null);
        assert.equal(comparisonRows.length, 3);
        assert.equal(new Set(comparisonRows.map(n => n.props['data-slot-index'])).size, 3, 'The unified comparison covers each actual starting slot once');
        if (width < 768) {
            assert.match(breakdown.props.className, /gd-matchup-compact/, 'phone matchup uses the denser layout');
            assert.doesNotMatch(textOf(breakdown), /Projected points · your lineup plan|Their current lineup:|Green: your edge/, 'phone matchup leaves desktop-only explanations out');
        } else {
            assert.doesNotMatch(breakdown.props.className, /gd-matchup-compact/, 'desktop matchup keeps its full layout');
            assert.doesNotMatch(textOf(breakdown), /tap a row for players|against their saved projections/);
            assert.match(textOf(expandedBreakdown), /Submitted starters.*pregame/, 'desktop actual review identifies the submitted lineup and baseline');
        }
        assert(!all(forecast.out).some(n => ['details', 'dialog'].includes(n.type) && textOf(n).includes('Position strength')), 'analysis requires no expansion or sheet');
        assert.doesNotMatch(textOf(forecast.out), /view their lineup|View opponent breakdown/);
        const free = await fixture({ width, withMatchup: true, pro: false });
        if (width < 768) { button(free.out, 'Matchup').props.onClick(); await free.render(); }
        assert(select(free.out, matchupPanel));
        assert.doesNotMatch(textOf(free.out), /Your biggest edge|Win probability|Show all players|Slot by slot/);
        const pregameForecast = await fixture({ width, withMatchup: true, upcoming: true });
        if (width < 768) { button(pregameForecast.out, 'Matchup').props.onClick(); await pregameForecast.render(); }
        const pregameBreakdown = select(pregameForecast.out, matchupPanel);
        assert(pregameBreakdown && !button(pregameBreakdown, 'Actual vs proj'), 'pregame keeps the projection outlook without fake actuals');
        assert.match(textOf(pregameBreakdown), /Forecast unavailable.*Lineup plan.*Optimal lineup/, 'the incomplete forecast still identifies the two lineup bases');
        assert.doesNotMatch(textOf(pregameBreakdown), /Win probability/, 'partial lineups have no matchup probability');
    }

    // Reviewing actuals uses the submitted score feed even when the optimizer
    // or the local starting plan disagrees. Started games stay in actual review.
    const review = await fixture({ initialView: 'matchup', withMatchup: true, forecasts: { a: { kind: 'pregame', points: 0 }, b: { kind: 'pregame', points: -5 }, c: { kind: 'first-view', points: 10 }, d: { kind: 'pregame', points: 12 } } });
    review.result.optimal.starters[0].pid = 'd';
    await review.render();
    let reviewPanel = select(review.out, matchupPanel);
    assert.equal(reviewPanel.props['data-score-view'], 'actual', 'started submitted scores automatically select actual review');
    assert(!button(reviewPanel, 'Actual vs proj') && !button(reviewPanel, 'Projection'), 'actual review needs no redundant display switch');
    assert.match(textOf(reviewPanel), /Your team.*-2\.50.*Opponent Name.*0\.00/, 'review header preserves provider zero and negative team totals');
    assert.doesNotMatch(textOf(reviewPanel), /Final points/, 'an incomplete opponent lineup cannot promote the whole matchup to a final');
    assert(!textOf(reviewPanel).includes('Win probability'), 'final actual totals are not mixed with a fresh win forecast');
    button(reviewPanel, 'Show all players').props.onClick(); await review.render();
    const ownReviewNames = out => all(select(out, matchupPanel)).filter(node => node.props.className === 'gd-matchup-player gd-matchup-you').map(node => textOf(node.children[1]));
    assert.deepEqual(ownReviewNames(review.out), ['Zero Starter', 'Negative Starter', 'Missing Starter'], 'the actual panel reads submitted starters rather than the optimizer’s preferred quarterback');
    const actualReviewRows = all(select(review.out, matchupPanel)).filter(node => node.props['data-slot-index'] != null);
    assert.match(textOf(actualReviewRows[0]), /Zero Starter0\.00Pregame\s*0\.0/, 'a submitted zero keeps its saved zero baseline');
    assert.match(textOf(actualReviewRows[1]), /Negative Starter-2\.50Pregame\s*-5\.0/, 'signed individual actuals stay distinct from projections');
    assert.match(textOf(actualReviewRows[2]), /Missing Starter—First view\s*10\.0/, 'missing actuals and non-pregame sources stay explicit');
    assert.match(textOf(actualReviewRows[1]), /Opponent.*Not reported—/, 'a truncated submitted opponent list stays unreported rather than an empty zero slot');
    const staleReview = await fixture({ initialView: 'matchup', withMatchup: true, scoreStatus: 'stale', scoreError: 'Refresh failed', forecasts: { a: { kind: 'pregame', points: 20 }, b: { kind: 'pregame', points: 20 } } });
    assert.match(textOf(select(staleReview.out, matchupPanel)), /Last available points/);
    button(staleReview.out, 'Show all players').props.onClick(); await staleReview.render();
    assert(!all(select(staleReview.out, matchupPanel)).some(node => String(node.props.className).startsWith('gd-review-player-points') && /is-strong|is-quiet|is-typical/.test(node.props.className)), 'stale actuals cannot keep final-performance coloring');
    assert(!all(select(staleReview.out, matchupPanel)).some(node => node.type === 'em' && /vs pregame/.test(textOf(node))), 'stale actuals lose final variance claims');
    const actualWithoutProjection = await fixture({ initialView: 'matchup', withMatchup: true, noProjection: true });
    assert.match(textOf(select(actualWithoutProjection.out, matchupPanel)), /Your team.*-2\.50.*Opponent Name.*0\.00/, 'submitted actual review does not depend on optimizer projections being available');

    // Pregame benchmarks use the selected league's stats on phone and desktop.
    // Kickoff switches to actuals; neither display can write lineup plans or baselines.
    for (const width of [390, 1280]) {
        const basis = await fixture({ initialView: 'matchup', width, upcoming: true, withMatchup: true, withBasis: true });
        const sourceRoster = JSON.stringify(basis.props.myRoster);
        const sourceProjections = JSON.stringify(basis.result.projections);
        const savedBefore = JSON.stringify([...basis.storage]);
        const picker = select(basis.out, node => node.props['aria-label'] === 'Matchup point comparison basis');
        assert(picker, 'Pregame matchup receives the selected league benchmark context');
        assert.deepEqual(all(picker).filter(n => n.type === 'option').map(n => n.props.value), ['projected', 'average'], 'Offense and team-defense leagues omit IDP average');
        picker.props.onChange({ target: { value: 'idp-average' } }); await basis.render();
        assert.equal(select(basis.out, n => n.props['aria-label'] === 'Matchup point comparison basis').props.value, 'projected', 'An unsupported saved IDP basis falls back to projections');
        picker.props.onChange({ target: { value: 'average' } }); await basis.render();
        const panel = select(basis.out, matchupPanel);
        assert.equal(panel.props['data-score-view'], 'average');
        assert.match(textOf(panel), /2026 average points/);
        assert.match(textOf(select(panel, node => node.props.className === 'gd-matchup-teams')), /Your team8\.0.*Opponent Name8\.0/, 'Pregame lineups use league-scored averages on both sides');
        button(basis.out, 'Show all players').props.onClick(); await basis.render();
        const myRows = all(select(basis.out, matchupPanel)).filter(node => node.props['data-slot-index'] != null);
        assert.match(textOf(myRows[0]), /Zero Starter10\.0Avg · 4 games/);
        assert.match(textOf(myRows[1]), /Negative Starter-2\.0Avg · 4 games/);
        assert.match(textOf(myRows[2]), /Missing Starter0\.0Avg · 4 games/, 'A verified average zero remains readable');
        assert.doesNotMatch(textOf(select(basis.out, matchupPanel)), /Win probability|vs pregame/);
        basis.props.statsSeason = 2025; await basis.render();
        assert.match(textOf(select(select(basis.out, matchupPanel), node => node.props.className === 'gd-matchup-teams')), /Your team—.*Opponent Name—/, 'The explicitly supplied stats season takes precedence over the league label');
        basis.props.statsSeason = 2026; await basis.render();
        await basis.kickoff('KC');
        assert.equal(select(basis.out, matchupPanel).props['data-score-view'], 'actual', 'Kickoff restores submitted actual scores automatically');
        assert(!select(basis.out, node => node.props['aria-label'] === 'Matchup point comparison basis'), 'Historical averages cannot replace live actual scoring');
        assert.equal(JSON.stringify(basis.props.myRoster), sourceRoster);
        assert.equal(JSON.stringify(basis.result.projections), sourceProjections);
        assert.equal(JSON.stringify([...basis.storage]), savedBefore, 'Display selection cannot write lineup plans or captured pregame records');
    }

    // Past matchup review has its own score read and archived baseline. It must
    // not create a past lineup plan or move the live planner into a closed week.
    const historicalRows = [
        { roster_id: 1, matchup_id: 4, starters: ['d', 'b', 'c'], players_points: { d: 23, b: -3, c: 0 }, points: 20 },
        { roster_id: 2, matchup_id: 4, starters: ['a'], players_points: { a: 0 }, points: 0 },
    ];
    const history = await fixture({ initialView: 'matchup', withMatchup: true, scoreRowsByWeek: { 1: historicalRows }, forecastsByWeek: { 1: { d: { kind: 'pregame', points: 20 }, b: { kind: 'pregame', points: -5 }, c: { kind: 'pregame', points: 0 }, a: { kind: 'pregame', points: 0 } } } });
    const rosterBeforeReview = JSON.stringify(history.props.myRoster);
    const matchupWeek = select(history.out, node => node.type === 'select' && node.props['aria-label'] === 'Matchup week');
    assert(matchupWeek && all(matchupWeek).some(node => node.type === 'option' && node.props.value === 1), 'completed weeks are discoverable in the dedicated matchup picker');
    matchupWeek.props.onChange({ target: { value: '1' } }); await history.render();
    let historyPanel = select(history.out, matchupPanel);
    assert.equal(select(historyPanel, node => node.type === 'select' && node.props['aria-label'] === 'Matchup week').props.value, 1);
    assert.match(textOf(historyPanel), /Week 1.*Your team.*20\.00.*0\.00/, 'a completed matchup displays its own provider totals');
    assert(history.scoreFeedCalls.some(call => call.week === 1 && call.enabled), 'historical review requests the chosen submitted score week');
    assert(history.scoreWeeks.includes(1), 'historical game-final evidence uses the selected past week');
    assert(!history.projectionWeeks.includes(1), 'reviewing a past week never requests a new historical lineup optimization');
    assert(!history.forecastCaptures.includes(1), 'reviewing cannot overwrite the archived baseline with a new estimate');
    assert(!history.planWrites.some(write => write.key.startsWith('wr-lineup-plan-v1|') && write.key.endsWith('|1')), 'past review never creates or changes a closed-week lineup plan');
    assert.equal(JSON.stringify(history.props.myRoster), rosterBeforeReview, 'read-only review never mutates the managed roster');
    button(history.out, 'Show all players').props.onClick(); await history.render();
    assert.deepEqual(ownReviewNames(history.out), ['Bench Option', 'Negative Starter', 'Missing Starter'], 'past review displays that week’s submitted players');
    assert.match(textOf(select(history.out, matchupPanel)), /Bench Option23\.00Pregame\s*20\.0/, 'past player details use the archived week’s projection');
    button(history.out, 'Lineup').props.onClick(); await history.render();
    const primaryWeek = select(history.out, node => node.type === 'select' && node.props['aria-label'] === 'Lineup week');
    assert.equal(primaryWeek.props.value, 2, 'returning to Lineup keeps the live planning week');
    assert(all(primaryWeek).filter(node => node.type === 'option').every(node => node.props.value >= 2), 'past weeks are absent from the primary planning picker');
    primaryWeek.props.onChange({ target: { value: '1' } }); await history.render();
    assert.equal(select(history.out, node => node.type === 'select' && node.props['aria-label'] === 'Lineup week').props.value, 2, 'a forged earlier planning selection is clamped to the live week');
    assert(!history.planWrites.some(write => write.key.startsWith('wr-lineup-plan-v1|') && write.key.endsWith('|1')), 'the primary planner cannot write a historical plan through its change handler');

    // Moving the planner to a later week must not silently move the review.
    primaryWeek.props.onChange({ target: { value: '4' } }); await history.render();
    button(history.out, 'Matchup').props.onClick(); await history.render();
    assert.equal(select(history.out, node => node.props['aria-label'] === 'Matchup week').props.value, 1);
    assert.match(textOf(select(history.out, matchupPanel)), /20\.00/);

    // Apply Optimal must follow the selected history window even when the
    // weekly projection ranks the two quarterbacks in the opposite order.
    for (const view of [{ rosterView: true, width: 390 }, { rosterView: true, width: 1280 }, { width: 390 }, { width: 1280 }]) {
        const f = await fixture({ ...view, upcoming: true });
        f.result.projections.c.available = true;
        f.props.playersData.b.injury_status = 'Questionable';
        f.props.playersData.c.injury_status = 'Doubtful';
        const form = value => ({ rollingPPG: value, high: value, low: value, games: 8, recentCount: 5 });
        await f.loadForm('a', win => form(({ 3: 5, 5: 20, 8: 6, season: 22 })[win]));
        await f.loadForm('d', win => form(({ 3: 30, 5: 10, 8: 25, season: 2 })[win]));
        await f.loadForm('c', form(0));
        assert(select(f.out, n => n.props.className === 'lineup-injury is-danger' && textOf(n) === 'Doubtful'));
        assert(select(f.out, n => n.props.className === 'lineup-injury is-caution' && textOf(n) === 'Questionable'));
        const unsafeApply = button(f.out, 'Apply Optimal') || button(f.out, 'Use optimal in my plan');
        assert(!unsafeApply || unsafeApply.props.disabled, 'Unknown participation cannot be auto-filled as confirmed availability');
        delete f.props.playersData.b.injury_status; delete f.props.playersData.c.injury_status;
        await f.render();
        const apply = async () => {
            const applyButton = button(f.out, 'Apply Optimal') || button(f.out, 'Use optimal in my plan');
            if (applyButton) { assert(!applyButton.props.disabled); applyButton.props.onClick(); await f.render(); }
            const done = button(f.out, 'Done');
            if (done) { done.props.onClick(); await f.render(); }
        };
        const starterArea = () => select(f.out, n => n.props.className === (view.rosterView ? 'roster-lineup-players' : view.width === 390 ? 'gd-player-list' : 'lineup-slot-0'));
        const chosen = () => {
            if (view.rosterView || view.width === 390) return textOf(starterArea());
            // Desktop starter rows are the clickable divs above the bench table.
            return all(f.out).filter(n => n.type === 'div' && n.props.onClick && n.props.style?.cursor === 'pointer').map(textOf).join('|');
        };
        await apply();
        assert.match(chosen(), /Zero Starter/, 'default L5 keeps higher rolling average despite lower weekly projection');
        button(f.out, 'L3').props.onClick(); await f.render();
        await apply();
        assert.match(chosen(), /Bench Option/, 'L3 uses the quarterback leading over that window');
        assert.match(chosen(), /Negative Starter/, 'real negative PPG remains eligible');
        assert.match(chosen(), /Missing Starter/, 'real zero PPG remains eligible');
        button(f.out, 'L5').props.onClick(); await f.render();
        await apply();
        assert.match(chosen(), /Zero Starter/, 'changing the window recomputes the applied lineup');
        button(f.out, 'L8').props.onClick(); await f.render();
        await apply();
        assert.match(chosen(), /Bench Option/);
        button(f.out, 'SZN').props.onClick(); await f.render();
        await apply();
        assert.match(chosen(), /Zero Starter/);
        await f.kickoff('KC');
        const lockedApply = button(f.out, 'Apply Optimal');
        assert(!lockedApply || lockedApply.props.disabled, 'auto-fill cannot bypass kickoff locks');
    }

    const sorted = await fixture({ upcoming: true, rosterView: true });
    await sorted.loadForm('a', { rollingPPG: 20 });
    await sorted.loadForm('d', { rollingPPG: 10 });
    rows(sorted.out)[0].props.onClick(); await sorted.render();
    let picker = select(sorted.out, n => n.props.className === 'roster-lineup-picker');
    assert(textOf(picker).indexOf('Zero Starter') < textOf(picker).indexOf('Bench Option'), 'picker sorts highest average first, not projection');
    await sorted.loadForm('d', { rollingPPG: 30 });
    picker = select(sorted.out, n => n.props.className === 'roster-lineup-picker');
    assert(textOf(picker).indexOf('Bench Option') < textOf(picker).indexOf('Zero Starter'), 'new history reorders the picker');
    assert(button(sorted.out, 'Apply Optimal').props.disabled, 'missing history cannot silently become zero or blank a slot');
    assert.match(textOf(sorted.out), /More eligible players with game history/);
    const flex = await fixture({ upcoming: true, rosterView: true });
    flex.result.projections.c.available = true;
    flex.props.currentLeague.roster_positions = ['QB', 'RB', 'WR', 'SUPER_FLEX'];
    await flex.loadForm('a', { rollingPPG: 10 });
    await flex.loadForm('d', { rollingPPG: 20 });
    await flex.loadForm('c', { rollingPPG: 0 });
    assert(!button(flex.out, 'Apply Optimal').props.disabled);
    button(flex.out, 'Apply Optimal').props.onClick(); await flex.render();
    const flexRows = rows(flex.out);
    assert.equal(flexRows.length, 4);
    assert.match(textOf(flexRows[0]), /QB.*Bench Option/);
    assert.match(textOf(flexRows[3]), /SUPER FLEX.*Zero Starter/, 'remaining quarterback fills superflex without duplication');
    flex.props.myRoster.taxi = ['d']; await flex.render();
    assert(button(flex.out, 'Apply Optimal').props.disabled, 'taxi players cannot fill active slots');
    flex.props.myRoster.taxi = []; flex.props.myRoster.reserve = ['d']; await flex.render();
    assert(button(flex.out, 'Apply Optimal').props.disabled, 'reserve players cannot fill active slots');
    flex.props.myRoster.reserve = []; flex.props.playersData.d.injury_status = 'Out'; await flex.render();
    assert(button(flex.out, 'Apply Optimal').props.disabled, 'out players cannot fill active slots despite strong history');

    // Week planning follows the selected NFL week without unlocking the live
    // lineup. Plans remain independent across weeks, leagues and page reloads.
    const nextWeek = out => select(out, node => node.type === 'button' && node.props['aria-label'] === 'Next lineup week');
    const prevWeek = out => select(out, node => node.type === 'button' && node.props['aria-label'] === 'Previous lineup week');
    const planList = out => select(out, node => node.props.className === 'gd-player-list');
    const future = await fixture({ withMatchup: true });
    assert(prevWeek(future.out).props.disabled, 'cannot navigate before the live week');
    nextWeek(future.out).props.onClick(); await future.render();
    assert.match(textOf(future.out), /Future lineup · saved on this device/);
    assert(future.projectionWeeks.includes(3), 'projections request the selected future week');
    assert(future.scoreWeeks.includes(3), 'kickoff states request the selected future week');
    assert(future.contextWeeks.includes(3), 'NFL opponents request the selected future week');
    assert(future.scoreFeedCalls.some(call => call.week === 3 && call.enabled), 'future-week opponent comes from the selected board');
    assert.deepEqual(future.opponentWeeks, [], 'no parallel opponent lookup may override the selected board');
    assert(!select(future.out, node => node.props.className === 'gd-scoreboard'), 'future plan never displays this week’s actual scoreboard');
    select(planList(future.out), node => node.type === 'button' && textOf(node).includes('Zero Starter')).props.onClick(); await future.render();
    const futurePick = select(future.out, node => node.type === 'button' && textOf(node).includes('Bench Option'));
    assert(futurePick && !futurePick.props.disabled, 'current-week finals do not lock a future-week replacement');
    assert.match(textOf(futurePick), /30\.0Proj/, 'replacement uses the future-week projection');
    futurePick.props.onClick(); await future.render();
    assert.match(textOf(planList(future.out)), /Bench Option/);
    nextWeek(future.out).props.onClick(); await future.render();
    assert.match(textOf(planList(future.out)), /Zero Starter/, 'a different future week has its own starting plan');
    prevWeek(future.out).props.onClick(); await future.render();
    assert.match(textOf(planList(future.out)), /Bench Option/, 'switching back restores that week’s plan');
    prevWeek(future.out).props.onClick(); await future.render();
    assert.match(textOf(planList(future.out)), /Zero Starter.*Locked0\.00Final pts/, 'the live week keeps submitted-player locks');
    const reloaded = await fixture({ storage: future.storage });
    nextWeek(reloaded.out).props.onClick(); await reloaded.render();
    assert.match(textOf(planList(reloaded.out)), /Bench Option/, 'the week plan survives a page reload');
    reloaded.props.currentLeague.league_id = '456'; await reloaded.render();
    nextWeek(reloaded.out).props.onClick(); await reloaded.render();
    assert.match(textOf(planList(reloaded.out)), /Zero Starter/, 'saved plans cannot leak into another league');
    const unverifiedFuture = await fixture({ stale: true });
    nextWeek(unverifiedFuture.out).props.onClick(); await unverifiedFuture.render();
    select(planList(unverifiedFuture.out), node => node.type === 'button' && textOf(node).includes('Zero Starter')).props.onClick(); await unverifiedFuture.render();
    assert(!select(unverifiedFuture.out, node => node.type === 'button' && textOf(node).includes('Bench Option')).props.disabled, 'a local future plan remains editable before the future schedule loads');
    assert(!button(unverifiedFuture.out, 'Use optimal in my plan'), 'missing schedule evidence cannot enable auto-fill');

    const coverage = await fixture({ upcoming: true, seasonView: 'season', seasonData: { byeWatch: [{ week: 8, count: 2, positions: ['WR', 'WR'] }, { week: 4, count: 1, positions: ['QB'] }, { week: 12, count: 1, positions: ['TE'] }] } });
    assert(!select(coverage.out, n => n.props['aria-label'] === 'Game Day views'), 'League season view omits Game Day navigation');
    assert(!select(coverage.out, n => n.props.id === 'gameday-starting-lineup'));
    coverage.props.seasonView = 'odds'; await coverage.render();
    assert.match(textOf(coverage.out), /Season odds are unavailable/);
    coverage.props.seasonView = 'season'; await coverage.render();
    const unprojected = await fixture({ noProjection: true, seasonView: 'odds' });
    assert.match(textOf(unprojected.out), /Season odds are unavailable/);
    assert.doesNotMatch(textOf(unprojected.out), /Projections unavailable/);
    assert.equal(coverage.planWrites.length, 0, 'League season browsing never writes a lineup plan');
    assert.equal(coverage.forecastCaptures.length, 0, 'League season browsing never captures Game Day forecasts');
    const coverageText = textOf(coverage.out);
    assert.match(coverageText, /Wk 4.*Wk 8.*Wk 12/, 'all coverage weeks appear directly in chronological order');
    assert.doesNotMatch(coverageText, /Later coverage weeks|weeks to review/);

    // Tap sorting changes the visible player order, never the legal slot
    // assignments or saved plan. The eligible-player sheet sorts independently.
    const sortable = await fixture({ upcoming: true, withMetrics: true });
    const headerFor = (out, name) => select(out, node => String(node.props.className || '').split(' ').includes(name));
    const headerButton = (header, label) => select(header, node => node.type === 'button' && textOf(node).trim().startsWith(label));
    const visiblePlayers = out => all(select(out, node => node.props.className === 'gd-player-list')).filter(node => node.type === 'button' && String(node.props.className || '').split(' ').includes('gd-plan-player'));
    const playerNames = out => visiblePlayers(out).map(node => textOf(select(node, child => child.props.className === 'gd-player-main').children[0]));
    const beforeSortRoster = JSON.stringify(sortable.props.myRoster), beforeSortPlan = JSON.stringify([...sortable.storage]);
    assert.deepEqual(playerNames(sortable.out), ['Zero Starter', 'Negative Starter', 'Missing Starter'], 'untouched Game Day keeps the familiar slot order');
    headerButton(headerFor(sortable.out, 'gd-player-sort-heading'), 'PROJ').props.onClick({ stopPropagation() {} }); await sortable.render();
    assert.deepEqual(playerNames(sortable.out), ['Zero Starter', 'Negative Starter', 'Missing Starter'], 'descending projections retain real zero above negative and unknown');
    headerButton(headerFor(sortable.out, 'gd-player-sort-heading'), 'PROJ').props.onClick({ stopPropagation() {} }); await sortable.render();
    assert.deepEqual(playerNames(sortable.out), ['Negative Starter', 'Zero Starter', 'Missing Starter'], 'a second tap reverses numeric order while unknown stays last');
    headerButton(headerFor(sortable.out, 'gd-player-sort-heading'), 'Player').props.onClick({ stopPropagation() {} }); await sortable.render();
    assert.deepEqual(playerNames(sortable.out), ['Missing Starter', 'Negative Starter', 'Zero Starter'], 'name sorting is alphabetical');
    assert.equal(JSON.stringify(sortable.props.myRoster), beforeSortRoster);
    assert.equal(JSON.stringify([...sortable.storage]), beforeSortPlan, 'header taps never write the local lineup plan');
    visiblePlayers(sortable.out).find(node => textOf(node).includes('Zero Starter')).props.onClick(); await sortable.render();
    const sheet = () => select(sortable.out, node => node.props.className === 'gd-mobile-sheet');
    headerButton(headerFor(sheet(), 'gd-picker-sort-heading'), 'PROJ').props.onClick({ stopPropagation() {} }); await sortable.render();
    const eligibleNames = all(sheet()).filter(node => node.type === 'button' && String(node.props.className || '').split(' ').includes('gd-plan-player')).map(node => textOf(select(node, child => child.props.className === 'gd-player-main').children[0]));
    assert.deepEqual(eligibleNames, ['Bench Option', 'Zero Starter'], 'eligible players sort by the projection shown in the picker');
    assert.deepEqual(playerNames(sortable.out), ['Missing Starter', 'Negative Starter', 'Zero Starter'], 'picker sort does not replace the main list sort');
    assert.equal(JSON.stringify([...sortable.storage]), beforeSortPlan, 'picker header taps are also display-only');
    select(sheet(), node => node.type === 'button' && textOf(node).includes('Bench Option')).props.onClick(); await sortable.render();
    const plannedQuarterback = visiblePlayers(sortable.out).find(node => textOf(node).includes('Bench Option'));
    assert.match(textOf(plannedQuarterback), /QB.*Bench Option/, 'an action from a sorted row retains its original QB slot instead of its display index');
    assert.match(textOf(visiblePlayers(sortable.out).find(node => textOf(node).includes('Missing Starter'))), /WR.*Missing Starter/, 'the unrelated starting slot remains intact');

    console.log('PASS roster and Game Day: live locks, saved plans, submitted actual/projection review, archived read-only matchup weeks, score-source and stale-grade boundaries, PPG and responsive routes');
})().catch(error => { console.error(error); process.exitCode = 1; });
