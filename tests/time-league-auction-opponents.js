'use strict';
// Drive public turns through the real auction. No hidden price helper or private player data.
const assert = require('node:assert/strict');
global.window = globalThis;
window.App = {};
for (const name of ['roster', 'helmet', 'rules', 'draft-room', 'era-rules', 'season', 'hidden-years', 'engine', 'ai']) {
    require(`../js/shared/time-league-${name}.js`);
}
const { TimeLeagueEngine: E, TimeLeagueAI: AI } = App;
const stamp = ms => new Date(Date.UTC(2026, 8, 7) + ms).toISOString();
const cards = new Map();
for (const position of ['QB', 'RB', 'WR']) for (let i = 0; i < 10; i++) {
    const identity = position + i;
    const peak = 180 + i * 8 + (position === 'QB' && i === 9 ? 120 : 0);
    const seasons = [2010, 2011, 2012].map((season, k) => ({ season, points: peak - (2 - k) * 18, games: 16, scheduledGames: 16 }));
    cards.set(identity, { identity, name: identity, position, peak, seasons });
}
function start(persona, patch = {}) {
    const settings = {
        gameDeckVersion: 1, hiddenYears: true, draftFormat: 'auction', draftPickSeconds: 15, draftAuctionBudget: 200,
        rosterSlots: { QB: 1, RB: 1, WR: 1, BN: 2 }, maxQuarterbacks: 2, regularSeasonWeeks: 12, playoffTeams: 0,
        scoring: { passTd: 4, reception: .5, rushRecYd: .1, passingYd: .04, turnover: -2 },
        eraRules: { mode: 'any-era', decades: [] }, ...patch,
    };
    const state = E.createTimeLeague({ name: 'Auction lab', seed: 'auction-opponents', createdAt: stamp(0), settings,
        seats: [{ name: 'North', manager: 'human' }, { name: 'West', manager: 'ai', aiPersona: persona }, { name: 'East', manager: 'human' }] });
    assert.equal(state.teams[1].aiPersona, persona);
    return E.startDraft(state, stamp(0));
}
function firstAward(persona, identity, amount = 20, settings) {
    let state = start(persona, settings);
    state = E.nominateAuctionPlayer(state, 't1', cards.get(identity), 1, stamp(0));
    state = E.bidAuctionPlayer(state, 't2', amount, stamp(0), cards);
    state = E.closeAuction(state, cards, stamp(15000));
    assert.equal(state.teams[1].roster[0].identity, identity);
    assert.equal(E.currentDraftSeat(state).teamId, 't2');
    return state;
}
const queue = (s, ...ids) => ({ ...s, teams: s.teams.map(t => t.teamId === 't2' ? { ...t, queue: ids } : t) });
const step = state => AI.aiAuctionStep(state, cards, stamp(15100));
const lot = state => state.draftAuction.nomination;
const restore = state => E.normalizeTimeLeague(JSON.parse(JSON.stringify(state)));
function compete(state, identity) {
    // Same money, pick number, identity and opposing bids. Only the initial roster differs.
    let current = step(queue(state, identity));
    assert.equal(lot(current).identity, identity);
    assert.equal(lot(current).highBid, 1);
    const bids = [1], maximum = E.auctionMaxBid(state, 't2');
    while (bids.at(-1) < maximum) {
        const counter = E.bidAuctionPlayer(current, 't1', bids.at(-1) + 1, stamp(15100), cards);
        assert.notEqual(counter, current);
        const next = step(counter);
        assert.deepEqual(lot(step(restore(counter))), lot(next), 'Same choice after a save round trip');
        if (counter === next) break;
        assert.equal(lot(next).highTeamId, 't2');
        assert(lot(next).highBid > lot(counter).highBid && lot(next).highBid <= maximum);
        assert.equal(next.draftPicks.length, 1, 'Raising never awards the lot');
        current = next;
        bids.push(lot(next).highBid);
    }
    return bids;
}
const styles = Object.keys(E.AI_PERSONAS);
const tells = new Set(), decisions = new Set();
for (const persona of styles) {
    const needs = firstAward(persona, 'RB0');
    const reserve = firstAward(persona, 'QB0');
    const tell = AI.auctionTell(needs, needs.teams[1]);
    assert(tell && !/\$\d/.test(tell));
    assert.equal(AI.auctionTell(needs, needs.teams[0]), null);
    tells.add(tell);
    const starter = compete(needs, 'QB7'), backup = compete(reserve, 'QB7');
    assert(starter.at(-1) > backup.at(-1), persona + ' values a starting spot more than a spare at this price');
    const star = compete(needs, 'QB9');
    assert(star.at(-1) > starter.at(-1), persona + ' values a rare advantage');
    decisions.add(JSON.stringify(star));
}
assert.equal(tells.size, styles.length);
assert(decisions.size >= styles.length * .75, 'Rivals have visibly different bidding paths');
const broker = firstAward('broker', 'QB0');
assert.equal(lot(step(broker)).identity, 'QB9', 'Broker can put up a spare needed by two opponents');
assert.equal(E.auctionLandingSlot(broker, broker.teams[1], 'QB'), 'BN');
assert.equal(lot(step(queue(broker, 'missing', 'QB0', 'WR5'))).identity, 'WR5', 'First legal queue choice takes precedence');
assert.notEqual(lot(step(firstAward('broker', 'QB0', 20, { maxQuarterbacks: 1 }))).position, 'QB');
const sealed = E.nominateAuctionPlayer(start('archivist'), 't1', cards.get('QB9'), 1, stamp(500));
const expected = AI.aiAuctionStep(sealed, cards, stamp(1000));
assert.notEqual(expected, sealed);
for (const key of ['privateDraws', 'hiddenYears', 'gameDecks', 'editionAssignments']) {
    Object.defineProperty(sealed, key, { get() { throw Error('Accessed concealed field ' + key); } });
}
assert.deepEqual(lot(AI.aiAuctionStep(sealed, new Map(cards), stamp(1000))), lot(expected));
const legacy = firstAward('steward', 'WR0', 20, { gameDeckVersion: 0, hiddenYears: false });
const oldBids = compete(legacy, 'QB9');
assert(oldBids.length > 1 && oldBids.every((amount, i) => amount === 1 + i * 2), 'Legacy managers still raise by one');
const lastDollar = firstAward('showman', 'RB0', 196);
assert.deepEqual(compete(lastDollar, 'QB9'), [1], 'No borrowing from future roster spots');
console.log(`PASS: ${tells.size} auction styles, ${decisions.size} premium bidding paths, starter vs. backup, queue, broker, caps, privacy, reload and legacy bidding`);
