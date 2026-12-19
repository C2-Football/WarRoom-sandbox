/* global module */
// Read-only bench-for-starter comparisons and the best compatible set of swaps.
// Each bench player and starting slot can appear only once in the suggested set.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const number = value => value == null || typeof value === 'boolean' || typeof value === 'string' && !value.trim()
        ? null : Number.isFinite(Number(value)) ? Number(value) : null;
    const idOf = league => String(league?.league_id || league?.id || '');
    const ids = values => [...new Set((values || []).filter(value => value != null && String(value) !== '0' && String(value) !== '').map(String))];
    const basisOf = args => ['average', 'idp-average'].includes(args.basis) ? args.basis : 'projected';
    const windowOf = args => App.RosterLensBasis?.normalizeWindow?.(args.averageWindow) || 'season';
    const upper = value => String(value || '').trim().toUpperCase();
    const norm = value => ({ DE: 'DL', DT: 'DL', NT: 'DL', IDL: 'DL', EDGE: 'DL', CB: 'DB', S: 'DB', SS: 'DB', FS: 'DB', OLB: 'LB', ILB: 'LB', MLB: 'LB', DST: 'DEF', 'D/ST': 'DEF', 'D-ST': 'DEF', PK: 'K' })[upper(value)] || upper(value);
    const team = value => ({ WSH: 'WAS', JAC: 'JAX', LA: 'LAR' })[upper(value)] || upper(value);
    const OUT = new Set(['O', 'OUT', 'IR', 'PUP', 'SUS', 'SUSPENDED', 'NA', 'DNP', 'COV', 'FA', 'BYE', 'INACTIVE', 'RETIRED']);
    const QUESTIONABLE = new Set(['Q', 'QUESTIONABLE']);
    const normSlot = slot => App.StartSit.normSlot(slot);
    const slotEligibility = slot => App.StartSit.slotEligibility(slot);
    const eligiblePlayer = (player, allowed) => App.StartSit.eligiblePlayer(player, allowed);
    function account(args) {
        const owner = args.accountId || (App.OD || root.OD)?.getCurrentUserId?.();
        if (owner) return 'account:' + owner;
        return args.userId || root.S?.user?.user_id ? 'user:' + (args.userId || root.S.user.user_id) : '';
    }
    function scope(args) {
        return [account(args), args.league?._platform || root.S?.platform || 'sleeper', idOf(args.league), args.league?.season || '', args.roster?.roster_id ?? '', args.week || '', basisOf(args), ...(basisOf(args) === 'projected' ? [] : [windowOf(args)])].map(encodeURIComponent).join(':');
    }
    function result(args, status, reason, extra) {
        const basis = basisOf(args);
        return { status, reason, scope: scope(args), week: number(args.week), basis, averageWindow: windowOf(args),
            basisLabel: App.RosterLensBasis?.describe?.(basis, windowOf(args))?.label || ({ projected: 'Projected', average: 'Avg points', 'idp-average': 'IDP avg' })[basis],
            candidates: [], readiness: { weekly: false, complete: false }, ...extra };
    }
    function currentWeek(args) {
        return number(args.currentWeek) || number(App.LeagueLiveScores?.currentWeek?.(args.league)) || number(App.WeeklyProj?.currentWeek?.()) || number(root.S?.nflState?.display_week || root.S?.nflState?.week);
    }
    function restrictions(args) {
        const league = args.league || {}, roster = args.roster;
        if (!account(args) || !idOf(league) || !league.season || !roster || !Array.isArray(roster.players)) return ['unavailable', 'Your account, league and roster are still loading.'];
        if (['co_owners','taxi','ir','reserve','locked_players'].some(key => roster[key] != null && !Array.isArray(roster[key]))
            || args.lockedPids != null && !Array.isArray(args.lockedPids) && typeof args.lockedPids[Symbol.iterator] !== 'function') return ['unavailable', 'Roster data is incomplete.'];
        if (args.dataScope && args.dataScope !== scope(args)) return ['unavailable', 'League data changed. Refresh the lens.'];
        if (args.rostersLeagueId && String(args.rostersLeagueId) !== idOf(league)) return ['unavailable', 'League roster data is still loading.'];
        const season = args.currentSeason || root.S?.nflState?.season;
        if (!season || String(season) !== String(league.season)) return ['unavailable', 'Current-season lineup comparisons are unavailable for this league season.'];
        if (typeof root.wrIsPro === 'function' && !root.wrIsPro()) return ['disabled', 'Lineup recommendations are included with Pro.'];
        if (args.skin?.type === 'best_ball' || ruleEnabled(league.settings?.best_ball)) return ['disabled', 'This league selects its best-ball lineup automatically.'];
        if (args.skin?.type === 'dfs' || ['complete', 'pre_draft', 'drafting'].includes(args.skin?.phase || args.skin?.state?.phase)) return ['disabled', 'Lineup comparisons resume when this league is in season.'];
        if (App.Chopped?.isChopped?.(league) && App.Chopped?.isEliminated?.(roster)) return ['disabled', 'You were chopped — there is no active lineup to change.'];
        const user = args.userId || root.S?.user?.user_id;
        if (user && roster.owner_id && String(user) !== String(roster.owner_id) && !(roster.co_owners || []).map(String).includes(String(user))
            && !(league._mflFranchiseId != null && String(league._mflFranchiseId) === String(roster.roster_id))) return ['disabled', 'Open My Roster to compare your own lineup.'];
        if (!Array.isArray(league.roster_positions) || !league.roster_positions.length) return ['unavailable', 'Starting lineup slots are still loading.'];
        if (!league.scoring_settings || !Object.keys(league.scoring_settings).length || Object.values(league.scoring_settings).some(value => number(value) == null)) return ['unavailable', 'Complete league scoring rules are required.'];
        return null;
    }
    function gameStatus(game, now) {
        if (App.NflContext?.gameStatus) return App.NflContext.gameStatus(game, now);
        if (!game || /POSTPONED|CANCEL|SUSPEND|DELAY/i.test(game.statusName || '')) return 'unknown';
        if (game.completed) return 'final';
        if (game.state === 'in') return 'live';
        const kickoff = Date.parse(game.kickoff || '');
        if (!Number.isFinite(kickoff) || game.state === 'post') return 'unknown';
        if (kickoff <= now) return 'locked';
        return game.state === 'pre' ? 'upcoming' : 'unknown';
    }
    function statusOf(pid, args) {
        const player = args.players?.[pid], projection = args.projectionsByPid?.[pid];
        const bye = number(App.NFLByes?.weekForPlayer ? App.NFLByes.weekForPlayer(player, Number(args.league.season))
            : player?.bye_season == null || number(player.bye_season) === number(args.league.season) ? player?.bye_week : null);
        if (bye === args.week) return 'BYE';
        if (!player?.team || ['FA', 'FA*'].includes(upper(player.team))) return 'FA';
        if (player.active === false || ['INACTIVE', 'RETIRED'].includes(upper(player.status))) return 'INACTIVE';
        const native = upper(player.injury_status), projected = upper(projection?.injuryStatus);
        return OUT.has(native) ? native : OUT.has(projected) ? projected : native || projected;
    }
    function comparison(pid, args) {
        const player = args.players?.[pid], projected = args.projectionsByPid?.[pid];
        const average = args.basis === 'average' || args.basis === 'idp-average' && ['DL', 'LB', 'DB'].includes(norm(player?.position));
        if (average) {
            const value = App.RosterLensBasis?.comparison?.(pid, { ...args, projected });
            return { ...value, points: number(value?.points?.median), available: value?.available === true, comparisonBasis: 'average', conditional: QUESTIONABLE.has(statusOf(pid, args)) };
        }
        if (projected && typeof projected === 'object' && (projected.week != null && number(projected.week) !== args.week || projected.season != null && String(projected.season) !== String(args.league.season))) return { points: null, available: false, comparisonBasis: 'projected' };
        const uncertain = QUESTIONABLE.has(statusOf(pid, args));
        const conditional = uncertain ? number(projected?.conditionalPoints?.median) : null;
        let points = conditional ?? number(typeof projected === 'object' ? projected?.points?.median ?? projected?.median : projected);
        if (projected?.scoringSupported === false || projected?.supported === false || projected?.scoring?.supported === false
            || projected?.available === false && conditional == null || projected?.statLine && projected.statLine.median == null && conditional == null) points = null;
        return { points, available: points != null, comparisonBasis: 'projected', conditional: uncertain && points != null };
    }
    function selectPlan(candidates) {
        return assignSlots(candidates, candidate => {
            // Fill empty/unavailable slots before numeric upgrades. Missing
            // baselines stay unknown; never manufacture a displayed gain.
            const delta = number(candidate.weekly?.delta), after = number(candidate.weekly?.after);
            return [candidate.outgoing?.length ? 0 : -1,
                candidate.outgoing?.length && delta == null ? -1 : 0,
                -Math.round((delta ?? after ?? 0) * 100), 1, candidate.conditional ? 1 : 0];
        });
    }
    function assignSlots(candidates, costOf) {
        // Exact rectangular assignment (Hungarian algorithm). A flexible
        // player is assigned once, even when several slots could use them.
        // The dummy columns mean any slot can keep its current starter.
        const slots = [...new Set(candidates.map(candidate => candidate.slotIndex))];
        const players = ids(candidates.map(candidate => candidate.incoming?.[0]?.pid));
        const width = players.length + slots.length, zero = () => [0, 0, 0, 0, 0];
        const less = (a, b) => {
            if (!b) return true;
            for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
            return false;
        };
        const plus = (a, b) => a.map((value, i) => value + b[i]);
        const minus = (a, b) => a.map((value, i) => value - b[i]);
        const edges = slots.map(() => Array(players.length).fill(null));
        candidates.forEach(candidate => {
            const cost = costOf(candidate);
            const row = slots.indexOf(candidate.slotIndex), column = players.indexOf(String(candidate.incoming[0].pid));
            if (!edges[row][column] || less(cost, edges[row][column].cost)) edges[row][column] = { candidate, cost };
        });
        const u = Array.from({ length: slots.length + 1 }, zero), v = Array.from({ length: width + 1 }, zero);
        const assigned = Array(width + 1).fill(0), previous = Array(width + 1).fill(0);
        for (let row = 1; row <= slots.length; row++) {
            assigned[0] = row;
            const distances = Array(width + 1).fill(null), visited = Array(width + 1).fill(false);
            let column = 0;
            do {
                visited[column] = true;
                const active = assigned[column];
                let delta = null, next = 0;
                for (let j = 1; j <= width; j++) {
                    if (visited[j]) continue;
                    // One dummy per row makes a legal unchanged assignment
                    // always possible. Forbidden player edges cost more than it.
                    const cost = j > players.length ? zero() : edges[active - 1][j - 1]?.cost || [1, 0, 0, 0, 0];
                    const reduced = minus(minus(cost, u[active]), v[j]);
                    if (less(reduced, distances[j])) { distances[j] = reduced; previous[j] = column; }
                    if (less(distances[j], delta)) { delta = distances[j]; next = j; }
                }
                for (let j = 0; j <= width; j++) {
                    if (visited[j]) { u[assigned[j]] = plus(u[assigned[j]], delta); v[j] = minus(v[j], delta); }
                    else if (distances[j]) distances[j] = minus(distances[j], delta);
                }
                column = next;
            } while (assigned[column]);
            do {
                const from = previous[column];
                assigned[column] = assigned[from]; column = from;
            } while (column);
        }
        const selected = new Set();
        for (let column = 1; column <= players.length; column++) {
            const edge = assigned[column] && edges[assigned[column] - 1][column - 1];
            if (edge) selected.add(edge.candidate);
        }
        return candidates.filter(candidate => selected.has(candidate));
    }

    // An activation can cost a protected roster place. Require a material median
    // gain AND production in league points. Percentages scale with scoring.
    const TAXI_EDGE = 1.10, TAXI_FORM_SHARE = .75;
    const clears = (value, floor) => value >= floor - 1e-8;
    const listOf = values => Array.isArray(values) ? values
        : values && typeof values.has === 'function' && typeof values[Symbol.iterator] === 'function' ? [...values] : [];
    function taxiForm(pid, args, projection, displaced) {
        const basis = App.RosterLensBasis, WP = App.WeeklyProj, state = root.S || {};
        if (!basis?.currentAverage) return null;
        const { league, week } = args, season = String(league.season);
        const scopeKey = WP?.weeklyPointsScope?.(idOf(league), season, league.scoring_settings);
        // Verify that game logs represent completed games in this league only.
        // The currentAverage service checks the scoring context of explicit logs.
        const live = scopeKey && state.weeklyPlayerPointsScope === scopeKey;
        let history = args.averageHistory;
        if (!history && live && state.weeklyPlayerPointsComplete === true) {
            if (String(state.weeklyPlayerPointsLeagueId) !== idOf(league)
                || String(state.weeklyPlayerPointsSeason) !== season || number(state.weeklyPlayerPointsThroughWeek) !== week - 1) return null;
            history = { points: state.weeklyPlayerPoints, played: state.weeklyPlayerPlayed, complete: true,
                context: basis.sourceContext(args), throughWeek: week - 1 };
        }
        const read = (averageWindow, id = pid) => basis.currentAverage(id, { ...args, averageWindow, averageHistory: history });
        const seasonLine = read('season');
        const seasonAverage = number(seasonLine?.value);
        if (seasonAverage == null || !Number.isInteger(seasonLine.games) || seasonLine.games > week - 1) return null;
        const benchmark = Math.max(0, displaced?.projection || 0);
        const threshold = Math.max(benchmark * TAXI_EDGE, projection * TAXI_FORM_SHARE);
        const trend = history ? read('3') : null;
        if (history) {
            if (!history.complete || number(history.throughWeek) !== week - 1 || !(trend?.games >= 2)) return null;
            const games = [];
            for (let w = week - 1; w > 0 && games.length < 3; w--) {
                const pts = number(history.points?.[w]?.[pid]);
                if (history.played?.[w]?.[pid] === false) continue;
                if (pts == null) {
                    if (history.played?.[w]?.[pid] === true) return null;
                    continue;
                }
                games.push({ week:w, pts });
            }
            // A single spike or two old games cannot establish current form.
            if (games.length !== trend.games || games[0].week < week - 2
                || games.filter(g => g.week >= week - 4 && g.pts > benchmark && clears(g.pts,threshold)).length < 2) return null;
        } else {
            // A season aggregate lacks game-level corroboration. Require a
            // verified current season, at least three games and a stronger edge.
            const stats = args.statsData?.[pid];
            if (String(args.statsSeason ?? stats?.season ?? '') !== season || seasonLine.games < 3
                || (live && state.weeklyPlayerPointsComplete !== false)) return null;
        }
        const form = trend || seasonLine, average = number(form.value);
        if (!(average > benchmark) || !clears(average, threshold) || (!trend && !clears(average, Math.max(benchmark * 1.25, projection * .85)))) return null;
        // A favorable matchup alone should not burn a protected taxi slot
        // when the active alternative is producing more in the same window.
        const sample = trend ? '3' : 'season';
        const observed = id => {
            const row = read(sample,id);
            if (row?.source !== form.source || !(row.games >= (trend ? 2 : 3)) || row.games > week - 1) return null;
            return number(row.value);
        };
        const displacedAverage = displaced ? observed(displaced.pid) : null;
        if (displacedAverage != null && average <= displacedAverage) return null;
        // With no active starter to beat, an empty slot alone is weak evidence.
        // Use the median of actual same-position starters where available.
        let starterMedian = null;
        if (!displaced) {
            const role = norm(args.players[pid].position);
            const starters = new Set((args.rosters || league.rosters || []).flatMap(row=>Array.isArray(row.starters) ? ids(row.starters) : []));
            const peers = [...starters].filter(key=>key !== pid && norm(args.players[key]?.position) === role)
                .map(observed).filter(value=>value != null).sort((a,b)=>a-b);
            if (peers.length >= 3) {
                const i = Math.floor(peers.length / 2);
                starterMedian = peers.length % 2 ? peers[i] : (peers[i-1] + peers[i]) / 2;
                if (average < starterMedian) return null;
            }
        }
        return { average, games:form.games, window:sample, source:form.source, displacedAverage, starterMedian,
            seasonAverage, recentAverage:trend ? average : null, aboveSeason:trend ? average > seasonAverage : null,
            aboveDisplaced:displaced ? average > benchmark : null };
    }

    function taxiPlayers(args, startIds, now) {
        const { league, roster, players, projectionsByPid } = args;
        const reserve = new Set(ids([...(roster.reserve || []), ...(roster.ir || [])]));
        const taxi = new Set(ids(roster.taxi)), starters = new Set(startIds);
        const locked = new Set(ids([...(roster.locked_players || []), ...(league.locked_players || []), ...(args.lockedPids || [])]));
        const gm = args.gm?.effects || args.gm || root.WR?.GmMode?.effects?.(idOf(league));
        const protectedIds = new Set(ids([...(roster.protected_players || []), ...(league.protected_players || []),
            ...listOf(args.protectedPids), ...listOf(gm?.untouchable || gm?.untouchables)]));
        const active = [], promotions = [], frozen = new Set();
        const healthy = value => ['', 'HEALTHY', 'ACTIVE'].includes(upper(value));
        for (const pid of ids(roster.players)) {
            if (reserve.has(pid)) continue;
            const player = players[pid], candidate = taxi.has(pid);
            if (candidate && (locked.has(pid) || protectedIds.has(pid) || root._playerTags?.[pid] === 'untouchable')) continue;
            if (!player?.position || player.fantasy_positions != null && !Array.isArray(player.fantasy_positions)) return null;
            const games = args.games.filter(game => game && [team(game.home), team(game.away)].includes(team(player.team)));
            const kickoff = games.length === 1 ? gameStatus(games[0], now) : 'unknown';
            const native = upper(player.status);
            const status = OUT.has(native) ? native : statusOf(pid, args);
            if (locked.has(pid) || ['final','live','locked'].includes(kickoff)) {
                if (starters.has(pid)) frozen.add(pid);
                continue;
            }
            if (OUT.has(status) && (!starters.has(pid) || status === 'BYE' || kickoff === 'upcoming')) continue;
            const projection = comparison(pid, args), model = projectionsByPid?.[pid];
            const verified = kickoff === 'upcoming' && healthy(status) && healthy(player.injury_status) && healthy(model?.injuryStatus)
                && model?.scoringSupport?.supported !== false && !model?.availabilityUnknown
                && (model?.comparisonBasis == null || model.comparisonBasis === 'projected')
                && !model?.conditionalParticipation && projection.available && !projection.conditional
                && (model?.pid == null || String(model.pid) === pid)
                && (model?.leagueId == null || String(model.leagueId) === idOf(league));
            const asset = { pid, name:player.full_name || [player.first_name,player.last_name].filter(Boolean).join(' ') || pid,
                position:norm(player.position), team:player.team, projection:verified ? projection.points : null, projectionSource:model?.source || null };
            const entry = { pid, position:player.position, fantasy_positions:player.fantasy_positions, pts:asset.projection, asset };
            if (!candidate) active.push(entry);
            else if (verified && entry.pts > 0 && asset.name !== pid && !(asset.position === 'QB'
                && (number(player.depth_chart_order) > 1 || player.depth_chart_position && upper(player.depth_chart_position) !== 'QB'))) promotions.push(entry);
        }
        return { active, promotions, frozen };
    }

    // Compute only the affected group when an unrelated slot has unknown
    // inputs. Follow dual eligibility and FLEX chains in both directions.
    function affectedSlots(open, active, candidate) {
        const reached = new Set([candidate]), slots = new Set();
        for (const player of reached) {
            for (const slot of open) {
                if (slots.has(slot) || !eligiblePlayer(player,slot.eligible)) continue;
                slots.add(slot);
                for (const other of active) if (eligiblePlayer(other,slot.eligible)) reached.add(other);
            }
        }
        return open.filter(slot => slots.has(slot));
    }

    function taxiChange(args, slots, startIds, active, candidate, full) {
        const SS = App.StartSit, { pid, asset } = candidate;
        const relevant = p => slots.some(s => eligiblePlayer(p, s.eligible));
        const pool = active.filter(relevant);
        if (!relevant(candidate) || pool.some(p => p.pts == null)) return null;
        const names = slots.map(s => s.name);
        const before = full?.before || SS.optimalLineupWeekly(pool,names);
        const after = SS.optimalLineupWeekly([...pool,candidate],names);
        if (!after.used.has(pid) || after.used.size < before.used.size) return null;
        const delta = +(after.total - before.total).toFixed(1);
        if (delta <= 0) return null;
        const removed = pool.filter(p => before.used.has(p.pid) && !after.used.has(p.pid));
        if (removed.length > 1 || [...after.used].some(id => id !== pid && !before.used.has(id))) return null;
        const displaced = removed[0]?.asset || null;
        if (displaced && !clears(asset.projection, displaced.projection * TAXI_EDGE)) return null;
        const form = taxiForm(pid,args,asset.projection,displaced);
        if (!form) return null;

        // The optimizer chooses the players. Keep as many submitted positions
        // as possible so equal-valued WR/FLEX slots don't imply extra moves.
        const starters = [...pool,candidate].filter(p => after.used.has(p.pid));
        const edges = slots.flatMap(s => starters.filter(p => eligiblePlayer(p,s.eligible)).map(p => ({
            slotIndex:s.index, incoming:[p.asset], slot:s
        })));
        const chosen = assignSlots(edges, edge => [-1, startIds[edge.slotIndex] === edge.incoming[0].pid ? -1 : 0,
            startIds[edge.slotIndex] ? 0 : -1, edge.incoming[0].pid === pid ? edge.slot.eligible.length : 0, 0]);
        if (chosen.length !== starters.length) return null;
        const bySlot = new Map(chosen.map(edge => [edge.slotIndex,edge.incoming[0]]));
        const source = id => {
            if (!id) return null;
            const player = args.players[id];
            return pool.find(p => p.pid === id)?.asset || { pid:id, name:player.full_name || [player.first_name,player.last_name].filter(Boolean).join(' ') || id,
                position:norm(player.position), team:player.team, projection:null };
        };
        const changes = slots.filter(s => (bySlot.get(s.index)?.pid || null) !== startIds[s.index]).map(s => ({
            slotIndex:s.index, slotName:s.name, from:source(startIds[s.index]), to:bySlot.get(s.index) || null
        }));
        const arrival = changes.find(change => change.to?.pid === pid);
        const unnamed = asset => asset && (!String(asset.name || '').trim() || asset.name === asset.pid);
        if (!arrival || unnamed(displaced) || changes.some(change=>unnamed(change.from) || unnamed(change.to))) return null;
        const benched = changes.flatMap(change => change.from && !after.used.has(change.from.pid) ? [change.from] : []);
        return { ...asset, id:'taxi:'+args.week+':'+pid, slotName:arrival.slotName, slotIndex:arrival.slotIndex,
            weekly:{ before:before.total, after:after.total, delta, partial:!full || !before.complete || !after.complete },
            form, displaced, changes, benched };
    }

    const taxiProofs = new WeakMap();
    const ruleEnabled = value=>App.LeagueSkin?.flagOn?.(value) ?? ['1','true'].includes(String(value).trim().toLowerCase());
    // All available copies of this league must still grant access. A
    // previously selected roster cannot override a newer lock or team owner.
    function taxiAuthority(league,roster,user,additional,week) {
        const state=root.S || {}, id=idOf(league), settings=league.settings || {};
        const active=String(state.currentLeagueId)===id;
        const snapshots=[league,...(active ? [state.league,...(Array.isArray(state.leagues)?state.leagues:[])]
            .filter(l=>l && l!==league && idOf(l)===id) : [])];
        const blocked=ruleEnabled;
        const scoring = rules=>JSON.stringify(Object.keys(rules || {}).sort().map(key=>[key,number(rules[key]) ?? String(rules[key])]));
        const lists=new Set();
        if (additional!=null) lists.add(additional);
        if (active && state.rosters!=null) lists.add(state.rosters);
        for (const copy of snapshots) {
            const rules=copy.settings || {};
            if (copy.season!=null && String(copy.season)!==String(league.season)
                || copy.scoring_settings!=null && scoring(copy.scoring_settings)!==scoring(league.scoring_settings)
                || [rules.end_week,rules.playoff_end_week].some(end=>number(end)>0 && week>number(end))
                || copy.status && ['complete','offseason','pre_draft','drafting','post_season'].includes(copy.status)
                || [rules.taxi_locked,rules.disable_taxi_activations,rules.best_ball].some(blocked)
                || ['type','taxi_slots','taxi_years'].some(k=>rules[k]!=null && settings[k]!=null && String(rules[k])!==String(settings[k]))
                || copy.roster_positions && JSON.stringify(copy.roster_positions)!==JSON.stringify(league.roster_positions)
                || ['locked_players','protected_players'].some(k=>copy[k]!=null && (!Array.isArray(copy[k])
                    || copy[k].some(pid=>ids(roster.players).includes(String(pid)) && !ids(league[k]).includes(String(pid)))))) return null;
            if (copy.rosters!=null) lists.add(copy.rosters);
        }
        if (!lists.size || !user || !roster?.roster_id) return null;
        const shape=r=>{
            const keys=['players','taxi','ir','reserve','locked_players','protected_players','co_owners'];
            if (!Array.isArray(r?.players) || blocked(r.locked) || blocked(r.settings?.locked)
                || keys.some(k=>r[k]!=null && (!Array.isArray(r[k]) || ids(r[k]).length!==r[k].length))) return null;
            return JSON.stringify([String(r.roster_id),String(r.owner_id),...keys.map(k=>ids(r[k]).sort())]);
        };
        const key=shape(roster);
        if (!key) return null;
        for (const rosters of lists) {
            if (!Array.isArray(rosters) || !rosters.length || rosters.some(r=>!Array.isArray(r?.players)
                || ['taxi','ir','reserve'].some(k=>r[k]!=null && !Array.isArray(r[k])))) return null;
            const mine=rosters.filter(r=>String(r.roster_id)===String(roster.roster_id));
            if (mine.length!==1 || shape(mine[0])!==key) return null;
            const verified=App.RecommendationEligibility?.check?.({...league,rosters},roster,'ownership');
            if (verified && !verified.ok) return null;
        }
        return JSON.stringify([id,league.season,league.status,String(user),key,roster.starters,league.locked_players,
            league.protected_players,league.roster_positions,league.scoring_settings,settings]);
    }
    // A provider can correct an injury, reserve status or projection in place.
    // Keep just a read-only snapshot of the relevant players until this preview
    // expires. Recheck it on render, including while the user expands a card.
    function taxiInputs(league,roster,input,week) {
        const {players,projectionsByPid:models,averageHistory:history}=input;
        const state=root.S || {};
        const form=(points,played,pid)=>Array.from({length:week-1},(_,i)=>[points?.[i+1]?.[pid],played?.[i+1]?.[pid]]);
        const evidence=pid=>[input.statsData?.[pid],(input.priorData ?? input.priorStatsData)?.[pid],input.projectionsData?.[pid],
            state.statsData?.[pid], state.priorData?.[pid], state.projectionsData?.[pid],
            form(history?.points,history?.played,pid),form(state.weeklyPlayerPoints,state.weeklyPlayerPlayed,pid)];
        const peers=input.vacancy ? [...new Set((input.rosters || league.rosters || []).flatMap(r=>ids(r.starters)))].sort() : [];
        const playerKey=p=>p && [p.full_name,p.first_name,p.last_name,p.position,p.fantasy_positions,p.team,p.active,p.status,p.injury_status,
            p.depth_chart_position,p.depth_chart_order,p.years_exp];
        const live=root.S?.players || {};
        const gm=root.WR?.GmMode?.effects?.(idOf(league));
        return JSON.stringify([listOf(gm?.untouchable || gm?.untouchables).map(String).sort(),
            history?.context,history?.complete,history?.throughWeek,input.statsSeason,state.statsSeason,
            state.weeklyPlayerPointsScope,state.weeklyPlayerPointsLeagueId,state.weeklyPlayerPointsSeason,
            state.weeklyPlayerPointsThroughWeek,state.weeklyPlayerPointsComplete,
            peers.map(pid=>[pid,players[pid]?.position,evidence(pid)]),
            ids(roster.players).sort().map(pid=>{
                const model=models?.[pid];
                return [pid,playerKey(players[pid]),playerKey(live[pid]),root._playerTags?.[pid],
                    model?.points?.median ?? model?.median ?? (typeof model==='number' ? model : null),
                    model?.injuryStatus,model?.available,model?.conditionalParticipation,model?.availabilityUnknown,
                    evidence(pid), input.providerProjections?.[pid],
                    App.WeeklyProj?.comparisonInputs?.(pid,players[pid],week,league.season),
                    App.WeeklyProj?.gameStatusFor?.(players[pid]?.team,week)];
            })]);
    }
    function currentTaxi(taxi,league,roster,week,observedBoard) {
        const state=root.S || {}, proof=taxiProofs.get(taxi);
        if (!proof || !league || !roster || Number(week)!==Number(taxi.week) || taxi.expiresAt<=Date.now()
            || state.currentLeagueId && String(state.currentLeagueId)!==idOf(league)
            || state.nflState?.season && String(state.nflState.season)!==String(league.season)
            || ['pre','post'].includes(state.nflState?.season_type)
            || Number(state.nflState?.display_week || state.nflState?.week || state.currentWeek || week)!==Number(week)
            || state.myRosterId!=null && String(state.myRosterId)!==String(roster.roster_id)) return false;
        try {
            if (proof.inputs.submittedBoard) {
                const board=observedBoard===undefined ? proof.inputs.submittedBoard : observedBoard;
                const lineup=App.LeagueLiveScores?.submittedRoster?.(league,roster,board)?.starters;
                if (!Array.isArray(lineup) || JSON.stringify(lineup.map(String))!==proof.submitted) return false;
            }
            return proof.access===taxiAuthority(league,roster,state.user?.user_id,null,week)
            && proof.state===taxiInputs(league,roster,proof.inputs,week); }
        catch (_) { return false; }
    }

    // The assistant receives the reviewed comparison, never an implicit
    // activation or a list of every private player on the roster.
    function taxiEvidence(preview,league,roster,week,observedBoard) {
        if (!currentTaxi(preview,league,roster,week,observedBoard) || root.wrIsPro && !root.wrIsPro()) return null;
        const c=preview.candidates[0];
        if (!c) return null;
        return {player:c.name,position:c.position,slot:c.slotName,week:c.week,projection:c.projection,
            form:{average:c.form.average,games:c.form.games,window:c.form.window},
            additionalPointsOverBestActive:c.weekly.delta,comparedSlotsOnly:!!c.weekly.partial,
            bestActive:c.weekly.partial ? null : c.weekly.before,withPromotion:c.weekly.partial ? null : c.weekly.after,
            activeAlternative:c.displaced?.name || null,needsActiveSpot:c.needsSpace,returnEligibility:c.returnEligibility,
            bench:c.benched.map(p=>p.name),
            changes:c.changes.map(row=>({slot:row.slotName,submitted:row.from?.name || null,proposed:row.to?.name || null}))};
    }

    function taxiAdvice(input, slots, startIds, now) {
        const { roster, league, week, skin, players } = input, state = root.S || {};
        const empty = (reason = null, status = 'empty') => ({ status, reason, week, candidates:[] });
        if (!roster.taxi?.length) return empty();
        const settings = league.settings || {};
        const type = App.LeagueSkin?.build?.({league})?.type || skin?.type || ({1:'keeper',2:'dynasty'})[settings.type];
        const scheduleWeek = number(state.nflState?.display_week || state.nflState?.week || state.currentWeek);
        const endWeek = number(settings.playoff_end_week || settings.end_week);
        if (!['dynasty','keeper','empire'].includes(type) || skin?.type && !['dynasty','keeper','empire'].includes(skin.type)
            || settings.type!=null && ![1,2].includes(Number(settings.type)) || skin?.features?.showTaxi === false
            || ruleEnabled(settings.best_ball) || App.Chopped?.isChopped?.(league) || ['complete','offseason','pre_draft','drafting','post_season'].includes(league.status)
            || skin?.phase && skin.phase !== 'in_season' || ['pre','post'].includes(state.nflState?.season_type)
            || input.basis !== 'projected' || week !== input.currentWeek || input.isPro === false
            || scheduleWeek > 0 && week !== scheduleWeek || endWeek > 0 && week > endWeek) return empty(null,'disabled');
        const id = idOf(league), user = input.userId || state.user?.user_id;
        const wrongOwner = !user || state.user?.user_id && String(user) !== String(state.user.user_id)
            || state.myRosterId != null && String(state.myRosterId) !== String(roster.roster_id)
            || !roster.owner_id && !(roster.co_owners || []).map(String).includes(String(user))
            && !(league._mflFranchiseId != null && String(league._mflFranchiseId) === String(roster.roster_id));
        if (!roster.roster_id || wrongOwner || state.currentLeagueId && String(state.currentLeagueId) !== id
            || state.nflState?.season && String(state.nflState.season) !== String(league.season)
            || input.statsSeason != null && String(input.statsSeason) !== String(league.season))
            return empty('League or roster changed.','unavailable');
        const locked = ruleEnabled;
        // A platform taxi deadline may govern assignments *to* taxi. Only
        // explicit activation rules can verify a block in the other direction.
        const policy = input.taxiPolicy || {};
        if (policy.canActivate === false || policy.activationDeadlineMs != null && !(number(policy.activationDeadlineMs) > now)
            || [settings.taxi_locked,settings.disable_taxi_activations,roster.settings?.locked,roster.locked].some(locked))
            return empty('Taxi activation is locked.','disabled');
        if (!App.StartSit?.optimalLineupWeekly || slots.some(s=>!s.eligible.length)
            || root.calcFantasyPts?.detailed?.({}, league.scoring_settings)?.supported === false)
            return empty('Starting slots or scoring are unsupported.','unavailable');
        const positions = league.roster_positions.map(normSlot);
        const capacity = positions.filter(pos => !['IR','RES','RESERVE','TAXI'].includes(pos)).length;
        const taxiCap = number(settings.taxi_slots ?? league.taxi_slots ?? positions.filter(pos => pos === 'TAXI').length);
        const malformed = values => values != null && (!Array.isArray(values) || values.some(id=>!['string','number'].includes(typeof id)
            || !String(id).trim() || String(id) === '0') || values.length !== ids(values).length);
        if (![roster.players, roster.reserve, roster.ir, roster.taxi, roster.locked_players, league.locked_players,
            roster.protected_players, league.protected_players, listOf(input.lockedPids), listOf(input.protectedPids)].every(values => !malformed(values))
            || !Number.isInteger(taxiCap) || taxiCap < roster.taxi.length) return empty('Check taxi slots and roster data.','unavailable');
        const rosterIds = ids(roster.players), owned = new Set(rosterIds);
        const taxi = new Set(ids(roster.taxi)), reserve = new Set(ids([...(roster.ir || []),...(roster.reserve || [])]));
        const activeCount = rosterIds.filter(pid=>!reserve.has(pid) && !taxi.has(pid)).length;
        if (activeCount > capacity || [...taxi].some(pid=>!owned.has(pid) || reserve.has(pid) || !players[pid]?.position)
            || startIds.some((pid,i)=>pid && (!owned.has(pid) || taxi.has(pid) || reserve.has(pid)
                || !players[pid]?.position || players[pid].fantasy_positions != null && !Array.isArray(players[pid].fantasy_positions)
                || !eligiblePlayer(players[pid],slots[i].eligible)))) return empty('Check roster capacity and player assignments.','unavailable');
        const proof=taxiAuthority(league,roster,user,input.rosters,week);
        if (!proof) return empty('Roster or taxi eligibility changed.','unavailable');
        const args = { ...input };
        if (!args.projectionsByPid) {
            // Reuse a fresh weekly projection cache without starting a separate fetch.
            const fresh = App.WeeklyProj?.freshness?.(week,league.season)?.expiresAt > Date.now();
            const providerProjections = args.providerProjections ?? (fresh ? undefined : {});
            args.projectionsByPid = {};
            for (const pid of rosterIds) {
                if (reserve.has(pid)) continue;
                try {
                    args.projectionsByPid[pid] = App.WeeklyProj?.projectPlayer?.(pid, {
                        playersData:players, statsData:args.statsData, priorData:args.priorData ?? args.priorStatsData,
                        projectionsData:args.projectionsData, providerProjections,
                        leagueId:id, season:league.season, week, scoring:league.scoring_settings
                    });
                } catch (_) { /* Missing projections are never scored as zero. */ }
            }
        }
        const pool = taxiPlayers(args,startIds,now);
        if (!pool) return empty('Player eligibility is incomplete.','unavailable');
        const { active, promotions, frozen } = pool;
        const open = slots.filter(s=>!frozen.has(startIds[s.index]));
        const names = slots.map(s=>s.name);
        const full = open.length === slots.length && active.every(player=>player.pts != null)
            ? { before:App.StartSit.optimalLineupWeekly(active,names) } : null;
        const candidates = [];
        for (const player of promotions) {
            // Every lineup change needed to reach the displayed total belongs
            // in the plan, including other active upgrades outside this position.
            const affected = full ? open : affectedSlots(open,active,player);
            const move = taxiChange(args,affected,startIds,active,player,full);
            if (!move) continue;
            const years = number(settings.taxi_years), experience = number(players[player.pid].years_exp);
            const returnBlocked = policy.canReturn === false || years >= 0 && years != null && experience > years;
            candidates.push({ ...move, leagueId:id, season:league.season, rosterId:roster.roster_id, week, activeCount, capacity, needsSpace:activeCount === capacity,
                returnEligibility:returnBlocked ? 'ineligible' : 'unknown', requiresRuleCheck:true });
        }
        candidates.sort((a,b)=>b.weekly.delta - a.weekly.delta || b.form.average - a.form.average || a.pid.localeCompare(b.pid));
        // The evaluation can become stale before the next dashboard refresh.
        // Do not keep a promotion on screen once the lock boundary moves.
        const kickoffs = input.games.map(game=>Date.parse(game?.kickoff)).filter(at=>at>now);
        const expiresAt = Math.min(number(input.gamesUpdatedAt)+90000, number(policy.activationDeadlineMs) ?? Infinity, ...kickoffs);
        const preview={ status:candidates.length ? 'ready':'empty', reason:null, week, candidates, expiresAt };
        if (candidates.length) {
            const inputs={...input,vacancy:candidates.some(c=>!c.displaced)};
            taxiProofs.set(preview,{access:proof,inputs,state:taxiInputs(league,roster,inputs,week),
                submitted:JSON.stringify((input.platformStarters ?? roster.starters).map(String))});
        }
        return preview;
    }

    function evaluate(input) { return compareLineup(input, false); }
    function evaluateTaxi(input) { return compareLineup(input, true); }
    function compareLineup(input = {}, taxiOnly) {
        const args = { ...input, players: input.players || input.playersData || {}, basis: basisOf(input) };
        args.currentWeek = currentWeek(args);
        args.week = number(args.week) || args.currentWeek;
        const blocked = restrictions(args);
        if (blocked) return result(args, ...blocked);
        if (!Number.isInteger(args.week) || args.week < args.currentWeek || args.week > 18 || !(args.currentWeek >= 1 && args.currentWeek <= 18)) return result(args, 'unavailable', 'Choose the current week or an upcoming regular-season week.');
        if (args.basis !== 'projected' && !App.RosterLensBasis?.comparison) return result(args, 'unavailable', 'The current-season average comparison service has not loaded.');
        const now = number(args.now) ?? Date.now(), updated = number(args.gamesUpdatedAt);
        if (!Array.isArray(args.games) || !args.games.length || updated == null || updated > now || now - updated >= 90000
            || number(args.scheduleWeek) !== args.week || String(args.scheduleSeason) !== String(args.league.season)) return result(args, 'unavailable', 'Refresh the NFL schedule to verify this week’s player locks.');
        if (args.projectionsWeek != null && number(args.projectionsWeek) !== args.week || args.projectionsSeason != null && String(args.projectionsSeason) !== String(args.league.season)
            || args.week > args.currentWeek && args.basis !== 'average' && (number(args.projectionsWeek) !== args.week || String(args.projectionsSeason) !== String(args.league.season))) return result(args, 'unavailable', 'Projections for the selected week are unavailable.');
        if (!App.StartSit?.BENCH_SLOTS || !App.StartSit?.eligiblePlayer) return result(args,'unavailable','Lineup rules are still loading.');
        const slots = [];
        args.league.roster_positions.forEach(raw => {
            const name = normSlot(raw);
            if (!App.StartSit.BENCH_SLOTS.has(name)) slots.push({ index: slots.length, name, eligible: slotEligibility(name) || [] });
        });
        if (!slots.length) return result(args, 'unavailable', 'This league has no verified starting slots.');
        const starters = args.platformStarters ?? args.roster.starters;
        if (!Array.isArray(starters) || starters.length !== slots.length) return result(args, 'unavailable', 'Your submitted starting lineup is unavailable. Refresh your league.');
        const startIds = starters.map(pid => pid == null || !String(pid) || String(pid) === '0' ? null : String(pid));
        if (ids(startIds).length !== startIds.filter(Boolean).length) return result(args, 'unavailable', 'The submitted lineup contains duplicate players. Refresh your league.');
        // Keep promotions separate from ordinary swaps and automatic lineup plans.
        const taxi = taxiAdvice(args, slots, startIds, now);
        if (taxiOnly) return taxi;
        const owned = new Set(ids(args.roster.players)), reserved = new Set(ids([...(args.roster.reserve || []), ...(args.roster.ir || []), ...(args.roster.taxi || [])]));
        const used = new Set(ids(startIds)), locked = new Set(ids([...(args.roster.locked_players || []), ...(args.lockedPids || [])]));
        const candidates = [], diagnostics = { missing: 0, unknownLocks: 0, locked: 0, unsupportedSlots: 0, compared: 0 };
        const stateOf = pid => gameStatus(args.games.find(game => team(game.home) === team(args.players[pid]?.team) || team(game.away) === team(args.players[pid]?.team)), now);
        const movable = (pid, outgoing) => {
            if (!pid) return true;
            if (locked.has(pid)) { diagnostics.locked++; return false; }
            if (outgoing && statusOf(pid, args) === 'BYE') return true;
            const state = stateOf(pid);
            if (state === 'upcoming') return true;
            if (state === 'unknown') diagnostics.unknownLocks++; else diagnostics.locked++;
            return false;
        };
        const asset = (pid, value) => {
            const p = args.players[pid];
            return { pid, name: p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || pid,
                position: norm(p.position), team: p.team || null, projection: value.points, comparisonBasis: value.comparisonBasis,
                averageGames: value.averageGames ?? null, averageSeason: value.averageSeason ?? null, averageWindow: value.averageWindow ?? null, averageSource: value.averageSource ?? null, injuryStatus: statusOf(pid, args) || null };
        };
        slots.forEach(slot => {
            if (!slot.eligible.length) { diagnostics.unsupportedSlots++; return; }
            const outgoingPid = startIds[slot.index], outgoingPlayer = args.players[outgoingPid];
            if (outgoingPid && (!owned.has(outgoingPid) || !outgoingPlayer?.position || reserved.has(outgoingPid))) { diagnostics.missing++; return; }
            if (!movable(outgoingPid, true)) return;
            const status = outgoingPid ? statusOf(outgoingPid, args) : '', unavailable = OUT.has(status);
            const before = outgoingPid ? comparison(outgoingPid, args) : { points: 0, available: true, comparisonBasis: 'empty' };
            // An absent baseline remains unknown, including for confirmed Out.
            if (unavailable) { before.points = null; before.available = false; }
            if (outgoingPid && !unavailable && !before.available) { diagnostics.missing++; return; }
            for (const incomingPid of owned) {
                if (used.has(incomingPid) || reserved.has(incomingPid)) continue;
                const player = args.players[incomingPid];
                if (!player?.position) { diagnostics.missing++; continue; }
                if (!eligiblePlayer(player, slot.eligible)) continue;
                if (OUT.has(statusOf(incomingPid, args))) continue;
                if (!movable(incomingPid, false)) continue;
                const after = comparison(incomingPid, args);
                if (!after.available) { diagnostics.missing++; continue; }
                diagnostics.compared++;
                const delta = before.points == null ? null : Math.round((after.points - before.points) * 100) / 100;
                if (!unavailable && !(delta > 0)) continue;
                const incoming = asset(incomingPid, after), outgoing = outgoingPid ? asset(outgoingPid, before) : null;
                const conditional = !!(before.conditional || after.conditional);
                const priority = !outgoingPid ? 30 : unavailable ? 20 : 10;
                const reason = !outgoingPid ? 'Fill the empty ' + slot.name.replace('_', ' ') + ' slot.'
                    : status === 'BYE' ? 'Replace a starter on bye this week.' : unavailable ? 'Replace an unavailable starter.'
                        : (delta > 0 ? '+' : '') + delta.toFixed(1) + (args.basis === 'projected' ? ' projected points this week.' : ' points on the selected comparison basis.');
                candidates.push({ id: [args.week, slot.index, outgoingPid || 'empty', incomingPid].join(':'), anchorPlayerId: outgoingPid || incomingPid,
                    incoming: [incoming], outgoing: outgoing ? [outgoing] : [], slotIndex: slot.index, slotName: slot.name,
                    weekly: { before: before.points, after: after.points, delta, status: delta == null ? 'unavailable' : 'ready', basis: args.basis, averageWindow: windowOf(args) },
                    reason, basis: args.basis, averageWindow: windowOf(args), conditional, conditionalLabel: conditional ? 'If they play' : null, priority,
                    handoff: { leagueId: idOf(args.league), season: args.league.season, rosterId: args.roster.roster_id, week: args.week,
                        slotIndex: slot.index, incomingPid, outgoingPid, basis: args.basis, averageWindow: windowOf(args), source: 'roster-lineup-lens' } });
            }
        });
        candidates.sort((a, b) => b.priority - a.priority || (b.weekly.delta ?? -Infinity) - (a.weekly.delta ?? -Infinity)
            || b.weekly.after - a.weekly.after || a.id.localeCompare(b.id));
        const recommendations = selectPlan(candidates);
        const incomplete = diagnostics.missing > 0 || diagnostics.unknownLocks > 0 || diagnostics.unsupportedSlots > 0;
        const reason = incomplete ? 'Some comparisons are unavailable because player data, forecasts or kickoff status are missing.'
            : candidates.length ? null : diagnostics.locked && !diagnostics.compared ? 'No eligible unlocked lineup changes remain this week.' : 'No better eligible bench replacement on the selected basis.';
        return result(args, candidates.length ? 'ready' : incomplete ? 'unavailable' : 'empty', reason,
            { candidates, recommendations, taxi, diagnostics, readiness: { weekly: candidates.length > 0 || diagnostics.compared > 0, complete: !incomplete },
                lineupSource: args.lineupSource || (args.platformStarters ? 'Submitted starters' : 'Roster starters') });
    }
    async function submittedLineup(args) {
        if (Array.isArray(args.platformStarters)) return args.platformStarters;
        const live = App.LeagueLiveScores;
        if (!live?.supported?.(args.league)) return args.roster?.starters;
        if (!live.createClient) return null;
        let state, unsubscribe;
        try {
            const client = live.createClient();
            unsubscribe = client.subscribe(args.league, args.week, value => { state = value; });
            await client.refresh(args.league, args.week);
            if (state?.status !== 'ready' || !Array.isArray(state.rows)) return null;
            if (args.week === args.currentWeek && live.submittedRoster)
                return live.submittedRoster(args.league, args.roster, state)?.starters ?? null;
            const rows = state.rows.filter(value => String(value?.roster_id) === String(args.roster.roster_id));
            if (rows.length !== 1 || live.interrupted?.(rows[0])) return null;
            return live.submittedLineup ? live.submittedLineup(rows[0],args.league)
                : Array.isArray(rows[0]?.starters) ? rows[0].starters : null;
        } catch (_) { return null; }
        finally { unsubscribe?.(); }
    }
    const hasBaseline = line => !!line && Object.entries(line).some(([key, value]) => !['gp', 'season', 'week', 'season_type', 'player_id', 'team_id'].includes(key) && number(value) != null && number(value) !== 0);
    // WeeklyProj has a single live cache and emits refresh events. A future
    // lens must not evict that cache or trigger a current/future refresh loop.
    const futureProviders = new Map();
    async function futureProvider(args) {
        const key = String(args.league.season) + '|' + args.week, cached = futureProviders.get(key);
        if (cached && Date.now() - cached.at < 300000) return cached.promise;
        const fetcher = args.fetcher || root.fetch;
        if (typeof fetcher !== 'function') return null;
        const promise = Promise.resolve().then(() => fetcher('https://api.sleeper.app/v1/projections/nfl/regular/'
            + encodeURIComponent(args.league.season) + '/' + args.week))
            .then(response => response?.ok ? response.json() : null)
            .then(value => value && typeof value === 'object' && !Array.isArray(value) ? value : null)
            .catch(() => { futureProviders.delete(key); return null; });
        futureProviders.set(key, { at: Date.now(), promise });
        if (futureProviders.size > 6) futureProviders.delete(futureProviders.keys().next().value);
        return promise;
    }
    async function load(input) {
        let args = { ...input, league: input.league || {}, basis: basisOf(input), players: input.players || input.playersData || root.S?.players || {} };
        args.currentWeek = currentWeek(args); args.week = number(args.week) || args.currentWeek;
        const blocked = restrictions(args);
        if (blocked) return result(args, ...blocked);
        const initialAccount = account({}), initialScope = scope(args), state = root.S || {};
        const current = idOf(args.league) === String(state.currentLeagueId || '');
        const changed = () => account({}) !== initialAccount || scope(args) !== initialScope || current && String(root.S?.currentLeagueId || '') !== idOf(args.league);
        const fetchStats = async season => typeof root.fetchSeasonStats === 'function' ? root.fetchSeasonStats(String(season)).catch(() => ({})) : {};
        const [stats, prior, provider, games, starters] = await Promise.all([
            args.statsData ?? (current && state.statsData ? state.statsData : fetchStats(args.league.season)),
            args.priorData ?? args.priorStatsData ?? (current && state.priorData ? state.priorData : fetchStats(Number(args.league.season) - 1)),
            args.projectionsByPid || args.basis === 'average' ? null : args.week > args.currentWeek ? futureProvider(args)
                : Promise.resolve(App.WeeklyProj?.ensureWeekProjections?.(args.week, { season: args.league.season })).catch(() => null),
            args.games ? args.games : Promise.resolve(App.NflContext?.loadScores?.(args.week, args.league.season, 2)).catch(() => []),
            submittedLineup(args),
        ]);
        if (changed()) return result(args, 'unavailable', 'League or account changed. Open the lens again.');
        args.statsData = stats || {}; args.priorData = prior || {};
        args.projectionsData = args.projectionsData || (current ? state.projectionsData : null);
        if (!args.games) { args.games = games || []; args.gamesUpdatedAt = Date.now(); args.scheduleWeek = args.week; args.scheduleSeason = args.league.season; }
        // Future matchup feeds often have no submitted lineup yet. The current
        // roster is an explicit planning baseline, never presented as submitted.
        args.platformStarters = starters || (args.week > args.currentWeek ? args.roster.starters : null);
        args.lineupSource = starters ? 'Submitted starters' : args.week > args.currentWeek ? 'Current starters for future-week planning' : 'Submitted lineup unavailable';
        if (!args.platformStarters) return result(args, 'unavailable', 'Your submitted starting lineup could not be refreshed.');
        if (args.basis !== 'projected') args = await (App.RosterLensBasis?.prepare?.(args) || args);
        if (changed()) return result(args, 'unavailable', 'League or account changed. Open the lens again.');
        if (!args.projectionsByPid) {
            args.projectionsByPid = {};
            if (args.basis !== 'average') ids(args.roster.players).forEach(pid => {
                const published = hasBaseline(provider?.[pid]);
                // No prior/current-week cache is substituted for a future week.
                if (args.week > args.currentWeek && !published) return;
                if (!published && !(number(args.statsData[pid]?.gp) > 0 && hasBaseline(args.statsData[pid])) && !(number(args.priorData[pid]?.gp) > 0 && hasBaseline(args.priorData[pid])) && !hasBaseline(args.projectionsData?.[pid])) return;
                try {
                    const projection = App.WeeklyProj?.projectPlayer?.(pid, { playersData: args.players, statsData: args.statsData, priorData: args.priorData,
                        projectionsData: args.projectionsData, providerProjections: provider || {}, scoring: args.league.scoring_settings,
                        leagueId: idOf(args.league), season: args.league.season, week: args.week });
                    if (projection) args.projectionsByPid[pid] = projection;
                } catch (_) { /* No invented point value on projection failure. */ }
            });
            args.projectionsWeek = args.week; args.projectionsSeason = args.league.season;
        }
        return evaluate(args);
    }
    const api = { evaluate, evaluateTaxi, currentTaxi, taxiEvidence, load, scope, normSlot, slotEligibility, eligiblePlayer, selectPlan };
    App.RosterLineupLens = api;
    root.WR = root.WR || {}; root.WR.RosterLineupLens = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
