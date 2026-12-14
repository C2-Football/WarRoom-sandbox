// No third-party image has a redistribution grant in this edition. These
// marks are set in type, including for historical accounts and blocked CDNs.
function WrWireLogo({ initials = 'W', label = '', className = 'wr-wire-mark' }) {
    return <span className={className} title={label} aria-hidden="true"><span>{initials}</span></span>;
}

function WrWireMovement({ movement, label, open=false }) {
    if (!movement?.rows?.length) return null;
    const { rows, from, through, median, divisions } = movement;
    const rank = (value, tied) => (tied ? 'T' : '')+value;
    return <details className="wr-movement" open={open}>
        <summary>{label ? label+' · ' : ''}Standings movement</summary>
        <table>
            <caption>Overall · Record, then points{median && ' · Includes median'}{divisions && ' · Excludes division seeding'}</caption>
            <thead><tr><th scope="col">Team</th><th scope="col">Wk {from}</th><td aria-hidden="true"></td><th scope="col">Wk {through}</th></tr></thead>
            <tbody>{rows.map(row=>{
                const delta = row.before-row.after;
                const y = 12 - Math.sign(delta)*Math.min(10,4+Math.abs(delta)*2);
                return <tr key={row.id}>
                    <th scope="row">{row.name}<small>{row.record}</small></th>
                    <td>{rank(row.before,row.tiedBefore)}</td>
                    <td aria-hidden="true">
                        <svg viewBox="0 0 50 24" focusable="false" className={delta>0?'up':delta<0?'down':''}>
                            <line x1="3" y1={24-y} x2="47" y2={y} stroke="currentColor" strokeWidth="1.8"/>
                            <circle cx="3" cy={24-y} r="2" fill="currentColor"/><circle cx="47" cy={y} r="2" fill="currentColor"/>
                        </svg>
                    </td>
                    <td><strong>{rank(row.after,row.tiedAfter)}</strong></td>
                </tr>;
            })}</tbody>
        </table>
    </details>;
}

// Originals only. A team's name comes from the season of that final.
function WrWireFinals({ finals = [] }) {
    const years = (finals || []).filter(f=>f?.winner && /^\d{4}$/.test(String(f.season)) &&
        ['documented','derived'].includes(f.classification) && f.sources?.length &&
        finals.filter(other=>String(other?.season)===String(f.season)).length===1)
        .sort((a,b)=>b.season-a.season);
    if (!years.length) return null;
    return <figure className="wr-finals">
        <figcaption>Championships · Original scoring</figcaption>
        <ol>{years.map(f=>{
            const verified=!!f.loser && f.scores?.length===2 && f.scores.every(Number.isFinite) && f.scores[0]>=f.scores[1];
            return <li key={f.id || f.season}>
                <time>{f.season}</time>
                <div><strong>{f.winner}</strong>{verified && <b>{f.scores[0].toFixed(2)}</b>}</div>
                {f.loser && <div><span>{f.loser}</span>{verified && <span>{f.scores[1].toFixed(2)}</span>}</div>}
                {!verified && <small>Score unverified</small>}
            </li>;
        })}</ol>
    </figure>;
}

function WrWireRaceForm({ story, league, weeks }) {
    const [chosen,setChosen] = React.useState(null);
    const {throughWeek,contenders} = story.stakes;
    const ledger = React.useMemo(()=>window.WrWireHunt?.ledger(league,weeks || [],throughWeek), [league,weeks,throughWeek]);
    const history = ledger?.rows[0]?.weekly.slice(-5) || [];
    const week = history.find(g=>g.week===chosen)?.week ?? throughWeek;
    if (!contenders?.length || !history.length) return null;
    const scores = contenders.map(t=>ledger.rows.find(r=>String(r.rosterId)===String(t.id))?.weekly.find(g=>g.week===week));
    if (scores.some(g=>!Number.isFinite(g?.pts) || !Number.isFinite(g.opponentPoints))) return null;
    const nameFor=id=>window.WrWireIdentity?.resolve(league,id)?.teamName || window.WrWireStories.oldName(league,id);
    return <section className="wr-race-results" aria-label="Contenders’ recent results">
        <div className="wr-race-weeks" role="group" aria-label="Head-to-head results by week">
            <span>Week</span>
            {history.map(g=><button key={g.week} type="button" aria-label={'Week '+g.week} aria-pressed={g.week===week} onClick={()=>setChosen(g.week)}>{g.week}</button>)}
        </div>
        <ul aria-live="polite" aria-atomic="true">{contenders.map((team,i)=>{
            const g=scores[i], result=g.pts>g.opponentPoints?'Win':g.pts<g.opponentPoints?'Loss':'Tie';
            return <li key={team.id}><span className={'is-'+result} aria-label={result} role="img">{result[0]}</span>
                <div><strong>{team.name}</strong><small>vs. {nameFor(g.opponentId)}</small></div>
                <div><b>{g.pts.toFixed(2)}</b><small>{g.opponentPoints.toFixed(2)}</small></div>
            </li>;
        })}</ul>
    </section>;
}

function WrWireEvidence({ story, league, weeks, openForecast }) {
    if (story.stakes?.kind==='race') return <div className="wr-race-evidence">
        <WrWireRaceForm story={story} league={league} weeks={weeks}/>
        <button className="wr-wire-studio-link" type="button" onClick={openForecast}>Playoff scenarios →</button>
    </div>;
    return null;
}

window.WrWireMovement=WrWireMovement;
window.WrWireFinals=WrWireFinals;
window.WrWireEvidence=WrWireEvidence;


function WrWireStoryMarks({ story, league }) {
    const viewport = window.WR?.useViewport?.() || {};
    if (!viewport.isPhone || !league) return null;
    const marks = window.WrWireIdentity?.storyMarks?.(league, story) || [];
    return marks.length ? <div className="wr-wire-story-marks" aria-hidden="true">{marks.map(mark => <WrWireLogo key={mark.key} {...mark} />)}</div> : null;
}

function WrWirePeople({ participants = [], headline = '' }) {
    const people = [...new Map(participants.filter(p => p?.ownerName).map(p => [p.ownerId || p.ownerName + ':' + p.teamName, p])).values()];
    if (!people.length) return null;
    // In a comparison keep the owner-to-team pairing. For a single subject
    // only surface the identity the reader hasn't seen in the headline.
    if (people.length === 1 && headline) {
        const [person] = people;
        const title = headline.toLocaleLowerCase();
        const named = name => name && title.includes(name.toLocaleLowerCase());
        const owner = named(person.ownerName) ? null : person.ownerName;
        const team = named(person.teamName) || person.teamName === person.ownerName ? null : person.teamName;
        if (!team && !owner) return null;
        return <ul className="wr-wire-people" aria-label="Owner and team"><li>
            {owner && <strong>{owner}</strong>}{team && <span>{person.teamSeason ? person.teamSeason + ' · ' : ''}{team}</span>}
        </li></ul>;
    }
    return <ul className="wr-wire-people" aria-label="Owners and teams">{people.map((p, i) => <li key={p.ownerId || i}><strong>{p.ownerName}</strong>{p.teamName && p.teamName !== p.ownerName && <span>{p.teamSeason ? p.teamSeason + ' · ' : ''}{p.teamName}</span>}</li>)}</ul>;
}

function WrWireDraftEvidenceKey(league, weeks, priorSeasons) {
    const entry = (source, rows) => [source?.league_id || source?.id, source?.season, source?.status, source?.draft_id, source?.previous_league_id, source?.settings?.start_week, source?.settings?.playoff_week_start, source?.settings?.last_scored_leg,
        (source?.rosters || []).map(row => [row.roster_id, row.owner_id]), (source?.users || []).map(user => [user.user_id, user.display_name, user.username, user.metadata?.team_name]),
        (rows || []).map(week => [week.week, (week.rows || []).map(row => [row.roster_id, row.matchup_id, row.points, row.custom_points, row.starters, row.starters_points, row.players_points])])];
    return JSON.stringify([entry(league, weeks), priorSeasons.map(prior => entry(prior.league, prior.weeks))]);
}
function WrWireDraftSource(source) {
    return typeof source?.url === 'string' && /^https:\/\/api\.sleeper\.app\/v1\/(?:draft\/[1-9]\d*(?:\/(?:picks|traded_picks))?|league\/[1-9]\d*\/(?:drafts|matchups\/[1-9]\d*))$/.test(source.url);
}
function WrWireDraftReceipts({ league, weeks = [], priorSeasons = [], throughWeek = 0, accountScope = '', search = '', ownerFilter = null, opinionOnly = false }) {
    const owner = window.App?.AccountStorage?.owner?.() || accountScope;
    const scope = `${owner}|${league?.league_id || league?.id}|${league?.season}|${throughWeek}`;
    const inputKey = WrWireDraftEvidenceKey(league, weeks, priorSeasons);
    const [requested, setRequested] = React.useState('');
    const [revision, setRevision] = React.useState(0);
    const [range, setRange] = React.useState({ scope: '', count: 8 });
    const [filters, setFilters] = React.useState({ scope: '', season: 'all', category: 'all', owner: 'all', limit: 6 });
    const [entry, setEntry] = React.useState({ scope: '', status: 'idle' });
    const refreshRevision = React.useRef(0);
    const sameEvidence = previous => previous.scope === scope && previous.inputKey === inputKey;
    const current = sameEvidence(entry) ? entry : { status: requested === scope ? 'loading' : 'idle' };
    const selected = filters.scope === scope ? filters : { season: 'all', category: 'all', owner: 'all', limit: 6 };
    const maxSeasons = range.scope === scope ? range.count : 8;
    const updateFilter = (key, value) => setFilters({ ...selected, scope, [key]: value, limit: 6 });
    React.useEffect(() => {
        if (requested !== scope) return undefined;
        let alive = true;
        const force = revision > refreshRevision.current && revision > 1;
        refreshRevision.current = revision;
        const controller = new window.AbortController();
        const stillCurrent = () => alive && !controller.signal.aborted && (window.App?.AccountStorage?.owner?.() || accountScope) === owner;
        setEntry(previous => ({ ...(sameEvidence(previous) ? previous : {}), scope, inputKey, status: 'loading' }));
        const fail = message => setEntry(previous => sameEvidence(previous) && (previous.stories?.length || previous.opinions?.length || previous.ownerHistories?.length)
            ? { ...previous, status: 'partial', stale: true, message: message + (opinionOnly ? ' Previously checked columns remain below.' : ' Previously checked receipts remain below.') }
            : { scope, inputKey, status: 'error', message });
        const timeout = setTimeout(() => {
            controller.abort();
            if (alive && (window.App?.AccountStorage?.owner?.() || accountScope) === owner) fail('The draft archive took too long to load.');
        }, 30000);
        Promise.resolve().then(() => window.WrWireDraftHistory.load({ league, weeks, priorSeasons, throughWeek, signal: controller.signal, force, maxSeasons, includeFollowups: !opinionOnly,
            onProgress: data => { if (stillCurrent()) setEntry(previous => {
                const next = { ...data, scope, inputKey };
                if (sameEvidence(previous)) for (const key of ['stories', 'opinions', 'ownerHistories']) {
                    if (!data[key]?.length && previous[key]?.length) { next[key] = previous[key]; next.stale = true; }
                }
                return next;
            }); },
        })).then(data => {
            if (!stillCurrent()) return;
            if (data.status === 'error') fail(data.message || 'The draft archive could not refresh.');
            else setEntry({ ...data, scope, inputKey });
        }).catch(error => {
            if (stillCurrent()) fail(error.message || 'The draft archive could not load.');
        }).finally(() => clearTimeout(timeout));
        return () => { alive = false; controller.abort(); clearTimeout(timeout); };
    }, [requested, scope, revision, maxSeasons, inputKey, opinionOnly]);
    if (!window.WrWireDraftHistory) return null;
    const open = () => { setRequested(scope); setRevision(n => n + 1); };
    const activeOwner = ownerFilter || (selected.owner === 'all' ? null : { ownerId: selected.owner });
    const owners = new Map((current.ownerHistories || []).map(book => [book.ownerId,book]));
    if (!opinionOnly) for (const story of current.stories || []) {
        for (const person of story.participants || []) {
            if (person.ownerId && person.ownerName && !owners.has(person.ownerId)) owners.set(person.ownerId,person);
        }
    }
    const visible = ((opinionOnly ? current.opinions : current.stories) || [])
        .filter(story => !(current.stale && story.draftFollowup) && window.WrWireDraftHistory.matches(story, { search, ownerFilter: activeOwner, league, season: selected.season, category: opinionOnly ? 'all' : selected.category }));
    const notebook = !opinionOnly && activeOwner?.ownerId ? (current.ownerHistories || []).find(book => String(book.ownerId) === String(activeOwner.ownerId)) : null;
    const notebookSeasons = (notebook?.seasons || []).filter(season => selected.season === 'all' || selected.season === String(season.season)).map(season => ({ ...season, picks: season.picks.filter(pick => String(search).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(term => [notebook.ownerName, season.teamName, season.season, pick.name, pick.position].join(' ').toLocaleLowerCase().includes(term))) })).filter(season => season.picks.length);
    const loaded = current.status !== 'idle', loading = current.status === 'loading';
    const seasons = [...new Set((current.checkedSeasons || []).filter(item => item.status === 'checked').map(item => String(item.season)))].sort((a, b) => Number(b) - Number(a));
    const filtered = !!String(search).trim() || !!activeOwner || selected.season !== 'all' || !opinionOnly && selected.category !== 'all';
    return <section className="wr-wire-draft-receipts" aria-label={opinionOnly ? 'Draft opinions' : 'Draft receipts'}>
        {loaded && <header><h3>{opinionOnly ? 'Draft opinions' : 'Draft receipts'}</h3></header>}
        <div className="wr-wire-draft-actions"><button type="button" onClick={open} disabled={loading}>{opinionOnly ? loading ? 'Reading the drafts…' : !loaded ? 'Open draft opinions' : 'Refresh draft opinions' : loading ? 'Checking receipts…' : !loaded ? 'Open draft receipts' : 'Refresh draft receipts'}</button>
        {loaded && current.progress?.remaining > 0 && <button type="button" disabled={loading} onClick={() => setRange({ scope, count: Math.min(25, maxSeasons + 8) })}>Check {Math.min(8, current.progress.remaining)} older seasons</button>}</div>
        {current.message && <p role={current.status === 'error' ? 'alert' : 'status'} className="wr-journal-footnote">{current.message}</p>}
        {current.stale && loading && <p className="wr-journal-footnote">Previously checked {opinionOnly ? 'columns' : 'receipts'} are shown while this update finishes.</p>}
        {loaded && <div className="wr-wire-draft-controls">
            <label>{opinionOnly ? 'Opinion season' : 'Receipt season'}<select aria-label={opinionOnly ? 'Draft opinion season' : 'Draft receipt season'} value={selected.season} onChange={event => updateFilter('season', event.target.value)}><option value="all">All checked seasons</option>{seasons.map(season => <option key={season} value={season}>{season}</option>)}</select></label>
            {!ownerFilter && <label>Owner<select aria-label={opinionOnly ? 'Draft opinion owner' : 'Draft receipt owner'} value={selected.owner} onChange={event => updateFilter('owner', event.target.value)}><option value="all">Whole league</option>{[...owners.values()].map(person => <option key={person.ownerId} value={person.ownerId}>{person.ownerName}</option>)}</select></label>}
            {!opinionOnly && <label>Receipt type<select aria-label="Draft receipt type" value={selected.category} onChange={event => updateFilter('category', event.target.value)}>{[['all', 'All receipts'], ['starter', 'Starter impact'], ['traded', 'Traded picks'], ['value', 'Later-pick wins'], ['doover', 'Draft do-overs'], ['late', 'Late-round contributors'], ['workload', 'Lineup gaps']].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
        </div>}
        {visible.slice(0, selected.limit).map(story => <article key={story.id} className="wr-wire-feature-story"><WrWireStoryMarks story={story} league={league} /><p className="wr-wire-feature-kicker">{story.label || (opinionOnly ? 'DRAFT OPINION' : 'DRAFT RECEIPTS')}</p><h4>{story.text}</h4>{opinionOnly && story.timingLabel && <p className="wr-wire-opinion-byline">{story.timingLabel}</p>}<WrWirePeople participants={story.participants} headline={story.text} />{window.WrWireReading.paragraphs(story.body).map((paragraph, i) => <p key={i}>{paragraph}</p>)}{(story.sources?.some(WrWireDraftSource) || story.related?.length > 0) && <details className="wr-journal-context"><summary>Sources</summary>{story.related?.map((item, i) => <div key={'note-' + i}><strong>{item.label}</strong><p>{item.text}</p></div>)}{(story.sources || []).filter(WrWireDraftSource).map((source, i) => <p key={i}><a href={source.url} target="_blank" rel="noreferrer">{source.label || 'Draft source'}</a></p>)}</details>}</article>)}
        {visible.length > selected.limit && <button type="button" onClick={() => setFilters({ ...selected, scope, limit: selected.limit + 6 })}>More {opinionOnly ? 'columns' : 'receipts'} · {visible.length - selected.limit} remaining</button>}
        {loaded && !loading && !visible.length && !current.message && !notebook && current.status !== 'error' && <p className="wr-journal-footnote">{opinionOnly ? filtered ? 'No matching draft columns.' : 'No draft columns for these seasons.' : filtered ? 'No matching draft receipts.' : 'No verified draft receipts.'}</p>}
        {notebook && <section className="wr-wire-owner-notebook" aria-label={`${notebook.ownerName} draft notebook`}><h4>{notebook.ownerName}’s draft notebook</h4><small>Original scoring · At least four verified fantasy starts</small>
            {!notebookSeasons.length && <p>No verified picks match this view.</p>}
            {notebookSeasons.map((season, index) => <details key={season.leagueId} open={index === 0}><summary>{season.season} · {season.teamName} · {season.picks.length} {season.picks.length === 1 ? 'pick' : 'picks'}</summary><div className="wr-wire-draft-table" tabIndex={0} role="region" aria-label={`${season.season} draft picks; scroll for all columns`}><table><caption>{season.season} scoring · through Week {season.throughWeek} · fantasy starting lineups</caption><thead><tr><th>Pick</th><th>Player</th><th>Points</th><th>Starts</th><th>Pts/start</th></tr></thead><tbody>{season.picks.map(pick => <tr key={pick.playerId}><td>{pick.pick}</td><th scope="row">{pick.name}<small>{pick.position} · Round {pick.round}</small></th><td>{pick.points.toFixed(2)}</td><td>{pick.starts}</td><td>{pick.average.toFixed(2)}</td></tr>)}</tbody></table></div><details className="wr-journal-context"><summary>Notebook sources</summary>{season.sources.filter(WrWireDraftSource).map(source => <p key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{(source.label || 'Source').replace(/winners_bracket/gi,'Championship bracket')}</a></p>)}</details></details>)}
        </section>}
        {current.coverage?.length > 0 && <details className="wr-journal-context"><summary>Coverage & comparison rules</summary>{current.coverage.map((item, i) => <p key={i}>{item}</p>)}</details>}
    </section>;
}
window.WrWirePeople = WrWirePeople;
window.WrWireDraftReceipts = WrWireDraftReceipts;
window.WrWireLogo = WrWireLogo;
window.WrWireStoryMarks = WrWireStoryMarks;
