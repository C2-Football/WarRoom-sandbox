function WrWireTrendsPanel({ league, throughWeek, players, search = '', teamFilter = 'all', accountScope = '' }) {
    const membership = JSON.stringify((league.rosters || []).map(roster => [String(roster.roster_id), (roster.players || []).map(String).sort()]).sort((a, b) => a[0].localeCompare(b[0])));
    const scope = `${accountScope}|${league.league_id || league.id}|${league.season}|${throughWeek}|${JSON.stringify(league.scoring_settings || {})}|${membership}`;
    const [entry, setEntry] = React.useState({ scope: '', status: 'loading' });
    const [revision, setRevision] = React.useState(0);
    const current = entry.scope === scope ? entry : { status: 'loading' };
    React.useEffect(() => {
        let alive = true;
        const controller = new window.AbortController();
        setEntry({ scope, status: 'loading' });
        const timeout = setTimeout(() => { controller.abort(); if (alive) setEntry({ scope, status: 'error', message: 'Recent stats took too long to load.' }); }, 20000);
        Promise.resolve().then(() => window.WrWireTrends.load({ league, throughWeek, players, getWeekStats: window.App?.SOS?.getWeekStats, calculate: window.calcFantasyPts, signal: controller.signal }))
            .then(data => { if (alive && !controller.signal.aborted) setEntry({ scope, status: data.reason ? 'unavailable' : 'ready', data }); })
            .catch(error => { if (alive && !controller.signal.aborted) setEntry({ scope, status: 'error', message: error.message || 'Recent statistics could not load.' }); })
            .finally(() => clearTimeout(timeout));
        return () => { alive = false; controller.abort(); clearTimeout(timeout); };
    }, [scope, revision, players]);
    const data = current.data;
    const terms = search.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const rows = (data?.rows || []).filter(row => (teamFilter === 'all' || row.rosterIds.some(id => String(id) === String(teamFilter))) && terms.every(term => `${row.name} ${row.position} ${row.rosterIds.map(id => { const person = window.WrWireIdentity?.resolve(league, id); return `${person?.ownerName || ''} ${person?.teamName || ''}`; }).join(' ')}`.toLocaleLowerCase().includes(term)));
    const span = weeks => weeks?.length === 1 ? `Week ${weeks[0]}` : `Weeks ${weeks?.[0]}–${weeks?.at(-1)}`;
    const groups = [['Heating up', rows.filter(row => row.delta > 0)], ['Cooling off', rows.filter(row => row.delta < 0)]];
    return <section className="wr-wire-trends" aria-label="Recent player form"><header><h3>{current.status === 'ready' ? `${span(data.recentWeeks)} vs. ${span(data.priorWeeks)}` : 'Player trends'}</h3><button type="button" disabled={current.status === 'loading'} onClick={() => setRevision(value => value + 1)}>{current.status === 'error' || current.status === 'unavailable' ? 'Retry recent stats' : 'Refresh stats'}</button></header>
        {current.status === 'loading' && <p role="status">Loading recent stats…</p>}
        {(current.message || data?.reason) && <p role="status">{current.message || data.reason}</p>}
        {current.status === 'ready' && <>{data.recentWeeks.length === 1 && <p>Only one game per period.</p>}
            {!rows.length && <p>No qualifying changes of 2+ fantasy points per game.</p>}
            {groups.filter(([, list]) => list.length).map(([title, list]) => <section key={title}><h4>{title}</h4><div className="wr-wire-trend-grid">{list.slice(0, 6).map(row => <article key={row.pid}><span>{row.position}</span><h5>{row.name}</h5><strong>{row.delta > 0 ? '+' : ''}{row.delta.toFixed(2)} <small>fantasy PPG</small></strong><p>{row.recent.toFixed(2)} in {row.recentGames} {row.recentGames === 1 ? 'game' : 'games'} · previously {row.prior.toFixed(2)} in {row.priorGames}</p><details><summary>Weekly scores</summary><ul>{row.observations.map(item => <li key={item.week}>Week {item.week}: {item.points.toFixed(2)} points</li>)}</ul></details></article>)}</div>{list.length > 6 && <small>Top 6 of {list.length}</small>}</section>)}
            <details className="wr-journal-context"><summary>How form is measured</summary><p>{league.season} · Sleeper regular-season stats under league scoring before commissioner adjustments. Current rosters include bench players. Archived seasons use recorded starters. Missing games are excluded. Multiweek periods require two appearances each. Changes of at least two fantasy points per game use unrounded averages. These comparisons cannot establish injuries, role changes or future performance.</p></details>
        </>}
    </section>;
}
window.WrWireTrendsPanel = WrWireTrendsPanel;
