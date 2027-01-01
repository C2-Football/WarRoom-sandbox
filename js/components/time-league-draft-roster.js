// My draft: public player identities, position counts, and available roster slots.
(function () {
    'use strict';
    const h = React.createElement;
    const Roster = window.App.TimeLeagueRoster;
    const POSITIONS = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
    const SLOTS = new Set([...POSITIONS, 'FLEX', 'SUPER_FLEX', 'BN']);
    const label = slot => ({ DEF: 'D/ST', SUPER_FLEX: 'Super flex', FLEX: 'Flex', BN: 'Bench' }[slot] || slot);

    function WrTimeLeagueDraftRoster({ league, team, onScout, highlightIdentity }) {
        // The panel subscribes to viewport changes. Reset the default only
        // when crossing the breakpoint where the roster gets its own column.
        const wide = Boolean(window.matchMedia?.('(min-width: 1100px)').matches);
        if (!league || !team) return null;
        const roster = team.roster || [];
        const slots = Roster.expandRosterSlots(league.settings.rosterSlots).filter(slot => SLOTS.has(slot));
        const counts = Object.fromEntries(POSITIONS.map(position => [position, roster.filter(entry => entry.position === position).length]));
        const positions = POSITIONS.filter(position => counts[position] > 0 || slots.some(slot => slot !== 'BN' && Roster.SLOT_ELIGIBILITY[slot].includes(position)));
        const occupants = new Map();
        const used = new Set();
        roster.forEach(entry => {
            if (!occupants.has(entry.slot)) occupants.set(entry.slot, []);
            occupants.get(entry.slot).push(entry);
        });
        const rows = slots.map((slot, index) => {
            const entry = occupants.get(slot)?.shift();
            if (entry) used.add(entry);
            return { slot, entry, key: `${slot}:${index}` };
        });
        // Preserve visibility if a restored league contains an unassigned player.
        roster.filter(entry => !used.has(entry)).forEach(entry => rows.push({ slot: 'Unassigned', entry, key: entry.entryId || entry.identity }));
        const picks = new Map((league.draftPicks || []).filter(pick => pick.teamId === team.teamId).map(pick => [pick.entryId, pick.overall]));
        const latest = (league.draftPicks || []).reduce((last, pick) => !last || pick.overall > last.overall ? pick : last, null);
        const highlighted = highlightIdentity || (latest?.teamId === team.teamId ? latest.identity : null);
        return h('section', { className: 'tl-draft-roster', 'aria-label': `My draft: ${team.name}` },
            h('details', { className: 'tl-draft-roster-details', open: wide },
                h('summary', null, h('span', null, 'My team'),
                    h('span', { className: 'tl-draft-roster-progress' }, h('strong', { className: 'tabular' }, roster.length + '/' + slots.length)),
                    h('span', { className: 'tl-draft-roster-chevron', 'aria-hidden': 'true' }, '⌄')),
                h('dl', { className: 'tl-draft-roster-counts', 'aria-label': 'Players drafted by position' }, positions.map(position => h('div', { key: position, 'data-position': position },
                    h('dt', null, label(position)), h('dd', { className: 'tabular' }, counts[position])))),
                roster.length > 0 && h('p', { className: 'tl-draft-roster-recent' }, h('span', null, 'Latest picks'), roster.slice(-2).reverse().map((entry, index) => h('strong', { key: entry.entryId || entry.identity }, index > 0 && h('span', { 'aria-hidden': 'true' }, ' · '), entry.name))),
                h('ul', { className: 'tl-draft-roster-slots', 'aria-label': 'Your draft roster slots' }, rows.map(({ slot, entry, key }) => {
                    const pick = entry && picks.get(entry.entryId);
                    const justDrafted = Boolean(entry && entry.identity === highlighted);
                    return h('li', { key, 'data-slot': slot, 'data-position': entry?.position || '', className: justDrafted ? 'is-latest-pick' : '' },
                        h('span', { className: 'tl-draft-roster-slot' }, label(slot)),
                        entry ? h(onScout ? 'button' : 'span', {
                            className: 'tl-draft-roster-player',
                            ...(onScout ? { type: 'button', 'aria-label': `Scout ${entry.name}`, onClick: event => onScout(entry.identity, event) } : {}),
                        }, h('strong', null, entry.name), h('small', null, label(entry.position), Number.isInteger(pick) && pick > 0 ? ` · Pick ${pick}` : '', justDrafted && h('span', { className: 'tl-draft-new-pick' }, 'New pick')))
                            : h('span', { className: 'tl-draft-roster-open' }, 'Open slot'));
                }))));
    }

    window.WrTimeLeagueDraftRoster = WrTimeLeagueDraftRoster;
})();
