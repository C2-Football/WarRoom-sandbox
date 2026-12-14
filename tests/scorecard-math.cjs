'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
for (const name of ['league-live-scores','luck-engine','matchup','wire-field-seeding','playoff-odds','forecast-ledger','playoff-accuracy']) {
    require('../js/shared/'+name);
}
const {App}=global, api=App.PlayoffAccuracy, {PlayoffOdds}=App;
const realLoad=PlayoffOdds.load, realNow=Date.now, realVersion=PlayoffOdds.VERSION;
const close=(x,y)=>assert(Math.abs(x-y)<1e-8,x+' differs from '+y);
const ids=Array.from({length:8},(_,i)=>String(i+1));
const weeklyPairs=[['1','2'],['3','4'],['5','6'],['7','8']];
const kickoff=(year,week)=>Date.UTC(Number(year),8,1+week*7);
const game=(a,b,winnerId)=>({teams:[{id:a},{id:b}],winnerId,status:'final'});

function fixture(t,number=1) {
    // No browser storage, production token or network. Receipts come only
    // from the isolated server double below, never the simulated UI clock.
    t.after(()=>{Date.now=realNow;PlayoffOdds.load=realLoad;PlayoffOdds.VERSION=realVersion;});
    const leagues=new Map(), db=new Map(), local=new Map(), rpc=[];
    const state={owner:'account:first',token:'session',closed:false,version:'test-v1',change:0,offset:0};
    for (let i=0;i<number;i++) {
        const id=String(900-i), season=String(2024-i);
        leagues.set(id,{league_id:id,season,sport:'nfl',status:'in_season',previous_league_id:i+1<number?String(899-i):null,
            settings:{start_week:1,last_scored_leg:2,playoff_week_start:11,playoff_teams:6,
                playoff_seed_type:1,playoff_round_type:0,league_average_match:0}});
        db.set(id,[]);
    }
    const league=leagues.get('900');
    const select=(l,week)=>{
        state.current=l; state.week=week; state.closed=false;
        state.now=kickoff(l.season,week)-3600000;
        l.settings.last_scored_leg=week-1;
        global.S={nflState:{season:l.season,season_type:'regular',week}};
    };
    const finish=(l,week=10)=>{
        state.current=l; state.week=week; state.closed=true;
        state.now=kickoff(l.season,14);
        l.settings.last_scored_leg=week;
    };
    select(league,3);
    Date.now=()=>state.now;
    global.OD={getSessionToken:()=>state.token};
    App.AccountStorage={owner:()=>state.owner,get:(k,d)=>local.get(k)??d,set:(k,v)=>{local.set(k,structuredClone(v));return true;}};
    App.ForecastArchive={
        read:async id=>{rpc.push('read');return structuredClone(db.get(id));},
        save:async record=>{
            rpc.push('write');
            const archive=db.get(record.leagueId);
            const existing=archive.find(e=>e.record.id===record.id);
            if (existing) return existing.receipt;
            const receipt={id:record.id,receivedAt:new Date(state.now+state.offset).toISOString()};
            archive.push(structuredClone({record,receipt}));
            return receipt;
        },
    };
    global.fetch=async (url,opts)=>{
        const match=url.match(/^https:\/\/api\.sleeper\.app\/v1\/league\/(\d+)(\/rosters)?$/);
        assert(match); assert.equal(opts.credentials,'omit');
        const id=match[1];
        return {ok:leagues.has(id),json:async()=>match[2]?
            ids.map(r=>({league_id:id,roster_id:Number(r),owner_id:'never-archive-'+r})):structuredClone(leagues.get(id))};
    };
    global.fetchMatchups=async (id,week)=>weeklyPairs.flatMap(([a,b],i)=>{
        const wins=(week+i*3)%5<2;
        return [{roster_id:+a,matchup_id:i+1,points:(wins?120:80)+week/10,
            custom_points:week===3 && i===0 ? state.change||null : null},
            {roster_id:+b,matchup_id:i+1,points:100+week/10}];
    });
    global.WrWireCalendar={
        load:async()=>({nfl:global.S.nflState,firstKickoff:kickoff(state.current.season,state.week),checkedAt:Date.now(),
            fixturesVerified:!state.noCalendar,provisional:false}),
        period:()=>({week:state.week,end:state.week-1})};
    global.WrWireNfl={loadWeek:async({phase})=>({
        fixturesVerified:!state.unverified,completionVerified:state.closed,
        games:[{state:'post',completed:true,kickoff:new Date(kickoff(phase.season,phase.week)+(state.offsetKickoff??0)).toISOString()}],
    })};
    global.WrWireBylaws={revision:()=> 'r1',loadState:async()=>({revision:'r1'}),forecastHold:()=>''};
    global.WrWirePlayoffs={load:async({league})=>({league,season:league.season,status:'ready',provisional:!!state.provisional,
        seedsVerified:!state.noSeeds,seeds:ids.slice(0,6),rounds:[
            {weeks:[11],byes:[{id:'1'},{id:'2'}],games:[game('3','6','3'),game('4','5','4')]},
            {weeks:[12],games:[game('1','4','1'),game('2','3','2')]},
            {weeks:[13],games:[game('1','2','1')]},
        ]})};
    PlayoffOdds.load=async({league})=>{
        const week=state.week,year=Number(league.season),modelVersion=state.version;
        PlayoffOdds.VERSION=modelVersion;
        const snapshot={leagueId:league.league_id,provider:'sleeper',season:league.season,phase:'regular',
            version:[year,week,state.change].join('-'),modelVersion,throughWeek:week-1,
            picks:state.pick ? {'3:1:2':'1'}:{},seed:42,sims:2000};
        const games=Array.from({length:11-week},(_,d)=>weeklyPairs.map(([a,b],i)=>({
            week:week+d,a,b,winPctA:state.probability??[30,50,70,70][i],
        }))).flat();
        const rows=ids.map(id=>({id,playoffPct:75,byePct:25,titlePct:12.5,seedPcts:Array(6).fill(12.5)}));
        return {sim:{available:true,snapshot,rows,games,simCount:2000,skipped:0}};
    };
    return {league,leagues,db,state,rpc,select,finish,local};
}
async function saveWeek(f,l,w) {
    f.select(l,w);
    const result=await api.saveForecast({league:l});
    assert(result.saved,result.reason);
    assert.equal(result.week,w);
}
async function closeSeason(f,l,w=10) {
    f.finish(l,w);
    const result=await api.saveOutcome({league:l});
    assert(result.saved,result.reason);
}

test('real forecast service saves the actual unpicked snapshot only on request, never local grades',async t=>{
    const f=fixture(t);PlayoffOdds.load=realLoad;
    const {league,rpc,db}=f;
    f.select(league,4);
    assert.equal((await api.scorecard({league})).available,false);
    assert.deepEqual(rpc,['read']);
    const saved=await api.saveForecast({league});
    assert(saved.saved,saved.reason);
    assert.equal(rpc.filter(x=>x==='write').length,1);
    const {record}=db.get('900')[0];
    assert.equal(record.games.length,28);
    assert(!JSON.stringify(record).includes('never-archive-'));
    assert.equal(record.kind,'forecast');
    assert.equal((await api.scorecard({league})).eligible,1);
    assert.equal((await api.saveForecast({league,sim:{snapshot:{version:'stale'}}})).saved,false);
    assert.equal(rpc.filter(x=>x==='write').length,1);
});

test('paired Brier errors and reliability use whole weeks, all horizons, separate model versions and one cutoff',async t=>{
    const f=fixture(t),{league,state}=f;
    for (let w=3;w<=10;w++) await saveWeek(f,league,w);
    state.version='other';
    await saveWeek(f,league,10);
    await closeSeason(f,league);
    const result=await api.scorecard({league});
    assert(result.available,result.reason);
    assert.equal(result.eligible,9); assert.equal(result.verified,9);
    const first=result.groups.find(g=>g.target==='matchup' && g.horizon===1 && g.modelVersion==='test-v1');
    const prev=result.groups.find(g=>g.target==='matchup' && g.horizon===1 && g.modelVersion==='other');
    assert.deepEqual([first.count,first.clusters,first.unit,first.published],[32,8,'week',true]);
    assert.deepEqual([prev.count,prev.clusters,prev.brier,prev.published],[4,1,null,false]);
    const two=result.groups.find(g=>g.target==='matchup' && g.horizon===2);
    assert.deepEqual([two.count,two.clusters,two.brier,two.interval],[28,7,null,null]);
    const losses=Array.from({length:8},(_,i)=>[.3,.5,.7,.7].reduce((sum,p,j)=>sum+(p-Number((i+3+j*3)%5<2))**2,0)/4);
    const expected=losses.reduce((a,b)=>a+b)/8;
    const radius=2.364624252*Math.sqrt(losses.reduce((a,b)=>a+(b-expected)**2,0)/(8*7));
    close(first.brier,expected); close(first.baselineBrier,.25); close(first.difference,expected-.25);
    close(first.referenceForecast,.5);
    const successes=Array.from({length:8},(_,i)=>[0,1,2,3].filter(j=>(i+3+j*3)%5<2).length);
    close(first.observed,successes.reduce((a,b)=>a+b)/32);
    assert(first.observedInterval[0]<first.observed && first.observedInterval[1]>first.observed);
    close(first.interval[0],expected-radius); close(first.interval[1],expected+radius);
    close(first.comparisonInterval[0],expected-.25-radius);
    assert.equal(first.reliability.length,1);
    const [bin]=first.reliability;
    close(bin.forecast,.7); close(bin.referenceForecast,.5); assert.equal(bin.count,16); assert.equal(bin.clusters,8);
    assert.equal(result.groups.find(t=>t.target==='qualification').brier,null);
});

test('one linked season is one cohort for each season target. Every forecast version keeps its own estimates',async t=>{
    const f=fixture(t,8),{league,state,leagues}=f;
    for (const l of [...leagues.values()].reverse()) {
        await saveWeek(f,l,10);
        await closeSeason(f,l);
    }
    const result=await api.scorecard({league});
    assert.equal(result.verified,8);
    for (const [target,rate,horizon] of [['qualification',.75,1],['bye',.25,1],['title',.125,4],['seed',.125,1]]) {
        const g=result.groups.find(x=>x.target===target);
        assert.deepEqual([g.count,g.clusters,g.unit,g.horizon,g.seasons.length,g.published],[64,8,'season',horizon,8,true]);
        close(g.brier,rate*(1-rate)); close(g.baselineBrier,g.brier);
        close(g.referenceForecast,rate); close(g.observed,rate);
        close(g.difference,0);
        assert.deepEqual(g.interval,[0,1]); // no fabricated precision from identical cohort means
    }
    assert.equal(result.groups.filter(g=>g.target==='seed').length,6);
    state.noSeeds=true;
    assert(!(await api.scorecard({league})).groups.some(g=>g.target==='seed'));
    state.noSeeds=false; state.provisional=true;
    assert((await api.scorecard({league})).groups.every(g=>g.target==='matchup'));
    state.provisional=false;
    league.previous_league_id='898'; // skips a renewal, must not pool a coincidental name or owner
    const cut=await api.scorecard({league});
    assert(!cut.available);
    assert.equal(cut.verified,1);
});

test('corrections require a new receipt, preserve unrelated games and cannot resurrect stale results',async t=>{
    const f=fixture(t),{league,state,db}=f;
    await saveWeek(f,league,3); await closeSeason(f,league,4);
    const grade=()=>api.scorecard({league});
    assert.equal((await grade()).groups.length,2);
    assert.equal((await api.saveOutcome({league})).saved,false);
    state.change=100.3;state.now+=1000;
    const stale=await grade();
    assert(stale.reason.includes('changed'));
    assert.deepEqual(stale.groups.map(g=>g.horizon),[2]);
    assert((await api.saveOutcome({league})).saved);
    assert.equal((await grade()).tiesExcluded,1);
    state.change=0;state.now+=1000;
    assert((await api.saveOutcome({league})).saved);
    assert.equal((await grade()).tiesExcluded,0);
    const outcomes=db.get('900').filter(e=>e.record.kind==='outcome');
    assert.equal(outcomes.length,3);
    assert.equal(outcomes[2].record.replaces,outcomes[1].record.id);
    assert.notEqual(outcomes[2].record.id,outcomes[0].record.id);
});

test('missing, altered, late or self-asserted times and probabilities cannot enter public grades',async t=>{
    const f=fixture(t),{league,state,db}=f;
    state.pick=true;
    assert(!(await api.saveForecast({league})).saved);
    state.pick=false;state.noCalendar=true;
    assert(!(await api.saveForecast({league})).saved);
    state.noCalendar=false;
    await saveWeek(f,league,3);
    f.finish(league,3);
    state.unverified=true;
    assert(!(await api.saveOutcome({league})).saved);
    state.unverified=false;
    await closeSeason(f,league,3);
    const copy=structuredClone(db.get('900'));
    for (const change of [
        a=>{a[0].receipt.receivedAt=new Date(a[0].record.firstKickoff).toISOString();},
        a=>{a[1].receipt.receivedAt=a[0].receipt.receivedAt;},
        a=>{a[0].record.games[0].winPctA=99;},
        a=>{a[0].record.firstKickoff+=1000;},
        a=>{a[1].record.rows[2].games[1].scoreA=888;},
        a=>{a[1].receipt.id='unknown';},
        a=>{a[0].record.receivedAt=a[0].receipt.receivedAt;delete a[0].receipt;},
        a=>{a[1].record.leagueId='901';},
    ]) {
        const entries=structuredClone(copy);
        change(entries);db.set('900',entries);
        assert.equal((await api.scorecard({league})).groups.length,0);
    }
    db.set('900',copy);
    state.offsetKickoff=60*1000;
    assert.equal((await api.scorecard({league})).groups.length,0);
    state.offsetKickoff=0;
    state.unverified=true;
    assert.equal((await api.scorecard({league})).groups.length,0);
});

test('a changed account, canceled action or missing receipt suppresses grade and success state',async t=>{
    const f=fixture(t),{league,state}=f;
    const archive=App.ForecastArchive;
    const read=archive.read;
    const lose=()=>{state.owner=null;return [];};
    archive.read=lose;
    assert.match((await api.scorecard({league})).reason,/changed/);
    assert.match((await api.saveForecast({league})).reason,/Sign in/);
    state.owner='account:first';
    archive.read=read;
    const control=new AbortController();control.abort();
    assert(!(await api.saveForecast({league,signal:control.signal})).saved);
    archive.save=async()=>({id:'bogus',receivedAt:new Date(state.now).toISOString()});
    assert(!(await api.saveForecast({league})).saved);
    archive.save=async record=>{state.token='other';return {id:record.id,receivedAt:new Date(state.now).toISOString()};};
    assert.match((await api.saveForecast({league})).reason,/changed/);
});

test('a server receipt at kickoff disqualifies a prediction despite an earlier device time',async t=>{
    const f=fixture(t),{league,state}=f;
    state.offset=3600000;
    const result=await api.saveForecast({league});
    assert.equal(result.saved,false);
    assert.equal((await api.scorecard({league})).eligible,0);
});

test('only the latest pregame snapshot counts and reverting an input preserves every receipt',async t=>{
    const f=fixture(t),{league,state,db}=f;
    await saveWeek(f,league,3);
    assert(!(await api.saveForecast({league})).saved);
    for (const change of [1,0]) {
        state.change=change;
        state.now+=1000;
        assert((await api.saveForecast({league})).saved);
    }
    const history=db.get('900');
    assert.equal(history.length,3);
    assert.notEqual(history[0].record.id,history[2].record.id);
    assert.equal(history[2].record.replaces,history[1].record.id);
    await closeSeason(f,league,3);
    const result=await api.scorecard({league});
    assert.equal(result.eligible,1);
    assert.equal(result.groups[0].count,4);
});

test('a title posted later needs its own receipt without discarding the verified field',async t=>{
    const f=fixture(t),{league,state}=f;
    const completed=global.WrWirePlayoffs.load;
    global.WrWirePlayoffs.load=async args=>{
        const bracket=await completed(args);
        bracket.rounds.at(-1).games[0].status='pending';
        return bracket;
    };
    await saveWeek(f,league,10);
    await closeSeason(f,league);
    global.WrWirePlayoffs.load=completed;
    const earlier=await api.scorecard({league});
    assert(earlier.groups.some(g=>g.target==='qualification'));
    assert(!earlier.groups.some(g=>g.target==='title'));
    state.now+=1000;
    assert((await api.saveOutcome({league})).saved);
    assert((await api.scorecard({league})).groups.some(g=>g.target==='title'));
});
