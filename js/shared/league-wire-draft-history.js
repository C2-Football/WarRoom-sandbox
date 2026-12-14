// Optional draft retrospectives use already-loaded lineup evidence. Never fetch
// more matchup weeks, invent bench production, or infer a drafter from a slot.
(function (root) {
    'use strict';
    const base = 'https://api.sleeper.app/v1/';
    const cache = new Map();
    const string = value => value == null ? '' : String(value);
    const id = value => (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(string(value)) ? string(value) : null;
    const positive = value => id(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const copy = value => JSON.parse(JSON.stringify(value));
    const aborted = signal => { if (signal?.aborted) { const error = Error('Draft loading was interrupted.'); error.name = 'AbortError'; throw error; } };
    const leagueId = league => id(league?.league_id || league?.id);
    const fmt = value => value.toFixed(2);
    const uniqueSources = sources => [...new Map(sources.map(source => [source.url, source])).values()];
    // The draft-specific ledger returns draft_id as an unquoted 19-digit
    // number. Preserve those digits before JSON's numeric conversion. Never
    // recover an identifier by rounding a Number or guessing a sibling draft.
    const cents = n => finite(n) && Number.isSafeInteger(Math.round(n * 100)) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? Math.round(n * 100) : null;
    const formatCents = n => fmt(n / 100);
    function reader({ signal, force, now, fetcher }) {
        return async (url, label, object = false) => {
            aborted(signal);
            const saved = cache.get(url), time = now();
            if (!force && saved && time >= saved.at && time - saved.at < 3600000) return copy(saved.value);
            const response = await fetcher(url, { signal, cache: 'no-store', credentials: 'omit' });
            aborted(signal);
            if (!response.ok) throw Error(label + ' could not load.');
            const value = url.endsWith('/traded_picks') && typeof response.text === 'function'
                ? JSON.parse((await response.text()).replace(/("draft_id"\s*:\s*)([1-9]\d{15,})(?=\s*[,}])/g, '$1"$2"'))
                : await response.json();
            aborted(signal);
            if (object ? !value || typeof value !== 'object' || Array.isArray(value) : !Array.isArray(value)) throw Error(label + ' returned an unrecognized response.');
            cache.set(url, { at: now(), value: copy(value) });
            while (cache.size > 60) cache.delete(cache.keys().next().value);
            return value;
        };
    }
    const event = (league, ...parts) => root.WrWireStories?.eventKey?.(league, ...parts) ||
        ['sleeper',leagueId(league),league.season,...parts].map(encodeURIComponent).join(':');
    function selectionIndex(league, draft, rows) {
        const size = positive(draft?.settings?.teams), rounds = positive(draft?.settings?.rounds);
        const assignments = draft?.slot_to_roster_id;
        if (!size || size !== league.rosters.length || !rounds || !assignments || Object.keys(assignments).length !== size ||
            !Array.isArray(rows) || rows.length !== size * rounds || id(draft.draft_id) !== id(league.draft_id) ||
            id(draft.league_id) !== leagueId(league) || string(draft.season) !== string(league.season) ||
            draft.status !== 'complete' || draft.season_type !== 'regular' || draft.sport !== 'nfl' ||
            !['linear','snake'].includes(draft.type) || Number(draft.settings.reversal_round || 0) !== 0) return null;
        const slots = new Map(), teams = new Map();
        for (let slot = 1; slot <= size; slot++) {
            const rid = id(assignments[slot]), roster = league.rosters.find(r => id(r.roster_id) === rid);
            if (!rid || !roster || teams.has(rid)) return null;
            slots.set(slot, rid);
            const account = string(roster.owner_id);
            // Personal credit requires agreement between the account's draft
            // slot and the season roster. A replacement inherits neither.
            const aligned = account && Object.hasOwn(draft.draft_order || {}, account) && positive(draft.draft_order[account]) === slot;
            teams.set(rid, aligned ? person(league, { roster_id: rid, picked_by: account }) : null);
        }
        const byPlayer = new Map(), bySlot = new Map();
        for (const pick of rows) {
            const slot = positive(pick?.draft_slot), number = positive(pick?.pick_no), round = positive(pick?.round);
            const playerId = string(pick?.player_id), rid = id(pick?.roster_id), original = slots.get(slot);
            if (!original || !teams.has(rid) || !round || round > rounds || !number || id(pick.draft_id) !== id(draft.draft_id) ||
                !/^[A-Za-z0-9_-]{1,32}$/.test(playerId) || byPlayer.has(playerId) || bySlot.has(round + ':' + original)) return null;
            const offset = draft.type === 'snake' && round % 2 === 0 ? size + 1 - slot : slot;
            if (number !== (round - 1) * size + offset) return null;
            const meta = pick.metadata, receiver = teams.get(rid);
            const name = [meta?.first_name,meta?.last_name].filter(t => typeof t === 'string').join(' ').trim();
            const validName = meta?.position === 'DEF'
                ? /^[A-Z]{2,3}$/.test(playerId) && meta.team === playerId && /^[\p{L}][\p{L}\p{M}\d .’'-]{1,89}$/u.test(name)
                : /^[\p{L}][\p{L}\p{M} .’'-]{1,89}$/u.test(name);
            const eligible = receiver && typeof pick.picked_by === 'string' && pick.picked_by === receiver.ownerId &&
                [null,undefined,0,false,'0','false'].includes(pick.is_keeper) &&
                string(meta?.player_id) === playerId && (!meta.sport || meta.sport === 'nfl') &&
                ['QB','RB','WR','TE','K','DEF','DL','LB','DB'].includes(meta.position) &&
                validName && !/^(?:unknown|player\s)/i.test(name);
            const entry = { playerId, name, slot, number, round, rid, original, receiver, eligible };
            byPlayer.set(playerId, entry);
            bySlot.set(round + ':' + original, entry);
        }
        return { byPlayer, bySlot, teams };
    }
    function pickTransfers(league, draft, index, ledger) {
        const transfers = new Map();
        for (const row of ledger) {
            const original = id(row?.roster_id), previous = id(row?.previous_owner_id), buyer = id(row?.owner_id);
            const selected = index.bySlot.get(positive(row?.round) + ':' + original);
            if (!selected || transfers.has(selected.number) || string(row.season) !== string(league.season) ||
                (row.league_id != null && id(row.league_id) !== leagueId(league)) ||
                (row.draft_id != null && id(row.draft_id) !== id(draft.draft_id)) ||
                !index.teams.has(previous) || previous === buyer || selected.rid !== buyer) return null;
            transfers.set(selected.number, previous);
        }
        // A partial response can never turn a missing transfer into evidence
        // that the original roster exercised the pick.
        for (const p of index.bySlot.values()) if (p.original !== p.rid && !transfers.has(p.number)) return null;
        return transfers;
    }
    function verifiedGames(league, weeks, week) {
        const slice = weeks.filter(w => Number(w?.week) === week);
        const rows = slice[0]?.rows, seen = new Set(), players = new Set(), pairs = new Map();
        if (slice.length !== 1 || !Array.isArray(rows) || rows.length !== league.rosters.length) return [];
        for (const row of rows) {
            const rid = id(row?.roster_id), match = id(row?.matchup_id);
            if (!rid || !match || !league.rosters.some(r => id(r.roster_id) === rid) || seen.has(rid) || !Array.isArray(row.starters)) return [];
            seen.add(rid);
            const score = cents(row.points), starters = [];
            let total = 0, verified = score !== null && (row.custom_points == null || cents(row.custom_points) === score);
            if (row.starters_points != null && (!Array.isArray(row.starters_points) || row.starters_points.length !== row.starters.length)) verified = false;
            for (const [spot, raw] of row.starters.entries()) {
                const pid = string(raw);
                if (pid === '0') {
                    if (row.starters_points && row.starters_points[spot] !== 0) verified = false;
                    continue;
                }
                if (!pid || players.has(pid)) return [];
                players.add(pid);
                const points = cents(row.players_points?.[pid]);
                if (points === null || row.starters_points && cents(row.starters_points[spot]) !== points) verified = false;
                total += points;
                starters.push({ pid, points });
            }
            if (!pairs.has(match)) pairs.set(match, []);
            pairs.get(match).push({ rid, score, starters, verified: verified && total === score });
        }
        if ([...pairs.values()].some(pair => pair.length !== 2)) return [];
        return [...pairs.values()].filter(pair => pair.every(t => t.verified) && pair[0].score !== pair[1].score)
            .map(pair => pair.sort((a,b) => b.score - a.score));
    }
    function followupArticles(league, draft, index, transfers, weeks, start, cutoff, sources, historical) {
        const season = string(league.season), draftId = id(draft.draft_id), reports = [];
        const documentary = historical || league.status === 'complete';
        const team = rid => index.teams.get(rid)?.teamName || 'Roster ' + rid;
        const common = p => {
            const draftEventId = event(league, 'draft', draftId, p.number);
            return { kind: 'story', draftFollowup: true, leagueId: leagueId(league), season, eventSeason: Number(season), draftEventId,
                evidence: { draftId, pick:p.number, round:p.round, slot:p.slot, playerId:p.playerId, name:p.name,
                    originalRosterId:p.original, recipientRosterId:p.rid } };
        };
        for (let week = cutoff; week >= start; week--) {
            for (const [winner, loser] of verifiedGames(league, weeks, week)) {
                const margin = winner.score - loser.score;
                // One follow-up per game. Favor the latest selection to clear
                // the margin. Several other starters may clear it as well.
                const eligible = winner.starters.map(s => ({ ...s, p:index.byPlayer.get(s.pid) }))
                    .filter(s => s.p?.eligible && s.points > margin).sort((a,b) => b.p.number - a.p.number);
                if (!eligible.length || !index.teams.get(winner.rid) || !index.teams.get(loser.rid)) continue;
                const { p, points } = eligible[0], diff = points - margin;
                const eventId = event(league, 'game', week, ...[winner.rid,loser.rid].sort());
                const story = common(p);
                const recipients = [...new Set([winner.rid,loser.rid,p.rid])];
                reports.push({ ...story, eventId, id: eventId + ':draft', stage: 'fallout', featureType:'starter', category:'Draft impact',
                    week, documentary, weight:56, rosterIds: recipients, participants: recipients.map(rid => index.teams.get(rid)),
                    label: season + ' · WEEK ' + week + ' · DRAFT IMPACT',
                    text: team(winner.rid) + ' over ' + team(loser.rid) + ' by ' + formatCents(margin),
                    body: p.name + ', drafted No. ' + p.number + ' by ' + team(p.rid) + ', scored ' + formatCents(points) +
                        (winner.rid === p.rid ? ' points' : ' for ' + team(winner.rid)) + ', ' + formatCents(diff) + ' more than the margin.',
                    related: [{ label:'Week ' + week + ' score', text: team(winner.rid) + ' beat ' + team(loser.rid) + ' ' +
                        formatCents(winner.score) + '–' + formatCents(loser.score) + '. With that spot empty, the score would be ' +
                        formatCents(winner.score - points) + '–' + formatCents(loser.score) + '.' }],
                    evidence: { ...story.evidence, points:points/100, winnerId:winner.rid, loserId:loser.rid, margin:margin/100,
                        score:winner.score/100, opponentScore:loser.score/100, emptySlotScore:(winner.score - points)/100 },
                    sources: [...sources, {label:season + ' Week ' + week + ' lineups',url:base+'league/'+leagueId(league)+'/matchups/'+week}] });
            }
        }
        for (const p of [...index.bySlot.values()].sort((a,b)=>a.number-b.number)) {
            const previous = transfers?.get(p.number);
            if (!previous || !p.eligible || !index.teams.get(p.original) || !index.teams.get(previous)) continue;
            const story = common(p), rosterIds = [...new Set([p.rid,previous,p.original])];
            const origin = p.original === previous ? '' : ' The slot originally belonged to ' + team(p.original) + '.';
            reports.push({ ...story, eventId:story.draftEventId, id:story.draftEventId, stage:'draft', featureType:'traded',
                category:'Traded pick', documentary:true, week:0, rosterIds, participants:rosterIds.map(rid=>index.teams.get(rid)),
                label:season + ' · TRADED PICK',
                text:team(p.rid) + ' used No. ' + p.number + ' on ' + p.name,
                body:team(p.rid) + (p.original === p.rid ? ' reacquired' : ' acquired') + ' slot ' + p.slot + ' in Round ' + p.round +
                    ' from ' + team(previous) + '.' + (p.original === p.rid ? '' : origin),
                evidence:{...story.evidence,previousRosterId:previous},
                sources:[...sources,{label:season+' traded picks',url:base+'draft/'+draftId+'/traded_picks'}] });
        }
        return reports;
    }
    async function loadFollowups({ league, weeks = [], throughWeek = 0, signal, force = false, fetcher = (...args) => root.fetch(...args),
        now = Date.now, includeTrades = false, allWeeks = false, historical = false, loadedPicks } = {}) {
        aborted(signal);
        const draftId = id(league?.draft_id), lid = id(league?.league_id || league?.id);
        const start = positive(league?.settings?.start_week) || 1, end = (positive(league?.settings?.playoff_week_start) || 19) - 1;
        const cutoff = historical ? end : throughWeek;
        const unavailable = warning => ({ status:'unavailable', stories:[], warning });
        if (!draftId || !lid || !/^\d{4}$/.test(string(league.season)) || (league.sport && league.sport !== 'nfl') ||
            [league.provider,league.platform].some(p => p && p !== 'sleeper') || !Array.isArray(league.rosters) || league.rosters.length < 2 ||
            league.rosters.some(r => !r || r.league_id != null && id(r.league_id) !== lid) ||
            !Number.isInteger(cutoff) || cutoff < 0 || cutoff > end || end > 18 || !Array.isArray(weeks) ||
            historical && league.status !== 'complete') return unavailable('A season-specific Sleeper draft is required.');
        const played = league.settings?.last_scored_leg;
        const canScore = cutoff >= start && (league.status === 'complete' && played == null || Number.isInteger(played) && played >= cutoff) &&
            league.type !== 'chopped' && league.leagueSkin?.type !== 'chopped' && !root.App?.Chopped?.isChopped?.(league);
        if (!includeTrades && (!canScore || !allWeeks && !verifiedGames(league,weeks,cutoff).length)) return unavailable('');
        const json = reader({signal,force,now,fetcher}), url = base+'draft/'+draftId;
        try {
            const draft = await json(url, 'Draft order', true);
            if (draft.status !== 'complete' || id(draft.league_id) !== lid || id(draft.draft_id) !== draftId) return unavailable('Draft order unverified.');
            const picks = loadedPicks || await json(url+'/picks', 'Selections');
            const index = selectionIndex(league,draft,picks);
            if (!index) return unavailable('Draft slots could not be verified.');
            const sources = [{label:league.season+' draft order',url},{label:league.season+' selections',url:url+'/picks'}];
            let transfers, warning='';
            if (includeTrades) {
                try { transfers = pickTransfers(league,draft,index,await json(url+'/traded_picks', 'Traded picks')); }
                catch (_) { aborted(signal); }
                if (!transfers) warning = league.season + ' traded picks could not be verified.';
            }
            const stories = followupArticles(league,draft,index,transfers,weeks,allWeeks ? start : cutoff,canScore ? cutoff : -1,sources,historical);
            aborted(signal);
            return { status:warning ? 'partial' : 'ready', stories, warning };
        } catch (_) {
            aborted(signal);
            return { status:'error',stories:[],warning:league.season + ' draft selections could not load.' };
        }
    }
    function seasonsFor(league, weeks, priorSeasons) {
        const chosen = [{ league, weeks }], seen = new Set([leagueId(league)]);
        let cursor = league;
        while (chosen.length < 25) {
            const previous = id(cursor?.previous_league_id);
            const matches = priorSeasons.filter(entry => leagueId(entry?.league) === previous && Number(entry.league.season) < Number(cursor.season));
            if (!previous || seen.has(previous) || matches.length !== 1) break;
            chosen.push(matches[0]); seen.add(previous); cursor = matches[0].league;
        }
        return chosen;
    }
    function observed(entry, throughWeek, historical) {
        const { league, weeks } = entry;
        const start = positive(league.settings?.start_week) || 1;
        const playoff = positive(league.settings?.playoff_week_start);
        const end = playoff ? Math.min(18, playoff - 1) : 18;
        const complete = league.status === 'complete';
        const cutoff = historical ? end : Math.min(end, positive(throughWeek) || 0);
        const no = message => ({ message });
        if (historical && !complete) return no('The archived season is not marked complete.');
        if (cutoff - start + 1 < 4) return no('At least four completed regular-season weeks are needed before comparing draft contributions.');
        if (!Array.isArray(league.rosters) || league.rosters.length < 2) return no('Season-specific roster ownership is not available.');
        const rosterIds = league.rosters.map(roster => id(roster.roster_id));
        if (rosterIds.some(rid => !rid) || new Set(rosterIds).size !== rosterIds.length) return no('The season’s roster assignments are ambiguous.');
        const players = new Map(), missing = new Set();
        for (let week = start; week <= cutoff; week++) {
            const matches = (Array.isArray(weeks) ? weeks : []).filter(entry => Number(entry?.week) === week);
            if (matches.length !== 1 || !Array.isArray(matches[0].rows)) return no(`The loaded regular-season results are incomplete at Week ${week}.`);
            const rows = matches[0].rows, seenRosters = new Set(), seenPlayers = new Set();
            if (rows.length !== rosterIds.length) return no(`Week ${week} does not contain every roster.`);
            for (const row of rows) {
                const rid = id(row?.roster_id), total = row?.custom_points == null ? row?.points : row.custom_points;
                if (!rosterIds.includes(rid) || seenRosters.has(rid) || !finite(total) || !Array.isArray(row.starters)) return no(`Week ${week} does not have verified lineup results for every roster.`);
                seenRosters.add(rid);
                for (const raw of row.starters) {
                    const pid = string(raw);
                    if (!pid || pid === '0') continue;
                    // A player appearing twice or with a missing point value is
                    // unavailable for this comparison, never a zero-point bust.
                    if (seenPlayers.has(pid) || !finite(row.players_points?.[pid])) { missing.add(pid); continue; }
                    seenPlayers.add(pid);
                    const saved = players.get(pid) || { points: 0, starts: 0 };
                    saved.points += row.players_points[pid]; saved.starts++;
                    players.set(pid, saved);
                }
            }
        }
        missing.forEach(pid => players.delete(pid));
        return { players, start, cutoff, complete, weekCount: cutoff - start + 1 };
    }
    function person(league, pick) {
        const rid = id(pick.roster_id), rosters = league.rosters.filter(roster => id(roster.roster_id) === rid);
        if (rosters.length !== 1) return null;
        const roster = rosters[0], ownerId = string(roster.owner_id) || null;
        // A changed owner or delegated pick cannot be silently credited to the
        // current holder of that roster. Draft-slot ownership is never consulted.
        if (pick.picked_by && string(pick.picked_by) !== ownerId) return null;
        const user = (league.users || []).find(user => string(user.user_id) === ownerId);
        const identity = root.WrWireIdentity?.resolve(league, rid) || {
            ownerId, ownerName: user?.display_name || user?.username || null,
            teamName: user?.metadata?.team_name || user?.display_name || user?.username || `Team ${rid}`,
            ownerKnown: !!(user?.display_name || user?.username),
        };
        // Without a selecting account, the receiving roster is documented but
        // its draft-day owner is not. Keep the roster; withhold personal credit.
        return { ...identity, ...(!pick.picked_by ? { ownerId: null, ownerName: null, ownerKnown: false } : {}), rosterId: rid, teamSeason: string(league.season) };
    }
    function draftPlayers(league, draft, picks, evidence) {
        if (!Array.isArray(picks) || !picks.length) return [];
        const seenPlayers = new Set(), seenPicks = new Set(), valid = [];
        const teams = positive(draft.settings?.teams) || league.rosters.length;
        for (const pick of picks) {
            const pid = string(pick?.player_id), pickNo = positive(pick?.pick_no), round = positive(pick?.round);
            if (!pid || !pickNo || !round || string(pick.draft_id) !== string(draft.draft_id) || seenPlayers.has(pid) || seenPicks.has(pickNo)) return [];
            seenPlayers.add(pid); seenPicks.add(pickNo);
            if (pick.metadata?.player_id != null && string(pick.metadata.player_id) !== pid) continue;
            if (![null, undefined, false, 0, '0', 'false'].includes(pick.is_keeper)) continue;
            if (Math.ceil(pickNo / teams) !== round) continue;
            const contribution = evidence.players.get(pid), participant = person(league, pick);
            const name = [pick.metadata?.first_name, pick.metadata?.last_name].filter(value => typeof value === 'string' && value.trim()).join(' ').trim();
            const position = string(pick.metadata?.position).toUpperCase();
            if (!name || !['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB'].includes(position) || !participant || !contribution || contribution.starts < 4) continue;
            valid.push({ pid, pickNo, round, name, position, participant, ...contribution, average: contribution.points / contribution.starts });
        }
        return valid;
    }
    const owner = player => player.participant.ownerName || `the roster receiving pick No. ${player.pickNo}`;
    const caveat = 'These are observed season starting-lineup points wherever the player was started, including after trades. Fantasy starts are lineup selections, not NFL games started. Bench production is unavailable. No injury cause, owner skill, ADP grade or retained return is inferred.';
    function storyFor(league, draft, evidence, sources, historical, type, title, body, players, detail) {
        const season = string(league.season);
        const labels = { value: 'The later-pick win', doover: 'Draft do-over', workload: 'The lineup gap', late: 'Late-round contributor' };
        return {
            id: `draft:${leagueId(league)}:${draft.draft_id}:${type}:${players.map(player => player.pid).join(':')}`,
            kind: 'feature', category: labels[type], featureType: type, feature: true,
            documentary: historical || evidence.complete, eventSeason: Number(season), season, leagueId: leagueId(league), week: evidence.cutoff,
            label: `${season} · ${labels[type].toUpperCase()}`, text: `${season}: ${title}`, body,
            related: [{ label: 'What the numbers mean', text: caveat }, { label: 'Why this comparison', text: detail }],
            participants: [...new Map(players.map(player => [player.participant.ownerId || player.participant.rosterId, player.participant])).values()],
            rosterIds: [...new Set(players.map(player => player.participant.rosterId))],
            evidence: { metric: 'starting-lineup points', startWeek: evidence.start, throughWeek: evidence.cutoff, position: players[0].position, draftId: string(draft.draft_id), players: players.map(player => ({ playerId: player.pid, name: player.name, pick: player.pickNo, points: Math.round(player.points * 100) / 100, starts: player.starts, average: Math.round(player.average * 100) / 100 })) },
            sources: uniqueSources(sources),
        };
    }
    function articles(league, draft, players, evidence, sources, historical) {
        const teams = positive(draft.settings?.teams) || league.rosters.length, pairs = [], stories = [];
        for (const early of players) for (const late of players) {
            const gap = late.points - early.points, rateGap = late.average - early.average;
            if (early.position === late.position && late.pickNo - early.pickNo >= teams && early.participant.rosterId !== late.participant.rosterId && gap >= 10) pairs.push({ early, late, gap, rateGap });
        }
        const comparable = pairs.filter(pair => Math.abs(pair.late.starts - pair.early.starts) <= 2 && Math.min(pair.late.starts, pair.early.starts) / Math.max(pair.late.starts, pair.early.starts) >= 0.75 && pair.rateGap >= 3)
            .sort((a, b) => b.rateGap - a.rateGap || b.gap - a.gap || a.late.pickNo - b.late.pickNo);
        const used = new Set(), scope = `Weeks ${evidence.start}–${evidence.cutoff}`;
        for (const pair of comparable) {
            if (stories.length >= 2) break;
            const { early, late, rateGap } = pair;
            if (used.has(late.pid) || used.has(early.pid)) continue;
            const type = stories.length ? 'doover' : 'value';
            const title = type === 'value' ? `${late.name} made the later pick look good` : `${early.name} or ${late.name}? A draft-room do-over`;
            const first = type === 'value'
                ? `${owner(late)} selected ${late.name} in Round ${late.round} (No. ${late.pickNo}). Over ${scope}, the ${late.position} averaged ${fmt(late.average)} points per fantasy start, against ${fmt(early.average)} for ${early.name}, taken ${late.pickNo - early.pickNo} picks earlier by ${owner(early)}.`
                : `${owner(early)} took ${early.name} at No. ${early.pickNo}; ${owner(late)} landed ${late.name} at No. ${late.pickNo}. Across ${scope}, the later ${late.position} pick averaged ${fmt(rateGap)} more points per fantasy start.`;
            const second = `${late.name}: ${fmt(late.points)} points in ${late.starts} fantasy starts. ${early.name}: ${fmt(early.points)} in ${early.starts}.`;
            stories.push(storyFor(league, draft, evidence, sources, historical, type, title, `${first}\n\n${second}`, [late, early], 'Same draft and position; at least a round apart. Both have four or more verified fantasy starts, counts differ by at most two and the smaller count is at least 75% of the larger. The later pick leads by at least 3 points per start and 10 total starting-lineup points. These are different NFL weeks, not a head-to-head player simulation.'));
            used.add(late.pid); used.add(early.pid);
        }
        const workload = pairs.filter(pair => Math.abs(pair.late.starts - pair.early.starts) > 2 && pair.late.starts > pair.early.starts && !used.has(pair.late.pid) && !used.has(pair.early.pid)).sort((a, b) => b.gap - a.gap || a.late.pickNo - b.late.pickNo)[0];
        if (workload) {
            const { early, late, gap } = workload;
            stories.push(storyFor(league, draft, evidence, sources, historical, 'workload', `${late.name} and ${early.name}: mind the lineup gap`,
                `${owner(late)}’s Round ${late.round} selection ${late.name} supplied ${fmt(late.points)} lineup points in ${scope}; ${owner(early)}’s Round ${early.round} pick ${early.name} supplied ${fmt(early.points)}. The ${fmt(gap)}-point gap has a qualifier: ${late.starts} fantasy starts against ${early.starts}.\n\nPer fantasy start: ${fmt(late.average)} for ${late.name}, ${fmt(early.average)} for ${early.name}.`,
                [late, early], 'Same draft and position, at least one round apart, but more than two fantasy starts separate the players. This is deliberately a workload comparison, not a value award. The source does not explain why either player was started less often.'));
            used.add(late.pid); used.add(early.pid);
        }
        const rounds = positive(draft.settings?.rounds), lateCandidates = rounds ? players.filter(player => player.round > Math.ceil(rounds / 2) && player.starts >= Math.max(4, Math.ceil(evidence.weekCount / 2)) && !used.has(player.pid)).flatMap(player => {
            const peers = players.filter(peer => peer.position === player.position).map(peer => peer.average).sort((a, b) => a - b);
            const middle = Math.floor(peers.length / 2), median = peers.length % 2 ? peers[middle] : (peers[middle - 1] + peers[middle]) / 2;
            return peers.length >= 4 && player.average >= median + 2 ? [{ player, median, count: peers.length }] : [];
        }).sort((a, b) => (b.player.average - b.median) - (a.player.average - a.median) || b.player.round - a.player.round) : [];
        if (lateCandidates.length) {
            const { player, median, count } = lateCandidates[0];
            stories.push(storyFor(league, draft, evidence, sources, historical, 'late', `${player.name} brought something back from Round ${player.round}`,
                `${owner(player)} selected ${player.name} at No. ${player.pickNo}, in the second half of this ${rounds}-round draft. Across ${scope}, the ${player.position} supplied ${fmt(player.points)} lineup points in ${player.starts} fantasy starts.\n\nThat ${fmt(player.average)} average beat the ${fmt(median)} median for the ${count} drafted ${player.position}s with at least four verified fantasy starts.`,
                [player], 'A pick from the second half of this draft, used in at least half the checked weeks. Its average leads the median of at least four drafted same-position players with four verified fantasy starts by at least 2 points. This is a scoped contributor comparison, not an all-time steal ranking.'));
        }
        return stories;
    }
    function ownerNotebooks(records) {
        const owners = new Map();
        for (const record of records) for (const player of record.players) {
            const account = player.participant.ownerId;
            if (!account || !player.participant.ownerKnown) continue;
            if (!owners.has(account)) owners.set(account, { ownerId: account, ownerName: player.participant.ownerName, seasons: new Map() });
            const book = owners.get(account), season = string(record.league.season);
            if (!book.seasons.has(season)) book.seasons.set(season, { season, leagueId: leagueId(record.league), throughWeek: record.evidence.cutoff, teamName: player.participant.teamName, picks: [], sources: record.sources });
            book.seasons.get(season).picks.push({ name: player.name, playerId: player.pid, position: player.position, round: player.round, pick: player.pickNo, points: Math.round(player.points * 100) / 100, starts: player.starts, average: Math.round(player.average * 100) / 100 });
        }
        return [...owners.values()].map(book => ({ ...book, seasons: [...book.seasons.values()].sort((a, b) => Number(b.season) - Number(a.season)).map(season => ({ ...season, picks: season.picks.sort((a, b) => a.pick - b.pick) })) })).sort((a, b) => a.ownerName.localeCompare(b.ownerName));
    }
    function opinionFor(receipt, angle, title, paragraphs) {
        return { ...receipt, id: `${receipt.id}:opinion:${angle}`, opinion: true, desk: 'draft', category: 'Draft opinion', featureType: 'opinion', opinionAngle: angle,
            label: 'DRAFT DESK · OPINION', timingLabel: `${receipt.season} retrospective · Weeks ${receipt.evidence.startWeek}–${receipt.evidence.throughWeek}`,
            text: title, body: paragraphs.join('\n\n'),
            related: [{ label: 'Draft picks and lineup points', text: receipt.evidence.players.map(p =>
                'No. ' + p.pick + ' · ' + p.name + ' · ' + fmt(p.points)).join(' / ') }, ...(receipt.related || [])],
        };
    }
    function draftOpinions(records) {
        // Opinion is a separate editorial layer. Every claim below is grounded
        // in a qualified receipt; none broadens the underlying player sample.
        const candidates = [], repeated = new Map();
        for (const record of records) {
            for (const receipt of record.stories) {
                const [later, earlier] = receipt.evidence.players;
                if (receipt.featureType === 'value') candidates.push(opinionFor(receipt, 'price', `A ${later.pick - earlier.pick}-pick discount on ${later.name}`, [
                    `${later.name} was the better value in this pair. The later pick outscored ${earlier.name} by ${fmt(later.points / later.starts - earlier.points / earlier.starts)} points per fantasy start.`,
                    `The split was ${fmt(later.average)} over ${later.starts} starts for ${later.name}, against ${fmt(earlier.average)} over ${earlier.starts} for ${earlier.name}.`,
                    'Starts count across the league, including after trades.',
                ]));
                if (receipt.featureType === 'workload') candidates.push(opinionFor(receipt, 'workload', `Give ${earlier.name} a fair comparison`, [
                    `${later.name} had ${later.starts} fantasy starts to ${earlier.name}’s ${earlier.starts}. I’d judge the two picks on points per start.`,
                    `${later.name} averaged ${fmt(later.average)} and ${earlier.name} averaged ${fmt(earlier.average)} across all teams.`,
                    `The lineup records don’t say why ${earlier.name} started less often.`,
                ]));
                if (receipt.featureType === 'late') candidates.push(opinionFor(receipt, 'late', `${later.name} made a late pick count`, [
                    `At No. ${later.pick}, I’d take ${fmt(later.average)} points per start over ${later.starts} fantasy starts.`,
                    `That average beat the median for drafted players at the same position by at least two points.`,
                    'Starts count across the league, including any made after a trade.',
                ]));
            }
            const rounds = positive(record.draft.settings?.rounds), end = Math.min(18, (positive(record.league.settings?.playoff_week_start) || 19) - 1);
            if (!rounds || !record.evidence.complete || record.evidence.cutoff !== end) continue;
            for (const player of record.players) {
                if (!player.participant.ownerId || !player.participant.ownerKnown || player.round <= Math.ceil(rounds / 2) || player.starts < Math.max(4, Math.ceil(record.evidence.weekCount / 2))) continue;
                const peers = record.players.filter(peer => peer.position === player.position).map(peer => peer.average).sort((a, b) => a - b);
                const middle = Math.floor(peers.length / 2), median = peers.length % 2 ? peers[middle] : (peers[middle - 1] + peers[middle]) / 2;
                if (peers.length < 4 || player.average < median + 2) continue;
                const rows = repeated.get(player.participant.ownerId) || [];
                rows.push({ record, player, median, peers: peers.length }); repeated.set(player.participant.ownerId, rows);
            }
        }
        for (const rows of repeated.values()) {
            const bestBySeason = new Map();
            for (const row of rows) {
                const season = string(row.record.league.season), saved = bestBySeason.get(season);
                if (!saved || row.player.average - row.median > saved.player.average - saved.median) bestBySeason.set(season, row);
            }
            const selected = [...bestBySeason.values()].sort((a, b) => Number(b.record.league.season) - Number(a.record.league.season)).slice(0, 3);
            if (selected.length < 2) continue;
            const newest = selected[0], { record, player } = newest;
            const receipt = storyFor(record.league, record.draft, record.evidence, selected.flatMap(row => row.record.sources), true, 'late', '', '', [player], 'At least two fully checked completed regular seasons for one selecting account. In each season, a second-half pick made at least half of the checked lineups and beat its own season’s same-position median by at least 2 points per fantasy start. Each median includes at least four drafted players with four verified starts. Seasons are assessed separately under their original scoring; the examples do not describe every pick or prove a repeatable drafting edge.');
            const opinion = opinionFor(receipt, 'notebook', `${player.participant.ownerName} found value late in more than one draft`, [
                `Among ${player.participant.ownerName}’s later picks, these ${selected.length} went on to beat the median for drafted players at their positions. Each came in the second half of its draft.`,
                selected.map(row => `${row.record.league.season}: ${row.player.name}, Round ${row.player.round} — ${fmt(row.player.average)} points per fantasy start in ${row.player.starts} starts, against the position median of ${fmt(row.median)}.`).join(' '),
                'Starts count across the league, including any made after a trade.',
            ]);
            opinion.eventSeasons = selected.map(row => string(row.record.league.season));
            opinion.timingLabel = `${opinion.eventSeasons.at(-1)}–${opinion.eventSeasons[0]} retrospective · Completed regular seasons`;
            opinion.related = receipt.related;
            opinion.participants = selected.map(row => row.player.participant);
            opinion.rosterIds = [...new Set(opinion.participants.map(person => person.rosterId))];
            opinion.evidence = { ...opinion.evidence, metric: 'separate season position comparisons', seasons: selected.map(row => ({ season: string(row.record.league.season), leagueId: leagueId(row.record.league), playerId: row.player.pid, name: row.player.name, pick: row.player.pickNo, round: row.player.round, starts: row.player.starts, average: Math.round(row.player.average * 100) / 100, median: Math.round(row.median * 100) / 100, comparisonPlayers: row.peers, startWeek: row.record.evidence.start, throughWeek: row.record.evidence.cutoff })) };
            candidates.push(opinion);
        }
        const priority = { notebook: 0, price: 1, workload: 2, late: 3 }, angles = new Set();
        return candidates.sort((a, b) => priority[a.opinionAngle] - priority[b.opinionAngle] || Number(b.season) - Number(a.season) || a.id.localeCompare(b.id)).filter(story => {
            if (angles.has(story.opinionAngle)) return false;
            angles.add(story.opinionAngle); return true;
        }).slice(0, 3);
    }
    async function load({ league, weeks = [], priorSeasons = [], throughWeek, signal, force = false, maxSeasons = 8, includeFollowups = false,
        onProgress = () => {}, fetcher = (...args) => root.fetch(...args), now = Date.now } = {}) {
        aborted(signal);
        const methods = [
            'Value comparisons use the same draft and position, similar fantasy-start counts, and points per fantasy start. Lineup-gap stories explicitly separate different workloads; they are not judgments of owner skill.',
            'Only documented starters’ player scores count. Both players need four verified fantasy starts. Zero and negative scores count; missing scores do not. Bench points and commissioner adjustments to roster totals are not allocated to players.',
            'These are observed season totals, not post-draft return, an ADP grade or a career ranking. Keepers and auction drafts are excluded. No injury, benching or trade cause is inferred.',
            'The selected edition keeps its completed-week cutoff; linked prior seasons require every regular-season week.',
            'Draft Desk opinions are retrospective judgments tied to verified receipts. Cross-season notebooks compare each year within its own scoring and position group; selected successes are not a whole-draft grade or proof of owner skill.',
        ];
        const empty = { status: 'unavailable', message: '', stories: [], opinions: [], ownerHistories: [], sources: [], coverage: methods, checkedSeasons: [], progress: { checked: 0, total: 0, available: 0, remaining: 0 } };
        if (!leagueId(league) || !/^\d{4}$/.test(string(league?.season)) || (league.sport && league.sport !== 'nfl')) return { ...empty, message: 'Choose a Sleeper football league with loaded season results to open draft receipts.' };
        const all = seasonsFor(league, weeks, Array.isArray(priorSeasons) ? priorSeasons : []);
        const selected = all.slice(0, Math.min(25, positive(maxSeasons) || 8));
        if (includeFollowups) methods.unshift(
            'Starter impact shows the latest pick in each winning lineup whose points exceeded the final margin. The comparison leaves that slot empty.',
            'Traded picks use the draft’s original slot, last recorded transfer and completed selection. Earlier transfers and other assets may be absent.');
        const records = new Map(), outcomes = new Map(), additions = new Map();
        const snapshot = loading => {
            const checkedSeasons = selected.map(entry => outcomes.get(leagueId(entry.league))).filter(Boolean);
            const checked = [...records.values()].sort((a, b) => Number(b.league.season) - Number(a.league.season));
            const stories = checkedSeasons.flatMap(entry => {
                const added = additions.get(entry.leagueId)?.stories || [];
                const starters = added.filter(s => s.featureType === 'starter'), traded = added.filter(s => s.featureType === 'traded');
                return [...starters.slice(0,1), ...traded.slice(0,1), ...(records.get(entry.leagueId)?.stories || []), ...starters.slice(1), ...traded.slice(1)];
            });
            const opinions = draftOpinions(checked), ownerHistories = ownerNotebooks(checked);
            const failed = checkedSeasons.some(entry => entry.status === 'error' || ['partial','error'].includes(additions.get(entry.leagueId)?.status));
            const useful = stories.length || ownerHistories.length;
            return { status: loading ? 'loading' : useful ? failed ? 'partial' : 'ready' : failed ? 'error' : 'unavailable',
                message: loading ? `Checking drafts · ${checkedSeasons.length} of ${selected.length}` : useful ? failed ? 'Some draft records could not be verified.' : '' : failed ? 'Draft records unavailable.' : 'No verified draft stories.',
                stories, opinions, ownerHistories, sources: uniqueSources([...checked.flatMap(record => record.sources), ...stories.flatMap(story => story.sources)]), checkedSeasons,
                coverage: methods.concat(checkedSeasons.map(entry => `${entry.season}: ${entry.message}`)),
                progress: { checked: checkedSeasons.length, total: selected.length, available: all.length, remaining: all.length - selected.length },
            };
        };
        const emit = () => { aborted(signal); onProgress(copy(snapshot(true))); };
        const json = reader({signal,force,now,fetcher});
        let cursor = 0;
        async function worker() {
            while (cursor < selected.length) {
                aborted(signal);
                const entry = selected[cursor++], sourceLeague = entry.league, season = string(sourceLeague.season), historical = leagueId(sourceLeague) !== leagueId(league);
                const finish = (status, message) => {
                    const followups = additions.get(leagueId(sourceLeague));
                    if (status === 'unavailable' && followups?.stories?.length) status = 'checked';
                    outcomes.set(leagueId(sourceLeague), { season, leagueId: leagueId(sourceLeague), status,
                        message: [message, followups?.warning].filter(Boolean).join(' ') });
                    emit();
                };
                const evidence = observed(entry, throughWeek, historical);
                const revisit = async loadedPicks => {
                    if (!includeFollowups || !sourceLeague.draft_id) return;
                    const result = await loadFollowups({ league:sourceLeague, weeks:entry.weeks, throughWeek, historical, signal, force,
                        allWeeks:true, includeTrades:true, now, fetcher, loadedPicks });
                    additions.set(leagueId(sourceLeague), result);
                };
                if (evidence.message) { await revisit(); finish('unavailable', evidence.message); continue; }
                try {
                    const draftUrl = `${base}league/${leagueId(sourceLeague)}/drafts`;
                    const drafts = await json(draftUrl, `${season} drafts`);
                    const supported = drafts.filter(draft => id(draft?.draft_id) && string(draft.league_id) === leagueId(sourceLeague) && string(draft.season) === season && draft.status === 'complete' && draft.season_type === 'regular' && (!draft.sport || draft.sport === 'nfl') && ['snake', 'linear'].includes(draft.type));
                    const primary = id(sourceLeague.draft_id);
                    const matches = primary ? supported.filter(draft => string(draft.draft_id) === primary) : supported.length === 1 ? supported : [];
                    if (matches.length !== 1) { finish('unavailable', 'A single completed primary snake or linear draft could not be verified. Supplemental drafts and auction prices are not compared.'); continue; }
                    const draft = matches[0], picksUrl = `${base}draft/${draft.draft_id}/picks`;
                    const sources = [{ label: `${season} draft metadata`, url: draftUrl }, { label: `${season} draft picks and receiving rosters`, url: picksUrl }];
                    const picks = await json(picksUrl, `${season} draft picks`);
                    await revisit(picks);
                    for (let week = evidence.start; week <= evidence.cutoff; week++) sources.push({ label: `${season} Week ${week} loaded lineup scores`, url: `${base}league/${leagueId(sourceLeague)}/matchups/${week}` });
                    const players = draftPlayers(sourceLeague, draft, picks, evidence);
                    const stories = articles(sourceLeague, draft, players, evidence, sources, historical);
                    records.set(leagueId(sourceLeague), { league: sourceLeague, draft, players, evidence, sources, stories });
                    finish('checked', `Checked Weeks ${evidence.start}–${evidence.cutoff}; ${players.length} picks have at least four verified fantasy starts. ${stories.length ? `${stories.length} distinct receipts qualified.` : 'No comparison met the story threshold; eligible picks remain in owner notebooks.'}`);
                } catch (error) {
                    aborted(signal); finish('error', error.message || 'Draft records could not load.');
                }
            }
        }
        emit();
        await Promise.all(Array.from({ length: Math.min(2, selected.length) }, worker));
        aborted(signal);
        return snapshot(false);
    }
    function matches(story, { search = '', ownerFilter = null, league, season = 'all', category = 'all' } = {}) {
        if (season !== 'all' && string(story.season) !== string(season) && !(story.eventSeasons || []).some(year => string(year) === string(season))) return false;
        if (category !== 'all' && story.featureType !== category) return false;
        if (ownerFilter) {
            const ownerId = string(ownerFilter.ownerId), rosterId = string(ownerFilter.rosterId);
            if (!(story.participants || []).some(person => ownerId ? string(person.ownerId) === ownerId : string(story.leagueId) === leagueId(league) && string(person.rosterId) === rosterId)) return false;
        }
        const text = [story.text, story.body, story.category, story.label, ...(story.participants || []).flatMap(person => [person.ownerName, person.teamName]), ...(story.related || []).map(item => item.text)].filter(Boolean).join(' ').toLocaleLowerCase();
        return string(search).trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every(term => text.includes(term));
    }
    root.WrWireDraftHistory = { load, loadFollowups, matches };
})(typeof window !== 'undefined' ? window : globalThis);
