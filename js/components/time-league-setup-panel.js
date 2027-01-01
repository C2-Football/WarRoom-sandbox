// ══════════════════════════════════════════════════════════════════
// js/components/time-league-setup-panel.js — window.WrTimeLeagueSetupPanel
// Player-first lobby and league builder for The Vault. The first choice is
// now the way somebody wants to play (solo or with friends); commissioner
// details remain available without blocking the fast path into a draft.
// ══════════════════════════════════════════════════════════════════
(function () {
    'use strict';
    const { useState, useMemo, useEffect, useRef } = React;
    const h = React.createElement;

    const EraRules = window.App.TimeLeagueEraRules;
    const Engine = window.App.TimeLeagueEngine;
    const AI = window.App.TimeLeagueAI;

    const ROSTER_PRESET_OPTIONS = [
        { id: 'compact', label: 'Compact', detail: 'QB1 · RB1 · WR1 · FLEX1 · BN2', slots: { QB: 1, RB: 1, WR: 1, FLEX: 1, BN: 2 } },
        { id: 'standard', label: 'Standard', detail: 'QB1 · RB2 · WR2 · TE1 · FLEX1 · K1 · DEF1 · BN3', slots: { QB: 1, RB: 2, WR: 2, TE: 1, FLEX: 1, K: 1, DEF: 1, BN: 3 } },
        { id: 'deep', label: 'Deep', detail: 'QB1 · RB2 · WR3 · TE1 · FLEX2 · BN5', slots: { QB: 1, RB: 2, WR: 3, TE: 1, FLEX: 2, BN: 5 } },
    ];
    const SCORING_PRESET_OPTIONS = [
        { id: 'half', label: 'Half-PPR', detail: '4 pass TD · 0.5/rec · 0.1/rush-rec yd · 0.04/pass yd · -2 TO', scoring: { passTd: 4, reception: 0.5, rushRecYd: 0.1, passingYd: 0.04, turnover: -2 } },
        { id: 'ppr', label: 'Full PPR', detail: '4 pass TD · 1.0/rec · 0.1/rush-rec yd · 0.04/pass yd · -2 TO', scoring: { passTd: 4, reception: 1, rushRecYd: 0.1, passingYd: 0.04, turnover: -2 } },
        { id: 'standard', label: 'Standard', detail: '4 pass TD · no PPR · 0.1/rush-rec yd · 0.04/pass yd · -2 TO', scoring: { passTd: 4, reception: 0, rushRecYd: 0.1, passingYd: 0.04, turnover: -2 } },
    ];
    const ERA_MODE_OPTIONS = [
        { id: 'position-roulette', icon: '✦', label: 'Position Roulette', eyebrow: 'THE VAULT ORIGINAL', blurb: 'Every position is dealt a surprise decade.', tone: 'roulette' },
        { id: 'any-era', icon: '∞', label: 'All-Era Classic', eyebrow: 'THE FULL VAULT', blurb: 'Every season since 1970 can be drawn.', tone: 'classic' },
        { id: 'selected-decades', icon: '◫', label: 'Decade Draft', eyebrow: 'YOUR FOOTBALL ERA', blurb: 'Draft from one or more decades.', tone: 'decades' },
    ];

    const DRAFT_FORMATS = [
        { id: 'snake', label: 'Snake', detail: 'The order reverses each round.' },
        { id: 'linear', label: 'Linear', detail: 'The same order every round.' },
        { id: 'auction', label: 'Auction', detail: 'Nominate a legend. Everyone can bid.' },
    ];
    const DRAFT_SECONDS = [0, 15, 30, 60, 90, 120, 180, 300];
    const AI_PACES = [[0.5, 'Fastest'], [1, 'Fast'], [2, 'Standard'], [4, 'Relaxed'], [8, 'Take your time']];

    // Stable colors for new rivals. Existing leagues and edited uniforms are
    // never repainted on reload or when a manager changes strategy.
    const rivalColors = {
        warlord: ['#c83243', '#ffdb87'], archivist: ['#2353a5', '#eef5ff'], gambler: ['#8c44b0', '#ffd57f'],
        steward: ['#c79a5c', '#182e36'], broker: ['#099782', '#caffef'], scout: ['#e5712b', '#221a21'],
        tactician: ['#4894d7', '#142f53'], grinder: ['#626b77', '#ffcd6e'], showman: ['#ed6092', '#f8e4bf'],
        contrarian: ['#9abc51', '#152f27'], alchemist: ['#645fe5', '#d8feff'], sentinel: ['#233146', '#b4def3'],
    };
    function rivalSeat(seat) {
        const colors = rivalColors[seat.aiPersona];
        return colors ? { ...seat, helmet: { ...seat.helmet, shellColor: colors[0], accentColor: colors[1],
            facemaskColor: colors[1], stripe: true, stripeStyle: 'single', stripeColor: colors[1] } } : seat;
    }
    const defaultSeatsFor = (playMode) => window.TimeLeagueUtils.defaultSeats().map((seat, index) => ({
        ...(playMode === 'solo' && index ? rivalSeat(seat) : seat),
        name: playMode === 'friends' && index > 0 ? `Friend ${index}` : seat.name,
        manager: playMode === 'friends' || index === 0 ? 'human' : 'ai',
    }));

    const SETUP_STEPS = ['Play', 'Rules', 'Era', 'Draft', 'Team', 'Review'];
    const STEP_TITLES = ['How will you play?', 'Positions & scoring', 'Choose your era', 'Set your draft', 'Make it your team', 'Ready for the draft?'];
    const REVIEW = SETUP_STEPS.indexOf('Review');
    const POSITION_LABELS = { QB: 'QB', RB: 'RB', WR: 'WR', TE: 'TE', FLEX: 'Flex', SUPER_FLEX: 'Superflex', K: 'K', DEF: 'D/ST', BN: 'Bench' };
    function SetupStep({ id, active, children }) {
        return h('section', { className: 'tl-builder-section tl-wizard-step', id, hidden: !active }, children);
    }

    function PersonaMeterRow({ label, value }) {
        const clamped = Math.max(0, Math.min(100, value));
        return h('div', { className: 'tl-persona-meter' },
            h('span', { className: 'tl-label' }, label),
            h('span', { className: 'track' }, h('span', { style: { width: `${clamped}%` } })),
            h('span', { className: 'tabular' }, clamped));
    }

    const scoutTell = (format, seat) => (format === 'auction' && AI.auctionTell?.(null, seat)) || AI.AI_PERSONAS[seat.aiPersona]?.tell;
    function PersonalityGuide({ draftFormat } = {}) {
        const personas = Object.entries(AI.AI_PERSONAS);
        const [selected, setSelected] = useState(personas[0][0]);
        const persona = AI.AI_PERSONAS[selected] || personas[0][1];
        return h('details', { className: 'tl-personality-guide' },
            h('summary', null, 'Meet the personalities', h('span', null, `${personas.length} styles`)),
            h('div', { className: 'tl-personality-guide-body' },
                h('label', { className: 'tl-field' },
                    h('select', { className: 'tl-select', 'aria-label': 'Explore a personality', value: selected, onChange: event => setSelected(event.target.value) },
                        personas.map(([id, item]) => h('option', { key: id, value: id }, item.label)))),
                h('p', null, scoutTell(draftFormat, { manager: 'ai', aiPersona: selected })),
                h('div', { className: 'tl-personality-guide-meters' },
                    h(PersonaMeterRow, { label: 'Aggression', value: persona.aggression }),
                    h(PersonaMeterRow, { label: 'Patience', value: persona.patience }),
                    h(PersonaMeterRow, { label: 'Risk', value: persona.riskTolerance }))));
    }

    function LeagueCard({ entry, online, onOpen, onDelete }) {
        const [confirming, setConfirming] = useState(false);
        const phase = entry.phase || 'draft';
        const tone = phase === 'draft' ? 'warn' : phase === 'season' ? 'info' : 'gold';
        const nextStep = phase === 'draft' ? Number.isInteger(entry.draftPickCount) && entry.draftTotalPicks ? `${entry.draftPickCount} of ${entry.draftTotalPicks} picks saved` : 'Your draft is waiting'
            : phase === 'complete' ? 'Season record saved'
                : ({ claims: 'Planning window open', lineup: 'Set your lineup', ready: 'Lineups locked · ready for game day', postgame: 'Final score saved · review the recap' })[entry.weekStage] || 'Continue your season';
        return h('article', { className: 'tl-season-card' },
            h('div', { className: `tl-season-mark ${online ? 'friends' : 'solo'}` }, online ? '◆' : 'V'),
            h('div', { className: 'tl-season-copy' },
                h('div', { className: 'tl-season-name' }, entry.name),
                h('p', { className: 'tl-season-next' }, entry.teamName ? `${entry.teamName} · ${nextStep}` : nextStep),
                h('div', { className: 'tl-season-meta' },
                    h('span', { className: `tl-pill ${tone}` }, phase.toUpperCase()),
                    h('span', null, online ? 'FRIENDS LEAGUE' : 'THIS BROWSER'),
                    phase === 'season' && h('span', null, `WEEK ${entry.weekStage === 'postgame' ? Math.max(1, (entry.currentWeek ?? 1) - 1) : entry.currentWeek ?? 1}`),
                    Number.isInteger(entry.completedWeeks) && phase !== 'draft' && h('span', null, `${entry.completedWeeks}${entry.totalWeeks ? `/${entry.totalWeeks}` : ''} WEEKS SAVED`),
                    h('span', null, `${entry.teamCount ?? 0} TEAMS`))),
            confirming
                ? h('div', { className: 'tl-season-actions' },
                    h('button', { type: 'button', className: 'tl-btn danger', onClick: () => onDelete(entry.leagueId) }, 'DELETE'),
                    h('button', { type: 'button', className: 'tl-btn', onClick: () => setConfirming(false) }, 'KEEP'))
                : h('div', { className: 'tl-season-actions' },
                    h('button', { type: 'button', className: 'tl-btn primary', onClick: onOpen }, phase === 'draft' ? 'ENTER DRAFT →' : phase === 'complete' ? 'SEASON RECORD →' : 'CONTINUE →'),
                    !online && h('button', { type: 'button', className: 'tl-btn icon', 'aria-label': `Delete ${entry.name}`, onClick: () => setConfirming(true) }, '•••')));
    }

    function LeagueShelf({ index, onlineIndex, onOpen, onDelete, onOpenOnline }) {
        if (!index.length && !onlineIndex.length) return null;
        return h('section', { className: 'tl-season-shelf', 'aria-label': 'Saved leagues' },
            h('div', { className: 'tl-season-list' },
                index.map((entry) => h(LeagueCard, { key: entry.leagueId, entry, onOpen: () => onOpen(entry.leagueId), onDelete })),
                onlineIndex.map((entry) => h(LeagueCard, { key: entry.rowId, entry, online: true, onOpen: () => onOpenOnline(entry.rowId) }))));
    }

    function PlayModeCard({ id, selected, onClick }) {
        const friends = id === 'friends';
        return h('button', { type: 'button', 'aria-pressed': selected, className: `tl-play-mode ${id}${selected ? ' selected' : ''}`, onClick },
            h('span', { className: 'tl-play-icon' }, friends ? 'II' : 'I'),
            h('span', { className: 'tl-play-copy' },
                h('span', { className: 'tl-play-topline' }, h('strong', null, friends ? 'Play with Friends' : 'Play Solo')),
                h('small', null, friends ? '2–12 managers · synced live' : 'CPU rivals · saved on this device')),
            h('span', { className: 'tl-radio-dot' }));
    }

    function EraModeCard({ option, selected, onClick }) {
        return h('button', { type: 'button', 'aria-pressed': selected, className: `tl-era-mode ${option.tone}${selected ? ' selected' : ''}`, onClick },
            h('span', { className: 'tl-era-icon' }, option.icon),
            h('span', { className: 'tl-era-copy' },
                h('strong', null, option.label),
                h('span', null, option.blurb)));
    }

    function LeagueBuilder({ onCreate, onCreateOnline, onOpenOnline, onlineIndexState, onBack, active = true }) {
        const [playMode, setPlayMode] = useState('solo');
        const [creating, setCreating] = useState(false);
        const [createError, setCreateError] = useState(null);
        const createInFlight = useRef(false);
        const [name, setName] = useState('');
        const [seats, setSeats] = useState(() => defaultSeatsFor('solo'));
        const identityTouched = useRef(false);
        const [identityStatus, setIdentityStatus] = useState('');
        const identityUser = window.App.OD?.getCurrentUserId?.() || null;
        useEffect(() => {
            let cancelled = false;
            const Profile = window.App.TimeLeagueProfile;
            if (!Profile) return undefined;
            // Cloud defaults may arrive after editing starts. Never replace an edited team.
            Profile.get().then(result => {
                if (cancelled || !result.ok || identityTouched.current || !Profile.hasSaved()) return;
                const identity = Profile.teamDefaults();
                if (identity) setSeats(previous => previous.map((seat, index) => index ? seat : { ...seat, ...identity }));
            }).catch(() => { if (!cancelled) setIdentityStatus('Your saved design is unavailable. You can still create your team here.'); });
            return () => { cancelled = true; };
        }, [identityUser]);
        const useSavedIdentity = async () => {
            const Profile = window.App.TimeLeagueProfile;
            const userAtStart = window.App.OD?.getCurrentUserId?.() || null;
            setIdentityStatus('Loading your saved design…');
            let result;
            try { result = await Profile.get(); }
            catch { result = { ok: false, error: 'Could not load your saved design. Try again.' }; }
            if ((window.App.OD?.getCurrentUserId?.() || null) !== userAtStart) return;
            const identity = result.ok && Profile.teamDefaults();
            if (!identity) { setIdentityStatus(result.error || 'Save your team design in My profile first.'); return; }
            identityTouched.current = true;
            setSeats(previous => previous.map((seat, index) => index ? seat : { ...seat, ...identity }));
            setIdentityStatus('Your saved team design is ready.');
        };
        const [rosterPreset, setRosterPreset] = useState('standard');
        const [scoringPreset, setScoringPreset] = useState('half');
        const [eraAdjusted, setEraAdjusted] = useState(false);
        const [eraMode, setEraMode] = useState('position-roulette');
        const [eraDecades, setEraDecades] = useState([]);
        const [playoffTeams, setPlayoffTeams] = useState(4);
        const [advancementMode, setAdvancementMode] = useState('commissioner');
        const [gateHours, setGateHours] = useState(24);
        const [waiversEnabled, setWaiversEnabled] = useState(true);
        const [waiverMode, setWaiverMode] = useState('priority');
        const [faabBudget, setFaabBudget] = useState(100);
        const [tradesEnabled, setTradesEnabled] = useState(true);
        const [aiDifficulty, setAiDifficulty] = useState('veteran');
        const [draftFormat, setDraftFormat] = useState('snake');
        const [draftOrderMode, setDraftOrderMode] = useState('random');
        // Seat identity stays tied to its manager even when draft positions change.
        const [draftSeatOrder, setDraftSeatOrder] = useState([]);
        const [draftPickSeconds, setDraftPickSeconds] = useState(60);
        const [draftAiSeconds, setDraftAiSeconds] = useState(2);
        const [draftAuctionBudget, setDraftAuctionBudget] = useState(200);

        const [customSlots, setCustomSlots] = useState(null);
        const [customStats, setCustomStats] = useState({});
        const [bonuses, setBonuses] = useState([['passYd',300],['passYd',400],['rushYd',100],['rushYd',200],['recYd',100],['recYd',200]].map(([stat, threshold]) => ({ stat, threshold, points: 0 })));
        const [customExtended, setCustomExtended] = useState(null);
        const [qbLimit, setQbLimit] = useState(window.TimeLeagueUtils.MAX_QUARTERBACKS);
        const [hiddenYears, setHiddenYears] = useState(true);
        // Keep incomplete edits out of the rules engine. In particular, "2" and "27"
        // are valid steps toward a $275 budget, even though neither is a legal budget.
        const [edits, setEdits] = useState({});
        const discardEdits = prefix => setEdits(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => prefix.endsWith('-') ? !key.startsWith(prefix) : key !== prefix)));
        const invalidFields = [];
        const numberField = (key, value, commit, { min, max, label, page = /^(roster|points|bonus)-/.test(key) ? 1 : REVIEW } = {}) => {
            const id = `vault-rule-${key}`;
            const integer = min !== undefined;
            const edit = edits[key];
            const valid = raw => raw.trim() !== '' && Number.isFinite(Number(raw)) &&
                (!integer || (Number.isInteger(Number(raw)) && Number(raw) >= min && Number(raw) <= max));
            const invalid = Boolean(edit);
            if (invalid) invalidFields.push({ key, id, page });
            const message = invalid && edit.touched;
            return h(React.Fragment, null,
                h('input', { id, className: 'tl-input', type: 'number', step: integer ? 1 : 'any', min, max,
                    inputMode: integer ? 'numeric' : undefined, value: edit?.raw ?? value, required: true,
                    'aria-label': label, 'aria-invalid': message || undefined, 'aria-describedby': message ? `${id}-error` : undefined,
                    onChange: event => {
                        const raw = String(event.target.value);
                        if (valid(raw)) {
                            if (edit) discardEdits(key);
                            commit(Number(raw));
                        } else setEdits(previous => ({ ...previous, [key]: { raw, touched: false } }));
                    },
                    onBlur: () => {
                        if (invalid) setEdits(previous => ({ ...previous, [key]: { ...edit, touched: true } }));
                    } }),
                invalid && h('small', { id: `${id}-error`, className: 'tl-rule-error', role: message ? 'alert' : undefined,
                    style: message ? undefined : { visibility: 'hidden' } },
                    integer ? `Enter a whole number from ${min} to ${max}.` : 'Enter a number.'));
        };
        const needsCorrection = before => {
            const field = invalidFields.find(item => item.page < before);
            if (before > 1 && !hasStarters && (!field || field.page > 1)) {
                setStep(1);
                window.requestAnimationFrame?.(() => window.document?.getElementById('vault-rule-roster-QB')?.focus());
                return true;
            }
            if (!field) return false;
            setStep(field.page);
            setEdits(previous => ({ ...previous, [field.key]: { ...previous[field.key], touched: true } }));
            const input = window.document?.getElementById(field.id);
            for (let parent = input?.parentElement; parent; parent = parent.parentElement) {
                if (parent.tagName === 'DETAILS') parent.open = true;
            }
            window.requestAnimationFrame?.(() => {
                input?.focus({ preventScroll: true });
                input?.closest('label')?.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
            return true;
        };
        const origin = playMode === 'friends' ? 'online' : 'local';
        const rosterOption = ROSTER_PRESET_OPTIONS.find((option) => option.id === rosterPreset) ?? ROSTER_PRESET_OPTIONS[1];
        const scoringOption = SCORING_PRESET_OPTIONS.find((option) => option.id === scoringPreset) ?? SCORING_PRESET_OPTIONS[0];
        const eraRules = useMemo(() => ({
            mode: eraMode,
            decades: eraMode === 'any-era' ? [] : EraRules.ERA_DECADES.filter((decade) => eraDecades.includes(decade.id)).map((decade) => decade.id),
        }), [eraMode, eraDecades]);
        const orderedSeats = useMemo(() => {
            const previous = [...new Set(draftSeatOrder)].filter(index => Number.isInteger(index) && index >= 0 && index < seats.length);
            return [...previous, ...seats.map((_, index) => index).filter(index => !previous.includes(index))];
        }, [draftSeatOrder, seats.length]);
        const settings = useMemo(() => ({
            draftFormat, draftPickSeconds, draftAiSeconds, draftAuctionBudget,
            draftOrderMode, draftTeamOrder: draftOrderMode === 'manual' ? orderedSeats.map(index => `t${index + 1}`) : [],
            rosterSlots: customSlots || rosterOption.slots,
            scoring: { ...scoringOption.scoring, stats: customStats, bonuses, ...(customExtended ? { extended: customExtended } : {}) },
            regularSeasonWeeks: 14 - Math.log2((seats.length >= playoffTeams ? playoffTeams : 2) || 1),
            advancementMode: playMode === 'friends' ? advancementMode : 'commissioner', gateHours,
            playoffTeams: seats.length >= playoffTeams ? playoffTeams : 2,
            maxQuarterbacks: Math.max(qbLimit, (customSlots || rosterOption.slots).QB || 0),
            eraAdjusted, eraRules, waiversEnabled, waiverMode, faabBudget, tradesEnabled, aiDifficulty, hiddenYears,
        }), [draftFormat, draftOrderMode, orderedSeats, draftPickSeconds, draftAiSeconds, draftAuctionBudget, playMode, bonuses, advancementMode, gateHours, customSlots, customStats, customExtended, qbLimit, playoffTeams, seats.length, rosterOption, scoringOption, eraAdjusted, eraRules, waiversEnabled, waiverMode, faabBudget, tradesEnabled, aiDifficulty, hiddenYears]);
        const capacity = Engine.rosterCapacity(settings);
        const starters = capacity - (settings.rosterSlots.BN || 0);
        const hasStarters = starters > 0;
        const positionSummary = Object.entries(POSITION_LABELS).filter(([slot]) => settings.rosterSlots[slot])
            .map(([slot, label]) => settings.rosterSlots[slot] + ' ' + label).join(' · ');
        const scoringSummary = [
            Object.keys(customStats).length || customExtended ? 'Custom scoring' : scoringOption.label,
            (customStats.rec ?? scoringOption.scoring.reception) + ' per catch',
            (customStats.passTd ?? scoringOption.scoring.passTd) + ' per pass TD',
            bonuses.some(bonus => bonus.points) && 'Bonuses', eraAdjusted && 'Era adjusted',
        ].filter(Boolean).join(' · ');
        const humanSeats = seats.filter((seat) => seat.manager === 'human').length;
        const signedIn = onlineIndexState !== 'signed-out' && Boolean(window.App.OD && window.App.OD.getCurrentUserId && window.App.OD.getCurrentUserId());

        const choosePlayMode = (nextMode) => {
            if (nextMode === playMode) return;
            setPlayMode(nextMode);
            setCreateError(null);
            setDraftSeatOrder([]);
            setSeats((previous) => defaultSeatsFor(nextMode).map((seat, index) => index === 0 ? { ...seat, ...previous[0], manager: 'human' } : seat));
        };
        const updateSeat = (target, patch) => {
            if (target === 0) identityTouched.current = true;
            setSeats((previous) => previous.map((seat, index) => {
                if (index !== target) return seat;
                const aiSeat = patch.manager === 'ai' && seat.manager !== 'ai'
                    ? rivalSeat(Engine.defaultAiSeat(index, previous.filter((_, i) => i !== index).map(item => item.name))) : null;
                return { ...seat, ...(aiSeat ? { aiPersona: aiSeat.aiPersona, ...(/^Friend \d+$/.test(seat.name) ? { name: aiSeat.name, helmet: aiSeat.helmet } : {}) } : {}), ...patch };
            }));
        };
        const addSeat = () => setSeats((previous) => {
            if (previous.length >= 12) return previous;
            const aiSeat = rivalSeat(Engine.defaultAiSeat(previous.length, previous.map(seat => seat.name)));
            const seatName = playMode === 'friends' ? `Friend ${previous.length}` : aiSeat.name;
            return [...previous, {
                name: seatName,
                manager: playMode === 'friends' ? 'human' : 'ai',
                aiPersona: aiSeat.aiPersona,
                helmet: playMode === 'friends' ? window.App.TimeLeagueHelmet.defaultHelmet(seatName) : aiSeat.helmet,
            }];
        });
        const removeSeat = (target) => {
            if (seats.length <= 2 || target === 0) return;
            setDraftSeatOrder(orderedSeats.filter(index => index !== target).map(index => index > target ? index - 1 : index));
            setSeats(previous => previous.filter((_, index) => index !== target));
        };
        const moveDraftSeat = (seatIndex, position) => {
            const next = orderedSeats.filter(index => index !== seatIndex);
            next.splice(Math.max(0, Math.min(next.length, position)), 0, seatIndex);
            setDraftSeatOrder(next);
        };
        const toggleDecade = (id) => setEraDecades((previous) => (previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]));

        const startLeague = async () => {
            if (step !== REVIEW || createInFlight.current || needsCorrection(REVIEW + 1)) return;
            createInFlight.current = true;
            setCreating(true);
            setCreateError(null);
            try {
                const built = seats.map((seat, index) => ({
                    name: seat.name.trim() || (seat.manager === 'ai' ? Engine.defaultAiSeat(index).name : index === 0 ? 'My Team' : `Manager ${index + 1}`),
                    manager: seat.manager,
                    ...(seat.manager === 'ai' ? { aiPersona: seat.aiPersona } : {}),
                    helmet: seat.helmet,
                    primaryColor: seat.primaryColor, secondaryColor: seat.secondaryColor, backdrop: seat.backdrop,
                }));
                const leagueName = name.trim() || (playMode === 'friends' ? 'Sunday Time Machine' : 'My Vault Season');
                if (origin === 'local') {
                    await onCreate({ name: leagueName, seats: built, settings });
                    return;
                }
                const result = await onCreateOnline({ name: leagueName, seats: built, settings });
                if (!result?.ok) {
                    const message = result?.error;
                    setCreateError(message && !/^[a-z_]+$/.test(message) ? message : 'Could not create your friends league. Check your connection and try again.');
                    return;
                }
                onOpenOnline(result.rowId);
            } catch (error) {
                setCreateError(error?.message || 'Could not create your league. Your settings are still here; try again.');
            } finally {
                createInFlight.current = false;
                setCreating(false);
            }
        };


        const selectedEra = ERA_MODE_OPTIONS.find((option) => option.id === eraMode) ?? ERA_MODE_OPTIONS[0];
        const opponentSeats = seats.slice(1);
        const [step, setStep] = useState(0);
        const [furthestStep, setFurthestStep] = useState(0);
        const heading = useRef(null);
        const body = useRef(null);
        useEffect(() => {
            if (!active) return;
            if (body.current) body.current.scrollTop = 0;
            body.current?.closest?.('.tl-lobby-wrap')?.scrollIntoView({ block: 'start', behavior: 'auto' });
            heading.current?.focus({ preventScroll: true });
        }, [step, active]);
        const goToStep = next => {
            if (creating || (next > step && needsCorrection(next))) return;
            setStep(next);
            setFurthestStep(previous => Math.max(previous, next));
        };
        return h('section', { className: 'tl-builder tl-wizard', 'aria-busy': creating, 'data-setup-step': step },
            h('header', { className: 'tl-builder-head' },
                h('div', null,
                    h('h2', { ref: heading, tabIndex: -1 }, STEP_TITLES[step])),
                h('nav', { className: 'tl-wizard-progress', 'aria-label': 'League setup progress' },
                    SETUP_STEPS.map((label, index) => h('button', { key: label, type: 'button', disabled: creating || index > furthestStep,
                        'aria-current': step === index ? 'step' : undefined, 'aria-label': `Step ${index + 1}: ${label}`, onClick: () => goToStep(index) }, h('b', null, index + 1), h('span', null, label))))),
            h('p', { className: 'tl-draft-premise', hidden: step !== 0 }, hiddenYears
                ? 'Each player scores from one hidden historical season.'
                : 'Each player’s historical season is revealed after the draft.'),

            h('div', { className: 'tl-wizard-body', ref: body },
            h(SetupStep, { id: 'vault-setup-0', active: step === 0 },
                h('div', { className: 'tl-play-grid' },
                    h(PlayModeCard, { id: 'solo', selected: playMode === 'solo', onClick: () => choosePlayMode('solo') }),
                    h(PlayModeCard, { id: 'friends', selected: playMode === 'friends', onClick: () => choosePlayMode('friends') })),
                playMode === 'friends' && !signedIn && h('div', { className: 'tl-signin-callout' },
                    h('p', null, 'Hosting requires a Dynasty HQ account.'),
                    h('a', { className: 'tl-btn', href: 'login.html?vault=1' }, 'SIGN IN'))),

            h(SetupStep, { id: 'vault-setup-1', active: step === 1 },
                h('div', { className: 'tl-rule-presets' },
                    h('label', null, h('span', null, 'Roster size'),
                        h('select', { className: 'tl-select', value: customSlots ? 'custom' : rosterPreset, onChange: event => {
                            setRosterPreset(event.target.value); setCustomSlots(null); discardEdits('roster-');
                        } }, customSlots && h('option', { value: 'custom', disabled: true }, 'Custom'),
                        ROSTER_PRESET_OPTIONS.map(option => h('option', { key: option.id, value: option.id }, option.label)))),
                    h('label', null, h('span', null, 'Scoring'),
                        h('select', { className: 'tl-select', value: Object.keys(customStats).length || customExtended ? 'custom' : scoringPreset, onChange: event => {
                            setScoringPreset(event.target.value); setCustomStats({}); setCustomExtended(null); discardEdits('points-');
                        } }, (Boolean(Object.keys(customStats).length) || Boolean(customExtended)) && h('option', { value: 'custom', disabled: true }, 'Custom'),
                        SCORING_PRESET_OPTIONS.map(option => h('option', { key: option.id, value: option.id }, option.label))))),
                h('section', { className: 'tl-scoring-editor', 'aria-label': 'Scoring settings' },
                    h('details', { className: 'tl-custom-rules' }, h('summary', null,
                        h('span', null, 'Edit points & bonuses'),
                        h('small', null, (customStats.rec ?? scoringOption.scoring.reception) + ' per catch · ' + (customStats.passTd ?? scoringOption.scoring.passTd) + ' per pass TD')),
                        h('div', { className: 'tl-custom-grid' }, [
                            ['passYd','Passing yard',scoringOption.scoring.passingYd], ['passTd','Passing TD',scoringOption.scoring.passTd], ['passInt','Interception thrown',scoringOption.scoring.turnover],
                            ['rushYd','Rushing yard',scoringOption.scoring.rushRecYd], ['rushTd','Rushing TD',6], ['rec','Reception',scoringOption.scoring.reception],
                            ['recYd','Receiving yard',scoringOption.scoring.rushRecYd], ['recTd','Receiving TD',6], ['fumblesLost','Fumble lost',scoringOption.scoring.turnover], ['twoPointConversions','Two-point conversion',2]
                        ].map(([key,label,fallback]) => h('label', { key }, h('span', null, label), numberField('points-' + key, customStats[key] ?? fallback, value => setCustomStats({ ...customStats, [key]: value }))))),
                        h('details', { className: 'tl-custom-rules' }, h('summary', null, 'Yardage bonuses'),
                            h('p', { className: 'tl-hint' }, 'Bonuses stack across thresholds.'), h('div', { className: 'tl-custom-grid' }, bonuses.map((bonus, index) => h('label', { key: index }, h('span', null, `${bonus.threshold} ${bonus.stat === 'passYd' ? 'passing' : bonus.stat === 'rushYd' ? 'rushing' : 'receiving'} yards`), numberField('bonus-' + index, bonus.points, points => setBonuses(bonuses.map((b, i) => i === index ? { ...b, points } : b))))))),
                        h('details', { className: 'tl-custom-rules' }, h('summary', null, 'Kicking & team defense'),
                            h('p', { className: 'tl-hint' }, 'Team defense scores sacks, takeaways, touchdowns and safeties. Points-allowed tiers are not available. Only stats present in historical game logs can score. Total field goals and distance bands overlap: use one method to avoid double-counting.'),
                            h('div', { className: 'tl-custom-grid' }, window.App.TimeLeagueSeason.EXTENDED_STAT_IDS.filter(key => !key.startsWith('idp_')).map(key => h('label', { key }, h('span', null, ({ fgm: 'Field goal made (total)', fgmiss: 'Field goal missed (total)', xpm: 'Extra point made', xpmiss: 'Extra point missed', sack: 'Defense sack', int: 'Defense interception', ff: 'Defense forced fumble', fr: 'Defense fumble recovery', def_td: 'Defense touchdown', def_st_td: 'Special teams touchdown', safe: 'Defense safety' }[key] || key.replace('fgmiss_', 'Field goal missed ').replace('fgm_', 'Field goal made ').replace('idp_', 'IDP ').replace('tkl_solo','solo tackle').replace('tkl_ast','assisted tackle').replace('tkl_loss','tackle for loss').replace('pass_def','pass defended').replace(/_/g, ' ').replace('50p','50+ yards'))), numberField('points-extended-' + key, (customExtended || window.App.TimeLeagueSeason.REFERENCE_EXTENDED_SCORING)[key] ?? 0, value => setCustomExtended({ ...(customExtended || window.App.TimeLeagueSeason.REFERENCE_EXTENDED_SCORING), [key]: value })))))),
                        h('p', { className: 'tl-hint' }, 'Changing presets resets stat weights. Archive cards keep reference scoring.'))),
                h('section', { className: 'tl-position-editor', 'aria-label': 'Roster positions' },
                    h('div', { className: 'tl-slot-total', role: 'status' }, h('strong', null, 'Positions'),
                        h('span', null, starters + ' starters · ' + (settings.rosterSlots.BN || 0) + ' bench')),
                    h('div', { className: 'tl-slot-inputs' }, Object.entries(POSITION_LABELS).map(([slot, label]) =>
                        h('label', { key: slot, 'data-slot': slot }, h('span', null, label),
                            numberField('roster-' + slot, settings.rosterSlots[slot] || 0, count => setCustomSlots({ ...settings.rosterSlots, [slot]: count }), { min: 0, max: 12, label })))),
                    !hasStarters && h('p', { className: 'tl-rule-error', role: 'alert' }, 'Add at least one starter to continue.'),
                    h('label', { className: 'tl-qb-limit' }, 'Maximum quarterbacks on a roster', numberField('roster-maxQB', settings.maxQuarterbacks, setQbLimit, { min: settings.rosterSlots.QB || 0, max: 12 })),
                    (settings.rosterSlots.K > 0 || settings.rosterSlots.DEF > 0) && h('p', { className: 'tl-hint' }, 'Kickers and team defenses start in 2000.')),
                h('label', { className: 'tl-toggle' }, h('input', { type: 'checkbox', checked: eraAdjusted, onChange: (event) => setEraAdjusted(event.target.checked) }),
                    h('span', null, h('b', null, 'Era-adjusted scoring'), h('small', null, 'Normalize production across decades.')))),

            h(SetupStep, { id: 'vault-setup-2', active: step === 2 },
                h('div', { className: 'tl-era-mode-grid' }, ERA_MODE_OPTIONS.map((option) => h(EraModeCard, {
                    key: option.id, option, selected: eraMode === option.id, onClick: () => setEraMode(option.id),
                }))),
                eraMode !== 'any-era' && h('div', { className: 'tl-decade-picker' },
                    h('div', null, h('b', null, eraMode === 'position-roulette' ? 'Roulette pool' : 'Draftable decades'), h('small', null, eraDecades.length ? `${eraDecades.length} selected` : 'All decades included')),
                    h('div', { className: 'tl-decade-row' }, EraRules.ERA_DECADES.map((decade) => h('button', {
                        key: decade.id, type: 'button', className: eraDecades.includes(decade.id) ? 'selected' : '', onClick: () => toggleDecade(decade.id),
                    }, decade.label)))),
                h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, 'PLAYER YEARS'),
                    h('select', { className: 'tl-select', 'aria-label': 'Player year visibility', value: hiddenYears ? 'hidden' : 'revealed', onChange: event => setHiddenYears(event.target.value === 'hidden') },
                        h('option', { value: 'hidden' }, 'Hidden years · investigate the games'), h('option', { value: 'revealed' }, 'Classic · reveal years after the draft')),
                    h('p', { className: 'tl-hint' }, hiddenYears ? 'The year stays fixed. A single remaining candidate is identified. The final recap reveals unresolved years. AI managers use the same clues.' : 'The drawn year and current-game star clue become visible when the draft ends.'))),

            h(SetupStep, { id: 'vault-setup-3', active: step === 3 },
                h('section', { className: 'tl-draft-setup-rules', 'aria-label': 'Draft rules' },
                    h('h4', null, 'Draft format'),
                    h('div', { className: 'tl-draft-format-options' }, DRAFT_FORMATS.map(option => h('button', {
                        key: option.id, type: 'button', className: `tl-draft-format${draftFormat === option.id ? ' selected' : ''}`,
                        'aria-pressed': draftFormat === option.id, onClick: () => setDraftFormat(option.id),
                    }, h('strong', null, option.label), h('span', null, option.detail)))),
                    h('div', { className: 'tl-draft-order-setup' },
                        h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, draftFormat === 'auction' ? 'Nomination order' : 'Draft order'),
                            h('select', { className: 'tl-select', 'aria-label': 'Draft order mode', value: draftOrderMode, onChange: event => setDraftOrderMode(event.target.value) },
                                h('option', { value: 'random' }, 'Randomize all teams'), h('option', { value: 'manual' }, 'Set the order'))),
                        h('p', { className: 'tl-hint' }, draftOrderMode === 'random'
                            ? 'Order drawn at league creation.'
                            : draftFormat === 'auction' ? 'Nomination order doesn’t restrict bidding.'
                                : draftFormat === 'snake' ? 'Order reverses each round.' : 'Same order each round.'),
                        draftOrderMode === 'manual' && h('ol', { className: 'tl-draft-order-list', 'aria-label': draftFormat === 'auction' ? 'Nomination order' : 'Round one draft order' }, orderedSeats.map((seatIndex, position) => {
                            const seat = seats[seatIndex];
                            const seatName = seat.name.trim() || (seatIndex === 0 ? 'My Team' : `Team ${seatIndex + 1}`);
                            return h('li', { key: seatIndex },
                                h('span', { className: 'tl-draft-order-number tabular', 'aria-hidden': 'true' }, position + 1),
                                h('span', { className: 'tl-draft-order-team' }, h('strong', null, seatName), h('small', null, seatIndex === 0 ? 'YOUR TEAM' : seat.manager === 'ai' ? 'AI MANAGER' : 'HUMAN MANAGER')),
                                h('select', { className: 'tl-select', 'aria-label': `Draft position for ${seatName}`, value: position, onChange: event => moveDraftSeat(seatIndex, Number(event.target.value)) }, orderedSeats.map((_, rank) => h('option', { key: rank, value: rank }, `#${rank + 1}`))));
                        }))),
                    h('div', { className: 'tl-draft-setup-fields' },
                        h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, draftFormat === 'auction' ? 'Nomination & bid clock' : 'Pick clock'),
                            h('select', { className: 'tl-select', 'aria-label': 'Draft clock duration', value: draftPickSeconds, onChange: event => setDraftPickSeconds(Number(event.target.value)) },
                                DRAFT_SECONDS.map(seconds => h('option', { key: seconds, value: seconds }, seconds ? `${seconds} seconds` : 'Off · no timer')))),
                        playMode === 'solo' && h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, 'AI draft pace'),
                            h('select', { className: 'tl-select', 'aria-label': 'AI draft pace', value: draftAiSeconds, onChange: event => setDraftAiSeconds(Number(event.target.value)) },
                                AI_PACES.map(([seconds, label]) => h('option', { key: seconds, value: seconds }, `${label} · ${seconds}s`)))),
                        draftFormat === 'auction' && h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, 'Auction budget per team'),
                            numberField('auction', draftAuctionBudget, setDraftAuctionBudget, { label: 'Auction budget per team', min: 50, max: 1000, page: 3 }))),
                    (draftFormat === 'auction' || draftPickSeconds > 0) && h('p', { className: 'tl-hint' }, draftFormat === 'auction'
                        ? 'Reserve $1 per open spot.' + (draftPickSeconds ? ' Each bid resets the clock.' : '')
                        : 'At timeout, auto-pick uses your queue first, then the board.'))),

            h(SetupStep, { id: 'vault-setup-4', active: step === 4 },
                h('div', { className: 'tl-identity-grid' },
                    h('label', null, h('span', { className: 'tl-label' }, 'League name'), h('input', { className: 'tl-input', value: name, maxLength: 80, placeholder: playMode === 'friends' ? 'Sunday Time Machine' : 'My Vault Season', onChange: (event) => setName(event.target.value) })),
                    h('label', null, h('span', { className: 'tl-label' }, 'Your team & helmet'), h('span', { className: 'tl-team-input' },
                        h(window.TimeLeagueHelmetPicker, { helmet: seats[0].helmet, name: seats[0].name, letter: window.App.TimeLeagueHelmet.monogramFor(seats[0].name), onChange: (helmet) => updateSeat(0, { helmet }) }),
                        h('input', { className: 'tl-input', value: seats[0].name, maxLength: 60, placeholder: 'Name your team', onChange: (event) => updateSeat(0, { name: event.target.value }) })))),
                window.App.TimeLeagueProfile && h('div', { className: 'tl-identity-actions' }, h('button', { type: 'button', className: 'tl-btn', onClick: useSavedIdentity }, 'Use saved team design'), identityStatus && h('span', { role: 'status', className: 'tl-hint' }, identityStatus)),
                h('div', { className: 'tl-rival-preview' },
                    h('div', null, h('span', { className: 'tl-label' }, playMode === 'friends' ? 'Your league' : 'Your AI rivals'), h('b', null, `${seats.length} teams · ${capacity} roster spots each`)),
                    playMode === 'solo' ? h(RivalList, { seats: opponentSeats, draftFormat }) : null,
                    h('div', { className: 'tl-team-count' },
                        h('button', { type: 'button', disabled: seats.length <= 2, 'aria-label': 'Remove last team', onClick: () => removeSeat(seats.length - 1) }, '−'),
                        h('strong', { className: 'tabular' }, seats.length),
                        h('button', { type: 'button', disabled: seats.length >= 12, 'aria-label': 'Add team', onClick: addSeat }, '+')))),

            h(SetupStep, { id: 'vault-setup-5', active: step === 5 },
                h('dl', { className: 'tl-setup-receipt' },
                    [['League', name.trim() || (playMode === 'friends' ? 'Sunday Time Machine' : 'My Vault Season')],
                     ['Your team', seats[0].name || 'My Team'], ['Managers', `${seats.length} teams · ${playMode === 'friends' ? 'Friends league' : 'Solo'}`],
                     ['Era', selectedEra.label], ['Draft', `${DRAFT_FORMATS.find(format => format.id === draftFormat).label} · ${seats.length * capacity} picks${draftFormat === 'auction' ? ` · $${draftAuctionBudget} per team` : ''}`],
                     ['Positions', positionSummary], ['Scoring', scoringSummary]].map(([label, value]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value)))),
                h('button', { type: 'button', className: 'tl-btn tl-edit-rules', onClick: () => goToStep(1) }, 'Edit positions & scoring'),
                h('label', { className: 'tl-playoff-setting' }, h('span', { className: 'tl-label' }, 'SEASON FINISH'),
                    h('select', { className: 'tl-select', value: settings.playoffTeams, onChange: event => setPlayoffTeams(Number(event.target.value)) },
                        h('option', { value: 0 }, 'Standings champion'), h('option', { value: 2 }, 'Top 2 · Championship final'), h('option', { value: 4, disabled: seats.length < 4 }, 'Top 4 · 12 games + playoffs'), h('option', { value: 8, disabled: seats.length < 8 }, 'Top 8 · 11 games + playoffs')),
                    h('p', { className: 'tl-hint' }, `${settings.regularSeasonWeeks} regular-season games · 14 weeks total.${settings.playoffTeams ? ' Higher seed wins a playoff tie.' : ''} Missing game logs score zero.`)),
                playMode === 'friends' && h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, 'WEEKLY ADVANCEMENT'), h('select', { className: 'tl-select', value: advancementMode, onChange: event => setAdvancementMode(event.target.value) }, h('option', { value: 'commissioner' }, 'Commissioner advances'), h('option', { value: 'majority' }, 'Majority vote'), h('option', { value: 'timed' }, 'Timed gates')), advancementMode === 'timed' && numberField('gate', gateHours, setGateHours, { label: 'Hours per gate', min: 1, max: 168 }), h('p', { className: 'tl-hint' }, 'Four stops each week: claims, final roster decisions, game day, and final results. The commissioner can override any gate.', advancementMode === 'timed' && ' Deadlines are checked while a manager has the room open and resume on return.')),
            h('details', { className: 'tl-advanced' },
                h('summary', null, 'Managers, waivers & trades'),
                h('div', { className: 'tl-advanced-body' },
                    h('div', { className: 'tl-field' },
                        h('span', { className: 'tl-label' }, `Managers · ${humanSeats} human · ${seats.length - humanSeats} AI`),
                        seats.map((seat, index) => h('div', { key: index, className: 'tl-seat-row' },
                            h('span', { className: 'tl-label' }, index === 0 ? 'YOU' : `T${index + 1}`),
                            h(window.TimeLeagueHelmetPicker, { helmet: seat.helmet, name: seat.name, letter: window.App.TimeLeagueHelmet.monogramFor(seat.name), onChange: (helmet) => updateSeat(index, { helmet }) }),
                            h('input', { className: 'tl-input', 'aria-label': `Team ${index + 1} name`, value: seat.name, maxLength: 60, placeholder: `Manager ${index + 1}`, onChange: (event) => updateSeat(index, { name: event.target.value }) }),
                            h('select', { className: 'tl-select tl-seat-manager', 'aria-label': `Team ${index + 1} manager type`, disabled: index === 0, value: seat.manager, onChange: (event) => updateSeat(index, { manager: event.target.value === 'ai' ? 'ai' : 'human' }) },
                                h('option', { value: 'human' }, 'HUMAN'), h('option', { value: 'ai' }, 'AI')),
                            seat.manager === 'ai'
                                ? h('select', { className: 'tl-select tl-seat-personality', 'aria-label': `Team ${index + 1} personality`, value: seat.aiPersona, onChange: (event) => updateSeat(index, { aiPersona: window.TimeLeagueUtils.PERSONA_IDS.includes(event.target.value) ? event.target.value : 'steward' }) },
                                    window.TimeLeagueUtils.PERSONA_IDS.map((id) => h('option', { key: id, value: id }, AI.AI_PERSONAS[id].label)))
                                : h('span', { className: 'tl-pill info' }, index === 0 ? 'COMMISSIONER' : 'INVITE'),
                            h('button', { type: 'button', className: 'tl-btn icon', disabled: seats.length <= 2 || index === 0, 'aria-label': `Remove team ${index + 1}`, onClick: () => removeSeat(index) }, '✕')))),
                    seats.some((seat) => seat.manager === 'ai') && h('div', { className: 'tl-field' },
                        h('span', { className: 'tl-label' }, 'AI difficulty'),
                        h('div', { className: 'tl-chip-row' }, Object.keys(AI.AI_DIFFICULTY_LABELS).map((id) => {
                            const tier = AI.AI_DIFFICULTY_LABELS[id];
                            return h('button', { key: id, type: 'button', className: `tl-opt-chip${aiDifficulty === id ? ' selected' : ''}`, onClick: () => setAiDifficulty(id) },
                                h('strong', null, tier.label), h('span', { className: 'tl-opt-detail' }, tier.blurb));
                        })),
                        h(PersonalityGuide, { draftFormat })),
                    h('div', { className: 'tl-toggle-grid' },
                        h('label', { className: 'tl-toggle' }, h('input', { type: 'checkbox', checked: waiversEnabled, onChange: (event) => setWaiversEnabled(event.target.checked) }),
                            h('span', null, h('b', null, 'Waivers'), waiversEnabled && h('small', null, waiverMode === 'faab' ? 'Blind bids' : 'Worst record claims first.'))),
                        h('label', { className: 'tl-toggle' }, h('input', { type: 'checkbox', checked: tradesEnabled, onChange: (event) => setTradesEnabled(event.target.checked) }),
                            h('span', null, h('b', null, 'Trades')))),
                    waiversEnabled && h('div', { className: 'tl-waiver-options' },
                        h('button', { type: 'button', className: waiverMode === 'priority' ? 'selected' : '', 'aria-pressed': waiverMode === 'priority', onClick: () => setWaiverMode('priority') }, 'PRIORITY'),
                        h('button', { type: 'button', className: waiverMode === 'faab' ? 'selected' : '', 'aria-pressed': waiverMode === 'faab', onClick: () => setWaiverMode('faab') }, 'FAAB'),
                        waiverMode === 'faab' && h('label', null, 'FAAB budget ($)', numberField('faab', faabBudget, setFaabBudget, { label: 'FAAB budget ($)', min: 0, max: 1000 }))))))),

            createError && h('div', { role: 'alert', className: 'tl-feedrow caution tl-create-error' }, h('time', null, 'TRY AGAIN'), h('p', null, createError)),
            h('div', { className: 'tl-launch-bar', hidden: step !== REVIEW },
                h('div', null,
                    h('span', { className: `tl-era-icon ${selectedEra.tone}` }, selectedEra.icon),
                    h('p', null, h('b', null, `${selectedEra.label} · ${seats.length} teams`), h('span', null, `${DRAFT_FORMATS.find(format => format.id === draftFormat).label} · ${seats.length * capacity} players drafted · 14 gameweeks`))),
                h('button', { type: 'button', className: 'tl-btn primary tl-launch-btn', onClick: startLeague, disabled: creating || !hasStarters || (origin === 'online' && !signedIn) },
                    creating ? 'CREATING LEAGUE…' : playMode === 'friends' ? 'CREATE & INVITE →' : 'START SOLO DRAFT →')),
            h('footer', { className: 'tl-wizard-nav' },
                h('button', { type: 'button', className: 'tl-btn', disabled: creating, onClick: () => step ? goToStep(step - 1) : onBack?.() }, step ? '← Back' : '← Menu'),
                step === 0 && h('span', { className: 'tl-next-rules' }, 'Up next · Positions & scoring'),
                step < REVIEW && h('button', { type: 'button', className: 'tl-btn primary', disabled: creating || (step === 0 && origin === 'online' && !signedIn), onClick: () => goToStep(step + 1) }, 'Next →')));

    }

    function JoinLeague({ onJoinInvite, children }) {
        const [invitation, setInvitation] = useState('');
        const [error, setError] = useState('');
        const submit = event => {
            event.preventDefault();
            let code = invitation.trim();
            if (/^https?:\/\//i.test(code)) {
                try { code = new URL(code).searchParams.get('tl_invite') || ''; }
                catch { code = ''; }
            }
            if (!code || code.length > 512 || /[\s<>]/.test(code)) {
                setError('Paste the invitation link or seat code your commissioner sent.');
                return;
            }
            setError('');
            onJoinInvite?.(code);
        };
        return h('div', { className: 'tl-join-menu' },
            h('form', { onSubmit: submit, className: 'tl-join-form' },
                h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, 'Invitation link or code'),
                    h('input', { className: 'tl-input', value: invitation, autoComplete: 'off', spellCheck: false, required: true,
                        onChange: event => { setInvitation(event.target.value); setError(''); } })),
                h('button', { type: 'submit', className: 'tl-btn primary', disabled: !invitation.trim() }, 'Open invitation →'),
                error && h('p', { role: 'alert', className: 'tl-hint' }, error)), children);
    }

    // Presets only supply inputs to the same guarded local creation path.
    // Every named opponent is a real seat with the displayed strategy.
    const quickRooms = [
        { title: 'Quick draft', format: 'snake', roster: 'compact', difficulty: 'veteran', era: 'any-era',
            opponents: [1, 2, 6, 4, 5] },
        { title: 'Era roulette', format: 'snake', roster: 'standard', difficulty: 'veteran', era: 'position-roulette',
            opponents: [3, 7, 8, 11, 10] },
        { title: 'Auction night', format: 'auction', roster: 'compact', difficulty: 'allpro', era: 'any-era',
            opponents: [9, 1, 3, 5, 12] },
    ];
    function quickSeason(room, index) {
        const captain = defaultSeatsFor('solo')[0];
        const rivals = room.opponents.map(id => rivalSeat(Engine.defaultAiSeat(id)));
        const seats = [captain, ...rivals.map(seat => seat.name === captain.name ? { ...seat, name: seat.name + ' II' } : seat)];
        const names = new Set(index.map(entry => entry.name));
        let name = room.title;
        for (let n = 2; names.has(name); n++) name = room.title + ' ' + n;
        const rosterSlots = ROSTER_PRESET_OPTIONS.find(option => option.id === room.roster).slots;
        return { name, seats, quick: true, settings: {
            draftFormat: room.format, draftPickSeconds: 0, draftAiSeconds: .5, draftAuctionBudget: 200,
            draftOrderMode: 'manual', draftTeamOrder: seats.map((_, i) => 't' + (i + 1)),
            rosterSlots: { ...rosterSlots }, scoring: { ...SCORING_PRESET_OPTIONS[0].scoring },
            maxQuarterbacks: window.TimeLeagueUtils.MAX_QUARTERBACKS, hiddenYears: true, eraAdjusted: false,
            eraRules: { mode: room.era, decades: [] }, regularSeasonWeeks: 12, playoffTeams: 4,
            waiversEnabled: true, waiverMode: room.format === 'auction' ? 'faab' : 'priority', faabBudget: 100,
            tradesEnabled: true, aiDifficulty: room.difficulty, advancementMode: 'commissioner', gateHours: 24,
        } };
    }
    function RivalList({ seats, draftFormat }) {
        const opponents = seats.filter(seat => seat.manager === 'ai');
        if (!opponents.length) return null;
        const helmet = (seat, size) => h(window.TimeLeagueHelmetIcon, { helmet: seat.helmet,
            letter: window.App.TimeLeagueHelmet.monogramFor(seat.name), size });
        return h('details', { className: 'tl-scout-list' },
            h('summary', null, h('span', { className: 'tl-scout-stack', 'aria-hidden': true },
                opponents.slice(0, 5).map((seat, i) => h('span', { key: i }, helmet(seat, 36)))),
            'Scout rivals', h('span', { 'aria-hidden': true }, '⌄')),
            h('ul', null, opponents.map((seat, i) => h('li', { key: i }, helmet(seat, 43),
                h('div', null, h('strong', null, seat.name), h('span', null, scoutTell(draftFormat, seat)))))));
    }
    function OpeningPlay({ index, onOpen, onCreate, guestResume, onlineIndex, onOpenOnline }) {
        const stamp = row => row.playedAt || Date.parse(row.updatedAt || row.createdAt) || 0;
        const local = index.filter(row => row.phase !== 'complete').slice().sort((a, b) => stamp(b) - stamp(a))[0];
        const online = onlineIndex.find(row => row.phase !== 'complete');
        const resume = local || online;
        const hasGame = !!(resume || guestResume);
        const [choice, setChoice] = useState(null);
        const [busy, setBusy] = useState(false);
        const lock = useRef(false);
        const [error, setError] = useState('');
        const selected = choice ?? (hasGame ? -1 : 0);
        const room = quickRooms[selected] || (!hasGame ? quickRooms[0] : null);
        const quick = room ? quickSeason(room, index) : null;
        const draft = resume?.phase === 'draft';
        const postgame = resume?.weekStage === 'postgame';
        const progress = !resume ? 'Guest seat' : draft ? Number.isInteger(resume.draftPickCount) && resume.draftTotalPicks
            ? 'Draft · ' + resume.draftPickCount + '/' + resume.draftTotalPicks : 'Draft'
            : 'Week ' + Math.max(1, (resume.currentWeek || 1) - (postgame ? 1 : 0)) + ' · ' +
                ({ claims:'Planning', lineup:'Set lineup', ready:'Game Day', postgame:'Final' }[resume.weekStage] || 'Season');
        const slides = hasGame ? [-1, 0, 1, 2] : [0, 1, 2];
        const move = delta => {
            const i = slides.indexOf(selected);
            setChoice(slides[(Math.max(i, 0) + delta + slides.length) % slides.length]);
            setError('');
        };
        const enter = async () => {
            if (lock.current) return;
            lock.current = true; setBusy(true); setError('');
            try {
                if (quick) await onCreate(quick);
                else if (local) await onOpen(local.leagueId);
                else if (online) await onOpenOnline(online.rowId);
                else await guestResume.onResume();
            } catch (problem) {
                setError(problem?.message || 'Could not open this season. Try again.');
            } finally { lock.current = false; setBusy(false); }
        };
        const switcher = (label, delta) => h('button', { type: 'button', disabled: busy, 'aria-label': label, onClick: () => move(delta) },
            h('svg', { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2,
                strokeLinejoin: 'round', strokeLinecap: 'round', 'aria-hidden': true }, h('path', { d: delta < 0 ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7' })));
        const rounds = quick && Engine.rosterCapacity(quick.settings);
        const format = room?.format === 'auction' ? '$200 auction' : room?.era === 'position-roulette' ? 'Position roulette' : 'All eras';
        const title = room ? room.title : resume?.name || guestResume?.name;
        return h('div', { className: 'tl-season-start' },
            h('div', { className: 'tl-cover-art', 'aria-hidden': true },
                h('img', { src: 'images/time-league/helmets/vault-cover.webp', width: 1536, height: 1024, alt: '', fetchPriority: 'high' })),
            h('div', { className: 'tl-opening-copy' },
                h('div', { className: 'tl-vault-wordmark', 'aria-hidden': true }, h('span', null, 'The'), 'Vault'),
                h('div', { className: 'tl-mode-picker' },
                    switcher('Previous game mode', -1),
                    h('div', { 'aria-live': 'polite', 'aria-atomic': true },
                        h('h2', null, title),
                        h('div', { className: 'tl-mode-data' }, quick
                            ? [format, quick.seats.length + ' teams', room.format === 'auction' ? 'All-Pro' : rounds + ' rounds'].join(' · ')
                            : [resume?.teamName, progress].filter(Boolean).join(' · '))),
                    switcher('Next game mode', 1)),
                h('div', { className: 'tl-mode-dots', 'aria-hidden': true }, slides.map(i => h('i', { key: i, className: i === selected ? 'current' : '' }))),
                h('button', { className: 'tl-play-now', type: 'button', onClick: enter, disabled: busy },
                    h('svg', { width: 18, height: 18, viewBox: '0 0 18 18', fill: 'currentColor', 'aria-hidden': true }, h('path', { d: 'M3 2Q3 0 5 1L16 8Q17.5 9 16 10L5 17Q3 18 3 16Z' })),
                    busy ? 'Opening…' : quick ? 'Play solo' : draft ? 'Continue draft' : 'Continue season'),
                error && h('p', { role: 'alert' }, error),
                quick ? h(RivalList, { key: room.title, seats: quick.seats, draftFormat: room.format })
                    : resume?.helmet && h('div', { className: 'tl-return-mark', 'aria-hidden': true },
                        h(window.TimeLeagueHelmetIcon, { helmet: resume.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(resume.teamName || title), size: 62 }))));
    }

    function WrTimeLeagueSetupPanel({ index = [], onOpen, onDelete, onCreate, onlineIndex = [], onlineIndexState, onOpenOnline, onCreateOnline,
        pendingInvite, joinPanel, settingsPanel, onJoinInvite, guestResume }) {
        const [view, setView] = useState(pendingInvite ? 'join' : 'menu');
        const [builderStarted, setBuilderStarted] = useState(false);
        const title = useRef(null);
        const entry = useRef(null);
        useEffect(() => { if (pendingInvite) setView('join'); }, [pendingInvite]);
        useEffect(() => {
            entry.current?.closest?.('.tl-lobby-wrap')?.scrollIntoView({ block: 'start', behavior: 'auto' });
            title.current?.focus({ preventScroll: true });
        }, [view]);
        const savedCount = index.length + onlineIndex.length;
        const openNew = () => { setBuilderStarted(true); setView('new'); };
        const menu = () => setView('menu');
        const labels = { resume: 'Resume', join: 'Join league', settings: 'Settings' };
        const options = [
            ['new', 'Start new', 'Positions & scoring', 'M12 5v14M5 12h14'],
            ['resume', 'Resume', savedCount ? `${savedCount} saved ${savedCount === 1 ? 'league' : 'leagues'}` : guestResume ? 'Guest seat' : null,
                'M3 4v6h6M3.5 10a9 9 0 1 1 .8 6M12 7v5l4 2'],
            ['join', 'Join league', null, 'M13 4h6v16h-6M3 12h12M10 7l5 5-5 5'],
            ['settings', 'Settings', null, 'M4 7h4m4 0h8M4 17h9m4 0h3M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0'],
        ];
        return h('div', { ref: entry, className: 'tl-vault-lobby tl-entry', 'data-entry-view': view },
            view === 'menu' && h('section', { ref: title, tabIndex: -1, className: 'tl-entry-menu', 'aria-label': 'Vault main menu' },
                h(OpeningPlay, { index, onOpen, onCreate, guestResume, onlineIndex, onOpenOnline }),
                h('nav', { className: 'tl-entry-options', 'aria-label': 'Choose how to play' }, options.map(([id, label, detail, icon]) =>
                    h('button', { key: id, type: 'button', className: 'tl-entry-option' + (id === 'new' ? ' primary' : ''), onClick: id === 'new' ? openNew : () => setView(id) },
                        h('svg', { viewBox: '0 0 24 24', width: 23, height: 23, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7,
                            strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }, h('path', { d: icon })),
                        h('span', null, h('strong', null, label), detail && h('small', null, detail)),
                        h('span', { className: 'tl-entry-go', 'aria-hidden': true }, '›'))))),
            view !== 'menu' && view !== 'new' && h('header', { className: 'tl-entry-page-head' },
                h('button', { type: 'button', className: 'tl-btn', onClick: menu }, '← Menu'),
                h('h1', { ref: title, tabIndex: -1 }, labels[view])),
            builderStarted && h('div', { hidden: view !== 'new', className: 'tl-entry-builder' },
                h(LeagueBuilder, { key: window.App.OD?.getCurrentUserId?.() || 'guest', onCreate, onCreateOnline, onOpenOnline, onlineIndexState, onBack: menu, active: view === 'new' })),
            view === 'resume' && h('div', { className: 'tl-entry-page' },
                h(LeagueShelf, { index, onlineIndex, onOpen, onDelete, onOpenOnline }),
                guestResume && !onlineIndex.some(entry => entry.rowId === guestResume.rowId) && h('button', { type: 'button', className: 'tl-btn primary', onClick: guestResume.onResume }, `Resume ${guestResume.name || 'guest seat'} →`),
                !savedCount && !guestResume && h('div', { className: 'tl-card tl-entry-empty' },
                    h('p', null, onlineIndexState === 'idle' ? 'Checking your friends leagues…' : 'No saved seasons in this browser yet.'),
                    h('button', { type: 'button', className: 'tl-btn primary', onClick: openNew }, 'Start new')),
                onlineIndexState === 'signed-out' && h('a', { className: 'tl-resume-signin', href: 'login.html?vault=1' }, 'Sign in for friends leagues')),
            view === 'join' && h('section', { className: 'tl-entry-page', 'aria-label': 'Join a Vault league' },
                h('p', { className: 'tl-hint' }, 'Guest passes are tied to the original seat.'),
                h(JoinLeague, { onJoinInvite }, joinPanel)),
            view === 'settings' && h('section', { className: 'tl-entry-page', 'aria-label': 'Vault settings' }, settingsPanel));
    }

    window.WrTimeLeagueSetupPanel = WrTimeLeagueSetupPanel;
})();
