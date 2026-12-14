'use strict';

/**
 * End-to-end test against the mock portal:
 *   1. `list` must report the pending topics without submitting anything
 *   2. `run --yes` must acknowledge all of them with the expected durations
 *
 * Run with: npm test
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { startMock } = require('./mock-portal');

const ROOT = path.resolve(__dirname, '..');
const CLI = path.join(ROOT, 'src', 'index.js');

function runCli(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), 120000);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

(async () => {
  const mock = await startMock();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-ack-test-'));

  const env = {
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
    ASSUME_YES: 'true',
    RATING: '5',
    COMMENTS: 'good',
  };

  try {
    console.log('1/3 list');
    const list = await runCli(['list', '--json'], env);
    assert.strictEqual(list.code, 0, list.stderr || list.stdout);
    const listed = JSON.parse(list.stdout.slice(list.stdout.indexOf('{')));
    assert.strictEqual(listed.total, 4, 'list should see 4 pending topics');
    assert.deepStrictEqual(
      listed.courses.flatMap((c) => c.topics.map((t) => t.duration)).sort((a, b) => a - b),
      [50, 60, 100, 120],
      'list should compute theory 60/50 and lab 120/100'
    );
    assert.strictEqual(mock.saved().length, 0, 'list must not submit anything');
    console.log('   ok');

    console.log('2/3 run');
    const run = await runCli(['run', '--yes'], env);
    assert.strictEqual(run.code, 0, run.stderr || run.stdout);
    console.log('   ok');

    console.log('3/3 assertions');
    const saved = mock.saved();
    assert.strictEqual(saved.length, 4, 'four acknowledgements expected');
    assert.deepStrictEqual(mock.pending(), { 1001: 0, 1002: 0 }, 'nothing should be left pending');

    const byTopic = Object.fromEntries(saved.map((entry) => [entry.topicId, entry]));
    assert.strictEqual(byTopic.t1.duration, '60', 'theory lecture before Nov 1 -> 60');
    assert.strictEqual(byTopic.t2.duration, '50', 'theory lecture after Nov 1 -> 50');
    assert.strictEqual(byTopic.l1.duration, '120', 'lab before Nov 1 -> 120');
    assert.strictEqual(byTopic.l2.duration, '100', 'lab after Nov 1 -> 100');

    for (const entry of saved) {
      assert.strictEqual(entry.rating, '5', 'rating should be 5');
      assert.strictEqual(entry.comments, 'good', 'comment should be "good"');
      assert.strictEqual(entry.delivered, 'rdYes', 'topic should be marked delivered');
    }
    console.log('   ok');
    console.log('\nPASS');
  } finally {
    await mock.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error('\nFAIL:', error.message);
  process.exit(1);
});
