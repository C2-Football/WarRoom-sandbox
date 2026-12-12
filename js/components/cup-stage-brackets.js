// Qualifying formats share a seeded finish. Their opening stages use the actual
// fixture list or scoring field, and Survivor advances a field through each cut.
(function () {
    const stageNames = {
        points: 'Total points', 'all-play': 'All-play', median: 'Beat the median',
        'round-robin': 'Round robin', 'round-robin-double': 'Round robin', groups: 'Group stage'
    };
    const score = value => Number.isFinite(value) ? value.toFixed(2) : '—';
    const weekRange = (start, end) => start === end ? 'Week ' + start : 'Weeks ' + start + '–' + end;
    const teamCount = count => count + (count === 1 ? ' team' : ' teams');
    const isMatchPlay = format => ['groups', 'round-robin', 'round-robin-double'].includes(format);

    function Pool({label, rows, name, myId, qualifiers, places, format}) {
        const grouping = format === 'groups';
        const metric = format === 'points' ? 'fantasy points' : 'Cup points';
        const advanced = rows.filter(row => qualifiers.has(row.id));
        const entrants = advanced.length ? advanced : rows;
        const featured = entrants.find(row => row.id === myId) || entrants[0];
        const others = entrants.filter(row => row !== featured);
        const shown = [featured, others[0]].filter(Boolean).map(row => name(row.id));
        const teams = shown.join(' · ') + (entrants.length > shown.length ? ' · +' + (entrants.length - shown.length) : '');
        return <details className="cup-pool-card">
            <summary><strong>{label}</strong><span>{teamCount(rows.length)}{grouping ? ' · Top ' + places + ' advance' : ''}</span>
                {shown.length > 0 && <span className="cup-stage-preview-line" title={entrants.map(row => name(row.id)).join(' · ')}>{advanced.length ? 'Qualified · ' : ''}{teams}</span>}
            </summary>
            <ul className="cup-stage-list" aria-label={label + ' teams'}>{rows.map(row => <li key={row.id} className={row.id === myId ? 'is-mine' : ''}>
                <span>{name(row.id)}{qualifiers.has(row.id) && <small>Qualified</small>}</span>
                {row.played > 0 && <b aria-label={row.points + ' ' + metric}>{score(row.points)}</b>}
            </li>)}</ul>
        </details>;
    }

    function FixtureScores({fixtures, state, week, name, myId}) {
        const record = state.weeks[week];
        const pools = state.format === 'groups' ? Object.entries(state.groups) : [['', state.teams]];
        return <div className="cup-week-pools">{pools.map(([group, ids]) => {
            const games = fixtures.filter(f => !group || f.group === group);
            const playing = new Set(games.flatMap(f => [f.a, f.b]));
            const resting = ids.filter(id => !playing.has(id));
            return <section key={group} aria-label={group ? 'Group ' + group + ' fixtures' : 'Round-robin fixtures'}>
                {group && <h5>Group {group}</h5>}
                {games.map(({a, b}) => {
                    const x = record?.scores?.[a], y = record?.scores?.[b];
                    const decided = record?.final && Number.isFinite(x) && Number.isFinite(y);
                    const draw = decided && Math.abs(Math.round(x * 100) - Math.round(y * 100)) <= Math.round(state.drawMargin * 100);
                    return <div className="cup-qual-match" key={a + ':' + b}>{[a, b].map((id, side) => {
                        const value = side ? y : x;
                        const won = decided && !draw && value > (side ? x : y);
                        return <div className={id === myId ? 'is-mine' : ''} key={id}>
                            <span>{name(id)}{(won || draw) && <small>{won ? 'Win' : 'Draw'}</small>}</span><b>{score(value)}</b>
                        </div>;
                    })}</div>;
                })}
                {!!resting.length && <p className="cup-field-byes">{games.length ? 'Bye' : 'Idle this week'} · {resting.map(name).join(', ')}</p>}
            </section>;
        })}</div>;
    }

    function FieldScores({state, week, name, myId}) {
        const values = state.weeks[week]?.scores || {};
        const sorted = state.teams.map(id => values[id]).filter(Number.isFinite).sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        const median = sorted.length === state.teams.length ? (sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) : null;
        return <>
            {state.format === 'median' && <div className="cup-week-median"><span>Weekly median</span><b>{median == null ? 'Awaiting scores' : Number(median.toFixed(3)).toString()}</b></div>}
            <ul className="cup-stage-list" aria-label={'Week ' + week + ' fantasy scores'}>{state.teams.map(id => <li key={id} className={id === myId ? 'is-mine' : ''}>
                <span>{name(id)}</span><b>{score(values[id])}</b>
            </li>)}</ul>
        </>;
    }

    function QualifyingSchedule({state, name, myId, fixtures, weeks, selectedWeek}) {
        const [choice, setChoice] = React.useState(null);
        const week = weeks.includes(choice) ? choice : weeks.includes(selectedWeek) ? selectedWeek : weeks.find(w => !state.weeks[w]?.final) || weeks.at(-1);
        const record = state.weeks[week];
        const matches = isMatchPlay(state.format);
        return <details className="cup-week-draw">
            <summary>{matches ? 'Qualifying fixtures' : 'Weekly fantasy scores'}</summary>
            <div className="cup-week-tools"><label>Qualifying week <select aria-label="Qualifying week" value={week} onChange={e => setChoice(Number(e.target.value))}>
                {weeks.map(w => <option value={w} key={w}>Week {w}</option>)}
            </select></label><span>{record?.final ? 'Final' : record ? 'Score preview' : 'Awaiting scores'}</span></div>
            {matches ? <FixtureScores state={state} week={week} fixtures={fixtures.filter(f => f.week === week)} name={name} myId={myId}/>
                : <FieldScores state={state} week={week} name={name} myId={myId}/>}
        </details>;
    }

    function CupQualificationBracket({state, engine, name, myId, selectedWeek}) {
        if (!stageNames[state.format]) return null;
        const grouped = state.format === 'groups';
        const weeks = Array.from({length: state.groupWeeks}, (_, i) => state.startWeek + i);
        const pools = grouped ? state.groups : {'Qualifying field': state.teams};
        let tables, fixtures, qualifiers = [], note = '';
        try {
            fixtures = isMatchPlay(state.format) ? engine.fixtures(state) : [];
            tables = grouped ? engine.groupTables(state) : {'Qualifying field': engine.tables(state)};
            if (weeks.every(w => state.weeks[w]?.final)) qualifiers = engine.qualifiers(state);
        } catch (error) { note = error.message; }
        const qualified = new Set(qualifiers.map(team => team.id));
        const poolNames = Object.entries(pools || {});
        const metric = {points: 'Cumulative fantasy points', 'all-play': 'One Cup point per opponent beaten', median: 'One Cup point above the weekly median'};
        return <section className="cup-stage-path" aria-label={stageNames[state.format] + ' qualifying path'}>
            <div className="cup-path-head"><h4>{stageNames[state.format]}</h4><span>{weekRange(weeks[0], weeks.at(-1))}</span></div>
            <div className="cup-pool-path"><div className="cup-pool-feed"><div className={'cup-pool-grid' + (poolNames.length > 8 ? ' cup-pool-many' : '')}>{poolNames.map(([key, ids]) => <div className="cup-pool-branch" key={key}><Pool label={grouped ? 'Group ' + key : key}
                rows={tables?.[key] || ids.map(id => ({id}))} format={state.format} name={name} myId={myId} qualifiers={qualified} places={state.qualifiersPerGroup}/></div>)}</div></div>
                <div className="cup-path-exit"><span>Knockout field</span><strong>{teamCount(state.qualifierCount)}</strong><span>{grouped ? 'Top ' + state.qualifiersPerGroup + ' per group' : 'Top ' + state.qualifierCount + ' overall'}</span></div>
            </div>
            {metric[state.format] && <p className="cup-stage-metric">{metric[state.format]}</p>}
            {note && <p className="cup-stage-metric" role="status">{note}</p>}
            {fixtures && weeks.length > 0 && <QualifyingSchedule state={state} name={name} myId={myId} fixtures={fixtures} weeks={weeks} selectedWeek={selectedWeek}/>}
        </section>;
    }

    function CutCard({round, state, name, myId}) {
        const {stage, week, entered, through} = round;
        const final = stage?.final;
        const cutoffTie = stage?.pendingTie;
        const own = stage?.ranked.find(row => row.id === myId);
        const status = id => stage.eliminated.includes(id) ? 'Out' : stage.survivors.includes(id) ? 'Through' : cutoffTie?.ids.includes(id) ? 'Tied at cut' : '';
        return <div className={'cup-cut-node' + (final ? ' is-final' : '')}>
            <div className="cup-cut-count"><strong>{entered}</strong><span>enter</span></div>
            <div className="cup-cut-progress"><b>{through} {through === 1 ? 'advances' : 'advance'}</b><span>{entered - through} out</span></div>
            <div className="cup-cut-meter" aria-hidden="true"><i style={{width: (100 * through / entered) + '%'}}/></div>
            {own && <div className="cup-cut-own"><span>{name(own.id)}</span><small>{['Your team', status(own.id), Number.isFinite(own.score) ? score(own.score) + ' pts' : ''].filter(Boolean).join(' · ')}</small></div>}
            {cutoffTie && <p className="cup-cut-status">Tiebreak pending</p>}
            {stage && !stage.final && state.weeks[week]?.final && !cutoffTie && <p className="cup-cut-status">Awaiting missing scores</p>}
            {stage ? <details className="cup-cut-teams"><summary>Teams and scores</summary>
                <ul className="cup-stage-list">{stage.ranked.map(({id, score: value}) => <li key={id} className={id === myId ? 'is-mine' : ''}>
                    <span>{name(id)}{status(id) && <small>{status(id)}</small>}</span><b>{score(value)}</b>
                </li>)}</ul>
            </details> : <p className="cup-cut-status">From cut {round.index}</p>}
        </div>;
    }

    function CupSurvivorBracket({state, engine, name, myId}) {
        const scroll = React.useRef(null);
        const [overflow, setOverflow] = React.useState(false);
        React.useEffect(() => {
            const el = scroll.current;
            if (!el) return;
            const measure = () => setOverflow(el.scrollWidth > el.clientWidth + 2);
            measure();
            if (typeof ResizeObserver === 'undefined') return;
            const observer = new ResizeObserver(measure);
            observer.observe(el);
            return () => observer.disconnect();
        }, [state.groupWeeks, state.teams.length]);
        if (state.format !== 'survivor') return null;
        let stages = [], note = '';
        try { stages = engine.survivor(state); } catch (error) { note = error.message; }
        const rounds = [];
        let entered = state.teams.length;
        // Future cuts have a known size even when the prior field is unresolved.
        for (let i = 0; i < state.groupWeeks && entered > 1; i++) {
            const stage = stages[i];
            const through = stage?.requiredSurvivors ?? entered - Math.ceil((entered - 1) / (state.groupWeeks - i));
            rounds.push({stage, week: state.startWeek + i, entered, through, index: i});
            entered = through;
        }
        const closing = rounds.at(-1);
        if (!closing) return null;
        const champion = closing.stage?.final ? closing.stage.survivors[0] : null;
        return <section className="cup-cut-path" aria-label="Survivor bracket">
            {note && <p role="status" className="cup-cut-status">{note}</p>}
            {overflow && <label className="cup-cut-jump">Jump to round <select aria-label="Jump to survivor round" value="" onChange={event => {
                const column = scroll.current.children[0].children[Number(event.target.value)];
                scroll.current.scrollTo({left: column.offsetLeft - scroll.current.children[0].children[0].offsetLeft});
            }}>
                <option value="" disabled>Select round</option>
                {rounds.map(round => <option key={round.week} value={round.index}>Cut {round.index + 1} · Week {round.week}</option>)}
                <option value={rounds.length}>Champion</option>
            </select></label>}
            <div ref={scroll} className="cup-cut-scroll" role="region" aria-label="Weekly survivor cuts and champion" tabIndex={0}><div className="cup-cut-track">
                {rounds.map(round => <div className="cup-cut-round" key={round.week}>
                    <div className="cup-cut-heading"><h4>Cut {round.index + 1}</h4><span>Week {round.week}</span></div>
                    <CutCard round={round} state={state} name={name} myId={myId}/>
                </div>)}
                <div className="cup-cut-round cup-cut-champion"><div className="cup-cut-heading"><h4>Champion</h4><span>Week {closing.week}</span></div>
                    <div className={'cup-cut-node' + (champion ? ' is-final' : '')}><span className="cup-cut-outcome">{champion ? 'Cup winner' : 'Last team standing'}</span>
                        <strong>{champion ? name(champion) : 'Winner of cut ' + rounds.length}</strong>
                        {champion && <span>{score(state.weeks[closing.week]?.scores?.[champion])} points</span>}
                    </div>
                </div>
            </div></div>
        </section>;
    }

    window.CupQualificationBracket = CupQualificationBracket;
    window.CupSurvivorBracket = CupSurvivorBracket;
})();
