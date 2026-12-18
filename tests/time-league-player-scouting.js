'use strict';
const assert = require('node:assert/strict');
global.window = globalThis; window.App = {};
for (const name of ['roster', 'rules', 'draft-room', 'era-rules', 'season', 'helmet', 'engine', 'hidden-years', 'player-stats', 'public-state']) require('../js/shared/time-league-' + name + '.js');
const { TimeLeagueEngine: E, TimeLeagueSeason: S, TimeLeaguePlayerStats: P, TimeLeaguePublicState: Public } = App;
// Check conditional estimates independently by dealing every possible public
// order. Recorded zeroes, negative performances and blank slots are distinct.
function orders(deck) {
    if (!deck.length) return [[]];
    return deck.flatMap((value, i) => orders(deck.filter((_, j) => j !== i)).map(tail => [value, ...tail]));
}
for (const deck of [[null], [0], [-4, null], [8, 0, null, -4], [4, 4, null, null, -1], [2, 7, -2, 4, 0, null]]) {
    const all = orders(deck);
    const points = deck.reduce((sum, value) => sum + (value || 0), 0);
    const games = deck.filter(value => value != null).length;
    for (const available of [null, false, true]) {
        const matches = all.filter(row => available === null || (row[0] !== null) === available);
        for (let weeks = 1; weeks <= deck.length; weeks++) {
            const forecast = S.poolForecast(points, games, deck.length, weeks, available);
            if (!matches.length) { assert.equal(forecast, null); continue; }
            const mean = matches.reduce((sum, row) => sum + row.slice(0, weeks).reduce((s, n) => s + (n || 0), 0), 0) / matches.length;
            assert(Math.abs(forecast.points - mean) < 1e-10);
            assert.equal(forecast.likelihood, matches.length / all.length);
        }
    }
}
assert.equal(S.poolForecast(5, 4, 3, 1, true), null);
assert.equal(S.poolForecast(NaN, 1, 3, 1, false), null);
assert.equal(S.poolForecast(6, 1, 2, 3, null), null);
const identity = 'scout:QB', line = overrides => ({ ...S.emptyStatLine(), ...overrides });
const logs = S.buildGameLogIndex([[-4, 0, 8], [-2, 0, 4]].flatMap((scores, year) => scores.map((points, i) => ({
    identity, season: 2000 + year, week: i + 1, historicalWeek: i + 1, gameDate: `${2000 + year}-09-0${i + 1}`,
    team: 'HOM', opponent: 'AWY', scheduledGames: 14, stats: points < 0 ? line({ passInt: -points / 2 }) : line({ passYd: points * 25 }),
}))));
const card = { identity, name: 'Scout QB', position: 'QB', seasons: [{ season: 2000, games: 3, points: 4 }, { season: 2001, games: 3, points: 2 }] };
const cards = new Map([[identity, card]]);
const entry = { identity, name: card.name, position: 'QB', entryId: 'p1', editionId: `mystery:${identity}`, drawnSeason: 2000, slot: 'QB' };
const base = E.createTimeLeague({ name: 'Public scouting', seed: 'private-seed', seats: [{ name: 'Home', manager: 'human' }, { name: 'Away', manager: 'human' }],
    settings: { scoring: { passingYd: .04, passTd: 4, rushRecYd: .1, reception: .5, turnover: -2 }, gameDeckVersion: 1, hiddenYears: true, regularSeasonWeeks: 3, playoffTeams: 0, rosterSlots: { QB: 1, BN: 1 }, eraRules: { mode: 'any-era', decades: [] } } });
const state = { ...base, phase: 'season', seasonsRevealed: true, currentWeek: 2, weekStage: 'lineup',
    hiddenYearCandidates: { [identity]: [2000, 2001] }, hiddenYearDecades: { [identity]: '2000s' },
    teams: base.teams.map((team, i) => ({ ...team, roster: i ? [] : [entry] })),
    privateGameDecks: { [S.editionKey(entry)]: [1, 2, 3, ...Array(11).fill(null)] },
    finalizedWeeks: [{ week: 1, results: [], playerProduction: [{ ...entry, points: -4, stats: line({ passInt: 2 }) }] }],
};
const scout = (league = state, player = entry, index = logs, factors = null, throughWeek) => P.scouting(league, player, cards, index, factors, throughWeek);
const identified = scout();
assert.equal(identified.identifiedYear, 2000, 'Distinctive completed production identifies the public candidate');
assert.equal(identified.currentAvailable, true); assert(identified.currentStars >= 1 && identified.currentStars <= 5);
assert.equal(identified.average, -4); assert.equal(identified.games, 1);
const missingPoints = { ...state, finalizedWeeks: [{ week: 1, results: [], playerProduction: [{ ...entry, points: null, stats: line({ passInt: 2 }) }] }] };
assert.equal(scout(missingPoints).average, null); assert.equal(scout(missingPoints).points, null, 'Missing completed scores cannot pretend to be a zero');
assert.equal(identified.archivePoints, 4); assert.equal(identified.archiveGames, 3);
assert.equal(identified.remainingPoints, 8, 'A consumed negative game increases the unused pool; it is never clamped');
assert.equal(identified.remainingEstimated, false); assert.equal(identified.remainingBasis, 'unused archive');
assert.equal(identified.remainingGames, 2); assert.equal(identified.remainingWeeks, 2);
assert.equal(identified.playableRemaining, 4.33, 'A current game averages 4, then the unobserved slot averages the other 4 across 12 possible slots');
assert.equal(E.waiverPreview(state, card, logs, null).remainingPoints, 4.33);
assert.equal(identified.playableRemainingEstimated, true);
assert.deepEqual(identified.archive.map(row => row.observed), [true, false, false]);
assert.deepEqual(identified.archive.map(row => row.points), [-4, 0, 8], 'Archive includes scored zero and negative appearances');
assert.equal(identified.archive[0].opponent, 'AWY'); assert.equal(identified.archive[0].historicalWeek, 1);
assert(!JSON.stringify(identified).includes('private-seed'));
assert(!Object.hasOwn(identified, 'drawnSeason')); assert(!Object.hasOwn(identified, 'schedule'));

const replay = scout(state, entry, logs, null, 0);
assert.equal(replay.currentStars, null); assert.equal(replay.currentAvailable, null);
assert.equal(replay.identifiedYear, null); assert.equal(replay.archive.length, 0);
assert.equal(replay.remainingBasis, 'candidate archive estimate'); assert.equal(replay.remainingPoints, .64);
assert.equal(E.waiverPreview(state, card, logs, null, 2, 0).remainingPoints, replay.playableRemaining,
    'An unfinished replay does not use the next availability bit or a completed-but-unseen game');
assert.equal(replay.remainingEstimated, true, 'Ambiguous years stay explicitly estimated');
assert.equal(replay.games, 0); assert.equal(replay.average, null);
assert.equal(scout(state, entry, null).remainingPoints, null, 'An incomplete pool must not multiply a single negative result by weeks left');
assert.equal(scout(state, entry, null).average, -4, 'The actual completed average remains available while the archive loads');
const noEvidence = { ...state, currentWeek: 1, finalizedWeeks: [] };
assert.equal(scout(noEvidence, entry, null).remainingPoints, null, 'Reference-scored metadata is never passed off as a league-scored estimate');
assert.equal(scout({ ...state, settings: { ...state.settings, eraAdjusted: true } }).archive.length, 0, 'Adjusted archive values require factors');
const adjusted = scout({ ...state, settings: { ...state.settings, eraAdjusted: true } }, entry, logs, new Map([['2000:QB', 1.5], ['2001:QB', 1.5]]));
assert.equal(adjusted.remainingPoints, 12); assert.equal(adjusted.archivePoints, 6);

const wireEntry = { ...entry }; delete wireEntry.drawnSeason;
const released = { ...state, teams: state.teams.map(team => ({ ...team, roster: [] })) };
assert.deepEqual(scout(released, wireEntry), identified, 'Solo free-agent clues use the same fixed edition without exposing its private year');
const releasedPublic = Public.projectPublicState(released, 't1', [], cards, '2026-09-26T12:00:00Z', { logIndex: logs });
assert.equal(scout(releasedPublic, wireEntry).currentStars, identified.currentStars, 'Online wire reports preserve current clue parity');

const publicState = Public.projectPublicState(state, 't1', [], cards, '2026-09-26T12:00:00Z', { logIndex: logs });
const publicEntry = publicState.teams[0].roster[0];
for (const key of ['privateGameSeed', 'privateGameDecks', 'privateDraws', 'hiddenYearAssignments', 'seed']) Object.defineProperty(publicState, key, { get() { throw new Error('Private data read: ' + key); } });
Object.defineProperty(publicEntry, 'drawnSeason', { get() { throw new Error('Private year read'); } });
const online = scout(publicState, publicEntry);
assert.deepEqual(online, identified, 'Solo and online scouting use the same current public clue and public archive evidence');
assert.equal(P.signals(publicState, publicEntry, null).currentStars, identified.currentStars, 'Current public clues work before archive loading');
const report = publicState.playerReports[entry.editionId];
assert.equal(report.estimatedRemaining, identified.playableRemaining, 'The private projection publishes the same estimate');
assert.equal(E.waiverPreview(releasedPublic, card, logs).remainingPoints, identified.playableRemaining);
const unavailable = { ...publicState, playerReports: { [entry.editionId]: { ...report, currentAvailable: false, currentStars: null } } };
assert.equal(scout(unavailable, publicEntry).playableRemaining, .67, 'A current no-record slot consumes zero points before the remaining draw');
assert.equal(E.waiverPreview(unavailable, card, logs).remainingPoints, .67);
const lastDay = { ...unavailable, settings: { ...unavailable.settings, regularSeasonWeeks: 2 } };
assert.equal(scout(lastDay, publicEntry).playableRemaining, 0, 'No recorded game in the last week leaves zero points to play');
assert.equal(E.waiverPreview(lastDay, card, logs).remainingPoints, 0);
assert.deepEqual(Object.keys(report).sort(), ['average', 'completed', 'currentAvailable', 'currentStars', 'estimatedRemaining', 'maxRemainingStars', 'remaining', 'week']);
assert.equal(report.maxRemainingStars, null);
for (const key of ['sourceWeek', 'sourceGameId', 'drawnSeason', 'stars']) assert(!report.completed.some(row => Object.hasOwn(row, key)));
const stale = { ...publicState, playerReports: { [entry.editionId]: { ...report, week: 1 } } };
assert.equal(P.signals(stale, publicEntry, logs).currentStars, null, 'Expired online clues cannot become this week predictions');
const bad = Public.sanitizePlayerReports({ [entry.editionId]: { ...report, currentStars: 99, currentAvailable: true, sourceWeek: 3 } }, 2, true);
assert.equal(bad[entry.editionId].currentStars, null); assert(!Object.hasOwn(bad[entry.editionId], 'sourceWeek'));
const staleSafe = Public.sanitizePlayerReports({ [entry.editionId]: { ...report, week: 1 } }, 2, true);
assert.equal(staleSafe[entry.editionId].currentStars, null); assert.equal(staleSafe[entry.editionId].currentAvailable, null);

for (const gate of [{ seasonsRevealed: false }, { phase: 'draft' }, { weekStage: 'postgame' }, { phase: 'complete' }]) {
    const gated = { ...state, ...gate };
    const signal = scout(gated);
    assert.equal(signal.currentStars, null); assert.equal(signal.currentAvailable, null);
    if (gate.phase === 'draft' || gate.seasonsRevealed === false) { assert.equal(signal.identifiedYear, null); assert.equal(signal.remainingPoints, null); assert.equal(signal.archive.length, 0); }
    const projected = Public.projectPublicState(gated, 't1', [], cards, '2026-09-26T12:00:00Z', { logIndex: logs });
    assert(Object.values(projected.playerReports || {}).every(row => row.currentStars == null && row.currentAvailable == null));
}
const ended = scout({ ...state, phase: 'complete', currentWeek: 4, finalizedWeeks: state.finalizedWeeks });
assert.equal(ended.remainingPoints, 8, 'Unused archive remains inspectable after a short season');
assert.equal(ended.playableRemaining, 0, 'No playable points are promised after the Vault season');

// A shared stat line may prove that one copy was consumed, never its date.
const twinRows = [1, 2].map(week => ({ identity, season: 2000, week, stats: line({ passYd: 100 }) }));
const twinCards = new Map([[identity, { ...card, seasons: [{ season: 2000, games: 2, points: 8 }] }]]);
const twinState = { ...state, publicSnapshotVersion: 1, hiddenYearCandidates: { [identity]: [2000] }, playerReports: {},
    finalizedWeeks: [{ week: 1, playerProduction: [{ ...entry, stats: line({ passYd: 100 }), points: 4 }], results: [] }] };
const twins = P.scouting(twinState, entry, twinCards, S.buildGameLogIndex(twinRows));
assert.deepEqual(twins.archive.map(row => row.observed), [null, null]); assert.equal(twins.remainingPoints, 4);
// The calendar edition has a 100-point game after the final. Keep it in
// historical totals, never in a bid, drop, or rest-of-season estimate.
{
    const archive = [0, 4, 8, 100].map((value, i) => ({ identity, season: 2000, week: i + 1, stats: line({ passYd: value * 25 }) }));
    const index = S.buildGameLogIndex(archive);
    const player = { ...card, seasons: [{ season: 2000, games: 4, points: 112 }] };
    const roster = new Map([[identity, player]]);
    const old = { ...state, settings: { ...state.settings, hiddenYears: false, gameDeckVersion: 0 },
        finalizedWeeks: [{ week: 1, results: [], playerProduction: [{ ...entry, points: 0, stats: archive[0].stats }] }] };
    const legacy = P.scouting(old, entry, roster, index);
    assert.equal(legacy.remainingPoints, 112);
    assert.equal(legacy.playableRemaining, 12);
    assert.equal(E.waiverPreview(old, player, index).remainingPoints, 12);
    assert.equal(S.rosterOutlook(entry, 2, 3, index, old.settings.scoring, null, old).estimatedRemaining, 12);

    const open = { ...old, settings: { ...old.settings, gameDeckVersion: 1 } };
    const truncated = S.buildGameLogIndex(archive.slice(0, 3));
    assert.equal(E.waiverPreview(open, player, truncated).remainingPoints, null);
    assert.equal(P.scouting(open, entry, roster, truncated).playableRemaining, null);
    const missing = { ...open, finalizedWeeks: [{ week: 1, results: [], playerProduction: [{ ...entry, stats: archive[0].stats, points: null }] }] };
    assert.equal(P.totals(missing, entry, index, null, [1]).average, null);
    const changed = { ...open, finalizedWeeks: [{ week: 1, results: [], playerProduction: [{ ...entry, stats: line({ passInt: 20 }), points: -40 }] }] };
    assert.equal(P.scouting(changed, entry, roster, index).average, -40);
    assert.equal(P.scouting(changed, entry, roster, index).playableRemaining, null);
    assert.equal(E.waiverPreview(changed, player, index).remainingPoints, null);
}
console.log('PASS: current-only mystery scouting, public evidence identity, signed archive remainder, playable estimates, duplicate ambiguity, playback and reconnect gates.');
