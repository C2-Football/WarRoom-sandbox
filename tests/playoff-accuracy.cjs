'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
for (const module of ['league-live-scores','luck-engine','playoff-odds','wire-field-seeding','league-wire-playoffs','playoff-accuracy']) require('../js/shared/'+module);
const {PlayoffAccuracy:{evaluate},PlayoffOdds,Luck}=global.App;
const ids=[1,2,3,4,5,6,7,8], model=PlayoffOdds.VERSION;
const close=(n,v)=>assert.ok(Math.abs(n-v)<1e-10,n+' differs from '+v);

function fixture() {
    const league={league_id:'100',season:'2026',status:'complete',rosters:ids.map(roster_id=>({roster_id})),
        settings:{last_scored_leg:4,playoff_week_start:5,playoff_teams:6,playoff_round_type:0}};
    const games=values=>ids.map(i=>({roster_id:i,matchup_id:Math.ceil(i/2),points:values[i-1]}));
    const weeklyScores={1:games(ids),2:games(ids),3:games([1,2,3,3,-3,0,10,4]),4:games([3,4,8,7,5,5,5,6])};
    weeklyScores[3][0].custom_points=8;
    const args=(throughWeek=4)=>({league,throughWeek,ledger:Luck.buildLedger({league,weeklyScores,throughWeek})});
    const db=new Map(), archiveKey=(w,m=model)=>['playoff-forecast','sleeper','100',2026,w,m].join(':');
    global.App.AccountStorage={owner:()=> 'account:A',get:(k,d)=>db.get(k)??d,set:(k,v)=>{db.set(k,structuredClone(v));return true;}};
    const save=(week,at,probs,version=model)=>{
        const snapshot={modelVersion:version,version:'v'+at,throughWeek:week-1,provider:'sleeper',leagueId:'100',season:'2026',picks:{}};
        const rows=ids.map(i=>({id:String(i),playoffPct:i<=6?100:0,byePct:i<=2?100:0,titlePct:i===1?100:0,
            seedPcts:ids.slice(0,6).map(j=>i===j?100:0)}));
        const baseline={available:true,snapshot,rows,games:probs.map((winPctA,i)=>({week,a:String(2*i+1),b:String(2*i+2),winPctA}))};
        const calendar={nfl:{season:'2026',week,season_type:'regular'},firstKickoff:week*1000,checkedAt:at,fixturesVerified:true};
        assert.equal(PlayoffOdds.archiveBaseline(baseline,calendar,at),true);
        return db.get(archiveKey(week,version)).at(-1);
    };
    save(3,2900,[80,90,30,65]);
    save(3,2800,[0,0,0,0]); // Deliberately out of order.
    save(4,3900,[40,60,20,20]);
    return {league,weeklyScores,args,save,db,archiveKey};
}

test('one latest valid baseline per model and week, one score per decisive matched game',()=>{
    const {args,archiveKey,db,save,weeklyScores}=fixture();
    const latest=db.get(archiveKey(3))[0];
    const invalid=save(3,2950,[0,0,0,0]);
    invalid.games[0].winPctA=null;
    db.get(archiveKey(3)).push({...latest,recordedAt:3000},
        {...latest,recordedAt:2999,games:latest.games.map(g=>({...g,winPctA:0})),picks:{'3:1:2':'2'}});
    save(3,2700,[100,50,0,100],'previous');
    const before=structuredClone(db);
    global.App.AccountStorage.set=()=>assert.fail('grading must not write');
    const result=evaluate({...args(),modelVersions:[model,'previous','previous']});
    assert.equal(result.baselines,3);
    assert.equal(result.groups.length,2);
    assert.equal(result.tiesExcluded,3);
    const [current,previous]=result.groups;
    assert.deepEqual([current.leagueId,current.season,current.modelVersion,current.target,current.horizon,current.count],
        ['100','2026',model,'matchup',1,6]);
    close(current.brier,(0.04+0.09+0.1225+0.16+0.16+0.04)/6);
    assert.equal(previous.brier,0);
    assert.equal(previous.count,3);
    weeklyScores[3][0].custom_points=0;
    const corrected=evaluate(args());
    assert.equal(corrected.groups[0].count,6);
    close(corrected.groups[0].brier,current.brier+0.1);
    assert.deepEqual(db,before);
});

test('no grades from unposted, unmatched, inconsistent or wrong-account evidence',()=>{
    const {args,league,db,archiveKey}=fixture();
    const entries=db.get(archiveKey(4));
    [entries[0].games[0].a,entries[0].games[1].a]=[entries[0].games[1].a,entries[0].games[0].a];
    assert.equal(evaluate(args()).groups[0].count,4);
    const broken=args();
    broken.ledger.rows[0].weekly[0].opponentPoints++;
    assert.equal(evaluate(broken).available,false);
    const different=args();
    different.ledger.leagueId='101';
    assert.equal(evaluate(different).available,false);
    const badBaseline=structuredClone(entries[0]);
    badBaseline.recordedAt=3999;
    badBaseline.rows[0].seedPcts[1]=100;
    badBaseline.games[0].a='1';badBaseline.games[1].a='3';
    entries.push(badBaseline);
    assert.equal(evaluate(args()).groups[0].count,4);
    league.settings.last_scored_leg=3;
    assert.equal(evaluate(args()).available,false);
    assert.equal(evaluate(args(3)).groups[0].count,3);
    global.App.AccountStorage.owner=()=>null;
    assert.equal(evaluate(args(3)).available,false);
    global.App.AccountStorage.owner=()=> 'account:A';
    global.App.AccountStorage.get=k=>{global.App.AccountStorage.owner=()=> 'account:B';return db.get(k);};
    assert.equal(evaluate(args(3)).available,false);
});

// Exercise the real bracket reader with only in-memory data.
async function official(league) {
    const games=[
        {m:1,r:1,t1:3,t2:6,w:3},{m:2,r:1,t1:4,t2:5,w:4},
        {m:3,r:2,t1:1,t2_from:{w:2},t2:4,w:1},{m:4,r:2,t1:2,t2_from:{w:1},t2:3,w:2},
        {m:5,r:3,t1_from:{w:3},t1:1,t2_from:{w:4},t2:2,p:1,w:2},
    ];
    const fetcher=async url=>{
        const tail=url.split('/').at(-1);
        const data=tail==='nfl'?{season:'2026',season_type:'post',week:1}:
            tail==='100'?league:tail==='winners_bracket'?games:tail==='rosters'?league.rosters:tail==='users'?[]:
            games.filter(g=>g.r+4===Number(tail) || (tail==='8' && g.r===3)).flatMap(g=>[g.t1,g.t2].map(roster_id=>({
                roster_id,matchup_id:g.m,points:roster_id===g.w?120:111,
            })));
        return {ok:true,json:async()=>data};
    };
    const result=await global.WrWirePlayoffs.load({league,force:true,fetcher});
    assert.equal(result.status,'ready',result.message);
    return result;
}

test('title horizon ends on the last scored championship leg',async()=>{
    const {args,league}=fixture();
    league.settings.playoff_round_type=1;
    const bracket=await official(league);
    const grade=()=>evaluate({...args(),bracket}).groups.filter(g=>g.target==='title');
    assert.deepEqual(grade().map(g=>g.horizon),[6,5]);
    bracket.rounds.at(-1).weeks.pop();
    assert.deepEqual(grade(),[]);
});

test('official field, byes and final use separate horizons and seeds require explicit evidence',async()=>{
    const {args,league,archiveKey,db}=fixture();
    const bracket=await official(league);
    const grade=(b=bracket)=>evaluate({...args(),bracket:b}).groups;
    const result=grade();
    assert.equal(result.length,7);
    assert(!result.some(g=>g.target==='seed'));
    for (const g of result.slice(1)) {
        assert.equal(g.count,8);
        close(g.brier,g.target==='title'?0.25:0);
    }
    assert.deepEqual(result.filter(g=>g.target==='title').map(g=>g.horizon),[5,4]);
    assert.deepEqual(result.filter(g=>g.target==='qualification').map(g=>g.horizon),[2,1]);
    const seeds=[2,1,3,4,5,6];
    const records=grade({...bracket,seedsVerified:true,seeds}).filter(g=>g.target==='seed');
    assert.equal(records.length,12);
    for (const g of records) close(g.brier,g.seed<=2?0.25:0);
    assert(!grade({...bracket,seedsVerified:true,seeds:[3,4,2,1,5,6]}).some(g=>g.target==='seed'));
    const unfinished=structuredClone(bracket);
    unfinished.rounds.at(-1).games[0].status='scheduled';
    assert(!grade(unfinished).some(g=>g.target==='title'));
    for (const b of [{...bracket,provisional:true},{...bracket,status:'partial'},{...bracket,season:'2025'},
        {...bracket,league:{...league,league_id:'101'}}]) assert.equal(grade(b).length,1);
    assert.equal(evaluate({...args(3),bracket}).groups.length,1);
    db.get(archiveKey(4))[0].rows.forEach(r=>{r.titlePct=null;r.byePct=null;});
    assert(!grade().some(g=>g.target==='title' && g.horizon===4 || g.target==='bye' && g.horizon===1));
});
