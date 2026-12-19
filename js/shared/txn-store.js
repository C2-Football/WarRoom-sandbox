// js/shared/txn-store.js — per-league transaction persistence (P0-a data pipeline).
//
// Sleeper transactions are fetched per-week and, today, only for the single open league
// (window.S.transactions, set by provider.hydrate). Empire / cross-league features need
// every league's transactions without re-hydrating each one. This caches a league's
// full weekly transaction set in localStorage (keyed by league+season, TTL'd) and exposes
// readers. It is the substrate for cross-league recent-activity and (later) Owner DNA,
// which is derived from trade history.
//
// fetchLeagueTxns/getCached/recentTrades are on-demand and cheap. hydrateLeagues() does a
// background all-leagues sweep but is OPT-IN — callers (Command Bridge, DNA build) invoke
// it deliberately; it is intentionally not wired into the critical page-load path.
(function () {
    'use strict';

    const KEY = (lid, season) => 'dhq_txns_' + lid + '_' + season;
    const TTL_MS = 6 * 60 * 60 * 1000;  // 6h — transactions are append-only within a week
    const failedRefreshes = new Set();
    // Share in-flight network reads between Waivers, Analytics and trade history.
    const pending = new Map(), unpersisted = new Map(), observers = new Set();
    function subscribe(listener) {
        observers.add(listener);
        return () => observers.delete(listener);
    }
    function notify(lid, season, activity) {
        const app=window.App, intel=app?.LI, state=window.S || app?.S;
        const league=state?.leagues?.find?.(l=>String(l.league_id ?? l.id)===String(lid) && String(l.season)===String(season));
        if (league && app.FaabPolicy?.market && String(state?.currentLeagueId)===String(lid)
            && String(intel?.sourceLeagueId)===String(lid) && String(intel?.season)===String(season)
            && Object.isExtensible(intel)) Object.assign(intel,app.FaabPolicy.market(league,state.players,activity));
        for (const observer of observers) {
            try { observer(String(lid), String(season), activity); }
            catch (error) { window.dhqLog?.('txns.observer',error); }
        }
    }

    function store() { return window.App && window.App.DhqStorage; }

    function ctx(nflState) {
        const ns = nflState || (window.S && window.S.nflState) || (window.App && window.App.LI && window.App.LI.nflState) || {};
        const season = String(ns.season || (window.S && window.S.currentSeason) || new Date().getFullYear());
        const week = Number(ns.display_week || ns.week || 0);
        const offseason = !ns.season_type || ns.season_type === 'off' || week <= 1;
        return { season, week, offseason };
    }

    // fetchTransactions is the native Sleeper feed. A connector's hydrated
    // transaction rows do not make its league ID valid for this endpoint.
    function hasFeed(lid, opts = {}) {
        if (!lid || /^(mfl|espn|yahoo)_/i.test(String(lid))) return false;
        const state = window.S || {}, app = window.App || {};
        const match = league => String(league?.league_id ?? league?.id ?? '') === String(lid);
        if (opts.league && !match(opts.league)) return false;
        const current = !state.currentLeagueId || String(state.currentLeagueId) === String(lid);
        const league = opts.league || (match(state.league) ? state.league : state.leagues?.find?.(match)) || {league_id:lid};
        const provider = app.Platforms?.getForLeague?.(league);
        const platform = app.FaabPolicy?.platform?.(league) || league._platform || league.platform
            || (league._mfl ? 'mfl' : league._espn ? 'espn' : league._yahoo ? 'yahoo' : current && state.platform)
            || provider?.id || 'sleeper';
        if ([platform, opts.platform, provider?.id].some(id => id && String(id).toLowerCase() !== 'sleeper')) return false;
        const denied = v => ['false','0'].includes(String(v).trim().toLowerCase());
        if (denied(provider?.capabilities?.hasTransactions)) return false;
        return !opts.faab || !(denied(provider?.capabilities?.hasFaab) || app.FaabPolicy?.supportsHistory?.(league) === false);
    }

    // Sync read of the cached transaction array for a league (current season by default).
    function getCached(lid, season) {
        if (!hasFeed(lid)) return [];
        const c = record(KEY(lid,season || ctx().season));
        return (c && Array.isArray(c.txns)) ? c.txns : [];
    }

    function record(key) {
        const temp=unpersisted.get(key);
        let saved;
        try { saved=store()?.get(key,null); } catch (_) { /* use volatile storage */ }
        if (temp && (!saved || temp.ts>=saved.ts)) return temp;
        return saved;
    }

    function scope(lid,opts) {
        const c=ctx(opts.nflState), season=opts.season || opts.league?.season || c.season;
        const maxWeek=c.offseason || String(season)!==c.season ? 18 : Math.min(18,Math.max(0,c.week || 18));
        return {key:KEY(lid, season),season,maxWeek};
    }
    function result(status, row, error = null, failedWeeks = []) {
        return {
            status, txns: Array.isArray(row?.txns) ? row.txns : [],
            failedWaivers: Array.isArray(row?.failedWaivers) ? row.failedWaivers : [],
            fetchedAt: row?.ts || null, error, failedWeeks, hasCache: !!row,
        };
    }
    // Only complete current reads can establish bid history. The historical
    // reader may still show a dated list after a failed update.
    function getVerified(lid,opts={}) {
        if (!hasFeed(lid,opts)) return null;
        const {key,season,maxWeek}=scope(lid,opts);
        if (failedRefreshes.has(key)) return null;
        const row=record(key);
        try {
            if (row?.ts && Number(window.localStorage?.getItem(key+'_failed'))===row.ts) return null;
        } catch (_) { /* no persistent storage */ }
        if (String(row?.season)!==String(season) || row?.complete!==true || !Array.isArray(row?.txns)
            || !Number.isInteger(row.maxWeek) || row.maxWeek<maxWeek || row.maxWeek>18
            || !Number.isFinite(row.ts) || row.ts<=0 || Date.now()<row.ts || Date.now()-row.ts>=TTL_MS) return null;
        return result('fresh',row);
    }

    async function fetchLeagueActivity(lid, opts={}) {
        if (!hasFeed(lid,opts)) return result('unavailable',null,'The league provider does not supply this activity feed.');
        const {key,season,maxWeek}=scope(lid,opts);
        const running=pending.get(key);
        if (running && running.maxWeek===maxWeek) return running.promise;
        const fresh=!opts.force && getVerified(lid,opts);
        if (fresh) return fresh;
        const ticket={maxWeek};
        pending.set(key,ticket);
        const active=()=>pending.get(key)===ticket && scope(lid,opts).maxWeek===maxWeek;
        ticket.promise=readActivity(lid,key,season,maxWeek,active).then(activity=>{
            if (!active()) return result('unavailable',null,'Activity changed while loading.');
            pending.delete(key);
            notify(lid,season,activity);
            return activity;
        }).finally(()=>{ if (pending.get(key)===ticket) pending.delete(key); });
        return ticket.promise;
    }
    async function readActivity(lid,key,season,maxWeek,active) {
        const st=store(), cached=record(key), hasCache=!!cached && Array.isArray(cached.txns);
        const unavailable = (error, failedWeeks = []) => {
            failedRefreshes.add(key);
            if (hasCache && cached.ts && record(key)?.ts===cached.ts) {
                try { window.localStorage?.setItem(key+'_failed',String(cached.ts)); } catch (_) { /* memory only */ }
            }
            return result(hasCache ? 'stale' : 'unavailable', hasCache ? cached : null, error, failedWeeks);
        };
        if (typeof window.fetchTransactions !== 'function') return unavailable('Transaction activity is unavailable. Retry when the league connection is ready.');
        // Offseason: scan all 18 weeks for offseason trades; in-season: up to current week.
        const fetches = [];
        for (let w = 0; w <= maxWeek; w++) {
            fetches.push(Promise.resolve().then(() => window.fetchTransactions(lid, w)).then(rows => {
                if (!Array.isArray(rows)) throw new Error('Invalid transaction response');
                return { rows, week: w };
            }).catch(() => ({ rows: null, week: w })));
        }
        const results = await Promise.all(fetches);
        if (!active()) return result('unavailable',null,'Activity changed while loading.');
        const failedWeeks = results.filter(r => !r.rows).map(r => r.week);
        if (failedWeeks.length) return unavailable('Transaction activity could not be refreshed for every week. Retry to check manager activity.', failedWeeks);
        const all = results.flatMap(r=>r.rows.map(t=>t?.type==='trade' && t.leg==null && t.week==null ? {...t,leg:r.week} : t))
            .filter(t => t && t.type && (t.league_id==null || String(t.league_id)===String(lid))
                && (t.season==null || String(t.season)===String(season)));
        const txns = all.filter(t => t.status !== 'failed');
        // Failed WAIVER claims are kept separately: a losing FAAB bid is real
        // willingness-to-pay evidence (the FAAB engine's best input), but every
        // existing reader of `txns` assumes completed transactions only — so
        // the main array's contract is unchanged.
        const failedWaivers = all.filter(t => t.status === 'failed' && t.type === 'waiver' && Number(t.settings && t.settings.waiver_bid) > 0);
        // Another tab may finish the following week's refresh first.
        const existing=record(key);
        if (existing?.complete && existing.maxWeek>maxWeek && existing.maxWeek<=18 && Array.isArray(existing.txns)
            && existing.ts>=Date.now()-TTL_MS && existing.ts<=Date.now() && existing.ts>(cached?.ts || 0))
            return result('fresh',existing);
        const next = { ts: Date.now(), season, complete: true, maxWeek, txns, failedWaivers };
        failedRefreshes.delete(key);
        let persisted=false;
        try { persisted=!!st && st.set(key, next)!==false; }
        catch (e) { window.dhqLog?.('txns.cache', e); }
        if (persisted) unpersisted.delete(key);
        else unpersisted.set(key,next);
        try { window.localStorage?.removeItem(key+'_failed'); } catch (_) { /* memory only */ }
        return result('fresh', next);
    }

    // Preserve the array API for history consumers. Failed refreshes return
    // earlier history when available, never a newly fabricated empty ledger.
    async function fetchLeagueTxns(lid, opts) {
        const activity = await fetchLeagueActivity(lid, opts);
        if (activity.status !== 'fresh' && (opts?.requireComplete || !activity.hasCache)) {
            const error = new Error(activity.error);
            error.code = 'ACTIVITY_UNAVAILABLE'; error.activity = activity;
            throw error;
        }
        return activity.txns;
    }

    function getFailedWaivers(lid, season) {
        return getVerified(lid,{season,faab:true})?.failedWaivers || [];
    }

    // Background-populate every given league's cache (yields between leagues so a heavy
    // league can't freeze the caller; respects per-league TTL). Returns { [lid]: txns }.
    async function hydrateLeagues(leagues, opts) {
        const out = {};
        for (const l of (leagues || [])) {
            const lid = l && (l.league_id || l.id);
            const options = {...opts, league:l};
            if (!hasFeed(lid,options)) continue;
            await new Promise(r => setTimeout(r, 0));
            try { out[lid] = await fetchLeagueTxns(lid, options); } catch (e) { out[lid] = getCached(lid, options.season || l.season); }
        }
        return out;
    }

    // Most-recent completed trades for a league (newest first), from cache.
    function recentTrades(lid, limit) {
        return getCached(lid)
            .filter(t => t.type === 'trade')
            .sort((a, b) => (b.status_updated || b.created || 0) - (a.status_updated || a.created || 0))
            .slice(0, limit || 10);
    }

    window.addEventListener?.('storage',event=>{
        const parts=/^dhq_txns_(.+)_(\d{4})(?:_failed)?$/.exec(event.key || '');
        if (!parts) return;
        const [,lid,season]=parts, key=KEY(lid,season);
        if (event.key===key) {
            unpersisted.delete(key);
            failedRefreshes.delete(key);
        }
        const activity=getVerified(lid,{season});
        notify(lid,season,activity || result('unavailable',null));
    });
    window.WrTxns = { ttl:TTL_MS, fetchLeagueTxns, fetchLeagueActivity, getVerified, subscribe, hydrateLeagues, getCached, getFailedWaivers, recentTrades };
})();
