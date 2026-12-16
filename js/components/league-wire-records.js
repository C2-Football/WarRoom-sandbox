function WrWireRecordBook({ book, league, search = '', ownerFilter = null, showLeague = false }) {
    const cards = window.WrWireRecords.filter(book, { search, ownerFilter, season: league.season });
    // A single score can lead several eras. Preserve every scope and tied holder.
    const groups = new Map();
    for (const card of cards) {
        const sameMetric = ['season-high', 'archive-high', 'original-high'].includes(card.id) && card.holders.every(h => h.ownerId || h.rosterId != null);
        const key = sameMetric ? JSON.stringify([card.value, card.holders.map(h => [
            h.season, h.week, h.ownerId, h.ownerId ? null : h.rosterId, h.ownerName, h.teamName, h.name, h.sourceUrl,
        ])]) : card.id;
        if (!groups.has(key)) groups.set(key, { ...card, scopes: [] });
        groups.get(key).scopes.push(card);
    }
    return <section className="wr-wire-record-book" aria-label={league.name + ' record book'}>
        <header><h3>{showLeague && league.name + ' · '}Regular season</h3></header>
        <div className="wr-wire-record-grid">{[...groups.values()].map(card => <article className="wr-journal-record" key={card.id}>
            <span>{card.title}</span><strong>{card.value.toFixed(2)}</strong><small>{card.id === 'archive-margin' ? 'point margin' : 'fantasy points'}{(showLeague || card.id !== 'season-high') && ' · ' + card.scope}</small>
            {card.scopes.length > 1 && <details><summary>Other records held</summary>{card.scopes.slice(1).map(scope => <p key={scope.id}>{scope.title} · {scope.scope}</p>)}</details>}
            <ul>{card.holders.map((holder, i) => <li key={i}><b>{holder.ownerName || holder.name || holder.teamName || 'Recorded holder'}</b>{holder.teamName && holder.teamName !== (holder.ownerName || holder.name) && <span>{holder.teamName}</span>}<small>{holder.season} · Week {holder.week}</small>{holder.sourceUrl && <a href={holder.sourceUrl} aria-label={`Matchup · ${holder.season} Week ${holder.week}`} target="_blank" rel="noreferrer">Matchup ↗</a>}</li>)}</ul>
        </article>)}</div>
        {!cards.length && <p>{book?.cards?.length ? 'No matching records.' : 'No verified scores yet.'}</p>}
        <details className="wr-journal-context"><summary>Record coverage</summary>
            <p>{book?.complete ? 'Linked Sleeper seasons checked.' : 'Partial archive. Earlier seasons may be missing.'} {book?.seasons?.length > 0 && book.seasons.join(', ')}{book?.throughWeek > 0 && ' · Through Week ' + book.throughWeek}</p>
            <p>Comparisons require matching scoring and starting positions. {book?.rulesChanged && 'The cross-era high uses each season’s original scoring. '}Playoffs and pre-Sleeper awards are separate.</p>
        </details>
    </section>;
}
window.WrWireRecordBook = WrWireRecordBook;
