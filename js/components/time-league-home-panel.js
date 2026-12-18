// Weekly matchup, playoff field and score recap. The dock owns week advancement.
(function () {
    'use strict';
    const { useMemo } = React;
    const h = React.createElement;
    const Engine = window.App.TimeLeagueEngine;
    const { formatPoints, formatRecord: record, scoreMargin: margin, playoffRound: roundName, weekLeaders } = window.App.TimeLeagueUI;
    const includes = (match, id) => match.home === id || match.away === id;
    const arrow = () => h('b', { 'aria-hidden': true }, '›');
    const link = (title, onClick) => h('button', { type: 'button', className: 'tl-home-link', onClick }, title, arrow());
    const boxLink = onClick => h('button', { type: 'button', className: 'tl-home-link', onClick }, 'Scoring & box scores →');

    function wireStoriesFor(league, teamId, throughWeek) {
        const teams = new Map(league.teams.map(team => [team.teamId, team.name]));
        const name = id => teams.get(id) || 'League team';
        const actionWeek = Math.max(1, league.currentWeek - (league.weekStage === 'postgame' ? 1 : 0));
        const planningHorizon = Number.isInteger(throughWeek) ? Math.min(actionWeek, throughWeek + 1) : actionWeek;
        const latest = (league.finalizedWeeks || []).filter(week => !Number.isInteger(throughWeek) || week.week <= throughWeek).at(-1);
        const stories = [];
        if (latest) {
            const result = latest.results?.find(row => row.teamId === teamId);
            const match = latest.matchups?.find(row => includes(row, teamId)) || (!result && latest.matchups?.[0]);
            if (match) {
                const difference = margin(match);
                stories.push({ id: `final:${latest.week}`, week: latest.week, priority: 8, kicker: 'Final',
                    title: match.winner ? `${name(match.winner)} takes Week ${latest.week}` : `Week ${latest.week} ends level`,
                    detail: `${name(match.home)} ${formatPoints(match.homePoints)}–${formatPoints(match.awayPoints)} ${name(match.away)}${difference ? ` · ${formatPoints(difference)} points` : match.winner ? ' · Tiebreaker' : ''}`,
                    tab: 'gameday', scoreWeek: latest.week, teamId: includes(match, teamId) ? teamId : match.home });
            } else if (result) stories.push({ id: `final:${latest.week}`, week: latest.week, priority: 8, kicker: 'Bye',
                title: `${name(teamId)} adds ${formatPoints(result.total)} lineup points`, tab: 'gameday', scoreWeek: latest.week, teamId });
        }
        (league.trades || []).forEach((trade, index) => {
            const own = trade.fromTeamId === teamId || trade.toTeamId === teamId;
            const week = trade.respondedWeek || trade.week || 1;
            if (week > planningHorizon || (!own && trade.status !== 'accepted') || !['pending', 'accepted'].includes(trade.status)) return;
            const pending = trade.status === 'pending';
            const deferred = trade.deferredUntilWeek > planningHorizon;
            stories.push({ id: `trade:${trade.tradeId}`, week, priority: pending && trade.toTeamId === teamId && !deferred ? 10 : 6, index,
                kicker: deferred && pending ? `Deferred until Week ${trade.deferredUntilWeek}` : pending ? 'Trade offer' : 'Trade',
                title: pending ? trade.fromTeamId === teamId ? `${name(trade.toTeamId)} has your proposal` : `${name(trade.fromTeamId)} sent you an offer` : `${name(trade.fromTeamId)} and ${name(trade.toTeamId)} make a deal`,
                detail: trade.giveEntryIds?.length && trade.receiveEntryIds?.length ? `${trade.giveEntryIds.length}-for-${trade.receiveEntryIds.length} player exchange` : null,
                tradeId: own ? trade.tradeId : null, tab: 'trades' });
        });
        const seen = new Set();
        [...(league.waiverResults || [])].reverse().forEach((award, index) => {
            const key = `${award.week}:${award.identity}:${award.winnerTeamId}`;
            if (award.week > planningHorizon || seen.has(key)) return;
            seen.add(key);
            stories.push({ id: `waiver:${key}`, week: award.week, priority: award.winnerTeamId === teamId ? 7 : 4, index,
                kicker: 'Waivers', title: `${name(award.winnerTeamId)} adds ${award.name || 'a player'}`,
                detail: award.contenderTeamIds?.length > 1 ? `${award.contenderTeamIds.length} teams filed a claim` : null, tab: 'waivers' });
        });
        const picks = league.draftPicks || [];
        const pick = picks.at(-1);
        if (pick?.name) stories.push({ id: 'draft:last', week: 0, priority: 3, kicker: `Draft · Pick ${picks.length}`,
            title: `${name(pick.teamId)} selected ${pick.name}`, detail: pick.position || null, tab: 'draft' });
        if (league.phase === 'complete' && latest?.week === Engine.seasonEndWeek(league) && league.championTeamId) {
            stories.push({ id: 'champion', week: latest.week, priority: 11, kicker: 'Champion', title: name(league.championTeamId), tab: 'achievements' });
        }
        return stories.sort((a, b) => b.week - a.week || b.priority - a.priority || (b.index || 0) - (a.index || 0)).slice(0, 3);
    }

    function TeamLockup({ team, standing, side, score, seed }) {
        if (!team) return null;
        return h('div', { className: `tl-home-team ${side}` },
            h('span', { className: `tl-matchup-helmet${side === 'mine' ? ' is-left' : ''}`, 'aria-hidden': true },
                h(window.TimeLeagueHelmetIcon, { helmet: team.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team.name), size: 112 })),
            h('strong', null, team.name),
            standing && h('span', { className: 'tl-club-record', 'aria-label': `${seed ? `Seed ${seed}, ` : ''}Regular-season record ${record(standing)}, ${formatPoints(standing.pointsFor)} points for` },
                seed ? `#${seed} · ` : '', record(standing)),
            Number.isFinite(score) && h('strong', { className: 'tabular' }, formatPoints(score)));
    }

    // Use the same simulated sequence as Game Day. A swing is credited only
    // if the winning team actually took the lead on that play and held it.
    function decidingPlay(league, week, match) {
        const cast = window.App.TimeLeagueGamecast;
        if (!cast || !match?.winner || !margin(match)) return null;
        const results = week.results.filter(team => includes(match, team.teamId));
        if (results.length !== 2) return null;
        const timeline = cast.buildGamecast({ week: week.week, results, seed: league.seed || league.leagueId,
            scoring: league.settings.scoring, simulatedAvailability: league.settings.gameDeckVersion === 1 });
        let lead = 0, swing = null;
        for (const event of timeline.events) {
            const previous = lead;
            lead += Math.round(event.points * 100) * (event.teamId === match.winner ? 1 : -1);
            if (previous <= 0 && lead > 0) swing = event;
        }
        return lead === Math.round(margin(match) * 100) && swing?.teamId === match.winner && swing.stats && Object.keys(swing.stats).length
            ? { name: swing.playerName, clock: cast.clockLabel(swing.t), detail: cast.describeStats(swing.stats), points: swing.points } : null;
    }

    function SavedResultExplanation({ league, week, match, result, team, inspect, bye }) {
        const swing = useMemo(() => decidingPlay(league, week, match), [league, week, match]);
        if (!result) return null;
        const won = match?.winner === team.teamId;
        const top = [...(result.starters || [])].filter(entry => Number.isFinite(entry.points)).sort((a, b) => b.points - a.points)[0];
        const missing = result.starters?.filter(entry => entry.availability === 'no-record').length || 0;
        const outcome = !match ? null : !match.winner ? 'Tied game' : !margin(match) ? won ? 'Won on the tiebreaker' : 'Lost on the tiebreaker'
            : `${won ? 'Won' : 'Lost'} by ${formatPoints(margin(match))} points`;
        return h('section', { className: 'tl-home-result-explainer', 'aria-label': `Week ${week.week} highlights` },
            outcome && h('h2', { 'data-result': won ? 'won' : 'other' }, outcome),
            bye && h('p', null, 'Lineup points count toward points for and all-play. No win, loss or tie.'),
            match?.winner && !margin(match) && week.week > league.settings.regularSeasonWeeks && h('p', null, 'The higher seed wins the playoff tiebreaker.'),
            top && h('div', { className: 'tl-highlight-row' }, h('small', null, 'Your top starter'), h('strong', null, top.name),
                h('span', null, `${formatPoints(top.points)} points`)),
            swing && h('div', { className: 'tl-highlight-row' }, h('small', null, `Go-ahead play · Simulated ${swing.clock}`),
                h('strong', null, swing.name), h('span', null, `+${formatPoints(swing.points)}`), h('em', null, swing.detail)),
            missing > 0 && h('p', null, `${missing} starter${missing === 1 ? '' : 's'} with no recorded game · 0 points`),
            boxLink(() => inspect(week.week, team.teamId)));
    }

    function RoundGames({ games, teams, standings, week, inspect }) {
        const side = (id, points, winner) => {
            const team = teams.get(id);
            const seed = standings.findIndex(row => row.teamId === id) + 1;
            return team && h('div', { className: winner === id ? 'winner' : '' },
                h('small', null, `#${seed}`),
                h(window.TimeLeagueHelmetIcon, { helmet: team.helmet, letter: window.App.TimeLeagueHelmet.monogramFor(team.name), size: 44 }),
                h('strong', null, team.name), Number.isFinite(points) && h('span', null, formatPoints(points)));
        };
        return h('div', { className: 'tl-round-field' }, games.map(game =>
            h('button', { type: 'button', key: game.home, className: 'tl-round-game', onClick: () => inspect(week, game.home),
                'aria-label': Number.isFinite(game.homePoints)
                    ? `Box score · ${teams.get(game.home)?.name} ${formatPoints(game.homePoints)} vs. ${teams.get(game.away)?.name} ${formatPoints(game.awayPoints)}${game.winner ? ` · ${teams.get(game.winner)?.name} wins` : ''}`
                    : `Game Day · ${teams.get(game.home)?.name} vs. ${teams.get(game.away)?.name}` },
            side(game.home, game.homePoints, game.winner), side(game.away, game.awayPoints, game.winner),
            game.winner && !margin(game) && h('small', null, `${teams.get(game.winner)?.name} advances on seed`), arrow())));
    }

    function LeagueFinals({ league, week, name, inspect, omit, cards, logIndex, eraFactors, throughWeek }) {
        const { topTeam, top, closest } = weekLeaders(week);
        const matches = week.matchups.filter(match => match !== omit);
        const year = top && (league.settings.hiddenYears && !league.yearsRevealed
            ? window.WrTimeLeagueYearLabel?.(league, top.player, cards, logIndex, eraFactors, throughWeek) || window.App.TimeLeagueHiddenYears?.label(league, top.player)
            : top.player.drawnSeason);
        return h(React.Fragment, null,
            h('div', { className: 'tl-league-highs' },
                topTeam && h('div', null, h('small', null, 'High score'), h('strong', null, name(topTeam.teamId)), h('span', null, `${formatPoints(topTeam.total)} pts`)),
                top && h('div', null, h('small', null, 'Player of the week'), h('strong', null, top.player.name),
                    h('span', null, `${formatPoints(top.player.points)} pts`), h('em', null, [year, name(top.teamId)].filter(Boolean).join(' · '))),
                closest && matches.length > 0 && h('div', null, h('small', null, 'Closest game'),
                    h('strong', null, margin(closest) ? `${formatPoints(margin(closest))}-point margin` : closest.winner ? 'Tiebreaker' : 'Tie game'),
                    h('em', null, `${name(closest.home)} vs. ${name(closest.away)}`))),
            matches.length > 0 && h('div', { className: 'tl-update-results', 'aria-label': `Week ${week.week} results` },
                matches.map(match => h('button', { type: 'button', key: match.home, className: 'tl-update-match', onClick: () => inspect(week.week, match.home) },
                    [[match.home, match.homePoints], [match.away, match.awayPoints]].map(([id, points]) =>
                        h('div', { key: id, className: match.winner === id ? 'winner' : '' }, h('span', null, name(id)), h('strong', null, formatPoints(points)))),
                    match.winner && !margin(match) && h('small', null, `${name(match.winner)} wins on seed`)))));
    }

    function Planning({ league, team, opponent, offers, onOpenMail, onOpenTrade, onNavigate }) {
        const stage = league.weekStage || 'ready';
        const issues = Engine.lineupProblems(league, team.teamId);
        const recovery = Engine.planningRecovery(league);
        const unfillable = recovery.teams.some(row => row.teamId === team.teamId);
        const claims = stage === 'claims' && league.settings.waiversEnabled ? (league.pendingClaims || []).filter(claim => claim.teamId === team.teamId) : [];
        const reserved = claims.reduce((sum, claim) => sum + (claim.bidAmount || 0), 0);
        const offer = offers[0];
        const sender = offer && league.teams.find(row => row.teamId === offer.fromTeamId);
        const names = (club, ids) => (ids || []).map(id => club?.roster.find(player => player.entryId === id)?.name || 'Unavailable player').join(', ');
        const tell = opponent?.manager === 'ai' && window.App.TimeLeagueStrategy?.profileFor(opponent)?.tell;
        return h('div', { className: 'tl-home-decisions' },
            (stage === 'lineup' || stage === 'ready') && (unfillable || issues.length > 0) &&
                h('button', { type: 'button', className: 'tl-home-problem', onClick: () => onNavigate('roster') },
                    h('strong', null, unfillable ? 'Review roster needs' : `Fix lineup (${issues.length})`),
                    h('span', null, unfillable ? `This roster cannot fill every required slot.${recovery.available ? '' : ` ${recovery.reason}`}`
                        : stage === 'ready' ? 'The commissioner must reopen lineups to make changes.' : issues.join(' ')), arrow()),
            sender && h('div', { className: 'tl-home-offer' },
                h('button', { type: 'button', className: 'tl-home-wire-story', onClick: () => onOpenTrade ? onOpenTrade(offer.tradeId) : onNavigate('trades') },
                    h('small', null, 'Trade offer'), h('strong', null, sender.name),
                    offer.giveEntryIds?.length > 0 && h('span', null, `Get ${names(sender, offer.giveEntryIds)}`, h('br'), `Send ${names(team, offer.receiveEntryIds)}`),
                    arrow()),
                offers.length > 1 && link(`All ${offers.length} offers`, () => onNavigate('trades'))),
            claims.length > 0 && link(`${claims.length} pending claim${claims.length === 1 ? '' : 's'}${league.settings.waiverMode === 'faab' ? ` · $${reserved} reserved` : ''}`, () => onNavigate('waivers')),
            tell && onOpenMail && h('button', { type: 'button', className: 'tl-rival-read', onClick: () => onOpenMail(opponent.teamId),
                'aria-label': `Message ${opponent.name}. ${tell}` }, h('small', null, `${opponent.name} · Message`), h('strong', null, tell), arrow()));
    }

    function WrTimeLeagueHomePanel({ league, onlineMeta, onNavigate, onInspectScore, onOpenMail, onOpenTrade, seatTeamId, cards, logIndex, eraFactors, throughWeek }) {
        const viewport = window.WR?.useViewport?.();
        // Never derive a playoff pair, a record or a recap from the week the
        // player is still watching, even when the save has already advanced.
        const visible = useMemo(() => {
            const cutoff = throughWeek === undefined ? Infinity : Number.isInteger(throughWeek) ? throughWeek : 0;
            const weeks = league.finalizedWeeks.filter(row => row.week <= cutoff);
            if (weeks.length === league.finalizedWeeks.length) return league;
            return { ...league, currentWeek: Math.min(league.currentWeek, cutoff + 1), phase: 'season', weekStage: 'ready',
                finalizedWeeks: weeks, championTeamId: null, yearsRevealed: false };
        }, [league, throughWeek]);
        const standings = useMemo(() => Engine.computeStandings(visible), [visible]);
        const teams = new Map(visible.teams.map(team => [team.teamId, team]));
        const myTeam = teams.get(seatTeamId) || visible.teams.find(team => team.manager === 'human') || visible.teams[0];
        const id = myTeam.teamId;
        const name = teamId => teams.get(teamId)?.name || 'League team';
        const inspect = (week, teamId) => onInspectScore ? onInspectScore(week, teamId) : onNavigate('gameday');
        const latest = visible.finalizedWeeks.at(-1);
        const complete = visible.phase === 'complete';
        const final = latest && (complete || visible.weekStage === 'postgame') ? latest : null;
        const week = final?.week ?? visible.currentWeek;
        const participation = Engine.weekParticipation(visible, id, week);
        const observer = participation.kind === 'observer';
        const bye = participation.kind === 'bye';
        const match = final?.matchups.find(row => includes(row, id));
        const result = final?.results.find(row => row.teamId === id);
        const opponent = teams.get(participation.pair?.find(teamId => teamId !== id));
        const round = roundName(visible, week);
        const games = observer ? final?.matchups || Engine.playoffPairs(visible, week).map(([home, away]) => ({ home, away })) : [];
        const standing = teamId => standings.find(row => row.teamId === teamId);
        const seed = teamId => round ? standings.findIndex(row => row.teamId === teamId) + 1 : null;
        const score = teamId => match ? (match.home === teamId ? match.homePoints : match.awayPoints) : result?.total;
        const offers = !final && !observer && visible.settings.tradesEnabled && ['claims', 'lineup'].includes(visible.weekStage)
            ? visible.trades.filter(item => item.status === 'pending' && item.toTeamId === id && !(item.week > week) && !(item.deferredUntilWeek > week)) : [];
        const stories = wireStoriesFor(visible, id, throughWeek)
            .filter(story => !offers.some(offer => story.id === `trade:${offer.tradeId}`) && story.id !== 'champion' && (!final || !story.scoreWeek));
        const next = final && !complete && Engine.weekParticipation(visible, id, visible.currentWeek);
        const nextOpponent = next && teams.get(next.pair?.find(teamId => teamId !== id));
        const nextRound = next && roundName(visible, visible.currentWeek);
        const desk = useMemo(() => window.App.TimeLeaguePostseasonDesk?.buildDesk(visible, id, throughWeek), [visible, id, throughWeek]);
        const showTable = viewport?.isDesktop && !final && !observer;
        const table = h(window.WrTimeLeagueStandingsPanel, { league: visible, onInspectScore, embedded: true, showHeading: showTable });
        const hasCeremony = complete && teams.has(visible.championTeamId) && window.WrTimeLeagueCeremony;
        const titleGame = hasCeremony && week > visible.settings.regularSeasonWeeks && final?.matchups.length === 1
            && final.matchups[0].winner === visible.championTeamId && (!Engine.playoffCount(visible) || week === Engine.seasonEndWeek(visible));
        const leagueFinals = latest && h(LeagueFinals, { league: visible, week: latest, name, inspect, omit: match, cards, logIndex, eraFactors, throughWeek });
        const context = observer ? round || 'Playoffs' : bye ? 'Regular-season bye' : round;
        const title = final ? `Week ${week} recap` : `Week ${week} matchup`;

        return h('section', { className: `tl-home tl-home-show${final ? ' tl-week-recap' : ''}`, 'aria-label': title },
            hasCeremony && h(window.WrTimeLeagueCeremony, { key: visible.leagueId || visible.id || visible.name, league: visible, seatTeamId: id, onInspectScore: inspect, onNavigate, cards, logIndex, eraFactors, throughWeek }),
            h('div', { className: 'tl-home-feature' },
                !titleGame && h('section', { className: 'tl-turf', 'aria-label': final ? `${context || title} · Final` : context || title },
                    context && h('header', null, h('h2', null, context)),
                    observer && games.length > 0 ? h(RoundGames, { games, teams, standings, week, inspect })
                        : observer ? link('Playoff field', () => onNavigate('desk'))
                            : h('div', { className: `tl-home-matchup${opponent ? '' : ' tl-unpaired'}` },
                                h(TeamLockup, { team: myTeam, standing: standing(id), side: 'mine', score: score(id), seed: seed(id) }),
                                opponent && h('div', { className: 'tl-versus', 'aria-hidden': true }, final ? '' : 'VS'),
                                opponent && h(TeamLockup, { team: opponent, standing: standing(opponent.teamId), side: 'opponent', score: score(opponent.teamId), seed: seed(opponent.teamId) })),
                    !final && bye && h('p', null, 'Set a full lineup for points for and all-play. No win, loss or tie.'),
                    !final && !observer && !bye && opponent && link('Starting lineups', () => inspect(week, id)),
                    !final && !observer && !bye && !opponent && h('p', null, 'Matchup unavailable.')),
                complete && !hasCeremony && visible.championTeamId && h('h2', null, `${name(visible.championTeamId)} wins the title`),
                !final && !observer && h(Planning, { league: visible, team: myTeam, opponent, offers, onOpenMail, onOpenTrade, onNavigate }),
                !onlineMeta && final && window.WrTimeLeagueDuelFinal && h(window.WrTimeLeagueDuelFinal, { league: visible, week: final, teamId: id }),
                final && result && !titleGame && h(SavedResultExplanation, { league: visible, week: final, result, match, team: myTeam, inspect, bye }),
                next && (nextOpponent || nextRound || next.kind === 'bye') && h('div', { className: 'tl-home-next' },
                    h('small', null, `Up next · Week ${visible.currentWeek}`),
                    h('strong', null, nextOpponent ? `${nextRound ? `${nextRound} · ` : ''}${nextOpponent.name}` : nextRound || 'Regular-season bye')),
                complete && h('section', { className: 'tl-home-season', 'aria-label': 'Your completed season' },
                    h('small', null, `${myTeam.name} · Regular season`), h('strong', null, `${record(standing(id))} · ${formatPoints(standing(id).pointsFor)} PF`),
                    h('div', null, link('My career', () => onNavigate('career')), link('Review my team', () => onNavigate('roster'))))),
            h('div', { className: 'tl-home-league' },
                h('section', { className: 'tl-league-update' },
                    final && !observer && !titleGame && leagueFinals && h(React.Fragment, null, h('h2', null, 'Around the league'), leagueFinals),
                    stories.length > 0 && h(React.Fragment, null, h('h2', null, 'The Vault Wire'),
                        h('ol', { className: 'tl-home-wire', 'aria-label': 'Vault league stories' }, stories.map((story, index) =>
                            h('li', { key: story.id }, h('button', { type: 'button', className: 'tl-home-wire-story', onClick: () => story.scoreWeek
                                ? inspect(story.scoreWeek, story.teamId) : story.tradeId && onOpenTrade ? onOpenTrade(story.tradeId) : onNavigate(story.tab) },
                            h('small', null, story.kicker, story.week && !story.scoreWeek ? ` · Week ${story.week}` : ''), h('strong', null, story.title),
                            !offers.length && index === 0 && story.detail ? h('span', null, story.detail) : null, arrow()))))),
                    latest && !titleGame && (!final || observer) && h('details', { className: 'tl-home-disclosure' },
                        h('summary', null, `Week ${latest.week} finals & leaders`), leagueFinals),
                    h('footer', null,
                        !hasCeremony && (latest ? link('Replays & box scores', () => onNavigate('gameday')) : link('Review draft', () => onNavigate('draft'))),
                        link('All activity', () => onNavigate('activity')), !hasCeremony && link('Trophy case', () => onNavigate('achievements')))),
                desk && link(desk.remaining ? 'Playoff Hunt' : 'Playoff bracket', () => onNavigate('desk')),
                showTable ? table : h('details', { className: 'tl-home-disclosure' }, h('summary', null, 'Standings & team profiles'), table)));
    }

    window.WrTimeLeagueHomePanel = WrTimeLeagueHomePanel;
    window.App.TimeLeagueHomeWire = { storiesFor: wireStoriesFor };
})();
