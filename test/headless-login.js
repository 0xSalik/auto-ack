'use strict';

/**
 * A headless run cannot ask the user to sign in, so it must fail immediately
 * with instructions instead of waiting out LOGIN_TIMEOUT_MS. A blocked or
 * broken page (for example a 403) must not be mistaken for a login screen.
 */

const assert = require('assert');

const { Portal } = require('../src/portal');

function fakePage(url, found = []) {
  return {
    url: () => url,
    waitForSelector: async (selector) => {
      if (found.includes(selector)) return {};
      throw new Error(`timeout waiting for ${selector}`);
    },
  };
}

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

  const cfg = {
    browser: { headless: true, loginTimeout: 600000 },
    selectors: { course: '#course' },
  };
  const log = { log: () => {} };
  const formUrl = 'https://studentservice.iust.ac.in/Services/ls-acknowledge-lecture-plan';

  assert.strictEqual(
    await new Portal(fakePage(formUrl), cfg, log).isLoginPage(),
    false,
    'a 403 or broken page is not a login page'
  );
  assert.strictEqual(
    await new Portal(fakePage(formUrl, ['input[type="password"]']), cfg, log).isLoginPage(),
    true,
    'a page with a password field is a login page'
  );
  assert.strictEqual(
    await new Portal(
      fakePage('https://studentservice.iust.ac.in/Account/Login?ReturnUrl=%2FServices'),
      cfg,
      log
    ).isLoginPage(),
    true,
    'the login URL is a login page without probing the DOM'
  );

  console.log('headless login guard ok');
})().catch((error) => {
  console.error(`\nFAIL: ${error.message}`);
  process.exit(1);
});
