/* global module */
// Read-only acquisition scenarios for My Roster. Every offer is a hypothesis;
// nothing here saves GM strategy, changes a roster, or submits a transaction.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const VERSION = 'roster-trade-lens-v2';
    const BENCH = new Set(['BN', 'BE', 'BENCH', 'IR', 'TAXI', 'RES', 'RESERVE']);
    const OUT = new Set(['OUT', 'IR', 'PUP', 'SUS', 'NA', 'DNP', 'BYE', 'COV', 'FA']);
    const str = x => String(x == null ? '' : x);
    const num = x => x == null || typeof x === 'string' && !x.trim() || typeof x === 'boolean' || !Number.isFinite(Number(x)) ? null : Number(x);
    const round = x => Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
    const ids = r => (Array.isArray(r?.players) ? r.players : []).map(str);
    const lockedRoster = roster => App.LeagueSkin?.rosterLocked?.(roster)
        ?? [roster?.locked,roster?.settings?.locked].some(value=>['true','1'].includes(str(value).trim().toLowerCase()));
    const active = r => { const excluded = new Set([...(r?.reserve || []), ...(r?.ir || []), ...(r?.taxi || [])].map(str)); return ids(r).filter(id => !excluded.has(id)); };
    const set = x => new Set(x && typeof x !== 'string' && typeof x[Symbol.iterator] === 'function' ? Array.from(x, str) : []);
    const unavailable = reason => ({ status: 'unavailable', reason, before: null, after: null, delta: null });
    const hash = value => { let h = 2166136261; for (const c of value) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0).toString(36); };
    const position = p => App.normPos ? App.normPos(p?.position) : App.RosterLensBasis?.position?.(p?.position) || App.StartSit?.normSlot(p?.position || '');
    const name = p => p?.full_name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Player';
    const basisOf = opts => App.RosterLensBasis?.normalize?.(opts.basis) || (['average', 'idp-average'].includes(opts.basis) ? opts.basis : 'projected');
    const windowOf = opts => App.RosterLensBasis?.normalizeWindow?.(opts.averageWindow) || 'season';
    function skinFor(opts) {
        if (opts.skin || opts.leagueSkin) return opts.skin || opts.leagueSkin;
        return App.LeagueSkin?.resolve?.({ league: opts.league, rosters: opts.rosters || opts.league?.rosters }) || {};
    }
    function contextFor(opts) {
        const league = opts.league || {}, rosters = opts.rosters || league.rosters || [];
        const revision = hash(JSON.stringify([league.scoring_settings,league.roster_positions,league.settings,league.locked_players,
            league.protected_players,league.status,rosters.map(r => [str(r.roster_id), str(r.owner_id), ids(r).sort(), lockedRoster(r), r.settings?.waiver_budget, r.settings?.waiver_budget_used,
            (r.reserve || []).map(str).sort(), (r.ir || []).map(str).sort(), (r.taxi || []).map(str).sort(), (r.keepers || []).map(str).sort(),
            (r.locked_players || []).map(str).sort(), (r.protected_players || []).map(str).sort()]).sort((a, b) => a[0].localeCompare(b[0]))]));
        return { accountKey: str(opts.accountKey || opts.userId), platform: str(opts.platform || league._platform ||
            (league._mfl ? 'mfl' : league._espn ? 'espn' : league._yahoo ? 'yahoo' : 'sleeper')),
        leagueId: str(league.league_id || league.id), season: str(league.season), myRosterId: str(opts.roster?.roster_id), basis: basisOf(opts), averageWindow: windowOf(opts), revision };
    }
    function scopeFor(context) { return [VERSION, context.accountKey, context.platform, context.leagueId, context.season, context.myRosterId, context.basis || 'projected', ...(context.basis === 'projected' ? [] : [context.averageWindow || 'season']), context.revision].join('|'); }
    function strategyFor(opts, type) {
        const fx = opts.gm || root.WR?.GmMode?.effects?.(opts.league?.league_id || opts.league?.id) || {};
        const raw = fx.strategy || fx;
        const saved = fx.hasStrategy === true || !!(fx.strategy && fx.strategy.mode);
        const canonical = root.WR?.GmMode?.normalize || (v => ['rebuild', 'compete', 'win_now', 'custom'].includes(v) ? v : 'compete');
        const savedMode = canonical(fx.mode || raw.mode);
        const explored = ['rebuild', 'compete', 'win_now'].includes(opts.exploreMode) ? opts.exploreMode : null;
        const mode = type === 'redraft' ? 'win_now' : explored || savedMode;
        const labels = { rebuild: 'Rebuild', compete: 'Compete', win_now: 'Win now', custom: 'Custom' };
        return { mode, savedMode, label: labels[mode], savedLabel: labels[savedMode],
            source: saved ? 'saved' : 'default', exploreMode: explored,
            acceptanceFloor: Math.max(55, Math.min(90, num(fx.acceptanceFloor) ?? num(raw.acceptanceFloor) ?? 75)), untouchable: set(fx.untouchable || raw.untouchable || raw.untouchables),
            targetPositions: set(fx.targetPositions || raw.targetPositions), sellPositions: set(fx.sellPositions || raw.sellPositions),
            sellRules: fx.sellRules || raw.sellRules || [],
            maxOverpayPct: num(fx.maxOverpayPct) ?? (mode === 'win_now' ? 0.20 : mode === 'rebuild' ? 0.07 : 0.12) };
    }
    function protectedFor(roster, opts, strategy) {
        const own = str(roster.roster_id) === str(opts.personalRosterId ?? opts.roster?.roster_id);
        const protectedIds = set([...(opts.league?.locked_players || []), ...(opts.league?.protected_players || []), ...(roster.keepers || []), ...(roster.locked_players || []), ...(roster.protected_players || []),
            ...(roster.reserve || []), ...(roster.ir || []), ...(roster.taxi || []), ...(opts.protectedByRosterId?.[str(roster.roster_id)] || []),
            ...(own ? [...(strategy?.untouchable || []), ...(opts.protectedPids || [])] : [])]);
        const tags = opts.playerTags || (str(root.S?.currentLeagueId) === str(opts.league?.league_id || opts.league?.id) ? root._playerTags : {}) || {};
        if (own) ids(roster).forEach(pid => { if (['untouchable', 'protected', 'keeper', 'locked', 'taxi'].includes(str(tags[pid]).toLowerCase())) protectedIds.add(pid); });
        return protectedIds;
    }
    function restriction(opts, skin, currentWeek) {
        const league = opts.league || {}, settings = league.settings || {}, provider = opts.provider || App.Platforms?.getForLeague?.(league), caps = provider?.capabilities || {};
        if (lockedRoster(opts.roster)) return ['disabled', 'This roster is locked.'];
        const permitted = App.LeagueSkin?.transactionAccess?.(league,caps)?.trades ??
            (!['1','true'].includes(str(settings.disable_trades).trim().toLowerCase())
                && ![settings.trades_enabled,settings.tradesEnabled,settings.allow_trades,caps.hasTrades,caps.supportsTrades,caps.canTrade]
                    .some(value=>['0','false'].includes(str(value).trim().toLowerCase())));
        if (!permitted || skin.features?.showTrades === false || skin.showTrades === false || skin.type === 'chopped' || opts.canTrade === false) return ['disabled', 'Trading is disabled for this league.'];
        if (num(settings.trade_deadline) > 0 && currentWeek != null && currentWeek > Number(settings.trade_deadline)) return ['disabled', 'The league trade deadline has passed.'];
        if ([league.status, skin.phase, skin.state?.phase].some(p=>['complete', 'pre_draft', 'drafting'].includes(p))) return ['disabled', 'Trade comparisons resume when this league is in season.'];
        if (!opts.manual && typeof root.wrIsPro === 'function' && !root.wrIsPro()) return ['disabled', 'Roster trade recommendations are included with Pro.'];
        const user = str(opts.userId), roster = opts.roster || {};
        if (user && roster.owner_id != null && user !== str(roster.owner_id) && !(roster.co_owners || []).map(str).includes(user)
            && !(league._mflFranchiseId != null && str(league._mflFranchiseId) === str(roster.roster_id))) return ['disabled', 'Open My Roster to compare your own trade moves.'];
        return null;
    }
    function sellPriority(asset, strategy) {
        if (strategy.sellPositions.has(asset.pos)) return true;
        return strategy.sellRules.some(rule => {
            let parsed = rule;
            try { if (typeof root.GMStrategy?.parseSellRule === 'function') parsed = root.GMStrategy.parseSellRule(rule); } catch (_) { return false; }
            return parsed && typeof parsed === 'object' && str(parsed.pos).toUpperCase() === asset.pos
                && (num(parsed.ageAbove) == null || asset.age != null && asset.age >= Number(parsed.ageAbove));
        });
    }
    function rules(league) {
        const SS = App.StartSit, raw = league.roster_positions;
        if (!SS?.optimalLineupWeekly || !SS.BASE_POSITIONS || !Array.isArray(raw) || !raw.length) return { reason: 'The legal lineup rules have not loaded.' };
        const normalized = raw.map(SS.normSlot);
        if (normalized.some(slot => !BENCH.has(slot) && !SS.slotEligibility(slot))) return { reason: 'The league has a starting slot this preview cannot evaluate.' };
        if (!normalized.some(slot => !BENCH.has(slot))) return { reason: 'The league has no verified starting slots.' };
        return { capacity: normalized.filter(slot => !['IR', 'TAXI', 'RES', 'RESERVE'].includes(slot)).length };
    }
    function projectionRow(pid,projections,players) {
        const p=projections?.[pid], info=players[pid];
        return {pid:str(pid),pos:position(info),position:info?.position,fantasy_positions:info?.fantasy_positions,
            available:p?.available===true,pts:num(p?.points?.median)};
    }
    function projectLineup(roster, projections, players, league) {
        const missing = [], pool = active(roster).map(pid => {
            const p=projections?.[pid], row=projectionRow(pid,projections,players);
            const knownOut=OUT.has(str(p?.injuryStatus).toUpperCase());
            if (!players[pid] || !App.StartSit.BASE_POSITIONS.has(row.pos) || !p || !knownOut && (row.pts==null || !p.statLine?.median)) missing.push(pid);
            return row;
        });
        if (missing.length) return { ...unavailable('Some active players have no usable league-scored projection.'), missingPlayerIds: missing };
        const optimal = App.StartSit.optimalLineupWeekly(pool, league.roster_positions);
        return { status: 'ready', points: optimal.total, starters: optimal.starters, unfilled: optimal.slots.filter(slot => !slot.pid).length };
    }
    function move(roster, outgoing, incoming) {
        return { ...roster, players: ids(roster).filter(id => !outgoing.includes(id)).concat(incoming),
            ir: (roster.ir || []).map(str).filter(id => !outgoing.includes(id)), reserve: (roster.reserve || []).map(str).filter(id => !outgoing.includes(id)), taxi: (roster.taxi || []).map(str).filter(id => !outgoing.includes(id)) };
    }
    function assessmentFor(roster, opts) {
        const supplied = opts.assessmentsByRosterId?.[str(roster.roster_id)] || (opts.assessments || []).find?.(a => str(a.rosterId) === str(roster.roster_id));
        if (supplied) return supplied;
        const lid = str(opts.league.league_id || opts.league.id);
        if (App.LI_LOADED && str(App.LI?.sourceLeagueId) === lid) {
            // team-assess.js is part of WR_SHARED_FILES, loaded eagerly before
            // any tab. Prefer its App API; never depend on trade-calc mounting.
            const assessor = App.assessTeamFromGlobal || root.assessTeamFromGlobal;
            const globalsMatch = str(root.S?.currentLeagueId) === lid && Array.isArray(root.S?.rosters)
                && contextFor({ ...opts, rosters: root.S.rosters }).revision === contextFor(opts).revision;
            if (globalsMatch && typeof assessor === 'function') {
                try { return assessor(roster.roster_id); } catch (_) { /* no unscoped fallback */ }
            }
            const playerStats = opts.playerStats || (globalsMatch ? root.S?.playerStats : null);
            if (playerStats && Object.keys(playerStats).length && typeof App.assessAllTeams === 'function') {
                try { return App.assessAllTeams(opts.rosters || opts.league.rosters, opts.players || opts.playersData, playerStats, opts.league, opts.league.users || [],
                    opts.tradedPicks || (globalsMatch ? root.S?.tradedPicks : []) || []).find(a => str(a.rosterId) === str(roster.roster_id)) || null; } catch (_) { /* unavailable is explicit */ }
            }
        }
        return null;
    }
    function directionFor(assessment, type, partnerWeekly) {
        if (type === 'redraft') return { label: partnerWeekly.status === 'ready' && partnerWeekly.delta > 0 ? 'Current-season lineup fit' : 'Current-season value swap', source: 'inferred',
            reason: partnerWeekly.status === 'ready' ? (partnerWeekly.basis === 'average' ? 'Their average-lineup benchmark changes by ' : partnerWeekly.basis === 'idp-average' ? 'Their mixed-basis lineup changes by ' : 'Their projected lineup changes by ') + (partnerWeekly.delta > 0 ? '+' : '') + partnerWeekly.delta + ' points.' : 'Their lineup comparison is unavailable.' };
        const tier = str(assessment?.tier).toUpperCase();
        if (tier === 'REBUILDING') return { label: 'Rebuilding profile', source: 'inferred', reason: 'Inferred from the current roster assessment; this is not their saved GM plan.' };
        if (tier === 'ELITE' || tier === 'CONTENDER') return { label: 'Competing profile', source: 'inferred', reason: 'Inferred from the current roster assessment; this is not their saved GM plan.' };
        return { label: 'Direction unknown', source: 'unavailable', reason: 'No verified strategy has been supplied by this manager.' };
    }
    function weeklyComparison(before, after, week) {
        if (before.status !== 'ready' || after.status !== 'ready') return { ...unavailable(after.reason || before.reason), week };
        return { status: 'ready', week, before: before.points, after: after.points, delta: round(after.points - before.points),
            beforeStarters: before.starters, afterStarters: after.starters, openSlotsBefore: before.unfilled, openSlotsAfter: after.unfilled };
    }
    function valueMapFor(opts, type, players) {
        if (opts.valuesByPid && typeof opts.valuesByPid === 'object') return opts.valuesByPid;
        const lid = str(opts.league.league_id || opts.league.id), PV = App.PlayerValue;
        if (!PV?.getValue) return {};
        const ros = PV.rosState?.(), week = num(opts.currentWeek) ?? num(App.WeeklyProj?.currentWeek?.()) ?? num(root.S?.currentWeek);
        const ready = type === 'redraft' ? str(ros?.leagueId) === lid && num(ros?.week) === week && (ros?.season == null || str(ros.season) === str(opts.league.season)) && str(root.S?.currentLeagueId) === lid
            : App.LI_LOADED && str(App.LI?.sourceLeagueId) === lid;
        if (!ready) return {};
        return Object.fromEntries(Object.keys(players).map(pid => [pid, PV.getValue(pid, { league:opts.league,week,skin: opts.skin || opts.leagueSkin || { type } })]));
    }
    // All recommendation surfaces compare the same two post-trade rosters.
    // The manual calculator can inspect a rejected package without recommending it.
    function integrity(opts, skin, currentWeek) {
        const league=opts.league || {}, rosters=opts.rosters || league.rosters || [], roster=opts.roster;
        const rulesError=rules(league).reason;
        if (rulesError) return rulesError;
        const id=str(league.league_id || league.id), season=str(league.season);
        const check=App.RecommendationEligibility?.check({...league,rosters},roster,'trade');
        if (check && !check.ok) return check.reason;
        const block=restriction(opts,skin,currentWeek);
        if (block) return block[1];
        if (!['redraft','keeper','dynasty'].includes(skin.type)) return 'Trade recommendations are unavailable for this format.';
        if (!id || !season || !roster || !rosters.length || !Number.isInteger(currentWeek) || currentWeek < 1 || currentWeek >= 18)
            return 'Current league, season and a full future scoring week are required.';
        const horizon=App.WeeklyProj?.decisionHorizon?.(league,{week:currentWeek,games:[]});
        const end=num(horizon?.endWeek) ?? num(league.settings?.playoff_end_week || league.settings?.end_week);
        if (basisOf(opts)!=='average' && (end>0 && (num(opts.week) ?? currentWeek+1)>end || root.S?.nflState?.season_type==='post'))
            return 'No full scoring week remains for a trade.';
        if (league.status === 'complete' || root.S?.nflState?.season && str(root.S.nflState.season)!==season)
            return 'Trade forecasts are unavailable for this season.';
        if (league._portfolioStale) return 'Refresh this league before comparing offers.';
        const scope=opts.valueScope;
        if (scope && (str(scope.leagueId)!==id || str(scope.season)!==season || scope.projectedYear || scope._projectedYear
            || scope.stale || scope.week!=null && num(scope.week)!==currentWeek)) return 'Check league, season and week for these values.';
        const snapshots=[league.rosters, ...(str(root.S?.currentLeagueId)===id ? [root.S?.rosters] : [])];
        for (const teams of snapshots) {
            if (!Array.isArray(teams) || teams===rosters) continue;
            if (contextFor({...opts,rosters:teams}).revision!==contextFor({...opts,rosters}).revision)
                return 'Roster snapshots disagree. Refresh the league.';
        }
        if (league.total_rosters != null && num(league.total_rosters)!==rosters.length) return 'Some league rosters are still loading.';
        if (!league.scoring_settings || !Object.keys(league.scoring_settings).length || Object.values(league.scoring_settings).some(v=>num(v)==null))
            return 'Complete scoring settings are required.';
        if (skin.type !== 'redraft') {
            const intel = opts.ownerIntel?.sourceLeagueId ? opts.ownerIntel : App.LI;
            if (intel && (intel._projectedYear || intel.sourceLeagueId && str(intel.sourceLeagueId)!==id
                || intel.season && str(intel.season)!==season || intel === App.LI && App.LI_LOADED === false)
                && !(opts.valuesByPid && opts.valueScope?.leagueId === id && str(opts.valueScope.season)===season && !opts.valueScope.projectedYear))
                return 'Refresh current league prices before comparing offers.';
        }
        const seen=new Set(), teams=new Set();
        for (const r of rosters) {
            if (!r || r.roster_id == null || teams.has(str(r.roster_id)) || !Array.isArray(r.players)) return 'Complete team rosters are required.';
            teams.add(str(r.roster_id));
            const seats=ids(r);
            if (new Set(seats).size !== seats.length) return 'Duplicate player on a team.';
            for (const pid of new Set([...seats,...(r.reserve || []),...(r.ir || []),...(r.taxi || [])].map(str))) {
                if (!pid || seen.has(pid)) return 'Unique player ownership is required.';
                seen.add(pid);
            }
        }
        return null;
    }
    function forecast(opts,week) {
        const players=opts.players || opts.playersData || {}, league=opts.league || {};
        if (basisOf(opts)!=='projected') return App.RosterLensBasis?.adapt?.({...opts,players}) || {};
        const all = opts.projectionsByPid || {};
        const pool = {};
        const ctx={playersData:players, statsData:opts.statsData || {}, priorData:opts.priorData || opts.priorStatsData || {},
            leagueId:league.league_id || league.id, season:league.season, week, scoring:league.scoring_settings || {},
            providerProjections:opts.providerProjections, projectionsData:opts.projectionsData};
        for (const r of opts.rosters || league.rosters || []) for (const pid of active(r)) {
            if (Object.hasOwn(pool,pid)) continue;
            let raw=all[pid];
            if (!opts.projectionsByPid && opts.useLiveProjections) {
                try { raw=App.WeeklyProj?.projectPlayer?.(pid,ctx); } catch (_) { raw=null; }
            }
            const p=players[pid];
            if (raw && (raw.leagueId!=null && str(raw.leagueId)!==str(ctx.leagueId) || raw.stale || raw.expired || raw.expiresAt!=null && Number(raw.expiresAt)<=Date.now()
                || raw.week != null && num(raw.week)!==week || raw.season && str(raw.season)!==str(league.season)
                || raw.scoringSupport?.supported === false
                || raw.available && !raw.conditionalParticipation && (p?.active===false || ['INACTIVE','RETIRED'].includes(str(p?.status).toUpperCase())
                    || OUT.has(str(p?.injury_status).toUpperCase()) && !raw.verifiedAvailability))) continue;
            pool[pid]=App.RosterForecastScenario?.adapt?.(raw) || raw;
        }
        return pool;
    }
    // The desk may outlive a player update. Record the *inputs* used for both
    // lineups, including bench replacements. This stays in memory only. The
    // check never requests a feed, persists the roster or touches the cache.
    function tradeInputs(league, roster, week, type) {
        const s=root.S || {}, wp=App.WeeklyProj, players=s.players || {};
        const end=type==='redraft' ? Math.max(week,wp?.decisionHorizon?.(league)?.endWeek || 17) : week;
        const ctx={playersData:players,statsData:s.statsData || {},priorData:s.priorData || {},
            projectionsData:s.projectionsData || {},scoring:league.scoring_settings || {},week,season:league.season,
            leagueId:league.league_id || league.id};
        const lines=active(roster).sort().map(pid=>{
            const p=players[pid] || {};
            const inputs=[];
            for (let w=week;w<=Math.min(18,end);w++) inputs.push(wp?.comparisonInputs?.(pid,p,w,league.season));
            // Pass an explicit provider map. The normal projection path can
            // initiate a fetch when a provider projection has expired.
            const raw=wp?.projectPlayer?.(pid,{...ctx,providerProjections:{[pid]:inputs[0]?.[0]}});
            return [pid,p.position,p.fantasy_positions,p.age,p.team,p.injury_status,p.status,p.active,p.bye_week,p.bye_season,
                p.full_name,p.first_name,p.last_name,ctx.statsData[pid],ctx.priorData[pid],ctx.projectionsData[pid],inputs,
                raw?.available,raw?.availabilityUnknown,raw?.injuryStatus,raw?.points?.median,raw?.conditionalPoints?.median,
                raw?.scoringSupport?.supported,raw?.statLine?.median,raw?.week,raw?.season,
                raw?.leagueId,raw?.stale,raw?.expired,raw?.expiresAt,raw?.expiresAt!=null && Number(raw.expiresAt)<=Date.now()];
        });
        return JSON.stringify([str(roster.roster_id),str(roster.owner_id),week,type,lines],(_key,value)=>
            value && typeof value==='object' && !Array.isArray(value)
                ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value);
    }
    // A compact render key makes silent feed mutations visible to the Finder
    // even when the provider has retained its existing player map.
    function deskKey(league, players, includeProjection=true) {
        const wp=App.WeeklyProj, s=root.S || {}, week=Number(wp?.currentWeek?.() ?? s.currentWeek)+1;
        const ctx={playersData:players,statsData:s.statsData || {},priorData:s.priorData || {},
            projectionsData:s.projectionsData || {},scoring:league.scoring_settings || {},week,season:league.season,
            leagueId:league.league_id || league.id};
        const signal=(pid,p)=>{
            if (!includeProjection || !Number.isInteger(week) || week>18) return null;
            try {
                const inputs=wp?.comparisonInputs?.(pid,p,week,league.season);
                const row=wp?.projectPlayer?.(pid,{...ctx,providerProjections:{[pid]:inputs?.[0]}});
                return [row?.leagueId,row?.season,row?.week,row?.stale,row?.expired,
                    row?.expiresAt!=null && Number(row.expiresAt)<=Date.now(),row?.scoringSupport?.supported,
                    row?.available,row?.injuryStatus,row?.availabilityUnknown,row?.points?.median,row?.conditionalPoints?.median,
                    !!row?.statLine?.median,inputs?.[0]];
            } catch (_) { return false; }
        };
        const snapshot=(league.rosters || []).map(r=>active(r).sort().map(pid=>{
            const p=players?.[pid] || {};
            return [pid,p.team,p.active,p.status,p.position,p.fantasy_positions,p.age,p.injury_status,p.bye_week,p.bye_season,
                root._playerTags?.[pid], App.LI?.playerScores?.[pid],signal(pid,p)];
        }));
        return hash(JSON.stringify([snapshot,league._portfolioStale,league._draftInventoryState,league._draftInventory,
            s.tradedPicks,s._mflFuturePicks,App.LI?.season,
            s.rosters && s.rosters!==league.rosters ? contextFor({league,rosters:s.rosters}).revision : null]));
    }
    function tradeSession(league,roster,type) {
        const state=root.S || {}, principal=App.AccountStorage?.owner?.();
        const leagueId=str(league.league_id || league.id);
        if (str(state.currentLeagueId)!==leagueId || App.AccountStorage?.owner && !principal ||
            state.season && str(state.season)!==str(league.season) ||
            state.nflState?.season && str(state.nflState.season)!==str(league.season) ||
            type!=='redraft' && App.LI?._projectedYear) return null;
        const active=state.leagues?.find(l=>str(l.league_id || l.id)===leagueId) || state.currentLeague;
        if (active && (str(active.league_id || active.id)!==leagueId || active.season && str(active.season)!==str(league.season))) return null;
        const currentWeek=num(App.WeeklyProj?.currentWeek?.()) ?? num(state.currentWeek);
        const skin=App.LeagueSkin?.build?.({league}) || skinFor({league});
        if (skin.type && skin.type!==type) return null;
        for (const entry of new Set([league,active].filter(Boolean))) {
            const data={...entry,rosters:entry.rosters || league.rosters};
            if (integrity({league:data,roster,currentWeek,week:currentWeek+1},skin.type ? skin : {...skin,type},currentWeek)) return null;
        }
        const revision=(entry,rosters)=>contextFor({league:entry,rosters,roster}).revision;
        const gm=root.WR?.GmMode?.effects?.(leagueId);
        return JSON.stringify([principal,state.platform,state.user?.user_id,state.myUserId,state.myRosterId,
            state.nflState?.season,state.nflState?.week,state.season,state.currentWeek,App.WeeklyProj?.currentWeek?.(),
            App.LI_LOADED,App.LI?.sourceLeagueId,App.LI?.season,App.LI?._projectedYear,App.LI?.builtAt,
            App.PlayerValue?.rosState?.()?.calculatedAt,gm?.mode,[...(gm?.untouchable || [])].sort(),
            revision(league,league.rosters),revision(league,state.rosters || league.rosters),
            active && revision(active,active.rosters || league.rosters),active?._portfolioStale]);
    }
    function atRisk(players, league, roster, removed, added) {
        const before=active(roster), after=before.filter(pid=>!removed.includes(pid)).concat(added);
        const roles=pid => [players[pid]?.position,...(players[pid]?.fantasy_positions || [])].map(App.StartSit.normSlot);
        const qb=pid=>roles(pid).includes('QB');
        const specialist=pid=>['K','DEF'].includes(position(players[pid]));
        if (added.length && added.every(specialist) && removed.some(pid=>qb(pid) || !specialist(pid)))
            return 'A specialist would cost a non-specialist player.';
        const slots=league.roster_positions.map(App.StartSit.normSlot).filter(s=>!BENCH.has(s));
        const qbSeats=slots.filter(s=>App.StartSit.slotEligibility(s)?.includes('QB')).length;
        if (qbSeats && after.filter(qb).length < Math.min(qbSeats+1,before.filter(qb).length))
            return 'The package would cut into required quarterback depth.';
        // A convenient bye or injury this week cannot excuse a permanent hole.
        const coverage=pool=>App.StartSit.optimalLineupWeekly(pool.map(pid=>({pid,pos:position(players[pid]),position:players[pid]?.position,
            fantasy_positions:players[pid]?.fantasy_positions,available:true,pts:0})),slots).starters.length;
        if (coverage(after)<coverage(before)) return 'The package would leave an additional unfilled starting position.';
        return null;
    }
    const signed = n => (n>0?'+':'')+n.toLocaleString(undefined,{maximumFractionDigits:2});
    function lineupReason(impact,players,basis) {
        if (impact.status!=='ready') return impact.reason;
        const was=new Set(impact.beforeStarters.map(p=>str(p.pid)));
        const now=new Set(impact.afterStarters.map(p=>str(p.pid)));
        const list=ids=>ids.map(pid=>name(players[pid])).join(', ');
        const inNames=list([...now].filter(id=>!was.has(id))), outNames=list([...was].filter(id=>!now.has(id)));
        const unit=basis==='projected' ? 'W'+impact.week : basis==='average'?'Avg':'Mixed';
        const shift=inNames && outNames ? inNames+' for '+outNames : inNames ? inNames+' starts' : outNames ? outNames+' leaves' : '';
        return unit+' '+signed(impact.delta)+' pts'+(shift ? ' · '+shift : '');
    }
    function scoutFor(opts,partner,assessment) {
        const league=opts.league, id=str(league.league_id || league.id);
        const owner=(league.users || []).find(u=>str(u.user_id)===str(partner.owner_id));
        const name=owner?.display_name || partner.metadata?.team_name || 'Team '+partner.roster_id;
        const scoped=x=>x && str(x.sourceLeagueId)===id && (!x.season || str(x.season)===str(league.season)) && !x._projectedYear;
        const intel=scoped(opts.ownerIntel) ? opts.ownerIntel : App.LI_LOADED && scoped(App.LI) ? App.LI : {};
        const savedDna=opts.ownerScoutingScope===id+':'+league.season ? opts.savedOwnerDna?.[str(partner.owner_id)] : null;
        const scouting=App.OwnerScouting?.read?.({roster:partner,assessment:assessment || {},league,intel,ownerName:name,savedDna});
        return {name,scouting};
    }
    // Interest is a comparative score. Only the exact package, verified
    // starter changes and the partner's history can move it. Saved thresholds
    // and the user's chosen team strategy affect filtering, never this score.
    function termScore({opts,partner,assessment,mine,scouting,give,receive,weekly,other,terms,ages}) {
        const engine=App.TradeEngine, tradeCount=num(scouting?.tradeCount) || 0;
        const dna=(tradeCount>=3 || scouting?.source==='saved') && scouting?.key || 'NONE';
        const posture=engine?.calcOwnerPosture?.(assessment,dna) || {key:'UNKNOWN',label:'Unknown'};
        const credits=[], add=(name,impact,desc)=>credits.push({name,impact,type:impact>0?'BONUS':'TAX',desc});
        const needs=new Set((assessment?.needs || []).map(n=>n?.pos || n));
        const starters=new Set((other?.afterStarters || []).map(p=>str(p.pid)));
        const fit=terms.givePlayers.find(p=>starters.has(str(p.pid)) && needs.has(p.pos));
        if (other?.delta > .1) {
            add('Starter gain',6+Math.min(12,Math.round(3*other.delta)),signed(other.delta)+' lineup points for the partner.');
            if (fit) add('Need fulfillment',4,fit.name+' starts at a position of need.');
            if (weekly.delta > .1) add('Both lineups improve',4,'Both teams gain starter points.');
        } else if (other?.delta < -.1) add('Starter cost',-Math.min(18,Math.round(-2*other.delta)),signed(other.delta)+' points for the partner.');
        if (opts.skin?.type!=='redraft' && str(assessment?.tier).toUpperCase()==='REBUILDING' && (ages<=-3 || terms.givePicks.length>terms.receivePicks.length)) {
            add('Rebuild fit',10,ages<=-3?'Younger player return.':'Additional draft capital.');
        }
        const grudge=engine?.calcGrudgeTax?.(opts.roster.owner_id,partner.owner_id,
            opts.grudges || (str(root.S?.currentLeagueId)===str(opts.league.league_id || opts.league.id) ? root._tcGrudges || [] : []),dna) || {total:0,entries:[]};
        const taxes=[...credits];
        if (grudge.total) taxes.push({name:'Recent negotiations',impact:grudge.total});
        const pieces=terms.givePlayers.length+terms.receivePlayers.length+terms.givePicks.length+terms.receivePicks.length;
        const base=num(engine?.calcAcceptanceLikelihood?.(give,receive,dna,taxes,mine,assessment,{totalPieces:pieces}));
        const behaviorProfile=tradeCount>=3 ? scouting?.behavior || null : null;
        const behaviorFit=behaviorProfile && App.Intelligence?.evaluateBehaviorTradeFit?.({behaviorProfile,...terms,userGain:receive-give});
        const adjustment=Math.max(-8,Math.min(8,num(behaviorFit?.acceptanceDelta) || 0));
        const likelihood=base==null ? null : Math.round(Math.max(5,Math.min(95,base+adjustment)));
        return {likelihood,dna,posture,credits,grudge,behaviorFit,behaviorProfile,adjustment,need:fit?.pos || null};
    }
    function createReview(options) {
        const roster=options.roster, league=options.league, rosters=options.rosters || league.rosters || [];
        const players=options.players || options.playersData || {}, skin=skinFor(options), type=skin.type;
        const currentWeek=num(options.currentWeek) ?? num(App.WeeklyProj?.currentWeek?.()) ?? num(root.S?.currentWeek);
        const week=num(options.week) ?? currentWeek+1;
        const opts={...options,league,rosters,roster,players,skin,currentWeek,week};
        const basis=basisOf(opts), strategy=strategyFor(opts,type), capacity=rules(league).capacity;
        const restrictionReason=integrity(opts,skin,currentWeek) || (!Number.isInteger(week) || week<=currentWeek || week>18 ? 'No full scoring week remains for a trade.' : null);
        const reject=reason=>({ok:false,reason,recommended:false});
        if (restrictionReason) return {reason:restrictionReason,compare:()=>reject(restrictionReason)};
        const projections=options.forecasts || forecast(opts,week);
        const includeScouting=typeof root.wrIsPro!=='function' || root.wrIsPro();
        const books=new Map(), evidenceByRoster=new Map();
        function evidenceFor(partner) {
            const record=r=>{
                if (!evidenceByRoster.has(r)) evidenceByRoster.set(r,tradeInputs(league,r,week,type));
                return evidenceByRoster.get(r);
            };
            try {
                if (!evidenceByRoster.has('session')) evidenceByRoster.set('session',tradeSession(league,roster,type));
                return {week,session:evidenceByRoster.get('session'),mine:record(roster),partner:record(partner)};
            }
            catch (_) { return null; }
        }
        function book(r) {
            if (books.has(r)) return books.get(r);
            const owner=assessmentFor(r,opts);
            const info={before:projectLineup(r,projections,players,league),protectedIds:protectedFor(r,opts,strategy),
                assessment:owner,activeIds:new Set(active(r)),...(r===roster || !includeScouting ? {} : scoutFor(opts,r,owner))};
            books.set(r,info);
            return info;
        }
        const mine=book(roster);
        const projectionRows = new Map();
        function rowFor(id) {
            const pid=str(id);
            if (!projectionRows.has(pid)) projectionRows.set(pid,projectionRow(pid,projections,players));
            return projectionRows.get(pid);
        }
        // A full roster can make a consolidation impossible. Examine balanced
        // two-player exchanges only when they improve both starting lineups.
        // First prove each pair can help even with no release. A replacement
        // cannot beat that bound on a full lineup, including FLEX and IDP.
        function pairs(partner, ourAssets, theirAssets, filter={}) {
            if (!App.StartSit.swapTotals || !partner || lockedRoster(partner) || !rosters.includes(partner)) return [];
            const other=book(partner);
            if (![mine,other].every(b=>b.before.status==='ready')) return [];
            for (const b of [mine,other]) {
                b.swap ??= App.StartSit.swapTotals([...b.activeIds].map(rowFor),league.roster_positions);
            }
            const options=(assets,from,to,focus)=>{
                const list=assets.filter(x=>from.activeIds.has(str(x.pid)) && !from.protectedIds.has(str(x.pid))
                    && x.value>0 && rowFor(x.pid).available && !['K','DEF'].includes(position(players[x.pid])));
                const groups=[];
                for (let i=0;i<list.length;i++) for (let j=i+1;j<list.length;j++) {
                    const a=list[i], b=list[j];
                    if (focus && !focus.has(str(a.pid)) && !focus.has(str(b.pid))) continue;
                    const terms=[a,b], rows=[rowFor(a.pid),rowFor(b.pid)];
                    const upper=to.swap([],rows);
                    if (!to.before.unfilled && round(upper.total-to.before.points)<=.1) continue;
                    groups.push({terms,rows,ids:[str(a.pid),str(b.pid)],total:a.value+b.value});
                }
                return groups.sort((a,b)=>a.total-b.total);
            };
            const give=options(ourAssets,mine,other,filter.give);
            if (!give.length) return [];
            const get=options(theirAssets,other,mine,filter.receive);
            const max=1+Math.min(.25, strategy.maxOverpayPct,filter.overpay ?? .25);
            const packages=[];
            let first=0;
            for (const a of give) {
                while (first<get.length && a.total>get[first].total*max) first++;
                for (let j=first;j<get.length;j++) {
                    const b=get[j];
                    if (a.total<.85*b.total) break;
                    const result=mine.swap(a.ids,b.rows);
                    const delta=round(result.total-mine.before.points);
                    if (delta<=.1 || result.count<mine.before.starters.length) continue;
                    const theirs=other.swap(b.ids,a.rows);
                    const partnerDelta=round(theirs.total-other.before.points);
                    if (partnerDelta<=.1 || theirs.count<other.before.starters.length) continue;
                    const score=delta+.6*Math.min(delta,partnerDelta)-5*Math.abs(1-a.total/b.total);
                    packages.push({givePlayers:a.terms,receivePlayers:b.terms,score,delta,partnerDelta});
                }
            }
            // Sort on measured returns. The caller can now check protections,
            // mutual value and season impact without any pre-valuation cap.
            return packages.sort((a,b)=>b.score-a.score);
        }
        function compare(input) {
            const partner=input.partnerRoster;
            if (!partner?.owner_id || !rosters.includes(partner) || str(partner.roster_id)===str(roster.roster_id)
                || str(partner.owner_id)===str(roster.owner_id)) return reject('Choose two different teams.');
            if (lockedRoster(partner) || lockedRoster(roster)) return reject('This roster is locked.');
            const theirs=book(partner);
            const {givePlayers=[],receivePlayers=[],givePicks=[],receivePicks=[],giveFaab=0,receiveFaab=0}=input;
            const policy=App.FaabPolicy;
            for (const [r,cash] of [[roster,giveFaab],[partner,receiveFaab]]) {
                if (cash===0) continue;
                const balance=policy?.read?.(league,r);
                if (giveFaab && receiveFaab || !balance || balance.disabled || policy.amount(cash)==null ||
                    balance.remaining==null || cash>balance.remaining) return reject('Check FAAB balances.');
            }
            const give=num(input.giveValue), receive=num(input.receiveValue);
            if (!(give>0 && receive>0)) return reject('Add priced assets to both sides.');
            const send=givePlayers.map(a=>str(a.pid)), get=receivePlayers.map(a=>str(a.pid));
            const ids=send.concat(get);
            if (new Set(ids).size!==ids.length || send.some(id=>!mine.activeIds.has(id)) || get.some(id=>!theirs.activeIds.has(id)))
                return reject('Check player ownership, IR and taxi assignments.');
            if (send.some(id=>mine.protectedIds.has(id)) || get.some(id=>theirs.protectedIds.has(id)))
                return reject('This package includes a protected or locked player.');
            if ([...givePlayers,...receivePlayers,...givePicks,...receivePicks].some(a=>num(a?.value)==null || a.value<=0))
                return reject('A current price is missing.');
            if (mine.activeIds.size-send.length+get.length>capacity || theirs.activeIds.size-get.length+send.length>capacity)
                return reject('A team would exceed its active roster limit.');
            const close=give>=receive*.85 && give<=receive*(1+Math.min(.25,strategy.maxOverpayPct));
            if (!close && !opts.manual) return reject('Outside the allowed price range.');
            if (mine.before.status!=='ready' || theirs.before.status!=='ready') return reject('Both rosters need verified projections.');
            const weekly=weeklyComparison(mine.before,projectLineup(move(roster,send,get),projections,players,league),week);
            const partnerWeekly=weeklyComparison(theirs.before,projectLineup(move(partner,get,send),projections,players,league),week);
            weekly.basis=basis;partnerWeekly.basis=basis;
            if ([weekly,partnerWeekly].some(w=>w.status!=='ready')) return reject('The post-trade lineups are incomplete.');
            if ([weekly,partnerWeekly].some(w=>w.openSlotsAfter>w.openSlotsBefore))
                return {...reject('The trade would leave an additional starting slot empty.'),weekly,partnerWeekly};
            const danger=atRisk(players,league,roster,send,get) || atRisk(players,league,partner,get,send);
            if (danger) return {...reject(danger),weekly,partnerWeekly};
            const mean=rows=>rows.length && rows.every(a=>num(a.age)>0) ? rows.reduce((n,a)=>n+Number(a.age),0)/rows.length : null;
            const agesA=mean(givePlayers), agesB=mean(receivePlayers);
            const ageDifference=agesA!=null && agesB!=null ? round(agesA-agesB) : null;
            const terms={givePlayers,receivePlayers,givePicks,receivePicks,giveFaab,receiveFaab};
            const interest=includeScouting && termScore({opts,partner,assessment:theirs.assessment,mine:mine.assessment,scouting:theirs.scouting,
                give,receive,weekly,other:partnerWeekly,terms,ages:ageDifference});
            const direction=directionFor(theirs.assessment,type,partnerWeekly);
            const oursNow=weekly.delta>.1, theirsNow=partnerWeekly.delta>.1;
            const draftDiff=givePicks.length-receivePicks.length;
            const myFuture=type!=='redraft' && (ageDifference>=3 || draftDiff<0) && receive>=give*.98;
            const theirFuture=type!=='redraft' && (ageDifference<=-3 || draftDiff>0) &&
                (direction.label==='Rebuilding profile' && give>=receive*.90 || give>=receive*1.03);
            const isPicks=givePicks.length+receivePicks.length>0;
            const ownGoal=strategy.mode==='rebuild' ? myFuture : oursNow || (isPicks && weekly.delta>=0 && receive>=give && draftDiff<0);
            const partnerGoal=theirsNow || theirFuture || (partnerWeekly.delta>=0 && give>=receive*1.02);
            const verified=type==='redraft' && input.season?.delta>0 && input.season?.partnerDelta>=0 && input.season?.partnerDelta!=null;
            const recommended=includeScouting && close && !(weekly.delta<0 && partnerWeekly.delta<0) &&
                (verified || (ownGoal && (partnerGoal || basis!=='projected')));
            // Terms, starters and their replacements may be priced only if
            // active. A questionable reserve outside both plans has no effect.
            const contingent=new Set(ids.filter(id=>projections[id]?.conditionalParticipation || projections[id]?.availabilityUnknown));
            for (const impact of [weekly, partnerWeekly]) {
                for (const row of [...impact.beforeStarters,...impact.afterStarters]) {
                    const p=projections[row.pid];
                    if (p?.conditionalParticipation || p?.availabilityUnknown) contingent.add(str(row.pid));
                }
            }
            const participationNotice=contingent.size ? 'Availability unconfirmed: '+[...contingent].map(id=>name(players[id])).join(', ')+'.' : null;
            const measured={conditionalParticipation:!!participationNotice,participationNotice,weekly,partnerWeekly,interest,ageDifference,agesA,agesB,direction,partnerName:theirs.name,scouting:theirs.scouting,
                myFuture,theirFuture,mutual:oursNow && theirsNow,close,partnerGoal,ownGoal};
            return {...measured,ok:true,recommended,reason:recommended ? null : !close ? 'Outside the allowed price range.'
                : !ownGoal ? 'No verified gain for your strategy.' : 'No verified return for the other team.',
                whyYou:lineupReason(weekly,players,basis),whyPartner:lineupReason(partnerWeekly,players,basis)};
        }
        return {compare,pairs,book,evidenceFor,projections,strategy,before:mine.before};
    }
    function rank(candidates, opts) {
        const mode = opts?.mode || 'compete';
        return [...candidates].sort((a, b) => {
            const score = c => (mode === 'rebuild' ? (c.futureFit?.ageDifference || 0) * 2 : (c.weekly.delta || 0) * 10)
                + Math.min(5, c.price.delta / Math.max(1, c.price.give) * 10) + (c.partnerWeekly?.delta > 0 ? 2 : 0)
                + (c.targetPriority ? 3 : 0) + (c.sellPriority ? 2 : 0) + (c.timelineFit?.matched ? 8 : 0) - (c.outgoing.length - 1);
            return (mode==='rebuild' ? 0 : Number(b.mutual)-Number(a.mutual)) || score(b) - score(a) || a.id.localeCompare(b.id);
        });
    }
    function build(opts) {
        opts = opts || {};
        const league = opts.league || {}, roster = opts.roster || {}, rosters = opts.rosters || league.rosters || [], players = opts.players || opts.playersData || {};
        const context = contextFor(opts), scope = scopeFor(context), skin = skinFor(opts), type = skin.type || 'unknown', strategy = strategyFor(opts, type);
        const currentWeek = num(opts.currentWeek) ?? num(App.WeeklyProj?.currentWeek?.()) ?? num(root.S?.currentWeek);
        const week = num(opts.week) ?? (currentWeek == null ? null : currentWeek + 1);
        const basis = basisOf(opts), basisLabel = App.RosterLensBasis?.describe?.(basis, windowOf(opts))?.label || ({ projected: 'Projected', average: 'Avg points', 'idp-average': 'IDP avg' })[basis];
        const base = { version: VERSION, scope, context, basis, basisLabel, averageWindow: windowOf(opts), inputRevision: opts.revision ?? null, strategy: { mode: strategy.mode, savedMode: strategy.savedMode, savedLabel: strategy.savedLabel, label: strategy.label, source: strategy.source, exploreMode: strategy.exploreMode, acceptanceFloor: strategy.acceptanceFloor },
            week, timing: week ? 'First full week after a trade · Week ' + week : 'Trade timing unavailable', candidates: [], before: null,
            notice: 'Possible packages, not agreed prices. One preview at a time; live rosters and your saved GM plan stay unchanged.' };
        const no = (status, reason) => ({ ...base, status, reason });
        const common = App.RecommendationEligibility?.check({ ...league, rosters }, roster, 'trade');
        if (common && !common.ok) return no('unavailable', common.reason);
        const blocked = restriction(opts, skin, currentWeek);
        if (blocked) return no(...blocked);
        if (!['dynasty', 'keeper', 'redraft'].includes(type)) return no('unavailable', 'This league format does not have verified trade-lens support yet.');
        if (!context.accountKey || !context.leagueId || !context.season || !context.myRosterId || !Array.isArray(roster.players)) return no('unavailable', 'The active account, league and roster must finish loading.');
        if (!Number.isInteger(week) || currentWeek == null || week <= currentWeek || week > 18) return no('unavailable', 'A full future NFL week is required for a trade preview.');
        if (!league.scoring_settings || !Object.keys(league.scoring_settings).length || Object.values(league.scoring_settings).some(v => num(v) == null)) return no('unavailable', 'Complete league scoring rules are required.');
        if (basis !== 'projected' && !App.RosterLensBasis) return no('unavailable', 'The current-season average comparison service has not loaded.');
        const si = rules(league);
        if (si.reason) return no('unavailable', si.reason);
        const live = rosters.find(r => str(r.roster_id) === context.myRosterId);
        if (!live || JSON.stringify([...ids(live)].sort()) !== JSON.stringify([...ids(roster)].sort()) || JSON.stringify(active(live).sort()) !== JSON.stringify(active(roster).sort()) || str(live.owner_id) !== str(roster.owner_id)) return no('unavailable', 'Your roster snapshot no longer matches the league. Refresh it first.');
        if (num(league.total_rosters) > rosters.length) return no('unavailable', 'Some league rosters are still loading.');
        const rosterState = App.getRosterDataState?.({ roster, currentLeague: league, rosters, leagueSkin: skin });
        if (rosterState && !rosterState.isUsable) return no('unavailable', rosterState.message || 'Your roster is not ready for a trade comparison.');
        const ownership = {};
        rosters.forEach(r => ids(r).forEach(pid => { ownership[pid] = (ownership[pid] || 0) + 1; }));
        if (rosters.some(r => !Array.isArray(r.players)) || new Set(rosters.map(r => str(r.roster_id))).size !== rosters.length || Object.values(ownership).some(count => count !== 1)) return no('unavailable', 'Complete league rosters with unique player ownership are required.');
        const exchange=createReview({...opts,roster,rosters,league,players,skin,week,currentWeek});
        if (exchange.reason) return no('unavailable',exchange.reason);
        const {projections,before}=exchange;
        if (before.status !== 'ready') return { ...no('unavailable', basis === 'projected' ? before.reason : 'Some active players lack verified current-season averages or required projections for this comparison.'), before };
        const values = valueMapFor({ ...opts, skin }, type, players);
        const asset = pid => ({ pid, id: pid, name: name(players[pid]), pos: position(players[pid]), team: players[pid]?.team || null,
            age: num(players[pid]?.age), value: num(typeof values[pid] === 'object' ? values[pid]?.value : values[pid]), projection: num(projections[pid]?.points?.median),
            comparisonBasis: projections[pid]?.comparisonBasis || 'projected', averageGames: projections[pid]?.averageGames ?? null,
            averageSeason: projections[pid]?.averageSeason ?? null, averageWindow: projections[pid]?.averageWindow ?? null, averageSource: projections[pid]?.averageSource ?? null });
        const ownProtected = protectedFor(roster, opts, strategy);
        const owned = active(roster).map(asset).filter(a => a.value > 0 && !ownProtected.has(a.pid))
            .sort((a, b) => Number(sellPriority(b, strategy)) - Number(sellPriority(a, strategy)) || b.value - a.value);
        if (!owned.length) return { ...no('unavailable', 'No tradable, priced players are available outside your protected core.'), before };
        const suggestions = [];
        let pricedTargets = 0;
        rosters.filter(r => str(r.roster_id) !== context.myRosterId && r.owner_id != null && !lockedRoster(r)).forEach(partnerRoster => {
            const protectedIds = protectedFor(partnerRoster, opts, strategy);
            const targets = active(partnerRoster).map(asset).filter(a => a.value > 0 && !protectedIds.has(a.pid))
                .sort((a, b) => Number(strategy.targetPositions.has(b.pos)) - Number(strategy.targetPositions.has(a.pos)) || b.value - a.value);
            pricedTargets += targets.length;
            const {name:partnerName,scouting,before:partnerBefore}=exchange.book(partnerRoster);
            if (partnerBefore.status!=='ready') return;
            const packages = owned.map(a => [a]);
            if (active(partnerRoster).length < si.capacity) {
                for (let a=0; a<owned.length; a++) for (let b=a+1; b<owned.length; b++) packages.push([owned[a],owned[b]]);
            }
            const consider = (outgoing,incoming) => {
                const total = list=>list.reduce((sum,p)=>sum+p.value,0);
                const give=total(outgoing), receive=total(incoming), receiveIds=incoming.map(a=>a.pid);
                // No manufactured bargain: price must stay near parity in both directions.
                if (give < receive * 0.85 || give > receive * (1 + Math.min(0.25, strategy.maxOverpayPct))) return;
                const giveIds=outgoing.map(a => a.pid);
                const decision=exchange.compare({partnerRoster,givePlayers:outgoing,receivePlayers:incoming,giveValue:give,receiveValue:receive});
                if (!decision.recommended) return;
                const {weekly,partnerWeekly,direction,ageDifference,agesA:avgAge}=decision;
                weekly.basisLabel=basisLabel; weekly.averageWindow=windowOf(opts);
                const timelineFit = { matched: type !== 'redraft' && (strategy.mode === 'rebuild' ? direction.label === 'Competing profile' && ageDifference >= 3
                    : direction.label === 'Rebuilding profile' && ageDifference != null && ageDifference < 0 && weekly.delta > 0), source: 'inferred',
                reason: strategy.mode === 'rebuild' ? 'Their competing roster profile may value present production while you receive a younger asset.'
                    : 'An older productive target on a rebuilding roster profile may fit your nearer-term window.' };
                const reason = basis === 'average' ? 'Compares legal lineups using current-season average points. Historical production is not a forecast.'
                    : basis === 'idp-average' ? 'Uses current-season averages for IDPs and weekly projections for other players.' : timelineFit.matched ? timelineFit.reason : strategy.mode === 'rebuild' ? 'A younger asset fits your rebuild; the current lineup cost is shown explicitly.'
                    : type === 'redraft' ? 'Improves your next full-week lineup under this league’s scoring.' : 'Adds immediate starting-lineup help while showing the dynasty value you give up.';
                const caution = decision.participationNotice ? [decision.participationNotice] : [];
                if (weekly.delta < 0) caution.push(basis === 'projected' ? 'You give up projected production now.' : 'This comparison lowers your lineup benchmark.');
                if (outgoing.length > incoming.length) caution.push('Consolidating two players reduces your depth.');
                if (give > receive) caution.push('You send more ' + (type === 'redraft' ? 'season value' : type==='keeper' ? 'keeper value' : 'DHQ value') + ' than you receive.');
                for (const target of incoming) if (type !== 'redraft' && target.age != null && target.age > (num(App.ageCurveWindows?.[target.pos]?.peak?.[1]) ?? 99)) caution.push('The incoming player is beyond the position’s typical peak-age range.');
                if (partnerWeekly.delta<0) caution.push('Other lineup '+signed(partnerWeekly.delta)+' points.');
                const likelihood=decision.interest.likelihood;
                const acceptance=likelihood==null ? null : {likelihood,source:'Partner interest',components:decision.interest.credits};
                // A saved floor filters recommendations; it never changes the opponent estimate.
                if (acceptance && acceptance.likelihood < strategy.acceptanceFloor) return;
                if (!acceptance && strategy.source === 'saved' && (num(opts.gm?.acceptanceFloor) != null || num(opts.gm?.strategy?.acceptanceFloor) != null)) return;
                const id = [context.myRosterId, str(partnerRoster.roster_id), giveIds.slice().sort().join(','), receiveIds.slice().sort().join(',')].join(':');
                const c = { id, kind: 'trade', conditionalParticipation:decision.conditionalParticipation, mutual:decision.mutual,whyYou:decision.whyYou,whyPartner:decision.whyPartner, anchorPlayerId: outgoing[0].pid, incoming, outgoing, partner: { rosterId: partnerRoster.roster_id, ownerId: partnerRoster.owner_id,
                    name: partnerName, direction, scouting: scouting || null }, basis, basisLabel, averageWindow: windowOf(opts), weekly, partnerWeekly,
                season: unavailable(basis !== 'projected' ? 'Current-season averages are historical benchmarks, not rest-of-season forecasts. Choose Projected for a season comparison.' : type === 'redraft' ? 'Remaining-season evidence has not been loaded.' : 'Multi-year outcomes are not simulated.'),
                price: { give, receive, delta: receive - give, unit: type === 'redraft' ? 'season value' : type==='keeper' ? 'keeper value' : 'DHQ' }, futureFit: { ageDifference, outgoingAverageAge: avgAge, incomingAge: decision.agesB,
                    label: ageDifference == null ? 'Age comparison unavailable' : ageDifference > 0 ? 'Younger roster asset' : ageDifference < 0 ? 'Older roster asset' : 'Similar age', source: 'roster ages; development is not forecast' },
                ...(acceptance ? { acceptance } : {}), reason, timelineFit, cautions: caution.concat(basis !== 'projected' ? ['Historical averages do not predict next week or the remaining season.'] : []), targetPriority: incoming.some(target=>strategy.targetPositions.has(target.pos)), sellPriority: outgoing.some(a => sellPriority(a, strategy)) };
                c.builderContext = { kind: 'roster-lens-package', source: 'roster-trade-lens', ...context, currentWeek, week, partnerRosterId: str(partnerRoster.roster_id), givePlayerIds: giveIds, receivePlayerIds: receiveIds };
                suggestions.push(c);
            };
            for (const target of targets) for (const outgoing of packages) consider(outgoing,[target]);
            if (!suggestions.some(c=>c.mutual && str(c.partner.rosterId)===str(partnerRoster.roster_id))) {
                for (const pair of exchange.pairs(partnerRoster,owned,targets)) consider(pair.givePlayers,pair.receivePlayers);
            }
        });
        const seenTargets = new Set(), ranked = rank(suggestions, strategy).filter(c => { const pid = c.incoming.map(row=>str(row.pid)).sort().join(','); if (seenTargets.has(pid)) return false; seenTargets.add(pid); return true; }).slice(0, Math.max(1, Math.min(8, num(opts.limit) || 5)));
        return { ...base, status: ranked.length ? 'ready' : pricedTargets ? 'empty' : 'unavailable', reason: ranked.length ? null : pricedTargets ? 'No verified package meets your ' + strategy.acceptanceFloor + '/100 negotiation minimum, protected core and GM plan.' : 'Other teams’ player prices are unavailable for this league.',
            before, candidates: ranked, readiness: { pricing: true, weekly: true, season: false } };
    }
    async function load(opts, inspectInputs) {
        opts = opts || {};
        const league = opts.league || {}, rosters = opts.rosters || league.rosters || [], players = opts.players || opts.playersData || {}, skin = skinFor(opts);
        const currentWeek = num(opts.currentWeek) ?? num(App.WeeklyProj?.currentWeek?.()) ?? num(root.S?.currentWeek), week = num(opts.week) ?? (currentWeek == null ? null : currentWeek + 1);
        let args = { ...opts, league: { ...league, rosters }, rosters, players, skin, currentWeek, week };
        if (!args.projectionsByPid) {
            const preflight = build(args);
            if (preflight.status === 'disabled' || (preflight.status === 'unavailable' && !preflight.before)) return preflight;
        }
        // A supplied projection snapshot is isolated; otherwise verify the NFL season before fetching.
        if (basisOf(args) !== 'projected') args = await (App.RosterLensBasis?.prepare?.(args) || args);
        if (basisOf(args) !== 'average' && !args.projectionsByPid && App.WeeklyProj?.projectPlayer && str(root.S?.nflState?.season) === str(league.season) && week > currentWeek && week <= 18) {
            const provider = await App.WeeklyProj.ensureWeekProjections?.(week, { season: league.season }) || {};
            args.projectionsByPid = {};
            [...new Set(rosters.flatMap(ids))].forEach(pid => { args.projectionsByPid[pid] = App.WeeklyProj.projectPlayer(pid, { playersData: players, statsData: opts.statsData || {},
                priorData: opts.priorData || opts.priorStatsData || {}, scoring: league.scoring_settings, week, leagueId:league.league_id || league.id, season:league.season, providerProjections: provider || {}, projectionsData: opts.projectionsData || {} }); });
        }
        if (['keeper','redraft'].includes(skin.type) && str(root.S?.currentLeagueId) === str(league.league_id || league.id)) {
            try { App.PlayerValue?.ensureRos?.({ league, leagueId: league.league_id || league.id, skin, playersData: players, statsData: opts.statsData || {}, priorData: opts.priorData || opts.priorStatsData || {}, projectionsData: opts.projectionsData || {} }); } catch (_) { /* unavailable values stay unavailable */ }
        }
        if (args.projectionsByPid && basisOf(args) === 'projected') {
            args.projectionsByPid = { ...args.projectionsByPid };
            for (const pid of Object.keys(args.projectionsByPid)) args.projectionsByPid[pid] = App.RosterForecastScenario?.adapt(args.projectionsByPid[pid]) || args.projectionsByPid[pid];
        }
        // Weekly results never prepare or simulate the rest of the season.
        // The selected preserved package opts into loadSeason explicitly.
        const evaluated=build(args);
        const participationNotice=App.RosterForecastScenario?.notice(args.projectionsByPid,players,args.roster);
        const answer = { ...evaluated, participationNotice };
        if (typeof inspectInputs === 'function') inspectInputs(args);
        return answer;
    }
    async function loadSeason(opts) {
        opts = opts || {};
        const result = opts.result, candidateId = str(opts.candidateId), context = contextFor(opts), scope = scopeFor(context);
        const answer = season => ({ status: season.status, reason: season.reason || null, candidateId, scope, context, season });
        const no = reason => answer(unavailable(reason));
        const league = opts.league || {}, rosters = opts.rosters || league.rosters || [], players = opts.players || opts.playersData || {}, skin = skinFor(opts);
        const candidate = result?.candidates?.find(c => c.id === candidateId);
        const valid = () => {
            if (!candidate || result?.status !== 'ready' || result.scope !== scope || scopeFor(contextFor(opts)) !== scope) return 'This roster preview changed. Refresh it before comparing the season.';
            if ((result.inputRevision ?? null) !== (opts.revision ?? null)) return 'The roster evidence changed. Refresh the selected package first.';
            const mode = strategyFor(opts, skin.type);
            if (result.strategy.mode !== mode.mode || result.strategy.savedMode !== mode.savedMode) return 'Your GM direction changed. Refresh the trade lens first.';
            const currentAccount = root.WR?.WaiverPlans?.account?.() || ((App.OD || root.OD)?.getCurrentUserId?.() ? 'account:' + (App.OD || root.OD).getCurrentUserId() : null);
            if (currentAccount && currentAccount !== context.accountKey) return 'Your account changed. Refresh the selected package.';
            if (root.S?.currentLeagueId != null && str(root.S.currentLeagueId) !== context.leagueId) return 'The active league changed. Refresh the selected package.';
            const check = validateBuilderContext(candidate.builderContext, opts);
            return check.ok ? null : check.reason;
        };
        const invalid = valid();
        if (invalid) return no(invalid);
        if (basisOf(opts) !== 'projected') return no('Current-season averages are historical benchmarks, not rest-of-season forecasts. Choose Projected for a season comparison.');
        if (skin.type !== 'redraft') return no('Remaining-season trade points are available for in-season redraft only; multi-year outcomes are not simulated.');
        if (str(root.S?.nflState?.season) !== str(league.season) || !(skin.phase === 'in_season' || (!skin.phase && league.status === 'in_season'))) return no('A verified current-season redraft context is required.');
        if (!App.TradeSeasonImpact?.prepare || !App.TradeSeasonImpact?.analyze) return no('The remaining-season projection service has not loaded.');
        let seasonContext = opts.seasonContext;
        try {
            if (!seasonContext) seasonContext = await App.TradeSeasonImpact.prepare({ league: { ...league, rosters }, playersData: players, statsData: opts.statsData || {},
                priorData: opts.priorData || opts.priorStatsData || {}, projectionsData: opts.projectionsData || {}, horizon: 'season', fromWeek: result.week });
            const changed = valid();
            if (changed) return no(changed);
            if (seasonContext?.status !== 'ready') return no(seasonContext?.reason || 'Remaining-season evidence is unavailable.');
            if (str(seasonContext.league?.league_id || seasonContext.league?.id) !== context.leagueId || str(seasonContext.league?.season) !== context.season || seasonContext.fromWeek !== result.week
                || contextFor({ ...opts, league: seasonContext.league, rosters: seasonContext.league.rosters }).revision !== context.revision
                || JSON.stringify(seasonContext.league.scoring_settings) !== JSON.stringify(league.scoring_settings)
                || JSON.stringify(seasonContext.league.roster_positions) !== JSON.stringify(league.roster_positions)) return no('The season snapshot no longer matches this league and roster.');
            return answer(App.TradeSeasonImpact.analyze({ context: seasonContext, myRosterId: context.myRosterId, partnerRosterId: candidate.partner.rosterId,
                givePlayerIds: candidate.outgoing.map(a => a.pid), receivePlayerIds: candidate.incoming.map(a => a.pid), pointsOnly: true }));
        } catch (_) { return no('Remaining-season lineup points could not be loaded.'); }
    }
    function validateBuilderContext(target, opts) {
        const current = contextFor(opts || {}), bad = reason => ({ ok: false, reason });
        if (target?.kind !== 'roster-lens-package' || !target.accountKey || !current.accountKey) return bad('This trade preview has no active account context.');
        for (const field of ['accountKey', 'platform', 'leagueId', 'season', 'myRosterId', 'basis', 'revision']) if (str(target[field]) !== str(current[field])) return bad('The account, league, roster or comparison basis changed. Refresh the trade lens before opening this package.');
        if (current.basis !== 'projected' && windowOf(target) !== current.averageWindow) return bad('The average-points window changed. Refresh the trade lens before opening this package.');
        const skin = skinFor(opts), league = opts.league || {}, rosters = opts.rosters || league.rosters || [];
        const currentWeek = num(opts.currentWeek) ?? num(App.WeeklyProj?.currentWeek?.()) ?? num(root.S?.currentWeek);
        if (num(target.currentWeek) !== currentWeek || num(target.week) == null || Number(target.week) <= currentWeek) return bad('The NFL week changed. Refresh this trade preview before opening its package.');
        const blocked = restriction(opts, skin, currentWeek);
        if (blocked) return bad(blocked[1]);
        const invalid=integrity(opts,skin,currentWeek);
        if (invalid) return bad(invalid);
        const mine = rosters.find(r => str(r.roster_id) === current.myRosterId), other = rosters.find(r => str(r.roster_id) === str(target.partnerRosterId));
        if (!mine || !other || mine === other || !other.owner_id) return bad('This trade partner is no longer available.');
        if (lockedRoster(mine) || lockedRoster(other)) return bad('This roster is locked.');
        const give = target.givePlayerIds, receive = target.receivePlayerIds;
        if (!Array.isArray(give) || !Array.isArray(receive) || !give.length || !receive.length || new Set([...give, ...receive].map(str)).size !== give.length + receive.length) return bad('The package contains missing or duplicate players.');
        if (give.some(pid => !ids(mine).includes(str(pid))) || receive.some(pid => !ids(other).includes(str(pid)))) return bad('A proposed player is no longer owned by these teams.');
        if ([...give, ...receive].some(pid => rosters.reduce((count, r) => count + ids(r).filter(id => id === str(pid)).length, 0) !== 1)) return bad('A proposed player has conflicting ownership data. Refresh the league first.');
        const strategy = strategyFor(opts, skin.type);
        const protectedMine = protectedFor(mine, opts, strategy), protectedOther = protectedFor(other, opts, strategy);
        if (give.some(pid => protectedMine.has(str(pid))) || receive.some(pid => protectedOther.has(str(pid)))) return bad('This package includes a protected, locked, keeper, reserve or taxi player. Refresh the trade lens.');
        const si = rules(league);
        if (si.reason || active(move(mine, give.map(str), receive.map(str))).length > si.capacity || active(move(other, receive.map(str), give.map(str))).length > si.capacity) return bad('This package requires a roster-capacity adjustment first.');
        if (opts.players || opts.playersData) {
            const players = opts.players || opts.playersData;
            if ([...give,...receive].some(pid=>!players[pid])) return bad('Player eligibility is incomplete. Refresh the trade lens before opening this package.');
            const depth=atRisk(players,league,mine,give.map(str),receive.map(str)) || atRisk(players,league,other,receive.map(str),give.map(str));
            if (depth) return bad(depth);
            const coverage = r => {
                const pool = active(r).map(pid => ({ pid, pos: position(players[pid]), position: players[pid]?.position, fantasy_positions: players[pid]?.fantasy_positions, pts: 0, available: true }));
                if (pool.some(p => !players[p.pid] || !App.StartSit.BASE_POSITIONS.has(p.pos))) return null;
                return App.StartSit.optimalLineupWeekly(pool, league.roster_positions).slots.filter(slot => !slot.pid).length;
            };
            const mineBefore = coverage(mine), otherBefore = coverage(other), mineAfter = coverage(move(mine, give.map(str), receive.map(str))), otherAfter = coverage(move(other, receive.map(str), give.map(str)));
            if ([mineBefore, otherBefore, mineAfter, otherAfter].some(value => value == null)) return bad('Player eligibility is incomplete. Refresh the trade lens before opening this package.');
            if (mineAfter > mineBefore || otherAfter > otherBefore) return bad('This package leaves a team with an additional unfilled starting position. Adjust the package first.');
        }
        return { ok: true, myOwnerId: mine.owner_id, partnerOwnerId: other.owner_id, givePlayerIds: give.map(str), receivePlayerIds: receive.map(str) };
    }
    const api = { VERSION, lockedRoster, restriction, tradeInputs, deskKey, tradeSession, load, loadSeason, build, rank, contextFor, scopeFor, validateBuilderContext, createReview, protectedFor,
        toBuilderContext: candidate => candidate?.builderContext ? JSON.parse(JSON.stringify(candidate.builderContext)) : null };
    App.RosterTradeLens = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
