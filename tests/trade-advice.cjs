'use strict';
// All prices, roster checks, lineups, searches and manual verdicts use the
// production modules. Only league inputs and provider responses are synthetic.
const test = require('node:test'), assert = require('node:assert/strict');
const { fixture, empire, moves, prepareSeason } = require('./helpers/trade-scenario.cjs');
const ids = players => players.map(p=>p.pid);
const formats=['dynasty','keeper','redraft'];
for (const format of formats) {
    test(format+' uses identical prices and lineups in My Roster and Portfolio, including known absences',async()=>{
        for (const scenario of ['ordinary','oneBye','byes','out','unknown','foreignSeason']) {
            const f=fixture({format,mutate({projections,A}) {
                const absences=scenario==='byes' ? ['1_WR7','2_RB4'] : ['oneBye','out'].includes(scenario) ? ['1_WR7'] : [];
                for (const pid of absences) Object.assign(projections[pid],{
                    available:false,injuryStatus:scenario==='out'?'OUT':'BYE',points:{median:0}
                });
                if (scenario==='unknown') for (const id of [2,3]) delete projections[id+'_WR7'];
                if (scenario==='foreignSeason') A.LI.season=2025;
            }});
            const direct=await f.A.RosterTradeLens.load(f.opts);
            const mixed=await empire(f);
            const summarize=result=>Array.from(result.candidates,c=>[c.id,c.price.give,c.price.receive,c.weekly.delta,c.partnerWeekly.delta]);
            assert.equal(mixed.status,direct.status,scenario);
            assert.deepEqual(summarize(mixed),summarize(direct),scenario);
            if (['ordinary','oneBye','byes','out'].includes(scenario)) assert(mixed.candidates.length>0,scenario);
            if (scenario==='foreignSeason' && format!=='redraft') assert.equal(mixed.candidates.length,0);
            for (const c of mixed.candidates) {
                const price=items=>items.reduce((n,item)=>n+f.c.getPlayerValue(item.pid).value,0);
                assert.equal(c.price.give,price(c.outgoing));
                assert.equal(c.price.receive,price(c.incoming));
            }
        }
    });

    test(format+' Finder validates both lineups, focuses and manual terms',async()=>{
        const f=fixture({format,floor:55});
        if (format==='redraft') await prepareSeason(f);
        const before=JSON.stringify([f.rosters,f.projections,f.values]);
        const result=f.scan('acquire');
        assert(result.some(f.actionable));
        assert.deepEqual(Array.from(f.scan('acquire'),d=>d.id),Array.from(result,d=>d.id),'Equivalent searches keep the same package IDs');
        for (const d of result) {
            assert(d.weekly.openSlotsAfter<=d.weekly.openSlotsBefore);
            assert(d.partnerWeekly.openSlotsAfter<=d.partnerWeekly.openSlotsBefore);
            assert.equal(d.givePlayers.length,d.receivePlayers.length,'Both rosters are full');
            assert(d.weekly.delta>=0 || d.partnerWeekly.delta>=0);
            if (format==='redraft') assert(d.rosterBenefit.delta>0 && d.rosterBenefit.partnerDelta>=0);
        }
        const top=result.find(f.actionable), own=ids(top.givePlayers), their=ids(top.receivePlayers);
        for (const d of f.scan('shop',own[0])) assert(ids(d.givePlayers).includes(own[0]));
        for (const d of f.scan('acquire',their[0])) assert(ids(d.receivePlayers).includes(their[0]));
        if (format==='redraft') assert(result.some(d=>d.givePlayers.length===2 && d.weekly.delta>0 && d.partnerWeekly.delta>0));
        const manual=(A,B)=>{f.c.tradeIds={A,B};return f.c.computeManualVerdict();};
        const v=manual(own,their);
        assert.equal(v.incomplete,false);
        assert.equal(v.likelihood,top.likelihood);
        assert.equal(v.weekly.delta,top.weekly.delta);
        assert.equal(v.partnerWeekly.delta,top.partnerWeekly.delta);
        for (const invalid of [manual(own,[]),manual(own,own),manual(['missing'],their)]) {
            assert.equal(invalid.incomplete,true); assert.equal(invalid.likelihood,null);
            assert.equal(invalid.grade.grade,'—');
        }
        f.c.wrIsPro=()=>false;
        const free=manual(own,their);
        assert.equal(free.grade.grade,v.grade.grade,'A raw value grade remains available');
        assert.equal(free.likelihood,null);
        assert.equal(f.scan().length,0);
        assert.equal(JSON.stringify([f.rosters,f.projections,f.values]),before);
    });
}

test('A starter or depth QB is never payment for a specialist, including direct focuses',()=>{
    for (const id of ['1_QB1','1_WR7']) {
        const f=fixture({mutate:f=>{
            f.set(id,475,15,{position:'QB',fantasy_positions:['QB'],age:38});
            f.set('2_K1',450,12);
        }});
        for (const d of f.scan('acquire','2_K1')) {
            assert(ids(d.receivePlayers).includes('2_K1'));
            if (d.receivePlayers.length===1) assert(!ids(d.givePlayers).includes(id));
        }
        f.c.tradeIds={A:[id],B:['2_K1']};
        const v=f.c.computeManualVerdict();
        assert(v.incomplete && v.warning && v.likelihood==null);
    }
});

test('Portfolio displays only verified research without hypothetical premiums or acceptance rates',()=>{
    const f=fixture();
    const review=moves(f);
    assert(review.length>0);
    for (const row of review) {
        assert.equal(row.type,'review');
        assert.equal(row.value,null);
        assert.equal(row.accept,null);
    }
    f.mine.keepers=['1_WR1'];
    assert(!moves(f).some(m=>m.pid==='1_WR1'));
    f.league.settings.trade_deadline=6;
    assert.equal(moves(f).length,0);
});
