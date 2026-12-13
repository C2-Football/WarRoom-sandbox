// League journalism from scored evidence. Owner identities, never roster slots,
// connect seasons. The archive is lazy, bounded, cancellable and scope-labelled.
(function (root) {
    'use strict';
    const cache = new Map();
    const id = value => String(value);
    const points = row => root.App.LeagueLiveScores.rosterPoints(row);
    const fmt = n => Number(n).toFixed(2);
    const round = n => Math.round(n * 100) / 100;
    const signature = league => JSON.stringify([
        Object.entries(league.scoring_settings || {}).sort(([a], [b]) => a.localeCompare(b)),
        (league.roster_positions || []).filter(p => p !== 'BN' && p !== 'IR').slice().sort(),
    ]);
    const bounds = league => ({ start: Math.max(1, Number(league.settings?.start_week) || 1), end: Math.min(18, (Number(league.settings?.playoff_week_start) || 19) - 1) });
    const isH2H = league => !root.App?.Chopped?.isChopped?.(league) && league?.type !== 'chopped' && league?.leagueSkin?.type !== 'chopped';
    const owner = (league, rid) => league?.rosters?.find(r => id(r.roster_id) === id(rid))?.owner_id || null;
    function oldName(league, rid) {
        const roster = league.rosters?.find(r => id(r.roster_id) === id(rid));
        const user = league.users?.find(u => u.user_id === roster?.owner_id);
        return String(user?.metadata?.team_name || user?.display_name || user?.username || `Team ${rid}`).trim();
    }
    function starterLead(row, playerName, week) {
        const starters = [...new Set((row.starters || []).filter(pid => pid && id(pid) !== '0').map(id))];
        // A partial box score cannot establish the lineup leader. Bench points
        // and today's roster are never evidence for a completed week's story.
        if (!starters.length || starters.some(pid => typeof row.players_points?.[pid] !== 'number' || !Number.isFinite(row.players_points[pid]))) return null;
        const best = Math.max(...starters.map(pid => row.players_points[pid]));
        const leaders = starters.filter(pid => row.players_points[pid] === best);
        const named = leaders.map(pid => ({ pid, name: String(playerName(pid) || '').trim() })).filter(p => p.name && p.name !== p.pid && !/^(?:Player\s+\S+|A starting player|Unknown(?: player)?)$/i.test(p.name));
        if (!named.length) return null;
        const name = named[0].name;
        const solo = [`${name} led the lineup with ${fmt(best)} points.`, `${name} was the leading starter at ${fmt(best)} points.`, `${name}’s ${fmt(best)} points led the starting lineup.`];
        const text = leaders.length === 1 ? (best > 0 ? choose(solo, week, row.roster_id) : solo[0])
            : leaders.length === 2 && named.length === 2 ? `${named[0].name} and ${named[1].name} shared the lineup lead with ${fmt(best)} points each.`
            : `${named[0].name} shared the lineup lead at ${fmt(best)} points.`;
        return { text, pid: named[0].pid };
    }
    function inspect(rows, league) {
        if (!Array.isArray(rows) || !rows.length || rows.some(r => !r || r.roster_id == null || points(r) == null)) return null;
        const ids = new Set(rows.map(r => id(r.roster_id)));
        if (ids.size !== rows.length) return null;
        if (league?.rosters?.length && (rows.length !== league.rosters.length || league.rosters.some(r => !ids.has(id(r.roster_id))))) return null;
        const groups = new Map();
        rows.forEach(r => { if (r.matchup_id != null) { const k = id(r.matchup_id); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); } });
        if (isH2H(league) && [...groups.values()].some(g => g.length !== 2)) return null;
        return [...groups.values()].filter(g => g.length === 2);
    }
    function usableSaved(saved, previous, year) {
        try {
            if (saved?.league?.status !== 'complete' || id(saved.league.league_id) !== id(previous) || !(Number(saved.league.season) > 0 && Number(saved.league.season) < year)
                || !Object.prototype.hasOwnProperty.call(saved.league, 'previous_league_id') || !Array.isArray(saved.league.users) || !saved.league.rosters?.length) return false;
            const range = bounds(saved.league), weeks = new Map(saved.weeks.map(w => [Number(w.week), w.rows]));
            return range.end >= range.start && weeks.size === saved.weeks.length && Array.from({ length: range.end - range.start + 1 }, (_, i) => range.start + i).every(w => inspect(weeks.get(w), saved.league));
        } catch (_) { return false; }
    }
    async function loadArchive({ league, signal, force = false, retry = false, onProgress = () => {}, fetcher = (...args) => root.fetch(...args), now = Date.now }) {
        const key = `${league.league_id || league.id}|${league.season}`;
        const cached = cache.get(key);
        if (!force && cached && !(retry && !cached.complete) && now() - cached.at < (cached.complete ? 6 * 3600000 : 60000)) { const reused = { ...cached, fromMemory: true }; onProgress(reused); return reused; }
        const seasons = [], seen = new Set([id(league.league_id || league.id)]);
        let savedCount = 0;
        const json = async path => {
            if (signal?.aborted) throw new Error('aborted');
            const response = await fetcher('https://api.sleeper.app/v1/league/' + path, { signal });
            if (!response.ok) throw new Error('unavailable');
            return response.json();
        };
        let complete = false, reason = '';
        try {
            const current = await json(encodeURIComponent(league.league_id || league.id));
            if (!current || !Object.prototype.hasOwnProperty.call(current, 'previous_league_id')) throw new Error('unavailable');
            let previous = current.previous_league_id, year = Number(league.season);
            while (previous && id(previous) !== '0') {
                if (seen.has(id(previous)) || seasons.length >= 25) { reason = 'The linked history ends before the archive can be verified in full.'; break; }
                seen.add(id(previous));
                const path = encodeURIComponent(previous);
                const saved = !force && await root.WrWireArchiveCache?.read(id(previous));
                if (signal?.aborted) throw new Error('aborted');
                if (usableSaved(saved, previous, year)) {
                    seasons.push(saved); savedCount++;
                    year = Number(saved.league.season); previous = saved.league.previous_league_id;
                    onProgress({ seasons: seasons.slice(), complete: false, savedCount, reason: 'Reading saved seasons…' });
                    continue;
                }
                const info = await json(path);
                if (!info || !Number.isFinite(Number(info.season)) || Number(info.season) >= year || !Object.prototype.hasOwnProperty.call(info, 'previous_league_id')) throw new Error('unavailable');
                const [rosters, users] = await Promise.all([json(path + '/rosters'), json(path + '/users')]);
                if (!Array.isArray(rosters) || !rosters.length || !Array.isArray(users)) throw new Error('unavailable');
                const historical = { ...info, league_id: id(previous), rosters, users };
                const range = bounds(historical);
                const result = await root.App.LeagueLiveTable.loadHistory({ league: historical, week: range.end + 1, signal, force, fetcher, now });
                const byWeek = new Map(result.priorWeeks.map(w => [Number(w.week), w.rows]));
                for (let w = range.start; w <= range.end; w++) if (!inspect(byWeek.get(w), historical)) throw new Error('unavailable');
                const verified = { league: historical, weeks: result.priorWeeks };
                seasons.push(verified);
                await root.WrWireArchiveCache?.write(verified);
                year = Number(info.season); previous = info.previous_league_id;
                onProgress({ seasons: seasons.slice(), complete: false, savedCount, reason: 'Loading earlier seasons…' });
            }
            complete = !previous || id(previous) === '0';
        } catch (_) {
            if (signal?.aborted) throw new Error('Archive loading was interrupted.');
            reason = 'Some linked seasons could not be verified. Records cover the loaded seasons only.';
        }
        const result = { seasons, complete, reason, savedCount, at: now() };
        cache.set(key, result);
        return result;
    }
    const choose = (variants, week, rid) => variants[(Number(week) + (Number(rid) || 0)) % variants.length];
    const recordText = t => `${t.wins}–${t.losses}${t.ties ? '–' + t.ties : ''}`;
    function standingTotals(league, row, roster, week) {
        const stats = roster?.settings, settings = league.settings || {};
        const cents = field => {
            const whole = stats?.[field], fraction = stats?.[field + '_decimal'] ?? 0;
            return Number.isInteger(whole) && Number.isInteger(fraction) && fraction >= 0 && fraction < 100 ? whole * 100 + fraction : null;
        };
        const weeklyPF = Number.isFinite(row.pf) ? Math.round(row.pf * 100) : null;
        const officialPF = cents('fpts'), last = Number(settings.last_scored_leg);
        // A later snapshot belongs to this edition only if the full regular-season
        // record and points are frozen. For a matching live week, keep stat corrections.
        const frozen = week === Number(settings.playoff_week_start) - 1 && last > week && officialPF === weeklyPF;
        const sameWeek = (last === week || frozen) && officialPF != null &&
            stats.wins === row.wins && stats.losses === row.losses && stats.ties === row.ties;
        return { pf: sameWeek ? officialPF : weeklyPF, possible: sameWeek ? cents('ppts') : null, pa: sameWeek ? cents('fpts_against') : null };
    }
    function ranked(stats) {
        const rows = [...stats.values()].map(t => ({ ...t })).sort((a, b) => (b.wins + b.ties / 2) - (a.wins + a.ties / 2) || b.pf - a.pf || id(a.rid).localeCompare(id(b.rid)));
        rows.forEach((r, i) => { const prev = rows[i - 1]; r.rank = prev && prev.wins + prev.ties / 2 === r.wins + r.ties / 2 && round(prev.pf) === round(r.pf) ? prev.rank : i + 1; });
        return rows;
    }
    // Front-page slots belong to distinct current stories, never archive facts.
    function frontPage(stories, limit = 5) {
        const subjects = new Set(), categories = new Set(), matchups = new Set(), texts = new Set();
        return stories.filter(s => !s.documentary && !s.feature).slice().sort((a, b) => (b.weight || 40) - (a.weight || 40)).filter(s => {
            const teamIds = (s.rosterIds || []).map(id);
            const pair = (s.preview || s.kind === 'recap') && s.rosterIds?.length === 2 ? s.rosterIds.map(id).sort().join(':') : null;
            const category = s.category || s.kind;
            if (texts.has(s.text) || teamIds.some(teamId => subjects.has(teamId)) || (pair && matchups.has(pair)) || categories.has(category)) return false;
            texts.add(s.text); categories.add(category);
            teamIds.forEach(teamId => subjects.add(teamId));
            if (pair) matchups.add(pair);
            return true;
        }).slice(0, limit);
    }
    function weeklyLookback(stories, editionKey) {
        const archive = stories.filter(s => s.documentary && s.lookbackEligible !== false).slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
        if (!archive.length) return null;
        let hash = 0;
        for (const char of String(editionKey)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
        return archive[hash % archive.length];
    }
    function build({ weeks = [], start = 1, end = 0, nameFor = rid => `Team ${rid}`, playerName = pid => `Player ${pid}`, headToHead = true, league = {}, priorSeasons = [], archiveComplete = false, board = null, rivalries = [], documents = [], latest = true }) {
        const stories = [], records = [], games = [], stats = new Map(), runs = new Map(), scoreTotals = new Map();
        const season = String(league.season || '');
        const identities = new Map();
        const identity = (source, rid, teamName) => {
            const key = `${source.league_id || source.id}|${source.season}|${rid}`;
            if (!identities.has(key)) identities.set(key, { ...(root.WrWireIdentity?.resolve(source, rid, { priorSeasons, teamName }) || { ownerId: owner(source, rid), ownerName: null, ownerKnown: false, teamName }), rosterId: rid, season: String(source.season || '') });
            return identities.get(key);
        };
        const participant = rid => identity(league, rid, nameFor(rid));
        const ownerName = rid => participant(rid).ownerName || nameFor(rid);
        const recordIdentity = (source, rid, teamName) => { const who = identity(source, rid, teamName); return { name: who.ownerName || teamName, ownerName: who.ownerName, ownerId: who.ownerId, ownerKnown: who.ownerKnown, teamName }; };
        const seasonSignature = signature(league);
        const previous = new Map(weeks.map(w => [Number(w.week), w.rows]));
        let high = null, marginRecord = null, completedThrough = start - 1;
        let archiveHigh = null, archiveMargin = null, historicalHigh = null;
        const historicalRecords = [];
        const archiveRecords = [], archiveMargins = [], careerWins = new Map();
        let rulesChanged = false;
        const comparableSeasons = [];
        const collectRecord = (value, holders, entry, current) => {
            if (current === null || value > current) holders.length = 0;
            if (current === null || value >= current) holders.push(entry);
            return current === null ? value : Math.max(current, value);
        };
        // Old names belong to their own season. Rivalries require actual owners.
        priorSeasons.slice().sort((a, b) => Number(a.league.season) - Number(b.league.season)).forEach(s => {
            if (!(Number(s.league.season) < Number(season))) return;
            const range = bounds(s.league), reviewWeeks = new Map();
            const comparable = signature(s.league) === seasonSignature;
            rulesChanged ||= !comparable;
            if (comparable) comparableSeasons.push(String(s.league.season));
            for (const w of s.weeks) {
                if (w.week < range.start || w.week > range.end) continue;
                const pairs = inspect(w.rows, s.league);
                if (!pairs) continue;
                reviewWeeks.set(Number(w.week), { rows: w.rows, pairs });
                w.rows.forEach(r => { historicalHigh = collectRecord(points(r), historicalRecords, { season: s.league.season, week: w.week, ...recordIdentity(s.league, r.roster_id, oldName(s.league, r.roster_id)), points: points(r) }, historicalHigh); });
                if (comparable) w.rows.forEach(r => { archiveHigh = collectRecord(points(r), archiveRecords, { season: s.league.season, week: w.week, ...recordIdentity(s.league, r.roster_id, oldName(s.league, r.roster_id)), points: points(r) }, archiveHigh); });
                if (!isH2H(s.league)) continue;
                pairs.forEach(([a, b]) => {
                    const oa = owner(s.league, a.roster_id), ob = owner(s.league, b.roster_id), gap = round(Math.abs(points(a) - points(b)));
                    const winner = points(a) > points(b) ? a : points(b) > points(a) ? b : null;
                    if (comparable && gap > 0) archiveMargin = collectRecord(gap, archiveMargins, { season: s.league.season, week: w.week, ...recordIdentity(s.league, winner.roster_id, oldName(s.league, winner.roster_id)), points: gap }, archiveMargin);
                    if (oa && ob && oa !== ob) games.push({ a: oa, b: ob, pa: points(a), pb: points(b), week: w.week, season: String(s.league.season) });
                    const winOwner = winner && owner(s.league, winner.roster_id);
                    if (winOwner) careerWins.set(winOwner, (careerWins.get(winOwner) || 0) + 1);
                });
            }
            // A plain linked league still deserves an archive feature. Require
            // every regular-season week; never turn a regular-season leader into
            // a champion or compare its raw points with another scoring era.
            const count = range.end - range.start + 1;
            if (!root.WrWireChronicles?.select(league) && isH2H(s.league) && count > 0 && reviewWeeks.size === count && [...reviewWeeks.values()].every(w => w.pairs.length * 2 === w.rows.length)) {
                const pastStats = new Map(), closeGames = [], peaks = [];
                for (let week = range.start; week <= range.end; week++) {
                    const w = reviewWeeks.get(week);
                    if (!w) break;
                    w.rows.forEach(r => {
                        const rid = id(r.roster_id);
                        if (!pastStats.has(rid)) pastStats.set(rid, { rid: r.roster_id, wins: 0, losses: 0, ties: 0, pf: 0 });
                        pastStats.get(rid).pf += points(r);
                        peaks.push({ rid: r.roster_id, week, points: points(r) });
                    });
                    w.pairs.forEach(pair => {
                        const [a, b] = pair.slice().sort((a, b) => points(b) - points(a)), gap = round(points(a) - points(b));
                        pastStats.get(id(a.roster_id))[gap > 0 ? 'wins' : 'ties']++;
                        pastStats.get(id(b.roster_id))[gap > 0 ? 'losses' : 'ties']++;
                        closeGames.push({ a: a.roster_id, b: b.roster_id, pa: points(a), pb: points(b), week, gap });
                    });
                    if (Number(s.league.settings?.league_average_match) === 1) {
                        const values = w.rows.map(points).sort((a, b) => a - b), mid = Math.floor(values.length / 2), median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
                        w.rows.forEach(r => pastStats.get(id(r.roster_id))[points(r) > median ? 'wins' : points(r) < median ? 'losses' : 'ties']++);
                    }
                }
                const table = ranked(pastStats), topValue = table[0].wins + table[0].ties / 2;
                const leaders = table.filter(t => t.wins + t.ties / 2 === topValue);
                const person = rid => recordIdentity(s.league, rid, oldName(s.league, rid));
                const names = leaders.map(t => person(t.rid).name);
                const peak = peaks.sort((a, b) => b.points - a.points || a.week - b.week || id(a.rid).localeCompare(id(b.rid)))[0];
                const peakHolders = peaks.filter(p => p.points === peak.points);
                const tightest = closeGames.sort((a, b) => a.gap - b.gap || a.week - b.week)[0];
                const tiedClosest = closeGames.filter(g => g.gap === tightest.gap).length > 1;
                const scope = Number(s.league.settings?.league_average_match) === 1 ? ', including median results' : '';
                const sameRecord = leaders.every(t => recordText(t) === recordText(leaders[0]));
                const lead = leaders.length === 1 ? `${names[0]} finished the ${s.league.season} regular season at ${recordText(leaders[0])}${scope}, the league’s best record.` : `The ${s.league.season} regular season finished level at the top${scope}: ${leaders.map(t => `${person(t.rid).name} at ${recordText(t)}`).join('; ')}.${sameRecord ? '' : ' Each win counts one and each tie a half in this comparison.'}`;
                const scoring = `${person(peak.rid).name} supplied ${peakHolders.length > 1 ? 'a share of ' : ''}the weekly scoring high: ${fmt(peak.points)} in Week ${peak.week}.`;
                const finish = tightest.gap === 0 ? `Week ${tightest.week} also brought a tie: ${person(tightest.a).name} and ${person(tightest.b).name} finished on ${fmt(tightest.pa)} apiece.` : `${tiedClosest ? 'One of the closest games' : 'The closest game'} came in Week ${tightest.week}, when ${person(tightest.a).name} ${tightest.gap <= 5 ? 'edged' : 'beat'} ${person(tightest.b).name} ${fmt(tightest.pa)}–${fmt(tightest.pb)}, a ${fmt(tightest.gap)}-point margin.`;
                const participants = [...new Set([...leaders.map(t => t.rid), peak.rid, tightest.a, tightest.b])].map(rid => identity(s.league, rid, oldName(s.league, rid)));
                stories.push({ id: `season-review:${s.league.league_id || s.league.id}:${s.league.season}`, kind: 'story', category: 'Season review', label: `${s.league.season} · SEASON REVIEW`, documentary: true, classification: 'derived', lookbackEligible: true, season, eventSeason: Number(s.league.season), week: end, rosterIds: [], participants,
                    text: leaders.length === 1 ? `Looking back: ${names[0]}’s ${recordText(leaders[0])} regular season in ${s.league.season}` : `Looking back: ${s.league.season} finished level at the top`, body: `${lead}\n\n${scoring} ${finish}`, weight: 48,
                    sources: [...reviewWeeks.keys()].sort((a, b) => a - b).map(week => ({ label: `Sleeper ${s.league.season} Week ${week}`, url: `https://api.sleeper.app/v1/league/${encodeURIComponent(s.league.league_id || s.league.id)}/matchups/${week}` })),
                    related: [{ label: 'Season scope', text: `All ${count} regular-season weeks, ${range.start}–${range.end}, were checked. Records${scope} and points use that season’s rules. Regular-season leadership is not a championship or an official playoff seed.` }] });
            }
        });
        const priorHigh = archiveHigh;
        const series = (a, b) => games.filter(g => (g.a === a && g.b === b) || (g.a === b && g.b === a));
        let latestTable = [], previousTable = [], currentForm = [];
        const seats = Number(league.settings?.playoff_teams) || 0;
        const lastReg = bounds(league).end;
        const bylaws = root.WrWireBylaws;
        const activeDocs = latest ? documents : documents.filter(d => !d.imported || d.category === 'bylaws');
        const clauses = bylaws?.clausesOf(activeDocs) || [];
        const psycho = root.WrWireSeventhSeed?.applies(league, priorSeasons);
        const ruling = activeDocs.find(d => d.imported && d.category === 'playoff_ruling');
        const playoffReference = bylaws?.playoffClause(clauses);
        const ctbRule = root.WrWireFieldSeeding?.isCtb?.(league) ? root.WrWireFieldSeeding.ctbRule : null;
        const seedingRule = ruling ? { label: ruling.name, text: ruling.text } : psycho ? { label: root.WrWireSeventhSeed.source, text: root.WrWireSeventhSeed.rule } : ctbRule || playoffReference;
        const simpleRace = !seedingRule && headToHead && seats > 0 && Number(league.settings?.divisions || 0) < 2 && !league.settings?.playoff_seed_type;
        const briefCategories = new Set(['Record book', 'History made', 'Scoring crown', 'Milestone', 'Career milestone', 'Streak snapped', 'Back in business', 'On a roll', 'Hard luck', 'Power shift']);
        for (let week = start; week <= end; week++) {
            const rows = previous.get(week), pairs = inspect(rows, league);
            if (!pairs) break;
            completedThrough = week;
            const weeklyBriefs = [], rowsById = new Map(rows.map(row => [id(row.roster_id), row]));
            const leads = new Map(rows.map(row => [id(row.roster_id), starterLead(row, playerName, week)]));
            const add = (kind, category, text, body, rosterIds = [], extra = {}) => {
                const story = { id: `${season}:${week}:${category}:${rosterIds.join(':')}:${stories.length}`, kind, category, week, season, label: `WK ${week} · ${category.toUpperCase()}`, text, body, rosterIds, ...extra };
                if (briefCategories.has(category)) {
                    const sharedHigh = rosterIds.length > 1 && ['Record book', 'History made', 'Scoring crown'].includes(category);
                    const subjects = sharedHigh ? (rosterIds.length <= 2 ? rosterIds : []) : rosterIds.slice(0, 1);
                    const detail = subjects.map(rid => {
                        const lead = leads.get(id(rid));
                        return lead ? `${rosterIds.length > 1 ? `For ${nameFor(rid)}, ` : ''}${lead.text}` : '';
                    }).filter(Boolean).join(' ');
                    if (detail) {
                        const paragraphs = story.body.split('\n\n');
                        paragraphs[0] += ` ${detail}`;
                        story.body = paragraphs.join('\n\n');
                    }
                    weeklyBriefs.push(story);
                }
                stories.push(story); return story;
            };
            rows.forEach(r => { if (!stats.has(id(r.roster_id))) stats.set(id(r.roster_id), { rid: r.roster_id, wins: 0, losses: 0, ties: 0, pf: 0 }); });
            previousTable = ranked(stats);
            const before = new Map(previousTable.map(t => [id(t.rid), t]));
            const sorted = rows.slice().sort((a, b) => points(b) - points(a)), best = points(sorted[0]);
            const top = sorted.filter(r => points(r) === best), winners = top.map(r => nameFor(r.roster_id)).join(' & ');
            if (high !== null && best >= high) add('record', 'Record book', `${best > high ? 'A new season scoring high' : 'Season scoring high matched'}: ${winners}`, `A ${fmt(best)}-point week ${best > high ? 'beats' : 'matches'} the season’s previous high of ${fmt(high)}.`, top.map(r => r.roster_id), { weight: 85, metric: fmt(best), metricLabel: 'fantasy points' });
            if (priorSeasons.length > 0 && archiveHigh !== null && best > archiveHigh) add('record', 'History made', `An archive scoring high for ${winners}`, `A ${fmt(best)}-point week beats the previous archived high of ${fmt(archiveHigh)}.\n\n${archiveComplete && !rulesChanged ? 'Every linked season has been checked.' : 'Compared with loaded seasons using the same scoring and starting positions.'}`, top.map(r => r.roster_id), { weight: 100, metric: fmt(best), metricLabel: 'new archive high' });
            if (high === null || best >= high) {
                if (high === null || best > high) records.length = 0;
                top.forEach(r => records.push({ week, rosterId: r.roster_id, ...recordIdentity(league, r.roster_id, nameFor(r.roster_id)), points: best })); high = best;
            }
            rows.forEach(r => { historicalHigh = collectRecord(points(r), historicalRecords, { season, week, ...recordIdentity(league, r.roster_id, nameFor(r.roster_id)), points: points(r) }, historicalHigh); });
            rows.forEach(r => { archiveHigh = collectRecord(points(r), archiveRecords, { season, week, ...recordIdentity(league, r.roster_id, nameFor(r.roster_id)), points: points(r) }, archiveHigh); });
            add('story', 'Scoring crown', choose([`Week ${week}’s high score: ${winners}`, `${winners} led the scoring in Week ${week}`, `${fmt(best)} points put ${winners} on top`], week, top[0].roster_id), `${top.length > 1 ? 'A share of the weekly crown' : 'The highest score of the week'}: ${fmt(best)} points in a ${rows.length}-team field.${top.length === 1 && sorted[1] ? ` That’s ${fmt(best - points(sorted[1]))} more than the next-best total.` : ''}`, top.map(r => r.roster_id), { weight: 45, metric: fmt(best), metricLabel: 'weekly high' });
            rows.forEach(r => {
                const rid = id(r.roster_id), old = scoreTotals.get(rid) || 0, total = round(old + points(r));
                scoreTotals.set(rid, total); stats.get(rid).pf = total;
                const milestone = Math.floor(total / 500) * 500;
                if (milestone >= 1000 && old < milestone) add('story', 'Milestone', `${nameFor(r.roster_id)} reached ${milestone.toLocaleString('en-US')} points`, `A ${fmt(points(r))}-point Week ${week} brought the season total to ${fmt(total)}.`, [r.roster_id], { weight: 55, metric: milestone.toLocaleString('en-US'), metricLabel: 'season points passed' });
            });
            if (!headToHead) continue;
            currentForm = [];
            const paired = new Set(), recaps = [];
            const margins = [];
            pairs.forEach(pair => {
                const [a, b] = pair.slice().sort((x, y) => points(y) - points(x));
                const ra = id(a.roster_id), rb = id(b.roster_id), oa = owner(league, a.roster_id), ob = owner(league, b.roster_id);
                paired.add(ra); paired.add(rb);
                const gap = round(points(a) - points(b)), runA = runs.get(ra) || 0, runB = runs.get(rb) || 0;
                const meetings = oa && ob ? series(oa, ob) : [];
                const last = meetings[meetings.length - 1];
                const revenge = gap > 0 && last && (last.a === oa ? last.pa < last.pb : last.pb < last.pa);
                margins.push({ a, b, gap });
                const star = leads.get(ra);
                const title = gap === 0 ? `${nameFor(a.roster_id)} and ${nameFor(b.roster_id)} tied at ${fmt(points(a))}`
                    : runB >= 3 ? `${nameFor(a.roster_id)} ended a ${runB}-game winning streak for ${nameFor(b.roster_id)}`
                    : runA <= -3 ? `${nameFor(a.roster_id)} back in the win column after ${Math.abs(runA)} losses`
                    : gap <= 3 ? `${nameFor(a.roster_id)} edged ${nameFor(b.roster_id)} by ${fmt(gap)}`
                    : gap >= 40 ? `A ${fmt(gap)}-point win for ${nameFor(a.roster_id)}`
                    : `${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)}`;
                const lede = gap === 0 ? `${nameFor(a.roster_id)} and ${nameFor(b.roster_id)} finished on ${fmt(points(a))} points apiece.`
                    : runA <= -3 ? `After ${Math.abs(runA)} straight losses, ${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)} ${fmt(points(a))}–${fmt(points(b))}.`
                    : gap <= 3 ? `Just ${fmt(gap)} points separated them: ${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)} ${fmt(points(a))}–${fmt(points(b))}.`
                    : `${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)} ${fmt(points(a))}–${fmt(points(b))} in Week ${week}.`;
                const recap = add('recap', revenge ? 'Revenge game' : gap > 0 && gap <= 3 ? 'Down to the wire' : 'Game recap', title,
                    `${lede}${star && gap > 0 ? ` ${star.text}` : ''}`,
                    [a.roster_id, b.roster_id], { featuredPid: gap > 0 ? star?.pid : null, weight: revenge ? 83 : gap > 0 && gap <= 3 ? 78 : 35, matchup: [{ name: nameFor(a.roster_id), score: points(a), rid: a.roster_id }, { name: nameFor(b.roster_id), score: points(b), rid: b.roster_id }], related: [] });
                recaps.push({ recap, a, b, gap });
                if (last) recap.related.push({ label: 'Last meeting', text: `${last.season} · Week ${last.week}: ${ownerName(a.roster_id)} ${fmt(last.a === oa ? last.pa : last.pb)}–${fmt(last.a === oa ? last.pb : last.pa)} ${ownerName(b.roster_id)}.` });
                if (revenge) recap.related.push({ label: 'A reversal', text: `${ownerName(b.roster_id)} won their previous recorded meeting; this one went to ${ownerName(a.roster_id)}.` });
                if (gap > 0 && runB >= 3) add('story', 'Streak snapped', `${runB}-game streak over: ${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)}`, `${nameFor(b.roster_id)} had won ${runB} straight head-to-head games before this ${fmt(points(a))}–${fmt(points(b))} loss to ${nameFor(a.roster_id)}.`, [a.roster_id, b.roster_id], { weight: 88 });
                if (gap > 0 && runA <= -3) add('story', 'Back in business', `A win at last for ${nameFor(a.roster_id)}`, `The head-to-head losing streak ended at ${Math.abs(runA)}. ${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)} ${fmt(points(a))}–${fmt(points(b))}.`, [a.roster_id], { weight: 72 });
                [a, b].forEach(r => {
                    const rid = id(r.roster_id), win = gap > 0 && r === a, currentRun = runs.get(rid) || 0, t = stats.get(rid);
                    if (gap === 0) { t.ties++; runs.set(rid, 0); }
                    else { t[win ? 'wins' : 'losses']++; runs.set(rid, win ? Math.max(0, currentRun) + 1 : Math.min(0, currentRun) - 1); }
                    const opponent = r === a ? b : a;
                    currentForm.push({ rid: r.roster_id, opponentId: opponent.roster_id, points: points(r), opponentPoints: points(opponent), run: runs.get(rid), previousRun: currentRun });
                    if (runs.get(rid) >= 3) add('story', 'On a roll', `${runs.get(rid)} straight wins for ${nameFor(r.roster_id)}`, `${nameFor(r.roster_id)} beat ${nameFor(opponent.roster_id)} ${fmt(points(r))}–${fmt(points(opponent))}, extending the head-to-head winning streak to ${runs.get(rid)}.`, [r.roster_id], { weight: 65, metric: String(runs.get(rid)), metricLabel: 'straight wins' });
                });
                if (gap > 0 && sorted.filter(r => points(r) > points(b)).length < Math.floor(rows.length / 2)) add('story', 'Hard luck', `${fmt(points(b))} points, still a loss for ${nameFor(b.roster_id)}`, `A top-half score still wasn’t enough: ${nameFor(b.roster_id)} lost ${fmt(points(b))}–${fmt(points(a))} to ${nameFor(a.roster_id)}.`, [b.roster_id], { weight: 57 });
                if (oa && ob && oa !== ob) games.push({ a: oa, b: ob, pa: points(a), pb: points(b), week, season });
                if (gap > 0 && oa) {
                    const wins = (careerWins.get(oa) || 0) + 1; careerWins.set(oa, wins);
                    if ([10, 25, 50, 75, 100, 150, 200].includes(wins) && archiveComplete) add('story', 'Career milestone', `${ownerName(a.roster_id)}: win No. ${wins}`, `The win over ${nameFor(b.roster_id)} brought ${ownerName(a.roster_id)} to ${wins} regular-season head-to-head wins across the linked league history.`, [a.roster_id], { weight: 90, metric: String(wins), metricLabel: 'career wins' });
                }
            });
            for (const rid of runs.keys()) if (!paired.has(rid)) runs.delete(rid);
            if (Number(league.settings?.league_average_match) === 1) {
                const scores = rows.map(points).sort((a, b) => a - b), mid = Math.floor(scores.length / 2), median = scores.length % 2 ? scores[mid] : (scores[mid - 1] + scores[mid]) / 2;
                rows.forEach(r => stats.get(id(r.roster_id))[points(r) > median ? 'wins' : points(r) < median ? 'losses' : 'ties']++);
            }
            latestTable = ranked(stats);
            const after = new Map(latestTable.map(t => [id(t.rid), t]));
            recaps.forEach(({ recap, a, b, gap }) => {
                const ta = after.get(id(a.roster_id)), tb = after.get(id(b.roster_id));
                const standings = `The result leaves ${nameFor(a.roster_id)} at ${recordText(ta)} and ${nameFor(b.roster_id)} at ${recordText(tb)} through Week ${week}${Number(league.settings?.league_average_match) === 1 ? ', including median results' : ''}.`;
                const run = runs.get(id(a.roster_id));
                const momentum = gap > 0 && run >= 3 ? ` That makes ${run} straight head-to-head wins for ${nameFor(a.roster_id)}.` : '';
                recap.body += `\n\n${standings}${momentum}`;
                recap.related.push({ label: 'What it means', text: standings + momentum });
                if (week > start && simpleRace && seats < latestTable.length) {
                    [ta, tb].forEach(t => {
                        const was = before.get(id(t.rid));
                        const movedIn = was.rank > seats && t.rank <= seats, movedOut = was.rank <= seats && t.rank > seats;
                        if ((movedIn || movedOut) && !latestTable.some(other => other.rid !== t.rid && other.rank === t.rank)) recap.related.push({ label: 'Playoff race', text: `${nameFor(t.rid)} ${movedIn ? 'move into' : 'drop outside'} the top ${seats} in the record-and-points table, from No. ${was.rank} to No. ${t.rank}. This is a race snapshot, not a clinch or official seed.` });
                    });
                }
            });
            if (week > start && latestTable.length > 1 && latestTable[0].rank !== latestTable[1].rank && before.get(id(latestTable[0].rid))?.rank > 1) {
                const leader = latestTable[0];
                add('story', 'Power shift', `A new No. 1: ${nameFor(leader.rid)}`, `At ${recordText(leader)} with ${fmt(leader.pf)} points through Week ${week}, ${nameFor(leader.rid)} moved from No. ${before.get(id(leader.rid)).rank} to No. 1 in The Wire’s standings.`, [leader.rid], { weight: 82, related: [{ label: 'How we rank teams', text: `The Wire ranks completed results by record, then points scored${Number(league.settings?.league_average_match) === 1 ? ', including median results' : ''}. Your league’s official seeds may differ because of division or tiebreak rules.` }] });
            }
            const biggest = margins.slice().sort((a, b) => b.gap - a.gap)[0];
            if (biggest && biggest.gap > 0) {
                if (marginRecord !== null && biggest.gap > marginRecord) add('record', 'Record book', `The season’s widest margin: ${fmt(biggest.gap)} points for ${nameFor(biggest.a.roster_id)}`, `A ${fmt(biggest.gap)}-point victory over ${nameFor(biggest.b.roster_id)} beats the previous mark of ${fmt(marginRecord)}.`, [biggest.a.roster_id], { weight: 80, metric: fmt(biggest.gap), metricLabel: 'point margin' });
                marginRecord = Math.max(marginRecord || 0, biggest.gap);
                margins.filter(m => m.gap > 0).forEach(m => { archiveMargin = collectRecord(m.gap, archiveMargins, { season, week, ...recordIdentity(league, m.a.roster_id, nameFor(m.a.roster_id)), points: m.gap }, archiveMargin); });
            }
            if (simpleRace && seats < latestTable.length && week >= Math.max(start + 1, lastReg - 5)) {
                const inside = latestTable[seats - 1], outside = latestTable[seats], remaining = Math.max(0, lastReg - week), separation = round((inside.wins + inside.ties / 2) - (outside.wins + outside.ties / 2));
                add('story', 'Playoff race', separation === 0 ? 'The cutline has no breathing room' : `${nameFor(inside.rid)} and ${nameFor(outside.rid)} frame the cutline`, `${nameFor(inside.rid)} (${recordText(inside)}) sit at No. ${inside.rank}; ${nameFor(outside.rid)} (${recordText(outside)}) at No. ${outside.rank}. ${separation === 0 ? 'Their records are level; compare points for and the league tiebreak rules.' : `${separation} result${separation === 1 ? '' : 's'} separate them.`} ${remaining} regular-season week${remaining === 1 ? '' : 's'} remain. Official seeding and tiebreak rules still apply.`, [inside.rid, outside.rid], { weight: 75 });
            }
            // Add the consequence after this week's H2H and median results are
            // settled. Never borrow a later week's record for an earlier story.
            weeklyBriefs.forEach(story => {
                if (story.rosterIds.length !== 1 || !['Record book', 'History made', 'Scoring crown', 'Milestone', 'Power shift'].includes(story.category)) return;
                const rid = id(story.rosterIds[0]), row = rowsById.get(rid);
                const pair = pairs.find(pair => pair.some(r => id(r.roster_id) === rid));
                if (!row || !pair) return;
                const opponent = pair.find(r => id(r.roster_id) !== rid), total = points(row), other = points(opponent);
                const team = nameFor(row.roster_id), against = nameFor(opponent.roster_id);
                const result = total === other ? `${team} tied ${against} at ${fmt(total)} apiece.`
                    : `${team} ${total > other ? 'beat' : 'lost to'} ${against} ${fmt(total)}–${fmt(other)}.`;
                const tableRow = after.get(rid);
                const record = story.category === 'Power shift' ? '' : ` That leaves ${team} at ${recordText(tableRow)} through Week ${week}${Number(league.settings?.league_average_match) === 1 ? ', including median results' : ''}.`;
                const paragraphs = story.body.split('\n\n');
                paragraphs.splice(1, 0, result + record);
                story.body = paragraphs.join('\n\n');
            });
        }
        // Selections add editorial priority, not invented head-to-head history.
        const previews = [], rivals = [], followed = new Map();
        const pairKey = (a, b) => [String(a), String(b)].sort().join(':');
        if (headToHead) rivalries.forEach(r => {
            if (!Array.isArray(r.owners) || r.owners.length !== 2 || r.owners[0] === r.owners[1]) return;
            const rosters = r.owners.map(o => league.rosters?.find(t => t.owner_id && id(t.owner_id) === id(o)));
            if (rosters.some(r => !r)) return;
            followed.set(pairKey(...r.owners), { ...r, name: String(r.name || '').trim().slice(0, 60), rosters });
        });
        const context = selection => ({ label: 'Rivalry you follow', text: selection.name ? `You named this rivalry “${selection.name}”. Results below come from recorded regular-season meetings.` : 'You selected these teams as a rivalry to follow. Results below come from recorded regular-season meetings.' });
        stories.filter(s => s.kind === 'recap').forEach(s => {
            const selection = followed.get(pairKey(...s.rosterIds.map(rid => owner(league, rid))));
            if (!selection) return;
            s.followedRivalry = true; s.category = 'Rivalry watch'; s.label = `WK ${s.week} · RIVALRY RECAP`; s.weight = 84;
            s.related = [...(s.related || []), context(selection)];
            if (selection.name) s.text = `${selection.name}: ${s.text}`;
        });
        const nowRows = board?.rows || [], nowPairs = new Map();
        nowRows.forEach(r => { if (r.matchup_id != null) { const k = id(r.matchup_id); if (!nowPairs.has(k)) nowPairs.set(k, []); nowPairs.get(k).push(r); } });
        // Current stakes do not depend on an archive or a shared owner history.
        // Records stop at the last completed week, even if this week's games are live.
        const currentMatchup = (a, b) => {
            if (Number(board?.week) === start && end < start && completedThrough === start - 1 && id(a.roster_id) !== id(b.roster_id) && [a, b].every(row => league.rosters?.some(r => id(r.roster_id) === id(row.roster_id)))) return {
                id: `matchup:${season}:${board.week}:${a.roster_id}:${b.roster_id}`, kind: 'story', category: 'Matchup preview', label: `WK ${board.week} · MATCHUP PREVIEW`, text: `Opening week: ${nameFor(a.roster_id)} vs. ${nameFor(b.roster_id)}`,
                body: `${nameFor(a.roster_id)} and ${nameFor(b.roster_id)} are paired in Week ${board.week}.`, season, week: Number(board.week), rosterIds: [a.roster_id, b.roster_id], preview: true, weight: 32,
                related: [{ label: 'Current form', text: 'Awaiting the first completed regular-season results. No record or scoring average is assumed.' }],
            };
            if (id(a.roster_id) === id(b.roster_id) || completedThrough !== end || Number(board?.week) !== completedThrough + 1 || Number(board.week) > lastReg || completedThrough < start) return null;
            const ta = latestTable.find(t => id(t.rid) === id(a.roster_id)), tb = latestTable.find(t => id(t.rid) === id(b.roster_id));
            if (!ta || !tb) return null;
            const na = nameFor(a.roster_id), nb = nameFor(b.roster_id), count = completedThrough - start + 1;
            const runA = runs.get(id(a.roster_id)) || 0, runB = runs.get(id(b.roster_id)) || 0;
            const unbeaten = t => t.wins > 0 && t.losses === 0 && t.ties === 0;
            const highRank = Math.max(2, Math.ceil(latestTable.length / 4));
            let text = `${na} (${recordText(ta)}) vs. ${nb} (${recordText(tb)})`, weight = 48, stakes = '';
            if (simpleRace && seats < latestTable.length && completedThrough >= Math.max(start + 1, lastReg - 5) && Math.min(ta.rank, tb.rank) === seats && Math.max(ta.rank, tb.rank) === seats + 1) {
                text = `${na} vs. ${nb}: the cutline matchup`; weight = 78;
                stakes = `They sit at No. ${ta.rank} and No. ${tb.rank}, on either side of the top ${seats} in The Wire’s standings.`;
            } else if (unbeaten(ta) && unbeaten(tb)) {
                text = `Unbeaten starts meet: ${na} vs. ${nb}`; weight = 80;
                stakes = 'Neither team has a loss on the board.';
            } else if (runA >= 3 && runB >= 3) {
                text = `Two winning streaks, one matchup: ${na} vs. ${nb}`; weight = 79;
                stakes = `The head-to-head winning streaks stand at ${runA} for ${na} and ${runB} for ${nb}.`;
            } else if (ta.rank <= highRank && tb.rank <= highRank) {
                text = `${na} vs. ${nb}: a test near the top`; weight = 77;
                stakes = ta.rank === tb.rank ? `They are tied at No. ${ta.rank} in The Wire’s standings.` : `They hold the No. ${ta.rank} and No. ${tb.rank} spots in The Wire’s standings.`;
            } else if (count >= 2 && (unbeaten(ta) || unbeaten(tb))) {
                const leader = unbeaten(ta) ? na : nb, challenger = unbeaten(ta) ? nb : na;
                text = `An unbeaten test: ${challenger} vs. ${leader}`; weight = 66;
                stakes = `Still no losses this season for ${leader}.`;
            } else if (count >= 2 && runA === -count && runB === -count) {
                text = `A first head-to-head win is on the line: ${na} vs. ${nb}`; weight = 64;
                stakes = `Both have lost their first ${count} head-to-head games.`;
            } else if (Math.min(runA, runB) <= -3) {
                const struggler = runA <= runB ? na : nb, opponent = runA <= runB ? nb : na;
                text = `A chance to stop the slide: ${struggler} vs. ${opponent}`; weight = 62;
                stakes = `The head-to-head losing streak is up to ${Math.abs(Math.min(runA, runB))} for ${struggler}.`;
            } else if (count >= 2 && (runA === -count || runB === -count)) {
                const struggler = runA === -count ? na : nb, opponent = runA === -count ? nb : na;
                text = `Chasing a first head-to-head win: ${struggler} vs. ${opponent}`; weight = 60;
                stakes = `No head-to-head win yet for ${struggler} after ${count} games.`;
            } else if (count >= 2 && Math.abs(ta.pf - tb.pf) / count >= 20) {
                const scorer = ta.pf > tb.pf ? na : nb;
                text = `Scoring edge: ${scorer} vs. ${ta.pf > tb.pf ? nb : na}`; weight = 56;
                stakes = `The scoring gap is ${fmt(Math.abs(ta.pf - tb.pf) / count)} points a week in ${scorer}’s favor.`;
            }
            const recordScope = Number(league.settings?.league_average_match) === 1 ? ', including median results' : '';
            return { id: `matchup:${season}:${board.week}:${a.roster_id}:${b.roster_id}`, kind: 'story', category: 'Matchup preview', label: `WK ${board.week} · MATCHUP PREVIEW`,
                text, body: `${stakes ? `${stakes} ` : ''}Through Week ${completedThrough}, the records are ${recordText(ta)} for ${na} and ${recordText(tb)} for ${nb}${recordScope}.\n\nAcross ${count} completed week${count === 1 ? '' : 's'}, the scoring averages are ${fmt(ta.pf / count)} for ${na} and ${fmt(tb.pf / count)} for ${nb}.`,
                week: Number(board.week), season, rosterIds: [a.roster_id, b.roster_id], weight, preview: true, formThrough: completedThrough,
                related: [{ label: 'Current form', text: `Records and scoring averages use completed results through Week ${completedThrough}. These are season averages, not projected scores. The Wire ranks by record, then points; official seeds may differ.` }] };
        };
        const addRival = (a, b, selection, scheduled) => {
            const oa = owner(league, a.roster_id), ob = owner(league, b.roster_id);
            if (!oa || !ob || oa === ob) return;
            const meetings = series(oa, ob);
            if (!meetings.length && !selection) return;
            const winsA = meetings.filter(g => g.a === oa ? g.pa > g.pb : g.pb > g.pa).length;
            const winsB = meetings.filter(g => g.a === ob ? g.pa > g.pb : g.pb > g.pa).length;
            const ties = meetings.length - winsA - winsB, last = meetings[meetings.length - 1];
            const closeMeetings = meetings.filter(g => Math.abs(g.pa - g.pb) <= 5).length;
            const competitive = meetings.length >= 4 && Math.min(winsA, winsB) >= 2 && Math.abs(winsA - winsB) <= 2;
            const repeatedThrillers = meetings.length >= 3 && closeMeetings >= 2 && Math.min(winsA, winsB) >= 1;
            const discovered = competitive || repeatedThrillers;
            const rival = { a: ownerName(a.roster_id), b: ownerName(b.roster_id), teamA: nameFor(a.roster_id), teamB: nameFor(b.roster_id), participants: [participant(a.roster_id), participant(b.roster_id)], winsA, winsB, ties, meetings: meetings.length, rosterIds: [a.roster_id, b.roster_id], followed: !!selection, name: selection?.name || '', scheduled };
            if (selection || discovered) rivals.push(rival);
            if (!scheduled || !(Number(board.week) > completedThrough && Number(board.week) <= lastReg)) return;
            const lastMargin = last ? Math.abs(last.pa - last.pb) : null;
            const previewTitle = !last ? `${rival.a} vs. ${rival.b}: a rivalry to follow`
                : winsA === winsB ? `${rival.a} and ${rival.b}: break the deadlock`
                : lastMargin <= 3 ? `${rival.a} and ${rival.b} meet again after a thriller`
                : repeatedThrillers ? `${rival.a} vs. ${rival.b}: ${closeMeetings} meetings decided by five or fewer`
                : `${rival.a} vs. ${rival.b}: a ${winsA}–${winsB} series`;
            const lastA = last && (last.a === oa ? last.pa : last.pb), lastB = last && (last.a === oa ? last.pb : last.pa);
            const lastResult = !last ? '' : lastA === lastB ? `Their last meeting ended ${fmt(lastA)}–${fmt(lastB)} in ${last.season}, Week ${last.week}.`
                : `${lastA > lastB ? rival.a : rival.b} won the last meeting ${fmt(Math.max(lastA, lastB))}–${fmt(Math.min(lastA, lastB))} in ${last.season}, Week ${last.week}.`;
            const history = last ? `The recorded series has produced ${winsA} win${winsA === 1 ? '' : 's'} for ${rival.a} and ${winsB} for ${rival.b}${ties ? `, plus ${ties} tie${ties === 1 ? '' : 's'}` : ''}, over ${meetings.length} regular-season meeting${meetings.length === 1 ? '' : 's'}. ${lastResult}` : 'No completed regular-season meetings are available in the loaded history yet.';
            const current = currentMatchup(a, b);
            if (!selection && !discovered) {
                if (current) previews.push({ ...current, related: [...current.related, { label: 'Regular-season history', text: history }] });
                else previews.push({ id: `matchup:${season}:${board.week}:${a.roster_id}:${b.roster_id}`, kind: 'story', category: 'Matchup preview', label: `WK ${board.week} · MATCHUP PREVIEW`, text: Number(board.week) === start ? `Opening week: ${rival.teamA} vs. ${rival.teamB}` : `${rival.teamA} vs. ${rival.teamB}: Week ${board.week}`, body: `${rival.a} and ${rival.b} meet in Week ${board.week}.`, week: Number(board.week), season, rosterIds: rival.rosterIds, weight: 48, preview: true, related: [{ label: 'Regular-season history', text: history }, { label: 'Current form', text: 'A complete current-season record is not available for this preview. The series includes verified meetings only.' }] });
                return;
            }
            previews.push({ id: `preview:${season}:${board.week}:${a.roster_id}`, kind: 'story', category: 'Rivalry watch', label: `WK ${board.week} · RIVALRY WATCH`, text: selection?.name ? `${selection.name}: ${rival.a} vs. ${rival.b}` : current && current.weight >= 77 ? current.text : previewTitle,
                body: current ? `${current.body.split('\n\n')[0]}\n\n${history}` : `${selection ? `One of the rivalries you follow is on the Week ${board.week} schedule. ` : ''}${history}`,
                week: Number(board.week), season, rosterIds: rival.rosterIds, weight: selection ? 84 : Math.max(70, current?.weight || 0), preview: true, followedRivalry: !!selection,
                ...(current ? { formThrough: current.formThrough } : {}), related: [...(selection ? [context(selection)] : []), ...(current?.related || []), ...(current?.body.split('\n\n')[1] ? [{ label: 'Scoring form', text: current.body.split('\n\n')[1] }] : [])],
                ...(last ? { metric: `${winsA}–${winsB}`, metricLabel: `recorded series · ${rival.a} / ${rival.b}` } : {}) });
        };
        if (headToHead) nowPairs.forEach(pair => {
            if (pair.length !== 2) return;
            const [a, b] = pair;
            const count = previews.length;
            addRival(a, b, followed.get(pairKey(owner(league, a.roster_id), owner(league, b.roster_id))), true);
            if (previews.length === count) {
                const current = currentMatchup(a, b);
                if (current) previews.push(current);
            }
        });
        followed.forEach(selection => {
            if (!rivals.some(r => pairKey(...r.rosterIds.map(rid => owner(league, rid))) === pairKey(...selection.owners))) addRival(...selection.rosters, selection, false);
        });
        // A newcomer check-in needs a verified preceding season and current results.
        const preceding = priorSeasons.find(s => Number(s.league.season) === Number(season) - 1);
        if (headToHead && archiveComplete && preceding?.league.rosters?.length && completedThrough === end && end >= start && end <= start + 3) {
            const previousOwners = new Set(preceding.league.rosters.map(r => r.owner_id).filter(Boolean).map(id));
            const arrivals = latestTable.filter(t => owner(league, t.rid) && !previousOwners.has(id(owner(league, t.rid))));
            if (arrivals.length) {
                const names = arrivals.map(t => ownerName(t.rid));
                stories.push({ id: `newcomers:${season}:${end}`, kind: 'story', category: 'New faces', label: `WK ${end} · NEW FACES`, season, week: end,
                    text: arrivals.length === 1 ? `Checking in on ${names[0]}` : 'New faces, first impressions',
                    body: `${names.join(', ')} ${arrivals.length === 1 ? 'wasn’t' : 'weren’t'} on last season’s manager list. Through Week ${end}: ${arrivals.map(t => `${ownerName(t.rid)}${ownerName(t.rid) === nameFor(t.rid) ? '' : ` (${nameFor(t.rid)})`} at ${recordText(t)}`).join('; ')}${Number(league.settings?.league_average_match) === 1 ? ', including median results' : ''}.`,
                    rosterIds: arrivals.map(t => t.rid), weight: 74,
                    related: [{ label: 'Manager continuity', text: `Compared verified owner accounts with the ${Number(season) - 1} league roster. A new team name alone does not count as a new manager. This does not claim these are first-ever appearances in the league.` }],
                });
            }
        }
        const result = { stories: stories.reverse(), previews, rivals, records, high, priorHigh, marginRecord, table: latestTable, completedThrough,
            archive: { historicalHigh, historicalRecords, allSeasons: [...new Set([...priorSeasons.map(s => String(s.league.season)), ...(completedThrough >= start ? [season] : [])])].sort(), high: archiveHigh, margin: archiveMargin, records: archiveRecords, margins: archiveMargins, complete: archiveComplete, rulesChanged, seasons: [...new Set([...comparableSeasons, ...(completedThrough >= start ? [season] : [])])].sort(), priorCount: priorSeasons.length } };
        const enriched = root.WrWireChronicles?.enrich(result, { league, board: headToHead ? board : null, start, end, nameFor, priorSeasons, currentForm, previousTable }) || result;
        const features = root.WrWireFeatures?.enrich(enriched, { league, weeks, start, end, priorSeasons, archiveComplete, nameFor, headToHead }) || enriched;
        const comparison = psycho && headToHead ? root.WrWireSeventhSeed.build({ league, table: latestTable, weeks, start, end, completedThrough, nameFor, priorSeasons }) : null;
        if (comparison && playoffReference) {
            comparison.related.splice(-1, 0, { label: 'Saved clause · ' + playoffReference.label, text: playoffReference.text });
        }
        const seedReport = ruling ? { text: ruling.name, body: ruling.text, rosterIds: comparison?.rosterIds || [], comparison: comparison?.comparison,
            related: [...(comparison?.related || []).filter(r => r.label !== root.WrWireSeventhSeed?.source), { label: 'Imported playoff ruling', text: ruling.name }] } : comparison;
        const storiesWithRules = features.stories.slice();
        for (const doc of activeDocs.filter(d => d.imported && d.category === 'general')) {
            storiesWithRules.push({ id: 'note:' + doc.key, kind: 'story', category: 'League notebook', label: 'LEAGUE NOTE',
                season, week: end, weight: 76, bylawReport: true, rosterIds: [], text: doc.name, body: doc.text });
        }
        if (seedingRule && headToHead && (ruling || completedThrough >= start && completedThrough === end)) {
            storiesWithRules.unshift({
                id: 'bylaws:' + season + ':' + end, kind: 'story', category: 'Playoff race', label: 'WK ' + end + ' · PLAYOFF RULES',
                season, week: end, weight: 92, bylawReport: true,
                text: 'How the playoff field is decided', body: seedingRule.text, rosterIds: [],
                related: [{ label: 'League rules · ' + seedingRule.label, text: seedingRule.text },
                    ...(ctbRule && playoffReference ? [{label:'Saved clause · ' + playoffReference.label, text:playoffReference.text}] : [])], ...(seedReport || {}),
            });
        }
        const withContext = s => {
            const story = { ...s, participants: s.participants || (s.rosterIds || []).map(participant) };
            return bylaws ? bylaws.annotate(story, clauses) : story;
        };
        const withPeople = { ...features, seedingRule, seedReport, stories: storiesWithRules.map(withContext), previews: features.previews.map(withContext) };
        return root.WrWireGraphics?.enrich(withPeople, { league, weeks, start, end, priorSeasons, archiveComplete, nameFor }) || withPeople;
    }
    root.WrWireStories = { build, loadArchive, signature, inspect, bounds, oldName, frontPage, weeklyLookback, standingTotals };
})(typeof window !== 'undefined' ? window : globalThis);
