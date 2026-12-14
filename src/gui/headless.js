'use strict';

/**
 * Automatically hides the browser once a session exists.
 *
 * Signing in needs a visible window, so HEADLESS starts off. After the first
 * successful sign-in the app stores the session cookie; from then on a browser
 * window would only get in the way. An explicit HEADLESS choice (shell or
 * .env) always wins, and unsaved Settings edits are never overwritten.
 */

const store = require('./store');

function enableIfReady({ browser = {}, dirty = false } = {}) {
  if (store.isConfigured('HEADLESS')) return false;
  if (!browser.cookieAt) return false;
  if (dirty) return false;

  store.save({ HEADLESS: 'true' });
  return true;
}

module.exports = { enableIfReady };
