// ══════════════════════════════════════════════════════════════════
// js/tabs/league-central.js — LeagueCentralTab
// The league's two substantive reads, side by side and nothing else:
//
//   Standings — W-L / PF / PA / streak plus a soccer-style last-5 form guide,
//               with a Table <-> Playoff Picture toggle. The playoff view
//               switches from the forecast to the provider's official draw.
//   Stats     — real position columns (CMP%/YDS/TD/INT for a QB, TGT/REC for
//               a WR, TKL/SACK for IDP) via App.StatCatalog, week or season.
//
// A live matchup board anchors this page. Transactions and trending panels
// also remain in the always-on league wire across tabs.
//
// Home carries compact personal summaries. League keeps the full competition
// record, including the Chopped risk table. Legacy merged-home callers can
// still supply a briefing and KPI slot.
//
// Reuses existing engines rather than building new ones:
//   App.Luck + App.PlayoffOdds   — same wiring recipe as season-odds-panel.js
//   App.SOS.getWeekStats + calcFantasyPts — same recipe as gamelog-engine.js
//   window.fetchMatchups         — same grouping recipe as playoff-odds.js
//
// Deliberately shows playoff odds as a percentage + bar, never a discrete
// "Clinched"/"Eliminated" tag — the sim is probabilistic, not a math-clinch
// solver, and this app's own ethos (see season-odds-panel.js's noPlayoffs
// messaging) is to not fabricate certainty a compute pass can't back up.
//
// Exposes: window.LeagueCentralTab
// ══════════════════════════════════════════════════════════════════
const overviewNflTeam = team => window.App.LeagueLiveScores.teamCode(team);

// Compare the reported score with the player's league-scored average entering
// the week. Prior games and the current result use the same scoring rules.
function buildLeagueOverviewForm({ board, roster, week, finalTeams, playersData = {}, playedStats = {}, historyFor, includeAll = false }) {
    if (board?.week !== week || board.error || !['ready', 'refreshing'].includes(board.status) || !finalTeams.size) return [];
    if (roster?.roster_id == null) return [];
    const ownScores = (board.rows || []).find(row => String(row.roster_id) === String(roster.roster_id))?.players_points;
    const owned = new Set([...(roster.players || []), ...(roster.starters || []), ...(roster.reserve || []), ...(roster.taxi || [])].map(String));
    const notes = [];
    for (const [pid, points] of Object.entries(ownScores || {})) {
        const player = playersData[pid];
        if (!owned.has(pid) || !Number.isFinite(points) || !finalTeams.has(overviewNflTeam(player?.team))) continue;
        const name = player.full_name || [player.first_name, player.last_name].filter(Boolean).join(' ');
        if (!name) continue;
        // Sleeper can report zero for someone who did not get into the game.
        const raw = playedStats[pid];
        if (points === 0 && !['gp', 'off_snp', 'def_snp', 'st_snp', 'pass_att', 'rush_att', 'rec_tgt', 'fga', 'xpa'].some(key => Number(raw?.[key]) > 0)) continue;
        const prior = historyFor(pid).filter(game => game.week < week && Number.isFinite(game.pts)).sort((a,b) => a.week-b.week);
        if (!prior.length && !includeAll) continue;
        const average = prior.length ? prior.reduce((sum, game) => sum + game.pts, 0) / prior.length : null;
        const delta = average == null ? null : points - average, direction = Math.sign(delta);
        let streak = 0;
        if (Math.abs(delta) >= 1) {
            streak = 1;
            for (let i = prior.length - 1; i >= 0 && (prior[i].pts - average) * direction >= 1; i--) streak++;
        }
        if (!includeAll && Math.abs(delta) < 0.05) continue;
        notes.push({ pid, name, points, average, delta, streak, games: prior.length,
            starter: (roster.starters || []).map(String).includes(pid) });
    }
    return notes.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.streak - a.streak || a.name.localeCompare(b.name));
}

// Structural discovery checks do not depend on the lazily loaded Cup engine.
function leagueOverviewCupParticipants(cup) {
    if (!cup || typeof cup !== 'object' || Array.isArray(cup)) return null;
    const groups = cup.groups;
    const validGroups = groups && typeof groups === 'object' && !Array.isArray(groups)
        && Object.values(groups).every(Array.isArray);
    if (cup.version !== 2 && (!validGroups || !['A','B','C'].every(group => Array.isArray(groups[group])))) return null;
    if (cup.version === 2 && cup.format === 'groups' && !validGroups) return null;
    const ids = cup.version === 2 ? cup.teams : Object.values(groups).flat();
    return Array.isArray(ids) && ids.every(id => typeof id === 'string' || typeof id === 'number' && Number.isFinite(id)) ? ids : null;
}

// Pure, read-only competition previews. A hypothetical finalized week is only
// passed to the existing Cup engine in memory; shared results are never changed.
function buildLeagueOverviewCup({ cup, week, rosterId, finishes = {}, liveScores = {}, name = id => 'Team ' + id, engine = window.WoeppelCup }) {
    if (!cup?.locked || cup.enabled === false || rosterId == null || !engine) return null;
    const id = String(rosterId), legacy = cup.version !== 2;
    const teams = legacy ? Object.values(cup.groups || {}).flat() : cup.teams || [];
    if (!teams.includes(id)) return null;
    const title = cup.name || 'League Cup';
    let scoreText = '';
    const note = (detail, tone = 'neutral') => ({ title, detail, tone, scoreText });
    try {
        engine.validate(cup);
        const weeks = legacy ? [6,7,8,9,10,11,15,16,17] : engine.schedule(cup);
        if (week < weeks[0]) return note('Starts Week ' + weeks[0] + '.');
        const result = !legacy && engine.result(cup);
        if (result) return note(String(result.champion) === id ? 'You won the Cup.' : name(result.champion) + ' won the Cup.', String(result.champion) === id ? 'good' : 'neutral');
        if (!weeks.includes(week)) return note(week > weeks.at(-1) ? 'Review the final Cup results in League.' : 'Next Cup round: Week ' + weeks.find(w => w > week) + '.');
        const qualifying = legacy ? week <= 11 : !['knockout','survivor'].includes(cup.format) && week < cup.startWeek + cup.groupWeeks;
        if (Number.isFinite(liveScores[id])) {
            scoreText = 'Your score ' + liveScores[id].toFixed(2);
            try {
                const matches = qualifying ? engine.fixtures(cup).filter(m=>m.week===week) : cup.format==='survivor' ? [] : engine.knockout(cup).flat().filter(m=>m.week===week);
                const match = matches.find(m=>[m.a,m.b].includes(id)), other = match && (match.a===id?match.b:match.a);
                if (other && Number.isFinite(liveScores[other])) scoreText += ' · ' + name(other) + ' ' + liveScores[other].toFixed(2);
            } catch (_) { /* current score remains useful before prior stages settle */ }
        }
        const prior = weeks.filter(w => w < week);
        if (prior.some(w => !cup.weeks?.[w]?.final)) return note('Earlier Cup results need finalizing before this week’s outlook is available.');
        const final = cup.weeks?.[week]?.final === true;
        const projected = JSON.parse(JSON.stringify(cup));
        let required;
        if (legacy) required = qualifying ? teams : engine.knockout(cup).flat().filter(m => m.week === week).flatMap(m => [m.a,m.b]);
        else required = engine.requiredScoreIds(cup, week);
        if (!qualifying && !required.includes(id)) {
            // Automatic byes do not require a fantasy score.
            if (cup.format !== 'survivor') {
                const match = engine.knockout(cup).flat().find(m => m.week === week && [m.a,m.b].includes(id));
                if (match?.bye) return note('You have a bye into the next round.');
            }
            return note('You are not competing in this Cup round.');
        }
        const forecastReady = required.length && required.every(pid=>Number.isFinite(finishes[pid]));
        if (!final) {
            const scores = forecastReady ? finishes : liveScores;
            if (!required.length || required.some(pid => !Number.isFinite(scores[pid]))) return note('Cup impact is waiting for the remaining team scores.');
            projected.weeks[week] = { final: true, scores: Object.fromEntries(required.map(pid => [pid, scores[pid]])) };
            // A prior commissioner ruling cannot decide a new hypothetical tie.
            if (qualifying) delete projected.seedRuling;
            if (projected.tieRulings) Object.keys(projected.tieRulings).filter(key => key.startsWith(week + ':')).forEach(key => delete projected.tieRulings[key]);
            if (projected.survivorRulings) delete projected.survivorRulings[week];
        }
        const prefix = final ? 'After the finalized week: ' : forecastReady ? 'If forecasts hold: ' : 'As scores stand: ';
        if (qualifying) {
            const group = legacy ? Object.keys(cup.groups).find(g => cup.groups[g].includes(id)) : cup.format === 'groups' ? Object.keys(cup.groups).find(g => cup.groups[g].includes(id)) : null;
            const table = state => group ? (legacy ? engine.tables(state) : engine.groupTables(state))[group] : engine.tables(state);
            const before = table(cup), after = table(projected), me = after.find(r => r.id === id);
            if (!me) return note('Your Cup standing is unavailable.');
            const compare = (a,b) => b.points-a.points || b.pf-a.pf;
            const rank = rows => 1 + rows.filter(row => compare(row, rows.find(r => r.id === id)) < 0).length;
            const tied = after.filter(row => compare(row, me) === 0).length > 1;
            const limit = legacy ? 2 : group ? cup.qualifiersPerGroup : cup.qualifierCount;
            const cutoffTied = rank(after) <= limit && rank(after) + after.filter(row => compare(row, me) === 0).length - 1 > limit;
            const position = (tied ? 'tied ' : '') + '#' + rank(after) + (group ? ' in Group ' + group : ' in the Cup');
            const priorTie = before.filter(row => compare(row, before.find(r => r.id === id)) === 0).length > 1;
            const movement = !final && before.some(row => row.played > 0) && rank(before) !== rank(after) ? ' (from ' + (priorTie ? 'tied ' : '') + '#' + rank(before) + ')' : '';
            const field = cutoffTied ? 'tied at the qualifying cutline' : rank(after) <= limit ? 'inside the top ' + limit : 'outside the top ' + limit;
            const tone = cutoffTied ? 'neutral' : rank(after) <= limit ? 'good' : legacy && rank(after) === 3 ? 'neutral' : 'bad';
            return note(prefix + position + movement + ' · ' + field + (legacy ? '; third-place wildcards also qualify' : '') + '.', tone);
        }
        if (cup.format === 'survivor') {
            const stage = engine.survivor(projected).find(s => s.week === week);
            if (stage?.pendingTie?.ids.includes(id)) return note(prefix + 'tied at the survival cutoff; a ruling would be needed.');
            if (stage?.survivors.includes(id)) return note(prefix + (stage.survivors.length === 1 ? 'you win the Cup.' : 'you survive into the next round.'), 'good');
            if (stage?.eliminated.includes(id)) return note(prefix + 'you are eliminated from the Cup.', 'bad');
        }
        const match = engine.knockout(projected).flat().find(m => m.week === week && [m.a,m.b].includes(id));
        if (!match) return note('Your next Cup matchup is waiting for the prior round.');
        const opponent = match.a === id ? match.b : match.a;
        if (!match.winner) return note(prefix + 'tied with ' + name(opponent) + '; the Cup tiebreak remains unresolved.');
        if (match.winner === id) {
            const champion = !legacy && engine.result(projected)?.champion === id;
            return note(prefix + 'you beat ' + name(opponent) + (champion ? ' and win the Cup.' : ' and advance.'), 'good');
        }
        const double = !legacy && engine.isDoubleElimination(cup);
        const consequence = double && match.bracket === 'upper' ? ' and move to the lower bracket.'
            : double && match.bracket === 'final' && match.a === id ? '; the championship goes to a reset.' : ' and leave the Cup.';
        return note(prefix + 'you lose to ' + name(opponent) + consequence, 'bad');
    } catch (_) { return note('Cup impact is waiting for settled results or a tiebreak ruling.'); }
}

function buildLeagueOverviewOutlook({ board, roster, league, week, games, playersData, projections, odds, name, chopped = false }) {
    const spectator = window.App.Chopped?.spectator?.(league, roster);
    if (spectator) return { headline:spectator.label, detail:null, finishes:{}, result:null, final:false, playoff:null };
    const live = window.App.LeagueLiveScores;
    const valid = board?.supported && board.week === week && live.freshScores(board);
    const rows = valid ? board.rows || [] : [];
    const me = roster?.roster_id == null ? null : rows.find(row => String(row.roster_id) === String(roster.roster_id));
    const finishes = Object.fromEntries(rows.map(row => [String(row.roster_id), live.projectedFinish?.(row, playersData, games, league, week, projections) ?? null]));
    if (chopped) {
        const active = (league.rosters || []).filter(r => !window.App.Chopped?.isAliveInWeek || window.App.Chopped.isAliveInWeek(r,week));
        const scores = active.map(r => finishes[String(r.roster_id)]);
        const own = me && finishes[String(me.roster_id)];
        const known = active.length > 1 && scores.every(Number.isFinite) && Number.isFinite(own);
        const low = known ? Math.min(...scores) : null;
        return { chop:window.App.Chopped?.survivalInsight?.({league,roster,board,finishes,games,playersData,projections}), headline: known ? own === low ? 'You’re projected at the chop line.' : 'You’re projected above the chop line.' : 'Your survival forecast is loading.',
            detail: known ? own.toFixed(1) + ' projected points · ' + (own-low).toFixed(1) + ' above the lowest forecast. Official results decide the chop.' : 'Waiting for forecasts for every surviving team.',
            result: null, final: false, playoff: null, finishes };
    }
    const opponent = live.pairFor(rows, me?.roster_id)?.opponent;
    const own = me ? finishes[String(me.roster_id)] : null, other = opponent ? finishes[String(opponent.roster_id)] : null;
    const known = Number.isFinite(own) && Number.isFinite(other);
    const delta = known ? Number(own.toFixed(2)) - Number(other.toFixed(2)) : null;
    const progress = me && live.starterProgress?.(me, playersData, games, league, week);
    const theirs = opponent && live.starterProgress?.(opponent, playersData, games, league, week);
    const final = known && live.lineupFinished(progress, games) && live.lineupFinished(theirs, games);
    const result = !known ? null : delta > 0 ? 'win' : delta < 0 ? 'loss' : 'tie';
    let headline = 'Your matchup forecast is loading.';
    let detail = 'Waiting for current scores and complete starter forecasts.';
    if (me && !opponent) { headline = 'No head-to-head opponent this week.'; detail = me.matchup_id == null ? 'You have a bye or no scheduled matchup.' : 'Your opponent’s score has not loaded.'; }
    if (known) {
        headline = final ? result === 'win' ? 'You won this week.' : result === 'loss' ? 'You lost this week.' : 'You finished tied.'
            : result === 'win' ? 'You’re projected to win.' : result === 'loss' ? 'You’re projected to lose.' : 'You’re projected to tie.';
        detail = own.toFixed(2) + '–' + other.toFixed(2) + ' vs ' + name(opponent.roster_id) + (final ? ' · awaiting official results' : ' projected finish');
    }
    const leverage = odds?.status === 'ready' && odds.sim?.leverage?.week === week ? odds.sim.leverage : null;
    const playoff = leverage && [leverage.ifWin,leverage.ifLose,leverage.current].every(Number.isFinite) ? {
        current: leverage.current, ifWin: leverage.ifWin, ifLose: leverage.ifLose,
        projected: result === 'win' ? leverage.ifWin : result === 'loss' ? leverage.ifLose : null,
    } : null;
    return { headline, detail, result, final, playoff, finishes };
}

// Proactive overview uses reported starters and the current NFL schedule. It never
// treats a missing feed as a healthy lineup, or a schedule time as a league lock rule.
function buildLeagueOverviewDecision({ league, roster, playersData = {}, skin, week, games = [], now = Date.now() }) {
    const spectator = window.App?.Chopped?.spectator?.(league, roster);
    if (spectator) return { week, spectator, flags: [], lockedFlags: [], starterProgress: {}, finalTeams: new Set(), next: null, nextStarterGame: null };
    const positions = window.App.LeagueLiveScores.starterSlots(league);
    const automatic = skin?.type === 'best_ball' || Number(league?.settings?.best_ball) === 1;
    const known = !!roster && Array.isArray(roster.starters);
    const gameStatus = game => {
        if (!game || /POSTPONED|CANCEL|SUSPEND|DELAY/i.test(game.statusName || '')) return 'unknown';
        if (game.completed || game.state === 'final') return 'final';
        if (['in', 'live'].includes(game.state)) return 'live';
        const start = Date.parse(game.kickoff || '');
        if (Number.isFinite(start) && start <= now) return 'locked';
        return ['pre', 'upcoming'].includes(game.state) && Number.isFinite(start) ? 'upcoming' : 'unknown';
    };
    const byTeam = new Map();
    games.forEach(game => { byTeam.set(overviewNflTeam(game.home), game); byTeam.set(overviewNflTeam(game.away), game); });
    const complete = games.length > 0 && games.every(game => gameStatus(game) === 'final');
    const flags = [], lockedFlags = [];
    const addFlag = (flag, player) => {
        const status = gameStatus(byTeam.get(overviewNflTeam(player?.team)));
        const check = { ...flag, gameStatus: status };
        if (complete || ['final', 'live', 'locked'].includes(status)) lockedFlags.push(check);
        else flags.push(check);
    };
    if (known && !automatic) {
        const slots = Math.max(positions.length, roster.starters.length);
        for (let index = 0; index < slots; index++) {
            const pid = roster.starters[index], player = playersData[pid];
            const slot = positions[index] || 'Starter';
            if (!pid || String(pid) === '0') { if (!games.length || games.some(game => gameStatus(game) === 'upcoming')) flags.push({ pid: null, name: slot + ' slot', reason: 'Empty starter', kind: 'empty', gameStatus: 'unknown' }); continue; }
            if (!player) continue;
            const name = player.full_name || [player.first_name, player.last_name].filter(Boolean).join(' ') || 'Player ' + pid;
            const injury = String(player.injury_status || '').toLowerCase();
            let bye = null;
            try { bye = window.App?.NFLByes?.weekForPlayer?.(player, league?.season); } catch (_) { /* unavailable */ }
            if (Number(bye) > 0 && Number(bye) === Number(week)) addFlag({ pid, name, reason: 'Bye this week', kind: 'bye' }, player);
            else if (['out', 'ir', 'injured reserve', 'suspended', 'pup'].includes(injury)) addFlag({ pid, name, reason: 'Listed ' + player.injury_status, kind: 'out' }, player);
            else if (['doubtful', 'questionable'].includes(injury)) addFlag({ pid, name, reason: 'Monitor · ' + player.injury_status, kind: 'monitor' }, player);
            else if (Object.prototype.hasOwnProperty.call(player, 'team') && (!player.team || ['FA', 'FA*'].includes(String(player.team).toUpperCase()))) addFlag({ pid, name, reason: 'No NFL team listed', kind: 'unsigned' }, player);
        }
    }
    const upcoming = games.filter(game => gameStatus(game) === 'upcoming').sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff));
    const next = upcoming[0] || null;
    const starterTeams = known ? roster.starters.filter(pid => pid && String(pid) !== '0').map(pid => overviewNflTeam(playersData[pid]?.team)).filter(Boolean) : [];
    const countStarters = game => {
        const teams = [overviewNflTeam(game?.home), overviewNflTeam(game?.away)].filter(Boolean);
        return starterTeams.filter(team => teams.includes(team)).length;
    };
    const nextStarterGame = upcoming.find(game => countStarters(game) > 0) || null;
    const finalTeams = new Set([...byTeam].filter(([team, game]) => team && gameStatus(game) === 'final').map(([team]) => team));
    const starterProgress = { final: 0, live: 0, upcoming: 0 };
    for (const team of starterTeams) {
        const status = gameStatus(byTeam.get(team));
        if (Object.hasOwn(starterProgress, status)) starterProgress[status]++;
    }
    return { week, known, automatic, flags, lockedFlags, next, finalTeams, starterProgress, started: games.some(game => ['final','live','locked'].includes(gameStatus(game))), startersInNext: countStarters(next),
        nextStarterGame, startersInNextStarterGame: countStarters(nextStarterGame), live: games.some(game => ['live', 'locked'].includes(gameStatus(game))), complete };
}

function LeagueOverviewDecisions({ currentLeague, leagueSkin, myRoster, playersData, statsData, priorData, scoreBoard, odds, getOwnerName, setActiveTab, finishedPlayersTarget, featured }) {
    // This is always the current week, independent of the scoreboard's history picker.
    const week = window.App.LeagueLiveScores.currentWeek(currentLeague);
    const season = Number(currentLeague?.season);
    const liveSeason = Number(window.S?.nflState?.season) || new Date().getFullYear();
    const key = [currentLeague?.league_id || currentLeague?.id, season, week].join('|');
    const [schedule, setSchedule] = React.useState({ key: '', status: 'loading', games: [], now: Date.now() });
    React.useEffect(() => {
        let alive = true, pending = false;
        const context = window.App?.NflContext;
        const unavailable = () => setSchedule(previous => previous.key === key && previous.games.length
            ? { ...previous, status: 'stale', now: Date.now() } : { key, status: 'unavailable', games: [], now: Date.now() });
        if (!context?.loadScoreboard || season !== liveSeason || !(week >= 1 && week <= 18)) {
            setSchedule({ key, status: 'unavailable', games: [], now: Date.now() }); return;
        }
        const refresh = async () => {
            if (!alive || pending || document.visibilityState === 'hidden') return;
            pending = true;
            Promise.resolve().then(()=>context.load?.([week],season))
                .then(()=>{if(alive)refreshHistory(value=>value+1);}).catch(()=>{});
            Promise.resolve().then(()=>window.App?.WeeklyProj?.ensureWeekProjections?.(week)).catch(()=>{});
            try {
                const games = await context.loadScoreboard(week, season, 2);
                if (alive) {
                    if (Array.isArray(games) && games.length) setSchedule({ key, status: 'ready', games, now: Date.now() });
                    else unavailable();
                }
            } catch (_) { if (alive) unavailable(); }
            finally { pending = false; }
        };
        refresh();
        const timer = setInterval(refresh, 60000);
        document.addEventListener('visibilitychange', refresh);
        return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
    }, [key, liveSeason]);
    const current = schedule.key === key ? schedule : { status: 'loading', games: [], now: Date.now() };
    const submitted = window.App.LeagueLiveScores.submittedRoster(currentLeague, myRoster, scoreBoard);
    const decision = buildLeagueOverviewDecision({ league: currentLeague, roster: submitted, playersData, skin: leagueSkin, week, games: current.games, now: current.now });
    const [insightRevision, refreshHistory] = React.useState(0);
    React.useEffect(() => {
        const refresh = () => refreshHistory(value => value + 1);
        const signals=['wr:weekly-points-loaded','wr:projections-loaded','wr:gm-mode-changed','wr:player-tags-changed','wr:roster-data-updated','wr:auth-changed'];
        signals.forEach(event=>window.addEventListener(event,refresh));
        window.App?.WeeklyProj?.ensureWeekProjections?.(week);
        return () => signals.forEach(event=>window.removeEventListener(event,refresh));
    }, [key]);
    const wp = window.App.WeeklyProj, state = window.S;
    const historyScope = wp?.weeklyPointsScope?.(currentLeague?.league_id || currentLeague?.id, season, currentLeague?.scoring_settings);
    const historyReady = season === liveSeason && (!state?.nflState?.season_type || state.nflState.season_type === 'regular')
        && scoreBoard?.supported && week >= 2 && historyScope
        && state?.weeklyPlayerPointsScope === historyScope && state.weeklyPlayerPointsComplete === true
        && Number(state.weeklyPlayerPointsThroughWeek) >= week - 1;
    const inMatchup = finishedPlayersTarget !== undefined;
    const showCurrentResults = inMatchup && season === liveSeason && scoreBoard?.supported && scoreBoard.week === week;
    const finishedKey = (historyReady || showCurrentResults) && decision.finalTeams.size ? key + '|' + [...decision.finalTeams].sort().join(',') : '';
    const [played, setPlayed] = React.useState({ key: '', stats: {} });
    React.useEffect(() => {
        const sos = window.App?.SOS;
        if (!finishedKey || !sos?.getWeekStats) return;
        let active = true;
        Promise.resolve(sos.getWeekStats(season, week, 'regular')).then(stats => {
            if (active && stats) setPlayed({ key, stats });
        }).catch(() => {});
        return () => { active = false; };
    }, [finishedKey]);
    const results = historyReady || showCurrentResults ? buildLeagueOverviewForm({
        board: scoreBoard, roster: submitted, week, finalTeams: decision.finalTeams, playersData,
        historyFor: historyReady ? wp.weeklyHistory : () => [], includeAll: inMatchup,
        playedStats: played.key === key ? played.stats : {},
    }) : [];
    const form = results.filter(row => row.delta != null && Math.abs(row.delta) >= 0.05);
    const displayedResults = inMatchup ? [...results].sort((a, b) => Number(b.starter) - Number(a.starter) || b.points - a.points || a.name.localeCompare(b.name)) : form;
    const started = season === liveSeason && decision.started;
    const topicEnabled = topic => window.WR?.AlexSettings?.isTopicEnabled?.(topic) !== false;
    const showCupTopic = topicEnabled('cups');
    const showPerformance = topicEnabled('performance');
    const showLeagueOutlook = topicEnabled('leagueOutlook');
    const showLineup = topicEnabled('startSit');
    const cupKey = [currentLeague?.league_id || currentLeague?.id, season].join('|');
    const [cupState, setCupState] = React.useState({ key: '', status: 'loading', cup: null });
    React.useEffect(() => {
        const db = window.App?.OD?.getClient?.() || window.OD?.getClient?.();
        if (!started || !showCupTopic || !db) return;
        let alive = true, pending = false;
        const refresh = async () => {
            if (!alive || pending || document.visibilityState === 'hidden') return;
            pending = true;
            try {
                const { data, error } = await db.functions.invoke('league-cup', { body: {
                    action: 'load', leagueId: String(currentLeague.league_id || currentLeague.id), season: String(season),
                } });
                if (error || data?.error || !data || !Object.hasOwn(data, 'cup')
                    || data.cup !== null && leagueOverviewCupParticipants(data.cup?.state) === null) throw Error('Cup unavailable');
                if (alive) setCupState({ key: cupKey, status: 'ready', cup: data.cup?.state || null });
            } catch (_) {
                // A failed discovery is not evidence that this league has a Cup.
                // Keep only a Cup previously confirmed for this league and season.
                if (alive) setCupState(previous => ({ key: cupKey, status: 'unavailable', cup: previous.key === cupKey && leagueOverviewCupParticipants(previous.cup) !== null ? previous.cup : null }));
            }
            finally { pending = false; }
        };
        refresh();
        const timer = setInterval(refresh, 60000);
        document.addEventListener('visibilitychange', refresh);
        return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
    }, [cupKey, started, showCupTopic]);
    const ownerName = id => getOwnerName?.(id) || 'Team ' + id;
    let projections = {};
    if ((started || featured) && wp?.projectRoster) {
        try { projections = wp.projectRoster([...new Set((scoreBoard?.rows || []).flatMap(row => row.starters || []).filter(pid => pid && String(pid) !== '0'))], {
            playersData, statsData: statsData || window._wrStatsData || {}, priorData: priorData || state?.priorData || {}, scoring: currentLeague?.scoring_settings || {}, week,
        }); } catch (_) { /* incomplete forecasts stay unavailable */ }
    }
    const outlook = started ? buildLeagueOverviewOutlook({ board: current.status === 'ready' ? scoreBoard : null, roster: submitted, league: currentLeague, week,
        games: current.games, playersData, projections, odds, name: ownerName,
        chopped: leagueSkin?.type === 'chopped' || !!window.App.Chopped?.isChopped?.(currentLeague) }) : null;
    // Historical browsing cannot supply the featured team's starters,
    // schedule or projections. Use the same evidence as Ask Alex.
    const pair = featured?.week === week && current.status === 'ready' && scoreBoard?.week === week
        && window.App.LeagueLiveScores.pairFor(scoreBoard.rows, myRoster?.roster_id);
    const featuredRows = pair && !window.App.LeagueLiveScores.interruptionLabel(pair.mine, pair.opponent)
        && [pair.mine, pair.opponent].every(row => featured.teams?.[row.roster_id])
        ? [pair.mine, pair.opponent] : [];
    const cupIds = leagueOverviewCupParticipants(cupState.cup);
    const knownCup = showCupTopic && cupState.key === cupKey && Array.isArray(cupIds) ? cupState.cup : null;
    const cupParticipant = !!knownCup && myRoster?.roster_id != null && Array.isArray(cupIds) && cupIds.some(id => String(id) === String(myRoster.roster_id));
    const cupScorePreview = window.WoeppelCup?.scorePreview?.(cupState.status === 'ready' ? knownCup : null, week, scoreBoard);
    const cup = knownCup && cupState.status === 'ready' ? buildLeagueOverviewCup({
        cup: cupState.cup, week, rosterId: myRoster?.roster_id, finishes: outlook?.finishes, liveScores: cupScorePreview?.scores, name: ownerName,
    }) : null;
    const [, refreshPreferences] = React.useState(0);
    React.useEffect(() => window.WR?.AlexSettings?.subscribe?.(() => refreshPreferences(value => value + 1)), []);
    const showPlayoffs = showLeagueOutlook && leagueSkin?.features?.showPlayoffOdds !== false && leagueSkin?.type !== 'chopped'
        && Number(currentLeague?.settings?.playoff_teams) > 0 && week < Number(currentLeague?.settings?.playoff_week_start);
    const nextGame = decision.nextStarterGame || decision.next;
    const nextStarters = decision.nextStarterGame ? decision.startersInNextStarterGame : decision.startersInNext;
    const nextLabel = nextGame ? new Date(nextGame.kickoff).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : null;
    const scheduleLabel = nextLabel ? (decision.nextStarterGame ? 'Your next kickoff · ' : 'Next NFL kickoff · ') + nextLabel
        : decision.live ? 'NFL games are underway' : decision.complete ? 'This week’s NFL games are complete' : current.status === 'loading' ? 'Checking kickoff times…' : 'Kickoff times unavailable. Verify before changing starters.';
    const actionableFlags = current.status === 'ready' ? decision.flags.filter(flag => flag.gameStatus === 'upcoming' || (decision.next && ['bye', 'empty', 'unsigned'].includes(flag.kind))) : [];
    const taxi = window.WR?.useOverviewTaxi?.({
        league:currentLeague,skin:leagueSkin,roster:myRoster,players:playersData,statsData,priorData,
        submitted,scoreBoard,schedule:current,week,revision:insightRevision,
        enabled:showLineup && decision.known && !decision.spectator && !decision.automatic && !decision.complete
            && leagueSkin?.features?.showGameDay!==false && season===liveSeason && !!window.WR?.TaxiOpportunity
    });
    const ask = () => {
        const taxiPromotion = taxi && topicEnabled('startSit')
            ? window.App?.RosterLineupLens?.taxiEvidence?.(taxi.review,currentLeague,myRoster,week) : null;
        const topics = [showLineup && 'lineup', showPerformance && 'finished-player performance', showLeagueOutlook && 'league outlook', cup && 'Cup outlook'].filter(Boolean);
        const evidence = {
            leagueId: currentLeague?.league_id || currentLeague?.id, season: currentLeague?.season, rosterId: myRoster?.roster_id, week, requestedTopics: topics,
            ...(taxiPromotion ? {taxiPromotion} : {}),
            ...(showLineup ? { rosterKnown: decision.known, automaticLineup: decision.automatic, starterChecks: actionableFlags,
                unverifiedStarterChecks: decision.flags.filter(flag => !actionableFlags.includes(flag)), lockedStarterChecks: decision.lockedFlags,
                nextKickoff: nextGame ? { home: nextGame.home, away: nextGame.away, kickoff: nextGame.kickoff, startersInGame: nextStarters, scope: decision.nextStarterGame ? 'your starters' : 'NFL' } : null, scheduleStatus: current.status } : {}),
            ...(showPerformance ? { finishedPlayerForm: form } : {}),
            ...(showLeagueOutlook ? { matchup: outlook ? { headline: outlook.headline, detail: outlook.detail, result: outlook.result, final: outlook.final } : null,
                ...(outlook?.chop ? { survival: outlook.chop } : {}), ...(showPlayoffs ? { playoff: outlook?.playoff } : {}) } : {}),
            ...(cup ? { cup } : {}),
        };
        window.dispatchEvent(new CustomEvent('wr:mission-alex-open', { detail: {
            title: started ? 'Your week so far' : 'Your next move',
            kind: 'league-outlook', evidence,
            ...(taxiPromotion ? {taxiCheck: taxi.review} : {}),
            prompt: !topics.length ? '' : started ? 'How is my week going?' : 'What should I do next in this league?',
            guidance: 'Discuss only the requested topics and competitions with supplied evidence. '
                + (taxiPromotion ? 'Taxi gains are incremental to the best active lineup. Activation is required before starting. Preserve the roster-space and taxi-return limits. Never invent a drop or claim a move was made. ' : '')
                + (topics.length ? '' : 'My proactive topics are off; ask what I want help with. ')
                + (showPlayoffs ? '. Playoff percentages are season-model estimates conditional on a win or loss, not live win probabilities.' : '')
                + (cup ? ' Cup forecasts are hypothetical, not finalized results.' : '')
                + ' Listed injury statuses may be stale. Do not recommend replacing players whose games are live, locked, final, or unverified. Confirm current player availability and league lock rules before suggesting a change. Do not invent a waiver deadline, projections, or odds; no move has been submitted.',
        } }));
    };
    const primaryFlag = actionableFlags[0];
    const primaryMove = (() => {
        if (decision.spectator) return null;
        if (decision.automatic) return { message: 'Review your roster depth.', detail: 'Your league sets the scoring lineup automatically.', action: 'Roster', tab: 'myteam' };
        if (!decision.known || !primaryFlag) return null;
        if (primaryFlag.kind === 'empty') return { message: 'Fill your ' + primaryFlag.name + '.', action: 'Game Day', tab: 'lineup' };
        if (primaryFlag.kind === 'bye') return { message: 'Replace ' + primaryFlag.name + '.', detail: 'Bye this week.', action: 'Game Day', tab: 'lineup' };
        if (primaryFlag.kind === 'out') return { message: (primaryFlag.gameStatus === 'upcoming' ? 'Replace ' : 'Check availability for ') + primaryFlag.name + '.', detail: 'Listed unavailable for an upcoming game.', action: 'Game Day', tab: 'lineup' };
        if (primaryFlag.kind === 'unsigned') return { message: 'Replace ' + primaryFlag.name + '.', detail: 'No NFL team is listed.', action: 'Game Day', tab: 'lineup' };
        const status = String(primaryFlag.reason || 'needs monitoring').replace(/^Monitor\s*·\s*/i, '');
        return { message: 'Have a backup for ' + primaryFlag.name + '.', detail: 'Listed ' + status + '.', action: 'Game Day', tab: 'lineup' };
    })();
    const starterProgress = [['live', 'playing now'], ['upcoming', 'yet to play'], ['final', 'finished']]
        .filter(([status]) => decision.starterProgress[status])
        .map(([status, label]) => decision.starterProgress[status] + ' ' + label).join(' · ');
    if (decision.spectator) return null;
    const showAverages = displayedResults.some(player => player.average != null);
    const renderFormPlayer = player => {
        const direction = player.delta == null || Math.abs(player.delta) < 0.005 ? 'neutral' : player.delta > 0 ? 'above' : 'below';
        return <li key={player.pid} data-trend={direction}>
            <strong className="mc-form-name" aria-label={player.name + (player.starter ? '' : ', bench')}>{player.name}{inMatchup && !player.starter && <small>Bench</small>}</strong>
            <span className="mc-form-final" aria-label={'Final score: ' + player.points.toFixed(2) + ' points'}>{player.points.toFixed(2)}</span>
            {showAverages && <span className="mc-form-average" aria-label={player.average == null ? 'Season average unavailable' : 'Season average: ' + player.average.toFixed(1) + ' points'}>{player.average == null ? '—' : player.average.toFixed(1)}</span>}
            {showAverages && <span className="mc-form-delta" aria-label={player.delta == null ? 'Difference unavailable' : direction === 'neutral' ? 'At season average' : Math.abs(player.delta).toFixed(2) + ' points ' + direction + ' season average'}><strong>{player.delta == null ? '—' : direction === 'neutral' ? '0.00' : (player.delta > 0 ? '+' : '−') + Math.abs(player.delta).toFixed(2)}</strong></span>}
        </li>;
    };
    const resultTable = <div className="mc-overview-form" data-scores-only={!showAverages || undefined}>
        <div className="mc-form-columns"><span id="mc-overview-form-heading">{inMatchup ? 'Player' : 'Finished players'}</span><span>Final</span>{showAverages && <><span>Avg</span><span aria-label="Difference from average">+/−</span></>}</div>
        <ul aria-labelledby="mc-overview-form-heading">{(inMatchup ? displayedResults : displayedResults.slice(0, 3)).map(renderFormPlayer)}</ul>
        {!inMatchup && displayedResults.length > 3 && <details><summary>{displayedResults.length - 3} more player {displayedResults.length === 4 ? 'result' : 'results'}</summary><ul aria-label="More of your player results">{displayedResults.slice(3).map(renderFormPlayer)}</ul></details>}
    </div>;
    const playerResults = !displayedResults.length ? null : inMatchup
        ? <details key={week}><summary>Finished players · {displayedResults.length}</summary>{resultTable}</details>
        : showPerformance ? resultTable : null;

    return <section className="mc-overview-decisions" aria-label="Alex Insights" data-lineup-alert={showLineup && !!primaryFlag || undefined}>
        {featuredRows.map(row => ReactDOM.createPortal(
            window.App.SportsScore.finishLine(window.App.LeagueLiveScores.finishReading(row, playersData, current.games, currentLeague, week, projections, scoreBoard)),
            featured.teams[row.roster_id], String(row.roster_id)))}
        <header><div><strong>Alex Insights</strong>{!inMatchup && !!week && <span className="mc-insights-week">Week {week}{decision.live ? ' · Live' : ''}</span>}</div><button type="button" className="mc-insights-settings" aria-label="Alex settings for all leagues" onClick={() => setActiveTab?.('gm-settings')}>Settings</button></header>
        {started ? <div className="mc-live-week">
            {showLeagueOutlook && outlook?.chop && <div className="mc-week-impact mc-chop-insight" aria-label="Your Chopped survival outlook">
                <strong>{outlook.chop.title}</strong>
                {(outlook.chop.noMoves || outlook.chop.conditional) && <div className="mc-insight-statuses">{outlook.chop.noMoves && <span title="Starting lineup locked">Locked</span>}{outlook.chop.conditional && <span>If they play</span>}</div>}
                <p data-tone={outlook.chop.tone}>{outlook.chop.detail}</p>
            </div>}
            {inMatchup ? (finishedPlayersTarget && playerResults ? ReactDOM.createPortal(playerResults, finishedPlayersTarget) : null) : playerResults}
            {inMatchup && showLineup && !decision.automatic && (primaryFlag || decision.nextStarterGame || decision.starterProgress.live > 0) && <div className="mc-primary-move">
                <div><h3>{primaryFlag ? primaryMove.message : decision.nextStarterGame ? 'Your next starters' : 'Your starting lineup'}</h3>
                    {primaryFlag && primaryMove.detail && <p className="mc-next-note">{primaryMove.detail}</p>}
                    {starterProgress && (primaryFlag || !finishedPlayersTarget) && <p className="mc-next-note">{starterProgress}</p>}
                    {decision.nextStarterGame && <p className="mc-next-kickoff">{scheduleLabel} · {nextStarters} {nextStarters === 1 ? 'starter' : 'starters'}</p>}
                </div>
                {!taxi && <button type="button" onClick={() => setActiveTab?.('lineup')}>Game Day →</button>}
            </div>}
            {showPlayoffs && <div className="mc-week-impact" aria-label="Your playoff impact">
                <strong>Playoff outlook</strong>
                {outlook.playoff ? (() => {
                    const impact = outlook.playoff, pct = window.App.PlayoffOdds?.formatPct || (value => value == null ? '—' : value + '%');
                    const [current, win, loss] = [impact.current, impact.ifWin, impact.ifLose].map(pct);
                    if (current === win && win === loss) return <p>{current} entering the week</p>;
                    const pick = outlook.result;
                    const context = outlook.final ? ' · final' : ' · projected';
                    return <p>{current} entering the week · <span data-tone="good">{win} with a win{pick === 'win' ? context : ''}</span> · <span data-tone="bad">{loss} with a loss{pick === 'loss' ? context : ''}</span></p>;
                })() : <p>{['idle','loading'].includes(odds?.status) ? 'Loading…' : 'Weekly impact unavailable.'}</p>}
            </div>}
            {cup && <div className="mc-week-impact" aria-label="Your Cup outlook"><strong>{cup.title}{cupScorePreview?.live && <span className="mc-mobile-status" aria-label="Live scores, not finalized"> · Live</span>}</strong>{cup.scoreText && <p className="mc-cup-score">{cup.scoreText}</p>}<p data-tone={cup.tone}>{cup.detail}</p></div>}
            {cupParticipant && knownCup?.locked && knownCup.enabled !== false && cupState.status === 'unavailable' && <p className="mc-next-note">Cup outlook could not refresh.</p>}
        </div> : showLineup ? <>
        {primaryMove && <div className="mc-primary-move">
            <div><h3>{primaryMove.message}</h3>{primaryMove.detail && <p className="mc-next-note">{primaryMove.detail}</p>}</div>
            {(!taxi || primaryMove.tab!=='lineup') && <button type="button" onClick={() => setActiveTab?.(primaryMove.tab)}>{primaryMove.action} →</button>}
        </div>}
        {!decision.known && <p className="mc-next-note">Starter details have not loaded yet.</p>}
        <p className="mc-next-kickoff">{scheduleLabel}{nextStarters > 0 ? ' · ' + nextStarters + (nextStarters === 1 ? ' starter' : ' starters') : ''}</p>
        {actionableFlags.length > 1 && <p className="mc-next-more">+{actionableFlags.length - 1} more lineup {actionableFlags.length === 2 ? 'issue' : 'issues'} to review in Game Day</p>}
        </> : null}
        {taxi && <window.WR.TaxiOpportunity candidate={taxi.candidate} guard={taxi.guard} onReview={()=>setActiveTab?.('lineup')} />}
        <div className="mc-next-actions">{!taxi && !started && showLineup && !primaryMove && leagueSkin?.features?.showGameDay !== false && <button type="button" onClick={() => setActiveTab?.('lineup')}>Lineup</button>}{(started ? showLeagueOutlook : topicEnabled('waivers')) && <button type="button" onClick={() => setActiveTab?.(started ? 'central' : 'fa')}>{started ? 'League outlook' : 'Explore waivers'}</button>}<button type="button" onClick={ask}>Ask Alex</button></div>
    </section>;
}

// Mount only when Playoff Picture is open. Never infer opponents from the
// order of the standings, particularly after a division berth or reseeding.
function LeagueCentralBracket({ league, teams, onOpenTeam, revision }) {
    const [draw, setDraw] = React.useState(null);
    const [retry, setRetry] = React.useState(0);
    React.useEffect(() => {
        const controller = new AbortController();
        const signal = controller.signal;
        window.WrWirePlayoffs.load({ league, signal, force: retry > 0 }).then(data => {
            if (!signal.aborted) setDraw(data);
        }).catch(() => { if (!signal.aborted) setDraw({ status: 'error' }); });
        return () => controller.abort();
    }, [league, revision, retry]);
    if (!draw) return <p className="lct-note" role="status">Loading bracket…</p>;
    const scope = window.App.LeagueLiveScores.scoreScope;
    const official = ['ready', 'partial'].includes(draw.status) && draw.provisional === false &&
        draw.league && scope && scope(draw.league) === scope(league);
    const round = official && (draw.rounds?.find(r => r.games.some(g => !g.winnerId)) || draw.rounds?.at(-1));
    if (!round?.games?.length) {
        return <div className="lct-draw-status">
            <span role="status">{draw.status === 'empty' || draw.provisional ? 'Official bracket pending.' : 'Official bracket unavailable.'}</span>
            <button type="button" onClick={() => { setDraw(null); setRetry(n => n + 1); }}>Retry</button>
        </div>;
    }
    const entrant = (team, winnerId) => {
        const row = team.id && teams.find(t => String(t.rosterId) === team.id);
        const winner = team.id && team.id === winnerId;
        const value = Number.isFinite(team.points) ? team.points.toFixed(2)
            : row && !winnerId ? row.wins + '–' + row.losses + (row.ties ? '–' + row.ties : '') : null;
        return <div className="lct-draw-team">
            {row && onOpenTeam ? <button type="button" aria-label={team.name + ', team profile'}
                onClick={() => onOpenTeam(row.rosterId, row)}>{team.name}</button> : <strong>{team.name}</strong>}
            {winner && <span className="lct-draw-result">{round === draw.rounds.at(-1) ? 'Champion' : 'Won'}</span>}
            {value && <span className="lct-draw-value">{value}</span>}
        </div>;
    };
    return <section className="lct-draw" aria-label="Official bracket">
        <h3>{round.label}{round.weeks.length > 0 && ' · ' + (round.weeks.length === 1 ? 'Week ' : 'Weeks ') + round.weeks.join('–')} · Official</h3>
        <ul>{round.games.map(game => <li key={game.id}>
            {game.teams.map((team, side) => <React.Fragment key={side}>{entrant(team, game.winnerId)}</React.Fragment>)}
        </li>)}</ul>
        {round.byes.length > 0 && <>
            <h3>{round.byes.length === 1 ? 'First-round bye' : 'First-round byes'}</h3>
            <ul className="lct-draw-byes">{round.byes.map(team => <li key={team.id}>{entrant(team)}</li>)}</ul>
        </>}
    </section>;
}

function LeagueCentralTab({
    standardLeague, weekHistoryScope,
    currentLeague,
    leagueSkin,
    myRoster,
    playersData,
    statsData,
    priorData,
    standings,
    transactions,
    getOwnerName,
    getPlayerName,
    setActiveTab,
    onOpenTeam,
    overview = false,
    sportsOverview = false,
    finishedPlayersTarget,
    onPlayoffLedger,
    // Merged-home mode (redraft / chopped): this tab IS the landing page, so
    // it also carries the intelligence briefing and the Home widget grid.
    // Both arrive as ready-built elements from league-detail.js rather than as
    // prop bundles — this component owns the layout, not the wiring.
    homeMerged,
    briefSlot,
    kpiSlot,
    renderSeasonView,
}) {
    const GOLD = 'var(--gold, #d4af37)';
    const SILVER = 'var(--silver, #bdb8ad)';
    const WHITE = 'var(--white, #f5f2ea)';
    const MUTED = 'var(--text-muted, #8d887e)';
    const FAINT = 'var(--text-faint, rgba(189,184,173,0.62))';
    const GOOD = 'var(--good, #2ecc71)';
    const INFO = 'var(--info, #5dade2)';
    const PANEL = 'var(--off-black, #1b1b22)';
    const WELL = 'var(--black, #121217)';
    const LINE = 'rgba(212,175,55,0.16)';
    const RAJ = 'var(--font-title, "Rajdhani", sans-serif)';
    const DM = 'var(--font-body, "DM Sans", sans-serif)';
    const MONO = 'var(--font-mono, "JetBrains Mono", monospace)';
    const mono = { fontFamily: MONO, fontVariantNumeric: 'tabular-nums' };
    const microHdr = { fontFamily: MONO, fontSize: '0.6875rem', fontWeight: 600, color: MUTED, letterSpacing: '0.08em', textTransform: 'uppercase' };
    const sameId = (a, b) => String(a) === String(b);

    const resolvedLeagueSkin = leagueSkin || window.App?.LeagueSkin?.getCurrent?.() || null;
    const isChopped = window.App?.Chopped?.isChopped?.(currentLeague) || resolvedLeagueSkin?.type === 'chopped';
    const spectator = window.App?.Chopped?.spectator?.(currentLeague, myRoster);
    const vp = window.WR?.useViewport?.() || {};
    const isPhone = !!vp.isPhone;

    const leagueId = currentLeague?.league_id || currentLeague?.id || '';
    const season = currentLeague?.season || '';
    const noPlayoffs = resolvedLeagueSkin?.features?.showPlayoffOdds === false;

    const _getPlayerName = getPlayerName || (pid => playersData?.[pid]?.full_name || ('Player ' + pid));
    const _getOwnerName = getOwnerName || (rosterId => {
        const r = currentLeague?.rosters?.find(x => x.roster_id === rosterId);
        const u = currentLeague?.users?.find(x => x.user_id === r?.owner_id);
        return u?.display_name || u?.username || 'Unknown';
    });

    const service = window.App?.PlayoffOdds;
    const oddsRevision = service?.useRevision?.(currentLeague,!noPlayoffs);
    const seasonOver = ['complete','offseason'].includes(resolvedLeagueSkin?.phase);
    const oddsKey = [leagueId, season, oddsRevision, myRoster?.roster_id,seasonOver,noPlayoffs].join('|');
    const [oddsState, setOddsState] = React.useState({ status: 'idle' });
    const odds = oddsState.key === oddsKey ? oddsState : { status:'idle' };
    const qualification = {ledger:odds.ledger, seedingRule:odds.seedingRule, seedReport:odds.seedReport,
        forecastHold:odds.forecastHold || (service?.load && !noPlayoffs && odds.status!=='ready' ? 'Verifying the playoff field.' : '')};
    React.useEffect(() => {
        if (noPlayoffs || !service?.load || !currentLeague) return;
        const controller = new AbortController();
        const signal = controller.signal;
        setOddsState({status:'loading',key:oddsKey});
        service.load({league:currentLeague, myRosterId:myRoster?.roster_id,seasonOver,signal}).then(data=>{
            if (signal.aborted) return;
            setOddsState({...data,status:'ready',key:oddsKey});
            // Reuse the same regular-season ledger for verified bracket seeds.
            onPlayoffLedger?.(data.ended && data.ledger?.complete ? data.ledger : null);
        }).catch(()=>{
            if (signal.aborted) return;
            setOddsState({status:'error',key:oddsKey,forecastHold:'Scores unavailable.'});
            onPlayoffLedger?.(null);
        });
        return ()=>controller.abort();
    }, [oddsKey, service, onPlayoffLedger]);

    // ── This week's scoreboard ──
    const scoreKey = weekHistoryScope || [leagueId, season, myRoster?.roster_id, overview].join('|');
    const [scoreSelection, setScoreSelection] = React.useState(() => {
        const saved = weekHistoryScope && window.WR.Journey?.read('scoreboard', weekHistoryScope);
        return Number.isInteger(saved?.week) && saved.week >= 1 && saved.week <= 18
            ? { key: scoreKey, week: saved.week, open: Array.isArray(saved.open) ? saved.open : [] } : null;
    });
    const scoreWeek = scoreSelection?.key === scoreKey ? scoreSelection.week : window.App.LeagueLiveScores.currentWeek(currentLeague);
    const openGames = scoreSelection?.key === scoreKey ? scoreSelection.open : [];
    const rememberScores = (week, open = []) => {
        setScoreSelection({ key: scoreKey, week, open });
        if (weekHistoryScope) window.WR.Journey?.save('scoreboard', weekHistoryScope, { week, open });
    };
    const board = window.App.LeagueLiveScores.useScores({ league: currentLeague, week: scoreWeek });
    const liveContext = window.App.LeagueLiveTable?.useContext({ league: currentLeague, board, playersData });
    // Browsing past scores must not turn the automatic home board historical.
    // Share the existing current-week subscriptions unless a history view needs
    // a separate current feed; disabled hooks create no additional requests.
    const currentWeek = window.App.LeagueLiveScores.currentWeek(currentLeague);
    const separateOverviewFeed = overview && Number(scoreWeek) !== Number(currentWeek);
    const overviewBoardFeed = window.App.LeagueLiveScores.useScores({ league: currentLeague, week: currentWeek, enabled: separateOverviewFeed });
    const overviewContextFeed = window.App.LeagueLiveTable?.useContext({ league: currentLeague, board: overviewBoardFeed, playersData, enabled: separateOverviewFeed && !isChopped });
    const overviewBoard = separateOverviewFeed ? overviewBoardFeed : board;
    const overviewContext = separateOverviewFeed ? overviewContextFeed : liveContext;
    const [tableSource, setTableSource] = React.useState('live');

    const weekHasScores = board.rows.filter(r => Number(r.points) > 0).length >= 2;
    const statWeek = board.week ? Math.max(1, weekHasScores ? board.week : board.week - 1) : null;

    // ── Stat leaders — week AND season, keeping the RAW stat line ──
    // The raw line is what lets the Stats panel render real position columns
    // (CMP%/YPA for a QB, TGT/REC for a WR, TKL/SACK for IDP) through
    // App.StatCatalog rather than points-only. Same field vocabulary either
    // way: SOS.getWeekStats for a week, fetchSeasonStats for the season
    // aggregate (see js/shared/stat-catalog.js's header note).
    const [statScope, setStatScope] = React.useState('week'); // 'week' | 'season'
    const [leaders, setLeaders] = React.useState({ status: 'idle', week: null, rows: [] });
    const [seasonLeaders, setSeasonLeaders] = React.useState({ status: 'idle', rows: [] });

    // Shared: raw {pid: statLine} -> scored, sorted rows for every rostered player.
    const buildLeaderRows = React.useCallback((statsByPid, period) => {
        const scoring = currentLeague?.scoring_settings || {};
        const scope = { period, season, week: period === 'week' ? statWeek : null, nativeOnly: window.App?.LeagueStats?.nativeOnly?.(currentLeague) };
        const calculate = (raw, rules, position) => window.calcFantasyPts.observed
            ? window.calcFantasyPts.observed(raw, rules, position, scope).points
            : window.calcFantasyPts(raw, rules, position, period);
        const scorePlayer = window.App?.LeagueLiveScores?.rosterScorer?.(currentLeague, calculate)
            || ((raw, position) => calculate(raw, scoring, position));
        const seen = new Set();
        const rows = [];
        (currentLeague?.rosters || []).forEach(r => {
            (r.players || []).forEach(pid => {
                if (seen.has(pid)) return;
                seen.add(pid);
                const raw = statsByPid[pid];
                if (!raw) return;
                const player = playersData?.[pid] || {};
                const position = player.position || player.fantasy_positions?.[0] || (/^[A-Z]{2,3}$/.test(pid) ? 'DEF' : '');
                const pts = scorePlayer(raw, position, pid);
                if (!Number.isFinite(pts)) return;
                rows.push({
                    pid, raw, pts,
                    pos: window.App?.normPos?.(position) || position || '??',
                    name: _getPlayerName(pid), team: player.team || '', rosterId: r.roster_id,
                });
            });
        });
        rows.sort((a, b) => b.pts - a.pts);
        return rows;
    }, [currentLeague, playersData, season, statWeek]);

    React.useEffect(() => {
        const SOS = window.App?.SOS;
        if (!SOS?.getWeekStats || typeof window.calcFantasyPts !== 'function' || !currentLeague || !statWeek) return undefined;
        let alive = true;
        setLeaders(s => ({ ...s, status: 'loading', week: statWeek }));
        Promise.resolve(SOS.getWeekStats(season, statWeek)).then(weekStats => {
            if (!alive) return;
            setLeaders({ status: 'ready', week: statWeek, rows: buildLeaderRows(weekStats || {}, 'week') });
        }).catch(e => { window.wrLog?.('leagueCentral.leaders', e); if (alive) setLeaders({ status: 'error', week: statWeek, rows: [] }); });
        return () => { alive = false; };
    }, [leagueId, statWeek, season, buildLeaderRows]);

    // The provider caches season totals. Keep the read alive through its own
    // loading state and discard completions for a different scope or league.
    React.useEffect(() => {
        if (statScope !== 'season') return;
        if (typeof window.fetchSeasonStats !== 'function' || typeof window.calcFantasyPts !== 'function' || !currentLeague) {
            setSeasonLeaders({ status: 'unavailable', rows: [] });
            return;
        }
        let alive = true;
        setSeasonLeaders({ status: 'loading', rows: [] });
        Promise.resolve(window.fetchSeasonStats(Number(season) || new Date().getFullYear()))
            .then(data => { if (alive) setSeasonLeaders({ status: 'ready', rows: buildLeaderRows(data || {}, 'season') }); })
            .catch(e => { window.wrLog?.('leagueCentral.seasonLeaders', e); if (alive) setSeasonLeaders({ status: 'error', rows: [] }); });
        return () => { alive = false; };
    }, [statScope, leagueId, season, currentLeague, buildLeaderRows]);

    // ── Divisions ──
    const metadata = currentLeague?.metadata || {};
    const getDivisionKey = (rosterId) => {
        const r = currentLeague?.rosters?.find(x => sameId(x.roster_id, rosterId));
        return String(r?.settings?.division ?? 0);
    };
    const getDivisionName = (key) => metadata['division_' + key + '_name'] || metadata['division_' + key] || ('Division ' + key);
    const declaredDivisionKeys = (currentLeague?.rosters || []).map(roster => roster.settings?.division);
    const hasDivisions = (Number(currentLeague?.settings?.divisions) || 0) >= 2
        && (currentLeague?.rosters || []).length > 0
        && declaredDivisionKeys.every(key => key != null && String(key).trim() !== '')
        && new Set(declaredDivisionKeys.map(String)).size === Number(currentLeague.settings.divisions);
    const [standingsView, setStandingsView] = React.useState('overall');

    // ── Merge standings + playoff sim + PA + streak ──
    const enrichedStandings = React.useMemo(() => {
        return (standings || []).map(team => {
            const roster = currentLeague?.rosters?.find(r => sameId(r.roster_id, team.rosterId));
            const pf = roster?.settings?.fpts == null ? team.pointsFor : roster.settings.fpts + ((roster.settings.fpts_decimal || 0) / 100);
            const pa = (roster?.settings?.fpts_against || 0) + ((roster?.settings?.fpts_against_decimal || 0) / 100);
            const simRow = odds.sim?.rows?.find(r => sameId(r.rosterId, team.rosterId));
            const luckRow = odds.ledger?.rows?.find(r => sameId(r.rosterId, team.rosterId));
            let streak = null;
            // Soccer-style form guide: the last 5 results oldest -> newest.
            // Same weekly ledger the streak is derived from, so the two can
            // never disagree.
            let form = [];
            if (luckRow?.weekly?.length) {
                const played = [...luckRow.weekly].filter(g => g.result).sort((a, b) => b.week - a.week);
                if (played.length) {
                    const r = played[0].result;
                    let n = 0;
                    for (const g of played) { if (g.result === r) n++; else break; }
                    streak = r + n;
                    form = played.slice(0, 5).reverse().map(g => ({ week: g.week, result: g.result, pts: g.pts }));
                }
            }
            return {
                ...team,
                pointsFor: Number.isFinite(roster?.settings?.fpts) ? pf : team.pointsFor ?? null,
                pointsAgainst: Number.isFinite(roster?.settings?.fpts_against) ? pa : team.pointsAgainst ?? null,
                division: getDivisionKey(team.rosterId),
                streak,
                form,
                oddsRecord: simRow?.record,
                playoffPct: simRow ? simRow.playoffPct : null,
                byePct: simRow ? simRow.byePct : null,
                titlePct: simRow ? simRow.titlePct : null,
                projWins: simRow ? simRow.projWins : null,
                projLosses: simRow ? simRow.projLosses : null,
            };
        });
    }, [standings, currentLeague, odds.sim, odds.ledger]);

    const liveTable = React.useMemo(() => {
        if (!liveContext?.enabled || !window.App.LeagueLiveStandings) return null;
        if (!['ready', 'refreshing', 'stale'].includes(liveContext.history.status) || !liveContext.history.updatedAt) return null;
        return window.App.LeagueLiveStandings.compute({
            league: currentLeague, standings: enrichedStandings, priorWeeks: liveContext.history.priorWeeks,
            board, week: board.week, currentWeek: liveContext.currentWeek, started: false,
            startedRosterIds: liveContext.startedRosterIds,
        });
    }, [currentLeague, enrichedStandings, board, liveContext?.history, liveContext?.startedRosterIds]);
    const showLive = tableSource === 'live' && !!liveContext?.enabled;
    const liveReady = showLive && liveTable && liveTable.status !== 'official' && board.updatedAt != null && board.rows.length > 0;
    const tableTeams = liveReady ? liveTable.rows : enrichedStandings;
    const standingsPicture = !isChopped && window.App.LeagueLiveStandings?.playoffPicture?.({ ...qualification, league: currentLeague, rows: tableTeams, baselineRows: liveReady ? liveTable.baselineRows : [] });
    const standingsTeams = standingsPicture?.leagueRows || tableTeams;
    const divisionGroups = React.useMemo(() => {
        if (!hasDivisions) return [];
        if (standingsPicture?.divisions?.length) return standingsPicture.divisions.map(group => ({ ...group, teams: group.rows }));
        const byKey = {};
        tableTeams.forEach(t => { (byKey[t.division] = byKey[t.division] || []).push(t); });
        return Object.keys(byKey).sort((a, b) => Number(a) - Number(b)).map(key => ({
            key, name: getDivisionName(key), teams: byKey[key],
        }));
    }, [tableTeams, hasDivisions, standingsPicture]);

    // Hook-free render helpers keep native details mounted across live score refreshes.
    // ── Shells ──
    const renderPanel = ({ title, meta, right, children }) => (
        <div className="mc-league-panel" style={{ minWidth: 0, background: PANEL, border: '1px solid ' + LINE, borderRadius: 'var(--card-radius, 10px)', padding: isPhone ? '12px 10px' : '14px 16px', marginBottom: '16px' }}>
            <div className="mc-league-panel-head" style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
                {title && <h2 className="mc-league-panel-title">{title}</h2>}
                {meta ? <span style={{ ...microHdr, textTransform: 'none', letterSpacing: 0 }}>{meta}</span> : null}
                {right ? <div className="mc-league-panel-tools" style={{ marginLeft: 'auto' }}>{right}</div> : null}
            </div>
            {children}
        </div>
    );
    // ── Render ──
    const teamCount = currentLeague?.rosters?.length || 0;
    const leaguePositions = (window.getLeaguePositions ? window.getLeaguePositions({ league: currentLeague }) : ['QB', 'RB', 'WR', 'TE']) || ['QB', 'RB', 'WR', 'TE'];
    const [leaderPos, setLeaderPos] = React.useState('Overall');
    const [selectedMode, setStMode] = React.useState('table'); // 'table' | 'odds'
    const stMode = noPlayoffs ? 'table' : selectedMode;
    // Merged-home inner tabs + briefing collapse. The collapse sticks, because
    // the briefing is a once-a-visit read, not something to re-dismiss on every
    // page load. Chopped leagues lead with KPIs (weekly scoring is the whole
    // game — standings/W-L barely mean anything with the field shrinking
    // every week), matching Chopped's survival framing elsewhere in the app.
    const cupEnabled = true;
    // The Cup is optional personal navigation. It remains available to every
    // league, but a manager can remove it from their phone's League tab strip
    // without changing the shared competition for anyone else.
    const cupVisibilityKey = 'wr_league_cup_hidden_' + (leagueId || 'default');
    const [phoneCupHidden, setPhoneCupHidden] = React.useState(() => {
        try { return window.App?.WrStorage?.get?.(cupVisibilityKey, false) === true; } catch (_) { return false; }
    });
    const [leagueViewMenuOpen, setLeagueViewMenuOpen] = React.useState(false);
    const cupVisible = cupEnabled && (!isPhone || !phoneCupHidden);
    const setCupVisible = visible => {
        const hidden = !visible;
        setPhoneCupHidden(hidden);
        try { window.App?.WrStorage?.set?.(cupVisibilityKey, hidden); } catch (_) { /* browsing still works without local storage */ }
        if (hidden && innerTab === 'cup') {
            setInnerTab('league');
            setPhoneLeagueView('standings');
        }
    };
    const dashboardNav = window.App.DashboardLeagueLayout;
    const navigationLeagueId = dashboardNav.leagueId(currentLeague);
    const centralRef = React.useRef(null);
    const [innerTab, setInnerTab] = React.useState(() => dashboardNav.peek(navigationLeagueId)?.section || (homeMerged && isChopped ? 'kpis' : 'league'));
    const [phoneLeagueView, setPhoneLeagueView] = React.useState('standings');
    React.useEffect(() => {
        let hidden = false;
        try { hidden = window.App?.WrStorage?.get?.(cupVisibilityKey, false) === true; } catch (_) { /* use the default view */ }
        setPhoneCupHidden(hidden);
        setLeagueViewMenuOpen(false);
        if (isPhone && hidden) { setInnerTab('league'); setPhoneLeagueView('standings'); }
    }, [cupVisibilityKey, isPhone]);
    const [navigationIntent, setNavigationIntent] = React.useState(null);
    React.useEffect(() => {
        const apply = () => {
            const intent = dashboardNav.consume(navigationLeagueId);
            if (!intent) return;
            setInnerTab(intent.section);
            if (intent.anchor === 'scoreboard') setPhoneLeagueView('scores');
            if (intent.anchor === 'standings') setPhoneLeagueView('standings');
            setNavigationIntent(intent);
        };
        apply();
        window.addEventListener('wr:league-central-nav', apply);
        return () => window.removeEventListener('wr:league-central-nav', apply);
    }, [navigationLeagueId]);
    React.useEffect(() => {
        if (!navigationIntent) return;
        const frame = requestAnimationFrame(() => {
            const selector = { scoreboard: '.lls', standings: isPhone && isChopped ? '.mc-chop-panel' : '#league-central-standings', cup: '.cup-panel' }[navigationIntent.anchor];
            const target = centralRef.current?.querySelector(selector);
            if (target) {
                target.style.scrollMarginTop = isPhone ? '150px' : '115px';
                target.scrollIntoView({ block: 'start', behavior: 'instant' });
            }
            setNavigationIntent(null);
        });
        return () => cancelAnimationFrame(frame);
    }, [navigationIntent, innerTab, isPhone, isChopped]);
    const BRIEF_KEY = 'wr_cc_brief_collapsed';
    const [briefCollapsed, setBriefCollapsed] = React.useState(
        () => window.App?.WrStorage?.get?.(BRIEF_KEY, false) === true
    );
    const toggleBrief = () => setBriefCollapsed(v => {
        const next = !v;
        try { window.App?.WrStorage?.set?.(BRIEF_KEY, next); } catch (e) { /* private mode */ }
        return next;
    });

    const activeLeaders = statScope === 'season' ? seasonLeaders : leaders;
    const leaderRows = (leaderPos === 'Overall'
        ? activeLeaders.rows
        : activeLeaders.rows.filter(r => r.pos === leaderPos)).slice(0, 10);

    // Per-position stat columns, defined as App.StatCatalog keys so the
    // catalog stays the single source of truth for how each stat is derived
    // and formatted (see js/shared/stat-catalog.js). 'Overall' is the
    // cross-position points board and has no stat columns.
    const STAT_COLS = {
        QB: ['cmpPct', 'passYd', 'passTd', 'ints'],
        RB: ['rushAtt', 'rushYd', 'rushTd', 'receptions'],
        WR: ['targets', 'receptions', 'recYd', 'recTd'],
        TE: ['targets', 'receptions', 'recYd', 'recTd'],
        K: ['fgPct', 'fg50', 'xpm'],
        DL: ['tackles', 'sacks', 'qbHits'],
        LB: ['tackles', 'tfl', 'sacks'],
        DB: ['tackles', 'passDef', 'idpInts'],
    };
    const SC = window.App?.StatCatalog;
    const statCols = (leaderPos !== 'Overall' && SC ? (STAT_COLS[leaderPos] || []) : [])
        .map(k => SC.statByKey ? SC.statByKey(k) : null).filter(Boolean);


    // Standings row shells — the table view (form guide) and the odds view
    // (playoff picture) are two reads of the same enriched rows, so a team
    // can never rank differently between them.
    const FormGuide = ({ form }) => {
        if (!form || !form.length) return <span style={{ color: FAINT, fontFamily: MONO, fontSize: '0.65rem' }}>—</span>;
        return (
            <span style={{ display: 'inline-flex', gap: '3px' }}>
                {form.map((g, i) => (
                    <i key={i} title={'Week ' + g.week + (g.pts != null ? ' · ' + Number(g.pts).toFixed(2) : '')}
                        style={{
                            width: '16px', height: '16px', borderRadius: 'var(--card-radius-xs, 5px)',
                            display: 'grid', placeItems: 'center', fontFamily: MONO, fontSize: '0.5rem',
                            fontWeight: 800, fontStyle: 'normal',
                            background: g.result === 'W' ? 'rgba(46,204,113,0.16)' : 'rgba(231,76,60,0.14)',
                            color: g.result === 'W' ? '#84ecc0' : g.result === 'L' ? '#ffb7ae' : '#f2cd80',
                            border: '1px solid ' + (g.result === 'W' ? 'rgba(46,204,113,0.34)' : 'rgba(231,76,60,0.3)'),
                        }}>{g.result}</i>
                ))}
            </span>
        );
    };

    const th = { fontFamily: MONO, fontSize: '0.6rem', color: MUTED, textTransform: 'uppercase', letterSpacing: '0.06em', textAlign: 'left', padding: '6px 7px', borderBottom: '1px solid ' + LINE, whiteSpace: 'nowrap' };
    const thNum = { ...th, textAlign: 'right' };
    const td = { padding: '7px', borderBottom: '1px solid rgba(255,255,255,0.04)', whiteSpace: 'nowrap', fontFamily: DM, fontSize: '0.78rem' };
    const tdNum = { ...td, textAlign: 'right', ...mono };

    const teamName = team => team.teamName || team.displayName || _getOwnerName(team.rosterId);
    const standingsTeam = team => standardLeague && onOpenTeam && team.rosterId != null
        ? <button className="lct-profile-link" type="button" aria-label={teamName(team) + ', team profile'}
            onClick={() => onOpenTeam(team.rosterId, team)}>{teamName(team)}</button>
        : teamName(team);
    const teamCell = (team, rank) => {
        const isMe = sameId(team.rosterId, myRoster?.roster_id);
        return (
            <React.Fragment>
                <td style={{ ...td, ...mono, color: MUTED, width: '22px', boxShadow: isMe ? 'inset 3px 0 0 ' + GOLD : 'none' }}>{rank}</td>
                <td style={{ ...td, fontWeight: isMe ? 700 : 600, color: isMe ? GOLD : WHITE, whiteSpace: 'normal', overflowWrap: 'anywhere' }}>
                    {standingsTeam(team)}
                </td>
            </React.Fragment>
        );
    };

    const score = window.App.SportsScore.points;
    const cutlineBefore = (teams, index, enabled) => {
        if (!enabled || !standingsPicture || standingsPicture.mode === 'none') return null;
        const state = teams[index]?.playoffState, previous = teams[index - 1]?.playoffState;
        const suffix = standingsView === 'division' ? ' · League-wide field' : '';
        if (state === 'tied' && previous !== 'tied') return (standingsPicture.mode === 'standard' ? 'Tied at cutline' : 'Tied at record cutoff') + suffix;
        if (state === 'outside' && ['division', 'wildcard', 'field'].includes(previous)) return standingsPicture.cutlineLabel + suffix;
        return null;
    };
    const qualificationLabel = team => standingsPicture?.mode !== 'standard' ? null : ({ division: 'Division lead', wildcard: 'Wild card' })[team.playoffState];
    const seededStandings = standingsPicture?.mode === 'standard' && standingsView !== 'division';
    const rankHeading = seededStandings ? 'Seed' : '#';
    const includeTies = tableTeams.some(team => Number(team.ties) > 0);
    const teamRecord = team => window.App.SportsScore.record(team, includeTies);
    const rankDescription = seededStandings ? 'Provisional playoff seed' : standingsView === 'division' ? 'Division rank' : 'Rank';
    const renderStandingsTable = ({ teams, showCutline }) => isPhone ? <div className="la-standings" aria-label={liveReady ? `Week ${board.week} live standings` : 'Official standings'}><div className="la-standings-columns" aria-hidden="true"><span>{rankHeading}</span><span>Team</span><span>{includeTies ? 'W–L–T' : 'W–L'}</span><span>PF</span></div>{teams.map((team, index) => {
        const divisionView = hasDivisions && standingsView === 'division';
        const rank = Object.hasOwn(team, 'displayRank') ? team.displayRank : liveReady ? (team.rank == null ? null : divisionView ? teams.findIndex(t => t.rank === team.rank) + 1 : team.rank) : index + 1;
        const baseline = divisionView ? liveTable?.baselineRows.filter(t => t.division === team.division) : null;
        const before = Object.hasOwn(team, 'displayBaselineRank') ? team.displayBaselineRank : divisionView && team.baselineRank != null ? baseline.findIndex(t => t.rank === team.baselineRank) + 1 : team.baselineRank;
        const movement = liveReady && before != null && rank != null ? before - rank : null;
        const result = team.currentResult;
        const cutline = cutlineBefore(teams, index, showCutline);
        const form = window.MobileLiveStandingsData?.lastFive?.(team, liveTable?.baselineRows || [], Number(board.week)) || [];
        const formLabel = form.length ? 'Last ' + form.length + ' completed head-to-head games, oldest to newest: ' + form.join(', ') : 'Last 5 completed head-to-head games: form unavailable';
        const name = teamName(team), record = teamRecord(team), qualification = qualificationLabel(team);
        return <React.Fragment key={team.rosterId}>
            {cutline && <p className="la-cutline">{cutline}</p>}
            <details className={'la-report-row' + (sameId(team.rosterId, myRoster?.roster_id) ? ' la-own' : '')}>
                <summary aria-label={`${rank ?? 'Unranked'}. ${name}, ${record}, ${score(team.pointsFor)} fantasy points for. ${qualification ? qualification + '. ' : ''}${formLabel}. Show details`}>
                    <span className="la-standing-rank">{rank ?? '—'}</span>
                    <span className="la-standing-team">
                        <span className="mc-league-team-line">
                            <strong title={name}>{name}</strong>
                            {qualification && <small className="mc-league-qualifier" title={qualification}>{team.playoffState === 'division' ? 'DIV' : 'WC'}</small>}
                            {movement ? <small>{movement > 0 ? '↑' : '↓'}{Math.abs(movement)}</small> : null}
                        </span>
                        <span className="mc-league-form" role="group" aria-label={formLabel} title={formLabel}>

                            {form.length ? form.map((game, gameIndex) => <span key={gameIndex} className="mc-league-form-pill" data-result={game} aria-hidden="true">{game}</span>)
                                : <span className="mc-league-form-empty" aria-hidden="true">—</span>}
                        </span>
                    </span>
                    <span className="la-standing-record">{record}</span>
                    <span className="la-standing-points">{score(team.pointsFor)}</span>
                </summary>
                <dl className="la-fields">
                    <div><dt>Points against</dt><dd>{score(team.pointsAgainst)}</dd></div>
                    {liveReady ? <>
                        <div><dt>Week {board.week}</dt><dd>{result ? (liveContext.historical ? result : { W:'Leading', L:'Trailing', T:'Tied' }[result]) : team.opponentRosterId == null && team.currentPoints != null ? 'Bye' : 'Pending'}</dd></div>
                        <div><dt>Current points</dt><dd>{score(team.currentPoints)}{team.opponentRosterId != null && `–${score(team.opponentPoints)}`}</dd></div>
                        {team.medianResult && <div><dt>Median result</dt><dd>{team.medianResult}</dd></div>}
                        <div><dt>Rank movement</dt><dd>{movement == null ? 'No prior rank' : movement ? `${movement > 0 ? 'Up' : 'Down'} ${Math.abs(movement)} since entering Week ${board.week}` : 'Unchanged'}</dd></div>
                    </> : <div><dt>Form</dt><dd>{team.streak || '—'}{team.form?.length > 0 && <span className="la-form-history">{team.form.map(game => `Week ${game.week}: ${game.result}${game.pts != null ? ' · ' + Number(game.pts).toFixed(2) : ''}`).join('; ')}</span>}</dd></div>}
                    {team.projWins != null && <div><dt>Projected record</dt><dd>{Number(team.projWins).toFixed(1)}–{Number(team.projLosses || 0).toFixed(1)}</dd></div>}
                    {team.playoffPct != null && <div><dt>Playoff chance</dt><dd>{percent(team.playoffPct)}</dd></div>}
                </dl>
                {onOpenTeam && <button type="button" className="mc-team-link" onClick={() => onOpenTeam(team.rosterId, team)}>Roster &amp; team profile →</button>}
            </details>
        </React.Fragment>;
    })}</div> : <div className="lct-table-wrap" tabIndex={0} role="region" aria-label="Standings columns">
        <table className="lct-table" aria-label={liveReady ? `Week ${board.week} live standings` : 'Official standings'}>
            <thead><tr>
                <th scope="col" className="lct-rank-col" aria-label={rankDescription}>{rankHeading}</th><th scope="col" className="lct-team-col">Team</th>
                <th scope="col" className="lct-record">{includeTies ? 'W–L–T' : 'W–L'}</th>
                <th scope="col" className="lct-desktop" title="Points for">PF</th><th scope="col" className="lct-desktop" title="Head-to-head points against">PA</th>
                <th scope="col" className="lct-week">{liveReady ? `Week ${board.week}` : 'Form'}</th>
            </tr></thead>
            <tbody>{teams.map((team, idx) => {
                const divisionView = hasDivisions && standingsView === 'division';
                const rank = Object.hasOwn(team, 'displayRank') ? team.displayRank : liveReady ? (team.rank == null ? null : divisionView ? teams.findIndex(t => t.rank === team.rank) + 1 : team.rank) : idx + 1;
                const baseline = divisionView ? liveTable?.baselineRows.filter(t => t.division === team.division) : null;
                const before = Object.hasOwn(team, 'displayBaselineRank') ? team.displayBaselineRank : divisionView && team.baselineRank != null ? baseline.findIndex(t => t.rank === team.baselineRank) + 1 : team.baselineRank;
                const change = liveReady && before != null && rank != null ? before - rank : null;
                const outcome = team.currentResult;
                const own = sameId(team.rosterId, myRoster?.roster_id);
                const cutline = cutlineBefore(teams, idx, showCutline);
                return <React.Fragment key={team.rosterId}>{cutline && <tr className="lct-cutline-label"><td colSpan={6}>{cutline}</td></tr>}<tr className={own ? 'lct-own' : ''}>
                    <td className="lct-rank-col"><span className="lct-rank-number">{rank ?? '—'}{liveReady && <span className="lct-movement" data-direction={change > 0 ? 'up' : change < 0 ? 'down' : 'flat'} aria-label={change == null ? 'No prior rank' : change ? `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)} since entering Week ${board.week}` : 'Rank unchanged'}>{change ? `${change > 0 ? '↑' : '↓'}${Math.abs(change)}` : '—'}</span>}</span></td>
                    <td className="lct-team-col"><span className="lct-team-name">{window.App.SportsScore.mark(currentLeague, team.rosterId, teamName(team))}{standingsTeam(team)}</span>{qualificationLabel(team) && <small className="lct-qualification">{qualificationLabel(team)}</small>}</td>
                    <td className="lct-record">{teamRecord(team)}</td>
                    <td className="lct-desktop">{score(team.pointsFor)}</td><td className="lct-desktop">{score(team.pointsAgainst)}</td>
                    <td className="lct-week">{liveReady ? <>
                        <span className="lct-result" data-result={outcome || 'none'}>{outcome ? (liveContext.historical ? outcome : { W: 'Leading', L: 'Trailing', T: 'Tied' }[outcome]) : team.opponentRosterId == null && team.currentPoints != null ? 'Bye' : 'Pending'}</span>
                        <span className="lct-week-score">{score(team.currentPoints)}{team.opponentRosterId != null && `–${score(team.opponentPoints)}`}</span>
                        {team.medianResult && <small className="lct-team-meta">Median {team.medianResult}</small>}
                    </> : <><strong style={{ color: team.streak?.[0] === 'W' ? GOOD : MUTED }}>{team.streak || '—'}</strong><span className="lct-form lct-desktop"><FormGuide form={team.form} /></span></>}</td>
                </tr></React.Fragment>;
            })}</tbody>
        </table>
    </div>;

    const oddsMetrics = [
        { key: 'playoffPct', short: 'Playoffs', label: 'Make playoffs', color: GOOD },
        { key: 'byePct', short: 'Bye', label: 'First-round bye', color: INFO },
        { key: 'titlePct', short: 'Title', label: 'Win title', color: GOLD },
    ];
    const percent = service?.formatPct || (value => value == null ? '—' : value + '%');
    // Probability order is not a projected bracket. A cutline or sequential
    // seeds here would misstate division berths and tied probabilities.
    const chanceRank = (teams,team) => Number.isFinite(team.playoffPct)
        ? teams.findIndex(row=>row.playoffPct===team.playoffPct)+1 : '—';
    const renderOddsTable = ({ teams }) => isPhone ? (
        <table className="mc-league-odds-table" aria-label="Playoff picture">
            <thead><tr>
                <th scope="col" aria-label="Rank by playoff chance">#</th><th scope="col">Team</th>
                {oddsMetrics.map(metric => <th scope="col" key={metric.key} aria-label={metric.label}>{metric.short}</th>)}
            </tr></thead>
            <tbody>{teams.map(team => {
                const name = teamName(team);
                const identity = <><strong title={name}>{name}</strong><small>{(team.oddsRecord || teamRecord(team))}</small></>;
                return <tr key={team.rosterId} className={sameId(team.rosterId, myRoster?.roster_id) ? 'la-own' : undefined}>
                    <td>{chanceRank(teams,team)}</td>
                    <td>{onOpenTeam ? <button className="mc-league-odds-team" type="button" aria-label={name + ', ' + (team.oddsRecord || teamRecord(team)) + ', team profile'} onClick={() => onOpenTeam(team.rosterId, team)}>{identity}</button>
                        : <span className="mc-league-odds-team">{identity}</span>}</td>
                    {oddsMetrics.map(metric => <td key={metric.key}>{percent(team[metric.key])}</td>)}
                </tr>;
            })}</tbody>
        </table>
    ) : (
        <table className="lct-odds" aria-label="Playoff picture" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
                <tr>
                    <th style={th} scope="col" aria-label="Rank by playoff chance">#</th><th style={th}>Team</th>
                    <th style={thNum}>W-L-T</th>
                    <th style={thNum}>Playoff</th>
                    {!isPhone && <th style={thNum}>Bye</th>}
                    <th style={thNum}>Title</th>
                </tr>
            </thead>
            <tbody>
                {teams.map(team => (
                    <tr key={team.rosterId} className={sameId(team.rosterId, myRoster?.roster_id) ? 'lct-own' : undefined}>
                        {teamCell(team, chanceRank(teams,team))}
                        <td style={tdNum}>{team.oddsRecord || teamRecord(team)}</td>
                        <td style={tdNum}>
                            {team.playoffPct == null ? <span style={{ color: MUTED }}>—</span> : (
                                <React.Fragment>
                                    <span style={{ width: '42px', height: '5px', background: 'rgba(255,255,255,0.06)', borderRadius: 'var(--card-radius-xs, 5px)', display: 'inline-block', overflow: 'hidden', verticalAlign: 'middle', marginRight: '7px' }}>
                                        <i style={{ display: 'block', height: '100%', width: Math.max(0, Math.min(100, team.playoffPct)) + '%', background: GOOD, borderRadius: 'var(--card-radius-xs, 5px)' }} />
                                    </span>{percent(team.playoffPct)}
                                </React.Fragment>
                            )}
                        </td>
                        {!isPhone && <td style={{ ...tdNum, color: SILVER }}>{percent(team.byePct)}</td>}
                        <td style={{ ...tdNum, color: GOLD }}>{percent(team.titlePct)}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    );

    const segBtn = (on) => ({
        fontFamily: MONO, fontSize: '0.6rem', letterSpacing: '0.05em', textTransform: 'uppercase',
        padding: '5px 9px', borderRadius: 'var(--card-radius-xs, 5px)', border: 'none', cursor: 'pointer',
        whiteSpace: 'nowrap', minHeight: '44px',
        background: on ? 'rgba(212,175,55,0.16)' : 'transparent', color: on ? GOLD : MUTED,
    });
    const segWrap = { display: 'flex', gap: '2px', background: WELL, borderRadius: 'var(--card-radius-sm, 8px)', padding: '2px', border: '1px solid ' + LINE };

    const playoffStart = Number(currentLeague?.settings?.playoff_week_start);
    const ended = seasonOver || currentLeague?.status === 'complete' || (playoffStart > 0 && currentWeek >= playoffStart);
    const oddsReady = !ended && odds.status === 'ready' && odds.sim?.available && !odds.forecastHold;
    const oddsTeams = oddsReady ? [...enrichedStandings].sort((a,b) => b.playoffPct-a.playoffPct ||
        (b.titlePct || 0)-(a.titlePct || 0) || teamName(a).localeCompare(teamName(b))) : enrichedStandings;
    const oddsMeta = oddsReady && Number.isInteger(odds.sim.simCount) && Number.isInteger(odds.sim.snapshot?.throughWeek)
        ? odds.sim.simCount.toLocaleString() + ' simulations · Through Week ' + odds.sim.snapshot.throughWeek : null;

    const renderScoreboard = () => window.LeagueLiveScoreboard && React.createElement(window.LeagueLiveScoreboard, {
        key: leagueId + ':' + season,
        currentLeague, myRoster, playersData, statsData, priorData, onOpenTeam, standardLeague: standardLeague || sportsOverview,
        getOwnerName: _getOwnerName, getPlayerName: _getPlayerName, setActiveTab,
        selectedWeek: scoreWeek, onWeekChange: week => rememberScores(week), openGames,
        onGameToggle: (key, open) => {
            if (open !== openGames.includes(key)) rememberScores(scoreWeek, open ? [...openGames, key] : openGames.filter(id => id !== key));
        },
        onRefresh: liveContext?.refresh, fullBoard: isPhone || overview || (standardLeague && !homeMerged), overview,
        featured: sportsOverview && finishedPlayersTarget?.teams ? finishedPlayersTarget : null,
    });
    let overviewHealth = null;
    const intelligenceReady = !sportsOverview || (window.App?.LI_LOADED && String(window.App.LI?.sourceLeagueId) === String(leagueId));
    if (!spectator && overview && intelligenceReady && myRoster && typeof window.assessTeamFromGlobal === 'function') {
        try { overviewHealth = window.assessTeamFromGlobal(myRoster.roster_id)?.healthScore ?? null; } catch (_) { /* unavailable read stays empty */ }
    }
    const showOverviewStandings = overview && !isChopped && overviewContext?.enabled
        && window.App.LeagueLiveStandings?.overviewWindow({ league: currentLeague, nflState: window.S?.nflState,
            week: Number(overviewBoard.week), currentWeek: Number(currentWeek), games: overviewContext.games || [] });
    const overviewStandings = !separateOverviewFeed ? liveTable : overviewContext?.enabled && overviewContext.history?.updatedAt
        && ['ready', 'refreshing', 'stale'].includes(overviewContext.history.status)
        ? window.App.LeagueLiveStandings.compute({ league: currentLeague, standings: enrichedStandings,
            priorWeeks: overviewContext.history.priorWeeks, board: overviewBoard, week: overviewBoard.week,
            currentWeek, startedRosterIds: overviewContext.startedRosterIds }) : null;
    const overviewHasLive = overviewStandings && overviewStandings.status !== 'official' && overviewBoard.updatedAt != null && overviewBoard.rows.length > 0;
    const overviewStandingsStatus = overviewHasLive ? (overviewStandings.status === 'baseline' ? 'baseline' : 'live')
        : overviewBoard.status === 'loading' && !overviewBoard.updatedAt ? 'loading' : 'official';
    const overviewSummaryTeams = overviewHasLive ? overviewStandings.rows : enrichedStandings;
    const overviewSummaryLive = overviewHasLive && overviewStandings.status !== 'baseline';
    const overviewTeam = overviewSummaryTeams.find(team => sameId(team.rosterId, myRoster?.roster_id));
    const overviewRank = overviewTeam ? (overviewHasLive ? overviewTeam.rank : overviewSummaryTeams.indexOf(overviewTeam) + 1) : null;
    if (overview && spectator) return <div ref={centralRef} className="la-mobile la-central mc-league-overview">
        <div className="league-sports-week-field">{renderScoreboard()}</div>
    </div>;
    if (overview) {
        const showStanding = summary => finishedPlayersTarget?.standingTarget
            ? ReactDOM.createPortal(summary, finishedPlayersTarget.standingTarget) : summary;
        const teamSections = <>
        {(!sportsOverview || myRoster) && <LeagueOverviewDecisions currentLeague={currentLeague} leagueSkin={resolvedLeagueSkin} myRoster={myRoster} playersData={playersData} statsData={statsData} priorData={priorData} scoreBoard={overviewBoard} odds={odds} featured={finishedPlayersTarget?.teams ? finishedPlayersTarget : null} finishedPlayersTarget={finishedPlayersTarget?.teams ? finishedPlayersTarget.playerResults : finishedPlayersTarget} getOwnerName={_getOwnerName} setActiveTab={setActiveTab} />}
        {isChopped && window.WrChopBlock && <window.WrChopBlock active compact phone={isPhone} currentLeague={currentLeague} myRoster={myRoster} onOpenLeague={() => setActiveTab?.('central')} />}
        {!isChopped && overviewTeam && showStanding(<button type="button" className="mc-overview-summary" aria-label="Open your league standing and season outlook" onClick={() => setActiveTab?.('central')}>
            {(!finishedPlayersTarget?.teams || window.App.SportsScore.record(overviewTeam) !== window.App.SportsScore.record(myRoster?.settings)) &&
                <span><small>{overviewSummaryLive ? 'Live record' : 'Record'}</small><strong>{window.App.SportsScore.record(overviewTeam)}</strong></span>}
            <span><small>Standing</small><strong>{overviewRank != null ? '#' + overviewRank : '—'}<em> / {overviewSummaryTeams.length}</em></strong></span>
            <span><small>{overviewHealth != null ? 'Roster health' : 'Points for'}</small><strong>{overviewHealth != null ? overviewHealth : score(overviewTeam.pointsFor)}</strong></span>
        </button>)}
        {showOverviewStandings && window.MobileLiveStandings && <window.MobileLiveStandings {...qualification}
            league={currentLeague} grouping={standingsView} onGroupingChange={setStandingsView}
            teams={(overviewHasLive ? overviewStandings.rows : enrichedStandings.map((team, index) => ({ ...team, rank: team.rank ?? index + 1 }))).map(team => ({ ...team, teamName: team.teamName || team.displayName || _getOwnerName(team.rosterId) }))} baselineRows={overviewStandings?.baselineRows || []}
            myRosterId={myRoster?.roster_id} week={currentWeek} status={overviewStandingsStatus}
            stale={!!overviewBoard.error || ['stale', 'error', 'refreshing'].includes(overviewBoard.status) || ['stale', 'error'].includes(overviewContext.history?.status)}
            updatedAt={overviewBoard.updatedAt} onOpenLeague={() => setActiveTab?.('central')} onOpenTeam={onOpenTeam}
            onRefresh={() => { overviewBoard.refresh?.(); overviewContext.refresh?.(); }} />}
        </>;
        const competition = <>
        {renderScoreboard()}
        {(!sportsOverview || isChopped) && !window.App?.Chopped?.spectator?.(currentLeague, myRoster) && (!showOverviewStandings || !window.MobileLiveStandings) && <div className="mc-context-actions"><button type="button" onClick={() => setActiveTab?.(isChopped ? 'fa' : 'central')}>{isChopped ? 'Explore waivers →' : 'Full standings →'}</button>{!sportsOverview && <button type="button" onClick={() => setActiveTab?.('lineup')}>Game Day →</button>}</div>}
        </>;
        return <div ref={centralRef} className="la-mobile la-central mc-league-overview">
            {sportsOverview
                ? <><div className="league-sports-week-team">{teamSections}</div><div className="league-sports-week-field">{competition}</div></>
                : <>{teamSections}{competition}</>}
        </div>;
    }

    const providerKey = String(currentLeague?._platform || currentLeague?.platform || currentLeague?.provider || window.S?.platform || 'sleeper').toLowerCase();
    const providerName = currentLeague?._mfl || currentLeague?._mflLeagueId ? 'MFL' : ({ sleeper: 'Sleeper', mfl: 'MFL', espn: 'ESPN', yahoo: 'Yahoo' })[providerKey] || 'your league platform';
    const officialDraw = ended && !isChopped && !currentLeague?._portfolioStale &&
        providerKey === 'sleeper' && window.App.LeagueLiveScores.supported?.(currentLeague) &&
        Number(currentLeague.settings?.playoff_teams) >= 2 && !!window.WrWirePlayoffs?.load;
    const standingsWarning = showLive && (['error', 'stale'].includes(board.status) || ['error', 'stale'].includes(liveContext.history.status) || liveTable?.status === 'partial');
    const standingsNotice = showLive ? board.status === 'error' ? 'Weekly scores could not load. Showing official records; refresh scores to retry.'
        : liveContext.history.status === 'error' ? 'Past scores could not load. Showing official records; refresh scores to retry.'
        : board.status === 'stale' || liveContext.history.status === 'stale' ? 'Refresh interrupted. Showing the last available scores; updates will retry automatically.'
        : board.status === 'ready' && !board.rows.length ? `Matchups for Week ${board.week} have not been reported. Showing official records.`
        : board.updatedAt == null ? 'Loading weekly scores. Official records are shown while they load.'
        : !liveTable ? 'Loading the weekly table. Official records are shown while it loads.'
        : liveTable.status === 'official' ? liveTable.message
        : liveContext.historical && liveTable.status === 'live' ? `Weekly results through Week ${board.week}. Movement from the start of that week.`
        : liveTable.message
        : '';

    const wideLeague = standardLeague && !isPhone && !homeMerged;
    const seasonTabs = renderSeasonView ? [['season','Season'], ...(!standardLeague || isChopped || !noPlayoffs ? [['odds','Odds']] : [])] : [];
    const leagueViews = [['standings', isChopped ? 'Survival' : 'Standings'], ['scores', 'Scores'], ...seasonTabs];
    const scoresActive = (isPhone || wideLeague) && innerTab === 'league' && phoneLeagueView === 'scores';
    const seasonDetail = innerTab === 'league' && seasonTabs.some(([key]) => key === phoneLeagueView);
    return (
        <div ref={centralRef} className={isPhone ? 'la-mobile la-central mc-league' : wideLeague ? 'sl-competition' : undefined} style={{ padding: isPhone ? '0' : '20px 24px', maxWidth: '1500px', margin: '0 auto', paddingBottom: '54px' }}>
            {!isPhone && !wideLeague && <div style={{ marginBottom: '14px' }}>
                <div style={{ fontFamily: RAJ, fontWeight: 700, fontSize: isPhone ? '1.3rem' : '1.6rem', color: WHITE, letterSpacing: '0.02em' }}>
                    {homeMerged ? 'Command Center' : 'League Central'}
                </div>
                <div style={{ fontFamily: DM, fontSize: '0.8rem', color: MUTED, marginTop: '2px' }}>
                    {currentLeague?.name || 'League'} · {season} · {teamCount} Teams
                    {board.week ? <> · Week {board.week}</> : null}
                </div>
            </div>}

            {isPhone && <React.Fragment>
                <nav className={'mc-section-tabs' + (renderSeasonView ? ' mc-league-season-tabs' : '')} aria-label="League views">
                    {leagueViews.map(([key, label]) => <button type="button" key={key} aria-pressed={phoneLeagueView === key && innerTab === 'league'} onClick={() => { setPhoneLeagueView(key); setInnerTab('league'); setLeagueViewMenuOpen(false); }}>{label}</button>)}
                    {cupVisible && <button type="button" aria-pressed={innerTab === 'cup'} onClick={() => { setInnerTab('cup'); setLeagueViewMenuOpen(false); }}>Cup</button>}
                    <button type="button" className="mc-league-view-menu" aria-label="Customize League views" aria-expanded={leagueViewMenuOpen} onClick={() => setLeagueViewMenuOpen(open => !open)}>•••</button>
                </nav>
                {leagueViewMenuOpen && <div className="mc-league-view-options" role="group" aria-label="Customize League views">
                    <span>League views</span>
                    <label><input type="checkbox" checked={cupVisible} onChange={event => setCupVisible(event.target.checked)} /> Show Cup on this device</label>
                </div>}
            </React.Fragment>}
            {wideLeague && <nav className="sl-view-bar" aria-label="League views">
                {leagueViews.map(([key,label]) => <button type="button" key={key} aria-pressed={innerTab === 'league' && phoneLeagueView === key} onClick={() => { setInnerTab('league'); setPhoneLeagueView(key); }}>{label}</button>)}
                {cupVisible && <button type="button" aria-pressed={innerTab === 'cup'} onClick={() => setInnerTab('cup')}>Cup</button>}
            </nav>}
            {((!isPhone && !wideLeague) || scoresActive) && renderScoreboard()}

            {/* Briefing — always the first thing you see on entry, collapsible
                to a one-line bar once you've read it. */}
            {homeMerged && innerTab !== 'cup' && briefSlot && (
                <div style={{ border: '1px solid rgba(155,138,251,0.28)', borderRadius: 'var(--card-radius-lg, 14px)', background: 'linear-gradient(135deg, rgba(155,138,251,0.09), rgba(212,175,55,0.03))', marginBottom: '14px', overflow: 'hidden' }}>
                    <button
                        type="button"
                        onClick={toggleBrief}
                        aria-expanded={!briefCollapsed}
                        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px', padding: briefCollapsed ? '11px 14px' : '11px 14px 4px', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', color: 'inherit' }}
                    >
                        <span style={{ ...microHdr, color: 'var(--purple, #9b8afb)' }}>Intelligence Briefing</span>

                        <span style={{ marginLeft: 'auto', color: MUTED, fontSize: '0.7rem', transform: briefCollapsed ? 'rotate(-90deg)' : 'none', transition: 'transform 0.15s' }}>▼</span>
                    </button>
                    {!briefCollapsed && <div style={{ padding: '0 4px 4px' }}>{briefSlot}</div>}
                </div>
            )}

            {/* League / KPIs */}
            {(!isPhone && !wideLeague && (homeMerged || cupEnabled)) && (
                <div style={{ display: 'flex', gap: '22px', borderBottom: '1px solid rgba(255,255,255,0.07)', marginBottom: '14px' }}>
                    {[...(homeMerged ? (isChopped ? [['kpis', 'KPIs'], ['league', 'League']] : [['league', 'League'], ['kpis', 'KPIs']]) : [['league', 'League']]), ...(cupEnabled ? [['cup', 'In-season Cup']] : [])].map(([k, label]) => (
                        <button key={k} type="button" onClick={() => setInnerTab(k)} style={{
                            fontFamily: RAJ, fontSize: '0.85rem', fontWeight: 700, letterSpacing: '0.04em',
                            textTransform: 'uppercase', padding: '10px 2px', background: 'transparent',
                            border: 'none', borderBottom: '2px solid ' + (innerTab === k ? GOLD : 'transparent'),
                            color: innerTab === k ? GOLD : MUTED, cursor: 'pointer', position: 'relative', top: '1px',
                        }}>{label}</button>
                    ))}
                </div>
            )}

            {scoresActive ? null : (isPhone || wideLeague) && seasonDetail ? renderSeasonView(phoneLeagueView) : cupVisible && innerTab === 'cup' ? <React.Fragment>
                {React.createElement(window.WoeppelCupPanel, {
                    key: leagueId + ':' + season, league: currentLeague, getOwnerName: _getOwnerName, myRoster,
                    getTeamName: id => teamName(standings?.find(team => sameId(team.rosterId, id)) || { rosterId: id })
                })}
            </React.Fragment> : homeMerged && innerTab === 'kpis' ? (
                <div style={{ margin: isPhone ? '0 -14px' : '0 -24px' }}>{kpiSlot}</div>
            ) : (
            <React.Fragment>
            {isChopped && (!isPhone || phoneLeagueView === 'standings') && window.WrChopBlock && <window.WrChopBlock active phone={isPhone} currentLeague={currentLeague} myRoster={myRoster} />}
            {/* The two things that matter: Standings | Stats */}
            <div id="league-central-standings" className={isPhone ? `mc-league-content mc-league-${phoneLeagueView}` : undefined} style={{ scrollMarginTop: '100px', display: 'grid', gridTemplateColumns: isPhone ? 'minmax(0,1fr)' : 'minmax(0,1.32fr) minmax(0,1fr)', gap: '14px', alignItems: 'start' }}>

                {isChopped && !isPhone && renderPanel({title:'Season points', children:
                    <div className="lct-table-wrap"><table className="lct-table" aria-label="Season points">
                        <thead><tr><th scope="col" className="lct-team-col">Team</th><th scope="col">Eliminated</th><th scope="col">PF</th></tr></thead>
                        <tbody>{[...enrichedStandings].sort((a,b) => b.pointsFor - a.pointsFor).map(team => {
                            const roster = currentLeague.rosters?.find(r => sameId(r.roster_id,team.rosterId));
                            const week = window.App.Chopped?.eliminatedWeek?.(roster);
                            return <tr key={team.rosterId} className={sameId(team.rosterId,myRoster?.roster_id) ? 'lct-own' : ''}>
                                <td className="lct-team-col">{standingsTeam(team)}</td><td>{week ? 'Week ' + week : '—'}</td><td>{score(team.pointsFor)}</td>
                            </tr>;
                        })}</tbody>
                    </table></div>
                })}
                {!isChopped && (!isPhone || phoneLeagueView === 'standings') && renderPanel({ title: isPhone || wideLeague ? null : stMode === 'odds' ? 'Playoff picture' : 'Standings', meta: stMode === 'odds' && !isPhone ? oddsMeta : null, right: isPhone ? <div className="la-tools mc-league-controls">
                        {!noPlayoffs && <div className="mc-league-control">
                            <select aria-label="Standings view" value={stMode} onChange={event => setStMode(event.target.value)}>
                                <option value="table">Table</option><option value="odds">Playoff picture</option>
                            </select>
                        </div>}
                        {hasDivisions && stMode === 'table' && <div className="mc-league-control">
                            <select aria-label="Standings grouping" value={standingsView} onChange={event => setStandingsView(event.target.value)}>
                                <option value="overall">League-wide</option><option value="division">Divisions</option>
                            </select>
                        </div>}
                    </div> :
                        <div className="lct-table-switches">
                            {hasDivisions && stMode === 'table' && (
                                <div style={segWrap} role="group" aria-label="Standings grouping">
                                    {['overall', 'division'].map(v => (
                                        <button type="button" key={v} aria-pressed={standingsView === v} onClick={() => setStandingsView(v)} style={segBtn(standingsView === v)}>
                                            {v === 'division' ? 'Divisions' : 'League-wide'}
                                        </button>
                                    ))}
                                </div>
                            )}
                            {!noPlayoffs && (
                                <div style={segWrap}>
                                    <button type="button" aria-pressed={stMode === 'table'} onClick={() => setStMode('table')} style={segBtn(stMode === 'table')}>Table</button>
                                    <button type="button" aria-pressed={stMode === 'odds'} onClick={() => setStMode('odds')} style={segBtn(stMode === 'odds')}>Playoff Picture</button>
                                </div>
                            )}
                        </div>, children: <>
                    <div className="lct-live-panel">
                    {stMode === 'table' && <>
                        <div className="lct-status">
                            <div className="lct-status-copy" role="status">
                                <strong>{liveReady && liveTable.status !== 'baseline' && board.status !== 'stale' && <i className="lct-live-dot" aria-hidden="true" />}{liveReady ? liveTable.status === 'baseline' ? `Entering Week ${board.week}` : liveContext.historical ? `${liveTable.status === 'partial' ? 'Partial results ·' : 'Through'} Week ${board.week}` : `As it stands · Week ${board.week}` : 'Official record'}</strong>
                                <small>{showLive && board.updatedAt ? `Updated ${new Date(board.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Posted by ' + providerName}</small>
                            </div>
                            {liveContext?.enabled && <div className="lct-mode-toggle" role="group" aria-label="Standings source"><button type="button" aria-pressed={tableSource === 'live'} onClick={() => setTableSource('live')}>{liveContext.historical ? `Week ${board.week}` : 'Live'}</button><button type="button" aria-pressed={tableSource === 'official'} onClick={() => setTableSource('official')}>Official</button></div>}
                        </div>
                        {(standingsWarning || (showLive && !liveReady)) && <p data-mobile-caption={!standingsWarning || undefined} className={'lct-note mc-league-notice' + (standingsWarning ? ' is-warning' : '')}>{standingsNotice}</p>}
                    </>}
                    {isPhone && stMode === 'odds' && oddsMeta && <p className="lct-note">{oddsMeta}</p>}
                    {stMode === 'odds' && officialDraw ? <>
                        <LeagueCentralBracket key={leagueId + '|' + season} league={currentLeague} revision={oddsRevision} teams={enrichedStandings} onOpenTeam={onOpenTeam} />
                        {window.WrScoreReconciliation && odds.ledger && <window.WrScoreReconciliation league={currentLeague} ledger={odds.ledger} throughWeek={odds.lastReg} />}
                    </> : stMode === 'odds' && !oddsReady ? (
                        <p className="lct-note" role="status">{ended ? 'Official bracket unavailable.' : odds.status === 'loading' ? 'Loading playoff odds…'
                            : odds.reason || odds.forecastHold || 'Playoff odds unavailable.'}</p>
                    ) : !enrichedStandings.length ? (
                        <div style={{ fontFamily: DM, fontSize: '0.8rem', color: MUTED }}>No standings yet.</div>
                    ) : stMode === 'odds' ? (
                        renderOddsTable({ teams: oddsTeams })
                    ) : (hasDivisions && standingsView === 'division') ? (
                        <div>
                            {divisionGroups.map(group => (
                                <div key={group.key} style={{ marginBottom: '12px' }}>
                                    <div style={{ ...microHdr, color: GOLD, padding: '6px', background: 'rgba(212,175,55,0.06)', borderRadius: 'var(--card-radius-xs, 5px)', marginBottom: '2px' }}>
                                        {group.name} <span style={{ color: MUTED, textTransform: 'none', letterSpacing: 0 }}>· {group.teams.length} teams</span>
                                    </div>
                                    {renderStandingsTable({ teams: group.teams, showCutline: true })}
                                </div>
                            ))}
                        </div>
                    ) : (
                        renderStandingsTable({ teams: standingsTeams, showCutline: true })
                    )}
                    {stMode === 'table' && standingsPicture?.note && !(odds.ended && standingsPicture.note === odds.forecastHold) && <p className="lct-note lct-playoff-note">{standingsPicture.note}</p>}
                    {stMode === 'table' && liveReady && <details style={{ marginTop: 12 }}><summary style={{ fontSize: '.75rem', color: SILVER, cursor: 'pointer', padding: '8px 0' }}>How the live table works</summary><p className="lct-note">Current scores count once as provisional results. Arrows compare {standingsView === 'division' && hasDivisions ? 'division' : 'league'} positions with the start of Week {board.week}. {Number(currentLeague?.settings?.league_average_match) === 1 && 'The median adds a second decision once every matchup has started and all scores are available. Points for count once. Points against include only head-to-head opponents.'}</p></details>}
                    </div>
                </> })}

                {!isPhone && <div className="mc-league-leaders">
                {renderPanel({ title: "Stat leaders", right: <div style={segWrap}>
                            <button aria-pressed={statScope === 'week'} onClick={() => setStatScope('week')} style={segBtn(statScope === 'week')}>
                                {leaders.week ? 'Week ' + leaders.week : 'Week'}
                            </button>
                            <button aria-pressed={statScope === 'season'} onClick={() => setStatScope('season')} style={segBtn(statScope === 'season')}>Season</button>
                        </div>, children: <>
                    <button type="button" onClick={() => setActiveTab?.('stats')} style={{ ...segBtn(false), color: GOLD, padding: '5px 0', marginBottom: '8px', textTransform: 'none', fontSize: '0.75rem' }}>Research →</button>
                    <div className="wr-hscroll" style={{ display: 'flex', gap: '3px', overflowX: 'auto', borderBottom: '1px solid rgba(255,255,255,0.07)', paddingBottom: '8px', marginBottom: '9px' }}>
                        {['Overall', ...leaguePositions].map(p => (
                            <button key={p} aria-pressed={leaderPos === p} onClick={() => setLeaderPos(p)} style={{ ...segBtn(leaderPos === p), fontWeight: 700 }}>{p}</button>
                        ))}
                    </div>
                    {activeLeaders.status === 'loading' ? (
                        <div style={{ fontFamily: DM, fontSize: '0.8rem', color: MUTED }}>Loading {statScope === 'season' ? 'season' : 'week'} stats…</div>
                    ) : activeLeaders.status === 'error' ? (
                        <div role="status" style={{ fontFamily: DM, fontSize: '0.8rem', color: MUTED }}>{statScope === 'season' ? 'Season' : 'Weekly'} player statistics could not load.</div>
                    ) : activeLeaders.status === 'unavailable' ? (
                        <div style={{ fontFamily: DM, fontSize: '0.8rem', color: MUTED }}>Season totals aren't available for this league.</div>
                    ) : !leaderRows.length ? (
                        <div style={{ fontFamily: DM, fontSize: '0.8rem', color: MUTED }}>No player statistics are available for this selection.</div>
                    ) : (
                        <div className="lct-leader-wrap" tabIndex={0} role="region" aria-label="Player statistics">
                            <table className="lct-leader-table">
                                <thead><tr>
                                    <th scope="col" aria-label="Rank">#</th>
                                    <th scope="col">Player</th>
                                    <th scope="col" aria-sort="descending" aria-label="Fantasy points">PTS</th>
                                    {leaderPos === 'Overall' && <th scope="col">Owner</th>}
                                    {statCols.map(c => <th scope="col" key={c.key} aria-label={c.label} title={c.label}>{c.short}</th>)}
                                </tr></thead>
                                <tbody>{leaderRows.map((r, i) => (
                                    <tr key={r.pid}>
                                        <td>{i + 1}</td>
                                        <th scope="row">
                                            <button type="button" className="lct-profile-link" onClick={() => window.WR?.openPlayerCard?.(r.pid)}>
                                                {r.name}<small>{[r.pos, r.team].filter(Boolean).join(' · ')}</small>
                                            </button>
                                        </th>
                                        <td>{score(r.pts)}</td>
                                        {leaderPos === 'Overall' && <td>{_getOwnerName(r.rosterId)}</td>}
                                        {statCols.map(c => <td key={c.key}>{SC.formatStat(SC.computeStat(c.key, r.raw), c.format)}</td>)}
                                    </tr>
                                ))}</tbody>
                            </table>
                        </div>
                    )}
                </> })}
                </div>}
            </div>
            </React.Fragment>
            )}

        </div>
    );
}

window.LeagueCentralTab = LeagueCentralTab;
window.LeagueOverviewDecisions = LeagueOverviewDecisions;
window.buildLeagueOverviewDecision = buildLeagueOverviewDecision;
window.buildLeagueOverviewForm = buildLeagueOverviewForm;
window.buildLeagueOverviewOutlook = buildLeagueOverviewOutlook;
window.buildLeagueOverviewCup = buildLeagueOverviewCup;
