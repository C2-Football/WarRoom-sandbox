'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
for (const module of ['league-live-scores','league-live-standings','luck-engine','matchup','playoff-odds',
    'league-wire-journal','league-wire-playoffs','league-wire-seventh-seed','wire-hunt','wire-field-seeding','wire-field-forecast']) {
    require('../js/shared/' + module);
}
const {Luck,PlayoffOdds} = global.App;
const ids = [1,2,3,4];
const teams = () => ids.map(roster_id=>({roster_id,settings:{}}));
const close = (a,b) => assert.ok(Number.isFinite(a) && Math.abs(a-b)<1e-9, a+' differs from '+b);
const points = (values, matchups) => ids.map(i=>({roster_id:i,matchup_id:matchups[i-1],points:values[i-1]}));

function sample() {
    const league = {league_id:'oracle', season:'2026', rosters:teams(),
        settings:{start_week:1, last_scored_leg:3, playoff_week_start:6, playoff_teams:2, playoff_seed_type:0, league_average_match:1}};
    const weeklyScores = {
        1:points([100.01,100.01,110.22,119],[1,1,2,2]),
        2:points([84.91,92.50,92.50,115.05],[1,2,1,2]),
        3:points([12.55,80.11,79.95,111.01],[1,2,2,1]),
    };
    weeklyScores[1][2].custom_points=0;
    weeklyScores[1][3].custom_points=-5.25;
    const ledger = Luck.buildLedger({league,weeklyScores,throughWeek:3});
    return {league,ledger,futurePairs:{4:[[1,2],[3,4]],5:[[1,4],[2,3]]},seed:42,sims:500};
}

// Hand-counted matchup and median decisions. Totals are integer hundredths.
const opening = [[1,4,1,19747,30352],[3,1,2,27262,29501],[2,3,1,17245,15977],[4,2,0,22081,10505]];
function assertTable(rows,expected) {
    assert.equal(rows.length,4);
    for (const row of rows) {
        const [w,l,t,pf,pa]=expected[Number(row.id)-1];
        assert.deepEqual([row.wins,row.losses,row.ties],[w,l,t]);
        close(row.pointsFor,pf/100);
        close(row.pointsAgainst,pa/100);
    }
}

test('the same two weekly scores settle matchup, median, points and seeding in each simulated finish',()=>{
    const opts=sample(), original=structuredClone(opts);
    const picks={'4:1:2':'1','5:1:4':'4'};
    const seeds=ids.map(()=>[0,0]);
    let count=0;
    const out=PlayoffOdds.simulate({...opts,picks,onDraw:draw=>{
        const table=opening.map(row=>row.slice());
        for (const week of [4,5]) {
            const score=ids.map(id=>Math.round(100*draw.scores[week][id]));
            const sorted=score.slice().sort((x,y)=>x-y);
            const med=(sorted[1]+sorted[2])/2;
            for (const [a,b] of opts.futurePairs[week]) {
                const pick=picks[[week,a,b].join(':')];
                if (pick) assert(score[pick-1]>score[(Number(pick)===a?b:a)-1]);
                for (const [i,j] of [[a-1,b-1],[b-1,a-1]]) {
                    for (const threshold of [score[j],med]) table[i][score[i]>threshold?0:score[i]<threshold?1:2]++;
                    table[i][3]+=score[i];
                    table[i][4]+=score[j];
                }
            }
        }
        assertTable(draw.standings,table);
        const credits=i=>2*table[i-1][0]+table[i-1][2];
        const rank=ids.slice().sort((a,b)=>credits(b)-credits(a) || table[b-1][3]-table[a-1][3] || table[b-1][4]-table[a-1][4]);
        assert.deepEqual(draw.seeds.map(Number),rank.slice(0,2));
        seeds[rank[0]-1][0]++;
        seeds[rank[1]-1][1]++;
        count++;
    }});
    assert.equal(count,opts.sims);
    assertTable(out.snapshot.rows,opening);
    assert.deepEqual(out.current.seeds,['2','4']);
    for (const row of out.rows) {
        const [one,two]=seeds[Number(row.id)-1];
        close(row.playoffPct,100*(one+two)/count);
        close(row.seedPcts[0],100*one/count);
        close(row.seedPcts[1],100*two/count);
        assert.equal(row.titlePct,null);
    }
    assert.deepEqual(opts,original);
});

test('a missing playoff tiebreak leaves odds unpublished and every bound accounts for skipped finishes',()=>{
    const league={...sample().league,settings:{...sample().league.settings,last_scored_leg:4,league_average_match:0}};
    const rows=points([100,100,100,100],[1,1,2,2]);
    const ledger=Luck.buildLedger({league,weeklyScores:{1:rows,2:rows,3:rows,4:rows},throughWeek:4});
    const opts={league,ledger,futurePairs:{5:[[1,2],[3,4]]},sims:500,seed:5};
    const counts=Array(5).fill(0);
    const out=PlayoffOdds.forecast({...opts,onDraw:draw=>draw.seeds.forEach(id=>counts[id]++)});
    assert.equal(out.available,false);
    assert.deepEqual(out.rows,[]);
    assert(out.skipped>0 && out.simCount>0);
    assert.equal(out.simCount+out.skipped,opts.sims);
    assert.equal(out.bounds.length,ids.length);
    for (const row of out.bounds) {
        close(row.lower,100*counts[row.id]/opts.sims);
        close(row.upper,100*(counts[row.id]+out.skipped)/opts.sims);
    }
    assert.equal(PlayoffOdds.simulate(opts),null);
});

// Only the rule identifiers correspond to the connected leagues. All teams,
// matchups and scores here are generated locally for reproducible regression.
function bracketFixture(psycho,end=13) {
    const n=psycho?16:12;
    const rosters=Array.from({length:n},(_,i)=>({roster_id:i+1,settings:{division:1+Math.floor(i/4)}}));
    const league={league_id:psycho?'1312100327931019264':'1356311207652360192',season:'2026',rosters,
        settings:{start_week:1,last_scored_leg:end,playoff_week_start:end+2,playoff_teams:psycho?7:6,
            playoff_seed_type:1,divisions:n/4,league_average_match:psycho?0:1,playoff_round_type:0}};
    const weeklyScores={},order=rosters.map(t=>t.roster_id);
    let pairs;
    for (let week=1;week<=end+1;week++) {
        pairs=order.slice(0,n/2).map((a,j)=>[a,order[n-1-j]]);
        if (week<=end) weeklyScores[week]=pairs.flatMap((game,index)=>game.map(id=>({
            roster_id:id,matchup_id:index+1,points:95+(id*37+week*13+id*week*3)%35+id/100,
        })));
        order.splice(1,0,order.pop());
    }
    return {league,ledger:Luck.buildLedger({league,weeklyScores,throughWeek:end}),futurePairs:{[end+1]:pairs},sims:1000,seed:psycho?1:9};
}

for (const psycho of [false,true]) {
    test((psycho?'Seven':'Six')+' qualifiers reseed after each round and give the title to one winner',()=>{
        const opts=bracketFixture(psycho);
        const titles=new Map(),byes=new Map();
        let count=0, playoffTies=0;
        const bump=(totals,key)=>totals.set(key,(totals.get(key)||0)+1);
        const out=PlayoffOdds.simulate({...opts,onDraw:draw=>{
            assert.equal(draw.rounds.length,3);
            assert.equal(draw.divisionWinners.length,psycho?4:0);
            let survivors=draw.seeds;
            for (const [round,r] of draw.rounds.entries()) {
                const rest=round===0 ? psycho?1:2 : 0;
                assert.deepEqual(r.byes,survivors.slice(0,rest));
                for (const t of r.byes) bump(byes,t);
                const active=survivors.slice(rest);
                const promoted=new Set(r.byes);
                assert.equal(r.games.length,active.length/2);
                for (const g of r.games) {
                    assert.equal(g.a,active.shift());
                    assert.equal(g.b,active.pop());
                    if (g.scoreA===g.scoreB) playoffTies++;
                    assert.equal(g.winner,g.scoreA>=g.scoreB?g.a:g.b);
                    promoted.add(g.winner);
                }
                survivors=draw.seeds.filter(id=>promoted.has(id));
            }
            assert.deepEqual(survivors,[draw.champion]);
            bump(titles,draw.champion);
            count++;
        }});
        assert.equal(count,opts.sims);
        assert(playoffTies>0);
        const unconfirmed=structuredClone(opts);
        unconfirmed.league.settings.playoff_round_type=9;
        const regularOnly=PlayoffOdds.simulate(unconfirmed);
        for (const r of out.rows) {
            close(r.titlePct,100*(titles.get(r.id)||0)/count);
            close(r.byePct,100*(byes.get(r.id)||0)/count);
            const noBracket=regularOnly.rows.find(t=>t.id===r.id);
            assert.equal(noBracket.titlePct,null);
            assert.deepEqual(noBracket.seedPcts,r.seedPcts);
        }
    });
}

test('remaining opponent strength uses one equal league mixture and records incomplete coverage',()=>{
    const opts=sample();
    const result=PlayoffOdds.remainingSchedule(opts);
    const forced=PlayoffOdds.simulate({...opts,picks:{'4:1:2':'1'}});
    let total=0;
    for (const id of ids) {
        const row=result[id];
        assert.equal(row.available,true);
        assert.deepEqual([row.covered,row.total,row.medianDecisions],[2,2,2]);
        assert.deepEqual(row,forced.rows.find(t=>Number(t.id)===id).remainingSchedule);
        const opponents=[4,5].map(w=>opts.futurePairs[w].flatMap(pair=>pair.includes(id)?pair.filter(t=>t!==id):[])[0]);
        const reference=a=>ids.reduce((sum,b)=>sum+(a===b?50:PlayoffOdds.matchup({...opts,a,b}).winPctA),0)/ids.length;
        assert.deepEqual(row.games.map(g=>Number(g.opponentId)),opponents);
        row.games.forEach((g,i)=>close(g.opponentWinPct,reference(opponents[i])));
        close(row.opponentWinPct,(reference(opponents[0])+reference(opponents[1]))/2);
        total+=row.opponentWinPct;
    }
    close(total/ids.length,50);
    opts.league.settings.league_average_match=0;
    assert.equal(PlayoffOdds.remainingSchedule(opts)[1].medianDecisions,0);
    for (const bad of [undefined,[[1,2]],[[1,2],[3,1]],[[1,2],[3,7]]]) {
        opts.futurePairs[5]=bad;
        const incomplete=PlayoffOdds.remainingSchedule(opts);
        for (const item of Object.values(incomplete)) {
            assert.deepEqual([item.available,item.covered,item.total,item.opponentWinPct],[false,1,2,null]);
        }
        assert.equal(PlayoffOdds.simulate(opts),null);
    }
    opts.league.settings.last_scored_leg='3';
    assert.deepEqual(PlayoffOdds.remainingSchedule(opts),{});
});

test('standard fixed slots and reseeding diverge after an upset while the same regular draws stand',()=>{
    const opts=bracketFixture(false);
    opts.league.league_id='standard';
    Object.assign(opts.league.settings,{divisions:0,playoff_round_type:1});
    const trials=[];
    for (const mode of [0,1]) {
        opts.league.settings.playoff_seed_type=mode;
        let upsets=0;
        const output=PlayoffOdds.simulate({...opts,onDraw:({seeds,rounds,champion})=>{
            const [first,second,last]=rounds;
            const [a,b]=first.games;
            assert.deepEqual(first.byes,seeds.slice(0,2));
            assert.deepEqual([a.a,a.b,b.a,b.b],[seeds[2],seeds[5],seeds[3],seeds[4]]);
            const upset=a.winner===seeds[5];
            if (upset) upsets++;
            const semifinalists=second.games.map(g=>[g.a,g.b]);
            assert.deepEqual(semifinalists,[[seeds[0],mode&&upset?a.winner:b.winner],[seeds[1],mode&&upset?b.winner:a.winner]]);
            assert.equal(last.games[0].winner,champion);
            assert.deepEqual(rounds.map(r=>r.weeks),[[15],[16],[17,18]]);
            for (const r of rounds) for (const game of r.games) {
                assert.deepEqual(game.legs.map(l=>l.week),r.weeks);
                close(game.scoreA,game.legs.reduce((n,l)=>n+l.scoreA,0));
                close(game.scoreB,game.legs.reduce((n,l)=>n+l.scoreB,0));
                assert.equal(game.winner,game.scoreA===game.scoreB ?
                    (seeds.indexOf(game.a)<seeds.indexOf(game.b)?game.a:game.b) :
                    game.scoreA>game.scoreB?game.a:game.b);
            }
        }});
        assert(upsets>0);
        assert.equal(output.snapshot.bracket.reseed,Boolean(mode));
        close(output.rows.reduce((sum,t)=>sum+t.titlePct,0),100);
        trials.push(output.rows.map(r=>r.seedPcts));
    }
    assert.deepEqual(trials[0],trials[1]);
    opts.league.settings.playoff_round_type=2;
    const overlong=PlayoffOdds.simulate(opts);
    assert(overlong.snapshot.bracket.titleHold);
    assert(overlong.rows.every(t=>t.titlePct===null));
});

test('every two-week round aggregates just two scores per side and one team wins',()=>{
    const opts=bracketFixture(false,11);
    opts.league.league_id='standard';
    Object.assign(opts.league.settings,{divisions:0,playoff_teams:5,playoff_round_type:2,playoff_seed_type:1});
    const titles=opts.league.rosters.map(()=>0);
    const out=PlayoffOdds.simulate({...opts,onDraw:({rounds,seeds,champion})=>{
        assert.deepEqual(rounds.map(r=>r.weeks),[[13,14],[15,16],[17,18]]);
        const [first,semi,last]=rounds;
        const final=last.games[0], opener=first.games[0];
        assert.deepEqual(first.byes,seeds.slice(0,3));
        assert.deepEqual([opener.a,opener.b],seeds.slice(3));
        assert.deepEqual(semi.games.map(g=>[g.a,g.b]),[[seeds[0],opener.winner],[seeds[1],seeds[2]]]);
        assert.deepEqual([final.a,final.b],seeds.filter(id=>semi.games.some(g=>g.winner===id)));
        for (const g of [opener,...semi.games,final]) {
            const [l1,l2]=g.legs;
            close(g.scoreA,l1.scoreA+l2.scoreA);
            close(g.scoreB,l1.scoreB+l2.scoreB);
            assert.equal(g.winner,g.scoreA>=g.scoreB?g.a:g.b);
        }
        assert.equal(champion,final.winner);
        titles[Number(champion)-1]++;
    }});
    assert.equal(out.simCount,opts.sims);
    assert.equal(out.snapshot.bracket.legs,2);
    for (const row of out.rows) close(row.titlePct,100*titles[Number(row.id)-1]/opts.sims);
});

test('CTB draws with unresolved ties retain qualification bounds and withhold point estimates',()=>{
    const out=PlayoffOdds.forecast({...bracketFixture(false),seed:6});
    assert.equal(out.available,false);
    assert.equal(out.skipped,3);
    assert.equal(out.simCount,997);
    assert.deepEqual(out.rows,[]);
    assert.equal(out.bounds.length,12);
    for (const r of out.bounds) close(r.upper-r.lower,0.3);
});
