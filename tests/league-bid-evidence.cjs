'use strict';
// Full league engine with controlled provider data. No network or real credentials.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const {fixture}=require('./helpers/value-monitor-inputs.cjs');
function leagueBrowser(store=new Map()) {
    const f=fixture('dynasty'), league=f.league, requests=[], warnings=[], listeners={};
    Object.assign(league.settings,{draft_rounds:4,waiver_type:2,waiver_budget:100,waiver_budget_min:0});
    f.rosters.forEach(r=>{r.owner_id='u'+r.roster_id;r.settings.waiver_budget_used=0;});
    league.rosters=f.rosters;
    const state={platform:'sleeper',currentLeagueId:'L',season:2026,currentWeek:8,myUserId:'u1',myRosterId:1,
        players:f.players,rosters:f.rosters,leagues:[league],nflState:{season:'2026',season_type:'regular',week:8,display_week:8}};
    let now=Date.UTC(2026,9,30,17), failure=null;
    class Clock extends Date {
        constructor(...args){super(...(args.length ? args : [now]));}
        static now(){return now;}
    }
    const values={3:[1,2,3,4,5],9:[11,12,13,14,15]};
    async function fetch(url) {
        const path=new URL(url,'https://mock.invalid').pathname;
        if(path.endsWith('/drafts'))return Response.json([{draft_id:'D',status:'complete',settings:{rounds:1,teams:2,player_type:1}}]);
        if(path.endsWith('/draft/D/picks'))return Response.json([1,2].map(i=>({
            pick_no:i,round:1,draft_slot:i,roster_id:i,player_id:'p'+i,metadata:f.players['p'+i]
        })));
        if (!path.includes('/transactions/')) return f.fetcher(url);
        const week=Number(path.split('/').at(-1));
        requests.push(week);
        if (week===failure) throw Error('Missing week');
        return Response.json((values[week]||[]).map((bid,i)=>({
            type:'waiver',status:'complete',transaction_id:'bid'+week+'-'+i,leg:week,league_id:'L',season:'2026',
            adds:{['p'+(1+i*4)]:1},settings:{waiver_bid:bid}
        })));
    }
    const note=(...args)=>warnings.push(args.join(' '));
    const b={App:{S:state,ValueEngineVersion:'market-test'},S:state,performance,Date:Clock,URL,URLSearchParams,
        setTimeout,clearTimeout,fetch,OD:{getCurrentUserId:()=> 'account1'},isSandbox:()=>true,
        localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)},
        console:{log(){},warn:note,error:note},CustomEvent:function(name){this.type=name;},
        dispatchEvent(){},addEventListener(k,fn){listeners[k]=fn;},DhqEvents:{emit(){}}
    };
    b.window=b;
    vm.createContext(b);
    const files=['constants','utils','storage','platform-provider','sleeper-api','mfl-api','espn-api','yahoo-api',
        'dhq-core','pick-value-model','intelligence-context','dhq-providers','dhq-engine','analytics-engine']
        .map(n=>'reconai-shared/'+n+'.js');
    for(const file of [...files,'js/shared/league-live-scores.js','js/shared/faab-policy.js','js/shared/txn-store.js']) {
        vm.runInContext(fs.readFileSync(file,'utf8'),b,{filename:file});
    }
    return {b,state,league,requests,warnings,listeners,values,
        fail:week=>{failure=week;},
        advance:(week,ms=1)=>{now+=ms;state.currentWeek=week;state.nflState.week=week;state.nflState.display_week=week;}};
}

test('a warm league read and cold prices use one complete bid sample across week changes',async()=>{
    const {b,league,requests,warnings,advance,fail}=leagueBrowser();
    const opts={league,season:'2026',faab:true};
    const evidence=()=>{
        const activity=b.WrTxns.getVerified('L',opts);
        const read=vm.runInContext('analyzeWaiverPatterns([1],[2])',b);
        const market=b.App.FaabPolicy.history(activity?.txns||[],league,null,b.S.players)('RB');
        const rb=read.leagueFaabProfile.RB;
        const free=b.App.livFAABRange('RB',league);
        assert.equal(rb?.count||0,market.sampleSize);
        assert.equal(rb?.median??null,market.median);
        assert.equal(free?.median??null,market.median);
        assert.equal(read.winnerFaabProfile.RB?.count,rb?.count);
        return [market.sampleSize,market.avg,market.low,market.median,market.high];
    };
    assert.ok(await b.App.loadLeagueIntel(),warnings.join(' '));
    assert.deepEqual(evidence(),[5,3,2,3,4]);
    requests.length=0;
    advance(9,7*86400000);
    assert.equal(b.WrTxns.getVerified('L',opts),null);
    assert.ok(await b.App.loadLeagueIntel(),warnings.join(' '));
    assert.deepEqual(evidence(),[10,8,3,8,13]);
    assert.equal(requests.filter(n=>n===9).length,1);
    fail(6);
    const missed=await b.WrTxns.fetchLeagueActivity('L',{...opts,force:true});
    assert.equal(missed.status,'stale');
    assert.equal(b.App.LI.faabStatus,'unavailable');
    assert.deepEqual(evidence(),[0,null,null,null,null]);
    fail(null);
    requests.length=0;
    advance(9);
    await Promise.all([b.WrTxns.fetchLeagueTxns('L',opts),b.WrTxns.fetchLeagueActivity('L',opts)]);
    assert.equal(requests.length,10);
    assert.deepEqual(evidence(),[10,8,3,8,13]);
});

test('a failed refresh withdraws old prices from another tab until a complete recovery',async()=>{
    const store=new Map(),a=leagueBrowser(store),c=leagueBrowser(store);
    const feed=a.b.WrTxns,opts={league:a.league,season:'2026',faab:true};
    const key='dhq_txns_L_2026';
    const seen=[];
    const unsubscribe=c.b.WrTxns.subscribe((id,season,read)=>seen.push([id,season,read.status]));
    await feed.fetchLeagueActivity('L',opts);
    c.listeners.storage({key});
    a.fail(4);
    await feed.fetchLeagueActivity('L',{...opts,force:true});
    c.listeners.storage({key:key+'_failed'});
    assert.equal(c.b.WrTxns.getVerified('L',{season:'2026'}),null);
    a.advance(8,100);c.advance(8,100);a.fail(null);
    await feed.fetchLeagueActivity('L',opts);
    c.listeners.storage({key});unsubscribe();
    assert.deepEqual(seen,[['L','2026','fresh'],['L','2026','unavailable'],['L','2026','fresh']]);
});

test('only title winners or labeled record leaders form the comparison group',()=>{
    const {b}=leagueBrowser();
    const rosters=[1,2,3,4].map(id=>({roster_id:id,settings:{wins:2,losses:2,ties:0,fpts:50,fpts_decimal:id}}));
    b.rows=rosters;
    const group=()=>vm.runInContext('identifyWinners(rows)',b);
    b.App.LI={championships:{2024:{champion:1,runnerUp:2,semiFinals:[3,4]},2025:{champion:3,runnerUp:3}}};
    assert.deepEqual([...group().winners],[1]);assert.equal(group().source,'brackets');
    b.App.LI.championships={};
    assert.deepEqual([...group().winners],[4]);assert.equal(group().source,'standings');
    rosters[2].settings.fpts_decimal=4;
    assert.deepEqual([...group().winners],[3,4]);
    delete rosters[0].settings.wins;
    assert.equal(group().source,'unavailable');
    assert.equal(group().winners.size,0);
});

test('trade timing uses distinct in-season transactions and suppresses unmeasured rates',()=>{
    const {b}=leagueBrowser();
    const history=[0,1,'6',7,12,13,18,19,'',null,NaN,'0x7',-1,1.2].map(week=>({week,roster_ids:[1,2]}));
    b.App.LI={ownerProfiles:{},tradeHistory:history};
    const read=vm.runInContext('analyzeTradePatterns([1,2],[])',b);
    assert.equal(read.winnerTiming.count,6);assert.equal(read.leagueTiming.count,6);
    for(const key of ['early','mid','late'])assert.equal(read.leagueTiming[key],1/3);
    assert.equal(read.myTradeProfile.tradeWinRate,null);
    assert.equal(read.myTradeProfile.avgTradesPerSeason,null);
    assert.equal(read.myTradeProfile.avgValueGained,null);
});
