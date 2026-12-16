// ══════════════════════════════════════════════════════════════════
// js/tabs/flash-brief.js — IntelligenceBriefWidget + FieldNotesWidget
// These are dashboard widget components, consumed by DashboardPanel
// in js/tabs/dashboard.js via window.IntelligenceBriefWidget /
// window.FieldNotesWidget. The old FlashBriefPanel 2×2 tab was
// removed — ticker/standings now render only from dashboard.js.
// ══════════════════════════════════════════════════════════════════

function ordinal(n) { const s = ['th','st','nd','rd']; const v = n % 100; return n + (s[(v-20)%10] || s[v] || s[0]); }

// Phone tier (≤767, plan Phase 2 item 11 wave 1): the xl brief splits into
// two ~160px columns at 375 (prose | 2×2 action grid) and the xxl KPI /
// position strips cut ~343px of content into 6–8 cells of ~40-50px. Stack
// the xl split and re-wrap the strips to 3×2 / 4×2. Injected once at load;
// !important beats the inline grid styles. ≥768 (tablet/desktop) unchanged.
(function injectBriefPhoneCss() {
    if (typeof document === 'undefined' || document.getElementById('wr-brief-phone-css')) return;
    const st = document.createElement('style');
    st.id = 'wr-brief-phone-css';
    st.textContent = '@media(max-width:767px){' +
        '.wr-ib-xl-body{grid-template-columns:minmax(0,1fr) !important;}' +
        '.wr-ib-xl-actions{grid-template-columns:minmax(0,1fr) !important;}' +
        '.wr-ib-kpi-strip{grid-template-columns:repeat(3,1fr) !important;}' +
        '.wr-ib-pos-strip{grid-template-columns:repeat(4,1fr) !important;}' +
        '}';
    document.head.appendChild(st);
})();

// The four tier-message keys (elite/contender/crossroads/rebuilding) are
// POOLS — AlexVoice.pick chooses one per league+week seed, so the read is
// stable across re-renders but the phrasing rolls when the week does.
// Greeting/waiver/trade/draft/rank stay single-variant by design (owner
// call, de-busying plan Q4 — wider seeding waits for the hybrid-AI voice).
// One canonical Alex voice (owner ruling 2026-07-08): the 7-preset
// BRIEF_PERSONALITY table (selected via wr_alex_style / GM alexPersonality
// through GM_VOICE_TO_BRIEF) is retired — this is the single voice for
// everyone. Stored wr_alex_style / strategy alexPersonality values are
// ignored here: tolerated, never migrated.
const BRIEF_VOICE = {
    greeting: (t, name) => (t < 12 ? 'Good morning' : t < 17 ? 'Good afternoon' : 'Good evening') + ', ' + name + '.',
    elite: [
        (rank, hs) => "Your roster is elite — top of the food chain right now.",
        (rank, hs) => "This roster is the class of the league — the target's on your back now.",
        (rank, hs) => "Elite territory. Everyone else is chasing you.",
    ],
    contender: [
        (rank, hs) => "Your roster's sitting in solid shape — " + ordinal(rank) + " in the league with a health score of " + hs + ". You're right in the mix.",
        (rank, hs) => "You're a legit contender — " + ordinal(rank) + " with a health score of " + hs + ", well within striking distance.",
        (rank, hs) => "Sitting " + ordinal(rank) + " with a health score of " + hs + " — one sharp move could tip this your way.",
    ],
    crossroads: [
        (rank, hs) => "You're at a crossroads — ranked " + ordinal(rank) + " with a health score of " + hs + ". Some decisions coming up that'll define your direction.",
        (rank, hs) => "Ranked " + ordinal(rank) + ", health score " + hs + " — you could push in or pull back, and I'd rather we choose than drift.",
        (rank, hs) => "This is a fork-in-the-road roster — " + ordinal(rank) + ", health score " + hs + ". The next move sets your direction.",
    ],
    rebuilding: [
        (rank, hs) => "Rebuilding mode — ranked " + ordinal(rank) + ". Health score is " + hs + ". But that's where the opportunity is.",
        (rank, hs) => "You're rebuilding from " + ordinal(rank) + " with a health score of " + hs + " — the goal right now is assets, not wins.",
        (rank, hs) => "Ranked " + ordinal(rank) + ", health score " + hs + ". Rebuilds reward patience — stack picks and youth.",
    ],
    waiver: (name, pos, dhq) => "I've been watching the wire — " + name + " is sitting out there unclaimed.",
    trade: (count) => "I've mapped out the owners in your league. A few look ripe for a deal.",
    draft: (days, date) => "Draft is " + days + " day" + (days !== 1 ? 's' : '') + " out. Time to sharpen your board.",
    rank: (rank, tier) => "You're #" + rank + " in the league pecking order right now.",
};

// ══════════════════════════════════════════════════════════════════
// IntelligenceBriefWidget — Alex's greeting + action CTAs
// Renders as a dashboard widget at md / lg / xl sizes. The xl size
// spans the full dashboard grid width for the premium landing look.
// ══════════════════════════════════════════════════════════════════
function IntelligenceBriefWidget({
  size = 'xl',
  myRoster,
  rankedTeams,
  sleeperUserId,
	  currentLeague,
	  briefDraftInfo,
	  playersData,
	  statsData,
	  prevStatsData,
	  timeRecomputeTs,
	  setActiveTab,
	  navigateWidget,
	  readOnly = false,
	}) {
    // GM Strategy is the single source of truth for plan substance — drives
    // the strategy-frame lead line and the fallback waiver filters (faFilters).
    // Its legacy alexPersonality field no longer selects a voice — one
    // canonical Alex (owner ruling 2026-07-08).
    const gm = window.WR.GmMode.useGmEffects(currentLeague);
    const leagueSkin = window.App?.LeagueSkin?.build?.({ league: currentLeague, rosters: currentLeague?.rosters || [] });
    const isChopped = window.App?.Chopped?.isChopped?.(currentLeague) || leagueSkin?.type === 'chopped';
    const canTrade = window.App?.Commish?.Calendar?.supportsTrades
        ? window.App.Commish.Calendar.supportsTrades(currentLeague, leagueSkin)
        : !isChopped && Number(currentLeague?.settings?.type) !== 3 && leagueSkin?.features?.showTrades !== false && Number(currentLeague?.settings?.disable_trades || 0) !== 1;
    // GM Strategy's Rebuild/Compete/Win-Now modes are a multi-YEAR roster-
    // building framing (timeline, "stockpile picks", sell-high posture) —
    // it doesn't mean anything in a league that resets every season. Same
    // "seasonal" definition league-skin.js already uses elsewhere (redraft/
    // best_ball/dfs, chopped handled separately above via its own framing).
    const isSeasonal = !isChopped && (leagueSkin?.type === 'redraft' || leagueSkin?.type === 'best_ball' || leagueSkin?.type === 'dfs');

    const rosterState = window.App?.getRosterDataState?.({ roster: myRoster, currentLeague, rosters: currentLeague?.rosters }) || { isUsable: true };
    const myAssess = typeof window.assessTeamFromGlobal === 'function' ? window.assessTeamFromGlobal(myRoster?.roster_id) : null;
    const tier = (myAssess?.tier || 'UNKNOWN').toUpperCase();
    const hs = myAssess?.healthScore || 0;
    const needs = rosterState.isUsable ? (myAssess?.needs || []) : [];
    const elites = rosterState.isUsable && typeof window.App?.countElitePlayers === 'function' ? window.App.countElitePlayers(myRoster?.players || []) : 0;
    const myRank = rosterState.isUsable ? ((rankedTeams || []).findIndex(t => t.userId === sleeperUserId) + 1) : 0;
    const scores = window.App?.LI?.playerScores || {};
    const ownerProfiles = window.App?.LI?.ownerProfiles || {};

    // FAAB
    const { remaining:faabRemaining=null } = window.App?.FaabPolicy?.read(currentLeague,myRoster) || {};

	    // free-agency.js is a deferred module group (see js/module-loader.js); it owns
	    // getFreeAgencyBriefTarget. Kick off the load and recompute once it lands so the
	    // brief upgrades from the rough waiver heuristic to the real action target.
	    const [faModuleTick, setFaModuleTick] = useState(0);
	    useEffect(() => {
	        if (typeof window.App?.getFreeAgencyBriefTarget === 'function') return;
	        if (!window.wrLoadModuleGroup) return;
	        let alive = true;
	        window.wrLoadModuleGroup('fa').then(() => { if (alive) setFaModuleTick(1); }).catch(() => {});
	        return () => { alive = false; };
	    }, []);

	    // Best waiver target
	    const waiverTarget = useMemo(() => {
	        if (!rosterState.isUsable) return null;
	        const hasActionTargetHelper = typeof window.App?.getFreeAgencyBriefTarget === 'function';
	        const actionTarget = hasActionTargetHelper ? window.App.getFreeAgencyBriefTarget({
	            playersData,
	            statsData,
	            prevStatsData,
	            myRoster,
	            currentLeague,
	            briefDraftInfo,
	            rosterState,
	            readOnly,
	        }) : null;
	        if (actionTarget) {
	            return {
	                pid: actionTarget.pid,
	                name: actionTarget.name || actionTarget.p?.full_name || '',
	                dhq: actionTarget.dhq || 0,
	                pos: actionTarget.pos || '',
	                team: actionTarget.p?.team || actionTarget.team || '',
	                why: actionTarget.why,
	                faab: actionTarget.faab,
	            };
	        }
	        if (hasActionTargetHelper) return null;
	        if (!needs.length) return null;
	        const normPos = window.App?.normPos || (p => p);
        const rostered = new Set();
        (currentLeague?.rosters || []).forEach(r => (r.players || []).concat(r.taxi || [], r.reserve || []).forEach(pid => rostered.add(String(pid))));
        // GM Strategy FA filters — keep this rough fallback consistent with the FA tab.
        const faF = gm.faFilters || null;
        const faMinDhq = Number(faF?.minDhq) || 0;
        const faMaxAge = Number(faF?.maxAge) || 0;
        const faExclude = new Set((Array.isArray(faF?.excludePositions) ? faF.excludePositions : [])
            .map(x => String(normPos(x) || x).toUpperCase()).filter(Boolean));
        const passesGmFa = (pid, p, pos) => {
            if (faMinDhq && (scores[pid] || 0) < faMinDhq) return false;
            if (faExclude.has(String(pos).toUpperCase())) return false;
            if (faMaxAge && Number(p.age) && Number(p.age) > faMaxAge) return false;
            return true;
        };
        const needPos = typeof needs[0] === 'string' ? needs[0] : needs[0]?.pos;
        if (!needPos) return null;
        const candidates = Object.entries(playersData || {})
            .filter(([pid, p]) => !rostered.has(pid) && normPos(p.position) === needPos && p.team && p.active !== false && (scores[pid] || 0) >= 1500 && passesGmFa(pid, p, needPos))
            .map(([pid, p]) => ({ pid, name: p.full_name || '', dhq: scores[pid] || 0, pos: needPos, team: p.team }))
            .sort((a, b) => b.dhq - a.dhq);
        if (!candidates.length && needs.length > 1) {
            for (let i = 1; i < Math.min(needs.length, 4); i++) {
                const altPos = typeof needs[i] === 'string' ? needs[i] : needs[i]?.pos;
                if (!altPos) continue;
                const alt = Object.entries(playersData || {})
                    .filter(([pid, p]) => !rostered.has(pid) && normPos(p.position) === altPos && p.team && p.active !== false && (scores[pid] || 0) >= 1500 && passesGmFa(pid, p, altPos))
                    .map(([pid, p]) => ({ pid, name: p.full_name || '', dhq: scores[pid] || 0, pos: altPos, team: p.team }))
                    .sort((a, b) => b.dhq - a.dhq);
                if (alt.length) return alt[0];
            }
        }
        return candidates[0] || null;
	    }, [readOnly, rosterState.isUsable, needs, playersData, statsData, prevStatsData, myRoster, currentLeague, briefDraftInfo, scores, timeRecomputeTs, faModuleTick, gm.faFilters]);

    // Lineup gap — the weekly start/sit read, promoted INTO the brief (owner
    // ask 2026-07-12): the dashboard's standalone phone "lineup alert" hero is
    // retired; bench points are now something Alex offers up here, competing
    // with waivers and sell rules in the action queue. Same engine call + MFL
    // empty-starters guard the old hero used (WeeklyProj.optimalForRoster is
    // itself GM-mode aware — rebuild lineups optimize a different objective).
    const lineupAlert = useMemo(() => {
        if (!rosterState.isUsable) return null;
        const WP = window.App?.WeeklyProj;
        if (!WP || typeof WP.optimalForRoster !== 'function' || !myRoster || !currentLeague) return null;
        const platformStarters = (myRoster.starters || []).filter(pid => pid && String(pid) !== '0');
        if (!platformStarters.length) return null;
        let res = null;
        try { res = WP.optimalForRoster(myRoster, currentLeague, { playersData, statsData, priorData: prevStatsData }); } catch (e) { return null; }
        const ld = res && res.delta;
        if (!ld || ld.isOptimal || !(ld.delta > 0)) return null;
        const s = (ld.startInstead || [])[0] || null;
        return {
            week: res.week,
            delta: ld.delta,
            swap: s ? { pid: s.pid, name: playersData?.[s.pid]?.full_name || '', pos: s.pos || '', slot: String(s.slot || '').replace('_', ' ') } : null,
        };
    }, [rosterState.isUsable, myRoster, currentLeague, playersData, statsData, prevStatsData, timeRecomputeTs]);

    // Publish the lineup read onto the shared intelligence bus (scope
    // 'lineup') — the first lineup-type publisher app-wide. The store's one
    // reader is Alex's AI digest ([TOP_RECOMMENDATIONS]), so the same gap the
    // brief shows gets offered up in Alex chat with zero reader changes.
    useEffect(() => {
        if (readOnly || !lineupAlert) return;
        if (typeof window.wrIsPro === 'function' && !window.wrIsPro()) return; // free publishes nothing app-wide
        const I = window.App?.Intelligence;
        if (!I || typeof I.buildLineupRecommendation !== 'function' || typeof I.publishRecommendations !== 'function') return;
        try {
            const rec = I.buildLineupRecommendation({
                week: lineupAlert.week,
                delta: lineupAlert.delta,
                rosterId: myRoster?.roster_id,
                swaps: lineupAlert.swap ? [lineupAlert.swap] : [],
                gmPlanNote: gm.hasStrategy && !isSeasonal && gm.mode === 'win_now' ? 'Win-now plan — weekly points are the priority.' : null,
            });
            if (rec) I.publishRecommendations('lineup', [rec], { surface: 'intel-brief' });
        } catch (e) { /* the brief renders fine without the bus */ }
    }, [readOnly, lineupAlert, gm.hasStrategy, gm.mode, myRoster?.roster_id]);

    // Sell-rule trips — rostered players whose position/age trips a GM sell
    // rule or sell-position (untouchables excluded). Feeds the 'GM plan says
    // move them' action below; same parse the My Roster nudge uses.
    const sellRuleTrips = useMemo(() => {
        if (!gm.hasStrategy || !rosterState.isUsable) return [];
        const normPos = window.App?.normPos || (p => p);
        const parseRule = window.GMStrategy?.parseSellRule;
        const rules = (gm.sellRules || [])
            .map(r => { try { return parseRule ? parseRule(r) : null; } catch (_) { return null; } })
            .filter(r => r && (r.pos || r.ageAbove));
        const sellPos = gm.sellPositions instanceof Set ? gm.sellPositions : new Set();
        const unt = gm.untouchable instanceof Set ? gm.untouchable : new Set();
        if (!rules.length && !sellPos.size) return [];
        return (myRoster?.players || []).map(pid => {
            if (unt.has(String(pid))) return null;
            const p = playersData?.[pid];
            if (!p) return null;
            const pos = normPos(p.position) || p.position;
            const trips = sellPos.has(pos) || rules.some(r => (!r.pos || r.pos === pos) && (!r.ageAbove || (Number(p.age) && Number(p.age) >= r.ageAbove)));
            if (!trips) return null;
            return { pid, name: p.full_name || pid, pos, dhq: scores[pid] || 0 };
        }).filter(Boolean).sort((a, b) => b.dhq - a.dhq).slice(0, 3);
    }, [gm.hasStrategy, gm.sellRules, gm.sellPositions, gm.untouchable, myRoster, playersData, scores, rosterState.isUsable]);

    // Trade-scope warm (owner ask 2026-07-12) — the brief eagerly seeds the
    // shared intelligence bus's 'trade' scope the way it already warms
    // 'waiver'. The real deal engine is desk-bound (component state inside
    // trade-calc), so the warm publishes PARTNER-FIT intel — their needs ×
    // your surplus, GM-plan target overlap, owner liquidity — not fabricated
    // deals. A Deal HQ visit overwrites the scope with real deals; the warm
    // never clobbers those (meta.surface guard in the publish effect below).
    const tradeWarm = useMemo(() => {
        if (!canTrade || !rosterState.isUsable || !myAssess) return [];
        if (typeof window.wrIsPro === 'function' && !window.wrIsPro()) return [];
        if (typeof window.assessTeamFromGlobal !== 'function') return [];
        const myNeeds = new Set((myAssess.needs || []).map(n => String(typeof n === 'string' ? n : n?.pos || '').toUpperCase()).filter(Boolean));
        const myStrengths = new Set((myAssess.strengths || []).map(s => String(typeof s === 'string' ? s : s?.pos || '').toUpperCase()).filter(Boolean));
        const gmTargets = gm.hasStrategy && gm.targetPositions instanceof Set ? gm.targetPositions : new Set();
        const fits = [];
        (currentLeague?.rosters || []).forEach(r => {
            if (!r || String(r.roster_id) === String(myRoster?.roster_id)) return;
            let a = null;
            try { a = window.assessTeamFromGlobal(r.roster_id); } catch (e) { a = null; }
            if (!a) return;
            const theirNeeds = (a.needs || []).map(n => String(typeof n === 'string' ? n : n?.pos || '').toUpperCase()).filter(Boolean);
            const theirStrengths = (a.strengths || []).map(s => String(typeof s === 'string' ? s : s?.pos || '').toUpperCase()).filter(Boolean);
            const iCanSell = theirNeeds.filter(pos => myStrengths.has(pos));
            const iCanGet = theirStrengths.filter(pos => myNeeds.has(pos));
            const planHits = theirStrengths.filter(pos => gmTargets.has(pos));
            if (!iCanSell.length && !iCanGet.length && !planHits.length) return;
            const prof = ownerProfiles[r.owner_id] || {};
            const liquidity = Math.min(15, (Number(prof.trades) || Number(prof.tradeCount) || 0) * 3);
            fits.push({
                rosterId: r.roster_id,
                ownerId: r.owner_id,
                name: a.ownerName || a.teamName || prof.name || ('Roster ' + r.roster_id),
                iCanSell, iCanGet, planHits,
                liquidity,
                score: Math.min(96, 40 + iCanSell.length * 12 + iCanGet.length * 12 + planHits.length * 8 + liquidity),
            });
        });
        return fits.sort((a, b) => b.score - a.score).slice(0, 3);
    }, [canTrade, rosterState.isUsable, myAssess, currentLeague, myRoster, ownerProfiles, gm.hasStrategy, gm.targetPositions, timeRecomputeTs]);

    useEffect(() => {
        if (readOnly || !tradeWarm.length) return;
        const I = window.App?.Intelligence;
        if (!I || typeof I.buildTradeRecommendation !== 'function' || typeof I.publishRecommendations !== 'function') return;
        // Never overwrite REAL desk deals with warm partner fits — the desk's
        // publish (meta.surface 'trade-desk') is strictly richer intel.
        const cur = I.recommendationStore?.trade;
        if (cur?.meta?.surface === 'trade-desk') return;
        try {
            const recs = tradeWarm.map(f => I.buildTradeRecommendation({
                id: 'trade_warm_' + f.rosterId,
                partnerName: f.name,
                partnerRosterId: f.rosterId,
                partnerOwnerId: f.ownerId,
                score: f.score,
                reasons: [
                    f.iCanSell.length ? { code: 'roster_need', detail: 'They need ' + f.iCanSell.join('/') + ' — you have the surplus.' } : null,
                    f.iCanGet.length ? { code: 'roster_surplus', detail: 'They are deep at ' + f.iCanGet.join('/') + ' — your gap.' } : null,
                    f.planHits.length ? { code: 'gm_plan', detail: 'They hold ' + f.planHits.join('/') + ' — positions your GM plan targets.' } : null,
                    f.liquidity > 0 ? { code: 'partner_liquidity', detail: 'Active trader — deals get answered.' } : null,
                ].filter(Boolean),
                headline: f.name + ' — complementary roster',
                detail: [
                    f.iCanSell.length ? 'needs ' + f.iCanSell.join('/') : null,
                    f.iCanGet.length ? 'deep at ' + f.iCanGet.join('/') : null,
                ].filter(Boolean).join(' · ') || 'Roster shapes line up.',
                badge: 'Partner fit',
            }));
            if (recs.length) I.publishRecommendations('trade', recs, { surface: 'intel-brief-warm' });
        } catch (e) { /* warm is best-effort */ }
    }, [readOnly, tradeWarm]);

    // Key drops (high-value players dropped in last 3 weeks)
    const keyDrops = useMemo(() => {
        const drops = [];
        const rostered = new Set((currentLeague?.rosters || []).flatMap(roster => (roster.players || []).concat(roster.reserve || [], roster.taxi || [])).map(String));
        const transactions = window.S?.transactions || {};
        const curWeek = window.S?.currentWeek || 1;
        for (let w = curWeek; w >= Math.max(1, curWeek - 2); w--) {
            ((transactions['w' + w]) || []).forEach(t => {
                if (t.type !== 'free_agent' && t.type !== 'waiver') return;
                Object.keys(t.drops || {}).forEach(pid => {
                    if (rostered.has(String(pid))) return;
                    const dhq = scores[pid] || 0;
                    if (dhq >= 1500) drops.push({ pid, name: playersData?.[pid]?.full_name || '?', dhq, pos: playersData?.[pid]?.position || '?' });
                });
            });
        }
        return drops.sort((a, b) => b.dhq - a.dhq).slice(0, 3);
    }, [scores, playersData, currentLeague?.rosters, timeRecomputeTs]);

    // Draft countdown
    const draftCountdown = useMemo(() => {
        if (!briefDraftInfo?.start_time || briefDraftInfo.status !== 'pre_draft') return null;
        const diff = briefDraftInfo.start_time - Date.now();
        if (diff <= 0) return null;
        const days = Math.floor(diff / 86400000);
        const hours = Math.floor((diff % 86400000) / 3600000);
        return { days, hours, date: new Date(briefDraftInfo.start_time).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) };
    }, [briefDraftInfo]);

    // Active trades in league — the brief says "recently", so window to the
    // last ~3 week buckets and skip DHQ-merged historical trades (_fromDHQ),
    // which can span prior seasons.
    const activeTrades = useMemo(() => {
        const txns = window.S?.transactions || {};
        const curWeek = window.S?.currentWeek || 1;
        let n = 0;
        for (let w = curWeek; w >= Math.max(0, curWeek - 2); w--) {
            ((txns['w' + w]) || []).forEach(t => { if (t.type === 'trade' && !t._fromDHQ) n++; });
        }
        return n;
    }, []);

    // Greeting based on time of day — one canonical Alex voice (2026-07-08):
    // the GM_VOICE_TO_BRIEF / wr_alex_style persona selection is retired.
    const hour = new Date().getHours();
    const userName = window.S?.user?.display_name || window.S?.user?.username || 'Commander';
    const p = BRIEF_VOICE;
    const greetingText = p.greeting(hour, userName);

    // Home labels the chosen plan and current assessment separately. Rankings
    // and health numbers live in the team summary, rather than repeating here.
    const needPos = needs.length ? (typeof needs[0] === 'string' ? needs[0] : needs[0]?.pos) : '';
    // Unknown or incomplete rosters never receive a fabricated assessment.
    const assessmentLabel = { ELITE: 'Elite', CONTENDER: 'Contender', CROSSROADS: 'Crossroads', REBUILDING: 'Rebuilding' }[tier] || tier.toLowerCase().replace(/^./, c => c.toUpperCase());
    const tierMsg = !rosterState.isUsable ? (rosterState.brief || (isChopped
        ? 'Roster sync incomplete. I paused survival and waiver recommendations until player IDs finish loading.'
        : 'Roster sync incomplete. I paused roster, trade, waiver, and league-rank recommendations until player IDs finish loading.'))
        : isChopped ? 'Survival mode is active. Protect your weekly scoring floor, then keep enough FAAB ready for the next chopped roster.'
        : (!myAssess || tier === 'UNKNOWN') ? 'Current assessment: awaiting roster data.'
        : 'Current assessment: ' + assessmentLabel + (needPos ? '. Start with your ' + needPos + ' coverage.' : '. Review the next steps below.');

    // AlexSettings focus areas — the narrative fragments are gated by whichever
    // areas the user has enabled, so turning off "trades" or "waivers" in
    // Alex Insights quiets those lines here too.
    const alexFocus = (window.WR?.AlexSettings?.get?.()?.focus) || { trades: true, waivers: true, gmStyle: true };

    // ONE strategy-frame lead sentence (owner rule: frame only — never restate
    // adjacent KPIs). Built from the committed GM plan, not the roster grade.
    const TIMELINE_FRAME = { '1_year': 'all-in on this season', '2_3_years': 'building for a 2-3 year window', 'dynasty_long': 'playing the long game' };
    const strategyFrame = isChopped
        ? 'Your survival plan: protect the weekly floor, preserve FAAB flexibility, and attack the player pool after every chop.'
        : (gm.hasStrategy && !isSeasonal)
        ? 'Your plan: ' + (gm.modeLabel || gm.mode) + ', ' + (TIMELINE_FRAME[gm.timeline] || 'on your timeline') + ' — everything below is read against that.'
        : '';

    // The assessment gets one sentence; the adjacent Your Plan strip owns
    // strategy details and the action rows carry the next decisions.
    const briefText = tierMsg;

    // Three-sentence summary — fits a 160px-tall md row, no scroll
    const threeSentence = (() => {
        if (!rosterState.isUsable) return tierMsg + ' ' + rosterState.message;
        const parts = [];
        if (strategyFrame) parts.push(strategyFrame);
        parts.push(tierMsg);
        if (lineupAlert && alexFocus.startSit !== false) parts.push(`${lineupAlert.delta.toFixed(1)} pts on your bench this week.`);
        else if (needPos && alexFocus.gmStyle !== false) parts.push(`Biggest gap: ${needPos}.`);
        else if (elites > 0) parts.push(`${elites} elite anchor${elites > 1 ? 's' : ''}.`);
        if (waiverTarget && alexFocus.waivers !== false) parts.push(`${waiverTarget.name} (${waiverTarget.pos}) sitting on the wire.`);
        else if (draftCountdown) parts.push(draftCountdown.days === 0 ? 'Draft is today.' : `Draft in ${draftCountdown.days} day${draftCountdown.days !== 1 ? 's' : ''}.`);
        else if (canTrade && activeTrades > 0 && alexFocus.trades !== false) parts.push(`${activeTrades} recent trade${activeTrades > 1 ? 's' : ''} in your league.`);
        return parts.slice(0, 3).join(' ');
    })();

    // One-sentence headline — used at lg
    const oneSentence = (gm.hasStrategy && !isSeasonal && !isChopped ? 'Your plan: ' + (gm.modeLabel || gm.mode) + '. ' : '') + tierMsg;

    // Header avatar renders via the canonical AlexAvatar component
    // (components.js photo/badge vocabulary). Legacy emoji ids stored on
    // wr_alex_avatar fall back to the default badge inside the renderer —
    // no broken images.

    const cardStyle = { background: 'var(--black)', border: 'var(--card-border, 1px solid var(--acc-line1, rgba(212,175,55,0.2)))', borderRadius: 'var(--card-radius, 10px)', height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' };
    const goTo = (target) => {
        if (readOnly) return;
        if (navigateWidget) navigateWidget(target);
        else if (setActiveTab) setActiveTab(target);
    };

    // ── Action list (priority-ordered, focus-gated) ─────────────────
    let actions = [];
    if (!rosterState.isUsable) {
        const rosterCopy = rosterState.leagueSkin?.copy?.rosterData || {};
        const isPreDraftEmpty = !!rosterState.isPreDraftRosterEmpty;
        actions.push({
            icon: isPreDraftEmpty ? '📋' : '↻',
            tab: rosterCopy.actionTarget === 'draft' ? 'draft' : 'myteam',
            title: isPreDraftEmpty ? 'Open draft prep while rosters are empty.' : 'Re-sync roster data before making a move.',
            detail: rosterState.message + ' ' + rosterState.detail,
        });
    } else {
    // Dated decisions and lineup issues lead; strategy urgency orders the
    // remaining opportunities without moving a deadline off the first page.
    if (alexFocus.startSit !== false && lineupAlert) {
        actions.push({
            icon: '⚡', tab: 'lineup', priority: 100,
            title: lineupAlert.delta.toFixed(1) + ' projected pts sitting on your bench.',
            detail: (lineupAlert.swap && lineupAlert.swap.name
                ? 'Start ' + lineupAlert.swap.name + (lineupAlert.swap.pos ? ' · ' + lineupAlert.swap.pos + (lineupAlert.swap.slot ? ' → ' + lineupAlert.swap.slot : '') : '') + ' · Wk ' + lineupAlert.week + '. '
                : 'Optimal swap ready for Wk ' + lineupAlert.week + '. ')
                + (gm.hasStrategy && gm.mode === 'win_now' ? 'Your plan is win-now — every weekly point counts.' : 'Set it before kickoff.'),
        });
    }
    // GM Strategy annotation: flag the waiver target when it fills a position
    // the plan says to acquire (same tag FA's priority adds compute).
    const waiverIsGmTarget = !!(waiverTarget && gm.hasStrategy && gm.targetPositions instanceof Set && gm.targetPositions.has(String(waiverTarget.pos)));
    if (alexFocus.waivers !== false && waiverTarget) {
        actions.push({
            icon: '🎯', tab: 'fa', priority: 80,

	            acquisition: { pid: waiverTarget.pid, position: waiverTarget.pos, reason: waiverTarget.why || ('Improve your ' + waiverTarget.pos + ' coverage.'), source: 'home-briefing', leagueId: currentLeague?.league_id || currentLeague?.id },
	            title: p.waiver(waiverTarget.name, waiverTarget.pos, waiverTarget.dhq),
	            detail: [
	                React.createElement('span', { key: 'n', style: { color: 'var(--gold)', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: '2px' }, onClick: e => { e.stopPropagation(); if (typeof window.openPlayerModal === 'function' && waiverTarget.pid) window.openPlayerModal(waiverTarget.pid); } }, waiverTarget.name),
	                ` · ${waiverTarget.pos} · DHQ ${waiverTarget.dhq.toLocaleString()} · ${waiverTarget.why || ('Fills your ' + waiverTarget.pos + ' gap.')}${waiverIsGmTarget ? ' · GM plan: target position' : ''}`,
	            ],
	        });
    }
    if (alexFocus.waivers !== false && keyDrops.length > 0) {
        actions.push({
            icon: '⚠️', tab: 'fa', priority: 70,
            acquisition: { pid: keyDrops[0]?.pid, position: keyDrops[0]?.pos, reason: 'A recently dropped player is available in your league.', source: 'home-recent-drop', leagueId: currentLeague?.league_id || currentLeague?.id },
            title: `Heads up — ${keyDrops.length > 1 ? 'some high-value players hit' : 'a high-value player hit'} the wire recently.`,
            detail: [
                ...keyDrops.map((d, i) => [
                    i > 0 ? ', ' : '',
                    React.createElement('span', { key: d.pid || i, style: { color: 'var(--gold)', cursor: 'pointer', textDecoration: 'underline', textUnderlineOffset: '2px' }, onClick: e => { e.stopPropagation(); if (typeof window.openPlayerModal === 'function' && d.pid) window.openPlayerModal(d.pid); } }, `${d.name} (${d.pos}, ${d.dhq.toLocaleString()})`),
                ]).flat(),
                '. Might be worth scooping up before someone else does.',
            ],
        });
    }
    // Sell-rule urgency follows the chosen plan, below immediate deadlines.
    if (canTrade && alexFocus.trades !== false && sellRuleTrips.length > 0) {
        const sellAction = {
            icon: '📉', tab: 'myteam', priority: gm.mode === 'rebuild' || gm.marketPosture === 'sell_high' ? 85 : 65,
            title: sellRuleTrips.length + ' rostered player' + (sellRuleTrips.length > 1 ? 's trip' : ' trips') + ' your sell rules.',
            detail: sellRuleTrips.map(t => t.name + ' (' + t.pos + ')').join(', ') + ' — your GM plan says move ' + (sellRuleTrips.length > 1 ? 'them' : 'him') + ' while the value holds.',
        };
        actions.push(sellAction);
    }
    if (canTrade && alexFocus.trades !== false) {
        // Warm partner-fit intel upgrades the generic CTA into a named call:
        // best complementary roster + why, straight from the tradeWarm scan.
        const topFit = tradeWarm[0] || null;
        if (topFit) actions.push({
            icon: '🔄', tab: 'trades', priority: 60,
            title: topFit ? (topFit.name + ' looks like your best call.') : p.trade(Object.keys(ownerProfiles).length),
            detail: topFit
                ? [
                    topFit.iCanSell.length ? 'They need ' + topFit.iCanSell.join('/') + ' — you’re deep.' : null,
                    topFit.iCanGet.length ? 'They’re stacked at ' + topFit.iCanGet.join('/') + ' — your gap.' : null,
                    topFit.planHits.length ? 'GM plan: they hold ' + topFit.planHits.join('/') + '.' : null,
                  ].filter(Boolean).join(' ') + ' Open Deal HQ and I’ll build it.'
                : 'Let me show you who needs what — and what you could get in return.',
        });
    }
    if (alexFocus.draft !== false && draftCountdown) {
        actions.push({
            icon: '📋', tab: 'draft', priority: draftCountdown.days <= 1 ? 110 : draftCountdown.days <= 7 ? 90 : 50,
            // '0 days out' reads wrong — inside 24h the draft is today.
            title: draftCountdown.days === 0 ? 'Draft is today. Time to lock in your board.' : p.draft(draftCountdown.days, draftCountdown.date),
            detail: `${draftCountdown.date} · I've got your scouting report ready when you are.`,
        });
    }
    const nextDeadline = (window.WrCalendar?.getUpcoming?.(currentLeague, leagueSkin) || []).find(event => {
        if (event.estimated || event.tbd || !event.date) return false;
        const until = new Date(event.date).getTime() - Date.now();
        return Number.isFinite(until) && until <= 7 * 86400000 && !(event.id === 'draft' && draftCountdown);
    });
    if (nextDeadline) {
        const days = Math.max(0, Math.ceil((new Date(nextDeadline.date).getTime() - Date.now()) / 86400000));
        actions.push({
            icon: nextDeadline.icon || '🗓️', tab: 'calendar', priority: days <= 1 ? 105 : 90,
            title: nextDeadline.title + (days === 0 ? ' · Today' : days === 1 ? ' · Tomorrow' : ' · In ' + days + ' days'),
            detail: 'Review the date and plan your next move in League Calendar.',
        });
    }
    if (!actions.length) actions.push({
        icon: '✓', tab: 'team-outlook', priority: 0,
        title: 'No urgent move in this briefing.',
        detail: 'Review your team outlook or continue your plan.',
    });
    }
    actions.sort((a, b) => (b.priority || 0) - (a.priority || 0));

    // ── Reusable action button ───────────────────────────────────────
    const baseBtn = { background: 'var(--acc-fill1, rgba(212,175,55,0.05))', border: '1px solid var(--acc-fill3, rgba(212,175,55,0.15))', borderRadius: 'var(--card-radius, 10px)', color: 'var(--gold)', cursor: 'pointer', fontFamily: 'var(--font-body)', fontWeight: 500, textAlign: 'left', display: 'flex', alignItems: 'flex-start', gap: '10px', transition: 'all 0.15s', lineHeight: 1.4 };
    function renderActionBtn(a, key, opts = {}) {
        const compact = !!opts.compact;
        const btnStyle = {
            ...baseBtn,
            padding: compact ? '6px 10px' : '12px 16px',
            minHeight: '44px',
            fontSize: compact ? '0.72rem' : '0.82rem',
            ...(opts.style || {}),
        };
        return React.createElement('button', {
            key,
            onClick: () => {
                if (readOnly) return;
                if (a.acquisition && typeof window.WR?.openAcquisition === 'function') window.WR.openAcquisition(a.acquisition);
                else goTo(a.tab);
            }, style: btnStyle,
            onMouseEnter: e => e.currentTarget.style.background = 'var(--acc-fill3, rgba(212,175,55,0.15))',
            onMouseLeave: e => e.currentTarget.style.background = 'var(--acc-fill1, rgba(212,175,55,0.05))',
        },
            React.createElement('span', { style: { fontSize: compact ? '0.85rem' : '1rem', flexShrink: 0 } }, a.icon),
            React.createElement('div', { style: { minWidth: 0, flex: 1 } },
                React.createElement('div', { style: { fontWeight: 600, color: 'var(--white)', fontSize: compact ? '0.74rem' : '0.85rem' } }, a.title),
                !compact && React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', marginTop: '2px' } },
                    Array.isArray(a.detail) ? a.detail : a.detail
                ),
            ),
        );
    }

    // ── GM Plan strip — the brief's strategy spine made visible ─────
    // Renders at tall/xl, with numeric guardrails added at xxl (deep) —
    // the bigger the widget, the deeper the plan readout. This is the first
    // deterministic consumer of the effects() depth fields (aggressionKey,
    // acceptanceFloor, horizonYears) outside trade tooling. Tap → strategy
    // editor. No plan set → a single "Set your strategy" chip.
    const POSTURE_CHIP = { buy_low: 'Buying low', sell_high: 'Selling high', hold: 'Holding assets', exploit: 'Exploiting edges' };
    const DRAFT_CHIP = { accumulate: 'Stockpiling picks', consolidate: 'Consolidating up', positional_need: 'Drafting for need', bpa: 'Best available' };
    const AGGR_CHIP = { conservative: 'Conservative', medium: 'Balanced', aggressive: 'Aggressive' };
    const TIMELINE_CHIP = { '1_year': 'This year', '2_3_years': '2-3 yr window', 'dynasty_long': 'Long game' };
    function planChips(opts = {}) {
        // GM Strategy mode itself (Rebuild/Compete/Win-Now — every preset's own
        // copy talks about picks and multi-year builds) is a dynasty concept;
        // a seasonal league has nothing to show here, not even a "set your
        // strategy" prompt (there's no strategy TO set).
        if (isSeasonal) return null;
        const deep = !!opts.deep;
        const chips = isChopped ? [
            'Survive',
            'Weekly floor',
            'FAAB discipline',
            'Waiver-first',
        ] : gm.hasStrategy ? [
            gm.modeLabel || gm.mode,
            TIMELINE_CHIP[gm.timeline],
            POSTURE_CHIP[gm.marketPosture],
            DRAFT_CHIP[gm.draftStyle],
            AGGR_CHIP[gm.aggressionKey],
            ...(deep ? [
                gm.acceptanceFloor ? 'Negotiation minimum ' + gm.acceptanceFloor + '/100' : null,
                gm.horizonYears ? 'Horizon ~' + gm.horizonYears + 'y' : null,
            ] : []),
        ].filter(Boolean) : null;
        const chipStyle = { fontSize: 'var(--text-micro, 0.6875rem)', fontFamily: "'JetBrains Mono', monospace", color: 'var(--silver)', border: '1px solid var(--ov-5, rgba(255,255,255,0.08))', background: 'var(--ov-1, rgba(255,255,255,0.02))', borderRadius: 'var(--card-radius-xs, 5px)', padding: '2px 7px', whiteSpace: 'nowrap' };
        return React.createElement('div', {
            onClick: (e) => { e.stopPropagation(); goTo(isChopped ? 'fa' : 'strategy'); },
            title: isChopped ? 'Your survival plan — open Free Agency' : (gm.hasStrategy ? 'Edit GM plan' : 'Set GM plan'),
            style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '5px', cursor: 'pointer', flexShrink: 0 },
        },
            React.createElement('span', { style: { fontSize: 'var(--text-micro, 0.6875rem)', fontWeight: 700, color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.08em', fontFamily: "'JetBrains Mono', monospace" } }, isChopped ? 'SURVIVAL PLAN' : 'YOUR PLAN'),
            ...(chips
                ? chips.map((c, i) => React.createElement('span', { key: i, style: chipStyle }, c))
                : [React.createElement('span', { key: 'none', style: { ...chipStyle, color: 'var(--gold)', border: '1px dashed var(--acc-line2, rgba(212,175,55,0.35))' } }, 'Set your strategy →')]),
        );
    }

    // ── Reusable header ─────────────────────────────────────────────
    function header(opts = {}) {
        const tight = !!opts.tight;
        return React.createElement('div', { style: { padding: tight ? '8px 14px 6px' : '20px 20px 0', borderBottom: '1px solid var(--acc-fill2, rgba(212,175,55,0.1))', paddingBottom: tight ? '6px' : '12px', flexShrink: 0 } },
            React.createElement('div', { style: { fontFamily: 'Rajdhani, sans-serif', fontSize: tight ? '0.62rem' : '0.72rem', color: 'var(--gold)', letterSpacing: '0.12em', textTransform: 'uppercase', marginBottom: tight ? '2px' : '4px', display: 'flex', alignItems: 'center', gap: '6px' } },
                window.AlexAvatar ? React.createElement(window.AlexAvatar, { size: tight ? 14 : 16 }) : null,
                'INTELLIGENCE BRIEFING',
            ),
            React.createElement('div', { style: { fontSize: tight ? '0.92rem' : '1.2rem', fontWeight: 700, color: 'var(--white)' } }, greetingText),
        );
    }

    // ── FREE TEASER (all sizes) — Scout Today-brief precedent ────────
    // Free sees the greeting + section titles with counts only: the tier
    // read (tierMsg/briefText) and the action recs (waiver target, trade
    // steers, CTAs) never reach the DOM. Defense-in-depth behind the
    // dashboard registry gate (WIDGET_MODULES['intel-brief'].pro).
    const briefPro = typeof window.wrIsPro !== 'function' || window.wrIsPro();
    if (!briefPro) {
        const tight = size === 'md' || size === 'lg' || size === 'xl';
        const teaserRows = [
            { label: "Alex's read", count: '1 briefing' },
            { label: 'Action items', count: actions.length + ' queued' },
        ];
        return React.createElement('div', { style: cardStyle },
            header({ tight }),
            React.createElement('div', { style: { padding: tight ? '10px 14px' : '14px 20px', flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', overflow: 'hidden' } },
                ...teaserRows.map((r, i) => React.createElement('div', { key: i, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '7px 10px', background: 'var(--ov-1, rgba(255,255,255,0.02))', border: '1px solid var(--ov-4, rgba(255,255,255,0.06))', borderRadius: '2px', flexShrink: 0 } },
                    React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)', fontWeight: 700, color: 'var(--silver)', textTransform: 'uppercase', letterSpacing: '0.06em' } }, r.label),
                    React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', opacity: 0.6, fontFamily: "'JetBrains Mono', monospace" } }, r.count),
                )),
                typeof window.WrGatedMoreRow === 'function'
                    ? React.createElement(window.WrGatedMoreRow, {
                        title: 'Unlock the full brief',
                        sub: "Alex's roster read + " + actions.length + ' prioritized action' + (actions.length === 1 ? '' : 's'),
                        feature: 'briefing_reasoning',
                    })
                    : null,
            ),
        );
    }

    // ── md (2×1, 160px tall) — 3 sentences, no scroll ────────────────
    if (size === 'md') {
        return React.createElement('div', { onClick: () => goTo('alex'), style: { ...cardStyle, cursor: 'pointer' } },
            header({ tight: true }),
            React.createElement('div', { style: { padding: '10px 14px', flex: 1, display: 'flex', alignItems: 'center', overflow: 'hidden' } },
                React.createElement('div', { style: { fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', lineHeight: 1.5, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' } }, threeSentence),
            ),
        );
    }

    // ── lg (2×2, 320px tall) — 1 sentence + 3 actions, no scroll ─────
    if (size === 'lg') {
        const top3 = actions.slice(0, 3);
        return React.createElement('div', { style: cardStyle },
            header({ tight: true }),
            React.createElement('div', { style: { padding: '10px 14px', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', overflow: 'hidden' } },
                React.createElement('div', { style: { fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', lineHeight: 1.5, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', flexShrink: 0 } }, oneSentence),
                React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px', flex: 1, minHeight: 0 } },
                    ...top3.map((a, i) => renderActionBtn(a, 'lg-' + i, { compact: true, titleClamp: 1 })),
                ),
            ),
        );
    }

    // ── tall (2×4, 640px tall) — full vertical layout ────────────────
    if (size === 'tall') {
        return React.createElement('div', { style: cardStyle },
            header(),
            React.createElement('div', { style: { padding: '16px 20px', flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' } },
                React.createElement('div', { style: { fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', lineHeight: 1.75, marginBottom: '12px', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', flexShrink: 0 } }, briefText),
                !isSeasonal && React.createElement('div', { style: { marginBottom: '14px' } }, planChips()),
                React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                    ...actions.slice(0, 5).map((a, i) => renderActionBtn(a, 'tall-' + i)),
                ),
            ),
        );
    }

    // ── xl (4×2, 320×640) — split columns, no scroll ─────────────────
    if (size === 'xl') {
        const top4 = actions.slice(0, 4);
        return React.createElement('div', { style: cardStyle },
            header({ tight: true }),
            React.createElement('div', { className: 'wr-ib-xl-body', style: { padding: '10px 14px', flex: 1, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '14px', overflow: 'hidden' } },
                React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', minHeight: 0, overflow: 'hidden' } },
                    React.createElement('div', { style: { fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', lineHeight: 1.65, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 7, WebkitBoxOrient: 'vertical' } }, briefText),
                    planChips(),
                ),
                React.createElement('div', { className: 'wr-ib-xl-actions', style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', minHeight: 0 } },
                    ...top4.map((a, i) => renderActionBtn(a, 'xl-' + i, { compact: true, titleClamp: 2 })),
                ),
            ),
        );
    }

    // ── xxl (4×4, ~640×640) — full real-estate dashboard ─────────────
    if (size === 'xxl') {
        const posBars = (window.App?.calcPosGrades?.(myRoster?.roster_id, currentLeague?.rosters, playersData) || []);

        const myDHQ = (myRoster?.players || []).reduce((s, pid) => s + (window.App?.LI?.playerScores?.[pid] || 0), 0);
        const kpis = [
            { label: 'HEALTH', value: hs, col: hs >= 80 ? 'var(--good)' : hs >= 60 ? 'var(--gold)' : hs >= 40 ? 'var(--warn)' : 'var(--bad)' },
            { label: 'RANK', value: '#' + (myRank || '—'), col: 'var(--gold)' },
            { label: 'TIER', value: tier, col: tier === 'ELITE' ? 'var(--good)' : tier === 'CONTENDER' ? 'var(--gold)' : tier === 'CROSSROADS' ? 'var(--warn)' : 'var(--bad)' },
            { label: 'ELITES', value: elites, col: 'var(--good)' },
            { label: 'DHQ', value: myDHQ >= 1000 ? Math.round(myDHQ / 1000) + 'k' : myDHQ, col: 'var(--gold)' },
            { label: 'FAAB', value: faabRemaining != null ? '$' + faabRemaining : '—', col: 'var(--k-7c6bf8, #7c6bf8)' },
        ];

        return React.createElement('div', { style: cardStyle },
            header(),
            React.createElement('div', { style: { padding: '14px 20px', flex: 1, display: 'flex', flexDirection: 'column', gap: '12px', overflow: 'hidden' } },
                React.createElement('div', { className: 'wr-ib-kpi-strip', style: { display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '6px', flexShrink: 0 } },
                    ...kpis.map((k, i) => React.createElement('div', {
                        key: i,
                        style: { background: 'var(--ov-1, rgba(255,255,255,0.02))', border: '1px solid var(--ov-4, rgba(255,255,255,0.06))', borderRadius: 'var(--card-radius-sm, 8px)', padding: '8px 6px', textAlign: 'center' },
                    },
                        React.createElement('div', { style: { fontFamily: 'JetBrains Mono, monospace', fontSize: '1.1rem', fontWeight: 700, color: k.col, lineHeight: 1.1 } }, String(k.value)),
                        React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', textTransform: 'uppercase', letterSpacing: '0.06em', marginTop: '3px' } }, k.label),
                    )),
                ),
                React.createElement('div', { style: { flexShrink: 0 } },
                    React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', fontWeight: 700, color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: '6px' } }, 'Position Health'),
                    React.createElement('div', { className: 'wr-ib-pos-strip', style: { display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: '6px' } },
                        ...posBars.map((pb, i) => React.createElement('div', { key: i, style: { textAlign: 'center' } },
                            React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', fontWeight: 700, color: 'var(--silver)' } }, pb.pos),
                            React.createElement('div', { style: { fontFamily: 'JetBrains Mono, monospace', fontSize: '1rem', fontWeight: 700, color: pb.col, lineHeight: 1, margin: '2px 0' } }, pb.grade),
                            React.createElement('div', { style: { height: 4, background: 'var(--ov-4, rgba(255,255,255,0.06))', borderRadius: 2, overflow: 'hidden' } },
                                React.createElement('div', { style: { width: pb.pct + '%', height: '100%', background: pb.col } }),
                            ),
                            React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', opacity: 0.6, marginTop: '2px', fontFamily: 'JetBrains Mono, monospace' } }, '#' + pb.rank + '/' + pb.totalTeams),
                        )),
                    ),
                ),
                // Deep plan readout — xxl is the flagship size, so it carries
                // the numeric guardrails (deal floor, horizon) no other
                // surface renders deterministically.
                planChips({ deep: true }),
                // "Alex's Read" column dropped (de-busying Q2): its prose only
                // restated the KPI row above. Actions stand alone, full width,
                // non-compact so the detail lines carry the specifics.
                React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: 1, minHeight: 0, overflow: 'hidden' } },
                    React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', fontWeight: 700, color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.08em' } }, 'Action Items'),
                    ...actions.slice(0, 5).map((a, i) => renderActionBtn(a, 'xxl-' + i)),
                ),
            ),
        );
    }

    // Default: tall layout
    return React.createElement('div', { style: cardStyle },
        header(),
        React.createElement('div', { style: { padding: '16px 20px', flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' } },
            React.createElement('div', { style: { fontSize: 'var(--text-body, 1rem)', color: 'var(--silver)', lineHeight: 1.75, marginBottom: '20px', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 6, WebkitBoxOrient: 'vertical', flexShrink: 0 } }, briefText),
            React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
                ...actions.slice(0, 5).map((a, i) => renderActionBtn(a, 'def-' + i)),
            ),
        ),
    );
}

// ══════════════════════════════════════════════════════════════════
// FieldNotesWidget — Scout/War Room session log feed (v2)
// Groups entries by type (icon-derived) so users see a clear breakdown.
// All sizes are no-scroll: smaller sizes show counts/last entry, larger
// sizes show grouped sections with cap on entries per group.
// ══════════════════════════════════════════════════════════════════
function FieldNotesWidget({ size = 'lg', navigateWidget }) {
    const [fieldEntries, setFieldEntries] = useState([]);
    useEffect(() => {
        const fallback = () => {
            try {
                const raw = localStorage.getItem('scout_field_log_v1');
                if (raw) { const parsed = JSON.parse(raw); if (Array.isArray(parsed)) setFieldEntries(parsed.slice(0, 30)); }
            } catch {}
        };
        if (window.OD?.loadFieldLog) {
            window.OD.loadFieldLog(null, 30).then(data => {
                if (data && data.length) setFieldEntries(data);
                else fallback();
            }).catch(fallback);
        } else {
            fallback();
        }
    }, []);

    // Group entries by their `category` field (set when the action is logged).
    // Fall back to source-based grouping when category is missing.
    const CATEGORY_META = {
        roster:    { label: 'Roster moves',  color: 'var(--good)' },
        trade:     { label: 'Trade activity', color: 'var(--k-7c6bf8, #7c6bf8)' },
        waiver:    { label: 'Waiver moves',  color: 'var(--k-00c8b4, #00c8b4)' },
        draft:     { label: 'Draft prep',     color: 'var(--warn)' },
        research:  { label: 'Research',       color: 'var(--gold)' },
        league:    { label: 'League intel',   color: 'var(--info)' },
        scout:     { label: 'Scout sessions', color: 'var(--k-00c8b4, #00c8b4)' },
        warroom:   { label: 'War Room',       color: 'var(--gold)' },
    };
    const classify = (e) => {
        const cat = (e.category || '').toLowerCase();
        if (cat && CATEGORY_META[cat]) return { key: cat, ...CATEGORY_META[cat] };
        // Fallback by source
        const fallback = e.source === 'warroom' ? 'warroom' : 'scout';
        return { key: fallback, ...CATEGORY_META[fallback] };
    };

    // Group entries by type, sorted by recency within
    const groups = useMemo(() => {
        const out = {};
        (fieldEntries || []).forEach(e => {
            const r = classify(e);
            if (!out[r.key]) out[r.key] = { key: r.key, label: r.label, color: r.color, entries: [] };
            out[r.key].entries.push(e);
        });
        Object.values(out).forEach(g => g.entries.sort((a, b) => (b.ts || 0) - (a.ts || 0)));
        return Object.values(out).sort((a, b) => b.entries.length - a.entries.length);
    }, [fieldEntries]);

    const totalCount = fieldEntries.length;
    const monoFont = "'JetBrains Mono', monospace";
    const cardStyle = { background: 'var(--black)', border: 'var(--card-border, 1px solid var(--acc-line1, rgba(212,175,55,0.2)))', borderRadius: 'var(--card-radius, 10px)', height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' };
    const openNotes = () => navigateWidget && navigateWidget('fieldNotes');
    const noteCardStyle = { ...cardStyle, cursor: navigateWidget ? 'pointer' : 'default' };

    function fmtTime(ts) {
        if (!ts) return '';
        const d = new Date(ts);
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    }

    function renderEntry(e, i) {
        return React.createElement('div', { key: e.id || i, style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 0', fontSize: 'var(--text-label, 0.75rem)', fontFamily: monoFont, borderBottom: '1px solid var(--ov-2, rgba(255,255,255,0.03))' } },
            React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)' } }, e.icon || '📋'),
            React.createElement('span', { style: { flex: 1, color: 'var(--silver)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, e.text || ''),
            React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--ov-8, rgba(255,255,255,0.4))' } }, fmtTime(e.ts)),
        );
    }

	    function emptyState(opts = {}) {
	        const tight = !!opts.tight;
	        return React.createElement('div', { style: { textAlign: 'center', padding: tight ? '12px 0' : '28px 16px', color: 'var(--silver)', fontFamily: monoFont, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: tight ? '4px' : '8px', height: '100%', boxSizing: 'border-box' } },
	            React.createElement('div', { style: { fontSize: tight ? '1.1rem' : '1.8rem', opacity: 0.55 } }, '📋'),
	            React.createElement('div', { style: { fontSize: tight ? '0.68rem' : '0.82rem', fontWeight: 800, color: 'var(--white)' } }, 'No decisions logged yet'),
	            React.createElement('div', { style: { fontSize: tight ? '0.58rem' : '0.7rem', lineHeight: 1.45, maxWidth: '24ch', opacity: 0.72 } },
	                tight ? 'Notes appear after saved GM actions.' : 'Saved trade, waiver, draft, and Alex decisions will appear here.'),
	            !tight && React.createElement('button', {
	                type: 'button',
	                onClick: e => { e.stopPropagation(); openNotes(); },
	                style: { marginTop: '4px', border: '1px solid var(--acc-line2, rgba(212,175,55,0.35))', background: 'var(--acc-fill2, rgba(212,175,55,0.08))', color: 'var(--gold)', borderRadius: 'var(--card-radius-sm, 8px)', padding: '7px 10px', minHeight: '44px', fontSize: 'var(--text-label, 0.75rem)', fontFamily: monoFont, fontWeight: 800, letterSpacing: '0.04em', cursor: navigateWidget ? 'pointer' : 'default' },
	            }, 'OPEN GM OFFICE'),
	        );
	    }

    // ── SLIM (1×2, ~80×160): big number + proportional category bars ──
    if (size === 'slim') {
        const maxCount = Math.max(...groups.map(g => g.entries.length), 1);
        return React.createElement('div', { onClick: openNotes, title: 'Open GM\'s Office', style: noteCardStyle },
            React.createElement('div', { style: { padding: '8px 8px 4px', textAlign: 'center', flexShrink: 0, borderBottom: '1px solid var(--acc-fill2, rgba(212,175,55,0.08))' } },
                React.createElement('div', { style: { fontFamily: monoFont, fontSize: 'var(--text-label, 0.75rem)', color: 'var(--gold)', letterSpacing: '0.08em', textTransform: 'uppercase', fontWeight: 700, marginBottom: '1px' } }, 'NOTES'),
                React.createElement('div', { style: { fontSize: '1.5rem', fontWeight: 700, color: 'var(--white)', fontFamily: monoFont, lineHeight: 1 } }, totalCount),
            ),
            React.createElement('div', { style: { flex: 1, padding: '6px 6px', display: 'flex', flexDirection: 'column', gap: '4px', overflow: 'hidden' } },
                groups.length === 0
                    ? React.createElement('div', { style: { textAlign: 'center', color: 'var(--silver)', opacity: 0.5, fontSize: 'var(--text-label, 0.75rem)', fontFamily: monoFont, padding: '8px 0' } }, 'No notes yet')
                    : groups.slice(0, 5).map(g => {
                        const pct = (g.entries.length / maxCount) * 100;
                        return React.createElement('div', { key: g.key, style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                            React.createElement('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 'var(--text-label, 0.75rem)', fontFamily: monoFont } },
                                React.createElement('span', { style: { color: g.color, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, g.label.split(' ')[0]),
                                React.createElement('span', { style: { color: 'var(--white)', fontWeight: 700 } }, g.entries.length),
                            ),
                            React.createElement('div', { style: { height: 4, background: 'var(--ov-4, rgba(255,255,255,0.06))', borderRadius: 2, overflow: 'hidden' } },
                                React.createElement('div', { style: { width: pct + '%', height: '100%', background: g.color, transition: '0.3s' } }),
                            ),
                        );
                    }),
            ),
        );
    }

    // ── NARROW (1×4): vertical type counts + a few latest entries ──
    if (size === 'narrow') {
        const latest = fieldEntries.slice(0, 5);
        return React.createElement('div', { onClick: openNotes, title: 'Open GM\'s Office', style: noteCardStyle },
            React.createElement('div', { style: { padding: '8px 8px 6px', borderBottom: '1px solid var(--acc-fill2, rgba(212,175,55,0.1))', flexShrink: 0 } },
                React.createElement('div', { style: { fontFamily: monoFont, fontSize: 'var(--text-label, 0.75rem)', color: 'var(--gold)', letterSpacing: '0.06em', textTransform: 'uppercase', fontWeight: 700 } }, 'FIELD NOTES'),
                React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', marginTop: '1px', fontFamily: monoFont } }, totalCount + ' total'),
            ),
            React.createElement('div', { style: { flex: 1, padding: '6px 8px', display: 'flex', flexDirection: 'column', gap: '6px', overflow: 'hidden' } },
                groups.length === 0 ? emptyState({ tight: true }) : React.createElement(React.Fragment, null,
                    React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } },
                        ...groups.slice(0, 6).map(g => React.createElement('div', { key: g.key, style: { display: 'flex', alignItems: 'center', gap: '4px', fontSize: 'var(--text-label, 0.75rem)', fontFamily: monoFont } },
                            React.createElement('div', { style: { width: 4, height: 4, borderRadius: 2, background: g.color, flexShrink: 0 } }),
                            React.createElement('span', { style: { color: 'var(--silver)', flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, g.label),
                            React.createElement('span', { style: { fontWeight: 700, color: 'var(--white)' } }, g.entries.length),
                        )),
                    ),
                    React.createElement('div', { style: { borderTop: '1px solid var(--ov-4, rgba(255,255,255,0.06))', paddingTop: '4px', flex: 1, minHeight: 0, overflow: 'hidden' } },
                        React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--gold)', letterSpacing: '0.05em', textTransform: 'uppercase', fontWeight: 700, marginBottom: '3px', fontFamily: monoFont } }, 'Recent'),
                        ...latest.map((e, i) => React.createElement('div', { key: i, style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', fontFamily: monoFont, padding: '1px 0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, (e.icon || '·') + ' ' + (e.text || ''))),
                    ),
                ),
            ),
        );
    }

    // ── LG (2×2): grouped sections — top 2 groups, top 3 each ──
    if (size === 'lg') {
        return React.createElement('div', { onClick: openNotes, title: 'Open GM\'s Office', style: noteCardStyle },
            React.createElement('div', { style: { padding: '12px 16px 8px', borderBottom: '1px solid var(--acc-fill2, rgba(212,175,55,0.1))', flexShrink: 0 } },
                React.createElement('div', { style: { fontFamily: monoFont, fontSize: '1rem', color: 'var(--gold)', letterSpacing: '0.08em', textTransform: 'uppercase', fontWeight: 700 } }, 'FIELD NOTES'),
                React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', fontFamily: monoFont, marginTop: '2px' } }, totalCount + ' entries · ' + groups.length + ' types'),
            ),
            React.createElement('div', { style: { padding: '8px 14px', flex: 1, display: 'flex', flexDirection: 'column', gap: '6px', overflow: 'hidden' } },
                groups.length === 0 ? emptyState() :
                    groups.slice(0, 3).map(g => React.createElement('div', { key: g.key, style: { borderLeft: '2px solid ' + g.color, paddingLeft: '8px' } },
                        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '2px' } },
                            React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)', fontWeight: 700, color: g.color, textTransform: 'uppercase', letterSpacing: '0.06em', fontFamily: monoFont } }, g.label),
                            React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--ov-8, rgba(255,255,255,0.4))', fontFamily: monoFont } }, g.entries.length),
                        ),
                        ...g.entries.slice(0, 2).map((e, i) => renderEntry(e, i)),
                    )),
            ),
        );
    }

    // ── TALL (2×4): all groups, more entries each, no scroll ──
    if (size === 'tall') {
        return React.createElement('div', { onClick: openNotes, title: 'Open GM\'s Office', style: noteCardStyle },
            React.createElement('div', { style: { padding: '14px 18px 10px', borderBottom: '1px solid var(--acc-fill2, rgba(212,175,55,0.1))', flexShrink: 0 } },
                React.createElement('div', { style: { fontFamily: monoFont, fontSize: '1.1rem', color: 'var(--gold)', letterSpacing: '0.08em', textTransform: 'uppercase', fontWeight: 700 } }, 'FIELD NOTES'),
                React.createElement('div', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--silver)', fontFamily: monoFont, marginTop: '2px' } }, 'Intel grouped by type · ' + totalCount + ' entries'),
            ),
            React.createElement('div', { style: { padding: '10px 16px', flex: 1, display: 'flex', flexDirection: 'column', gap: '8px', overflow: 'hidden' } },
                groups.length === 0 ? emptyState() :
                    groups.slice(0, 5).map(g => React.createElement('div', { key: g.key, style: { borderLeft: '2px solid ' + g.color, paddingLeft: '8px' } },
                        React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '3px' } },
                            React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)', fontWeight: 700, color: g.color, textTransform: 'uppercase', letterSpacing: '0.06em', fontFamily: monoFont } }, g.label),
                            React.createElement('span', { style: { fontSize: 'var(--text-label, 0.75rem)', color: 'var(--ov-8, rgba(255,255,255,0.4))', fontFamily: monoFont } }, g.entries.length),
                        ),
                        ...g.entries.slice(0, 3).map((e, i) => renderEntry(e, i)),
                    )),
            ),
        );
    }

    return null;
}

// Expose globally so dashboard.js can render them as widgets
window.IntelligenceBriefWidget = IntelligenceBriefWidget;
window.FieldNotesWidget = FieldNotesWidget;
