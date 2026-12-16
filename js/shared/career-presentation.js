// The shared client owns fantasy scoring, totals and charts. Its markup turns
// absent scoring fields into zero. Only plot measurements the provider reported.
(() => {
    const present = value => value != null && value !== '' && Number.isFinite(Number(value));
    const kickingFields = {
        fgm: ['fgm', 'fg_made'], fga: ['fga', 'fg_att'],
        fgm_50p: ['fgm_50p', 'fgm_50_plus', 'fg_made_50_plus'],
        xpm: ['xpm', 'xp_made'], xpa: ['xpa', 'xp_att'],
        fg_pct: ['fga', 'fg_att'],
    };
    function enhance(root, { pid, pos, player, scoring, seasons }) {
        if (!root || !seasons || typeof window.fwBuildCareerTable !== 'function') return;
        const rows = [...root.querySelectorAll('.fwpm-career-row')];
        if (rows.length < 2) return;
        const sc = scoring || {};
        const weights = Object.keys(sc).filter(key => Number.isFinite(sc[key]) && sc[key] !== 0);
        const measured = row => weights.some(key => present(row?.[key]));
        // Sparse providers may use scorer-specific aliases. Retain their
        // canonical result unless the entire record is known activity metadata.
        const activityOnly = /^(?:gp|games_played|gms_active|player_id|season|week|penalty|penalty_yd|(?:pos_)?rank_.+|(?:tm_)?(?:off|def|st)_snp)$/;
        const hasScore = row => Number.isFinite(window.fwCalcPts(row, sc, pos, row?.season)) &&
            (!weights.length || measured(row) || Object.keys(row || {}).some(key => present(row[key]) && !activityOnly.test(key)));
        const headers = [...rows[0].children].map(cell => cell.textContent.trim());
        const scoreColumns = ['PPG', 'FPTS'].map(key => headers.indexOf(key));
        const seasonRows = rows.slice(1).filter(row => Object.hasOwn(seasons, row.firstElementChild.textContent.trim()));
        const yearOf = row => row.firstElementChild.textContent.trim();
        const recorded = Object.fromEntries(seasonRows.filter(row => hasScore(seasons[yearOf(row)])).map(row => [yearOf(row), seasons[yearOf(row)]]));
        const hasGames = row => Number(row?.gp) > 0 || Number(row?.games_played) > 0;
        const averages = Object.fromEntries(Object.entries(recorded).filter(([, raw]) => hasGames(raw)));
        const missing = seasonRows.filter(row => !Object.hasOwn(recorded, yearOf(row)));
        const missingGames = Object.keys(recorded).filter(year => !Object.hasOwn(averages, year));
        const total = rows.find(row => row.firstElementChild.textContent.trim() === 'TOT');
        function showZero(cell, known) {
            if (known && cell?.textContent.trim() === '—') cell.textContent = '0.0';
        }
        seasonRows.forEach(row => {
            const raw = seasons[yearOf(row)];
            scoreColumns.forEach(i => {
                if (i < 0) return;
                if (!hasScore(raw) || (headers[i] === 'PPG' && !hasGames(raw))) row.children[i].textContent = '—';
                else showZero(row.children[i], measured(raw));
            });
        });
        if (total) {
            scoreColumns.forEach(i => {
                if (i < 0) return;
                const included = headers[i] === 'PPG' ? averages : recorded;
                let summary = total;
                if (Object.keys(included).length < seasonRows.length) {
                    const parsed = document.createElement('template');
                    parsed.innerHTML = window.fwBuildCareerTable(pid, included, pos, sc, player, { includeHistoricalTrends: false });
                    const reportedRows = parsed.content.querySelectorAll('.fwpm-career-row');
                    summary = reportedRows.length > 1 ? reportedRows[reportedRows.length - 1] : null;
                    const reportedCell = summary?.children[i];
                    total.children[i].replaceChildren(...(reportedCell ? [...reportedCell.childNodes].map(node => node.cloneNode(true)) : ['—']));
                }
                showZero(total.children[i], !!summary && Object.values(included).some(measured));
            });
        }
        if (missing.length || missingGames.length) {
            let note = root.querySelector('.dhq-career-coverage');
            if (!note) {
                note = document.createElement('p');
                note.className = 'dhq-career-coverage';
                (total || seasonRows[seasonRows.length - 1]).after(note);
            }
            const messages = [];
            if (missing.length) messages.push('Fantasy points unavailable for ' + missing.map(yearOf).join(', ') + '.');
            if (missingGames.length) messages.push('Games played unavailable for ' + missingGames.join(', ') + '.');
            note.textContent = messages.join(' ') + ' Scoring totals and trends use reported seasons.';
        }
        const panels = [...root.querySelectorAll('[id^="fwpm-trend-panel-"]')];
        const heading = panels[0]?.parentElement?.previousElementSibling;
        if (heading?.textContent.startsWith('Historical Trend')) heading.textContent = 'Season trends';
        function draw(panel, slot, key, refocus) {
            const select = panel.querySelector('select');
            if (!select || !window._fwSetTrendStat) return;
            const allowed = key === 'ppg' ? averages : key === 'fpts' ? recorded
                : pos === 'K' && kickingFields[key] ? Object.fromEntries(Object.entries(seasons).filter(([, raw]) => kickingFields[key].some(field => present(raw[field]))))
                : seasons;
            // Only one live panel temporarily holds this ID. Shared code can
            // update it even when the same player is open in two different views.
            const model = 'dhq-career-' + pid;
            const sample = window.fwBuildCareerTable(model, allowed, pos, sc, player);
            if (sample.includes('fwpm-trend-panel-')) {
                const previousId = panel.id;
                panel.id = 'fwpm-trend-panel-' + model + '-' + slot;
                try { window._fwSetTrendStat(model, slot, key); } finally { panel.id = previousId; }
            } else {
                const header = select.parentElement;
                header.replaceChildren(select);
                const message = document.createElement('p');
                message.className = 'dhq-career-coverage';
                message.textContent = 'Not enough reported seasons for this trend.';
                panel.replaceChildren(header, message);
                select.value = key;
            }
            const next = panel.querySelector('select');
            next.setAttribute('aria-label', 'Career trend ' + (slot + 1) + ' statistic');
            if (refocus) next.focus({ preventScroll: true });
        }
        panels.forEach((panel, slot) => {
            const select = panel.querySelector('select');
            if (select) draw(panel, slot, select.value, false);
        });
        function change(event) {
            if (event.target.tagName !== 'SELECT') return;
            const panel = event.target.closest('[id^="fwpm-trend-panel-"]');
            const slot = panels.indexOf(panel);
            if (slot < 0) return;
            event.stopPropagation();
            draw(panel, slot, event.target.value, document.activeElement === event.target);
        }
        root.addEventListener('change', change, true);
        return () => root.removeEventListener('change', change, true);
    }
    window.WR = window.WR || {};
    window.WR.enhanceCareerStats = enhance;
})();
