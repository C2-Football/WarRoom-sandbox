// Dynasty HQ regular-season forecast service. One draw supplies the matchup,
// the league median, season totals and the actual seed resolver. Both HQ and
// Wire consume the unrounded result. Only the view formats probabilities.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};

    // ── Deterministic RNG (mulberry32 + Box-Muller) ──────────────────
    function rng(seed) {
        let a = seed >>> 0;
        return function () {
            a |= 0; a = a + 0x6D2B79F5 | 0;
            let t = Math.imul(a ^ a >>> 15, 1 | a);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }
    // ── Data ─────────────────────────────────────────────────────────
    async function fetchFuturePairs(opts) {
        const league = (opts && opts.league) || {};
        const lid = league.league_id || league.id;
        const from = Number(opts && opts.fromWeek) || 1;
        const to = Number(opts && opts.toWeek) || from;
        const out = {};
        if (!lid || typeof root.fetchMatchups !== 'function') return out;
        const weeks = [];
        for (let w = from; w <= Math.min(to, 18); w++) weeks.push(w);
        await Promise.all(weeks.map(async w => {
            try {
                const rows = await root.fetchMatchups(lid, w);
                const byM = new Map(), byes = [];
                if (!Array.isArray(rows)) return;
                for (const row of rows) {
                    if (row?.matchup_id === null && row.roster_id != null) {
                        byes.push([row.roster_id, null]);
                        continue;
                    }
                    const key = String(row?.matchup_id ?? '').trim();
                    if (!key || row.roster_id == null || !['string','number'].includes(typeof row.matchup_id)) return;
                    if (!byM.has(key)) byM.set(key, []);
                    byM.get(key).push(row.roster_id);
                }
                const pairs = [...byM.values()];
                if (pairs.length && pairs.every(p=>p.length===2)) out[w] = pairs.concat(byes);
            } catch (e) { /* skip week */ }
        }));
        return out;
    }

    // Score distribution per roster from its actual weekly points. Recent games
    // (last 4) weigh 1.5×. Early-season guards: blend toward the league mean
    // until ~4 games exist, floor the sd — 2 quiet weeks must not read as a
    // 3-point-sd metronome.
    // NOTE (chopped leagues): a team with zero weekly rows falls back to
    // {mean: leagueMean} below, i.e. an eliminated team keeps "competing" as a
    // league-average club. Chopped leagues suppress playoff odds entirely
    // (features.showPlayoffOdds === false), so this path is unreachable there;
    // survival odds get their own simulator rather than bending this one.
    // The 2025 rolling-origin comparison supported keeping the four-game
    // prior for CTB. Keep that calibration scoped to the verified edition.
    function priorGames(league) {
        return App.PlayoffSeeding?.isCtb?.(league) ? 4 : 0;
    }
    function fitDists(ledgerRows, league) {
        const prior = priorGames(league);
        const all = [];
        ledgerRows.forEach(t => t.weekly.forEach(g => all.push(g.pts)));
        const leagueMean = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 100;
        const dists = {};
        ledgerRows.forEach(t => {
            const pts = t.weekly.map(g => g.pts);
            const n = pts.length;
            if (!n) { dists[String(t.rosterId)] = { mean: leagueMean, sd: 25 }; return; }
            const recent = new Set(t.weekly.slice(-4).map(g => g.week));
            let wSum = 0, mSum = 0;
            t.weekly.forEach(g => { const w = recent.has(g.week) ? 1.5 : 1; wSum += w; mSum += g.pts * w; });
            let mean = mSum / wSum;
            const anchor = prior ? n / (n + prior) : Math.min(n, 4) / 4;
            mean = mean * anchor + leagueMean * (1 - anchor);
            const varSum = pts.reduce((s, p) => s + (p - mean) * (p - mean), 0);
            const sd = Math.max(12, n >= 3 ? Math.sqrt(varSum / (n - 1)) : 25);
            dists[String(t.rosterId)] = { mean, sd };
        });
        return dists;
    }

    const VERSION = 'hq.2026.12.14.1';
    const TRIALS = 2000;
    const keyOf = league => String(league?.league_id || league?.id || '');
    const freeze = item => {
        if (item && typeof item === 'object' && !Object.isFrozen(item)) {
            Object.values(item).forEach(freeze);
            Object.freeze(item);
        }
        return item;
    };
    function fingerprint(value) {
        const input = JSON.stringify(value);
        let a = 0x811c9dc5, b = 0x9e3779b9;
        for (let i = 0; i < input.length; i++) {
            a = Math.imul(a ^ input.charCodeAt(i), 16777619);
            b = Math.imul(b ^ input.charCodeAt(i), 0x85ebca6b);
        }
        return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
    }

    function fullSchedule(schedule, race) {
        const ids = new Set(race.rows.map(r => String(r.id)));
        for (let offset = 1; offset <= race.remainingWeeks; offset++) {
            const games = schedule?.[race.throughWeek + offset];
            // Only a declared second-slot null is a bye. An absent or
            // duplicated roster means the schedule itself is incomplete.
            if (!Array.isArray(games) || games.some(g => !Array.isArray(g) || g.length !== 2 ||
                g[0] == null || g[1] === undefined) || games.every(g => g[1] === null)) return false;
            const entrants = games.flat().filter(id => id !== null).map(String);
            if (entrants.length !== ids.size || new Set(entrants).size !== ids.size || entrants.some(id => !ids.has(id))) return false;
        }
        return true;
    }

    // Reconstruct the official cutoff from the same paired score history on
    // every route. Never infer the forecast horizon from a partial schedule.
    function standings(league, ledger, through) {
        const live = App.LeagueLiveScores;
        const start = Number(league?.settings?.start_week ?? 1);
        const rosters = league?.rosters || [];
        const ids = rosters.map(r => String(r.roster_id)).sort();
        if (!live?.standingTotals || !Array.isArray(ledger?.rows) || ledger.rows.some(t => t?.rosterId == null) ||
            !Number.isInteger(start) || start < 1 || !Number.isInteger(through) ||
            [league?.total_rosters, league?.settings?.num_teams].some(n => n != null && Number(n) !== ids.length) ||
            through < start || through > 18 || ids.length < 2 || ids.length !== ledger?.rows?.length ||
            new Set(ids).size !== ids.length || rosters.some(r => r.roster_id == null || !String(r.roster_id).trim())) return null;
        const byId = new Map(ledger.rows.map(t => [String(t.rosterId), t]));
        const rows = [];
        for (const id of ids) {
            const team = byId.get(id);
            if (!Array.isArray(team?.weekly) || team.weekly.length !== through - start + 1) return null;
            const weekly = [];
            for (const [index, game] of team.weekly.entries()) {
                if (game?.opponentId === null && game.opponentPoints === null && game.week === start + index && Number.isFinite(game.pts)) {
                    weekly.push({week:game.week, pts:game.pts, opponentId:null, opponentPoints:null});
                    continue;
                }
                const opp = String(game?.opponentId), reverse = byId.get(opp)?.weekly?.[index];
                if (!game || opp === id || !reverse || String(reverse.opponentId) !== id ||
                    game.week !== start + index || game.week !== reverse.week || !Number.isFinite(game.pts) ||
                    game.opponentPoints !== reverse.pts || reverse.opponentPoints !== game.pts) return null;
                weekly.push({week: game.week, pts: game.pts, opponentId: opp, opponentPoints: reverse.pts});
            }
            rows.push({id, rosterId:id, wins:0, losses:0, ties:0, pf:0, pa:0, weekly});
        }
        const medianEnabled = Number(league.settings?.league_average_match || 0) === 1;
        const credit = (row, a, b) => row[a>b?'wins':a<b?'losses':'ties']++;
        for (let i = 0; i <= through - start; i++) {
            if (rows.every(t=>t.weekly[i].opponentId===null)) return null;
            const sorted = rows.map(t=>t.weekly[i].pts).sort((a,b)=>a-b);
            const median = (sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2;
            for (const t of rows) {
                const g = t.weekly[i];
                if (g.opponentId !== null) credit(t, g.pts, g.opponentPoints);
                if (medianEnabled) credit(t, g.pts, median);
                t.pf += g.pts;
                if (g.opponentId !== null) t.pa += g.opponentPoints;
            }
        }
        for (const t of rows) {
            const r = rosters.find(r=>String(r.roster_id)===t.id);
            const totals = live.standingTotals(league, t, r, through);
            if (through === Number(league.settings.last_scored_leg) && r.settings &&
                ['wins','losses','ties'].some(k=>r.settings[k] != null && r.settings[k] !== t[k])) return null;
            t.weeklyPF = totals.weeklyPF / 100;
            t.weeklyPA = totals.weeklyPA / 100;
            t.pointsFor = totals.pf / 100;
            t.pointsAgainst = totals.pa / 100;
            t.pointsSource = totals.source;
            t.againstSource = totals.paSource;
            t.possiblePoints = totals.possible == null ? null : totals.possible / 100;
            t.ownerId = r.owner_id ?? null;
            t.division = r.settings?.division ?? r.division ?? null;
            t.record = [t.wins,t.losses,...(t.ties ? [t.ties] : [])].join('–');
            delete t.pa;
            delete t.pf;
        }
        return freeze(rows);
    }

    const unavailable = (reason, games = [], skipped = 0) => ({available:false, reason, games, rows:[], simCount:0, skipped});
    const cache = new Map();
    function validHistory(league,ledger,through,end) {
        const settings = league?.settings || {};
        const posted = settings.last_scored_leg;
        return App.LeagueLiveScores?.supported?.(league) && Array.isArray(league?.rosters) &&
            ![league.provider,league.platform].some(x=>x && String(x).toLowerCase()!=='sleeper') &&
            !league.rosters.some(r=>!r || r.league_id != null && String(r.league_id)!==keyOf(league)) &&
            (posted==null || (Number.isInteger(posted) && posted>=through && posted<=18)) &&
            ledger?.complete !== false && Array.isArray(ledger?.rows) &&
            (!ledger.coverage || ledger.coverage.status === 'ready' && ledger.coverage.throughWeek === through) &&
            (ledger.throughWeek == null || ledger.throughWeek === through) &&
            (ledger.scope?.league_id == null || String(ledger.scope.league_id) === keyOf(league)) &&
            (ledger.scope?.season == null || String(ledger.scope.season) === String(league.season)) &&
            !App.Chopped?.isChopped?.(league) && league.type!=='chopped' && league.leagueSkin?.type!=='chopped' &&
            keyOf(league) && /^\d{4}$/.test(String(league.season)) && Number.isInteger(through) &&
            Number.isInteger(end) && end<=18 && [0,1].includes(settings.league_average_match ?? 0);
    }
    function forecast(opts = {}) {
        const {league, ledger, race: supplied, futurePairs, schedule = futurePairs, myRosterId, onDraw} = opts;
        const settings = league?.settings || {};
        const through = supplied?.throughWeek ?? opts.throughWeek ?? ledger?.rows?.[0]?.weekly?.at(-1)?.week;
        const end = Number(settings.playoff_week_start) - 1;
        const slots = Number(settings.playoff_teams);
        const remainingWeeks = end - through;
        if (!validHistory(league,ledger,through,end) || !Number.isInteger(slots) || slots<2 ||
            (supplied && (supplied.remainingWeeks !== remainingWeeks || supplied.slots !== slots))) return unavailable('The season or scoring cutoff is unverified.');
        if (remainingWeeks <= 0) return unavailable('The regular season has finished.');
        const rows = standings(league, ledger, through);
        if (!rows) return unavailable('Complete paired scores are required through Week ' + through + '.');
        if (rows[0].weekly.length < 2) return unavailable('Two completed weeks are needed.');
        if (supplied && (supplied.rows?.length !== rows.length || rows.some(t=>{
            const prior=supplied.rows.find(r=>String(r.id)===t.id);
            return !prior || ['wins','losses','ties','pointsFor'].some(k=>prior[k]!==t[k]);
        }))) return unavailable('Standings changed. Refresh the edition.');
        const race = {throughWeek:through, slots, remainingWeeks, rows,
            futureDecisions: remainingWeeks * (1 + Number(settings.league_average_match || 0)),
            forecastHold:supplied?.forecastHold || opts.forecastHold, seedReport:supplied?.seedReport, seedingRule:supplied?.seedingRule};
        const model = App.PlayoffSeeding?.prepare({league, race, ledger:{rows}, schedule, priorSeasons:opts.priorSeasons});
        const dists = distributions({rows},league);
        if (!dists) return unavailable('The score model is unavailable.');
        const games = scheduleGames(schedule, race, dists);
        if (opts.model?.available === false) return unavailable(opts.model.note, games);
        if (!model?.available) return unavailable(model?.note || 'Qualification rules unavailable.', games);
        if (!fullSchedule(schedule, race)) return unavailable('The complete remaining schedule is needed to calculate playoff odds.', games);
        const picks = Object.fromEntries(games.filter(g=>[g.a,g.b].includes(String(opts.picks?.[g.key]))).map(g=>[g.key,String(opts.picks[g.key])]));
        const sims = Math.max(100,Math.min(10000,Math.floor(Number(opts.sims)||TRIALS)));
        const seed = (opts.seed ?? 42) >>> 0;
        const input = {
            modelVersion:VERSION, priorGames:priorGames(league), leagueId:keyOf(league), provider:league.platform || league.provider || 'sleeper',
            season:String(league.season), phase:'regular', throughWeek:through, remainingWeeks, slots,
            medianEnabled:Number(settings.league_average_match)===1, rule:model.mode, ruleSource:model.source,
            ruleRevision: supplied?.ruleRevision || opts.ruleRevision || '', bracket:model.bracket,
            scoringRevision:fingerprint([league.scoring_settings,league.roster_positions]),
            ownershipRevision:fingerprint(rows.map(t=>[t.id,t.ownerId,t.division])),
            schedule:games.map(g=>g.key), rows, seed, sims, picks,
        };
        const snapshot = freeze({...input, version:fingerprint(input)});
        let answer = !onDraw && cache.get(snapshot.version);
        if (!answer) {
            answer = run({league, race, ledger:{rows}, schedule, model, picks, sims, seed, onDraw});
            if (!answer.available) return answer;
            answer = freeze({...answer, snapshot, playoffTeams:slots, usedDivisions:model.automaticBerths>0,
                medianEnabled:input.medianEnabled, byeSlots:model.bracket?.byes ?? null,
                current:model.current, statusById:model.statusById, rule:model.mode});
            if (!onDraw) {
                if (cache.size>=32) cache.delete(cache.keys().next().value);
                cache.set(snapshot.version,answer);
            }
        }
        const display = new Map(ledger.rows.map(r=>[String(r.rosterId),r]));
        const mapped = answer.rows.map(r=>{
            const t=display.get(r.id);
            const info=supplied?.rows.find(row=>String(row.id)===r.id);
            return {...r, rosterId:league.rosters.find(a=>String(a.roster_id)===r.id).roster_id, name:info?.name||t.name||r.id};
        });
        const mine=mapped.find(r=>r.id===String(myRosterId));
        const game=mine?.games.find(g=>g.week===through+1);
        const next=game && !picks[game.key] ? conditional(opts,answer,mine.id,game) : null;
        const leverage=next?.ifWin!=null && next.ifLoss!=null ? {week:next.week, ifWin:next.ifWin, ifLose:next.ifLoss, current:mine.playoffPct} : null;
        return freeze({...answer,rows:mapped,leverage});
    }
    // Conditioning by counting wins within a baseline and conditioning by
    // fixing a pick have different sampling error. Use the exact pick in every
    // displayed counterfactual. Other picks retain their original constraints.
    function conditional(opts, result, rosterId, game) {
        const snapshot = result?.snapshot;
        if (!snapshot || !game) return null;
        const id = String(rosterId);
        const probability = winner => {
            const fixed = snapshot.picks[game.key];
            if (fixed && fixed !== winner) return null;
            const scenario = fixed ? result : forecast({...opts, sims:snapshot.sims, seed:snapshot.seed,
                picks:{...snapshot.picks,[game.key]:winner}, myRosterId:null, onDraw:null});
            return scenario.available ? scenario.rows.find(t=>t.id===id)?.playoffPct ?? null : null;
        };
        return {...game, ifWin:probability(game.winnerId ?? id), ifLoss:probability(game.otherId ?? game.opponentId)};
    }

    // Game Day uses the same remaining games and records as the playoff panel.
    function outlook(sim, rosterId) {
        const id = String(rosterId);
        const row = sim?.available && sim.rows.find(t=>t.id===id);
        const posted = row && sim.snapshot.rows.find(t=>t.id===id);
        if (!posted || !row.games.length) return null;
        const upcoming = sim.games.filter(g=>g.a===id || g.b===id);
        const pf = upcoming.reduce((n,g)=>n + (g.a===id ? g.scoreA : g.scoreB),posted.pointsFor);
        const winPct = row.games.reduce((sum,g)=>sum + g.winPct,0)/row.games.length;
        return {row, weekly:posted.weekly, record:posted.record, projRecord:row.projWins+'-'+row.projLosses,
            projPF:Math.round(10*pf)/10, winPct};
    }
    function simulate(opts) {
        const result=forecast(opts);
        return result.available ? result : null;
    }
    // Reuse the forecast ledger after simulations stop. Only paired results
    // from the final regular-season cutoff can be compared to posted totals.
    function finalStandings({league, ledger, throughWeek} = {}) {
        const end = Number(league?.settings?.playoff_week_start) - 1;
        if (throughWeek !== end || league?._portfolioStale || !validHistory(league,ledger,throughWeek,end) ||
            !Number.isInteger(league.settings.last_scored_leg) ||
            String(ledger.scope?.league_id) !== keyOf(league) || String(ledger.scope?.season) !== String(league.season) ||
            (ledger.throughWeek != null && ledger.throughWeek !== throughWeek)) return null;
        const rows = standings(league,ledger,throughWeek);
        return rows && {throughWeek, rows};
    }

    // Compare only a posted total with games from the same cutoff.
    function scoreDifferences(snapshot) {
        const rows = snapshot?.rows;
        if (!Array.isArray(rows) || !rows.length) return [];
        const cents = x => Math.round(x * 100);
        return [['Points for','pointsFor','weeklyPF','pointsSource'],
            ['Points against','pointsAgainst','weeklyPA','againstSource']].flatMap(([label,field,weekly,source]) => {
            if (rows.some(t => t?.[source] !== 'posted' || !Number.isFinite(t[field]) || !Number.isFinite(t[weekly]))) return [];
            const differences = rows.map(t => {
                const posted = cents(t[field]), games = cents(t[weekly]);
                return { id:t.id, posted, games, delta:posted-games };
            }).filter(t => t.delta).sort((a,b) => Math.abs(b.delta)-Math.abs(a.delta) || String(a.id).localeCompare(String(b.id)));
            const total = differences.reduce((sum,t) => sum+t.delta,0);
            if (!differences.length) return [];
            const games = rows.reduce((sum,t) => sum + cents(t[weekly]),0);
            return [{ label, differences, total, games, posted:games+total }];
        });
    }

    function formatPct(value) {
        return !Number.isFinite(value) ? '—' : value>0 && value<1 ? '<1%' : value<100 && value>99 ? '>99%' : Math.round(value)+'%';
    }


    // Playoff scores have their own random stream. Recording bracket outcomes
    // cannot shift a single regular-season draw. A playoff tie advances the
    // higher seed (Sleeper Support, article 4238872).
    function bracketDraw(seeds, bracket, dists, random, trace) {
        let field = seeds.slice();
        const rounds = [];
        const sample = id => Math.round(100 * (dists[id].mean + dists[id].sd * standardNormal(random)));
        for (const weeks of bracket.roundWeeks) {
            const resting = field.slice(0, rounds.length ? 0 : bracket.byes);
            const playing = field.slice(resting.length);
            const advancing = resting.slice(), games = [];
            for (let i = 0; i < playing.length/2; i++) {
                const a = playing[i], b = playing[playing.length-1-i];
                let totalA=0, totalB=0;
                const legs=trace ? [] : null;
                for (const week of weeks) {
                    const x=sample(a), y=sample(b);
                    totalA+=x; totalB+=y;
                    if (trace) legs.push({week,scoreA:x/100,scoreB:y/100});
                }
                const winner = totalA===totalB ? (seeds.indexOf(a)<seeds.indexOf(b) ? a : b) : totalA>totalB ? a : b;
                advancing.push(winner);
                if (trace) games.push({a,b,scoreA:totalA/100,scoreB:totalB/100,winner,legs});
            }
            rounds.push({weeks,byes:resting,games});
            // Without reseeding, an upset winner inherits the original slot.
            field = bracket.reseed ? seeds.filter(id => advancing.includes(id)) : advancing;
        }
        return {rounds,champion:field[0]};
    }
    const pct = (count, total) => total ? 100 * count / total : null;
    const samplesNeeded = 25;

    function distributions(ledger,league) {
        const rows = ledger?.rows;
        if (!Array.isArray(rows) || !rows.length || !root.App?.PlayoffOdds || !root.App?.Matchup) return null;
        if (rows.some(t => !t.weekly?.length || t.weekly.some(g => !Number.isFinite(g.pts)))) return null;
        return fitDists(rows, league || ledger.scope);
    }

    function predict(dists, a, b) {
        if (!dists || a === b || !Object.hasOwn(dists, a) || !Object.hasOwn(dists, b)) return null;
        const first = dists[a], second = dists[b];
        const spread = Math.hypot(first.sd, second.sd);
        const winPctA = 100 * root.App.Matchup.normCdf((first.mean - second.mean) / spread);
        return { a, b, winPctA, winPctB:100 - winPctA, scoreA:first.mean, scoreB:second.mean };
    }

    function matchup({league, ledger, a, b}) {
        return predict(distributions(ledger,league), String(a), String(b));
    }

    // Every opponent faces the same reference distribution, an equal mixture
    // of all the league's fitted scores. Two draws from the same team split
    // 50/50. A league median decision has no scheduled opponent.
    function opposition(race, games, dists, medianEnabled) {
        const ids=race.rows.map(t=>String(t.id));
        const strength=new Map(ids.map(id=>[id,50]));
        for (let i=0; i<ids.length; i++) for (let j=i+1; j<ids.length; j++) {
            const a=ids[i], b=ids[j];
            const delta=dists[a].mean===dists[b].mean ? 0 : (predict(dists,a,b).winPctA-50)/ids.length;
            strength.set(a,strength.get(a)+delta);
            strength.set(b,strength.get(b)-delta);
        }
        const total=race.remainingWeeks;
        return Object.fromEntries(ids.map(id=>{
            const schedule=games.filter(g=>g.a===id || g.b===id).map(g=>{
                const opponentId=g.a===id ? g.b : g.a;
                return {week:g.week,opponentId,opponentWinPct:strength.get(opponentId)};
            });
            const covered=schedule.length, available=covered===total && total>0;
            const opponentWinPct=available ? schedule.reduce((sum,g)=>sum+g.opponentWinPct,0)/covered : null;
            return [id,{available,covered,total,opponentWinPct,medianDecisions:medianEnabled ? total : 0,games:schedule}];
        }));
    }

    function remainingSchedule({league,ledger,futurePairs,schedule=futurePairs,throughWeek=ledger?.rows?.[0]?.weekly?.at(-1)?.week}={}) {
        const settings=league?.settings, end=Number(settings?.playoff_week_start)-1, remainingWeeks=end-throughWeek;
        if (!validHistory(league,ledger,throughWeek,end) || remainingWeeks<1) return {};
        const rows=standings(league,ledger,throughWeek);
        if (!rows || rows[0].weekly.length<2) return {};
        const dists=distributions({rows},league), race={throughWeek,remainingWeeks,rows};
        return dists ? opposition(race,scheduleGames(schedule,race,dists),dists,settings.league_average_match===1) : {};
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
            const above = normalAbove(cut, rng(pickSeed));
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
            if (!fullSchedule(schedule, {...race, throughWeek:week - 1, remainingWeeks:1})) continue;
            const pairs = schedule[week].filter(pair=>pair[1] !== null).map(pair => pair.map(String).sort()).sort((x, y) => x[0].localeCompare(y[0]));
            for (const [a, b] of pairs) games.push({key:[week, a, b].join(':'), week, ...predict(dists, a, b)});
        }
        return games;
    }

    function accumulator(row, slots, gameCount) {
        return {
            id:row.id, made:0, division:0, bye:0, exits:0, opponents:new Map(), seeds:Array(slots).fill(0), paths:new Map(),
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

    function run({league, race, ledger, schedule, model, picks, sims, seed, onDraw}) {
        const dists = distributions(ledger,league);
        const games = scheduleGames(schedule, race, dists);
        const input = (model.baselineRows || race.rows).map(row => ({id:row.id, wins:row.wins, losses:row.losses, ties:row.ties, pointsAgainst:row.pointsAgainst,
            pointsFor:row.pointsFor ?? ledger.rows.find(t=>String(t.rosterId)===row.id).pf}));
        const ids = input.map(t=>t.id), indexOf = new Map(ids.map((id,i)=>[id,i]));
        if (input.some(t => !Number.isFinite(t.pointsFor))) return unavailable('Season points are needed for the standings tiebreak.', games);
        const scheduleByWeek = Array.from({length:race.remainingWeeks},()=>[]);
        games.forEach((game,index) => {
            const {a, b, week} = game, da = dists[a], db = dists[b];
            const sdMargin = Math.hypot(da.sd, db.sd), pick = String(picks?.[game.key] ?? '');
            scheduleByWeek[week-race.throughWeek-1].push({...game, index, ai:indexOf.get(a), bi:indexOf.get(b),
                pickedSide:pick===a ? 1 : pick===b ? -1 : 0, meanA:da.mean, meanMargin:da.mean-db.mean,
                sdMargin, marginWeight:(da.sd/sdMargin)**2, sharedSd:da.sd*db.sd/sdMargin});
        });

        // Bye teams still score toward PF and the league median, but
        // receive neither a matchup decision nor a fictitious opponent.
        const byeTeams = scheduleByWeek.map((_,i) => schedule[race.throughWeek+1+i].filter(pair=>pair[1]===null)
            .map(pair=>String(pair[0])).sort().map(id=>indexOf.get(id)));
        const trials = sims;
        const random = rng(seed), slots = race.slots;
        const byes = model.bracket?.byes ?? null;
        const bracketRandom = rng(seed ^ 0x7469746c);
        const simulateTitle = !model.bracket.titleHold && byes!==null && typeof model.bracket.reseed==='boolean' &&
            model.bracket.roundWeeks?.length===Math.ceil(Math.log2(slots)) && slots+byes===2**Math.ceil(Math.log2(slots));
        const titles = new Map();
        const teams = input.map(t=>accumulator(t, slots, games.length));
        const gameWins = games.map(()=>[0,0]);
        const medianEnabled = Number(league.settings?.league_average_match) === 1;
        const oppositionById = opposition(race,games,dists,medianEnabled);
        const nextMargins = new Int8Array(ids.length), nextMedianCase = new Int8Array(ids.length);
        let resolved = 0, divisionBerths = false;
        const scores = new Array(ids.length);
        const trackExits = race.remainingWeeks>1 && !model.automaticBerths &&
            App.PlayoffSeeding.balanced({...race,rows:input},schedule);
        const exits = new Set();
        const results = games.map(({week,a,b})=>({week,a,b,winner:null}));
        for (let trial = 0; trial < trials; trial++) {
            const standing = input.map(t=>({...t}));
            const trace = onDraw ? {} : null;
            for (const [weekIndex,weekGames] of scheduleByWeek.entries()) {
                for (const i of byeTeams[weekIndex]) {
                    const d = dists[ids[i]];
                    scores[i] = Math.round(100 * (d.mean + d.sd * standardNormal(random)));
                    standing[i].pointsFor = (Math.round(standing[i].pointsFor * 100) + scores[i]) / 100;
                    if (trace) (trace[race.throughWeek+weekIndex+1] ||= {})[ids[i]] = scores[i] / 100;
                }
                for (const game of weekGames) {
                    // Separate streams keep other games' sample scores identical
                    // when the user changes a pick in this scenario.
                    const pickSeed = seed ^ Math.imul(trial + 1, 0x9e3779b1) ^ Math.imul(game.index + 1, 0x85ebca6b);
                    const [a,b] = sampleGame(game, random, pickSeed);
                    if (trace) {
                        const point = trace[game.week] ||= {};
                        point[game.a] = a / 100;
                        point[game.b] = b / 100;
                    }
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
                if (trackExits && weekIndex===0) {
                    exits.clear();
                    const credits = standing.map(t=>t.wins + t.ties/2);
                    const cutoff = credits.slice().sort((a,b)=>b-a)[slots-1];
                    const remaining = (race.remainingWeeks-1)*(medianEnabled ? 2 : 1);
                    credits.forEach((value,i)=>{ if (value + remaining < cutoff) exits.add(i); });
                }
            }
            const field = model.resolve(standing, results);
            if (!field || field.unresolved || field.seeds.length !== slots ||
                new Set(field.seeds).size !== slots || field.seeds.some(id=>!indexOf.has(id))) continue;
            const bracket = simulateTitle ? bracketDraw(field.seeds, model.bracket, dists, bracketRandom, !!trace) : null;
            if (bracket) titles.set(bracket.champion,(titles.get(bracket.champion)||0)+1);
            if (trace) onDraw({...field, ...bracket, scores:trace, standings:standing.map(t=>({...t})), results:results.map(g=>({...g}))});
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
                else if (byes != null) {
                    const rival = field.seeds[slots-1-(rank-byes)];
                    t.opponents.set(rival,(t.opponents.get(rival) || 0)+1);
                }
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
                if (exits.has(index)) team.exits++;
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
        if (!resolved) return unavailable('The remaining tiebreaks could not be resolved with available scoring evidence.', games, trials);
        const skipped = trials-resolved;
        if (skipped) {
            // Do not silently turn a conditional share among resolved draws into
            // an unconditional forecast. Expose the full uncertainty interval.
            return {...unavailable('Some finishes need a further tiebreak. Qualification odds are withheld.', games, skipped),
                simCount:resolved, bounds:teams.map(t=>({id:t.id, lower:pct(t.made,trials), upper:pct(t.made+skipped,trials)}))};
        }
        const rows = teams.map((team,i)=>{
            const row = teamOutlook(team,games,gameWins,resolved,divisionBerths,medianEnabled);
            const expected = row.paths.reduce((n,path)=>n+path.count*(2*path.wins+path.ties),0)/(2*resolved);
            const total = row.paths[0].wins + row.paths[0].losses + row.paths[0].ties;
            const avg = team.seeds.reduce((sum,count,j)=>sum+count*(j+1),0);
            const next = row.games.find(g=>g.week===race.throughWeek+1);
            if (!next) { row.medianPaths=[]; row.medianTies=0; }
            const first = [...team.opponents].sort((a,b)=>b[1]-a[1])[0];
            return {...row, status:model.statusById[team.id] || null, record:race.rows[i].record, remainingSchedule:oppositionById[team.id],
                titlePct:simulateTitle ? pct(titles.get(team.id)||0,resolved) : null, byePct:byes == null ? null : row.byePct,
                avgSeed:team.made ? Math.round(10*avg/team.made)/10 : null,
                projWins:Math.round(expected*10)/10, projLosses:Math.round((total-expected)*10)/10,
                nextGame: next?.ifWin!=null && next.ifLoss!=null ? {ifWin:next.ifWin, ifLoss:next.ifLoss} : null,
                pointsFor:input[i].pointsFor,
                firstOpponent:first ? {id:first[0],pct:pct(first[1],resolved)} : null,
                weeklyExitPct:race.remainingWeeks===1 ? row.missPct : trackExits ? pct(team.exits,resolved) : null};
        });
        return {available:true, reason:'', simCount:resolved, skipped, games, rows};
    }

    function revision(league) {
        if (!league) return '';
        const st = league.settings || {};
        return fingerprint([VERSION, App.LeagueLiveScores?.scoreScope?.(league), st.playoff_teams,
            st.playoff_round_type, st.leg, league.status, App.LeagueLiveScores?.currentWeek?.(league),
            App.AccountStorage?.owner?.(),root.WrWireBylaws?.revision?.(league)]);
    }

    function useRevision(league, enabled=true) {
        const [revisionId,update] = root.React.useState(0);
        const id = keyOf(league);
        root.React.useEffect(()=>{
            if (!enabled) return;
            const refresh = () => update(n=>n+1);
            const changed = event => {
                if (event.type==='storage' ? !event.key || event.key.includes('wire_bylaws_revision:') :
                    !id || event.detail===id) refresh();
            };
            const timer = root.setInterval(()=>{if(!root.document?.hidden) refresh();},60000);
            const events = ['wr:wire-bylaws-changed','wr:forecast-refresh','storage'];
            events.forEach(name=>root.addEventListener(name,changed));
            return ()=>{root.clearInterval(timer);events.forEach(name=>root.removeEventListener(name,changed));};
        }, [id,enabled]);
        return revision(league)+':'+revisionId;
    }

    // Local, account-scoped pregame ledger. A retrospective replay, user pick
    // or an unverified kickoff must never be stored as a pregame forecast.
    function archiveBaseline(result, calendar, now=Date.now()) {
        const storage = App.AccountStorage, s = result?.snapshot, nfl=calendar?.nfl;
        const week = s?.throughWeek + 1, owner=storage?.owner?.();
        if (!owner || !result?.available || result.skipped || !s?.version || !s.modelVersion ||
            !s.leagueId || s.provider!=='sleeper' || !s.picks || Object.keys(s.picks).length ||
            !Number.isInteger(week) || week < 1 || week>18 || !Number.isFinite(now) || now<=0 ||
            !calendar?.fixturesVerified || calendar.provisional || !Number.isFinite(calendar.firstKickoff) || now >= calendar.firstKickoff ||
            !Number.isFinite(calendar.checkedAt) || calendar.checkedAt>now || now-calendar.checkedAt>120000 ||
            nfl?.season_type!=='regular' || String(nfl.season)!==s.season || Number(nfl.display_week||nfl.week)!==week) return false;
        const key = ['playoff-forecast',s.provider,s.leagueId,s.season,week,s.modelVersion].join(':');
        try {
            const entries = storage.get(key,[]);
            if (storage.owner()!==owner || !Array.isArray(entries) || entries.some(x=>x.version===s.version)) return false;
            const {version,modelVersion,ruleSource,ruleRevision,seed,sims,ownershipRevision,scoringRevision,schedule,bracket}=s;
            const rows=result.rows.map(({id,playoffPct,byePct,titlePct,seedPcts})=>({id,playoffPct,byePct,titlePct,seedPcts}));
            const games=result.games.filter(g=>g.week===week).map(({a,b,winPctA})=>({a,b,winPctA}));
            // Device times are diagnostics only. The public scorecard consumes
            // independently receipted records from explicit saves instead.
            return storage.set(key,[...entries,{source:'device',version,modelVersion,week,ruleSource,ruleRevision,seed,sims,ownershipRevision,
                scoringRevision,schedule,bracket,recordedAt:now,firstKickoff:calendar.firstKickoff,rows,games}])===true;
        } catch (_) { return false; }
    }

    // All management surfaces enter here. Historical editions never call this
    // live loader. They supply their own frozen calendar and ledger to forecast.
    async function load({league,myRosterId,seasonOver=false,signal,force=false}) {
        const startRevision=revision(league);
        const st=league?.settings || {};
        const lastReg=Number(st.playoff_week_start)-1;
        const curWk=App.LeagueLiveScores.currentWeek(league);
        const ended=seasonOver || league.status==='complete' || curWk>lastReg;
        const through=ended ? lastReg : curWk-1;
        const bylaw=root.WrWireBylaws, calendarService=root.WrWireCalendar;
        const [ledger, rules, calendar, futurePairs] = await Promise.all([
            App.Luck.build({league,throughWeek:through,signal,force}),
            ended ? null : bylaw?.loadState?.(league,signal),
            ended ? null : calendarService?.load?.({signal,force}).catch(()=>null),
            ended ? null : fetchFuturePairs({league,fromWeek:curWk,toWeek:lastReg,signal})
        ]);
        const playedWeeks=ledger.weeks.length;
        const held = reason=>({ledger,playedWeeks,curWk,lastReg,sim:null,reason,forecastHold:reason});
        if (signal?.aborted || revision(league)!==startRevision) return held('League inputs changed.');
        // Regrade saved pregame versions against posted results. Only consult
        // the official postseason bracket if this account has a baseline.
        let accuracy = App.PlayoffAccuracy?.evaluate({league,ledger,throughWeek:through});
        if (ended && accuracy?.baselines && root.WrWirePlayoffs?.load) {
            const bracket=await root.WrWirePlayoffs.load({league,signal,force}).catch(()=>null);
            if (signal?.aborted || revision(league)!==startRevision) return held('League inputs changed.');
            accuracy=App.PlayoffAccuracy.evaluate({league,ledger,throughWeek:through,bracket});
        }
        if (ended) return {...held('The regular season has ended.'),ended:true,accuracy};
        const ruleHold=bylaw?.forecastHold?.(league,rules) ?? 'League rules unavailable.';
        if (ruleHold) return held(ruleHold);
        if (!calendar || !calendarService?.period || String(calendar.nfl?.season)!==String(league.season) ||
            calendar.nfl?.season_type!=='regular') return held('The season calendar is unverified.');
        const period=calendarService.period(league,calendar);
        if (period.end!==through || period.week!==curWk || period.forecastHold || period.provisional ||
            st.last_scored_leg!==through) return held('Waiting for posted league results.');
        if (!ledger.complete) return held(ledger.reason || 'The score history is incomplete.');
        if (playedWeeks<2) return held('Two completed weeks are needed.');
        const sim=forecast({league,ledger,throughWeek:through,futurePairs,myRosterId,ruleRevision:rules.revision});
        if (!sim.available) return held(sim.reason);
        archiveBaseline(sim,calendar);
        return {sim,ledger,playedWeeks,curWk,lastReg,accuracy,forecastHold:'',reason:''};
    }

    // ── Playoff-weeks SOS ────────────────────────────────────────────
    const TAG = rank => rank == null ? null : rank >= 22 ? 'EASY' : rank <= 11 ? 'HARD' : 'NEUT';
    function playoffSos(opts) {
        const starters = (opts && opts.starters) || [];   // [{pid, pos, team}]
        const weeks = (opts && opts.weeks) || [];
        const ranks = App.SOS && App.SOS.defenseRankings;
        const ctx = App.WeeklyProj && App.WeeklyProj._ctx && App.WeeklyProj._ctx.byTeamWeek;
        const sched = App.SOS && App.SOS.schedule;
        if (!ranks || !weeks.length) return null;

        const oppOf = (team, week) => {
            const T = String(team || '').toUpperCase();
            const c = ctx && ctx[T + '|' + week];
            if (c && c.opp) return String(c.opp).toUpperCase();
            return (sched && sched[week] && sched[week][T]) ? String(sched[week][T]).toUpperCase() : null;
        };

        const POS = ['QB', 'RB', 'WR', 'TE'];
        const weekRows = [];
        const posAgg = {}; POS.forEach(p => { posAgg[p] = { sum: 0, n: 0 }; });
        let have = 0, want = 0;

        for (const w of weeks) {
            const byPos = {};
            for (const p of POS) {
                const mine = starters.filter(s => s.pos === p && s.team);
                if (!mine.length) continue;
                want++;
                // Aggregate across my starters at this position (they may be on
                // different NFL teams) — average the opponent rank.
                let sum = 0, n = 0, sampleTeam = null, sampleOpp = null;
                for (const s of mine) {
                    const opp = oppOf(s.team, w);
                    const rank = opp && ranks[opp] && ranks[opp]['vs' + p];
                    if (rank > 0) { sum += rank; n++; sampleTeam = s.team; sampleOpp = opp; }
                }
                if (!n) continue;
                have++;
                const avg = sum / n;
                byPos[p] = { team: sampleTeam, opp: sampleOpp, rank: Math.round(avg), tag: TAG(avg) };
                posAgg[p].sum += avg; posAgg[p].n++;
            }
            weekRows.push({ week: w, byPos });
        }

        const byPos = {};
        POS.forEach(p => {
            if (posAgg[p].n) {
                const avg = posAgg[p].sum / posAgg[p].n;
                byPos[p] = { avgRank: Math.round(avg), tag: TAG(avg) };
            }
        });
        return { byPos, weeks: weekRows, coverage: want ? have / want : 0 };
    }

    App.PlayoffOdds = App.PlayoffOdds || { fetchFuturePairs, fitDists, scoreDifferences, finalStandings, forecast, simulate, matchup, conditional, outlook, standings, fullSchedule, remainingSchedule, formatPct, playoffSos, rng, VERSION, TRIALS, load, revision, useRevision, archiveBaseline };
    /* global module */
    if (typeof module !== 'undefined' && module.exports) module.exports = App.PlayoffOdds;
})(typeof window !== 'undefined' ? window : globalThis);
