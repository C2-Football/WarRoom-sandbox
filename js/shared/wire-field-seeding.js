// Dynasty HQ qualification rules. The legacy Wire name points to the same object.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const isCtb = league => String(league?.league_id || league?.id) === '1356311207652360192' && String(league?.season) === '2026';
    const ctbRule = {label:'Commissioner-confirmed CTB playoff format', text:'The top six teams by overall record qualify. Total points scored break record ties. Divisions have no automatic berths.'};
    const credits = t => 2 * t.wins + t.ties;
    const decisions = t => t.wins + t.losses + t.ties;
    const rate = t => credits(t) / (2 * (decisions(t) || 1));
    // Equal win counts prove clinches only when each team plays an
    // equal number of games. A bye also changes the remaining ceiling.
    function balanced(race, schedule) {
        if (new Set(race.rows.map(decisions)).size !== 1) return false;
        if (!race.remainingWeeks) return true;
        if (!App.PlayoffOdds?.fullSchedule?.(schedule, race)) return false;
        for (let week=race.throughWeek+1;week<=race.throughWeek+race.remainingWeeks;week++) {
            if (schedule[week].some(([,b])=>b===null)) return false;
        }
        return true;
    }
    const cents = value => Number.isFinite(value) ? Math.round(100 * value) : null;

    // Sleeper league settings, Playoff Weeks per Round and Playoff Seeding
    // Rules. The latter controls advancement, not custom qualification.
    // https://sleeper.com/blog/how-do-fantasy-playoffs-work/
    function roundWeeks(settings = {}) {
        const {playoff_teams:slots, playoff_week_start:start, playoff_round_type:type} = settings;
        if (![2,4,5,6,7,8].includes(slots) || !Number.isInteger(start) ||
            start<1 || ![0,1,2].includes(type)) return null;
        const count = Math.ceil(Math.log2(slots));
        let week = start;
        const rounds = Array.from({length:count}, (_,i) =>
            type===2 || (type===1 && i===count-1) ? [week++,week++] : [week++]);
        return week<=19 ? rounds : null;
    }

    function bracketFormat(league, mode, slots) {
        const settings=league.settings;
        // Never carry the commissioner's confirmation across a renewal.
        const confirmed=String(league.season)==='2026' && (mode==='ctb' || mode==='psycho');
        const byes=confirmed ? (mode==='ctb' ? 2 : 1) : mode==='standard' && slots<=8 ? 2**Math.ceil(Math.log2(slots))-slots : null;
        const rounds=roundWeeks(settings);
        const reseed=confirmed ? true : [0,1].includes(settings.playoff_seed_type) ? settings.playoff_seed_type===1 : null;
        const titleHold=!rounds ? 'The playoff weeks could not be verified.' :
            byes===null || reseed===null || settings.playoff_teams!==slots ? 'The playoff format could not be verified.' : '';
        const legs=rounds && rounds.every(r=>r.length===rounds[0].length) ? rounds[0].length : null;
        return {byes, legs, roundWeeks:rounds, reseed, titleHold,
            source:confirmed ? '2026 league confirmation · 2026-12-13' : mode==='standard' ? 'Sleeper league settings' : null};
    }

    function groupsBy(teams, value) {
        const groups = new Map();
        for (const team of teams) {
            const score = value(team);
            if (!groups.has(score)) groups.set(score, []);
            groups.get(score).push(team);
        }
        return [...groups.keys()].sort((a, b) => b - a).map(score => groups.get(score));
    }

    function divisionsOf(league, rows) {
        const declared = Number(league.settings?.divisions || 0);
        if (declared < 2) return [];
        const groups = new Map(), rosters = new Map((league.rosters || []).map(r => [String(r.roster_id), r]));
        for (const t of rows) {
            const roster = rosters.get(String(t.id)), raw = roster?.settings?.division ?? roster?.division;
            if (raw == null || !/^\d+$/.test(String(raw))) return [];
            const id = String(Number(raw));
            if (!groups.has(id)) groups.set(id, []);
            groups.get(id).push(String(t.id));
        }
        if (groups.size !== declared) return [];
        return [...groups].sort(([a], [b]) => Number(a) - Number(b)).map(([id, ids]) => ({
            id, name: league.metadata?.['division_' + id + '_name'] || league.metadata?.['division_' + id] || 'Division ' + id, ids,
        }));
    }

    function completedSeries(ledger, ids, start, through, key) {
        if (!ledger?.rows || ledger.rows.length !== ids.size) return null;
        const byId = new Map(ledger.rows.map(t => [String(t.rosterId), t.weekly]));
        if (byId.size !== ids.size || [...ids].some(id => !byId.has(id))) return null;
        const series = new Map();
        for (const [a, games] of byId) {
            if (games?.length !== through - start + 1) return null;
            for (let i = 0; i < games.length; i++) {
                const g = games[i], b = String(g.opponentId), other = byId.get(b)?.[i];
                if (g.week !== start + i || a === b || String(other?.opponentId) !== a ||
                    !Number.isFinite(g.pts) || !Number.isFinite(g.opponentPoints) || other.pts !== g.opponentPoints) return null;
                if (a > b) continue;
                const pair = key(a, b);
                if (!series.has(pair)) series.set(pair, []);
                series.get(pair).push({week:g.week, winner:g.pts === g.opponentPoints ? null : g.pts > g.opponentPoints ? a : b});
            }
        }
        return series;
    }

    function berthStatuses(race, mode, divisions, automaticBerths) {
        if (!automaticBerths) {
            if (!Number.isInteger(race.futureDecisions) || race.futureDecisions < 0) return {};
            const room = 2 * race.futureDecisions, status = {};
            for (const t of race.rows) {
                const rivals = race.rows.filter(r => r.id !== t.id);
                if (rivals.filter(r => credits(r)+room >= credits(t)).length < race.slots) status[t.id]='Clinched';
                else if (rivals.filter(r => credits(r) > credits(t)+room).length >= race.slots) status[t.id]='Eliminated';
            }
            return status;
        }
        if (!Number.isInteger(race.futureDecisions) || race.futureDecisions < 0) return {};
        // One full standings win is two credits. A tied finish must remain
        // reachable regardless of the current PF or head-to-head advantage.
        const room = race.futureDecisions * 2, wildcards = race.slots - automaticBerths;
        const floors = new Map(race.rows.map(t => [String(t.id), credits(t)]));
        const statuses = {};
        for (const [id, floor] of floors) {
            const ceiling = floor + room;
            let divisionSafe = false, divisionGone = false, possibleRivals = 0, certainRivals = 0;
            for (const division of divisions) {
                const others = division.ids.filter(other => other !== id).map(other => floors.get(other));
                const canReach = others.filter(other => other + room >= floor).length;
                const beyond = others.filter(other => other > ceiling).length;
                if (division.ids.includes(id)) {
                    divisionSafe = canReach === 0;
                    divisionGone = beyond > 0;
                }
                // If this team needs a wildcard, one rival from each division
                // advances as its champion and leaves the wildcard pool.
                possibleRivals += Math.max(0, canReach - 1);
                certainRivals += Math.max(0, beyond - 1);
            }
            if (divisionSafe || possibleRivals < wildcards) statuses[id] = 'Clinched';
            else if (divisionGone && certainRivals >= wildcards) statuses[id] = 'Eliminated';
        }
        return statuses;
    }

    function formatHold(league, priorSeasons = []) {
        if (league?._portfolioStale) return 'League refresh failed. Playoff projections are unavailable.';
        const settings = league?.settings || {};
        if (!league || [league.total_rosters, settings.num_teams].some(size =>
            size != null && Number(size) !== league.rosters?.length)) return 'The league roster list is incomplete.';
        const seventh = App.PsychoSeeding || root.WrWireSeventhSeed;
        const psycho = seventh?.applies(league, priorSeasons), ctb = isCtb(league);
        const lid=String(league.league_id || league.id || '');
        // A renamed or missing ID on a known chain cannot silently turn
        // custom berths into standard division qualification.
        const previous=String(league.previous_league_id || '');
        if ((previous==='1180557728257867776' && lid!=='1312100327931019264') ||
            (previous==='1257747955041976320' && lid!=='1356311207652360192') ||
            ['1312100327931019264','1356311207652360192'].includes(previous) ||
            (lid==='1356311207652360192' && !ctb) ||
            (['1180557728257867776','1312100327931019264'].includes(lid) && !psycho) ||
            (psycho && Number(league.season)>2026)) return 'This season’s qualification rules are unverified.';
        if (ctb && (settings.playoff_teams !== 6 || settings.league_average_match !== 1))
            return 'CTB requires six places and weekly median results.';
        if ((!ctb && !psycho || settings.playoff_seed_type!=null) && ![0,1].includes(settings.playoff_seed_type))
            return 'Qualification rules are unverified.';
        if (!ctb && settings.divisions!=null && (!Number.isInteger(settings.divisions) || settings.divisions<0 || settings.divisions===1))
            return 'Division assignments are unverified.';
        if (league.bracket_overrides_id != null && String(league.bracket_overrides_id) !== '0') return 'The commissioner has set a bracket override. The recorded bracket governs the field.';
        return '';
    }

    function prepare({league, race, ledger, schedule, priorSeasons = []}) {
        const rows = race?.rows || [], settings = league?.settings || {}, slots = race?.slots;
        const divisions = league ? divisionsOf(league, rows) : [];
        const unavailable = note => ({available:false, mode:'unavailable', automaticBerths:null, statusById:{}, note, divisions, current:null, resolve:() => null});
        const ids = new Set(rows.map(t => String(t.id))), rosterIds = (league?.rosters || []).map(r => String(r.roster_id));
        if (!Number.isInteger(slots) || slots < 1 || slots >= rows.length || ids.size !== rows.length || rosterIds.length !== rows.length ||
            new Set(rosterIds).size !== rows.length || rosterIds.some(id => !ids.has(id))) return unavailable('A complete standings table and playoff field size are needed for seed odds.');
        if (race.forecastHold) return unavailable(race.forecastHold);
        const seventh = App.PsychoSeeding || root.WrWireSeventhSeed;
        const psycho = seventh?.applies(league, priorSeasons), ctb = isCtb(league);
        const reason = formatHold(league, priorSeasons);
        if (reason) return unavailable(reason);
        const knownRule = ctb ? ctbRule : psycho ? {label:seventh.source, text:seventh.rule} : null;
        const imported = race.seedReport?.related?.some(r => r.label === 'Imported playoff ruling') ||
            (race.seedingRule && !(knownRule && race.seedingRule.label === knownRule.label && race.seedingRule.text === knownRule.text));
        if (imported) return unavailable('The saved playoff rule governs this field. Seed probabilities require a modeled qualification rule.');
        if (ctb && slots !== 6) return unavailable('The connected field size differs from CTB’s confirmed six places.');
        if (!ctb && ((Number(settings.divisions || 0) >= 2 && !divisions.length) || divisions.length > slots)) return unavailable('The division assignments and playoff places do not establish a complete field.');
        if (psycho && (slots !== 7 || divisions.length !== 4 || Number(settings.league_average_match || 0) !== 0)) return unavailable('The connected format differs from Psycho’s four divisions and three wildcards.');
        if (rows.some(t => ![t.wins, t.losses, t.ties].every(v => Number.isInteger(v) && v >= 0) || !Number.isFinite(t.pointsFor))) return unavailable('Complete records and points scored are needed for seed odds.');

        const start = Math.max(1, Number(settings.start_week) || 1);
        const history = psycho ? completedSeries(ledger, ids, start, race.throughWeek, seventh.pairKey) : null;
        if (psycho && !history) return unavailable('The complete head-to-head schedule through Week ' + race.throughWeek + ' is needed for Psycho’s tiebreakers.');
        const mode = psycho ? 'psycho' : ctb ? 'ctb' : 'standard';
        const automaticBerths = ctb ? 0 : divisions.length;
        let note = psycho
            ? 'Four division winners take seeds 1–4. Three wildcards follow by record. The model uses Psycho’s head-to-head, points scored, efficiency and possible-points tiebreakers. Uneven head-to-head schedules go to points scored.'
            : ctb ? 'CTB’s commissioner confirmed the top six by overall record, with total points scored breaking ties.'
                : divisions.length ? 'The model seeds each division winner first, then awards the remaining places by record and total points scored.'
                    : 'The model awards playoff places by record and total points scored.';
        if (mode === 'standard') note += ' Points against break ties that remain level on points scored.';
        if (Number(settings.league_average_match) === 1) note += ' Each week awards a matchup result and a result against the league median.';

        function ranked(teams, series) {
            return groupsBy(teams, rate).flatMap(group => group.length === 1 ? [group]
                : psycho ? seventh.rankTied(group, series) : groupsBy(group, t => t.pf).flatMap(band =>
                    mode === 'standard' && band.length > 1 && band.every(t => t.pa != null) ? groupsBy(band, t => t.pa) : [band]));
        }

        const normalize = t => ({id:String(t.id), wins:t.wins, losses:t.losses, ties:t.ties, pf:cents(t.pointsFor), pa:cents(t.pointsAgainst), possible:cents(t.possiblePoints)});
        const unresolved = () => ({seeds:[], divisionWinners:[], unresolved:true});
        function resolveField(standings, extraGames, seedDivisions) {
            if (!Array.isArray(standings) || standings.length !== ids.size) return unresolved();
            const byId = new Map(standings.map(t => [String(t.id), normalize(t)]));
            if (byId.size !== ids.size || [...byId.values()].some(t => !ids.has(t.id) || t.pf == null || ![t.wins,t.losses,t.ties].every(n=>Number.isInteger(n) && n>=0))) return unresolved();
            let series = history;
            if (psycho && extraGames.length) {
                series = new Map(history);
                for (const g of extraGames) {
                    const a = String(g.a), b = String(g.b), winner = g.winner === null ? null : String(g.winner);
                    if (!ids.has(a) || !ids.has(b) || a === b || (winner !== null && winner !== a && winner !== b)) return unresolved();
                    const pair = seventh.pairKey(a, b);
                    series.set(pair, [...(series.get(pair) || []), { week:g.week, winner }]);
                }
            }
            const winners = [];
            for (const division of (seedDivisions ? divisions : [])) {
                const members = division.ids.map(id => byId.get(id));
                const group = ranked(members, series)[0];
                if (group.length > 1) return unresolved();
                winners.push(group[0]);
            }
            const leaders = new Set(winners.map(t => t.id));
            const seeds = [];
            const field = ranked(winners, series).concat(ranked([...byId.values()].filter(t => !leaders.has(t.id)), series));
            for (const group of field) {
                if (seeds.length >= slots) break;
                if (group.length > 1) return unresolved();
                seeds.push(group[0].id);
            }
            return { seeds, divisionWinners:seeds.filter(id => leaders.has(id)), unresolved:false };
        }
        const resolve = (standings, extraGames = []) => resolveField(standings, extraGames, automaticBerths);
        const rosterById = new Map(league.rosters.map(r => [String(r.roster_id), r]));
        const gamesById = new Map((ledger?.rows || []).map(t => [String(t.rosterId), t.weekly]));
        const posted = new Map((App.LeagueLiveStandings?.posted?.(league, race.throughWeek) || []).map(t=>[String(t.rosterId), t]));
        const currentRows = rows.map(t => {
            const official = posted.get(String(t.id));
            if (official) t = {...t,...official};
            const totals = App.LeagueLiveScores?.standingTotals?.(league, {...t, pf:t.pointsFor}, rosterById.get(String(t.id)), race.throughWeek);
            const games = gamesById.get(String(t.id));
            const validScores = games?.length === race.throughWeek - start + 1 && games.every((g,i) => g.week === start + i && Number.isFinite(g.opponentPoints));
            const pa = totals?.pa ?? cents(t.pointsAgainst) ?? (validScores ? games.reduce((sum,g) => sum + cents(g.opponentPoints), 0) : null);
            return {...t, pointsFor:totals?.pf != null ? totals.pf/100 : t.pointsFor, pointsAgainst:pa != null ? pa / 100 : null, possiblePoints:totals?.possible != null ? totals.possible / 100 : t.possiblePoints ?? null};
        });
        const currentById = new Map(currentRows.map(t => [String(t.id), normalize(t)]));
        for (const division of divisions) {
            const groups = ranked(division.ids.map(id => currentById.get(id)), history);
            division.ids = groups.flat().map(t => t.id);
            if (psycho) division.rankGroups = groups.map(group => group.map(t => t.id));
        }
        const currentRace = {...race,rows:currentRows};
        // Historical recap cutoffs omit the future schedule. Keep their
        // equal-decision comparison separate from live schedule validation.
        const comparable = schedule === undefined
            ? new Set(currentRows.map(decisions)).size === 1 : balanced(currentRace, schedule);
        const statusById = comparable ? berthStatuses(currentRace, mode, divisions, automaticBerths) : {};
        const source = psycho ? 'Psycho §5 + commissioner amendment (c74ac9a, 2026-12-12)'
            : ctb ? 'CTB commissioner ruling (ee2d3a5, 2026-12-12)' : 'Sleeper standard seeding';
        const bracket = bracketFormat(league,mode,slots);
        // A comparison with Sleeper's three-division default is evidence about
        // an already published draw. It never changes CTB's qualifier model.
        // https://support.sleeper.com/en/articles/2203518-how-do-playoff-teams-get-determined
        const divisionDraw = ctb && divisions.length === 3 && divisions.every((d,i) => d.id === String(i+1)) && race.remainingWeeks === 0
            ? resolveField(currentRows, [], true) : null;
        return { available:true, mode, source, bracket, automaticBerths, statusById, note, divisions, baselineRows:currentRows, current:resolve(currentRows), divisionDraw, resolve };
    }
    // The provider owns the actual draw. Compare it to the same edition's
    // standings without using a provider assignment to seed a simulation.
    function assessOpening({league, race, ledger, plan, data}) {
        const first = data?.rounds?.[0], seeds = plan?.current?.seeds, byes = plan?.bracket?.byes;
        const provider = data?.league;
        const closed = data?.provisional === false && race?.remainingWeeks === 0 &&
            race.throughWeek === Number(league?.settings?.playoff_week_start) - 1;
        const coversEdition = source => {
            const leg = source?.settings?.last_scored_leg;
            return Number.isInteger(leg) && (closed ? leg >= race.throughWeek : leg === race.throughWeek);
        };
        if (!plan?.available || plan.current?.unresolved || !Number.isInteger(byes) || !Array.isArray(seeds) || !seeds.length ||
            !Array.isArray(first?.byes) || !Array.isArray(first?.games) ||
            !Array.isArray(race?.rows) || !race.rows.length || race.rows.some(t=>!t?.id) ||
            [league,provider].some(l=>!Array.isArray(l?.rosters) || !l.rosters.length || l.rosters.some(t=>!t?.roster_id)) ||
            (!closed && data?.provisional !== true) || data.status !== 'ready' || !provider || !league || !race || race.forecastHold ||
            !race.throughWeek || !coversEdition(league) || !coversEdition(provider) || formatHold(league) || formatHold(provider) ||
            !App.LeagueLiveScores?.scoreScope ||
            App.LeagueLiveScores.scoreScope(league) !== App.LeagueLiveScores.scoreScope(provider) ||
            String(league.league_id || league.id) !== String(provider.league_id || provider.id) ||
            String(league.season) !== String(provider.season) || seeds.length !== race.slots ||
            first?.byes?.length !== byes || first?.games?.length * 2 !== seeds.length - byes ||
            first.games.some(game => !Array.isArray(game?.teams) || game.teams.length !== 2)) return null;
        const names = new Map(race.rows.map(t => [String(t.id), t.name]));
        const entries = [...first.byes, ...first.games.flatMap(g => g.teams)];
        const owners = new Map(league.rosters.map(t => [String(t.roster_id),t.owner_id]));
        const valid = ids => new Set(ids).size === seeds.length && ids.every(id => names.has(id));
        if (!valid(seeds) || !valid(entries.map(t => String(t?.id))) ||
            entries.some(t => !t?.id || (t.ownerId != null && String(owners.get(String(t.id))) !== String(t.ownerId)))) return null;
        const draw = order => {
            const playing = order.slice(byes);
            return order.slice(0,byes).map(id => [id]).concat(
                playing.slice(0,playing.length / 2).map((id,i) => [id, playing.at(-1-i)]));
        };
        const hq = draw(seeds);
        const sleeper = first.byes.map(t => [String(t.id)]).concat(first.games.map(g => g.teams.map(t => String(t.id))));
        const diff = (a,b) => a.filter(pair => !b.some(other => pair.length === other.length && pair.every(id => other.includes(id))));
        const changed = diff(hq, sleeper);
        if (!changed.length) return {seeds};
        const involved = new Set(changed.flat());
        const evidence = [];
        // Report the league's actual two-way tiebreak, without attributing
        // an undocumented ordering rule to the provider.
        for (const d of plan.mode === 'psycho' ? plan.divisions : []) {
            const [leader, runner] = d.ids;
            if (!involved.has(leader) || !involved.has(runner)) continue;
            const tied = race.rows.filter(t => d.ids.includes(t.id) && rate(t) === rate(race.rows.find(v => v.id === leader)));
            if (tied.length !== 2 || !tied.some(t => t.id === runner)) continue;
            const meetings = ledger?.rows?.find(t => String(t?.rosterId) === leader)?.weekly?.filter(g =>
                g.week <= race.throughWeek && String(g.opponentId) === runner);
            if (meetings?.length !== 1 || !(meetings[0].pts > meetings[0].opponentPoints)) continue;
            const game = meetings[0];
            evidence.push({winner:names.get(leader), loser:names.get(runner), week:game.week,
                score:game.pts.toFixed(2)+'–'+game.opponentPoints.toFixed(2),seed:seeds.indexOf(leader)+1});
        }
        const describe = pair => pair.length === 1 ? names.get(pair[0])+' · Bye' : pair.map(id => names.get(id)).join(' vs. ');
        const comparison = {throughWeek:race.throughWeek, hq:changed.map(describe), sleeper:diff(sleeper,hq).map(describe), evidence};
        const alt = plan.divisionDraw;
        if (closed && isCtb(league) && byes === 2 && plan.mode === 'ctb' && alt && !alt.unresolved &&
            alt.seeds.length === seeds.length && alt.seeds.every(id => seeds.includes(id)) &&
            alt.divisionWinners.length === 3 && !diff(draw(alt.seeds), sleeper).length) {
            const winner = alt.seeds[2], other = seeds[2];
            // Only explain the specific swap if every other place agrees.
            if (winner !== other && alt.seeds[3] === other && seeds[3] === winner &&
                seeds.every((id,i) => i === 2 || i === 3 || alt.seeds[i] === id)) {
                comparison.divisionSwap = {winner:names.get(winner), wildcard:names.get(other)};
            }
        }
        return {comparison};
    }
    // A missing comparison can mean either verified agreement or unavailable
    // evidence. Only the former can supply seed labels for a published draw.
    function compareOpening(input) {
        return assessOpening(input)?.comparison || null;
    }
    function openingSeeds(input) {
        return assessOpening(input)?.seeds || null;
    }
    App.PlayoffSeeding = root.WrWireFieldSeeding = {compareOpening, openingSeeds, prepare, formatHold, isCtb, ctbRule, roundWeeks, rate, balanced};
})(typeof window !== 'undefined' ? window : globalThis);
