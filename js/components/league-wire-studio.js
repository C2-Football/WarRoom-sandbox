// Optional, evidence-backed graphics. This dialog opens only on an explicit action.
function WrWireStudio({ league, story = null, seasons = [], race = null, weeks = [], initialTab, initialRoundId, onClose, returnFocus }) {
    const dialog = React.useRef(null);
    const panel = React.useRef(null);
    const opener = React.useRef(returnFocus || window.WR?.Journey?.opener() || document.activeElement);
    const closeRef = React.useRef(onClose);
    closeRef.current = onClose;
    const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const id = value => 'wr-studio-' + uid + '-' + value;
    const keyFor = item => String(item?.league_id || item?.id || '') + ':' + String(item?.season || '');
    const model = story?.broadcast?.kind === 'comparison' && story.broadcast.teams?.length === 2 ? story.broadcast : null;
    const choices = [...new Map([...(model?.playoffSeasons || []).map(l => ({ ...l, name: league?.name })), league, ...seasons.map(s => s.league || s)].filter(Boolean).map(l => [keyFor(l), l])).values()].sort((a, b) => Number(b.season) - Number(a.season));
    const tabs = [...(model ? [['comparison', 'Comparison']] : []), ['bracket', 'Bracket'], ['path', 'Playoff path'], ...(race ? [['race', 'Race']] : [])];
    const fallbackTab = model ? 'comparison' : story?.documentary ? 'path' : race && race.futureDecisions !== 0 ? 'race' : 'bracket';
    const [tab, setTab] = React.useState(tabs.some(t => t[0] === initialTab) ? initialTab : fallbackTab);
    const activeTab = tabs.some(t => t[0] === tab) ? tab : fallbackTab;
    const initialLeague = story?.documentary && choices.find(l => String(l.season) === String(story.eventSeason)) || league;
    const unavailableStorySeason = story?.documentary && story.eventSeason && !choices.some(l => String(l.season) === String(story.eventSeason));
    const [selectedKey, setSelectedKey] = React.useState(keyFor(initialLeague));
    const selectedLeague = choices.find(l => keyFor(l) === selectedKey) || league;
    const selectedScope = keyFor(selectedLeague);
    const [entry, setEntry] = React.useState({ key: '', status: 'idle', data: null });
    const [revision, setRevision] = React.useState(0);
    const cache = React.useRef(new Map());
    const forceKey = React.useRef(null);
    const needsPlayoffs = activeTab === 'bracket' || activeTab === 'path';
    const current = entry.key === selectedScope ? entry : { status: 'loading', data: null };
    const retry = () => { forceKey.current = selectedScope; setRevision(n => n + 1); };
    React.useEffect(() => { panel.current?.scrollTo?.({ top: 0 }); }, [activeTab, selectedScope]);

    React.useEffect(() => {
        dialog.current?.showModal();
        return () => {
            const target = opener.current;
            if (target?.isConnected) target.focus({preventScroll:true});
        };
    }, []);
    React.useEffect(() => {
        if (!needsPlayoffs) return undefined;
        let alive = true, timedOut = false;
        const controller = new window.AbortController();
        const saved = cache.current.get(selectedScope) || null;
        const force = forceKey.current === selectedScope;
        forceKey.current = null;
        if (saved && !force) { setEntry({ key: selectedScope, status: saved.status, data: saved }); return undefined; }
        setEntry({ key: selectedScope, status: 'loading', data: saved });
        const timeout = setTimeout(() => {
            timedOut = true; controller.abort();
            if (alive) setEntry({ key: selectedScope, status: 'error', data: saved, message: 'Playoff data timed out.' });
        }, 30000);
        Promise.resolve().then(() => {
            if (!window.WrWirePlayoffs?.load) throw Error('Playoff coverage is unavailable.');
            return window.WrWirePlayoffs.load({ league: selectedLeague, signal: controller.signal, force });
        }).then(result => {
            if (!alive || controller.signal.aborted) return;
            if (!result || result.status === 'error') throw Error(result?.message || 'The playoff picture could not load.');
            if (result.league && keyFor(result.league) !== selectedScope) throw Error('This playoff edition could not be verified.');
            cache.current.set(selectedScope, result);
            setEntry({ key: selectedScope, status: result.status, data: result });
        }).catch(error => {
            if (alive && !timedOut && error?.name !== 'AbortError') setEntry({ key: selectedScope, status: 'error', data: saved, message: error.message || 'The playoff picture could not load.' });
        }).finally(() => clearTimeout(timeout));
        return () => { alive = false; controller.abort(); clearTimeout(timeout); };
    }, [selectedScope, needsPlayoffs, revision]);

    const close = event => {
        event?.stopPropagation();
        event?.preventDefault();
        // Release the native modal before React removes the node. The parent
        // dialog is inert until then, so it cannot reliably take focus.
        const callback = closeRef.current;
        closeRef.current = null;
        if (dialog.current?.open) dialog.current.close?.();
        if (!callback) return;
        if (window.WR?.Journey?.current().studio) window.history.back();
        else callback();
    };
    const keyTabs = event => {
        const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
        if (!direction && event.key !== 'Home' && event.key !== 'End') return;
        event.preventDefault();
        const index = tabs.findIndex(t => t[0] === activeTab);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + direction + tabs.length) % tabs.length;
        setTab(tabs[next][0]);
        event.currentTarget.querySelectorAll('[role="tab"]')[next]?.focus();
    };
    const data = current.data;
    const qualified = activeTab === 'race' && current.status === 'ready'
        ? window.WrWirePlayoffs?.qualifiers?.(league, data, race) : null;
    const ledger = React.useMemo(() => race && weeks?.length && league?.rosters?.length
        ? window.WrWireHunt?.ledger?.(league,weeks,race.throughWeek) : null, [league, weeks, race?.throughWeek]);
    const disagreement = React.useMemo(() => {
        if (current.status!=='ready' || !needsPlayoffs || !data || !race || race.forecastHold || selectedScope!==keyFor(league) ||
            !weeks?.length || !window.App?.PlayoffSeeding?.prepare) return false;
        if (!ledger) return false;
        const plan=window.App.PlayoffSeeding.prepare({league,race,ledger,priorSeasons:seasons});
        return window.App.PlayoffSeeding.compareOpening?.({league,race,ledger,plan,data});
    },[current.status,needsPlayoffs,data,race,selectedScope,league,ledger,seasons]);
    const noBracket = ['unsupported', 'empty'].includes(data?.status);
    return <dialog ref={dialog} className="wr-wire-studio" aria-labelledby={id('title')} onCancel={close} onClose={close}>
        <header className="wr-studio-mast"><div><h2 id={id('title')}>The Wire<span>.</span> <small>Studio</small></h2><p>{league?.name || 'Your league'}</p></div><button type="button" onClick={close} aria-label="Close Wire Studio">Close ×</button></header>
        <nav className="wr-studio-tabs" style={{ '--studio-tabs': tabs.length }} role="tablist" aria-label="Wire Studio views" onKeyDown={keyTabs}>{tabs.map(([value, label]) => <button type="button" key={value} role="tab" id={id(value + '-tab')} aria-controls={id('panel')} aria-selected={activeTab === value} tabIndex={activeTab === value ? 0 : -1} onClick={() => setTab(value)}>{label}</button>)}</nav>
        <section ref={panel} className="wr-studio-panel" id={id('panel')} role="tabpanel" aria-labelledby={id(activeTab + '-tab')} tabIndex={0}>
            {needsPlayoffs && <><div className="wr-studio-editions"><label>Season<select aria-label="Playoff season" value={selectedScope} onChange={event => setSelectedKey(event.target.value)}>{choices.map(l => <option key={keyFor(l)} value={keyFor(l)}>{l.season}{choices.some(other => other !== l && String(other.season) === String(l.season)) && ' · ' + (l.name || 'League')}</option>)}</select></label><button type="button" onClick={retry} disabled={current.status === 'loading'} aria-label="Refresh playoffs" title="Refresh playoffs">↻</button></div>{unavailableStorySeason && <p className="wr-studio-notice">This story covers {story.eventSeason}, whose playoff bracket is not available in the loaded seasons.</p>}</>}
            {activeTab === 'comparison' && model && <WrWireStudioComparison key={story?.id || model.headline} model={model} />}
            {activeTab === 'race' && race && <WrWireStudioRace race={race} season={league?.season} league={league} ledger={ledger} qualified={qualified} />}
            {needsPlayoffs && <>
                {current.status === 'loading' && <p role="status" className="wr-studio-notice">{data ? 'Refreshing playoffs…' : 'Loading playoffs…'}</p>}
                {current.status === 'error' && <div role="alert" className="wr-studio-notice"><p>{current.message}</p>{data && <p>Showing the last available edition for this season.</p>}<button type="button" onClick={retry}>Try again</button></div>}
                {data && <>{!noBracket && <div className={'wr-studio-edition-status' + (data.provisional ? ' is-provisional' : '')}><strong>{data.provisional ? 'Sleeper · Provisional field' : 'Official bracket'}</strong>{data.provisional && <span>{disagreement ? 'First round differs from Dynasty HQ through Week '+race.throughWeek+'.' : 'Places and byes can change'}</span>}</div>}
                    {disagreement && <details className="wr-studio-draw-diff">
                        <summary>{data.provisional ? 'Compare opening draws' : 'First round differs from standings order'}</summary>
                        {disagreement.divisionSwap
                            ? <p>The draw matches Sleeper’s division seeding. Division winner {disagreement.divisionSwap.winner} moves ahead of {disagreement.divisionSwap.wildcard} into third.</p>
                            : <div>{[[data.provisional ? 'Dynasty HQ' : 'By standings',disagreement.hq],[data.provisional ? 'Sleeper' : 'Official games',disagreement.sleeper]].map(([source,games])=>
                                <section key={source}><h4>{source}</h4>{games.map((pair,i)=><p key={i}>{pair}</p>)}</section>)}</div>}
                        {disagreement.evidence.map((t,i)=><p key={i}>Seed {t.seed} goes to {t.winner} after a <span className="wr-wire-score-token">{t.score}</span> win over {t.loser} in Week {t.week}.</p>)}
                    </details>}
                    {data.message && (!data.provisional || !data.message.startsWith('If the season ended today:')) && <p className="wr-studio-notice">{data.message}</p>}
                    {!(noBracket && data.message) && (activeTab === 'bracket' ? <WrWireStudioBracket key={selectedScope} data={data} league={selectedLeague} initialRoundId={initialRoundId} ownerFirst={Number(data.season) < Number(window.S?.nflState?.season || league?.season)} /> : <WrWireStudioPath key={selectedScope} data={data} ownerFirst={Number(data.season) < Number(window.S?.nflState?.season || league?.season)} />)}
                    <WrWireStudioSources notes={[...(data.notes || []), ...(data.message ? [data.message] : []), ...(data.checkedAt ? ['Checked ' + new Date(data.checkedAt).toLocaleString()] : [])]} sources={data.sources} />
                </>}
            </>}
        </section>
    </dialog>;
}

function WrWireStudioSources({ notes = [], sources = [] }) {
    const unique = [...new Map(sources.map(s => [s.url || JSON.stringify(s), s])).values()];
    const context = [...new Set(notes.map(note => typeof note === 'string' ? note : note.text || note.label).filter(Boolean))];
    return context.length || unique.length ? <details className="wr-studio-sources"><summary>Data & context</summary>{context.map((note, i) => <p key={'note-' + i}>{note}</p>)}{unique.map((source, i) => <p key={'source-' + i}>{source.url && /^https?:\/\//.test(source.url) ? <a href={source.url} target="_blank" rel="noopener noreferrer">{(source.label || 'Source').replace(/winners_bracket/gi,'Championship bracket')}</a> : source.workbook ? source.workbook + ' · ' + source.sheet + '!' + source.range : source.label || source.text}</p>)}</details> : null;
}

function WrWireStudioComparison({ model }) {
    const series = model.series || [];
    const [seriesId, setSeriesId] = React.useState(series[0]?.id || '');
    const chosen = series.find(s => s.id === seriesId) || series[0];
    const meetings = chosen?.meetings || [];
    const [meetingId, setMeetingId] = React.useState('');
    const meeting = meetings.find(m => m.id === meetingId) || meetings[meetings.length - 1];
    const score = value => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—';
    const ownerFirst = !!model.ownerFirst && chosen?.id !== 'result';
    const primaryName = team => ownerFirst ? team.ownerName || team.name : team.teamName || team.name;
    const secondaryName = team => ownerFirst ? team.teamName : team.ownerName;
    const hasWins = chosen?.wins?.length === 2 && chosen.wins.every(n => typeof n === 'number' && Number.isFinite(n));
    const points = meeting?.points || [];
    const hasTrack = points.length === 2 && points.every(p => typeof p === 'number' && Number.isFinite(p) && p >= 0) && points[0] + points[1] > 0;
    return <article className="wr-studio-comparison">
        <div className="wr-studio-eyebrow">{model.eyebrow || 'Matchup profile'} · {model.season}</div><h3>{model.headline}</h3>
        {series.length > 1 && <label className="wr-studio-select">Compare<select aria-label="Comparison scope" value={chosen.id} onChange={event => { setSeriesId(event.target.value); setMeetingId(''); }}>{series.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>}
        {chosen && (series.length===1 || chosen.scope) && <p className="wr-studio-scope">{[series.length===1 && chosen.label, chosen.scope].filter(Boolean).join(' · ')}</p>}
        <div className="wr-studio-versus">{model.teams.map((team, i) => <React.Fragment key={team.ownerId || team.name || i}>{i === 1 && <div className="wr-studio-series">{hasWins ? <><strong>{chosen.wins[0]}<span>–</span>{chosen.wins[1]}</strong><small>{chosen.ties ? chosen.ties + ' tied meeting' + (chosen.ties === 1 ? '' : 's') : 'Wins'}</small></> : <strong className="wr-studio-vs">vs.</strong>}</div>}<div className="wr-studio-person"><span className="wr-studio-identity" aria-hidden="true" /><strong>{primaryName(team)}</strong>{secondaryName(team) && secondaryName(team) !== primaryName(team) && <small><span>{ownerFirst ? model.season + ' team' : 'Owner'}</span>{secondaryName(team)}</small>}</div></React.Fragment>)}</div>
        {model.teams.some(t => t.record != null || t.average != null) && <><p className="wr-studio-now-label">{model.season}{model.throughWeek ? ' · Through Week ' + model.throughWeek : ''}{model.recordScope ? ' · ' + model.recordScope : ''}</p><div className="wr-studio-now">{model.teams.map((team, i) => <div key={i}><strong>{team.record ?? '—'}</strong>{team.h2hRecord != null && team.h2hRecord !== team.record && <small>Season H2H: {team.h2hRecord}</small>}{team.average != null && <small>{score(team.average)} points per week</small>}</div>)}</div></>}
        {model.trajectory?.weeks?.length > 0 && <WrWireStudioTrajectory model={model} />}
        {meeting && <div className="wr-studio-replay"><div className="wr-studio-replay-heading"><h4>{meetings.length > 1 ? 'Revisit the meetings' : 'The recorded result'}</h4>{meetings.length > 1 && <label>Meeting<select aria-label="Recorded meeting" value={meeting.id} onChange={event => setMeetingId(event.target.value)}>{meetings.map(m => <option key={m.id} value={m.id}>{m.label || [m.season, m.week ? 'Week ' + m.week : ''].filter(Boolean).join(' · ')}</option>)}</select></label>}</div>
            {meetings.length > 1 && <ol className="wr-studio-meeting-timeline" aria-label="Meeting timeline">{meetings.map(m => {
                const complete = m.points?.length === 2 && m.points.every(value => typeof value === 'number' && Number.isFinite(value));
                const winner = m.winnerIndex === 0 || m.winnerIndex === 1 ? m.winnerIndex : complete && m.points[0] !== m.points[1] ? m.points[0] > m.points[1] ? 0 : 1 : null;
                const winnerName = winner == null ? '' : m.ownerNames?.[winner] || m.names?.[winner] || primaryName(model.teams[winner]);
                const tied = complete && m.points[0] === m.points[1];
                const resultLabel = tied ? winner != null ? `${winnerName} · recorded winner` : 'Tied' : winner != null ? `${winnerName} won` : 'Result unavailable';
                const timelineScore = complete ? (winner === 1 && !tied ? [m.points[1], m.points[0]] : m.points).map(score).join('–') : 'Score unavailable';
                return <li key={m.id}><button type="button" aria-pressed={meeting.id === m.id} onClick={() => setMeetingId(m.id)}><span>{m.label || [m.season, m.week ? 'Week ' + m.week : ''].filter(Boolean).join(' · ')}</span><strong>{resultLabel}</strong><small>{tied && winner != null ? 'Tied · ' : ''}{timelineScore}</small></button></li>;
            })}</ol>}
            <div className="wr-studio-result" aria-live="polite"><p>{meeting.label || [meeting.season, meeting.week ? 'Week ' + meeting.week : ''].filter(Boolean).join(' · ')}</p><div className="wr-studio-result-teams">{model.teams.map((team, i) => <div key={i}><small>{meeting.ownerNames?.[i] || meeting.names?.[i] || team.name}</small>{meeting.teamNames?.[i] && meeting.teamNames[i] !== (meeting.ownerNames?.[i] || meeting.names?.[i]) && <small>{meeting.season} · {meeting.teamNames[i]}</small>}<strong>{score(points[i])}</strong></div>)}</div><small>Fantasy points</small>{hasTrack && <div className="wr-studio-result-track" aria-hidden="true"><span style={{ width: (points[0] / (points[0] + points[1]) * 100) + '%' }} /><span /></div>}{meeting.caption && <p className="wr-studio-caption">{meeting.caption}</p>}</div>
        </div>}
        {!meeting && <p className="wr-studio-notice">No verified past meeting.</p>}
        <WrWireStudioSources notes={model.notes} sources={[...(model.sources || []), ...(meeting?.sources || [])]} />
    </article>;
}

function WrWireStudioTrajectory({ model }) {
    const trajectory = model.trajectory, weeks = trajectory.weeks || [];
    const [selectedWeek, setSelectedWeek] = React.useState(null);
    const selected = weeks.find(entry => entry.week === selectedWeek);
    if (!weeks.length) return null;
    const valid = value => typeof value === 'number' && Number.isFinite(value);
    const values = weeks.flatMap(entry => entry.teams.map(team => team.points)).filter(valid);
    const low = Math.min(0, ...values), high = Math.max(1, ...values);
    const x = i => 48 + i * 542 / Math.max(1, weeks.length - 1), y = value => 164 - (value - low) * 140 / (high - low);
    const name = team => model.ownerFirst ? team.ownerName || team.name : team.teamName || team.name;
    return <section className="wr-studio-trajectory"><h4>Weekly scoring</h4>
        <svg viewBox="0 0 620 195" role="img" aria-label="Weekly fantasy points for the two teams"><title>Weekly fantasy points through Week {trajectory.throughWeek}</title><line x1="48" x2="590" y1={y(0)} y2={y(0)} className="wr-studio-chart-axis" /><text x="3" y="26">{high.toFixed(0)}</text><text x="3" y="168">{low.toFixed(0)}</text>{model.teams.map((team, index) => <g key={index} className={'wr-studio-chart-team-' + index}>{weeks.every(entry => valid(entry.teams[index]?.points)) && <polyline fill="none" points={weeks.map((entry, i) => `${x(i)},${y(entry.teams[index].points)}`).join(' ')} />}{weeks.map((entry, i) => valid(entry.teams[index]?.points) && <circle key={entry.week} cx={x(i)} cy={y(entry.teams[index].points)} r={entry.week === selected?.week ? 5 : 3}><title>{name(team)} · Week {entry.week}: {entry.teams[index].points.toFixed(2)}</title></circle>)}</g>)}{weeks.map((entry, i) => <text key={entry.week} x={x(i)} y="187" textAnchor="middle">{entry.week}</text>)}</svg>
        <div className="wr-studio-chart-legend">{model.teams.map((team, i) => <span key={i} className={'wr-studio-chart-team-' + i}>{name(team)}</span>)}</div>
        <div className="wr-studio-week-picks" role="group" aria-label="Inspect a completed week">{weeks.map(entry => <button type="button" key={entry.week} aria-pressed={entry.week === selected?.week} onClick={() => setSelectedWeek(entry.week === selectedWeek ? null : entry.week)}>Week {entry.week}</button>)}</div>
        <div className="wr-studio-trajectory-detail" aria-live="polite">{selected && <><h4>After Week {selected.week}</h4>{model.teams.map((team, i) => <div key={i}><strong>{name(team)}</strong><span>{valid(selected.teams[i]?.points) ? selected.teams[i].points.toFixed(2) : '—'} pts</span><small>{selected.teams[i]?.record || 'Record unavailable'}{selected.teams[i]?.h2hRecord && selected.teams[i].h2hRecord !== selected.teams[i].record ? ' · H2H ' + selected.teams[i].h2hRecord : ''}</small></div>)}</>}</div>
        <WrWireStudioSources notes={trajectory.notes} sources={selected?.sources || weeks.at(-1)?.sources} />
    </section>;
}

function WrWireStudioTeamName({ team, ownerFirst = false }) {
    const primary = ownerFirst ? team?.ownerName || team?.name : team?.name;
    const secondary = ownerFirst ? team?.name : team?.ownerName;
    return <>{primary || 'Opponent to be decided'}{secondary && secondary !== primary && <span className="wr-studio-team-owner">{secondary}</span>}</>;
}

function WrWireStudioBracket({ data, league, initialRoundId, ownerFirst = false }) {
    const rounds = data.rounds || [];
    const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const requestedRound = initialRoundId == null ? -1 : rounds.findIndex(round => round.id === initialRoundId);
    const [roundIndex, setRoundIndex] = React.useState(() => {
        if (requestedRound >= 0) return requestedRound;
        const next = rounds.findIndex(r => r.games?.some(g => !g.winnerId));
        return next >= 0 ? next : data.paths?.some(p => p.champion) ? rounds.length - 1 : 0;
    });
    // Use the same weekly score subscription as Overview. Only official
    // advancement can replace a weekly score with a final round total.
    const live = window.App?.LeagueLiveScores;
    const week = live?.currentWeek?.(league);
    const liveRound = rounds.find(round => round.weeks?.includes(week));
    const enabled = !!(liveRound && league && league.status !== 'complete' && window.S?.nflState?.season_type === 'regular'
        && Number(window.S.nflState.season) === Number(league.season) && liveRound.games?.some(game => !game.winnerId)
        && window.WrWirePlayoffs?.openingField?.(league, data));
    const board = live?.useScores?.({ league, week, enabled });
    const [showAll, setShowAll] = React.useState(() => requestedRound < 0 && rounds.length > 1 && !!window.matchMedia?.('(min-width: 920px)').matches);
    const [activeGame, setActiveGame] = React.useState(null);
    const index = Math.min(roundIndex, Math.max(0, rounds.length - 1));
    const anchor = gameId => `wr-studio-game-${uid}-${gameId}`;
    const follow = gameId => {
        const next = rounds.findIndex(round => round.games?.some(game => String(game.id) === String(gameId)));
        if (next < 0) return;
        setRoundIndex(next); setActiveGame({ id: String(gameId) });
    };
    React.useEffect(() => {
        if (!activeGame) return;
        const target = document.getElementById?.(anchor(activeGame.id));
        target?.focus({ preventScroll: true }); target?.scrollIntoView?.({ block: 'nearest' });
    }, [activeGame, index, showAll]);
    const format = points => typeof points === 'number' && Number.isFinite(points) ? points.toFixed(2) : '—';
    const routineNotes = new Set(['A current-field matchup; playoff qualification and this assignment are not final.', 'A provisional field; later-round participants have not been decided.', 'Waiting for the previous round or an official matchup assignment.']);
    const shortRound = label => label === 'Championship' ? 'Final' : label;
    return <div className="wr-studio-bracket">
        <div className="wr-studio-bracket-controls">
            <div className="wr-studio-view-heading">
                <h3 className="wr-wire-sr-only">The playoff bracket</h3>
                {rounds.length > 1 && <button className="wr-studio-all-rounds" type="button" aria-pressed={showAll} onClick={() => setShowAll(value => !value)}>{showAll ? 'One round' : 'All rounds'}</button>}
            </div>
            {!rounds.length && <p>No verified playoff matchups are available for this season yet.</p>}
            {rounds.length > 1 && <nav className="wr-studio-round-nav" aria-label="Bracket rounds">
                {rounds.map((round, i) => <button key={round.id || i} type="button" aria-pressed={!showAll && index === i} onClick={() => { setRoundIndex(i); setShowAll(false); setActiveGame(null); }}>
                    <span>{shortRound(round.label)}</span>
                    <small>{round.weeks?.length ? 'Wk ' + round.weeks.join('–') : 'Timing unverified'}</small>
                </button>)}
            </nav>}
        </div>
        <div className={'wr-studio-rounds' + (showAll ? ' is-overview' : ' is-focused')}>{rounds.map((round, i) => <section key={round.id || i} className="wr-studio-round" data-title={round.label==='Championship' || undefined} hidden={!showAll && index !== i} aria-label={round.label}>
            <header className={!showAll && rounds.length > 1 ? 'wr-wire-sr-only' : undefined}><h4>{round.label}</h4><small>{round.weeks?.length ? (round.weeks.length>1 ? 'Weeks ' : 'Week ') + round.weeks.join('–') : 'Week unverified'}</small></header>
            {round.byes?.length > 0 && <div className="wr-studio-byes"><strong>{data.provisional ? 'Current byes' : 'First-round byes'}{data.provisional && <small>Would enter {rounds[i + 1]?.label || 'the next round'}</small>}</strong><div>{round.byes.map(team => <span key={team.id}><WrWireStudioTeamName team={team} ownerFirst={ownerFirst} /></span>)}</div></div>}
            <div className="wr-studio-round-games">{(round.games || []).map((game, n) => {
                const weekly = enabled && round === liveRound && window.App.OverviewPostseason?.livePair(game, round, board);
                const status = weekly ? (weekly.stale ? 'Last available · ' : '') + 'Week ' + weekly.week
                    : game.status === 'final' ? 'Final' : game.status === 'scheduled' ? 'Scheduled' : 'Awaiting verification';
                return <article key={game.id || n} id={anchor(game.id)} tabIndex={-1} className={'wr-studio-bracket-game' + (activeGame?.id === String(game.id) ? ' is-selected' : '')} aria-label={`${round.label} game ${game.id || n + 1}`}>
                    <header className="wr-studio-game-heading"><span>Game {game.id || n + 1}</span>{!data.provisional && <span>{status}</span>}</header>
                    {(game.teams || []).map((team, side) => {
                        const source = game.fromGames?.find(item => item.side === side);
                        const winner = !data.provisional && team.id != null && String(team.id) === String(game.winnerId);
                        return <div className={'wr-studio-bracket-team' + (winner ? ' is-winner' : '')} key={team.id || 'side-' + side}>
                            <span>{team.id == null && source ? <button className="wr-studio-feeder" type="button" onClick={() => follow(source.id)}>Winner of Game {source.id} <span aria-hidden="true">↗</span></button> : <WrWireStudioTeamName team={team} ownerFirst={ownerFirst} />}{winner && <small>{round.label === 'Championship' ? 'Champion' : 'Advanced'}</small>}</span>
                            {!data.provisional && <strong>{format(weekly ? weekly.points[side] : team.points)}</strong>}
                        </div>;
                    })}
                    {!data.provisional && game.status==='final' && game.legs?.length>1 && game.legs.every(leg=>leg.points?.length===2 && leg.points.every(Number.isFinite)) &&
                        <details className="wr-studio-legs"><summary>Weekly scores</summary>
                            <table><thead><tr><th scope="col">Team</th>{game.legs.map(leg=><th key={leg.week} scope="col">Wk {leg.week}</th>)}</tr></thead>
                                <tbody>{game.teams.map((team,side)=><tr key={team.id}>
                                    <th scope="row"><WrWireStudioTeamName team={team} ownerFirst={ownerFirst} /></th>
                                    {game.legs.map(leg=><td key={leg.week}>{format(leg.points[side])}</td>)}
                                </tr>)}</tbody>
                            </table>
                        </details>}
                    {game.note && !routineNotes.has(game.note) && <p className="wr-studio-game-note">{game.note}</p>}
                    {game.nextGames?.length > 0 && <footer className="wr-studio-bracket-links">{game.nextGames.map((next, j) => <button key={next.id + ':' + j} type="button" onClick={() => follow(next.id)}>Winner → {shortRound(next.label)} <span>Game {next.id} ↗</span></button>)}</footer>}
                    {!data.provisional && game.fromGames?.length > 0 && <details className="wr-studio-game-origins"><summary>Earlier games</summary>{game.fromGames.map((source, j) => <button key={source.id + ':' + j} type="button" onClick={() => follow(source.id)}>{source.label} · Game {source.id}</button>)}</details>}
                </article>;
            })}</div>
        </section>)}</div>
    </div>;
}

function WrWireStudioPath({ data, ownerFirst = false }) {
    const paths = data.paths || [];
    const [teamId, setTeamId] = React.useState('');
    const path = paths.find(p => String(p.team.id) === teamId) || paths[0];
    const [roundIndex, setRoundIndex] = React.useState(null);
    const rounds = path?.rounds || [];
    const latestKnown = rounds.reduce((latest, r, i) => r.conditional ? latest : i, 0);
    const index = roundIndex != null && roundIndex < rounds.length ? roundIndex : latestKnown;
    const round = rounds[index];
    const score = value => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—';
    const primary = team => ownerFirst ? team?.ownerName || team?.name : team?.name;
    const allGames = (data.rounds || []).flatMap(r => r.games || []);
    const game = round && allGames.find(g => String(g.id) === String(round.gameId));
    const previousGameId = rounds[index - 1]?.gameId;
    const incoming = game?.fromGames?.find(source => String(source.id) === String(previousGameId));
    const otherSide = incoming ? 1 - incoming.side : -1;
    const possibleTeam = otherSide >= 0 ? game.teams?.[otherSide] : null;
    const possibleSource = game?.fromGames?.find(source => source.side === otherSide);
    const next = rounds[index + 1];
    const awaitingOpponent = round?.caption === 'Waiting for the previous round or an official matchup assignment.';
    const duplicateCaption = awaitingOpponent || (round?.status === 'scheduled' && round.caption === 'Matchup ahead') ||
        (round?.points?.length === 2 && round.points.every(Number.isFinite)
            && ['Won ', 'Lost '].some(prefix => round.caption === prefix + round.points.map(score).join('–')));
    return <div className="wr-studio-path"><h3 className="wr-wire-sr-only">Playoff path</h3>{path ? <>
        <label className="wr-studio-select wr-studio-team-picker">
            <span aria-hidden="true">{round && (!round.bye || path.champion) ? 'Change team' : primary(path.team)}</span>
            <select aria-label="Playoff path team" value={String(path.team.id)} onChange={event => { setTeamId(event.target.value); setRoundIndex(null); }}>{paths.map(p => <option key={p.team.id} value={String(p.team.id)}>{[primary(p.team), ownerFirst ? p.team.name : p.team.ownerName].filter((name, i, all) => name && all.indexOf(name) === i).join(' · ')}</option>)}</select></label>
        {!data.provisional && path.champion && <p className="wr-studio-champion">{data.season} champion · {primary(path.team)}</p>}
        {rounds.length > 1 && <nav className="wr-studio-path-stops" aria-label="Playoff rounds">{rounds.map((r, i) => <button type="button" key={i} aria-pressed={index === i} onClick={() => setRoundIndex(i)}><span className="wr-studio-dot" aria-hidden="true">{i + 1}</span><strong>{r.label === 'Championship' ? 'Final' : r.label}</strong><small>{r.weeks?.length ? 'Wk ' + r.weeks.join('–') : 'Timing unverified'}{(r.bye || r.conditional) && <span className={index === i ? 'wr-wire-sr-only' : undefined}>{r.bye ? ' · Bye' : ' · If advancing'}</span>}</small></button>)}</nav>}
        {round ? <div className="wr-studio-path-result" aria-live="polite">
            <header className={rounds.length > 1 ? 'wr-wire-sr-only' : 'wr-studio-path-result-heading'}><h4>{round.label}</h4><span>{round.weeks?.length ? (round.weeks.length>1 ? 'Weeks ' : 'Week ') + round.weeks.join('–') : 'Week unverified'}</span></header>
            {round.conditional ? <><p className="wr-studio-path-condition">With a win by {primary(path.team)}</p><div className="wr-studio-path-opponent"><small>Possible next opponent</small><strong>{possibleTeam?.id != null ? primary(possibleTeam) : possibleSource ? 'Winner of Game ' + possibleSource.id : 'Opponent to be decided'}</strong></div></>
                : round.bye ? <><div className="wr-studio-path-opponent"><strong>{data.provisional ? 'Bye in this snapshot' : 'First-round bye'}</strong>{next?.weeks?.length>0 && <span>Next game · Week {next.weeks.join('–')}</span>}</div></>
                    : <>{!awaitingOpponent && <span className="wr-studio-status">{data.provisional ? 'Matchup in the current field' : round.status === 'final' ? 'Final' : round.status === 'scheduled' ? 'Scheduled' : 'Awaiting verification'}</span>}<div className="wr-studio-path-score"><span><WrWireStudioTeamName team={path.team} ownerFirst={ownerFirst} /></span>{!data.provisional && <strong>{score(round.points?.[0])}</strong>}</div><div className="wr-studio-path-score"><span>{typeof round.opponent === 'string' ? round.opponent : <WrWireStudioTeamName team={round.opponent} ownerFirst={ownerFirst} />}</span>{!data.provisional && <strong>{score(round.points?.[1])}</strong>}</div>{!data.provisional && round.caption && !duplicateCaption && <p className="wr-studio-path-caption">{round.caption}</p>}</>}
            {next && <button className="wr-studio-path-next" type="button" onClick={() => setRoundIndex(index + 1)}>{round.bye ? 'Next round' : data.provisional || round.status !== 'final' ? 'If advancing' : 'Next round'} → {next.label}</button>}
        </div> : <p>No verified rounds are available for this team yet.</p>}
    </> : <p>No verified playoff paths are available for this season yet.</p>}</div>;
}

function WrWireStudioRace({ race, season, league, ledger, qualified }) {
    const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const official = race.futureDecisions === 0 && qualified;
    const rows = (race.rows || []).map(row => official
        ? {...row, status:qualified.has(String(row.id)) ? 'Clinched' : 'Eliminated'} : row);
    const recordOrder = rows.length > 0 && rows.every(row => [row.wins, row.losses, row.ties].every(value => typeof value === 'number' && Number.isFinite(value) && value >= 0));
    const finalPoints = race.futureDecisions === 0 && recordOrder && rows.every(t => Number.isFinite(t.pointsFor));
    if (recordOrder) rows.sort((a, b) => (b.wins + b.ties / 2) - (a.wins + a.ties / 2)
        || (finalPoints && b.pointsFor - a.pointsFor) || String(a.name || a.id).localeCompare(String(b.name || b.id)));
    const scope = [season, race.throughWeek, race.futureDecisions, rows.map(row => String(row.id)).sort().join(',')].join(':');
    const [tools, setTools] = React.useState({ scope: '', open: false, teamId: '', wins: 0, focus: 0 });
    const state = tools.scope === scope ? tools : { scope, open: false, teamId: '', wins: 0, focus: 0 };
    const selected = rows.find(row => String(row.id) === state.teamId) || rows[0];
    const future = race.futureDecisions;
    const finished = future === 0;
    const futureKnown = typeof future === 'number' && Number.isInteger(future) && future >= 0;
    const chosenWins = futureKnown && Number.isInteger(state.wins) ? Math.max(0, Math.min(state.wins, future)) : 0;
    const scenario = !finished && state.open && selected && futureKnown && window.WrWirePlayoffs?.scenario?.({ race, teamId: selected.id, wins: chosenWins });
    const detailId = 'wr-studio-race-detail-' + uid;
    const teamId = id => 'wr-studio-race-team-' + uid + '-' + rows.findIndex(row => String(row.id) === String(id));
    const openTeam = id => setTools({ ...state, scope, open: true, teamId: String(id), wins: 0, focus: state.focus + 1 });
    const closeTools = () => {
        setTools({ ...state, scope, open: false });
        window.requestAnimationFrame(() => document.getElementById?.(teamId(selected?.id))?.focus());
    };
    React.useEffect(() => {
        if (!state.open) return;
        window.requestAnimationFrame(() => {
            const panel = document.getElementById?.(detailId);
            panel?.focus({ preventScroll: true });
            panel?.scrollIntoView?.({ block: 'nearest', behavior: 'auto' });
        });
    }, [state.open, state.focus, detailId]);
    const statuses = new Set(['Clinched', 'Eliminated', 'In the race']);
    const showStatus = (official || race.supported) && rows.some(row => statuses.has(row.status));
    const weeksKnown = typeof race.remainingWeeks === 'number' && Number.isInteger(race.remainingWeeks) && race.remainingWeeks >= 0;
    const median = race.decisionsPerWeek === 2;
    const cutoff = race.throughWeek > 0 ? 'Through Week ' + race.throughWeek : '';
    const report = race.seedReport?.body || race.seedingRule?.text || 'League division or seeding rules decide the field.';
    const caveat = cutoff && report.startsWith(cutoff + ', ') ? report.slice(cutoff.length + 2) : report;
    const context = [...(race.reason ? [race.reason] : []), ...(finished ? [] : race.notes || []), ...(recordOrder && !finalPoints ? ['Ties count as half a win. Equal records appear alphabetically.'] : [])];
    return <div className="wr-studio-race">
        <header className="wr-studio-race-heading"><h3>{finished ? 'Final records' : 'The playoff race'}</h3><div className="wr-studio-eyebrow">{season} · {cutoff || 'Awaiting completed results'}</div></header>
        {rows.length > 0 ? <>
            {!finished && <div className="wr-studio-race-summary">
                {race.slots > 0 && <div><strong>{race.slots}</strong><span>playoff {race.slots === 1 ? 'place' : 'places'}</span></div>}
                {weeksKnown && <div><strong>{race.remainingWeeks}</strong><span>regular-season {race.remainingWeeks === 1 ? 'week' : 'weeks'} left</span></div>}
            </div>}
            {median && <p className="wr-studio-race-context">Head-to-head + median{futureKnown && !finished && ' · '+future+' decisions left'}</p>}
            {!official && !race.supported && caveat && <p className="wr-studio-race-caveat">{caveat}</p>}
            <table className="wr-studio-race-table">
                <caption><div>{finished && race.slots > 0 && <span>{race.slots} playoff {race.slots === 1 ? 'place' : 'places'}</span>}<span>{finalPoints ? 'Record, then points' : recordOrder ? 'Record order' : 'Team records'} · not playoff seeds</span></div></caption>
                <thead><tr><th scope="col">Team</th><th scope="col">Record</th>{showStatus && <th scope="col">{finished ? 'Status' : 'Race'}</th>}</tr></thead>
                <tbody>{rows.map(row => <tr key={row.id} className={state.open && String(selected?.id) === String(row.id) ? 'is-selected' : ''}>
                    <th scope="row">{finished
                        ? <span className="wr-studio-race-team-name" style={{ padding: '7px 6px' }}><WrWireStudioTeamName team={row} /></span>
                        : <button id={teamId(row.id)} type="button" className="wr-studio-race-team" aria-label={`Explore ${row.name || row.ownerName || 'team'}’s finish`} aria-expanded={state.open && String(selected?.id) === String(row.id)} aria-controls={detailId} onClick={() => openTeam(row.id)}><span className="wr-studio-race-team-name">{row.name || row.ownerName || 'Team'}</span>{row.ownerName && row.ownerName !== row.name && <span className="wr-studio-team-owner">{row.ownerName}</span>}</button>}</th>
                    <td className="wr-studio-race-record">{row.record || '—'}</td>
                    {showStatus && <td className="wr-studio-race-status">{statuses.has(row.status) && <span className={row.status === 'Clinched' ? 'is-clinched' : row.status === 'Eliminated' ? 'is-eliminated' : 'is-open'}>{row.status === 'In the race' ? (finished ? 'Pending' : 'In race') : row.status}</span>}</td>}
                </tr>)}</tbody>
            </table>
            {finished && ledger && window.WrScoreReconciliation && <window.WrScoreReconciliation league={league} ledger={ledger} throughWeek={race.throughWeek} />}
            {!finished && !state.open && <button type="button" className="wr-studio-race-explore" aria-expanded={false} aria-controls={detailId} onClick={() => openTeam(selected.id)}>Explore a team’s finish</button>}
            {!finished && state.open && selected && <section id={detailId} className="wr-studio-scenario" tabIndex={-1} aria-label="Selected team finish">
                <div className="wr-studio-scenario-heading"><h4>Finish scenario</h4><button type="button" onClick={closeTools}>Close details</button></div>
                <label>Team<select aria-label="Race scenario team" value={String(selected.id)} onChange={event => openTeam(event.target.value)}>{rows.map(row => <option key={row.id} value={String(row.id)}>{row.name}{row.ownerName && row.ownerName !== row.name ? ' · ' + row.ownerName : ''}</option>)}</select></label>
                <div className="wr-studio-race-team-detail"><strong>{selected.record || '—'} now</strong>{typeof selected.minWins === 'number' && typeof selected.maxWins === 'number' && Number.isFinite(selected.minWins) && Number.isFinite(selected.maxWins) && <span>Possible final wins · {selected.minWins === selected.maxWins ? selected.minWins : selected.minWins + '–' + selected.maxWins}</span>}{race.supported && selected.needed && <p>{selected.needed}</p>}</div>
                {scenario ? <>
                    <label className="wr-studio-scenario-slider">Additional wins<input aria-label="Additional wins" type="range" min="0" max={future} step="1" value={chosenWins} onChange={event => setTools({ ...state, scope, wins: Number(event.target.value) })} /><span>{chosenWins} of {future} remaining {median ? 'head-to-head + median decisions' : future===1?'game':'games'}</span></label>
                    <div className="wr-studio-scenario-result" aria-live="polite"><strong>{scenario.finalRecord}</strong><span>Scenario record · no new ties</span><h4>{scenario.standing}</h4>{scenario.bestBound != null && <p>Record rank bounds · {scenario.bestBound}{scenario.worstBound!==scenario.bestBound && '–'+scenario.worstBound}</p>}</div>
                    {scenario.bestBound != null && <WrWireStudioSources notes={[scenario.explanation,...(scenario.notes?.slice(1)||[])].filter(Boolean)} />}
                </> : <p className="wr-studio-scope">A finish scenario needs a verified remaining schedule and complete records.</p>}
            </section>}
        </> : <p className="wr-studio-notice">{race.reason || 'Complete regular-season results are needed before showing the playoff race.'}</p>}
        <WrWireStudioSources notes={context} />
    </div>;
}

window.WrWireStudio = WrWireStudio;
