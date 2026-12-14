'use strict';

/**
 * Configuration is resolved from, in order of precedence:
 *   1. explicit overrides (CLI flags, GUI form)
 *   2. process.env (shell / CI)
 *   3. .env file in the repo root
 *   4. defaults below
 *
 * Every value that can be typed into the portal form can be overridden here.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const DEFAULTS = {
  // --- target portal -------------------------------------------------------
  PORTAL_BASE_URL: 'https://studentservice.iust.ac.in',
  ACK_PAGE_PATH: '/Services/ls-acknowledge-lecture-plan',
  START_URL: '', // overrides base + path when set

  // --- what to acknowledge -------------------------------------------------
  SESSION: '', // e.g. AUTUMN-2026; empty = keep the portal default
  COURSES: '', // comma separated names or ids; empty = every course
  EXCLUDE_COURSES: '', // comma separated names or ids to skip
  TOPIC_MATCH: '', // optional regex applied to the topic label
  MAX_TOPICS_PER_COURSE: '0', // 0 = no limit

  // --- form values ---------------------------------------------------------
  DELIVERED: 'true', // true -> "Topic delivered", false -> "Not delivered"
  RATING: '5', // 1..5 stars
  COMMENTS: 'good',

  // --- class duration rules ------------------------------------------------
  DURATION_THEORY: '60',
  DURATION_THEORY_LATE: '50', // lectures on/after LATE_CUTOFF
  DURATION_LAB: '120',
  DURATION_LAB_LATE: '100',
  LATE_CUTOFF: '2026-11-01', // YYYY-MM-DD
  LAB_PATTERN: '\\blab\\b', // course names matching this use the lab durations

  // --- pacing / resilience -------------------------------------------------
  DELAY_MIN_MS: '900',
  DELAY_MAX_MS: '1600',
  SETTLE_MS: '120',
  POSTBACK_TIMEOUT_MS: '45000',
  NAV_TIMEOUT_MS: '60000',
  RETRIES: '2',
  RETRY_BACKOFF_MS: '2500',
  COURSE_PAUSE_MIN_MS: '1200',
  COURSE_PAUSE_MAX_MS: '2200',
  MAX_CONSECUTIVE_FAILURES: '5',
  FAILURE_COOLDOWN_MS: '60000',

  // --- behaviour -----------------------------------------------------------
  DRY_RUN: 'false',
  ASSUME_YES: 'false',
  STOP_ON_ERROR: 'false',
  STATE_FILE: '.state.json',

  // --- browser -------------------------------------------------------------
  HEADLESS: 'false',
  BROWSER_CHANNEL: 'chrome', // chrome | msedge | chromium | "" (bundled)
  BROWSER_EXECUTABLE_PATH: '',
  PROFILE_DIR: '.browser-profile',
  PERSIST_COOKIES: 'true',
  COOKIE_FILE: '.cookies.json',
  VIEWPORT_WIDTH: '1440',
  VIEWPORT_HEIGHT: '900',
  LOCALE: 'en-IN',
  TIMEZONE: 'Asia/Kolkata',
  LOGIN_TIMEOUT_MS: '600000',

  // --- logging -------------------------------------------------------------
  LOG_DIR: 'logs',
  ELEMENT_PREFIX: 'cphMain', // change if the portal renames its controls
};

function readEnvFile(file) {
  const values = {};
  if (!fs.existsSync(file)) return values;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

/** Merged raw (string) environment, without interpreting the values. */
function rawEnv(overrides = {}) {
  return { ...readEnvFile(path.join(ROOT, '.env')), ...process.env, ...overrides };
}

function build(overrides = {}) {
  const env = rawEnv(overrides);

  const str = (name) => {
    const value = env[name];
    if (value === undefined) return DEFAULTS[name] ?? '';
    return String(value);
  };
  const int = (name) => {
    const raw = str(name).trim();
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n)) throw new Error(`${name} must be an integer, got "${raw}"`);
    return n;
  };
  const bool = (name) => {
    const raw = str(name).trim().toLowerCase();
    if (['1', 'true', 'yes', 'y', 'on'].includes(raw)) return true;
    if (['0', 'false', 'no', 'n', 'off'].includes(raw)) return false;
    throw new Error(`${name} must be a boolean, got "${raw}"`);
  };
  const list = (name) =>
    str(name)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  const date = (name) => {
    const raw = str(name).trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!match) throw new Error(`${name} must be YYYY-MM-DD, got "${raw}"`);
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  };
  const regex = (name, { optional = false } = {}) => {
    const raw = str(name).trim();
    if (!raw && optional) return null;
    try {
      return new RegExp(raw, 'i');
    } catch (error) {
      throw new Error(`${name} is not a valid regular expression: ${error.message}`);
    }
  };
  const resolvePath = (p) => (path.isAbsolute(p) ? p : path.join(ROOT, p));

  const prefix = str('ELEMENT_PREFIX');

  const cfg = {
    root: ROOT,
    portal: {
      baseUrl: str('PORTAL_BASE_URL').replace(/\/+$/, ''),
      path: str('ACK_PAGE_PATH'),
      startUrl: '',
      session: str('SESSION').trim(),
    },
    selection: {
      courses: list('COURSES'),
      excludeCourses: list('EXCLUDE_COURSES'),
      topicMatch: regex('TOPIC_MATCH', { optional: true }),
      maxPerCourse: int('MAX_TOPICS_PER_COURSE'),
    },
    form: {
      delivered: bool('DELIVERED'),
      rating: int('RATING'),
      comments: str('COMMENTS'),
    },
    durations: {
      theory: int('DURATION_THEORY'),
      theoryLate: int('DURATION_THEORY_LATE'),
      lab: int('DURATION_LAB'),
      labLate: int('DURATION_LAB_LATE'),
      cutoff: date('LATE_CUTOFF'),
      labPattern: regex('LAB_PATTERN'),
    },
    pacing: {
      delayMin: int('DELAY_MIN_MS'),
      delayMax: int('DELAY_MAX_MS'),
      settle: int('SETTLE_MS'),
      postbackTimeout: int('POSTBACK_TIMEOUT_MS'),
      navTimeout: int('NAV_TIMEOUT_MS'),
      retries: int('RETRIES'),
      retryBackoff: int('RETRY_BACKOFF_MS'),
      coursePauseMin: int('COURSE_PAUSE_MIN_MS'),
      coursePauseMax: int('COURSE_PAUSE_MAX_MS'),
      maxConsecutiveFailures: int('MAX_CONSECUTIVE_FAILURES'),
      failureCooldown: int('FAILURE_COOLDOWN_MS'),
    },
    behaviour: {
      dryRun: bool('DRY_RUN'),
      assumeYes: bool('ASSUME_YES'),
      stopOnError: bool('STOP_ON_ERROR'),
      stateFile: resolvePath(str('STATE_FILE')),
    },
    browser: {
      headless: bool('HEADLESS'),
      channel: str('BROWSER_CHANNEL') || undefined,
      executablePath: str('BROWSER_EXECUTABLE_PATH') || undefined,
      profileDir: resolvePath(str('PROFILE_DIR')),
      persistCookies: bool('PERSIST_COOKIES'),
      cookieFile: resolvePath(str('COOKIE_FILE')),
      viewport: {
        width: int('VIEWPORT_WIDTH'),
        height: int('VIEWPORT_HEIGHT'),
      },
      locale: str('LOCALE'),
      timezone: str('TIMEZONE'),
      loginTimeout: int('LOGIN_TIMEOUT_MS'),
    },
    logging: {
      dir: resolvePath(str('LOG_DIR')),
    },
    selectors: {
      session: `#${prefix}_ddlSession`,
      course: `#${prefix}_ddlCourse`,
      topic: `#${prefix}_ddlTopic`,
      rating: `#${prefix}_ddlRating`,
      duration: `#${prefix}_txtDuration`,
      comments: `#${prefix}_txtComments`,
      deliveredYes: `#${prefix}_rdYes`,
      deliveredNo: `#${prefix}_RdNo`,
      submit: `#${prefix}_btnSubmit`,
    },
  };

  cfg.portal.startUrl =
    str('START_URL').trim() || `${cfg.portal.baseUrl}${cfg.portal.path}`;

  validate(cfg);
  return cfg;
}

function validate(cfg) {
  const fail = (msg) => {
    throw new Error(`Invalid configuration: ${msg}`);
  };

  if (!/^https?:\/\//.test(cfg.portal.startUrl)) fail('START_URL must be http(s)');

  if (cfg.form.rating < 1 || cfg.form.rating > 5) fail('RATING must be between 1 and 5');
  for (const [key, value] of Object.entries(cfg.durations)) {
    if (key !== 'labPattern' && key !== 'cutoff' && (!Number.isInteger(value) || value <= 0)) {
      fail(`DURATION_* values must be positive integers (${key}=${value})`);
    }
  }
  if (cfg.pacing.delayMin < 0 || cfg.pacing.delayMax < cfg.pacing.delayMin) {
    fail('DELAY_MAX_MS must be >= DELAY_MIN_MS');
  }
  if (cfg.pacing.maxConsecutiveFailures < 1) fail('MAX_CONSECUTIVE_FAILURES must be >= 1');
  if (cfg.selection.maxPerCourse < 0) fail('MAX_TOPICS_PER_COURSE must be >= 0');
}

function parseLectureDate(text) {
  const match = /dated\s*:\s*(\d{1,2})-(\d{1,2})-(\d{4})/i.exec(text || '');
  if (!match) return null;
  return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
}

function isLabCourse(cfg, courseName) {
  return cfg.durations.labPattern.test(courseName);
}

function durationFor(cfg, courseName, topicText) {
  const date = parseLectureDate(topicText);
  const late = date ? date >= cfg.durations.cutoff : false;
  if (isLabCourse(cfg, courseName)) {
    return late ? cfg.durations.labLate : cfg.durations.lab;
  }
  return late ? cfg.durations.theoryLate : cfg.durations.theory;
}

function describe(cfg) {
  const rows = [
    ['Portal', cfg.portal.startUrl],
    ['Session', cfg.portal.session || '(portal default)'],
    ['Courses', cfg.selection.courses.join(', ') || '(all)'],
    ['Excluded courses', cfg.selection.excludeCourses.join(', ') || '(none)'],
    ['Topic filter', cfg.selection.topicMatch ? cfg.selection.topicMatch.source : '(all)'],
    ['Acknowledgement', cfg.form.delivered ? 'Topic delivered' : 'Not delivered'],
    ['Rating', `${cfg.form.rating} star${cfg.form.rating === 1 ? '' : 's'}`],
    ['Comments', JSON.stringify(cfg.form.comments)],
    [
      'Duration (theory)',
      `${cfg.durations.theory} min, ${cfg.durations.theoryLate} min from ${formatDate(cfg.durations.cutoff)}`,
    ],
    ['Duration (lab)', `${cfg.durations.lab} min, ${cfg.durations.labLate} min from ${formatDate(cfg.durations.cutoff)}`],
    ['Lab detection', `/${cfg.durations.labPattern.source}/i`],
    ['Delay between topics', `${cfg.pacing.delayMin}-${cfg.pacing.delayMax} ms`],
    ['Mode', cfg.behaviour.dryRun ? 'DRY RUN (no submissions)' : 'LIVE'],
  ];
  return rows;
}

function formatDate(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

module.exports = {
  ROOT,
  DEFAULTS,
  build,
  rawEnv,
  readEnvFile,
  describe,
  durationFor,
  isLabCourse,
  parseLectureDate,
  formatDate,
};
