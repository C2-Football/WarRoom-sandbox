// Gap Plan shares starting-slot availability and waiver terms with My Roster.
(function () {
    'use strict';
    function GapPlanWidget({size, myRoster, currentLeague, playersData, sleeperUserId, setActiveTab, navigateWidget}) {
        const app = window.App || {}, wr = window.WR || {};
        const label = pos => app.posLabel?.(pos) || pos;
        const leagueId = currentLeague?.league_id || currentLeague?.id;
        const rosterState = app.getRosterDataState?.({roster:myRoster, currentLeague, rosters:currentLeague?.rosters}) || {isUsable:true};
        const gm = wr.GmMode?.useGmEffects?.(currentLeague);
        const lens = app.RosterWaiverLens;
        const preview = lens?.usePreview?.({league:currentLeague, roster:myRoster, players:playersData, userId:sleeperUserId, gm,
            enabled:size === 'lg' && rosterState.isUsable});
        const go = (tab, event) => { event?.stopPropagation?.(); (navigateWidget || setActiveTab)?.(tab); };
        const style = window.WrTheme?.cardStyle?.() || {};
        if (!rosterState.isUsable) return app.renderRosterDataBlocker?.(rosterState, {
            title:'Gap Plan', compact:size !== 'lg', fill:true, actionLabel:'Open Roster', onAction:e=>go('myteam',e),
        }) || null;
        const sameLeague = !window.S?.currentLeagueId || String(leagueId) === String(window.S.currentLeagueId);
        const assess = sameLeague && myRoster && window.assessTeamFromGlobal?.(myRoster.roster_id);
        const all = sameLeague && window.assessAllTeamsFromGlobal?.() || [];
        const leaders = all.filter(t => t.tier === 'ELITE' || t.tier === 'CONTENDER');
        const benchmark = leaders.length ? leaders : [...all].sort((a,b)=>(b.healthScore||0)-(a.healthScore||0)).slice(0,Math.ceil(all.length/4));
        const read = app.StartSit && app.buildFaRosterRead?.(myRoster,currentLeague,playersData,() => null);
        const coverage = new Map((read?.rows || []).map(r=>[r.pos,r]));
        const gaps = Object.entries(assess?.posAssessment || {}).map(([pos,v]) => {
            const group = coverage.get(pos);
            const required = group?.required ?? (currentLeague.roster_positions || []).filter(slot =>
                (app.WaiverDropPolicy?.positionOf(slot) || slot) === pos).length;
            const mine = group?.actual ?? v.nflStarters ?? 0;
            const need = Math.max(0,required - mine);
            const depth = !['K','DEF'].includes(pos) && !need && (v.status === 'deficit' || v.status === 'thin');
            const tier = benchmark.map(t=>t.posAssessment?.[pos]?.nflStarters).filter(Number.isFinite);
            return {pos, need, mine, required, depth, target:gm?.targetPositions?.has(pos),
                quality:v.nflStarters || 0, benchmark:tier.length ? tier.reduce((n,x)=>n+x,0)/tier.length : null,
                rank:need ? 0 : depth ? 1 : v.status === 'surplus' ? 3 : 2};
        }).sort((a,b)=>a.rank-b.rank || b.need-a.need || Number(!!b.target)-Number(!!a.target) || a.pos.localeCompare(b.pos));
        const primary = gaps.find(g=>g.need || g.depth);
        const openPosition = (gap, event) => {
            event?.stopPropagation?.();
            if (!gap || (!gap.need && !gap.depth)) return go('myteam',event);
            if (!wr.openAcquisition) return go('fa',event);
            const dropPid = app.WaiverDropPolicy?.taggedReplacement(gap.pos,myRoster,currentLeague,playersData);
            wr.openAcquisition({position:gap.pos, leagueId, dropPid:dropPid || undefined, source:'gap-plan',
                reason:gap.need ? `Need ${gap.need} more at ${label(gap.pos)}` : `Depth at ${label(gap.pos)}`});
        };
        const status = g => g.need ? `${g.need} open` : g.depth ? 'Depth' : g.rank === 3 ? 'Surplus' : 'Covered';
        if (size === 'sm') return <button type="button" style={style} className="hq-gap hq-widget is-compact" onClick={e=>openPosition(primary,e)}>
            <span>Gap Plan</span>
            <strong>{primary ? label(primary.pos) : gaps.length ? 'Covered' : '—'}</strong>
            {primary && <span>{status(primary)}</span>}
        </button>;
        const targets = lens?.targets?.(preview) || [];
        const move = targets.find(p=>p.pos === primary?.pos) || targets[0];
        const review = e => {
            e.stopPropagation();
            if (move?.handoff && wr.openAcquisition) wr.openAcquisition({...move.handoff, source:'gap-plan'});
            else go('fa',e);
        };
        const partner = size === 'lg' && primary && !move && preview?.status === 'empty'
            && !app.Chopped?.isChopped?.(currentLeague) && app.RecommendationEligibility?.check?.(currentLeague,myRoster,'trade')?.ok
            && all.filter(t=>String(t.rosterId)!==String(myRoster.roster_id) && (t.strengths || []).some(p=>(p?.pos || p)===primary.pos))
                .sort((a,b)=>(b.posAssessment?.[primary.pos]?.nflStarters || 0)-(a.posAssessment?.[primary.pos]?.nflStarters || 0))[0];
        return <section style={style} className="hq-gap hq-widget">
            <header><strong>Gap Plan</strong><button type="button" onClick={e=>go('myteam',e)}>My Roster</button></header>
            <div className="hq-gap-rows">
                {size === 'lg' && move && <button type="button" title={'Plan adding ' + move.name} className="hq-gap-offer" onClick={review}>
                    <b>{label(move.pos)}</b><span><strong>{move.name}</strong><small>{move.dropPid ? 'Drop ' + move.candidate.outgoing[0].name : 'Open spot'}</small></span>
                    <strong>+{Number(move.candidate.weekly.delta.toFixed(2))} <small>W{preview.week}{move.candidate.weekly.partial ? ' · partial' : ''}</small></strong>
                </button>}
                {partner && <button type="button" className="hq-gap-offer" onClick={()=>setActiveTab?.('league-team',{rosterId:partner.rosterId})}>
                    <b>{label(primary.pos)}</b><strong>{partner.teamName || partner.ownerName}</strong><span>Surplus</span>
                </button>}
                {gaps.length ? <div className="hq-gap-key"><span>Pos</span><span>Coverage</span><span>Playable / slots</span></div> : <span>Roster data unavailable</span>}
                {gaps.map(g=><button type="button" className={'hq-gap-row rank-'+g.rank} key={g.pos} onClick={e=>openPosition(g,e)}>
                    <b>{label(g.pos)}</b><span>{status(g)}{g.target && <em>Target</em>}</span><span>{g.mine} / {g.required || 'Flex'}</span>
                </button>)}
                {gaps.some(g=>g.benchmark!=null) && <details><summary>Starter quality vs. top teams</summary>
                    {gaps.filter(g=>g.benchmark!=null).map(g=><div className="hq-gap-key" key={g.pos}>
                        <b>{label(g.pos)}</b><span>{g.quality}</span><span>vs. {Number(g.benchmark.toFixed(1))}</span>
                    </div>)}
                </details>}
            </div>
        </section>;
    }
    window.GapPlanWidget = GapPlanWidget;
})();
