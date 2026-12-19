'use strict';
// Exercise the actual league scorer, historical-basis service, optimization and
// roster lens. Every fixture is offline. The evidence uses synthetic players.
const test = require('node:test'), assert = require('node:assert/strict');
const vm = require('node:vm'), fs = require('node:fs');
const now = Date.parse('2026-10-18T15:00:00Z');
const plain = value => JSON.parse(JSON.stringify(value));
function fixture() {
    const state = { currentLeagueId:'taxi-league', currentWeek:6, season:2026, nflState:{ season:2026, week:6, season_type:'regular' }, user:{ user_id:'mine' } };
    const c = vm.createContext({ App:{Platforms:{register(){}}}, console, S:state, Date, Promise }); c.window = c;
    for (const file of ['reconai-shared/sleeper-api.js',...['startsit-engine','league-stats','weekly-proj','waiver-roster-read','roster-lens-basis','roster-lineup-lens'].map(f=>'js/shared/'+f+'.js')]) {
        vm.runInContext(fs.readFileSync(file,'utf8'),c,{filename:file});
    }
    const api = c.App.RosterLineupLens;
    const player = (name,position,team='KC') => ({ full_name:name,team,position,active:true,years_exp:1 });
    const players = { starter:player('Submitted WR','WR'), good:player('Best active WR','WR'), young:player('Taxi WR','WR','LV'),
        ir:player('IR WR','WR'), passer:player('Lineup QB','QB','BUF') };
    const roster = { roster_id:1,owner_id:'mine',players:Object.keys(players),starters:['passer','starter'],taxi:['young'],reserve:['ir'] };
    const rival = { roster_id:2,owner_id:'other',players:[] };
    const league = { league_id:'taxi-league',season:2026,status:'in_season',total_rosters:2,rosters:[roster,rival],
        roster_positions:['QB','WR','BN','BN','IR','TAXI'],settings:{type:2,taxi_slots:1,taxi_years:2},scoring_settings:{rec:1,rec_yd:.1,pass_yd:.04} };
    const games = [['KC','LV'],['BUF','MIA']].map(([home,away])=>({home,away,state:'pre',kickoff:'2026-10-18T20:25:00Z'}));
    const args = { league,roster,players,userId:'mine',week:6,currentWeek:6,currentSeason:2026,now,games,gamesUpdatedAt:now,
        scheduleWeek:6,scheduleSeason:2026,statsSeason:2026,skin:{type:'dynasty',phase:'in_season'},projectionsByPid:{starter:7,good:13,young:17,ir:52,passer:23} };
    const history = (scores=[1,3,17,18,19]) => {
        args.averageHistory = { context:c.App.RosterLensBasis.sourceContext(args),complete:true,throughWeek:5,
            points:Object.fromEntries(scores.map((score,i)=>[i+1,{young:score}])) };
    };
    history();
    const run = (overrides={}) => api.evaluateTaxi({...args,...overrides});
    const yes = (overrides={}) => { const result=run(overrides);assert.equal(result.status,'ready',JSON.stringify(result));return result.candidates[0]; };
    const no = (overrides={}) => assert.equal(run(overrides).candidates.length,0,JSON.stringify(overrides));
    return {c,api,state,player,players,league,games,roster,rival,args,history,run,yes,no};
}

test('Taxi gains are incremental to the optimal active roster, with a distinct submitted bench change and no transactions',async()=>{
    const f=fixture(), before=JSON.stringify(f.args), move=f.yes();
    assert.equal(move.pid,'young');assert.equal(move.slotName,'WR');assert.equal(move.slotIndex,1);
    assert.equal(move.weekly.delta,4,'The regular bench already gains 6 points.');
    assert.deepEqual(plain(move.weekly),{before:36,after:40,delta:4,partial:false});
    assert.equal(move.displaced.pid,'good');
    assert.deepEqual(plain(move.benched.map(p=>p.pid)),['starter']);
    assert.deepEqual(plain(move.changes.map(c=>[c.slotIndex,c.from?.pid,c.to?.pid])),[[1,'starter','young']]);
    assert.deepEqual(plain([move.form.window,move.form.average,move.form.games,move.form.seasonAverage,move.form.aboveSeason,move.form.aboveDisplaced]),['3',18,3,11.6,true,true]);
    assert.equal(move.needsSpace,false);assert.equal(move.activeCount,3);assert.equal(move.capacity,4);
    assert.equal(move.returnEligibility,'unknown');assert.equal(move.requiresRuleCheck,true);
    assert(!move.handoff && !move.dropPid);
    const standard = f.api.evaluate(f.args), loaded=await f.api.load(f.args);
    for(const result of [standard,loaded]) {
        assert.deepEqual(plain(result.taxi.candidates),plain([move]));
        assert.deepEqual(plain(result.recommendations.map(c=>c.incoming[0].pid)),['good']);
        assert(!result.candidates.some(c=>c.incoming[0].pid==='young'));
    }
    assert.equal(JSON.stringify(f.args),before,'Roster and planning inputs are unchanged');
    f.league.roster_positions.splice(2,1);
    assert.equal(f.yes().needsSpace,true,'The active roster is full, even though IR and taxi have separate slots');
    f.players.young.years_exp=3;
    assert.equal(f.yes().returnEligibility,'ineligible');
    f.league.roster_positions.splice(2,1);f.no();
});

test('Sustained current form and a real gain are both necessary on every scoring scale',()=>{
    const f=fixture();
    for (const scores of [[null,null,null,null,51],[1,2,0,0,90],[1,2,-1,17,17],[22,23,24,null,null],[1,2,13,13,13]]){ f.history(scores); f.no(); }
    f.history([null,null,19,0,18]);f.args.averageHistory.played={4:{young:false}};
    assert.equal(f.yes().form.games,2,'A missed game is excluded but true zero scores otherwise count');
    f.history();
    for (const value of [11,13,13.1,14.1,null,NaN]) f.no({projectionsByPid:{...f.args.projectionsByPid,young:value}});
    f.args.projectionsByPid={starter:.9,good:1.1,young:1.5,ir:70,passer:2.4};f.history([0,0,1.4,1.5,1.6]);
    assert.equal(f.yes().weekly.delta,.4);
    f.args.projectionsByPid.good=null; f.no();
    f.args.projectionsByPid.good=1.1; f.args.projectionsByPid.passer=null;
    assert.equal(f.yes().weekly.partial,true,'Missing QB points cannot manufacture or erase a WR-only edge');
    f.league.roster_positions[1]='SUPER_FLEX';f.no();
});

test('Verified completed weekly scores and current-season production use the league’s actual scoring',()=>{
    const f=fixture(), {state,league,args,c}=f,WP=c.App.WeeklyProj;
    Object.assign(state,{
        weeklyPlayerPointsScope:WP.weeklyPointsScope(league.league_id,league.season,league.scoring_settings),
        weeklyPlayerPoints:args.averageHistory.points,weeklyPlayerPointsComplete:true,weeklyPlayerPointsThroughWeek:5,
        weeklyPlayerPointsLeagueId:league.league_id,weeklyPlayerPointsSeason:2026
    });
    delete args.averageHistory;
    assert.equal(f.yes().form.average,18);
    state.weeklyPlayerPointsThroughWeek=4;f.no();
    state.weeklyPlayerPointsThroughWeek=5;state.weeklyPlayerPointsLeagueId='other';f.no();
    state.weeklyPlayerPointsLeagueId='taxi-league';state.weeklyPlayerPointsComplete=false;f.no();
    args.statsData={young:{gp:5,rec:40,rec_yd:500}};
    assert.equal(f.yes().form.average,18);assert.equal(f.yes().form.window,'season');
    args.statsData.young.gp=2;f.no();args.statsData.young.gp=5;
    f.no({statsSeason:2025}); f.no({statsData:{young:{gp:5,season:2025,rec:111}}});
    league.scoring_settings.rec=0;f.no();
    league.scoring_settings.rec=1;
    delete args.projectionsByPid;
    args.providerProjections={starter:{rec:3,rec_yd:40},good:{rec:6,rec_yd:70},young:{rec:7,rec_yd:100},passer:{pass_yd:300},ir:{rec:50}};
    const pick=f.yes();
    assert.equal(pick.projection,17);assert.equal(pick.weekly.delta,4);
    const raw=WP.optimalForRoster(f.roster,league,{...args,playersData:args.players});
    assert(!raw.projections.young);assert(!raw.optimal.used.has('young'));
    assert.equal(pick.displaced.projection,raw.projections.good.points.median);
    league.scoring_settings.unverified_category=42;f.no();
});

test('FLEX chain moves only the necessary starters and a locked player never shifts',()=>{
    const f=fixture(),{players,args,league,roster}=f;
    league.roster_positions=['WR','WRRB_FLEX','BN','BN'];
    Object.assign(players.starter,{position:'WR'});Object.assign(players.passer,{position:'RB'});
    roster.starters=['starter','passer'];args.projectionsByPid={starter:20,passer:9,good:8,young:17};
    const move=f.yes();assert.equal(move.slotName,'WRRB_FLEX');assert.equal(move.displaced.pid,'passer');
    assert.equal(move.changes.length,1,'Preserve a stronger player in their submitted WR slot');
    Object.assign(players.young,{position:'RB'});Object.assign(players.starter,{position:'WR',fantasy_positions:['RB','WR']});
    league.roster_positions=['RB','WR','BN'];roster.starters=['starter','good'];
    args.projectionsByPid.passer=4;
    const chain=f.yes();assert.equal(chain.slotName,'RB');assert.equal(chain.weekly.delta,9);
    assert.deepEqual(plain(chain.changes.map(c=>[c.from.pid,c.to.pid])),[['starter','young'],['good','starter']]);
    roster.locked_players=['starter'];f.no();
    roster.locked_players=[];roster.starters=['passer','good'];f.games[1].state='in';f.no();
    f.games[1].state='pre';f.games[0].statusName='POSTPONED';f.no();
});

test('An actual gap has no fictional outgoing player or injury projection',()=>{
    const {args,players,roster,yes}=fixture();
    roster.starters=['passer','0'];players.good.injury_status='OUT';players.starter.bye_week=6;
    args.projectionsByPid.starter=null;args.projectionsByPid.good=null;
    const move=yes();
    assert.equal(move.displaced,null);assert.equal(move.benched.length,0);assert.equal(move.weekly.delta,17);
    assert.equal(move.changes[0].from,null);assert.equal(move.changes[0].to.pid,'young');
});


test('Roster, user, calendar and lock boundaries fail closed',()=>{
    const {args,roster,players,league,games,state,rival,c,no,yes}=fixture();
    const invalidInputs = [
        {dataScope:'old-owner'}, {rostersLeagueId:'elsewhere'}, {userId:'stranger'}, {currentSeason:2025},
        {skin:{type:'chopped'}},{skin:{type:'best_ball'}},{skin:{type:'redraft'}},{skin:{type:'dynasty',phase:'offseason'}},
        {skin:{type:'dynasty',features:{showTaxi:false}}},{basis:'average'},{isPro:false},
        {week:7,currentWeek:7,scheduleWeek:7},{projectionsWeek:7},{projectionsSeason:2025},{gamesUpdatedAt:now-90000},
        {scheduleSeason:2025},{scheduleWeek:7},{games:[]},{games:[games[0],games[0],games[1]]},
        {taxiPolicy:{canActivate:false}},{taxiPolicy:{activationDeadlineMs:now}},{taxiPolicy:{activationDeadlineMs:'unknown'}},
        {lockedPids:['young']},{protectedPids:['young']},{gm:{untouchable:['young']}},{gm:{untouchable:new Set(['young'])}},{lockedPids:new Set(['young'])},
        {platformStarters:['passer','young']},{platformStarters:['starter','passer']},{platformStarters:['passer','passer']},
        {platformStarters:['passer','ir']},{platformStarters:['passer','unknown']},{platformStarters:['passer']},
        {rosters:[roster,roster]},{rosters:[{...roster,taxi:[]},rival]},{rosters:[{...roster,owner_id:'other'},rival]},
        {rosters:[roster,{...rival,players:['young']}]},{rosters:[roster,null]},{rosters:[]},
        {averageHistory:{...args.averageHistory,throughWeek:4}},{averageHistory:{...args.averageHistory,complete:false}},
        {averageHistory:{...args.averageHistory,context:{...args.averageHistory.context,leagueId:'other'}}},
    ];
    for (const input of invalidInputs) no(input);
    const tryPatch = (source,patch,check=no)=>{
        const copy={...source};Object.assign(source,patch);check();
        for(const k of Object.keys(patch)) {if(k in copy) source[k]=copy[k];else delete source[k];}
    };
    for(const patch of [
        {co_owners:'other'},{players:['passer','starter','good','ir']},{players:[...roster.players,'young']},{players:null},
        {taxi:['young','young']},{taxi:'young'},{ir:['young']},{reserve:['young']},{locked_players:['young']},
        {protected_players:['young']},{settings:{locked:1}},{owner_id:null},{roster_id:null}
    ]) tryPatch(roster,patch);
    for(const patch of [
        {status:'complete'},{roster_positions:['QB','mystery','BN']},{roster_positions:['WR','QB','BN']},
        {locked_players:['young']},{protected_players:['young']},{total_rosters:3}
    ]) tryPatch(league,patch);
    for(const patch of [{type:3},{best_ball:true},{taxi_slots:0},{taxi_locked:1},{disable_taxi_activations:true},{best_ball:1},{end_week:5}]) tryPatch(league.settings,patch);
    for(const patch of [{active:false},{team:null},{team:'FA'},{position:null},{full_name:''},{team:'PHI'},{bye_week:6,bye_season:2026},
        {injury_status:'OUT'},{injury_status:'Questionable'},{status:'Suspended'},{injury_status:'Doubtful'},{injury_status:'IR'}]) tryPatch(players.young,patch);
    for(const patch of [
        {currentLeagueId:'other'},{user:{user_id:'other'}},{myRosterId:2},{nflState:{week:6,season:2025}},{nflState:{week:6,season_type:'post'}}
    ]) tryPatch(state,patch);
    for(const patch of [{state:'in'},{state:'post'},{completed:true},{kickoff:null},{kickoff:'2001-01-01T03:00Z'},{statusName:'DELAYED'}]) tryPatch(games[0],patch);
    for(const patch of [{week:5},{season:2025},{scoringSupport:{supported:false}},{available:false},{comparisonBasis:'average'},
        {conditionalParticipation:true},{leagueId:'foreign'},{pid:'other'},{injuryStatus:'Doubtful'}])
        no({projectionsByPid:{...args.projectionsByPid,young:{points:{median:25},...patch}}});
    tryPatch(c,{wrIsPro:()=>false});tryPatch(c,{_playerTags:{young:'untouchable'}});
    tryPatch(players.young,{bye_week:6,bye_season:2025},yes);
    tryPatch(league.settings,{taxi_deadline:1},yes); // An assignment deadline does not verify a promotion ban.
    tryPatch(league.settings,{disable_waivers:1,waivers_enabled:false},yes);
    assert.equal(yes({taxiPolicy:{canReturn:false}}).returnEligibility,'ineligible');
    games[1].state='in';assert.equal(yes().weekly.delta,4,'Locked QB remains fixed during an unrelated WR review');
    roster.owner_id='other';roster.co_owners=['mine'];yes();
});

test('Independent alternatives never double-count a roster place or use a future or projected season as game evidence',()=>{
    const f=fixture(),{roster,args,players,league}=f;
    players.hotter=f.player('Second Taxi WR','WR','LV');
    roster.players.push('hotter');roster.taxi.push('hotter');league.settings.taxi_slots=2;
    args.projectionsByPid.hotter=21;
    for(const scores of Object.values(args.averageHistory.points)) scores.hotter=22;
    const rows=f.run().candidates;
    assert.deepEqual(plain(rows.map(row=>[row.pid,row.weekly.delta,row.displaced.pid])),[['hotter',8,'good'],['young',4,'good']]);
    roster.protected_players=['hotter'];assert.equal(f.yes().pid,'young');
    const marker={rec:999};f.no({averageHistory:null,priorData:{young:marker},projectionsData:{young:marker}});
});

test('Quarterback role and eligibility use this league’s slots',()=>{
    const f=fixture(), {players,league,args,roster}=f;
    players.young.position='QB';players.young.depth_chart_order=1;f.no();
    league.roster_positions[1]='FLEX';f.no();
    league.roster_positions[1]='SUPER_FLEX';assert.equal(f.yes().slotName,'SUPER_FLEX');
    players.young.depth_chart_order=2;f.no();
    players.young.depth_chart_order=1;
    players.passer.position='RB';league.roster_positions=['RB','QB','BN','BN'];
    roster.starters=['passer','0'];const move=f.yes();assert.equal(move.slotName,'QB');assert.equal(move.weekly.delta,17);
    assert.equal(move.activeCount,3);
    args.projectionsByPid.young={points:{median:14.3},available:true};f.yes();
});


test('Taxi preview agrees with an exhaustive active-only vs activated assignment oracle across 600 rosters',()=>{
    const f=fixture(),{players,league,roster,args,player}=f;
    const flex = {FLEX:['RB','WR','TE'],WRRB_FLEX:['WR','RB'],REC_FLEX:['WR','TE'],SUPER_FLEX:['QB','RB','WR','TE'],
        IDP_FLEX:['DB','LB','DL'],WILDCARD:['QB','RB','WR','TE','K','DEF','DL','LB','DB']};
    const allowed = slot => flex[slot] || [slot];
    const fits = (pid,slot) => [players[pid].position, ...(players[pid].fantasy_positions || [])].some(pos=>allowed(slot).includes(pos));
    let seed=75214, offers=0, chains=0;
    const rand=n=>((seed=Math.imul(seed,1664525)+1013904223>>>0) % n), pick=values=>values[rand(values.length)];
    const formats = [
        ['QB','RB','WR','TE','SUPER_FLEX'],['RB','WR','WRRB_FLEX','REC_FLEX'],['WR','WR','TE','FLEX','FLEX'],
        ['DL','DB','LB','IDP_FLEX'],['DL','WR','IDP_FLEX','WILDCARD'],['RB','WR','TE','FLEX']
    ];
    roster.reserve=[];f.history([30,30,30,30,30]);
    for(let run=0;run<600;run++){
        const slots=formats[run%formats.length], positions=[...new Set(slots.flatMap(allowed))];
        league.roster_positions=[...slots,'BN','BN','BN'];
        const points=args.projectionsByPid={},active=[];
        const add=(pid,position)=>{
            const p=players[pid]=player('Player '+pid,position);
            if(rand(5)<2)p.fantasy_positions=[position,pick(positions)];
            points[pid]=rand(26)-2;
            return pid;
        };
        roster.starters=slots.map((slot,i)=>{
            if(rand(7)===0)return '0';
            const pid=add('a'+i,pick(allowed(slot)));
            active.push(pid);return pid;
        });
        const extras=rand(4);
        for(let i=0;i<extras;i++) active.push(add('b'+i,pick(positions)));
        add('young',pick(positions));points.young=rand(28)+1;
        roster.players=[...active,'young'];
        const locks=roster.locked_players=active.filter(()=>rand(7)===0);
        const best=(promote)=>{
            const pool=active.filter(pid=>!locks.includes(pid));if(promote)pool.push('young');
            let top={count:-1,total:-Infinity};
            function visit(i,used,total,count){
                if(i===slots.length){
                    if(count>top.count||count===top.count&&total>top.total)top={count,total};
                    return;
                }
                const old=roster.starters[i];
                if(locks.includes(old)){visit(i+1,used,total+points[old],count+1);return;}
                visit(i+1,used,total,count);
                for(const pid of pool){
                    if(used.has(pid)||!fits(pid,slots[i]))continue;
                    used.add(pid);visit(i+1,used,total+points[pid],count+1);used.delete(pid);
                }
            }
            visit(0,new Set(),0,0);return top;
        };
        const before=best(false),after=best(true),delta=after.total-before.total;
        const replaced=points.young-delta;
        const should = delta>0 && (after.count>before.count || points.young*10>=replaced*11);
        const move=f.run().candidates[0];
        assert.equal(Boolean(move),should,'offer #'+run+' '+JSON.stringify({roster,points,slots,before,after}));
        if(!move)continue;
        offers++;assert.equal(move.weekly.delta,delta,'incremental gain #'+run);
        if(!move.weekly.partial){assert.equal(move.weekly.before,before.total);assert.equal(move.weekly.after,after.total);}
        assert.equal(move.displaced?.projection??null,after.count>before.count?null:replaced);
        const lineup=[...roster.starters];
        for(const change of move.changes){
            const i=change.slotIndex;assert.equal(slots[i],change.slotName);assert(!locks.includes(lineup[i]));
            assert.equal(lineup[i],change.from?.pid||'0');lineup[i]=change.to?.pid||'0';
            if(change.to) {assert(!locks.includes(change.to.pid));assert(fits(change.to.pid,slots[i]));}
        }
        assert.equal(lineup[move.slotIndex],'young');
        assert.equal(lineup.filter(id=>id!=='0').length,new Set(lineup.filter(id=>id!=='0')).size,'No duplicate starters');
        if(move.changes.length>1)chains++;
    }
    console.log('Verified '+offers+' activations, '+(600-offers)+' holds and '+chains+' multi-slot changes.');
    assert(offers>120&&chains>40,'The oracle includes positive and negative cases and multi-slot changes');
});


test('A stale raw bye cannot override the authoritative calendar in regular or taxi comparisons',()=>{
    const {players,args,api,c,yes,no}=fixture();
    players.good.bye_week=6;players.young.bye_week=6;
    c.App.NFLByes={weekForPlayer:()=>null};
    assert.equal(yes().weekly.delta,4);
    assert.equal(api.evaluate(args).recommendations[0].incoming[0].pid,'good');
    c.App.NFLByes.weekForPlayer=()=>6;
    no();
    assert.equal(api.evaluate(args).recommendations.length,0);
});

test('A projection cache refresh uses the same weekly score source without fetching twice',async()=>{
    const f=fixture(),{args,c}=f;
    delete args.projectionsByPid;
    const stats = {starter:{rec:3,rec_yd:40},good:{rec:6,rec_yd:70},young:{rec:7,rec_yd:100},passer:{pass_yd:300},ir:{rec:50}};
    let requests=0;
    c.fetch=async()=>{requests++;return {ok:true,json:async()=>stats};};
    f.no();await Promise.resolve();assert.equal(requests,0);
    await c.App.WeeklyProj.ensureWeekProjections(6,{ season:2026 });
    const direct=f.yes();
    const loaded=await f.api.load({...args,statsData:{},priorData:{}});
    assert.deepEqual(plain(loaded.taxi.candidates),plain([direct]));
    assert.equal(requests,1);
    assert.equal(direct.projectionSource,'weekly-provider');
    assert.equal(direct.weekly.delta,4);
});

test('A matchup alone cannot displace a better producer or turn weak production into a breakout',()=>{
    const f=fixture(), {args,roster,rival,players}=f;
    for(const line of Object.values(args.averageHistory.points)) line.good=21;
    f.no();
    for(const line of Object.values(args.averageHistory.points)) line.good=14;
    assert.equal(f.yes().form.displacedAverage,14);
    roster.starters=['passer','0'];players.good.injury_status='OUT';players.starter.injury_status='OUT';
    rival.players=['q','a','b','c','d'];rival.starters=[...rival.players];
    for(const id of rival.players)players[id]=f.player('Peer '+id,id==='q'?'QB':'WR');
    for(const line of Object.values(args.averageHistory.points)) Object.assign(line,{a:17,b:19,c:21,d:23,q:3});
    f.no();
    for(const line of Object.values(args.averageHistory.points)) Object.assign(line,{a:11,b:13,c:15,d:17});
    assert.equal(f.yes().form.starterMedian,14);
});

test('Taxi advice expires at the first approaching lock, schedule refresh or explicit deadline',()=>{
    const f=fixture();
    assert.equal(f.run().expiresAt,now+90000);
    assert.equal(f.run({gamesUpdatedAt:now-89000}).expiresAt,now+1000);
    f.games[0].kickoff=new Date(now+45000).toISOString();
    assert.equal(f.run().expiresAt,now+45000);
    assert.equal(f.run({taxiPolicy:{activationDeadlineMs:now+1500}}).expiresAt,now+1500);
    f.no({now:now+1500,taxiPolicy:{activationDeadlineMs:now+1500}});
});

test('Use one fresh, uninterrupted submitted lineup for active swaps and taxi calls',async()=>{
    const f=fixture();
    vm.runInContext(fs.readFileSync('js/shared/league-live-scores.js','utf8'),f.c);
    const row={ roster_id:1,starters:f.roster.starters };
    let board;
    f.c.App.LeagueLiveScores.createClient=()=>({
        subscribe(_league,_week,callback){ callback(board); return ()=>{}; },
        async refresh(){},
    });
    const read=patch=>{
        board={status:'ready',supported:true,week:6,rows:[row],updatedAt:Date.now(),...patch};
        return f.api.load(f.args);
    };
    assert.equal((await read({})).taxi.candidates[0].pid,'young');
    for(const patch of [{rows:[row,row]}, {week:5}, {updatedAt:Date.now()-96000}, {error:'stale'}, {updatedAt:null},
        {updatedAt:Date.now()+60000}, {leagueId:'other'}, {season:2025}, ...[{week:5},{league_id:'other'},{season:2025}].map(meta=>({rows:[{...row,...meta}]})),
        {rows:[{...row,starters:['passer','passer']}]}, ...['cancelled','postponed','suspended'].map(status=>({rows:[{...row,status}]}))]){
        const loaded=await read(patch);
        assert.equal(loaded.status,'unavailable',JSON.stringify(patch));
        assert.equal(loaded.taxi?.candidates?.length || 0,0);
    }
});

test('Withdraw outdated permissions when any current copy changes',()=>{
    const f=fixture();
    f.roster.owner_id='other';f.roster.co_owners=['mine'];
    const selected=[...f.league.rosters];
    f.yes({rosters:selected});
    for(const change of [{co_owners:[]},{locked:1},{settings:{locked:true}},{taxi:[]},{players:['passer']}]){
        f.league.rosters[0]={...f.roster,...change};
        f.no({rosters:selected});
    }
    f.league.rosters[0]=f.roster;
    f.state.leagues=[{...f.league,settings:{...f.league.settings,taxi_locked:true}}];
    f.no();
    f.state.leagues=[];
    f.no({skin:{type:'redraft',phase:'in_season'}});
    delete f.league.rosters;
    f.no();
});

test('A rendered preview cannot outlive team access or a new roster lock',()=>{
    const f=fixture();
    const instant=Date.now();
    const read=f.run({now:instant,gamesUpdatedAt:instant,games:f.games.map(g=>({...g,kickoff:new Date(instant+3600000).toISOString()}))});
    assert.equal(read.status,'ready');
    const current=()=>f.api.currentTaxi(read,f.league,f.roster,6);
    assert.equal(current(),true);
    f.players.young.injury_status='Out';
    assert.equal(current(),false);
    delete f.players.young.injury_status;
    f.args.projectionsByPid.young=8;
    assert.equal(current(),false);
    f.args.projectionsByPid.young=17;
    f.state.players={...f.players,young:{...f.players.young,injury_status:'IR'}};
    assert.equal(current(),false);
    delete f.state.players;
    assert.equal(current(),true);
    f.state.nflState.week=7;
    assert.equal(current(),false);
    f.state.nflState.week=6;
    f.state.nflState.season=2027;
    assert.equal(current(),false);
    f.state.nflState.season=2026;
    for (const patch of [{scoring_settings:{...f.league.scoring_settings,rec:0}}, {settings:{end_week:5}}, {settings:{playoff_end_week:5}}]) {
        f.state.leagues=[{...f.league,...patch}];
        assert.equal(current(),false);
        f.no();
    }
    f.state.leagues=[{...f.league,scoring_settings:Object.fromEntries(Object.entries(f.league.scoring_settings).reverse())}];
    assert.equal(current(),true);
    f.state.rosters=[{...f.roster,locked:true},f.rival];
    assert.equal(current(),false);
    f.state.rosters=undefined;
    f.state.user.user_id='new-owner';
    assert.equal(current(),false);
    f.state.user.user_id='mine';
    f.roster.taxi=[];
    assert.equal(current(),false);
});

test('Following all changes reaches the full forecast even when another position has a separate upgrade',()=>{
    const f=fixture();
    f.league.roster_positions.splice(2,0,'TE','BN');
    f.players.te1=f.player('Starting TE','TE');
    f.players.te2=f.player('Bench TE','TE');
    f.roster.players.push('te1','te2');
    f.roster.starters.push('te1');
    Object.assign(f.args.projectionsByPid,{te1:7,te2:10});
    f.history();
    const move=f.yes(), final=[...f.roster.starters];
    assert.deepEqual(plain(move.weekly),{before:46,after:50,delta:4,partial:false});
    assert.equal(move.displaced.pid,'good');
    for (const change of move.changes) {
        assert.equal(final[change.slotIndex],change.from.pid);
        final[change.slotIndex]=change.to?.pid;
    }
    assert.deepEqual(final,['passer','young','te2']);
    assert.equal(final.reduce((sum,id)=>sum+f.args.projectionsByPid[id],0),move.weekly.after);
});

test('Silent provider corrections, updated scoring logs and cache expiry invalidate a taxi review without network reads',async()=>{
    for (const direct of [false,true]) {
        const f=fixture(), {args,c}=f;
        delete args.projectionsByPid;
        const now=Date.now();
        const stats={starter:{rec:3,rec_yd:40},good:{rec:6,rec_yd:70},young:{rec:7,rec_yd:100},passer:{pass_yd:300},ir:{rec:50}};
        let requests=0;
        c.fetch=async()=>{requests++;return {ok:true,json:async()=>stats};};
        if (direct) args.providerProjections=stats;
        else await c.App.WeeklyProj.ensureWeekProjections(6,{season:2026});
        const plan=f.run({now,gamesUpdatedAt:now,games:f.games.map(g=>({...g,kickoff:new Date(now+3600000).toISOString()}))});
        const valid=()=>f.api.currentTaxi(plan,f.league,f.roster,6);
        assert.equal(plan.status,'ready');
        assert(valid());
        stats.young.rec_yd=0;
        assert(!valid());
        stats.young.rec_yd=100;
        assert(valid());
        args.averageHistory.points[5].young=0;
        assert(!valid());
        args.averageHistory.points[5].young=19;
        assert(valid());
        if (!direct) {
            c.App.WeeklyProj.invalidate();
            assert(!valid());
        }
        assert.equal(requests,direct ? 0 : 1);
    }
});

test('Alex gets the same named slot, alternatives and marginal gain without the internal proof',()=>{
    const f=fixture(),now=Date.now();
    const read=f.run({now,gamesUpdatedAt:now,games:f.games.map(g=>({...g,kickoff:new Date(now+3600000).toISOString()}))});
    const evidence=()=>f.api.taxiEvidence(read,f.league,f.roster,6);
    const e=evidence();
    assert.equal(e.player,'Taxi WR');assert.equal(e.position,'WR');assert.equal(e.slot,'WR');
    assert.equal(e.additionalPointsOverBestActive,4);assert.equal(e.bestActive,36);assert.equal(e.withPromotion,40);
    assert.equal(e.activeAlternative,'Best active WR');
    assert.deepEqual(plain(e.form),{average:18,games:3,window:'3'});
    assert.deepEqual(plain(e.changes),[{slot:'WR',submitted:'Submitted WR',proposed:'Taxi WR'}]);
    assert.deepEqual(plain(e.bench),['Submitted WR']);assert.equal(e.needsActiveSpot,false);assert.equal(e.returnEligibility,'unknown');
    assert.doesNotMatch(JSON.stringify(e),/roster_id|owner_id|rosterId|Lineup QB|IR WR|young/);
    f.c.wrIsPro=()=>false;assert.equal(evidence(),null);f.c.wrIsPro=()=>true;
    f.players.good.full_name='Other';assert.equal(evidence(),null);
    f.players.good.full_name='Best active WR';assert(evidence());
    f.players.young.injury_status='Out';assert.equal(evidence(),null);
});

test('Overview and chat recheck the independently submitted weekly lineup for the same week',()=>{
    const f=fixture(),now=Date.now(),board={starters:[...f.roster.starters]};
    f.c.App.LeagueLiveScores={submittedRoster:(league,roster,scores)=>scores};
    const read=f.run({now,submittedBoard:board,platformStarters:board.starters,gamesUpdatedAt:now,
        games:f.games.map(g=>({...g,kickoff:new Date(now+3600000).toISOString()}))});
    const evidence=scores=>f.api.taxiEvidence(read,f.league,f.roster,6,scores);
    assert(evidence());assert(evidence({...board}));
    assert.equal(evidence(null),null);
    assert.equal(evidence({starters:['passer','good']}),null);
    board.starters[1]='good';assert.equal(evidence(),null);
});

test('Serialized commissioner locks and automatic lineup flags override an existing preview',()=>{
    const f=fixture(),now=Date.now(), args={now,gamesUpdatedAt:now,games:f.games.map(g=>({...g,kickoff:new Date(now+3600000).toISOString()}))};
    const plan=f.run(args);
    const current=()=>f.api.currentTaxi(plan,f.league,f.roster,6);
    assert(current());
    for (const key of ['best_ball','disable_taxi_activations','taxi_locked']) {
        f.league.settings[key]=' TRUE ';assert.equal(current(),false,key);f.no(args);
        delete f.league.settings[key];assert(current());
    }
    f.roster.locked='true';assert.equal(current(),false);f.no(args);
    f.roster.locked='0';assert(f.yes(args));
});
