'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const window={App:{NFLByes:{weekForPlayer:p=>p.bye}},S:{currentLeagueId:'league-a',season:2026,nflState:{season:2026},user:{user_id:'owner'}},_playerTags:{}};
const ctx=vm.createContext({window,Promise,console});
for (const path of ['js/shared/chopped.js','js/shared/startsit-engine.js','js/shared/roster-lens-basis.js','js/shared/faab-policy.js','js/shared/waiver-roster-read.js','js/shared/roster-waiver-lens.js']) vm.runInContext(fs.readFileSync(path,'utf8'),ctx,{filename:path});
const Lens=window.App.RosterWaiverLens;
const player=(name,position,more={})=>({full_name:name,position,team:'KC',...more});
const players={w:player('Starter WR','WR'),r:player('Starter RB','RB'),b:player('Bench RB','RB'),add:player('Available RB','RB'),held:player('Other roster RB','RB'),backup:player('Backup QB','QB',{depth_chart_order:2})};
const league={league_id:'league-a',season:2026,total_rosters:2,settings:{type:0,waiver_budget:100},scoring_settings:{rec:1},roster_positions:['WR','FLEX','BN']};
const roster={roster_id:1,owner_id:'owner',players:['w','r','b'],settings:{waiver_budget_used:25}};
const rosters=[roster,{roster_id:2,owner_id:'other',players:['held']}];
const args={league,roster,rosters,players,userId:'owner',week:6,skin:{type:'redraft',phase:'in_season'},projectionsByPid:{w:20,r:15,b:5,add:18,held:40,backup:30},valuesByPid:{w:4000,r:3000,b:200,add:3500,held:6000,backup:5000},rosState:{leagueId:'league-a',season:2026,week:6,points:{w:200,r:180,b:75,add:210,held:500,backup:500}}};
let out=Lens.evaluate(args), pick=out.candidates.find(x=>x.pid==='add');
assert.equal(out.status,'ready'); assert(pick);
{
    const live={...league,rosters};
    const context={...args,league:live};
    window.App.PlayerValue={quote:pid=>({value:args.valuesByPid[pid]})};
    const check=()=>Lens.currentClaim(context,pick);
    const policy=window.App.WaiverDropPolicy;
    const ticket=policy.evidenceFor(pick.handoff);
    assert.equal(JSON.stringify(ticket),'{}','A review handle never exports player or roster evidence');
    const same={...pick.handoff,...ticket};
    assert.equal(policy.draftCurrent(same,players,roster,live),true);
    const initial=args.valuesByPid.add;
    args.valuesByPid.add=1;
    assert.equal(policy.draftCurrent({...same},players,roster,live),false,'A late handoff cannot rebase a stale reason');
    args.valuesByPid.add=initial;
    assert.equal(check(),true,'A live private draft can use the original verified recommendation');
    for(const field of ['ir','protected_players','locked_players','taxi']) {
        roster[field]=['b']; assert.equal(check(),false,field); delete roster[field];
    }
    players.b.position='QB'; assert.equal(check(),false); players.b.position='RB';
    players.add.position='K'; assert.equal(check(),false); players.add.position='RB';
    live.locked_players=['add']; assert.equal(check(),false); delete live.locked_players;
    rosters[1].players.push('add'); assert.equal(check(),false); rosters[1].players.pop();
    assert.equal(check(),true);
    assert.equal(Lens.currentClaim(context,{...pick,dropPid:'r'}),false);
    delete window.App.PlayerValue;
}
assert.equal(pick.dropPid,'b'); assert.equal(pick.weekly.before,35); assert.equal(pick.weekly.after,38); assert.equal(pick.weekly.delta,3,'Whole-team FLEX gain does not equal candidate minus dropped bench player');
assert.equal(pick.season.before,380); assert.equal(pick.season.after,410); assert.equal(pick.season.delta,30,'ROS is fantasy points, never DHQ');
assert.equal(pick.handoff.pid,'add');assert.equal(pick.handoff.dropPid,'b');assert.equal(pick.handoff.leagueId,'league-a');assert.equal(pick.requiresLockCheck,true);
assert.equal(pick.incoming[0].projection,18);assert.equal(pick.outgoing[0].projection,5,'Both displayed assets expose their measured weekly player projection');
assert(!out.candidates.some(x=>x.pid==='held'),'Every league roster participates in availability');
assert.equal(pick.price.bid,null);assert.equal(pick.price.remaining,75);
const priorId=pick.id;
Lens.rank(out,{horizon:'season'});assert.equal(pick.id,priorId);assert.equal(pick.dropPid,'b','Switching rank preserves the selected add/drop evidence');
assert.equal(Lens.evaluate({...args,roster:{...roster,locked_players:['w','r','b']},rosters:[{...roster,locked_players:['w','r','b']},rosters[1]]}).status,'empty');
assert.equal(Lens.evaluate({...args,gm:{untouchable:['w','r','b']}}).status,'empty');
assert(!Lens.evaluate({...args,gm:{faFilters:{excludePositions:['RB']}}}).candidates.some(x=>x.pid==='add'));
assert(!Lens.evaluate({...args,valuesByPid:{...args.valuesByPid,add:1}}).candidates.some(x=>x.pid==='add'),'One-week bump cannot silently sacrifice a stronger asset');
out=Lens.evaluate({...args,projectionsByPid:{...args.projectionsByPid,w:null}});
pick=out.candidates.find(c=>c.pid==='add');
assert.equal(out.readiness.weekly,true);
assert.equal(pick.weekly.partial,true);
assert.equal(pick.weekly.before,15);
assert.equal(pick.weekly.delta,3,'Measure the RB upgrade while keeping the unprojected WR in both lineups');
assert.match(out.comparisonNote,/unscored starters/i);
out=Lens.evaluate({...args,projectionsByPid:{...args.projectionsByPid,w:0}});assert.equal(out.readiness.weekly,true);assert.equal(out.before.weekly,15,'A measured zero remains zero');
out=Lens.evaluate({...args,gm:{untouchable:['w','r']},projectionsByPid:{...args.projectionsByPid,b:{available:false,points:{median:5}}}});
assert.equal(out.candidates.find(x=>x.pid==='add').outgoing[0].projection,null,'An unavailable player does not leak an unplayable median into PROJ');
out=Lens.evaluate({...args,projectionsByPid:{...args.projectionsByPid,b:0}});
assert.equal(out.candidates.find(x=>x.pid==='add').outgoing[0].projection,0,'A real zero player projection remains visible');
out=Lens.evaluate({...args,rosState:{...args.rosState,leagueId:'another-league'}});assert.equal(out.readiness.season,false);assert.equal(out.candidates[0].season.delta,null,'Cross-league ROS is rejected');
out=Lens.evaluate({...args,rosState:{...args.rosState,week:5}});assert.equal(out.readiness.season,false,'Prior-week ROS is rejected');
out=Lens.evaluate({...args,projectionsByPid:{...args.projectionsByPid,b:null},rosState:{...args.rosState,points:{...args.rosState.points,b:0}}});assert.equal(out.readiness.season,false,'Unprojectable zero-pin is not evidence of a zero season');
assert.equal(Lens.evaluate({...args,league:{...league,season:2025}}).status,'unavailable');
assert.equal(Lens.evaluate({...args,rosters:[roster]}).status,'unavailable','Partial league hydration cannot label rostered players available');
assert.equal(Lens.evaluate({...args,dataScope:'other-account:league'}).status,'unavailable');
assert.equal(Lens.evaluate({...args,userId:'stranger'}).status,'disabled');
assert.equal(Lens.evaluate({...args,league:{...league,settings:{...league.settings,waivers_enabled:false}}}).status,'disabled');
assert.equal(Lens.evaluate({...args,league:{...league,settings:{...league.settings,disable_adds:1}}}).status,'disabled','Native numeric platform restriction is respected');
assert.equal(Lens.evaluate({...args,provider:{capabilities:{hasWaivers:false}}}).status,'disabled');
assert.equal(Lens.evaluate({...args,skin:{type:'redraft',phase:'complete'}}).status,'disabled');
window.wrIsPro=()=>false;assert.equal(Lens.evaluate(args).status,'disabled','Lens cannot bypass the existing streaming recommendation tier');delete window.wrIsPro;
assert.notEqual(Lens.scope(args),Lens.scope({...args,accountId:'other-account'}));
assert.notEqual(Lens.scope(args),Lens.scope({...args,league:{...league,_platform:'mfl'}}));
assert(!Lens.evaluate({...args,league:{...league,settings:{...league.settings,player_copies:2}}}).candidates.some(x=>x.pid==='w'),'A second copy never recommends adding an already-owned player');
assert(Lens.evaluate({...args,league:{...league,settings:{...league.settings,player_copies:2}}}).candidates.some(x=>x.pid==='held'),'A copy-aware available player can be on another roster');
out=Lens.evaluate({...args,roster:{...roster,players:['w','r'],reserve:['b']},rosters:[{...roster,players:['w','r'],reserve:['b']},rosters[1]]});
pick=out.candidates.find(x=>x.pid==='add');assert.equal(pick.dropPid,null,'Reserve players do not consume active slots');
assert.equal(pick.outgoing.length,0);
const one={league:{...league,roster_positions:['QB','BN']},roster:{roster_id:1,owner_id:'owner',players:['q1','q2'],settings:{waiver_budget_used:0}},players:{q1:player('Strong week','QB',{depth_chart_order:1}),q2:player('Strong season','QB',{depth_chart_order:1}),add:player('New QB','QB',{depth_chart_order:1}),backup:players.backup},valuesByPid:{q1:5000,q2:3000,add:6000,backup:6000},projectionsByPid:{q1:22,q2:18,add:25,backup:40},rosState:{leagueId:'league-a',season:2026,week:6,points:{q1:200,q2:250,add:210,backup:500}}};
one.rosters=[one.roster,rosters[1]];
out=Lens.evaluate({...args,...one});pick=out.candidates.find(x=>x.pid==='add');
assert.equal(pick.dropPid,'q2');assert.equal(pick.weekly.delta,3);assert.equal(pick.season.delta,-40,'The exact week-selected drop exposes its ROS tradeoff');
assert.equal(Lens.rank(out,{horizon:'both'}).length,0);
assert(!out.candidates.some(x=>x.pid==='backup'),'High forecast does not verify a starting QB role');
assert.equal(pick.id,'add:q2');assert.match(pick.cautions.join(' '),/Lowers projected ROS/);
const eliminated={roster_id:3,owner_id:'chopped',players:null,settings:{eliminated:5,locked:1}};
const choppedArgs={...args,league:{...league,total_rosters:3,settings:{...league.settings,type:3}},
    skin:{type:'chopped',phase:'in_season'},rosters:[...rosters,eliminated]};
function checkChopped(result) {
    assert.equal(result.status,'ready',result.reason);
    assert.equal(result.candidates.find(c=>c.pid==='add')?.weekly.delta,3,'Released rosters do not block a verified weekly upgrade');
    assert(!result.candidates.some(c=>c.pid==='held'),'Active roster ownership still excludes held players');
    assert.equal(result.readiness.season,false,'Chopped only compares this week');
}
checkChopped(Lens.evaluate(choppedArgs));
assert.equal(Lens.evaluate({...choppedArgs,projectionsByPid:{...args.projectionsByPid,add:14}}).status,'empty','Season-only gains cannot appear as weekly recommendations');
assert.equal(eliminated.players,null,'Normalize the input without altering the platform roster');
assert.equal(Lens.evaluate({...choppedArgs,rosters:[...rosters,{...eliminated,settings:{}}]}).status,'unavailable','Missing active rosters still block ownership comparisons');
assert.equal(Lens.evaluate({...choppedArgs,rosters:[...rosters,{...eliminated,players:undefined}]}).status,'unavailable','Require an explicit null release from the provider');
assert.equal(Lens.evaluate({...choppedArgs,league:{...league,total_rosters:3}}).status,'unavailable','Other league formats do not reinterpret missing rosters');
assert.equal(Lens.evaluate({...choppedArgs,roster:eliminated,userId:'chopped'}).status,'disabled');
const choppedAverage={...choppedArgs,basis:'average',statsData:{r:{gp:4,rec:60},b:{gp:4,rec:20},add:{gp:4,rec:72}},
    players:{...players,unknownReplacement:player('Available WR','WR')},
    valuesByPid:{...args.valuesByPid,unknownReplacement:7000}};
choppedAverage.statsData.unknownReplacement={gp:4,rec:120};
window.App.LeagueStats={score:(line,scoring)=>line.rec*scoring.rec};
const partialAverage=Lens.evaluate(choppedAverage);
assert.equal(partialAverage.status,'ready',partialAverage.reason);
assert.match(partialAverage.comparisonNote,/Unscored starters/i);
const partialPick=partialAverage.candidates.find(c=>c.pid==='add');
assert.equal(partialPick.weekly.partial,true);
assert.equal(partialPick.weekly.before,15);
assert.equal(partialPick.weekly.after,18);
assert.equal(partialPick.dropPid,'b');
assert(!partialAverage.candidates.some(c=>c.pid==='unknownReplacement'),'Do not score an upgrade by replacing a starter with an unknown average');
const noAverage=Lens.evaluate({...choppedAverage,statsData:{}});
assert.equal(noAverage.status,'unavailable');
assert.equal(noAverage.suggestProjected,true);
assert.equal(noAverage.candidates.length,0);
// A Questionable tag can leave canonical ROS unknown while the healthy baseline is verified.
const conditionalArgs={...args,projectionsByPid:{...args.projectionsByPid,w:{available:true,conditionalParticipation:true,points:{median:20}}},rosState:{...args.rosState,points:{r:180,b:75,add:210},healthyPoints:{w:200}}};
const conditionalSnapshot=JSON.stringify(conditionalArgs.rosState);
const conditionalResult=Lens.evaluate(conditionalArgs);
const conditionalPick=conditionalResult.candidates.find(x=>x.pid==='add');
assert.equal(conditionalPick.season.before,380);
assert.equal(conditionalPick.season.after,410);
assert.equal(conditionalPick.season.delta,30);
assert.equal(conditionalPick.season.conditionalParticipation,true);
assert.equal(JSON.stringify(conditionalArgs.rosState),conditionalSnapshot,'Canonical availability and prices stay unchanged');
assert.equal(Lens.evaluate({...conditionalArgs,rosState:{...conditionalArgs.rosState,points:{...conditionalArgs.rosState.points,w:null}}}).candidates.find(x=>x.pid==='add').season.conditionalParticipation,true);
const absentBaseline=Lens.evaluate({...conditionalArgs,rosState:{...conditionalArgs.rosState,healthyPoints:{}}});
assert.equal(absentBaseline.readiness.season,false);
assert.match(absentBaseline.candidates[0].season.reason,/Starter WR/);
const wrongWeek=Lens.evaluate({...conditionalArgs,rosState:{...conditionalArgs.rosState,week:5}});
assert.equal(wrongWeek.readiness.season,false,'Conditional baseline never bypasses scope checks');
// A missing average must not block unrelated, fully measured swaps in any format.
for (const [type,code] of [['redraft',0],['keeper',1],['dynasty',2],['best_ball',0]]) {
    const averageArgs={...choppedAverage,league:{...league,settings:{...league.settings,type:code}},
        skin:{type,phase:'in_season'},rosters};
    const partial=Lens.evaluate(averageArgs), upgrade=partial.candidates.find(c=>c.pid==='add');
    assert.equal(partial.status,'ready',type+': '+partial.reason);
    assert.equal(upgrade?.weekly.delta,3,type+': compare only measured lineup slots');
    assert.equal(upgrade.weekly.partial,true);
    assert.equal(upgrade.dropPid,'b');
    assert.match(partial.comparisonNote,/Unscored starters/i);
    assert(!partial.candidates.some(c=>c.pid==='unknownReplacement'),type+': unknown starter cannot count as zero');
    const missing=Lens.evaluate({...averageArgs,statsData:{}});
    assert.equal(missing.status,'unavailable');
    assert.equal(missing.suggestProjected,true,type+': offer projections when no averages can be compared');
    const projected=Lens.evaluate({...averageArgs,basis:'projected',
        projectionsByPid:{...args.projectionsByPid,w:null,unknownReplacement:30},rosState:null});
    assert.equal(projected.status,'ready',type+': unrelated missing forecasts still permit measured upgrades');
    assert.equal(projected.candidates.find(c=>c.pid==='add')?.weekly.delta,3);
    assert(!projected.candidates.some(c=>c.pid==='unknownReplacement'),type+': a scored player cannot replace an unscored starter in a partial gain');
}
const unprojected=Lens.evaluate({...args,projectionsByPid:{},rosState:null});
assert.equal(unprojected.status,'unavailable');
assert.match(unprojected.reason,/too few player projections/i);
assert.equal(unprojected.candidates.length,0);
const balancedRoster={roster_id:1,owner_id:'owner',players:['mainQ','reserveQ','oldDef'],settings:{waiver_budget_used:0}};
const balancedArgs={...args,league:{...league,roster_positions:['QB','DEF','BN']},roster:balancedRoster,
    rosters:[balancedRoster,rosters[1]],players:{held:players.held,
        mainQ:player('Starting QB','QB',{depth_chart_order:1}),reserveQ:player('Backup QB on roster','QB',{depth_chart_order:1}),
        oldDef:player('Existing Defense','DEF'),newDef:player('Better Defense','DEF')},
    valuesByPid:{mainQ:5000,reserveQ:100,oldDef:500,newDef:1000},
    projectionsByPid:{mainQ:22,reserveQ:18,oldDef:3,newDef:8},
    rosState:{...args.rosState,points:{mainQ:220,reserveQ:180,oldDef:50,newDef:80}}};
const defensiveUpgrade=Lens.evaluate(balancedArgs).candidates.find(c=>c.pid==='newDef');
assert.equal(defensiveUpgrade?.dropPid,'oldDef','The actual waiver service replaces defense instead of spending QB reserve depth');
assert.equal(defensiveUpgrade.weekly.delta,5);
assert.equal(defensiveUpgrade.handoff.dropPid,'oldDef','Claim handoff uses the same safe outgoing player');
console.log('PASS roster waiver lens: real legal FLEX alternatives, stable drop/horizons, protected assets, zero/missing forecasts, scope, roster ownership, restrictions and claim handoff');
(async()=>{
    checkChopped(await Lens.load(choppedArgs));
    const dynasty={...args,league:{...league,settings:{...league.settings,type:2}},skin:{type:'dynasty',phase:'in_season'},valuesByPid:undefined};
    window.App.LI_LOADED=true;window.App.LI={sourceLeagueId:'previous-league',playerScores:args.valuesByPid};
    let pricing=await Lens.load(dynasty);assert.equal(pricing.status,'unavailable');assert.equal(pricing.candidates.length,0);
    assert.match(pricing.reason,/Current-league player values/,'Another league’s dynasty book cannot control safe drops');
    window.App.LI={sourceLeagueId:'league-a',playerScores:args.valuesByPid};window.App.LI_LOADED=false;
    pricing=await Lens.load(dynasty);assert.equal(pricing.status,'unavailable','A matching but unfinished valuation build is not ready');
    window.App.LI_LOADED=true;pricing=await Lens.load(dynasty);assert.equal(pricing.status,'ready','A finished current-league book enables real comparisons');
    const calls=[];
    window.App.WeeklyProj={currentWeek:()=>6,meaningfulProviderLine:l=>l?.rush_att>0?l:null,
        ensureWeekProjections:async week=>{calls.push(['provider',week]);return {add:{rush_att:14},w:{rec_tgt:4},r:{rush_att:12},b:{rush_att:3}};},
        projectPlayer:(pid,context)=>{calls.push(['project',pid,context.scoring.rec,context.week]);return ownProjection(pid);}};
    function ownProjection(pid){return own(args.projectionsByPid,pid)?{available:true,points:{median:args.projectionsByPid[pid]}}:null;}
    function own(map,key){return Object.prototype.hasOwnProperty.call(map,key);}
    window.App.PlayerValue={computePrices:context=>{calls.push(['ros',context.leagueId,context.week,Object.keys(context.playerScores)]);return {...args.rosState,values:args.valuesByPid};}};
    window.fetchSeasonStats=async season=>{calls.push(['stats',season]);return {w:{gp:4},r:{gp:4},b:{gp:4},add:{gp:4}};};
    window.App.LI={sourceLeagueId:'previous-league',playerScores:{oldLeagueOnly:9999}};
    const loaded=await Lens.load({...args,projectionsByPid:undefined,valuesByPid:undefined,rosState:undefined});
    assert.equal(loaded.status,'ready');assert(calls.some(x=>x[0]==='provider'));assert(calls.some(x=>x[0]==='ros'));
    assert(calls.filter(x=>x[0]==='project').every(x=>x[2]===1&&x[3]===6),'Shared forecast receives exact league scoring and week');
    assert.equal(calls.find(x=>x[0]==='ros')[3].length,0,'Seasonal compute receives an explicit empty book rather than falling back to another league’s dynasty values');
    assert.equal(loaded.candidates.find(x=>x.pid==='add').weekly.delta,3);
    assert.equal(loaded.candidates.find(x=>x.pid==='add').incoming[0].projection,18,'Async loading exposes the same shared projection in incoming roster metrics');
    let release;
    window.App.WeeklyProj.ensureWeekProjections=()=>new Promise(resolve=>release=resolve);
    const pending=Lens.load({...args,projectionsByPid:undefined});
    window.S.user={user_id:'new-account'};release({});
    const changed=await pending;assert.equal(changed.status,'unavailable');assert.equal(changed.candidates.length,0,'Late async result cannot leak after an account change');
    console.log('PASS roster waiver lens async load: existing projection/stats/ROS services, exact scoring, stale account response rejected; no provider claims');
})().catch(error=>{console.error(error);process.exitCode=1;});
