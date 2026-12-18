// ══════════════════════════════════════════════════════════════════
// js/shared/matchup.js — window.App.Matchup
// Weekly head-to-head: resolve the user's opponent for a given week, and
// forecast the game (projected scores + win probability) from each team's
// projected lineup distribution (mean from medians, variance from the
// floor↔ceiling bands). Reuses App.WeeklyProj projections.
//   resolveOpponentRosterId({league, myRosterId, week}) → Promise<id|null>
//   dist(starterPids, projections)  → { mean, sd, n }
//   forecast(myDist, oppDist)       → { winPct, projMe, projOpp, margin }
//     (winPct/margin are null when either side has incomplete projections)
// ══════════════════════════════════════════════════════════════════
(function (root) {
    'use strict';
    const App = root.App = root.App || {};

    // Standard-normal CDF (Abramowitz & Stegun 26.2.17). P(Z ≤ z).
    function normCdf(z) {
        const t = 1 / (1 + 0.2316419 * Math.abs(z));
        const d = 0.3989422804014327 * Math.exp(-z * z / 2);
        const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
        return z > 0 ? 1 - p : p;
    }

    // Team scoring distribution from a set of starters' projections. Mean = sum
    // of medians; per-player sd ≈ half the floor↔ceiling band; team variance =
    // sum of player variances (treated independent).
    function dist(starterPids, projections, key, expected = starterPids?.length) {
        const obj = key || 'median';
        let mean = 0, varSum = 0, n = 0;
        const seen = new Set();
        (starterPids || []).forEach(pid => {
            if (!pid || String(pid) === '0' || seen.has(String(pid))) return;
            seen.add(String(pid));
            const p = projections && projections[pid];
            if (!p || !p.points || p.available === false || p.scoringSupport?.supported === false) return;
            const pts = p.points;
            const med = pts[obj] ?? pts.median;
            if (!Number.isFinite(med)) return;
            const f = pts.floor != null ? pts.floor : med;
            const c = pts.ceiling != null ? pts.ceiling : med;
            if (!Number.isFinite(f) || !Number.isFinite(c)) return;
            const sd = Math.max(0.5, (c - f) / 2);
            mean += med; varSum += sd * sd; n++;
        });
        // n = contributing players — 0 means "no data", not "projects 0".
        return { mean: Math.round(mean * 10) / 10, sd: Math.sqrt(varSum), n, complete: n > 0 && n === expected && n === starterPids.length };
    }

    // P(my team outscores opponent), plus projected (expected) scores + margin.
    // No forecast when either side has incomplete coverage: an
    // empty/unprojectable lineup is "no data", not a 0-point projection, so a
    // confident 1%/99% would be wrong on both ends.
    function forecast(myDist, oppDist) {
        if (!myDist.n || !oppDist.n || myDist.complete === false || oppDist.complete === false) {
            return { winPct: null, projMe: myDist.n && myDist.complete !== false ? myDist.mean : null, projOpp: oppDist.n && oppDist.complete !== false ? oppDist.mean : null, margin: null };
        }
        const denom = Math.sqrt(myDist.sd * myDist.sd + oppDist.sd * oppDist.sd) || 1;
        const z = (myDist.mean - oppDist.mean) / denom;
        return {
            winPct: Math.max(1, Math.min(99, Math.round(normCdf(z) * 100))),
            projMe: myDist.mean,
            projOpp: oppDist.mean,
            margin: Math.round((myDist.mean - oppDist.mean) * 10) / 10,
        };
    }

    function _mflProxyGet(url) {
        const cfg = (App && App.CONFIG) || (root.OD && root.OD.CONFIG) || {};
        const proxy = (cfg.endpoints && cfg.endpoints.mflProxy) || '/api/mfl-proxy';
        const anon = cfg.supabaseAnon || (root.OD && root.OD.SUPABASE_ANON) || (App && App.SUPABASE_ANON);
        const token = (root.OD && root.OD.getSessionToken && root.OD.getSessionToken()) || null;
        const headers = { 'Content-Type': 'application/json' };
        if (anon) { headers['Authorization'] = 'Bearer ' + (token || anon); headers['apikey'] = anon; }
        return fetch(proxy, { method: 'POST', headers, body: JSON.stringify({ url }) }).then(r => { if (!r.ok) throw new Error('mfl proxy ' + r.status); return r.json(); });
    }

    function _platform(league) {
        if (!league) return 'unknown';
        if (league._mfl || String(league.id || '').startsWith('mfl_') || league._mflLeagueId) return 'mfl';
        if (league._espn) return 'espn';
        if (league._yahoo) return 'yahoo';
        return 'sleeper';
    }

    // Resolve the opponent roster_id for (league, myRosterId, week). Returns null
    // when no matchup is scheduled / data unavailable. Sleeper + MFL supported;
    // a generic window.S.matchups fallback covers anything that pre-populates it.
    async function resolveOpponentRosterId(opts) {
        const league = opts.league || {};
        const myRosterId = String(opts.myRosterId != null ? opts.myRosterId : '');
        const week = Number(opts.week) || 1;
        if (!myRosterId) return null;
        const plat = _platform(league);
        try {
            if (plat === 'sleeper') {
                const rows = await App.LeagueLiveScores.loadWeek(league, week);
                return App.LeagueLiveScores.pairFor(rows, myRosterId)?.opponent.roster_id ?? null;
            }
            if (plat === 'mfl') {
                const lid = league._mflLeagueId || String(league.id || '').replace(/^mfl_/, '').replace(/_\d+$/, '');
                const yr = league.season || (root.S && root.S.mflYear) || new Date().getFullYear();
                const key = (root.S && root.S._mflApiKey) || '';
                const url = 'https://api.myfantasyleague.com/' + yr + '/export?TYPE=schedule&L=' + lid + '&W=' + week + '&JSON=1' + (key ? '&APIKEY=' + encodeURIComponent(key) : '');
                const d = await _mflProxyGet(url);
                let ws = d && d.schedule && d.schedule.weeklySchedule;
                if (Array.isArray(ws)) ws = ws.find(w => Number(w.week) === week);
                const matchups = ws && ws.matchup ? (Array.isArray(ws.matchup) ? ws.matchup : [ws.matchup]) : [];
                for (const m of matchups) {
                    const fr = m && m.franchise ? (Array.isArray(m.franchise) ? m.franchise : [m.franchise]) : [];
                    const ids = fr.map(f => String(f.id));
                    if (ids.length === 2 && ids.includes(myRosterId)) { const o = ids.find(id => id !== myRosterId); return o || null; }
                }
                return null;
            }
            // Generic: a pre-loaded matchups map { week: [{roster_id, matchup_id}] }.
            const rows = league.matchups?.[week] || (String(root.S?.currentLeagueId) === String(league.league_id || league.id) ? root.S?.matchups?.[week] : null);
            return App.LeagueLiveScores.pairFor(rows, myRosterId)?.opponent.roster_id ?? null;
        } catch (e) { if (root.wrLog) root.wrLog('matchup.resolveOpponent', e); }
        return null;
    }

    // Resolve opponents for a SET of weeks in one go — powers the season
    // schedule rail. Returns { [week]: { oppRosterId, myPts, oppPts } } (pts are
    // null when a score is missing). Sleeper shares the scoreboard’s week
    // fetch per week; MFL pulls the whole weeklySchedule in a single export.
    async function resolveSeasonOpponents(opts) {
        const league = opts.league || {};
        const myRosterId = String(opts.myRosterId != null ? opts.myRosterId : '');
        const weeks = (opts.weeks || []).map(Number).filter(w => w > 0);
        const out = {};
        if (!myRosterId || !weeks.length) return out;
        const plat = _platform(league);
        try {
            if (plat === 'sleeper') {
                const scores = App.LeagueLiveScores;
                await Promise.all(weeks.map(async wk => {
                    const rows = await scores.loadWeek(league, wk);
                    const pair = scores.pairFor(rows, myRosterId);
                    if (pair) out[wk] = { oppRosterId: pair.opponent.roster_id, myPts: scores.rosterPoints(pair.mine), oppPts: scores.rosterPoints(pair.opponent) };
                    else if (rows?.some(row => String(row.roster_id) === myRosterId && row.matchup_id === null)) out[wk] = { bye: true };
                }));
                return out;
            }
            if (plat === 'mfl') {
                const lid = league._mflLeagueId || String(league.id || '').replace(/^mfl_/, '').replace(/_\d+$/, '');
                const yr = league.season || (root.S && root.S.mflYear) || new Date().getFullYear();
                const key = (root.S && root.S._mflApiKey) || '';
                const url = 'https://api.myfantasyleague.com/' + yr + '/export?TYPE=schedule&L=' + lid + '&JSON=1' + (key ? '&APIKEY=' + encodeURIComponent(key) : '');
                const d = await _mflProxyGet(url);
                let wsArr = d && d.schedule && d.schedule.weeklySchedule;
                if (!Array.isArray(wsArr)) wsArr = wsArr ? [wsArr] : [];
                const want = new Set(weeks);
                wsArr.forEach(ws => {
                    const wk = Number(ws.week);
                    if (!want.has(wk)) return;
                    const matchups = ws.matchup ? (Array.isArray(ws.matchup) ? ws.matchup : [ws.matchup]) : [];
                    for (const m of matchups) {
                        const fr = m && m.franchise ? (Array.isArray(m.franchise) ? m.franchise : [m.franchise]) : [];
                        const ids = fr.map(f => String(f.id));
                        if (ids.length === 2 && ids.includes(myRosterId)) {
                            const o = ids.find(id => id !== myRosterId);
                            if (o) {
                                const me = fr.find(f => String(f.id) === myRosterId), him = fr.find(f => String(f.id) === o);
                                const points = raw => typeof raw === 'number' && Number.isFinite(raw) ? raw
                                    : typeof raw === 'string' && raw.trim() && Number.isFinite(Number(raw)) ? Number(raw) : null;
                                out[wk] = { oppRosterId: o, myPts: points(me.score), oppPts: points(him.score) };
                            }
                            break;
                        }
                    }
                });
                return out;
            }
            // Generic fallback: resolve week-by-week.
            await Promise.all(weeks.map(async wk => {
                const id = await resolveOpponentRosterId({ league, myRosterId, week: wk });
                if (id != null) out[wk] = { oppRosterId: id, myPts: null, oppPts: null };
            }));
        } catch (e) { if (root.wrLog) root.wrLog('matchup.resolveSeason', e); }
        return out;
    }

    App.Matchup = App.Matchup || { normCdf, dist, forecast, resolveOpponentRosterId, resolveSeasonOpponents, _platform };
})(typeof window !== 'undefined' ? window : globalThis);
