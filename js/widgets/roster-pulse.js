// Roster Pulse shares the dashboard power order, roster quotes and position grades.
// The widget is loaded independently in the dashboard and its layout editor.
(function () {
    'use strict';

    const finite = Number.isFinite;
    const same = (a, b) => a != null && b != null && String(a) === String(b);
    const number = value => finite(value) ? value.toLocaleString() : '—';
    const label = pos => window.App?.posLabel?.(pos) || pos;
    const ratio = (rank, total) => rank > 0 && total > 0 ? '#' + rank + '/' + total : '—';
    const titleCase = value => value ? value[0].toUpperCase() + value.slice(1).toLowerCase() : '';

    // Follow calcPosGrades' single-role assignment, including IDP aliases and
    // multi-position eligibility. A missing quote can never become a free player.
    function readPlayers(league, roster, players, skin, week, protectedIds) {
        const app = window.App, slots = app?.StartSit;
        if (!slots?.slotEligibility) return [];
        const allowed = new Set((league.roster_positions || []).flatMap(pos => slots.slotEligibility(pos) || []));
        const roles = [...new Set([...slots.BASE_POSITIONS, ...allowed])].filter(pos => allowed.has(pos));
        const rows = [];
        for (const pid of new Set(roster.players.map(String))) {
            const p = players?.[pid];
            if (!p?.position) continue;
            const primary = slots.normSlot(p.position);
            const pos = allowed.has(primary) ? primary : roles.find(role => slots.eligiblePlayer(p, [role]));
            if (!pos) continue;
            const price = app.PlayerValue?.quote?.(pid, { league, skin, week })?.value;
            const name = p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || p.name || label(pos);
            rows.push({ pid, name, pos, age: Number(p.age) > 0 ? Number(p.age) : null,
                locked: protectedIds.has(pid), order: roles.indexOf(pos), price: finite(price) && price >= 0 ? price : null });
        }
        return rows;
    }

    const byPrice = (a, b) => (b.price ?? -1) - (a.price ?? -1);

    function HealthChart({ teams, rank, compact = false }) {
        if (!rank || teams.length < 2 || teams.some(t => !finite(t.healthScore))) return null;
        const summary = 'League health scores, ' + teams.map((t, index) => (index + 1 === rank ? 'your roster ' : '') + t.healthScore).join(', ');
        const chart = <span className="hq-pulse-chart" role="img" aria-label={summary}>
            {teams.map((team, i) => <span key={i} className={rank === i + 1 ? 'is-mine' : ''}
                style={{ height: team.healthScore + '%' }} title={(team.teamName || team.name || 'Team ' + (i + 1)) + ' · ' + team.healthScore} />)}
        </span>;
        if (compact) return chart;
        const values = teams.map(team => team.healthScore);
        const percentile = Math.round((1 - (rank - 1) / teams.length) * 100);
        return <div className="hq-pulse-benchmark" title={'Power percentile · ' + percentile}>
            <div className="hq-pulse-section"><span>League health</span><span>{Math.min(...values)}–{Math.max(...values)}</span></div>
            {chart}
        </div>;
    }

    function PositionHealth({ grades, unit, pro }) {
        if (!grades.length) return null;
        const count = grades.length;
        return <div className="hq-pulse-health">
            <div className="hq-pulse-section"><span>Position health</span><span>{unit} rank</span></div>
            <div className="hq-pulse-roles" style={{ '--pulse-roles': count, '--pulse-small': count === 4 || count === 8 ? 4 : Math.min(count, 3),
                '--pulse-mid': count > 6 ? Math.ceil(count / 2) : count }}>
                {grades.map(g => <div key={g.pos} data-pulse-position={g.pos} className="hq-pulse-grade"
                    title={label(g.pos) + ' · ' + number(g.mySum) + ' ' + unit}>
                    <span>{label(g.pos)}</span>
                    {pro && <strong style={{ color: g.col }}>{g.grade}</strong>}
                    <span>{ratio(g.rank, g.totalTeams)}</span>
                    <span className="hq-pulse-bar" aria-hidden="true"><span style={{ width: g.pct + '%', background: pro ? g.col : 'var(--silver)' }} /></span>
                </div>)}
            </div>
        </div>;
    }

    function PlayerCells({ player }) {
        return <>
            <span className="hq-pulse-pos">{label(player.pos)}</span>
            <span className="hq-pulse-name">{player.name}{player.locked && <svg width="13" height="14" viewBox="0 0 16 18" role="img" aria-label="Protected" fill="none" stroke="currentColor" strokeWidth="1.7">
                <rect x="2" y="8" width="12" height="9" rx="2" /><path d="M4 8V5a4 4 0 0 1 8 0v3" />
            </svg>}</span>
            <span>{number(player.age)}</span>
            <strong>{number(player.price)}</strong>
        </>;
    }

    function Players({ rows, unit, mini }) {
        const players = mini ? [...rows].sort((a, b) => a.order - b.order || byPrice(a, b))
            : rows.filter(p => finite(p.price)).sort(byPrice).slice(0, 5);
        if (!players.length) return null;
        const onPlayerClick = (pid) => {
            if (typeof window.openPlayerModal === 'function' && pid) window.openPlayerModal(pid);
        };
        return <div className={'hq-pulse-list' + (mini ? ' is-mini' : '')}>
            {Array.from({ length: mini ? 3 : 1 }, (_, i) => <div key={i} className="hq-pulse-columns" aria-hidden={i ? true : undefined}>
                <span>{i ? null : mini ? 'By position' : 'Top players'}</span><span>Age</span><span>{unit}</span>
            </div>)}
            {mini ? players.map(pl => <div key={pl.pid} data-pulse-player={pl.pid} className="hq-pulse-player"
                role="button" tabIndex={0} title="Open player card" onClick={() => onPlayerClick(pl.pid)}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPlayerClick(pl.pid); } }}>
                <PlayerCells player={pl} />
            </div>) : players.map(p => <div key={p.pid} data-pulse-player={p.pid} className="hq-pulse-player"
                role="button" tabIndex={0} title="Open player card" onClick={() => { if (typeof window.openPlayerModal === 'function' && p.pid) window.openPlayerModal(p.pid); }}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (typeof window.openPlayerModal === 'function' && p.pid) window.openPlayerModal(p.pid); } }}>
                <PlayerCells player={p} />
            </div>)}
        </div>;
    }

    function RosterPulseWidget({ size, primaryMetric, myRoster, rankedTeams, sleeperUserId, currentLeague, playersData,
        computeKpiValue, setActiveTab, navigateWidget }) {
        const app = window.App, league = currentLeague, teams = league?.rosters || [];
        const gm = window.WR.GmMode.useGmEffects(league);
        const pro = typeof window.wrIsPro !== 'function' || window.wrIsPro();
        const rosterState = app?.getRosterDataState?.({ roster: myRoster, currentLeague: league, rosters: teams }) || { isUsable: true };
        const open = event => {
            event?.stopPropagation?.();
            if (navigateWidget) navigateWidget('myteam');
            else setActiveTab?.('myteam');
        };
        if (!rosterState.isUsable) return app?.renderRosterDataBlocker?.(rosterState, {
            title: size === 'sm' ? 'Sync' : 'Roster Pulse paused', compact: size === 'sm' || size === 'md',
            fill: true, actionLabel: size === 'sm' ? null : 'Open Roster', onAction: open,
        });
        if (!league || !Array.isArray(myRoster?.players) || (window.S?.currentLeagueId && !same(window.S.currentLeagueId, league.league_id || league.id))
            || app?.Chopped?.spectator?.(league, myRoster)) return null;

        const skin = app?.LeagueSkin?.build?.({ league, rosters: teams });
        const dynasty = skin?.type === 'dynasty', longTerm = (dynasty || skin?.type === 'keeper') && skin?.features?.showAgeCurve !== false;
        const unit = skin?.vocabulary?.valueShortLabel || (dynasty ? 'DHQ' : skin?.type === 'keeper' ? 'Blend' : 'Season value');
        const week = app?.WeeklyProj?.currentWeek?.();
        const assess = window.assessTeamFromGlobal?.(myRoster.roster_id);
        // The dashboard orders equal health scores by format-specific value.
        // Re-sorting the assessment array here would lose the league tiebreak.
        const order = rankedTeams || [];
        const rank = order.findIndex(t => same(t.userId, myRoster.owner_id ?? sleeperUserId)) + 1;
        const health = finite(assess?.healthScore) ? assess.healthScore : null;
        const tier = pro && health != null && (longTerm || assess.tier !== 'REBUILDING') ? titleCase(assess.tier) : '';
        const kpi = key => {
            try { return computeKpiValue?.(key) || {}; } catch (_) { return {}; }
        };
        const small = size === 'sm' || size === 'md';
        const detailed = size === 'tall' || size === 'xxl';
        const style = window.WrTheme?.cardStyle?.() || {};
        const heading = <span className="hq-pulse-heading">
            <span>Roster pulse <span aria-hidden="true">›</span></span>
            <span>{tier && <b>{tier}</b>}{rank > 0 && <span title="Power rank" data-pulse-rank={rank}>{ratio(rank, order.length)}</span>}</span>
        </span>;
        const healthMetric = { label: 'Health', value: number(health) };
        const metric = m => <span className="hq-pulse-metric" key={m.label} title={m.title}>
            <strong>{m.value ?? '—'}</strong><span>{m.label}</span>
        </span>;

        const readElites = !small || primaryMetric === 'elite-count';
        const protectedIds = new Set([...(gm?.untouchable || []), ...(myRoster.protected_players || []), ...(league.protected_players || []),
            ...(myRoster.locked_players || []), ...(league.locked_players || []), ...myRoster.players.filter(id => window._playerTags?.[id] === 'untouchable')].map(String));
        const rows = readElites ? readPlayers(league, myRoster, playersData, skin, week, protectedIds) : [];
        const priced = rows.length > 0 && rows.every(p => p.price != null);
        // Materialize the same elite rule once per read instead of rebuilding
        // the league price map for each individual player.
        const isElite = priced && app.createElitePlayerSnapshot?.();
        const elites = isElite ? rows.filter(p => isElite(p.pid)).length : priced ? app.countElitePlayers?.(rows.map(p => p.pid)) : null;
        const eliteMetric = { label: 'Elite players', value: number(elites) };
        const contender = !small || primaryMetric === 'contender-rank' ? kpi('contender-rank') : {};
        const lineupMetric = { title: 'Optimal lineup PPG rank', label: / PPG$/.test(contender.sub) ? contender.sub : 'PPG rank', value: contender.value };
        if (small) {
            const primary = primaryMetric === 'elite-count' ? eliteMetric : primaryMetric === 'contender-rank' ? lineupMetric : healthMetric;
            return <button type="button" className="hq-pulse hq-pulse-small" style={style} onClick={open} title="Open My Roster">
                {heading}
                <span className="hq-pulse-hero">
                    {metric(primary)}
                    {size === 'md' && <span className="hq-pulse-league">
                        {primary !== healthMetric && <span>Health {number(health)}</span>}
                        <HealthChart teams={order} rank={rank} compact />
                    </span>}
                </span>
            </button>;
        }

        const grades = app.calcPosGrades?.(myRoster.roster_id, teams, playersData, league) || [];
        const metrics = [healthMetric, eliteMetric, lineupMetric];
        const total = priced && rows.length === myRoster.players.length ? rows.reduce((sum, player) => sum + player.price, 0) : null;
        if (longTerm) {
            const starters = (myRoster.starters || []).filter(pid => pid && String(pid) !== '0');
            const windowKpi = starters.length && starters.every(pid => playersData?.[pid]?.age > 0) ? kpi('window') : {};
            metrics.push({ label: 'Window', value: windowKpi.value?.replace?.(/^(\d+)yr$/, '$1 yr') });
            if (detailed) {
                const past = total > 0 && rows.every(row => row.age != null) ? kpi('aging-cliff').value : null;
                const assets = dynasty && total != null ? kpi('dynasty-rank').value : null;
                metrics.push(assets && assets !== '—' ? { label: 'Assets rank', value: assets } : { label: unit, value: number(total) },
                    { label: 'Past peak', value: past });
            }
        } else metrics.push({ label: unit, value: number(total) });

        const roleSet = new Set(grades.map(g => g.pos));
        const depth = entries => (entries || []).map(item => item?.pos || item).filter(pos => roleSet.has(pos)).map(label).join(' · ');
        const thin = pro && detailed && depth(assess?.needs), strong = pro && detailed && depth(assess?.strengths);
        return <section className={'hq-pulse hq-pulse-' + size} aria-label="Roster pulse" style={style}>
            <button type="button" className="hq-pulse-open" onClick={open} title="Open My Roster">{heading}</button>
            <div className="hq-pulse-metrics" style={{ '--pulse-count': metrics.length }}>{metrics.map(metric)}</div>
            <PositionHealth grades={grades} pro={pro} unit={unit} />
            {size !== 'xxl' && <HealthChart teams={order} rank={rank} />}
            {(thin || strong) && <div className="hq-pulse-depth">
                {thin && <span>Thin <b>{thin}</b></span>}
                {strong && <span>Deep <b>{strong}</b></span>}
            </div>}
            {detailed && <Players rows={rows} unit={unit} mini={size === 'xxl'} />}
        </section>;
    }

    // The same saved widget can appear in a phone, a narrow preview pane or a
    // four-column grid. Size against its actual card, including enlarged text.
    if (typeof document !== 'undefined' && document.head && !document.getElementById('hq-pulse-styles')) {
        const style = document.createElement('style');
        style.id = 'hq-pulse-styles';
        style.textContent = `
        .hq-pulse {
            container: pulse / inline-size;
            box-sizing: border-box;
            width: 100%; min-width: 0;
            display: flex; flex-direction: column;
            padding: 4px 14px 12px;
            color: var(--white); font: 500 14px/1.3 var(--font-body,sans-serif);
            font-variant-numeric: tabular-nums; text-align: left;
            overflow-wrap: anywhere; white-space: normal;
            overflow-y: auto !important;
        }
        .hq-pulse button, button.hq-pulse { cursor: pointer; }
        .hq-pulse-open { display: block; padding: 0; border: 0; background: none; font: inherit; text-align: left; color: inherit; flex-shrink: 0; }
        .hq-pulse-heading, .hq-pulse-section, .hq-pulse-depth {
            display: flex; align-items: center; justify-content: space-between;
            flex-wrap: wrap; gap: 4px 10px;
        }
        .hq-pulse-heading { min-height: 44px; }
        .hq-pulse-heading > span:first-child { font-size: 16px; font-weight: 750; color: var(--white); }
        .hq-pulse-heading [aria-hidden] { color: var(--gold); }
        .hq-pulse-heading > span:last-child { display: flex; align-items: baseline; gap: 8px; font-size: 13px; color: var(--silver); }
        .hq-pulse-heading b { color: var(--gold); font-weight: 650; }
        .hq-pulse-heading [data-pulse-rank] { color: var(--white); font-weight: 700; }
        .hq-pulse-hero { display: flex; align-items: center; flex: 1; gap: 22px; }
        .hq-pulse-hero .hq-pulse-metric { flex-shrink: 0; align-items: flex-start; }
        .hq-pulse-hero .hq-pulse-metric strong { font-size: 32px; }
        .hq-pulse-league { min-width: 0; flex: 1; display: grid; gap: 4px; color: var(--silver); font-size: 13px; }
        .hq-pulse-chart { display: flex; align-items: end; gap: 3px; height: 38px; min-width: 0; }
        .hq-pulse-chart > span { min-width: 1px; flex: 1; border-radius: 3px 3px 0 0; background: var(--ov-6,rgba(175,198,231,.22)); }
        .hq-pulse-chart .is-mine { background: var(--gold); }
        .hq-pulse-metrics {
            display: grid; flex-shrink: 0; gap: 10px 8px;
            grid-template-columns: repeat(2,minmax(0,1fr));
            padding-block: 12px; border-block: 1px solid var(--ov-6,rgba(175,198,231,.18));
        }
        .hq-pulse-metric { display: flex; align-items: center; flex-direction: column; gap: 3px; color: var(--silver); font-size: 13px; }
        .hq-pulse-metric strong { color: var(--white); font-size: 20px; line-height: 1.12; font-weight: 750; }
        .hq-pulse-metric:first-child strong { color: var(--gold); }
        .hq-pulse-health { flex-shrink: 0; padding-block: 11px; }
        .hq-pulse-section, .hq-pulse-columns { color: var(--silver); font-size: 13px; font-weight: 600; }
        .hq-pulse-section > span:first-child, .hq-pulse-columns > span:first-child { color: var(--white); font-size: 14px; font-weight: 700; }
        .hq-pulse-roles { display: grid; grid-template-columns: repeat(var(--pulse-small),minmax(0,1fr)); gap: 10px 12px; margin-top: 8px; }
        .hq-pulse-grade {
            display: flex; align-items: baseline; justify-content: center; gap: 1px 6px;
            flex-wrap: wrap; font-size: 13px; font-weight: 650;
        }
        .hq-pulse-grade strong { font-size: 16px; font-weight: 800; }
        .hq-pulse-grade > span:nth-last-child(2) { flex-basis: 100%; color: var(--silver); font-weight: 500; text-align: center; }
        .hq-pulse-bar { flex-basis: 100%; height: 3px; border-radius: 2px; background: var(--ov-5,rgba(175,198,231,.18)); margin-top: 3px; }
        .hq-pulse-bar > span { display: block; height: 100%; border-radius: inherit; }
        .hq-pulse-benchmark { margin-block: 4px 10px; flex-shrink: 0; }
        .hq-pulse-benchmark .hq-pulse-chart { margin-top: 5px; }
        .hq-pulse-lg > .hq-pulse-benchmark { display: none; }
        .hq-pulse-depth { padding-block: 4px 10px; font-size: 13px; color: var(--silver); flex-shrink: 0; }
        .hq-pulse-depth b { color: var(--white); margin-left: 4px; }
        .hq-pulse-list {
            --pulse-columns: 32px minmax(0,1fr) 28px 60px;
            display: grid; grid-template-columns: minmax(0,1fr); column-gap: 24px; align-content: start;
            flex: 1 0 auto; border-top: 1px solid var(--ov-6,rgba(175,198,231,.18));
        }
        .hq-pulse-columns, .hq-pulse-player { display: grid; grid-template-columns: var(--pulse-columns); align-items: center; column-gap: 6px; text-align: right; }
        .hq-pulse-columns { min-height: 36px; padding-block: 4px; }
        .hq-pulse-columns > span:first-child { grid-column: 1 / 3; text-align: left; }
        .hq-pulse-columns[aria-hidden] { display: none; }
        .hq-pulse-player { cursor: pointer; min-height: 44px; padding-block: 5px; border-top: 1px solid var(--ov-5,rgba(175,198,231,.13)); color: var(--silver); }
        .hq-pulse-player strong { font-size: 15px; color: var(--white); }
        .hq-pulse-pos { text-align: left; font-size: 13px; font-weight: 700; }
        .hq-pulse-name { color: var(--white); font-weight: 600; text-align: left; }
        .hq-pulse-name svg { vertical-align: text-top; margin-left: 4px; color: var(--gold); }
        .hq-pulse-player:hover .hq-pulse-name, .hq-pulse-open:hover .hq-pulse-heading > span:first-child { color: var(--gold); }
        .hq-pulse :focus-visible, .hq-pulse:focus-visible { outline: 2px solid var(--gold); outline-offset: -2px; }
        @container pulse (max-width: 22rem) {
            .hq-pulse-heading > span:first-child { font-size: 15px; }
            .hq-pulse-grade { column-gap: 4px; }
            .hq-pulse-roles { column-gap: 9px; }
        }
        @container pulse (min-width: 25rem) {
            .hq-pulse-metrics { grid-template-columns: repeat(var(--pulse-count),minmax(0,1fr)); }
            .hq-pulse-roles { grid-template-columns: repeat(var(--pulse-mid),minmax(0,1fr)); }
            .hq-pulse-list { --pulse-columns: 38px minmax(0,1fr) 34px 78px; }
        }
        @container pulse (min-width: 25rem) and (max-width: 31rem) {
            .hq-pulse-metrics:has(> :nth-child(6)) { grid-template-columns: repeat(3,minmax(0,1fr)); }
        }
        @container pulse (min-width: 37rem) {
            .hq-pulse-roles { grid-template-columns: repeat(var(--pulse-roles),minmax(0,1fr)); }
            .hq-pulse-lg > .hq-pulse-benchmark { display: block; }
            .hq-pulse-list.is-mini { grid-template-columns: repeat(2,minmax(0,1fr)); }
            .hq-pulse-list.is-mini .hq-pulse-columns:nth-child(2) { display: grid; }
        }
        @container pulse (min-width: 59rem) {
            .hq-pulse-list.is-mini { grid-template-columns: repeat(3,minmax(0,1fr)); }
            .hq-pulse-list.is-mini .hq-pulse-columns:nth-child(3) { display: grid; }
        }`;
        document.head.appendChild(style);
    }

    window.RosterPulseWidget = RosterPulseWidget;
})();
