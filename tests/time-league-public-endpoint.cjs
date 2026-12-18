'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { createHmac, webcrypto } = require('node:crypto');
const Babel = require('@babel/standalone');
global.App = {};
for (const name of ['roster', 'helmet', 'rules', 'draft-room', 'era-rules', 'season', 'player-cards', 'engine', 'hidden-years', 'rivals', 'ai', 'actions', 'public-state']) require(`../js/shared/time-league-${name}.js`);
const { TimeLeagueEngine: E, TimeLeagueAI: AI, TimeLeagueSeason: S, TimeLeaguePublicState: P } = App;
const secret = '3205fdd1-c6a7-42ed-93df-9db417404304';
const stamp = '2026-09-08T00:00:00.000Z';
const cards = App.TimeLeaguePlayerCards.buildPlayerCardIndex(JSON.parse(fs.readFileSync('data/time-league/player-cards.json')));
const data = { cards, logIndex: new Map(), eraFactors: new Map() };
const settings = {
    gameDeckVersion: 0, // Existing-league endpoint fixtures retain legacy source weeks.
    rosterSlots: { QB: 1, RB: 1, K: 1, DEF: 1, BN: 1 }, maxQuarterbacks: 2,
    scoring: { passTd: 6, reception: 1, rushRecYd: .1, passingYd: .04, turnover: -2, extended: { xpm: 2, sack: 3 } },
    regularSeasonWeeks: 12, playoffTeams: 4, draftPickSeconds: 0, eraRules: { mode: 'position-roulette', decades: ['2000s'] },
    waiversEnabled: true, tradesEnabled: true, waiverMode: 'priority', aiDifficulty: 'veteran',
};
const seats = [{ name: 'Host', manager: 'human' }, { name: 'Friend', manager: 'human' }, E.defaultAiSeat(1), E.defaultAiSeat(2)];
const makeState = () => E.normalizeTimeLeague(E.createTimeLeague({ name: 'Sealed online room', seed: 'legacy-exposed-seed', createdAt: stamp, settings, seats }));
async function loadTs(file) {
    const source = fs.readFileSync(file, 'utf8');
    const compiled = Babel.transform(source, { filename: file, presets: ['typescript'] }).code;
    return import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
}

(async () => {
    const sealed = await loadTs('supabase/functions/time-league/sealed-draws.ts');
    const messages = await loadTs('supabase/functions/time-league/messages.ts');
    const state = makeState();
    const before = JSON.stringify(state);
    const prepared = await sealed.prepareSealedDraws(state, cards, secret);
    assert.equal(JSON.stringify(state), before, 'Preparing private draws never mutates the saved row');
    assert.equal(prepared.privateDraws.draft.overall, 1);
    assert(!prepared.privateDraws.waiver, 'No future waiver contexts are prepared during the draft');
    const choice = E.eraEligibleCards(state, cards)[0];
    const eligible = App.TimeLeagueEraRules.filterSeasonsForEra(choice.seasons, state.settings.eraRules, choice.position);
    const digest = createHmac('sha256', secret).update(JSON.stringify(['vault-edition-v1', 'draft', state.leagueId, 1, choice.identity, 0])).digest();
    assert.equal(prepared.privateDraws.draft.seasons[choice.identity], eligible[digest.readUInt32BE(0) % eligible.length].season, 'The prepared edition matches the domain-separated HMAC test vector');
    const changedLegacySeed = await sealed.prepareSealedDraws({ ...state, seed: 'a-publicly-known-different-seed' }, cards, secret);
    assert.deepEqual(changedLegacySeed.privateDraws, prepared.privateDraws, 'Legacy engine seeds cannot predict or alter online editions');
    const otherSecret = await sealed.prepareSealedDraws(state, cards, 'ba58c3d2-dd37-4d2d-a92b-4b5e9cce73bb');
    assert.notDeepEqual(otherSecret.privateDraws, prepared.privateDraws, 'The private database secret controls the edition allocation');
    await assert.rejects(() => sealed.prepareSealedDraws(state, cards, ''), /service update/);
    assert(!Object.hasOwn(messages.withoutPrivateMessages(prepared), 'privateDraws'), 'Transient allocation maps are never persisted');
    const modernState = { ...state, settings: { ...state.settings, gameDeckVersion: 1 } };
    const modernPrepared = await sealed.prepareSealedDraws(modernState, cards, secret);
    const modernChangedSeed = await sealed.prepareSealedDraws({ ...modernState, seed: 'exposed-other-seed' }, cards, secret);
    assert.equal(modernPrepared.privateGameSeed, modernChangedSeed.privateGameSeed, 'Game decks use the private service secret, not legacy engine seeds');
    const expectedGameSeed = createHmac('sha256', secret).update(JSON.stringify(['vault-games-secret-v1', state.leagueId])).digest('hex');
    assert.equal(modernPrepared.privateGameSeed, expectedGameSeed);
    assert(!Object.hasOwn(messages.withoutPrivateMessages(modernPrepared), 'privateGameSeed'), 'Private deck seed is never persisted');
    assert(!JSON.stringify(P.projectPublicState(modernPrepared, 't1', [], cards)).includes(expectedGameSeed), 'Private deck seed never enters a public snapshot');
    const gameCard = { identity: 'player:QB:decktest', name: 'Deck Test', position: 'QB', peak: 17,
        seasons: [{ season: 2003, games: 17, points: 17, scheduledGames: 17, sourceWeeks: Array.from({ length: 18 }, (_, i) => i + 1).filter(week => week !== 13) }] };
    const gameCards = new Map([[gameCard.identity, gameCard]]);
    const mysteryCard = { ...gameCard, seasons: [2003, 2004].map(season => ({ ...gameCard.seasons[0], season })) };
    const mysteryCards = new Map([[mysteryCard.identity, mysteryCard]]);
    const mysteryState = { ...modernState, settings: { ...modernState.settings, hiddenYears: true, eraRules: { mode: 'any-era', decades: [] } } };
    const mysteryDraft = await sealed.prepareSealedDraws(mysteryState, mysteryCards, secret);
    const fixedYear = mysteryDraft.privateDraws.draft.seasons[mysteryCard.identity];
    for (const currentWeek of [1, 5, 14]) {
        const mysteryWire = await sealed.prepareSealedDraws({ ...mysteryState, phase: 'season', currentWeek }, mysteryCards, secret);
        assert.equal(mysteryWire.privateDraws.waiver.seasons[mysteryCard.identity], fixedYear, 'Draft and every waiver window keep the same private hidden year');
        assert(!JSON.stringify(P.projectPublicState(mysteryWire, 't1', [], mysteryCards)).includes('drawnSeason'));
    }
    const mysteryPicked = E.applyDraftPick(mysteryDraft, mysteryCard, { madeBy: 'human', createdAt: stamp });
    const mysteryReleased = E.normalizeTimeLeague({ ...mysteryPicked, phase: 'season', seasonsRevealed: true, teams: mysteryPicked.teams.map(team => ({ ...team, roster: [] })) });
    const enlargedMysteryCards = new Map([[mysteryCard.identity, { ...mysteryCard, seasons: [...mysteryCard.seasons, ...[2005, 2011].map(season => ({ ...gameCard.seasons[0], season }))] }]]);
    const repeatedMystery = await sealed.prepareSealedDraws(mysteryReleased, enlargedMysteryCards, secret);
    assert.equal(repeatedMystery.privateDraws.waiver.seasons[mysteryCard.identity], fixedYear, 'The durable private assignment prevents HMAC modulo changes after archive expansion');
    const publicMystery = P.projectPublicState(repeatedMystery, 't1', [], enlargedMysteryCards);
    assert(!Object.hasOwn(publicMystery, 'hiddenYearAssignments')); assert(!Object.hasOwn(E.normalizePublicTimeLeague(publicMystery), 'hiddenYearAssignments'));
    assert.deepEqual(publicMystery.hiddenYearCandidates[mysteryCard.identity], [2003, 2004], 'Both original candidate years stay public after a drop without incorporating new archive years');
    const gameEntry = { identity: gameCard.identity, name: gameCard.name, position: gameCard.position, drawnSeason: 2003,
        entryId: 'p1', slot: 'QB', acquiredVia: 'draft', acquiredWeek: 1 };
    const gameState = { ...modernState, phase: 'season', seasonsRevealed: true,
        settings: { ...modernState.settings, eraRules: { mode: 'any-era', decades: [] } },
        teams: modernState.teams.map((team, index) => ({ ...team, roster: index === 0 ? [gameEntry] : [] })) };
    const cryptoPrepared = await sealed.prepareSealedDraws(gameState, gameCards, secret);
    const deckKey = S.editionKey(gameEntry), gameOrder = cryptoPrepared.privateGameDecks[deckKey];
    assert.equal(new Set(gameOrder).size, 17); assert(gameOrder.includes(18));
    const firstGameDigest = createHmac('sha256', secret).update(JSON.stringify(['vault-game-order-v1', state.leagueId, gameCard.identity, 2003, 0])).digest();
    assert.equal(gameOrder[16], gameCard.seasons[0].sourceWeeks[firstGameDigest.readUInt16BE(0) % 17], 'The first Fisher-Yates selection consumes the domain-separated HMAC stream');
    const moved = { ...gameState, seed: 'known-engine-seed', teams: gameState.teams.map((team, index) => ({ ...team, roster: index === 1 ? [{ ...gameEntry, entryId: 'reacquired' }] : [] })) };
    assert.deepEqual((await sealed.prepareSealedDraws(moved, gameCards, secret)).privateGameDecks[deckKey], gameOrder, 'Trade/reacquisition and engine-seed changes cannot reroll a private edition deck');
    assert.deepEqual((await sealed.prepareSealedDraws(E.normalizeTimeLeague(gameState), gameCards, secret)).privateGameDecks[deckKey], gameOrder, 'Reconnect reproduces the private order');
    const unowned = { ...gameState, teams: gameState.teams.map(team => ({ ...team, roster: [] })) };
    assert.deepEqual((await sealed.prepareSealedDraws(unowned, gameCards, secret)).privateGameDecks[deckKey], gameOrder, 'The available waiver edition uses the same game order before acquisition');
    assert.notDeepEqual((await sealed.prepareSealedDraws(gameState, gameCards, 'ba58c3d2-dd37-4d2d-a92b-4b5e9cce73bb')).privateGameDecks[deckKey], gameOrder);
    assert(!Object.hasOwn(messages.withoutPrivateMessages(cryptoPrepared), 'privateGameDecks'));
    assert(!Object.hasOwn(P.projectPublicState(cryptoPrepared, 't1', [], gameCards), 'privateGameDecks'));



    let row = { id: 'db-room', state, version: 1, current_week: 1, draft_started: false, sealed_draw_secret: secret };
    let members = state.teams.filter(team => team.manager === 'human').map((team, index) => ({ id: `member-${index}`, league_id: row.id,
        user_id: `u${index + 1}`, seat_team_id: team.teamId, role: index ? 'member' : 'commissioner', joined_at: stamp, ready_week: 0, invite_code: `seat-secret-${index}` }));
    let userId = 'u1', loggedIn = true, lastCreate;
    let privateMessages = [
        { id: 'chat:visible_0001', fromTeamId: 't1', toTeamId: 't2', text: 'Our message', tone: 'friendly', week: 1, createdAt: stamp },
        { id: 'chat:hidden_00001', fromTeamId: 't2', toTeamId: 't3', text: 'Do not disclose', tone: 'friendly', week: 1, createdAt: stamp },
    ];
    const admin = {
        from(table) {
            const filters = {}, query = { updateValue: null,
                select() { return query; }, eq(key, value) { filters[key] = value; return query; }, update(value) { query.updateValue = value; return query; },
                async single() { return { data: structuredClone(row), error: null }; },
                async order() { return { data: structuredClone(members), error: null }; },
                async maybeSingle() {
                    if (table === 'time_league_members') return { data: structuredClone(members.find(member => member.user_id === filters.user_id && member.league_id === filters.league_id) || null), error: null };
                    if (query.updateValue) {
                        if (row.version !== filters.version) return { data: null, error: null };
                        row = { ...row, ...structuredClone(query.updateValue) }; row.current_week = row.state.currentWeek;
                    }
                    return { data: structuredClone(row), error: null };
                },
            };
            return query;
        },
        async rpc(name, args) {
            if (name === 'create_time_league') { lastCreate = structuredClone(args.p_state); return { data: 'created-room', error: null }; }
            if (name === 'set_time_league_ready') {
                members = members.map(member => member.user_id === args.p_user_id ? { ...member, ready_week: args.p_ready ? row.current_week : 0 } : member);
                row.version++; return { data: null, error: null };
            }
            throw new Error(`Unexpected RPC ${name}`);
        },
    };
    let handler;
    const source = fs.readFileSync('supabase/functions/time-league/index.ts', 'utf8').replace(/^import .*;\r?\n/gm, '');
    const compiled = Babel.transform(source, { filename: 'index.ts', presets: ['typescript'] }).code;
    vm.runInNewContext(compiled, {
        Deno: { env: { get: () => 'test-only' }, serve: fn => { handler = fn; } },
        crypto: { randomUUID: () => webcrypto.randomUUID(), getRandomValues: array => array.fill(0) }, App,
        createClient: () => admin, handleOptions: () => null, json: (_req, body, status = 200) => ({ body: JSON.parse(JSON.stringify(body)), status }),
        requireActiveAppSession: async () => loggedIn ? { userId } : null, handleCommunity: async () => null,
        handleGameGuestEntry: async () => null, getGameGuestSession: async () => null, loadGameMemberLabels: async () => new Map(),
        loadData: async () => data, loadGamePools: async value => value, loadPrivateMessages: async () => privateMessages,
        sendPrivateMessage: async () => ({ ok: true }), withoutPrivateMessages: messages.withoutPrivateMessages,
        prepareSealedDraws: sealed.prepareSealedDraws, applySealedOnlineAction: sealed.applySealedOnlineAction,
    });
    const request = body => handler({ method: 'POST', json: async () => ({ rowId: row.id, ...body }) });
    const act = (action, options = {}) => request({ op: 'action', version: row.version, action, ...options });
    const success = result => { assert.equal(result.status, 200, JSON.stringify(result.body)); assert.equal(result.body.ok, true, JSON.stringify(result.body)); return result.body; };
    loggedIn = false; assert.equal((await request({ op: 'load' })).status, 401); loggedIn = true;
    userId = 'outsider'; assert.equal((await request({ op: 'load' })).status, 403); userId = 'u1';
    success(await request({ op: 'create', input: { name: 'Forged era', settings: { ...settings, eraRules: { mode: 'position-roulette', decades: ['2000s'], positionDecades: { QB: '1970s', RB: '1970s', K: '1970s', DEF: '1970s' } } }, seats, seed: 'attacker-seed', leagueId: 'attacker-id' } }));
    assert.match(lastCreate.leagueId, /^tl-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
    assert.notEqual(lastCreate.leagueId, `tl-${lastCreate.seed}`, 'Public ID uses independent entropy');
    assert.notEqual(lastCreate.seed, 'attacker-seed');
    assert(Object.values(lastCreate.settings.eraRules.positionDecades).every(decade => decade === '2000s'), 'Caller-provided roulette assignments are ignored');
    assert.deepEqual(lastCreate.draftEraReveals, {});
    assert.equal(lastCreate.settings.draftOrderMode, 'random', 'New online rooms default to random even for an older caller');
    assert.deepEqual(lastCreate.settings.draftTeamOrder, ['t2', 't3', 't4', 't1'], 'The server shuffle controls the published first round');
    const manualOrder = ['t4', 't2', 't1', 't3'];
    const createOrder = patch => request({ op: 'create', input: { name: 'Order settings', settings: { ...settings, ...patch }, seats } });
    success(await createOrder({ draftOrderMode: 'manual', draftTeamOrder: manualOrder }));
    assert.deepEqual(lastCreate.settings.draftTeamOrder, manualOrder);
    assert.equal(lastCreate.teams[0].teamId, 't1'); assert.equal(lastCreate.teams[0].name, 'Host', 'Draft position never changes account ownership');
    success(await createOrder({ draftOrderMode: 'random', draftTeamOrder: ['forged'], randomTeamOrder: manualOrder }));
    assert.deepEqual(lastCreate.settings.draftTeamOrder, ['t2', 't3', 't4', 't1'], 'Client random-order lists cannot choose the server shuffle');
    for (const invalid of [undefined, [], ['t1', 't2', 't3', 't3'], ['t1', 't2', 't3', 'outsider'], ['t1', 't2', 't3'], 't1,t2,t3,t4']) {
        assert.equal((await createOrder({ draftOrderMode: 'manual', draftTeamOrder: invalid })).status, 400, 'Manual online creation requires an exact permutation');
    }
    assert.equal((await createOrder({ draftOrderMode: 'rigged' })).status, 400);

    const beforeOrderChanges = structuredClone(row);
    const orderAction = { type: 'draft-order-settings', draftOrderMode: 'manual', draftTeamOrder: manualOrder };
    userId = 'u2'; assert.equal((await act(orderAction)).status, 400, 'Only the commissioner may change the order'); userId = 'u1';
    assert.equal((await act(orderAction, { version: row.version - 1 })).status, 409);
    for (const invalid of [undefined, ['t1', 't2', 't3'], ['t1', 't2', 't3', 't3'], ['t1', 't2', 't3', 'outsider']]) {
        assert.equal((await act({ ...orderAction, draftTeamOrder: invalid })).status, 400);
    }
    success(await act(orderAction));
    assert.deepEqual(row.state.settings.draftTeamOrder, manualOrder, 'The commissioner can set order in the unopened lobby');
    assert.deepEqual(row.state.teams, beforeOrderChanges.state.teams, 'Order changes do not move member identities or edit teams');
    assert.deepEqual(row.state.settings.eraRules, beforeOrderChanges.state.settings.eraRules, 'Order changes never reroll the era assignment');
    const reconnectOrder = E.normalizePublicTimeLeague(success(await request({ op: 'load' })).row.state);
    assert.deepEqual(E.draftTeamOrder(reconnectOrder), manualOrder, 'Sealed reconnects retain the exact public order');
    success(await act({ type: 'draft-order-settings', draftOrderMode: 'random', draftTeamOrder: ['forged'], randomTeamOrder: manualOrder }));
    assert.deepEqual(row.state.settings.draftTeamOrder, ['t2', 't3', 't4', 't1'], 'Order rerolls use server entropy instead of caller preferences');
    for (const clockStatus of ['running', 'paused']) {
        row.state.draftClock.status = clockStatus;
        assert.equal((await act(orderAction)).status, 400, 'Starting or pausing never reopens order editing');
    }
    row = beforeOrderChanges;


    row.state.teams[0].queue = [choice.identity]; row.state.teams[1].queue = ['private-other-queue'];
    let loaded = success(await request({ op: 'load' })).row;
    assert.equal(loaded.state.publicSnapshotVersion, 1);
    assert(!JSON.stringify(loaded).includes(secret) && !JSON.stringify(loaded).includes(state.seed), 'Neither private entropy source crosses the endpoint');
    assert(!Object.hasOwn(loaded, 'sealed_draw_secret'));
    assert(!Object.hasOwn(loaded.state.settings.eraRules, 'positionDecades'));
    assert.deepEqual(loaded.state.teams[0].queue, [choice.identity]); assert.deepEqual(loaded.state.teams[1].queue, []);
    assert.equal(loaded.state.rivalMessages.length, 1);
    assert.equal((await act({ type: 'reveal-era', position: 'QB' })).status, 400, 'An unopened room cannot be revealed');
    userId = 'u2'; assert.equal((await act({ type: 'start' })).status, 400); userId = 'u1';
    success(await act({ type: 'start' }));
    const versionBeforeReveal = row.version;
    assert.equal((await act({ type: 'reveal-era', position: 'QB' }, { version: row.version - 1 })).status, 409);
    assert.equal(row.version, versionBeforeReveal);
    assert.equal((await act({ type: 'reveal-era', teamId: 't2', position: 'QB' })).status, 400);
    success(await act({ type: 'reveal-era', position: 'QB' }));
    loaded = success(await request({ op: 'load' })).row;
    assert.deepEqual(loaded.state.draftVisibility.revealedPositions, ['QB']);
    assert.deepEqual(loaded.state.settings.eraRules.positionDecades, { QB: '2000s' });
    userId = 'u2'; loaded = success(await request({ op: 'load' })).row;
    assert.deepEqual(loaded.state.draftVisibility.revealedPositions, []); userId = 'u1';
    assert.equal((await request({ op: 'ready', ready: true })).status, 400);
    success(await act({ type: 'reveal-era', position: 'all' })); success(await request({ op: 'ready', ready: true }));
    members[1].ready_week = 1;
    assert.equal((await act({ type: 'draft-clock-start' })).status, 400, 'An old ready bit does not bypass the other manager’s server reveal');
    userId = 'u2'; success(await act({ type: 'reveal-era', position: 'all' })); success(await request({ op: 'ready', ready: true }));
    userId = 'u1'; success(await act({ type: 'draft-clock-start' }));
    assert.equal((await act(orderAction)).status, 400, 'A live draft rejects order changes');

    let iterations = 0;
    while (row.state.phase === 'draft' && iterations++ < 30) {
        const seat = E.currentDraftSeat(row.state), team = row.state.teams.find(item => item.teamId === seat.teamId);
        if (team.manager === 'ai') { userId = 'u1'; success(await act({ type: 'ai-run' })); }
        else {
            userId = seat.teamId === 't1' ? 'u1' : 'u2';
            const card = AI.aiDraftChoice(row.state, cards);
            const exact = await sealed.prepareSealedDraws(row.state, cards, secret);
            success(await act({ type: 'draft', identity: card.identity, drawnSeason: 1901, seed: 'forged' }));
            const awarded = row.state.teams.flatMap(item => item.roster).find(entry => entry.identity === card.identity);
            assert.equal(awarded.drawnSeason, exact.privateDraws.draft.seasons[card.identity]);
        }
        assert(!row.state.privateDraws, 'No action persists a transient edition map');
        assert(P.allErasRevealed(row.state, 't1') && P.allErasRevealed(row.state, 't2'), 'Server reveals survive normalized actions');
        const response = success(await request({ op: 'load' })).row.state;
        assert(!Object.hasOwn(response, 'seed'));
        if (row.state.phase === 'draft') assert(response.teams.every(item => item.roster.every(entry => !Object.hasOwn(entry, 'drawnSeason'))));
    }
    assert.equal(row.state.phase, 'season'); assert.equal(row.state.draftPicks.length, 20);
    userId = 'u1';
    const publicSeason = E.normalizePublicTimeLeague(success(await request({ op: 'load' })).row.state);
    assert(publicSeason && publicSeason.teams.every(team => team.roster.every(entry => Number.isInteger(entry.drawnSeason))));

    // Both human managers submit sealed FAAB decisions against the actual
    // handler, then reconnect through its public projection. The administrator
    // storage fixture is private to this test and is never a client response.
    const beforeBids = structuredClone(row);
    row.state.settings.waiverMode = 'faab';
    row.state.teams = row.state.teams.map(team => ({ ...team, faabRemaining: 100 }));
    const bidTarget = E.freeAgents(row.state, cards).find(card => card.position === 'QB');
    assert(bidTarget, 'There is a legal QB waiver fixture');
    const drops = ['t1', 't2'].map(teamId => row.state.teams.find(team => team.teamId === teamId).roster.find(entry => entry.position === 'QB').entryId);
    const bid = (teamId, amount, dropEntryId) => ({ type: 'claim', teamId, identity: bidTarget.identity, dropEntryId, bidAmount: amount });
    const firstVersion = row.version;
    userId = 'u1'; const firstBid = act(bid('t1', 17, drops[0]), { version: firstVersion });
    userId = 'u2'; const secondBid = act(bid('t2', 29, drops[1]), { version: firstVersion });
    const competingBids = await Promise.all([firstBid, secondBid]);
    assert.equal(competingBids.filter(result => result.status === 200).length, 1, 'Concurrent same-version decisions have one winner');
    assert.equal(competingBids.filter(result => result.status === 409).length, 1, 'The other manager receives an explicit conflict');
    assert.equal(row.version, firstVersion + 1);
    const rejectedIndex = competingBids.findIndex(result => result.status === 409);
    userId = rejectedIndex ? 'u2' : 'u1';
    const retryView = success(await request({ op: 'load' })).row;
    assert.equal(retryView.state.pendingClaims.length, 0, 'The retrying manager cannot see the other manager’s saved bid');
    success(await act(bid(rejectedIndex ? 't2' : 't1', rejectedIndex ? 29 : 17, drops[rejectedIndex]), { version: retryView.version }));
    const savedBids = structuredClone(row);
    assert.equal(row.state.pendingClaims.length, 2);
    for (const [index, identity] of ['u1', 'u2'].entries()) {
        userId = identity;
        const ownTeam = index ? 't2' : 't1', otherTeam = index ? 't1' : 't2';
        const ownBid = index ? 29 : 17;
        const privateOther = row.state.pendingClaims.find(claim => claim.teamId === otherTeam);
        const response = success(await request({ op: 'load' })).row;
        assert.equal(response.state.pendingClaims.length, 1);
        assert.equal(response.state.pendingClaims[0].teamId, ownTeam);
        assert.equal(response.state.pendingClaims[0].bidAmount, ownBid);
        assert(!JSON.stringify(response).includes(privateOther.claimId), 'Another manager’s private claim identifier is absent from the complete endpoint response');
        assert(!JSON.stringify(response).includes('"bidAmount":' + (index ? 17 : 29)), 'Another manager’s bid value is absent from the complete endpoint response');
        assert(!response.state.activity.some(event => event.kind === 'waiver' && event.week === row.current_week),
            'Activity cannot disclose a pending bid, target or submission time');
        assert(response.state.teams.every(team => team.faabRemaining === 100), 'Reserved bids do not disclose their value by deducting public budgets');
        assert(!Object.hasOwn(response.state, 'privateDraws') && !Object.hasOwn(response.state, 'seed'));
        assert(!JSON.stringify(response).includes(secret));
        assert.equal((await act({ type: 'cancel-claim', claimId: privateOther.claimId })).status, 400, 'Knowing a claim identifier cannot cancel another manager’s bid');
        assert.equal((await act(bid(otherTeam, 1, drops[1 - index]))).status, 400, 'A supplied team ID cannot place another manager’s bid');
    }
    assert.deepEqual(row, savedBids, 'Rejected requests and reconnect reads preserve authoritative decisions');
    userId = 'u2'; assert.equal((await act({ type: 'process-claims' })).status, 400, 'An ordinary member cannot settle commissioner-controlled waivers');
    userId = 'u1'; success(await act({ type: 'process-claims' }));
    assert.equal(row.state.pendingClaims.length, 0);
    assert(row.state.teams[1].roster.some(entry => entry.identity === bidTarget.identity), 'The larger legal sealed bid wins after settlement');
    assert.equal(row.state.teams[0].faabRemaining, 100);
    assert.equal(row.state.teams[1].faabRemaining, 71, 'The winner is charged once');
    const settledVersion = row.version;
    assert.equal((await act({ type: 'process-claims' }, { version: savedBids.version })).status, 409, 'Replaying a settled request cannot charge a second time');
    assert.equal(row.version, settledVersion);
    for (const identity of ['u1', 'u2']) {
        userId = identity;
        const response = success(await request({ op: 'load' })).row;
        assert.deepEqual(response.state.pendingClaims, []);
        const winnerDrop = savedBids.state.teams[1].roster.find(entry => entry.entryId === drops[1]).name;
        for (const view of [response.state, E.normalizePublicTimeLeague(response.state)]) {
            const award = view.waiverResults.find(result => result.identity === bidTarget.identity && result.winnerTeamId === 't2');
            assert(award);
            assert.equal(award.winningBid, identity === 'u2' ? 29 : undefined, 'Only the winner gets a detailed receipt');
            assert.equal(award.dropName, identity === 'u2' ? winnerDrop : undefined);
        }
        assert(!JSON.stringify(response.state).includes('"bidAmount":17'), 'The losing private amount remains absent after settlement');
    }
    row = beforeBids; userId = 'u1';
    console.log('PASS: actual endpoint two-manager sealed FAAB privacy, concurrent conflict/reload/retry, own-seat permissions, one-time settlement and reconnect');

    // Reconnect with the current version, then replay an old cancellation
    // intent. Version checks alone cannot protect a newly reused claim ID.
    const beforeAcquisitions = structuredClone(row);
    const replacementTarget = E.freeAgents(row.state, cards).find(card => card.position === 'QB');
    const quarterback = row.state.teams[0].roster.find(entry => entry.position === 'QB');
    const replacementClaim = { type: 'claim', teamId: 't1', identity: replacementTarget.identity, dropEntryId: quarterback.entryId };
    success(await act(replacementClaim));
    const cancelledId = row.state.pendingClaims.at(-1).claimId;
    success(await act({ type: 'cancel-claim', claimId: cancelledId }));
    success(await request({ op: 'load' }));
    success(await act(replacementClaim));
    const replacementId = row.state.pendingClaims.at(-1).claimId;
    assert.notEqual(replacementId, cancelledId, 'A replacement claim has a new durable intent ID');
    const refiled = structuredClone(row);
    assert.equal((await act({ type: 'cancel-claim', claimId: cancelledId })).status, 400, 'An old cancellation is denied even at the latest row version');
    assert.deepEqual(row, refiled, 'The new claim and version survive the stale intent');
    row = structuredClone(beforeAcquisitions);

    // The authoritative response must reject an impossible lineup before
    // moving either manager's players. Proposal planning remains open: a
    // manager can still acquire a replacement before the response gate.
    const host = row.state.teams[0], friend = row.state.teams[1];
    const required = host.roster.find(entry => entry.position !== 'QB'
        && row.state.settings.rosterSlots[entry.position] > 0
        && host.roster.filter(other => other.position === entry.position).length === 1);
    assert(required, 'The real archive draft has a required-position exchange fixture');
    const incompatible = friend.roster.find(entry => entry.position !== required.position && entry.position !== 'QB');
    assert(incompatible, 'The other manager can offer an incompatible replacement');
    success(await act({ type: 'trade', teamId: 't1', toTeamId: 't2', giveEntryIds: [required.entryId], receiveEntryIds: [incompatible.entryId] }));
    const impossibleId = row.state.trades.at(-1).tradeId;
    success(await act({ type: 'process-claims' }));
    const beforeResponse = structuredClone(row.state.teams);
    userId = 'u2'; success(await act({ type: 'respond-trade', tradeId: impossibleId, accept: true }));
    assert.deepEqual(row.state.teams, beforeResponse, 'Impossible acceptance preserves every roster and budget');
    const declined = row.state.trades.find(trade => trade.tradeId === impossibleId);
    assert.equal(declined.status, 'withdrawn');
    assert.match(declined.note, /cannot field a legal roster/);
    const deniedVersion = row.version;
    assert.equal((await act({ type: 'respond-trade', tradeId: impossibleId, accept: true })).status, 400);
    assert.equal(row.version, deniedVersion, 'Repeating the resolved response cannot process it again');
    const reconnected = success(await request({ op: 'load' })).row.state;
    assert.equal(reconnected.trades.find(trade => trade.tradeId === impossibleId).status, 'withdrawn');
    row = beforeAcquisitions; userId = 'u1';
    console.log('PASS: authoritative claim intent IDs survive reconnect/refile; impossible trade acceptance preserves both rosters and settles once');

    // A legal waiver can leave a required position unfillable. Reach that
    // state through the real endpoint, then recover without resetting history
    // or granting the computer desks another automatic bidding round.
    const beforeRecovery = structuredClone(row), previousLogs = data.logIndex;
    data.logIndex = S.buildGameLogIndex(S.parseGameLogCsv(fs.readFileSync('data/time-league/nflverse-game-logs.csv', 'utf8')).logs);
    let historical = row.state;
    for (const team of historical.teams) historical = E.autoFillLineup(historical, team.teamId, cards);
    historical = E.finalizeCurrentWeek(historical, data.logIndex, new Map(), stamp);
    assert.equal(historical.finalizedWeeks.length, 1);
    row.state = E.normalizeTimeLeague({ ...historical, weekStage: 'claims',
        settings: { ...historical.settings, waiverMode: 'faab' },
        teams: historical.teams.map(team => ({ ...team, faabRemaining: 37,
            roster: team.teamId === 't1' ? team.roster.filter(entry => entry.slot !== 'BN') : team.roster })) });
    row.current_week = row.state.currentWeek;
    const kickerToDrop = row.state.teams[0].roster.find(entry => entry.position === 'K');
    // A low-ranked legal target keeps this fixture about roster recovery,
    // rather than the independent AI bidding/value policy.
    const extraRunner = E.freeAgents(row.state, cards).filter(card => card.position === 'RB').at(-1);
    success(await act({ type: 'claim', teamId: 't1', identity: extraRunner.identity, dropEntryId: kickerToDrop.entryId, bidAmount: 5 }));
    success(await act({ type: 'process-claims' }));
    assert(row.state.waiverResults.some(award => award.identity === extraRunner.identity && award.winnerTeamId === 't1'), 'The known uncontested claim landed');
    assert(E.planningRecovery(row.state).available, 'The settled human roster genuinely cannot fill K');
    assert.equal(row.state.teams[0].faabRemaining, 32);
    const settled = structuredClone(row.state);
    userId = 'u2'; assert.equal((await act({ type: 'reopen-planning' })).status, 400, 'An ordinary member cannot reopen the league');
    userId = 'u1'; const recoveryVersion = row.version;
    success(await act({ type: 'reopen-planning' }));
    assert.equal(row.state.weekStage, 'claims');
    assert.equal(row.state.planningRecoveryWeek, settled.currentWeek);
    for (const key of ['currentWeek', 'finalizedWeeks', 'trades', 'waiverResults', 'teams']) assert.deepEqual(row.state[key], settled[key], `Recovery preserves ${key}`);
    assert.equal((await act({ type: 'reopen-planning' }, { version: recoveryVersion })).status, 409, 'The old version cannot replay the transition');
    const reopened = structuredClone(row);
    assert.equal((await act({ type: 'reopen-planning' })).status, 400, 'The latest version also rejects an already-open transition');
    assert.deepEqual(row, reopened);
    for (const user of ['u1', 'u2']) {
        userId = user; const loaded = success(await request({ op: 'load' })).row.state;
        assert.equal(E.normalizePublicTimeLeague(loaded).planningRecoveryWeek, settled.currentWeek, 'Every seated manager can resume the explicit public recovery window');
        assert(!Object.hasOwn(loaded, 'seed') && !Object.hasOwn(loaded, 'privateDraws'));
    }
    userId = 'u1';
    const replacementKicker = E.freeAgents(row.state, cards).find(card => card.position === 'K');
    const runnerToDrop = row.state.teams[0].roster.find(entry => entry.identity === extraRunner.identity);
    const aiBeforeRepair = structuredClone(row.state.teams.filter(team => team.manager === 'ai'));
    success(await act({ type: 'claim', teamId: 't1', identity: replacementKicker.identity, dropEntryId: runnerToDrop.entryId, bidAmount: 3 }));
    const beforeRepairBatchVersion = row.version;
    success(await act({ type: 'process-claims' }));
    assert.equal(row.state.teams[0].faabRemaining, 29, 'Only the new winning claim is charged');
    assert.deepEqual(row.state.teams.filter(team => team.manager === 'ai'), aiBeforeRepair, 'Recovery never resubmits an automatic AI acquisition batch');
    assert.deepEqual(row.state.finalizedWeeks, settled.finalizedWeeks);
    assert.deepEqual(row.state.trades, settled.trades);
    assert.deepEqual(row.state.waiverResults.slice(0, settled.waiverResults.length), settled.waiverResults);
    assert.equal((await act({ type: 'process-claims' }, { version: beforeRepairBatchVersion })).status, 409);
    success(await act({ type: 'auto-lineup', teamId: 't1' }));
    assert(E.lineupReadiness(row.state).ready);
    success(await act({ type: 'finalize-rosters' }));
    success(await act({ type: 'week' }));
    assert.equal(row.state.finalizedWeeks.length, 2);
    assert.deepEqual(row.state.finalizedWeeks[0], settled.finalizedWeeks[0]);
    assert.equal((await act({ type: 'reopen-planning' })).status, 400, 'A saved result cannot be reopened or rerolled');
    row = beforeRecovery; data.logIndex = previousLogs; userId = 'u1';
    console.log('PASS: actual endpoint recovery permissions, CAS/reload, historical result and budget preservation, one-time repair settlement and next game');

    const target = E.freeAgents(row.state, cards).at(-1);
    const nowPrepared = await sealed.prepareSealedDraws(row.state, cards, secret);
    assert.deepEqual(Object.keys(nowPrepared.privateDraws), ['waiver']);
    const intendedSeason = nowPrepared.privateDraws.waiver.seasons[target.identity];
    assert.equal(E.waiverSeason(publicSeason, target), intendedSeason);
    assert.equal(E.waiverSeason(publicSeason, target, publicSeason.currentWeek + 1), null, 'No future-week edition lookup');
    const drop = row.state.teams[0].roster.find(entry => entry.slot === 'BN');
    // Pick a same-position candidate to keep the intended drop legal.
    const compatible = E.freeAgents(row.state, cards).filter(card => card.position === drop.position).at(-1);
    const preview = E.waiverPreview(publicSeason, compatible, new Map(), new Map());
    success(await act({ type: 'claim', teamId: 't1', identity: compatible.identity, dropEntryId: drop.entryId }));
    success(await act({ type: 'process-claims' }));
    const landed = row.state.teams[0].roster.find(entry => entry.identity === compatible.identity);
    assert(landed, 'The uncontested compatible waiver claim succeeds'); assert.equal(landed.drawnSeason, preview.drawnSeason, 'Displayed edition equals the awarded edition');

    data.logIndex = S.buildGameLogIndex(S.parseGameLogCsv(fs.readFileSync('data/time-league/nflverse-game-logs.csv', 'utf8')).logs);
    let finalState = row.state;
    for (const team of finalState.teams) finalState = E.autoFillLineup(finalState, team.teamId, cards);
    finalState = E.finalizeCurrentWeek(finalState, data.logIndex, new Map(), stamp);
    assert.equal(finalState.finalizedWeeks.length, 1);
    const finalPublic = P.projectPublicState(await sealed.prepareSealedDraws(finalState, cards, secret), 't1', [], cards);
    assert.deepEqual(finalPublic.finalizedWeeks, finalState.finalizedWeeks, 'Custom scoring and actual kicker/defense/stat snapshots pass through unchanged after reveal');
    assert.deepEqual(E.normalizePublicTimeLeague(finalPublic).finalizedWeeks, finalState.finalizedWeeks);
    assert.deepEqual(finalPublic.settings.scoring.extended, { xpm: 2, sack: 3 });
    assert(finalPublic.finalizedWeeks[0].results.flatMap(result => result.starters).some(entry => entry.position === 'K' && entry.stats?.extra));
    assert(finalPublic.finalizedWeeks[0].results.flatMap(result => result.starters).some(entry => entry.position === 'DEF' && entry.stats?.extra));
    let auction = E.normalizeTimeLeague(E.createTimeLeague({ name: 'Auction signals', seed: 'auction', createdAt: stamp,
        settings: { ...settings, draftFormat: 'auction', draftAuctionBudget: 200 }, seats }));
    auction = E.startDraft(auction, stamp);
    assert.equal(P.projectPublicState(auction, 't1', [], cards, stamp).draftAutomation.auctionPending, false, 'A human nomination turn does not request an AI step');
    const auctionCard = E.eraEligibleCards(auction, cards)[0];
    const max = E.auctionMaxBid(auction, 't1');
    auction = E.nominateAuctionPlayer(auction, 't1', auctionCard, max, stamp);
    assert(auction.draftAuction.nomination, 'Maximum legal nomination fixture is live');
    const savedAuction = JSON.stringify(auction);
    assert.equal(P.projectPublicState(auction, 't1', [], cards, stamp).draftAutomation.auctionPending, false, 'All-pass auctions do not advertise repeated AI actions');
    assert.equal(JSON.stringify(auction), savedAuction, 'Deriving automation never changes the canonical auction');
    console.log('PASS: sealed endpoint authentication, reveals, readiness, stale writes, independent IDs, HMAC drafts, current-week waivers, and postdraft custom scoring');
})().catch(error => { console.error(error); process.exitCode = 1; });
