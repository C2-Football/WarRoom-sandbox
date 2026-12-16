'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const h = (type, props, ...children) => ({ type, props, children });
const window = { App: {} };
vm.runInNewContext(source('js/components/sports-score.js'), { React: { createElement: h }, window });
const { SportsScore } = window.App;
const { identity } = require('../js/shared/player-metrics.js');

test('scores retain zero, corrections, missing data and record context', () => {
    for (const absent of [null, undefined, '', ' ', NaN, Infinity, 'n/a']) {
        assert.equal(SportsScore.points(absent), '—');
    }
    assert.equal(SportsScore.points('0'), '0.00');
    assert.equal(SportsScore.points(-2.75), '-2.75');
    assert.equal(SportsScore.points(45.14), '45.14');
    const record = Object.freeze({ wins: 0, losses: 4, ties: 0 });
    assert.equal(SportsScore.record(record), '0–4');
    assert.equal(SportsScore.record(record, true), '0–4–0');
    assert.equal(SportsScore.record({ ...record, ties: 1 }), '0–4–1');
    assert.equal(SportsScore.record({ wins: 2 }), '—');
});
test('one named score per team, including a score without data', () => {
    const name = 'Pontiac Aztek Racing Club';
    const team = actual => SportsScore.team({ name, actual, rosterId: 42 });
    const [crest, label, score] = team(118.79).children;
    assert.equal(crest.props['aria-hidden'], true);
    assert.equal(crest.children[0], 'PA');
    assert.equal(label.children[0].children[0], name);
    assert.equal(score.children[0], '118.79');
    assert.equal(score.props['aria-label'], name + ' score 118.79');
    assert.equal(team(undefined).children[2].props['aria-label'], name + ' score unavailable');
    assert.equal(SportsScore.team({name, showScore: false}).children[2], null);
    const player = identity(h, { name: 'Dylan Sampson', position: 'RB', detail: 'CLE', extra: 'IR' });
    assert.equal(player.children[0].children[0], 'RB');
    const [fullName, info] = player.children[1].children;
    assert.equal(fullName.children[0], 'Dylan Sampson');
    assert.deepEqual(info.children, ['CLE', 'IR']);
});
test('the league measures chrome on load and recovery, then releases both insets on teardown', () => {
    const league = source('js/league-detail.js');
    const start = league.indexOf('React.useLayoutEffect(() => {\n            const host = leagueShellRef.current;');
    const end = league.indexOf(']);', start) + 3;
    for (const gate of ['error', 'loading']) {
        assert(start > 0 && end > start && end < league.indexOf('        if (' + gate + ') {', league.indexOf('function LeagueDetail(')), gate);
    }
    const styles = new Map();
    const header = { offsetHeight: 54 }, dock = { offsetHeight: 76 };
    const host = {
        querySelector: s => s.includes('dock') ? dock : header,
        style: { setProperty: styles.set.bind(styles), removeProperty: styles.delete.bind(styles) }
    };
    let effect, update, disconnected = false;
    const scope = {
        standardLeague: true, error: null, loading: false, alexVp: {}, viewTab: 'dashboard',
        leagueShellRef: { current: null }, React: { useLayoutEffect: fn => { effect = fn; } },
        getComputedStyle: () => ({ position: 'sticky' }),
        ResizeObserver: class {
            constructor(fn) { update = fn; }
            observe() {}
            disconnect() { disconnected = true; }
        }
    };
    vm.runInNewContext(league.slice(start, end), scope);
    assert.equal(effect(), undefined);
    scope.leagueShellRef.current = host;
    const cleanup = effect();
    assert.equal(styles.get('--sport-measured-top'), '54px');
    assert.equal(styles.get('--sport-measured-dock'), '76px');
    dock.offsetHeight = 104;
    update();
    assert.equal(styles.get('--sport-measured-dock'), '104px');
    cleanup();
    assert(disconnected);
    assert.equal(styles.size, 0);
});
test('the score renderer loads before its consumers and the chart has a numeric disclosure', () => {
    const html = source('index.html');
    const owner = html.indexOf('js/components/sports-score.js?');
    assert(owner > 0);
    for (const file of ['js/tabs/dashboard.js','js/tabs/my-team.js','js/tabs/compare.js','js/tabs/league-central.js','js/tabs/lineup.js']) {
        assert(html.indexOf(file + '?') > owner, file);
        assert.match(source(file), /SportsScore\./);
    }
    const compare = source('js/tabs/compare.js');
    assert.match(compare, /role="img" aria-label=\{[^}]*description/);
    assert.match(compare, /<summary>Game scores<\/summary>[\s\S]*SportsScore\.points\(game\.pts\)/);
});
