// Results come from games. Matching posted totals can correct the completed
// points baseline, but can never add a game or replace a live score.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const num = v => typeof v === 'number' && Number.isFinite(v) ? v : null;
    const id = v => String(v);
    const points = r => App.LeagueLiveScores?.rosterPoints ? App.LeagueLiveScores.rosterPoints(r) : num(r?.custom_points ?? r?.points);
    const compareRecord = (a,b) => App.LeagueLiveScores?.compareRecord
        ? App.LeagueLiveScores.compareRecord(a,b)
        : (2*b.wins+(b.ties||0))*(a.wins+a.losses+(a.ties||0)||1) - (2*a.wins+(a.ties||0))*(b.wins+b.losses+(b.ties||0)||1);
    function posted(league, throughWeek) {
        const last = league?.settings?.last_scored_leg;
        if (!Number.isInteger(throughWeek) || throughWeek < (Number(league?.settings?.start_week) || 1)
            || throughWeek !== Number(last) || throughWeek >= (Number(league.settings.playoff_week_start) || 19)
            || !league.rosters?.length || league._portfolioStale || App.Chopped?.isChopped?.(league)) return null;
        const decisions = (throughWeek - (Number(league.settings.start_week) || 1) + 1)
            * (Number(league.settings.league_average_match) === 1 ? 2 : 1);
        const rows = [];
        for (const r of league.rosters) {
            const s = r.settings || {};
            const total = key => {
                const decimal = s[key + '_decimal'] ?? 0;
                return Number.isInteger(s[key]) && Number.isInteger(decimal) && decimal >= 0 && decimal < 100
                    ? (s[key] * 100 + decimal) / 100 : null;
            };
            const { wins, losses, ties = 0 } = s;
            if (![wins, losses, ties].every(n => Number.isInteger(n) && n >= 0) || total('fpts') == null) return null;
            if (wins + losses + ties > decisions || (r.league_id != null && String(r.league_id) !== String(league.league_id || league.id))) return null;
            rows.push({rosterId:r.roster_id, wins, losses, ties, pointsFor:total('fpts'), pointsAgainst:total('fpts_against')});
        }
        return rows;
    }
    const result = (a, b) => a > b ? 'W' : a < b ? 'L' : 'T';
    function add(row, outcome) {
        row[outcome === 'W' ? 'wins' : outcome === 'L' ? 'losses' : 'ties']++;
    }
    function rank(rows) {
        // Remove addition noise before PF breaks record ties (e.g. 0.1 + 0.2).
        rows.forEach(r => {
            for (const key of ['pointsFor','pointsAgainst','weeklyPF','weeklyPA']) if (r[key] != null) r[key] = Math.round(r[key] * 1e6) / 1e6;
        });
        const sorted = rows.slice().sort((a,b) => compareRecord(a,b) || b.pointsFor-a.pointsFor || id(a.rosterId).localeCompare(id(b.rosterId)));
        const played = sorted.some(r => r.wins+r.losses+r.ties > 0);
        sorted.forEach((r,i) => {
            const prev = sorted[i-1];
            r.rank = !played ? null : prev && compareRecord(prev,r) === 0 && prev.pointsFor === r.pointsFor ? prev.rank : i+1;
            r.streak = r.form.length ? (() => { const last=r.form[r.form.length-1]; let n=0; for(let j=r.form.length-1;j>=0 && r.form[j]===last;j--) n++; return last+n; })() : null;
        });
        return sorted;
    }
    function compute(options) {
        const {league, standings = [], board, priorWeeks = [], started = false, startedRosterIds, currentWeek} = options || {};
        const week = Number(options?.week ?? board?.week);
        const rosters = league?.rosters || [];
        const source = rosters.length ? rosters : standings.map(r => ({roster_id:r.rosterId}));
        const officialRows = rank(source.map(roster => {
            const meta = standings.find(r => id(r.rosterId) === id(roster.roster_id)) || {};
            const s = roster.settings || {};
            return {...meta, rosterId:roster.roster_id, wins:num(s.wins) ?? num(meta.wins) ?? 0, losses:num(s.losses) ?? num(meta.losses) ?? 0, ties:num(s.ties) ?? num(meta.ties) ?? 0,
                pointsFor:num(s.fpts) !== null ? s.fpts+(num(s.fpts_decimal) ?? 0)/100 : num(meta.pointsFor) ?? 0,
                pointsAgainst:num(s.fpts_against) !== null ? s.fpts_against+(num(s.fpts_against_decimal) ?? 0)/100 : num(meta.pointsAgainst),
                form:[],currentResult:null,currentPoints:null,opponentPoints:null,opponentRosterId:null,medianResult:null,rankChange:null,baselineRank:null};
        }));
        const fallback = message => ({rows:officialRows,officialRows,baselineRows:[],week,status:'official',message,complete:false,median:null});
        const provider = String(league?.platform || league?.provider || '').toLowerCase();
        if (!league || league._mfl || league._mflLeagueId || league._espn || league._yahoo || (provider && provider !== 'sleeper') || App.Chopped?.isChopped?.(league) || options?.isChopped || league?.type === 'chopped' || league?.leagueSkin?.type === 'chopped') return fallback('Live standings are unavailable for this league format.');
        const start = Number(league.settings?.start_week) || 1;
        const playoff = Number(league.settings?.playoff_week_start) || 19;
        if (!Number.isInteger(week) || week < start || week > 18 || week >= playoff) return fallback('Official standings · outside the regular-season schedule.');
        const medianEnabled = Number(league.settings?.league_average_match) === 1;
        const rows = officialRows.map(r => ({...r,wins:0,losses:0,ties:0,pointsFor:0,pointsAgainst:0,weeklyPF:0,weeklyPA:0,pointsSource:'matchups',paSource:'matchups',pointsThroughWeek:start-1,form:[],weekly:[]}));
        const byId = new Map(rows.map(r => [id(r.rosterId),r]));
        if (byId.size !== rows.length || !rows.length) return fallback('The league roster list is unavailable.');
        const history = new Map(Array.isArray(priorWeeks) ? priorWeeks.map(w => [Number(w.week),w.rows]) : Object.entries(priorWeeks).map(([w,v]) => [Number(w),v]));
        function inspect(raw) {
            if (!Array.isArray(raw)) return null;
            const seen = new Set(), groups = new Map();
            for (const r of raw) {
                if (!r || !byId.has(id(r.roster_id)) || seen.has(id(r.roster_id))) return null;
                seen.add(id(r.roster_id));
                const matchup = r.matchup_id;
                if (matchup !== null && !Number.isFinite(matchup) && !(typeof matchup === 'string' && matchup.trim())) return null;
                const key = matchup === null ? 'bye:'+r.roster_id : 'match:'+id(matchup).trim();
                if (!groups.has(key)) groups.set(key,[]);
                groups.get(key).push(r);
            }
            if (seen.size !== rows.length || ![...groups.values()].some(g=>g.length===2)
                || [...groups.values()].some(g => g.length > 2 || (g.length === 1 && g[0].matchup_id != null))) return null;
            return [...groups.values()];
        }
        function apply(groups, historical, gameWeek = week) {
            const startSet = startedRosterIds == null ? null : new Set(Array.from(startedRosterIds,id));
            let applied = false, pending = false;
            const all = groups.flat();
            const active = g => historical || (startSet ? g.some(r => startSet.has(id(r.roster_id))) : started);
            groups.forEach(g => {
                const valid = g.every(r => points(r) !== null), begun = active(g);
                if (!historical) g.forEach(r => {
                    const target=byId.get(id(r.roster_id)), opponent=g.find(x => x!==r);
                    target.currentPoints=points(r); target.opponentPoints=opponent ? points(opponent) : null; target.opponentRosterId=opponent?.roster_id ?? null;
                });
                if (!valid || !begun) { if (begun && !valid) pending=true; return; }
                applied=true;
                g.forEach(r => {
                    const target=byId.get(id(r.roster_id)), opponent=g.find(x => x!==r);
                    target.pointsFor+=points(r);
                    target.weeklyPF+=points(r);
                    if (!historical) {
                        target.pointsSource += '+live';
                        target.paSource += '+live';
                        target.pointsThroughWeek = week;
                    }
                    if (opponent) {
                        const outcome=result(points(r),points(opponent));
                        target.weekly.push({week:gameWeek, pts:points(r), opponentId:id(opponent.roster_id), opponentPoints:points(opponent)});
                        target.weeklyPA+=points(opponent);
                        target.pointsAgainst+=points(opponent); add(target,outcome); target.form.push(outcome);
                        if (!historical) target.currentResult=outcome;
                    }
                });
            });
            let median=null;
            if (medianEnabled) {
                // The league-wide median needs every score, including bye teams.
                if (all.every(r => points(r)!==null) && groups.every(active)) {
                    const scores=all.map(points).sort((a,b)=>a-b), middle=Math.floor(scores.length/2);
                    median=scores.length%2 ? scores[middle] : (scores[middle-1]+scores[middle])/2;
                    all.forEach(r => {const target=byId.get(id(r.roster_id)), outcome=result(points(r),median); add(target,outcome); if(!historical) target.medianResult=outcome;});
                } else if (applied) pending=true;
            }
            return {applied,pending,median};
        }
        // If the selected board is already in the posted record, adding it
        // again would double count. Earlier boards remain historical replays.
        if (posted(league, week)) return fallback('Official through Week '+week);
        const reconciliation = [];
        let postedWeek = null;
        for (let w=start;w<week;w++) {
            const groups=inspect(history.get(w));
            if (!groups || groups.flat().some(r => points(r)===null)) return fallback('Complete scores before Week '+week+' are needed to calculate live standings.');
            apply(groups,true,w);
            const snapshot = posted(league, w);
            if (snapshot) {
                // Keep the original weekly scores for form, opponent and audit
                // views. Only change the cumulative baseline at its own cutoff.
                postedWeek = w;
                for (const official of snapshot) {
                    const row = byId.get(id(official.rosterId)), delta = {};
                    for (const field of ['wins','losses','ties','pointsFor','pointsAgainst']) {
                        if (official[field] == null) continue;
                        const difference = Math.round((official[field] - row[field]) * 1e8) / 1e8;
                        if (difference) delta[field] = difference;
                        row[field] = official[field];
                    }
                    row.pointsSource = 'posted';
                    row.postedThroughWeek = w;
                    if (official.pointsAgainst != null) row.paSource = 'posted';
                    if (Object.keys(delta).length) reconciliation.push({rosterId:row.rosterId, delta});
                }
            }
        }
        function reconcile(through) {
            if (through < start) return;
            rows.forEach(row => {
                const roster = source.find(r => id(r.roster_id) === id(row.rosterId));
                // A subsequent week extends the snapshot. Never apply the
                // correction twice or project it into an earlier baseline.
                const totals = App.LeagueLiveScores?.standingTotals?.(league, row, roster, through);
                row.pointsThroughWeek = through;
                if (totals?.source !== 'posted') return;
                row.pointsFor = totals.pf / 100;
                row.pointsSource = totals.source;
                row.postedThroughWeek = through;
                if (totals.paSource === 'posted') { row.pointsAgainst = totals.pa / 100; row.paSource = totals.paSource; }
            });
        }
        reconcile(week-1);
        const baselineRows=rank(rows.map(r=>({...r,form:r.form.slice(),weekly:r.weekly.slice()})));
        const baselineRanks=new Map(baselineRows.map(r=>[id(r.rosterId),r.rank]));
        rows.forEach(r=>{r.baselineRank=baselineRanks.get(id(r.rosterId));});
        const groups=inspect(board?.rows ?? board?.groups?.flatMap(g=>g.teams));
        let state={applied:false,pending:false,median:null};
        const future=Number.isFinite(Number(currentWeek)) && week>Number(currentWeek);
        if (groups && !future && (board?.week == null || Number(board.week) === week)) state=apply(groups,false);
        else if (!future && (started || startedRosterIds?.length)) state.pending=true;
        if (state.applied && !state.pending && rows.every(r => r.pointsThroughWeek === week)) reconcile(week);
        const sorted=rank(rows);
        sorted.forEach(r=>{r.rankChange=r.rank!==null && r.baselineRank!==null ? r.baselineRank-r.rank : null;});
        const status=state.pending ? 'partial' : state.applied ? 'live' : 'baseline';
        return {rows:sorted,baselineRows,officialRows,week,postedWeek,reconciliation,status,median:state.median,complete:!state.pending,
            message:status==='partial' ? 'Some scores are unavailable or have not started; standings are provisional.' : status==='live' ? 'If the current scores hold · movement since entering Week '+week : 'Standings entering Week '+week};
    }
    // NFL weeks cross calendar weeks. Anchor the automatic phone board to the
    // current schedule's Sunday in football's Eastern time, not the device zone.
    function overviewWindow({ league, nflState = {}, week, currentWeek, games = [], now = Date.now() } = {}) {
        const season = Number(league?.season), liveSeason = Number(nflState.season);
        const phase = String(nflState.season_type || '').toLowerCase();
        const start = Number(league?.settings?.start_week) || 1;
        const playoff = Number(league?.settings?.playoff_week_start) || 19;
        if (!Number.isFinite(now) || !season || season !== liveSeason || ['pre', 'post', 'off'].includes(phase)
            || !Number.isInteger(week) || week !== currentWeek || week < start || week > 18 || week >= playoff) return false;
        const day = value => {
            if (value == null || value === '') return null;
            const date = new Date(value);
            if (!Number.isFinite(date.getTime())) return null;
            const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(date);
            const read = name => Number(parts.find(part => part.type === name)?.value);
            const ordinal = Date.UTC(read('year'), read('month') - 1, read('day'));
            return { ordinal, weekday: new Date(ordinal).getUTCDay() };
        };
        const today = day(now);
        if (!today) return false;
        const scheduled = games.filter(game => !/CANCEL|POSTPONED/i.test(game.statusName || '')).map(game => day(game.kickoff)).filter(Boolean);
        const sundays = scheduled.filter(date => date.weekday === 0).map(date => date.ordinal);
        // A rare Saturday-only slate still opens on the following Sunday.
        const anchors = sundays.length ? sundays : scheduled.map(date => date.ordinal + (date.weekday <= 2 ? -date.weekday : 7 - date.weekday) * 86400000);
        if (anchors.length) {
            const sunday = Math.min(...anchors);
            return today.ordinal >= sunday && today.ordinal < sunday + 7 * 86400000;
        }
        // Schedule unavailable: keep the promised Sunday/Monday entry point,
        // without retaining a stale week indefinitely after the feed rolls over.
        return today.weekday === 0 || today.weekday === 1;
    }
    // Default provider rules: https://support.sleeper.com/en/articles/2203518-how-do-playoff-teams-get-determined
    // Qualification is separate from the live-score ledger. Standard Sleeper
    // seeding uses record percentage, PF, then higher PA; division winners take
    // the first seeds. A stable roster ID orders unresolved ties for display
    // only, and must never decide who is inside the field.
    function playoffPicture({ league, rows = [], baselineRows = [], ledger, forecastHold, seedingRule, seedReport } = {}) {
        const settings = league?.settings || {};
        const rowId = row => row?.rosterId ?? row?.roster_id;
        const numeric = value => Number.isFinite(value) ? Math.round(value * 100) : null;
        const record = row => {
            const values = [row?.wins, row?.losses, row?.ties ?? 0];
            if (!values.every(value => Number.isInteger(value) && value >= 0)) return null;
            const [wins, losses, ties] = values;
            return { credits: 2 * wins + ties, games: wins + losses + ties };
        };
        const stable = (left, right) => String(rowId(left)).localeCompare(String(rowId(right)));
        // Build whole tie groups before PA ordering. If any PA is missing, the
        // whole equal-record/PF group remains unresolved, avoiding a non-
        // transitive comparator that treats A = missing = B but A != B.
        let breakByPA = true;
        const ordered = source => {
            const sorted = source.slice().sort((a, b) => compareRecord(a, b) || stable(a, b));
            const groups = [];
            for (let index = 0; index < sorted.length;) {
                let end = index + 1;
                while (end < sorted.length && compareRecord(sorted[index], sorted[end]) === 0) end++;
                const sameRecord = sorted.slice(index, end);
                if (sameRecord.some(row => numeric(row.pointsFor) === null)) groups.push(sameRecord.sort(stable));
                else {
                    sameRecord.sort((a, b) => numeric(b.pointsFor) - numeric(a.pointsFor) || stable(a, b));
                    for (let cursor = 0; cursor < sameRecord.length;) {
                        let stop = cursor + 1;
                        while (stop < sameRecord.length && numeric(sameRecord[cursor].pointsFor) === numeric(sameRecord[stop].pointsFor)) stop++;
                        const samePoints = sameRecord.slice(cursor, stop);
                        if (!breakByPA || samePoints.some(row => numeric(row.pointsAgainst) === null)) groups.push(samePoints.sort(stable));
                        else {
                            samePoints.sort((a, b) => numeric(b.pointsAgainst) - numeric(a.pointsAgainst) || stable(a, b));
                            for (let pa = 0; pa < samePoints.length;) {
                                let next = pa + 1;
                                while (next < samePoints.length && numeric(samePoints[pa].pointsAgainst) === numeric(samePoints[next].pointsAgainst)) next++;
                                groups.push(samePoints.slice(pa, next));
                                pa = next;
                            }
                        }
                        cursor = stop;
                    }
                }
                index = end;
            }
            return groups;
        };
        const declarations = Number(settings.divisions || 0);
        const leagueRosters = league?.rosters || [];
        const rosterIds = leagueRosters.map(roster => roster?.roster_id);
        const rosterMap = new Map(leagueRosters.map(roster => [String(roster?.roster_id), roster]));
        const coversLeague = !leagueRosters.length || (rosterIds.every(rosterId => rosterId != null)
            && new Set(rosterIds.map(String)).size === rosterIds.length && rows.length === rosterIds.length
            && rows.every(row => rosterMap.has(String(rowId(row)))));
        const divisionOf = row => {
            const roster = rosterMap.get(String(rowId(row))), value = roster?.settings?.division ?? roster?.division;
            if (value == null || (typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
            const key = Number(value);
            return Number.isInteger(key) && key >= 0 ? String(key) : null;
        };
        const divisionKeys = [...new Set(rows.map(divisionOf).filter(key => key !== null))].sort((a, b) => Number(a) - Number(b));
        const hasDivisions = Number.isInteger(declarations) && declarations >= 2 && rows.length > 0
            && rows.every(row => divisionOf(row) !== null) && divisionKeys.length === declarations;
        const nameForDivision = key => league?.metadata?.['division_' + key + '_name'] || league?.metadata?.['division_' + key] || 'Division ' + key;
        const rankGroups = (groups, offset = 0) => {
            let position = offset;
            const played = groups.flat().some(row => record(row)?.games > 0);
            return groups.flatMap(group => {
                const displayRank = played ? position + 1 : null;
                position += group.length;
                return group.map(row => ({ ...row, displayRank }));
            });
        };
        const clone = row => ({ ...row, displayRank: null, displayBaselineRank: null, playoffState: null });
        const completeRecords = source => source.every(row => rowId(row) != null && record(row))
            && new Set(source.map(row => String(rowId(row)))).size === source.length;
        const baselineValid = baselineRows.length === rows.length && completeRecords(rows) && completeRecords(baselineRows)
            && rows.every(row => baselineRows.some(before => String(rowId(before)) === String(rowId(row))));
        const validRank = value => Number.isInteger(value) && value > 0 ? value : null;
        const no = note => {
            const current = completeRecords(rows) ? rankGroups(ordered(rows)) : [];
            const ranks = new Map(current.map(row => [String(rowId(row)), row.displayRank]));
            const before = baselineValid ? rankGroups(ordered(baselineRows)) : [];
            const beforeRanks = new Map(before.map(row => [String(rowId(row)), row.displayRank]));
            return { mode: 'none', slots: null, hasDivisions, note, leagueRows: rows.map(row => ({ ...clone(row),
                displayRank: validRank(row.rank) ?? ranks.get(String(rowId(row))) ?? null,
                displayBaselineRank: validRank(row.baselineRank) ?? beforeRanks.get(String(rowId(row))) ?? null })),
            divisions: hasDivisions ? divisionKeys.map(key => {
                const local = rows.filter(row => divisionOf(row) === key);
                const prior = baselineValid ? rankGroups(ordered(baselineRows.filter(row => divisionOf(row) === key))) : [];
                const previous = new Map(prior.map(row => [String(rowId(row)), row.displayRank]));
                return { key, name: nameForDivision(key), rows: (completeRecords(local) ? rankGroups(ordered(local)) : local.map(clone))
                    .map(row => ({ ...row, displayBaselineRank: previous.get(String(rowId(row))) ?? null, playoffState: null })) };
            }) : [], cutlineLabel: '' };
        };
        const provider = String(league?.platform || league?.provider || '').toLowerCase();
        if (!league || league._mfl || league._mflLeagueId || league._espn || league._yahoo || (provider && provider !== 'sleeper')
            || /^(mfl|espn|yahoo|manual|demo)_/.test(String(league?.league_id || league?.id || ''))
            || App.Chopped?.isChopped?.(league) || league.type === 'chopped' || league.leagueSkin?.type === 'chopped') return no('A standard playoff cutline is unavailable for this league format.');
        const slots = Number(settings.playoff_teams);
        // Explicitly disabled playoffs can leave an old field size behind.
        // A known noncompetitive field needs no verification warning.
        if (settings.playoff_week_start === 0 || (settings.playoff_teams != null && slots === 0)) return no('');
        if (!coversLeague) return no('Every league team needs a complete record before showing the playoff cutline.');
        if (rows.length > 0 && slots === rows.length) return no('All teams qualify.');
        if (settings.playoff_teams == null || !Number.isInteger(slots) || slots < 1 || slots >= rows.length) return no('A competitive playoff field has not been verified.');
        if (!completeRecords(rows)) return no('Complete team records are needed to show the playoff cutline.');
        if (forecastHold) return no(forecastHold);
        // A provisional table can still display records with incomplete
        // games. Only pass a common, fully paired cutoff to the HQ resolver.
        const resolver = App.PlayoffSeeding;
        if (!resolver && (seedingRule || seedReport || App.PsychoSeeding?.applies?.(league))) return no('League qualification rules are unavailable.');
        if (resolver && !leagueRosters.length) return no('A complete roster list is required to verify the playoff field.');
        const resolve = source => {
            if (!resolver) return null;
            const start = Number(settings.start_week) || 1;
            const decisions = Number(settings.league_average_match) === 1 ? 2 : 1;
            const games = record(source[0]).games;
            if (!games || games % decisions || source.some(t => record(t).games !== games)) return {available:false, note:'Playoff places require the same completed schedule for every team.'};
            const throughWeek = start - 1 + games / decisions;
            if (source.some(t => t.pointsThroughWeek != null && t.pointsThroughWeek !== throughWeek)) return {available:false, note:'The scoring weeks do not match the standings.'};
            const raceRows = source.map(t => ({...t, id:String(rowId(t)), ties:t.ties ?? 0}));
            const history = raceRows.map(t => {
                const weekly = t.weekly || ledger?.rows?.find(r=>String(r.rosterId) === t.id)?.weekly || [];
                const games = Array.isArray(weekly) ? weekly.filter(g => g?.week <= throughWeek) : [];
                const wins = games.filter(g => g.pts > g.opponentPoints).length;
                const ties = games.filter(g => g.pts === g.opponentPoints).length;
                return {rosterId:t.id, weekly:wins === t.wins && ties === t.ties ? games : []};
            });
            return resolver.prepare({league, race:{rows:raceRows, throughWeek, slots, seedingRule, seedReport}, ledger:{rows:history}});
        };
        const model = resolve(rows);
        if (model && !model.available) return no(model.note);
        if (model && model.mode !== 'standard' && model.current?.unresolved) return no('The available tiebreakers do not establish the playoff field.');
        breakByPA = !model || model.mode === 'standard';
        const divisionBerths = model ? model.automaticBerths > 0 : hasDivisions;
        const override = league.bracket_overrides_id;
        let mode = model?.available || [0,1].includes(settings.playoff_seed_type) && (override == null || String(override) === '0') ? 'standard' : 'record';
        const notes = [];
        if (model && model.mode !== 'standard') notes.push(model.note);
        if (mode === 'record') notes.push(hasDivisions ? 'Custom or unverified division and seeding rules may change the playoff field.' : 'Custom or unverified seeding rules may change the playoff field.');
        if (model?.mode !== 'ctb' && declarations > 0 && !hasDivisions) {
            mode = 'record';
            notes.push('Division data is incomplete; division rules may change the playoff field.');
        }
        if (divisionBerths && slots < divisionKeys.length) {
            mode = 'record';
            notes.push('There are fewer playoff places than divisions; division qualification rules need verification.');
        }
        const seedGroups = (source, resolved) => {
            if (resolved?.available === false) return null;
            if (resolved?.current && !resolved.current.unresolved) {
                const seeds = resolved.current.seeds;
                const selected = seeds.map(id => [source.find(row => String(rowId(row)) === id)]);
                return {groups:selected.concat(ordered(source.filter(row => !seeds.includes(String(rowId(row)))))),
                    winners:new Set(resolved.current.divisionWinners)};
            }
            if (resolved && resolved.mode !== 'standard') return null;
            const groups = ordered(source);
            if (!divisionBerths) return { groups, winners: new Set() };
            const winners = [];
            for (const key of divisionKeys) {
                const first = ordered(source.filter(row => divisionOf(row) === key))[0];
                if (!first || first.length !== 1) return null;
                winners.push(first[0]);
            }
            const winnerIds = new Set(winners.map(row => String(rowId(row))));
            return { groups: ordered(winners).concat(ordered(source.filter(row => !winnerIds.has(String(rowId(row)))))), winners: winnerIds };
        };
        const seeding = mode === 'standard' ? seedGroups(rows, model) : null;
        if (mode === 'standard' && !seeding) {
            mode = 'record';
            notes.push('A division lead is tied on the available tiebreaks; division rules may change the playoff field.');
        }
        if (mode === 'record' && hasDivisions && !notes.some(note => /[Dd]ivision/.test(note))) notes.push('Division rules may change the playoff field.');
        const groups = mode === 'standard' ? seeding.groups : ordered(rows);
        const ranked = rankGroups(groups);
        const states = new Map();
        let position = 0;
        groups.forEach(group => {
            const tied = position < slots && position + group.length > slots;
            group.forEach(row => states.set(String(rowId(row)), tied ? 'tied' : position < slots
                ? mode === 'standard' && divisionBerths ? seeding.winners.has(String(rowId(row))) ? 'division' : 'wildcard' : 'field'
                : 'outside'));
            position += group.length;
        });
        let baselineRanked = [];
        const baselineModel = baselineValid && mode === 'standard' ? resolve(baselineRows) : null;
        if (baselineValid) {
            const before = mode === 'standard' ? seedGroups(baselineRows, baselineModel) : { groups: ordered(baselineRows) };
            if (before) baselineRanked = rankGroups(before.groups);
        }
        const baselineRanks = new Map(baselineRanked.map(row => [String(rowId(row)), row.displayRank]));
        const complete = (row, displayBaselineRank) => ({ ...row, displayBaselineRank: displayBaselineRank ?? null, playoffState: states.get(String(rowId(row))) ?? null });
        const leagueRows = ranked.map(row => complete(row, baselineRanks.get(String(rowId(row)))));
        const localRanks = (source, key, resolved) => {
            const local = source.filter(row=>divisionOf(row) === key);
            const groups = resolved?.divisions?.find(group => group.id === key)?.rankGroups;
            if (groups) {
                const byId = new Map(local.map(t => [String(rowId(t)), t]));
                return rankGroups(groups.map(group => group.map(id => byId.get(id))));
            }
            const champion = resolved?.current?.divisionWinners.find(id=>local.some(t=>String(rowId(t)) === id));
            if (!champion) return rankGroups(ordered(local));
            // A verified head-to-head tiebreak can put a lower-scoring
            // division winner ahead of its rival in this local table.
            const first = local.find(t=>String(rowId(t)) === champion);
            return rankGroups([[first], ...ordered(local.filter(t=>t!==first))]);
        };
        const divisions = hasDivisions ? divisionKeys.map(key => {
            const before = baselineValid ? localRanks(baselineRows, key, baselineModel) : [];
            const beforeRanks = new Map(before.map(row => [String(rowId(row)), row.displayRank]));
            return { key, name: nameForDivision(key), rows: localRanks(rows, key, model)
                .map(row => complete(row, beforeRanks.get(String(rowId(row))))) };
        }) : [];
        return { mode, slots, hasDivisions, note: notes.join(' '), leagueRows, divisions,
            cutlineLabel: mode === 'standard' ? 'Playoff cutline' : 'Top ' + slots + ' by record' };
    }
    App.LeagueLiveStandings={posted,compute,overviewWindow,playoffPicture};
})(typeof window !== 'undefined' ? window : globalThis);
