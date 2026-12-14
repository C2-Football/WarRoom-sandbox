// Public Wire compatibility surface. The HQ service owns all numerical work.
(function (root) {
    'use strict';
    root.WrWireFieldForecast = {
        build: options => root.App.PlayoffOdds.forecast(options),
        matchup: options => root.App.PlayoffOdds.matchup(options),
    };
})(typeof window !== 'undefined' ? window : globalThis);
