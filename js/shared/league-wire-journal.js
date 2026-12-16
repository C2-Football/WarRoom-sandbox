// League journalism from scored evidence. Owner identities, never roster slots,
// connect seasons. The archive is lazy, bounded, cancellable and scope-labelled.
(function (root) {
    'use strict';
    const cache = new Map();
    const id = value => String(value);
    const points = row => root.App.LeagueLiveScores.rosterPoints(row);
    const fmt = n => Number(n).toFixed(2);
    const pointsPhrase = n => (/^(8|11|18|8\d)(?:\.|$)/.test(fmt(n)) ? 'An ' : 'A ') + fmt(n);
    // Divide the integer total before rounding half cents. Never average the median decisions.
    const perGame = (total, games) => fmt(Math.round(Math.round(total * 100) / games) / 100);
    const round = n => Math.round(n * 100) / 100;
    function signature(league) {
        const scoring = league.scoring_settings, slots = league.roster_positions;
        if (!scoring || typeof scoring !== 'object' || Array.isArray(scoring) || !Array.isArray(slots)) return null;
        const rules = Object.entries(scoring);
        if (!rules.length || rules.some(([key, value]) => !key.trim() || !Number.isFinite(value))) return null;
        if (slots.some(p => typeof p !== 'string' || !p.trim())) return null;
        const starters = slots.filter(p => p !== 'BN' && p !== 'IR' && p !== 'TAXI');
        return starters.length ? JSON.stringify([rules.sort(([a], [b]) => a.localeCompare(b)), starters.sort()]) : null;
    }
    const bounds = league => ({ start: Math.max(1, Number(league.settings?.start_week) || 1), end: Math.min(18, (Number(league.settings?.playoff_week_start) || 19) - 1) });
    const isH2H = league => !root.App?.Chopped?.isChopped?.(league) && league?.type !== 'chopped' && league?.leagueSkin?.type !== 'chopped';
    function owner(league, rid) {
        const rows=league?.rosters || [];
        const roster=rows.filter(r=>r && id(r.roster_id)===id(rid));
        const value=roster[0]?.owner_id;
        if (roster.length!==1 || !value || !(typeof value==='string' || Number.isSafeInteger(value)) ||
            !id(value).trim() || id(value).includes(':') || rows.filter(r=>r?.owner_id && id(r.owner_id)===id(value)).length!==1 ||
            (roster[0].league_id!=null && id(roster[0].league_id)!==id(league.league_id || league.id))) return null;
        return id(value);
    }
    function rowOwner(league,row) {
        const value=owner(league,row.roster_id);
        if (('owner_id' in row && id(row.owner_id)!==value) ||
            (row.league_id!=null && id(row.league_id)!==id(league.league_id || league.id))) return null;
        return value;
    }
    // Owner identity belongs to the season that produced the result. A renewed
    // franchise, team name or roster slot alone cannot connect two games.
    function meetings(league, weeks=[], throughWeek=0, priorSeasons=[]) {
        if (!league || !isH2H(league)) return [];
        const games=[], seen=new Set(), current=new Set((league.rosters || []).map(r=>owner(league,r.roster_id)).filter(Boolean));
        let source=league, calendar=weeks, stop=Number(throughWeek);
        while (source && isH2H(source) && Array.isArray(calendar)) {
            const leagueId=id(source.league_id || source.id || ''), season=String(source.season);
            if (!leagueId || seen.has(leagueId) || !/^\d{4}$/.test(season)) break;
            seen.add(leagueId);
            const {start,end}=bounds(source);
            for (let week=start;week<=Math.min(end,stop);week++) {
                const data=calendar.filter(w=>Number(w?.week)===week);
                if (data.length!==1) break;
                const pairs=inspect(data[0].rows,source,true,true);
                if (!pairs || (source.total_rosters!=null && data[0].rows.length!==Number(source.total_rosters))) break;
                for (const [a,b] of pairs) {
                    const oa=rowOwner(source,a), ob=rowOwner(source,b);
                    if (!oa || !ob || oa===ob || !current.has(oa) || !current.has(ob)) continue;
                    games.push({a:oa,b:ob,pa:points(a),pb:points(b),week,season,leagueId,pair:[a,b]});
                }
            }
            if (!source.previous_league_id) break;
            const linked=priorSeasons.filter(s=>s?.league && Number(s.league.season)<Number(season) && id(s.league.league_id || s.league.id)===id(source.previous_league_id));
            if (linked.length!==1) break;
            source=linked[0].league;
            calendar=linked[0].weeks;
            stop=Infinity;
        }
        return games.sort((x,y)=>x.season-y.season || x.week-y.week);
    }
    function oldName(league, rid) {
        const roster = league.rosters?.find(r => id(r.roster_id) === id(rid));
        const user = league.users?.find(u => u.user_id === roster?.owner_id);
        return String(user?.metadata?.team_name || user?.display_name || user?.username || `Team ${rid}`).trim();
    }
    function namedPlayer(pid, playerName) {
        const name = String(playerName?.(pid) || '').trim();
        return name && name !== id(pid) && !/^(?:Player\s+\S+|A starting player|Unknown(?: player)?|\d+)$/i.test(name) ? name : '';
    }
    function starterLead(row, playerName, week) {
        const starters = [...new Set((row.starters || []).filter(pid => pid && id(pid) !== '0').map(id))];
        // A partial box score cannot establish the lineup leader. Bench points
        // and today's roster are never evidence for a completed week's story.
        if (!starters.length || starters.some(pid => typeof row.players_points?.[pid] !== 'number' || !Number.isFinite(row.players_points[pid]))) return null;
        const best = Math.max(...starters.map(pid => row.players_points[pid]));
        const leaders = starters.filter(pid => row.players_points[pid] === best);
        const named = leaders.map(pid => ({ pid, name: namedPlayer(pid, playerName) })).filter(p => p.name);
        if (!named.length) return null;
        const name = named[0].name;
        const solo = [`${name} led the lineup with ${fmt(best)} points.`, `${name} was the leading starter at ${fmt(best)} points.`, `${name}’s ${fmt(best)} points led the starting lineup.`];
        const text = leaders.length === 1 ? (best > 0 ? choose(solo, week, row.roster_id) : solo[0])
            : leaders.length === 2 && named.length === 2 ? `${named[0].name} and ${named[1].name} shared the lineup lead with ${fmt(best)} points each.`
            : `${named[0].name} shared the lineup lead at ${fmt(best)} points.`;
        return { text, pid: named[0].pid };
    }
    const matchupKey = value => typeof value === 'string' || Number.isFinite(value) ? id(value).trim() : '';
    function inspect(rows, league, headToHead = isH2H(league), requireScores = true) {
        if (!Array.isArray(rows) || !rows.length || rows.some(r => !r || r.roster_id == null || !id(r.roster_id).trim() || (requireScores && points(r) == null))) return null;
        const ids = new Set(rows.map(r => id(r.roster_id)));
        if (ids.size !== rows.length) return null;
        if (league?.rosters?.length && (rows.length !== league.rosters.length || league.rosters.some(r => !ids.has(id(r.roster_id))))) return null;
        if (!headToHead) return [];
        const groups = new Map();
        for (const row of rows) {
            // An explicit null marks a bye alongside scheduled games. A missing
            // field or a week with no complete games cannot establish standings.
            if (row.matchup_id === null) continue;
            const key = matchupKey(row.matchup_id);
            if (!key) return null;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(row);
        }
        const pairs = [...groups.values()];
        return pairs.length && pairs.every(g => g.length === 2) ? pairs : null;
    }
    function usableSaved(saved, previous, year) {
        try {
            if (saved?.league?.status !== 'complete' || id(saved.league.league_id) !== id(previous) || !(Number(saved.league.season) > 0 && Number(saved.league.season) < year)
                || !Object.prototype.hasOwnProperty.call(saved.league, 'previous_league_id') || !Array.isArray(saved.league.users) || !saved.league.rosters?.length) return false;
            if (saved.league.rosters.some(r => !Object.prototype.hasOwnProperty.call(r, 'owner_id')
                || (Number(saved.league.settings?.divisions) >= 2 && (r.settings?.division ?? r.division) == null))) return false;
            const range = bounds(saved.league), weeks = new Map(saved.weeks.map(w => [Number(w.week), w.rows]));
            return range.end >= range.start && weeks.size === saved.weeks.length && Array.from({ length: range.end - range.start + 1 }, (_, i) => range.start + i).every(w => inspect(weeks.get(w), saved.league));
        } catch (_) { return false; }
    }
    async function loadArchive({ league, signal, force = false, retry = false, onProgress = () => {}, fetcher = (...args) => root.fetch(...args), now = Date.now }) {
        const key = `${league.league_id || league.id}|${league.season}|${league.previous_league_id || ''}`;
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
    const standingTotals = (...args) => root.App.LeagueLiveScores.standingTotals(...args);
    function ranked(stats, league, week) {
        const service = root.App.LeagueLiveScores;
        const compare = service.compareRecord || ((a,b) => (b.wins + b.ties / 2) - (a.wins + a.ties / 2));
        const rows = [...stats.values()].map(t => {
            const roster = league.rosters?.find(r => id(r.roster_id) === id(t.rid));
            const totals = service.standingTotals?.(league, t, roster, week);
            // Keep the game ledger untouched for past editions and averages.
            return { ...t, weeklyPF: round(t.pf), weeklyPA: round(t.pa), pointsThroughWeek: week,
                pf: totals?.pf != null ? totals.pf / 100 : round(t.pf), pa: totals?.pa != null ? totals.pa / 100 : round(t.pa),
                pointsSource: totals?.source || 'matchups', paSource: totals?.paSource || 'matchups' };
        }).sort((a, b) => compare(a, b) || b.pf - a.pf || id(a.rid).localeCompare(id(b.rid)));
        rows.forEach((r, i) => { const prev = rows[i - 1]; r.rank = prev && compare(prev, r) === 0 && prev.pf === r.pf ? prev.rank : i + 1; });
        return rows;
    }
    // Stable within a provider league and season. The score, team names,
    // array position, and amount of loaded history never enter an event key.
    const eventKey = (league, type, ...parts) => [
        league.platform || league.provider || 'sleeper', league.league_id || league.id, league.season, type, ...parts,
    ].map(part => encodeURIComponent(String(part))).join(':');
    const gameKey = (league, week, rosterIds) => eventKey(league, 'game', week, ...rosterIds.map(id).sort());

    // Both editions use the same seven-day reporting window. Provider IDs
    // identify separate trades even when the same teams exchange the same assets.
    function moves({ league, transactions, nameFor = rid => oldName(league, rid), playerName, now = Date.now() }) {
        const timestamp = t => Number(t.status_updated || t.created);
        const labels = new Map((league.rosters || []).map(r => [id(r.roster_id), r]));
        const recognized = rid => rid != null && labels.has(id(rid));
        const unique = new Map();
        for (const t of transactions || []) {
            if (!t || t.status !== 'complete' || !(timestamp(t) >= now - 7 * 86400000 && timestamp(t) <= now)) continue;
            if (t.league_id != null && id(t.league_id) !== id(league.league_id || league.id)) continue;
            if (t.season != null && id(t.season) !== id(league.season)) continue;
            const key = String(t.transaction_id ?? '').trim();
            if (!key || unique.has(key) && timestamp(unique.get(key)) >= timestamp(t)) continue;
            unique.set(key, t);
        }
        const recent = [...unique.values()].sort((a,b) => timestamp(b) - timestamp(a) || id(a.transaction_id).localeCompare(id(b.transaction_id)));
        const out = [];
        function add(t, ids, item) {
            const eventId = eventKey(league, 'transaction', t.transaction_id);
            const participants = ids.map(rid => root.WrWireIdentity?.resolve(league, rid, { teamName: nameFor(rid) })
                || { rosterId: rid, ownerId: owner(league, rid), teamName: nameFor(rid) });
            out.push({ id: eventId, eventId, stage: 'transaction', occurredAt: timestamp(t), season: String(league.season),
                kind: 'story', rosterIds: ids, participants, ...item });
        }
        const trades = recent.filter(t => t.type === 'trade');
        for (const t of trades) {
            const ids = t.roster_ids || [];
            if (!Array.isArray(ids) || ids.length < 2 || !ids.every(recognized) || new Set(ids.map(id)).size !== ids.length
                || !Array.isArray(t.draft_picks || []) || !Array.isArray(t.waiver_budget || [])) continue;
            const assets = Object.entries(t.adds || {}).map(([pid,rid]) => [namedPlayer(pid, playerName), rid]);
            for (const pick of t.draft_picks || []) {
                if (pick?.season && pick.round) assets.push([pick.season + ' round ' + pick.round + ' pick', pick.owner_id]);
            }
            for (const budget of t.waiver_budget || []) {
                if (Number(budget?.amount) > 0) assets.push(['$' + budget.amount + ' FAAB', budget.receiver]);
            }
            if (!assets.length || assets.some(([asset, rid]) => !asset || !ids.some(x => id(x) === id(rid)))) continue;
            const [[asset,recipient], ...rest] = assets;
            const partners = ids.filter(rid => id(rid) !== id(recipient)).map(nameFor);
            add(t, ids, { category: 'Trade desk', weight: 68, label: 'TRADE · LAST 7 DAYS',
                text: asset + ' to ' + nameFor(recipient) + (ids.length === 2 ? ' from ' + partners[0] : ' in a ' + ids.length + '-team deal'),
                body: rest.map(([part,rid]) => part + ' → ' + nameFor(rid)).join(' · ') });
        }
        const bids = recent.filter(t => t.type === 'waiver' && Number(t.settings?.waiver_bid) > 0 && Object.keys(t.adds || {}).length === 1);
        const top = Math.max(...bids.map(t => Number(t.settings.waiver_bid)));
        const leaders = bids.filter(t => Number(t.settings.waiver_bid) === top);
        for (const t of leaders) {
            const [[pid,rid]] = Object.entries(t.adds);
            const name = namedPlayer(pid, playerName);
            if (!recognized(rid) || !Number.isFinite(top)) continue;
            add(t, [rid], { category: 'Waiver desk', weight: 50, pid, label: (leaders.length > 1 ? 'TIED TOP BID' : 'TOP BID') + ' · LAST 7 DAYS',
                text: name ? name + ' to ' + nameFor(rid) + ' for $' + top : nameFor(rid) + ' spent $' + top + ' on a waiver claim' });
        }
        if (recent.length) out.push({ kind: 'faab', label: 'LAST 7 DAYS',
            text: recent.length + (recent.length === 1 ? ' move' : ' moves') + ' · ' + trades.length + (trades.length === 1 ? ' trade' : ' trades') });
        return out;
    }

    // A newly secured or lost berth outranks the routine result that produced
    // it. A fully verified final-week path can lead both. Weights break ties
    // among stories with comparable stakes, then the permanent key does.
    function priority(s) {
        if (s.stakes?.kind === 'race') return 150;
        if (s.stakes?.kind === 'clinch' && s.stakes.finalWeek) return 145;
        if (s.stakes?.kind === 'elimination') return 140;
        if (s.stakes?.kind === 'clinch') return 130;
        if (s.bylawReport) return 0;
        const evidence = (s.sources?.length ? 2 : 0) + (s.matchup ? 2 : 0) + (s.followedRivalry ? 2 : 0);
        return Math.min(110, s.weight || 40) + evidence;
    }
    const compareNews = (a,b) => priority(b) - priority(a) || (b.occurredAt || 0) - (a.occurredAt || 0)
        || String(a.eventId || a.id).localeCompare(String(b.eventId || b.id));
    function rank(stories, { chronological = false } = {}) {
        const groups = new Map();
        for (const story of stories) {
            if (story.contextOnly) continue;
            const key = story.eventId || story.id || story;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(story);
        }
        const ranked = [];
        for (const candidates of groups.values()) {
            candidates.sort(compareNews);
            const recap = candidates.find(s => s.kind === 'recap');
            if (!recap) { ranked.push(candidates[0]); continue; }
            const related = [...(recap.related || [])];
            for (const item of candidates) {
                // Add the new fact, never another copy of the score or result.
                if (item.stage !== 'fallout' || !item.text || item.text === recap.text || related.some(r => r.text === item.text)) continue;
                if (['On a roll', 'Streak snapped', 'Back in business'].includes(item.category)) continue;
                if (item.category === 'Scoring crown' && candidates.some(c => c.kind === 'record' && c.metric === item.metric)) continue;
                const detail = item.category === 'Title watch' ? item.body?.split('\n\n')[1] : null;
                related.push({ label: item.category, text: detail || item.text });
            }
            const sources = [...new Map(candidates.flatMap(s => s.sources || []).map(source => [JSON.stringify(source), source])).values()];
            ranked.push({ ...recap, related, ...(sources.length ? { sources } : {}), weight: Math.max(...candidates.map(s => s.weight || 40)) });
        }
        const season = s => Number(s.eventSeason || s.season) || 0;
        // Return fixtures can have exactly the same headline. Identify the
        // distinct results without giving a corrected game a new event key.
        const repeated = new Map();
        for (const story of ranked) {
            if (story.kind !== 'recap' || story.matchup?.length !== 2) continue;
            const key = JSON.stringify([story.league?.league_id || story.league?.id, season(story), story.text]);
            if (!repeated.has(key)) repeated.set(key, []);
            repeated.get(key).push(story);
        }
        for (const matches of repeated.values()) {
            if (matches.length < 2) continue;
            const scores = matches.map(s => s.matchup.map(t => fmt(t.score)).join('–'));
            matches.forEach((s, i) => {
                s.text += ' · ' + (scores.indexOf(scores[i]) === scores.lastIndexOf(scores[i]) ? scores[i] : 'Week ' + s.week);
            });
        }
        return ranked.sort((a,b) => (chronological && (season(b) - season(a) || (b.week || 0) - (a.week || 0))) || compareNews(a,b));
    }
    // Report confirmed changes only. A seeded projection, even after the
    // final game, is not evidence that a team clinched or was eliminated.
    function finalWeekRecap(recap, subject, current, prior, nameFor) {
        const { race, ledger } = current;
        const [winner, other] = recap.matchup;
        const margin = winner.score - other.score;
        const won = margin > 0 && id(winner.rid) === subject.id;
        const exit = subject.status === 'Eliminated';
        const settled = prior.model.statusById;
        const lastSpot = Object.values(settled).filter(s => s === 'Clinched').length === race.slots - 1;
        const place = lastSpot ? 'the last playoff spot' : 'a playoff berth';
        const game = rid => ledger.rows.find(r => r.rosterId === rid).weekly.at(-1);
        const result = game(subject.id);
        const rivals = prior.race.rows.filter(r => !settled[r.id] && r.id !== subject.id);
        const paragraphs = recap.body.split('\n\n');
        // The original headline may have been the only place naming the
        // opponent, the winner of a close game, or the score of a draw.
        if (!margin) paragraphs.unshift(winner.name + ' and ' + other.name + ' tied at ' + fmt(winner.score) + '.');
        else if (recap.category !== 'Rematch') {
            paragraphs[0] = winner.name + ' ' + fmt(winner.score) + '–' + fmt(other.score) + ' ' + other.name;
        }
        // The new headline can name the losing team. The starter came from
        // the winning lineup, even when a different team won the berth.
        if (recap.featuredPid) paragraphs[1] = 'For ' + winner.name + ', ' + paragraphs[1];
        if (recap.stakes.changes.length === 2 && recap.stakes.changes.every(t => t.status === subject.status)) {
            recap.text = winner.name + ' and ' + other.name + (exit ? ' both eliminated' : ' both playoff-bound');
            recap.body = paragraphs.join('\n\n');
            return;
        }
        if (exit) {
            const scores = ledger.rows.map(r => r.weekly.at(-1).pts);
            const outscored = scores.filter(score => score < result.pts).length;
            if (won) recap.text = subject.name + ' eliminated despite beating ' + other.name;
            else if (!margin) recap.text = subject.name + ' eliminated after a tie with ' + other.name;
            else if (scores.filter(score => score >= winner.score).length === 1) {
                recap.text = subject.name + ' eliminated after a loss to Week ' + recap.week + '’s top scorer';
            } else if (outscored >= scores.length / 2) {
                recap.text = subject.name + ' eliminated despite outscoring ' + outscored + ' of ' + (scores.length - 1) + ' rivals';
            } else recap.text = subject.name + ' out of the playoffs after ' + pointsPhrase(margin).toLowerCase() + '-point loss';
        } else if (won) recap.text = pointsPhrase(margin) + '-point win and ' + place + ' for ' + subject.name;
        else recap.text = (lastSpot ? 'The last playoff spot' : 'A playoff berth') + ' goes to ' + subject.name +
            (!margin ? ' after a tie' : ' despite ' + pointsPhrase(margin).toLowerCase() + '-point loss');

        if (race.decisionsPerWeek === 2) {
            const median = result.median;
            const threshold = median.toFixed(3).replace(/(\.\d\d)0$/, '$1');
            const split = g => (g.pts > g.median && g.pts < g.opponentPoints) || (g.pts < g.median && g.pts > g.opponentPoints);
            const decision = result.pts === median ? 'matched' : result.pts > median ? 'beat' : 'fell short of';
            let detail = subject.name + ' ' + decision + ' the ' + threshold + ' league median' + (split(result) ? ' to finish 1–1 for the week.' : '.');
            if (!exit && lastSpot && rivals.length === 1 && !recap.rosterIds.some(rid => id(rid) === rivals[0].id)) {
                const rival = rivals[0], score = game(rival.id);
                if (split(result) && split(score) && score.pts < median && result.pts > median) {
                    detail += ' ' + nameFor(rival.id) + ' won head-to-head but fell short at ' + fmt(score.pts) + '.';
                }
            }
            paragraphs.splice(1, 0, detail);
        } else if (!exit && lastSpot && won) {
            const before = prior.race.rows.find(r => r.id === subject.id);
            const tied = rivals.filter(r => r.record === before.record);
            if (tied.length === 2 && tied.every(r => game(r.id).pts < game(r.id).opponentPoints)) {
                paragraphs.splice(1, 0, nameFor(tied[0].id) + ' and ' + nameFor(tied[1].id) + ' entered the week level with ' + subject.name +
                    ' at ' + before.record + '. Both lost.');
            }
        }
        recap.body = paragraphs.join('\n\n');
    }

    // A result changes the race only when the shared HQ resolver can
    // establish both cutoffs from complete, comparable standings.
    function raceCoverage({ league, weeks, start, end, table, previousTable, seedingRule, seedReport, priorSeasons, stories, board, nameFor, previews, cutoffs }) {
        const service = root.App?.PlayoffSeeding;
        if (!service?.prepare || !root.WrWireHunt?.ledger || !root.WrWirePlayoffs?.race || end <= start) return;
        const at = (through, standings) => {
            if (cutoffs.has(through)) return cutoffs.get(through);
            const ledger = root.WrWireHunt.ledger(league, weeks, through);
            if (!ledger) return null;
            const race = root.WrWirePlayoffs.race({ league, ledger, edition: { completedThrough: through, table: standings, seedingRule } });
            if (!race.rows?.length || race.forecastHold) return null;
            const model = service.prepare({ league, race, ledger, priorSeasons });
            const state = model.available ? { race, ledger, model } : null;
            cutoffs.set(through, state);
            return state;
        };
        const current = at(end, table), prior = current && at(end - 1, previousTable);
        if (!current || !prior || current.model.mode !== prior.model.mode) return;
        const { race, ledger, model } = current, { slots } = race;
        const byId = new Map(race.rows.map(r => [r.id, r]));
        for (const recap of stories) {
            if (recap.kind !== 'recap' || recap.week !== end) continue;
            const changes = recap.rosterIds.map(id).flatMap(rid => {
                const status = model.statusById[rid];
                return !status || prior.model.statusById[rid] ? [] : [{ id: rid, name: nameFor(rid), status }];
            });
            if (!changes.length) continue;
            const finalWeek = race.remainingWeeks === 0;
            const subject = changes.find(t => t.status === (finalWeek ? 'Clinched' : 'Eliminated')) || changes[0];
            const exit = subject.status === 'Eliminated', row = byId.get(subject.id);
            // Retain a factual version if a source fails on the next refresh.
            recap.resultOnly = { ...recap };
            recap.stakes = { kind: exit ? 'elimination' : 'clinch', throughWeek: end, slots, changes };
            if (finalWeek) recap.stakes.finalWeek = true;
            const [winner, runnerUp] = recap.matchup;
            const margin = winner.score - runnerUp.score;
            const shared = changes.length === 2 && changes.every(t => t.status === subject.status);
            if (finalWeek) finalWeekRecap(recap, subject, current, prior, nameFor);
            else if (shared) recap.text = changes[0].name + ' and ' + changes[1].name + (exit ? ' both eliminated' : ' both playoff-bound');
            else if (exit) recap.text = subject.name + ' out of the playoff race';
            else if (margin > 0 && id(winner.rid) === subject.id) {
                recap.text = margin >= 40 ? pointsPhrase(margin) + '-point win and a playoff berth for ' + subject.name
                    : subject.name + ' playoff-bound after beating ' + runnerUp.name;
            } else recap.text = 'A playoff spot for ' + subject.name;
            if (recap.followedRivalry) recap.related = [...recap.related, { label: 'Rivalry result', text: recap.resultOnly.text }];
            const extra = changes.filter(t => !shared && t !== subject).map(t => t.name + (t.status === 'Eliminated' ? ' is out of contention.' : ' has clinched a playoff spot.'));
            if (exit && race.remainingWeeks > 0) {
                const ceiling = recordText({ ...row, wins: row.maxWins });
                const last = race.rows[slots - 1];
                const division = model.automaticBerths && model.divisions.find(group => group.ids.includes(subject.id));
                const ahead = race.rows.filter(t => t.wins > row.maxWins + row.ties / 2);
                const rival = division && ahead.find(t => division.ids.includes(t.id));
                const wildcards = slots - model.automaticBerths;
                if (rival && wildcards > 0 && ahead.length >= slots) extra.push(
                    'Winning out would leave ' + subject.name + ' at ' + ceiling + ', behind division rival ' + nameFor(rival.id) + ' (' + rival.record + '). Of the ' +
                    ahead.length + ' teams already on ' + Math.min(...ahead.map(t => t.wins)) + ' or more wins, at least ' +
                    (ahead.length - model.automaticBerths) + ' will compete for ' + wildcards + (wildcards === 1 ? ' wildcard.' : ' wildcards.'));
                else if (last.wins > row.maxWins + row.ties / 2 && !model.automaticBerths) extra.push(
                    'Winning out would leave ' + subject.name + ' at ' + ceiling + ', short of the ' + last.wins + ' wins already on the board for ' + nameFor(last.id) + ' in ' + (slots === 6 ? 'sixth place' : 'the No. ' + slots + ' spot') + '.');
                else extra.push('The best possible finish for ' + subject.name + ' is ' + ceiling + '.');
            }
            if (extra.length) recap.body += '\n\n' + extra.join(' ');
        }

        // Only a complete final-week schedule can support a named path.
        if (race.remainingWeeks !== 1 || board?.week !== end + 1 || model.current?.unresolved) return;
        const pairs = inspect(board.rows, league, true, false);
        if (!pairs || pairs.length * 2 !== race.rows.length) return;
        const opponents = new Map();
        for (const [a,b] of pairs) {
            opponents.set(id(a.roster_id), id(b.roster_id)); opponents.set(id(b.roster_id), id(a.roster_id));
        }
        const alive = race.rows.filter(r => !model.statusById[r.id]);
        if (!alive.length || alive.some(t => alive.some(r => r.id === opponents.get(t.id)))) return;
        const [leader, next] = alive;
        const contenders = alive.map(t => ({ id: t.id, name: nameFor(t.id), record: t.record, pointsFor: t.pointsFor,
            opponentId: opponents.get(t.id), opponentName: nameFor(opponents.get(t.id)) }));
        if (contenders.some(t => !Number.isFinite(t.pointsFor) || !t.opponentId)) return;
        const highlight = (team, consequence) => {
            const preview = previews?.find(s => s.rosterIds.map(id).includes(team.id));
            if (!preview) return;
            preview.weight = 100;
            preview.body = consequence + '\n\n' + preview.body;
        };
        const publish = (text, body, related = []) => {
            const eventId = eventKey(league, 'race', end, slots);
            stories.unshift({ id: eventId, eventId, stage: 'analysis', kind: 'story', category: 'Playoff race',
                season: String(league.season), week: end, label: 'PLAYOFF RACE · WEEK ' + board.week, weight: 100,
                stakes: { kind: 'race', throughWeek: end, slots, contenders, mode: model.mode },
                text, body, rosterIds: contenders.map(t => t.id), related });
        };
        if (model.mode === 'ctb' && race.supported && alive.length === 2 && race.decisionsPerWeek === 2 &&
            race.rows[slots - 1].id === leader.id && race.rows[slots].id === next.id && !leader.ties && !next.ties &&
            leader.wins === next.wins + 2 && next.pointsFor > leader.pointsFor) {
            const [inPlace, chaser] = contenders;
            const draw = recordText({ ...leader, losses: leader.losses + 2 });
            highlight(inPlace, inPlace.name + ' can clinch a playoff spot with at least a tie in either the matchup or the median game.');
            highlight(chaser, chaser.name + ' needs both wins and two losses by ' + inPlace.name + ' to take sixth.');
            publish('A Week ' + board.week + ' tie is enough for ' + inPlace.name,
                'A draw against ' + inPlace.opponentName + ' or a score exactly at the league median would secure a playoff spot. Two wins separate ' + inPlace.name + ' (' + inPlace.record + ') and ' + chaser.name + ' (' + chaser.record + ').' +
                '\n\nThe only opening for ' + chaser.name + ' is a win over ' + chaser.opponentName + ' and a score above the median, paired with a loss for ' + inPlace.name + ' and a score below the median.' +
                '\n\nBoth would finish ' + draw + '. ' + chaser.name + ' already leads by ' + fmt(chaser.pointsFor - inPlace.pointsFor) + ' points and would extend that lead in Week ' + board.week + ', taking sixth on the scoring tiebreak.');
        }
        if (model.mode !== 'psycho' || !seedReport?.finalWeek || seedReport.criterion !== 'total points scored' ||
            seedReport.winnerId !== leader.id || seedReport.rosterIds.length !== 3 || alive.length !== 4 ||
            !alive.slice(0, 3).every(t => seedReport.rosterIds.includes(t.id) && t.record === leader.record && !t.ties)) return;
        const [first, second, third, fourth] = contenders;
        const extra = alive[3];
        if (first.pointsFor <= second.pointsFor || second.pointsFor <= third.pointsFor || extra.ties || extra.wins + 1 !== leader.wins) return;
        const meetings = (a,b) => ledger.rows.find(t => t.rosterId === a.id).weekly.filter(g => g.opponentId === b.id);
        const games = meetings(third, first);
        if (games.length !== 1 || games[0].pts <= games[0].opponentPoints || meetings(second, third).length !== 0) return;
        const game = games[0], draw = recordText({ ...leader, losses: leader.losses + 1 });
        highlight(third, 'If ' + third.name + ' and ' + first.name + ' win and ' + second.name + ' loses, the Week ' + game.week + ' win over ' + first.name + ' gives ' + third.name + ' seventh.');
        publish(third.name + ' can pass ' + first.name + ' without making up ' + fmt(first.pointsFor - third.pointsFor) + ' points',
            first.name + ' holds seventh by ' + fmt(first.pointsFor - second.pointsFor) + ' points over ' + second.name + '. If ' + first.name + ' and ' + third.name + ' both win in Week ' + board.week + ' and ' + second.name + ' loses, the spot goes to ' + third.name + '. Their head-to-head tiebreak goes back to Week ' + game.week + ', when ' + third.name + ' beat ' + first.name + ' ' + fmt(game.pts) + '–' + fmt(game.opponentPoints) + '.' +
            '\n\nThe three ' + first.record + ' teams played uneven schedules against one another, so a three-way tie goes to total points first. If all three lose, ' + fourth.name + ' can join them at ' + draw + ' by beating ' + fourth.opponentName + '.',
            [{ label: 'Week ' + board.week + ' opponents', text: contenders.slice(0,3).map(t => t.name + ' vs. ' + t.opponentName).join(' · ') }]);
    }
    // Front-page slots belong to distinct current stories, never archive facts.
    function frontPage(stories, limit = 5) {
        const subjects = new Set(), categories = new Set(), matchups = new Set(), texts = new Set();
        return rank(stories.filter(s => !s.documentary && !s.feature && !s.bylawReport && !s.opinion)).filter(s => {
            const teamIds = s.stakes?.changes?.map(t => t.id) || (s.rosterIds || []).map(id);
            const pair = (s.preview || s.kind === 'recap') && s.rosterIds?.length === 2 ? s.rosterIds.map(id).sort().join(':') : null;
            const category = s.stakes?.kind || s.category || s.kind;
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
    function qualificationSource({ league, priorSeasons = [], documents = [], latest = true }) {
        const bylaws = root.WrWireBylaws;
        const activeDocs = latest ? documents : documents.filter(d => !d.imported || d.category === 'bylaws');
        const clauses = bylaws?.clausesOf(activeDocs) || [];
        const psycho = root.WrWireSeventhSeed?.applies(league, priorSeasons);
        const ruling = activeDocs.find(d => d.imported && d.category === 'playoff_ruling');
        const playoffReference = bylaws?.playoffClause(clauses);
        const ctbRule = root.WrWireFieldSeeding?.isCtb?.(league) ? root.WrWireFieldSeeding.ctbRule : null;
        const seedingRule = ruling ? { label: ruling.name, text: ruling.text } : psycho ? { label: root.WrWireSeventhSeed.source, text: root.WrWireSeventhSeed.rule } : ctbRule || playoffReference;
        return { bylaws, activeDocs, clauses, psycho, ruling, playoffReference, ctbRule, seedingRule };
    }

    function build({ weeks = [], start = 1, end = 0, nameFor = rid => `Team ${rid}`, playerName = pid => `Player ${pid}`, headToHead = true, league = {}, priorSeasons = [], archiveComplete = false, board = null, rivalries = [], documents = [], latest = true, forecastHold = '', ruleRevision = '' }) {
        headToHead = headToHead && isH2H(league);
        forecastHold = forecastHold || root.App?.PlayoffSeeding?.formatHold?.(league, priorSeasons) || '';
        start = Math.max(start, bounds(league).start);
        const stories = [], records = [], games = headToHead ? meetings(league,weeks,end,priorSeasons) : [], stats = new Map(), runs = new Map();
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
            if (!(Number(s.league.season) > 0 && Number(s.league.season) < Number(season))) return;
            const range = bounds(s.league), reviewWeeks = new Map();
            const sameRules = seasonSignature !== null && signature(s.league) === seasonSignature;
            rulesChanged ||= !sameRules;
            const count = range.end - range.start + 1;
            let inRangeWeeks = 0;
            for (const w of s.weeks || []) {
                const week = Number(w.week);
                if (!Number.isInteger(week) || week < range.start || week > range.end) continue;
                inRangeWeeks++;
                const pairs = inspect(w.rows, s.league);
                if (pairs) reviewWeeks.set(week, { week, rows: w.rows, pairs });
            }
            const complete = count > 0 && inRangeWeeks === count && reviewWeeks.size === count;
            const comparable = sameRules && complete;
            if (comparable) comparableSeasons.push(String(s.league.season));
            for (const w of reviewWeeks.values()) {
                w.rows.forEach(r => { historicalHigh = collectRecord(points(r), historicalRecords, { season: s.league.season, week: w.week, ...recordIdentity(s.league, r.roster_id, oldName(s.league, r.roster_id)), points: points(r) }, historicalHigh); });
                if (comparable) w.rows.forEach(r => { archiveHigh = collectRecord(points(r), archiveRecords, { season: s.league.season, week: w.week, ...recordIdentity(s.league, r.roster_id, oldName(s.league, r.roster_id)), points: points(r) }, archiveHigh); });
                if (!isH2H(s.league)) continue;
                w.pairs.forEach(([a, b]) => {
                    const gap = round(Math.abs(points(a) - points(b)));
                    const winner = points(a) > points(b) ? a : points(b) > points(a) ? b : null;
                    if (comparable && gap > 0) archiveMargin = collectRecord(gap, archiveMargins, { season: s.league.season, week: w.week, ...recordIdentity(s.league, winner.roster_id, oldName(s.league, winner.roster_id)), points: gap }, archiveMargin);
                    const winOwner = winner && owner(s.league, winner.roster_id);
                    if (winOwner) careerWins.set(winOwner, (careerWins.get(winOwner) || 0) + 1);
                });
            }
            // A plain linked league still deserves an archive feature. Require
            // every regular-season week; never turn a regular-season leader into
            // a champion or compare its raw points with another scoring era.
            if (!root.WrWireChronicles?.select(league) && isH2H(s.league) && complete && [...reviewWeeks.values()].every(w => w.pairs.length * 2 === w.rows.length)) {
                const pastStats = new Map(), closeGames = [], peaks = [];
                for (let week = range.start; week <= range.end; week++) {
                    const w = reviewWeeks.get(week);
                    if (!w) break;
                    w.rows.forEach(r => {
                        const rid = id(r.roster_id);
                        if (!pastStats.has(rid)) pastStats.set(rid, { rid: r.roster_id, wins: 0, losses: 0, ties: 0, pf: 0, pa: 0 });
                        pastStats.get(rid).pf += points(r);
                        peaks.push({ rid: r.roster_id, week, points: points(r) });
                    });
                    w.pairs.forEach(pair => {
                        const [a, b] = pair.slice().sort((a, b) => points(b) - points(a)), gap = round(points(a) - points(b));
                        pastStats.get(id(a.roster_id))[gap > 0 ? 'wins' : 'ties']++;
                        pastStats.get(id(b.roster_id))[gap > 0 ? 'losses' : 'ties']++;
                        pastStats.get(id(a.roster_id)).pa += points(b);
                        pastStats.get(id(b.roster_id)).pa += points(a);
                        closeGames.push({ a: a.roster_id, b: b.roster_id, pa: points(a), pb: points(b), week, gap });
                    });
                    if (Number(s.league.settings?.league_average_match) === 1) {
                        const values = w.rows.map(points).sort((a, b) => a - b), mid = Math.floor(values.length / 2), median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
                        w.rows.forEach(r => pastStats.get(id(r.roster_id))[points(r) > median ? 'wins' : points(r) < median ? 'losses' : 'ties']++);
                    }
                }
                const table = ranked(pastStats, s.league, range.end), topValue = table[0].wins + table[0].ties / 2;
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
                    text: leaders.length === 1 ? `${names[0]}’s ${recordText(leaders[0])} regular season in ${s.league.season}` : `${s.league.season} finished level at the top`, body: `${lead}\n\n${scoring} ${finish}`, weight: 48,
                    sources: [...reviewWeeks.keys()].sort((a, b) => a - b).map(week => ({ label: `Sleeper ${s.league.season} Week ${week}`, url: `https://api.sleeper.app/v1/league/${encodeURIComponent(s.league.league_id || s.league.id)}/matchups/${week}` })),
                    related: [{ label: 'Season scope', text: `All ${count} regular-season weeks, ${range.start}–${range.end}, were checked. Records${scope} and points use that season’s rules. Regular-season leadership is not a championship or an official playoff seed.` }] });
            }
        });
        const priorHigh = archiveHigh, priorMargin = archiveMargin;
        const series = (a, b, before=Infinity) => games.filter(g => (g.season!==season || g.week<before) &&
            ((g.a === a && g.b === b) || (g.a === b && g.b === a)));
        let latestTable = [], previousTable = [], currentForm = [];
        const tables = new Map();
        const streakScope = Number(league.settings?.league_average_match) === 1 ? 'head-to-head ' : '';
        const seats = Number(league.settings?.playoff_teams) || 0;
        const lastReg = bounds(league).end;
        const { bylaws, activeDocs, clauses, psycho, ruling, playoffReference, ctbRule, seedingRule } = qualificationSource({ league, priorSeasons, documents, latest });
        const simpleRace = !forecastHold && !seedingRule && headToHead && seats > 0 && Number(league.settings?.divisions || 0) === 0 && [0, 1].includes(league.settings?.playoff_seed_type);
        const briefCategories = new Set(['Record book', 'History made', 'Scoring crown', 'Milestone', 'Career milestone', 'Streak snapped', 'Back in business', 'On a roll', 'Hard luck', 'Power shift']);
        for (let week = start; week <= end; week++) {
            const rows = previous.get(week), pairs = inspect(rows, league, headToHead);
            if (!pairs) break;
            completedThrough = week;
            const weeklyBriefs = [], rowsById = new Map(rows.map(row => [id(row.roster_id), row]));
            const leads = new Map(rows.map(row => [id(row.roster_id), starterLead(row, playerName, week)]));
            const add = (kind, category, text, body, rosterIds = [], extra = {}) => {
                const identifiers = rosterIds.map(id).sort();
                const pair = identifiers.length && pairs.find(game => identifiers.every(rid => game.some(row => id(row.roster_id) === rid)));
                const key = eventKey(league, 'report', week, category, extra.metricLabel || '', ...identifiers);
                const eventId = pair ? gameKey(league, week, pair.map(row => row.roster_id)) : key;
                const story = { id: kind === 'recap' ? eventId : key, eventId, stage: kind === 'recap' ? 'result' : 'fallout',
                    kind, category, week, season, label: `WK ${week} · ${category.toUpperCase()}`, text, body, rosterIds, ...extra };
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
            rows.forEach(r => { if (!stats.has(id(r.roster_id))) stats.set(id(r.roster_id), { rid: r.roster_id, wins: 0, losses: 0, ties: 0, pf: 0, pa: 0 }); });
            previousTable = ranked(stats, league, week - 1);
            const before = new Map(previousTable.map(t => [id(t.rid), t]));
            const sorted = rows.slice().sort((a, b) => points(b) - points(a)), best = points(sorted[0]);
            const top = sorted.filter(r => points(r) === best), winners = top.map(r => nameFor(r.roster_id)).join(' & ');
            if (high !== null && best >= high) add('record', 'Record book', `${best > high ? 'A new season scoring high' : 'Season scoring high matched'}: ${winners}`, `${pointsPhrase(best)}-point week ${best > high ? 'beats' : 'matches'} the season’s previous high of ${fmt(high)}.`, top.map(r => r.roster_id), { weight: 85, metric: fmt(best), metricLabel: 'fantasy points' });
            if (priorHigh !== null && best > archiveHigh) add('record', 'History made', `An archive scoring high for ${winners}`, `${pointsPhrase(best)}-point week beats the previous high of ${fmt(archiveHigh)}.\n\nThe comparison covers ${comparableSeasons.join(', ')} and ${season} through Week ${week}, with matching scoring rules and starting positions.`, top.map(r => r.roster_id), { weight: 100, metric: fmt(best), metricLabel: 'new archive high' });
            if (high === null || best >= high) {
                if (high === null || best > high) records.length = 0;
                top.forEach(r => records.push({ week, rosterId: r.roster_id, ...recordIdentity(league, r.roster_id, nameFor(r.roster_id)), points: best })); high = best;
            }
            rows.forEach(r => { historicalHigh = collectRecord(points(r), historicalRecords, { season, week, ...recordIdentity(league, r.roster_id, nameFor(r.roster_id)), points: points(r) }, historicalHigh); });
            rows.forEach(r => { archiveHigh = collectRecord(points(r), archiveRecords, { season, week, ...recordIdentity(league, r.roster_id, nameFor(r.roster_id)), points: points(r) }, archiveHigh); });
            add('story', 'Scoring crown', choose([`Week ${week}’s high score: ${winners}`, `${winners} led the scoring in Week ${week}`, `${fmt(best)} points put ${winners} on top`], week, top[0].roster_id), `${top.length > 1 ? 'A share of the weekly crown' : 'The highest score of the week'}: ${fmt(best)} points in a ${rows.length}-team field.${top.length === 1 && sorted[1] ? ` That’s ${fmt(best - points(sorted[1]))} more than the next-best total.` : ''}`, top.map(r => r.roster_id), { weight: 45, metric: fmt(best), metricLabel: 'weekly high' });
            rows.forEach(r => {
                const t = stats.get(id(r.roster_id));
                t.pf = round(t.pf + points(r));
            });
            // A posted season total can differ from the sum of the game
            // scores. Wait for this week's record before testing milestones.
            const milestones = table => rows.forEach(r => {
                const rid = id(r.roster_id), team = table.get(rid);
                const milestone = Math.floor(team.pf / 500) * 500;
                if (milestone < 1000 || before.get(rid).pf >= milestone) return;
                const text = team.pointsSource === 'posted' && team.pf !== team.weeklyPF
                    ? `Sleeper lists ${fmt(team.pf)} season points through Week ${week}. The matchup scores add up to ${fmt(team.weeklyPF)}.`
                    : `${pointsPhrase(points(r))}-point Week ${week} brought the season total to ${fmt(team.pf)}.`;
                add('story', 'Milestone', `${nameFor(r.roster_id)} reached ${milestone.toLocaleString('en-US')} points`, text, [r.roster_id], { weight: 55, metric: milestone.toLocaleString('en-US'), metricLabel: 'season points' });
            });
            if (!headToHead) { milestones(stats); continue; }
            currentForm = [];
            const paired = new Set(), recaps = [];
            const margins = [];
            pairs.forEach(pair => {
                const [a, b] = pair.slice().sort((x, y) => points(y) - points(x));
                const ra = id(a.roster_id), rb = id(b.roster_id), oa = rowOwner(league,a), ob = rowOwner(league,b);
                paired.add(ra); paired.add(rb);
                const gap = round(points(a) - points(b)), runA = runs.get(ra) || 0, runB = runs.get(rb) || 0;
                const meetings = oa && ob ? series(oa, ob, week) : [];
                const last = meetings[meetings.length - 1];
                const reversal = gap > 0 && last && (last.a === oa ? last.pa < last.pb : last.pb < last.pa);
                margins.push({ a, b, gap });
                const star = leads.get(ra);
                const title = gap === 0 ? `${nameFor(a.roster_id)} and ${nameFor(b.roster_id)} tied at ${fmt(points(a))}`
                    : runB >= 3 ? `${nameFor(a.roster_id)} ended a ${runB}-game ${streakScope}winning streak for ${nameFor(b.roster_id)}`
                    : runA <= -3 ? `${nameFor(a.roster_id)} back in the win column after ${Math.abs(runA)} ${streakScope}losses`
                    : gap <= 3 ? `${nameFor(a.roster_id)} edged ${nameFor(b.roster_id)} by ${fmt(gap)}`
                    : gap >= 40 ? `${pointsPhrase(gap)}-point win for ${nameFor(a.roster_id)}`
                    : `${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)}`;
                const result = `${fmt(points(a))}–${fmt(points(b))}`;
                const winner = nameFor(a.roster_id), opponent = nameFor(b.roster_id);
                const lede = gap === 0 ? ''
                    : reversal ? `${winner} avenged the Week ${last.week} loss${Number(last.season) !== Number(season) ? ' of ' + last.season : ''} to ${opponent}, ${result}.`
                    : runB >= 3 ? `${winner} won ${result}.`
                    : runA <= -3 ? `${winner} beat ${opponent} ${result}.`
                    : gap >= 40 ? `${winner} won ${result} over ${opponent}.`
                    : gap <= 3 ? `Final score · ${result}`
                    : `${winner} ${fmt(points(a))}–${fmt(points(b))} ${opponent}`;
                const lead = star && gap > 0 ? star.text : '';
                const recap = add('recap', reversal ? 'Rematch' : gap > 0 && gap <= 3 ? 'Down to the wire' : 'Game recap', title,
                    [lede, lead].filter(Boolean).join('\n\n'),
                    [a.roster_id, b.roster_id], { featuredPid: gap > 0 ? star?.pid : null, weight: reversal ? 83 : gap > 0 && gap <= 3 ? 78 : 35, matchup: [{ name: nameFor(a.roster_id), score: points(a), rid: a.roster_id }, { name: nameFor(b.roster_id), score: points(b), rid: b.roster_id }], related: [] });
                recaps.push({ recap, a, b, gap });
                if (last) recap.related.push({ label: 'Last meeting', text: `${last.season} · Week ${last.week}: ${ownerName(a.roster_id)} ${fmt(last.a === oa ? last.pa : last.pb)}–${fmt(last.a === oa ? last.pb : last.pa)} ${ownerName(b.roster_id)}.` });
                if (gap > 0 && runB >= 3) add('story', 'Streak snapped', `${runB}-game ${streakScope}streak over: ${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)}`, `${nameFor(b.roster_id)} had won ${runB} straight head-to-head games before this ${fmt(points(a))}–${fmt(points(b))} loss to ${nameFor(a.roster_id)}.`, [a.roster_id, b.roster_id], { weight: 88 });
                if (gap > 0 && runA <= -3) add('story', 'Back in business', `A win at last for ${nameFor(a.roster_id)}`, `The head-to-head losing streak ended at ${Math.abs(runA)}. ${nameFor(a.roster_id)} beat ${nameFor(b.roster_id)} ${fmt(points(a))}–${fmt(points(b))}.`, [a.roster_id], { weight: 72 });
                [a, b].forEach(r => {
                    const rid = id(r.roster_id), win = gap > 0 && r === a, currentRun = runs.get(rid) || 0, t = stats.get(rid);
                    if (gap === 0) { t.ties++; runs.set(rid, 0); }
                    else { t[win ? 'wins' : 'losses']++; runs.set(rid, win ? Math.max(0, currentRun) + 1 : Math.min(0, currentRun) - 1); }
                    const opponent = r === a ? b : a;
                    t.pa = round(t.pa + points(opponent));
                    currentForm.push({ rid: r.roster_id, opponentId: opponent.roster_id, points: points(r), opponentPoints: points(opponent), run: runs.get(rid), previousRun: currentRun });
                    if (runs.get(rid) >= 3) add('story', 'On a roll', `${runs.get(rid)} straight ${streakScope}wins for ${nameFor(r.roster_id)}`, `${nameFor(r.roster_id)} beat ${nameFor(opponent.roster_id)} ${fmt(points(r))}–${fmt(points(opponent))}, extending the head-to-head winning streak to ${runs.get(rid)}.`, [r.roster_id], { weight: 65, metric: String(runs.get(rid)), metricLabel: `straight ${streakScope}wins` });
                });
                const losingRank = 1 + sorted.filter(r => points(r) > points(b)).length;
                const sharedRank = sorted.some(r => r !== b && points(r) === points(b));
                if (gap > 0 && losingRank <= Math.floor(rows.length / 2)) add('story', 'Hard luck',
                    `${nameFor(b.roster_id)} lost despite ranking ${sharedRank ? 'joint ' : ''}No. ${losingRank} in Week ${week} scoring`,
                    `${nameFor(a.roster_id)} won ${fmt(points(a))}–${fmt(points(b))}.`, [b.roster_id], { weight: 57 });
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
            latestTable = ranked(stats, league, week);
            tables.set(week, latestTable);
            const after = new Map(latestTable.map(t => [id(t.rid), t]));
            milestones(after);
            recaps.forEach(({ recap, a, b, gap }) => {
                const ta = after.get(id(a.roster_id)), tb = after.get(id(b.roster_id));
                if (week > start) {
                    const incoming = [a,b].map(r => nameFor(r.roster_id) + ' ' + recordText(before.get(id(r.roster_id))));
                    recap.related.push({ label: 'Entering Week ' + week, text: incoming.join(' · ') });
                }
                const scope = Number(league.settings?.league_average_match) === 1 ? '\nRecords including median results' : '';
                const standings = `${nameFor(a.roster_id)} · ${recordText(ta)}\n${nameFor(b.roster_id)} · ${recordText(tb)}${scope}`;
                const run = runs.get(id(a.roster_id));
                const momentum = gap > 0 && run >= 3 ? `${run} straight head-to-head wins for ${nameFor(a.roster_id)}.` : '';
                recap.body = [recap.body, standings, momentum].filter(Boolean).join('\n\n');
                recap.related.push({ label: 'What it means', text: standings });
                const differences = [ta, tb].filter(t => t.pf !== t.weeklyPF || t.pa !== t.weeklyPA);
                if (differences.length) recap.related.push({ label: 'Standings totals', text: differences.map(t => {
                    const fields = [];
                    if (t.pf !== t.weeklyPF) fields.push(`${fmt(t.pf)} points for (${fmt(t.weeklyPF)} across matchups)`);
                    if (t.pa !== t.weeklyPA) fields.push(`${fmt(t.pa)} points against (${fmt(t.weeklyPA)} across matchups)`);
                    return `Sleeper’s Week ${week} standings show ${fields.join(' and ')} for ${nameFor(t.rid)}.`;
                }).join(' ') });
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
                if (marginRecord !== null && biggest.gap > marginRecord) add('record', 'Record book', `The season’s widest margin: ${fmt(biggest.gap)} points for ${nameFor(biggest.a.roster_id)}`, `${pointsPhrase(biggest.gap)}-point victory over ${nameFor(biggest.b.roster_id)} beats the previous mark of ${fmt(marginRecord)}.`, [biggest.a.roster_id], { weight: 80, metric: fmt(biggest.gap), metricLabel: 'point margin' });
                marginRecord = Math.max(marginRecord || 0, biggest.gap);
                margins.filter(m => m.gap > 0).forEach(m => { archiveMargin = collectRecord(m.gap, archiveMargins, { season, week, ...recordIdentity(league, m.a.roster_id, nameFor(m.a.roster_id)), points: m.gap }, archiveMargin); });
            }
            if (simpleRace && seats < latestTable.length && week >= Math.max(start + 1, lastReg - 5)) {
                const inside = latestTable[seats - 1], outside = latestTable[seats], remaining = Math.max(0, lastReg - week), separation = round((inside.wins + inside.ties / 2) - (outside.wins + outside.ties / 2));
                const available = remaining * (Number(league.settings?.league_average_match) === 1 ? 2 : 1);
                const changed = before.get(id(inside.rid)).rank > seats || before.get(id(outside.rid)).rank <= seats;
                if (separation <= available && inside.rank !== outside.rank && (changed || remaining === 1)) {
                    const edge = separation === 0 ? fmt(inside.pf - outside.pf) + ' points' : separation + (separation === 1 ? ' win' : ' wins');
                    const title = edge + (separation === 1 ? ' separates ' : ' separate ') + nameFor(inside.rid) + ' and ' + nameFor(outside.rid);
                    const body = `No. ${inside.rank} ${nameFor(inside.rid)} (${recordText(inside)}) and No. ${outside.rank} ${nameFor(outside.rid)} (${recordText(outside)}) sit on either side of the last playoff spot in the record-and-points table. ${remaining} regular-season week${remaining === 1 ? ' remains' : 's remain'}.`;
                    add('story', 'Playoff race', title, body, [inside.rid, outside.rid], { weight: 75 });
                }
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
            if (rosters.some(r => !r) || !series(...r.owners).length) return;
            followed.set(pairKey(...r.owners), { ...r, name: String(r.name || '').trim().slice(0, 60), rosters });
        });
        stories.filter(s => s.kind === 'recap').forEach(s => {
            const selection = followed.get(pairKey(...s.rosterIds.map(rid => owner(league, rid))));
            if (!selection) return;
            const verified=series(...selection.owners);
            if (!verified.some(g=>g.season===season && g.week===s.week) ||
                !verified.some(g=>g.season!==season || g.week<s.week)) return;
            s.followedRivalry = true; s.category = 'Rivalry watch'; s.label = `WK ${s.week} · RIVALRY RECAP`; s.weight = 84;
            if (selection.name) s.text = `${selection.name}: ${s.text}`;
        });
        const nowRows = board?.rows || [], nowPairs = new Map();
        nowRows.forEach(r => {
            const key = matchupKey(r.matchup_id);
            if (!key) return;
            if (!nowPairs.has(key)) nowPairs.set(key, []);
            nowPairs.get(key).push(r);
        });
        // Current stakes do not depend on an archive or a shared owner history.
        // Records stop at the last completed week, even if this week's games are live.
        const currentMatchup = (a, b, ownerOrder = false) => {
            if (Number(board?.week) === start && end < start && completedThrough === start - 1 && id(a.roster_id) !== id(b.roster_id) && [a, b].every(row => league.rosters?.some(r => id(r.roster_id) === id(row.roster_id)))) return {
                id: `matchup:${season}:${board.week}:${a.roster_id}:${b.roster_id}`, kind: 'story', category: 'Matchup preview', label: `WK ${board.week} · MATCHUP PREVIEW`, text: `Opening week: ${nameFor(a.roster_id)} vs. ${nameFor(b.roster_id)}`,
                body: '', season, week: Number(board.week), rosterIds: [a.roster_id, b.roster_id], preview: true, weight: 32,
                related: [],
            };
            if (id(a.roster_id) === id(b.roster_id) || completedThrough !== end || Number(board?.week) !== completedThrough + 1 || Number(board.week) > lastReg || completedThrough < start) return null;
            const ta = latestTable.find(t => id(t.rid) === id(a.roster_id)), tb = latestTable.find(t => id(t.rid) === id(b.roster_id));
            if (!ta || !tb) return null;
            const na = nameFor(a.roster_id), nb = nameFor(b.roster_id), count = completedThrough - start + 1;
            const runA = runs.get(id(a.roster_id)) || 0, runB = runs.get(id(b.roster_id)) || 0;
            const unbeaten = t => t.wins > 0 && t.losses === 0 && t.ties === 0;
            const highRank = Math.max(2, Math.ceil(latestTable.length / 4));
            let text = `${na} vs. ${nb}`, weight = 48, stakes = '', cutline = false;
            if (simpleRace && seats < latestTable.length && completedThrough >= Math.max(start + 1, lastReg - 5) && Math.min(ta.rank, tb.rank) === seats && Math.max(ta.rank, tb.rank) === seats + 1) {
                text = `${na} vs. ${nb}: the cutline matchup`; weight = 78; cutline = true;
                stakes = `They sit at No. ${ta.rank} and No. ${tb.rank}, on either side of the top ${seats} in The Wire’s standings.`;
            } else if (unbeaten(ta) && unbeaten(tb)) {
                text = `Unbeaten starts meet: ${na} vs. ${nb}`; weight = 80;
            } else if (runA >= 3 && runB >= 3) {
                text = `${na} (${runA} straight ${streakScope}wins) vs. ${nb} (${runB} straight ${streakScope}wins)`; weight = 79;
            } else if (ta.rank <= highRank && tb.rank <= highRank) {
                text = `${na} (No. ${ta.rank} overall) vs. ${nb} (No. ${tb.rank} overall)`; weight = 77;
            } else if (count >= 2 && (unbeaten(ta) || unbeaten(tb))) {
                const leader = unbeaten(ta) ? na : nb, challenger = unbeaten(ta) ? nb : na;
                text = `An unbeaten test: ${challenger} vs. ${leader}`; weight = 66;
            } else if (count >= 2 && runA === -count && runB === -count) {
                text = `A first head-to-head win is on the line: ${na} vs. ${nb}`; weight = 64;
            } else if (Math.min(runA, runB) <= -3) {
                const struggler = runA <= runB ? na : nb, opponent = runA <= runB ? nb : na;
                text = `${struggler} (${Math.abs(Math.min(runA, runB))} straight ${streakScope}losses) vs. ${opponent}`; weight = 62;
            } else if (count >= 2 && (runA === -count || runB === -count)) {
                const struggler = runA === -count ? na : nb, opponent = runA === -count ? nb : na;
                text = `Chasing a first head-to-head win: ${struggler} vs. ${opponent}`; weight = 60;
            } else if (count >= 2 && Math.abs(ta.weeklyPF - tb.weeklyPF) / count >= 20) {
                const scorer = ta.weeklyPF > tb.weeklyPF ? na : nb;
                text = `Scoring edge: ${scorer} vs. ${ta.weeklyPF > tb.weeklyPF ? nb : na}`; weight = 56;
                stakes = `${scorer} outscored ${ta.weeklyPF > tb.weeklyPF ? nb : na} by ${fmt(Math.abs(ta.weeklyPF - tb.weeklyPF))} points over ${count} games.`;
            }
            const scope = Number(league.settings?.league_average_match) === 1 ? ' · Records include median results' : '';
            const lines = [[na,ta],[nb,tb]];
            if (!ownerOrder && text.indexOf(nb) < text.indexOf(na)) lines.reverse();
            const form = [`Through Week ${completedThrough} · Matchup scoring${scope}`, ...lines.map(([name,t]) =>
                `${name} · ${recordText(t)} · ${perGame(t.weeklyPF,count)} PPG`)].join('\n');
            return { id: `matchup:${season}:${board.week}:${a.roster_id}:${b.roster_id}`, kind: 'story', category: 'Matchup preview', label: `WK ${board.week} · MATCHUP PREVIEW`,
                text, body: [stakes,form].filter(Boolean).join('\n\n'),
                week: Number(board.week), season, rosterIds: [a.roster_id, b.roster_id], weight, preview: true, cutline, formThrough: completedThrough,
                related: cutline || text.includes(' overall)') ? [{ label: 'Overall rank', text: 'Record, then points scored. Playoff seeds may differ.' }] : [] };
        };
        const addRival = (a, b, selection, scheduled) => {
            const oa = rowOwner(league,a), ob = rowOwner(league,b);
            if (!oa || !ob || oa === ob) return;
            const meetings = series(oa, ob);
            if (!meetings.length) return;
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
            const lastMargin = Math.abs(last.pa - last.pb);
            const previewTitle = winsA === winsB ? `${rival.a} and ${rival.b}: break the deadlock`
                : lastMargin <= 3 ? `${rival.a} and ${rival.b} meet again after a thriller`
                : repeatedThrillers ? `${rival.a} vs. ${rival.b}: ${closeMeetings} meetings decided by five or fewer`
                : `${rival.a} vs. ${rival.b}: a ${winsA}–${winsB} series`;
            const lastA = last.a === oa ? last.pa : last.pb, lastB = last.a === oa ? last.pb : last.pa;
            const lastResult = lastA === lastB ? `Their last meeting ended ${fmt(lastA)}–${fmt(lastB)} in ${last.season}, Week ${last.week}.`
                : `${lastA > lastB ? rival.a : rival.b} won the last meeting ${fmt(Math.max(lastA, lastB))}–${fmt(Math.min(lastA, lastB))} in ${last.season}, Week ${last.week}.`;
            const onlyResult = lastA === lastB ? `${rival.a} and ${rival.b} tied` :
                `${lastA > lastB ? rival.a : rival.b} beat ${lastA > lastB ? rival.b : rival.a}`;
            const history = meetings.length === 1 ?
                `One recorded regular-season meeting · ${last.season}, Week ${last.week} · ${onlyResult} ${fmt(Math.max(lastA,lastB))}–${fmt(Math.min(lastA,lastB))}.`
                : `The recorded series has produced ${winsA} win${winsA === 1 ? '' : 's'} for ${rival.a} and ${winsB} for ${rival.b}${ties ? `, plus ${ties} tie${ties === 1 ? '' : 's'}` : ''}, over ${meetings.length} regular-season meeting${meetings.length === 1 ? '' : 's'}. ${lastResult}`;
            const current = currentMatchup(a, b);
            if (!selection && !discovered) {
                if (current) previews.push({ ...current, related: [...current.related, { label: 'Regular-season history', text: history }] });
                else previews.push({ id: `matchup:${season}:${board.week}:${a.roster_id}:${b.roster_id}`, kind: 'story', category: 'Matchup preview', label: `WK ${board.week} · MATCHUP PREVIEW`, text: Number(board.week) === start ? `Opening week: ${rival.teamA} vs. ${rival.teamB}` : `${rival.teamA} vs. ${rival.teamB}: Week ${board.week}`, body: '', week: Number(board.week), season, rosterIds: rival.rosterIds, weight: 48, preview: true, related: [{ label: 'Regular-season history', text: history }, { label: 'Current form', text: 'A complete current-season record is not available for this preview. The series includes verified meetings only.' }] });
                return;
            }
            const title = selection?.name ? `${selection.name}: ${rival.a} vs. ${rival.b}` : current && current.weight >= 77 ? current.text : previewTitle;
            const seriesNote = title === previewTitle && previewTitle.endsWith(' series')
                ? `${meetings.length} regular-season meetings${ties ? `, including ${ties} tied` : ''}. ${lastResult}` : history;
            const form = current && title !== current.text ? currentMatchup(a,b,true).body : current?.body;
            previews.push({ id: `preview:${season}:${board.week}:${a.roster_id}`, kind: 'story', category: 'Rivalry watch', label: `WK ${board.week} · RIVALRY WATCH`, text: title,
                body: [form,seriesNote].filter(Boolean).join('\n\n'),
                week: Number(board.week), season, rosterIds: rival.rosterIds, weight: selection ? 84 : Math.max(70, current?.weight || 0), preview: true, followedRivalry: !!selection,
                ...(current ? { formThrough: current.formThrough } : {}), related: current?.related || [],
                metric: `${winsA}–${winsB}`, metricLabel: `recorded series · ${rival.a} / ${rival.b}` });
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
                stories.push({ id: eventKey(league, 'newcomers', end), kind: 'story', category: 'New faces', label: `WK ${end} · NEW FACES`, season, week: end,
                    text: arrivals.length === 1 ? `Checking in on ${names[0]}` : 'New faces, first impressions',
                    body: `${names.join(', ')} ${arrivals.length === 1 ? 'wasn’t' : 'weren’t'} on last season’s manager list. Through Week ${end}: ${arrivals.map(t => `${ownerName(t.rid)}${ownerName(t.rid) === nameFor(t.rid) ? '' : ` (${nameFor(t.rid)})`} at ${recordText(t)}`).join('; ')}${Number(league.settings?.league_average_match) === 1 ? ', including median results' : ''}.`,
                    rosterIds: arrivals.map(t => t.rid), weight: 74,
                    related: [{ label: 'Manager continuity', text: `Compared verified owner accounts with the ${Number(season) - 1} league roster. A new team name alone does not count as a new manager. This does not claim these are first-ever appearances in the league.` }],
                });
            }
        }
        const result = { stories: stories.reverse(), previews, rivals, records, high, priorHigh, marginRecord, table: latestTable, previousTable, completedThrough,
            archive: { historicalHigh, historicalRecords, allSeasons: [...new Set([...priorSeasons.map(s => String(s.league.season)), ...(completedThrough >= start ? [season] : [])])].sort(), high: archiveHigh, margin: archiveMargin, priorMargin, records: archiveRecords, margins: archiveMargins, complete: archiveComplete, rulesChanged, seasons: [...new Set([...comparableSeasons, ...(completedThrough >= start ? [season] : [])])].sort(), priorCount: priorSeasons.length } };
        const enriched = root.WrWireChronicles?.enrich(result, { league, board: headToHead ? board : null, start, end, nameFor, priorSeasons, currentForm, previousTable }) || result;
        const features = root.WrWireFeatures?.enrich(enriched, { league, weeks, start, end, priorSeasons, archiveComplete, nameFor, headToHead }) || enriched;
        const comparison = !forecastHold && psycho && headToHead ? root.WrWireSeventhSeed.build({ league, table: latestTable, weeks, start, end, completedThrough, nameFor, priorSeasons }) : null;
        if (comparison && playoffReference) {
            comparison.related.splice(-1, 0, { label: 'Saved clause · ' + playoffReference.label, text: playoffReference.text });
        }
        const seedReport = !forecastHold && ruling ? { text: ruling.name, body: ruling.text, rosterIds: comparison?.rosterIds || [], comparison: comparison?.comparison,
            related: [...(comparison?.related || []).filter(r => r.label !== root.WrWireSeventhSeed?.source), { label: 'Imported playoff ruling', text: ruling.name }] } : comparison;
        const storiesWithRules = features.stories.slice();
        if (headToHead && !forecastHold && !ruling && completedThrough === end && seats > 0) {
            // Keep the original clinch or elimination attached to its game in
            // the season index. Only the current cutoff can use the next board.
            const atWeek = new Map();
            for (const story of storiesWithRules) if (story.kind === 'recap') {
                if (!atWeek.has(story.week)) atWeek.set(story.week, []);
                atWeek.get(story.week).push(story);
            }
            const cutoffs = new Map();
            for (const [week, table] of tables) {
                if (week <= start || !tables.has(week - 1)) continue;
                raceCoverage({ league, weeks, start, end: week, table, previousTable: tables.get(week - 1), seedingRule, priorSeasons,
                    stories: week === end ? storiesWithRules : atWeek.get(week) || [], cutoffs, nameFor,
                    ...(week === end ? { board, seedReport, previews: features.previews } : {}) });
            }
        }
        for (const doc of activeDocs.filter(d => d.imported && d.category === 'general')) {
            storiesWithRules.push({ id: eventKey(league, 'note', doc.key), kind: 'story', category: 'League notebook', label: 'LEAGUE NOTE',
                season, week: end, weight: 0, bylawReport: true, rosterIds: [], text: doc.name, body: doc.text, stage: 'note' });
        }
        if (ruling && forecastHold) {
            storiesWithRules.push({ id: eventKey(league, 'ruling', ruling.key), kind: 'story', category: 'League ruling',
                label: 'PLAYOFF RULING', season, week: end, bylawReport: true, rosterIds: [], text: ruling.name, body: ruling.text, stage: 'ruling' });
        } else if (!forecastHold && seedingRule && headToHead && (ruling || completedThrough >= start && completedThrough === end)) {
            storiesWithRules.unshift({
                id: ruling ? eventKey(league, 'ruling', ruling.key) : eventKey(league, 'rules', seats), stage: 'ruling',
                eventId: ruling ? eventKey(league, 'ruling', ruling.key) : seedReport ? eventKey(league, 'race', end, seats) : eventKey(league, 'rules', seats),
                kind: 'story', category: 'Playoff race', label: 'PLAYOFF RULES', season, week: end, weight: 0, bylawReport: true,
                contextOnly: !ruling && !seedReport,
                text: 'How the playoff field is decided', body: seedingRule.text, rosterIds: [],
                related: [{ label: 'League rules · ' + seedingRule.label, text: seedingRule.text },
                    ...(ctbRule && playoffReference ? [{label:'Saved clause · ' + playoffReference.label, text:playoffReference.text}] : [])], ...(seedReport || {}),
            });
        }
        const withContext = s => {
            const eventId = s.preview ? gameKey(league, s.week, s.rosterIds) : s.eventId || s.id;
            const story = { ...s, id: s.preview ? eventId : s.id, eventId, stage: s.preview ? 'preview' : s.stage || (s.documentary ? 'history' : 'fallout'),
                participants: s.participants || (s.rosterIds || []).map(participant) };
            if (story.resultOnly) story.resultOnly = { ...story.resultOnly, participants: story.participants };
            return bylaws ? bylaws.annotate(story, clauses) : story;
        };
        const withPeople = { ...features, forecastHold, ruleRevision, seedingRule: forecastHold ? null : seedingRule, seedReport, stories: storiesWithRules.map(withContext), previews: features.previews.map(withContext) };
        return root.WrWireGraphics?.enrich(withPeople, { league, games, weeks, start, end, priorSeasons, archiveComplete, nameFor }) || withPeople;
    }
    root.WrWireStories = { owner, meetings, build, qualificationSource, loadArchive, signature, inspect, bounds, oldName, frontPage, rank, moves, eventKey, gameKey, weeklyLookback, standingTotals };
})(typeof window !== 'undefined' ? window : globalThis);
