'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const path = require('node:path');

(async () => {
    const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROME_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROME_PATH } : {});
    try {
        const page = await browser.newPage();
        for (const file of ['reconai-shared/sleeper-api.js', 'reconai-shared/player-modal.js', 'js/shared/career-presentation.js']) {
            await page.addScriptTag({ path: path.join(__dirname, '..', file) });
        }
        await page.setContent('<main id="career"></main>');
        const values = await page.evaluate(() => {
            const root = document.getElementById('career');
            const render = (pos, scoring, seasons) => {
                root.innerHTML = window.fwBuildCareerTable('regression', seasons, pos, scoring, {});
                return window.WR.enhanceCareerStats(root, { pid: 'regression', pos, scoring, seasons });
            };
            const cells = () => [...root.querySelectorAll('.fwpm-career-row')].map(row => [...row.children].map(cell => cell.textContent.trim()));
            const panels = () => [...root.querySelectorAll('[id^="fwpm-trend-panel-"]')];
            const choose = (slot, key) => {
                const picker = panels()[slot].querySelector('select');
                picker.focus();
                picker.value = key;
                picker.dispatchEvent(new Event('change', { bubbles: true }));
                return document.activeElement === panels()[slot].querySelector('select');
            };
            const detach = render('QB', { pass_yd: 1 }, {
                2023: { gp: 2, pass_yd: 10 },
                2024: { gp: 2, pass_yd: 0 },
                2025: { pass_yd: 30 },
                2026: { gp: 1, st_snp: 8 },
            });
            const qb = cells();
            const averageTrend = panels()[0].innerText;
            const otherBefore = panels()[1].innerHTML;
            const keptFocus = choose(0, 'fpts');
            const scoringTrend = panels()[0].innerText;
            const independent = panels()[1].innerHTML === otherBefore;
            const names = panels().map(panel => panel.querySelector('select').getAttribute('aria-label'));
            detach();
            const aliasCleanup = render('LB', { idp_sack: 3 }, { 2025: { gp: 2, sack: 3 }, 2026: { gp: 1, sack: 2 } });
            const alias = { rows: cells(), note: !!root.querySelector('.dhq-career-coverage') };
            aliasCleanup();
            const noWeights = { 2025: { gp: 1, pts_ppr: 2 }, 2026: { gp: 1, pts_ppr: 3 } };
            const untouched = window.fwBuildCareerTable('regression', noWeights, 'WR', {}, {});
            root.innerHTML = untouched;
            const defaultRows = cells();
            render('WR', {}, noWeights);
            return { qb, averageTrend, scoringTrend, keptFocus, independent, names, alias, defaultsPreserved: JSON.stringify(defaultRows) === JSON.stringify(cells()) };
        });
        const row = year => values.qb.find(cells => cells[0] === year);
        assert.equal(row('2024')[2], '0.0');
        assert.equal(row('2024').at(-1), '0.0');
        assert.equal(row('2025')[2], '—');
        assert.equal(row('2025').at(-1), '30');
        assert.equal(row('2026').at(-1), '—');
        assert.equal(row('TOT')[2], '2.5');
        assert.equal(row('TOT').at(-1), '40');
        assert.match(values.averageTrend, /'24: 0.0/);
        assert.match(values.scoringTrend, /'25: 30.0/);
        assert(values.keptFocus && values.independent);
        assert.deepEqual(values.names, ['Career trend 1 statistic', 'Career trend 2 statistic']);
        assert.equal(values.alias.rows[1].at(-1), '6');
        assert.equal(values.alias.note, false);
        assert(values.defaultsPreserved);
        console.log('PASS career coverage, explicit zero, missing games, canonical scoring aliases, metric changes, keyboard focus and independent chart choices');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
