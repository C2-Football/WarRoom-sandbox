function wrPlayoffResult(game) {
    const [a,b] = game.teams;
    const paired = a.id && b.id && a.id !== b.id;
    const winner = paired && game.teams.find(t => t.id === game.winnerId);
    const scored = winner && game.status === 'final' && game.teams.every(t => Number.isFinite(t.points));
    const pending = game.status === 'pending' || !paired;
    const status = scored ? 'Final' : winner ? 'Result confirmed' : !paired ? 'Matchup pending' : pending ? 'Under review' : 'Scheduled';
    return {paired, winner, scored, pending, status};
}

// Work back from the final. A winner reference, or a named entrant with a
// confirmed bye, determines both the position and the line to the next game.
function wrPlayoffColumns(rounds) {
    if (![2,3].includes(rounds.length) || rounds.at(-1).games.length !== 1) return null;
    const columns = [[{game:rounds.at(-1).games[0]}]];
    for (let i=rounds.length-2; i>=0; i--) {
        const remaining = [...rounds[i].games.map(game => ({game})), ...rounds[i].byes.map(bye => ({bye}))];
        const slots = Array(columns[0].length*2).fill(null);
        if (remaining.length > slots.length) return null;
        columns[0].forEach((parent,index) => {
            parent?.game?.teams.forEach((team,side) => {
                const ref = parent.game.fromGames?.find(source => source.side === side);
                const match = remaining.findIndex(node => ref ? node.game?.id === ref.id : team.id && node.bye?.id === team.id);
                if (match < 0) return;
                const [source] = remaining.splice(match,1);
                slots[index*2+side] = {...source, destination:parent.game.id};
            });
        });
        // A reseeded round may not yet have assignments. Show its games
        // without drawing any speculative lines to those open places.
        columns.unshift(slots.map(node => node || remaining.shift()));
    }
    return columns;
}

function wrPlayoffTree({columns, rounds, weekLabel, badge, openRound}) {
    const waiting = columns.slice(0,-1).some(col => col.some(node => node && !node.destination));
    return <>
        <div className="wr-play-tree" data-rounds={rounds.length} role="group" aria-label="Championship bracket">
            {columns.map((column,i) => {
                const round = rounds[i], final = column.length === 1;
                const span = columns[0].length / column.length;
                return <React.Fragment key={i}>
                    <h4 className="wr-tree-heading" style={{gridColumn:i*2+1}}>{round.label}<small>{weekLabel(round.weeks)}</small></h4>
                    {column.map((node,j) => {
                        if (!node) return null;
                        const {game,bye,destination} = node;
                        const {winner,scored,status} = game ? wrPlayoffResult(game) : {};
                        const side = j%2 ? 'second' : 'first';
                        const position = {'--col':i*2+1,'--row':2+j*span,'--span':span};
                        return <React.Fragment key={game ? game.id : 'bye'+bye.id}>
                            <button type="button" className={bye ? 'wr-tree-bye' : 'wr-tree-game'} data-slots={column.length}
                                data-place={j} style={position} onClick={event=>openRound(event,i)}>
                                <span className="wr-wire-sr-only">{round.label+' · '+weekLabel(round.weeks)+' · '}</span>
                                <span className="wr-tree-meta">
                                    <span className="wr-tree-stage">
                                        {column.length === 2 && <span className="wr-tree-mobile" aria-hidden="true">Semifinal · </span>}
                                        {bye ? 'First-round bye' : final ? 'Championship' : 'Game '+game.id}
                                    </span>
                                    {!bye && <span data-result={winner ? 'confirmed' : undefined}>{status}</span>}
                                </span>
                                {(bye ? [bye] : game.teams).map((team,sideIndex) => {
                                    const source = game?.fromGames?.find(item => item.side === sideIndex);
                                    const name = !team.id && source ? 'Winner of Game '+source.id : team.name;
                                    return <span className={'wr-tree-team'+(team===winner ? ' is-winner' : '')} key={sideIndex}>
                                        {badge(team)}
                                        <span className="wr-tree-name">{name}
                                            {team===winner && (final ? <b>Champion</b> : <>
                                                <span className="wr-tree-win" aria-hidden="true"> ✓</span>
                                                <span className="wr-wire-sr-only"> · Advanced</span>
                                            </>)}
                                        </span>
                                        {scored && <b className="wr-tree-score">{team.points.toFixed(2)}</b>}
                                    </span>;
                                })}
                                {destination && <span className="wr-wire-sr-only">{(bye ? ' · Advances to Game ' : ' · Winner advances to Game ')+destination}</span>}
                                <span className="wr-wire-sr-only"> · Open round scoreboard</span>
                            </button>
                            {destination && <span className="wr-tree-link" aria-hidden="true" style={position}
                                data-slots={column.length} data-place={j} data-side={side} data-to={destination}>
                                <span/><span/>
                            </span>}
                        </React.Fragment>;
                    })}
                </React.Fragment>;
            })}
        </div>
        {waiting && <p className="wr-play-note">Lines appear as next-round matchups are confirmed.</p>}
    </>;
}

function wrPlayoffScoreboard({league, bracket, rounds, round, selectRound, games, byes, scores, ranks,
    leagueLabel, matchupWeek, openStudio, query, columns, showScores, setShowScores}) {
    const tree = columns && !showScores;
    const titleGame = round?.label === 'Championship';
    const champion = !tree && !matchupWeek && !bracket?.provisional && (!round || titleGame)
        && bracket?.paths?.find(path => path.champion)?.team;
    const weekLabel = weeks => weeks?.length ? (weeks.length === 1 ? 'Week ' : 'Weeks ') + weeks.join('–') : 'Dates pending';
    const label = matchupWeek ? (round ? round.label + ' · ' : '') + 'Week ' + matchupWeek
        : champion ? champion.name : rounds.length === 1 ? round.label : columns && showScores ? 'Playoff scoreboard' : 'Championship bracket';
    const kicker = matchupWeek ? leagueLabel : league.season + (champion ? ' champion' : ' playoffs');
    const priorRound = rounds[rounds.indexOf(round)-1];
    const previousResult = team => {
        if (!priorRound || !team.id || titleGame || matchupWeek) return null;
        const path = bracket.paths?.find(p => p.team.id === team.id);
        const stop = path?.rounds.find(r => r.label === priorRound.label);
        if (stop?.bye) return 'First-round bye';
        return stop?.outcome === 'advanced' && stop.opponent ? 'Beat '+stop.opponent.name : null;
    };
    const badge = team => {
        if (!team.id) return null;
        const words = (team.name || '').match(/[\p{L}\p{N}]+/gu) || [];
        const initials = words.length > 1 ? words.slice(0,2).map(word => [...word][0]) : [...(words[0] || '')].slice(0,2);
        return <span className="wr-play-mark" aria-hidden="true">{initials.join('').toUpperCase()}</span>;
    };
    const gameCard = game => {
        const [a,b] = game.teams;
        const {paired,winner,scored,pending,status} = wrPlayoffResult(game);
        const comparison = paired && !winner && !pending && !matchupWeek && Number(league.settings?.playoff_round_type ?? -1) === 0;
        const edge = comparison ? window.WrWireHunt.advantage(scores.get(a.id), scores.get(b.id)) : null;
        const history = matchupWeek && paired && !winner && !pending && window.WrWireHunt.matchupHistory(a,b,scores);
        const margin = scored && Math.abs(a.points.toFixed(2) - b.points.toFixed(2)).toFixed(2);
        const detail = scored && margin > 0 ? (titleGame ? 'Title decided by ' : 'Winning margin · ') + margin + (margin === '1.00' ? ' point' : ' points') : history;
        const showNote = game.note && game.note !== 'Waiting for the previous round or an official matchup assignment.';
        return <article key={game.id} className={'wr-play-game' + (titleGame ? ' is-title' : '')} aria-label={round.label+' · Game '+game.id}>
            <div className="wr-play-game-meta">
                <span>{scored && round.weeks?.length > 1 ? weekLabel(round.weeks)+' total' : titleGame ? 'Championship' : 'Game '+game.id}</span>
                <span data-result={winner ? 'confirmed' : undefined}>{status}</span>
            </div>
            <div className="wr-play-pair"><span className="wr-play-versus" data-score={scored || undefined} aria-hidden="true">{scored ? '–' : 'VS'}</span>{game.teams.map((team, side) => {
                const source = game.fromGames?.find(item => item.side === side);
                const record = team.id && ranks.find(t => t.id === team.id)?.record;
                const name = !team.id && source ? 'Winner of Game '+source.id : team.name;
                const previous = !winner && previousResult(team);
                return <div key={side} className={'wr-play-team' + (team===winner ? ' is-winner' : '')}>
                    {badge(team)}
                    <div className="wr-play-identity">
                        <strong>{name}</strong>
                        <div>{record && <span><span className="wr-wire-sr-only">Regular season record </span>{record}</span>}
                        {team===winner && <b>{titleGame ? 'Champion' : 'Advanced'}</b>}</div>
                        {previous && <small>{previous}</small>}
                    </div>
                    {scored && <span><span className="wr-wire-sr-only">Playoff points </span><b className="wr-play-total">{team.points.toFixed(2)}</b></span>}
                </div>;
            })}</div>
            {detail && <p className="wr-play-detail">{window.WrWireReading?.prose?.(detail) || detail}</p>}
            {edge != null && <div className="wr-play-comparison">
                <span>{'Past score comparisons · '+(edge===50 ? 'Even' : (edge>50?a:b).name+' '+Math.max(edge,100-edge)+'%')}</span>
                <span aria-hidden="true"><i style={{width:edge+'%'}}/></span>
            </div>}
            {showNote && <p className="wr-play-note">{game.note}</p>}
        </article>;
    };
    // Follow documented wins and byes only, excluding conditional stops.
    const finalists = titleGame && !matchupWeek && games[0]?.teams.every(t => t.id)
        ? games[0].teams.map(team => bracket.paths?.find(p => p.team.id === team.id)) : [];
    const route = path => path?.rounds.filter(r => r.label !== round.label && (r.bye || r.outcome === 'advanced')) || [];
    const openRound = (event,index) => {
        event.currentTarget.closest('.wr-play').querySelector('.wr-play-head button').focus();
        selectRound(index);
        setShowScores(true);
    };
    const studio = <button type="button" onClick={openStudio} aria-label={columns ? undefined : "Full bracket & team paths"}>
        {columns ? 'Bracket details & team paths' : <>Full bracket<span className="wr-play-more"> &amp; team paths</span></>} <span aria-hidden="true">→</span>
    </button>;
    return <>
        <header className="wr-play-head">
            <div>{kicker && <small>{kicker}</small>}
                <h3 aria-label={champion ? kicker+' · '+champion.name : undefined}>{label}</h3>
            </div>
            {columns ? <button type="button" onClick={()=>setShowScores(!showScores)}>
                {tree ? 'Scoreboard' : 'Bracket'}<span aria-hidden="true">{tree ? '→' : '←'}</span>
            </button> : studio}
        </header>
        {tree ? wrPlayoffTree({columns,rounds,weekLabel,badge,openRound}) : <>
        {!matchupWeek && rounds.length > 1 && <nav className="wr-play-rounds" aria-label="Playoff rounds">
            {rounds.map((r,i) => <button type="button" key={r.id || i} aria-pressed={r===round} onClick={()=>selectRound(i)}>
                <span>{r.label==='Championship' ? 'Final' : r.label}</span>
                <small>{weekLabel(r.weeks)}</small>
            </button>)}
        </nav>}
        {!matchupWeek && rounds.length === 1 && <p className="wr-play-detail">{weekLabel(round.weeks)}</p>}
        {!round ? <p className="wr-play-note" role="status">{bracket?.message || (!bracket ? 'Checking the championship bracket…' : matchupWeek ? 'No championship games this week.' : 'No verified playoff games yet.')}</p>
        : !games.length && !byes.length ? <p className="wr-play-note" role="status">{query ? 'No matching games' : 'No game or bye in this round.'}</p> : <>
            <div className="wr-play-games" data-count={games.length}>{games.map(gameCard)}</div>
            {byes.length>0 && <div className="wr-play-byes">
                <b aria-hidden="true">First-round {byes.length===1?'bye':'byes'}</b>
                {byes.map(team=><span key={team.id}>{badge(team)}{team.name}<span className="wr-wire-sr-only"> · first-round bye</span></span>)}
            </div>}
            {finalists.length===2 && finalists.every(path => route(path).length) && <section className="wr-play-road">
                <h4>Road to the final</h4>
                <div>{finalists.map(path=><section key={path.team.id}>
                    <h5>{path.team.name}</h5>
                    <ol>{route(path).map(stop=><li key={stop.label}>
                        <small>{stop.label}</small>
                        <span>{stop.bye ? 'Bye' : stop.opponent ? 'Beat '+stop.opponent.name : 'Advanced'}</span>
                        {!stop.bye && stop.points?.length===2 && stop.points.every(Number.isFinite) && <b>{stop.points.map(n=>n.toFixed(2)).join('–')}</b>}
                    </li>)}</ol>
                </section>)}</div>
            </section>}
        </>}
        </>}
        {tree && bracket.status === 'partial' && bracket.message && <p className="wr-play-note">{bracket.message}</p>}
        {columns && <div className="wr-play-paths">{studio}</div>}
    </>;
}

window.WrWireHuntDesk = function WireHuntDesk({league, weeks, race:edition, seasons, postseason, refresh, openStudio, teamFilter, openForecast, showRuleStory = true, matchupWeek, leagueLabel, search = ''}) {
    const api = window.WrWireHunt, odds = window.App.PlayoffOdds;
    const through = edition.throughWeek, left = edition.remainingWeeks;
    const fieldDesk = window.WrWireFieldDesk && !postseason && !openForecast;
    const Standings = fieldDesk ? 'details' : React.Fragment;
    const scheduleKey = [league.league_id || league.id, league.season, through, left, refresh, edition.ruleRevision,
        edition.forecastHold, window.App.LeagueLiveScores?.scoreScope?.(league)].join('|');
    const [loadedSchedule, setSchedule] = React.useState(null);
    const schedule = loadedSchedule?.key === scheduleKey ? loadedSchedule.pairs : null;
    const race = React.useMemo(() => {
        if (!left || !schedule || window.WrWireFieldSeeding?.balanced?.(edition,schedule) !== false) return edition;
        const note = 'Complete, equal game counts are required for record guarantees.';
        return {...edition, supported:false, reason:note, rows:edition.rows.map(t=>({...t,status:'Record range',needed:note}))};
    }, [edition,schedule,left]);
    const [bracket, setBracket] = React.useState(null);
    const [priorBracket, setPriorBracket] = React.useState(null);
    const [chosenRound, selectRound] = React.useState(null);
    const [showScores, setShowScores] = React.useState(false);
    const priorLeague = seasons.filter(s => Number(s.league.season) < Number(league.season) && s.league.status === 'complete')
        .sort((a,b) => Number(b.league.season) - Number(a.league.season))[0]?.league;
    const needHistory = !postseason && race.rows.some(team => team.status === 'Eliminated');
    React.useEffect(() => {
        if (!needHistory || !priorLeague) return;
        const controller = new AbortController();
        window.WrWirePlayoffs.load({league:priorLeague, signal:controller.signal}).then(result => {
            if (!controller.signal.aborted && !result.provisional) setPriorBracket(result);
        }).catch(() => {});
        return () => controller.abort();
    }, [needHistory, priorLeague?.league_id, priorLeague?.season]);
    const data = React.useMemo(() => api.ledger(league, weeks, through), [league, weeks, through]);
    const archive = React.useMemo(() => api.history(league, through, seasons), [league, through, seasons]);
    React.useEffect(() => {
        let active = true;
        if (odds && left && !postseason) {
            const publish = pairs => { if (active) setSchedule({key:scheduleKey, pairs}); };
            odds.fetchFuturePairs({league, fromWeek:through+1, toWeek:through+(fieldDesk || edition.supported ? left : 1)})
                .then(publish).catch(() => publish({}));
        }
        return () => { active = false; };
    }, [league, scheduleKey, through, left, postseason, fieldDesk, edition.supported, refresh, odds]);
    React.useEffect(() => {
        if (!postseason) return;
        const controller = new AbortController();
        const update = () => window.WrWirePlayoffs.load({league, signal:controller.signal, force:!!refresh})
            .then(result => { if (!controller.signal.aborted) setBracket(result); })
            .catch(() => { if (!controller.signal.aborted) setBracket({message:'The championship bracket could not load.'}); });
        update();
        const timer = setInterval(update, 60000);
        return () => { clearInterval(timer); controller.abort(); };
    }, [league, postseason, refresh]);
    const forecast = React.useMemo(() => data && odds && !window.WrWireFieldDesk && race.supported && left && !postseason && api.fullSchedule(schedule, race)
        ? odds.simulate({league, race, ledger:data, futurePairs:schedule, priorSeasons:seasons}) : null,
        [data, odds, league, race, seasons, left, through, schedule, postseason]);
    const projections = new Map((forecast?.rows || []).map(t => [String(t.rosterId), t]));
    const ranks = race.rows, inside = ranks[race.slots-1], outside = ranks[race.slots];
    const selected = ranks.find(t => t.id === String(teamFilter));
    const scores = new Map(data?.rows.map(t => [t.rosterId, t]) || []);
    const opponents = api.nextOpponents(schedule, race);
    const recordStory = api.recordRace(race, opponents);
    const seedReport = race.seedReport;
    const seedSummary = seedReport && ('winnerId' in seedReport ? seedReport.body : window.WrWireReading?.deck?.(seedReport) || seedReport.body);
    const candidates = new Map((seedReport?.comparison || []).map(t => [t.id, t]));
    const paths = seedReport?.finalWeek && opponents.size && seedReport.rosterIds.every(id => !candidates.has(opponents.get(id)?.id)) ? seedReport.finalWeek : null;
    const tiedForSeventh = seedReport?.finalWeek && candidates.size === 3 && candidates.has(seedReport.winnerId)
        ? ranks.find(t => t.id === seedReport.winnerId) : null;
    const oneBack = tiedForSeventh ? ranks.filter(t => t.wins + 1 === tiedForSeventh.wins && t.ties === tiedForSeventh.ties) : [];
    const watchTeams = selected ? [selected] : candidates.size ? [...ranks.filter(t => candidates.has(t.id)), ...oneBack] : [inside, outside];
    const watched = new Set(), watchGames = [];
    for (const team of watchTeams) {
        const opponent = opponents.get(team.id);
        if (!opponent || watched.has(team.id)) continue;
        watched.add(team.id); watched.add(opponent.id);
        watchGames.push({team, opponent, history:api.matchupHistory(team, opponent, scores)});
    }
    const historyLine = team => {
        const owner = league.rosters.find(r => String(r.roster_id) === team.id)?.owner_id;
        const old = archive.get(owner);
        const path = owner && priorBracket?.season === String(priorLeague?.season) ? priorBracket.paths.find(p => String(p.team.ownerId) === String(owner)) : null;
        const lastLoss = path?.rounds.find(r => r.outcome === 'eliminated');
        const postseasonLine = path?.champion ? ' This owner won the '+priorBracket.season+' championship.' : lastLoss ? ' Their '+priorBracket.season+' playoff run ended in the '+lastLoss.label.toLowerCase()+'.' : '';
        if (!old) return postseasonLine.trim();
        const standing = old.status === 'Clinched' ? ', already safely in' : old.status === 'Eliminated' ? ', already out by record' : '';
        return 'At the same point in ' + old.season + ', this owner was ' + old.record + standing + '.' + postseasonLine;
    };
    const games = bracket?.provisional ? [] : bracket?.rounds || [];
    const round = matchupWeek ? games.find(r => r.weeks?.some(w => Number(w) === Number(matchupWeek)))
        : games[chosenRound] || games.find(r => r.games.some(g => !g.winnerId)) || games.at(-1);
    const query = search.trim().toLowerCase();
    const matches = teams => (!selected || teams.some(t => t.id === selected.id)) &&
        (!query || [leagueLabel, ...teams.flatMap(t => [t.name, t.ownerName])].some(n => n?.toLowerCase().includes(query)));
    const roundGames = round?.games.filter(g => matches(g.teams)) || [];
    const roundByes = round?.byes.filter(t => matches([t])) || [];
    const columns = postseason && !matchupWeek && !selected && !query && wrPlayoffColumns(games);
    const risk = ranks.filter(t => t.status === 'In the race' && projections.get(t.id)?.weeklyExitPct > 0)
        .sort((a,b) => projections.get(b.id).weeklyExitPct - projections.get(a.id).weeklyExitPct)[0];
    const headline = seedReport ? ((!showRuleStory || fieldDesk) && tiedForSeventh
            ? 'Three teams tied at ' + tiedForSeventh.record + ' for seventh' + (oneBack.length===1 ? ', '+oneBack[0].name+' one win back' : '') : seedReport.text)
        : selected ? selected.name + ' · ' + selected.record : recordStory?.text;
    const scoringOrder = ranks.filter(t => Number.isFinite(t.pointsFor)).sort((a,b) => b.pointsFor-a.pointsFor);
    const scoringRank = team => scoringOrder.findIndex(t => t.pointsFor === team.pointsFor) + 1;
    const profile = team => {
        const t = scores.get(team.id);
        if (!t?.weekly.length) return '';
        const recent = t.weekly.slice(-3);
        const recentAvg = recent.reduce((sum,g) => sum + g.pts, 0) / recent.length;
        const draw = projections.get(team.id)?.firstOpponent;
        const opponent = ranks.find(r => r.id === draw?.id);
        const meeting = opponent ? ' Most frequent first-round opponent: '+opponent.name+' ('+format(draw.pct)+' of all simulations).' : '';
        return (scoringRank(team) ? 'No. ' + scoringRank(team) + ' in points. ' : '') + ((team.pointsFor ?? t.pf)/t.weekly.length).toFixed(2) + ' standings points per week. Last ' + recent.length + ' matchups averaged ' + recentAvg.toFixed(2) + '.' + meeting;
    };
    const exit = (selected ? [selected] : [...ranks].reverse()).find(t => t.status === 'Eliminated' && historyLine(t));
    const showGame = (a,b) => {
        const edge = Number(league.settings?.playoff_round_type ?? -1) === 0 ? api.advantage(scores.get(a.id), scores.get(b.id)) : null;
        const history = edge == null ? 'Score comparison unavailable' : 'Past score comparisons · ' + (edge===50 ? 'Even' : (edge>50?a:b).name+' '+Math.max(edge,100-edge)+'%');
        return <li key={a.id + '-' + b.id}><strong>{a.name} vs. {b.name}</strong><span>{history}</span></li>;
    };
    const historyMethod = data && Number(league.settings?.playoff_round_type ?? -1) === 0 &&
        <details className="wr-hunt-method"><summary>Score comparison method</summary><p>Each regular-season score is compared with every score by the opponent. Ties count half for each team.</p></details>;
    const format = odds?.formatPct || (value=>value+'%');
    const model = React.useMemo(()=>data && !postseason && !race.forecastHold && window.App.PlayoffSeeding?.prepare({league,race,ledger:data,schedule,priorSeasons:seasons}),
        [data,postseason,race,league,schedule,seasons]);
    const field = model?.current?.seeds?.map(id=>ranks.find(t=>t.id===id)) || [];
    const byes = model?.bracket?.byes ?? 0;
    const pairs = field.slice(byes);
    const phase = postseason ? 'Postseason edition' : left === 0 ? 'Selection week' : left <= 3 ? 'The playoff push' : 'The playoff hunt';
    const leverage = t => {
        const next = projections.get(t.id)?.nextGame;
        return next ? next.ifWin - next.ifLoss : 0;
    };
    const swing = ranks.filter(t => !selected || selected.id === t.id).slice().sort((a,b) => leverage(b)-leverage(a))[0];
    const swingGame = swing && schedule?.[through+1]?.find(pair => pair.map(String).includes(swing.id));
    const opponent = swingGame && ranks.find(t => swingGame.map(String).includes(t.id) && t.id !== swing.id);
    const conditional = swing && projections.get(swing.id)?.nextGame;
    const nextPair = risk && schedule?.[through+1]?.find(pair => pair.map(String).includes(risk.id));
    const rival = nextPair && ranks.find(t => nextPair.map(String).includes(t.id) && t.id !== risk.id);
    if (postseason) return <section className="wr-hunt wr-play" aria-label={matchupWeek ? leagueLabel || 'Championship bracket' : phase}>
        {wrPlayoffScoreboard({league, bracket, rounds:games, round, selectRound, games:roundGames, byes:roundByes,
            scores, ranks, leagueLabel, matchupWeek, openStudio, query, showScores, setShowScores, columns})}
        {!matchupWeek && (!columns || showScores) && roundGames.some(g => !g.winnerId && g.status !== 'pending' && g.teams.every(t => t.id)) && historyMethod}
    </section>;
    return <section className="wr-hunt" aria-label={phase}>
        {fieldDesk && <window.WrWireFieldDesk key={[window.App.AccountStorage?.owner?.(),league.league_id || league.id,league.season,through].join('|')} league={league} race={race} weeks={weeks} ledger={data} schedule={schedule} teamFilter={teamFilter} priorSeasons={seasons} />}
        {!fieldDesk && <header><h3>{race.forecastHold ? 'Standings through Week '+through : headline}</h3></header>}
        {!race.forecastHold && <>
        <details className="wr-hunt-method"><summary>{seedReport ? 'Seeding scenarios' : 'Race breakdown'}</summary>
        {fieldDesk && <strong>{headline}</strong>}
        <p>{seedReport ? seedSummary : selected ? selected.needed : recordStory.body}</p>

        {!seedReport && !selected && recordStory.steps && <>
            <ul className="wr-hunt-scenario">{recordStory.steps.map(step => <li key={step}>{step}</li>)}</ul>
            <p>{recordStory.result}</p>
        </>}</details></>}

        {openForecast && window.WrWireFieldDesk && <button type="button" onClick={openForecast}>{race.forecastHold ? 'Playoff picture →' : 'Explore playoff odds & matchups →'}</button>}
        {!openForecast && (opponent && leverage(swing) >= 5 || risk && (!selected || selected.id === risk.id) || exit) && <details className="wr-hunt-method"><summary>Weekly stakes</summary>
        {opponent && leverage(swing) >= 5 && <div className="wr-hunt-fixture"><small>Week {through+1} · {swing.name} vs. {opponent.name}</small><h4>Playoff odds for {swing.name}</h4><p>With a win <b>{format(conditional.ifWin)}</b> · With a loss <b>{format(conditional.ifLoss)}</b></p></div>}
        {risk && (!selected || selected.id === risk.id) && <p className="wr-hunt-stakes"><b>{risk.name}{rival ? ' vs. ' + rival.name : ''}</b> · {format(projections.get(risk.id).weeklyExitPct)} elimination risk in Week {through+1}</p>}
        {exit && <p className="wr-hunt-stakes"><b>{exit.name} · Eliminated at {exit.record}</b> {historyLine(exit)}</p>}
        </details>}

        {!(openForecast && window.WrWireFieldDesk) && <>
        {(paths || (watchGames.length > 0 && (!opponent || leverage(swing) < 5))) && <details className="wr-hunt-method"><summary>Games to watch</summary>
        {paths && <section className="wr-hunt-fixtures"><h4>What settles seventh</h4>
            {paths.paths.map(line => <p key={line}>{line}</p>)}
            {paths.twoWinners.length > 0 && <details><summary>If two contenders win and the third loses</summary>
                <ul>{paths.twoWinners.map(pair => <li key={pair.names}><strong>{pair.names}</strong><p>{pair.outcome}</p></li>)}</ul>
            </details>}
        </section>}
        {watchGames.length > 0 && (!opponent || leverage(swing) < 5) && <section className="wr-hunt-fixtures">
            <h4>Week {through+1}</h4>
            <ul>{watchGames.map(({team, opponent:opp, history}) => <li key={team.id}><strong>{team.name} <small>({team.record})</small> vs. {opp.name} <small>({opp.record})</small></strong>{history && <p>{history}</p>}</li>)}</ul>
        </section>}
        </details>}
        <Standings>
        {fieldDesk && <summary>Full standings, points and opponents</summary>}
        <div className="wr-hunt-board"><h4>{selected ? 'Team standing' : 'All ' + ranks.length + ' teams by record'}</h4>
            <small>Through Week {through} · {race.slots} playoff spots · {left ? left + (left === 1 ? ' week left' : ' weeks left') : 'Regular season complete'}</small></div>
        <div className="wr-hunt-table">{(selected ? [selected] : ranks).map(t => {
            const index = ranks.indexOf(t), projection = projections.get(t.id), opp = opponents.get(t.id);
            const sample = scores.get(t.id), last = sample?.weekly.at(-1), previous = last && ranks.find(r => r.id === last.opponentId);
            const result = last && (last.pts === last.opponentPoints ? 'T' : last.pts > last.opponentPoints ? 'W' : 'L');
            const pf = t.pointsFor ?? sample?.pf, candidate = candidates.get(t.id);
            const standing = t.id === seedReport?.winnerId ? 'Currently seventh' : t.status === 'Record range' ? '' : t.status;
            return <details key={t.id} className={race.supported && index === race.slots ? 'wr-hunt-cut' : undefined}>
                <summary className="wr-hunt-standing">
                    <span className="wr-hunt-rank" aria-label={'Position ' + (index+1) + ' by record'}>{index+1}</span>
                    <span className="wr-hunt-team"><strong>{t.name}</strong><small>{t.record}{standing && ' · ' + standing}</small></span>
                    {Number.isFinite(pf) && <span className="wr-hunt-points"><b>{api.formatPoints(pf)}</b><small>Points for</small></span>}
                    {opp ? <span className="wr-hunt-next"><small>Week {through+1}</small> vs. {opp.name} ({opp.record})</span>
                        : previous && <span className="wr-hunt-next"><small>Week {last.week}</small> {result} {api.formatPoints(last.pts)}–{api.formatPoints(last.opponentPoints)} vs. {previous.name}</span>}
                    {projection && <span className="wr-hunt-projection">{format(projection.playoffPct)} to make playoffs{t.status === 'In the race' && Number.isFinite(projection.weeklyExitPct) && ' · ' + format(projection.weeklyExitPct) + ' out by Week ' + (through+1)}</span>}
                </summary>
                {candidate?.efficiency && <p>{candidate.efficiency} lineup efficiency · {candidate.possible} total points possible.</p>}
                {opp && previous && <p>Week {last.week} result · {result} {api.formatPoints(last.pts)}–{api.formatPoints(last.opponentPoints)} against {previous.name}.</p>}
                <p>{profile(t)} {race.supported && t.needed} {historyLine(t)}</p>
            </details>;
        })}</div></Standings>
        {!fieldDesk && left > 0 && !opponents.size && <p className="wr-hunt-schedule-note">{schedule === null ? 'Checking remaining matchups…' : 'Week ' + (through+1) + ' opponents are unavailable.'}</p>}
        {race.seedingRule && <details className="wr-hunt-method"><summary>Playoff rules</summary><p>{race.seedingRule.text}</p></details>}
        {model?.bracket?.byes!=null && pairs.length >= 2 && <details className="wr-hunt-draw"><summary>Dynasty HQ · First round through Week {through}</summary><ul className="wr-hunt-games">{field.slice(0,byes).map(t => <li key={t.id}>{t.name} · projected bye</li>)}{pairs.slice(0,pairs.length/2).map((a,i) => showGame(a,pairs[pairs.length-1-i]))}</ul>{historyMethod}</details>}</>}
        {fieldDesk && <button type="button" onClick={openStudio}>Open playoff studio →</button>}
        {forecast && <details className="wr-hunt-method"><summary>How the odds work</summary><p>{forecast.simCount.toLocaleString()} simulated finishes · Scores through Week {through}</p></details>}
    </section>;
};
