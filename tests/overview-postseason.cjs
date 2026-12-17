'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
    const root = {S:{nflState:{season:2026,season_type:'regular',week:15}}, AbortController};
    root.window = root;
    vm.createContext(root);
    for (const file of ['league-live-scores','league-wire-portfolio','league-wire-playoffs','overview-postseason']) {
        vm.runInContext(fs.readFileSync('js/shared/'+file+'.js','utf8'), root);
    }
    const league = {league_id:'135',season:'2026',status:'in_season',settings:{
        playoff_week_start:15,playoff_teams:6,start_week:1,playoff_round_type:0,last_scored_leg:14
    },rosters:Array.from({length:8},(_,i)=>({roster_id:i+1, owner_id:'u'+(i+1)}))};
    const team = n => n ? {id:String(n),ownerId:'u'+n,name:'T'+n,points:null} : {id:null};
    const game = (id,a,b,fromGames=[])=>({id:String(id),teams:[team(a),team(b)],status:'scheduled',winnerId:null,
        fromGames:fromGames.map(n=>({id:String(n)}))});
    const rounds = [
        {games:[game(1,3,6),game(2,4,5)],byes:[team(1),team(2)],weeks:[15]},
        {games:[game(3,1,null,[2]),game(4,2,null,[1])],byes:[],weeks:[16]},
        {games:[game(5,null,null,[3,4])],byes:[],weeks:[17]}
    ];
    const draw = {league, rounds, status:'ready', provisional:false};
    const model = root.App.OverviewPostseason;
    const select = (id,week=15) => model.select(league,draw,id,week);
    const decide = () => {
        rounds[0].games[0].winnerId='6'; rounds[0].games[1].winnerId='4';
        rounds[1].games[0].teams[1]=team(4); rounds[1].games[1].teams[1]=team(6);
    };
    return {root, model, league, draw, rounds, team, select, decide};
}

test('no draw before the playoffs, without an owner, or for other league formats',()=>{
    const {model,league} = setup();
    const eligible = (overrides={},skin={},id=7,week=15) => model.eligible({...league,...overrides},skin,id,week);
    assert.equal(eligible(),true);
    for (const overrides of [{_mfl:true},{_portfolioStale:true},{status:'pre_draft'},{season:'2025'},
        {settings:{...league.settings,playoff_week_start:0}}, {settings:{...league.settings,playoff_teams:0}}]) {
        assert.ok(!eligible(overrides));
    }
    assert.ok(!eligible({},{type:'chopped'}));
    assert.ok(!eligible({},{},99));
    assert.ok(!eligible({},{},7,14));
    assert.equal(eligible({status:'post_season'}),true);
    assert.equal(eligible({status:'complete'}),true);
});

test('only a complete, current official field can replace the weekly scorecard',()=>{
    const {league,draw,select,rounds}=setup();
    assert.equal(select(7).mode,'eliminated');
    assert.equal(select(3),null);
    assert.equal(select(7,14),null);
    assert.equal(select(99),null);
    assert.equal(select(1).mode,'bye');
    assert.equal(select(1,16),null);
    draw.provisional=true;assert.equal(select(7),null);
    draw.provisional=false;draw.status='partial';assert.equal(select(7).mode,'eliminated');
    draw.league={...league,season:'2025'};assert.equal(select(7),null);
    draw.league=league;
    rounds[0].games[0].winnerId='999';assert.equal(select(3),null);
    rounds[0].games[0].winnerId=null;rounds[0].byes.pop();assert.equal(select(7),null);
});

test('verified branches follow feeder games, preserve the source and disappear on reseeding',()=>{
    const {select,rounds,decide}=setup();
    const bye=select(1);
    assert.equal(bye.flow,'direct');
    assert.equal(bye.round.games[0].id,'2');
    assert.equal(rounds[0].games[0].id,'1');
    rounds[1].games[0].fromGames=[];assert.equal(select(1).flow,undefined);
    decide();
    assert.equal(select(3,16).mode,'eliminated');
    assert.equal(select(3,16).flow,'paired');
    assert.equal(select(6,16),null);
    assert.equal(select(2,16),null);
});

test('champion requires an official result and governs all managers including the winner',()=>{
    const {select,decide,league,rounds,team} = setup();
    decide();league.status='complete';
    rounds[1].games[0].winnerId='1';rounds[1].games[1].winnerId='2';
    const title=rounds[2].games[0];
    title.teams=[team(1),team(2)];title.teams[0].points=210;
    assert.equal(select(1,17),null);
    assert.equal(select(4,17).mode,'eliminated');
    title.winnerId='1';
    for(const id of [1,2,4,7]) {
        const result=select(id,18);
        assert.equal(result.mode,'complete');assert.equal(result.champion.id,'1');
        assert.equal(result.round,rounds[2]);assert.equal(result.next,undefined);
    }
});

test('live values require the same week and exact pair, and never replace an official result',()=>{
    const {model,rounds} = setup(), round=rounds[0],game=round.games[0];
    const rows=[{roster_id:6,points:81,custom_points:0},{roster_id:3,points:-0.23}];
    const board={status:'ready',week:15,groups:[{matchupId:11,teams:rows}]};
    const read=()=>model.livePair(game,round,board);
    assert.deepEqual([...read().points],[-0.23,0]);
    board.status='stale';assert.equal(read().stale,true);
    board.week=16;assert.equal(read(),null);board.week=15;
    rows[0].roster_id=7;assert.equal(read(),null);rows[0].roster_id=6;
    rows[1].status='suspended';assert.equal(read(),null);delete rows[1].status;
    rows.push({roster_id:1,points:5});assert.equal(read(),null);rows.pop();
    game.winnerId='6';assert.equal(read(),null);
    assert.equal(model.canReview(game,round,board),false);
    game.status='final';game.teams[0].points=-0.23;game.teams[1].points=0;
    assert.equal(model.canReview(game,round,board),true);
    round.weeks.push(16);assert.equal(model.canReview(game,round,board),false);
});

test('unmounting aborts the draw and a late response cannot update a different dashboard',async()=>{
    const {model,league,root,draw}=setup();
    const effects=[],writes=[];let finish,signal;
    root.React={useState:()=>[null,value=>writes.push(value)],useMemo:fn=>fn(),useCallback:fn=>fn,useEffect:fn=>effects.push(fn)};
    root.App.PlayoffOdds={useRevision:()=>'scope'};
    root.WrWirePlayoffs.load=options=>new Promise(resolve=>{signal=options.signal;finish=resolve;});
    model.useOverview(league,{},7,15);
    const cancel=effects[0]();cancel();assert(signal.aborted);
    finish(draw);await new Promise(resolve=>setImmediate(resolve));
    assert.equal(writes.length,0);
});

test('fresh ownership determines the managed team after reassignment or loss of the slot',()=>{
    const source = fs.readFileSync('js/league-detail.js','utf8');
    const start = source.indexOf('const freshMyRoster =');
    const fn = vm.runInNewContext('(provider, rosters, sleeperUserId, myRosterData, setMyRoster) => { '+
        source.slice(start,source.indexOf('setStatsData(stats);',start))+'return myRoster; }');
    const previous={owner_id:'old',roster_id:1};
    const moved={owner_id:'old',roster_id:2};
    const reassigned={owner_id:'new',roster_id:1};
    const read=(rows,expected)=>{
        let ui;
        const actual=fn({id:'sleeper'},rows,'old',previous,row=>{ui=row;});
        assert.equal(ui,expected);assert.equal(actual,expected);
    };
    read([reassigned],null);
    read([reassigned,moved],moved);
    read([previous],previous);
    assert.match(source,/setSeasonCtxData\(\{[^}]*myRosterId: myRoster\?\.roster_id/);
});
