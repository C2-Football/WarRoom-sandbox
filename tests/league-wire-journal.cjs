'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = { console, setTimeout, clearTimeout, AbortController, fetch: () => { throw Error('Unexpected network'); } };
context.window = context;
vm.createContext(context);
for (const path of ['js/shared/league-live-scores.js', 'js/shared/league-live-table.js', 'js/shared/league-wire-journal.js', 'js/shared/league-wire-records.js']) vm.runInContext(fs.readFileSync(path, 'utf8'), context);
const Journal = context.WrWireStories;
const row = (roster_id, points, matchup_id = 1, extra = {}) => ({ roster_id, points, matchup_id, ...extra });
const league = (season, extra = {}) => ({ league_id: 'L' + season, previous_league_id: season>2025?'L2025':null, season: String(season), settings: { playoff_week_start: 5, playoff_teams: 1 }, scoring_settings: { rec: 1 }, roster_positions: ['QB','RB','BN'], rosters: [{ roster_id: 1, owner_id: 'a' }, { roster_id: 2, owner_id: 'b' }], ...extra });
const build = (weeks, extra = {}) => Journal.build({ weeks, start: 1, end: 4, league: league(2026), nameFor: rid => ['Alpha','Bravo'][rid - 1], playerName: id => id, ...extra });
const earlier = { league: league(2025, { settings: { playoff_week_start: 2 }, users: [{ user_id: 'a', metadata: { team_name: 'Old Alpha' } }, { user_id: 'b', display_name: 'Old Bravo' }] }), weeks: [{ week: 1, rows: [row(1, 250), row(2, 240)] }] };
const w = (week, a, b) => ({ week, rows: [row(1, a), row(2, b)] });
const correctedLeague = league(2026,{settings:{playoff_week_start:5,last_scored_leg:2},rosters:[
    {roster_id:1,settings:{wins:1,losses:1,ties:0,fpts:211,fpts_decimal:25,fpts_against:209,fpts_against_decimal:75}},
    {roster_id:2,settings:{wins:1,losses:1,ties:0,fpts:209,fpts_decimal:75,fpts_against:211,fpts_against_decimal:25}},
]});
const replay = [w(1,100,90),w(2,110,121)];
const posted = build(replay,{league:correctedLeague,end:2});
assert.equal(posted.table[0].rid,1,'matching posted points determine a tied standing');
assert.deepEqual([...posted.table.map(t => [t.pf,t.pa,t.weeklyPF,t.weeklyPA,t.pointsSource])],[[211.25,209.75,210,211,'posted'],[209.75,211.25,211,210,'posted']]);
assert.equal(posted.high,121,'verified game highs are never inferred from standings');
assert(posted.stories.find(s=>s.kind==='recap' && s.week===2).related.some(r=>r.label==='Standings totals' && /211\.25.*210\.00/.test(r.text)));
const historical = build(replay,{league:correctedLeague,end:1});
assert.equal(historical.table[0].pf,100);
assert.equal(historical.table[0].pointsSource,'matchups','earlier editions do not use later standings');
const conflicting = structuredClone(correctedLeague);
conflicting.rosters[0].settings.wins = 2;
assert.equal(build(replay,{league:conflicting,end:2}).table.find(t=>t.rid===1).pf,210,'a conflicting record cannot supply tiebreak points');
const comeback = build([w(1, 80, 100), w(2, 80, 110), w(3, 80, 120), w(4, 150, 140)], { priorSeasons: [earlier], archiveComplete: true });
assert(comeback.stories.some(s => s.category === 'Back in business'));
assert(comeback.stories.some(s => s.category === 'Streak snapped'));
assert(comeback.stories.some(s => s.category === 'Rematch'));
assert.equal(comeback.archive.high, 250);
assert.equal(comeback.archive.records[0].name, 'Old Alpha', 'past records retain past names');
assert(comeback.stories.some(s => s.kind === 'recap' && s.related.some(r => r.label === 'What it means' && /1–3/.test(r.text))));
assert(!comeback.stories.some(s => /clinched|eliminated|comeback from/.test(s.body)), 'no unsupported clinches or in-game comebacks');
const weekOne = build([], { end: 0, priorSeasons: [earlier], board: { week: 1, rows: [row(1, 20), row(2, 0)] } });
assert.equal(weekOne.previews.length, 1, 'opening-week schedule coverage remains available');
assert.equal(weekOne.previews[0].category, 'Matchup preview', 'one old meeting alone does not manufacture an opening-week rivalry');
assert.equal(weekOne.rivals.length, 0);
const replaced = build([], { end: 0, league: league(2026, { rosters: [{ roster_id: 1, owner_id: 'new-owner' }, { roster_id: 2, owner_id: 'b' }] }), priorSeasons: [earlier], board: { week: 1, rows: [row(1, 0), row(2, 0)] } });
assert.equal(replaced.previews.length, 1, 'a replacement owner still gets an opening-week matchup preview');
assert.equal(replaced.rivals.length, 0, 'replacement owner does not inherit rivalry');
assert(!replaced.previews[0].related.some(r => r.label === 'Regular-season history'));
const changedRules = { ...earlier, league: { ...earlier.league, scoring_settings: { rec: 2 } } };
const changed = build([w(1, 100, 90)], { end: 1, priorSeasons: [changedRules], archiveComplete: true });
assert.equal(changed.archive.historicalHigh, 250, 'original-scoring record preserves all historical eras');
assert.equal(changed.archive.high, 100, 'incompatible scoring excluded from all-time comparison');
assert.equal(changed.archive.rulesChanged, true);
assert.equal(changed.archive.seasons.join(','), '2026', 'record coverage lists comparable years');
const newMark = build([w(1, 251, 200)], { end: 1, priorSeasons: [earlier], archiveComplete: true });
assert(newMark.stories.some(s => s.category === 'History made'));
const firstSeason = build([w(1, 100, 90), w(2, 120, 80)], { end: 2 });
assert(!firstSeason.stories.some(s => s.category === 'History made'), 'season records are not duplicated as historical milestones without history');
const cards = edition => context.WrWireRecords.build({ edition, league: league(2026) }).cards.map(card => card.id).join(',');
assert.equal(cards(firstSeason), 'season-high');
assert.equal(cards(changed), 'season-high,original-high', 'scores from a different era remain available separately');
assert.equal(cards(newMark), 'season-high,archive-high,archive-margin');
assert.match(newMark.stories.find(s => s.category === 'History made').body, /2025 and 2026 through Week 1/);
assert.equal(newMark.archive.priorMargin, 10, 'a new high margin retains the older benchmark');
const rising = [w(1, 251, 240), w(2, 260, 230), w(3, 270, 200)];
const checkNoHistory = (prior, current = league(2026)) => {
    const edition = build(rising, { end: 3, league: current, priorSeasons: [prior], archiveComplete: true });
    assert.equal(edition.priorHigh, null);
    assert.equal(edition.archive.seasons.join(','), '2026');
    assert(!edition.stories.some(s => s.category === 'History made'), 'a current-season high cannot become its own historical benchmark');
    assert.equal(edition.stories.filter(s => s.category === 'Record book' && s.metricLabel === 'fantasy points').length, 2);
    assert.doesNotMatch(cards(edition), /archive-high|archive-margin/);
};
checkNoHistory(changedRules);
const mixed = build([w(1, 251, 249)], { end: 1, priorSeasons: [earlier, { ...changedRules, league: { ...changedRules.league, season: '2024' }, weeks: [w(1, 500, 20)] }] });
assert.equal(mixed.archive.historicalHigh, 500, 'the raw high survives a mix of scoring eras');
assert.equal(mixed.priorHigh, 250, 'only the compatible season sets the threshold');
assert.doesNotMatch(mixed.stories.find(s => s.category === 'History made').body, /2024|500/);
checkNoHistory({ ...earlier, league: { ...earlier.league, roster_positions: ['QB', 'RB', 'RB'] } });
checkNoHistory({ ...earlier, weeks: [] });
checkNoHistory({ ...earlier, weeks: [...earlier.weeks, ...earlier.weeks] });
checkNoHistory({ ...earlier, league: { ...earlier.league, settings: { playoff_week_start: 3 } } });
for (const rules of [{ scoring_settings: undefined, roster_positions: undefined }, { scoring_settings: {} }, { scoring_settings: { rec: null } }, { scoring_settings: { rec: NaN } }, { roster_positions: [] }, { roster_positions: ['BN', 'IR'] }]) {
    checkNoHistory({ ...earlier, league: { ...earlier.league, ...rules } }, league(2026, rules));
}
const tiedEra = { ...earlier, league: { ...earlier.league, roster_positions: ['RB', 'QB'], scoring_settings: { rec: 0, int: -2 } }, weeks: [w(1, 0, 0)] };
const zeroEra = build([w(1, 0, 0), w(2, 1, 0)], { end: 2, league: league(2026, { scoring_settings: { int: -2, rec: 0 } }), priorSeasons: [tiedEra] });
assert.equal(zeroEra.priorHigh, 0);
assert.equal(zeroEra.stories.filter(s => s.category === 'History made').map(s => s.week).join(','), '2', 'matching a record is not breaking it');
assert.equal(cards(zeroEra), 'season-high,archive-high', 'no older winning margin exists in an all-tie season');
const division = build([w(1, 80, 100), w(2, 150, 90)], { end: 2, league: league(2026, { settings: { playoff_teams: 1, divisions: 2, playoff_week_start: 5 } }) });
const powerShift = division.stories.find(s => s.category === 'Power shift');
assert(powerShift && /The Wire’s standings/.test(powerShift.body));
assert(!/official|completed-results/.test(powerShift.body));
assert(powerShift.related.some(r => /official seeds may differ/.test(r.text)), 'ranking scope remains available for custom seeding');
assert(!division.stories.some(s => s.category === 'Playoff race' || s.related?.some(r => r.label === 'Playoff race')), 'division seeding is not inferred from overall rank');
const fourLeague = league(2026, { settings: { playoff_week_start: 4, playoff_teams: 2, league_average_match: 1 }, rosters: [1,2,3,4].map(i => ({ roster_id: i, owner_id: String(i) })) });
const median = build([{ week: 1, rows: [row(1, 120),row(2,110),row(3,90,2),row(4,80,2)] }], { end: 1, league: fourLeague, nameFor: id => String(id) });
assert.equal(median.table.find(t => t.rid === 1).wins, 2);
assert.equal(median.table.find(t => t.rid === 2).wins, 1);
assert.equal(median.table.find(t => t.rid === 2).losses, 1);
const withoutIds = [1,2,3,4].map(roster_id => ({ roster_id, points: roster_id * 30 }));
assert.equal(build([], { end: 0, board: { week: 1, rows: [row(1, 0, ' '), row(2, 0, ' ')] } }).previews.length, 0, 'a blank matchup ID cannot establish a scheduled game');
const gameAndByes = [row(1, 120),row(2,110),row(3,90,null),row(4,80,null)];
const scored = (rows, extra = {}) => build([{ week: 1, rows }], { end: 1, league: fourLeague, nameFor: String, ...extra });
for (const rows of [withoutIds, withoutIds.map(r => ({ ...r, matchup_id: null })), withoutIds.map(r => ({ ...r, matchup_id: ' ' })), [...gameAndByes.slice(0, 2), ...withoutIds.slice(2)], [...gameAndByes.slice(0, 3), row(4, 80, 2)]]) {
    const gap = scored(rows);
    assert.equal(gap.completedThrough, 0, 'missing pairings cannot advance a head-to-head edition');
    assert.equal(gap.table.length, 0, 'no provisional 0–0 or median standings from unpaired scores');
    assert.equal(gap.stories.length, 0);
}
const withByes = scored(gameAndByes);
assert.equal(withByes.completedThrough, 1);
const bye = withByes.table.find(t => t.rid === 3);
assert.equal(bye.pf, 90);
assert.equal(bye.losses + bye.wins + bye.ties, 1, 'a bye contributes only the configured median result');
for (const extra of [{ headToHead: false }, { league: { ...fourLeague, type: 'chopped' } }]) {
    const pointsOnly = scored(withoutIds, extra);
    assert.equal(pointsOnly.completedThrough, 1);
    assert.equal(pointsOnly.high, 120);
    assert.equal(pointsOnly.table.length, 0);
}
const brokenPairing = build([w(1, 90, 80), { week: 2, rows: withoutIds.slice(0, 2) }, w(3, 300, 200)], { end: 3 });
assert.equal(brokenPairing.completedThrough, 1);
assert.equal(brokenPairing.table.find(t => t.rid === 1).pf, 90, 'standings freeze at the last verified week');
assert.equal(brokenPairing.high, 90);
const sharedMargin = build([{ week: 1, rows: [row(1,120),row(2,100),row(3,90,2),row(4,70,2)] }], { end: 1, league: fourLeague, nameFor: id => String(id) });
assert.equal(sharedMargin.archive.margins.length, 2, 'all tied winning-margin holders remain in the book');
const missing = build([w(1,100,80), w(3,1000,800)]);
assert.equal(missing.completedThrough, 1);
assert.equal(missing.high, 100);
assert.equal(build([{ week: 1, rows: [row(1,100), row(1,90)] }]).stories.length, 0);
assert.equal(build([{ week: 1, rows: [row(1,100)] }]).stories.length, 0);
const totalMilestone = build([w(1,300,290),w(2,300,290),w(3,300,290),w(4,300,290)]);
assert(totalMilestone.stories.some(s => s.category === 'Milestone' && s.metric === '1,000'));
const correctedThreshold = structuredClone(correctedLeague);
correctedThreshold.rosters[0].settings.fpts = 999;
const crossing = [w(1,500,90),w(2,500,510)];
const marks = () => build(crossing,{league:correctedThreshold,end:2}).stories.filter(s=>s.category==='Milestone');
assert.equal(marks().length,0,'a posted 999.25 prevents a false 1,000 point story');
correctedThreshold.rosters[0].settings.fpts = 1001;
assert.match(marks()[0].body,/Sleeper lists 1001\.25.*matchup scores add up to 1000\.00/);
const pastNineWins = { ...earlier, league: { ...earlier.league, settings: { playoff_week_start: 10 } }, weeks: Array.from({ length: 9 }, (_, i) => w(i+1,120,100)) };
assert(build([w(1,130,100)], { end: 1, priorSeasons: [pastNineWins], archiveComplete: true }).stories.some(s => s.category === 'Career milestone' && s.metric === '10'));
assert(!build([w(1,130,100)], { end: 1, priorSeasons: [pastNineWins], archiveComplete: false }).stories.some(s => s.category === 'Career milestone'));

(async () => {
    const priorInfo = { ...earlier.league, previous_league_id: null };
    const rootInfo = { ...league(2026), previous_league_id: priorInfo.league_id };
    const responses = {
        L2026: rootInfo, L2025: priorInfo,
        'L2025/rosters': priorInfo.rosters, 'L2025/users': priorInfo.users,
        'L2025/matchups/1': earlier.weeks[0].rows,
    };
    let calls = 0;
    const fetcher = async url => { calls++; const key = url.split('/league/')[1]; return { ok: key in responses, json: async () => responses[key] }; };
    const progress = [];
    const archive = await Journal.loadArchive({ league: rootInfo, fetcher, force: true, onProgress: r => progress.push(r.seasons.length) });
    assert.equal(archive.complete, true);
    assert.equal(archive.seasons.length, 1);
    assert(progress.includes(1));
    const previousCalls = calls;
    await Journal.loadArchive({ league: rootInfo, fetcher });
    assert.equal(calls, previousCalls, 'warm archive reuses cached seasons');
    responses.L2025.previous_league_id = 'missing';
    const partial = await Journal.loadArchive({ league: rootInfo, fetcher, force: true });
    assert.equal(partial.complete, false);
    assert.equal(partial.seasons.length, 1, 'partial archive keeps verified seasons');
    responses.L2025.previous_league_id = 'L2026';
    assert.equal((await Journal.loadArchive({ league: rootInfo, fetcher, force: true })).complete, false, 'cycles cannot become all-time coverage');
    responses.L2025.previous_league_id = null;
    responses['L2025/matchups/1'] = [row(1,100),row(2,null)];
    assert.equal((await Journal.loadArchive({ league: rootInfo, fetcher, force: true })).complete, false, 'missing totals cannot establish records');
    responses['L2025/matchups/1'] = withoutIds.slice(0, 2);
    assert.equal((await Journal.loadArchive({ league: rootInfo, fetcher, force: true })).complete, false, 'missing head-to-head pairings cannot establish the historical benchmark');
    const abort = new AbortController(); abort.abort();
    await assert.rejects(Journal.loadArchive({ league: rootInfo, fetcher, force: true, signal: abort.signal }), /interrupted/);
    console.log('PASS Wire journal: owner continuity, revenge, streak resets, median results, playoff boundaries, milestones, rule changes, history caching, partial data and cancellation');
})().catch(error => { console.error(error); process.exitCode = 1; });

const candidates = [
    { id: 'archive', documentary: true, weight: 999, text: 'An old title' },
    { id: 'lead', kind: 'story', category: 'Power shift', rosterIds: [1], weight: 82, text: 'Grannies go first' },
    { id: 'repeat', kind: 'story', category: 'Scoring crown', rosterIds: [1], weight: 45, text: 'Grannies lead scoring' },
    { id: 'rivalry', kind: 'story', category: 'Rivalry watch', rosterIds: [2, 3], weight: 70, preview: true, text: 'A rivalry' },
    { id: 'duplicate', kind: 'story', category: 'Other preview', rosterIds: [3, 2], weight: 60, preview: true, text: 'Same matchup again' },
];
assert.equal(Journal.frontPage(candidates).map(s => s.id).join(','), 'lead,rivalry');
assert.equal(Journal.weeklyLookback(candidates, 'L2026:2').id, 'archive');
assert.equal(Journal.weeklyLookback(candidates.slice().reverse(), 'L2026:2').id, 'archive');
const newcomerLeague = league(2026, { rosters: [{ roster_id: 1, owner_id: 'new' }, { roster_id: 2, owner_id: 'b' }] });
const arrivals = build([w(1, 100, 90), w(2, 100, 90)], { end: 2, league: newcomerLeague, priorSeasons: [earlier], archiveComplete: true });
assert(arrivals.stories.some(s => s.category === 'New faces' && /2–0/.test(s.body)));
assert(!build([w(1, 100, 90)], { end: 1, league: newcomerLeague, priorSeasons: [earlier], archiveComplete: false }).stories.some(s => s.category === 'New faces'));
assert(!build([w(1, 100, 90)], { end: 1, priorSeasons: [earlier], archiveComplete: true, nameFor: () => 'Rebranded team' }).stories.some(s => s.category === 'New faces'), 'name changes are not new managers');
console.log('PASS editorial selection: current-only headlines, distinct subjects, stable weekly lookback and verified newcomers');

// A current matchup earns coverage on its own merits, without an old series.
const names = rid => ['Alpha', 'Bravo', 'Charlie', 'Delta'][rid - 1];
const weeklyRows = [
    { week: 1, rows: [row(1, 120), row(2, 90), row(3, 110, 2), row(4, 80, 2)] },
    { week: 2, rows: [row(1, 125), row(2, 100), row(3, 115, 2), row(4, 85, 2)] },
];
const nextBoard = { week: 3, rows: [row(1, 999), row(3, 999), row(2, 999, 2), row(4, 999, 2)] };
const currentLeague = { ...fourLeague, settings: { playoff_week_start: 5, playoff_teams: 2 } };
const previewOptions = { end: 2, league: currentLeague, nameFor: names, board: nextBoard };
const freshMatchups = build(weeklyRows, previewOptions);
assert.equal(freshMatchups.rivals.length, 0, 'first meetings are not automatically called historical rivalries');
assert.equal(freshMatchups.previews.length, 2, 'verified records produce previews without an archive');
const unbeatenPreview = freshMatchups.previews.find(s => s.rosterIds.includes(1));
assert.match(unbeatenPreview.text, /Unbeaten starts meet/);
assert.equal(unbeatenPreview.category, 'Matchup preview');
assert.equal(unbeatenPreview.formThrough, 2);
assert.match(unbeatenPreview.body, /Alpha · 2–0 .*?\nCharlie · 2–0 /);
assert.match(unbeatenPreview.body, /122\.50 PPG\nCharlie · 2–0 · 112\.50 PPG/);
assert(!/999|projected|upcoming|will win/.test(unbeatenPreview.body), 'this week’s possibly live points never become completed form or a prediction');
assert.equal(unbeatenPreview.body.split('\n').length, 3, 'one cutoff and one line per team');
assert.equal(build(weeklyRows.slice(0, 1), previewOptions).previews.length, 0, 'missing completed weeks cannot create a current-form preview');
assert.equal(build(weeklyRows, { ...previewOptions, board: { ...nextBoard, week: 4 } }).previews.length, 0, 'stale form is not presented as this week’s form');
assert.equal(build(weeklyRows, { ...previewOptions, headToHead: false }).previews.length, 0, 'no invented H2H coverage for non-H2H formats');
assert.equal(build(weeklyRows, { ...previewOptions, board: { ...nextBoard, week: 5 } }).previews.length, 0, 'regular-season context does not invent playoff previews');
const medianPreview = build(weeklyRows, { ...previewOptions, league: { ...currentLeague, settings: { ...currentLeague.settings, league_average_match: 1 } } }).previews[0];
assert.match(medianPreview.body, /Records include median results\nAlpha · 4–0 .*\nCharlie · 4–0 /);
assert.match(medianPreview.body, /Alpha · 4–0 · 122\.50 PPG/, 'median games do not double the scoring-average denominator');
const lateStart = build(weeklyRows.map(w => ({ ...w, week: w.week + 2 })), { ...previewOptions, start: 3, end: 4, league: { ...currentLeague, settings: { start_week: 3, playoff_week_start: 8 } }, board: { ...nextBoard, week: 5 } });
assert.match(lateStart.previews[0].body, /Alpha · 2–0 · 122\.50 PPG/, 'scoring averages honor the league start week');
const latestRecap = freshMatchups.stories.find(s => s.kind === 'recap' && s.week === 2 && s.rosterIds.includes(1));
assert.match(latestRecap.body, /125\.00–100\.00/);
assert.match(latestRecap.body, /Alpha · 2–0\nBravo · 0–2/, 'visible recap copy explains the resulting records');
assert.match(median.stories.find(s => s.kind === 'recap').body, /including median results/, 'visible records preserve their scoring scope');
const rivalryWithForm = build(weeklyRows, { ...previewOptions, board: { week: 3, rows: weeklyRows[0].rows }, rivalries: [{ owners: ['1', '2'], name: 'The Derby' }] }).previews.find(s => s.followedRivalry);
assert(rivalryWithForm && rivalryWithForm.text.startsWith('The Derby:'));
assert.match(rivalryWithForm.body.split('\n\n')[0], /Through Week 2 · Matchup scoring\nAlpha · 2–0 .*\nBravo · 0–2 /);
assert.match(rivalryWithForm.body.split('\n\n')[1], /recorded series/);
assert.equal(rivalryWithForm.weight, 84, 'current context preserves the priority of a rivalry the user follows');
console.log('PASS matchup reporting: current stakes, visible result significance, median-aware averages, incomplete/stale cutoffs, new pairings and selected rivalries');

vm.runInContext(fs.readFileSync('js/shared/league-wire-identity.js', 'utf8'), context);
const namedLeague = league(2026, { users: [{ user_id: 'a', display_name: 'Alice', metadata: { team_name: 'Current Alpha' } }, { user_id: 'b', display_name: 'Bob', metadata: { team_name: 'Current Bravo' } }] });
const namedPast = { ...earlier, league: { ...earlier.league, users: [{ user_id: 'a', display_name: 'Alice', metadata: { team_name: 'Old Alpha' } }, { user_id: 'b', display_name: 'Bob', metadata: { team_name: 'Old Bravo' } }] } };
const ownersEdition = build([w(1, 100, 90)], { league: namedLeague, end: 1, priorSeasons: [namedPast], nameFor: rid => rid === 1 ? 'Current Alpha' : 'Current Bravo', rivalries: [{ owners: ['a', 'b'] }], board: { week: 2, rows: [row(1, 0), row(2, 0)] } });
const namedRecap = ownersEdition.stories.find(s => s.kind === 'recap');
assert.match(namedRecap.text, /Current Alpha/);
assert.equal(namedRecap.participants[0].ownerName, 'Alice');
assert.equal(namedRecap.participants[0].teamName, 'Current Alpha');
assert.equal(ownersEdition.rivals[0].a, 'Alice');
assert.equal(ownersEdition.rivals[0].teamA, 'Current Alpha');
assert.match(ownersEdition.previews[0].body, /recorded series has produced 2 wins for Alice and 0 for Bob/);
assert.equal(ownersEdition.archive.records[0].name, 'Alice');
assert.equal(ownersEdition.archive.records[0].teamName, 'Old Alpha');
assert.equal(ownersEdition.archive.records[0].ownerId, 'a');
const namedMilestone = build([w(1, 130, 100)], { league: namedLeague, end: 1, priorSeasons: [{ ...pastNineWins, league: namedPast.league, weeks: pastNineWins.weeks }], archiveComplete: true });
// Use the historical season's nine-week boundary for the career counter.
const career = build([w(1, 130, 100)], { league: namedLeague, end: 1, priorSeasons: [{ ...pastNineWins, league: { ...namedPast.league, settings: { playoff_week_start: 10 } } }], archiveComplete: true });
assert.match(career.stories.find(s => s.category === 'Career milestone').text, /^Alice: win No\. 10$/);
assert(!namedMilestone.stories.some(s => s.category === 'Career milestone'), 'a season boundary still limits owner career totals');
console.log('PASS owner-first journalism: current team headlines, person/team metadata, owner-based series, career milestones and original-season team names');

// A rivalry needs evidence beyond merely having shared a schedule.
const schedule = { week: 3, rows: [row(1, 0), row(2, 0)] };
const ordinary = build([w(1, 100, 90), w(2, 90, 100)], { end: 2, board: schedule });
assert.equal(ordinary.rivals.length, 0, 'a two-game split alone is an ordinary rematch');
assert.equal(ordinary.previews[0].category, 'Matchup preview');
assert(ordinary.previews[0].related.some(r => r.label === 'Regular-season history' && /1 win for Alpha and 1 for Bravo/.test(r.text)), 'ordinary previews keep verified history in supporting detail');
assert(!/rivalry|next chapter|Fresh stakes/.test(ordinary.previews[0].text));
const historyOf = scores => ({ league: league(2025, { settings: { playoff_week_start: scores.length + 1 } }), weeks: scores.map((pair, i) => w(i + 1, ...pair)) });
const splitHistory = historyOf([[120,90],[80,110],[130,100],[90,115]]);
const competitive = build([], { end: 0, priorSeasons: [splitHistory], board: { ...schedule, week: 1 } });
assert.equal(competitive.rivals.length, 1, 'a sustained competitive series earns discovery');
assert.match(competitive.previews[0].text, /break the deadlock/);
const closeHistory = historyOf([[102,100],[100,101],[120,100]]);
const close = build([], { end: 0, priorSeasons: [closeHistory], board: { ...schedule, week: 1 } });
assert.equal(close.rivals.length, 1, 'repeated close meetings with wins on both sides earn discovery');
assert.match(close.previews[0].text, /2 meetings decided by five or fewer/);
const oneSided = build([], { end: 0, priorSeasons: [historyOf([[120,90],[110,80],[130,90],[140,100],[130,90]])], board: { ...schedule, week: 1 } });
assert.equal(oneSided.rivals.length, 0, 'a schedule repeatedly dominated by one owner does not establish a rivalry by itself');
const selectedWithoutHistory = build([], { end: 0, board: { ...schedule, week: 1 }, rivalries: [{ owners: ['a', 'b'], name: 'Family feud' }] });
assert.equal(selectedWithoutHistory.rivals.length, 0);
assert.equal(selectedWithoutHistory.previews[0].category, 'Matchup preview');
assert(!selectedWithoutHistory.previews[0].followedRivalry);
const medianMisfortuneWeeks = weeklyRows.map((week, i) => ({ ...week, rows: week.rows.map(r => r.roster_id === 2 ? { ...r, points: 115 + i * 5 } : r) }));
const mediansDoNotInventWins = build(medianMisfortuneWeeks, { ...previewOptions, league: fourLeague, board: { week: 3, rows: [row(2, 999), row(4, 999), row(1, 999, 2), row(3, 999, 2)] } }).previews.find(s => s.rosterIds.includes(2));
assert.match(mediansDoNotInventWins.text, /first head-to-head win/);
assert.match(mediansDoNotInventWins.body, /Records include median results\nBravo · 2–2 .*\nDelta · 0–4 /);
const unbeatenOpponent = build(weeklyRows, { ...previewOptions, board: { week: 3, rows: [row(1, 0), row(4, 0), row(2, 0, 2), row(3, 0, 2)] } }).previews.find(s => s.rosterIds.includes(1));
assert.match(unbeatenOpponent.text, /An unbeaten test: Delta vs. Alpha/);
const noThinLookback = Journal.weeklyLookback([{ id: 'thin', documentary: true, lookbackEligible: false }, { id: 'substantive', documentary: true }], '2026:2');
assert.equal(noThinLookback.id, 'substantive', 'bare archive entries remain outside the featured lookback rotation');
console.log('PASS editorial gates: meaningful rivalry discovery, selected rivalries, current matchup stakes and substantive lookbacks');

const plainHistory = build([], { end: 0, priorSeasons: [namedPast] });
const retrospective = plainHistory.stories.find(s => s.category === 'Season review');
assert(retrospective && retrospective.documentary && retrospective.eventSeason === 2025);
assert.match(retrospective.text, /Alice’s 1–0 regular season in 2025/);
assert.match(retrospective.body, /250.00 in Week 1/);
assert.match(retrospective.body, /beat Bob 250.00–240.00/);
assert(!/champion|playoff seed/.test(retrospective.body), 'regular-season leadership does not award a championship');
assert.equal(retrospective.sources.length, 1);
assert.equal(retrospective.sources[0].url, 'https://api.sleeper.app/v1/league/L2025/matchups/1');
assert.equal(retrospective.participants[0].ownerName, 'Alice');
assert.equal(retrospective.participants[0].teamName, 'Old Alpha');
assert(!build([], { end: 0, priorSeasons: [{ ...namedPast, league: { ...namedPast.league, settings: { playoff_week_start: 3 } } }] }).stories.some(s => s.category === 'Season review'), 'one missing week withholds a season retrospective');
assert(!build([], { end: 0, priorSeasons: [{ ...namedPast, league: { ...namedPast.league, season: '2027' } }] }).stories.some(s => s.documentary), 'future seasons cannot generate history');
const medianHistory = { league: { ...fourLeague, league_id: 'L2025', season: '2025', settings: { ...fourLeague.settings, playoff_week_start: 3 } }, weeks: medianMisfortuneWeeks };
const medianRetrospective = build([], { end: 0, priorSeasons: [medianHistory] }).stories.find(s => s.category === 'Season review');
assert.match(medianRetrospective.body, /4–0, including median results/);
assert.match(medianRetrospective.related[0].text, /All 2 regular-season weeks/);
assert(Journal.frontPage(plainHistory.stories).length === 0, 'generic retrospectives never enter current headlines');
console.log('PASS generic league history: complete-season reviews, owner-first identity, original scores, median records, missing weeks and future cutoffs');

const firstSeasonOpening = build([], { end: 0, board: { week: 1, rows: [row(1, 0), row(2, 0)] } });
assert.equal(firstSeasonOpening.previews.length, 1);
assert.equal(firstSeasonOpening.previews[0].category, 'Matchup preview');
assert.match(firstSeasonOpening.previews[0].text, /Opening week: Alpha vs. Bravo/);
assert.equal(firstSeasonOpening.previews[0].body, '');
assert.equal(firstSeasonOpening.previews[0].related.length, 0);
assert(!/0–0|average|rivalry/.test(firstSeasonOpening.previews[0].body), 'opening coverage does not invent current form or rivalry');

// Copy must preserve ties, exact thresholds and the identity behind historical scores.
const accountNames = rid => rid === 1 ? 'mwitkowski' : 'Dirty Mike and the Boys';
const tiedVoice = build([w(1, 100, 100)], { end: 1, nameFor: accountNames }).stories.find(s => s.kind === 'recap');
assert.match(tiedVoice.text, /tied at 100.00/);
assert(!/won|beat|winning/.test(tiedVoice.body), 'level scores never acquire a winning lede');
const exactMilestone = build([w(1, 250, 200), w(2, 250, 200), w(3, 250, 200), w(4, 250, 200)], { nameFor: accountNames }).stories.find(s => s.category === 'Milestone');
assert.match(exactMilestone.text, /reached 1,000/);
assert.match(exactMilestone.body, /season total to 1000.00/);
assert(!/past|passing|over the line/.test(exactMilestone.body + exactMilestone.text), 'an exact milestone is reached, not passed');
const oldReversed = historyOf([[90, 100], [90, 100]]);
const reversedVoice = build([], { end: 0, priorSeasons: [oldReversed], board: { week: 1, rows: [row(1, 0), row(2, 0)] }, rivalries: [{ owners: ['a', 'b'] }], nameFor: accountNames }).previews[0];
assert.match(reversedVoice.body, /Dirty Mike and the Boys won the last meeting 100.00–90.00 in 2025, Week 2/);
console.log('PASS newsroom facts: tied results, exact milestones and dated winner-first history');

// A short brief needs real detail without promoting an incomplete lineup,
// a bench score or a later week into evidence for its leading player.
vm.runInContext(fs.readFileSync('js/shared/league-wire-reading.js', 'utf8'), context);
const briefLeague = league(2026, {
    settings: { playoff_week_start: 5, playoff_teams: 2 },
    rosters: [1, 2, 3, 4].map(rid => ({ roster_id: rid, owner_id: `owner-${rid}` })),
});
const briefNames = { alpha: 'Amon-Ra St. Brown', support: 'James Cook', bravo: 'Lamar Jackson', charlie: 'Ja’Marr Chase', third: 'CeeDee Lamb', bench: 'Bench Only', future: 'Future Week Star' };
const playerForBrief = pid => briefNames[pid] || 'A starting player';
const briefWeekOne = { week: 1, rows: [row(1, 100), row(2, 90), row(3, 80, 2), row(4, 70, 2)] };
const briefWeekTwo = { week: 2, rows: [
    row(1, 150, 1, { starters: ['0', 'alpha', 'support', 'alpha'], players_points: { alpha: 40, support: 20, bench: 9000 } }),
    row(2, 120, 1, { starters: ['bravo'], players_points: { bravo: 35 } }),
    row(3, 125, 2, { starters: ['charlie'], players_points: { charlie: 30 } }),
    row(4, 110, 2),
] };
const briefBuild = (second = briefWeekTwo, extra = {}) => build([briefWeekOne, second], { league: briefLeague, end: 2, nameFor: names, playerName: playerForBrief, ...extra });
const briefRecord = output => output.stories.find(story => story.week === 2 && story.kind === 'record' && story.metricLabel === 'fantasy points');
const replaceBriefLeader = changes => ({ ...briefWeekTwo, rows: briefWeekTwo.rows.map((entry, index) => index ? entry : { ...entry, ...changes }) });
const richBriefs = briefBuild(), richRecord = briefRecord(richBriefs);
assert(richRecord);
assert.match(richRecord.body.split('\n\n')[0], /Amon-Ra St\. Brown.*40\.00/);
assert.match(context.WrWireReading.deck(richRecord), /Amon-Ra St\. Brown.*40\.00/, 'the card summary includes the concrete contribution, not only the expanded story');
assert.match(richRecord.body.split('\n\n')[1], /Alpha.*Bravo|Bravo.*Alpha/);
assert.match(richRecord.body.split('\n\n')[1], /150\.00[–-]120\.00/);
assert.match(richRecord.body.split('\n\n')[1], /2–0/, 'record context includes this week’s result, not the previous record');
assert.doesNotMatch(richRecord.body, /9000|Bench Only/);
assert.equal((richRecord.body.match(/Amon-Ra St\. Brown/g) || []).length, 1, 'duplicate starter IDs do not duplicate the leading contribution');
assert(richRecord.body.split(/\s+/).length <= 110, 'a richer brief remains a short read');
const richCrown = richBriefs.stories.find(story => story.week === 2 && story.category === 'Scoring crown');
assert.match(richCrown.body, /Amon-Ra St\. Brown.*40\.00/);

for (const incomplete of [undefined, null, '20', Number.NaN, Number.POSITIVE_INFINITY]) {
    const output = briefBuild(replaceBriefLeader({ players_points: { alpha: 40, support: incomplete, bench: 9000 } }));
    const record = briefRecord(output), recap = output.stories.find(story => story.week === 2 && story.kind === 'recap' && story.rosterIds.includes(1));
    assert.doesNotMatch(record.body, /Amon-Ra St\. Brown/, 'an incomplete starter score cannot establish a lineup leader');
    assert.doesNotMatch(recap.body, /Amon-Ra St\. Brown/, 'recaps use the same completeness guard');
    assert.doesNotMatch(record.body + recap.body, /Bench Only|9000/);
}
const noLineup = briefRecord(briefBuild(replaceBriefLeader({ starters: ['0', 0], players_points: { bench: 9000 } })));
assert.doesNotMatch(noLineup.body, /Amon-Ra St\. Brown|James Cook|Bench Only/);
for (const placeholder of ['Player alpha', 'Player 12345', 'A starting player', '']) {
    const unknown = briefRecord(briefBuild(briefWeekTwo, { playerName: pid => pid === 'alpha' ? placeholder : playerForBrief(pid) }));
    assert.doesNotMatch(unknown.body, /Player alpha|Player 12345|A starting player/);
    assert.doesNotMatch(unknown.body, /James Cook/, 'an unnamed high scorer does not promote the runner-up');
}
const zeroLeader = briefRecord(briefBuild(replaceBriefLeader({ players_points: { alpha: 0, support: -4, bench: 9000 } })));
assert.match(zeroLeader.body, /Amon-Ra St\. Brown.*0\.00/, 'a valid zero is not mistaken for missing data');
const negativeLeader = briefRecord(briefBuild(replaceBriefLeader({ players_points: { alpha: -1, support: -4, bench: 9000 } })));
assert.match(negativeLeader.body, /Amon-Ra St\. Brown.*-1\.00/, 'negative scoring remains signed and factual');
assert.doesNotMatch(negativeLeader.body, /powered|carried|accounted for/);

const tiedPlayers = briefRecord(briefBuild(replaceBriefLeader({ players_points: { alpha: 40, support: 40, bench: 9000 } })));
assert.match(tiedPlayers.body, /Amon-Ra St\. Brown/); assert.match(tiedPlayers.body, /James Cook/);
assert.match(tiedPlayers.body, /40\.00/);
assert.equal((tiedPlayers.body.match(/Amon-Ra St\. Brown/g) || []).length, 1);
const threeLeaders = briefRecord(briefBuild(replaceBriefLeader({ starters: ['alpha', 'support', 'third'], players_points: { alpha: 40, support: 40, third: 40 } })));
assert.match(threeLeaders.body, /shared.*lineup lead.*40\.00|shared.*lead.*40\.00/, 'a bounded player mention cannot imply a sole leader when more players tie');
const partlyNamedTie = briefRecord(briefBuild(replaceBriefLeader({ starters: ['alpha', 'unknown'], players_points: { alpha: 40, unknown: 40 } })));
assert.match(partlyNamedTie.body, /Amon-Ra St\. Brown.*shared.*lead.*40\.00/);

const tiedTeams = briefBuild({ ...briefWeekTwo, rows: briefWeekTwo.rows.map(entry => entry.roster_id === 3 ? { ...entry, points: 150 } : entry) });
for (const article of [briefRecord(tiedTeams), tiedTeams.stories.find(story => story.week === 2 && story.category === 'Scoring crown')]) {
    assert.match(article.body, /For Alpha,.*Amon-Ra St\. Brown.*40\.00/);
    assert.match(article.body, /For Charlie,.*Ja’Marr Chase.*30\.00/, 'tied teams retain their own leading player and points');
}
const cutoffBriefs = briefBuild(briefWeekTwo, { weeks: [briefWeekOne, briefWeekTwo, { week: 3, rows: [row(1, 8888, 1, { starters: ['future'], players_points: { future: 7777 } }), row(2, 100), row(3, 100, 2), row(4, 90, 2)] }] });
assert.doesNotMatch(JSON.stringify(cutoffBriefs.stories), /Future Week Star|7777|8888/, 'later results cannot enrich an earlier edition');
const adjusted = briefRecord(briefBuild(replaceBriefLeader({ points: 500, custom_points: 151 })));
assert.match(adjusted.body, /151\.00/); assert.match(adjusted.body, /40\.00/);
assert.doesNotMatch(adjusted.body, /500\.00|%|percent|accounted for|share of/, 'individual points do not become a claimed share of an adjusted official total');
const medianBrief = briefRecord(briefBuild(briefWeekTwo, { league: { ...briefLeague, settings: { ...briefLeague.settings, league_average_match: 1 } } }));
assert.match(medianBrief.body, /4–0.*including median results/, 'richer record context includes the current week’s median result');
const nonHeadToHeadBriefs = briefBuild(briefWeekTwo, { headToHead: false });
assert.match(briefRecord(nonHeadToHeadBriefs).body, /Amon-Ra St\. Brown.*40\.00/);
assert.doesNotMatch(briefRecord(nonHeadToHeadBriefs).body, /\bbeat\b|\bwon\b|2–0|4–0/, 'a scoring contribution does not manufacture a head-to-head result for another format');
const losingLeaderWeeks = [
    { week: 1, rows: [row(1, 120), row(2, 105), row(3, 130, 2), row(4, 90, 2)] },
    { ...briefWeekTwo, rows: briefWeekTwo.rows.map(entry => ({ ...entry, points: { 1: 150, 2: 160, 3: 80, 4: 90 }[entry.roster_id] })) },
];
const losingLeader = briefBuild(briefWeekTwo, { weeks: losingLeaderWeeks, league: { ...briefLeague, settings: { ...briefLeague.settings, league_average_match: 1 } } }).stories.find(story => story.week === 2 && story.category === 'Power shift');
assert(losingLeader && losingLeader.rosterIds.includes(1));
assert.match(losingLeader.body, /Amon-Ra St\. Brown.*40\.00/);
assert.match(losingLeader.body, /lost.*Bravo|Bravo.*beat.*Alpha/, 'moving first via median results does not invent a head-to-head win');
assert.match(losingLeader.body, /3–1/);
const rollingWeeks = [1, 2, 3, 4].map(week => ({ ...briefWeekTwo, week, rows: briefWeekTwo.rows.map(entry => ({ ...entry, points: entry.roster_id === 1 ? 300 : entry.points })) }));
const rollingBriefs = briefBuild(briefWeekTwo, { weeks: rollingWeeks, end: 4 });
assert.match(rollingBriefs.stories.find(story => story.week === 4 && story.category === 'Milestone').body, /Amon-Ra St\. Brown.*40\.00/);
assert.match(rollingBriefs.stories.find(story => story.week === 4 && story.category === 'Milestone').body, /4–0/);
assert.match(rollingBriefs.stories.find(story => story.week === 4 && story.category === 'On a roll' && story.rosterIds.includes(1)).body, /Amon-Ra St\. Brown.*40\.00/);
const hardLuck = briefBuild({ ...briefWeekTwo, rows: briefWeekTwo.rows.map(entry => entry.roster_id === 2 ? { ...entry, points: 140 } : entry) }).stories.find(story => story.week === 2 && story.category === 'Hard luck');
assert.match(hardLuck.text, /No\. 2 in Week 2 scoring/);
assert.match(hardLuck.body, /Lamar Jackson.*35\.00/, 'a hard-luck feature names the losing team’s actual contributor');
console.log('PASS richer Wire briefs: useful card detail, actual starter evidence, missing/zero/signed points, tie attribution, bench and cutoff isolation, adjusted totals and median scope');

// Synthetic results. Correcting a score, loading history or editing a team
// name updates one game's coverage instead of creating another event.
{
    const schedule = {week: 2, rows: [row(2, 0),row(1, 0)]};
    const before = build([w(1,90,80)], {end:1,board:schedule}).previews[0];
    const edition = build([w(1,90,80), w(2,120,100)], {end:2});
    const current = edition.stories.filter(s=>s.week===2);
    const recap = current.find(s=>s.kind==='recap');
    const updated = build([w(1,90,80), {week:2, rows:[row(2,130),row(1,120)]}], {
        end:2, priorSeasons:[earlier], nameFor:rid=>'Renamed '+rid,
    }).stories.find(s=>s.kind==='recap' && s.week===2);
    assert.equal(before.stage,'preview');
    assert.equal(recap.stage,'result');
    assert.equal(before.eventId,recap.eventId);
    assert.equal(updated.eventId,recap.eventId);
    assert.notEqual(updated.text,recap.text);
    assert(recap.related.some(s=>s.label==='Entering Week 2' && s.text.includes('1–0')));
    assert(current.some(s=>s.stage==='fallout' && s.eventId===before.eventId));
    const grouped = Journal.rank([before, ...current]);
    assert.equal(grouped.length,1);
    assert.equal(grouped[0].kind,'recap');
    assert(grouped[0].related.some(r=>r.label==='Record book'));
    const foreign = build([w(1,90,80),w(2,120,100)], {league:league(2026,{league_id:'other'}),end:2});
    const other = foreign.stories.find(s=>s.kind==='recap' && s.week===2);
    assert.notEqual(other.eventId,recap.eventId);
    assert.equal(Journal.rank([recap,other]).length,2);
    const all = Journal.rank(edition.stories,{chronological:true});
    assert.equal(all.length,2);
    assert.notEqual(all[0].text,all[1].text);
    assert.equal(all[0].week,2);
    assert.deepEqual(edition.previousTable,build([w(1,90,80)],{end:1}).table);
    assert.equal(Journal.frontPage([{...recap,opinion:true},{...recap,bylawReport:true},{...recap,feature:true}]).length,0);
    assert.equal(Journal.rank([{...recap,contextOnly:true}]).length,0);
}
{
    const now = 1700000000000;
    const deal = {status:'complete',transaction_id:'trade-1',created:now-1,type:'trade',roster_ids:[1,2],adds:{p1:1,p2:2}};
    const waiver = {status:'complete',transaction_id:'waiver-1',created:now-2,type:'waiver',adds:{p1:1},settings:{waiver_bid:241}};
    const transactions = [deal,deal,waiver,{...waiver,league_id:'other',transaction_id:'foreign'},
        {...waiver,status:'failed',transaction_id:'failed'},{...waiver,transaction_id:'old',created:now-8*86400000},
        {...waiver,transaction_id:'future',created:now+1},{...waiver,transaction_id:undefined}];
    const args={league:league(2026),nameFor:names,transactions,now};
    const named=Journal.moves({...args,playerName:pid=>pid==='p1'?'Ken Jones':'John Smith'});
    assert.equal(named.length,3);
    assert.equal(named[0].text,'Ken Jones to Alpha from Bravo');
    assert.equal(named[0].body,'John Smith → Bravo');
    assert.equal(named[1].text,'Ken Jones to Alpha for $241');
    assert.match(named[2].text,/2 moves · 1 trade/);
    for(const unknown of [pid=>pid,pid=>'Player '+pid,()=>undefined,()=> '4018']){
        const fallback=Journal.moves({...args,playerName:unknown});
        assert.equal(fallback.length,2);
        assert.equal(fallback[0].eventId,named[1].eventId);
        assert.equal(fallback[0].text,'Alpha spent $241 on a waiver claim');
    }
}
for (const key of ['luck-engine','league-wire-playoffs','wire-hunt','wire-field-seeding']) {
    vm.runInContext(fs.readFileSync('js/shared/'+key+'.js','utf8'),context);
}
{
    const settings={playoff_week_start:4,playoff_teams:2,divisions:0,league_average_match:0,last_scored_leg:2};
    const edition = (playoff_seed_type,extra={})=>build(weeklyRows,{end:2,nameFor:names,
        league:{...fourLeague,settings:{...settings,playoff_seed_type}},...extra});
    for (const code of [0,1]) {
        const current=edition(code).stories.filter(s=>s.week===2);
        const exits=current.filter(s=>s.stakes?.kind==='elimination');
        assert.equal(exits.length,2);
        assert(exits.every(s=>s.stakes.changes.some(t=>t.status==='Clinched') && s.resultOnly && !s.resultOnly.stakes));
        assert(exits.every(s=>s.body.includes('1–2') && s.body.includes('0–2') && !s.text.includes('0–2')));
        assert.equal(Journal.frontPage(current)[0].stakes.kind,'elimination');
    }
    for(const unsupported of [edition(9),edition(undefined),edition(1,{forecastHold:'Checking rules'}),edition(0,{weeks:weeklyRows.slice(1)})])
        assert(!unsupported.stories.some(s=>s.stakes || s.category==='Playoff race'));
    const tied = edition(0,{weeks:[weeklyRows[0],{week:2,rows:[row(1,90),row(2,90),row(3,90,2),row(4,90,2)]}]});
    assert(!tied.stories.some(s=>s.stakes),'a reachable tie is neither a berth nor an elimination');
}
console.log('PASS Wire event identities, transactions, deduplication and proven changes in playoff eligibility');
