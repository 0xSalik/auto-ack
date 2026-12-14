'use strict';

/**
 * Builds the native window under qode and quits. This catches missing Qt
 * exports, bad layout arguments and settings-form wiring without touching the
 * real portal. Run with `npm run test:native`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

const fields = require('../src/gui/fields');
const store = require('../src/gui/store');

// Keep the test away from the real .env and cookie file.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-ack-smoke-'));
const cookieFile = path.join(tmp, 'cookies.json');
fs.writeFileSync(cookieFile, '[]');
for (const key of fields.KEYS) delete process.env[key];
process.env.GUI_ENV_FILE = path.join(tmp, '.env');
fs.writeFileSync(process.env.GUI_ENV_FILE, `COOKIE_FILE=${cookieFile}\n`);

const { start } = require('../src/gui/app');

const app = start();
const failures = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

check(app.win.isVisible(), 'main window is visible');
check(app.pages.run.page, 'run page exists');
check(app.pages.topics.page, 'topics page exists');
check(app.pages.verify.page, 'verify page exists');
check(app.pages.settings.page, 'settings page exists');
check(
  app.pages.settings.entries.size === fields.KEYS.length,
  `settings form has ${fields.KEYS.length} fields (found ${app.pages.settings.entries.size})`
);
check(
  store.effective().values.HEADLESS === 'true',
  'headless switches on after a saved session'
);
check(
  /^HEADLESS=true$/m.test(fs.readFileSync(process.env.GUI_ENV_FILE, 'utf8')),
  'the headless choice is saved'
);

app.startPump();

setTimeout(async () => {
  await app.controller.shutdown();
  app.stopPump();
  app.qApp.quit();
  fs.rmSync(tmp, { recursive: true, force: true });

  if (failures.length) {
    console.error(`native smoke failed: ${failures.join('; ')}`);
    process.exit(1);
  } else {
    console.log(`native smoke ok: ${fields.KEYS.length} settings, 4 pages`);
    process.exit(0);
  }
}, 900);
