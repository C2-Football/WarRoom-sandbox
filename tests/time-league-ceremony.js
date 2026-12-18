'use strict';
/* global require, global, WrTimeLeagueCeremony */
const assert = require('node:assert/strict');
global.window = global;
global.App = {};
for (const name of ['roster', 'rules', 'draft-room', 'era-rules', 'season', 'helmet', 'engine', 'ui', 'hidden-years', 'achievements']) {
    require('../js/shared/time-league-' + name + '.js');
}
let cursor = 0, hooks = [];
global.React = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => typeof type === 'function' ? type({ ...props, children }) : ({ type, props: props || {}, children }),
    useRef: value => ({ current: value }), useEffect: run => run(), useMemo: run => run(),
    useState: value => {
        const id = cursor++;
        if (!(id in hooks)) hooks[id] = value;
        return [hooks[id], next => { hooks[id] = next; }];
    },
};
require('../js/components/time-league-team-panel.js');
require('../js/components/time-league-ceremony.js');
const story = App.TimeLeagueChampionshipStory;
const league = { phase: 'complete', championTeamId: 'a', trades: [], settings: { regularSeasonWeeks: 12 }, teams: [{ teamId: 'a', name: 'Champ' }, { teamId: 'b', name: 'Runner' }], finalizedWeeks: [
    { week: 1, matchups: [{ home: 'a', away: 'b', homePoints: 10, awayPoints: 20, winner: 'b' }], results: [{ teamId: 'a', total: 10 }] },
    { week: 14, matchups: [{ home: 'a', away: 'b', homePoints: 30, awayPoints: 25, winner: 'a' }], results: [{ teamId: 'a', total: 30, starters: [{ name: 'Star', drawnSeason: 1984, points: 20 }, { name: 'Other', points: 10 }] }] }
] };
const before = JSON.stringify(league);
const result = story(league);
assert.equal(result.runner.name, 'Runner');
assert.equal(result.mvp.name, 'Star');
assert.equal(result.points, 40);
assert.deepEqual(result.record, { wins: 1, losses: 1, ties: 0 });
assert.equal(result.path.length, 1);
assert.equal(JSON.stringify(league), before);
assert.equal(story({ ...league, phase: 'season' }), null);
assert.equal(story({ ...league, championTeamId: 'missing' }), null);
const old = story({ ...league, finalizedWeeks: league.finalizedWeeks.slice(0, 1) });
assert.equal(old.runner, null);
assert.equal(old.mvp, null);
assert.equal(old.path.length, 0);
assert.equal(old.champion.name, 'Champ');
const copy = node => node == null || node === false ? '' : typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(copy).join(' ') : copy(node.children);
const walk = node => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(walk) : [node, ...walk(node.children)];
const closeFinal = { ...league, name: 'Close final', finalizedWeeks: [
    league.finalizedWeeks[0],
    { week: 14, matchups: [{ home: 'a', away: 'b', homePoints: 100.04, awayPoints: 100, winner: 'a' }],
        results: [{ teamId: 'a', total: 100.04, starters: [{ name: 'Precise Star', drawnSeason: 1984, points: 80.04 }, { name: 'Other', drawnSeason: 2000, points: 20 }] }] },
] };
function render(state, opts = {}, keep = false) {
    if (!keep) hooks = [];
    cursor = 0;
    return WrTimeLeagueCeremony({ league: state, ...opts });
}
const byClass = (tree, className) => walk(tree).find(node => node.props.className === className);
const action = (tree, label) => walk(tree).find(node => node.type === 'button' && (node.props['aria-label'] || copy(node)) === label);
const closeBefore = JSON.stringify(closeFinal); let navigated, inspected;
const callbacks = { onNavigate: tab => { navigated = tab; }, onInspectScore: (...params) => { inspected = params; } };
let tree = render(closeFinal, callbacks);
assert.match(copy(byClass(tree, 'tl-ceremony-winner')), /Champ.*100\.04/);
assert.match(copy(byClass(tree, 'tl-ceremony-runner')), /Runner.*100\.00/);
assert(copy(tree).includes('0.04-point win'), 'The playoff result keeps the saved margin visible');
assert(!byClass(tree, 'tl-ceremony-path'), 'The title is never duplicated in the path');
assert(copy(tree).includes('110.04'), 'Saved season points retain their committed precision');
assert(copy(tree).includes('80.04 pts'), 'The title MVP contribution retains its saved precision');
assert(!copy(tree).includes('tiebreaker'), 'A narrow score win is never explained as a seed tiebreak');
action(tree, 'Championship box score, Week 14').props.onClick();
assert.deepEqual(inspected, [14, 'a']);
action(tree, 'RELIVE THE GAMES →').props.onClick();
assert.equal(navigated, 'gameday'); assert.equal(JSON.stringify(closeFinal), closeBefore, 'Rendering and replay navigation do not change the saved result');
const tiedFinal = { ...closeFinal, championTeamId: 'b', finalizedWeeks: [{ week: 14,
    matchups: [{ home: 'a', away: 'b', homePoints: 100.04, awayPoints: 100.04, winner: 'b' }],
    results: [{ teamId: 'b', total: 100.04, starters: [] }],
}] };
const tiedBefore = JSON.stringify(tiedFinal); tree = render(tiedFinal);
assert.match(copy(byClass(tree, 'tl-ceremony-winner')), /Runner.*100\.04/);
assert.match(copy(byClass(tree, 'tl-ceremony-runner')), /Champ.*100\.04/);
assert(copy(tree).includes('The higher seed wins the tiebreaker.'));
assert.equal(story(tiedFinal).champion.teamId, 'b', 'The saved away winner stays champion; the UI never chooses a winner from rounded scores');
assert.equal(JSON.stringify(tiedFinal), tiedBefore);
const playoff = { ...closeFinal, settings: { regularSeasonWeeks: 12, playoffTeams: 4 },
    teams: [...league.teams, { teamId: 'c', name: 'Third' }, { teamId: 'd', name: 'Fourth' }],
    finalizedWeeks: [closeFinal.finalizedWeeks[1], { week: 13,
        matchups: [{ home: 'c', away: 'a', homePoints: 25.89, awayPoints: 25.91, winner: 'a' }],
        results: [{ teamId: 'a', total: 25.91 }],
    }],
};
tree = render(playoff, callbacks);
const semi = walk(tree).find(node => node.props['data-week'] === 13);
assert.match(copy(semi), /Semifinals.*vs Third.*25\.91–25\.89/);
semi.props.onClick();
assert.deepEqual(inspected, [13, 'a']);
assert.equal(story({ ...playoff, finalizedWeeks: playoff.finalizedWeeks.slice(1) }).runner, null, 'A missing final cannot award a finalist');
assert.equal(render(playoff, { throughWeek: 13 }), null, 'The ceremony waits for the last playback');

const player = (id, year) => ({ identity: id, entryId: 'e' + id, editionId: 'edition' + id, position: 'QB', name: 'Player ' + id,
    hiddenDecade: '1990s', drawnSeason: year });
const known = player('known', 1993), hidden = player('hidden', 1999), bench = player('bench', 1998), rival = player('rival', 1996);
const acknowledged = {
    ...playoff, publicSnapshotVersion: 1, currentWeek: 15, seasonsRevealed: true, yearsRevealed: true,
    hiddenYearCandidates: { known: [1993], hidden: [1992, 1999], bench: [1998, 1999], rival: [1996, 1998] },
    settings: { ...playoff.settings, hiddenYears: true, eraRules: { mode: 'selected-decades', decades: ['1990s'] } },
    teams: playoff.teams.map(t => ({ ...t, roster: t.teamId === 'b' ? [known, bench, hidden] : [rival] })),
    finalizedWeeks: [{ ...playoff.finalizedWeeks[0], results: [
        { teamId: 'a', total: 100.04, starters: [{ ...rival, points: 100.04 }] },
        { teamId: 'b', total: 100, starters: [{ ...known, points: 100 }, { ...hidden, points: 0 }] },
    ] }, { ...playoff.finalizedWeeks[1], results: [
        { teamId: 'a', total: 25.91, starters: [{ ...hidden, points: 25.91 }] },
        { teamId: 'b', total: 180.02, starters: [{ ...known, points: 180.02 }] },
    ] }],
};
const seat = { ...callbacks, seatTeamId: 'b' };
const sealed = { ...acknowledged, yearsRevealed: false, yearReveals: { a: true } };
const inaccessible = { ...rival, points: 100.04 };
Object.defineProperty(inaccessible, 'drawnSeason', { get() { throw Error('Sealed year read'); } });
const protectedState = { ...sealed, teams: sealed.teams.map(team => ({ ...team, roster: [inaccessible] })),
    finalizedWeeks: [{ ...sealed.finalizedWeeks[0], results: [{ teamId: 'a', total: 100.04, starters: [inaccessible] }] }] };
tree = render(protectedState, seat);
assert(copy(tree).includes('1990s · hidden year'));
assert.equal(action(tree, 'Player years'), undefined);
assert(!byClass(tree, 'tl-ceremony-years'), 'A different seat cannot opt the viewer into a reveal');
assert.equal(render(acknowledged, { ...seat, throughWeek: 0 }), null);
tree = render(sealed, seat);
assert(copy(tree).includes('Ironclad') && copy(tree).includes('180.02 pts in a week'), 'The viewer gets the actual earned medal and value');
assert(!copy(tree).includes('Hot Streak'), 'Unearned medals never appear');
action(tree, 'MINIMIZE CEREMONY').props.onClick();
tree = render(sealed, seat, true);
assert(!copy(tree).includes('CROWNED VAULT CHAMPION'));
action(tree, 'REPLAY CEREMONY').props.onClick();
assert(copy(render(sealed, seat, true)).includes('CROWNED VAULT CHAMPION'));
const acknowledgedBefore = JSON.stringify(acknowledged);
tree = render(acknowledged, seat);
const rows = walk(tree).filter(node => node.props['data-entry-id']);
assert.deepEqual(rows.map(node => node.props['data-entry-id']), ['ehidden', 'ebench', 'eknown']);
assert.match(copy(rows[0]), /1999.*Player hidden.*1 0\.00/, 'Cross-team production is excluded and a recorded zero stays zero');
assert.match(copy(rows[1]), /1998.*Player bench.*0 —/, 'Bench editions are revealed without fabricating a score');
assert.match(copy(rows[2]), /1993.*Player known.*2 280\.02/);
assert(copy(tree).includes('Already identified'));
action(tree, 'Next roster').props.onClick();
tree = render(acknowledged, seat, true);
assert(copy(tree).includes('1996') && !copy(tree).includes('1999'));
action(tree, 'Previous roster').props.onClick();
tree = render(acknowledged, seat, true);
assert(copy(tree).includes('1999'));
action(tree, 'TROPHY CASE').props.onClick();
assert.equal(navigated, 'achievements');
action(tree, 'Next roster').props.onClick();
tree = render(acknowledged, seat, true);
action(tree, 'View champion').props.onClick();
tree = render(acknowledged, seat, true);
assert(copy(tree).includes('CROWNED VAULT CHAMPION') && copy(tree).includes('1996'));
action(tree, 'Player years').props.onClick();
tree = render(acknowledged, seat, true);
assert.equal(walk(tree).find(node => node.type === 'select').props.value, 'c', 'Switching views preserves the selected roster');
assert(copy(tree).includes('1996') && !copy(tree).includes('1999'));
assert.equal(JSON.stringify(acknowledged), acknowledgedBefore);
console.log('PASS ceremony: exact saved scores, tied and missing finals, box links, earned medals, replay boundaries, seat-private opt-in, roster edition order, team-only starts and nonmutation');
