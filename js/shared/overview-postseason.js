// Presentation state for the league scorecard. The Wire owns the draw and
// advancement. LeagueLiveScores owns the score for each current-week pair.
(function (root) {
    'use strict';
    const app = root.App;
    const idOf = team => String(team.id);
    function eligible(league, skin, rosterId, week) {
        const settings = league?.settings;
        if (rosterId == null || !settings || league._portfolioStale || skin?.type === 'chopped' ||
            ['pre_draft', 'drafting'].includes(skin?.phase) || skin?.features?.showPlayoffOdds === false ||
            !Number.isInteger(settings.playoff_week_start) || ![2,4,5,6,7,8].includes(settings.playoff_teams)) return false;
        return root.WrWirePortfolio?.playoffPhase(league, week) === 'Postseason' &&
            ['in_season','post_season','complete'].includes(league.status) &&
            league.rosters?.some(row => String(row.roster_id) === String(rosterId));
    }

    function weeklyPair(game, round, board) {
        if (!round.weeks.includes(board?.week) ||
            !['ready', 'refreshing', 'stale'].includes(board?.status)) return null;
        const ids = game.teams.map(idOf);
        if (ids.length !== 2 || ids[0] === ids[1] || !game.teams.every(t => t.id)) return null;
        const group = board.groups?.find(g => Number.isInteger(Number(g.matchupId)) && Number(g.matchupId) > 0 && g.teams.length === 2 &&
            ids.every(id => g.teams.some(row => String(row.roster_id) === id)));
        if (!group) return null;
        return ids.map(id => app.LeagueLiveScores.rosterPoints(group.teams.find(row => String(row.roster_id) === id)));
    }

    function livePair(game, round, board) {
        if (game.winnerId || game.status !== 'scheduled') return null;
        const points = weeklyPair(game, round, board);
        if (!points) return null;
        return points.every(Number.isFinite) ? { points, stale: !!board.error || board.status === 'stale', week: board.week } : null;
    }

    function canReview(game, round, board) {
        // Game Day represents one week. A completed series or a disputed
        // total must stay in the round detail, not open a different score.
        if (game.status !== 'final' || round.weeks.length !== 1) return false;
        const points = weeklyPair(game, round, board);
        return !!points && game.teams.every((t, i) => Number.isFinite(t.points) && t.points === points[i]);
    }

    // Only draw connectors when every source game has an unambiguous
    // destination. Reseeding can otherwise change the next pair.
    function branches(round, next) {
        if (!next?.games.length) return {round, next};
        const width = round.games.length / next.games.length;
        if (width !== 1 && width !== 2) return {round, next};
        const groups = next.games.map(game => game.fromGames || []);
        if (groups.some(refs => refs.length !== width)) return {round, next};
        const games = groups.flat().map(ref => round.games.find(game => game.id === ref.id));
        if (games.includes(undefined) || new Set(games).size !== round.games.length) return {round, next};
        return { round: {...round, games}, next, flow: width === 2 ? 'paired' : 'direct' };
    }

    function select(league, draw, rosterId, week, ledger) {
        if (!draw) return null;
        const field = root.WrWirePlayoffs.openingField(league, draw);
        if (!field || !league.rosters.some(team => String(team.roster_id) === String(rosterId))) return null;
        const id = String(rosterId);
        const rounds = draw.rounds;
        const final = rounds.at(-1);
        if (final.games.length !== 1 || rounds.some(round => !round.games.length ||
            round.games.some(game => game.winnerId && (!game.teams.some(t => t.id === game.winnerId) ||
                !game.teams.every(t => field.has(t.id)))))) return null;
        const title = final.games[0];
        const champion = title.teams.find(team => team.id && team.id === title.winnerId);
        const opening = rounds[0];
        const bye = opening.weeks.includes(week) && opening.byes.some(team => team.id === id);
        const lost = rounds.some(round => round.games.some(game => game.winnerId && game.winnerId !== id &&
            game.teams.some(team => team.id === id)));
        // Qualification and byes must be official. A missing matchup, current
        // point deficit or forecast of 0% is never proof of elimination.
        if (!champion && !bye && field.has(id) && !lost) return null;
        if (!champion && (!opening.weeks.length || week < opening.weeks[0])) return null;
        const current = rounds.findIndex(r => r.weeks.includes(week));
        const index = champion ? rounds.length - 1 : current >= 0 ? current : rounds.findIndex(r => r.games.some(g => !g.winnerId));
        if (index < 0) return null;
        return {
            mode: champion ? 'complete' : bye ? 'bye' : 'eliminated',
            champion, ...branches(rounds[index], rounds[index + 1]),
            seeds: root.WrWirePlayoffs.seedMap(draw, ledger)
        };
    }

    function useOverview(league, skin, rosterId, week) {
        const enabled = !!eligible(league, skin, rosterId, week);
        const revision = app.PlayoffOdds.useRevision(league, enabled && league.status !== 'complete');
        const key = enabled ? app.LeagueLiveScores.scoreScope(league) + '|' + rosterId + '|' + week : null;
        const [saved, save] = root.React.useState(null);
        const [history, setHistory] = root.React.useState(null);
        const onLedger = root.React.useCallback(ledger => setHistory({key, ledger}), [key]);
        root.React.useEffect(() => {
            if (!key) return;
            const controller = new AbortController();
            const signal = controller.signal;
            root.WrWirePlayoffs.load({league, signal}).then(draw => {
                if (!signal.aborted) save({key, draw});
            }).catch(() => { if (!signal.aborted) save(null); });
            return () => controller.abort();
        }, [key, revision]);
        const draw = key && saved?.key === key ? saved.draw : null;
        const ledger = history?.key === key ? history?.ledger : null;
        const model = root.React.useMemo(() => select(league, draw, rosterId, week, ledger), [key, draw, ledger]);
        return [model, enabled ? onLedger : null];
    }
    app.OverviewPostseason = { eligible, livePair, canReview, select, useOverview };
})(window);
