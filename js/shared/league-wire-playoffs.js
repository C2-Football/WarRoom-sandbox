// Sleeper owns advancement. Scores are shown only when the round and both
// original matchup rows can be verified; roster numbers are never seed numbers.
(function (root) {
    'use strict';
    const cache = new Map();
    const base = 'https://api.sleeper.app/v1/league/';
    const str = value => String(value);
    const integer = value => value != null && value !== '' && typeof value !== 'boolean' && Number.isInteger(Number(value)) && Number(value) >= 0;
    const rosterId = value => (typeof value === 'number' || typeof value === 'string') && /^\d+$/.test(str(value)) && Number(value) > 0 ? str(value) : null;
    const aborted = signal => { if (signal?.aborted) { const error = new Error('Playoff loading was interrupted.'); error.name = 'AbortError'; throw error; } };
    const score = row => {
        const value = row?.custom_points == null ? row?.points : row.custom_points;
        return typeof value === 'number' && Number.isFinite(value) ? value : null;
    };
    // Each leg must contain precisely this pair. A different matchup ID in
    // the second week is fine, but a substituted opponent is not.
    function scoredLegs(weeks, scores, ids) {
        const legs = [];
        for (const week of weeks) {
            const field = scores.get(week);
            const [a,b] = ids.map(id=>field?.get(id));
            const matchup = rosterId(a?.matchup_id);
            if (!matchup || rosterId(b?.matchup_id)!==matchup ||
                [...field.values()].filter(row=>rosterId(row.matchup_id)===matchup).length!==2) return null;
            const points = [score(a),score(b)];
            if (!points.every(Number.isFinite)) return null;
            legs.push({week,points});
        }
        return {legs,totals:ids.map((_,i)=>legs.reduce((n,leg)=>n+Math.round(1e6*leg.points[i]),0)/1e6)};
    }
    const copy = value => JSON.parse(JSON.stringify(value));
    const roundLabel = (round, count, slots) => round === count ? 'Championship' : round === count - 1 ? 'Semifinals' : slots === 8 && round === 1 ? 'Quarterfinals' : round === 1 ? 'First round' : `Round ${round}`;
    const reference = (game, side) => game[side + '_from'] || (game[side] && typeof game[side] === 'object' ? game[side] : null);
    // Sleeper can publish an unlabeled third game in round two that feeds
    // fifth place. Follow the championship's two winner references rather
    // than game numbers. Re-seeded opponents must come from the bracket.
    function oddField(raw, candidates, final, teams, slots) {
        const sides = ['t1', 't2'];
        const feeders = new Set(sides.map(side => rosterId(reference(final, side)?.w)));
        const placement = new Set(raw.filter(g => Number(g.p) > 1).flatMap(g => sides.map(side => rosterId(reference(g, side)?.w))).filter(Boolean));
        const openers = candidates.filter(g => Number(g.r) === 1);
        const semis = candidates.filter(g => Number(g.r) === 2 && feeders.has(str(g.m)));
        const title = [...openers, ...semis, final];
        if (openers.length !== slots-4 || semis.length !== 2 || title.some(g => placement.has(str(g.m))) ||
            candidates.some(g => !title.includes(g) && !(Number(g.r) === 2 && placement.has(str(g.m))))) return null;
        const entrants = new Set(), byes = new Set();
        for (const round of [openers, semis, [final]]) {
            const assigned = new Set(), used = new Set();
            for (const game of round) {
                const ids = [];
                for (const side of sides) {
                    const direct = rosterId(game[side]), ref = reference(game, side);
                    if (game[side] != null && !direct && typeof game[side] !== 'object') return null;
                    let id = direct;
                    if (ref) {
                        const previous = title.find(g => str(g.m) === rosterId(ref.w) && Number(g.r) + 1 === Number(game.r));
                        if (!previous || ref.l != null || used.has(previous)) return null;
                        used.add(previous);
                        id = rosterId(previous.w);
                        if (direct && direct !== id) return null;
                    } else if (round === openers) {
                        if (!id) return null;
                        entrants.add(id);
                    } else if (round === semis && id) {
                        if (!entrants.has(id)) byes.add(id);
                        else {
                            const previous = openers.find(g => rosterId(g.w) === id);
                            if (!previous || used.has(previous)) return null;
                            used.add(previous);
                        }
                    }
                    if (!id) continue;
                    if (!teams.has(id) || assigned.has(id)) return null;
                    assigned.add(id); ids.push(id);
                }
                if (game.w != null && (ids.length !== 2 || !ids.includes(rosterId(game.w)))) return null;
                if (game.l != null && (game.w == null || !ids.includes(rosterId(game.l)) || str(game.l) === str(game.w))) return null;
            }
        }
        return entrants.size === 2*(slots-4) && byes.size === 8-slots ? title : null;
    }
    const teamName = (league, id) => {
        const roster = league.rosters?.find(r => str(r.roster_id) === str(id));
        const user = league.users?.find(u => str(u.user_id) === str(roster?.owner_id));
        return str(user?.metadata?.team_name || user?.display_name || user?.username || `Team ${id}`).trim();
    };
    async function load({ league, signal, force = false, fetcher = (...args) => root.fetch(...args), now = Date.now }) {
        aborted(signal);
        const leagueId = rosterId(league?.league_id || league?.id), season = str(league?.season || '');
        const initial = { league, season, checkedAt: null, status: 'error', message: '', provisional: false, rounds: [], paths: [], sources: [], notes: [] };
        if (!leagueId || !/^\d{4}$/.test(season)) return { ...initial, message: 'Choose a Sleeper league and season to see its playoff bracket.' };
        const key = JSON.stringify([leagueId,season,league.settings?.playoff_week_start,league.settings?.playoff_round_type,
            league.settings?.playoff_teams,league.settings?.playoff_seed_type,league.bracket_overrides_id,league.status]);
        const saved = cache.get(key);
        if (!force && saved && now() - saved.at >= 0 && now() - saved.at < saved.ttl) return copy(saved.value);
        const sources = [], notes = [];
        const jsonAt = async (url, label) => {
            aborted(signal);
            sources.push({ label, url });
            const response = await fetcher(url, { signal, cache: 'no-store' });
            aborted(signal);
            if (!response.ok) throw Error(`${label} could not load.`);
            const value = await response.json();
            aborted(signal);
            return value;
        };
        const json = (path, label) => jsonAt(base + leagueId + path, label);
        try {
            const info = await json('', `${season} league settings`);
            if (str(info?.league_id) !== leagueId || str(info?.season) !== season || (info?.sport && info.sport !== 'nfl')) throw Error('The returned league does not match this football season.');
            const [raw, rosters, users] = await Promise.all([json('/winners_bracket', `${season} championship bracket`), json('/rosters', `${season} roster ownership`), json('/users', `${season} team names`)]);
            if (!Array.isArray(raw) || !Array.isArray(rosters) || !rosters.length || !Array.isArray(users)) throw Error('The playoff bracket or its teams could not be verified.');
            const verified = { ...info, rosters, users };
            let nfl = null;
            try {
                nfl = await jsonAt('https://api.sleeper.app/v1/state/nfl', 'Current NFL calendar');
                if (!/^\d{4}$/.test(str(nfl?.season)) || !['pre', 'regular', 'post'].includes(nfl.season_type) || !integer(nfl.week)) throw Error('Unverified calendar');
            } catch (_) { aborted(signal); nfl = null; }
            const playoffStart = Number(info.settings?.playoff_week_start), calendarKnown = !!nfl;
            const provisional = !calendarKnown ? info.status !== 'complete' : Number(season) > Number(nfl.season) || (Number(season) === Number(nfl.season)
                && (['pre_draft', 'drafting'].includes(info.status) || nfl.season_type === 'pre' || (nfl.season_type !== 'post' && (!Number.isInteger(playoffStart) || Number(nfl.week) < playoffStart))));
            const provisionalMessage = provisional ? calendarKnown ? `If the season ended today: this is Sleeper’s current playoff field. Matchups and bye positions can change${Number.isInteger(playoffStart) && playoffStart > 0 ? ` before Week ${playoffStart}` : ''}; no place is clinched by this snapshot.` : 'The NFL calendar could not be verified. This bracket is shown as a provisional field; advancement and final scores are withheld until timing can be checked.' : '';
            if (provisional) notes.push(provisionalMessage);
            else if (!calendarKnown) notes.push('The live NFL calendar is unavailable. Sleeper marks this season complete; its official bracket and verified scores remain available.');
            const teams = new Map();
            for (const roster of rosters) {
                const id = rosterId(roster?.roster_id);
                if (!id || teams.has(id)) throw Error('The playoff teams could not be verified.');
                teams.set(id, { id, name: teamName(verified, id), ownerName: root.WrWireIdentity?.resolve(verified, id)?.ownerName || null, ownerId: roster.owner_id == null ? null : str(roster.owner_id) });
            }
            const result = { ...initial, league: verified, sources, notes, provisional };
            const remember = value => {
                aborted(signal);
                const at = now(); value.checkedAt = at;
                if (value.status === 'ready' || value.status === 'empty') {
                    cache.set(key, { at, ttl: info.status === 'complete' && value.status === 'ready' && !provisional ? 6 * 3600000 : 60000, value: copy(value) });
                    while (cache.size > 24) cache.delete(cache.keys().next().value);
                }
                return value;
            };
            if (!raw.length) return remember({ ...result, status: 'empty', message: 'Sleeper has not published a championship bracket for this season yet.' });
            const nodes = new Map();
            for (const row of raw) {
                if (!row || !integer(row.m) || Number(row.m) < 1 || !integer(row.r) || Number(row.r) < 1 || Number(row.r) > 6 || nodes.has(str(row.m))) throw Error('The championship bracket has an unrecognized structure.');
                nodes.set(str(row.m), row);
            }
            // Placement games and loser-fed games are not part of a title path.
            let main = raw.filter(row => (row.p == null || Number(row.p) === 1) && !['t1', 't2'].some(side => reference(row, side)?.l != null));
            if (!main.length) return { ...result, status: 'unsupported', checkedAt: now(), message: 'A championship path could not be separated from placement games.' };
            const finals = main.filter(row => Number(row.p) === 1);
            if (finals.length !== 1) return { ...result, status: 'unsupported', checkedAt: now(), message: 'Sleeper has not identified a single championship final for this bracket.' };
            const final = finals[0], count = Number(final.r), slots = Number(info.settings?.playoff_teams);
            if (main.some(row => Number(row.r) > count) || ![2, 4, 5, 6, 7, 8].includes(slots) || count !== Math.ceil(Math.log2(slots))) return { ...result, status: 'unsupported', checkedAt: now(), message: 'This playoff structure is not yet verified for bracket coverage.' };
            if (slots === 7 || slots === 5) {
                main = oddField(raw, main, final, teams, slots);
                if (!main) return { ...result, status: 'unsupported', checkedAt: now(), message: 'The ' + (slots === 7 ? 'seven' : 'five') + '-team championship path could not be verified.' };
            }
            const weeks = root.App?.PlayoffSeeding?.roundWeeks?.(info.settings);
            const durationKnown = weeks?.length === count;
            const tooEarly = row => durationKnown && nfl?.season_type==='regular' && str(nfl.season)===season &&
                weeks[Number(row.r)-1].at(-1)>Number(nfl.week);
            const openingTeams = new Set(main.filter(g => Number(g.r) === 1).flatMap(g => [rosterId(g.t1), rosterId(g.t2)]));
            // Reseeded draws can omit winner references. Reconstruct those
            // edges from recorded winners only, never from a later appearance alone.
            const implicit = new Map();
            if ([4,6,8].includes(slots)) {
                const byRound = r => main.filter(game => Number(game.r) === r);
                const openingSize = slots === 6 ? 4 : slots;
                const byes = new Set();
                let valid = byRound(1).length * 2 === openingSize &&
                    openingTeams.size === openingSize && [...openingTeams].every(id => id && teams.has(id));
                for (let round = 2; round <= count; round++) {
                    const previous = byRound(round - 1), used = new Set();
                    const current = byRound(round);
                    if (current.length !== 2 ** (count - round)) valid = false;
                    for (const game of current) for (const side of ['t1', 't2']) {
                        const direct = rosterId(game[side]), ref = reference(game, side);
                        if (!ref && !direct) continue;
                        if (slots === 6 && round === 2 && !ref && !openingTeams.has(direct)) {
                            if (!teams.has(direct) || byes.has(direct)) valid = false;
                            byes.add(direct);
                            continue;
                        }
                        const source = previous.find(g => ref ? str(g.m) === str(ref.w) : rosterId(g.w) === direct);
                        if (!source || used.has(source)) { valid = false; continue; }
                        used.add(source);
                        if (!ref) implicit.set(game.m + side, {w:source.m});
                    }
                }
                if (!valid || byes.size !== slots - openingSize) return { ...result, status: 'unsupported', checkedAt: now(), message: 'The championship path could not be verified.' };
            }
            const inconsistentNodes = new Set();
            const resolve = (node, side) => {
                const direct = rosterId(node[side]), ref = reference(node, side) || implicit.get(node.m + side);
                if (provisional) {
                    const firstOrBye = Number(node.r) === 1 || Number(node.r) === 2 && !ref && !openingTeams.has(direct);
                    return firstOrBye && direct && teams.has(direct) ? direct : null;
                }
                if (!ref) return direct && teams.has(direct) ? direct : null;
                const previous = ref.w != null ? nodes.get(str(ref.w)) : null;
                if (!previous || Number(previous.r) >= Number(node.r)) { inconsistentNodes.add(str(node.m)); return null; }
                if (tooEarly(previous)) return null;
                const winner = rosterId(previous.w);
                if (!winner) return null;
                const entrants = ['t1', 't2'].map(priorSide => resolve(previous, priorSide));
                if (!entrants.every(Boolean) || entrants[0] === entrants[1] || !entrants.includes(winner) || (direct && direct !== winner)) {
                    inconsistentNodes.add(str(node.m)); return null;
                }
                return winner;
            };
            // A contradictory elimination invalidates every dependent round.
            // Placement results and provisional future assignments do not count.
            for (const node of main) {
                if (provisional || tooEarly(node) || node.l == null) continue;
                const loser = rosterId(node.l), winner = rosterId(node.w);
                const pair = ['t1', 't2'].map(side => resolve(node, side));
                if (!winner || !loser || winner === loser || (pair.every(Boolean) && !pair.includes(loser))) {
                    return { ...result, status: 'unsupported', checkedAt: now(), message: 'The playoff result could not be verified.' };
                }
            }
            if (!durationKnown) notes.push('The round dates could not be verified. Only official advancement is available.');
            notes.push('Advancement comes from Sleeper’s championship bracket. Placement and consolation games are excluded; roster IDs are not seeds.');
            const weeksByRound = new Map(Array.from({ length: count }, (_, i) => [i + 1, durationKnown ? weeks[i] : []]));
            const scoreWeeks = [...new Set(main.filter(row => !provisional && !tooEarly(row) && rosterId(row.w)).flatMap(row => weeksByRound.get(Number(row.r)) || []))];
            const loadedWeeks = new Map();
            await Promise.all(scoreWeeks.map(async week => {
                try {
                    const rows = await json('/matchups/' + week, `${season} Week ${week} scores`);
                    if (!Array.isArray(rows)) throw Error('Invalid matchup rows');
                    const ids = rows.map(row => rosterId(row?.roster_id));
                    if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw Error('Invalid matchup teams');
                    loadedWeeks.set(week, new Map(rows.map(row => [str(row.roster_id), row])));
                } catch (error) { aborted(signal); notes.push(`Week ${week} scores could not be verified. Official bracket advancement is still shown.`); }
            }));
            aborted(signal);
            const participating = new Set(), games = new Map();
            let incomplete = !durationKnown || (!calendarKnown && provisional);
            for (const node of main) {
                const ids = ['t1', 't2'].map(side => resolve(node, side));
                ids.filter(Boolean).forEach(id => participating.add(id));
                const known = ids.every(Boolean) && ids[0] !== ids[1];
                const officialWinner = provisional || tooEarly(node) ? null : rosterId(node.w), winnerId = known && ids.includes(officialWinner) ? officialWinner : null;
                const weeks = weeksByRound.get(Number(node.r));
                let values = [null, null], legs = [], status = known && !officialWinner ? 'scheduled' : 'pending', note = '';
                if (inconsistentNodes.has(str(node.m))) { incomplete = true; note = 'Sleeper’s matchup assignment conflicts with its recorded advancement. This round is withheld pending verification.'; }
                else if (known && winnerId && durationKnown) {
                    const verified = scoredLegs(weeks,loadedWeeks,ids), totals=verified?.totals;
                    const winnerIndex = ids.indexOf(winnerId);
                    if (verified && totals[winnerIndex] >= totals[1 - winnerIndex]) {
                        values = totals; legs = verified.legs; status = 'final';
                        if (totals[0] === totals[1]) note = 'Level on points; Sleeper’s bracket records the advancing team. No tiebreak rule is inferred.';
                    } else { incomplete = true; note = verified ? 'The posted scores and official advancement disagree. The final score is withheld pending verification.' : 'Official advancement is available; the complete final score could not be verified.'; }
                } else if (officialWinner && !winnerId) { incomplete = true; note = 'The reported winner does not match the verified participants.'; }
                else if (winnerId && !durationKnown) note = 'Official advancement is available; this round’s scoring duration is not verified.';
                else if (!known) note = provisional ? 'A provisional field; later-round participants have not been decided.' : 'Waiting for the previous round or an official matchup assignment.';
                else if (provisional) note = 'A current-field matchup; playoff qualification and this assignment are not final.';
                const game = { id: str(node.m), teams: ids.map((id, i) => id ? { ...teams.get(id), points: values[i] } : { id: null, name: 'To be decided', ownerId: null, points: null }), winnerId, status, note, legs };
                games.set(str(node.m), game);
            }
            if (inconsistentNodes.size) notes.push('Some bracket entries disagree with their previous-round winner references. Inconsistent paths and championship claims are withheld.');
            const rounds = Array.from({ length: count }, (_, i) => {
                const round = i + 1;
                return { id: str(round), label: roundLabel(round, count, slots), weeks: weeksByRound.get(round), games: main.filter(node => Number(node.r) === round).sort((a, b) => Number(a.m) - Number(b.m)).map(node => games.get(str(node.m))), byes: [] };
            });
            // Connect only explicit winner references or unique, recorded
            // winners in the immediately preceding round. A roster ID is not a seed.
            main.forEach(node => {
                const game = games.get(str(node.m));
                game.roundLabel = roundLabel(Number(node.r), count, slots);
                game.fromGames = []; game.nextGames = [];
            });
            main.forEach(node => {
                if (inconsistentNodes.has(str(node.m))) return;
                const game = games.get(str(node.m));
                ['t1', 't2'].forEach((side, sideIndex) => {
                    const ref = reference(node, side);
                    let previous = ref?.w != null ? main.find(other => str(other.m) === str(ref.w) && Number(other.r) < Number(node.r)) : null;
                    if (!previous && !ref && !provisional) {
                        const entrant = game.teams[sideIndex].id;
                        const candidates = entrant ? main.filter(other => Number(other.r) === Number(node.r) - 1 && games.get(str(other.m))?.winnerId === entrant) : [];
                        if (candidates.length === 1) previous = candidates[0];
                    }
                    if (!previous || inconsistentNodes.has(str(previous.m))) return;
                    const source = games.get(str(previous.m));
                    game.fromGames.push({ id: source.id, label: source.roundLabel, side: sideIndex });
                    source.nextGames.push({ id: game.id, label: game.roundLabel });
                });
            });
            // Byes require direct semifinal entries absent from the opening games.
            const firstIds = new Set(main.filter(node => Number(node.r) === 1).flatMap(node => ['t1', 't2'].map(side => resolve(node, side))).filter(Boolean));
            if ([5, 6, 7].includes(slots) && firstIds.size === 2 * (slots - 4) && main.filter(node => Number(node.r) === 1).length === slots - 4) {
                const byes = new Set();
                main.filter(node => Number(node.r) === 2).forEach(node => ['t1', 't2'].forEach(side => {
                    const id = resolve(node, side);
                    if (id && !firstIds.has(id) && !reference(node, side)) byes.add(id);
                }));
                if (byes.size === 8 - slots) rounds[0].byes = [...byes].map(id => ({ ...teams.get(id) }));
            }
            const championId = games.get(str(final.m))?.winnerId;
            const paths = [...participating].map(id => {
                const team = teams.get(id), path = [];
                rounds.forEach(round => {
                    if (round.byes.some(t => t.id === id)) path.push({ label: round.label, weeks: round.weeks, opponent: null, points: [null, null], status: provisional ? 'scheduled' : 'final', bye: true, caption: provisional ? 'Current bye position; qualification is not clinched.' : 'First-round bye' });
                    round.games.filter(game => game.teams.some(t => t.id === id)).forEach(game => {
                        const own = game.teams.find(t => t.id === id), opponent = game.teams.find(t => t.id !== id);
                        const outcome = game.winnerId ? game.winnerId === id ? 'Advanced' : 'Eliminated' : 'Matchup ahead';
                        path.push({ gameId: game.id, nextGames: game.nextGames, outcome: game.winnerId ? game.winnerId === id ? 'advanced' : 'eliminated' : 'pending', label: round.label, weeks: round.weeks, opponent: opponent?.id ? { id: opponent.id, name: opponent.name, ownerName: opponent.ownerName || null, ownerId: opponent.ownerId } : null, points: [own.points, opponent?.points ?? null], status: game.status, bye: false,
                            caption: game.status === 'final' ? game.note || `${game.winnerId === id ? 'Won' : 'Lost'} ${own.points.toFixed(2)}–${opponent.points.toFixed(2)}` : game.note || outcome });
                    });
                });
                // An unfinished game may have a documented route onward even
                // before the advancing team is known. Keep every later stop conditional.
                const last = path[path.length - 1], seenGames = new Set(path.map(step => step.gameId).filter(Boolean));
                let onward = last && last.outcome !== 'eliminated' ? last.nextGames || [] : [];
                while (onward.length === 1 && !seenGames.has(onward[0].id)) {
                    const next = games.get(onward[0].id), round = rounds.find(r => r.games.some(game => game.id === next.id));
                    seenGames.add(next.id);
                    path.push({ gameId: next.id, label: round.label, weeks: round.weeks, opponent: null, points: [null, null], status: 'pending', conditional: true, bye: false, caption: 'If this team advances, the documented bracket route continues here. The opponent is not assumed.' });
                    onward = next.nextGames;
                }
                return { team: { ...team }, champion: id === championId, rounds: path };
            }).sort((a, b) => Number(b.champion) - Number(a.champion) || a.team.name.localeCompare(b.team.name));
            return remember({ ...result, status: incomplete ? 'partial' : 'ready', message: provisionalMessage || (incomplete ? 'Official bracket available; some score details are not verified.' : ''), rounds, paths });
        } catch (error) {
            aborted(signal);
            return { ...initial, sources, notes, message: error.message || 'The playoff bracket could not load.' };
        }
    }
    function race({ league, edition, remainingWeeks, ledger }) {
        const settings = league?.settings || {}, start = Math.max(1, Number(settings.start_week) || 1), end = Number(settings.playoff_week_start) - 1;
        const throughWeek = Number(edition?.completedThrough), slots = Number(settings.playoff_teams);
        const posted = new Map((root.App?.LeagueLiveStandings?.posted?.(league, throughWeek) || []).map(t=>[str(t.rosterId), t]));
        const table = Array.isArray(edition?.table) && edition.table.map(row => {
            const official = posted.get(str(row.rid ?? row.id));
            return official ? {...row, wins:official.wins, losses:official.losses, ties:official.ties, pf:official.pointsFor} : row;
        });
        const baseResult = { supported: false, reason: '', throughWeek: Number.isInteger(throughWeek) ? throughWeek : null, remainingWeeks: null, slots: Number.isInteger(slots) ? slots : 0, rows: [], notes: [] };
        const no = reason => ({ ...baseResult, reason, forecastHold: edition?.forecastHold || reason, calendar: null });
        if (league?._portfolioStale) return no(root.WrWireFieldSeeding?.formatHold?.(league) || 'League refresh failed.');
        if (root.App?.Chopped?.isChopped?.(league) || league?.type === 'chopped' || league?.leagueSkin?.type === 'chopped') return no('This format does not use a verified head-to-head playoff race.');
        if (!Number.isInteger(end) || end < start || end > 18 || !Number.isInteger(slots) || slots < 1) return no('A regular-season playoff cutoff has not been verified.');
        const median = Number(settings.league_average_match || 0);
        if (![0, 1].includes(median)) return no('The number of weekly standings decisions has not been verified.');
        if (!Number.isInteger(throughWeek) || throughWeek < start || throughWeek > end || !Array.isArray(table) || !table.length) return no('Complete regular-season results are needed before showing the playoff race.');
        const expectedThrough = edition?.expectedThrough ?? edition?.end;
        if (expectedThrough != null && Number(expectedThrough) !== throughWeek) return no('Some completed regular-season weeks are unavailable.');
        const left = end - throughWeek;
        if (remainingWeeks != null && (!integer(remainingWeeks) || Number(remainingWeeks) !== left)) return no('The remaining schedule does not match the verified regular-season cutoff.');
        const decisions = (throughWeek - start + 1) * (median + 1), rosterIds = (league.rosters || []).map(r => str(r.roster_id));
        const tableIds = table.map(row => str(row.rid ?? row.id));
        const byes = new Map((ledger?.rows || []).map(t => [str(t.rosterId), t.weekly?.filter(g=>g.opponentId === null).length ?? 0]));
        if (!rosterIds.length || new Set(rosterIds).size !== rosterIds.length || tableIds.length !== rosterIds.length || new Set(tableIds).size !== tableIds.length || rosterIds.some(id => !tableIds.includes(id))
            || table.some(row => ![row.wins, row.losses, row.ties].every(integer) || Number(row.wins) + Number(row.losses) + Number(row.ties) !== decisions - (byes.get(str(row.rid ?? row.id)) || 0))) return no('Every team needs a complete, comparable regular-season record.');
        if (slots >= table.length) return no('This league does not have a competitive playoff cutline.');
        const divisions = Number(settings.divisions || 0), custom = ![0,1].includes(settings.playoff_seed_type) || (league.bracket_overrides_id != null && str(league.bracket_overrides_id) !== '0');
        const seedingRule = edition.forecastHold ? null : edition.seedingRule;
        const fieldRules = root.WrWireFieldSeeding;
        const ctbOverall = fieldRules?.isCtb?.(league) && slots === 6 && (!seedingRule || seedingRule.label === fieldRules.ctbRule.label && seedingRule.text === fieldRules.ctbRule.text)
            && !edition.seedReport && (league.bracket_overrides_id == null || str(league.bracket_overrides_id) === '0');
        const uneven = new Set(tableIds.map(id=>byes.get(id) || 0)).size > 1;
        const supported = !uneven && !edition.forecastHold && !fieldRules?.formatHold?.(league) && (ctbOverall || !seedingRule && divisions === 0 && !custom), futureDecisions = left * (median + 1);
        const rows = table.map(row => {
            const id = str(row.rid ?? row.id), wins = Number(row.wins), ties = Number(row.ties);
            const minimum = wins + ties / 2, maximum = minimum + futureDecisions;
            const other = table.filter(t => str(t.rid ?? t.id) !== id);
            const canReach = other.filter(t => Number(t.wins) + Number(t.ties) / 2 + futureDecisions >= minimum).length;
            const alreadyAhead = other.filter(t => Number(t.wins) + Number(t.ties) / 2 > maximum).length;
            const status = !supported ? 'Record range' : canReach < slots ? 'Clinched' : alreadyAhead >= slots ? 'Eliminated' : 'In the race';
            const rivalCeilings = other.map(t => Number(t.wins) + Number(t.ties) / 2 + futureDecisions).sort((a, b) => b - a);
            const sufficient = Math.max(0, Math.floor(rivalCeilings[slots - 1] - minimum) + 1);
            const ceiling = `${wins + futureDecisions} wins${ties ? ` and ${ties} tie${ties === 1 ? '' : 's'}` : ''}`;
            const winUnit = median ? `head-to-head or median win${sufficient === 1 ? '' : 's'}` : `win${sufficient === 1 ? '' : 's'}`;
            const needed = !supported ? `Winning out reaches ${ceiling}.`
                : status === 'Clinched' ? ''
                    : status === 'Eliminated' ? `Even winning every remaining decision reaches only ${ceiling}. At least ${slots} other teams are already beyond that record.`
                        : sufficient <= futureDecisions ? `${sufficient} more ${winUnit} guarantee${sufficient === 1 ? 's' : ''} a top-${slots} record.`
                            : futureDecisions ? `Winning out reaches ${ceiling}. Results elsewhere or tiebreaks still decide the cutoff.` : 'No regular-season decisions remain. The cutoff depends on the official tiebreak rules.';
            const roster = league.rosters.find(r => str(r.roster_id) === id);
            const totals = root.WrWireStories?.standingTotals?.(league, row, roster, throughWeek);
            const pointsFor = totals?.pf != null ? totals.pf / 100 : Number.isFinite(row.pf) ? row.pf : null;
            return { id, name: teamName(league, id), ownerName: root.WrWireIdentity?.resolve(league, id)?.ownerName || null, record: `${wins}–${Number(row.losses)}${ties ? '–' + ties : ''}`, wins, losses: Number(row.losses), ties, pointsFor, status, minWins: wins, maxWins: wins + futureDecisions, needed };
        });
        const rate = fieldRules?.rate || (t=>(t.wins+t.ties/2)/(t.wins+t.losses+t.ties || 1));
        rows.sort((a, b) => rate(b) - rate(a) ||
            (a.pointsFor != null && b.pointsFor != null ? b.pointsFor - a.pointsFor : 0));
        return { ...baseResult, supported, calendar: edition.forecastHold ? null : edition.calendar || null, forecastHold:edition.forecastHold || '', ruleRevision:edition.ruleRevision || '', seedingRule, seedReport: edition.forecastHold ? null : edition.seedReport, reason: edition.forecastHold || (supported ? '' : uneven ? 'Byes affect games played. Teams are ranked by win percentage.' : seedingRule ? seedingRule.text : divisions > 0 ? 'Division qualification rules can change the playoff field. These are record ranges, not clinch or elimination calls.' : 'Custom or unverified seeding can change the playoff field. These are record ranges, not clinch or elimination calls.'), remainingWeeks: left, futureDecisions, decisionsPerWeek: median + 1, rows,
            notes: [`Based on complete results through Week ${throughWeek}. Win ranges include ${median ? 'a head-to-head and median decision' : 'one head-to-head decision'} per remaining week.`, ...(supported ? ['Clinch calls survive a winless finish. Elimination calls survive winning every remaining decision. Ties at the cutoff remain unresolved.'] : [])] };
    }
    function scenario({ race, teamId, wins }) {
        const future = Number(race?.futureDecisions), selected = race?.rows?.find(row => str(row.id) === str(teamId));
        if (!selected || !integer(race?.futureDecisions) || !integer(future) || future < 0 || !integer(wins) || wins < 0 || wins > future || !race.rows.every(row => [row.wins, row.losses, row.ties].every(value => integer(value) && Number(value) >= 0))) return null;
        const finalWins = Number(selected.wins) + Number(wins), finalLosses = Number(selected.losses) + future - Number(wins), ties = Number(selected.ties);
        const total = finalWins + ties / 2, other = race.rows.filter(row => str(row.id) !== str(teamId));
        const bestBound = 1 + other.filter(row => Number(row.wins) + Number(row.ties) / 2 > total).length;
        const worstBound = 1 + other.filter(row => Number(row.wins) + Number(row.ties) / 2 + future >= total).length;
        const standing = !race.supported ? 'Record only' : worstBound <= race.slots ? 'Top record secured' : bestBound > race.slots ? 'Outside by record' : 'Still depends on the field';
        const explanation = !race.supported ? 'Division or custom seeding rules determine qualification; no finish or playoff claim is made.'
            : worstBound <= race.slots ? `This finish guarantees a top-${race.slots} record under the verified seeding rules, whatever the other results.`
                : bestBound > race.slots ? `At least ${race.slots} teams are already beyond this finish by record.`
                    : 'Other results and unresolved tiebreaks still matter. These bounds do not assign an official seed.';
        return { teamId: selected.id, addedWins: Number(wins), finalRecord: `${finalWins}–${finalLosses}${ties ? '–' + ties : ''}`, bestBound: race.supported ? bestBound : null, worstBound: race.supported ? worstBound : null, standing, explanation,
            notes: [`Assumes ${wins} wins and ${future - Number(wins)} losses in the remaining ${future} ${race.decisionsPerWeek === 2 ? 'head-to-head and median decisions' : 'head-to-head games'}, with no additional ties.`, 'Finish bounds are conservative: opponents’ remaining outcomes are considered independently, so every position inside the bounds is not necessarily achievable.'] };
    }
    // The first round, including byes, is the field. Later elimination
    // games never change who qualified at the regular season cutoff.
    // Missing score details can make a draw partial without invalidating
    // its opening entrants. Never treat a missing team as evidence of a loss.
    function openingField(league, data) {
        const scope = root.App?.LeagueLiveScores?.scoreScope;
        const first = data?.rounds?.[0], slots = league?.settings?.playoff_teams;
        if (!scope || ![2,4,5,6,7,8].includes(slots) || !['ready','partial'].includes(data?.status) || data.provisional !== false ||
            !Array.isArray(league.rosters) || league._portfolioStale || !Array.isArray(data.league?.rosters) ||
            [league, data.league].some(l => l.rosters.some(t => !rosterId(t?.roster_id))) || scope(league) !== scope(data.league) ||
            !Array.isArray(first?.byes) || first.byes.length !== 2 ** Math.ceil(Math.log2(slots)) - slots || !Array.isArray(first.games) ||
            first.games.some(g=>!Array.isArray(g?.teams) || g.teams.length !== 2)) return null;
        const entrants = first.byes.concat(first.games.flatMap(g=>g.teams));
        const owners = new Map(league.rosters.map(t=>[str(t.roster_id),t.owner_id]));
        if (owners.size !== league.rosters.length || entrants.length !== slots || entrants.some(t=>!t?.id || !owners.has(str(t.id)) ||
            str(t.ownerId ?? '') !== str(owners.get(str(t.id)) ?? ''))) return null;
        const field = new Set(entrants.map(t=>str(t.id)));
        return field.size === slots ? field : null;
    }
    function qualifiers(league, data, race) {
        const settings = league?.settings;
        if (data?.status !== 'ready' || race?.remainingWeeks !== 0 ||
            race.throughWeek !== settings?.playoff_week_start - 1 || race.slots !== settings.playoff_teams ||
            !Number.isInteger(settings.last_scored_leg) || settings.last_scored_leg < race.throughWeek) return null;
        return openingField(league, data);
    }
    // The draw has roster IDs, not seed numbers. Label it only when the
    // regular-season resolver and the actual opening pairs and byes agree.
    function seedMap(data, ledger) {
        const result = new Map(), league = data?.league, settings = league?.settings;
        const app = root.App, scores = app?.LeagueLiveScores, resolver = app?.PlayoffSeeding;
        if (!settings || !scores?.supported?.(league) || !resolver?.openingSeeds ||
            app.Chopped?.isChopped?.(league) || league.type === 'chopped' || league.leagueSkin?.type === 'chopped') return result;
        const throughWeek = settings.playoff_week_start - 1, slots = settings.playoff_teams;
        const start = settings.start_week ?? 1, median = settings.league_average_match ?? 0;
        const race = { throughWeek, slots, remainingWeeks: 0, futureDecisions: 0 };
        if (!Number.isInteger(start) || start < 1 || throughWeek < start || settings.last_scored_leg > 18 ||
            ![0,1].includes(median) || !qualifiers(league, data, race)) return result;
        // An existing history can resolve head-to-head tiebreaks. Never
        // request another season of matchups just to annotate the card.
        if (ledger) {
            race.rows = app.PlayoffOdds?.finalStandings?.({league, ledger, throughWeek})?.rows;
        } else {
            if (settings.last_scored_leg > throughWeek && !['post_season','complete'].includes(league.status)) return result;
            const table = app.LeagueLiveStandings?.compute?.({league, week: settings.playoff_week_start});
            const decisions = (throughWeek - start + 1) * (1 + median);
            const rosters = new Map(league.rosters.map(r => [str(r.roster_id), r]));
            if (!table?.officialRows?.every(row => row.wins + row.losses + row.ties === decisions &&
                scores.standingTotals(league, row, rosters.get(str(row.rosterId)), throughWeek).source === 'posted')) return result;
            race.rows = table.officialRows.map(row => ({...row, id: str(row.rosterId)}));
        }
        if (!race.rows) return result;
        const plan = resolver.prepare({league, race, ledger});
        const seeds = resolver.openingSeeds({league, race, ledger, plan, data});
        seeds?.forEach((id, i) => result.set(str(id), i + 1));
        return result;
    }
    root.WrWirePlayoffs = { load, race, scenario, openingField, qualifiers, seedMap };
})(typeof window !== 'undefined' ? window : globalThis);
