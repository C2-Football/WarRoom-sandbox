// A replayable celebration built only from the viewer's saved results.
(function () {
    'use strict';
    const h = React.createElement;
    const { TimeLeagueUI: UI, TimeLeagueEngine: Engine } = window.App;
    const { formatPoints, formatRecord, scoreMargin } = UI;
    const button = (props, ...children) => h('button', { type: 'button', ...props }, ...children);
    const helmet = (team, size) => window.TimeLeagueHelmetIcon && h(window.TimeLeagueHelmetIcon, {
        helmet: team.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team.name), size,
    });

    function championshipStory(league) {
        if (league.phase !== 'complete' || !league.championTeamId) return null;
        const champion = league.teams.find(team => team.teamId === league.championTeamId);
        if (!champion) return null;
        const weeks = [...(league.finalizedWeeks || [])].sort((a, b) => a.week - b.week);
        const involved = match => match.home === champion.teamId || match.away === champion.teamId;
        const postseason = weeks.filter(week => week.week > league.settings.regularSeasonWeeks);
        // As in the trophy case, a semifinal in an incomplete save is never a title game.
        const last = postseason.at(-1);
        const expected = Engine.playoffCount(league) ? Engine.seasonEndWeek(league) : null;
        const title = last?.matchups?.length === 1 && (!expected || last.week === expected) ? last.matchups[0] : null;
        const final = title && involved(title) && title.winner === champion.teamId ? title : null;
        const runnerId = final && (final.home === champion.teamId ? final.away : final.home);
        const runner = league.teams.find(team => team.teamId === runnerId) || null;
        const path = postseason.flatMap(week => week.matchups.filter(involved).map(match => ({ ...match, week: week.week })));
        const record = { wins: 0, losses: 0, ties: 0 };
        let points = 0;
        for (const week of weeks) {
            const match = week.matchups.find(involved);
            if (match) record[match.winner === null ? 'ties' : match.winner === champion.teamId ? 'wins' : 'losses']++;
            points += week.results.find(result => result.teamId === champion.teamId)?.total || 0;
        }
        const starters = final && last.results.find(result => result.teamId === champion.teamId)?.starters;
        const scorers = (starters || []).filter(player => Number.isFinite(player.points)).sort((a, b) => b.points - a.points);
        const mvp = scorers[0] || null;
        const leaders = scorers.filter(player => player.points === mvp.points);
        return { champion, runner, path, final, finalWeek: final ? last.week : null, leaders, mvp, record, points };
    }

    function trophy() {
        return h('svg', { className: 'tl-ceremony-cup', viewBox: '0 0 60 56', 'aria-hidden': true },
            h('path', { d: 'M17 11H5q0 18 17 18m21-18h12q0 18-17 18', stroke: '#d9a550', strokeWidth: 4, fill: 'none' }),
            h('path', { d: 'M14 6h32c-1 17-4 24-13 29v5l7 4H20l7-4v-5C18 30 15 23 14 6M18 47h24l2 5H16z', fill: '#f6d38a' }),
            h('path', { d: 'M30 6h16c-1 17-4 24-13 29v5l7 4H30z', fill: '#dba952' }),
            h('path', { d: 'M13 5h34M18 48h24', stroke: '#fff4cd', strokeWidth: 3, strokeLinecap: 'round' }),
            h('path', { d: 'm30 11 2.2 5.1 5.6.6-4.1 3.8 1.1 5.6-4.8-2.7-4.8 2.7 1.1-5.6-4.1-3.8 5.6-.6z', fill: '#70441a' }));
    }

    function stage({ league, story, onInspectScore, cards, logIndex, eraFactors, throughWeek }) {
        const { champion, runner, final, finalWeek, leaders, record, points } = story;
        const margin = scoreMargin(final);
        const score = team => final && h('strong', { className: 'tl-ceremony-score' },
            formatPoints(final.home === team.teamId ? final.homePoints : final.awayPoints));
        function year(player) {
            if (league.seasonsRevealed === false) return 'Sealed year';
            if (!league.settings.hiddenYears || league.yearsRevealed === true) return player.drawnSeason || '—';
            return window.WrTimeLeagueYearLabel?.(league, player, cards, logIndex, eraFactors, throughWeek)
                || window.App.TimeLeagueHiddenYears?.label(league, player, cards) || 'Hidden year';
        }
        return h('div', { className: 'tl-ceremony-stage' },
            h('div', { className: 'tl-ceremony-winner', 'data-team-id': champion.teamId },
                helmet(champion, 100),
                h('div', null, h('h2', null, champion.name),
                    h('span', { className: 'tl-ceremony-record' },
                        formatRecord(record), ' · ', formatPoints(points), ' pts', story.path.length > 0 && ' incl. playoffs')),
                score(champion)),
            runner && h('div', { className: 'tl-ceremony-runner', 'data-team-id': runner.teamId },
                helmet(runner, 42), h('span', null, runner.name), score(runner)),
            final && h('div', { className: 'tl-ceremony-verdict' },
                margin != null && h('strong', null, final.homePoints === final.awayPoints
                    ? 'The higher seed wins the tiebreaker.' : formatPoints(margin) + '-point win'),
                onInspectScore && button({ onClick: () => onInspectScore(finalWeek, champion.teamId),
                    'aria-label': 'Championship box score, Week ' + finalWeek }, 'Week ' + finalWeek + ' box score →')),
            leaders.length > 0 && h('div', { className: 'tl-ceremony-mvp' },
                h('h3', null, leaders.length > 1 ? 'Champion’s co-MVPs' : 'Champion’s MVP'),
                leaders.map((player, i) => h('div', { key: player.entryId || i },
                    h('div', null, h('strong', null, player.name), h('span', null, [player.position, year(player)].filter(Boolean).join(' · '))),
                    h('strong', null, formatPoints(player.points) + ' pts')))));
    }

    function rounds({ league, story, onInspectScore }) {
        const { champion, finalWeek, path } = story;
        const earlier = path.filter(game => game.week !== finalWeek);
        if (!earlier.length) return null;
        return h('div', { className: 'tl-ceremony-path' }, earlier.map(match => {
            const home = match.home === champion.teamId;
            const opponent = league.teams.find(team => team.teamId === (home ? match.away : match.home));
            const score = [home ? match.homePoints : match.awayPoints, home ? match.awayPoints : match.homePoints].map(formatPoints).join('–');
            const round = UI.playoffRound(league, match.week) || 'Week ' + match.week;
            const props = onInspectScore ? { type: 'button', onClick: () => onInspectScore(match.week, champion.teamId),
                'aria-label': [round, champion.name, 'vs', opponent?.name, score, 'box score'].join(' ') } : {};
            return h(onInspectScore ? 'button' : 'div', { ...props, key: match.week, 'data-week': match.week },
                h('span', null, h('small', null, round), 'vs ' + (opponent?.name || '—')), h('strong', null, score),
                onInspectScore && h('b', { 'aria-hidden': true }, '›'));
        }));
    }

    function medalValue({ id, value, description }) {
        switch (id) {
            case 'hot_streak': return value + ' straight wins';
            case 'ironclad': return formatPoints(value) + ' pts in a week';
            case 'blowout_artist': return formatPoints(value) + '-point win';
            case 'thousand_club': return formatPoints(value) + ' regular-season pts';
            case 'time_traveler': return value + ' decades';
            case 'dealmaker': return value + ' trades';
            case 'wire_wizard': return value + ' waiver claims';
            default: return description;
        }
    }

    function medals(league, viewer) {
        const achievements = window.App.TimeLeagueAchievements;
        if (!achievements || !viewer || league.seasonsRevealed === false) return null;
        const { earned } = achievements.evaluate(achievements.computeStats(league, viewer.teamId));
        const earnedHere = earned.filter(item => item.id !== 'champion' && item.id !== 'runner_up');
        if (!earnedHere.length) return null;
        return h('div', { className: 'tl-ceremony-medals' },
            h('h3', null, viewer.name + ' · Medals'),
            h('ul', null, earnedHere.map(item => h('li', { key: item.id },
                h('svg', { viewBox: '0 0 32 40', 'aria-hidden': true },
                    h('path', { d: 'M2 1h10l10 14H11zm18 0h10l-9 14H11z', fill: '#81f5cb' }),
                    h('circle', { cx: 16, cy: 25, r: 12, fill: '#705027', stroke: '#f6d38a', strokeWidth: 2 }),
                    h('path', { d: 'm16 17 2.4 5 5.6.8-4 4 1 5.3-5-2.5-5 2.5 1-5.3-4-4 5.6-.8z', fill: '#f6d38a' })),
                h('div', null, h('strong', null, item.label), h('span', null, medalValue(item)))))));
    }

    // This runs only on the acknowledged snapshot. Reuse public evidence to
    // distinguish a new reveal from an edition identified during the season.
    function seasonRows({ league, cards, logIndex, eraFactors, throughWeek }, team) {
        const beforeReveal = { ...league, yearsRevealed: false };
        const starts = league.finalizedWeeks.flatMap(week => week.results.find(row => row.teamId === team.teamId)?.starters || []);
        return (team.roster || []).map(entry => {
            const year = Number.isInteger(entry.drawnSeason) ? entry.drawnSeason : null;
            const identified = year != null && window.WrTimeLeagueIdentifiedYear?.(beforeReveal, entry, cards, logIndex, eraFactors, throughWeek) === year;
            // A trade carries the edition across rosters. Count only this team's starts.
            const games = starts.filter(row => entry.editionId && row.editionId ? row.editionId === entry.editionId
                : entry.entryId && row.entryId === entry.entryId);
            const total = games.length && games.every(game => Number.isFinite(game.points))
                ? games.reduce((sum, game) => sum + game.points, 0) : null;
            return { entry, year, identified, starts: games.length, total };
        }).sort((a, b) => Number(a.identified) - Number(b.identified) || b.starts - a.starts || b.total - a.total);
    }

    function RosterYears({ league, viewer, cards, logIndex, eraFactors, throughWeek, teamId, setTeamId }) {
        const team = league.teams.find(item => item.teamId === teamId) || viewer;
        const shift = delta => setTeamId(league.teams[(league.teams.indexOf(team) + delta + league.teams.length) % league.teams.length].teamId);
        const rows = React.useMemo(() => seasonRows({ league, cards, logIndex, eraFactors, throughWeek }, team),
            [league, team, cards, logIndex, eraFactors, throughWeek]);
        const firstKnown = rows.findIndex(row => row.identified);
        return h('div', { className: 'tl-ceremony-years' },
            h('div', { className: 'tl-ceremony-team' },
                button({ 'aria-label': 'Previous roster', onClick: () => shift(-1) }, '‹'),
                helmet(team, 38),
                h('select', { value: team.teamId, 'aria-label': 'Roster team', onChange: event => setTeamId(event.target.value) },
                    league.teams.map(option => h('option', { key: option.teamId, value: option.teamId },
                        option.name + (option === viewer ? ' (you)' : '')))),
                h('span', { className: 'tl-ceremony-announcement', role: 'status' }, team.name),
                button({ 'aria-label': 'Next roster', onClick: () => shift(1) }, '›')),
            h('table', { key: team.teamId, 'aria-label': 'Revealed years and lineup points for ' + team.name },
                h('thead', null, h('tr', null, ['Year', 'Player', 'Starts', 'Lineup pts'].map(label => h('th', { key: label, scope: 'col' }, label)))),
                h('tbody', null, rows.map(({ entry, year, starts, total }, index) => h(React.Fragment, { key: entry.entryId || index },
                    firstKnown > 0 && index === firstKnown && h('tr', null, h('th', { className: 'tl-ceremony-known', colSpan: 4 }, 'Already identified')),
                    h('tr', { 'data-entry-id': entry.entryId },
                        h('td', null, h('strong', null, year || '—')),
                        h('th', { scope: 'row' }, entry.name, h('span', null, entry.position)),
                        h('td', null, starts), h('td', null, formatPoints(total))))),
                !rows.length && h('tr', null, h('td', { colSpan: 4 }, 'No players on this roster')))));
    }

    function Ceremony(props) {
        const { league, story, viewer, revealed, onNavigate } = props;
        const [view, setView] = React.useState(revealed ? 'years' : 'title');
        const [teamId, setTeamId] = React.useState(viewer.teamId);
        const anchor = React.useRef(null);
        const previous = React.useRef(view);
        const compact = view === 'compact';
        const years = view === 'years';
        // A dock action can be made far below Home's first screen. Keep the
        // newly opened roster and keyboard focus together without smooth scroll.
        React.useEffect(() => {
            if (years || previous.current !== view) {
                anchor.current?.focus({ preventScroll: true });
                anchor.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
            }
            previous.current = view;
        }, [view, years]);
        return h('section', { className: 'tl-ceremony' + (compact ? ' is-dismissed' : '') + (years ? ' is-revealed' : ''),
            ref: anchor, tabIndex: -1, 'aria-label': 'Championship ceremony' },
            h('div', { className: 'tl-ceremony-heading' },
                years ? h('h2', null, 'Player years') : compact ? h('h2', null, trophy(), story.champion.name) :
                    h('div', { className: 'tl-ceremony-crown' }, trophy(), h('span', null, 'CROWNED VAULT CHAMPION')),
                years && button({ onClick: () => setView('title') }, 'View champion'),
                !years && revealed && button({ onClick: () => setView('years') }, 'Player years'),
                button({ 'aria-label': compact ? 'REPLAY CEREMONY' : 'MINIMIZE CEREMONY', 'aria-expanded': !compact,
                    onClick: () => setView(compact ? 'title' : 'compact') }, compact ? 'Replay ceremony' : h('span', { 'aria-hidden': true }, '−'))),
            !compact && (years ? h(RosterYears, { ...props, teamId, setTeamId }) : h('div', { className: 'tl-ceremony-show' },
                stage(props), h('div', { className: 'tl-ceremony-highlights' }, rounds(props), medals(league, viewer)))),
            !compact && onNavigate && h('div', { className: 'tl-ceremony-actions' },
                button({ 'aria-label': 'RELIVE THE GAMES →', onClick: () => onNavigate('gameday') }, 'Relive the games →'),
                button({ 'aria-label': 'TROPHY CASE', onClick: () => onNavigate('achievements') }, 'Trophy case')));
    }

    function WrTimeLeagueCeremony(props) {
        const { league, throughWeek, seatTeamId } = props;
        if (throughWeek !== undefined && (!Number.isInteger(throughWeek) || league.finalizedWeeks.some(week => week.week > throughWeek))) return null;
        const story = championshipStory(league);
        if (!story) return null;
        const viewer = league.teams.find(team => team.teamId === seatTeamId) || league.teams.find(team => team.manager === 'human') || story.champion;
        // Online opt-in belongs to the viewer, never the host or another seat.
        const revealed = league.settings.hiddenYears && league.seasonsRevealed === true && league.yearsRevealed === true;
        return h(Ceremony, { ...props, story, viewer, revealed, key: [league.leagueId, viewer.teamId, revealed].join(':') });
    }

    window.App.TimeLeagueChampionshipStory = championshipStory;
    window.WrTimeLeagueCeremony = WrTimeLeagueCeremony;
})();
