/* global module, require */
// Canonical legal waiver add/drop comparison, shared by My Roster and Waivers.
(function (root) {
    'use strict';
    // Shared preflight used by boards, roster lenses and Home. Unknown ownership
    // can never establish a free agent. This is read-only transaction planning.
    function eligibility(league, roster, kind = 'waiver') {
        const spectator = root.App?.Chopped?.spectator?.(league, roster);
        if (spectator && kind !== 'ownership') return { ok:false, reason:spectator.label };
        const settings = league?.settings || {}, rosters = league?.rosters;
        const caps = root.App?.Platforms?.getForLeague?.(league)?.capabilities || {};
        const disabled = kind === 'trade'
            ? settings.disable_trades === true || Number(settings.disable_trades) === 1 || settings.trades_enabled === false || caps.hasTrades === false
            : settings.waivers_enabled === false || settings.waivers_enabled === 0 || settings.waiversEnabled === false || settings.disable_waivers === true || Number(settings.disable_waivers) === 1 || settings.disable_adds === true || Number(settings.disable_adds) === 1 || caps.hasWaivers === false || caps.supportsWaivers === false;
        if (kind !== 'ownership' && disabled) return { ok: false, reason: kind === 'trade' ? 'Trades are disabled for this league.' : 'Waiver additions are disabled for this league.' };
        if (kind !== 'ownership' && league?.status === 'complete') return { ok: false, reason: 'The league season is complete.' };
        if (!Array.isArray(rosters) || !rosters.length || !Number.isInteger(Number(league.total_rosters)) || Number(league.total_rosters) !== rosters.length
            || new Set(rosters.map(r => String(r.roster_id))).size !== rosters.length || rosters.some(r => !Array.isArray(r.players)))
            return { ok: false, reason: 'Complete league rosters and team count are required to verify ownership.' };
        const mine = rosters.find(r => String(r.roster_id) === String(roster?.roster_id));
        if (!mine || JSON.stringify([...(mine.players || [])].map(String).sort()) !== JSON.stringify([...(roster?.players || [])].map(String).sort()))
            return { ok: false, reason: 'Your roster snapshot does not match the league. Refresh league data.' };
        const owners = {}, copies = Math.max(1, Number(settings.player_copies) || 1);
        rosters.forEach(r => new Set([...(r.players || []), ...(r.reserve || []), ...(r.ir || []), ...(r.taxi || [])].map(String)).forEach(pid => owners[pid] = (owners[pid] || 0) + 1));
        if (Object.values(owners).some(count => count > copies)) return { ok: false, reason: 'Player ownership conflicts across league rosters.' };
        if (kind === 'ownership') return { ok: true, owners, copies };
        const SS = root.App?.StartSit;
        const slots = (league.roster_positions || []).map(x => SS?.normSlot?.(x)).filter(x => !SS?.BENCH_SLOTS?.has(x));
        if (!slots.length || slots.some(x => !SS?.slotEligibility?.(x)))
            return { ok: false, reason: 'Legal roster slots are unavailable or unsupported.' };
        if (!league.scoring_settings || !Object.keys(league.scoring_settings).length) return { ok: false, reason: 'League scoring rules have not loaded.' };
        const scoringSupport = root.calcFantasyPts?.detailed?.({}, league.scoring_settings);
        if (scoringSupport?.supported === false) return { ok: false, reason: 'Unsupported scoring rules: ' + scoringSupport.unsupported.join(', ') + '. Recommendation paused.' };
        if (kind === 'trade' && Number(settings.trade_deadline) > 0 && (root.App?.WeeklyProj?.currentWeek?.() || 0) > Number(settings.trade_deadline)) return { ok: false, reason: 'The trade deadline has passed.' };
        if (kind === 'waiver' && (Number(settings.waiver_type) === 2 || settings.waiver_budget != null || mine.settings?.waiver_budget != null)) {
            const policy = root.App?.FaabPolicy || (typeof require === 'function' ? require('./faab-policy.js') : null);
            const balance = policy?.read(league,roster);
            if (!balance || balance.budget == null || balance.isFAAB && balance.remaining == null)
                return { ok:false, reason:'Remaining FAAB has not been verified.' };
            if (balance.isFAAB && !balance.bidEligible)
                return { ok:false, reason:balance.disabled ? 'Waiver additions are disabled.' : balance.floor == null ? 'Minimum FAAB bid unavailable.' : 'Remaining FAAB is below the league minimum bid.' };
        }
        return { ok: true, owners, copies };
    }
    // Kickers and team defenses are streamed within their own position.
    // A numerical lineup gain is insufficient to recommend cutting another
    // position. This applies only to suggestions, never to an owner's edits.
    function positionOf(player) {
        const value = String(player?.position || player?.pos || (typeof player === 'string' ? player : '')).trim().toUpperCase();
        const slot = root.App?.StartSit?.normSlot?.(value) || ({ PK:'K', 'D/ST':'DEF', DST:'DEF' }[value] || value);
        return root.App?.normPos?.(slot) || root.App?.RosterLensBasis?.position?.(slot)
            || ({ DE:'DL', DT:'DL', NT:'DL', IDL:'DL', EDGE:'DL', CB:'DB', S:'DB', SS:'DB', FS:'DB', OLB:'LB', ILB:'LB', MLB:'LB' }[slot] || slot);
    }
    function replacementConflict(add, drop) {
        const role = positionOf(add);
        if (role !== 'K' && role !== 'DEF') return false;
        return positionOf(drop) !== role || (Array.isArray(drop?.fantasy_positions) && drop.fantasy_positions.some(pos => positionOf(pos) === 'QB'));
    }
    function taggedReplacement(position, roster, league, players) {
        if (!position || !Array.isArray(roster?.players) || !league?.roster_positions?.length) return null;
        const reserve = new Set([...(roster.reserve || []), ...(roster.ir || []), ...(roster.taxi || [])].map(String));
        const active = [...new Set(roster.players.map(String))].filter(id => !reserve.has(id));
        const capacity = league.roster_positions.filter(slot => !['IR','TAXI','RES','RESERVE'].includes(slot)).length;
        if (active.length !== capacity) return null;
        const excluded = new Set([...(roster.starters || []), ...(league.locked_players || []), ...(roster.locked_players || []),
            ...(roster.keepers || []), ...(root.WR?.GmMode?.effects?.(league.league_id || league.id)?.untouchable || [])].map(String));
        const eligible = active.filter(pid => {
            const player = players?.[pid];
            return root._playerTags?.[pid] === 'cut' && !excluded.has(pid) && player?.position && !player.injury_status
                && !replacementConflict(position, player) && (positionOf(player) !== 'QB' || positionOf(position) === 'QB');
        });
        return eligible.find(pid => positionOf(players[pid]) === positionOf(position)) || eligible[0] || null;
    }
    // A new recommendation can reuse an existing bid without converting a
    // past manual exception into advice. The saved record is never rewritten.
    function dropRestriction(pid, roster, league) {
        if (!pid) return '';
        const contains = list => [...(list || [])].some(id => String(id) === String(pid));
        if (root._playerTags?.[pid] === 'untouchable' || contains(root.WR?.GmMode?.effects?.(league?.league_id || league?.id)?.untouchable)) return 'Drop marked Untouchable';
        if (contains(roster?.locked_players) || contains(league?.locked_players) || contains(roster?.keepers)) return 'Drop locked or protected';
        if (contains(roster?.reserve) || contains(roster?.taxi) || contains(roster?.ir)) return 'Reserve release cannot open an active spot';
        return '';
    }
    function planFor(request, saved, players, roster, league) {
        const add = players?.[request.pid]?.position || request.position || saved?.position;
        const conflict = plan => !!plan?.dropPid && (replacementConflict(add, players?.[plan.dropPid])
            || dropRestriction(plan.dropPid,roster,league));
        if (request.dropSource === 'edited' || request.dropSource === 'saved') return request;
        if (saved && !conflict(saved)) return { ...request, ...saved, leagueId:request.leagueId, dropSource:'saved' };
        const current = conflict(request) ? { ...request, dropPid:null, reason:'' } : request;
        return saved ? { ...current, bid:saved.bid, reviewSavedDrop:true } : current;
    }
    const WaiverDropPolicy = Object.freeze({ positionOf, replacementConflict, taggedReplacement, planFor, dropRestriction });

    // Roster occupancy and waiver fit must use owned players and league slots,
    // not NFL depth-chart starter counts or generic dynasty quality targets.
    function buildFaRosterRead(roster, league, players, valueOf, options = {}) {
        const norm = positionOf;
        const SS = root.App?.StartSit;
        const type = root.App?.LeagueSkin?.build?.({league})?.type || ({0:'redraft',1:'keeper',2:'dynasty',3:'chopped'})[league?.settings?.type] || 'unknown';
        const dynasty = type === 'dynasty';
        const positions = league?.roster_positions || [];
        const slots = positions.map(x => SS?.normSlot?.(x)).filter(x => x && !SS.BENCH_SLOTS.has(x));
        const capacity = positions.filter(x => !['IR','TAXI','RES','RESERVE'].includes(x)).length;
        const reserve = new Set([...(roster?.reserve || []), ...(roster?.ir || []), ...(roster?.taxi || [])].map(String));
        const protections = root.WR?.GmMode?.effects?.(league?.league_id || league?.id)?.untouchable;
        const protectedIds = new Set([...(protections || []), ...(league?.locked_players || []),...(options.protectedPids || []), ...(options.lockedPids || []), ...(roster?.locked_players || []), ...(roster?.keepers || [])].map(String));
        const week = options.week ?? root.App?.WeeklyProj?.currentWeek?.() ?? root.S?.nflState?.week ?? null;
        const finite = n => n !== null && n !== undefined && Number.isFinite(Number(n)) ? Number(n) : null;
        function entry(pid, pos, value) {
            const p = players?.[pid] || {};
            const injury = String(p.injury_status || '').toUpperCase();
            const bye = root.App?.NFLByes?.weekForPlayer?.(p, Number(league?.season) || undefined);
            const unavailable = reserve.has(String(pid)) ? 'Reserve / taxi'
                : !p.team || ['FA','FA*'].includes(p.team) ? 'No NFL team'
                : ['OUT','IR','PUP','SUS','SUSPENDED','DOUBTFUL','NA','COV'].includes(injury) ? injury
                : p.active === false || ['Inactive','Retired'].includes(p.status) ? p.status || 'Inactive'
                : week != null && bye === Number(week) ? 'Bye'
                : !dynasty && p.position === 'QB' && Number(p.depth_chart_order) > 1 ? 'Backup QB' : null;
            let projection = null;
            try { projection = finite(options.project?.(String(pid))); } catch (_) { /* unknown projection */ }
            if (injury && !unavailable && !options.conditionalPids?.has(String(pid))) projection = null; // unresolved participation is not a probability haircut
            let rosPoints = null;
            try { rosPoints = finite(options.rosProject?.(String(pid))); } catch (_) { /* unknown ROS */ }
            return { rosPoints, projectionEvidence:options.projectionEvidence?.(String(pid)) ?? null, position:p.position, fantasy_positions:p.fantasy_positions, pid: String(pid), pos: norm(pos || p.position || ''), name: p.full_name || p.last_name || String(pid), dhq: finite(value), projection, available: !unavailable, unavailable, injury: injury || null, depth: p.depth_chart_order ?? null, bye: bye ?? null };
        }
        const eligibilityRead = eligibility(league, roster);
        const owned = [...new Set((roster?.players || []).map(String))].map(pid => entry(pid, null, valueOf(pid)));
        const active = owned.filter(p => !reserve.has(p.pid));
        const known = eligibilityRead.ok && !!roster && Array.isArray(roster.players) && slots.length > 0 && owned.every(p => p.pos);
        const eligible = slot => SS.slotEligibility(slot) || [];
        function lineup(pool, metric, includeUnscored = false) {
            // Keep the original objective (coverage, weekly, ROS or value).
            // Unknowns only compete after scored candidates on partial reads.
            const candidates = pool.map(p => ({ ...p, available:true,
                pts:metric === 'coverage' ? 0 : p[metric] ?? (includeUnscored ? -Number.MAX_SAFE_INTEGER : null) }));
            const matched = SS?.optimalLineupWeekly?.(candidates, slots);
            const starters = pool.filter(p => matched?.used.has(p.pid));
            const scored = starters.filter(p => p[metric] != null);
            return { count: starters.length, total: scored.reduce((sum,p) => sum + p[metric],0), pids: starters.map(p => p.pid),
                unscored: includeUnscored ? starters.filter(p => p[metric] == null).map(p => p.pid).sort() : [] };
        }
        const usable = active.filter(p => p.available);
        const coverage = lineup(usable, 'coverage').count;
        // A bye or injury does not make next week's roster coverage expendable.
        const futurePool = pool => pool.filter(p => p.available || p.unavailable === 'Bye' || p.injury);
        const futureOwned = futurePool(active), futureCoverage = lineup(futureOwned, 'coverage').count;
        const dedicated = {};
        slots.forEach(slot => { const allowed = eligible(slot); if (allowed.length === 1) dedicated[allowed[0]] = (dedicated[allowed[0]] || 0) + 1; });
        const positionFloors = Object.entries(dedicated).map(([pos, count]) => [pos, Math.min(count, futureOwned.filter(p => p.pos === pos).length)]);
        const qbSlots = slots.filter(slot => eligible(slot).includes('QB')).length;
        const qbFloor = qbSlots ? Math.min(qbSlots + 1, futureOwned.filter(p => p.pos === 'QB').length) : 0;
        // An NFL backup can be the fantasy owner's only depth. Preserve both
        // playable coverage and the active roster's actual QB depth.
        const qbDepth = qbSlots ? Math.min(qbSlots + 1, active.filter(p => p.pos === 'QB').length) : 0;
        const weeklyLocked = owned.some(p => ['live','locked','final'].includes(root.App?.WeeklyProj?.gameStatusFor?.(players?.[p.pid]?.team, week)));
        const partialWeekly = options.allowPartialWeekly && usable.some(p => p.projection == null);
        const beforeWeekly = lineup(usable, 'projection', partialWeekly);
        const beforeSeason = lineup(active, 'dhq');
        const beforeRos = lineup(active, 'rosPoints');
        beforeWeekly.complete = !weeklyLocked && usable.every(p => p.projection != null);
        beforeWeekly.partial = !!partialWeekly && !weeklyLocked && beforeWeekly.count > beforeWeekly.unscored.length;
        beforeSeason.complete = active.every(p=>p.dhq!=null);
        beforeRos.complete = active.every(p=>p.rosPoints!=null);
        const rows = [...new Set(slots.flatMap(eligible))].map(pos => {
            const group = usable.filter(p => p.pos === pos);
            return { pos, owned: owned.filter(p => p.pos === pos), actual: group.length, required: slots.filter(x => x === pos).length, fillsStarter: known && lineup([...usable,{pos,pid:'__coverage'}], 'coverage').count > coverage };
        });
        function fit(pos, value, candidate = {}) {
            const base = { need: null, gain: null, weeklyGain: null, seasonGain: null, dropPid: null, color: 'var(--silver)', score: 0, short: 'Hold', label: 'No measured starting-lineup improvement' };
            if (!known || !slots.some(s => SS.eligiblePlayer(players?.[candidate.pid] || {position: pos}, eligible(s)))) return { ...base, short: 'Unknown', label: eligibilityRead.reason || 'Roster fit unavailable' };
            const add = entry(candidate.pid || '__candidate', pos, value);
            const candidateLocked = ['live','locked','final'].includes(root.App?.WeeklyProj?.gameStatusFor?.(players?.[add.pid]?.team, week));
            if ((weeklyLocked || candidateLocked) && options.horizon !== 'season') return { ...base, label: 'Current-week games have started or finished. A remaining-week lineup with verified locks is required; no full-week gain is assumed.' };
            if (!candidate.pid) return { ...base, short: 'Unknown', label: 'Select a player to compare a legal add/drop' };
            if ((eligibilityRead.owners?.[add.pid] || 0) >= (eligibilityRead.copies || 1) || owned.some(p => p.pid === add.pid)) return { ...base, label: 'Player is already owned in this league' };
            if ([...(options.lockedPids || []), ...(league.locked_players || [])].map(String).includes(add.pid)) return { ...base, label: 'Acquisition is locked for this player.' };
            if (!add.available && options.horizon !== 'season') return { ...base, label: add.unavailable + ': no immediate lineup help' };
            if (active.length > capacity) return { ...base, label: 'Resolve the existing roster overage before planning an add' };
            const drops = active.length < capacity ? [null] : active.filter(p => !protectedIds.has(p.pid)
                && !replacementConflict(add, p)
                && root._playerTags?.[p.pid] !== 'untouchable' && !p.injury
                && p.dhq != null && add.dhq != null && p.dhq <= add.dhq);
            let best = null, bestRank = null;
            for (const drop of drops) {
                const after = active.filter(p => p.pid !== drop?.pid).concat(add);
                if (drop?.pos === 'QB' && add.pos !== 'QB' && after.filter(p => p.pos === 'QB').length < qbDepth) continue;
                const playable = after.filter(p => p.available);
                const canCompare = !candidateLocked && (beforeWeekly.complete || beforeWeekly.partial)
                    && (!add.available || add.projection != null);
                const afterWeekly = canCompare ? lineup(playable, 'projection', partialWeekly) : null;
                // Compare the scored points only when the same unscored players remain in the lineup.
                const comparable = afterWeekly && (!partialWeekly
                    || afterWeekly.unscored.join('|') === beforeWeekly.unscored.join('|'));
                const completeSeason = active.every(p => p.dhq != null) && add.dhq != null;
                const weeklyGain = comparable ? +(afterWeekly.total - beforeWeekly.total).toFixed(2) : null;
                const seasonGain = completeSeason ? Math.round(lineup(after,'dhq').total - beforeSeason.total) : null;
                const rosGain = active.every(p=>p.rosPoints != null) && add.rosPoints != null ? +(lineup(after,'rosPoints').total - beforeRos.total).toFixed(1) : null;
                if (options.horizon === 'week' && !(weeklyGain > 0)) continue;
                if (options.horizon === 'season' && !(rosGain > 0)) continue;
                if (options.horizon === 'both' && !(weeklyGain != null && rosGain != null && weeklyGain >= 0 && rosGain >= 0 && (weeklyGain > 0 || rosGain > 0))) continue;
                const benchGain = dynasty && completeSeason ? Math.round(after.reduce((n,p)=>n+p.dhq,0)-active.reduce((n,p)=>n+p.dhq,0)) : null;
                if (!(weeklyGain > 0) && !(seasonGain > 0) && !(benchGain > 0) && !(options.horizon && rosGain > 0)) continue;
                // Do not fix one slot by opening another, or sell a higher-valued
                // seasonal asset for a one-week bump without explicit owner choice.
                if (lineup(playable,'coverage').count < coverage) continue;
                const futureAfter = futurePool(after);
                if (lineup(futureAfter, 'coverage').count < futureCoverage
                    || positionFloors.some(([pos, floor]) => futureAfter.filter(p => p.pos === pos).length < floor)
                    || futureAfter.filter(p => p.pos === 'QB').length < qbFloor) continue;
                const next = { conditional: !add.available || weeklyGain == null || !options.locksVerified, beforeWeekly: comparable ? beforeWeekly.total : null, afterWeekly: comparable ? afterWeekly.total : null, availabilityNote: !add.available ? add.unavailable + ': season upside assumes availability; return timing is not established.' : null, rosGain, candidateRosPoints: add.rosPoints, weeklyGain, seasonGain, benchGain, dropPid: drop?.pid || null, dropName: drop?.name || null, candidateProjection: add.projection, projectionEvidence:add.projectionEvidence, dropProjection: drop?.projection ?? null, dropValue: drop?.dhq ?? null, requiresLockCheck: true };
                // Equal lineup improvements replace the same position first, then
                // a shared FLEX alternative, before sacrificing another position's depth.
                const replacement = !drop || drop.pos === add.pos ? 2
                    : slots.some(slot => eligible(slot).includes(add.pos) && eligible(slot).includes(drop.pos)) ? 1 : 0;
                const rank = options.horizon === 'season'
                    ? [next.rosGain, replacement, next.weeklyGain ?? -Infinity, -(next.dropProjection ?? Infinity)]
                    : [next.weeklyGain ?? 0, replacement, next.seasonGain ?? 0, -(next.dropValue ?? 0)];
                let better = !best;
                if (best) for (let i = 0; i < rank.length; i++) {
                    if (rank[i] === bestRank[i]) continue;
                    better = rank[i] > bestRank[i]; break;
                }
                if (better) { best = next; bestRank = rank; }
            }
            if (!best) return { ...base, label: drops.length ? base.label : 'No safe drop identified; review roster space or protected players' };
            const ros = options.horizon === 'season' || (options.horizon === 'both' && !(best.weeklyGain > 0));
            const weekly = !ros && best.weeklyGain > 0;
            const gain = ros ? best.rosGain : weekly ? best.weeklyGain : best.seasonGain > 0 ? best.seasonGain : best.benchGain;
            const benchOnly = !ros && dynasty && !weekly && !(best.seasonGain > 0);
            const fills = rows.find(r => r.pos === norm(pos))?.fillsStarter;
            const metric = ros ? 'projected ROS lineup points' : weekly ? 'projected lineup points this week'
                : benchOnly ? 'dynasty bench value' : dynasty ? 'dynasty starter value' : type === 'keeper' ? 'keeper starter value' : 'ROS starter value';
            const notes = ['+' + gain + ' ' + metric, best.dropName ? 'Possible drop: ' + best.dropName : 'Open roster spot'];
            if (!weekly) notes.push(best.weeklyGain == null ? 'Weekly impact unknown'
                : 'This week ' + (best.weeklyGain > 0 ? '+' : '') + best.weeklyGain);
            if (best.availabilityNote) notes.push(best.availabilityNote);
            if (!options.locksVerified) notes.push('Check player locks before submitting');
            return { ...base, ...best, gain, metric, score: benchOnly ? 1 : fills ? 4 : 3,
                short: benchOnly ? 'Dynasty stash' : fills ? 'Coverage' : 'Starter upgrade', need: fills ? {pos, urgency:'deficit'} : null,
                color: 'var(--good)', label: notes.join(' · ') };
        }
        return { known, reason: eligibilityRead.reason || null, owned, rows, coverage, total: slots.length, fit, week, beforeWeekly, beforeSeason, beforeRos };
    }
    root.App = root.App || {};
    root.App.buildFaRosterRead = buildFaRosterRead;
    root.App.WaiverDropPolicy = WaiverDropPolicy;
    root.App.RecommendationEligibility = { check: eligibility };
    // A healthy-production scenario is evidence, but never an availability probability.
    // Keep the canonical forecast intact; acquisition previews label this assumption.
    root.App.RosterForecastScenario = {
        adapt(projection) {
            if (!projection?.availabilityUnknown || projection.scoringSupport?.supported === false
                || !projection.statLine?.median || projection.conditionalPoints?.median == null
                || !Number.isFinite(Number(projection.conditionalPoints.median))) return projection;
            return { ...projection, available: true, points: { ...projection.conditionalPoints }, conditionalParticipation: true };
        },
        notice(projections, players, roster) {
            const owned = new Set((roster?.players || []).map(String));
            const names = Object.entries(projections || {}).filter(([pid,p]) => owned.has(pid) && p?.conditionalParticipation)
                .map(([pid]) => players?.[pid]?.full_name || pid);
            return names.length ? 'If they play: ' + names.join(', ') + '. These lineup comparisons assume normal participation; availability is unconfirmed.' : null;
        }
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = buildFaRosterRead;

})(typeof window !== 'undefined' ? window : globalThis);
