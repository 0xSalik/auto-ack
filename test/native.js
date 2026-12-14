'use strict';

/**
 * Native GUI integration test against the mock portal.
 *
 * Builds the real Qt window under qode, then drives it through scan, verify,
 * dry run, live run, settings save and the one-job lock. Run with
 * `npm run test:native` (needs a desktop session).
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fields = require('../src/gui/fields');
const config = require('../src/config');
const store = require('../src/gui/store');
const { startMock } = require('./mock-portal');

const { start } = require('../src/gui/app');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForJob(app, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const job = app.controller.job;
    if (job && job.status !== 'running') return job;
    await sleep(100);
  }
  throw new Error('The job did not finish in time.');
}

async function clickAndWait(app, button) {
  button.click();
  return waitForJob(app);
}

(async () => {
  const mock = await startMock();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-ack-native-test-'));

  for (const key of fields.KEYS) delete process.env[key];
  process.env.GUI_ENV_FILE = path.join(tmp, '.env');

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
  store.save(seed, process.env.GUI_ENV_FILE);

  const app = start();
  app.startPump();

  try {
    console.log('1/4 window and settings form');
    assert.strictEqual(app.win.isVisible(), true, 'window should be visible');
    assert.strictEqual(app.pages.settings.entries.size, fields.KEYS.length, 'every setting is exposed');
    assert.strictEqual(app.controller.job, null);
    console.log('   ok');

    console.log('2/4 scan, verify and dry run');
    const listJob = await clickAndWait(app, app.pages.topics.scanButton);
    assert.strictEqual(listJob.status, 'done', `scan finished: ${listJob.error || ''}`);
    assert.strictEqual(app.controller.snapshot().results.list.data.total, 4);
    assert.strictEqual(mock.saved().length, 0, 'scan must not submit anything');

    const verifyJob = await clickAndWait(app, app.pages.verify.verifyButton);
    assert.strictEqual(verifyJob.status, 'done', `verify finished: ${verifyJob.error || ''}`);
    assert.strictEqual(app.controller.snapshot().results.verify.data.total, 4);

    const dryJob = await clickAndWait(app, app.pages.run.dryButton);
    const dryData = app.controller.snapshot().results.dry.data;
    assert.strictEqual(dryJob.status, 'done', `dry run finished: ${dryJob.error || ''}`);
    assert.strictEqual(dryData.dryRun, true);
    assert.strictEqual(dryData.submitted, 4);
    assert.strictEqual(dryData.perCourse.length, 2, 'dry run reports each course');
    assert.strictEqual(
      dryData.perCourse.reduce((count, course) => count + course.submitted, 0),
      4,
      'dry run per-course counts add up'
    );
    assert.strictEqual(mock.saved().length, 0, 'dry run must not submit anything');
    console.log('   ok');

    console.log('3/4 live run and the one-job lock');
    const liveJob = await (async () => {
      app.controller.start('run');
      return waitForJob(app);
    })();
    assert.strictEqual(liveJob.status, 'done', `live run finished: ${liveJob.error || ''}`);
    assert.strictEqual(mock.saved().length, 4, 'four acknowledgements expected');
    assert.deepStrictEqual(mock.pending(), { 1001: 0, 1002: 0 });

    app.controller.start('list');
    assert.throws(() => app.controller.start('verify'), /already running/);
    const lockJob = await waitForJob(app);
    assert.strictEqual(lockJob.status, 'done');
    console.log('   ok');

    console.log('4/4 saving settings');
    const rating = app.pages.settings.entries.get('RATING');
    rating.write('4');
    app.pages.settings.save();
    assert.match(fs.readFileSync(process.env.GUI_ENV_FILE, 'utf8'), /^RATING=4$/m);
    assert.strictEqual(store.effective().values.RATING, '4');

    const pattern = app.pages.settings.entries.get('LAB_PATTERN');
    pattern.write('[');
    app.pages.settings.save();
    assert.match(fs.readFileSync(process.env.GUI_ENV_FILE, 'utf8'), /^RATING=4$/m);
    assert.match(fs.readFileSync(process.env.GUI_ENV_FILE, 'utf8'), /^LAB_PATTERN=/m, 'invalid values are not saved');
    console.log('   ok');

    console.log('\nPASS');
  } finally {
    await app.controller.shutdown().catch(() => {});
    await mock.close().catch(() => {});
    app.stopPump();
    app.qApp.quit();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  process.exit(0);
})().catch((error) => {
  console.error(`\nFAIL: ${error.message}`);
  process.exit(1);
});
