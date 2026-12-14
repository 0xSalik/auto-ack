'use strict';

/**
 * Builds the native window under qode and quits. This catches missing Qt
 * exports, bad layout arguments and settings-form wiring without touching the
 * real portal. Run with `npm run test:native`.
 */

const fields = require('../src/gui/fields');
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

app.startPump();

setTimeout(async () => {
  await app.controller.shutdown();
  app.stopPump();
  app.qApp.quit();

  if (failures.length) {
    console.error(`native smoke failed: ${failures.join('; ')}`);
    process.exit(1);
  } else {
    console.log(`native smoke ok: ${fields.KEYS.length} settings, 4 pages`);
    process.exit(0);
  }
}, 900);
