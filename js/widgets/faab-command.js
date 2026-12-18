// Show the first verified weekly opportunity and its completed, same-position
// bids. Opening the private plan retains the owner's maximum, even when the
// descriptive median differs from the saved bid.
(function () {
    'use strict';
    const dollars = n => '$' + n.toLocaleString();
    const points = n => Number.isFinite(n) ? n.toLocaleString(undefined,{maximumFractionDigits:2}) : '—';
    function FaabCommandWidget({size, myRoster, currentLeague, playersData, sleeperUserId, setActiveTab, navigateWidget}) {
        const app = window.App || {}, wr = window.WR || {};
        const league = currentLeague, lid = league?.league_id || league?.id;
        const style = window.WrTheme?.cardStyle?.() || {};
        const go = tab => (navigateWidget || setActiveTab)?.(tab);
        const active = () => !window.S?.currentLeagueId || String(lid)===String(window.S.currentLeagueId);
        const rosterState = app.getRosterDataState?.({roster:myRoster,currentLeague,rosters:league?.rosters}) || {isUsable:true};
        const gm = wr.GmMode?.useGmEffects?.(league);
        const balance = app.FaabPolicy?.read(league,myRoster);
        const lens = app.RosterWaiverLens;
        const enabled = rosterState.isUsable && active() && window.wrIsPro?.() !== false && !!balance?.isFAAB;
        const preview = lens?.usePreview?.({league,roster:myRoster,players:playersData,userId:sleeperUserId,gm,enabled});
        const target = enabled && lens?.targets?.(preview)?.[0];
        const [history, setHistory] = React.useState(null);
        const request = React.useMemo(()=>target ? {
            league, myRosterId:myRoster.roster_id, playersData, minBidOverride:gm?.faabMinBid,
            targetPid:target.pid, targetPos:target.pos,
            targetStrength:Math.max(0.15, Math.min(1, (Number(target.dhq) || 0) / 6000)),
            horizonWeeks:app.ChopOdds?.horizonFor?.(lid,null) || null,
        } : null, [league,lid,myRoster,playersData,gm,preview?.scope,preview?.week,target?.pid,target?.pos,target?.dhq,
            balance?.budget,balance?.remaining,balance?.floor]);
        React.useEffect(()=>{
            if (!request) return;
            let current = true;
            const save = value => { if (current) setHistory({request,value}); };
            Promise.resolve().then(()=>window.WrTxns.fetchLeagueTxns(lid,{season:league.season,requireComplete:true}))
                .then(txns=>save(app.Faab.analyze({...request,txns}))).catch(()=>save(null));
            return ()=>{ current=false; };
        },[request]);

        if (!rosterState.isUsable) return app.renderRosterDataBlocker?.(rosterState,{
            title:'FAAB Command', compact:size !== 'lg',fill:true,actionLabel:'Open Roster',onAction:()=>go('myteam'),
        }) || null;
        if (!active() || window.wrIsPro?.() === false) return null;
        const done = !!request && history?.request===request;
        const a = done ? history.value : null;
        const bid = a?.rec?.bid;
        const priced = Number.isFinite(bid);
        const position = target && (app.posLabel?.(target.pos) || target.pos);
        const reason = !balance?.isFAAB ? 'FAAB unavailable in this league'
            : !preview ? 'Checking waivers…'
            : !target ? ['unavailable','disabled'].includes(preview.status) ? preview.reason : 'No verified weekly upgrade'
            : !done ? 'Checking bid history…'
            : !a ? 'Bid history unavailable' : a.coldStart ? a.sampleSize+' completed bids · 5 needed' : a.reason;
        const review = () => {
            if (!active()) return;
            if (!target?.handoff) return go('fa');
            if (wr.openAcquisition) wr.openAcquisition(target.handoff);
            else { wr.acquisitionContext=target.handoff; go('fa'); }
        };
        const player = pid => {
            if (!active()) return;
            if (wr.openPlayerCard) wr.openPlayerCard(pid,{context:pid===target?.pid ? target.handoff : undefined});
            else window.openPlayerModal?.(pid);
        };
        const amountLabel = a?.rec?.capped ? 'Capped' : bid>a?.medianBid ? 'Minimum' : 'Median';
        const drop = target?.dropPid ? 'Drop '+target.candidate.outgoing[0].name : 'Uses an open roster spot';
        if (size === 'sm') return <button type="button" className="hq-widget hq-faab is-compact" style={style} onClick={review}>
            <span>FAAB Command</span>
            {priced && <strong>{dollars(bid)} <small>{amountLabel}</small></strong>}
            {target && <b>{target.name}</b>}
            <span>{priced ? drop : reason}</span>
        </button>;
        const weekly = target?.candidate?.weekly;
        const pacing = a?.pacing;
        return <section className={'hq-widget hq-faab size-'+size} style={style}>
            <header><strong>FAAB Command</strong><button type="button" title="Open Free Agency" onClick={()=>go('fa')}>Waivers</button></header>
            <div className="hq-widget-scroll">
                {target && <div className="hq-faab-main">
                    {priced && <strong>{dollars(bid)}<small>{amountLabel}</small></strong>}
                    <button type="button" className="hq-faab-player" onClick={()=>player(target.pid)}>
                        <strong>{target.name} <small>{position}</small></strong><small>{drop}</small>
                    </button>
                    <button type="button" aria-label={'Plan waiver for '+target.name} onClick={review}>Plan</button>
                </div>}
                {reason && <div className="hq-widget-status" role="status">{reason}</div>}
                {priced && <details>
                    <summary>{position} · {a.sampleSize} completed bids{bid!==a.medianBid && Number.isFinite(a.medianBid) ? ' · Median '+dollars(a.medianBid) : ''}</summary>
                    {a.comps?.map((b,i)=><button type="button" className="hq-faab-comparable" key={i} onClick={()=>player(b.pid)}>
                        <span>{b.week ? 'W'+b.week : '—'}</span>
                        <span>{playersData?.[b.pid]?.full_name || playersData?.[b.pid]?.name || 'Player'}</span><b>{dollars(b.bid)}</b>
                    </button>)}
                </details>}
                {weekly && <div className="hq-widget-stat"><span>W{preview.week} {weekly.partial ? 'compared slots' : 'projected lineup'}</span><b>{points(weekly.before)} → {points(weekly.after)}</b></div>}
                {Number.isFinite(balance?.remaining) && <div className="hq-widget-stat"><span>FAAB left</span><b>{dollars(balance.remaining)} / {dollars(balance.budget)}</b></div>}
                {pacing?.verdict==='hoarding' && <div className="hq-widget-stat hq-widget-cost"><span>{dollars(pacing.myPacePerWeek)}/wk · ~{pacing.horizonWeeks} weeks left</span>
                    <b>{dollars(pacing.projectedUnspent)} unspent</b></div>}
                {target?.candidate.cautions?.map(text=><div className="hq-widget-cost" key={text}>{text}</div>)}
                {target && <div className="hq-faab-notice">Check player locks on your platform.</div>}
            </div>
        </section>;
    }
    window.FaabCommandWidget = FaabCommandWidget;
})();
