// ══════════════════════════════════════════════════════════════════
// js/tabs/commissioner-office.js — window.CommissionerOffice
// The multi-league commissioner's desk (vision doc §7): every league the
// user commissions, one surface. Composes the commish-* engines into four
// walls: the Coefficient (rank the human), the People desk (Dave Alarm /
// open seats / Bench / Day One), the Ops desk (Drift Sentinel / master
// calendar / conflicts), and the Matchday Programme rack.
//
// Orchestration lives HERE — panels are dumb (props in, callbacks out).
// Load pipeline per commissioned league: users+rosters (hydrate) → txns
// (WrTxns) → luck ledger (App.Luck) → drift check → drafts. Engines then
// compute person-level views off the member graph. All Sleeper reads; the
// office never executes anything on a platform.
// Deferred module group "commish" — loaded when the hub card is opened.
// ══════════════════════════════════════════════════════════════════
function useCommishLocalSave() {
    const [failure, setFailure] = React.useState(null);
    const [reset, setReset] = React.useState(0);
    const failed = React.useRef({});
    const showFailure = () => setFailure(Object.values(failed.current).slice(-1)[0] || null);
    const resolve = keys => { for (const key of keys) delete failed.current[key]; showFailure(); };
    const run = (key, area, save, recovery = {}) => {
        try {
            const value = save();
            if (value !== false && value != null && failed.current[key]) { delete failed.current[key]; showFailure(); }
            return { ok: true, value };
        } catch (error) {
            const missingSession = typeof window.App?.AccountStorage?.owner === 'function' && !window.App.AccountStorage.owner();
            const message = missingSession ? 'Sign in to Dynasty HQ to save private plans. A connected Sleeper username does not provide a private save account.'
                : (recovery.prefix || '') + (error?.message || 'Your change was not saved. Retry after freeing browser storage.');
            failed.current[key] = { key, area, retry: recovery.retry, retryLabel: recovery.retryLabel, discard: recovery.discard, message };
            showFailure();
            return { ok: false, error: failed.current[key].message };
        }
    };
    React.useEffect(() => {
        if (!failure) return undefined;
        const warn = event => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [failure]);
    React.useEffect(() => window.App?.NavigationGuard?.register(() => Object.keys(failed.current).length === 0), []);
    const canLeave = () => Object.keys(failed.current).length === 0;
    const discard = () => { for (const failure of Object.values(failed.current)) failure.discard?.(); failed.current = {}; setFailure(null); setReset(value => value + 1); };
    return { run, failure, canLeave, discard, reset, resolve };
}

function useCommishSchedulePlans(localSave) {
    const [schedules, setSchedules] = React.useState({});
    const plans = React.useRef({});
    const owner = React.useRef(window.App?.AccountStorage?.owner?.());
    const scope = React.useRef({ leagueId: null, version: 0 });
    const requests = React.useRef({});
    const currentAccount = () => !!owner.current && window.App?.AccountSession?.isCurrent?.() !== false && window.App?.AccountStorage?.owner?.() === owner.current;
    const key = lid => window.App.WR_KEYS.COMMISH_SCHEDULE(lid);
    const recoveryKey = lid => 'wr_commish_schedule_pending_v1:' + encodeURIComponent(owner.current) + ':' + encodeURIComponent(lid);
    const record = plan => ({ config: plan.config, schedule: plan.schedule, mode: plan.mode, seasonYear: plan.seasonYear,
        priorStandings: plan.priorStandings, priorStandingsFallback: plan.priorStandingsFallback || [], nflMeta: plan.nflMeta });
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const update = (lid, patch) => {
        if (!currentAccount() || !plans.current[lid]) return false;
        plans.current = { ...plans.current, [lid]: { ...plans.current[lid], ...patch } };
        setSchedules(plans.current);
        return true;
    };
    const clearRecovery = lid => { try { window.sessionStorage?.removeItem(recoveryKey(lid)); } catch (e) { /* The confirmed plan remains in account storage. */ } };
    const preserve = lid => {
        if (!currentAccount()) return false;
        const plan = plans.current[lid];
        const raw = JSON.stringify({ owner: owner.current, leagueId: lid, base: plan.savedRecord, draft: record(plan) });
        try {
            window.sessionStorage.setItem(recoveryKey(lid), raw);
            return window.sessionStorage.getItem(recoveryKey(lid)) === raw;
        } catch (e) { return false; }
    };
    const discard = lid => {
        if (!currentAccount()) return;
        const saved = window.App.AccountStorage.get(key(lid), null);
        const prior = plans.current[lid];
        update(lid, { ...prior.defaults, ...(saved || {}), savedRecord: saved, revision: prior.revision + 1,
            saveState: saved ? 'saved' : 'idle', saveError: null, recoverySaved: false,
            actualsStatus: 'idle', flexStatus: 'idle', priorStandingsStatus: 'idle' });
        clearRecovery(lid);
    };
    const fail = (lid, message, recoverySaved) => {
        update(lid, { saveState: 'unsaved', saveError: message, recoverySaved });
        return localSave.run('schedule:' + lid, 'schedule', () => { throw new Error(message); }, {
            retryLabel: 'Retry save', retry: () => save(lid), discard: () => discard(lid),
        });
    };
    const save = lid => {
        if (!currentAccount() || scope.current.leagueId !== lid || !plans.current[lid]) return false;
        const plan = plans.current[lid];
        const draft = record(plan);
        try {
            const saved = window.App.AccountStorage.get(key(lid), null);
            if (!same(saved, plan.savedRecord) && !same(saved, draft)) throw new Error('The saved schedule changed in another tab. Copy your draft before discarding it and reopening the saved plan.');
            if (window.App.AccountStorage.set(key(lid), draft) !== true || !same(window.App.AccountStorage.get(key(lid), null), draft)) {
                throw new Error('Your schedule was not saved. Free browser storage or sign in again, then retry.');
            }
            if (!currentAccount()) return false;
            update(lid, { savedRecord: draft, saveState: 'saved', saveError: null, recoverySaved: false });
            clearRecovery(lid);
            localSave.resolve(['schedule:' + lid]);
            return true;
        } catch (error) {
            if (!currentAccount()) return false;
            const recoverySaved = preserve(lid);
            fail(lid, error?.message || 'Your schedule was not saved. Retry saving this draft.', recoverySaved);
            return false;
        }
    };
    const load = (lid, defaults) => {
        if (!currentAccount() || plans.current[lid]) return false;
        const saved = window.App.AccountStorage.get(key(lid), null);
        let pending = null;
        try { pending = JSON.parse(window.sessionStorage?.getItem(recoveryKey(lid)) || 'null'); } catch (e) { /* Preserve unreadable recovery bytes. */ }
        const recovered = pending?.owner === owner.current && pending?.leagueId === lid && pending?.draft && typeof pending.draft === 'object';
        const confirmed = recovered && same(saved, pending.draft);
        plans.current = { ...plans.current, [lid]: { ...defaults, ...(saved || {}), ...(recovered && !confirmed ? pending.draft : {}),
            defaults, savedRecord: recovered && !confirmed ? pending.base : saved, revision: 0,
            saveState: saved ? 'saved' : 'idle', saveError: null, recoverySaved: false } };
        setSchedules(plans.current);
        if (confirmed) clearRecovery(lid);
        if (recovered && !confirmed) fail(lid, 'An unsaved schedule was recovered in this tab. Review the plan, then retry saving.', true);
        return true;
    };
    const persist = (lid, patch) => {
        if (!currentAccount() || scope.current.leagueId !== lid || !plans.current[lid]) return false;
        update(lid, { ...patch, revision: plans.current[lid].revision + 1,
            actualsStatus: patch.actualsStatus || 'idle', flexStatus: patch.flexStatus || 'idle',
            priorStandingsStatus: patch.priorStandingsStatus || (plans.current[lid].priorStandingsStatus === 'loading' ? 'idle' : plans.current[lid].priorStandingsStatus) });
        return save(lid);
    };
    const setScope = lid => {
        if (scope.current.leagueId !== lid) scope.current = { leagueId: lid, version: scope.current.version + 1 };
    };
    const begin = lid => {
        if (!currentAccount() || scope.current.leagueId !== lid || !plans.current[lid]) return null;
        update(lid, { actualsStatus: 'idle', flexStatus: 'idle', priorStandingsStatus: 'idle' });
        requests.current[lid] = (requests.current[lid] || 0) + 1;
        return { leagueId: lid, scopeVersion: scope.current.version, revision: plans.current[lid].revision, request: requests.current[lid] };
    };
    const isCurrent = token => !!token && currentAccount() && scope.current.leagueId === token.leagueId && scope.current.version === token.scopeVersion
        && plans.current[token.leagueId]?.revision === token.revision && requests.current[token.leagueId] === token.request;
    return { schedules, load, persist, save, update, setScope, begin, isCurrent, currentAccount };
}

async function loadCommishActivity(lid, options) {
    try {
        const activity = await window.WrTxns?.fetchLeagueActivity?.(lid, options);
        if (!activity || !['fresh', 'stale', 'unavailable'].includes(activity.status) || !Array.isArray(activity.txns) || !Array.isArray(activity.failedWaivers)) throw new Error('Activity data is unavailable.');
        return activity;
    } catch (error) {
        return { status: 'unavailable', txns: [], failedWaivers: [], fetchedAt: null, error: error?.message || 'Activity data is unavailable.', failedWeeks: [] };
    }
}

function CommissionerOffice({ leagues, myUserId, onBack: leaveOffice, onEnterLeague, officeView }) {
    // ── The token ladder ─────────────────────────────────────────────
    // The office used to read as translucent for a reason that had nothing to
    // do with opacity: --panel, --ov-4, --text, --acc-fill2 and --k-* are all
    // UNDEFINED in this app, so every surface silently fell back to #15151b —
    // four RGB points off the page, which is no figure/ground at all. Worse,
    // --text-muted resolves identical to --silver (so there was no third text
    // tier) and --charcoal is a translucent gold. These CO_* customs are
    // defined on the shell below and are the only colors the office uses.
    const GOLD = 'var(--gold, #D4AF37)', SILVER = 'var(--silver, #BDB8AD)', TEXT = 'var(--white, #F5F2EA)';
    const MUTED = 'var(--co-muted, #A3ABB8)', ACCENT = 'var(--co-accent, #5DADE2)';
    const PANEL = 'var(--co-surface, #121217)', LINE = 'var(--co-line, #27262E)';
    const MONO = 'var(--font-mono, "JetBrains Mono", monospace)';
    const CO_TOKENS = {
        '--co-page': '#0D1118', '--co-surface': '#151B24', '--co-surface-2': '#1D2531',
        '--co-surface-3': '#202C3A', '--co-well': '#111720',
        '--co-line': '#2B3544', '--co-line-soft': '#242E3C', '--co-muted': '#A3ABB8',
        '--co-accent': '#9EC9FA', '--co-accent-fill': '#203348', '--co-accent-line': '#425D7B',
        '--co-fill-bad': '#352225', '--co-fill-warn': '#332B20', '--co-fill-good': '#1C3029',
        '--white': '#F3F5F8', '--silver': '#B8C1CD', '--good': '#82C5A4', '--bad': '#F09594', '--warn': '#D7BA7C',
        '--font-body': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        '--font-title': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        '--font-mono': '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        '--card-radius': '18px', '--card-radius-sm': '12px', '--card-radius-xs': '8px',
    };

    const C = window.App && window.App.Commish;
    const localSave = useCommishLocalSave();
    const onBack = () => { if (!ignoreBusy.current && localSave.canLeave()) leaveOffice(); };
    const [state, setState] = React.useState({ status: 'idle' });
    const [ignoreSync, setIgnoreSync] = React.useState(() => C?.IgnoreSync?.snapshot?.() || { phase: 'unavailable', records: {}, error: 'Account task syncing is still loading.' });
    const [ignoreIntent, setIgnoreIntent] = React.useState(null);
    const ignoreRun = React.useRef(0);
    const ignoreBusy = React.useRef(false);
    React.useEffect(() => window.App?.NavigationGuard?.register(() => !ignoreBusy.current), []);
    React.useEffect(() => {
        const warn = event => { if (ignoreBusy.current) { event.preventDefault(); event.returnValue = ''; } };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, []);
    React.useEffect(() => {
        const sync = C?.IgnoreSync;
        if (!sync) return undefined;
        const update = () => {
            const snapshot = sync.snapshot();
            setIgnoreSync(snapshot);
            setPrefTick(value => value + 1);
            if (snapshot.pending?.uncertain && !snapshot.pending.inFlight) {
                const pending = snapshot.pending;
                setIgnoreIntent(previous => previous?.status === 'saving' ? previous : ({
                    item: { ...(pending.snapshot || {}), id: pending.taskId, headline: pending.snapshot?.headline || 'Previous task choice' },
                    state: pending.state, status: 'failed', message: snapshot.error || 'A previous task choice could not be confirmed. Retry it before making another change.',
                }));
            }
        };
        const unsubscribe = sync.subscribe(update);
        update();
        sync.load();
        return () => { ignoreRun.current++; unsubscribe(); };
    }, [C?.IgnoreSync]);
    // View state. 'command' is the front door — the office used to land on the
    // Coefficient, which is an empty table all offseason, which is a large part
    // of why it read as broken. Hubs are reached FROM the command view and
    // always have one fixed way back.
    const sessionOwner = window.App?.AccountStorage?.owner?.() || null;
    const navigation = officeView?.current;
    const previousView = navigation?.userId === myUserId && navigation?.owner === sessionOwner ? navigation : null;
    const [tab, setTab] = React.useState(previousView?.tab || 'command');
    const [scopeLeagueId, setScopeLeagueId] = React.useState(previousView?.scopeLeagueId || null);
    const [copyFeedback, setCopyFeedback] = React.useState(null);
    const copyRequest = React.useRef(0);
    const copyScope = React.useRef(null);
    const copyOpener = React.useRef(null);
    React.useEffect(() => () => { copyRequest.current++; }, []);
    // Rule Lab league scope: a league id, or '__all' for the omnibus. null =
    // "not chosen yet" and resolves to the first league — the owner amends ONE
    // constitution at a time, so single-league is the default posture.
    const [rlLeagueId, setRlLeagueId] = React.useState(previousView?.rlLeagueId || null);

    // ── Schedule Builder state ──────────────────────────────────────
    // Always scopes to ONE league (a schedule is inherently per-league — no
    // omnibus, unlike Rule Lab). schedules[leagueId] = { config, schedule,
    // actualsStatus, teams } — loaded lazily on first view of a league and
    // persisted through App.WrStorage so a built plan survives a reload.
    const [scheduleLeagueId, setScheduleLeagueId] = React.useState(previousView?.scheduleLeagueId || null);
    const schedulePlans = useCommishSchedulePlans(localSave);
    const { schedules } = schedulePlans;
    const scheduleActiveId = React.useMemo(() => {
        const list = state.mine || [];
        const ids = new Set(list.map(l => String(l.league_id || l.id)));
        if (scheduleLeagueId && ids.has(String(scheduleLeagueId))) return String(scheduleLeagueId);
        const first = list[0];
        return first ? String(first.league_id || first.id) : null;
    }, [scheduleLeagueId, state.mine]);
    schedulePlans.setScope(scheduleActiveId);
    React.useEffect(() => {
        const cur = schedules[scheduleActiveId];
        if (cur && [cur.actualsStatus, cur.flexStatus, cur.priorStandingsStatus].includes('loading')) {
            schedulePlans.update(scheduleActiveId, { actualsStatus: 'idle', flexStatus: 'idle', priorStandingsStatus: 'idle' });
        }
    }, [scheduleActiveId]);
    // Command opens on the work that needs intervention now. Soon/backlog
    // remain one tap away, but they no longer turn the front door into a
    // multi-thousand-pixel audit log before the commissioner has acted today.
    const [queueFilter, setQueueFilter] = React.useState(previousView?.queueFilter || { tier: 'NOW', leagueId: null, domain: null });
    const openHub = React.useCallback((hub, opts) => {
        if (ignoreBusy.current || !localSave.canLeave()) return;
        // Accept BOTH shapes: openHub(hub, {leagueId}) and the older
        // openHub(hub, leagueId) the command panel emits. Before this, a bare
        // string made opts.leagueId undefined and scoping silently no-opped.
        const lid = !opts ? null
            : (typeof opts === 'string' || typeof opts === 'number') ? String(opts)
            : (opts.leagueId != null ? String(opts.leagueId) : null);
        setScopeLeagueId(lid);
        // Arriving from a league-specific row selects that league in the Lab.
        if (lid) setRlLeagueId(lid);
        if (lid) { schedulePlans.setScope(lid); setScheduleLeagueId(lid); }
        setTab(hub);
        try { window.scrollTo(0, 0); } catch (e) { /* headless */ }
    }, []);
    const [ackTick, setAckTick] = React.useState(0);
    const [genTick, setGenTick] = React.useState(0);
    // Preferences (managed leagues / alert types / per-item state) live in
    // storage; prefTick is the single re-read signal after any mutation.
    const [prefTick, setPrefTick] = React.useState(0);
    const [followTick, setFollowTick] = React.useState(0);
    // Commissioner's manual board (tasks/milestones/events) — same re-read
    // signal shape as every other storage-backed piece of the office.
    const [tasksTick, setTasksTick] = React.useState(0);
    const [actionItem, setActionItem] = React.useState(null); // the open action drawer
    const actionItemRef = React.useRef(actionItem);
    actionItemRef.current = actionItem;
    const [navOpen, setNavOpen] = React.useState(false);      // phone sidebar
    // Rule Lab data loads lazily on first open — 18 weeks of league-independent
    // stat lines plus per-league as-played lineups is too heavy for office boot.
    const [ruleLab, setRuleLab] = React.useState({ status: 'idle' });
    const [proposal, setProposal] = React.useState({});
    // Wind Tunnel free-typing stages into `proposal` on every keystroke, but
    // the replay only ever runs off this COMMITTED snapshot — updated when
    // the commissioner clicks Analyze (or by any single deliberate action:
    // a preset chip, a roster-slot button, Reset, Load). See the Analyze
    // wiring below `ruleLabResults`.
    const [committedProposal, setCommittedProposal] = React.useState({});
    const [committedRosterProposal, setCommittedRosterProposal] = React.useState(null);
    // Run-identity ref, not a cleanup kill switch (see season-odds-panel.js —
    // a status-dependent effect's own setState would orphan the run).
    const runRef = React.useRef({ key: null });
    const activityReload = React.useRef(false);
    const runKey = [myUserId, ...(leagues || []).map(l => [l.league_id || l.id, l.season, l.settings?.start_week, window.App?.Luck?.cutoff?.(l)?.throughWeek, l._portfolioStale].join(':'))].join(',');
    React.useEffect(() => {
        if (runRef.current.key == null || runRef.current.key === runKey) return;
        runRef.current.key = null;
        setState({status:'idle'});
    }, [runKey]);

    React.useEffect(() => {
        if (state.status !== 'idle') return;
        if (runRef.current.key === runKey) return;
        if (!C || !window.App?.Luck) { setState({ status: 'unavailable' }); return; }
        runRef.current.key = runKey;
        const live = () => runRef.current.key === runKey && window.App?.AccountSession?.isCurrent?.() !== false;
        const forceActivity = activityReload.current;
        activityReload.current = false;
        setState({ status: 'loading', step: 'Loading leagues…' });
        (async () => {
            try {
                const now = Date.now();
                // 1. Which of these leagues do I actually commission?
                await C.hydrateCommissioned(leagues);
                const mine = C.discoverCommissioned({ leagues, myUserId });
                if (!mine.length) { if (live()) setState({ status: 'none' }); return; }

                if (live()) setState({ status: 'loading', step: 'Building the member graph…' });
                const graph = C.buildMemberGraph({ leagues: mine, myUserId });

                // 2. Per-league data: txns, weekly scores → ledgers, drift, drafts.
                const season = String(mine[0].season || '');
                const nfl = String(window.S?.nflState?.season) === season ? window.S.nflState : {};
                const cutoff = window.App.Luck.cutoff?.(mine[0])?.throughWeek;
                const week = Number(nfl.week || nfl.display_week || mine[0].settings?.leg || (cutoff > 0 ? Math.min(cutoff + 1,18) : 0));
                const txnsByLeague = {}, activityByLeague = {}, rostersByLeague = {}, ledgers = {}, weeklyScoresByLeague = {};
                await Promise.all(mine.map(async l => {
                    const lid = String(l.league_id || l.id);
                    rostersByLeague[lid] = l.rosters || [];
                    const activity = await loadCommishActivity(lid, { force: forceActivity });
                    activityByLeague[lid] = activity;
                    txnsByLeague[lid] = [...activity.txns, ...activity.failedWaivers];
                    try {
                        if (!/^\d{4}$/.test(String(l.season))) throw Error('Missing league season');
                        const built = await window.App.Luck.build({ league: l });
                        if (l._portfolioStale || built.coverage?.status !== 'ready') {
                            ledgers[lid] = { rows: [], weeks: [], coverage: l._portfolioStale ? {status:'unavailable'} : built.coverage };
                            weeklyScoresByLeague[lid] = {};
                            return;
                        }
                        ledgers[lid] = built; weeklyScoresByLeague[lid] = built.weeklyScores || {};
                    } catch (e) { ledgers[lid] = { rows: [], weeks: [], coverage: {status:'unavailable'} }; weeklyScoresByLeague[lid] = {}; }
                }));
                // loadDrafts takes the whole league list and returns a per-league map.
                let draftsByLeague = {};
                try { draftsByLeague = C.Calendar?.loadDrafts ? await C.Calendar.loadDrafts(mine) : {}; } catch (e) { draftsByLeague = {}; }
                const playersData = window.App.fetchAllPlayers ? await window.App.fetchAllPlayers().catch(() => ({})) : {};

                if (!live()) return;
                setState({ status: 'loading', step: 'Loading reports…' });
                // 3. Engines (each guarded — a failed engine empties its wall, not the office).
                let coefficient = null, radar = null, drift = [], calendar = { events: [] }, conflicts = [], programmes = [], renewal = null;
                try { coefficient = C.Coefficient?.buildCoefficient ? C.Coefficient.buildCoefficient({ graph, ledgers }) : null; } catch (e) { window.wrLog?.('commish.coefficient', e); }
                try { radar = C.Radar?.buildRadar ? C.Radar.buildRadar({ graph, txnsByLeague, activityByLeague, rostersByLeague, playersData, week, nowMs: now }) : null; } catch (e) { window.wrLog?.('commish.radar', e); }
                try {
                    drift = mine.map(l => ({
                        leagueId: String(l.league_id || l.id), leagueName: l.name,
                        result: C.Drift?.checkLeague ? C.Drift.checkLeague(l, { nowMs: now }) : { firstRun: true, changes: [] },
                    }));
                } catch (e) { window.wrLog?.('commish.drift', e); }
                try {
                    // buildCalendar returns a bare sorted event array (per its contract).
                    const events = C.Calendar?.buildCalendar ? C.Calendar.buildCalendar({ leagues: mine, draftsByLeague, seasonStartDate: nfl.season_start_date, nowMs: now }) : [];
                    calendar = { events: Array.isArray(events) ? events : (events?.events || []) };
                    conflicts = C.Calendar?.findConflicts ? C.Calendar.findConflicts({ events: calendar.events, graph, nowMs: now }) : [];
                } catch (e) { window.wrLog?.('commish.calendar', e); }
                try { programmes = C.Programme?.buildAll ? C.Programme.buildAll({ leagues: mine, ledgers, weeklyScoresByLeague, graph, nowMs: now }) : []; } catch (e) { window.wrLog?.('commish.programme', e); }
                try { renewal = C.Renewal?.buildForecast ? C.Renewal.buildForecast({ graph, radar, ledgers, week, nowMs: now }) : null; } catch (e) { window.wrLog?.('commish.renewal', e); }
                // Bylaws: constitution text per league (league_docs, best-effort)
                // → clause-parsed for search/rulings. Absence is a first-class
                // state the governance wall renders honestly.
                const constitutions = {};
                if (C.Bylaws?.parseClauses && window.OD?.getLeagueDocsContext) {
                    await Promise.all(mine.map(async l => {
                        const lid = String(l.league_id || l.id);
                        try {
                            const docs = C.Bylaws.loadDocuments && window.OD.getClient && window.App.AccountStorage?.owner?.()
                                ? await C.Bylaws.loadDocuments(lid) : null;
                            const text = docs ? docs.filter(d => !d.imported || d.category !== 'general')
                                .map(d => '[' + (d.category || 'general').toUpperCase() + ': ' + d.name + ']\n' + d.text).join('\n\n---\n\n')
                                : await window.OD.getLeagueDocsContext(lid);
                            constitutions[lid] = text ? { text, clauses: C.Bylaws.parseClauses(text) } : null;
                        } catch (e) { constitutions[lid] = null; }
                    }));
                }

                // 4. Seats → bench shortlists, prospectuses, day-one previews.
                const seats = graph.seats || [];
                const benches = [], prospectuses = [], folders = [];
                for (const seat of seats) {
                    const league = mine.find(l => String(l.league_id || l.id) === seat.leagueId) || {};
                    let bench = [];
                    try { bench = C.Bench?.candidatesForSeat ? C.Bench.candidatesForSeat({ graph, radar, seat, limit: 5 }) : []; } catch (e) { /* empty bench */ }
                    benches.push(bench);
                    try { prospectuses.push(C.Bench?.buildProspectus ? C.Bench.buildProspectus({ seat, league, graph, playersData, values: null }) : null); } catch (e) { prospectuses.push(null); }
                    try {
                        // The constitution was already fetched above and is keyed by the
                        // same league-id string seat.leagueId carries. Passing null here
                        // regardless meant buildDayOneFolder's House Rules section always
                        // took its "No constitution on file for this league" branch — even
                        // for leagues that have one on file.
                        const seatConstitution = constitutions[seat.leagueId]?.text || null;
                        folders.push(bench[0] && C.Bench?.buildDayOneFolder
                            ? C.Bench.buildDayOneFolder({ league, seat, recruitName: bench[0].name, graph, playersData, values: null, constitutionDigest: seatConstitution })
                            : null);
                    } catch (e) { folders.push(null); }
                }

                if (live()) setState({
                    status: 'ready',
                    mine, graph, week, playersData, ledgers, constitutions, activityByLeague,
                    coefficient, radar, drift, calendar, conflicts, programmes, renewal,
                    seats, benches, prospectuses: prospectuses.filter(Boolean).length ? prospectuses : prospectuses,
                    folders: folders.filter(Boolean),
                });
            } catch (e) {
                window.wrLog?.('commish.office', e);
                if (live()) setState({ status: 'error' });
            }
        })();
    }, [state.status, runKey]);
    const onRetryActivity = () => {
        if (!localSave.canLeave() || window.App?.AccountSession?.isCurrent?.() === false) return;
        activityReload.current = true;
        runRef.current.key = null;
        setState({ status: 'idle' });
    };

    // ── Rule Lab dataset (lazy, first open of the tab) ────────────────
    // Any season the history chain reaches is replayable: Sleeper renews
    // league ids yearly, so season N-k lives k hops down previous_league_id.
    // The chain is resolved once per league (cached in a ref) and each
    // requested season loads that hop's lineups with that year's users and
    // rosters for naming — scored under THIS year's rules as the baseline
    // being amended.
    const [rlSeason, setRlSeason] = React.useState(previousView?.rlSeason || null);   // null = auto-pick
    const rlChains = React.useRef(null);                    // { [lid]: { [season]: leagueIdForThatSeason } }
    const RL_CHAIN_HOPS = 3;
    const rlRun = React.useRef({ key: null });
    const rlForceReload = React.useRef(false);
    const rlRegularWeeks = league => {
        const playoffStart = Number(league.settings?.playoff_week_start);
        const end = Number.isFinite(playoffStart) && playoffStart > 0 ? Math.min(18, Math.ceil(playoffStart) - 1) : 18;
        return Array.from({ length: Math.max(0, end) }, (_, i) => i + 1);
    };
    React.useEffect(() => {
        if (tab !== 'rulelab' || ruleLab.status !== 'idle' || state.status !== 'ready') return;
        const RL = C && C.RuleLab;
        if (!RL) { setRuleLab({ status: 'error' }); return; }
        const nfl = (window.S && window.S.nflState) || {};
        const curSeason = Number(state.mine[0]?.season || nfl.season || 0);
        const anyCounted = Object.values(state.ledgers || {}).some(ld => (ld.weeks || []).length >= 4);
        const wantSeason = rlSeason != null ? rlSeason : (anyCounted ? curSeason : curSeason - 1);
        const wantKey = runKey + '|' + wantSeason;
        if (rlRun.current.key === wantKey) return;
        const run = { key: wantKey };
        rlRun.current = run;
        const live = () => rlRun.current === run && window.App?.AccountSession?.isCurrent?.() !== false;
        const forceReload = rlForceReload.current;
        rlForceReload.current = false;
        setRuleLab({ status: 'loading' });
        (async () => {
            try {
                // Resolve each league's previous_league_id chain once.
                if (!rlChains.current) {
                    const chains = {};
                    await Promise.all(state.mine.map(async l => {
                        const lid = String(l.league_id || l.id);
                        chains[lid] = { [curSeason]: lid };
                        let walkId = lid;
                        for (let hop = 1; hop <= RL_CHAIN_HOPS; hop++) {
                            let prevId = hop === 1 ? l.previous_league_id : null;
                            if (!prevId && typeof window.fetchLeagueInfo === 'function') {
                                try { prevId = (await window.fetchLeagueInfo(walkId))?.previous_league_id; } catch (e) { break; }
                            }
                            if (!prevId) break;
                            chains[lid][curSeason - hop] = String(prevId);
                            walkId = String(prevId);
                        }
                    }));
                    if (!live()) return;
                    rlChains.current = chains;
                }
                const chains = rlChains.current;
                const seasonStats = await RL.loadSeasonStats(wantSeason, { force: forceReload });
                const perLeague = {};
                await Promise.all(state.mine.map(async l => {
                    const lid = String(l.league_id || l.id);
                    const lineupLid = chains[lid] && chains[lid][wantSeason];
                    if (!lineupLid) { perLeague[lid] = null; return; }   // chain doesn't reach that year
                    let nameLeague = l;
                    if (lineupLid !== lid) {
                        try {
                            const [users, rosters] = await Promise.all([window.fetchLeagueUsers(lineupLid), window.fetchRosters(lineupLid)]);
                            nameLeague = { ...l, users: users || l.users, rosters: rosters || l.rosters };
                        } catch (e) { /* fall back to current names */ }
                    }
                    const lineups = await RL.loadSeasonLineups(lineupLid, rlRegularWeeks(l));
                    perLeague[lid] = { lineups, nameLeague };
                }));
                if (live()) {
                    const reachable = {};
                    Object.values(chains).forEach(ch => Object.keys(ch).forEach(s => { reachable[s] = true; }));
                    const seasons = [];
                    for (let s = curSeason; s >= curSeason - RL_CHAIN_HOPS; s--) {
                        // The current season is only offered once it has real weeks.
                        if (s === curSeason && !anyCounted) continue;
                        seasons.push({ season: s, available: !!reachable[s] });
                    }
                    setRuleLab({ status: 'ready', season: wantSeason, seasonStats, perLeague, seasons });
                }
            } catch (e) { window.wrLog?.('commish.rulelab', e); if (live()) setRuleLab({ status: 'error' }); }
        })();
    }, [tab, ruleLab.status, state.status, rlSeason]);
    const onRlSeason = (s) => {
        rlRun.current = { key: null };
        setRlSeason(s); setRuleLab({ status: 'idle' });
    };
    const onRetryRuleLab = () => {
        if (sweepBusy || window.App?.AccountSession?.isCurrent?.() === false) return false;
        rlRun.current = { key: null };
        rlForceReload.current = true;
        rlSeasonData.current = {};
        setSweepState(null);
        setRuleLab({ status: 'idle' });
        return true;
    };

    // ── Schedule Builder: lazy per-league load (teams + persisted plan) ──
    React.useEffect(() => {
        if (state.status !== 'ready' || !scheduleActiveId) return;
        if (schedules[scheduleActiveId]) return; // already loaded this session
        const lid = scheduleActiveId;
        const league = (state.mine || []).find(l => String(l.league_id || l.id) === lid);
        if (!league) return;
        const account = window.App?.AccountStorage?.owner?.();
        let cancelled = false;
        (async () => {
            let users = Array.isArray(league.users) && league.users.length ? league.users : null;
            let rosters = Array.isArray(league.rosters) && league.rosters.length ? league.rosters : null;
            try {
                if (!users && typeof window.fetchLeagueUsers === 'function') users = (await window.fetchLeagueUsers(lid)) || [];
                if (!rosters && typeof window.fetchLeagueRosters === 'function') rosters = (await window.fetchLeagueRosters(lid)) || [];
            } catch (e) { window.wrLog?.('commish.schedule.hydrate', e); }
            if (cancelled || !schedulePlans.currentAccount() || window.App?.AccountStorage?.owner?.() !== account) return;
            const byOwner = {};
            (users || []).forEach(u => { byOwner[String(u.user_id)] = u; });
            const teams = (rosters || []).map(r => {
                const owner = r.owner_id != null ? byOwner[String(r.owner_id)] : null;
                const name = (r.metadata && r.metadata.team_name) || (owner && owner.metadata && owner.metadata.team_name) || (owner && owner.display_name) || ('Team ' + r.roster_id);
                // division/ownerId feed the NFL-style generator (isEligible,
                // buildNFLStyleSeason, and matching this team to its OWNER's
                // row in the prior season's standings). Absent on leagues
                // without real Sleeper divisions — division ends up undefined
                // for everyone, so isEligible's "exactly 4 divisions" check
                // fails naturally and the NFL mode option never appears.
                const division = r.settings && r.settings.division != null ? String(r.settings.division) : null;
                return { id: String(r.roster_id), name, division, ownerId: r.owner_id != null ? String(r.owner_id) : null };
            });
            schedulePlans.load(lid, {
                    teams,
                    mode: 'simple',
                    seasonYear: Number(league.season) || new Date().getFullYear(),
                    priorStandings: null,
                    priorStandingsStatus: 'idle',
                    nflMeta: null,
                    config: { weeks: Math.max(1, teams.length - 1), doubleRoundRobin: false },
                    schedule: null,
                    actualsStatus: 'idle',
            });
        })();
        return () => { cancelled = true; };
    }, [state.status, scheduleActiveId, state.mine, schedules]);

    // Persist the generator's settings alongside its output — a plan without
    // the mode/config that produced it can't be regenerated with the same
    // shape later. priorStandings is included too: it's a snapshot of a
    // SEALED prior season, so it never goes stale, and persisting it means
    // reopening the tool doesn't re-fetch the same completed season's
    // rosters every time.
    const persistSchedule = (lid, patch) => schedulePlans.persist(lid, patch);
    const onScheduleWeeksConfigChange = (nextCfg) => {
        if (!scheduleActiveId) return;
        persistSchedule(scheduleActiveId, { config: nextCfg });
    };
    const onScheduleSeasonYearChange = (year) => {
        if (!scheduleActiveId) return;
        persistSchedule(scheduleActiveId, { seasonYear: Math.round(Number(year)) || new Date().getFullYear() });
    };
    // Prior-season standings for the NFL-style rank block ("2nd place plays
    // other 2nd place teams"). ONE hop back — not Rule Lab's 3-hop chain —
    // because this format only ever looks at the immediately preceding
    // season, never further. Same previous_league_id-then-fetchLeagueInfo
    // fallback RuleLab already uses for the identical "is it already on the
    // league object" uncertainty.
    //
    // A current team with no owner_id match in the prior season (a brand
    // new owner took over a slot) has no real "last year's rank" to
    // inherit. Rather than leave them out of the rank-block entirely —
    // which the engine would treat as a missing opponent, not a fallback —
    // they're seeded at the WORST rank in their current division: the
    // safest assumption for someone with no track record, and named
    // explicitly in fallbackTeams so the UI never presents it as real data.
    const fetchPriorStandings = async (lid, league, teams) => {
        try {
            let prevId = league.previous_league_id || null;
            if (!prevId && typeof window.fetchLeagueInfo === 'function') {
                try { prevId = (await window.fetchLeagueInfo(lid))?.previous_league_id || null; } catch (e) { prevId = null; }
            }
            if (!prevId) return { priorStandings: null, fallbackTeams: [] };
            const prevRosters = (typeof window.fetchLeagueRosters === 'function' ? await window.fetchLeagueRosters(prevId) : null) || [];
            const byOwner = {};
            prevRosters.forEach(r => { if (r.owner_id != null) byOwner[String(r.owner_id)] = r; });
            const fallbackTeams = [];
            const priorRows = [];
            teams.forEach(t => {
                const prev = t.ownerId != null ? byOwner[t.ownerId] : null;
                if (prev && prev.settings && prev.settings.division != null) {
                    priorRows.push({
                        teamId: t.id, division: String(prev.settings.division),
                        wins: Number(prev.settings.wins) || 0, losses: Number(prev.settings.losses) || 0, fpts: Number(prev.settings.fpts) || 0,
                    });
                } else {
                    fallbackTeams.push(t.id);
                    // Worst rank in THEIR CURRENT division — division is what
                    // buildNFLStyleSeason groups by, so the fallback row must
                    // use the current one, not a division that may not even
                    // exist in this season's alignment.
                    priorRows.push({ teamId: t.id, division: t.division, wins: -1, losses: 0, fpts: -1 });
                }
            });
            const priorStandings = C.ScheduleNFL.rankPriorSeason(priorRows);
            return { priorStandings, fallbackTeams };
        } catch (e) {
            window.wrLog?.('commish.schedule.priorStandings', e);
            return { priorStandings: null, fallbackTeams: [] };
        }
    };
    const onScheduleModeChange = (mode) => {
        const lid = scheduleActiveId;
        const cur = schedules[lid];
        if (!lid || !cur) return;
        if (mode !== 'nfl' || cur.priorStandings || cur.priorStandingsStatus === 'loading') {
            persistSchedule(lid, { mode });
            return;
        }
        // First time this league has selected NFL mode this session — fetch
        // once, cache on the persisted record (a sealed season never goes
        // stale), never refetch on every mode toggle after.
        persistSchedule(lid, { mode });
        const request = schedulePlans.begin(lid);
        schedulePlans.update(lid, { priorStandingsStatus: 'loading' });
        const league = (state.mine || []).find(l => String(l.league_id || l.id) === lid);
        (async () => {
            const { priorStandings, fallbackTeams } = league
                ? await fetchPriorStandings(lid, league, cur.teams)
                : { priorStandings: null, fallbackTeams: [] };
            if (schedulePlans.isCurrent(request)) persistSchedule(lid, { priorStandings, priorStandingsFallback: fallbackTeams, priorStandingsStatus: 'done' });
        })();
    };
    const onScheduleGenerate = () => {
        const lid = scheduleActiveId;
        const cur = schedules[lid];
        if (!lid || !cur || !C?.Schedule) return;
        if (cur.mode === 'nfl') {
            if (!C.ScheduleNFL || !C.ScheduleNFL.isEligible(cur.teams)) return;
            const result = C.ScheduleNFL.buildNFLStyleSeason({ teams: cur.teams, priorStandings: cur.priorStandings, seasonYear: cur.seasonYear });
            if (!result) return; // isEligible already gates this; defensive only
            persistSchedule(lid, { schedule: result.schedule, nflMeta: result.meta });
            return;
        }
        const teamIds = cur.teams.map(t => t.id);
        const { rounds } = C.Schedule.buildRoundRobin({ teamIds, weeks: cur.config.weeks });
        const { schedule } = C.Schedule.applyPins({ rounds, pins: [] });
        persistSchedule(lid, { schedule, nflMeta: null });
    };
    // Post-week-11 flex: reads LIVE standings straight off Sleeper's own
    // roster.settings (wins/losses/fpts, updated as games are scored) rather
    // than re-deriving a record from the schedule's own synced actuals —
    // Sleeper already computes this and re-deriving it would just be a
    // second, redundant place for a discrepancy to live.
    const onScheduleFlex = async () => {
        const lid = scheduleActiveId;
        const cur = schedules[lid];
        if (!lid || !cur || !cur.schedule || cur.mode !== 'nfl' || !C?.ScheduleNFL) return;
        const request = schedulePlans.begin(lid);
        schedulePlans.update(lid, { flexStatus: 'loading' });
        try {
            const rosters = (typeof window.fetchLeagueRosters === 'function' ? await window.fetchLeagueRosters(lid) : null) || [];
            const currentStandings = {};
            rosters.forEach(r => {
                const s = r.settings || {};
                currentStandings[String(r.roster_id)] = { wins: Number(s.wins) || 0, losses: Number(s.losses) || 0, fpts: Number(s.fpts) || 0 };
            });
            const { schedule, notes } = C.ScheduleNFL.flexFinalWeeks({ schedule: cur.schedule, teams: cur.teams, currentStandings });
            if (schedulePlans.isCurrent(request)) persistSchedule(lid, { schedule, flexStatus: 'done', flexNotes: notes });
        } catch (e) {
            window.wrLog?.('commish.schedule.flex', e);
            if (schedulePlans.isCurrent(request)) schedulePlans.update(lid, { flexStatus: 'error' });
        }
    };
    const onScheduleForcePairing = (week, teamA, teamB) => {
        const lid = scheduleActiveId;
        const cur = schedules[lid];
        if (!lid || !cur || !cur.schedule || !C?.Schedule) return;
        const wk = cur.schedule.find(w => w.week === Number(week));
        if (wk && wk.source === 'actual') return; // never edit a real, played week
        const { schedule, ok } = C.Schedule.forcePairing(cur.schedule, week, teamA, teamB);
        if (ok) return persistSchedule(lid, { schedule });
        return false;
    };
    const onScheduleSyncActuals = async () => {
        const lid = scheduleActiveId;
        const cur = schedules[lid];
        if (!lid || !cur || !cur.schedule || !C?.Schedule) return;
        const nowWeek = Number(state.week) || 0;
        // A silent no-op here used to look identical to a broken button — a
        // click during preseason (nowWeek 0/1) produced zero visible change
        // and zero network activity. 'none' is a real status the panel can
        // say something about, not just an absence of 'loading'.
        if (nowWeek < 2) { schedulePlans.update(lid, { actualsStatus: 'none' }); return; }
        const request = schedulePlans.begin(lid);
        schedulePlans.update(lid, { actualsStatus: 'loading' });
        try {
            const actualsByWeek = {};
            await Promise.all(cur.schedule.filter(w => w.week < nowWeek).map(async w => {
                const pairs = await C.Schedule.fetchActualMatchups(lid, w.week, { requireComplete: true });
                if (pairs.length) actualsByWeek[w.week] = pairs;
            }));
            const merged = C.Schedule.mergeActuals(cur.schedule, actualsByWeek);
            // 'done' vs 'empty': Sleeper had nothing to report for every played
            // week (offseason data gaps, a bye-heavy early slate) is a
            // different, honestly-labeled outcome from "synced N weeks".
            if (schedulePlans.isCurrent(request)) persistSchedule(lid, { schedule: merged, actualsStatus: Object.keys(actualsByWeek).length ? 'done' : 'empty', actualsSynced: Object.keys(actualsByWeek).length });
        } catch (e) {
            window.wrLog?.('commish.schedule.sync', e);
            if (schedulePlans.isCurrent(request)) schedulePlans.update(lid, { actualsStatus: 'error' });
        }
    };
    const onScheduleCopyText = () => {
        const cur = schedules[scheduleActiveId];
        if (!cur || !cur.schedule || !C?.Schedule) return;
        const nameFor = (id) => (cur.teams.find(t => t.id === String(id)) || {}).name || ('Team ' + id);
        return onCopy(C.Schedule.toText(cur.schedule, nameFor), 'Schedule text');
    };
    // toCSV existed and was tested from the first commit but had no button —
    // clipboard, not a file download: nothing else in the office downloads a
    // file, and pasted CSV text drops straight into a spreadsheet's grid the
    // same as a real .csv would, without adding new download plumbing for one
    // button.
    const onScheduleCopyCSV = () => {
        const cur = schedules[scheduleActiveId];
        if (!cur || !cur.schedule || !C?.Schedule) return;
        const nameFor = (id) => (cur.teams.find(t => t.id === String(id)) || {}).name || ('Team ' + id);
        return onCopy(C.Schedule.toCSV(cur.schedule, nameFor), 'Schedule CSV');
    };
    const scheduleValidation = React.useMemo(() => {
        const cur = schedules[scheduleActiveId];
        if (!cur || !cur.schedule || !C?.Schedule) return null;
        const v = C.Schedule.validateSchedule(cur.schedule, cur.teams.map(t => t.id));
        if (cur.mode !== 'nfl') return v;
        // The generic validator's "some pairs meet more/fewer times" warning
        // assumes a flat round-robin where every pair should meet equally.
        // In NFL mode that is never true BY DESIGN — division-mates meet
        // twice, the full inter-division slate once, and the lottery weeks
        // deliberately allow duplicates — so that warning would fire on
        // every correctly-built NFL-style schedule. Games-per-team and
        // consecutive-bye warnings stay: those would still mean something
        // is actually wrong.
        return { ...v, warnings: v.warnings.filter(w => !/pairs meet/.test(w)) };
    }, [schedules, scheduleActiveId]);

    // Proposal recompute is pure and fast (as-played sums over ~18 weeks) —
    // but the Wind Tunnel's multi-stat grid free-types, so re-running the
    // whole omnibus on every keystroke thrashed the replay mid-type. Only
    // the COMMITTED proposal (declared above, near `proposal`) drives
    // ruleLabResults now; every deliberate single-click action (preset
    // chips, roster-slot buttons, Reset, Load) commits immediately, and
    // free-typed number fields commit only when Analyze is clicked.
    const [rosterProposal, setRosterProposal] = React.useState(null);
    // Deliberate-action setters: stage AND commit in the same tick — these
    // back every control except the Wind Tunnel's number inputs.
    const onProposalChange = (next) => { setProposal(next); setCommittedProposal(next); };
    const onRosterProposalChange = (next) => { setRosterProposal(next); setCommittedRosterProposal(next); };
    // Wind Tunnel free-typing: stage only. `committedProposal` is untouched
    // until the commissioner clicks Analyze.
    const onProposalStage = (next) => { setProposal(next); };
    const onAnalyzeProposal = () => { setCommittedProposal(proposal); setCommittedRosterProposal(rosterProposal); };
    const onResetProposal = () => {
        setProposal({}); setRosterProposal(null);
        setCommittedProposal({}); setCommittedRosterProposal(null);
        localSave.resolve(['proposal-add']);
    };
    const proposalsEqual = (a, b) => {
        const ao = a || {}, bo = b || {};
        const ak = Object.keys(ao), bk = Object.keys(bo);
        return ak.length === bk.length && ak.every(k => Object.prototype.hasOwnProperty.call(bo, k) && Number(ao[k]) === Number(bo[k]));
    };
    const rosterProposalsEqual = (a, b) => {
        const as = (a && Array.isArray(a.rosterPositions)) ? a.rosterPositions : null;
        const bs = (b && Array.isArray(b.rosterPositions)) ? b.rosterPositions : null;
        if (!as && !bs) return true;
        if (!as || !bs) return false;
        return as.length === bs.length && as.every((s, i) => s === bs[i]);
    };
    // Drives the Analyze button's enabled state and "staged, not yet
    // analyzed" messaging in the panel.
    const hasUnanalyzedChanges = React.useMemo(
        () => !proposalsEqual(proposal, committedProposal) || !rosterProposalsEqual(rosterProposal, committedRosterProposal),
        [proposal, committedProposal, rosterProposal, committedRosterProposal]
    );
    const rlLeagueArgs = React.useCallback((l) => {
        const lid = String(l.league_id || l.id);
        const pack = ruleLab.perLeague && ruleLab.perLeague[lid];
        if (!pack) return null;
        const mine = (pack.nameLeague.rosters || []).find(r => String(r.owner_id) === String(myUserId));
        return {
            league: { ...pack.nameLeague, scoring_settings: l.scoring_settings, settings: l.settings, roster_positions: l.roster_positions },
            seasonStats: ruleLab.seasonStats, lineups: pack.lineups,
            playersData: state.playersData, myRosterId: mine ? mine.roster_id : null,
            season: ruleLab.season, startSit: window.App && window.App.StartSit,
        };
    }, [ruleLab.perLeague, ruleLab.seasonStats, ruleLab.season, state.playersData, myUserId]);

    // ── Rule Lab scope ───────────────────────────────────────────────
    // Every league keeps its OWN scoring, so an omnibus can't honestly show a
    // "from" value or offer a per-league key set. Scoping to one league is
    // what makes the full editor truthful; '__all' restores the omnibus for
    // the cross-league question ("does this rule move anybody?").
    const RL_ALL = '__all';
    const rlActiveId = React.useMemo(() => {
        const list = state.mine || [];
        if (rlLeagueId === RL_ALL) return RL_ALL;
        const ids = new Set(list.map(l => String(l.league_id || l.id)));
        if (rlLeagueId && ids.has(String(rlLeagueId))) return String(rlLeagueId);
        const first = list[0];
        return first ? String(first.league_id || first.id) : RL_ALL;
    }, [rlLeagueId, state.mine]);
    const rlScoped = React.useMemo(() => {
        const list = state.mine || [];
        return rlActiveId === RL_ALL ? list : list.filter(l => String(l.league_id || l.id) === rlActiveId);
    }, [rlActiveId, state.mine]);
    // The editor's from-values: a real league's scoring when scoped, null in
    // omnibus (the panel then refuses to claim a "from" it doesn't know).
    const rlBaselineScoring = React.useMemo(() => (
        rlActiveId === RL_ALL ? null : ((rlScoped[0] && rlScoped[0].scoring_settings) || {})
    ), [rlActiveId, rlScoped]);
    // Editable key set: the scoped league's own keys, or the union across
    // leagues in omnibus — so a league's oddball keys (IDP, bonuses) are
    // never invisible just because league #1 doesn't score them.
    const rlEditorKeys = React.useMemo(() => {
        const set = new Set();
        rlScoped.forEach(l => Object.keys(l.scoring_settings || {}).forEach(k => set.add(k)));
        return Array.from(set).sort();
    }, [rlScoped]);

    const ruleLabResults = React.useMemo(() => {
        if (ruleLab.status !== 'ready' || state.status !== 'ready' || !C?.RuleLab?.runProposal) return null;
        return rlScoped.map(l => {
            const lid = String(l.league_id || l.id);
            const args = rlLeagueArgs(l);
            if (!args) return { leagueId: lid, leagueName: l.name, result: { empty: true, reason: "This league's history chain doesn't reach the selected season." } };
            try {
                return { leagueId: lid, leagueName: l.name, result: C.RuleLab.runProposal({ ...args, proposal: committedProposal, rosterProposal: committedRosterProposal }) };
            } catch (e) { window.wrLog?.('commish.rulelab.run', e); return { leagueId: lid, leagueName: l.name, result: { empty: true, reason: 'error' } }; }
        });
    }, [ruleLab.status, state.status, committedProposal, committedRosterProposal, rlLeagueArgs, rlScoped]);

    // ── Wind Tunnel: sweep one knob across all leagues ───────────────
    const [sweepState, setSweepState] = React.useState(null);   // { key, perLeague, multi? } | null
    const [sweepBusy, setSweepBusy] = React.useState(null);
    const sweepContext = JSON.stringify([rlActiveId, ruleLab.season, proposal, rosterProposal, committedProposal, committedRosterProposal]);
    const sweepContextRef = React.useRef(sweepContext);
    sweepContextRef.current = sweepContext;
    const sweepRun = React.useRef(null);
    React.useEffect(() => {
        sweepRun.current = null;
        setSweepState(null); setSweepBusy(null);
    }, [sweepContext, ruleLab.status]);
    React.useEffect(() => () => { sweepRun.current = null; }, []);
    // Other seasons' data, loaded lazily on the first every-season sweep and
    // kept for the session — {[season]: {seasonStats, perLeague}}. The
    // engine's own loaders are module-cached too; this ref just skips
    // re-fanning the per-league name/roster fetches.
    const rlSeasonData = React.useRef({});
    const loadSeasonPack = async (season) => {
        const cache = rlSeasonData.current;
        if (cache[season]) return cache[season];
        const RL = C.RuleLab;
        const chains = rlChains.current || {};
        const seasonStats = await RL.loadSeasonStats(season);
        const perLeague = {};
        await Promise.all(state.mine.map(async l => {
            const lid = String(l.league_id || l.id);
            const lineupLid = chains[lid] && chains[lid][season];
            if (!lineupLid) { perLeague[lid] = null; return; }
            let nameLeague = l;
            if (lineupLid !== lid) {
                try {
                    const [users, rosters] = await Promise.all([window.fetchLeagueUsers(lineupLid), window.fetchRosters(lineupLid)]);
                    nameLeague = { ...l, users: users || l.users, rosters: rosters || l.rosters };
                } catch (e) { /* fall back to current names */ }
            }
            const lineups = await RL.loadSeasonLineups(lineupLid, rlRegularWeeks(l));
            perLeague[lid] = { lineups, nameLeague };
        }));
        const pack = { seasonStats, perLeague };
        if (rlSeasonData.current === cache) cache[season] = pack;
        return pack;
    };
    // rlLeagueArgs pinned to the SELECTED season; this variant takes any
    // season's pack. Same baseline law: that year's lineups, scored under
    // THIS year's rules.
    const rlArgsFor = (l, pack, seasonStats, season) => {
        if (!pack) return null;
        const mine = (pack.nameLeague.rosters || []).find(r => String(r.owner_id) === String(myUserId));
        return {
            league: { ...pack.nameLeague, scoring_settings: l.scoring_settings, settings: l.settings, roster_positions: l.roster_positions },
            seasonStats, lineups: pack.lineups,
            playersData: state.playersData, myRosterId: mine ? mine.roster_id : null,
            season, startSit: window.App && window.App.StartSit,
        };
    };
    // Ladder for an arbitrary key: anchor on the largest live value across
    // managed leagues, then union in every league's own current value so each
    // one's NOW marker lands on a real step.
    const buildLadder = (key) => {
        let anchor = 0;
        rlScoped.forEach(l => { const v = Number((l.scoring_settings || {})[key]) || 0; if (Math.abs(v) > Math.abs(anchor)) anchor = v; });
        const vals = C.RuleLab.sweepValuesFor(key, anchor);
        rlScoped.forEach(l => { const v = Number((l.scoring_settings || {})[key]) || 0; if (!vals.includes(v)) vals.push(v); });
        return vals.sort((a, b) => a - b);
    };
    const onSweep = (key, values, opts) => {
        if (hasUnanalyzedChanges || sweepBusy || ruleLab.status !== 'ready' || !C?.RuleLab?.sweep || window.App?.AccountSession?.isCurrent?.() === false) return;
        const RL = C.RuleLab;
        const run = { context: sweepContext };
        sweepRun.current = run;
        const live = () => sweepRun.current === run && sweepContextRef.current === run.context && window.App?.AccountSession?.isCurrent?.() !== false;
        const vals = (values && values.length) ? values : buildLadder(key);
        const seasonsToRun = (ruleLab.seasons || []).filter(s => s.available).map(s => s.season);
        const multi = !!(opts && opts.allSeasons) && seasonsToRun.length > 1;
        setSweepBusy(key);
        if (!multi) {
            // Rescoring is fast but 7 steps × N leagues deserves a yield so
            // the button repaints before the crunch.
            setTimeout(() => {
                if (!live()) return;
                try {
                    const perLeague = rlScoped.map(l => {
                        const args = rlLeagueArgs(l);
                        if (!args) return { leagueName: l.name, steps: [], firstFlipAt: null };
                        const s = RL.sweep({ ...args, baseProposal: committedProposal, rosterProposal: committedRosterProposal, key, values: vals });
                        return { leagueName: l.name, steps: s.steps, firstFlipAt: s.firstFlipAt };
                    });
                    if (live()) setSweepState({ key, perLeague });
                } catch (e) { window.wrLog?.('commish.rulelab.sweep', e); if (live()) setSweepState(null); }
                if (live()) setSweepBusy(null);
            }, 30);
            return;
        }
        // Every-season: one sweep per reachable year, merged into the
        // consensus grid. Off-season data loads lazily (network) — hence
        // async rather than the repaint-yield timeout.
        (async () => {
            try {
                const seasonSweeps = [];
                for (const season of seasonsToRun) {
                    const packData = season === ruleLab.season
                        ? { seasonStats: ruleLab.seasonStats, perLeague: ruleLab.perLeague }
                        : await loadSeasonPack(season);
                    if (!live()) return;
                    const perLeague = rlScoped.map(l => {
                        const lid = String(l.league_id || l.id);
                        const args = rlArgsFor(l, packData.perLeague[lid], packData.seasonStats, season);
                        // Unreachable year for this league → an all-empty run,
                        // which mergeSweeps books as "no data", not a veto.
                        if (!args) return { leagueName: l.name, steps: [{ value: vals[0], empty: true }], firstFlipAt: null };
                        const s = RL.sweep({ ...args, baseProposal: committedProposal, rosterProposal: committedRosterProposal, key, values: vals });
                        return { leagueName: l.name, steps: s.steps, firstFlipAt: s.firstFlipAt };
                    });
                    seasonSweeps.push({ season, perLeague });
                }
                if (live()) setSweepState({ key, multi: true, perLeague: RL.mergeSweeps(seasonSweeps) });
            } catch (e) { window.wrLog?.('commish.rulelab.sweep', e); if (live()) setSweepState(null); }
            if (live()) setSweepBusy(null);
        })();
    };

    // ── Saved proposals + ratification ───────────────────────────────
    const [savedTick, setSavedTick] = React.useState(0);
    const [proposalSaveNotice, setProposalSaveNotice] = React.useState('');
    const proposalRead = React.useMemo(() => C?.Proposals?.read?.() || { list: [], error: 'Saved proposal recovery is still loading. Reload this page to try again.' }, [savedTick]);
    const savedProposals = proposalRead.list;
    const proposalCopies = React.useMemo(() => C?.Proposals?.recoveryCopies?.() || [], [savedTick]);
    const writeProposals = (change, key = 'proposal-add', savedName) => {
        const result = localSave.run(key, 'rulelab', () => {
            return C.Proposals.update(change);
        }, { retryLabel: 'Retry save', retry: () => writeProposals(change, key, savedName), discard: key === 'proposal-add' ? onResetProposal : undefined });
        if (result.ok) {
            setSavedTick(t => t + 1);
            if (savedName) setProposalSaveNotice('Saved “' + savedName + '” in this browser.');
        }
        return result.ok;
    };
    const onSaveProposal = (name) => {
        setProposalSaveNotice('');
        const entry = { id: 'p' + Date.now(), name, overrides: { ...proposal }, rosterProposal: rosterProposal ? { ...rosterProposal, rosterPositions: rosterProposal.rosterPositions.slice() } : null, status: 'draft', ts: Date.now() };
        return writeProposals(list => [entry, ...list.filter(p => p.id !== entry.id)].slice(0, 20), 'proposal-add', name);
    };
    const onLoadProposal = (id) => {
        if (!localSave.canLeave()) return;
        const sp = savedProposals.find(p => p.id === id);
        if (!sp) return;
        // Loading a saved proposal is a deliberate action, not free typing —
        // commit it immediately, same as a preset chip.
        const nextProposal = { ...(sp.overrides || {}) };
        const nextRoster = sp.rosterProposal || null;
        setProposal(nextProposal);
        setRosterProposal(nextRoster);
        setCommittedProposal(nextProposal);
        setCommittedRosterProposal(nextRoster);
    };
    const onDeleteProposal = id => {
        const saved = writeProposals(list => list.filter(p => p.id !== id), 'proposal-delete:' + id);
        if (saved) localSave.resolve(['proposal-ratify:' + id]);
        return saved;
    };
    const onRecoverProposals = () => {
        const result = localSave.run('proposal-recovery', 'rulelab', () => C.Proposals.recover());
        if (result.ok) localSave.resolve(['proposal-add']);
        setSavedTick(t => t + 1);
        return result.ok;
    };
    const onExportProposalRecovery = () => localSave.run('proposal-recovery-export', 'rulelab', () => {
        const current = C.Proposals.read();
        const copies = C.Proposals.recoveryCopies();
        if (current.error && current.canRecover) copies.push({ savedAt: new Date().toISOString(), raw: current.raw });
        if (!copies.length) throw new Error('No preserved proposal copy is available. Reload this account and try again.');
        const url = URL.createObjectURL(new Blob([JSON.stringify(copies, null, 2)], { type: 'application/json' }));
        try {
            const link = document.createElement('a'); link.href = url; link.download = 'commissioner-proposal-recovery.json';
            document.body.appendChild(link); link.click(); link.remove();
        } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
        return true;
    }).ok;
    // Ratify records local amendment intent for the selected leagues. It does
    // not change provider settings; Drift still reviews actual provider edits.
    const onRatifyProposal = id => {
        if (!C?.Bylaws?.recordAmendments || !rlScoped.length) return false;
        const result = localSave.run('proposal-ratify:' + id, 'rulelab', () => {
            const snapshot = C.Proposals.read();
            if (snapshot.error) throw new Error(snapshot.error);
            const current = snapshot.list;
            const sp = current.find(proposal => proposal.id === id);
            if (!sp) throw new Error('This proposal is no longer saved. Dismiss this attempt and choose a saved proposal.');
            const contentFingerprint = C.Proposals.fingerprint(sp);
            const assertCurrentProposal = () => {
                const latest = C.Proposals.read();
                const row = latest.list.find(proposal => proposal.id === id);
                if (latest.error || latest.key !== snapshot.key || !row || C.Proposals.fingerprint(row) !== contentFingerprint) {
                    throw new Error('The proposal or account changed during ratification. Reopen it and review any amendment entries already saved.');
                }
            };
            for (const league of rlScoped) {
                assertCurrentProposal();
                const lid = String(league.league_id || league.id);
                const rows = Object.keys(sp.overrides || {}).map(key => ({
                    path: 'scoring.' + key,
                    from: league.scoring_settings?.[key] ?? null,
                    to: sp.overrides[key], note: 'Rule Lab ratification: ' + sp.name,
                    source: 'manual', nowMs: Date.now(),
                }));
                if (sp.rosterProposal?.rosterPositions) rows.push({
                    path: 'roster_positions', from: league.roster_positions || null,
                    to: sp.rosterProposal.rosterPositions.slice(), note: 'Rule Lab ratification: ' + sp.name,
                    source: 'manual', nowMs: Date.now(),
                });
                if (rows.length) C.Bylaws.recordAmendments(lid, rows, { operationId: 'proposal:' + id, contentFingerprint });
            }
            assertCurrentProposal();
            C.Proposals.update(latest => {
                const row = latest.find(proposal => proposal.id === id);
                if (!row || C.Proposals.fingerprint(row) !== contentFingerprint) throw new Error('The saved proposal changed. Retry after reopening it.');
                return latest.map(proposal => proposal.id === id ? { ...proposal, status: 'ratified', ratifiedTs: Date.now(), ratifiedLeagueIds: rlScoped.map(league => String(league.league_id || league.id)) } : proposal);
            });
            return true;
        }, {
            prefix: 'Ratification is incomplete. Some amendment entries may already be saved locally; retry finishes without duplicating them. ',
            retryLabel: 'Retry ratification', retry: () => onRatifyProposal(id),
        });
        // Completed league entries stay visible even if a later write failed.
        setAckTick(t => t + 1);
        if (result.ok) setSavedTick(t => t + 1);
        return result.ok;
    };

    // ── Ballot handlers ──────────────────────────────────────────────
    const proposalSummaryText = () => {
        // The ballot describes the same analyzed snapshot as the result.
        const labels = { rec: 'Reception (PPR)', bonus_rec_te: 'TE reception premium',
            pass_td: 'Passing TD', pass_yd: 'Passing yards', pass_int: 'Interception thrown',
            rush_td: 'Rushing TD', rush_yd: 'Rushing yards', rec_td: 'Receiving TD', rec_yd: 'Receiving yards',
            fum_lost: 'Fumble lost' };
        const bits = Object.keys(committedProposal).map(k => (labels[k] || k.replace(/_/g, ' ')) + ' → ' + committedProposal[k]);
        if (committedRosterProposal) bits.push('Lineup: ' + committedRosterProposal.rosterPositions.join('/'));
        return bits.join(', ') || 'current rules';
    };
    const onCopyBallot = (leagueName, result) => {
        if (hasUnanalyzedChanges) return false;
        try { return onCopy(C.RuleLab.ballotText(leagueName, result, proposalSummaryText()), 'Ballot text'); } catch (e) { return false; }
    };
    const onExportBallot = (leagueName) => {
        if (hasUnanalyzedChanges) return false;
        const el = document.getElementById('wr-rulelab-ballot-' + String(leagueName || 'league').replace(/\W+/g, '-').toLowerCase());
        if (!el || !window.wrExport) return false;
        window.wrExport.capture(el, 'impact-statement-' + String(leagueName).replace(/\W+/g, '-').toLowerCase());
        return true;
    };
    const rlCurrentSlots = React.useMemo(() => {
        const out = {};
        if (state.status !== 'ready') return out;
        rlScoped.forEach(l => {
            out[l.name] = (l.roster_positions || []).filter(s => s && !/^(BN|BE|BENCH|IR|TAXI|RES)$/i.test(String(s)));
        });
        return out;
    }, [state.status, rlScoped]);

    // Season Genesis readiness — recomputes on drift acknowledgment and
    // manual checklist toggles.
    const genesis = React.useMemo(() => {
        if (state.status !== 'ready' || !C?.Genesis?.buildAll) return null;
        try {
            return C.Genesis.buildAll({
                leagues: state.mine,
                calendarEvents: state.calendar.events,
                driftByLeague: Object.fromEntries(state.drift.map(d => [d.leagueId, d.result])),
                seats: state.seats,
                constitutionByLeague: Object.fromEntries(state.mine.map(l => {
                    const lid = String(l.league_id || l.id);
                    return [lid, !!(state.constitutions && state.constitutions[lid] && state.constitutions[lid].clauses.length)];
                })),
                nowMs: Date.now(),
            });
        } catch (e) { window.wrLog?.('commish.genesis', e); return null; }
    }, [state.status, ackTick, genTick]);
    // ── Command view derivations ─────────────────────────────────────
    // The triage queue is the office's single ranked work list; the KPI band,
    // pressure grid and desk cards are all views onto it, so they can never
    // disagree with each other.
    const vp = (window.WR && window.WR.useViewport) ? window.WR.useViewport() : null;
    const isPhone = !!(vp && vp.isPhone);
    const compactNavigation = isPhone || (vp?.width || window.innerWidth) < 1000;
    // The cross-league matrix keeps readable columns inside its own scroll region.
    const narrowGrid = !!(vp ? !vp.isDesktop : isPhone);
    // Declared HERE, above every memo that reads them. Babel compiles const to
    // a hoisted var, so a dep referenced above its declaration is silently
    // `undefined` at memo-evaluation time rather than a loud TDZ error — the
    // same trap that froze the Season Odds effect.
    const darkCount = state.status === 'ready' && state.radar ? state.radar.people.filter(p => p.status === 'DARK_ALL' || p.status === 'DARK_ONE').length : 0;
    const DOMAINS = [
        { key: 'coefficient', label: 'Coefficient', hub: 'network' },
        { key: 'people', label: 'People', hub: 'people' },
        { key: 'operations', label: 'Operations', hub: 'ops' },
        { key: 'programmes', label: 'Programmes', hub: 'programmes' },
        { key: 'rulelab', label: 'Rule Lab', hub: 'rulelab' },
        { key: 'schedule', label: 'Schedule Builder', hub: 'schedule' },
        { key: 'genesis', label: 'Season Setup', hub: 'genesis' },
        { key: 'bylaws', label: 'Bylaws + Dues', hub: 'governance' },
    ];
    const tagFor = (name) => String(name || '').replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 3).map(w => w[0]).join('').toUpperCase().slice(0, 3) || '???';
    // Settings copy: what each alert category actually covers, in the
    // commissioner's terms rather than the engine's domain keys.
    const DOMAIN_ALERT_LABELS = [
        { key: 'genesis', label: 'Season setup', sub: 'Unscheduled drafts, unfinished opening-day checklists.' },
        { key: 'operations', label: 'Settings & calendar', sub: 'Unratified settings changes, draft collisions, deadline stacks.' },
        { key: 'people', label: 'People going quiet', sub: 'Owners drifting dark, open seats, renewal risk.' },
        { key: 'bylaws', label: 'Bylaws & dues', sub: 'Missing constitutions, uncollected dues.' },
        { key: 'programmes', label: 'Weekly recaps', sub: '' },
        { key: 'coefficient', label: 'Cross-league ratings', sub: '' },
        { key: 'rulelab', label: 'Rule Lab', sub: '' },
        { key: 'schedule', label: 'Schedule Builder', sub: '' },
    ];

    // Preferences read fresh on every prefTick so a toggle is reflected
    // everywhere at once — queue, grid, badges and settings can't disagree.
    const P = C && C.Prefs;
    const F = C && C.Followups;
    const prefs = React.useMemo(() => {
        if (!P) return { alerts: { domains: {}, floor: 'BACKLOG' }, states: {}, managedIds: null };
        return { alerts: P.getAlerts(), states: P.allItemStates(), managedIds: null };
    }, [prefTick]);
    const followups = React.useMemo(() => F?.list?.() || [], [followTick]);
    const actionFollowup = React.useMemo(() => actionItem && F?.get?.(actionItem.id) || null, [actionItem, followTick]);
    const managedLeagues = React.useMemo(() => {
        if (state.status !== 'ready') return [];
        if (!P) return state.mine;
        return state.mine.filter(l => P.isManaged(l.league_id || l.id));
    }, [state.status, prefTick]);
    const managedIdSet = React.useMemo(
        () => new Set(managedLeagues.map(l => String(l.league_id || l.id))),
        [managedLeagues]
    );

    // "Open this league" — onEnterLeague is wired all the way from app.js to
    // handleSelectLeague (the same navigation a normal league-picker click
    // uses) but nothing inside the office ever called it: clicking a queue
    // item only opened its alert drawer, and the drawer's own action button
    // only jumps between commissioner desks, never out to a real league
    // dashboard. The Grid's per-league "Open" button (commish-command-panel.js)
    // is the one place a row unambiguously means exactly one league.
    const leagueById = React.useMemo(() => {
        const m = new Map();
        managedLeagues.forEach(l => m.set(String(l.league_id || l.id), l));
        return m;
    }, [managedLeagues]);
    const handleEnterLeague = (leagueId) => {
        if (!localSave.canLeave()) return false;
        const full = leagueById.get(String(leagueId));
        if (!full || !onEnterLeague || ignoreBusy.current) return false;
        if (officeView) officeView.current = { userId: myUserId, owner: sessionOwner, tab, scopeLeagueId, queueFilter, scheduleLeagueId, rlLeagueId, rlSeason, returnLeagueId: String(leagueId) };
        onEnterLeague(full);
        return true;
    };

    // Declared above rawQueue, which consumes treasuries: these are real
    // const bindings, so a forward reference is a hard TDZ error, not the
    // silent undefined the hoisted-var cases produce.
    const [treasuryTick, setTreasuryTick] = React.useState(0);
    const treasuries = React.useMemo(() => {
        if (state.status !== 'ready' || !C?.Treasury?.buildTreasury) return {};
        const out = {};
        for (const l of state.mine) {
            const lid = String(l.league_id || l.id);
            try { out[lid] = C.Treasury.buildTreasury({ graph: state.graph, leagueId: lid, ledger: C.Treasury.getLedger(lid) }); } catch (e) { out[lid] = null; }
        }
        return out;
    }, [state.status, treasuryTick]);
    const bylawAmendments = React.useMemo(() => {
        if (state.status !== 'ready' || !C?.Bylaws?.amendments) return {};
        const out = {};
        for (const l of state.mine) { const lid = String(l.league_id || l.id); try { out[lid] = C.Bylaws.amendments(lid); } catch (e) { out[lid] = []; } }
        return out;
    }, [state.status, ackTick]);

    // ── Manual board: tasks/milestones/events the commissioner adds by hand
    // ── (js/shared/commish-tasks.js). Merged into the Master Calendar's
    // event feed for display only — Genesis/Triage keep reading the
    // auto-derived state.calendar.events untouched, so a hand-added "collect
    // dues" note never masquerades as a Sleeper-sourced readiness signal.
    const taskItems = React.useMemo(() => {
        try { return C?.Tasks?.list ? C.Tasks.list() : []; } catch (e) { return []; }
    }, [tasksTick]);
    const opsCalendar = React.useMemo(() => {
        const auto = (state.status === 'ready' && state.calendar && state.calendar.events) || [];
        if (!C?.Tasks) return { events: auto };
        const leagueNameOf = (lid) => {
            const l = (state.mine || []).find(l => String(l.league_id || l.id) === String(lid));
            return l ? l.name : null;
        };
        const manual = C.Tasks.asEvents(taskItems, { leagueNameOf, nowMs: Date.now() });
        return { events: C.Tasks.mergeSorted(auto, manual) };
    }, [state.status, state.calendar, taskItems]);
    const changeTask = (key, save) => { const result = localSave.run(key, 'ops', save); if (!result.ok || !result.value) return false; setTasksTick(t => t + 1); return true; };
    const onAddTask = input => changeTask('add-task', () => C.Tasks.add(input, { nowMs: Date.now() }));
    const onToggleTask = id => changeTask('toggle-task:' + id, () => C.Tasks.toggleDone(id, { nowMs: Date.now() }));
    const onRemoveTask = id => {
        const saved = changeTask('remove-task:' + id, () => C.Tasks.remove(id));
        if (saved) localSave.resolve(['toggle-task:' + id]);
        return saved;
    };

    const rawQueue = React.useMemo(() => {
        if (state.status !== 'ready' || !C?.Triage?.buildQueue) return null;
        try {
            const built = C.Triage.buildQueue({
                radar: state.radar, renewal: state.renewal, drift: state.drift,
                calendar: state.calendar, conflicts: state.conflicts, genesis,
                treasuries, constitutions: state.constitutions || {}, seats: state.seats,
                graph: state.graph, mine: state.mine, programmes: state.programmes, week: state.week, nowMs: Date.now(),
            });
            return { ...built, items: (built.items || []).map(item => item.kind === 'dues_zero_collected' ? { ...item, hub: 'dues' } : item) };
        } catch (e) { window.wrLog?.('commish.triage', e); return null; }
    }, [state.status, genesis, treasuries, ackTick, genTick, treasuryTick]);

    // The queue the office actually renders: raw findings minus unmanaged
    // leagues, silenced categories, items below the severity floor, and
    // anything the commissioner marked done / skipped / hidden. Counts are
    // recomputed over the survivors so the pills can never disagree with the
    // rows underneath them. `suppressed` is kept so Settings can restore.
    const queue = React.useMemo(() => {
        if (!rawQueue) return null;
        if (!P) return rawQueue;
        const split = P.applyStates(rawQueue.items, {
            states: prefs.states, alerts: prefs.alerts,
            managedIds: managedIdSet, nowMs: Date.now(),
        });
        const visibleIds = new Set(split.visible.map(i => i.id));
        const byCell = {};
        Object.keys(rawQueue.byCell || {}).forEach(k => { byCell[k] = 0; });
        split.visible.forEach(it => {
            (it.leagueIds || []).forEach(lid => {
                const k = lid + ':' + it.domain;
                byCell[k] = (byCell[k] || 0) + 1;
            });
        });
        return {
            ...rawQueue,
            items: split.visible,
            counts: P.countTiers(split.visible),
            byCell,
            suppressed: split.suppressed,
            hiddenByMe: split.suppressed.filter(s => s.state && !['ignored', 'hidden'].includes(s.state)),
            ignored: P.ignoredItems ? P.ignoredItems(rawQueue.items, { states: prefs.states }) : split.suppressed.filter(s => s.state === 'hidden'),
            visibleIds,
        };
    }, [rawQueue, prefs, managedIdSet]);

    const commandKpis = React.useMemo(() => {
        if (state.status !== 'ready') return null;
        const sharedManagers = Object.values(state.graph.people || {}).map(person =>
            (person.leagueIds || []).filter(lid => managedIdSet.has(String(lid))).length);
        const upcoming = (state.calendar.events || []).filter(e => managedIdSet.has(String(e.leagueId)) && e.ts && e.ts >= Date.now()).sort((a, b) => a.ts - b.ts).slice(0, 4);
        const dated = upcoming[0];
        return {
            leagues: managedLeagues.length,
            humans: sharedManagers.filter(count => count > 0).length,
            crossover: sharedManagers.filter(count => count > 1).length,
            openSeats: (state.seats || []).filter(seat => managedIdSet.has(String(seat.leagueId))).length,
            nextDate: dated ? {
                label: new Date(dated.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toUpperCase(),
                sub: dated.leagueName + ' ' + dated.type + ' · in ' + Math.max(0, Math.round((dated.ts - Date.now()) / 86400000)) + 'd',
                ts: dated.ts,
            } : null,
            // The next few dated events after the very next one — a short
            // lookahead strip so "Next date" reads as a runway, not just a
            // single point. Same upcoming/sorted list, just not re-fetched.
            upcoming: upcoming.slice(1).map(e => ({
                label: new Date(e.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }).toUpperCase(),
                leagueName: e.leagueName, type: e.type,
            })),
        };
    }, [state, managedLeagues, managedIdSet]);

    const commandGrid = React.useMemo(() => {
        if (state.status !== 'ready') return null;
        const byCell = (queue && queue.byCell) || {};
        const notYet = (queue && queue.notYet) || {};
        const worst = {};
        ((queue && queue.items) || []).forEach(it => {
            (it.leagueIds || []).forEach(lid => {
                const k = lid + ':' + it.domain;
                const rank = { NOW: 3, SOON: 2, BACKLOG: 1 }[it.tier] || 0;
                if (!worst[k] || rank > worst[k]) worst[k] = rank;
            });
        });
        return {
            leagues: managedLeagues.map(l => {
                const lid = String(l.league_id || l.id);
                const openSeats = (state.seats || []).filter(s => String(s.leagueId) === lid).length;
                return { leagueId: lid, tag: tagFor(l.name), name: l.name, pct: (genesis || []).find(g => g.leagueId === lid)?.pct ?? null, openSeats };
            }),
            domains: DOMAINS,
            cell: (leagueId, domainKey) => {
                const k = leagueId + ':' + domainKey;
                if (notYet[k]) return { n: 0, state: 'NOT_YET' };
                const n = byCell[k] || 0;
                if (!n) return { n: 0, state: 'CLEAR' };
                return { n, state: ({ 3: 'NOW', 2: 'SOON', 1: 'BACKLOG' })[worst[k]] || 'BACKLOG' };
            },
        };
    }, [state.status, queue, genesis]);

    const schedulesBuilt = Object.values(schedules).filter(s => s && s.schedule).length;
    const commandDesks = React.useMemo(() => {
        if (state.status !== 'ready') return null;
        const items = (queue && queue.items) || [];
        const forHub = (hub) => items.filter(it => it.hub === hub);
        const worstSev = (rows) => rows.some(r => r.tier === 'NOW') ? 'bad' : rows.some(r => r.tier === 'SOON') ? 'warn' : null;
        const badge = (hub) => { const rows = forHub(hub).filter(r => r.tier !== 'BACKLOG'); return rows.length ? { n: forHub(hub).length, severity: worstSev(rows) } : null; };
        const reports = (state.programmes || []).filter(p => managedLeagues.some(l => String(l.league_id || l.id) === p.leagueId));
        const ready = reports.filter(p => !p.empty).length;
        const preseason = !!reports.length && reports.every(p => p.reason === 'preseason');
        const incomplete = reports.some(p => p.reason === 'partial');
        const reportStatus = preseason ? 'Preseason' : incomplete ? 'Incomplete scores' : reports.some(p => p.empty) ? 'Some scores unavailable' : '';
        const lowest = [...(genesis || [])].sort((a, b) => a.pct - b.pct)[0];
        const driftN = state.drift.reduce((s, d) => s + ((d.result && d.result.changes) || []).length, 0);
        const duesTotals = Object.values(treasuries || {}).filter(Boolean).reduce((a, t) => ({ paid: a.paid + t.summary.paid, total: a.total + t.summary.total }), { paid: 0, total: 0 });
        const noCon = managedLeagues.filter(l => !(state.constitutions || {})[String(l.league_id || l.id)]).length;
        const avg = (genesis || []).length ? Math.round(genesis.reduce((s, g) => s + g.pct, 0) / genesis.length) : 0;
        return [
            { group: 'Season & Schedule', hub: 'genesis', name: 'Season Setup', badge: badge('genesis'), stat: avg + '%', unit: 'AVG READINESS', status: lowest ? ('Lowest: ' + lowest.leagueName + ' ' + lowest.pct + '% — ' + (lowest.blockers?.[0] || 'blockers open') + '.') : 'Readiness pending.', dormant: false },
            { group: 'Season & Schedule', hub: 'ops', name: 'Calendar & Operations', badge: badge('ops'), stat: String(driftN), unit: 'UNRATIFIED EDITS', status: (state.conflicts.length ? state.conflicts.length + ' calendar conflict' + (state.conflicts.length === 1 ? '' : 's') : 'No collisions') + ' · ' + driftN + ' settings change' + (driftN === 1 ? '' : 's'), dormant: false },
            { group: 'Rules', hub: 'rulelab', name: 'Rule Lab', badge: null, stat: ruleLab.season ? String(ruleLab.season) : '—', unit: 'REPLAY SEASON', status: 'Test a scoring change against a finished season.', dormant: false },
            { group: 'Season & Schedule', hub: 'schedule', name: 'Schedule Builder', badge: null, stat: schedulesBuilt + '/' + managedLeagues.length, unit: 'PLANS BUILT', status: 'Plan the season\u2019s week-by-week matchups \u2014 a tool, not a queue.', dormant: false },
            { group: 'People & Dues', hub: 'people', name: 'People', badge: badge('people'), stat: String(darkCount), unit: 'FLAGGED DARK', status: ((state.renewal?.summary?.atRisk ?? 0) + ' renewals at risk · ' + state.seats.length + ' seat' + (state.seats.length === 1 ? '' : 's') + ' open'), dormant: false },
            { group: 'Rules', hub: 'governance', name: 'Bylaws & Amendments', badge: badge('governance'), stat: (managedLeagues.length - noCon) + '/' + managedLeagues.length, unit: 'CONSTITUTIONS', status: noCon ? ('No constitution on file in ' + noCon + ' of ' + managedLeagues.length + ' leagues.') : 'Constitutions on file.', dormant: false },
            { group: 'People & Dues', hub: 'dues', name: 'Dues', badge: badge('dues'), stat: duesTotals.paid + '/' + duesTotals.total, unit: 'DUES MARKED', status: 'Manage league dues and payment records.', dormant: false },
            { group: 'Reports', hub: 'network', name: 'The Coefficient', badge: badge('network'), stat: ready ? String((state.coefficient?.rows || []).length) : '—', unit: 'MANAGERS RATED', status: reportStatus, dormant: preseason },
            { group: 'Reports', hub: 'programmes', name: 'Weekly Recaps', badge: badge('programmes'), stat: ready + '/' + reports.length, unit: 'LEAGUES READY', status: reportStatus, dormant: preseason },
        ];
    }, [state.status, queue, genesis, treasuries, ruleLab.season, schedulesBuilt]);

    const onGenesisToggle = (leagueId, itemId) => {
        const result = localSave.run('genesis:' + leagueId + ':' + itemId, 'genesis', () => C.Genesis.toggleManual(leagueId, itemId, { nowMs: Date.now() }));
        if (result.ok && result.value) setGenTick(t => t + 1);
        return result.ok && !!result.value;
    };
    const onGenesisOpen = (leagueId, itemId) => {
        const lid = String(leagueId);
        if (!localSave.canLeave() || !leagueById.has(lid)) return false;
        if (itemId === 'draft_scheduled' || itemId === 'deadline_set') {
            window.open('https://sleeper.com/leagues/' + encodeURIComponent(lid), '_blank', 'noopener,noreferrer');
        } else if (itemId === 'rosters_present') return handleEnterLeague(lid);
        else if (itemId === 'all_seats_filled') openHub('people', { leagueId: lid });
        else if (itemId === 'settings_ratified') openHub('ops', { leagueId: lid });
        else if (itemId === 'constitution_on_file') openHub('governance', { leagueId: lid });
        else return false;
        return true;
    };

    // Governance state: treasuries re-read on any bookkeeping change.
    const changeDues = (key, save) => { const result = localSave.run(key, 'dues', save); if (result.ok && result.value) setTreasuryTick(t => t + 1); return result; };
    const onMarkPaid = (lid, uid, paid) => changeDues('paid:' + lid + ':' + uid, () => C.Treasury.markPaid(lid, uid, { paid })).ok;
    const onSetLeagueSafe = (lid, url) => { const result = changeDues('leaguesafe:' + lid, () => C.Treasury.setLeagueSafeUrl(lid, url)); return result.ok ? result.value : null; };
    const onSetSheet = (lid, url) => { const result = changeDues('sheet:' + lid, () => C.Treasury.setSheetUrl(lid, url)); return result.ok ? result.value : null; };
    const onPasteCsv = (lid, text) => {
        try {
            const members = Object.values(state.graph.people).filter(p => p.leagueIds.includes(lid));
            const parsed = C.Treasury.parseDuesCsv(text, members);
            if (!parsed.matched.length) return null;
            const result = changeDues('csv:' + lid, () => C.Treasury.applyCsv(lid, parsed, { nowMs: Date.now() }));
            return result.ok ? { applied: result.value, unmatched: parsed.unmatched } : { error: result.error };
        } catch (e) { return null; }
    };
    const onFetchSheet = async (lid) => {
        const owner = window.App?.AccountStorage?.owner();
        try {
            const url = C.Treasury.getLedger(lid).sheetUrl;
            const text = url ? await C.Treasury.fetchPublishedSheet(url) : null;
            if (!owner || window.App?.AccountStorage?.owner() !== owner) return null;
            return text ? onPasteCsv(lid, text) : null;
        } catch (e) { return null; }
    };
    // Ruling card: one-shot, grounded ONLY in quoted clauses (the context block
    // carries the never-invent instruction) — same idiom as every AI card.
    const onAsk = async (lid, q) => {
        try {
            const con = state.constitutions?.[lid];
            if (!con || !window.AlexVoice?.enhance) return null;
            const ctx = C.Bylaws.buildRulingContext({ clauses: con.clauses, question: q });
            return await window.AlexVoice.enhance({
                type: 'strategy-analysis',
                message: 'Rule on this constitution question in 2-4 sentences, citing clause ids like [art-4]. Follow the INSTRUCTION in the context exactly.',
                context: ctx,
                fallback: null,
                cacheKey: 'commish-ruling:' + lid + ':' + q.toLowerCase().trim(),
            });
        } catch (e) { return null; }
    };

    const refreshDrift = (leagueId) => {
        if (window.App?.AccountSession?.isCurrent?.() === false) return null;
        const league = (state.mine || []).find(item => String(item.league_id || item.id) === leagueId);
        const result = C.Drift?.checkLeague?.(league, { nowMs: Date.now() });
        setState(current => current.status !== 'ready' ? current : {
            ...current, drift: current.drift.map(row => row.leagueId === leagueId ? { ...row, result } : row),
        });
        return result;
    };
    const onRetryDrift = leagueId => localSave.run('drift-check:' + leagueId, 'ops', () => {
        const result = refreshDrift(leagueId);
        if (!result || result.storageError) throw new Error(result?.storageError || 'League settings could not be checked.');
        return true;
    }, { retry: () => onRetryDrift(leagueId), retryLabel: 'Retry drift check' }).ok;
    const onAcknowledge = leagueId => {
        const result = localSave.run('drift-ack:' + leagueId, 'ops', () => {
            // Do not acknowledge unsaved or stale detected changes. A fresh
            // check first persists the currently visible provider snapshot.
            const checked = refreshDrift(leagueId);
            if (!checked || checked.storageError) throw new Error(checked?.storageError || 'League settings could not be checked.');
            if (!C.Bylaws?.recordAmendments || !C.Drift?.acknowledge) throw new Error('The amendment ledger is unavailable.');
            C.Drift.acknowledge(leagueId, {
                nowMs: Date.now(),
                beforeCommit: (group, operationId) => C.Bylaws.recordAmendments(leagueId, group.changes.map(change => ({
                    path: change.path, from: change.from, to: change.to, note: '', source: 'drift_ack', nowMs: group.ackTs,
                })), { operationId }),
            });
            refreshDrift(leagueId);
            return true;
        }, {
            prefix: 'Acknowledgment is incomplete. Amendment history may already be saved; retry finishes without duplicating it. ',
            retry: () => onAcknowledge(leagueId), retryLabel: 'Retry acknowledgment',
        });
        if (result.ok) localSave.resolve(['drift-check:' + leagueId]);
        setAckTick(t => t + 1);
        return result.ok;
    };
    const copyContext = [tab, scopeLeagueId, scheduleActiveId, rlActiveId, ruleLab.season, hasUnanalyzedChanges].join('|');
    if (copyScope.current !== copyContext) { copyScope.current = copyContext; copyRequest.current++; }
    const onCopy = async (text, label = 'Text') => {
        const request = ++copyRequest.current;
        const scope = copyScope.current;
        const opener = copyOpener.current || document.activeElement;
        const owner = window.App?.AccountStorage?.owner?.();
        setCopyFeedback(null);
        const result = await copyCommishText(text, navigator.clipboard?.writeText?.bind(navigator.clipboard));
        if (request !== copyRequest.current || scope !== copyScope.current || window.App?.AccountSession?.isCurrent?.() === false || window.App?.AccountStorage?.owner?.() !== owner) return false;
        setCopyFeedback({ ...result, label, request, opener });
        return result.copied;
    };

    // ── Preference + action mutations ────────────────────────────────
    // Every one of these writes to storage then bumps prefTick; the queue,
    // grid, badges and settings all re-derive from that single signal.
    const bumpPrefs = () => setPrefTick(t => t + 1);
    const savePreference = (key, save, retry) => {
        const result = localSave.run(key, 'settings', () => { save(); return true; }, {
            retryLabel: 'Retry save', retry: retry || (() => savePreference(key, save)),
        });
        if (result.ok) bumpPrefs();
        return result.ok;
    };
    const onToggleLeague = (lid, on) => savePreference('managed:' + lid, () => P.setManaged(lid, on));
    const onToggleDomain = (domain, on) => savePreference('domain:' + domain, () => P.setDomainAlert(domain, on));
    const onSetFloor = tier => savePreference('floor', () => P.setFloor(tier));
    const bumpFollowups = () => setFollowTick(t => t + 1);
    const recordFollowup = (item, type, detail, prefix = '') => {
        const result = localSave.run('activity:' + item.id + ':' + type, 'followups', () => F.record(item, type, detail, { nowMs: Date.now() }), {
            prefix, retryLabel: 'Retry activity save', retry: () => recordFollowup(item, type, detail, prefix),
        });
        if (result.ok) bumpFollowups();
        return result.ok;
    };
    const itemForFollowup = (id) => ((rawQueue && rawQueue.items) || []).find(it => String(it.id) === String(id))
        || P?.stateOf(id)?.item || (actionItem && String(actionItem.id) === String(id) ? actionItem : null)
        || { id, headline: F?.get?.(id)?.headline || 'Commissioner follow-up' };
    const onSaveFollowup = (item, patch) => {
        const result = localSave.run('followup:' + item.id, 'followups', () => F.save(item, patch, { nowMs: Date.now(), recordSaved: true }));
        if (result.ok) bumpFollowups();
        return result.ok && !!result.value;
    };
    const onCopyFollowup = async (item, text) => {
        try { await navigator.clipboard.writeText(text); }
        catch { return { copied: false, error: 'Could not copy. Your draft remains here; try again.' }; }
        const recorded = recordFollowup(item, 'COPIED', 'Message copied for review', 'The message was copied, but its activity entry was not saved. ');
        return { copied: true, recorded };
    };
    const onRemoveFollowup = id => {
        const result = localSave.run('remove-followup:' + id, 'followups', () => F.remove(id));
        if (result.ok && result.value) {
            localSave.resolve(['followup:' + id, ...['OPENED', 'COPIED', 'NAVIGATED', 'DONE', 'SKIPPED', 'HIDDEN', 'IGNORED', 'RESTORED'].map(type => 'activity:' + id + ':' + type)]);
            bumpFollowups();
        }
        return result.ok && !!result.value;
    };
    const changeItemState = (item, type, detail, save) => {
        if (!savePreference('item-state:' + item.id, save, () => changeItemState(item, type, detail, save))) return false;
        localSave.resolve(['DONE', 'SKIPPED', 'HIDDEN', 'IGNORED', 'RESTORED'].map(previous => 'activity:' + item.id + ':' + previous));
        // Queue preferences and activity are separate existing records. Reflect
        // the saved preference immediately; if activity fails, keep the drawer
        // open and offer a retry for that entry without replaying typed notes.
        if (!recordFollowup(item, type, detail, 'The queue state was saved locally, but its activity entry was not saved. ')) return false;
        setActionItem(null);
        return true;
    };
    const onItemDone = item => changeItemState(item, 'DONE', 'Marked done', () => P.markDone(item, { nowMs: Date.now() }));
    const onItemSkip = item => changeItemState(item, 'SKIPPED', 'Snoozed for ' + P.SKIP_DAYS + ' days', () => P.skip(item, { nowMs: Date.now() }));
    const changeAccountIgnore = async (item, state) => {
        if (ignoreBusy.current) return false;
        ignoreBusy.current = true;
        const run = ++ignoreRun.current;
        const owner = window.App?.AccountStorage?.owner?.();
        const initiatingDrawer = actionItemRef.current;
        setIgnoreIntent({ item, state, status: 'saving' });
        let confirmed = false;
        try {
            const pending = C?.IgnoreSync?.snapshot?.().pending;
            confirmed = pending?.uncertain && pending.taskId === item.id && pending.state === state
                ? await C.IgnoreSync.retryPending()
                : await C?.IgnoreSync?.change?.(item, state);
        }
        catch { /* The module's error state or the fallback below keeps retry visible. */ }
        finally { ignoreBusy.current = false; }
        if (run !== ignoreRun.current || window.App?.AccountSession?.isCurrent?.() === false || window.App?.AccountStorage?.owner?.() !== owner) return false;
        if (confirmed !== true) {
            setIgnoreIntent({ item, state, status: 'failed', message: C?.IgnoreSync?.snapshot?.().error || 'This task choice has not synced. Check your connection, then retry.' });
            return false;
        }
        setIgnoreIntent(null);
        bumpPrefs();
        const type = state === 'ignored' ? 'IGNORED' : 'RESTORED';
        localSave.resolve(['DONE', 'SKIPPED', 'HIDDEN', 'IGNORED', 'RESTORED'].map(previous => 'activity:' + item.id + ':' + previous));
        if (!recordFollowup(item, type, state === 'ignored' ? 'Ignored on your account until restored' : 'Restored on your account', 'The task choice synced to your account, but its local activity entry was not saved. ')) return false;
        if (initiatingDrawer?.id === item.id && actionItemRef.current === initiatingDrawer) setActionItem(null);
        return true;
    };
    const onItemIgnore = item => changeAccountIgnore(item, 'ignored');
    const onItemRestore = id => {
        const item = itemForFollowup(id), state = P?.stateOf(id);
        return state && ['ignored', 'hidden'].includes(state.state)
            ? changeAccountIgnore(item, 'restored')
            : changeItemState(item, 'RESTORED', 'Restored to Command', () => P.restore(id));
    };
    // Opening a draft does not imply sending or publishing its contents.
    const onQueueItem = item => { if (ignoreBusy.current) return; setActionItem(item); recordFollowup(item, 'OPENED', 'Action drawer opened'); };
    const onActionOpen = item => {
        if (!recordFollowup(item, 'NAVIGATED', item.action?.label || 'Opened desk')) return false;
        if (!localSave.canLeave()) return false;
        setActionItem(null); openHub(item.hub, { leagueId: (item.leagueIds || [])[0] || null });
        return true;
    };
    const onExportAll = () => {
        if (!window.wrExport || state.status !== 'ready') return;
        (state.programmes || []).forEach(p => {
            if (p && !p.empty) {
                const el = document.getElementById('wr-programme-' + p.leagueId);
                if (el) window.wrExport.capture(el, 'programme-' + (p.leagueName || p.leagueId).replace(/\W+/g, '-').toLowerCase());
            }
        });
    };

    // ── Navigation ───────────────────────────────────────────────────
    // Seven desks in three named groups. The horizontal rail is gone: seven
    // items scrolled out of view in a strip, and a commissioner moving between
    // desks wants the whole map visible. The sidebar carries the same group
    // vocabulary as the Command view's desk cards, so the two teach each other.
    const HUB_GROUPS = [
        { name: 'Season & Schedule', hubs: [['genesis', 'Season Setup'], ['schedule', 'Schedule Builder'], ['ops', 'Calendar & Operations']] },
        { name: 'Rules', hubs: [['rulelab', 'Rule Lab'], ['governance', 'Bylaws & Amendments']] },
        { name: 'People & Dues', hubs: [['people', 'People'], ['dues', 'Dues']] },
        { name: 'Reports', hubs: [['programmes', 'Weekly Recaps'], ['network', 'The Coefficient']] },
    ];
    const preseasonReports = !!state.programmes?.length && state.programmes.every(p => p.reason === 'preseason');
    const sidebarGroups = HUB_GROUPS.map(g => ({
        name: g.name,
        dormant: g.name === 'Reports' && preseasonReports,
        hubs: g.hubs.map(([hub, name]) => ({ hub, name, dormant: g.name === 'Reports' && preseasonReports })),
    }));
    const activeWorkspace = sidebarGroups.find(g => g.hubs.some(h => h.hub === tab));
    const commandScope = tab === 'command' ? queueFilter.leagueId : tab === 'schedule' ? scheduleActiveId : tab === 'rulelab' ? rlLeagueId : scopeLeagueId;
    const scopeName = (state.mine || []).find(l => String(l.league_id || l.id) === String(commandScope))?.name;
    const hubCounts = React.useMemo(() => {
        const out = {};
        ((queue && queue.items) || []).forEach(it => {
            if (it.tier === 'BACKLOG') return;
            out[it.hub] = (out[it.hub] || 0) + 1;
        });
        return out;
    }, [queue]);

    // The app paints a fixed 0.05-opacity logo watermark on body::before at
    // z-index 0 (index.html:479). Any surface that doesn't paint its own
    // background lets it bleed through — which is exactly what the office was
    // doing. Own the full viewport with an opaque page-bg and sit above it.
    // The app paints a fixed 0.05-opacity logo watermark on body::before at
    // z-index 0 (index.html:479). Any surface that doesn't paint its own
    // background lets it bleed through. Own the viewport, define the CO_*
    // ladder here so every descendant resolves real colors, and isolate so no
    // ancestor blend mode can reach in.
    const shell = (children) => (
        // The office mounts as a standalone full-page surface (app.js commishMode
        // branch returns it in place of the normal <header className="header">
        // shell that every other view gets for free), so it has to carve out its
        // own safe-area-inset-top — without it, the header row sits under the iOS
        // status bar/notch on phone and its buttons become untappable.
        <div className="co-office" onClickCapture={event => { const control = event.target.closest?.('button, a, input, textarea'); if (control) copyOpener.current = control; }} style={{ ...CO_TOKENS, position: 'relative', zIndex: 1, background: 'var(--co-page)', isolation: 'isolate', minHeight: '100vh', paddingTop: 'var(--sat, env(safe-area-inset-top, 0px))' }}>
        {compactNavigation && navOpen && window.WrCommishSidebar ? (
            <window.WrCommishSidebar
                groups={sidebarGroups} active={tab} counts={hubCounts}
                onSelect={openHub} onOpenSettings={() => openHub('settings')}
                managedCount={managedLeagues.length} leagueCount={(state.mine || []).length}
                phone open onClose={() => setNavOpen(false)}
            />
        ) : null}
        {actionItem && window.WrCommishActionPanel ? (
            <window.WrCommishActionPanel
                key={actionItem.id + ':' + localSave.reset}
                saveFailure={localSave.failure}
                onDismissFailure={() => { if (localSave.failure) localSave.resolve([localSave.failure.key]); }}
                onDiscard={() => localSave.resolve(['followup:' + actionItem.id])}
                item={actionItem} state={P ? P.activeStateOf(actionItem, { nowMs: Date.now() }) : null} followup={actionFollowup}
                skipDays={(P && P.SKIP_DAYS) || 7}
                onOpen={() => onActionOpen(actionItem)}
                onDone={() => onItemDone(actionItem)}
                onSkip={() => onItemSkip(actionItem)}
                onIgnore={() => onItemIgnore(actionItem)}
                onRestore={() => onItemRestore(actionItem.id)}
                taskSync={ignoreIntent?.item.id === actionItem.id ? ignoreIntent : null}
                onRetrySync={() => ignoreIntent ? changeAccountIgnore(ignoreIntent.item, ignoreIntent.state) : false}
                onSaveFollowup={(patch) => onSaveFollowup(actionItem, patch)}
                onCopyMessage={(text) => onCopyFollowup(actionItem, text)}
                onClose={() => { if (localSave.canLeave()) setActionItem(null); }}
            />
        ) : null}
        <CommishCopyFeedback feedback={copyFeedback?.request === copyRequest.current ? copyFeedback : null} onClose={() => setCopyFeedback(null)} />
        <style>{`
            .co-office { font-family: var(--font-body); -webkit-font-smoothing: antialiased; }
            .co-office-frame { max-width: 1320px; margin: 0 auto; padding: 28px 28px 64px; }
            .co-office-header { display: flex; align-items: center; justify-content: space-between; gap: 24px; margin-bottom: 30px; }
            .co-office-heading { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
            .co-office-title { margin: 6px 0 0; font-size: clamp(24px, 2.2vw, 32px); line-height: 1.2; font-weight: 650; letter-spacing: -.035em; }
            .co-office-eyebrow { font-size: 12px; font-weight: 600; letter-spacing: .05em; color: var(--co-muted); }
            .co-office-meta { margin-top: 10px; color: var(--co-muted); font-size: 13px; line-height: 1.5; }
            .co-office-back { border: 1px solid var(--co-line); border-radius: 999px; padding: 10px 16px; min-height: 44px; background: transparent; color: var(--silver); cursor: pointer; font: 600 13px var(--font-body); white-space: nowrap; }
            .co-office :is(button, input, select, textarea) { font-family: var(--font-body); }
            .co-office button { text-transform: none !important; }
            .co-office :is(button, summary, input, select, textarea, [role=button]):focus-visible { outline: 2px solid var(--co-accent) !important; outline-offset: 3px; }
            .co-office button:disabled { cursor: default; }
            .co-copy-confirmation { position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom, 0px)); z-index: 90; display: flex; align-items: center; gap: 16px; max-width: calc(100vw - 32px); padding: 12px 16px; border: 1px solid var(--co-accent-line); border-radius: var(--card-radius-sm); background: var(--co-surface-2); color: var(--white); font-size: 16px; box-shadow: 0 8px 32px #0006; }
            .co-copy-confirmation button, .co-copy-dialog button { min-height: 44px; padding: 8px 14px; border: 1px solid var(--co-accent-line); border-radius: var(--card-radius-xs); background: var(--co-accent-fill); color: var(--white); font: inherit; cursor: pointer; }
            .co-copy-dialog { box-sizing: border-box; width: min(680px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); padding: 20px; border: 1px solid var(--co-line); border-radius: var(--card-radius); background: var(--co-surface); color: var(--white); font-size: 16px; }
            .co-copy-dialog::backdrop { background: #0009; }
            .co-copy-dialog h2 { font-size: 22px; margin: 0 0 12px; }
            .co-copy-dialog p { line-height: 1.5; }
            .co-copy-dialog label { display: block; margin-bottom: 8px; }
            .co-copy-dialog textarea { box-sizing: border-box; width: 100%; height: min(340px, 45dvh); padding: 12px; border: 1px solid var(--co-line); border-radius: var(--card-radius-xs); background: var(--co-well); color: var(--white); font: 16px/1.5 var(--font-body); resize: vertical; }
            .co-copy-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
            .co-workspace-trigger { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; margin-bottom: 22px; min-height: 48px; padding: 12px 16px; cursor: pointer; background: var(--co-surface); border: 1px solid var(--co-line); border-radius: var(--card-radius-sm); color: var(--white); font: 600 14px var(--font-body); }
            .co-view-switcher { display: flex; flex-wrap: wrap; gap: 4px; width: fit-content; max-width: 100%; padding: 4px; margin-bottom: 22px; background: var(--co-well); border: 1px solid var(--co-line); border-radius: var(--card-radius-sm); }
            .co-view-switcher button { min-height: 40px; padding: 9px 14px; border: 0; border-radius: var(--card-radius-xs); background: transparent; color: var(--co-muted); font: 500 13px var(--font-body); cursor: pointer; }
            .co-view-switcher button[aria-current=page] { background: var(--co-surface-2); color: var(--white); }
            .co-office .co-disclosure { padding: 10px 16px; }
            .co-office .co-disclosure > summary { font-weight: 500; }
            .co-priority-filters, .co-league-filters { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
            .co-filter-label { font-size: 12px; color: var(--co-muted); min-width: 42px; }
            .co-workspace-dialog { font-family: var(--font-body); }
            @media (max-width: 767px) {
                .co-office-frame { padding: 24px 16px calc(36px + env(safe-area-inset-bottom, 0px)); }
                .co-office-header { position: relative; align-items: flex-start; gap: 10px; margin-bottom: 22px; }
                .co-office-header > div { width: 100%; }
                .co-office-heading { gap: 8px; }
                .co-office-title { font-size: 26px; margin-top: 12px; }
                .co-office-back { position: absolute; right: 0; top: -10px; padding: 10px 12px; white-space: nowrap !important; }
                .co-office-eyebrow { font-size: 11px; }
                .co-office-meta { font-size: 13px; }
                .co-view-switcher { width: 100%; box-sizing: border-box; }
                .co-view-switcher button { flex: 1; }
                .co-priority-filters, .co-league-filters { width: 100%; }
                .co-priority-filters button { flex: 1; justify-content: center; padding: 0 7px !important; }
                .co-priority-filters .co-filter-label { display: none; }
                .co-office .co-command { gap: 20px !important; }
            }
            @media (max-width: 359px) { .co-priority-filters button { gap: 4px !important; } .co-priority-filters button span { font-size: 13px !important; white-space: nowrap; overflow-wrap: normal; } }
            @media (prefers-reduced-motion: reduce) { .co-office * { scroll-behavior: auto !important; transition: none !important; } }
        `}</style>
        <div className="co-office-frame">
            <header className="co-office-header">
                <div className="co-office-heading">

                    <div><h1 className="co-office-title">Commissioner's Office</h1></div>
                </div>
                {state.status === 'ready' && <div className="co-office-context">

                    <span>{scopeName || (state.mine.length === 1 ? state.mine[0].name : managedLeagues.length + ' managed leagues')}</span>
                </div>}
                <button type="button" className="co-office-back" onClick={onBack}>‹ Hub</button>
            </header>
            <div className="co-office-notices">
            {(sessionOwner || ignoreIntent || (ignoreSync?.phase !== 'auth-required' && ignoreSync?.errorCode !== 'AUTH_REQUIRED')) && <CommishIgnoreSyncStatus sync={ignoreSync} intent={ignoreIntent}
                onRefresh={() => C?.IgnoreSync?.refresh?.()}
                onRetry={() => ignoreIntent ? changeAccountIgnore(ignoreIntent.item, ignoreIntent.state) : false} />}
            <CommishSessionNotice />
            {localSave.failure && <div role="alert" data-testid="commish-save-error" style={{ padding: 14, marginBottom: 16, background: 'var(--co-fill-bad)', border: `1px solid ${LINE}`, fontSize: '16px', lineHeight: 1.5 }}><strong>Change not saved</strong><div>{localSave.failure.message} Your inputs remain here. Retry the action, or discard the unsaved inputs before leaving.</div><div className="co-recovery-actions">{localSave.failure.retry && <button type="button" onClick={localSave.failure.retry}>{localSave.failure.retryLabel || 'Retry save'}</button>}<button type="button" onClick={localSave.discard}>Discard unsaved inputs</button></div></div>}
            {state.status === 'ready' && state.mine.some(l => state.activityByLeague?.[String(l.league_id || l.id)]?.status !== 'fresh') ? (
                <div className="co-activity-notice" data-testid="commish-activity-warning" role="status" style={{ padding: 14, marginBottom: 16, background: 'var(--co-fill-warn)', border: `1px solid ${LINE}`, borderRadius: 12, fontSize: '16px', lineHeight: 1.5 }}>
                    <strong>Activity data is incomplete</strong>
                    <div>Manager inactivity checks are paused for {state.mine.filter(l => state.activityByLeague?.[String(l.league_id || l.id)]?.status !== 'fresh').map(l => l.name).join(', ')}. Roster checks remain available.</div>
                    <button type="button" onClick={onRetryActivity} style={{ marginTop: 8, minHeight: 44 }}>Retry activity</button>
                </div>
            ) : null}
            </div>
            {state.status === 'ready' ? (
                <div className="co-office-layout">
                    {!compactNavigation && window.WrCommishSidebar ? (
                        <div className="co-office-rail">
                            <window.WrCommishSidebar
                                groups={sidebarGroups} active={tab} counts={hubCounts}
                                onSelect={openHub} onOpenSettings={() => openHub('settings')}
                                managedCount={managedLeagues.length} leagueCount={state.mine.length}
                                phone={false}
                            />
                        </div>
                    ) : null}
                    <div style={{ flex: 1, minWidth: 0 }}>
                        {compactNavigation ? (
                            <button className="co-workspace-trigger" aria-haspopup="dialog" aria-expanded={navOpen} onClick={() => setNavOpen(true)}>
                                <span>Workspaces</span><span style={{ color: MUTED, fontWeight: 400 }}>{activeWorkspace?.name || (tab === 'settings' ? 'Settings' : 'Overview')} <span aria-hidden="true">⌄</span></span>
                            </button>
                        ) : null}
                        {activeWorkspace && (compactNavigation || activeWorkspace.name !== 'Reports') && <nav className="co-view-switcher" aria-label={activeWorkspace.name + ' views'}>
                            {activeWorkspace.hubs.map(h => <button key={h.hub} type="button" aria-current={tab === h.hub ? 'page' : undefined} onClick={() => openHub(h.hub, scopeLeagueId)}>{h.name}</button>)}
                        </nav>}
                        {scopeLeagueId ? (
                            <button onClick={() => setScopeLeagueId(null)}
                                style={{ marginBottom: '12px', padding: '6px 11px', cursor: 'pointer', background: 'var(--co-accent-fill)', border: `1px solid var(--co-accent-line)`, borderRadius: 'var(--card-radius-sm, 8px)', color: ACCENT, fontFamily: MONO, fontSize: 'var(--co-readable-small, 0.6875rem)', fontWeight: 700, letterSpacing: '0.08em' }}>
                                {(state.mine || []).find(l => String(l.league_id || l.id) === scopeLeagueId)?.name || 'SCOPED'} ✕
                            </button>
                        ) : null}
                        {children}
                    </div>
                </div>
            ) : children}
            {/* The command panel prints its own provenance footer; only add one
                here for the hub views, so the two never stack. */}
            {tab !== 'command' ? (
                <div style={{ marginTop: '24px', fontFamily: MONO, fontSize: 'var(--co-readable-small, 0.6875rem)', fontWeight: 400, lineHeight: 1.6, color: MUTED }}>
                    Plans stay in this browser. Apply league changes on Sleeper.
                </div>
            ) : null}
        </div>
        </div>
    );

    if (state.status === 'idle' || state.status === 'loading') {
        return shell(<div style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '18px', color: TEXT, fontFamily: MONO, fontSize: 'var(--co-readable-body, 0.78rem)' }}>{state.step || 'Loading…'}</div>);
    }
    if (state.status === 'none') {
        return shell(<div style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '18px', color: TEXT, fontSize: 'var(--co-readable-body, 0.82rem)', lineHeight: 1.6 }}>No commissioner leagues found. Connect a Sleeper account with commissioner access to open your league tools.</div>);
    }
    if (state.status === 'error' || state.status === 'unavailable') {
        return shell(<div style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '18px', color: TEXT, fontSize: 'var(--co-readable-body, 0.82rem)' }}>The office couldn't load — league data was unavailable. Try again from the hub.</div>);
    }

    const Net = window.WrCommishCoefficientPanel, Prog = window.WrCommishProgrammePanel;
    const People = window.WrCommishPeoplePanel, Ops = window.WrCommishOpsPanel;
    const missing = (name) => <div style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '16px', color: TEXT, fontSize: 'var(--co-readable-body, 0.78rem)', fontFamily: MONO }}>{name} module not loaded.</div>;

    return shell(
        <React.Fragment>
            <div className="co-desk-content" data-desk={tab} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {tab !== 'command' && (compactNavigation || activeWorkspace?.name !== 'Reports') && <div className="co-desk-breadcrumb"><button type="button" onClick={() => openHub('command')}>Overview</button></div>}
                {tab === 'command' ? (window.WrCommishCommandPanel ? (
                    <window.WrCommishCommandPanel
                        queue={queue} kpis={commandKpis} grid={commandGrid} desks={commandDesks}
                        onOpenHub={openHub} returnLeagueId={previousView?.returnLeagueId} onFilter={setQueueFilter} filter={queueFilter} phone={isPhone} narrowGrid={narrowGrid}
                        onSelectItem={onQueueItem} onEnterLeague={handleEnterLeague}
                    />
                ) : missing('Command')) : null}
                {tab === 'settings' ? (window.WrCommishSettingsPanel ? (
                    <window.WrCommishSettingsPanel
                        leagues={state.mine}
                        isManaged={(lid) => (P ? P.isManaged(lid) : true)}
                        onToggleLeague={onToggleLeague}
                        alerts={prefs.alerts}
                        onToggleDomain={onToggleDomain}
                        onSetFloor={onSetFloor}
                        domainLabels={DOMAIN_ALERT_LABELS}
                        suppressed={(queue && queue.hiddenByMe) || []}
                        ignored={(queue && queue.ignored) || []}
                        onRestore={onItemRestore}
                        onSyncChoice={onItemIgnore}
                        taskSync={ignoreIntent}
                        followups={followups}
                        onRemoveFollowup={onRemoveFollowup}
                    />
                ) : missing('Settings')) : null}
                {tab === 'network' ? (Net ? <Net coefficient={state.coefficient} graph={state.graph} /> : missing('Coefficient')) : null}
                {tab === 'people' ? (People ? <People phone={isPhone} radar={state.radar} seats={state.seats} benches={state.benches} prospectuses={state.prospectuses} folders={state.folders} onCopy={onCopy} /> : missing('People desk')) : null}
                {tab === 'people' && state.renewal && window.WrCommishRenewalPanel ? (isPhone ? <details className="co-disclosure"><summary>Renewal forecast</summary><window.WrCommishRenewalPanel forecast={state.renewal} /></details> : <window.WrCommishRenewalPanel forecast={state.renewal} />) : null}
                {tab === 'ops' ? (Ops ? <Ops key={'ops:' + localSave.reset} drift={state.drift} calendar={opsCalendar} conflicts={state.conflicts}
                    leagues={(state.mine || []).map(l => ({ id: String(l.league_id || l.id), name: l.name }))}
                    onAcknowledge={onAcknowledge} onRetryDrift={onRetryDrift} onAddTask={onAddTask} onToggleTask={onToggleTask} onRemoveTask={onRemoveTask}
                    ackTick={ackTick} /> : missing('Ops desk')) : null}
                {tab === 'programmes' ? (Prog ? <Prog programmes={state.programmes} onExportAll={onExportAll} onRetry={onRetryActivity} /> : missing('Programme rack')) : null}
                {tab === 'rulelab' ? (window.WrCommishRuleLabPanel ? (
                    <window.WrCommishRuleLabPanel
                        key={'rulelab:' + localSave.reset}
                        phone={isPhone}
                        status={ruleLab.status === 'ready' ? 'ready' : ruleLab.status}
                        seasonUsed={ruleLab.season}
                        seasons={ruleLab.seasons || []}
                        onSeason={onRlSeason}
                        proposal={proposal}
                        onProposalChange={onProposalChange}
                        onProposalStage={onProposalStage}
                        rosterProposal={rosterProposal}
                        onRosterProposalChange={onRosterProposalChange}
                        onReset={onResetProposal}
                        onAnalyze={onAnalyzeProposal}
                        hasUnanalyzedChanges={hasUnanalyzedChanges}
                        onRetryReplay={onRetryRuleLab}
                        results={ruleLabResults}
                        presets={(C?.RuleLab && C.RuleLab.PRESETS) || []}
                        baselineScoring={rlBaselineScoring}
                        editorKeys={rlEditorKeys}
                        leagues={(state.mine || []).map(l => ({ id: String(l.league_id || l.id), name: l.name }))}
                        selectedLeagueId={rlActiveId}
                        onSelectLeague={(id) => { if (localSave.canLeave()) { setRlLeagueId(id); setSweepState(null); } }}
                        currentSlotsByLeague={rlCurrentSlots}
                        sweepResult={sweepState}
                        onSweep={onSweep}
                        sweepBusy={sweepBusy}
                        saved={savedProposals}
                        savedNotice={proposalSaveNotice}
                        savedError={proposalRead.error}
                        canRecoverSaved={proposalRead.canRecover}
                        hasRecoveryCopy={proposalCopies.length > 0}
                        onRecoverSaved={onRecoverProposals}
                        onExportRecovery={onExportProposalRecovery}
                        onSaveProposal={onSaveProposal}
                        onLoadProposal={onLoadProposal}
                        onDeleteProposal={onDeleteProposal}
                        onRatify={onRatifyProposal}
                        onCopyBallot={onCopyBallot}
                        onExportBallot={onExportBallot}
                    />
                ) : missing('Rule Lab')) : null}
                {tab === 'schedule' ? (window.WrCommishSchedulePanel ? (
                    // currentWeek: Number(state.week) || 0, matching onScheduleSyncActuals's
                    // own nowWeek guard exactly — || null looked equivalent but treats a
                    // real week 0 (preseason) the same as "unknown," which un-disabled the
                    // sync button for the one case this prop exists to disable.
                    <window.WrCommishSchedulePanel
                        leagues={(state.mine || []).map(l => ({ id: String(l.league_id || l.id), name: l.name }))}
                        selectedLeagueId={scheduleActiveId}
                        onSelectLeague={id => { if (localSave.canLeave()) { schedulePlans.setScope(String(id)); setScheduleLeagueId(String(id)); } }}
                        saveState={(schedules[scheduleActiveId] || {}).saveState || 'idle'}
                        saveError={(schedules[scheduleActiveId] || {}).saveError}
                        recoverySaved={!!(schedules[scheduleActiveId] || {}).recoverySaved}
                        onRetrySave={() => schedulePlans.save(scheduleActiveId)}
                        teams={(schedules[scheduleActiveId] || {}).teams || []}
                        weeksConfig={(schedules[scheduleActiveId] || {}).config}
                        onWeeksConfigChange={onScheduleWeeksConfigChange}
                        schedule={(schedules[scheduleActiveId] || {}).schedule || null}
                        validation={scheduleValidation}
                        onGenerate={onScheduleGenerate}
                        currentWeek={Number(state.week) || 0}
                        onSyncActuals={onScheduleSyncActuals}
                        actualsStatus={(schedules[scheduleActiveId] || {}).actualsStatus || 'idle'}
                        actualsSynced={(schedules[scheduleActiveId] || {}).actualsSynced || 0}
                        onForcePairing={onScheduleForcePairing}
                        onCopyText={onScheduleCopyText}
                        onCopyCSV={onScheduleCopyCSV}
                        mode={(schedules[scheduleActiveId] || {}).mode || 'simple'}
                        onModeChange={onScheduleModeChange}
                        seasonYear={(schedules[scheduleActiveId] || {}).seasonYear}
                        onSeasonYearChange={onScheduleSeasonYearChange}
                        nflMeta={(schedules[scheduleActiveId] || {}).nflMeta || null}
                        priorStandingsStatus={(schedules[scheduleActiveId] || {}).priorStandingsStatus || 'idle'}
                        priorStandingsFallback={(schedules[scheduleActiveId] || {}).priorStandingsFallback || []}
                        onFlex={onScheduleFlex}
                        flexStatus={(schedules[scheduleActiveId] || {}).flexStatus || 'idle'}
                        flexNotes={(schedules[scheduleActiveId] || {}).flexNotes || null}
                    />
                ) : missing('Schedule Builder')) : null}
                {tab === 'genesis' ? (window.WrCommishGenesisPanel ? (
                    genesis ? <window.WrCommishGenesisPanel readiness={genesis} onToggle={onGenesisToggle} onOpen={onGenesisOpen} /> : missing('Season Setup')
                ) : missing('Season Setup')) : null}
                {(tab === 'governance' || tab === 'dues') ? (window.WrCommishGovernancePanel ? (
                    <window.WrCommishGovernancePanel
                        key={tab + ':' + localSave.reset} section={tab === 'dues' ? 'dues' : 'bylaws'}
                        leagues={state.mine} graph={state.graph} selectedLeagueId={scopeLeagueId}
                        constitutions={state.constitutions || {}} amendments={bylawAmendments} treasuries={treasuries}
                        onMarkPaid={onMarkPaid} onSetLeagueSafe={onSetLeagueSafe} onSetSheet={onSetSheet}
                        onFetchSheet={onFetchSheet} onPasteCsv={onPasteCsv} onAsk={onAsk}
                    />
                ) : missing('Bylaws & Dues')) : null}
            </div>
        </React.Fragment>
    );
}

async function copyCommishText(text, writer) {
    const value = String(text ?? '');
    try {
        if (typeof writer !== 'function') throw new Error('Clipboard unavailable');
        await writer(value);
        return { copied: true, text: value };
    } catch {
        return { copied: false, text: value, error: 'Your browser could not copy this text. Select it below and copy it manually.' };
    }
}

function CommishIgnoreSyncStatus({ sync, intent, onRefresh, onRetry }) {
    const needsLogin = sync?.phase === 'auth-required' || sync?.errorCode === 'AUTH_REQUIRED';
    const busy = ['checking', 'loading', 'saving'].includes(sync?.phase) || intent?.status === 'saving';
    const failed = intent?.status === 'failed' || ['error', 'auth-required', 'unavailable'].includes(sync?.phase);
    const message = (sync?.phase === 'auth-required' || sync?.errorCode === 'AUTH_REQUIRED') ? 'Your Dynasty HQ session is required to sync ignored tasks.'
        : intent?.status === 'saving' ? 'Saving task choice…'
        : intent?.status === 'failed' ? intent.message
            : sync?.phase === 'ready' ? 'Changes appear on other signed-in devices when you reopen Dynasty HQ.'
                : sync?.error || 'Checking ignored tasks on your account…';
    const button = { minHeight: '44px', padding: '8px 12px', borderRadius: 'var(--card-radius-sm)', border: '1px solid var(--co-line)', color: 'var(--co-accent)', background: 'transparent', cursor: 'pointer' };
    if (sync?.phase === 'ready' && !busy && !failed && !sync.cacheError) {
        return <details className="co-sync-ready" data-testid="commish-ignore-sync" data-phase="ready">
            <summary>Ignored tasks synced</summary><p>{message}</p>
        </details>;
    }
    return <div className="co-sync-notice" data-testid="commish-ignore-sync" data-phase={sync?.phase || 'unavailable'} role={failed ? 'alert' : 'status'} style={{ marginBottom: 16, padding: '12px 14px', border: '1px solid var(--co-line)', borderRadius: 'var(--card-radius-sm)', color: 'var(--white)', fontSize: 14, lineHeight: 1.5, overflowWrap: 'anywhere' }}>
        <div>{message}</div>
        {sync?.cacheError && <div>{sync.cacheError}{sync.phase === 'ready' && !sync.pending ? ' Your confirmed account choice is saved online.' : ''}</div>}
        {failed && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {!needsLogin && intent?.status === 'failed' && <button type="button" style={button} disabled={busy} onClick={onRetry}>Retry task sync</button>}
            {!needsLogin && intent?.status !== 'failed' && <button type="button" style={button} disabled={busy} onClick={onRefresh}>Retry sync</button>}
            {(sync?.phase === 'auth-required' || sync?.errorCode === 'AUTH_REQUIRED') && <a style={button} href={(window.location?.pathname?.includes('/dist-preview/') ? '../' : '') + (window.WR?.EntryIntent?.withReturn('login.html?reauth=1') || 'login.html')}>Sign in to sync tasks</a>}
        </div>}
    </div>;
}

function CommishCopyFeedback({ feedback, onClose }) {
    const dialog = React.useRef(null), text = React.useRef(null);
    React.useEffect(() => {
        if (!feedback || feedback.copied || !dialog.current) return undefined;
        const opener = feedback.opener || document.activeElement, node = dialog.current;
        node.showModal();
        text.current?.focus(); text.current?.select();
        return () => { node.close(); if (opener?.isConnected && !['BODY', 'HTML'].includes(opener.tagName)) opener.focus(); else document.querySelector('.co-office button:not([disabled])')?.focus(); };
    }, [feedback]);
    if (!feedback) return null;
    if (feedback.copied) return <div className="co-copy-confirmation" role="status" data-testid="commish-copy-success">
        <span>{feedback.label} copied.</span><button type="button" onClick={onClose} aria-label="Dismiss copy confirmation">Close</button>
    </div>;
    return <dialog ref={dialog} className="co-copy-dialog" aria-labelledby="co-copy-heading"
        onCancel={event => { event.preventDefault(); onClose(); }}
        onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
        <h2 id="co-copy-heading">Copy manually</h2>
        <p>{feedback.error}</p>
        <label htmlFor="co-copy-text">{feedback.label}</label>
        <textarea ref={text} id="co-copy-text" readOnly value={feedback.text} />
        <div className="co-copy-actions"><button type="button" onClick={() => { text.current?.focus(); text.current?.select(); }}>Select all text</button>
            <button type="button" onClick={onClose}>Close</button></div>
    </dialog>;
}

function CommishSessionNotice() {
    if (window.App?.AccountStorage?.owner?.()) return null;
    return <div className="co-access-notice" data-testid="commish-session-warning" role="status" style={{ padding: 14, marginBottom: 16, background: 'var(--co-fill-warn)', border: '1px solid var(--co-line)', borderRadius: 12, fontSize: '16px', lineHeight: 1.5 }}>
        <strong>View-only Sleeper connection</strong>
        <div>Saving tasks, schedules, dues and private plans requires a Dynasty HQ account.</div>
        <a href={(window.location?.pathname?.includes('/dist-preview/') ? '../' : '') + (window.WR?.EntryIntent?.withReturn('login.html?reauth=1') || 'login.html')} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, marginTop: 8 }}>Sign in to save plans</a>
    </div>;
}

window.CommissionerOffice = CommissionerOffice;
