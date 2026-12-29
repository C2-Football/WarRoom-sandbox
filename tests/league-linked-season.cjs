'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const source = fs.readFileSync(require('node:path').join(__dirname, '../js/app.js'), 'utf8');
const helper = source.slice(source.indexOf('    async function fetchSleeperLinkedLeague('), source.indexOf('    // Read-only ownership context'));
const user = { user_id: 'owner', username: 'fixture' };
const league = { league_id: '1660000000000000001', name: 'Historical 2025', season: '2025', sport: 'nfl', settings: { type: 2 } };
const rosters = [{ roster_id: 1, owner_id: 'other', co_owners: ['owner'], players: ['p1'], settings: { wins: 12, losses: 2 } }];
const ok = data => ({ ok: true, json: async () => data });
function api(overrides = {}) {
    const requests = [];
    const data = { ['league/' + league.league_id]: league, 'user/fixture': user, 'user/owner/leagues/nfl/2025': [league],
        ['league/' + league.league_id + '/rosters']: rosters, ['league/' + league.league_id + '/users']: [user], ...overrides };
    return { requests, fetcher: async (url, options) => { const key = url.split('/v1/')[1]; requests.push(key); const value = data[key]; return typeof value === 'function' ? value(options) : ok(value); } };
}
const loader = () => { const context = vm.createContext({ setTimeout, clearTimeout, window: { AbortController } }); vm.runInContext(helper, context); return context.fetchSleeperLinkedLeague; };
const options = fetcher => ({ username: 'fixture', leagueId: league.league_id, fetcher });

test('historical links resolve the provider season and ownership before loading its roster, including co-owners', async () => {
    const fixture = api(), result = await loader()(options(fixture.fetcher));
    assert.equal(result.league.season, '2025'); assert.equal(result.league.id, league.league_id);
    assert.equal(result.league.myRosterId, 1); assert.equal(result.league.wins, 12); assert.equal(result.league.rosters[0].players[0], 'p1');
    assert.deepEqual(fixture.requests.slice(0, 3), ['league/' + league.league_id, 'user/fixture', 'user/owner/leagues/nfl/2025']);
    assert.equal(fixture.requests.some(path => path.includes('/2026')), false, 'historical details never use current-year league membership');
});

test('unconnected or invalid season links cannot become private league context or trigger roster requests', async () => {
    const disconnected = api({ 'user/owner/leagues/nfl/2025': [] });
    await assert.rejects(loader()(options(disconnected.fetcher)), /not connected/);
    assert.equal(disconnected.requests.some(path => /\/(rosters|users)$/.test(path)), false);
    for (const info of [null, { ...league, league_id: 'different' }, { ...league, season: 'unknown' }, { ...league, sport: 'nba' }]) {
        const fixture = api({ ['league/' + league.league_id]: info });
        await assert.rejects(loader()(options(fixture.fetcher)), /valid football league season/); assert.equal(fixture.requests.length, 1);
    }
    const fixture = api(); await assert.rejects(loader()({ ...options(fixture.fetcher), username: '' }), /Connect your Sleeper/); assert.equal(fixture.requests.length, 0);
});

test('malformed or failed details remain unavailable and the same link can recover on retry', async () => {
    for (const value of [null, {}, [{ roster_id: 1, players: 'wrong' }], [{ roster_id: 1, co_owners: {} }], () => ({ ok: false })]) {
        const fixture = api({ ['league/' + league.league_id + '/rosters']: value });
        await assert.rejects(loader()(options(fixture.fetcher)), /unavailable/);
    }
    const fixture = api(); assert.equal((await loader()(options(fixture.fetcher))).league.wins, 12);
    const slow = api({ ['league/' + league.league_id]: ({ signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Object.assign(Error('timeout'), { name: 'AbortError' })))) });
    await assert.rejects(loader()({ ...options(slow.fetcher), timeoutMs: 5 }), { name: 'AbortError' });
});

test('an account change during metadata lookup prevents membership requests and any result', async () => {
    let release, current = true;
    const fixture = api({ ['league/' + league.league_id]: () => new Promise(resolve => { release = () => resolve(ok(league)); }) });
    const work = loader()({ ...options(fixture.fetcher), isCurrent: () => current });
    current = false; release(); await assert.rejects(work, /Account changed/); assert.equal(fixture.requests.length, 1);
});

function controller(fetcher, installed = false) {
    let principalCurrent = true;
    const location = { hash: '#league=' + league.league_id + '&tab=stats', search: '?dev=true', pathname: '/' };
    const context = vm.createContext({ console, URLSearchParams, setTimeout, clearTimeout,
        sleeperUsername: 'fixture', sleeperUser: user, selectedLeague: null, activeTab: 'dashboard', leagueRouteStatus: { status: 'idle' },
        defaultTab: require('../js/shared/league-workspaces.js').defaultTab({ isInstalledApp: installed }),
        sleeperLeagues: [{ id: 'current', season: '2026' }], linkedLeaguesRef: { current: new Map() }, linkedRouteRequestRef: { current: 0 }, initialRouteAppliedRef: { current: false }, isNavigatingRef: { current: false },
        accountSessionCurrent: () => principalCurrent, AppStorage: { set() {} }, APP_WR_KEYS: {},
        rememberHubLastVisit: (value, owner) => { context.lastVisit = { value, owner }; },
        setActiveLeagueId: value => { context.activeLeagueId = value; }, setSelectedLeague: value => { context.selectedLeague = value; },
        setActiveTab: value => { context.activeTab = value; }, setLeagueRouteContext: value => { context.routeContext = value; }, setSleeperUser: value => { context.sleeperUser = value; },
        setLeagueRouteStatus: value => { context.leagueRouteStatus = value; }, setProMode() {},
        window: { location, AbortController, fetch: fetcher, WR: { Journey: require('../js/shared/journey.js') } }, history: { replaceState: (state, title, url) => { context.history.state = state; location.hash = new URL(url, 'http://localhost').hash; } },
    });
    vm.runInContext(helper, context);
    vm.runInContext(source.slice(source.indexOf('        function buildHash('), source.indexOf('        useEffect(() => {\n            if (sleeperUsername)')), context);
    return { context, changeAccount: () => { principalCurrent = false; } };
}

test('browser and installed launches open Overview while explicit links retain their view', () => {
    for (const installed of [false, true]) {
        const { context } = controller(api().fetcher, installed);
        const expected = 'dashboard';
        assert.equal(context.parseHash('#league=' + league.league_id).tab, expected);
        assert.equal(context.buildHash(league.league_id), '#league=' + league.league_id + '&tab=' + expected);
        context.restoreLinkedLeague({ id: league.league_id }, {});
        assert.equal(context.activeTab, expected);
        for (const tab of ['dashboard', 'lenses', 'stats', 'brief']) {
            const route = context.parseHash('#league=' + league.league_id + '&tab=' + tab);
            context.restoreLinkedLeague({ id: league.league_id }, route);
            assert.equal(context.activeTab, tab === 'brief' ? 'dashboard' : tab);
        }
        context.window.location.search = '?leagueId=' + league.league_id + '&tab=lenses';
        assert.equal(context.parseHash('').tab, 'lenses');
    }
});

test('restoring a profile or matchup keeps its history context and an ordinary route clears it', () => {
    const { context } = controller(api().fetcher);
    const id = league.league_id;
    const scope = [id, league.season, 1].join('|');
    for (const [tab, detail] of [
        ['league-team', { scope, rosterId: 3, sourceTab: 'dashboard', year: Number(league.season) }],
        ['lineup', { scope, view: 'matchup', matchup: { leagueId: id, week: 8, rosterIds: ['2', '3'] } }],
    ]) {
        context.restoreLinkedLeague({ id }, { leagueId: id, tab, context: detail });
        assert.equal(context.routeContext, detail);
        assert.equal(context.history.state.context, detail);
    }
    context.restoreLinkedLeague({ id }, { leagueId: id, tab: 'dashboard' });
    assert.equal(context.routeContext, null);
    assert.equal(context.history.state.context, undefined);
});

test('actual route controller recovers after an error without mixing historical leagues into current portfolio', async () => {
    let fails = true;
    const fixture = api({ ['league/' + league.league_id]: () => fails ? { ok: false } : ok(league) });
    const { context } = controller(fixture.fetcher), route = { leagueId: league.league_id, tab: 'stats' };
    context.sleeperUser = null;
    await context.resolveLinkedLeagueRoute(route); assert.equal(context.leagueRouteStatus.status, 'error'); assert.equal(context.selectedLeague, null);
    fails = false; await context.resolveLinkedLeagueRoute(route);
    assert.equal(context.leagueRouteStatus.status, 'idle'); assert.equal(context.selectedLeague.season, '2025'); assert.equal(context.activeTab, 'stats');
    assert.equal(context.lastVisit.owner, 'owner'); assert.equal(context.linkedLeaguesRef.current.size, 1);
    assert.equal(context.sleeperLeagues.length, 1); assert.equal(context.sleeperLeagues[0].season, '2026');
});

test('actual route controller cannot reopen a canceled link or publish a delayed prior-account response', async () => {
    for (const cancel of ['navigation', 'account']) {
        let release;
        const fixture = api({ ['league/' + league.league_id]: () => new Promise(resolve => { release = () => resolve(ok(league)); }) });
        const { context, changeAccount } = controller(fixture.fetcher);
        const work = context.resolveLinkedLeagueRoute({ leagueId: league.league_id, tab: 'stats' });
        if (cancel === 'navigation') context.cancelLinkedLeagueRoute(true); else changeAccount();
        release(); await work;
        assert.equal(context.selectedLeague, null); assert.equal(context.linkedLeaguesRef.current.size, 0); assert.equal(fixture.requests.length, 1);
        if (cancel === 'navigation') { assert.equal(context.leagueRouteStatus.status, 'idle'); assert.equal(context.window.location.hash, ''); }
    }
});

test('initial route reports an unconnected account and allows late provider hydration to supersede lookup', async () => {
    const start = source.indexOf('        React.useEffect(() => {\n            if (initialRouteAppliedRef.current)');
    const end = source.indexOf('\n        useEffect(() => {', start);
    assert.ok(start >= 0 && end > start, 'extract the initial linked-league route effect');
    const effect = source.slice(start, end);
    const fixture = api(), first = controller(fixture.fetcher).context;
    const init = context => Object.assign(context, { React: { useEffect: fn => fn() }, loading: false, sleeperLeagues: [],
        sleeperCoverage: {}, espnLeagues: [], mflLeagues: [], visibleEspnLeagues: [], visibleMflLeagues: [] });
    init(first); first.sleeperUsername = ''; first.loading = true;
    vm.runInContext(effect, first); await new Promise(resolve => setImmediate(resolve));
    assert.equal(first.leagueRouteStatus.status, 'error'); assert.match(first.leagueRouteStatus.message, /Connect your Sleeper/); assert.equal(fixture.requests.length, 0);
    let release;
    const delayed = api({ ['league/' + league.league_id]: () => new Promise(resolve => { release = () => resolve(ok(league)); }) });
    const second = controller(delayed.fetcher).context; init(second);
    vm.runInContext(effect, second); assert.equal(second.leagueRouteStatus.status, 'loading');
    second.visibleEspnLeagues = [{ id: league.league_id, provider: 'espn', name: 'Late provider connection', season: '2026' }];
    vm.runInContext(effect, second); release(); await new Promise(resolve => setImmediate(resolve));
    assert.equal(second.selectedLeague.provider, 'espn'); assert.equal(second.selectedLeague.season, '2026');
    assert.equal(second.leagueRouteStatus.status, 'idle'); assert.equal(delayed.requests.length, 1);
});

const detail = fs.readFileSync(require('node:path').join(__dirname, '../js/league-detail.js'), 'utf8');
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
function leagueLoad(id = 'sleeper') {
    const calls = [], commits = [];
    const provider = { id, async hydrate(target, ctx) {
        calls.push(ctx);
        return { rosters: target.rosters, leagueUsers: target.users };
    } };
    const ctx = vm.createContext({
        window: { WR: { Sync: { registerRevalidator: fn => { ctx.refresh = fn; } } } },
        loadSeqRef: { current: 0 }, currentLeague: { ...league, rosters, users: [user] },
        activeYear: '2026', sleeperUserId: user.user_id, STATS_YEAR: '2025', SLEEPER_BASE_URL: 'fixture',
        resolvePlatformProvider: () => provider, setTimeout, console, setError: assert.fail,
        setMyRoster() {}, setStandings() {}, setLoading() {}, setLoadStage() {},
        fetchJSON: async () => ({ week: 17 }), fetchAllPlayers: () => new Promise(resolve => { ctx.release = resolve; }),
        applyHydrated: (data, options) => commits.push({ data, options }),
    });
    vm.runInContext(detail.slice(detail.indexOf('    async function hydrateLeagueData('), detail.indexOf('    function LeagueSidebarSearch('))
        + detail.slice(detail.indexOf('        async function loadLeagueDetails()'), detail.indexOf('        // ── applyHydrated')), ctx);
    return { ctx, calls, commits };
}

test('Sleeper loads league data while the player directory is pending, then publishes both together', async () => {
    const {ctx, calls, commits} = leagueLoad();
    const work = ctx.loadLeagueDetails();
    await nextTurn();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].currentWeek, 17);
    assert.equal(calls[0].currentSeason, league.season);
    assert.equal(commits.length, 0);
    const players = {p1: {position:'QB'}};
    ctx.release(players);
    await work;
    assert.equal(commits[0].options.sleeperPlayers, players);
    assert.equal(commits[0].data.rosters, rosters);

    ctx.fetchJSON = async () => ({ display_week: 18 });
    ctx.fetchAllPlayers = async () => { throw Error('offline'); };
    await ctx.refresh();
    assert.equal(calls[1].forceActivity, true);
    assert.equal(calls[1].currentWeek, 18);
    assert.equal(commits[1].options.sleeperPlayers, players);
    assert.equal(commits[1].options.background, true);
});

test('A superseded league cannot publish while its player download finishes', async () => {
    const {ctx, calls, commits} = leagueLoad();
    const work = ctx.loadLeagueDetails();
    await nextTurn();
    assert.equal(calls.length, 1);
    ctx.loadSeqRef.current++;
    ctx.release({});
    await work;
    assert.equal(commits.length, 0);
    assert.equal(ctx.refresh, undefined);
});

test('Other providers wait for the player directory to translate their native IDs', async () => {
    for (const id of ['mfl','espn','yahoo']) {
        const {ctx, calls} = leagueLoad(id);
        const players = {p1: {position:'QB'}};
        const work = ctx.loadLeagueDetails();
        await nextTurn();
        assert.equal(calls.length, 0);
        ctx.release(players);
        await work;
        assert.equal(calls[0].sleeperPlayers, players);
    }
});

test('One Sleeper draft response supports live header and upcoming Brief, ignoring canceled requests', async () => {
    const start = detail.lastIndexOf('        useEffect(() => {', detail.indexOf('            // MFL leagues 404'));
    const effect = detail.slice(start, detail.indexOf('        useEffect(() => {', start + 1));
    const live = {status:'drafting'}, next = {status:'pre_draft'};
    const requests = [];
    let header, brief;
    const ctx = vm.createContext({
        currentLeague: league, isSleeper: true, useEffect: fn => fn(),
        window: { Sleeper: { fetchDrafts: () => new Promise(resolve => requests.push(resolve)) } },
        setHeaderDraftInfo: row => { header = row; }, setBriefDraftInfo: row => { brief = row; },
    });
    const cancel = vm.runInContext(effect, ctx);
    assert.equal(requests.length, 1);
    cancel();
    ctx.currentLeague = {league_id:'new'};
    vm.runInContext(effect, ctx);
    requests[1]([live,next]);
    await nextTurn();
    requests[0]([{status:'complete'}]);
    await nextTurn();
    assert.equal(header, live);
    assert.equal(brief, next);
});

test('Power rankings build one price map for all teams and refresh it on the next pass', () => {
    const start = detail.indexOf('function computeRankings()');
    const end = detail.indexOf('setRankedTeams(ranked);', start);
    assert.ok(start >= 0 && end > start);
    let reads = 0, result;
    const scope = {
        window: { App: { PlayerValue: { valueMap() { return { p: ++reads * 10, q: 15 }; } } } },
        currentLeague: { rosters: [{ owner_id: 'a', players: ['p'] }, { owner_id: 'b', players: ['q'] }] },
        standings: [{ userId: 'a' }, { userId: 'b' }],
        setRankedTeams: rows => { result = rows; }
    };
    const compute = vm.runInNewContext('(' + detail.slice(start, end) + 'setRankedTeams(ranked); })', scope);
    compute();
    assert.equal(reads, 1);
    assert.equal(result[0].userId, 'b');
    compute();
    assert.equal(reads, 2);
    assert.equal(result[0].userId, 'a');
    assert.equal(result[0].totalDHQ, 20);
});
