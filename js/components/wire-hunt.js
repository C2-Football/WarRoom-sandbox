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
        : games.find(r => r.games.some(g => !g.winnerId)) || games.at(-1);
    const champ = bracket?.paths?.find(p => p.champion)?.team;
    const query = search.trim().toLowerCase();
    const matches = teams => (!selected || teams.some(t => t.id === selected.id)) &&
        (!query || [leagueLabel, ...teams.flatMap(t => [t.name, t.ownerName])].some(n => n?.toLowerCase().includes(query)));
    const roundGames = round?.games.filter(g => matches(g.teams)) || [];
    const roundByes = round?.byes.filter(t => matches([t])) || [];
    const upcomingPair = roundGames.find(g => !g.winnerId && g.teams.every(t => t.id))?.teams;
    const risk = ranks.filter(t => t.status === 'In the race' && projections.get(t.id)?.weeklyExitPct > 0)
        .sort((a,b) => projections.get(b.id).weeklyExitPct - projections.get(a.id).weeklyExitPct)[0];
    const headline = postseason ? champ ? league.season + ' champion · ' + champ.name : round ? round.label : 'Championship bracket'
        : seedReport ? ((!showRuleStory || fieldDesk) && tiedForSeventh
            ? 'Three teams tied at ' + tiedForSeventh.record + ' for seventh' + (oneBack.length===1 ? ', '+oneBack[0].name+' one win back' : '') : seedReport.text)
        : selected ? selected.name + ' · ' + selected.record : recordStory.text;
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
    const recentExits = !bracket?.provisional && (bracket?.paths || []).flatMap(path => {
        const loss = path.rounds.find(r => r.outcome === 'eliminated');
        if (!loss || selected && selected.id !== path.team.id) return [];
        return [{team:path.team, loss}];
    });
    const showGame = (a,b,winner) => {
        const edge = Number(league.settings?.playoff_round_type ?? -1) === 0 ? api.advantage(scores.get(a.id), scores.get(b.id)) : null;
        const [first,second] = winner === b.id ? [b,a] : [a,b];
        const result = winner ? 'Winner · ' + first.name + ([first.points,second.points].every(Number.isFinite) ? ' · '+first.points.toFixed(2)+'–'+second.points.toFixed(2) : '') : null;
        if (matchupWeek) {
            const detail = result || api.matchupHistory(a, b, scores);
            return <li key={a.id + '-' + b.id}><strong>{first.name} vs. {second.name}</strong>{detail && <span>{window.WrWireReading?.prose?.(detail) || detail}</span>}</li>;
        }
        const history = edge == null ? 'Score comparison unavailable' : 'Past score comparisons · ' + (edge===50 ? 'Even' : (edge>50?a:b).name+' '+Math.max(edge,100-edge)+'%');
        return <li key={a.id + '-' + b.id}><strong>{first.name} vs. {second.name}</strong><span>{result ? window.WrWireReading?.prose?.(result) || result : history}</span></li>;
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
    const roundList = round && (roundGames.length || roundByes.length ? <ul className="wr-hunt-games">
        {roundGames.map(g => g.teams.every(t => t.id) ? showGame(...g.teams,g.winnerId) : <li key={g.id}>{g.teams.map(t => t.name).join(' vs. ')}</li>)}
        {roundByes.map(t => <li key={t.id}>{t.name} · first-round bye</li>)}
    </ul> : <p>{query ? 'No matching games' : 'No game or bye in this round.'}</p>);
    if (postseason && matchupWeek) return <section className="wr-hunt" aria-label={leagueLabel || 'Championship bracket'}>
        <header>{leagueLabel && <small>{leagueLabel}</small>}
            <h3>{round ? round.label + ' · ' : ''}Week {matchupWeek}</h3>
        </header>
        {roundList || <p role="status">{bracket?.message || (bracket ? 'No championship games this week.' : 'Checking the championship bracket…')}</p>}
        <button type="button" onClick={openStudio}>Full bracket &amp; team paths →</button>
    </section>;
    return <section className="wr-hunt" aria-label={phase}>
        {fieldDesk && <window.WrWireFieldDesk key={[window.App.AccountStorage?.owner?.(),league.league_id || league.id,league.season,through].join('|')} league={league} race={race} weeks={weeks} ledger={data} schedule={schedule} teamFilter={teamFilter} priorSeasons={seasons} />}
        {postseason ? <header><h3>{headline}</h3>{!round && !champ && <p>{bracket?.message || 'Checking the championship bracket…'}</p>}</header> : <>
        {!fieldDesk && <header><h3>{race.forecastHold ? 'Standings through Week '+through : headline}</h3></header>}
        {!race.forecastHold && <>
        <details className="wr-hunt-method"><summary>{seedReport ? 'Seeding scenarios' : 'Race breakdown'}</summary>
        {fieldDesk && <strong>{headline}</strong>}
        <p>{seedReport ? seedSummary : selected ? selected.needed : recordStory.body}</p>

        {!postseason && !seedReport && !selected && recordStory.steps && <>
            <ul className="wr-hunt-scenario">{recordStory.steps.map(step => <li key={step}>{step}</li>)}</ul>
            <p>{recordStory.result}</p>
        </>}</details></>}</>}

        {!postseason && openForecast && window.WrWireFieldDesk && <button type="button" onClick={openForecast}>{race.forecastHold ? 'Playoff picture →' : 'Explore playoff odds & matchups →'}</button>}
        {postseason && roundList}
        {postseason && upcomingPair && historyMethod}
        {postseason && data && window.WrWireMatchupCompare && <window.WrWireMatchupCompare league={league} key={upcomingPair?.map(t => t.id).join('|') || scheduleKey} rows={ranks} ledger={data} defaultId={upcomingPair?.[0].id || selected?.id || ranks[0].id} opponentId={upcomingPair?.[1].id} />}
        {!postseason && !openForecast && (opponent && leverage(swing) >= 5 || risk && (!selected || selected.id === risk.id) || exit) && <details className="wr-hunt-method"><summary>Weekly stakes</summary>
        {!postseason && opponent && leverage(swing) >= 5 && <div className="wr-hunt-fixture"><small>Week {through+1} · {swing.name} vs. {opponent.name}</small><h4>Playoff odds for {swing.name}</h4><p>With a win <b>{format(conditional.ifWin)}</b> · With a loss <b>{format(conditional.ifLoss)}</b></p></div>}
        {!postseason && risk && (!selected || selected.id === risk.id) && <p className="wr-hunt-stakes"><b>{risk.name}{rival ? ' vs. ' + rival.name : ''}</b> · {format(projections.get(risk.id).weeklyExitPct)} elimination risk in Week {through+1}</p>}
        {!postseason && exit && <p className="wr-hunt-stakes"><b>{exit.name} · Eliminated at {exit.record}</b> {historyLine(exit)}</p>}
        </details>}
        {postseason && recentExits.length > 0 && <details><summary>Elimination notebook</summary>{recentExits.map(({team,loss}) => <p key={team.id}><b>{team.name}</b> went out in the {loss.label.toLowerCase()}{loss.opponent ? ' against '+loss.opponent.name : ''}. {loss.points.every(Number.isFinite) ? loss.points.map(x => x.toFixed(2)).join('–')+'. ' : ''}{historyLine(team)}</p>)}</details>}
        {postseason && window.WrWireAccuracy && <window.WrWireAccuracy league={league}/>}

        {!postseason && !(openForecast && window.WrWireFieldDesk) && <>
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
        {model?.bracket?.byes!=null && pairs.length >= 2 && <details className="wr-hunt-draw"><summary>Dynasty HQ · First round through Week {through}</summary><ul className="wr-hunt-games">{field.slice(0,byes).map(t => <li key={t.id}>{t.name} · projected bye</li>)}{pairs.slice(0,pairs.length/2).map((a,i) => showGame(a,pairs[pairs.length-1-i],null))}</ul>{historyMethod}</details>}</>}
        {(postseason || fieldDesk) && <button type="button" onClick={openStudio}>{postseason ? 'Full bracket & team paths →' : 'Open playoff studio →'}</button>}
        {forecast && <details className="wr-hunt-method"><summary>How the odds work</summary><p>{forecast.simCount.toLocaleString()} simulated finishes · Scores through Week {through}</p></details>}
    </section>;
};
