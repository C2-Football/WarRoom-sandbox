// Compact mobile identity marks keep the column itself easy to read.
function WrWireOpinionCard({ story, league, leagueName = '', compact = false }) {
    const reading = window.WrWireReading;
    const body = reading.paragraphs(story.body).map((paragraph, i) => <p key={i}>{reading.prose ? reading.prose(paragraph) : paragraph}</p>);
    return <article className="wr-wire-opinion-card">
        {window.WrWireStoryMarks && <window.WrWireStoryMarks story={story} league={league} />}
        <p className="wr-wire-opinion-kicker">{story.label || 'Opinion'}{leagueName && <span>{leagueName}</span>}</p>
        <h4>{reading.prose ? reading.prose(story.text) : story.text}</h4>
        {story.timingLabel && <p className="wr-wire-opinion-byline">{story.timingLabel}</p>}
        {window.WrWirePeople && <window.WrWirePeople participants={story.participants} headline={story.text} />}
        {compact ? <details className="wr-journal-read"><summary>Read the column<span className="wr-wire-sr-only"> · {story.text}</span></summary>{body}</details> : body}
        {(story.sources?.length > 0 || story.related?.length > 0) && <details className="wr-journal-context"><summary>The numbers and sources</summary>{story.related?.map((item, i) => <div key={'note-' + i}><strong>{item.label}</strong>{reading.paragraphs(item.text).map((paragraph, n) => <p key={n}>{reading.prose ? reading.prose(paragraph) : paragraph}</p>)}</div>)}{story.sources?.filter(source => /^https?:\/\//.test(source.url || '')).map((source, i) => <p key={'source-' + i}><a href={source.url} target="_blank" rel="noreferrer">{(source.label || 'Source').replace(/winners_bracket/gi,'Championship bracket')}</a></p>)}</details>}
    </article>;
}

function WrWireAnalystDesk({ analysis = {}, league, search = '', ownerFilter = null, scope = '', draft = null }) {
    const [selection, setSelection] = React.useState({ scope: '', desk: 'all', limit: 4 });
    const selected = selection.scope === scope ? selection : { desk: 'all', limit: 4 };
    const reading = window.WrWireReading;
    const columns = (analysis.stories || []).filter(story => {
        const ownerMatches = !ownerFilter || !story.rosterIds?.length || (ownerFilter.ownerId
            ? story.participants?.some(person => person.ownerId && String(person.ownerId) === String(ownerFilter.ownerId))
            : String(story.season) === String(league.season) && story.rosterIds.some(id => String(id) === String(ownerFilter.rosterId)));
        return ownerMatches && reading.matches(story, search) && (selected.desk === 'all' || story.desk === selected.desk);
    });
    const groupSeason = selected.desk === 'all' && !search.trim();
    const season = groupSeason ? columns.filter(story => story.seasonal) : [];
    const stories = groupSeason ? columns.filter(story => !story.seasonal) : columns;
    const desks = [['all', 'All takes'], ['scoring', 'Scoring'], ['format', 'League format'], ['rosters', 'Rosters'], ['form', 'Season form'], ...(draft ? [['draft', 'Drafts']] : [])];
    return <section className="wr-wire-analyst" aria-label={`${league.name || 'League'} opinion desk`}>
        <h3 className="wr-wire-sr-only">Opinion</h3>
        <nav className="wr-wire-opinion-filters" aria-label="Opinion subjects">{desks.map(([value, label]) => <button type="button" key={value} aria-pressed={selected.desk === value} onClick={() => setSelection({ scope, desk: value, limit: 4 })}>{label}</button>)}</nav>
        {ownerFilter && stories.slice(0, selected.limit).some(story => !story.rosterIds?.length) && <p className="wr-wire-opinion-note">Includes league-wide rules.</p>}
        {stories.slice(0, selected.limit).map(story => <WrWireOpinionCard key={story.id} story={story} league={league} leagueName={story.sharedLeagues} />)}
        {stories.length > selected.limit && <button className="wr-wire-opinion-more" type="button" onClick={() => setSelection({ ...selected, scope, limit: selected.limit + 4 })}>More opinions · {stories.length - selected.limit} remaining</button>}
        {season.length > 0 && <details className="wr-journal-collection"><summary>{league.season} · Scoring and format</summary>
            {season.map(story => <WrWireOpinionCard compact key={story.id} story={story} league={league} leagueName={story.sharedLeagues} />)}
        </details>}
        {!columns.length && selected.desk !== 'draft' && <p className="wr-wire-opinion-note">{search.trim() || ownerFilter ? 'No matching columns.' : 'No columns this edition.'}</p>}
        {['all', 'draft'].includes(selected.desk) && draft}
        {analysis.coverage?.length > 0 && <details className="wr-journal-context"><summary>Coverage</summary>{analysis.coverage.map((note, i) => <p key={i}>{note}</p>)}</details>}
    </section>;
}
window.WrWireOpinionCard = WrWireOpinionCard;
window.WrWireAnalystDesk = WrWireAnalystDesk;
