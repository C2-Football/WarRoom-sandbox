'use strict';
// Exercise the production event handlers at every entry point. The in-memory
// dialog emulates only the controls. Native focus and browser Back are QA probes.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const source = file => fs.readFileSync('js/' + file + '.js', 'utf8');
function extract(file, from, until, inclusive = false) {
    const code = source(file), begin = code.indexOf(from), end = code.indexOf(until, begin);
    assert(begin >= 0 && end > begin, file + ' ' + from);
    return code.slice(begin, end + (inclusive ? until.length : 0));
}
const helper = extract('league-detail', '(function installPlayerCompareHandoff()', '\n    })();', true);
const sender = extract('league-detail', 'window.wrComparePlayers =', '\n        };', true);
const handlers = [
    extract('tabs/my-team', 'const comparePlayer = (r, trigger)', '\n  });', true),
    extract('components/player-card', 'function goCompare(', 'function goTradeBuilder('),
    extract('tabs/stats', 'const saveComparison =', ';', true),
    extract('tabs/stats', 'const toggleCompare =', 'const contextualAction ='),
    extract('tabs/compare', 'const savePlayers =', '// Mirrors tierFromDhq'),
].join('\n');
function harness(blocked = false) {
    let account = 'owner-1', focused = false, dialog;
    const history = [], calls = [], keys = new Map(), events = new Map();
    const currentLeague = { league_id: 'league', season: '2026' };
    const playersData = Object.fromEntries(['A','B','C','D','E'].map(id => [id, { full_name: 'Player ' + id }]));
    const localStorage = {
        getItem(key) { if (blocked) throw Error('blocked'); return keys.get(key); },
        setItem(key, value) { if (blocked) throw Error('blocked'); keys.set(key, value); },
    };
    const trigger = { focus() { focused = true; } };
    const document = {
        activeElement: trigger,
        createElement: tag => ({
            tag, children: [], setAttribute() {}, appendChild(child) { this.children.push(child); },
            showModal() { this.open = true; }, close() { this.open = false; }, remove() { dialog = null; },
        }),
        body: { appendChild(node) { dialog = node; focused = false; } },
    };
    const window = {
        S: { currentLeagueId: 'league', platform: 'sleeper' }, WR: { WaiverPlans: { account: () => account } },
        addEventListener(name, fn) { events.set(name, fn); }, removeEventListener(name) { events.delete(name); },
    };
    const ctx = vm.createContext({
        window, localStorage, currentLeague, playersData, sleeperUserId: 'viewer', document, setTimeout() {},
        trigger, setActiveTab: (tab, opts) => history.push([tab, opts.view]),
        onClose: () => calls.push('close card'), rememberDetail: r => calls.push('remember ' + r.pid),
        setComparePids: ids => calls.push('stats ' + ids), closeDetail: () => calls.push('close detail'),
        setComparePlayerIds: ids => calls.push('compare ' + ids), setPlayerQuery: () => calls.push('reset'),
        setSearchOpen: () => calls.push('close sheet'),
    });
    vm.runInContext(helper, ctx);
    vm.runInContext(sender, ctx);
    const api = window.WR.PlayerCompareHandoff;
    ctx.comparison = ctx.playerHandoff = api;
    vm.runInContext(handlers, ctx);
    return {
        history, calls, keys, window, currentLeague, account: next => { account = next; },
        choose(source, id) {
            ctx.pid = id;
            vm.runInContext({
                roster: 'comparePlayer({pid}, trigger)', card: 'goCompare({currentTarget:trigger})',
                research: 'toggleCompare(pid, trigger)', compare: 'addComparePlayer(pid, trigger)',
            }[source], ctx);
        },
        read: () => [...api.read(currentLeague, 'viewer')],
        choices: () => dialog?.children.map(n => n.textContent),
        click: label => dialog.children.find(n => n.textContent === label).onclick(),
        escape: () => events.get('keydown')({ key: 'Escape', preventDefault() {}, stopPropagation() {} }),
        restored: () => focused,
    };
}
for (const entry of ['roster', 'card', 'research', 'compare']) {
    for (const blocked of [false, true]) {
        test(entry + (blocked ? ' with blocked storage' : '') + ' offers all four slots, cancel, Escape and precise replacement', () => {
            const env = harness(blocked);
            const four = ['A','B','C','D'];
            assert.deepEqual(env.read(), []);
            four.forEach(id => env.choose(entry, id));
            const before = [...env.calls], history = [...env.history];
            for (const cancel of [env.escape, () => env.click('Cancel')]) {
                env.choose(entry, 'E');
                assert.deepEqual(env.choices(), ['Replace with Player E?', 'Player A', 'Player B', 'Player C', 'Player D', 'Cancel']);
                cancel();
                assert(env.restored());
                assert.deepEqual(env.read(), four);
                assert.deepEqual(env.calls, before);
                assert.deepEqual(env.history, history);
            }
            env.choose(entry, 'E'); env.click('Player B');
            assert.deepEqual(env.read(), ['A','E','C','D']);
            if (entry === 'card' || entry === 'roster') {
                assert.deepEqual(env.history.at(-1), ['compare','players']);
                assert.equal(env.calls.at(-1), entry === 'card' ? 'close card' : 'remember E');
            } else {
                assert.equal(env.calls.at(-1), entry === 'compare' ? 'close sheet' : 'close detail');
            }
            env.choose(entry, 'E');
            assert.equal(env.choices(), undefined);
            assert.deepEqual(env.read(), entry === 'research' ? ['A','C','D'] : ['A','E','C','D']);
        });
    }
}
test('all entries share one selection and isolation survives a pending choice', () => {
    const env = harness();
    env.keys.set('wr_compare_players_league', '["E"]');
    ['card','compare','roster','research'].forEach((source, i) => env.choose(source, 'ABCD'[i]));
    assert.deepEqual(env.read(), ['A','B','C','D']);
    for (const switchScope of [
        toggle => env.account(toggle ? 'owner-2' : 'owner-1'),
        toggle => env.window.S.platform = toggle ? 'mfl' : 'sleeper',
        toggle => env.window.S.currentLeagueId = env.currentLeague.league_id = toggle ? 'other' : 'league',
        toggle => env.currentLeague.season = toggle ? '2025' : '2026',
    ]) {
        env.choose('card', 'E');
        switchScope(true);
        env.click('Player B');
        assert.deepEqual(env.read(), []);
        env.choose('research', 'A');
        assert.deepEqual(env.read(), ['A']);
        switchScope(false);
        assert.deepEqual(env.read(), ['A','B','C','D']);
    }
    assert.equal(env.keys.get('wr_compare_players_league'), '["E"]');
});
test('the saved-deals tab emits its own route and supports a direct load', () => {
    const routes = [], refs = [];
    const code = extract('trade-calc', 'const TC_TAB_ALIASES', '// Content identity')
        + '\nfunction useTab(routeView, onViewChange) {\n'
        + extract('trade-calc', 'const [localTab, setLocalTab]', 'const [finderSearch, setFinderSearch]')
        + '\nreturn { tcTab, setTcTab }; }';
    const ctx = vm.createContext({
        draft: null, useRef: () => refs[0] ||= {}, useState: v => [typeof v === 'function' ? v() : v, () => {}],
        useCallback: fn => fn, useEffect: () => {},
    });
    vm.runInContext(code, ctx);
    const view = route => ctx.useTab(route, next => routes.push(next));
    const desk = view('desk');
    desk.setTcTab('log');
    assert.deepEqual(routes, ['log']);
    assert.equal(view('log').tcTab, 'log');
    desk.setTcTab('log');
    assert.deepEqual(routes, ['log'], 'A mounted listener uses the active route');
    desk.setTcTab('builder');
    assert.deepEqual(routes, ['log', 'builder']);
});

test('roster return and compare mode use the active route context', () => {
    const ctx = vm.createContext({ window: { S: { currentLeagueId: 'lg' } }, currentLeague: { league_id: 'lg', season: '2026' }, sleeperUserId: 'one' });
    vm.runInContext(helper,ctx);
    ctx.playerHandoff = ctx.window.WR.PlayerCompareHandoff;
    const roster = extract('tabs/my-team','const returnScope =',';',true);
    const compare = extract('tabs/compare','const rosterReturnScope =',';',true);
    assert.equal(vm.runInContext(roster+'\nreturnScope',ctx),vm.runInContext(compare+'\nrosterReturnScope',ctx));
    for (const mode of ['teams','players','division','group','league']) {
        ctx.routeView = mode;
        const route = extract('tabs/compare', 'const routeScope =', ';', true);
        assert.equal(vm.runInContext('(()=>{'+route+'return routeScope})()',ctx),mode === 'teams' ? 'duel' : mode);
    }
});
