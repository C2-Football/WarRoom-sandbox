// ══════════════════════════════════════════════════════════════════
// js/components/time-league-standings-panel.js — window.WrTimeLeagueStandingsPanel
// Ported from the StandingsPanel portion of The Duat's app/TimeLeagueView.tsx,
// with team avatars and a computed win/loss streak column added.
// ══════════════════════════════════════════════════════════════════
(function () {
    'use strict';
    const { useMemo } = React;
    const h = React.createElement;
    const Engine = window.App.TimeLeagueEngine;
    const { formatPoints, formatRecord, streakFor } = window.App.TimeLeagueUI;

    function WrTimeLeagueStandingsPanel({ league, embedded = false, showHeading = true, profileTeamId = '', profileOnly = false, onCloseProfile, onInspectScore, children }) {
        const standings = useMemo(() => Engine.computeStandings(league), [league]);
        const teamOf = (teamId) => league.teams.find((t) => t.teamId === teamId);
        const [selectedId, setSelectedId] = React.useState(profileTeamId);
        const detailsRef = React.useRef(null);
        const selectedTrigger = React.useRef(null);
        const selected = teamOf(selectedId);
        const selectedRow = standings.find(row => row.teamId === selected?.teamId);
        const scored = league.finalizedWeeks.filter(week => week.week <= league.settings.regularSeasonWeeks).length;
        const leader = standings[0];
        const scoringLeader = [...standings].sort((a,b) => b.pointsFor-a.pointsFor)[0];
        const past = league.finalizedWeeks.map(week => ({ week: week.week, result: week.results.find(row => row.teamId === selected?.teamId),
            match: week.matchups.find(match => match.home === selected?.teamId || match.away === selected?.teamId),
            participation: Engine.weekParticipation(league, selected?.teamId, week.week) }));
        const participationLabel = (participation, week) => participation.kind === 'bye' ? 'Bye · lineup points still count'
            : participation.kind === 'observer' ? 'Not in this playoff round'
                : participation.kind === 'inactive' ? 'No scheduled game'
                    : week > league.settings.regularSeasonWeeks ? 'Playoff matchup not yet set' : 'Matchup not recorded';
        const upcoming = selected && league.phase !== 'complete' ? Array.from({ length: Math.max(0, Engine.seasonEndWeek(league) - league.currentWeek + 1) }, (_, index) => {
            const week = league.currentWeek + index;
            const participation = Engine.weekParticipation(league, selected.teamId, week);
            return { week, opponent: participation.pair ? teamOf(participation.pair.find(id => id !== selected.teamId))?.name || 'Opponent unavailable' : participationLabel(participation, week) };
        }) : [];
        const metric = (label, value, detail) => h('div', { className: 'tl-command-metric' }, h('small', null, label), h('strong', null, value), detail && h('span', null, detail));
        const recent = row => {
            const { match, result, week, participation } = row;
            const home = match?.home === selected.teamId;
            const opponent = match && teamOf(home ? match.away : match.home);
            const mine = match ? home ? match.homePoints : match.awayPoints : result?.total;
            const theirs = match && (home ? match.awayPoints : match.homePoints);
            const score = match ? `${formatPoints(mine)}–${formatPoints(theirs)}` : result ? `${formatPoints(mine)} pts` : '—';
            const outcome = match && (match.winner == null ? 'Tie' : match.winner === selected.teamId ? 'Win' : 'Loss');
            const label = match ? `${outcome} vs. ${opponent?.name || 'Unknown opponent'}${mine === theirs && match.winner ? ' · Tiebreaker' : ''}` : participationLabel(participation, week);
            const action = onInspectScore && result;
            return h(action ? 'button' : 'div', { key: week, className: 'tl-command-result',
                ...(action ? { type: 'button', onClick: () => onInspectScore(week, selected.teamId),
                    'aria-label': `Week ${week} · ${label} · ${score} · Box score` } : {}) },
            h('small', null, `W${week}`), h('strong', null, score), h('span', null, label));
        };
        const champion = !embedded && league.phase === 'complete' && league.championTeamId ? teamOf(league.championTeamId) : null;
        const selectTeam = (teamId, event) => {
            selectedTrigger.current = event?.currentTarget || null;
            setSelectedId(selectedId === teamId ? '' : teamId);
        };
        React.useEffect(() => {
            if (!selectedId || profileOnly) return;
            detailsRef.current?.focus?.({ preventScroll: true });
            detailsRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
        }, [selectedId]);
        return h('div', { className: 'tl-command-center' },
            !embedded && !profileOnly && h('div', { className: 'tl-command-metrics' },
                metric('League leader', scored ? teamOf(leader?.teamId)?.name : '—', scored ? formatRecord(leader) : null),
                metric('Points per week', scored ? formatPoints(scoringLeader.pointsFor / scored) : '—', scored ? teamOf(scoringLeader.teamId)?.name : null),
                metric('Weeks remaining', Math.max(0, league.settings.regularSeasonWeeks-scored))),
            !profileOnly && h('div', { className: 'tl-card' },
            showHeading && h('div', { className: 'tl-card-title' }, h('span', null, 'Standings'), h('small', null, `${scored} of ${league.settings.regularSeasonWeeks} weeks scored`)),
            champion && h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', marginBottom: 10, borderBottom: '1px solid var(--charcoal)' } },
                h('span', { style: { fontSize: 20 } }, '🏆'),
                h('div', null, h('span', { className: 'tl-label', style: { display: 'block' } }, 'Champion'), h('strong', { style: { fontFamily: 'var(--font-title)', fontSize: 16 } }, champion.name))),
            h('div', { className: 'tl-standings-mobile', 'aria-label': 'League standings' },
                h('div', { className: 'tl-standings-mobile-head', 'aria-hidden': true }, h('span', null, '#'), h('span', null, 'Team'), h('span', null, 'Record'),
                    h('span', { className: 'tl-standings-allplay' }, 'All-play'), h('span', { title: 'Points for' }, 'PF'), h('span', { className: 'tl-standings-against', title: 'Points against' }, 'PA')),
                standings.map((row, position) => {
                    const team = teamOf(row.teamId);
                    const record = formatRecord(row);
                    const streak = streakFor(league, row.teamId, league.settings.regularSeasonWeeks);
                    return h('button', { key: row.teamId, type: 'button', className: `tl-standings-mobile-row${selectedId === row.teamId ? ' is-selected' : ''}`,
                        'aria-label': `${position + 1}. ${team?.name ?? row.teamId}, ${record}, ${formatPoints(row.pointsFor)} points for, ${formatPoints(row.pointsAgainst)} points against. View team details`,
                        'aria-expanded': selectedId === row.teamId, onClick: event => selectTeam(row.teamId, event) },
                    h('span', { className: 'tl-standings-rank' }, position + 1),
                    h('span', { className: 'tl-standings-team' },
                        h(window.TimeLeagueHelmetIcon, { helmet: team?.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team?.name || row.teamId), size: 26 }),
                        h('span', null, h('strong', null, team?.name ?? row.teamId), h('small', null, league.championTeamId === row.teamId ? 'Champion' : streak ? `${streak.kind}${streak.count} streak` : team?.manager === 'ai' ? 'CPU' : 'Human'))),
                    h('span', { className: 'tabular' }, record),
                    h('span', { className: 'tl-standings-allplay tabular' }, row.allPlayWins + '–' + row.allPlayLosses),
                    h('strong', { className: 'tabular' }, formatPoints(row.pointsFor)),
                    h('span', { className: 'tl-standings-against tabular' }, formatPoints(row.pointsAgainst)));
                })),
            h('div', { className: 'tl-standings-desktop', style: { overflowX: 'auto' } }, h('table', { className: 'tl-tbl' },
                h('thead', null, h('tr', null,
                    h('th', { className: 'num' }, '#'), h('th', null, 'Team'), h('th', { className: 'num' }, 'W'), h('th', { className: 'num' }, 'L'), h('th', { className: 'num' }, 'T'),
                    h('th', { className: 'num' }, 'Streak'), h('th', { className: 'num' }, 'All-Play'), h('th', { className: 'num', title: 'Points for' }, 'PF'), h('th', { className: 'num', title: 'Points against' }, 'PA'))),
                h('tbody', null, standings.map((row, position) => {
                    const team = teamOf(row.teamId);
                    const streak = streakFor(league, row.teamId, league.settings.regularSeasonWeeks);
                    return h('tr', { key: row.teamId, className: league.championTeamId === row.teamId ? 'selected' : undefined },
                        h('td', { className: 'num tabular' }, position + 1),
                        h('td', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                            h(window.TimeLeagueHelmetIcon, { helmet: team?.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team?.name || row.teamId), size: 22 }),
                            h('button', { className: 'tl-command-team', 'aria-pressed': selected?.teamId === row.teamId, onClick: event => selectTeam(row.teamId, event) }, team?.name ?? row.teamId), ' ', h('span', { className: 'tl-standing-manager' }, team?.manager === 'ai' ? 'CPU' : 'Human')),
                        h('td', { className: 'num tabular' }, row.wins), h('td', { className: 'num tabular' }, row.losses), h('td', { className: 'num tabular' }, row.ties),
                        h('td', { className: 'num' }, streak ? h('span', { className: `tl-streak ${streak.kind}` }, `${streak.kind}${streak.count}`) : '—'),
                        h('td', { className: 'num tabular' }, `${row.allPlayWins}–${row.allPlayLosses}`),
                        h('td', { className: 'num tabular' }, formatPoints(row.pointsFor)), h('td', { className: 'num tabular' }, formatPoints(row.pointsAgainst)));
                }))))),
            selected && h('section', { className: 'tl-command-intel tl-card', tabIndex: -1, ref: detailsRef, 'aria-label': `${selected.name} team details` },
                !profileOnly && h('div', { className: 'tl-card-title' }, h('span', null, `${selected.name} · Team details`), h('button', { className: 'tl-btn icon', 'aria-label': 'Close team details', onClick: () => { setSelectedId(''); onCloseProfile?.(); selectedTrigger.current?.focus?.(); } }, '×')),
                h('div', { className: 'tl-command-metrics' },
                    metric('Regular season', formatRecord(selectedRow)),
                    metric('Points against', formatPoints(selectedRow.pointsAgainst)),
                    metric('Point differential', formatPoints(selectedRow.pointsFor - selectedRow.pointsAgainst)),
                    metric('All-play', `${selectedRow.allPlayWins}–${selectedRow.allPlayLosses}`)),
                profileOnly && children,
                h('div', { className: 'tl-command-columns' },
                    h('div', null, h('h3', null, 'Recent form'),
                        past.length ? past.slice(-5).reverse().map(recent) : h('p', null, 'No completed games.')),
                    h('div', null, h('h3', null, 'Remaining schedule'),
                        upcoming.length ? upcoming.map(row => h('div', { key: row.week, className: 'tl-command-result' }, h('small', null, `W${row.week}`), h('strong', null, row.opponent))) : h('p', null, league.phase === 'complete' ? 'Season complete.' : 'No remaining scheduled games.')))));

    }

    window.WrTimeLeagueStandingsPanel = WrTimeLeagueStandingsPanel;
})();
