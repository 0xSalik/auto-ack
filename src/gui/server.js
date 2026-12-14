'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const config = require('../config');
const { launch, getPage, saveCookies } = require('../browser');
const { createLogger } = require('../log');
const runner = require('../runner');
const fields = require('./fields');
const store = require('./store');

const pkg = require('../../package.json');

const PUBLIC_DIR = path.join(__dirname, 'public');
const STATIC = {
  '/': 'index.html',
  '/index.html': 'index.html',
  '/app.js': 'app.js',
  '/style.css': 'style.css',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};

const ACTIONS = new Set(['run', 'dry', 'list', 'verify']);

function formatDuration(ms) {
  const total = Math.round(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(data),
  });
  res.end(data);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      body += chunk;
      if (body.length > 1024 * 1024) tooLarge = true;
    });
    req.on('end', () => {
      if (tooLarge) return reject(Object.assign(new Error('Request body is too large.'), { status: 413 }));
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(Object.assign(new Error('Request body is not valid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function start(options = {}) {
  const host = options.host || process.env.GUI_HOST || '127.0.0.1';
  const port = options.port !== undefined ? options.port : Number(process.env.GUI_PORT || 4317);
  const quiet = Boolean(options.quiet);
  const localOnly = ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host);

  const subscribers = new Set();
  const recent = [];
  const results = { run: null, dry: null, list: null, verify: null };

  let context = null;
  let contextCfg = null;
  let contextSignature = null;
  let browserLock = Promise.resolve();
  let job = null;
  let jobPromise = null;
  let stopping = false;
  let logger = null;
  let closed = false;

  function withBrowserLock(fn) {
    const run = browserLock.then(fn, fn);
    browserLock = run.catch(() => {});
    return run;
  }

  function emit(event) {
    const payload = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
    for (const client of [...subscribers]) {
      try {
        client.res.write(payload);
      } catch {
        subscribers.delete(client);
      }
    }
  }

  function record(line) {
    const entry = { at: new Date().toISOString(), line };
    recent.push(entry);
    if (recent.length > 1200) recent.shift();
    emit({ type: 'log', ...entry });
  }

  function browserLog(message) {
    const line = `[${new Date().toLocaleTimeString('en-GB')}] ${message}`;
    record(line);
    if (!quiet) console.log(line);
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

  function jobEvent() {
    emit({ type: 'job', job });
  }

  function snapshot() {
    return {
      version: pkg.version,
      job,
      browser: browserInfo(),
      results,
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

  function setProgress(progress) {
    if (!job) return;
    job.progress = { ...progress, at: new Date().toISOString() };
    emit({ type: 'progress', progress: job.progress });
  }

  function publishResult(action, data) {
    results[action] = { at: new Date().toISOString(), data };
    emit({ type: 'result', action, result: results[action] });
  }

  async function runJob(cfg, jobLogger) {
    const log = (message) => jobLogger.log(message);
    let contextForJob = null;

    try {
      log(`${pkg.name} v${pkg.version} — ${job.action === 'dry' ? 'dry run' : job.action}`);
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
          log(`Dry run complete: ${summary.submitted} forms filled, ${summary.failed} failed. Nothing was submitted.`);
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
      setProgress({ phase: 'done', done: job.progress ? job.progress.done || 0 : 0, total: job.progress ? job.progress.total || 0 : 0 });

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

  function startJob(action, cfg) {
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

    jobPromise = runJob(cfg, newLogger);
    return job;
  }

  function pickBodyValues(body) {
    return body && body.values !== undefined ? pickValues(body.values) : {};
  }

  function mergedValues(bodyValues) {
    return { ...store.effective().values, ...bodyValues };
  }

  function pickValues(input) {
    try {
      return store.pick(input);
    } catch (error) {
      if (!error.status) error.status = 400;
      throw error;
    }
  }

  function cfgFor(values) {
    try {
      return store.assertValid(values);
    } catch (error) {
      if (!error.status) error.status = 400;
      throw error;
    }
  }

  function assertOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) return;
    try {
      if (new URL(origin).host !== req.headers.host) {
        throw Object.assign(new Error('Cross-origin requests are not allowed.'), { status: 403 });
      }
    } catch (error) {
      if (error.status) throw error;
      throw Object.assign(new Error('Invalid Origin header.'), { status: 403 });
    }
  }

  async function handleApi(req, res, url) {
    if (localOnly) {
      const host = (req.headers.host || '').toLowerCase();
      if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host)) {
        return sendJson(res, 403, { error: 'This server only accepts local requests.' });
      }
    }
    assertOrigin(req);

    const method = req.method || 'GET';

    if (url.pathname === '/api/state' && method === 'GET') {
      return sendJson(res, 200, { ...snapshot(), logs: recent.slice(-500) });
    }

    if (url.pathname === '/api/events' && method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write('retry: 3000\n\n');
      const client = { res };
      subscribers.add(client);
      emitTo(res, {
        type: 'hello',
        state: snapshot(),
        logs: recent.slice(-500),
      });

      const heartbeat = setInterval(() => {
        try {
          res.write(': ping\n\n');
        } catch {
          clearInterval(heartbeat);
          subscribers.delete(client);
        }
      }, 20000);
      heartbeat.unref();

      req.on('close', () => {
        clearInterval(heartbeat);
        subscribers.delete(client);
      });
      return undefined;
    }

    if (url.pathname === '/api/settings' && method === 'GET') {
      const { values, defaults, shellOverrides } = store.effective();
      const groups = fields.GROUPS.map((group) => ({
        ...group,
        fields: group.fields.map((field) => ({
          ...field,
          value: values[field.key],
          default: defaults[field.key],
          shellOverride: shellOverrides.includes(field.key),
        })),
      }));
      return sendJson(res, 200, {
        groups,
        values,
        defaults,
        shellOverrides,
        envFile: store.displayPath(store.envFile()),
        invalid: store.check(values),
        version: pkg.version,
      });
    }

    if (url.pathname === '/api/settings' && method === 'POST') {
      const body = await readJson(req);
      const values = pickValues(body.values);
      const merged = mergedValues(values);
      cfgFor(merged);
      const saved = store.save(values);
      return sendJson(res, 200, {
        ok: true,
        file: store.displayPath(saved.file),
        saved: saved.keys.length,
      });
    }

    if (url.pathname === '/api/jobs' && method === 'POST') {
      if (job && job.status === 'running') {
        return sendJson(res, 409, { error: 'A job is already running. Stop it first.' });
      }
      const body = await readJson(req);
      const action = String(body.action || '');
      if (!ACTIONS.has(action)) {
        return sendJson(res, 400, { error: `Unknown action "${action}".` });
      }

      const values = mergedValues(pickBodyValues(body));
      if (action === 'run') values.DRY_RUN = 'false';
      if (action === 'dry') values.DRY_RUN = 'true';
      values.ASSUME_YES = 'true';

      const cfg = cfgFor(values);
      const started = startJob(action, cfg);
      return sendJson(res, 202, { ok: true, job: started });
    }

    if (url.pathname === '/api/stop' && method === 'POST') {
      if (!job || job.status !== 'running') {
        return sendJson(res, 409, { error: 'No job is running.' });
      }
      stopping = true;
      if (logger) logger.log('Stop requested. Finishing the current step first ...');
      return sendJson(res, 200, { ok: true });
    }

    if (url.pathname === '/api/browser/open' && method === 'POST') {
      if (job && job.status === 'running') {
        return sendJson(res, 409, { error: 'A job is running. Wait for it to finish.' });
      }
      const body = await readJson(req);
      const values = mergedValues(pickBodyValues(body));
      values.HEADLESS = 'false';
      const cfg = cfgFor(values);

      return withBrowserLock(async () => {
        const previousContext = context;
        const previousSignature = contextSignature;
        await ensureContext(cfg, browserLog);
        const launched = !previousContext || previousSignature !== contextSignature;
        const page = await getPage(context);
        await page.bringToFront().catch(() => {});
        if (launched || !page.url() || page.url() === 'about:blank') {
          try {
            await page.goto(cfg.portal.startUrl, {
              waitUntil: 'domcontentloaded',
              timeout: cfg.pacing.navTimeout,
            });
            browserLog('Browser ready. Sign in if the portal asks you to.');
          } catch (error) {
            browserLog(`Could not open the portal: ${error.message}`);
          }
        }
        browserEvent();
        return sendJson(res, 200, { ok: true, browser: browserInfo() });
      });
    }

    if (url.pathname === '/api/browser/close' && method === 'POST') {
      if (job && job.status === 'running') {
        return sendJson(res, 409, { error: 'A job is running. Wait for it to finish.' });
      }
      const body = await readJson(req);
      const values = mergedValues(pickBodyValues(body));
      const cfg = cfgFor(values);
      await closeBrowser(cfg, browserLog);
      return sendJson(res, 200, { ok: true, browser: browserInfo() });
    }

    return sendJson(res, 404, { error: 'Not found.' });
  }

  function emitTo(res, event) {
    res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  }

  async function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      res.end();
      return;
    }
    if (url.pathname === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }

    const file = STATIC[url.pathname];
    if (!file) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    try {
      const data = await fs.promises.readFile(path.join(PUBLIC_DIR, file));
      res.writeHead(200, {
        'content-type': MIME[path.extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store',
        'content-security-policy':
          "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'no-referrer',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(`Could not read ${file}: ${error.message}`);
    }
  }

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }

    const isApi = url.pathname.startsWith('/api/');
    const handled = isApi ? handleApi(req, res, url) : serveStatic(req, res, url);

    Promise.resolve(handled).catch((error) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      sendJson(res, error.status || 500, { error: error.message });
    });
  });

  async function close() {
    if (closed) return;
    closed = true;
    stopping = true;

    for (const client of subscribers) {
      try {
        client.res.end();
      } catch {
        /* already gone */
      }
    }
    subscribers.clear();

    await new Promise((resolve) => server.close(resolve));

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

  return new Promise((resolve, reject) => {
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') {
        reject(
          new Error(
            `Port ${port} is already in use. Set GUI_PORT to a free port, for example GUI_PORT=4318.`
          )
        );
      } else {
        reject(error);
      }
    });

    server.listen(port, host, () => {
      server.off('error', reject);
      const actual = server.address().port;
      const displayHost = host === '::1' ? '[::1]' : host;
      const url = `http://${displayHost}:${actual}`;
      if (!quiet) {
        console.log('');
        console.log(`auto-ack GUI v${pkg.version}`);
        console.log(`  ${url}`);
        console.log(`  Settings: ${store.displayPath(store.envFile())}`);
        console.log('  Press Ctrl+C to stop.');
        console.log('');
      }
      resolve({
        server,
        url,
        port: actual,
        close,
      });
    });
  });
}

module.exports = { start };

if (require.main === module) {
  start()
    .then(({ close }) => {
      let closing = false;
      const shutdown = async (signal) => {
        if (closing) return;
        closing = true;
        console.log(`\n${signal} received, shutting down ...`);
        await close().catch(() => {});
        process.exit(0);
      };
      process.on('SIGINT', () => shutdown('SIGINT'));
      process.on('SIGTERM', () => shutdown('SIGTERM'));
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
