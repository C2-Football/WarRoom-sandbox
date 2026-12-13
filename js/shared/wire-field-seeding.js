// The Wire uses the same seeded field for today's picture and each simulated finish.
(function (root) {
    'use strict';
    const isCtb = league => String(league?.league_id || league?.id) === '1356311207652360192' && String(league?.season) === '2026';
    const ctbRule = {label:'Commissioner-confirmed CTB playoff format', text:'The top six teams by overall record qualify. Total points scored break record ties. Divisions have no automatic berths.'};
    const credits = t => 2 * t.wins + t.ties;
    const cents = value => Number.isFinite(value) ? Math.round(100 * value) : null;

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
        if (mode === 'assumed') return {};
        if (!automaticBerths) return Object.fromEntries(race.rows
            .filter(t => t.status === 'Clinched' || t.status === 'Eliminated').map(t => [t.id, t.status]));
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

    function prepare({league, race, ledger, priorSeasons = []}) {
        const rows = race?.rows || [], settings = league?.settings || {}, slots = race?.slots;
        const divisions = league ? divisionsOf(league, rows) : [];
        const unavailable = note => ({available:false, mode:'unavailable', automaticBerths:null, statusById:{}, note, divisions, current:null, resolve:() => null});
        const ids = new Set(rows.map(t => String(t.id))), rosterIds = (league?.rosters || []).map(r => String(r.roster_id));
        if (!Number.isInteger(slots) || slots < 1 || slots >= rows.length || ids.size !== rows.length || rosterIds.length !== rows.length ||
            new Set(rosterIds).size !== rows.length || rosterIds.some(id => !ids.has(id))) return unavailable('A complete standings table and playoff field size are needed for seed odds.');
        const seventh = root.WrWireSeventhSeed;
        const psycho = seventh?.applies(league, priorSeasons), ctb = isCtb(league);
        const knownRule = ctb ? ctbRule : psycho ? {label:seventh.source, text:seventh.rule} : null;
        const imported = race.seedReport?.related?.some(r => r.label === 'Imported playoff ruling') ||
            (race.seedingRule && !(knownRule && race.seedingRule.label === knownRule.label && race.seedingRule.text === knownRule.text));
        if (imported) return unavailable('The saved playoff rule governs this field. Seed probabilities require a modeled qualification rule.');
        if (league.bracket_overrides_id != null && String(league.bracket_overrides_id) !== '0') return unavailable('The commissioner has set a bracket override. The recorded bracket governs the field.');
        if (ctb && slots !== 6) return unavailable('The connected field size differs from CTB’s confirmed six places.');
        if (!ctb && ((Number(settings.divisions || 0) >= 2 && !divisions.length) || divisions.length > slots)) return unavailable('The division assignments and playoff places do not establish a complete field.');
        if (psycho && (slots !== 7 || divisions.length !== 4 || Number(settings.league_average_match || 0) !== 0)) return unavailable('The connected format differs from Psycho’s four divisions and three wildcards.');
        if (rows.some(t => ![t.wins, t.losses, t.ties].every(v => Number.isInteger(v) && v >= 0) || !Number.isFinite(t.pointsFor))) return unavailable('Complete records and points scored are needed for seed odds.');

        const start = Math.max(1, Number(settings.start_week) || 1);
        const history = psycho ? completedSeries(ledger, ids, start, race.throughWeek, seventh.pairKey) : null;
        if (psycho && !history) return unavailable('The complete head-to-head schedule through Week ' + race.throughWeek + ' is needed for Psycho’s tiebreakers.');
        const mode = psycho ? 'psycho' : ctb ? 'ctb' : settings.playoff_seed_type === 0 ? 'standard' : 'assumed';
        const automaticBerths = ctb ? 0 : divisions.length;
        let note = psycho
            ? 'Four division winners take seeds 1–4. Three wildcards follow by record. The model uses Psycho’s head-to-head, points scored, efficiency and possible-points tiebreakers. Uneven head-to-head schedules go to points scored.'
            : ctb ? 'CTB’s commissioner confirmed the top six by overall record, with total points scored breaking ties.'
                : divisions.length ? 'The model seeds each division winner first, then awards the remaining places by record and total points scored.'
                    : 'The model awards playoff places by record and total points scored.';
        if (mode === 'assumed') note += ' This qualification format is an assumption for the forecast.';
        if (mode === 'standard') note += ' Points against break ties that remain level on points scored.';
        if (Number(settings.league_average_match) === 1) note += ' Each week awards a matchup result and a result against the league median.';

        function ranked(teams, series) {
            return groupsBy(teams, credits).flatMap(group => group.length === 1 ? [group]
                : psycho ? seventh.rankTied(group, series) : groupsBy(group, t => t.pf).flatMap(band =>
                    mode === 'standard' && band.length > 1 && band.every(t => t.pa != null) ? groupsBy(band, t => t.pa) : [band]));
        }

        const normalize = t => ({id:String(t.id), wins:t.wins, ties:t.ties, pf:cents(t.pointsFor), pa:cents(t.pointsAgainst), possible:cents(t.possiblePoints)});
        const unresolved = () => ({seeds:[], divisionWinners:[], unresolved:true});
        function resolve(standings, extraGames = []) {
            if (!Array.isArray(standings) || standings.length !== ids.size) return unresolved();
            const byId = new Map(standings.map(t => [String(t.id), normalize(t)]));
            if (byId.size !== ids.size || [...byId.values()].some(t => !ids.has(t.id) || t.pf == null || !Number.isInteger(t.wins) || !Number.isInteger(t.ties))) return unresolved();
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
            for (const division of (automaticBerths ? divisions : [])) {
                const members = division.ids.map(id => byId.get(id));
                const best = Math.max(...members.map(credits)), group = ranked(members.filter(t => credits(t) === best), series)[0];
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
        const rosterById = new Map(league.rosters.map(r => [String(r.roster_id), r]));
        const gamesById = new Map((ledger?.rows || []).map(t => [String(t.rosterId), t.weekly]));
        const currentRows = rows.map(t => {
            const totals = root.WrWireStories?.standingTotals?.(league, {...t, pf:t.pointsFor}, rosterById.get(String(t.id)), race.throughWeek);
            const games = gamesById.get(String(t.id));
            const validScores = games?.length === race.throughWeek - start + 1 && games.every((g,i) => g.week === start + i && Number.isFinite(g.opponentPoints));
            const pa = totals?.pa ?? cents(t.pointsAgainst) ?? (validScores ? games.reduce((sum,g) => sum + cents(g.opponentPoints), 0) : null);
            return {...t, pointsAgainst:pa != null ? pa / 100 : null, possiblePoints:totals?.possible != null ? totals.possible / 100 : t.possiblePoints ?? null};
        });
        const currentById = new Map(currentRows.map(t => [String(t.id), normalize(t)]));
        for (const division of divisions) {
            division.ids = ranked(division.ids.map(id => currentById.get(id)), history).flat().map(t => t.id);
        }
        const statusById = berthStatuses(race, mode, divisions, automaticBerths);
        return { available:true, mode, automaticBerths, statusById, note, divisions, baselineRows:currentRows, current:resolve(currentRows), resolve };
    }
    root.WrWireFieldSeeding = {prepare, isCtb, ctbRule};
})(typeof window !== 'undefined' ? window : globalThis);
