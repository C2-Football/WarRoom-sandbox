/* global module */
// One exchange assumption for DHQ package estimates. The balance remains in FAAB.
(function(root) {
    'use strict';
    const rate = 2;
    const amount = x => (typeof x === 'number' || typeof x === 'string' && /^\d+$/.test(x.trim())) &&
        Number.isSafeInteger(Number(x) * rate) && Number.isInteger(Number(x)) && Number(x) >= 0 ? Number(x) : null;
    const toDhq = units => amount(units) == null ? null : Math.round(Number(units) * rate);
    // Some connected providers expose transactions but no structured bid
    // amounts. A league key or capability flag must never opt them into a
    // Sleeper request, even before all provider scripts have registered.
    const provider = league => root.App?.Platforms?.getForLeague?.(league);
    function platform(league) {
        const id = String(league?.league_id ?? league?.id ?? '');
        const marker = league?._platform || league?.platform || (league?._mfl ? 'mfl' : league?._espn ? 'espn'
            : league?._yahoo ? 'yahoo' : /^(mfl|espn|yahoo)_/i.exec(id)?.[1]);
        // Only the active league may inherit a platform from the session.
        // Cross-league readers pass other leagues while this tab stays open.
        const currentId = root.S?.currentLeagueId ?? root.S?.league?.league_id ?? root.S?.league?.id;
        const active = id && currentId != null && String(currentId) === id;
        const registered = provider(league)?.id;
        return String(marker || (registered !== 'sleeper' && registered) || (active && root.S?.platform) || 'sleeper').trim().toLowerCase();
    }
    const denied = value => ['false','0'].includes(String(value).trim().toLowerCase());
    const supportsFaab = league => platform(league) === 'sleeper' && !denied(provider(league)?.capabilities?.hasFaab);
    const supportsHistory = league => supportsFaab(league) && !denied(provider(league)?.capabilities?.hasTransactions);
    function read(league, roster, options = {}) {
        const st = league?.settings || {};
        const leagueId = league?.league_id ?? league?.id;
        const same = (a,b) => a == null || b == null || String(a) === String(b);
        const match = r => same(r?.owner_id,roster?.owner_id) && (root.App?.RecommendationEligibility?.matchesRosterScope?.(league,r)
            ?? (same(r?.league_id,leagueId) && same(r?.season,league?.season)));
        const scoped = roster?.roster_id != null && Array.isArray(league?.rosters) && league.rosters.length
            ? league.rosters.filter(r => String(r?.roster_id) === String(roster.roster_id))
            : [roster];
        const owned = r => r?.owner_id != null && String(r.owner_id).trim() !== '';
        const source = owned(roster) && scoped.length === 1 && owned(scoped[0]) && match(roster) && match(scoped[0]) ? scoped[0] : null;
        const structured = supportsFaab(league);
        const budget = structured ? amount(st.waiver_budget ?? source?.settings?.waiver_budget) : null;
        const isFAAB = structured && (Number(st.waiver_type) === 2 || budget > 0);
        const used = structured ? amount(source?.settings?.waiver_budget_used) : null;
        const spent = budget != null && used > budget ? null : used;
        const remaining = budget != null && spent != null && isFAAB ? budget-spent : null;
        const configured = structured ? amount(st.waiver_budget_min) : null;
        const gm = amount(options.minBidOverride ?? (leagueId != null ? root.WR?.GmMode?.effects?.(leagueId)?.faabMinBid : null));
        // An unspecified floor keeps the previous conservative $1 planning rule.
        // Never publish that assumption as a league setting.
        const strategy = structured && gm > (configured ?? 0) && (configured != null || st.waiver_budget_min == null);
        const minBid = strategy ? gm : configured;
        const floor = minBid ?? (structured && st.waiver_budget_min == null ? 1 : null);
        const caps = provider(league)?.capabilities;
        const permitted = root.App?.LeagueSkin?.transactionAccess?.(league,caps)?.waivers ??
            (![st.waivers_enabled,st.waiversEnabled,caps?.hasWaivers,caps?.supportsWaivers].some(v=>[false,0,'0','false'].includes(v))
                && Number(st.disable_waivers)!==1 && Number(st.disable_adds)!==1);
        const disabled = !permitted || root.App?.LeagueSkin?.decisionAccess?.(league,source)?.canAdd===false || league?.status === 'complete' ||
            !!root.App?.Chopped?.spectator?.(league,source);
        const bidEligible = !disabled && budget > 0 && remaining != null && floor != null && remaining >= floor;
        return { leagueId, season:league?.season, rosterId:source?.roster_id, isFAAB, budget, spent, remaining, minBid, floor,
            disabled, minimumSource:!structured ? 'unavailable' : strategy ? 'strategy' : configured != null ? 'league' : floor == null ? 'invalid' : 'assumed',
            bidEligible, rate };
    }
    // An empty field means "no planned maximum". A stated zero is a bid
    // and must meet the configured league or strategy minimum.
    function plannedBid(league,roster,raw) {
        const {isFAAB,remaining,minBid,disabled,minimumSource}=read(league,roster);
        const fail=reason=>({ok:false,bid:null,reason});
        if (disabled) return fail('Waiver additions are disabled.');
        if (!isFAAB || raw==null || String(raw).trim()==='') return {ok:true,bid:null};
        if (minimumSource==='invalid') return fail('Verify the minimum bid.');
        const bid=amount(raw), minimum=minBid ?? 0;
        if (remaining!=null && minimum>remaining) return fail('Remaining FAAB is below the minimum bid.');
        if (bid!=null && bid<minimum) return fail('Minimum bid $'+minimum);
        if (remaining==null && bid==null) return fail('Enter a whole-dollar maximum of $'+minimum+' or more.');
        if (remaining!=null && (bid==null || bid>remaining)) return fail('Use a whole-dollar maximum from $'+minimum+' to $'+remaining+' within your remaining budget.');
        return {ok:true,bid};
    }
    function transfer(units,budget) {
        const value = toDhq(units);
        if (value == null) return null;
        const share = amount(budget) > 0 ? Math.round(units * 1000 / budget) / 10 : null;
        return { units:Number(units), value, rate, share, label:(share == null ? '' : share + '% of budget · ') +
            value.toLocaleString() + ' DHQ at ' + rate + '/FAAB' };
    }
    function isComplete(txn,league) {
        return txn?.status === 'complete' &&
            (txn.league_id == null || !league || String(txn.league_id) === String(league.league_id ?? league.id)) &&
            (txn.season == null || league?.season == null || String(txn.season) === String(league.season));
    }
    function completed(txns, league, budget) {
        if (!(budget > 0) || !supportsHistory(league)) return [];
        const seen = new Set(), rows = [];
        for (const t of txns || []) {
            if (t?.type !== 'waiver' || !isComplete(t,league)) continue;
            const ids = Object.keys(t.adds || {}), bid = amount(t.settings?.waiver_bid);
            if (ids.length !== 1 || bid == null || bid > budget) continue;
            const pid = ids[0], rosterId = t.adds[pid] ?? t.roster_ids?.[0];
            const key = t.transaction_id ?? JSON.stringify([pid,rosterId,t.created,t.leg,bid]);
            if (seen.has(String(key))) continue;
            seen.add(String(key));
            rows.push({week:Number(t.leg)||null,created:t.created,pid,bid,pct:bid/budget*100,rosterId,won:true});
        }
        return rows.sort((a,b)=>(b.week||0)-(a.week||0) || (b.created||0)-(a.created||0));
    }
    function summarize(amounts) {
        const bids = amounts.map(amount).filter(x=>x != null).sort((a,b)=>a-b);
        const quantile = q => {
            const x=(bids.length-1)*q, i=Math.floor(x);
            return bids[i]+(bids[Math.ceil(x)]-bids[i])*(x-i);
        };
        const avg=bids.length ? +(bids.reduce((sum,value)=>sum+value,0)/bids.length).toFixed(1) : null;
        return { sampleSize:bids.length, avg, low:bids.length>=5 ? Math.floor(quantile(.25)) : null,
            median:bids.length>=5 ? Math.round(quantile(.5)) : null, high:bids.length>=5 ? Math.ceil(quantile(.75)) : null };
    }
    function position(raw) {
        const key = String(raw || '').trim().toUpperCase();
        if (!key) return '';
        if (['K','PK'].includes(key)) return 'K';
        if (['D/ST','D-ST','DST','DEF'].includes(key)) return 'DEF';
        return root.App?.WaiverDropPolicy?.positionOf?.(key) || root.App?.normPos?.(key) ||
            ({ DE:'DL', DT:'DL', CB:'DB', S:'DB', EDGE:'DL', FS:'DB', SS:'DB', OLB:'LB', ILB:'LB' }[key] || key);
    }
    // Use the same sample in the market, claim editor, planner and league detail.
    // No quantile is actionable below five completed, position-matched claims.
    function groups(rows, players) {
        const byPosition = new Map();
        for (const row of rows) {
            const pos = position(players?.[row.pid]?.position);
            if (!pos) continue;
            if (!byPosition.has(pos)) byPosition.set(pos, []);
            byPosition.get(pos).push(row);
        }
        return byPosition;
    }
    function winningBids(txns,league,players) {
        const result=[];
        for (const row of completed(txns,league,read(league).budget)) {
            const pos=position(players?.[row.pid]?.position);
            if (!['QB','RB','WR','TE','K','DEF','DL','LB','DB'].includes(pos)) continue;
            result.push({season:league.season,pid:row.pid,pos,bid:row.bid,rosterId:row.rosterId,week:row.week});
        }
        return result;
    }
    function summarizeByPosition(rows) {
        const groups=new Map();
        for (const row of rows) {
            const pos=position(row.pos), cost=amount(row.bid);
            if (!pos || cost==null) continue;
            if (!groups.has(pos)) groups.set(pos,[]);
            groups.get(pos).push(cost);
        }
        return Object.fromEntries([...groups].map(([pos,bids])=>{
            const total=bids.reduce((sum,bid)=>sum+bid,0);
            const range=summarize(bids);
            return [pos,{...range,total,count:bids.length,p75:range.high}];
        }));
    }
    // The only current-season price map. Missing activity is different from a
    // verified empty market, and neither can produce a numerical bid range.
    function market(league,players,activity) {
        const supported=!!league && supportsHistory(league) && read(league).budget>0;
        if (supported && activity===undefined) activity=root.WrTxns?.getVerified?.(league.league_id ?? league.id,
            {league,season:league.season,faab:true});
        const fresh=supported && activity?.status==='fresh' && Array.isArray(activity?.txns);
        const faabTxns=fresh ? winningBids(activity.txns,league,players) : [];
        return {faabStatus:!supported ? 'off' : fresh ? 'fresh' : 'unavailable',
            faabAsOf:fresh ? activity.fetchedAt || null : null,
            faabTxns,faabByPos:summarizeByPosition(faabTxns),totalFAABTxns:faabTxns.length};
    }
    // One complete read per active period, including while another tab updates
    // the same league. This subscription is owned by the mounted view.
    function observeHistory(league, publish) {
        const id=league?.league_id ?? league?.id, season=league?.season;
        const feed=root.WrTxns, options={league,season,faab:true,requireComplete:true};
        if (!id || !supportsHistory(league) || !feed?.fetchLeagueTxns) {
            publish(null);
            return ()=>{};
        }
        let alive=true, revision=0, timer;
        const update=(rows,at)=>{
            if (!alive) return;
            revision++;
            root.clearTimeout?.(timer);
            const ok=Array.isArray(rows) && supportsHistory(league) && String(league.season)===String(season)
                && String(league.league_id ?? league.id)===String(id);
            publish(ok ? rows : null,ok ? at : null);
            if (ok && at>0 && feed.ttl && root.document) {
                timer=root.setTimeout?.(()=>{ update(null); if(!root.document.hidden)refresh(); },
                    Math.max(100,at+feed.ttl-Date.now()+1));
            }
        };
        const refresh=()=>{
            const current=revision;
            if (!alive || !supportsHistory(league)) return;
            Promise.resolve().then(()=>alive && feed.fetchLeagueTxns(id,options)).then(rows=>{
                // The subscription delivers network updates first. A slower
                // initial read may not overwrite that update.
                if (alive && revision===current) update(rows,feed.getVerified?.(id,options)?.fetchedAt);
            }).catch(()=>{ if (revision===current) update(null); });
        };
        const unsubscribe=feed.subscribe?.((lid,year,activity)=>{
            if (String(id)===lid && String(season)===year)
                update(activity.status==='fresh' ? activity.txns : null,activity.fetchedAt);
        });
        const resume=()=>{ if(!root.document?.hidden)refresh(); };
        root.document?.addEventListener?.('visibilitychange',resume);
        root.addEventListener?.('pageshow',resume);
        refresh();
        return ()=>{
            alive=false;
            root.clearTimeout?.(timer);
            root.document?.removeEventListener?.('visibilitychange',resume);
            root.removeEventListener?.('pageshow',resume);
            unsubscribe?.();
        };
    }
    function history(txns, league, roster, players) {
        const { budget, remaining, minBid, minimumSource } = read(league, roster);
        const samples = groups(completed(txns, league, budget), players);
        const ranges = new Map();
        return pos => {
            const key = position(pos);
            if (!ranges.has(key)) ranges.set(key, Object.freeze({
                ...summarize((samples.get(key) || []).map(row => row.bid)),
                budget, remaining, minBid, minimumSource,
                basis:'Middle 50% of completed winning bids at this position in this league; descriptive history, not a predicted winning bid.'
            }));
            return ranges.get(key);
        };
    }
    const api = Object.freeze({ platform, supportsFaab, supportsHistory, amount, read, rate, toDhq, plannedBid, transfer, isComplete, completed, summarize,
        position, groups, history, observeHistory, winningBids, summarizeByPosition, market });
    (root.App = root.App || {}).FaabPolicy = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
