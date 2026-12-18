'use strict';
// Offline only. Load the production registry, ownership policy and Alex helpers.
// Usage: node tests/recommendation-integrity.cjs [path-to-app-root]
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const src = path.resolve(process.argv[2] || process.cwd());
const run = file => new vm.Script(fs.readFileSync(path.join(src, file), 'utf8'), {filename: file});
const files = ['js/shared/startsit-engine.js', 'js/shared/faab-policy.js', 'js/shared/waiver-roster-read.js',
  'js/shared/owner-scouting.js', 'reconai-shared/intelligence-context.js', 'reconai-shared/dhq-ai.js'].map(run);

function fixture() {
  const prices = { qb: 4000, wr: 1500, rb: 1500, te: 1200, k: 300, addK: 350, rookie: 1100, flex: 1300 };
  const players = Object.fromEntries(Object.entries({ qb:'QB', wr:'WR', rb:'RB', te:'TE', k:'K', addK:'K', rookie:'WR', flex:'RB' })
    .map(([pid, position]) => [pid, { player_id:pid, full_name:pid+' Football', position, team:'CHI', active:true }]));
  const roster = (roster_id, owner_id, players) => ({
    roster_id, owner_id, players, starters:[], reserve:[], taxi:[], settings:{waiver_budget_used:0},
  });
  const mine = roster(1, 'a', ['qb','wr','k']), rival = roster(2, 'b', ['rb','te']), third = roster(3,'c',['flex']);
  const rosters = [mine, rival, third];
  const league = { league_id:'sample', season:'2026', total_rosters:3, status:'in_season',
    roster_positions:['QB','WR','K'], settings:{ type:2, waiver_type:1, trade_deadline:13 }, scoring_settings:{ rec:1 }, rosters };
  const S = { currentLeagueId:league.league_id, season:league.season, leagues:[league], rosters, players,
    currentWeek:7, nflState:{ season:'2026', week:7 }, platform:'sleeper', user:{ user_id:'a' }, myUserId:'a', myRosterId:1 };
  const ctx = { S, account:'test-account', pro:true, week:7, tags:new Set(), _playerTags:{}, console,
    fetch:() => { throw Error('Unexpected network'); }, wrIsPro:() => ctx.pro,
    WR:{ GmMode:{effects:() => ({untouchable:ctx.tags})} },
    App:{ AccountStorage:{owner:() => ctx.account}, WeeklyProj:{currentWeek:() => ctx.week},
      LI:{ playerScores:prices, sourceLeagueId:'sample', season:'2026' },
      PlayerValue:{quote:pid => ({value: prices[pid] ?? null})} } };
  ctx.window = ctx;
  vm.createContext(ctx);
  files.forEach(file=>file.runInContext(ctx));
  const I = ctx.App.Intelligence;
  const profile = I.buildLeagueProfile({league});
  const asset = pid => ({pid, name:players[pid].full_name, value:prices[pid]});
  const trade = (overrides={})=>I.buildTradeRecommendation({
    id:'wr-rb', partnerRosterId:2, partnerOwnerId:'b', partnerName:'West Dean',
    givePlayers:[asset('wr')], receivePlayers:[asset('rb')], userGain:0, likelihood:79, fit:0,
    totals:{ give:{total:1500}, receive:{total:1500} }, confidenceScore:55, profile, ...overrides,
  });
  const plan = (overrides={})=>I.buildWaiverRecommendation({
    pid:'addK', player:players.addK, dhq:prices.addK, ppg:0, profile, ...overrides,
    fit:{score:3, partialWeekly:true, weeklyGain:2.15, beforeWeekly:0, afterWeekly:2.15,
      rosGain:-7.5, seasonGain:0, benchGain:50, dropPid:'k', dropName:players.k.full_name,
      dropValue:prices.k, requiresLockCheck:true, conditional:true, ...overrides.fit},
  });
  const publishBoth = () => {
    assert.equal(I.publishRecommendations('trade',[trade()],{surface:'trade-desk'}).length,1);
    assert.equal(I.publishRecommendations('waiver',[plan()],{surface:'free-agency-action-board'}).length,1);
  };
  return {ctx,I,S,league,mine,rival,third,prices,profile,trade,plan,asset,publishBoth};
}

test('trade score, package and signed net hold across Why and Alex', ()=>{
  const {ctx,I,trade,asset} = fixture();
  const even = trade({likelihood:0});
  const loss = trade({id:'wr-te', interest:80, userGain:-300, receivePlayers:[asset('te')],
    totals:{give:{total:1500},receive:{total:1200}}, confidenceScore:98});
  assert.equal(even.action,'propose');
  assert.equal(even.display.badge,'Interest 0/100');
  assert.equal(even.context.terms.net,0);
  assert.equal(even.context.terms.fit,0);
  assert.equal(even.evidence.find(e=>e.signal==='negotiation_interest').present,true);
  assert.match(I.buildWhyView(loss).lines[0],/-300 DHQ/);
  assert.equal(I.buildWhyView(loss).lines[1],'Interest 80/100');
  assert.equal(I.publishRecommendations('trade',[even,loss]).length,2);
  const rows=I.buildAlexRecommendationDigest();
  assert.equal(rows[0].terms.interest,0,'preserve desk order');
  assert.equal(rows[1].terms.net,-300);
  assert.equal(rows[1].terms.receive.players[0].pid,'te');
  assert.doesNotMatch(ctx.dhqBuildRecommendationContext(),/% (accept|modeled)|acceptance_likelihood/);
  assert.equal(I.buildAlexRecommendationDigest({playerId:'te'}).length,1);
  assert.doesNotMatch(ctx.dhqBuildRecommendationContext({playerId:'te'}),/rb Football/);
  assert.equal(ctx.dhqBuildRecommendationContext({partnerRosterId:3}),'');
  assert.equal(ctx.dhqBuildRecommendationContext({evidence:{kind:'trade-plan'}}),'');
});

test('scouting and invalid exchanges are never offered', ()=>{
  const {I,trade} = fixture();
  const scout = I.buildTradeRecommendation({ partnerName:'Rival',partnerRosterId:2,score:88,action:'propose',
    reasons:[{code:'roster_need',detail:'RB depth'}] });
  assert.equal(scout.action,'review');
  assert.doesNotMatch(JSON.stringify(I.buildWhyView(scout)),/0 DHQ|Interest 0|% accept/);
  for (const row of [scout, trade({givePlayers:[]}),trade({userGain:999}),trade({likelihood:null}),
    trade({givePlayers:[{pid:'wr',value:0}]}), trade({totals:{give:{total:0}, receive:{total:1500}}})]) {
    assert.equal(row.action,'review');
    assert.equal(I.publishRecommendations('trade',[row]).length,0);
  }
});

test('waiver plans retain signs, partial coverage, unknowns, units, cautions and slot cost', ()=>{
  const {ctx,I,plan} = fixture();
  const move = plan();
  assert.equal(move.evidence.find(e=>e.signal==='ppg').value,0);
  assert.equal(move.evidence.find(e=>e.signal==='ppg').present,true);
  assert.equal(move.context.terms.beforeWeekly,0);
  assert.equal(move.context.terms.partialWeekly,true);
  assert.equal(move.context.terms.conditional,true);
  assert.equal(move.context.terms.valueGain,null);
  assert.match(I.buildWhyView(move).lines.join(' '),/\+2.15 pts this week \(partial\).*?-7.5 ROS lineup pts.*?0 DHQ starter value/);
  assert.equal(I.publishRecommendations('waiver',[move]).length,1);
  assert.match(ctx.dhqBuildRecommendationContext(),/"dropPid":"k"/);
  assert.doesNotMatch(ctx.dhqBuildRecommendationContext(),/production floor|commitment|undefined|NaN/);
  assert.equal(plan({fit:{weeklyGain:null}}).context.terms.weeklyGain,null);
  assert.equal(plan({fit:{weeklyGain:-5,rosGain:0,seasonGain:0,benchGain:0}}).action,'review');
});

test('no direct or indirect quarterback-for-streamer release', ()=>{
  const {I,plan,prices} = fixture();
  for (const pos of ['K','PK','DEF','D/ST','DST']) {
    const row = plan({pos,fit:{dropPid:'qb',dropName:'qb Football',dropValue:prices.qb}});
    assert.equal(I.publishRecommendations('waiver',[row]).length,0,pos);
    assert.equal(I.buildAlexRecommendationDigest().length,0);
  }
});

for (const [name,change] of Object.entries({
  account:f=>{f.ctx.account='other';}, logout:f=>{f.ctx.account=null;}, pro:f=>{f.ctx.pro=false;},
  platform:f=>{f.S.platform='yahoo';}, league:f=>{f.S.currentLeagueId='elsewhere';},
  season:f=>{f.league.season='2027';}, owner:f=>{f.S.myUserId='b';}, user:f=>{f.S.user.user_id='c';},
  roster:f=>{f.S.myRosterId=2;}, transfer:f=>{f.mine.owner_id='new';}, week:f=>{f.ctx.week=8;},
  weekRollover:f=>{f.S.currentWeek=8;}, opponent:f=>{f.rival.players.pop();},
  lineup:f=>{f.mine.starters.push('qb');}, taxi:f=>{f.mine.taxi.push('wr');},
  acquisition:f=>{f.third.players.push('addK');}, score:f=>{f.league.scoring_settings.rec=0.5;},
  protection:f=>{f.ctx.tags.add('wr');}, personal:f=>{f.ctx._playerTags.k='untouchable';},
  keeper:f=>{f.mine.keepers=['k'];}, picks:f=>{f.S.tradedPicks=[{round:1}];},
  complete:f=>{f.league.status='complete';}, revision:f=>{f.ctx.App.LI.builtAt='new';},
})) test('all registry readers clear previous '+name+' state',()=>{
  const f=fixture(); f.publishBoth();
  assert.equal(f.I.getRecommendations().length,2);
  change(f);
  assert.equal(f.ctx.dhqBuildRecommendationContext(),'');
  assert.equal(f.I.getRecommendations('trade').length,0);
  assert.equal(f.I.topRecommendations().length,0);
  assert.equal(f.I.buildAlexRecommendationDigest().length,0);
  assert.equal(Object.keys(f.ctx.App.IntelligenceRecommendations).length,0);
  assert.equal(Object.keys(f.I.recommendationStore).length,0);
});

test('reprice and eligibility checks are scoped to the affected actions', ()=>{
  const f=fixture(); f.publishBoth();
  f.prices.wr=1650;
  assert.equal(f.I.getRecommendations('trade').length,0);
  assert.equal(f.I.getRecommendations('waiver').length,1);
  f.prices.addK=null;
  assert.equal(f.I.getRecommendations().length,0);
  const h=fixture(); h.publishBoth();
  h.ctx.App.RecommendationEligibility.check=(league,roster,type)=>({ok:type==='trade'});
  assert.equal(h.I.getRecommendations('trade').length,1);
  assert.equal(h.I.getRecommendations('waiver').length,0);
});

test('a delayed publication cannot attach a previous account’s terms to the new desk',()=>{
  const f=fixture();
  const previous=f.trade();
  f.ctx.account='new';
  f.I.publishRecommendations('trade',[f.trade({partnerName:'Current Dean'})]);
  assert.equal(f.I.publishRecommendations('trade',[previous]).length,0);
  assert.match(f.ctx.dhqBuildRecommendationContext(),/Current Dean/);
  assert.doesNotMatch(f.ctx.dhqBuildRecommendationContext(),/West Dean/);
});

test('observations stay visible, tiny samples never alter scores', ()=>{
  const {I} = fixture();
  for (const n of [0,1,2,6]) {
    const profile = I.buildOwnerBehaviorProfile({rosterId:2, ownerProfile:{trades:n,tradesWon:n,
      picksAcquired:3*n,avgValueDiff:900,valuedTrades:n},tradeHistory:[],
      baselines:{trade:{avgTradesPerOwner:0.5}}});
    assert.equal(profile.sample.trades,n);
    assert.equal(profile.observedFacts[0].value,n);
    const fit=I.evaluateBehaviorTradeFit({behaviorProfile:profile,userGain:250,givePicks:[{}]});
    if (n<3) {
      assert.equal(fit.acceptanceDelta,0);
      assert.equal(fit.scoreDelta,0);
      assert.equal(fit.framing,'');
      assert.equal(profile.inferences.length,0);
    } else assert.notEqual(fit.acceptanceDelta,0);
  }
});

test('owner history stays scoped and separate from terms', ()=>{
  const {ctx}=fixture();
  ctx.App.LI.ownerProfiles={'2':{trades:1}};
  ctx.App.LI.ownerBehaviorProfiles={'2':{rosterId:2,ownerId:'b',ownerName:'West Dean',sample:{trades:1},
    observedFacts:[{detail:'One trade'}],inferences:['active-trader'],confidence:'low'}};
  assert.match(ctx.dhqBuildBehaviorContext(),/One trade/);
  assert.doesNotMatch(ctx.dhqBuildBehaviorContext(),/active-trader/);
  assert.equal(ctx.dhqBuildBehaviorContext({scope:'waiver'}),'');
  assert.equal(ctx.dhqBuildBehaviorContext({partnerRosterId:3}),'');
  assert.equal(ctx.dhqBuildRecommendationContext(),'');
  ctx.App.LI.sourceLeagueId='previous';
  assert.equal(ctx.dhqBuildBehaviorContext(),'');
});

test('desk supplemental lines contain only new evidence', ()=>{
  const {I,trade}=fixture();
  const read=I.buildWhyView(trade({whyAccept:'Opponent WR need',whyYou:'Your RB need',
    behaviorFit:{reasons:[{code:'partner_liquidity',detail:'Active trader'}]}}));
  assert.equal(read.supplemental.join(' '),'Active trader');
  assert.equal(I.buildWhyView(trade()).supplemental.length,0);
});

test('lock changes and mismatched contextual filters cannot expose other takes', ()=>{
  const f=fixture(); f.publishBoth();
  assert.equal(f.ctx.dhqBuildRecommendationContext({leagueId:'wrong'}),'');
  assert.equal(f.ctx.dhqBuildRecommendationContext({rosterId:'wrong'}),'');
  assert.equal(f.ctx.dhqBuildRecommendationContext({season:2025}),'');
  f.ctx.App.WeeklyProj.gameStatusFor=()=> 'live';
  assert.equal(f.I.getRecommendations('waiver').length,0);
});

test('open slots must still be open at publication time', ()=>{
  const f=fixture();
  const plan=f.plan({fit:{dropPid:null,dropName:null,dropValue:null}});
  assert.equal(f.I.publishRecommendations('waiver',[plan]).length,0);
  f.mine.players.pop();
  const valid=f.plan({fit:{dropPid:null,dropName:null,dropValue:null}});
  assert.equal(f.I.publishRecommendations('waiver',[valid]).length,1);
  f.mine.players.push('k');
  assert.equal(f.I.publishRecommendations('waiver',[valid]).length,0);
});

// Use a native, priced kicker move for both consumers of the same analysis.
// The pending request must keep its own selected transaction, even if a
// different one has since appeared at the top of the action board.
function pendingWaiver(reserveGroup) {
  const f = fixture(), {ctx, I, S, mine, league, prices, profile} = f;
  run('js/components/mission-alex.js').runInContext(ctx);
  const alex = ctx.WR.MissionAlex;
  S.players.qb.team='KC'; S.players.wr.team='BAL'; S.players.addK.team='SEA';
  if (reserveGroup) mine[reserveGroup]=['wr'];
  const read=ctx.App.buildFaRosterRead(mine, league, S.players, pid=>prices[pid],
    {week:7,project:pid=>({qb:18,wr:12,k:5,addK:10})[pid]});
  const fit=read.fit('K',prices.addK,{pid:'addK'},'week');
  assert.equal(fit.weeklyGain,5);
  assert.equal(fit.dropPid,reserveGroup ? null : 'k');
  const rec=I.buildWaiverRecommendation({pid:'addK',player:S.players.addK,dhq:prices.addK,profile,fit});
  assert.equal(I.publishRecommendations('waiver',[rec]).length,1);
  const props={currentLeague:league,myRoster:mine,playersData:S.players,sleeperUserId:'a'};
  const selectedPlan={pid:'addK',position:'K',injury:null,candidateValue:fit.candidateValue,
    dropPid:fit.dropPid,dropValue:fit.dropValue,weeklyGain:fit.weeklyGain};
  const detail={kind:'waiver-plan',prompt:'Should I add this kicker?',
    waiverChecks:[ctx.App.WaiverDropPolicy.reviewHandle(fit)],
    evidence:{leagueId:'sample',rosterId:1,season:'2026',week:7,horizon:'week',selectedPlan}};
  const calls=[];
  ctx.dhqAI=async (...args)=>{calls.push(args); return 'Move reviewed.';};
  const chat=alex.createConversation({scope:alex.scopeFor(props),isCurrent:()=>true,context:()=>'',
    currentDecision:d=>alex.currentDecision(d,props),onChange:()=>{}});
  assert.equal(alex.currentDecision(detail,props),true);
  chat.open(detail);
  return {...f,chat,calls,detail};
}

for (const [name,change] of Object.entries({
  'incoming price': f=>{f.prices.addK=1;},
  'drop price': f=>{f.prices.k=310;},
  'incoming Out': f=>{f.S.players.addK.injury_status='Out';},
  'missing profile': f=>{delete f.S.players.addK;},
  'changed position': f=>{f.S.players.addK.position='WR';},
  'league protection': f=>{f.league.protected_players=['addK'];},
  'drop protection': f=>{f.league.protected_players=['k'];},
  'GM exclusions': f=>{f.ctx.WR.GmMode.effects=()=>({faFilters:{excludePositions:['K']}});},
  'active QB kickoff': f=>{f.ctx.App.WeeklyProj.gameStatusFor=team=>team==='KC'?'live':'scheduled';},
  'changed scoring': f=>{f.league.scoring_settings.fgm=0;},
  'open roster spot': f=>{f.league.roster_positions.push('BN');},
  'changed active profile': f=>{f.S.players.qb.team='BUF';},
  'active player forecast refresh': f=>{f.ctx.App.WeeklyProj.comparisonInputs=pid=>pid==='qb'?[{pass_yd:380}]:null;},
  'incoming forecast refresh': f=>{f.ctx.App.WeeklyProj.comparisonInputs=pid=>pid==='addK'?[{fgm:0}]:null;},
  'outgoing player projection refresh': f=>{f.S.projectionsData={k:{fgm:4}};},
  'updated rest-of-season evidence': f=>{f.S.statsData={addK:{gp:9,fgm:1}};},
})) test('registry and pending Alex request invalidate together for '+name,async()=>{
  const f=pendingWaiver();
  change(f);
  assert.equal(f.I.getRecommendations('waiver').length,0);
  assert.equal(f.ctx.dhqBuildRecommendationContext({scope:'waiver'}),'');
  await f.chat.send();
  assert.equal(f.calls.length,0);
  assert.match(f.chat.state.error,/decision has changed/);
});

for (const group of [null,'reserve','ir','taxi']) test('valid '+(group || 'active')+' roster retains its original waiver terms',async()=>{
  const f=pendingWaiver(group);
  f.S.projectionsData={unrelated:{xpm:4}};
  if(group) f.ctx.App.WeeklyProj.gameStatusFor=team=>team==='BAL'?'final':'scheduled';
  assert.equal(f.I.getRecommendations('waiver').length,1);
  await f.chat.send();
  assert.equal(f.calls.length,1);
  assert.match(f.calls[0][2],group ? /"dropPid":null/ : /"dropPid":"k"/);
  assert.doesNotMatch(JSON.stringify(f.calls),/waiverChecks|reviewHandle|test-account/);
});

test('a changed kickoff while Alex is replying withdraws the stale answer',async()=>{
  const f=pendingWaiver();
  let finish;
  f.ctx.dhqAI=()=>new Promise(resolve=>{finish=resolve;});
  const request=f.chat.send();
  f.ctx.App.WeeklyProj.gameStatusFor=team=>team==='KC'?'live':'upcoming';
  finish('Old recommendation');
  await request;
  assert.equal(f.chat.state.messages.length,0);
  assert.match(f.chat.state.error,/decision has changed/);
});
