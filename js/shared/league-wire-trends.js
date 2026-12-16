// Recent player production uses league scoring and completed weeks only.
(function (root) {
    'use strict';
    const valid = value => typeof value === 'number' && Number.isFinite(value);
    // Keep weekly scores in hundredths until display. A tie at half a
    // hundredth rounds away from zero for both gains and declines.
    const sum = games => games.reduce((total, game) => total + Math.round(game.points * 100), 0);
    const display = cents => Math.sign(cents) * Math.round(Math.abs(cents)) / 100;
    function windowFor(throughWeek, start = 1) {
        const end = Number(throughWeek), first = Number(start);
        if (!Number.isInteger(end) || !Number.isInteger(first) || end < first + 1 || end > 18 || first < 1) return [];
        const width = Math.min(3, Math.floor((end - first + 1) / 2));
        return Array.from({ length: width * 2 }, (_, index) => end - width * 2 + index + 1);
    }
    function build({ league, throughWeek, weeks, players = {}, calculate }) {
        const range = windowFor(throughWeek, Math.max(1, Number(league.settings?.start_week) || 1));
        const empty = { rows: [], range, priorWeeks: [], recentWeeks: [], reason: '' };
        if (!range.length) return { ...empty, reason: 'Two completed weeks are needed before comparing recent form.' };
        const scoring = league.scoring_settings;
        if (typeof calculate !== 'function' || !scoring || Array.isArray(scoring) || !Object.keys(scoring).length || !Object.values(scoring).every(valid)) return { ...empty, reason: 'This league’s scoring is unavailable.' };
        const scoreByWeek = new Map(range.map(week => [week, root.App.LeagueLiveScores.rosterScorer(league,
            (raw, rules, position) => calculate.observed
                ? calculate.observed(raw, rules, position, { period: 'week', week, season: league.season, nativeOnly: root.App.LeagueStats?.nativeOnly?.(league) }).points
                : calculate(raw, rules, position, 'week'))]));
        const width = range.length / 2, priorWeeks = range.slice(0, width), recentWeeks = range.slice(width);
        const byWeek = new Map((weeks || []).filter(entry => range.includes(entry.week)).map(entry => [entry.week, entry.stats]));
        if (range.some(week => !byWeek.get(week) || !Object.keys(byWeek.get(week)).length)) return { ...empty, reason: 'Some recent weekly statistics could not load.' };
        const owned = new Map();
        (league.rosters || []).forEach(roster => (roster.players || []).forEach(pid => {
            if (!owned.has(String(pid))) owned.set(String(pid), []);
            owned.get(String(pid)).push(roster.roster_id);
        }));
        const minGames = width === 1 ? 1 : 2, rows = [];
        owned.forEach((rosterIds, pid) => {
            const player = players[pid];
            if (!player?.full_name || ['DEF', 'TEAM'].includes(player.position) || pid.startsWith('TEAM_')) return;
            const observations = range.map(week => {
                const raw = byWeek.get(week)[pid];
                if (!raw || !Object.values(raw).some(valid) || (valid(raw.gp) && raw.gp <= 0)) return null;
                const appeared = valid(raw.gp) ? raw.gp > 0 : ['off_snp', 'def_snp', 'st_snp', 'pass_att', 'rush_att', 'rec_tgt', 'fg_att', 'xpa', 'tkl', 'idp_tkl'].some(key => valid(raw[key]) && raw[key] > 0);
                if (!appeared) return null;
                const value = scoreByWeek.get(week)(raw, player.position, pid);
                return valid(value) ? { week, points: display(value * 100) } : null;
            }).filter(Boolean);
            const prior = observations.filter(item => priorWeeks.includes(item.week)), recent = observations.filter(item => recentWeeks.includes(item.week));
            if (prior.length < minGames || recent.length < minGames) return;
            const before = sum(prior), after = sum(recent);
            const change = (after * prior.length - before * recent.length) / (prior.length * recent.length);
            if (Math.abs(change) < 200) return;
            rows.push({ pid, name: player.full_name, position: player.position, rosterIds,
                prior: display(before / prior.length), recent: display(after / recent.length), change,
                priorGames: prior.length, recentGames: recent.length, observations });
        });
        rows.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.name.localeCompare(b.name));
        return { ...empty, rows: rows.map(({ change, ...row }) => ({ ...row, delta: display(change) })), priorWeeks, recentWeeks };
    }
    async function load({ league, throughWeek, players, getWeekStats, calculate, signal }) {
        const range = windowFor(throughWeek, Math.max(1, Number(league.settings?.start_week) || 1)), weeks = [];
        if (!range.length) return build({ league, throughWeek, weeks, players, calculate });
        if (typeof getWeekStats !== 'function') throw Error('Weekly player statistics unavailable.');
        let cursor = 0;
        const check = () => { if (signal?.aborted) { const error = Error('Interrupted'); error.name = 'AbortError'; throw error; } };
        async function worker() { while (cursor < range.length) { check(); const week = range[cursor++]; const stats = await getWeekStats(league.season, week, 'regular'); check(); weeks.push({ week, stats }); } }
        await Promise.all([worker(), worker()]);
        return build({ league, throughWeek, weeks, players, calculate });
    }
    root.WrWireTrends = { windowFor, build, load };
})(typeof window !== 'undefined' ? window : globalThis);
