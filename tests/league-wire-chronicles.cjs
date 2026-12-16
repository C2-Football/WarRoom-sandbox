'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const root = { console }; root.window = root;
vm.createContext(root);
for (const file of ['league-live-scores', 'league-live-table', 'league-wire-chronicles-data', 'league-wire-chronicles', 'league-wire-identity', 'league-wire-journal']) vm.runInContext(fs.readFileSync(`js/shared/${file}.js`, 'utf8'), root);
const one = { league_id: '1356311207652360192', season: '2026', settings: { playoff_week_start: 15 }, rosters: [{ roster_id: 1, owner_id: '510866780064288768' }, { roster_id: 2, owner_id: '511343705642745856' }] };
const make = (league = one, extra = {}) => root.WrWireStories.build({ league, weeks: [], end: 0, nameFor: rid => `Current ${rid}`, ...extra });
const book = make();
{
    const league = {league_id:'1312100327931019264',season:'2026',
        scoring_settings:{idp_tkl_solo:0.5,idp_tkl_ast:0.25,idp_tkl:0,idp_pass_def:5,idp_qb_hit:1.25}};
    const rows = Array.from({length:16},(_,i)=>({id:String(i+1),pointsSource:'posted',againstSource:'posted',
        weeklyPF:2000,weeklyPA:2000,pointsFor:2000,pointsAgainst:2000,weekly:[]}));
    const snapshot = {throughWeek:14,rows};
    for (const [id,opp,pts,opponentPoints,change] of [[4,7,302.20,251.10,.25],[7,4,251.10,302.20,-.50],
        [10,5,159.61,107.21,1.25],[11,6,99.51,225.02,5],[12,2,164.15,201,-.25],[14,13,227.58,259.09,1.25],
        [16,6,186.96,226.53,.25]]) {
        rows[id-1].weekly.push({week:id===16?13:11,opponentId:String(opp),pts,opponentPoints});
        rows[id-1].weeklyPF+=change;
        rows[opp-1].weeklyPA+=change;
    }
    const review = ()=>root.WrWireChronicles.scoringHistory(league,snapshot);
    assert.equal(JSON.stringify(review()),JSON.stringify([{week:11,delta:700},{week:13,delta:25}]));
    assert.equal(root.WrWireChronicles.scoringHistory(one,snapshot),null);
    assert.equal(root.WrWireChronicles.scoringHistory(league,{...snapshot,throughWeek:13}),null);
    rows[0].pointsAgainst+=1;
    rows[1].pointsAgainst-=1;
    assert.equal(review(),null,'an identical net discrepancy on different opponents is insufficient evidence');
    rows[0].pointsAgainst-=1;
    rows[1].pointsAgainst+=1;
    rows[10].weekly[0].pts-=0.01;
    assert.equal(review(),null,'changed game results invalidate the reconstruction');
}
assert(book.chronicle);
assert.equal(book.high, null, 'documentary scores do not change regular-season highs');
assert.equal(book.rivals.length, 0, 'championships are not regular-season rivalry wins');
assert(book.stories.some(s => /back-to-back titles/.test(s.text) && /Malcolm/.test(s.text)));
assert(book.stories.some(s => /Spencer.*2012 title/.test(s.text)));
assert(!book.stories.some(s => /Chelsea.*2015 title/.test(s.text)), 'uncertain winner withheld');
assert(book.stories.every(s => s.sources.length && s.eventSeason < 2026));
const old = make({ ...one, season: '2023' });
assert(old.stories.every(s => s.eventSeason < 2023), 'no later or same-season title/award leaks');
assert(!old.stories.some(s => /Malcolm Wohler’s back-to-back/.test(s.text)));
const renamed = make({ ...one, league_id: 'new-league', previous_league_id: one.league_id });
assert(renamed.chronicle, 'verified direct renewal inherits archive');
const other = make({ ...one, league_id: 'unrelated', name: 'CTB The One - Year 15' });
assert(!other.chronicle, 'name spoof does not select an archive');
const board = { week: 1, rows: [{ roster_id: 1, points: 0, matchup_id: 1 }, { roster_id: 2, points: 0, matchup_id: 1 }] };
const matchup = make(one, { board });
const rematch = matchup.previews.find(s => /CHAMPIONSHIP REMATCH/.test(s.label));
assert(rematch && /2024 final/.test(rematch.body));
assert(rematch.related.some(r => /2023 final/.test(r.text)), 'earlier finals remain available as context');
assert(!/Source:|winners_bracket|separate from/.test(rematch.body), 'provenance stays out of the story prose');
assert(rematch.sources.length && rematch.related.some(r => /separate from the regular-season/.test(r.text)), 'sources and scope remain attached');
const replacement = make({ ...one, rosters: [{ roster_id: 1, owner_id: 'replacement' }, one.rosters[1]] }, { board });
assert(!replacement.previews.some(s => s.id.startsWith('title-rematch:')), 'slot replacement never inherits titles');
const played = make(one, { end: 1, weeks: [{ week: 1, rows: [{ roster_id: 1, points: 100, matchup_id: 1 }, { roster_id: 2, points: 90, matchup_id: 1 }] }] });
assert(played.stories.find(s => s.kind === 'recap').related.some(r => r.label === 'Championship history'));
assert.equal(played.high, 100);
assert.equal(played.table[0].wins, 1);
const psycho = { ...one, league_id: '1312100327931019264', rosters: [{ roster_id: 1, owner_id: '540392203863576576' }, { roster_id: 2, owner_id: '919791788930527232' }] };
const pb = make(psycho);
assert(pb.stories.some(s => /TWhy123.*2025 title/.test(s.text)), 'missing Psycho title filled from bracket');
assert(!pb.stories.some(s => /Steve Crusinberry/.test(s.text)), 'same account remains league-scoped');
const corrected = pb.chronicle.finals.find(f => f.season === 2023);
assert.equal(corrected.scores[0], 222.14);
assert.equal(corrected.originalScores[0], 222.18);
assert.equal(corrected.reconciliation, 'score-correction');
assert(pb.stories.some(s => s.related.some(r => /workbook recorded/.test(r.text))));
assert.equal(pb.chronicle.records.length, 10);
assert.equal(pb.chronicle.records.find(f => f.season === 2025 && f.award === 'SEASON POINTS LEADER').observed.value, 3233.56);
assert(pb.stories.some(s => s.text.includes('2025 manager of the year') && s.rosterIds.includes(1)), 'same-season explicit award alias maps manager honors');
assert(!make({ ...psycho, season: '2025' }).chronicle.finals.some(f => f.season === 2025));
assert(!make({ ...psycho, season: '2025' }).chronicle.records.some(f => f.season === 2025));
const input = JSON.stringify(root.WrWireChroniclesData);
make(one); make(psycho); make({ ...one, season: '2021' });
assert.equal(JSON.stringify(root.WrWireChroniclesData), input, 'editions do not mutate shared facts');
assert(fs.readFileSync('index.html', 'utf8').indexOf('league-wire-chronicles.js') < fs.readFileSync('index.html', 'utf8').indexOf('league-wire-journal.js'));
console.log('PASS Wire chronicles: league identity, owner replacement, overlap, original scores, title supplements, episode cutoffs, rematches and recap context');

const loneChampion = { ...one, rosters: [one.rosters[0], { ...one.rosters[1], owner_id: 'new-opponent' }] };
const current = make(loneChampion, { end: 3, weeks: [1, 2, 3].map(week => ({ week, rows: [{ roster_id: 1, matchup_id: 1, points: 90 }, { roster_id: 2, matchup_id: 1, points: 100 }] })) });
const titleWatch = current.stories.find(s => s.contextual);
assert(titleWatch && !titleWatch.documentary && /three games without a win/.test(titleWatch.text));
assert.match(titleWatch.body, /Through Week 3, Malcolm Wohler is 0–3/);
assert.match(titleWatch.body, /2024.*2023/);
assert.equal(titleWatch.week, 3);
assert(titleWatch.sources.length > 0 && titleWatch.rosterIds.includes(1));
assert(!make(one).stories.some(s => s.contextual), 'no current record means no form-based title story');
const gap = make(one, { end: 2, weeks: [{ week: 1, rows: [{ roster_id: 1, matchup_id: 1, points: 100 }, { roster_id: 2, matchup_id: 1, points: 90 }] }] });
assert(!gap.stories.some(s => s.contextual), 'missing weeks cannot be presented as current form');
const defense = make({ ...one, season: '2025' }, { end: 1, weeks: [{ week: 1, rows: [{ roster_id: 1, matchup_id: 1, points: 100 }, { roster_id: 2, matchup_id: 1, points: 90 }] }] });
assert(defense.stories.some(s => s.contextual && /opens the title defense with a win/.test(s.text) && /3 consecutive titles/.test(s.body)));
assert(!defense.stories.some(s => s.contextual && /2025 title/.test(s.body)), 'the title defense does not know future honors');
const replacementCurrent = make({ ...one, rosters: [{ roster_id: 1, owner_id: 'replacement' }, one.rosters[1]] }, { end: 1, weeks: [{ week: 1, rows: [{ roster_id: 1, matchup_id: 1, points: 100 }, { roster_id: 2, matchup_id: 1, points: 90 }] }] });
assert(!replacementCurrent.stories.some(s => s.contextual && s.rosterIds.includes(1)), 'replacement owners do not inherit a title pedigree');
assert(root.WrWireStories.frontPage(current.stories).every(s => !s.documentary));
assert(root.WrWireStories.weeklyLookback(current.stories, '2026:2').documentary);
console.log('PASS current title context: season cutoff, current results, title defense, missing weeks and owner continuity');

const contextualRematch = make(one, {
    end: 2,
    weeks: [1, 2].map(week => ({ week, rows: [{ roster_id: 1, matchup_id: 1, points: 90 }, { roster_id: 2, matchup_id: 1, points: 100 }] })),
    board: { ...board, week: 3 },
    rivalries: [{ owners: one.rosters.map(r => r.owner_id), name: 'The Finals Feud' }],
});
assert.equal(contextualRematch.previews.length, 1, 'current rivalry and historical final produce one story, not two headlines for the same matchup');
assert.match(contextualRematch.previews[0].text, /^The Finals Feud:/, 'championship enrichment preserves a personally named rivalry');
assert.match(contextualRematch.previews[0].body.split('\n\n')[0], /Through Week 2 · Matchup scoring\nCurrent 1 · 0–2 .*\nCurrent 2 · 2–0 /);
assert.equal(contextualRematch.previews[0].formThrough, 2);
assert(contextualRematch.previews[0].related.some(r => r.label === 'Championship history' && /2024 final/.test(r.text)));
assert.match(titleWatch.body.split('\n\n')[0], /Current 1 lost to Current 2, 90.00–100.00/);
assert(!/2024|2023/.test(titleWatch.body.split('\n\n')[0]), 'current title-watch deck leads with this season, with championship history in a separate paragraph');
const medianTitle = make({ ...one, season: '2025', settings: { ...one.settings, league_average_match: 1 } }, {
    end: 1, weeks: [{ week: 1, rows: [{ roster_id: 1, matchup_id: 1, points: 90 }, { roster_id: 2, matchup_id: 1, points: 100 }] }],
}).stories.find(s => s.contextual && s.rosterIds.includes(1));
assert.match(medianTitle.body, /Through Week 1, Malcolm Wohler is 0–2, including median results/);
console.log('PASS championship newsroom context: present-first paragraphs, median scope and one preview per matchup');

assert.match(titleWatch.text, /Malcolm Wohler/);
assert(!titleWatch.text.includes('Current 1'), 'the manager, rather than a current rebrand, anchors title history');
assert.equal(titleWatch.participants[0].ownerName, 'Malcolm Wohler');
assert.equal(titleWatch.participants[0].teamName, 'Current 1');
const oldFinal = book.stories.find(s => s.id === 'chronicle:the-one-final-2024');
assert(oldFinal.participants.some(p => p.ownerName === 'Malcolm Wohler' && p.teamName === null), 'unloaded historical team names do not borrow a current label');
const archivedLeague = { ...one, league_id: '1125885418701967360', season: '2024', users: [{ user_id: one.rosters[0].owner_id, display_name: 'MWohler', metadata: { team_name: 'Original era team' } }] };
const historicalNames = make(one, { priorSeasons: [{ league: archivedLeague, weeks: [] }] }).stories.find(s => s.id === 'chronicle:the-one-final-2024');
assert.equal(historicalNames.participants.find(p => p.ownerName === 'Malcolm Wohler').teamName, 'Original era team');
assert.equal(historicalNames.participants.find(p => p.ownerName === 'Malcolm Wohler').season, '2024');
console.log('PASS owner-first championship context with separate current and original-era team labels');

// Pedigree alone never fills a current-news slot.
const scoredWeeks = (count, firstWins = false) => Array.from({ length: count }, (_, i) => ({ week: i + 1, rows: [{ roster_id: 1, matchup_id: 1, points: firstWins ? 100 : 90 }, { roster_id: 2, matchup_id: 1, points: firstWins ? 90 : 100 }] }));
const quiet = make(one, { end: 2, weeks: scoredWeeks(2) });
assert(!quiet.stories.some(s => s.contextual), 'two ordinary weeks do not regenerate stories for every prior champion');
const multipleDevelopments = make(one, { end: 3, weeks: scoredWeeks(3) });
assert.equal(multipleDevelopments.stories.filter(s => s.contextual).length, 1, 'an edition chooses one substantive title development');
assert(!make(loneChampion, { end: 4, weeks: scoredWeeks(4) }).stories.some(s => s.contextual), 'continuing a losing run does not reprint last week’s third-loss milestone');
const thirdWin = make(loneChampion, { end: 3, weeks: scoredWeeks(3, true) }).stories.find(s => s.contextual);
assert.equal(thirdWin.development, 'third-win');
assert.match(thirdWin.body, /three straight head-to-head wins/);
assert(!make(loneChampion, { end: 4, weeks: scoredWeeks(4, true) }).stories.some(s => s.contextual), 'four straight does not repeat the three-win title story');
const stopped = make(loneChampion, { end: 4, weeks: scoredWeeks(3).concat({ week: 4, rows: [{ roster_id: 1, matchup_id: 1, points: 110 }, { roster_id: 2, matchup_id: 1, points: 90 }] }) }).stories.find(s => s.contextual);
assert.equal(stopped.development, 'skid-ended');
assert.match(stopped.body, /ends 3 straight head-to-head losses/);
assert(!make(loneChampion, { end: 3, weeks: scoredWeeks(2) }).stories.some(s => s.contextual), 'a missing current result cannot trigger a title development');
const medianThird = make({ ...loneChampion, settings: { ...one.settings, league_average_match: 1 } }, { end: 3, weeks: scoredWeeks(3, true) }).stories.find(s => s.contextual);
assert.match(medianThird.body, /head-to-head wins/);
assert.match(medianThird.body, /6–0, including median results/);
const repeatFinal = book.stories.find(s => s.text.includes('Malcolm Wohler’s 2023–2024 back-to-back'));
assert.match(repeatFinal.body, /2023 · 14\.53-point win over Brooks Farris/);
assert.match(repeatFinal.body, /2024 · 56\.95-point win over Brooks Farris/);
assert(!repeatFinal.body.includes('The same opponent reached both finals'), 'the second paragraph contributes score evidence instead of repeating the premise');
const brady = book.stories.find(s => s.category === 'Player legacy' && s.text.includes('Tom Brady'));
assert.match(brady.body, /Ivan Hartung in 2020 and Blake Hudson in 2021/);
assert(brady.related.some(r => /not current roster membership/.test(r.text)));
assert(!/not a claim|not current|Hall of Fame lists/.test(brady.body), 'scope notes stay outside readable legacy copy');
assert(brady.sources.some(s => s.url?.includes('510867015616401408')), 'newly connected title context carries its documentary evidence');
const supplemented = pb.stories.find(s => s.id === 'chronicle:psycho-final-2025');
assert(!/fills a gap|Sleeper|supplied chronicles/.test(supplemented.body));
assert(supplemented.related.some(r => /fills a gap/.test(r.text)), 'technical provenance remains available beside the history');
const old2020 = book.stories.find(s => s.id === 'chronicle:the-one-final-2020');
assert(!/2021|2022|2023|2024|2025/.test(old2020.body), 'a historical feature only draws connections available by its own event season');
console.log('PASS substantive title watch and history: event gates, one lead, no repeated milestones, median scope, new evidence and documentary cutoffs');

assert(!make(one, { priorSeasons: [{ league: { ...one, season: '2025', settings: { playoff_week_start: 2 } }, weeks: scoredWeeks(1) }] }).stories.some(s => s.category === 'Season review'), 'curated leagues keep their documentary desk without redundant generic season cards');
