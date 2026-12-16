// Interactive edition of The Wire's regular-season playoff picture.
(function (root) {
    'use strict';
    const pct = root.App?.PlayoffOdds?.formatPct || (value => !Number.isFinite(value) ? 'Unavailable' : value > 0 && value < 1 ? '<1%' : value < 100 && value > 99 ? '>99%' : Math.round(value) + '%');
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
    function Group({title, ids, teams, league, rates, seeds, order, openTeam, statusById, withPicks}) {
        if (!ids.length) return null;
        const hasOdds = rates.size > 0;
        const division = order === 'division';
        const byOdds = order === 'odds' && hasOdds;
        const orderedIds = byOdds
            ? [...ids].sort((a, b) => (rates.get(b)?.playoffPct ?? -1) - (rates.get(a)?.playoffPct ?? -1))
            : ids;
        return <section className="wr-field-group">
            <h5>{title}</h5>
            <div className="wr-field-row wr-field-columns" aria-hidden="true"><span>Team</span><span>{withPicks ? 'Now' : 'Record'}</span>{hasOdds && <span>{withPicks ? 'With picks' : 'Playoff odds'}{byOdds && ' ↓'}</span>}</div>
            <ol className="wr-field-list" aria-label={byOdds ? 'Teams by playoff odds, highest first' : undefined}>{orderedIds.map((id,index)=>{
                const team=teams.get(id);
                if (!team) return null;
                const status=statusById?.[id];
                const seed=seeds.indexOf(id)+1;
                const rank=division ? index+1 : seed;
                return <li key={id}>
                    <button type="button" className="wr-field-row" aria-label={'View team paths for '+team.name} aria-description={['Current record '+team.record, ['Clinched','Eliminated'].includes(status) && status, hasOdds && pct(rates.get(id)?.playoffPct)+' to qualify'+(withPicks?' with picks':'')].filter(Boolean).join(', ')} onClick={()=>openTeam(id)}>
                        <span className="wr-field-name">
                            {rank>0 && <b className="wr-field-rank" title={(division?'Division rank ':'Current seed ')+rank}>{rank}</b>}
                            <span>{team.name}{['Clinched','Eliminated'].includes(status) && <small>{status}</small>}</span>
                        </span>
                        <span className="wr-field-record">{team.record}</span>
                        {hasOdds && <Meter value={rates.get(id)?.playoffPct} />}
                    </button>
                </li>;
            })}</ol>
        </section>;
    }
    function SeedMatrix({rows,teams,slots,onTeam,highlight}) {
        const seeds=Array.from({length:slots},(_,i)=>i);
        const ordered=highlight ? [...rows].sort((a,b)=>Number(b.id===highlight)-Number(a.id===highlight)) : rows;
        return <details className="sports-seed-matrix">
            <summary>All seed probabilities</summary>
            <div role="region" aria-label="Seed probabilities" tabIndex={0}>
                <table><thead><tr><th scope="col">Team</th>{seeds.map(i=><th key={i} scope="col">#{i+1}</th>)}</tr></thead>
                <tbody>{ordered.map(row=><tr key={row.id} className={row.id===highlight?'wr-field-highlight':undefined}>
                    <th scope="row"><button type="button" className="wr-field-link" onClick={()=>onTeam(row.id)}>{nameOf(teams,row.id)}</button></th>
                    {seeds.map(i=><td key={i}>{pct(row.seedPcts[i])}</td>)}
                </tr>)}</tbody></table>
            </div>
        </details>;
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
    root.WrScoreReconciliation = function ScoreReconciliation({forecast, league, ledger, throughWeek}) {
        const service = root.App?.PlayoffOdds;
        const snapshot = forecast?.snapshot || service?.finalStandings?.({league, ledger, throughWeek});
        const groups = service?.scoreDifferences?.(snapshot);
        if (!groups?.length) return null;
        const history = root.WrWireChronicles?.scoringHistory?.(league,snapshot);
        const names = new Map((forecast?.rows || ledger.rows).map(t => {
            const id = String(t.id ?? t.rosterId);
            return [id, (league && root.WrWireIdentity?.resolve?.(league,id)?.teamName) || t.name];
        }));
        const delta = n => (n<0?'−':n>0?'+':'')+points(Math.abs(n)/100);
        return <details className="wr-score-reconciliation">
            <summary>Scoring differences{groups[0].total !== 0 && <> · {groups[0].label} <span className="wr-wire-score-token">{delta(groups[0].total)}</span></>}</summary>
            {history ? <p>Revised stats for nine defenders match the gap. They add {history.map((t,i)=>points(t.delta/100)+(i ? '' : ' points')+' in Week '+t.week).join(' and ')} without changing a winner.</p>
                : <p>Standings use posted totals. Recaps use game scores.</p>}
            {groups.map(group => <table key={group.label}>
                <caption>{group.label} · Through Week {snapshot.throughWeek}</caption>
                <thead><tr><th scope="col">Team</th><th scope="col">Games</th><th scope="col">Posted</th><th scope="col" aria-label="Posted minus games">Gap</th></tr></thead>
                <tbody><tr><th scope="row">League</th><td>{points(group.games/100)}</td><td>{points(group.posted/100)}</td><td>{delta(group.total)}</td></tr>
                    {group.differences.map(row => <tr key={row.id}><th scope="row">{names.get(String(row.id)) || 'Team '+row.id}</th>
                    <td>{points(row.games/100)}</td><td>{points(row.posted/100)}</td><td>{delta(row.delta)}</td></tr>)}</tbody>
            </table>)}
        </details>;
    };
    function TeamPaths({team,row,baseline,teams,onPredict,opts,forecast,picker}) {
        const [week,setWeek]=React.useState(null);
        const active=row?.games.find(g=>g.week===week) || row?.games[0];
        const conditional=game=>game && (root.App?.PlayoffOdds?.conditional?.(opts,forecast,team.id,game) || game);
        const g=conditional(active);
        const outside=conditional(row?.swingGame);
        const swing=outside && outside.ifWin!=null && outside.ifLoss!=null ? outside : null;
        const pathRows = [...(row?.paths || [])].sort((a,b)=>b.wins-a.wins || b.ties-a.ties);
        const distribution=row?.seedPcts.map((value,i)=>({value,seed:i+1})).filter(s=>s.value>0) || [];
        return <div className="wr-field-paths">
            <div className="wr-field-team-head">
                <div className="wr-field-team-picker"><h5>{team.name}</h5>{picker}</div>
                <p>{team.record}{Number.isFinite(team.pointsFor) && ' · '+points(team.pointsFor)+' points for'}</p>
                {row && <div className="wr-field-hero-number"><b>{pct(row.playoffPct)}</b><span>{baseline?'With picks':'Playoff odds'}</span></div>}</div>
            {baseline && row && <p className="wr-field-delta">Before picks {pct(baseline.playoffPct)} · {changeText(row.playoffPct-baseline.playoffPct)}</p>}
            {row ? <>
                <dl className="wr-field-metrics">{[['Win division',row.divisionPct],['Wild card',row.wildcardPct],['First-round bye',row.byePct],['Win title',row.titlePct],['Miss field',row.missPct]].filter(([,n])=>Number.isFinite(n)).map(([label,n])=><div key={label}><dt>{label}</dt><dd>{pct(n)}</dd></div>)}</dl>
                {row.games.length>0 && <section><h5>Playoff odds by game result</h5>
                    {row.games.length>1 && <select aria-label="Matchup week" value={g.week} onChange={e=>setWeek(Number(e.target.value))}>
                        {row.games.map(g=><option key={g.key} value={g.week}>Week {g.week}</option>)}
                    </select>}
                    <ul className="wr-field-conditions"><li key={g.key}>
                    <span>{row.games.length===1 && 'Week '+g.week+' · '}{nameOf(teams,g.opponentId)}</span>
                    <div>{Number.isFinite(g.ifWin) && g.ifWin===g.ifLoss ? <span>Either result <b>{pct(g.ifWin)}</b></span> : <>
                        {Number.isFinite(g.ifWin) && <span>With a win <b>{pct(g.ifWin)}</b></span>}{Number.isFinite(g.ifLoss) && <span>With a loss <b>{pct(g.ifLoss)}</b></span>}
                        {g.ifWin==null && g.ifLoss==null && <span>Conditional odds unavailable.</span>}
                    </>}</div>
                    <button type="button" className="wr-field-link" onClick={()=>onPredict(g.week)}>Predict Week {g.week} →</button>
                </li></ul>
                    {!row.status && [g.ifWin,g.ifLoss].some(p=>p===0 || p===100) && <p>0% and 100% reflect {forecast.simCount.toLocaleString('en-US')} simulations. Only a confirmed clinch or elimination settles a berth.</p>}
                </section>}
                {row.medianPaths?.length>0 && <section><h5>Week {row.games[0].week} matchup and median</h5>
                    <table className="wr-field-grid"><thead><tr><th>Matchup</th><th>Median</th><th>Chance</th><th>Playoffs</th></tr></thead>
                    <tbody>{row.medianPaths.map(p=><tr key={p.matchupWon+'-'+p.aboveMedian}><th scope="row">{p.matchupWon?'Win':'Loss'}</th><td>{p.aboveMedian?'Above':'Below'}</td><td>{pct(p.chancePct)}</td><td>{p.playoffPct!=null?pct(p.playoffPct):p.count?'Low sample':'No sample'}</td></tr>)}</tbody></table>
                    {row.medianTies>0 && <small>{row.medianTies} simulated {row.medianTies===1?'finish':'finishes'} with a matchup or median tie excluded from this table.</small>}
                </section>}
                {swing && <section className="wr-field-rooting"><h5>Week {swing.week} · Outside help</h5>
                    <table className="wr-field-grid"><thead><tr><th scope="col">Winner</th><th scope="col">Playoff odds for {team.name}</th></tr></thead>
                    <tbody>{[[swing.winnerId,swing.ifWin],[swing.otherId,swing.ifLoss]].map(([id,odds])=><tr key={id}><th scope="row">{nameOf(teams,id)}</th><td>{pct(odds)}</td></tr>)}</tbody></table>
                </section>}
                {pathRows.length>0 && <section><h5>Paths by final record</h5>
                    <table className="wr-field-grid"><thead><tr><th>Finish</th><th>Chance of finish</th><th>Make playoffs</th></tr></thead>
                    <tbody>{pathRows.map(p=><tr key={record(p)}><th scope="row">{record(p)}</th><td>{pct(p.chancePct)}</td><td>{p.playoffPct==null?'Low sample':pct(p.playoffPct)}</td></tr>)}</tbody></table>
                </section>}
                {distribution.length>0 && <section><h5>Where they could land</h5><ul className="wr-field-seed-dist">{distribution.map(({value,seed})=><li key={seed}><span>Seed {seed}</span><Meter value={value} /></li>)}</ul></section>}
            </> : <p>{team.needed}</p>}
        </div>;
    }
    function CompareTeams({league,rows=[],ledger,defaultId,opponentId}) {
        const [first,setFirst]=React.useState(defaultId);
        const [second,setSecond]=React.useState(opponentId);
        const a=rows.find(t=>t.id===String(first)) || rows[0];
        const b=rows.find(t=>t.id===String(second) && t.id!==a?.id) || rows.find(t=>t.id!==a?.id);
        const projection=React.useMemo(()=>a && b && root.WrWireFieldForecast?.matchup({league,ledger,a:a.id,b:b.id}),[league,ledger,a?.id,b?.id]);
        if (!a || !b) return null;
        return <details className="wr-field-compare"><summary>Compare any two teams</summary>
            <div className="wr-field-select-pair"><TeamSelect label="First team" teams={rows} value={a.id} onChange={id=>{if(id===b.id)setSecond(a.id);setFirst(id);}}/>
            <TeamSelect label="Opponent" teams={rows} value={b.id} exclude={a.id} onChange={setSecond}/></div>
            {projection ? <div className="wr-field-comparison" aria-live="polite">{[[a,projection.winPctA,projection.scoreA],[b,projection.winPctB,projection.scoreB]].map(([t,win,score])=>
                <div key={t.id}><strong>{t.name}</strong><span>Chance to win</span><Meter value={win}/><small>{Number.isFinite(score) && score.toFixed(1)+' projected points'}</small></div>)}</div> : <p>More completed scoring history is needed to compare these teams.</p>}
        </details>;
    }
    root.WrWireMatchupCompare = function WireMatchupCompare({league,rows,ledger,defaultId,opponentId}) {
        if (!rows || rows.length<2) return null;
        return <div className="wr-field-desk wr-field-standalone"><CompareTeams league={league} key={defaultId+'|'+opponentId} rows={rows} ledger={ledger} defaultId={defaultId} opponentId={opponentId}/></div>;
    };
    function Matchups({league,statusById,rates,openTeam,forecast,baseline,rows,teams,picks,onPick,week,onWeek,defaultId,ledger}) {
        const games=baseline?.games || [];
        const weeks=[...new Set(games.map(g=>g.week))].sort((a,b)=>a-b);
        const active=weeks.includes(week)?week:weeks[0];
        const changes=(forecast?.available && baseline?.available && Object.keys(picks).length)
            ? forecast.rows.map(row=>({row,base:baseline.rows.find(t=>t.id===row.id)})).filter(x=>x.base).map(({row,base})=>({id:row.id,from:base.playoffPct,to:row.playoffPct,diff:row.playoffPct-base.playoffPct})).filter(t=>Math.abs(t.diff)>=0.05).sort((a,b)=>Math.abs(b.diff)-Math.abs(a.diff)) : [];
        // Individual qualification chances cannot identify a legal joint field.
        return <div className="wr-field-predict">
            {games.length>0 && <>
                <div className="wr-field-matchweek">{weeks.length>1 ? <label className="wr-field-select"><span>Matchup week</span><select value={active} onChange={e=>onWeek(Number(e.target.value))}>{weeks.map(w=><option key={w} value={w}>Week {w}</option>)}</select></label> : <h5>Week {active}</h5>}</div>
                <div className="wr-field-games">{games.filter(g=>g.week===active).map(g=><div key={g.key} className="wr-field-game" role="group" aria-label={nameOf(teams,g.a)+' versus '+nameOf(teams,g.b)}>
                    {[[g.a,g.winPctA,g.scoreA],[g.b,g.winPctB,g.scoreB]].map(([id,win,score])=><button key={id} type="button" disabled={!baseline?.available} aria-pressed={picks[g.key]===id} aria-label={'Pick '+nameOf(teams,id)+' to win in Week '+g.week} aria-description={pct(win)+' chance to win'+(Number.isFinite(score)?', '+score.toFixed(1)+' projected points':'')} onClick={()=>onPick(g.key,id)}>
                        <strong>{picks[g.key]===id && <span aria-hidden="true">✓ </span>}{nameOf(teams,id)}</strong><b>{pct(win)} <span>to win</span></b><small>{Number.isFinite(score) && score.toFixed(1)+' projected points'}</small>
                        {picks[g.key] && forecast?.available && <small>Playoffs {pct(baseline.rows.find(t=>t.id===id)?.playoffPct)} → {pct(forecast.rows.find(t=>t.id===id)?.playoffPct)}</small>}
                    </button>)}
                </div>)}</div>
            </>}
            {changes.length>0 && <details className="wr-field-impact"><summary>Impact on playoff odds</summary>
                <table className="wr-field-grid"><thead><tr><th>Team</th><th>Before</th><th>With picks</th><th>Change</th></tr></thead><tbody>
                    {changes.map(t=><tr key={t.id}><th scope="row">{nameOf(teams,t.id)}</th><td>{pct(t.from)}</td><td>{pct(t.to)}</td><td>{changeText(t.diff)}</td></tr>)}
                </tbody></table>
            </details>}
            {rates.size>0 && <Group title="Chance to qualify" ids={rows.map(t=>t.id)} teams={teams} league={league} rates={rates} seeds={[]} order="odds" openTeam={openTeam} statusById={statusById} withPicks={Object.keys(picks).length>0}/>}
            <CompareTeams league={league} rows={rows} ledger={ledger} defaultId={defaultId}/>
        </div>;
    }
    function RemainingSchedule({rows=[]}) {
        const names = new Map(rows.map(t => [String(t.id), t.name]));
        const teams = rows.map(t => {
            const {available,covered,total,games,opponentWinPct} = t.remainingSchedule || {};
            const complete = available && total>0 && covered===total && games?.length===total &&
                games.every(g => names.get(String(g.opponentId))) && Number.isFinite(opponentWinPct);
            return {...t, score:complete ? opponentWinPct : null};
        }).sort((a,b) => (b.score ?? -1)-(a.score ?? -1) || String(a.name || a.id).localeCompare(String(b.name || b.id)));
        const median = teams.some(t => t.remainingSchedule?.medianDecisions>0);
        const total = teams[0]?.remainingSchedule?.total;
        return <details className="wr-opposition">
            <summary>Remaining fantasy schedule</summary>
            {!teams.some(t=>t.score!=null) ? <p>Opponent ratings unavailable.</p> :
                <table>
                    <caption>Opponent win rate against an equally weighted league field · 50% average{median && ' · Median games excluded'}</caption>
                    <thead><tr><th scope="col">Team</th><th scope="col">{total===1 ? 'Week '+teams[0].remainingSchedule.games[0].week : 'Games'}</th><th scope="col" aria-label="Opponent win percentage">Win %</th></tr></thead>
                    <tbody>{teams.map(t=>{
                        const {games,covered,total:count}=t.remainingSchedule || {};
                        return <tr key={t.id}>
                            <th scope="row">{t.name}</th>
                            <td>{count===1 && t.score!=null ? names.get(String(games[0].opponentId)) :
                                count ? covered+'/'+count : '—'}</td>
                            <td>{t.score==null ? 'Unavailable' : t.score.toFixed(1)+'%'}</td>
                        </tr>;
                    })}</tbody>
                </table>}
        </details>;
    }
    root.WrRemainingSchedule = RemainingSchedule;
    function BracketTerms({bracket}) {
        if (!bracket || bracket.titleHold || !bracket.roundWeeks?.length) return null;
        const {byes,reseed,roundWeeks} = bracket;
        const weeks = roundWeeks.map(round=>round.join('–')).join(' / ');
        return <p>Weeks {weeks} · {byes===0 ? 'No byes' : byes===1 ? 'Top seed gets a bye' : 'Top '+byes+' seeds get byes'} · {reseed ? 'Winners reseed each round' : 'Fixed bracket'} · Higher seed advances on a tie</p>;
    }

    root.WrWireFieldDesk = function WireFieldDesk({league,race,ledger,schedule,priorSeasons,teamFilter}) {
        const [tab,setTab]=React.useState('field');
        const [focused,setFocused]=React.useState(null);
        const [highlight,setHighlight]=React.useState('');
        const [week,setWeek]=React.useState(null);
        const [scenario,setScenario]=React.useState({});
        const titleRef=React.useRef(null);
        const rows=race.rows;
        const teams=React.useMemo(()=>new Map(rows.map(t=>[t.id,t])),[rows]);
        const model=React.useMemo(()=>root.WrWireFieldSeeding.prepare({league,race,ledger,schedule,priorSeasons}),[league,race,ledger,schedule,priorSeasons]);
        const opts=React.useMemo(()=>({league,race,ledger,schedule,model}),[league,race,ledger,schedule,model]);
        const baseline=React.useMemo(()=>root.WrWireFieldForecast.build(opts),[opts]);
        const version=baseline?.snapshot?.version;
        // A refresh can temporarily clear the schedule. Expire a pick only
        // once we can compare it with the next complete baseline.
        React.useEffect(()=>{
            if (version && scenario.version && version!==scenario.version) setScenario({});
        },[version,scenario.version]);
        const picks=scenario.version===version ? scenario.picks || {} : {};
        React.useEffect(()=>{
            if (race.calendar && baseline?.available) root.App?.PlayoffOdds?.archiveBaseline?.(baseline,race.calendar);
        },[baseline,race.calendar]);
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
        const pick=(key,id)=>setScenario(old=>{
            const next=old.version===version ? {...old.picks} : {};
            if(next[key]===id) delete next[key]; else next[key]=id;
            return {version,picks:next};
        });
        const group=(title,ids,order='seed')=><Group key={title} title={title} ids={ids} teams={teams} league={league} rates={rates} seeds={seeds} order={order} statusById={model.statusById} openTeam={openTeam} withPicks={count>0}/>;
        const waiting=!schedule && race.remainingWeeks>0;
        const problem=waiting ? 'Loading the remaining schedule…' : forecast?.reason || 'The remaining schedule and completed scores are needed for playoff odds.';
        return <section className="wr-field-desk" aria-label="Interactive playoff picture">
            <div className="wr-field-heading"><h4 ref={titleRef} tabIndex="-1">Playoff picture</h4><span>Through Week {race.throughWeek} · {race.slots} {race.slots===1?'spot':'spots'}</span></div>
            <div className="wr-field-nav" role="group" aria-label="Playoff picture views">{nav.map(([key,label])=><button key={key} type="button" aria-pressed={key===tab} onClick={()=>setTab(key)}>{label}</button>)}</div>
            {tab==='field' && model.mode==='ctb' && <p className="wr-field-rule">Overall record, then points scored · No automatic division berths{race.decisionsPerWeek===2 && ' · Head-to-head + median'}</p>}
            {tab==='field' && model.current?.unresolved && <p className="wr-field-rule">Current seeds unresolved after tiebreakers.</p>}
            {count>0 && <div className="wr-field-pick-count"><strong aria-live="polite">Scenario · {count} {count===1?'pick':'picks'}</strong><button type="button" onClick={()=>setScenario({})}>Reset picks</button></div>}
            {!forecast?.available && <p className="wr-field-note" role="status">{problem}</p>}
            {tab==='field' && <div className="wr-field-standings">
                {seeds.length ? <>{group('Division leaders',seeds.filter(id=>leaders.includes(id)))}{group(leaders.length?'Wild cards':'Inside the field',seeds.filter(id=>!leaders.includes(id)))}{group('Outside the field',rows.map(t=>t.id).filter(id=>!seeds.includes(id)),'odds')}</> : group('Teams by record',rows.map(t=>t.id))}
            </div>}
            {forecast?.snapshot?.bracket?.titleHold && <p className="wr-field-note" role="status">Title odds unavailable. {forecast.snapshot.bracket.titleHold}</p>}
            {tab==='field' && baseline?.available && <root.WrScoreReconciliation forecast={baseline}/>}
            {tab==='field' && forecast?.available && race.remainingWeeks>0 && <RemainingSchedule rows={forecast.rows}/>}
            {tab==='field' && root.WrWireAccuracy && <root.WrWireAccuracy league={league} sim={count ? null : baseline}/>}
            {tab==='divisions' && <div className="wr-field-standings">{divisions.map(d=>group(d.name,d.ids,'division'))}</div>}
            {tab==='seeds' && forecast?.available && <><div className="wr-field-seed-heading"><h5>Chance to finish at each seed</h5><TeamSelect label="Highlight a team" teams={rows} value={highlight} onChange={setHighlight} allowAll/></div><SeedBoard slots={race.slots} rows={forecast.rows} teams={teams} onTeam={openTeam} highlight={highlight}/><SeedMatrix slots={race.slots} rows={forecast.rows} teams={teams} onTeam={openTeam} highlight={highlight}/></>}
            {tab==='paths' && <TeamPaths opts={opts} forecast={forecast} team={selected} row={rates.get(selected.id)}
                picker={<TeamSelect label="Explore a team" teams={rows} value={selected.id} onChange={setFocused}/>}
                baseline={count?baseline?.rows.find(r=>r.id===selected.id):null} teams={teams} onPredict={w=>{setWeek(w);openTab('predict');}}/>}
            {tab==='predict' && <Matchups league={league} rates={rates} statusById={model.statusById} openTeam={openTeam} forecast={forecast} baseline={baseline} rows={rows} teams={teams} picks={activePicks} onPick={pick} week={week} onWeek={setWeek} defaultId={selected.id} ledger={ledger}/>}
            {forecast?.available && <details className="wr-field-method"><summary>How the forecast works</summary><p>{forecast.simCount.toLocaleString('en-US')} simulated {forecast.simCount===1?'finish':'finishes'} · Last four scores weighted 1.5×.{forecast.snapshot?.priorGames>0 && ' Four games at the league average temper each team’s scoring estimate.'} Picks fix winners. A simulated 0% or 100% is still an estimate.</p>
                {!(model.mode==='ctb' && tab==='field') && model.note && <p>{model.note}</p>}
                <BracketTerms bracket={forecast.snapshot?.bracket}/>
                {forecast.snapshot && <small>{forecast.snapshot.modelVersion} · {forecast.snapshot.version}</small>}
            </details>}
        </section>;
    };
})(window);
