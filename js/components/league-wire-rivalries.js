function WrWireRivalryEditor({ league, priorSeasons = [], weeks = [], throughWeek = 0, onChange }) {
    const api = window.WrWireRivalries;
    const [version, setVersion] = React.useState(0);
    const [first, setFirst] = React.useState('');
    const [second, setSecond] = React.useState('');
    const [name, setName] = React.useState('');
    const [editing, setEditing] = React.useState(false);
    const [message, setMessage] = React.useState('');
    const [error, setError] = React.useState('');
    React.useEffect(() => {
        const refresh = () => setVersion(n => n + 1);
        window.addEventListener('wr:wire-rivalries-changed', refresh);
        window.addEventListener('storage', refresh);
        return () => { window.removeEventListener('wr:wire-rivalries-changed', refresh); window.removeEventListener('storage', refresh); };
    }, []);
    const pairs = React.useMemo(() => api.list(league, priorSeasons), [league, priorSeasons, version]);
    const teams = (league.rosters || []).filter(r => r.owner_id).map(r => ({ owner: String(r.owner_id), name: (() => { const p = window.WrWireIdentity?.resolve(league, r.roster_id, { priorSeasons }); return p?.ownerName && p.ownerName !== p.teamName ? `${p.ownerName} · ${p.teamName}` : window.WrWireStories.oldName(league, r.roster_id); })() }));
    const games = React.useMemo(()=>window.WrWireStories.meetings(league,weeks,throughWeek,priorSeasons),[league,weeks,throughWeek,priorSeasons]);
    const met = (a,b) => games.some(g => (g.a===a && (!b || g.b===b)) || (g.b===a && (!b || g.a===b)));
    const teamName = owner => teams.find(t => t.owner === owner)?.name || (() => { const person = window.WrWireIdentity?.forOwner(league, owner, { priorSeasons }); return person?.ownerName ? `${person.ownerName} (former manager)` : 'Former manager'; })();
    const clear = () => { setFirst(''); setSecond(''); setName(''); setEditing(false); };
    const save = event => {
        event.preventDefault(); setError(''); setMessage('');
        try { api.set(league, [first, second], name, priorSeasons, weeks, throughWeek); clear(); setVersion(n => n + 1); setMessage('Rivalry saved.'); onChange?.(); }
        catch (e) { setError(e.message); }
    };
    return <section className="wr-wire-rivalry-editor" aria-label="Rivalries you follow">
        <header><h3>Rivalries you follow</h3></header>
        {pairs.length > 0 ? <ul>{pairs.map(pair => {
            const active = met(...pair.owners);
            return <li key={api.pairKey(pair.owners)}><div>{pair.name && <strong>{pair.name}</strong>}<span>{pair.owners.map(teamName).join(' vs. ')}</span>{!active && <small>No verified meeting.</small>}</div><div className="wr-wire-rivalry-actions">{active && <button type="button" onClick={() => { setFirst(pair.owners[0]); setSecond(pair.owners[1]); setName(pair.name); setEditing(true); setError(''); setMessage(''); }}>Edit<span className="wr-wire-sr-only"> {pair.owners.map(teamName).join(' vs. ')}</span></button>}<button type="button" onClick={() => {
                setError(''); setMessage('');
                try { api.remove(league, pair.owners, priorSeasons); clear(); setVersion(n => n + 1); setMessage('Rivalry removed.'); onChange?.(); }
                catch (e) { setError(e.message); }
            }}>Remove<span className="wr-wire-sr-only"> {pair.owners.map(teamName).join(' vs. ')}</span></button></div></li>;
        })}</ul> : games.length ? <p>Automatic coverage only</p> : null}
        {games.length ? <form onSubmit={save}>
            <label>First team<select aria-label="First rivalry team" required value={first} disabled={editing} onChange={e => setFirst(e.target.value)}><option value="">Choose a team</option>{teams.map(t => <option key={t.owner} value={t.owner} disabled={!met(t.owner, second)}>{t.name}</option>)}</select></label>
            <label>Second team<select aria-label="Second rivalry team" required value={second} disabled={editing} onChange={e => setSecond(e.target.value)}><option value="">Choose a team</option>{teams.map(t => <option key={t.owner} value={t.owner} disabled={!met(t.owner, first)}>{t.name}</option>)}</select></label>
            <label>Rivalry name <span>(optional)</span><input aria-label="Rivalry name" value={name} maxLength={60} onChange={e => setName(e.target.value)} /></label>
            <div className="wr-wire-rivalry-actions"><button type="submit" disabled={!first || !second || !met(first,second)}>{editing ? 'Save rivalry' : 'Follow rivalry'}</button>{editing && <button type="button" onClick={clear}>Cancel edit</button>}</div>
        </form> : !pairs.length && <p>No verified meetings.</p>}
        {!!(games.length || pairs.length) && <p className="wr-journal-footnote">Saved for your account in this browser. Applies to single-league and multi-league editions.</p>}
        {error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}
    </section>;
}
window.WrWireRivalryEditor = WrWireRivalryEditor;
