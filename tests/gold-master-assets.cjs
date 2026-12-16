'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = p => fs.readFileSync(p, 'utf8');
const root = {App:{}, console, S:{season:2026, currentLeagueId:'L'}, AbortController, setTimeout, clearTimeout};
root.window = root;
vm.createContext(root);
for (const path of ['reconai-shared/pick-value-model.js','js/shared/faab-policy.js','js/utils/team-comparison.js',
    'reconai-shared/dhq-engine.js','js/draft/state.js']) vm.runInContext(source(path),root,{filename:path});
const {TeamComparison:inventory, DraftRights:pricing, TradeLedger:ledger} = root.App;
const rosters = Array.from({length:12},(_,i)=>({roster_id:i+1,owner_id:'u'+(i+1),players:[]}));
const league = {league_id:'L', season:2026, rosters, settings:{type:2,draft_rounds:4},tradedPicks:[],
    _pickFeedState:'ready', _draftInventoryState:'ready', _draftInventory:{draftId:'D',season:2026,phase:'complete',rounds:4,consumed:[]}};
const rights = (l=league, index=0) => inventory.draftCapital({league:l,roster:l.rosters[index]});
const playerScores = {p:4000};
const pick = {season:2027,round:1,roster_id:9,previous_owner_id:1,owner_id:2};
const transfer = {season:2026,week:1,ts:10,roster_ids:[1,2],adds:{p:1},drops:{p:2},draft_picks:[pick]};
const current = t => ledger.current(t,league,{playerScores});
const pricePick = p=>pricing.price({...pricing.model(league),year:p.season,round:p.round,slot:p.pickInRound});

function slice(path,start,end) {
    const body=source(path), a=body.indexOf(start), b=body.indexOf(end,a+1);
    assert.ok(a>=0 && b>a,path+' source boundaries');
    return body.slice(a,b);
}

test('Four rounds after draft leave eight picks, matching KPI, Trade, both standalone pages and restored inputs',()=>{
    const cap=rights();
    assert.equal(cap.count,8);
    assert.equal(cap.complete,true);
    assert.equal(cap.picks[0].slot,null);
    assert.equal(cap.picks[0].estimated,true);
    assert.equal(cap.picks[0].value,5192);
    assert.equal(inventory.picksByOwner(league).u1[0].value,5192);
    assert.equal(inventory.standardCount(league,rosters[0]),8);
    const kpi=vm.runInContext('(function(currentLeague,myRoster){switch("pick-capital"){'+
        slice('js/league-detail.js',"case 'pick-capital': {","case 'trade-leverage'")+'}})',root);
    assert.equal(kpi(league,rosters[0]).sub,'8 picks');
    const trade=vm.runInContext('(function(currentLeague,ownerIntel,draftInventory,allRosters){'+
        slice('js/trade-calc.js','function verifiedSlot(', 'function ownerNameForRosterId(')+
        slice('js/trade-calc.js','function pickValueForParts(', 'function playerAsset(')+'return pickValueForParts;})',root);
    const intel = {sourceLeagueId:'L',pickModel:{season:2026,rounds:4,teams:12},dhqPickValues:{6:{value:5100}}};
    for (const [li,expected] of [[{},5192],[intel,4488],[JSON.parse(JSON.stringify(intel)),4488],[{...intel,sourceLeagueId:'other'},5192]]) {
        assert.equal(trade(league,li,league._draftInventory,rosters)(2027,1,1),expected);
        assert.equal(inventory.draftCapital({league,roster:rosters[0],intel:li}).picks[0].value,expected);
    }
    for (const page of ['trade-calculator.html','draft-warroom.html']) {
        assert.match(source(page),/TeamComparison\.picksByOwner\(leagueInfo/);
        assert.doesNotMatch(source(page),/const PICK_VALUES\s*=/);
    }
});

test('Partial draft consumes the original slot even when purchased; snake and reversal use actual positions',async()=>{
    const draft={draft_id:'D',league_id:'L',season:'2026',status:'drafting',settings:{rounds:4},type:'snake',draft_order:{u1:2,u2:1}};
    const fetcher=async url=>({ok:true,json:async()=>url.endsWith('/drafts')?[draft]:
        [{round:1,draft_slot:2,roster_id:2,player_id:'x'}]});
    const progress=await inventory.readDraftProgress(league,{fetcher});
    assert.equal(progress.status,'ready');
    const l={...league,_draftInventory:progress.inventory,tradedPicks:[1,2].map(round=>({season:2026,round,roster_id:1,owner_id:2}))};
    assert.equal(rights(l).count,10);
    const acquired=rights(l,1).picks.filter(p=>!p.own);
    assert.equal(acquired.length,1);
    assert.equal(acquired[0].slot,11);
    assert.equal(acquired[0].estimated,false);
    assert.equal(acquired[0].value,root.getIndustryPickValue(23,12,4));
    assert.equal(pricing.slot({...progress.inventory,reversalRound:3},1,3,12),11);
    assert.equal(pricing.slot(progress.inventory,3,2,12),null);
    assert.equal(pricing.slot(progress.inventory,1,3,12),2);
    assert.equal(inventory.standardCount(l,rosters[0]),11);
});

test('Native copies, reversed ownership, unverified progress and conflicts stay distinct',()=>{
    const duplicate={...pick,roster_id:1,pick_id:'a'};
    const l={...league,tradedPicks:[duplicate,duplicate,{...duplicate,pick_id:'b',owner_id:1}]};
    assert.equal(rights(l).count,8);
    assert.equal(rights(l,1).count,9);
    assert.equal(rights(l).picks[0].nativePickId,'b');
    assert.equal(rights({...l,tradedPicks:[duplicate,{...duplicate,owner_id:1}]}).totalValue,null);
    assert.equal(rights({...l,tradedPicks:[{...duplicate,league_id:'other'}]}).count,0);
    assert.equal(rights({...l,_pickFeedState:'unavailable'}).count,0);
    const unknown=rights({...league,_draftInventoryState:'unavailable'});
    assert.equal(unknown.complete,false);
    assert.equal(unknown.count,8);
    assert.equal(rights({...league,settings:{type:1,draft_rounds:4}}).totalValue,null);
    assert.equal(rights({...league,settings:{type:0}}).disabled,true);
    assert.equal(pricing.price({season:2026,year:2025,round:1,teams:12,rounds:4}),null);
    const large={...league,rosters:Array.from({length:68},(_,i)=>({roster_id:i+1}))};
    assert.equal(rights(large,67).picks[0].value,Math.round(root.getIndustryPickValue(34,68,4)*.88));
    root.S.leagues=[l];
    const simulated=root.DraftCC.state.buildFuturePickPool({leagueId:'L',season:2026,rounds:8});
    assert.equal(simulated.length,97);
    assert.equal(simulated.find(p=>p.nativePickId==='a').ownerRosterId,'2');
    assert.equal(simulated.find(p=>p.nativePickId==='b').ownerRosterId,'1');
});

test('Signed net today matches history, trade partner and Decision Insights. Missing and real zero differ',()=>{
    const trade=current(transfer);
    assert.equal(trade.sides[1].totalValue,4000);
    assert.equal(trade.sides[1].spent,5192);
    assert.equal(trade.sides[1].net,-1192);
    assert.equal(trade.sides[2].net,1192);
    assert.equal(trade.sides[1].atTrade,null);
    assert.equal(ledger.bilateral(trade,1,2),-1192);
    const kpis=vm.runInContext('('+slice('js/tabs/alex-insights.js','function computeKpis(', '\n    }')+'\n})',root);
    const read=()=>kpis({myRoster:rosters[0],currentLeague:league,playersData:{}});
    root.App.LI={sourceLeagueId:'L',tradeHistory:[trade],playerScores};
    assert.equal(read().tradeNetDhq,-1192);
    const old={roster_ids:[1,2],sides:{1:{players:['p']},2:{picks:[{season:2027,round:1}]}}};
    assert.equal(current(old).sides[1].net,-1192);
    const equal=current({...transfer,adds:{},drops:{},draft_picks:[pick,{...pick,owner_id:1,previous_owner_id:2,roster_id:2}]});
    root.App.LI.tradeHistory=[equal];
    assert.equal(read().tradeNetDhq,0);
    const unknown=current({...transfer,adds:{missing:1},drops:{missing:2}});
    root.App.LI.tradeHistory=[trade,unknown];
    assert.equal(read().tradeNetDhq,null);
    assert.equal(read().tradePriced,1);
    assert.equal(unknown.winner,null);
});

test('No mixing of snapshot dates, verified FAAB counted once, conditional/unresolved legs withhold verdict',()=>{
    const t={...transfer,draft_picks:[{...pick,valueAtTrade:3100}],waiver_budget:[{sender:1,receiver:2,amount:100}]};
    const fixed=ledger.value(t,{playerScores,pricePick,snapshots:{p:{atTrade:4200}}});
    assert.equal(fixed.sides[1].net,-1392);
    assert.equal(fixed.sides[1].atTrade,900);
    const earlier=ledger.value(t,{playerScores,pricePick,snapshots:{p:{date:'2026-01-12',observed:3900}}});
    assert.equal(earlier.sides[1].atTrade,null);
    assert.equal(earlier.sides[1].firstObserved,600);
    assert.equal(earlier.firstAt,'2026-01-12');
    for (const invalid of [{waiver_budget:[{receiver:2,amount:50}]},{conditional:true},
        {draft_picks:[{...pick,conditional:true}]},{draft_picks:[{...pick,season:2024}]}]) {
        const row=current({...transfer,...invalid});
        assert.equal(row.sides[1].net,null);
        assert.equal(row.winner,null);
        assert.equal(row.fairness,null);
    }
});

test('Three teams have actual directional legs and no bilateral winner. No sender guess from original roster',()=>{
    const t={...transfer,roster_ids:[1,2,3],draft_picks:[{...pick,owner_id:3}],waiver_budget:[{sender:3,receiver:2,amount:100}]};
    const trade=current(t);
    assert.equal(trade.sides[1].net,-1192);
    assert.equal(trade.sides[2].net,-3800);
    assert.equal(trade.sides[3].net,4992);
    assert.equal(ledger.bilateral(trade,1,2),4000);
    assert.equal(ledger.bilateral(trade,1,3),-5192);
    assert.equal(trade.winner,null);
    assert.equal(current({...t,drops:null}).sides[1].net,null);
    assert.equal(current({...t,draft_picks:[{...pick,roster_id:1,previous_owner_id:null}]}).complete,false);
});

test('Unknown roster, wrong season model, duplicate legs and disconnected participants fail closed',()=>{
    assert.equal(inventory.draftCapital({league,roster:{roster_id:90}}).complete,false);
    assert.equal(inventory.draftCapital({league,roster:{roster_id:90}}).count,0);
    const intel={sourceLeagueId:'L',season:2025,dhqPickValues:{6:{value:7000}}};
    assert.equal(inventory.draftCapital({league,roster:rosters[0],intel}).picks[0].value,5192);
    const normalized=ledger.normalize(transfer);
    for(const t of [
        {...transfer,draft_picks:[pick,pick]},
        {...normalized,legs:[...normalized.legs,normalized.legs[0]]},
        {...transfer,roster_ids:[1,2,3]},
        {...transfer,roster_ids:[1,2,3,4],waiver_budget:[{sender:4,receiver:3,amount:10}]}
    ]){
        const receipt=current(t);
        assert.equal(receipt.complete,false);assert.equal(receipt.sides[1].net,null);
    }
    assert.equal(ledger.current(transfer,{...league,settings:{type:1,draft_rounds:4}},{playerScores}).complete,false);
});

test('Native selection ids consume only the reported copy and MFL never invents synthetic rights',async()=>{
    const progress=await inventory.readDraftProgress(league,{fetcher:async url=>({ok:true,json:async()=>url.endsWith('/drafts')
        ?[{season:2026,draft_id:'d',status:'drafting',type:'linear',settings:{rounds:4},slot_to_roster_id:{1:1}}]
        :[{round:1,draft_slot:1,pick_id:'a',player_id:'x'}]})});
    const copies=['a','b'].map(pick_id=>({season:2026,round:1,roster_id:1,owner_id:1,pick_id}));
    const cap=rights({...league,_draftInventory:progress.inventory,tradedPicks:copies});
    assert.equal(cap.picks[0].nativePickId,'b');
    assert.equal(cap.count,12);
    const l={...league,_mfl:true,settings:{type:2},drafts:[{draft_id:'d',season:'2026',status:'drafting',settings:{rounds:3},_slots:[
        {round:1,pick_no:1,draft_slot:1,roster_id:1,player_id:'x'}, {round:1,pick_no:2,draft_slot:2,roster_id:1,_traded:true},
        {round:1,pick_no:3,draft_slot:3,roster_id:1}]}],
        _mflFuturePicks:{'1':[{season:2027,round:1,roster_id:9},{season:2028,round:2,roster_id:1}]}};
    Object.assign(l,inventory.mflContext(l));
    const book=rights(l);
    assert.equal(book.complete,true);assert.equal(book.count,4);assert.equal(book.valued,true);
    assert.equal(book.picks[0].slot,2);assert.equal(book.picks[1].slot,3);
    assert.notEqual(book.picks[0].key,book.picks[1].key);
    assert.equal(book.picks[2].fromRosterId,'9');
    assert.equal(rights(l,1).count,0);
    assert.equal(inventory.picksByOwner(l).u1.length,4);
    const partial={...l,_mflFuturePicks:null};
    Object.assign(partial,inventory.mflContext(partial));
    assert.equal(rights(partial).complete,false);
    assert.equal(rights(partial).count,2);
});
