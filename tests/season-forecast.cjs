// Frozen public Week 13 scores, standings, settings and Week 14 pairings.
// No player/owner identities, network access or live league writes.
'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {data} = require('./fixtures/competition-w13.json');
for (const module of ['league-live-scores','league-live-standings','luck-engine','matchup','league-wire-bylaws',
    'league-wire-journal','league-wire-playoffs','league-wire-seventh-seed','wire-field-seeding','wire-hunt','wire-field-forecast']) {
    require('../js/shared/'+module);
}
const PO = require('../js/shared/playoff-odds');
const {WrWireHunt:Hunt, WrWirePlayoffs:Playoffs, WrWireFieldForecast:Field, WrWireFieldSeeding:Seeding} = global;
const close = (a,b) => assert(Math.abs(a-b)<1e-7, a+' differs from '+b);

// Freeze the service boundary at the edition's kickoff. Use the actual
// account-scoped bylaw guard with a local documents reader.
function fixture(t,league,weeks) {
    const week=league.settings.last_scored_leg+1;
    const nfl={season:league.season,week,season_type:'regular'};
    const docs=[];
    global.S={nflState:nfl};
    global.App.AccountStorage={owner:()=> 'test-reader'};
    global.App.Commish={Bylaws:{loadDocuments:async()=>docs}};
    global.WrWireCalendar={load:async()=>({nfl}),period:()=>({week,end:week-1})};
    global.fetchMatchups=async(id,w)=>{
        assert.equal(id,league.league_id);
        return weeks.find(o=>o.week===w).rows;
    };
    t.after(()=>{
        delete global.S; delete global.App.AccountStorage; delete global.App.Commish;
        delete global.WrWireCalendar; delete global.fetchMatchups;
    });
    return docs;
}

function wire(league,weeks,through,schedule) {
    const ledger = Hunt.ledger(league, weeks, through);
    const table = PO.standings(league,ledger,through).map(t=>({...t,rid:t.id,pf:t.pointsFor}));
    const race = Playoffs.race({league,edition:{completedThrough:through,table},ledger});
    race.ruleRevision=global.WrWireBylaws.revision(league);
    const model = Seeding.prepare({league,race,ledger,schedule});
    return {league,ledger,race,schedule,model};
}

for (const {league,weeks} of data) test('W13 • '+league.league_id+' • posted standings, qualification, odds and reset', async t => {
    const docs=fixture(t,league,weeks);
    const schedule = await PO.fetchFuturePairs({league,fromWeek:14,toWeek:14});
    const args = wire(league,weeks,13,schedule);
    const baseline = Field.build(args);
    const ctb = league.settings.playoff_teams===6;
    assert.equal(args.model.mode,ctb?'ctb':'psycho');
    assert.equal(args.model.automaticBerths,ctb?0:4);
    assert.equal(baseline.simCount+baseline.skipped,PO.TRIALS);
    assert.equal(baseline.snapshot.throughWeek,13);
    const deep=Field.build({...args,sims:10000});
    assert.equal(deep.simCount+deep.skipped,10000);
    const replayDeep=PO.simulate({...args,sims:10000});
    if (ctb) {
        // Two of the deep CTB draws reach an unresolved tiebreak. Never
        // turn the conditional rate over just the other 9,998 into odds.
        assert.equal(deep.available,false);
        assert.equal(deep.skipped,2);
        assert.match(deep.reason,/further tiebreak/);
        assert.deepEqual(deep.rows,[]);
        assert.equal(replayDeep,null);
        assert.equal(deep.bounds.length,league.rosters.length);
        for (const row of deep.bounds) close(row.upper-row.lower,100*deep.skipped/10000);
        assert.deepEqual(deep.bounds,PO.forecast({...args,sims:10000}).bounds);
    } else {
        assert(deep.available);
        assert.deepEqual(deep.rows,replayDeep.rows);
    }
    const rows = baseline.rows;
    assert.equal(rows.length,league.rosters.length);
    assert(rows.some(r=>r.playoffPct%1!==0));
    const sum = field => rows.reduce((n,t)=>n+t[field],0);
    close(sum('playoffPct'),100*league.settings.playoff_teams);
    close(sum('byePct'),100*(ctb?2:1));
    close(sum('titlePct'),100);
    for (let i=0;i<baseline.playoffTeams;i++) close(rows.reduce((n,t)=>n+t.seedPcts[i],0),100);
    const {sim,ledger} = await PO.load({league,myRosterId:2});
    const replay = PO.simulate({league,ledger,futurePairs:schedule,myRosterId:9});
    for (const {roster_id,settings} of league.rosters) {
        const r = rows.find(t=>+t.id===roster_id);
        assert.equal(r.record,[settings.wins,settings.losses,...(settings.ties?[settings.ties]:[])].join('–'));
        assert.equal(r.pointsFor,(settings.fpts*100+settings.fpts_decimal)/100);
        assert(r.paths.every(p=>p.wins+p.losses+p.ties===(ctb?28:14)));
        for (const summary of [sim,replay]) {
            const row = summary.rows.find(o=>o.rosterId===roster_id);
            assert.equal(row.playoffPct,r.playoffPct);
            assert.equal(row.byePct,r.byePct);
            assert.equal(row.titlePct,r.titlePct);
            assert.deepEqual(row.seedPcts,r.seedPcts);
            assert.equal(row.record,r.record);
        }
    }
    const first = baseline.games[0];
    const pick = Field.build({...args,picks:{[first.key]:first.a}});
    assert.equal(pick.rows.find(r=>r.id===first.a).games[0].ifLoss,null);
    const reset=Field.build({...args,picks:{}});
    assert.strictEqual(reset.snapshot,baseline.snapshot);
    assert.deepEqual(reset.rows,baseline.rows);
    assert.strictEqual(sim.games,baseline.games,'the league adapter reused the Wire baseline');
    assert.equal(sim.leverage.current,rows.find(t=>t.id==='2').playoffPct);
    if (ctb) {
        const eight = rows.find(t=>t.id==='8');
        assert.equal(eight.record,'17–9');
        assert(eight.byePct>0);
        assert.equal(eight.medianPaths.length,4);
    } else {
        assert.equal(rows.find(t=>t.id==='12').pointsFor,2658.98);
        assert.equal(rows.find(t=>t.id==='2').record,'7–6');
    }
    const edited = structuredClone(league);
    edited.rosters[0].settings.fpts++;
    const changed = PO.simulate({league:edited,ledger,futurePairs:schedule});
    assert.notStrictEqual(changed.games,baseline.games);
    assert.equal(changed.rows.find(t=>t.rosterId===1).pointsFor,rows.find(r=>r.id==='1').pointsFor+1);
    assert.equal(PO.simulate({league:{...league,bracket_overrides_id:'manual'},ledger,futurePairs:schedule}),null);
    for (const mismatch of [{league_id:'other'},{season:'2025'}]) {
        const crossed={...ledger,scope:{...ledger.scope,...mismatch}};
        assert.equal(PO.simulate({league,ledger:crossed,futurePairs:schedule}),null);
    }
    docs.push({category:'playoff_ruling',imported:true,name:'Custom',text:'Points only',clauses:[{body:'Points only'}]});
    const held=await PO.load({league});
    assert.equal(held.sim,null);
    assert.match(held.reason,/saved playoff rule/);
});

test('late league start, explicit byes, corrected zero, known ties and invalid pairings',async t=>{
    const league={league_id:'late',season:'2026',settings:{start_week:3,playoff_teams:2,playoff_seed_type:0,
        playoff_week_start:6,last_scored_leg:4},rosters:[1,2,3,4].map(roster_id=>({roster_id}))};
    const rows = [101,90,80,80].map((points,i)=>({roster_id:i+1,matchup_id:1+Math.floor(i/2),points,...(!i?{custom_points:0}:{})}));
    const future = rows.map((r,i)=>({roster_id:i+1,matchup_id:i<2?1:null}));
    const weeks=[{week:3,rows},{week:4,rows},{week:5,rows:future}];
    fixture(t,league,weeks);
    const {ledger,sim} = await PO.load({league,myRosterId:3});
    assert.equal(sim.snapshot.throughWeek,4);
    assert.equal(sim.leverage,null);
    assert.equal(sim.rows.find(r=>r.id==='1').record,'0–2');
    const bye = sim.rows.find(r=>r.id==='3');
    assert.equal(bye.record,'0–0–2');
    assert.equal(bye.projWins+bye.projLosses,2);
    assert.equal(bye.games.length,0);
    assert.equal(sim.rows.find(r=>r.id==='1').games.length,1);
    for (const futurePairs of [{}, {5:[[1,2]]}, {5:[[1,2],[3,3]]}, {5:[[1,2],[3,99]]}, {5:[[1,2],[3],[4]]}, {5:[[1,2],[3,undefined],[4,null]]}]) {
        assert.equal(PO.simulate({league,ledger,futurePairs}),null);
    }
    weeks[0].rows=rows.slice(0,-1);
    assert.equal((await PO.load({league})).sim,null);
    assert.equal(Hunt.ledger(league,weeks,4),null);
});

test('display precision never rounds an interior probability into certainty',()=>{
    assert.deepEqual([0,0.01,35.79,99.95,100,null].map(PO.formatPct),['0%','<1%','36%','>99%','100%','—']);
});

test('win percentage governs byes, posted rows govern mathematical guarantees',()=>{
    const league={settings:{start_week:1,playoff_week_start:5,playoff_teams:2,playoff_seed_type:0},rosters:[1,2,3,4].map(roster_id=>({roster_id}))};
    const race={throughWeek:3,remainingWeeks:1,futureDecisions:1,slots:2,rows:[[2,0,125],[2,1,330],[1,2,201],[0,2,199]].map(([wins,losses,pointsFor],i)=>({
        id:String(i+1),wins,losses,ties:0,pointsFor,status:'Clinched'
    }))};
    const schedule={4:[[1,2],[3,4]]};
    const model=Seeding.prepare({league,race,schedule});
    assert.deepEqual(model.current.seeds,['1','2'],'2-0 leads 2-1 even with fewer points');
    assert.deepEqual(model.statusById,{});
    league.settings.divisions=2;
    league.rosters.forEach((r,i)=>{r.settings={division:i<2?1:2};});
    assert.deepEqual(Seeding.prepare({league,race,schedule}).current.divisionWinners,['1','3']);
    league.settings.divisions=0;
    league.settings.last_scored_leg=3;
    league.rosters.forEach((r,i)=>{r.settings={wins:i<2?0:3,losses:i<2?3:0,ties:0,fpts:200+i};});
    const posted=Seeding.prepare({league,race,schedule});
    assert.deepEqual(posted.current.seeds,['4','3']);
    assert.deepEqual(posted.statusById,{'1':'Eliminated','2':'Eliminated','3':'Clinched','4':'Clinched'});
    assert.deepEqual(Seeding.prepare({league,race,schedule:{4:[[1,3],[2,null],[4,null]]}}).statusById,{});
    assert.deepEqual(Seeding.prepare({league,race,schedule:{}}).statusById,{});
    assert.deepEqual(Seeding.prepare({league,race,schedule:null}).statusById,{});
    assert.deepEqual(Seeding.prepare({league,race}).statusById,posted.statusById);
});

test('a bracket beyond Week 18 keeps qualification and bye rates while withholding title estimates',async t=>{
    const {league,weeks}=structuredClone(data[0]);
    fixture(t,league,weeks);
    const {sim:standard}=await PO.load({league});
    assert.equal(standard.snapshot.bracket.reseed,true);
    assert(standard.rows.every(row=>Number.isFinite(row.titlePct)));
    league.settings.playoff_round_type=2;
    const {sim:multi}=await PO.load({league});
    assert.match(multi.snapshot.bracket.titleHold,/playoff weeks could not be verified/);
    for (const row of multi.rows) {
        const original=standard.rows.find(r=>r.id===row.id);
        assert.equal(row.titlePct,null);
        assert.equal(row.playoffPct,original.playoffPct);
        assert.equal(row.byePct,original.byePct);
        assert.deepEqual(row.seedPcts,original.seedPcts);
    }
});
