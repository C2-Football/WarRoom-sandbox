'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/standalone');
const source = file => readFileSync(resolve(__dirname, '..', 'js', file + '.js'), 'utf8');
function block(file, begin, end) {
    const js = source(file), start = js.indexOf(begin), stop = js.indexOf(end,start);
    assert(start >= 0 && stop > start, file + ' missing production block');
    return js.slice(start,stop);
}
const h = (type, props, ...children) => ({ type, props, children });
const text = node => node == null ? '' : Array.isArray(node) ? node.map(text).join(' ') : typeof node === 'object' ? text(node.children) : String(node);
const jsx = script => babel.transform(script,{ presets:['react'] }).code;

test('A finished draft never inherits another draft grade or a simulation', () => {
    const production = block('draft-room','const lastDraftRecap = useMemo', 'const completedBoardSaved');
    const lookup = (id, records) => vm.runInNewContext(production+'lastDraftRecap', {
        useMemo: fn => fn(), draftInfo: { draft_id: 'stale' }, liveDraftId:id, draftHistoryRecaps:records,
    });
    const mock = {sleeperDraftId:'73',mode:'mock'}, prior = {sleeperDraftId:'stale',mode:'live-sync'};
    const exact = {sleeperDraftId:'73',mode:'live-sync'};
    assert.equal(lookup(73,[mock,prior]),null);
    assert.equal(lookup(73,[mock,prior,exact]),exact);
    assert.equal(lookup('74',[exact]),null);
});
test('Completed board is ordered without rewriting the source, including acquired picks and unknown teams', () => {
    const code = jsx('const view='+block('draft-room','<section className="draft-result-list">','</section>')+'</section>;view');
    const board = [
        { pick_no:3, player_id: 'P3' },
        { pick_no:2, roster_id:'2', metadata:{first_name:'Green',last_name:'Three'} },
        { pick_no:1, roster_id:1, player_id: 'P1' },
    ];
    const render = picks => vm.runInNewContext(code, {
        React:{createElement:h}, completedBoardId:'73', histBoards:{73:picks}, launchLiveDraft(){},
        playersData:{P1:{full_name:'Gold One'}}, myRoster:{roster_id:1}, sameId:(a,b)=>String(a)===String(b),
        currentLeague:{season:2026,users:[{user_id:7,display_name:'Wolves'},{user_id:9,display_name:'Tigers'}],
            rosters:[{roster_id:'1',owner_id:'7'},{roster_id:2,owner_id:9}]},
    });
    assert.match(text(render(board)),/Gold One.*Wolves.*Green Three.*Tigers.*P3.*—/);
    assert.equal(board[0].pick_no,3);
    assert.match(text(render('error')),/Reload draft results/);
    assert.match(text(render('loading')),/Loading picks/);
});
test('Partner coverage prices current bilateral exchanges once per trade, omits unknowns and keeps actual zero', () => {
    const code = block('tabs/alex-insights','const partnerSample = []','const draftPicks =');
    const observed = vm.runInNewContext(code+'({partners,partnerSample})',{
        window:{App:{TradeLedger:{current:t=>t,bilateral:(t,me,them)=>t.sides[them]}},S:{}},
        myTrades:[{sides:{1:0,2:500,3:-20}},{sides:{1:0,2:0}},{sides:{1:0,2:null}}],
        currentLeague:{},LI:{},myRid:1,
    });
    assert.equal(observed.partnerSample.length,2);
    assert.equal(observed.partners.length,2);
    assert.equal(observed.partners[0].count,2);
    assert.equal(observed.partners[0].net,500);
    assert.equal(observed.partners[1].net,-20);
});
test('Ownership keeps distinct manager IDs, rostered and draft pool', () => {
    const code = jsx(block('tabs/league-map','const ownerOptions = Array.from(new Map(allPlayers','// Phase 8 deferred: free-text search')+'filtered.map(x=>x.id).join()');
    const read = assetOwner=>vm.runInNewContext(code,{
        allPlayers:[{id:1,rosterId:'2',teamName:'Echo'},{id:2,rosterId:5,teamName:'Echo'},{id:3,isPool:true}],
        assetOwner,shouldShowDraftPool:true,setAssetOwner(){},React:{createElement:h},
    });
    assert.equal(read('team-2'),'1');
    assert.equal(read('owned'),'1,2');
    assert.equal(read('pool'),'3');
    assert.equal(read(''),'1,2,3');
});
test('One Save action, the report handoff and the warning for unsubmitted claims survive copy cleanup', () => {
    assert.equal(source('tabs/strategy-editor').match(/onClick=\{handleSave\}/g).length,1);
    assert.match(source('tabs/dashboard'),/setActiveTab\('research-reports'\)/);
    assert.doesNotMatch(source('components/dashboard-lenses'),/A NEW PERSPECTIVE|Different questions|Name your blank canvas/);
    assert.match(source('free-agency'),/submit.*platform/i);
    assert.match(source('tabs/analytics'),/<summary>Picks by round<\/summary>/);
});

test('Market averages distinguish true zero, incomplete pricing and roster scope without a false loss alert', () => {
    const tradeBlock = block('tabs/analytics','const sourceIntel = window.App?.LI;', 'const winnerTradeN = ');
    const helpers = block('tabs/analytics','const toneFromDelta = ', 'const AnalyticsCommandPanel = ');
    const read = (trades, valuedTrades, avgValueDiff, league='A') => vm.runInNewContext(
        source('shared/owner-scouting') + helpers + tradeBlock + '({returnItem,lossSignal,tradeSummaryText})', {
            window:{App:{LI:{sourceLeagueId:league, ownerProfiles:{3:{trades,valuedTrades,avgValueDiff}}}}},
            currentLeague:{league_id:'A'}, myRoster:{roster_id:3}, _SS:{myRosterId:4}, mp:{totalTrades:trades,avgValueGained:0},
            goodColor:'green',badColor:'red',
        });
    for(const result of [read(0,0,null),read(8,0,0),read(2,2,null),read(2,2,-80,'B')]) {
        assert.equal(result.returnItem.value,'—');
        assert.equal(result.lossSignal,null);
        assert.doesNotMatch(result.tradeSummaryText,/gain|losing|efficient|balance|over-paying/);
    }
    assert.equal(read(3,1,0).returnItem.value,'0 DHQ');
    assert.equal(read(3,1,-25).lossSignal,null);
    assert.equal(read(3,2,-25).lossSignal.title,'Negative trade return');
    assert.equal(read(3,2,84).returnItem.value,'+84 DHQ');
    assert.equal(read(3,2,84).returnItem.detail,'2 of 3 priced today');
});

test('Trade pricing labels require a real denominator. Zero is a measured result.', () => {
    const {tradePriceSummary: summary} = require('../js/shared/owner-scouting.js');
    assert.equal(summary(null).label, '—');
    assert.equal(summary({trades:5, valuedTrades:0, avgValueDiff:0}).label, '—');
    assert.equal(summary({trades:5, valuedTrades:9, avgValueDiff:1}).average, null);
    assert.equal(summary({trades:5, valuedTrades:2, avgValueDiff:null}).average, null);
    assert.equal(summary({trades:5, valuedTrades:1, avgValueDiff:0}).label, '0 DHQ');
    assert.equal(summary({trades:5, valuedTrades:2, avgValueDiff:1234}).label, '+1,234 DHQ');
    assert.equal(summary({trades:5, valuedTrades:2, avgValueDiff:-216}).coverage, '2 of 5 priced');
});

test('Saved views consume one Enter without retriggering the focused button or interrupting IME', () => {
    const js = source('shared/saved-views');
    const start = js.indexOf('onKeyDown:', js.indexOf('// Save dialog'));
    const end = js.indexOf("},", start);
    let count = 0;
    const input = vm.runInNewContext('({' + js.slice(start, end + 1) + '})', { doSaveNew: () => count++ });
    const key = extra => {
        const log = [];
        input.onKeyDown({ key: 'Enter', preventDefault: () => log.push('prevent'), stopPropagation: () => log.push('stop'), ...extra });
        return log;
    };
    assert.deepEqual(key({nativeEvent:{isComposing:true}}), []);
    assert.deepEqual(key({key:'Tab'}), []);
    assert.deepEqual(key({keyCode:229}), []);
    assert.equal(count, 0);
    assert.deepEqual(key({}), ['prevent','stop']);
    assert.deepEqual(key({repeat:true}), ['prevent','stop']);
    assert.equal(count, 1);
});
