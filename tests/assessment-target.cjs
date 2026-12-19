'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function sample(scores=[92.4,96.9,101.7,106.2,123,127.5,132,136.8]) {
    const league={league_id:'audit',season:'2026',total_rosters:scores.length,status:'in_season',
        roster_positions:['QB','BN'],settings:{type:2,waiver_budget:100,draft_rounds:3},scoring_settings:{pass_td:4}};
    const S={currentLeagueId:'audit',league,leagues:[league],players:{},playerStats:{},
        leagueUsers:[],tradedPicks:[],rosters:[]};
    const prices={};
    scores.forEach((points,i)=>{
        const id='p'+i;
        S.players[id]={position:'QB',team:'NE',active:true};
        S.playerStats[id]={seasonAvg:points,seasonTotal:points};
        S.leagueUsers.push({user_id:'u'+i,display_name:'GM '+i});
        S.rosters.push({roster_id:i+1,owner_id:'u'+i,players:[id],starters:[id],
            settings:{wins:4,losses:4,ties:1,waiver_budget_used:i}});
        prices[id]=100+i;
    });
    league.rosters=S.rosters;
    const App={LI:{leagueId:'audit',playerScores:prices},
        PlayerValue:{valueMap:opts=>{assert.equal(opts.league,league);return prices;}}};
    const ctx={App,S,console};
    ctx.window=ctx;
    for (const path of ['js/shared/startsit-engine.js','js/shared/faab-policy.js','reconai-shared/team-assess.js']) {
        vm.runInNewContext(fs.readFileSync(path,'utf8'),ctx,{filename:path});
    }
    const all=()=>App.assessAllTeams(S.rosters,S.players,S.playerStats,league,S.leagueUsers,S.tradedPicks);
    return {App,S,league,prices,all};
}

test('All teams and the cached single team use one rounded target from complete lineups',()=>{
    const {all,App,S}=sample();
    const rows=all();
    assert.equal(rows.length,8);
    assert.ok(rows.every(row=>row.weeklyTarget===120.3 && row.healthBasis==='scoring-and-depth'));
    assert.equal(rows[3].weeklyPts,106.2);
    assert.equal(rows[0].recordLabel,'4–4–1');
    const cached=App.assessAllTeamsFromGlobal();
    assert.deepEqual(cached,rows);
    assert.equal(App.assessTeamFromGlobal('4'),cached[3]);
    assert.equal(App.assessmentTarget([10,20,30,null,NaN,Infinity]),21);
    assert.equal(App.assessmentTarget([10,0,null]),5.3);
    assert.equal(App.assessmentTarget([0,-9,0,null]),null);
    assert.equal(App.assessmentTarget([]),null);
    S.rosters[3].reserve=['p3'];
    const next=App.assessAllTeamsFromGlobal();
    assert.equal(next[3].weeklyPts,null);
    assert.equal(next[3].healthBasis,'depth-only');
    assert.equal(next[4].weeklyTarget,129.2);
    S.rosters[3].reserve=[];
    S.rosters[3].taxi=['p3'];
    assert.equal(App.assessTeamFromGlobal(4).weeklyPts,null);
    S.rosters[3].taxi=[];
    S.playerStats.p3.seasonAvg=0;
    const zero=App.assessTeamFromGlobal('4');
    assert.equal(zero.weeklyPts,0);
    assert.equal(zero.weeklyTarget,118);
    assert.equal(zero.healthBasis,'scoring-and-depth');
});

test('Team reads refresh after in-place scoring, identity, status, picks or budget changes',()=>{
    const {App,S,league}=sample([12,10]);
    const read=()=>App.assessTeamFromGlobal(1);
    assert.equal(read().weeklyTarget,11.6);
    assert.equal(read().teamName,'GM 0');
    S.leagueUsers[0].metadata={team_name:'Changed'};
    assert.equal(read().teamName,'Changed');
    S.rosters[0].owner_id='other';
    assert.equal(read().teamName,'Team 1');
    S.rosters[0].settings.waiver_budget_used=89;
    assert.equal(read().faabRemaining,11);
    S.rosters[0].settings.wins=null;
    assert.equal(read().recordLabel,'—');
    S.tradedPicks.push({roster_id:2,owner_id:1,season:'2027',round:1});
    const acquired=read().picksAssessment;
    S.tradedPicks[0].owner_id=2;
    assert.notDeepEqual(read().picksAssessment,acquired);
    const before=read();
    league.scoring_settings.pass_td=6;
    assert.notEqual(read(),before);
    S.playerStats.p0.seasonAvg=22;
    assert.equal(read().weeklyTarget,16.8);
    S.players.p0.fantasy_positions=['WR'];
    S.players.p0.position='WR';
    assert.equal(read().weeklyPts,null);
    S.rosters[1].taxi=['p1'];
    assert.equal(read().weeklyTarget,null);
    assert.ok(App.assessAllTeamsFromGlobal().every(row=>row.healthBasis==='depth-only'));
});

test('Available league prices outrank fallback production without treating points as currency',()=>{
    const {App,S,prices,league,all}=sample([10,30]);
    delete prices.p1;
    prices.p0=1;
    const first=App.buildNflStarterSet(S.players,S.playerStats,{QB:1},league);
    assert.deepEqual([...first.QB],['p0']);
    S.rosters[0].players.push('p1');
    S.rosters.splice(1,1);
    assert.deepEqual([...all()[0].posAssessment.QB.sortedIds],['p0','p1']);
    assert.equal(all()[0].weeklyPts,30);
    prices.p1=30;
    assert.deepEqual([...all()[0].posAssessment.QB.sortedIds],['p1','p0']);
    S.rosters[0].locked_players=['p0'];
    assert.equal(App.assessTeamFromGlobal(1).weeklyPts,10);
});
