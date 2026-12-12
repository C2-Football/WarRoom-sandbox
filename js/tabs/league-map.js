// ══════════════════════════════════════════════════════════════════
// js/tabs/league-map.js — LeagueMapTab: League overview, power rankings,
// competitive tiers, trade targets, draft picks, all-players view
// Extracted from league-detail.js. Props: all required state from LeagueDetail.
// ══════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════
// ReportSubView — Custom report builder (manager, editor, table)
// ══════════════════════════════════════════════════════════════════
// Slice data rows without dropping the group heading for a continued group.
function leagueReportPageRows(rows, page, size = 25) {
  const total = rows.filter(row => !row._groupHeader).length;
  const safePage = Math.min(Math.max(0, page), Math.max(0, Math.ceil(total / size) - 1));
  const start = safePage * size, end = start + size;
  let index = 0, heading = null, lastHeading = null;
  const visible = [];
  rows.forEach(row => {
    if (row._groupHeader) { heading = row; return; }
    if (index >= start && index < end) {
      if (heading && heading !== lastHeading) { visible.push(heading); lastHeading = heading; }
      visible.push(row);
    }
    index++;
  });
  return { rows: visible, total, page: safePage, pages: Math.max(1, Math.ceil(total / size)) };
}

function leaguePickLedgerYears(season, showFuturePicks, verifyProgress, phase) {
  if (showFuturePicks === false) return [season];
  const future = [season + 1, season + 2];
  if (verifyProgress && (!phase || phase === 'complete')) return future;
  return [season, ...future];
}

function leagueMapPosLabel(pos) {
  return window.App?.posLabel?.(pos) || (pos === 'DEF' ? 'D/ST' : pos);
}

// Single entry point for opening a player from ANY ledger on this tab —
// Analytics' All Players list and the Custom Reports table both route here so
// they can't drift into two different cards again. The destination is the
// unified War Room PlayerCard (js/components/player-card.js), the same surface
// Free Agency / Draft / Compare already open. Fallbacks kept for the legacy
// modal in case the card host isn't mounted.
function openLeagueMapPlayerCard(pid, options) {
  if (pid == null || pid === '') return;
  if (window.WR && typeof window.WR.openPlayerCard === 'function') {
    window.WR.openPlayerCard(pid, options || {});
    return;
  }
  if (typeof window.openPlayerModal === 'function') {
    window.openPlayerModal(pid);
    return;
  }
  if (typeof window.openFWPlayerModal === 'function') window.openFWPlayerModal(pid);
}

// Historical trend/delta columns (Custom Reports) now read the shared
// cache/calc helpers in js/shared/stat-catalog.js (App.StatCatalog.
// ensureHistSeason/historicalSeason/trendCalc) — moved there so League
// Central's trending panel shares the same fetched season blobs instead of
// re-downloading them under a second cache.

function ReportSubView({
  runReport, loadSavedReports, saveReportsToStorage, DEFAULT_REPORTS,
  getPlayerColumns, getTeamColumns, getFilterableFields, getFilterOps, getFilterOptionSet, sortBtnStyle,
  analyticsEmbedMode, openTeamContext,
}) {
  const [reportView, setReportView] = React.useState('list'); // 'list' | 'edit' | 'view'
  const [reports, setReports] = React.useState(() => {
    const saved = loadSavedReports();
    return saved || [...DEFAULT_REPORTS];
  });
  const [activeReportId, setActiveReportId] = React.useState(null);
  const [editDraft, setEditDraft] = React.useState(null);
  const [viewResult, setViewResult] = React.useState(null);
  const [viewSort, setViewSort] = React.useState(null);
  const [phoneReportPage, setPhoneReportPage] = React.useState(0);
  const [phoneReportTable, setPhoneReportTable] = React.useState(false);
  React.useEffect(() => { setPhoneReportPage(0); }, [activeReportId, viewSort?.field, viewSort?.dir]);

  // A report with historical trend/delta columns runs once off whatever
  // seasons are already cached (often none yet — see StatCatalog.
  // ensureHistSeason) and shows '—' for the rest. When those background
  // fetches land, silently
  // re-run the report that's currently open so the trend columns fill in
  // without the user having to know to hit refresh.
  React.useEffect(() => {
    const onHistLoaded = () => {
      setViewResult(prev => {
        if (!prev || reportView !== 'view') return prev;
        return { ...prev, ...runReport(prev.report) };
      });
    };
    window.addEventListener('wr:hist-season-loaded', onHistLoaded);
    return () => window.removeEventListener('wr:hist-season-loaded', onHistLoaded);
  }, [reportView, runReport]);

  // Phone tier (≤767, iPhone program Phase 3): the desktop editor stack
  // becomes a stepper WR.Sheet flow (Name/Source → Fields → Filters/Sort →
  // Run) driving the EXACT same editDraft state object; players-source
  // results render as P1 AssetRows. All hooks unconditional (desktop just
  // never reads them). Kit presence is fixed for the page's lifetime.
  const _rsVp = window.WR.useViewport();
  const _phone = !!_rsVp.isPhone && !!(window.WR && window.WR.Sheet && window.WR.ActionBar && window.WR.AssetRow && window.WR.CardList && window.WR.FilterSheet);
  const [phEditStep, setPhEditStep] = React.useState(0);
  const [phEditOpen, setPhEditOpen] = React.useState(true);
  React.useEffect(() => {
    // Entering the editor always restarts the stepper at step 1 with the
    // sheet open. On desktop this sets values nothing reads (React bails
    // out once they settle) — zero desktop behavior change.
    if (reportView === 'edit') { setPhEditStep(0); setPhEditOpen(true); }
  }, [reportView]);

  function persistReports(next) { setReports(next); saveReportsToStorage(next); }

  function handleViewReport(report) {
    const result = runReport(report);
    setViewResult({ report, ...result });
    setViewSort(report.sort ? { ...report.sort } : null);
    setActiveReportId(report.id);
    setReportView('view');
  }

  function handleNewReport() {
    setEditDraft({
      id: 'rpt_' + Date.now(),
      name: '',
      dataSource: 'players',
      columns: ['name', 'pos', 'dhq'],
      filters: [],
      sort: { field: 'dhq', dir: 'desc' },
      groupBy: null,
      limit: null,
    });
    setReportView('edit');
  }

  function handleEditReport(report) {
    setEditDraft(JSON.parse(JSON.stringify(report)));
    setReportView('edit');
  }

  function handleSaveReport(config) {
    const idx = reports.findIndex(r => r.id === config.id);
    let next;
    if (idx >= 0) { next = [...reports]; next[idx] = config; }
    else { next = [...reports, config]; }
    persistReports(next);
    window.wrLogAction?.('\uD83D\uDCCA', 'Created report: ' + (config.name || 'Untitled'), 'research', { actionType: 'custom-report' });
    setReportView('list');
  }

  function handleDeleteReport(id) {
    persistReports(reports.filter(r => r.id !== id));
    if (reportView === 'view' && activeReportId === id) setReportView('list');
  }

  function handleResort(field) {
    if (!viewResult) return;
    const newDir = (viewSort && viewSort.field === field && viewSort.dir === 'desc') ? 'asc' : 'desc';
    const newSort = { field, dir: newDir };
    setViewSort(newSort);
    const re = runReport({ ...viewResult.report, sort: newSort });
    setViewResult({ report: viewResult.report, ...re });
  }

  function canOpenReportPlayer(row, report) {
    return !!(report?.dataSource === 'players' && row?.pid && !row._groupHeader);
  }

  function openReportPlayerRow(row, report) {
    if (!canOpenReportPlayer(row, report)) return;
    openLeagueMapPlayerCard(row.pid, { context: 'custom_report', reportId: report?.id || null, reportName: report?.name || null });
  }

  function handleReportPlayerRowKey(e, row, report) {
    if (!canOpenReportPlayer(row, report)) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openReportPlayerRow(row, report);
  }

  function reportPlayerRowProps(row, report) {
    if (!canOpenReportPlayer(row, report)) return {};
    return {
      role: 'button',
      tabIndex: 0,
      title: 'Open player card',
      onClick: () => openReportPlayerRow(row, report),
      onKeyDown: (e) => handleReportPlayerRowKey(e, row, report),
    };
  }

  function canOpenReportTeam(row, report) {
    return !!(report?.dataSource === 'teams' && row?.rosterId && !row._groupHeader && typeof openTeamContext === 'function');
  }

  function openReportTeamRow(row, report) {
    if (!canOpenReportTeam(row, report)) return;
    openTeamContext(row, report);
  }

  function handleReportTeamRowKey(e, row, report) {
    if (!canOpenReportTeam(row, report)) return;
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openReportTeamRow(row, report);
  }

  function reportTeamRowProps(row, report) {
    if (!canOpenReportTeam(row, report)) return {};
    return {
      role: 'button',
      tabIndex: 0,
      title: 'Open team context',
      onClick: () => openReportTeamRow(row, report),
      onKeyDown: (e) => handleReportTeamRowKey(e, row, report),
    };
  }

  // ── List View ───────────────────────────────────────────────────
  if (reportView === 'list') {
    const previewReport = reports[0] || DEFAULT_REPORTS[0];
    const previewResult = previewReport ? runReport(previewReport) : null;
    const previewRows = (previewResult?.rows || []).filter(r => !r._groupHeader).slice(0, 6);
    const previewCols = (previewResult?.columns || []).slice(0, 4);
    return (
      <div className={_phone ? "la-mobile la-report-list" : undefined}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '12px' }}>
          {!_phone && <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.125rem', fontWeight: 600, color: 'var(--gold)', letterSpacing: '0.06em' }}>CUSTOM REPORTS</div>}
          <button onClick={handleNewReport} style={{ ...sortBtnStyle(false), marginLeft: 'auto', fontSize: '0.74rem' }}>+ New Report</button>
        </div>
        {reports.length === 0 && <div style={{ color: 'var(--silver)', fontSize: '0.82rem', padding: '24px', textAlign: 'center' }}>No reports yet. Create one to get started.</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {reports.map(r => (
            <div key={r.id} role="button" tabIndex={0} title="Open report" data-report-id={r.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'var(--black)', border: '1px solid var(--acc-fill3, rgba(212,175,55,0.15))', borderRadius: 'var(--card-radius-sm, 8px)', padding: '10px 14px', cursor: 'pointer', transition: 'border-color 0.15s', outline: 'none' }}
              onMouseEnter={e => e.currentTarget.style.borderColor = 'var(--acc-line3, rgba(212,175,55,0.4))'}
              onMouseLeave={e => e.currentTarget.style.borderColor = 'var(--acc-fill3, rgba(212,175,55,0.15))'}
              onClick={() => handleViewReport(r)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleViewReport(r); } }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: _phone ? '16px' : '0.86rem', fontWeight: 600, color: 'var(--white)' }}>{r.name || 'Untitled Report'}</div>
                <div style={{ fontSize: _phone ? '14px' : '0.72rem', color: 'var(--silver)', marginTop: '2px' }}>
                  <span style={{ textTransform: 'capitalize' }}>{r.dataSource}</span>
                  {r.filters && r.filters.length > 0 && <span> {'\u00B7'} {r.filters.length} filter{r.filters.length > 1 ? 's' : ''}</span>}
                  {r.groupBy && <span> {'\u00B7'} grouped by {r.groupBy}</span>}
                </div>
              </div>
              <button onClick={(e) => { e.stopPropagation(); handleEditReport(r); }} style={{ background: 'none', border: '1px solid var(--ov-6, rgba(255,255,255,0.1))', borderRadius: 'var(--card-radius-xs, 5px)', padding: '3px 8px', color: 'var(--silver)', cursor: 'pointer', fontSize: '0.7rem', fontFamily: 'var(--font-body)', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Edit</button>
              {!r.id.startsWith('default_') && <button onClick={(e) => { e.stopPropagation(); handleDeleteReport(r.id); }} style={{ background: 'none', border: '1px solid rgba(231,76,60,0.3)', borderRadius: 'var(--card-radius-xs, 5px)', padding: '3px 8px', color: 'var(--bad)', cursor: 'pointer', fontSize: '0.7rem', fontFamily: 'var(--font-body)', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Del</button>}
            </div>
          ))}
        </div>
        {analyticsEmbedMode && previewReport && (
          <window.WR.MobileSection title="Report preview"><div className="analytics-report-preview">
            <div className="analytics-evidence-head">
              <div>
                <span>Evidence Layer</span>
                <strong>Live report preview</strong>
                <em>{previewReport.name}</em>
              </div>
              <div className="analytics-evidence-meta">{previewRows.length} rows</div>
            </div>
            {previewRows.length ? (
              <div>
                <div className="analytics-report-preview-head" style={{ gridTemplateColumns: previewCols.map(() => '1fr').join(' ') }}>
                  {previewCols.map(col => <span key={col.key}>{col.label}</span>)}
                </div>
                {previewRows.map((row, idx) => {
                  const canOpenPlayer = canOpenReportPlayer(row, previewReport);
                  const canOpenTeam = canOpenReportTeam(row, previewReport);
                  return (
                    <div
                      key={idx}
                      className={'analytics-report-preview-row' + ((canOpenPlayer || canOpenTeam) ? ' is-clickable' : '')}
                      style={{ gridTemplateColumns: previewCols.map(() => '1fr').join(' ') }}
                      {...reportPlayerRowProps(row, previewReport)}
                      {...reportTeamRowProps(row, previewReport)}
                    >
                      {previewCols.map(col => <span key={col.key}>{row[col.key] == null ? '\u2014' : (col.key === 'pos' ? leagueMapPosLabel(row[col.key]) : String(row[col.key]))}</span>)}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="analytics-report-preview-empty">No rows match this report yet.</div>
            )}
          </div></window.WR.MobileSection>
        )}
      </div>
    );
  }

  // ── Editor View ─────────────────────────────────────────────────
  if (reportView === 'edit' && editDraft) {
    const draft = editDraft;
    const colDefs = draft.dataSource === 'players' ? getPlayerColumns() : getTeamColumns();
    const filterFields = getFilterableFields(draft.dataSource);
    const ops = getFilterOps();
    const sortableFields = colDefs.map(c => c.key);
    const groupableFields = draft.dataSource === 'players' ? ['pos', 'team', 'owner', 'tier'] : ['tier'];

    function updateDraft(patch) { setEditDraft({ ...draft, ...patch }); }

    function toggleColumn(key) {
      const cols = [...(draft.columns || [])];
      const idx = cols.indexOf(key);
      if (idx >= 0) cols.splice(idx, 1); else cols.push(key);
      updateDraft({ columns: cols });
    }

    function addFilter() {
      updateDraft({ filters: [...(draft.filters || []), { field: filterFields[0], op: 'eq', value: '' }] });
    }

    function updateFilter(idx, patch) {
      const fs = [...(draft.filters || [])];
      fs[idx] = { ...fs[idx], ...patch };
      updateDraft({ filters: fs });
    }

    function removeFilter(idx) {
      const fs = [...(draft.filters || [])];
      fs.splice(idx, 1);
      updateDraft({ filters: fs });
    }

    function handleDataSourceChange(ds) {
      const newCols = ds === 'players' ? ['name', 'pos', 'dhq'] : ['teamName', 'healthScore', 'tier'];
      const newSort = ds === 'players' ? { field: 'dhq', dir: 'desc' } : { field: 'healthScore', dir: 'desc' };
      updateDraft({ dataSource: ds, columns: newCols, filters: [], sort: newSort, groupBy: null });
    }

    const inputStyle = { background: 'var(--ov-4, rgba(255,255,255,0.06))', border: '1px solid var(--ov-6, rgba(255,255,255,0.12))', borderRadius: 'var(--card-radius-xs, 5px)', padding: '5px 8px', color: 'var(--white)', fontSize: '0.78rem', fontFamily: 'var(--font-body)', outline: 'none' };
    const selectStyle = { ...inputStyle, cursor: 'pointer' };
    // Shared filter control (js/components/wr-primitives.js) — one dropdown
    // idiom app-wide instead of this file's local selectStyle natives.
    const WrSelect = window.WR && window.WR.Select;
    const labelStyle = { fontSize: _phone ? '14px' : '0.72rem', color: 'var(--gold)', fontFamily: 'var(--font-body)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '6px', display: 'block' };

    // ══ PHONE (≤767) — stepper WR.Sheet flow (gallery scr-analytics-reports
    // IMPL CONTRACT): Step 1 Name/Source (source = .wr-seg), Step 2 Fields
    // (FilterSheet-style 44px checkbox rows), Step 3 Filters/Sort/Limit +
    // Run. Every control drives the SAME updateDraft/toggleColumn/
    // addFilter/updateFilter/removeFilter/handleDataSourceChange helpers as
    // the desktop builder (no new persistence); Save rides the WR.ActionBar,
    // Cancel is the header button + sheet dismiss. Early return — the
    // desktop editor stack below is untouched.
    if (_phone) {
      const MONO = 'var(--font-mono, "JetBrains Mono", monospace)';
      const MICRO = '14px';
      const phInput = { ...inputStyle, width: '100%', boxSizing: 'border-box', minHeight: '44px', fontSize: '16px' };
      const phSelect = { ...selectStyle, minHeight: '44px', fontSize: '16px' };
      const phBtn = (goldOn) => ({ padding: '9px 14px', minHeight: '44px', fontSize: '14px', fontWeight: 700, letterSpacing: '0.04em', cursor: 'pointer', borderRadius: 'var(--card-radius-xs, 5px)', fontFamily: 'var(--font-body)', textTransform: 'uppercase', border: '1px solid ' + (goldOn ? 'var(--acc-line2, rgba(212,175,55,0.4))' : 'rgba(255,255,255,0.14)'), background: goldOn ? 'rgba(212,175,55,0.12)' : 'transparent', color: goldOn ? 'var(--gold)' : 'var(--silver)' });
      const nameOk = !!draft.name.trim();
      const runDraft = () => { if (!nameOk) { setPhEditStep(0); return; } handleSaveReport(draft); handleViewReport(draft); };
      const stepTitles = ['Name & Source', 'Fields', 'Filters · Sort · Limit'];
      const stepBody = phEditStep === 0 ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label style={labelStyle}>Report Name</label>
            <input value={draft.name} onChange={e => updateDraft({ name: e.target.value })} placeholder="My Custom Report" style={phInput} />
          </div>
          <div>
            <label style={labelStyle}>Data Source</label>
            <div className="wr-seg">
              <button type="button" className={draft.dataSource === 'players' ? 'is-on' : ''} onClick={() => handleDataSourceChange('players')}>Players</button>
              <button type="button" className={draft.dataSource === 'teams' ? 'is-on' : ''} onClick={() => handleDataSourceChange('teams')}>Teams</button>
            </div>
            <div style={{ fontSize: MICRO, color: 'var(--silver)', opacity: 0.6, marginTop: '6px' }}>Switching source resets fields, filters, and sort.</div>
          </div>
        </div>
      ) : phEditStep === 1 ? (
        <div>
          <label style={labelStyle}>Fields · {(draft.columns || []).length} selected</label>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {colDefs.map(c => {
              const active = (draft.columns || []).includes(c.key);
              return (
                <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', minHeight: '44px', padding: '0 4px', borderBottom: '1px solid var(--ov-3, rgba(255,255,255,0.05))', cursor: 'pointer', fontSize: '16px', color: active ? 'var(--gold)' : 'var(--silver)', fontFamily: 'var(--font-body)' }}>
                  <input type="checkbox" checked={active} onChange={() => toggleColumn(c.key)} />
                  {c.label}
                </label>
              );
            })}
          </div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div>
            <label style={labelStyle}>Filters</label>
            {(draft.filters || []).map((f, i) => {
              const optSet = typeof getFilterOptionSet === 'function' ? getFilterOptionSet(f.field) : null;
              return (
                <div key={i} style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px', alignItems: 'center' }}>
                  <select value={f.field} onChange={e => updateFilter(i, { field: e.target.value, value: '' })} style={{ ...phSelect, flex: '1 1 42%' }}>
                    {filterFields.map(ff => <option key={ff} value={ff}>{ff}</option>)}
                  </select>
                  <select value={f.op} onChange={e => updateFilter(i, { op: e.target.value })} style={{ ...phSelect, flex: '1 1 30%' }}>
                    {ops.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                  </select>
                  {optSet && optSet.length && f.op !== 'in' ? (
                    <select value={f.value} onChange={e => updateFilter(i, { value: e.target.value })} style={{ ...phSelect, flex: '1 1 55%' }}>
                      <option value="">— choose —</option>
                      {optSet.map(v => <option key={v} value={v}>{f.field === 'pos' ? leagueMapPosLabel(v) : v}</option>)}
                    </select>
                  ) : (
                    <input value={f.value} onChange={e => updateFilter(i, { value: e.target.value })} placeholder={optSet && f.op === 'in' ? optSet.slice(0, 3).join(',') + '…' : 'value'} style={{ ...inputStyle, minHeight: '44px', flex: '1 1 55%' }} />
                  )}
                  <button onClick={() => removeFilter(i)} style={{ background: 'none', border: '1px solid rgba(231,76,60,0.3)', borderRadius: 'var(--card-radius-xs, 5px)', color: 'var(--bad)', cursor: 'pointer', fontSize: '14px', fontFamily: 'var(--font-body)', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
                </div>
              );
            })}
            <button onClick={addFilter} style={phBtn(false)}>+ Add Filter</button>
          </div>
          <div>
            <label style={labelStyle}>Sort By</label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <select value={draft.sort?.field || ''} onChange={e => updateDraft({ sort: { ...draft.sort, field: e.target.value } })} style={{ ...phSelect, flex: 1 }}>
                <option value="">None</option>
                {sortableFields.map(f => <option key={f} value={f}>{f}</option>)}
              </select>
              <button onClick={() => updateDraft({ sort: { ...draft.sort, dir: draft.sort?.dir === 'asc' ? 'desc' : 'asc' } })} style={phBtn(false)}>
                {draft.sort?.dir === 'asc' ? 'ASC ▲' : 'DESC ▼'}
              </button>
            </div>
          </div>
          <div>
            <label style={labelStyle}>Group By (optional)</label>
            <select value={draft.groupBy || ''} onChange={e => updateDraft({ groupBy: e.target.value || null })} style={{ ...phSelect, width: '100%' }}>
              <option value="">None</option>
              {groupableFields.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
          <div>
            <label style={labelStyle}>Limit Per Group (optional)</label>
            <input type="number" value={draft.limit || ''} onChange={e => updateDraft({ limit: e.target.value ? parseInt(e.target.value) : null })} placeholder="No limit" min="1" style={{ ...phInput, width: '140px' }} />
          </div>
        </div>
      );
      const stepSummaries = [
        (draft.name.trim() || 'Untitled') + ' · ' + draft.dataSource,
        (draft.columns || []).length + ' selected',
        (draft.filters || []).length + ((draft.filters || []).length === 1 ? ' filter' : ' filters') + ' · ' + (draft.sort?.field ? draft.sort.field + ' ' + (draft.sort.dir === 'asc' ? '▲' : '▼') : 'no sort') + (draft.limit ? ' · top ' + draft.limit : ''),
      ];
      return (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', marginBottom: '14px', gap: '8px' }}>
            <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.05rem', fontWeight: 600, color: 'var(--gold)', letterSpacing: '0.06em' }}>{draft.id && reports.find(r => r.id === draft.id) ? 'EDIT REPORT' : 'NEW REPORT'}</div>
            <button onClick={() => setReportView('list')} style={{ ...phBtn(false), marginLeft: 'auto' }}>Cancel</button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {stepTitles.map((t, i) => (
              <div key={i} role="button" tabIndex={0} title="Open builder step"
                onClick={() => { setPhEditStep(i); setPhEditOpen(true); }}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPhEditStep(i); setPhEditOpen(true); } }}
                style={{ display: 'flex', alignItems: 'center', gap: '10px', minHeight: '52px', background: 'var(--black, #121217)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 'var(--card-radius, 10px)', padding: '9px 12px', cursor: 'pointer', outline: 'none' }}>
                <span style={{ fontFamily: MONO, fontSize: MICRO, fontWeight: 700, color: 'var(--gold)', flexShrink: 0 }}>{i + 1}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: MONO, fontSize: MICRO, color: 'var(--silver)', opacity: 0.65, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t}</div>
                  <div style={{ fontSize: '16px', color: 'var(--white)', whiteSpace: 'normal', overflow: 'hidden', textOverflow: 'ellipsis' }}>{stepSummaries[i]}</div>
                </div>
                <span aria-hidden="true" style={{ color: 'var(--text-muted, #55555f)', fontFamily: MONO }}>›</span>
              </div>
            ))}
          </div>
          {React.createElement(window.WR.FilterSheet, {
            open: phEditOpen,
            onClose: () => setPhEditOpen(false),
            title: 'Report builder · ' + (phEditStep + 1) + '/3',
            sections: [{ label: 'Step ' + (phEditStep + 1) + ' — ' + stepTitles[phEditStep], node: stepBody }],
            footer: (
              <React.Fragment>
                {phEditStep > 0 && <button onClick={() => setPhEditStep(s => Math.max(0, s - 1))} style={{ ...phBtn(false), flex: 1 }}>‹ Back</button>}
                {phEditStep < 2 && <button onClick={() => setPhEditStep(s => Math.min(2, s + 1))} style={{ ...phBtn(true), flex: 2 }}>Next ›</button>}
                {phEditStep === 2 && <button onClick={() => { if (nameOk) handleSaveReport(draft); else setPhEditStep(0); }} style={{ ...phBtn(false), flex: 1, opacity: nameOk ? 1 : 0.5 }}>Save</button>}
                {phEditStep === 2 && <button onClick={runDraft} style={{ ...phBtn(true), flex: 2, opacity: nameOk ? 1 : 0.5 }}>Run report</button>}
              </React.Fragment>
            ),
          })}
          {React.createElement(window.WR.ActionBar, {
            visible: !phEditOpen,
            label: 'Report',
            value: nameOk ? draft.name : 'Name required',
            tone: nameOk ? 'gold' : 'warn',
            actionLabel: 'Save',
            onAction: () => { if (nameOk) handleSaveReport(draft); else { setPhEditStep(0); setPhEditOpen(true); } },
            onOpen: () => setPhEditOpen(true),
          })}
        </div>
      );
    }

    return (
      <div>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '14px' }}>
          <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.125rem', fontWeight: 600, color: 'var(--gold)', letterSpacing: '0.06em' }}>{draft.id && reports.find(r => r.id === draft.id) ? 'EDIT REPORT' : 'NEW REPORT'}</div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
            <button onClick={() => { if (draft.name.trim()) handleSaveReport(draft); }} style={sortBtnStyle(true)} disabled={!draft.name.trim()}>Save</button>
            <button onClick={() => setReportView('list')} style={sortBtnStyle(false)}>Cancel</button>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', background: 'var(--black)', border: '1px solid var(--acc-fill3, rgba(212,175,55,0.15))', borderRadius: 'var(--card-radius, 10px)', padding: '16px' }}>
          {/* Name */}
          <div>
            <label style={labelStyle}>Report Name</label>
            <input value={draft.name} onChange={e => updateDraft({ name: e.target.value })} placeholder="My Custom Report" style={{ ...inputStyle, width: '100%', boxSizing: 'border-box' }} />
          </div>
          {/* Data Source */}
          <div>
            <label style={labelStyle}>Data Source</label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <button onClick={() => handleDataSourceChange('players')} style={sortBtnStyle(draft.dataSource === 'players')}>Players</button>
              <button onClick={() => handleDataSourceChange('teams')} style={sortBtnStyle(draft.dataSource === 'teams')}>Teams</button>
            </div>
          </div>
          {/* Columns */}
          <div>
            <label style={labelStyle}>Columns</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {colDefs.map(c => {
                const active = (draft.columns || []).includes(c.key);
                return (
                  <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', fontSize: '0.78rem', color: active ? 'var(--gold)' : 'var(--silver)', fontFamily: 'var(--font-body)', padding: '3px 8px', background: active ? 'var(--acc-fill2, rgba(212,175,55,0.1))' : 'var(--ov-2, rgba(255,255,255,0.03))', border: '1px solid ' + (active ? 'var(--acc-line2, rgba(212,175,55,0.3))' : 'var(--ov-5, rgba(255,255,255,0.08))'), borderRadius: 'var(--card-radius-xs, 5px)' }}>
                    <input type="checkbox" checked={active} onChange={() => toggleColumn(c.key)} style={{ display: 'none' }} />
                    {c.label}
                  </label>
                );
              })}
            </div>
          </div>
          {/* Filters */}
          <div>
            <label style={labelStyle}>Filters</label>
            {(draft.filters || []).map((f, i) => {
              // Phase 8 deferred: dropdown value picker when the field has a known option set
              const optSet = typeof getFilterOptionSet === 'function' ? getFilterOptionSet(f.field) : null;
              return (
              <div key={i} style={{ display: 'flex', gap: '6px', marginBottom: '6px', alignItems: 'center' }}>
                {WrSelect && React.createElement(WrSelect, {
                  label: null, value: f.field, title: 'Field',
                  onChange: v => updateFilter(i, { field: v, value: '' }),
                  options: filterFields.map(ff => ({ value: ff, label: ff })),
                })}
                {WrSelect && React.createElement(WrSelect, {
                  label: null, value: f.op, title: 'Operator',
                  onChange: v => updateFilter(i, { op: v }),
                  options: ops.map(o => ({ value: o.key, label: o.label })),
                })}
                {optSet && optSet.length && f.op !== 'in' ? (
                  React.createElement(WrSelect, {
                    label: null, value: f.value, placeholder: '— choose —', active: !!f.value, title: 'Value',
                    onChange: v => updateFilter(i, { value: v }),
                    options: [{ value: '', label: '— choose —' }].concat(optSet.map(v => ({ value: v, label: f.field === 'pos' ? leagueMapPosLabel(v) : v }))),
                  })
                ) : (
                  <input value={f.value} onChange={e => updateFilter(i, { value: e.target.value })} placeholder={optSet && f.op === 'in' ? optSet.slice(0, 3).join(',') + '…' : 'value'} style={{ ...inputStyle, flex: 1 }} />
                )}
                <button onClick={() => removeFilter(i)} style={{ background: 'none', border: '1px solid rgba(231,76,60,0.3)', borderRadius: 'var(--card-radius-xs, 5px)', padding: '3px 8px', color: 'var(--bad)', cursor: 'pointer', fontSize: '0.72rem', fontFamily: 'var(--font-body)', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>X</button>
              </div>
              );
            })}
            <button onClick={addFilter} style={{ ...sortBtnStyle(false), fontSize: '0.72rem', padding: '3px 10px' }}>+ Add Filter</button>
          </div>
          {/* Sort */}
          <div>
            <label style={labelStyle}>Sort By</label>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              {WrSelect && React.createElement(WrSelect, {
                label: null, value: draft.sort?.field || '', placeholder: 'None', active: !!draft.sort?.field, title: 'Sort field',
                onChange: v => updateDraft({ sort: { ...draft.sort, field: v } }),
                options: [{ value: '', label: 'None' }].concat(sortableFields.map(f => ({ value: f, label: f }))),
              })}
              <button onClick={() => updateDraft({ sort: { ...draft.sort, dir: draft.sort?.dir === 'asc' ? 'desc' : 'asc' } })} style={sortBtnStyle(false)}>
                {draft.sort?.dir === 'asc' ? 'ASC \u25B2' : 'DESC \u25BC'}
              </button>
            </div>
          </div>
          {/* Group By */}
          <div>
            <label style={labelStyle}>Group By (optional)</label>
            {WrSelect && React.createElement(WrSelect, {
              label: null, value: draft.groupBy || '', placeholder: 'None', active: !!draft.groupBy, title: 'Group by',
              onChange: v => updateDraft({ groupBy: v || null }),
              options: [{ value: '', label: 'None' }].concat(groupableFields.map(f => ({ value: f, label: f }))),
            })}
          </div>
          {/* Limit */}
          <div>
            <label style={labelStyle}>Limit Per Group (optional)</label>
            <input type="number" value={draft.limit || ''} onChange={e => updateDraft({ limit: e.target.value ? parseInt(e.target.value) : null })} placeholder="No limit" min="1" style={{ ...inputStyle, width: '120px' }} />
          </div>
        </div>
      </div>
    );
  }

  // ── Table View ──────────────────────────────────────────────────
  if (reportView === 'view' && viewResult) {
    const { report, rows, columns } = viewResult;
    const tierColors = { ELITE: 'var(--gold)', CONTENDER: 'var(--good)', CROSSROADS: 'var(--warn)', REBUILDING: 'var(--bad)' };

    function cellValue(row, col) {
      const val = row[col.key];
      if (val == null) return '\u2014';
      if (col.key === 'dhq' || col.key === 'totalDHQ') return typeof val === 'number' ? val.toLocaleString() : val;
      if (col.key === 'healthScore') return typeof val === 'number' ? val : val;
      if (col.key === 'peakYrs') return val > 0 ? val : (val === 0 ? 'At peak' : 'Past');
      if (col.key === 'pos') return leagueMapPosLabel(val);
      if (col.key === 'snapPct' || col.key === 'cmpPct') return typeof val === 'number' ? val + '%' : val;
      if (col.key === 'airYd') return typeof val === 'number' ? val.toLocaleString() : val;
      if (col.key === 'ppgTrend' || col.key === 'usageTrend') return val || '—';
      if (col.key === 'ppgDelta') return typeof val === 'number' ? (val > 0 ? '+' : '') + val + '%' : val;
      // usageDelta's unit depends on whether the underlying stat is already a
      // percentage (snap%, comp% → points moved) or a count/rate (targets,
      // sacks → % change) — the row carries which, so the column can't be
      // mislabeled either way.
      if (col.key === 'usageDelta') return typeof val === 'number' ? (val > 0 ? '+' : '') + val + (row.usageIsPct ? 'pt' : '%') : val;
      return String(val);
    }

    function cellColor(row, col) {
      const val = row[col.key];
      if (col.key === 'dhq' || col.key === 'totalDHQ') {
        if (typeof val === 'number') return val >= 7000 ? 'var(--good)' : val >= 4000 ? 'var(--k-3498db, #3498db)' : val >= 2000 ? 'var(--silver)' : 'var(--ov-8, rgba(255,255,255,0.35))';
      }
      if (col.key === 'ppgDelta' || col.key === 'usageDelta') {
        if (typeof val === 'number') return val > 0 ? 'var(--good)' : val < 0 ? 'var(--bad)' : 'var(--silver)';
      }
      if (col.key === 'tier') return tierColors[val] || 'var(--silver)';
      if (col.key === 'healthScore') {
        if (typeof val === 'number') return val >= 90 ? 'var(--gold)' : val >= 80 ? 'var(--good)' : val >= 70 ? 'var(--warn)' : 'var(--bad)';
      }
      if (col.key === 'peakYrs') {
        if (typeof val === 'number') return val >= 3 ? 'var(--good)' : val >= 1 ? 'var(--warn)' : 'var(--bad)';
      }
      return 'var(--silver)';
    }

    // Phone rows preserve every report-selected field, including nonnumeric
    // columns and report-specific units. A player card remains a separate action.
    if (_phone && !phoneReportTable) {
      const page = leagueReportPageRows(rows, phoneReportPage);
      const mainColumn = columns.find(c => c.key !== 'name' && c.key !== 'teamName' && c.key !== 'pos' && rows.some(row => !row._groupHeader && typeof row[c.key] === 'number'));
      return <div className="la-mobile la-report-results">
        <div className="la-heading"><div><h2>{report.name || 'Report'}</h2><p>{page.total.toLocaleString()} results · {columns.length} fields</p></div><button onClick={() => setReportView('list')}>Back</button></div>
        <div className="la-tools"><button onClick={() => handleEditReport(report)}>Edit report</button><button onClick={() => setPhoneReportTable(true)}>Full table</button><label>Sort<select value={viewSort?.field || ''} onChange={e => handleResort(e.target.value)}><option value="" disabled>Choose field</option>{columns.map(col => <option key={col.key} value={col.key}>{col.label}</option>)}</select></label><button aria-label={viewSort?.dir === 'desc' ? 'Sort ascending' : 'Sort descending'} onClick={() => handleResort(viewSort?.field || columns[0]?.key)}>{viewSort?.dir === 'desc' ? '↓' : '↑'}</button></div>
        {!page.total && <p role="status">No data matches the report criteria.</p>}
        {page.rows.map((row, idx) => row._groupHeader
          ? <h3 className="la-group-title" key={'group_' + idx}>{report.groupBy === 'pos' ? leagueMapPosLabel(row._groupKey) : row._groupKey} <small>{row._count} rows</small></h3>
          : <details className="la-report-row" key={row.pid || row.rosterId || idx}>
              <summary><span><strong>{row.name || row.teamName || 'Result ' + (page.page * 25 + idx + 1)}</strong><small>{[leagueMapPosLabel(row.pos), row.team, row.owner].filter(Boolean).join(' · ')}</small></span>{mainColumn && <span className="la-main-value"><strong style={{ color: cellColor(row, mainColumn) }}>{cellValue(row, mainColumn)}</strong><small>{mainColumn.label}</small></span>}<span className="la-detail-cue" aria-hidden="true">+</span></summary>
              <dl className="la-fields">{columns.map(col => <div key={col.key}><dt>{col.label}</dt><dd style={{ color: cellColor(row, col) }}>{cellValue(row, col)}</dd></div>)}</dl>
              {canOpenReportPlayer(row, report) && <button onClick={() => openReportPlayerRow(row, report)}>Open player card</button>}
              {canOpenReportTeam(row, report) && <button onClick={() => openReportTeamRow(row, report)}>Open team</button>}
            </details>)}
        {page.total > 0 && <nav className="la-pagination" aria-label="Report results pages"><span>{page.page * 25 + 1}–{Math.min((page.page + 1) * 25, page.total)} of {page.total}</span><div><button disabled={page.page === 0} onClick={() => setPhoneReportPage(page.page - 1)}>Previous</button><button disabled={page.page + 1 >= page.pages} onClick={() => setPhoneReportPage(page.page + 1)}>Next</button></div></nav>}
      </div>;
    }

    return (
      <div className={_phone ? 'la-mobile la-report-results' : undefined}>
        {_phone && <button onClick={() => setPhoneReportTable(false)}>Player / team rows</button>}
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '12px', gap: '8px' }}>
          <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.125rem', fontWeight: 600, color: 'var(--gold)', letterSpacing: '0.06em' }}>{report.name || 'Report'}</div>
          <span style={{ fontSize: '0.72rem', color: 'var(--silver)' }}>{rows.filter(r => !r._groupHeader).length} results</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: '6px' }}>
            <button onClick={() => handleEditReport(report)} style={sortBtnStyle(false)}>Edit</button>
            <button onClick={() => setReportView('list')} style={sortBtnStyle(false)}>Back</button>
          </div>
        </div>
        {/* Phone adds the shared P7 wrap class (≤767-only CSS) on top of the
            shipped .lm-rp-card scroll treatment; desktop className unchanged. */}
        <div className={'lm-rp-card' + (_phone ? ' wr-sticky-table-wrap' : '')} style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius-sm, 8px)', overflow: 'hidden' }}>
          {/* Header */}
          <div className="lm-rp-head" style={{ display: 'grid', gridTemplateColumns: columns.map(() => '1fr').join(' '), gap: '4px', padding: '6px 10px', background: 'var(--acc-fill2, rgba(212,175,55,0.08))', borderBottom: '2px solid var(--acc-line1, rgba(212,175,55,0.2))', fontSize: '0.74rem', fontWeight: 700, color: 'var(--gold)', fontFamily: 'var(--font-body)', textTransform: 'uppercase' }}>
            {columns.map(col => (
              <span key={col.key} style={{ cursor: 'pointer', userSelect: 'none' }} onClick={() => handleResort(col.key)}>
                {col.label}{viewSort && viewSort.field === col.key ? (viewSort.dir === 'desc' ? ' \u25BC' : ' \u25B2') : ''}
              </span>
            ))}
          </div>
          {/* Rows */}
          <div style={analyticsEmbedMode ? {} : { maxHeight: '600px', overflow: 'auto' }}>
            {rows.length === 0 && <div style={{ padding: '24px', textAlign: 'center', color: 'var(--silver)', fontSize: '0.82rem' }}>No data matches the report criteria.</div>}
            {rows.map((row, idx) => {
              if (row._groupHeader) {
                return (
                  <div key={'gh_' + row._groupKey} className="lm-rp-group" style={{ padding: '8px 10px', background: 'var(--acc-fill1, rgba(212,175,55,0.06))', borderBottom: '1px solid var(--acc-fill3, rgba(212,175,55,0.15))', fontSize: '0.8rem', fontWeight: 700, color: 'var(--gold)', fontFamily: 'var(--font-title)', letterSpacing: '0.04em' }}>
                    {report.groupBy === 'pos' ? leagueMapPosLabel(row._groupKey) : row._groupKey} <span style={{ fontWeight: 400, fontSize: '0.72rem', color: 'var(--silver)', fontFamily: 'var(--font-body)' }}>({row._count})</span>
                  </div>
                );
              }
              const canOpenPlayer = canOpenReportPlayer(row, report);
              const canOpenTeam = canOpenReportTeam(row, report);
              return (
                <div key={idx} className={'lm-rp-row' + ((canOpenPlayer || canOpenTeam) ? ' is-clickable-report-row' : '')} style={{ display: 'grid', gridTemplateColumns: columns.map(() => '1fr').join(' '), gap: '4px', padding: '5px 10px', borderBottom: '1px solid var(--ov-2, rgba(255,255,255,0.03))', fontSize: '0.74rem', alignItems: 'center', transition: 'background 0.1s', cursor: (canOpenPlayer || canOpenTeam) ? 'pointer' : 'default', outline: 'none' }}
                  {...reportPlayerRowProps(row, report)}
                  {...reportTeamRowProps(row, report)}
                  onMouseEnter={e => e.currentTarget.style.background = 'var(--acc-fill1, rgba(212,175,55,0.05))'}
                  onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                >
                  {columns.map(col => (
                    <span key={col.key} style={{ fontFamily: (col.key === 'dhq' || col.key === 'totalDHQ' || col.key === 'healthScore' || col.key === 'ppg' || col.key === 'eliteCount') ? 'var(--font-mono)' : 'inherit', fontWeight: (col.key === 'name' || col.key === 'teamName' || col.key === 'dhq' || col.key === 'totalDHQ') ? 600 : 400, color: cellColor(row, col), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {cellValue(row, col)}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // Fallback
  return <div style={{ color: 'var(--silver)', padding: '16px' }}>Loading reports...</div>;
}

// ══════════════════════════════════════════════════════════════════
// All Players column registry — the single source of truth for the column picker
// on the combined Players & Picks screen. This is a SUPERSET of every column the
// Custom Report builder offers for the 'players' data source (getPlayerColumns):
//   report 'name'->name, 'pos'->pos, 'team'->nflTeam, 'age'->age, 'dhq'->dhq,
//   'ppg'->ppg, 'peakYrs'->peakYrs, 'owner'->owner, 'tier'->tier, 'acquired'->acq.
// Plus two extras (yoe, peak bar). Every key here has a renderCell case below and a
// width (the grid template + min-width math depend on it), so all are toggleable.
// To add a new report column: add an entry here (with width) AND a renderCell case.
// ══════════════════════════════════════════════════════════════════
const ALL_PLAYERS_COLUMNS = [
    { key: 'name',     label: 'Player',   width: '1fr',   toggleable: false },
    { key: 'pos',      label: 'Pos',      width: '36px' },
    { key: 'nflTeam',  label: 'NFL Team', width: '60px' },
    { key: 'age',      label: 'Age',      width: '32px' },
    { key: 'yoe',      label: 'YOE',      width: '36px' },
    { key: 'peak',     label: 'Peak',     width: '60px' },
    { key: 'peakYrs',  label: 'Peak Yrs', width: '52px' },
    { key: 'dhq',      label: 'DHQ',      width: '54px', sortable: true, sortKey: 'dhq' },
    { key: 'ppg',      label: 'PPG',      width: '42px', sortable: true, sortKey: 'ppg' },
    { key: 'tier',     label: 'Tier',     width: '72px' },
    { key: 'owner',    label: 'Owner',    width: '100px', sortable: true, sortKey: 'team' },
    { key: 'acq',      label: 'Acquired', width: '72px' },
];
// Default visible = the report-builder parity set, so the combined screen opens with
// report-grade columns and users can toggle the extras (YOE, Peak bar) from the picker.
const ALL_PLAYERS_DEFAULT_VISIBLE = ['name', 'pos', 'nflTeam', 'age', 'dhq', 'ppg', 'peakYrs', 'tier', 'owner', 'acq'];

function leagueTeamPlayerMetricValues(player, { currentLeague, playersData, statsData, stats2025Data, isPro = false }) {
  let projection = null, matchup = null;
  const App = window.App;
  if (App?.WeeklyProj?.projectPlayer) {
    try {
      const result = App.WeeklyProj.projectPlayer(player.pid, { playersData, statsData, priorData: stats2025Data || {}, scoring: currentLeague?.scoring_settings || {}, week: App.WeeklyProj.currentWeek?.() || window.S?.currentWeek || 1 });
      if (result?.available !== false && Number.isFinite(result?.points?.median)) projection = result.points.median;
      if (isPro && result?.available !== false) matchup = result?.matchupGrade ?? null;
    } catch (_) { /* unavailable projection stays empty */ }
  }
  return {
    proj: projection,
    ppg: App?.WeeklyProj?.formStats?.(player.pid, 5)?.rollingPPG ?? App?.computeRollingPPG?.(player.pid, 5),
    bye: App?.NFLByes?.weekForPlayer?.(player.p, App?.NFLByes?.seasonFor?.(currentLeague)),
    dhq: player.dhq, age: player.p.age, season: statsData?.[player.pid]?.gp > 0 ? player.ppg : null, matchup,
  };
}

function leagueTeamPlayerMetrics(player, options) {
  return window.WR.PlayerMetrics.slots(options.preference.selected, options.values || leagueTeamPlayerMetricValues(player, options));
}

function leagueTeamSortPlayers(players, sort, metricValues) {
  const compare = window.WR?.PlayerMetrics?.compareValues;
  if (!compare) return players.slice().sort((a, b) => (b.dhq ?? -Infinity) - (a.dhq ?? -Infinity));
  const value = player => sort.key === 'name' ? player.p.full_name || `${player.p.first_name || ''} ${player.p.last_name || ''}`.trim()
    : sort.key === 'pos' ? leagueMapPosLabel(player.pos)
    : sort.key === 'acquired' ? player.acq?.method
    : sort.key === 'tableppg' ? player.ppg
    : metricValues.get(player.pid)?.[sort.key];
  const type = sort.key === 'matchup' ? 'grade' : ['name', 'pos', 'acquired'].includes(sort.key) ? 'text' : 'number';
  return players.slice().sort((a, b) => compare(value(a), value(b), sort.dir, { type }) || String(a.pid).localeCompare(String(b.pid)));
}

// Team context uses the same saved/observed scouting read as Trade Center.
function LeagueTeamMissionSummary({ team, assessment, league, leagueSkin, playersData, statsData, priorData, isPro, myRosterId }) {
  const roster = team.roster;
  const leagueId = String(league?.league_id || league?.id || '');
  const profileKey = leagueId + ':' + String(league?.season || '') + ':' + String(roster.roster_id);
  const [read, setRead] = React.useState({ key: '', dna: null, forecast: null });
  React.useEffect(() => {
    let active = true;
    const update = fields => { if (active) setRead(previous => ({ ...(previous.key === profileKey ? previous : {}), key: profileKey, ...fields })); };
    update({ dna: null, dnaStatus: window.OD?.loadDNA ? 'loading' : 'ready', forecast: null });
    if (window.OD?.loadDNA) Promise.resolve(window.OD.loadDNA(leagueId)).then(map => update({ dna: map?.[roster.owner_id] ?? null, dnaStatus: 'ready' })).catch(() => update({ dna: null, dnaStatus: 'error' }));
    const phase = leagueSkin?.phase || window.App?.LeagueSkin?.getCurrent?.()?.phase;
    if (team.projWins == null && window.App?.Schedule?.buildSeason && !['complete', 'offseason'].includes(phase)) {
      Promise.resolve(window.App.Schedule.buildSeason({ league, myRoster: roster, playersData, statsData, stats2025Data: priorData })).then(result => update({ forecast: result?.summary?.remainingWeeks > 0 ? result.summary : null })).catch(() => update({ forecast: null }));
    }
    return () => { active = false; };
  }, [profileKey, league, roster, playersData, statsData, priorData, team.projWins, leagueSkin?.phase]);
  const current = read.key === profileKey ? read : {};
  const ownerName = team.ownerName || team.displayName || team.name || 'this owner';
  const intelReady = !!window.App?.LI_LOADED && String(window.App?.LI?.sourceLeagueId || '') === leagueId;
  const scouting = window.App?.OwnerScouting?.read?.({
    roster, assessment, league, ownerName,
    savedDna: current.dna, intel: intelReady ? window.App.LI : {}, intelligence: window.App?.Intelligence,
  });
  const scoutingLoading = !current.dnaStatus || current.dnaStatus === 'loading';
  const observedFacts = (scouting?.facts || []).filter(fact => fact.code !== 'trade_volume').slice(0, 2);
  const forecast = team.projWins != null && team.projLosses != null ? { projWins: team.projWins, projLosses: team.projLosses } : current.forecast;
  const posRead = items => (items || []).map(item => typeof item === 'string' ? item : item.pos || item.position).filter(Boolean).map(leagueMapPosLabel).join(' · ');
  const isMyTeam = myRosterId != null && String(myRosterId) === String(roster.roster_id);
  const openTradeCenter = () => {
    if (!isMyTeam) {
      const detail = { leagueId, season: league?.season, rosterId: roster.roster_id, view: 'finder' };
      window._wrOwnerProfileTarget = detail;
      window.dispatchEvent(new CustomEvent('wr:open-owner-profile', { detail }));
    }
    window.wrNavigateTab?.('trades');
  };
  return <React.Fragment>
    <div className="mc-team-facts">
      <div><small>Record</small><strong>{roster.settings?.wins ?? team.wins ?? '—'}–{roster.settings?.losses ?? team.losses ?? '—'}{roster.settings?.ties > 0 ? '–' + roster.settings.ties : ''}</strong></div>
      <div><small>Projected record</small><strong title="Schedule-based estimate">{forecast ? Number(forecast.projWins).toFixed(1) + '–' + Number(forecast.projLosses).toFixed(1) : '—'}</strong></div>
      <div><small>Roster health</small><strong>{assessment?.healthScore ?? '—'}</strong></div>
    </div>
    {isPro && <section className="mc-team-scout" aria-label="Owner scouting">
      <header className="mc-team-scout-heading"><b>Owner DNA</b><span className="mc-team-dna" data-dna={scouting?.key || 'NONE'} style={{ color: scouting?.color }}>{scoutingLoading ? 'Loading scouting…' : scouting?.key && scouting.key !== 'NONE' ? scouting.label : 'No established pattern'}</span></header>
      {!scoutingLoading && <React.Fragment>
        <p className="mc-team-scout-source">{scouting?.source === 'saved' ? 'Saved owner read' : scouting?.source === 'derived' ? 'Inferred from trade history' : intelReady ? scouting?.tradeCount >= 2 ? 'No clear pattern in trade history' : 'More trade history needed' : 'Trade history is loading'}{intelReady && scouting ? ` · ${scouting.tradeCount} trades on file` : ''}</p>
        {current.dnaStatus === 'error' && <p className="mc-team-scout-source">Saved owner read unavailable.</p>}
        <p className="mc-team-scout-approach"><b>Approach</b>{scouting?.approach || 'Start with a balanced offer and a clear roster benefit.'}</p>
        {intelReady && observedFacts.length > 0 && <ul className="mc-team-scout-evidence">{observedFacts.map(fact => <li key={fact.code}>{fact.detail}</li>)}</ul>}
      </React.Fragment>}
      {assessment && <dl className="mc-team-scout-fit"><div className="is-window"><dt>Window</dt><dd>{assessment.window || assessment.tier || 'Still evaluating'}</dd></div><div className="is-strengths" data-available={Boolean(posRead(assessment.strengths))}><dt>Strengths</dt><dd>{posRead(assessment.strengths) || 'No clear positional surplus'}</dd></div><div className="is-needs" data-available={Boolean(posRead(assessment.needs))}><dt>Needs</dt><dd>{posRead(assessment.needs) || 'No clear positional gap'}</dd></div></dl>}
      <button type="button" className="mc-owner-open" onClick={openTradeCenter}>{isMyTeam ? 'Open Trade Center' : 'Trade Center with ' + ownerName} →</button>
    </section>}
  </React.Fragment>;
}

function LeagueMapTab({
  // Phase 8: when `embedSubView` is set, we render ONLY that sub-view content
  // (Teams / All Players / Draft Picks / Custom Reports) without the outer header,
  // the Overview/Analyst top tabs, or the sub-view tab row. Used by AnalyticsPanel
  // after the League Map nav entry was removed.
  embedSubView,
  analyticsEmbedMode,
  leagueViewTab, setLeagueViewTab,
  leagueSelectedTeam, setLeagueSelectedTeam, teamReturnTab,
  leagueSort, setLeagueSort,
  leagueSubView, setLeagueSubView,
  leagueViewMode, setLeagueViewMode,
  lpSort, setLpSort,
  lpFilter, setLpFilter,
  // Phase 8 deferred: All Players search term (may be undefined when consumers pre-date the prop)
  lpSearch, setLpSearch,
  standings,
  currentLeague,
  leagueSkin,
  playersData,
  statsData,
  stats2025Data,
  sleeperUserId,
  myRoster,
  activeYear,
  timeRecomputeTs,
  setTimeRecomputeTs,
  getAcquisitionInfo: getAcquisitionInfoProp,
  getOwnerName: getOwnerNameProp,
  setActiveTab,
}) {
  // Defensive fallback — any render path that mounts LeagueMapTab without a
  // getAcquisitionInfo function (stale prop chain during initial mount, legacy
  // deep-link path, any future refactor) must not crash the Analytics embed.
  // Matches the pattern my-team.js:58 already uses.
  const getAcquisitionInfo = typeof getAcquisitionInfoProp === 'function'
    ? getAcquisitionInfoProp
    : () => ({ method: 'Unknown', date: '\u2014', cost: '', season: '', week: 0 });

  const _seasonCtx = React.useContext(window.App.SeasonContext) || {};
  const _sPlayerStats = _seasonCtx.playerStats || window.S?.playerStats || {};
  const _sTradedPicks = _seasonCtx.tradedPicks !== undefined ? _seasonCtx.tradedPicks : (window.S?.tradedPicks || []);
  const resolvedLeagueSkin = leagueSkin || _seasonCtx.leagueSkin || window.App?.LeagueSkin?.getCurrent?.() || null;
  const skinFeatures = resolvedLeagueSkin?.features || {};
  const normPos = window.App.normPos;

  // Phone tier (≤767, iPhone program Phase 3 — Analytics embeds): shared
  // viewport seam + kit gate. Called unconditionally (before the
  // selectedTeam early return) so hook order is stable. Kit presence
  // (wr-primitives.js loads earlier in the babel chain) is fixed for the
  // page's lifetime. Desktop/tablet output below stays byte-identical.
  const _lmVp = window.WR.useViewport();
  const _phone = !!_lmVp.isPhone && !!(window.WR && window.WR.AssetRow && window.WR.CardList);
  const teamMetricPreference = window.WR?.PlayerMetrics?.useMetrics(sleeperUserId, currentLeague?.league_id || currentLeague?.id);
  const [teamRosterSortState, setTeamRosterSortState] = React.useState(null);
  // Shared filter control — ReportSubView binds its own; this is the copy for
  // the asset ledgers (Draft Picks year/owner filters).
  const WrSelect = window.WR && window.WR.Select;

  // Scout-free vs Pro (gate-map row 15 + Q3/Q7 rulings): raw player/pick
  // tables, search/filters, saved views, power rankings, and raw health
  // numbers stay free; the team-tier assessments (ELITE/CONTENDER/…), need
  // flags, and the Custom Reports builder are Pro. wrIsPro only — never
  // canAccess.
  const isPro = typeof window.wrIsPro === 'function' ? window.wrIsPro() : true;
  const ProLock = ({ label, sub }) => (
    window.wrLockCard
      ? <div style={{ marginBottom: '12px' }} dangerouslySetInnerHTML={{ __html: window.wrLockCard(label, 'analytics_depth', sub) }} />
      : null
  );

  function calcRawPts(s) { return window.App.calcRawPts(s, currentLeague?.scoring_settings); }
  const sameId = (a, b) => a != null && b != null && String(a) === String(b);
  function getOwnerName(rosterId) {
    try {
      const supplied = typeof getOwnerNameProp === 'function' ? getOwnerNameProp(rosterId) : '';
      if (supplied && supplied !== 'Unknown') return supplied;
    } catch (_) {}
    const roster = currentLeague.rosters?.find(r => sameId(r.roster_id, rosterId) || sameId(r.owner_id, rosterId));
    const user = currentLeague.users?.find(u => sameId(u.user_id, roster?.owner_id) || sameId(u.user_id, rosterId));
    return user?.metadata?.team_name || user?.display_name || user?.username || 'Unknown';
  }

  // All Players visible columns — persisted per league.
  const LEAGUE_ID_KEY = currentLeague?.id || currentLeague?.league_id || 'default';
  const ALL_PLAYERS_COL_KEY = 'wr_all_players_cols_' + LEAGUE_ID_KEY;
  const [allPlayersCols, setAllPlayersCols] = React.useState(() => {
      try {
          const saved = JSON.parse(localStorage.getItem(ALL_PLAYERS_COL_KEY) || 'null');
          if (Array.isArray(saved) && saved.length) {
              // Drop any stored keys that aren't in the current registry — prevents
              // dead entries from silently widening the grid vs the row renderer.
              const registryKeys = new Set(ALL_PLAYERS_COLUMNS.map(c => c.key));
              const clean = saved.filter(k => registryKeys.has(k));
              if (clean.length) return clean;
          }
      } catch (_) {}
      return ALL_PLAYERS_DEFAULT_VISIBLE.slice();
  });
  const [allPlayersColPickerOpen, setAllPlayersColPickerOpen] = React.useState(false);
  React.useEffect(() => {
      try { localStorage.setItem(ALL_PLAYERS_COL_KEY, JSON.stringify(allPlayersCols)); } catch (_) {}
  }, [ALL_PLAYERS_COL_KEY, allPlayersCols]);

  // Rolling PPG window — shared with My Roster / FA so the setting is consistent.
  const [ppgWindow, setPpgWindow] = React.useState(() => { try { return localStorage.getItem('wr_ppg_window') || 'season'; } catch { return 'season'; } });
  React.useEffect(() => { try { localStorage.setItem('wr_ppg_window', ppgWindow); } catch {} }, [ppgWindow]);

  // Combined "Players & Picks" screen — which half is showing. Persisted per browser so
  // the toggle survives navigating away to another analytics sub-tab and back.
  const [phonePlayerLimit, setPhonePlayerLimit] = React.useState(50);
  const [phonePlayerTable, setPhonePlayerTable] = React.useState(false);
  React.useEffect(() => { setPhonePlayerLimit(50); }, [currentLeague?.league_id, currentLeague?.id, lpFilter, lpSearch, lpSort?.key, lpSort?.dir, ppgWindow]);
  const [assetsView, setAssetsView] = React.useState(() => { try { return localStorage.getItem('wr_assets_view') || 'players'; } catch { return 'players'; } });
  React.useEffect(() => { try { localStorage.setItem('wr_assets_view', assetsView); } catch {} }, [assetsView]);
  const [pickOwnerFilter, setPickOwnerFilter] = React.useState('all');
  const [pickStatusFilter, setPickStatusFilter] = React.useState('all');
  const [pickYearFilter, setPickYearFilter] = React.useState('all');
  const ledgerTab = embedSubView || leagueSubView;
  const ledgerVisible = ledgerTab === 'picks' || (ledgerTab === 'assets' && assetsView === 'picks');
  const ledgerFormat = resolvedLeagueSkin?.type || ({ 1: 'keeper', 2: 'dynasty' })[currentLeague?.settings?.type];
  const ledgerPlatform = currentLeague?._platform || currentLeague?._source || currentLeague?.platform || currentLeague?.provider;
  const verifyLedger = ['dynasty', 'keeper'].includes(ledgerFormat) && !currentLeague?._mfl && !currentLeague?._espn && !currentLeague?._yahoo
      && (!ledgerPlatform || String(ledgerPlatform).toLowerCase() === 'sleeper');
  const ledgerDataKey = window.App.TeamComparisonData?.contextKey(currentLeague) + ':' + (currentLeague?.draft_id || '');
  const [ledgerRead, setLedgerRead] = React.useState(null);
  const [ledgerRetry, setLedgerRetry] = React.useState(0);
  React.useEffect(() => {
      if (!ledgerVisible || !verifyLedger) return;
      let current = true, timer;
      const read = async force => {
          try {
              const result = await window.App.TeamComparisonData.load(currentLeague, { skin: resolvedLeagueSkin, force, isCurrent: () => current });
              if (!current) return;
              setLedgerRead({ key: ledgerDataKey, result });
              if (result.context?._draftInventory?.phase === 'drafting') timer = setTimeout(() => read(true), 15000);
          } catch (_) {
              if (current) setLedgerRead({ key: ledgerDataKey, result: null });
          }
      };
      read(ledgerRetry > 0);
      return () => { current = false; clearTimeout(timer); };
  }, [ledgerVisible, verifyLedger, ledgerDataKey, ledgerRetry]);
  const [, forcePpgRerender] = React.useState(0);
  React.useEffect(() => {
      const h = () => forcePpgRerender(n => n + 1);
      window.addEventListener('wr:weekly-points-loaded', h);
      return () => window.removeEventListener('wr:weekly-points-loaded', h);
  }, []);

  // ── Report Engine ─────────────────────────────────────────────────
  const REPORT_STORAGE_KEY = 'wr_custom_reports';

  function loadSavedReports() {
    try {
      const raw = localStorage.getItem(REPORT_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch(e) { /* ignore */ }
    return null;
  }

  function saveReportsToStorage(reports) {
    try { localStorage.setItem(REPORT_STORAGE_KEY, JSON.stringify(reports)); } catch(e) { /* ignore */ }
  }

  const DEFAULT_REPORTS = [
    {
      id: 'default_top_by_pos_rebuilders',
      name: 'Top Players by Position (Rebuilders)',
      dataSource: 'players',
      columns: ['name', 'pos', 'age', 'team', 'dhq', 'ppg', 'peakYrs', 'owner', 'tier'],
      filters: [{ field: 'tier', op: 'in', value: 'REBUILDING,CROSSROADS' }],
      sort: { field: 'dhq', dir: 'desc' },
      groupBy: 'pos',
      limit: 5,
    },
    {
      id: 'default_team_comparison',
      name: 'Team Comparison',
      dataSource: 'teams',
      columns: ['teamName', 'record', 'healthScore', 'tier', 'totalDHQ', 'avgAge', 'eliteCount'],
      filters: [],
      sort: { field: 'healthScore', dir: 'desc' },
      groupBy: null,
      limit: null,
    },
  ];

  function getPlayerColumns() {
    return [
      { key: 'name', label: 'Name' },
      { key: 'pos', label: 'Pos' },
      { key: 'age', label: 'Age' },
      { key: 'team', label: 'NFL Team' },
      { key: 'dhq', label: 'DHQ' },
      { key: 'ppg', label: 'PPG' },
      { key: 'projWk', label: 'Proj (Wk)' },
      { key: 'rosValue', label: 'ROS Value' },
      { key: 'peakYrs', label: 'Peak Yrs' },
      { key: 'owner', label: 'Owner' },
      { key: 'tier', label: 'Owner Tier' },
      { key: 'contend', label: 'Playoff Status' },
      { key: 'acquired', label: 'Acquired' },
      // Usage stats — beyond PPG, from window.App.StatCatalog
      // (js/shared/stat-catalog.js) off the season-aggregate raw stat line.
      { key: 'targets', label: 'Targets/Gm' },
      { key: 'snapPct', label: 'Snap %' },
      { key: 'rzTouches', label: 'RZ Touches/Gm' },
      { key: 'ypr', label: 'Yds/Rec' },
      { key: 'airYd', label: 'Air Yards' },
      { key: 'cmpPct', label: 'Comp %' },
      // Deep historical analytics — multi-season trend + delta, off the last
      // 2 completed seasons plus the current one (whichever are cached; see
      // StatCatalog.ensureHistSeason). Delta is signed and sortable/filterable, so
      // "snap% rose > 15pts the last 2 years" is a buildable report.
      { key: 'ppgTrend', label: 'PPG Trend (3yr)' },
      { key: 'ppgDelta', label: 'PPG Δ % (3yr)' },
      { key: 'usageTrend', label: 'Usage Trend (3yr, position stat)' },
      { key: 'usageDelta', label: 'Usage Δ (3yr, position stat)' },
    ];
  }

  function getTeamColumns() {
    return [
      { key: 'teamName', label: 'Team' },
      { key: 'record', label: 'Record' },
      { key: 'healthScore', label: 'Health' },
      { key: 'tier', label: 'Tier' },
      { key: 'totalDHQ', label: 'Total DHQ' },
      { key: 'avgAge', label: 'Avg Age' },
      { key: 'eliteCount', label: 'Elite Players' },
    ];
  }

  function getFilterableFields(dataSource) {
    if (dataSource === 'players') return ['pos', 'age', 'dhq', 'ppg', 'projWk', 'rosValue', 'peakYrs', 'team', 'owner', 'tier', 'contend', 'targets', 'snapPct', 'rzTouches', 'ypr', 'airYd', 'cmpPct', 'ppgDelta', 'usageDelta'];
    return ['healthScore', 'tier', 'totalDHQ', 'avgAge', 'eliteCount'];
  }

  function getFilterOps() {
    return [
      { key: 'eq', label: '=' },
      { key: 'neq', label: '!=' },
      { key: 'gt', label: '>' },
      { key: 'lt', label: '<' },
      { key: 'gte', label: '>=' },
      { key: 'lte', label: '<=' },
      { key: 'in', label: 'IN (comma sep)' },
    ];
  }

  // Phase 8 deferred: enumerated option sets so Custom Reports filter values are dropdowns
  // instead of free text. Each key maps the field name to the allowed values.
  function getFilterOptionSet(field) {
    switch (field) {
      case 'pos':   return ['QB','RB','WR','TE','K','DEF','DL','LB','DB'];
      case 'tier':  return ['ELITE','CONTENDER','CROSSROADS','REBUILDING'];
      case 'contend': return ['In', 'Bubble', 'Out'];
      case 'owner': {
        try {
          const users = (window.S?.leagues?.[0]?.users) || (window.App?.LI?.leagueUsers) || [];
          const names = new Set();
          (window.S?.rosters || []).forEach(r => {
              const u = users.find(x => x.user_id === r.owner_id);
              if (u) names.add(u.display_name || u.username || '');
          });
          return Array.from(names).filter(Boolean).sort();
        } catch (e) { return []; }
      }
      case 'team': {
        // NFL team abbreviations
        return ['ARI','ATL','BAL','BUF','CAR','CHI','CIN','CLE','DAL','DEN','DET','GB','HOU','IND','JAX','KC','LAC','LAR','LV','MIA','MIN','NE','NO','NYG','NYJ','PHI','PIT','SEA','SF','TB','TEN','WAS','FA'];
      }
      default: return null; // field isn't enumerated — caller falls back to free-text input
    }
  }

  function runReport(config) {
    const allAssessments = (typeof window.assessAllTeamsFromGlobal === 'function' ? window.assessAllTeamsFromGlobal() : []).filter(a => a && a.rosterId);
    const scores = window.App?.PlayerValue?.valueMap ? window.App.PlayerValue.valueMap() : (window.App?.LI?.playerScores || {});
    const rosters = currentLeague?.rosters || [];
    const users = currentLeague?.users || [];

    function ownerNameForRoster(rid) {
      const r = rosters.find(ro => ro.roster_id === rid);
      const u = users.find(us => us.user_id === r?.owner_id);
      return u?.display_name || u?.username || 'Unknown';
    }

    function assessForRoster(rid) {
      return typeof window.assessTeamFromGlobal === 'function' ? window.assessTeamFromGlobal(rid) : null;
    }

    let rows = [];

    // Playoff contention per roster — rank by record then points-for vs slots.
    const playoffSlots = Number((currentLeague?.settings || {}).playoff_teams) || Math.max(2, Math.round((rosters.length || 12) / 2));
    const standRows = (Array.isArray(standings) && standings.length) ? standings : rosters.map(r => ({ rosterId: r.roster_id, userId: r.owner_id, wins: r.settings?.wins || 0, pointsFor: r.settings?.fpts || 0 }));
    const rankList = standRows.map(s => {
      let rid = s.rosterId;
      if (rid == null && s.userId != null) { const rr = rosters.find(ro => String(ro.owner_id) === String(s.userId)); rid = rr && rr.roster_id; }
      return { rid: String(rid), wins: Number(s.wins) || 0, pf: Number(s.pointsFor || s.fpts || 0) };
    }).sort((a, b) => (b.wins - a.wins) || (b.pf - a.pf));
    const contendByRoster = {};
    const bubbleEdge = playoffSlots + Math.max(1, Math.round((rosters.length || 12) * 0.17));
    rankList.forEach((s, i) => { contendByRoster[s.rid] = (i + 1) <= playoffSlots ? 'In' : (i + 1) <= bubbleEdge ? 'Bubble' : 'Out'; });

    if (config.dataSource === 'players') {
      // Historical trend/delta columns — kick off (or reuse) the last 2
      // completed seasons' league-wide stat blobs via the shared cache in
      // js/shared/stat-catalog.js. Missing/loading seasons just mean those
      // years drop out of the trend for now; re-running the report after
      // ReportSubView's wr:hist-season-loaded listener fills them in without
      // a manual reload.
      const _histSC = window.App?.StatCatalog;
      const _season = Number(currentLeague?.season) || new Date().getFullYear();
      const _y1 = _season - 1, _y2 = _season - 2;
      if (_histSC) { _histSC.ensureHistSeason(_y1); _histSC.ensureHistSeason(_y2); }
      const _h1 = _histSC ? _histSC.historicalSeason(_y1) : null, _h2 = _histSC ? _histSC.historicalSeason(_y2) : null;
      rosters.forEach(r => {
        const ownerName = ownerNameForRoster(r.roster_id);
        const assess = assessForRoster(r.roster_id);
        (r.players || []).forEach(pid => {
          const p = playersData[pid]; if (!p) return;
          const pos = normPos(p.position) || p.position;
          const dhq = scores[pid] || 0;
          const st = statsData[pid] || {};
          const ppg = st.gp > 0 ? +(calcRawPts(st) / st.gp).toFixed(1) : 0;
          const pw = window.App?.peakWindows?.[pos];
          const peakYrs = (pw && p.age) ? Math.max(0, pw[1] - p.age) : null;
          const acq = getAcquisitionInfo(pid, r.roster_id);
          const acqLabel = acq?.type === 'draft' ? ('Draft R' + (acq.round || '?')) : acq?.type === 'trade' ? 'Trade' : acq?.type === 'add' ? 'FA' : '\u2014';
          let projWk = 0;
          if (window.App?.WeeklyProj?.projectPlayer) {
            try { const prj = window.App.WeeklyProj.projectPlayer(pid, { playersData, statsData, priorData: stats2025Data || {}, scoring: currentLeague?.scoring_settings || {}, week: window.App.WeeklyProj.currentWeek ? window.App.WeeklyProj.currentWeek() : (window.S?.currentWeek || 1) }); projWk = (prj && prj.points) ? +((prj.points.median) || 0).toFixed(1) : 0; } catch (e) { projWk = 0; }
          }
          const rosValue = (window.App?.PlayerValue?.getValue) ? window.App.PlayerValue.getValue(pid) : dhq;
          const SC = window.App?.StatCatalog;
          const rnd1 = v => v == null ? null : +v.toFixed(1);
          const pct100 = v => v == null ? null : Math.round(v * 100);
          const targets = SC ? rnd1(SC.computeStat('targets', st, { perGame: true })) : null;
          const snapPct = SC ? pct100(SC.computeStat(['DL', 'LB', 'DB'].includes(pos) ? 'defSnapPct' : 'snapPct', st)) : null;
          const rzTouches = SC ? rnd1(SC.computeStat('rzTouches', st, { perGame: true })) : null;
          const ypr = SC ? rnd1(SC.computeStat('ypr', st)) : null;
          const airYd = SC ? Math.round(SC.computeStat('airYd', st) || 0) || null : null;
          const cmpPct = SC ? pct100(SC.computeStat('cmpPct', st)) : null;

          // Historical trend/delta — PPG (universal) + this player's own
          // position signature stat (targets for a WR, CMP% for a QB, etc.),
          // across whichever of [y2, y1, current] seasons are actually
          // cached. Same underlying idea as the player card's trend panel,
          // just computed for a whole filtered report instead of one player.
          const rawY2 = _h2 ? _h2[pid] : null, rawY1 = _h1 ? _h1[pid] : null;
          const ppgOf = raw => { const gp = Number(raw?.gp) || 0; return gp > 0 ? +(calcRawPts(raw) / gp).toFixed(1) : null; };
          const ppgPts = [[_y2, rawY2], [_y1, rawY1], [_season, st]]
            .map(([yr, raw]) => ({ yr, v: raw ? ppgOf(raw) : null }))
            .filter(pt => pt.v != null);
          const ppgT = _histSC ? _histSC.trendCalc(ppgPts, 'dec1') : { text: null, delta: null };
          const topStat = SC ? SC.getTopStat(pos) : null;
          const usagePts = topStat ? [[_y2, rawY2], [_y1, rawY1], [_season, st]]
            .map(([yr, raw]) => ({ yr, v: raw ? SC.computeStat(topStat.key, raw, { perGame: true }) : null }))
            .filter(pt => pt.v != null) : [];
          const usageT = (topStat && _histSC) ? _histSC.trendCalc(usagePts, topStat.format) : { text: null, delta: null };

          rows.push({
            name: p.full_name || ((p.first_name || '') + ' ' + (p.last_name || '')).trim(),
            pos, age: p.age || null, team: p.team || 'FA', dhq, ppg, projWk, rosValue,
            peakYrs, owner: ownerName, tier: assess?.tier || 'N/A',
            contend: contendByRoster[String(r.roster_id)] || 'N/A',
            acquired: acqLabel, pid, rosterId: r.roster_id,
            targets, snapPct, rzTouches, ypr, airYd, cmpPct,
            ppgTrend: ppgT.text, ppgDelta: ppgT.delta,
            usageTrend: usageT.text, usageDelta: usageT.delta, usageLabel: topStat ? topStat.short : null,
            usageIsPct: topStat ? topStat.format === 'pct' : false,
          });
        });
      });
    } else {
      // teams
      rosters.forEach(r => {
        const ownerName = ownerNameForRoster(r.roster_id);
        const assess = assessForRoster(r.roster_id);
        const st = standings.find(s => {
          const matchR = rosters.find(ro => ro.owner_id === s.userId);
          return matchR?.roster_id === r.roster_id;
        });
        const playerIds = r.players || [];
        const totalDHQ = playerIds.reduce((s, pid) => s + (scores[pid] || 0), 0);
        const ages = playerIds.map(pid => playersData[pid]?.age).filter(a => a && a > 18 && a < 45);
        const avgAge = ages.length > 0 ? +((ages.reduce((s, a) => s + a, 0) / ages.length).toFixed(1)) : null;
        const eliteCount = typeof window.App?.countElitePlayers === 'function'
          ? window.App.countElitePlayers(playerIds)
          : playerIds.filter(pid => (scores[pid] || 0) >= 7000).length;
        rows.push({
          teamName: ownerName,
          record: (st?.wins ?? r.settings?.wins ?? 0) + '-' + (st?.losses ?? r.settings?.losses ?? 0),
          healthScore: assess?.healthScore || 0,
          tier: assess?.tier || 'N/A',
          totalDHQ, avgAge, eliteCount, rosterId: r.roster_id,
        });
      });
    }

    // Apply filters
    (config.filters || []).forEach(f => {
      if (!f.field || !f.op || (f.value === '' && f.value !== 0)) return;
      rows = rows.filter(row => {
        const val = row[f.field];
        const cmp = isNaN(Number(f.value)) ? f.value : Number(f.value);
        const numVal = typeof val === 'number' ? val : (isNaN(Number(val)) ? val : Number(val));
        switch (f.op) {
          case 'eq': return String(val).toLowerCase() === String(cmp).toLowerCase();
          case 'neq': return String(val).toLowerCase() !== String(cmp).toLowerCase();
          case 'gt': return numVal > cmp;
          case 'lt': return numVal < cmp;
          case 'gte': return numVal >= cmp;
          case 'lte': return numVal <= cmp;
          case 'in': {
            const vals = String(f.value).split(',').map(v => v.trim().toUpperCase());
            return vals.includes(String(val).toUpperCase());
          }
          default: return true;
        }
      });
    });

    // Sort
    if (config.sort && config.sort.field) {
      const sf = config.sort.field;
      const dir = config.sort.dir === 'asc' ? 1 : -1;
      rows.sort((a, b) => {
        const av = a[sf], bv = b[sf];
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
        return String(av).localeCompare(String(bv)) * dir;
      });
    }

    // Group + limit
    if (config.groupBy) {
      const groups = {};
      rows.forEach(r => {
        const key = String(r[config.groupBy] ?? 'Other');
        if (!groups[key]) groups[key] = [];
        groups[key].push(r);
      });
      let finalRows = [];
      Object.entries(groups).forEach(([groupKey, groupRows]) => {
        const limited = config.limit ? groupRows.slice(0, config.limit) : groupRows;
        finalRows.push({ _groupHeader: true, _groupKey: groupKey, _count: groupRows.length });
        finalRows = finalRows.concat(limited);
      });
      rows = finalRows;
    } else if (config.limit) {
      rows = rows.slice(0, config.limit);
    }

    const columnsAvail = config.dataSource === 'players' ? getPlayerColumns() : getTeamColumns();
    const columns = columnsAvail.filter(c => (config.columns || []).includes(c.key));

    return { rows, columns };
  }

  // ── end Report Engine ────────────────────────────────────────────

  const selectedTeam = leagueSelectedTeam;
  const setSelectedTeam = setLeagueSelectedTeam;

  if (selectedTeam) {
    return renderTeamRoster(selectedTeam);
  }

  const sortedStandings = [...standings].sort((a, b) => {
    if (leagueSort === 'dhq') {
      const rA = currentLeague.rosters.find(r => r.owner_id === a.userId);
      const rB = currentLeague.rosters.find(r => r.owner_id === b.userId);
      const dhqA = (rA?.players || []).reduce((s, pid) => s + ((window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0))), 0);
      const dhqB = (rB?.players || []).reduce((s, pid) => s + ((window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0))), 0);
      return dhqB - dhqA;
    }
    if (leagueSort === 'champs') {
      const champs = window.App?.LI?.championships || {};
      const rA = currentLeague.rosters.find(r => r.owner_id === a.userId);
      const rB = currentLeague.rosters.find(r => r.owner_id === b.userId);
      const aChamps = Object.values(champs).filter(c => c.champion === rA?.roster_id).length;
      const bChamps = Object.values(champs).filter(c => c.champion === rB?.roster_id).length;
      return bChamps - aChamps;
    }
    if (leagueSort === 'health') {
      const rA = currentLeague.rosters.find(r => r.owner_id === a.userId);
      const rB = currentLeague.rosters.find(r => r.owner_id === b.userId);
      const hsA = (typeof window.assessTeamFromGlobal === 'function' ? window.assessTeamFromGlobal(rA?.roster_id) : null)?.healthScore || 0;
      const hsB = (typeof window.assessTeamFromGlobal === 'function' ? window.assessTeamFromGlobal(rB?.roster_id) : null)?.healthScore || 0;
      return hsB - hsA;
    }
    // default: wins
    if (b.wins !== a.wins) return b.wins - a.wins;
    return b.losses - a.losses;
  });
  const sortBtnStyle = (active) => ({
    padding: '4px 12px', borderRadius: 'var(--card-radius-sm, 8px)', cursor: 'pointer', fontFamily: 'var(--font-body)', fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', transition: 'all 0.15s',
    border: '1px solid ' + (active ? 'var(--gold)' : 'var(--acc-line2, rgba(212,175,55,0.3))'),
    background: active ? 'var(--gold)' : 'transparent',
    color: active ? 'var(--black)' : 'var(--gold)',
  });

  function openLeagueTeamContext(team, roster) {
    const resolvedRoster = roster || currentLeague.rosters?.find(r => sameId(r.roster_id, team?.rosterId) || sameId(r.owner_id, team?.userId) || sameId(r.owner_id, team?.ownerId));
    if (!resolvedRoster) return;
    const standingTeam = sortedStandings.find(t => sameId(t.userId, resolvedRoster.owner_id) || sameId(t.rosterId, resolvedRoster.roster_id)) || {};
    setLeagueViewMode('roster');
    setSelectedTeam({
      ...standingTeam,
      ...team,
      roster: resolvedRoster,
      rosterId: resolvedRoster.roster_id,
      userId: resolvedRoster.owner_id,
      displayName: team?.displayName || team?.teamName || standingTeam.displayName || getOwnerName(resolvedRoster.roster_id),
    });
  }

  function handleLeagueTeamKey(e, team, roster) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openLeagueTeamContext(team, roster);
  }

  function openTeamContext(row) {
    if (!row?.rosterId) return;
    const roster = currentLeague.rosters?.find(r => sameId(r.roster_id, row.rosterId));
    openLeagueTeamContext({
      rosterId: row.rosterId,
      displayName: row.teamName,
      teamName: row.teamName,
      wins: row.wins,
      losses: row.losses,
    }, roster);
  }

  function openPickContext(row) {
    if (!row) return;
    const detail = {
      context: 'league_pick_ledger',
      year: row.year,
      round: row.round,
      label: row.year + ' projected ' + row.label,
      status: row.status,
      value: row.value || 0,
      traded: !!row.traded,
      isMine: !!row.isMyPick,
      originalRosterId: row.originalRid,
      currentOwnerRosterId: row.currentOwnerRid,
      originalOwnerName: getOwnerName(row.originalRid),
      currentOwnerName: getOwnerName(row.currentOwnerRid),
    };
    window._wrDraftPickFocus = detail;
    try { window.dispatchEvent(new CustomEvent('wr:open-draft-pick-context', { detail })); } catch (_) {}
    if (typeof setActiveTab === 'function') setActiveTab('draft');
    else if (typeof window.wrNavigateTab === 'function') window.wrNavigateTab('draft');
  }

  function handlePickRowKey(e, row) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    openPickContext(row);
  }

  function pickRowProps(row) {
    return {
      role: 'button',
      tabIndex: 0,
      title: 'Open draft pick context',
      onClick: () => openPickContext(row),
      onKeyDown: (e) => handlePickRowKey(e, row),
    };
  }

  // Phase 8: when Analytics embeds this component, force the requested sub-view
  // and skip the outer chrome entirely. We still use all the local helpers/state.
  const _isEmbed = !!embedSubView;
  const _analyticsEmbed = !!analyticsEmbedMode;
  const _activeSubView = _isEmbed ? embedSubView : leagueSubView;
  const _activeViewTab = _isEmbed ? 'analyst' : leagueViewTab;
  const _leagueViewLabels = { overview: 'Overview', analyst: 'Analyst' };
  const _leagueViewContext = {
    overview: 'Every team, asset, and competitive position in one scan.',
    analyst: 'Players, picks, reports, and saved league-map views.'
  };

  return (
    <div className={_phone ? 'la-mobile la-league-map' : undefined} style={{ padding: _isEmbed || _phone ? '0' : '16px' }}>
      {/* ── PHONE TIER (≤767) — iPhone plan Phase 2 item 14 (Analytics embed).
          The dense asset/report ledgers keep their desktop inline styles and
          get min-width scroll containers + a sticky label column via class
          hooks only, so ≥768 (tablet/desktop) is pixel-identical. Sticky
          cells need SOLID backgrounds: the hex values are the composites of
          the semi-transparent gold tints over the --black (#121217) /
          --off-black (#1B1B22) cards they sit on. ── */}
      <style>{`
        @media (max-width: 767px) {
            /* All Players ledger (free tier): already a min-width scroll table
               (iPad pass) — pin the name column (3rd cell: # · avatar · name). */
            .lm-ap-head > :nth-child(3), .lm-ap-row > :nth-child(3) {
                position: sticky; left: 0; z-index: 1;
                background: var(--black, #121217);
                box-shadow: 6px 0 8px -6px rgba(0,0,0,0.6);
            }
            .lm-ap-head > :nth-child(3) { background: #221f1a; }
            .lm-ap-row.is-hl > :nth-child(3) { background: #1a1818; }

            /* Draft Picks ledger (free tier): 240px of fixed columns + two 1fr
               owner columns crush inside an overflow:hidden card at 375 — the
               card becomes the scroll container, grids get a real min width,
               and the Pick label pins. */
            .lm-pk-card { overflow-x: auto !important; overflow-y: hidden !important; -webkit-overflow-scrolling: touch; }
            .lm-pk-head, .lm-pk-row { min-width: 560px; }
            .lm-pk-head > :nth-child(1), .lm-pk-row > :nth-child(1) {
                position: sticky; left: 0; z-index: 1;
                background: var(--black, #121217);
                box-shadow: 6px 0 8px -6px rgba(0,0,0,0.6);
            }
            .lm-pk-head > :nth-child(1) { background: #221f1a; }
            .lm-pk-row.is-hl > :nth-child(1) { background: #1a1818; }

            /* Saved-report view (Pro): N × 1fr columns crush at 375. Fixed
               implicit tracks keep every row's columns aligned (each row is
               its own grid); width:max-content extends header/rows past the
               scrolling card; min-width:100% keeps narrow reports full-bleed. */
            .lm-rp-card { overflow-x: auto !important; overflow-y: hidden !important; -webkit-overflow-scrolling: touch; }
            .lm-rp-head, .lm-rp-row {
                grid-template-columns: 132px !important;
                grid-auto-flow: column;
                grid-auto-columns: 104px;
                width: max-content;
                min-width: 100%;
            }
            .lm-rp-head > :nth-child(1), .lm-rp-row > :nth-child(1) {
                position: sticky; left: 0; z-index: 1;
                background: var(--black, #121217);
                box-shadow: 6px 0 8px -6px rgba(0,0,0,0.6);
            }
            .lm-rp-head > :nth-child(1) { background: #221f1a; }
            /* The un-classed rows wrapper is only card-wide; widen it to the
               scroll width so group-header bands span the whole table instead
               of stopping at the viewport edge mid-scroll. */
            .lm-rp-card > div:last-child { width: max-content; min-width: 100%; }

            /* Report-builder live preview (Pro): same fixed-track treatment via
               its existing classes; the un-classed wrapper div (not the
               evidence head) is the scroll container. */
            .analytics-report-preview > div:not(.analytics-evidence-head) { overflow-x: auto; -webkit-overflow-scrolling: touch; }
            .analytics-report-preview-head, .analytics-report-preview-row {
                grid-template-columns: 132px !important;
                grid-auto-flow: column;
                grid-auto-columns: 104px;
                width: max-content;
                min-width: 100%;
            }
            .analytics-report-preview-head > span:first-child, .analytics-report-preview-row > span:first-child {
                position: sticky; left: 0; z-index: 1;
                background: var(--off-black, #1B1B22);
                box-shadow: 6px 0 8px -6px rgba(0,0,0,0.6);
            }
            .analytics-report-preview-head > span:first-child { background: #292624; }
        }
      `}</style>
      {!_isEmbed && <>
      <div className="wr-module-strip">
        <div className="wr-module-context">
          <span>League Map</span>
          <strong>{_leagueViewLabels[_activeViewTab]}</strong>
          <em>{_leagueViewContext[_activeViewTab]}</em>
        </div>
        <div className="wr-module-actions">
        <div className="wr-module-nav">
        <button className={leagueViewTab === 'overview' ? 'is-active' : ''} onClick={() => setLeagueViewTab('overview')}>Overview</button>
        <button className={leagueViewTab === 'analyst' ? 'is-active' : ''} onClick={() => setLeagueViewTab('analyst')}>Analyst</button>
        </div>
        </div>
      </div>
      </>}

      {/* League Overview */}
      {_activeViewTab === 'overview' && (() => {
        // Assess all teams
        const allAssessments = (typeof window.assessAllTeamsFromGlobal === 'function' ? window.assessAllTeamsFromGlobal() : [])
          .filter(a => a && a.rosterId);
        if (!allAssessments.length) return <div style={{ padding: '24px', textAlign: 'center', color: 'var(--silver)' }}>Loading league intelligence...</div>;

        // Group by tier
        const tiers = { ELITE: [], CONTENDER: [], CROSSROADS: [], REBUILDING: [] };
        allAssessments.forEach(a => { if (tiers[a.tier]) tiers[a.tier].push(a); });

        // Sort by health within each tier
        Object.values(tiers).forEach(arr => arr.sort((a, b) => b.healthScore - a.healthScore));

        // Health rankings (all teams sorted)
        const ranked = [...allAssessments].sort((a, b) => b.healthScore - a.healthScore);

        // Phase 8 deferred: tradeTargets computation removed along with the Top Trade Targets card.

        // Power balance — top 3 teams for radar
        const top3 = ranked.slice(0, 3);
        const tierColors = { ELITE: 'var(--k-d4af37, #d4af37)', CONTENDER: 'var(--k-2ecc71, #2ecc71)', CROSSROADS: 'var(--k-f0a500, #f0a500)', REBUILDING: 'var(--k-e74c3c, #e74c3c)' };

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Tier Overview — competitive-tier assessments are Pro (Q7);
                power rankings below stay free (ranking, not advice). */}
            {!isPro && <ProLock label="Competitive Tiers" sub="Where every team sits — ELITE, CONTENDER, CROSSROADS, REBUILDING — is a Pro read." />}
            {isPro && <div>
              <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.125rem', fontWeight: 600, color: 'var(--gold)', letterSpacing: '0.06em', marginBottom: '10px' }}>COMPETITIVE TIERS</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px' }}>
                {Object.entries(tiers).map(([tierName, teams]) => (
                  <div key={tierName} className="wr-glass" style={{ background: 'var(--black)', border: '2px solid ' + (tierColors[tierName] || 'var(--k-666666, #666666)') + '44', borderRadius: 'var(--card-radius, 10px)', padding: '14px', borderLeft: '4px solid ' + (tierColors[tierName] || 'var(--k-666666, #666666)') }}>
                    <div style={{ fontFamily: 'var(--font-title)', fontSize: '1rem', color: tierColors[tierName], marginBottom: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      {tierName}
                      <span style={{ fontSize: '0.74rem', fontFamily: 'var(--font-body)', color: 'var(--silver)', fontWeight: 400 }}>{teams.length} team{teams.length !== 1 ? 's' : ''}</span>
                    </div>
                    {teams.length === 0 ? <div style={{ fontSize: '0.78rem', color: 'var(--silver)', opacity: 0.5 }}>None</div> : teams.map(t => (
                      <div key={t.rosterId} className={t.ownerId === sleeperUserId ? 'wr-my-row' : undefined} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0', borderBottom: '1px solid var(--ov-3, rgba(255,255,255,0.04))', borderRadius: 'var(--card-radius-xs, 5px)' }}>
                        <span style={{ fontSize: '0.82rem', color: 'var(--white)', fontWeight: t.ownerId === sleeperUserId ? 700 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{t.ownerName}{t.ownerId === sleeperUserId ? ' (You)' : ''}</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '0.74rem', color: 'var(--silver)' }}>{t.wins}-{t.losses}</span>
                          {typeof MiniDonut !== 'undefined' && React.createElement(MiniDonut, { value: t.healthScore, size: 28, thickness: 3 })}
                          <span style={{ fontSize: '0.78rem', fontWeight: 700, color: tierColors[tierName] }}>{t.healthScore}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>}

            {/* Power Rankings — 3 views */}
            {(() => {
              const rp = currentLeague?.roster_positions || [];
              // Contender: by optimal PPG
              const contenderRanked = [...allAssessments].map(t => {
                const r = currentLeague.rosters?.find(r2 => r2.roster_id === t.rosterId);
                const ppg = typeof window.App?.calcOptimalPPG === 'function' ? window.App.calcOptimalPPG(r?.players || [], playersData, _sPlayerStats, rp) : 0;
                return { ...t, ppg };
              }).sort((a, b) => b.ppg - a.ppg);
              // Dynasty: by total DHQ
              const dynastyRanked = [...allAssessments].map(t => {
                const r = currentLeague.rosters?.find(r2 => r2.roster_id === t.rosterId);
                const totalDhq = (r?.players || []).reduce((s, pid) => s + ((window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0))), 0);
                return { ...t, totalDhq };
              }).sort((a, b) => b.totalDhq - a.totalDhq);

              const views = [
                { key: 'blended', label: 'Blended', data: ranked, valFn: t => t.healthScore, fmtFn: v => v, colFn: v => v >= 90 ? 'var(--gold)' : v >= 80 ? 'var(--good)' : v >= 70 ? 'var(--warn)' : 'var(--bad)', subFn: t => t.tier },
                { key: 'contender', label: 'Contender', data: contenderRanked, valFn: t => t.ppg, fmtFn: v => v > 0 ? v.toFixed(1) : '\u2014', colFn: (v, i) => i < 3 ? 'var(--good)' : i < 8 ? 'var(--silver)' : 'var(--bad)', subFn: t => (t.ppg > 0 ? t.ppg.toFixed(1) + ' PPG' : '') },
                { key: 'dynasty', label: 'Dynasty', data: dynastyRanked, valFn: t => t.totalDhq, fmtFn: v => v > 0 ? (v/1000).toFixed(1)+'K' : '\u2014', colFn: (v, i) => i < 3 ? 'var(--good)' : i < 8 ? 'var(--silver)' : 'var(--bad)', subFn: t => (t.totalDhq > 0 ? t.totalDhq.toLocaleString() + ' DHQ' : '') },
              ];
              const prView = window._wrPrView || 'blended';
              const view = views.find(v => v.key === prView) || views[0];

              return <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                  <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.125rem', fontWeight: 600, color: 'var(--gold)', letterSpacing: '0.06em' }}>POWER RANKINGS</div>
                  <div style={{ display: 'flex', gap: '4px', marginLeft: 'auto' }}>
                    {views.map(v => <button key={v.key} onClick={() => { window._wrPrView = v.key; setTimeRecomputeTs(Date.now()); }} style={{ padding: '3px 10px', fontSize: 'var(--text-micro, 0.6875rem)', fontFamily: 'var(--font-body)', borderRadius: 'var(--card-radius-xs, 5px)', cursor: 'pointer', border: '1px solid ' + (prView === v.key ? 'var(--acc-line3, rgba(212,175,55,0.4))' : 'var(--ov-5, rgba(255,255,255,0.08))'), background: prView === v.key ? 'var(--acc-fill2, rgba(212,175,55,0.12))' : 'transparent', color: prView === v.key ? 'var(--gold)' : 'var(--silver)' }}>{v.label}</button>)}
                  </div>
                </div>
                <div style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius, 10px)', overflow: 'hidden' }}>
                  {(() => {
                    const top5 = view.data.slice(0, 5);
                    const myIdx = view.data.findIndex(t => t.ownerId === sleeperUserId);
                    const showMe = myIdx >= 5;
                    const displayData = showMe ? [...top5, view.data[myIdx]] : top5;
                    const remaining = view.data.length - displayData.length;
                    return <React.Fragment>
                      {displayData.map((t, di) => {
                        const i = view.data.indexOf(t);
                        const isMe = t.ownerId === sleeperUserId;
                        const val = view.valFn(t);
                        const maxVal = view.valFn(view.data[0]) || 1;
                        const pct = Math.min(100, Math.round((val / maxVal) * 100));
                        return (
                          <div key={t.rosterId} className={isMe ? 'wr-my-row' : undefined} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 10px', borderBottom: '1px solid var(--ov-2, rgba(255,255,255,0.03))', background: isMe ? 'var(--acc-fill1, rgba(212,175,55,0.04))' : 'transparent', ...(showMe && di === 5 ? { borderTop: '1px dashed var(--acc-line1, rgba(212,175,55,0.2))' } : {}) }}>
                            <span style={{ fontFamily: 'var(--font-body)', fontSize: '0.78rem', color: i < 3 ? 'var(--gold)' : 'var(--silver)', width: '20px', textAlign: 'center' }}>{i + 1}</span>
                            <div style={{ flex: 1, overflow: 'hidden' }}>
                              <span style={{ fontSize: '0.78rem', fontWeight: isMe ? 700 : 500, color: isMe ? 'var(--gold)' : 'var(--white)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.ownerName}{isMe ? ' (You)' : ''}</span>
                            </div>
                            {/* Tier label = competitive-tier read → Pro; the ranking itself stays free (Q7). */}
                            {isPro && <span style={{ fontSize: 'var(--text-micro, 0.6875rem)', color: 'var(--silver)', opacity: 0.6, flexShrink: 0 }}>{t.tier}</span>}
                            <div style={{ width: '60px', height: '5px', borderRadius: '3px', background: 'var(--ov-4, rgba(255,255,255,0.06))', overflow: 'hidden', flexShrink: 0 }}>
                              <div style={{ width: pct + '%', height: '100%', borderRadius: '3px', background: view.colFn(val, i) }}></div>
                            </div>
                            <span style={{ fontSize: '0.78rem', fontWeight: 700, fontFamily: 'var(--font-body)', color: view.colFn(val, i), width: '36px', textAlign: 'right' }}>{view.fmtFn(val)}</span>
                          </div>
                        );
                      })}
                      {remaining > 0 && <div style={{ padding: '6px 10px', fontSize: '0.72rem', color: 'var(--silver)', opacity: 0.5, textAlign: 'center' }}>and {remaining} more teams</div>}
                    </React.Fragment>;
                  })()}
                </div>
              </div>;
            })()}

            {/* Phase 8 deferred: Top Trade Targets card removed per user feedback (2026-04-18).
                The Overview mode is unreachable after League Map was pulled from the nav,
                but dead code here was still evaluating tradeTargets on every render. */}

          </div>
        );
      })()}

      {/* Analyst View: Teams / All Players / Draft Picks / Custom Reports */}
      {_activeViewTab === 'analyst' && <React.Fragment>
      {/* Sub-view tab bar — hidden when embedded inside Analytics (Analytics provides its own tabs) */}
      {!_isEmbed && <div className="wr-module-nav" style={{ marginBottom: '12px' }}>
        <button className={leagueSubView === 'players' ? 'is-active' : ''} onClick={() => setLeagueSubView('players')}>All Players</button>
        <button className={leagueSubView === 'picks' ? 'is-active' : ''} onClick={() => setLeagueSubView('picks')}>Draft Picks</button>
        <button className={leagueSubView === 'reports' ? 'is-active' : ''} onClick={() => setLeagueSubView('reports')}>Custom Reports</button>
      </div>}
      {/* Combined Players & Picks screen (Analytics 'assets' sub-tab): internal segmented toggle.
          Phone (≤767): same setAssetsView state re-poured as the shared P2 .wr-seg;
          desktop/tablet keep the module-nav pills byte-identical. */}
      {_activeSubView === 'assets' && (_phone ? (
        <div className="wr-seg" style={{ marginBottom: '12px' }}>
          <button className={assetsView === 'players' ? 'is-on' : ''} onClick={() => setAssetsView('players')}>Players</button>
          <button className={assetsView === 'picks' ? 'is-on' : ''} onClick={() => setAssetsView('picks')}>Picks</button>
        </div>
      ) : <div className="wr-module-nav" style={{ marginBottom: '12px' }}>
        <button className={assetsView === 'players' ? 'is-active' : ''} onClick={() => setAssetsView('players')}>All Players</button>
        <button className={assetsView === 'picks' ? 'is-active' : ''} onClick={() => setAssetsView('picks')}>Draft Picks</button>
      </div>)}
      {_activeSubView === 'teams' && (<div>
      <div className="wr-module-toolbar">
        <span className="wr-module-toolbar-label">Sort</span>
        <div className="wr-module-nav">
        <button className={leagueSort === 'wins' ? 'is-active' : ''} onClick={() => setLeagueSort('wins')}>Wins</button>
        <button className={leagueSort === 'dhq' ? 'is-active' : ''} onClick={() => setLeagueSort('dhq')}>DHQ Value</button>
        <button className={leagueSort === 'health' ? 'is-active' : ''} onClick={() => setLeagueSort('health')}>Health Score</button>
        <button className={leagueSort === 'champs' ? 'is-active' : ''} onClick={() => setLeagueSort('champs')}>Championships</button>
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '10px' }}>
        {sortedStandings.map(team => {
          const roster = currentLeague.rosters.find(r => r.owner_id === team.userId);
          const totalDHQ = (roster?.players || []).reduce((s, pid) => s + ((window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0))), 0);
          const isMe = team.userId === sleeperUserId;
          const user = currentLeague.users?.find(u => u.user_id === team.userId);
          return (
            <div key={team.rosterId} role="button" tabIndex={0} title="Open team context" onClick={() => openLeagueTeamContext(team, roster)} onKeyDown={e => handleLeagueTeamKey(e, team, roster)}
              style={{
                background: 'var(--black)', border: '2px solid ' + (isMe ? 'var(--acc-line3, rgba(212,175,55,0.4))' : 'var(--ov-5, rgba(255,255,255,0.08))'),
                borderRadius: 'var(--card-radius, 10px)', padding: '14px', cursor: 'pointer',
                transition: 'all 0.15s', outline: 'none'
              }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--gold)'; e.currentTarget.style.transform = 'translateY(-2px)'; }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = isMe ? 'var(--acc-line3, rgba(212,175,55,0.4))' : 'var(--ov-5, rgba(255,255,255,0.08))'; e.currentTarget.style.transform = 'none'; }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                {user?.avatar && <img src={'https://sleepercdn.com/avatars/thumbs/' + user.avatar} style={{ width: '32px', height: '32px', borderRadius: '50%' }} />}
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: 700, color: isMe ? 'var(--gold)' : 'var(--white)', fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {team.displayName}{isMe ? ' (You)' : ''}
                    {(() => {
                      const champs = window.App?.LI?.championships || {};
                      const champCount = Object.values(champs).filter(c => c.champion === roster?.roster_id).length;
                      if (champCount > 0) return <span style={{ fontSize: '0.7rem', color: 'var(--gold)', fontWeight: 700 }}>{champCount > 1 ? champCount + 'x ' : ''}Champion</span>;
                      return null;
                    })()}
                  </div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--silver)', display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                    {roster?.settings?.wins ?? team.wins}-{roster?.settings?.losses ?? team.losses}{(roster?.settings?.ties > 0) ? '-' + roster.settings.ties : ''}{roster?.settings?.fpts ? ' (' + roster.settings.fpts + ' PF)' : ''} {'\u00B7'} {totalDHQ > 0 ? (totalDHQ/1000).toFixed(0) + 'k DHQ' : '\u2014'}
                    {(() => {
                      const hist = window.App?.LI?.leagueUsersHistory || {};
                      let yrs = 0;
                      Object.values(hist).forEach(users => { (users || []).forEach(u => { if (u.user_id === team.userId) yrs++; }); });
                      if (yrs <= 1) return <span style={{ fontSize: '0.76rem', color: 'var(--warn)', fontWeight: 700, marginLeft: '4px' }}>NEW</span>;
                      if (yrs >= 4) return <span style={{ fontSize: '0.76rem', color: 'var(--silver)', opacity: 0.6, marginLeft: '4px' }}>{yrs}yr</span>;
                      return null;
                    })()}
                  </div>
                  {(() => {
                    const oh = typeof buildOwnerHistory === 'function' ? buildOwnerHistory() : {};
                    const h = oh[roster?.roster_id];
                    if (!h || (!h.playoffWins && !h.playoffLosses && !h.totalTrades)) return null;
                    return (
                      <div style={{ fontSize: '0.76rem', color: 'var(--silver)', display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap', opacity: 0.7 }}>
                        {(h.playoffWins > 0 || h.playoffLosses > 0) && <span>Playoffs {h.playoffRecord}</span>}
                        {(h.playoffWins > 0 || h.playoffLosses > 0) && h.totalTrades > 0 && <span>{'\u00B7'}</span>}
                        {h.totalTrades > 0 && <span>{h.totalTrades} trades</span>}
                      </div>
                    );
                  })()}
                </div>
              </div>
              {(() => {
                const rPlayers = roster?.players || [];
                const scored = rPlayers.map(pid => ({ pid, dhq: (window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0)), meta: window.App?.LI?.playerMeta?.[pid] }));
                const eliteCount = typeof window.App?.countElitePlayers === 'function' ? window.App.countElitePlayers(scored.map(x => x.pid)) : scored.filter(x => x.dhq >= 7000).length;
                const ages = scored.map(x => x.meta?.age).filter(a2 => a2 && a2 > 18 && a2 < 45);
                const avgAge = ages.length > 0 ? (ages.reduce((s,a2) => s + a2, 0) / ages.length).toFixed(1) : '\u2014';
                // Positional needs: positions where team is below league avg investment
                const posNeeds = [];
                const LIx = window.App?.LI;
                if (LIx?.playerMeta) {
                  const posDhq = {};
                  scored.forEach(x => { const pos2 = x.meta?.pos || 'UNK'; posDhq[pos2] = (posDhq[pos2] || 0) + x.dhq; });
                  const teamTotal = scored.reduce((s,x) => s + x.dhq, 0) || 1;
                  const needPositions = typeof window.getLeaguePositions === 'function'
                    ? window.getLeaguePositions({ league: currentLeague })
                    : ['QB','RB','WR','TE','K','DEF','DL','LB','DB'];
                  needPositions.forEach(pos2 => {
                    const pct = (posDhq[pos2] || 0) / teamTotal;
                    if (pct < 0.10) posNeeds.push(pos2);
                  });
                }
                // Status tag from assessment
                const teamAssess = typeof window.assessTeamFromGlobal === 'function' ? window.assessTeamFromGlobal(roster?.roster_id) : null;
                const tier2 = (teamAssess?.tier || '').toUpperCase();
                const tierCol2 = tier2 === 'ELITE' ? 'var(--gold)' : tier2 === 'CONTENDER' ? 'var(--good)' : tier2 === 'CROSSROADS' ? 'var(--warn)' : tier2 === 'REBUILDING' ? 'var(--bad)' : 'var(--silver)';
                const hs2 = teamAssess?.healthScore || 0;

                return (
                  <div style={{ fontSize: '0.74rem', color: 'var(--silver)', lineHeight: 1.4 }}>
                    {/* Status tag + health — tier badge is a competitive-tier
                        read (Q7) → Pro; the raw health number stays free. */}
                    <div style={{ display: 'flex', gap: '6px', marginBottom: '6px', alignItems: 'center' }}>
                      {isPro && tier2 && <span style={{ fontSize: '0.7rem', fontWeight: 700, color: tierCol2, background: wrAlpha(tierCol2, '15'), padding: '1px 8px', borderRadius: 'var(--card-radius-xs, 5px)', textTransform: 'uppercase', fontFamily: 'var(--font-body)' }}>{tier2}</span>}
                      {hs2 > 0 && <span style={{ fontSize: '0.72rem', color: hs2 >= 75 ? 'var(--good)' : hs2 >= 55 ? 'var(--warn)' : 'var(--bad)', fontWeight: 600 }}>{hs2} health</span>}
                    </div>
                    <div style={{ display: 'flex', gap: '8px', marginBottom: '4px', opacity: 0.7 }}>
                      <span>{rPlayers.length} players</span>
                      <span>{'\u00B7'} Avg {avgAge}yr</span>
                      <span>{'\u00B7'} {eliteCount} elite</span>
                    </div>
                    {/* "Need X" flags are directive reads → Pro. */}
                    {isPro && posNeeds.length > 0 && <div style={{ display: 'flex', gap: '4px', marginBottom: '4px', flexWrap: 'wrap' }}>
                      {posNeeds.map(pos2 => <span key={pos2} style={{ fontSize: 'var(--text-micro, 0.6875rem)', color: 'var(--bad)', background: 'rgba(231,76,60,0.1)', padding: '1px 6px', borderRadius: '3px', fontWeight: 600 }}>Need {leagueMapPosLabel(pos2)}</span>)}
                    </div>}
                    {scored.sort((a2,b2) => b2.dhq - a2.dhq).slice(0, 3).map(x => (
                      <div key={x.pid} style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span>{playersData[x.pid]?.full_name || '?'}</span>
                        <span style={{ color: x.dhq >= 7000 ? 'var(--good)' : x.dhq >= 4000 ? 'var(--k-3498db, #3498db)' : 'var(--silver)', fontFamily: 'var(--font-body)' }}>{x.dhq > 0 ? x.dhq.toLocaleString() : '\u2014'}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>
      </div>)}
	      {(_activeSubView === 'players' || (_activeSubView === 'assets' && assetsView === 'players')) && (() => {
	        const posColors = window.App.POS_COLORS;
	        const allPlayers = [];
	        const rosteredPlayerIds = new Set();
	        (currentLeague.rosters || []).forEach(r => {
	            const user = currentLeague.users?.find(u => u.user_id === r.owner_id);
	            const teamName = user?.display_name || user?.username || 'Team';
	            (r.players || []).forEach(pid => {
	                const p = playersData[pid]; if (!p) return;
	                rosteredPlayerIds.add(String(pid));
	                const dhq = (window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0));
	                const pos = normPos(p.position) || p.position;
	                const st = statsData[pid] || {};
	                const ppg = st.gp > 0 ? +(calcRawPts(st) / st.gp).toFixed(1) : 0;
	                allPlayers.push({ pid, p, pos, dhq, ppg, age: p.age || null, teamName, rosterId: r.roster_id, isMe: r.roster_id === myRoster?.roster_id });
	            });
	        });
	        // Pre-draft pool: surface undrafted players (incl. rookies) before a draft.
	        // Fire whenever the league is in its pre-draft phase REGARDLESS of skin family —
	        // dynasty/long-term leagues have isSeasonal === false, so the old isSeasonal-gated
	        // condition meant rookies never showed up pre-draft in dynasty leagues.
	        const isPreDraftPhase = !!(resolvedLeagueSkin?.state?.isPreDraft || resolvedLeagueSkin?.state?.isPreDraftRosterEmpty || resolvedLeagueSkin?.state?.isDrafting);
	        const shouldShowDraftPool = isPreDraftPhase || !!(resolvedLeagueSkin?.state?.isSeasonal && allPlayers.length === 0);
	        if (shouldShowDraftPool) {
	            const leaguePositions = typeof window.getLeaguePositions === 'function'
	                ? window.getLeaguePositions({ league: currentLeague })
	                : ['QB', 'RB', 'WR', 'TE', 'K', 'DEF'];
	            const validPositions = new Set((leaguePositions || [])
	                .map(pos => normPos(pos) || pos)
	                .map(pos => pos === 'DST' || pos === 'D/ST' ? 'DEF' : pos)
	                .filter(pos => ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB'].includes(pos)));
	            Object.entries(playersData || {}).forEach(([pid, p]) => {
	                if (!p || rosteredPlayerIds.has(String(pid))) return;
	                const pos = normPos(p.position) || p.position;
	                if (!validPositions.has(pos)) return;
	                // Keep incoming rookies (years_exp === 0) even if Sleeper still flags them
                // inactive — they haven't debuted yet but must be visible in the pre-draft pool.
                if (p.active === false && pos !== 'DEF' && !(p.years_exp === 0 && ((window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0))) > 0)) return;
	                const dhq = (window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0));
	                const st = statsData[pid] || {};
	                const ppg = st.gp > 0 ? +(calcRawPts(st) / st.gp).toFixed(1) : 0;
	                allPlayers.push({ pid, p, pos, dhq, ppg, age: p.age || null, teamName: 'Draft Pool', rosterId: null, isMe: false, isPool: true });
	            });
	        }
        let filtered = allPlayers;
        // Phase 8 deferred: free-text search across player name + owner team
        const q = (lpSearch || '').toLowerCase().trim();
        if (q) {
            filtered = filtered.filter(x => {
                const name = (x.p.full_name || ((x.p.first_name || '') + ' ' + (x.p.last_name || '')).trim()).toLowerCase();
                const team = (x.teamName || '').toLowerCase();
                return name.includes(q) || team.includes(q);
            });
        }
        if (lpFilter === '__ROOKIE__') filtered = filtered.filter(x => x.p.years_exp === 0);
        else if (lpFilter) filtered = filtered.filter(x => window.App?.posMatchesFilter ? window.App.posMatchesFilter(x.pos, lpFilter) : x.pos === lpFilter);
        filtered.sort((a, b) => {
            const { key, dir } = lpSort;
            if (key === 'dhq') return (a.dhq - b.dhq) * dir;
            if (key === 'age') return ((a.age||99) - (b.age||99)) * dir;
            if (key === 'ppg') return (a.ppg - b.ppg) * dir;
            if (key === 'name') return (a.p.full_name||'').localeCompare(b.p.full_name||'') * dir;
            if (key === 'team') return a.teamName.localeCompare(b.teamName) * dir;
            return 0;
        });
        const playerSummary = {
            total: allPlayers.length,
            elite: allPlayers.filter(x => typeof window.App?.isElitePlayer === 'function' ? window.App.isElitePlayer(x.pid) : x.dhq >= 7000).length,
            mine: allPlayers.filter(x => x.isMe).length,
            avgDhq: Math.round(allPlayers.reduce((s, x) => s + (x.dhq || 0), 0) / Math.max(1, allPlayers.length)),
        };
        const posLeader = Object.entries(allPlayers.reduce((acc, x) => {
            acc[x.pos] = (acc[x.pos] || 0) + 1;
            return acc;
        }, {})).sort((a, b) => b[1] - a[1])[0];
        return (
            <div>
                {/* Summary cards are desktop-only (owner ask): on phone they were
                    four stacked full-width cards eating a screen before the table. */}
                {_analyticsEmbed && !_phone && (
                    <div className="analytics-embed-summary">
                        <div><span>Player Pool</span><strong>{playerSummary.total.toLocaleString()}</strong><em>{filtered.length.toLocaleString()} shown</em></div>
                        <div><span>Elite Assets</span><strong>{playerSummary.elite}</strong><em>7000+ DHQ or top 5 pos</em></div>
                        <div><span>Your Roster</span><strong>{playerSummary.mine}</strong><em>owned players in table</em></div>
                        <div><span>Avg DHQ</span><strong>{playerSummary.avgDhq.toLocaleString()}</strong><em>{posLeader ? posLeader[0] + ' is deepest room' : 'all positions'}</em></div>
                    </div>
                )}
                {/* Phase 8 deferred: search + position chips + SavedViewBar */}
                {/* ══ PHONE (≤767) — mobile-first toolbar (owner ask): full-width
                    search, ONE momentum-scroll chip line for positions + rookies
                    (+ live count), a compact PPG/Columns row, then the saved-view
                    bar. Same state setters as the desktop toolbar (untouched). */}
                {_phone ? (
                    <div className="la-player-controls">
                        <input type="search" aria-label="Search players or owners" value={lpSearch || ''} onChange={e => setLpSearch && setLpSearch(e.target.value)} placeholder="Search players or owners" />
                        <div className="la-tools"><label>Position<select value={lpFilter} onChange={e => setLpFilter(e.target.value)}>{['', ...(typeof window.getLeaguePositions === 'function' ? window.getLeaguePositions({ league: currentLeague }) : ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB']), ...(window.App?.getLeagueFlexGroups?.({ league: currentLeague }) || []), '__ROOKIE__'].map(pos => <option key={pos || 'all'} value={pos}>{pos === '' ? 'All players' : pos === '__ROOKIE__' ? 'Rookies' : leagueMapPosLabel(pos)}</option>)}</select></label><label>Sort<select value={lpSort.key} onChange={e => setLpSort({ key: e.target.value, dir: e.target.value === 'name' ? 1 : -1 })}>{[['dhq','Value'],['ppg','Points per game'],['age','Age'],['name','Name'],['team','Owner']].map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label><button aria-label="Reverse player sort" onClick={() => setLpSort({ ...lpSort, dir: -lpSort.dir })}>{lpSort.dir === 1 ? '↑' : '↓'}</button></div>
                        <details className="la-disclosure"><summary>View & columns <span>{phonePlayerTable ? 'Full table' : 'Player rows'}</span></summary><div className="la-tools"><label>Layout<select value={phonePlayerTable ? 'table' : 'rows'} onChange={e => setPhonePlayerTable(e.target.value === 'table')}><option value="rows">Player rows</option><option value="table">Full table</option></select></label><label>PPG window<select value={ppgWindow} onChange={e => setPpgWindow(e.target.value)}><option value="season">Season</option><option value="l5">Last 5 games</option><option value="l3">Last 3 games</option></select></label></div><div className="la-checks">{ALL_PLAYERS_COLUMNS.filter(c => isPro || c.key !== 'tier').map(c => <label key={c.key}><input type="checkbox" checked={allPlayersCols.includes(c.key)} disabled={c.toggleable === false} onChange={() => setAllPlayersCols(prev => prev.includes(c.key) ? prev.filter(k => k !== c.key) : [...prev,c.key])} />{c.label}</label>)}</div>
                        {window.WR?.SavedViews?.SavedViewBar && React.createElement(window.WR.SavedViews.SavedViewBar, { surface: 'all_players', leagueId: currentLeague?.id || currentLeague?.league_id, currentState: { columns: allPlayersCols, sort: lpSort, filters: { lpFilter, lpSearch: lpSearch || '' } }, onApply: v => { if (Array.isArray(v.columns) && v.columns.length) setAllPlayersCols(v.columns); if (v.sort?.key) setLpSort({ key: v.sort.key, dir: v.sort.dir || -1 }); if (v.filters) { if (typeof v.filters.lpFilter === 'string') setLpFilter(v.filters.lpFilter); if (typeof v.filters.lpSearch === 'string' && setLpSearch) setLpSearch(v.filters.lpSearch); } } })}</details>
                    </div>
                ) : (
                <div className="analytics-player-toolbar">
                    <div className="analytics-player-tools">
                    <input
                        type="search"
                        aria-label="Search players or owners"
                        value={lpSearch || ''}
                        onChange={e => setLpSearch && setLpSearch(e.target.value)}
                        placeholder="Search by player name or owner…"
                        style={{ flex: '1 1 220px', padding: '5px 10px', fontSize: '0.76rem', background: 'var(--ov-3, rgba(255,255,255,0.04))', border: '1px solid var(--ov-5, rgba(255,255,255,0.08))', borderRadius: 'var(--card-radius-xs, 5px)', color: 'var(--white)', fontFamily: 'var(--font-body)', outline: 'none', minHeight: '34px' }}
                    />
                    {/* Column picker */}
                    <div style={{ position: 'relative' }}>
                        <button onClick={() => setAllPlayersColPickerOpen(o => !o)} style={{
                            padding: '4px 10px', fontSize: '0.72rem', fontFamily: 'var(--font-body)',
                            background: 'var(--acc-fill2, rgba(212,175,55,0.1))', color: 'var(--gold)',
                            border: '1px solid var(--acc-line2, rgba(212,175,55,0.3))', borderRadius: '3px', cursor: 'pointer',
                        }}>⚙ Columns ({allPlayersCols.length})</button>
                        {allPlayersColPickerOpen && (
                            <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: '4px', background: 'var(--black)', border: '1px solid var(--acc-line2, rgba(212,175,55,0.3))', borderRadius: 'var(--card-radius-sm, 8px)', padding: '8px', zIndex: 20, minWidth: '180px', boxShadow: '0 6px 20px rgba(0,0,0,0.6)' }}>
                                <div style={{ fontSize: 'var(--text-micro, 0.6875rem)', color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.08em', fontWeight: 700, marginBottom: '6px' }}>Visible Columns</div>
                                {ALL_PLAYERS_COLUMNS.filter(c => isPro || c.key !== 'tier').map(c => {
                                    const on = allPlayersCols.includes(c.key);
                                    return (
                                        <label key={c.key} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '3px 0', fontSize: '0.72rem', color: 'var(--silver)', cursor: c.toggleable === false ? 'not-allowed' : 'pointer', opacity: c.toggleable === false ? 0.6 : 1 }}>
                                            <input type="checkbox" checked={on} disabled={c.toggleable === false} onChange={() => {
                                                if (c.toggleable === false) return;
                                                setAllPlayersCols(prev => prev.includes(c.key) ? prev.filter(k => k !== c.key) : [...prev, c.key]);
                                            }} />
                                            {c.label}
                                        </label>
                                    );
                                })}
                                <div style={{ display: 'flex', gap: '4px', marginTop: '8px', borderTop: '1px solid var(--ov-5, rgba(255,255,255,0.08))', paddingTop: '6px' }}>
                                    <button onClick={() => setAllPlayersCols(ALL_PLAYERS_COLUMNS.map(c => c.key))} style={{ flex: 1, padding: '4px', fontSize: 'var(--text-micro, 0.6875rem)', background: 'var(--ov-3, rgba(255,255,255,0.04))', border: '1px solid var(--ov-5, rgba(255,255,255,0.08))', borderRadius: '3px', color: 'var(--silver)', cursor: 'pointer', fontFamily: 'inherit' }}>All</button>
                                    <button onClick={() => setAllPlayersCols(ALL_PLAYERS_DEFAULT_VISIBLE.slice())} style={{ flex: 1, padding: '4px', fontSize: 'var(--text-micro, 0.6875rem)', background: 'var(--acc-fill3, rgba(212,175,55,0.15))', border: '1px solid var(--acc-line2, rgba(212,175,55,0.3))', borderRadius: '3px', color: 'var(--gold)', cursor: 'pointer', fontFamily: 'inherit' }}>Reset</button>
                                </div>
                            </div>
                        )}
                    </div>
                    {window.WR?.SavedViews?.SavedViewBar && (
                        <div className="analytics-player-saved">
                            {React.createElement(window.WR.SavedViews.SavedViewBar, {
                                surface: 'all_players',
                                leagueId: currentLeague?.id || currentLeague?.league_id,
                                currentState: { columns: allPlayersCols, sort: lpSort, filters: { lpFilter, lpSearch: lpSearch || '' } },
                                onApply: v => {
                                    if (Array.isArray(v.columns) && v.columns.length) setAllPlayersCols(v.columns);
                                    if (v.sort && v.sort.key) setLpSort({ key: v.sort.key, dir: v.sort.dir || -1 });
                                    if (v.filters) {
                                        if (typeof v.filters.lpFilter === 'string') setLpFilter(v.filters.lpFilter);
                                        if (typeof v.filters.lpSearch === 'string' && setLpSearch) setLpSearch(v.filters.lpSearch);
                                    }
                                },
                            })}
                        </div>
                    )}
                    </div>
                    <div className="analytics-player-filter-row">
                        <div className="analytics-player-positions" role="group" aria-label="Player position">
                    {/* League-specific position chips (only positions this league actually
                        rosters — hardcoded QB/RB/WR/TE/K/DEF/DL/LB/DB used to show unconditionally,
                        so e.g. an offense-only league still showed dead DL/LB/DB buttons and an
                        IDP league had no chip that matched its own IDP_FLEX-only setup) plus
                        league-derived flex groups (FLEX / SFLEX / IDP FLEX…, only when the
                        league actually rosters that slot). posMatchesFilter (wired into the
                        filter above) expands a flex-group click into its member positions. */}
                    {['', ...(typeof window.getLeaguePositions === 'function'
                            ? window.getLeaguePositions({ league: currentLeague })
                            : ['QB','RB','WR','TE','K','DEF','DL','LB','DB']),
                        ...(window.App?.getLeagueFlexGroups?.({ league: currentLeague }) || [])].map(pos => (
                        <button key={pos || 'all'} onClick={() => setLpFilter(pos)} style={{
                            padding: '4px 10px', fontSize: '0.72rem', fontFamily: 'var(--font-body)', textTransform: 'uppercase',
                            background: lpFilter === pos ? 'var(--gold)' : 'var(--ov-3, rgba(255,255,255,0.04))',
                            color: lpFilter === pos ? 'var(--black)' : 'var(--silver)',
                            border: '1px solid ' + (lpFilter === pos ? 'var(--gold)' : 'var(--ov-5, rgba(255,255,255,0.08))'),
                            borderRadius: '3px', cursor: 'pointer', minHeight: '34px'
                        }}>{pos ? (window.App?.posLabel?.(pos) || (pos === 'DEF' ? 'D/ST' : pos)) : 'All'}</button>
                    ))}
                    {/* Rookies quick-filter — surfaces years_exp===0 players (e.g. the pre-draft rookie pool). */}
                    <button onClick={() => setLpFilter(lpFilter === '__ROOKIE__' ? '' : '__ROOKIE__')} style={{
                        padding: '4px 10px', fontSize: '0.72rem', fontFamily: 'var(--font-body)', textTransform: 'uppercase',
                        background: lpFilter === '__ROOKIE__' ? 'var(--gold)' : 'var(--ov-3, rgba(255,255,255,0.04))',
                        color: lpFilter === '__ROOKIE__' ? 'var(--black)' : 'var(--silver)',
                        border: '1px solid ' + (lpFilter === '__ROOKIE__' ? 'var(--gold)' : 'var(--ov-5, rgba(255,255,255,0.08))'),
                        borderRadius: '3px', cursor: 'pointer', minHeight: '34px'
                    }}>Rookies</button>
                    <span style={{ fontSize: '0.72rem', color: 'var(--silver)', alignSelf: 'center' }}>{filtered.length} players</span>
                        </div>
                        <div className="analytics-player-ppg" role="group" aria-label="Points per game window">
                    {/* Rolling PPG window selector */}
                    <span style={{ fontSize: '0.7rem', color: 'var(--silver)', opacity: 0.65, fontFamily: 'var(--font-body)' }}>PPG:</span>
                    {[{k:'season',l:'Season'},{k:'l5',l:'L5'},{k:'l3',l:'L3'}].map(opt => (
                        <button key={opt.k} onClick={() => setPpgWindow(opt.k)} title={opt.k === 'season' ? 'Season-to-date PPG' : 'Last ' + (opt.k === 'l5' ? 5 : 3) + ' games'} style={{
                            padding: '3px 8px', fontSize: '0.7rem', fontWeight: ppgWindow === opt.k ? 700 : 400,
                            fontFamily: 'var(--font-body)', textTransform: 'uppercase',
                            background: ppgWindow === opt.k ? 'var(--gold)' : 'var(--ov-3, rgba(255,255,255,0.04))',
                            color: ppgWindow === opt.k ? 'var(--black)' : 'var(--silver)',
                            border: '1px solid ' + (ppgWindow === opt.k ? 'var(--gold)' : 'var(--ov-5, rgba(255,255,255,0.08))'),
                            borderRadius: '3px', cursor: 'pointer', letterSpacing: '0.03em', minHeight: '34px'
                        }}>{opt.l}</button>
                    ))}
                        </div>
                    </div>
                </div>
                )}
                {(() => {
                    // ══ PHONE (≤767) — the All Players ledger re-pours as P1
                    // AssetRows (iPhone program Phase 3, Analytics assets
                    // embed): DHQ / PPG / Age slots from the SAME sources the
                    // desktop renderCell uses; row tap opens the unified
                    // PlayerCard — the same card Free Agency, Draft and Compare
                    // open (openLeagueMapPlayerCard above), so Analytics can't
                    // drift into a card of its own again. Free/Pro: raw table
                    // data is free on desktop and stays free here (no tier
                    // column, no verdicts — the card gates internally). Early
                    // return — the desktop/tablet ledger below is untouched.
                    if (_phone && !phonePlayerTable) {
                        const phoneRows = filtered.slice(0, phonePlayerLimit).map(x => {
                            let ppgShown = x.ppg, ppgLbl = 'PPG';
                            if (ppgWindow !== 'season') {
                                const n = ppgWindow === 'l3' ? 3 : 5;
                                const rolling = typeof window.App?.computeRollingPPG === 'function' ? window.App.computeRollingPPG(x.pid, n) : null;
                                if (Number.isFinite(rolling)) { ppgShown = rolling; ppgLbl = 'L' + n; } else { ppgLbl = 'SZN'; }
                            }
                            return React.createElement(window.WR.AssetRow, {
                                key: x.pid,
                                pos: x.pos,
                                name: x.p.full_name || ((x.p.first_name || '') + ' ' + (x.p.last_name || '')).trim(),
                                tag: (x.p.team || 'FA') + (x.age ? ' · ' + x.age : '') + ' · ' + x.teamName + (x.isMe ? ' (You)' : ''),
                                slots: [lpSort.key === 'ppg' ? { label: ppgLbl, value: ppgLbl.startsWith('L') || ppgShown > 0 ? ppgShown : '—' } : lpSort.key === 'age' ? { label: 'Age', value: x.age || '—' } : { label: 'DHQ', value: x.dhq > 0 ? x.dhq.toLocaleString() : '—', tone: x.dhq >= 7000 ? 'good' : undefined }],
                                accent: x.isMe ? 'gold' : undefined,
                                onClick: () => openLeagueMapPlayerCard(x.pid, { context: 'analytics_all_players', scoringSettings: currentLeague?.scoring_settings }),
                                title: 'Open player card',
                            });
                        });
                        if (!phoneRows.length) {
                            return <div style={{ padding: '14px', border: '1px dashed var(--ov-6, rgba(255,255,255,0.12))', borderRadius: 'var(--card-radius, 10px)', color: 'var(--silver)', opacity: 0.7, fontSize: '0.78rem' }}>No players match this view.</div>;
                        }
                        return <><p className="la-result-count">{Math.min(phonePlayerLimit, filtered.length)} of {filtered.length.toLocaleString()} players</p>{React.createElement(window.WR.CardList, { groups: [{ label: null, rows: phoneRows }] })}{phonePlayerLimit < filtered.length && <button className="la-show-more" onClick={() => setPhonePlayerLimit(n => n + 50)}>Show 50 more players</button>}</>;
                    }
                    // Owner Tier = the owning team's ELITE/CONTENDER/REBUILDING
                    // assessment — a competitive-tier read (Q7) → Pro. Filtered at
                    // the render seam so persisted column prefs and saved views
                    // can't resurrect it for free.
                    const activeCols = ALL_PLAYERS_COLUMNS.filter(c => allPlayersCols.includes(c.key) && (isPro || c.key !== 'tier'));
                    const gridTpl = ['24px', '28px'].concat(activeCols.map(c => c.width)).join(' ');
                    // Sum fixed (px) column widths + index/avatar cols + a 140px floor for the 1fr name col,
                    // so wide column selections scroll horizontally inside the card on iPad instead of crushing the name column.
                    const fixedColPx = activeCols.reduce((sum, c) => sum + (/px$/.test(c.width) ? parseInt(c.width, 10) : 0), 0);
                    const gridMinWidth = (24 + 28 + 140 + fixedColPx + (activeCols.length + 2) * 4) + 'px';
                    const tierOf = (rid) => {
                        const h = window.App?.LI?.teamHealth?.[rid];
                        return h?.tier || '';
                    };
                    const peakYrsOf = (x) => {
                        const pw = window.App?.peakWindows?.[x.pos];
                        if (!pw || !x.age) return null;
                        return Math.max(0, pw[1] - x.age);
                    };
                    // Position-relative DHQ color (owner ask): the flat 7000/4000/2000
                    // cutoffs are tuned for offense's absolute ceiling and structurally
                    // never light up for lower-ceiling positions (IDP, K) — a position's
                    // OWN best players never got green/blue no matter how dominant they
                    // are at that position. When filtered to one concrete position, color
                    // by rank WITHIN that position's pool instead: top 5% green, next
                    // tier (top 20%) blue, top 50% silver, rest faded — same 4-tier shape
                    // as the flat scheme, just position-relative. Percentiles are computed
                    // off the full unfiltered allPlayers pool so the search box narrowing
                    // `filtered` can't skew them.
                    const CONCRETE_POSITIONS = new Set(['QB','RB','WR','TE','K','DEF','DL','LB','DB']);
                    const isSinglePosFilter = CONCRETE_POSITIONS.has(lpFilter);
                    const posDhqRank = {};
                    if (isSinglePosFilter) {
                        const byPos = {};
                        allPlayers.forEach(x => { if (x.pos === lpFilter) (byPos[x.pos] = byPos[x.pos] || []).push(x); });
                        Object.entries(byPos).forEach(([pos, arr]) => {
                            const sorted = arr.filter(x => x.dhq > 0).sort((a, b) => b.dhq - a.dhq);
                            const map = new Map();
                            sorted.forEach((x, i) => map.set(String(x.pid), (i + 1) / sorted.length));
                            posDhqRank[pos] = map;
                        });
                    }
                    const dhqColorFor = (x) => {
                        if (isSinglePosFilter) {
                            const pct = posDhqRank[x.pos]?.get(String(x.pid));
                            if (pct != null) {
                                if (pct <= 0.05) return 'var(--good)';
                                if (pct <= 0.20) return 'var(--k-3498db, #3498db)';
                                if (pct <= 0.50) return 'var(--silver)';
                                return 'var(--ov-8, rgba(255,255,255,0.3))';
                            }
                        }
                        return x.dhq >= 7000 ? 'var(--good)' : x.dhq >= 4000 ? 'var(--k-3498db, #3498db)' : x.dhq >= 2000 ? 'var(--silver)' : 'var(--ov-8, rgba(255,255,255,0.3))';
                    };
                    return (
                <div style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius-sm, 8px)', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
                    <div className="lm-ap-head" style={{ display: 'grid', gridTemplateColumns: gridTpl, gap: '4px', padding: '6px 10px', background: 'var(--acc-fill2, rgba(212,175,55,0.08))', borderBottom: '2px solid var(--acc-line1, rgba(212,175,55,0.2))', fontSize: '0.78rem', fontWeight: 700, color: 'var(--gold)', fontFamily: 'var(--font-body)', textTransform: 'uppercase', minWidth: gridMinWidth }}>
                        <span>#</span><span></span>
                        {activeCols.map(c => {
                            if (c.sortable && c.sortKey) {
                                const isActive = lpSort.key === c.sortKey;
                                return (
                                    <span key={c.key} style={{ cursor: 'pointer' }} onClick={() => setLpSort(prev => prev.key === c.sortKey ? { ...prev, dir: prev.dir * -1 } : { key: c.sortKey, dir: c.sortKey === 'team' ? 1 : -1 })}>
                                        {c.label}{isActive ? (lpSort.dir === -1 ? ' \u25BC' : ' \u25B2') : ''}
                                    </span>
                                );
                            }
                            if (c.key === 'name') {
                                const isActive = lpSort.key === 'name';
                                return (
                                    <span key={c.key} style={{ cursor: 'pointer' }} onClick={() => setLpSort(prev => prev.key === 'name' ? { ...prev, dir: prev.dir * -1 } : { key: 'name', dir: 1 })}>
                                        {c.label}{isActive ? (lpSort.dir === -1 ? ' \u25BC' : ' \u25B2') : ''}
                                    </span>
                                );
                            }
                            if (c.key === 'age') {
                                const isActive = lpSort.key === 'age';
                                return (
                                    <span key={c.key} style={{ cursor: 'pointer' }} onClick={() => setLpSort(prev => prev.key === 'age' ? { ...prev, dir: prev.dir * -1 } : { key: 'age', dir: 1 })}>
                                        {c.label}{isActive ? (lpSort.dir === -1 ? ' \u25BC' : ' \u25B2') : ''}
                                    </span>
                                );
                            }
                            return <span key={c.key}>{c.label}</span>;
                        })}
                    </div>
                    <div style={_analyticsEmbed ? { minWidth: gridMinWidth } : { maxHeight: '600px', overflowY: 'auto', minWidth: gridMinWidth }}>
                        {filtered.map((x, idx) => {
                            const pw = window.App?.peakWindows?.[x.pos];
                            let peakColor = 'var(--ov-6, rgba(255,255,255,0.15))';
                            let peakPct = 0;
                            if (pw && x.age) {
                                const [lo, hi] = pw;
                                const range = hi - lo;
                                peakPct = Math.max(0, Math.min(1, (x.age - lo) / range));
                                if (x.age >= lo && x.age <= hi) peakColor = 'var(--good)';
                                else if (x.age >= lo - 2 && x.age <= hi + 2) peakColor = 'var(--k-f1c40f, #f1c40f)';
                                else peakColor = 'var(--bad)';
                            }
	                            const acq = x.isPool ? { method: 'Draft Pool', date: '' } : getAcquisitionInfo(x.pid, x.rosterId);
	                            const acqMethod = acq?.method || (acq?.type === 'draft' ? 'Drafted' : acq?.type === 'trade' ? 'Traded' : acq?.type === 'add' ? 'FA' : '—');
	                            const acqDate = acq?.date || '';
	                            const acqColor = acqMethod === 'Draft Pool' ? 'var(--gold)' : acqMethod === 'Drafted' ? 'var(--k-3498db, #3498db)' : acqMethod === 'Traded' ? 'var(--warn)' : (acqMethod === 'FA' || acqMethod === 'Waiver') ? 'var(--good)' : 'var(--ov-7, rgba(255,255,255,0.25))';
                            const yrs = peakYrsOf(x);
                            const tier = tierOf(x.rosterId);
                            const yoe = x.p.years_exp != null ? x.p.years_exp : '';
                            const renderCell = (c) => {
                                switch (c.key) {
                                    case 'name':
                                        return <div key={c.key} style={{ overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', fontWeight: 600, color: x.isMe ? 'var(--gold)' : 'var(--white)' }}>{x.p.full_name || (x.p.first_name + ' ' + x.p.last_name).trim()}</div>;
                                    case 'pos':
                                        return <span key={c.key} style={{ fontSize: '0.7rem', fontWeight: 700, color: posColors[x.pos] || 'var(--silver)' }}>{leagueMapPosLabel(x.pos)}</span>;
                                    case 'nflTeam':
                                        return <span key={c.key} style={{ color: 'var(--silver)', fontSize: '0.7rem' }}>{x.p.team || '\u2014'}</span>;
                                    case 'age':
                                        return <span key={c.key} style={{ color: 'var(--silver)' }}>{x.age || '\u2014'}</span>;
                                    case 'yoe':
                                        return <span key={c.key} style={{ color: 'var(--silver)' }}>{yoe === '' ? '\u2014' : yoe}</span>;
                                    case 'peak':
                                        return (
                                            <span key={c.key} style={{ display: 'flex', alignItems: 'center' }}>
                                                {pw && x.age ? (
                                                    <div style={{ width: '100%', height: '6px', background: 'var(--ov-4, rgba(255,255,255,0.06))', borderRadius: '3px', position: 'relative', overflow: 'hidden' }}>
                                                        <div style={{ position: 'absolute', left: 0, top: 0, height: '100%', width: (peakPct * 100) + '%', background: peakColor, borderRadius: '3px', transition: 'width 0.2s' }} />
                                                    </div>
                                                ) : <span style={{ color: 'var(--ov-7, rgba(255,255,255,0.2))', fontSize: 'var(--text-micro, 0.6875rem)' }}>{'\u2014'}</span>}
                                            </span>
                                        );
                                    case 'peakYrs':
                                        return <span key={c.key} style={{ color: 'var(--silver)' }}>{yrs == null ? '\u2014' : yrs}</span>;
                                    case 'dhq':
                                        return <span key={c.key} style={{ fontWeight: 700, fontFamily: 'var(--font-body)', color: dhqColorFor(x) }}>{x.dhq > 0 ? x.dhq.toLocaleString() : '\u2014'}</span>;
                                    case 'ppg': {
                                        let shown = x.ppg;
                                        let marker = '';
                                        if (ppgWindow !== 'season') {
                                            const n = ppgWindow === 'l3' ? 3 : 5;
                                            const rolling = typeof window.App?.computeRollingPPG === 'function'
                                                ? window.App.computeRollingPPG(x.pid, n)
                                                : null;
                                            if (Number.isFinite(rolling)) { shown = rolling; marker = ' · L' + n; }
                                            else { marker = ' · Szn'; }
                                        }
                                        return <span key={c.key} style={{ color: 'var(--silver)' }}>{marker.startsWith(' · L') || shown ? shown : '\u2014'}{marker}</span>;
                                    }
                                    case 'tier':
                                        return <span key={c.key} style={{ fontSize: 'var(--text-micro, 0.6875rem)', color: tier === 'ELITE' ? 'var(--good)' : tier === 'CONTENDER' ? 'var(--k-3498db, #3498db)' : tier === 'REBUILDING' ? 'var(--bad)' : 'var(--silver)', fontWeight: 700, letterSpacing: '0.04em' }}>{tier || '\u2014'}</span>;
                                    case 'owner':
                                        return <span key={c.key} style={{ fontSize: '0.74rem', color: x.isMe ? 'var(--gold)' : 'var(--silver)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.teamName}{x.isMe ? ' (You)' : ''}</span>;
                                    case 'acq':
                                        return <span key={c.key} title={acqDate} style={{ fontSize: 'var(--text-micro, 0.6875rem)', color: acqColor, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{acqMethod}{acqDate ? ' · ' + acqDate : ''}</span>;
                                    default:
                                        return <span key={c.key}></span>;
                                }
                            };
                            const rowBg = x.isMe ? 'var(--acc-fill1, rgba(212,175,55,0.04))' : 'transparent';
                            const openCard = () => openLeagueMapPlayerCard(x.pid, { context: 'analytics_all_players', scoringSettings: currentLeague?.scoring_settings });
                            return (
                            <div key={x.pid} onClick={openCard}
                                role="button" tabIndex={0} title="Open player card"
                                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCard(); } }}
                                className={'lm-ap-row' + (rowBg !== 'transparent' ? ' is-hl' : '')}
                                style={{ display: 'grid', gridTemplateColumns: gridTpl, gap: '4px', padding: '5px 10px', borderBottom: '1px solid var(--ov-2, rgba(255,255,255,0.03))', cursor: 'pointer', fontSize: '0.72rem', alignItems: 'center', background: rowBg, transition: 'background 0.1s' }}
                                onMouseEnter={e => e.currentTarget.style.background = 'var(--acc-fill1, rgba(212,175,55,0.06))'}
                                onMouseLeave={e => e.currentTarget.style.background = rowBg}>
                                <span style={{ fontSize: '0.72rem', color: 'var(--silver)', fontFamily: 'var(--font-body)' }}>{idx+1}</span>
                                <div style={{ width: '22px', height: '22px', flexShrink: 0 }}><img src={'https://sleepercdn.com/content/nfl/players/thumb/'+x.pid+'.jpg'} onError={e=>e.target.style.display='none'} style={{ width:'22px',height:'22px',borderRadius:'50%',objectFit:'cover' }} /></div>
                                {activeCols.map(renderCell)}
                            </div>
                            );
                        })}
                    </div>
                </div>
                    );
                })()}
            </div>
        );
      })()}
	      {(_activeSubView === 'picks' || (_activeSubView === 'assets' && assetsView === 'picks')) && (() => {
		        const verified = ledgerRead?.key === ledgerDataKey ? ledgerRead : null;
                if (verifyLedger && !verified) return <p role="status">Checking pick ownership and draft progress…</p>;
                const ledgerContext = verified?.result?.context;
                if (verifyLedger && (ledgerContext?._pickFeedState !== 'ready' || !Array.isArray(ledgerContext.tradedPicks))) {
                    return <div role="status"><p>Pick ownership is unavailable.</p><button type="button" onClick={() => setLedgerRetry(n => n + 1)}>Retry pick data</button></div>;
                }
                const tradedPicks = verifyLedger ? ledgerContext.tradedPicks : _sTradedPicks;
                const draftInventory = verifyLedger && ledgerContext._draftInventoryState === 'ready' ? ledgerContext._draftInventory : null;
                const consumed = new Set((draftInventory?.consumed || []).map(p => p.round + ':' + p.rosterId));
                const leagueSeason = parseInt(currentLeague.season || activeYear);
                const draftRounds = window.App?.LeagueSkin?.resolveDraftRounds?.({
                    league: currentLeague, leagueSkin: resolvedLeagueSkin, drafts: window.S?.drafts || currentLeague?.drafts || [],
                    fallbackRounds: currentLeague.settings?.draft_rounds || 5,
                }) || currentLeague.settings?.draft_rounds || 5;
                const years = leaguePickLedgerYears(leagueSeason, skinFeatures.showFuturePicks, verifyLedger, draftInventory?.phase);
                const totalTeams = currentLeague.rosters?.length || 12;
        const sortedRosters = [...(currentLeague.rosters || [])].sort((a, b) => {
            const stA = standings.find(s => { const rr = currentLeague.rosters.find(r => sameId(r.owner_id, s.userId)); return sameId(rr?.roster_id, a.roster_id); });
            const stB = standings.find(s => { const rr = currentLeague.rosters.find(r => sameId(r.owner_id, s.userId)); return sameId(rr?.roster_id, b.roster_id); });
            const wA = stA?.wins ?? (a.settings?.wins ?? 0);
            const wB = stB?.wins ?? (b.settings?.wins ?? 0);
            if (wA !== wB) return wA - wB;
            return (stA?.losses ?? (a.settings?.losses ?? 0)) - (stB?.losses ?? (b.settings?.losses ?? 0));
        });
        const pickOrder = {};
        sortedRosters.forEach((r, i) => { pickOrder[String(r.roster_id)] = i + 1; });
        const discountSlotValue = (value, yr) => {
            const curYear = parseInt(window.S?.season || currentLeague.season || activeYear, 10) || new Date().getFullYear();
            const pickYear = parseInt(yr, 10) || curYear;
            const yearsAhead = Math.max(0, pickYear - curYear);
            return Math.round(value * Math.pow(0.88, yearsAhead));
        };
        const pickValue = (yr, rd, slotInRound) => {
            const slot = Math.max(1, Math.min(Number(slotInRound) || Math.ceil(totalTeams / 2), totalTeams));
            const overall = (rd - 1) * totalTeams + slot;
            let value = 0;
            if (typeof window.getPickValueBySlot === 'function') value = window.getPickValueBySlot(rd, slot, totalTeams, draftRounds);
            if (!value && typeof window.getIndustryPickValue === 'function') value = window.getIndustryPickValue(overall, totalTeams, draftRounds);
            if (!value) value = window.App?.PlayerValue?.PICK_VALUES_BY_SLOT?.[overall] || 0;
            if (!value) value = window.App?.LI?.dhqPickValueFn?.(yr, rd, slot) || 0;
            if (value > 0) return discountSlotValue(value, yr);
            return window.App?.PlayerValue?.getPickValue?.(yr, rd, totalTeams) || Math.max(100, 9000 - rd * 1600);
        };
        const pickRows = years.flatMap(yr => Array.from({ length: yr === leagueSeason && draftInventory ? draftInventory.rounds : draftRounds }, (_, rd) => rd + 1).flatMap(rd => {
            return sortedRosters.filter(r => yr !== leagueSeason || !consumed.has(rd + ':' + r.roster_id)).map(r => {
                const originalRid = r.roster_id;
                const pickInRound = pickOrder[String(originalRid)] || 1;
                const trade = tradedPicks.find(tp =>
                    sameId(tp.season, yr) &&
                    Number(tp.round) === rd &&
                    sameId(tp.roster_id, originalRid)
                );
                const currentOwnerRid = trade ? trade.owner_id : originalRid;
                const traded = !!trade && !sameId(trade.owner_id, originalRid);
                const isMyPick = sameId(currentOwnerRid, myRoster?.roster_id);
                const isMyOriginal = sameId(originalRid, myRoster?.roster_id);
                const status = !traded ? 'Own' : isMyPick ? 'Acquired' : isMyOriginal ? 'Traded Away' : 'Moved';
                return {
                    year: yr,
                    round: rd,
                    originalRid,
                    currentOwnerRid,
                    traded,
                    isMyPick,
                    isMyOriginal,
                    status,
                    value: pickValue(yr, rd, pickInRound),
                    label: rd + '.' + String(pickInRound).padStart(2, '0'),
                };
            });
        }));
        const filteredRows = pickRows.filter(row => {
            if (pickYearFilter !== 'all' && String(row.year) !== String(pickYearFilter)) return false;
            if (pickOwnerFilter !== 'all' && !sameId(row.currentOwnerRid, pickOwnerFilter)) return false;
            if (pickStatusFilter === 'mine' && !row.isMyPick) return false;
            if (pickStatusFilter === 'traded' && !row.traded) return false;
            if (pickStatusFilter === 'acquired' && row.status !== 'Acquired') return false;
            if (pickStatusFilter === 'away' && row.status !== 'Traded Away') return false;
            return true;
        });
        const myRows = pickRows.filter(row => row.isMyPick);
        const myValue = myRows.reduce((s, row) => s + (row.value || 0), 0);
        const ownerSummary = {};
        pickRows.forEach(row => {
            const key = String(row.currentOwnerRid);
            if (!ownerSummary[key]) ownerSummary[key] = { rid: row.currentOwnerRid, count: 0, value: 0 };
            ownerSummary[key].count++;
            ownerSummary[key].value += row.value || 0;
        });
        const leaders = Object.values(ownerSummary).sort((a, b) => b.value - a.value).slice(0, 4);

        return (
            <div>
                {verifyLedger && !draftInventory && <p role="status">Current draft progress is unavailable. Showing future years. <button type="button" onClick={() => setLedgerRetry(n => n + 1)}>Retry draft progress</button></p>}
                {draftInventory?.phase === 'complete' && <p className="ink-soft">{leagueSeason} draft complete. Completed picks are in Draft history.</p>}
                {/* Summary cards, evidence head, and leader strip are desktop-only
                    (owner ask) — on phone they stacked into screens of chrome
                    before the pick ledger. */}
                {_analyticsEmbed && !_phone && (
                    <div className="analytics-embed-summary">
                        <div><span>My Pick Capital</span><strong>{myValue.toLocaleString()}</strong><em>{myRows.length} slot-adjusted picks</em></div>
	                        <div><span>Early Picks</span><strong>{myRows.filter(r => r.round <= 2).length}</strong><em>{years.length === 1 ? 'R1-R2 this draft' : 'R1-R2 through ' + (leagueSeason + 2)}</em></div>
                        <div><span>Traded Picks</span><strong>{pickRows.filter(r => r.traded).length}</strong><em>league-wide moved picks</em></div>
                        <div><span>Capital Leader</span><strong>{leaders[0] ? getOwnerName(leaders[0].rid) : '\u2014'}</strong><em>{leaders[0] ? leaders[0].value.toLocaleString() + ' DHQ' : 'no data'}</em></div>
                    </div>
                )}
                {_analyticsEmbed && !_phone && (
                    <div className="analytics-evidence-head">
                        <div>
                            <span>Evidence Layer</span>
                            <strong>Slot-adjusted pick ledger</strong>
                            <em>Values are estimated from projected draft slot, current owner, original owner, and future-year discount.</em>
                        </div>
                        <div className="analytics-evidence-meta">{filteredRows.length.toLocaleString()} picks</div>
                    </div>
                )}
                <div className="analytics-filter-row">
                    {WrSelect && React.createElement(WrSelect, {
                        label: 'Year', value: pickYearFilter, active: pickYearFilter !== 'all', title: 'Filter picks by draft year',
                        onChange: v => setPickYearFilter(v),
                        options: [{ value: 'all', label: 'All Years' }].concat(years.map(yr => ({ value: String(yr), label: String(yr) }))),
                    })}
                    {WrSelect && React.createElement(WrSelect, {
                        label: 'Owner', value: String(pickOwnerFilter), active: pickOwnerFilter !== 'all', title: 'Filter picks by owner',
                        onChange: v => setPickOwnerFilter(v),
                        options: [{ value: 'all', label: 'All Owners' }].concat((currentLeague.rosters || []).map(r => ({ value: String(r.roster_id), label: getOwnerName(r.roster_id) }))),
                    })}
                    {[
                        ['all', 'All Picks'],
                        ['mine', 'My Picks'],
                        ['traded', 'Moved'],
                        ['acquired', 'Acquired'],
                        ['away', 'Traded Away'],
                    // 'Moved' (league-wide traded picks) is dropped on phone (owner
                    // ask) — Acquired/Traded Away cover the decisions that matter.
                    ].filter(([key]) => !_phone || key !== 'traded').map(([key, label]) => (
                        <button key={key} onClick={() => setPickStatusFilter(key)} className={pickStatusFilter === key ? 'is-active' : ''}>{label}</button>
                    ))}
                </div>
                {_analyticsEmbed && !_phone && (
                    <div className="analytics-pick-leaders">
                        {leaders.map(leader => (
                            <div key={leader.rid}>
                                <strong>{getOwnerName(leader.rid)}</strong>
                                <span>{leader.count} picks</span>
                                <em>{leader.value.toLocaleString()} DHQ</em>
                            </div>
                        ))}
                    </div>
                )}
                {/* PHONE (≤767): pick rows re-pour as P1 AssetRows grouped by
                    draft year (iPhone program Phase 3) — same filteredRows
                    data, same openPickContext route, status chip mirrors the
                    desktop Status column colors. Desktop/tablet keep the
                    per-year ledger tables below, byte-identical. */}
                {_phone ? (() => {
                    const statusColor = (row) => row.status === 'Acquired' ? 'var(--gold, #d4af37)' : row.traded ? 'var(--warn, #f0a500)' : 'var(--good, #2ecc71)';
                    const groups = years.map(yr => {
                        const yearRows = filteredRows.filter(row => row.year === yr);
                        return {
                            label: yr + ' draft',
                            sub: yearRows.length + (yearRows.length === 1 ? ' pick' : ' picks') + ' · projected order',
                            rows: yearRows.map(row => React.createElement(window.WR.AssetRow, {
                                key: yr + '-' + row.round + '-' + row.originalRid,
                                pos: 'R' + row.round,
                                name: row.label + ' · ' + getOwnerName(row.currentOwnerRid) + (row.isMyPick ? ' (You)' : ''),
                                tag: row.traded ? 'via ' + getOwnerName(row.originalRid) + (row.isMyOriginal ? ' (You)' : '') : 'original slot',
                                slots: [{ label: 'Val', value: row.value.toLocaleString(), tone: row.round === 1 ? 'gold' : 'mute' }],
                                verdict: <span style={{ fontFamily: 'var(--font-mono, "JetBrains Mono", monospace)', fontSize: 'var(--text-micro, 0.6875rem)', fontWeight: 600, padding: '2px 6px', borderRadius: 'var(--card-radius-xs, 5px)', border: '1px solid ' + statusColor(row), color: statusColor(row), textTransform: 'uppercase', whiteSpace: 'nowrap' }}>{row.status}</span>,
                                accent: row.isMyPick ? 'gold' : undefined,
                                onClick: () => openPickContext(row),
                                title: 'Open draft pick context',
                            })),
                        };
                    }).filter(g => g.rows.length);
                    if (!groups.length) {
                        return <div style={{ padding: '18px', color: 'var(--silver)', opacity: 0.65, fontSize: '0.78rem', textAlign: 'center' }}>No picks match these filters.</div>;
                    }
                    return React.createElement(window.WR.CardList, { groups });
                })() : !filteredRows.length ? <p>No picks match these filters.</p> : years.filter(yr => filteredRows.some(row => row.year === yr)).map(yr => (
                    <div key={yr} style={{ marginBottom: '16px' }}>
                        <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.2rem', color: 'var(--gold)', marginBottom: '8px' }}>{yr} draft picks · projected order</div>
                        <div className="lm-pk-card" style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius-sm, 8px)', overflow: 'hidden' }}>
                            <div className="lm-pk-head" style={{ display: 'grid', gridTemplateColumns: '70px 1fr 1fr 90px 80px', gap: '4px', padding: '6px 10px', background: 'var(--acc-fill2, rgba(212,175,55,0.08))', borderBottom: '2px solid var(--acc-line1, rgba(212,175,55,0.2))', fontSize: '0.78rem', fontWeight: 700, color: 'var(--gold)', fontFamily: 'var(--font-body)', textTransform: 'uppercase' }}>
                                <span>Pick</span><span>Current Owner</span><span>Original Owner</span><span>Status</span><span>Value</span>
                            </div>
                            <div style={_analyticsEmbed ? {} : { maxHeight: '500px', overflow: 'auto' }}>
                                {filteredRows.filter(row => row.year === yr).map(row => (
                                            <div key={yr+'-'+row.round+'-'+row.originalRid} {...pickRowProps(row)} className={'lm-pk-row' + (row.isMyPick ? ' is-hl' : '')} style={{
                                                display: 'grid', gridTemplateColumns: '70px 1fr 1fr 90px 80px', gap: '4px',
                                                padding: '5px 10px', borderBottom: '1px solid var(--ov-2, rgba(255,255,255,0.03))',
                                                fontSize: '0.72rem', alignItems: 'center',
                                                background: row.isMyPick ? 'var(--acc-fill1, rgba(212,175,55,0.04))' : 'transparent',
                                                cursor: 'pointer', outline: 'none'
                                            }}>
                                                <span style={{ fontFamily: 'var(--font-body)', fontWeight: 700, color: row.round === 1 ? 'var(--gold)' : 'var(--silver)' }}>{row.label}</span>
                                                <span style={{ color: row.isMyPick ? 'var(--gold)' : 'var(--white)', fontWeight: row.isMyPick ? 700 : 400 }}>
                                                    {getOwnerName(row.currentOwnerRid)}{row.isMyPick ? ' (You)' : ''}
                                                </span>
                                                <span style={{ color: 'var(--silver)', opacity: row.traded ? 1 : 0.4 }}>
                                                    {getOwnerName(row.originalRid)}{row.isMyOriginal ? ' (You)' : ''}
                                                </span>
                                                <span style={{ fontSize: '0.7rem', fontWeight: 600, color: row.status === 'Acquired' ? 'var(--gold)' : row.traded ? 'var(--warn)' : 'var(--good)' }}>
                                                    {row.status}
                                                </span>
                                                <span style={{ color: row.round === 1 ? 'var(--gold)' : 'var(--silver)', fontFamily: 'var(--font-body)', fontWeight: 700 }}>{row.value.toLocaleString()}</span>
                                            </div>
                                ))}
                                {filteredRows.filter(row => row.year === yr).length === 0 && (
                                    <div style={{ padding: '18px', color: 'var(--silver)', opacity: 0.65, fontSize: '0.78rem', textAlign: 'center' }}>No picks match these filters.</div>
                                )}
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        );
      })()}
      {_activeSubView === 'reports' && (() => {
        // Custom Reports builder = Pro (owner ruling Q3, ANALYTICS_DEPTH
        // parity with reconai). One gate covers both entries: the Analytics
        // embed and the legacy standalone League Intel path.
        if (!isPro) return <div style={{ maxWidth: '560px' }}><ProLock label="Custom Reports" sub="Build, save, and run custom league reports with the Pro report engine." /></div>;
        // ── Reports Sub-View (self-contained state) ───────────────────
        return React.createElement(ReportSubView, {
          runReport, loadSavedReports, saveReportsToStorage, DEFAULT_REPORTS,
          getPlayerColumns, getTeamColumns, getFilterableFields, getFilterOps, getFilterOptionSet, sortBtnStyle,
          analyticsEmbedMode: _analyticsEmbed,
          openTeamContext,
        });
      })()}
      </React.Fragment>}
    </div>
  );

  function renderTeamRoster(team) {
    const roster = team.roster;
    if (!roster) return null;
    const playerRows = (roster.players || []).map(pid => {
      const p = playersData[pid];
      if (!p) return null;
      const pos = normPos(p.position) || p.position;
      const dhq = (window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] ?? null));
      const acq = getAcquisitionInfo(pid, roster.roster_id);
      const st = statsData[pid] || {};
      const ppg = st.gp > 0 ? +(calcRawPts(st) / st.gp).toFixed(1) : null;
      const posColors = window.App.POS_COLORS;
      const isStarter = (roster.starters || []).includes(pid);
      return { pid, p, pos, dhq, acq, ppg, isStarter, posCol: posColors[pos] || 'var(--silver)' };
    }).filter(Boolean);

    const assessment = typeof window.assessTeamFromGlobal === 'function' ? window.assessTeamFromGlobal(roster.roster_id) : null;
    const metricValues = new Map(playerRows.map(player => [player.pid, _phone && teamMetricPreference ? leagueTeamPlayerMetricValues(player, { currentLeague, playersData, statsData, stats2025Data, isPro }) : { dhq: player.dhq, age: player.p.age }]));
    const teamSortScope = JSON.stringify([(window.App?.OD || window.OD)?.getCurrentUserId?.() || sleeperUserId || 'local', String(currentLeague?.league_id || currentLeague?.id || ''), String(currentLeague?.season || ''), String(roster.roster_id)]);
    const teamSortKeys = ['name', ...(_phone && teamMetricPreference ? teamMetricPreference.selected : ['pos', 'age', 'dhq', 'tableppg', 'acquired'])];
    const defaultSortKey = teamSortKeys.includes('dhq') ? 'dhq' : teamSortKeys.find(key => key !== 'name') || 'name';
    const teamSortDirection = key => ['name', 'pos', 'age', 'bye', 'acquired'].includes(key) ? 1 : -1;
    const teamRosterSort = teamRosterSortState?.scope === teamSortScope && teamSortKeys.includes(teamRosterSortState.sort.key) ? teamRosterSortState.sort : { key: defaultSortKey, dir: teamSortDirection(defaultSortKey) };
    const sortTeamRoster = key => setTeamRosterSortState(previous => ({ scope: teamSortScope, sort: previous?.scope === teamSortScope && previous.sort.key === key ? { key, dir: previous.sort.dir * -1 } : { key, dir: teamRosterSort.key === key ? teamRosterSort.dir * -1 : teamSortDirection(key) } }));
    const players = leagueTeamSortPlayers(playerRows, teamRosterSort, metricValues);
    const metricSlots = player => leagueTeamPlayerMetrics(player, { preference: teamMetricPreference, values: metricValues.get(player.pid) });
    return (
      <div id="wr-export-team-roster" className={_phone ? 'la-mobile mc-team-profile' : undefined} style={{ padding: '16px' }}>
        <button type="button" autoFocus={Boolean(teamReturnTab)} onClick={() => { setSelectedTeam(null); setLeagueViewMode('roster'); if (!embedSubView) setActiveTab?.(teamReturnTab || 'central'); }} style={{ background: 'none', border: '1px solid var(--acc-line2, rgba(212,175,55,0.3))', borderRadius: 'var(--card-radius-xs, 5px)', padding: '4px 12px', color: 'var(--gold)', cursor: 'pointer', fontFamily: 'var(--font-body)', fontSize: '0.78rem', marginBottom: '12px' }}>{teamReturnTab === 'dashboard' ? 'Back to Overview' : 'Back to League'}</button>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            {teamReturnTab ? <h2 style={{ fontFamily: 'var(--font-title)', fontSize: '1.4rem', color: 'var(--gold)', margin: '0 0 4px' }}>{team.teamName || team.displayName}</h2>
              : <div style={{ fontFamily: 'var(--font-title)', fontSize: '1.4rem', color: 'var(--gold)', marginBottom: '4px' }}>{team.displayName}</div>}
            {teamReturnTab && team.teamName && team.displayName && team.teamName !== team.displayName &&
              <span style={{ color: 'var(--silver)', fontSize: '0.85rem' }}>Manager · {team.displayName}</span>}
          </div>
          <button onClick={() => window.wrExport?.capture(document.getElementById('wr-export-team-roster'), 'team-' + (team.displayName || 'roster').replace(/\s+/g, '-').toLowerCase())} style={{ background:'none', border:'1px solid var(--acc-line1, rgba(212,175,55,0.25))', borderRadius:'var(--card-radius-xs, 5px)', padding:'2px 8px', color:'var(--gold)', fontSize:'var(--text-micro, 0.6875rem)', cursor:'pointer', fontFamily: 'var(--font-body)', minWidth: '44px', minHeight: '44px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>Share</button>
        </div>
        <div style={{ fontSize: '0.78rem', color: 'var(--silver)', marginBottom: '12px' }}>
          {roster?.settings?.wins ?? team.wins}-{roster?.settings?.losses ?? team.losses}{(roster?.settings?.ties > 0) ? '-' + roster.settings.ties : ''} Regular Season
          {roster?.settings?.fpts ? ' (' + roster.settings.fpts + ' PF)' : ''}
          {' \u00B7 '}{players.reduce((s,r) => s + r.dhq, 0).toLocaleString()} Total DHQ {'\u00B7'} {players.length} players
        </div>

        {_phone && <LeagueTeamMissionSummary team={team} assessment={assessment} league={currentLeague} leagueSkin={resolvedLeagueSkin} playersData={playersData} statsData={statsData} priorData={stats2025Data} isPro={isPro} myRosterId={myRoster?.roster_id} />}

        {/* Roster / History toggle */}
        <div style={{ display: 'flex', gap: '6px', marginBottom: '12px' }}>
            <button onClick={() => setLeagueViewMode('roster')} style={{
                padding: '5px 14px', fontSize: '0.76rem', fontFamily: 'var(--font-body)', textTransform: 'uppercase',
                background: leagueViewMode === 'roster' ? 'var(--gold)' : 'var(--ov-3, rgba(255,255,255,0.04))',
                color: leagueViewMode === 'roster' ? 'var(--black)' : 'var(--silver)',
                border: '1px solid ' + (leagueViewMode === 'roster' ? 'var(--gold)' : 'var(--ov-5, rgba(255,255,255,0.08))'),
                borderRadius: 'var(--card-radius-xs, 5px)', cursor: 'pointer'
            }}>Roster</button>
            <button onClick={() => setLeagueViewMode('history')} style={{
                padding: '5px 14px', fontSize: '0.76rem', fontFamily: 'var(--font-body)', textTransform: 'uppercase',
                background: leagueViewMode === 'history' ? 'var(--gold)' : 'var(--ov-3, rgba(255,255,255,0.04))',
                color: leagueViewMode === 'history' ? 'var(--black)' : 'var(--silver)',
                border: '1px solid ' + (leagueViewMode === 'history' ? 'var(--gold)' : 'var(--ov-5, rgba(255,255,255,0.08))'),
                borderRadius: 'var(--card-radius-xs, 5px)', cursor: 'pointer'
            }}>History</button>
        </div>

        {leagueViewMode === 'history' && (() => {
            const ownerHist = typeof buildOwnerHistory === 'function' ? buildOwnerHistory() : {};
            const h = ownerHist[team.roster?.roster_id];
            if (!h) return <div style={{ color: 'var(--silver)', padding: '16px' }}>History not available — DHQ engine loading</div>;

            // Franchise narrative
            const narrativeParts = [];
            if (h.championships > 0) narrativeParts.push(h.championships + 'x champion (' + h.champSeasons.join(', ') + ').');
            else narrativeParts.push('No championships yet.');
            if (h.playoffWins > h.playoffLosses) narrativeParts.push('Strong playoff performer (' + h.playoffRecord + ').');
            else if (h.playoffAppearances > 0) narrativeParts.push('Playoff presence but struggles to close (' + h.playoffRecord + ').');
            else narrativeParts.push('Has not reached playoffs.');
            if (h.draftHitRate >= 50) narrativeParts.push('Excellent drafter (' + h.draftHitRate + '% hit rate).');
            else if (h.draftHitRate >= 30) narrativeParts.push('Average drafter (' + h.draftHitRate + '%).');
            else if (h.draftTotal > 0) narrativeParts.push('Poor draft results (' + h.draftHitRate + '% hit rate).');
            if (h.avgValueDiff > 100) narrativeParts.push('Wins trades consistently (+' + h.avgValueDiff + ' avg DHQ).');
            else if (h.avgValueDiff < -100) narrativeParts.push('Loses value in trades (' + h.avgValueDiff + ' avg DHQ).');

            // Best/worst assets
            const rosterScored = (roster?.players || []).map(pid => ({ pid, dhq: (window.App?.PlayerValue?.getValue ? window.App.PlayerValue.getValue(pid) : (window.App?.LI?.playerScores?.[pid] || 0)) })).sort((a,b) => b.dhq - a.dhq);
            const bestAsset = rosterScored[0];

            // Rivalries
            const rivalries = typeof detectRivalries === 'function' ? detectRivalries(team.roster?.roster_id) : [];

            return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {/* Franchise narrative — drafter/trader skill read (Q3 parity with
                        the analytics hit-rate reads), Pro. Raw history stays below. */}
                    {isPro && <GMMessage>
                        {narrativeParts.join(' ')}
                        {bestAsset && bestAsset.dhq > 0 ? ` Crown jewel: ${playersData[bestAsset.pid]?.full_name || '?'} (${bestAsset.dhq.toLocaleString()} DHQ).` : ''}
                    </GMMessage>}

                    {/* Header stats */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(' + (isPro ? 4 : 3) + ', 1fr)', gap: '8px' }}>
                        {[
                            { label: 'Championships', value: h.championships, sub: h.champSeasons.join(', ') || 'None', color: h.championships > 0 ? 'var(--gold)' : 'var(--silver)' },
                            { label: 'Playoff Record', value: h.playoffRecord, sub: h.playoffAppearances + ' appearances', color: h.playoffWins > h.playoffLosses ? 'var(--good)' : 'var(--silver)' },
                            // Hit rate = draft-skill verdict (same read the analytics tab gates) — Pro
                            ...(isPro ? [{ label: 'Draft Hit Rate', value: h.draftHitRate + '%', sub: h.draftHits + '/' + h.draftTotal + ' starters', color: h.draftHitRate >= 50 ? 'var(--good)' : h.draftHitRate >= 30 ? 'var(--warn)' : 'var(--bad)' }] : []),
                            { label: 'Trade Record', value: h.tradesWon + '-' + h.tradesLost + '-' + h.tradesFair, sub: (h.avgValueDiff >= 0 ? '+' : '') + h.avgValueDiff + ' avg DHQ', color: h.avgValueDiff >= 0 ? 'var(--good)' : 'var(--bad)' },
                        ].map((stat, i) => (
                            <div key={i} style={{ background: 'var(--acc-fill1, rgba(212,175,55,0.06))', border: '1px solid var(--acc-fill3, rgba(212,175,55,0.15))', borderRadius: 'var(--card-radius-sm, 8px)', padding: '10px', textAlign: 'center' }}>
                                <div style={{ fontSize: '0.78rem', color: 'var(--gold)', fontFamily: 'var(--font-body)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '4px' }}>{stat.label}</div>
                                <div style={{ fontSize: '1.2rem', fontWeight: 600, color: stat.color, fontFamily: 'var(--font-mono)' }}>{stat.value}</div>
                                <div style={{ fontSize: '0.7rem', color: 'var(--silver)', marginTop: '2px' }}>{stat.sub}</div>
                            </div>
                        ))}
                    </div>

                    {/* Season by season */}
                    <div style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius-sm, 8px)', padding: '12px 16px' }}>
                        <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.72rem', color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '8px' }}>Season History</div>
                        {h.seasonHistory.map(s => (
                            <div key={s.season} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '6px 0', borderBottom: '1px solid var(--ov-3, rgba(255,255,255,0.04))', fontSize: '0.75rem' }}>
                                <span style={{ fontFamily: 'var(--font-title)', fontSize: '0.95rem', color: 'var(--gold)', minWidth: '40px' }}>{s.season}</span>
                                <span style={{
                                    fontSize: '0.74rem', fontWeight: 700, padding: '2px 8px', borderRadius: 'var(--card-radius-xs, 5px)',
                                    background: s.finish === 'Champion' ? 'var(--acc-fill3, rgba(212,175,55,0.15))' : s.finish === 'Runner-Up' ? 'rgba(192,192,192,0.15)' : s.finish === 'Semi-Finals' ? 'rgba(205,127,50,0.15)' : s.finish === 'Playoffs' ? 'rgba(46,204,113,0.1)' : 'var(--ov-3, rgba(255,255,255,0.04))',
                                    color: s.finish === 'Champion' ? 'var(--gold)' : s.finish === 'Runner-Up' ? 'var(--k-c0c0c0, #c0c0c0)' : s.finish === 'Semi-Finals' ? 'var(--k-cd7f32, #cd7f32)' : s.finish === 'Playoffs' ? 'var(--good)' : 'var(--silver)'
                                }}>{s.finish}</span>
                                {s.hadFirstPick && <span style={{ fontSize: '0.7rem', color: 'var(--gold)', fontWeight: 600 }}>#1 Overall Pick</span>}
                            </div>
                        ))}
                    </div>

                    {/* #1 Overall Picks */}
                    {h.numberOnePicks.length > 0 && (
                        <div style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius-sm, 8px)', padding: '12px 16px' }}>
                            <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.72rem', color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '8px' }}>#1 Overall Picks</div>
                            {h.numberOnePicks.map((pk, i) => (
                                <div key={i} style={{ fontSize: '0.75rem', color: 'var(--white)', padding: '4px 0' }}>
                                    <span style={{ color: 'var(--gold)', fontFamily: 'var(--font-title)', fontSize: '0.85rem' }}>{pk.season}</span> — {pk.player} <span style={{ color: 'var(--silver)', fontSize: '0.74rem' }}>({pk.pos})</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {/* Best + Worst Picks — hit/bust verdicts, Pro */}
                    {isPro && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                        {h.bestPick && (
                            <div style={{ background: 'rgba(46,204,113,0.06)', border: '1px solid rgba(46,204,113,0.15)', borderRadius: 'var(--card-radius-sm, 8px)', padding: '10px 14px' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--good)', fontFamily: 'var(--font-body)', textTransform: 'uppercase', marginBottom: '4px' }}>Best Draft Pick</div>
                                <div style={{ fontSize: '0.82rem', fontWeight: 600, color: 'var(--white)' }}>{h.bestPick.name}</div>
                                <div style={{ fontSize: '0.74rem', color: 'var(--silver)' }}>{h.bestPick.season} Round {h.bestPick.round} ({h.bestPick.pos})</div>
                            </div>
                        )}
                        {h.bustPicks.length > 0 && (
                            <div style={{ background: 'rgba(231,76,60,0.06)', border: '1px solid rgba(231,76,60,0.15)', borderRadius: 'var(--card-radius-sm, 8px)', padding: '10px 14px' }}>
                                <div style={{ fontSize: '0.7rem', color: 'var(--bad)', fontFamily: 'var(--font-body)', textTransform: 'uppercase', marginBottom: '4px' }}>Draft Busts (R1-R2)</div>
                                {h.bustPicks.map((bp, i) => (
                                    <div key={i} style={{ fontSize: '0.72rem', color: 'var(--silver)', padding: '2px 0' }}>{bp.name} — {bp.season} R{bp.round}</div>
                                ))}
                            </div>
                        )}
                    </div>}

                    {/* Rivalries */}
                    {h.rivalries.length > 0 && (
                        <div style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius-sm, 8px)', padding: '12px 16px' }}>
                            <div style={{ fontFamily: 'var(--font-body)', fontSize: '0.72rem', color: 'var(--gold)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '8px' }}>Playoff Rivalries</div>
                            {h.rivalries.map((r, i) => {
                                const rivalUser = (currentLeague.users || []).find(u => {
                                    const rivalRoster = (currentLeague.rosters || []).find(ros => ros.roster_id === r.rosterId);
                                    return rivalRoster && u.user_id === rivalRoster.owner_id;
                                });
                                return (
                                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0', fontSize: '0.75rem' }}>
                                        <span style={{ fontWeight: 600, color: 'var(--white)' }}>{rivalUser?.display_name || 'Team ' + r.rosterId}</span>
                                        <span style={{ color: r.wins > r.losses ? 'var(--good)' : r.wins < r.losses ? 'var(--bad)' : 'var(--silver)', fontWeight: 700 }}>{r.wins}-{r.losses}</span>
                                        <span style={{ fontSize: '0.72rem', color: 'var(--silver)' }}>({r.seasons.join(', ')})</span>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            );
        })()}

        {_phone && leagueViewMode === 'roster' && teamMetricPreference && <div>
          {React.createElement(window.WR.PlayerMetrics.Picker, { preference: teamMetricPreference })}
          <div className="mc-team-assets">{window.WR.PlayerMetrics.SortHeader && <window.WR.PlayerMetrics.SortHeader className="mc-team-asset-row mc-table-head" style={{ gridTemplateColumns: `minmax(0,1fr) repeat(${teamMetricPreference.selected.length}, minmax(32px,42px))` }} columns={window.WR.PlayerMetrics.slots(teamMetricPreference.selected, {}).map(slot => ({ key: slot.key, label: slot.label, title: window.WR.PlayerMetrics.definitions.find(definition => definition.key === slot.key)?.name || slot.label }))} sort={teamRosterSort} onSort={sortTeamRoster} />}{players.map(player => <button type="button" className="mc-team-asset-row" key={player.pid} style={{ gridTemplateColumns: `minmax(0,1fr) repeat(${teamMetricPreference.selected.length}, minmax(32px,42px))` }} onClick={() => openLeagueMapPlayerCard(player.pid, { context: 'league_team', rosterId: roster.roster_id })}><span><strong>{player.p.full_name || `${player.p.first_name || ''} ${player.p.last_name || ''}`.trim()}</strong><small>{leagueMapPosLabel(player.pos)} · {player.p.team || 'FA'}{player.isStarter ? ' · Starter' : ''}</small></span>{metricSlots(player).map(slot => <span key={slot.key} title={slot.label}>{slot.value}</span>)}</button>)}</div>
          <details className="la-disclosure"><summary>Acquisition history</summary><div className="la-disclosure-body">{players.map(player => <div className="mc-team-scout" key={player.pid}><strong>{player.p.full_name || player.p.last_name}</strong><div>{player.acq.method}{player.acq.cost ? ' · ' + player.acq.cost : ''}{player.acq.date ? ' · ' + player.acq.date : ''}</div></div>)}</div></details>
        </div>}
        {leagueViewMode === 'roster' && (!_phone || !teamMetricPreference) && (
        <div>
        {/* Phone (owner iPhone pass 2026-07-12): the 307px of fixed columns
            crushed the 1fr name track at 375px — scope an h-scroll with a
            min-width floor instead. Desktop/tablet render unchanged. */}
        <div style={{ background: 'var(--black)', border: '1px solid var(--acc-line1, rgba(212,175,55,0.2))', borderRadius: 'var(--card-radius-sm, 8px)', overflow: 'hidden', overflowX: _phone ? 'auto' : 'hidden' }}>
        <div style={{ minWidth: _phone ? '540px' : undefined }}>
          <div style={{ display: 'grid', gridTemplateColumns: '3px 28px 1fr 36px 32px 54px 42px 60px 52px', gap: '4px', padding: '6px 10px', background: 'var(--acc-fill2, rgba(212,175,55,0.08))', borderBottom: '2px solid var(--acc-line1, rgba(212,175,55,0.2))', fontSize: '0.78rem', fontWeight: 700, color: 'var(--gold)', fontFamily: 'var(--font-body)', textTransform: 'uppercase' }}>
            <span></span><span></span>{[{ key:'name', label:'Player', title:'Player name' }, { key:'pos', label:'Pos', title:'Position' }, { key:'age', label:'Age' }, { key:'dhq', label:'DHQ', title:'Player value' }, { key:'tableppg', label:'PPG', title:'Season points per game' }, { key:'acquired', label:'Acquired' }].map(column => window.WR?.PlayerMetrics?.SortButton ? <window.WR.PlayerMetrics.SortButton key={column.key} columnKey={column.key} label={column.label} title={column.title || column.label} sort={teamRosterSort} onSort={sortTeamRoster} /> : <span key={column.key}>{column.label}</span>)}<span title="Acquisition date or season/draft slot">Date</span>
          </div>
          <div style={{ maxHeight: '600px', overflow: 'auto' }}>
            {players.map(r => (
              <div key={r.pid} onClick={() => { if (window._wrSelectPlayer) window._wrSelectPlayer(r.pid); }}
                style={{ display: 'grid', gridTemplateColumns: '3px 28px 1fr 36px 32px 54px 42px 60px 52px', gap: '4px', padding: '5px 10px', borderBottom: '1px solid var(--ov-2, rgba(255,255,255,0.03))', cursor: 'pointer', fontSize: '0.72rem', alignItems: 'center', transition: 'background 0.1s' }}
                onMouseEnter={e => e.currentTarget.style.background = 'var(--acc-fill1, rgba(212,175,55,0.06))'}
                onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
              >
                <div style={{ background: r.isStarter ? 'var(--gold)' : 'transparent', width: '3px', height: '100%' }}></div>
                <div style={{ width: '22px', height: '22px', flexShrink: 0 }}><img src={`https://sleepercdn.com/content/nfl/players/thumb/${r.pid}.jpg`} alt="" onError={e=>e.target.style.display='none'} style={{ width: '22px', height: '22px', borderRadius: '50%', objectFit: 'cover' }} /></div>
                <div style={{ overflow: 'hidden' }}>
                  <div style={{ fontWeight: 600, color: 'var(--white)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.p.full_name || (r.p.first_name + ' ' + r.p.last_name).trim()}</div>
                  <div style={{ fontSize: '0.76rem', color: 'var(--silver)', opacity: 0.65 }}>{r.p.team || 'FA'}</div>
                </div>
                <span style={{ fontSize: '0.7rem', fontWeight: 700, color: r.posCol }}>{leagueMapPosLabel(r.pos)}</span>
                <span style={{ color: 'var(--silver)' }}>{r.p.age ?? '\u2014'}</span>
                <span style={{ fontWeight: 700, fontFamily: 'var(--font-body)', color: r.dhq >= 7000 ? 'var(--good)' : r.dhq >= 4000 ? 'var(--k-3498db, #3498db)' : r.dhq >= 2000 ? 'var(--silver)' : 'var(--ov-8, rgba(255,255,255,0.3))' }}>{Number.isFinite(r.dhq) ? r.dhq.toLocaleString() : '\u2014'}</span>
                <span style={{ color: 'var(--silver)' }}>{r.ppg ?? '\u2014'}</span>
                <span title={r.acq.method + (r.acq.cost ? ' · ' + r.acq.cost : '')} style={{ fontSize: '0.7rem', fontWeight: 600, color: r.acq.method === 'Drafted' ? 'var(--gold)' : r.acq.method === 'Traded' ? 'var(--warn)' : r.acq.method === 'Waiver' ? 'var(--good)' : r.acq.method === 'FA' ? 'var(--k-1abc9c, #1abc9c)' : 'var(--silver)', display: 'inline-block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.acq.method}{r.acq.cost ? ' · ' + r.acq.cost : ''}</span>
                <span style={{ fontSize: 'var(--text-micro)', color: 'var(--silver)', opacity: 0.65, display: 'inline-block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.acq.date}</span>
              </div>
            ))}
          </div>
        </div>
        </div>
        </div>
        )}
      </div>
    );
  }
}

// Phase 8: expose on window so AnalyticsPanel can embed sub-views
// (All Players, Draft Picks, Custom Reports) after League Map was removed from the nav.
window.LeagueMapTab = LeagueMapTab;
