'use strict';

/**
 * A headless run cannot ask the user to sign in, so it must fail immediately
 * with instructions instead of waiting out LOGIN_TIMEOUT_MS.
 */

const assert = require('assert');

const { Portal } = require('../src/portal');

(async () => {
  const portal = new Portal(
    { url: () => 'https://studentservice.iust.ac.in/Account/Login' },
    { browser: { headless: true, loginTimeout: 600000 }, selectors: {} },
    { log: () => {} }
  );

  await assert.rejects(
    () => portal.waitForLogin(),
    /Login required, but HEADLESS is enabled/,
    'headless login should fail fast'
  );

  console.log('headless login guard ok');
})().catch((error) => {
  console.error(`\nFAIL: ${error.message}`);
  process.exit(1);
});
