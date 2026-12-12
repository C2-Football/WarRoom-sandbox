// Market Explorer display helpers. Missing observations remain distinct from
// zero, and season efficiency rates are derived before any per-game display.
(function (root) {
    'use strict';
    const App = root.App = root.App || {};
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    let metricSource = null, catalogSource = null, metricByKey = new Map();
    function catalogMetric(key) {
        const engine = App.LeagueStats, catalog = App.StatCatalog;
        if (engine !== metricSource || catalog !== catalogSource) {
            metricSource = engine; catalogSource = catalog;
            metricByKey = new Map((engine?.metrics({}) || []).map(metric => [metric.key, metric]));
        }
        return metricByKey.get('catalog:' + key);
    }
    function signature(position, index, raw) {
        const engine = App.LeagueStats;
        const pos = engine?.normalizePosition(position) || position;
        const stat = App.StatCatalog?.getSignatureStats(pos)?.[index];
        if (!stat) return null;
        const metric = catalogMetric(stat.key);
        const rate = !!metric?.rate;
        const label = stat.label + (rate ? '' : ' per game');
        const short = stat.short + (rate ? '' : '/G');
        const clean = raw && typeof raw === 'object' && !Array.isArray(raw)
            ? Object.fromEntries(Object.entries(raw).filter(([, value]) => finite(value))) : null;
        const value = engine?.value({ raw: clean, gp: clean?.gp ?? null }, 'catalog:' + stat.key, { perGame: true });
        const numeric = finite(value) ? value : null;
        const text = numeric === null ? '—' : stat.format === 'pct' ? (numeric * 100).toFixed(1) + '%' : numeric.toFixed(1);
        return { key: stat.key, value: numeric, text, label, short, rate };
    }
    function ppg(raw, scoring, position) {
        if (!raw || !finite(raw.gp) || raw.gp <= 0 || !App.LeagueStats?.score) return null;
        const points = App.LeagueStats.score(raw, scoring, App.LeagueStats.normalizePosition(position));
        return finite(points) ? Math.round((points / raw.gp) * 10) / 10 : null;
    }
    function recentPpg(history, week, count) {
        const rows = (Array.isArray(history) ? history : [])
            .filter(row => finite(row?.pts) && finite(row.week) && row.week > 0 && row.week < week)
            .sort((a, b) => b.week - a.week).slice(0, count);
        if (!rows.length) return null;
        return { value: Math.round(rows.reduce((sum, row) => sum + row.pts, 0) / rows.length * 10) / 10, count: rows.length };
    }
    // Sleeper retains old player records with an "Active" status and a former team.
    // Keep them searchable and identify the stale listing when there is no recent NFL evidence.
    function unconfirmedListing(player, season, currentStats, priorStats) {
        if (!player?.birth_date || !Number.isInteger(player.age) || player.age <= 0 || Number(player.depth_chart_order) > 0
            || currentStats?.gp > 0 || priorStats?.gp > 0) return false;
        const birthYear = Number(String(player.birth_date).slice(0, 4));
        return birthYear > 1900 && Number(season) - birthYear - player.age >= 3;
    }
    App.FAMarketData = { signature, ppg, recentPpg, unconfirmedListing };
})(typeof window !== 'undefined' ? window : globalThis);
