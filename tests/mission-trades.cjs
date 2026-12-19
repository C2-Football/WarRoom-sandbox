'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),babel=require('@babel/standalone');
const source=fs.readFileSync('js/trade-calc.js','utf8'),ast=babel.packages.parser.parse(source,{plugins:['jsx']});
function fn(name){let out;babel.packages.traverse.default(ast,{FunctionDeclaration(p){if(p.node.id?.name===name)out=source.slice(p.node.start,p.node.end)}});assert(out,name);return out;}
const ctx=vm.createContext({tradeOwner:{A:'me',B:'old-owner'},tradeIds:{A:['mine'],B:['old-player']},tradePickIds:{A:[],B:['old-pick']},tradeFaab:{A:0,B:50},myRosterId:1,notice:null,window:{}});
for(const key of ['tradeOwner','tradeIds','tradePickIds','tradeFaab'])ctx['set'+key[0].toUpperCase()+key.slice(1)]=update=>ctx[key]=typeof update==='function'?update(ctx[key]):update;
ctx.setDealHqNotice=value=>ctx.notice=value;
vm.runInContext(fn('changeBuilderOwner'),ctx);
assert.equal(ctx.changeBuilderOwner('B','new-owner'),true);
assert.deepEqual([...ctx.tradeIds.A],['mine']);assert.equal(ctx.tradeIds.B.length,0);assert.equal(ctx.tradePickIds.B.length,0);assert.equal(ctx.tradeFaab.B,0);
ctx.tradeIds.B=['new-player'];ctx.tradeFaab.B=7;
ctx.changeBuilderOwner('B','new-owner');assert.deepEqual([...ctx.tradeIds.B],['new-player']);assert.equal(ctx.tradeFaab.B,7,'Re-selecting a team retains its package');
assert.equal(ctx.changeBuilderOwner('B','me'),false);assert.equal(ctx.tradeOwner.B,'new-owner');assert.match(ctx.notice,/different teams/);
ctx.changeBuilderOwner('B',null);assert.equal(ctx.notice,null,'The previously rejected team is no longer selected');assert.equal(ctx.tradeIds.B.length,0);assert.equal(ctx.tradeOwner.B,null);
let handler;Object.assign(ctx,{allRosters:[{roster_id:1,owner_id:'me',players:['mine']},{roster_id:2,owner_id:'partner',players:[],taxi:['target'],reserve:[]}],myRoster:{roster_id:1},sleeperUserId:'me',leagueId:'league',currentLeague:{league_id:'league',season:2026},resolvedLeagueSkin:{type:'dynasty',features:{showTrades:true}},playersData:{mine:{position:'WR'},target:{position:'WR'}},setPhBuilderSide:s=>ctx.side=s,setBuilderPlayerContext:value=>ctx.playerContext=value,revealTradeBuilder:()=>ctx.builderShown=true,useEffect:fn=>fn()});
ctx.window={_wrTradeBuilderTarget:{pid:'target',returnTab:'stats'},addEventListener:(name,fn)=>{if(name==='wr:open-trade-builder')handler=fn;},removeEventListener(){}};
let hook;babel.packages.traverse.default(ast,{CallExpression(p){if(p.node.callee.name==='useEffect'&&source.slice(p.node.start,p.node.end).includes("window.addEventListener('wr:open-trade-builder'"))hook=source.slice(p.node.start,p.node.end)}});assert(hook);
vm.runInContext(hook,ctx);
assert.equal(ctx.tradeOwner.B,'partner');assert.deepEqual([...ctx.tradeIds.B],['target']);assert.equal(ctx.playerContext.returnTab,'stats');assert.equal(ctx.side,'B');assert.equal(ctx.builderShown,true);assert.equal(ctx.window._wrTradeBuilderTarget,null);
handler({detail:{pid:'target',returnTab:'myteam'}});assert.deepEqual([...ctx.tradeIds.B],['target'],'Repeated context open does not duplicate assets');
ctx.window._wrTradeBuilderTarget={pid:'unknown'};handler({detail:ctx.window._wrTradeBuilderTarget});assert.equal(ctx.window._wrTradeBuilderTarget,null);assert.match(ctx.notice,/not on a roster/);

// Entering from a scrolled player list should reveal the package. Editing an
// open deal must not move the viewport.
const revealed = [];
Object.assign(ctx, {
    _vp: { isPhone: true },
    setTcTab: () => {}, setBuilderExpanded: () => {},
    window: { ...ctx.window, requestAnimationFrame: run => run(), scrollTo: options => revealed.push(options.top) },
});
vm.runInContext(fn('revealTradeBuilder'),ctx);
ctx.revealTradeBuilder();
assert.deepEqual(revealed, []);
handler({detail:{pid:'target',returnTab:'stats'}});
assert.deepEqual(revealed, [0]);
ctx.revealTradeBuilder({ fromOffer:true });
assert.deepEqual(revealed,[0,0],'An offer handoff begins at the Builder summary');

ctx.leagueId='league';ctx.setExpandedDnaOwner=id=>ctx.ownerId=id;ctx.setOwnerSection=section=>ctx.ownerSection=section;ctx.setTcTab=tab=>ctx.tab=tab;ctx.window._wrOwnerProfileTarget={rosterId:'2',leagueId:'league'};
ctx.currentLeague={season:2026};ctx.setFinderQuery=value=>ctx.finderQuery=typeof value==='function'?value(ctx.finderQuery):value;ctx.setShowAllDeals=value=>ctx.showAllDeals=value;ctx.autoScanRequestedRef={current:false};
babel.packages.traverse.default(ast,{CallExpression(p){if(p.node.callee.name==='useEffect'&&source.slice(p.node.start,p.node.end).includes("window.addEventListener('wr:open-owner-profile'"))hook=source.slice(p.node.start,p.node.end)}});
vm.runInContext(hook,ctx);assert.equal(ctx.ownerId,2);assert.equal(ctx.ownerSection,'scout');assert.equal(ctx.tab,'dna');assert.equal(ctx.window._wrOwnerProfileTarget,null);
ctx.window.addEventListener=(name,fn)=>{if(name==='wr:open-owner-profile')handler=fn;};vm.runInContext(hook,ctx);
ctx.autoScanRequestedRef.current=true;
handler({detail:{rosterId:'2',leagueId:'league',season:2026,view:'finder'}});
assert.equal(ctx.tab,'desk');assert.equal(ctx.finderQuery.partnerFilter,'partner');assert.equal(ctx.finderQuery.focus.kind,'owner');assert.equal(ctx.finderQuery.focus.id,'partner');assert.equal(ctx.autoScanRequestedRef.current,false,'Pinned owner entry does not leave an all-owner scan queued');assert.equal(ctx.showAllDeals,false);
ctx.tab='unchanged';handler({detail:{rosterId:'2',leagueId:'other',season:2026,view:'finder'}});assert.equal(ctx.tab,'unchanged','A target from another league is ignored');
handler({detail:{rosterId:'2',leagueId:'league',season:2025,view:'finder'}});assert.equal(ctx.tab,'unchanged','A target from another season is ignored');
handler({detail:{rosterId:1,leagueId:'league',season:2026,view:'finder'}});assert.equal(ctx.tab,'unchanged');assert.match(ctx.notice,/another owner/,'Owner-scoped trades never select the user as their own partner');
// Saved scouting and inferred engine behavior retain separate provenance.
function initializer(name){let out;babel.packages.traverse.default(ast,{VariableDeclarator(p){if(p.node.id.name===name)out=source.slice(p.node.init.start,p.node.init.end)}});assert(out,name);return out;}
// Phone context follows the generator's resolved ownership, even when a search
// target overrides the last goal selected in Filters.
vm.runInContext(fn('deriveFinderMode'),ctx);
ctx.finderIntents=[{key:'help',label:'Find a player'},{key:'shop',label:'Shop my players'},{key:'picks',label:'Draft picks'}];
for(const [intent,focus,expected] of [
  ['help',{kind:'player',rosterId:'1'},'Shop my players'],
  ['shop',{kind:'player',rosterId:2},'Find a player'],
  ['help',{kind:'pick',rosterId:1},'Draft picks'],
  ['shop',{kind:'pick',rosterId:2},'Draft picks'],
  ['picks',{kind:'player',rosterId:1},'Draft picks'],
  ['help',{kind:'owner',id:'partner'},'Find a player'],
  ['shop',null,'Shop my players'],
]){
  ctx.finderQuery={intent};ctx.focusR=focus;ctx.effMode=ctx.deriveFinderMode(ctx.finderQuery,focus);
  ctx.phActiveIntent=vm.runInContext(initializer('phActiveIntent'),ctx);
  assert.equal(vm.runInContext(initializer('intentLabel'),ctx),expected,'Phone goal describes the effective finder target');
}
let phoneFilterBar;
babel.packages.traverse.default(ast,{JSXElement(p){if(p.node.openingElement.attributes.some(a=>a.name?.name==='className'&&a.value?.value==='mc-trade-filter-bar'))phoneFilterBar=source.slice(p.node.start,p.node.end);}});
assert(phoneFilterBar);
const h=(type,props,...children)=>({type,props:props||{},children:children.flat(Infinity).filter(x=>x!=null&&x!==false)});
const walk=n=>n&&typeof n==='object'?[n,...(n.children||[]).flatMap(walk)]:[];
Object.assign(ctx,{React:{createElement:h},finderSearch:'',intentLabel:'Find a player',pinnedPartnerName:'All teams',phFiltersOpen:false,setPhFiltersOpen(){},setPhFinderPanel(){},setFinderSearch(){}});
for(const [pro,usable] of [[false,true],[true,false],[true,true]]){
  ctx._pro=pro;ctx.rosterState={isUsable:usable};
  const bar=vm.runInContext(babel.transform('('+phoneFilterBar+')',{presets:['react']}).code,ctx);
  assert.equal(walk(bar).some(n=>n.type==='button'),pro&&usable,'Filters are absent when no usable finder is available');
  assert.equal(walk(bar).some(n=>n.type==='input'),pro&&usable,'Search keeps the existing Pro and roster gates');
}
ctx.partnerBoard=[{assessment:{ownerId:'another'}}];ctx.effPartnerId='missing-pinned-owner';assert.equal(vm.runInContext(initializer('selectedItem'),ctx),null,'A missing pinned owner cannot silently become another trade partner');ctx.effPartnerId=null;assert.equal(vm.runInContext(initializer('selectedItem'),ctx),ctx.partnerBoard[0]);
let dnaLoadHook;babel.packages.traverse.default(ast,{CallExpression(p){const text=source.slice(p.node.start,p.node.end);if(p.node.callee.name==='useEffect'&&text.includes('window.OD?.loadDNA')&&text.includes('setSavedOwnerDnaState'))dnaLoadHook=text;}});assert(dnaLoadHook);
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
const savedRequests={},draftRequests={},dnaSaves=[],behaviorCalls=[];
const dnaCtx=vm.createContext({console,ownerScoutingScope:'',savedOwnerDnaState:{scope:'',map:{}},ownerDraftDnaState:{scope:'',map:{}},useMemo:fn=>fn(),useEffect:fn=>{dnaCtx.cleanup=fn();},privateScope:'account:qa:current:2026',currentLeague:{id:'current',season:'2026'},notesCurrent:()=>true,window:{App:{LI:{},Intelligence:{buildOwnerBehaviorProfile:input=>{behaviorCalls.push(input);return{};}}},OD:{loadDNA:id=>(savedRequests[id]=deferred()).promise,saveDNA:(id,map)=>dnaSaves.push({id,map})},DraftHistory:{loadDraftDNA:id=>({cached:id}),syncDraftDNA:id=>(draftRequests[id]=deferred()).promise}}});
for(const key of ['savedOwnerDnaState','ownerDraftDnaState'])dnaCtx['set'+key[0].toUpperCase()+key.slice(1)]=update=>dnaCtx[key]=typeof update==='function'?update(dnaCtx[key]):update;
vm.runInContext(fs.readFileSync('js/shared/owner-scouting.js','utf8'),dnaCtx);dnaCtx.DNA_TYPES=dnaCtx.window.App.OwnerScouting.types;
vm.runInContext('function loadScouting(leagueId,ownerScoutingScope){const privateScope="account:qa:"+ownerScoutingScope,currentLeague={id:leagueId,season:"2026"};'+dnaLoadHook+'}',dnaCtx);
vm.runInContext('function effectiveDna(savedOwnerDna,savedOwnerDnaState,ownerScoutingScope,allRosters,timeRecomputeTs){const ownerIntelReady=true;return '+initializer('ownerDna')+';}',dnaCtx);
vm.runInContext(fn('updateDna'),dnaCtx);
dnaCtx.computeWeightedDNA=rid=>({key:rid===3?'ACCEPTOR':'FLEECER'});
(async()=>{
  dnaCtx.loadScouting('old','old:2026');const oldCleanup=dnaCtx.cleanup;oldCleanup();
  dnaCtx.loadScouting('current','current:2026');
  assert.equal(dnaCtx.savedOwnerDnaState.scope,'account:qa:current:2026');assert.deepEqual(Object.keys(dnaCtx.savedOwnerDnaState.map),[],'League change clears saved scouting immediately');assert.equal(dnaCtx.ownerDraftDnaState.map.cached,'current');
  dnaCtx.leagueId='current';dnaCtx.ownerScoutingScope='current:2026';dnaCtx.savedOwnerDna=dnaCtx.savedOwnerDnaState.map;
  dnaCtx.updateDna('partner','STALWART');
  savedRequests.current.resolve({'owner-1':'NONE',partner:'FLEECER'});draftRequests.current.resolve({synced:'current'});await new Promise(setImmediate);
  assert.equal(dnaCtx.savedOwnerDnaState.map.partner,'STALWART','A manual edit while saved DNA is loading survives that response');assert.equal(dnaCtx.savedOwnerDnaState.map['owner-1'],'NONE');assert.equal(dnaCtx.ownerDraftDnaState.map.synced,'current');
  savedRequests.old.resolve({partner:'DESPERATE'});draftRequests.old.resolve({synced:'old'});await new Promise(setImmediate);
  assert.equal(dnaCtx.savedOwnerDnaState.scope,'account:qa:current:2026');assert.equal(dnaCtx.savedOwnerDnaState.map.partner,'STALWART','Late previous league DNA cannot overwrite current saved reads');assert.equal(dnaCtx.ownerDraftDnaState.map.synced,'current','Late previous league draft DNA cannot overwrite current reads');
  dnaCtx.savedOwnerDna=dnaCtx.savedOwnerDnaState.map;
  const rosters=[{roster_id:1,owner_id:'owner-1'},{roster_id:2,owner_id:'partner'},{roster_id:3,owner_id:'derived-owner'}];
  dnaCtx.ownerDna=dnaCtx.effectiveDna(dnaCtx.savedOwnerDna,dnaCtx.savedOwnerDnaState,'current:2026',rosters,1);
  assert.equal(dnaCtx.ownerDna['owner-1'],'NONE','Saved NONE suppresses inference');assert.equal(dnaCtx.ownerDna.partner,'STALWART','Saved reads win');assert.equal(dnaCtx.ownerDna['derived-owner'],'ACCEPTOR','Unsaved inference remains available to trade engine');assert(!('derived-owner'in dnaCtx.savedOwnerDna));
  dnaCtx.updateDna('partner','DOMINATOR');assert.deepEqual(Object.keys(dnaSaves.at(-1).map),['partner']);assert(!('derived-owner'in dnaSaves.at(-1).map),'Editing one owner must never save inferred labels for other owners');
  Object.assign(dnaCtx,{ownerIntelReady:true,ownerIntel:{},assessments:rosters.map(r=>({rosterId:r.roster_id,ownerId:r.owner_id})),behaviorBaselines:{},timeRecomputeTs:1});
  vm.runInContext(initializer('ownerBehaviorByRosterId'),dnaCtx);
  assert.equal(behaviorCalls.find(call=>call.ownerId==='owner-1').manualDna,true,'Explicit NONE is a saved choice');assert.equal(behaviorCalls.find(call=>call.ownerId==='partner').manualDna,true);assert.equal(behaviorCalls.find(call=>call.ownerId==='derived-owner').manualDna,false,'Derived read never acquires manual provenance');
  console.log('PASS Mission Control trade handoffs and scouting: owner-only targets, saved/inferred provenance, manual save isolation and cancelled cross-league DNA responses');
})().catch(error=>{console.error(error);process.exitCode=1;});

// A restored player draft has no handoff event. Honor a more specific anchor.
const restore = source.slice(source.indexOf('React.useLayoutEffect(',source.indexOf('const [builderPlayerContext,')),source.indexOf('const playerReturnButton ='));
for (const [tcTab, pid, anchor, expected] of [
    ['builder', 'target', null, [0]],
    ['builder', 'target', { y: 400 }, []],
    ['builder', null, null, []],
    ['log', 'target', null, []],
]) {
    const scroll = [];
    vm.runInNewContext(restore, {
        tcTab, draft: { builderPlayerContext: { pid } }, journey: { current: () => ({ anchor }) },
        React: { useLayoutEffect: run => run() }, window: { scrollTo: options => scroll.push(options.top) },
    });
    assert.deepEqual(scroll, expected);
}
