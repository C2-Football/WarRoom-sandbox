// The Wire's regular-season simulator. Every record, median and head-to-head
// result in a draw comes from the same set of weekly team scores.
(function (root) {
    'use strict';

    const api = () => root.App.PlayoffOdds;
    const pct = (count, total) => total ? 100 * count / total : null;
    const idsMatch = (a, b) => a.length === b.length && new Set(b).size === b.length && a.every(id => b.includes(id));
    const samplesNeeded = 25;

    function distributions(ledger) {
        const rows = ledger?.rows;
        if (!Array.isArray(rows) || !rows.length || !root.App?.PlayoffOdds || !root.App?.Matchup) return null;
        if (rows.some(t => !t.weekly?.length || t.weekly.some(g => !Number.isFinite(g.pts)))) return null;
        return api().fitDists(rows);
    }

    function predict(dists, a, b) {
        if (!dists || a === b || !Object.hasOwn(dists, a) || !Object.hasOwn(dists, b)) return null;
        const first = dists[a], second = dists[b];
        const spread = Math.hypot(first.sd, second.sd);
        const winPctA = 100 * root.App.Matchup.normCdf((first.mean - second.mean) / spread);
        return { a, b, winPctA, winPctB:100 - winPctA, scoreA:first.mean, scoreB:second.mean };
    }

    function matchup({ledger, a, b}) {
        return predict(distributions(ledger), String(a), String(b));
    }

    // Sample independent form-based Normal scores. When a winner is picked,
    // condition their score difference on that result. The independent shared
    // score component still varies, so the league median and points tiebreak
    // respond to the pick too. This preserves both teams' scoring strengths.
    function standardNormal(random) {
        return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    }

    function normalAbove(cut, random) {
        if (cut <= 0) {
            let z;
            do { z = standardNormal(random); } while (z <= cut);
            return z;
        }
        // Exponential rejection sampling also handles a very unlikely upset.
        const rate = (cut + Math.hypot(cut, 2)) / 2;
        let z;
        do { z = cut - Math.log(1 - random()) / rate; } while (z <= cut || random() > Math.exp(-0.5 * (z - rate) ** 2));
        return z;
    }

    function sampleGame(game, random, pickSeed) {
        const radius = Math.sqrt(-2 * Math.log(1 - random())), theta = 2 * Math.PI * random();
        const marginDraw = radius * Math.cos(theta), sharedDraw = radius * Math.sin(theta);
        let margin = game.meanMargin + game.sdMargin * marginDraw;
        const side = game.pickedSide;
        if (side && side * margin <= 0) {
            const cut = -side * game.meanMargin / game.sdMargin;
            const above = normalAbove(cut, api().rng(pickSeed));
            margin = side * game.sdMargin * (above - cut);
        }
        const rawA = game.meanA + game.marginWeight * (margin - game.meanMargin) + game.sharedSd * sharedDraw;
        const a = Math.round(100 * rawA);
        let b = Math.round(100 * (rawA - margin));
        // Preserve an explicit winner when the scores round to a dead heat.
        if (side && a === b) b -= side;
        return [a, b];
    }

    function scheduleGames(schedule, race, dists) {
        const games = [];
        for (let step = 1; step <= race.remainingWeeks; step++) {
            const week = race.throughWeek + step;
            if (!root.WrWireHunt.fullSchedule(schedule, {...race, throughWeek:week - 1, remainingWeeks:1})) continue;
            const pairs = schedule[week].map(pair => pair.map(String).sort()).sort((x, y) => x[0].localeCompare(y[0]));
            for (const [a, b] of pairs) games.push({key:[week, a, b].join(':'), week, ...predict(dists, a, b)});
        }
        return games;
    }

    function accumulator(row, slots, gameCount) {
        return {
            id:row.id, made:0, division:0, bye:0, seeds:Array(slots).fill(0), paths:new Map(),
            inWithA:new Uint32Array(gameCount), inWithB:new Uint32Array(gameCount),
            medianCounts:new Uint32Array(4), medianMade:new Uint32Array(4), medianTies:0,
        };
    }

    function teamOutlook(team, games, gameWins, simCount, divisionBerths, medianEnabled) {
        const ownGames = [];
        let swingGame = null, biggestSwing = 0;
        games.forEach((game, index) => {
            const {a, b, key, week} = game;
            const counts = gameWins[index];
            const aWins = counts[0], bWins = counts[1];
            const ifA = aWins >= samplesNeeded ? pct(team.inWithA[index], aWins) : null;
            const ifB = bWins >= samplesNeeded ? pct(team.inWithB[index], bWins) : null;
            if (team.id === a || team.id === b) {
                const first = team.id === a;
                ownGames.push({key, week, opponentId:first ? b : a, winPct:first ? game.winPctA : game.winPctB,
                    ifWin:first ? ifA : ifB, ifLoss:first ? ifB : ifA});
                return;
            }
            if (ifA == null || ifB == null) return;
            const spread = Math.abs(ifA - ifB);
            const noise = Math.sqrt(ifA * (100 - ifA) / aWins + ifB * (100 - ifB) / bWins);
            if (spread > biggestSwing && spread > Math.max(3, 3 * noise)) {
                biggestSwing = spread;
                swingGame = {key, week, winnerId:ifA > ifB ? a : b, otherId:ifA > ifB ? b : a,
                    ifWin:Math.max(ifA, ifB), ifLoss:Math.min(ifA, ifB)};
            }
        });
        const paths = [...team.paths.values()]
            .sort((a,b) => (b.wins + b.ties / 2) - (a.wins + a.ties / 2) || b.wins - a.wins)
            .map(p => ({wins:p.wins, losses:p.losses, ties:p.ties, count:p.count, playoffPct:p.count >= samplesNeeded ? pct(p.made, p.count) : null, chancePct:pct(p.count, simCount)}));
        const medianPaths = medianEnabled ? [3,2,1,0].map(index => {
            const count = team.medianCounts[index];
            return {matchupWon:index >= 2, aboveMedian:index % 2 === 1, count, chancePct:pct(count, simCount),
                playoffPct:count >= samplesNeeded ? pct(team.medianMade[index], count) : null};
        }) : [];
        return {id:team.id, playoffPct:pct(team.made, simCount), missPct:pct(simCount-team.made, simCount),
            divisionPct:divisionBerths ? pct(team.division, simCount) : null, wildcardPct:divisionBerths ? pct(team.made-team.division, simCount) : null,
            byePct:pct(team.bye, simCount), seedPcts:team.seeds.map(n => pct(n, simCount)), paths, games:ownGames, swingGame,
            medianPaths, medianTies:team.medianTies};
    }

    function build({league, race, ledger, schedule, model, picks = {}, sims = 2000, seed = 42}) {
        const empty = (reason, games = [], skipped = 0) => ({available:false, reason, games, rows:[], simCount:0, skipped});
        const dists = distributions(ledger);
        if (!race?.rows?.length || !dists || !idsMatch(race.rows.map(t=>t.id), ledger.rows.map(t=>String(t.rosterId))) ||
            ledger.rows.some(t=>t.weekly.some(g=>g.week>race.throughWeek))) return empty('Completed weekly team scores are needed for the forecast.');
        if (!race.remainingWeeks) return empty('The regular season has finished.');
        const games = scheduleGames(schedule, race, dists);
        if (!model?.available) return empty(model?.note || 'The playoff format is unavailable.', games);
        if (!root.WrWireHunt.fullSchedule(schedule, race)) return empty('The complete remaining schedule is needed to calculate playoff odds.', games);

        const input = (model.baselineRows || race.rows).map(row => ({id:row.id, wins:row.wins, losses:row.losses, ties:row.ties, pointsAgainst:row.pointsAgainst,
            pointsFor:row.pointsFor ?? ledger.rows.find(t=>String(t.rosterId)===row.id).pf}));
        const ids = input.map(t=>t.id), indexOf = new Map(ids.map((id,i)=>[id,i]));
        if (input.some(t => !Number.isFinite(t.pointsFor))) return empty('Season points are needed for the standings tiebreak.', games);
        const scheduleByWeek = Array.from({length:race.remainingWeeks},()=>[]);
        games.forEach((game,index) => {
            const {a, b, week} = game, da = dists[a], db = dists[b];
            const sdMargin = Math.hypot(da.sd, db.sd), pick = String(picks?.[game.key] ?? '');
            scheduleByWeek[week-race.throughWeek-1].push({...game, index, ai:indexOf.get(a), bi:indexOf.get(b),
                pickedSide:pick===a ? 1 : pick===b ? -1 : 0, meanA:da.mean, meanMargin:da.mean-db.mean,
                sdMargin, marginWeight:(da.sd/sdMargin)**2, sharedSd:da.sd*db.sd/sdMargin});
        });

        const trials = Math.max(100, Math.min(10000, Math.floor(Number(sims) || 2000)));
        const random = api().rng(seed), slots = race.slots;
        const byes = 2 ** Math.ceil(Math.log2(slots)) - slots;
        const teams = input.map(t=>accumulator(t, slots, games.length));
        const gameWins = games.map(()=>[0,0]);
        const medianEnabled = Number(league.settings?.league_average_match) === 1;
        const nextMargins = new Int8Array(ids.length), nextMedianCase = new Int8Array(ids.length);
        let resolved = 0, divisionBerths = false;
        const scores = new Array(ids.length);
        const results = games.map(({week,a,b})=>({week,a,b,winner:null}));
        for (let trial = 0; trial < trials; trial++) {
            const standing = input.map(t=>({...t}));
            for (const weekGames of scheduleByWeek) {
                for (const game of weekGames) {
                    // Separate streams keep other games' sample scores identical
                    // when the user changes a pick in this scenario.
                    const pickSeed = seed ^ Math.imul(trial + 1, 0x9e3779b1) ^ Math.imul(game.index + 1, 0x85ebca6b);
                    const [a,b] = sampleGame(game, random, pickSeed);
                    scores[game.ai] = a; scores[game.bi] = b;
                    const first = standing[game.ai], second = standing[game.bi];
                    first.pointsFor = (Math.round(first.pointsFor*100) + a) / 100;
                    second.pointsFor = (Math.round(second.pointsFor*100) + b) / 100;
                    if (Number.isFinite(first.pointsAgainst)) first.pointsAgainst = (Math.round(first.pointsAgainst*100) + b) / 100;
                    if (Number.isFinite(second.pointsAgainst)) second.pointsAgainst = (Math.round(second.pointsAgainst*100) + a) / 100;
                    first[a>b ? 'wins' : a<b ? 'losses' : 'ties']++;
                    second[b>a ? 'wins' : b<a ? 'losses' : 'ties']++;
                    results[game.index].winner = a>b ? game.a : b>a ? game.b : null;
                    if (medianEnabled && weekGames === scheduleByWeek[0]) {
                        nextMargins[game.ai] = Math.sign(a-b);
                        nextMargins[game.bi] = -nextMargins[game.ai];
                    }
                }
                if (medianEnabled) {
                    const sorted = scores.slice().sort((a,b)=>a-b), middle = Math.floor(sorted.length/2);
                    const median = (sorted[middle] + sorted[Math.floor((sorted.length-1)/2)]) / 2;
                    standing.forEach((t,i)=>{
                        t[scores[i]>median ? 'wins' : scores[i]<median ? 'losses' : 'ties']++;
                        if (weekGames === scheduleByWeek[0]) {
                            nextMedianCase[i] = nextMargins[i] === 0 || scores[i] === median ? -1 :
                                (nextMargins[i] > 0 ? 2 : 0) + (scores[i] > median ? 1 : 0);
                        }
                    });
                }
            }
            const field = model.resolve(standing, results);
            if (!field || field.unresolved || field.seeds.length !== slots) continue;
            resolved++;
            const divisions = new Set(field.divisionWinners);
            if (divisions.size) divisionBerths = true;
            const qualified = new Set(field.seeds);
            for (const [index, result] of results.entries()) {
                if (result.winner != null) gameWins[index][result.winner===result.a ? 0 : 1]++;
            }
            field.seeds.forEach((id, rank) => {
                const t = teams[indexOf.get(id)];
                t.made++; t.seeds[rank]++;
                if (rank < byes) t.bye++;
                if (divisions.has(id)) t.division++;
                for (const [i, g] of results.entries()) {
                    if (g.winner === g.a) t.inWithA[i]++;
                    else if (g.winner === g.b) t.inWithB[i]++;
                }
            });
            standing.forEach(({id,wins,losses,ties}, index) => {
                const team = teams[index], paths = team.paths, key = [wins,losses,ties].join('-');
                if (!paths.has(key)) paths.set(key, {wins,losses,ties,count:0,made:0});
                const path = paths.get(key);
                path.count++;
                if (qualified.has(id)) path.made++;
                if (medianEnabled) {
                    const outcome = nextMedianCase[index];
                    if (outcome < 0) team.medianTies++;
                    else {
                        team.medianCounts[outcome]++;
                        if (qualified.has(id)) team.medianMade[outcome]++;
                    }
                }
            });
        }
        if (!resolved) return empty('The remaining tiebreaks could not be resolved with available scoring evidence.', games, trials);
        return {available:true, reason:'', simCount:resolved, skipped:trials-resolved, games,
            rows:teams.map(t=>teamOutlook(t,games,gameWins,resolved,divisionBerths,medianEnabled))};
    }

    root.WrWireFieldForecast = {build, matchup};
})(typeof window !== 'undefined' ? window : globalThis);
