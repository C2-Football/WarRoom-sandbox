/* The scored fixtures belong to the Cup engine. The empty slots describe where
   each winner (or lower-bracket entrant) will go before that fixture exists. */
(function () {
    const series = (count, make) => Array.from({ length: count }, (_, index) => make(index));
    const winner = from => ({ from });
    const loser = from => ({ from, loss: true, showFeed: true });

    function entrantId(slot) {
        const match = slot.from?.match;
        if (!match?.winner) return null;
        return slot.loss ? (match.winner === match.a ? match.b : match.a) : match.winner;
    }

    function roundName(count) {
        return ({ 1: 'Final', 2: 'Semifinals', 4: 'Quarterfinals' })[count] || 'Round of ' + count * 2;
    }

    function openingSlots(state, field, legacy) {
        if (legacy || state.format === 'groups') {
            // The actual draw avoids group rematches, so the runner-up's
            // opponent is unknown until every qualifying place is decided.
            return series(field, () => ({ label: 'Group qualifier' }));
        }
        // Reuse the engine's seeded draw on numbered places. No qualifier is
        // treated as a known team before the standings or ruling settles it.
        const teams = series(field, index => String(index + 1));
        const draw = window.WoeppelCup.tournament.bracket({
            version: 2, name: 'Seeded draw', enabled: false, locked: false, teams,
            format: 'knockout', qualifierCount: field, groupWeeks: 0, startWeek: 1,
            knockoutStart: 1, drawMargin: 0, weeks: {}
        });
        return draw.flat().map(seed => seed ? { label: 'Seed ' + seed } : { label: 'Bye' });
    }

    function bracketLanes(state, rounds, legacy) {
        const engine = window.WoeppelCup;
        const field = legacy ? 8 : state.format === 'knockout' ? state.teams.length : state.qualifierCount;
        const size = 2 ** Math.ceil(Math.log2(field));
        if (!Number.isInteger(field) || field < 2 || size > 64 || (state.format !== 'knockout' && size !== field)) return [];
        const double = !legacy && engine.isDoubleElimination(state);
        const start = legacy ? 15 : state.knockoutStart;
        const seeds = openingSlots(state, field, legacy);
        const upper = [], lower = [];
        let upperGame = 0, lowerGame = 0;
        for (let count = size / 2; count >= 1; count /= 2) {
            const index = upper.length, week = start + index;
            const previous = upper[index - 1];
            const fixtures = double ? (rounds[index] || []).filter(match => match.bracket === 'upper') : rounds[index] || [];
            const prefix = ({ 1: 'Final', 2: 'SF', 4: 'QF' })[count] || 'R' + count * 2;
            const games = series(count, i => ({
                code: double ? 'U' + ++upperGame : count === 1 ? 'Final' : prefix + ' ' + (i + 1),
                week, match: fixtures[i], titleMatch: !double && count === 1,
                slots: previous ? [winner(previous.games[i * 2]), winner(previous.games[i * 2 + 1])] : seeds.slice(i * 2, i * 2 + 2)
            }));
            upper.push({ title: roundName(count), week, games });
        }
        if (!double) return [{ title: 'Knockout bracket', columns: upper }];

        // The engine crosses adjacent lower winners when upper losers enter.
        // A field of two goes straight from the upper match to the championship.
        const lowerRoundCount = 2 * upper.length - 2;
        for (let round = 1; round <= lowerRoundCount; round++) {
            const count = size / 2 ** (Math.floor((round + 1) / 2) + 1);
            const week = start + round, previous = lower.at(-1);
            const fixtures = (rounds[round] || []).filter(match => match.bracket === 'lower');
            const games = series(count, i => {
                let slots;
                if (round === 1) slots = [loser(upper[0].games[i * 2]), loser(upper[0].games[i * 2 + 1])];
                else if (round % 2) slots = [winner(previous.games[i * 2]), winner(previous.games[i * 2 + 1])];
                else slots = [loser(upper[round / 2].games[i]), winner(previous.games[count > 1 ? i ^ 1 : i])];
                return { code: 'L' + ++lowerGame, week, match: fixtures[i], slots };
            });
            lower.push({ title: round === lowerRoundCount ? 'Lower final' : 'Lower round ' + round, week, games });
        }
        const finalists = [
            { ...winner(upper.at(-1).games[0]), showFeed: true },
            lower.length ? { ...winner(lower.at(-1).games[0]), showFeed: true } : loser(upper[0].games[0])
        ];
        const week = start + upper.length * 2 - 1;
        const final = { code: 'Final', week, titleMatch: true, slots: finalists, match: rounds[week - start]?.find(match => match.bracket === 'final') };
        const resetMatch = rounds[week + 1 - start]?.find(match => match.bracket === 'reset');
        const resetNeeded = final.match?.winner ? final.match.winner === final.match.b : null;
        const reset = {
            code: 'Reset', week: week + 1, titleMatch: resetNeeded === true, match: resetMatch, slots: finalists,
            status: resetNeeded === false ? 'Not needed · champion decided' : resetNeeded ? 'Required' : 'If needed',
            unused: resetNeeded === false, feeds: [final]
        };
        return [
            { title: 'Upper bracket', columns: upper },
            ...(lower.length ? [{ title: 'Lower bracket', columns: lower }] : []),
            { title: 'Championship bracket', columns: [
                { title: 'Championship', week, games: [final] },
                { title: 'Championship reset', week: week + 1, games: [reset] }
            ] }
        ];
    }

    function matchState(game, state) {
        const match = game.match;
        if (match?.bye) return 'Bye';
        if (match?.winner) return 'Final';
        if (match && state.weeks?.[game.week]?.final && Number.isFinite(match.x) && match.x === match.y) return 'Tiebreak pending';
        if (match && (Number.isFinite(match.x) || Number.isFinite(match.y))) return 'Provisional';
        return game.status || '';
    }

    function Match({ game, name, myId, state, seeds }) {
        const match = game.match, status = matchState(game, state);
        return <article className={'cup-tree-match' + (game.unused ? ' is-unused' : '') + (game.titleMatch ? ' is-title-match' : '')} aria-label={game.code + (status ? ' · ' + status : '')}>
            <div className="cup-tree-match-head"><b>{game.code}</b>{status && <span>{status}</span>}</div>
            {!game.unused && game.slots.map((slot, i) => {
                const id = match?.[i ? 'b' : 'a'] ?? entrantId(slot);
                const hasBye = i === 1 && match?.bye;
                const feeder = slot.from ? (slot.loss ? 'Loser of ' : 'Winner of ') + slot.from.code : '';
                const fallback = hasBye ? 'Bye' : slot.label || feeder;
                const label = id != null ? name(id) : fallback;
                const won = id != null && match?.winner === id, mine = id != null && id === myId;
                const score = match && id != null ? state.weeks?.[game.week]?.scores?.[id] ?? (i ? match.y : match.x) : null;
                const seed = seeds.get(id);
                return <div key={i} className={'cup-tree-team' + (id == null ? ' is-pending' : '') + (won ? ' is-winner' : '') + (mine ? ' is-mine' : '')}>
                    {seed != null && <small className="cup-tree-seed" aria-label={'Seed ' + seed}>{seed}</small>}
                    <span className="cup-tree-identity" title={id != null && feeder ? label + ' · ' + feeder : label}>
                        <span className="cup-tree-name">{label}</span>
                        {id != null && feeder && slot.showFeed && <small className="cup-tree-feeder">{feeder}</small>}
                    </span>
                    {mine && <small className="cup-tree-you">You</small>}
                    {Number.isFinite(score) && <b className="cup-tree-score">{score.toFixed(2)}</b>}
                    {won && <span className="cup-tree-won" aria-label="Winner">✓</span>}
                </div>;
            })}
        </article>;
    }

    function Connections({ left, right }) {
        const edges = [];
        right.games.forEach((target, i) => {
            const to = (i + 0.5) * 100 / right.games.length;
            const sources = target.feeds || target.slots.map(slot => slot.from);
            sources.forEach(source => {
                const index = left.games.indexOf(source);
                if (index < 0 || target.unused) return;
                const from = (index + 0.5) * 100 / left.games.length;
                edges.push(<path key={source.code + '-' + target.code} d={'M0 ' + from + ' H50 V' + to + ' H100'} vectorEffect="non-scaling-stroke"/>);
            });
        });
        return <div className="cup-tree-gap" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none">{edges}</svg></div>;
    }

    function Lane({ lane, ...props }) {
        const scroll = React.useRef(null);
        const [overflow, setOverflow] = React.useState(false);
        const [position, setPosition] = React.useState({ start: true, end: false });
        const measure = () => {
            const el = scroll.current;
            if (!el) return;
            setOverflow(el.scrollWidth > el.clientWidth + 2);
            setPosition({ start: el.scrollLeft < 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
        };
        React.useEffect(() => {
            const el = scroll.current;
            measure();
            if (!el || typeof ResizeObserver === 'undefined') return;
            const observer = new ResizeObserver(measure);
            observer.observe(el);
            return () => observer.disconnect();
        }, [lane.columns.length]);
        const move = direction => {
            const el = scroll.current;
            const columns = [...el.querySelectorAll('.cup-tree-column')];
            const lefts = columns.map(column => column.offsetLeft - columns[0].offsetLeft);
            let next = direction > 0 ? lefts.findIndex(x => x > el.scrollLeft + 2) : lefts.findLastIndex(x => x < el.scrollLeft - 2);
            if (next < 0) return;
            // Several rounds can share the last viewport. At the far edge, bring
            // the last match into vertical view even on a deep (32/64-team) draw.
            if (direction > 0 && lefts[next] >= el.scrollWidth - el.clientWidth - 2) next = columns.length - 1;
            const firstMatch = columns[next].querySelector('.cup-tree-cell');
            const top = Math.max(0, firstMatch.offsetTop - firstMatch.offsetHeight / 2 - 12);
            el.scrollTo({ left: lefts[next], top, behavior: 'instant' });
            measure();
        };
        const slots = Math.max(...lane.columns.map(column => column.games.length));
        return <section className="cup-tree-lane" aria-label={lane.title}>
            <div className="cup-tree-lane-head"><h4>{lane.title}</h4>{overflow && <div className="cup-tree-nav">
                <button type="button" aria-label={'Previous round in ' + lane.title} disabled={position.start} onClick={() => move(-1)}>←</button>
                <button type="button" aria-label={'Next round in ' + lane.title} disabled={position.end} onClick={() => move(1)}>→</button>
            </div>}</div>
            <div ref={scroll} className="cup-tree-scroll" tabIndex={0} role="region" aria-label={lane.title + ' rounds'} onScroll={measure}>
                <div className="cup-tree-track" style={{ '--cup-tree-slots': slots, '--cup-tree-cols': lane.columns.length }}>
                    {lane.columns.map((column, index) => <React.Fragment key={column.title}>
                        {index > 0 && <Connections left={lane.columns[index - 1]} right={column}/>}
                        <section className="cup-tree-column" aria-label={column.title + ', Week ' + column.week}>
                            <h5 className="cup-tree-round"><b>{column.title}</b><span>Week {column.week}</span></h5>
                            <div className="cup-tree-slots">
                                {column.games.map((game, i) => <div className="cup-tree-cell" key={game.code} style={{ top: ((i + 0.5) * 100 / column.games.length) + '%' }}>
                                    <Match game={game} {...props}/>
                                </div>)}
                            </div>
                        </section>
                    </React.Fragment>)}
                </div>
            </div>
        </section>;
    }

    window.CupEliminationBracket = function CupEliminationBracket({ state, rounds = [], name, myId, legacy = false }) {
        if (!state || state.format === 'survivor') return null;
        if (state.format === 'knockout' && !rounds.length) {
            try { rounds = window.WoeppelCup.knockout(state); }
            catch (_) { /* A setup edit can temporarily leave its schedule incomplete. */ }
        }
        const lanes = bracketLanes(state, rounds, legacy);
        const seeds = new Map();
        if (rounds[0]?.length) {
            try {
                window.WoeppelCup.qualifiers(state).forEach((row, i) => seeds.set(row.id, i + 1));
            } catch (_) { /* Pending qualification has no official seeds. */ }
        }
        return <div className="cup-tree-board">{lanes.map(lane => <Lane lane={lane} key={lane.title} state={state} seeds={seeds} myId={myId} name={name}/>)}</div>;
    };
})();
