'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');

/**
 * Launches a persistent Chromium profile. Tries, in order:
 *   1. BROWSER_EXECUTABLE_PATH (explicit binary)
 *   2. BROWSER_CHANNEL (default: chrome, i.e. the Google Chrome you already have)
 *   3. Playwright's bundled Chromium (requires `npx playwright install chromium`)
 */
async function launch(cfg, { log }) {
  fs.mkdirSync(cfg.browser.profileDir, { recursive: true });

  const options = {
    headless: cfg.browser.headless,
    viewport: cfg.browser.viewport,
    locale: cfg.browser.locale,
    timezoneId: cfg.browser.timezone,
    args: ['--disable-blink-features=AutomationControlled'],
    ignoreDefaultArgs: ['--enable-automation'],
  };

  const candidates = [];
  if (cfg.browser.executablePath) {
    candidates.push({ executablePath: cfg.browser.executablePath, label: cfg.browser.executablePath });
  } else {
    if (cfg.browser.channel) candidates.push({ channel: cfg.browser.channel, label: `channel:${cfg.browser.channel}` });
    candidates.push({ label: 'playwright chromium' });
  }

  const errors = [];
  for (const { label, ...optionsForBrowser } of candidates) {
    try {
      const context = await chromium.launchPersistentContext(cfg.browser.profileDir, {
        ...options,
        ...optionsForBrowser,
      });
      log(`Browser: ${label}`);
      if (cfg.browser.headless) await maskHeadless(context, cfg, log);
      await restoreCookies(context, cfg, log);
      return context;
    } catch (error) {
      errors.push(`${label}: ${error.message.split('\n')[0]}`);
    }
  }

  throw new Error(
    [
      'Could not launch a browser. Tried:',
      ...errors.map((e) => `  - ${e}`),
      '',
      'Fix one of these:',
      '  - install Google Chrome, or',
      '  - "npx playwright install chromium" and set BROWSER_CHANNEL=',
      '  - or set BROWSER_EXECUTABLE_PATH to a Chromium-based browser binary',
    ].join('\n')
  );
}

/**
 * The portal rejects requests whose user agent says "HeadlessChrome" with a
 * 403. Keep the normal Chrome user agent so an already signed-in profile can
 * be used without a visible window. This runs before the first navigation.
 */
async function maskHeadless(context, cfg, log) {
  const apply = async (page) => {
    try {
      if (page.isClosed()) return;
      const ua = await page.evaluate(() => navigator.userAgent);
      if (!ua.includes('HeadlessChrome')) return;
      const session = await context.newCDPSession(page);
      await session.send('Network.setUserAgentOverride', {
        userAgent: ua.replace(/HeadlessChrome/g, 'Chrome'),
        acceptLanguage: cfg.browser.locale ? `${cfg.browser.locale},en;q=0.9` : undefined,
      });
      log('Browser: headless mode masked as a normal Chrome window');
    } catch (error) {
      log(`Browser: could not mask the headless user agent (${error.message})`);
    }
  };

  for (const page of context.pages()) await apply(page);
  context.on('page', (page) => apply(page));
}

async function restoreCookies(context, cfg, log) {
  if (!cfg.browser.persistCookies) return;
  if (!fs.existsSync(cfg.browser.cookieFile)) return;
  try {
    const cookies = JSON.parse(fs.readFileSync(cfg.browser.cookieFile, 'utf8'));
    if (!Array.isArray(cookies) || !cookies.length) return;
    const now = Math.floor(Date.now() / 1000);
    await context.addCookies(
      cookies.map((cookie) => ({
        ...cookie,
        expires: cookie.expires && cookie.expires > 0 ? cookie.expires : now + 24 * 60 * 60,
      }))
    );
    log(`Session: restored ${cookies.length} cookies`);
  } catch (error) {
    log(`Session: could not restore cookies (${error.message})`);
  }
}

async function saveCookies(context, cfg) {
  if (!cfg.browser.persistCookies) return;
  try {
    const cookies = await context.cookies();
    fs.mkdirSync(path.dirname(cfg.browser.cookieFile), { recursive: true });
    fs.writeFileSync(cfg.browser.cookieFile, JSON.stringify(cookies, null, 2));
  } catch {
    /* best effort */
  }
}

async function getPage(context) {
  const pages = context.pages().filter((p) => !p.isClosed());
  return pages[0] || (await context.newPage());
}

module.exports = { launch, getPage, saveCookies };
