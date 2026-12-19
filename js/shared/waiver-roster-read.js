/* global module, require */
// Canonical legal waiver add/drop comparison, shared by My Roster and Waivers.
(function (root) {
    'use strict';
    // Shared preflight used by boards, roster lenses and Home. Unknown ownership
    // can never establish a free agent. This is read-only transaction planning.
    const rosterLists = ['players','reserve','ir','taxi','keepers','locked_players','protected_players'];
    const listKey = (r, field) => JSON.stringify([...(r?.[field] || [])].map(String).sort());
    function sameMembership(left,right) {
        if (!left || !right) return false;
        if (left === right) return true;
        return String(left.roster_id) === String(right.roster_id)
            && (left.owner_id == null || right.owner_id == null || String(left.owner_id) === String(right.owner_id))
            && rosterLists.every(field=>listKey(left,field) === listKey(right,field));
    }
    const liveRoster = (league, roster) => league?.rosters?.find?.(r=>String(r?.roster_id) === String(roster?.roster_id));
    const rosterFields = ['players','reserve','ir','taxi'];
    const optionalLists = (value, fields) => fields.every(field => value?.[field] == null || Array.isArray(value[field]));
    function matchesRosterScope(league, roster) {
        if (!roster) return false;
        const id = league?.league_id ?? league?.id;
        const platform = root.App?.FaabPolicy?.platform?.(league) || league?._platform || 'sleeper';
        const same = (given, expected) => given == null || expected != null && String(given) === String(expected);
        return same(roster.league_id, id) && same(roster.leagueId, id) && same(roster.season, league?.season)
            && same(roster._platform, platform) && same(roster.platform, platform);
    }
    // Some callers hold a detached list while the league hydrates. Do not
    // combine that list with a newer directory from a different response.
    function matchesDirectory(league, rosters) {
        const directory = league?.rosters;
        if (!Array.isArray(rosters)) return false;
        if (directory == null || directory === rosters) return true;
        if (!Array.isArray(directory) || directory.length !== rosters.length) return false;
        const detached = new Map(rosters.map(row => [String(row?.roster_id), row]));
        return directory.every(row => {
            const other = detached.get(String(row?.roster_id));
            return matchesRosterScope(league,row) && optionalLists(row,rosterLists)
                && optionalLists(other,rosterLists) && sameMembership(row,other);
        });
    }
    // Provider refreshes can mutate a roster in place. Both views invalidate
    // their cached candidate lists when the ownership evidence changes.
    function ownershipRevision(league, roster) {
        const revision = r => [r?.league_id,r?.leagueId,r?.season,r?._platform,r?.platform,r?.roster_id,r?.owner_id,
            ...rosterLists.map(field => r?.[field]),r?.locked,r?.settings?.locked,r?.settings?.waiver_budget_used];
        return JSON.stringify([league?.league_id ?? league?.id,league?.season,league?.total_rosters,league?.settings?.player_copies,
            league?.locked_players,league?.protected_players,revision(roster),league?.rosters?.map?.(revision)]);
    }
    const integer = raw => typeof raw === 'number' || typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw) : NaN;
    // Count a player once per franchise, even if also listed on IR or taxi.
    // Recommendations require a complete directory. A private plan may have
    // only a league identity, but any attached directory must be consistent.
    function ownership(league, roster, complete = false) {
        const rosters = league?.rosters ?? [];
        const count = league?.total_rosters;
        const copies = integer(league?.settings?.player_copies ?? 1);
        if (!Number.isSafeInteger(copies) || copies < 1)
            return { ok:false, reason:'The league’s player copy limit is invalid.' };
        const unknown = { ok:false, reason:'Complete league rosters and team count are required to verify ownership.' };
        if (!Array.isArray(rosters) || (complete || count != null) && (!rosters.length || integer(count) !== rosters.length)
            || !optionalLists(league, ['locked_players','protected_players'])) return unknown;
        if ((roster && !matchesRosterScope(league,roster)) || rosters.some(r => !matchesRosterScope(league,r)))
            return { ok:false, reason:'A roster belongs to another league or season. Refresh league data.' };
        const seen = new Set(), owners = Object.create(null);
        const blocked = new Set([...(league?.locked_players || []), ...(league?.protected_players || [])].map(String));
        const unavailable = new Set(blocked);
        for (const team of rosters) {
            const id = String(team.roster_id ?? '');
            if (!id.trim() || seen.has(id) || !optionalLists(team,rosterLists)) return unknown;
            seen.add(id);
            if (team.players === null && root.App?.Chopped?.isChopped?.(league) && root.App.Chopped.isEliminated(team)) continue;
            if (!Array.isArray(team.players) || rosterFields.some(field=>{
                const ids=team[field] || [];
                return ids.some(pid=>pid==null || !String(pid).trim()) || new Set(ids.map(String)).size!==ids.length;
            })) return unknown;
            const ids = new Set(rosterFields.flatMap(field => team[field] || []).map(String));
            for (const pid of ids) {
                owners[pid] = (owners[pid] || 0) + 1;
                if (owners[pid] > copies) return { ok:false, reason:'Player ownership conflicts across league rosters.' };
                if (owners[pid] === copies) unavailable.add(pid);
            }
        }
        if (complete && !roster || roster && (!optionalLists(roster,rosterLists)
            || rosters.length && !sameMembership(liveRoster(league,roster),roster)))
            return { ok:false, reason:'Your roster snapshot does not match the league. Refresh league data.' };
        if (roster) for (const field of rosterFields) for (const pid of roster[field] || []) unavailable.add(String(pid));
        return { ok:true, owners, copies, blocked, unavailable };
    }
    function eligibility(league, roster, kind = 'waiver') {
        const spectator = root.App?.Chopped?.spectator?.(league, roster);
        if (spectator && kind !== 'ownership') return { ok:false, reason:spectator.label };
        const settings = league?.settings || {};
        const caps = root.App?.Platforms?.getForLeague?.(league)?.capabilities || {};
        const access = root.App?.LeagueSkin?.transactionAccess?.(league,caps);
        const disabled = access ? !(kind==='trade' ? access.trades : access.waivers)
            : kind === 'trade'
                ? Number(settings.disable_trades)===1 || [settings.trades_enabled,settings.tradesEnabled,settings.allow_trades,caps.hasTrades,caps.supportsTrades,caps.canTrade].some(v=>[false,0,'0','false'].includes(v))
                : Number(settings.disable_waivers)===1 || Number(settings.disable_adds)===1 || [settings.waivers_enabled,settings.waiversEnabled,caps.hasWaivers,caps.supportsWaivers].some(v=>[false,0,'0','false'].includes(v));
        if (kind !== 'ownership' && disabled) return { ok: false, reason: kind === 'trade' ? 'Trades are disabled for this league.' : 'Waiver additions are disabled for this league.' };
        if (kind !== 'ownership' && league?.status === 'complete') return { ok: false, reason: 'The league season is complete.' };
        const now=kind!=='ownership' && root.App?.LeagueSkin?.decisionAccess?.(league,roster);
        if (now && (kind==='trade' ? !now.canTrade : !now.canAdd))
            return {ok:false,reason:kind==='trade' && now.deadlinePassed ? 'The trade deadline has passed.' : 'Transactions are unavailable for this roster.'};
        const ownershipRead = ownership(league, roster, true);
        if (!ownershipRead.ok || kind === 'ownership') return ownershipRead;
        const mine = liveRoster(league,roster);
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
            if (policy?.supportsFaab?.(league) === false) return ownershipRead;
            const balance = policy?.read(league,roster);
            if (!balance || balance.budget == null || balance.isFAAB && balance.remaining == null)
                return { ok:false, reason:'Remaining FAAB has not been verified.' };
            if (balance.isFAAB && !balance.bidEligible)
                return { ok:false, reason:balance.disabled ? 'Waiver additions are disabled.' : balance.floor == null ? 'Minimum FAAB bid unavailable.' : 'Remaining FAAB is below the league minimum bid.' };
        }
        return ownershipRead;
    }
    // Kickers and team defenses are streamed within their own position.
    // A numerical lineup gain is insufficient to recommend cutting another
    // position. This applies only to suggestions, never to an owner's edits.
    function positionOf(player) {
        const value = String(player?.position || player?.pos || (typeof player === 'string' ? player : '')).trim().toUpperCase();
        const slot = root.App?.StartSit?.normSlot?.(value) || ({ PK:'K', 'D/ST':'DEF','D-ST':'DEF', DST:'DEF' }[value] || value);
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
        if (!ownership(league,roster).ok) return null;
        const active = activeRoster(roster);
        const capacity = league.roster_positions.filter(slot => !['IR','TAXI','RES','RESERVE'].includes(slot)).length;
        if (active.length !== capacity) return null;
        const excluded = new Set([...(roster.starters || []), ...(league.locked_players || []), ...(roster.locked_players || []),
            ...(roster.keepers || []), ...(league.protected_players || []), ...(roster.protected_players || []), ...(root.WR?.GmMode?.effects?.(league.league_id || league.id)?.untouchable || [])].map(String));
        const eligible = active.filter(pid => {
            const player = players?.[pid];
            return root._playerTags?.[pid] === 'cut' && !excluded.has(pid) && player?.position && !player.injury_status
                && !replacementConflict(position, player) && (positionOf(player) !== 'QB' || positionOf(position) === 'QB');
        });
        return eligible.find(pid => positionOf(players[pid]) === positionOf(position)) || eligible[0] || null;
    }
    // Bind an open editor to its original account, lineup and both players.
    // This proof never enters browser storage or a shared acquisition link.
    const drafts=new WeakMap();
    // A symbol carries only an opaque reference across in-memory route copies.
    // No evidence, league state or account identifiers enter storage or URLs.
    const ticket=Symbol('waiverReview');
    function evidenceFor(source) {
        const handle=source?.[ticket] || reviewHandles.get(source);
        return handle ? {[ticket]:handle} : {};
    }
    function draftCurrent(request,players,roster,league) {
        try {
            const s=root.S || {}, id=String(league.league_id || league.id);
            if (root.App?.LeagueSkin?.decisionAccess?.(league,roster)?.canAdd===false) return false;
            const pid=request.pid, drop=request.dropPid;
            const playerKey=key=>{
                const player=players?.[key];
                return [String(key || ''),player?.position,player?.team,player?.active,player?.status,player?.injury_status,
                    (player?.fantasy_positions || []).map(String).sort()];
            };
            const explicit=['edited','saved'].includes(request.dropSource);
            const measured=!explicit && (request[ticket] || request.reason || request.week || request.source==='mission-waiver-board');
            let proof=null;
            if (measured && pid) {
                const app=root.App,week=app.WeeklyProj?.currentWeek?.() || s.nflState?.display_week || s.nflState?.week || s.currentWeek || request.week;
                if (request.week && Number(week)!==Number(request.week)) return false;
                const skin=app.LeagueSkin?.build?.({league}) || {type:({0:'redraft',1:'keeper',2:'dynasty',3:'chopped'})[league.settings?.type]};
                const price=id=>app.PlayerValue?.quote
                    ? app.PlayerValue.quote(id,{league,skin,week})?.value : skin.type==='dynasty' ? app.LI?.playerScores?.[id] : null;
                const target=targetState(pid,players,week,league), context=waiverState(league,roster,players,week);
                const evidence=request[ticket] && reviewInputs.get(request[ticket]);
                if (request[ticket] && (!evidence || evidence.context!==context || evidence.target!==target
                    || String(pid)!==evidence.pid || String(drop || '')!==String(evidence.dropPid || '')
                    || price(pid)!==evidence.addValue || drop && price(drop)!==evidence.dropValue)) return false;
                proof=[target,context,[String(pid),...activeRoster(roster).sort()].map(id=>[id,price(id)])];
            }
            const stamp=JSON.stringify([proof,root.WR?.WaiverPlans?.scope?.(league),s.user?.user_id,s.myUserId,s.myRosterId,
                s.currentLeagueId,s.currentWeek,s.nflState?.season,s.nflState?.week,s.nflState?.display_week,
                id,league.season,league.status,league.roster_positions,league.settings?.player_copies,
                roster.roster_id,roster.owner_id,...rosterLists.map(field=>listKey(roster,field)),playerKey(pid),playerKey(drop)]);
            if (!drafts.has(request)) drafts.set(request,stamp);
            if (s.currentLeagueId && String(s.currentLeagueId)!==id || request.leagueId && String(request.leagueId)!==id
                || drafts.get(request)!==stamp) return false;
            const matches=(list,key)=>list?.some(item=>String(item)===String(key));
            const read = ownership(league,roster);
            if (!read.ok || read.unavailable.has(String(pid)) || drop && read.blocked.has(String(drop))
                || [roster.locked,roster.settings?.locked].some(v=>['1','true'].includes(String(v).trim().toLowerCase())) || drop && (!matches(roster.players,drop) || !players[drop]?.position)) return false;
            if (!explicit && drop && (replacementConflict(players[pid],players[drop]) || dropRestriction(drop,roster,league))) return false;
            if (league.rosters?.length && league.roster_positions?.length && !explicit && drop) {
                const capacity=league.roster_positions.filter(slot=>!['IR','TAXI','RES','RESERVE'].includes(slot)).length;
                if (capacity!==activeRoster(roster).length) return false;
            }
            return true;
        } catch { return false; }
    }
    // A new recommendation can reuse an existing bid without converting a
    // past manual exception into advice. The saved record is never rewritten.
    function dropRestriction(pid, roster, league) {
        if (!pid) return '';
        const contains = list => [...(list || [])].some(id => String(id) === String(pid));
        if (root._playerTags?.[pid] === 'untouchable' || contains(root.WR?.GmMode?.effects?.(league?.league_id || league?.id)?.untouchable)) return 'Drop marked Untouchable';
        const live = liveRoster(league,roster);
        if (contains(league?.locked_players) || contains(league?.protected_players)
            || [live,roster].some(r=>contains(r?.locked_players) || contains(r?.keepers) || contains(r?.protected_players))) return 'Drop locked or protected';
        if ([live,roster].some(r=>contains(r?.reserve) || contains(r?.taxi) || contains(r?.ir))) return 'Reserve release cannot open an active spot';
        if (league?.rosters?.length && !sameMembership(live,roster)) return 'Roster changed. Refresh league data';
        return '';
    }
    function planFor(request, saved, players, roster, league) {
        const add = players?.[request.pid]?.position || request.position || saved?.position;
        const conflict = plan => !!plan?.dropPid && (replacementConflict(add, players?.[plan.dropPid])
            || dropRestriction(plan.dropPid,roster,league));
        const expected=request.claimRevision===undefined ? root.WR?.WaiverPlans?.revision?.(saved) : request.claimRevision;
        if (request.dropSource==='edited' || request.dropSource==='saved') return {...request,claimRevision:expected};
        const current=conflict(request) ? {...request,dropPid:null,reason:''} : request;
        if (!saved) return expected===undefined ? current : {...current,claimRevision:expected};
        // A scenario changes only the bid. Restore a deliberate, legal
        // same-position drop without borrowing yesterday's recommendation.
        if (current.plannerId && saved.dropPid && !current.dropPid) {
            const held=players?.[saved.dropPid];
            const safe=held?.position && positionOf(held)===positionOf(add) && !conflict(saved)
                && roster?.players?.some(pid=>String(pid)===String(saved.dropPid));
            return {...current,claimRevision:expected,bid:current.bid,dropPid:safe ? String(saved.dropPid) : null,
                dropSource:safe ? 'saved' : null,reason:'',reviewSavedDrop:!safe,requireDropReview:!safe};
        }
        const changed=String(saved.dropPid || '')!==String(current.dropPid || '');
        return {...current,claimRevision:expected,bid:current.plannerId ? current.bid : saved.bid,reviewSavedDrop:changed};
    }
    // Keep the comparison's inputs in memory. Only opaque handles travel with
    // an Alex question, never account, roster or scoring snapshots.
    const reviewHandles = new WeakMap(), reviewInputs = new WeakMap();
    const reviewHandle = fit => reviewHandles.get(fit);
    const lockedGame = (player,week) => ['live','locked','final'].includes(root.App?.WeeklyProj?.gameStatusFor?.(player?.team,week));
    function activeRoster(roster) {
        const reserve = new Set([...(roster.reserve || []), ...(roster.ir || []), ...(roster.taxi || [])].map(String));
        return [...new Set((roster.players || []).map(String))].filter(pid=>!reserve.has(pid));
    }
    function playerState(player,week) {
        if (!player) return null;
        return [player.position,player.fantasy_positions,player.team,player.injury_status,player.active,player.status,
            player.depth_chart_position,player.depth_chart_order,player.age,player.years_exp,player.bye_week,lockedGame(player,week)];
    }
    // Store only evidence for the actual team and add. A provider refresh
    // can change the impact without changing the price, player IDs or week.
    function comparisonState(pid,players,week,league) {
        const s=root.S || root.App?.S || {};
        return [s.statsData?.[pid],s.priorData?.[pid],s.projectionsData?.[pid],
            root.App?.WeeklyProj?.comparisonInputs?.(pid,players[pid],week,league.season)];
    }
    // JSON field order is not evidence. Preserve array order (starter slots,
    // role lists and time series) while comparing maps by key and value.
    const decisionSignature = rows=>JSON.stringify(rows,(_key,value)=>
        value && typeof value==='object' && !Array.isArray(value)
            ? Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])) : value);
    const targetState = (pid,players,week,league) => decisionSignature([
        playerState(players[pid],week),comparisonState(pid,players,week,league),
    ]);
    function waiverState(league,roster,players,week) {
        const app = root.App, s = root.S || app?.S || {}, id = league.league_id || league.id;
        const gm = root.WR?.GmMode?.effects?.(id) || {};
        const active = activeRoster(roster).sort();
        return decisionSignature([
            app?.AccountStorage?.owner?.(),s.myUserId,s.user?.user_id,s.myRosterId,s.platform,s.currentLeagueId,s.season,s.currentWeek,
            id,league.season,league.status,week,league.roster_positions,league.scoring_settings,league.settings,
            listKey(league,'locked_players'),listKey(league,'protected_players'),
            roster.roster_id,roster.owner_id,roster.starters,rosterLists.map(field=>listKey(roster,field)),
            roster.settings?.waiver_budget,roster.settings?.waiver_budget_used,
            active.map(pid=>[pid,playerState(players[pid],week),root._playerTags?.[pid],comparisonState(pid,players,week,league)]),
            gm.faFilters,gm.mode,gm.marketPosture,[...(gm.untouchable || [])].map(String).sort(),
            app?.LI?.sourceLeagueId,app?.LI?.season,app?.LI?._projectedYear,
        ]);
    }
    // The action board and a pending explanation must agree on this exact
    // pair. Never substitute a new target, incumbent or open slot here.
    function currentPlan({plan,league,roster,players,week,permission,skin,handle,horizon}) {
        try {
            const app = root.App;
            if (!plan || !league || !roster || !players || week == null || !permission?.ok) return false;
            const id = String(plan.pid), dropId = plan.dropPid == null ? null : String(plan.dropPid);
            const incoming = players[id], drop = dropId ? players[dropId] : null;
            const targetRole = positionOf(plan.position || plan.pos);
            if (!incoming?.position || !targetRole || targetRole !== positionOf(incoming) || !incoming.team
                || ['FA','FA*'].includes(incoming.team) || incoming.active === false || ['Inactive','Retired'].includes(incoming.status)) return false;
            const expected = reviewInputs.get(handle);
            if (handle && !expected) return false;
            if (expected && (expected.pid !== id || expected.dropPid !== dropId || (horizon && expected.horizon !== horizon)
                || expected.target !== targetState(id,players,week,league)
                || expected.context !== waiverState(league,roster,players,week))) return false;
            if (Object.hasOwn(plan,'injury') && (incoming.injury_status || null) !== plan.injury) return false;
            if (!permission.unavailable || permission.unavailable.has(id)) return false;
            const active = activeRoster(roster);
            const capacity = league.roster_positions.filter(slot=>!['IR','TAXI','RES','RESERVE'].includes(slot)).length;
            if (active.length > capacity || !!dropId !== (active.length === capacity)) return false;
            if (dropId && (!active.includes(dropId) || !drop?.position || drop.injury_status
                || dropRestriction(dropId,roster,league) || replacementConflict(incoming,drop)
                || ['protected','keeper','locked','taxi'].includes(String(root._playerTags?.[dropId]).toLowerCase()))) return false;
            if ((horizon === 'week' || plan.weeklyGain != null) && (lockedGame(incoming,week)
                || active.some(pid=>lockedGame(players[pid],week)))) return false;
            const type = skin?.type || app?.LeagueSkin?.build?.({league})?.type
                || ({0:'redraft',1:'keeper',2:'dynasty',3:'chopped'})[league.settings?.type];
            if (app?.LI?._projectedYear && ['dynasty','keeper'].includes(type)) return false;
            const quoted = pid => app?.PlayerValue?.quote
                ? app.PlayerValue.quote(pid,{league,skin:{type},week})?.value
                : type === 'dynasty' ? app?.LI?.playerScores?.[pid] : null;
            const value = plan.candidateValue ?? plan.value;
            if (!(value > 0) || quoted(id) !== value || (dropId && (plan.dropValue == null
                || quoted(dropId) !== plan.dropValue || plan.dropValue > value))) return false;
            if (plan.faab) {
                const balance = app.FaabPolicy?.read?.(league,roster);
                if (!balance?.bidEligible || plan.faab.hi > balance.remaining || plan.faab.lo < balance.floor) return false;
            }
            return true;
        } catch { return false; }
    }
    const WaiverDropPolicy = Object.freeze({ positionOf, replacementConflict, taggedReplacement, planFor, dropRestriction, draftCurrent,
        currentPlan, reviewHandle, evidenceFor });

    // Price and projected scoring are different measurements. The current
    // week uses the same scored projection as the weekly board. For future
    // weeks use the league's healthy baseline on each playable date and let
    // the lineup optimizer choose that week's replacement, including FLEX.
    function weeklyOutlook(active, slots, options, locked) {
        const board = options.rosState;
        const week = Number(options.week);
        if (!board || !Array.isArray(board.horizon?.weeks)) return null;
        const SS = root.App.StartSit;
        const weeks = [...new Set(board.horizon.weeks.map(Number))]
            .filter(w => Number.isInteger(w) && w >= week && w <= 18 && (!locked || w > week)).sort((a,b)=>a-b);
        const unavailable = { complete:false, total:null, weeks };
        if (!weeks.length) return unavailable;
        const all = new Map();
        function points(player) {
            if (all.has(player.pid)) return all.get(player.pid);
            const scores = [];
            const estimate = board.perWeek?.[player.pid] ?? board.availability?.[player.pid]?.healthyPerWeek;
            for (const w of weeks) {
                if (w === Number(player.bye) || player.unavailable === 'Backup QB' || (w === week && !player.available)) {
                    scores.push(null);
                    continue;
                }
                const pts = w === week ? player.projection
                    : player.rosPoints == null ? null : estimate;
                if (!Number.isFinite(pts)) {
                    all.set(player.pid, null);
                    return null;
                }
                scores.push(pts);
            }
            all.set(player.pid,scores);
            return scores;
        }
        const missing = active.filter(p => !points(p)).map(p => p.pid);
        if (missing.length) return { ...unavailable, missing };
        // Weeks with the same available starters and scores share one solve.
        const grouped = new Map();
        const frames = weeks.map((w,i) => {
            const key = active.map(player=>points(player)[i] ?? 'x').join(',');
            if (!grouped.has(key)) {
                const pool = active.flatMap(player => {
                    const pts = points(player)[i];
                    return pts == null ? [] : [{...player, pts, available:true}];
                });
                grouped.set(key,SS.lineupComparisons(pool,slots));
            }
            return grouped.get(key);
        });
        const total = frames.reduce((sum,frame)=>sum+frame.before.total,0);
        const compare = (drop, add, details = false) => {
            const scores = points(add);
            if (!scores) return null;
            let delta = 0, countLoss = false;
            const changes = [];
            const starters = details ? new Set() : null;
            const incoming = { ...add, available:true };
            for (let i=0; i<weeks.length; i++) {
                const frame = frames[i], before = frame.before;
                incoming.pts = scores[i];
                const after = frame.after(drop?.pid, incoming.pts == null ? null : incoming);
                const change = after.total - before.total;
                countLoss ||= after.count < before.count;
                delta += change;
                if (details) {
                    for (const id of before.pids) starters.add(id);
                    for (const id of after.pids) starters.add(id);
                }
                if (details && (Math.abs(change) > .00001 || after.count !== before.count || after.pids.includes(add.pid))) {
                    changes.push({week:weeks[i], before:+before.total.toFixed(2), after:+after.total.toFixed(2),
                        delta:+change.toFixed(2), starters:after.count,
                        entered:after.pids.filter(id=>!before.pids.includes(id)), left:before.pids.filter(id=>!after.pids.includes(id))});
                }
            }
            return {delta:+delta.toFixed(2), countLoss, changes, starters, incoming:+scores.reduce((sum,n)=>sum+(n ?? 0),0).toFixed(2)};
        };
        return {complete:true,total:+total.toFixed(2),weeks,compare};
    }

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
        const protectedIds = new Set([...(protections || []), ...(league?.locked_players || []),...(options.protectedPids || []), ...(options.lockedPids || []), ...(roster?.locked_players || []), ...(roster?.keepers || []), ...(roster?.protected_players || []), ...(league?.protected_players || [])].map(String));
        const week = options.week ?? root.App?.WeeklyProj?.currentWeek?.() ?? root.S?.nflState?.week ?? null;
        const finite = n => n != null && n !== '' && typeof n !== 'boolean' && Number.isFinite(Number(n)) ? Number(n) : null;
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
        const weeklyLocked = active.some(p => lockedGame(players?.[p.pid],week));
        const partialWeekly = options.allowPartialWeekly && usable.some(p => p.projection == null);
        const weeklyBook = SS?.lineupComparisons?.(usable.map(p=>({...p,pts:p.projection})),slots,partialWeekly);
        const beforeWeekly = weeklyBook?.before || lineup(usable, 'projection', partialWeekly);
        const priced = active.every(p=>p.dhq!=null);
        const priceBook = priced && SS?.lineupComparisons?.(active.map(p=>({...p,pts:p.dhq,available:true})),slots);
        const beforeSeason = priceBook?.before || lineup(active, 'dhq');
        const calendar = weeklyOutlook(active,slots,options,weeklyLocked);
        const beforeRos = calendar ? {total:calendar.total, complete:calendar.complete, weeks:calendar.weeks, missing:calendar.missing} : lineup(active, 'rosPoints');
        beforeWeekly.complete = !weeklyLocked && usable.every(p => p.projection != null);
        beforeWeekly.partial = !!partialWeekly && !weeklyLocked && beforeWeekly.count > beforeWeekly.unscored.length;
        beforeSeason.complete = priced;
        if (!calendar) beforeRos.complete = active.every(p=>p.rosPoints!=null);
        const coverageBook = SS?.lineupComparisons?.(usable.map(p=>({...p,pts:0})),slots);
        const futureBook = SS?.lineupComparisons?.(futureOwned.map(p=>({...p,pts:0,available:true})),slots);
        const upcoming = new Map();
        const rows = [...new Set(slots.flatMap(eligible))].map(pos => {
            const group = usable.filter(p => p.pos === pos);
            return { pos, owned: owned.filter(p => p.pos === pos), actual: group.length, required: dedicated[pos] || 0,
                fillsStarter: known && lineup([...usable,{pos,pid:'__coverage'}], 'coverage').count > coverage };
        });
        const lockedIds = new Set([...(options.lockedPids || []), ...(eligibilityRead.blocked || [])].map(String));
        const zone = (label,extra={}) => ({ need: null, gain: null, weeklyGain: null, rosGain:null, seasonGain: null, benchGain:null,
            dropPid:null, color:'var(--silver)', score:0, short:'Hold', label,...extra });
        function evaluate(pos, value, candidate) {
            const no = (label,extra) => ({hold:zone(label,extra), alternatives:[]});
            if (!known || !slots.some(s => SS.eligiblePlayer(players?.[candidate.pid] || {position: pos}, eligible(s)))) {
                return no(eligibilityRead.reason || 'Roster fit unavailable',{short:'Unknown'});
            }
            if (!candidate.pid) return no('Select a player to compare a legal add/drop',{short:'Unknown'});
            const add = entry(candidate.pid, pos, value);
            const candidateLocked = lockedGame(players?.[add.pid],week);
            if (lockedIds.has(add.pid)) return no('Acquisition is locked for this player.');
            if (eligibilityRead.unavailable.has(add.pid)) return no('Player is already owned in this league');
            if (active.length > capacity) return no('Resolve the existing roster overage before planning an add');
            if (options.priceUnavailable) return no('Current league prices unavailable');
            // Preserve both the listed role and secondary QB eligibility.
            const isQuarterback = p => p.pos === 'QB' || p.fantasy_positions?.some(role=>norm(role)==='QB');
            const drops = active.length < capacity ? [null] : active.filter(p => !protectedIds.has(p.pid)
                && !replacementConflict(add, p)
                && root._playerTags?.[p.pid] !== 'untouchable' && !p.injury
                && p.dhq != null && add.dhq != null && p.dhq <= add.dhq);
            const alternatives = [];
            const canCompare = !candidateLocked && (beforeWeekly.complete || beforeWeekly.partial)
                && (!add.available || add.projection != null);
            const playableAdd = add.available ? {...add,pts:add.projection} : null;
            const coverAdd = add.available ? {...add,pts:0} : null;
            const futureAdd = futurePool([add]).length ? {...add,pts:0,available:true} : null;
            const valueAdd = add.dhq == null ? null : {...add,pts:add.dhq,available:true};
            const hasPrices = priced && !!valueAdd;
            for (const drop of drops) {
                if (drop && isQuarterback(drop) && !isQuarterback(add) && active.filter(isQuarterback).length - 1 < qbDepth) continue;
                if (drop && (drop.pos === 'QB' || positionFloors.some(([role])=>role === drop.pos))) {
                    const available = futureOwned.filter(p => p !== drop && p.pos === drop.pos).length
                        + Number(futureAdd?.pos === drop.pos);
                    if ((drop.pos === 'QB' && available < qbFloor) || positionFloors.some(([role,floor])=>role===drop.pos && available<floor)) continue;
                }
                const afterWeekly = canCompare ? weeklyBook.after(drop?.pid,playableAdd) : null;
                const comparable = afterWeekly && (!partialWeekly || afterWeekly.unscored.join('|') === beforeWeekly.unscored.join('|'));
                // Never count replacing an unscored starter as evidence for an upgrade.
                if (afterWeekly && !comparable) continue;
                const weeklyGain = comparable ? +(afterWeekly.total - beforeWeekly.total).toFixed(2) : null;
                const seasonGain = hasPrices ? Math.round(priceBook.after(drop?.pid,valueAdd).total - beforeSeason.total) : null;
                const valueGain = add.dhq == null ? null : Math.round(add.dhq - (drop?.dhq ?? 0));
                const benchGain = dynasty && hasPrices ? valueGain : null;
                if (coverageBook.after(drop?.pid,coverAdd).count < coverage || futureBook.after(drop?.pid,futureAdd).count < futureCoverage) continue;
                const dated = calendar && (!candidateLocked || !calendar.weeks.includes(Number(week))) ? calendar.compare?.(drop,add) : null;
                const rosGain = calendar ? dated?.delta ?? null
                    : beforeRos.complete && add.rosPoints != null
                        ? +(lineup(active.filter(p=>p!==drop).concat(add),'rosPoints').total - beforeRos.total).toFixed(2) : null;
                if (dated?.countLoss || (!(weeklyGain > 0) && !(seasonGain > 0) && !(benchGain > 0) && !(rosGain > 0))) continue;
                const replacement = !drop || drop.pos === add.pos ? 2
                    : slots.some(slot => eligible(slot).includes(add.pos) && eligible(slot).includes(drop.pos)) ? 1 : 0;
                const replacementNames = ids => ids.map(id => players[id]?.full_name || players[id]?.last_name || id);
                const outgoingIds = comparable ? beforeWeekly.pids.filter(pid=>!afterWeekly.pids.includes(pid)) : [];
                const enteringIds = comparable ? afterWeekly.pids.filter(pid=>!beforeWeekly.pids.includes(pid)) : [];
                alternatives.push({drop, replacement, weeklyGain, rosGain, seasonGain, valueGain, benchGain,
                    weeklyChanges:comparable ? {entered:enteringIds,left:outgoingIds,inNames:replacementNames(enteringIds),outNames:replacementNames(outgoingIds)} : null,
                    partialWeekly:!!beforeWeekly.partial,
                    conditional:!add.available || weeklyGain == null || !options.locksVerified,
                    beforeWeekly:comparable ? +beforeWeekly.total.toFixed(2) : null, afterWeekly:comparable ? +afterWeekly.total.toFixed(2) : null,
                    beforeRos:rosGain == null ? null : beforeRos.total,
                    afterRos:rosGain == null ? null : +(beforeRos.total + rosGain).toFixed(2),
                    availabilityNote:!add.available ? (add.unavailable === 'Bye' ? 'Bye this week' : add.unavailable + ' · return timing unverified') : null,
                    candidateRosPoints:dated?.incoming ?? add.rosPoints, dropPid:drop?.pid || null, dropName:drop?.name || null,
                    candidateProjection:add.projection, projectionEvidence:add.projectionEvidence, dropProjection:drop?.projection ?? null,
                    dropValue:drop?.dhq ?? null, candidateValue:add.dhq, requiresLockCheck:true});
            }
            return { add, candidateLocked, alternatives, hold:zone(drops.length ? 'No measured starting-lineup improvement'
                : 'No safe drop identified. Review roster space or protected players.') };
        }
        let inputState;
        function fit(pos, value, candidate = {}, horizon = options.horizon) {
            const token = [candidate.pid,norm(pos),value].join('|');
            if (!upcoming.has(token)) upcoming.set(token,evaluate(pos,value,candidate));
            const { add, hold, alternatives, candidateLocked } = upcoming.get(token);
            if (!add) return hold;
            const canWait = horizon === 'season' || horizon === 'dynasty';
            if ((weeklyLocked || candidateLocked) && !canWait) return zone('Current-week games have started or finished. A remaining-week lineup with verified locks is required.');
            if (!add.available && !canWait) return zone(add.unavailable + ': no immediate lineup help');
            if (horizon === 'dynasty' && !dynasty) return hold;
            let best = null, bestRank = null;
            for (const next of alternatives) {
                const { weeklyGain:w, rosGain:r, seasonGain:s, benchGain:b, replacement } = next;
                if (horizon === 'week' && !(w > 0)) continue;
                if (horizon === 'season' && !(r > 0)) continue;
                if (horizon === 'dynasty' && !(b > 0)) continue;
                if (horizon === 'both' && !(w != null && r != null && w >= 0 && r >= 0 && (w > 0 || r > 0))) continue;
                if (!horizon && !(w > 0 || s > 0 || b > 0)) continue;
                // Compare the same transaction in every outlook. Preserve the more
                // valuable asset on a weekly tie unless the calendar shows a loss.
                const other = horizon === 'season' ? w : r;
                const safety = other == null ? 1 : other < 0 ? 0 : 2;
                const save = -(next.dropValue ?? 0);
                const rank = horizon === 'dynasty' ? [b,safety,w ?? -Infinity,r ?? -Infinity,replacement]
                    : horizon === 'season' ? [r,safety,w ?? -Infinity,replacement,save]
                    : [w ?? 0,calendar ? safety : 0,replacement,save,safety,other ?? -Infinity,s ?? -Infinity];
                let better = !best;
                if (best) for (let i=0; i<rank.length; i++) {
                    if (rank[i] === bestRank[i]) continue;
                    better = rank[i] > bestRank[i]; break;
                }
                if (better) { best = next; bestRank = rank; }
            }
            if (!best) return hold;
            const ros = horizon === 'season' || (horizon === 'both' && !(best.weeklyGain > 0));
            const longTerm = horizon === 'dynasty';
            const weekly = !longTerm && !ros && best.weeklyGain > 0;
            const gain = longTerm ? best.benchGain : ros ? best.rosGain : weekly ? best.weeklyGain : best.seasonGain > 0 ? best.seasonGain : best.benchGain;
            const benchOnly = !ros && dynasty && !weekly && !(best.seasonGain > 0);
            const fills = rows.find(r => r.pos === norm(pos))?.fillsStarter;
            const metric = longTerm ? 'dynasty roster value' : ros ? 'projected ROS lineup points' : weekly ? 'projected lineup points this week'
                : benchOnly ? 'dynasty bench value' : dynasty ? 'dynasty starter value' : type === 'keeper' ? 'keeper starter value' : 'ROS starter value';
            const notes = ['+' + gain + ' ' + metric, best.dropName ? 'Possible drop: ' + best.dropName : 'Open roster spot'];
            if (!weekly) notes.push(best.weeklyGain == null ? 'Weekly impact unknown'
                : 'This week ' + (best.weeklyGain > 0 ? '+' : '') + best.weeklyGain);
            if (!ros && best.rosGain != null && (calendar?.weeks?.length !== 1 || calendar.weeks[0] !== Number(week))) {
                notes.push('Rest of season ' + (best.rosGain > 0 ? '+' : '') + best.rosGain + ' pts');
            }
            if (best.availabilityNote) notes.push(best.availabilityNote);
            if (!options.locksVerified) notes.push('Check player locks before submitting');
            const { drop, ...terms } = best;
            const dated = best.rosGain != null ? calendar?.compare?.(drop,add,true) : null;
            const compared = new Set([...(dated?.starters || []),...(best.weeklyGain == null ? [] : beforeWeekly.pids),...(best.weeklyChanges?.entered || [])]);
            const conditionalPids = [...compared].filter(pid=>options.conditionalPids?.has(pid));
            const participants = conditionalPids.map(pid=>players?.[pid]?.full_name || pid);
            const participationNotice = participants.length ? 'If they play: ' + participants.join(', ') : null;
            if (participationNotice) notes.push(participationNotice);
            const plan = { ...hold, ...terms, gain, metric, horizon, weeks:calendar?.weeks || null,
                participationNotice, conditionalPids, conditionalParticipation:!!participationNotice,
                seasonChanges:dated?.changes || null, score:benchOnly ? 1 : fills ? 4 : 3,
                short: benchOnly ? 'Dynasty stash' : fills ? 'Coverage' : longTerm ? 'Dynasty upgrade' : 'Starter upgrade',
                need:fills ? {pos,urgency:'deficit'} : null, color:'var(--good)', label:notes.join(' · ') };
            const handle = Object.freeze({});
            reviewHandles.set(plan,handle);
            reviewInputs.set(handle,{ pid:add.pid, dropPid:plan.dropPid, horizon,addValue:plan.candidateValue,dropValue:plan.dropValue,
                target:targetState(add.pid,players,week,league),
                context:inputState ??= waiverState(league,roster,players,week) });
            return plan;
        }
        return { known, reason: eligibilityRead.reason || null, owned, rows, coverage, total: slots.length, fit, week, beforeWeekly, beforeSeason, beforeRos };
    }
    root.App = root.App || {};
    root.App.buildFaRosterRead = buildFaRosterRead;
    root.App.WaiverDropPolicy = WaiverDropPolicy;
    root.App.RecommendationEligibility = { check: eligibility, ownership, ownershipRevision, matchesDirectory, matchesRosterScope, sameMembership };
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
