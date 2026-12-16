// ══════════════════════════════════════════════════════════════════
// js/shared/league-history.js — Sleeper league history loader
//
// Walks the previous_league_id chain to fetch every season this league
// has existed, then aggregates per-owner records (wins/losses/points/
// place/champ/runner-up). Output is exposed via:
//
//   window.WrHistory.load(currentLeague)        — fetch + cache (Promise)
//   window.WrHistory.loadIfMissing(currentLeague) — fetch only if cache stale
//   window.buildOwnerHistory()                  — { rosterId: ownerHistory }
//                                                  read by Trophy Room
//   window.App.LI.championships                 — { season: { champion, runnerUp } }
//   localStorage['wr_history_v3_<leagueId>']    — derived owner history for achievements
//
// Emits a 'wr_history_loaded' window event when fresh data lands so
// React widgets can re-render.
//
// Cache TTL: 6 hours per league.
// ══════════════════════════════════════════════════════════════════
(function () {
    'use strict';

    const SLEEPER = 'https://api.sleeper.app/v1';
    // The provider's regular-season record is per owner. A tie earns half
    // a win. Imported Chronicles retain their own, explicitly labelled scope.
    function recordSummary(row) {
        const [wins, losses, ties] = [row.wins, row.losses, row.ties ?? 0].map(Number);
        const valid = [wins, losses, ties].every(n => Number.isInteger(n) && n >= 0);
        const games = valid ? wins + losses + ties : 0;
        const rate = games ? (wins + ties / 2) / games : null;
        return {games, rate, record: valid ? wins + '-' + losses + (ties ? '-' + ties : '') : '—',
            percent: rate == null ? '—' : Math.round(rate * 100) + '%'};
    }
    const CACHE_TTL = 6 * 60 * 60 * 1000;
    const CHAIN_MAX = 15;
    const CACHE_KEY = lid => 'wr_history_v3_' + lid;
    const memoryCache = Object.create(null);
    const sources = new Map();
    const requests = new Map();
    let activeLeagueId = null;
    let latest = null;
    const state = () => window.App?.S || window.S;
    const account = () => String((window.App?.OD || window.OD)?.getCurrentUserId?.() ?? '');
    function sourceFor(lid) {
        const s = state();
        if (String(s?.currentLeagueId) === String(lid)) {
            const league = s?.leagues?.find(l => String(l.league_id ?? l.id) === String(lid));
            if (league) return { ...league, rosters: s.rosters || league.rosters };
        }
        return sources.get(String(lid));
    }
    function historyScope(lid, league = sourceFor(lid)) {
        const owners = (league?.rosters || []).map(r => [
            String(r.roster_id), String(r.owner_id ?? ''), r.settings?.wins, r.settings?.losses,
            r.settings?.ties, r.settings?.fpts, r.settings?.fpts_decimal, r.settings?.fpts_against, r.settings?.fpts_against_decimal,
        ]).sort(([a],[b]) => a.localeCompare(b));
        return JSON.stringify(['owner-history-v3',account(),String(state()?.myUserId ?? ''),String(lid),
            String(league?.season ?? ''),league?.settings?.last_scored_leg,league?.settings?.playoff_round_type,owners]);
    }

    function fetchJson(url) {
        return fetch(url).then(r => (r.ok ? r.json() : null)).catch(() => null);
    }

    // Walk previous_league_id chain — returns array of { leagueId, season, info }
    async function walkChain(startId) {
        const out = [];
        let lid = startId;
        const seen = new Set();
        while (lid && lid !== '0' && out.length < CHAIN_MAX && !seen.has(lid)) {
            seen.add(lid);
            const info = await fetchJson(SLEEPER + '/league/' + lid);
            if (!info || String(info.league_id) !== String(lid) || !Number(info.season)) return [];
            out.push({ leagueId: lid, season: parseInt(info.season) || null, info });
            lid = info.previous_league_id;
        }
        if (lid && lid !== '0' && seen.has(lid)) return [];
        return out;
    }

    async function fetchSeasonData(leagueId) {
        const [rosters, users, bracket, drafts] = await Promise.all([
            fetchJson(SLEEPER + '/league/' + leagueId + '/rosters'),
            fetchJson(SLEEPER + '/league/' + leagueId + '/users'),
            fetchJson(SLEEPER + '/league/' + leagueId + '/winners_bracket'),
            fetchJson(SLEEPER + '/league/' + leagueId + '/drafts'),
        ]);
        return { rosters, users, bracket, drafts };
    }

    // roster_id (string) → draft slot (1-based) for a season, from that
    // season's own draft — never the current league's. Prefers
    // slot_to_roster_id (direct, roster-space); falls back to draft_order
    // (user_id → slot) mapped through that season's owner_id. Picks the
    // draft with the most-populated slot map when a season carries more
    // than one (e.g. a supplemental draft).
    function draftSlotsFromSeason(s) {
        const out = {};
        const candidates = Array.isArray(s.drafts) ? s.drafts : [];
        if (!candidates.length) return out;
        const rosterByOwner = {};
        (s.rosters || []).forEach(r => { if (r.owner_id) rosterByOwner[r.owner_id] = r.roster_id; });
        let best = out;
        candidates.forEach(draft => {
            if (!draft) return;
            const map = {};
            if (draft.slot_to_roster_id && Object.keys(draft.slot_to_roster_id).length) {
                Object.entries(draft.slot_to_roster_id).forEach(([slot, rid]) => {
                    if (rid != null) map[String(rid)] = Number(slot);
                });
            } else if (draft.draft_order && Object.keys(draft.draft_order).length) {
                Object.entries(draft.draft_order).forEach(([userId, slot]) => {
                    const rid = rosterByOwner[userId];
                    if (rid != null) map[String(rid)] = Number(slot);
                });
            }
            if (Object.keys(map).length > Object.keys(best).length) best = map;
        });
        return best;
    }

    // Fetch championship-week matchups so we can capture the title-winning
    // lineup. The championship round is the highest round in the bracket;
    // its week = playoff_week_start + (numRounds - 1) for one-week-per-round
    // formats (the common case in dynasty leagues).
    async function fetchChampionshipMatchup(leagueInfo, bracket, championRosterId) {
        if (!leagueInfo || !Array.isArray(bracket) || !bracket.length || championRosterId == null) return null;
        const playoffStart = leagueInfo.settings?.playoff_week_start;
        if (!Number.isInteger(playoffStart) || playoffStart < 1 || leagueInfo.settings.playoff_round_type !== 0) return null;
        const maxR = bracket.find(b => b.p === 1)?.r ?? Math.max(...bracket.map(b => b.r || 0));
        if (!Number.isInteger(maxR) || maxR < 1 || playoffStart + maxR - 1 > 18) return null;
        const championshipWeek = playoffStart + maxR - 1;
        const matchups = await fetchJson(SLEEPER + '/league/' + leagueInfo.league_id + '/matchups/' + championshipWeek);
        if (!Array.isArray(matchups)) return null;
        const row = matchups.find(m => m.roster_id === championRosterId);
        if (!row) return null;
        return {
            week: championshipWeek,
            starters: row.starters || [],
            starterPoints: row.starters_points || [],
            totalPoints: Number.isFinite(row.custom_points) ? row.custom_points : Number.isFinite(row.points) ? row.points : null,
            rosterPositions: leagueInfo.roster_positions || [],
        };
    }

    // Sleeper bracket entries: { r, m, t1, t2, w, l, t1_from, t2_from, p }
    // p === 1 → 1st-place game, p === 3 → 3rd, p === 5 → 5th, p === 7 → 7th
    function placementsFromBracket(bracket) {
        const out = {};
        if (!Array.isArray(bracket) || !bracket.length) return out;
        bracket.forEach(b => {
            if (!b || b.w == null) return;
            if (b.p === 1) { out[b.w] = 1; if (b.l != null) out[b.l] = 2; }
            else if (b.p === 3) { out[b.w] = 3; if (b.l != null) out[b.l] = 4; }
            else if (b.p === 5) { out[b.w] = 5; if (b.l != null) out[b.l] = 6; }
            else if (b.p === 7) { out[b.w] = 7; if (b.l != null) out[b.l] = 8; }
        });
        // Fallback: if no p field, infer champion from highest-round single matchup
        if (!Object.keys(out).length) {
            const maxR = Math.max(...bracket.map(b => b.r || 0));
            const finals = bracket.filter(b => b.r === maxR);
            if (finals.length === 1 && finals[0].w != null) {
                out[finals[0].w] = 1;
                if (finals[0].l != null) out[finals[0].l] = 2;
            }
        }
        return out;
    }

    // championshipPathMatchIds — the set of winners-bracket matchup numbers (m) on the
    // path to the title game (p===1), found by walking t#_from.w pointers backwards from it.
    // This is the only correct way to separate REAL playoff games from consolation /
    // placement (3rd/5th/7th) games: those descend from LOSER pointers and never feed the
    // final, so they're excluded — and it's robust to byes and two-week championship rounds.
    // NB: t1_from/t2_from.w are MATCHUP NUMBERS (m); t1/t2/w/l are ROSTER IDS. Never mix them
    // (the old per-tab tracing compared m to t1/t2 — different ID spaces — and broke).
    function championshipPathMatchIds(winners) {
        const ids = new Set();
        if (!Array.isArray(winners) || !winners.length) return ids;
        const byId = new Map(winners.map(m => [m.m, m]));
        let start = winners.find(m => m.p === 1);
        if (!start) {
            // No placement field: fall back to a lone highest-round game (a simple final).
            const maxR = Math.max(...winners.map(m => m.r || 0));
            const finals = winners.filter(m => (m.r || 0) === maxR);
            if (finals.length === 1) start = finals[0];
        }
        if (!start) return ids;
        const queue = [start];
        while (queue.length) {
            const g = queue.shift();
            if (!g || ids.has(g.m)) continue;
            ids.add(g.m);
            [g.t1_from, g.t2_from].forEach(fr => {
                if (fr && fr.w != null && byId.has(fr.w)) queue.push(byId.get(fr.w));
            });
        }
        return ids;
    }

    // playoffRecord — a roster's W-L across REAL playoff (championship-path) games only.
    // The single source of truth for playoff records across every tab/engine.
    function playoffRecord(winners, rosterId) {
        if (rosterId == null) return { w: 0, l: 0 };
        const ids = championshipPathMatchIds(winners);
        const rid = String(rosterId);
        let w = 0, l = 0;
        (winners || []).forEach(m => {
            if (!ids.has(m.m)) return;
            if (m.w != null && String(m.w) === rid) w++;
            else if (m.l != null && String(m.l) === rid) l++;
        });
        return { w, l };
    }

    // semiFinalistRosters — the (up to 4) season roster_ids that reached the semifinals:
    // the two games that FEED the p===1 final (via t#_from.w), and both participants of each.
    // Used to populate championships[].semiFinals so dynasty-score counts final-four berths.
    function semiFinalistRosters(bracket) {
        if (!Array.isArray(bracket) || !bracket.length) return [];
        const byId = new Map(bracket.map(m => [m.m, m]));
        let fin = bracket.find(m => m.p === 1);
        if (!fin) {
            const maxR = Math.max(...bracket.map(m => m.r || 0));
            const finals = bracket.filter(m => (m.r || 0) === maxR);
            if (finals.length === 1) fin = finals[0];
        }
        if (!fin) return [];
        const out = [];
        [fin.t1_from, fin.t2_from].forEach(fr => {
            if (fr && fr.w != null && byId.has(fr.w)) {
                const g = byId.get(fr.w);
                if (g.w != null) out.push(g.w);
                if (g.l != null) out.push(g.l);
            }
        });
        return out;
    }

    function rosterFinish(place, w, l, t) {
        if (place === 1) return 'Champion';
        if (place === 2) return 'Runner-Up';
        if (place === 3) return '3rd';
        if (place === 4) return '4th';
        if (place && place <= 8) return '#' + place;
        if ((w || 0) + (l || 0) + (t || 0) > 0) return w + '-' + l + (t ? '-' + t : '');
        return '—';
    }

    async function build(currentLeague) {
        const startId = currentLeague?.id || currentLeague?.league_id;
        if (!startId) return null;

        const platform = currentLeague._platform || (currentLeague._mfl ? 'mfl' : currentLeague._espn ? 'espn' : currentLeague._yahoo ? 'yahoo' : 'sleeper');
        if (platform !== 'sleeper') return null;
        const key = String(startId);
        sources.set(key,currentLeague);
        const scope = historyScope(key,currentLeague);
        const token = {};
        requests.set(key, token);
        latest = token;
        const current = () => requests.get(key) === token && historyScope(key,currentLeague) === scope;
        const previous = readCache(key);
        if (isFresh(previous)) {
            populateGlobals(previous, startId, token);
            return previous;
        }
        const chain = await walkChain(startId);
        if (!current()) return null;
        if (!chain.length || (currentLeague.season && Number(currentLeague.season) !== chain[0].season)) return previous;
        const seasons = await Promise.all(chain.map(c => fetchSeasonData(c.leagueId).then(d => ({ ...c, ...d }))));
        // A transient gap cannot erase a verified historical title or turn a
        // failed refresh into a successful zero-season result.
        if (!current()) return null;
        if (seasons.some(s => !Array.isArray(s.rosters) || !s.rosters.length ||
            !Array.isArray(s.users) || !Array.isArray(s.bracket) || !Array.isArray(s.drafts))) return previous;

        // Second pass: for each season with a champion, fetch their championship-week lineup
        await Promise.all(seasons.map(async s => {
            if (!Array.isArray(s.bracket) || !s.bracket.length) return;
            const champEntry = s.bracket.find(b => b.p === 1) || (() => {
                const maxR = Math.max(...s.bracket.map(b => b.r || 0));
                const finals = s.bracket.filter(b => b.r === maxR);
                return finals.length === 1 ? finals[0] : null;
            })();
            if (!champEntry || champEntry.w == null) return;
            const matchup = await fetchChampionshipMatchup(s.info, s.bracket, champEntry.w);
            if (matchup) s.championshipMatchup = { ...matchup, championRosterId: champEntry.w };
        }));

        // Map current rosters: owner_id (user_id) → roster_id
        const currentRosterByOwner = {};
        (currentLeague?.rosters || []).forEach(r => {
            if (r.owner_id) currentRosterByOwner[r.owner_id] = r.roster_id;
        });

        const ownerHistory = {};
        const championships = {};


        seasons.forEach(s => {
            const season = s.season;
            const userById = {};
            (s.users || []).forEach(u => { userById[u.user_id] = u; });
            const rosterByRid = {};
            (s.rosters || []).forEach(r => { rosterByRid[r.roster_id] = r; });

            const placements = placementsFromBracket(s.bracket);
            const draftSlots = draftSlotsFromSeason(s);
            // Every team that appears in the winners (championship) bracket made the playoffs —
            // including first-round losers who never reach a placement game.
            const bracketTeams = new Set();
            (s.bracket || []).forEach(g => { if (g && g.w != null) bracketTeams.add(g.w); if (g && g.l != null) bracketTeams.add(g.l); });

            // Championship record — capture both the current-roster mapping (for
            // achievements / "Dirty Mike has 2 titles") and the historical owner
            // name (for the championship timeline, especially when an owner has
            // left the league).
            const champRid = Object.keys(placements).find(rid => placements[rid] === 1);
            const runRid   = Object.keys(placements).find(rid => placements[rid] === 2);
            if (season) {
                const champRoster = champRid ? rosterByRid[champRid] : null;
                const runRoster   = runRid   ? rosterByRid[runRid]   : null;
                const champUser = champRoster?.owner_id ? userById[champRoster.owner_id] : null;
                const runUser   = runRoster?.owner_id   ? userById[runRoster.owner_id]   : null;
                const champCur = champRoster?.owner_id ? currentRosterByOwner[champRoster.owner_id] : null;
                const runCur   = runRoster?.owner_id   ? currentRosterByOwner[runRoster.owner_id]   : null;
                if (champRid != null || runRid != null) {
                    championships[season] = {
                        champion: champCur ?? null,
                        runnerUp: runCur ?? null,
                        // Final-four as CURRENT roster_ids (same space as champion/runnerUp), so
                        // league-detail dynasty-score reads c.semiFinals consistently (was undefined).
                        semiFinals: semiFinalistRosters(s.bracket)
                            .map(rid => { const ro = rosterByRid[rid]; return ro && ro.owner_id ? currentRosterByOwner[ro.owner_id] : null; })
                            .filter(x => x != null),
                        championName: champUser?.metadata?.team_name || champUser?.display_name || (champRid ? 'Team ' + champRid : null),
                        championAvatar: champUser?.avatar || null,
                        championOwnerId: champRoster?.owner_id || null,
                        championStillActive: champCur != null,
                        runnerUpName: runUser?.metadata?.team_name || runUser?.display_name || (runRid ? 'Team ' + runRid : null),
                        runnerUpAvatar: runUser?.avatar || null,
                        runnerUpOwnerId: runRoster?.owner_id || null,
                        runnerUpStillActive: runCur != null,
                    };
                }
            }

            // Per-roster aggregation
            (s.rosters || []).forEach(r => {
                const userId = r.owner_id;
                if (!userId) return;
                const user = userById[userId];
                if (!ownerHistory[userId]) {
                    ownerHistory[userId] = {
                        ownerId: userId,
                        ownerName: user?.metadata?.team_name || user?.display_name || ('Team ' + userId),
                        avatar: user?.avatar,
                        currentRosterId: currentRosterByOwner[userId] != null ? currentRosterByOwner[userId] : null,
                        rosterId: currentRosterByOwner[userId] != null ? currentRosterByOwner[userId] : null,
                        championships: 0,
                        runnerUps: 0,
                        playoffAppearances: 0,
                        wins: 0,
                        losses: 0,
                        ties: 0,
                        pointsFor: 0,
                        pointsAgainst: 0,
                        tenure: 0,
                        seasonHistory: [],
                        champSeasons: [],
                        runnerUpSeasons: [],
                        rivalries: [],
                        numberOnePicks: [],
                        draftHits: 0,
                        draftTotal: 0,
                        draftHitRate: 0,
                        totalTrades: 0,
                        tradesWon: 0,
                        totalDHQ: 0,
                        playoffRecord: '',
                    };
                }
                const oh = ownerHistory[userId];
                const w = r.settings?.wins || 0;
                const l = r.settings?.losses || 0;
                const t = r.settings?.ties || 0;
                const fpts = (r.settings?.fpts || 0) + ((r.settings?.fpts_decimal || 0) / 100);
                const fptsAg = (r.settings?.fpts_against || 0) + ((r.settings?.fpts_against_decimal || 0) / 100);

                oh.wins += w;
                oh.losses += l;
                oh.ties += t;
                oh.pointsFor += fpts;
                oh.pointsAgainst += fptsAg;
                oh.tenure += 1;

                const place = placements[r.roster_id] || null;
                if (place === 1) { oh.championships++; oh.champSeasons.push(String(season)); }
                else if (place === 2) { oh.runnerUps++; oh.runnerUpSeasons.push(String(season)); }
                if (bracketTeams.has(r.roster_id)) oh.playoffAppearances++;

                const finish = rosterFinish(place, w, l, t);
                const draftSlot = draftSlots[String(r.roster_id)] || null;
                oh.seasonHistory.push({ season: String(season), wins: w, losses: l, ties: t, fpts, fptsAg, place, madePlayoffs: bracketTeams.has(r.roster_id), finish, rosterId: r.roster_id, draftSlot });

            });
        });

        // Sort each season history ascending + compute derived per-owner fields
        Object.values(ownerHistory).forEach(oh => {
            oh.seasonHistory.sort((a, b) => Number(a.season) - Number(b.season));
            const summary = recordSummary(oh);
            oh.record = summary.record;
            oh.winPct = summary.rate;
            oh.avgPointsFor = oh.tenure ? (oh.pointsFor / oh.tenure) : 0;
            // Best & worst single-season finishes
            if (oh.seasonHistory.length) {
                oh.bestSeason = oh.seasonHistory.reduce((b, s) => ((s.wins || 0) > (b?.wins || -1) ? s : b), null);
                oh.worstSeason = oh.seasonHistory.reduce((w, s) => ((s.losses || 0) > (w?.losses || -1) ? s : w), null);
                // Highest single-season PF
                oh.highestPfSeason = oh.seasonHistory.reduce((h, s) => ((s.fpts || 0) > (h?.fpts || -1) ? s : h), null);
            }
        });

        // ── All-Time Team + Hall of Fame ──
        // Aggregate every starter from every championship-winning lineup.
        // allTimeTeam: { pid: { pid, appearances, championships: [{ season, ownerName, points }], totalPoints, bestSeason } }
        // hallOfFame:  pids appearing in 2+ championship lineups
        const allTimeTeam = {};
        seasons.forEach(s => {
            const m = s.championshipMatchup;
            if (!m) return;
            // Determine the owner name for the champion roster (this season's roster)
            const champRoster = (s.rosters || []).find(r => r.roster_id === m.championRosterId);
            const champUserId = champRoster?.owner_id;
            const champUser = (s.users || []).find(u => u.user_id === champUserId);
            const ownerName = champUser?.metadata?.team_name || champUser?.display_name || ('Team ' + m.championRosterId);
            const starters = m.starters || [];
            const starterPoints = m.starterPoints || [];
            const positions = m.rosterPositions || [];
            starters.forEach((pid, idx) => {
                if (!pid || pid === '0') return; // empty slot
                const slot = positions[idx] || null;
                const pts = starterPoints[idx];
                if (!Number.isFinite(pts)) return;
                if (!allTimeTeam[pid]) {
                    allTimeTeam[pid] = {
                        pid,
                        appearances: 0,
                        championships: [],
                        totalPoints: 0,
                        slots: {}, // slot -> count
                    };
                }
                const entry = allTimeTeam[pid];
                entry.appearances += 1;
                entry.championships.push({ season: s.season, ownerName, ownerId: champUserId, points: pts, slot });
                entry.totalPoints += pts;
                if (slot) entry.slots[slot] = (entry.slots[slot] || 0) + 1;
            });
        });
        // Sort championships within each player by season desc
        Object.values(allTimeTeam).forEach(p => p.championships.sort((a, b) => (b.season || 0) - (a.season || 0)));
        const hallOfFame = Object.values(allTimeTeam).filter(p => p.appearances >= 2)
            .sort((a, b) => b.appearances - a.appearances || b.totalPoints - a.totalPoints);

        if (!current()) return null;
        const cache = {
            recordVersion: 3, scope, fetchedAt: Date.now(), leagueId: startId,
            ownerHistory, championships, seasonsLoaded: chain.length,
            allTimeTeam, hallOfFame,
        };
        try { localStorage.setItem(CACHE_KEY(startId), JSON.stringify(cache)); } catch { /* swallow quota */ }

        populateGlobals(cache, startId, token);
        return cache;
    }

    function ownerHistoryByRoster(cache) {
        // Trophy Room reads via global function. Active owners are keyed by
        // their current rosterId (so champion lookups via roster_id work).
        // Former owners (no longer in the league) are keyed by a synthetic
        // 'former:<ownerId>' so they still appear in iterations like the
        // All-Time Standings without colliding with current rosters.
        const byKey = {};
        Object.values(cache?.ownerHistory || {}).forEach(oh => {
            if (oh.currentRosterId != null) {
                byKey[oh.currentRosterId] = { ...oh, isFormer: false };
            } else {
                byKey['former:' + oh.ownerId] = {
                    ...oh,
                    isFormer: true,
                    rosterId: 'former:' + oh.ownerId, // stable React key
                };
            }
        });
        return byKey;
    }

    function readCache(leagueId) {
        if (!leagueId) return null;
        const key = String(leagueId);
        const scope = historyScope(key);
        if (memoryCache[key]?.scope === scope) return memoryCache[key];
        try {
            const raw = localStorage.getItem(CACHE_KEY(key));
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed?.recordVersion !== 3 || parsed.scope !== scope ||
                    String(parsed.leagueId) !== key || !parsed.ownerHistory ||
                    Array.isArray(parsed.ownerHistory) || !Number.isFinite(parsed.fetchedAt) || parsed.fetchedAt > Date.now()) return null;
                memoryCache[key] = parsed;
                return parsed;
            }
            // Only an unscoped, offline history lookup may use older rows.
            // Once a live roster is known, rebuild with that owner map.
            if (sourceFor(key) || account() || state()?.myUserId) return null;
            const prior = JSON.parse(localStorage.getItem('wr_history_' + key) || 'null');
            if (!prior?.ownerHistory || Array.isArray(prior.ownerHistory) ||
                (prior.leagueId != null && String(prior.leagueId) !== key) ||
                (prior.recordVersion != null && prior.recordVersion !== 2)) return null;
            prior.allTimeTeam = {};
            prior.hallOfFame = [];
            for (const owner of Object.values(prior.ownerHistory)) {
                const summary = recordSummary(owner);
                owner.record = summary.record;
                owner.winPct = summary.rate;
            }
            return prior;
        } catch { return null; }
    }

    function isFresh(cache) {
        const age = Date.now() - cache?.fetchedAt;
        return cache?.recordVersion === 3 && age >= 0 && age < CACHE_TTL;
    }

    function populateGlobals(cache, leagueId, token) {
        if (!cache || !leagueId) return;
        const key = String(leagueId);
        memoryCache[key] = cache;
        const active = state()?.currentLeagueId || window.App?.LI?.sourceLeagueId;
        if (latest !== token || (active && String(active) !== key) || cache.scope !== historyScope(key)) return;
        activeLeagueId = key;
        window.buildOwnerHistory = function (requestedLeagueId) {
            const lookupId = requestedLeagueId != null ? String(requestedLeagueId) : activeLeagueId;
            return ownerHistoryByRoster(readCache(lookupId));
        };

        // App.LI.championships is the active league snapshot. Do not merge
        // across leagues; identical season keys otherwise leak old champions.
        window.App = window.App || {};
        window.App.LI = window.App.LI || {};
        window.App.LI.championshipHistoryScope = cache.scope;
        window.App.LI.championshipLeagueId = key;
        window.App.LI.championships = Object.assign({}, cache.championships || {});

        // Notify listeners (React widgets re-render via useState handler)
        try { window.dispatchEvent(new CustomEvent('wr_history_loaded', { detail: { leagueId, seasons: cache.seasonsLoaded } })); } catch {}
    }

    function loadIfMissing(currentLeague) {
        return build(currentLeague);
    }

    function getCached(leagueId) {
        return readCache(leagueId);
    }

    // "The Winner's Perch" — for redraft-style leagues that re-draft every
    // season, correlates draft slot with how that season actually ended:
    // for each slot 1..N, how many times has the team drafting there
    // finished top-3, and how many of those finishes were the title (in
    // parens on the UI side). Derived from seasonHistory.draftSlot, so it
    // reflects the draft this app actually saw — never the current season's
    // order applied retroactively. Returns [] when history/draft data is
    // missing (old seasons a platform never exposed a draft for, etc.).
    function getDraftSlotPerch(leagueId, options) {
        const opts = options || {};
        const cache = readCache(leagueId);
        const manual = getManualSeasons(leagueId);
        if (!cache && !manual.length) return [];
        const bySlot = {};
        let maxSlot = 0;
        let seasonsWithSlot = 0;
        const bump = (slot, place, isManual) => {
            if (!slot) return;
            seasonsWithSlot++;
            maxSlot = Math.max(maxSlot, slot);
            if (!bySlot[slot]) bySlot[slot] = { slot, top3: 0, titles: 0, seasons: 0, manual: 0 };
            bySlot[slot].seasons++;
            if (isManual) bySlot[slot].manual++;
            if (place && place <= 3) {
                bySlot[slot].top3++;
                if (place === 1) bySlot[slot].titles++;
            }
        };
        Object.values((cache && cache.ownerHistory) || {}).forEach(oh => {
            (oh.seasonHistory || []).forEach(sh => bump(sh.draftSlot, sh.place, false));
        });
        // Seasons the owner typed in by hand (pre-Sleeper years the chain walk
        // can't see) count exactly like a derived one — a top-3 finish off a
        // 2014 paper draft board is the same evidence as a 2023 Sleeper one.
        manual.forEach(row => {
            (row.finishes || []).forEach(f => bump(Number(f.draftSlot) || 0, Number(f.place) || 0, true));
        });
        if (!maxSlot || seasonsWithSlot < 2) return [];
        // A league that shrank across eras used to render its widest era's slot
        // count forever — Slot 1–14 on a league that has been 12 teams for
        // years, two of them rows nobody can draft from again. Cap on the
        // caller's current size; the caller can diff against the uncapped call
        // to disclose what fell off rather than silently dropping it.
        const cap = Number(opts.maxSlots) || 0;
        const limit = cap || maxSlot;
        const out = [];
        for (let i = 1; i <= limit; i++) out.push(bySlot[i] || { slot: i, top3: 0, titles: 0, seasons: 0, manual: 0 });
        return out;
    }

    // ── Manually entered seasons ──────────────────────────────────────────
    // Sleeper's previous_league_id chain stops at the year a league moved onto
    // the platform; leagues older than that have real history the API can never
    // return. These rows are owner-authored, so they live under their own key
    // and survive clear() — a cache rebuild must never eat hand-typed data.
    // Shape: [{ id, season, note, finishes: [{ place, owner, draftSlot }] }]
    const MANUAL_KEY = (lid) => 'wr_history_manual_' + lid;

    function getManualSeasons(leagueId) {
        if (!leagueId) return [];
        try {
            const raw = JSON.parse(localStorage.getItem(MANUAL_KEY(leagueId)) || '[]');
            if (!Array.isArray(raw)) return [];
            return raw
                .map(r => ({
                    id: String(r.id || r.season || Math.random().toString(36).slice(2)),
                    season: Number(r.season) || null,
                    note: typeof r.note === 'string' ? r.note : '',
                    finishes: (Array.isArray(r.finishes) ? r.finishes : [])
                        .map(f => ({
                            place: Number(f.place) || 0,
                            owner: typeof f.owner === 'string' ? f.owner : '',
                            draftSlot: Number(f.draftSlot) || null,
                        }))
                        .filter(f => f.place >= 1 && f.place <= 3),
                }))
                .filter(r => r.season)
                .sort((a, b) => b.season - a.season);
        } catch (e) {
            return [];
        }
    }

    function setManualSeasons(leagueId, rows) {
        if (!leagueId) return [];
        const clean = (Array.isArray(rows) ? rows : []).filter(r => Number(r && r.season));
        try { localStorage.setItem(MANUAL_KEY(leagueId), JSON.stringify(clean)); } catch (e) { /* quota */ }
        try { window.dispatchEvent(new CustomEvent('wr_history_manual_changed', { detail: { leagueId } })); } catch (e) { /* no-op */ }
        return getManualSeasons(leagueId);
    }

    function upsertManualSeason(leagueId, row) {
        const rows = getManualSeasons(leagueId);
        const id = String(row.id || row.season);
        const next = rows.filter(r => r.id !== id);
        next.push(Object.assign({}, row, { id }));
        return setManualSeasons(leagueId, next);
    }

    function removeManualSeason(leagueId, id) {
        return setManualSeasons(leagueId, getManualSeasons(leagueId).filter(r => r.id !== String(id)));
    }

    // A hand-typed name is matched to a current owner case-insensitively, on
    // either the team name or the display name — so "paper champs" links to the
    // profile and counts toward that owner's title total. No match is fine: the
    // timeline falls back to the typed name the same way it does for an owner
    // who has since left the league.
    function ownerKeyByName(byKey, name) {
        const q = String(name || '').trim().toLowerCase();
        if (!q) return null;
        const hit = Object.keys(byKey).find(k => String(byKey[k]?.ownerName || '').trim().toLowerCase() === q);
        if (hit == null) return null;
        // Object keys are strings; the derived championships store roster ids as
        // numbers, and Trophy Room compares champion ids with != null / ===.
        return /^\d+$/.test(hit) ? Number(hit) : hit;
    }

    // Championship timeline = the seasons Sleeper can see, plus the ones the
    // owner typed in. A manual row for a season the chain already covers is
    // ignored rather than merged: the derived record is the one with brackets
    // behind it, and double-counting a title is worse than dropping a duplicate.
    function championshipsWithManual(leagueId) {
        const cache = readCache(leagueId);
        const out = Object.assign({}, (cache && cache.championships) || {});
        const byKey = ownerHistoryByRoster(cache);
        getManualSeasons(leagueId).forEach(row => {
            const season = String(row.season);
            if (out[season]) return;
            const champ = (row.finishes || []).find(f => f.place === 1);
            const runner = (row.finishes || []).find(f => f.place === 2);
            if (!champ && !runner) return;
            const champKey = champ ? ownerKeyByName(byKey, champ.owner) : null;
            const runnerKey = runner ? ownerKeyByName(byKey, runner.owner) : null;
            out[season] = {
                champion: champKey,
                runnerUp: runnerKey,
                semiFinals: [],
                championName: (champ && champ.owner) || null,
                championAvatar: null,
                championOwnerId: null,
                championStillActive: champKey != null,
                runnerUpName: (runner && runner.owner) || null,
                runnerUpAvatar: null,
                runnerUpOwnerId: null,
                runnerUpStillActive: runnerKey != null,
                manual: true,
            };
        });
        return out;
    }

    // Same merge applied to the per-owner totals the All-Time Leaders and
    // All-Time Standings read, so a pre-Sleeper title shows up in "Most Titles"
    // and not only on the timeline.
    function ownerHistoryWithManual(leagueId) {
        const cache = readCache(leagueId);
        const byKey = ownerHistoryByRoster(cache);
        const derivedSeasons = new Set(Object.keys((cache && cache.championships) || {}));
        getManualSeasons(leagueId).forEach(row => {
            const season = String(row.season);
            if (derivedSeasons.has(season)) return;
            (row.finishes || []).forEach(f => {
                if (f.place !== 1 && f.place !== 2) return;
                const key = ownerKeyByName(byKey, f.owner);
                if (key == null) return;
                const oh = byKey[key];
                if (f.place === 1) {
                    if ((oh.champSeasons || []).includes(season)) return;
                    oh.championships = (oh.championships || 0) + 1;
                    oh.champSeasons = (oh.champSeasons || []).concat(season);
                } else {
                    if ((oh.runnerUpSeasons || []).includes(season)) return;
                    oh.runnerUps = (oh.runnerUps || 0) + 1;
                    oh.runnerUpSeasons = (oh.runnerUpSeasons || []).concat(season);
                }
            });
        });
        return byKey;
    }

    window.WrHistory = {
        recordSummary,
        historyScope,
        load: build,
        loadIfMissing,
        getCached,
        playoffRecord,
        championshipPathMatchIds,
        getOwnerHistory: function (leagueId) {
            return ownerHistoryWithManual(leagueId);
        },
        getChampionships: championshipsWithManual,
        getAllTimeTeam: function (leagueId) {
            const c = getCached(leagueId);
            return c?.allTimeTeam || {};
        },
        getHallOfFame: function (leagueId) {
            const c = getCached(leagueId);
            return c?.hallOfFame || [];
        },
        getDraftSlotPerch,
        getManualSeasons,
        setManualSeasons,
        upsertManualSeason,
        removeManualSeason,
        clear: function (leagueId) {
            const key = String(leagueId);
            delete memoryCache[key];
            requests.delete(key);
            sources.delete(key);
            if (String(window.App?.LI?.championshipLeagueId) === key) {
                delete window.App.LI.championshipLeagueId;
                delete window.App.LI.championshipHistoryScope;
                window.App.LI.championships = {};
            }
            try {
                localStorage.removeItem(CACHE_KEY(key));
                localStorage.removeItem('wr_history_' + key);
                const legacy = JSON.parse(localStorage.getItem('dhq_hist_' + key) || 'null');
                if (Array.isArray(legacy)) localStorage.removeItem('dhq_hist_' + key);
            } catch {}
        },
    };
})();
