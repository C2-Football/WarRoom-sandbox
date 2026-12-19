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
    return {App,S,league,prices,all,ctx};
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

function ungraded(row,basis) {
    assert.equal(row.healthBasis,basis);
    for (const field of ['healthScore','tier','window','panic']) assert.equal(row[field],null,field);
}

function addPlayer(game,team,id,position,pts,price) {
    const {S,prices}=game;
    S.players[id]={position,team:'SEA',active:true};
    if (team!=null) S.rosters[team].players.push(id);
    if (pts!=null) S.playerStats[id]={seasonTotal:pts*7,seasonAvg:pts,season:'2026',gp:7};
    if (price!=null) prices[id]=price;
}

test('Unobserved defaults and past production cannot create depth, grades or strategy',()=>{
    const {App,S,prices,all}=sample([10,20]);
    S.playerStats={p0:{prevTotal:200,prevAvg:20},p1:{seasonTotal:400,seasonAvg:21,season:'2025'}};
    const sources=['UNPROVEN_STALE_FLOOR','UDFA_NO_PROSPECT','DEFAULT_ONLY','PLACEHOLDER','FALLBACK'];
    for (const source of sources) {
        App.LI.playerMeta={p0:{source},p1:{source}};
        for (const row of all()) {
            ungraded(row,'unavailable');
            assert.equal(row.weeklyPts,null);
            assert.equal(row.weeklyTarget,null);
            assert.equal(row.depthScore,null);
            assert.equal(row.needs.length+row.strengths.length,0);
            assert.equal(row.posAssessment.QB.status,'unknown');
            assert.equal(row.posAssessment.QB.measured,false);
            assert.equal(row.posAssessment.QB.nflStarters,0);
        }
    }
    App.LI.playerMeta.p0.source='FC_ROOKIE';
    prices.p0=1;
    const [known,unknown]=all();
    ungraded(known,'depth-only');
    ungraded(unknown,'unavailable');
    assert.equal(known.posAssessment.QB.nflStarters,1);
    assert.equal(known.depthScore,100);
    assert.equal(unknown.needs.length,0);
    App.LI.playerMeta.p0.source='UNPROVEN_STALE_FLOOR';
    S.playerStats={p0:{seasonTotal:0,seasonAvg:0},p1:{seasonTotal:20,seasonAvg:20}};
    assert.ok(all().every(r=>r.healthBasis==='scoring-and-depth' && r.posAssessment.QB.measured));
});

test('Only comparable complete scores justify a grade and only observed records support urgency',()=>{
    const {S,all,league}=sample([0,12,20,18]);
    const original=structuredClone(S.playerStats);
    for (const invalid of [{gp:0},{gp:-1},{gp:2.1},{week:7},{season:'2025'},{curRawStats:{season:'2025'}},{league_id:'other'}]) {
        S.playerStats.p2={...original.p2,...invalid};
        const row=all()[2];
        ungraded(row,'depth-only');
        assert.equal(row.weeklyPts,null);
        assert.equal(row.posAssessment.QB.projectedPts,null);
    }
    S.playerStats.p3={seasonTotal:18};
    const partial=all();
    assert.ok(partial.every(row=>row.weeklyTarget===null));
    ungraded(partial[0],'scoring-only');
    ungraded(partial[3],'depth-only');
    S.playerStats=original;
    league.total_rosters=6;
    ungraded(all()[0],'scoring-only');
    league.total_rosters=4;
    S.rosters[2].league_id='wrong';
    ungraded(all()[1],'scoring-only');
    delete S.rosters[2].league_id;
    for (const record of [{wins:null,losses:8},{wins:3},{wins:1,losses:2,ties:null},{wins:0,losses:0}]) {
        S.rosters[0].settings=record;
        const row=all()[0];
        assert.equal(row.healthBasis,'scoring-and-depth');
        assert.equal(row.panic,null);
        assert.equal(row.window,null);
        assert.equal(row.recordLabel,record.wins===0?'0–0':'—');
    }
    S.rosters[0].settings={wins:1,losses:6,ties:1};
    const observed=all()[0];
    assert.equal(observed.recordLabel,'1–6–1');
    assert.equal(observed.panic,3);
    assert.equal(observed.window,'REBUILDING');
    const single=sample([28]).all()[0];
    ungraded(single,'scoring-only');
    assert.equal(single.weeklyPts,28);
    assert.equal(single.weeklyTarget,null);
});

test('Kicker and defense coverage alone do not imply a team direction',()=>{
    const game=sample([10,12]);
    const {S,league,prices,all}=game;
    for (let i=0;i<2;i++) {
        addPlayer(game,i,'k'+i,'PK',8);
        addPlayer(game,i,'d'+i,'D-ST',6);
        delete prices['p'+i];
        delete S.playerStats['p'+i];
    }
    league.roster_positions=['D/ST','K'];
    const special=all()[0];
    ungraded(special,'scoring-only');
    assert.equal(special.weeklyPts,14);
    assert.equal(special.posAssessment.K.status,'ok');
    league.roster_positions.unshift('QB');
    const noData=all()[0];
    ungraded(noData,'unavailable');
    assert.equal(noData.needs.length,0);
    assert.equal(noData.posAssessment.DEF.measured,true);
    assert.equal(noData.posAssessment.QB.status,'unknown');
});

test('Flexible slots follow legal starters once, with identical targets, ratings and denominator for aliases',()=>{
    const game=sample([15,15]);
    const {App,league,S,all}=game;
    for (let i=0;i<2;i++) {
        for (const [role,points] of [['RB',9],['WR',11],['TE',10],['DE',6],['LB',7],['CB',8]]) {
            addPlayer(game,i,role+i,role,points);
        }
    }
    for (const [aliases,roles] of [
        [['OP','SUPER_FLEX','SUPERFLEX','SFLEX','WRTQ','QB_FLEX','Q/W/R/T'],['QB','WR']],
        [['FLEX','W/R/T','WRRBTE_FLEX','WR/RB/TE'],['WR','TE']],
        [['IDP','IDP_FLEX'],['DB','LB']],
        [['REC_FLEX','WR/TE','W/T'],['WR','TE']],
        [['WRRB_FLEX','WR/RB','W/R'],['WR','RB']],
    ]) {
        let expected;
        for (const slot of aliases) {
            league.roster_positions=[slot,slot];
            const row=all()[0], detail=Object.values(row.posAssessment);
            assert.equal(row.healthBasis,'scoring-and-depth',slot);
            assert.equal(row.depthScore,100,slot);
            assert.equal(row.healthScore,97,slot);
            assert.equal(detail.reduce((sum,p)=>sum+p.required,0),2);
            assert.equal(detail.reduce((sum,p)=>sum+p.projectedPts,0),row.weeklyPts);
            for (const role of roles) {
                const p=row.posAssessment[role];
                assert.equal(p.dedicated,0);
                assert.equal(p.minQuality,1);
                assert.equal(p.startingReq,p.minQuality);
                assert.equal(p.measured,true);
            }
            assert.ok(detail.filter(p=>p.required===0).every(p=>p.status==='unknown' && !p.measured));
            assert.equal(row.needs.length,0);
            assert.deepEqual(row,expected ||= row,slot);
            assert.deepEqual(App.buildMinStarterQuality([slot]),App.buildMinStarterQuality([aliases[0]]));
        }
    }
    league.roster_positions=['QB','FLEX'];
    const paired=all()[0];
    assert.equal(paired.posAssessment.QB.dedicated,1);
    assert.equal(paired.posAssessment.WR.required,1);
    assert.equal(paired.depthScore,100);
    league.roster_positions=['RB','TE'];
    S.rosters[0].players=['WR0','WR0','TE0'];
    S.players.WR0.fantasy_positions=['WR','RB','TE'];
    let row=all()[0];
    assert.equal(row.weeklyPts,21);
    assert.deepEqual([...row.posAssessment.RB.nflStarterIds],['WR0']);
    assert.deepEqual([...row.posAssessment.TE.nflStarterIds],['TE0']);
    assert.equal(row.posAssessment.RB.actual,1);
    S.rosters[0].players.pop();
    row=all()[0];
    assert.equal(row.weeklyPts,null);
    assert.equal(Object.values(row.posAssessment).reduce((sum,p)=>sum+p.nflStarters,0),1);
    assert.equal(row.healthScore,null);
});

test('Backup targets fit bench slots, observed supply and copies without relaxing fixed requirements',()=>{
    const game=sample([12,14]);
    const {App,S,all,league}=game;
    assert.ok(all().every(row=>row.posAssessment.QB.minQuality===1));
    for (let i=0;i<2;i++) addPlayer(game,i,'q'+i,'QB',10,75);
    const covered=all();
    assert.equal(App.buildNflStarterPool(2,league.roster_positions).QB,4);
    assert.equal(App.buildNflStarterSetFromGlobal().QB.size,4);
    for (const row of covered) {
        const q=row.posAssessment.QB;
        assert.equal(q.status,'ok');
        assert.equal(q.dedicated,1);
        assert.equal(q.required,1);
        assert.equal(q.minQuality,2);
        assert.equal(q.projectedPts,row.weeklyPts);
        assert.equal(row.needs.length,0);
    }
    S.rosters[0].taxi=['q0'];
    const thin=all()[0];
    assert.equal(thin.posAssessment.QB.status,'thin');
    assert.equal(thin.posAssessment.QB.nflStarters,1);
    assert.equal(thin.depthScore,50);
    assert.equal(thin.healthScore,73);
    S.rosters[0].taxi=[];
    league.roster_positions=['QB','IR','TAXI','RESERVE'];
    assert.ok(all().every(row=>row.posAssessment.QB.minQuality===1));
    league.roster_positions=['QB','QB','BE'];
    assert.ok(all().every(row=>row.posAssessment.QB.minQuality===2));
    league.roster_positions=['QB','BN'];
    league.settings.player_copies=2;
    S.rosters[1].players=['p0','q0'];
    for (const id of ['p1','q1']) {
        delete S.playerStats[id];
        delete game.prices[id];
    }
    S.rosters[0].players.push('p0');
    for (const row of all()) {
        const q=row.posAssessment.QB;
        assert.equal(q.actual,2);
        assert.equal(q.minQuality,2);
        assert.deepEqual([...q.nflStarterIds],['p0','q0']);
        assert.deepEqual([...q.sortedIds],['p0','q0']);
        assert.equal(row.weeklyPts,12);
    }
});

test('Market scope, unloaded, default, ROS and challenger updates invalidate global reads',()=>{
    const game=sample([18,14]);
    const {App,S,league,all,prices}=game;
    league.roster_positions=['QB'];
    const compare=()=>{
        const cached=App.assessTeamFromGlobal(1);
        assert.deepEqual(cached,all()[0]);
        return cached.posAssessment.QB;
    };
    assert.equal(compare().status,'ok');
    addPlayer(game,null,'free','QB',4,500);
    assert.equal(compare().status,'deficit');
    App.LI.sourceLeagueId='other';
    assert.equal(compare().status,'ok');
    App.LI.sourceLeagueId='audit';
    assert.equal(compare().status,'deficit');
    for (const field of ['_projectedYear','season']) {
        App.LI[field]='2027';
        assert.equal(compare().status,'ok');
        delete App.LI[field];
        assert.equal(compare().status,'deficit');
    }
    App.LI_LOADED=false;
    assert.equal(compare().status,'ok');
    App.LI_LOADED=true;
    assert.equal(compare().status,'deficit');
    App.LI.playerMeta={free:{source:'UNPROVEN_STALE_FLOOR'}};
    assert.equal(compare().status,'ok');
    App.LI.playerMeta.free.source='PROSPECT_ROOKIE';
    assert.equal(compare().status,'deficit');
    S.players.free.active=false;
    assert.equal(compare().status,'ok');
    S.players.free.active=true;
    S.playerStats.p1.seasonTotal=21;
    for (const key of Object.keys(prices)) delete prices[key];
    assert.equal(compare().status,'deficit');
    S.playerStats.free.seasonTotal=1;
    assert.equal(compare().status,'ok');
    const board={leagueId:'audit',season:'2026',format:'redraft',week:7,values:{p0:1,p1:2,free:3}};
    App.PlayerValue={rosState:()=>board,valueMap:()=>board.values};
    App.LeagueSkin={build:()=>({type:'redraft'})};
    App.LI_LOADED=false;
    assert.equal(compare().status,'deficit');
    board.values.free=0.5;
    assert.equal(compare().status,'ok');
});

test('Raw Builder corrections change the assessment key and independently recomputed scores',()=>{
    const {ctx,App,S,league}=sample([10,20]);
    ctx.console={warn(){},log(){},error(){}};
    vm.runInNewContext(fs.readFileSync('reconai-shared/sleeper-api.js','utf8'),ctx);
    const raw={p0:{gp:4,season:'2026',pass_td:10},p1:{gp:4,season:'2026',pass_td:20}};
    const key=()=>App.assessmentKey(league,S.rosters,S.players,raw,S.leagueUsers,S.tradedPicks);
    let last;
    function check(expected) {
        const revision=key();
        assert.notEqual(revision,last);
        assert.equal(revision,key());
        last=revision;
        const stats=Object.fromEntries(Object.entries(raw).map(([id,data])=>{
            const points=ctx.calcFantasyPts.observed(data,league.scoring_settings,'QB',{season:league.season});
            return [id,{seasonAvg:points.ppg,seasonTotal:points.points}];
        }));
        const row=App.assessAllTeams(S.rosters,S.players,stats,league,S.leagueUsers,[])[0];
        assert.equal(row.weeklyPts,expected);
    }
    check(10);
    raw.p0.pass_td=14;
    check(14);
    raw.p0.gp=2;
    check(28);
    raw.p0.season='2025';
    check(null);
    raw.p0.season='2026';
    raw.p0._mflScoring={season:'2026',games:2,scoringKey:JSON.stringify([['pass_td',4]]),points:20,average:10};
    check(10);
    raw.p0._mflScoring.average=11;
    check(11);
});
