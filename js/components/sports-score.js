// Presentation only. Provider totals and standings are resolved before they enter a row.
(function (app) {
    'use strict';
    function points(value, precision = 2) {
        return value == null || String(value).trim() === '' || !Number.isFinite(Number(value))
            ? '—' : Number(value).toFixed(precision === 1 ? 1 : 2);
    }
    function record(team, includeTies = false) {
        if (team?.wins == null || team.losses == null) return '—';
        return [team.wins, team.losses, ...(includeTies || Number(team.ties) ? [team.ties || 0] : [])].join('–');
    }
    function score(value, name, className, metric = 'score') {
        const text = points(value, metric === 'score' ? 2 : 1);
        return React.createElement('strong', { className, 'data-sport-score': true,
            'aria-label': name + ' ' + metric + (text === '—' ? ' unavailable' : ' ' + text) }, text);
    }
    function mark(league, rosterId, name) {
        const src = rosterId == null ? null : window.WrWireIdentity?.logoSources?.(league, rosterId)?.[0];
        const initials = (String(name).match(/[\p{L}\p{N}]+/gu) || []).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
        return React.createElement('span', { className: 'league-sports-mark', 'aria-hidden': true },
            initials || '•', src && React.createElement('img', { key: src, src, alt: '', loading: 'lazy',
                onError: event => { event.currentTarget.hidden = true; } }));
    }
    function team({ league, rosterId, name, metadata, actual, showScore = true, target, metric, nameAs = 'strong' }) {
        const h = React.createElement;
        return h('span', { className: 'league-sports-team' }, mark(league, rosterId, name),
            h('span', { className: 'league-sports-name' },
                h(nameAs, { className: 'sports-identity' }, name),
                metadata ? h('small', null, metadata) : null,
                target ? h('span', { ref: target, className: 'sports-finish' }) : null),
            showScore ? score(actual, name, 'league-sports-score', metric) : null);
    }
    function finishLine(reading) {
        if (!reading) return null;
        const h = React.createElement;
        const { final, progress, finish, conditional } = reading;
        if (final) return h('span', { className: 'mc-score-progress' }, 'Final');
        const hasProgress = progress?.finished || progress?.remaining || progress?.empty || progress?.bye;
        if (!hasProgress && finish == null) return null;
        return h('span', { className: 'sports-score-progress' },
            finish != null ? h('span', { className: 'mc-score-projection' }, 'Proj. finish ', h('strong', null, points(finish)), conditional ? ' · if they play' : null) : null,
            hasProgress ? h('span', { className: 'mc-score-progress' }, progress.text) : null);
    }
    app.SportsScore = Object.freeze({ points, record, score, mark, team, finishLine });
})(window.App);
