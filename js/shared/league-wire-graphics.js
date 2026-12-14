// Broadcast comparisons are a view of verified results, never generated prose.
(function (root) {
    'use strict';
    const str = value => String(value);
    const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
    const round = value => Math.round(value * 100) / 100;
    const record = value => value ? `${value.wins}–${value.losses}${value.ties ? `–${value.ties}` : ''}` : null;
    const unique = values => [...new Map(values.map(value => [JSON.stringify(value), value])).values()];
    const isH2H = league => !root.App?.Chopped?.isChopped?.(league) && league?.type !== 'chopped' && league?.leagueSkin?.type !== 'chopped';
    const ownerOf = (league, rid) => root.WrWireStories.owner(league,rid);
    const matchSource = (league, week) => {
        const leagueId = league.league_id || league.id;
        return leagueId ? [{ label: `Sleeper ${league.season} · Week ${week}`, url: `https://api.sleeper.app/v1/league/${encodeURIComponent(leagueId)}/matchups/${week}` }] : [];
    };
    // Show changes in the two actual cutoff tables. Playoff seeds and
    // division leadership are separate calculations.
    function movement(edition, league, nameFor) {
        const { table, previousTable, completedThrough: through } = edition;
        const rosters = league.rosters || [];
        const ids = new Set(rosters.map(r=>str(r.roster_id)));
        if (!Number.isInteger(through) || through <= Number(league.settings?.start_week || 1) ||
            ids.size < 2 || ids.size !== rosters.length || !isH2H(league) ||
            [league.total_rosters,league.settings?.num_teams].some(n=>n!=null && Number(n)!==ids.size)) return null;
        const valid = (rows, week) => Array.isArray(rows) && rows.length===ids.size &&
            new Set(rows.map(r=>str(r.rid))).size===ids.size && rows.every(r=>ids.has(str(r.rid)) &&
                r.pointsThroughWeek===week && Number.isInteger(r.rank) && r.rank>0 && r.rank<=ids.size &&
                [r.wins,r.losses,r.ties].every(n=>Number.isInteger(n) && n>=0));
        if (!valid(table,through) || !valid(previousTable,through-1)) return null;
        const tied = (list, rank) => list.filter(r=>r.rank===rank).length>1;
        const rows = table.map(row=>{
            const previous = previousTable.find(t=>str(t.rid)===str(row.rid));
            return {id:str(row.rid), name:nameFor(row.rid), record:record(row), before:previous.rank, after:row.rank,
                tiedBefore:tied(previousTable,previous.rank), tiedAfter:tied(table,row.rank)};
        });
        if (!rows.some(t=>t.before!==t.after || t.tiedBefore!==t.tiedAfter)) return null;
        return {from:through-1,through,median:league.settings?.league_average_match===1,
            divisions:Number(league.settings?.divisions)>1,rows};
    }
    function enrich(edition, { league, games, weeks = [], start = 1, end = 0, priorSeasons = [], archiveComplete = false, nameFor = rid => `Team ${rid}` }) {
        const journal = root.WrWireStories, scores = root.App?.LeagueLiveScores;
        if (!journal?.inspect || !scores?.rosterPoints) return edition;
        const year = Number(league.season), lastRegular = journal.bounds(league).end;
        const identityFor = (context, rid, teamName) => root.WrWireIdentity?.resolve(context, rid, { teamName }) || { ownerId: ownerOf(context, rid), ownerName: null, teamName, ownerKnown: false };
        const book = root.WrWireChronicles?.select(league), allowedHistory = new Set();
        let cursor = league;
        const visited = new Set([str(league.league_id || league.id)]);
        while (cursor?.previous_league_id && visited.size <= 25) {
            const id = str(cursor.previous_league_id), matches = priorSeasons.filter(entry => str(entry.league?.league_id || entry.league?.id) === id && Number(entry.league?.season) < Number(cursor.season));
            if (visited.has(id) || matches.length !== 1 || !(Number(matches[0].league.season) < Number(cursor.season))) break;
            visited.add(id); allowedHistory.add(id); cursor = matches[0].league;
        }
        const scopedHistory = priorSeasons.filter(entry => Number(entry.league?.season) < year
            && priorSeasons.filter(other => str(other.league?.league_id || other.league?.id) === str(entry.league.league_id || entry.league.id) && Number(other.league?.season) < year).length === 1 && (allowedHistory.has(str(entry.league.league_id || entry.league.id))
            || (book && root.WrWireChronicles?.select(entry.league) === book && book.leagueIds?.map(str).includes(str(entry.league.league_id || entry.league.id)))));
        const historicalIdentity = (ownerId, season) => {
            const contexts = scopedHistory.filter(entry => Number(entry.league.season) === Number(season) && (entry.league.rosters || []).some(roster => str(roster.owner_id) === str(ownerId)));
            if (contexts.length === 1) return root.WrWireIdentity?.forOwner(contexts[0].league, ownerId) || { ownerId, ownerName: null, teamName: null, ownerKnown: false };
            // Stable documented owners remain useful before the original team
            // roster loads; present-day team or account names must not leak back.
            return root.WrWireIdentity?.forOwner({ ...league, users: [], rosters: [] }, ownerId) || { ownerId, ownerName: null, teamName: null, ownerKnown: false };
        };
        const points = row => number(scores.rosterPoints(row));
        const currentWeeks = new Map(weeks.map(w => [Number(w.week), w.rows]));
        const currentOwners = (league.rosters || []).map(r => r.owner_id && str(r.owner_id)).filter(Boolean);
        const knownOwner = owner => owner && currentOwners.filter(id => id === owner).length === 1;
        const finals = (root.WrWireChronicles?.select(league)?.facts || []).filter(f => f.type === 'final' && ['documented', 'derived'].includes(f.classification) && Number(f.season) < year);
        const pairKey = owners => owners.slice().sort().join(':');
        // Use the same provider-linked results as the edition and rivalry editor.
        const historicalByPair = new Map();
        const historicalLeagues = new Map(scopedHistory.map(s => [str(s.league.league_id || s.league.id),s.league]));
        for (const game of games || journal.meetings(league,weeks,end,priorSeasons)) {
            const source=historicalLeagues.get(game.leagueId);
            if (!source) continue;
            const key=pairKey([game.a,game.b]);
            if (!historicalByPair.has(key)) historicalByPair.set(key,[]);
            historicalByPair.get(key).push({entry:{league:source,week:game.week},pair:game.pair});
        }
        const statsCache = new Map();
        const statsThrough = cutoff => {
            if (statsCache.has(cutoff)) return statsCache.get(cutoff);
            const teams = new Map(), verified = [];
            let through = start - 1;
            if (isH2H(league)) for (let week = start; week <= Math.min(cutoff, lastRegular); week++) {
                const rows = currentWeeks.get(week), pairs = journal.inspect(rows, league);
                if (!pairs) break;
                through = week; verified.push({ league, week, rows, pairs });
                rows.forEach(row => {
                    const rid = str(row.roster_id);
                    if (!teams.has(rid)) teams.set(rid, { wins: 0, losses: 0, ties: 0, h2h: { wins: 0, losses: 0, ties: 0 }, pf: 0, weeks: 0 });
                    const team = teams.get(rid); team.pf = round(team.pf + points(row)); team.weeks++;
                });
                pairs.forEach(([a, b]) => [a, b].forEach((row, index) => {
                    const team = teams.get(str(row.roster_id)), difference = points(row) - points(index === 0 ? b : a);
                    const outcome = difference > 0 ? 'wins' : difference < 0 ? 'losses' : 'ties';
                    team[outcome]++; team.h2h[outcome]++;
                }));
                if (Number(league.settings?.league_average_match) === 1) {
                    const totals = rows.map(points).sort((a, b) => a - b), half = Math.floor(totals.length / 2);
                    const median = totals.length % 2 ? totals[half] : (totals[half - 1] + totals[half]) / 2;
                    rows.forEach(row => teams.get(str(row.roster_id))[points(row) > median ? 'wins' : points(row) < median ? 'losses' : 'ties']++);
                }
            }
            const result = { teams, through, verified }; statsCache.set(cutoff, result); return result;
        };
        const regularMeeting = (entry, pair, owners, ids) => {
            const ordered = owners ? owners.map(owner => pair.find(row => ownerOf(entry.league, row.roster_id) === owner)) : ids.map(id => pair.find(row => str(row.roster_id) === str(id)));
            if (ordered.some(row => !row) || (owners && ordered.some((row,i)=>
                ('owner_id' in row && str(row.owner_id)!==owners[i]) ||
                (row.league_id!=null && str(row.league_id)!==str(entry.league.league_id || entry.league.id))))) return null;
            const names = ordered.map(row => str(entry.league.season) === str(league.season) ? nameFor(row.roster_id) : journal.oldName(entry.league, row.roster_id));
            const identities = ordered.map((row, index) => identityFor(entry.league, row.roster_id, names[index]));
            const values = ordered.map(points);
            if (values.some(value => value === null)) return null;
            return { id: `regular:${entry.league.league_id || entry.league.id || entry.league.season}:${entry.week}:${ordered.map(r => r.roster_id).join(':')}`,
                label: `${entry.league.season} · Week ${entry.week}`, season: Number(entry.league.season), week: entry.week, points: values, names, identities, ownerIds: identities.map(t => t.ownerId), ownerNames: identities.map(t => t.ownerName), teamNames: identities.map(t => t.teamName),
                winnerIndex: values[0] === values[1] ? null : values[0] > values[1] ? 0 : 1,
                caption: 'Regular-season head-to-head result. Scores use that season’s rules.', sources: matchSource(entry.league, entry.week) };
        };
        const makeSeries = (id, label, scope, meetings) => {
            const wins = [0, 0]; let ties = 0;
            meetings.forEach(meeting => { if (meeting.winnerIndex === 0 || meeting.winnerIndex === 1) wins[meeting.winnerIndex]++; else if (meeting.points[0] !== null && meeting.points[0] === meeting.points[1]) ties++; });
            return { id, label, scope, wins, ties, meetings };
        };
        const championshipSeries = (owners, cutoff, selectedFacts) => {
            const usable = selectedFacts || finals.filter(f => Number(f.season) <= cutoff && f.owners?.length === 2 && owners.every(owner => owner && f.owners.map(str).includes(owner)));
            const meetings = usable.slice().sort((a, b) => Number(a.season) - Number(b.season)).map(f => {
                const reverse = owners?.[0] && str(f.owners?.[1]) === owners[0];
                const values = [number(f.scores?.[0]), number(f.scores?.[1])], names = [f.winner, f.loser];
                const identities = [f.owners?.[0], f.owners?.[1]].map(ownerId => historicalIdentity(ownerId ? str(ownerId) : null, f.season));
                if (reverse) identities.reverse();
                return { id: f.id, label: `${f.season} championship`, season: Number(f.season), week: null,
                    points: reverse ? values.reverse() : values, names: reverse ? names.reverse() : names, identities, ownerIds: identities.map(t => t.ownerId), ownerNames: identities.map(t => t.ownerName), teamNames: identities.map(t => t.teamName), winnerIndex: reverse ? 1 : 0,
                    caption: `${f.winner} won the ${f.season} championship. Original-season scoring.`, sources: (f.sources || []).slice() };
            });
            return meetings.length ? makeSeries('championships', 'Championship meetings', 'Documented finals only · separate from the regular season', meetings) : null;
        };
        const attach = (story, profile = false) => {
            const documentary = !!story.documentary;
            let teams, owners, cutoff, form, championship, selectedFacts;
            const notes = [], series = [];
            if (documentary) {
                // Fact IDs identify the exact historical episode; never infer
                // participants or dates from a headline or a reused team name.
                const factIds = str(story.id).startsWith('chronicle:') ? str(story.id).slice(10).split(':') : [];
                selectedFacts = finals.filter(f => factIds.includes(f.id));
                if (!selectedFacts.length || selectedFacts.some(f => !f.winner || !f.loser)) return story;
                const latest = selectedFacts.slice().sort((a, b) => Number(b.season) - Number(a.season))[0];
                owners = [latest.owners?.[0] ? str(latest.owners[0]) : null, latest.owners?.[1] ? str(latest.owners[1]) : null];
                if (owners[0] && owners[0] === owners[1]) return story;
                if (selectedFacts.length > 1 && (!owners.every(Boolean) || owners[0] === owners[1] || selectedFacts.some(f => f.owners?.length !== 2 || !owners.every(owner => f.owners.map(str).includes(owner))))) return story;
                cutoff = Math.min(Number(story.eventSeason), Number(latest.season));
                if (!Number.isFinite(cutoff) || cutoff >= year) return story;
                teams = [latest.winner, latest.loser].map((name, index) => ({ name, ...historicalIdentity(owners[index], latest.season), record: null, h2hRecord: null, average: null }));
                championship = championshipSeries(owners, cutoff, owners.every(Boolean) && owners[0] !== owners[1] ? null : selectedFacts.filter(f => Number(f.season) <= cutoff));

            } else {
                const ids = story.rosterIds || [];
                if ((!profile && !story.preview && story.kind !== 'recap') || ids.length !== 2 || str(ids[0]) === str(ids[1]) || !isH2H(league) || str(story.season) !== str(league.season)) return story;
                if (ids.some(id => !(league.rosters || []).some(r => str(r.roster_id) === str(id)))) return story;
                const requested = Math.min(Number(end), Number(edition.completedThrough), profile ? Number(edition.completedThrough) : story.preview ? Number(story.week) - 1 : Number(story.week));
                if (!Number.isFinite(requested)) return story;
                form = statsThrough(requested); cutoff = form.through;
                if (!profile && !story.preview && (Number(story.week) > cutoff || Number(story.week) > lastRegular)) return story;
                owners = ids.map(id => ownerOf(league, id));
                const linked = owners.every(knownOwner) && owners[0] !== owners[1];
                teams = ids.map((id, index) => {
                    const team = form.teams.get(str(id));
                    return { name: nameFor(id), ...identityFor(league, id, nameFor(id)), record: record(team), h2hRecord: team && team.h2h.wins + team.h2h.losses + team.h2h.ties > 0 ? record(team.h2h) : null, average: team?.weeks ? Math.round(Math.round(team.pf * 100) / team.weeks) / 100 : null };
                });
                const meetings = [];
                const addMeetings = entry => entry.pairs.forEach(pair => {
                    const meeting = regularMeeting(entry, pair, linked ? owners : null, ids);
                    if (meeting) meetings.push(meeting);
                });
                if (linked) (historicalByPair.get(pairKey(owners)) || []).forEach(({ entry, pair }) => {
                    const meeting = regularMeeting(entry, pair, owners, ids);
                    if (meeting) meetings.push(meeting);
                });
                form.verified.forEach(addMeetings);
                const ordered = [...new Map(meetings.map(meeting => [meeting.id, meeting])).values()].sort((a, b) => a.season - b.season || a.week - b.week);
                if (!profile && !story.preview) {
                    const result = ordered.find(meeting => meeting.season === year && meeting.week === Number(story.week));
                    if (!result) return story;
                    series.push(makeSeries('result', 'This result', `${year} · Week ${story.week} · head-to-head`, [result]));
                }
                if (ordered.length) series.push(makeSeries('regular-season', 'Regular-season series', `${archiveComplete && linked ? 'Verified linked seasons' : 'Loaded results only'} · head-to-head, excluding median games`, ordered));
                if (linked) championship = championshipSeries(owners, year - 1);
                if (!archiveComplete) notes.push('The regular-season series covers loaded results only; earlier meetings may be missing.');
                if (!linked) notes.push('Cross-season comparisons require two distinct verified owner accounts. Only this season’s roster matchups are shown.');
                if (cutoff < requested) notes.push(`Current form stops at Week ${cutoff}; a later completed week could not be verified.`);
                if (!form.verified.length) notes.push('No completed current-season results are available for the record or scoring average.');

            }
            if (championship) series.push(championship);
            if (documentary && !series.length) return story;
            const ownerFirst = documentary || profile || !!story.followedRivalry || ['Rivalry watch', 'Rematch'].includes(story.category) || series.some(item => item.meetings.some(meeting => meeting.season < year));
            if (ownerFirst) teams = teams.map(team => ({ ...team, name: team.ownerName || team.name }));
            const sources = unique([...series.flatMap(item => item.meetings.flatMap(meeting => meeting.sources)), ...(form?.verified || []).flatMap(entry => matchSource(entry.league, entry.week))]);
            const playoffSeasons = unique((championship?.meetings || []).flatMap(meeting => meeting.sources.flatMap(source => {
                const match = typeof source.url === 'string' && source.url.match(/^https:\/\/api\.sleeper\.app\/v1\/league\/(\d+)\/(?:winners_bracket|matchups\/\d+)$/);
                return match ? [{ league_id: match[1], season: meeting.season }] : [];
            }))).sort((a, b) => b.season - a.season);
            const trajectory = form?.verified.length ? {
                season: year, startWeek: start, throughWeek: cutoff,
                recordScope: Number(league.settings?.league_average_match) === 1 ? 'Record includes head-to-head and median results' : 'Head-to-head record',
                weeks: form.verified.map(entry => {
                    const snapshot = statsThrough(entry.week);
                    return { week: entry.week, teams: story.rosterIds.map(rid => {
                        const team = snapshot.teams.get(str(rid));
                        const row = entry.rows.find(row => str(row.roster_id) === str(rid));
                        return { points: row ? points(row) : null, record: record(team), h2hRecord: record(team?.h2h) };
                    }), sources: matchSource(league, entry.week) };
                }),
                notes: [],
            } : null;
            return { ...story, broadcast: { kind: 'comparison', headline: story.text, eyebrow: documentary ? 'From the championship archive' : profile ? 'Rivalry profile' : story.preview ? 'The matchup file' : 'Inside the result',
                teams, ownerFirst, recordScope: documentary ? 'Historical championship results' : Number(league.settings?.league_average_match) === 1 ? 'Season record includes head-to-head and median results' : 'Season record is head-to-head',
                season: documentary ? cutoff : year, throughWeek: documentary || cutoff < start ? null : cutoff, series, trajectory, notes, sources, playoffSeasons } };
        };
        return { ...edition, movement:movement(edition,league,nameFor), stories: (edition.stories || []).map(story => attach(story)), previews: (edition.previews || []).map(story => attach(story)),
            rivals: (edition.rivals || []).map(rival => {
                const graphic = attach({ rosterIds: rival.rosterIds, season: league.season, text: rival.name || `${rival.a} vs. ${rival.b}` }, true).broadcast;
                return graphic ? { ...rival, broadcast: graphic } : rival;
            }) };
    }
    root.WrWireGraphics = { enrich, movement };
})(typeof window !== 'undefined' ? window : globalThis);
