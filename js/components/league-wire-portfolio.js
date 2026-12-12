function WrAllLeaguesWire({ leagues = [], accountId = '', initialTopic = 'all', onClose, onOpenLeague }) {
    const dialog = React.useRef(null);
    const opener = React.useRef(document.activeElement);
    const [entries, setEntries] = React.useState({});
    const [leagueFilter, setLeagueFilter] = React.useState('all');
    const [topic, setTopic] = React.useState(initialTopic);
    const [revision, setRevision] = React.useState(0);
    const [rulesRevision, setRulesRevision] = React.useState(0);
    const [limit, setLimit] = React.useState(18);
    const eligible = leagues.filter(l => window.App.LeagueLiveScores.supported(l));
    const [search, setSearch] = React.useState('');
    const reading = window.WrWireReading;
    const accountScope = (window.App?.AccountStorage?.owner?.() || '') + '|' + accountId;
    const scope = accountScope + '|' + eligible.map(l => (l.league_id || l.id) + ':' + l.season + ':' + (window.WrWireAnalyst?.sourceKey?.(l, window.S?.players || {}) || '')).sort().join(',');
    const previousScope = React.useRef(scope);
    const [loadedScope, setLoadedScope] = React.useState(scope);
    const [studio, setStudio] = React.useState(null);
    const activeEntries = loadedScope === scope ? entries : {};
    const ruleLeague = eligible.find(l => String(l.league_id || l.id) === leagueFilter);
    const ruleSources = window.useWrWireDocuments?.(ruleLeague, accountScope, topic === 'rules', revision);
    const loadPending = React.useRef(false);
    React.useEffect(() => { dialog.current?.showModal(); return () => { window.requestAnimationFrame(() => { const target = opener.current?.isConnected ? opener.current : document.querySelector('.wr-wire-brand, .wr-wire-mobile-launch, .wr-all-wire-launch'); target?.focus?.(); }); }; }, []);
    React.useEffect(() => {
        if (previousScope.current !== scope) { setEntries({}); setSearch(''); setStudio(null); setLimit(18); previousScope.current = scope; }
        setLoadedScope(scope); loadPending.current = true;
        const controller = new window.AbortController();
        const timeout = setTimeout(() => controller.abort(), 120000);
        let alive = true;
        window.WrWirePortfolio.load({ leagues: eligible, accountId: accountScope, signal: controller.signal, force: revision > 0,
            onUpdate: entry => { if (alive) setEntries(old => ({ ...old, [entry.league.league_id || entry.league.id]: reading.retain(old[entry.league.league_id || entry.league.id], entry) })); },
        }).catch(() => {}).finally(() => {
            clearTimeout(timeout);
            if (alive) loadPending.current = false;
            if (alive) setEntries(old => Object.fromEntries(eligible.map(l => { const id = l.league_id || l.id, entry = old[id]; return [id, reading.finish(entry, l)]; })));
        });
        return () => { alive = false; loadPending.current = false; controller.abort(); clearTimeout(timeout); };
    }, [scope, revision, rulesRevision]);
    React.useEffect(() => {
        const refresh = () => { if (!document.hidden && !loadPending.current) setRevision(n => n + 1); };
        const timer = setInterval(refresh, 60000);
        document.addEventListener('visibilitychange', refresh);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
    }, [scope]);
    React.useEffect(() => {
        const refresh = event => { if (!event.key || event.key.includes('wire_rivalries_v1:')) setRevision(n => n + 1); };
        const rulesChanged = event => {
            if (event.type !== 'storage' || !event.key || event.key.includes('wire_bylaws_revision:')) setRulesRevision(n => n + 1);
        };
        window.addEventListener('wr:wire-bylaws-changed', rulesChanged);
        window.addEventListener('storage', rulesChanged);
        window.addEventListener('wr:wire-rivalries-changed', refresh);
        window.addEventListener('storage', refresh);
        return () => { window.removeEventListener('wr:wire-bylaws-changed', rulesChanged); window.removeEventListener('storage', rulesChanged); window.removeEventListener('wr:wire-rivalries-changed', refresh); window.removeEventListener('storage', refresh); };
    }, []);
    React.useEffect(() => { if (leagueFilter !== 'all' && !eligible.some(l => String(l.league_id || l.id) === leagueFilter)) setLeagueFilter('all'); }, [scope, leagueFilter]);
    const current = eligible.map(l => activeEntries[l.league_id || l.id]).filter(Boolean);
    const stories = (['opinion', 'playoffs', 'rules'].includes(topic) ? [] : topic === 'life' ? current.filter(e => leagueFilter === 'all' || String(e.league.league_id || e.league.id) === leagueFilter).flatMap(e => (e.features || []).map(s => ({ ...s, league: e.league }))) : window.WrWirePortfolio.headlines(current, topic === 'all' && search.trim() ? 'stories' : topic, leagueFilter)).filter(s => reading.matches(s, search));
    const lookback = window.WrWirePortfolio.lookback(current, leagueFilter);
    const ready = current.filter(e => e.currentReady || e.resultsReady || e.scheduleReady).length;
    const scoped = current.filter(e => leagueFilter === 'all' || String(e.league.league_id || e.league.id) === leagueFilter);
    const lighter = scoped.filter(e => e.weeklyFeature);
    const featureEntry = lighter.length ? lighter[(Number(scoped[0]?.week) || 0) % lighter.length] : null;
    const opinionEntries = scoped.filter(e => e.analysis?.weeklyOpinion);
    const opinionEntry = opinionEntries.length ? opinionEntries[(Number(scoped[0]?.week) || 0) % opinionEntries.length] : null;
    const periods = [...new Set(scoped.map(reading.period))];
    const checkTimes = scoped.map(e => e.currentUpdatedAt).filter(Boolean);
    const loading = current.length < eligible.length || current.some(e => e.status === 'loading');
    const refreshingCurrent = current.length < eligible.length || current.some(e => e.refreshing || (!e.currentReady && e.status === 'loading'));
    const changeTopic = value => { setTopic(value); setLimit(18); dialog.current?.scrollTo?.({ top: 0 }); };
    const partial = current.filter(e => e.status === 'partial').length;
    const studioAvailable = league => typeof window.WrWireStudio === 'function' && !window.App?.Chopped?.isChopped?.(league) && league.type !== 'chopped' && league.leagueSkin?.type !== 'chopped';
    const openStudio = (league, story = null) => { const entry = activeEntries[league.league_id || league.id]; setStudio({ scope, league, story, race: entry?.race, seasons: entry?.rivalryHistory || [] }); };
    const races = eligible.map(league => {
        const id = String(league.league_id || league.id);
        const entry = activeEntries[id];
        return { league, id, entry, phase: window.WrWirePortfolio.playoffPhase?.(league, entry?.week) };
    }).filter(item => item.phase);
    const visibleRaces = races.filter(item => (leagueFilter === 'all' || item.id === leagueFilter)
        && (!search.trim() || [item.league.name, ...(item.entry?.race?.rows || []).map(team => team.name)]
            .some(name => name?.toLowerCase().includes(search.trim().toLowerCase()))));
    const selectedRace = topic === 'playoffs' && leagueFilter !== 'all' && visibleRaces[0];
    const playoffBoard = <section className="wr-portfolio-races" aria-label="Playoff coverage">
        <header><small>THE WIRE</small><h3>{topic === 'playoffs' ? 'Around your leagues' : 'The playoff race'}</h3></header>
        <div>{visibleRaces.map(({ league, id, entry, phase }) => {
            const race = entry?.race;
            const inside = race?.rows?.[race.slots - 1], outside = race?.rows?.[race.slots];
            return <button type="button" key={id} onClick={() => { setLeagueFilter(id); changeTopic('playoffs'); }}>
                <small>{phase}</small><strong>{league.name}</strong>
                <span>{phase === 'Postseason' ? 'Championship bracket and team paths' : entry?.seedReport ? entry.seedReport.text : race?.seedingRule ? race.seedingRule.text : inside && outside
                    ? inside.name + ' (' + inside.record + ') and ' + outside.name + ' (' + outside.record + ') at the cutoff'
                    : entry?.currentError || race?.reason || 'Gathering league standings…'}</span>
            </button>;
        })}</div>
        {topic === 'playoffs' && !visibleRaces.length && <p>No playoff races match this view.</p>}
        {selectedRace && <button type="button" onClick={() => setLeagueFilter('all')}>All playoff races</button>}
        {selectedRace && selectedRace.entry?.race?.rows?.length > selectedRace.entry?.race?.slots && window.WrWireHuntDesk
            && <window.WrWireHuntDesk key={selectedRace.id} league={selectedRace.league} race={selectedRace.entry.race}
                weeks={selectedRace.entry.draftContext?.weeks || []} seasons={selectedRace.entry.draftContext?.priorSeasons || []}
                refresh={revision} postseason={selectedRace.phase === 'Postseason'} openStudio={() => openStudio(selectedRace.league)} />}
        {selectedRace?.phase === 'Postseason' && !selectedRace.entry?.race?.rows?.length &&
            <button type="button" onClick={() => openStudio(selectedRace.league)}>Open championship bracket →</button>}
    </section>;
    const coverage = <details className="wr-all-wire-coverage"><summary>Leagues & coverage · {ready}/{eligible.length}{partial ? ` · ${partial} partial` : ''}</summary>
            <div className="wr-all-wire-controls"><label>League<select aria-label="Filter Wire by league" value={leagueFilter} onChange={e => { setLeagueFilter(e.target.value); setLimit(18); }}><option value="all">All my leagues</option>{eligible.map(l => <option key={l.id || l.league_id} value={l.id || l.league_id}>{l.name}</option>)}</select></label><button type="button" onClick={() => setRevision(n => n + 1)}>Refresh current news ↻</button></div>
            <div className="wr-all-wire-progress">{eligible.map(l => { const e = activeEntries[l.id || l.league_id]; return <details key={l.id || l.league_id}><summary>{l.name}<span>{!e ? 'Loading…' : e.currentError ? 'Current coverage needs a refresh' : e.currentReady ? e.archiveError ? 'News ready · history incomplete' : e.status === 'loading' ? 'News ready · adding history' : 'News ready' : 'Gathering current news…'}</span></summary>{e && <p>{reading.period(e)}{e.currentUpdatedAt ? ` · Checked ${reading.checked(e.currentUpdatedAt)}` : ''}</p>}<p>{e?.error || (e ? `${e.priorSeasons || 0} earlier seasons available${e.reusedSeasons ? ` · ${e.reusedSeasons} reused from cache` : ''}. Completed scores through Week ${e.completedThrough || 0}.` : 'Waiting for a newsroom slot…')}</p><button type="button" onClick={() => onOpenLeague(l)}>Open league →</button>{studioAvailable(l) && <button type="button" onClick={() => openStudio(l)}>Playoff picture →</button>}</details>; })}</div>
    </details>;
    const story = (s, i) => (<article key={`${s.league.id || s.league.league_id}:${s.id || s.text}`} className={'wr-all-wire-story' + (i === 0 ? ' is-lead' : '')}>
                {window.WrWireStoryMarks && <window.WrWireStoryMarks story={s} league={s.league} />}<div className="wr-journal-kicker"><span>{s.league.name} · {s.league.season}</span></div><p className="wr-all-wire-label">{s.label}</p><h3>{s.text}</h3>{window.WrWirePeople && <window.WrWirePeople participants={s.participants} />}{i === 0 ? <div className="wr-journal-body">{reading.paragraphs(s.body).map((paragraph, n) => <p key={n}>{paragraph}</p>)}</div> : <><p className="wr-story-dek">{reading.deck(s)}</p><details className="wr-journal-read"><summary>Read story <span aria-hidden="true">→</span></summary><div className="wr-journal-body">{reading.paragraphs(s.body).map((paragraph, n) => <p key={n}>{paragraph}</p>)}</div></details></>}
                {studioAvailable(s.league) && (s.broadcast || s.documentary && s.category === 'Championship history') && <button type="button" className="wr-wire-studio-link" onClick={() => openStudio(s.league, s)}>Open graphic breakdown →</button>}
                {(s.related?.length > 0 || s.sources?.length > 0) && <details className="wr-journal-context"><summary>Story context & sources</summary>{s.related?.map((r, n) => <div key={n}><strong>{r.label}</strong>{r.text.split(/\n\n+/).map((paragraph, i) => <p key={i}>{paragraph}</p>)}</div>)}{s.sources?.map((src, n) => <p key={n}>{src.workbook ? `${src.workbook} · ${src.sheet}!${src.range}` : <a href={src.url} target="_blank" rel="noreferrer">{src.label}</a>}</p>)}</details>}
                <button type="button" onClick={() => onOpenLeague(s.league)}>Open {s.league.name} →</button>
            </article>);
    return <dialog ref={dialog} className="wr-journal wr-wire-portfolio" aria-labelledby="wr-all-wire-title" onCancel={onClose} onClose={onClose}>
        <header className="wr-journal-bar"><h2 id="wr-all-wire-title">The Wire<span>.</span></h2><span>All your leagues. One edition.</span><button type="button" onClick={onClose} aria-label="Close all-league Wire">Close ×</button></header>
        <nav className="wr-journal-nav" aria-label="All-league Wire sections">{[['all', 'Front page'], ...(races.length || topic === 'playoffs' ? [['playoffs', 'Playoffs']] : []), ['stories', 'Stories'], ['rules', 'League rules'], ['matchups', 'This week'], ['recaps', 'Recaps'], ['records', 'Records'], ['rivalries', 'Rivalries'], ['life', 'League life'], ['opinion', 'Opinion'], ['history', 'History']].map(([value, text]) => <button key={value} type="button" aria-pressed={topic === value} onClick={() => changeTopic(value)}>{text}</button>)}</nav>
        <div className="wr-journal-paper">
            <header className="wr-journal-masthead"><div><span>ALL-LEAGUE EDITION</span><h3>{topic === 'playoffs' ? 'Playoff central' : topic === 'all' ? 'Across your leagues' : topic === 'matchups' ? 'This week' : topic === 'life' ? 'League life' : topic[0].toUpperCase() + topic.slice(1)}</h3></div><p role="status">{ready} of {eligible.length} leagues have current coverage</p></header>
            {(topic === 'playoffs' || topic === 'all' && visibleRaces.length > 0 && !search.trim()) && playoffBoard}
            {topic !== 'rules' && <><section className="wr-wire-briefing" aria-label="Edition briefing"><header><div><strong>{periods.length === 1 ? periods[0] : `${scoped.length} league editions`}</strong>{checkTimes.length > 0 && <small>{scoped.some(e => e.stale) ? 'Saved coverage · ' : ''}{checkTimes.length > 1 ? 'Earliest check ' : 'Checked '}{reading.checked(Math.min(...checkTimes))}</small>}</div><button type="button" onClick={() => setRevision(n => n + 1)} disabled={refreshingCurrent}>{refreshingCurrent ? 'Updating…' : 'Refresh news'}</button></header>{scoped.some(e => e.currentError) && <p className="wr-wire-briefing-warning">Some current coverage could not refresh. Available stories are kept below.</p>}</section>
            <div className="wr-wire-reader-tools"><div className="wr-wire-search"><label>Find a story<input type="search" aria-label="Search all-league Wire" placeholder="Search teams, players, or stories" value={search} onChange={e => { setSearch(e.target.value); setLimit(18); }} /></label>{search && <button type="button" onClick={() => setSearch('')}>Clear search</button>}</div>
            {coverage}</div></>}
            {!eligible.length && <p className="wr-journal-notice">Connect a Sleeper league to read its Wire coverage.</p>}
            {leagues.length > eligible.length && <p className="wr-journal-footnote">This edition covers connected Sleeper leagues. Other platforms are not included.</p>}
            {topic === 'rules' && <section className="wr-wire-league-rule-picker">
                <label>Rules for league<select value={leagueFilter} onChange={e => setLeagueFilter(e.target.value)}><option value="all">Choose a league</option>{eligible.map(l => <option key={l.league_id || l.id} value={l.league_id || l.id}>{l.name}</option>)}</select></label>
                {ruleLeague && window.WrWireBylawsEditor && <window.WrWireBylawsEditor key={accountScope + '|' + leagueFilter} league={ruleLeague} state={ruleSources} report={activeEntries[leagueFilter]?.seedReport} priorSeasons={activeEntries[leagueFilter]?.rivalryHistory} retry={() => setRevision(n => n + 1)} />}
            </section>}
            {topic === 'rivalries' && <section className="wr-all-wire-rivalries"><label>Set up rivalries for<select aria-label="Rivalry league" value={leagueFilter} onChange={e => setLeagueFilter(e.target.value)}><option value="all">Choose a league</option>{eligible.map(l => <option key={l.league_id || l.id} value={l.league_id || l.id}>{l.name}</option>)}</select></label>{eligible.filter(l => String(l.league_id || l.id) === leagueFilter).map(l => window.App?.Chopped?.isChopped?.(l) || l.type === 'chopped' || l.leagueSkin?.type === 'chopped' ? <p key={l.league_id || l.id}>Rivalry coverage is available for head-to-head leagues.</p> : <window.WrWireRivalryEditor key={l.league_id || l.id} league={l} priorSeasons={activeEntries[l.league_id || l.id]?.rivalryHistory || []} />)}{scoped.some(e => e.rivalryProfiles?.some(r => r.broadcast)) && <div className="wr-wire-rivalry-links"><h4>Rivalry breakdowns</h4><ul>{scoped.flatMap(e => (e.rivalryProfiles || []).filter(r => r.broadcast && studioAvailable(e.league)).map(r => <li key={`${e.league.league_id || e.league.id}:${r.rosterIds.join(':')}`}><span>{e.league.name}</span><button type="button" onClick={() => openStudio(e.league, { broadcast: r.broadcast, text: r.name || `${r.a} vs. ${r.b}`, category: 'Rivalry watch' })}>{r.name || `${r.a} vs. ${r.b}`} →</button></li>))}</ul></div>}</section>}
            {topic === 'opinion' && window.WrWireAnalystDesk && scoped.map(e => <section className="wr-wire-analyst-league" key={e.league.league_id || e.league.id}><h3>{e.league.name} · {e.league.season}</h3><window.WrWireAnalystDesk scope={scope + ':' + e.league.season + ':' + e.completedThrough} league={e.league} analysis={e.analysis || {}} search={search} draft={window.WrWireDraftReceipts ? <window.WrWireDraftReceipts opinionOnly accountScope={accountScope} league={e.league} {...(e.draftContext || {})} search={search} /> : null} /></section>)}
            {topic === 'records' && window.WrWireRecordBook && scoped.map(e => <window.WrWireRecordBook key={e.league.league_id || e.league.id} league={e.league} book={e.recordBook} search={search} />)}
            <main className="wr-all-wire-stories">{stories.slice(0, limit).map(story)}</main>
            {topic === 'all' && !search.trim() && opinionEntry && window.WrWireOpinionCard && <section className="wr-wire-opinion-feature" aria-label="This edition’s opinion"><window.WrWireOpinionCard story={opinionEntry.analysis.weeklyOpinion} league={opinionEntry.league} leagueName={opinionEntry.league.name} compact /><button type="button" onClick={() => changeTopic('opinion')}>Visit the Opinion desk →</button></section>}
            {topic === 'all' && !search.trim() && lookback && <section className="wr-wire-lookback" aria-label="This week’s lookback"><header><span>FROM THE ARCHIVE · {lookback.eventSeason}</span><h3>This week’s lookback</h3><p>One chapter from the past, separate from today’s headlines.</p></header>{story(lookback, 1)}</section>}
            {topic === 'all' && !search.trim() && featureEntry && <section className="wr-wire-lighter-side" aria-label="The lighter side"><header><span className="wr-wire-feature-kicker">THE LIGHTER SIDE</span><h3>A little league personality</h3></header>{story({ ...featureEntry.weeklyFeature, league: featureEntry.league }, 1)}<button type="button" onClick={() => changeTopic('life')}>More league life →</button></section>}
            {topic === 'life' && window.WrWireDraftReceipts && scoped.map(e => <section className="wr-wire-draft-league" key={e.league.league_id || e.league.id}><h3>{e.league.name}</h3><window.WrWireDraftReceipts accountScope={accountScope} league={e.league} {...(e.draftContext || {})} search={search} /></section>)}
            {!stories.length && !['records', 'life', 'opinion', 'playoffs', 'rules'].includes(topic) && <p className="wr-journal-notice">{search.trim() ? 'No matching stories in this section. Try another name, clear your search, or open Stories for full coverage.' : loading && !ready ? 'Gathering your headlines… Each league appears as its news arrives.' : scoped.some(e => e.currentError) ? 'Some current coverage could not load. Refresh news to try again.' : 'No stories in this section yet. Try the front page or another league.'}</p>}
            {stories.length > limit && <button className="wr-all-wire-more" type="button" onClick={() => setLimit(n => n + 18)}>More stories · {stories.length - limit} remaining</button>}
            <footer className="wr-journal-footer"><strong>FROM EVERY LEAGUE YOU CALL HOME.</strong><p>Scores and rivalries stay within their own league. Completed older seasons are saved on this device and reused across visits. Current news is a snapshot; refresh to update it. Use a league’s Sources & coverage → Recheck older seasons for historical corrections.</p></footer>
        </div>
        {studio?.scope === scope && loadedScope === scope && eligible.some(l => String(l.league_id || l.id) === String(studio.league.league_id || studio.league.id) && String(l.season) === String(studio.league.season)) && <window.WrWireStudio league={studio.league} story={studio.story} seasons={studio.seasons} race={studio.race} onClose={() => setStudio(null)} />}
    </dialog>;
}
window.WrAllLeaguesWire = WrAllLeaguesWire;
