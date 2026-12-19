// Team comparison totals are known value sums, with separate coverage flags.
// Pick ownership and draft progress are independent evidence.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
    const valueOf = value => finite(value) !== null && value >= 0 ? value : null;
    const id = value => value == null ? '' : String(value).trim();
    const playerId = value => id(value) !== '' && id(value) !== '0' ? id(value) : null;
    const yearOf = value => /^\d{4}$/.test(String(value ?? '')) ? Number(value) : null;
    const roundsOf = value => value != null && value !== '' && Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 100 ? Number(value) : null;
    const defaultPositions = ['QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'DL', 'LB', 'DB'];
    const aliases = { DT: 'DL', DE: 'DL', NT: 'DL', EDGE: 'DL', ILB: 'LB', OLB: 'LB', MLB: 'LB', CB: 'DB', S: 'DB', SS: 'DB', FS: 'DB', DST: 'DEF', 'D/ST': 'DEF', 'D-ST': 'DEF' };

    function summarize(options) {
        const { roster, playersData = {}, values = {}, normPos, positions = defaultPositions } = options || {};
        const players = [...new Set((Array.isArray(roster?.players) ? roster.players : []).map(playerId).filter(Boolean))];
        const rooms = [...new Set((Array.isArray(positions) ? positions : defaultPositions).map(pos => String(pos).toUpperCase()).filter(Boolean))];
        const posTotals = Object.fromEntries(rooms.map(pos => [pos, 0]));
        const posComplete = Object.fromEntries(rooms.map(pos => [pos, players.length > 0]));
        const known = new Map();
        let total = 0, ageTotal = 0, ageCount = 0, unknownPosition = false;
        players.forEach(pid => {
            const value = valueOf(values[pid]);
            if (value !== null) { known.set(pid, value); total += value; }
            const player = playersData[pid];
            const age = finite(player?.age);
            if (age > 0) { ageTotal += age; ageCount++; }
            const rawPos = String(player?.position || '').toUpperCase();
            let position = aliases[rawPos] || rawPos;
            if (typeof normPos === 'function' && rawPos) {
                try { position = normPos(rawPos) || position; } catch (_) { /* use metadata position */ }
            }
            position = String(position || '').toUpperCase();
            position = aliases[position] || position;
            if (!position || ['?', 'UNKNOWN', 'UNK', 'N/A'].includes(position)) unknownPosition = true;
            else if (Object.hasOwn(posTotals, position)) {
                if (value === null) posComplete[position] = false;
                else posTotals[position] += value;
            }
        });
        // A player with no position may belong to any room. It cannot support
        // a room advantage simply because that player's value was omitted.
        if (unknownPosition) rooms.forEach(pos => { posComplete[pos] = false; });
        const rawStarters = Array.isArray(roster?.starters) ? roster.starters : [];
        const starters = rawStarters.map(playerId);
        const uniqueStarters = [...new Set(starters.filter(Boolean))];
        const playerSet = new Set(players);
        const starterTotal = uniqueStarters.reduce((sum, pid) => sum + (playerSet.has(pid) ? known.get(pid) ?? 0 : 0), 0);
        const starterComplete = starters.length > 0 && uniqueStarters.length === starters.length
            && uniqueStarters.every(pid => playerSet.has(pid) && known.has(pid));
        const settings = roster?.settings || {};
        const recordNumber = key => {
            const value = finite(settings[key]) ?? finite(roster?.[key]);
            return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
        };
        const points = key => {
            const whole = finite(settings[key]);
            if (whole === null) return null;
            const fraction = settings[key + '_decimal'];
            if (fraction != null && finite(fraction) === null) return null;
            return whole + (fraction ?? 0) / 100;
        };
        return {
            total, starterTotal, benchTotal: total - starterTotal,
            playerCount: players.length, knownValueCount: known.size,
            complete: players.length > 0 && known.size === players.length, starterComplete,
            averageAge: ageCount ? ageTotal / ageCount : null,
            posTotals, posComplete,
            record: { wins: recordNumber('wins'), losses: recordNumber('losses'), ties: recordNumber('ties') },
            pointsFor: points('fpts'), pointsAgainst: points('fpts_against'),
        };
    }

    function rank(profiles, metric = 'total') {
        const coverage = { total: 'complete', starterTotal: 'starterComplete', totalAssets: 'assetsComplete' }[metric];
        const rows = (Array.isArray(profiles) ? profiles : []).map((profile, index) => ({
            profile, index, value: valueOf(profile?.[metric]),
            valid: !!coverage && profile?.[coverage] === true && valueOf(profile?.[metric]) !== null,
        }));
        rows.sort((a, b) => Number(b.valid) - Number(a.valid) || (a.valid ? b.value - a.value : 0) || a.index - b.index);
        return rows.map((row, index) => ({
            profile: row.profile,
            rank: row.valid ? rows.findIndex(other => other.valid && other.value === row.value) + 1 : null,
            tied: row.valid && (rows[index - 1]?.valid && rows[index - 1].value === row.value || rows[index + 1]?.valid && rows[index + 1].value === row.value) || false,
        }));
    }

    // The NFL week counter restarts in preseason and postseason. Archived
    // seasons are complete regardless of the current calendar's week number.
    function completedThroughWeek(options) {
        const { season, nflState = {}, leagueWeek } = options || {};
        const year = yearOf(season), nflYear = yearOf(nflState?.season);
        if (year === null) return 0;
        if (nflYear !== null && year < nflYear) return 18;
        if (nflYear !== null && year > nflYear) return 0;
        const sameSeason = year === nflYear;
        if (sameSeason && nflState.season_type === 'post') return 18;
        if (sameSeason && nflState.season_type === 'pre') return 0;
        const validWeek = value => value != null && value !== '' && Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 19 ? Number(value) : null;
        const week = validWeek(leagueWeek) ?? (sameSeason ? validWeek(nflState.display_week) ?? validWeek(nflState.week) : null);
        return week === null ? 0 : Math.max(0, Math.min(18, week - 1));
    }

    function meetingScore(row) {
        return finite(row?.custom_points ?? row?.points);
    }

    // MFL enumerates every right, including multiple copies. Only unmade
    // board selections and explicitly reported future picks can be traded.
    function mflContext(league) {
        if (!league?._mfl) return null;
        const season = yearOf(league.season), future = league._mflFuturePicks;
        const boards = (league.drafts || []).filter(d => Number(d.season) === season && Array.isArray(d._slots));
        if (!boards.length && !future) return null;
        const rights = [], depths = {};
        for (const draft of boards) {
            for (const s of draft._slots) {
                if (s.player_id || !s.roster_id || draft.status === 'complete') continue;
                const slot = Number(s.draft_slot);
                rights.push({season, round:s.round, owner_id:s.roster_id, roster_id:s.originalRosterId || s.roster_id,
                    pick_id:s.pick_id || [draft.draft_id,s.pick_no ?? s.round+'.'+slot].join('/'),
                    slot:Number.isInteger(slot) && slot > 0 ? slot : null, acquired:!!s._traded});
            }
        }
        for (const [owner, picks] of Object.entries(future || {})) for (const p of picks || []) {
            if (Number(p.season) <= season) continue;
            depths[p.season] = Math.max(depths[p.season] || 0,Number(p.round));
            rights.push({...p,owner_id:owner});
        }
        const rounds = Math.max(0,...boards.map(d => Number(d.settings?.rounds) || 0));
        const phase = boards.every(d => d.status === 'complete') ? 'complete'
            : boards.some(d => d.status === 'drafting') ? 'drafting' : 'pre_draft';
        const draft = rounds ? {draftId:league.draft_id || boards[0].draft_id,season,rounds,phase,consumed:[]} : null;
        return {_nativeDraft:{depths,futureKnown:!!future}, tradedPicks:rights, _pickFeedState:'ready',
            _draftInventory:draft,_draftInventoryState:draft ? 'ready' : 'unavailable'};
    }

    function draftCapital(options) {
        const { roster, league = {}, skin = {}, tradedPicks, rosterById = {}, getOwnerName, getPickValue } = options || {};
        const empty = note => ({ picks: [], totalValue: null, count: 0, byRound: {}, byYear: {}, topPicks: [], label: 'Picks unavailable', complete: false, valued: false, disabled: false, note });
        const format = String(skin?.type || ({ 0: 'redraft', 1: 'keeper', 2: 'dynasty', 3: 'chopped' })[league.settings?.type] || '').toLowerCase();
        const single = !['dynasty', 'keeper'].includes(format) || skin?.features?.showFuturePicks === false;
        if (single && !options.includeSeasonal) {
            return { ...empty('Future draft capital is not included in this format.'), label: 'Seasonal format', disabled: true };
        }
        if (!options.includeSeasonal && !['dynasty', 'keeper'].includes(format)) return empty('Draft format is unreported.');
        const rosterId = id(roster?.roster_id), season = yearOf(league.season);
        if (!rosterId || season === null) return empty('Draft ownership context is unavailable.');
        const feed = Array.isArray(league.tradedPicks) ? league.tradedPicks : Array.isArray(tradedPicks) ? tradedPicks : null;
        if (!feed) return empty('Pick ownership has not been imported.');
        if (league._pickFeedState === 'unavailable') return empty('Pick ownership is unavailable.');
        const leagueId = id(league.id || league.league_id);
        const knownRosters = new Set((league.rosters || []).map(item => id(item.roster_id)).filter(Boolean));
        if (knownRosters.size && !knownRosters.has(rosterId)) return empty('Roster is not in this league.');
        const nativeOnly = !!league._nativeDraft;
        if (league._mfl && !nativeOnly) return empty('Native draft ownership is unverified.');
        const transfers = new Map(), assigned = new Set();
        const model = App.DraftRights?.model(league, options.intel || App.LI);
        const rosterKey = raw => {
            const key = id(raw);
            if (knownRosters.has(key)) return key;
            const matched = (league.rosters || []).filter(r => key && id(r.owner_id) === key);
            return matched.length === 1 ? id(matched[0].roster_id) : key;
        };
        for (const pick of feed) {
            const year = yearOf(pick?.season), round = roundsOf(pick?.round);
            const original = rosterKey(pick?.roster_id), owner = rosterKey(pick?.owner_id);
            if (year === null || round === null || !original || !owner
                || (pick.league_id != null && leagueId && id(pick.league_id) !== leagueId)
                || (knownRosters.size && (!knownRosters.has(original) || !knownRosters.has(owner)))) return empty('Pick ownership contains an invalid source.');
            const native = id(pick?.pick_id ?? pick?.nativePickId);
            const key = [year, round, original, native].join(':');
            if (transfers.has(key) && transfers.get(key).owner !== owner) return empty('Pick ownership contains conflicting transfers.');
            assigned.add([year,round,original].join(':'));
            transfers.set(key, { year, round, original, owner, native, slot:pick.slot, acquired:pick.acquired });
        }
        const rawInventory = league._draftInventory;
        let inventory = null;
        if (rawInventory && id(rawInventory.draftId) && (!league.draft_id || id(league.draft_id) === id(rawInventory.draftId))
            && yearOf(rawInventory.season) === season && (league._draftInventoryState === 'ready' || (options.includeSaved && league._draftInventoryState === 'stale'))
            && ['pre_draft', 'drafting', 'complete'].includes(rawInventory.phase) && roundsOf(rawInventory.rounds) !== null
            && Array.isArray(rawInventory.consumed)) {
            const consumed = new Map();
            let valid = true;
            for (const pick of rawInventory.consumed) {
                const round = roundsOf(pick?.round), original = id(pick?.rosterId), player = id(pick?.playerId);
                const key = [round, original, id(pick.pick_id ?? pick.nativePickId)].join(':');
                if (round === null || round > Number(rawInventory.rounds) || !original || !player
                    || (knownRosters.size && !knownRosters.has(original)) || (consumed.has(key) && consumed.get(key) !== player)) { valid = false; break; }
                consumed.set(key, player);
            }
            if (valid && (rawInventory.phase !== 'pre_draft' || consumed.size === 0)) inventory = { ...rawInventory, rounds: Number(rawInventory.rounds), consumed };
        }
        const futureRounds = roundsOf(league.settings?.draft_rounds);
        const notes = [];
        const ownershipReady = (!league._pickFeedState || league._pickFeedState === 'ready') && !league._portfolioStale;
        if (!ownershipReady) notes.push('Pick ownership is stale.');
        if (!inventory) notes.push('Current draft progress is unverified; current picks are omitted.');
        if (nativeOnly ? !league._nativeDraft.futureKnown : futureRounds === null) notes.push('Future draft rounds are unreported.');
        const picks = [];
        const append = (year, round, original, native = '', source = {}) => {
            if (year === season && (inventory.consumed.has([round, original, native].join(':')) ||
                inventory.consumed.has([round, original, ''].join(':')) ||
                (!native && [...inventory.consumed.keys()].some(k => k.startsWith([round,original,''].join(':')))))) return;
            const slot = nativeOnly ? source.slot ?? null : year === season && !native ? App.DraftRights?.slot(inventory, original, round, knownRosters.size) ?? null : null;
            const own = original === rosterId && !(nativeOnly && source.acquired);
            let from = null;
            if (!own && original !== rosterId) {
                const sourceRoster = rosterById[original] || (league.rosters || []).find(item => id(item.roster_id) === original);
                if (typeof getOwnerName === 'function') { try { from = getOwnerName(sourceRoster, 'Team ' + original); } catch (_) { /* fallback label */ } }
                from = from || 'Team ' + original;
            }
            let value = null;
            if (format === 'dynasty' && typeof getPickValue === 'function') {
                try { value = valueOf(getPickValue(year, round, slot)); } catch (_) { /* unpriced right */ }
            } else if (format === 'dynasty' && model) {
                const depth = year === season ? inventory.rounds : nativeOnly ? league._nativeDraft.depths[year] : model.rounds;
                value = App.DraftRights.price({ ...model, year, round, slot, rounds: depth, values: depth === model.rounds ? model.values : undefined });
            }
            const slotLabel = slot === null ? 'R' + round : round + '.' + String(slot).padStart(2, '0');
            const label = (year === season ? slotLabel : "'" + String(year).slice(-2) + ' ' + slotLabel) + (from ? ' via ' + from : '');
            picks.push({ year, round, own, value, label, slot, estimated: slot === null, fromRosterId: original, ownerRosterId: rosterId,
                nativePickId: native || null, key: [leagueId, year, round, original, native].join(':'), ...(from ? { from } : {}) });
        };
        for (let year = season; year <= season + (single ? 0 : 2); year++) {
            if (year === season && (!inventory || inventory.phase === 'complete')) continue;
            const rounds = year === season ? inventory.rounds : nativeOnly ? league._nativeDraft.depths[year] ?? null : futureRounds;
            if (rounds === null) continue;
            for (let round = 1; round <= rounds; round++) {
                // A provider may enumerate more than one native right for a single slot.
                // Those rows replace the generic right. Duplicate rows have already collapsed.
                if (!nativeOnly && !assigned.has([year,round,rosterId].join(':'))) append(year, round, rosterId);
                transfers.forEach(pick => { if (pick.year === year && pick.round === round && pick.owner === rosterId) append(year, round, pick.original, pick.native, pick); });
            }
        }
        const complete = ownershipReady && inventory !== null && league._draftInventoryState === 'ready' && (single || (nativeOnly ? league._nativeDraft.futureKnown : futureRounds !== null));
        const valued = format === 'dynasty' && (picks.length > 0 || complete) && picks.every(pick => pick.value !== null);
        if (format === 'keeper') notes.push('Keeper rights are unpriced without keeper costs and eligibility.');
        else if (!valued) notes.push('Some draft rights are unpriced.');
        const byRound = {}, byYear = {};
        picks.forEach(pick => { byRound[pick.round] = (byRound[pick.round] || 0) + 1; byYear[pick.year] = (byYear[pick.year] || 0) + 1; });
        const topPicks = picks.slice().sort((a, b) => (b.value ?? -1) - (a.value ?? -1) || a.year - b.year || a.round - b.round).slice(0, 4);
        return {
            picks, totalValue: valued ? picks.reduce((sum, pick) => sum + pick.value, 0) : null,
            count: picks.length, byRound, byYear, topPicks,
            label: picks.length + (complete ? ' picks' : ' known picks'),
            complete, valued, disabled: false, note: notes.join(' ') || 'Imported ownership and draft progress verified.',
        };
    }

    async function readDraftProgress(league, options = {}) {
        const id = String(league.id || league.league_id || '');
        const season = String(league.season || '');
        const contextKey = season + ':' + id;
        const previous = options.previous?.contextKey === contextKey ? options.previous : null;
        const unavailable = () => ({ contextKey, inventory: previous?.inventory, status: previous?.inventory ? 'stale' : 'unavailable', error: 'Could not verify draft progress. Retry pick sync.' });
        const current = options.isCurrent || (() => true);
        if (!id || !/^\d{4}$/.test(season) || league._espn || league._mfl || (league._source && league._source !== 'sleeper')) return unavailable();
        async function read(path) {
            if (!current()) throw Error('Account changed');
            const controller = new window.AbortController();
            const timer = setTimeout(() => controller.abort(), options.timeoutMs || 12000);
            try {
                const response = await (options.fetcher || window.fetch.bind(window))('https://api.sleeper.app/v1/' + path, { signal: controller.signal });
                if (!response.ok) throw Error('Draft unavailable');
                const data = await response.json();
                if (!current()) throw Error('Account changed');
                return data;
            } finally { clearTimeout(timer); }
        }
        try {
            const drafts = await read('league/' + encodeURIComponent(id) + '/drafts');
            if (!Array.isArray(drafts)) throw Error('Invalid drafts');
            const candidates = drafts.filter(draft => String(draft?.season) === season && (!draft.league_id || String(draft.league_id) === id));
            const draft = candidates.find(item => String(item.draft_id) === String(league.draft_id)) || (candidates.length === 1 ? candidates[0] : null);
            if (!draft?.draft_id || !['pre_draft', 'drafting', 'complete'].includes(draft.status)) throw Error('Draft not identified');
            const rounds = Number(draft.settings?.rounds);
            if (!Number.isInteger(rounds) || rounds < 1 || rounds > 100) throw Error('Draft rounds unavailable');
            if (draft.type === 'auction' && draft.status !== 'complete') throw Error('Auction allocations are not round-based pick rights');
            const inventory = { draftId: String(draft.draft_id), season, phase: draft.status, rounds, consumed: [] };
            const slotMap = { ...(draft.slot_to_roster_id || {}) };
            for (const [owner, slot] of Object.entries(draft.draft_order || {})) {
                const roster = (league.rosters || []).find(r => String(r.owner_id) === owner);
                if (roster && slotMap[slot] == null) slotMap[slot] = roster.roster_id;
            }
            inventory.byRoster = {};
            inventory.type = draft.type || null;
            inventory.reversalRound = draft.settings?.reversal_round || 0;
            for (const [slot, rid] of Object.entries(slotMap)) {
                if (inventory.byRoster[rid] != null) throw Error('Conflicting draft order');
                inventory.byRoster[rid] = Number(slot);
            }
            if (draft.status === 'drafting') {
                const rows = await read('draft/' + encodeURIComponent(draft.draft_id) + '/picks');
                if (!Array.isArray(rows)) throw Error('Draft picks unavailable');
                const slots = slotMap;
                const consumed = new Map();
                for (const pick of rows) {
                    const round = Number(pick?.round), slot = Number(pick?.draft_slot);
                    const rosterId = slots[slot];
                    if (!pick?.player_id || !Number.isInteger(round) || round < 1 || round > rounds || !Number.isInteger(slot) || slot < 1 || rosterId == null || !(league.rosters || []).some(roster => String(roster.roster_id) === String(rosterId))) throw Error('Draft pick source unavailable');
                    const native = pick.pick_id ?? pick.nativePickId;
                    const key = [round,rosterId,native ?? ''].join(':');
                    if (consumed.has(key) && String(consumed.get(key).playerId) !== String(pick.player_id)) throw Error('Conflicting draft picks');
                    consumed.set(key, { round, rosterId: String(rosterId), playerId: pick.player_id, ...(native == null ? {} : {nativePickId:String(native)}) });
                }
                inventory.consumed = [...consumed.values()];
            }
            return { contextKey, inventory, status: 'ready', error: null };
        } catch (_) { return unavailable(); }
    }

    function picksByOwner(league, {byRoster = false, skin} = {}) {
        const result = {};
        for (const roster of league.rosters || []) {
            const key = byRoster ? roster.roster_id : roster.owner_id;
            if (key == null) continue;
            const cap = draftCapital({league, roster, skin, includeSeasonal:true});
            if (!league._portfolioStale && (!league._pickFeedState || league._pickFeedState === 'ready')) result[key] = cap.picks;
        }
        return result;
    }

    // Expected holdings if the team had retained every original right.
    function standardCount(league, roster, skin) {
        if (league?._nativeDraft) return null;
        const base = draftCapital({league:{ ...league, tradedPicks:[] }, roster, skin, includeSeasonal:true});
        return base.complete ? base.count : null;
    }

    App.TeamComparison = { mflContext, standardCount, summarize, rank, draftCapital, completedThroughWeek, meetingScore, readDraftProgress, picksByOwner };
})(typeof window !== 'undefined' ? window : globalThis);
