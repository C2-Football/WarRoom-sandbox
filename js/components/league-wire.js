// ══════════════════════════════════════════════════════════════════
// js/components/league-wire.js — window.WrLeagueWire
//
// The always-on ticker pinned to the bottom of Dynasty HQ. Carries the
// league-wide context into a full newspaper edition when opened:
//
//   real NFL scores (preseason / regular / postseason aware)
//   NFL-wide statistical leaders
//   this league's fantasy scores and ties
//   the biggest FAAB claim, risers & fallers, move count
//
// Self-sufficient by design: it owns every fetch it needs rather than
// receiving computed state, because it renders on EVERY league tab — not
// just the one that happens to compute standings. That costs one extra
// matchups request per league (a few KB, uncached upstream); the weekly
// stat fetches are sessionStorage-cached so they are free on repeat.
//
// Desktop keeps the ticker. Phones get an inline edition launcher; the
// newspaper opens in a native modal with its own scrolling and focus scope.
//
// Honesty rules carried over from the League Central original:
//   - a game that hasn't kicked shows kickoff time, never a fabricated 0-0
//   - preseason is always tagged PRE (a preseason final looks identical to
//     a real one otherwise)
//   - team D/ST units and Sleeper's TEAM_* aggregate rows are excluded from
//     "NFL leader", which is an individual award
//   - a trend off a near-zero baseline reports the absolute per-game move,
//     not a "+2100%" that is arithmetic rather than signal
//   - every item is dropped when its source data is missing, never
//     rendered as a placeholder
//
// Exposes: window.WrLeagueWire
// ══════════════════════════════════════════════════════════════════
function WrLeagueWire({ sidebarWidth = 0, currentLeague, standings, transactions, playersData, getOwnerName, getPlayerName, onOpenAllWire, onRequestOpen, onRequestClose, forceOpen = false }) {

    const vp = window.WR?.useViewport?.() || {};
    const isPhone = !!vp.isPhone;
    const [expanded, setExpanded] = React.useState(false);
    const [readingSeason, setReadingSeason] = React.useState('current');
    const [teamFilter, setTeamFilter] = React.useState('all');
    const [past, setPast] = React.useState({ key: '', status: 'idle', seasons: [], complete: false });
    const dialogRef = React.useRef(null);

    const accountScope = window.App?.AccountStorage?.owner?.() || window.S?.myUserId || '';
    const leagueId = currentLeague?.league_id || currentLeague?.id || '';
    const season = currentLeague?.season || '';
    const sameId = (a, b) => String(a) === String(b);

    const _getPlayerName = getPlayerName || (pid => playersData?.[pid]?.full_name || ('Player ' + pid));
    const _getOwnerName = getOwnerName || (rid => {
        const r = currentLeague?.rosters?.find(x => sameId(x.roster_id, rid));
        const u = currentLeague?.users?.find(x => x.user_id === r?.owner_id);
        return u?.display_name || u?.username || 'Unknown';
    });

    // ── This league's scoreboard ──
    const board = window.App.LeagueLiveScores.useScores({ league: currentLeague, enabled: !isPhone || expanded });

    const weekHasScores = board.rows.filter(r => Number(r.points) > 0).length >= 2;
    const statWeek = board.week ? Math.max(1, weekHasScores ? board.week : board.week - 1) : null;

    // The reporting week can finish before Sleeper advances its calendar.
    // Keep this local to The Wire: scoreboards and lineups retain their own week.
    const startWeek = Math.max(1, Number(currentLeague?.settings?.start_week) || 1);
    const lastRegular = Math.min(18, (Number(currentLeague?.settings?.playoff_week_start) || 19) - 1);
    const scoreScope = window.App.LeagueLiveScores.scoreScope?.(currentLeague) || '';
    const editionScope = `${accountScope}|${leagueId}|${season}|${startWeek}|${lastRegular}|${scoreScope}`;
    const [calendar, setCalendar] = React.useState({ scope: '', value: null });
    const currentCalendar = calendar.scope === editionScope && !calendar.stale ? calendar.value : null;
    const nflState = currentCalendar?.nfl || window.S?.nflState;
    const seasonFinished = Number(season) < Number(nflState?.season) || (String(season) === String(nflState?.season) && nflState?.season_type === 'post');
    const period = currentCalendar && window.WrWireCalendar?.period?.(currentLeague, currentCalendar);
    const postedWeek = currentLeague?.settings?.last_scored_leg;
    const fallbackEnd = seasonFinished ? lastRegular : Math.min(Math.max(0, Number(board.week || 1) - 1),
        Number.isInteger(postedWeek) ? postedWeek : lastRegular);
    const historyTarget = period ? period.end : Math.min(lastRegular, Math.max(startWeek - 1, fallbackEnd));
    const historyKey = `${accountScope ? accountScope + '|' : ''}${leagueId}|${season}|${startWeek}|${historyTarget}`;
    const [archive, setArchive] = React.useState({ key: '', status: 'loading', weeks: [] });
    const [editionWeek, setEditionWeek] = React.useState('latest');
    const [historyRevision, setHistoryRevision] = React.useState(0);
    const [archiveRevision, setArchiveRevision] = React.useState(0);
    const recheckArchiveRef = React.useRef(false);
    React.useEffect(() => {
        if ((isPhone && !expanded) || !window.App.LeagueLiveScores.supported(currentLeague) || !window.WrWireCalendar?.load) return undefined;
        let alive = true, pending = false, controller;
        const refresh = async (force = false) => {
            if (!alive || pending || window.document?.hidden) return;
            pending = true;
            controller = new window.AbortController();
            try {
                const value = await window.WrWireCalendar.load({ signal: controller.signal, force });
                if (alive && !controller.signal.aborted) setCalendar({ scope: editionScope, value, revision: historyRevision });
            } catch (_) {
                if (alive) setCalendar(old => ({ ...old, stale: true }));
            }
            finally { pending = false; }
        };
        refresh(historyRevision > 0);
        const onVisible = () => { if (!window.document?.hidden) refresh(); };
        const timer = setInterval(onVisible, 60000);
        window.document?.addEventListener('visibilitychange', onVisible);
        return () => { alive = false; controller?.abort(); clearInterval(timer); window.document?.removeEventListener('visibilitychange', onVisible); };
    }, [editionScope, historyRevision, isPhone, expanded]);
    React.useEffect(() => {
        if ((isPhone && !expanded) || !window.App.LeagueLiveScores.supported(currentLeague) || !window.App.LeagueLiveTable?.loadHistory) return undefined;
        let alive = true, pending = false, controller, timeout;
        const sameEdition = old => old.scope ? old.scope === editionScope : old.key === historyKey;
        const refresh = async (force = false) => {
            if (!alive || pending || window.document?.hidden) return;
            pending = true;
            controller = new window.AbortController();
            timeout = setTimeout(() => controller.abort(), 20000);
            setArchive(old => sameEdition(old) && ['ready', 'stale', 'refreshing'].includes(old.status) ? { ...old, status: 'refreshing' } : { key: historyKey, scope: editionScope, status: 'loading', weeks: [] });
            try {
                const result = await window.App.LeagueLiveTable.loadHistory({ league: currentLeague, week: historyTarget + 1, signal: controller.signal, force });
                if (alive && !controller.signal.aborted) setArchive({ key: historyKey, scope: editionScope, revision: historyRevision, throughWeek: historyTarget, status: 'ready', weeks: result.priorWeeks, checkedAt: result.updatedAt || null });
            } catch (_) {
                if (alive) setArchive(old => sameEdition(old) && ['ready', 'stale', 'refreshing'].includes(old.status) ? { ...old, status: 'stale' } : { key: historyKey, scope: editionScope, status: 'error', weeks: [] });
            } finally { clearTimeout(timeout); pending = false; }
        };
        refresh(historyRevision > 0);
        const onVisible = () => { if (!window.document?.hidden) refresh(true); };
        const timer = setInterval(onVisible, 60000);
        window.document?.addEventListener('visibilitychange', onVisible);
        return () => { alive = false; controller?.abort(); clearTimeout(timeout); clearInterval(timer); window.document?.removeEventListener('visibilitychange', onVisible); };
    }, [historyKey, editionScope, historyRevision, isPhone, expanded]);
    const archiveReady = (archive.scope ? archive.scope === editionScope : archive.key === historyKey) && ['ready', 'refreshing', 'stale'].includes(archive.status);
    // A new reporting period does not erase the last readable edition in flight.
    const historyEnd = archiveReady && archive.key !== historyKey ? Math.min(historyTarget, archive.throughWeek ?? Math.max(0, ...archive.weeks.map(w => Number(w.week) || 0))) : historyTarget;
    const previewWeek = period?.week || board.week;
    const upcomingBoard = window.App.LeagueLiveScores.useScores({ league: currentLeague, week: Math.min(18, previewWeek), enabled: (!isPhone || expanded) && previewWeek !== board.week && previewWeek <= lastRegular });
    const previewBoard = previewWeek === board.week ? board : upcomingBoard.week === previewWeek && !upcomingBoard.error ? upcomingBoard : null;
    const nameForStory = rid => {
        const t = (standings || []).find(x => sameId(x.rosterId, rid));
        return String(t?.teamName ?? '').trim() || String(t?.displayName ?? '').trim() ||
            String(_getOwnerName(rid) ?? '').trim() || `Team ${rid}`;
    };
    const pastKey = `${accountScope ? accountScope + '|' : ''}${leagueId}|${season}`;
    React.useEffect(() => {
        if (!expanded || !window.App.LeagueLiveScores.supported(currentLeague)) return undefined;
        let alive = true;
        const controller = new window.AbortController();
        const timeout = setTimeout(() => controller.abort(), 90000);
        setPast(old => ({ key: pastKey, status: 'loading', seasons: old.key === pastKey ? old.seasons : [], complete: false }));
        const recheck = recheckArchiveRef.current; recheckArchiveRef.current = false;
        window.WrWireStories.loadArchive({ league: currentLeague, signal: controller.signal, force: recheck, retry: archiveRevision > 0,
            onProgress: result => { if (alive) setPast({ key: pastKey, status: 'loading', ...result }); } })
            .then(result => { if (alive) setPast({ key: pastKey, status: result.complete ? 'ready' : 'partial', ...result }); })
            .catch(() => { if (alive) setPast(old => ({ ...old, key: pastKey, status: 'partial', complete: false, reason: 'History timed out.' })); })
            .finally(() => clearTimeout(timeout));
        return () => { alive = false; controller.abort(); clearTimeout(timeout); };
    }, [pastKey, expanded, archiveRevision]);
    const pastSeasons = past.key === pastKey ? past.seasons : [];
    const historicalEdition = readingSeason === 'current' ? null : pastSeasons.find(s => String(s.league.season) === readingSeason);
    const editionLeague = historicalEdition?.league || currentLeague;
    const ruleSources = window.useWrWireDocuments?.(editionLeague, accountScope, !isPhone || expanded, historyRevision + '|' + (currentCalendar?.checkedAt || ''));
    const editionName = rid => historicalEdition ? window.WrWireStories.oldName(editionLeague, rid) : nameForStory(rid);
    const editionStart = historicalEdition ? window.WrWireStories.bounds(editionLeague).start : startWeek;
    const editionEnd = historicalEdition ? window.WrWireStories.bounds(editionLeague).end : historyEnd;
    const selectedWeek = editionWeek === 'latest' ? editionEnd : Number(editionWeek);
    const storyThrough = editionWeek === 'all' || editionWeek === 'latest' ? editionEnd : Math.max(editionStart - 1, Math.min(editionEnd, selectedWeek));
    const headToHead = !window.App?.Chopped?.isChopped?.(editionLeague) && editionLeague?.type !== 'chopped' && editionLeague?.leagueSkin?.type !== 'chopped';
    const ruleHold = window.WrWireBylaws?.forecastHold?.(editionLeague, ruleSources) ?? 'League rules could not be verified.';
    const publication = window.WrWireCalendar?.publication?.(editionLeague, calendar.revision === historyRevision ? currentCalendar : null, period, {
        ruleHold, latest: editionWeek === 'latest', historical: !!historicalEdition,
        scoresReady: historicalEdition ? past.status === 'ready' : archiveReady && archive.key === historyKey && archive.status === 'ready' && archive.revision === historyRevision,
        scheduleReady: !!historicalEdition || !period?.live || period.week > lastRegular ||
            !previewBoard?.error && !!window.WrWireStories.inspect(previewBoard?.rows, editionLeague, headToHead, false),
    });
    const forecastHold = publication?.forecastHold ?? 'The league calendar is unverified.';
    const [rivalryRevision, setRivalryRevision] = React.useState(0);
    React.useEffect(() => {
        const refresh = () => setRivalryRevision(n => n + 1);
        window.addEventListener('wr:wire-rivalries-changed', refresh);
        window.addEventListener('storage', refresh);
        return () => { window.removeEventListener('wr:wire-rivalries-changed', refresh); window.removeEventListener('storage', refresh); };
    }, []);
    const edition = React.useMemo(() => window.WrWireStories.build({
        weeks: historicalEdition?.weeks || (archiveReady ? archive.weeks : []), start: editionStart, end: storyThrough,
        rivalries: window.WrWireRivalries?.list(editionLeague, pastSeasons) || [],
        documents: ruleSources?.status === 'ready' ? ruleSources.docs : [], forecastHold, ruleRevision: ruleSources?.revision,
        latest: editionWeek === 'latest', nameFor: editionName, playerName: _getPlayerName, headToHead, league: editionLeague,
        priorSeasons: pastSeasons.filter(s => Number(s.league.season) < Number(editionLeague.season)),
        archiveComplete: past.key === pastKey && past.complete,
        board: historicalEdition || !archiveReady || editionWeek !== 'latest' ? null : previewBoard,
    }), [archive, archiveReady, historicalEdition, editionStart, storyThrough, editionWeek, standings, currentLeague, playersData, headToHead, past, previewBoard, rivalryRevision, accountScope, ruleSources?.docs, ruleSources?.revision, forecastHold]);
    const latest = expanded && editionWeek==='latest' && !historicalEdition && archiveReady &&
        archive.status==='ready' && archive.key===historyKey && archive.revision===historyRevision &&
        period?.live && !period.provisional && !seasonFinished && headToHead && edition.completedThrough===storyThrough;
    const additions=window.WrWireUpdates?.useUpdates(latest ?
        [{league:currentLeague,weeks:archive.weeks,throughWeek:storyThrough,live:true}] : [],
        accountScope, playersData || window.S?.players, historyRevision);
    const headlines=window.WrWireUpdates?.attach(edition.stories,additions?.[leagueId]) || edition.stories;
    const editionStories = headlines.filter(it => it.documentary || editionWeek === 'all' || it.week === selectedWeek)
        .concat(editionWeek === 'latest' ? edition.previews : []);

    const analystInput = window.WrWireAnalyst?.sourceKey?.(editionLeague, playersData || window.S?.players || {});
    const analysis = React.useMemo(() => window.WrWireAnalyst?.build({ league: editionLeague, edition,
        weeks: historicalEdition?.weeks || (archiveReady ? archive.weeks : []), throughWeek: storyThrough,
        players: playersData || window.S?.players || {}, nameFor: editionName,
        priorSeasons: pastSeasons.filter(s => Number(s.league.season) < Number(editionLeague.season)),
        rosterScope: !historicalEdition && editionWeek === 'latest' && String(editionLeague.season) === String(nflState?.season) ? 'current' : 'archive',
    }) || { stories: [], weeklyOpinion: null, coverage: [] }, [edition, analystInput, historicalEdition, archive, archiveReady, storyThrough, editionWeek, nflState?.season, accountScope]);

    // ── Top fantasy scorer per position (rostered players only) ──
    const [leaders, setLeaders] = React.useState([]);
    React.useEffect(() => {
        if ((isPhone && !expanded) || !statWeek || !currentLeague) return undefined;
        const SOS = window.App?.SOS;
        if (!SOS?.getWeekStats || typeof window.calcFantasyPts !== 'function') return undefined;
        let alive = true;
        setLeaders([]);
        Promise.resolve(SOS.getWeekStats(season, statWeek)).then(ws => {
            if (!alive) return;
            const calculate = window.calcFantasyPts;
            const score = window.App.LeagueLiveScores.rosterScorer(currentLeague, (raw, rules, position) => calculate.observed
                ? calculate.observed(raw, rules, position, { period: 'week', season, week: statWeek, nativeOnly: window.App?.LeagueStats?.nativeOnly?.(currentLeague) }).points
                : calculate(raw, rules, position, 'week'));
            const seen = new Set();
            const rows = [];
            (currentLeague.rosters || []).forEach(r => {
                (r.players || []).forEach(pid => {
                    if (seen.has(pid)) return;
                    seen.add(pid);
                    const raw = (ws || {})[pid];
                    if (!raw) return;
                    const p = playersData?.[pid] || {};
                    const pts = score(raw, p.position, pid);
                    if (!Number.isFinite(pts)) return;
                    rows.push({
                        pid, pts, name: _getPlayerName(pid),
                        pos: window.App?.normPos?.(p.position) || p.position || '??',
                    });
                });
            });
            rows.sort((a, b) => b.pts - a.pts);
            setLeaders(rows);
        }).catch(() => { /* skip */ });
        return () => { alive = false; };
    }, [leagueId, statWeek, season, isPhone, expanded, currentLeague, playersData]);

    // ── Live NFL scoreboard (phase-aware) ──
    const [nflScores, setNflScores] = React.useState([]);
    const [nflDesk, setNflDesk] = React.useState({ phase: null, current: { status: 'loading', games: [] }, previous: { status: 'loading', games: [] } });
    const [nflRevision, setNflRevision] = React.useState(0);
    React.useEffect(() => {
        if (isPhone && !expanded) return undefined;
        const NC = window.App?.NflContext;
        if (!NC || !window.WrWireNfl?.loadWeek) return undefined;
        const controller = new window.AbortController();
        let alive = true, id = null, warmup = null, tries = 0, busy = false;
        const tick = async () => {
            if (busy) return;
            busy = true;
            const ph = NC.currentPhase();
            const previous = NC.previousPhase(ph);
            const key = `${ph.season}|${ph.seasontype}|${ph.week}`;
            setNflDesk(old => old.key === key ? old : { key, phase: ph, previousPhase: previous, current: { status: 'loading', games: [] }, previous: { status: 'loading', games: [] } });
            const results = await Promise.allSettled([
                window.WrWireNfl.loadWeek({ phase: ph, signal: controller.signal, force: nflRevision > 0 }),
                expanded && previous ? window.WrWireNfl.loadWeek({ phase: previous, signal: controller.signal, force: nflRevision > 0 }) : Promise.resolve({ status: 'ready', games: [] }),
            ]);
            if (alive) {
                const [current, prior] = results;
                if (current.status === 'fulfilled') setNflScores(current.value.games.map(g => ({ ...g, isPre: !!ph.isPre, phaseWeek: ph.week })));
                else setNflScores([]);
                setNflDesk(old => ({ key, phase: ph, previousPhase: previous,
                    current: current.status === 'fulfilled' ? current.value : { ...(old.key === key ? old.current : {}), status: 'error', games: old.key === key ? old.current.games : [] },
                    previous: !expanded ? { status: 'loading', games: [] } : prior.status === 'fulfilled' ? prior.value : { ...(old.key === key ? old.previous : {}), status: 'error', games: old.key === key ? old.previous.games : [] },
                }));
            }
            busy = false;
        };
        const start = () => {
            if (!window.S?.nflState && ++tries < 15) { warmup = setTimeout(start, 1000); return; }
            tick();
            id = setInterval(tick, 60000);
        };
        start();
        return () => { alive = false; controller.abort(); if (id) clearInterval(id); if (warmup) clearTimeout(warmup); };
    }, [isPhone, expanded, nflRevision]);

    // ── NFL-wide leaders, for whatever phase/week is live ──
    const buildNflLeaders = React.useCallback((statsByPid, wk, phaseType) => {
        const w = wk
            ? (phaseType === 'pre' ? 'PRE' + wk + ' ' : phaseType === 'post' ? 'POST' + wk + ' ' : 'WK' + wk + ' ')
            : 'NFL ';
        const CATS = [
            { key: 'pass_yd', label: w + 'PASS', unit: 'yds' },
            { key: 'rush_yd', label: w + 'RUSH', unit: 'yds' },
            { key: 'rec_yd', label: w + 'REC', unit: 'yds' },
            { key: 'idp_sack', label: w + 'SACKS', unit: 'sacks', alt: 'sack' },
        ];
        return CATS.map(c => {
            let best = null;
            for (const pid in statsByPid) {
                // Resolve the player FIRST. Sleeper's map carries TEAM_*
                // aggregate rows whose whole-team totals outrank every
                // individual; picking the max first and filtering after means
                // these categories silently never render. Team D/ST units are
                // excluded for the same reason — an individual award.
                const p = playersData?.[pid];
                if (!p || !p.full_name || p.position === 'DEF') continue;
                const raw = statsByPid[pid];
                const v = Number(raw?.[c.key] ?? (c.alt ? raw?.[c.alt] : 0)) || 0;
                if (v > 0 && (!best || v > best.v)) best = { v, p };
            }
            if (!best) return null;
            const val = c.unit === 'sacks' ? (Math.round(best.v * 10) / 10) : Math.round(best.v);
            return {
                kind: 'nflstat', label: c.label,
                text: (best.p.full_name || 'Player') + ' ' + val + ' ' + c.unit + (best.p.team ? ' · ' + best.p.team : ''),
            };
        }).filter(Boolean);
    }, [playersData]);

    const nflStatCtx = React.useMemo(() => {
        const NC = window.App?.NflContext;
        const ph = NC?.currentPhase
            ? NC.currentPhase()
            : { seasontype: 2, week: Number(window.App?.WeeklyProj?.currentWeek?.()) || Number(board.week) || 1 };
        const type = ph.seasontype === 1 ? 'pre' : ph.seasontype === 3 ? 'post' : 'regular';
        // Hold last week's leaders until this week's games actually kick off —
        // a blank stats block from Tuesday to Sunday is worse than the most
        // recent real one.
        const started = (nflScores || []).some(g => g.state === 'in' || g.state === 'post');
        const week = started ? ph.week : Math.max(1, ph.week - 1);
        return { week, type, season: ph.season || season };
    }, [nflScores, board.week, season]);

    const [nflLeaders, setNflLeaders] = React.useState([]);
    React.useEffect(() => {
        if (isPhone && !expanded) return undefined;
        const SOS = window.App?.SOS;
        if (!SOS?.getWeekStats || !nflStatCtx.week) return undefined;
        let alive = true;
        Promise.resolve(SOS.getWeekStats(nflStatCtx.season, nflStatCtx.week, nflStatCtx.type))
            .then(ws => { if (alive) setNflLeaders(buildNflLeaders(ws || {}, nflStatCtx.week, nflStatCtx.type)); })
            .catch(() => { if (alive) setNflLeaders([]); });
        return () => { alive = false; };
    }, [nflStatCtx, buildNflLeaders, isPhone, expanded]);

    // ── Assemble ──
    const items = React.useMemo(() => {
        if (isPhone && !expanded) return [];
        const out = editionStories.slice();
        const nameFor = nameForStory;

        // Real NFL leads, the way a sports ticker does.
        (nflScores || []).forEach(g => {
            const pre = g.isPre ? 'PRE ' : '';
            if (g.state === 'in') {
                out.push({ kind: 'nfllive', label: pre + (g.shortDetail || 'LIVE'), text: g.away + ' ' + g.awayScore + ' — ' + g.home + ' ' + g.homeScore });
            } else if (g.completed) {
                out.push({ kind: 'nfl', label: pre + 'FINAL', text: g.away + ' ' + g.awayScore + ' — ' + g.home + ' ' + g.homeScore });
            } else {
                out.push({ kind: 'nfl', label: g.isPre ? 'PRE WK' + (g.phaseWeek || '') : 'NFL', text: g.away + ' @ ' + g.home + ' · ' + (g.shortDetail || 'Scheduled') });
            }
        });
        (nflLeaders || []).forEach(l => out.push(l));

        // This league shares the same scored snapshot as Command Center.
        const schedule = window.WrWireStories.inspect(board.rows, currentLeague, headToHead, false);
        const scored = row => ({ ...row, points: window.App.LeagueLiveScores.rosterPoints(row) });
        const scoreRows = schedule ? board.rows.map(scored).filter(row => Number.isFinite(row.points)) : [];
        if (!historicalEdition && edition.high !== null && Number(board.week) > historyEnd && Number(board.week) <= lastRegular && !board.error) {
            scoreRows.filter(r => r.points >= edition.high * .9 && r.points > 0).forEach(r => out.push({ kind: 'story', category: 'Record watch', rosterIds: [r.roster_id], weight: 60, label: 'RECORD WATCH · WK ' + board.week,
                text: nameFor(r.roster_id) + (r.points > edition.high ? ' is above the season scoring mark' : ' is closing in on the season scoring mark'),
                body: Number(r.points).toFixed(2) + ' points so far, with the season high at ' + Number(edition.high).toFixed(2) + '. This week is still in progress; a new record needs a final score.' }));
        }
        const pairs = (schedule || []).map(pair => pair.map(scored)).filter(pair => pair.every(r => Number.isFinite(r.points)));
        // Scores already convey the margin. Never turn a tie into a lead.
        pairs.forEach(([a,b]) => {
            if (a.points === 0 && b.points === 0) return;
            const separator = a.points === b.points ? ' tied with ' : ' — ';
            out.push({ kind: 'score', rosterIds: [a.roster_id, b.roster_id], label: (board.error ? 'LAST UPDATE · WK ' : 'WK ') + board.week,
                text: nameFor(a.roster_id) + ' ' + a.points.toFixed(2) + separator + nameFor(b.roster_id) + ' ' + b.points.toFixed(2) });
        });
        const high = Math.max(...scoreRows.map(r => r.points));
        if (high > 0 && scoreRows.length === currentLeague.rosters?.length) {
            const ids = scoreRows.filter(r => r.points === high).map(r => r.roster_id);
            out.push({ kind: 'top', rosterIds: ids, label: ids.length > 1 ? 'TIED HIGH SCORE' : 'HIGH SCORE', text: ids.map(nameFor).join(' & ') + ' · ' + high.toFixed(2) });
        }

        const positions = (window.getLeaguePositions ? window.getLeaguePositions({ league: currentLeague }) : ['QB', 'RB', 'WR', 'TE']) || [];
        const leaderPoints = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
        positions.forEach(pos => {
            const top = leaders.find(r => r.pos === pos);
            if (top) out.push({ kind: 'top', label: 'WK ' + statWeek + ' TOP ' + pos, pid: top.pid, text: top.name + ' ' + leaderPoints.format(top.pts) });
        });

        out.push(...window.WrWireStories.moves({league:currentLeague, transactions, nameFor, playerName:_getPlayerName}));
        if (historicalEdition || editionWeek !== 'latest') return editionStories;
        const priority = { record: -3, story: -2, recap: -1, nfllive: 0, score: 1, faab: 2, rec: 3, top: 4, nfl: 5, nflstat: 6, trend: 7 };
        const clauses = window.WrWireBylaws?.clausesOf(ruleSources?.docs || []) || [];
        const withRules = out.map(item => ['Trade desk', 'Waiver desk'].includes(item.category) ? window.WrWireBylaws?.annotate(item, clauses) || item : item);
        return withRules.filter((item, i) => item.id || out.findIndex(x => x.kind === item.kind && x.text === item.text) === i).sort((a, b) => priority[a.kind] - priority[b.kind]);
    }, [editionStories, nflScores, nflLeaders, board, leaders, transactions, standings, currentLeague, leagueId, headToHead, isPhone, expanded, historicalEdition, editionWeek, ruleSources?.docs]);

    const [topic, setTopic] = React.useState('all');
    const [index, setIndex] = React.useState(0);
    const [paused, setPaused] = React.useState(false);
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const [reduced, setReduced] = React.useState(() => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    const [search, setSearch] = React.useState('');
    const reading = window.WrWireReading;
    const studioScope = `${accountScope}|${pastKey}|${editionLeague.league_id || editionLeague.id}|${editionWeek}|${storyThrough}`;
    const [studio, setStudio] = window.WR?.Journey ? window.WR.Journey.useStudio(studioScope, false) : React.useState(null);
    const toggleRef = React.useRef(null);
    React.useEffect(() => {
        const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        if (!mq) return undefined;
        const change = () => setReduced(mq.matches);
        mq.addEventListener('change', change);
        return () => mq.removeEventListener('change', change);
    }, []);
    React.useEffect(() => { setIndex(0); dialogRef.current?.scrollTo?.({ top: 0 }); }, [leagueId, topic]);
    const sections = [['all', 'Front page'], ['playoffs', 'Playoffs'], ['stories', 'Stories'], ['rules', 'League rules'], ['matchups', 'This week'], ['recaps', 'Recaps'], ['records', 'Records'], ['rivalries', 'Rivalries'], ['life', 'League life'], ['opinion', 'Opinion'], ['history', 'History'], ['league', 'League feed'], ['nfl', 'NFL'], ['trends', 'Trends']];
    const journey = window.WR?.Journey;
    const [restoredEdition, setRestoredEdition] = React.useState(null);
    const requestOpen = (section = topic) => onRequestOpen ? onRequestOpen(section) : setExpanded(true);
    React.useEffect(() => {
        const context = forceOpen && journey?.current().context;
        const saved = forceOpen && journey?.read('wire', editionScope);
        setEditionWeek(context?.week || 'latest');
        setReadingSeason(context?.year ? String(context.year) : 'current');
        setTeamFilter(saved?.teamFilter || 'all');
        setSearch(saved?.search || '');
        setTopic(context?.topic && sections.some(([key]) => key === context.topic) ? context.topic : 'all');
        setRestoredEdition(forceOpen ? editionScope : null);
        setExpanded(!!forceOpen);
        if (!forceOpen) setStudio(null);
    }, [forceOpen, editionScope]);
    React.useEffect(() => {
        const open = () => requestOpen();
        window.addEventListener('wr:wire-open', open);
        return () => window.removeEventListener('wr:wire-open', open);
    }, [onRequestOpen, topic]);
    React.useEffect(() => {
        if (restoredEdition !== editionScope || !expanded || !forceOpen || journey?.current().tab !== 'wire' || journey.current().allWire) return;
        journey.save('wire', editionScope, { teamFilter, search }, { topic, week: editionWeek, year: readingSeason });
    }, [restoredEdition, expanded, forceOpen, editionScope, teamFilter, search, topic, editionWeek, readingSeason]);
    React.useEffect(() => {
        if (expanded) dialogRef.current?.showModal?.();
    }, [expanded]);
    const candidates = topic === 'rules' || topic === 'opinion' || topic === 'playoffs' ? [] : topic === 'life' ? (edition.features || []) : items.filter(it => (topic === 'history' || !it.documentary) && (topic === 'all' || (topic === 'history' ? it.documentary : topic === 'stories' ? ['story', 'record', 'recap'].includes(it.kind) : topic === 'matchups' ? it.preview : topic === 'recaps' ? it.kind === 'recap' : topic === 'records' ? it.kind === 'record' : topic === 'rivalries' ? it.category === 'Rivalry watch' || it.category === 'Rematch' : topic === 'nfl' ? it.kind.startsWith('nfl') : topic === 'trends' ? false : topic === 'league' ? ['Trade desk', 'Waiver desk', 'Injury report'].includes(it.category) || !['story', 'record', 'recap'].includes(it.kind) && !it.kind.startsWith('nfl') : !it.kind.startsWith('nfl'))));
    const isArticle = it => ['story','record','recap'].includes(it.kind);
    const articles = candidates.filter(it=>isArticle(it) && !it.contextOnly);
    const visible = [...window.WrWireStories.rank(articles), ...candidates.filter(it=>!isArticle(it) && !it.contextOnly)];
    const currentIndex = visible.length ? index % visible.length : 0;
    React.useEffect(() => {
        if (isPhone || paused || hovered || focused || expanded || reduced || visible.length < 2) return undefined;
        const timer = setInterval(() => setIndex(i => (i + 1) % visible.length), 9000);
        return () => clearInterval(timer);
    }, [isPhone, paused, hovered, focused, expanded, reduced, visible.length]);
    const studioAvailable = !!editionLeague && headToHead && window.App.LeagueLiveScores.supported(editionLeague) && typeof window.WrWireStudio === 'function';
    const race = React.useMemo(() => {
        if (!studioAvailable) return null;
        const scores = historicalEdition?.weeks || (archiveReady ? archive.weeks : []);
        const ledger = window.WrWireHunt?.ledger?.(editionLeague, scores, storyThrough);
        return window.WrWirePlayoffs?.race({ league: editionLeague, ledger,
            edition: { ...edition, expectedThrough: storyThrough, calendar: publication?.calendar } });
    }, [studioAvailable, editionLeague, edition, storyThrough, publication?.calendar, historicalEdition, archiveReady, archive.weeks]);
    if (!currentLeague) return null;
    const current = visible[currentIndex];
    const close = () => { if (forceOpen && onRequestClose) return onRequestClose(); setStudio(null); setExpanded(false); if (topic === 'rules' || topic === 'playoffs') setTopic('all'); window.requestAnimationFrame?.(() => toggleRef.current?.focus()); };
    const openStudio = (event, story) => {
        event?.currentTarget?.focus?.({preventScroll:true});
        setStudio({ scope: studioScope, story, opener:event?.currentTarget });
    };
    const hasRace = !!window.WrWireHuntDesk && race?.rows.length > race?.slots;
    const postseason = hasRace && race.remainingWeeks === 0 && editionWeek === 'latest' &&
        (!!historicalEdition || seasonFinished || currentLeague.status === 'complete' || Number(board.week) > lastRegular);
    const matchupWeek = postseason && topic === 'matchups' && !historicalEdition && !seasonFinished && Number(board.week) > lastRegular ? Number(board.week) : null;
    const huntDesk = expanded && hasRace && (topic === 'playoffs' || matchupWeek) && <window.WrWireHuntDesk key={studioScope} league={editionLeague}
        weeks={historicalEdition?.weeks || archive.weeks} race={race} seasons={pastSeasons} refresh={historyRevision}
        teamFilter={teamFilter} openStudio={event => openStudio(event, null)}
        postseason={postseason} matchupWeek={matchupWeek} search={matchupWeek ? search : ''} />;
    const playerLink = it => it.pid && typeof window.openPlayerModal === 'function';
    const openItem = () => requestOpen();
    const selectedRoster = teamFilter === 'all' ? null : editionLeague.rosters?.find(roster => sameId(roster.roster_id, teamFilter));
    const matching = articles
        .filter(it => reading.includesOwner(it, selectedRoster, editionLeague.season))
        .filter(it => reading.matches(it, search));
    const seasonFeatures = topic === 'life' && !search.trim() ? matching.filter(it=>it.seasonal) : [];
    const allEditorial = seasonFeatures.length ? matching.filter(it=>!it.seasonal) : matching;
    const front = topic === 'all' && !search.trim();
    const editorial = front ? window.WrWireStories.frontPage(allEditorial)
        : window.WrWireStories.rank(allEditorial, {chronological: topic === 'history' || editionWeek === 'all'});
    const liveItems = visible.filter(it => !['story', 'record', 'recap', 'score'].includes(it.kind)).filter(it => reading.matches(it, search)).filter(it => teamFilter === 'all' || (it.rosterIds || []).some(rid => sameId(rid, teamFilter)) || it.pid && selectedRoster?.players?.includes(it.pid));
    const lead = editorial[0];
    const fullCoverage = past.key === pastKey && past.complete && (historicalEdition || archiveReady) && edition.completedThrough === storyThrough;
    const ownerFilter = selectedRoster ? { ownerId: selectedRoster.owner_id || null, rosterId: selectedRoster.roster_id } : null;
    const trendLeague = historicalEdition ? { ...editionLeague, rosters: (editionLeague.rosters || []).map(roster => ({ ...roster, players: [...new Set((historicalEdition.weeks || []).filter(week => week.week <= storyThrough).flatMap(week => week.rows.filter(row => sameId(row.roster_id, roster.roster_id)).flatMap(row => row.starters || [])))].filter(pid => pid && String(pid) !== '0') })) } : editionLeague;
    const recordBook = window.WrWireRecords?.build({ edition, league: editionLeague, priorSeasons: pastSeasons.filter(s => Number(s.league.season) < Number(editionLeague.season)), complete: fullCoverage });
    const archiveTitle = historicalEdition || editionWeek !== 'latest' ? 'Archive through ' + editionLeague.season + ' · Wk ' + edition.completedThrough : fullCoverage && !edition.archive.rulesChanged ? 'All-time · linked seasons' : 'Available archive · same scoring';
    const topics = sections.filter(([key]) => {
        if (key === 'playoffs') return hasRace || topic === key;
        if (key === 'history') return topic === key || edition.chronicle || edition.stories.some(story => story.documentary);
        return true;
    });
    const cards = editorial.slice(lead ? 1 : 0);
    const identityFor = rid => window.WrWireIdentity?.resolve(editionLeague, rid, { priorSeasons: pastSeasons, teamName: editionName(rid) });
    const teamAndOwner = rid => { const person = identityFor(rid); return person?.ownerName && person.ownerName !== person.teamName ? `${person.ownerName} · ${person.teamName}` : editionName(rid); };
    const changeSeason = value => { setReadingSeason(value); setEditionWeek('latest'); setTeamFilter('all'); setIndex(0); };
    const articleId = it => 'wire-article-' + encodeURIComponent(it.id || it.label + it.text);
    const initials = name => String(name || 'League').trim().split(/\s+/).map(w => [...w][0]).slice(0, 2).join('').toUpperCase();
    const teamBadge = rid => <span className="wr-journal-team-badge" aria-hidden="true"><span>{initials(editionName(rid))}</span></span>;
    const storyContext = it => {
        const related = reading.context(it);
        return <>{studioAvailable && (it.broadcast || it.documentary && it.category === 'Championship history') && <button type="button" className="wr-wire-studio-link" aria-label={'Game detail · '+it.text} onClick={event => openStudio(event, it)}>Game detail →</button>}{it.body && <div className="wr-journal-body">{it.body.split(/\n\n+/).map((paragraph, i) => <p key={i}>{reading.prose ? reading.prose(paragraph) : paragraph}</p>)}</div>}{related.length > 0 && <details className="wr-journal-context"><summary>Context</summary>{related.map((r, i) => <div key={i}><strong>{r.label}</strong>{r.text.split(/\n\n+/).map((paragraph, n) => <p key={n}>{reading.prose ? reading.prose(paragraph) : paragraph}</p>)}</div>)}</details>}{it.sources?.length > 0 && <details className="wr-journal-context"><summary>Sources</summary><ul>{it.sources.map((s, i) => <li key={i}>{s.workbook ? `${s.workbook} · ${s.sheet}!${s.range}` : <a href={s.url} target="_blank" rel="noreferrer">{(s.label || 'Source').replace(/winners_bracket/gi,'Championship bracket')}</a>}</li>)}</ul></details>}{playerLink(it) && <button type="button" onClick={() => { close(); window.openPlayerModal(it.pid); }}>View player →</button>}</>;
    };
    const storyCard = (it, hero = false) => <article id={articleId(it)} data-event={it.eventId} data-stage={it.stage} tabIndex={-1} key={it.id || it.label + it.text} className={'wr-journal-story' + (hero ? ' is-lead' : '') + (it.feature ? ' is-feature' : '')}>
        <div className="wr-journal-story-copy">
        <div className="wr-journal-kicker"><span>{reading.label(it)}</span></div>
        <h3>{reading.prose ? reading.prose(it.text) : it.text}</h3>
        {it.documentary && window.WrWirePeople && <window.WrWirePeople participants={it.participants} headline={it.text} />}
        {hero || !it.body ? storyContext(it) : <details className="wr-journal-read"><summary aria-label={'Read story · '+it.text}>Read story <span aria-hidden="true">→</span></summary>{storyContext(it)}</details>}
        </div>
        {it.stakes?.kind==='race' && window.WrWireEvidence && <window.WrWireEvidence key={it.eventId} story={it} league={editionLeague}
            weeks={historicalEdition?.weeks || archive.weeks} openForecast={()=>setTopic('playoffs')} />}
    </article>;
    const fromArchive = !!historicalEdition || editionWeek !== 'latest';
    const selectedScores = fromArchive
        ? (historicalEdition?.weeks || (archiveReady ? archive.weeks : [])).find(w => Number(w.week) === storyThrough)?.rows || [] : board.rows || [];
    const scorePairs = window.WrWireStories.inspect(selectedScores, editionLeague, headToHead, false) || [];
    const scoreWeek = fromArchive ? storyThrough : board.week;
    const scoresFinal = fromArchive && edition.completedThrough >= scoreWeek
        && !(!historicalEdition && period?.provisional && period.end === scoreWeek)
        && !!window.WrWireStories.inspect(selectedScores, editionLeague, headToHead);
    const scoring = pair => pair.some(r => {
        const pts = window.App.LeagueLiveScores.rosterPoints(r);
        return pts != null && pts !== 0;
    });
    const updating = !scoresFinal && scorePairs.some(scoring);
    const sameHigh = edition.priorHigh != null && edition.high === edition.archive.high &&
        edition.records.length === edition.archive.records.length && edition.archive.records.every(t => sameId(t.season, editionLeague.season));
    const sameHistorical = edition.archive.rulesChanged && edition.high != null && edition.archive.historicalHigh === edition.high &&
        edition.archive.historicalRecords.length === edition.records.length &&
        edition.archive.historicalRecords.every(t => sameId(t.season,editionLeague.season));
    const recordCard = (title, value, holders, caption) => <article className="wr-journal-record"><span>{title}</span><strong>{value == null ? '—' : Number(value).toFixed(2)}</strong><small>{caption}</small>{holders.slice(0, 3).map((r, i) => <p key={i}>{r.ownerName || r.name || editionName(r.rosterId)}{r.ownerName && r.teamName && r.teamName !== r.ownerName && <small>{r.teamName}</small>} <small>{r.season || editionLeague.season} · Wk {r.week}</small></p>)}{holders.length > 3 && <details><summary>+{holders.length - 3} shared marks</summary>{holders.slice(3).map((r, i) => <p key={i}>{r.name || editionName(r.rosterId)} · {r.season || editionLeague.season} · Wk {r.week}</p>)}</details>}</article>;
    const leadFirst = isPhone && front && !!lead;
    const historyLoading = past.key === pastKey && past.status === 'loading' && <p className="wr-wire-coverage-note">Loading history…</p>;
    const historyWarning = past.key === pastKey && past.status === 'partial' && <p className="wr-wire-coverage-note">Earlier history is incomplete. <button type="button" onClick={() => setArchiveRevision(n => n + 1)}>Retry history</button></p>;
    const scoreStrip = ['all', 'matchups', 'recaps', 'league'].includes(topic) && scorePairs.length > 0 && <section className="wr-journal-scorestrip" aria-label={'League scoreboard · Week ' + scoreWeek}>
                <div className="wr-journal-scorestrip-label"><strong>WEEK {scoreWeek}</strong><span>{scoresFinal ? 'Final' : fromArchive ? 'Provisional' : board.error ? 'Last update' : updating ? 'Provisional' : 'Scheduled'}</span></div>
                <div className="wr-journal-scores" role="group" tabIndex={0} aria-label="Scroll league matchups">{scorePairs.map((pair, i) => {
                    const hasPoints = scoring(pair);
                    return <div className="wr-journal-score-tile" key={i}>{updating && !hasPoints && !board.error && <span className="wr-journal-score-status">Awaiting scores</span>}{pair.map(r => { const pts = window.App.LeagueLiveScores.rosterPoints(r); return <div key={r.roster_id}>{teamBadge(r.roster_id)}<span title={editionName(r.roster_id)}>{editionName(r.roster_id)}</span><strong>{pts == null || (!scoresFinal && !hasPoints) ? '—' : Number(pts).toFixed(2)}</strong></div>; })}</div>;
                })}</div>
            </section>;
    return <section className={'wr-wire' + (isPhone ? ' is-phone' : '')} aria-label="League wire" style={{ '--wire-inset': sidebarWidth + 'px' }} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} onFocus={() => setFocused(true)} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
        {forceOpen ? null : isPhone ? <button ref={toggleRef} type="button" className="wr-wire-mobile-launch" onClick={() => requestOpen()} aria-haspopup="dialog"><strong>The Wire</strong><span aria-hidden="true">↗</span></button> : <>
            <button ref={toggleRef} type="button" className="wr-wire-brand" aria-expanded={expanded} aria-haspopup="dialog" aria-controls="wr-wire-panel" onClick={() => expanded ? close() : requestOpen()}>LEAGUE WIRE {expanded ? '▾' : '▴'}</button>
            <select value={topic} aria-label="Wire topic" onChange={e => { setTopic(e.target.value); if (e.target.value === 'rules') requestOpen('rules'); }}>{topics.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <button type="button" className="wr-wire-headline" title={current ? current.label + ': ' + current.text : undefined} onClick={openItem}>{current ? <><span className={'wr-wire-tag' + (current.kind === 'nfllive' ? ' is-live' : '')}>{historicalEdition ? editionLeague.season + ' · ' : ''}{current.label}</span>{current.text}</> : 'League stories and archive'}</button>
            <span className="wr-wire-count">{visible.length ? currentIndex + 1 : 0}/{visible.length}</span>
            <button type="button" aria-label="Previous update" disabled={visible.length < 2} onClick={() => setIndex((currentIndex - 1 + visible.length) % visible.length)}>‹</button>
            <button type="button" aria-label={paused ? 'Resume automatic updates' : 'Pause automatic updates'} aria-pressed={paused || reduced} disabled={reduced} title={reduced ? 'Automatic rotation disabled by your reduced-motion preference' : undefined} onClick={() => setPaused(v => !v)}>{reduced ? 'Manual' : paused ? 'Play' : 'Pause'}</button>
            <button type="button" aria-label="Next update" disabled={visible.length < 2} onClick={() => setIndex((currentIndex + 1) % visible.length)}>›</button>
        </>}
        {expanded && <dialog ref={dialogRef} id="wr-wire-panel" className="wr-journal" aria-labelledby="wr-journal-title" onCancel={event => { event.preventDefault(); close(); }}>
            <div className="wr-journal-bar"><h2 id="wr-journal-title">The Wire<span>.</span></h2><span>{editionLeague.name || 'Your league'} <span className="wr-journal-dot">•</span> {editionLeague.season}</span><span className="wr-journal-bar-actions">{onOpenAllWire && <button type="button" onClick={() => { close(); onOpenAllWire(); }}>All my leagues</button>}<button type="button" onClick={close} aria-label="Close The Wire">Close ×</button></span></div>
            <nav className="wr-journal-nav" aria-label="Wire sections">{topics.map(([value, label]) => <button key={value} type="button" data-primary={['all', 'playoffs'].includes(value) || undefined} aria-pressed={topic === value} onClick={() => { setTopic(value); setIndex(0); }}>{label}</button>)}
                <select aria-label="More Wire sections" value={['all', 'playoffs'].includes(topic) ? '' : topic} onChange={event => { setTopic(event.target.value); setIndex(0); }}>
                    <option value="" disabled>Sections</option>
                    {topics.filter(([value]) => !['all', 'playoffs'].includes(value)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
            </nav>
            {!leadFirst && scoreStrip}
            <div className="wr-journal-paper">
                {topic !== 'rules' && topic !== 'nfl' && topic !== 'playoffs' && <><div className="wr-wire-edition-strip"><div><p>{historicalEdition ? editionLeague.season + ' archive · ' : editionWeek === 'all' ? 'Season archive · ' : ''}{edition.completedThrough >= editionStart ? `Results through Week ${edition.completedThrough}` : previewWeek === editionStart ? 'Opening week' : archiveReady ? 'Results unavailable' : ''}{!historicalEdition && editionWeek === 'latest' && previewWeek <= lastRegular && previewWeek > editionStart && archiveReady && ['all','matchups','recaps','league','stories'].includes(topic) && previewBoard?.rows?.length>0 && (!scorePairs.length || board.week !== previewWeek || !['all', 'matchups', 'recaps', 'league'].includes(topic)) ? ` · Week ${previewWeek} matchups` : ''}</p>{!historicalEdition && archiveReady && archive.checkedAt && <small>{archive.status === 'stale' ? 'Saved ' : 'Checked '}{reading.checked(archive.checkedAt)}</small>}</div><button type="button" disabled={archive.status === 'refreshing'} onClick={() => { setHistoryRevision(n => n + 1); board.refresh?.(); if (previewWeek !== board.week) upcomingBoard.refresh?.(); }}>{archive.status === 'refreshing' ? 'Refreshing…' : 'Refresh edition'}</button>{studioAvailable && !hasRace && <button type="button" onClick={event => openStudio(event, null)}>Playoff picture →</button>}</div>
                <div className="wr-wire-reader-tools"><div className="wr-wire-search"><label><input type="search" aria-label="Search this Wire" placeholder="Search this edition" value={search} onChange={e => setSearch(e.target.value)} /></label>{search && <button type="button" onClick={() => setSearch('')}>Clear search</button>}</div>
                <details className="wr-journal-tools"><summary>Editions & teams <span className={teamFilter !== 'all' ? 'is-active' : ''}>{teamFilter !== 'all' ? editionName(teamFilter) : ''}</span></summary>
                <div className="wr-journal-filters">
                    <label>Season<select aria-label="Story season" value={readingSeason} onChange={e => changeSeason(e.target.value)}><option value="current">{season} · Current league</option>{pastSeasons.map(s => <option key={s.league.league_id} value={s.league.season}>{s.league.season}</option>)}</select></label>
                    <label>Edition<select aria-label="Story week" value={editionWeek} onChange={e => { setEditionWeek(e.target.value); setIndex(0); }}><option value="latest">Latest edition</option><option value="all">Season archive</option>{Array.from({ length: Math.max(0, editionEnd - editionStart + 1) }, (_, i) => editionEnd - i).map(w => <option key={w} value={w}>Week {w}</option>)}</select></label>
                    <label>Team<select aria-label="Stories about team" value={teamFilter} onChange={e => setTeamFilter(e.target.value)}><option value="all">Whole league</option>{(editionLeague.rosters || []).map(r => <option key={r.roster_id} value={r.roster_id}>{teamAndOwner(r.roster_id)}</option>)}</select></label>
                </div>
                {topic === 'trends' && (historyLoading || historyWarning)}
                </details></div>
                {!window.App.LeagueLiveScores.supported(currentLeague) ? <p className="wr-journal-notice">Season stories are available for connected Sleeper leagues.</p> : !historicalEdition && archive.key === historyKey && archive.status === 'error' ? <p className="wr-journal-notice" role="status">Completed scores could not load.</p> : !historicalEdition && !archiveReady ? <p className="wr-journal-notice" role="status">Loading results…</p> : null}
                {topic !== 'trends' && (historyLoading || (!leadFirst && historyWarning))}
                {!historicalEdition && archiveReady && archive.status === 'stale' && <p className="wr-journal-notice" role="status">Refresh failed. Showing saved results.</p>}
                {!historicalEdition && period?.provisional && archiveReady && storyThrough === period.end && <p className="wr-journal-notice">Week {period.end} scores may change with stat corrections.</p>}
                {!historicalEdition && board.error && <p className="wr-journal-notice" role="status">Live scores could not refresh. {board.updatedAt ? `Last checked ${reading.checked(board.updatedAt)}.` : ''}</p>}
                </>}
                {topic === 'rivalries' && !historicalEdition && headToHead && window.WrWireRivalryEditor && <window.WrWireRivalryEditor key={studioScope} league={currentLeague} weeks={archiveReady ? archive.weeks : []} throughWeek={edition.completedThrough} priorSeasons={pastSeasons} />}
                {topic === 'playoffs' ? (huntDesk || <p className="wr-journal-notice" role="status">{race?.reason || 'Loading standings…'}</p>) : topic === 'rules' && window.WrWireBylawsEditor ? <window.WrWireBylawsEditor key={accountScope + '|' + (editionLeague.league_id || editionLeague.id)} league={editionLeague} state={ruleSources} report={edition.seedReport} priorSeasons={pastSeasons} retry={() => setHistoryRevision(n => n + 1)} /> : topic === 'nfl' ? <window.WrNflDesk desk={nflDesk} leaders={nflLeaders} onRefresh={() => setNflRevision(value => value + 1)} /> : <div className="wr-journal-layout"><div className={'wr-journal-main' + (cards.length ? '' : ' is-single')}>

                    {topic === 'opinion' && window.WrWireAnalystDesk && <window.WrWireAnalystDesk key={studioScope} scope={studioScope} analysis={analysis} league={editionLeague} search={search} ownerFilter={ownerFilter} draft={window.WrWireDraftReceipts ? <window.WrWireDraftReceipts opinionOnly key={studioScope + ':opinion'} accountScope={accountScope} league={editionLeague} weeks={historicalEdition?.weeks || (archiveReady ? archive.weeks : [])} priorSeasons={pastSeasons.filter(s => Number(s.league.season) < Number(editionLeague.season))} throughWeek={storyThrough} search={search} ownerFilter={ownerFilter} /> : null} />}
                    {topic === 'records' && window.WrWireRecordBook && <window.WrWireRecordBook book={recordBook} league={editionLeague} search={search} ownerFilter={ownerFilter} />}
                    {topic === 'trends' && window.WrWireTrendsPanel && <window.WrWireTrendsPanel league={trendLeague} throughWeek={Math.min(storyThrough, edition.completedThrough)} players={playersData || window.S?.players} search={search} teamFilter={teamFilter} accountScope={accountScope} />}
                    {matchupWeek && huntDesk}
                    {topic === 'league' && allEditorial.some(item => item.stage === 'transaction') && <p className="wr-journal-footnote">Transactions · Past 7 days</p>}
                    {lead ? storyCard(lead, true) : matchupWeek || !archiveReady && !historicalEdition || ['records', 'life', 'trends', 'opinion'].includes(topic) || (front || topic === 'league') && (liveItems.length > 0 || scorePairs.length > 0) ? null : <article className="wr-journal-empty"><h3>{search.trim() ? 'No matching stories' : 'No stories in this section'}</h3></article>}
                    {leadFirst && scoreStrip}
                    {leadFirst && historyWarning}
                    {cards.length > 0 && <div className="wr-journal-grid">{cards.map(it => storyCard(it))}</div>}
                    {seasonFeatures.length > 0 && <details className="wr-journal-collection"><summary>{editionLeague.season} · Team names</summary>
                        {seasonFeatures.map(it=>storyCard(it))}
                    </details>}
                    {topic === 'life' && window.WrWireDraftReceipts && <window.WrWireDraftReceipts key={studioScope} accountScope={accountScope} league={editionLeague} weeks={historicalEdition?.weeks || (archiveReady ? archive.weeks : [])} priorSeasons={pastSeasons.filter(s => Number(s.league.season) < Number(editionLeague.season))} throughWeek={storyThrough} search={search} ownerFilter={ownerFilter} />}
                    {front && editorial.length>0 && allEditorial.length > editorial.length && <div className="wr-journal-more"><button type="button" onClick={() => setTopic('stories')}>Read all stories →</button><button type="button" onClick={() => setTopic('recaps')}>Every game recap →</button></div>}
                    {topic === 'league' && liveItems.length > 0 && <details className="wr-journal-live" open={['nfl', 'trends', 'league'].includes(topic)}><summary>{topic === 'nfl' ? 'Around the NFL' : topic === 'trends' ? 'Player trends' : 'The live desk'} · {liveItems.length}</summary><ul>{liveItems.map((it, i) => <li key={it.label + ':' + i}><span className="wr-wire-tag">{it.label}</span>{it.text}{playerLink(it) && <button type="button" onClick={() => { close(); window.openPlayerModal(it.pid); }}>View player →</button>}</li>)}</ul></details>}
                </div>{!search.trim() && !['opinion','trends','life'].includes(topic) && <aside className="wr-journal-rail" aria-label="League records and standings">
                    {!search.trim() && ['all','league','recaps'].includes(topic) && edition.movement && window.WrWireMovement &&
                        <window.WrWireMovement movement={edition.movement} open={topic==='league' || (topic==='all' && !isPhone)} />}
                    {topic !== 'records' && <details className="wr-journal-rail-section"><summary>The record book <span>Regular season</span></summary>
                        {recordCard(sameHistorical ? 'Season & historical high' : sameHigh ? 'Season & archive high' : 'Season scoring high', edition.high, edition.records, sameHistorical ? 'Original scoring · ' + edition.archive.allSeasons.join(' / ') : sameHigh ? archiveTitle : 'points · ' + editionLeague.season)}
                        {edition.priorHigh != null && !sameHigh && recordCard(archiveTitle, edition.archive.high, edition.archive.records, 'scoring high · ' + (edition.archive.seasons.join(' / ') || 'awaiting scores'))}
                        {edition.archive.rulesChanged && !sameHistorical && recordCard(fullCoverage && !historicalEdition && editionWeek === 'latest' ? 'All-time high · original scoring' : 'Historical high · original scoring', edition.archive.historicalHigh, edition.archive.historicalRecords, 'original-era points · ' + edition.archive.allSeasons.join(' / '))}
                        {edition.archive.priorMargin != null && recordCard('Largest archived win', edition.archive.margin, edition.archive.margins, 'point margin · same scoring')}
                        {edition.archive.rulesChanged && <p className="wr-journal-footnote">Original scoring includes seasons with different or incomplete rules.</p>}
                    </details>}
                    {topic==='history' && !search.trim() && window.WrWireFinals && <details className="wr-journal-collection"><summary>Championship finals</summary><window.WrWireFinals finals={edition.chronicle?.finals?.filter(f => teamFilter === 'all' || selectedRoster?.owner_id && f.owners?.includes(selectedRoster.owner_id))}/></details>}
                    {edition.chronicle?.records.length > 0 && <details className="wr-journal-rail-section" open={topic === 'records'}><summary>Historical scoring honors <span>Original-era points</span></summary>{edition.chronicle.records.filter(f => teamFilter === 'all' || f.owners.includes(editionLeague.rosters?.find(r => sameId(r.roster_id, teamFilter))?.owner_id)).slice().sort((a, b) => b.season - a.season).map(f => <article className="wr-journal-rival" key={f.id}><strong>{f.season} · {f.award.toLowerCase()}</strong><p>{f.holder} · {f.stat}</p>{f.reconciliation === 'award-snapshot-differs' && <p>Checked Sleeper score: {Number(f.observed.value).toFixed(2)} · {f.observed.holder}{f.observed.week ? ` · Week ${f.observed.week}` : ` · through Week ${f.observed.throughWeek}`}</p>}<small>{f.sources[0].sheet}!{f.sources[0].range}</small></article>)}<p className="wr-journal-footnote">Documented awards, not scoring-normalized records. These do not trigger record-breaking claims.</p></details>}
                    {edition.rivals.length > 0 && <details className="wr-journal-rail-section" open={topic === 'rivalries'}><summary>Rivalry watch <span>Followed & discovered</span></summary>{edition.rivals.filter(r => teamFilter === 'all' || r.rosterIds.some(rid => sameId(rid, teamFilter))).map(r => <article className="wr-journal-rival" key={r.rosterIds.join(':')}><strong>{r.name || <>{r.a} <span>vs.</span> {r.b}</>}</strong>{r.name && <p>{r.a} vs. {r.b}</p>}{r.followed && <small>Following{r.scheduled ? " · On this week’s schedule" : ""}</small>}{r.meetings > 0 && <div>{r.winsA}<span>–</span>{r.winsB}{r.ties > 0 && <small> · {r.ties} tied</small>}</div>}{window.WrWirePeople && <window.WrWirePeople participants={r.participants || r.rosterIds.map(identityFor)} />}<p>{r.meetings} recorded regular-season meeting{r.meetings === 1 ? '' : 's'}</p>{studioAvailable && r.broadcast && <button type="button" onClick={event => openStudio(event, { broadcast: r.broadcast, text: r.name || `${r.a} vs. ${r.b}`, category: 'Rivalry watch' })}>Open rivalry breakdown →</button>}</article>)}</details>}
                    {!edition.movement && ['league','all'].includes(topic) && edition.table.length > 0 && <details className="wr-journal-rail-section" open={topic === 'league'}><summary>Overall standings <span>THROUGH WK {edition.completedThrough}</span></summary><ol className="wr-journal-table">{edition.table.map(t => <li key={t.rid}><span>{t.rank}</span><strong>{editionName(t.rid)}</strong><span>{t.wins}–{t.losses}{t.ties ? '–' + t.ties : ''}</span></li>)}</ol><p className="wr-journal-footnote">Record, then points scored. Division seeds may differ.</p></details>}
                </aside>}</div>}
                <footer className="wr-journal-footer"><details><summary>Sources & coverage</summary>
                    <p>Sleeper · {editionLeague.season}{edition.completedThrough >= editionStart ? ' · Weeks '+editionStart+'–'+edition.completedThrough : ''}. Scores can change after stat corrections.</p>
                    {edition.archive.allSeasons.length>0 && <p>Regular seasons · {edition.archive.allSeasons.join(', ')}. Earlier seasons are cached on this device.</p>}
                    <button type="button" onClick={() => { recheckArchiveRef.current = true; setArchiveRevision(n => n + 1); }}>Recheck older seasons</button>
                    {!historicalEdition && <p>Completed moves · Last seven days. NFL scores via ESPN may be delayed.</p>}
                </details></footer>
            </div>
            {studioAvailable && studio?.scope === studioScope && <window.WrWireStudio returnFocus={studio.opener} league={editionLeague} weeks={historicalEdition?.weeks || (archiveReady ? archive.weeks : [])} story={studio.story} seasons={pastSeasons.filter(s => Number(s.league.season) < Number(editionLeague.season))} race={race} onClose={() => setStudio(null)} />}
        </dialog>}
    </section>;
}

window.WrLeagueWire = WrLeagueWire;
