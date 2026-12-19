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

test('Finder, Builder and Alex retire an offer on either team lock or changed roster evidence',()=>{
    const f=fixture(), {Intelligence:I}=f.A;
    const offer=f.scan().find(f.actionable);
    f.c.tradeIds={A:ids(offer.givePlayers),B:ids(offer.receivePlayers)};
    const published=()=>I.publishRecommendations('trade',[offer.intelligence]);
    for (const r of f.rosters.slice(0,2)) for (const source of [r,r.settings]) for (const flag of [true,1,' 1 ',' TruE ']) {
        assert.equal(published().length,1);
        source.locked=flag;
        assert.equal(f.scan().length,0);
        assert.equal(f.c.computeManualVerdict().incomplete,true);
        assert(!f.lens().candidates.some(c=>String(c.partner.rosterId)==='2'));
        assert.equal(I.getRecommendations('trade').length,0);
        delete source.locked;
    }
    f.c._playerTags[offer.givePlayers[0].pid]='untouchable';
    f.c.tradeOwner={A:'o2',B:'o1'};
    f.c.tradeIds={A:ids(offer.receivePlayers),B:ids(offer.givePlayers)};
    assert.match(f.c.computeManualVerdict().warning,/protected/);
    f.c._playerTags={};
    assert.equal(f.c.computeManualVerdict().incomplete,false);
    assert.equal(f.scan('acquire',null,{focusPick:{kind:'pick',id:'expired',pickAsset:null}}).length,0);
});

test('A trade digest retains both lineup outcomes and expires on any relevant forecast or injury change',()=>{
    const f=fixture(), I=f.A.Intelligence;
    const best=()=>f.scan('acquire','2_RB2').find(f.actionable);
    const proposal=best();
    const publish=d=>I.publishRecommendations('trade',[d.intelligence]).length;
    const digest=()=>I.buildAlexRecommendationDigest({scope:'trade'});
    assert.equal(publish(proposal),1);
    const line=digest()[0].terms.lineups;
    assert.equal(line.week,9);
    assert.equal(line.mine,proposal.weekly.delta);
    assert.equal(line.partner,proposal.partnerWeekly.delta);
    assert(!JSON.stringify(digest()).includes('tradeEvidence'));
    f.players['3_RB1'].injury_status='Out';
    assert.equal(digest().length,1,'unrelated team injury');
    f.players['1_WR5'].injury_status='Out';
    assert.equal(digest().length,0,'replacement player injury');
    delete f.players['1_WR5'].injury_status;
    assert.equal(publish(proposal),1);
    f.projections['2_RB2'].points.median+=1;
    assert.equal(digest().length,0);
    assert.equal(publish(proposal),0,'reposting the original offer cannot renew expired proof');
    const refreshed=best();
    assert.equal(refreshed.id,proposal.id);
    assert.equal(publish(refreshed),1);
    assert.equal(digest()[0].terms.lineups.mine,line.mine+1);
    f.players['2_RB2'].injury_status='Out';
    assert.equal(digest().length,0);
    assert.equal(best(),undefined,'old healthy projection');
});

test('Questionable trade terms and replacement starters remain conditional until cleared',()=>{
    for (const pid of ['2_RB2','1_WR2','1_WR5','2_RB4']) {
        const f=fixture(), ss=f.A.StartSit;
        const raw=ss.projectPlayerWeek({pid,week:9,position:f.players[pid].position,baseline:f.projections[pid].statLine.median,injuryStatus:'Questionable'});
        f.players[pid].injury_status='Questionable';
        f.projections[pid]=ss.scoreProjection(raw,f.league.scoring_settings);
        f.c.tradeIds={A:['1_WR2'],B:['2_RB2']};
        const verdict=f.c.computeManualVerdict();
        assert.match(verdict.warning,/unconfirmed/);
        assert.equal(verdict.likelihood,null);
        const offers=f.scan('acquire','2_RB2');
        for (const d of offers.filter(f.actionable)) {
            const affected=[...d.givePlayers,...d.receivePlayers,...[d.weekly,d.partnerWeekly].flatMap(w=>[...w.beforeStarters,...w.afterStarters])];
            assert(!ids(affected).includes(pid),'a different exchange may remove this lineup dependency');
        }
        const deal=offers.find(d=>d.conditionalParticipation);
        assert(deal);
        assert.match(deal.caution[0],/unconfirmed/);
        assert.equal(f.actionable(deal),false);
        assert.equal(f.A.Intelligence.publishRecommendations('trade',[deal.intelligence]).length,0);
    }
});

test('Roster preview and Finder cover the same remaining weeks through the league championship',async()=>{
    const f=fixture({format:'redraft'});
    f.league.settings.trade_review_days=0;
    const decide=f.A.WeeklyProj.decisionHorizon;
    f.A.WeeklyProj.decisionHorizon=(league,opts)=>({...decide(league,opts),tradeFromWeek:8});
    await prepareSeason(f);
    const result=await f.A.RosterTradeLens.load(f.opts);
    const selected=result.candidates[0];
    assert(selected);
    const {season}=await f.A.RosterTradeLens.loadSeason({...f.opts,result,candidateId:selected.id});
    const desk=f.c.seasonImpactController.analyze({partnerRosterId:selected.partner.rosterId,givePlayers:selected.outgoing,receivePlayers:selected.incoming},true);
    assert(season.weeks.length>1);
    assert.equal(season.weeks[0].week,9);
    assert.equal(desk.weeks[0].week,9);
    assert.equal(season.weeks.length,desk.weeks.length);
    assert.equal(season.delta,desk.delta);
    assert.equal(season.partnerDelta,desk.partnerDelta);
});

test('Projected comparisons reject foreign inputs, stale portfolios and conflicting membership',()=>{
    const f=fixture();
    const options={valuesByPid:f.values,valueScope:{leagueId:'sample',season:'2026'}};
    assert(f.lens(options).candidates.length);
    for (const change of [{leagueId:'elsewhere'},{season:'2025'},{projectedYear:true},{week:7}]) {
        assert.equal(f.lens({...options,valueScope:{...options.valueScope,...change}}).candidates.length,0);
    }
    const scan=()=>f.scan('acquire','2_RB2').length;
    for (const [target,key,value] of [[f.projections['2_RB2'],'leagueId','elsewhere'],[f.projections['2_RB2'],'stale',true],
        [f.league,'status','drafting'],[f.league,'_portfolioStale',true]]) {
        const previous=target[key];
        target[key]=value;
        assert.equal(scan(),0);
        target[key]=previous;
    }
    assert(scan());
    f.league.rosters=JSON.parse(JSON.stringify(f.rosters));
    f.league.rosters[1].players.pop();
    assert.equal(scan(),0);
});

test('A league with open trading cannot gain starters after its championship',async()=>{
    for (const format of formats) {
        const f=fixture({format,week:16,mutate:f=>Object.assign(f.league.settings,{trade_deadline:0,playoff_end_week:16})});
        assert.equal(f.lens().candidates.length,0);
        assert.equal(f.scan().length,0);
        f.c.tradeIds={A:['1_WR2'],B:['2_RB2']};
        const v=f.c.computeManualVerdict();
        assert.equal(v.likelihood,null);
        assert(v.totalA>0 && v.totalB>0);
        assert.match(v.warning,/scoring week/);
    }
});

test('Trading and waiver permissions agree for boolean, numeric and text flags', async()=>{
    const f=fixture(), {A,league,mine,opts}=f, settings=league.settings;
    const access=()=>A.LeagueSkin.transactionAccess(league);
    const check=(kind)=>A.RecommendationEligibility.check(league,mine,kind);
    const block=()=>A.RosterTradeLens.restriction({...opts,manual:true},f.skin,8);
    const denied=[false,0,'0',' FALSE '], enabled=[true,1,'1',' TRUE '];
    assert.equal(access().trades,true);assert.equal(access().waivers,true);assert.equal(block(),null);
    assert(check('trade').ok);assert(check('waiver').ok);
    const original={...settings};
    for (const [kind,positive,negative] of [
        ['trade',['trades_enabled','tradesEnabled','allow_trades'],['disable_trades']],
        ['waiver',['waivers_enabled','waiversEnabled','allow_waivers'],['disable_waivers','disable_adds']]
    ]) {
        for (const name of [...positive,...negative]) for (const flag of [...denied,...enabled]) {
            const disabled=(positive.includes(name) ? denied : enabled).includes(flag);
            settings[name]=flag;
            assert.equal(check(kind).ok,!disabled,name+' '+flag);
            assert.equal(access()[kind==='trade'?'waivers':'trades'],true);
            if (kind==='trade') {
                assert.equal(!!block(),disabled,name+' '+flag);
                assert.equal(f.c.canOpenEmpireTradeDesk({league}),!disabled,name+' '+flag);
                if (disabled) {
                    assert.equal(moves(f).length,0);
                    assert.equal((await A.RosterTradeLens.load(opts)).candidates.length,0);
                }
            } else assert.equal(A.FaabPolicy.read(league,mine).disabled,disabled,name+' '+flag);
            if (name in original) settings[name]=original[name]; else delete settings[name];
        }
    }
    for (const flag of denied) for (const sign of ['hasTrades','supportsTrades','canTrade','hasWaivers','supportsWaivers','canAdd']) {
        A.Platforms={getForLeague:()=>({capabilities:{[sign]:flag}})};
        const trade=/Trade/.test(sign);
        assert.equal(!!block(),trade);assert.equal(check('trade').ok,!trade);
        assert.equal(check('waiver').ok,trade);assert.equal(A.FaabPolicy.read(league,mine).disabled,!trade);
    }
    delete A.Platforms;
    Object.assign(settings,{disable_trades:1,trades_enabled:true,allow_waivers:true,disable_adds:'true'});
    assert.equal(access().trades,false);assert.equal(access().waivers,false);
});

test('Search shows an unavailable quote without treating the player as a priced trade asset',()=>{
    for (const format of formats) {
        const f=fixture({format}),{c}=f,pid='2_RB2';
        const current=c.getPlayerValue;
        const original=Number(current(pid).value);
        assert(original>0);
        f.players[pid].full_name='River Stone';
        const results=()=>c.finderSearchGroups('river stone',()=> 'Second team').flatMap(group=>group.rows);
        assert.equal(results().length,1);assert.equal(results()[0].value,original);
        c.getPlayerValue=id=>id===pid ? {value:null} : current(id);
        assert.equal(results().length,1);
        assert.equal(results()[0].label,'River Stone');
        assert.equal(results()[0].unavailable,'Price unavailable');
        assert.equal(c.resolveFinderFocus({kind:'player',id:pid}).unavailable,'Price unavailable');
        assert(!c.assetsForRoster(f.rosters[1]).some(p=>p.pid===pid));
        assert.equal(c.finderSearchGroups('not on this roster',()=> 'Second team').length,0);
        c.getPlayerValue=current;
        assert.equal(c.resolveFinderFocus({kind:'player',id:pid}).unavailable,null);
    }
});
