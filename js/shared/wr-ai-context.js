// ══════════════════════════════════════════════════════════════════
// wr-ai-context.js — WarRoom-owned AI context helpers
//
// Two jobs:
//   1. WR.AIContext — close the ReconAI consistency gap. Calls that stay on
//      the generic dhqAI path are blind to league format and quality gates
//      (see RECONAI-CONSISTENCY-REPORT.md). buildFormatPreamble() produces a
//      compact client-side mirror of the edge function's format + quality
//      blocks to prepend to those context strings. buildStructuredBase()
//      shapes the base payload for structured OD.callAI types
//      (team_diagnosis / insight / dashboard_digest), including the
//      stateHash that keys the server response cache.
//   2. WR.AIFeedback — the learning-loop capture point. Fire-and-forget
//      thumbs/acted signals to the ai-feedback edge function via the shared
//      Supabase client. Fails silently: feedback must never break UX.
// ══════════════════════════════════════════════════════════════════
(function () {
    'use strict';
    window.WR = window.WR || {};

    function detectFormat(league) {
        const positions = league?.roster_positions || league?.rosterPositions || [];
        const rp = positions.map(slot => window.App?.StartSit?.normSlot?.(slot) || String(slot || '').trim().toUpperCase());
        const scoring = league?.scoring_settings || league?.scoringSettings || {};
        const sfSlots = rp.filter(s => ['SUPER_FLEX', 'SUPERFLEX', 'OP', 'SFLEX', 'WRTQ', 'Q/W/R/T', 'QB_FLEX'].includes(s)).length;
        const idpSlots = rp.filter(s => ['IDP', 'IDP_FLEX', 'DL', 'LB', 'DB', 'DE', 'DT', 'NT', 'IDL', 'EDGE', 'CB', 'S', 'SS', 'FS', 'OLB', 'ILB', 'MLB'].includes(s)).length;
        const recBonus = scoring.rec || 0;
        const teBonus = scoring.bonus_rec_te || scoring.rec_te || 0;
        return {
            isSuperFlex: sfSlots > 0,
            numQBSlots: rp.filter(s => s === 'QB').length + sfSlots,
            isTEP: teBonus > 0,
            tePremiumBonus: teBonus,
            isIDP: idpSlots > 0,
            idpSlots,
            numRBSlots: rp.filter(s => s === 'RB').length,
            scoringType: recBonus >= 1 ? 'ppr' : recBonus >= 0.5 ? 'half_ppr' : recBonus > 0 ? 'custom' : 'std',
        };
    }

    // Never infer retention rules from roster strength or dynasty scores.
    function keeperRules(league) {
        const candidates = [league?.settings?.max_keepers, league?.settings?.keeper_count, league?.metadata?.keeper_count];
        const raw = candidates.find(v => v !== null && v !== undefined && v !== '');
        const n = Number(raw);
        return { slots: raw !== undefined && Number.isInteger(n) && n >= 0 ? n : null,
            costsKnown: false, eligibilityKnown: false,
            valuationBasis: 'Uncalibrated 60% dynasty / 40% rest-of-season blend; not keeper surplus or next-season projection' };
    }

    function decisionContext(league, roster) {
        const override = window.App?.Intelligence?.getLeagueTypeOverride?.(league);
        const resolved = window.App?.LeagueSkin?.build?.({ league });
        const raw = league?.type ?? league?.league_type ?? league?.settings?.type ?? league?.metadata?.type;
        const normalized = ({ 0: 'redraft', 1: 'keeper', 2: 'dynasty', 3: 'chopped' })[raw] || String(raw || '').toLowerCase();
        const detected = override || resolved?.type || normalized;
        const week = window.App?.WeeklyProj?.currentWeek?.() ?? window.S?.nflState?.week ?? window.S?.currentWeek ?? window.S?.nflState?.display_week ?? null;
        const access = window.App?.LeagueSkin?.decisionAccess?.(league, roster, week);
        const leagueType = ['redraft', 'keeper', 'dynasty', 'chopped', 'best_ball'].includes(detected) ? detected : 'unknown';
        return {
            version: 2, leagueId: league?.league_id || league?.id || null,
            leagueType, season: league?.season || null,
            week, phase: resolved?.phase || league?.status || null,
            rosterPositions: league?.roster_positions || league?.rosterPositions || [],
            scoringSettings: league?.scoring_settings || league?.scoringSettings || {},
            canTrade: leagueType !== 'chopped' && (access?.canTrade ?? Number(league?.settings?.disable_trades || 0) !== 1),
            canAdd:access?.canAdd ?? true,
            keeperRules: leagueType === 'keeper' ? keeperRules(league) : null,
        };
    }

    function buildFormatPreamble(league, roster) {
        const fmt = detectFormat(league);
        const context = decisionContext(league, roster);
        const lines = ['Decision context: ' + JSON.stringify(context)];
        if (context.leagueType === 'redraft') lines.push('REDRAFT: optimize this week and the remaining fantasy season. Do not recommend multi-year rebuilds, youth stashes for future seasons, or future rookie picks. Separate immediate lineup benefit from rest-of-season value.');
        else if (context.leagueType === 'keeper') lines.push('KEEPER: separate winning this season from next-season retention. Keeper decisions need slot count, player eligibility, round/salary cost, escalation and alternatives. Unknown costs are not free. A blended player score is only a shortlist signal, not a final keep/cut verdict.');
        else if (context.leagueType === 'chopped') lines.push('CHOPPED: prioritize surviving the next elimination and waiver opportunities. No trades, future picks or rebuilding.');
        else if (context.leagueType === 'best_ball') lines.push('BEST BALL: automatic scoring; do not suggest manual start/sit changes. Confirm transaction rules before suggesting moves.');
        else if (context.leagueType === 'unknown') lines.push('League retention format is unknown. Do not assume dynasty; ask for the format when it changes the answer.');
        if (!context.canTrade) lines.push('Trades are disabled: do not propose trades.');
        if (fmt.numQBSlots > 1) lines.push(`${fmt.numQBSlots} QB-eligible slots: compare available starters and alternatives. No fixed scarcity multiplier or automatic priority overriding actual needs.`);
        if (fmt.isTEP) lines.push(`TE receiving bonus: ${fmt.tePremiumBonus}. Use the supplied league-scored values; do not add a second arbitrary premium.`);
        lines.push('EVIDENCE: Use supplied statistics and dated sources. Missing projections, injury updates, ownership, lineup locks, keeper costs or budgets are unknown, not zero. Do not claim live news without retrieved evidence. Do not invent availability, bids or acceptance probabilities.');
        if (context.canAdd === false) lines.push('Waiver additions are closed. Do not recommend a claim, an add/drop, or a bid.');
        else lines.push('WAIVERS: compare legal available adds to the actual drop and starting alternatives, scoring, role, roster depth and remaining budget. No universal DHQ/PPG/age cutoff; useful streamers and role changes can have low historical scores. Recommend holding when no supported improvement exists.');
        lines.push('ANSWER: lead with the decision, its evidence and the main tradeoff. Label estimates and the specific missing fact that could change the call. Respect the requested response format.');
        return '--- LEAGUE DECISION RULES ---\n' + lines.join('\n') + '\n';
    }

    // Cheap stable hash (djb2) — keys the localStorage + server caches to the
    // league's current state. The server re-hashes the full context anyway.
    function hashString(str) {
        let h = 5381;
        for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) >>> 0;
        return h.toString(36);
    }

    // Sort set-like memberships, never the lineup or its slot order. Keep
    // missing feeds distinct from a confirmed empty list. Only the local
    // fingerprint sees other rosters and viewer IDs, never the AI prompt.
    const membership = value => Array.isArray(value) ? value.map(String).sort() : value;
    function rosterState(team) {
        if (!team) return null;
        return [
            team.roster_id, team.owner_id, membership(team.co_owners), team.season,
            team.settings, team.locked, team.waiver_budget_used, team.starters,
            ...['players','taxi','reserve','ir','keepers','locked_players','protected_players'].map(key => membership(team[key])),
        ];
    }
    function rosterStates(teams) {
        return Array.isArray(teams)
            ? teams.map(rosterState).sort((a, b) => String(a?.[0]).localeCompare(String(b?.[0]))) : null;
    }
    function sortedKeys(_key, value) {
        return value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value;
    }
    function stateHashFor(league, roster, extra) {
        const state = window.S || {};
        const id = league?.league_id ?? league?.id;
        const active = id != null && String(state.currentLeagueId) === String(id);
        const parts = [
            decisionContext(league, roster), league?.platform, league?.settings, league?.status, league?._portfolioStale,
            membership(league?.locked_players), membership(league?.protected_players), league?.tradedPicks,
            state.user?.user_id, active ? state.myRosterId : null, state.nflState?.season, state.nflState?.week, state.nflState?.display_week,
            rosterState(roster), rosterStates(league?.rosters), active ? rosterStates(state.rosters) : null,
            extra ?? '',
        ];
        return hashString(JSON.stringify(parts, sortedKeys));
    }

    function teamRecord(assessment, roster) {
        if (assessment?.recordLabel) return assessment.recordLabel;
        const stats = roster?.settings || assessment;
        const parts = [stats?.wins, stats?.losses, stats?.ties ?? 0];
        if (!parts.every(n => (typeof n === 'number' || typeof n === 'string' && n.trim()) && Number.isSafeInteger(Number(n)) && Number(n) >= 0)) return '—';
        const [wins, losses, ties] = parts.map(Number);
        return window.App?.SportsScore?.record?.({ wins, losses, ties }) || [wins, losses, ...(ties ? [ties] : [])].join('–');
    }

    // Base payload for structured OD.callAI types. The edge function's
    // detectLeagueFormat/buildTeamModeBlock read exactly these field names.
    function buildStructuredBase(league, assessment, roster) {
        // GM Strategy — the canonical serialized plan (WR.GmMode.promptBlock):
        // mode directive, timeline, floor, postures, positions, sell rules,
        // untouchable names. '' when no strategy is saved / gm-mode not loaded.
        // The edge function reads ctx.gmStrategy (team_diagnosis + insight).
        // Folded into stateHash so a strategy edit busts the response caches.
        let gmStrategy = '';
        try {
            gmStrategy = window.WR?.GmMode?.promptBlock?.(league?.league_id || league?.id) || '';
        } catch (e) { /* gm-mode optional */ }
        const context = decisionContext(league, roster);
        const healthBasis = assessment?.healthBasis || 'unavailable';
        const rated = healthBasis === 'scoring-and-depth' && Number.isFinite(assessment?.healthScore);
        const record = teamRecord(assessment, roster);
        return {
            leagueId: context.leagueId,
            leagueName: league?.name || '',
            decisionContext: context,
            leagueType: context.leagueType,
            rosterPositions: context.rosterPositions,
            roster_positions: context.rosterPositions,
            scoringSettings: context.scoringSettings,
            scoring_settings: context.scoringSettings,
            record,
            healthBasis,
            depthScore: assessment?.depthScore ?? null,
            teamTier: rated ? assessment.tier ?? null : null,
            teamWindow: rated && record !== '—' && record !== '0–0' ? assessment.tradeWindow || assessment.window || null : null,
            healthScore: rated ? assessment.healthScore : null,
            gmStrategy,
            stateHash: stateHashFor(league, roster, gmStrategy),
        };
    }

    window.WR.AIContext = { detectFormat, keeperRules, decisionContext, buildFormatPreamble, buildStructuredBase, stateHashFor };

    // ── Learning-loop feedback capture ────────────────────────────────
    const _sentKeys = new Set();

    async function send(args) {
        try {
            const { leagueId, surface, recId, action, subject } = args || {};
            if (!surface || !recId || !action) return false;
            const key = `${surface}|${recId}|${action}`;
            if (_sentKeys.has(key)) return true; // session-level dedupe
            const client = window.OD && typeof window.OD.getClient === 'function' ? window.OD.getClient() : null;
            if (!client || !client.functions || typeof client.functions.invoke !== 'function') return false;
            _sentKeys.add(key);
            const { error } = await client.functions.invoke('ai-feedback', {
                body: { leagueId: leagueId || null, surface, recId: String(recId).slice(0, 200), action, subject: subject || null },
            });
            if (error) { _sentKeys.delete(key); return false; }
            return true;
        } catch (e) {
            return false;
        }
    }

    window.WR.AIFeedback = { send };
})();
