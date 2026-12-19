// ══════════════════════════════════════════════════════════════════
// js/widgets/lineup-check.js — Lineup Check widget (v3 dashboard)
//
// Surfaces the weekly start/sit signal on Home: points left on the bench
// vs the optimal lineup, the GM-mode objective, and the top swaps. Click
// → Lineup Command Center. League-scored via App.WeeklyProj / App.StartSit.
//
// sizes: sm (hero delta) · md/lg (delta + objective + top swaps)
// Depends on: theme.js, weekly-proj.js, startsit-engine.js
// Exposes:    window.LineupCheckWidget
// ══════════════════════════════════════════════════════════════════

(function () {
    'use strict';

    const slot = name => String(name).replace(/_/g, ' ');
    const points = n => Number.isFinite(n) ? n.toFixed(1) : '—';
    const gain = c => '+' + points(c.weekly.delta);
    const sample = f => (f.window === 'season' ? 'Season · ' : 'Last ') + f.games + ' games';
    const space = c => c.needsSpace ? 'Needs 1 active spot' : 'Active spot open';
    const activeLeague = league => !window.S?.currentLeagueId || String(window.S.currentLeagueId) === String(league?.league_id || league?.id);

    // The clock can cross kickoff between polls, including in a background tab.
    // Hide expired previews immediately. Only a new engine result can restore one.
    function useCurrentTaxi(taxi, league, roster, week) {
        const [invalidated, invalidate] = React.useState(null);
        const current = React.useCallback(() =>
            taxi?.status === 'ready' && invalidated !== taxi && taxi.expiresAt > Date.now() && activeLeague(league)
            && Number(taxi.week) === Number(week) && (!window.wrIsPro || window.wrIsPro())
            && !!window.App?.RosterLineupLens?.currentTaxi?.(taxi,league,roster,week),
        [taxi, invalidated, league, roster, week]);
        const live = current();
        React.useEffect(() => {
            if (!live) return;
            const recheck = () => { if (!document.hidden && !current()) invalidate(taxi); };
            const expiry = window.setTimeout(() => invalidate(taxi), Math.max(0, taxi.expiresAt - Date.now()) + 1);
            // Providers can update an object in place without a refresh event.
            // While visible, re-read only the inputs. Never fetch or simulate.
            const timer = window.setInterval(recheck, 5000);
            document.addEventListener('visibilitychange', recheck);
            return () => {
                window.clearTimeout(expiry);
                window.clearInterval(timer);
                document.removeEventListener('visibilitychange', recheck);
            };
        }, [taxi, live, current]);
        const candidates = live ? taxi.candidates.filter(c => String(c.leagueId) === String(league.league_id || league.id)
            && String(c.season) === String(league.season) && String(c.rosterId) === String(roster.roster_id)
            && Number(c.week) === Number(week) && roster.taxi?.some(pid => String(pid) === c.pid)) : [];
        // A native details toggle (including keyboard activation) can bypass
        // React rendering. Check synchronously before a disclosure or handoff.
        function guard(event) {
            if (current()) return;
            event.preventDefault();
            event.stopPropagation();
            invalidate(taxi);
        }
        return { candidates, guard };
    }

    // This is a read-only review, separate from both the working plan and bench swaps.
    // The submitted starter can differ from the best available active alternative.
    function TaxiStarters({ taxi, league, roster, week }) {
        const { candidates, guard } = useCurrentTaxi(taxi, league, roster, week);
        const [choice, select] = React.useState(null);
        const c = candidates.find(item => item.id === choice) || candidates[0];
        if (!c) return null;
        const player = asset => typeof window.WR?.openPlayerCard === 'function'
            ? <button type="button" className="wr-taxi-profile" aria-label={'Open player details for ' + asset.name}
                onClick={event => { event.stopPropagation(); window.WR.openPlayerCard(asset.pid, { scoringSettings: league.scoring_settings, context: 'lineup' }); }}>
                <span>{asset.name}</span><span aria-hidden="true">›</span>
            </button> : <strong>{asset.name}</strong>;
        const vacant = c.changes.find(row => !row.from && row.to);
        const { form, weekly, displaced } = c;
        return <section className="wr-taxi" onClickCapture={guard} data-taxi-pid={c.pid} aria-label="Taxi starter preview">
            <div className="wr-taxi-main">
                <div className="wr-taxi-lead" aria-live="polite" aria-atomic="true">
                    <div className="wr-taxi-role">Taxi → Start at {slot(c.slotName)}</div>
                    <div className="wr-taxi-name">{player(c)}</div>
                    <div className="wr-taxi-club">{c.position} · {c.team}</div>
                </div>
                <div className="wr-taxi-edge">
                    <strong>{gain(c)} <span>pts</span></strong>
                    <span>vs best active</span>
                </div>
                <div className="wr-taxi-form">
                    <span><b>{points(c.projection)}</b> Wk {week} proj.</span>
                    <span><b>{points(form.average)}</b> PPG · {sample(form)}</span>
                </div>
                <div className="wr-taxi-route">
                    {c.benched.map(asset => <div key={asset.pid}><span>Bench</span> {player(asset)}</div>)}
                    {vacant && <div>Fills open {slot(vacant.slotName)} slot</div>}
                </div>
            </div>
            <div className="wr-taxi-rules">
                <span className={c.needsSpace ? 'is-caution' : ''}>{space(c)}</span>
                <span className={c.returnEligibility === 'ineligible' ? 'is-caution' : ''}>{c.returnEligibility === 'ineligible' ? 'Cannot return to taxi' : 'Check taxi return rules'}</span>
            </div>
            <details key={c.id} className="wr-taxi-steps" onToggle={guard}>
                <summary>{c.changes.length > 1 ? c.changes.length + ' lineup changes' : 'Lineup comparison'}</summary>
                {!weekly.partial && <div className="wr-taxi-totals"><span>Best active <b>{points(weekly.before)}</b></span><span>With promotion <b>{points(weekly.after)}</b></span></div>}
                {displaced && <div className="wr-taxi-baseline"><span>Active alternative</span>{player(displaced)}<b>{points(displaced.projection)} proj.</b></div>}
                <table aria-label="Submitted lineup changes">
                    <thead><tr><th scope="col">Slot</th><th scope="col">Submitted</th><th scope="col">Proposed</th></tr></thead>
                    <tbody>{c.changes.map(change => <tr key={change.slotIndex}>
                        <th scope="row">{slot(change.slotName)}</th>
                        <td>{change.from?.name || 'Open'}</td>
                        <td>{change.to?.name || 'Open'}</td>
                    </tr>)}</tbody>
                </table>
            </details>
            {candidates.length > 1 && <div className="wr-taxi-alternatives" role="group" aria-label="Alternative taxi starters">
                {candidates.filter(item => item.id !== c.id).map(item => <button type="button" key={item.id} onClick={() => select(item.id)}>
                    <span>Or {item.name}</span><b>{gain(item)} pts</b>
                </button>)}
            </div>}
        </section>;
    }

    // Saved views can contain multiple copies of Lineup Check. Share only
    // simultaneous reads for the same roster, week and supporting evidence.
    const pending = new WeakMap();
    function useHomeTaxi(league, roster, players, statsData, priorData, week) {
        const app = window.App, state = window.S || {}, service = app?.RosterLineupLens;
        const [loaded, setLoaded] = React.useState(null);
        const [revision, update] = React.useState(0);
        const userId = state.user?.user_id;
        const enabled = !!(userId && league && activeLeague(league) && roster?.taxi?.length && players && week && service?.load
            && (!window.wrIsPro || window.wrIsPro()));
        const rosterKey = enabled && JSON.stringify([service.scope({ league, roster, userId, week }), userId, roster.owner_id,
            roster.players, roster.starters, roster.reserve, roster.ir, roster.taxi, roster.locked, roster.settings, roster.locked_players,
            roster.protected_players, league.scoring_settings, league.roster_positions, league.settings, league.locked_players, league.protected_players]);
        const request = React.useMemo(() => enabled && { league, roster, players, statsData, priorData, statsSeason: state.statsSeason,
            userId, week, skin: app.LeagueSkin?.build?.({ league }), rosters: league.rosters, projectionsData: state.projectionsData },
        [enabled, rosterKey, revision, league, league?.rosters, roster, players, statsData, priorData, state.statsSeason, state.projectionsData]);
        React.useEffect(() => {
            if (!enabled) return;
            const changed = () => { if (!document.hidden) update(n => n + 1); };
            const events = ['wr:gm-mode-changed', 'wr:player-tags-changed', 'wr:projections-loaded', 'wr:weekly-points-loaded', 'wr:roster-data-updated', 'wr:auth-changed'];
            events.forEach(event => window.addEventListener(event, changed));
            document.addEventListener('visibilitychange', changed);
            const timer = window.setInterval(changed, 30000);
            return () => {
                events.forEach(event => window.removeEventListener(event, changed));
                document.removeEventListener('visibilitychange', changed);
                window.clearInterval(timer);
            };
        }, [enabled, league]);
        React.useEffect(() => {
            if (!request) return;
            let live = true;
            let read = pending.get(league);
            if (!read || read.rosterKey !== rosterKey || read.revision !== revision ||
                ['players', 'roster', 'rosters', 'statsData', 'priorData', 'statsSeason', 'projectionsData'].some(k => request[k] !== read.request[k])) {
                read = { rosterKey, revision, request, promise: Promise.resolve().then(() => service.load(request)).catch(() => null) };
                pending.set(league, read);
                read.promise.finally(() => { if (pending.get(league) === read) pending.delete(league); });
            }
            read.promise.then(result => { if (live) setLoaded({ request, taxi: result?.taxi }); });
            return () => { live = false; };
        }, [request]);
        return useCurrentTaxi(request && loaded?.request === request ? loaded.taxi : null, league, roster, week);
    }

    function LineupCheckWidget({ size, myRoster, currentLeague, playersData, statsData, prevStatsData, setActiveTab, navigateWidget }) {
        const cardStyle = window.WrTheme?.cardStyle?.() || { background: 'var(--black)', border: 'var(--card-border)', borderRadius: 'var(--card-radius)' };
        const go = () => { if (navigateWidget) navigateWidget('lineup'); else if (setActiveTab) setActiveTab('lineup'); };

        const result = React.useMemo(() => {
            const WP = window.App && window.App.WeeklyProj;
            if (!WP || !myRoster || !currentLeague) return null;
            try { return WP.optimalForRoster(myRoster, currentLeague, { playersData, statsData, priorData: prevStatsData }); }
            catch (e) { if (window.wrLog) window.wrLog('lineupCheck.widget', e); return null; }
        }, [myRoster, currentLeague, playersData, statsData, prevStatsData]);

        const GOLD = 'var(--gold, #d4af37)', SILVER = 'var(--silver, #bdb8ad)', GREEN = 'var(--good, #2ecc71)', WHITE = 'var(--white, #f5f2ea)';
        const monoFont = 'var(--font-mono, monospace)';
        const base = { ...cardStyle, height: '100%', padding: 'var(--card-pad, 14px 16px)', display: 'flex', flexDirection: 'column', cursor: 'pointer', boxSizing: 'border-box' };

        const week = window.App?.LeagueLiveScores?.currentWeek?.(currentLeague) || result?.week;
        const { candidates: [taxi], guard } = useHomeTaxi(currentLeague, myRoster, playersData, statsData, prevStatsData, week);
        if (window.App?.Chopped?.spectator?.(currentLeague, myRoster)) return null;
        if (taxi) {
            const compact = size === 'sm';
            const bench = !taxi.weekly.partial && result?.week === taxi.week && result.objective === 'median'
                && result.delta?.optimalTotal === taxi.weekly.before && result.delta.delta > 0 ? result.delta.delta : null;
            return <button type="button" className="wr-taxi-widget" style={base} onClickCapture={guard} onClick={go}>
                <span className="wr-taxi-role">Taxi → {slot(taxi.slotName)}</span>
                <strong className="wr-taxi-widget-name">{taxi.name}</strong>
                <span className="wr-taxi-widget-edge"><b>{gain(taxi)} pts</b><span>vs best active</span></span>
                {!compact && <span>{points(taxi.form.average)} PPG · {sample(taxi.form)}</span>}
                {size === 'lg' && <span>{space(taxi)}</span>}
                {!compact && bench && <span className="wr-taxi-widget-bench">Active bench +{points(bench)} pts</span>}
            </button>;
        }
        if (!result || result.delta?.complete === false) {
            return (
                <div style={base} onClick={go}>
                    <div style={{ fontSize: '0.7rem', letterSpacing: '0.07em', color: SILVER, fontWeight: 700 }}>LINEUP CHECK</div>
                    <div style={{ marginTop: 'auto', color: SILVER, opacity: 0.7, fontSize: '0.8rem' }}>Incomplete lineup</div>
                </div>
            );
        }

        // MFL rosters never expose platform starters (starters: []), so the
        // delta would compare optimal vs nothing and claim the entire optimal
        // total is "pts on your bench". Show a neutral build prompt instead
        // (mirrors the MFL seeding caveat in js/tabs/lineup.js).
        const platformStarters = ((myRoster && myRoster.starters) || []).filter(pid => pid && String(pid) !== '0');
        if (!platformStarters.length) {
            return (
                <div style={base} onClick={go}>
                    <div style={{ fontSize: '0.7rem', letterSpacing: '0.07em', color: SILVER, fontWeight: 700 }}>LINEUP CHECK</div>
                    <div style={{ marginTop: 'auto', color: SILVER, opacity: 0.7, fontSize: '0.8rem' }}>No lineup set on platform — open Lineup to build one.</div>
                </div>
            );
        }

        const d = result.delta;
        const optimal = d.isOptimal;
        const headline = optimal ? 'SET' : d.delta.toFixed(1);
        const sub = optimal ? 'Lineup is optimal' : 'pts on your bench';
        const accent = optimal ? GREEN : GOLD;
        const OBJ = { floor: 'Floor · safe', median: 'Median', ceiling: 'Ceiling · upside' };
        const nameOf = (pid) => { const p = (playersData && playersData[pid]) || {}; return p.full_name || `${p.first_name || ''} ${p.last_name || ''}`.trim() || String(pid); };

        if (size === 'sm') {
            return (
                <div style={base} onClick={go}>
                    <div style={{ fontSize: '0.64rem', letterSpacing: '0.06em', color: SILVER, fontWeight: 700 }}>LINEUP CHECK</div>
                    <div style={{ marginTop: 'auto' }}>
                        <div style={{ fontFamily: monoFont, fontSize: '1.9rem', fontWeight: 700, color: accent, lineHeight: 1 }}>{headline}</div>
                        <div style={{ fontSize: '0.7rem', color: SILVER, marginTop: '2px' }}>{sub}</div>
                    </div>
                </div>
            );
        }

        const swaps = (d.startInstead || []).slice(0, 3);
        return (
            <div style={base} onClick={go}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <div style={{ fontSize: '0.72rem', letterSpacing: '0.07em', color: accent, fontWeight: 700 }}>LINEUP CHECK</div>
                    <div style={{ fontSize: '0.62rem', color: SILVER, opacity: 0.8 }}>WK {result.week} · {OBJ[result.objective] || result.objective}</div>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', marginTop: '8px' }}>
                    <span style={{ fontFamily: monoFont, fontSize: '2rem', fontWeight: 700, color: accent, lineHeight: 1 }}>{headline}</span>
                    <span style={{ fontSize: '0.78rem', color: SILVER }}>{sub}</span>
                </div>
                {!optimal && swaps.length ? (
                    <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {swaps.map((s, i) => (
                            <div key={i} style={{ fontSize: '0.78rem', display: 'flex', gap: '6px', alignItems: 'center' }}>
                                <span style={{ color: GREEN, fontWeight: 700, fontSize: '0.64rem' }}>START</span>
                                <span style={{ color: WHITE, fontWeight: 600 }}>{nameOf(s.pid)}</span>
                                <span style={{ color: SILVER, fontSize: '0.7rem' }}>{(s.pos || '') + ' → ' + String(s.slot).replace('_', ' ')}</span>
                            </div>
                        ))}
                    </div>
                ) : (
                    <div style={{ marginTop: '10px', color: SILVER, opacity: 0.75, fontSize: '0.78rem' }}>Your lineup is already optimal this week.</div>
                )}
                <div style={{ marginTop: 'auto', paddingTop: '8px', fontSize: '0.68rem', color: GOLD, opacity: 0.85 }}>Open Lineup →</div>
            </div>
        );
    }

    window.WR = window.WR || {};
    // In Overview this replaces the generic Lineup shortcut. Use the same
    // evidence, formatting and expiry as the Game Day and My Roster plans.
    function TaxiOpportunity({ candidate:c, guard, onReview }) {
        return <button type="button" className="wr-taxi-opportunity" data-taxi-pid={c.pid} onClickCapture={guard} onClick={onReview}>
            <span className="wr-taxi-role">Taxi → {slot(c.slotName)}</span>
            <strong>{c.name}</strong>
            <span className="wr-taxi-edge"><strong>{gain(c)} pts</strong><span>vs best active</span></span>
            <span className="wr-taxi-sample">{points(c.form.average)} PPG · {sample(c.form)}</span>
            <span className="wr-taxi-capacity" data-needed={c.needsSpace || undefined}>{space(c)}</span>
            <span className="wr-taxi-open">Game Day <span aria-hidden="true">›</span></span>
        </button>;
    }
    function useOverviewTaxi({league,skin,roster,players,statsData,priorData,submitted,scoreBoard,schedule,week,enabled,revision}) {
        const state=window.S || {}, userId=state.user?.user_id;
        const starters=submitted?.starters;
        const lineup=JSON.stringify(starters);
        const review=React.useMemo(()=>{
            if (!enabled || !userId || !roster?.taxi?.length || !starters || schedule.status!=='ready') return null;
            // Reuse the verified current matchup, even while viewing old scores.
            // No fetch and no second optimizer for the dashboard.
            try {
                return window.App?.RosterLineupLens?.evaluateTaxi?.({
                    league,skin,roster,rosters:league.rosters,userId,players,statsData,priorData,
                    statsSeason:state.statsSeason,projectionsData:state.projectionsData,
                    basis:'projected',week,currentWeek:week,platformStarters:starters,submittedBoard:scoreBoard,
                    games:schedule.games,gamesUpdatedAt:schedule.now,scheduleWeek:week,scheduleSeason:league.season
                });
            } catch (error) { window.wrLog?.('overview.taxi',error);return null; }
        },[enabled,revision,league,skin,roster,userId,players,statsData,priorData,state.statsSeason,state.projectionsData,
            lineup,week,schedule,scoreBoard?.updatedAt]);
        const {candidates,guard}=useCurrentTaxi(review,league,roster,week);
        return candidates.length ? {candidate:candidates[0],guard,review} : null;
    }
    window.WR.useOverviewTaxi = useOverviewTaxi;
    window.WR.TaxiOpportunity = TaxiOpportunity;
    window.WR.TaxiStarters = TaxiStarters;
    window.LineupCheckWidget = LineupCheckWidget;
})();
