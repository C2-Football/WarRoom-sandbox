// ══════════════════════════════════════════════════════════════════
// js/utils/schedule-engine.js — window.App.Schedule
// Full-season schedule + win projection + bye-week watch for Game Day.
//
// buildSeason({ league, myRoster, playersData, statsData, stats2025Data })
//   → Promise<{ weeks: [{week, oppName, oppRosterId, isPast, isCurrent,
//                          winPct, margin, myProj, oppProj, result, bye,
//                          byes:{count, unfilled, thin, pids}}],
//                summary: {record, projRecord, projWins, projLosses,
//                          projPF, winPct, remainingWeeks, week},
//                byeWatch: [{week, count, unfilled, reason, pids, positions}],
//                scheduleUnset: bool }>
//
// Opponents come from App.Matchup.resolveSeasonOpponents (Sleeper + MFL).
// Each upcoming matchup is projected with App.WeeklyProj.optimalForRoster
// (median) + App.Matchup.forecast; completed weeks use actual scores when the
// platform exposes them. Bye watch = which of the user's ideal starters are on
// bye each week (+ whether a full lineup can still be fielded) — works with or
// without a posted schedule, so it powers the pre-season planning view too.
// Warroom-local util (direct <script> tag), no vendored mirror.
// ══════════════════════════════════════════════════════════════════
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    function currentWeek() {
        return (App.WeeklyProj && App.WeeklyProj.currentWeek && App.WeeklyProj.currentWeek()) || 1;
    }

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

    // NFL byes are team-level, so derive a { TEAM: byeWeek } map from the player
    // DB (Sleeper populates player.bye_week; MFL players inherit it via the
    // Sleeper crosswalk). This also covers uncrosswalked MFL 'mfl_' players — we
    // fall back to their team's bye — with no connector change.
    function buildTeamBye(playersData) {
        const map = {};
        if (!playersData) return map;
        for (const pid in playersData) {
            const p = playersData[pid];
            const bw = p && Number(p.bye_week);
            if (p && p.team && bw > 0) {
                const t = String(p.team).toUpperCase();
                if (!map[t]) map[t] = bw;
            }
        }
        return map;
    }

    async function buildSeason(opts) {
        opts = opts || {};
        const league = opts.league || {};
        const myRoster = opts.myRoster || null;
        const M = App.Matchup, WP = App.WeeklyProj;
        if (!myRoster || !M || !WP || !M.resolveSeasonOpponents) return null;

        const myRosterId = myRoster.roster_id;
        const curWk = root.S?.nflState && App.LeagueLiveScores ? App.LeagueLiveScores.currentWeek(league) : currentWeek();
        const firstWeek = Math.max(1, Math.min(18, Number(league.settings?.start_week) || 1));
        const pws = league.settings?.playoff_teams === 0 ? 19 : Number(league.settings?.playoff_week_start) || 15;
        const lastReg = Math.max(1, Math.min(18, pws - 1));
        const posted = league.settings?.last_scored_leg;
        const through = Number.isInteger(posted) && posted >= 0 && posted <= 18 ? posted : curWk - 1;
        const weeks = [];
        for (let w = firstWeek; w <= lastReg; w++) weeks.push(w);

        // Only provider rows are cached. Recompute forecasts from the caller's
        // current player, injury, scoring and projection inputs on each build.
        const playersData = opts.playersData;
        const oppMap = await M.resolveSeasonOpponents({ league, myRosterId, weeks });
        const rostersById = {};
        (league.rosters || []).forEach(r => { rostersById[String(r.roster_id)] = r; });

        const scheduleUnset = !Object.values(oppMap).some(game => game.oppRosterId != null);
        const projOpts = {
            playersData,
            statsData: opts.statsData,
            priorData: opts.stats2025Data || opts.priorData,
            objective: 'median',
        };

        // Bye resolution + the user's "ideal starters" reference. Week 1 rarely
        // has NFL byes, so the week-1 optimal is a clean bye-agnostic core lineup.
        const teamBye = buildTeamBye(playersData);
        const resolveBye = (pid) => {
            const p = playersData && playersData[pid];
            if (!p) return 0;
            return App.NFLByes ? App.NFLByes.weekForPlayer(p, App.NFLByes.seasonFor(league)) || 0 : Number(p.bye_week) || teamBye[String(p.team || '').toUpperCase()] || 0;
        };
        let coreStarterPids = [];
        try {
            const core = WP.optimalForRoster(myRoster, league, { ...projOpts, week: 1 });
            coreStarterPids = ((core.optimal && core.optimal.starters) || []).map(s => String(s.pid));
        } catch (e) { if (root.wrLog) root.wrLog('schedule.core', e); }

        let futureWins = 0, futureLosses = 0, futurePF = 0, winPctSum = 0, winPctCount = 0;

        const rows = weeks.map(w => {
            const entry = oppMap[w];
            const bye = entry?.bye === true;
            const oppRoster = entry ? rostersById[String(entry.oppRosterId)] : null;
            const isPast = w < curWk || w <= through;
            const isCurrent = w === curWk && !isPast;
            let winPct = null, margin = null, myProj = null, oppProj = null, result = null, mine = null;

            // My per-week optimal (current + future) powers BOTH the forecast and
            // the bye check (unfilled starting slots). Past weeks don't need it.
            if (!isPast) {
                try { mine = WP.optimalForRoster(myRoster, league, { ...projOpts, week: w }); }
                catch (e) { if (root.wrLog) root.wrLog('schedule.mine', e); }
            }

            if (entry && !bye) {
                // Only completed weeks count as final — live points mid-week
                // stay on the forecast path instead of stamping a W/L.
                const hasActual = w <= through && Number.isFinite(entry.myPts) && Number.isFinite(entry.oppPts);
                if (hasActual) {
                    result = entry.myPts > entry.oppPts ? 'W' : entry.myPts < entry.oppPts ? 'L' : 'T';
                    myProj = entry.myPts;
                    oppProj = entry.oppPts;
                } else if (mine && oppRoster) {
                    try {
                        const theirs = WP.optimalForRoster(oppRoster, league, { ...projOpts, week: w });
                        const myDist = M.dist(mine.optimal.starters.map(s => s.pid), mine.projections, 'median');
                        const oppDist = M.dist(theirs.optimal.starters.map(s => s.pid), theirs.projections, 'median');
                        const complete = mine.optimal.complete !== false && theirs.optimal.complete !== false
                            && myDist.n > 0 && myDist.n === mine.optimal.slots?.length
                            && oppDist.n > 0 && oppDist.n === theirs.optimal.slots?.length;
                        const fc = complete ? M.forecast(myDist, oppDist) : null;
                        if (fc?.winPct != null) {
                            winPct = fc.winPct; margin = fc.margin; myProj = fc.projMe; oppProj = fc.projOpp;
                            if (!isPast) {
                                futureWins += fc.winPct / 100;
                                futureLosses += (100 - fc.winPct) / 100;
                                futurePF += fc.projMe;
                                winPctSum += fc.winPct; winPctCount++;
                            }
                        }
                    } catch (e) { if (root.wrLog) root.wrLog('schedule.projectWeek', e); }
                }
            }

            // Bye watch: how many of my ideal starters are on bye this week, and
            // can I still fill every starting slot (unfilled = a real hole)?
            let byeCount = 0, unfilled = 0, byePids = [];
            if (!isPast) {
                byePids = coreStarterPids.filter(pid => resolveBye(pid) === w);
                byeCount = byePids.length;
                if (mine && mine.optimal && mine.optimal.slots) unfilled = mine.optimal.slots.filter(s => !s.pid).length;
            }
            const thin = unfilled > 0 || byeCount >= 2;

            return {
                week: w, bye,
                oppRosterId: entry && entry.oppRosterId,
                oppName: oppRoster ? rosterName(oppRoster, league) : (bye ? 'BYE' : '—'),
                isPast, isCurrent, winPct, margin, myProj, oppProj, result,
                byes: { count: byeCount, unfilled, thin, pids: byePids },
            };
        });

        // Bye watch summary: the worst upcoming weeks (holes first, then most byes).
        const byeWatch = rows
            .filter(r => !r.isPast && (r.byes.count > 0 || r.byes.unfilled > 0))
            .sort((a, b) => (b.byes.unfilled - a.byes.unfilled) || (b.byes.count - a.byes.count) || (a.week - b.week))
            .slice(0, 3)
            .map(r => ({
                week: r.week, count: r.byes.count, unfilled: r.byes.unfilled, pids: r.byes.pids,
                // 'bye' = bye starters drive the flag; 'gap' = slots are empty
                // for non-bye reasons (position unrostered, players OUT).
                reason: r.byes.count > 0 ? 'bye' : 'gap',
                positions: r.byes.pids.map(pid => {
                    const p = playersData && playersData[pid];
                    return (App.normPos && App.normPos(p && p.position)) || (p && p.position) || '?';
                }),
            }));

        const st = (myRoster.settings) || {};
        const wins = Number(st.wins) || 0, losses = Number(st.losses) || 0, ties = Number(st.ties) || 0;
        const pf = Number.isFinite(st.fpts) ? st.fpts + (Number(st.fpts_decimal) || 0) / 100 : null;
        const projWins = wins + futureWins;
        const projLosses = losses + futureLosses;
        const r1 = n => Math.round(n * 10) / 10;

        const missingWeeks = rows.filter(row => row.week > through && !row.bye && row.winPct == null).length;
        const missingRecord = missingWeeks || Number(league.settings?.league_average_match) === 1 && winPctCount > 0;
        const summary = {
            week: curWk,
            record: wins + '-' + losses + (ties ? '-' + ties : ''),
            projWins: missingRecord ? null : r1(projWins),
            projLosses: missingRecord ? null : r1(projLosses),
            projRecord: missingRecord ? null : r1(projWins) + '-' + r1(projLosses) + (ties ? '-' + ties : ''),
            projPF: missingWeeks || pf == null ? null : r1(pf + futurePF),
            // Forward-looking only: average of remaining-week forecasts. No
            // record-percentage fallback — a season record is not a "WIN%".
            winPct: !missingWeeks && winPctCount ? Math.round(winPctSum / winPctCount) : null,
            remainingWeeks: winPctCount,
        };

        return { weeks: rows, summary, byeWatch, scheduleUnset };
    }

    App.Schedule = App.Schedule || { buildSeason, buildTeamBye };
})(typeof window !== 'undefined' ? window : globalThis);
