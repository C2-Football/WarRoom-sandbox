(function () {
    'use strict';
    const { useState, useEffect, useMemo, useRef } = React;
    const h = React.createElement;
    const Engine = window.App.TimeLeagueEngine;
    const SECONDS = [0, 15, 30, 60, 90, 120, 180, 300];
    const PACES = [[0.5, 'Fastest'], [1, 'Fast'], [2, 'Standard'], [4, 'Relaxed'], [8, 'Take your time']];
    const canControl = onlineMeta => !onlineMeta || onlineMeta.role === 'commissioner';
    const clockLabel = seconds => seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '0:00';

    function WrTimeLeagueDraftOrder({ league, onlineMeta = null, saving = false, onAction }) {
        const canonical = Engine.draftTeamOrder?.(league) || (league.draftOrder || []).filter(seat => seat.round === 1).map(seat => seat.teamId);
        const key = `${league.leagueId}:${league.settings.draftOrderMode}:${canonical.join(',')}`;
        const [edit, setEdit] = useState(null);
        if (!canonical.length || !league.teams?.length || league.phase !== 'draft') return null;
        const ownerId = onlineMeta?.seatTeamId || league.teams.find(team => team.manager === 'human')?.teamId;
        const yourIndex = canonical.indexOf(ownerId);
        const canEdit = canControl(onlineMeta) && Engine.canConfigureDraftOrder?.(league);
        const draft = canEdit && edit?.key === key ? edit : { key, mode: league.settings.draftOrderMode || 'manual', teamOrder: canonical };
        const auction = league.settings.draftFormat === 'auction';
        const pending = draft.mode !== league.settings.draftOrderMode || draft.teamOrder.join(',') !== canonical.join(',');
        const move = (index, delta) => {
            if (!canEdit || saving || index + delta < 0 || index + delta >= draft.teamOrder.length) return;
            const teamOrder = [...draft.teamOrder];
            [teamOrder[index], teamOrder[index + delta]] = [teamOrder[index + delta], teamOrder[index]];
            setEdit({ key, mode: 'manual', teamOrder });
        };
        return h('details', { className: 'tl-room-order' },
            h('summary', null, h('span', null, auction ? 'Nomination order' : 'Draft order'),
                h('strong', null, yourIndex >= 0 ? `You ${auction ? 'nominate' : 'pick'} ${yourIndex + 1} of ${canonical.length}` : `${canonical.length} teams`)),
            h('div', { className: 'tl-room-order-body' },
                canEdit ? h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, 'Set draft order'),
                    h('select', { className: 'tl-select', 'aria-label': 'Room draft order mode', value: draft.mode, disabled: saving,
                        onChange: event => setEdit({ ...draft, key, mode: event.target.value }) },
                        h('option', { value: 'random' }, 'Random'), h('option', { value: 'manual' }, 'Manual')))
                    : h('p', { className: 'tl-hint' }, Engine.canConfigureDraftOrder?.(league) ? 'The commissioner sets the order before the clock starts.' : 'Order locked when the draft started.'),
                h('ol', { className: 'tl-room-order-list', 'aria-label': auction ? 'Team nomination order' : 'First-round draft order' }, draft.teamOrder.map((teamId, index) => {
                    const team = league.teams.find(item => item.teamId === teamId);
                    return h('li', { key: teamId, className: teamId === ownerId ? 'is-you' : '' },
                        h('span', { className: 'tl-room-order-rank', 'aria-hidden': true }, index + 1),
                        h('strong', null, team?.name || teamId, teamId === ownerId && h('small', null, 'YOU')),
                        canEdit && draft.mode === 'manual' && h('div', { className: 'tl-room-order-moves' },
                            h('button', { type: 'button', className: 'tl-btn', 'aria-label': `Move ${team?.name || teamId} earlier`, disabled: saving || index === 0, onClick: () => move(index, -1) }, '↑'),
                            h('button', { type: 'button', className: 'tl-btn', 'aria-label': `Move ${team?.name || teamId} later`, disabled: saving || index === draft.teamOrder.length - 1, onClick: () => move(index, 1) }, '↓')));
                })),
                canEdit && h('div', { className: 'tl-room-order-save' },
                    h('p', { className: 'tl-hint', role: 'status' }, pending ? 'Changes are not saved yet.' : draft.mode === 'random' ? 'Shuffle to draw a new order before the clock starts.' : 'Move teams, then save the order.'),
                    h('button', { type: 'button', className: 'tl-btn primary', disabled: saving || (draft.mode === 'manual' && !pending),
                        onClick: () => onAction({ type: 'draft-order-settings', draftOrderMode: draft.mode, ...(draft.mode === 'manual' ? { draftTeamOrder: draft.teamOrder } : {}) }) },
                        draft.mode === 'random' ? 'Shuffle & save' : 'Save order'))));
    }

    function WrTimeLeagueDraftClock({ league, onlineMeta = null, saving = false, remainingSeconds = null, onAction }) {
        const [now, setNow] = useState(() => Date.now());
        const [menu, setMenu] = useState(null);
        const controlsRef = useRef(null);
        const triggerRef = useRef(null);
        const clock = league.draftClock || { status: 'waiting' };
        const duration = league.settings.draftPickSeconds ?? 60;
        const pace = league.settings.draftAiSeconds ?? 2;
        const isAuction = league.settings.draftFormat === 'auction';
        const editable = canControl(onlineMeta);
        const enabled = league.phase === 'draft' && !saving;
        const members = onlineMeta?.members || [];
        const waitingFor = members.filter(member => !member.joined || member.ready_week !== league.currentWeek).length;
        const roomReady = !onlineMeta || Boolean(onlineMeta.draftStarted && members.length && waitingFor === 0);
        useEffect(() => {
            if (remainingSeconds !== null || clock.status !== 'running' || !clock.deadlineAt || !duration) return undefined;
            setNow(Date.now());
            const timer = window.setInterval(() => setNow(Date.now()), 250);
            return () => window.clearInterval(timer);
        }, [clock.status, clock.deadlineAt, duration, remainingSeconds]);
        useEffect(() => {
            if (!menu || typeof document === 'undefined') return undefined;
            const dismiss = event => {
                if (event.type === 'keydown') {
                    if (event.key !== 'Escape') return;
                    event.stopPropagation();
                    triggerRef.current?.focus();
                } else if (controlsRef.current?.contains(event.target)) return;
                setMenu(null);
            };
            document.addEventListener('pointerdown', dismiss);
            document.addEventListener('keydown', dismiss);
            return () => {
                document.removeEventListener('pointerdown', dismiss);
                document.removeEventListener('keydown', dismiss);
            };
        }, [menu]);
        const toggle = (name, event) => { triggerRef.current = event.currentTarget; setMenu(menu === name ? null : name); };
        const deadline = Date.parse(clock.deadlineAt);
        const millis = clock.status === 'running' && Number.isFinite(deadline)
            ? deadline - now : clock.remainingMs ?? duration * 1000;
        const seconds = Math.max(0, Math.ceil(remainingSeconds !== null ? remainingSeconds : millis / 1000));
        const waiting = clock.status === 'waiting' && !roomReady
            ? !onlineMeta?.draftStarted ? 'Waiting for the commissioner to open the draft.'
                : waitingFor ? `Waiting for ${waitingFor} ${waitingFor === 1 ? 'manager' : 'managers'} to finish the reveal.` : 'Waiting for managers to finish the reveal.'
            : null;
        return h('section', { ref: controlsRef, className: `tl-draft-clock${duration && seconds <= 10 && clock.status === 'running' ? ' is-urgent' : ''}${clock.status === 'paused' ? ' is-paused' : ''}`, 'aria-label': 'Draft clock' },
            h('div', { className: 'tl-draft-clock-bar' },
                h('div', { className: 'tl-draft-clock-face' },
                    h('strong', { className: 'tabular', role: 'timer', 'aria-live': 'off',
                        'aria-label': duration ? seconds + ' seconds remaining' : 'Clock off' }, duration ? clockLabel(seconds) : 'Untimed'),
                    duration > 0 && clock.status === 'running' && seconds === 0 && h('span', { role: 'status' }, 'Time expired')),
                h('div', { className: 'tl-draft-clock-tools' },
                    editable && h('button', { type: 'button', className: `tl-btn tl-clock-toggle${clock.status === 'waiting' ? ' primary' : ''}`, disabled: !enabled || (clock.status === 'waiting' && !roomReady),
                        'aria-label': clock.status === 'waiting' ? 'Start draft clock' : clock.status === 'paused' ? 'Resume draft' : 'Pause draft',
                        title: clock.status === 'waiting' ? 'Start draft clock' : clock.status === 'paused' ? 'Resume draft' : 'Pause draft',
                        onClick: () => onAction({ type: clock.status === 'waiting' ? 'draft-clock-start' : clock.status === 'paused' ? 'draft-clock-resume' : 'draft-clock-pause' }) },
                        clock.status === 'waiting' ? 'Start' : h('span', { 'aria-hidden': true }, clock.status === 'paused' ? '▶' : 'Ⅱ')),
                    !onlineMeta && h('button', { type: 'button', className: 'tl-btn tl-clock-speed', 'aria-label': 'Solo draft speed', 'aria-expanded': menu === 'speed', title: `Solo speed: ${2 / pace}×`, disabled: !enabled, onClick: event => toggle('speed', event) }, `${2 / pace}×`, h('span', { 'aria-hidden': true }, '⌄')),
                    h('button', { type: 'button', className: 'tl-btn tl-clock-settings-toggle', 'aria-label': 'Draft settings', 'aria-expanded': menu === 'settings', title: 'Draft settings', onClick: event => toggle('settings', event) }, h('span', { 'aria-hidden': true }, '⚙')))),
            waiting && h('p', { className: 'tl-draft-waiting-note', role: 'status' }, waiting),
            menu === 'speed' && !onlineMeta && h('div', { className: 'tl-clock-popover tl-clock-speed-menu', role: 'group', 'aria-label': 'Solo draft speed options' },
                h('strong', { className: 'tl-clock-menu-title' }, 'Solo speed'),
                h('div', { className: 'tl-clock-speed-options' }, [...PACES].reverse().map(([value, label]) => h('button', {
                    key: value, type: 'button', className: 'tl-btn', 'aria-label': `${label} AI pace, ${value} seconds`, 'aria-pressed': value === pace, disabled: !enabled,
                    onClick: () => { onAction({ type: 'draft-clock-settings', draftAiSeconds: value }); setMenu(null); },
                }, h('strong', null, `${2 / value}×`), h('span', null, label === 'Take your time' ? 'Slowest' : label)))),
                h('small', { className: 'tl-hint' }, 'Your pick timer stays the same.')),
            menu === 'settings' && h('div', { className: 'tl-clock-popover', role: 'group', 'aria-label': 'Draft settings options' },
                h('strong', { className: 'tl-clock-menu-title' }, 'Draft settings'),
                editable ? h('label', { className: 'tl-draft-duration-setting' }, h('span', null, isAuction ? 'Time per bid' : 'Time per pick'),
                    h('select', { className: 'tl-select', 'aria-label': 'Change draft clock duration', value: duration, disabled: !enabled, onChange: event => onAction({ type: 'draft-clock-settings', draftPickSeconds: Number(event.target.value) }) },
                        SECONDS.map(value => h('option', { key: value, value }, value ? `${value} seconds` : 'Off'))))
                    : h('p', { className: 'tl-hint' }, duration ? `${duration}s per ${isAuction ? 'bid' : 'pick'} · commissioner controls the clock` : 'No pick timer · commissioner controls the draft'),
                h('p', { className: 'tl-hint' }, isAuction ? 'Each new bid restarts the countdown.' : 'Your queue leads the auto-pick when time expires.'),
                h(WrTimeLeagueDraftOrder, { league, onlineMeta, saving, onAction })));
    }

    function WrTimeLeagueAuctionPanel({ league, cards, currentTeamId, onlineMeta = null, saving = false, onAction }) {
        const [query, setQuery] = useState('');
        const [target, setTarget] = useState('');
        const [bidEdit, setBidEdit] = useState(null);
        const lotHeading = useRef(null);
        const previousLot = useRef(league.draftAuction?.nomination?.identity);
        const [now, setNow] = useState(() => Date.now());
        const [localViewer, setLocalViewer] = useState(() => ({ leagueId: league.leagueId, teamId: currentTeamId }));
        const humanTeams = league.teams.filter(team => team.manager === 'human');
        const nomination = league.draftAuction?.nomination || null;
        const nominationKey = nomination ? `${nomination.identity}:${nomination.highBid}` : '';
        const localTeamId = localViewer.leagueId === league.leagueId && humanTeams.some(team => team.teamId === localViewer.teamId) ? localViewer.teamId : currentTeamId;
        const ownerId = onlineMeta ? onlineMeta.seatTeamId : localTeamId || humanTeams[0]?.teamId;
        const viewer = league.teams.find(team => team.teamId === ownerId && team.manager === 'human');
        const nominatorSeat = Engine.currentDraftSeat(league);
        const nominator = league.teams.find(team => team.teamId === nominatorSeat?.teamId);
        const highTeam = league.teams.find(team => team.teamId === nomination?.highTeamId);
        const card = nomination && cards?.get(nomination.identity);
        const landing = highTeam && Engine.auctionLandingSlot?.(league, highTeam, nomination?.position);
        const destination = landing === 'BN' ? 'Bench' : landing === 'SUPER_FLEX' ? 'Super flex' : landing;
        const maximum = viewer ? Engine.auctionMaxBid(league, viewer.teamId) : 0;
        const minimum = nomination ? nomination.highBid + 1 : 1;
        // A new high bid can update the suggested minimum, never a price the
        // manager is typing. Scope edits to one league, owner and auction lot.
        const editKey = JSON.stringify([league.leagueId, ownerId, nomination?.identity ?? null]);
        const amount = bidEdit?.key === editKey ? bidEdit.amount : minimum;
        const setAmount = value => setBidEdit({ key: editKey, amount: value });
        useEffect(() => {
            setBidEdit(null);
        }, [editKey, nomination?.highTeamId === ownerId]);
        useEffect(() => {
            const opened = nomination && previousLot.current !== nomination.identity;
            previousLot.current = nomination?.identity;
            if (!opened) return;
            setQuery('');
            setTarget('');
            if (!humanTeams.some(team => team.teamId === nomination.nominatedBy) ||
                (onlineMeta && nomination.nominatedBy !== onlineMeta.seatTeamId)) return;
            const heading = lotHeading.current;
            if (!heading) return;
            const frame = window.requestAnimationFrame(() => {
                if (!heading.isConnected) return;
                heading.focus({ preventScroll: true });
                heading.closest('.tl-auction-stage')?.scrollIntoView({ block: 'start', behavior: 'instant' });
            });
            return () => window.cancelAnimationFrame(frame);
        }, [league.leagueId, nomination?.identity]);
        const clock = league.draftClock || { status: 'waiting' };
        const untimed = !league.settings.draftPickSeconds;
        const aiDue = Math.max(Date.parse(clock.startedAt) || 0, Date.parse(league.draftAuction?.lastAiAt) || 0) + (league.settings.draftAiSeconds || 2) * 1000;
        const aiDelayElapsed = now >= aiDue;
        // The engine previews every AI roster to decide whether bidding is done.
        // Cache that valuation until the lot changes or its waiting period ends.
        const canClose = useMemo(() => Boolean(nomination && untimed && aiDelayElapsed && Engine.auctionCanClose?.(league, cards, new Date(now).toISOString())), [league, cards, aiDelayElapsed]);
        useEffect(() => {
            if (!nomination || !untimed || clock.status !== 'running' || aiDelayElapsed) return undefined;
            setNow(Date.now());
            const timer = window.setInterval(() => setNow(Date.now()), 250);
            return () => window.clearInterval(timer);
        }, [nominationKey, untimed, clock.status, aiDelayElapsed]);
        const enabled = league.phase === 'draft' && !saving && clock.status === 'running';
        const isNominating = !nomination && viewer && nominator?.teamId === viewer.teamId;
        const canBid = Boolean(nomination && viewer && card && nomination.highTeamId !== viewer.teamId && maximum >= minimum && Engine.auctionCanBid(league, viewer.teamId, card));
        const eligible = useMemo(() => {
            if (!isNominating || !cards) return [];
            const term = query.trim().toLowerCase();
            return Engine.eraEligibleCards(league, cards).filter(item => Engine.auctionCanBid(league, viewer.teamId, item) && (!term || item.name.toLowerCase().includes(term))).slice(0, 30);
        }, [isNominating, league, cards, query, viewer?.teamId]);
        const selected = eligible.find(item => item.identity === target);
        const validBid = Number.isInteger(amount) && amount >= minimum && amount <= maximum;
        if (league.settings.draftFormat !== 'auction') return null;
        return h('section', { className: 'tl-auction-room', 'aria-label': 'Auction floor' },
            h('div', { className: 'tl-auction-stage' },
                !onlineMeta && humanTeams.length > 1 && h('label', { className: 'tl-field' }, h('span', { className: 'tl-label' }, 'You are bidding as'),
                    h('select', { className: 'tl-select', 'aria-label': 'Local auction manager', value: ownerId, disabled: saving, onChange: event => {
                        if (!humanTeams.some(team => team.teamId === event.target.value)) return;
                        setLocalViewer({ leagueId: league.leagueId, teamId: event.target.value }); setTarget(''); setQuery(''); setAmount(minimum);
                    } }, humanTeams.map(team => h('option', { key: team.teamId, value: team.teamId }, team.name)))),
                nomination && h('div', { className: 'tl-auction-lot' },
                        h('div', null, h('span', { className: 'tl-pill' }, nomination.position), h('h2', { ref: lotHeading, tabIndex: -1 }, nomination.name)),
                        h('div', { className: 'tl-auction-high-bid', role: 'status', 'aria-atomic': true },
                            h('span', null, 'High bid'), h('strong', { className: 'tabular' }, `$${nomination.highBid}`),
                            h('span', null, highTeam?.name || 'No bidder'),
                            destination && h('small', { className: 'tl-auction-role' }, `→ ${destination}`))),
                isNominating && h('form', { className: 'tl-auction-nominate', onSubmit: event => { event.preventDefault(); if (enabled && selected && validBid) onAction({ type: 'auction-nominate', teamId: viewer.teamId, identity: selected.identity, amount }); } },
                    h('div', { className:'tl-auction-buying-power' }, h('span', null, 'Max bid'), h('strong', { className: 'tabular' }, '$' + maximum), h('small', null, '$1 reserved per open spot')),
                    h('label', null, h('input', { className: 'tl-input', type: 'search', 'aria-label':'Find a player to nominate', placeholder: 'Search players…', value: query, onChange: event => { setQuery(event.target.value); setTarget(''); } })),
                    h('select', { className: 'tl-select', 'aria-label': 'Choose nomination', value: target, onChange: event => setTarget(event.target.value), disabled: !enabled },
                        h('option', { value: '' }, eligible.length ? 'Choose a player' : 'No eligible players'), eligible.map(item => h('option', { key: item.identity, value: item.identity }, `${item.name} · ${item.position}`))),
                    h('div', { className: 'tl-auction-bid-input' },
                        h('label', null, h('span', null, 'Opening bid'), h('input', { className: 'tl-input', 'aria-label': 'Opening bid', type: 'number', min: 1, max: maximum, step: 1, value: amount, onChange: event => setAmount(event.target.value === '' ? '' : Number(event.target.value)) })),
                        h('button', { type: 'submit', className: 'tl-btn primary', disabled: !enabled || !selected || !validBid }, 'Nominate'))),
                nomination && h('div', { className: 'tl-auction-response' },
                    viewer && h('div', { className: 'tl-auction-buying-power' }, h('span', null, 'Max bid'), h('strong', { className: 'tabular' }, `$${maximum}`), h('small', null, '$1 reserved per open spot')),
                    canBid && h('form', { className: 'tl-auction-bid-input', onSubmit: event => { event.preventDefault(); if (enabled && validBid) onAction({ type: 'auction-bid', teamId: viewer.teamId, amount }); } },
                        h('label', null, h('span', null, `Bid $${minimum} or more`), h('input', { className: 'tl-input', 'aria-label': 'Your auction bid', type: 'number', min: minimum, max: maximum, step: 1, value: amount, onChange: event => setAmount(event.target.value === '' ? '' : Number(event.target.value)) })),
                        h('button', { type: 'submit', className: 'tl-btn primary', disabled: !enabled || !validBid }, 'Place bid')),
                    !canBid && h('p', { className: 'tl-hint', role: 'status' }, viewer?.teamId === nomination.highTeamId ? 'You hold the high bid.' : viewer ? 'This player does not fit your remaining roster or budget.' : 'Watch the bidding from your claimed team seat.')),
                nomination && untimed && canControl(onlineMeta) && h('div', null,
                    h('button', { type: 'button', className: 'tl-btn tl-auction-award', disabled: !enabled || !canClose, onClick: () => { if (canClose) onAction({ type: 'auction-close' }); } }, 'Finish bidding & award player'),
                    !canClose && clock.status === 'running' && h('p', { className: 'tl-hint', role: 'status' }, 'AI managers are considering their bids.'))),
            h('details', { className: 'tl-auction-budgets' }, h('summary', null, 'Team budgets'),
                h('div', { className: 'tl-auction-budget-list', tabIndex: 0, role: 'region', 'aria-label': 'Auction balances and open spots' }, league.teams.map(team => {
                    const remaining = team.draftBudgetRemaining ?? league.settings.draftAuctionBudget ?? 200;
                    const slots = Math.max(0, Engine.rosterCapacity(league.settings) - team.roster.length);
                    const tell = window.App.TimeLeagueAI?.auctionTell?.(league, team);
                    return h('div', { key: team.teamId, className: `tl-auction-budget-row${team.teamId === ownerId ? ' is-you' : ''}${team === highTeam ? ' is-leading' : ''}` },
                        window.TimeLeagueHelmetIcon && h('span', { 'aria-hidden': true, className: 'tl-auction-helmet' },
                            h(window.TimeLeagueHelmetIcon, { helmet: team.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team.name), size: 32 })),
                        h('div', null,
                            h('strong', null, team.name, team.teamId === ownerId ? ' · You' : ''),
                            h('small', null, slots ? `${slots} ${slots === 1 ? 'spot' : 'spots'} open · $${Engine.auctionMaxBid(league, team.teamId)} max bid` : 'Roster full'),
                            tell && slots > 0 && h('small', { className: 'tl-bid-tell' }, tell)),
                        h('span', { className: 'tabular' }, `$${remaining}`));
                }))));
    }

    window.WrTimeLeagueDraftOrder = WrTimeLeagueDraftOrder;
    window.WrTimeLeagueDraftClock = WrTimeLeagueDraftClock;
    window.WrTimeLeagueAuctionPanel = WrTimeLeagueAuctionPanel;
})();
