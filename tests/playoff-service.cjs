'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
for (const name of ['league-live-scores','matchup','luck-engine','league-wire-seventh-seed','wire-field-seeding','playoff-odds','wire-field-forecast']) {
    require('../js/shared/'+name);
}
const {PlayoffOdds:service} = global.App;
const pairs = {3:[[1,3],[2,4]],4:[[1,2],[3,4]]};
const now = Date.now();
const calendar = {nfl:{season:'2026',week:3,season_type:'regular'},fixturesVerified:true,checkedAt:now,firstKickoff:now+100000};
function setup(){
    const league = {league_id:'league',season:'2026',status:'in_season',settings:{start_week:1,leg:3,last_scored_leg:2,playoff_teams:2,
        playoff_week_start:5,playoff_seed_type:0,playoff_round_type:0},
        rosters:[1,2,3,4].map(roster_id=>({roster_id,owner_id:'u'+roster_id})),
        weeklyScores:Object.fromEntries([1,2].map(w=>[w,[1,2,3,4].map(id=>({rosterId:id,matchupId:id<3?1:2,points:100+id*w}))]))};
    const archive=new Map();
    global.S={nflState:calendar.nfl};
    global.App.AccountStorage={owner:()=> 'owner',get:(k,d)=>archive.get(k)||d,set:(k,v)=>{archive.set(k,v);return true;}};
    global.WrWireBylaws={revision:()=> 'r1',loadState:async()=>({revision:'r1',status:'ready',docs:[]}),
        forecastHold:(l,r)=>r?.status==='ready' && !r.docs.length?'':'Unknown ruling'};
    global.WrWireCalendar={load:async()=>calendar,period:()=>({week:3,end:2})};
    global.fetchMatchups=async(lid,w)=>pairs[w].flatMap((ids,i)=>ids.map(roster_id=>({matchup_id:i+1,roster_id})));
    return {league,archive};
}
test('management, Wire and scenario forecasts share one frozen input and exact unrounded output',async()=>{
    const {league,archive}=setup();
    const opts={league,myRosterId:2};
    const {sim,ledger}=await service.load(opts);
    assert.ok(sim?.available);
    assert.ok(Object.isFrozen(sim.snapshot.rows[0].weekly[0]));
    assert.throws(()=>{sim.snapshot.rows[0].weekly[0].pts=999;});
    const race={throughWeek:2,remainingWeeks:2,slots:2,rows:sim.snapshot.rows,ruleRevision:'r1'};
    const wire=global.WrWireFieldForecast.build({...opts,race,ledger,schedule:pairs});
    assert.equal(wire.snapshot,sim.snapshot);
    assert.deepEqual(wire.rows,sim.rows);
    assert.equal(archive.size,1);
    assert.equal(service.archiveBaseline(wire,calendar,now),false);
    const scenario=global.WrWireFieldForecast.build({...opts,race,ledger,schedule:pairs,picks:{'3:1:3':'3'}});
    assert.notEqual(scenario.snapshot.version,sim.snapshot.version);
    assert.equal(service.archiveBaseline(scenario,calendar,now),false);
    assert.deepEqual((await service.load(opts)).sim,sim);
    assert.equal([...archive.values()][0].length,1);
    league.weeklyScores[1][0].points+=0.01;
    const corrected=await service.load(opts);
    assert.notEqual(corrected.sim.snapshot.version,sim.snapshot.version);
    assert.equal([...archive.values()][0].length,2);
    assert.equal(global.WrWireFieldForecast.build({...opts,race,ledger:corrected.ledger,schedule:pairs}).available,false);
    const key=service.revision(league);
    league.rosters[0].owner_id='new';
    assert.notEqual(service.revision(league),key);
    assert.notEqual((await service.load(opts)).sim.snapshot.version,corrected.sim.snapshot.version);
});
test('missing, duplicate or stale inputs are not certainties and cannot enter the archive',async()=>{
    for(const change of [
        l=>{l.settings.playoff_seed_type=9;},
        l=>{l.total_rosters=6;},
        l=>{l.settings.num_teams=6;},
        l=>{l.settings.last_scored_leg=1;},
        l=>{l.season='2025';},
        l=>{l.weeklyScores[1].pop();},
        ()=>{global.fetchMatchups=async()=>[];},
        ()=>{global.fetchMatchups=async()=>[1,2,1,4].map((roster_id,i)=>({roster_id,matchup_id:i>>1}));},
        ()=>{global.WrWireCalendar.load=async()=>null;},
        ()=>{global.WrWireCalendar.period=()=>({week:3,end:2,provisional:true});},
        ()=>{global.WrWireBylaws.loadState=async()=>({status:'error'});},
        ()=>{global.WrWireBylaws.loadState=async()=>({status:'ready',docs:['manual qualification']});},
        ()=>{global.WrWireBylaws.loadState=async()=>{global.WrWireBylaws.revision=()=> 'changed';return {status:'ready',docs:[]};};},
    ]){
        const {league,archive}=setup();
        change(league);
        const result=await service.load({league});
        assert.equal(result.sim,null,String(change));
        assert.ok(result.reason);
        assert.equal(archive.size,0);
    }
});
test('only a current pregame snapshot can be recorded',async()=>{
    const {league,archive}=setup();
    const {sim}=await service.load({league});
    archive.clear();
    for(const c of [{fixturesVerified:false},{firstKickoff:now},{firstKickoff:null},{checkedAt:now-120001},
        {nfl:{...calendar.nfl,season:'2025'}},{nfl:{...calendar.nfl,week:4}}]){
        assert.equal(service.archiveBaseline(sim,{...calendar,...c},now),false);
    }
    assert.equal(archive.size,0);
    assert.equal(service.archiveBaseline(sim,calendar,now),true);
    assert.equal([...archive.values()][0][0].games.length,2);
});

test('the rail switches rosters without reusing another team’s season forecast',async()=>{
    const {league}=setup();
    const {sim}=await service.load({league});
    for(const row of sim.rows){
        const rail=service.outlook(sim,row.rosterId);
        assert.equal(rail.row,row);
        assert.equal(rail.record,row.record);
        assert.equal(rail.projRecord,row.projWins+'-'+row.projLosses);
        assert.equal(rail.winPct,(row.games[0].winPct+row.games[1].winPct)/2);
        const expected=sim.snapshot.rows.find(t=>t.id===row.id).pointsFor+
            sim.games.reduce((n,g)=>n+(g.a===row.id?g.scoreA:g.b===row.id?g.scoreB:0),0);
        assert.equal(rail.projPF, Math.round(expected*10)/10);
    }
    assert.equal(service.outlook(sim,'unknown'),null);
    assert.equal(service.outlook(null,'1'),null);
});
test('duplicate hydrated roster IDs cannot admit another team’s scores', async () => {
    const {league}=setup();
    league.rosters[1].roster_id = String(league.rosters[0].roster_id);
    const ledger=global.App.Luck.buildLedger({league,weeklyScores:league.weeklyScores,throughWeek:2});
    assert.deepEqual(ledger.weeks,[]);
    assert.equal(ledger.complete,false);
    assert.ok(!(await service.load({league})).sim?.available);
});
test('neither service can publish a one-week forecast or an incomplete roster list',async()=>{
    const {league}=setup();
    const {sim,ledger}=await service.load({league});
    const race={rows:sim.snapshot.rows,throughWeek:2,slots:2,remainingWeeks:2};
    assert.equal(global.App.PlayoffSeeding.prepare({league:{...league,total_rosters:6},race,ledger}).available,false);
    league.settings.last_scored_leg=1;
    const short=await global.App.Luck.build({league,throughWeek:1});
    const opts={league,ledger:short,futurePairs:{2:pairs[3],...pairs}};
    for(const result of [service.forecast(opts),global.WrWireFieldForecast.build(opts)]){
        assert.equal(result.available,false);
        assert.match(result.reason,/Two completed weeks/);
    }
});
test('both leverage directions equal explicit picks, including the same seed and draw count',async()=>{
    const {league}=setup();
    const {sim,ledger}=await service.load({league,myRosterId:2});
    const opts={league,ledger,schedule:pairs};
    const game=sim.rows.find(t=>t.id==='2').games[0];
    const path=service.conditional(opts,sim,'2',game);
    for (const [winner,field,lever] of [['2','ifWin','ifWin'],[game.opponentId,'ifLoss','ifLose']]) {
        const scenario=global.WrWireFieldForecast.build({...opts,picks:{[game.key]:winner}});
        assert.equal(path[field],scenario.rows.find(t=>t.id==='2').playoffPct);
        assert.equal(sim.leverage[lever],path[field]);
    }
});

test('the CTB prior is restricted to the confirmed edition',()=>{
    const rows=[80,120].map((pts,i)=>({rosterId:i+1,weekly:[1,2,3,4].map(week=>({week,pts}))}));
    const league={league_id:'1356311207652360192',season:'2026'};
    const fitted=service.fitDists(rows,league);
    assert.deepEqual([fitted[1].mean,fitted[2].mean],[90,110]);
    for(const other of [undefined,{...league,season:'2025'},{...league,league_id:'1312100327931019264'}]){
        assert.equal(service.fitDists(rows,other)[1].mean,80);
    }
});

test('final totals retain verified regular season corrections through postseason rollover',async()=>{
    const {league} = setup();
    league.status='post_season';
    league.settings.playoff_week_start=3;
    const ledger=global.App.Luck.buildLedger({league,weeklyScores:league.weeklyScores,throughWeek:2});
    for (const t of ledger.rows) {
        const r=league.rosters.find(r=>r.roster_id===t.rosterId);
        r.settings={wins:t.wins,losses:t.losses,ties:t.ties,fpts:t.pf,fpts_against:t.pa};
    }
    league.rosters[0].settings.fpts=195;
    league.rosters[0].settings.fpts_decimal=75;
    league.rosters[1].settings.fpts_against=195;
    league.rosters[1].settings.fpts_against_decimal=75;
    const input={league,ledger,throughWeek:2};
    const score=()=>service.scoreDifferences(service.finalStandings(input));
    for(const leg of [2,3,4,18]){
        league.settings.last_scored_leg=leg;
        const groups=score();
        assert.deepEqual(groups.map(g=>[g.games,g.posted,g.total,g.differences.map(row=>row.id)]),
            [[83000,82275,-725,['1']],[83000,82275,-725,['2']]]);
        assert.equal(ledger.rows.find(t=>t.rosterId===1).weeklyPF,203);
    }
    const result=await service.load({league});
    assert.equal(result.ended,true);
    assert.equal(result.sim,null);
    for (const change of [
        x=>x.league._portfolioStale=true,
        x=>x.ledger.scope.season='2025',
        x=>x.ledger.scope.league_id='other',
        x=>x.ledger.complete=false,
        x=>x.ledger.rows[0]=null,
        x=>x.ledger.rows[0].weekly.pop(),
        x=>x.ledger.throughWeek=3,
        x=>x.throughWeek=1,
        x=>x.league.settings.last_scored_leg=1,
        x=>x.league.status='in_season',
        x=>x.league.settings.league_average_match=1,
        x=>x.league.rosters[0].settings.losses++,
    ]){
        const edited=structuredClone(input);
        change(edited);
        assert.deepEqual(service.scoreDifferences(service.finalStandings(edited)),[],String(change));
    }
});
test('posted and played scores reconcile per side in integer cents',()=>{
    const posted={pointsSource:'posted',againstSource:'posted'};
    const rows=[{...posted,id:'1',pointsFor:200.10,weeklyPF:207.35,pointsAgainst:198.2,weeklyPA:198.2},
        {...posted,id:'2',pointsFor:198.2,weeklyPF:198.2,pointsAgainst:200.10,weeklyPA:207.35}];
    assert.deepEqual(service.scoreDifferences({rows}).map(d=>[d.label,d.total,d.differences.map(t=>t.id)]),
        [['Points for',-725,['1']],['Points against',-725,['2']]]);
    rows[0].pointsSource='games';
    assert.deepEqual(service.scoreDifferences({rows}).map(d=>d.label),['Points against']);
    rows[1].weeklyPA=undefined;
    assert.deepEqual(service.scoreDifferences({rows}),[]);
});
