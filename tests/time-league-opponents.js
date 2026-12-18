'use strict';
const assert = require('node:assert/strict');
global.window = globalThis;
global.App = {};
for (const unit of ['roster', 'helmet', 'rules', 'draft-room', 'era-rules', 'season', 'player-cards', 'engine', 'hidden-years', 'strategy', 'rivals', 'ai']) {
    require('../js/shared/time-league-' + unit + '.js');
}
const { TimeLeagueEngine: E, TimeLeagueAI: AI, TimeLeagueStrategy: Strategy, TimeLeagueRivals: Rivals } = App;
const stamp = '2026-09-02T00:00:00Z';
const league = (aiPersona, aiDifficulty, bench = 1) => ({
    ...E.createTimeLeague({ name: 'Public board', seed: 'same-board', createdAt: stamp,
        seats: [{ name: 'You', manager: 'human' }, { name: 'Rival', manager: 'ai', aiPersona }],
        settings: { gameDeckVersion: 1, hiddenYears: true, aiDifficulty, regularSeasonWeeks: 12, playoffTeams: 0,
            tradesEnabled: true, waiversEnabled: true, waiverMode: 'faab', faabBudget: 100,
            rosterSlots: { QB: 1, WR: 1, BN: bench }, maxQuarterbacks: 2,
            scoring: { passTd: 4, passingYd: .04, rushRecYd: .1, reception: .5, turnover: -2 },
            eraRules: { mode: 'any-era', decades: [] } } }),
    phase: 'season', weekStage: 'claims', seasonsRevealed: true,
});
function player(name, position, slot = position) {
    return { name, position, slot, identity: name, entryId: name, editionId: 'mystery:' + name, drawnSeason: 2020,
        hiddenDecade: '2020s', acquiredVia: 'draft', acquiredWeek: 1 };
}
function market(rows) {
    return new Map(rows.map(([name, position, a, b = a]) => [name, { identity: name, name, position, peak: Math.max(a, b) * 16,
        seasons: [a, b].map((value, i) => ({ season: 2020 + i, points: value * 16, games: 16 })) }]));
}
function rosters(state, left, right) {
    return { ...state, teams: [{ ...state.teams[0], roster: left }, { ...state.teams[1], roster: right }] };
}
const terms = (give, receive) => ({ fromTeamId: 't1', toTeamId: 't2', giveEntryIds: [give], receiveEntryIds: [receive] });
const trades = market([['Ace', 'QB', 24], ['Thin', 'WR', 4], ['Passer', 'QB', 15], ['Fill', 'QB', 4], ['Hands', 'WR', 24], ['Wide', 'WR', 19]]);
const balanced = state => rosters(state, [player('Ace', 'QB'), player('Thin', 'WR'), player('Passer', 'QB', 'BN')],
    [player('Fill', 'QB'), player('Hands', 'WR'), player('Wide', 'WR', 'BN')]);
const wire = [['Lead', 'QB', 20], ['Weak', 'WR', 4], ['Cover', 'WR', 2]];
const claim = (state, data) => AI.aiSubmitWaiverClaims(state, data, stamp).pendingClaims.find(row => row.teamId === 't2');
const responses = new Set(), choices = new Set();
let checked = 0;
for (const persona of E.AI_PERSONA_IDS) for (const level of ['rookie', 'veteran', 'allpro']) {
    const state = balanced(league(persona, level));
    assert.equal(Strategy.profileFor(state.teams[1]).tell, E.AI_PERSONAS[persona].tell);
    const freeze = JSON.stringify(state);
    const weak = terms('Thin', 'Hands');
    assert.equal(AI.previewTrade(state, weak, trades).percent, 0);
    assert.equal(AI.counterOffer(state, terms('Ace', 'Hands'), trades), null);
    const counter = AI.counterOffer(state, weak, trades);
    assert(counter && counter.gain >= 0 && counter.rivalGain >= 0);
    assert.deepEqual(counter.terms.receiveEntryIds, ['Hands']);
    assert.equal(E.tradeProblem(state, counter.terms), null);
    assert.equal(AI.previewTrade(state, counter.terms, trades).percent, 100);
    const impact = AI.tradeImpact(state, counter.terms, trades);
    assert.equal(impact.owner.gain, counter.gain);
    assert.equal(impact.rival.gain, counter.rivalGain);
    const sentAce = counter.terms.giveEntryIds[0] === 'Ace';
    assert.deepEqual(impact.owner.in, sentAce ? ['Passer','Hands'] : ['Hands']);
    assert.deepEqual(impact.owner.out, sentAce ? ['Ace','Thin'] : ['Thin']);
    assert.equal(AI.tradeImpact(state, counter.terms, trades, {throughWeek:0}), null);
    assert.equal(AI.tradeImpact({...state, seasonsRevealed:false}, counter.terms, trades), null);
    assert.deepEqual(AI.counterOffer(JSON.parse(freeze), weak, trades), counter);
    assert.equal(JSON.stringify(state), freeze);
    for (const [offer, expected] of [[counter.terms, 'accepted'], [weak, 'rejected']]) {
        const next = AI.aiRespondToTrades(E.proposeTrade(state, offer, stamp), trades, stamp);
        const result = next.trades.at(-1);
        assert.equal(result.status, expected);
        assert.equal(Rivals.messagesFor(next, 't1').find(row => row.kind === expected).text, result.note);
        if (expected === 'accepted') responses.add(result.note);
    }
    for (const bench of [0, 1]) {
        const need = rosters(league(persona, level, bench), state.teams[0].roster.slice(0, 2 + bench),
            [player('Lead', 'QB'), player('Weak', 'WR'), player('Cover', 'WR', 'BN')].slice(0, 2 + bench));
        const data = market([...wire, ['Star', 'WR', 16], ['Backup', 'QB', 19]]);
        const bid = claim(need, data);
        assert.equal(bid.addIdentity, 'Star');
        if (!bench) assert.equal(bid.dropEntryId, 'Weak');
        assert.deepEqual(bid, claim(need, data));
        if (bench) choices.add(claim(need, market([...wire, ['Steady', 'WR', 15], ['Flash', 'WR', 5, 24]])).addIdentity);
    }
    for (const pos of ['K','DEF']) {
        const test = league(persona, level);
        test.settings.rosterSlots = { ...test.settings.rosterSlots, [pos]:1 };
        const full = rosters(test, [], [player('Lead','QB'), player('Wide','WR'), player('Reserve','QB','BN'), player('Incumbent',pos)]);
        const pool = incumbent => market([['Lead','QB',24],['Wide','WR',20],['Reserve','QB',1],['Incumbent',pos,incumbent],['Stream',pos,14]]);
        assert.equal(claim(full, pool(17)),undefined, 'Do not pay for a second specialist with the reserve QB');
        assert.equal(claim(full, pool(2))?.dropEntryId,'Incumbent');
        const room = rosters(test, [], full.teams[1].roster.filter(row => row.slot !== 'BN'));
        const open = claim(room, pool(2));
        assert.equal(open?.addIdentity, 'Stream');
        assert(!open.dropEntryId);
        for (const slot of ['IR','TAXI']) {
            const reserve = { ...room, settings:{...room.settings,rosterSlots:{...room.settings.rosterSlots,[slot]:1}} };
            const saved = rosters(reserve, [], [...room.teams[1].roster, player('Reserve','QB',slot)]);
            const bid = claim(saved,pool(2));
            assert.equal(bid?.addIdentity,'Stream');
            assert(!bid.dropEntryId,'Reserve seats do not consume the open bench');
        }
    }
    checked++;
}
assert.equal(responses.size, 12);
assert.equal(choices.size, 2, 'Some managers pay for ceiling, others for consistency');
const sealed = balanced(league('broker', 'veteran'));
for (const team of sealed.teams) for (const entry of team.roster) {
    for (const key of ['drawnSeason', 'gameDeck', 'futureGames']) Object.defineProperty(entry, key, {
        enumerable: true, get() { throw Error('Sealed information accessed: ' + key); },
    });
}
assert(AI.counterOffer(sealed, terms('Thin', 'Hands'), trades));
assert.equal(AI.counterOffer({ ...sealed, weekStage: 'lineup' }, terms('Thin', 'Hands'), trades), null);
const history = { ...sealed, currentWeek: 4,
    draftPicks: [{ teamId: 't2', overall: 1, name: 'First' }],
    waiverResults: [{ week: 2, name: 'Flash', winnerTeamId: 't2', contenderTeamIds: ['t1', 't2'] }],
    trades: [{ status: 'accepted', fromTeamId: 't2', toTeamId: 't1', week: 1, respondedWeek: 3 }],
    finalizedWeeks: [{ week: 3, matchups: [{ home: 't2', away: 't1', homePoints: 96.32, awayPoints: 96.34, winner: 't1' }] }] };
const report = week => Strategy.scoutReport(history, 't2', 't1', week);
assert.deepEqual(report(1), { record: '', meeting: null, move: { week: 0, label: 'Pick 1', name: 'First' }, duel: null });
assert.equal(report(2).move.name, 'Flash');
assert.equal(report(2).duel.won, false);
assert.equal(report(2).meeting, null);
assert.equal(report(3).record, '1–0');
assert.equal(report(3).meeting.score, '96.34–96.32');
assert.equal(report(3).move.name, 'With you');
console.log('PASS', checked, 'manager/difficulty pairs, counters, roster fit, voices, sealed years, scouting chronology');
