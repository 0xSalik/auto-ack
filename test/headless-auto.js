'use strict';

/**
 * The app starts with a visible browser (signing in needs one) and switches to
 * headless after the first saved session. An explicit HEADLESS choice and
 * unsaved Settings edits must win.
 *
 * Run with: node test/headless-auto.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fields = require('../src/gui/fields');
const store = require('../src/gui/store');
const headless = require('../src/gui/headless');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-ack-headless-'));
const envFile = path.join(tmp, '.env');
const cookieFile = path.join(tmp, 'cookies.json');

const previousEnvFile = process.env.GUI_ENV_FILE;
const previousValues = {};
for (const key of fields.KEYS) {
  previousValues[key] = process.env[key];
  delete process.env[key];
}
process.env.GUI_ENV_FILE = envFile;

function writeEnv(extra = '') {
  fs.writeFileSync(envFile, `COOKIE_FILE=${cookieFile}\n${extra}`);
}

function restore() {
  for (const key of fields.KEYS) {
    if (previousValues[key] === undefined) delete process.env[key];
    else process.env[key] = previousValues[key];
  }
  if (previousEnvFile === undefined) delete process.env.GUI_ENV_FILE;
  else process.env.GUI_ENV_FILE = previousEnvFile;
  fs.rmSync(tmp, { recursive: true, force: true });
}

try {
  const session = { cookieAt: new Date().toISOString() };

  // No saved session yet: keep the visible window so the user can sign in.
  writeEnv();
  assert.strictEqual(headless.enableIfReady({}), false, 'no session must stay visible');
  assert.strictEqual(headless.enableIfReady({ browser: {} }), false, 'missing cookie timestamp must stay visible');
  assert.strictEqual(store.effective().values.HEADLESS, 'false');

  // A saved session lets the app hide the window from then on.
  fs.writeFileSync(cookieFile, '[]');
  assert.strictEqual(headless.enableIfReady({ browser: session }), true, 'saved session should enable headless');
  assert.strictEqual(store.effective().values.HEADLESS, 'true');
  assert.match(fs.readFileSync(envFile, 'utf8'), /^HEADLESS=true$/m, 'the choice should persist in .env');

  // Unsaved Settings edits are not overwritten.
  writeEnv('HEADLESS=false\n');
  assert.strictEqual(
    headless.enableIfReady({ browser: session, dirty: true }),
    false,
    'unsaved edits must win'
  );
  assert.strictEqual(store.effective().values.HEADLESS, 'false');

  // An explicit value in the file is a user choice, even when it is "visible".
  assert.strictEqual(headless.enableIfReady({ browser: session }), false, 'explicit HEADLESS must win');
  assert.strictEqual(store.effective().values.HEADLESS, 'false');

  // A shell override is a user choice too.
  writeEnv();
  process.env.HEADLESS = 'false';
  assert.strictEqual(headless.enableIfReady({ browser: session }), false, 'shell override must win');
  assert.strictEqual(store.effective().values.HEADLESS, 'false');
  delete process.env.HEADLESS;

  console.log('headless auto-switch ok');
} catch (error) {
  restore();
  console.error(`\nFAIL: ${error.message}`);
  process.exit(1);
}

restore();
