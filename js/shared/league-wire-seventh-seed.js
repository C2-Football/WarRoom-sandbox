// Commissioner-confirmed Psycho League rule. Season IDs prevent an unrelated
// league or an older edition from inheriting the seven-team format by name.
(function (root) {
    'use strict';
    const season2026 = '1312100327931019264';
    const seasons = { '1180557728257867776': 2025, [season2026]: 2026 };
    function applies(league, priorSeasons = []) {
        const known = seasons[league?.league_id || league?.id], year = Number(league?.season);
        if (known) return known === year;
        if (!(year > 2026)) return false;
        const renewed = season => Number(season.season) > 2026 && String(season.previous_league_id) === season2026;
        return renewed(league) || !!root.WrWireFeatures?.linkedHistory?.(league, priorSeasons).some(renewed);
    }
    const qualification = 'Four division winners qualify. Three wildcards follow by record.';
    const tiebreakers = ['Head to head matchup', 'Total points scored', 'Efficiency', 'Total points possible'];
    const incompleteSchedule = 'When the tied teams have not all played one another equally, start with total points scored.';
    const rule = qualification + ' Break ties by ' + tiebreakers.slice(0, 3).join(', ').toLowerCase() + ', then ' + tiebreakers[3].toLowerCase() + '. ' + incompleteSchedule;
    const source = 'Psycho League bylaws §5 and the commissioner-confirmed seventh seed';
    const credits = team => team.wins * 2 + team.ties;
    const record = team => [team.wins, team.losses, ...(team.ties ? [team.ties] : [])].join('–');
    const format = cents => (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const key = (a, b) => [String(a), String(b)].sort().join(':');

    function tieCriteria(teams, series, describe) {
        const evidence = [];
        const h2h = new Map(teams.map(t => [t.id, 0]));
        const counts = [];
        for (let i = 0; i < teams.length; i++) {
            for (const b of teams.slice(i + 1)) {
                const a = teams[i], games = series.get(key(a.id, b.id)) || [];
                let wins = 0, losses = 0, ties = 0;
                for (const game of games) {
                    if (game.winner === null) ties++;
                    else if (game.winner === a.id) wins++;
                    else losses++;
                }
                h2h.set(a.id, h2h.get(a.id) + wins * 2 + ties);
                h2h.set(b.id, h2h.get(b.id) + losses * 2 + ties);
                counts.push(games.length);
                if (describe) evidence.push(a.name + ' vs. ' + b.name + ' · ' + (games.length ? [wins, losses, ...(ties ? [ties] : [])].join('–') + ' (Wk ' + games.map(g => g.week).join(', ') + ')' : 'no meeting'));
            }
        }
        const comparable = counts[0] > 0 && counts.every(n => n === counts[0]);
        const skipReason = comparable ? '' : counts.some(n => n > 0) ? 'The head-to-head schedules are uneven, so the comparison starts with total points scored.' : 'These teams have no head-to-head meeting, so the comparison starts with total points scored.';
        // Advance only the teams still level at the relevant place.
        const criteria = [
            ...(comparable ? [[tiebreakers[0].toLowerCase(), t => h2h.get(t.id)]] : []),
            [tiebreakers[1].toLowerCase(), t => t.pf],
            [tiebreakers[2].toLowerCase(), t => t.possible > 0 ? t.pf / t.possible : null],
            [tiebreakers[3].toLowerCase(), t => t.possible],
        ];
        return { criteria, skipReason, evidence };
    }

    // Use the same mini-league for every position in a tied group. Removing
    // the winner and restarting head-to-head could reverse the remaining seeds.
    function rankTied(teams, series) {
        if (teams.length < 2) return [teams];
        const { criteria } = tieCriteria(teams, series, false);
        function split(group, index) {
            if (group.length <= 1 || index === criteria.length) return [group];
            const value = criteria[index][1];
            if (group.some(t => value(t) == null)) return [group];
            const bands = new Map();
            for (const t of group) {
                const score = value(t);
                if (!bands.has(score)) bands.set(score, []);
                bands.get(score).push(t);
            }
            return [...bands.keys()].sort((a, b) => b - a).flatMap(score => split(bands.get(score), index + 1));
        }
        return split(teams, 0);
    }

    // A tie elsewhere in the field (for example, for the first-round bye)
    // cannot block the seventh seed.
    function decide(teams, slot, series) {
        if (teams.length === 1) return { team: teams[0], criterion: 'record', evidence: [] };
        const { criteria, skipReason, evidence } = tieCriteria(teams, series, true);
        let group = teams.slice();
        for (const [criterion, value] of criteria) {
            if (group.some(t => value(t) == null)) return { evidence, skipReason, reason: 'The next tiebreaker is ' + criterion + '. Verified possible points for this week are missing.' };
            group.sort((a, b) => value(b) - value(a));
            const cutoff = value(group[slot]);
            const challenger = criterion === 'total points scored' ? group[slot + 1] : null;
            slot -= group.filter(t => value(t) > cutoff).length;
            group = group.filter(t => value(t) === cutoff);
            if (group.length === 1) return { team: group[0], criterion, evidence, skipReason, challenger };
        }
        return { evidence, skipReason, reason: 'All applicable tiebreakers are level.' };
    }

    // Exact final-week paths only exist here when six teams, including a leader
    // in every division, will finish above this group whatever their results.
    function finalWeekPaths(teams, candidates, leaders, score, series) {
        const above = teams.filter(t => credits(t) > score);
        if (candidates.length < 2 || above.length !== 6 || above.some(t => credits(t) <= score + 2) ||
            leaders.some(group => credits(group[0]) <= score + 2) || candidates.some(t => record(t) !== record(candidates[0]))) return null;
        const first = candidates[0];
        const win = record({ ...first, wins: first.wins + 1 });
        const loss = record({ ...first, losses: first.losses + 1 });
        const chasing = teams.filter(t => credits(t) < score && record({ ...t, wins: t.wins + 1 }) === loss);
        const paths = ['If one contender wins and the others lose, the winner takes seventh at ' + win + '.'];
        const group = candidates.length === 2 ? 'both' : candidates.length === 3 ? 'all three' : 'all ' + candidates.length;
        const tied = decide(candidates, 0, series);
        if (tied.skipReason) paths.push('If ' + group + ' win, their final points totals are the first tiebreaker available at ' + win + '.');
        else if (tied.criterion === tiebreakers[0].toLowerCase()) paths.push('If ' + group + ' win, ' + tied.team.name + ' takes seventh on head-to-head.');
        if (chasing.length) paths.push('If ' + group + ' lose, ' + chasing.map(t => t.name + ' (' + record(t) + ')').join(', ') + ' can reach ' + loss + ' with a win.');
        const twoWinners = [];
        if (candidates.length === 3) candidates.forEach((a, i) => candidates.slice(i + 1).forEach(b => {
            const games = series.get(key(a.id, b.id)) || [];
            const result = decide([a, b], 0, series);
            const outcome = result.criterion === tiebreakers[0].toLowerCase()
                ? result.team.name + ' takes seventh on head-to-head (' + (games.length === 1 ? 'Week ' : 'Weeks ') + games.map(g => g.week).join(', ') + ').'
                : (games.length ? 'Their season series is level.' : 'They have no head-to-head meeting.') + ' Total points scored comes next.';
            twoWinners.push({ names: a.name + ' and ' + b.name, outcome });
        }));
        return { paths, twoWinners };
    }

    function build({ league, table, weeks, start, end, completedThrough, nameFor, priorSeasons }) {
        if (!applies(league, priorSeasons)) return null;
        const pending = why => ({ text: 'Seventh seed awaits verified standings', body: why, rosterIds: [], related: [{ label: source, text: rule }] });
        const settings = league.settings || {};
        if (Number(settings.divisions) !== 4 || Number(settings.playoff_teams) !== 7 || Number(settings.league_average_match || 0) !== 0) return pending('The connected format differs from the confirmed four-division, seven-team rule.');
        if (completedThrough < start || completedThrough !== end) return pending('Complete regular-season scores are needed for the seventh-seed comparison.');
        const rosters = new Map((league.rosters || []).map(r => [String(r.roster_id), r]));
        const divisions = new Map(), teams = [], series = new Map(), weekly = new Map(weeks.map(w => [Number(w.week), w.rows]));
        if (!table.length || rosters.size !== table.length || (league.rosters || []).length !== rosters.size) return pending('The roster list and standings must cover the same teams.');
        for (const row of table) {
            const id = String(row.rid), roster = rosters.get(id), stats = roster?.settings;
            const division = stats?.division ?? roster?.division;
            if (![1, 2, 3, 4].includes(Number(division)) || !Number.isFinite(row.pf) ||
                ![row.wins, row.losses, row.ties].every(v => Number.isInteger(v) && v >= 0) ||
                row.wins + row.losses + row.ties !== end - start + 1) return pending('Every team needs a division and a complete regular-season record.');
            const team = { id, name: nameFor(row.rid), wins: row.wins, losses: row.losses, ties: row.ties, ...root.WrWireStories.standingTotals(league, row, roster, end) };
            teams.push(team);
            if (!divisions.has(String(division))) divisions.set(String(division), []);
            divisions.get(String(division)).push(team);
        }
        if (divisions.size !== 4) return pending('All four division assignments are needed to identify the wildcard pool.');
        for (let week = start; week <= end; week++) {
            const pairs = root.WrWireStories.inspect(weekly.get(week), league);
            if (!pairs || pairs.length * 2 !== teams.length) return pending('Some head-to-head results are missing through Week ' + end + '.');
            for (const [a, b] of pairs) {
                const pa = root.App.LeagueLiveScores.rosterPoints(a), pb = root.App.LeagueLiveScores.rosterPoints(b);
                const pair = key(a.roster_id, b.roster_id);
                if (!series.has(pair)) series.set(pair, []);
                series.get(pair).push({ week, winner: pa === pb ? null : String(pa > pb ? a.roster_id : b.roster_id) });
            }
        }
        const leaders = Array.from(divisions.values(), division => {
            const best = Math.max(...division.map(credits));
            return division.filter(t => credits(t) === best);
        });
        let slot = 2; // Third wildcard, after the four division winners.
        for (const score of [...new Set(teams.map(credits))].sort((a, b) => b - a)) {
            const atRecord = teams.filter(t => credits(t) === score);
            const divisionRaces = leaders.filter(group => credits(group[0]) === score);
            const wildcardCount = atRecord.length - divisionRaces.length;
            if (slot >= wildcardCount) { slot -= wildcardCount; continue; }
            const divisionWinners = new Set();
            const evidence = [];
            let blocked = '';
            for (const group of divisionRaces) {
                const result = decide(group, 0, series);
                if (result.team) divisionWinners.add(result.team.id);
                else { blocked = 'A division winner at this record is unresolved. ' + result.reason; evidence.push(...result.evidence); }
            }
            const candidates = atRecord.filter(t => !divisionWinners.has(t.id));
            const result = blocked ? { evidence, reason: blocked } : decide(candidates, slot, series);
            const team = result.team;
            const comparison = candidates.map(t => ({ id: t.id, name: t.name, record: record(t), pf: format(t.pf),
                efficiency: t.possible > 0 ? (100 * t.pf / t.possible).toFixed(2) + '%' : null, possible: t.possible != null ? format(t.possible) : null }));
            const values = comparison.map(t => t.name + ' · ' + t.record + ' · ' + t.pf + ' points' +
                (t.possible != null ? ' · ' + (t.efficiency || '—') + ' efficiency · ' + t.possible + ' possible' : ' · possible points unavailable for this week'));
            const related = [{ label: 'Wildcard candidates through Week ' + end, text: values.join('\n\n') }];
            if (result.evidence.length) related.push({ label: 'Head-to-head in the tied group', text: result.evidence.join('\n\n') });
            related.push({ label: 'Scoring evidence', text: 'Points scored use Sleeper’s standings when they cover this edition, including official scoring corrections. Earlier weeks use completed matchup scores. Lineup efficiency is points scored divided by possible points for the same period.' });
            related.push({ label: source, text: rule });
            const names = candidates.map(t => t.name).join(', ');
            let body;
            if (team) {
                body = 'Through Week ' + end + ', ' + team.name + ' holds the third wildcard at ' + record(team) + '.';
                if (candidates.length === 1) body += ' The standings separate this place by record.';
                else if (candidates.length === 2 && slot === 1) body += ' ' + candidates.find(t => t !== team).name + ' takes the higher wildcard on ' + result.criterion + ', leaving ' + team.name + ' seventh.';
                else if (result.challenger) {
                    body += ' With ' + format(team.pf) + ' points, ' + team.name + ' is ' + format(team.pf - result.challenger.pf) + ' ahead of ' + result.challenger.name + ' (' + format(result.challenger.pf) + ').';
                    if (result.skipReason && candidates.length === 3 && slot === 0) {
                        const third = candidates.find(t => t !== team && t !== result.challenger);
                        body += ' ' + third.name + ' trails by ' + format(team.pf - third.pf) + '.';
                    }
                }
                else if (result.criterion === 'total points scored') body += ' ' + team.name + ' takes the spot with ' + format(team.pf) + ' points scored.';
                else body += ' The deciding criterion for this place is ' + result.criterion + '.';
            } else {
                body = 'Through Week ' + end + ', the seventh-seed comparison includes ' + names + ' at ' + record(candidates[0]) + '. ' + result.reason;
            }
            if (result.skipReason) body += ' ' + result.skipReason;
            return {
                text: result.challenger ? team.name + ' leads the seventh-seed race by ' + format(team.pf - result.challenger.pf) + ' points' : team ? team.name + ' holds the seventh-seed position' : 'Seventh seed needs a commissioner ruling',
                body,
                rosterIds: candidates.map(t => t.id), related, comparison, winnerId: team?.id || null, criterion: result.criterion || null,
                finalWeek: !blocked && end + 2 === Number(settings.playoff_week_start) ? finalWeekPaths(teams, candidates, leaders, score, series) : null,
            };
        }
        return pending('Three eligible wildcards are needed after the four division winners.');
    }
    const App = root.App = root.App || {};
    App.PsychoSeeding = root.WrWireSeventhSeed = { applies, qualification, tiebreakers, incompleteSchedule, rule, source, pairKey: key, rankTied, build };
})(typeof window !== 'undefined' ? window : globalThis);
