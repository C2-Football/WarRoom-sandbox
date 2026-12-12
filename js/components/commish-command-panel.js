// ══════════════════════════════════════════════════════════════════
// js/components/commish-command-panel.js — window.WrCommishCommandPanel
//
// The operations desk presents the open task queue, managed-league health,
// the league-by-domain matrix and links to individual workspaces. The office
// owns data loading, permissions and mutations. This component receives the
// prepared evidence plus callbacks for routing and task selection.
// Narrow layouts use horizontally scrollable matrix columns and task cards.

function WrCommishCommandPanel({ queue, kpis, grid, desks, onOpenHub, onFilter, filter, phone, narrowGrid, onSelectItem, onEnterLeague, returnLeagueId }) {
    // ── The ladder ───────────────────────────────────────────────────
    const SURF = 'var(--co-surface, #121217)';
    const SURF2 = 'var(--co-surface-2, #1B1B22)';
    const SURF3 = 'var(--co-surface-3, #17171D)';
    const WELL = 'var(--co-well, #0F0F14)';
    const LINE = 'var(--co-line, #27262E)';
    const LINE_SOFT = 'var(--co-line-soft, #201F27)';
    const ACCENT = 'var(--co-accent, #5DADE2)';
    const ACCENT_FILL = 'var(--co-accent-fill, #12212B)';
    const ACCENT_LINE = 'var(--co-accent-line, #2B4B63)';
    const FILL_BAD = 'var(--co-fill-bad, #2A1512)';
    const FILL_WARN = 'var(--co-fill-warn, #2A2010)';
    const FILL_GOOD = 'var(--co-fill-good, #14281C)';
    const WHITE = 'var(--white, #F5F2EA)';
    const SILVER = 'var(--silver, #BDB8AD)';
    const GOLD = 'var(--gold, #D4AF37)';
    const GOOD = 'var(--good, #2ECC71)';
    const WARN = 'var(--warn, #F0A500)';
    const BAD = 'var(--bad, #E74C3C)';
    const MUTED = 'var(--co-muted, #A3ABB8)';   // the third text tier; --text-muted is a lie (= --silver)
    const DIM = 'var(--co-muted, #A3ABB8)';     // "nothing here" — quieter than muted, still legible
    const MONO = 'var(--font-mono, "JetBrains Mono", monospace)';
    const BODY = 'var(--font-body, "DM Sans", sans-serif)';
    const HEAD = 'var(--font-title, "Rajdhani", sans-serif)';

    // ── The six roles ────────────────────────────────────────────────
    // font shorthand first, longhands after — React assigns in key order, so
    // fontVariantNumeric survives the shorthand reset.
    const T = {
        display: { font: '600 2rem/1 ' + MONO, fontVariantNumeric: 'tabular-nums', letterSpacing: '-0.02em', color: WHITE },
        metric: { font: '600 1.5rem/1 ' + MONO, fontVariantNumeric: 'tabular-nums', color: WHITE },
        metricSm: { font: '600 0.875rem/1 ' + MONO, fontVariantNumeric: 'tabular-nums', color: WHITE },
        title: { font: '600 1.0625rem/1.3 ' + HEAD, letterSpacing: '-0.015em', color: WHITE },
        subject: { font: '600 0.875rem/1.3 ' + BODY, color: WHITE },
        body: { font: '400 var(--co-readable-small, 0.8125rem)/1.55 ' + BODY, maxWidth: '68ch', color: WHITE },
        label: { font: '500 var(--co-readable-small, 0.75rem)/1.4 ' + BODY, color: MUTED },
        chip: { font: '600 var(--co-readable-small, 0.6875rem)/1.3 ' + BODY },
        lede: { font: '400 0.9375rem/1.5 ' + BODY, color: WHITE },
    };
    const ell = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
    const bare = { background: 'transparent', border: 'none', padding: 0, margin: 0, cursor: 'pointer', textAlign: 'left', font: 'inherit', color: 'inherit' };

    // ── Props, defensively ───────────────────────────────────────────
    const q = queue || {};
    const items = Array.isArray(q.items) ? q.items : [];
    const counts = q.counts || { now: 0, soon: 0, backlog: 0 };
    const K = kpis || {};
    const G = grid || {};
    const gLeagues = Array.isArray(G.leagues) ? G.leagues : [];
    const gDomains = Array.isArray(G.domains) ? G.domains : [];
    const cellOf = typeof G.cell === 'function' ? G.cell : () => null;
    const deskList = Array.isArray(desks) ? desks : [];
    const f = filter || {};

    const [hovRow, setHovRow] = React.useState(null);
    const [hovCol, setHovCol] = React.useState(null);
    const [hovDesk, setHovDesk] = React.useState(null);
    const [hovAct, setHovAct] = React.useState(null);
    const gridRef = React.useRef(null);

    const openHub = (hub, leagueId, extra) => {
        if (typeof onOpenHub !== 'function' || !hub) return;
        const scope = leagueId && typeof leagueId === 'object' ? leagueId : { leagueId };
        onOpenHub(hub, Object.assign({}, scope, { leagueId: scope.leagueId == null ? null : String(scope.leagueId) }, extra || {}));
    };
    // Always emits the full shape so the container never has to merge.
    const emit = (patch) => {
        if (typeof onFilter !== 'function') return;
        onFilter(Object.assign({ tier: f.tier || null, leagueId: f.leagueId || null, domain: f.domain || null }, patch));
    };
    const clearFilter = () => emit({ tier: null, leagueId: null, domain: null });

    const sevColor = (s) => {
        const k = String(s || '').toUpperCase();
        if (k === 'NOW' || k === 'BAD' || k === 'CRITICAL') return BAD;
        if (k === 'SOON' || k === 'WARN' || k === 'WARNING') return WARN;
        if (k === 'BACKLOG' || k === 'INFO') return SILVER;
        if (k === 'CLEAR' || k === 'GOOD' || k === 'OK') return GOOD;
        return LINE;
    };

    // The container may hand back a pre-filtered queue or the whole thing;
    // re-applying the same predicate is idempotent either way.
    const visible = items.filter(it => {
        if (f.tier && it.tier !== f.tier) return false;
        if (f.domain && it.domain !== f.domain) return false;
        if (f.leagueId && !(it.leagueIds || []).map(String).includes(String(f.leagueId))) return false;
        return true;
    });

    if (!queue && !kpis && !grid && !desks) {
        return (
            <div style={{ background: SURF, border: '1px solid ' + LINE, borderRadius: 'var(--card-radius, 10px)', padding: '16px' }}>
                <div style={T.body}>Loading your league overview…</div>
            </div>
        );
    }

    // ══ BAND 1 — THE READ ═════════════════════════════════════════════
    // NOTE — every piece below is a plain render FUNCTION, not a component
    // declared in the render body. A component defined inline gets a fresh
    // function identity on every render, so React tears down and rebuilds its
    // DOM node each time; with hover state driving those re-renders, the node
    // under the cursor is destroyed mid-hover and the enter/leave pair can
    // thrash. Returning elements directly keeps the host node stable.
    const nextDate = K.nextDate;
    const readinessKnown = gLeagues.filter(league => Number.isFinite(league.pct));
    const readinessAverage = readinessKnown.length ? Math.round(readinessKnown.reduce((sum, league) => sum + league.pct, 0) / readinessKnown.length) : null;
    const upcoming = Array.isArray(K.upcoming) ? K.upcoming : [];
    const showMatrix = () => {
        const grid = gridRef.current;
        if (!grid) return;
        const disclosure = grid.closest('details');
        if (disclosure) disclosure.open = true;
        grid.focus();
        grid.scrollIntoView({ block: 'start' });
    };
    const health = (
        <section className="co-health-panel" aria-label="League health">
            <header className="co-panel-heading"><h2>League health</h2><button type="button" onClick={showMatrix}>Compare leagues <span aria-hidden="true">↗</span></button></header>
            <div className="co-health-counts">
                <div><strong>{K.leagues ?? '—'}</strong><span>Managed leagues</span></div>
                <div><strong>{K.humans ?? '—'}</strong><span>Managers</span></div>
                <button type="button" onClick={() => openHub('people', null)}><strong>{K.openSeats ?? '—'}</strong><span>Open seats ↗</span></button>
            </div>
            {Number.isFinite(K.crossover) && K.crossover > 0 ? <p className="co-health-overlap">{K.crossover} manager{K.crossover === 1 ? '' : 's'} in multiple leagues</p> : null}
            <div className="co-health-sections"><section>
            <div className="co-readiness-head"><h3>Season readiness{readinessAverage != null && <small> · {readinessAverage}% avg.</small>}</h3><button type="button" onClick={() => openHub('genesis', null)}>Setup ↗</button></div>
            {gLeagues.length ? <ul className="co-readiness-list">{gLeagues.map(league => <li key={league.leagueId}>
                <button type="button" onClick={() => openHub('genesis', league.leagueId)} aria-label={'Season setup for ' + league.name}>
                    <span>{league.name}</span><strong>{Number.isFinite(league.pct) ? league.pct + '%' : '—'}</strong>
                    {Number.isFinite(league.pct) && <progress aria-label={league.name + ' readiness'} max="100" value={league.pct} />}
                </button>
            </li>)}</ul> : <p className="co-health-overlap">No leagues selected for this overview.</p>}
            {gLeagues.length > 0 && !readinessKnown.length ? <p className="co-health-overlap">Readiness data is unavailable.</p> : null}
            </section><section>
            <div className="co-readiness-head"><h3>Next date</h3><button type="button" onClick={() => openHub('ops', null)}>Calendar ↗</button></div>
            {nextDate ? <div className="co-next-date"><strong>{nextDate.label}</strong><span>{nextDate.sub}</span></div> : <p className="co-no-date">No upcoming date scheduled.</p>}
            {upcoming.length > 0 && <ul className="co-upcoming">{upcoming.map((event, index) => <li key={index}><strong>{event.label}</strong><span>{event.leagueName} · {event.type}</span></li>)}</ul>}
            </section></div>
        </section>
    );

    // ══ BAND 2 — NEEDS YOU ════════════════════════════════════════════
    const TIERS = ['NOW', 'SOON', 'BACKLOG'];
    const tierCount = (t) => t === 'NOW' ? (counts.now || 0) : t === 'SOON' ? (counts.soon || 0) : (counts.backlog || 0);

    const renderAllPriorities = () => (
        <button type="button" aria-pressed={!f.tier} onClick={() => emit({ tier: null })}
            style={{
                ...bare, display: 'flex', alignItems: 'center', gap: '8px',
                background: !f.tier ? ACCENT_FILL : SURF2,
                border: '1px solid ' + (!f.tier ? ACCENT : LINE), borderRadius: 'var(--card-radius-xs, 5px)',
                padding: '0 8px', height: phone ? '44px' : '36px',
            }}>
            <span style={{ ...T.metricSm, color: !f.tier ? ACCENT : SILVER }}>{items.length}</span>
            <span style={{ ...T.chip, color: MUTED }}>All</span>
        </button>
    );

    const renderPill = (t) => {
        const on = f.tier === t;
        return (
            <button type="button" key={t} aria-pressed={on} onClick={() => emit({ tier: on ? null : t })}
                style={{
                    ...bare, display: 'flex', alignItems: 'center', gap: '8px',
                    background: on ? ACCENT_FILL : SURF2,
                    border: '1px solid ' + (on ? ACCENT : LINE), borderRadius: 'var(--card-radius-xs, 5px)',
                    padding: '0 8px', height: phone ? '44px' : '36px',
                }}>
                <span style={{ ...T.metricSm, color: sevColor(t) }}>{tierCount(t)}</span>
                <span style={{ ...T.chip, color: MUTED }}>{t === 'NOW' ? 'Now' : t === 'SOON' ? 'Soon' : 'Later'}</span>
            </button>
        );
    };
    const renderLeagueChip = ({ id, tag, active, onClick }) => (
        <button type="button" key={id} aria-pressed={active} onClick={onClick}
            style={{
                ...bare, background: active ? ACCENT_FILL : SURF2,
                border: '1px solid ' + (active ? ACCENT : LINE), borderRadius: 'var(--card-radius-xs, 5px)',
                padding: '0 8px', height: phone ? '44px' : '36px',
                ...T.chip, color: active ? ACCENT : SILVER,
                display: 'inline-flex', alignItems: 'center',
            }}>{tag}</button>
    );

    const whereChips = (it) => {
        const tags = (it.leagueTags && it.leagueTags.length ? it.leagueTags : (it.leagueNames || [])).map(s => String(s).slice(0, 3).toUpperCase());
        const shown = tags.slice(0, 2), rest = tags.length - shown.length;
        return (
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'nowrap', overflow: 'hidden' }}>
                {shown.map((t, i) => (
                    <span key={i} style={{ ...T.chip, color: WHITE, background: SURF2, border: '1px solid ' + LINE, borderRadius: 'var(--card-radius-xs, 5px)', padding: '4px 4px' }}>{t}</span>
                ))}
                {rest > 0 ? <span style={{ ...T.chip, color: MUTED }}>+{rest}</span> : null}
            </div>
        );
    };
    const renderAction = (it, full) => {
        // Never invent a verb — an item with no action gets an empty grid cell.
        if (!it.action || !it.action.label) return full ? null : <span />;
        const hov = hovAct === it.id;
        return (
            <button type="button"
                onClick={(e) => { e.stopPropagation(); openHub(it.hub, { leagueId: (it.leagueIds || [])[0] || null, action: it.action.kind || null }); }}
                onMouseEnter={() => setHovAct(it.id)} onMouseLeave={() => setHovAct(null)}
                style={{
                    ...bare, background: hov ? ACCENT_FILL : 'transparent', border: '1px solid ' + ACCENT_LINE, borderRadius: 'var(--card-radius-sm, 8px)',
                    color: ACCENT, ...T.chip, height: full ? '44px' : '28px', width: full ? '100%' : 'auto',
                    padding: '0 10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                }}>{it.action.label}</button>
        );
    };

    const ROW_COLS = '3px 60px minmax(0,1fr) 120px 92px 112px 20px';
    const renderRow = (it, last) => {
        const sc = sevColor(it.tier);
        const hov = hovRow === it.id;
        const mv = it.metric || {};
        const common = {
            cursor: 'pointer',
            background: hov ? SURF3 : 'transparent',
            outline: hov ? '1px solid ' + ACCENT : 'none', outlineOffset: '-1px',
            borderBottom: last ? 'none' : '1px solid ' + LINE_SOFT,
        };
        // The row opens the action drawer — that is where mark-done / skip /
        // hide live, and the drawer still offers the deep-link as its primary
        // button. The verb button beside it keeps navigating directly.
        const onRow = () => {
            if (typeof onSelectItem === 'function') { onSelectItem(it); return; }
            openHub(it.hub, { leagueId: (it.leagueIds || [])[0] || null });
        };
        const hoverProps = { onMouseEnter: () => setHovRow(it.id), onMouseLeave: () => setHovRow(null), onClick: onRow };
        const reviewTask = event => { event.stopPropagation(); onRow(); };

        // The desktop columns need nearly 500px before the headline gets any
        // space. A tablet with the office sidebar has less room than that.
        if (phone || narrowGrid) {
            return (
                <div key={it.id} data-testid="commish-task-row" data-task-id={it.id} data-layout="card" {...hoverProps} style={{ ...common, display: 'flex', minHeight: '96px', boxSizing: 'border-box' }}>
                    <div style={{ width: '3px', background: sc, flex: '0 0 3px' }} />
                    <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px 12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', minWidth: 0 }}>
                                <span style={{ ...T.chip, color: sc }}>{it.tier}</span>
                                {mv.value != null ? (
                                    <span style={{ ...T.metricSm, color: mv.breach ? sc : WHITE }}>
                                        {mv.value}
                                        {mv.unit ? <span style={{ ...T.label, marginLeft: '4px' }}>{mv.unit}</span> : null}
                                    </span>
                                ) : null}
                            </div>
                            {whereChips(it)}
                        </div>
                        <button type="button" aria-label={'Review ' + it.headline} title={it.headline || ''} onClick={reviewTask} style={{ ...bare, ...T.subject, width: '100%', minWidth: 0, minHeight: '44px', boxSizing: 'border-box', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', overflowWrap: 'break-word' }}>{it.headline}</button>
                        {it.detail ? <p className="co-task-evidence">{it.detail}</p> : null}
                        {(it.tier === 'NOW' || it.tier === 'SOON') ? renderAction(it, true) : null}
                    </div>
                </div>
            );
        }

        return (
            <div key={it.id} data-testid="commish-task-row" data-task-id={it.id} data-layout="table" {...hoverProps} style={{ ...common, display: 'grid', gridTemplateColumns: ROW_COLS, alignItems: 'center', gap: '12px', padding: '10px 14px 10px 0' }}>
                {/* negative margins pull the rail through the row's own padding so
                    it reads as a full-height severity edge, not a dash */}
                <div style={{ alignSelf: 'stretch', margin: '-10px 0', background: sc }} />
                <div style={{ textAlign: 'center' }}>
                    <div style={{ ...T.chip, color: sc }}>{it.tier}</div>
                    <div style={{ ...T.label, marginTop: '4px' }}>{Math.round(Number(it.score) || 0)}</div>
                </div>
                <div style={{ minWidth: 0 }}>
                    {it.kicker ? <div style={{ ...T.label, marginBottom: '4px' }}>{it.kicker}</div> : null}
                    <button type="button" aria-label={'Review ' + it.headline} onClick={reviewTask} style={{ ...bare, ...T.subject, ...ell, maxWidth: '100%' }} title={it.headline || ''}>{it.headline}</button>
                    {it.detail ? <div style={{ ...T.body, fontSize: 'var(--co-readable-small, 0.75rem)', color: MUTED, maxWidth: 'none', marginTop: '4px', ...ell }} title={it.detail}>{it.detail}</div> : null}
                </div>
                {whereChips(it)}
                <div>
                    {mv.value != null ? <div style={{ ...T.metricSm, color: mv.breach ? sc : WHITE }}>{mv.value}</div> : <div style={{ ...T.metricSm, color: DIM }}>—</div>}
                    {mv.unit ? <div style={{ ...T.label, marginTop: '4px' }}>{mv.unit}</div> : null}
                </div>
                {renderAction(it, false)}
                <div style={{ ...T.metricSm, color: MUTED, textAlign: 'center' }}>›</div>
            </div>
        );
    };

    const groups = TIERS.map(t => ({ tier: t, rows: visible.filter(it => it.tier === t) })).filter(g => g.rows.length);
    const filtered = !!(f.tier || f.leagueId || f.domain);

    const band2 = (
        <section className="co-task-inbox" aria-labelledby="co-inbox-title">
            <header className="co-inbox-heading"><div>
                <h2 id="co-inbox-title">Operations desk</h2>
                <p>{q.diagnosis || (items.length ? 'Open tasks across your managed leagues.' : 'No open league issues.')}</p>
            </div><span className="co-inbox-count">{items.length} open</span></header>
            <div className="co-inbox-filters">
                    <div className="co-priority-filters" role="group" aria-label="Filter by priority">
                        <span className="co-filter-label">Priority</span>
                        {TIERS.map(t => renderPill(t))}
                        {renderAllPriorities()}
                    </div>
                    <div className="co-league-filters" role="group" aria-label="Filter by league">
                        {gLeagues.length > 3 ? <label className="co-league-select">League<select value={f.leagueId || ''} onChange={event => emit({ leagueId: event.target.value || null })}>
                            <option value="">All managed leagues</option>{gLeagues.map(l => <option key={l.leagueId} value={l.leagueId}>{l.name || l.tag}</option>)}
                        </select></label> : <React.Fragment>
                        <span className="co-filter-label">League</span>
                        {renderLeagueChip({ id: '__all', tag: 'All', active: !f.leagueId, onClick: () => emit({ leagueId: null }) })}
                        {gLeagues.map(l => renderLeagueChip({
                            id: l.leagueId, tag: l.name || l.tag,
                            active: String(f.leagueId || '') === String(l.leagueId),
                            onClick: () => emit({ leagueId: String(f.leagueId || '') === String(l.leagueId) ? null : l.leagueId }),
                        }))}
                        </React.Fragment>}
                    </div>
            </div>
            <div style={{ background: SURF, border: '1px solid ' + LINE, borderRadius: 'var(--card-radius, 10px)', overflow: 'hidden', minHeight: '0' }}>
                {groups.length ? groups.map(g => (
                    <React.Fragment key={g.tier}>
                        <div style={{ height: '28px', display: 'flex', alignItems: 'center', padding: '0 14px', background: WELL, borderBottom: '1px solid ' + LINE, ...T.label }}>
                            {g.tier === 'NOW' ? 'Now' : g.tier === 'SOON' ? 'Soon' : 'Later'} · {g.rows.length} item{g.rows.length === 1 ? '' : 's'}
                        </div>
                        {g.rows.map((it, i) => renderRow(it, i === g.rows.length - 1))}
                    </React.Fragment>
                )) : (
                    <div style={{ height: '120px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', padding: '0 16px', textAlign: 'center' }}>
                        {filtered && items.length ? (
                            <React.Fragment>
                                <div style={{ ...T.metric, color: WHITE }}>{f.tier === 'NOW' && !f.leagueId && !f.domain ? 'No urgent tasks' : 'No matching tasks'}</div>
                                {!f.leagueId && !f.domain && f.tier === 'NOW' && counts.soon > 0
                                    ? <button type="button" className="co-clear-inbox" onClick={() => emit({ tier: 'SOON' })}>Review {counts.soon} upcoming {counts.soon === 1 ? 'task' : 'tasks'} →</button>
                                    : <button type="button" className="co-clear-inbox" onClick={clearFilter}>Show all {items.length} open {items.length === 1 ? 'task' : 'tasks'} →</button>}
                            </React.Fragment>
                        ) : (
                            <React.Fragment>
                                <div style={{ ...T.metric, color: GOOD }}>You’re up to date</div>
                                <div style={{ ...T.body, textAlign: 'center' }}>No open tasks in your latest league data.</div>
                            </React.Fragment>
                        )}
                    </div>
                )}
            </div>
        </section>
    );

    // ══ BAND 3 — THE GRID ═════════════════════════════════════════════
    // Solid tints only — a translucent wash over 28 cells is how a grid turns
    // to mud. Each state owns one pre-blended hex.
    const CELL = {
        NOW: { bg: FILL_BAD, fg: BAD },
        SOON: { bg: FILL_WARN, fg: WARN },
        BACKLOG: { bg: SURF2, fg: SILVER },
        CLEAR: { bg: SURF, fg: DIM },
        NOT_YET: { bg: SURF, fg: DIM },
    };
    // Fluid columns need real desktop width; below that the eight domain
    // headers squeeze under ~40px and wrap one letter per line. Narrow
    // viewports (phone AND portrait tablet) get fixed columns that scroll.
    const gNarrow = narrowGrid != null ? !!narrowGrid : !!phone;
    // The office's desktop navigation starts at 1024px. Its sidebar still
    // leaves too little room for eight matrix headings at that width; this
    // breakpoint affects only the matrix, not task rows or desk density.
    const matrixNarrow = gNarrow || (window.innerWidth > 0 && window.innerWidth < 1200);
    const gridCols = matrixNarrow
        ? '140px repeat(' + (gDomains.length || 7) + ', 112px)'
        : '190px repeat(' + (gDomains.length || 7) + ', minmax(0,1fr))';
    const stickyCell = matrixNarrow ? { position: 'sticky', left: 0, zIndex: 1, background: SURF } : null;
    const revealMatrixFocus = event => {
        const target = event.target;
        const scroller = event.currentTarget;
        if (!matrixNarrow || !target.matches?.('[data-commish-matrix-cell]:focus-visible')) return;
        // Native focus scrolling can stop once a cell is partly visible,
        // including the part behind the pinned league. Check after that
        // scroll and reveal only the still-focused keyboard control.
        window.requestAnimationFrame(() => {
            if (document.activeElement !== target || !target.matches(':focus-visible')) return;
            const viewport = scroller.getBoundingClientRect();
            const cell = target.getBoundingClientRect();
            if (cell.left < viewport.left + 144 || cell.right > viewport.right) {
                target.scrollIntoView({ block: 'nearest', inline: 'end', behavior: 'instant' });
            }
        });
    };

    const band3 = (
        <section className="co-league-matrix" ref={gridRef} tabIndex={-1}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                <h2>Across your leagues</h2>
                <span style={T.label}>Select a count to filter tasks, or a heading to open its workspace.</span>
            </div>
            {matrixNarrow ? <div data-testid="commish-league-grid-scroll-hint" style={{ ...T.label, marginBottom: '8px' }}>Scroll sideways for all {gDomains.length} workspaces. League names stay in view.</div> : null}
            <div data-testid="commish-league-grid-scroll" role={matrixNarrow ? 'region' : undefined}
                aria-label={matrixNarrow ? 'Workspaces across your leagues' : undefined} tabIndex={matrixNarrow ? 0 : undefined}
                onFocusCapture={revealMatrixFocus}
                style={matrixNarrow ? { overflowX: 'auto', WebkitOverflowScrolling: 'touch', scrollPaddingInlineStart: '144px' } : null}>
                <div style={{ display: 'grid', gridTemplateColumns: gridCols, gap: '4px', minWidth: matrixNarrow ? 'min-content' : undefined }}>
                    <div style={{ ...(stickyCell || {}) }} />
                    {gDomains.map(d => (
                        <button type="button" key={d.key} data-commish-matrix-cell="" onClick={() => openHub(d.hub, null)}
                            onMouseEnter={() => setHovCol(d.key)} onMouseLeave={() => setHovCol(null)}
                            style={{
                                ...bare, ...T.label, lineHeight: 1.2, textAlign: 'center', alignSelf: 'end',
                                padding: matrixNarrow ? '8px 6px' : '0 2px 8px', minHeight: matrixNarrow ? '44px' : undefined,
                                whiteSpace: 'normal', wordBreak: matrixNarrow ? 'normal' : 'break-word', overflowWrap: matrixNarrow ? 'normal' : undefined,
                                color: hovCol === d.key ? ACCENT : MUTED,
                                textDecoration: hovCol === d.key ? 'underline' : 'none',
                            }}>{d.label}</button>
                    ))}

                    {gLeagues.map(l => (
                        <React.Fragment key={l.leagueId}>
                            <div style={{ minHeight: '64px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '6px', minWidth: 0, padding: '8px 8px 8px 0', ...(stickyCell || {}) }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                    <span style={{ ...T.subject, minWidth: 0, flex: 1, overflowWrap: 'anywhere' }}>{l.name}</span>
                                    {l.openSeats > 0 ? (
                                        <span title={l.openSeats + ' open seat' + (l.openSeats === 1 ? '' : 's')}
                                            style={{ ...T.chip, color: BAD, background: FILL_BAD, borderRadius: 'var(--card-radius-xs, 5px)', padding: '1px 5px', flex: '0 0 auto' }}>
                                            {l.openSeats} open
                                        </span>
                                    ) : null}
                                    {typeof onEnterLeague === 'function' ? (
                                        <button type="button" autoFocus={String(returnLeagueId) === String(l.leagueId)} aria-label={'Open ' + (l.name || 'league')} title={'Open ' + (l.name || 'league')}
                                            onClick={(e) => { e.stopPropagation(); onEnterLeague(l.leagueId); }}
                                            style={{ ...bare, flex: '0 0 auto', marginLeft: 'auto', color: MUTED, cursor: 'pointer', padding: '2px 4px' }}>↗</button>
                                    ) : null}
                                </div>
                                <div style={T.label}>{l.tag} · {l.pct != null ? l.pct + '% ready' : 'Readiness unavailable'}</div>
                            </div>
                            {gDomains.map(d => {
                                const c = cellOf(l.leagueId, d.key) || { n: 0, state: 'CLEAR' };
                                const st = CELL[c.state] || CELL.CLEAR;
                                const sel = String(f.leagueId || '') === String(l.leagueId) && f.domain === d.key;
                                const counted = c.state === 'NOW' || c.state === 'SOON' || c.state === 'BACKLOG';
                                return (
                                    <button type="button" key={d.key} data-commish-matrix-cell=""
                                        onClick={() => emit({ leagueId: sel ? null : l.leagueId, domain: sel ? null : d.key })}
                                        title={l.name + ' · ' + d.label + (counted ? ' · ' + c.n + ' open' : c.state === 'NOT_YET' ? ' · nothing to read until Week 1' : ' · clear')}
                                        style={{
                                            ...bare, height: '100%', minHeight: '64px', width: '100%', boxSizing: 'border-box',
                                            background: st.bg, border: '1px solid ' + LINE, borderRadius: 'var(--card-radius-xs, 5px)',
                                            outline: sel ? '1px solid ' + ACCENT : 'none', outlineOffset: '-1px',
                                            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px',
                                        }}>
                                        <span style={{ ...T.metricSm, color: st.fg }}>{counted ? c.n : c.state === 'NOT_YET' ? '—' : '·'}</span>
                                        {counted ? <span style={{ ...T.chip, color: MUTED }}>open</span> : null}
                                        {c.state === 'NOT_YET' ? <span style={{ ...T.chip, color: MUTED }}>WK 1</span> : null}
                                    </button>
                                );
                            })}
                        </React.Fragment>
                    ))}
                </div>
            </div>
        </section>
    );

    // ══ BAND 4 — THE DESKS ════════════════════════════════════════════
    const DESK_GROUPS = ['OPEN THE SEASON', 'HOLD THE ROOM', 'THE BROADCAST'];
    const byGroup = DESK_GROUPS.map(name => ({ name, cards: deskList.filter(d => d.group === name) })).filter(g => g.cards.length);

    const renderDesk = (d, i, broadcast) => {
        const dormant = !!d.dormant || broadcast;
        const badge = dormant ? null : d.badge;
        const sc = badge && badge.n ? sevColor(badge.severity) : LINE;
        const key = d.hub + ':' + i;
        const hov = hovDesk === key;
        return (
            <div key={key} onClick={() => openHub(d.hub, null)} onMouseEnter={() => setHovDesk(key)} onMouseLeave={() => setHovDesk(null)}
                style={{
                    position: 'relative', height: '96px', boxSizing: 'border-box', cursor: 'pointer',
                    background: hov ? SURF3 : SURF, border: '1px solid ' + (hov ? ACCENT : LINE),
                    borderRadius: 'var(--card-radius-sm, 8px)', padding: '10px 12px',
                    display: 'flex', flexDirection: 'column', gap: '4px', overflow: 'hidden',
                }}>
                <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: '3px', background: dormant ? LINE : sc }} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <span style={{ ...T.label, ...ell }}>{d.name}</span>
                    {badge && badge.n ? (
                        <span style={{
                            ...T.chip, color: sevColor(badge.severity), background: SURF2, borderRadius: 'var(--card-radius-xs, 5px)',
                            minWidth: '18px', height: '18px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: '0 0 auto',
                        }}>{badge.n}</span>
                    ) : null}
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px', minWidth: 0 }}>
                    <span style={{ ...T.metric, color: dormant ? MUTED : (badge && badge.n && d.statBreach ? sevColor(badge.severity) : WHITE), ...ell }}>
                        {dormant ? '—' : (d.stat != null && d.stat !== '' ? d.stat : '—')}
                    </span>
                    {!dormant && d.unit ? <span style={{ ...T.label }}>{d.unit}</span> : null}
                </div>
                <div style={{ ...T.body, fontSize: 'var(--co-readable-small, 0.75rem)', color: MUTED, maxWidth: 'none', ...ell }} title={d.status || ''}>{d.status}</div>
            </div>
        );
    };

    const band4 = (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {byGroup.map(g => {
                const broadcast = g.name === 'THE BROADCAST';
                const open = g.cards.reduce((s, d) => s + ((!d.dormant && !broadcast && d.badge && d.badge.n) || 0), 0);
                return (
                    <div key={g.name}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
                            <span style={T.label}>{g.name}</span>
                            {broadcast ? <span style={{ ...T.chip, color: ACCENT, background: ACCENT_FILL, border: '1px solid ' + ACCENT_LINE, borderRadius: 'var(--card-radius-xs, 5px)', padding: '4px' }}>Wakes wk 1</span> : null}
                            <span style={{ flex: 1, height: '1px', background: LINE }} />
                            <span style={T.label}>{g.cards.length} desk{g.cards.length === 1 ? '' : 's'}{open ? ' · ' + open + ' open' : ''}</span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: gNarrow ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: '12px' }}>
                            {g.cards.map((d, i) => renderDesk(d, i, broadcast))}
                        </div>
                    </div>
                );
            })}
        </div>
    );

    // ══ BAND 5 — the footer ═══════════════════════════════════════════
    // co-label type, but sentence case and lh 1.5: the string is a sentence
    // with punctuation, and uppercasing it at 0.1em tracking makes it shout.
    const band5 = (
        <div style={{ minHeight: '24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '16px', flexWrap: 'wrap' }}>
            <span style={{ ...T.label, textTransform: 'none', lineHeight: 1.5 }}>
                Plans stay in this browser. Apply league changes on Sleeper.
            </span>
            {K.syncedLabel ? <span style={{ ...T.label, textTransform: 'none', lineHeight: 1.5 }}>{K.syncedLabel}</span> : null}
        </div>
    );

    return (
        <div className="co-command">
            <div className="co-operations-layout">{band2}{phone ? <details className="co-disclosure co-mobile-health"><summary>League health &amp; key dates</summary>{health}</details> : health}</div>
            {phone ? <details className="co-disclosure" open={returnLeagueId ? true : undefined}><summary>All leagues &amp; desks</summary>{band3}</details> : band3}
            {band4}
            {band5}
        </div>
    );
}

window.WrCommishCommandPanel = WrCommishCommandPanel;
