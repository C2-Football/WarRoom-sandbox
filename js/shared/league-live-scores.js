// Shared Sleeper scoreboard polling. Fantasy totals come from the league's
// scored matchup feed, never generic NFL points or a projection estimate.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const INTERVAL = 30000;
    const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
    function supported(league) {
        if (!league || !(league.league_id || league.id)) return false;
        if (league._mfl || league._mflLeagueId || league._espn || league._yahoo) return false;
        const provider = String(league._platform || league.platform || league.provider || '').toLowerCase();
        return (!provider || provider === 'sleeper') && !/^(mfl|espn|yahoo|manual|demo)_/.test(String(league.league_id || league.id));
    }
    function currentWeek(league) {
        const state = root.S || {}, nfl = state.nflState || {};
        const season = Number(league && league.season);
        const liveSeason = Number(nfl.season) || new Date().getFullYear();
        const clamp = w => Math.max(1, Math.min(18, Math.floor(Number(w) || 1)));
        if (season && season !== liveSeason) return season < liveSeason ? clamp(league.settings?.leg || 18) : 1;
        if (nfl.season_type && nfl.season_type !== 'regular') {
            return nfl.season_type === 'post' ? 18 : clamp(league?.settings?.leg || 1);
        }
        return clamp(nfl.display_week || nfl.week || state.currentWeek || league?.settings?.leg || 1);
    }
    function interruptionLabel(...rows) {
        for (const row of rows) {
            const status = String(row?.status || '').trim().toLowerCase();
            if (status === 'canceled' || status === 'cancelled') return 'Matchup cancelled';
            if (status === 'postponed' || status === 'suspended') return 'Matchup ' + status;
        }
        return null;
    }
    const interrupted = row => !!interruptionLabel(row);
    function freshScores(board) {
        return !!board && !board.error && ['ready', 'refreshing'].includes(board.status)
            && (board.updatedAt == null || (Number.isFinite(board.updatedAt) && Date.now() - board.updatedAt <= INTERVAL * 3));
    }
    function rosterPoints(row) {
        if (interrupted(row)) return null;
        // An explicit replacement is the scored result, including zero and
        // penalties. A malformed replacement cannot verify the original score.
        return number(row?.custom_points ?? row?.points);
    }
    // A shared identifier is not enough for head-to-head scoring. Byes, missing
    // opponents, duplicate rosters and multi-team groups have no unique pair.
    function pairFor(rows, rosterId) {
        if (!Array.isArray(rows) || rosterId == null) return null;
        const byId = id => rows.filter(row => row?.roster_id != null && String(row.roster_id) === String(id));
        const matches = byId(rosterId);
        const mine = matches[0];
        if (matches.length !== 1 || mine.matchup_id == null || !String(mine.matchup_id).trim()) return null;
        const group = rows.filter(row => row?.matchup_id != null && String(row.matchup_id) === String(mine.matchup_id));
        if (group.length !== 2) return null;
        const opponent = group.find(row => row !== mine);
        return opponent?.roster_id != null && byId(opponent.roster_id).length === 1 ? { mine, opponent } : null;
    }
    const inactive = new Set(['BN', 'BE', 'BENCH', 'IR', 'TAXI', 'RES', 'RESERVE']);
    function starterSlots(league) {
        return (league?.roster_positions || []).filter(slot => !inactive.has(String(slot).trim().toUpperCase()));
    }
    function submittedLineup(row, league) {
        const starters = row?.starters;
        if (!Array.isArray(starters) || !starters.length) return null;
        const expected = starterSlots(league).length;
        if (expected && starters.length !== expected) return null;
        const seen = new Set();
        for (const raw of starters) {
            if (raw == null || !['number','string'].includes(typeof raw) || !String(raw).trim()) return null;
            const id = String(raw).trim();
            if (id === '0') continue;
            if (seen.has(id)) return null;
            seen.add(id);
        }
        return starters.map(item => String(item).trim());
    }
    // Only the week's submitted lineup can support a lineup decision. An
    // unsupported league keeps its native roster. A failed feed cannot.
    function submittedRoster(league, roster, board) {
        if (roster?.roster_id == null) return null;
        if (!supported(league)) return roster;
        if (!board?.supported || Number(board.week) !== currentWeek(league) || !freshScores(board) || !Array.isArray(board.rows)) return null;
        const rows = board.rows.filter(row => String(row?.roster_id) === String(roster.roster_id));
        const inScope = item => [item?.league_id,item?.leagueId].every(id=>id==null || String(id)===String(league.league_id || league.id))
            && (item?.season==null || String(item.season)===String(league.season))
            && (item?.week==null || Number(item.week)===Number(board.week));
        if (!Number.isFinite(board.updatedAt) || board.updatedAt > Date.now() || !inScope(board) || !inScope(rows[0])) return null;
        const starters = rows.length === 1 && !interrupted(rows[0]) && submittedLineup(rows[0], league);
        return starters ? { ...roster, starters } : null;
    }
    // Sleeper has separate team-defense and individual defensive weights.
    // The shared calculator also accepts older stat aliases. Don't let it
    // award a D/ST point for an individual player's idp_ff, sack, etc.
    function rosterScorer(league, calculate) {
        const rules = league?.scoring_settings || {};
        if (!supported(league)) return (raw, position) => calculate(raw, rules, position);
        const individual = { ...rules };
        for (const key of ['ff', 'fum_rec', 'sack', 'int', 'tkl_loss', 'def_td', 'safe', 'blk_kick']) {
            delete individual[key];
        }
        return (raw, position, pid) => {
            const team = ['DEF', 'DST', 'D/ST', 'D-ST', 'TEAM'].includes(String(position).toUpperCase()) || (!position && /^(?:TEAM_)?[A-Z]{2,3}$/.test(String(pid)));
            return calculate(raw, team ? rules : individual, team ? 'DEF' : position);
        };
    }
    function compareRecord(a, b) {
        const games = t => (t.wins + t.losses + (t.ties || 0)) || 1;
        const credits = t => 2 * t.wins + (t.ties || 0);
        return credits(b) * games(a) - credits(a) * games(b);
    }
    // All amounts returned here are integer hundredths. Never rewrite a game
    // from a season total, or use today's totals in an earlier standings table.
    function standingTotals(league, row, roster, week) {
        const stats = roster?.settings, settings = league.settings || {};
        const cents = field => {
            const whole = stats?.[field], fraction = stats?.[field + '_decimal'] ?? 0;
            return Number.isInteger(whole) && Number.isInteger(fraction) && fraction >= 0 && fraction < 100 ? whole * 100 + fraction : null;
        };
        const amount = value => Number.isFinite(value) ? Math.round(100 * value) : null;
        const weeklyPF = amount(row.weeklyPF ?? row.pf ?? row.pointsFor);
        const weeklyPA = amount(row.weeklyPA ?? row.pa ?? row.pointsAgainst);
        const officialPF = cents('fpts'), last = Number(settings.last_scored_leg);
        // Sleeper excludes playoff and consolation games from PF, PA and Max PF.
        // https://support.sleeper.com/en/articles/4121810-do-pf-and-pa-track-the-whole-season
        // Use that cutoff only for a verified full regular season. Never carry
        // these totals into an earlier edition or infer a corrected game score.
        const ended = week === Number(settings.playoff_week_start) - 1 && last > week;
        const median = settings.league_average_match ?? 0;
        const decisions = (week - (Number(settings.start_week) || 1) + 1) * (1 + median);
        const regularOnly = ended && supported(league) && !league._portfolioStale &&
            ['post_season','complete'].includes(league.status) && Number.isInteger(settings.last_scored_leg) && last <= 18 &&
            [0,1].includes(median) && row.wins + row.losses + row.ties === decisions &&
            (roster?.league_id == null || String(roster.league_id) === String(league.league_id || league.id));
        const frozen = ended && !regularOnly && officialPF === weeklyPF;
        const posted = Number.isInteger(week) && week >= (Number(settings.start_week) || 1)
            && (last === week || regularOnly || frozen) && officialPF !== null && weeklyPF !== null
            && ['wins', 'losses', 'ties'].every(key => Number.isInteger(row[key]) && stats[key] === row[key]);
        // A matching points-for total cannot date a later points-against correction.
        const officialPA = cents('fpts_against');
        const postedPA = posted && (!frozen || officialPA === weeklyPA) ? officialPA : null;
        return { pf: posted ? officialPF : weeklyPF, pa: postedPA ?? weeklyPA, possible: posted ? cents('ppts') : null,
            weeklyPF, weeklyPA, throughWeek: week, source: posted ? 'posted' : 'matchups', paSource: postedPA !== null ? 'posted' : 'matchups' };
    }
    function scoreScope(league) {
        const settings = league?.settings || {};
        const rosters = (league?.rosters || []).map(r => {
            const s = r.settings || {};
            return [String(r.roster_id), r.owner_id, s.division ?? r.division, s.wins, s.losses, s.ties,
                s.fpts, s.fpts_decimal, s.fpts_against, s.fpts_against_decimal, s.ppts, s.ppts_decimal];
        }).sort(([a],[b]) => a.localeCompare(b));
        return JSON.stringify([league?.platform || league?.provider || 'sleeper', league?.league_id || league?.id, league?.season,
            league?.total_rosters, settings.num_teams, settings.start_week, settings.playoff_week_start, settings.league_average_match, settings.last_scored_leg,
            settings.divisions, settings.playoff_seed_type, settings.playoff_teams, settings.playoff_round_type,
            settings.leg, league?.status, league?.bracket_overrides_id,
            Object.entries(league?.scoring_settings || {}).sort(([a],[b]) => a.localeCompare(b)), league?.roster_positions, rosters, ...(league?._portfolioStale ? ['stale'] : [])]);
    }
    function playerPoints(row, pid) {
        return number(row?.players_points?.[String(pid)]);
    }
    const aliases = { WSH: 'WAS', JAC: 'JAX', LA: 'LAR', AZ: 'ARI', OAK: 'LV', SD: 'LAC' };
    function teamCode(team) {
        const code = String(team || '').trim().toUpperCase();
        return aliases[code] || code;
    }
    function playerGame(games, player) {
        const team = teamCode(player?.team);
        return team ? games?.find(game => teamCode(game.home) === team || teamCode(game.away) === team) : undefined;
    }
    function starterProgress(row, playersData, games, league, week) {
        const App = root.App;
        const starters = submittedLineup(row, league);
        const result = { finished: 0, remaining: 0, bye: 0, unknown: 0, empty: 0, text: 'Game status unavailable' };
        if (!starters || !games?.length || typeof App?.NflContext?.gameStatus !== 'function') return result;
        const byTeam = new Map();
        games.forEach(game => { byTeam.set(teamCode(game.home), game); byTeam.set(teamCode(game.away), game); });
        starters.forEach(pid => {
            if (!pid || String(pid) === '0') { result.empty++; return; }
            const player = playersData?.[pid];
            const game = player?.team ? byTeam.get(teamCode(player.team)) : null;
            const status = App.NflContext.gameStatus(game);
            if (status === 'final') result.finished++;
            else if (status === 'live' || status === 'upcoming') result.remaining++;
            else if (!game && Number(App.NFLByes?.weekForPlayer?.(player, App.NFLByes?.seasonFor?.(league))) === Number(week)) result.bye++;
            else result.unknown++;
        });
        if (!result.finished && !result.remaining && !result.bye && !result.empty) return result;
        result.text = [`${result.finished} final`, `${result.remaining} left`, result.bye ? `${result.bye} bye` : null, result.unknown ? `${result.unknown} unknown` : null, result.empty ? `${result.empty} empty` : null].filter(Boolean).join(' · ');
        return result;
    }

    function weekSettled(games) {
        return !!games?.length && games.every(game => root.App?.NflContext?.gameStatus?.(game) === 'final');
    }
    function lineupFinished(progress, games) {
        return !!progress?.finished && !progress.unknown && !progress.remaining && (!progress.empty || weekSettled(games));
    }

    // Completed games contribute their earned total only. Unfinished players use
    // their full-game estimate, with live estimates never below points already earned.
    function projectedFinish(row, playersData, games, league, week, projections, service = { rosterPoints, playerPoints }) {
        const total = service.rosterPoints(row);
        const starters = submittedLineup(row, league);
        if (total == null || !Number.isFinite(Number(total)) || !starters || !games?.length) return null;
        if (starters.includes('0') && !weekSettled(games)) return null;
        const byTeam = new Map();
        games.forEach(game => { byTeam.set(teamCode(game.home), game); byTeam.set(teamCode(game.away), game); });
        let finish = Number(total);
        for (const pid of starters) {
            if (!pid || String(pid) === '0') continue;
            const player = playersData?.[pid], game = player?.team ? byTeam.get(teamCode(player.team)) : null;
            const status = root.App?.NflContext?.gameStatus?.(game) || 'unknown';
            if (status === 'final') continue;
            if (!game && Number(root.App?.NFLByes?.weekForPlayer?.(player, Number(league?.season))) === Number(week)) continue;
            if (!['live', 'upcoming'].includes(status)) return null;
            const projection = projections?.[pid];
            const estimate = projection?.points?.median ?? (projection?.availabilityUnknown && projection?.scoringSupport?.supported !== false
                ? projection?.conditionalPoints?.median : null);
            // A missing baseline also scores as zero in the projection engine; it
            // must remain unavailable rather than silently predicting zero.
            const statLine = projection?.statLine?.median;
            const scoringStat = /^(?:pass_|rush_|rec(?:_|$)|fum_|def_|fg|xp|idp_|tkl|sack|int(?:_|$)|ff$|fr(?:_|$)|safe|blk|st_|pts_allow|yds_allow|bonus_)/;
            const hasStats = statLine && Object.entries(statLine).some(([key, value]) => scoringStat.test(key) && value != null && value !== '' && Number.isFinite(Number(value)));
            if (projection?.scoringSupport?.supported === false || !hasStats || estimate == null || !Number.isFinite(Number(estimate))) return null;
            const earned = service.playerPoints(row, pid);
            if (status === 'live' && (earned == null || !Number.isFinite(Number(earned)))) return null;
            const actual = earned == null ? 0 : Number(earned);
            finish += Math.max(status === 'live' ? actual : -Infinity, Number(estimate)) - actual;
        }
        return finish;
    }

    function finishAssumption(row, projections, playersData, games) {
        return (row?.starters || []).some(pid => {
            if (!projections?.[pid]?.availabilityUnknown || projections[pid].conditionalPoints?.median == null) return false;
            if (!games) return true;
            const team = teamCode(playersData?.[pid]?.team);
            const game = games.find(g => [teamCode(g.home), teamCode(g.away)].includes(team));
            return !!game && ['live','upcoming'].includes(App.NflContext?.gameStatus?.(game));
        }) ? 'If questionable players play' : null;
    }

    function finishReading(row, players, games, league, week, projections, board) {
        const progress = starterProgress(row, players, games, league, week);
        const fresh = (!board || freshScores(board)) && !interrupted(row);
        const final = !!(fresh && lineupFinished(progress, games) && rosterPoints(row) != null);
        const finish = fresh && !final ? projectedFinish(row, players, games, league, week, projections) : null;
        const conditional = finish != null && finishAssumption(row, projections, players, games);
        return { progress, final, finish, conditional };
    }
    function matchedGroup(group, rows) {
        if (group?.teams?.length !== 2 || group.matchupId == null) return false;
        const pair = pairFor(rows, group.teams[0].roster_id);
        return !!pair && String(pair.mine.matchup_id) === String(group.matchupId)
            && String(pair.opponent.roster_id) === String(group.teams[1].roster_id);
    }
    function groupRows(rows) {
        const groups = new Map();
        (rows || []).forEach(row => {
            if (row?.roster_id == null) return;
            const key = row.matchup_id == null ? 'bye:' + row.roster_id : 'matchup:' + row.matchup_id;
            if (!groups.has(key)) groups.set(key, { key, matchupId: row.matchup_id ?? null, teams: [] });
            groups.get(key).teams.push(row);
        });
        return Array.from(groups.values());
    }
    const empty = (week, isSupported) => ({ status: isSupported ? 'idle' : 'unsupported', week, supported: isSupported, rows: [], groups: [], updatedAt: null, error: null });

    // Factory permits deterministic lifecycle/failure testing without a browser.
    function createClient(options) {
        const env = options || {};
        const fetcher = env.fetch || ((...args) => root.fetch(...args));
        const now = env.now || Date.now;
        const schedule = env.setTimeout || root.setTimeout?.bind(root);
        const cancel = env.clearTimeout || root.clearTimeout?.bind(root);
        const doc = env.document === undefined ? root.document : env.document;
        const entries = new Map();
        function entry(league, week) {
            const id = String(league.league_id || league.id), key = scoreScope(league) + '|' + week;
            if (entries.size >= 100 && !entries.has(key)) {
                const idle = [...entries].find(([, value]) => !value.listeners.size && !value.pending);
                if (idle) entries.delete(idle[0]);
            }
            if (!entries.has(key)) entries.set(key, { id, week, state: empty(week, true), listeners: new Set(), readers: 0, pending: null, timer: null, controller: null });
            return entries.get(key);
        }
        function emit(e) { e.listeners.forEach(fn => fn(e.state)); }
        function later(e) {
            if (e.timer !== null) cancel(e.timer);
            e.timer = null;
            if (e.listeners.size && !doc?.hidden) e.timer = schedule(() => { e.timer = null; refresh(e); }, INTERVAL);
        }
        function refresh(e) {
            if (e.pending) {
                if (!e.controller?.signal.aborted) return e.pending;
                return e.pending.then(() => refresh(e));
            }
            e.state = { ...e.state, status: e.state.updatedAt !== null ? 'refreshing' : 'loading', error: null };
            emit(e);
            const Controller = root.AbortController;
            e.controller = Controller ? new Controller() : null;
            const timeout = e.controller ? schedule(() => e.controller?.abort(), 15000) : null;
            e.pending = Promise.resolve().then(() => fetcher('https://api.sleeper.app/v1/league/' + encodeURIComponent(e.id) + '/matchups/' + e.week, { cache: 'no-store', ...(e.controller ? { signal: e.controller.signal } : {}) }))
                .then(response => { if (!response.ok) throw new Error('Scores could not be refreshed.'); return response.json(); })
                .then(rows => {
                    if (!Array.isArray(rows) || rows.some(row => !row || row.roster_id == null)
                        || new Set(rows.map(row => String(row.roster_id))).size !== rows.length) throw new Error('Score data is unavailable.');
                    e.state = { ...e.state, status: 'ready', rows, groups: groupRows(rows), updatedAt: now(), error: null };
                })
                .catch(() => { e.state = { ...e.state, status: e.state.updatedAt !== null ? 'stale' : 'error', error: 'Could not refresh Sleeper scores. Try again shortly.' }; })
                .finally(() => {
                    if (timeout !== null) cancel(timeout);
                    e.pending = null; e.controller = null;
                    emit(e); later(e);
                });
            return e.pending;
        }
        function subscribe(league, week, listener) {
            if (!supported(league)) { listener(empty(week, false)); return () => {}; }
            const e = entry(league, week);
            e.listeners.add(listener); listener(e.state);
            if (!doc?.hidden && (e.state.updatedAt === null || now() - e.state.updatedAt >= INTERVAL)) refresh(e);
            else later(e);
            const visibility = () => {
                if (doc.hidden) { if (e.timer !== null) cancel(e.timer); e.timer = null; }
                else refresh(e);
            };
            doc?.addEventListener('visibilitychange', visibility);
            return () => {
                e.listeners.delete(listener);
                doc?.removeEventListener('visibilitychange', visibility);
                if (!e.listeners.size) {
                    if (e.timer !== null) cancel(e.timer);
                    e.timer = null;
                    // React unmounts the outgoing tab before mounting the next
                    // score consumer. Let it take over the in-flight request.
                    const active = e.controller;
                    if (active) Promise.resolve().then(() => {
                        if (!e.listeners.size && !e.readers && active === e.controller) active.abort();
                    });
                }
            };
        }
        // Point-in-time readers (including the schedule) use the same cache
        // and in-flight request as the visible scoreboard, without starting a poll.
        async function loadWeek(league, week) {
            if (!supported(league) || !Number.isInteger(week) || week < 1 || week > 18) return null;
            const e = entry(league, week);
            if (e.state.status === 'ready' && now() - e.state.updatedAt < INTERVAL) return e.state.rows;
            e.readers++;
            try {
                await refresh(e);
                return e.state.status === 'ready' ? e.state.rows : null;
            } finally { e.readers--; }
        }
        return { subscribe, loadWeek, refresh: (league, week) => supported(league) ? refresh(entry(league, week)) : Promise.resolve() };
    }
    let client;
    function loadWeek(league, week) {
        client = client || createClient();
        return client.loadWeek(league, week);
    }
    function useScores(opts) {
        const { league, enabled = true } = opts || {};
        const week = Math.max(1, Math.min(18, Math.floor(Number(opts?.week) || currentWeek(league))));
        const isSupported = supported(league);
        const key = scoreScope(league) + '|' + week + '|' + isSupported + '|' + enabled;
        const React = root.React;
        const [result, setResult] = React.useState(() => ({ key, state: empty(week, isSupported) }));
        React.useEffect(() => {
            if (!enabled) { setResult({ key, state: empty(week, isSupported) }); return undefined; }
            client = client || createClient();
            let active = true;
            const unsubscribe = client.subscribe(league, week, state => { if (active) setResult({ key, state }); });
            return () => { active = false; unsubscribe(); };
        }, [key]);
        const refresh = React.useCallback(() => {
            if (!enabled || !isSupported) return Promise.resolve();
            client = client || createClient();
            return client.refresh(league, week);
        }, [key]);
        return { ...(result.key === key ? result.state : empty(week, isSupported)), refresh };
    }
    App.LeagueLiveScores = { INTERVAL, supported, currentWeek, rosterPoints, rosterScorer, compareRecord, standingTotals, scoreScope,
        pairFor, matchedGroup, freshScores, interrupted, interruptionLabel, weekSettled, lineupFinished, finishReading, starterSlots, submittedLineup, submittedRoster, teamCode, playerGame, playerPoints, starterProgress, projectedFinish, finishAssumption, groupRows, createClient, loadWeek, useScores };
})(typeof window !== 'undefined' ? window : globalThis);
