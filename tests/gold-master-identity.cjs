'use strict';
// Controlled provider payloads, no platform account or network.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const { fixture } = require('./helpers/value-monitor-inputs.cjs');

function browser(store = new Map()) {
  const f = fixture('dynasty');
  const events=[], warnings=[];
  const state = { platform:'sleeper', currentLeagueId:'L', season:2026, currentWeek:8, myUserId:'u1', myRosterId:1,
    leagues:[f.league], players:f.players, rosters:f.rosters, nflState:f.nflState };
  f.rosters.forEach(r=>{r.owner_id='u'+r.roster_id;});
  f.league.rosters=f.rosters;
  f.league.settings.draft_rounds=4;
  const root = {
    App:{S:state,ValueEngineVersion:'controls-1'}, S:state, performance, URL, URLSearchParams, setTimeout, clearTimeout, fetch:f.fetcher,
    localStorage:{ getItem:k=>store.get(k)??null, setItem:(k,v)=>store.set(k,String(v)), removeItem:k=>store.delete(k) },
    account:'account1', OD:{getCurrentUserId:()=>root.account}, isSandbox:()=>true, events, warnings, store, f,
    console:{log(){},warn:(...args)=>warnings.push(args.join(' ')),error:(...args)=>warnings.push(args.join(' '))},
    CustomEvent:function(name){this.type=name;}, dispatchEvent:e=>events.push(e.type), DhqEvents:{emit:e=>events.push(e)}
  };
  root.window=root;
  vm.createContext(root);
  const files = ['constants','utils','storage','platform-provider','sleeper-api','mfl-api','espn-api','yahoo-api',
    'dhq-core','pick-value-model','intelligence-context','dhq-providers','dhq-engine'].map(k=>'reconai-shared/'+k+'.js');
  for (const file of [...files,'js/shared/league-history.js','js/shared/achievements.js']) {
    vm.runInContext(fs.readFileSync(file,'utf8'),root,{filename:file});
  }
  return root;
}

function identity() {
  const b=browser();
  const db={ A:{full_name:'Jordan Carter',team:'SEA',position:'DB'}, B:{full_name:'Jordan Carter',team:'DAL',position:'WR'} };
  const sources=[
    ['mfl',b.MFL,{id:'7',name:'Carter, Jordan',position:'WR',team:'BUF'}],
    ['espn',b.ESPN,{playerPoolEntry:{player:{id:7,fullName:'Jordan Carter',defaultPositionId:3,proTeamId:2}}}],
    ['yahoo',b.Yahoo,{_yahoo_id:7,full_name:'Jordan Carter',team:'BUF',position:'WR'}],
  ];
  for(const [id,api,row] of sources) {
    b.store.set(id+'_crosswalk_2026',JSON.stringify({_ts:Date.now(),map:{7:'A'}}));
    for(const reverse of [false,true]) {
      const entries = reverse?Object.entries(db).reverse():Object.entries(db);
      const catalog=Object.fromEntries(entries);
      assert.equal(api.buildCrosswalk(catalog,[row],2026)[7],'B');
      assert.equal(api.buildCrosswalk({...catalog,C:{...db.B,team:'ATL'}},[row],2026)[7],undefined);
      assert.equal(api.lookupSleeperPlayerId(7),id+'_7');
      assert.equal(api.buildCrosswalk({...catalog,C:{...db.B,team:'BUF'}},[row],2026)[7],'C');
      assert.equal(api.buildCrosswalk({...catalog,C:{...db.B,team:'BUF'},D:{...db.B,team:'BUF'}},[row],2026)[7],undefined);
      assert.equal(api.buildCrosswalk({...catalog,B:{...db.B,[id+'_id']:7},C:{...db.B,team:'BUF'}},[row],2026)[7],'B');
    }
    assert.equal(api.buildCrosswalk({},[row],2027)[7],undefined);
  }
  const cross=b.App.Platforms.playerCrosswalk;
  assert.equal(Object.keys(cross('mfl',db,[{name:'Jordan Carter',id:'1',position:'WR'},{name:'Jordan Carter',id:'2',position:'WR'}])).length,0);
  console.log('PASS GM10 MFL, ESPN and Yahoo input reversal, duplicate names, native IDs, mismatches and stale map rejection');
}

async function scope() {
  const b=browser(),{App:A,S,store}=b;
  store.set('dhq_leagueintel_v14',JSON.stringify({ts:Date.now(),leagueId:'L',data:{playerScores:{p1:1}}}));
  assert.equal(A.loadLICache(),false);
  const fresh=await A.loadLeagueIntel();
  assert(fresh,b.warnings.join('\n'));
  assert.equal(A.leagueIntelReady(),true);
  assert(fresh.playerScores.p1>0);
  assert.equal(fresh.dhqPickValueFn(2027,1,null),A.DraftRights.price({...fresh.pickModel,values:fresh.dhqPickValues,year:2027,round:1}));
  const reload=browser(store);
  assert.equal(reload.App.loadLICache(),true);
  const saved=reload.App.LI;
  assert.equal(saved.playerScores.p1,fresh.playerScores.p1);
  assert.equal(saved.dhqPickValueFn(2027,1,null),fresh.dhqPickValueFn(2027,1,null));
  const basis=A.leagueIntelScope(S);
  const reversed=structuredClone(S);
  reversed.leagues[0].scoring_settings=Object.fromEntries(Object.entries(reversed.leagues[0].scoring_settings).reverse());
  reversed.rosters.reverse(); reversed.rosters[0].players.reverse();
  assert.equal(A.leagueIntelScope(reversed),basis);
  for (const change of [s=>s.currentWeek++,s=>s.season--,s=>s.leagues[0].season--,s=>s.myUserId='other',s=>s.platform='mfl',
      s=>s.myRosterId=2,s=>s.horizon='rest-of-season',s=>s.modelVersion='v99',s=>s.leagues[0].scoring_settings.rec=77,
      s=>s.leagues[0].roster_positions.push('QB'),s=>s.leagues[0].settings.type=1,s=>s.rosters[0].players.pop(),s=>s.currentLeagueId='other']) {
    const next=structuredClone(S);change(next);b.S=A.S=next;
    assert.equal(A.leagueIntelReady(),false,String(change));
    assert.equal(A.loadLICache(),false,String(change));
  }
  b.S=A.S=S;
  b.account='account2';assert.equal(A.loadLICache(),false);assert.equal(A.leagueIntelReady(),false);
  b.account='account1';A.ValueEngineVersion='controls-2';assert.equal(A.loadLICache(),false);A.ValueEngineVersion='controls-1';
  const key=[...store.keys()].find(k=>k.startsWith('dhq_leagueintel_v15_'));
  const payload=JSON.parse(store.get(key));
  for (const mutate of [o=>o.version--,o=>delete o.data.pickModel,o=>o.data.season--,o=>delete o.data.season,
      o=>o.data._projectedYear=2028,o=>o.data._baseScoresBackup={},o=>o.data.pickModel.teams++,o=>o.data.pickModel.rounds--,o=>o.data.scoringScope='wrong',o=>o.ts+=1e9,
      o=>{o.ts-=3*3600*1000;o.data.builtAt=new Date(o.ts).toISOString();}]) {
    const copy=structuredClone(payload);mutate(copy);store.set(key,JSON.stringify(copy));assert.equal(A.loadLICache(),false);
  }
  const m=browser(),teams=12;
  m.S.rosters=Array.from({length:teams},(_,i)=>({roster_id:i+1,players:[]}));
  m.App.LI={sourceLeagueId:'L',season:2026,builtAt:new Date().toISOString(),scoringScope:m.App.leagueIntelScope(m.S),
    pickModel:{season:2026,teams,rounds:4},dhqPickValues:m.buildIndustryPickTable(teams,4),playerScores:{p1:4000}};
  m.App.LI_LOADED=true;
  assert.equal(m.App.saveLICache(),true);
  m.App.invalidateLeagueIntel();
  assert.equal(m.App.loadLICache(),true);
  assert.equal(m.App.LI.dhqPickValueFn(2027,1),5192);
  console.log('PASS GM10 actual engine build, reload, 12-team $5,192 pick restoration, identity, roster, rules, version, week, expiry and shape guards');
}

async function projection() {
  const b=browser(), {App:A,S,store}=b;
  const current=await A.loadLeagueIntel();
  const score=current.playerScores.p1;
  const source=fs.readFileSync('js/league-detail.js','utf8');
  const start=source.indexOf('        const liveScores =');
  const end=source.indexOf('        // handleTimeYearChange',start);
  assert(start>0 && end>start);
  S.playerStats={p1:{seasonAvg:11}};
  S.statsData={p1:{gp:12}};
  const before=JSON.stringify([...store]);
  const key=A.leagueIntelScope(S);
  let cleanup, displayed;
  Object.assign(b,{
    basePlayersData:S.players,currentLeague:S.leagues[0],currentSeason:2026,
    useEffect:fn=>{cleanup=fn();},projectPlayerValue:(_pid,value,_age,_pos,delta)=>value+delta,
    setStatsData:map=>{b._wrStatsData=map;},setPlayersData:map=>{A._playersCache=map;},
    setSeasonCtxData:fn=>{displayed=fn({});},setTimeLoading:()=>{},setTimeRecomputeTs:()=>{},setAnalyticsData:()=>{},
    fetchSeasonStats:async()=>({p1:{gp:4}}),calcFantasyPts:{observed:()=>({points:40,ppg:10})},
  });
  const select=year=>vm.runInContext('(()=>{const timeYear='+year+';'+source.slice(start,end)+'})()',b);
  const tick=()=>new Promise(resolve=>setImmediate(resolve));
  select(2028);await tick();
  assert.equal(displayed.season,'2028');assert.equal(displayed.playerStats.p1.seasonAvg,10);
  assert.equal(A.LI._projectedYear,2028);assert.equal(A.LI.playerScores.p1,score+2);
  assert.equal(current.playerScores.p1,score);assert.equal(current._projectedYear,undefined);
  assert.equal(S.playerStats.p1.seasonAvg,11);assert.equal(A.leagueIntelScope(S),key);
  assert.equal(A.saveLICache(),false);assert.equal(JSON.stringify([...store]),before);
  assert.equal((await A.loadLeagueIntelFor(S,()=>true)).playerScores.p1,score);
  cleanup();assert.equal(A.LI,current);assert.equal(A._playersCache,S.players);assert.equal(b._wrStatsData,S.statsData);
  select(2026);await tick();assert.equal(displayed.playerStats,S.playerStats);assert.equal(A.LI,current);cleanup();
  select(2025);await tick();assert.equal(A.LI.playerScores.p1,score-1);
  const newer={...current}; A.LI=newer;cleanup();assert.equal(A.LI,newer);
  let finish;
  b.fetchSeasonStats=()=>new Promise(resolve=>{finish=resolve;});
  select(2027);cleanup();finish({});await tick();assert.equal(A.LI,newer);
  select(2029);b.account='different';finish({});await tick();assert.equal(A.LI,newer);cleanup();
  console.log('PASS GM10 selected-year overlay, detached cache, return, unmount and stale response guards');
}

async function isolation() {
  const b=browser(),{App:A,S}=b;
  const fetcher=b.fetch; let resume;
  b.fetch=async url=>String(url).endsWith('/league/L')?new Promise(resolve=>{resume=()=>resolve(fetcher(url));}):fetcher(url);
  const delayed=A.loadLeagueIntel();
  assert.equal(typeof resume,'function');
  b.fetch=fetcher;
  S.myUserId='u2'; S.myRosterId=2;
  const correct=await A.loadLeagueIntel();
  assert(correct,b.warnings.join('\n'));
  assert.equal(A.LI,correct);resume();assert.equal(await delayed,null);
  assert.equal(A.LI,correct);
  const events=b.events.length;
  const other=structuredClone(S);
  other.myUserId='u3';other.leagues[0].scoring_settings.rec=3;
  b.pName=()=>{throw Error('Used active league player');};
  b.OD.recordValueSnapshot=()=>{throw Error('Portfolio wrote a snapshot');};
  const isolated=await A.loadLeagueIntelFor(other,()=>true);
  assert(isolated,b.warnings.join('\n'));assert.notEqual(isolated.scoringScope,correct.scoringScope);
  assert.equal(A.LI,correct);assert.equal(b.S,S);assert.equal(events,b.events.length);
  assert.equal(await A.loadLeagueIntelFor(other,()=>false),null);
  const stale=structuredClone(other);
  stale.myUserId='u4';b.fetch=async url=>String(url).endsWith('/league/L')?new Promise(resolve=>{resume=()=>resolve(fetcher(url));}):fetcher(url);
  let current=true;
  const during=A.loadLeagueIntelFor(stale,()=>current);current=false;resume();
  assert.equal(await during,null);assert.equal(A.LI,correct);
  console.log('PASS GM10 stale in-flight completion, independent portfolio build and cancellation, no active-state or event leakage');
}

async function history(historyFirst) {
  const b=browser(),{App:A,S,f,store,WrHistory:H}=b;
  const current={...f.league,rosters:f.rosters};
  Object.assign(current.rosters[0].settings,{wins:6,losses:3,ties:1});
  const original=b.fetch;
  b.fetch=async url=> {
    if (String(url).endsWith('/winners_bracket')) return new Response(JSON.stringify([{p:1,t1:1,t2:2,w:1,l:2,m:1,r:1}]));
    return original(url);
  };
  const legacy=JSON.stringify({chain:[1],draftPicks:[{}]});store.set('dhq_hist_L',legacy);
  H.upsertManualSeason('L',{season:2016,finishes:[{owner:'Legacy team',place:1,draftSlot:1}]});
  if(historyFirst) await H.load(current);
  await A.loadLeagueIntel();
  if(!historyFirst) await H.load(current);
  const stats=()=>b.WrAchievements.computeStats({currentLeague:current,myRoster:current.rosters[0]});
  assert.equal(stats().winPct,65);assert.equal(stats().seasons,1);
  assert.equal(stats().championships,1);
  assert.equal(store.get('dhq_hist_L'),legacy);
  const factsKey=[...store.keys()].find(k=>k.startsWith('dhq_hist_facts_v2_'));
  assert.equal(JSON.parse(store.get(factsKey)).chain[0].id,'L');
  assert.equal(JSON.parse(store.get('wr_history_v3_L')).recordVersion,3);
  const c=H.getCached('L');c.fetchedAt-=7*3600*1000;
  b.fetch=async url=>String(url).endsWith('/rosters')?{ok:false}:original(url);
  assert.equal(await H.load(current),c);
  assert.equal(stats().seasons,1);
  b.account='different';assert.equal(H.getCached('L'),null);assert.equal(stats().seasons,0);
  b.account='account1';assert.equal(H.getCached('L'),c);
  S.rosters[0].owner_id='replacement';
  assert.equal(H.getCached('L'),null);assert.equal(stats().championships,0);
  H.clear('L');assert.equal(H.getCached('L'),null);
  assert.equal(H.getManualSeasons('L').length,1);assert(store.has(factsKey));assert.equal(store.get('dhq_hist_L'),legacy);
  console.log('PASS GM10 '+(historyFirst?'owner-first':'facts-first')+' cache isolation, partial refresh, manual overlay, account and roster switch');
}

async function ageIsolation() {
  async function scores(age) {
    const b=browser();
    b.S.players.p5.age=age;
    const li=await b.App.loadLeagueIntel();
    assert(li,b.warnings.join('\n'));
    assert.equal(b.S.players.p5.age,age,'do not overwrite provider data');
    assert(Object.values(li.playerScores).every(Number.isFinite));
    assert.equal(Object.keys(li.playerScores).length,60);
    assert(li.playerScores.p1>1000,'one bad age must not collapse unrelated player scores');
    return {...li.playerScores};
  }
  const unknown=await scores(null);
  for(const value of [undefined,'unknown',' ',0,-1,'0',Infinity,'Infinity',true,{},[]]) {
    assert.deepEqual(await scores(value),unknown,'invalid ages follow the missing-age path');
  }
  assert.deepEqual(await scores('25'),await scores(25));
  console.log('PASS missing and malformed ages isolated across all 60 player scores');
}

(async()=>{identity();await ageIsolation();await scope();await projection();await isolation();await history(true);await history(false);})()
  .catch(e=>{console.error(e);process.exitCode=1;});
