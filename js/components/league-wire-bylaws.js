function useWrWireDocuments(league, accountScope, enabled, refresh) {
    const id = String(league?.league_id || league?.id || '');
    const [state, setState] = React.useState(null);
    const [revision, setRevision] = React.useState(0);
    const scope = JSON.stringify([accountScope, id, league?.season, revision, refresh, id && window.WrWireBylaws?.revision?.(league)]);
    React.useEffect(() => {
        const changed = event => {
            if (event.detail === id || event.type === 'storage' && (!event.key || event.key.includes('wire_bylaws_revision:'))) setRevision(n => n + 1);
        };
        window.addEventListener('wr:wire-bylaws-changed', changed);
        window.addEventListener('storage', changed);
        return () => { window.removeEventListener('wr:wire-bylaws-changed', changed); window.removeEventListener('storage', changed); };
    }, [id]);
    React.useEffect(() => {
        if (!enabled || !id) return;
        const controller = new window.AbortController();
        const unavailable = { status: 'error', docs: [], error: 'League documents could not load.' };
        const apply = result => { if (!controller.signal.aborted) setState({ scope, ...result }); };
        setState({ scope, docs: [], status: 'loading' });
        if (window.WrWireBylaws?.loadState) window.WrWireBylaws.loadState(league, controller.signal).then(apply, () => apply(unavailable));
        else apply(unavailable);
        return () => controller.abort();
    }, [scope, enabled, revision, refresh]);
    return enabled && id && state?.scope === scope ? state : null;
}
window.useWrWireDocuments = useWrWireDocuments;

function WrWireBylawsEditor({ league, state, report, priorSeasons, retry }) {
    const [title, setTitle] = React.useState('');
    const [category, setCategory] = React.useState('bylaws');
    const [draft, setDraft] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const [notice, setNotice] = React.useState('');
    const [error, setError] = React.useState('');
    const pending = React.useRef(false);
    const mounted = React.useRef(true);
    const fileInput = React.useRef(null);
    const submission = React.useRef(null);
    const feedbackRef = React.useRef(null);
    const [listAction, setListAction] = React.useState(false);
    const api = window.WrWireBylaws;
    React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    React.useEffect(() => {
        if (error || notice) feedbackRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
    }, [error, notice, listAction]);
    const edit = setter => event => {
        setNotice('');
        setError('');
        setter(event.target.value);
    };
    async function act(work, fromList = false) {
        if (pending.current) return;
        setListAction(fromList);
        pending.current = true; setBusy(true); setError(''); setNotice('');
        try { await work(); }
        catch (e) { if (mounted.current) setError(e.message || 'The document could not be read.'); }
        finally { pending.current = false; if (mounted.current) setBusy(false); }
    }
    const pick = event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        act(async () => {
            if (!/\.(txt|md|markdown)$/i.test(file.name)) throw Error('Choose a plain-text or Markdown file, or enter the text directly.');
            if (file.size > api.MAX_TEXT * 4) throw Error('Choose a document with up to 64,000 characters.');
            const value = (await file.text()).replace(/^\uFEFF/, '');
            if (!api.validText(value)) throw Error('Choose readable text up to 64,000 characters.');
            if (mounted.current) {
                setTitle(file.name); setDraft(value); setNotice('File ready for review.');
            }
        });
    };
    const save = event => {
        event.preventDefault();
        act(async () => {
            const previous = submission.current;
            if (!previous || previous.title !== title || previous.text !== draft || previous.category !== category) submission.current = { title, text: draft, category };
            await api.save(league, title, draft, category, submission.current);
            submission.current = null;
            if (mounted.current) { setDraft(''); setTitle(''); setNotice('Source imported.'); }
        });
    };
    const verified = !api.forecastHold(league, state) && !window.App?.PlayoffSeeding?.formatHold?.(league, priorSeasons);
    const psycho = verified && window.WrWireSeventhSeed?.applies(league, priorSeasons);
    const docs = state?.docs || [];
    const feedback = (error || notice) && <p ref={feedbackRef} className="wr-wire-source-feedback" role={error ? 'alert' : 'status'}>{error || notice}</p>;
    return <section className="wr-wire-bylaws-editor" aria-label="League rules and reporting notes">
        <header><h3>League rules &amp; reporting notes</h3></header>
        {verified && window.WrWireFieldSeeding?.isCtb(league) && <section className="wr-wire-seed-rule"><h4>CTB playoff qualification</h4><p>{window.WrWireFieldSeeding.ctbRule.text}</p></section>}
        {psycho && <section className="wr-wire-seed-rule"><h4>Seventh-seed tiebreaker</h4><p>{window.WrWireSeventhSeed.qualification}</p>
            <ol>{window.WrWireSeventhSeed.tiebreakers.map(step => <li key={step}>{step}</li>)}</ol>
            <p>{window.WrWireSeventhSeed.incompleteSchedule}</p>
            {report && <><strong>{report.text}</strong>
                {report.winnerId && report.comparison
                    ? report.criterion && <small> · Current order by {report.criterion}</small>
                    : <p>{report.body}</p>}
                {report.comparison && <div className="wr-wire-seed-table" tabIndex={0} role="region" aria-label="Compare wildcard candidates">
                    <table><caption>{report.related[0].label}</caption><thead><tr>{['Team', 'Record', 'Total points scored', 'Efficiency', 'Total points possible'].map(h => <th scope="col" key={h}>{h}</th>)}</tr></thead>
                        <tbody>{report.comparison.map(t => <tr key={t.id} className={t.id === report.winnerId ? 'is-seventh' : undefined}><th scope="row">{t.name}</th><td>{t.record}</td><td>{t.pf}</td><td>{t.efficiency || '—'}</td><td>{t.possible || '—'}</td></tr>)}</tbody></table>
                </div>}
                {report.related?.slice(report.comparison ? 1 : 0, -1).map(r => <details key={r.label}><summary>{r.label}</summary>{r.text.split('\n\n').map(line => <p key={line}>{line}</p>)}</details>)}</>}
        </section>}
        {state?.status === 'error' && window.App?.AccountStorage?.owner?.() && <p role="alert">{state.error} <button type="button" onClick={retry}>Refresh sources</button></p>}
        {state?.status === 'loading' && <p role="status">Loading league documents…</p>}
        {docs.length > 0 && <ul className="wr-wire-source-list">{docs.map(doc => <li key={doc.key}>
            <details><summary>{doc.name}</summary><p className="wr-wire-source-text">{doc.text}</p></details>
            {doc.imported && <button type="button" disabled={busy} aria-label={'Remove ' + doc.name} onClick={() => act(async () => {
                await api.remove(league, doc.key);
                if (mounted.current) setNotice('Source removed.');
            }, true)}>Remove</button>}
        </li>)}</ul>}
        {listAction && feedback}
        {window.App?.AccountStorage?.owner?.() ? <form onSubmit={save}>
            <label>Source type<select value={category} disabled={busy} onChange={edit(setCategory)}><option value="bylaws">League bylaws</option><option value="general">Reporting note</option><option value="playoff_ruling">Playoff ruling</option></select></label>
            {category === 'playoff_ruling' && <p role="status">The latest ruling takes precedence in this season’s playoff report until removed.</p>}
            {category === 'general' && <p role="status">Published under the source title in your latest edition.</p>}
            <label>Source title (optional)<input value={title} maxLength={100} onChange={edit(setTitle)} disabled={busy} /></label>
            <label>{'Source text · ' + api.MAX_TEXT.toLocaleString('en-US') + ' characters max'}<textarea value={draft} maxLength={api.MAX_TEXT} onChange={edit(setDraft)} disabled={busy} rows={5} /></label>
            <div className="wr-wire-source-actions"><input ref={fileInput} type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" aria-label="Choose a league rules file" hidden onChange={pick} />
                <button type="button" disabled={busy} onClick={() => fileInput.current?.click()}>Choose .txt or .md file</button>
                <button type="submit" disabled={busy || !draft.trim()}>Import for my account</button></div>
        </form> : <p>Sign in to verify or import league rules.</p>}
        {!listAction && feedback}
    </section>;
}
window.WrWireBylawsEditor = WrWireBylawsEditor;
