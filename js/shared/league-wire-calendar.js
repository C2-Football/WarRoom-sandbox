// The newsroom can turn the page after the games finish while the provider
// keeps its scoring week open for corrections. This never changes NFL state
// used by lineups, transactions, or projections elsewhere in the app.
(function (root) {
    'use strict';
    const canceled = signal => {
        if (signal?.aborted) { const error = Error('Request canceled.'); error.name = 'AbortError'; throw error; }
    };
    const providerWeek = nfl => Math.max(1, Math.min(18, Number(nfl.display_week || nfl.week) || 1));
    async function loadState(signal, fetcher) {
        canceled(signal);
        const controller = new root.AbortController();
        let timedOut = false;
        const cancel = () => controller.abort();
        signal?.addEventListener('abort', cancel, { once: true });
        const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 18000);
        try {
            const response = await fetcher('https://api.sleeper.app/v1/state/nfl', { signal: controller.signal, cache: 'no-store', credentials: 'omit' });
            canceled(signal);
            if (!response.ok) throw Error('The league calendar could not load.');
            const nfl = await response.json();
            canceled(signal);
            if (timedOut) throw Error('The league calendar took too long to load.');
            return nfl;
        } catch (error) {
            canceled(signal);
            if (timedOut) throw Error('The league calendar took too long to load.');
            throw error;
        } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
    }
    async function load({ signal, force = false, fetcher = root.fetch, now = Date.now } = {}) {
        const nfl = await loadState(signal, fetcher);
        const week = Number(nfl?.display_week || nfl?.week);
        if (!/^\d{4}$/.test(String(nfl?.season || '')) || !['pre', 'regular', 'post', 'off'].includes(nfl?.season_type) || (nfl.season_type === 'regular' && (!Number.isInteger(week) || week < 1 || week > 18))) throw Error('The league calendar could not be verified.');
        let checkedAt = now(), scoreboardUnavailable = false, fixturesVerified = false, firstKickoff = null;
        let completedWeek = nfl.season_type === 'regular' ? week - 1 : 0, provisional = false;
        if (nfl.season_type === 'regular' && root.WrWireNfl?.loadWeek) {
            try {
                const scores = await root.WrWireNfl.loadWeek({ phase: { season: nfl.season, week, seasontype: 2 }, signal, force, fetcher, now });
                canceled(signal);
                fixturesVerified = scores.fixturesVerified === true;
                if (fixturesVerified && Number.isFinite(scores.firstKickoff) && scores.firstKickoff > now()) firstKickoff = scores.firstKickoff;
                if (fixturesVerified && scores.completionVerified === true) {
                    completedWeek = week; provisional = true;
                    if (Number.isFinite(scores.checkedAt)) checkedAt = Math.min(checkedAt, scores.checkedAt);
                }
            } catch (error) {
                canceled(signal); if (error?.name === 'AbortError') throw error;
                scoreboardUnavailable = true;
            }
        }
        return { nfl, completedWeek, provisional, checkedAt, fixturesVerified, firstKickoff, ...(scoreboardUnavailable ? { scoreboardUnavailable: true } : {}) };
    }
    function period(league, calendarOrNfl = {}) {
        const calendar = calendarOrNfl?.nfl ? calendarOrNfl : null, nfl = calendar?.nfl || calendarOrNfl;
        const range = root.WrWireStories.bounds(league);
        if (Number(nfl.season) > 0 && Number(league.season) > Number(nfl.season)) return { start: range.start, end: range.start - 1, week: range.start, live: false, provisional: false };
        const historical = Number(league.season) < Number(nfl.season);
        const sameSeason = String(league.season) === String(nfl.season);
        const postseason = sameSeason && nfl.season_type === 'post';
        const current = providerWeek(nfl);
        const advance = sameSeason && nfl.season_type === 'regular' && calendar?.fixturesVerified === true && calendar.provisional === true && Number(calendar.completedWeek) === current;
        const week = historical || postseason ? range.end + 1 : nfl.season_type === 'regular' ? current + (advance ? 1 : 0) : 1;
        const provisional = !!advance && current >= range.start && current <= range.end;
        const cutoff = Math.min(range.end, week - 1);
        const posted = league.settings?.last_scored_leg;
        // The NFL's display week can roll before this league posts its results.
        // Preserve the real next matchup week even when reporting lags behind.
        const delayed = sameSeason && !provisional && posted != null && cutoff >= range.start &&
            (!Number.isInteger(posted) || posted < cutoff);
        const end = delayed ? Math.max(range.start - 1, Number.isInteger(posted) ? posted : 0) : cutoff;
        return { start: range.start, end, week, live: !historical && !postseason && sameSeason, provisional,
            ...(delayed ? { forecastHold: 'Waiting for posted league results.' } : {}) };
    }
    // Single-league and portfolio editions must have the same eligibility
    // for live forecasts. Archive reads can never date a pregame snapshot.
    function publication(league, calendar, span, { ruleHold, scoresReady, scheduleReady, latest = true, historical = false }) {
        const held = forecastHold => ({ forecastHold, calendar: null });
        if (ruleHold) return held(ruleHold);
        if (!scoresReady) return held('Waiting for current results.');
        if (!scheduleReady) return held('Current matchups could not be verified.');
        if (historical) return held('');
        if (!calendar?.nfl || !span) return held('The league calendar is unverified.');
        if (span.forecastHold || span.provisional) return held(span.forecastHold || 'Waiting for final league results.');
        const regular = span.live && calendar.nfl.season_type === 'regular' && span.week <= root.WrWireStories.bounds(league).end;
        if (regular && league.settings?.last_scored_leg !== span.end) return held('Waiting for posted league results.');
        return { forecastHold: '', calendar: regular && latest && calendar.fixturesVerified ? calendar : null };
    }
    root.WrWireCalendar = { load, period, publication };
})(typeof window !== 'undefined' ? window : globalThis);
