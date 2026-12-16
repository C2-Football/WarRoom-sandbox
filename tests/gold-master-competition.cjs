'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
require('../js/shared/league-live-scores.js');
require('../js/shared/league-live-standings.js');
const Luck = require('../js/shared/luck-engine.js');
const Programme = require('../js/shared/commish-programme.js');
const Cup = require('../js/shared/woeppel-cup.js');
const { LeagueLiveStandings: Table, LeagueLiveScores: Live } = global.App;
const scores = values => values.map((points,i) => ({roster_id:i+1,matchup_id:Math.floor(i/2)+1,points}));
const roster = roster_id => ({roster_id});
const sample = {league_id:'A',season:'2026',settings:{last_scored_leg:1},rosters:[1,2,3,4].map(roster)};
const recap = (league,ledger) => Programme.buildProgramme({league,ledger,weeklyScores:ledger.weeklyScores});
async function results() {
    const raw = scores([100,90.04,-3,-4]);
    raw[0].custom_points = 0;
    const RuleLab = require('../js/shared/commish-rulelab.js');
    global.fetchMatchups = async () => raw.slice(0,2);
    assert.equal((await RuleLab.loadSeasonLineups('A',[1]))[1][0].points,0);
    global.fetchMatchups = async () => scores([-2,-3]);
    assert.equal((await RuleLab.loadSeasonLineups('A',[1]))[1][0].points,-2);
    delete global.fetchMatchups;
    const league = {...sample, weeklyScores:{1:raw}};
    global.S = {weeklyScores:{1:scores([400,40,3,4])}};
    const cold = await Luck.build({league});
    assert.equal(cold.coverage.status,'ready');
    assert.equal(cold.rows.find(r=>r.rosterId===1).losses,1);
    assert.equal(cold.rows.find(r=>r.rosterId===1).weekly[0].opponentPoints,90.04);
    assert.equal(cold.rows.find(r=>r.rosterId===3).pf,-3);
    assert.equal(recap(league,cold).results[0].lPts,0);
    global.S.nflState = {season:'2026',season_type:'regular',week:14};
    assert.deepEqual(await Luck.build({league}),cold);
    const other = {...league, league_id:'B', weeklyScores:{1:scores([1,2,3,4])}};
    assert.equal(recap(other,await Luck.build({league:other})).results[0].lPts,1);
    raw[0].custom_points = 90.05;
    const late = await Luck.build({league});
    assert.equal(late.rows.find(r=>r.rosterId===1).wins,1);
    assert.equal(recap(league,late).results[0].margin,0.01);
    assert.equal(Luck.normalizeWeek(league,scores([1,2,null,0])),null);
    assert.equal(Luck.normalizeWeek(league,scores([-1,-2,-3,0]))[0].points,-1);
    assert.equal(Luck.normalizeWeek(league,scores([0,0,0,0])),null);
    assert.equal(Luck.normalizeWeek(league,scores([0,0,0,0]),{confirmed:true}).length,4);
    const postponed = scores([1,2,0,4]); postponed[2].status = 'postponed';
    assert.equal(Live.rosterPoints(postponed[2]),null);
    assert.equal(Luck.normalizeWeek(league,postponed),null);
    const byes = scores([80,82,86,84]); byes[2].matchup_id = byes[3].matchup_id = null;
    assert.equal(Luck.buildLedger({league,weeklyScores:{1:byes}}).rows.find(t=>t.rosterId===3).weekly[0].result,null);
    const missing = {...sample,settings:{last_scored_leg:2},weeklyScores:{2:raw}};
    global.fetchMatchups = async()=>{throw Error('offline')};
    assert.equal(recap(missing,await Luck.build({league:missing})).reason,'partial');
    assert.equal(recap(sample,await Luck.build({league:sample})).reason,'unavailable');
    const pre = {...sample,settings:{last_scored_leg:0}};
    assert.equal(recap(pre,await Luck.build({league:pre})).reason,'preseason');
    assert.equal(Luck.cutoff({...sample,settings:{},season:'2025'}).throughWeek,null);
    assert.equal(Luck.cutoff({...sample,settings:{},status:'complete',season:'2025'}).throughWeek,null);
    assert.equal(Luck.cutoff({...sample,settings:{leg:17},status:'complete',season:'2025'}).throughWeek,17);
    assert.equal(Luck.cutoff(sample,{throughWeek:0}).throughWeek,0);
    assert.equal((await Luck.build({league:{...missing,settings:{start_week:2,last_scored_leg:2}}})).coverage.status,'ready');
    const appSource = fs.readFileSync('js/app.js','utf8');
    const season = vm.runInNewContext('('+appSource.match(/function portfolioSeason[^]*?\n    }/)[0]+')');
    assert.equal(season({},new Date(2027,0,8)),'2026');
    assert.equal(season({season:'2027'},new Date(2027,1,20)),'2027');
    assert.equal(season({season:'2026'},new Date(2027,8,1)),'2027');
    global.App.NflContext = {gameStatus:game=>game?.status};
    const assumption = status => Live.finishAssumption({starters:['p']},{p:{availabilityUnknown:true,conditionalPoints:{median:10}}},{p:{team:'ARI'}},[{home:'AZ',away:'KC',status}]);
    assert.equal(assumption('final'),null); assert(assumption('upcoming'));
    console.log('GM02/05 corrected, partial, unavailable, scope, rollover, delayed starts, byes, conditional projections passed');
}
async function replay() {
    for (const {league,weeks} of require('./fixtures/competition-w13.json').data) {
        const priorWeeks = weeks.slice(0,13);
        const table = Table.compute({league,week:14,priorWeeks,started:false});
        assert.equal(table.postedWeek,13);
        assert.equal(table.reconciliation.filter(r=>r.delta.pointsFor).length,league.rosters.length===16 ? 7 : 0);
        const board = {week:14,rows:weeks[13].rows.map((r,i)=>({...r,points:100+i}))};
        const active = Table.compute({league,week:14,priorWeeks,board,started:true});
        const ledger = await Luck.build({league:{...league,weeklyScores:Object.fromEntries(priorWeeks.map(w=>[w.week,w.rows]))}});
        assert.equal(ledger.coverage.status,'ready');
        const top = recap(league,ledger).standingsTop3;
        for (const {roster_id:id,settings:s} of league.rosters) {
            const row = table.rows.find(t=>t.rosterId===id);
            const pf = (s.fpts*100+s.fpts_decimal)/100;
            assert.deepEqual([row.wins,row.losses,row.ties,row.pointsFor],[s.wins,s.losses,s.ties,pf]);
            const now = active.rows.find(t=>t.rosterId===id);
            assert.equal(now.wins+now.losses+now.ties,14*(1+league.settings.league_average_match));
            assert.equal(now.pointsFor,Math.round((pf+board.rows.find(r=>r.roster_id===id).points)*100)/100);
            const recapRow = top.find(t=>t.rosterId===id);
            if(recapRow) assert.deepEqual([recapRow.wins,recapRow.losses,recapRow.pf],[s.wins,s.losses,pf]);
        }
        assert.equal(Table.posted(league,12),null);
        assert.equal(Table.compute({league,week:13,priorWeeks,board:priorWeeks[12],started:true}).status,'official');
        console.log('GM02/05 all',league.rosters.length,'official records + PF through W13 matched, W14 applied once');
    }
}
async function history() {
    const empty = {groups:{A:['1'],B:['2'],C:['3']},weeks:{},locked:true};
    const rows = scores([100,85.06,-2]); rows[0].custom_points=0;
    assert.deepEqual(Cup.importScores(rows,['1','2','3']),{'1':0,'2':85.06,'3':-2});
    const board = {status:'ready',week:6,supported:true,rows};
    assert.equal(Cup.scorePreview(empty,6,board).scores[1],0);
    assert.deepEqual(empty.weeks,{});
    assert.deepEqual(Cup.importScores([...rows,rows[0]],['1']),{});
    empty.weeks[6]={final:true,scores:{1:9}};
    assert.equal(Cup.scorePreview(empty,6,board).state.weeks[6].scores[1],9);
    const data = {};
    for(const [lid,year,owner,type] of [['new',2026,'newCoach',0],['prior',2025,'oldCoach',1]]) {
        data[lid]={league_id:lid,season:year,previous_league_id:lid==='new'?'prior':null,settings:{playoff_week_start:15,playoff_round_type:type}};
        data[lid+'/rosters']=[{roster_id:1,owner_id:owner,settings:{wins:6,losses:3,ties:1}},{roster_id:2,owner_id:'returning',settings:{wins:3,losses:6,ties:1}}];
        data[lid+'/users']=[{user_id:owner,display_name:owner},{user_id:'returning',display_name:'returning'}];
        data[lid+'/winners_bracket']=[{r:1,m:1,p:1,t1:1,t2:2,w:1,l:2}];
        data[lid+'/matchups/15']=[{roster_id:1,starters:['a','b','c'],starters_points:[0,null,-2]}];
    }
    const reads = [];
    const env = {window:{dispatchEvent(){}},CustomEvent:function(){},console,localStorage:{getItem(){return null},setItem(){}},
        fetch:async url=>{const id=url.split('/league/')[1];reads.push(id);return {ok:true,json:()=>data[id]||[]}}};
    vm.runInNewContext(fs.readFileSync('js/shared/league-history.js','utf8'),env);
    const h=env.window.WrHistory;
    const cache=await h.load({...data.new,rosters:data['new/rosters']});
    const owners=h.getOwnerHistory('new');
    vm.runInNewContext(fs.readFileSync('js/shared/achievements.js','utf8'),env);
    const achievements=env.window.WrAchievements;
    const badges=owner_id=>achievements.computeStats({currentLeague:data.new,myRoster:{roster_id:1,owner_id}});
    assert.equal(badges('newCoach').winPct,65);
    assert.equal(badges('newCoach').championships,1);
    assert.equal(badges('newCoach').playoffs,1);
    assert.equal(badges('other').totalGames,0);
    assert.equal(badges('other').championships,0);
    assert.equal(owners[1].record,'6-3-1'); assert.equal(owners[1].winPct,0.65);
    assert.equal(h.recordSummary(owners[1]).percent,'65%');
    assert.equal(owners['former:oldCoach'].championships,1);
    assert.equal(owners[1].championships,1); assert.equal(owners[2].tenure,2);
    assert.equal(reads.includes('prior/matchups/15'),false);
    assert.equal(cache.allTimeTeam.a.totalPoints,0); assert.equal(cache.allTimeTeam.b,undefined);
    assert.equal(cache.allTimeTeam.c.totalPoints,-2);
    console.log('GM06 owner changes, tie credit, unknown scoring spans, missing vs zero, Cup corrections and finals passed');
}
(async()=>{await results();await replay();await history()})().catch(e=>{console.error(e);process.exitCode=1});
