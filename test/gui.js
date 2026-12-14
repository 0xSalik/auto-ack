'use strict';

/**
 * GUI end-to-end test against the mock portal:
 *   1. every static asset and API endpoint responds
 *   2. all 45 settings are exposed and saved back to the .env file
 *   3. scan / verify / dry run / live run work through the real browser UI
 *   4. the confirmation dialog, one-job lock and input validation hold
 *
 * Run with: npm run test:gui (or as part of npm test)
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fields = require('../src/gui/fields');
const config = require('../src/config');
const { startMock } = require('./mock-portal');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  let body = null;
  try {
    body = await response.json();
  } catch {
    /* not JSON */
  }
  return { response, body };
}

function postJson(url, body, headers = {}) {
  return fetchJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

async function waitForJob(app, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const { body } = await fetchJson(`${app.url}/api/state`);
    if (body && body.job && body.job.status !== 'running') return body.job;
    await sleep(100);
  }
  throw new Error('The job did not finish in time.');
}

async function launchUiBrowser() {
  const { chromium } = require('playwright-core');
  const errors = [];
  for (const options of [{ channel: 'chrome' }, {}]) {
    try {
      return await chromium.launch({ ...options, headless: true });
    } catch (error) {
      errors.push(`${options.channel || 'playwright chromium'}: ${error.message.split('\n')[0]}`);
    }
  }
  throw new Error(`Could not launch a browser for the GUI test:\n  ${errors.join('\n  ')}`);
}

(async () => {
  const mock = await startMock();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-ack-gui-test-'));
  const envPath = path.join(tmp, '.env');
  const previous = {};
  for (const key of fields.KEYS) {
    previous[key] = process.env[key];
    delete process.env[key];
  }
  const previousGuiFile = process.env.GUI_ENV_FILE;
  process.env.GUI_ENV_FILE = envPath;

  let app = null;
  let browser = null;

  try {
    const seed = {};
    for (const key of fields.KEYS) seed[key] = String(config.DEFAULTS[key] ?? '');
    Object.assign(seed, {
      PORTAL_BASE_URL: `http://127.0.0.1:${mock.port}`,
      ACK_PAGE_PATH: '/',
      PROFILE_DIR: path.join(tmp, 'profile'),
      COOKIE_FILE: path.join(tmp, 'cookies.json'),
      STATE_FILE: path.join(tmp, 'state.json'),
      LOG_DIR: path.join(tmp, 'logs'),
      HEADLESS: 'true',
      PERSIST_COOKIES: 'false',
      DELAY_MIN_MS: '0',
      DELAY_MAX_MS: '0',
      COURSE_PAUSE_MIN_MS: '0',
      COURSE_PAUSE_MAX_MS: '0',
      RETRY_BACKOFF_MS: '50',
      POSTBACK_TIMEOUT_MS: '20000',
      SESSION: 'AUTUMN-2026',
      RATING: '5',
      COMMENTS: 'good',
    });

    const store = require('../src/gui/store');
    store.save(seed, envPath);
    const { start } = require('../src/gui/server');
    app = await start({ port: 0, quiet: true });

    console.log('1/5 static assets and API');
    for (const [asset, type] of [
      ['/app.js', 'text/javascript'],
      ['/style.css', 'text/css'],
    ]) {
      const response = await fetch(app.url + asset);
      assert.strictEqual(response.status, 200, asset);
      assert.ok(response.headers.get('content-type').startsWith(type), `${asset} type`);
    }
    const index = await fetch(app.url + '/');
    assert.strictEqual(index.status, 200);
    assert.ok(index.headers.get('content-security-policy').includes("default-src 'self'"));
    const html = await index.text();
    assert.ok(html.includes('id="settings-form"'));
    assert.ok(html.includes('data-view="settings"'));

    const settings = (await fetchJson(`${app.url}/api/settings`)).body;
    assert.strictEqual(settings.groups.length, 9, 'nine settings groups');
    assert.strictEqual(
      settings.groups.reduce((total, group) => total + group.fields.length, 0),
      45,
      'all 45 settings are exposed'
    );
    assert.strictEqual(settings.invalid, null, 'defaults should validate');
    assert.strictEqual(settings.shellOverrides.length, 0, 'no shell overrides in the test');
    assert.strictEqual(settings.values.RATING, '5');

    const initial = (await fetchJson(`${app.url}/api/state`)).body;
    assert.strictEqual(initial.job, null);
    assert.strictEqual(initial.browser.open, false);
    assert.strictEqual(initial.results.run, null);
    console.log('   ok');

    console.log('2/5 validation and local-only guards');
    const invalid = await postJson(`${app.url}/api/settings`, {
      values: { ...settings.values, LAB_PATTERN: '[' },
    });
    assert.strictEqual(invalid.response.status, 400);
    assert.match(invalid.body.error, /regular expression/);
    assert.match(fs.readFileSync(envPath, 'utf8'), /^RATING=5$/m, 'rejected values must not be saved');

    const unknown = await postJson(`${app.url}/api/jobs`, { action: 'nope', values: settings.values });
    assert.strictEqual(unknown.response.status, 400);
    assert.match(unknown.body.error, /Unknown action/);

    const crossOrigin = await postJson(
      `${app.url}/api/jobs`,
      { action: 'list', values: settings.values },
      { origin: 'http://evil.example' }
    );
    assert.strictEqual(crossOrigin.response.status, 403);

    const noStop = await postJson(`${app.url}/api/stop`, {});
    assert.strictEqual(noStop.response.status, 409);
    console.log('   ok');

    console.log('3/5 settings page');
    browser = await launchUiBrowser();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
    });

    await page.goto(app.url, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#run-facts dt');
    assert.strictEqual(await page.textContent('#browser-label'), 'Browser closed');

    await page.click('.nav-item[data-view="settings"]');
    await page.waitForSelector('#settings-form details');
    assert.strictEqual(await page.locator('#settings-form [data-setting]').count(), 45);
    assert.strictEqual(await page.locator('#settings-form details').count(), 9);
    assert.strictEqual(await page.isDisabled('#save-settings'), true);
    assert.strictEqual(await page.textContent('#settings-status'), 'No unsaved changes');

    await page.selectOption('#set-RATING', '4');
    assert.strictEqual(await page.textContent('#settings-status'), 'Unsaved changes');
    await page.click('#save-settings');
    await page.waitForFunction(
      () => document.querySelector('#settings-status').textContent === 'No unsaved changes',
      { timeout: 20000 }
    );

    const envText = fs.readFileSync(envPath, 'utf8');
    assert.match(envText, /^RATING=4$/m, '.env should contain the saved rating');
    assert.ok(envText.includes('# ─── Portal'), '.env comments should be preserved');

    const savedSettings = (await fetchJson(`${app.url}/api/settings`)).body;
    assert.strictEqual(savedSettings.values.RATING, '4', 'saved values should be read back');
    assert.strictEqual(await page.textContent('#settings-status'), 'No unsaved changes');
    console.log('   ok');

    console.log('4/5 scan, verify and dry run');
    await page.click('.nav-item[data-view="topics"]');
    await page.click('#scan-topics');
    await page.waitForSelector('#topics-result .course', { timeout: 90000 });
    assert.strictEqual(await page.locator('#topics-result .course').count(), 2);
    assert.strictEqual(await page.locator('#topics-result tbody tr').count(), 4);
    assert.ok((await page.textContent('#topics-meta')).includes('4 pending'));
    assert.strictEqual(mock.saved().length, 0, 'scan must not submit anything');

    await page.click('.nav-item[data-view="verify"]');
    await page.click('#run-verify');
    await page.waitForSelector('#verify-result table', { timeout: 90000 });
    assert.strictEqual(await page.locator('#verify-result tbody tr').count(), 2);
    assert.ok((await page.textContent('#verify-result tfoot')).includes('4'));

    await page.click('.nav-item[data-view="run"]');
    await page.click('#start-dry');
    await page.waitForFunction(
      () => {
        const result = document.querySelector('#run-result');
        return result && !result.hidden && /Dry run complete/.test(result.textContent);
      },
      { timeout: 90000 }
    );
    assert.strictEqual(mock.saved().length, 0, 'dry run must not submit anything');
    console.log('   ok');

    console.log('5/5 live run and the one-job lock');
    await page.click('#start-run');
    await page.waitForSelector('#confirm-dialog[open]');
    assert.match(await page.textContent('#confirm-body'), /submit acknowledgements/);
    await page.click('#confirm-yes');
    await page.waitForFunction(
      () => {
        const result = document.querySelector('#run-result');
        return result && !result.hidden && /Live run complete/.test(result.textContent);
      },
      { timeout: 90000 }
    );
    await page.waitForFunction(
      () => document.querySelector('#activity-status').textContent.startsWith('Finished'),
      { timeout: 20000 }
    );

    const saved = mock.saved();
    assert.strictEqual(saved.length, 4, 'four acknowledgements expected');
    assert.deepStrictEqual(mock.pending(), { 1001: 0, 1002: 0 });
    assert.deepStrictEqual(
      saved.map((entry) => entry.duration).sort((a, b) => a - b),
      ['50', '60', '100', '120'],
      'theory 60/50 and lab 120/100'
    );
    for (const entry of saved) {
      assert.strictEqual(entry.rating, '4', 'the saved rating should be used');
      assert.strictEqual(entry.comments, 'good');
      assert.strictEqual(entry.delivered, 'rdYes');
    }

    const values = (await fetchJson(`${app.url}/api/settings`)).body.values;
    const first = await postJson(`${app.url}/api/jobs`, { action: 'list', values });
    assert.strictEqual(first.response.status, 202);
    const second = await postJson(`${app.url}/api/jobs`, { action: 'verify', values });
    assert.strictEqual(second.response.status, 409);
    assert.match(second.body.error, /already running/);

    const finished = await waitForJob(app);
    assert.strictEqual(finished.action, 'list');
    assert.strictEqual(finished.status, 'done');

    assert.deepStrictEqual(pageErrors, [], 'the page should not log errors');
    console.log('   ok');
    console.log('\nPASS');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (app) await app.close();
    await mock.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    for (const key of fields.KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    if (previousGuiFile === undefined) delete process.env.GUI_ENV_FILE;
    else process.env.GUI_ENV_FILE = previousGuiFile;
  }
})().catch((error) => {
  console.error('\nFAIL:', error.message);
  process.exit(1);
});
