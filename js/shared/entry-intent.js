// One local handoff for account pages, the league chooser and specialist tools.
// Rebuild a route from public navigation fields. Never relay tokens or a raw redirect URL.
(function (root) {
    const location = root.location;
    const tools = Object.freeze({
        waivers: ['free-agency.html', 'fa'],
        trade: ['trade-calculator.html', 'trades'],
        draft: ['draft-warroom.html', 'draft'],
        scouting: ['draft-war-room/index.html', 'draft'],
        comparison: ['team-comps/index.html', 'compare']
    });
    const owners = new Set(Object.values(tools).map(([, tab]) => tab));
    const sandbox = location.hostname.includes('sandbox') || /\/warroom-sandbox(\/|$)/i.test(location.pathname)
        || root.SANDBOX_MODE === true || ['localhost', '127.0.0.1'].includes(location.hostname);
    const connectorAllowed = id => id === 'sleeper' || (id === 'mfl' && sandbox);
    const id = value => /^[a-z0-9_-]{1,100}$/i.test(value || '') ? String(value) : '';
    const year = value => /^20\d{2}$/.test(value || '') ? String(value) : '';
    function read(url = location) {
        const params = new URLSearchParams(url.search);
        const hash = new URLSearchParams((url.hash || '').slice(1));
        const field = key => hash.get(key) || params.get(key);
        return {
            league: id(field('league') || field('leagueId') || field('league_id')),
            season: year(field('season') || (!field('tab') && field('year'))),
            year: year(field('year')), wire: field('wire') === 'all' ? 'all' : '',
            tab: id(field('tab')), view: id(field('view')), entry: id(field('entry')),
            tool: id(field('tool')), stats: year(field('stats')), week: id(field('week')),
            roster: id(field('roster')), player: id(field('player')), scope: id(field('scope')),
            topic: id(field('topic')), pair: /^\d+,\d+$/.test(field('pair')) ? field('pair') : ''
        };
    }
    function hub({ league, season, tab, entry, ...context } = read()) {
        const fields = new URLSearchParams();
        if (id(league)) fields.set('league', league);
        else if (owners.has(entry || tab)) fields.set('entry', entry || tab);
        if (year(season)) fields.set('season', season);
        if (id(league) && id(tab)) fields.set('tab', tab);
        for (const key of ['view', 'week', 'roster', 'player', 'scope', 'year', 'wire', 'topic', 'pair']) {
            if (context[key]) fields.set(key, context[key]);
        }
        return 'index.html' + (fields.size ? (id(league) || context.wire ? '#' : '?') + fields : '');
    }
    function destination(params = new URLSearchParams(location.search)) {
        const target = params.get('return') || '';
        if (!/^index\.html(?:[?#]|$)/.test(target)) return '';
        const url = new URL(target, 'https://local.invalid/');
        if (['#wire', '#commissioner', '#empire'].includes(url.hash)) return 'index.html' + url.hash;
        return hub(read(url));
    }
    function withReturn(path, target) {
        if (!target) target = destination() || (['#wire', '#commissioner', '#empire'].includes(location.hash)
            ? 'index.html' + location.hash : hub());
        return target === 'index.html' ? path : path + (path.includes('?') ? '&' : '?') + 'return=' + encodeURIComponent(target);
    }
    // Only the period and sanitized workspace route may cross sign-in. Price,
    // product and checkout destinations never come from an arbitrary URL.
    function offer(period = new URLSearchParams(location.search).get('billing')) {
        const billing = period == null ? 'monthly' : period;
        if (!['annual','monthly'].includes(billing)) return null;
        const annual = billing === 'annual';
        const choice = 'billing=' + billing;
        const link = path => withReturn(path + (path.includes('?') ? '&' : '?') + choice);
        return Object.freeze({
            productSlug: 'dhq', billing, amount: annual ? '$99.99' : '$9.99', unit: annual ? 'year' : 'month',
            upgrade: link('upgrade.html'), checkout: link('onboarding.html?manage=true&upgrade=1'),
            login: link('login.html?upgrade=1'), reauth: link('login.html?upgrade=1&reauth=1'),
            success: link('onboarding.html?payment=success'), cancel: link('onboarding.html?payment=cancel')
        });
    }
    function plan() {
        // Server-issued account state takes precedence over the older local profile.
        const session = root.App?.AccountSession;
        if (session && (!session.identity?.() || session.isCurrent?.() === false)) return { tier: 'guest', label: 'Sign in', path: withReturn('login.html') };
        let tier;
        try {
            const user = JSON.parse(root.localStorage.getItem('fw_session_v1') || '{}')?.user;
            const profile = JSON.parse(root.localStorage.getItem('od_profile_v1') || '{}');
            tier = user?.tier === 'pro' ? 'standard' : user?.tier === 'free' ? 'free' : profile?.tier;
        } catch {}
        if (tier === 'standard') return { tier, label: 'Manage plan', path: withReturn('onboarding.html?manage=true') };
        return { tier: tier || 'unknown', label: ['free', 'trial'].includes(tier) ? 'Upgrade' : 'View plans', path: withReturn('upgrade.html') };
    }
    function username() {
        try {
            if (root.App?.AccountSession?.isCurrent?.() === false) return '';
            const saved = JSON.parse(root.localStorage.getItem('od_auth_v1') || '{}');
            return String(root.OD?.getCurrentUsername?.() || saved?.sleeperUsername || saved?.username || '').trim();
        } catch { return ''; }
    }
    function seasons(selected) {
        const current = new Date().getFullYear();
        const years = Array.from({ length: current - 2022 }, (_, index) => String(index + 2023));
        if (year(selected) && !years.includes(String(selected))) years.push(String(selected));
        return years.sort();
    }
    function matchLeague(leagues, requested) {
        return leagues?.find(league => String(league.league_id || league.id) === String(requested));
    }
    function toolUrl(tool, league, season, stats) {
        const params = new URLSearchParams({ tool });
        if (id(league)) params.set('league', league);
        if (year(season)) params.set('season', season);
        if (year(stats)) params.set('stats', stats);
        return tools[tool][0] + '?' + params;
    }
    function back(tool, league, season) {
        const tab = tools[tool][1];
        return hub({ league, season, tab, view: tab === 'compare' ? 'teams' : '' });
    }
    function forward(tool, prefix = '') {
        const state = read();
        if (tool === 'waivers' && state.tool === tool && state.league && state.season) {
            location.replace(prefix + hub({league:state.league,season:state.season,tab:'fa',view:'planner'}));
            return true;
        }
        if (state.tool === tool && state.league && state.season && username()) return false;
        location.replace(prefix + back(tool, state.league, state.season));
        return true;
    }
    root.WR = root.WR || {};
    root.WR.EntryIntent = Object.freeze({ read, hub, back, plan, offer, username, matchLeague, seasons, toolUrl, forward, destination, withReturn, sandbox, connectorAllowed });
})(window);
