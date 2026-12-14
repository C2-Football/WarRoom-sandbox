// ══════════════════════════════════════════════════════════════════
// js/components/season-odds-panel.js — window.WrSeasonOdds
// Playoff odds (Monte Carlo) + this-week leverage + playoff-weeks SOS +
// the luck ledger, as one self-contained panel.
//
// Lives in Game Day (owner ruling 2026-07-30: "season odds would work better
// as a tab in gameday"). It started as an Analytics sub-tab, but Analytics is
// where you study the league and Game Day is where you act — and Game Day
// already owned the season outlook (proj record, bye watch, schedule rail).
// Extracted to its own file rather than inlined so lineup.js (~1300 lines)
// doesn't absorb another 200 of JSX.
//
//   <WrSeasonOdds active currentLeague myRoster playersData statsData
//                 stats2025Data leagueSkin pro onSummary />
//
// Engines: App.Luck (luck-engine.js), App.PlayoffOdds (playoff-odds.js).
// ══════════════════════════════════════════════════════════════════
function WrSeasonOdds({ active, currentLeague, myRoster, playersData, statsData, stats2025Data, leagueSkin, pro, onSummary }) {
    const GOLD = 'var(--gold, #d4af37)', SILVER = 'var(--silver, #9aa0a6)', TEXT = 'var(--text, #e8e8ea)';
    const GREEN = 'var(--k-2ecc71, #2ecc71)', RED = 'var(--k-e74c3c, #e74c3c)';
    const PANEL = 'var(--panel, #15151b)', LINE = 'var(--ov-4, rgba(255,255,255,0.08))';
    const MONO = 'var(--font-mono, "JetBrains Mono", monospace)';
    const mono = { fontFamily: MONO, fontVariantNumeric: 'tabular-nums' };
    const microHdr = { font: '600 var(--text-micro, 0.6875rem) ' + MONO, color: 'var(--text-muted, #8D887E)', letterSpacing: '0.08em', textTransform: 'uppercase' };

    const leagueId = currentLeague?.league_id || currentLeague?.id || '';
    const service = window.App?.PlayoffOdds;
    const percent = service?.formatPct || (v=>Number.isFinite(v)?v+'%':'—');
    const noPlayoffs = leagueSkin?.features?.showPlayoffOdds === false;
    const revision = service?.useRevision?.(currentLeague,active && !noPlayoffs);
    const seasonOver = ['complete','offseason'].includes(leagueSkin?.phase);
    const key = [revision,leagueId,currentLeague?.season,myRoster?.roster_id,seasonOver,active,noPlayoffs].join('|');
    const [state, setState] = React.useState({status:'idle'});
    const so = state.key===key ? state : {status:'idle'};
    React.useEffect(() => {
        if (!active || noPlayoffs) return;
        if (!service?.load || !currentLeague) { setState({key,status:'unavailable'}); return; }
        const controller = new AbortController();
        const signal = controller.signal;
        setState({key,status:'loading'});
        service.load({league:currentLeague,myRosterId:myRoster?.roster_id,seasonOver,signal}).then(data=>{
            if (signal.aborted) return;
            const pws = Number(currentLeague.settings?.playoff_week_start);
            const playoffWeeks = window.App?.PlayoffSeeding?.roundWeeks?.(currentLeague.settings)?.flat() || [];
            setState({...data,key,status:'ready',pws,playoffWeeks});
            const bump = () => { if (!signal.aborted) setState(s=>s.key===key ? {...s,sosTick:(s.sosTick||0)+1}:s); };
            if (playoffWeeks.length) {
                try { window.App?.SOS?.initialize?.(currentLeague.season,playersData,bump); } catch (_) { /* optional */ }
                try { window.App?.NflContext?.load?.(playoffWeeks,currentLeague.season)?.then(bump).catch(()=>{}); } catch (_) { /* optional */ }
            }
        }).catch(()=>{ if(!signal.aborted) setState({key,status:'error'}); });
        return ()=>controller.abort();
    }, [key, service]);

    // Starters for the playoff-SOS grid (recomputes when SOS / NFL context land).
    const sos = React.useMemo(() => {
        if (so.status !== 'ready' || !so.playoffWeeks?.length) return null;
        const WP = window.App?.WeeklyProj, PO = window.App?.PlayoffOdds;
        if (!WP || !PO || !myRoster) return null;
        try {
            const res = WP.optimalForRoster(myRoster, currentLeague, { playersData, statsData, priorData: stats2025Data, week: so.curWk });
            const starters = (res.optimal?.starters || []).map(s => ({
                pid: s.pid, pos: s.pos,
                team: String(playersData?.[s.pid]?.team || '').toUpperCase() || null,
            })).filter(s => s.team);
            return PO.playoffSos({ starters, playersData, weeks: so.playoffWeeks });
        } catch (e) { return null; }
    }, [so.status, so.sosTick, leagueId]);

    // Keep the optional host callback scoped to this roster and service revision.
    const myId = String(myRoster?.roster_id ?? '');
    const mine = so.status === 'ready' && so.sim ? so.sim.rows.find(r => String(r.rosterId) === myId) : null;
    React.useEffect(() => {
        if (typeof onSummary !== 'function') return;
        onSummary(mine ? { projWins: mine.projWins, projLosses: mine.projLosses, playoffPct: mine.playoffPct, revision: service.revision(currentLeague) } : null);
    }, [key, mine ? mine.projWins : null, mine ? mine.projLosses : null, mine ? mine.playoffPct : null]);

    // ── Shells ───────────────────────────────────────────────────────
    const Section = ({ title, meta, children }) => (
        <div className="gd-season-odds" style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '14px 16px' }}>
            <div className="gd-season-odds-heading" style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                <span className="gd-season-odds-title" style={{ fontSize: '0.72rem', letterSpacing: '0.08em', color: SILVER, fontWeight: 600, textTransform: 'uppercase' }}>{title}</span>
                {meta ? <span className="gd-season-odds-meta" style={{ ...microHdr, textTransform: 'none', letterSpacing: 0 }}>{meta}</span> : null}
            </div>
            {children}
        </div>
    );
    const Kpi = ({ label, value, sub, color }) => (
        <div className="gd-season-odds-kpi" style={{ background: 'var(--black, #121217)', border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '9px 11px', minWidth: '104px', flex: 1 }}>
            <div className="gd-season-odds-kpi-label" style={{ ...microHdr }}>{label}</div>
            <div className="gd-season-odds-kpi-value" style={{ ...mono, fontSize: '1.3rem', fontWeight: 700, color: color || TEXT, marginTop: '2px' }}>{value}</div>
            {sub ? <div className="gd-season-odds-kpi-sub" style={{ ...microHdr, textTransform: 'none', letterSpacing: 0, marginTop: '1px' }}>{sub}</div> : null}
        </div>
    );

    if (noPlayoffs) return <Section title="Season Odds">No playoff bracket.</Section>;
    if (!pro) {
        return window.WrGatedMoreRow
            ? <window.WrGatedMoreRow title="Season odds" feature={(window.FEATURES && window.FEATURES.STARTSIT_DEPTH) || 'startsit_depth'} />
            : null;
    }
    if (so.status === 'loading' || so.status === 'idle') {
        return <Section title="Season Odds"><div style={{ color: SILVER, fontSize: '0.78rem', ...mono }}>{so.status === 'idle' ? 'Loading season data…' : 'Simulating the rest of the season…'}</div></Section>;
    }
    if (so.status === 'error' || so.status === 'unavailable') {
        return <Section title="Season Odds"><div style={{ color: SILVER, fontSize: '0.78rem' }}>Season data unavailable.</div></Section>;
    }

    const { ledger, sim, playedWeeks } = so;
    if (!playedWeeks) {
        return <Section title="Season Odds"><div style={{ color: SILVER, fontSize: '0.78rem', lineHeight: 1.5 }}>{so.reason || 'Two completed weeks are needed.'}</div></Section>;
    }

    const luckRows = ledger?.rows || [];
    const myLuck = luckRows.find(r => String(r.rosterId) === myId);
    const tagColor = t => t === 'EASY' ? GREEN : t === 'HARD' ? RED : SILVER;
    const oddsGrid = { display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) 0.7fr 0.8fr 0.7fr 0.7fr 0.9fr', gap: '8px', alignItems: 'center', padding: '6px 10px', minWidth: 0 };
    const luckGrid = { display: 'grid', gridTemplateColumns: 'minmax(0,1.6fr) 0.7fr 0.9fr 0.8fr 0.7fr', gap: '8px', alignItems: 'center', padding: '6px 10px', minWidth: 0 };
    const rowLine = { borderBottom: `1px solid ${LINE}`, color: SILVER, fontSize: '0.75rem', ...mono };
    const myRowStyle = { background: 'var(--acc-fill1, rgba(212,175,55,0.07))', boxShadow: `inset 3px 0 0 ${GOLD}`, color: TEXT };


    return (
        <div className="gd-odds-stack" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {sim ? (
                <Section title="Playoff Odds" meta={sim.simCount.toLocaleString() + ' simulations · Through Week ' + sim.snapshot.throughWeek}>
                    {mine ? (
                        <div className="gd-season-odds-kpis" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                            <Kpi label="Make playoffs" value={percent(mine.playoffPct)} color={GOLD} />
                            {sim.byeSlots ? <Kpi label="First-round bye" value={percent(mine.byePct)} /> : null}
                            {mine.titlePct!=null && <Kpi label="Win title" value={percent(mine.titlePct)} />}
                            <Kpi label="Proj record" value={mine.projWins + '-' + mine.projLosses} sub={mine.avgSeed ? 'avg seed ' + mine.avgSeed : null} />
                        </div>
                    ) : null}
                    {sim.snapshot?.bracket?.titleHold && <p role="status">Title odds unavailable. {sim.snapshot.bracket.titleHold}</p>}
                    <div className="gd-season-odds-table" style={{ overflowX: 'auto' }}>
                        <div className="gd-season-odds-table-inner" style={{ minWidth: '520px' }}>
                            <div className="gd-season-odds-table-row gd-season-odds-table-head" style={{ ...oddsGrid, ...microHdr, borderBottom: `1px solid ${LINE}` }}>
                                <span className="gd-season-odds-team">Team</span><span className="gd-season-odds-rec" style={{ textAlign: 'right' }}>Rec</span><span className="gd-season-odds-playoff" style={{ textAlign: 'right' }}>Playoff</span>
                                {sim.byeSlots ? <span className="gd-season-odds-bye" style={{ textAlign: 'right' }}>Bye</span> : <span className="gd-season-odds-bye" />}
                                <span className="gd-season-odds-title-col" style={{ textAlign: 'right' }}>Title</span><span className="gd-season-odds-proj" style={{ textAlign: 'right' }}>Proj W-L</span>
                            </div>
                            {[...sim.rows].sort((a,b)=>b.playoffPct-a.playoffPct ||
                                (b.titlePct || 0)-(a.titlePct || 0) || a.name.localeCompare(b.name)).map(r => (
                                <div key={r.rosterId} className="gd-season-odds-table-row" style={{ ...oddsGrid, ...rowLine, ...(String(r.rosterId) === myId ? myRowStyle : {}) }}>
                                    <span className="gd-season-odds-team" style={{ fontFamily: 'var(--font-body)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                                    <span className="gd-season-odds-rec" style={{ textAlign: 'right' }}>{r.record}</span>
                                    <span className="gd-season-odds-playoff" style={{ textAlign: 'right', color: String(r.rosterId) === myId ? GOLD : undefined }}>{percent(r.playoffPct)}</span>
                                    {sim.byeSlots ? <span className="gd-season-odds-bye" style={{ textAlign: 'right' }}>{percent(r.byePct)}</span> : <span className="gd-season-odds-bye" />}
                                    <span className="gd-season-odds-title-col" style={{ textAlign: 'right' }}>{percent(r.titlePct)}</span>
                                    <span className="gd-season-odds-proj" style={{ textAlign: 'right', opacity: 0.8 }}>{r.projWins}-{r.projLosses}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                    {window.WrScoreReconciliation && <window.WrScoreReconciliation forecast={sim}/>}
                    {sim.snapshot?.priorGames>0 && <details className="wr-score-reconciliation"><summary>Score model</summary>
                        <p>Last four scores weighted 1.5×. Four games at the league average temper each team’s scoring estimate.</p>
                    </details>}
                </Section>
            ) : (
                <Section title="Playoff Odds">
                    <div style={{ color: SILVER, fontSize: '0.78rem' }}>
                        {so.reason || 'Playoff odds unavailable.'}
                    </div>
                </Section>
            )}

            {sim && window.WrRemainingSchedule && <window.WrRemainingSchedule rows={sim.rows} />}
            {window.WrWireAccuracy && <window.WrWireAccuracy league={currentLeague} sim={sim}/>}
            {sim && sim.leverage ? (
                <Section title="This Week's Leverage" meta={'Week ' + sim.leverage.week + ' · Playoff odds'}>
                    {[['If you win', sim.leverage.ifWin, GREEN], ['Current', sim.leverage.current, GOLD], ['If you lose', sim.leverage.ifLose, RED]].map(([lb, v, c]) => (
                        <div className="gd-odds-leverage-row" key={lb} style={{ display: 'grid', gridTemplateColumns: '92px 1fr 48px', gap: '10px', alignItems: 'center', padding: '4px 0' }}>
                            <span className="gd-odds-label" style={{ ...microHdr }}>{lb}</span>
                            <div className="gd-odds-leverage-track" style={{ height: '6px', background: '#0C0E13', border: `1px solid ${LINE}`, borderRadius: '3px', overflow: 'hidden' }}>
                                <i style={{ display: 'block', height: '100%', width: (v ?? 0) + '%', background: c }} />
                            </div>
                            <b className="gd-odds-number" style={{ ...mono, fontSize: '0.75rem', textAlign: 'right', color: TEXT }}>{percent(v)}</b>
                        </div>
                    ))}
                </Section>
            ) : null}

            {sos && sos.coverage > 0 ? (
                <Section title="Playoff NFL defenses" meta={'your starters vs Wk ' + so.playoffWeeks[0] + '–' + so.playoffWeeks[so.playoffWeeks.length - 1] + ' defenses'}>
                    <div className="gd-odds-sos-grid" style={{ display: 'grid', gridTemplateColumns: '52px repeat(' + so.playoffWeeks.length + ', 1fr)', gap: '6px', maxWidth: '460px' }}>
                        <span />
                        {so.playoffWeeks.map(w => <span className="gd-odds-label" key={w} style={{ ...microHdr, textAlign: 'center' }}>WK {w}</span>)}
                        {['QB', 'RB', 'WR', 'TE'].map(p => (<React.Fragment key={p}>
                            <span className="gd-odds-label" style={{ ...microHdr, alignSelf: 'center' }}>{p}</span>
                            {so.playoffWeeks.map((w, i) => {
                                const cell = sos.weeks[i]?.byPos?.[p];
                                return (
                                    <span className={'gd-odds-sos-cell is-' + String(cell?.tag || 'unknown').toLowerCase()} key={w} title={cell ? cell.team + ' vs ' + cell.opp + ' — allows rank ' + cell.rank + ' fantasy pts to ' + p : 'No starter / opponent unresolved'}
                                        style={{ ...mono, fontSize: '0.66rem', fontWeight: 600, textAlign: 'center', padding: '6px 2px', borderRadius: 'var(--card-radius-xs, 5px)', border: '1px solid ' + (cell ? (cell.tag === 'EASY' ? 'rgba(46,204,113,0.45)' : cell.tag === 'HARD' ? 'rgba(231,76,60,0.45)' : LINE) : 'rgba(255,255,255,0.07)'), color: cell ? tagColor(cell.tag) : 'var(--text-muted, #8D887E)' }}>
                                        {cell ? cell.tag : '—'}
                                    </span>
                                );
                            })}
                        </React.Fragment>))}
                    </div>
                    {sos.coverage < 0.7 ? <div className="gd-odds-note" style={{ ...microHdr, textTransform: 'none', letterSpacing: 0, marginTop: '8px' }}>Some opponents unresolved — the grid fills in as the NFL schedule context loads.</div> : null}
                </Section>
            ) : null}

            <Section title="Luck Ledger" meta={'Head-to-head · Through Week ' + ledger.weeks.at(-1)}>
                <div id="wr-export-luck" className="gd-odds-luck-table" style={{ overflowX: 'auto', background: 'var(--black, #121217)' }}>
                    <div className="gd-odds-luck-inner" style={{ minWidth: '460px' }}>
                        <div className="gd-odds-luck-row gd-odds-luck-head" style={{ ...luckGrid, ...microHdr, borderBottom: `1px solid ${LINE}` }}>
                            <span>Team</span><span style={{ textAlign: 'right' }}>Rec</span><span style={{ textAlign: 'right' }}>All-Play</span>
                            <span style={{ textAlign: 'right' }}>Exp. W</span><span style={{ textAlign: 'right' }}>Luck</span>
                        </div>
                        {luckRows.map(r => (
                            <div className={'gd-odds-luck-row' + (String(r.rosterId) === myId ? ' is-mine' : '')} key={r.rosterId} style={{ ...luckGrid, ...rowLine, ...(String(r.rosterId) === myId ? myRowStyle : {}) }}>
                                <span style={{ fontFamily: 'var(--font-body)', fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
                                <span style={{ textAlign: 'right' }}>{r.wins}-{r.losses}{r.ties ? '-' + r.ties : ''}</span>
                                <span style={{ textAlign: 'right' }}>{r.allPlayW}-{r.allPlayL}{r.allPlayT ? '-' + r.allPlayT : ''}</span>
                                {/* toFixed(1) on both — tabular mono columns, and a bare 3
                                    beside a 3.4 breaks digit alignment. */}
                                <span style={{ textAlign: 'right' }}>{r.expWins.toFixed(1)}</span>
                                <span className={r.luck >= 0.5 ? 'is-positive' : r.luck <= -0.5 ? 'is-negative' : ''} style={{ textAlign: 'right', fontWeight: 700, color: r.luck >= 0.5 ? GREEN : r.luck <= -0.5 ? RED : SILVER }}>{r.luck > 0 ? '+' : ''}{r.luck.toFixed(1)}</span>
                            </div>
                        ))}
                    </div>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '10px', flexWrap: 'wrap' }}>
                    {window.wrExport ? (
                        <button className="gd-odds-export" onClick={() => window.wrExport.capture(document.getElementById('wr-export-luck'), 'luck-ledger')}
                            style={{ padding: '6px 12px', background: 'transparent', color: GOLD, border: '1px solid rgba(212,175,55,0.5)', borderRadius: 'var(--card-radius-xs, 5px)', font: '700 0.66rem ' + MONO, letterSpacing: '0.05em', textTransform: 'uppercase', cursor: 'pointer' }}>
                            Export for league chat
                        </button>
                    ) : null}
                    <span data-mobile-caption className="gd-odds-note" style={{ ...microHdr, textTransform: 'none', letterSpacing: 0 }}>All-play = your record if you played everyone every week. Luck = actual wins − expected.</span>
                </div>
                {myLuck && myLuck.weekly.length ? (
                    <div className="gd-odds-weekly" style={{ marginTop: '14px', overflowX: 'auto' }}>
                        <div className="gd-odds-label" style={{ ...microHdr, marginBottom: '6px' }}>Your weekly ledger</div>
                        <div className="gd-odds-weekly-inner" style={{ minWidth: '380px' }}>
                            <div className="gd-odds-weekly-row gd-odds-luck-head" style={{ display: 'grid', gridTemplateColumns: '44px 1fr 1fr 1fr 1fr', gap: '8px', padding: '4px 10px', ...microHdr, borderBottom: `1px solid ${LINE}` }}>
                                <span>Wk</span><span style={{ textAlign: 'right' }}>PF</span><span style={{ textAlign: 'right' }}>Median</span><span style={{ textAlign: 'right' }}>Result</span><span style={{ textAlign: 'right' }}>All-Play</span>
                            </div>
                            {myLuck.weekly.map(g => (
                                <div className="gd-odds-weekly-row" key={g.week} style={{ display: 'grid', gridTemplateColumns: '44px 1fr 1fr 1fr 1fr', gap: '8px', padding: '5px 10px', ...rowLine }}>
                                    <span>{g.week}</span>
                                    <span style={{ textAlign: 'right', color: TEXT }}>{g.pts.toFixed(2)}</span>
                                    <span style={{ textAlign: 'right', opacity: 0.7 }}>{g.median.toFixed(3).replace(/(\.\d{2})0$/, '$1')}</span>
                                    <span style={{ textAlign: 'right', fontWeight: 700, color: g.result === 'W' ? GREEN : g.result === 'L' ? RED : SILVER }}>{g.result || '—'}</span>
                                    <span style={{ textAlign: 'right', opacity: 0.8 }}>{g.allPlayW}-{g.allPlayL}{g.allPlayT ? '-' + g.allPlayT : ''}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : null}
            </Section>
        </div>
    );
}

window.WrSeasonOdds = WrSeasonOdds;
