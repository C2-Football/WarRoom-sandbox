/* global module */
// Private, editable waiver plans. Local planning only; no provider claims are submitted.
(function (root) {
    'use strict';
    const account = () => {
        const authenticated = (root.App?.OD || root.OD)?.getCurrentUserId?.();
        if (authenticated) return 'account:' + authenticated;
        return (root.S?.platform || 'sleeper') === 'sleeper' && root.S?.user?.user_id ? 'sleeper:' + root.S.user.user_id : null;
    };
    const platform = league => root.App?.FaabPolicy?.platform?.(league) || league?._platform || root.S?.platform || 'sleeper';
    function scope(league) {
        const owner = account(), id = league?.league_id || league?.id;
        const source = platform(league);
        if (owner?.startsWith('sleeper:') && source !== 'sleeper') return null;
        return owner && id ? 'wr_waiver_plans_v1:' + [owner, source, id, league?.season || ''].map(encodeURIComponent).join(':') : null;
    }
    function normalize(plan) {
        if (!plan || plan.pid == null || String(plan.pid) === '') return null;
        const bid = plan.bid == null || plan.bid === '' ? null : Number(plan.bid);
        if (bid != null && (!Number.isInteger(bid) || bid < 0)) return null;
        const pid = String(plan.pid);
        return { id: String(plan.id || 'claim:' + pid), pid, dropPid: plan.dropPid == null || plan.dropPid === '' ? null : String(plan.dropPid), bid,
            position: String(plan.position || ''), reason: String(plan.reason || '').slice(0, 1200), source: String(plan.source || 'waiver-plan'),
            createdAt: Number(plan.createdAt) || Date.now(), updatedAt: Number(plan.updatedAt) || Date.now() };
    }
    function list(league) {
        const key = scope(league);
        if (!key) return [];
        try {
            const saved = JSON.parse(root.localStorage.getItem(key) || '[]'), seen = new Set();
            return (Array.isArray(saved) ? saved : []).map(normalize).filter(plan => {
                if (!plan || seen.has(plan.pid)) return false;
                seen.add(plan.pid); return true;
            });
        } catch (_) { return []; }
    }
    function write(league, plans) {
        const key = scope(league);
        if (!key) return false;
        try {
            const value = JSON.stringify(plans);
            root.localStorage.setItem(key, value);
            if (root.localStorage.getItem(key) !== value) return false;
            root.dispatchEvent?.(new root.CustomEvent('wr:waiver-plans-changed', { detail: { key } }));
            return true;
        } catch (_) { return false; }
    }
    function get(league, pid) { return list(league).find(plan => plan.pid === String(pid)) || null; }
    function revision(plan) {
        return plan ? JSON.stringify([plan.id,plan.pid,plan.dropPid,plan.bid,plan.position,plan.source,plan.reason,
            plan.createdAt,plan.updatedAt]) : null;
    }
    function save(league, input, roster, expected) {
        const next = normalize(input);
        if (!next) return null;
        const state = root.S || {};
        if (!roster && Array.isArray(league?.rosters)) {
            const team = league._mflFranchiseId ?? state.myRosterId;
            const user = state.user?.user_id ?? state.myUserId;
            roster = league.rosters.find(r => team != null ? String(r?.roster_id) === String(team)
                : user != null && (String(r?.owner_id) === String(user) || r?.co_owners?.some?.(id => String(id) === String(user))));
            if (!roster) return null;
        }
        const read = root.App?.RecommendationEligibility?.ownership?.(league,roster);
        if (!read?.ok || read.unavailable.has(next.pid) || next.dropPid && read.blocked.has(next.dropPid)) return null;
        const plans = list(league);
        const index = plans.findIndex(plan => plan.pid === next.pid);
        const previous = index >= 0 ? plans[index] : null;
        if (expected!==undefined && revision(previous)!==expected) return null;
        const saved = { ...next, id: previous?.id || next.id, createdAt: previous?.createdAt || next.createdAt, updatedAt: Date.now() };
        if (index >= 0) plans[index] = saved; else plans.push(saved);
        return write(league, plans) ? saved : null;
    }
    function remove(league, id) { return write(league, list(league).filter(plan => plan.id !== id)); }
    function move(league, id, direction) {
        const plans = list(league), index = plans.findIndex(plan => plan.id === id), next = index + (direction < 0 ? -1 : 1);
        if (index < 0 || next < 0 || next >= plans.length) return false;
        [plans[index], plans[next]] = [plans[next], plans[index]];
        return write(league, plans);
    }
    root.WR = root.WR || {};
    root.WR.WaiverPlans = { account, scope, list, get, revision, save, remove, move };
    if (typeof module !== 'undefined' && module.exports) module.exports = root.WR.WaiverPlans;
})(typeof window !== 'undefined' ? window : globalThis);
