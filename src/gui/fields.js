'use strict';

/**
 * The settings form is generated from this list, so every environment variable
 * the CLI understands is editable in the GUI. Keep the groups in reading order;
 * both settings pages use them as sections.
 */

const GROUPS = [
  {
    id: 'portal',
    title: 'Portal',
    description: 'Where the acknowledgement form lives.',
    open: true,
    fields: [
      {
        key: 'PORTAL_BASE_URL',
        label: 'Portal URL',
        type: 'url',
        required: true,
        hint: 'Origin of the StudentService portal.',
      },
      {
        key: 'ACK_PAGE_PATH',
        label: 'Acknowledgement page',
        type: 'text',
        required: true,
        hint: 'Path of the lecture-plan form.',
      },
    ],
  },
  {
    id: 'selection',
    title: 'Courses and topics',
    description: 'Which part of the portal a run should touch.',
    open: true,
    fields: [
      {
        key: 'SESSION',
        label: 'Session',
        type: 'text',
        placeholder: 'AUTUMN-2026',
        hint: 'Leave empty to keep the portal default.',
      },
      {
        key: 'COURSES',
        label: 'Courses to include',
        type: 'text',
        placeholder: 'Operating System, Computer Networks',
        hint: 'Comma separated names or ids. Empty means every course.',
      },
      {
        key: 'EXCLUDE_COURSES',
        label: 'Courses to skip',
        type: 'text',
        placeholder: 'Operating System Lab',
        hint: 'Comma separated names or ids.',
      },
      {
        key: 'TOPIC_MATCH',
        label: 'Topic filter',
        type: 'regex',
        placeholder: '^Unit-3',
        hint: 'Optional regular expression applied to the topic label.',
      },
      {
        key: 'MAX_TOPICS_PER_COURSE',
        label: 'Limit per course',
        type: 'number',
        min: 0,
        suffix: 'topics',
        hint: '0 means no limit.',
      },
    ],
  },
  {
    id: 'form',
    title: 'Acknowledgement',
    description: 'Exactly what gets typed into the portal form.',
    open: true,
    fields: [
      {
        key: 'DELIVERED',
        label: 'Delivery status',
        type: 'boolean',
        onLabel: 'Topic delivered',
        offLabel: 'Not delivered',
        hint: 'The value of the acknowledgement radio.',
      },
      {
        key: 'RATING',
        label: 'Rating',
        type: 'select',
        options: [
          { value: '5', label: '5 stars' },
          { value: '4', label: '4 stars' },
          { value: '3', label: '3 stars' },
          { value: '2', label: '2 stars' },
          { value: '1', label: '1 star' },
        ],
        hint: 'Stars saved with every topic.',
      },
      {
        key: 'COMMENTS',
        label: 'Comments',
        type: 'text',
        wide: true,
        placeholder: 'good',
        hint: 'Text saved with every acknowledgement. May be empty.',
      },
    ],
  },
  {
    id: 'durations',
    title: 'Class durations',
    description: 'Minutes credited per lecture, split by course type and date.',
    open: true,
    fields: [
      {
        key: 'DURATION_THEORY',
        label: 'Theory, before cutoff',
        type: 'number',
        min: 1,
        suffix: 'min',
        required: true,
      },
      {
        key: 'DURATION_THEORY_LATE',
        label: 'Theory, on/after cutoff',
        type: 'number',
        min: 1,
        suffix: 'min',
        required: true,
      },
      {
        key: 'DURATION_LAB',
        label: 'Lab, before cutoff',
        type: 'number',
        min: 1,
        suffix: 'min',
        required: true,
      },
      {
        key: 'DURATION_LAB_LATE',
        label: 'Lab, on/after cutoff',
        type: 'number',
        min: 1,
        suffix: 'min',
        required: true,
      },
      {
        key: 'LATE_CUTOFF',
        label: 'Late cutoff',
        type: 'date',
        required: true,
        hint: 'Lectures on or after this date use the late durations.',
      },
      {
        key: 'LAB_PATTERN',
        label: 'Lab course pattern',
        type: 'regex',
        required: true,
        wide: true,
        placeholder: '\\blab\\b',
        hint: 'Course names matching this expression use the lab durations.',
      },
    ],
  },
  {
    id: 'pacing',
    title: 'Pacing and resilience',
    description: 'How fast the tool moves and how it recovers from portal errors.',
    open: false,
    fields: [
      {
        key: 'DELAY_MIN_MS',
        label: 'Minimum delay',
        type: 'number',
        min: 0,
        suffix: 'ms',
        required: true,
        hint: 'Random pause between topics.',
      },
      {
        key: 'DELAY_MAX_MS',
        label: 'Maximum delay',
        type: 'number',
        min: 0,
        suffix: 'ms',
        required: true,
        hint: 'Must be at least the minimum.',
      },
      {
        key: 'SETTLE_MS',
        label: 'Page settle pause',
        type: 'number',
        min: 0,
        suffix: 'ms',
        required: true,
        hint: 'Extra pause after each page update.',
      },
      {
        key: 'POSTBACK_TIMEOUT_MS',
        label: 'Postback timeout',
        type: 'number',
        min: 1000,
        suffix: 'ms',
        required: true,
      },
      {
        key: 'NAV_TIMEOUT_MS',
        label: 'Navigation timeout',
        type: 'number',
        min: 1000,
        suffix: 'ms',
        required: true,
      },
      {
        key: 'RETRIES',
        label: 'Retries',
        type: 'number',
        min: 0,
        suffix: 'attempts',
        required: true,
        hint: 'Attempts per course or failed topic.',
      },
      {
        key: 'RETRY_BACKOFF_MS',
        label: 'Retry backoff',
        type: 'number',
        min: 0,
        suffix: 'ms',
        required: true,
      },
      {
        key: 'COURSE_PAUSE_MIN_MS',
        label: 'Course pause, minimum',
        type: 'number',
        min: 0,
        suffix: 'ms',
        required: true,
      },
      {
        key: 'COURSE_PAUSE_MAX_MS',
        label: 'Course pause, maximum',
        type: 'number',
        min: 0,
        suffix: 'ms',
        required: true,
      },
      {
        key: 'MAX_CONSECUTIVE_FAILURES',
        label: 'Failure limit',
        type: 'number',
        min: 1,
        suffix: 'failures',
        required: true,
        hint: 'Abort after this many failures in a row.',
      },
      {
        key: 'FAILURE_COOLDOWN_MS',
        label: 'Failure cooldown',
        type: 'number',
        min: 0,
        suffix: 'ms',
        required: true,
        hint: 'Pause after every third consecutive failure.',
      },
    ],
  },
  {
    id: 'behaviour',
    title: 'Behaviour',
    description: 'What a run is allowed to do.',
    open: false,
    fields: [
      {
        key: 'DRY_RUN',
        label: 'Dry run by default',
        type: 'boolean',
        onLabel: 'Enabled',
        offLabel: 'Disabled',
        hint: 'Fills forms but never submits. The Run page can start a dry run without changing this.',
      },
      {
        key: 'ASSUME_YES',
        label: 'Skip CLI prompt',
        type: 'boolean',
        onLabel: 'Enabled',
        offLabel: 'Disabled',
        hint: 'Only affects the CLI. The GUI always asks before a live run.',
      },
      {
        key: 'STOP_ON_ERROR',
        label: 'Stop on first failure',
        type: 'boolean',
        onLabel: 'Enabled',
        offLabel: 'Disabled',
        hint: 'Ends the whole run instead of retrying later topics.',
      },
    ],
  },
  {
    id: 'browser',
    title: 'Browser',
    description: 'How the automated browser starts and keeps your session.',
    open: false,
    fields: [
      {
        key: 'HEADLESS',
        label: 'Headless mode',
        type: 'boolean',
        onLabel: 'Headless',
        offLabel: 'Visible window',
        hint: 'No browser window. Turns on after your first sign-in so the window stays out of the way.',
      },
      {
        key: 'BROWSER_CHANNEL',
        label: 'Browser',
        type: 'select',
        options: [
          { value: 'chrome', label: 'Google Chrome' },
          { value: 'msedge', label: 'Microsoft Edge' },
          { value: 'chromium', label: 'Chromium' },
          { value: '', label: 'Playwright bundled Chromium' },
        ],
        hint: 'The browser used for the portal.',
      },
      {
        key: 'BROWSER_EXECUTABLE_PATH',
        label: 'Browser executable',
        type: 'path',
        hint: 'Optional explicit binary. Overrides the browser above.',
        wide: true,
      },
      {
        key: 'VIEWPORT_WIDTH',
        label: 'Window width',
        type: 'number',
        min: 320,
        suffix: 'px',
        required: true,
      },
      {
        key: 'VIEWPORT_HEIGHT',
        label: 'Window height',
        type: 'number',
        min: 320,
        suffix: 'px',
        required: true,
      },
      {
        key: 'LOCALE',
        label: 'Locale',
        type: 'text',
        required: true,
      },
      {
        key: 'TIMEZONE',
        label: 'Timezone',
        type: 'text',
        required: true,
      },
      {
        key: 'LOGIN_TIMEOUT_MS',
        label: 'Login timeout',
        type: 'number',
        min: 1000,
        suffix: 'ms',
        required: true,
        hint: 'How long to wait for a manual sign-in.',
      },
      {
        key: 'PERSIST_COOKIES',
        label: 'Persist cookies',
        type: 'boolean',
        onLabel: 'Enabled',
        offLabel: 'Disabled',
        hint: 'Keeps the session alive between app restarts.',
      },
    ],
  },
  {
    id: 'files',
    title: 'Files',
    description: 'Where state, session and logs are kept. Relative paths resolve to the repo root.',
    open: false,
    fields: [
      {
        key: 'PROFILE_DIR',
        label: 'Browser profile',
        type: 'path',
        required: true,
      },
      {
        key: 'COOKIE_FILE',
        label: 'Cookie snapshot',
        type: 'path',
        required: true,
      },
      {
        key: 'STATE_FILE',
        label: 'Submission state',
        type: 'path',
        required: true,
      },
      {
        key: 'LOG_DIR',
        label: 'Log directory',
        type: 'path',
        required: true,
      },
    ],
  },
  {
    id: 'advanced',
    title: 'Advanced',
    description: 'Portal internals. Leave these alone unless the site changes.',
    open: false,
    fields: [
      {
        key: 'START_URL',
        label: 'Full URL override',
        type: 'url',
        hint: 'Wins over the portal URL and page path when set.',
        wide: true,
      },
      {
        key: 'ELEMENT_PREFIX',
        label: 'Control id prefix',
        type: 'text',
        required: true,
        hint: 'ASP.NET prefix used by the portal form controls.',
      },
    ],
  },
];

const KEYS = GROUPS.flatMap((group) => group.fields.map((field) => field.key));
const BY_KEY = Object.fromEntries(
  GROUPS.flatMap((group) => group.fields.map((field) => [field.key, field]))
);

if (KEYS.length !== new Set(KEYS).size) {
  throw new Error('A setting is listed more than once in src/gui/fields.js');
}

function labelFor(key) {
  return BY_KEY[key] ? BY_KEY[key].label : key;
}

module.exports = { GROUPS, KEYS, BY_KEY, labelFor };
