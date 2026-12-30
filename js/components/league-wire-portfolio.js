function WrAllLeaguesWire({ leagues = [], accountId = '', initialTopic = 'all', onClose, onOpenLeague }) {
    const dialog = React.useRef(null);
    const journey = window.WR?.Journey;
    const opener = React.useRef(journey?.opener() || document.activeElement);
    const wireKey = JSON.stringify([window.App?.AccountStorage?.owner?.(), accountId]);
    const previousAccount = React.useRef(wireKey);
    const saved = journey?.read('portfolio', wireKey);
    const [entries, setEntries] = React.useState({});
    const [leagueFilter, setLeagueFilter] = React.useState(saved?.leagueFilter ?? 'all');
    const [topic, setTopic] = React.useState(saved?.topic ?? initialTopic);
    const [revision, setRevision] = React.useState(0);
    const [rulesRevision, setRulesRevision] = React.useState(0);
    const [limit, setLimit] = React.useState(saved?.limit ?? 18);
    const eligible = leagues.filter(l => window.App.LeagueLiveScores.supported(l));
    const [search, setSearch] = React.useState(saved?.search ?? '');
    React.useEffect(() => {
        if (previousAccount.current !== wireKey) {
            previousAccount.current = wireKey;
            setTopic(initialTopic);
            return;
        }
        if (journey?.current().allWire || window.location?.hash?.startsWith('#wire=all')) {
            journey?.save('portfolio', wireKey, { leagueFilter, topic, search, limit });
        }
    }, [wireKey, leagueFilter, topic, search, limit]);
    const reading = window.WrWireReading;
    const accountScope = (window.App?.AccountStorage?.owner?.() || '') + '|' + accountId;
    const scope = accountScope + '|' + eligible.map(l => window.WrWirePortfolio.sourceKey?.(l) || (l.league_id || l.id) + ':' + l.season).sort().join(',');
    const previousScope = React.useRef(scope);
    const [loadedScope, setLoadedScope] = React.useState(scope);
    const [studio, setStudio] = journey ? journey.useStudio(scope, true) : React.useState(null);
    const request = revision + '|' + rulesRevision;
    const activeEntries = loadedScope === scope ? Object.fromEntries(Object.entries(entries).map(([id, entry]) =>
        [id, window.WrWirePortfolio.retained?.(entry, entry.request !== request) || entry])) : {};
    const ruleLeague = eligible.find(l => String(l.league_id || l.id) === leagueFilter);
    const ruleSources = window.useWrWireDocuments?.(ruleLeague, accountScope, topic === 'rules', revision);
    // A direct launch from the hub has no League Detail player database.
    // Keep the reader's filters and Studio open when the shared catalog arrives.
    const [catalog, setCatalog] = React.useState(null);
    const players = catalog?.owner === accountScope ? catalog.players : window.S?.players;
    React.useEffect(() => {
        if (!eligible.length || !window.App.fetchAllPlayers) return;
        let active = true;
        window.App.fetchAllPlayers().then(data => {
            if (active && data && Object.keys(data).length) setCatalog({ owner: accountScope, players: data });
        }).catch(() => { /* Scores and fixtures remain available without player reports. */ });
        return () => { active = false; };
    }, [accountScope, eligible.length, revision]);
    const loadPending = React.useRef(false);
    React.useEffect(() => { dialog.current?.showModal(); return () => { window.requestAnimationFrame(() => { const target = opener.current?.isConnected ? opener.current : document.querySelector('.wr-wire-brand, .wr-wire-mobile-launch, .wr-all-wire-launch'); target?.focus?.(); }); }; }, []);
    React.useEffect(() => {
        if (previousScope.current !== scope) { setEntries({}); setSearch(''); setLeagueFilter('all'); setStudio(null); setLimit(18); previousScope.current = scope; }
        setLoadedScope(scope); loadPending.current = true;
        const controller = new window.AbortController();
        const timeout = setTimeout(() => controller.abort(), 120000);
        let alive = true;
        window.WrWirePortfolio.load({ leagues: eligible, players, accountId: accountScope, signal: controller.signal, force: revision > 0,
            onUpdate: entry => { if (alive) setEntries(old => {
                const id = entry.league.league_id || entry.league.id;
                return { ...old, [id]: { ...reading.retain(old[id], entry), request } };
            }); },
        }).catch(() => {}).finally(() => {
            clearTimeout(timeout);
            if (alive) loadPending.current = false;
            if (alive) setEntries(old => Object.fromEntries(eligible.map(l => { const id = l.league_id || l.id, entry = old[id]; return [id, reading.finish(entry, l)]; })));
        });
        return () => { alive = false; loadPending.current = false; controller.abort(); clearTimeout(timeout); };
    }, [scope, revision, rulesRevision, players]);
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
    const readyEntries = eligible.map(l => activeEntries[l.league_id || l.id]).filter(Boolean);
    const additions = window.WrWireUpdates?.useUpdates(readyEntries.filter(e=>e.live && e.currentReady &&
        !e.stale && !e.refreshing && e.request===request && e.completedThrough===e.draftContext?.throughWeek)
        .map(e=>({league:e.league,weeks:e.draftContext.weeks,throughWeek:e.completedThrough,live:e.live})),
        accountScope,players,revision);
    const current = readyEntries.map(e=> {
        const items=additions?.[e.league.league_id || e.league.id];
        return items ? {...e,stories:window.WrWireUpdates.attach(e.stories,items)} : e;
    });
    const matching = (['opinion', 'playoffs', 'rules'].includes(topic) ? [] : topic === 'life' ? current.filter(e => leagueFilter === 'all' || String(e.league.league_id || e.league.id) === leagueFilter).flatMap(e => (e.features || []).map(s => ({ ...s, league: e.league }))) : window.WrWirePortfolio.headlines(current, topic === 'all' && search.trim() ? 'stories' : topic, leagueFilter, search)).filter(s => reading.matches(s, search));
    const seasonFeatures = topic === 'life' && !search.trim() ? matching.filter(s=>s.seasonal) : [];
    const stories = seasonFeatures.length ? matching.filter(s=>!s.seasonal) : matching;
    const ready = current.filter(e => e.currentReady || e.resultsReady || e.scheduleReady).length;
    const scoped = current.filter(e => leagueFilter === 'all' || String(e.league.league_id || e.league.id) === leagueFilter);
    const periods = [...new Set(scoped.map(reading.period))];
    const checkTimes = scoped.map(e => e.currentUpdatedAt).filter(Boolean);
    const loading = current.length < eligible.length || current.some(e => e.status === 'loading');
    const refreshingCurrent = current.length < eligible.length || current.some(e => e.refreshing || (!e.currentReady && e.status === 'loading'));
    const changeTopic = value => { setTopic(value); setLimit(18); dialog.current?.scrollTo?.({ top: 0 }); };
    const partial = current.filter(e => e.status === 'partial').length;
    const studioAvailable = league => typeof window.WrWireStudio === 'function' && !window.App?.Chopped?.isChopped?.(league) && league.type !== 'chopped' && league.leagueSkin?.type !== 'chopped';
    const openStudio = (event, league, story = null) => {
        event?.currentTarget?.focus?.({preventScroll:true});
        setStudio({ scope, league, story, opener:event?.currentTarget });
    };
    const studioEntry = studio && activeEntries[studio.league.league_id || studio.league.id];
    const races = eligible.map(league => {
        const id = String(league.league_id || league.id);
        const entry = activeEntries[id];
        return { league, id, entry, phase: window.WrWirePortfolio.playoffPhase?.(league, entry?.week) };
    }).filter(item => item.phase);
    const visibleRaces = races.filter(item => (leagueFilter === 'all' || item.id === leagueFilter)
        && (!search.trim() || [item.league.name, ...(item.entry?.race?.rows || []).map(team => team.name)]
            .some(name => name?.toLowerCase().includes(search.trim().toLowerCase()))));
    const selectedRace = topic === 'playoffs' && leagueFilter !== 'all' && visibleRaces[0];
    const playoffWeeks = topic === 'matchups' && window.WrWireHuntDesk ? visibleRaces.filter(({entry, phase}) =>
        phase === 'Postseason' && entry?.week && !entry.historical && entry.race?.remainingWeeks === 0 &&
        entry.race.rows?.length > entry.race.slots && entry.week > entry.race.throughWeek) : [];
    const allPostseason = visibleRaces.length > 0 && visibleRaces.every(item => item.phase === 'Postseason');
    const playoffBoard = <section className="wr-portfolio-races" aria-label="Playoff coverage">
        <header><h3>{selectedRace ? selectedRace.league.name : allPostseason ? 'Championship brackets' : 'Playoff race'}</h3>
            {selectedRace && <button type="button" onClick={() => setLeagueFilter('all')}>All leagues</button>}
        </header>
        {!selectedRace && <div>{visibleRaces.map(({ league, id, entry, phase }) => {
            const race = entry?.race;
            const cutoff = race?.rows?.slice(race.slots-1,race.slots+1);
            const weeks = phase === 'Postseason' && window.App.PlayoffSeeding?.roundWeeks?.(league.settings)?.flat();
            return <button type="button" key={id} onClick={() => { setLeagueFilter(id); changeTopic('playoffs'); }}>
                <small>{league.season} · {phase}</small><strong>{league.name}</strong>
                {phase === 'Postseason' ? <>
                    <span>{league.settings.playoff_teams} playoff spots{weeks?.length > 0 && ' · '+(weeks.length === 1 ? 'Week '+weeks[0] : 'Weeks '+weeks[0]+'–'+weeks.at(-1))}</span>
                    <span className="wr-portfolio-open">View bracket <b aria-hidden="true">→</b></span>
                </> : race?.supported && !race.seedingRule && cutoff?.length === 2 ?
                    cutoff.map((team,i) => <span key={team.id || i}><em>#{race.slots+i}</em>{team.name}<b>{team.record}</b></span>)
                    : <span>{entry?.currentError || (race?.rows?.length ? '→' : race?.reason || 'Loading standings…')}</span>}
            </button>;
        })}</div>}
        {topic === 'playoffs' && !visibleRaces.length && <p>No playoff races match this view.</p>}
        {selectedRace && !(selectedRace.entry?.race?.rows?.length > selectedRace.entry?.race?.slots) && selectedRace.phase !== 'Postseason' &&
            <p>{selectedRace.entry?.currentError || selectedRace.entry?.race?.reason || 'Loading standings…'}</p>}
        {selectedRace && selectedRace.entry?.race?.rows?.length > selectedRace.entry?.race?.slots && window.WrWireHuntDesk
            && <window.WrWireHuntDesk key={selectedRace.id} league={selectedRace.league} race={selectedRace.entry.race}
                weeks={selectedRace.entry.draftContext?.weeks || []} seasons={selectedRace.entry.draftContext?.priorSeasons || []}
                refresh={revision} postseason={selectedRace.phase === 'Postseason'} openStudio={event => openStudio(event, selectedRace.league)} />}
        {selectedRace?.phase === 'Postseason' && !(selectedRace.entry?.race?.rows?.length > selectedRace.entry?.race?.slots) &&
            <button type="button" onClick={event => openStudio(event, selectedRace.league)}>Open championship bracket →</button>}
    </section>;
    const coverage = <details className="wr-all-wire-coverage"><summary>Leagues · {ready}/{eligible.length}{partial ? ` · ${partial} partial` : ''}</summary>
            <div className="wr-all-wire-controls"><label>League<select aria-label="Filter Wire by league" value={leagueFilter} onChange={e => { setLeagueFilter(e.target.value); setLimit(18); }}><option value="all">All my leagues</option>{eligible.map(l => <option key={l.id || l.league_id} value={l.id || l.league_id}>{l.name}</option>)}</select></label></div>
            <div className="wr-all-wire-progress">{eligible.map(l => { const e = activeEntries[l.id || l.league_id]; return <details key={l.id || l.league_id}><summary>{l.name}<span>{!e ? 'Loading…' : e.currentError ? 'Refresh failed' : e.currentReady ? e.archiveError ? 'History incomplete' : e.status === 'loading' ? 'Loading history…' : 'Ready' : 'Loading…'}</span></summary>{e && <p>{reading.period(e)}{e.currentUpdatedAt ? ` · Checked ${reading.checked(e.currentUpdatedAt)}` : ''}</p>}<p>{e?.error || (e ? `${e.priorSeasons || 0} earlier seasons available${e.reusedSeasons ? ` · ${e.reusedSeasons} reused from cache` : ''}.` : 'Loading…')}</p><button type="button" onClick={() => onOpenLeague(l)}>Open league →</button>{studioAvailable(l) && <button type="button" onClick={event => openStudio(event, l)}>Playoff picture →</button>}</details>; })}</div>
    </details>;
    const story = (s, i) => (<article data-event={s.eventId} data-stage={s.stage} key={`${s.league.league_id || s.league.id}:${s.id || s.text}`} className={'wr-all-wire-story' + (i === 0 ? ' is-lead' : '')}>
                <div className="wr-journal-kicker"><span>{s.league.name}{!s.documentary && ' · ' + s.league.season}</span></div><p className="wr-all-wire-label">{reading.label(s)}</p><h3>{reading.prose ? reading.prose(s.text) : s.text}</h3>{s.documentary && window.WrWirePeople && <window.WrWirePeople participants={s.participants} headline={s.text} />}{!s.body ? null : i === 0 ? <div className="wr-journal-body">{reading.paragraphs(s.body).map((paragraph, n) => <p key={n}>{reading.prose ? reading.prose(paragraph) : paragraph}</p>)}</div> : <><details className="wr-journal-read"><summary>Read story <span aria-hidden="true">→</span></summary><div className="wr-journal-body">{reading.paragraphs(s.body).map((paragraph, n) => <p key={n}>{reading.prose ? reading.prose(paragraph) : paragraph}</p>)}</div></details></>}
                {s.stakes?.kind==='race' && window.WrWireEvidence && <window.WrWireEvidence story={s} league={s.league}
                    weeks={activeEntries[s.league.league_id || s.league.id]?.draftContext?.weeks || []}
                    openForecast={()=>{setSearch('');setLeagueFilter(String(s.league.league_id || s.league.id));changeTopic('playoffs');}}/>}
                {studioAvailable(s.league) && (s.broadcast || s.documentary && s.category === 'Championship history') && <button type="button" className="wr-wire-studio-link" aria-label={'Game detail · '+s.text} onClick={event => openStudio(event, s.league, s)}>Game detail →</button>}
                {(reading.context(s).length > 0 || s.sources?.length > 0) && <details className="wr-journal-context"><summary>Story context & sources</summary>{reading.context(s).map((r, n) => <div key={n}><strong>{r.label}</strong>{r.text.split(/\n\n+/).map((paragraph, i) => <p key={i}>{reading.prose ? reading.prose(paragraph) : paragraph}</p>)}</div>)}{s.sources?.map((src, n) => <p key={n}>{src.workbook ? `${src.workbook} · ${src.sheet}!${src.range}` : <a href={src.url} target="_blank" rel="noreferrer">{(src.label || 'Source').replace(/winners_bracket/gi,'Championship bracket')}</a>}</p>)}</details>}
                <button type="button" onClick={() => onOpenLeague(s.league)}>Open {s.league.name} →</button>
            </article>);
    const topics = [['all', 'Front page'], ...(races.length || topic === 'playoffs' ? [['playoffs', 'Playoffs']] : []), ['stories', 'Stories'], ['rules', 'League rules'], ['matchups', 'This week'], ['recaps', 'Recaps'], ['records', 'Records'], ['rivalries', 'Rivalries'], ['life', 'League life'], ['opinion', 'Opinion'], ['history', 'History']];
    return <dialog ref={dialog} className="wr-journal wr-wire-portfolio" aria-labelledby="wr-all-wire-title" onCancel={event => { event.preventDefault(); onClose(); }}>
        <header className="wr-journal-bar"><h2 id="wr-all-wire-title">The Wire<span>.</span></h2><span>All leagues</span><button type="button" onClick={onClose} aria-label="Close all-league Wire">Close ×</button></header>
        <nav className="wr-journal-nav" aria-label="All-league Wire sections">{topics.map(([value, text]) => <button key={value} type="button" data-primary={['all', 'playoffs'].includes(value) || undefined} aria-pressed={topic === value} onClick={() => changeTopic(value)}>{text}</button>)}
                <select aria-label="More Wire sections" value={['all', 'playoffs'].includes(topic) ? '' : topic} onChange={event => { changeTopic(event.target.value); }}>
                    <option value="" disabled>Sections</option>
                    {topics.filter(([value]) => !['all', 'playoffs'].includes(value)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
            </nav>
        <div className="wr-journal-paper">

            {topic === 'playoffs' && playoffBoard}
            {topic !== 'rules' && <><section className="wr-wire-briefing" aria-label="Edition briefing"><header><div><strong>{periods.length === 1 ? periods[0] : `${scoped.length} league editions`}</strong>{checkTimes.length > 0 && <small>{scoped.some(e => e.stale) ? 'Saved coverage · ' : ''}{checkTimes.length > 1 ? 'Earliest check ' : 'Checked '}{reading.checked(Math.min(...checkTimes))}</small>}</div><button type="button" onClick={() => setRevision(n => n + 1)} disabled={refreshingCurrent}>{refreshingCurrent ? 'Updating…' : 'Refresh news'}</button></header>{scoped.some(e => e.currentError) && <p className="wr-wire-briefing-warning">Some leagues could not refresh.</p>}</section>
            <div className="wr-wire-reader-tools"><div className="wr-wire-search"><label><input type="search" aria-label="Search all-league Wire" placeholder="Search" value={search} onChange={e => { setSearch(e.target.value); setLimit(18); }} /></label>{search && <button type="button" onClick={() => setSearch('')}>Clear search</button>}</div>
            {coverage}</div></>}
            {!eligible.length && <p className="wr-journal-notice">Connect a Sleeper league to read its Wire coverage.</p>}
            {leagues.length > eligible.length && <p className="wr-journal-footnote">Sleeper leagues only.</p>}
            {topic === 'rules' && <section className="wr-wire-league-rule-picker">
                <label>Rules for league<select value={leagueFilter} onChange={e => setLeagueFilter(e.target.value)}><option value="all">Choose a league</option>{eligible.map(l => <option key={l.league_id || l.id} value={l.league_id || l.id}>{l.name}</option>)}</select></label>
                {ruleLeague && window.WrWireBylawsEditor && <window.WrWireBylawsEditor key={accountScope + '|' + leagueFilter} league={ruleLeague} state={ruleSources} report={activeEntries[leagueFilter]?.seedReport} priorSeasons={activeEntries[leagueFilter]?.rivalryHistory} retry={() => setRevision(n => n + 1)} />}
            </section>}
            {topic === 'rivalries' && <section className="wr-all-wire-rivalries"><label>Set up rivalries for<select aria-label="Rivalry league" value={leagueFilter} onChange={e => setLeagueFilter(e.target.value)}><option value="all">Choose a league</option>{eligible.map(l => <option key={l.league_id || l.id} value={l.league_id || l.id}>{l.name}</option>)}</select></label>{eligible.filter(l => String(l.league_id || l.id) === leagueFilter).map(l => window.App?.Chopped?.isChopped?.(l) || l.type === 'chopped' || l.leagueSkin?.type === 'chopped' ? <p key={l.league_id || l.id}>Rivalry coverage is available for head-to-head leagues.</p> : <window.WrWireRivalryEditor key={accountScope + '|' + leagueFilter} league={l} {...activeEntries[leagueFilter]?.draftContext} />)}{scoped.some(e => e.rivalryProfiles?.some(r => r.broadcast)) && <div className="wr-wire-rivalry-links"><h4>Rivalry breakdowns</h4><ul>{scoped.flatMap(e => (e.rivalryProfiles || []).filter(r => r.broadcast && studioAvailable(e.league)).map(r => <li key={`${e.league.league_id || e.league.id}:${r.rosterIds.join(':')}`}><span>{e.league.name}</span><button type="button" onClick={event => openStudio(event, e.league, { broadcast: r.broadcast, text: r.name || `${r.a} vs. ${r.b}`, category: 'Rivalry watch' })}>{r.name || `${r.a} vs. ${r.b}`} →</button></li>))}</ul></div>}</section>}
            {topic === 'opinion' && window.WrWireAnalystDesk && window.WrWirePortfolio.opinions(scoped).map(e => <section className="wr-wire-analyst-league" key={e.league.league_id || e.league.id}><h3>{e.league.name} · {e.league.season}</h3><window.WrWireAnalystDesk scope={scope + ':' + e.league.season + ':' + e.completedThrough} league={e.league} analysis={e.analysis || {}} search={search} draft={window.WrWireDraftReceipts ? <window.WrWireDraftReceipts opinionOnly accountScope={accountScope} league={e.league} {...(e.draftContext || {})} search={search} /> : null} /></section>)}
            {topic === 'records' && window.WrWireRecordBook && scoped.map(e => <window.WrWireRecordBook showLeague key={e.league.league_id || e.league.id} league={e.league} book={e.recordBook} search={search} />)}
            {topic==='history' && !search.trim() && window.WrWireFinals && scoped.map(e=>e.chronicle?.finals?.length ?
                <details className="wr-all-finals" key={e.league.league_id || e.league.id}><summary>{e.league.name} · Finals</summary><window.WrWireFinals finals={e.chronicle.finals}/></details> : null)}
            {playoffWeeks.map(({league, id, entry}) => <window.WrWireHuntDesk key={id} league={league} race={entry.race}
                weeks={entry.draftContext?.weeks || []} seasons={entry.draftContext?.priorSeasons || []}
                postseason refresh={revision} matchupWeek={entry.week} leagueLabel={league.name} search={search}
                openStudio={event => openStudio(event, league)} />)}
            <div className="wr-all-wire-stories">{stories.slice(0, limit).map(story)}</div>
            {seasonFeatures.length > 0 && <details className="wr-journal-collection"><summary>Team names</summary>
                {seasonFeatures.map((s,i)=>story(s,i+1))}
            </details>}
            {topic==='all' && !search.trim() && window.WrWireMovement && scoped.map(e=>e.movement ?
                <window.WrWireMovement key={e.league.league_id || e.league.id} movement={e.movement} label={e.league.name} /> : null)}
            {topic === 'life' && window.WrWireDraftReceipts && scoped.map(e => <section className="wr-wire-draft-league" key={e.league.league_id || e.league.id}><h3>{e.league.name}</h3><window.WrWireDraftReceipts accountScope={accountScope} league={e.league} {...(e.draftContext || {})} search={search} /></section>)}
            {eligible.length>0 && !stories.length && !playoffWeeks.length && !['records', 'life', 'opinion', 'playoffs', 'rules'].includes(topic) && <p className="wr-journal-notice">{search.trim() ? 'No matching stories' : loading && !ready ? 'Loading stories…' : scoped.some(e => e.currentError) ? 'Current coverage unavailable.' : 'No stories in this section.'}</p>}
            {stories.length > limit && <button className="wr-all-wire-more" type="button" onClick={() => setLimit(n => n + 18)}>More stories · {stories.length - limit} remaining</button>}

        </div>
        {studio?.scope === scope && studioEntry && <window.WrWireStudio returnFocus={studio.opener} league={studioEntry.league} story={studio.story} weeks={studioEntry.draftContext?.weeks || []} seasons={studioEntry.draftContext?.priorSeasons || studioEntry.rivalryHistory || []} race={studioEntry.race} onClose={() => setStudio(null)} />}
    </dialog>;
}
window.WrAllLeaguesWire = WrAllLeaguesWire;
