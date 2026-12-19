/* global module */
// Only explicit public fields cross the address bar. Private controls live on
// the individual history entry and are read only in the same account scope.
(function (root) {
    'use strict';
    const views = {
        'league-team': ['history'], fa: ['claims', 'market', 'coverage', 'planner'], trades: ['log', 'desk', 'builder', 'dna'],
        compare: ['players', 'teams', 'group', 'division', 'league'], lineup: ['matchup', 'odds'],
    };
    const token = value => /^[a-z0-9_-]{1,80}$/i.test(value || '') ? String(value) : '';
    const weekNumber = value => /^([1-9]|1[0-8])$/.test(value) ? Number(value) : null;
    const yearNumber = value => /^20\d{2}$/.test(value) ? Number(value) : null;
    function contextFor(tab, input = {}, leagueId, season) {
        const out = {};
        if (Object.hasOwn(views, tab) && views[tab].includes(input.view)) out.view = input.view;
        if (out.view === 'matchup') {
            const m = input.matchup || {};
            const ids = Array.isArray(m.rosterIds) ? m.rosterIds.map(token) : [];
            if (weekNumber(m.week) && ids.length === 2 && ids.every(Boolean) && ids[0] !== ids[1]
                && String(m.leagueId) === String(leagueId) && Number(m.season) === Number(season)) {
                out.matchup = { leagueId, season, week: Number(m.week), rosterIds: ids };
            } else if (!ids.some(Boolean) && weekNumber(input.week)) {
                out.week = Number(input.week);
            }
        }
        if (tab === 'lineup' && !input.view && weekNumber(input.week)) out.week = Number(input.week);
        if (tab === 'league-team' && token(input.rosterId)) {
            out.rosterId = String(input.rosterId);
            if (yearNumber(input.year)) out.year = Number(input.year);
        }
        if (tab === 'stats') {
            if (input.scope === 'week' && weekNumber(input.week)) {
                out.scope = 'week';
                out.week = Number(input.week);
            }
            if (token(input.player)) out.player = String(input.player);
        }
        if (tab === 'wire') {
            if (token(input.topic)) out.topic = input.topic;
            if (weekNumber(input.week) || input.week === 'all') out.week = String(input.week);
            if (yearNumber(input.year)) out.year = Number(input.year);
        }
        return out;
    }
    function hash(id, tab, season, context) {
        const params = new URLSearchParams({ league: id, tab });
        if (yearNumber(season)) params.set('season', season);
        const { rosterId, matchup, ...rest } = contextFor(tab, context || {}, id, season);
        if (rosterId) params.set('roster', rosterId);
        for (const [name, value] of Object.entries(rest)) params.set(name, value);
        if (matchup) {
            params.set('week', matchup.week);
            params.set('pair', matchup.rosterIds.join(','));
        }
        return '#' + params;
    }
    function parse(fragment, search, defaultTab) {
        const p = new URLSearchParams((fragment || '').replace(/^#/, ''));
        const q = new URLSearchParams(search);
        const linked = p.has('league') ? p : q;
        const leagueId = linked.get('league') || linked.get('leagueId');
        const raw = linked.get('tab');
        const tab = raw === 'brief' ? 'dashboard' : raw === 'watchlist' ? 'targets' : raw || defaultTab;
        const season = linked.get('season') || undefined;
        const context = contextFor(tab, { ...Object.fromEntries(linked), rosterId: linked.get('roster'),
            matchup: { leagueId, season, week: linked.get('week'), rosterIds: (linked.get('pair') || '').split(',') } }, leagueId, season);
        return { leagueId, tab, useStartView: !raw, ...(season && { season }), ...(Object.keys(context).length && { context }) };
    }

    const current = () => root.history.state || {};
    const replace = (state, url) => root.history.replaceState(state, '', url);
    function read(key, scope) {
        const item = current().local?.[key];
        return scope && item?.scope === scope ? item.value : undefined;
    }
    function save(key, scope, value, context) {
        const entry = current();
        if (!scope || entry.studio) return;
        const state = { ...entry, local: { ...entry.local, [key]: { scope, value } } };
        let url;
        if (context && state.view === 'league' && !state.allWire) {
            state.context = { ...state.context, ...context };
            url = hash(state.leagueId, state.tab, state.season, state.context);
        }
        // A rejected snapshot must never interrupt typing or navigation.
        try { replace(state, url); }
        catch (error) { root.wrLog?.('navigation.snapshot', error); }
    }
    let trigger;
    const actions = 'button,a,[role="button"],[tabindex],input,select';
    if (root.document) {
        root.document.addEventListener('click', e => { trigger = e.target.closest?.(actions); }, true);
        if ('scrollRestoration' in root.history) root.history.scrollRestoration = 'manual';
    }
    const opener = () => trigger?.isConnected ? trigger : root.document.activeElement;
    function selector(el) {
        if (!el) return '';
        for (const attr of ['data-research-pid','data-hub-league','data-game','id','aria-label']) {
            const key = el.getAttribute(attr);
            if (key) return '[' + attr + '="' + root.CSS.escape(key) + '"]';
        }
        return el.classList.length ? el.tagName + '.' + root.CSS.escape(el.classList[0]) : el.tagName;
    }
    function remember(focusLeague) {
        // Connector resume can remove its dialog and the picker before this push.
        const el = opener();
        const target = focusLeague ? '[data-hub-league="' + root.CSS.escape(String(focusLeague)) + '"]' : selector(el);
        const index = focusLeague ? 0 : target ? [...root.document.querySelectorAll(target)].indexOf(el) : -1;
        const scroll = [];
        for (let node = el?.parentElement; node && node !== root.document.documentElement; node = node.parentElement) {
            if (node.scrollLeft || node.scrollTop) scroll.push([selector(node), node.scrollLeft, node.scrollTop]);
        }
        replace({ ...current(), anchor: { target, index, scroll, x: root.scrollX, y: root.scrollY } });
    }
    let cancelRestore;
    function restore(destination) {
        cancelRestore?.();
        const anchor = destination === 'scores'
            ? { target: '[aria-label="Scoreboard week"]', index: 0, scroll: [], x: 0, y: 0 } : current().anchor;
        if (!anchor) return;
        const { target, index, scroll, x, y } = anchor;
        // Lazy modules and public data can finish after the route component.
        let frame, timer;
        const stop = () => {
            root.cancelAnimationFrame(frame);
            root.clearTimeout(timer);
            observer.disconnect();
            for (const name of ['pointerdown','keydown','wheel']) root.removeEventListener(name, stop, true);
        };
        const apply = () => {
            const el = target && root.document.querySelectorAll(target)[index];
            if (el?.getClientRects().length) {
                el.focus({ preventScroll: true });
                for (const [key, left, top] of scroll) el.closest(key)?.scrollTo(left, top);
            }
            if (destination === 'scores') {
                if (el?.getClientRects().length) {
                    el.scrollIntoView({ block: 'center', behavior: 'instant' });
                    stop();
                }
                return;
            }
            root.scrollTo({ left: x, top: y, behavior: 'instant' });
            if (target.startsWith('[data-game=') && el?.getClientRects().length) {
                const rect = el.getBoundingClientRect();
                if (rect.top < 80 || rect.bottom > root.innerHeight - 80) el.scrollIntoView({ block: 'center', behavior: 'instant' });
                return stop();
            }
            if (target.startsWith('[data-research-pid=') && el?.getClientRects().length) {
                // A different layout can put the same player outside the old
                // viewport. Let Research apply its measured header and dock.
                stop();
                el.dispatchEvent(new root.Event('wr:anchor-restored', { bubbles: true }));
                return;
            }
            if (target.startsWith('[data-hub-league=') && el?.getClientRects().length) {
                el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
                return stop();
            }
            if ((!target || el?.getClientRects().length) && Math.abs(root.scrollY - y) < 2) stop();
        };
        const observer = new root.MutationObserver(() => {
            root.cancelAnimationFrame(frame);
            frame = root.requestAnimationFrame(apply);
        });
        cancelRestore = stop;
        for (const name of ['pointerdown','keydown','wheel']) root.addEventListener(name, stop, true);
        observer.observe(root.document.body, { childList: true, subtree: true });
        timer = root.setTimeout(stop, 15000);
        frame = root.requestAnimationFrame(() => { frame = root.requestAnimationFrame(apply); });
    }
    function push(state, url, opts = {}) {
        cancelRestore?.();
        const old = current();
        if (!opts.replace && new URL(url, root.location.href).href === root.location.href && old.view === state.view
            && !!old.studio === !!state.studio && !!old.card === !!state.card) return;
        // A player → action transition replaces the temporary detail, leaving
        // the exact result row immediately underneath.
        if (opts.replace || old.detail) {
            replace({ ...state, parent: old.parent }, url);
        } else {
            remember(opts.focusLeague);
            const parent = { view: old.view, leagueId: old.leagueId, tab: old.tab, allWire: old.allWire };
            root.history.pushState({ ...state, parent }, '', url);
        }
    }
    function detail(player, card = false) {
        const entry = current();
        if (entry.tab !== 'stats' || entry.allWire || entry.view !== 'league') return;
        const context = { ...entry.context, player };
        push({ ...entry, context, detail: true, card, anchor: undefined }, hash(entry.leagueId, entry.tab, entry.season, context));
    }
    function closeDetail() {
        const entry = current();
        if (!entry.context?.player) return;
        if (entry.detail && entry.parent) return root.history.back();
        const context = { ...entry.context, player: undefined };
        replace({ ...entry, detail: false, card: false, context }, hash(entry.leagueId, entry.tab, entry.season, context));
    }
    function game(name) {
        const url = new URL(root.location.href);
        const direct = url.searchParams.get(name) === '1';
        url.searchParams.set(name, '1');
        url.searchParams.delete(name === 'vault' ? 'duat' : 'vault');
        if (direct) replace({ ...current(), view: 'game', game: name }, url);
        else push({ view: 'game', game: name }, url);
    }
    function leaveGame() {
        if (current().parent) return root.history.back();
        const url = new URL(root.location.href);
        for (const key of ['vault','tl_invite','duat','duat_invite']) url.searchParams.delete(key);
        replace({ view: 'hub' }, url);
        root.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
    // Studio stories can carry substantial history. Keep them in memory and
    // put only an opaque key in the Back stack. Never relay stories in URLs.
    const stories = new Map();
    let nextStory = 0;
    function useStudio(scope, portfolio) {
        const { useState, useEffect } = root.React;
        const selected = () => {
            const state = current();
            const saved = stories.get(state.studio);
            return !!state.allWire === portfolio && saved?.scope === scope ? saved : null;
        };
        const [studio, setStudio] = useState(selected);
        useEffect(() => {
            const sync = () => setStudio(selected());
            sync();
            root.addEventListener('popstate', sync);
            return () => root.removeEventListener('popstate', sync);
        }, [scope, portfolio]);
        return [studio, value => {
            if (value) {
                const key = Date.now() + '-' + ++nextStory;
                stories.set(key, value);
                if (stories.size > 12) stories.delete(stories.keys().next().value);
                push({ ...current(), studio: key, anchor: undefined }, root.location.href);
            }
            setStudio(value);
        }];
    }
    const api = { hash, parse, opener, useStudio, read, save, push, restore, detail, closeDetail, game, leaveGame, current };
    if (typeof module !== 'undefined') module.exports = api;
    (root.WR ||= {}).Journey = api;
})(typeof window === 'undefined' ? globalThis : window);
