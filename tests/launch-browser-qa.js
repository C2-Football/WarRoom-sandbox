#!/usr/bin/env node
// Real-browser launch QA for auth, onboarding, billing, admin analytics, and gating.
'use strict';

const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { createLeagueSkinFixture } = require('./helpers/league-skin-fixture.cjs');

const ROOT = path.join(__dirname, '..');
const CHROME = process.env.PLAYWRIGHT_CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT_START = Number(process.env.WARROOM_LAUNCH_QA_PORT || 3310);
const QA_TOKEN = 'qa-session-token';
const ADMIN_TOKEN = 'qa-admin-token';

let chromium;
try {
  chromium = require('@playwright/test').chromium;
} catch (_err) {
  console.log('SKIP launch browser QA - @playwright/test is not installed. Run npm install first.');
  process.exit(0);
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
      if (port >= 65536) {
        reject(new Error(`no open port found starting at ${start}`));
        return;
      }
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
  const cmd = process.execPath;
  const args = [path.join(ROOT, 'scripts', 'serve-static.cjs'), '--host=127.0.0.1', `--port=${port}`];
  const proc = spawn(cmd, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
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

function supabaseStub() {
  return `
    window.__qaAnalyticsEvents = window.__qaAnalyticsEvents || [];
    window.__qaOAuth = window.__qaOAuth || [];
    window.supabase = {
      createClient: function () {
        return {
          auth: {
            getSession: async function () { return { data: { session: null } }; },
            signInWithOAuth: async function (opts) {
              window.__qaOAuth.push(opts);
              return { data: {}, error: null };
            }
          },
          from: function (table) {
            return {
              upsert: async function (rows) {
                if (table === 'analytics_events') window.__qaAnalyticsEvents.push.apply(window.__qaAnalyticsEvents, rows || []);
                return { data: null, error: null };
              },
              insert: async function (rows) {
                if (table === 'analytics_events') window.__qaAnalyticsEvents.push.apply(window.__qaAnalyticsEvents, rows || []);
                return { data: null, error: null };
              }
            };
          }
        };
      }
    };
  `;
}

function reconSharedStub() {
  return `
    const SUPABASE_URL = 'https://sxshiqyxhhifvtfqawbq.supabase.co';
    window.OD = window.OD || {};
    window.OD.saveProfile = async function () { return true; };
    window.OD.track = function (eventName, payload) {
      window.__qaAnalyticsEvents = window.__qaAnalyticsEvents || [];
      window.__qaAnalyticsEvents.push({ event_name: eventName, metadata: payload || {} });
    };
  `;
}

function jsonResponse(body, status = 200) {
  return {
    status,
    contentType: 'application/json',
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    },
    body: JSON.stringify(body),
  };
}

async function installRoutes(context, network) {
  await context.route('**/*', async route => {
    const req = route.request();
    const url = req.url();
    const type = req.resourceType();

    if (url.includes('/functions/v1/') && req.method() === 'OPTIONS') {
      return route.fulfill({
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        },
      });
    }

    if (url.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: supabaseStub() });
    }

    if (url.includes('c2-football.github.io/ReconAI/shared/supabase-client.js') || url.includes('/reconai-shared/supabase-client.js')) {
      return route.fulfill({ status: 200, contentType: 'text/javascript', body: reconSharedStub() });
    }

    if (url.includes('/functions/v1/fw-signup')) {
      network.signup.push(JSON.parse(req.postData() || '{}'));
      return route.fulfill(jsonResponse({ token: QA_TOKEN, user: { id: 'isolated-qa-account', email: 'qa@example.com', displayName: 'QA User' } }));
    }

    if (url.includes('/functions/v1/fw-signin')) {
      network.signin.push(JSON.parse(req.postData() || '{}'));
      return route.fulfill(jsonResponse({ error: 'Invalid email or password.' }, 401));
    }

    if (url.includes('/functions/v1/fw-request-password-reset')) {
      network.passwordReset.push(JSON.parse(req.postData() || '{}'));
      if (network.resetFailure) return route.abort('internetdisconnected');
      if (network.resetStatus) return route.fulfill(jsonResponse({ error: 'Reset service unavailable. Try again.' }, network.resetStatus));
      return route.fulfill(jsonResponse({ ok: true }));
    }

    if (url.includes('/functions/v1/fw-create-checkout')) {
      network.checkout.push({
        auth: req.headers().authorization || '',
        body: JSON.parse(req.postData() || '{}'),
      });
      return route.fulfill(jsonResponse({ checkoutUrl: `${network.baseUrl}/checkout-qa.html` }));
    }

    if (url.includes('/functions/v1/admin-list-users')) {
      if (req.headers().authorization !== `Bearer ${ADMIN_TOKEN}`) {
        return route.fulfill(jsonResponse({ error: 'Unauthorized' }, 401));
      }
      return route.fulfill(jsonResponse({
          users: [
            { email: 'qa@example.com', displayName: 'QA User', tier: 'pro', products: ['war_room'], createdAt: '2026-05-01T00:00:00Z' },
            { email: 'free@example.com', displayName: 'Free User', tier: 'free', products: [], createdAt: '2026-05-02T00:00:00Z' },
          ],
          total: 2,
          page: 0,
          limit: 50,
      }));
    }

    if (url.includes('/functions/v1/admin-analytics-report')) {
      if (req.headers().authorization !== `Bearer ${ADMIN_TOKEN}`) {
        return route.fulfill(jsonResponse({ error: 'Unauthorized' }, 401));
      }
      return route.fulfill(jsonResponse({
          days: 7,
          since: '2026-04-26T00:00:00Z',
          report: {
            totals: { events: 120, sessions: 24, knownUsers: 9, anonymousSessions: 15, clientErrors: 2, sentryLinkedErrors: 1 },
            funnel: [
              { label: 'Landing viewed', eventName: 'landing_viewed', sessions: 24 },
              { label: 'Signup started', eventName: 'signup_started', sessions: 10 },
              { label: 'Signup succeeded', eventName: 'signup_succeeded', sessions: 7 },
            ],
            dropoffs: [{ from: 'landing_viewed', to: 'signup_started', fromSessions: 24, toSessions: 10, dropoffPct: 58.3 }],
            topModules: [{ module: 'dashboard', sessions: 7 }],
            errors: [{ source: 'react_error_boundary', errorName: 'Error', events: 2 }],
          },
      }));
    }

    if (url.includes('api.sleeper.app/v1/user/')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ user_id: 'sleeper_qa_user', username: 'bigloco', display_name: 'bigloco' }),
      });
    }

    if (url === `${network.baseUrl}/checkout-qa.html`) {
      return route.fulfill({ status: 200, contentType: 'text/html', body: '<title>Stripe QA</title><h1>Stripe QA</h1>' });
    }

    // Never mutate the shared production backend during fixture browser QA.
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method()) && !url.startsWith(network.baseUrl + '/')) return route.abort();
    if (['image', 'font', 'media'].includes(type)) return route.abort();
    return route.continue();
  });
}

async function newPage(context, failures) {
  const page = await context.newPage();
  page.on('pageerror', err => failures.push(`page error: ${err.message}`));
  return page;
}

async function assertNoHorizontalOverflow(page, label) {
  const snap = await page.evaluate(() => ({
    scrollWidth: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0),
    innerWidth: window.innerWidth,
  }));
  if (snap.scrollWidth > snap.innerWidth + 2) {
    throw new Error(`${label}: horizontal overflow ${snap.scrollWidth} > ${snap.innerWidth}`);
  }
}

async function eventNames(page) {
  return page.evaluate(() => (window.__qaAnalyticsEvents || []).map(evt => evt.event_name));
}

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

async function runCase(name, fn, failures) {
  try {
    await fn();
    process.stdout.write('.');
  } catch (err) {
    failures.push(`${name}: ${err && err.message ? err.message : err}`);
    process.stdout.write('F');
  }
}

async function assertAccountMode(page, mode) {
  const [active, other] = mode === 'signup' ? ['Signup', 'Signin'] : ['Signin', 'Signup'];
  const urlMode = new URL(page.url()).searchParams.get('mode') || 'signin';
  expect(urlMode === mode, `URL must reflect ${mode}`);
  expect(await page.locator(`#panel${active}`).isVisible() && await page.locator('form:visible').count() === 1,
    `only the ${mode} form should be visible`);
  expect(await page.locator(`#tab${other}`).isVisible() && await page.locator(`#tab${active}`).isHidden(),
    `${mode} should offer one switch to ${other}`);
  await assertNoHorizontalOverflow(page, `${mode} narrow phone`);
}

async function testLandingPreview(context, baseUrl, failures) {
  const page = await newPage(context, failures);
  // This journey verifies the local artwork. Other media stay blocked in the fixture.
  await page.route(baseUrl + '/**/*.png', route => route.continue());
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto(baseUrl + '/landing.html');
  for (const action of await page.locator('.actions > *').all()) {
    const bounds = await action.boundingBox();
    expect(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 320, 'main actions must fit in short landscape');
  }
  await page.setViewportSize({ width: 320, height: 740 });
  const demo = page.getByRole('button', { name: 'Try the demo' });
  await page.locator('.page img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  const comparison = page.getByRole('button', { name: /Enlarge sample player comparison/ });
  await comparison.click();
  const screenshot = page.locator('#comparison img');
  await screenshot.evaluate(image => image.decode());
  expect(await screenshot.isVisible() && await screenshot.evaluate(image => image.currentSrc.endsWith('player-comparison-mobile.png')),
    'the full comparison must open with the phone screenshot');
  await page.getByRole('button', { name: 'Close comparison' }).click();
  const samples = ['rankings', 'owners', 'stats', 'newspaper'];
  expect(await page.locator('#features button').count() === samples.length, 'show the four main features');
  for (const sample of samples) {
    const card = page.locator(`[data-sample="${sample}"]`);
    await card.click();
    expect(await page.locator(`#demo #${sample}`).isVisible(), `show the ${sample} example`);
    expect(await page.locator('#demo button[aria-pressed=true]').getAttribute('aria-controls') === sample,
      'the selected tab should match the feature');
    await page.keyboard.press('Escape');
    expect(await card.evaluate(button => document.activeElement === button), 'return focus to the feature');
  }
  await demo.click();
  const rows = page.locator('#rankings tbody');
  const superflex = await rows.innerText();
  await page.locator('select[name="sf"]').selectOption('1qb');
  expect(superflex && await rows.innerText() !== superflex, 'format should change sample rankings');
  await page.getByText('League settings', { exact: true }).click();
  await page.locator('select[name="kick"]').selectOption('std');
  await page.locator('select[name="kick"]').selectOption('off');
  expect(await page.locator('select[name="k"]').inputValue() === '0', 'turning off kickers should clear their slot');
  await page.getByText('Starting lineup', { exact: true }).click();
  await page.locator('select[name="qb"]').selectOption('0');
  await page.locator('select[name="position"]').selectOption('QB');
  expect(await rows.locator('td[colspan="4"]').count() === 1, 'no QB rankings when the lineup cannot start one');
  await page.getByRole('button', { name: 'Strategy', exact: true }).click();
  await page.locator('#goal').selectOption('win_now');
  expect(await page.locator('#floor').textContent() === '55/100', 'win-now demo should use the shared GM threshold');
  await page.keyboard.press('Escape');
  expect(await demo.evaluate(button => document.activeElement === button), 'demo should return keyboard focus');
  await page.getByRole('button', { name: 'Plans', exact: true }).click();
  for (const [period, amount] of [['annual', '$99.99'], ['monthly', '$9.99']]) {
    await page.locator(`[data-bill="${period}"]`).click();
    const upgrade = new URL(await page.locator('#upgrade').getAttribute('href'), page.url());
    expect(await page.locator('#amount').textContent() === amount && upgrade.searchParams.get('billing') === period,
      'plan price and upgrade route should match ' + period);
  }
  await page.getByRole('button', { name: 'Close plans' }).click();
  await page.close();
}

async function testLandingAuth(context, baseUrl, failures) {
  const page = await newPage(context, failures);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${baseUrl}/landing.html`, { waitUntil: 'domcontentloaded', timeout: 12000 });
  await assertNoHorizontalOverflow(page, 'landing narrow phone');
  await page.getByRole('link', { name: 'Start free', exact: true }).click();
  await page.waitForURL('**/login.html?mode=signup');
  await assertAccountMode(page, 'signup');
  expect(await page.locator('input:focus').count() === 0, 'direct signup must not focus an input on arrival');
  await page.locator('#tabSignin').click();
  await assertAccountMode(page, 'signin');
  await page.locator('#showPassword').click();
  expect(await page.locator('#password').getAttribute('type') === 'text', 'password visibility toggle');
  await page.locator('#tabSignup').click();
  expect(await page.locator('#password').getAttribute('type') === 'password', 'leaving sign-in must mask its password');
  await assertAccountMode(page, 'signup');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await assertAccountMode(page, 'signup');
  await page.getByLabel('Email', { exact: true }).fill('qa@example.com');
  await page.locator('#signupPassword').fill('synthetic-password-1');
  await page.locator('#displayName').fill('QA User');
  await page.locator('#btnSignup').click();
  await page.waitForURL('**/onboarding.html');
  const session = await page.evaluate(() => JSON.parse(localStorage.getItem('fw_session_v1') || 'null'));
  expect(session?.token === QA_TOKEN && session?.user?.id === 'isolated-qa-account', 'signup must persist the confirmed account identity');
  await page.locator('#step3.active').waitFor({ state: 'visible' });
  await page.close();
}

async function testSigninAndReset(context, baseUrl, network, failures) {
  const page = await newPage(context, failures);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto(`${baseUrl}/landing.html`, { waitUntil: 'domcontentloaded', timeout: 12000 });
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await page.waitForURL('**/login.html');
  await assertAccountMode(page, 'signin');
  await page.locator('#identifier').fill('isolated@example.test');
  await page.locator('#password').fill('synthetic-invalid-password');
  await page.locator('#btnSignin').click();
  await page.getByRole('status').filter({ hasText: 'Invalid email or password.' }).waitFor();
  expect(await page.locator('#btnSignin').isEnabled(), 'rejected sign-in must be retryable');
  expect(await page.evaluate(() => localStorage.getItem('fw_session_v1')) === null, 'rejected sign-in must not store a session');
  network.resetFailure = true;
  await page.locator('#btnReset').click();
  await page.getByRole('status').filter({ hasText: 'Unable to connect.' }).waitFor();
  expect(await page.locator('#btnReset').isEnabled(), 'offline reset must be retryable');
  network.resetFailure = false;
  network.resetStatus = 503;
  await page.locator('#btnReset').click();
  await page.getByRole('status').filter({ hasText: 'Reset service unavailable.' }).waitFor();
  network.resetStatus = null;
  await page.locator('#btnReset').click();
  await page.getByRole('status').filter({ hasText: 'Reset request received.' }).waitFor();
  expect(await page.locator('#btnReset').isEnabled(), 'reset request must release its busy state');

  // A gift remains addressed to its recipient even across a mode change and refresh.
  await page.evaluate(() => sessionStorage.setItem('tl-pending-invite-v1', 'stale-seat'));
  await page.goto(baseUrl + '/login.html?for=recipient');
  await page.locator('#tabSignup').click();
  await page.reload();
  await assertAccountMode(page, 'signup');
  expect(await page.locator('#btnGoogle').isVisible(), 'a previous invitation cannot hijack a gift');
  await page.locator('#tabSignin').click();
  expect(await page.locator('#identifier').inputValue() === 'recipient', 'gift recipient must survive switching forms');
  await page.close();
}

async function testOnboardingFreeFlow(context, baseUrl, failures) {
  const page = await newPage(context, failures);
  await page.addInitScript(token => {
    try {
      if (!sessionStorage.getItem('__qa_onboarding_seeded')) {
        localStorage.setItem('fw_session_v1', JSON.stringify({ token, user: { id: 'isolated-qa-account', email: 'qa@example.com', displayName: 'QA User' } }));
        localStorage.removeItem('od_profile_v1');
        sessionStorage.setItem('__qa_onboarding_seeded', '1');
      }
    } catch (err) {
      window.__qaInitError = err.message;
    }
  }, QA_TOKEN);
  await page.setViewportSize({ width: 430, height: 900 });
  await page.goto(`${baseUrl}/onboarding.html`, { waitUntil: 'domcontentloaded', timeout: 12000 });
  await page.waitForTimeout(250);
  await assertNoHorizontalOverflow(page, 'onboarding mobile step 1');
  await page.locator('#step3.active').waitFor({ state: 'attached', timeout: 4000 });
  await page.getByRole('button', { name: 'Sleeper', exact: true }).click();
  await page.locator('#sleeperUsernameInput').fill('bigloco');
  await page.locator('#sleeperBtn').click();
  await page.waitForURL('**/index.html', { waitUntil: 'commit', timeout: 15000 });
  const profile = await page.evaluate(() => JSON.parse(localStorage.getItem('od_profile_v1') || '{}'));
  const auth = await page.evaluate(() => JSON.parse(localStorage.getItem('od_auth_v1') || '{}'));
  expect(profile.onboardingComplete === true, 'onboarding did not mark profile complete');
  expect(profile.sleeperUsername === 'bigloco', 'onboarding did not persist Sleeper username');
  expect(auth.username === 'bigloco', 'onboarding did not persist legacy Sleeper auth compatibility');
  await page.close();
}

async function testCheckoutFlow(context, baseUrl, network, failures) {
  const page = await newPage(context, failures);
  await page.addInitScript(token => {
    try {
      if (!sessionStorage.getItem('__qa_checkout_seeded')) {
        localStorage.setItem('fw_session_v1', JSON.stringify({ token, user: { id: 'isolated-qa-account', email: 'qa@example.com', displayName: 'QA User' } }));
        localStorage.setItem('od_profile_v1', JSON.stringify({ tier: 'free', onboardingComplete: true }));
        sessionStorage.setItem('__qa_checkout_seeded', '1');
      }
    } catch (err) {
      window.__qaInitError = err.message;
    }
  }, QA_TOKEN);
  await page.goto(`${baseUrl}/upgrade.html`, { waitUntil: 'domcontentloaded', timeout: 12000 });
  await page.getByRole('link', { name: 'Upgrade to Dynasty HQ' }).click();
  for (let i = 0; i < 30 && !network.checkout.length; i++) await wait(100);
  const alertText = await page.locator('#alertPayment').textContent().catch(() => '');
  expect(network.checkout.length > 0, `checkout endpoint was not called; alert="${alertText || ''}" url="${page.url()}"`);
  const request = network.checkout.at(-1);
  expect(request?.auth === `Bearer ${QA_TOKEN}`, 'checkout request did not include the app session token');
  expect(request?.body?.productSlug === 'dhq' && request.body.billing === 'monthly', 'default checkout must request monthly Dynasty HQ Pro');
  expect(request?.body?.successUrl?.includes('payment=success'), 'checkout success URL missing payment=success');
  await page.close();
}

async function testAdminAnalytics(context, baseUrl, failures) {
  const page = await newPage(context, failures);
  await page.setViewportSize({ width: 1365, height: 900 });
  await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'domcontentloaded', timeout: 12000 });
  await page.locator('#secret-input').fill(QA_TOKEN);
  await page.locator('#login-btn').click();
  await page.getByText('Invalid admin secret.', { exact: true }).waitFor();
  expect(!await page.getByText('Launch Analytics', { exact: true }).isVisible(), 'ordinary members cannot open admin analytics');
  await page.locator('#secret-input').fill(ADMIN_TOKEN);
  await page.locator('#login-btn').click();
  await page.getByText('Launch Analytics', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
  await page.getByText('Landing viewed', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
  await page.getByText('dashboard', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
  await assertNoHorizontalOverflow(page, 'admin analytics');
  await page.close();
}

async function testSubscriptionGating(context, baseUrl, failures) {
  const user = 'launch-fixture', leagueId = 'qa-launch-dynasty';
  // This flow uses the real account reader. The launch-form stub omits its league identity API.
  await context.route('**/reconai-shared/supabase-client.js*', route => route.continue());
  const provider = createLeagueSkinFixture({ redraftId: 'qa-launch-redraft', dynastyId: leagueId, user });
  await context.route(/^https:\/\/api\.sleeper\.(?:app|com)\//, route => {
    const data = provider(new URL(route.request().url()));
    return data === undefined ? route.fallback() : route.fulfill(jsonResponse(data));
  });
  for (const tier of ['free', 'warroom']) {
    const page = await newPage(context, failures);
    await page.addInitScript(({ tier, user, token }) => {
      localStorage.setItem('dynastyhq_username', user);
      localStorage.setItem('od_auth_v1', JSON.stringify({ sleeperUsername: user }));
      localStorage.setItem('od_profile_v1', JSON.stringify({ tier, onboardingComplete: true }));
      localStorage.setItem('fw_session_v1', JSON.stringify({ token, user: { id: 'isolated-qa-account', email: 'qa@example.com' } }));
      localStorage.setItem('wr_tutorial_done_v1', '1');
    }, { tier, user, token: QA_TOKEN });
    const response = await page.goto(baseUrl + '/dist-preview/?dev=true&user=' + user + '#league=' + leagueId + '&tab=stats', { waitUntil: 'domcontentloaded', timeout: 45000 });
    expect(response?.ok(), 'compiled launch preview returned HTTP ' + response?.status() + ' for ' + tier);
    await page.locator('section[aria-label="Player statistics"]').waitFor({ timeout: 45000 });
    const access = await page.evaluate(() => ({
      analytics: window.canAccess('analytics-full'),
      warRoom: window.canAccess('war-room-core'),
      commissioner: window.isCommissioner(),
    }));
    expect(access.analytics && access.warRoom, tier + ' members can use analytics and War Room');
    expect(access.commissioner === false, tier + ' membership must not confer commissioner authority');
    if (tier === 'free') {
      const freePolicy = await page.evaluate(() => {
        const originalTier = window.getTier, originalProduct = window.App._productTier;
        try {
          window.getTier = () => 'free';
          delete window.App._productTier;
          return window.getTier() === 'free' && window.App._productTier === undefined
            && window.canAccess('analytics-full') && window.canAccess('war-room-core');
        } finally {
          window.getTier = originalTier;
          if (originalProduct !== undefined) window.App._productTier = originalProduct;
        }
      });
      expect(freePolicy, 'explicit free membership without a paid product must retain analytics and War Room');
    }
    await page.close();
  }
}

async function main() {
  if (!hasChrome()) {
    console.log(`SKIP launch browser QA - Chrome not found at ${CHROME}`);
    return;
  }

  let port;
  try {
    port = await findOpenPort(PORT_START);
  } catch (err) {
    if (err && ['EACCES', 'EPERM'].includes(err.code)) {
      console.log(`SKIP launch browser QA - local port binding is not permitted here (${err.code}).`);
      return;
    }
    throw err;
  }
  const server = await startStaticServer(port);
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  const failures = [];
  const network = { signup: [], signin: [], passwordReset: [], checkout: [] };
  const baseUrl = `http://127.0.0.1:${port}`;
  network.baseUrl = baseUrl;

  try {
    // Each journey has independent browser storage and explicitly intercepted mutations.
    const cases = [
      ['landing demos and pricing', (ctx) => testLandingPreview(ctx, baseUrl, failures)],
      ['arrival and signup', (ctx) => testLandingAuth(ctx, baseUrl, failures)],
      ['signin and reset recovery', (ctx) => testSigninAndReset(ctx, baseUrl, network, failures)],
      ['onboarding free flow', (ctx) => testOnboardingFreeFlow(ctx, baseUrl, failures)],
      ['existing checkout flow', (ctx) => testCheckoutFlow(ctx, baseUrl, network, failures)],
      ['admin analytics', (ctx) => testAdminAnalytics(ctx, baseUrl, failures)],
      ['capability and role separation', (ctx) => testSubscriptionGating(ctx, baseUrl, failures)],
    ];
    for (const [name, test] of cases) {
      const context = await browser.newContext();
      context.setDefaultTimeout(10000);
      await installRoutes(context, network);
      await runCase(name, () => test(context), failures);
      await context.close();
    }

  } finally {
    await browser.close();
    server.kill();
  }

  if (failures.length) {
    console.log('\nLaunch browser QA failures:');
    failures.forEach(failure => console.log(`  FAIL: ${failure}`));
    process.exit(1);
  }

  console.log('\nPASS launch browser QA - 7 flows');
}

main().catch(err => {
  console.error('Launch browser QA failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
