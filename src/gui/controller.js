'use strict';

/**
 * Runs jobs and owns the persistent browser for the desktop app.
 *
 * The controller is UI-agnostic: it emits plain events and lets the caller
 * update whatever interface it uses. Only one job runs at a time.
 */

const fs = require('fs');
const path = require('path');

const config = require('../config');
const { launch, getPage, saveCookies } = require('../browser');
const { createLogger } = require('../log');
const runner = require('../runner');
const fields = require('./fields');
const store = require('./store');

const ACTIONS = new Set(['run', 'dry', 'list', 'verify']);

const ACTION_TITLES = {
  run: 'live run',
  dry: 'dry run',
  list: 'list',
  verify: 'verify',
};

function formatDuration(ms) {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function createController({ onEvent = () => {}, quiet = true } = {}) {
  const results = { run: null, dry: null, list: null, verify: null };
  const recent = [];

  let context = null;
  let contextCfg = null;
  let contextSignature = null;
  let browserLock = Promise.resolve();
  let job = null;
  let jobPromise = null;
  let stopping = false;
  let logger = null;
  let closed = false;

  function emit(event) {
    try {
      onEvent(event);
    } catch {
      /* a broken listener must not break a run */
    }
  }

  function record(line) {
    const entry = { at: new Date().toISOString(), line };
    recent.push(entry);
    if (recent.length > 1200) recent.shift();
    emit({ type: 'log', ...entry });
  }

  function withBrowserLock(fn) {
    const run = browserLock.then(fn, fn);
    browserLock = run.catch(() => {});
    return run;
  }

  function browserInfo() {
    let cookieAt = null;
    let cookieFile = null;
    try {
      const { values } = store.effective();
      if (values.COOKIE_FILE) {
        const absolute = path.isAbsolute(values.COOKIE_FILE)
          ? values.COOKIE_FILE
          : path.join(config.ROOT, values.COOKIE_FILE);
        cookieFile = store.displayPath(absolute);
        cookieAt = fs.statSync(absolute).mtime.toISOString();
      }
    } catch {
      /* a missing or unreadable cookie file just means no saved session */
    }
    return { open: Boolean(context), cookieFile, cookieAt };
  }

  function browserEvent() {
    emit({ type: 'browser', browser: browserInfo() });
  }

  function snapshot() {
    return {
      job,
      browser: browserInfo(),
      results,
      logs: recent.slice(-500),
    };
  }

  function signatureFor(cfg) {
    const b = cfg.browser;
    return JSON.stringify({
      headless: b.headless,
      channel: b.channel || null,
      executablePath: b.executablePath || null,
      profileDir: b.profileDir,
      viewport: b.viewport,
      locale: b.locale,
      timezone: b.timezone,
    });
  }

  async function ensureContext(cfg, log) {
    const signature = signatureFor(cfg);
    if (context && contextSignature === signature) return context;

    if (context) {
      log('Browser settings changed, restarting the browser ...');
      await saveCookies(context, contextCfg || cfg);
      const old = context;
      context = null;
      contextCfg = null;
      contextSignature = null;
      await old.close().catch(() => {});
    }

    const launched = await launch(cfg, { log });
    context = launched;
    contextCfg = cfg;
    contextSignature = signature;
    launched.on('close', () => {
      if (context === launched) {
        context = null;
        contextCfg = null;
        contextSignature = null;
        browserEvent();
      }
    });
    browserEvent();
    return context;
  }

  async function closeBrowser(cfg, log) {
    return withBrowserLock(async () => {
      if (!context) {
        browserEvent();
        return false;
      }
      const current = context;
      const currentCfg = contextCfg || cfg;
      context = null;
      contextCfg = null;
      contextSignature = null;
      await saveCookies(current, currentCfg);
      await current.close().catch(() => {});
      if (log) log('Browser closed. The saved session is kept for next time.');
      browserEvent();
      return true;
    });
  }

  function cfgFor(values) {
    try {
      return store.assertValid(values);
    } catch (error) {
      if (!error.status) error.status = 400;
      throw error;
    }
  }

  function effectiveValues() {
    return store.effective().values;
  }

  function setProgress(progress) {
    if (!job) return;
    job.progress = { ...progress, at: new Date().toISOString() };
    emit({ type: 'progress', progress: job.progress });
  }

  function publishResult(action, data) {
    results[action] = { at: new Date().toISOString(), data };
    emit({ type: 'result', action, result: results[action] });
  }

  function jobEvent() {
    emit({ type: 'job', job });
  }

  async function executeJob(cfg, jobLogger) {
    const log = (message) => jobLogger.log(message);
    let contextForJob = null;

    try {
      log(`${require('../../package.json').name} v${require('../../package.json').version} — ${
        ACTION_TITLES[job.action]
      }`);
      log(`Log file: ${path.relative(config.ROOT, jobLogger.file)}`);
      contextForJob = await withBrowserLock(() => ensureContext(cfg, log));
      setProgress({ phase: 'scan', done: 0, total: 0 });

      if (job.action === 'run' || job.action === 'dry') {
        const summary = await runner.run(cfg, {
          context: contextForJob,
          log,
          shouldStop: () => stopping,
          onProgress: setProgress,
        });
        publishResult(job.action, summary);
        if (summary.dryRun) {
          log(
            `Dry run complete: ${summary.submitted} forms filled, ${summary.failed} failed. Nothing was submitted.`
          );
        } else {
          log(
            `Finished: ${summary.submitted} submitted, ${summary.failed} failed` +
              (summary.skipped ? `, ${summary.skipped} skipped` : '') +
              ` in ${formatDuration(summary.elapsedMs)}.`
          );
        }
      } else if (job.action === 'list') {
        const listed = await runner.list(cfg, {
          context: contextForJob,
          log,
          shouldStop: () => stopping,
        });
        publishResult('list', listed);
        log(`Scan complete: ${listed.total} pending topic${listed.total === 1 ? '' : 's'}.`);
      } else {
        const verified = await runner.verify(cfg, {
          context: contextForJob,
          log,
          shouldStop: () => stopping,
        });
        publishResult('verify', verified);
        log(
          verified.total === 0
            ? 'Everything is acknowledged.'
            : `Scan complete: ${verified.total} pending acknowledgment${verified.total === 1 ? '' : 's'}.`
        );
      }

      job.status = stopping ? 'stopped' : 'done';
      if (job.status === 'stopped') log('Stopped. Re-running later is safe — acknowledged topics are skipped.');
    } catch (error) {
      job.status = stopping ? 'stopped' : 'error';
      job.error = error.message;
      log(`ERROR: ${error.message}`);
      if (stopping) log('Stopped.');
    } finally {
      job.finishedAt = new Date().toISOString();
      setProgress({
        phase: 'done',
        done: job.progress ? job.progress.done || 0 : 0,
        total: job.progress ? job.progress.total || 0 : 0,
      });

      if (contextForJob) {
        try {
          await saveCookies(contextForJob, cfg);
        } catch {
          /* best effort */
        }
      }

      stopping = false;
      logger = null;
      jobPromise = null;

      try {
        await jobLogger.close();
      } catch {
        /* best effort */
      }

      jobEvent();
      browserEvent();
    }
  }

  function start(action, values = effectiveValues()) {
    if (closed) throw new Error('The application is shutting down.');
    if (!ACTIONS.has(action)) throw new Error(`Unknown action "${action}".`);
    if (job && job.status === 'running') {
      throw Object.assign(new Error('A job is already running. Stop it first.'), { status: 409 });
    }

    const merged = { ...effectiveValues(), ...values };
    if (action === 'run') merged.DRY_RUN = 'false';
    if (action === 'dry') merged.DRY_RUN = 'true';
    merged.ASSUME_YES = 'true';

    const cfg = cfgFor(merged);
    const newLogger = createLogger(cfg, action === 'dry' ? 'dry-run' : action, {
      quiet,
      sink: record,
    });

    recent.length = 0;
    emit({ type: 'reset' });

    job = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      action,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      progress: { phase: 'starting', done: 0, total: 0 },
    };
    stopping = false;
    logger = newLogger;

    jobEvent();
    browserEvent();

    jobPromise = executeJob(cfg, newLogger);
    return job;
  }

  function stop() {
    if (!job || job.status !== 'running') return false;
    stopping = true;
    if (logger) logger.log('Stop requested. Finishing the current step first ...');
    return true;
  }

  async function openBrowser(values = effectiveValues()) {
    if (job && job.status === 'running') {
      throw new Error('A job is running. Wait for it to finish.');
    }
    const merged = { ...effectiveValues(), ...values, HEADLESS: 'false' };
    const cfg = cfgFor(merged);

    return withBrowserLock(async () => {
      const previousContext = context;
      const previousSignature = contextSignature;
      const log = (message) => {
        const line = `[${new Date().toLocaleTimeString('en-GB')}] ${message}`;
        record(line);
        if (!quiet) console.log(line);
      };

      await ensureContext(cfg, log);
      const launched = !previousContext || previousSignature !== contextSignature;
      const page = await getPage(context);
      await page.bringToFront().catch(() => {});
      if (launched || !page.url() || page.url() === 'about:blank') {
        try {
          await page.goto(cfg.portal.startUrl, {
            waitUntil: 'domcontentloaded',
            timeout: cfg.pacing.navTimeout,
          });
          log('Browser ready. Sign in if the portal asks you to.');
        } catch (error) {
          log(`Could not open the portal: ${error.message}`);
        }
      }
      browserEvent();
      return browserInfo();
    });
  }

  async function closeBrowserAction(values = effectiveValues()) {
    if (job && job.status === 'running') {
      throw new Error('A job is running. Wait for it to finish.');
    }
    const cfg = cfgFor({ ...effectiveValues(), ...values });
    await closeBrowser(cfg, (message) => {
      const line = `[${new Date().toLocaleTimeString('en-GB')}] ${message}`;
      record(line);
      if (!quiet) console.log(line);
    });
    return browserInfo();
  }

  function refreshBrowserInfo() {
    browserEvent();
    return browserInfo();
  }

  async function shutdown() {
    if (closed) return;
    closed = true;
    stopping = true;

    await withBrowserLock(async () => {
      if (context) {
        const current = context;
        const currentCfg = contextCfg;
        context = null;
        contextCfg = null;
        contextSignature = null;
        if (currentCfg) await saveCookies(current, currentCfg).catch(() => {});
        await current.close().catch(() => {});
      }
    }).catch(() => {});

    if (jobPromise) {
      await Promise.race([
        jobPromise.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 10000)),
      ]);
    }

    if (logger) {
      const current = logger;
      logger = null;
      await current.close().catch(() => {});
    }
  }

  return {
    start,
    stop,
    openBrowser,
    closeBrowser: closeBrowserAction,
    refreshBrowserInfo,
    shutdown,
    snapshot,
    effectiveValues,
    get job() {
      return job;
    },
  };
}

module.exports = { createController, ACTIONS };
