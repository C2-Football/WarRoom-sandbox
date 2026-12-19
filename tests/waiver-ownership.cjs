'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const {resolve} = require('node:path');

const source = file => fs.readFileSync(resolve(__dirname,'..',file),'utf8');
const free = source('js/free-agency.js');
const market = new vm.Script(free.slice(0,free.indexOf('    // ── UDFA craze')));
const start = free.indexOf('        const [historyState, setBidHistory]');
const end = free.indexOf('        const activeVotes',start);
assert.ok(start > 0 && end > start);
const feed = new vm.Script('(function(){' + free.slice(start,end) + 'return {historyScope,bidHistory,historyFor};})()');
const tick = () => new Promise(resolve => setImmediate(resolve));

function fixture() {
    const cache = new Map(), store = new Map(), calls = [], remote = [];
    const roster = {roster_id:'0001',owner_id:'me',players:['starter','bench'],settings:{waiver_budget_used:25}};
    const other = {roster_id:'0002',owner_id:'other',players:['held'],reserve:['held']};
    const league = {league_id:'1734567891011121314',season:'2026',total_rosters:2,status:'in_season',
        roster_positions:['RB','BN'],scoring_settings:{rec:1},settings:{type:0,waiver_budget:100,waiver_budget_min:0},rosters:[roster,other]};
    const prices = {starter:3000,bench:1000,held:5500,add:6000};
    const players = Object.fromEntries(Object.keys(prices).map(pid => [pid,{full_name:pid,team:'KC',position:'RB'}]));
    const history = Array.from({length:5},(_,i) => ({transaction_id:'tx'+i,league_id:league.league_id,season:league.season,
        type:'waiver',status:'complete',settings:{waiver_bid:2*i},adds:{add:'0002'}}));
    const c = vm.createContext({
        console, setTimeout, clearTimeout,
        S:{currentLeagueId:league.league_id,season:2026,nflState:{season:2026,week:4,season_type:'regular'},
            user:{user_id:'me'},myRosterId:'0001',platform:'sleeper',leagues:[league]},
        App:{LI:{playerScores:prices},PlayerValue:{getValue:pid=>prices[pid],quote:pid=>({value:prices[pid]})},
            DhqStorage:{set:(k,v)=>cache.set(k,v),get:k=>cache.get(k)}},
        OD:{getCurrentUserId:()=>'account',isConfigured:()=>true,getSessionToken:()=>'session',
            async loadTargets(){remote.push('read');return null;},async saveTargets(){remote.push('write');return 'one';}},
        WR:{}, localStorage:{setItem:(k,v)=>store.set(k,v),getItem:k=>store.get(k)},
        async fetchTransactions(id,week){calls.push([id,week]);return week===1 ? history : [];},
    });
    c.window=c;
    for (const name of ['startsit-engine','faab-policy','waiver-roster-read','waiver-plans','faab-planner',
        'player-notebook','roster-waiver-lens','txn-store']) vm.runInContext(source('js/shared/'+name+'.js'),c,{filename:name});
    market.runInContext(c);
    const check = (kind='ownership',mine=roster) => c.App.RecommendationEligibility.check(league,mine,kind);
    const pool = pid => c.waiverPool(check()).available(pid,players[pid]);
    const board = () => c.buildFreeAgencyActionBoard({currentLeague:league,leagueSkin:{type:'redraft'},myRoster:roster,playersData:players});
    const lens = () => c.App.RosterWaiverLens.evaluate({league,roster,rosters:league.rosters,players,userId:'me',week:4,
        skin:{type:'redraft',phase:'in_season'},valuesByPid:prices,projectionsByPid:{starter:12,bench:5,held:23,add:25}});
    const action = pid => c.WR.PlayerNotebook.resolveAction({pid,league,myRosterId:roster.roster_id});
    const save = pid => c.WR.WaiverPlans.save(league,{pid,dropPid:'bench',bid:5});
    const current = request => c.App.WaiverDropPolicy.draftCurrent(request,players,roster,league);
    const render = () => {
        Object.assign(c,{currentLeague:league,acquisitionLeagueId:league.league_id,myRoster:roster,claimAccount:'account',
            playersData:players,useState:()=>[c.history,value=>{c.history=value;}],useEffect:fn=>{c.cleanup=fn();},useMemo:fn=>fn()});
        return feed.runInContext(c);
    };
    return {c,cache,store,calls,remote,history,league,roster,other,players,check,pool,board,lens,action,save,current,render};
}

test('Ownership rejects another league, season or provider on any roster or the detached selected team', () => {
    for (const patch of [{league_id:'other'},{leagueId:'other'},{season:'2025'},{_platform:'espn'},{platform:'mfl'}]) {
        const f=fixture();
        const plan={pid:'add',dropPid:'bench',dropSource:'edited'};
        assert.equal(f.current(plan),true);
        assert.equal(f.check('ownership',{...f.roster,...patch}).ok,false);
        assert.equal(f.c.App.FaabPolicy.read(f.league,{...f.roster,...patch}).remaining,null);
        Object.assign(f.other,patch);
        for (const kind of ['trade','waiver','ownership']) assert.equal(f.check(kind).ok,false);
        assert.equal(f.current(plan),false);
        assert.equal(f.pool('add'),false);
        assert.equal(f.board().availablePlayers.length,0);
        assert.equal(f.lens().status,'unavailable');
        assert.equal(f.action('add').kind,'watch');
        assert.equal(f.save('add'),null);
        assert.equal(f.store.size,0);
        assert.equal(f.calls.length,0);
    }
});

test('Invalid copy limits cannot establish a market or a claim, including explicit manual drops', () => {
    for (const value of [0,-1,1.1,'1.1',2.5,Infinity,NaN,Number.MAX_SAFE_INTEGER+1,'',true,{},['2'],'1e2']) {
        const f=fixture();
        f.league.settings.player_copies=value;
        assert.equal(f.check().ok,false,String(value));
        assert.equal(f.pool('held'),false);
        assert.equal(f.current({pid:'held',dropPid:'bench',dropSource:'edited'}),false);
        assert.equal(f.save('held'),null);
        assert.equal(f.action('held').kind,'watch');
        assert.equal(f.lens().status,'unavailable');
    }
});

test('Count reserve, taxi and IR once per franchise while preserving real multi-copy and opaque IDs', () => {
    for (const field of ['reserve','taxi','ir']) {
        const f=fixture();
        f.other[field]=['held'];
        assert.equal(f.check().owners.held,1);
        assert.equal(f.pool('held'),false);
        f.league.settings.player_copies='2';
        assert.equal(f.check().copies,2);
        assert.equal(f.pool('held'),true);
        assert.equal(f.pool('starter'),false);
        assert.equal(f.action('held').kind,'waiver');
        assert.ok(f.board().availablePlayers.some(p=>p.pid==='held'));
        assert.ok(f.lens().candidates.some(p=>p.pid==='held'));
        assert.equal(f.save('starter'),null);
        assert.ok(f.save('held'));
        f.league.total_rosters++;
        f.league.rosters.push({roster_id:'1',league_id:f.league.league_id,season:2026,players:[],[field]:['held']});
        assert.equal(f.check().owners.held,2);
        assert.equal(f.pool('held'),false);
        assert.equal(f.current({pid:'held',dropPid:'bench',dropSource:'saved'}),false);
        assert.equal(f.save('held'),null);
        f.league.settings.player_copies=1;
        assert.equal(f.check().ok,false);
    }
    const f=fixture();
    f.league.league_id='mfl_00001_2026';
    f.league._platform='mfl';
    f.other.league_id=f.league.league_id;
    f.other.players=['mfl_00123','00012'];
    assert.equal(f.check().ok,true);
    assert.equal(f.check().owners.mfl_00123,1);
    assert.equal(f.check().owners['00012'],1);
    assert.equal(f.check().owners['12'],undefined);
    f.other.league_id='mfl_1_2026';
    assert.equal(f.check().ok,false);
});

test('League locks and protections remove targets throughout, including a late claim, without deleting existing plans', () => {
    for(const field of ['locked_players','protected_players']) {
        const f=fixture();
        assert.equal(f.pool('add'),true);
        assert.ok(f.board().availablePlayers.some(p=>p.pid==='add'));
        assert.ok(f.lens().candidates.some(p=>p.pid==='add'));
        const plan={pid:'add',dropPid:'bench',dropSource:'saved'};
        assert.ok(f.current(plan));
        const original=f.save('add');
        assert.ok(original);
        f.league[field]=['add',123];
        assert.ok(f.check().blocked.has('123'));
        assert.equal(f.pool('add'),false);
        assert.equal(f.board().availablePlayers.some(p=>p.pid==='add'),false);
        assert.equal(f.lens().candidates.some(p=>p.pid==='add'),false);
        assert.equal(f.action('add').kind,'watch');
        assert.equal(f.current(plan),false);
        assert.equal(f.save('add'),null);
        assert.equal(f.c.WR.WaiverPlans.get(f.league,'add').updatedAt,original.updatedAt);
        f.league[field]=['bench'];
        assert.equal(f.current(plan),false);
        assert.equal(f.save('add'),null);
        assert.equal(f.pool('add'),true);
    }
});

test('Native history reads every required week and preserves scoped cache and bid evidence', async () => {
    const f=fixture();
    f.c.App.Platforms={getForLeague:()=>({id:'sleeper',capabilities:{hasFaab:true,hasTransactions:true}})};
    f.render();
    await tick();
    assert.deepEqual(f.calls.map(call=>call[1]),[0,1,2,3,4]);
    assert.ok(f.calls.every(call=>call[0]===f.league.league_id));
    const displayed=f.render();
    assert.equal(displayed.bidHistory.txns.length,5);
    assert.equal(displayed.historyFor('RB').median,4);
    assert.equal(displayed.historyFor('RB').remaining,75);
    await tick();
    assert.equal(f.calls.length,5,'Fresh complete history does not refetch');
    assert.equal(f.cache.size,1);
    assert.equal(f.c.WR.FaabPlanner.syncAvailable(f.league),true);
    f.league.settings.waiver_budget=0;
    const priority=f.render();
    assert.equal(priority.bidHistory,null);
    await tick();
    assert.equal(f.c.history.unavailable,true);
    assert.equal(f.calls.length,5);
});

test('Non-Sleeper connectors never receive a Sleeper feed, cached bids or synchronized target writes', async () => {
    for(const platform of ['mfl','espn','yahoo']) for(const signal of ['marker','legacy','prefix','active','provider']) {
        const f=fixture(), {c,league}=f;
        if (signal==='marker') league._platform=platform;
        if (signal==='legacy') league['_'+platform]=true;
        if (signal==='prefix') league.league_id=platform+'_0001_2026';
        if (signal==='active') c.S.platform=platform;
        if (signal==='provider') c.App.Platforms={getForLeague:()=>({id:platform,capabilities:{hasTransactions:true,hasFaab:false}})};
        const id=league.league_id;
        f.cache.set('dhq_txns_'+id+'_2026',{ts:Date.now(),complete:true,maxWeek:18,txns:f.history,failedWaivers:f.history});
        assert.equal(c.App.FaabPolicy.platform(league),platform,signal);
        assert.equal(c.App.FaabPolicy.supportsHistory(league),false);
        assert.equal(c.App.FaabPolicy.read(league,f.roster).remaining,null);
        assert.equal(c.App.FaabPolicy.completed(f.history,league,100).length,0);
        assert.equal(c.WrTxns.getCached(id).length,0);
        assert.equal(c.WrTxns.getFailedWaivers(id).length,0);
        assert.equal((await c.WrTxns.fetchLeagueActivity(id,{league})).status,'unavailable');
        await assert.rejects(()=>c.WrTxns.fetchLeagueTxns(id,{force:true}),{code:'ACTIVITY_UNAVAILABLE'});
        await c.WrTxns.hydrateLeagues([league]);
        assert.equal(f.calls.length,0);
        let requested=0;
        c.WrTxns.fetchLeagueTxns=async()=>{requested++;return f.history;};
        f.render();
        await tick();
        assert.equal(requested,0);
        assert.equal(c.history.unavailable,true);
        assert.equal(c.WR.FaabPlanner.syncAvailable(league),false);
        const initial=await c.WR.FaabPlanner.open(league);
        assert.equal(initial.status,'device');
        const saved=await c.WR.FaabPlanner.save(league,initial,{targets:[{name:'Target',cost:0}]}).done;
        assert.equal(saved.status,'device');
        assert.equal(f.remote.length,0);
        assert.equal(f.check('waiver').ok,true,'Non-FAAB waiver previews remain available');
    }
});

test('Capabilities suppress unsupported bid reads without eliminating permitted trade history', async () => {
    for(const key of ['hasTransactions','hasFaab']) for(const flag of [false,0,'FALSE','0']) {
        const f=fixture(), {c,league}=f;
        c.App.Platforms={getForLeague:()=>({id:'sleeper',capabilities:{[key]:flag}})};
        const selection=f.render();
        await tick();
        assert.equal(c.history.unavailable,true);
        assert.equal(selection.historyFor('RB').sampleSize,0);
        assert.equal(c.App.FaabPolicy.completed(f.history,league,100).length,0);
        await assert.rejects(()=>c.WrTxns.fetchLeagueTxns(league.league_id,{league,faab:true}),{code:'ACTIVITY_UNAVAILABLE'});
        assert.equal(f.calls.length,0);
        const general=await c.WrTxns.fetchLeagueActivity(league.league_id,{league});
        assert.equal(general.status,key==='hasFaab' ? 'fresh' : 'unavailable');
        assert.equal(f.calls.length,key==='hasFaab' ? 5 : 0);
    }
});

test('Late native bids cannot fill a different provider’s board, including reused league IDs', async () => {
    const f=fixture();
    let resolve;
    const waiting=new Promise(done=>{resolve=done;});
    let requests=0;
    f.c.WrTxns.fetchLeagueTxns=()=>{requests++;return waiting;};
    const native=f.render();
    await tick();
    assert.equal(requests,1);
    f.c.cleanup();
    f.league._platform='yahoo';
    const next=f.render();
    assert.notEqual(native.historyScope,next.historyScope);
    assert.equal(next.bidHistory,null);
    resolve(f.history);
    await tick();
    assert.equal(requests,1);
    assert.equal(f.c.history.unavailable,true);
    assert.equal(f.c.history.txns.length,0);
    assert.equal(f.render().historyFor('RB').sampleSize,0);
});

test('A mixed portfolio hydrates only the native league and never reuses a mismatched request', async () => {
    const f=fixture();
    const leagues=[f.league,{id:'same',_platform:'mfl'},{id:'other',_espn:true},{id:'yahoo_1.l.0023'}];
    const results=await f.c.WrTxns.hydrateLeagues(leagues);
    assert.deepEqual(Object.keys(results),[f.league.league_id]);
    assert.equal(f.calls.length,5);
    assert.ok(f.calls.every(call=>call[0]===f.league.league_id));
    await assert.rejects(()=>f.c.WrTxns.fetchLeagueTxns('other',{league:f.league}),{code:'ACTIVITY_UNAVAILABLE'});
    assert.equal(f.calls.length,5);
});

test('An older detached roster list cannot mask a lock, new owner or foreign row after refresh', () => {
    for(const patch of [{season:2025},{league_id:'other'},{players:['held','add']},{owner_id:'new-owner'}]) {
        const f=fixture(), {league,c,roster}=f;
        const rosters=structuredClone(league.rosters);
        const view={league,roster,rosters,players:f.players,week:4,userId:'me',skin:{type:'redraft',phase:'in_season'},
            valuesByPid:c.App.LI.playerScores,projectionsByPid:{starter:12,bench:5,held:23,add:25}};
        const notebook=()=>c.WR.PlayerNotebook.resolveAction({pid:'add',league,rosters,myRosterId:roster.roster_id});
        const revision=()=>c.App.RecommendationEligibility.ownershipRevision(league,roster);
        const before=revision();
        assert.equal(c.App.RosterWaiverLens.evaluate(view).status,'ready');
        assert.equal(notebook().kind,'waiver');
        Object.assign(f.other,patch);
        assert.notEqual(revision(),before);
        assert.equal(c.App.RosterWaiverLens.evaluate(view).status,'unavailable');
        assert.equal(notebook().kind,'watch');
    }
    const f=fixture();
    const revision=()=>f.c.App.RecommendationEligibility.ownershipRevision(f.league,f.roster);
    const initial=revision();
    f.league.protected_players=['add'];
    assert.notEqual(revision(),initial);
    const protectedRevision=revision();
    f.league.settings.player_copies=2;
    assert.notEqual(revision(),protectedRevision);
});

test('Explicit league caps and roster-budget verification are unaffected by ownership filtering', () => {
    const f=fixture(), {league,c,roster}=f;
    const read=()=>c.App.FaabPolicy.read(league,roster);
    const bid=n=>c.App.FaabPolicy.plannedBid(league,roster,n);
    assert.equal(read().remaining,75);
    assert.equal(bid(75).ok,true);
    assert.equal(bid(76).ok,false);
    assert.equal(bid(0).ok,true);
    league.settings.waiver_budget_min=3;
    assert.equal(bid(2).ok,false);
    assert.equal(bid(3).ok,true);
    roster.settings.waiver_budget_used=100;
    assert.equal(read().remaining,0);
    assert.equal(f.check('waiver').ok,false);
    assert.equal(f.check('ownership').ok,true,'The market is readable even if the verified budget cannot fund an add');
    assert.equal(f.pool('add'),true);
});

test('A duplicate within one reservation list cannot supply depth or a second copy',()=>{
    for (const field of ['players','taxi','reserve','ir']) {
        const f=fixture();
        f.league.settings.player_copies=2;
        f.other[field]=['held','held'];
        assert.equal(f.check('ownership').ok,false);
        assert.equal(f.pool('add'),false);
        assert.equal(f.save('add'),null);
        f.other[field]=['held'];
        assert.equal(f.check('ownership').owners.held,1);
    }
});
