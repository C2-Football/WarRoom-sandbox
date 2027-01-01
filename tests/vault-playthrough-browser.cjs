#!/usr/bin/env node
// Run after npm run build:preview. Set WEBKIT=1 for a WebKit run.
// Serve the compiled entry and local archive to an empty browser profile.
// No account, remote league or hosted build is needed.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const root = path.resolve(__dirname, '..');
const built = path.join(root, 'dist-preview');
const base = 'http://vault-play.test';
const engine = process.env.WEBKIT ? 'webkit' : 'chromium';
const out = path.join(root, 'output', 'playthrough', engine);
const types = { '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json',
    '.svg': 'image/svg+xml', '.csv': 'text/csv', '.png': 'image/png', '.woff2': 'font/woff2' };

async function serve(route) {
    const request = route.request(), url = new URL(request.url());
    // Reject all writes to remote services.
    if (!['GET', 'HEAD'].includes(request.method())) {
        const headers = { 'access-control-allow-origin': base, 'access-control-allow-credentials': 'true',
            'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': request.headers()['access-control-request-headers'] || '*' };
        return route.fulfill({ status: 204, headers });
    }
    if (url.origin !== base) {
        if (['cdn.jsdelivr.net','fonts.googleapis.com','fonts.gstatic.com'].includes(url.hostname)) return route.continue();
        return route.fulfill({ status: 404 });
    }
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname.slice(1));
    for (const directory of [built, root]) {
        const file = path.resolve(directory, rel);
        if (file.startsWith(directory + path.sep) && fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
            return route.fulfill({ path: file, contentType: types[path.extname(file)] || 'application/octet-stream' });
        }
    }
    return route.fulfill({ status: 404 });
}

async function test() {
    assert(fs.existsSync(path.join(built, 'index.html')), 'Build the preview first');
    fs.mkdirSync(out, { recursive: true });
    const chrome = process.env.CHROME_CHANNEL || (fs.existsSync('/Applications/Google Chrome.app') ? 'chrome' : undefined);
    const options = { channel: chrome };
    const browser = await (process.env.WEBKIT ? webkit.launch() : chromium.launch(options));
    const context = await browser.newContext({ viewport: { width: 390, height: 844 },
        hasTouch: true, isMobile: true, reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.route('**/*', serve);
    // A pagehide telemetry POST can outlive the web view and bypass the
    // response from the route. Answer it before WebKit tears down the page.
    await context.addInitScript(() => {
        const send = window.fetch;
        window.fetch = (input, options) => {
            const url = new URL(input.url || input, location.href);
            if (url.pathname === '/rest/v1/analytics_events' && url.origin !== location.origin) {
                return Promise.resolve(new Response(null, { status: 204 }));
            }
            return send(input, options);
        };
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(60000);
    const button = name => page.getByRole('button', { name, exact: true });
    const label = name => page.getByLabel(name, { exact: true });
    const currentLeague = () => {
        const pref = JSON.parse(localStorage.getItem('wr-time-league-ui-v1'));
        return App.TimeLeagueStorage.decode(localStorage.getItem(App.TimeLeagueTypes.timeLeagueStorageKey(pref.leagueId)));
    };
    const saved = () => page.evaluate(currentLeague);
    const shot = async name => {
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), name + ' page overflow');
        await page.screenshot({ path: path.join(out, name + '.png'), animations: 'disabled' });
    };
    const next = async step => {
        await page.locator('.tl-wizard-nav .primary').click();
        await page.locator('.tl-wizard[data-setup-step="' + step + '"]').waitFor();
    };
    const openLineup = async () => {
        await page.locator('.tl-mobile-nav:visible, .tl-sidenav:visible').getByRole('button', { name: 'Lineup', exact: true }).click();
        await page.locator('.tl-starting-lineup').waitFor();
    };
    const fields = id => page.locator('#vault-rule-' + id);
    const view = async name => {
        await button(name).click();
        assert.equal(await button(name).getAttribute('aria-pressed'), 'true');
    };
    const pick = page.locator('.tl-vault-draft-table .game-draft-pick:enabled').first();
    try {
        await page.goto(base + '/?vault=1', { waitUntil: 'domcontentloaded' });
        await page.locator('.tl-entry-option.primary').click();
        await next(1);
        await shot('rules');
        assert.equal(await page.locator('.tl-slot-inputs input:visible').count(), 9);
        await page.getByRole('combobox', { name: 'Roster size' }).selectOption('compact');
        await page.getByRole('combobox', { name: 'Scoring', exact: true }).selectOption('ppr');
        await fields('roster-WR').fill('');
        await page.locator('.tl-wizard-nav .primary').click();
        assert.equal(await fields('roster-WR').getAttribute('aria-invalid'), 'true');
        await fields('roster-WR').fill('2');
        await page.locator('.tl-scoring-editor > details > summary').click();
        await fields('points-passTd').fill('6');
        await next(2);
        await page.getByText('All-Era Classic', { exact: true }).first().click();
        await next(3);
        await label('Draft order mode').selectOption('manual');
        await label('Draft clock duration').selectOption('0');
        await label('AI draft pace').selectOption('0.5');
        await next(4);
        for (let i = 0; i < 4; i++) await button('Remove last team').click();
        await page.getByPlaceholder('My Vault Season').fill('Custom league test');
        await next(5);
        await shot('review');
        const reviewSize = page.viewportSize();
        for (const size of [{ width: 375, height: 641 }, { width: 390, height: 664 }, reviewSize]) {
            await page.setViewportSize(size);
            const editButton = await button('Edit positions & scoring').boundingBox();
            const launchBar = await page.locator('.tl-launch-bar').boundingBox();
            assert(editButton.y + editButton.height <= launchBar.y, 'Edit is fully visible at ' + size.height + 'px');
            assert(launchBar.y + launchBar.height <= size.height, 'Start draft stays on screen');
        }
        assert.match(await page.locator('#vault-setup-5').innerText(), /6 per pass TD/i);
        await button('Edit positions & scoring').click();
        assert.equal(await fields('roster-WR').inputValue(), '2');
        assert.equal(await fields('points-passTd').inputValue(), '6');
        await button('Step 6: Review').click();
        await button('START SOLO DRAFT →').click();
        await label('Search draft players').waitFor();
        const start = await saved();
        assert.equal(start.settings.rosterSlots.WR, 2);
        assert.equal(start.settings.scoring.stats.passTd, 6);
        assert.equal(start.settings.scoring.reception, 1);
        assert.equal(start.teams.length, 2);
        const grid = page.locator('.tl-live-scroll');
        await grid.waitFor();
        assert.equal(await grid.locator('thead th').count(), 2);
        assert.equal(await grid.locator('tbody tr').count(), 7);
        const box = await grid.boundingBox();
        assert(box.y + box.height <= (await page.locator('.tl-vault-draft-table').boundingBox()).y);
        assert.equal(await pick.count(), 0, 'No early picks');
        await shot('before-clock');
        await button('Start draft clock').click();
        await pick.waitFor();
        await button('Pause draft').click();
        await button('Resume draft').waitFor();
        assert.equal(await pick.count(), 0, 'Cannot pick when paused');
        await button('Resume draft').click();
        await button('Expand board').click();
        assert((await grid.boundingBox()).height > box.height);
        await button('Shrink board').click();
        await button('Recent picks').click();
        await button('Board grid').click();
        await button('Scout & compare').click();
        await page.locator('.tl-live-draft .game-draft-inspect:visible').first().waitFor();
        await button('Less detail').click();
        const star = page.locator('.tl-live-draft .game-draft-queue').first();
        await star.click();
        await page.locator('.game-draft-queue[aria-pressed=true]').first().waitFor();
        await button('★ My queue (1)').click();
        assert.equal(await page.locator('.tl-live-draft .game-draft-queue').count(), 1);
        await button('★ My queue (1)').click();
        await star.click();
        await button('★ My queue (0)').waitFor();
        console.log('PASS: creation, scoring, board, queue and draft controls');
        const positions = ['QB', 'RB', 'WR', 'WR', 'RB', 'WR', 'RB'];
        for (const [index, position] of positions.entries()) {
            await pick.waitFor();
            await label('Draft position').selectOption(position);
            await pick.waitFor();
            const name = (await pick.getAttribute('aria-label')).slice(6);
            await label('Search draft players').fill(name);
            if (index === 2) {
                await page.setViewportSize({ width: 820, height: 720 });
                await shot('draft');
            }
            await button('Draft ' + name).click();
            await page.waitForFunction(name => {
                const pref = JSON.parse(localStorage.getItem('wr-time-league-ui-v1'));
                const state = App.TimeLeagueStorage.decode(localStorage.getItem(App.TimeLeagueTypes.timeLeagueStorageKey(pref.leagueId)));
                return state.draftPicks.some(pick => pick.name === name && pick.teamId === 't1');
            }, name);
            if (index + 1 < positions.length) {
                await label('Search draft players').fill('');
                await label('Draft position').selectOption('');
            }
        }
        await page.locator('.tl-live-draft').waitFor({ state: 'detached' });
        const season = await saved();
        assert.equal(season.phase, 'season');
        assert.equal(season.draftPicks.length, 14);
        const roster = season.teams[0].roster;
        const starter = roster.find(entry => entry.slot === 'WR'), bench = roster.find(entry => entry.slot === 'BN' && entry.position === 'WR');
        assert(starter && bench);
        await openLineup();
        assert.equal(await button('List').getAttribute('aria-pressed'), 'true');
        assert.match(await page.locator('.tl-roster-lineup-status').innerText(), /legal/i);
        // Opening a wider device moves navigation to the top. The weekly
        // controls should not float above a gap where the phone dock used to be.
        const initial = page.viewportSize();
        for (const width of [700, 701, 748, 767, 768, 820]) {
            await page.setViewportSize({ width, height: 682 });
            await page.waitForFunction(() => {
                const dock = document.querySelector('.tl-mobile-nav')?.getBoundingClientRect();
                const footer = document.querySelector('.tl-week-action-row')?.getBoundingClientRect();
                return footer && Math.abs(footer.bottom - (dock?.height ? dock.top : innerHeight)) < 2;
            });
        }
        await page.setViewportSize(initial);
        const slots = team => Object.fromEntries(team.roster.map(entry => [entry.entryId, entry.slot]));
        for (const name of ['List', 'Boxes', 'Depth chart']) {
            await view(name);
            await shot(name.replace(' ', '-'));
            const moves = page.locator('.tl-starting-lineup [aria-label^="Move "]');
            assert.equal(await moves.count(), 5);
            await button('Move ' + starter.name).click();
            await button('Swap ' + starter.name + ' with ' + bench.name).click();
            await button('Undo lineup move').waitFor();
            const changed = slots((await saved()).teams[0]);
            assert.equal(changed[starter.entryId], 'BN');
            assert.equal(changed[bench.entryId], 'WR');
            await button('Undo lineup move').click();
            await button('Undo lineup move').waitFor({ state: 'detached' });
            assert.deepEqual(slots((await saved()).teams[0]), slots(season.teams[0]));
        }
        console.log('PASS: 14 picks, legal lineup, starter/bench swaps and undo in all three views');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('.tl-play-now').click();
        await openLineup();
        assert.equal(await button('Depth chart').getAttribute('aria-pressed'), 'true');
        const reloaded = await saved();
        assert.deepEqual(reloaded.settings, season.settings);
        assert.deepEqual(reloaded.draftPicks, season.draftPicks);
        assert.deepEqual(slots(reloaded.teams[0]), slots(season.teams[0]));
        await page.setViewportSize({ width: 390, height: 844 });
        await shot('reloaded');
        const gate = name => page.locator('.tl-week-action-buttons').getByRole('button', { name, exact: true });
        await gate('Review bids').click();
        await gate('Run waivers').click();
        await openLineup();
        await gate('Lock lineup').click();
        await openLineup();
        assert.equal(await button('Move ' + starter.name).isDisabled(), true);
        await view('Boxes');
        assert.equal(await button('Move ' + starter.name).isDisabled(), true);
        await view('List');
        assert.equal(await button('Move ' + starter.name).isDisabled(), true);
        assert.deepEqual(errors, []);
        console.log('PASS: saved rules, picks, lineup view and lineup lock on ' + engine);
    } catch (error) {
        console.error((await page.locator('body').innerText()).slice(0, 700));
        await page.screenshot({ path: path.join(out, 'failure.png') });
        throw error;
    } finally { await browser.close(); }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
