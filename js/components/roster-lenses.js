// Decision previews on the existing roster. Turning a lens off never changes
// roster ownership, lineup selections, list filters, sorting or the saved GM plan.
(function (root) {
    'use strict';
    const WR = root.WR = root.WR || {};
    const text = value => String(value == null ? '' : value);
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const number = value => finite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 1 }) : '—';
    const signed = value => finite(value) ? (value > 0 ? '+' : '') + number(value) : '—';
    const compactNumber = value => finite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 1 }) : '—';
    const pidOf = asset => text(asset?.pid || asset?.id);
    const nameOf = asset => asset?.name || asset?.player?.full_name || 'Player';
    const metricOf = (candidate, horizon) => candidate?.[horizon === 'season' ? 'season' : horizon === 'dynasty' ? 'dynasty' : 'weekly'];
    const normalizeBasis = (basis, league) => basis === 'idp-average' && root.App?.RosterLensBasis?.hasIdp?.(league) ? 'idp-average' : basis === 'average' ? 'average' : 'projected';
    const normalizeWindow = value => ['3', '5'].includes(String(value)) ? String(value) : 'season';
    const averageWindowOf = (lens, asset) => normalizeWindow(asset?.averageWindow || lens.ui.averageWindow);
    const averageLabel = (lens, asset) => (averageWindowOf(lens, asset) === 'season' ? 'Season' : 'L' + averageWindowOf(lens, asset)) + ' avg';
    const sampleLabel = (lens, asset) => {
        if (!finite(asset?.averageGames)) return '';
        const window = averageWindowOf(lens, asset), count = compactNumber(asset.averageGames);
        return window !== 'season' && asset.averageGames < Number(window) ? count + ' of ' + window + ' games' : count + (asset.averageGames === 1 ? ' game' : ' games');
    };
    const averageTitle = (lens, asset) => [asset?.averageSeason || lens.input.league?.season,
        averageWindowOf(lens, asset) === 'season' ? 'Season points per game' : 'Last ' + averageWindowOf(lens, asset) + ' completed games',
        sampleLabel(lens, asset), 'League scoring'].filter(Boolean).join(' · ');
    const gainLabel = lens => lens.ui.horizon === 'season' ? 'ROS pts' : lens.result?.comparisonNote ? 'compared pts' : lens.ui.basis === 'average' ? averageLabel(lens) + ' pts'
        : lens.ui.basis === 'idp-average' ? (normalizeWindow(lens.ui.averageWindow) === 'season' ? 'Season' : 'L' + normalizeWindow(lens.ui.averageWindow)) + ' mixed pts' : 'lineup pts';
    const dynastyOf = input => ['dynasty', 'keeper', 'empire'].includes(input.skin?.type);
    const currentWeek = input => Math.max(1, Math.min(18, Number(root.App?.LeagueLiveScores?.currentWeek?.(input.league) || root.App?.WeeklyProj?.currentWeek?.() || root.S?.nflState?.week || 1)));
    const futureView = lens => lens.mode === 'trades' && lens.input.skin?.type !== 'redraft' && lens.ui.horizon === 'season';
    const deltaOf = (candidate, horizon) => {
        const metric = metricOf(candidate, horizon);
        return finite(metric?.delta) ? metric.delta : finite(metric?.gain) ? metric.gain : null;
    };
    function account(input) {
        return WR.WaiverPlans?.account?.() || ((root.App?.OD || root.OD)?.getCurrentUserId?.()
            ? 'account:' + (root.App?.OD || root.OD).getCurrentUserId() : input.userId ? 'viewer:' + text(input.userId) : '');
    }
    function identity(input) {
        const league = input.league || {};
        return JSON.stringify([account(input), league._platform || root.S?.platform || 'sleeper',
            text(league.league_id || league.id), text(league.season), text(input.roster?.roster_id)]);
    }
    function signature(input) {
        return JSON.stringify({
            week: currentWeek(input),
            revision: input.revision || 0,
            statsSeason: input.statsSeason,
            rosters: (input.league?.rosters || []).map(r => [text(r.roster_id), text(r.owner_id), r.players, r.starters, r.reserve, r.taxi, r.keepers, r.locked_players, r.settings]),
            roster: [input.roster?.players, input.roster?.starters, input.roster?.reserve, input.roster?.taxi, input.roster?.keepers, input.roster?.locked_players],
            taxiRules: input.roster?.taxi?.length ? [input.roster?.owner_id, input.roster?.co_owners, input.roster?.locked,
                input.roster?.settings, input.roster?.ir, input.roster?.protected_players, input.league?.locked_players, input.league?.protected_players] : null,
            scoring: input.league?.scoring_settings, settings: input.league?.settings, slots: input.league?.roster_positions,
            gm: { mode: input.gm?.mode, saved: input.gm?.hasStrategy, untouchable: [...(input.gm?.untouchable || [])].map(text).sort(),
                targets: [...(input.gm?.targetPositions || [])].map(text).sort(), sell: [...(input.gm?.sellPositions || [])].map(text).sort(), rules: input.gm?.sellRules },
        });
    }
    const initial = scope => ({ scope, mode: 'off', horizon: 'week', week: null, basis: 'projected', averageWindow: 'season', selected: null, exploreMode: null, review: false, bid: '', notice: '', error: false });
    function ranked(candidates, horizon, prioritize = false) {
        return (candidates || []).slice().sort((a, b) => {
            if (prioritize && (Number(a.priority) || 0) !== (Number(b.priority) || 0)) return (Number(b.priority) || 0) - (Number(a.priority) || 0);
            const av = deltaOf(a, horizon), bv = deltaOf(b, horizon);
            return (bv == null ? -Infinity : bv) - (av == null ? -Infinity : av);
        });
    }
    function lineupChoices(result) {
        const candidates = result?.candidates || [];
        const recommendations = result?.recommendations || root.App?.RosterLineupLens?.selectPlan?.(candidates) || candidates;
        const options = ranked(recommendations, 'week', true), byAnchor = new Map();
        options.forEach(recommended => {
            const occupied = new Set(options.filter(candidate => candidate.id !== recommended.id).map(candidate => pidOf(candidate.incoming?.[0])));
            const alternatives = ranked(candidates.filter(candidate => candidate.id !== recommended.id
                && candidate.slotIndex === recommended.slotIndex && !occupied.has(pidOf(candidate.incoming?.[0]))), 'week', true);
            const unique = new Set([pidOf(recommended.incoming?.[0])]);
            const choices = [recommended];
            alternatives.forEach(candidate => {
                const pid = pidOf(candidate.incoming?.[0]);
                if (choices.length < 3 && !unique.has(pid)) { choices.push(candidate); unique.add(pid); }
            });
            byAnchor.set(text(recommended.anchorPlayerId || pidOf(recommended.outgoing?.[0]) || pidOf(recommended.incoming?.[0])), choices);
        });
        return { options, byAnchor };
    }
    function budget(input) {
        return root.App?.FaabPolicy?.read(input.league,input.roster).remaining ?? null;
    }
    const usesBids = input => root.App?.FaabPolicy?.read(input.league,input.roster).isFAAB;
    function recentForm(input, pid) {
        const WP = root.App?.WeeklyProj, league = input.league || {};
        const expected = WP?.weeklyPointsScope?.(league.league_id || league.id, league.season, league.scoring_settings);
        return expected && root.S?.weeklyPlayerPointsScope === expected ? WP.formStats?.(pid, 5)?.rollingPPG : null;
    }
    function useLens(input) {
        const scope = identity(input), dataSignature = signature(input);
        const [state, setState] = React.useState(() => initial(scope));
        const [load, setLoad] = React.useState({ key: '', value: null });
        const [seasonLoad, setSeasonLoad] = React.useState({ key: '', value: null });
        const [tick, refresh] = React.useState(0);
        const [retry, setRetry] = React.useState(0);
        const sequence = React.useRef(0);
        const seasonSequence = React.useRef(0);
        const seasonCache = React.useRef(new Map());
        const references = React.useRef({ values: null, revision: 0 });
        const values = [input.players, input.statsData, input.priorData, input.league?.rosters];
        if (!references.current.values || values.some((value, index) => value !== references.current.values[index])) {
            references.current = { values, revision: references.current.revision + 1 };
        }
        // Scope is checked during render too, so old recommendations never flash
        // for a newly selected account or league before its reset effect runs.
        const scopedUi = state.scope === scope ? state : initial(scope);
        const basis = normalizeBasis(scopedUi.basis, input.league);
        const firstWeek = currentWeek(input);
        const allowDynasty = scopedUi.mode === 'waivers' && input.skin?.type === 'dynasty' && basis === 'projected';
        const allowSeasonView = scopedUi.mode !== 'lineup' && input.skin?.type !== 'chopped' && (basis === 'projected' || scopedUi.mode === 'trades' && dynastyOf(input));
        const ui = { ...scopedUi, basis, averageWindow: normalizeWindow(scopedUi.averageWindow), week: Math.max(firstWeek, Math.min(18, Number(scopedUi.week) || firstWeek)), horizon: allowSeasonView && (scopedUi.horizon !== 'dynasty' || allowDynasty) ? scopedUi.horizon : 'week' };
        const allowed = !!input.isPro && !!input.roster && !!account(input);
        const canTrade = input.skin?.features?.showTrades !== false && input.skin?.type !== 'chopped' && (root.App?.LeagueSkin?.transactionAccess?.(input.league)?.trades ?? (Number(input.league?.settings?.disable_trades || 0) !== 1));
        const mode = allowed && (ui.mode !== 'trades' || canTrade) ? ui.mode : 'off';
        const key = JSON.stringify([scope, dataSignature, references.current.revision, tick, retry, mode, ui.exploreMode, basis, basis !== 'projected' ? ui.averageWindow : null, mode === 'lineup' ? ui.week : null]);
        const live = React.useRef(null);
        live.current = { key, scope, input, ui, mode };
        const result = load.key === key ? load.value : null;
        const lineup = mode === 'lineup' ? lineupChoices(result) : null;
        const rankedOptions = lineup ? lineup.options : mode === 'trades' && ui.horizon === 'week' ? (result?.candidates || []) : ranked(result?.candidates, ui.horizon);
        const options = mode === 'waivers' ? (root.App?.RosterWaiverLens?.rank?.(result, ui.horizon)
            || rankedOptions.filter(candidate => deltaOf(candidate, ui.horizon) > 0)) : rankedOptions;
        const selectionPool = lineup ? [...lineup.byAnchor.values()].flat() : mode === 'waivers' ? result?.candidates || [] : options;
        const baseSelected = selectionPool.find(candidate => candidate.id === ui.selected) || null;
        const seasonKey = JSON.stringify([key, baseSelected?.id]);
        const lazySeason = seasonLoad.key === seasonKey ? seasonLoad.value?.season : null;
        const seasonNeeded = mode === 'trades' && basis === 'projected' && input.skin?.type === 'redraft' && ui.horizon === 'season' && !!baseSelected;
        const selected = baseSelected && seasonNeeded ? { ...baseSelected, season: lazySeason || { status: 'loading', reason: 'Comparing the remaining season…' } } : baseSelected;
        const update = patch => setState(previous => ({ ...(previous.scope === scope ? previous : initial(scope)), ...patch }));
        function isCurrent(candidate) {
            const current = live.current;
            const activeLeagueId = root.S?.currentLeagueId;
            return current?.key === key && current.scope === identity(current.input) && signature(current.input) === dataSignature && current.mode === mode && mode !== 'off'
                && (!activeLeagueId || text(activeLeagueId) === text(input.league?.league_id || input.league?.id))
                && !!result && load.key === key && selectionPool.some(item => item.id === candidate?.id);
        }
        React.useEffect(() => {
            const changed = () => refresh(value => value + 1);
            const events = ['wr:gm-mode-changed', 'wr:alex-settings-changed', 'wr:player-tags-changed', 'wr:projections-loaded', 'wr:weekly-points-loaded', 'wr:ros-market-loaded', 'wr:roster-data-updated', 'wr:auth-changed'];
            events.forEach(event => root.addEventListener(event, changed));
            return () => events.forEach(event => root.removeEventListener(event, changed));
        }, []);
        React.useEffect(() => {
            if (mode !== 'lineup') return;
            const changed = () => { if (!root.document?.hidden) refresh(value => value + 1); };
            const timer = root.setInterval?.(changed, 30000);
            root.document?.addEventListener?.('visibilitychange', changed);
            return () => { if (timer != null) root.clearInterval?.(timer); root.document?.removeEventListener?.('visibilitychange', changed); };
        }, [mode, scope]);
        React.useEffect(() => {
            if (state.scope !== scope) setState(initial(scope));
        }, [scope]);
        React.useEffect(() => {
            const request = ++sequence.current;
            let cancelled = false;
            if (mode === 'off') { setLoad({ key, value: null }); return () => { cancelled = true; }; }
            const service = root.App?.[({ waivers: 'RosterWaiverLens', trades: 'RosterTradeLens', lineup: 'RosterLineupLens' })[mode]];
            setLoad({ key, value: { status: 'loading', candidates: [] } });
            const opts = { league: input.league, roster: input.roster, rosters: input.league?.rosters, players: input.players,
                statsData: input.statsData, statsSeason: input.statsSeason, priorData: input.priorData, priorStatsData: input.priorData, userId: input.userId,
                projectionsData: text(root.S?.currentLeagueId) === text(input.league?.league_id || input.league?.id) ? root.S?.projectionsData : undefined,
                accountKey: account(input), skin: input.skin, gm: input.gm, exploreMode: ui.exploreMode,
                horizon: 'week', basis, averageWindow: ui.averageWindow, revision: dataSignature, ...(mode === 'lineup' ? { week: ui.week } : {}) };
            Promise.resolve().then(() => {
                if (!service?.load) throw new Error('The roster comparison has not loaded. Try again.');
                return service.load(opts);
            }).then(value => {
                if (cancelled || request !== sequence.current || live.current?.key !== key || identity(input) !== scope) return;
                const next = value && Array.isArray(value.candidates) ? value : { status: 'unavailable', reason: 'No verified comparison was returned.', candidates: [] };
                setLoad({ key, value: next });
            }).catch(error => {
                if (!cancelled && request === sequence.current && live.current?.key === key && identity(input) === scope)
                    setLoad({ key, value: { status: 'unavailable', reason: error?.message || 'The comparison could not be loaded.', candidates: [] } });
            });
            return () => { cancelled = true; };
        }, [key]);
        React.useEffect(() => {
            const request = ++seasonSequence.current;
            let cancelled = false;
            if (!seasonNeeded || !result || result.status === 'loading') return () => { cancelled = true; };
            const cached = seasonCache.current.get(seasonKey);
            if (cached) { setSeasonLoad({ key: seasonKey, value: cached }); return () => { cancelled = true; }; }
            setSeasonLoad({ key: seasonKey, value: { season: { status: 'loading', reason: 'Comparing the remaining season…' } } });
            const service = root.App?.RosterTradeLens;
            const opts = { league: input.league, roster: input.roster, rosters: input.league?.rosters, players: input.players,
                statsData: input.statsData, statsSeason: input.statsSeason, priorData: input.priorData, priorStatsData: input.priorData, userId: input.userId,
                accountKey: account(input), gm: input.gm, skin: input.skin, exploreMode: ui.exploreMode,
                basis, averageWindow: ui.averageWindow, revision: dataSignature,
                projectionsData: text(root.S?.currentLeagueId) === text(input.league?.league_id || input.league?.id) ? root.S?.projectionsData : undefined,
                result, candidateId: baseSelected.id };
            Promise.resolve().then(() => service?.loadSeason ? service.loadSeason(opts) : { season: { status: 'unavailable', reason: 'Remaining-season analysis has not loaded.' } }).then(value => {
                if (cancelled || request !== seasonSequence.current || live.current?.key !== key || identity(input) !== scope) return;
                seasonCache.current.set(seasonKey, value);
                if (seasonCache.current.size > 8) seasonCache.current.delete(seasonCache.current.keys().next().value);
                setSeasonLoad({ key: seasonKey, value });
            }).catch(() => {
                if (!cancelled && request === seasonSequence.current && live.current?.key === key)
                    setSeasonLoad({ key: seasonKey, value: { season: { status: 'unavailable', reason: 'The season comparison could not be loaded. Open Trade Builder for a full review.' } } });
            });
            return () => { cancelled = true; };
        }, [seasonNeeded, seasonKey, result]);
        const setMode = next => {
            if (!['off', 'waivers', 'trades', 'lineup'].includes(next) || next === 'trades' && !canTrade || !allowed) return;
            update({ mode: next, horizon: 'week', week: null, selected: null, review: false, bid: '', notice: '', error: false, exploreMode: null });
        };
        const choose = candidate => {
            if (!isCurrent(candidate)) return;
            const saved = mode === 'waivers' ? WR.WaiverPlans?.get?.(input.league, candidate.pid || pidOf(candidate.incoming?.[0])) : null;
            update({ selected: candidate.id, review: false, bid: saved?.bid == null ? '' : text(saved.bid), notice: '', error: false });
        };
        const clear = () => update({ selected: '', review: false, bid: '', notice: '', error: false });
        const openReview = candidate => {
            if (!isCurrent(candidate)) return;
            update({ selected: candidate.id, review: !ui.review || selected?.id !== candidate.id, notice: '', error: false });
        };
        const freshClaim = candidate => {
            if (root.App?.RosterWaiverLens?.currentClaim?.(input,candidate)) return true;
            update({notice:'Claim changed. Refresh the waiver comparison.',error:true});
            return false;
        };
        const savePlan = candidate => {
            if (!isCurrent(candidate) || mode !== 'waivers') return;
            const checked = root.App.FaabPolicy.plannedBid(input.league,input.roster,ui.bid);
            if (!checked.ok) { update({notice:checked.reason,error:true}); return; }
            if (!freshClaim(candidate)) return;
            const {bid}=checked;
            const incoming = candidate.incoming?.[0];
            const saved = WR.WaiverPlans?.save?.(input.league, { pid: candidate.pid || pidOf(incoming), dropPid: candidate.dropPid,
                bid, position: incoming?.position || incoming?.pos || candidate.player?.position || '', source: 'roster-waiver-lens',
                reason: candidate.reason || '' });
            update({ notice: saved ? 'Private claim plan saved. No claim has been submitted.' : 'The plan could not be saved. Try again in Waivers.', error: !saved });
        };
        const openModule = candidate => {
            if (!isCurrent(candidate)) return;
            if (mode === 'lineup') {
                const context = { ...candidate.handoff, leagueId: text(input.league?.league_id || input.league?.id),
                    season: text(input.league?.season), rosterId: text(input.roster?.roster_id), week: ui.week,
                    slotIndex: candidate.slotIndex, incomingPid: pidOf(candidate.incoming?.[0]), outgoingPid: pidOf(candidate.outgoing?.[0]),
                    accountKey: account(input), basis, averageWindow: ui.averageWindow,
                    comparison: Object.fromEntries(['before', 'after', 'delta'].map(key => [key, finite(candidate.weekly?.[key]) ? candidate.weekly[key] : null])),
                    source: 'roster-lineup-lens', ts: Date.now() };
                WR.lineupLensContext = context;
                input.setActiveTab?.('lineup');
                root.dispatchEvent(new root.CustomEvent('wr:open-lineup-lens', { detail: context }));
            } else if (mode === 'waivers') {
                if (!freshClaim(candidate)) return;
                const context = { ...candidate.handoff, pid: candidate.pid || pidOf(candidate.incoming?.[0]), dropPid: candidate.dropPid,
                    leagueId: text(input.league?.league_id || input.league?.id), source: 'roster-waiver-lens' };
                if (WR.openAcquisition) WR.openAcquisition(context);
                else { WR.acquisitionContext = context; input.setActiveTab?.('fa'); }
            } else {
                const context = root.App?.RosterTradeLens?.toBuilderContext?.(candidate, result) || candidate.builderContext;
                if (!context) { update({ notice: 'This package cannot be opened. Refresh the trade lens.', error: true }); return; }
                root._wrTradeBuilderTarget = { ...context, returnTab: 'myteam', ts: Date.now() };
                input.setActiveTab?.('trades');
                root.dispatchEvent(new root.CustomEvent('wr:open-trade-builder', { detail: root._wrTradeBuilderTarget }));
            }
        };
        const openIncoming = (candidate, asset) => {
            if (!pidOf(asset) || !isCurrent(candidate) || !candidate.incoming?.some(item => pidOf(item) === pidOf(asset))) return;
            if (mode === 'trades') { openModule(candidate); return; }
            const ids = [...new Set([text(candidate.dropPid || pidOf(candidate.outgoing?.[0])), pidOf(asset)].filter(Boolean))];
            if (!ids.length || typeof root.wrComparePlayers !== 'function') {
                update({ notice: 'Player comparison could not be opened. Try again.', error: true });
                return;
            }
            const opened = root.wrComparePlayers(ids, { replace: true, leagueId: text(input.league?.league_id || input.league?.id),
                season: text(input.league?.season), accountKey: account(input), source: mode === 'lineup' ? 'roster-lineup-lens' : 'roster-waiver-lens' });
            if (opened === false) update({ notice: 'This comparison changed. Choose a current move.', error: true });
        };
        const byAnchor = lineup?.byAnchor || new Map();
        if (!lineup) options.forEach(candidate => {
            const anchor = text(candidate.anchorPlayerId || candidate.dropPid || pidOf(candidate.outgoing?.[0]));
            if (!byAnchor.has(anchor)) byAnchor.set(anchor, []);
            byAnchor.get(anchor).push(candidate);
        });
        return { input, scope, key, ui, mode, enabled: allowed, canTrade, firstWeek, result, options, selected, byAnchor,
            loading: mode !== 'off' && (!result || result.status === 'loading'), seasonLoading: seasonNeeded && selected?.season?.status === 'loading',
            setMode, choose, clear, openReview, savePlan, openModule, openIncoming,
            setHorizon: horizon => update({ horizon: allowSeasonView && (horizon !== 'dynasty' || allowDynasty) ? horizon : 'week', selected: selected?.id || '', notice: '', error: false }),
            setBasis: next => update({ basis: normalizeBasis(next, input.league), horizon: 'week', selected: null, review: false, bid: '', notice: '', error: false }),
            setAverageWindow: next => update({ averageWindow: normalizeWindow(next), selected: null, review: false, bid: '', notice: '', error: false }),
            setWeek: next => { if (mode === 'lineup') update({ week: Math.max(firstWeek, Math.min(18, Number(next) || firstWeek)), selected: null, review: false, notice: '', error: false }); },
            explore: next => update({ exploreMode: next, selected: null, review: false, notice: '', error: false }),
            setBid: bid => update({ bid, notice: '', error: false }), retry: () => setRetry(value => value + 1),
        };
    }
    function Gain({ candidate, lens, inline = false }) {
        if (futureView(lens)) {
            const age = candidate.futureFit?.ageDifference;
            return <strong className={'wr-lens-gain wr-lens-age' + (inline ? ' is-inline' : '')}>{finite(age) ? compactNumber(Math.abs(age)) : '—'}<small>{finite(age) ? age > 0 ? 'years younger' : age < 0 ? 'years older' : 'same age' : 'age comparison'}</small></strong>;
        }
        const delta = deltaOf(candidate, lens.ui.horizon);
        const conditional = lens.mode === 'lineup' && candidate.conditional;
        const suffix = (inline ? ' is-inline' : '') + (conditional ? ' is-conditional' : '');
        const condition = conditional ? <small className="wr-lens-gain-condition">If they play</small> : null;
        if (lens.mode === 'lineup' && delta == null) return <strong className={'wr-lens-gain wr-lens-coverage' + suffix}>Cover<small>{candidate.slotName || 'slot'}</small>{condition}</strong>;
        if (lens.ui.horizon === 'dynasty') return <strong className={'wr-lens-gain' + suffix}>{finite(delta) ? (delta > 0 ? '+' : '') + compactNumber(delta) : '—'}<small>dynasty value</small></strong>;
        const label = lens.ui.horizon === 'season' && candidate.season?.conditionalParticipation ? 'ROS pts if they play'
            : lens.ui.horizon !== 'season' && candidate.conditionalParticipation ? 'pts if they play' : gainLabel(lens);
        return <strong className={'wr-lens-gain' + (delta != null && delta < 0 ? ' is-loss' : '') + suffix}>{signed(delta)}<small>{label}</small>{condition}</strong>;
    }
    function Impact({ lens }) {
        const candidate = lens.selected, metric = metricOf(candidate, lens.ui.horizon);
        if (candidate && futureView(lens)) return <div className="wr-lens-impact" aria-live="polite"><div><span>Average age · Preview</span><strong>{finite(candidate.futureFit?.outgoingAverageAge) && finite(candidate.futureFit?.incomingAge) ? compactNumber(candidate.futureFit.outgoingAverageAge) + ' → ' + compactNumber(candidate.futureFit.incomingAge) : 'Age unavailable'}</strong></div><Gain candidate={candidate} lens={lens} /></div>;
        const usable = finite(metric?.before) && finite(metric?.after) && deltaOf(candidate, lens.ui.horizon) != null;
        const week = lens.result?.timing?.fromWeek || lens.result?.week;
        const label = lens.ui.horizon === 'dynasty' ? 'Dynasty value' : lens.ui.horizon === 'season' ? 'Season lineup' : lens.ui.basis === 'average' ? averageLabel(lens) + ' lineup'
            : lens.ui.basis === 'idp-average' ? averageLabel(lens) + ' IDP + projections' : week ? 'Week ' + week + ' lineup' : 'Projected lineup';
        return <div className="wr-lens-impact" aria-live="polite">
            <div><span>{label}{metric?.partial ? ' · Scored slots' : ''} · Preview</span>
                {usable ? <strong>{lens.ui.horizon === 'dynasty' ? compactNumber(metric.before) : number(metric.before)} <span aria-hidden="true">→</span> {lens.ui.horizon === 'dynasty' ? compactNumber(metric.after) : number(metric.after)}</strong> : <strong className="wr-lens-unavailable">{lens.seasonLoading ? 'Comparing the season…' : candidate ? 'Comparison unavailable' : '—'}</strong>}
            </div>{candidate && <Gain candidate={candidate} lens={lens} />}
        </div>;
    }
    function Controls({ lens, inlinePids, compact = false }) {
        if (!lens?.enabled) return null;
        const active = lens.mode !== 'off', result = lens.result, selected = lens.selected;
        const anchor = text(selected?.anchorPlayerId || selected?.dropPid || pidOf(selected?.outgoing?.[0]));
        const inline = !!anchor && inlinePids?.has(anchor) && lens.options.some(candidate => candidate.id === selected?.id);
        const fallbackOptions = compact || !inlinePids ? lens.options : lens.options.filter(candidate =>
            !inlinePids.has(text(candidate.anchorPlayerId || candidate.dropPid || pidOf(candidate.outgoing?.[0]))));
        const strategy = result?.strategy;
        const dynasty = dynastyOf(lens.input);
        const lineup = lens.mode === 'lineup';
        const taxi = lineup && lens.ui.basis === 'projected' && lens.ui.week === lens.firstWeek
            && result?.taxi?.status === 'ready' && result.taxi.candidates.length > 0 && WR.TaxiStarters;
        const showHorizon = !lineup && lens.input.skin?.type !== 'chopped' && (lens.ui.basis === 'projected' || lens.mode === 'trades' && dynasty);
        return <section className={'wr-roster-lens' + (active ? ' is-on' : '')} data-lens={lens.mode} aria-label="Roster lenses">
            <div className="wr-lens-switch" role="group" aria-label="Roster lens">
                <button type="button" aria-pressed={!active} onClick={() => lens.setMode('off')}>Lens off</button>
                <button type="button" aria-pressed={lineup} onClick={() => lens.setMode('lineup')}>Lineup</button>
                <button type="button" aria-pressed={lens.mode === 'waivers'} onClick={() => lens.setMode('waivers')}>Waivers</button>
                <button type="button" aria-pressed={lens.mode === 'trades'} disabled={!lens.canTrade} onClick={() => lens.setMode('trades')}>Trades{!lens.canTrade ? ' off' : ''}</button>
            </div>
            {active && <React.Fragment>
                <div className="wr-lens-context">
                    {lens.mode === 'trades' && dynasty && <label className="wr-lens-strategy"><span>{strategy?.source === 'saved' || lens.input.gm?.hasStrategy ? 'Saved plan' : 'GM direction'}: <strong>{strategy?.savedLabel || lens.input.gm?.modeLabel || 'Compete'}</strong></span>
                        <select aria-label="Explore a trade strategy without saving it" value={lens.ui.exploreMode || ''} onChange={event => lens.explore(event.target.value || null)}><option value="">Follow my plan</option><option value="win_now">Explore win now</option><option value="rebuild">Explore rebuild</option><option value="compete">Explore compete</option></select>
                    </label>}
                    <div className={"wr-lens-tools" + (lens.ui.basis !== 'projected' ? ' has-average-window' : '')}><select className="wr-lens-basis" aria-label="Point comparison basis" value={lens.ui.basis} onChange={event => lens.setBasis(event.target.value)}><option value="projected">Projected</option><option value="average">Avg points</option>{root.App?.RosterLensBasis?.hasIdp?.(lens.input.league) && <option value="idp-average">IDP avg</option>}</select>
                        {lens.ui.basis !== 'projected' && <select className="wr-lens-average-window" aria-label="Average points window" value={normalizeWindow(lens.ui.averageWindow)} onChange={event => lens.setAverageWindow(event.target.value)}><option value="3">Last 3 games</option><option value="5">Last 5 games</option><option value="season">Season</option></select>}
                        {lineup && <select className="wr-lens-week" aria-label="Lineup week" value={lens.ui.week} onChange={event => lens.setWeek(event.target.value)}>{Array.from({ length: 19 - lens.firstWeek }, (_, index) => lens.firstWeek + index).map(week => <option key={week} value={week}>Wk {week}{week === lens.firstWeek ? ' · Now' : ''}</option>)}</select>}
                        {showHorizon && <div className="wr-lens-horizons" role="group" aria-label="Acquisition projection horizon"><button type="button" aria-pressed={lens.ui.horizon === 'week'} onClick={() => lens.setHorizon('week')}>{lens.mode === 'trades' ? 'Next full week' : 'This week'}</button><button type="button" aria-pressed={lens.ui.horizon === 'season'} onClick={() => lens.setHorizon('season')}>{lens.mode === 'trades' && dynasty ? 'Future fit' : 'Season'}</button>{lens.mode === 'waivers' && lens.input.skin?.type === 'dynasty' && <button type="button" aria-pressed={lens.ui.horizon === 'dynasty'} onClick={() => lens.setHorizon('dynasty')}>Dynasty</button>}</div>}
                    </div>
                </div>
                {taxi && <WR.TaxiStarters key={result.scope} taxi={result.taxi} league={lens.input.league} roster={lens.input.roster} week={lens.ui.week} />}
                {result?.comparisonNote && <p className="wr-lens-note" role="status">{result.comparisonNote}</p>}
                {lens.loading ? <p className="wr-lens-status" role="status">Finding {lineup ? 'lineup swaps' : lens.mode === 'waivers' ? 'waiver moves' : 'trade fits'}…</p> : result?.status === 'unavailable' || result?.status === 'disabled' || result?.suggestProjected ? <div className="wr-lens-status" role="status"><p>{result.reason || 'This comparison is not available for the current league.'}</p>{result.suggestProjected ? <button type="button" onClick={() => lens.setBasis('projected')}>Use projections</button> : <button type="button" onClick={lens.retry}>Try again</button>}</div> : <React.Fragment>
                    {result?.participationNotice && <p className="wr-lens-note" role="status">{result.participationNotice}</p>}
                    {selected && !lineup && (!inline || compact) && <Impact lens={lens} />}
                    {!selected && lens.ui.selected && <p className="wr-lens-note" role="status">Move no longer available. Choose another.</p>}
                    {!lens.options.length ? <React.Fragment>{!taxi && <p className="wr-lens-status" role="status">{result?.reason || (lineup ? 'No clear upgrades.' : 'No upgrades found.')}</p>}{selected && !lineup && (!inline || compact) && <Preview lens={lens} candidate={selected} />}</React.Fragment> : <React.Fragment>
                        {lineup && result?.reason && <p className="wr-lens-note" role="status">{result.reason}</p>}
                        {(!inline || compact) && selected && <Preview lens={lens} candidate={selected} />}
                        {fallbackOptions.some(candidate => candidate.id !== selected?.id) && <div className="wr-lens-alternatives" aria-label={lineup ? 'Other lineup swaps' : 'Other acquisition ideas'}>{fallbackOptions.filter(candidate => candidate.id !== selected?.id).slice(0, 4).map(candidate => {
                            const sourceName = candidate.outgoing?.map(nameOf).join(' + ') || (lineup ? 'Empty ' + candidate.slotName + ' slot' : 'Open roster spot');
                            return <button type="button" key={candidate.id} data-lens-peek={candidate.id} aria-label={'Preview move for ' + sourceName} onClick={() => lens.choose(candidate)}><span>{sourceName}</span><Gain candidate={candidate} lens={lens} /></button>;
                        })}</div>}
                    </React.Fragment>}
                </React.Fragment>}
            </React.Fragment>}
        </section>;
    }
    function LineupPreview({ lens, candidate, onOpenPlayer, inlineSource }) {
        const incoming = candidate.incoming?.[0], outgoing = candidate.outgoing?.[0];
        const reason = /^\+\d+(?:\.\d+)? (?:projected )?points /.test(candidate.reason || '') ? null : candidate.reason;
        const assetRow = (asset, action) => <div className={'wr-lens-lineup-player is-' + action.toLowerCase()}>
            <span>{action}</span>
            <div>{onOpenPlayer ? <button type="button" className="wr-lens-owned-target" aria-label={'Open player details for ' + nameOf(asset)} onClick={event => { event?.stopPropagation(); onOpenPlayer(pidOf(asset)); }}>{nameOf(asset)}</button> : <strong>{nameOf(asset)}</strong>}<small>{[asset.position, asset.team].filter(Boolean).join(' · ')}</small></div>
            <div className="wr-lens-lineup-points" title={asset.comparisonBasis === 'average' ? averageTitle(lens, asset) : undefined}><strong>{number(asset.projection)}</strong><small>{asset.comparisonBasis === 'average' ? averageLabel(lens, asset) : 'Projected'}</small>{asset.comparisonBasis === 'average' && sampleLabel(lens, asset) && <small>{sampleLabel(lens, asset)}</small>}</div>
        </div>;
        return <div className={'wr-lens-preview wr-lens-lineup-preview' + (inlineSource ? ' is-inline' : '')} data-lens-preview={candidate.id} data-lens-state="active" aria-label="Lineup swap preview">
            <div className="wr-lens-lineup-heading"><span>Week {lens.result?.week || lens.ui.week} · {candidate.slotName} · Preview</span><Gain candidate={candidate} lens={lens} /></div>
            {outgoing ? assetRow(outgoing, 'Bench') : <p className="wr-lens-lineup-empty">Fill empty {candidate.slotName} slot</p>}
            {incoming && assetRow(incoming, 'Start')}
            {reason && <p className="wr-lens-note">{reason}</p>}
            <div className="wr-lens-actions"><button type="button" className="wr-lens-primary" onClick={() => lens.openModule(candidate)}>Review in Game Day</button><button type="button" onClick={lens.clear}>Close</button></div>
        </div>;
    }
    function Preview({ lens, candidate, onOpenPlayer, inlineSource = false }) {
        const chosen = lens.selected?.id === candidate.id;
        if (!chosen) return null;
        if (lens.mode === 'lineup') return <LineupPreview lens={lens} candidate={candidate} onOpenPlayer={onOpenPlayer} inlineSource={inlineSource} />;
        const incoming = candidate.incoming || [], outgoing = candidate.outgoing || [];
        const trade = lens.mode === 'trades', metric = metricOf(candidate, lens.ui.horizon), partner = candidate.partner;
        const notes = candidate.notes || candidate.cautions;
        const otherDelta = deltaOf(candidate, lens.ui.horizon === 'season' ? 'week' : 'season');
        const left = budget(lens.input);
        return <div className={'wr-lens-preview' + (inlineSource ? ' is-inline' : '')} data-lens-preview={candidate.id} data-lens-state="active" aria-label="Acquisition preview">
            <div className="wr-lens-source" aria-label={trade ? 'Your players in this trade' : 'Your player in this waiver move'}>
                <span>{outgoing.length ? trade ? 'You send' : 'You drop' : 'Open roster spot'}</span>
                {outgoing.length > 0 && <strong>{outgoing.map((asset, index) => <React.Fragment key={pidOf(asset)}>{index > 0 ? ' + ' : ''}{onOpenPlayer ? <button type="button" className="wr-lens-owned-target" aria-label={'Open player details for ' + nameOf(asset)} onClick={event => { event?.stopPropagation(); onOpenPlayer(pidOf(asset)); }}>{nameOf(asset)}</button> : nameOf(asset)}{lens.ui.basis !== 'projected' && <small> · {asset.comparisonBasis === 'average' ? averageLabel(lens, asset) : 'Proj'} {number(asset.projection)}{asset.comparisonBasis === 'average' && sampleLabel(lens, asset) && ' · ' + sampleLabel(lens, asset)}</small>}</React.Fragment>)}</strong>}
            </div>
            <div className="wr-lens-target-label">{trade ? 'You get' : 'You add'}</div>
            <div className="wr-lens-incoming"><div>{incoming.map(asset => <button type="button" className="wr-lens-player-target" key={pidOf(asset)} aria-label={trade ? 'Open trade calculator for ' + nameOf(asset) : 'Compare ' + nameOf(asset) + (outgoing[0] ? ' with ' + nameOf(outgoing[0]) : '')} onClick={event => { event?.stopPropagation(); lens.openIncoming(candidate, asset); }}><strong>{nameOf(asset)}<span className="wr-lens-player-chevron" aria-hidden="true">›</span><small><span className="wr-lens-position" style={{ '--wr-position-color': root.App?.positionColor?.(asset.position || asset.pos) || root.App?.POS_COLORS?.[asset.position || asset.pos] }}>{asset.position || asset.pos}</span>{[asset.team, asset.age != null ? 'Age ' + asset.age : null].filter(Boolean).map(detail => ' · ' + detail)}</small><small className="wr-lens-player-stats"><span title={asset.comparisonBasis === 'average' ? averageTitle(lens, asset) : undefined}>{asset.comparisonBasis === 'average' ? averageLabel(lens, asset) : trade ? 'W' + lens.result?.week + ' proj' : 'Proj'} <b>{number(asset.projection)}</b>{asset.comparisonBasis === 'average' && finite(asset.averageGames) && <small>{sampleLabel(lens, asset)}</small>}</span><span>L5 PPG <b>{number(recentForm(lens.input, pidOf(asset)))}</b></span></small></strong></button>)}</div>{!inlineSource && <Gain candidate={candidate} lens={lens} />}</div>
            <div className="wr-lens-costs">
                {!trade && !lens.ui.review && usesBids(lens.input) && lens.ui.bid !== '' && <p className="wr-lens-price"><span>Max bid</span> ${lens.ui.bid}</p>}
                {trade && candidate.price && finite(candidate.price.delta) && <p className="wr-lens-price"><span>Value change</span> {candidate.price.delta > 0 ? '+' : ''}{compactNumber(candidate.price.delta)} {candidate.price.unit || 'value'}</p>}
            </div>
            {inlineSource && <Impact lens={lens} />}
            {!trade && lens.ui.horizon === 'dynasty' && candidate.weekly?.delta < 0 && <p className="wr-lens-other-horizon is-loss">This week: {signed(candidate.weekly.delta)} lineup pts</p>}
            {!trade && lens.input.skin?.type !== 'chopped' && otherDelta < 0 && <p className="wr-lens-other-horizon is-loss">{lens.ui.horizon === 'season' ? 'This week' : 'Rest of season'}: {signed(otherDelta)} lineup pts</p>}
            {!futureView(lens) && (!finite(metric?.before) || !finite(metric?.after)) && <p className="wr-lens-note">{metric?.reason || 'Projection unavailable.'}</p>}
            {trade && <div className="wr-lens-trade-facts" aria-label="Trade value and negotiation score">
                <p><strong>Trade with {partner?.name || 'Unknown manager'}</strong></p>
                <p>You send <strong>{finite(candidate.price?.give) ? candidate.price.give.toLocaleString() : 'Unavailable'} {candidate.price?.unit || 'value'}</strong> · You get <strong>{finite(candidate.price?.receive) ? candidate.price.receive.toLocaleString() : 'Unavailable'} {candidate.price?.unit || 'value'}</strong></p>
                {finite(candidate.price?.give) && finite(candidate.price?.receive) && <p>Total exchanged: <strong>{(candidate.price.give + candidate.price.receive).toLocaleString()} {candidate.price.unit || 'value'}</strong></p>}
                <p>Negotiation score <strong>{finite(candidate.acceptance?.likelihood) ? candidate.acceptance.likelihood + '/100' : 'Unavailable'}</strong>{finite(lens.result?.strategy?.acceptanceFloor) && <span> · Minimum {lens.result.strategy.acceptanceFloor}/100</span>}</p>
            </div>}
            <div className="wr-lens-actions"><button type="button" className="wr-lens-primary" onClick={() => lens.openReview(candidate)} aria-expanded={lens.ui.review}>{trade ? 'Review trade' : 'Review claim'}</button><button type="button" onClick={lens.clear}>Close</button></div>
            {lens.ui.review && <section className="wr-lens-review" aria-label={trade ? 'Review trade package' : 'Review waiver claim plan'}>
                {!trade && lens.input.skin?.type !== 'chopped' && otherDelta != null && otherDelta >= 0 && <p className="wr-lens-other-horizon">{lens.ui.horizon === 'season' ? 'This week' : 'Rest of season'}: {signed(otherDelta)} lineup pts</p>}
                {!trade && lens.ui.horizon === 'dynasty' && candidate.weekly?.delta != null && candidate.weekly.delta >= 0 && <p className="wr-lens-other-horizon">This week: {signed(candidate.weekly.delta)} lineup pts</p>}
                {!trade && WR.LineupChanges && (candidate.seasonChanges?.length > 0 || candidate.weeklyChanges?.entered?.length > 0 || candidate.weeklyChanges?.left?.length > 0) && <details className="mc-waiver-impact">
                    <summary>Lineup changes</summary>
                    <div><WR.LineupChanges weeks={candidate.seasonChanges} weekly={candidate.weeklyChanges} players={lens.input.players} seasonDelta={candidate.season?.delta} /></div>
                </details>}
                {!trade && notes?.length > 0 && <ul>{notes.map((caution, index) => <li key={index}>{typeof caution === 'string' ? caution : caution.text || caution.reason || ''}</li>)}</ul>}
                {!trade && usesBids(lens.input) && <label className="wr-lens-bid">Planned max bid <span>$<input type="number" min={candidate.price?.minimum ?? 0} max={left == null ? undefined : left} step="1" inputMode="numeric" aria-label="Planned maximum waiver bid" placeholder="Not set" value={lens.ui.bid} onChange={event => lens.setBid(event.target.value)} /></span><small>{left == null ? 'Remaining budget unavailable' : '$' + left + ' remaining'}</small></label>}
                <div className="wr-lens-actions">{!trade && <button type="button" className="wr-lens-primary" onClick={() => lens.savePlan(candidate)}>Save claim plan</button>}<button type="button" className={trade ? 'wr-lens-primary' : ''} onClick={() => lens.openModule(candidate)}>{trade ? 'Open in Trade Builder' : 'Open in Waivers'}</button></div>
                {lens.ui.notice && <p className={'wr-lens-feedback' + (lens.ui.error ? ' is-error' : '')} role={lens.ui.error ? 'alert' : 'status'}>{lens.ui.notice}</p>}
            </section>}
            {!lens.ui.review && lens.ui.notice && <p className={'wr-lens-feedback' + (lens.ui.error ? ' is-error' : '')} role={lens.ui.error ? 'alert' : 'status'}>{lens.ui.notice}</p>}
        </div>;
    }
    function Row({ lens, pid, onOpenPlayer, inlineSummary = false }) {
        if (!lens || lens.mode === 'off' || lens.loading) return null;
        const candidates = lens.byAnchor.get(text(pid)) || [];
        const selected = candidates.some(candidate => candidate.id === lens.selected?.id) ? lens.selected : null;
        if (!candidates.length) return null;
        if (inlineSummary && !selected) return null;
        const owned = lens.input.players?.[pid];
        const ownedName = owned?.full_name || [owned?.first_name, owned?.last_name].filter(Boolean).join(' ')
            || candidates.flatMap(candidate => candidate.outgoing || []).find(asset => pidOf(asset) === text(pid))?.name || 'your player';
        return <div id={'roster-lens-' + pid} className="wr-lens-row" data-lens={lens.mode} data-lens-state={selected ? 'active' : 'available'}>
            {!selected ? <button type="button" className="wr-lens-peek" data-lens-peek={candidates[0].id} aria-label={'Preview move for ' + ownedName} aria-expanded={false} onClick={() => lens.choose(candidates[0])}><span>Potential gain</span><Gain candidate={candidates[0]} lens={lens} /><span aria-hidden="true">›</span></button> : <React.Fragment>
                <Preview lens={lens} candidate={selected} onOpenPlayer={onOpenPlayer} inlineSource />
                {lens.mode === 'lineup' ? <LineupChoices lens={lens} candidates={candidates} ownedName={ownedName} /> : candidates.length > 2 ? <label className="wr-lens-more">Other ideas for {ownedName}<select aria-label={'Acquisition ideas for ' + ownedName} value={selected.id} onChange={event => { const candidate = candidates.find(item => item.id === event.target.value); if (candidate) lens.choose(candidate); }}><option value="" disabled>Choose a move</option>{candidates.map((candidate, index) => <option key={candidate.id} value={candidate.id}>{candidate.id === selected.id ? candidate.incoming.map(nameOf).join(' + ') : 'Move ' + (index + 1)} · {futureView(lens) ? candidate.futureFit?.label || 'Compare value' : signed(deltaOf(candidate, lens.ui.horizon)) + ' ' + gainLabel(lens)}</option>)}</select></label> : candidates.filter(candidate => candidate.id !== selected.id).map(candidate => <button type="button" className="wr-lens-try" key={candidate.id} data-lens-peek={candidate.id} onClick={() => lens.choose(candidate)}><span>Other move</span><Gain candidate={candidate} lens={lens} /><span aria-hidden="true">↓</span></button>)}
            </React.Fragment>}
        </div>;
    }
    function LineupChoices({ lens, candidates, ownedName }) {
        if (candidates.length < 2) return null;
        return <div className="wr-lens-lineup-choices" role="group" aria-label={'Lineup choices for ' + ownedName}>
            {candidates.map((candidate, index) => <button type="button" className="wr-lens-try" key={candidate.id}
                data-lens-peek={candidate.id} aria-pressed={candidate.id === lens.selected?.id} onClick={() => lens.choose(candidate)}>
                <span><small>{index === 0 ? 'Recommended' : 'Option ' + (index + 1)}</small><strong>{nameOf(candidate.incoming?.[0])}</strong></span>
                <Gain candidate={candidate} lens={lens} />
            </button>)}
        </div>;
    }
    function LineupSummary({ candidate, lens, id }) {
        const incoming = candidate.incoming?.[0], outgoing = candidate.outgoing?.[0];
        return <span id={id} className="wr-lens-bar-gain" data-lineup-summary="true"><span className="wr-lens-lineup-summary-copy"><strong>Start {nameOf(incoming)}</strong><small>{outgoing ? 'Bench ' + nameOf(outgoing) : 'Fill empty ' + candidate.slotName + ' slot'}</small></span><Gain candidate={candidate} lens={lens} inline /></span>;
    }
    WR.RosterLens = { useLens, Controls, Row, Preview, Gain, LineupSummary, identity, signature, ranked, metricOf, deltaOf, lineupChoices };
})(window);
