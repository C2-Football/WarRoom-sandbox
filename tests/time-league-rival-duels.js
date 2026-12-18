#!/usr/bin/env node
'use strict';
/* global require, global, structuredClone, WrTimeLeagueGamecastPanel, WrTimeLeagueDuelFinal */
const assert = require('node:assert/strict');
global.window = globalThis;
global.App = {};
for (const file of ['roster', 'rules', 'draft-room', 'era-rules', 'types', 'season', 'helmet', 'engine', 'hidden-years', 'ui', 'gamecast', 'strategy']) {
    require('../js/shared/time-league-' + file + '.js');
}
const { TimeLeagueEngine: Engine, TimeLeagueGamecast: Cast } = App;
const fail = () => { throw new Error('A side duel cannot modify the game or read a private field.'); };
const store = new Map();
let reads = 0;
window.localStorage = {
    getItem(key) { reads++; return store.get(key) ?? null; },
    setItem(key, value) { assert.match(key, /^tl-duel-v1:/); store.set(key, value); },
    removeItem(key) { assert.match(key, /^tl-duel-v1:/); store.delete(key); },
};
window.fetch = fail;
window.TimeLeagueHelmetIcon = () => null;
let states = [], refs = [], effects = [], stateIndex, refIndex;
const reset = () => { states = []; refs = []; };
global.React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => typeof type === 'function' ? type({ ...props, children }) : { type, props: props || {}, children },
    useMemo: fn => fn(), useCallback: fn => fn, useEffect: fn => effects.push(fn),
    useRef: value => refs[refIndex++] ||= { current: value },
    useState: initial => {
        const i = stateIndex++;
        if (!(i in states)) states[i] = typeof initial === 'function' ? initial() : initial;
        return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; }];
    },
};
require('../js/components/time-league-gamecast-panel.js');
const nodes = value => !value || typeof value !== 'object' ? [] : Array.isArray(value) ? value.flatMap(nodes) : [value, ...nodes(value.children)];
const text = value => value == null || typeof value === 'boolean' ? '' : Array.isArray(value) ? value.map(text).join('') : typeof value === 'object' ? text(value.children) : String(value);
const byClass = (tree, name) => nodes(tree).filter(node => node.props.className?.split(' ').includes(name));
const choices = tree => nodes(tree).filter(node => node.props['data-duel-slot']);
const score = tree => byClass(tree, 'tl-duel-score')[0];
function render(league, props = {}, runEffects = false) {
    stateIndex = refIndex = 0;
    effects = [];
    const tree = WrTimeLeagueGamecastPanel({ league, seatTeamId: 't1', cards: new Map([['sample', {}]]), logIndex: new Map(),
        onUpdate: fail, onPlaybackChange() {}, ...props });
    if (runEffects) effects.forEach(fn => fn());
    return tree;
}
const base = Engine.createTimeLeague({
    name: 'One-on-one', createdAt: '2026-12-18T00:00:00Z', seed: 'slot-duel-test',
    settings: { regularSeasonWeeks: 12, playoffTeams: 2, gameDeckVersion: 1, hiddenYears: true, rosterSlots: { QB: 1, RB: 2, WR: 2, FLEX: 1, BN: 1 } },
    seats: [{ name: 'My team', manager: 'human' }, Engine.defaultAiSeat(1), Engine.defaultAiSeat(2), Engine.defaultAiSeat(3)],
});
const teams = base.teams.map(team => ({ ...team, roster: ['QB', 'RB', 'RB', 'WR', 'WR', 'FLEX', 'BN'].map((slot, index) => ({
    slot, name: 'Starter ' + index, entryId: team.teamId + '-' + index, editionId: team.teamId + '-' + index,
    position: slot === 'FLEX' || slot === 'BN' ? 'WR' : slot, hiddenDecade: '1990s',
})) }));
const ready = { ...base, teams, phase: 'season', weekStage: 'ready', seasonsRevealed: true,
    schedule: [1, 2, 3].map(week => ({ week, pairs: [['t2', 't1'], ['t3', 't4']] })) };
const before = JSON.stringify(ready);
const duel = Cast.duelMatchup(ready, 't1', 1);
assert.equal(duel.rivalId, 't2', 'The human can be the away side');
assert.deepEqual(Cast.duelOptions(ready, duel), ['QB', 'RB', 'WR', 'FLEX']);
assert.equal(Cast.duelMatchup(ready, 't2', 1), null);
const blocked = [
    { ...ready, weekStage: 'claims' }, { ...ready, weekStage: 'lineup' },
    { ...ready, publicSnapshotVersion: 1 },
    { ...ready, teams: teams.map((team, i) => i === 2 ? { ...team, manager: 'human' } : team) },
    { ...ready, teams: teams.map((team, i) => i === 1 ? { ...team, manager: 'human' } : team) },
    { ...ready, teams: teams.slice(0, 3), schedule: [{ week: 1, pairs: [['t2', 't3']] }] },
    { ...ready, currentWeek: 13, finalizedWeeks: [{ week: 12, matchups: [{ home: 't2', away: 't1', homePoints: 4, awayPoints: 1, winner: 't2' },
        { home: 't3', away: 't4', homePoints: 3, awayPoints: 2, winner: 't3' }], results: [] }] },
];
for (const sample of blocked) {
    reset();
    assert.equal(choices(render(sample)).length, 0);
}
for (const props of [{ onlineMeta: { role: 'commissioner', seatTeamId: 't1' } }, { active: false }, { seatTeamId: 't4' }]) {
    reset();
    assert(!choices(render(ready, props)).length);
}
assert.equal(reads, 0, 'No local duel preferences are read for other modes, byes, wrong seats or observers');
reset();
const onlyOne = { ...ready, settings: { ...ready.settings, rosterSlots: { QB: 1 } } };
assert(!choices(render(onlyOne)).length, 'No forced one-button choice');
const calls = new Set();
for (const aiPersona of Engine.AI_PERSONA_IDS) {
    reset();
    const sample = { ...ready, teams: teams.map((team, index) => index === 1 ? { ...team, aiPersona } : team) };
    const view = render(sample);
    assert.equal(choices(view).length, 2);
    assert(text(view).includes(teams[1].name));
    calls.add(text(byClass(view, 'tl-duel-offer')));
}
assert.equal(calls.size, Engine.AI_PERSONA_IDS.length, 'Every CPU personality has its own invitation');
reset();
let tree = render(ready, {}, true);
assert.equal(store.size, 0, 'Ignoring the challenge writes nothing');
assert(choices(tree).every(node => node.props.type === 'button' && node.props['aria-pressed'] === false));
const choose = (target, position) => choices(target).find(node => node.props['data-duel-slot'] === position).props.onClick();
choose(tree, 'WR');
tree = render(ready);
assert.equal(choices(tree).filter(node => node.props['aria-pressed']).length, 1);
assert.deepEqual(nodes(tree).filter(node => node.props['data-duel']).map(text), ['WR', 'WR'], 'The selected slots are marked before kickoff');
assert.equal(store.size, 1);
const key = [...store.keys()][0];
assert.equal(store.get(key), 'WR');
choices(tree)[1].props.onClick();
assert.notEqual(store.get(key), 'WR');
choices(render(ready))[1].props.onClick();
assert.equal(store.size, 0, 'Tapping the same slot opts back out');
choose(render(ready), 'WR');
assert.equal(JSON.stringify(ready), before);
reset();
tree = render(ready, {}, true);
assert(choices(tree)[0].props['aria-pressed'], 'A reload restores exactly one choice');
render({ ...ready, weekStage: 'lineup' }, {}, true);
assert.equal(store.size, 0, 'Reopening lineups releases an opted-in challenge');
reset();
choose(render(ready), 'WR');

// The AI starts its former bench player, leaving a WR in the flex spot.
// Only the two actual WR slots count, even when names coincide across teams.
const saved = {
    week: 1, matchups: [{ home: 't2', away: 't1', homePoints: 101, awayPoints: 100, winner: 't2' },
        { home: 't3', away: 't4', homePoints: 75, awayPoints: 74, winner: 't3' }],
    results: teams.map((team, index) => ({ teamId: team.teamId, total: [100, 101, 75, 74][index],
        starters: team.roster.filter((entry, n) => n !== (index === 1 ? 4 : 6)).map((entry, n) => ({ ...entry,
            slot: entry.slot === 'BN' ? 'WR' : entry.slot, stats: {}, availability: 'recorded',
            points: index === 1 ? [10, 20, 30, 20, 17.50, 3.50][n] : [40, 22, 10, 23.55, -.01, 4.46][n],
        })),
    })),
};
const settled = { ...ready, weekStage: 'postgame', currentWeek: 2, finalizedWeeks: [saved] };
const readFinal = league => WrTimeLeagueDuelFinal({ league, week: league.finalizedWeeks.at(-1), teamId: 't1' });
const outcome = (week = saved) => Cast.duelScore(duel, week, 'WR', [], true);
assert.deepEqual(outcome(), { mine: 23.54, theirs: 23.50, status: 'won' }, 'A four-cent duel win is independent of the team loss');
assert.equal(Cast.duelScore(duel, saved, 'BN', [], true), null);
assert.equal(Cast.duelScore(duel, { ...saved, week: 2 }, 'WR', [], true), null);
const change = mutate => { const copy = structuredClone(saved); mutate(copy.results[0].starters, copy); return copy; };
assert.equal(outcome(change(rows => { rows[3].points = 23.51; })).status, 'draw');
assert.equal(outcome(change(rows => { rows[3].points = -4.01; })).status, 'lost');
assert.equal(outcome(change(rows => { rows[3].points = 0; })).mine, -.01);
assert.equal(outcome(change(rows => { rows[3].stats = null; })).status, 'void');
assert.equal(outcome(change(rows => { rows[3].availability = 'no-record'; })).status, 'void');
assert.equal(outcome(change(rows => { delete rows[3].points; })).status, 'void');
assert.equal(outcome(change(rows => { rows[3].points = NaN; })).status, 'void');
assert.equal(outcome(change(rows => { rows[3].entryId = rows[4].entryId; })).status, 'void');
assert.equal(outcome(change(rows => rows.splice(3, 1))).status, 'void');
assert.equal(outcome({ ...saved, results: [] }).status, 'void');

const sealed = structuredClone(saved);
for (const row of sealed.results) {
    Object.defineProperty(row, 'total', { get: fail });
    for (const player of row.starters) for (const key of ['points', 'stats', 'availability', 'drawnSeason']) Object.defineProperty(player, key, { get: fail });
}
for (const match of sealed.matchups) for (const key of ['homePoints', 'awayPoints', 'winner']) Object.defineProperty(match, key, { get: fail });
const landed = [
    { teamId: 't1', entryId: 't1-3', points: .04 }, { teamId: 't1', entryId: 't1-4', points: -1.02 },
    { teamId: 't1', entryId: 't1-5', points: 14 }, { teamId: 't2', entryId: 't2-4', points: 99 },
    { teamId: 't2', entryId: 't2-6', points: 2.12 }, { teamId: 't3', entryId: 't1-3', points: 37 },
];
assert.deepEqual(Cast.duelScore(duel, sealed, 'WR', [], false), { mine: 0, theirs: 0, status: 'live' });
assert.deepEqual(Cast.duelScore(duel, sealed, 'WR', landed, false), { mine: -.98, theirs: 2.12, status: 'live' });
assert.equal(Cast.duelScore(duel, sealed, 'WR', [...landed, { teamId: 't1', entryId: 't1-3', kind: 'availability', status: 'no-record', points: 0 }], false).status, 'void');
const recap = readFinal(settled);
assert(text(recap).includes('WR duel · You won') && text(recap).includes('23.54 – 23.50'));
assert(!readFinal({ ...settled, leagueId: 'unrelated' }));
assert(!readFinal({ ...settled, weekStage: 'claims' }));
reset();
assert(!score(render(settled, { autoPlayWeek: 1 })), 'The pending first frame has no result');
assert(!score(render(settled, { active: false })), 'An inactive panel cannot duplicate Home');
assert(!score(render(settled, { throughWeek: 0 })), 'A private cutoff hides the final');
assert(!score(render(settled, { onlineMeta: { seatTeamId: 't1' } })));
reset();
states[0] = { timeline: { week: 1, events: [], quarters: [], finals: {} }, weekData: saved, live: false };
states[1] = 0;
tree = render(settled);
assert(score(tree) && text(score(tree)).includes('0.00 – 0.00') && !text(score(tree)).includes('won'));
assert(!choices(tree).length);
const matchup = byClass(tree, 'tl-gameday-primary')[0];
assert.equal(byClass(tree, 'tl-duel-score').length, 1, 'One accessible tally across portrait and landscape layouts');
assert(matchup.children.includes(score(tree)), 'The tally can sit directly above the selected starters in a split view');
assert.equal(matchup.children[matchup.children.indexOf(score(tree)) + 1], byClass(tree, 'tl-live-lineups')[0]);
nodes(tree).find(node => node.props['aria-label']?.startsWith('Inspect ' + teams[2].name)).props.onClick();
assert(!score(render(settled)), 'Inspecting another matchup hides the user’s side duel');
reset();
const rematch = { ...settled, weekStage: 'ready' };
assert(text(byClass(render(rematch), 'tl-duel-offer')).includes('WR rematch? You won by 0.04.'));
assert(!choices(render(rematch)).some(node => node.props['aria-pressed']), 'A rematch invites a fresh choice');
store.set(key, 'BN');
assert(!readFinal(settled), 'Invalid local preferences are ignored');
const persist = window.localStorage;
Object.defineProperty(window, 'localStorage', { configurable: true, get: fail });
reset();
choose(render(ready), 'WR');
assert(text(readFinal(settled)).includes('23.54 – 23.50'), 'The current session survives blocked storage');
choices(render(ready))[0].props.onClick();
assert(!readFinal(settled), 'Opt-out works in memory too');
Object.defineProperty(window, 'localStorage', { configurable: true, value: persist });
assert.equal(JSON.stringify(ready), before);
console.log('PASS Vault slot duels: real opponent, optional local pick, live privacy, exact scores, current lineups, invalid records, replay and rematch boundaries.');