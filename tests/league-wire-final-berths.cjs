'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = { console };
ctx.window = ctx;
vm.createContext(ctx);
for (const key of ['luck-engine', 'league-live-scores', 'league-live-table', 'league-wire-journal', 'league-wire-playoffs', 'wire-hunt', 'wire-field-seeding']) {
    vm.runInContext(fs.readFileSync('js/shared/' + key + '.js', 'utf8'), ctx);
}
const journal = ctx.WrWireStories;
const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
const nameFor = rid => names[rid - 1];
function fixture(week, ...games) {
    return { week, rows: games.flatMap(([a, pa, b, pb], i) => [
        { roster_id: a, points: pa, matchup_id: i + 1 },
        { roster_id: b, points: pb, matchup_id: i + 1 },
    ]) };
}
function edition(weeks, { median = false, hold = '', end = weeks.length, seedType = 1 } = {}) {
    const league = {
        league_id: 'final-berths', season: '2026',
        rosters: weeks[0].rows.map(r => ({ roster_id: r.roster_id, owner_id: 'owner-' + r.roster_id })),
        settings: { playoff_week_start: weeks.length + 1, playoff_teams: 2, divisions: 0, league_average_match: Number(median), playoff_seed_type: seedType },
    };
    const playerName = pid => ({ p1: 'Sam', p2: 'Trey', p3: 'Pat', p4: 'James' })[pid];
    const result = journal.build({ league, weeks, nameFor, playerName, start: 1, end, forecastHold: hold });
    const current = result.stories.filter(s => s.week === end);
    const recaps = current.filter(s => s.kind === 'recap');
    return { lead: journal.frontPage(current)[0], recaps, stories: result.stories };
}
const first = [
    fixture(1, [1, 110, 2, 105], [3, 90, 4, 60]),
    fixture(2, [1, 120, 2, 115], [3, 87, 4, 60]),
    fixture(3, [1, 120, 3, 80], [2, 95, 4, 67]),
];

test('A median split explains a clinch after a loss and elimination despite a win', () => {
    // Prior overall records are 6–0, 4–2, 2–4 and 0–6. The two contenders both split.
    const weeks = [...first, fixture(4, [1, 163.93, 2, 132.64], [3, 94.92, 4, 74.84])];
    const { lead, recaps } = edition(weeks, { median: true });
    assert.equal(lead.stakes.kind, 'clinch');
    assert.equal(lead.stakes.finalWeek, true);
    assert.match(lead.text, /last playoff spot.*Bravo.*31\.29-point loss/);
    assert.match(lead.body, /Bravo beat the 113\.78 league median.*1–1/);
    assert.match(lead.body, /Charlie won head-to-head.*94\.92/);
    assert.match(lead.body, /Bravo · 5–3/);
    const exit = recaps.find(s => s.stakes.kind === 'elimination');
    assert.match(exit.text, /Charlie eliminated despite beating Delta/);
    assert.match(exit.body, /Charlie fell short of the 113\.78 league median.*1–1/);
    assert.equal(lead.eventId, lead.resultOnly.eventId);
    assert(!lead.resultOnly.stakes);
    assert.doesNotMatch(lead.resultOnly.body, /113\.78/);
    const held = edition(weeks, { median: true, hold: 'Checking rules' });
    assert.equal(held.recaps.find(s => s.eventId === lead.eventId).body, lead.resultOnly.body);
    for (const r of held.recaps) assert(!r.stakes);
});

test('The median remains exact at a half cent and a draw is never described as a split', () => {
    const half = edition([...first, fixture(4, [1, 163.93, 2, 132.65], [3, 94.92, 4, 74.84])], { median: true });
    assert.match(half.lead.body, /113\.785 league median/);
    const drawn = edition([...first, fixture(4, [1, 125, 2, 104], [3, 104, 4, 80])], { median: true });
    assert.match(drawn.lead.body, /Bravo matched the 104\.00 league median/);
    assert.doesNotMatch(drawn.lead.body, /finish 1–1/);
    assert.match(drawn.lead.body, /Bravo · 4–3–1/);
});

test('A clinch by the losing team never transfers the winning starter, bench or tied high score', () => {
    const last = fixture(4, [1, 163.93, 2, 132.64], [3, 94.92, 4, 74.84]);
    const [winner, runnerUp] = last.rows;
    winner.starters = ['p1', 'p2'];
    winner.players_points = { p1: 34, p2: 34, p3: 62 };
    runnerUp.starters = ['p4'];
    runnerUp.players_points = { p4: 44 };
    const current = () => edition([...first, last], { median: true }).lead;
    assert.match(current().body, /For Alpha, Sam and Trey shared the lineup lead with 34\.00 points each/);
    assert.doesNotMatch(current().body, /Pat|James|For Bravo/);
    winner.players_points.p2 = 33;
    assert.match(current().body, /For Alpha, Sam.*34\.00/);
    delete winner.players_points.p2;
    assert.doesNotMatch(current().body, /Sam|Trey|For Alpha|undefined/);
});

test('The last clinch leads a three-way race and keeps both opponents in the scoreline', () => {
    // Alpha 4–0. Bravo, Charlie and Delta enter tied at 2–2. Echo and Foxtrot are 1–3.
    const weeks = [
        fixture(1, [1, 120, 2, 95], [3, 90, 5, 65], [4, 88, 6, 80]),
        fixture(2, [1, 118, 2, 99], [3, 82, 6, 63], [4, 85, 5, 74]),
        fixture(3, [1, 130, 3, 86], [2, 95, 4, 80], [5, 75, 6, 70]),
        fixture(4, [1, 120, 4, 90], [2, 92, 3, 87], [6, 90, 5, 69]),
        fixture(5, [1, 111, 3, 101], [2, 97.75, 6, 97.52], [4, 83, 5, 107]),
    ];
    const { lead, recaps } = edition(weeks);
    assert.match(lead.text, /0\.23-point win.*last playoff spot.*Bravo/);
    assert.match(lead.body, /Bravo 97\.75–97\.52 Foxtrot/);
    assert.match(lead.body, /Charlie and Delta entered the week level with Bravo at 2–2. Both lost\./);
    assert.doesNotMatch(lead.body, /median/);
    assert.equal(recaps.filter(s => s.stakes?.kind === 'elimination').length, 2);
    assert.equal(new Set(recaps.map(s => s.text)).size, 3);
    const earlier = edition(weeks, { end: 4 });
    assert(!earlier.recaps.some(s => s.stakes?.finalWeek));
    assert(!earlier.recaps.some(s => s.body.includes('Both lost.')));
    const unsupported = edition(weeks, { seedType: 9 });
    assert(!unsupported.recaps.some(s => s.stakes));
});

test('Tied records, incomplete scores and a head-to-head tie stay distinct', () => {
    // Bravo and Charlie have identical records, points for and points against.
    const regular = [fixture(1, [1, 120, 2, 100], [3, 100, 4, 80]), fixture(2, [1, 120, 3, 100], [2, 100, 4, 80])];
    const tied = edition([...regular, fixture(3, [1, 130, 4, 90], [2, 98, 3, 98])]);
    assert(!tied.recaps.some(s => s.stakes?.changes.some(t => ['2', '3'].includes(t.id))));
    const partial = edition([...regular, fixture(3, [1, 130, 4, 90])]);
    assert(!partial.recaps.some(s => s.stakes));
    const finish = edition([...regular, fixture(3, [1, 130, 4, 90], [2, 98, 3, 95])]);
    assert.equal(finish.lead.stakes.kind, 'clinch');
    const bravo = finish.recaps.find(s => s.rosterIds.includes(2));
    assert.match(bravo.body, /Charlie is out of contention/);
    assert(!finish.recaps.some(s => s.text.includes('last playoff spot')));
    const shared = edition([...regular, fixture(3, [1, 98, 2, 98], [3, 95, 4, 101])]);
    assert.match(shared.lead.text, /Alpha and Bravo both playoff-bound/);
    assert.match(shared.lead.body, /Alpha and Bravo tied at 98\.00/);
    assert.doesNotMatch(shared.lead.body, /0\.00-point|undefined/);
    assert.match(shared.recaps.find(s => s.stakes.kind === 'elimination').text, /both eliminated/);
    const draw = edition([...first, fixture(4, [1, 112, 4, 98], [2, 102, 3, 102])]);
    assert.match(draw.lead.text, /last playoff spot goes to Charlie after a tie/);
    assert.match(draw.lead.body, /Bravo and Charlie tied at 102\.00/);
});
