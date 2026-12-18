'use strict';
// Execute real widget effects: rendering a preview must not publish recommendations
// or change a user's global view preference. Normal Home keeps those behaviors.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Babel = require('@babel/standalone');
const root = path.resolve(__dirname, '..');
const source = file => fs.readFileSync(path.join(root, file), 'utf8');
function harness() {
    let index = 0, effects = [];
    const state = [];
    const React = {
        createElement(type, props, ...children) { return { type, props: props || {}, children }; },
        useState(initial) { const slot = index++; if (!(slot in state)) state[slot] = typeof initial === 'function' ? initial() : initial; return [state[slot], next => { state[slot] = typeof next === 'function' ? next(state[slot]) : next; }]; },
        useEffect(fn) { effects.push(fn); },
        useMemo(fn) { return fn(); },
        useRef(value) { return { current: value }; },
    };
    const published = [], navigated = [], helperOptions = [], writes = [];
    const storage = { getItem() { return null; }, setItem(...args) { writes.push(args); } };
    const window = {
        React, App: {}, WR: {}, S: {}, localStorage: storage,
        wrIsPro: () => true, addEventListener() {}, removeEventListener() {},
    };
    const ctx = vm.createContext({ window, React, ...React, console, localStorage: storage, Set, Map });
    return {
        ctx, window, published, navigated, helperOptions, writes, state,
        load(file) { vm.runInContext(Babel.transform(source(file), { presets: ['react'] }).code, ctx, { filename: file }); },
        render(component, props) { index = 0; effects = []; return component(props); },
        flush() { effects.forEach(effect => effect()); },
    };
}
const roster = { roster_id: 1, owner_id: 'owner', players: ['r'], starters: ['r'], settings: {} };
const league = { total_rosters: 2, scoring_settings: { rec: 1 }, league_id: '1234567890123456789', settings: { type: 2 }, roster_positions: ['RB', 'WR', 'BN'], rosters: [roster, { roster_id: 2, owner_id: 'other', players: [] }] };

for (const readOnly of [true, false]) {
    const h = harness();
    h.window.WR.GmMode = { useGmEffects: () => ({ hasStrategy: false, mode: 'compete', faFilters: {}, targetPositions: new Set() }) };
    h.window.App = {
        LeagueSkin: { build: () => ({ type: 'dynasty', features: { showTrades: true } }) },
        getFreeAgencyBriefTarget: options => { h.helperOptions.push(options); return null; },
        WeeklyProj: { optimalForRoster: () => ({ week: 8, delta: { delta: 3, isOptimal: false, startInstead: [{ pid: 'r', pos: 'RB', slot: 'RB' }] } }) },
        Intelligence: {
            buildLineupRecommendation: value => value, buildTradeRecommendation: value => value,
            publishRecommendations: (...args) => h.published.push(args),
        },
    };
    h.window.assessTeamFromGlobal = id => id === 1
        ? { tier: 'contender', needs: ['WR'], strengths: ['RB'] }
        : { tier: 'contender', ownerName: 'Other owner', needs: ['RB'], strengths: ['WR'] };
    h.load('js/tabs/flash-brief.js');
    const tree = h.render(h.window.IntelligenceBriefWidget, { size: 'md', currentLeague: league, myRoster: roster, playersData: { r: { full_name: 'Roster Player', position: 'RB' } }, statsData: {}, readOnly, navigateWidget: value => h.navigated.push(value) });
    h.flush();
    assert.equal(h.helperOptions[0].readOnly, readOnly, 'Intel propagates preview flag into the waiver helper');
    assert.deepEqual(h.published.map(row => row[0]), readOnly ? [] : ['lineup'], 'Preview stays read-only and scouting never becomes a trade offer');
    assert(JSON.stringify(tree).includes('3.0 pts on your bench'), 'Preview retains the actual briefing content');
    tree.props.onClick();
    assert.deepEqual(h.navigated, readOnly ? [] : ['alex']);
}
console.log('PASS Intel preview keeps evidence without publishing lineup/trade or navigating');

for (const readOnly of [true, false]) {
    const h = harness();
    h.window.App.Intelligence = { publishRecommendations: (...args) => h.published.push(args) };
    vm.runInContext(source('js/shared/startsit-engine.js'), h.ctx);
    vm.runInContext(source('js/shared/waiver-roster-read.js'), h.ctx);
    h.window.App.buildFaRosterRead = () => ({ known: true, rows: [], owned: [] });
    const faSource = source('js/free-agency.js');
    vm.runInContext(faSource.slice(0, faSource.indexOf('    // ── UDFA craze')), h.ctx);
    const result = h.ctx.buildFreeAgencyActionBoard({ currentLeague: league, myRoster: roster, playersData: {}, readOnly });
    assert.equal(result.priorityAdds.length, 0);
    assert.equal(h.published.length, readOnly ? 0 : 1, 'Even an empty preview must not clear the shared waiver recommendation stream');
}
console.log('PASS waiver preview cannot publish or clear the shared recommendation stream');

for (const readOnly of [true, false]) {
    const h = harness();
    h.load('js/widgets/power-rankings.js');
    h.render(h.window.PowerRankingsWidget, { size: 'sm', currentLeague: league, playersData: {}, readOnly });
    h.flush();
    assert.equal(h.window._wrPrView, readOnly ? undefined : 'blended');
}
console.log('PASS rankings preview does not write the global view preference');

for (const readOnly of [true, false]) {
    const h = harness();
    h.window.__wrModuleGroupsLoaded = { draft: true };
    const pool = [{ pid: 'r', name: 'Roster Player', pos: 'RB', dhq: 5000, consensusRank: 1 }];
    const state = { leagueId: league.league_id, variant: 'startup', rounds: 1, leagueSize: 1, userRosterId: 1, userSlot: 1, pool };
    h.window.DraftCC = { state: {
        initialDraftState: () => state,
        buildPickOrder: () => [{ round: 1, slot: 1, overall: 1, teamIdx: 0, rosterId: 1 }],
    } };
    h.load('js/draft/analyst-mock.js');
    h.load('js/widgets/analyst-mock.js');
    const props = { size: 'sm', currentLeague: league, myRoster: roster, readOnly, navigateWidget: value => h.navigated.push(value) };
    const before = JSON.stringify(state);
    h.render(h.window.AnalystMockWidget, props);
    h.flush();
    const tree = h.render(h.window.AnalystMockWidget, props);
    assert(JSON.stringify(tree).includes('Roster Player'), 'Projection still renders in preview');
    assert.equal(JSON.stringify(state), before, 'Projection does not mutate shared draft state');
    assert.equal(h.writes.length, 0, 'Projection does not persist any draft state');
    tree.props.onClick();
    assert.deepEqual(h.navigated, readOnly ? [] : ['draft']);
}
console.log('PASS analyst preview computes locally without mutating draft state, persisting, or navigating');

{
    const h = harness();
    h.window.WR.GmMode = { useGmEffects:()=>({ hasStrategy:false, faFilters:{} }) };
    h.load('js/tabs/flash-brief.js');
    const props={size:'xxl',currentLeague:league, myRoster:roster, playersData:{r:{position:'RB'}}, statsData:{}};
    h.render(h.window.IntelligenceBriefWidget,props);
    assert.equal(h.state[0],0);
    h.window.App.getFreeAgencyBriefTarget=()=>({pid:'w',name:'Wire Runner',pos:'RB',week:8});
    h.flush();
    assert.equal(h.state[0],1,'A helper that appeared between render and effects schedules a new render');
    assert.match(JSON.stringify(h.render(h.window.IntelligenceBriefWidget,props)),/Wire Runner/);
}
{
    const h=harness();
    vm.runInContext(source('js/shared/startsit-engine.js'), h.ctx);
    const core=source('js/core.js');
    vm.runInContext(core.slice(core.indexOf('window.App.calcPosGrades ='),core.indexOf('    // Shared observed scoring owns')),h.ctx);
    const {App}=h.window;
    const rosters=[{ roster_id:'1',players:['r','k','d'] },{ roster_id:2,players:['r2','k2','d2'] }];
    const players={r:{position:'RB'},r2:{position:'RB'},k:{position:'K'},k2:{position:'PK'},d:{position:'DE'},d2:{position:'DL'}};
    const values={r:240,r2:240,d:5,d2:7,k:2,k2:0};
    const current={...league,rosters,roster_positions:['FLEX','QB','PK','BN']};
    App.LeagueSkin={build:()=>({type:'redraft'})};
    App.PlayerValue={quote(pid,opts){ assert.equal(opts.league,current);assert.equal(opts.skin.type,'redraft');return {value:values[pid]}; }};
    const grades=()=>Array.from(App.calcPosGrades('2',rosters,players,current), g=>[g.pos,g.mySum,g.rank]);
    assert.deepEqual(grades(),[['RB',240,1],['K',0,2]],'No all-zero grades, inactive roles or false loss on a tie');
    current.total_rosters=3;
    assert.deepEqual(grades(),[],'An incomplete league has no position ranks');
    current.total_rosters=2;
    rosters[0].roster_id='2';
    assert.deepEqual(grades(),[],'A repeated franchise cannot set the denominator');
    rosters[0].roster_id='1';
    rosters[0].players.push('r');
    assert.deepEqual(grades(),[],'Repeated IDs on a single roster cannot double its value');
    rosters[0].players.pop();
    rosters[1].players[0]='r';
    assert.deepEqual(grades(),[['RB',240,1],['K',0,2]],'Multiple league copies can be on different teams');
    rosters[1].players[0]='r2';
    current.roster_positions.push('IDP_FLEX');
    values.r=null;
    assert.deepEqual(grades(),[['K',0,2],['DL',7,1]],'Use configured role groups and withhold unpriced rankings');
}
