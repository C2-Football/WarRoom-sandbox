(function (root) {
    'use strict';
    // Build only from weeks visible in this edition, including archived editions.
    function ledger(league, weeks, through) {
        const start = Number(league.settings?.start_week) || 1;
        const rows = league.rosters.map(r => ({ rosterId: String(r.roster_id), wins: 0, losses: 0, ties: 0, pf: 0, weekly: [] }));
        const byId = new Map(rows.map(row => [row.rosterId, row]));
        for (let week = start; week <= through; week++) {
            const raw = weeks.find(w => Number(w.week) === week)?.rows;
            const pairs = root.WrWireStories.inspect(raw, league);
            if (!pairs || pairs.length * 2 !== rows.length) return null;
            const points = root.App.LeagueLiveScores.rosterPoints;
            const sorted = raw.map(r => points(r)).sort((a,b) => a-b);
            const median = (sorted[Math.floor((sorted.length-1)/2)] + sorted[Math.floor(sorted.length/2)]) / 2;
            for (const pair of pairs) {
                pair.forEach((r,i) => {
                    const t = byId.get(String(r.roster_id)), pts = points(r), opp = points(pair[1-i]);
                    t[pts > opp ? 'wins' : pts < opp ? 'losses' : 'ties']++;
                    t.pf += pts;
                    t.weekly.push({week, pts, median, opponentId: String(pair[1-i].roster_id), opponentPoints: opp});
                });
            }
        }
        return { rows };
    }
    function fullSchedule(pairs, race) {
        const ids = new Set(race.rows.map(r => r.id));
        for (let offset = 1; offset <= race.remainingWeeks; offset++) {
            const games = pairs?.[race.throughWeek + offset];
            if (!Array.isArray(games) || games.some(g => !Array.isArray(g) || g.length !== 2)) return false;
            const entrants = games.flat().map(String);
            if (entrants.length !== ids.size || new Set(entrants).size !== ids.size || entrants.some(id => !ids.has(id))) return false;
        }
        return true;
    }
    function advantage(a, b) {
        if (!a?.weekly.length || !b?.weekly.length) return null;
        let count = 0;
        for (const x of a.weekly) for (const y of b.weekly) count += x.pts > y.pts ? 1 : x.pts === y.pts ? 0.5 : 0;
        return Math.round(100 * count / (a.weekly.length * b.weekly.length));
    }
    const formatPoints = value => value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    function finalMedianRace(race, leader, chaser, opponents) {
        const week = race.throughWeek + 1;
        const wins = t => t.wins + t.ties / 2;
        const cutoff = wins(leader);
        const twoTeamRace = race.supported
            && race.rows.slice(0, race.slots - 1).every(t => wins(t) > cutoff)
            && race.rows.slice(race.slots + 1).every(t => wins(t) + race.decisionsPerWeek < cutoff);
        const pointsLead = Number.isFinite(chaser.pointsFor) && Number.isFinite(leader.pointsFor)
            ? (Math.round(chaser.pointsFor * 100) - Math.round(leader.pointsFor * 100)) / 100 : null;
        const seed = 'the No. ' + race.slots + ' seed';
        const text = 'How ' + chaser.name + (twoTeamRace ? ' can take ' + seed : ' can catch ' + leader.name);
        const body = twoTeamRace
            ? leader.name + ' (' + leader.record + ') can clinch the last playoff spot with a win or tie against either its opponent or the league median. For ' + chaser.name + ' (' + chaser.record + ') to get in, both of these Week ' + week + ' outcomes must happen.'
            : chaser.name + ' (' + chaser.record + ') trails ' + leader.name + ' (' + leader.record + ') by two wins. Both of these Week ' + week + ' outcomes would bring them even in the standings.';
        const challengerOpponent = opponents.get(chaser.id), leaderOpponent = opponents.get(leader.id);
        const steps = [
            chaser.name + ' must ' + (challengerOpponent ? 'beat ' + challengerOpponent.name : 'win its matchup') + ' and finish in the top half of the league in scoring (above the weekly median).',
            leader.name + ' must ' + (leaderOpponent ? 'lose to ' + leaderOpponent.name : 'lose its matchup') + ' and finish in the bottom half in scoring (below the median).',
        ];
        let result = leader.ties === chaser.ties
            ? 'Both teams would finish ' + leader.wins + '–' + chaser.losses + (leader.ties ? '–' + leader.ties : '') + '.'
            : 'That would tie the two teams in the standings.';
        if (!race.supported) {
            result += ' Their playoff positions would then depend on the league’s seeding rules.';
        } else if (pointsLead == null) {
            result += ' Total season points would break the record tie.';
        } else if (pointsLead < 0) {
            result += ' To finish ahead on total points, ' + chaser.name + ' would need to outscore ' + leader.name + ' by more than ' + formatPoints(-pointsLead) + ' in Week ' + week + '.';
        } else {
            result += ' ' + chaser.name + ' would outscore ' + leader.name + ' that week and ' + (pointsLead > 0
                ? 'extend its ' + formatPoints(pointsLead) + '-point lead in season scoring.'
                : 'pull ahead in season scoring.');
            result += twoTeamRace ? ' That tiebreaker would give ' + chaser.name + ' ' + seed + '.'
                : ' Total points would put ' + chaser.name + ' ahead of ' + leader.name + ' in the standings.';
        }
        return { text, body, steps, result };
    }

    function recordRace(race, opponents = new Map()) {
        const leader = race.rows?.[race.slots - 1], chaser = race.rows?.[race.slots];
        if (!leader || !chaser) return null;
        const gap = leader.wins - chaser.wins + (leader.ties - chaser.ties) / 2;
        const finalWeek = race.remainingWeeks === 1, week = race.throughWeek + 1;
        const lastChance = finalWeek && gap === race.decisionsPerWeek;
        if (lastChance && race.decisionsPerWeek === 2) return finalMedianRace(race, leader, chaser, opponents);
        const text = lastChance ? chaser.name + ' can draw level with ' + leader.name + ' in Week ' + week
            : gap === 0 ? leader.name + ' and ' + chaser.name + ' are level on record'
                : leader.name + ' leads ' + chaser.name + ' by ' + gap + (gap === 1 ? ' win' : ' wins');
        let body = 'The overall standings have ' + leader.name + ' (' + leader.record + ') at No. ' + race.slots + ' and ' + chaser.name + ' (' + chaser.record + ') at No. ' + (race.slots + 1) + '.';
        if (lastChance) {
            const finish = leader.ties === chaser.ties ? ' at ' + leader.wins + '–' + chaser.losses + (leader.ties ? '–' + leader.ties : '') : ' on record';
            body += ' A win for ' + chaser.name + ' and a loss for ' + leader.name + ' would leave them level' + finish + '.';
        } else if (race.remainingWeeks && race.decisionsPerWeek === 2) {
            body += ' Each remaining week counts twice, once for the matchup and once against the league median.';
        }
        if (Number.isFinite(leader.pointsFor) && Number.isFinite(chaser.pointsFor) && (gap === 0 || chaser.pointsFor > leader.pointsFor)) {
            const high = leader.pointsFor >= chaser.pointsFor ? leader : chaser;
            const difference = Math.abs(Math.round(leader.pointsFor * 100) - Math.round(chaser.pointsFor * 100)) / 100;
            body += difference ? ' ' + high.name + ' has scored ' + formatPoints(difference) + ' more points this season.' : ' They also have identical season points.';
        }
        return { text, body };
    }

    function nextOpponents(schedule, race) {
        const opponents = new Map();
        if (!race.remainingWeeks || !fullSchedule(schedule, { ...race, remainingWeeks: 1 })) return opponents;
        const teams = new Map(race.rows.map(t => [t.id, t]));
        for (const [a, b] of schedule[race.throughWeek + 1]) {
            opponents.set(String(a), teams.get(String(b)));
            opponents.set(String(b), teams.get(String(a)));
        }
        return opponents;
    }

    function matchupHistory(team, opponent, scores) {
        const season = scores.get(team.id)?.weekly, other = scores.get(opponent.id)?.weekly;
        if (!season?.length || !other?.length) return '';
        const last = season.filter(g => g.opponentId === opponent.id).at(-1);
        if (last) {
            if (last.pts === last.opponentPoints) return 'They tied at ' + formatPoints(last.pts) + ' in Week ' + last.week + '.';
            const winner = last.pts > last.opponentPoints ? team : opponent;
            return winner.name + ' won their last meeting ' + formatPoints(Math.max(last.pts, last.opponentPoints)) + '–' + formatPoints(Math.min(last.pts, last.opponentPoints)) + ' in Week ' + last.week + '.';
        }
        const byWeek = new Map(other.map(g => [g.week, g.pts]));
        const common = season.filter(g => byWeek.has(g.week));
        if (!common.length) return '';
        const better = common.filter(g => g.pts > byWeek.get(g.week)).length;
        const worse = common.filter(g => g.pts < byWeek.get(g.week)).length;
        if (better === worse) return 'Comparing their weekly scores, each finished ahead ' + better + (better === 1 ? ' time.' : ' times.');
        if (common.length === 1) return (better ? team.name : opponent.name) + ' scored more in Week ' + common[0].week + '.';
        return (better > worse ? team.name : opponent.name) + ' posted the higher score in ' + Math.max(better, worse) + ' of ' + common.length + ' completed weeks.';
    }
    function history(league, through, seasons) {
        const comparisons = new Map();
        const elapsed = through - (Number(league.settings?.start_week) || 1);
        for (const past of [...seasons].sort((a,b) => Number(b.league.season) - Number(a.league.season))) {
            const old = past.league;
            if (+old.season >= +league.season || !old.rosters?.length || Number(old.settings?.league_average_match || 0) !== Number(league.settings?.league_average_match || 0)) continue;
            const week = (Number(old.settings?.start_week) || 1) + elapsed;
            if (!(week < Number(old.settings?.playoff_week_start))) continue;
            const snap = ledger(old, past.weeks, week);
            if (!snap) continue;
            const table = snap.rows.map(row => {
                let { wins, losses, ties } = row;
                if (+old.settings.league_average_match === 1) for (const g of row.weekly) {
                    if (g.pts > g.median) wins++; else if (g.pts < g.median) losses++; else ties++;
                }
                return {rid:row.rosterId, wins, losses, ties};
            });
            const prior = root.WrWirePlayoffs.race({league:old, edition:{table, completedThrough:week}});
            for (const row of prior.rows) {
                const owner = old.rosters.find(r => String(r.roster_id) === row.id)?.owner_id;
                if (owner && !comparisons.has(owner)) comparisons.set(owner, { season:old.season, week, ...row });
            }
        }
        return comparisons;
    }
    root.WrWireHunt = { ledger, fullSchedule, advantage, history, formatPoints, recordRace, nextOpponents, matchupHistory };
})(typeof window !== 'undefined' ? window : globalThis);
