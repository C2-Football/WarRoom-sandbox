// ── Start/Sit Engine ─────────────────────────────────────────────
// Weekly projection + matchup-aware lineup solver for redraft (and any
// in-season format). Shared by War Room and ReconAI; also runnable in
// Node for unit tests + the refresh-projections edge function.
//
// LOAD-BEARING DESIGN: this engine projects STAT LINES, never points.
// Points are produced downstream by calcFantasyPts(statLine, scoring),
// which honors each league's exact scoring (PPR / TE-premium / SF / IDP /
// yardage bonuses) for free. The AI never invents numbers — it narrates
// this deterministic output only.
//
// Canonical source: C2-Football/dhq-shared. WarRoom sync copies this file
// to js/shared/startsit-engine.js before building production entrypoints.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};

    // Production stat categories that scale with matchup/usage. Negative
    // events (INTs, fumbles) and binary kicker/DEF events are NOT scaled by
    // DvP/Vegas — only volume/efficiency is.
    const PASS_FIELDS = ['pass_yd', 'pass_td', 'pass_2pt', 'pass_cmp', 'pass_att', 'pass_fd'];
    const RUSH_FIELDS = ['rush_yd', 'rush_td', 'rush_2pt', 'rush_att', 'rush_fd'];
    const RECV_FIELDS = ['rec', 'rec_yd', 'rec_td', 'rec_2pt', 'rec_tgt', 'rec_fd'];
    const PRODUCTION_FIELDS = new Set([].concat(PASS_FIELDS, RUSH_FIELDS, RECV_FIELDS));

    // Shared rule table for historical, projected and hypothetical lineups.
    const FLEX_ALLOWED = {
        WRRB_FLEX: ['WR', 'RB'], REC_FLEX: ['WR', 'TE'], FLEX: ['RB', 'WR', 'TE'], WRTQ: ['QB', 'RB', 'WR', 'TE'],
        SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'], IDP_FLEX: ['DL', 'LB', 'DB'],
        WILDCARD: ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB'],
    };
    const BASE_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB']);
    const BENCH_SLOTS = new Set(['BN', 'BE', 'BENCH', 'IR', 'TAXI', 'RES', 'RESERVE']);
    const IDP_GROUPS = { DE:'DL', DT:'DL', NT:'DL', IDL:'DL', EDGE:'DL', CB:'DB', S:'DB', SS:'DB', FS:'DB', OLB:'LB', ILB:'LB', MLB:'LB' };
    const SLOT_ALIASES = { 'D/ST':'DEF','D-ST':'DEF', DST:'DEF', PK:'K', SUPERFLEX:'SUPER_FLEX', SFLEX:'SUPER_FLEX', QB_FLEX:'SUPER_FLEX',
        'Q/W/R/T':'SUPER_FLEX', OP:'SUPER_FLEX', WRRBTE_FLEX:'FLEX', 'WR/RB/TE':'FLEX', 'W/R/T':'FLEX', 'WR/TE':'REC_FLEX',
        'W/T':'REC_FLEX', 'WR/RB':'WRRB_FLEX', 'W/R':'WRRB_FLEX', IDP:'IDP_FLEX' };

    // Default week-to-week relative variance by position (used to build the
    // floor↔ceiling band when we have no measured per-player variance yet).
    const DEFAULT_VARIANCE = { QB: 0.26, RB: 0.38, WR: 0.42, TE: 0.46, K: 0.45, DEF: 0.55, DL: 0.5, LB: 0.45, DB: 0.5 };
    const LEAGUE_AVG_IMPLIED = 22.5; // ~NFL average implied team total

    function normSlot(slot) {
        const raw = String(slot || '').trim().toUpperCase();
        return SLOT_ALIASES[raw] || raw;
    }
    function slotEligibility(raw) {
        const slot = normSlot(raw);
        return FLEX_ALLOWED[slot] || (BASE_POSITIONS.has(slot) || IDP_GROUPS[slot] ? [slot] : null);
    }
    function eligiblePlayer(player, allowed) {
        if (!allowed) return false;
        return [player?.position || player?.pos, ...(player?.fantasy_positions || [])].some(value => {
            const pos = normSlot(value);
            return allowed.includes(pos) || !!IDP_GROUPS[pos] && allowed.includes(IDP_GROUPS[pos]);
        });
    }

    function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

    // ── Baseline ─────────────────────────────────────────────────────
    // Per-game stat line from a cumulative season stat object.
    function perGameLine(seasonStats, gamesPlayed) {
        const gp = Number(gamesPlayed != null ? gamesPlayed : (seasonStats && seasonStats.gp)) || 0;
        if (!seasonStats || gp <= 0) return null;
        const out = {};
        for (const [k, v] of Object.entries(seasonStats)) {
            if (typeof v === 'number') out[k] = v / gp;
        }
        return out;
    }

    // Weighted blend of stat lines: [{ line, weight }]. Missing lines are
    // skipped and remaining weights renormalized.
    function blendLines(parts) {
        const live = (parts || []).filter(p => p && p.line && p.weight > 0);
        const wsum = live.reduce((s, p) => s + p.weight, 0);
        if (!wsum) return null;
        const out = {};
        for (const p of live) {
            const w = p.weight / wsum;
            for (const [k, v] of Object.entries(p.line)) {
                if (typeof v === 'number') out[k] = (out[k] || 0) + v * w;
            }
        }
        return out;
    }

    // ── Adjustments ──────────────────────────────────────────────────
    // Scale production categories by a single DvP multiplier (opponent
    // defense vs this position relative to league average; 1.0 = neutral).
    function applyMatchup(line, dvpMult) {
        const m = clamp(Number(dvpMult) || 1, 0.7, 1.35);
        if (m === 1 || !line) return line ? { ...line } : line;
        const out = { ...line };
        for (const f of PRODUCTION_FIELDS) if (out[f] != null) out[f] *= m;
        return out;
    }

    // Vegas: implied team total scales overall volume/scoring; spread sets
    // game script (favored → more rush; underdog → more pass/receiving).
    function applyVegas(line, position, vegas) {
        if (!line || !vegas) return line ? { ...line } : line;
        const out = { ...line };
        const implied = Number(vegas.impliedTotal);
        if (Number.isFinite(implied) && implied > 0) {
            const avg = Number(vegas.leagueAvgImplied) || LEAGUE_AVG_IMPLIED;
            const teamScale = clamp(implied / avg, 0.82, 1.22);
            for (const f of PRODUCTION_FIELDS) if (out[f] != null) out[f] *= teamScale;
        }
        const spread = Number(vegas.spread); // team spread: negative = favored
        if (Number.isFinite(spread)) {
            const shift = clamp(-spread * 0.012, -0.1, 0.1); // favored → +rush, -pass
            const passF = 1 - shift, rushF = 1 + shift;
            for (const f of PASS_FIELDS) if (out[f] != null) out[f] *= passF;
            for (const f of RECV_FIELDS) if (out[f] != null) out[f] *= passF;
            for (const f of RUSH_FIELDS) if (out[f] != null) out[f] *= rushF;
        }
        return out;
    }

    // Weather: wind/precip/cold trim passing + receiving (and kicking); rushing
    // is left alone. Indoor or no data → no change. Heuristic from ESPN's
    // scoreboard weather (condition text + temperature).
    function applyWeather(line, weather) {
        if (!line || !weather || weather.indoor) return line ? { ...line } : line;
        const d = String(weather.display || '').toLowerCase();
        let passF = 1, kickF = 1;
        if (/wind/.test(d)) { passF *= 0.93; kickF *= 0.9; }
        if (/rain|snow|shower|storm|sleet|flurr/.test(d)) { passF *= 0.95; }
        const t = Number(weather.temp);
        if (Number.isFinite(t) && t <= 20) { passF *= 0.97; kickF *= 0.96; }
        if (passF === 1 && kickF === 1) return { ...line };
        const out = { ...line };
        if (passF !== 1) [].concat(PASS_FIELDS, RECV_FIELDS).forEach(f => { if (out[f] != null) out[f] *= passF; });
        if (kickF !== 1) ['fgm', 'fgm_40_49', 'fgm_50p', 'fgm_50_59', 'fgm_60p', 'xpm'].forEach(f => { if (out[f] != null) out[f] *= kickF; });
        return out;
    }

    // Scale every numeric field uniformly (used to build floor/ceiling lines).
    function scaleLine(line, factor) {
        if (!line) return line;
        const out = {};
        for (const [k, v] of Object.entries(line)) out[k] = typeof v === 'number' ? v * factor : v;
        return out;
    }

    // ── Availability ─────────────────────────────────────────────────
    // 'FA' = no NFL team, so no game — weekly-proj tags it (hasNflTeam) and it
    // has to zero out here too, or the optimizer keeps ranking an unsigned
    // player into the recommended lineup.
    const OUT_STATUSES = new Set(['OUT', 'IR', 'PUP', 'SUS', 'NA', 'DNP', 'BYE', 'COV', 'FA']);
    function availability(injuryStatus) {
        const s = String(injuryStatus || '').trim().toUpperCase();
        if (!s) return { available: true, mult: 1, floorPenalty: 0 };
        if (OUT_STATUSES.has(s)) return { available: false, mult: 0, floorPenalty: 0 };
        if (s === 'HEALTHY' || s === 'ACTIVE') return { available: true, mult: 1, floorPenalty: 0 };
        return { available: false, mult: 1, floorPenalty: 0, unknown: true };
    }

    function matchupGrade(dvpMult, impliedTotal) {
        let m = clamp(Number(dvpMult) || 1, 0.7, 1.35);
        if (Number.isFinite(impliedTotal)) m *= clamp(impliedTotal / LEAGUE_AVG_IMPLIED, 0.85, 1.15);
        if (m >= 1.18) return 'A';
        if (m >= 1.08) return 'B';
        if (m >= 0.94) return 'C';
        if (m >= 0.85) return 'D';
        return 'F';
    }

    // ── Project a single player-week ─────────────────────────────────
    // input: { pid, position, baseline (per-game line), dvpMult, vegas,
    //          injuryStatus, variance, opponent, roleNote }
    // returns the projection MINUS league-scored points (scored downstream
    // via scoreProjection) and MINUS verdict (assigned by the solver).
    function projectPlayerWeek(input) {
        const pos = String(input.position || '').toUpperCase();
        const avail = availability(input.injuryStatus);
        const base = input.baseline || null;

        let median = base;
        if (median) {
            median = applyMatchup(median, input.dvpMult);
            median = applyVegas(median, pos, input.vegas);
            if (input.weather) median = applyWeather(median, input.weather);
            if (avail.mult !== 1) median = scaleLine(median, avail.mult);
        }

        const v = clamp(Number(input.variance) || DEFAULT_VARIANCE[pos] || 0.4, 0.1, 0.8);
        const floorMult = clamp(1 - v - avail.floorPenalty, 0.15, 1);
        const ceilMult = 1 + v;
        const floor = median ? scaleLine(median, floorMult) : null;
        const ceiling = median ? scaleLine(median, ceilMult) : null;

        const impliedTotal = input.vegas ? Number(input.vegas.impliedTotal) : NaN;
        return {
            pid: input.pid,
            week: input.week,
            position: pos,
            available: avail.available && !!median,
            availabilityUnknown: !!avail.unknown,
            statLine: { median, floor, ceiling },
            matchupGrade: median ? matchupGrade(input.dvpMult, impliedTotal) : 'C',
            opponent: input.opponent || (input.vegas ? { abbr: input.vegas.opp, impliedTotal: input.vegas.impliedTotal, spread: input.vegas.spread } : null),
            weather: input.weather || null,
            usageConfidence: input.usageConfidence != null ? input.usageConfidence : (base ? 0.7 : 0.4),
            roleNote: input.roleNote || '',
            injuryStatus: input.injuryStatus || '',
            variance: v,
        };
    }

    // Score a projection's three stat lines through the league scoring.
    // calcFn defaults to the global calcFantasyPts; pass one in Node tests.
    function scoreProjection(proj, scoring, calcFn) {
        const score = calcFn || root.calcFantasyPts || (App.Sleeper && App.Sleeper.calcFantasyPts);
        if (typeof score !== 'function') throw new Error('startsit: no calcFantasyPts available');
        const sl = (proj && proj.statLine) || {};
        const blank = { median:null, floor:null, ceiling:null };
        if (OUT_STATUSES.has(String(proj?.injuryStatus || '').toUpperCase()))
            return { ...proj, available:false, points:{median:0,floor:0,ceiling:0} };
        if (!sl.median)
            return { ...proj, available:false, points:blank, unavailableReason:'No projection baseline.' };
        const details = typeof score.detailed === 'function' ? score.detailed(sl.median, scoring, proj?.position, 'projection') : null;
        const scoreLine = line => line ? score(line, scoring, proj?.position, 'projection') : 0;
        const pts = {
            median: scoreLine(sl.median),
            floor: scoreLine(sl.floor),
            ceiling: scoreLine(sl.ceiling),
        };
        // A negative scoring line reverses the usual production floor/ceiling.
        if (Number.isFinite(pts.median) && sl.floor && sl.ceiling) {
            const scores = [pts.median,pts.floor,pts.ceiling];
            pts.floor = Math.min(...scores);
            pts.ceiling = Math.max(...scores);
        }
        if (proj.availabilityUnknown && details?.supported !== false) return { ...proj, conditionalPoints: pts, points: { median: null, floor: null, ceiling: null }, scoringSupport: details, available: false, unavailableReason: 'Participation is unresolved; healthy-production scenario only. No participation probability assumed.' };
        return { ...proj, points: pts, scoringSupport: details, available: proj.available !== false && details?.supported !== false, ...(details?.supported === false ? { points: { median: null, floor: null, ceiling: null }, unavailableReason: 'Unsupported scoring: ' + details.unsupported.join(', ') } : {}) };
    }

    // ── Lineup solver ────────────────────────────────────────────────
    // Maximum-cardinality, maximum-weight matching. Feasible player sets
    // form a transversal matroid. In descending score order, accept a player
    // iff an augmenting path exists, including through dual-eligible starters.
    // Keep output aligned with the provider's submitted starter indices.
    function optimalLineupWeekly(players, rosterPositions, roster = {}) {
        const slots = (rosterPositions || []).map(normSlot).filter(s => !BENCH_SLOTS.has(s))
            .map(slot => ({ slot, allowed: slotEligibility(slot), player: null, locked: false }));
        const unknownSlots = slots.filter(s => !s.allowed).map(s => s.slot);
        const ordered = slots.filter(s => s.allowed).sort((a, b) => a.allowed.length - b.allowed.length);
        const reserve = new Set([...(roster.reserve || []), ...(roster.taxi || []), ...(roster.ir || [])].map(String));
        const locks = new Set((roster.locked_players || []).map(String));
        const pool = new Map();
        for (const p of players || []) {
            const id = String(p?.pid ?? '');
            if (!id || id === '0' || reserve.has(id)) continue;
            if (p.locked) locks.add(id);
            if (Number.isFinite(p.pts) && !pool.has(id)) pool.set(id, p);
        }
        let invalidLock = false;
        slots.forEach((slot, i) => {
            const id = String(roster.starters?.[i] ?? '');
            if (!locks.has(id)) return;
            slot.locked = true;
            const p = pool.get(id);
            if (!p || !eligiblePlayer(p, slot.allowed)) { invalidLock = true; return; }
            slot.player = p;
            pool.delete(id);
        });
        const place = lineupPlacement(ordered);
        for (const p of [...pool.values()].sort((a,b) => b.pts - a.pts)) {
            if (p.available !== false && !locks.has(String(p.pid))) place(p);
        }
        const starters = slots.filter(s => s.player).map(({slot, player: p}) =>
            ({ pid: p.pid, pos: normSlot(p.pos || p.position), slot, pts: p.pts }));
        const total = starters.reduce((sum,p) => sum + p.pts, 0);
        const complete = slots.length > 0 && starters.length === slots.length && !invalidLock;
        return { total: Math.round(total * 10) / 10, starters, used: new Set(starters.map(p => p.pid)),
            slots: slots.map(s => ({ slot:s.slot, pid:s.player?.pid ?? null })), complete, unknownSlots, invalidLock };
    }

    // Diff the optimal lineup against the user's CURRENT starters. Returns
    // the point delta left on the bench + the concrete swaps to make.
    // scoreOf(pid) → objective points for a player id.
    function lineupDelta(currentStarterIds, optimal, scoreOf) {
        if (optimal.complete === false || optimal.invalidLock) {
            return { currentTotal:null, optimalTotal:null, delta:null, startInstead:[], benchInstead:[], isOptimal:null, complete:false };
        }
        const optIds = new Set(optimal.starters.map(s => String(s.pid)));
        const curIds = [...new Set((currentStarterIds || []).filter(Boolean).map(String).filter(id => id !== '0'))];
        const current = curIds.map(pid => scoreOf(pid));
        if (!current.every(Number.isFinite)) return { currentTotal:null, optimalTotal:optimal.total,
            delta:null, startInstead:[], benchInstead:[], isOptimal:null, complete:false };
        const curTotal = current.reduce((s,pts)=>s+pts,0);
        const benched = optimal.starters.filter(s => !curIds.includes(String(s.pid))); // should start, currently benched
        const sitters = curIds.filter(pid => !optIds.has(String(pid)));                // currently starting, should sit
        return {
            currentTotal: Math.round(curTotal * 10) / 10,
            optimalTotal: optimal.total,
            delta: Math.round((optimal.total - curTotal) * 10) / 10,
            startInstead: benched,   // [{pid,slot,pts,pos}]
            benchInstead: sitters,   // [pid]
            isOptimal: benched.length === 0,
        };
    }

    // Both full reconstruction and batched comparisons use this same
    // augmenting-path pass. A slot can only be visited once per starter.
    function lineupPlacement(ordered, cache) {
        let stamp=0;
        function visit(player) {
            let choices=cache?.get(player);
            if (!choices) {
                choices=ordered.filter(slot=>!slot.locked && eligiblePlayer(player,slot.allowed));
                cache?.set(player,choices);
            }
            for (const slot of choices) {
                if (!slot.player) { slot.player=player; return true; }
            }
            for (const slot of choices) {
                if (slot.visited===stamp) continue;
                slot.visited=stamp;
                if (visit(slot.player)) { slot.player=player; return true; }
            }
            return false;
        }
        return player=>{ stamp++; return visit(player); };
    }

    // Price-neutral search across many combinations of the same assets.
    // Input rows are immutable and already restricted to the active roster.
    // Detailed results are reconstructed by optimalLineupWeekly.
    function swapTotals(active,positions) {
        const slots=positions.map(slotEligibility).filter(Boolean).map(allowed=>({allowed}));
        const place=lineupPlacement([...slots].sort((a,b)=>a.allowed.length-b.allowed.length),new WeakMap());
        const usable=p=>p && p.available!==false && Number.isFinite(p.pts);
        const sorted=active.filter(usable).sort((a,b)=>b.pts-a.pts);
        return function compare(outIds,addRows) {
            const incoming=addRows.filter(usable).sort((a,b)=>b.pts-a.pts);
            for (const slot of slots) slot.player=null;
            let i=0,j=0,count=0;
            // Merge ordered additions with the incumbent roster. At a tie
            // preserve the incumbent order, just as the full solver does.
            while ((i<sorted.length || j<incoming.length) && count<slots.length) {
                let p;
                if (i===sorted.length || (j<incoming.length && incoming[j].pts>sorted[i].pts)) p=incoming[j++];
                else {
                    p=sorted[i++];
                    if (outIds.includes(String(p.pid))) continue;
                }
                if (place(p)) count++;
            }
            const total=slots.reduce((n,slot)=>n+(slot.player?.pts || 0),0);
            return {count,total:Math.round(total*10)/10};
        };
    }

    // Fixed rosters, many one-for-one alternatives. For each release and
    // eligibility set solve two cases with the same starter matcher: without
    // the new player and with that player included. In the second case the
    // best remaining assignment is independent of the newcomer's point total.
    // A real point value is substituted only after matching. Ties keep the
    // incumbent. Multi-asset packages still use the full optimizer.
    function lineupComparisons(players, positions, allowPartial = false) {
        const score = p => p.pts;
        const pool = [], unknown = new Set(), cache = new Map();
        for (const row of players) {
            if (row.available === false) continue;
            if (!Number.isFinite(row.pts)) {
                if (!allowPartial) continue;
                unknown.add(String(row.pid));
                pool.push({ ...row, pts:-Number.MAX_SAFE_INTEGER });
            } else pool.push(row);
        }
        const summarize = (available, force) => {
            const match = optimalLineupWeekly(available, positions);
            const starters = match.starters.filter(s => s.pid !== force);
            const pids = starters.map(s => s.pid);
            const unscored = pids.filter(pid => unknown.has(pid)).sort();
            const total = starters.reduce((sum, row) => unknown.has(row.pid) ? sum : sum + score(row), 0);
            return { count:pids.length, total, pids, unscored, forced:force != null && match.used.has(force) };
        };
        const before = summarize(pool);
        const keys = row => [normSlot(row.position || row.pos), ...(row.fantasy_positions || []).map(normSlot)].join('/');
        function after(dropPid, incoming) {
            const key = dropPid == null ? '' : String(dropPid);
            if (!cache.has(key)) {
                const rest = key ? pool.filter(row => String(row.pid) !== key) : pool;
                cache.set(key, { rest, hold:rest.length === pool.length ? before : summarize(rest), forced:new Map() });
            }
            const {rest, hold, forced} = cache.get(key);
            if (!incoming || incoming.available === false || !Number.isFinite(incoming.pts)) return hold;
            const role = keys(incoming);
            if (!forced.has(role)) {
                const probe = { ...incoming, pts:Number.MAX_SAFE_INTEGER };
                forced.set(role, summarize([...rest,probe],String(probe.pid)));
            }
            const start = forced.get(role);
            if (!start.forced) return hold;
            const total = start.total + incoming.pts;
            const count = start.count + 1;
            if (count < hold.count || count === hold.count && (start.unscored.length > hold.unscored.length
                || (start.unscored.length === hold.unscored.length && total <= hold.total + 1e-8))) return hold;
            return { count, total, pids:[...start.pids, String(incoming.pid)], unscored:start.unscored };
        }
        return { before, after };
    }

    const StartSit = {
        FLEX_ALLOWED, BASE_POSITIONS, DEFAULT_VARIANCE, LEAGUE_AVG_IMPLIED,
        normSlot, slotEligibility, eligiblePlayer, BENCH_SLOTS, perGameLine, blendLines,
        applyMatchup, applyVegas, applyWeather, scaleLine, availability, matchupGrade,
        projectPlayerWeek, scoreProjection,
        optimalLineupWeekly, lineupDelta, lineupComparisons, swapTotals,
    };

    App.StartSit = App.StartSit || StartSit;
    /* global module */
    if (typeof module !== 'undefined' && module.exports) module.exports = StartSit;
})(typeof window !== 'undefined' ? window : globalThis);
