#!/usr/bin/env node
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Babel = require('@babel/standalone');

const stored = new Map();
let writes = 0;
const localStorage = {
    get length() { return stored.size; }, key: n => [...stored.keys()][n],
    getItem: k => stored.get(k) ?? null,
    setItem: (k, v) => { writes++; stored.set(k, v); },
};
const events = [];
const navigations = [];
const listeners = new Map();
const window = {
    S: { currentLeagueId: '10', platform: 'sleeper', user: { user_id: 'alice' }, myRosterId: 1 },
    App: { WrStorage: { get: (k, fallback) => stored.has(k) ? JSON.parse(stored.get(k)) : fallback, set: (k, value) => localStorage.setItem(k, JSON.stringify(value)) } },
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener: (type, fn) => listeners.get(type)?.delete(fn),
    dispatchEvent: event => { events.push(event); for (const listener of listeners.get(event.type) || []) listener(event); },
    wrNavigateTab: (tab, options) => { navigations.push(tab); window.lastView = options?.view; },
};
const React = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: () => {}, useRef: initial => ({ current: initial }), useMemo: fn => fn(), useCallback: fn => fn,
    Fragment: 'fragment',
};
const context = vm.createContext({ window, localStorage, React, console, setTimeout: () => {}, clearTimeout: () => {},
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
    document: { readyState: 'loading', addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null },
});
function load(path, jsx = false) {
    const source = fs.readFileSync(path, 'utf8');
    vm.runInContext(jsx ? Babel.transform(source, { presets: ['react'] }).code : source, context, { filename: path });
}
load('js/league-skin.js');
load('js/shared/player-notebook.js');
const N = window.WR.PlayerNotebook;
assert.equal(N.update('p1', { note: 'My opinion', watch: true }, { scope: 'personal' }), true);
N.update('p1', { note: 'Offer a future second' }, { leagueId: '10' });
assert.equal(N.get('p1', { scope: 'personal' }).note, 'My opinion');
assert.equal(N.get('p1', { leagueId: '11' }).note, undefined);
assert.equal(N.isWatched('p1', '11'), true, 'personal watch follows the player across leagues');
window.S.user.user_id = 'bob';
assert.equal(N.list('10').length, 0, 'another owner cannot see personal or league research');
window.S.user.user_id = 'alice';
window.S.platform = 'mfl';
assert.equal(N.list('10').length, 0, 'unrelated provider player IDs cannot collide');
window.S.platform = 'sleeper';
let authenticatedUser = 'native-alice';
window.App.OD = { getCurrentUserId: () => authenticatedUser };
window.S.platform = 'mfl';
window.S.user.user_id = '0001';
N.update('mfl-player', { note: 'Same person across franchises' }, { scope: 'personal' });
window.S.user.user_id = '0099';
assert.equal(N.get('mfl-player', { scope: 'personal' }).note, 'Same person across franchises');
authenticatedUser = 'native-bob';
window.S.user.user_id = '0001';
assert.equal(N.get('mfl-player', { scope: 'personal' }).note, undefined, 'franchise 0001 cannot expose another native account’s notes');
delete window.App.OD;
window.S.platform = 'sleeper';
window.S.user.user_id = 'alice';

const legacy = { notes: { rookie: 'Loved the route running' }, tags: { rookie: 'target', avoid: 'avoid' }, myOrder: ['rookie', 'avoid'] };
localStorage.setItem('wr_bigboard_10_rookie', JSON.stringify(legacy));
localStorage.setItem('wr_bigboard_100_rookie', JSON.stringify({ notes: { leaked: 'Other league' } }));
N.migrateLeague('10');
assert.equal(N.get('rookie').note, legacy.notes.rookie);
assert.equal(N.get('rookie').watch, true);
assert.equal(N.get('avoid').watch, undefined, 'avoid remains a draft tag, not a target');
assert.equal(N.get('leaked').note, undefined, 'migration uses an exact league key boundary');
const afterImport = writes;
N.migrateLeague('10');
assert.equal(writes, afterImport, 'migration is idempotent');
N.update('rookie', { note: 'New opinion after camp', watch: false });
N.migrateLeague('10');
assert.equal(N.get('rookie').note, 'New opinion after camp');
assert.equal(N.get('rookie').watch, false, 'migration cannot re-watch a manually removed target');
assert.deepEqual(JSON.parse(stored.get('wr_bigboard_10_rookie')), legacy, 'legacy notes, tags and ordering remain intact');
N.update('rookie', { note: '' });
N.migrateLeague('10');
assert.equal(N.get('rookie').note, '', 'deleting a notebook note does not resurrect the legacy note');
window.S.user.user_id = 'bob';
N.migrateLeague('10');
assert.equal(N.get('rookie').note, undefined, 'an already imported legacy board cannot be copied to a second owner');
window.S.user.user_id = 'alice';

const league = { league_id: '10', name: 'Test League', settings: { type: 2 }, roster_positions: ['QB', 'RB', 'WR', 'TE'] };
const rosters = [{ roster_id: 1, players: ['mine'], taxi: ['taxi'], reserve: ['ir'] }, { roster_id: 2, players: ['other'] }];
const act = (pid, extra = {}) => N.resolveAction({ pid, league, rosters, myRosterId: '1', ...extra });
assert.equal(act('fa').kind, 'waiver');
assert.equal(act('other').kind, 'trade');
assert.equal(act('mine').mine, true);
assert.equal(act('taxi').mine, true);
assert.equal(act('ir').mine, true);
assert.equal(act('other', { features: { showTrades: false } }).kind, 'watch');
assert.equal(act('mine', { features: { showTrades: false } }).dropPid, 'mine');
assert.equal(act('other', { league: { settings: { type: 3 } } }).kind, 'watch');
assert.equal(act('other', { league: { settings: { disable_trades: 1 } } }).kind, 'watch');
assert.equal(act('other', { league: { settings: { player_copies: 2 } } }).kind, 'waiver', 'available second copy takes waiver path');
assert.equal(act('fa', { rosters: [{ roster_id: 1 }] }).kind, 'watch', 'incomplete ownership does not invent availability');
assert.equal(act('fa', { context: 'draft-board' }).kind, 'draft');
const pending = window.WR.openAcquisition({ pid: 123, position: 'TE', week: 7, dropPid: 'mine', reason: 'Cover the bye', source: 'game-day-bye-watch' });
assert.equal(navigations.at(-1), 'fa');
assert.equal(window.lastView, 'claims');
assert.equal(events.at(-1).type, 'wr:acquisition-context');
assert.equal(N.contextFor(pending, '10').pid, '123');
assert.equal(N.contextFor(pending, '11'), null);
assert.equal(pending.dropPid, 'mine');
assert.equal(pending.week, 7);
window.WR.openDraftPlayer({ pid: 'rookie' });
assert.equal(navigations.at(-1), 'draft');
assert.equal(window.WR.draftPlayerContext.pid, 'rookie');

// Render the actual shared card and click its primary action. This protects the
// call-site integration, not only the resolver's classification rules.
window.S.rosters = rosters;
window.S.leagues = [league];
window.S.season = '2026';
window.App.LI = { playerScores: { fa: 2000, other: 4000 }, playerMeta: {} };
window.App.PortfolioContext = { player: () => ({ count: 1, coveredLeagues: 3, leagues: [{ name: 'Another league' }] }) };
const playersData = Object.fromEntries(['fa', 'mine', 'other', 'rookie'].map(pid => [pid, { full_name: pid, position: 'TE', team: 'KC', age: 24, years_exp: 0 }]));
load('js/components/player-card.js');
function flatten(node) { return node && typeof node === 'object' ? [node, ...(node.children || []).flatMap(flatten)] : []; }
function card(pid, more = {}) { return window.PlayerCard({ pid, playersData, statsData: {}, onClose: () => {}, ...more }); }
let tree = card('fa', { context: { source: 'free-agency', week: 9, dropPid: 'mine' } });
let button = flatten(tree).find(node => node.type === 'button' && node.children.includes('Plan waiver'));
assert.ok(button, 'a free-agent card offers a waiver plan, not a trade');
button.props.onClick();
assert.equal(window.WR.acquisitionContext.pid, 'fa');
assert.equal(window.WR.acquisitionContext.week, 9);
assert.equal(window.WR.acquisitionContext.dropPid, 'mine');
assert.ok(flatten(tree).some(node => node.children.some(value => typeof value === 'string' && value.includes('Owned in 1 of 3 synced leagues'))));
const precisePlan={pid:'fa',dropPid:'mine',position:'TE',week:13,source:'mission-waiver-board',reason:'+26.23 ROS lineup points · This week -6.0 pts'};
for (const [selected,expectedDrop] of [['fa','mine'],['different',null]]) {
    const viewed=card('fa',{context:{...precisePlan,pid:selected}});
    flatten(viewed).find(n=>n.type==='button' && n.children.includes('Plan waiver')).props.onClick();
    const opened=window.WR.acquisitionContext;
    assert.equal(opened.dropPid,expectedDrop);
    assert.equal(opened.week,expectedDrop ? 13 : null);
    assert.equal(opened.reason,expectedDrop ? precisePlan.reason : '');
}
tree = card('other');
button = flatten(tree).find(node => node.type === 'button' && node.children.includes('Build a trade'));
assert.ok(button);
button.props.onClick();
assert.equal(window._wrTradeBuilderTarget.pid, 'other');
assert.equal(navigations.at(-1), 'trades');
button = flatten(tree).find(node => node.type === 'button' && node.children.includes('Find offers'));
assert.ok(button, 'explicit offer discovery remains available');
button.props.onClick();
assert.equal(window._wrTradeFinderTarget.pid, 'other');
tree = card('rookie', { context: 'draft-board' });
button = flatten(tree).find(node => node.type === 'button' && node.children.includes('View on draft board'));
assert.ok(button);
button.props.onClick();
assert.equal(window.WR.draftPlayerContext.pid, 'rookie');
league.settings.disable_trades = 1;
tree = card('other');
assert.equal(flatten(tree).some(node => node.type === 'button' && node.children.includes('Build a trade')), false);

// A card may remain open while a commissioner edits the settings or a
// deadline passes. Its old action must not silently change meaning.
delete league.settings.disable_trades;
window.S.nflState={week:8,season:2026};
const primary=(pid,title)=>flatten(card(pid)).find(n=>n.type==='button' && n.children.includes(title));
const oldClaim=primary('fa','Plan waiver'),oldBuilder=primary('other','Build a trade'),oldFinder=primary('other','Find offers');
const priorCount=navigations.length;
league.settings.trade_deadline='7';league.settings.waivers_enabled='FALSE';
for(const button of [oldClaim,oldBuilder,oldFinder]) button.props.onClick();
assert.equal(navigations.length,priorCount);
assert.equal(window.WR.openAcquisition({pid:'fa',leagueId:'10'}),null);
for (const pid of ['fa','other','mine']) assert.equal(act(pid).kind,'watch');
league.settings.trade_deadline='8';assert.equal(act('other').kind,'trade');
league.settings.trades_enabled='0';assert.equal(act('mine').kind,'watch');
delete league.settings.waivers_enabled;assert.equal(act('mine').kind,'waiver');
for (const pid of ['taxi','ir']) assert.equal(act(pid).kind,'watch');
rosters[0].locked='true';assert.equal(act('fa').kind,'watch');
delete rosters[0].locked;delete league.settings.trade_deadline;delete league.settings.trades_enabled;delete window.S.nflState;

for (const patch of [{locked:' TRUE '},{settings:{locked:' 1 '}},{protected_players:['other']},{keepers:['other']}]) {
    const oldBuilder=primary('other','Build a trade');
    const before=navigations.length;
    league.rosters=[rosters[0],{...rosters[1],...patch}];
    assert.equal(act('other').kind,'watch');oldBuilder.props.onClick();assert.equal(navigations.length,before);
    delete league.rosters;
}
league.rosters=[rosters[0],{...rosters[1],players:['fa']}];
assert.equal(act('fa').kind,'watch');assert.equal(act('other').kind,'watch');delete league.rosters;

// All consuming modules still compile in the same React-only production transform.
for (const file of ['js/free-agency.js', 'js/draft-room.js']) {
    assert.doesNotThrow(() => Babel.transform(fs.readFileSync(file, 'utf8'), { presets: ['react'] }));
}
console.log('PASS notebook owner/provider/league scopes, migration preservation, action capabilities, contextual handoffs and real player-card actions');

// Exercise the FA component's real effects when targets and waivers reuse the
// same mount. A route prop change must not hide the newly selected target plan.
let stateCursor = 0, effectCursor = 0;
const states = [], effectDeps = [], effectQueue = [];
React.useState = initial => {
    const index = stateCursor++;
    if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
    return [states[index], value => { states[index] = typeof value === 'function' ? value(states[index]) : value; }];
};
React.useEffect = (fn, deps = []) => {
    const index = effectCursor++;
    const prev = effectDeps[index];
    if (!prev || deps.some((value, i) => value !== prev[i])) effectQueue.push(fn);
    effectDeps[index] = deps;
};
for (const hook of ['useState', 'useEffect', 'useMemo', 'useCallback', 'useRef']) context[hook] = (...args) => React[hook](...args);
window.App.normPos = p => p || '';
window.App.calcRawPts = () => 0;
window.App.POS_COLORS = { TE: '#fff' };
context.wrAlpha = value => value;
context.posColors = { TE: '#fff' };
context.fonts = {};
context.InlineCareerStats = () => null;
context.Tip = () => null;
league.rosters = rosters;
league.settings.waiver_budget = 100;
N.update('fa', { watch: true });
load('js/shared/startsit-engine.js');
load('js/shared/faab-policy.js');
load('js/shared/waiver-roster-read.js');
load('js/free-agency.js', true);
function faRender(initialView) {
    stateCursor = 0; effectCursor = 0;
    const result = context.FreeAgencyTab({ playersData, statsData: {}, prevStatsData: {}, myRoster: rosters[0], currentLeague: league, initialView, viewMode: 'analyst' });
    for (const fn of effectQueue.splice(0)) {
        if (fn.toString().includes('setLocalSection')) fn();
    }
    return result;
}
faRender('targets');
tree = faRender('targets');
assert.ok(flatten(tree).some(node => node.type === 'section' && node.props['aria-label'] === 'Watchlist'));
window.WR.openAcquisition({ pid: 'fa', position: 'TE', week: 7, dropPid: 'mine', source: 'saved-targets' });
faRender('claims');
tree = faRender('claims');
assert.ok(flatten(tree).some(node => String(node.props?.className || '').split(/\s+/).includes('fa-acquisition-plan')), 'context survives a targets-to-waivers route change');
assert.ok(flatten(tree).some(node => node.props?.className === 'mc-waiver-claims'), 'planned additions open the Claims workspace after the route prop effect');
assert.ok(flatten(tree).some(node => node.type === 'button' && node.children.includes('Claim plans') && node.props['aria-pressed'] === true), 'Claims remains selected while the plan is open');
assert.equal(window.WR.acquisitionContext.dropPid, 'mine');
faRender('targets');
tree = faRender('targets');
assert.ok(flatten(tree).some(node => node.type === 'section' && node.props['aria-label'] === 'Watchlist'), 'explicit target navigation wins over a retained plan');
assert(!flatten(tree).some(node => node.props?.className === 'mc-waiver-claims'));
faRender('market');
tree = faRender('market');
assert(flatten(tree).some(node => node.type === 'button' && node.children.includes('Available') && node.props['aria-pressed'] === true));
console.log('PASS saved-targets to waiver-plan mount reuse and view-prop effect ordering');
