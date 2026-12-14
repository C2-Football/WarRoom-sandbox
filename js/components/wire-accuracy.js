// HQ and The Wire share the same read-only scorecard. Only explicit saves
// can append to the private archive. Local simulation history never grades it.
(function(root) {
    'use strict';
    const names={matchup:'Matchup',qualification:'Playoffs',bye:'First-round bye',title:'Championship'};
    const format=n=>n.toFixed(3).replace(/^-0\.000$/,'0.000').replace('-','−');
    const percent=n=>(100*n).toFixed(1)+'%';
    const range=(values,fn=format)=>values.map(fn).join(' to ');
    const plural=(n,word)=>n+' '+word+(n===1?'':'s');
    const title=g=>[g.target==='seed'?'Seed '+g.seed:names[g.target],plural(g.horizon,'week')+' ahead'].join(' · ');
    const identity=g=>JSON.stringify([g.modelVersion,g.target,g.seed,g.horizon]);
    const valid=n=>Number.isFinite(n) && n>=0 && n<=1;
    const bounds=(v,lo=0)=>Array.isArray(v) && v.length===2 && v.every(x=>Number.isFinite(x) && x>=lo && x<=1) && v[0]<=v[1];
    function Results({group:g,limits}) {
        const ready=g.published===true && g.count>=limits.count && g.clusters>=limits.clusters &&
            valid(g.brier) && valid(g.baselineBrier) && Number.isFinite(g.difference) &&
            bounds(g.interval) && bounds(g.comparisonInterval,-1);
        const bands=(g.reliability || []).filter(r=>r.count>=limits.binCount && r.clusters>=limits.binClusters &&
            [r.forecast,r.observed,r.lower,r.upper].every(valid) && bounds(r.interval));
        const seasons=g.seasons.join(', ');
        return <div className="wr-grade">
            <div className="wr-grade-meta">{seasons} · {plural(g.count,'prediction')} · {plural(g.clusters,g.unit)}</div>
            {!ready ? <p>Minimum {limits.count} predictions across {limits.clusters} {g.unit}s.</p> : <>
                <h5>Brier score · lower is better</h5>
                <dl>
                    <div><dt>Model</dt><dd>{format(g.brier)}</dd><dd>95% interval · {range(g.interval)}</dd></div>
                    <div><dt>{g.target==='matchup'?'50/50': 'Equal chance'}</dt><dd>{format(g.baselineBrier)}</dd></div>
                    <div><dt>Model minus baseline</dt><dd>{format(g.difference)}</dd><dd>95% interval · {range(g.comparisonInterval)}</dd></div>
                </dl>
                {!bands.length && valid(g.referenceForecast) && valid(g.observed) && bounds(g.observedInterval) && <>
                    <h5>Baseline reliability</h5>
                    <dl>
                        <div><dt>Forecast</dt><dd>{percent(g.referenceForecast)}</dd></div>
                        <div><dt>Observed</dt><dd>{percent(g.observed)}</dd><dd>95% interval · {range(g.observedInterval,percent)}</dd></div>
                    </dl>
                </>}
                {bands.length>0 && <>
                    <h5>Reliability</h5>
                    <ol>{bands.map(r=><li key={r.lower}>
                        <strong>{Math.round(100*r.lower)}–{Math.round(100*r.upper)}%</strong> · {plural(r.count,'prediction')} · {plural(r.clusters,g.unit)}
                        <dl>
                            <div><dt>Forecast</dt><dd>{percent(r.forecast)}</dd></div>
                            {valid(r.referenceForecast) && <div><dt>Baseline</dt><dd>{percent(r.referenceForecast)}</dd></div>}
                            <div><dt>Observed</dt><dd>{percent(r.observed)}</dd><dd>95% interval · {range(r.interval,percent)}</dd></div>
                        </dl>
                    </li>)}</ol>
                </>}
            </>}
        </div>;
    }
    function Report({data,limits}) {
        const [selected,select]=React.useState('');
        const groups=data.groups || [];
        const g=groups.find(x=>identity(x)===selected) || groups.find(x=>x.published) || groups[0];
        const versions=new Set(groups.map(x=>x.modelVersion));
        return <>
            {data.reason && (!g || data.reason!=='More verified results are needed.') && <p role="status">{data.reason}</p>}
            {g && <>
                {groups.length>1 ? <select aria-label="Forecast target, horizon and model" value={identity(g)} onChange={e=>select(e.target.value)}>
                    {Array.from(versions,v=><optgroup key={v} label={v}>{groups.filter(x=>x.modelVersion===v).map(x=>
                        <option key={identity(x)} value={identity(x)}>{title(x)}</option>)}</optgroup>)}
                </select> : <strong>{title(g)}</strong>}
                <div className="wr-grade-meta">Model · {g.modelVersion}</div>
                <Results group={g} limits={limits}/>
            </>}
            {data.tiesExcluded>0 && <p>{plural(data.tiesExcluded,'tied matchup')} excluded.</p>}
        </>;
    }
    function Archive({league,sim,api,owner}) {
        const [data,setData]=React.useState(null);
        const [busy,setBusy]=React.useState(false);
        const [message,announce]=React.useState('');
        const [revision,refresh]=React.useState(0);
        const writing=React.useRef(null);
        const active=()=>owner===root.App.AccountStorage?.owner?.();
        const limits=api.limits;
        React.useEffect(()=>{
            const controller=new AbortController(), signal=controller.signal;
            setData(null);
            api.scorecard({league,signal}).then(result=>{
                if (!signal.aborted && active()) setData(result);
            }).catch(()=>{ if (!signal.aborted && active()) setData({reason:'Forecast archive unavailable.'}); });
            return ()=>controller.abort();
        },[revision]);
        React.useEffect(()=>()=>writing.current?.abort(),[]);
        async function save(action) {
            if (writing.current || !active()) return;
            writing.current=new AbortController();
            const signal=writing.current.signal;
            setBusy(true); announce('');
            try {
                const result=await api[action]({league,sim,signal});
                if (signal.aborted || !active()) return;
                if (result.saved) {
                    const date=new Date(result.receivedAt).toLocaleString('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Chicago'});
                    announce('Week '+result.week+' · Saved '+date+' CT');
                    refresh(n=>n+1);
                } else announce(result.reason || 'Save failed.');
            } catch (_) {
                if (!signal.aborted && active()) announce('Save failed.');
            } finally {
                writing.current=null;
                if (!signal.aborted && active()) setBusy(false);
            }
        }
        const baseline=sim?.available && sim.snapshot?.phase==='regular' && sim.snapshot.picks && !Object.keys(sim.snapshot.picks).length;
        return <>
            {!data ? <p role="status">Checking receipts…</p> : <Report data={data} limits={limits}/>}
            {owner && <details><summary>Private archive</summary>
                <p>Permanent account records include league and roster IDs, probabilities or results, and a server timestamp.</p>
                <div className="wr-grade-actions">
                    {baseline && <button disabled={busy} type="button" onClick={()=>save('saveForecast')}>Save forecast</button>}
                    {league.settings?.last_scored_leg>0 && <button disabled={busy} type="button" onClick={()=>save('saveOutcome')}>Save results</button>}
                </div>
                {(message || busy) && <p role="status">{busy?'Saving…':message}</p>}
            </details>}
            <details><summary>Grading method</summary>
                <p>Server timestamps must place forecasts before kickoff and results after play ends. Each model, target and horizon needs {limits.count} predictions over {limits.clusters} weeks for matchups or {limits.clusters} linked seasons for season outcomes.</p>
                <p>Brier score averages squared probability errors. The baseline gives each side 50% in a matchup and divides available places equally among teams for other outcomes.</p>
                <p>Reliability compares forecasts with observed outcomes in 20-point bands with at least {limits.binCount} predictions across {limits.binClusters} weeks or seasons. Intervals use a paired jackknife by week or season. A difference spanning zero leaves the comparison undecided.</p>
            </details>
        </>;
    }
    root.WrWireAccuracy=function Accuracy({league,sim}) {
        const api=root.App?.PlayoffAccuracy, owner=root.App?.AccountStorage?.owner?.();
        const [open,toggle]=React.useState(false);
        if (!api?.scorecard || !api.limits || !league) return null;
        const scope=JSON.stringify([owner,league.league_id || league.id,league.season,league.settings?.last_scored_leg,
            league.previous_league_id,sim?.snapshot?.version]);
        return <details className="wr-accuracy" onToggle={e=>{if(e.currentTarget===e.target) toggle(e.currentTarget.open);}}>
            <summary>Forecast scorecard</summary>
            {open && <Archive key={scope} api={api} league={league} sim={sim} owner={owner}/>}
        </details>;
    };
})(window);
