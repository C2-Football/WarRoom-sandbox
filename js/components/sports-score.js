// Presentation only. Provider totals and standings are resolved before they enter a row.
(function (app) {
    'use strict';
    function points(value) {
        return value == null || String(value).trim() === '' || !Number.isFinite(Number(value))
            ? '—' : Number(value).toFixed(2);
    }
    function record(team, includeTies = false) {
        if (team?.wins == null || team.losses == null) return '—';
        return [team.wins, team.losses, ...(includeTies || Number(team.ties) ? [team.ties || 0] : [])].join('–');
    }
    function score(value, name, className) {
        const text = points(value);
        return React.createElement('strong', { className, 'data-sport-score': true,
            'aria-label': name + (text === '—' ? ' score unavailable' : ' score ' + text) }, text);
    }
    function mark(league, rosterId, name) {
        const src = rosterId == null ? null : window.WrWireIdentity?.logoSources?.(league, rosterId)?.[0];
        const initials = (String(name).match(/[\p{L}\p{N}]+/gu) || []).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
        return React.createElement('span', { className: 'league-sports-mark', 'aria-hidden': true },
            initials || '•', src && React.createElement('img', { key: src, src, alt: '', loading: 'lazy',
                onError: event => { event.currentTarget.hidden = true; } }));
    }
    function team({ league, rosterId, name, metadata, actual, showScore = true, target }) {
        const h = React.createElement;
        return h('span', { className: 'league-sports-team' }, mark(league, rosterId, name),
            h('span', { className: 'league-sports-name' },
                h('strong', { className: 'sports-identity' }, name),
                metadata ? h('small', null, metadata) : null,
                target ? h('span', { ref: target, className: 'sports-finish' }) : null),
            showScore ? score(actual, name, 'league-sports-score') : null);
    }
    app.SportsScore = Object.freeze({ points, record, score, mark, team });
})(window.App);
