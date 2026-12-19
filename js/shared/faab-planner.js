/* global module */
// Private FAAB scenarios. Claim plans remain separate until the manager reviews one.
(function (root) {
    'use strict';
    const WR = root.WR = root.WR || {};
    const policy = () => root.App.FaabPolicy;
    const accountApi = () => root.OD || root.App?.OD;
    const id = league => String(league?.league_id || league?.id || '');
    const scope = league => {
        const claimScope = WR.WaiverPlans?.scope(league);
        return claimScope && /^20\d{2}$/.test(league?.season) ? 'wr_faab_board_v2:' + claimScope : null;
    };
    const account = () => WR.WaiverPlans?.account();
    // Cloud rows are keyed to Sleeper's season-specific league ID. Connectors
    // that reuse IDs across years keep their seasons in separate device keys.
    function syncAvailable(league) {
        const api = accountApi();
        return !!((league?._platform || root.S?.platform || 'sleeper') === 'sleeper'
            && api?.getSessionToken?.() && api?.isConfigured?.() && api.loadTargets && api.saveTargets);
    }
    const money = raw => raw === null || raw === undefined || raw === '' ? null : policy().amount(raw);
    const valid = raw => raw == null || raw === '' || money(raw) != null;
    const clean = raw => String(raw ?? '').trim();
    const empty = () => ({ startingBudget:null, targets:[] });

    function parse(data) {
        if (!data || !Array.isArray(data.targets) || !valid(data.startingBudget)) return null;
        const seen = new Set(), targets = [];
        for (const [i, item] of data.targets.entries()) {
            if (!item || !valid(item.cost) || typeof item.name !== 'string' || !clean(item.name)) return null;
            let rowId = clean(item.id) || 't' + i;
            while (seen.has(rowId)) rowId += '-';
            seen.add(rowId);
            targets.push({ id:rowId, name:clean(item.name), pos:policy().position(item.pos) || '?',
                cost:money(item.cost), playerId:clean(item.playerId ?? item.pid) || null });
        }
        return {startingBudget:money(data.startingBudget), targets};
    }
    function add(plan, target) {
        const playerId = clean(target?.playerId) || null;
        const name = clean(target?.name);
        if (!name || !valid(target?.cost)) return null;
        if (plan.targets.some(row => playerId ? row.playerId === playerId
            : !row.playerId && row.name.toLowerCase() === name.toLowerCase())) return null;
        return parse({...plan, targets:[...plan.targets, { ...target, name, playerId }]});
    }
    function move(plan, from, to) {
        if (![from,to].every(n => Number.isInteger(n) && n >= 0 && n < plan.targets.length) || from === to) return plan;
        const targets = plan.targets.slice();
        targets.splice(to,0,...targets.splice(from,1));
        return { ...plan,targets };
    }
    // A plan may deliberately exceed the balance. Preserve the scenario and
    // flag the full exposure, including bids that exceed a smaller custom cap.
    function evaluate(plan, ledger) {
        const limit = plan.startingBudget ?? ledger.remaining;
        let total=0, unpriced=0, overflow=false;
        const targets = plan.targets.map(row => {
            const price = money(row.cost);
            if (price == null) unpriced++;
            else if (!Number.isSafeInteger(total + price)) overflow=true;
            else total += price;
            return { ...row, cost:price, after:limit == null || overflow ? null : limit - total,
                belowMinimum:price != null && ledger.minBid != null && price < ledger.minBid,
                overBalance:price != null && ledger.remaining != null && price > ledger.remaining };
        });
        return { targets, limit, unpriced, total:overflow ? null : total, overflow,
            after:limit == null || overflow ? null : limit - total,
            actualAfter:ledger.remaining == null || overflow ? null : ledger.remaining - total };
    }

    const pending = new Map();
    function requireScope(league,key) {
        if (!key || key !== scope(league)) throw new Error('Account or league changed.');
    }
    function read(key) {
        if (!key) return null;
        const local = root.localStorage.getItem(key);
        if (!local) return null;
        const record = JSON.parse(local);
        const plan = parse(record?.plan);
        if (!plan || !Number.isSafeInteger(record.version)) throw new Error('Unreadable saved plan.');
        return { ...record, plan };
    }
    function store(league,key,state) {
        requireScope(league,key);
        const text = JSON.stringify(state);
        root.localStorage.setItem(key, text);
        if (root.localStorage.getItem(key) !== text) throw new Error('Plan could not be saved.');
        return state;
    }
    function device(local, key, status) {
        return {key,version:local?.version || 0, plan:local?.plan || empty(), revision:local?.revision,
            dirty:!!local?.dirty, status};
    }
    async function open(league,key=scope(league)) {
        requireScope(league,key);
        if (pending.has(key)) await pending.get(key).catch(() => null);
        return load(league,key);
    }
    async function load(league,key) {
        requireScope(league,key);
        const local = read(key);
        if (!syncAvailable(league)) return device(local,key,'device');
        let remote;
        try {
            remote = await accountApi().loadTargets(id(league),account());
        } catch (_) {
            requireScope(league,key);
            return device(read(key),key,'offline');
        }
        requireScope(league,key);
        const current = read(key);
        if (current?.version !== local?.version) return device(current,key,current?.dirty ? 'pending' : 'saved');
        const revision = remote?.revision ?? null;
        const plan = remote ? parse(remote) : empty();
        if (!plan || (remote && !revision)) throw new Error('Unavailable account plan.');
        if (current?.dirty && JSON.stringify(plan) !== JSON.stringify(current.plan)) {
            if (current.revision !== revision && (remote || current.revision)) return { ...device(current,key,'conflict'), other:{revision,plan} };
            return { ...device(current,key,'pending'), revision };
        }
        const changed = !current || current.revision !== revision || JSON.stringify(current.plan)!==JSON.stringify(plan);
        const next = {plan, revision, version:(current?.version || 0) + Number(changed && !!(current || remote)), dirty:false};
        if (!current && !remote) return device(next,key,'saved');
        return device(store(league,key,next),key,'saved');
    }
    function unchanged(league,state) {
        requireScope(league,state.key);
        const current=read(state.key);
        if ((current?.version || 0)!==state.version || JSON.stringify(current?.plan || empty())!==JSON.stringify(state.plan))
            throw new Error('Plan changed in another tab.');
        return current;
    }
    function matches(league,request) {
        if (!request?.plannerId) return true;
        try {
            const key=scope(league);
            if (!key || request.scope!==WR.WaiverPlans.scope(league)) return false;
            const row=read(key)?.plan.targets.find(t=>t.id===request.plannerId);
            return !!row && row.playerId===request.pid && row.cost===request.bid;
        } catch (_) { return false; }
    }

    // Save only from an explicit edit. Serialize account writes per scope,
    // skipping superseded edits while retaining the latest on-device version.
    function save(league, state, draft) {
        const {key} = state;
        requireScope(league,key);
        const current = unchanged(league,state);
        const plan = parse(draft);
        if (!plan) throw new Error('Invalid plan.');
        const version = state.version + 1;
        const revision = state.status === 'conflict' ? state.other.revision : current?.revision ?? state.revision;
        const next = store(league,key,{plan,version,revision,dirty:true});
        const remote = syncAvailable(league);
        const initial = device(next,key,remote ? 'saving' : 'device');
        if (!remote) return {initial, done:Promise.resolve(initial)};
        const finish = async () => {
            requireScope(league,key);
            const latest = read(key);
            if (latest?.version !== version || JSON.stringify(latest.plan)!==JSON.stringify(plan)) return null;
            // There is no read receipt after an interrupted first load. Re-read
            // before attempting to write or discard any remote targets.
            if (latest.revision === undefined) return load(league,key);
            try {
                const saved = await accountApi().saveTargets(id(league),account(),latest.plan,latest.revision);
                requireScope(league,key);
                const active = read(key);
                if (!saved || !active || active.revision !== latest.revision) return null;
                if (active.version<version || active.version===version && JSON.stringify(active.plan)!==JSON.stringify(plan)) return null;
                const dirty = active.version !== version;
                store(league,key,{...active,revision:saved,dirty});
                return dirty ? null : device(read(key),key,'saved');
            } catch (error) {
                requireScope(league,key);
                if (error.code === 'PLAN_CHANGED') return load(league,key);
                return device(read(key),key,'offline');
            }
        };
        const done = (pending.get(key) || Promise.resolve()).catch(() => null).then(finish);
        pending.set(key, done);
        const cleanUp = () => { if (pending.get(key) === done) pending.delete(key); };
        done.then(cleanUp,cleanUp);
        return {initial,done};
    }
    const api = Object.freeze({ scope, syncAvailable, empty, parse, add, move, evaluate, open, save, matches, unchanged });
    WR.FaabPlanner = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
