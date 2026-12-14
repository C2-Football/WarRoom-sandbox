'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
for (const module of ['league-live-scores','matchup', 'playoff-odds', 'wire-hunt', 'wire-field-seeding', 'wire-field-forecast']) require('../js/shared/' + module);
const forecast = global.WrWireFieldForecast;

function edition({median = false, divisions = true} = {}) {
    const scores = [[110, 95], [92, 125], [88, 90], [130, 100]];
    const ledger = {rows:scores.map((weeks,i) => ({rosterId:String(i+1), weekly:weeks.map((pts,j)=>({week:j+1, pts})),
        pf:weeks.reduce((total,value)=>total+value,0)}))};
    const league = {league_id:'synthetic', season:'2026', settings:{playoff_week_start:5,league_average_match:Number(median),divisions:divisions ? 2 : 0,playoff_teams:3,playoff_seed_type:0},
        rosters:ledger.rows.map((t,i)=>({roster_id:t.rosterId,settings:{division:Math.floor(i/2)}}))};
    function sync() {
        for (const [i,row] of ledger.rows.entries()) {
            for(const [j,g] of row.weekly.entries()) {
                const other=ledger.rows[i^1];
                g.opponentId=other.rosterId; g.opponentPoints=other.weekly[j].pts;
            }
        }
        return global.App.PlayoffOdds.standings(league,ledger,2).map(t=>({...t,name:'Roster '+t.id}));
    }
    const race={rows:sync(),slots:3,throughWeek:2,remainingWeeks:2};
    const model = global.WrWireFieldSeeding.prepare({league,race,ledger});
    return {league, race, ledger, model, sync, schedule:{3:[[1,3],[2,4]],4:[[1,4],[2,3]]}, sims:1000};
}
const close = (x,y) => assert.ok(Math.abs(x-y)<1e-8, x+' differs from '+y);

test('all seed, berth and final-record probabilities conserve trials and repeat for the same edition', () => {
    const args=edition(), result=forecast.build(args);
    assert.ok(result.available);
    assert.equal(result.simCount+result.skipped,1000);
    assert.deepEqual(result,forecast.build(args));
    for(const team of result.rows) {
        close(team.seedPcts.reduce((a,b)=>a+b,0),team.playoffPct);
        close(team.divisionPct+team.wildcardPct,team.playoffPct);
        close(team.playoffPct+team.missPct,100);
        close(team.paths.reduce((sum,p)=>sum+p.chancePct,0),100);
        assert.equal(team.games.length,2);
        assert.deepEqual(team.medianPaths,[]);
        for(const path of team.paths) assert.equal(path.wins+path.losses+path.ties,4);
    }
    for(let seed=0;seed<3;seed++) close(result.rows.reduce((sum,row)=>sum+row.seedPcts[seed],0),100);
    close(result.rows.reduce((sum,row)=>sum+row.divisionPct,0),200);
    close(result.rows.reduce((sum,row)=>sum+row.byePct,0),100);
    close(result.rows.reduce((sum,row)=>sum+row.wildcardPct,0),100);
});

test('game picks condition scoring, wins, medians and head-to-head consistently across remaining weeks', () => {
    const args=edition({median:true}), base=forecast.build(args);
    const allWonBy = '4';
    const choices = Object.fromEntries(base.games.filter(g=>g.a===allWonBy || g.b===allWonBy).map(g=>[g.key,allWonBy]));
    const historical = structuredClone(args.race.rows);
    let draws = 0;
    const onDraw=({standings:rows,results})=>{
        assert.equal(results.length,4);
        for(const g of results.filter(g=>g.a===allWonBy || g.b===allWonBy)) assert.equal(g.winner,allWonBy);
        for(const t of rows) assert.equal(t.wins+t.losses+t.ties,8);
        // With two remaining matchups & two median decisions, four additional
        // team-wins (or halves of ties) are awarded league-wide each week.
        close(rows.reduce((n,t)=>n+t.wins+t.ties/2,0)-historical.reduce((n,t)=>n+t.wins+t.ties/2,0),8);
        draws++;
    };
    const picked=forecast.build({...args,onDraw,picks:choices});
    assert.equal(draws,args.sims);
    const fourth=picked.rows.find(t=>t.id===allWonBy);
    assert(fourth.paths.every(p=>p.wins>=historical[3].wins+2));
    assert(fourth.games.every(g=>g.ifLoss==null));
    assert.equal(fourth.medianPaths.length,4);
    assert(fourth.medianPaths.filter(path=>!path.matchupWon).every(path=>path.count===0 && path.playoffPct==null));
    for(const team of picked.rows) assert.equal(team.medianPaths.reduce((n,p)=>n+p.count,team.medianTies),picked.simCount);
    assert(fourth.playoffPct>base.rows.find(t=>t.id===allWonBy).playoffPct);
    assert.deepEqual(args.race.rows,historical);
    assert.deepEqual(base,forecast.build({...args,picks:{'4:1:4':'not-a-team'}}));
});

test('a forced improbable win has consistent scores and leaves unrelated games unchanged', () => {
    const args=edition({divisions:false});
    args.race.remainingWeeks=1;
    args.ledger.rows[0].weekly.forEach(g=>{g.pts=300;});
    args.ledger.rows[2].weekly.forEach(g=>{g.pts=2;});
    args.race.rows=args.sync();
    args.league.settings.playoff_week_start=4;
    const capture = picks => {
        const otherScores = [];
        const onDraw=({standings:rows,results:events})=>{
            const a = rows[0].pointsFor-args.race.rows[0].pointsFor, b=rows[2].pointsFor-args.race.rows[2].pointsFor;
            assert.equal(events[0].winner,a>b ? '1' : a<b ? '3' : null);
            if(picks?.['3:1:3']) assert(b>a);
            otherScores.push([rows[1].pointsFor,rows[3].pointsFor]);
        };
        const r=forecast.build({...args,picks,onDraw,sims:100});
        assert(r.available);
        assert(r.rows.every(t=>t.divisionPct===null && t.wildcardPct===null));
        return otherScores;
    };
    assert.deepEqual(capture({'3:1:3':'3'}),capture({}));
});

test('head-to-head predictions work without seedable rules; incomplete schedules never silently skip games', () => {
    const args = edition(), game=forecast.matchup({ledger:args.ledger,a:1,b:4});
    const reverse=forecast.matchup({ledger:args.ledger,a:'4',b:'1'});
    close(game.winPctA,reverse.winPctB);
    close(game.scoreB,reverse.scoreA);
    assert.equal(forecast.matchup({ledger:args.ledger,a:1,b:'1'}),null);
    assert.equal(forecast.matchup({ledger:args.ledger,a:1,b:'missing'}),null);
    assert.equal(forecast.matchup({ledger:null,a:1,b:2}),null);
    const partial=forecast.build({...args,schedule:{3:[[1,3],[2,4]],4:[[1,4],[2,4]]}});
    assert.equal(partial.available,false);
    assert.match(partial.reason,/complete remaining schedule/);
    assert.deepEqual(partial.games.map(g=>g.week),[3,3]);
    const unknown=forecast.build({...args,model:{available:false,note:'Use the imported ruling.'}});
    assert.equal(unknown.available,false);
    assert.equal(unknown.reason,'Use the imported ruling.');
    assert.equal(unknown.games.length,4);
    const override=forecast.build({...args,model:{available:true,resolve:()=>({unresolved:true,seeds:[]})}});
    assert.deepEqual(override,forecast.build(args),'a caller cannot install an alternate seed resolver');
});
