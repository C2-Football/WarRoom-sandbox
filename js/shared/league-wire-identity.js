// Owner identity follows a verified account within its league family. Team
// names and roster slots are presentation, never evidence of the same person.
(function (root) {
    'use strict';
    const text = value => typeof value === 'string' ? value.trim() : '';
    const id = value => (typeof value === 'string' || typeof value === 'number') && String(value).trim() && String(value) !== '0' ? String(value).trim() : null;
    const leagueId = league => id(league?.league_id || league?.id);
    const selectedBook = league => {
        try { return root.WrWireChronicles?.select(league) || null; } catch (_) { return null; }
    };
    const hasSource = source => source && (text(source.url) || (text(source.workbook) && text(source.sheet) && text(source.range)));
    function documentedName(league, ownerId) {
        if (!ownerId) return null;
        const bindings = selectedBook(league)?.ownerBindings || [];
        const names = [...new Set(bindings.filter(binding => id(binding.ownerId) === ownerId && text(binding.documentedName)
            && Array.isArray(binding.evidence) && binding.evidence.some(item => Array.isArray(item?.sources) && item.sources.some(hasSource))).map(binding => text(binding.documentedName)))];
        return names.length === 1 ? names[0] : null;
    }
    function account(league, ownerId) {
        if (!ownerId) return { ownerName: null, teamName: null };
        const users = (league?.users || []).filter(user => id(user?.user_id) === ownerId);
        const names = [...new Set(users.map(user => text(user.display_name) || text(user.username)).filter(Boolean))];
        const teamNames = [...new Set(users.map(user => text(user.metadata?.team_name)).filter(Boolean))];
        return { ownerName: names.length === 1 ? names[0] : null, teamName: teamNames.length === 1 ? teamNames[0] : null };
    }
    function linkedSeasons(league, priorSeasons) {
        const year = Number(league?.season), currentId = leagueId(league), book = selectedBook(league);
        const candidates = (priorSeasons || []).map(entry => entry?.league).filter(prior => leagueId(prior) && leagueId(prior) !== currentId && Number(prior.season) < year);
        const grouped = new Map();
        candidates.forEach(prior => { const key = leagueId(prior); if (!grouped.has(key)) grouped.set(key, []); grouped.get(key).push(prior); });
        const allowed = new Set(), visited = new Set([currentId]);
        let cursor = league;
        while (cursor?.previous_league_id && visited.size <= 25) {
            const previousId = id(cursor.previous_league_id), matching = grouped.get(previousId);
            if (!previousId || visited.has(previousId) || matching?.length !== 1 || Number(matching[0].season) >= Number(cursor.season)) break;
            visited.add(previousId); allowed.add(previousId); cursor = matching[0];
        }
        // A curated sourcebook can establish membership when intermediate
        // linked seasons have not loaded yet; matching names never can.
        if (book) candidates.forEach(prior => { if (grouped.get(leagueId(prior))?.length === 1 && book.leagueIds?.map(String).includes(leagueId(prior)) && selectedBook(prior) === book) allowed.add(leagueId(prior)); });
        return candidates.filter(prior => allowed.has(leagueId(prior))).sort((a, b) => Number(b.season) - Number(a.season));
    }
    function resolve(league, rid, { teamName } = {}) {
        const matches = (league?.rosters || []).filter(roster => id(roster?.roster_id) === id(rid));
        const roster = id(rid) && matches.length === 1 ? matches[0] : null;
        const ownerId = id(roster?.owner_id), user = account(league, ownerId);
        const ownerName = documentedName(league, ownerId) || user.ownerName;
        return { ownerId, ownerName, teamName: text(teamName) || user.teamName || user.ownerName || (id(rid) ? `Team ${id(rid)}` : 'Team'), ownerKnown: !!ownerName };
    }
    function forOwner(league, owner, { priorSeasons = [] } = {}) {
        const ownerId = id(owner);
        if (!ownerId) return { ownerId: null, ownerName: null, teamName: null, ownerKnown: false };
        const candidates = [league, ...linkedSeasons(league, priorSeasons)];
        const present = candidates.find(candidate => (candidate?.rosters || []).some(roster => id(roster.owner_id) === ownerId));
        const season = present || league, matches = (season?.rosters || []).filter(roster => id(roster.owner_id) === ownerId), user = account(season, ownerId);
        const ownerName = documentedName(league, ownerId) || user.ownerName;
        const teamName = matches.length === 1 ? resolve(season, matches[0].roster_id).teamName : null;
        return { ownerId, ownerName, teamName, ownerKnown: !!ownerName };
    }
    // A provider profile URL carries no image grant for the publication.
    // Keep the public API for older readers, with type as the only artwork.
    function logoSources() { return []; }
    function initials(label) {
        const words = text(label).match(/[\p{L}\p{N}]+/gu) || [];
        return words.length > 1 ? (Array.from(words[0])[0] + Array.from(words[words.length - 1])[0]).toLocaleUpperCase() : words.length ? Array.from(words[0]).slice(0, 2).join('').toLocaleUpperCase() : 'WR';
    }
    function storyMarks(league, story = {}) {
        story = story && typeof story === 'object' ? story : {};
        const year = text(String(league?.season || '')), storySeason = story.season == null ? null : String(story.season);
        const participants = Array.isArray(story.participants) ? story.participants.filter(person => person && typeof person === 'object') : [];
        if (story.documentary || storySeason !== null && storySeason !== year) {
            const seasons = [story.eventSeason, story.season, ...participants.map(person => person.season)].filter(value => /^\d{4}$/.test(String(value)));
            const archiveYear = seasons.length ? String(seasons[0]) : '';
            return [{ key: `archive:${archiveYear || 'unknown'}`, label: archiveYear ? `${archiveYear} archive` : 'League archive', initials: archiveYear || 'AR', sources: [] }];
        }
        const rosterIds = Array.isArray(story.rosterIds) ? story.rosterIds.map(id).filter(Boolean) : [];
        if (!participants.length && !rosterIds.length) {
            const label = text(league?.name) || 'League';
            return [{ key: `league:${leagueId(league) || label}`, label, initials: initials(label), sources: logoSources(league) }];
        }
        const marks = [], seen = new Set(), represented = new Set(participants.map(person => id(person.rosterId)).filter(Boolean));
        const add = (key, label, sources) => { if (!seen.has(key) && marks.length < 2) { seen.add(key); marks.push({ key, label, initials: initials(label), sources }); } };
        for (const participant of participants) {
            const sourceSeason = participant.season == null ? storySeason : String(participant.season);
            if (sourceSeason !== null && sourceSeason !== year) continue;
            const ownerId = id(participant.ownerId), rosterId = id(participant.rosterId);
            if (ownerId) {
                const matching = (league?.rosters || []).filter(roster => id(roster?.owner_id) === ownerId);
                const roster = matching.length === 1 ? matching[0] : null;
                const identity = roster ? resolve(league, roster.roster_id) : null;
                // A conflicting or reused roster slot cannot transfer a logo.
                const verified = identity?.ownerId === ownerId;
                if (verified) represented.add(id(roster.roster_id));
                const label = verified ? identity.ownerName || identity.teamName : text(participant.ownerName) || text(participant.teamName) || 'Owner';
                add(`owner:${ownerId}`, label, verified ? logoSources(league, roster.roster_id) : []);
            } else if (rosterId && sourceSeason === year) {
                const identity = resolve(league, rosterId);
                const label = text(participant.ownerName) || text(participant.teamName) || identity.ownerName || identity.teamName;
                add(identity.ownerId ? `owner:${identity.ownerId}` : `roster:${rosterId}`, label, logoSources(league, rosterId));
            } else {
                const label = text(participant.ownerName) || text(participant.teamName) || 'Team';
                add(`unresolved:${rosterId || label}`, label, []);
            }
        }
        for (const rosterId of rosterIds) {
            if (represented.has(rosterId)) continue;
            const identity = resolve(league, rosterId), label = identity.ownerName || identity.teamName;
            add(identity.ownerId ? `owner:${identity.ownerId}` : `roster:${rosterId}`, label, logoSources(league, rosterId));
        }
        return marks;
    }
    root.WrWireIdentity = { resolve, forOwner, logoSources, storyMarks };
})(typeof window !== 'undefined' ? window : globalThis);
