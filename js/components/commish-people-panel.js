// ══════════════════════════════════════════════════════════════════
// js/components/commish-people-panel.js — window.WrCommishPeoplePanel
// The Commissioner's Office PEOPLE view: member radar ("The Dave Alarm"),
// open seats + recruit bench, and the Day One onboarding folder.
//
//   <WrCommishPeoplePanel radar seats benches prospectuses folders onCopy />
//
// Pure presentation — every prop is a finished engine output, no fetching:
//   radar         App.Commish.Radar.buildRadar()   → { people: [...] worst-first }
//   seats         member graph .seats              → [{ leagueId, leagueName, rosterId, reason }]
//   benches       App.Commish.Bench.candidatesForSeat() per seat (parallel to seats)
//   prospectuses  App.Commish.Bench.buildProspectus() per seat (parallel to seats)
//   folders       App.Commish.Bench.buildDayOneFolder() array, one per open
//                 seat, drafted for that seat's TOP shortlist candidate.
//                 Sleeper has no "recruit accepted" signal to gate on, so
//                 each folder is labelled a draft and names who it was
//                 written for rather than reading as a done deal.
//   onCopy(text)  preferred host copy flow, including manual fallback.
//                 Returns true (or resolves true) only after a confirmed
//                 clipboard write. Without it, this panel tries navigator.
// ══════════════════════════════════════════════════════════════════
function WrCommishPeoplePanel({ radar, seats, benches, prospectuses, folders, onCopy, phone = false }) {
    const GOLD = 'var(--gold, #d4af37)', SILVER = 'var(--silver, #9aa0a6)', TEXT = 'var(--text, #e8e8ea)';
    const GREEN = 'var(--k-2ecc71, #2ecc71)', RED = 'var(--k-e74c3c, #e74c3c)', AMBER = 'var(--k-f0a500, #f0a500)';
    const MUTED = 'var(--text-muted, #8D887E)';
    const PANEL = 'var(--panel, #15151b)', LINE = 'var(--ov-4, rgba(255,255,255,0.08))';
    const MONO = 'var(--font-mono, "JetBrains Mono", monospace)';
    const mono = { fontFamily: MONO, fontVariantNumeric: 'tabular-nums' };
    const microHdr = { font: '600 var(--text-micro, var(--co-readable-small, 0.6875rem)) ' + MONO, color: MUTED, letterSpacing: '0.08em', textTransform: 'uppercase' };

    // Transient "Copied" flash per button; keyed so two buttons never share it.
    const [copiedKey, setCopiedKey] = React.useState(null);
    const [copyPendingKey, setCopyPendingKey] = React.useState(null);
    const [copyError, setCopyError] = React.useState(null);
    const [peopleView, setPeopleView] = React.useState('people');
    const [query, setQuery] = React.useState('');
    const [needsOnly, setNeedsOnly] = React.useState(true);
    const [peopleLimit, setPeopleLimit] = React.useState(8);
    const copyTimer = React.useRef(null);
    const copyRun = React.useRef(null);
    React.useEffect(() => () => { copyRun.current = null; clearTimeout(copyTimer.current); }, []);
    const doCopy = async (key, text) => {
        if (copyRun.current) return false;
        const run = { key };
        copyRun.current = run;
        clearTimeout(copyTimer.current);
        setCopiedKey(null);
        setCopyError(null);
        setCopyPendingKey(key);
        let copied = false;
        try {
            if (typeof onCopy === 'function') copied = (await onCopy(text)) === true;
            else if (typeof window.navigator?.clipboard?.writeText === 'function') {
                await window.navigator.clipboard.writeText(text);
                copied = true;
            }
        } catch (_) { /* Keep the message visible; only confirmed writes flash Copied. */ }
        if (copyRun.current !== run) return false;
        copyRun.current = null;
        setCopyPendingKey(null);
        if (copied) {
            setCopiedKey(key);
            copyTimer.current = setTimeout(() => setCopiedKey(k => (k === key ? null : k)), 1500);
        } else setCopyError({ key, message: 'Copy was not confirmed. Select the message text to copy manually.' });
        return copied;
    };

    // ── Shells ───────────────────────────────────────────────────────
    const Section = WrCommishPeopleSection;
    const copyButton = (key, text, label) => <WrCommishPeopleCopyButton copyKey={key} text={text} label={label}
        copied={copiedKey === key} pending={copyPendingKey === key} busy={copyPendingKey != null}
        error={copyError?.key === key ? copyError.message : null} onCopy={doCopy} />;
    // Drafted-message block: same left-gold quote idiom as Alex reads elsewhere.
    const Quote = ({ children }) => (
        <div style={{ flex: 1, minWidth: 0, background: 'var(--black, #121217)', border: `1px solid ${LINE}`, borderLeft: `3px solid ${GOLD}`, borderRadius: '0 6px 6px 0', padding: '8px 11px', fontStyle: 'italic', fontSize: 'var(--co-readable-body, 0.78rem)', color: '#C9C9D2', lineHeight: 1.5 }}>
            {children}
        </div>
    );

    // ── The Dave Alarm ───────────────────────────────────────────────
    const people = Array.isArray(radar?.people) ? radar.people : null; // engine ships worst-first — trust its sort
    const darkCount = people ? people.filter(p => p.status === 'DARK_ALL' || p.status === 'DARK_ONE').length : 0;

    // The classification chip is THIS panel's one decision column — the only
    // place semantic color is allowed. Everything around it stays monochrome.
    const chipFor = (p) => {
        if (p.status === 'DARK_ALL') return { label: 'DARK — ALL LEAGUES', color: RED, border: 'rgba(231,76,60,0.45)' };
        if (p.status === 'DARK_ONE') {
            const dark = (p.teams || []).find(t => t.status === 'DARK');
            return { label: 'DARK — ' + (dark ? dark.leagueName : 'ONE LEAGUE'), color: AMBER, border: 'rgba(240,165,0,0.45)' };
        }
        if (p.status === 'FADING') return { label: 'FADING', color: TEXT, border: LINE };
        if (p.status === 'UNKNOWN') return { label: 'Activity unavailable', color: MUTED, border: LINE };
        return { label: p.status || 'ACTIVE', color: MUTED, border: LINE };
    };
    const dotColor = s => s === 'DARK' ? RED : s === 'WATCH' ? AMBER : MUTED;
    const sigTitle = (t) => {
        const sg = t.signals || {};
        const unknown = sg.activityKnown === false || t.status === 'UNKNOWN';
        const bits = [t.leagueName + ': ' + (t.status === 'UNKNOWN' ? 'Activity unavailable' : t.status) + (!unknown && !t.inSeason ? ' (offseason thresholds)' : '')];
        bits.push(unknown ? 'Recent activity could not be verified' : sg.daysSinceTxn == null ? 'no transactions on record' : sg.daysSinceTxn + 'd since last move');
        if (sg.outStarters) bits.push(sg.outStarters + ' OUT in lineup');
        if (sg.byeStarters) bits.push(sg.byeStarters + ' starter(s) on bye');
        if (sg.emptySlots) bits.push(sg.emptySlots + ' empty slot(s)');
        return bits.join(' · ');
    };

    const seatList = Array.isArray(seats) ? seats : [];
    const folderList = Array.isArray(folders) ? folders : [];
    const matches = (people || []).filter(p => {
        if (phone && needsOnly && !['DARK_ALL', 'DARK_ONE', 'FADING', 'UNKNOWN'].includes(p.status)) return false;
        return !phone || !query.trim() || [p.name, ...(p.teams || []).map(t => t.leagueName)].join(' ').toLowerCase().includes(query.trim().toLowerCase());
    });
    const shownPeople = phone ? matches.slice(0, peopleLimit) : people;

    return (
        <div className="co-people" style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {phone && <>
                <nav className="co-local-tabs" aria-label="People views">{[['people', 'People'], ['seats', `Open seats (${seatList.length})`], ['folders', 'Welcome folders']].map(([id, label]) => <button key={id} type="button" aria-current={peopleView === id ? 'page' : undefined} onClick={() => setPeopleView(id)}>{label}</button>)}</nav>
                {peopleView === 'people' && <div className="co-people-controls"><label>Find a person or league<input type="search" value={query} onChange={e => { setQuery(e.target.value); setPeopleLimit(8); }} /></label><div className="co-local-tabs"><button type="button" aria-pressed={needsOnly} onClick={() => { setNeedsOnly(true); setPeopleLimit(8); }}>Needs attention</button><button type="button" aria-pressed={!needsOnly} onClick={() => { setNeedsOnly(false); setPeopleLimit(8); }}>All people ({(people || []).length})</button></div></div>}
            </>}
            <Section phone={phone} peopleView={peopleView} title="The Dave Alarm" meta={people ? people.length + ' member' + (people.length === 1 ? '' : 's') + ' · ' + darkCount + ' dark' : null}>
                <div style={{ color: TEXT, fontSize: 'var(--co-readable-small, 0.76rem)', fontStyle: 'italic', lineHeight: 1.5, marginBottom: '10px' }}>
                    Dark in one league means bored. Dark in all of them means life happened. Different conversations.
                </div>
                {!people || !people.length ? (
                    <div style={{ color: TEXT, fontSize: 'var(--co-readable-body, 0.78rem)' }}>The radar hasn't swept yet — it lights up once your commissioned leagues sync.</div>
                ) : shownPeople.map((p, i) => {
                    const chip = chipFor(p);
                    const isDark = p.status === 'DARK_ALL' || p.status === 'DARK_ONE';
                    if (phone) return <details className="co-person" key={p.userId}>
                        <summary><strong>{p.name}{p.isMe ? ' (you)' : ''}</strong><span style={{ color: chip.color }}>{chip.label}</span><small>{(p.teams || []).length} league{(p.teams || []).length === 1 ? '' : 's'} · View details</small></summary>
                        <div className="co-person-details">{(p.teams || []).map(t => <p key={t.leagueId + ':' + t.rosterId}><strong>{t.leagueName}</strong><span>{sigTitle(t).replace(t.leagueName + ': ', '')}</span></p>)}
                            {isDark && p.checkin ? <><blockquote>{p.checkin}</blockquote>{copyButton('checkin:' + p.userId, p.checkin, 'Copy check-in')}</> : null}
                        </div>
                    </details>;
                    return (
                        <div key={p.userId} style={{ padding: '9px 0', borderBottom: i === people.length - 1 ? 'none' : `1px solid ${LINE}` }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                <span style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 'var(--co-readable-body, 0.82rem)', color: TEXT }}>{p.name}{p.isMe ? ' (you)' : ''}</span>
                                <span style={{ ...mono, fontSize: 'var(--co-readable-small, 0.62rem)', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: chip.color, border: '1px solid ' + chip.border, borderRadius: 'var(--card-radius-xs, 5px)', padding: '2px 7px', whiteSpace: 'nowrap' }}>{chip.label}</span>
                            </div>
                            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginTop: '5px' }}>
                                {(p.teams || []).map(t => (
                                    <span key={t.leagueId + ':' + t.rosterId} title={sigTitle(t)} style={{ ...mono, display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: 'var(--co-readable-small, 0.7rem)', color: TEXT, cursor: 'default' }}>
                                        <i style={{ width: '7px', height: '7px', borderRadius: '50%', background: dotColor(t.status), display: 'inline-block', flexShrink: 0 }} />
                                        {t.leagueName}
                                    </span>
                                ))}
                            </div>
                            {isDark && p.checkin ? (
                                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', marginTop: '8px' }}>
                                    <Quote>“{p.checkin}”</Quote>
                                    {copyButton('checkin:' + p.userId, p.checkin)}
                                </div>
                            ) : null}
                        </div>
                    );
                })}
                {phone && people?.length > 0 && !matches.length && <p role="status">{query.trim() ? 'No people match this search.' : 'Nobody needs attention right now.'} <button type="button" onClick={() => { setQuery(''); setNeedsOnly(false); }}>View all people</button></p>}
                {phone && matches.length > peopleLimit && <button className="co-more" type="button" onClick={() => setPeopleLimit(n => n + 8)}>Show more people · {matches.length - peopleLimit} remaining</button>}
            </Section>

            <Section phone={phone} peopleView={peopleView} title="Open Seats + The Bench" meta={seatList.length ? seatList.length + ' open seat' + (seatList.length === 1 ? '' : 's') : null}>
                {seats == null ? (
                    // No graph yet ≠ no vacancies — the green all-clear would be a lie here.
                    <div style={{ color: TEXT, fontSize: 'var(--co-readable-body, 0.78rem)' }}>The seat scan hasn't run yet — it fills in with the member graph.</div>
                ) : seatList.length === 0 ? (
                    <div style={{ background: 'rgba(46,204,113,0.08)', border: '1px solid rgba(46,204,113,0.3)', borderRadius: 'var(--card-radius-sm, 8px)', padding: '9px 12px', color: GREEN, fontSize: 'var(--co-readable-body, 0.78rem)' }}>
                        Every seat is filled.
                    </div>
                ) : seatList.map((seat, i) => {
                    // benches/prospectuses are parallel arrays to seats — a hole
                    // (engine not run for that seat) gets an honest blank, not a crash.
                    const bench = Array.isArray(benches?.[i]) ? benches[i] : [];
                    const pros = prospectuses?.[i];
                    return (
                        <div key={seat.leagueId + ':' + seat.rosterId} style={{ background: 'var(--black, #121217)', border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '10px 12px', marginBottom: i === seatList.length - 1 ? 0 : '10px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '7px' }}>
                                <span style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 'var(--co-readable-body, 0.82rem)', color: TEXT }}>{seat.leagueName}</span>
                                <span style={{ ...mono, fontSize: 'var(--co-readable-small, 0.62rem)', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: TEXT, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-xs, 5px)', padding: '2px 7px' }}>
                                    {seat.reason === 'owner_left' ? 'Owner left' : 'Unowned'}
                                </span>
                            </div>
                            {bench.length === 0 ? (
                                <div style={{ color: TEXT, fontSize: 'var(--co-readable-small, 0.76rem)' }}>No recruits scored for this seat yet.</div>
                            ) : bench.map((c, ci) => (
                                <div key={c.userId} style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', padding: '5px 0', borderBottom: ci === bench.length - 1 ? 'none' : `1px solid ${LINE}` }}>
                                    <span style={{ fontFamily: 'var(--font-body)', fontWeight: 600, fontSize: 'var(--co-readable-body, 0.78rem)', color: TEXT }}>{c.name}</span>
                                    <span style={{ ...mono, fontSize: 'var(--co-readable-small, 0.68rem)', color: TEXT }}>fit {c.score}</span>
                                    {(c.reasons || []).map((r, ri) => (
                                        <span key={ri} style={{ fontSize: 'var(--co-readable-small, 0.62rem)', color: MUTED, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-xs, 5px)', padding: '1px 6px' }}>{r}</span>
                                    ))}
                                </div>
                            ))}
                            {pros && pros.pitch ? (
                                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', marginTop: '8px' }}>
                                    <Quote>{pros.pitch}</Quote>
                                    {copyButton('pitch:' + seat.leagueId + ':' + seat.rosterId, pros.pitch, 'Copy pitch')}
                                </div>
                            ) : null}
                        </div>
                    );
                })}
            </Section>

            <Section phone={phone} peopleView={peopleView} title="Day One Folder" meta={folderList.length ? folderList.length + ' drafted' : null}>
                {folderList.length === 0 ? (
                    <div style={{ color: TEXT, fontSize: 'var(--co-readable-body, 0.78rem)' }}>Generates once a seat has a shortlist to draft one for.</div>
                ) : folderList.map((f, fi) => {
                    const sections = Array.isArray(f?.sections) ? f.sections : [];
                    const copyAll = sections.map(s => (s.title || '').toUpperCase() + '\n' + (s.body || '')).join('\n\n');
                    return (
                        <div key={fi} style={{ background: 'var(--black, #121217)', border: `1px solid ${LINE}`, borderTop: `2px solid ${GOLD}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '12px 14px', marginBottom: fi === folderList.length - 1 ? 0 : '10px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '9px' }}>
                                <span style={{ ...microHdr, color: GOLD }}>Day One Folder{f.leagueName ? ' — ' + f.leagueName : ''}</span>
                                {copyButton('folder:' + fi, copyAll, 'Copy all')}
                            </div>
                            {/* Nobody has accepted anything — Sleeper only tells us a
                                seat is EMPTY, never that a recruit said yes. Say whose
                                name is in the welcome and that it is a draft, so this
                                is never sent out as a done deal. */}
                            <div style={{ fontSize: 'var(--text-micro)', color: MUTED, marginBottom: '9px', lineHeight: 1.5 }}>
                                Draft — written for {f.recruitName || 'the top shortlist candidate'}. Swap the name before you send it.
                            </div>
                            {sections.length === 0 ? (
                                <div style={{ color: TEXT, fontSize: 'var(--co-readable-small, 0.76rem)' }}>This folder came back empty — regenerate it from the seat.</div>
                            ) : sections.map((s, si) => (
                                <div key={si} style={{ marginBottom: si === sections.length - 1 ? 0 : '10px' }}>
                                    <div style={{ ...microHdr, marginBottom: '3px' }}>{s.title}</div>
                                    {/* pre-wrap: folder bodies carry deliberate line breaks (rules lists, 90-day plan) */}
                                    <div style={{ fontSize: 'var(--co-readable-body, 0.78rem)', color: '#C9C9D2', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>{s.body}</div>
                                </div>
                            ))}
                        </div>
                    );
                })}
            </Section>
        </div>
    );
}

window.WrCommishPeoplePanel = WrCommishPeoplePanel;

// A stable component keeps the focused copy button mounted while its async
// outcome arrives. aria-disabled prevents repeat actions without moving focus.
function WrCommishPeopleCopyButton({ copyKey, text, label, copied, pending, busy, error, onCopy }) {
    const errorId = 'wr-people-copy-error-' + encodeURIComponent(copyKey);
    return (
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '5px', flexShrink: 0, alignSelf: 'flex-start', maxWidth: '45%' }}>
            <button type="button" data-testid="people-copy-button" data-copy-key={copyKey}
                aria-disabled={!!busy} aria-busy={!!pending} aria-describedby={error ? errorId : undefined} aria-live="polite"
                onClick={() => busy ? false : onCopy(copyKey, text)}
                style={{ minWidth: '44px', minHeight: '44px', maxWidth: '100%', padding: '9px 10px', background: 'transparent', color: 'var(--gold, #d4af37)', border: '1px solid rgba(212,175,55,0.5)', borderRadius: 'var(--card-radius-xs, 5px)', font: '700 var(--co-readable-small, 0.7rem) var(--font-mono, monospace)', letterSpacing: '0.05em', textTransform: 'uppercase', whiteSpace: 'normal', overflowWrap: 'anywhere', cursor: busy ? 'wait' : 'pointer' }}>
                {pending ? 'Copying…' : copied ? 'Copied' : (label || 'Copy')}
            </button>
            {error && <span id={errorId} role="alert" style={{ maxWidth: '140px', color: 'var(--text-muted, #8D887E)', fontSize: 'var(--co-readable-small, 0.7rem)', lineHeight: 1.45 }}>{error}</span>}
        </div>
    );
}

function WrCommishPeopleSection({ title, meta, children, phone, peopleView }) {
    const PANEL = 'var(--panel, #15151b)', LINE = 'var(--ov-4, rgba(255,255,255,0.08))', TEXT = 'var(--text, #e8e8ea)';
    const microHdr = { font: '600 var(--text-micro, var(--co-readable-small, 0.6875rem)) var(--font-mono, monospace)', color: 'var(--text-muted, #8D887E)' };
    return phone && ({ 'The Dave Alarm': 'people', 'Open Seats + The Bench': 'seats', 'Day One Folder': 'folders' }[title] !== peopleView) ? null : (
        <div style={{ background: PANEL, border: `1px solid ${LINE}`, borderRadius: 'var(--card-radius-sm, 8px)', padding: '14px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                <h2 className="co-section-title">{title}</h2>
                {meta ? <span style={{ ...microHdr, textTransform: 'none', letterSpacing: 0 }}>{meta}</span> : null}
            </div>
            {children}
        </div>
    );
}
