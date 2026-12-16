#!/usr/bin/env node
// Real-browser draft QA for Mock Draft Center, Strategy Studio, and Live Draft.
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { installReadOnlyRoutes } = require('./helpers/browser-readonly.cjs');
const { createLeagueSkinFixture } = require('./helpers/league-skin-fixture.cjs');
const { verifyLiveRedraftRail } = require('./helpers/live-redraft-rail.cjs');

const ROOT = path.join(__dirname, '..');
const LEAGUE_ID = process.env.WARROOM_QA_LEAGUE || 'qa-completed-dynasty';
const USER = process.env.WARROOM_QA_USER || 'qa_draft_owner';
const BASE_PATH = process.env.WARROOM_QA_PATH || '/dist-preview/';
const CHROME = process.env.PLAYWRIGHT_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT_START = Number(process.env.WARROOM_DRAFT_QA_PORT || 3510);

let chromium;
try {
  chromium = require('@playwright/test').chromium;
} catch (_err) {
  console.log('FAIL draft browser QA - @playwright/test is not installed. Run npm install first.');
  process.exit(1);
}

function completedDynastyFixture() {
  const provider = createLeagueSkinFixture({ redraftId: 'qa-draft-redraft', dynastyId: LEAGUE_ID, user: USER });
  const draftId = 'qa-draft-' + LEAGUE_ID;
  const picks = Array.from({ length: 18 }, (_, i) => {
    const round = Math.floor(i / 6) + 1;
    const slot = round % 2 ? i % 6 + 1 : 6 - i % 6;
    return { draft_id: draftId, pick_no: i + 1, round, draft_slot: slot, roster_id: slot, player_id: 'qa-player-' + i };
  });
  return url => {
    const value = provider(url);
    if (value === undefined) return value;
    if (url.pathname.endsWith('/draft/' + draftId + '/picks')) return picks;
    const completed = row => row?.draft_id === draftId ? { ...row, status: 'complete' } : row;
    if (url.pathname.endsWith('/league/' + LEAGUE_ID + '/drafts')) return value.map(completed);
    if (url.pathname.endsWith('/draft/' + draftId)) return completed(value);
    return value;
  };
}

function hasChrome() {
  return fs.existsSync(CHROME);
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function findOpenPort(start) {
  return new Promise((resolve, reject) => {
    const tryPort = port => {
      if (port >= 65536) return reject(new Error(`no open port found starting at ${start}`));
      const server = net.createServer();
      server.once('error', err => {
        if (err && ['EACCES', 'EPERM'].includes(err.code)) reject(err);
        else tryPort(port + 1);
      });
      server.once('listening', () => server.close(() => resolve(port)));
      server.listen(port, '127.0.0.1');
    };
    if (!Number.isFinite(start)) reject(new Error('invalid start port'));
    else tryPort(start);
  });
}

async function startStaticServer(port) {
  const proc = spawn(process.execPath, [path.join(ROOT, 'scripts', 'serve-static.cjs'), '--host=127.0.0.1', `--port=${port}`], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let ready = false;
  proc.stdout.on('data', chunk => {
    if (String(chunk).includes('Serving')) ready = true;
  });
  for (let i = 0; i < 40; i++) {
    if (ready) return proc;
    await wait(250);
  }
  return proc;
}

async function draftSnapshot(page) {
  return page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    const clipped = [];
    document.querySelectorAll('button,a,[role="button"],.wr-module-strip,.draft-setup-panel,.draft-setup-start,.draft-setup-choice').forEach(el => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') return;
      if (rect.right <= 2 && rect.left < 0) return;
      if (rect.left < -2 || rect.right > window.innerWidth + 2) {
        clipped.push({
          tag: el.tagName.toLowerCase(),
          className: String(el.className || '').slice(0, 80),
          text: String(el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80),
          left: Math.round(rect.left),
          right: Math.round(rect.right),
        });
      }
    });
    return {
      text: String(body?.innerText || ''),
      scrollWidth: Math.max(doc.scrollWidth, body?.scrollWidth || 0),
      innerWidth: window.innerWidth,
      clipped,
    };
  });
}

async function assertNoOverflow(page, label, failures) {
  const snap = await draftSnapshot(page);
  if (snap.scrollWidth > snap.innerWidth + 2) {
    failures.push(`${label}: horizontal overflow ${snap.scrollWidth} > ${snap.innerWidth}`);
  }
  if (snap.clipped.length) {
    failures.push(`${label}: ${snap.clipped.length} clipped elements; first=${JSON.stringify(snap.clipped[0])}`);
  }
  return snap;
}

async function clickTopDraftView(page, label) {
  await page.waitForFunction(() => !document.body.innerText.includes('BUILDING LEAGUE INTELLIGENCE'), null, { timeout: 45000 }).catch(() => {});
  const button = page.getByRole('button', { name: label, exact: true });
  await button.waitFor({ state: 'visible', timeout: 20000 });
  const count = await button.count();
  if (count !== 1) throw new Error(`expected one ${label} button, found ${count}`);
  await page.waitForFunction((buttonLabel) => {
    const btn = Array.from(document.querySelectorAll('button')).find(el => el.textContent.trim() === buttonLabel);
    if (!btn) return false;
    const rect = btn.getBoundingClientRect();
    const key = [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)].join(':');
    window.__draftNavStable = window.__draftNavStable || {};
    const stable = window.__draftNavStable[buttonLabel] === key;
    window.__draftNavStable[buttonLabel] = key;
    return stable;
  }, label, { timeout: 45000 });
  await button.click();
}

async function main() {
  if (!hasChrome()) {
    console.log(`FAIL draft browser QA - Chrome not found at ${CHROME}`);
    process.exitCode = 1; return;
  }

  const publicUser = process.env.WARROOM_QA_USER, publicLeague = process.env.WARROOM_QA_LEAGUE;
  if (Boolean(publicUser) !== Boolean(publicLeague)) throw new Error('Read-only public draft verification requires both WARROOM_QA_USER and WARROOM_QA_LEAGUE for that user’s league.');
  const routes = publicLeague ? { cachePublicReads: true } : { fixture: completedDynastyFixture() };
  console.log(publicLeague ? 'Draft QA: read-only public provider data for the configured league.' : 'Draft QA: synthetic completed dynasty and pre-draft redraft fixtures.');

  let port;
  try {
    port = await findOpenPort(PORT_START);
  } catch (err) {
    if (err && ['EACCES', 'EPERM'].includes(err.code)) {
      console.log(`FAIL draft browser QA - local port binding is not permitted here (${err.code}).`);
      process.exitCode = 1; return;
    }
    throw err;
  }

  const server = await startStaticServer(port);
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const failures = [];
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const context = await browser.newContext();
    await context.addInitScript(({ leagueId, user }) => {
      // The hub reads its username through OD.getCurrentUsername() (od_auth_v1),
      // not the ?user= param — without this seed no leagues ever load, the
      // deep link never resolves, and every assertion below times out waiting
      // for a Draft tab that was never reached. That masked a real crash.
      localStorage.setItem('od_auth_v1', JSON.stringify({ sleeperUsername: user }));
      localStorage.setItem('wr_tutorial_done_v1', '1');
      localStorage.setItem('wr_dashboard_hint_dismissed', '1');
      Object.keys(localStorage)
        .filter(key => key.startsWith('wr_draft_cc_current_') || key.startsWith('wr_draft_strategy_profile_'))
        .forEach(key => localStorage.removeItem(key));
      localStorage.removeItem(`wr_draft_cc_current_mock_${leagueId}`);
      localStorage.removeItem(`wr_draft_cc_current_live_${leagueId}`);
    }, { leagueId: LEAGUE_ID, user: USER });
    await installReadOnlyRoutes(context, routes);

    const desktop = await context.newPage();
    desktop.on('pageerror', err => failures.push(`desktop page error: ${err.message}`));
    await desktop.setViewportSize({ width: 1365, height: 900 });
    await desktop.goto(`${baseUrl}${BASE_PATH}?dev=true&user=${USER}#league=${LEAGUE_ID}&tab=draft`, {
      waitUntil: 'domcontentloaded',
      timeout: 45000,
    });
    await desktop.waitForFunction(() => window.App?.LI_LOADED === true, null, { timeout: 60000 });
    // The War Room view has TWO shapes and which one renders is a property of
    // the league, not of the code: draft_locked (the league's draft has
    // finished) swaps the Flash Brief for the recap/"Draft Complete" panel.
    // This used to hard-wait on 'Alex Analyst Mock' and timed out for 45s the
    // season the QA league's draft completed — a red suite that said nothing
    // about the app. Wait for either, then assert the one that rendered.
    // 90s, not 45: a cold run hydrates the hub, resolves the deep link, then
    // builds league intelligence before the War Room renders either shape —
    // measured at ~35s locally, and CI is slower.
    await desktop.waitForFunction(
      () => /Alex Analyst Mock|Draft Complete|VIEW FULL BOARD/i.test(document.body.innerText),
      null,
      { timeout: 90000 },
    ).catch(() => {});
    if (!(await desktop.evaluate(() => /Alex Analyst Mock|Draft Complete|VIEW FULL BOARD/i.test(document.body.innerText)))) {
      await desktop.getByRole('button', { name: 'War Room', exact: true }).first().click().catch(() => {});
      await desktop.waitForFunction(
        () => /Alex Analyst Mock|Draft Complete|VIEW FULL BOARD/i.test(document.body.innerText),
        null,
        { timeout: 90000 },
      );
    }
    const flashSnap = await assertNoOverflow(desktop, 'war-room@1365', failures);
    const flashTextLower = flashSnap.text.toLowerCase();
    const draftIsComplete = /draft complete|view full board/i.test(flashSnap.text)
      && !/alex analyst mock/i.test(flashSnap.text);
    if (draftIsComplete) {
      // Post-draft league: assert the recap route exists instead of pretending
      // a pre-draft brief should be here.
      ['View Draft Results', 'VIEW FULL BOARD'].some(text => flashTextLower.includes(text.toLowerCase()))
        || failures.push('war-room@1365: draft-complete panel offers no way into the results');
    } else {
      ['Alex Analyst Mock', 'Draft Plan'].forEach(text => {
        if (!flashTextLower.includes(text.toLowerCase())) failures.push(`war-room@1365: missing ${text}`);
      });
      await desktop.locator('.draft-analyst-flash .draft-alex-generate').waitFor({ state: 'visible' });
    }
    process.stdout.write('.');

    await clickTopDraftView(desktop, 'Big Board');
    await desktop.locator('[data-draft-pid]').first().waitFor({ state: 'visible', timeout: 45000 });
    if (/Draft Big Board/i.test(await desktop.locator('body').innerText())) failures.push('big-board@1365: repeated active tab heading');
    const boardSnap = await assertNoOverflow(desktop, 'big-board@1365', failures);
    const boardTextLower = boardSnap.text.toLowerCase();
    ['Default Board', 'AI Recommended', 'User Board'].forEach(text => {
      if (!boardTextLower.includes(text.toLowerCase())) failures.push(`big-board@1365: missing ${text}`);
    });
    process.stdout.write('.');

    await clickTopDraftView(desktop, 'Mock Draft Center');
    await desktop.locator('.draft-setup-start').waitFor({ state: 'visible', timeout: 25000 });
    const mockSnap = await assertNoOverflow(desktop, 'mock-draft-center@1365', failures);
    const mockTextLower = mockSnap.text.toLowerCase();
    ['DRAFT SETUP', 'LEAGUE SETTINGS', 'AI GM STRATEGY STUDIO', 'MODEL TUNING', 'OWNER DNA', 'SAVE PROFILE', 'START MOCK DRAFT'].forEach(text => {
      if (!mockTextLower.includes(text.toLowerCase())) failures.push(`mock-draft-center@1365: missing ${text}`);
    });
    ['Custom Solo', 'bestball', 'Bestball'].forEach(text => {
      if (mockTextLower.includes(text.toLowerCase())) failures.push(`mock-draft-center@1365: removed setup option still visible: ${text}`);
    });
    if (/Analyst Projected Mock|Alex Analyst Mock/i.test(mockSnap.text)) {
      failures.push('mock-draft-center@1365: analyst mock should live on Flash Brief, not Mock Draft Center');
    }
    // Rounds now uses the shared accessible listbox, not a native select.
    const draftPosition = desktop.getByRole('button', { name: 'Your draft position', exact: true });
    await draftPosition.click();
    const positions = await desktop.getByRole('option').allTextContents();
    if (positions.length < 2 || positions.some((text, i) => !text.includes('1.' + String(i + 1).padStart(2, '0')))) {
      failures.push('mock-draft-center@1365: starting slots must display first-round pick numbers');
    }
    await desktop.keyboard.press('Escape');
    const rounds = desktop.getByRole('button', { name: 'Draft Rounds', exact: true });
    await rounds.click();
    const roundOptions = await desktop.getByRole('option').allTextContents();
    if (!roundOptions.some(text => /(?:^|✓)1 round$/.test(text)) || !roundOptions.some(text => /100 rounds$/.test(text))) {
      failures.push('mock-draft-center@1365: round picker does not expose full 1-100 range');
    }
    await desktop.getByRole('option', { name: '1 round', exact: true }).click();
    if (!(await rounds.innerText()).includes('1 ROUND')) failures.push('mock-draft-center@1365: selected round count not retained');
    process.stdout.write('.');

    await clickTopDraftView(desktop, draftIsComplete ? 'Draft results' : 'Follow Live Draft');
    await desktop.waitForFunction(() => /DraftCast|DRAFTCAST|LIVE SYNC SOURCE/.test(document.body.innerText), null, { timeout: 25000 });
    const liveSnap = await assertNoOverflow(desktop, 'live-draft@1365', failures);
    if (!/DraftCast|DRAFTCAST|LIVE SYNC SOURCE/.test(liveSnap.text)) {
      failures.push('live-draft@1365: missing live launch surface');
    }
    if (liveSnap.text.includes('FOLLOW SELECTED DRAFT')) {
      failures.push('live-draft@1365: one-click follow should not require a second follow button');
    }
    ['Draft Setup', 'AI GM STRATEGY STUDIO', 'MODEL TUNING', 'START MIRROR'].forEach(text => {
      if (liveSnap.text.includes(text)) failures.push(`live-draft@1365: picker-only screen leaked ${text}`);
    });
    if (!/No upcoming|upcoming|Live Sync|LIVE-SYNC|Sync confidence|Sleeper picks found|Mirrored in War Room/i.test(liveSnap.text)) {
      failures.push('live-draft@1365: missing real-league draft source state');
    }
    ['Alex Live Read', 'Manual Pick'].forEach(text => {
      if (!liveSnap.text.toLowerCase().includes(text.toLowerCase())) failures.push(`live-draft@1365: missing live command control ${text}`);
    });
    ['Sleeper Seen', 'Applied'].forEach(text => {
      if (liveSnap.text.includes(text)) failures.push(`live-draft@1365: old sync metric label still visible: ${text}`);
    });
    process.stdout.write('.');

    for (const width of [320, 390]) {
      const mobileContext = await browser.newContext();
      await installReadOnlyRoutes(mobileContext, routes);
      await mobileContext.addInitScript(user => {
        localStorage.setItem('dynastyhq_username', user);
        localStorage.setItem('wr_tutorial_done_v1', '1');
      }, USER);
      const mobile = await mobileContext.newPage();
      mobile.on('pageerror', err => failures.push(`mobile@${width} page error: ${err.message}`));
      await mobile.setViewportSize({ width, height: 900 });
      await mobile.goto(`${baseUrl}${BASE_PATH}?dev=true&user=${USER}#league=${LEAGUE_ID}&tab=draft`, {
        waitUntil: 'domcontentloaded', timeout: 45000,
      });
      await mobile.getByRole('button', { name: 'More · Open all views', exact: true }).click();
      await mobile.getByRole('dialog').getByRole('button', { name: 'Mock draft', exact: true }).click();
      await mobile.locator('.draft-setup-start').waitFor({ state: 'visible', timeout: 25000 });
      const mobileSnap = await assertNoOverflow(mobile, `mock-draft-center@${width}`, failures);
      ['DRAFT SETUP', 'START MOCK DRAFT'].forEach(text => {
        if (!mobileSnap.text.includes(text)) failures.push(`mock-draft-center@${width}: missing ${text}`);
      });
      await mobileContext.close();
      process.stdout.write('.');
    }

    await desktop.close();
    await verifyLiveRedraftRail(browser, baseUrl, BASE_PATH);
    process.stdout.write('...');
  } finally {
    await browser.close().catch(() => {});
    server.kill();
  }

  console.log(`\n${failures.length ? 'FAIL' : 'PASS'} draft browser QA - ${failures.length ? failures.length + ' issue(s)' : '9 checks'}`);
  if (failures.length) {
    failures.forEach(failure => console.log('  - ' + failure));
    process.exit(1);
  }
}

main().catch(err => {
  console.error(err.stack || err.message || err);
  process.exit(1);
});
