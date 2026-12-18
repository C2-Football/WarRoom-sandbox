// Game Day uses the saved starters, the landed plays and one public score cutoff.
(function () {
    'use strict';
    const { useState, useEffect, useCallback, useMemo, useRef } = React;
    const h = React.createElement;

    const Engine = window.App.TimeLeagueEngine;
    const { formatPoints, formatRecord, playoffRound, weekLeaders } = window.App.TimeLeagueUI;
    const AI = window.App.TimeLeagueAI;
    const Gamecast = window.App.TimeLeagueGamecast;

    const GAMECAST_END = Gamecast.GAMECAST_END;
    /** Playback durations are wall-clock seconds, excluding pauses. */
    const CAST_DURATIONS = [300, 180, 60];

    // A single position code per opted-in game, separate from league saves
    // and chat. Keep the choice for the current tab if storage is unavailable.
    const localDuels = new Map();
    const duelKey = (league, duel) => `tl-duel-v1:${league.leagueId}:${duel.week}:${duel.teamId}:${duel.rivalId}`;
    function readDuel(league, duel) {
        const key = duelKey(league, duel);
        let value = localDuels.get(key);
        if (value === undefined) {
            try { value = window.localStorage.getItem(key); } catch { return null; }
        }
        return duel.slots.includes(value) ? value : null;
    }
    function rememberDuel(league, duel, slot) {
        const key = duelKey(league, duel);
        try {
            if (slot) window.localStorage.setItem(key, slot);
            else window.localStorage.removeItem(key);
            localDuels.delete(key);
        } catch { localDuels.set(key, slot); }
    }

    const duelCalls = {
        warlord: ['WR', 'Pick a duel. No excuses.'],
        archivist: ['QB', 'Which duel do the numbers favor?'],
        gambler: ['FLEX', 'One duel. Feeling lucky?'],
        steward: ['RB', 'A friendly duel?'],
        broker: ['WR', 'One duel, your terms.'],
        scout: ['TE', 'See a mismatch? Duel me.'],
        tactician: ['QB', 'Choose your duel.'],
        grinder: ['RB', 'Settle it slot for slot?'],
        showman: ['WR', 'Pick our main event.'],
        contrarian: ['TE', 'Think I’m wrong? Duel me.'],
        alchemist: ['FLEX', 'Let’s try a duel.'],
        sentinel: ['DEF', 'Test my starters?'],
    };
    const slotLabel = slot => slot.replaceAll('_', ' ');
    const slotCount = (duel, slot) => `${duel.counts[slot]} ${slotLabel(slot)} slot${duel.counts[slot] === 1 ? '' : 's'}`;
    function rivalOffer(league, duel) {
        const eligible = Gamecast.duelOptions(league, duel);
        if (eligible.length < 2) return null;
        const [favorite, call] = Object.hasOwn(duelCalls, duel.persona) ? duelCalls[duel.persona] : duelCalls.steward;
        let first = eligible.includes(favorite) ? favorite : eligible[0];
        let prompt = call;
        // Only recall an actual duel with this opponent, never a later week,
        // a skipped offer, an incomplete game or a meeting with another team.
        for (let i = league.finalizedWeeks.length - 1; i >= 0; i--) {
            const week = league.finalizedWeeks[i];
            if (week.week >= duel.week) continue;
            const previous = Gamecast.duelMatchup(league, duel.teamId, week.week);
            if (previous?.rivalId !== duel.rivalId) continue;
            const slot = readDuel(league, previous);
            if (!eligible.includes(slot)) continue;
            const result = Gamecast.duelScore(previous, week, slot, [], true);
            if (!result || result.status === 'void') continue;
            const outcome = result.status === 'draw' ? 'We tied.' :
                `${result.status === 'won' ? 'You' : 'I'} won by ${formatPoints(Math.abs(result.mine - result.theirs))}.`;
            first = slot;
            prompt = `${slotLabel(slot)} rematch? ${outcome}`;
            break;
        }
        const others = eligible.filter(slot => slot !== first);
        return { prompt, options: [first, others[(duel.week - 1) % others.length]] };
    }

    function DuelOffer({ duel, offer, selected, onPick }) {
        return h('div', { className: 'tl-duel-offer', role: 'group',
            'aria-label': `Optional duel with ${duel.rivalName}. Compare points in matching starter slots. League scoring is unchanged.` },
            h('p', null, h('strong', null, duel.rivalName), ' · ', h('q', null, offer.prompt)),
            offer.options.map(slot => h('button', { type: 'button', key: slot, 'data-duel-slot': slot, 'aria-pressed': selected === slot,
                onClick: () => onPick(selected === slot ? null : slot) },
            selected === slot && h('span', { 'aria-hidden': true }, '✓'), slotCount(duel, slot))));
    }

    function DuelScore({ duel, slot, week, landed, final }) {
        const result = Gamecast.duelScore(duel, week, slot, landed, final);
        if (!result) return null;
        const label = { won: 'You won', lost: `${duel.rivalName} won`, draw: 'Draw', void: 'No contest', live: '' }[result.status];
        const scored = result.status !== 'void';
        const tally = scored ? `${duel.teamName} ${formatPoints(result.mine)}, ${duel.rivalName} ${formatPoints(result.theirs)}`
            : 'Missing starter or game record';
        return h('div', { className: 'tl-duel-score', 'data-status': result.status, role: 'group',
            'aria-label': `${slotCount(duel, slot)} duel. ${tally}. ${label}` },
            h('span', null, `${slotLabel(slot)} duel`, label && ` · ${label}`),
            scored && h('strong', null, h('span', null, formatPoints(result.mine)), ' – ', h('span', null, formatPoints(result.theirs))));
    }

    function WrTimeLeagueDuelFinal({ league, week, teamId }) {
        if (!week || week !== league.finalizedWeeks.at(-1) || (league.phase !== 'complete' && league.weekStage !== 'postgame')) return null;
        const duel = Gamecast.duelMatchup(league, teamId, week.week);
        const slot = duel && readDuel(league, duel);
        return slot ? h(DuelScore, { duel, slot, week, final: true }) : null;
    }

    // Use the lineup that played this week, including during archived replays.
    // Saved results are deliberately hidden until their scoring moments arrive.
    function LiveLineups({ league, row, singleTeamId, teams, rosterSlots, weekData, landed, final, currentPlay, identifiedYears, duelSlot }) {
        const ids = row ? row.mineIsHome ? [row.home, row.away] : [row.away, row.home] : singleTeamId ? [singleTeamId] : [];
        if (!ids.length) return null;
        const unpaired = ids.length === 1;
        const concealed = league.settings.hiddenYears && !league.yearsRevealed;
        const sides = ids.map(teamId => {
            const team = teams.find(item => item.teamId === teamId);
            const starters = weekData ? weekData.results.find(result => result.teamId === teamId)?.starters || []
                : (team?.roster || []).filter(entry => !['BN', 'IR', 'TAXI'].includes(entry.slot));
            const moments = new Map();
            for (const event of landed) {
                if (event.teamId !== teamId) continue;
                const value = moments.get(event.entryId) || { cents: 0, stats: {} };
                value.cents += Math.round(event.points * 100);
                Gamecast.addStats(value.stats, event.stats || {});
                if (event.kind === 'availability') value.availability = event;
                moments.set(event.entryId, value);
            }
            return { team, starters: starters.map(entry => ({
                entryId: entry.entryId, editionId: entry.editionId, identity: entry.identity,
                name: entry.name, slot: entry.slot, position: entry.position,
                hiddenDecade: entry.hiddenDecade, drawnSeason: concealed ? null : entry.drawnSeason,
                points: final ? entry.points || 0 : (moments.get(entry.entryId)?.cents || 0) / 100,
                stats: final ? entry.stats : moments.get(entry.entryId)?.stats,
                availabilityUpdate: moments.get(entry.entryId)?.availability,
                scoring: !final && currentPlay?.teamId === teamId && currentPlay.entryId === entry.entryId,
            })) };
        });
        const slots = window.App.TimeLeagueRoster.ROSTER_SLOT_IDS.filter(slot => !['BN', 'IR', 'TAXI'].includes(slot));
        const rows = slots.flatMap(slot => {
            const entries = sides.map(side => side.starters.filter(entry => entry.slot === slot));
            const count = Math.max(rosterSlots[slot] || 0, ...entries.map(list => list.length));
            return Array.from({ length: count }, (_, index) => ({ slot, index, entries: entries.map(list => list[index]) }));
        });
        const player = (entry, side) => {
            const identified = entry && identifiedYears?.get(entry.editionId || entry.entryId);
            const hidden = concealed && !identified;
            const edition = !entry ? null : hidden ? window.App.TimeLeagueHiddenYears.decadeFor(league, entry) : identified || entry.drawnSeason;
            const stats = entry ? Gamecast.describeStats(entry.stats || {}) : null;
            const summary = stats || (final && entry && !entry.availabilityUpdate ? entry.stats ? 'No scoring stats' : 'No game recorded' : null);
            return h('div', { className: `tl-live-player is-${side}${entry?.scoring ? ' is-scoring' : ''}`, 'data-entry-id': entry?.entryId },
            h('div', { className: 'tl-live-player-name' },
                h('strong', null, entry?.name || 'Empty slot'),
                entry && h('small', { className: 'tl-live-player-edition' },
                    h('span', { className: 'tl-live-edition-compact',
                        'aria-label': identified ? `Identified season: ${identified}` : hidden && edition ? `${edition} · hidden year` : undefined },
                        h('span', { className: hidden ? undefined : 'tl-scouting-year-inline' }, edition || (hidden ? 'Hidden year' : '—')),
                        hidden && edition && h('span', { className: 'tl-live-edition-full' }, '· hidden year'),
                        entry.slot !== entry.position ? ` · ${entry.position}` : '')),
                entry?.availabilityUpdate && h('small', { className: 'tl-live-availability', role: 'status' },
                    entry.availabilityUpdate.status === 'out' ? 'OUT · VAULT SIMULATION' : 'NO RECORDED APPEARANCE')),
            weekData && h('strong', { className: 'tl-live-player-points tabular' }, entry ? formatPoints(entry.points) : '—'),
            summary && h('span', { className: `tl-live-player-stats${final && !entry.stats ? ' is-no-game' : ''}` }, summary));
        };
        return h('section', { className: `tl-live-lineups${unpaired ? ' is-unpaired' : ''}`, 'aria-label': unpaired ? 'Starting lineup on a regular-season bye' : 'Head-to-head starting lineups' },
            h('div', { className: 'tl-live-lineups-title' },
                h('h3', null, unpaired ? 'Your scoring lineup' : 'Starting lineups'),
                weekData && h('label', { className: 'tl-coach-details' }, h('input', { type: 'checkbox' }), 'Full stats')),
            h('div', { className: 'tl-live-lineups-head' }, h('strong', null, sides[0].team?.name || ids[0]), h('span', { 'aria-hidden': true }, unpaired ? '' : '·'), !unpaired && h('strong', null, sides[1].team?.name || ids[1])),
            rows.map(item => h('div', { key: `${item.slot}:${item.index}`, className: 'tl-live-lineup-row' },
                player(item.entries[0], 'left'),
                h('span', { className: 'tl-live-lineup-slot', 'data-duel': item.slot === duelSlot || undefined, title: item.slot.replaceAll('_', ' ') }, item.slot === 'SUPER_FLEX' ? 'SFLEX' : item.slot),
                !unpaired && player(item.entries[1], 'right'))));
    }

    function ScoringReceipt({ starter, scoring, eraAdjusted }) {
        const saved = Number.isFinite(starter.points) ? starter.points : null;
        const receipt = window.App.TimeLeagueSeason.scoringBreakdown(starter.stats, scoring);
        const factor = Number.isFinite(starter.factor) ? starter.factor : eraAdjusted ? null : 1;
        const calculated = receipt && factor !== null ? Math.round(receipt.total * factor * 100) / 100 : null;
        const matches = saved !== null && calculated !== null && Math.round(saved * 100) === Math.round(calculated * 100);
        return h('div', { className: 'tl-score-calculation', 'aria-label': `${starter.name} scoring calculation` },
            receipt ? h(React.Fragment, null,
                h('table', { className: 'tl-score-ledger' },
                    h('caption', null, 'Recorded statistics · league scoring'),
                    h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Recorded stat'), h('th', { scope: 'col' }, 'Rate'), h('th', { scope: 'col' }, 'Points'))),
                    h('tbody', null, receipt.rows.map(row => h('tr', { key: row.id },
                        h('th', { scope: 'row' }, row.group === 'bonus' ? `${row.threshold}+ ${Gamecast.statLabel(row.stat)} bonus` : `${row.value} ${Gamecast.statLabel(row.stat, row.group, row.value)}`),
                        h('td', null, row.group === 'bonus' ? 'Met' : String(row.weight)), h('td', null, formatPoints(row.points)))),
                        receipt.rounding !== 0 && h('tr', null, h('th', { scope: 'row' }, 'Scoring rounding'), h('td', null, 'Cents'), h('td', null, formatPoints(receipt.rounding))))),
                !receipt.rows.length && h('p', null, 'No nonzero statistics were recorded in this saved game.'),
                factor !== 1 && h('dl', { className: 'tl-score-adjustment' },
                    h('dt', null, 'Base fantasy points'), h('dd', null, formatPoints(receipt.total)),
                    h('dt', null, 'Saved era factor'), h('dd', null, factor === null ? 'Unavailable' : `× ${factor}`),
                    calculated !== null && h(React.Fragment, null, h('dt', null, 'After era adjustment'), h('dd', null, formatPoints(calculated)))),
                !matches && h('p', { className: 'tl-score-context-note', role: 'note' }, 'This calculation does not reconcile with the original points. The saved result is kept.'),
                h('p', { className: 'tl-score-context-note' }, 'Zero counts omitted. Core stats and bonuses are rounded together. Other scoring fields round separately before the era adjustment.'),
                starter.coverage === 'regular-season-missing-stats' && h('p', { className: 'tl-score-context-note' }, 'This historical source does not include fumbles lost or two-point conversions.'))
                : h('p', null, starter.stats === null || starter.availability === 'no-record'
                    ? 'No recorded game is saved for this Vault week. No injury or NFL bye is inferred.'
                    : 'Recorded statistics are unavailable in this saved result. Its points remain saved.'),
            h('div', { className: 'tl-score-saved-total' }, h('strong', null, 'Saved fantasy points'), h('strong', { className: 'tabular' }, formatPoints(saved))));
    }

    function BoxScores({ league, week, teamName, identifiedYears, myTeamId }) {
        const resultOf = new Map(week.results.map((r) => [r.teamId, r]));
        const paired = new Set(week.matchups.flatMap(match => [match.home, match.away]));
        const groups = [
            ...week.matchups.map(match => ({ key: `${match.home}:${match.away}`, ids: [match.home, match.away], winner: match.winner,
                note: match.winner && match.homePoints === match.awayPoints ? `${teamName(match.winner)} wins on seed` : null })),
            ...week.results.filter(result => !paired.has(result.teamId)).map(result => ({ key: `unpaired:${result.teamId}`, ids: [result.teamId], unpaired: true,
                note: Engine.weekParticipation(league, result.teamId, week.week).kind === 'bye'
                    ? 'Regular-season bye · Counts toward points for and all-play. No win, loss or tie.'
                    : 'No head-to-head matchup recorded.' })),
        ].sort((a, b) => Number(b.ids.includes(myTeamId)) - Number(a.ids.includes(myTeamId)));
        return h('div', { className: 'tl-box-scores' },
            groups.map(group => h('div', { key: group.key, className: `tl-box-matchup${group.unpaired ? ' is-unpaired' : ''}` },
                group.note && h('p', { className: 'tl-box-unpaired-note' }, group.note),
                [...group.ids].sort((a, b) => Number(b === myTeamId) - Number(a === myTeamId)).map((teamId) => {
                    const result = resultOf.get(teamId);
                    return h('div', { key: teamId, className: 'tl-box-team', role: 'region', 'aria-label': `${teamName(teamId)} box score` }, h('table', { className: 'tl-tbl' },
                        h('thead', null, h('tr', null,
                            h('th', { 'aria-label': group.winner === teamId ? `${teamName(teamId)}, winner` : undefined }, teamName(teamId) + (group.winner === teamId ? ' ◆' : '')), h('th', { className: 'num' }, 'YEAR'), h('th', { className: 'num' }, formatPoints(result?.total)))),
                        h('tbody', null, (result?.starters ?? []).map((starter) => h('tr', { key: starter.entryId }, h('td', { colSpan: 3 },
                            h('details', { className: 'tl-score-player-receipt' },
                                h('summary', { 'aria-label': `Explain ${starter.name}'s ${formatPoints(starter.points)} points` },
                                    h('span', { className: 'tl-score-player-name' }, [starter.slot, starter.name].filter(Boolean).join(' · ')),
                                    h('span', { className: 'tl-score-player-edition' }, league.settings.hiddenYears && !league.yearsRevealed ? identifiedYears?.get(starter.editionId || starter.entryId) || starter.hiddenDecade || 'Hidden' : starter.drawnSeason),
                                    h('strong', { className: 'tabular' }, formatPoints(starter.points))),
                                h(ScoringReceipt, { starter, scoring: league.settings.scoring, eraAdjusted: league.settings.eraAdjusted }))))))));
                }))));
    }

    const matchupKey = row => `${row.home}:${row.away}`;
    function ScoreboardStrip({ rows, teams, myTeamId, selectedKey, onSelect, statusLabel, leaders = [], showLeaders, seeds }) {
        if (!rows.length) return null;
        const clubs = new Map(teams.map(team => [team.teamId, team]));
        return h('div', { className: 'tl-scoreboard-strip' }, rows.map(row => {
            const selected = selectedKey === matchupKey(row);
            const leader = leaders.find(player => player.teamId === row.home || player.teamId === row.away);
            const side = (id, points, otherPoints) => {
                const team = clubs.get(id);
                const leading = row.winner ? row.winner === id : points > otherPoints;
                return h('span', { className: `tl-sc-row${leading ? ' winning' : ''}` },
                    h('span', { className: 'tl-sc-team' }, seeds && h('small', null, `#${seeds.get(id)}`),
                        h(window.TimeLeagueHelmetIcon, { helmet: team?.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team?.name || id), size: 28 }),
                        h('span', null, team?.name || id)),
                    statusLabel !== 'UPCOMING' && h('span', { className: 'tl-sc-pts tabular' }, formatPoints(points)));
            };
            const status = statusLabel === 'UPCOMING' ? '' : ` · ${formatPoints(row.homePoints)} to ${formatPoints(row.awayPoints)}`;
            const decision = statusLabel === 'FINAL' && row.winner && row.homePoints === row.awayPoints
                ? `${clubs.get(row.winner)?.name || row.winner} wins on seed` : null;
            return h('div', { key: matchupKey(row), className: `tl-score-chip${selected ? ' is-selected' : ''}` },
                h('button', { type: 'button', className: 'tl-score-chip-select', 'aria-pressed': selected,
                    'aria-label': `Inspect ${clubs.get(row.home)?.name || row.home} vs. ${clubs.get(row.away)?.name || row.away} · ${statusLabel}${status}${decision ? ' · ' + decision : ''}`, onClick: () => onSelect(row) },
                    side(row.home, row.homePoints, row.awayPoints), side(row.away, row.awayPoints, row.homePoints),
                    decision && h('small', null, decision),
                    (selected || [row.home, row.away].includes(myTeamId)) && h('small', null, selected ? 'Viewing' : 'Your matchup')),
                showLeaders && leader && h('details', { className: 'tl-sc-leader' },
                    h('summary', null, 'Leading scorer'),
                    h('span', null, h('b', null, leader.name), ` · ${formatPoints(leader.points)} pts`, h('small', null, Gamecast.describeStats(leader.stats, 2)))));
        }));
    }

    function QuarterScore({ row, teams, timeline, landed, clock }) {
        const ids = row.mineIsHome ? [row.home, row.away] : [row.away, row.home];
        const totals = new Map(ids.map(id => [id, [0, 0, 0, 0]]));
        for (const event of landed) if (totals.has(event.teamId)) totals.get(event.teamId)[event.quarter - 1] += Math.round(event.points * 100);
        return h('div', { className: 'tl-quarter-score' }, h('table', { 'aria-label': 'Score by simulated quarter' },
            h('thead', null, h('tr', null, h('th', null, 'BY QUARTER'), timeline.quarters.map(q => h('th', { key: q.quarter, className: Gamecast.quarterAt(clock) === q.quarter ? 'current' : '' }, `Q${q.quarter}`)))),
            h('tbody', null, ids.map(id => h('tr', { key: id }, h('th', { scope: 'row' }, teams.find(team => team.teamId === id)?.name || id),
                timeline.quarters.map(q => h('td', { key: q.quarter, className: Gamecast.quarterAt(clock) === q.quarter ? 'current' : '' }, clock > q.start ? formatPoints(totals.get(id)[q.quarter - 1] / 100) : '—')))))));
    }

    function HeroMatchup({ row, teams, week, statusLabel, clockLabel, records, spotlight, seeds, round, replay }) {
        const left = row.mineIsHome ? row.home : row.away;
        const right = row.mineIsHome ? row.away : row.home;
        const leftPoints = row.mineIsHome ? row.homePoints : row.awayPoints;
        const rightPoints = row.mineIsHome ? row.awayPoints : row.homePoints;
        const final = statusLabel === 'FINAL';
        const upcoming = statusLabel === 'UPCOMING';
        const side = (id, points, first) => {
            const team = teams.find(item => item.teamId === id);
            if (!team) return null;
            const standing = records.find(item => item.teamId === id);
            const record = formatRecord(standing);
            const leading = row.winner ? row.winner === id : points > (first ? rightPoints : leftPoints);
            return h('div', { className: 'tl-hero-side' },
                h('span', { className: `tl-matchup-helmet${first ? ' is-left' : ''}`, 'aria-hidden': true },
                    h(window.TimeLeagueHelmetIcon, { helmet: team.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team.name), size: 84 })),
                h('div', { className: `tl-h-name${leading ? ' leading' : ''}` }, team.name),
                h('small', { className: 'tl-live-record', 'aria-label': `${seeds ? `Seed ${seeds.get(id)}, ` : ''}Regular-season record ${record}` },
                    seeds ? `#${seeds.get(id)} · ` : '', record),
                !upcoming && h('div', { className: `tl-h-pts tabular${leading ? ' leading' : ''}` }, formatPoints(points)));
        };
        const outcome = final && row.homePoints === row.awayPoints ? row.winner
            ? `${teams.find(team => team.teamId === row.winner)?.name} wins on the tiebreaker` : 'Tied game' : null;
        return h('div', { className: 'tl-hero-matchup', 'aria-label': `Week ${week} matchup score` },
            round && h('h2', { className: 'tl-cast-round' }, round),
            h('div', { className: 'tl-hero-top' },
                side(left, leftPoints, true),
                h('div', { className: 'tl-hero-mid' }, h('div', { className: 'tl-h-clock' }, upcoming ? 'VS' : final && !replay ? null : clockLabel)),
                side(right, rightPoints, false)),
            outcome && h('strong', { className: 'tl-cast-outcome' }, outcome),
            spotlight);
    }

    // The estimate has no roster inputs. Its only inputs are the score at the
    // displayed clock and time remaining. A final never presents fake odds.
    function matchupDetails({ row, final, clock, playback, teams, landed, eraAdjusted }) {
        const difference = row ? (row.homePoints - row.awayPoints) * (row.mineIsHome ? 1 : -1) : 0;
        const spread = Math.max(3, 24 * Math.sqrt(1 - Math.min(1, clock / GAMECAST_END)));
        const pct = Math.round(Math.max(1, Math.min(99, 100 / (1 + Math.exp(-difference / spread)))));
        return h('details', { className: 'tl-gamecast-details tl-matchup-analysis' },
            h('summary', null, playback || !final ? 'Matchup details' : 'Scoring'),
            row && !final && h(React.Fragment, null,
                h('div', { className: 'tl-win-prob' }, h('span', null, 'Estimated win chance'), h('strong', null, `${pct}% — ${100 - pct}%`)),
                h('div', { className: 'tl-score-bar', 'aria-hidden': true }, h('div', { className: 'tl-fill', style: { width: `${pct}%` } }), h('div', { className: 'tl-fill against', style: { width: `${100 - pct}%` } })),
                h('small', { className: 'tl-live-model-note' }, 'Uses score and time remaining. This is not a calibrated prediction.')),
            playback && row && h(QuarterScore, { row, teams, timeline: playback.timeline, landed, clock }),
            h('p', { className: 'tl-gameday-playback-note' }, 'Fantasy points use recorded historical games.', eraAdjusted ? ' Era adjustments apply.' : '',
                ' Quarter timing is simulated.', playback ? ' Playback controls do not change the saved result.' : ''));
    }

    function archiveLeader(week, teamName) {
        const { top, topTeam } = weekLeaders(week);
        if (top) return `Top scorer · ${top.player.name} (${teamName(top.teamId)}) · ${formatPoints(top.player.points)} pts`;
        if (topTeam) return `High score · ${teamName(topTeam.teamId)} · ${formatPoints(topTeam.total)} pts`;
        return null;
    }

    function WrTimeLeagueGamecastPanel({ league, cards, logIndex, logsMissing, eraFactors, onUpdate, onGoRoster, onlineMeta, autoPlayWeek, scoreRequest, onGoCeremony, onOpenGame, active = true, onPlaybackChange, seatTeamId, mailNotice, throughWeek }) {
        const [playback, setPlayback] = useState(null);
        const [clock, setClock] = useState(0);
        const [playing, setPlaying] = useState(false);
        const [speed, setSpeed] = useState(300);
        const [followMine, setFollowMine] = useState(true);
        const [warnings, setWarnings] = useState(null);
        const [boxWeek, setBoxWeek] = useState(null);
        const [selectedMatchup, setSelectedMatchup] = useState(null);
        const [boxTeamId, setBoxTeamId] = useState(null);
        const clockRef = useRef(0);
        const autoPlayed = useRef(null);
        const previousStage = useRef(league.weekStage);
        const previousWeek = useRef(league.currentWeek);
        const archiveRef = useRef(null);
        const inspectedRequest = useRef(null);
        const pendingScoreFocus = useRef(false);
        const primaryRef = useRef(null);
        const pendingPlaybackFocus = useRef(false);
        const pendingMatchupFocus = useRef(false);
        const activeRef = useRef(active);
        activeRef.current = active;
        const playbackLoop = useRef({ running: false, speed, epoch: 0 });
        const running = playing && active;
        // A queued frame can outlive its effect cleanup. Invalidate it during
        // render so a paused or hidden game stops before another frame lands.
        if (playbackLoop.current.running !== running || playbackLoop.current.speed !== speed) {
            playbackLoop.current = { running, speed, epoch: playbackLoop.current.epoch + 1 };
        }
        useEffect(() => {
            if (!autoPlayWeek || autoPlayed.current === autoPlayWeek) return;
            const weekData = league.finalizedWeeks.find(week => week.week === autoPlayWeek);
            if (!weekData) return;
            autoPlayed.current = autoPlayWeek;
            setPlayback({ timeline: Gamecast.buildGamecast({ week: weekData.week, results: weekData.results, matchups: weekData.matchups, seed: league.seed || league.leagueId, scoring: league.settings.scoring, simulatedAvailability: league.settings.gameDeckVersion === 1 }), weekData, finalized: league, live: true });
            setBoxWeek(null); clockRef.current = 0; setClock(0); setSpeed(300); setPlaying(active);
        }, [autoPlayWeek, league.finalizedWeeks, league.seed, league.leagueId, league.settings.scoring]);

        const myTeamId = (league.teams.find((t) => onlineMeta || seatTeamId ? t.teamId === (onlineMeta?.seatTeamId || seatTeamId) : t.manager === 'human') ?? league.teams[0])?.teamId;

        const teamName = useMemo(() => {
            const names = new Map(league.teams.map((t) => [t.teamId, t.name]));
            return (teamId) => names.get(teamId) ?? teamId;
        }, [league.teams]);

        const finishPlayback = useCallback(() => { setPlaying(false); }, []);

        useEffect(() => {
            if (!playing || !active) return;
            const epoch = ++playbackLoop.current.epoch;
            let raf = 0;
            let last = performance.now();
            const step = (now) => {
                if (!playbackLoop.current.running || playbackLoop.current.epoch !== epoch) return;
                const dt = Math.min(0.1, (now - last) / 1000);
                last = now;
                clockRef.current = Math.min(GAMECAST_END, clockRef.current + dt * GAMECAST_END / speed);
                setClock(clockRef.current);
                if (clockRef.current >= GAMECAST_END) { finishPlayback(); return; }
                raf = window.requestAnimationFrame(step);
            };
            raf = window.requestAnimationFrame(step);
            return () => {
                window.cancelAnimationFrame(raf);
                if (playbackLoop.current.epoch === epoch) playbackLoop.current.epoch += 1;
            };
        }, [playing, speed, finishPlayback, active]);

        // Keep this panel mounted across tabs, but pause its clock while away.
        useEffect(() => { if (!active) setPlaying(false); }, [active]);
        useEffect(() => {
            const advanced = previousStage.current === 'postgame' && league.weekStage !== 'postgame';
            if (!onlineMeta && previousStage.current === 'ready' && ['lineup', 'claims'].includes(league.weekStage)
                && previousWeek.current === league.currentWeek) {
                const reopened = Gamecast.duelMatchup(league, myTeamId, league.currentWeek);
                if (reopened && readDuel(league, reopened)) rememberDuel(league, reopened, null);
            }
            previousStage.current = league.weekStage;
            if (advanced || previousWeek.current !== league.currentWeek) {
                previousWeek.current = league.currentWeek;
                setBoxWeek(null);
                setBoxTeamId(null);
                pendingScoreFocus.current = false;
            }
            if (playback && (advanced || (playback.live && league.weekStage !== 'postgame' && league.currentWeek > playback.weekData.week))) {
                pendingPlaybackFocus.current = false;
                setPlayback(null); setPlaying(false); clockRef.current = 0; setClock(0);
            }
        }, [league.weekStage, league.currentWeek, playback]);

        const skipToEnd = event => {
            event?.currentTarget?.blur?.();
            pendingPlaybackFocus.current = true;
            clockRef.current = GAMECAST_END; setClock(GAMECAST_END); if (playing) finishPlayback();
        };
        const canRun = league.weekStage === 'ready' && (!onlineMeta || onlineMeta.role === 'commissioner') && league.phase === 'season' && cards !== null && cards.size > 0 && logIndex !== null && (!league.settings.eraAdjusted || Boolean(eraFactors?.size));

        const runGameDay = async (force) => {
            if (!canRun || !cards || !logIndex) return;
            const prepared = onlineMeta ? league : AI.aiPrepareWeek(league, cards, logIndex, eraFactors);
            if (!force) {
                const problems = Engine.lineupReadiness(prepared).blockers.flatMap(team => team.problems.map(problem => `${team.name} — ${problem}`));
                if (problems.length) { setWarnings(problems); return; }
            }
            setWarnings(null);
            // An online client has current-week hints, not the private draw.
            // Let the server score it; only saved results may start playback.
            let settled = league;
            if (!onlineMeta) {
                const finalized = Engine.finalizeCurrentWeek(prepared, logIndex, eraFactors, new Date().toISOString());
                if (!finalized.finalizedWeeks.some(item => item.week === league.currentWeek)) return;
                settled = { ...finalized, weekStage: 'postgame' };
            }
            const saved = await onUpdate(settled, { type: 'week', force });
            if (saved === false) return;
            const canonical = saved && typeof saved === 'object' ? saved : settled;
            const savedWeek = canonical.finalizedWeeks.find(item => item.week === league.currentWeek);
            if (!savedWeek) return;
            pendingPlaybackFocus.current = false;
            setPlayback({ timeline: Gamecast.buildGamecast({ week: savedWeek.week, results: savedWeek.results, matchups: savedWeek.matchups, seed: canonical.seed || canonical.leagueId, scoring: canonical.settings.scoring, simulatedAvailability: canonical.settings.gameDeckVersion === 1 }), weekData: savedWeek, finalized: canonical, live: true });
            setBoxWeek(null); clockRef.current = 0; setClock(0); setSpeed(300); setPlaying(true);
        };

        const replayWeek = (week) => {
            pendingPlaybackFocus.current = false;
            pendingMatchupFocus.current = true;
            setPlayback({ timeline: Gamecast.buildGamecast({ week: week.week, results: week.results, matchups: week.matchups, seed: league.seed || league.leagueId, scoring: league.settings.scoring, simulatedAvailability: league.settings.gameDeckVersion === 1 }), weekData: week, finalized: league, live: false });
            setBoxWeek(null); clockRef.current = 0; setClock(0); setSpeed(300); setPlaying(true);
        };

        const done = playback !== null && clock >= GAMECAST_END;
        const quarter = Gamecast.quarterAt(clock);
        const togglePlayback = useCallback(() => setPlaying(value => !value), []);
        const nextQuarter = useCallback(() => { setPlaying(false); clockRef.current = Gamecast.nextQuarterEnd(clockRef.current); setClock(clockRef.current); }, []);
        const landed = useMemo(() => (playback ? playback.timeline.events.filter((e) => e.t <= clock) : []), [playback, clock]);
        const liveTotals = useMemo(() => {
            const totals = new Map();
            if (!playback) return totals;
            if (done) { for (const [teamId, total] of Object.entries(playback.timeline.finals)) totals.set(teamId, total); return totals; }
            const cents = new Map();
            for (const event of landed) cents.set(event.teamId, (cents.get(event.teamId) ?? 0) + Math.round(event.points * 100));
            for (const [teamId, value] of cents) totals.set(teamId, value / 100);
            return totals;
        }, [playback, landed, done]);

        // The frame before the first playback effect is still pregame. Once
        // a result is public, a replay can retain already-discovered years.
        const pendingWeek = autoPlayWeek && autoPlayed.current !== autoPlayWeek && league.finalizedWeeks.some(week => week.week === autoPlayWeek) ? autoPlayWeek : null;
        const visibleThroughWeek = Math.min(
            throughWeek === undefined ? Infinity : Number.isInteger(throughWeek) ? Math.max(0, throughWeek) : 0,
            playback?.live && !done ? playback.weekData.week - 1 : pendingWeek ? pendingWeek - 1 : Infinity);
        const visibleWeeks = useMemo(() => league.finalizedWeeks.filter(item => item.week <= visibleThroughWeek), [league.finalizedWeeks, visibleThroughWeek]);
        const latest = league.finalizedWeeks.at(-1);
        const currentFinal = !playback && !pendingWeek && (league.weekStage === 'postgame' || league.phase === 'complete')
            && latest?.week <= visibleThroughWeek ? latest : null;
        const boxWeekData = !playback && !pendingWeek && visibleWeeks.find(item => item.week === boxWeek);
        const archiveWeek = boxWeekData && boxWeekData !== currentFinal ? boxWeekData.week : null;
        const savedFinal = boxWeekData || currentFinal;
        const displayedWeek = playback?.weekData || savedFinal;
        useEffect(() => {
            const state = playback ? { leagueId: league.leagueId, week: playback.weekData.week, done, playing: playing && active, quarter,
                replay: !playback.live, toggle: togglePlayback, nextQuarter }
                : archiveWeek ? { leagueId: league.leagueId, week: archiveWeek, done: true, replay: true, box: true, playing: false } : null;
            onPlaybackChange?.(state);
        }, [onPlaybackChange, league.leagueId, playback, done, playing, active, quarter, togglePlayback, nextQuarter, archiveWeek]);
        const weekLabel = displayedWeek?.week ?? Math.min(league.currentWeek, visibleThroughWeek + 1);
        const final = done || Boolean(savedFinal);
        // Freeze records at the opening whistle until this specific game is
        // final. A replay never inherits later weeks from the active season.
        const recordCutoff = final ? weekLabel : weekLabel - 1;
        const recordLeague = useMemo(() => ({ ...league, finalizedWeeks: visibleWeeks.filter(week => week.week <= recordCutoff) }), [league, visibleWeeks, recordCutoff]);
        const records = useMemo(() => Engine.computeStandings(recordLeague), [recordLeague]);
        const pairs = useMemo(() => displayedWeek ? [] : weekLabel > league.settings.regularSeasonWeeks
            ? Engine.playoffPairs(recordLeague, weekLabel) : league.schedule.find(item => item.week === weekLabel)?.pairs || [],
        [displayedWeek, weekLabel, recordLeague, league.schedule, league.settings.regularSeasonWeeks]);
        const identifiedYears = useMemo(() => {
            const years = new Map();
            if (!league.settings.hiddenYears || league.yearsRevealed || !window.WrTimeLeagueIdentifiedYear) return years;
            const entries = [...league.teams.flatMap(team => team.roster || []),
                ...(displayedWeek?.results || []).flatMap(result => result.starters || [])];
            const unique = new Map(entries.map(entry => [entry.editionId || entry.entryId, entry]));
            for (const [id, entry] of unique) {
                const year = window.WrTimeLeagueIdentifiedYear(league, entry, cards, logIndex, eraFactors, visibleThroughWeek);
                if (year !== null) years.set(id, year);
            }
            return years;
        }, [league, cards, logIndex, eraFactors, visibleThroughWeek, displayedWeek]);
        useEffect(() => {
            if (!active || !scoreRequest || scoreRequest.leagueId !== league.leagueId || inspectedRequest.current === scoreRequest
                || !Number.isInteger(scoreRequest.week) || pendingWeek || playback?.live && !done) return;
            const { week, teamId } = scoreRequest;
            const saved = visibleWeeks.find(item => item.week === week);
            let row;
            if (saved) {
                row = teamId && saved.matchups.find(match => [match.home, match.away].includes(teamId));
                if (teamId && !row && !saved.results.some(result => result.teamId === teamId)) return;
                setBoxTeamId(teamId || null);
                setBoxWeek(week);
                pendingScoreFocus.current = true;
            } else {
                // A Home matchup opens only this week's published schedule.
                // It cannot open or infer a pending scoring archive.
                if (!teamId || week !== league.currentWeek || week > visibleThroughWeek + 1 || league.phase !== 'season'
                    || league.weekStage === 'postgame' || league.finalizedWeeks.some(item => item.week === week)) return;
                const scheduled = week > league.settings.regularSeasonWeeks ? Engine.playoffPairs(league, week) : league.schedule.find(item => item.week === week)?.pairs;
                const pair = scheduled?.find(ids => ids.includes(teamId));
                if (!pair) return;
                row = { home: pair[0], away: pair[1] };
                setBoxWeek(null);
                pendingMatchupFocus.current = true;
            }
            inspectedRequest.current = scoreRequest;
            setSelectedMatchup(row ? { leagueId: league.leagueId, week, teamId, key: matchupKey(row) } : null);
            setFollowMine(true);
            setPlaying(false);
            setPlayback(null);
        }, [active, scoreRequest, league, pendingWeek, playback, done, visibleThroughWeek, visibleWeeks]);
        useEffect(() => {
            if (!active || !pendingScoreFocus.current || playback || !boxWeekData || !archiveRef.current) return;
            // Navigation also resets the room on the next frame. Apply this
            // more specific destination after the parent has restored its tab.
            const frame = window.requestAnimationFrame(() => {
                const target = archiveRef.current;
                if (!activeRef.current || !target || target.closest?.('[hidden]')) return;
                pendingScoreFocus.current = false;
                const bar = target.closest?.('.tl-root')?.querySelector?.('.tl-league-bar');
                if (bar) target.style.setProperty('--cast-header-height', Math.ceil(bar.getBoundingClientRect().height) + 'px');
                target.scrollIntoView?.({ block: 'start', behavior: 'auto' });
                target.focus?.({ preventScroll: true });
            });
            return () => window.cancelAnimationFrame(frame);
        }, [active, boxWeekData, boxTeamId, playback, scoreRequest]);
        useEffect(() => {
            if (!active || !done || !pendingPlaybackFocus.current) return;
            const frame = window.requestAnimationFrame(() => {
                const target = primaryRef.current;
                if (!activeRef.current || clockRef.current < GAMECAST_END || !target || target.closest?.('[hidden]')) return;
                pendingPlaybackFocus.current = false;
                // Match normal Vault navigation so the league header retains
                // its top padding below the shared development banner.
                (target.closest?.('.tl-root') || target).scrollIntoView?.({ block: 'start', behavior: 'auto' });
                target.focus?.({ preventScroll: true });
            });
            return () => window.cancelAnimationFrame(frame);
        }, [active, done]);
        useEffect(() => {
            if (!active || !pendingMatchupFocus.current || !primaryRef.current) return;
            pendingMatchupFocus.current = false;
            const target = primaryRef.current;
            (target.closest?.('.tl-root') || target).scrollIntoView?.({ block: 'start', behavior: 'auto' });
            target.focus?.({ preventScroll: true });
        }, [active, selectedMatchup, playback, boxWeek]);
        const canDuel = active && !onlineMeta && !pendingWeek && (Boolean(displayedWeek) ||
            (league.weekStage === 'ready' && league.currentWeek === weekLabel));
        const duel = useMemo(() => canDuel ? Gamecast.duelMatchup(league, myTeamId, weekLabel) : null,
            [canDuel, league, myTeamId, weekLabel]);
        const offer = useMemo(() => duel && !displayedWeek ? rivalOffer(league, duel) : null, [league, duel, displayedWeek]);
        const [duelRevision, refreshDuel] = useState(0);
        const duelSlot = useMemo(() => {
            const slot = duel && readDuel(league, duel);
            return displayedWeek || offer?.options.includes(slot) ? slot : null;
        }, [league, duel, offer, displayedWeek, duelRevision]);
        // Effects start playback after the first render. Keep the saved final
        // out of that intervening frame, including its accessible box scores.
        if (pendingWeek) return h('section', { className: 'tl-card', role: 'status' }, h('h2', null, `Opening Week ${pendingWeek} gamecast`));
        const matchupRows = displayedWeek ? displayedWeek.matchups.map(match => final
            ? { home: match.home, away: match.away, homePoints: match.homePoints, awayPoints: match.awayPoints, winner: match.winner }
            : { home: match.home, away: match.away, homePoints: liveTotals.get(match.home) ?? 0, awayPoints: liveTotals.get(match.away) ?? 0 })
            : pairs.map(([home, away]) => ({ home, away, homePoints: 0, awayPoints: 0 }));
        const myRow = matchupRows.find(row => row.home === myTeamId || row.away === myTeamId);
        const participation = Engine.weekParticipation(displayedWeek ? league : recordLeague, myTeamId, weekLabel);
        const observer = participation.kind === 'observer';
        const bye = participation.kind === 'bye';
        const round = playoffRound(league, weekLabel);
        const seeds = round && new Map(records.map((team, index) => [team.teamId, index + 1]));
        const selectedRow = selectedMatchup?.leagueId === league.leagueId && selectedMatchup.week === weekLabel
            ? matchupRows.find(row => matchupKey(row) === selectedMatchup.key) : null;
        const selected = selectedRow || myRow || (observer && matchupRows.length === 1 ? matchupRows[0] : null);
        const viewRow = selected && { ...selected, mineIsHome: selected.home === myTeamId || selected.away !== myTeamId && selected.away !== selectedMatchup?.teamId };
        const viewingOther = Boolean(selected && selected !== myRow);
        const selectMatchup = row => {
            pendingMatchupFocus.current = true;
            setSelectedMatchup(row ? { leagueId: league.leagueId, week: weekLabel, key: matchupKey(row) } : null);
            setFollowMine(true);
        };
        const returnToOwn = viewingOther && (!observer || matchupRows.length > 1)
            && h('button', { type: 'button', className: 'tl-btn tl-gameday-return', onClick: () => selectMatchup(null) },
                myRow ? 'Your matchup →' : bye ? 'Your lineup →' : 'All playoff games');
        const leaders = new Map();
        for (const event of landed) {
            if (event.kind === 'availability') continue;
            const key = `${event.teamId}:${event.entryId}`;
            const row = leaders.get(key) || { name: event.playerName, teamId: event.teamId, points: 0, stats: {} };
            row.points = (Math.round(row.points * 100) + Math.round(event.points * 100)) / 100;
            Gamecast.addStats(row.stats, event.stats);
            leaders.set(key, row);
        }
        const leagueLeaders = [...leaders.values()].sort((a, b) => b.points - a.points);
        const statusLabel = final ? 'FINAL' : playback ? playing ? 'SIMULATION' : 'PAUSED' : 'UPCOMING';
        const clockLabel = playback ? Gamecast.clockLabel(clock) : savedFinal ? 'FINAL' : `WK ${weekLabel}`;
        // Home reuses the paused timeline. No unplayed final, winner, or
        // future draw is needed to render the scoreboard or opening records.
        if (onOpenGame) {
            if (!playback || done || !playback.live) return null;
            const standings = Engine.visibleSeason(league, weekLabel - 1);
            const rows = myRow ? [myRow, ...matchupRows.filter(row => row !== myRow)] : matchupRows;
            return h('div', { className: 'tl-gameday-panel tl-paused-board' },
                h('section', { className: 'tl-round-overview', 'aria-label': `Week ${weekLabel} scores so far` },
                    h('h2', null, round || 'Scoreboard', h('span', null, clockLabel)),
                    bye && h('strong', { className: 'tabular' }, `Bye · ${formatPoints(liveTotals.get(myTeamId) ?? 0)} lineup pts`),
                    h(ScoreboardStrip, { rows, teams: league.teams, myTeamId, seeds, leaders: leagueLeaders,
                        statusLabel: 'PAUSED', showLeaders: Boolean(leagueLeaders.length),
                        onSelect: row => { selectMatchup(row); onOpenGame(); } })),
                window.WrTimeLeagueStandingsPanel && h('div', { className: 'tl-home tl-home-show' },
                    h('div', { className: 'tl-paused-standings' },
                        h(window.WrTimeLeagueStandingsPanel, { league: standings, embedded: true }))));
        }
        const strip = league.phase !== 'draft' && matchupRows.length > 0 && (!viewRow || matchupRows.length > 1)
            ? h(ScoreboardStrip, { rows: matchupRows, teams: league.teams, myTeamId, seeds,
                selectedKey: viewRow ? matchupKey(viewRow) : null, onSelect: selectMatchup, leaders: leagueLeaders,
                showLeaders: Boolean(playback), statusLabel }) : null;
        const followsOwn = followMine && (Boolean(viewRow) || bye);
        const ownEvent = event => viewRow ? event.teamId === viewRow.home || event.teamId === viewRow.away : event.teamId === myTeamId;
        const visibleEvents = followsOwn ? landed.filter(ownEvent) : landed;
        const currentPlay = visibleEvents.at(-1);
        const nextPlay = () => {
            setPlaying(false);
            const next = playback.timeline.events.find(event => event.t > clockRef.current && (!followsOwn || ownEvent(event)));
            clockRef.current = next ? next.t : GAMECAST_END;
            setClock(clockRef.current);
        };
        const kickoff = !final && playback && !currentPlay && (viewRow || bye)
            ? (viewRow ? viewRow.mineIsHome ? [viewRow.home, viewRow.away] : [viewRow.away, viewRow.home] : [myTeamId])
                .map(id => displayedWeek.results.find(result => result.teamId === id)?.starters.find(entry => entry.slot === 'QB')?.name).filter(Boolean) : [];
        const spotlight = currentPlay ? h('div', { className: `tl-current-play tl-live-spotlight${currentPlay.isTouchdown ? ' is-touchdown' : ''}`,
            key: `${currentPlay.t}:${currentPlay.teamId}:${currentPlay.entryId}` },
            h('span', { className: 'tl-label' }, `${teamName(currentPlay.teamId)} · ${Gamecast.clockLabel(currentPlay.t)}`),
            h('h3', null, currentPlay.description),
            currentPlay.kind !== 'availability' && h('strong', { className: currentPlay.points < 0 ? 'negative' : '' },
                `${currentPlay.points >= 0 ? '+' : ''}${formatPoints(currentPlay.points)}`))
            : kickoff.length ? h('div', { className: 'tl-current-play tl-live-spotlight' },
                h('span', { className: 'tl-label' }, kickoff.length === 1 ? 'Starting QB' : 'Starting QBs'),
                h('h3', null, kickoff.join(' vs. '))) : null;
        const overview = observer && !viewRow;
        const hero = viewRow
            ? h(HeroMatchup, { row: viewRow, teams: league.teams, week: weekLabel, records, spotlight, seeds, round,
                replay: playback && !playback.live, statusLabel, clockLabel })
            : overview ? h('section', { className: 'tl-round-overview', 'aria-label': 'Playoff games' },
                h('h2', null, round || 'Playoffs', displayedWeek && h('span', null, clockLabel)), strip, spotlight)
                : bye ? h('section', { className: 'tl-week-participation', 'aria-label': 'Regular-season bye' },
                    h('h2', null, 'Regular-season bye', displayedWeek && h('span', null, clockLabel)),
                    displayedWeek && h('strong', { className: 'tabular' },
                        `${final ? 'Final lineup points' : 'Lineup points so far'}: ${formatPoints(playback ? liveTotals.get(myTeamId) ?? 0 : savedFinal.results.find(result => result.teamId === myTeamId)?.total)}`),
                    h('p', null, 'Your lineup counts toward points for and all-play. No head-to-head win, loss or tie.'), spotlight)
                    : h('p', { role: 'status' }, 'Matchup unavailable.');
        const ownDuel = Boolean(duel && viewRow && !viewingOther);
        const challenge = ownDuel && !displayedWeek && offer && h(DuelOffer, { duel, offer, selected: duelSlot, onPick: slot => {
            rememberDuel(league, duel, slot);
            refreshDuel(value => value + 1);
        } });
        const duelScore = ownDuel && displayedWeek && duelSlot && h(DuelScore, { duel, slot: duelSlot, week: displayedWeek, landed, final });
        const lineups = !overview && h(LiveLineups, { league, row: viewRow, singleTeamId: !viewRow && bye ? myTeamId : null, teams: league.teams, rosterSlots: league.settings.rosterSlots,
            weekData: displayedWeek, landed, final, currentPlay, identifiedYears, duelSlot: ownDuel ? duelSlot : null });
        const controls = playback && h('section', { className: 'tl-gameday-controls', 'aria-label': 'Game playback controls' },
            !done ? h(React.Fragment, null,
                h('span', { className: 'tl-cast-progress', role: 'progressbar', 'aria-label': 'Game playback', 'aria-valuenow': Math.round(clock / GAMECAST_END * 100), 'aria-valuemin': 0, 'aria-valuemax': 100 },
                    h('span', { style: { transform: `scaleX(${clock / GAMECAST_END})` } })),
                h('div', { className: 'tl-cast-controls' },
                    !onPlaybackChange && h('button', { className: 'tl-btn', onClick: togglePlayback }, playing ? 'PAUSE' : 'RESUME'),
                    !onPlaybackChange && h('button', { className: 'tl-btn', onClick: nextQuarter }, 'NEXT QUARTER'),
                    h('button', { className: 'tl-btn', onClick: nextPlay }, 'NEXT PLAY'),
                    h('button', { className: 'tl-btn', onClick: skipToEnd }, 'INSTANT'),
                    h('details', { className: 'tl-cast-options' },
                        h('summary', { 'aria-label': `Playback options · ${speed / 60} minute game` }, h('span', { className: 'tl-active-pace' }, `${speed / 60} min`), h('span', { className: 'tl-options-title' }, 'Game duration')),
                        h('div', { className: 'tl-cast-choices', role: 'group', 'aria-label': 'Game duration' },
                            CAST_DURATIONS.map(duration => h('button', { key: duration, className: 'tl-btn', 'aria-pressed': speed === duration, onClick: () => setSpeed(duration) }, `${duration / 60} MIN`))),
                        (viewRow || bye) && h('div', { className: 'tl-cast-choices', role: 'group', 'aria-label': 'Follow plays' },
                            h('button', { className: 'tl-btn', 'aria-pressed': followMine, onClick: () => setFollowMine(true) }, viewRow ? viewingOther ? 'SELECTED MATCHUP' : 'MY MATCHUP' : 'MY LINEUP'),
                            h('button', { className: 'tl-btn', 'aria-pressed': !followMine, onClick: () => setFollowMine(false) }, 'ALL MATCHUPS')))))
                : h('div', { className: 'tl-cast-finish-actions' },
                    h('button', { className: 'tl-btn', onClick: () => {
                        pendingPlaybackFocus.current = false;
                        setPlayback({ ...playback, live: false });
                        clockRef.current = 0;
                        setClock(0);
                        setPlaying(false);
                    } }, 'REPLAY FROM START'),
                    league.phase === 'complete' && onGoCeremony && h('button', { className: 'tl-btn', onClick: onGoCeremony }, 'CHAMPIONSHIP CEREMONY'),
                    h('button', { className: 'tl-btn', onClick: () => {
                        pendingPlaybackFocus.current = false;
                        setPlayback(null);
                        clockRef.current = 0;
                        setClock(0);
                    } }, 'CLOSE GAMECAST')));
        const command = !playback && !archiveWeek && league.phase === 'season' && league.weekStage === 'ready' && (!onPlaybackChange || warnings || logsMissing || !logIndex || !cards?.size || (league.settings.eraAdjusted && !eraFactors?.size)) && h('div', { className: 'tl-card tl-gameday-command' },
                logsMissing && h('div', { className: 'tl-feedrow urgent' }, h('time', null, 'DATA'), h('p', null, 'Weekly game data has not loaded. Use Retry loading above.')),
                !logsMissing && !logIndex && h('div', { className: 'tl-feedrow' }, h('time', null, 'DATA'), h('p', null, 'Loading historical games…')),
                cards !== null && cards.size === 0 && h('div', { className: 'tl-feedrow urgent' }, h('time', null, 'DATA'), h('p', null, 'The player archive has not loaded. Use Retry loading above.')),
                league.settings.eraAdjusted && !eraFactors?.size && h('div', { className: 'tl-feedrow caution' }, h('time', null, 'DATA'), h('p', null, 'Era scoring must load before game day. If loading fails, use Retry loading above.')),
                warnings && h('div', { style: { marginBottom: 10 } },
                    warnings.map((problem, i) => h('div', { key: i, className: 'tl-feedrow caution' }, h('time', null, 'LINEUP'), h('p', null, problem))),
                    h('div', { style: { display: 'flex', gap: 8, marginTop: 8 } },
                        h('button', { className: 'tl-btn', onClick: onGoRoster }, 'FIX LINEUPS'),
                        h('button', { className: 'tl-btn', onClick: () => runGameDay(true) }, 'RUN ANYWAY'))),
                !onPlaybackChange && h('button', { className: 'tl-btn primary', disabled: !canRun, onClick: () => runGameDay(false), style: { width: '100%', justifyContent: 'center', padding: '10px', marginTop: 4 } }, onlineMeta && onlineMeta.role !== 'commissioner' ? 'WAITING FOR COMMISSIONER' : '▶ RUN GAME DAY'));
        const closeBox = () => {
            pendingScoreFocus.current = false;
            pendingMatchupFocus.current = true;
            setBoxWeek(null);
            setBoxTeamId(null);
            if (archiveWeek) setSelectedMatchup(null);
        };
        const archive = !playback && visibleWeeks.length > 0 && h('section', { role: 'region', 'aria-label': 'Saved week archive', className: 'tl-card tl-gamecast-archive' },
            h('h2', null, 'Week archive'),
            [...visibleWeeks].reverse().map(week => h('div', { key: week.week, className: 'tl-gamecast-archive-row' },
                h('span', { className: 'tl-label' }, `WK ${String(week.week).padStart(2, '0')}`),
                h('span', { className: 'tl-archive-headline' }, archiveLeader(week, teamName)),
                h('button', { className: 'tl-btn', onClick: () => replayWeek(week) }, 'REPLAY'),
                h('button', { className: 'tl-btn', 'aria-expanded': boxWeek === week.week, onClick: () => {
                    if (boxWeek === week.week) { closeBox(); return; }
                    pendingScoreFocus.current = true;
                    setBoxTeamId(week.week === weekLabel && viewRow ? viewRow.mineIsHome ? viewRow.home : viewRow.away : null);
                    setBoxWeek(week.week);
                } }, boxWeek === week.week ? 'HIDE BOX' : 'BOX SCORE'))),
            boxWeekData && h('section', { ref: archiveRef, className: 'tl-box-open', role: 'region', tabIndex: -1, 'aria-label': `Week ${boxWeekData.week} box scores` },
                h('header', null, h('h2', null, `Week ${boxWeekData.week} box scores`),
                    h('button', { type: 'button', className: 'tl-btn', onClick: closeBox, 'aria-label': 'Close box scores' }, 'Close')),
                h(BoxScores, { league, week: boxWeekData, teamName, identifiedYears, myTeamId: boxTeamId || myTeamId })));
        return h('div', { className: `tl-gameday-panel${playback ? ' is-playback' : ''}`, 'data-participation': viewRow ? 'matchup' : participation.kind },
            h('div', { className: 'tl-gameday-primary', ref: primaryRef, tabIndex: -1, role: 'region', 'aria-label': `Week ${weekLabel} matchup` },
                h('div', { className: 'tl-gameday-score-rail' }, returnToOwn, hero, controls, command, challenge,
                    matchupDetails({ row: viewRow, final, clock, playback, teams: league.teams, landed, eraAdjusted: league.settings.eraAdjusted })),
                duelScore, lineups),
            final && !archiveWeek && mailNotice,
            !overview && strip && h('details', { className: 'tl-gamecast-details tl-match-picker' }, h('summary', null, 'All matchups'), strip),
            league.phase === 'complete' && currentFinal && !archiveWeek && onGoCeremony && h('button', { className: 'tl-btn', onClick: onGoCeremony }, 'CHAMPIONSHIP CEREMONY'),
            archive);
    }

    window.WrTimeLeagueGamecastPanel = WrTimeLeagueGamecastPanel;
    window.WrTimeLeagueScoringReceipt = ScoringReceipt;
    window.WrTimeLeagueDuelFinal = WrTimeLeagueDuelFinal;
})();
