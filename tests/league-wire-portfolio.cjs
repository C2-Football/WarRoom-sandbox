'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const leagues = ['a', 'b', 'c'].map(id => ({ id, season: '2026', name: 'League ' + id, settings: { playoff_week_start: 15 }, rosters: [{ roster_id: 1, owner_id: id + '1' }, { roster_id: 2, owner_id: id + '2' }], users: [] }));
const root = { console, AbortController, setTimeout, clearTimeout, S: {} }; root.window = root; vm.createContext(root);
for (const f of ['league-live-scores', 'league-live-table', 'league-wire-journal', 'league-wire-reading', 'league-wire-portfolio']) vm.runInContext(fs.readFileSync(`js/shared/${f}.js`, 'utf8'), root);
const api = root.WrWirePortfolio;
root.WrWireBylaws = {
    revision: () => 'verified', loadState: async () => ({ status: 'ready', docs: [], revision: 'verified' }),
    forecastHold: (_, state) => state.status === 'ready' ? '' : 'Checking rules', clausesOf: () => [],
    playoffClause: () => null, annotate: story => story,
};
const calls = []; const timeline = [];
const fetcher = async url => { calls.push(url); if (url.includes('/state/')) return { ok: true, json: async () => ({ season: '2026', season_type: 'regular', week: 2 }) }; const id = url.split('/league/')[1]?.split('/')[0]; if (url.endsWith('/' + id)) return { ok: true, json: async () => ({ previous_league_id: null }) }; return { ok: true, json: async () => [{ roster_id: 1, points: id === 'a' ? 120 : id === 'b' ? 100 : 90, matchup_id: 1 }, { roster_id: 2, points: 80, matchup_id: 1 }] }; };
(async () => {
    const state = {};
    await api.load({ leagues, accountId: 'user1', fetcher, onUpdate: e => { state[e.league.id] = e; timeline.push([e.league.id, e.currentReady, e.status]); } });
    assert.equal(Object.keys(state).length, 3);
    assert(Object.values(state).every(e => e.status === 'ready'));
    assert(timeline.findIndex(([id, ready]) => id === 'c' && ready) < timeline.findIndex(([, , status]) => status === 'ready'), 'all current editions arrive before the historical queue completes');
    const headlines = api.headlines(Object.values(state));
    assert.equal(new Set(headlines.slice(0, 3).map(s => s.league.id)).size, 3, 'front page gives each league a turn');
    const recaps = api.headlines(Object.values(state), 'recaps', 'b');
    assert(recaps.length); assert(recaps.every(s => s.league.id === 'b' && s.kind === 'recap'));
    const edition = {...state.a,stories:[recaps[0], {...recaps[0],kind:'story',stage:'fallout',category:'Record book',text:'Scoring record'}]};
    assert.equal(api.headlines([edition],'stories').length,1,'one game gets one story');
    assert.equal(api.headlines([edition],'all','all','scoring record')[0].text,'Scoring record','search includes facts beyond the front page');
    assert.equal(api.headlines([edition],'all','all','another story').length,0);
    assert.equal(root.WrWireReading.period({week:12,completedThrough:0,league:state.a.league,scheduleReady:false}),'Results unavailable');
    const opinionEntries=leagues.slice(0,2).map(league=>({league,analysis:{stories:[
        {desk:'scoring',text:'An identical column',body:'Scoring evidence',sources:[{url:league.id}]},
        {desk:'rosters',text:'A club column',body:'Team evidence',rosterIds:[1]},
    ]}}));
    const merged=api.opinions(opinionEntries);
    assert.equal(merged.flatMap(e=>e.analysis.stories).length,3);
    assert.equal(merged[0].analysis.stories[0].sharedLeagues,'League a · League b');
    assert.equal(merged[0].analysis.stories[0].sources.length,2);
    assert.equal(opinionEntries[0].analysis.stories[0].sources.length,1,'filtered league keeps its original source');
    assert.equal(api.opinions(opinionEntries.slice(1))[0].analysis.stories.length,2);
    const move={created:Date.now()-1000,status:'complete',transaction_id:'top',type:'waiver',adds:{'444':1},settings:{waiver_bid:241}};
    let transactionEdition;
    const loadMoves=fail=>api.load({ leagues: [leagues[0]],accountId:'moves', force:true,
        fetcher:async url=>url.includes('/transactions/') ? {ok:!fail || !url.endsWith('/1'),json:async()=>[move]} : fetcher(url),
        onUpdate:e=>{transactionEdition=e;} });
    await loadMoves(false);
    assert.equal(api.headlines([transactionEdition],'stories','all','waiver claim').length,1,'a transaction repeated in two legs is reported once');
    await loadMoves(true);
    assert(transactionEdition.transactionError);
    assert(!transactionEdition.stories.some(s=>s.stage==='transaction'),'a partial window cannot establish a top bid');
    assert(transactionEdition.stories.some(s=>s.kind==='recap'),'an unavailable activity log cannot hide results');
    const archived = { ...state.a, stories: state.a.stories.concat({ id: 'old-title', text: 'Old title', documentary: true, eventSeason: 2024, weight: 999 }) };
    assert(!api.headlines([archived]).some(s => s.documentary), 'archive facts cannot compete for current multi-league headlines');
    assert(api.headlines([archived], 'history').some(s => s.id === 'old-title'));
    assert.equal(api.lookback([archived]).id, 'old-title');
    assert.equal(api.lookback([archived], 'b'), null, 'lookbacks respect the league filter');
    assert.equal(api.headlines([{ ...state.a, historical: true }]).length, 0, 'past connected seasons are not current headlines');
    assert(api.headlines([{ ...state.a, historical: true }], 'history').every(s => s.documentary), 'past editions stay available as labeled history');
    const fullEdition = { ...state.a, stories: Array.from({ length: 8 }, (_, i) => ({ id: `news-${i}`, text: `Story ${i}`, category: `Desk ${i}`, rosterIds: [i], kind: i % 2 ? 'recap' : 'preview', preview: i % 2 === 0, weight: 90 - i })).concat({ id: 'archive-only', documentary: true, weight: 999 }) };
    assert.equal(api.headlines([fullEdition]).length, 5, 'front-page selection stays concise');
    assert.equal(api.headlines([fullEdition], 'stories').length, 8, 'Stories exposes every current item, including previews outside the front page');
    assert(api.headlines([fullEdition], 'stories').every(s => !s.documentary));
    assert.equal(api.headlines([fullEdition], 'stories', 'b').length, 0, 'Stories respects league scope');
    const matchups = api.headlines([fullEdition], 'matchups', 'a');
    assert.equal(matchups.length, 4, 'This week includes all scheduled matchup previews');
    assert(matchups.every(s => s.preview === true && s.league.id === 'a'), 'This week excludes completed recaps and archives');
    assert.equal(api.headlines([{ ...fullEdition, stories: [{ id: 'not-a-preview', preview: 'true' }] }], 'matchups').length, 0, 'matchup coverage requires an explicit preview flag');
    const before = calls.length;
    await api.load({ leagues, accountId: 'user1', fetcher, onUpdate() {} });
    assert.equal(calls.length - before, 1, 'warm combined edition only checks the calendar');
    root.WrWireRivalries = { list: league => league.id === 'a' ? [{ owners: ['a1', 'a2'], name: 'Local derby' }] : [] };
    const selected = {};
    await api.load({ leagues, accountId: 'user1', fetcher, onUpdate: e => selected[e.league.id] = e });
    assert(selected.a.stories.some(s => s.followedRivalry && s.text.startsWith('Local derby:')), 'saved selections invalidate a warm edition');
    const rivalryDesk = api.headlines(Object.values(selected), 'rivalries', 'a');
    assert(rivalryDesk.length > 0 && rivalryDesk.every(s => s.category === 'Rivalry watch' || s.category === 'Rematch'));
    delete root.WrWireRivalries;
    const next = calls.length;
    await api.load({ leagues, accountId: 'user2', fetcher, onUpdate() {} });
    assert(calls.length - next > 1, 'account change does not reuse previous account edition');
    const partial = {};
    await api.load({ leagues, accountId: 'user3', force: true, fetcher: async url => url.includes('/league/b/') ? { ok: false } : fetcher(url), onUpdate: e => partial[e.league.id] = e });
    assert.equal(partial.b.status, 'partial'); assert.equal(partial.a.status, 'ready'); assert.equal(partial.c.status, 'ready');
    assert.equal(partial.b.currentReady, false); assert.equal(partial.b.resultsReady, false); assert.equal(partial.b.scheduleReady, false);
    assert(partial.b.currentError.includes('completed scores') && partial.b.currentError.includes('Current matchups'), 'independent current-source failures are not overwritten');
    assert.equal(partial.b.currentUpdatedAt, null, 'failed current reads cannot report fresh evidence');
    const originalHistory = root.App.LeagueLiveTable.loadHistory, originalArchive = root.WrWireStories.loadArchive;
    let clock = 1000;
    const rows = [{ roster_id: 1, points: 120, matchup_id: 1 }, { roster_id: 2, points: 80, matchup_id: 1 }];
    root.App.LeagueLiveTable.loadHistory = async () => ({ priorWeeks: [{ week: 1, rows }], updatedAt: 500 });
    root.WrWireStories.loadArchive = async ({ onProgress }) => { clock = 9000; onProgress({ seasons: [], complete: false }); clock = 12000; return { seasons: [], complete: false, reason: 'One older season is unavailable.' }; };
    const archiveTimeline = [];
    await api.load({ leagues: [leagues[0]], force: true, fetcher, now: () => clock, onUpdate: e => archiveTimeline.push(e) });
    const archivePartial = archiveTimeline.at(-1);
    assert.equal(archivePartial.status, 'partial'); assert.equal(archivePartial.currentReady, true);
    assert.equal(archivePartial.resultsReady, true); assert.equal(archivePartial.scheduleReady, true);
    assert.equal(archivePartial.currentError, ''); assert.equal(archivePartial.archiveError, 'One older season is unavailable.');
    assert.equal(archivePartial.currentUpdatedAt, 500, 'freshness honors cached completed-score age rather than archive completion');
    assert.equal(archivePartial.at, 12000, 'edition publication time remains available separately');
    assert(archiveTimeline.filter(e => e.currentReady).every(e => e.currentUpdatedAt === 500), 'archive progress never advances the current-evidence timestamp');
    root.WrWireStories.loadArchive = async () => ({ seasons: [], complete: true });
    root.App.LeagueLiveTable.loadHistory = async () => { throw Error('Scores unavailable'); };
    for (const testSeason of ['historical', 'postseason']) {
        const league = testSeason === 'historical' ? { ...leagues[0], season: '2025' } : leagues[0];
        let incomplete;
        await api.load({ leagues: [league], force: true, fetcher: async url => url.includes('/state/') ? { ok: true, json: async () => ({ season: '2026', season_type: testSeason === 'postseason' ? 'post' : 'regular', week: 2 }) } : fetcher(url), onUpdate: e => { incomplete = e; } });
        assert.equal(incomplete.resultsReady, false, `${testSeason} failures have no usable results`);
        assert.equal(incomplete.scheduleReady, false, `${testSeason} cannot claim a schedule it never requested`);
        assert.equal(incomplete.currentReady, false); assert.equal(incomplete.currentUpdatedAt, null);
    }
    root.App.LeagueLiveTable.loadHistory = async () => ({ priorWeeks: [], updatedAt: 500 });
    let openingFailure;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: async url => url.includes('/state/') ? { ok: true, json: async () => ({ season: '2026', season_type: 'regular', week: 1 }) } : { ok: false }, onUpdate: e => { openingFailure = e; } });
    assert.equal(openingFailure.resultsReady, false, 'an empty opening-week results window is not usable score evidence');
    assert.equal(openingFailure.scheduleReady, false); assert.equal(openingFailure.currentReady, false); assert.equal(openingFailure.currentUpdatedAt, null);
    root.App.LeagueLiveTable.loadHistory = async () => ({ priorWeeks: [{ week: 1, rows }], updatedAt: 500 });
    let scheduleFailure;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: async url => url.endsWith('/matchups/2') ? { ok: false } : fetcher(url), now: () => clock, onUpdate: e => { scheduleFailure = e; } });
    assert.equal(scheduleFailure.status, 'partial'); assert.equal(scheduleFailure.currentReady, false);
    assert.equal(scheduleFailure.resultsReady, true); assert.equal(scheduleFailure.scheduleReady, false);
    assert.equal(scheduleFailure.currentUpdatedAt, 500); assert.equal(scheduleFailure.archiveError, '');
    assert(scheduleFailure.currentError.includes('Current matchups') && scheduleFailure.stories.some(s => s.kind === 'recap'), 'good results remain usable when upcoming schedules fail');
    let missingWeek;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: async url => url.includes('/state/') ? { ok: true, json: async () => ({ season: '2026', season_type: 'regular', week: 3 }) } : fetcher(url), onUpdate: e => { missingWeek = e; } });
    assert.equal(missingWeek.completedThrough, 1); assert.equal(missingWeek.resultsReady, false); assert.equal(missingWeek.currentReady, false);
    assert.equal(missingWeek.scheduleReady, true); assert.equal(missingWeek.status, 'partial');
    assert(missingWeek.currentError.includes('completed scores'), 'successful HTTP reads with a missing week cannot mark results ready');
    let invalidSchedule;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: async url => url.endsWith('/matchups/2') ? { ok: true, json: async () => [rows[0], rows[0]] } : fetcher(url), onUpdate: e => { invalidSchedule = e; } });
    assert.equal(invalidSchedule.scheduleReady, false, 'duplicated roster rows are not a verified schedule');
    assert.equal(invalidSchedule.currentReady, false);
    let calendarFailure;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: async () => ({ ok: false }), onUpdate: e => { calendarFailure = e; } });
    assert.equal(calendarFailure.status, 'error'); assert.equal(calendarFailure.currentReady, false);
    assert.equal(calendarFailure.resultsReady, false); assert.equal(calendarFailure.scheduleReady, false); assert.equal(calendarFailure.currentUpdatedAt, null);
    assert(calendarFailure.currentError.includes('calendar'));
    // A selection changed by an update listener must not relabel older stories as the new cache key.
    let selectedName = 'First derby', swapped = false;
    root.WrWireRivalries = { list: () => [{ owners: ['a1', 'a2'], name: selectedName }] };
    await api.load({ leagues: [leagues[0]], accountId: 'rivalry-cache-race', force: true, fetcher, onUpdate: e => { if (e.status === 'ready') { selectedName = 'Renamed derby'; swapped = true; } } });
    assert(swapped);
    let renamed;
    await api.load({ leagues: [leagues[0]], accountId: 'rivalry-cache-race', fetcher, onUpdate: e => { renamed = e; } });
    assert(renamed.stories.some(s => s.text.startsWith('Renamed derby:')), 'cache selection key describes stories actually built, even if rivalries change during publication');
    delete root.WrWireRivalries;
    root.App.LeagueLiveTable.loadHistory = originalHistory; root.WrWireStories.loadArchive = originalArchive;
    let authOwner = 'account:first';
    root.App.AccountStorage = { owner: () => authOwner };
    let authUpdates = 0;
    await api.load({ leagues: [leagues[0]], accountId: 'same-provider', force: true, fetcher, onUpdate: () => { authUpdates++; authOwner = 'account:second'; } });
    assert.equal(authUpdates, 1, 'an app-owner switch stops publication of in-flight private editions');
    await api.load({ leagues: [leagues[0]], accountId: 'same-provider', fetcher, onUpdate() {} });
    const beforeOwnerSwitch = calls.length;
    authOwner = 'account:third';
    await api.load({ leagues: [leagues[0]], accountId: 'same-provider', fetcher, onUpdate() {} });
    assert(calls.length > beforeOwnerSwitch + 1, 'an unchanged provider identity cannot reuse another app owner cache');
    delete root.App.AccountStorage;
    const ended = new AbortController(); ended.abort(); let updates = 0;
    await api.load({ leagues, signal: ended.signal, fetcher, onUpdate: () => updates++ }); assert.equal(updates, 0);
    assert.equal(api.period({ ...leagues[0], season: '2025' }, { season: '2026', week: 2 }).end, 14);
    assert.equal(api.period(leagues[0], { season: '2026', season_type: 'pre', week: 4 }).end, 0);
    const analystCalls = [];
    root.WrWireAnalyst = {
        sourceKey: (league, players) => `${league.scoring_settings?.pass_td || 0}:${players.sample?.position || 'unknown'}`,
        build: args => { analystCalls.push(args); const story = { id: 'opinion', text: 'A rules opinion', opinion: true }; return { stories: [story], weeklyOpinion: story, coverage: [] }; },
    };
    let opinionEdition;
    const opinionLeague = { ...leagues[0], scoring_settings: { pass_td: 6 } };
    await api.load({ leagues: [opinionLeague], accountId: 'analyst-cache', fetcher, onUpdate: entry => { opinionEdition = entry; } });
    assert.equal(opinionEdition.analysis.weeklyOpinion.id, 'opinion');
    assert(!opinionEdition.stories.some(story => story.opinion), 'analyst output is published outside news stories');
    assert(!api.headlines([opinionEdition]).some(story => story.opinion), 'an opinion cannot become a news headline');
    assert.equal(analystCalls.at(-1).rosterScope, 'current'); assert.equal(analystCalls.at(-1).throughWeek, 1);
    const warmAnalyst = calls.length;
    await api.load({ leagues: [opinionLeague], accountId: 'analyst-cache', fetcher, onUpdate() {} });
    assert.equal(calls.length - warmAnalyst, 1, 'unchanged analyst source data reuses the warm edition');
    const changedRules = calls.length;
    await api.load({ leagues: [{ ...opinionLeague, scoring_settings: { pass_td: 4 } }], accountId: 'analyst-cache', fetcher, onUpdate() {} });
    assert(calls.length - changedRules > 1, 'same-week scoring changes invalidate the opinion edition');
    const catalogReady = calls.length; root.S.players = { sample: { position: 'QB' } };
    await api.load({ leagues: [{ ...opinionLeague, scoring_settings: { pass_td: 4 } }], accountId: 'analyst-cache', fetcher, onUpdate() {} });
    assert(calls.length - catalogReady > 1, 'player-position readiness invalidates a previously incomplete roster opinion');
    await api.load({ leagues: [{ ...opinionLeague, season: '2025' }], accountId: 'analyst-archive', fetcher, onUpdate() {} });
    assert.equal(analystCalls.at(-1).rosterScope, 'archive'); assert.equal(analystCalls.at(-1).league.season, '2025');
    const movingLeague = { ...opinionLeague, scoring_settings: { pass_td: 6 } };
    root.WrWireAnalyst.build = args => ({ stories: [], weeklyOpinion: { text: `Passing touchdowns: ${args.league.scoring_settings.pass_td}` }, coverage: [] });
    let changedDuringLoad = false;
    await api.load({ leagues: [movingLeague], accountId: 'analyst-source-race', fetcher, onUpdate: entry => {
        if (!changedDuringLoad && entry.status === 'loading') { movingLeague.scoring_settings.pass_td = 4; changedDuringLoad = true; }
    } });
    movingLeague.scoring_settings.pass_td = 6;
    let restoredRules;
    await api.load({ leagues: [movingLeague], accountId: 'analyst-source-race', fetcher, onUpdate: entry => { restoredRules = entry; } });
    assert.equal(restoredRules.analysis.weeklyOpinion.text, 'Passing touchdowns: 6', 'a mid-load source change cannot cache the new opinion under the old rule fingerprint');
    delete root.WrWireAnalyst;
    vm.runInContext(fs.readFileSync('js/shared/league-wire-calendar.js', 'utf8'), root);
    root.WrWireNfl = { loadWeek: async () => ({ completionVerified: true, fixturesVerified: true }) };
    const earlyFetch = async url => url.includes('/state/') ? { ok: true, json: async () => ({ season: '2026', season_type: 'regular', week: 4, display_week: 3 }) } : fetcher(url);
    let early;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: earlyFetch, onUpdate: entry => { early = entry; } });
    assert.equal(early.completedThrough, 3); assert.equal(early.week, 4); assert.equal(early.provisional, true);
    assert(early.stories.some(s => s.kind === 'recap' && s.week === 3), 'finished games unlock latest recaps before display_week rolls');
    assert(early.stories.some(s => s.preview && s.week === 4), 'next-week previews use their own schedule');
    let earlyWithoutSchedule;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: async url => url.endsWith('/matchups/4') ? { ok: false } : earlyFetch(url), onUpdate: entry => { earlyWithoutSchedule = entry; } });
    assert(earlyWithoutSchedule.resultsReady); assert(!earlyWithoutSchedule.scheduleReady);
    assert(earlyWithoutSchedule.stories.some(s => s.kind === 'recap' && s.week === 3), 'new results do not wait for next-week scheduling');
    assert(!earlyWithoutSchedule.stories.some(s => s.preview), 'completed-week matchups never become next-week previews');
    let corrected;
    await api.load({ leagues: [leagues[0]], force: true, fetcher: async url => url.endsWith('/matchups/3') ? { ok: true, json: async () => [{ roster_id: 1, points: 79, matchup_id: 1 }, { roster_id: 2, points: 80, matchup_id: 1 }] } : earlyFetch(url), onUpdate: entry => { corrected = entry; } });
    assert.notEqual(corrected.stories.find(s => s.kind === 'recap' && s.week === 3).text, early.stories.find(s => s.kind === 'recap' && s.week === 3).text, 'a scoring correction rebuilds the current recap');
    delete root.WrWireCalendar; delete root.WrWireNfl;
    // Cold hub and per-league views must use the same name and eligibility evidence.
    delete root.S.players;
    const seenCatalogs = [];
    root.WrWireAnalyst = {
        sourceKey: (_, players) => players.p?.full_name || '',
        build: ({ players }) => { seenCatalogs.push(players.p?.full_name); return { stories: [] }; },
    };
    const coldLoad = name => api.load({ leagues: [leagues[0]], accountId: 'cold', fetcher,
        players: { p: { full_name: name } }, onUpdate() {} });
    await coldLoad('First name');
    assert.equal(seenCatalogs.at(-1), 'First name');
    await coldLoad('Corrected name');
    assert.equal(seenCatalogs.at(-1), 'Corrected name', 'a changed catalog invalidates the old analysis');
    assert.equal(root.S.players, undefined, 'the reader does not write to the active league');
    delete root.WrWireAnalyst;
    const ui = fs.readFileSync('js/components/league-wire-portfolio.js', 'utf8');
    assert(ui.includes('showModal()') && ui.includes('onCancel={event => { event.preventDefault(); onClose(); }}') && ui.includes('opener.current?.isConnected'));
    assert(fs.readFileSync('js/app.js', 'utf8').includes('onOpenAllWire={() => openPortfolio()}'));
    console.log('PASS all-league Wire: progressive current editions, fair league coverage, filters, account scope, cache reuse, freshness, source-specific failures, full Stories access and cancellation');
})().catch(error => { console.error(error); process.exitCode = 1; });
