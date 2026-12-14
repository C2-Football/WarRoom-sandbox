// One newsroom, with independent league evidence and progressive delivery.
(function (root) {
    'use strict';
    const recent = new Map();
    const keyFor = l => `${l.league_id || l.id}|${l.season}`;
    const sourceKey = (league, players = root.S?.players || {}) => JSON.stringify([keyFor(league), root.App.LeagueLiveScores.scoreScope?.(league),
        league.settings?.playoff_teams, league.status, root.WrWireAnalyst?.sourceKey?.(league, players)]);
    const unavailable = () => ({ status: 'error', docs: [], error: 'League documents could not load.' });
    // Retained reports can outlive their input. Revoke the old projection
    // and rule coverage synchronously, including while the new read is pending.
    function retained(entry, refreshing = false) {
        if (!entry || !refreshing && !entry.stale && !entry.refreshing && entry.documentRevision === root.WrWireBylaws?.revision?.(entry.league)) return entry;
        const reason = entry.currentError || 'Waiting for current results and rules.';
        const stories = entry.stories.filter(s => !s.bylawReport && !s.cutline && s.category !== 'Playoff race').map(s => s.resultOnly || s)
            .map(s => s.related ? { ...s, related: s.related.filter(r => r.label !== 'Playoff race' && !r.label?.startsWith('League rules · ')) } : s);
        const race = entry.race && { ...entry.race, supported: false, forecastHold: reason, reason, calendar: null, notes: [], seedReport: null, seedingRule: null,
            rows: (entry.race.rows || []).map(row => ({ ...row, status: 'Record range', needed: '' })) };
        return { ...entry, stories, seedReport: null, race };
    }
    function period(league, nfl) {
        if (root.WrWireCalendar) return root.WrWireCalendar.period(league, nfl);
        const range = root.WrWireStories.bounds(league);
        const historical = Number(league.season) < Number(nfl.season);
        const postseason = String(league.season) === String(nfl.season) && nfl.season_type === 'post';
        const week = historical || postseason ? range.end + 1 : nfl.season_type === 'regular' ? Math.max(1, Math.min(18, Number(nfl.display_week || nfl.week) || 1)) : 1;
        return { start: range.start, end: Math.min(range.end, week - 1), week, live: !historical && !postseason && Number(league.season) === Number(nfl.season) };
    }
    async function load({ leagues, players, accountId = '', signal, force = false, onUpdate, fetcher = root.fetch, now = Date.now }) {
        const catalog = () => players || root.S?.players || {};
        const ownerScope = root.App?.AccountStorage?.owner?.() || '';
        const stillCurrent = () => (root.App?.AccountStorage?.owner?.() || '') === ownerScope;
        const eligible = [...new Map(leagues.filter(l => root.App.LeagueLiveScores.supported(l)).map(l => [keyFor(l), l])).values()];
        const json = async url => { if (signal?.aborted) throw Error('aborted'); const r = await fetcher(url, { signal, cache: 'no-store' }); if (!r.ok) throw Error('Scores unavailable'); return r.json(); };
        let nfl, calendar;
        try {
            calendar = root.WrWireCalendar ? await root.WrWireCalendar.load({ signal, force, fetcher, now }) : null;
            nfl = calendar?.nfl || await json('https://api.sleeper.app/v1/state/nfl');
            if (!nfl?.season) throw Error('No season');
        }
        catch (_) { if (!signal?.aborted && stillCurrent()) eligible.forEach(league => onUpdate({ league, documentRevision: root.WrWireBylaws?.revision?.(league), status: 'error', error: 'The league calendar could not load.', currentError: 'The league calendar could not load.', archiveError: '', currentReady: false, resultsReady: false, scheduleReady: false, currentUpdatedAt: null, stories: [] })); return; }
        let cursor = 0;
        const archiveJobs = [];
        async function worker() {
            while (cursor < eligible.length && !signal?.aborted && stillCurrent()) {
                const league = eligible[cursor++], span = period(league, calendar || nfl);
                const analystSourceKey = root.WrWireAnalyst?.sourceKey?.(league, catalog()) || '';
                const source = sourceKey(league, catalog());
                const cacheKey = JSON.stringify([ownerScope, accountId, source, span, nfl.season, nfl.season_type]);
                const documentRevision = root.WrWireBylaws?.revision?.(league);
                const cached = recent.get(cacheKey);
                const rules = Promise.resolve().then(() => root.WrWireBylaws?.loadState?.(league, signal) ?? unavailable()).catch(unavailable);
                if (!force && cached && cached.documentRevision === documentRevision && cached.selectionKey === JSON.stringify(root.WrWireRivalries?.list(league, cached.value.rivalryHistory) || []) && now() - cached.at < 60000) {
                    const state = await rules;
                    if (signal?.aborted || !stillCurrent()) return;
                    if (state.status === 'ready' && state.revision === documentRevision && state.revision === root.WrWireBylaws?.revision?.(league)
                        && source === sourceKey(league, catalog()) && JSON.stringify(state.docs) === JSON.stringify(cached.value.documentState.docs)) {
                        onUpdate(cached.value); continue;
                    }
                }
                const nameFor = rid => root.WrWireStories.oldName(league, rid);
                const headToHead = !root.App?.Chopped?.isChopped?.(league) && league.type !== 'chopped' && league.leagueSkin?.type !== 'chopped';
                const scheduleExpected = span.live && span.week <= root.WrWireStories.bounds(league).end;
                const scoresExpected = span.end >= span.start;
                let weeks = [], past = { seasons: [], complete: false }, board = null;
                let transactions = [], transactionError = '';
                let documentState = { status: 'loading', docs: [] };
                let scoresLoaded = false, scheduleLoaded = !scheduleExpected, scoresError = '', scheduleError = '', archiveError = '';
                let scoresUpdatedAt = null, scheduleUpdatedAt = null, publishedSelectionKey = '', publishedAnalystKey = '';
                const publish = status => {
                    if (signal?.aborted || !stillCurrent()) return null;
                    const rivalries = root.WrWireRivalries?.list(league, past.seasons) || [];
                    publishedSelectionKey = JSON.stringify(rivalries);
                    if (documentRevision !== root.WrWireBylaws?.revision?.(league)) documentState = unavailable();
                    const ruleHold = root.WrWireBylaws?.forecastHold?.(league, documentState) ?? 'League rules could not be verified.';
                    const publication = root.WrWireCalendar?.publication?.(league, calendar, span, {
                        ruleHold, scoresReady: scoresLoaded && source === sourceKey(league, catalog()), scheduleReady: scheduleLoaded,
                    });
                    const forecastHold = publication?.forecastHold ?? 'The league calendar is unverified.';
                    const edition = root.WrWireStories.build({ rivalries, documents: documentState.docs, forecastHold, ruleRevision: documentState.revision,
                        league, weeks, start: span.start, end: span.end, priorSeasons: past.seasons, archiveComplete: past.complete, board, nameFor, headToHead,
                        playerName: pid => catalog()[pid]?.full_name || 'A starting player' });
                    const clauses = root.WrWireBylaws?.clausesOf(documentState.docs) || [];
                    const moves = root.WrWireStories.moves({ league, nameFor, transactions, now: now(),
                        playerName: pid => catalog()[pid]?.full_name })
                        .filter(s => s.kind === 'story').map(s => root.WrWireBylaws?.annotate(s, clauses) || s);
                    const stories = edition.stories.filter(s => s.documentary || s.week === span.end).concat(edition.previews, moves);
                    const scoresReady = scoresLoaded && edition.completedThrough >= span.end;
                    const currentReady = scoresReady && scheduleLoaded;
                    const scoreIssue = scoresError || (scoresLoaded && !scoresReady ? 'Some completed scores could not load.' : '');
                    const currentError = scoreIssue && scheduleError ? 'Current matchups and completed scores could not load.' : scoreIssue || scheduleError;
                    const error = [currentError, documentState.error, transactionError, archiveError].filter(Boolean).join(' ');
                    // Archive progress cannot make current evidence look freshly checked.
                    // When both sources are present, show the older successful snapshot.
                    const currentTimes = [scoresExpected && scoresReady ? scoresUpdatedAt : null, scheduleLoaded ? scheduleUpdatedAt : null].filter(t => t != null);
                    const currentUpdatedAt = currentTimes.length ? Math.min(...currentTimes) : null;
                    publishedAnalystKey = root.WrWireAnalyst?.sourceKey?.(league, catalog()) || '';
                    const analysis = root.WrWireAnalyst?.build({ league, weeks, edition, throughWeek: span.end, players: catalog(), nameFor, priorSeasons: past.seasons, rosterScope: span.live ? 'current' : 'archive' }) || { stories: [], weeklyOpinion: null, coverage: [] };
                    const value = { analysis, documentState, seedReport: edition.seedReport, recordBook: root.WrWireRecords?.build({ edition, league, priorSeasons: past.seasons, complete: past.complete && scoresReady }) || null, features: edition.features || [], weeklyFeature: edition.weeklyFeature || null, draftContext: { weeks, priorSeasons: past.seasons, throughWeek: span.end }, rivalryProfiles: edition.rivals || [], race: root.WrWirePlayoffs?.race({ league, edition: { ...edition, expectedThrough: span.end, calendar: publication?.calendar } }) || null, league, historical: Number(league.season) < Number(nfl.season), status: status === 'ready' && (error || !currentReady) ? 'partial' : status, error, currentError, archiveError, currentUpdatedAt, resultsReady: scoresExpected && scoresReady, scheduleReady: scheduleExpected && scheduleLoaded, stories, week: span.week, completedThrough: edition.completedThrough, priorSeasons: past.seasons.length, rivalryHistory: past.seasons.map(s => ({ league: s.league })), reusedSeasons: past.fromMemory ? past.seasons.length : past.savedCount || 0, currentReady, at: now() };
                    value.documentRevision = documentRevision;
                    value.transactionError = transactionError;
                    value.live = !!span.live && !span.provisional && headToHead;
                    value.movement = edition.movement;
                    value.chronicle = edition.chronicle;
                    value.table = edition.table;
                    value.previousTable = edition.previousTable;
                    value.provisional = !!span.provisional && scoresReady && scoresExpected;
                    onUpdate(value); return value;
                };
                publish('loading');
                // Current news is usable while the older archive is still loading.
                await Promise.allSettled([
                    (async () => {
                        // Follow the provider's transaction week even after a
                        // completed slate has advanced the matchup previews.
                        const leg = Number(nfl.display_week || nfl.week);
                        if (!span.live || nfl.season_type !== 'regular' || !Number.isInteger(leg) || leg < 1 || leg > 18) return;
                        try {
                            const batches = await Promise.all([leg, leg - 1].filter(Boolean).map(week =>
                                json(`https://api.sleeper.app/v1/league/${encodeURIComponent(league.league_id || league.id)}/transactions/${week}`)));
                            if (!batches.every(Array.isArray)) throw Error('Incomplete transaction window');
                            transactions = batches.flat();
                        } catch (_) { transactionError = 'Recent transactions could not load.'; }
                        publish('loading');
                    })(),
                    (async () => {
                        documentState = await rules;
                        publish('loading');
                    })(),
                    (async () => {
                        try { const r = await root.App.LeagueLiveTable.loadHistory({ league, week: span.end + 1, signal, force, fetcher, now }); if (!Array.isArray(r?.priorWeeks)) throw Error('Invalid completed scores'); weeks = r.priorWeeks; scoresLoaded = true; scoresUpdatedAt = Number.isFinite(r.updatedAt) ? r.updatedAt : now(); }
                        catch (_) { scoresError = 'Some completed scores could not load.'; }
                        publish('loading');
                    })(),
                    (async () => {
                        if (!scheduleExpected) return;
                        try {
                            const rows = await json(`https://api.sleeper.app/v1/league/${encodeURIComponent(league.league_id || league.id)}/matchups/${span.week}`);
                            if (!root.WrWireStories.inspect(rows, league, headToHead, false)) throw Error('Incomplete matchups');
                            board = { week: span.week, rows }; scheduleLoaded = true; scheduleUpdatedAt = now();
                        }
                        catch (_) { scheduleError = 'Current matchups could not load.'; }
                        publish('loading');
                    })(),
                ]);
                archiveJobs.push(async () => {
                    try { past = await root.WrWireStories.loadArchive({ league, signal, fetcher, now, retry: force, onProgress: p => { past = p; publish('loading'); } }); }
                    catch (_) { archiveError = 'Earlier history is incomplete.'; }
                    if (!past.complete && !archiveError) archiveError = past.reason || 'Earlier history is incomplete.';
                    const value = publish('ready');
                    // Rules or player eligibility can change while history is
                    // loading. Never store new analysis under the old inputs.
                    if (value?.status === 'ready' && documentState.status === 'ready' && documentRevision === root.WrWireBylaws?.revision?.(league) && publishedAnalystKey === analystSourceKey && source === sourceKey(league, catalog())) { recent.set(cacheKey, { at: now(), value, documentRevision, selectionKey: publishedSelectionKey }); while (recent.size > 40) recent.delete(recent.keys().next().value); }
                });
            }
        }
        await Promise.all(Array.from({ length: Math.min(2, eligible.length) }, worker));
        let archiveCursor = 0;
        async function archiveWorker() { while (archiveCursor < archiveJobs.length && !signal?.aborted && stillCurrent()) await archiveJobs[archiveCursor++](); }
        await Promise.all(Array.from({ length: Math.min(2, archiveJobs.length) }, archiveWorker));
    }
    function headlines(entries, topic = 'all', leagueId = 'all', search = '') {
        const front = topic === 'all' && !search.trim();
        const queues = entries.filter(e => leagueId === 'all' || String(e.league.league_id || e.league.id) === leagueId).map(entry => {
            const stories = entry.stories.filter(s => {
                if (s.opinion) return false;
                if (topic === 'history') return s.documentary || entry.historical;
                if (entry.historical || s.documentary) return false;
                if (topic === 'matchups') return s.preview === true;
                if (topic === 'recaps') return s.kind === 'recap';
                if (topic === 'rivalries') return s.category === 'Rivalry watch' || s.category === 'Rematch';
                return topic === 'all' || topic === 'stories' || s.kind === 'record';
            }).map(s => ({ ...s, league: entry.league, ...(entry.historical && !s.documentary ? {
                documentary: true, eventSeason: Number(entry.league.season), label: `FROM THE ARCHIVE · ${entry.league.season} · ${s.label}`,
            } : {}) })).filter(s => !search.trim() || root.WrWireReading.matches(s, search));
            return front ? root.WrWireStories.frontPage(stories) : stories;
        });
        if (!front) return root.WrWireStories.rank(queues.flat(), { chronological: topic === 'history' });
        // Give each league a turn. Rank each round by the same evidence
        // used for a single edition, independent of account or load order.
        const out = [];
        for (let i = 0; queues.some(q => q.length > i); i++) out.push(...root.WrWireStories.rank(queues.map(q => q[i]).filter(Boolean)));
        return out;
    }
    function lookback(entries, leagueId = 'all') {
        const scoped = entries.filter(e => leagueId === 'all' || String(e.league.league_id || e.league.id) === leagueId);
        const stories = scoped.flatMap(e => e.stories.filter(s => s.documentary).map(s => ({ ...s, league: e.league })));
        const key = scoped.map(e => `${keyFor(e.league)}:${e.week}`).sort().join(',');
        return root.WrWireStories.weeklyLookback(stories, key);
    }
    // A shared rule can produce the same column in several leagues. Keep
    // one copy and every league's source. Never merge club-specific opinion.
    function opinions(entries) {
        const columns = new Map();
        return entries.map(entry => {
            if (!entry.analysis?.stories?.length) return entry;
            const stories = [];
            for (const item of entry.analysis.stories) {
                if (item.rosterIds?.length || item.participants?.length || !['scoring', 'format'].includes(item.desk)) {
                    stories.push(item); continue;
                }
                const key = JSON.stringify([entry.league.season, item.week, item.featureType, item.desk, item.text, item.body, item.related]);
                const original = columns.get(key);
                if (!original) {
                    const story = { ...item };
                    columns.set(key, { story, names: [entry.league.name] });
                    stories.push(story); continue;
                }
                const { story, names } = original;
                const sources = (item, name) => (item.sources || []).map(s => ({ ...s, label: [name, s.label].filter(Boolean).join(' · ') }));
                story.sources = [...(names.length === 1 ? sources(story, names[0]) : story.sources), ...sources(item, entry.league.name)];
                names.push(entry.league.name);
                story.sharedLeagues = names.join(' · ');
            }
            return { ...entry, analysis: { ...entry.analysis, stories } };
        });
    }
    function playoffPhase(league, week) {
        const settings = league.settings || {};
        const start = Number(settings.start_week) || 1;
        const playoffs = Number(settings.playoff_week_start);
        const season = Number(root.S?.nflState?.season) || new Date().getFullYear();
        if (Number(league.season) !== season || !root.App.LeagueLiveScores.supported(league)
            || root.App.Chopped?.isChopped?.(league) || league.type === 'chopped' || league.leagueSkin?.type === 'chopped'
            || !(playoffs > start && playoffs <= 18 && Number(settings.playoff_teams) > 0)) return '';
        const decisions = Number(league.wins || 0) + Number(league.losses || 0) + Number(league.ties || 0);
        const weeksPlayed = Math.floor(decisions / (Number(settings.league_average_match) === 1 ? 2 : 1));
        const current = week || Math.max(root.App.LeagueLiveScores.currentWeek(league), start + weeksPlayed);
        if (current < start + Math.ceil((playoffs - start) / 2)) return '';
        if (current >= playoffs || league.status === 'complete') return 'Postseason';
        return playoffs - current <= 3 ? 'Playoff push' : 'Playoff hunt';
    }
    root.WrWirePortfolio = { load, period, headlines, opinions, lookback, playoffPhase, retained, sourceKey };
})(typeof window !== 'undefined' ? window : globalThis);
