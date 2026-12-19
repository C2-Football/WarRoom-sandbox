'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {resolve} = require('node:path');
const babel = require('@babel/standalone');

const source = file => fs.readFileSync(resolve(__dirname,'..',file),'utf8');
const part = (file,start,end) => {
    const raw = source(file), from = raw.indexOf(start), to = raw.indexOf(end,from + start.length);
    assert.ok(from >= 0 && to > from, 'Missing production section in '+file+' '+start);
    return raw.slice(from,to);
};
const trade = 'js/trade-calc.js', draft = 'draft-war-room/index.html';
const pipeline = new vm.Script(part(trade,'function tcReadNotes(', 'window.WrTradePipeline =')
    + part(trade,'window.WrTradePipeline =','})();') + '})();');
const registry = new vm.Script(part('js/core.js','const WR_KEYS = {','window.App.WrIDB ='));
const controls = new vm.Script(part('js/components/wr-primitives.js','function readTradeIdea(', '// ── ClampedRead'));
const portfolio = new vm.Script(part('js/tabs/global-view.js','function buildEmpireGrudges(', '// buildEmpireRolodex'));
const js = code => babel.transform(code,{presets:['react']}).code;
const plain = item => JSON.parse(JSON.stringify(item));
const h = (type, props, ...children) => ({type, props:props || {}, children:children.flat(Infinity)});
const walk = item => item?.type ? [item,...item.children.flatMap(walk)] : [];
const original = {id:'1234567891011121314',season:'2026',_platform:'sleeper'};
const deferred = () => {
    let resolve;
    const promise = new Promise(r => {resolve=r;});
    return {promise, resolve};
};

function fixture({cloud=false, league={...original}} = {}) {
    const store = new Map(), reads = [], writes = [], listeners = new Map(), records = new Map(), queries = [];
    let quota = false;
    const fake = {
        async find(filters) { return records.get(JSON.stringify(filters)) || null; },
        from(table) {
            const filters = {};
            return {
                select() { return this; },
                eq(name, value) { filters[name]=value; return this; },
                async maybeSingle() {
                    queries.push({table,filters});
                    return {data:await fake.find(filters)};
                },
                async upsert(data, options) {
                    queries.push({table,data,options});
                    if (table === 'owner_dna') {
                        const index = data.user_id ? {user_id:data.user_id} : {username:data.username};
                        records.set(JSON.stringify({...index,league_id:data.league_id}),{dna_map:plain(data.dna_map)});
                    }
                    return {error:null};
                },
            };
        },
    };
    const ctx = vm.createContext({
        URL, URLSearchParams, atob, console:{warn(){},log(){},error(){}},
        localStorage:{
            getItem(key) { reads.push(key); return store.get(key) ?? null; },
            setItem(key,value) { if (quota) throw Error('Quota'); writes.push(key); store.set(key,value); },
            removeItem(key) { store.delete(key); },
        },
        location:{hostname:'sandbox.invalid',pathname:'/WarRoom-sandbox/draft-war-room/index.html',search:'',hash:''},
        document:{ querySelector:() => null, getElementById:() => null, addEventListener(){} },
        addEventListener(name,handler) { if (!listeners.has(name)) listeners.set(name,new Set()); listeners.get(name).add(handler); },
        removeEventListener(name,handler) { listeners.get(name)?.delete(handler); },
        dispatchEvent(event) { listeners.get(event.type)?.forEach(fn => fn(event)); },
        CustomEvent:class { constructor(type,init){this.type=type;this.detail=init.detail;} },
        React:{useState:initial=>[initial,()=>{}],useEffect(){}},
        setInterval(){}, setTimeout(){}, wrLog(){}, h,
        S:{ platform:league._platform,currentLeagueId:league.id,season:league.season,leagues:[league] },
        supabase:cloud ? {createClient:() => fake} : undefined,
    });
    ctx.window=ctx;
    function account(id) {
        if (!id) store.delete('fw_session_v1');
        else store.set('fw_session_v1',JSON.stringify({token:'session-'+id,user:{id}}));
    }
    account('alpha');
    for (const file of ['js/shared/entry-intent.js','reconai-shared/app-config.js','reconai-shared/trade-engine.js','reconai-shared/supabase-client.js',
        'draft-war-room/supabase-draft-client.js','js/shared/account-storage.js']) {
        vm.runInContext(source(file),ctx,{filename:file});
    }
    for (const script of [registry,pipeline,controls,portfolio]) script.runInContext(ctx);
    (ctx.WR=ctx.WR || {}).readTradeIdea=ctx.readTradeIdea;
    ctx.WR.openQuoteKey=ctx.openQuoteKey;
    const key = (kind, scope=league) => ctx.OD.leagueNoteKey(kind,scope.id,scope);
    return {ctx,account,league,id:league.id,key,od:ctx.OD,store,reads,writes,queries,records,fake,quota:flag=>{quota=flag;}};
}

test('Local note keys never read, migrate or overwrite old unassigned data', async () => {
    const f=fixture();
    const ambiguous=['od_owner_dna_v1_', 'od_grudges_v1_', 'wr_saved_trades_'].map(name => name+f.id);
    for (const key of ambiguous) f.store.set(key,'[{"private":"unknown"}]');
    const keys=['dna','grudges','saved'].map(kind=>f.key(kind));
    assert.equal(new Set(keys).size,3);
    assert.equal(f.ctx.App.WR_KEYS.SAVED_TRADES(f.id),keys[2]);
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{});
    assert.deepEqual(plain(f.ctx.buildEmpireGrudges([f.league])),[]);
    assert.equal(await f.od.saveDNA(f.id,{rival:'NONE'}),true);
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{rival:'NONE'});
    assert.equal(f.ctx.WrTradePipeline.append(f.id,{id:'one'}).length,1);
    for (const key of ambiguous) {
        assert.equal(f.store.get(key),'[{"private":"unknown"}]');
        assert.ok(!f.reads.includes(key) && !f.writes.includes(key));
    }
    for (const field of ['id','season','_platform']) {
        const next={...f.league,[field]:({id:'123',season:'2025',_platform:'mfl'})[field]};
        assert.notEqual(f.key('saved',next),keys[2]);
        assert.deepEqual(plain(await f.od.loadDNA(next.id,next)),{});
    }
    assert.equal(f.od.leagueNoteKey('dna','other',f.league),null);
    assert.equal(f.od.leagueNoteKey('dna',f.id,{...f.league,season:'invalid'}),null);
    f.account('beta');
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{});
    assert.notEqual(f.key('saved'),keys[2]);
    await f.od.saveDNA(f.id,{rival:'FLEECER'});
    f.account('alpha');
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{rival:'NONE'});
});

test('An anonymous name or franchise number grants no note scope. Stable Sleeper IDs and signed legacy users stay separate', async () => {
    const f=fixture();
    f.account(null);
    f.store.set('od_auth_v1',JSON.stringify({sleeperUsername:'owner'}));
    assert.equal(f.key('saved'),null);
    assert.equal(await f.od.saveDNA(f.id,{rival:'NONE'}),false);
    assert.equal(f.ctx.WrTradePipeline.append(f.id,{id:'one'}),null);
    assert.ok(!f.writes.includes(null) && !f.writes.includes('null'));
    f.ctx.S.user={user_id:'123',username:'Owner'};
    const a=f.key('saved');
    assert.ok(a);
    f.ctx.S.user.user_id='124';
    assert.notEqual(f.key('saved'),a);
    f.ctx.S.user.username='other';
    assert.equal(f.key('saved'),null);
    f.ctx.S.platform='mfl';
    assert.equal(f.key('saved'),null);
    f.ctx.S.user=null;
    f.store.set('od_session_v1',JSON.stringify({token:'legacy',expiresAt:'2099-01-01T00:00:00Z'}));
    assert.ok(f.key('saved') && f.key('saved') !== a);
    f.ctx.App.AccountSession.isCurrent=()=>false;
    assert.equal(f.key('saved'),null);
});

test('Expired account credentials fail closed and an OAuth-only identity cannot query remembered Sleeper rows', async () => {
    const f=fixture({cloud:true});
    const token = payload => 'test.' + btoa(JSON.stringify(payload)) + '.fixture';
    f.store.set('fw_session_v1',JSON.stringify({token:token({exp:1}),user:{id:'alpha'}}));
    assert.equal(f.key('dna'), null);
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{});
    f.store.set('fw_session_v1',JSON.stringify({token:token({sub:'oauth-id'})}));
    f.store.set('od_auth_v1',JSON.stringify({sleeperUsername:'unrelated'}));
    assert.ok(f.key('dna'));
    assert.equal(await f.od.saveDNA(f.id,{rival:'NONE'}), true);
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{rival:'NONE'});
    assert.equal(f.queries.length,0);
});

test('Account-authenticated cloud reads preserve manual NONE and unrelated reads on edit', async () => {
    const f=fixture({cloud:true});
    const row=JSON.stringify({user_id:'alpha',league_id:f.id});
    f.records.set(row,{dna_map:{owner:'NONE',partner:'DOMINATOR'}});
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{owner:'NONE',partner:'DOMINATOR'});
    assert.equal(await f.od.saveDNA(f.id,{partner:'ACCEPTOR'}),true);
    assert.deepEqual(f.records.get(row).dna_map,{owner:'NONE',partner:'ACCEPTOR'});
    const write=f.queries.at(-1);
    assert.equal(write.table,'owner_dna');
    assert.equal(write.options.onConflict,'user_id,league_id');
    assert.equal(Object.hasOwn(write.data,'username'),false);
    assert.equal(write.data.user_id,'alpha');
    f.account('beta');
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{});
    assert.equal(f.queries.at(-1).filters.user_id,'beta');
    f.account('alpha');
    assert.deepEqual(plain(await f.ctx.SupabaseDraftClient.preloadDNAFromSupabase(f.league)),{owner:'NONE',partner:'ACCEPTOR'});
});

test('Legacy signed rows preserve their own remote filter. Reusable provider IDs include the year', async () => {
    const f=fixture({cloud:true});
    f.account(null);
    f.store.set('od_auth_v1',JSON.stringify({sleeperUsername:'manager'}));
    f.store.set('od_session_v1',JSON.stringify({token:'legacy',expiresAt:'2099-01-01T00:00:00Z'}));
    await f.od.saveDNA(f.id,{partner:'STALWART'},f.league);
    assert.equal(f.queries.at(-1).data.username,'manager');
    assert.equal(f.queries.at(-1).options.onConflict,'username,league_id');
    const next={id:'555',_platform:'mfl',season:2026};
    await f.od.saveDNA(next.id,{partner:'FLEECER'},next);
    assert.equal(f.queries.at(-1).data.league_id,'mfl:555:2026');
    assert.deepEqual(plain(await f.od.loadDNA(next.id,{...next,season:2025})),{});
    await f.od.loadDNA('mfl_555_2026',{...next,id:'mfl_555_2026'});
    assert.equal(f.queries.at(-1).filters.league_id,'mfl_555_2026');
});

test('Late read and write responses never expose or store another account’s profile, including draft previews', async () => {
    for (const op of ['read','draft','save']) {
        const f=fixture({cloud:true}), wait=deferred();
        const old=f.key('dna');
        f.fake.find=() => wait.promise;
        const pending=op==='read' ? f.od.loadDNA(f.id) : op==='draft'
            ? f.ctx.SupabaseDraftClient.preloadDNAFromSupabase(f.league) : f.od.saveDNA(f.id,{partner:'NONE'});
        await new Promise(setImmediate);
        assert.equal(f.queries[0].filters.user_id,'alpha');
        f.account('beta');
        wait.resolve({dna_map:{partner:'STALWART'}});
        assert.deepEqual(plain(await pending),op === 'save' ? false : {});
        assert.ok(!f.store.has(f.key('dna')));
        assert.equal(f.queries.filter(q=>q.data).length,0);
        assert.ok(!f.store.get(old)?.includes('STALWART'));
    }
});

test('In-flight cloud reads cannot undo completed edits. Concurrent saves keep both manual selections', async () => {
    const f=fixture({cloud:true}), wait=deferred();
    const originalFind=f.fake.find;
    f.fake.find=() => wait.promise;
    const late=f.od.loadDNA(f.id);
    await new Promise(setImmediate);
    f.fake.find=originalFind;
    await Promise.all([f.od.saveDNA(f.id,{a:'STALWART'}),f.od.saveDNA(f.id,{b:'NONE'})]);
    wait.resolve({dna_map:{a:'DESPERATE'}});
    assert.deepEqual(plain(await late),{a:'STALWART',b:'NONE'});
    assert.deepEqual(plain(await f.od.loadDNA(f.id)),{a:'STALWART',b:'NONE'});
    assert.equal(f.queries.filter(q=>q.data).length,2);
});

test('A cloud read opened during a save cannot replay the pre-save selection', async () => {
    const f=fixture({cloud:true}), first=deferred(), second=deferred();
    f.fake.find=() => first.promise;
    const saving=f.od.saveDNA(f.id,{a:'STALWART'});
    await new Promise(setImmediate);
    f.fake.find=() => second.promise;
    const loading=f.od.loadDNA(f.id);
    first.resolve({dna_map:{a:'NONE',b:'FLEECER'}});
    assert.equal(await saving,true);
    second.resolve({dna_map:{a:'NONE',b:'FLEECER'}});
    assert.deepEqual(plain(await loading),{a:'STALWART',b:'FLEECER'});
    assert.deepEqual(JSON.parse(f.store.get(f.key('dna'))).map,{a:'STALWART',b:'FLEECER'});
});

test('Alex uses the same scoped pipeline before and after the deferred Builder loads', () => {
    const f=fixture();
    const P=f.ctx.WrTradePipeline;
    const render = (price=11) => walk(f.ctx.TradeIdeaCard({
        leagueId:f.id,tradeCard:{target:'Rival',yourSide:[{name:'A',dhq:9}],theirSide:[{name:'B',dhq:price}]},
    })).find(el=>el.children.includes('Save') || el.children.includes('Saved'));
    vm.runInContext('window.WrTradePipeline=undefined', f.ctx);
    const stale=render();
    assert.equal(stale.props.disabled,false);
    stale.props.onClick();
    stale.props.onClick();
    assert.equal(render().props.disabled,true);
    assert.ok(render().children.includes('Saved'));
    const key=f.key('saved');
    assert.equal(JSON.parse(f.store.get(key))[0].target,'Rival');
    f.account('beta');
    stale.props.onClick();
    assert.ok(!f.store.has(f.key('saved')));
    f.ctx.WrTradePipeline=P;
    const current=render();
    current.props.onClick();
    assert.equal(JSON.parse(f.store.get(f.key('saved')))[0].source,'alex-chat');
    f.account('alpha');
    current.props.onClick();
    assert.equal(JSON.parse(f.store.get(key)).length,1);
    assert.equal(P.append(f.id,{id:'bad'},f.key('dna')),null);
    assert.ok(render().children.includes('Saved'));
    const changed=render(12);
    changed.props.onClick();
    changed.props.onClick();
    const saved=JSON.parse(f.store.get(key));
    assert.deepEqual(saved.map(r => r.source),['alex-chat','alex-chat']);
    for (let i=0;i<61;i++) P.append(f.id,P.fromDeal({id:'deal'+i}));
    const capped=JSON.parse(f.store.get(key));
    assert.equal(capped.length,60);
    assert.equal(capped[0].id,'deal60');
    f.quota(true);
    assert.equal(P.append(f.id,P.fromDeal({id:'no-write'})),null);
    assert.equal(JSON.parse(f.store.get(key))[0].id,'deal60');
    f.account(null);
    assert.equal(render().props.disabled,true);
});

test('Saved, owner-read and grudge state fail closed during account and season changes', () => {
    const f=fixture(), c=f.ctx;
    const privatePart=part(trade,'const ownerScoutingScope =','const seasonalEnabled =');
    const savePart=part(trade,'function persistSavedDeals(','// Fetch/refresh the ledger');
    const storePart=part(trade,'const WR_KEYS = window.App?.WR_KEYS','// Trade Log ledger raw fallback:');
    const grudgeTypes={REJECTED:{cat:'rejected'},ACCEPTED_FAIR:{cat:'accepted'}};
    Object.assign(c,{currentLeague:f.league,leagueId:f.id,myAssessment:{ownerId:'me'},GRUDGE_TYPES:grudgeTypes,
        useRef:value=>({current:value}),useState:()=>[{},state=>{c.deals=state;}],useEffect:fn=>{c.cleanup=fn();},
        setPhLogRowId(){},setDealHqNotice:notice=>{c.notice=notice;},setGrudgeState:state=>{c.outcomes=state;},
        grudgeState:{key:'wrong-owner',rows:[{type:'REJECTED'}]},
    });
    const logic='(function(){'+privatePart+storePart+savePart+
        'return {saveDeal,updatePipelineRow,removeSavedDeal,logDealOutcome,grudges,savedDeals};})()';
    const ui=vm.runInContext(logic,c);
    assert.equal(ui.grudges.length,0);
    assert.equal(ui.savedDeals.length,0);
    const deal={id:'a',partnerOwnerId:'rival',partnerName:'Other'};
    ui.saveDeal(deal);
    assert.equal(c.notice,'Trade saved');
    assert.equal(c.deals.rows[0].id,'a');
    assert.equal(c.deals.key,f.key('saved'));
    ui.logDealOutcome(c.deals.rows[0],'REJECTED');
    assert.equal(c.outcomes.key,f.key('grudges'));
    assert.equal(c.outcomes.rows.length,1);
    assert.equal(c.deals.rows[0].status,'rejected');
    ui.logDealOutcome(c.deals.rows[0],'ACCEPTED_FAIR');
    assert.equal(c.outcomes.rows.length,1,'An outcome correction replaces the previous signal');
    assert.equal(c.outcomes.rows[0].type,'ACCEPTED_FAIR');
    assert.equal(c.buildEmpireGrudges([f.league,f.league]).length,1);
    assert.equal(c.buildEmpireGrudges([{...f.league,season:'2025'}]).length,0);
    const originalRow=c.deals.rows[0];
    f.account('beta');
    assert.equal(ui.updatePipelineRow('a',{notes:'stale'}),false);
    assert.equal(ui.removeSavedDeal('a'),false);
    ui.logDealOutcome(originalRow,'REJECTED');
    ui.saveDeal(deal);
    assert.equal(c.notice,'Trade could not be saved.');
    assert.ok(!f.store.has(f.key('saved')) && !f.store.has(f.key('grudges')));
    assert.equal(c.buildEmpireGrudges([f.league]).length,0);
    c.cleanup();
    f.account('alpha');
    assert.equal(ui.removeSavedDeal('a'),false,'Unmounted controls cannot mutate this account');
    assert.equal(JSON.parse(f.store.get(f.key('saved')))[0].status,'accepted');
});

test('Draft helpers share HQ identity, keep the historical board contract and omit mock reasons from autosave', async () => {
    const f=fixture({cloud:true});
    const html=source(draft), client=source('draft-war-room/supabase-draft-client.js');
    assert.match(html,/WRShared\.loadMany\(\['app-config\.js', \['supabase-client\.js',/);
    assert.doesNotMatch(html,/supabase-config\.js/);
    assert.doesNotMatch(client,/function (?:getSessionToken|getCurrentUsername)|let _supabase/);
    for (const method of ['saveDraftBoard','loadDraftBoardBySleeperDraftId','loadDraftBoardsByUsername',
        'deleteDraftBoard','getMockDraftProspects','preloadDNAFromSupabase']) assert.equal(typeof f.ctx.SupabaseDraftClient[method],'function');
    const board=part(draft,'    const { useState, useEffect } = React;','  </script>');
    f.ctx.React={createElement:h};
    f.ctx.dhqForwarding=true;
    vm.runInContext(js(board),f.ctx);
    const boardApi=f.ctx.SupabaseDraftClient;
    const historical={picks:{'1.01':'real','1.02':{isMock:true,reason:'personal'}}};
    f.fake.find=()=>historical;
    const restored=await boardApi.loadDraftBoardBySleeperDraftId('real-draft');
    assert.deepEqual(plain(restored.data.picks),{'1.01':'real'});
    assert.equal(historical.picks['1.02'].reason,'personal');
    assert.ok((await boardApi.saveDraftBoard(historical)).error);
    assert.equal(f.queries.length,1,'A simulation cannot write a draft board');
    const visible=part(draft,'      const draftPicks = mockResults','      const [mockCurrentPick');
    const auto=part(draft,'      // ---- Supabase: auto-save','      const generateDraftOrder');
    const calls=[];
    f.ctx.SupabaseDraftClient.saveDraftBoard=async row => {calls.push(row);return {error:null};};
    const real={'1.01':'p'};
    for (const [mock, restored] of [[{},true],[historical.picks,true],[null,true],[null,false]]) {
        let timer, destination;
        const env = {useEffect:fn=>fn(),window:f.ctx,clearTimeout(){},setTimeout:fn=>{timer=fn;},
            mockResults:mock && [{player:'In progress'}],mockPicks:mock,boardPicks:real,
            setMockPicks:()=>{destination='mock';},setBoardPicks:()=>{destination='real';},
            restoredBoard:{current:restored ? real : {}},autoSaveTimerRef:{},isRestoringRef:{current:false},getBoardKey:()=>'draft',
            selectedLeague:f.league,sleeperUsername:'manager',draftYear:'2026',numTeams:10,numRounds:3,draftType:'snake'};
        vm.runInNewContext(visible + 'setDraftPicks({});' + auto,env);
        assert.equal(destination,mock ? 'mock':'real');
        if (timer) await timer();
    }
    assert.equal(calls.length,1);
    assert.equal(calls[0].sleeperDraftId,'draft');
    assert.equal(calls[0].picks['1.01'],'p');
});

test('Draft scouting and mock prompts use only the current league, year and connected viewer', async () => {
    const f=fixture();
    const profile=part(draft,'      const [profiles, setProfiles]','      const [loading, setLoading]');
    const env={window:f.ctx,entry:{username:()=> 'manager'},sleeperUsername:'manager',sleeperUserId:'viewer',
        selectedLeague:{...f.league,viewer:'viewer'},leagueSeason:'2026',profiles:null,
        useState:()=>[env.saved, value=>{env.saved=value;}],useEffect:fn=>{env.cleanup=fn();}};
    const render=()=>vm.runInNewContext('(function(){'+profile+'return {key:profileKey,read:ownerProfiles};})()',env);
    await f.od.saveDNA(f.id,{rival:'DOMINATOR'});
    render();
    await new Promise(setImmediate);
    const ready=render();
    assert.equal(ready.read().rival,'DOMINATOR');
    f.account('beta');
    assert.deepEqual(plain(ready.read()),{});
    env.leagueSeason='2025';
    assert.equal(render().key,null);
    env.leagueSeason='2026';
    env.sleeperUsername='other';
    assert.equal(render().key,null);
    assert.equal((source(draft).match(/const ownerDnaMap = ownerProfiles\(\)/g)||[]).length,2);
});

test('Only the shared scoped helper owns manual profile and pipeline keys', () => {
    for (const file of [trade,draft,'draft-war-room/supabase-draft-client.js','js/components/wr-primitives.js',
        'js/core.js','js/tabs/global-view.js','trade-calculator.html','reconai-shared/supabase-client.js']) {
        assert.doesNotMatch(source(file),/od_owner_dna_v1_|od_grudges_v1_|wr_saved_trades_/,file);
    }
});

test('Alex quotes only balanced, priced assets and preserves ambiguous old notes ungraded', () => {
    const f=fixture(), {ctx}=f, P=ctx.WrTradePipeline;
    const card=(a,b=4150)=>({target:'Rival',yourSide:[{name:'A',dhq:a}],theirSide:[{name:'B',dhq:b}],sleeperDM:'deal?'});
    const render=tradeCard=>walk(ctx.TradeIdeaCard({leagueId:f.id,tradeCard}));
    const unpriced=[...['',undefined,null,'4.1','4e2',NaN,Infinity,false,0,-5,Number.MAX_SAFE_INTEGER+1].map(v=>card(v)),
        {...card(200),theirSide:[]},{...card(200),theirSide:[{name:' a ',dhq:100}]},
        {...card(200),yourSide:[{name:'A',dhq:2},{name:'A',dhq:5}]}];
    for (const invalid of unpriced) {
        const nodes=render(invalid);
        assert.ok(nodes.some(n=>n.children.includes('Incomplete trade price')));
        assert.ok(!nodes.some(n=>n.children.includes('Copy DM')));
        const button=nodes.find(n=>n.children.includes('Save'));
        assert.ok(button.props.disabled);
        button.props.onClick();
        assert.equal(P.fromAlexCard(invalid),null);
        const {rows}=P.normalizeAll([{...invalid,savedAt:'invalid date',notes:'Hold'}]);
        assert.equal(rows.length,1);
        assert.equal(rows[0].notes,'Hold');
        assert.equal(rows[0].snapshot.grade,null);
        assert.equal(rows[0].snapshot.userGain,null);
        assert.equal(rows[0].snapshot.totals.give.total,null);
        assert.equal(P.normalizeAll(rows).changed,false);
    }
    assert.ok(!f.store.has(f.key('saved')));
    for (const [amount,grade] of [[75,'D'],[85,'C'],[95,'B'],[105,'B+'],[115,'A'],[130,'A+']]) {
        const quote=card('100',String(amount));
        assert.equal(P.fromAlexCard(quote).snapshot.grade,grade);
        assert.ok(render(quote).some(n=>n.children.some(t=>typeof t==='string' && t.startsWith('Value grade '+grade+' ·'))));
    }
    const old=P.fromAlexCard(card(100));
    old.snapshot.givePlayers[0].value=0;
    const held=P.normalizeAll([old]);
    assert.equal(held.changed,true);
    assert.equal(held.rows[0].snapshot.grade,null);
    assert.equal(held.rows[0].snapshot.userGain,null);
    assert.equal(P.normalizeAll(held.rows).changed,false);
    ctx.App.LeagueSkin={decisionAccess:()=>({canTrade:false})};
    const actions=render(card(15)).filter(n=>n.type==='button');
    assert.equal(actions.length,2);
    assert.ok(actions.every(n=>n.props.disabled));
    actions.forEach(n=>n.props.onClick());
    assert.ok(!f.store.has(f.key('saved')));
});

test('A second save with the same price and reordered assets is idempotent until the prior offer closes',()=>{
    const f=fixture(),p=f.ctx.WrTradePipeline;
    const quote={target:'Club 1',yourSide:[{name:'A',dhq:30},{name:'B',dhq:70}],theirSide:[{name:'C',dhq:100}]};
    const write=()=>p.append(f.id,p.fromAlexCard(quote));
    const first=write();
    assert.equal(first.length,1);
    quote.yourSide.reverse();
    quote.target='  club    1 ';
    assert.equal(write().length,1);
    const saved=write();
    saved[0].status='accepted';
    f.store.set(f.key('saved'),JSON.stringify(saved));
    assert.equal(write().length,2);
    quote.target='Club 2';
    assert.equal(write().length,3);
    quote.theirSide[0].dhq=99;
    assert.equal(write().length,4);
    f.quota(true);
    quote.theirSide[0].dhq=101;
    assert.equal(write(),null);
    assert.equal(JSON.parse(f.store.get(f.key('saved'))).length,4);
});
