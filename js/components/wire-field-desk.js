// Interactive edition of The Wire's regular-season playoff picture.
(function (root) {
    'use strict';
    const pct = value => !Number.isFinite(value) ? 'Unavailable' : value > 0 && value < 1 ? '<1%' : value < 100 && value > 99 ? '>99%' : Math.round(value) + '%';
    const points = n => n.toLocaleString('en-US', {maximumFractionDigits:2, minimumFractionDigits:2});
    const record = row => [row.wins, row.losses, ...(row.ties ? [row.ties] : [])].join('–');
    const nameOf = (teams,id) => teams.get(id)?.name || 'Team ' + id;
    function changeText(value) {
        if (Math.abs(value) < 0.05) return 'No change';
        return (value > 0 ? '+' : '−') + Math.abs(value).toFixed(1).replace(/\.0$/, '') + ' pts';
    }
    function Meter({value}) {
        if (!Number.isFinite(value)) return null;
        return <span className="wr-field-meter"><span aria-hidden="true"><i style={{width:Math.min(100,Math.max(0,value))+'%'}} /></span><b>{pct(value)}</b></span>;
    }
    function TeamSelect({label,teams,value,onChange,exclude,allowAll=false}) {
        return <label className="wr-field-select"><span>{label}</span><select value={value} onChange={e=>onChange(e.target.value)}>
            {allowAll && <option value="">All teams</option>}
            {teams.filter(t=>t.id!==exclude).map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
        </select></label>;
    }
    function Group({title, ids, teams, league, rates, seeds, order, openTeam, statusById}) {
        if (!ids.length) return null;
        const hasOdds = rates.size > 0;
        const division = order === 'division';
        const byOdds = order === 'odds' && hasOdds;
        const orderedIds = byOdds
            ? [...ids].sort((a, b) => (rates.get(b)?.playoffPct ?? -1) - (rates.get(a)?.playoffPct ?? -1))
            : ids;
        return <section className="wr-field-group">
            <h5>{title}</h5>
            <div className="wr-field-row wr-field-columns" aria-hidden="true"><span>Team</span><span>Record</span>{hasOdds && <span>{byOdds ? 'Playoffs ↓' : 'Playoffs'}</span>}</div>
            <ol className="wr-field-list" aria-label={byOdds ? 'Teams by playoff odds, highest first' : undefined}>{orderedIds.map((id,index)=>{
                const team=teams.get(id);
                if (!team) return null;
                const status=statusById?.[id] || team.status;
                const seed=seeds.indexOf(id)+1;
                const rank=division ? index+1 : seed;
                const sources=root.WrWireIdentity?.logoSources?.(league,id) || [];
                return <li key={id}>
                    <button type="button" className="wr-field-row" aria-label={'View team paths for '+team.name} aria-description={[team.record, ['Clinched','Eliminated'].includes(status) && status, hasOdds && pct(rates.get(id)?.playoffPct)+' to make the playoffs'].filter(Boolean).join(', ')} onClick={()=>openTeam(id)}>
                        <span className="wr-field-name">
                            {rank>0 && <b className="wr-field-rank" title={(division?'Division rank ':'Current seed ')+rank}>{rank}</b>}
                            {sources.length>0 && root.WrWireLogo && <root.WrWireLogo className="wr-field-logo" sources={sources} initials={team.name.slice(0,2).toUpperCase()} />}
                            <span>{team.name}{['Clinched','Eliminated'].includes(status) && <small>{status}</small>}</span>
                        </span>
                        <span className="wr-field-record">{team.record}</span>
                        {hasOdds && <Meter value={rates.get(id)?.playoffPct} />}
                    </button>
                </li>;
            })}</ol>
        </section>;
    }
    function SeedBoard({rows,teams,slots,onTeam,highlight}) {
        return <div className="wr-field-seeds">{Array.from({length:slots},(_,i)=>{
            const odds=rows.filter(row=>row.seedPcts[i]>0).sort((a,b)=>b.seedPcts[i]-a.seedPcts[i]);
            const visible=odds.slice(0,3);
            const picked=rows.find(row=>row.id===highlight);
            if (picked && !visible.includes(picked)) visible.push(picked);
            const more=odds.filter(row=>!visible.includes(row));
            const item=row=><li key={row.id} className={row.id===highlight?'wr-field-highlight':undefined}><button type="button" onClick={()=>onTeam(row.id)}>{nameOf(teams,row.id)}</button><Meter value={row.seedPcts[i]} /></li>;
            return <section className="wr-field-seed" key={i}>
                <h5>Seed {i+1}</h5>
                <ol>{visible.map(item)}</ol>
                {more.length>0 && <details><summary>{more.length} more {more.length===1?'team':'teams'}</summary><ol>{more.map(item)}</ol></details>}
            </section>;
        })}</div>;
    }
    function TeamPaths({team,row,baseline,teams,race,onPredict}) {
        const swing=row?.swingGame;
        const pathRows = [...(row?.paths || [])].sort((a,b)=>b.wins-a.wins || b.ties-a.ties);
        const distribution=row?.seedPcts.map((value,i)=>({value,seed:i+1})).filter(s=>s.value>0) || [];
        return <div className="wr-field-paths">
            <div className="wr-field-team-head"><div><h5>{team.name}</h5><p>{team.record}{Number.isFinite(team.pointsFor) && ' · '+points(team.pointsFor)+' points for'}</p></div>
                {row && <div className="wr-field-hero-number"><b>{pct(row.playoffPct)}</b><span>Make playoffs</span></div>}</div>
            {baseline && row && <p className="wr-field-delta">Before picks {pct(baseline.playoffPct)} · {changeText(row.playoffPct-baseline.playoffPct)}</p>}
            {row ? <>
                <dl className="wr-field-metrics">{[['Win division',row.divisionPct],['Wild card',row.wildcardPct],['First-round bye',row.byePct],['Miss field',row.missPct]].filter(([,n])=>Number.isFinite(n)).map(([label,n])=><div key={label}><dt>{label}</dt><dd>{pct(n)}</dd></div>)}</dl>
                {row.games.length>0 && <section><h5>What each game changes</h5><ul className="wr-field-conditions">{row.games.map(g=><li key={g.key}>
                    <span>Week {g.week} · {nameOf(teams,g.opponentId)}</span>
                    <div>{Number.isFinite(g.ifWin) && <span>With a win <b>{pct(g.ifWin)}</b></span>}{Number.isFinite(g.ifLoss) && <span>With a loss <b>{pct(g.ifLoss)}</b></span>}
                    {g.ifWin==null && g.ifLoss==null && <span>Too few finishes to estimate each outcome.</span>}</div>
                    <button type="button" className="wr-field-link" onClick={()=>onPredict(g.week)}>Predict Week {g.week} →</button>
                </li>)}</ul><small>Percentages show the chance of making the playoffs given each game result.</small></section>}
                {row.medianPaths?.length>0 && <section><h5>Week {row.games[0].week} matchup and median</h5>
                    <table className="wr-field-grid"><thead><tr><th>Matchup</th><th>Median</th><th>Chance</th><th>Playoffs</th></tr></thead>
                    <tbody>{row.medianPaths.map(p=><tr key={p.matchupWon+'-'+p.aboveMedian}><th scope="row">{p.matchupWon?'Win':'Loss'}</th><td>{p.aboveMedian?'Above':'Below'}</td><td>{pct(p.chancePct)}</td><td>{p.playoffPct!=null?pct(p.playoffPct):p.count?'Low sample':'No sample'}</td></tr>)}</tbody></table>
                    {row.medianTies>0 && <small>{row.medianTies} simulated finishes also had a tie in the matchup or median game.</small>}
                </section>}
                {swing && <section className="wr-field-rooting"><h5>Around the league</h5><p>Week {swing.week} pits {nameOf(teams,swing.winnerId)} against {nameOf(teams,swing.otherId)}.
                    {' '+team.name} makes the field in {pct(swing.ifWin)} of simulations when {nameOf(teams,swing.winnerId)} wins and {pct(swing.ifLoss)} when {nameOf(teams,swing.otherId)} wins.</p></section>}
                {pathRows.length>0 && <section><h5>Paths by final record</h5>
                    <table className="wr-field-grid"><thead><tr><th>Finish</th><th>Chance of finish</th><th>Make playoffs</th></tr></thead>
                    <tbody>{pathRows.map(p=><tr key={record(p)}><th scope="row">{record(p)}</th><td>{pct(p.chancePct)}</td><td>{p.playoffPct==null?'Low sample':pct(p.playoffPct)}</td></tr>)}</tbody></table>
                    {race.decisionsPerWeek===2 && <small>Each week adds one matchup result and one result against the league median.</small>}
                </section>}
                {distribution.length>0 && <section><h5>Where they could land</h5><ul className="wr-field-seed-dist">{distribution.map(({value,seed})=><li key={seed}><span>Seed {seed}</span><Meter value={value} /></li>)}</ul></section>}
            </> : <p>{team.needed}</p>}
        </div>;
    }
    function CompareTeams({rows=[],ledger,defaultId,opponentId}) {
        const [first,setFirst]=React.useState(defaultId);
        const [second,setSecond]=React.useState(opponentId);
        const a=rows.find(t=>t.id===String(first)) || rows[0];
        const b=rows.find(t=>t.id===String(second) && t.id!==a?.id) || rows.find(t=>t.id!==a?.id);
        const projection=React.useMemo(()=>a && b && root.WrWireFieldForecast?.matchup({ledger,a:a.id,b:b.id}),[ledger,a?.id,b?.id]);
        if (!a || !b) return null;
        return <details className="wr-field-compare"><summary>Compare any two teams</summary>
            <div className="wr-field-select-pair"><TeamSelect label="First team" teams={rows} value={a.id} onChange={id=>{if(id===b.id)setSecond(a.id);setFirst(id);}}/>
            <TeamSelect label="Opponent" teams={rows} value={b.id} exclude={a.id} onChange={setSecond}/></div>
            {projection ? <div className="wr-field-comparison" aria-live="polite">{[[a,projection.winPctA,projection.scoreA],[b,projection.winPctB,projection.scoreB]].map(([t,win,score])=>
                <div key={t.id}><strong>{t.name}</strong><span>Chance to win</span><Meter value={win}/><small>{Number.isFinite(score) && score.toFixed(1)+' projected points'}</small></div>)}</div> : <p>More completed scoring history is needed to compare these teams.</p>}
        </details>;
    }
    root.WrWireMatchupCompare = function WireMatchupCompare({rows,ledger,defaultId,opponentId}) {
        if (!rows || rows.length<2) return null;
        return <div className="wr-field-desk wr-field-standalone"><CompareTeams key={defaultId+'|'+opponentId} rows={rows} ledger={ledger} defaultId={defaultId} opponentId={opponentId}/></div>;
    };
    function Matchups({league,slots,openTeam,forecast,baseline,rows,teams,picks,onPick,week,onWeek,defaultId,ledger}) {
        const games=baseline?.games || [];
        const weeks=[...new Set(games.map(g=>g.week))].sort((a,b)=>a-b);
        const active=weeks.includes(week)?week:weeks[0];
        const changes=(forecast?.available && baseline?.available && Object.keys(picks).length)
            ? forecast.rows.map(row=>({row,base:baseline.rows.find(t=>t.id===row.id)})).filter(x=>x.base).map(({row,base})=>({id:row.id,from:base.playoffPct,to:row.playoffPct,diff:row.playoffPct-base.playoffPct})).filter(t=>Math.abs(t.diff)>=0.05).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)) : [];
        const ranked = forecast?.available ? forecast.rows.filter(row => Number.isFinite(row.playoffPct))
            .slice().sort((a,b) => b.playoffPct-a.playoffPct) : [];
        const fieldRows = entries => <ul className="wr-field-seed-dist">{entries.map(row => {
            const sources = root.WrWireIdentity?.logoSources?.(league,row.id) || [];
            return <li key={row.id}><button type="button" className="wr-field-link" onClick={()=>openTeam(row.id)}>
                {sources.length>0 && root.WrWireLogo && <root.WrWireLogo className="wr-field-logo" sources={sources} initials={nameOf(teams,row.id).slice(0,2)} />}
                {nameOf(teams,row.id)}</button><Meter value={row.playoffPct}/></li>;
        })}</ul>;
        return <div className="wr-field-predict">
            {ranked.length>0 && <section className="wr-field-group" aria-label="Projected playoff field">
                <h5>Projected playoff field</h5>{fieldRows(ranked.slice(0,slots))}
                {ranked.length>slots && <><h5 style={{borderTop:'1px dashed currentColor',paddingTop:'.75rem'}}>On the bubble</h5>{fieldRows(ranked.slice(slots,slots+2))}</>}
            </section>}
            <CompareTeams rows={rows} ledger={ledger} defaultId={defaultId}/>
            {games.length>0 && <>
                <div className="wr-field-matchweek"><h5>Pick the winners</h5>{weeks.length>1 ? <label className="wr-field-select"><span>Matchup week</span><select value={active} onChange={e=>onWeek(Number(e.target.value))}>{weeks.map(w=><option key={w} value={w}>Week {w}</option>)}</select></label> : <b>Week {active}</b>}</div>
                <div className="wr-field-games">{games.filter(g=>g.week===active).map(g=><div key={g.key} className="wr-field-game" role="group" aria-label={nameOf(teams,g.a)+' versus '+nameOf(teams,g.b)}>
                    {[[g.a,g.winPctA,g.scoreA],[g.b,g.winPctB,g.scoreB]].map(([id,win,score])=><button key={id} type="button" disabled={!baseline?.available} aria-pressed={picks[g.key]===id} aria-label={'Pick '+nameOf(teams,id)+' to win in Week '+g.week} aria-description={pct(win)+' chance to win'+(Number.isFinite(score)?', '+score.toFixed(1)+' projected points':'')} onClick={()=>onPick(g.key,id)}>
                        <strong>{nameOf(teams,id)}</strong><b>{pct(win)} <span>to win</span></b><small>{Number.isFinite(score) && score.toFixed(1)+' projected points'}</small>{picks[g.key]===id && <em>Picked to win</em>}
                        {picks[g.key] && forecast?.available && <small>Playoffs {pct(baseline.rows.find(t=>t.id===id)?.playoffPct)} → {pct(forecast.rows.find(t=>t.id===id)?.playoffPct)}</small>}
                    </button>)}
                </div>)}</div>
            </>}
            {Object.keys(picks).length>0 && forecast?.available && <details className="wr-field-impact"><summary>Impact on playoff odds</summary>
                {changes.length ? <table className="wr-field-grid"><thead><tr><th>Team</th><th>Before</th><th>With picks</th><th>Change</th></tr></thead><tbody>
                    {changes.map(t=><tr key={t.id}><th scope="row">{nameOf(teams,t.id)}</th><td>{pct(t.from)}</td><td>{pct(t.to)}</td><td>{changeText(t.diff)}</td></tr>)}
                </tbody></table> : <p>The picked results give each team the same displayed playoff odds.</p>}
            </details>}
        </div>;
    }
    root.WrWireFieldDesk = function WireFieldDesk({league,race,ledger,schedule,priorSeasons,teamFilter}) {
        const [tab,setTab]=React.useState('field');
        const [focused,setFocused]=React.useState(null);
        const [highlight,setHighlight]=React.useState('');
        const [week,setWeek]=React.useState(null);
        const [picks,setPicks]=React.useState({});
        const titleRef=React.useRef(null);
        const rows=race.rows;
        const teams=React.useMemo(()=>new Map(rows.map(t=>[t.id,t])),[rows]);
        const model=React.useMemo(()=>root.WrWireFieldSeeding.prepare({league,race,ledger,priorSeasons}),[league,race,ledger,priorSeasons]);
        const opts=React.useMemo(()=>({league,race,ledger,schedule,model}),[league,race,ledger,schedule,model]);
        const baseline=React.useMemo(()=>root.WrWireFieldForecast.build(opts),[opts]);
        const activePicks=React.useMemo(()=>Object.fromEntries((baseline?.games || []).filter(g=>picks[g.key]===g.a || picks[g.key]===g.b).map(g=>[g.key,picks[g.key]])),[baseline,picks]);
        const count=Object.keys(activePicks).length;
        const forecast=React.useMemo(()=>count?root.WrWireFieldForecast.build({...opts,picks:activePicks}):baseline,[count,activePicks,opts,baseline]);
        const rates=new Map((forecast?.available ? forecast.rows : []).map(r=>[r.id,r]));
        const first=teams.has(String(teamFilter)) ? String(teamFilter) : race.seedReport?.winnerId || rows[race.slots-1]?.id;
        const selected=teams.get(focused) || teams.get(first) || rows[0];
        React.useEffect(()=>{setFocused(null);},[teamFilter]);
        if (!selected) return null;
        const seeds=model.current && !model.current.unresolved ? model.current.seeds : [];
        const leaders=seeds.length ? model.current.divisionWinners : [];
        const divisions=model.divisions || [];
        const nav=[['field',model.automaticBerths?'Wild card':'Playoff field'],...(divisions.length?[['divisions','Divisions']]:[]),['seeds','Seed odds'],['paths','Team paths'],['predict','Predict matchups']];
        const openTab=value=>{setTab(value);titleRef.current?.focus();};
        const openTeam=id=>{setFocused(id);openTab('paths');};
        const pick=(key,id)=>setPicks(old=>{const next={...old};if(next[key]===id)delete next[key];else next[key]=id;return next;});
        const group=(title,ids,order='seed')=><Group key={title} title={title} ids={ids} teams={teams} league={league} rates={rates} seeds={seeds} order={order} statusById={model.statusById} openTeam={openTeam}/>;
        const waiting=!schedule && race.remainingWeeks>0;
        const problem=waiting ? 'Loading the remaining schedule…' : forecast?.reason || 'The remaining schedule and completed scores are needed for playoff odds.';
        return <section className="wr-field-desk" aria-label="Interactive playoff picture">
            <div className="wr-field-heading"><h4 ref={titleRef} tabIndex="-1">Playoff picture</h4><span>Through Week {race.throughWeek} · {race.slots} spots</span></div>
            <div className="wr-field-nav" role="group" aria-label="Playoff picture views">{nav.map(([key,label])=><button key={key} type="button" aria-pressed={key===tab} onClick={()=>setTab(key)}>{label}</button>)}</div>
            {model.mode==='assumed' && <p className="wr-field-model-note"><strong>Model assumption</strong> {model.note}</p>}
            {tab==='field' && model.mode==='ctb' && <p className="wr-field-rule">The top six qualify by overall record, then total points scored. Each week counts a matchup result and a result against the league median.</p>}
            {tab==='field' && model.current?.unresolved && <p className="wr-field-rule">A current seed remains tied under the available tiebreakers. The standings below are ordered by record.</p>}
            {count>0 && <div className="wr-field-pick-count"><strong aria-live="polite">{count} {count===1?'pick':'picks'} applied to projections</strong><button type="button" onClick={()=>setPicks({})}>Reset picks</button></div>}
            {!forecast?.available && <p className="wr-field-note" role="status">{problem}</p>}
            {tab==='field' && <div className="wr-field-standings">
                {seeds.length ? <>{group('Division leaders',seeds.filter(id=>leaders.includes(id)))}{group(leaders.length?'Wild cards':'Inside the field',seeds.filter(id=>!leaders.includes(id)))}{group('Outside the field',rows.map(t=>t.id).filter(id=>!seeds.includes(id)),'odds')}</> : group('Teams by record',rows.map(t=>t.id))}
            </div>}
            {tab==='divisions' && <div className="wr-field-standings">{divisions.map(d=>group(d.name,d.ids,'division'))}</div>}
            {tab==='seeds' && forecast?.available && <><div className="wr-field-seed-heading"><h5>Chance to finish at each seed</h5><TeamSelect label="Highlight a team" teams={rows} value={highlight} onChange={setHighlight} allowAll/></div><SeedBoard slots={race.slots} rows={forecast.rows} teams={teams} onTeam={openTeam} highlight={highlight}/></>}
            {tab==='paths' && <><TeamSelect label="Explore a team" teams={rows} value={selected.id} onChange={setFocused}/><TeamPaths team={selected} row={rates.get(selected.id)} baseline={count?baseline?.rows.find(r=>r.id===selected.id):null} teams={teams} race={race} onPredict={w=>{setWeek(w);openTab('predict');}}/></>}
            {tab==='predict' && <Matchups league={league} slots={race.slots} openTeam={openTeam} forecast={forecast} baseline={baseline} rows={rows} teams={teams} picks={activePicks} onPick={pick} week={week} onWeek={setWeek} defaultId={selected.id} ledger={ledger}/>}
            {forecast?.available && <details className="wr-field-method"><summary>How the forecast works</summary><p>{forecast.simCount.toLocaleString('en-US')} simulated finishes use the remaining schedule and each team’s scoring history through Week {race.throughWeek}. Picks condition the selected games on the chosen winners. A forecast of 0% or 100% describes the sampled finishes. Clinched and eliminated labels require a mathematical guarantee.</p>
                {model.mode!=='assumed' && model.note && <p>{model.note}</p>}
                {forecast.skipped>0 && <p>{forecast.skipped.toLocaleString('en-US')} additional finishes had an unresolved tiebreak and are excluded from the percentages.</p>}
            </details>}
        </section>;
    };
})(window);
