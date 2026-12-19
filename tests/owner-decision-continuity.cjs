'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const window = { App:{}, WR:{}, S:{nflState:{week:9}} };
const ctx = vm.createContext({window});
for (const file of ['js/league-skin.js','js/shared/wr-ai-context.js']) vm.runInContext(fs.readFileSync(file,'utf8'),ctx);
const src = fs.readFileSync('js/trade-calc.js','utf8');
vm.runInContext(src.slice(src.indexOf('    function tcOwnerBlock'),src.indexOf('    // Content identity')),ctx);
const league = {league_id:'A',season:'2026',settings:{type:2}};
const roster = {roster_id:1,owner_id:'one',players:['a','b'],settings:{wins:4,losses:4,ties:1}};
const api = window.WR.AIContext;
const key = api.stateHashFor(league,roster);
assert.equal(api.stateHashFor(league,{...roster,players:['b','a']}),key);
for (const delta of [{owner_id:'two'},{roster_id:2},{locked:true},{taxi:['b']},{locked_players:['a']},{settings:{wins:4,losses:4,ties:0}}])
    assert.notEqual(api.stateHashFor(league,{...roster,...delta}),key);
assert.notEqual(api.stateHashFor({...league,season:'2027'},roster),key);
assert.ok(ctx.tcOwnerBlock(league,{...roster,settings:{locked:' True '}}));
assert.equal(ctx.tcOwnerBlock(league,roster),null);
for (const label of ['4–4–1','—']) {
    const team = {recordLabel:label,healthBasis:'depth-only',healthScore:98,tier:'ELITE',panic:5,window:'CONTENDING'};
    const base = api.buildStructuredBase(league,team,roster);
    assert.equal(base.stateHash,key);
    assert.equal(base.record,label);
    assert.equal(base.healthScore,null);
    assert.equal(base.teamTier,null);
    assert.equal(ctx.tcOwnerRead(team).record,label);
    assert.equal(ctx.tcOwnerRead(team).panic,null);
    assert.equal(ctx.tcOwnerRead(team).health,'Depth only');
}
assert.equal(ctx.tcOwnerDepth({measured:true,nflStarters:2,ideal:3}).coverage,'2/3 depth');
assert.equal(ctx.tcOwnerDepth({measured:true,nflStarters:2,ideal:0}).pct,null);
assert.equal(ctx.tcOwnerDepth({measured:false,nflStarters:2,ideal:3}).coverage,null);
console.log('PASS owner record, partial health, restrictions, depth and cache identity');
