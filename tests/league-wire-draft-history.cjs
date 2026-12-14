'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const plain = value => JSON.parse(JSON.stringify(value));
function api() {
    const root = { console }; root.window = root;
    vm.createContext(root);
    vm.runInContext(fs.readFileSync('js/shared/league-wire-identity.js', 'utf8'), root);
    vm.runInContext(fs.readFileSync('js/shared/league-wire-draft-history.js', 'utf8'), root);
    return root.WrWireDraftHistory;
}
function fixture(season = '2026', leagueId = '123456', draftId = '234567') {
    const league = {
        league_id: leagueId, draft_id: draftId, season, sport: 'nfl', status: 'in_season',
        settings: { start_week: 1, playoff_week_start: 5 },
        rosters: [1, 2, 3, 4].map(roster_id => ({ roster_id, owner_id: `owner-${roster_id}` })),
        users: [1, 2, 3, 4].map(n => ({ user_id: `owner-${n}`, display_name: `Owner ${n}`, metadata: { team_name: `Team ${n}` } })),
    };
    const draft = { draft_id: draftId, league_id: leagueId, season, season_type: 'regular', sport: 'nfl', status: 'complete', type: 'snake', settings: { teams: 4, rounds: 10 }, draft_order: { 'owner-1': 1, 'owner-2': 2 } };
    const picks = [
        { draft_id: draftId, player_id: 'early', roster_id: 1, picked_by: 'owner-1', pick_no: 1, round: 1, draft_slot: 1, metadata: { first_name: 'Early', last_name: 'Receiver', position: 'WR' } },
        // The slot belongs to owner 1; the pick was traded to roster 2.
        { draft_id: draftId, player_id: 'late', roster_id: 2, picked_by: 'owner-2', pick_no: 9, round: 3, draft_slot: 1, metadata: { first_name: 'Later', last_name: 'Receiver', position: 'WR' } },
    ];
    const weeks = [1, 2, 3, 4].map(week => ({ week, rows: [
        { roster_id: 1, points: 1, starters: ['early'], players_points: { early: 1, bench: 999 } },
        { roster_id: 2, points: 10, starters: ['late'], players_points: { late: 10 } },
        { roster_id: 3, points: 0, starters: ['0'], players_points: {} },
        { roster_id: 4, points: 0, starters: [], players_points: {} },
    ] }));
    const calls = [];
    const fetcher = async (url, options) => {
        calls.push({ url, options });
        const value = url === `https://api.sleeper.app/v1/league/${leagueId}/drafts` ? [draft] : url === `https://api.sleeper.app/v1/draft/${draftId}/picks` ? picks : null;
        return { ok: value !== null, json: async () => plain(value) };
    };
    return { league, draft, picks, weeks, calls, fetcher };
}
const load = (service, f, options = {}) => service.load({ league: f.league, weeks: f.weeks, throughWeek: 4, fetcher: f.fetcher, now: () => 1000, ...options });
(async () => {
    const service = api(), f = fixture(), result = await load(service, f);
    assert.equal(result.status, 'ready'); assert.equal(result.stories.length, 1);
    const story = result.stories[0];
    assert.equal(story.feature, true); assert.equal(story.documentary, false); assert.equal(story.eventSeason, 2026);
    assert.equal(story.evidence.metric, 'starting-lineup points');
    assert.deepEqual(plain(story.evidence.players.map(player => [player.playerId, player.points, player.starts])), [['late', 40, 4], ['early', 4, 4]]);
    assert.equal(story.participants[0].rosterId, '2'); assert.equal(story.participants[0].ownerName, 'Owner 2', 'receiving roster, never draft slot, owns a traded pick');
    assert(story.body.includes('points per fantasy start')); assert(story.related[0].text.includes('including after trades'));
    assert(story.body.includes('4 fantasy starts')); assert.equal(story.featureType, 'value');
    assert(story.related[0].text.includes('Bench production is unavailable')); assert(story.body.includes('Round 3 (No. 9)'));
    assert.equal(story.body.split('\n\n').length, 2, 'technical metric caveats belong in the receipts disclosure');
    assert(!story.body.includes('999'), 'bench production must never enter starter totals');
    assert(result.coverage.every(item => typeof item === 'string'));
    assert.equal(f.calls.length, 2); assert(f.calls.every(call => !call.url.includes('/matchups/')));
    assert(f.calls.every(call => call.options.cache === 'no-store'));
    assert.equal(story.sources.filter(source => source.url.includes('/matchups/')).length, 4, 'loaded matchups are cited without being fetched');
    assert.equal(result.opinions.length, 1);
    const opinion = result.opinions[0];
    assert.equal(opinion.opinion, true); assert.equal(opinion.desk, 'draft'); assert.equal(opinion.featureType, 'opinion');
    assert.equal(opinion.label, 'DRAFT DESK · OPINION'); assert.match(opinion.timingLabel, /2026 retrospective.*Weeks 1–4/);
    assert.match(opinion.body, /Later Receiver was the better value/);
    assert.match(opinion.body, /over 4 starts.*over 4 for/); assert.match(opinion.body, /including after trades/);
    assert.match(opinion.body, /outscored Early Receiver by 9\.00 points per fantasy start/);
    assert.doesNotMatch(opinion.body, /My read:|The takeaway:|Keep a real shortlist|victory lap/, 'the opinion voice interprets the specific comparison without template markers or generic reader homework');
    assert.notEqual(opinion.body, story.body, 'a column must add a judgment and takeaway rather than relabel a receipt');
    assert.deepEqual(plain(opinion.evidence), plain(story.evidence));
    assert.deepEqual(plain(opinion.sources), plain(story.sources));
    assert.equal(service.matches(opinion, { category: 'opinion', search: 'Later Receiver' }), true);
    assert.equal(service.matches(opinion, { category: 'value' }), false, 'opinions have an independent filter alongside factual receipts');

    // Only metadata is cached: refreshed scores and identities build a new story.
    f.weeks[0].rows[1].players_points.late = 30;
    f.league.users[1].display_name = 'Renamed Owner';
    story.participants[0].ownerName = 'Consumer mutation';
    const revised = await load(service, f, { now: () => 2000 });
    assert.equal(f.calls.length, 2); assert.equal(revised.stories[0].evidence.players[0].points, 60);
    assert.equal(revised.stories[0].participants[0].ownerName, 'Renamed Owner');
    await load(service, f, { force: true }); assert.equal(f.calls.length, 4);

    const tooEarly = fixture();
    const earlyResult = await load(api(), tooEarly, { throughWeek: 3 });
    assert.equal(earlyResult.status, 'unavailable'); assert.equal(tooEarly.calls.length, 0, 'no draft requests before minimum current-season evidence');
    assert.equal(earlyResult.opinions.length, 0, 'opinion does not lower the completed-week evidence threshold');
    const noRegularSeason = fixture(); noRegularSeason.league.settings.playoff_week_start = 1;
    assert.equal((await load(api(), noRegularSeason)).status, 'unavailable');
    assert.equal(noRegularSeason.calls.length, 0, 'a Week 1 playoff start leaves no regular-season window to compare');
    const reversedWindow = fixture(); reversedWindow.league.settings.start_week = 5; reversedWindow.league.settings.playoff_week_start = 4;
    assert.equal((await load(api(), reversedWindow, { throughWeek: 9 })).status, 'unavailable');
    assert.equal(reversedWindow.calls.length, 0, 'a playoff start before the league start cannot invent regular-season weeks');
    const future = fixture(); future.league.settings.playoff_week_start = 10;
    future.weeks.push({ week: 5, rows: [{ roster_id: 1, points: 9999, starters: ['early'], players_points: { early: 9999 } }] });
    const bounded = await load(api(), future);
    assert.equal(bounded.stories[0].evidence.players[1].points, 4, 'an already-loaded later week cannot enter the selected completed cutoff');
    assert.equal(bounded.stories[0].week, 4);
    assert(!bounded.opinions[0].body.includes('9999')); assert.equal(bounded.opinions[0].week, 4, 'opinion uses the selected cutoff, never later loaded results');
    future.league.status = 'complete'; future.league.season = '2025'; future.draft.season = '2025';
    const oldEdition = await load(api(), future);
    assert.equal(oldEdition.stories[0].week, 4, 'a completed selected season still obeys the requested edition cutoff');
    assert.equal(oldEdition.stories[0].evidence.players[1].points, 4, 'later results cannot leak into an old Week 4 edition');

    const negative = fixture();
    negative.weeks.forEach(week => { week.rows[0].players_points.early = -5; week.rows[1].players_points.late = 0; });
    const zeros = await load(api(), negative);
    assert.deepEqual(plain(zeros.stories[0].evidence.players.map(player => player.points)), [0, -20], 'zero and negative player scores are valid');
    const absent = fixture(); delete absent.weeks[0].rows[1].players_points.late;
    assert.equal((await load(api(), absent)).stories.length, 0, 'one unverified start excludes the player rather than inventing a zero');
    assert.equal((await load(api(), absent)).opinions.length, 0, 'missing production cannot become an opinion-piece bust');
    const duplicateStarter = fixture(); duplicateStarter.weeks[0].rows[2].starters = ['late']; duplicateStarter.weeks[0].rows[2].players_points.late = 10;
    assert.equal((await load(api(), duplicateStarter)).stories.length, 0, 'a duplicated starter across teams is ambiguous');
    const threeStarts = fixture(); threeStarts.weeks[0].rows[1].starters = [];
    assert.equal((await load(api(), threeStarts)).stories.length, 0, 'at least four actual observed starts are needed per player');
    const incompleteWeek = fixture(); incompleteWeek.weeks[1].rows.pop();
    assert.equal((await load(api(), incompleteWeek)).status, 'unavailable'); assert.equal(incompleteWeek.calls.length, 0);
    const duplicateWeek = fixture(); duplicateWeek.weeks.push(plain(duplicateWeek.weeks[0]));
    assert.equal((await load(api(), duplicateWeek)).status, 'unavailable');

    const wrongPosition = fixture(); wrongPosition.picks[1].metadata.position = 'TE';
    assert.equal((await load(api(), wrongPosition)).stories.length, 0, 'different positions are never framed as equivalent draft choices');
    const keeper = fixture(); keeper.picks[1].is_keeper = true;
    assert.equal((await load(api(), keeper)).stories.length, 0, 'keeper slots are not market prices');
    const auction = fixture(); auction.draft.type = 'auction';
    assert.equal((await load(api(), auction)).stories.length, 0); assert.equal(auction.calls.length, 1, 'auction pick order cannot stand in for price');
    const changedOwner = fixture(); changedOwner.league.rosters[1].owner_id = 'replacement';
    assert.equal((await load(api(), changedOwner)).stories.length, 0, 'a replacement owner cannot inherit personal credit for an old draft pick');
    const unassigned = fixture(); unassigned.picks[1].picked_by = '';
    const unknownOwner = await load(api(), unassigned);
    assert.equal(unknownOwner.stories[0].participants[0].ownerKnown, false); assert.equal(unknownOwner.stories[0].participants[0].ownerName, null);
    assert(!unknownOwner.stories[0].body.includes('Owner 2'), 'receiving roster alone cannot name its draft-day owner');
    assert(!unknownOwner.opinions[0].body.includes('Owner 2')); assert.equal(unknownOwner.opinions[0].participants[0].ownerId, null);
    const corrupt = fixture(); corrupt.picks.push(plain(corrupt.picks[0]));
    assert.equal((await load(api(), corrupt)).stories.length, 0, 'duplicate picks cannot produce an arbitrary comparison');
    const wrongDraft = fixture(); wrongDraft.picks[1].draft_id = '999';
    assert.equal((await load(api(), wrongDraft)).stories.length, 0);
    const wrongSeason = fixture(); wrongSeason.draft.season = '2025';
    assert.equal((await load(api(), wrongSeason)).stories.length, 0); assert.equal(wrongSeason.calls.length, 1);

    const current = fixture(), old = fixture('2025', '345678', '456789'), older = fixture('2024', '567890', '678901'), oldest = fixture('2023', '789012', '890123'), unrelated = fixture('2025', '901234', '912345');
    current.league.previous_league_id = old.league.league_id; old.league.previous_league_id = older.league.league_id; older.league.previous_league_id = oldest.league.league_id;
    [old, older, oldest, unrelated].forEach(f => { f.league.status = 'complete'; });
    const fixtures = [current, old, older, oldest, unrelated];
    const combinedFetcher = async (url, options) => {
        const found = fixtures.find(f => url.includes('/league/' + f.league.league_id + '/') || url.includes('/draft/' + f.draft.draft_id + '/'));
        if (!found) throw Error('Unexpected endpoint: ' + url);
        return found.fetcher(url, options);
    };
    const history = fixtures.slice(1).map(f => ({ league: f.league, weeks: f.weeks }));
    const archived = await load(api(), current, { priorSeasons: history, fetcher: combinedFetcher });
    assert.deepEqual(plain(archived.stories.map(story => story.season)), ['2026', '2025', '2024', '2023']);
    assert(archived.stories.slice(1).every(story => story.documentary));
    assert.equal(fixtures.reduce((sum, f) => sum + f.calls.length, 0), 8, 'the default archive reaches beyond the previous two seasons, two endpoints each');
    assert.equal(unrelated.calls.length, 0); assert.equal(oldest.calls.length, 2);
    old.weeks.pop();
    const partialHistory = await load(api(), current, { throughWeek: 2, priorSeasons: history, fetcher: combinedFetcher });
    assert.deepEqual(plain(partialHistory.stories.map(story => story.season)), ['2024', '2023'], 'historical verdict requires the complete regular season while other eligible seasons survive');
    old.weeks.push(plain(older.weeks[3]));
    const partialFailure = await load(api(), current, { priorSeasons: history, fetcher: async (url, options) => url.includes('/league/345678/') ? { ok: false } : combinedFetcher(url, options) });
    assert.equal(partialFailure.status, 'partial'); assert.equal(partialFailure.stories.length, 3);
    const failed = await load(api(), fixture(), { fetcher: async () => ({ ok: false }) });
    assert.equal(failed.status, 'error'); assert.equal(failed.stories.length, 0);

    const controller = new AbortController(); controller.abort();
    const callCount = f.calls.length;
    await assert.rejects(load(service, f, { signal: controller.signal }), { name: 'AbortError' });
    assert.equal(f.calls.length, callCount, 'aborted callers cannot reuse a warm cache');
    const midway = new AbortController(), interrupted = fixture();
    await assert.rejects(load(api(), interrupted, { signal: midway.signal, fetcher: async (...args) => { const response = await interrupted.fetcher(...args); midway.abort(); return response; } }), { name: 'AbortError' });
    assert.equal(interrupted.calls.length, 1, 'cancellation stops before the pick request');
    const workload = fixture(); workload.league.settings.playoff_week_start = 15;
    workload.weeks = Array.from({ length: 14 }, (_, index) => {
        const week = plain(workload.weeks[index % 4]); week.week = index + 1;
        if (index >= 4) week.rows[0].starters = [];
        return week;
    });
    const volume = await load(api(), workload, { throughWeek: 14 });
    assert.equal(volume.stories.length, 1); assert.equal(volume.stories[0].featureType, 'workload');
    assert.match(volume.stories[0].body, /14 fantasy starts against 4/);
    assert.match(volume.stories[0].body, /Per fantasy start: [0-9.]+ for .* [0-9.]+ for/);
    assert.match(volume.stories[0].related[0].text, /No injury cause, owner skill/);
    assert(!volume.stories.some(story => ['value', 'doover'].includes(story.featureType)), '13 versus 4 starts cannot receive a comparable-workload value award');
    assert.deepEqual(plain(volume.opinions.map(story => story.opinionAngle)), ['workload']);
    assert.match(volume.opinions[0].body, /14 fantasy starts.*4.*judge the two picks on points per start/);
    assert.match(volume.opinions[0].body, /don’t say why .* started less often/);

    const variety = fixture();
    const add = (pid, position, pickNo, rid, points) => {
        variety.picks.push({ draft_id: variety.draft.draft_id, player_id: pid, roster_id: rid, picked_by: `owner-${rid}`, pick_no: pickNo, round: Math.ceil(pickNo / 4), metadata: { first_name: pid, last_name: position, position } });
        variety.weeks.forEach(week => { const row = week.rows[rid - 1]; row.starters.push(pid); row.players_points[pid] = points; });
    };
    add('EarlyBack', 'RB', 2, 3, 2); add('LaterBack', 'RB', 10, 4, 9);
    add('FirstTightEnd', 'TE', 3, 1, 2); add('SecondTightEnd', 'TE', 4, 2, 3); add('ThirdTightEnd', 'TE', 7, 3, 4); add('LateTightEnd', 'TE', 29, 4, 8);
    const diverse = await load(api(), variety);
    assert.deepEqual(plain(diverse.stories.map(story => story.featureType)), ['value', 'doover', 'late']);
    assert.equal(new Set(diverse.stories.flatMap(story => story.evidence.players.map(player => player.playerId))).size, 5, 'receipts do not repeat the same player across differently labelled articles');
    assert(diverse.stories.every(story => story.body.split('\n\n').length === 2));
    assert(diverse.stories.every(story => story.body.split(/\s+/).length < 135), 'richer story types remain short');
    assert(diverse.stories.find(story => story.featureType === 'late').body.includes('median for the 4 drafted TEs'));
    assert.deepEqual(plain(diverse.opinions.map(story => story.opinionAngle)), ['price', 'late']);
    assert(diverse.opinions.every(story => story.body.split('\n\n').length === 3 && story.body.split(/\s+/).length <= 115), 'columns remain compact and separate judgment, evidence and takeaway');

    // Repeated success must come from the same selecting account in separate,
    // fully checked completed seasons, each measured against its own peers.
    const dense = (season, lid, did, latePoints) => {
        const value = fixture(season, lid, did); value.league.status = 'complete';
        value.picks[1].pick_no = 25; value.picks[1].round = 7;
        value.weeks.forEach(week => { week.rows[1].players_points.late = latePoints; });
        for (const [rid, pid, pick, points] of [[3, 'third', 2, 2], [4, 'fourth', 3, 3]]) {
            value.picks.push({ draft_id: did, player_id: pid, roster_id: rid, picked_by: `owner-${rid}`, pick_no: pick, round: 1, metadata: { first_name: pid, last_name: 'Receiver', position: 'WR' } });
            value.weeks.forEach(week => { week.rows[rid - 1].starters = [pid]; week.rows[rid - 1].players_points[pid] = points; });
        }
        return value;
    };
    const recentDraft = dense('2026', '610001', '620001', 20), olderDraft = dense('2025', '610002', '620002', 6);
    recentDraft.league.previous_league_id = olderDraft.league.league_id;
    const notebookOptions = { priorSeasons: [{ league: olderDraft.league, weeks: olderDraft.weeks }], fetcher: async (url, options) => url.includes('610002') || url.includes('620002') ? olderDraft.fetcher(url, options) : recentDraft.fetcher(url, options) };
    const draftColumns = await load(api(), recentDraft, notebookOptions);
    const notebookColumn = draftColumns.opinions.find(story => story.opinionAngle === 'notebook');
    assert(notebookColumn); assert.match(notebookColumn.text, /^Owner 2 found value late in more than one draft$/);
    assert.equal(notebookColumn.timingLabel, '2025–2026 retrospective · Completed regular seasons');
    assert.deepEqual(plain(notebookColumn.eventSeasons), ['2026', '2025']);
    assert.deepEqual(plain(notebookColumn.evidence.seasons.map(row => [row.season, row.average, row.median])), [['2026', 20, 2.5], ['2025', 6, 2.5]], 'cross-season opinion compares original-season benchmarks rather than pooling scoring');
    assert(notebookColumn.related.some(item => /do not describe every pick or prove a repeatable drafting edge/.test(item.text)));
    assert.match(notebookColumn.body, /including any made after a trade/);
    assert.match(diverse.opinions.find(story => story.opinionAngle === 'late').body, /including any made after a trade/, 'scoring scope does not assert that a trade actually happened');
    assert(notebookColumn.body.split(/\s+/).length <= 115, 'owner notebook commentary keeps its central numbers without repeating the methodology');
    assert.equal(notebookColumn.sources.length, 12, 'every selected season carries its own draft and loaded-week receipts');
    assert.equal(api().matches(notebookColumn, { season: '2025', ownerFilter: { ownerId: 'owner-2', rosterId: 9 } }), true);
    assert.equal(api().matches(notebookColumn, { season: '2024' }), false);
    assert(draftColumns.opinions.length <= 3);
    assert.equal(new Set(draftColumns.opinions.map(story => story.opinionAngle)).size, draftColumns.opinions.length, 'a broad archive does not repeat the same take for each year');
    assert.equal(recentDraft.calls.length + olderDraft.calls.length, 4, 'columns reuse existing bounded metadata fetches and loaded production');
    olderDraft.picks[1].picked_by = '';
    const anonymousHistory = await load(api(), recentDraft, notebookOptions);
    assert(!anonymousHistory.opinions.some(story => story.opinionAngle === 'notebook'), 'anonymous receiving-roster selections cannot establish repeat owner success');
    olderDraft.picks[1].picked_by = 'owner-2';
    recentDraft.league.settings.playoff_week_start = 9;
    const shortenedEdition = await load(api(), recentDraft, notebookOptions);
    assert(!shortenedEdition.opinions.some(story => story.opinionAngle === 'notebook'), 'a complete season status does not turn an old Week 4 edition into a full-season notebook');

    const olderRows = Array.from({ length: 10 }, (_, index) => fixture(String(2026 - index), String(100000 + index), String(200000 + index)));
    olderRows.forEach((row, index) => { row.league.previous_league_id = olderRows[index + 1]?.league.league_id || null; if (index) row.league.status = 'complete'; });
    // Roster 3 belonged to this same owner in 2025, not today's roster 2.
    olderRows[1].league.rosters[1].owner_id = 'owner-3'; olderRows[1].league.rosters[2].owner_id = 'owner-2'; olderRows[1].picks[1].roster_id = 3;
    const broadApi = api(), progress = []; let active = 0, peak = 0;
    const broadFetcher = async (url, options) => {
        const f = olderRows.find(f => url.includes('/league/' + f.league.league_id + '/') || url.includes('/draft/' + f.draft.draft_id + '/'));
        active++; peak = Math.max(peak, active); await new Promise(resolve => setImmediate(resolve));
        try { return await f.fetcher(url, options); } finally { active--; }
    };
    const broadOptions = { priorSeasons: olderRows.slice(1).map(f => ({ league: f.league, weeks: f.weeks })), fetcher: broadFetcher, onProgress: result => { progress.push(result.progress.checked); result.stories.length = 0; } };
    const broad = await load(broadApi, olderRows[0], broadOptions);
    assert.equal(broad.progress.checked, 8); assert.equal(broad.progress.remaining, 2); assert.equal(broad.stories.length, 8, 'mutating a progress snapshot cannot change the final edition');
    assert(peak <= 2); assert(progress.length >= 9); assert(progress.every((value, i) => i === 0 || value >= progress[i - 1]), 'progress is incremental and bounded');
    assert.equal(olderRows.reduce((sum, f) => sum + f.calls.length, 0), 16);
    const expanded = await load(broadApi, olderRows[0], { ...broadOptions, maxSeasons: 16 });
    assert.equal(expanded.progress.checked, 10); assert.equal(expanded.progress.remaining, 0); assert.equal(expanded.stories.length, 10);
    assert.equal(olderRows.reduce((sum, f) => sum + f.calls.length, 0), 20, 'expanding the archive reuses checked draft metadata');
    const book = expanded.ownerHistories.find(book => book.ownerId === 'owner-2');
    assert.equal(book.seasons.length, 10); assert.equal(book.seasons.find(season => season.season === '2025').picks[0].name, 'Later Receiver');
    const ownerFiltered = expanded.stories.filter(story => broadApi.matches(story, { league: olderRows[0].league, ownerFilter: { ownerId: 'owner-2', rosterId: 2 } }));
    assert.equal(ownerFiltered.length, 10, 'owner filtering follows identity across historical roster slots');
    assert.equal(expanded.stories.filter(story => broadApi.matches(story, { league: olderRows[0].league, ownerFilter: { ownerId: null, rosterId: 2 } })).length, 1, 'unknown owners can match only their current league roster');
    assert.equal(expanded.stories.filter(story => broadApi.matches(story, { search: 'no such player' })).length, 0);
    assert.equal(expanded.stories.filter(story => broadApi.matches(story, { season: '2025', category: 'value', search: 'Later Receiver' })).length, 1);
    console.log('league-wire-draft-history: evidence, ownership, cutoff, cache, bounds and cancellation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });

// Synthetic two-round snake. The transfer's previous holder differs from
// both the slot's original team and the roster exercising the selection.
function draftCase() {
    const draftId = '1234567890123456789';
    const {league, draft} = fixture('2026','2345678901234567890',draftId);
    league.settings.last_scored_leg = 1;
    draft.settings.rounds = 2;
    draft.slot_to_roster_id = {1:1,2:2,3:3,4:4};
    draft.draft_order = Object.fromEntries([1,2,3,4].map(i=>['owner-'+i,i]));
    const picks = [1,2,3,4,4,3,2,1].map((slot,i)=>{
        const recipient = i===7 ? 3 : slot;
        return {draft_id:draftId,player_id:String(i+1),pick_no:i+1,draft_slot:slot,round:1+(i>=4),roster_id:recipient,
            picked_by:'owner-'+recipient,metadata:{player_id:String(i+1),first_name:'Verified',last_name:'Receiver',position:'WR'}};
    });
    const moves=[{draft_id:draftId,season:'2026',round:2,roster_id:1,previous_owner_id:2,owner_id:3}];
    const row=(roster_id,entries)=>({roster_id,matchup_id:roster_id<=2?1:2,points:Object.values(entries).reduce((a,b)=>a+b,0),
        starters:Object.keys(entries),starters_points:Object.values(entries),players_points:{...entries,'5':999}});
    const weeks=[{week:1,rows:[row(1,{'1':99,'8':11.01}),row(2,{'20':100}),row(3,{'30':89}),row(4,{'40':89})]}];
    const calls=[];
    const fetcher=async (url,options)=>{
        calls.push(url);
        assert.equal(options.credentials,'omit');
        const data=url.endsWith('/traded_picks')?moves:url.endsWith('/picks')?picks:url.endsWith('/drafts')?[draft]:draft;
        return {ok:true,json:async()=>plain(data),text:async()=>JSON.stringify(data).replaceAll('"'+draftId+'"',draftId)};
    };
    return {league,draft,picks,moves,weeks,fetcher,calls,throughWeek:1,includeTrades:true};
}
(async()=>{
    const service=api(), f=draftCase();
    const result=await service.loadFollowups(f), [starter,moved]=result.stories;
    assert.equal(result.status,'ready');
    assert.equal(starter.featureType,'starter');
    assert.equal(starter.eventId,'sleeper:'+f.league.league_id+':2026:game:1:1:2');
    assert.equal(starter.draftEventId,moved.eventId);
    assert.equal(starter.evidence.margin,10.01);
    assert.equal(starter.evidence.emptySlotScore,99);
    assert.match(starter.body,/drafted No. 8 by Team 3.*11.01 for Team 1.*1.00 more/);
    assert.match(starter.related[0].text,/spot empty.*99\.00–100\.00\.$/);
    assert.equal(moved.featureType,'traded');
    assert.equal(moved.evidence.draftId,f.league.draft_id,'raw numeric 19-digit IDs retain every digit');
    assert.equal(moved.evidence.previousRosterId,'2');
    assert.equal(moved.evidence.originalRosterId,'1');
    assert.equal(moved.evidence.recipientRosterId,'3');
    assert.equal(moved.evidence.slot,1);
    assert.equal(moved.evidence.round,2);
    assert.match(moved.text,/Team 3 used No. 8/);
    assert.match(moved.body,/acquired slot 1 in Round 2 from Team 2.*originally belonged to Team 1/);
    assert.equal(moved.sources.length,3);
    assert(!f.calls.some(url=>url.includes('/matchups/')));
    assert(service.matches(moved,{category:'traded',season:'2026',search:'receiver round 2',ownerFilter:{ownerId:'owner-2'}}));
    const desk=await service.load({...f,includeFollowups:true});
    assert.equal(desk.stories.length,2,'one verified week can support a single-game story');
    assert.equal(desk.opinions.length,0,'a single game cannot justify comparative draft grades');
    assert.equal(f.calls.length,3,'the optional desk reuses the completed draft inputs');
    const early=await service.loadFollowups({...f,throughWeek:0});
    assert.deepEqual(plain(early.stories.map(s=>s.featureType)),['traded'],'a verified draft selection precedes a game');
    f.weeks[0].rows.reverse();
    f.league.users[0].metadata.team_name='Renamed';
    const renamed=(await service.loadFollowups(f)).stories[0];
    assert.equal(renamed.eventId,starter.eventId);
    assert.match(renamed.body,/Renamed/);
    f.weeks[0].rows.find(r=>r.roster_id===1).custom_points=109;
    assert(!(await service.loadFollowups(f)).stories.some(s=>s.featureType==='starter'),'a disputed team adjustment invalidates the empty-slot arithmetic');
    for(const alter of [
        x=>x.draft.draft_id='1234567890123456788', x=>x.draft.league_id='999', x=>x.draft.season='2025',
        x=>x.draft.status='drafting',x=>x.draft.type='auction',x=>x.draft.settings.reversal_round=3,
        x=>x.draft.slot_to_roster_id[3]=1, x=>x.picks[7].pick_no=7, x=>x.picks[7].draft_slot=2,
        x=>x.picks[7].round=1, x=>x.picks[0].player_id='8',x=>x.picks.pop(),
        x=>x.league.provider='foreign',
        x=>x.league.draft_id=Number(x.league.draft_id),
    ]) {
        const changed=draftCase(); alter(changed);
        assert.equal((await api().loadFollowups(changed)).stories.length,0,String(alter));
    }
    for(const alter of [
        x=>x.moves.push({...x.moves[0]}),x=>x.moves[0].season='2024',x=>x.moves[0].draft_id='1234567890123456788',
        x=>x.moves[0].round=1,x=>x.moves[0].owner_id=1,x=>x.moves[0].previous_owner_id=3,x=>x.moves.pop(),
        x=>{const read=x.fetcher;x.fetcher=async url=>url.endsWith('/traded_picks')?{ok:false}:read(url,{credentials:'omit'});},
    ]) {
        const changed=draftCase();alter(changed);
        const outcome=await api().loadFollowups(changed);
        assert.equal(outcome.status,'partial',String(alter));
        assert.deepEqual(plain(outcome.stories.map(s=>s.featureType)),['starter'],'transfer errors do not erase independently verified starts');
    }
    for (const alter of [
        x=>x.picks[7].metadata.first_name='<img>',x=>x.picks[7].metadata.player_id='bad',
        x=>x.picks[7].is_keeper=true,x=>x.picks[7].picked_by='replacement',x=>x.league.rosters[2].owner_id='replacement',
    ]) {
        const changed=draftCase();alter(changed);
        assert(!(await api().loadFollowups(changed)).stories.some(s=>s.evidence.pick===8),String(alter));
    }
    for (const alter of [
        x=>x.weeks[0].rows[0].starters_points[0]=100,x=>x.weeks[0].rows[0].players_points['8']=null,
        x=>x.weeks[0].rows[0].points=NaN,x=>x.weeks[0].rows[0].matchup_id=null,
        x=>x.weeks[0].rows[0].starters.push('8'),x=>x.weeks.push(x.weeks[0]),x=>x.league.settings.last_scored_leg=0,
        x=>{const r=x.weeks[0].rows[0]; r.starters=['10','8'];r.players_points={'10':100,'8':11.01}; r.starters_points=[100,11.01];r.points=111.01;},
    ]) {
        const changed=draftCase();alter(changed);
        const outcome=await api().loadFollowups(changed);
        assert.deepEqual(plain(outcome.stories.map(s=>s.featureType)),['traded'],'lineup gap or exact margin cannot substantiate a scoring reversal');
    }
    const defense=draftCase(), lineup=defense.weeks[0].rows[0];
    defense.picks[7].player_id='SF';
    defense.picks[7].metadata={position:'DEF',team:'SF',first_name:'San Francisco',last_name:'49ers',player_id:'SF'};
    lineup.starters[1]='SF'; lineup.players_points.SF=lineup.players_points['8'];
    const sf=(await api().loadFollowups(defense)).stories[0];
    assert.equal(sf.evidence.pick,8);
    assert.match(sf.body,/San Francisco 49ers/);
    defense.picks[7].metadata.team='DAL';
    assert(!(await api().loadFollowups(defense)).stories.some(s=>s.evidence.pick===8),'a defense requires its own team identifier');
    const reacquired=draftCase();reacquired.moves[0].owner_id=1;
    Object.assign(reacquired.picks[7],{roster_id:1,picked_by:'owner-1'});
    assert.match((await api().loadFollowups(reacquired)).stories[1].body,/reacquired slot 1 in Round 2 from Team 2/);
    const ctrl=new AbortController();ctrl.abort();
    await assert.rejects(service.loadFollowups({...f,signal:ctrl.signal}),{name:'AbortError'});
    console.log('PASS exact draft slots, transferred picks, source isolation, score correction and empty-slot arithmetic');
})().catch(error=>{console.error(error);process.exitCode=1;});
