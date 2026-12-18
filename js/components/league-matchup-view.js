// Read-only Game Day entry for a selected league game. This component never
// mounts the lineup planner or substitutes a different roster for myRoster.
function LeagueMatchupView({ matchupTarget, currentLeague, myRoster, playersData, statsData, stats2025Data, setActiveTab, onReturnToGames, getOwnerName, standardLeague = false }) {
    const App = window.App || {};
    const Live = App.LeagueLiveScores;
    const leagueId = String(currentLeague?.league_id || currentLeague?.id || '');
    const season = Number(currentLeague?.season);
    const liveSeason = Number(window.S?.nflState?.season) || new Date().getFullYear();
    const week = Number(matchupTarget?.week);
    const rosterIds = Array.isArray(matchupTarget?.rosterIds) ? matchupTarget.rosterIds.map(String) : [];
    const rosters = currentLeague?.rosters || [];
    const validTarget = !!Live && !!leagueId
        && String(matchupTarget?.leagueId || '') === leagueId
        && Number(matchupTarget?.season) === season && season === liveSeason
        && Number.isInteger(week) && week >= 1 && week <= 18 && week === Number(Live.currentWeek?.(currentLeague))
        && rosterIds.length === 2 && rosterIds[0] !== rosterIds[1]
        && rosterIds.every(id => rosters.some(roster => String(roster.roster_id) === id))
        && !App.Chopped?.isChopped?.(currentLeague);
    const targetKey = [leagueId, season, week, ...rosterIds].join('|');
    const board = Live?.useScores({ league: currentLeague, week: validTarget ? week : undefined, enabled: validTarget })
        || { rows: [], status: 'unavailable', supported: false };
    const [nfl, setNfl] = React.useState({ key: '', games: [] });
    const [contextRefresh, setContextRefresh] = React.useState(0);
    const [projectionRevision, setProjectionRevision] = React.useState(0);
    React.useEffect(() => { window.scrollTo?.({ top: 0, left: 0, behavior: 'instant' }); }, [targetKey]);

    React.useEffect(() => {
        if (!validTarget) return undefined;
        const context = App.NflContext;
        if (!context?.loadScores) return undefined;
        let active = true, fetching = false;
        const refresh = async () => {
            if (!active || fetching || document.hidden) return;
            fetching = true;
            try {
                const [games] = await Promise.all([
                    context.loadScores(week, season, 2),
                    typeof context.load === 'function' ? Promise.resolve(context.load([week], season)).catch(() => null) : null,
                ]);
                if (active) setNfl({ key: targetKey, games: Array.isArray(games) ? games : [] });
            } catch (_) {
                if (active) setNfl({ key: targetKey, games: [] });
            } finally { fetching = false; }
        };
        refresh();
        const timer = setInterval(refresh, 60000);
        document.addEventListener('visibilitychange', refresh);
        return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
    }, [validTarget, targetKey, contextRefresh]);

    React.useEffect(() => {
        if (!validTarget) return undefined;
        const refresh = event => {
            if (Number(event.detail?.week) === week && Number(event.detail?.season) === season) setProjectionRevision(value => value + 1);
        };
        window.addEventListener('wr:projections-loaded', refresh);
        App.WeeklyProj?.ensureWeekProjections?.(week);
        return () => window.removeEventListener('wr:projections-loaded', refresh);
    }, [validTarget, targetKey]);

    const rows = rosterIds.map(id => (board.rows || []).find(row => String(row.roster_id) === id));
    const [left, right] = rows;
    const pairReady = validTarget && !!left && !!right && Live.pairFor(board.rows, rosterIds[0])?.opponent === right;
    const games = validTarget && nfl.key === targetKey ? nfl.games : [];
    const projections = React.useMemo(() => {
        if (!pairReady || !games.length || !App.WeeklyProj?.projectRoster) return {};
        try {
            const ids = [...new Set(rows.flatMap(row => row.starters || []).filter(pid => pid && String(pid) !== '0'))];
            return App.WeeklyProj.projectRoster(ids, {
                playersData, statsData: statsData || {}, priorData: stats2025Data || {},
                scoring: currentLeague?.scoring_settings || {}, week,
            }) || {};
        } catch (_) { return {}; }
    }, [pairReady, targetKey, left, right, games, playersData, statsData, stats2025Data, currentLeague?.scoring_settings, projectionRevision]);

    const navigation = <nav className="gd-standard-views gd-league-matchup-nav" aria-label="Game Day views">
        <button type="button" aria-pressed={false} onClick={() => setActiveTab?.('lineup')}>My lineup</button>
        <button type="button" aria-pressed={true} className="is-on">Matchup</button>
        <button type="button" aria-pressed={false} onClick={onReturnToGames || (() => setActiveTab?.('dashboard'))}>All games</button>
    </nav>;
    if (!validTarget) return <div className="gd-league-matchup">{navigation}<p className="gd-muted" role="status">This game is no longer available in the current week. Choose a game from Overview.</p></div>;
    if (!pairReady) return <div className="gd-league-matchup">{navigation}<p className="gd-muted" role="status">{['idle', 'loading', 'refreshing'].includes(board.status) && !(board.rows || []).length ? 'Loading this matchup…' : board.error || board.supported === false ? 'Scores are unavailable for this matchup. Try refreshing or choose a game from Overview.' : 'This matchup is unavailable. Choose a game from Overview.'}</p><button type="button" className="gd-secondary" onClick={() => board.refresh?.()}>Refresh scores</button></div>;

    const fmt = App.SportsScore.points;
    const nameFor = row => {
        const roster = rosters.find(item => String(item.roster_id) === String(row.roster_id));
        const user = (currentLeague?.users || []).find(item => String(item.user_id) === String(roster?.owner_id));
        const teamName = standardLeague && (roster?.metadata?.team_name || user?.metadata?.team_name);
        return teamName || getOwnerName?.(row.roster_id) || user?.display_name || roster?.ownerName || user?.metadata?.team_name || roster?.metadata?.team_name || roster?.name || ('Team ' + row.roster_id);
    };
    const names = rows.map(nameFor);
    const interruption = Live.interruptionLabel(...rows);
    const projectedFinish = (row, scope = currentLeague) => Live.projectedFinish?.(row, playersData, games, scope, week, projections) ?? null;
    const gameFor = pid => Live.playerGame(games, playersData?.[pid]);
    const statusFor = pid => {
        const game = gameFor(pid), status = App.NflContext?.gameStatus?.(game) || 'unknown';
        if (status === 'final') return 'Final';
        if (status === 'live') return 'Live';
        const byeWeek = Number(App.NFLByes?.weekForPlayer?.(playersData?.[pid], season));
        if (!game && byeWeek === week) return 'Bye';
        const kickoff = Date.parse(game?.kickoff || '');
        return status === 'upcoming' && Number.isFinite(kickoff) ? new Date(kickoff).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'Status unavailable';
    };
    const playerFinish = (row, pid) => {
        const actual = Live.playerPoints(row, pid);
        if (App.NflContext?.gameStatus?.(gameFor(pid)) === 'final' && actual == null) return null;
        if (actual == null && App.NflContext?.gameStatus?.(gameFor(pid)) !== 'upcoming') return null;
        return projectedFinish({ starters: [pid], points: actual ?? 0, players_points: { [pid]: actual } }, { season });
    };
    const slots = Live.starterSlots(currentLeague);
    const count = Math.max(left.starters?.length || 0, right.starters?.length || 0);
    const slotLabel = slot => ({ REC_FLEX: 'FLEX', SUPER_FLEX: 'SFLEX', WRTQ: 'SFLEX', DEF: 'D/ST' })[slot] || String(slot || 'Slot').replace(/_/g, ' ');
    const missingSchedule = count > 0 && !games?.length;
    const playerRow = (row, side, index) => {
        const reported = Array.isArray(row.starters) && index < row.starters.length;
        const pid = row.starters?.[index], empty = !pid || String(pid) === '0';
        const player = playersData?.[pid];
        const status = !empty && reported ? statusFor(pid) : null;
        const finish = status && status !== 'Final' && Live.freshScores(board) && !interruption ? playerFinish(row, pid) : null;
        const name = !reported ? 'Not reported' : empty ? 'Empty slot' : player?.full_name || [player?.first_name, player?.last_name].filter(Boolean).join(' ') || ('Player ' + pid);
        const actual = empty ? null : Live.playerPoints(row, pid);
        const detail = empty ? '' : [player?.position, player?.team, missingSchedule && status === 'Status unavailable' ? null : status].filter(Boolean).join(' · ');
        return <div className={'gd-league-starter is-' + (side ? 'right' : 'left')} key={side} role="group" aria-label={names[side]} title={names[side]}>
            {App.SportsScore.mark(currentLeague, row.roster_id, names[side])}
            <div className="gd-league-starter-person"><strong>{name}</strong>{detail && <span>{detail}</span>}</div>
            {(actual != null || finish != null || (!empty && !missingSchedule)) && <div className="gd-league-starter-points">
                <strong aria-label={actual == null ? 'Actual points unavailable' : 'Actual points ' + fmt(actual)}>{fmt(actual)}</strong>
                {finish != null && <small>Actual</small>}
            </div>}
            {finish != null && <div className="gd-league-starter-points is-finish"><strong>{fmt(finish)}</strong><small>Finish</small></div>}
        </div>;
    };
    const loading = ['idle', 'loading', 'refreshing'].includes(board.status);
    const updated = board.updatedAt ? new Date(board.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
    return <div className="gd-league-matchup">
        <div className="gd-review-bar">{navigation}
            <div className="gd-league-game-heading"><span className="gd-matchup-eyebrow">Week {week} · {interruption || 'League matchup'}</span><button type="button" disabled={loading} onClick={() => { board.refresh?.(); setContextRefresh(value => value + 1); }}>{loading ? 'Updating…' : 'Refresh scores'}</button></div>
        </div>
        <section className="gd-matchup gd-league-game" aria-label={names[0] + ' versus ' + names[1] + ' matchup'}>
            <div className="gd-league-game-scores"><div className="gd-matchup-teams">
                {rows.map((row, side) => <div key={row.roster_id} className="gd-league-game-side">
                    {App.SportsScore.team({ league: currentLeague, rosterId: row.roster_id, name: names[side], nameAs: 'h2', actual: Live.rosterPoints(row),
                        metadata: interruption ? null : App.SportsScore.finishLine(Live.finishReading(row, playersData, games, currentLeague, week, projections, board)) })}
                </div>)}
            </div></div>
            <div className="gd-matchup-section-heading"><h3>Submitted starters</h3>
                <span className={'gd-league-game-update' + (board.error || board.status === 'stale' ? ' is-stale' : '')} role="status">{board.error || board.status === 'stale' ? 'Refresh failed · last successful update' : updated ? 'Updated ' + updated : null}</span>
            </div>
            {missingSchedule && <div className="gd-league-game-update" role="status">Game status unavailable</div>}
            <div className="gd-league-slots">{count ? Array.from({ length: count }, (_, index) => <div className="gd-league-slot" key={index}><strong className="gd-league-slot-label">{slotLabel(slots[index])}</strong><div>{playerRow(left, 0, index)}{playerRow(right, 1, index)}</div></div>) : <p className="gd-muted">Starter details have not been reported.</p>}</div>
        </section>
    </div>;
}
window.LeagueMatchupView = LeagueMatchupView;
