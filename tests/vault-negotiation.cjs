'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
global.window = globalThis;
global.App = {};
for (const moduleName of ['roster','helmet','rules','draft-room','era-rules','types','season','player-cards','engine',
    'hidden-years','strategy','rivals','ai','actions']) require('../js/shared/time-league-' + moduleName + '.js');
const { TimeLeagueEngine:E, TimeLeagueAI:AI, TimeLeagueActions:Actions } = App;
const stamp = '2026-12-18T13:00:00Z';
const rows = [['Anchor','QB',24], ['Hole','WR',4], ['Spare','QB',18], ['Pass','QB',5], ['Wide','WR',24], ['Cover','WR',17]];
const cards = new Map(rows.map(([name,position,score]) => [name,{
    identity:name, name, position, peak:score*16,
    seasons:[2020,2021].map(season=>({ season, games:16, points:16*score })),
}]));
const copy = item => JSON.parse(JSON.stringify(item));
const setup = (aiPersona='broker',aiDifficulty='veteran') => {
    const state = E.createTimeLeague({ name:'Open market', seed:'public-claims', createdAt:stamp,
        seats:[{name:'Home',manager:'human'}, {name:'Rival',manager:'ai',aiPersona}],
        settings:{gameDeckVersion:1,hiddenYears:true,aiDifficulty,regularSeasonWeeks:12,playoffTeams:0,maxQuarterbacks:2,
            tradesEnabled:true,waiversEnabled:true,waiverMode:'faab',faabBudget:100,rosterSlots:{QB:1,WR:1,BN:1},
            scoring:{passTd:4,passingYd:.04,rushRecYd:.1,reception:.5,turnover:-2},eraRules:{mode:'any-era',decades:[]}} });
    state.teams.forEach((team,i)=>{
        team.roster=rows.slice(i*3,i*3+3).map(([name,position],index)=>({
            name,identity:name,entryId:name,position,slot:index===2?'BN':position,acquiredVia:'draft',acquiredWeek:1,
            editionId:'mystery:'+name,drawnSeason:2020,hiddenDecade:'2020s',
        }));
    });
    return {...state,phase:'season',weekStage:'claims',seasonsRevealed:true};
};
const swap = (game, opts={}, pool=cards, partnerId) => AI.reviewSwap(game,'t1',pool,opts,partnerId);
const terms = (giveEntryIds,receiveEntryIds) => ({fromTeamId:'t1',toTeamId:'t2',giveEntryIds,receiveEntryIds});
const reverse = offer => ({fromTeamId:offer.toTeamId,toTeamId:offer.fromTeamId,
    giveEntryIds:offer.receiveEntryIds.slice().reverse(),receiveEntryIds:offer.giveEntryIds.slice().reverse()});
const action = (game,move) => Actions.applyOnlineAction(game,{...move,teamId:'t1'},
    {seat_team_id:'t1',role:'commissioner'},{cards,logIndex:new Map(),eraFactors:new Map()},stamp);

test('Every persona and difficulty independently accepts reviewed terms after claims settle',()=>{
    for (const manager of E.AI_PERSONA_IDS) for (const level of ['rookie','veteran','allpro']) {
        const state=setup(manager,level), before=copy(state), row=swap(state);
        assert.ok(row,manager+' '+level);
        assert.deepEqual(row,swap(copy(state)));
        assert.deepEqual(row,swap(state,{},cards,'t2'));
        assert.equal(swap(state,{},cards,'missing'),null);
        const proposal=row.terms;
        assert.equal(E.tradeProblem(state,proposal),null);
        assert.equal(AI.previewTrade(state,proposal,cards).percent,100);
        const impact=AI.tradeImpact(state,proposal,cards);
        assert.ok(row.gain>0 && row.rivalGain>0);
        assert.equal(row.gain,impact.owner.gain);
        assert.equal(row.rivalGain,impact.rival.gain);
        assert.deepEqual(impact.evidence,['Candidate archive']);
        const incoming=AI.tradeImpact(state,reverse(proposal),cards);
        assert.deepEqual(incoming.owner,impact.rival);
        assert.deepEqual(incoming.rival,impact.owner);
        assert.deepEqual(copy(state),before);
        const pending=action(state,{type:'trade',...proposal});
        assert.equal(pending.trades.length,1);
        assert.equal(swap(pending),null);
        const restored=E.normalizeTimeLeague(copy(pending));
        assert.equal(swap(restored),null);
        const settled=action(restored,{type:'process-claims'});
        assert.equal(settled.trades[0].status,'accepted');
        assert.ok(settled.teams[0].roster.some(e=>e.entryId===proposal.receiveEntryIds[0] && e.acquiredVia==='trade'));
        assert.ok(settled.teams[1].roster.some(e=>e.entryId===proposal.giveEntryIds[0] && e.acquiredVia==='trade'));
        assert.equal(swap(settled),null);
    }
});

test('Pending terms are unique across order, direction, offer text, deferred weeks and reloads',()=>{
    const state=setup(), offer=terms(['Anchor','Hole'],['Pass','Wide']);
    const pending=action(state,{type:'trade',...offer,note:'Original terms'});
    const held=E.deferTrade(pending,pending.trades[0].tradeId);
    for (const current of [pending,held,E.normalizeTimeLeague(copy(held))]) {
        const frozen=copy(current);
        for (const proposal of [offer,reverse(offer),{...offer,receiveEntryIds:['Wide','Pass']},
            {...offer,giveEntryIds:['Hole','Anchor'],note:'Changed note'}]) {
            assert.equal(E.pendingTrade(current,proposal).tradeId,pending.trades[0].tradeId);
            assert.equal(E.proposeTrade(current,proposal,stamp),current);
        }
        assert.deepEqual(copy(current),frozen);
        assert.equal(current.trades[0].note,'Original terms');
        assert.equal(swap(current),null);
        assert.equal(E.proposeTrade(current,terms(['Anchor','Hole'],['Pass','Cover']),stamp).trades.length,2);
        assert.throws(()=>action(current,{type:'trade',...offer}),/no longer legal/);
    }
    const rejected=E.respondToTrade(pending,pending.trades[0].tradeId,false,null,stamp);
    assert.equal(E.proposeTrade(rejected,offer,stamp).trades.length,2);
    const accepted=E.respondToTrade(pending,pending.trades[0].tradeId,true,null,stamp);
    assert.equal(accepted.trades[0].status,'accepted','Checking uniqueness does not block the live recipient');
});

test('No private draws, game decks or rival bid details contribute to a suggestion',()=>{
    const state=setup(), quote=swap(state);
    const secret=()=>{ throw Error('A private field was used to evaluate a public swap'); };
    state.pendingClaims=[{teamId:'t2',get dropEntryId(){ return secret(); },get bidAmount(){ return secret(); },
        get addIdentity(){ return secret(); },get week(){ return secret(); }}];
    for (const team of state.teams) for (const entry of team.roster) {
        entry.drawnSeason=2021;
        assert.deepEqual(swap(state),quote);
        for (const field of ['drawnSeason','gameDeck','futureGames']) Object.defineProperty(entry,field,{enumerable:true,get:secret});
    }
    assert.deepEqual(swap(state),quote);
    assert.equal(AI.previewTrade(state,quote.terms,cards).percent,100);
    state.pendingClaims.push({teamId:'t1',dropEntryId:quote.terms.giveEntryIds[0],get bidAmount(){return secret();}});
    const alternative=swap(state);
    assert.ok(!alternative||alternative.terms.giveEntryIds[0]!==quote.terms.giveEntryIds[0]);
});

test('Only legal, priced, unrestricted solo boards during live planning can suggest an exchange',()=>{
    const state=setup();
    const blocked=game=>assert.equal(swap(game),null);
    for (const edit of [{phase:'draft'},{phase:'complete'},{weekStage:'lineup'},{weekStage:'ready'},{weekStage:'postgame'},
        {publicSnapshotVersion:1},{inPlayback:true},{seasonsRevealed:false},{planningRecoveryWeek:state.currentWeek}]) blocked({...state,...edit});
    for (const edit of [{gameDeckVersion:0},{tradesEnabled:false}]) blocked({...state,settings:{...state.settings,...edit}});
    assert.equal(swap(state,{throughWeek:0}),null);
    assert.equal(AI.reviewSwap(state,'t2',cards),null);
    const hotseat=copy(state);hotseat.teams[1].manager='human';blocked(hotseat);
    const sparse=new Map(cards);sparse.delete('Pass');
    assert.equal(swap(state,{},sparse),null);
    const equal=new Map([...cards].map(([name,card])=>[name,{...card,seasons:card.seasons.map(s=>({...s,points:80}))}]));
    assert.equal(swap(state,{},equal),null);
    const noDrop={...state,pendingClaims:state.teams[0].roster.map(e=>({teamId:'t1',week:1,dropEntryId:e.entryId}))};
    blocked(noDrop);
    for (const slot of ['IR','TAXI']) {
        const protectedGame=copy(state);
        protectedGame.settings.rosterSlots[slot]=1;
        protectedGame.teams[0].roster[2].slot=slot;
        blocked(protectedGame);
    }
    const eliminated=copy(state);
    eliminated.currentWeek=12;
    eliminated.finalizedWeeks=Array.from({length:11},(_,i)=>({week:i+1,matchups:[
        {home:'t1',away:'t2',homePoints:60,awayPoints:100,winner:'t2'}],results:[]}));
    assert.equal(App.TimeLeagueStrategy.forTeam(eliminated,'t1').status,'eliminated');
    blocked(eliminated);
});

test('This week’s rejected terms stay out of unsolicited suggestions, even in reverse',()=>{
    const game=setup(), original=swap(game);
    for (const terms of [original.terms,reverse(original.terms)]) {
        const pending=E.proposeTrade(game,terms,stamp);
        const rejected=E.respondToTrade(pending,pending.trades[0].tradeId,false,null,stamp);
        assert.ok(!E.sameTradeTerms(swap(rejected)?.terms,original.terms));
        assert.deepEqual(swap({...rejected,currentWeek:2})?.terms,original.terms);
    }
});
