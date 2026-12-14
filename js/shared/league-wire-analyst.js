// An opinion desk with receipts: judgments are separate from measured facts.
(function (root) {
    'use strict';
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const explicit = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key) && finite(object[key]);
    const id = value => String(value);
    const fmt = value => Number(value).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    const hash = value => { let result = 0; for (const char of value) result = (result * 31 + char.charCodeAt(0)) >>> 0; return result; };
    const source = (league, suffix, label) => [{ label, url: `https://api.sleeper.app/v1/league/${encodeURIComponent(league.league_id || league.id)}${suffix ? '/' + suffix : ''}` }];
    const slots = { QB: ['QB'], RB: ['RB'], WR: ['WR'], TE: ['TE'], K: ['K'], DEF: ['DEF'], FLEX: ['RB', 'WR', 'TE'], SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'], REC_FLEX: ['WR', 'TE'], WRRB_FLEX: ['WR', 'RB'], DL: ['DL', 'DE', 'DT'], LB: ['LB'], DB: ['DB', 'CB', 'S'], IDP_FLEX: ['DL', 'DE', 'DT', 'LB', 'DB', 'CB', 'S'] };
    const inactiveSlots = new Set(['BN', 'IR', 'TAXI']);
    const statPoints = row => finite(row?.custom_points) ? row.custom_points : finite(row?.points) ? row.points : null;
    const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
    function sourceKey(league, players = {}) {
        if (!league) return '';
        const rosters = (league.rosters || []).map(roster => ({ roster_id: roster.roster_id, owner_id: roster.owner_id,
            players: Array.isArray(roster.players) ? roster.players.map(id).sort() : null, reserve: Array.isArray(roster.reserve) ? roster.reserve.map(id).sort() : roster.reserve, taxi: Array.isArray(roster.taxi) ? roster.taxi.map(id).sort() : roster.taxi,
        })).sort((a, b) => id(a.roster_id).localeCompare(id(b.roster_id)));
        const owned = [...new Set(rosters.flatMap(roster => roster.players || []))].sort();
        const users = (league.users || []).map(user => ({ user_id: user.user_id, display_name: user.display_name, username: user.username, team_name: user.metadata?.team_name })).sort((a, b) => id(a.user_id).localeCompare(id(b.user_id)));
        return JSON.stringify(stable({ league_id: league.league_id || league.id, season: league.season, platform: league.platform, type: league.type, skin: league.leagueSkin?.type,
            sport: league.sport, total_rosters: league.total_rosters, scoring: league.scoring_settings, settings: league.settings, positions: Array.isArray(league.roster_positions) ? league.roster_positions.slice().sort() : null, rosters, users,
            playerPositions: owned.map(pid => ({ pid, position: players[pid]?.position, fantasy_positions: Array.isArray(players[pid]?.fantasy_positions) ? players[pid].fantasy_positions.slice().sort() : null })),
        }));
    }

    function completed(league, weeks, throughWeek, edition) {
        const start = Math.max(1, Number(league.settings?.start_week) || 1);
        const last = Math.min(18, (Number(league.settings?.playoff_week_start) || 19) - 1);
        if (throughWeek < start || throughWeek > last || edition?.completedThrough !== throughWeek) return [];
        const ids = (league.rosters || []).map(roster => id(roster.roster_id));
        if (ids.length < 4 || new Set(ids).size !== ids.length) return [];
        const verified = [];
        for (let week = start; week <= throughWeek; week++) {
            const matches = weeks.filter(entry => Number(entry?.week) === week), rows = matches[0]?.rows;
            if (matches.length !== 1 || !Array.isArray(rows) || rows.length !== ids.length || new Set(rows.map(row => id(row?.roster_id))).size !== ids.length
                || rows.some(row => !ids.includes(id(row?.roster_id)) || statPoints(row) === null || row.matchup_id == null)) return [];
            const groups = new Map();
            rows.forEach(row => { const key = id(row.matchup_id); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(row); });
            if ([...groups.values()].some(pair => pair.length !== 2)) return [];
            verified.push({ week, rows, pairs: [...groups.values()] });
        }
        return verified;
    }

    function build({ league, weeks = [], edition, throughWeek = 0, players = {}, nameFor, priorSeasons = [], rosterScope } = {}) {
        const coverage = [], stories = [];
        const empty = note => ({ stories: [], weeklyOpinion: null, coverage: [note] });
        if (!league || !(league.league_id || league.id) || !/^\d{4}$/.test(id(league.season))) return empty('A season-specific league is needed before the analyst can weigh in.');
        if (root.App?.Chopped?.isChopped?.(league) || league.type === 'chopped' || league.leagueSkin?.type === 'chopped'
            || league.sport && league.sport !== 'nfl' || league.platform && league.platform !== 'sleeper') return empty('The analyst does not yet cover this league format.');
        if (!Number.isInteger(throughWeek) || throughWeek < 0 || throughWeek > 18) return empty('Choose an edition with a verified week boundary.');
        const season = id(league.season), settings = league.settings || {}, scoring = league.scoring_settings || {}, people = new Map();
        const person = rid => {
            if (!people.has(id(rid))) {
                const identity = root.WrWireIdentity?.resolve(league, rid, { priorSeasons, teamName: nameFor?.(rid) });
                people.set(id(rid), { ...(identity || { ownerId: null, ownerName: null, ownerKnown: false, teamName: nameFor?.(rid) || `Team ${rid}` }), rosterId: rid, season });
            }
            return people.get(id(rid));
        };
        const subject = rid => person(rid).ownerName || person(rid).teamName;
        const verified = completed(league, weeks, throughWeek, edition);
        const add = (type, desk, text, body, rosterIds = [], related = [], sources = source(league, '', `${season} league rules`)) => {
            const seasonal = ['format','scoring'].includes(desk) && (type !== 'median' || !verified.length);
            stories.push({ seasonal, id: `analyst:${league.league_id || league.id}:${season}:${seasonal ? 'season' : throughWeek}:${type}:${rosterIds.join(':')}`, kind: 'story', feature: true, analyst: true, opinion: true,
                category: 'The Analyst · opinion', featureType: `analyst-${type}`, desk, label: `${season}${throughWeek && !seasonal ? ' · WK ' + throughWeek : ''} · OPINION`, week: seasonal ? null : throughWeek, season,
                text, body, rosterIds, participants: rosterIds.map(person), weight: 32, sources, related });
        };
        const componentScope = { label: 'Scoring scope', text: 'Base rates only. Yardage, positional premiums and bonuses can change the final score.' };

        // These named, linear multipliers are supported by Sleeper's existing
        // calculator. Do not use that calculator's missing-setting defaults or
        // treat unmodelled bonus rules as zero in a hypothetical total.
        if (explicit(scoring, 'rec') && explicit(scoring, 'rush_yd') && scoring.rush_yd > 0) {
            const catchPoints = scoring.rec, tenYards = scoring.rush_yd * 10;
            const equivalents = catchPoints > 0 ? catchPoints / scoring.rush_yd : 0;
            const headline = catchPoints === 0 ? 'Give me the goal-line back in a zero-PPR league' : catchPoints < 0 ? 'The case for dropping the catch penalty' :
                `One catch is worth ${fmt(equivalents)} rushing yards`;
            const comparison = catchPoints > 0 ? `I’d give the receiving back the edge in a close call. Four catches put ${fmt(4*catchPoints)} points on the board even if they gain no ground.` :
                catchPoints === 0 ? 'Between two backs with similar workloads, I’d take the one getting goal-line carries over the checkdown option.' :
                'I’d set the reception rate to zero. A completion for no gain should leave the receiver even.';
            add('receptions', 'scoring', headline, `A catch is worth ${fmt(catchPoints)} points before receiving yards or bonuses. Ten rushing yards are worth ${fmt(tenYards)}.\n\n${comparison}`, [], [componentScope]);
        }
        if (explicit(scoring, 'pass_td') && explicit(scoring, 'pass_int') && scoring.pass_td > 0) {
            const td = scoring.pass_td, interception = scoring.pass_int;
            const headline = interception > 0 ? 'The base interception rule rewards a pick' : interception === 0 ? 'A free pass on interceptions' :
                -interception >= td ? 'One pick can wipe out a passing touchdown' :
                Number.isInteger(td / -interception) ? `It takes ${td / -interception} interceptions to erase a passing touchdown` :
                `One interception costs ${fmt(-interception / td * 100)}% of a passing touchdown`;
            const penalty = explicit(scoring,'pass_int_td') && scoring.pass_int_td !== 0 ?
                ` A pick-six changes that to ${fmt(td + interception + scoring.pass_int_td)} points.` : '';
            const risk = interception >= 0 ? 'I’d review that rate before the next vote. The base rule gives a quarterback no reason to protect the ball.' :
                -interception >= td ? 'At that price, I’d take the more careful passer in a close start.' :
                td / -interception >= 3 ? 'I’d take a high-volume passer with a turnover problem over a safer option who rarely throws near the goal line.' :
                'I’d want a clear edge in touchdown chances before starting the riskier passer.';
            add('quarterback-risk', 'scoring', headline, `One ${fmt(td)}-point passing touchdown and one interception would leave ${fmt(td + interception)} points from those two rules.${penalty}\n\n${risk}`, [], [componentScope]);
        }
        if (explicit(scoring, 'fgm_yds') && scoring.fgm_yds > 0 && league.roster_positions?.includes('K')) {
            const rate = scoring.fgm_yds;
            const other = Object.entries(scoring).filter(([k,v])=>/^fgm(?:_|$)/.test(k) && k!=='fgm_yds' && finite(v) && v!==0);
            add('kicking-distance', 'scoring', 'Why I’d keep scoring field goals by the yard',
                `A 35-yard field goal earns ${fmt(35 * rate)} points from distance. A 55-yarder earns ${fmt(55 * rate)}. The extra 20 yards are worth ${fmt(20 * rate)} points.${other.length ? ' Other made-kick bonuses are separate.' : ''}\n\nA kick from 49 yards gets within ${fmt(rate)} of one from 50. A whole point for crossing that line would put too much weight on the spot.`, [], [{ label:'Distance rate',text:`${fmt(rate)} points per yard on made kicks.` }]);
        }
        if (!stories.some(story => story.desk === 'scoring')) coverage.push('Scoring opinions need explicit, supported scoring rates; missing values are not treated as zero.');

        const positions = league.roster_positions;
        const validSlots = Array.isArray(positions) && positions.length > 0 && positions.every(position => slots[position] || inactiveSlots.has(position));
        const starters = validSlots ? positions.filter(position => !inactiveSlots.has(position)) : [];
        const count = position => validSlots ? positions.filter(value => value === position).length : 0;
        const teamIds = (league.rosters || []).map(roster => id(roster.roster_id));
        const teams = teamIds.length > 0 && new Set(teamIds).size === teamIds.length ? teamIds.length : explicit(league, 'total_rosters') && Number.isInteger(league.total_rosters) && league.total_rosters > 0 ? league.total_rosters : 0;
        if (validSlots && starters.length && teams && count('SUPER_FLEX')) {
            const qb = count('QB'), superflex = count('SUPER_FLEX');
            add('superflex', 'format', 'Quarterback depth matters more in superflex', `Each team has ${qb} dedicated QB ${qb === 1 ? 'slot' : 'slots'} and ${superflex} superflex ${superflex === 1 ? 'slot' : 'slots'}. Across ${teams} teams, that allows up to ${teams * (qb + superflex)} quarterback starts in a week.\n\nI’d hold a spare quarterback through the first round of byes. Those extra QB starts are a choice, so a strong RB, WR or TE can cover a gap.`, [], [{ label: 'Lineup capacity', text: 'This counts configured slots, not available NFL starters, projected points or a requirement to use a quarterback in superflex.' }]);
        }
        if (validSlots && starters.length && (count('BN') >= starters.length || count('BN') <= starters.length / 2)) {
            const bench = count('BN'), deep = bench >= starters.length;
            const extras = ['reserve_slots', 'taxi_slots'].filter(key => explicit(settings, key) && Number.isInteger(settings[key]) && settings[key] > 0).map(key => `${settings[key]} ${key === 'reserve_slots' ? 'reserve' : 'taxi'} slots`).join(' and ');
            add('bench', 'format', deep ? 'A deep bench leaves room to be patient' : bench === 0 ? 'No bench means every roster spot matters' : `How I’d use ${bench===1 ? 'the only bench spot' : 'the last of '+bench+' bench spots'}`, `This league starts ${starters.length} players and allows ${bench} bench ${bench === 1 ? 'slot' : 'slots'} per team${extras ? `, plus ${extras}` : ''}.\n\n${deep ? 'I’d reserve a spot for a developmental player whose path to a starting job depends on a contract expiring.' : bench === 0 ? 'Check the week’s byes before making a claim. An inactive starter costs a scoring slot unless you can move him.' : 'I’d keep a player eligible at two positions. A single roster spot can then cover two different bye weeks.'}`);
        }
        if (!validSlots) coverage.push('Lineup and roster-depth opinions wait for a complete, recognized roster-position setup.');

        if (explicit(settings, 'league_average_match') && settings.league_average_match === 1) {
            let rescues = 0;
            const splits = [];
            verified.forEach(entry => {
                const scores = entry.rows.map(statPoints).sort((a, b) => a - b), middle = scores.length / 2, median = (scores[Math.floor(middle)] + scores[Math.ceil(middle) - 1]) / 2;
                entry.pairs.forEach(pair => pair.forEach((row, index) => {
                    if (statPoints(row) < statPoints(pair[1 - index]) && statPoints(row) > median) {
                        rescues++;
                        if (entry.week === throughWeek) splits.push(row);
                    }
                }));
            });
            const split = splits.sort((a,b) => statPoints(b)-statPoints(a) || id(a.roster_id).localeCompare(id(b.roster_id)))[0];
            const peers = verified.at(-1)?.rows;
            const beaten = split && peers.filter(row=>statPoints(row) < statPoints(split)).length;
            const verdict = split
                ? `I’d keep the median game. With a score above ${beaten} of ${peers.length-1} other teams, ${subject(split.roster_id)} deserved more than a loss.`
                : 'I’d keep the split. The second-highest scorer deserves a win even when facing the highest.';
            if (split || !verified.length) add('median', 'format', split ? `${subject(split.roster_id)} earned a split with ${statPoints(split).toFixed(2)}` : 'The case for keeping the median game',
                `${split ? `${rescues} head-to-head ${rescues === 1 ? 'loss has' : 'losses have'} come with a median win this season.` : 'Each week carries a head-to-head result and a second result against the league median.'}\n\n${verdict}`, split ? [split.roster_id] : [], [{ label: 'Median scope', text: 'Median is the middle score, or the average of the middle two scores. A score strictly above it earns the win counted here; a tie earns half credit.' }], [...source(league, '', `${season} median setting`), ...verified.map(entry => source(league, `matchups/${entry.week}`, `${season} Week ${entry.week} results`)[0])]);
        }

        if (rosterScope === 'current' && validSlots && starters.length) {
            const candidates = [], concentrations = [], incomplete = [];
            for (const roster of league.rosters || []) {
                if (!Array.isArray(roster.players) || !roster.players.length || !Array.isArray(roster.reserve) && roster.reserve != null || !Array.isArray(roster.taxi) && roster.taxi != null) { incomplete.push(roster.roster_id); continue; }
                const excluded = new Set([...(roster.reserve || []), ...(roster.taxi || [])].map(id));
                const active = [...new Set(roster.players.map(id))].filter(pid => !excluded.has(pid));
                const positionSets = active.map(pid => Array.isArray(players[pid]?.fantasy_positions) && players[pid].fantasy_positions.length ? players[pid].fantasy_positions : players[pid]?.position ? [players[pid].position] : []);
                if (positionSets.some(list => !list.length || list.some(position => !Object.values(slots).flat().includes(position)))) { incomplete.push(roster.roster_id); continue; }
                for (const position of ['QB', 'RB', 'WR', 'TE', 'K', 'DEF']) {
                    const required = count(position), inventory = positionSets.filter(list => list.includes(position)).length;
                    if (required > inventory) candidates.push({ rid: roster.roster_id, position, required, inventory, active: active.length, rank: 100 + required - inventory, short: true });
                    else if (required >= 2 && inventory === required) candidates.push({ rid: roster.roster_id, position, required, inventory, active: active.length, rank: 30 + required });
                    const capacity = starters.filter(slot => slots[slot].includes(position)).length;
                    if (capacity > 0 && ['QB', 'RB', 'WR', 'TE'].includes(position) && inventory >= 3 && inventory >= capacity * 1.5 && active.length >= starters.length + 2) concentrations.push({ rid: roster.roster_id, position, inventory, capacity, active: active.length, rank: inventory / capacity });
                }
            }
            candidates.sort((a, b) => b.rank - a.rank || id(a.rid).localeCompare(id(b.rid)) || a.position.localeCompare(b.position));
            if (candidates.length) {
                const entry = candidates[0], label = entry.position === 'DEF' ? `team defense${entry.inventory === 1 ? '' : 's'}` : `${entry.position}${entry.inventory === 1 ? '' : 's'}`;
                add('roster-cover', 'rosters', entry.short ? `${subject(entry.rid)} is short at ${entry.position}` : `${subject(entry.rid)} has little room to spare at ${entry.position}`, `${subject(entry.rid)} has ${entry.inventory} ${label} among ${entry.active} players outside reserve and taxi, with ${entry.required} required ${entry.position} ${entry.required === 1 ? 'slot' : 'slots'} to fill.\n\n${entry.short ? `I’d fill the ${entry.required - entry.inventory} open ${entry.position} ${entry.required - entry.inventory === 1 ? 'slot' : 'slots'} before adding a prospect.` : `One bye would leave a dedicated ${entry.position} slot uncovered.`}`, [entry.rid], [{ label: 'Roster timing and eligibility', text: 'Current roster eligibility only. Injuries and byes can reduce availability.' }], [...source(league, 'rosters', `${season} current roster snapshot`), ...source(league, '', `${season} lineup rules`)]);
            } else if (concentrations.length) {
                concentrations.sort((a, b) => b.rank - a.rank || b.inventory - a.inventory || id(a.rid).localeCompare(id(b.rid)) || a.position.localeCompare(b.position));
                const entry = concentrations[0], flexible = entry.capacity > count(entry.position);
                add('roster-concentration', 'rosters', `${entry.inventory} ${entry.position}s, ${flexible ? 'up to ' : ''}${entry.capacity} ${entry.capacity === 1 ? 'spot' : 'spots'} for ${subject(entry.rid)}`, `At least ${entry.inventory - entry.capacity} of those ${entry.position}s have to sit each week${flexible ? ', even with every compatible flex spot filled' : ''}. I’d shop a reserve for cover elsewhere before adding another ${entry.position}.`, [entry.rid], [{ label: 'What the count establishes', text: 'Current roster excluding reserve and taxi. Eligible slots include flex. Multi-position players can count at more than one position. Trade interest is unverified.' }], [...source(league, 'rosters', `${season} current roster snapshot`), ...source(league, '', `${season} lineup rules`)]);
            }
            if (incomplete.length) coverage.push(`Roster inventory opinions skipped ${incomplete.length} ${incomplete.length === 1 ? 'team with' : 'teams with'} incomplete player or position data.`);
        } else coverage.push('Roster inventory opinions are limited to the current edition with current player-position data.');

        if (verified.length >= 3 && teams >= 6) {
            const results = new Map((league.rosters || []).map(roster => [id(roster.roster_id), { rid: roster.roster_id, wins: 0, losses: 0, ties: 0, ahead: 0, equal: 0, comparisons: 0 }]));
            verified.forEach(entry => {
                entry.pairs.forEach(pair => pair.forEach((row, index) => { const team = results.get(id(row.roster_id)), difference = statPoints(row) - statPoints(pair[1 - index]); team[difference > 0 ? 'wins' : difference < 0 ? 'losses' : 'ties']++; }));
                entry.rows.forEach(row => { const team = results.get(id(row.roster_id)); entry.rows.filter(other => id(other.roster_id) !== id(row.roster_id)).forEach(other => { team.comparisons++; if (statPoints(row) > statPoints(other)) team.ahead++; else if (statPoints(row) === statPoints(other)) team.equal++; }); });
            });
            const comparisons = [...results.values()].map(team => ({ ...team, head: (team.wins + team.ties / 2) / verified.length, all: (team.ahead + team.equal / 2) / team.comparisons }));
            const unlucky = comparisons.filter(team => team.head <= 0.5 && team.all >= 0.65 && team.all - team.head >= 0.2).sort((a, b) => (b.all - b.head) - (a.all - a.head) || id(a.rid).localeCompare(id(b.rid)))[0];
            const fortunate = comparisons.filter(team => team.head >= 2 / 3 && team.all <= 0.45 && team.head - team.all >= 0.2).sort((a, b) => (b.head - b.all) - (a.head - a.all) || id(a.rid).localeCompare(id(b.rid)))[0];
            for (const [team, strong] of [[unlucky, true], [fortunate, false]]) {
                if (!team) continue;
                const record = `${team.wins}–${team.losses}${team.ties ? '–' + team.ties : ''}`;
                add(strong ? 'understated-form' : 'flattering-record', 'form', strong ? `${subject(team.rid)} has played better than ${record} head-to-head` : `A scoring concern for ${subject(team.rid)} at ${record} head-to-head`, `Through Week ${throughWeek}, ${person(team.rid).teamName} finished ahead ${team.ahead} times in ${team.comparisons} comparisons${team.equal ? `, with ${team.equal} ${team.equal === 1 ? 'tie' : 'ties'}` : ''}. That’s ${fmt(team.all * 100)}% all-play${team.equal ? ', counting a tie as half' : ''}.\n\n${strong ? 'I’d wait before trading for immediate help. This lineup has already beaten most of the league in the weekly comparisons.' : 'I’d shop for scoring depth before the next tough matchup. The win rate depends heavily on which opponent turned up.'}`, [team.rid], [{ label: 'A second view of form', text: `All-play compares each score with every other team’s score that week. Head-to-head records exclude median games.` }], verified.map(entry => source(league, `matchups/${entry.week}`, `${season} Week ${entry.week} results`)[0]));
            }
        } else coverage.push('Result-based opinions need at least three complete regular-season weeks from a head-to-head league of six or more teams.');
        const weekly = stories.filter(t=>!t.seasonal);
        const ordered = [...weekly,...stories.filter(t=>t.seasonal)].slice(0, 8), key = `${league.league_id || league.id}:${season}:${throughWeek}`;
        coverage.unshift(`Opinions use the ${season} league rules${verified.length ? ` and verified results through Week ${throughWeek}` : ''}. Historical scoring eras are kept separate.`);
        return { stories: ordered, weeklyOpinion: weekly.length ? weekly[hash(key) % weekly.length] : null, coverage };
    }
    root.WrWireAnalyst = { build, sourceKey };
})(typeof window !== 'undefined' ? window : globalThis);
