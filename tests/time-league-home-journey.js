#!/usr/bin/env node
'use strict';
/* global require, global, WrTimeLeagueHomePanel */
const assert = require('node:assert/strict');
global.window = globalThis;
global.App = {};
for (const module of ['roster', 'ui', 'rules', 'draft-room', 'era-rules', 'season', 'helmet', 'engine', 'hidden-years', 'gamecast', 'strategy']) require('../js/shared/time-league-' + module + '.js');
global.React = {
    createElement: (type, props, ...children) => typeof type === 'function' ? type({ ...props, children }) : ({ type, props, children }),
    useMemo: fn => fn(),
};
global.TimeLeagueHelmetIcon = () => null;
global.WrTimeLeagueStandingsPanel = () => null;
global.WrTimeLeagueCeremony = () => ({ type: 'section', props: { 'aria-label': 'Championship ceremony' }, children: ['Saved champion'] });
require('../js/components/time-league-postseason-desk.js');
require('../js/components/time-league-home-panel.js');
const Engine = App.TimeLeagueEngine;
const walk = node => !node || typeof node !== 'object' ? [] : Array.isArray(node) ? node.flatMap(walk) : [node, ...walk(node.children)];
const content = node => !node ? '' : typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(content).join(' ') : content(node.children);
const section = (tree, className) => walk(tree).find(node => node.props?.className === className);
let target;
const render = league => WrTimeLeagueHomePanel({ league, onNavigate: tab => { target = tab; } });
const click = (tree, label) => {
    const button = walk(tree).find(node => node.type === 'button' && content(node).includes(label));
    assert(button, `Missing action: ${label}`);
    button.props.onClick();
    return target;
};
const base = Engine.createTimeLeague({
    name: 'Home journey', seed: 'home-journey', createdAt: '2026-01-01T00:00:00Z',
    settings: { hiddenYears: true, rosterSlots: { QB: 1 }, regularSeasonWeeks: 12, playoffTeams: 4, waiversEnabled: true, tradesEnabled: true },
    seats: Array.from({ length: 4 }, (_, index) => ({ name: index ? `Rival ${index}` : 'My team', manager: index ? 'ai' : 'human' })),
});
const mine = base.teams[0].teamId;
const opponent = base.schedule[0].pairs.find(pair => pair.includes(mine)).find(id => id !== mine);
const season = { ...base, phase: 'season', seasonsRevealed: true, weekStage: 'claims', teams: base.teams.map(team => ({ ...team, roster: [{ entryId: `entry-${team.teamId}`, identity: 'qb:legend', name: 'Legend', position: 'QB', slot: 'QB', drawnSeason: 1984, hiddenDecade: '1980s' }] })) };
const before = JSON.stringify(season);
let tree = render(season);
assert.equal(click(tree, 'Starting lineups'), 'gameday');
assert(!content(tree).includes('No pending claims'));
assert(!section(tree, 'tl-home-offer'));
assert(!section(tree, 'tl-home-hero-actions'), 'Only the shared week dock owns stage advancement');
tree = render({ ...season, settings: { ...season.settings, waiversEnabled: false, tradesEnabled: false } });
assert.equal(click(tree, 'Starting lineups'), 'gameday');
assert(!section(tree, 'tl-home-action-grid'));

const offers = [
    { tradeId: 'current', status: 'pending', fromTeamId: opponent, toTeamId: mine, giveEntryIds: ['entry-' + opponent], receiveEntryIds: ['entry-' + mine] },
    { tradeId: 'future', status: 'pending', fromTeamId: opponent, toTeamId: mine, deferredUntilWeek: 2 },
    { tradeId: 'outgoing', status: 'pending', fromTeamId: mine, toTeamId: opponent },
];
let tradeId, mailId, matchRequest;
tree = WrTimeLeagueHomePanel({
    league: { ...season, settings: { ...season.settings, waiverMode: 'faab' }, trades: offers,
        pendingClaims: [{ teamId: mine, bidAmount: 9 }, { teamId: opponent, bidAmount: 51 }] },
    onNavigate: tab => { target = tab; }, onOpenTrade: id => { tradeId = id; }, onOpenMail: id => { mailId = id; },
    onInspectScore: (week, teamId) => { matchRequest = { week, teamId }; },
});
assert(content(tree).includes('1 pending claim · $9 reserved') && !content(tree).includes('$51'));
const pending = section(tree, 'tl-home-offer');
assert(pending && content(pending).includes('Get Legend') && content(pending).includes('Send Legend'));
assert(content(tree).indexOf('Get Legend') < content(tree).indexOf('pending claim'), 'An actionable offer leads bids');
assert(!content(tree).includes('2 offers'), 'Outgoing and deferred trades are not counted as actionable');
click(pending, 'Trade offer'); assert.equal(tradeId, 'current', 'The exact incoming offer opens');
assert.equal(click(tree, 'pending claim'), 'waivers');
click(tree, 'Starting lineups'); assert.deepEqual(matchRequest, { week: 1, teamId: mine });
const rival = section(tree, 'tl-rival-read');
assert(content(rival).includes(App.TimeLeagueStrategy.profileFor(season.teams.find(team => team.teamId === opponent)).tell));
click(rival, 'Message'); assert.equal(mailId, opponent, 'The opponent tendency opens that manager');
tree = render({ ...season, weekStage: 'lineup', trades: offers });
assert.equal(click(section(tree, 'tl-home-offer'), 'Trade offer'), 'trades', 'The trades view remains the fallback without a direct route');
tree = render({ ...season, weekStage: 'lineup', trades: offers.filter(offer => offer.tradeId !== 'current') });
assert(!section(tree, 'tl-home-offer'), 'Deferred trades do not invent open decisions');
tree = render({ ...season, weekStage: 'ready' });
assert.equal(click(tree, 'Starting lineups'), 'gameday');
assert(!section(tree, 'tl-home-action-grid'));
const empty = { ...season, weekStage: 'lineup', teams: season.teams.map(team => team.teamId === mine ? { ...team, roster: [] } : team) };
tree = render(empty);
assert.equal(click(tree, 'Review roster needs'), 'roster');
assert(content(tree).includes('cannot fill every required slot'));
tree = render({ ...empty, weekStage: 'ready' });
assert.equal(click(tree, 'Review roster needs'), 'roster');
assert(!content(tree).includes('reopen lineups'), 'Assignment changes cannot repair an impossible roster');
tree = render({ ...empty, settings: { ...empty.settings, waiversEnabled: false, tradesEnabled: false } });
assert(content(tree).includes('both disabled'));
const movable = { ...empty, teams: season.teams.map(team => team.teamId === mine ? { ...team, roster: team.roster.map(entry => ({ ...entry, slot: 'BN' })) } : team) };
tree = render(movable);
assert.equal(click(tree, 'Fix lineup (1)'), 'roster');
assert(content(tree).includes('QB slot is empty'));
tree = render({ ...movable, weekStage: 'ready' });
assert(content(tree).includes('commissioner must reopen lineups'));

function finalState(homePoints, awayPoints, winner, week = 1) {
    const points = new Map([[mine, homePoints], [opponent, awayPoints]]);
    return { ...season, currentWeek: week + 1, weekStage: 'postgame', finalizedWeeks: [{
        week, headlines: [], matchups: [{ home: mine, away: opponent, homePoints, awayPoints, winner }],
        results: season.teams.map(team => ({ teamId: team.teamId, total: points.get(team.teamId) || 0, starters: team.teamId === mine ? [
            { entryId: 'star', identity: 'qb:legend', name: 'My top starter', position: 'QB', drawnSeason: 1984, points: Math.round((homePoints - 20) * 100) / 100 },
            { entryId: 'other', identity: 'rb:other', name: 'Other starter', position: 'RB', drawnSeason: 2006, points: 20 },
        ] : [] })),
    }] };
}
const closeWin = finalState(100.04, 100.02, mine);
const finalBefore = JSON.stringify(closeWin);
tree = render(closeWin);
assert(content(tree).includes('Won by 0.02 points'));
assert(content(tree).includes('100.04') && content(tree).includes('100.02'), 'Close finals retain the precision used to decide the result');
assert(content(tree).includes('My top starter') && content(tree).includes('80.04 points'));
assert(!content(tree).includes('A win in the books'), 'The recap is the actual result and contributing starter');
assert(!content(tree).includes('Go-ahead play'), 'A saved score without matching plays cannot fabricate a deciding scorer');
assert(!content(tree).includes('1984'), 'The recap does not expose a concealed season');
assert.equal(click(tree, 'Scoring & box scores'), 'gameday');
let inspectedWeek;
target = null;
tree = WrTimeLeagueHomePanel({ league: closeWin, onNavigate: tab => { target = tab; }, onInspectScore: week => { inspectedWeek = week; } });
click(tree, 'Scoring & box scores');
assert.equal(inspectedWeek, 1, 'The recap requests its exact saved week, including when the current week has advanced');
assert.equal(target, null, 'The parent handles opening and focusing the requested scoring archive');
assert.equal(JSON.stringify(closeWin), finalBefore, 'Reading results and navigating never changes the saved final');
const passingWin = finalState(10, 0, mine);
const winningStarter = { entryId: 'star', editionId: 'star', name: 'First drive', identity: 'qb:legend', hiddenDecade: '1980s',
    position: 'QB', slot: 'QB', stats: { ...App.TimeLeagueSeason.emptyStatLine(), passYd: 250 }, points: 10, factor: 1 };
Object.defineProperty(winningStarter, 'drawnSeason', { enumerable: true, get() { throw new Error('The recap read a private edition'); } });
passingWin.finalizedWeeks[0].results.find(row => row.teamId === mine).starters = [winningStarter];
const cast = App.TimeLeagueGamecast;
const firstPlay = cast.buildGamecast({ week: 1, results: passingWin.finalizedWeeks[0].results, seed: passingWin.seed,
    scoring: passingWin.settings.scoring, simulatedAvailability: passingWin.settings.gameDeckVersion === 1 }).events.find(row => row.points > 0);
tree = render(passingWin);
const highlight = walk(tree).find(row => row.props?.className === 'tl-highlight-row' && content(row).includes('Go-ahead play'));
assert(content(highlight).includes('Go-ahead play · Simulated ' + cast.clockLabel(firstPlay.t)));
assert(content(highlight).includes(firstPlay.playerName) && content(highlight).includes(firstPlay.points.toFixed(2))
    && content(highlight).includes(cast.describeStats(firstPlay.stats)), 'The deciding score is the same event shown in Game Day');

tree = render(finalState(100.02, 100.04, opponent));
assert(content(tree).includes('Lost by 0.02 points'));
tree = render(finalState(100.02, 100.02, null));
assert(content(tree).includes('Tied game') && !content(tree).includes('tiebreaker'));
tree = render(finalState(100.02, 100.02, mine, 13));
assert(content(tree).includes('The higher seed wins the playoff tiebreaker.'));
assert(content(tree).includes('Won on the tiebreaker'));

const eliminated = finalState(90, 100, opponent, 13);
const otherTeams = eliminated.teams.filter(team => team.teamId !== mine && team.teamId !== opponent);
eliminated.finalizedWeeks[0].matchups.push({ home: otherTeams[0].teamId, away: otherTeams[1].teamId, homePoints: 20, awayPoints: 10, winner: otherTeams[0].teamId });
tree = WrTimeLeagueHomePanel({ league: { ...eliminated, weekStage: 'claims' },
    onInspectScore: (week, teamId) => { matchRequest = { week, teamId }; } });
const championship = section(tree, 'tl-round-game');
const titlePair = Engine.playoffPairs(eliminated, 14)[0];
assert(championship && titlePair.every(teamId => content(championship).includes(eliminated.teams.find(team => team.teamId === teamId).name)));
assert(!content(championship).includes('My team') && !content(championship).includes('0.00'), 'The observer sees real finalists without fake points');
championship.props.onClick(); assert.deepEqual(matchRequest, { week: 14, teamId: titlePair[0] });
assert(!section(tree, 'tl-home-offer'));
assert(!section(tree, 'tl-home-action-grid'), 'Eliminated teams are not prompted to make irrelevant claims for the playoff round');

const completed = { ...closeWin, phase: 'complete', championTeamId: opponent };
tree = render(completed);
assert(content(tree).includes('Saved champion'));
assert(content(tree).includes('Regular season') && content(tree).includes('100.04 PF'));
assert.equal(click(tree, 'My career'), 'career');
assert.equal(click(tree, 'Review my team'), 'roster');
assert(!content(tree).includes('Switch league'), 'Obvious navigation instructions stay out of the results');
let ceremonyProps;
const ceremony = global.WrTimeLeagueCeremony;
global.WrTimeLeagueCeremony = props => { ceremonyProps = props; return ceremony(props); };
const championshipResult = { ...finalState(34, 20, mine, 14), phase: 'complete', championTeamId: mine };
tree = WrTimeLeagueHomePanel({ league: championshipResult, seatTeamId: opponent, onInspectScore: (week, teamId) => { matchRequest = { week, teamId }; } });
assert.equal(ceremonyProps.seatTeamId, opponent, 'Ceremony uses the selected manager');
ceremonyProps.onInspectScore(14, opponent);
assert.deepEqual(matchRequest, { week: 14, teamId: opponent });
assert(!section(tree, 'tl-home-result-explainer') && !section(tree, 'tl-home-matchup') && !section(tree, 'tl-league-highs'));
assert(!/Replays & box scores|Trophy case|Scoring & box scores/.test(content(tree)), 'The title, replay and trophy links appear once in Ceremony');
global.WrTimeLeagueCeremony = undefined;
tree = render(championshipResult);
assert(section(tree, 'tl-home-matchup') && section(tree, 'tl-home-result-explainer'), 'A missing ceremony module keeps the saved score and regular routes intact');
global.WrTimeLeagueCeremony = ceremony;

const narrowFinal = finalState(100.04, 100, mine);
const narrowBefore = JSON.stringify(narrowFinal);
tree = render(narrowFinal);
let resultRows = section(tree, 'tl-home-matchup');
assert(content(resultRows).includes('100.04') && content(resultRows).includes('100.00'), 'Postgame league finals cannot round a narrow win into an apparent tie');
assert(!section(tree, 'tl-update-match'), 'The featured final is not listed twice');
tree = render({ ...narrowFinal, weekStage: 'claims' });
assert(content(tree).includes('0.04-point margin')); assert(!content(tree).includes('0.0-point margin'));
resultRows = walk(tree).find(node => node.props?.['aria-label'] === 'Week 1 results');
assert(content(resultRows).includes('100.04') && content(resultRows).includes('100.00'), 'Returning Home keeps the prior saved final precise');
const winnerRow = walk(resultRows).find(node => node.props?.className === 'winner');
assert(content(winnerRow).includes('My team') && content(winnerRow).includes('100.04'));
assert.equal(JSON.stringify(narrowFinal), narrowBefore);
tree = render({ ...finalState(100.04, 100.04, null), weekStage: 'claims' });
assert(content(tree).includes('Tie game')); assert(!content(tree).includes('0.00-point margin'), 'An actual tied score stays a tie rather than a misleading zero margin');
assert.equal(JSON.stringify(season), before, 'Home reads preserve the league');
console.log('PASS Home journey: legal stage actions, current offers, exact saved results and closest margins, tied finals, hidden years, playoff observers, completed-season routes and no mutation');
