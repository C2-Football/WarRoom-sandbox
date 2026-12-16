'use strict';
// GM09 exercises the actual app bridges and score engines in one offline session.
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm'), fs=require('node:fs');
const source=file=>fs.readFileSync(file,'utf8');
function setup() {
    const mine={owner_id:'u',roster_id:1,players:['q'],starters:['q'],settings:{waiver_budget_used:25}};
    const rival={owner_id:'v',roster_id:2,players:[],settings:{}};
    const league={league_id:'L',season:2026,settings:{waiver_budget:100,waiver_budget_min:0},rosters:[mine,rival],
        roster_positions:['QB'],total_rosters:2,scoring_settings:{pass_int:-2,pass_yd:.04}};
    const s={currentLeagueId:'L',season:2026,leagues:[league],currentWeek:8,nflState:{season:2026,week:8}};
    const c=vm.createContext({S:s,App:{Platforms:{register(){}}},console,DraftCC:{},myR:()=>mine});
    c.window=c;
    for(const file of ['reconai-shared/sleeper-api.js','js/shared/faab-policy.js','js/shared/startsit-engine.js',
        'js/shared/weekly-proj.js','js/shared/waiver-roster-read.js','js/shared/faab-engine.js','js/draft/trade-simulator.js'])
        vm.runInContext(source(file),c,{filename:file});
    function section(file,a,b) {
        const src=source(file),i=src.indexOf(a),j=src.indexOf(b,i+a.length);
        assert(i>=0 && j>i,a);
        return src.slice(i,j);
    }
    const fa='js/free-agency.js';
    vm.runInContext(section(fa,'function waiverRosterOptions(','function waiverValue(')+
        section(fa,'function waiverBidEvidence(','function FaabCommandCard(')+
        section(fa,'function buildWaiverTakeContext(','async function generateWaiverTake(')+
        section('js/league-detail.js','window.getFAAB = () =>','window.loadMentality ='),c);
    vm.runInContext('function alex(){'+section('reconai-shared/dhq-ai.js','const getFAAB = window.getFAAB','const idpScoring =')+'return faab;}',c);
    return {c,mine,league,s,rival,policy:c.App.FaabPolicy,wp:c.App.WeeklyProj,sim:c.DraftCC.tradeSimulator};
}

test('GM09 exchange rate, budget share, draft scope and previous transfers',()=>{
    const {c,sim,policy,mine}=setup();
    const trade=source('js/trade-calc.js').match(/const FAAB_RATE = [^;]+;/)[0];
    assert.equal(vm.runInContext(trade+'100 * FAAB_RATE',c),200);
    assert.equal(sim.faabToDhq(100),200);
    const quote=policy.transfer(100,200);
    assert.equal(quote.share,50);
    assert.equal(quote.value,200);
    assert.match(quote.label,/50% of budget.*200 DHQ at 2\/FAAB/);
    for(const malformed of [null,'',-1,'1.2','1e4',0.3,NaN,Infinity,false,{}]) assert.equal(policy.toDhq(malformed),null);
    const draft={leagueId:'L',season:2026,userRosterId:1,tradedAssets:{1:{faabDelta:-20}}};
    assert.equal(sim.draftBudget(draft,1).remaining,55);
    assert.equal(sim.draftBudget({...draft,leagueId:'X'},1),null);
    assert.equal(sim.draftBudget({...draft,season:2025},1),null);
    delete mine.settings.waiver_budget_used;
    assert.equal(sim.draftBudget(draft,1),null);
});

test('GM09 unknown spend stays unknown through Waivers, Alex, eligibility and budget pacing',()=>{
    const {c,league,mine,s,policy}=setup();
    const read=()=>c.App.Faab.analyze({league,myRosterId:1,horizonWeeks:2});
    for(const invalid of [undefined,null,' ',false,-1,1.5,101,'bad']) {
        mine.settings.waiver_budget_used=invalid;
        assert.equal(c.waiverBidEvidence([],league,mine,{},'QB').remaining,null);
        assert.equal(c.buildWaiverTakeContext([],league,{known:true},mine).budget.bidEligible,false);
        assert.equal(c.alex().remaining,null);
        assert.match(c.alex().constraint,/Do not suggest/);
        assert.equal(c.App.RecommendationEligibility.check(league,mine).ok,false);
        assert.equal(read().pacing,null);
        assert.equal(read().rec,null);
    }
    mine.settings.waiver_budget_used=100;
    assert.equal(c.alex().remaining,0);
    assert.equal(c.alex().bidEligible,true);
    league.settings.waiver_budget_min=5;
    assert.equal(c.alex().bidEligible,false);
    assert.equal(policy.read(league,mine,{minBidOverride:1}).minBid,5);
    mine.settings.waiver_budget_used=25;
    assert.equal(policy.read(league,mine,{minBidOverride:8}).minBid,8);
    assert.equal(policy.read(league,{...mine,owner_id:null}).remaining,null);
    assert.equal(policy.read(league,{...mine,owner_id:'replaced'}).remaining,null);
    assert.equal(policy.read(league,{...mine,season:2025}).remaining,null);
    assert.equal(policy.read(league,{...mine,league_id:'other'}).remaining,null);
    assert.equal(policy.read(league,{...mine,settings:{waiver_budget_used:0}}).remaining,75);
    league.settings.disable_waivers=1;
    assert.equal(c.alex().remaining,75);
    assert.equal(c.alex().bidEligible,false);
    assert.equal(read().pacing,null);
    s.currentLeagueId='X';
    assert.equal(c.alex().remaining,null);
});

test('GM09 completed bids share one scoped sample, verified zero counts and unknown rivals stay unknown',()=>{
    const {c,league,mine}=setup();
    const playersData={q:{position:'QB'}};
    const tx=(n,extra)=>({type:'waiver',status:'complete',transaction_id:n,season:2026,league_id:'L',
        leg:1,adds:{q:1},settings:{waiver_bid:n},...extra});
    const txns=[0,5,10,15,20].map(n=>tx(n)).concat(tx(15),tx(18,{status:'failed'}),tx(19,{season:2024}),tx(21,{league_id:'X'}),tx(22,{status:'pending'}),tx(23,{status:null}));
    const history=c.waiverBidEvidence(txns,league,mine,playersData,'QB');
    const engine=c.App.Faab.analyze({league,myRosterId:1,txns,playersData,targetPos:'QB',horizonWeeks:2});
    assert.equal(history.sampleSize,5);
    assert.equal(engine.sampleSize,5);
    assert.equal(history.median,10);
    assert.equal(engine.medianBid,history.median);
    assert.equal(engine.probabilityCalibrated,false);
    assert.equal(engine.leagueSpentPct,null);
    assert.equal(engine.rivals.some(r=>r.faabLeft===100),false);
});

test('GM09 actual league scoring preserves negative and zero forecasts, unresolved status, outs and gaps',()=>{
    const {c,league,wp}=setup();
    const player={position:'QB',team:'KC'};
    const playersData={q:player,out:{...player,injury_status:'Out'},maybe:{...player,injury_status:'Questionable'},zero:player,gap:player};
    const providerProjections={q:{pass_att:1,pass_int:1},zero:{gp:1,pass_yd:0},maybe:{pass_yd:100}};
    const opts={playersData,providerProjections,scoring:league.scoring_settings,week:8};
    const rows=wp.projectRoster(Object.keys(playersData),opts);
    assert.equal(rows.q.points.median,-2);
    assert(rows.q.points.floor <= -2 && rows.q.points.ceiling >= -2);
    assert.equal(rows.q.source,'weekly-provider');
    assert.equal(wp.explainPlayer('q',opts).leaguePts,-2);
    assert.equal(rows.zero.points.median,0);
    assert.equal(rows.zero.available,true);
    assert.equal(rows.out.coverage,'out');
    assert.equal(rows.out.points.median,0);
    assert.equal(rows.gap.points.median,null);
    assert.equal(rows.maybe.points.median,null);
    assert.equal(rows.maybe.conditionalPoints.median,4);
    const waiver=c.waiverRosterOptions({...opts,currentLeague:league});
    assert.equal(waiver.project('q'),-2);
    assert.equal(waiver.project('zero'),0);
    assert.equal(waiver.project('gap'),null);
    const lineup=wp.optimalForRoster({players:['gap','q','zero'],starters:['gap']},league,opts);
    assert.equal(lineup.delta.delta,null);
    assert.equal(lineup.delta.startInstead.length,0);
});

test('GM09 season fallback and current-league projection cache isolation',async()=>{
    const {c,s,league,wp}=setup();
    const playersData={q:{position:'QB',team:'KC'}};
    const opts={playersData,week:8,leagueId:'L',scoring:league.scoring_settings};
    s.projectionsData={q:{gp:10,pass_yd:1000}};
    const projected=wp.projectPlayer('q',opts);
    assert.equal(projected.points.median,4);
    assert.equal(projected.source,'season-model');
    assert.equal(projected.fallback,true);
    assert.equal(wp.explainPlayer('q',opts).leaguePts,4);
    assert.equal(c.waiverRosterOptions({...opts,currentLeague:league}).project('q'),4);
    c.fetch=async()=>({ok:true,json:async()=>({q:{pass_yd:200}})});
    await wp.ensureWeekProjections(8);
    assert.equal(wp.projectPlayer('q',opts).points.median,8);
    assert.equal(wp.projectPlayer('q',{...opts,providerProjections:{},projectionsData:{}}).points.median,null);
    const other={...opts,leagueId:'X'};
    assert.equal(wp.projectPlayer('q',other).points.median,null);
    assert.equal(wp.projectPlayer('q',{...other,providerProjections:{q:{pass_yd:300}}}).points.median,12);
    c.App.calcPPG=()=>4;
    s.weeklyPlayerPoints={7:{q:18}};
    const hist=wp.projectPlayer('q',{...other,statsData:{q:{gp:8,pass_yd:800}}});
    assert.equal(hist.source,'history');
    assert.equal(hist.points.median,4);
});

test('GM09 historical FAAB bridge uses verified claims, including zero, with no invented price spread',async()=>{
    const {c,s,league}=setup();
    s.players={q:{position:'QB'}};
    const bid=n=>({transaction_id:String(n),type:'waiver',status:'complete',adds:{q:1},settings:{waiver_bid:n}});
    const txns=[0,4,6,30,40].map(bid).concat({...bid(80),status:'pending'},bid(40),{...bid(90),season:2025});
    c.fetch=async()=>({ok:true,json:async()=>txns});
    const providers=source('reconai-shared/dhq-providers.js');
    const read=providers.slice(providers.indexOf('async getTransactions(chainEntry, currentSeason)'),providers.indexOf('async getBracket(chainEntry)'));
    const provider=vm.runInContext('const SLEEPER_BASE_OFFLINE=""; ({'+read.replaceAll('SLEEPER_BASE','SLEEPER_BASE_OFFLINE')+'})',c);
    assert.equal((await provider.getTransactions({id:'L',season:'2025'},2026)).faab.length,0);
    const {faab}=await provider.getTransactions({id:'L',season:'2026'},2026);
    assert.equal(faab.length,5);
    assert.equal(faab.filter(r=>r.bid===0).length,1);
    const engine=source('reconai-shared/dhq-engine.js');
    const posStats=engine.slice(engine.indexOf('const faabByPos={};'),engine.indexOf('delete d.bids;')+'delete d.bids;'.length);
    const history=engine.slice(engine.indexOf('function livFAABRange('),engine.indexOf('// Get draft ADP'));
    const result=vm.runInContext('(function(faabTxns, league){ const curSeason=2026; '+posStats+'});const LI={faabByPos,sourceLeagueId:"L",season:2026},leagueIntelReady=()=>true;'+history+'return livFAABRange("QB",league);})',c);
    const range=result(faab,league);
    assert.equal(range.count,5);
    assert.equal(range.low,4);
    assert.equal(range.median,6);
    assert.equal(range.high,30);
    assert.equal(result(faab.slice(0,4),league),null);
    assert.equal(result(faab,{...league,league_id:'other'}),null);
});

test('GM09 acquisition record and Insights count completed claims once with verified zero cost',()=>{
    const {c,league,mine,s}=setup();
    const tx={type:'waiver',status:'complete',adds:{q:1},settings:{waiver_bid:0},created:1000,transaction_id:1};
    s.transactions={1:[tx,{...tx,created:4000,status:'pending',settings:{waiver_bid:88},transaction_id:2},
        {...tx,created:5000,league_id:'X',settings:{waiver_bid:68},transaction_id:3}],2:[tx]};
    Object.assign(c,{currentLeague:league,transactions:[]});
    const info=source('js/league-detail.js'),insights=source('js/tabs/alex-insights.js');
    vm.runInContext(info.slice(info.indexOf('function getAcquisitionInfo('),info.indexOf('const desktopCommandExpanded =')),c);
    vm.runInContext(insights.slice(insights.indexOf('function computeKpis('),insights.indexOf('function gmGradeLetter(')),c);
    assert.equal(c.getAcquisitionInfo('q',1).cost,'$0');
    assert.equal(c.computeKpis({currentLeague:league,myRoster:mine}).waiverTotal,1);
    delete tx.settings.waiver_bid;
    assert.equal(c.getAcquisitionInfo('q',1).cost,'');
});
