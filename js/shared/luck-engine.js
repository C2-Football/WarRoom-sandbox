// All-play records, expected wins and schedule luck. The actual record here
// is head-to-head. A separate median decision belongs in the standings once.
// Weekly scores and opponents stay at provider precision for simulations.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};

    function rosterName(roster, league) {
        if (!roster) return '—';
        const users = (league && league.users) || [];
        const u = users.find(x => String(x.user_id) === String(roster.owner_id));
        return (roster.metadata && roster.metadata.team_name)
            || roster._team_name
            || (u && u.metadata && u.metadata.team_name)
            || (u && u.display_name)
            || ('Team ' + roster.roster_id);
    }

    function range({ league = {}, throughWeek } = {}) {
        const settings = league.settings || {};
        const current = App.WeeklyProj?.currentWeek?.() || root.S?.nflState?.week || 1;
        const requested = Number(throughWeek ?? current - 1);
        return { start: Math.max(1, Number(settings.start_week) || 1),
            through: Math.min(18, (Number(settings.playoff_week_start) || 19) - 1, Number.isInteger(requested) ? requested : 0) };
    }
    const chopped = league => App.Chopped?.isChopped?.(league) || league.type === 'chopped' || league.leagueSkin?.type === 'chopped';
    const result = (points, other) => points > other ? 'W' : points < other ? 'L' : 'T';
    const rounded = value => Math.round(value * 1e6) / 1e6;

    // Both Sleeper rows and preloaded adapter rows use this validation. A
    // partial field cannot establish percentiles, opponents or a league median.
    function scoredWeek(league, raw, requireGames = false) {
        if (!Array.isArray(raw) || raw.length < 2 || [league.total_rosters,league.settings?.num_teams].some(n =>
            n != null && Number(n) !== raw.length)) return null;
        const ids = new Set(), counts = new Map(), rows = [];
        for (const r of raw) {
            const rosterId = r?.rosterId ?? r?.roster_id;
            if (rosterId == null || ids.has(String(rosterId))) return null;
            ids.add(String(rosterId));
            const points = App.LeagueLiveScores?.rosterPoints ? App.LeagueLiveScores.rosterPoints(r) : r.custom_points ?? r.points;
            if (!Number.isFinite(points)) return null;
            const matchupId = r.matchupId !== undefined ? r.matchupId : r.matchup_id;
            if (matchupId != null) {
                if (!Number.isFinite(matchupId) && !(typeof matchupId === 'string' && matchupId.trim())) return null;
                const key = String(matchupId).trim();
                counts.set(key, (counts.get(key) || 0) + 1);
            }
            rows.push({ rosterId, points, matchupId });
        }
        if (league.rosters?.length && (ids.size !== league.rosters.length ||
            new Set(league.rosters.map(r => String(r.roster_id))).size !== ids.size ||
            league.rosters.some(r => !ids.has(String(r.roster_id))))) return null;
        // Non-H2H adapters can supply scoring-only weeks. An explicit null is
        // a bye when other teams have actual games. Missing pairings are not.
        if (chopped(league)) return rows.map(row => ({...row, matchupId:null}));
        if ((requireGames && !counts.size) || (counts.size && rows.some(r => r.matchupId === undefined))
            || [...counts.values()].some(n => n !== 2)) return null;
        return rows;
    }

    async function loadScores(opts = {}) {
        const league = opts.league || {}, lid = league.league_id || league.id;
        const { start, through } = range(opts);
        const weeklyScores = {}, data = { weeklyScores, throughWeek: through, updatedAt: null };
        if (!lid || through < start) return data;
        const add = (week, raw, connected) => {
            const rows = scoredWeek(league, raw, connected);
            if (!rows) return;
            // Preserve signed scores and a verified 0–0. An unplayed scheduled
            // week can also contain all zeroes, without any evidence of play.
            if (connected && !rows.some(r => r.points !== 0) && !(Number(league.settings?.last_scored_leg) >= week)
                && !raw.some(r => Number.isFinite(r.custom_points))) return;
            weeklyScores[week] = rows;
        };
        const active = root.S?.currentLeague;
        const connected = App.LeagueLiveScores?.supported?.(league);
        const pre = league.weeklyScores || (!connected && active && String(active.league_id || active.id) === String(lid)
            && String(active.season) === String(league.season) ? root.S?.weeklyScores : null);
        if (pre && typeof pre === 'object' && !Array.isArray(pre)) {
            for (let w = start; w <= through; w++) if (pre[w]) add(w, pre[w], false);
            return data;
        }
        if (App.LeagueLiveTable?.loadHistory && connected) {
            try {
                const history = await App.LeagueLiveTable.loadHistory({ league, week: through + 1, signal: opts.signal,
                    force: opts.force, fetcher: opts.fetcher, now: opts.now });
                for (const w of history.priorWeeks) add(w.week, w.rows, true);
                data.updatedAt = history.updatedAt;
            } catch (error) {
                if (opts.signal?.aborted || error?.name === 'AbortError') throw error;
                data.reason = 'Completed weekly scores could not be verified.';
            }
            return data;
        }
        if (typeof root.fetchMatchups !== 'function' || connected === false) return data;
        const weeks = Array.from({ length: through - start + 1 }, (_, i) => start + i);
        await Promise.all(weeks.map(async w => {
            try { add(w, await root.fetchMatchups(lid, w), true); }
            catch (_) { /* Missing weeks remain absent. */ }
        }));
        return data;
    }
    async function fetchWeeklyScores(opts) { return (await loadScores(opts)).weeklyScores; }

    // Pure compute also supports counterfactual scoring in Rule Lab. Never
    // substitute an official total for the scores in a hypothetical league.
    function buildLedger({ league = {}, weeklyScores = {}, throughWeek } = {}) {
        const rosters = league.rosters || [];
        const { start, through } = range({league, throughWeek:throughWeek ?? 18});
        const weeks = [];
        const byId = new Map(rosters.map(r => [String(r.roster_id), {
            rosterId: r.roster_id, name: rosterName(r, league), wins: 0, losses: 0, ties: 0,
            allPlayW: 0, allPlayL: 0, allPlayT: 0, pf: 0, pa: 0, weekly: [],
        }]));
        for (let w = start; w <= through; w++) {
            const rows = scoredWeek(league, weeklyScores[w]);
            if (!rows || !byId.size) {
                if (throughWeek != null) break;
                continue;
            }
            weeks.push(w);
            const pts = rows.map(r => r.points).sort((a, b) => a - b);
            const mid = Math.floor(pts.length / 2);
            const median = pts.length % 2 ? pts[mid] : rounded((pts[mid - 1] + pts[mid]) / 2);
            for (const r of rows) {
                const me = byId.get(String(r.rosterId));
                let apW = 0, apL = 0, apT = 0;
                for (const o of rows) {
                    if (o === r) continue;
                    if (r.points > o.points) apW++; else if (r.points < o.points) apL++; else apT++;
                }
                me.allPlayW += apW; me.allPlayL += apL; me.allPlayT += apT;
                me.pf += r.points;
                const opp = r.matchupId == null ? null : rows.find(o => o !== r && o.matchupId != null && String(o.matchupId).trim() === String(r.matchupId).trim());
                const outcome = opp ? result(r.points, opp.points) : null;
                if (opp) {
                    me.pa += opp.points;
                    me[outcome === 'W' ? 'wins' : outcome === 'L' ? 'losses' : 'ties']++;
                }
                me.weekly.push({ week: w, pts: r.points, result: outcome, opponentId: opp ? String(opp.rosterId) : null,
                    opponentPoints: opp?.points ?? null, allPlayW: apW, allPlayL: apL, allPlayT: apT, median, medianResult: result(r.points, median) });
            }
        }
        const rows = [...byId.values()].map(t => {
            const apGames = t.allPlayW + t.allPlayL + t.allPlayT;
            const allPlayPct = apGames ? (t.allPlayW + t.allPlayT / 2) / apGames : 0;
            const expWins = allPlayPct * (t.wins + t.losses + t.ties);
            return {
                ...t, pf: rounded(t.pf), pa: rounded(t.pa), weeklyPF: rounded(t.pf), weeklyPA: rounded(t.pa),
                pointsSource: 'matchups', paSource: 'matchups', pointsThroughWeek: weeks.at(-1) ?? start - 1,
                allPlayPct: Math.round(allPlayPct * 1000) / 1000,
                expWins: Math.round(expWins * 10) / 10,
                luck: Math.round(((t.wins + t.ties / 2) - expWins) * 10) / 10,
            };
        }).sort(byRecord);
        return { scope:{league_id:league.league_id || league.id, season:league.season}, rows, weeks, complete: weeks.length === Math.max(0, (throughWeek ?? weeks.at(-1) ?? start - 1) - start + 1) };
    }
    function byRecord(a, b) {
        return (App.LeagueLiveScores?.compareRecord?.(a,b) ?? (b.wins + b.ties / 2) - (a.wins + a.ties / 2)) || b.pf - a.pf;
    }
    async function build(opts = {}) {
        const data = await loadScores(opts);
        const league = opts.league || {};
        const ledger = buildLedger({league, weeklyScores:data.weeklyScores, throughWeek:data.throughWeek});
        if (ledger.complete && ledger.weeks.length && App.LeagueLiveScores?.standingTotals) {
            for (const row of ledger.rows) {
                const roster = league.rosters.find(r => String(r.roster_id) === String(row.rosterId));
                const record = {...row};
                if (Number(league.settings?.league_average_match) === 1) {
                    for (const g of row.weekly) record[g.medianResult === 'W' ? 'wins' : g.medianResult === 'L' ? 'losses' : 'ties']++;
                }
                const totals = App.LeagueLiveScores.standingTotals(league, record, roster, data.throughWeek);
                if (totals.source === 'posted') {
                    row.pf = totals.pf / 100;
                    row.pa = totals.pa / 100;
                    row.pointsSource = totals.source;
                    row.paSource = totals.paSource;
                }
            }
            ledger.rows.sort(byRecord);
        }
        if (!ledger.complete) data.reason ||= 'A complete run of scored weeks is required.';
        return { ...ledger, ...data };
    }

    App.Luck = App.Luck || { fetchWeeklyScores, buildLedger, build, rosterName };
    /* global module */
    if (typeof module !== 'undefined' && module.exports) module.exports = App.Luck;
})(typeof window !== 'undefined' ? window : globalThis);
