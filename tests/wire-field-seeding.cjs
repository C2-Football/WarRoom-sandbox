'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
require('../js/shared/league-live-scores');
require('../js/shared/league-wire-journal');
require('../js/shared/league-wire-seventh-seed');
require('../js/shared/wire-field-seeding');

const model = global.WrWireFieldSeeding;
function fixture(psycho = false) {
    const records = [6, 7, 8, 8, 5, 5, 4, 4, 4, 3];
    const points = [110, 120, 130, 140, 150, 160, 180, 170, 175, 195];
    const rows = records.map((wins, i) => ({id:String(i + 1), wins, losses:8 - wins, ties:0, pointsFor:points[i]}));
    const league = {league_id: psycho ? '1312100327931019264' : 'example', season:'2026', settings:{divisions:4, playoff_teams:7, playoff_seed_type:0, start_week:1, playoff_week_start:10},
        metadata:{division_1_name:'East'}, rosters:rows.map((t, i) => ({roster_id:i + 1, settings:{division:[1,2,3,4,1,2,3,4,1,2][i]}}))};
    const race = {slots:7,throughWeek:8,rows};
    const ledger = {rows:rows.map(t => ({rosterId:t.id,weekly:[]}))};
    // Complete pairings. Among the candidates, 8 beat 7 in Week 1,
    // 9 beat 8 in Week 2 and 7 and 9 have never played.
    const pairs = [
        [[7,8],[9,3],[1,10],[2,4],[5,6]],
        [[8,9],[7,3],[1,10],[2,4],[5,6]],
        [[7,3],[8,1],[9,4],[2,10],[5,6]],
    ];
    for (let week = 1; week <= 8; week++) {
        for (const [a,b] of pairs[Math.min(week - 1,2)]) {
            ledger.rows[a-1].weekly.push({week,pts:50,opponentId:String(b),opponentPoints:100});
            ledger.rows[b-1].weekly.push({week,pts:100,opponentId:String(a),opponentPoints:50});
        }
    }
    return {league,race,ledger};
}

test('place division winners first and order the three-way wildcard tie as a group', () => {
    const input=fixture(true), result=model.prepare(input);
    assert.equal(result.mode,'psycho');
    assert.equal(result.divisions[0].name,'East');
    assert.deepEqual(result.current.seeds,['4','3','2','1','6','5','7']);
    assert.deepEqual(result.current.divisionWinners,['4','3','2','1']);
    // With only two teams still level, a comparable head-to-head now wins
    // even when the higher weekly winner has fewer season points.
    const change = input.race.rows.map(t=>['7','8'].includes(t.id)?{...t,wins:5}:t.id==='5'||t.id==='6'?{...t,wins:6}:t);
    assert.equal(result.resolve(change).seeds.at(-1),'8');
    const extra=[{week:9,a:'7',b:'8',winner:'7'}];
    assert.equal(result.resolve(change, extra).seeds.at(-1),'7');
    assert.equal(result.resolve(change).seeds.at(-1),'8','a simulated rematch never mutates the actual head-to-head history');
});

test('do not fabricate a seed when PF ties require unavailable efficiency or a final ruling', () => {
    const input=fixture(true), result=model.prepare(input);
    const equal=input.race.rows.map(t => ['7','8','9'].includes(t.id) ? {...t,pointsFor:100} : t);
    assert.equal(result.resolve(equal).unresolved,true);
    const efficiency=equal.map(t=>({...t,possiblePoints:t.id==='9'?160:200}));
    assert.equal(result.resolve(efficiency).seeds.at(-1),'9');
    const zeros=efficiency.map(t=>['7','8','9'].includes(t.id)?{...t,pointsFor:0,possiblePoints:t.id==='7'?220:200}:t);
    assert.equal(result.resolve(zeros).seeds.at(-1),'7');
    assert.equal(result.resolve(zeros.map(t=>({...t,possiblePoints:220}))).unresolved,true);
    const incomplete=fixture(true);
    incomplete.ledger.rows[0].weekly[1].opponentId='9';
    assert.equal(model.prepare(incomplete).available,false);
});

test('general division estimates respect their source and preserve an unresolved cutoff', () => {
    const input=fixture(), current=model.prepare(input);
    assert.equal(current.mode,'standard');
    assert.equal(current.current.seeds.at(-1),'7');
    const level=input.race.rows.map(t=>t.id==='9'?{...t,pointsFor:180}:t);
    assert(current.resolve(level).unresolved);
    input.league.settings.playoff_seed_type=9;
    assert.equal(model.prepare(input).available,false);
    input.league.settings.playoff_seed_type=0;
    input.league.settings.divisions=0;
    const plain=model.prepare(input);
    assert.deepEqual(plain.current.divisionWinners,[]);
    input.league.settings.divisions=3;
    assert.equal(model.prepare(input).available,false);
});

test('explicit clauses, commissioner rulings and overridden brackets take precedence', () => {
    const input=fixture(true);
    const api=global.WrWireSeventhSeed;
    input.race.seedingRule={label:api.source,text:api.rule};
    assert(model.prepare(input).available);
    input.race.seedReport={related:[{label:'Imported playoff ruling'}]};
    assert.equal(model.prepare(input).available,false);
    delete input.race.seedReport;
    input.race.seedingRule={label:'League constitution',text:'Rank by points only.'};
    assert.equal(model.prepare(input).available,false);
    delete input.race.seedingRule;
    input.league.bracket_overrides_id='manual';
    assert.equal(model.prepare(input).available,false);
});

test('CTB qualifies the top six across divisions, with PF as the only confirmed tiebreak', () => {
    const input=fixture();
    input.league.league_id='1356311207652360192';
    input.race.slots=input.league.settings.playoff_teams=6;
    input.league.settings.league_average_match=1;
    input.race.seedingRule=model.ctbRule;
    // The top six play in three divisions. The fourth division leader is outside.
    for (const row of input.race.rows) {
        if (row.id==='4'||row.id==='8') { row.wins=2; row.losses=6; }
    }
    const result=model.prepare(input);
    assert.equal(result.mode,'ctb');
    assert.match(result.note,/commissioner confirmed the top six by overall record.*league median/);
    assert.equal(result.automaticBerths,0);
    assert.equal(result.divisions.length,4);
    assert.deepEqual(result.current.divisionWinners,[]);
    assert.deepEqual(result.current.seeds,['3','2','1','6','5','7']);
    const tied=result.baselineRows.map(t=>t.id==='9'?{...t,pointsFor:180,pointsAgainst:2500}:t);
    assert.equal(result.resolve(tied).unresolved,true);
    input.race.seedingRule={label:'New amendment',text:'Choose the highest remaining points total.'};
    assert.equal(model.prepare(input).available,false);
    delete input.race.seedingRule;
    input.league.season='2025';
    assert.equal(model.isCtb(input.league),false);
    assert.equal(model.prepare(input).mode,'unavailable');
});

test('standard exact PF ties require aligned points against for everyone still tied', () => {
    const input=fixture(), modelled=model.prepare(input);
    const level=modelled.baselineRows.map(t=>t.id==='9'?{...t,pointsFor:180,pointsAgainst:2500}:t);
    assert.equal(modelled.resolve(level).seeds.at(-1),'9');
    assert.equal(modelled.resolve(level.map(t=>t.id==='7'?{...t,pointsAgainst:null}:t)).unresolved,true);
    const league=input.league, team=input.race.rows[0];
    league.settings.last_scored_leg=input.race.throughWeek;
    league.rosters[0].settings={...league.rosters[0].settings, wins:team.wins,losses:team.losses,ties:team.ties,fpts:team.pointsFor,
        fpts_against:1740,fpts_against_decimal:21};
    assert.equal(model.prepare(input).baselineRows[0].pointsAgainst,1740.21);
    league.settings.last_scored_leg++;
    assert.notEqual(model.prepare(input).baselineRows[0].pointsAgainst,1740.21);
});

test('division and wildcard guarantees leave reachable cutoff ties open', () => {
    const input=fixture();
    // Two divisions, one wildcard and one remaining win. Team 3 can end level
    // with team 2, so neither has a guaranteed outcome, even as team 1 is in.
    input.league.rosters=input.league.rosters.slice(0,6);
    input.league.rosters.forEach((t,i)=>{t.settings.division=i<3?1:2;});
    input.league.settings.divisions=2;
    input.league.settings.playoff_teams=input.race.slots=3;
    input.race.futureDecisions=1;
    const wins=[8,5,4,7,3,2];
    input.race.rows=input.race.rows.slice(0,6).map((t,i)=>({...t,wins:wins[i],losses:8-wins[i]}));
    assert.deepEqual(model.prepare(input).statusById,{'1':'Clinched','4':'Clinched','5':'Eliminated','6':'Eliminated'});
    input.race.rows[1].ties=1; input.race.rows[1].losses--;
    assert.deepEqual(model.prepare(input).statusById,{'1':'Clinched','2':'Clinched','3':'Eliminated','4':'Clinched','5':'Eliminated','6':'Eliminated'});
    // A second weekly decision (league median) restores several possible finishes.
    input.race.futureDecisions=2;
    assert(!model.prepare(input).statusById['3']);
    assert(!model.prepare(input).statusById['2']);
    input.league.settings.playoff_seed_type=9;
    assert.deepEqual(model.prepare(input).statusById,{});
    input.race.seedingRule={label:'Override', text:'Manual seeding'};
    assert.deepEqual(model.prepare(input).statusById,{});
});
test('a changed CTB median setting or incomplete provider roster list cannot establish the field',()=>{
    const input=fixture();
    input.league.league_id='1356311207652360192';
    input.race.slots=input.league.settings.playoff_teams=6;
    for (const setting of [undefined,0]) {
        input.league.settings.league_average_match=setting;
        assert.equal(model.prepare(input).available,false);
    }
    input.league.settings.league_average_match=1;
    input.league.total_rosters=input.league.rosters.length+2;
    assert.equal(model.prepare(input).available,false);
});

test('a failed portfolio refresh invalidates the cached field until recovery', () => {
    const input = fixture(true), scope = () => global.App.LeagueLiveScores.scoreScope(input.league);
    const fresh = scope();
    assert.equal(model.prepare(input).available, true);
    input.league._portfolioStale = true;
    assert.notEqual(scope(), fresh);
    assert.match(model.formatHold(input.league), /refresh failed/);
    assert.equal(model.prepare(input).available, false);
    delete input.league._portfolioStale;
    assert.equal(scope(), fresh);
    assert.equal(model.prepare(input).available, true);
});

test('a frozen regular season verifies points against independently of points for', () => {
    const settings = {playoff_week_start:15,last_scored_leg:17};
    const record = {wins:7,losses:7,ties:0};
    const row = {...record,pf:1900,pa:2946.63};
    const roster = {settings:{...record,fpts:1900,fpts_against:2949,fpts_against_decimal:63}};
    const totals = () => global.App.LeagueLiveScores.standingTotals({settings},row,roster,14);
    assert.equal(totals().pa,294663);
    assert.equal(totals().paSource,'matchups');
    settings.last_scored_leg = 14;
    assert.equal(totals().pa,294963);
    assert.equal(totals().paSource,'posted');
    const groups = model.prepare(fixture(true)).divisions;
    for (const division of groups) assert.deepEqual(division.rankGroups.flat(),division.ids);
});

test('compare opening pairs only for a complete and current provisional bracket',()=>{
    const input=fixture(), {league,race}=input;
    league.settings.last_scored_leg=race.throughWeek;
    race.rows.forEach(t=>{t.name='Team '+t.id;});
    const team=id=>({id:String(id)});
    const round={byes:[team(1)],games:[[7,2],[6,3],[5,4]].map(ids=>({teams:ids.map(team)}))};
    const plan={available:true,mode:'standard',bracket:{byes:1},current:{seeds:[1,2,3,4,5,6,7].map(String)}};
    const data={status:'ready',provisional:true,league:structuredClone(league),rounds:[round]};
    const compare=()=>model.compareOpening({...input,plan,data});
    assert.equal(compare(),null);
    round.games[1].teams[1]=team(4);
    round.games[2].teams[1]=team(3);
    assert.deepEqual(compare().hq,['Team 3 vs. Team 6','Team 4 vs. Team 5']);
    assert.deepEqual(compare().sleeper,['Team 6 vs. Team 4','Team 5 vs. Team 3']);
    data.league.rosters[0].settings.fpts=99;
    assert.equal(compare(),null);
    data.league=structuredClone(league);
    data.provisional=false;
    assert.equal(compare(),null);
    data.provisional=true;
    round.games[0]=null;
    assert.equal(compare(),null);
});

test('only a matching official CTB draw supports a division-seeding comparison',()=>{
    const rows=[14,13,12,11,10,9,7,6].map((wins,i)=>({
        id:String(i+1),name:'Team '+(i+1),wins,losses:16-wins,ties:0,pointsFor:1200-i,
    }));
    const league={league_id:'1356311207652360192',season:'2026',settings:{last_scored_leg:8,
        playoff_teams:6,divisions:3,league_average_match:1,playoff_week_start:9,playoff_round_type:0,playoff_seed_type:1},
        rosters:rows.map((t,i)=>({roster_id:i+1,settings:{division:[1,2,1,3,2,1,3,2][i]}}))};
    const race={rows,throughWeek:8,remainingWeeks:0,slots:6};
    const team=id=>({id:String(id)});
    const first={byes:[team(2),team(1)],games:[[5,3],[6,4]].map(pair=>({teams:pair.map(team)}))};
    const data={status:'ready',provisional:false,league:structuredClone(league),rounds:[first]};
    const compare=()=>model.compareOpening({league,race,data,plan:model.prepare({league,race})});
    const plan=model.prepare({league,race});
    assert.equal(plan.automaticBerths,0);
    assert.deepEqual(plan.resolve(rows).seeds,['1','2','3','4','5','6']);
    assert.deepEqual(compare().divisionSwap,{winner:'Team 4',wildcard:'Team 3'});
    data.provisional=true;
    assert.equal(compare().divisionSwap,undefined);
    data.provisional=false;
    first.games[1].teams[0]=team(7);
    assert.equal(compare().divisionSwap,undefined);
    first.games[1].teams[0]=team(6);
    delete league.rosters[0].settings.division;
    data.league=structuredClone(league);
    assert.equal(compare().divisionSwap,undefined);
    league.rosters[0].settings.division=1;
    for(const r of league.rosters) if(r.settings.division===2) r.settings.division=0;
    data.league=structuredClone(league);
    assert.equal(compare().divisionSwap,undefined);
});

test('the posted draw remains authoritative when it differs from final standings',()=>{
    const input=fixture(), {league,race}=input;
    race.remainingWeeks=0;
    league.settings.playoff_week_start=race.throughWeek+1;
    league.settings.last_scored_leg=race.throughWeek;
    race.rows.forEach(t=>{t.name='Team '+t.id;});
    const team=id=>({id:String(id),ownerId:'owner'+id});
    league.rosters.forEach(r=>{r.owner_id='owner'+r.roster_id;});
    const first={byes:[team(1)],games:[[2,7],[4,6],[3,5]].map(ids=>({teams:ids.map(team)}))};
    const plan={available:true,mode:'standard',bracket:{byes:1},current:{seeds:[1,2,3,4,5,6,7].map(String)}};
    const data={status:'ready',provisional:false,league:structuredClone(league),rounds:[first]};
    const compare=()=>model.compareOpening({...input,plan,data});
    const snapshot=structuredClone(first);
    assert.deepEqual(compare().sleeper,['Team 4 vs. Team 6','Team 3 vs. Team 5']);
    assert.deepEqual(first,snapshot);
    race.remainingWeeks=1;
    assert.equal(compare(),null);
    race.remainingWeeks=0;
    league.settings.last_scored_leg++;
    assert.equal(compare(),null);
    data.league=structuredClone(league);
    assert.equal(compare().hq.length,2);
    first.games[1].teams[0].ownerId='other';
    assert.equal(compare(),null);
});
