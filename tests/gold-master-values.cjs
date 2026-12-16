'use strict';
// GM08 / GM11. Deterministic fixtures. All public reads are stubbed.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const read = f => fs.readFileSync(f,'utf8');
const window = { App:{}, S:{currentLeagueId:'D',season:'2026',currentWeek:14} };
const {App,S} = window;
const run = (f, extra={}) => vm.runInNewContext(read(f), {window, console, ...extra}, {filename:f});
run('js/utils/player-value.js');
const pv=App.PlayerValue;
const players = {p:{full_name:'Pilot',position:'WR',team:'SEA'},q:{full_name:'Q',position:'QB',team:'SF'},
    r:{full_name:'R',position:'WR'},s:{full_name:'S',position:'WR'},z:{full_name:'Z',position:'WR'}};
const league=(id,type=2)=>({league_id:id,season:'2026',settings:{type},roster_positions:['WR'],
    rosters:[{roster_id:1,owner_id:'me',players:['p']},{roster_id:2,owner_id:'rival',players:['q']}]});
const intel=(id,n)=>({sourceLeagueId:id,season:2026,playerScores:{p:n,q:300},builtAt:'2026-11-18T09:00:00Z'});
App.LI=intel('other',912);
const board={leagueId:'D',season:'2026',week:14,values:{p:2000},evidence:'current-season'};
const quote=(format,overrides={})=>pv.quote('p',{skin:{type:format},league:league('D'),intel:intel('D',8000),board,week:14,...overrides});
assert.equal(quote('keeper').value,5600);
assert.equal(quote('keeper',{board:null}).value,null);
assert.equal(quote('keeper',{board:{...board,values:{p:0}}}).value,4800);
assert.equal(quote('keeper',{week:15}).value,null);
assert.equal(quote('redraft',{board:{...board,season:'2025'}}).value,null);
assert.equal(quote('redraft',{board:{...board,leagueId:'X'}}).value,null);
assert.equal(quote('dynasty',{intel:App.LI}).value,null);
assert.equal(quote('dynasty',{intel:{...intel('D',9000),_projectedYear:2028}}).value,null);
assert.equal(pv.getValue('p'),null);
const values={p:42,q:123,r:42,s:0,z:null};
const ranks=pv.positionRanks({ids:['z','s','r','p','p','q'],players,valueOf:id=>values[id],population:'rostered',measure:'Dynasty DHQ',season:2026});
assert.equal(ranks.p.count,3);
assert.equal(ranks.p.rank,1);
assert.equal(ranks.r.rank,1);
assert.equal(ranks.q.rank,1);
assert.equal(ranks.s.rank,3);
assert(!ranks.z);
assert.equal(pv.marketPositionRank({fcRank:11,fcPosRank:4}),4);
assert.equal(pv.marketPositionRank({fcRank:2,fcPosRank:999}),null);
for(const dir of [1,-1]){
    const list=['z','p','s','r'].map(pid=>({pid})).sort((a,b)=>pv.rankOrder(a,b,dir,r=>ranks[r.pid]?.rank));
    assert.equal(list.map(x=>x.pid).join(''),dir>0?'prsz':'sprz');
}
const model = read('js/tabs/global-view.js');
const ctx={window,console};
vm.createContext(ctx);
vm.runInContext(require('@babel/standalone').transform(model,{presets:['react']}).code,ctx);
const input={playersData:players,sleeperUserId:'me',scores:{p:912},week:14};
for(const order of [['D','E'],['E','D']]){
    const data=ctx.buildEmpirePortfolioModel({...input,allLeagues:order.map(id=>league(id)),leagueIntel:{D:intel('D',2097),E:intel('E',1225)}});
    for(const a of data.assets)assert.equal(a.value,a.leagueId==='D'?2097:1225);
    assert.equal(data.assets.length,2);
}
for(const [type,expected] of [[0,2000],[1,5600],[2,8000]]) {
    const result=ctx.buildEmpirePortfolioModel({...input,allLeagues:[league('D',type)],seasonalBooks:{D:board},leagueIntel:{D:intel('D',8000)}});
    assert.equal(result.assets[0].value,expected);
}
const gap=ctx.buildEmpirePortfolioModel({...input,allLeagues:[league('D')],leagueIntel:{}});
assert.equal(gap.assets[0].value,null);
assert.equal(gap.provinces[0].totalValue,null);
console.log('PASS scoped holdings, league order, empty and stale evidence, keeper and redraft, rank groups, ties and sort');
(async()=>{
    let settings={rounds:1,teams:12};
    const picks=Array.from({length:12},(_,i)=>({player_id:'x'+i,metadata:{position:'WR'},roster_id:i+1,pick_no:i+1,round:1}));
    run('reconai-shared/dhq-providers.js',{fetch:async url=>({ok:true,json:async()=>url.endsWith('/drafts')?[{draft_id:'2023r',status:'complete',settings}]:picks})});
    const history=()=>window.SleeperProvider.getDraftPicks({id:'a',season:'2023'});
    for(const years of [0,1,2,3,4]){
        S.players=Object.fromEntries(picks.map(p=>[p.player_id,{years_exp:years}]));
        const rows=await history();
        assert.equal(rows.length,12);
        assert(rows.every(r=>r.season==='2023'&&r.cohortBasis==='unverified'));
    }
    settings={...settings,rounds:22};assert.equal((await history()).length,0);
    settings.player_type='rookie';assert.equal((await history()).length,12);
    settings.player_type='veterans';assert.equal((await history()).length,0);
    const jobs=[{state:{currentLeagueId:'D'},scope:'correct',format:'dynasty'}],out=[];
    App.loadLeagueIntelFor=async()=>({...intel('D',900),scoringScope:'wrong'});
    await ctx.loadEmpirePrices(jobs,()=>true,(_,li)=>out.push(li));
    assert.deepEqual(out,[null]);
    let live=true;
    App.loadLeagueIntelFor=async()=>{live=false;return {...intel('D',900),scoringScope:'correct'};};
    await ctx.loadEmpirePrices(jobs,()=>live,(_,li)=>out.push(li));
    assert.deepEqual(out,[null]);
    console.log('PASS 2023 cohort across five ages, startup, rookie, veteran, cross-account and stale completions');
})().catch(e=>{console.error(e);process.exitCode=1;});
