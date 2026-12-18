// The dashboard displays the roster lenses' proposals. Team assessments supply
// scouting context only, never a package, a player to sell or an acceptance rate.
(function () {
    'use strict';
    const finite = Number.isFinite;
    const signed = n => (n > 0 ? '+' : '') + n.toLocaleString(undefined,{maximumFractionDigits:2});
    const label = pos => window.App?.posLabel?.(pos) || pos;
    const same = (a,b) => String(a) === String(b);
    const leagueId = league => league?.league_id || league?.id;
    const active = league => !window.S?.currentLeagueId || same(window.S.currentLeagueId, leagueId(league));
    const pendingReads = new WeakMap();
    function account(userId) {
        const id = (window.App?.OD || window.OD)?.getCurrentUserId?.();
        return window.WR?.WaiverPlans?.account?.() || (id ? 'account:' + id : userId ? 'viewer:' + userId : '');
    }

    // Scope asynchronous results to the team and the evidence that produced
    // them. A league change must hide the prior package before effects run.
    function useTradePreview({league, roster, players, userId, skin, gm, enabled}) {
        const app = window.App, service = app?.RosterTradeLens, state = window.S || {};
        const [loaded, setLoaded] = React.useState(null);
        const [revision, refresh] = React.useState(0);
        const accountKey = account(userId);
        const rosters = league?.rosters;
        const signature = enabled && JSON.stringify([accountKey, leagueId(league), league.season, userId, roster?.roster_id,
            app.WeeklyProj?.currentWeek?.(), app.LI?.builtAt, app.LI_LOADED, skin?.type, skin?.phase,
            league.settings, league.scoring_settings, league.roster_positions, league.locked_players,
            service?.contextFor?.({league, roster, rosters, userId, accountKey})?.revision,
            roster?.players?.map(id => window._playerTags?.[id]), gm?.mode, gm?.hasStrategy, gm?.acceptanceFloor,
            gm?.maxOverpayPct, [...(gm?.untouchable || [])], [...(gm?.targetPositions || [])], [...(gm?.sellPositions || [])], gm?.sellRules]);
        const request = React.useMemo(() => !enabled || !players || !active(league) ? null : {
            league, roster, rosters, players, gm, userId, accountKey, skin, basis:'projected', horizon:'week',
            statsData:state.statsData, statsSeason:state.statsSeason, priorData:state.priorData,
            priorStatsData:state.priorData, projectionsData:state.projectionsData,
        }, [enabled, signature, revision, league, roster, rosters, players, gm, userId, state.statsData,
            state.statsSeason, state.priorData, state.projectionsData]);
        React.useEffect(() => {
            if (!enabled) return;
            const change = event => {
                if (event.detail?.leagueId && !same(event.detail.leagueId,leagueId(league))) return;
                if (event.type === 'wr:projections-loaded' && event.detail?.week &&
                    (event.detail.week !== app.WeeklyProj?.currentWeek?.()+1 || pendingReads.has(league))) return;
                refresh(v => v+1);
            };
            const events = ['wr:player-tags-changed','wr:roster-data-updated','wr:auth-changed','wr:projections-loaded','wr:ros-market-loaded'];
            events.forEach(key => window.addEventListener(key,change));
            return () => events.forEach(key => window.removeEventListener(key,change));
        }, [enabled,league]);
        React.useEffect(() => {
            if (!request) return;
            let current = true;
            const save = result => { if (current) setLoaded({request, result}); };
            // Several saved views can render this card concurrently. Only
            // share the pending read for the identical input snapshot.
            let pending = pendingReads.get(league);
            if (!pending || pending.signature !== signature || pending.revision !== revision ||
                ['players','roster','rosters','statsData','priorData','projectionsData'].some(k=>pending.request[k]!==request[k])) {
                const promise = Promise.resolve().then(() => service.load(request))
                    .catch(() => ({status:'unavailable',reason:'Trade data unavailable.'}));
                pending = {request,signature,revision,promise};
                pendingReads.set(league,pending);
                promise.finally(()=>{ if (pendingReads.get(league)===pending) pendingReads.delete(league); });
            }
            pending.promise.then(save);
            return () => { current = false; };
        }, [request,service]);
        const result = request && request === loaded?.request ? loaded.result : null;
        function packageFor(c) {
            if (result?.status !== 'ready' || !active(league) || account(userId) !== request.accountKey
                || !app.RecommendationEligibility?.check?.(league,roster,'trade')?.ok || c.conditionalParticipation
                || !c.incoming?.length || !c.outgoing?.length || !c.partner || !finite(c.weekly?.delta)) return null;
            const context = service.toBuilderContext(c,result);
            return context && service.validateBuilderContext(context,request)?.ok ? context : null;
        }
        const offers = result?.status === 'ready' ? result.candidates.filter(packageFor) : [];
        return {result, offers, packageFor, reload:() => refresh(v => v+1)};
    }

    function MarketRadarWidget({size, myRoster, sleeperUserId, currentLeague, playersData, setActiveTab, navigateWidget}) {
        const app = window.App || {}, wr = window.WR || {}, league = currentLeague, rosters = league?.rosters || [];
        const style = window.WrTheme?.cardStyle?.() || {};
        const rosterState = app.getRosterDataState?.({roster:myRoster,currentLeague,rosters}) || {isUsable:true};
        const skin = app.LeagueSkin?.build?.({league,rosters,myRoster,nflState:window.S?.nflState});
        const isChopped = app.Chopped?.isChopped?.(league) || skin?.type === 'chopped';
        const gm = wr.GmMode?.useGmEffects?.(league);
        const usable = rosterState.isUsable && active(league) && window.wrIsPro?.() !== false;
        const waiverLens = app.RosterWaiverLens;
        const waivers = waiverLens?.usePreview?.({league,roster:myRoster,players:playersData,gm,userId:sleeperUserId,enabled:usable});
        const waiverTargets = usable ? waiverLens?.targets?.(waivers) || [] : [];
        const eligibility = usable && !isChopped && skin?.features?.showTrades !== false &&
            skin?.showTrades !== false && app.RecommendationEligibility?.check?.(league,myRoster,'trade');
        const trade = useTradePreview({league,roster:myRoster,players:playersData,userId:sleeperUserId,skin,gm,enabled:!!eligibility?.ok});
        const {result,offers} = trade;
        const canTrade = !!eligibility?.ok && result?.status !== 'disabled';
        const {budget,remaining} = app.FaabPolicy?.read(league,myRoster) || {};
        const wide = size === 'xl' || size === 'xxl';
        const go = tab => (navigateWidget || setActiveTab)?.(tab);
        const openTrades = () => go('trades');
        const openFreeAgency = () => go('fa');
        const openTeam = rosterId => setActiveTab?.('league-team',{rosterId});
        const openCard = (pid) => {
            if (!active(league)) return;
            if (window.WR && typeof window.WR.openPlayerCard === 'function') window.WR.openPlayerCard(pid, {context:waiverTargets.find(item => same(item.pid,pid))?.handoff});
            else if (typeof window.openPlayerModal === 'function') window.openPlayerModal(pid);
        };
        const review = c => {
            const context = trade.packageFor(c);
            if (!context) { trade.reload(); return; }
            window._wrTradeBuilderTarget = {...context,returnTab:window.S?.activeTab || 'lenses',ts:Date.now()};
            openTrades();
            window.dispatchEvent(new CustomEvent('wr:open-trade-builder',{detail:window._wrTradeBuilderTarget}));
        };
        const plan = p => {
            if (!active(league)) return;
            if (wr.openAcquisition) wr.openAcquisition(p.handoff);
            else { wr.acquisitionContext = p.handoff; openFreeAgency(); }
        };
        if (!rosterState.isUsable) return app.renderRosterDataBlocker?.(rosterState,{
            title:isChopped ? 'Waiver Pool Radar' : 'Market Radar', compact:size === 'sm' || size === 'md', fill:true,
            actionLabel:isChopped ? 'Open Free Agency' : 'Open Trades', onAction:isChopped ? openFreeAgency : openTrades,
        }) || null;
        if (!usable) return null;

        const waiverStatus = !waivers ? 'Checking waivers…' : waivers.status === 'unavailable' || waivers.status === 'disabled'
            ? waivers.reason : 'No verified weekly upgrade';
        const tradeStatus = !result ? 'Checking trades…' : result.status === 'unavailable'
            ? result.reason : result.participationNotice || (result.candidates?.some(c=>c.conditionalParticipation)
                ? 'Player availability unconfirmed' : 'No qualifying package');
        const strategy = gm?.hasStrategy && result?.strategy;
        function compact(title) {
            const count = canTrade ? offers.length : waiverTargets.length;
            const pending = canTrade ? !result : !waivers;
            const unavailable = canTrade ? result?.status === 'unavailable' : ['unavailable','disabled'].includes(waivers?.status);
            return <button type="button" className="hq-widget hq-market is-compact" style={style} onClick={canTrade ? openTrades : openFreeAgency}>
                <span>{title}</span>
                <strong>{pending ? '…' : unavailable ? '—' : count} {canTrade ? count === 1 ? 'trade idea' : 'trade ideas' : count === 1 ? 'upgrade' : 'upgrades'}</strong>
                <span>{canTrade ? offers[0]?.partner.name || 'Trade Center' : waiverTargets[0]?.name || 'Waivers'}</span>
            </button>;
        }
        function budgetLine() {
            if (!finite(remaining) || !(budget>0)) return null;
            const balances = size === 'xxl' ? rosters.filter(r=>!app.Chopped?.isEliminated?.(r)).map(r=>app.FaabPolicy.read(league,r).remaining) : [];
            const comparable = balances.length > 1 && balances.every(finite) && balances.includes(remaining);
            return <div className="hq-market-budget">
                <div><b>FAAB</b><span>${remaining.toLocaleString()} / ${budget.toLocaleString()}</span></div>
                <meter min={0} max={budget} value={remaining} aria-label="FAAB remaining" aria-valuetext={'$'+remaining+' of $'+budget}/>
                {comparable && <div><span>League avg. ${Math.round(balances.reduce((s,n)=>s+n,0)/balances.length).toLocaleString()}</span>
                    <span>Rank #{1+balances.filter(n=>n>remaining).length} of {balances.length}</span></div>}
            </div>;
        }
        function waiver(p) {
            const c = p.candidate;
            return <div key={p.pid} className="hq-market-waiver">
                <div role="button" tabIndex={0} onClick={() => openCard(p.pid)}
                    onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCard(p.pid); } }}
                    className="hq-market-player">
                    <b>{label(p.pos)}</b>
                    <span><strong>{p.name}</strong>{gm?.targetPositions?.has(p.pos) && <em>Target</em>}
                        <small>{p.dropPid ? 'Drop '+c.outgoing[0].name : 'Open spot'}</small></span>
                    <span className="hq-widget-gain">{signed(c.weekly.delta)} <small>W{waivers.week}{c.weekly.partial ? ' · partial' : ''}</small></span>
                </div>
                <button type="button" aria-label={'Plan waiver for '+p.name} onClick={()=>plan(p)}>Plan</button>
            </div>;
        }
        function packageRow(c) {
            const delta = c.weekly.delta, score = c.acceptance?.likelihood, theirs = c.partnerWeekly?.delta;
            const scout = c.partner.scouting;
            const assets = (items,direction) => <div className="hq-market-assets">
                <span>{direction}</span>
                <div>{items.map(a=><button key={a.pid} type="button" onClick={()=>openCard(a.pid)}>{a.name} <small>{label(a.pos)}</small></button>)}</div>
            </div>;
            return <article className="hq-market-offer" key={c.id}>
                <div className="hq-market-teams">
                    <button type="button" onClick={()=>openTeam(c.partner.rosterId)}>{c.partner.name}</button>
                    <button type="button" aria-label={'Review trade with '+c.partner.name} onClick={()=>review(c)}>Review trade</button>
                </div>
                <div className="hq-market-sides">{assets(c.incoming,'Get')}{assets(c.outgoing,'Send')}</div>
                <details>
                    <summary>
                        <b className={delta>0 ? 'hq-widget-gain' : delta<0 ? 'hq-widget-cost' : ''}>W{result.week} · You {signed(delta)}</b>
                        {finite(theirs) && <span>Them {signed(theirs)}</span>}
                        {finite(c.price?.delta) && <span>{signed(c.price.delta)} {c.price.unit}</span>}
                        {finite(score) && <span>Negotiation {score}/100</span>}
                    </summary>
                    {finite(c.price?.give) && finite(c.price?.receive) && <div>Get {c.price.receive.toLocaleString()} · Send {c.price.give.toLocaleString()} {c.price.unit}</div>}
                    {c.futureFit?.ageDifference > 0 && <div>{c.futureFit.ageDifference} years younger</div>}
                    {scout?.key && scout.key !== 'NONE' && <div>{scout.label} · {scout.source === 'saved' ? 'Saved' : scout.tradeCount+' completed trades'}</div>}
                    {(c.cautions || []).map(note=><div className="hq-widget-cost" key={note}>{note}</div>)}
                </details>
            </article>;
        }
        function more(items,render,unit,limit) {
            if (!items.length) return null;
            const rest = items.slice(limit);
            return <>{items.slice(0,limit).map(render)}
                {rest.length>0 && <details><summary>{rest.length} more {unit}{rest.length===1?'':'s'}</summary>{rest.map(render)}</details>}
            </>;
        }
        function renderRadar(title,waiverLimit) {
            if (size === 'sm') return compact(title);
            const rosterScouting = wide && canTrade && skin?.type !== 'redraft';
            return <section className={'hq-widget hq-market size-'+size} style={style}>
                <header>
                    <strong>{title}</strong>
                    {canTrade && <button type="button" title="Open Trade Center" onClick={openTrades}>Trades</button>}
                    <button type="button" title="Open Free Agency" onClick={openFreeAgency}>Waivers</button>
                </header>
                <div className="hq-widget-scroll">
                    <div className={'hq-market-lists'+(canTrade ? ' is-split' : '')}>
                        {canTrade && <div>
                            {(strategy || !offers.length) && <div className="hq-market-strategy">
                                {!offers.length && <span>{tradeStatus}</span>}
                                {strategy && <span>{strategy.label}{gm.targetPositions?.size>0 && ' · Target '+[...gm.targetPositions].map(label).join(' · ')}</span>}
                            </div>}
                            {more(offers,packageRow,'package',size==='xxl' ? 2 : 1)}
                        </div>}
                        <div>{more(waiverTargets,waiver,'upgrade',waiverLimit)
                            || <div className="hq-widget-status">{waiverStatus}</div>}
                            {budgetLine()}
                        </div>
                    </div>
                    {rosterScouting && <Scouting league={league} roster={myRoster} players={playersData} openTeam={openTeam} size={size}/>}
                </div>
            </section>;
        }
        function renderChoppedRadar() {
            return renderRadar('Waiver Pool Radar', {md:3,lg:6,xl:8,xxl:10}[size]);
        }
        if (isChopped) return renderChoppedRadar();
        return renderRadar('Market Radar', {md:1,lg:2,xl:4,xxl:6}[size]);
    }

    function Scouting({league,roster,players,openTeam,size}) {
        const app = window.App, lens = app.RosterTradeLens, rosters = league.rosters;
        if (!same(window.S?.currentLeagueId,leagueId(league)) || !same(app.LI?.sourceLeagueId,leagueId(league))
            || !app.LI_LOADED || !Array.isArray(window.S?.rosters)
            || lens.contextFor({league,roster,rosters}).revision !== lens.contextFor({league,roster,rosters:window.S.rosters}).revision) return null;
        const all = window.assessAllTeamsFromGlobal?.() || [];
        const mine = all.find(t=>same(t.rosterId,roster.roster_id));
        if (!mine) return null;
        const teams = all.filter(t=>t!==mine);
        const matrix = (mine.needs || []).map(n=>n.pos || n).map(pos=>({
            pos, owners:teams.filter(t=>t.strengths?.some(s=>(s.pos || s)===pos)),
        }));
        const values = size === 'xxl' && app.PlayerValue?.valueMap?.();
        const cores = values ? teams.filter(t=>t.window==='CONTENDING').map(t=>{
            let total=0, weighted=0;
            rosters.find(r=>same(r.roster_id,t.rosterId))?.players?.forEach(pid=>{
                const price=values[pid], age=players?.[pid]?.age;
                if (price>0 && finite(age)) { total+=price; weighted+=price*age; }
            });
            return {team:t,age:total ? weighted/total : null};
        }).filter(r=>r.age).sort((a,b)=>b.age-a.age).slice(0,3) : [];
        const rebuilders = size==='xxl' ? teams.filter(t=>t.window==='REBUILDING' && finite(t.picksAssessment?.totalPicks))
            .sort((a,b)=>b.picksAssessment.totalPicks-a.picksAssessment.totalPicks).slice(0,3) : [];
        if (!matrix.length && !cores.length && !rebuilders.length) return null;
        const teamButton = t => <button key={t.rosterId} type="button" onClick={()=>openTeam(t.rosterId)}>{t.teamName || t.ownerName || 'Team '+t.rosterId}</button>;
        return <details className="hq-market-scout" open={size==='xxl'}>
            <summary>Team scouting</summary>
            <div className="hq-market-matrix">
                {matrix.length>0 && <div><b>Surplus by need</b>
                    {matrix.map(({pos,owners})=><div key={pos}><b>{label(pos)}</b><span>{owners.length ? owners.map(teamButton) : 'None'}</span></div>)}
                </div>}
                {cores.length>0 && <div><b>Contenders · value-weighted age</b>
                    {cores.map(({team,age})=><div key={team.rosterId}>{teamButton(team)}<span>{age.toFixed(1)}</span></div>)}
                </div>}
                {rebuilders.length>0 && <div><b>Rebuilders · draft picks</b>
                    {rebuilders.map(t=><div key={t.rosterId}>{teamButton(t)}<span>{t.picksAssessment.totalPicks}</span></div>)}
                </div>}
            </div>
        </details>;
    }
    window.MarketRadarWidget = MarketRadarWidget;
})();
