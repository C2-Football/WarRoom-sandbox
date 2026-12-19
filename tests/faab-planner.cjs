'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const source=file=>fs.readFileSync(file,'utf8');
const plain=obj=>JSON.parse(JSON.stringify(obj));
function setup() {
    const data=new Map(), calls=[], storage={getItem:key=>data.get(key)??null,setItem:(k,v)=>data.set(k,v)};
    const state={user:'me',loggedIn:false,remote:null,writes:0,reads:0};
    const mine={owner_id:'owner1',roster_id:1,players:['q'],settings:{waiver_budget_used:25}};
    const league={league_id:'L',season:2026,settings:{waiver_budget:100,waiver_budget_min:0},rosters:[mine]};
    const OD={ getCurrentUserId:()=>state.user,isConfigured:()=>true,getSessionToken:()=>state.loggedIn?'session':null,
        async loadTargets(lid,account){state.reads++;calls.push(['read',account,lid]);return state.remote;},
        async saveTargets(lid,account,plan,revision) {
            state.writes++;calls.push(['write',account,lid,plan,revision]);
            if (revision!==(state.remote?.revision ?? null)) throw Object.assign(new Error('Conflict'),{code:'PLAN_CHANGED'});
            const rev='r'+state.writes;
            state.remote={...plain(plan),revision:rev};
            return rev;
        }};
    const c=vm.createContext({OD,localStorage:storage,App:{},S:{user:{user_id:'owner1'},platform:'sleeper'},console});
    c.window=c;
    for (const file of ['faab-policy','waiver-plans','faab-planner','faab-engine'])
        vm.runInContext(source('js/shared/'+file+'.js'),c,{filename:file});
    return {c,OD,mine,league,state,data,calls,api:c.WR.FaabPlanner,policy:c.App.FaabPolicy,ledger:c.App.FaabPolicy.read(league,mine)};
}
const row=(id,cost=null,pos='WR')=>({id:String(id),playerId:String(id),name:'Target '+id,pos,cost});
const plan=(...amounts)=>({startingBudget:null,targets:amounts.map((cost,i)=>row(i+1,cost))});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};

test('Exact scenario arithmetic keeps cash and unpriced rows independent of custom caps and order',()=>{
    const {api,ledger}=setup();
    for(const a of [null,0,4,10,50,75,90]) for(const b of [null,0,30,60,100]) for(const c of [null,0,11,50])
        for (const cap of [null,0,60,100]) {
            const prices=[a,b,c],sum=prices.reduce((v,n)=>v+(n||0),0),input={...plan(...prices),startingBudget:cap};
            for (const p of [input,api.move(input,0,2),api.move(input,2,0)]) {
                const result=api.evaluate(p,ledger);
                assert.equal(result.total,sum);assert.equal(result.unpriced,prices.filter(x=>x==null).length);
                assert.equal(result.actualAfter,75-sum);
                assert.equal(result.after,(cap??75)-sum);
                assert.equal(result.targets[0].after,(cap??75)-(p.targets[0].cost||0));
                assert.equal(result.targets[2].after,result.after);
            }
            assert.equal(input.targets[0].cost,a);
        }
});
test('Missing balances, GM floors, honest zeros and invalid inputs',()=>{
    const {api,ledger,policy,league,mine}=setup();
    const r=api.evaluate(plan(0,null,50),{ ...ledger,remaining:null,minBid:1 });
    assert.equal(r.after,null);assert.equal(r.actualAfter,null);assert.equal(r.unpriced,1);
    assert.equal(r.targets[0].belowMinimum,true);assert.equal(r.targets[1].belowMinimum,false);
    for (const bad of [-1,2.5,true,{},[],Infinity,NaN,'1.6','10k',' ','1e2']) {
        assert.equal(api.parse(plan(bad)),null);
        assert.equal(api.parse({...plan(3),startingBudget:bad}),null);
    }
    assert.equal(api.parse({targets:[{name:'Legacy',pos:'PK',cost:'0'}],startingBudget:'0'}).targets[0].cost,0);
    assert.equal(policy.plannedBid(league,mine,0).ok,true);
    assert.equal(policy.plannedBid(league,mine,76).ok,false);
    const max=Math.floor(Number.MAX_SAFE_INTEGER/2);
    assert.equal(api.evaluate(plan(max,max,3),ledger).total,null);
    assert.equal(api.parse({targets:[null]}),null);
});
test('Only completed, single-position, same-league and season claims qualify',()=>{
    const {c,policy,league,mine}=setup();
    const tx=(id,bid,extra={})=>({transaction_id:id,type:'waiver',status:'complete',season:2026,league_id:'L',settings:{waiver_bid:bid},adds:{['p'+id]:1},...extra});
    for(const [one,two] of [['K','PK'],['DEF','D/ST'],['D-ST','DST'],['DB','CB']]) {
        const players=Object.fromEntries(Array.from({length:12},(_,i)=>['p'+i,{position:i%2?one:two}]));
        const rows=[0,3,4,7,20,31].map((n,i)=>tx(i,n));
        const other=[rows[0],tx(6,9,{season:2025}),tx(7,50,{league_id:'other'}),tx(8,15,{status:'failed'}),
            tx(9,11,{type:'trade'}),tx(10,12,{adds:{p10:1,p11:2}}),tx(11,101)];
        const read=policy.history(rows.concat(other),league,mine,players);
        for(const key of [one,two]) {
            const h=read(key);
            assert.deepEqual([h.sampleSize,h.low,h.median,h.high,h.remaining],[6,3,6,17,75]);
            const quote=c.App.Faab.analyze({league,myRosterId:1,playersData:players,targetPos:key,txns:rows.concat(other)});
            assert.equal(quote.medianBid,h.median);assert.equal(quote.sampleSize,h.sampleSize);
            assert.equal(quote.rec.bid,6);
            assert.equal(policy.history(rows.slice(0,4),league,mine,players)(key).median,null);
        }
    }
});
test('Private player IDs and manual rows are stable, unique and reorderable',()=>{
    const {api}=setup();
    const a=api.add(api.empty(),row(1,0,'PK'));
    assert.equal(a.targets[0].pos,'K');assert.equal(api.add(a,row(1,2)),null);
    const b=api.add(a,{name:'  QB fund ',cost:'5',id:'1'});
    assert.equal(api.add(b,{name:'QB Fund'}),null);
    assert.notEqual(b.targets[0].id,b.targets[1].id);
    assert.equal(api.move(b,1,0).targets[0].name,'QB fund');
    assert.equal(api.move(b,0,2),b);
});
test('Scope uses account, provider, year and league. Unscoped and other owners stay untouched',async()=>{
    const {c,league,state,data,api}=setup();
    data.set('od_fa_targets_v1_L',JSON.stringify(plan(80)));
    const empty=await api.open(league);
    assert.equal(empty.plan.targets.length,0);assert.equal(data.size,1);
    const previous=await api.save(league,empty,plan(4,0)).done;
    assert.equal(previous.status,'device');
    assert.equal((await api.open({...league,season:2025})).plan.targets.length,0);
    assert.equal((await api.open({...league,league_id:'other'})).plan.targets.length,0);
    assert.equal((await api.open({...league,_platform:'mfl'})).plan.targets.length,0);
    state.user='other';assert.throws(()=>api.save(league,previous,plan(1)),/changed/);
    assert.equal((await api.open(league)).plan.targets.length,0);
    state.user='me';assert.deepEqual(plain((await api.open(league)).plan),plan(4,0));
    assert.deepEqual(JSON.parse(data.get('od_fa_targets_v1_L')),plan(80));
    assert.equal(c.WR.WaiverPlans.list(league).length,0);
    state.user=null;assert.equal((await api.open(league)).plan.targets.length,0);
    delete c.S.user;await assert.rejects(()=>api.open(league),/changed/);
});
test('Authenticated existing plan, zero scenario and explicit empty cloud record are authoritative',async()=>{
    const {league,state,api}=setup();state.loggedIn=true;
    state.remote={...plan(0),startingBudget:0,revision:'a'};
    const existing=await api.open(league);
    assert.equal(existing.plan.startingBudget,0);assert.equal(existing.plan.targets[0].cost,0);
    assert.equal(state.writes,0);
    state.remote={...plan(),revision:'b'};
    const empty=await api.open(league);assert.equal(empty.plan.targets.length,0);
    assert.equal(state.writes,0);
    assert.throws(()=>api.save(league,existing,plan(3)),/changed/);
    const done=await api.save(league,empty,plan(null,0)).done;
    assert.equal(done.status,'saved');assert.equal(state.writes,1);assert.equal(state.remote.targets[1].cost,0);
});

test('No stale account can resolve a late read or overwrite saved targets',async()=>{
    const {OD,api,state,league,data}=setup();state.loggedIn=true;
    const gate=deferred();OD.loadTargets=()=>gate.promise;
    const started=api.open(league);state.user='second';
    gate.resolve({...plan(77),revision:'only-first'});
    await assert.rejects(()=>started,/changed/);assert.equal(data.size,0);assert.equal(state.writes,0);
});
test('A later edit during an account save wins locally and in the account without clobbering other tabs',async()=>{
    const {api,OD,league,state}=setup();state.loggedIn=true;
    const put=OD.saveTargets;const gate=deferred();
    OD.saveTargets=async(...args)=>{await gate.promise;return put(...args);};
    const base=await api.open(league);
    const one=api.save(league,base,plan(1));
    await tick();
    const two=api.save(league,one.initial,plan(12));
    const three=api.save(league,two.initial,plan(123));
    assert.throws(()=>api.save(league,base,plan(8)),/changed/);
    gate.resolve();
    await Promise.all([one.done,two.done,three.done]);
    assert.equal(state.remote.targets[0].cost,123);assert.equal(state.writes,2);
    assert.equal((await api.open(league)).plan.targets[0].cost,123);
});
test('Offline changes never replace an unseen plan. Conflicts keep both versions until an explicit decision',async()=>{
    const {api,OD,league,state}=setup();state.loggedIn=true;
    const get=OD.loadTargets;OD.loadTargets=async()=>{throw Error('network');};
    const unavailable=await api.open(league);
    assert.equal(unavailable.status,'offline');
    const device=await api.save(league,unavailable,plan(27)).done;
    assert.equal(device.status,'offline');assert.equal(state.writes,0);
    state.remote={...plan(40),revision:'server'};OD.loadTargets=get;
    const both=await api.open(league);
    assert.equal(both.status,'conflict');assert.equal(both.plan.targets[0].cost,27);
    assert.equal(both.other.plan.targets[0].cost,40);assert.equal(state.writes,0);
    const chosen=await api.save(league,both,both.plan).done;
    assert.equal(chosen.status,'saved');assert.equal(state.remote.targets[0].cost,27);
    state.remote={...plan(43),revision:'newer'};
    const second=await api.save(league,chosen,plan(33)).done;
    assert.equal(second.status,'conflict');assert.equal(state.remote.targets[0].cost,43);
    assert.equal(second.plan.targets[0].cost,33);
});
test('An offline first edit is retained after an empty account reconnects',async()=>{
    const {api,league,state}=setup();
    await api.save(league,await api.open(league),plan(17)).done;state.loggedIn=true;
    const later=await api.open(league);assert.equal(later.status,'pending');
    assert.equal(later.plan.targets[0].cost,17);
    assert.equal((await api.save(league,later,later.plan).done).status,'saved');
    assert.equal(state.remote.targets[0].cost,17);
});
test('Corrupt local entries and quota failures are visible, with no accidental writes',async()=>{
    const {api,state,data,c,league}=setup();
    data.set(api.scope(league),'{');
    await assert.rejects(()=>api.open(league));
    data.clear();const next=await api.open(league);c.localStorage.setItem=()=>{throw Error('quota');};
    assert.throws(()=>api.save(league,next,plan(99)),/quota/);assert.equal(state.writes,0);
});
test('The deployed account adapter filters both owner and league and rejects stale updates',async()=>{
    const {OD,c}=setup();const calls=[];let uid='me';let received=null;
    const table={from(k){calls.push(k);return this;},select(v){calls.push('select '+v);return this;},
        eq(k,v){calls.push(k+'='+v);return this;},insert(row){calls.push('insert '+row.user_id+'/'+row.league_id);return this;},
        update(){calls.push('update');return this;},maybeSingle(){return Promise.resolve({data:received});}};
    Object.assign(c,{getOwnerIdentity:()=>({userId:uid,username:null}),getSessionToken:()=>uid+'-token',isConfigured:()=>true,
        getClient:()=>table,ownerCols:o=>({user_id:o.userId}),applyOwnerFilter:(q,o)=>q.eq('user_id',o.userId)});
    const sourceText=source('reconai-shared/supabase-client.js');
    vm.runInContext(sourceText.slice(sourceText.indexOf('function faTargetSession'),sourceText.indexOf('// DIRECT MESSAGES')),c);
    assert.equal(await OD.loadTargets('L','account:me'),null);
    assert(calls.includes('user_id=me') && calls.includes('league_id=L'));
    await assert.rejects(()=>OD.loadTargets('L','account:other'),/changed/);
    received={updated_at:'v1'};
    assert.equal(await OD.saveTargets('L','account:me',plan(0),null),'v1');
    assert(calls.includes('insert me/L'));
    received=null;
    await assert.rejects(()=>OD.saveTargets('L','account:me',plan(1),'v1'),err=>err.code==='PLAN_CHANGED');
    assert(calls.includes('updated_at=v1') && calls.includes('update'));
    const pending=OD.loadTargets('L','account:me');uid='other';await assert.rejects(()=>pending,/changed/);
});
test('History for an earlier season waits for all weeks and does not accept an omitted week',async()=>{
    const {c}=setup();const weeks=[];c.S.nflState={season:2026,week:7,season_type:'regular'};
    c.fetchTransactions=async(lid,w)=>{weeks.push(w);if(w===16)throw Error('offline');return [];};
    vm.runInContext(source('js/shared/txn-store.js'),c);
    await assert.rejects(()=>c.WrTxns.fetchLeagueTxns('L',{requireComplete:true,season:2025}),err=>err.code==='ACTIVITY_UNAVAILABLE');
    assert.equal(weeks.length,19);assert(weeks.includes(18));
    weeks.length=0;await c.WrTxns.fetchLeagueTxns('L',{requireComplete:true,season:2026});assert.equal(weeks.length,8);
});

test('Version zero cannot replace a plan loaded from another device, even before a storage event',async()=>{
    const {api,league,state,data}=setup();state.loggedIn=true;
    const unseen=await api.open(league);
    state.remote={...plan(32),revision:'server'};
    const current=await api.open(league);
    assert.equal(unseen.version,0);
    assert(current.version>0);
    assert.throws(()=>api.save(league,unseen,plan(9)),/changed/);
    const key=api.scope(league);
    data.set(key,JSON.stringify({plan:plan(4),version:current.version,revision:'server2'}));
    assert.throws(()=>api.save(league,current,plan(9)),/changed/);
    data.clear();assert.throws(()=>api.save(league,current,plan(9)),/changed/);
    assert.equal(state.writes,0);
});
test('Review retires on replacement, removal, changed bid or account',async()=>{
    const {c,api,state,league}=setup();
    const request={pid:'1',plannerId:'1',bid:0,scope:c.WR.WaiverPlans.scope(league)};
    const valid=()=>api.matches(league,request);
    let r=await api.open(league);
    for(const [cost,expected] of [[0,true],[null,false],[12,false],[0,true]]) {
        r=await api.save(league,r,plan(cost)).done;
        assert.equal(valid(),expected);
    }
    state.user='other';assert(!valid());state.user='me';
    await api.save(league,r,plan()).done;
    assert(!valid());
});
