'use strict';

const $ = (id) => document.getElementById(id);

const VIEWS = {
  run: {
    title: 'Run',
    subtitle: 'Acknowledge pending topics, live or as a dry run.',
  },
  topics: {
    title: 'Topics',
    subtitle: 'See what is pending and the duration each topic would use.',
  },
  verify: {
    title: 'Verify',
    subtitle: 'Check that every course is fully acknowledged.',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Every option from the CLI, in one place.',
  },
};

const ACTION_LABELS = {
  run: 'Live run',
  dry: 'Dry run',
  list: 'Scan',
  verify: 'Check',
};

const state = {
  view: 'run',
  settings: null,
  draft: null,
  dirty: false,
  job: null,
  browser: { open: false, cookieAt: null, cookieFile: null },
  results: { run: null, dry: null, list: null, verify: null },
  logs: [],
  stopping: false,
  browserBusy: false,
  browserAction: null,
  settingsRendered: false,
  openGroups: new Set(),
  notifiedJobs: new Set(),
};

const form = $('settings-form');
const logEl = $('log');

// --- helpers ---------------------------------------------------------------

function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])
  );
}

function isTrue(value) {
  return String(value ?? '').trim().toLowerCase() === 'true';
}

function formatDuration(ms) {
  const total = Math.round((Number(ms) || 0) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function relativeTime(iso) {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return '';
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function formatWhen(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay
    ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

async function api(path, options = {}) {
  const init = { method: options.method || 'GET', headers: {} };
  if (options.body !== undefined) {
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const response = await fetch(path, init);
  let data = null;
  try {
    data = await response.json();
  } catch {
    /* an empty or non-JSON response is handled below */
  }
  if (!response.ok) {
    throw new Error((data && data.error) || `Request failed (${response.status}).`);
  }
  return data;
}

function toast(message, kind = '') {
  if (!message) return;
  const node = document.createElement('div');
  node.className = `toast ${kind}`.trim();
  node.textContent = message;
  $('toasts').appendChild(node);
  setTimeout(() => node.remove(), 4200);
}

function showGlobalError(message) {
  const banner = $('global-error');
  banner.textContent = message;
  banner.hidden = false;
}

function sameValues(a, b) {
  if (!a || !b) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if (String(a[key] ?? '') !== String(b[key] ?? '')) return false;
  }
  return true;
}

// --- navigation ------------------------------------------------------------

function navigate(view, { replace = false } = {}) {
  if (!VIEWS[view]) view = 'run';
  state.view = view;

  for (const section of document.querySelectorAll('.view')) {
    section.hidden = section.dataset.view !== view;
  }

  for (const button of document.querySelectorAll('.nav-item')) {
    const active = button.dataset.view === view;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }

  $('page-title').textContent = VIEWS[view].title;
  $('page-subtitle').textContent = VIEWS[view].subtitle;

  const hash = `#${view}`;
  if (location.hash !== hash) {
    if (replace) history.replaceState(null, '', hash);
    else history.pushState(null, '', hash);
  }

  window.scrollTo(0, 0);
}

// --- global chrome ---------------------------------------------------------

function browserDescription(values) {
  const channel = values.BROWSER_CHANNEL === undefined ? 'chrome' : String(values.BROWSER_CHANNEL);
  const name =
    channel === 'chrome'
      ? 'Chrome'
      : channel === 'msedge'
        ? 'Edge'
        : channel === 'chromium'
          ? 'Chromium'
          : 'Bundled Chromium';
  return `${name}, ${isTrue(values.HEADLESS) ? 'headless' : 'visible'}`;
}

function renderSidebar() {
  const values = (state.settings && state.settings.values) || {};
  const running = Boolean(state.job && state.job.status === 'running');
  const browser = state.browser || {};

  const dot = $('browser-dot');
  dot.className = 'dot';
  if (running) dot.classList.add('busy');
  else if (browser.open) dot.classList.add('online');

  $('browser-label').textContent = running
    ? 'Browser in use'
    : browser.open
      ? 'Browser open'
      : 'Browser closed';
  $('session-label').textContent = browser.cookieAt
    ? `Session saved ${relativeTime(browser.cookieAt)}`
    : 'No saved session';

  const openButton = $('open-browser');
  openButton.textContent =
    state.browserBusy && state.browserAction === 'open'
      ? 'Opening...'
      : browser.open
        ? 'Show browser'
        : 'Open browser';
  openButton.disabled = running || state.browserBusy || !state.settings;

  const closeButton = $('close-browser');
  closeButton.hidden = !browser.open;
  closeButton.disabled = running || state.browserBusy;

  $('side-session').textContent = values.SESSION || 'Portal default';
  $('side-browser').textContent = browserDescription(values);
  $('side-env').textContent = (state.settings && state.settings.envFile) || '.env';
  $('version').textContent = state.settings && state.settings.version ? `v${state.settings.version}` : 'auto-ack';
}

function renderProgress() {
  const bar = $('progress-bar');
  const label = $('progress-label');
  const job = state.job;

  bar.className = 'progress-bar';
  bar.style.width = '0%';

  if (!job) {
    label.textContent = 'Waiting for a run';
    return;
  }

  const dry = job.action === 'dry';
  if (dry) bar.classList.add('dry');

  const progress = job.progress || {};
  const total = Number(progress.total) || 0;
  const done = Number(progress.done) || 0;
  const percent = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;

  if (job.status === 'running') {
    if ((progress.phase === 'submit' || progress.phase === 'dry') && total > 0) {
      bar.style.width = `${percent}%`;
      label.textContent = `${done} of ${total}`;
    } else if (progress.phase === 'scan') {
      bar.classList.add('indeterminate');
      label.textContent = 'Scanning portal...';
    } else {
      bar.classList.add('indeterminate');
      label.textContent = 'Starting browser...';
    }
    return;
  }

  if (job.status === 'done') {
    bar.style.width = '100%';
    label.textContent = 'Complete';
    return;
  }

  if (total > 0) bar.style.width = `${percent}%`;
  if (job.status === 'stopped') {
    bar.classList.add('dry');
    label.textContent = 'Stopped';
  } else {
    bar.classList.add('error');
    label.textContent = 'Failed';
  }
}

function renderGlobal() {
  const running = Boolean(state.job && state.job.status === 'running');

  $('job-pill').hidden = !running;
  if (running) $('job-pill-text').textContent = `${ACTION_LABELS[state.job.action] || 'Job'} running`;

  const stopButton = $('stop-button');
  stopButton.hidden = !running;
  stopButton.disabled = state.stopping;
  stopButton.textContent = state.stopping ? 'Stopping...' : 'Stop';

  const disabled = running || !state.settings;
  for (const id of ['start-run', 'start-dry', 'scan-topics', 'run-verify']) {
    $(id).disabled = disabled;
  }

  const status = $('activity-status');
  if (!state.job) {
    status.textContent = 'Idle';
  } else if (running) {
    status.textContent = `${ACTION_LABELS[state.job.action] || 'Job'} in progress`;
  } else if (state.job.status === 'done') {
    status.textContent = `Finished ${formatWhen(state.job.finishedAt)}`;
  } else if (state.job.status === 'stopped') {
    status.textContent = 'Stopped';
  } else {
    status.textContent = 'Failed';
  }

  renderProgress();
  renderSidebar();
}

// --- run facts -------------------------------------------------------------

function renderRunFacts() {
  const facts = $('run-facts');
  if (!state.settings) {
    facts.innerHTML = '<div><dt>Status</dt><dd>Loading settings...</dd></div>';
    return;
  }

  const values = state.settings.values;
  const rows = [
    ['Session', values.SESSION || 'Portal default'],
    ['Courses', values.COURSES || 'All courses'],
    [
      'Acknowledgement',
      isTrue(values.DELIVERED) ? 'Topic delivered' : 'Not delivered',
    ],
    ['Rating', `${values.RATING || '0'} star${String(values.RATING) === '1' ? '' : 's'}`],
    ['Comments', values.COMMENTS ? JSON.stringify(values.COMMENTS) : 'None'],
    [
      'Theory duration',
      `${values.DURATION_THEORY || '?'} min, ${values.DURATION_THEORY_LATE || '?'} min from ${values.LATE_CUTOFF || '?'}`,
    ],
    [
      'Lab duration',
      `${values.DURATION_LAB || '?'} min, ${values.DURATION_LAB_LATE || '?'} min from ${values.LATE_CUTOFF || '?'}`,
    ],
    ['Pacing', `${values.DELAY_MIN_MS || '?'} to ${values.DELAY_MAX_MS || '?'} ms between topics`],
  ];

  if (values.EXCLUDE_COURSES) rows.splice(2, 0, ['Excluded', values.EXCLUDE_COURSES]);
  if (values.TOPIC_MATCH) rows.splice(3, 0, ['Topic filter', values.TOPIC_MATCH]);
  if (Number(values.MAX_TOPICS_PER_COURSE) > 0) {
    rows.push(['Limit', `${values.MAX_TOPICS_PER_COURSE} topics per course`]);
  }

  facts.innerHTML = rows
    .map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`)
    .join('');
}

function renderInvalidRunNotice() {
  const banner = $('run-invalid');
  if (!state.settings || !state.settings.invalid) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.innerHTML = `${escapeHtml(state.settings.invalid)} <button class="inline-link" type="button" data-goto="settings">Open settings</button>`;
}

// --- settings form ---------------------------------------------------------

function renderField(field) {
  const id = `set-${field.key}`;
  const hintId = `hint-${field.key}`;
  const wide = field.wide ? ' wide' : '';
  const shell = field.shellOverride ? '<span class="shell-tag">shell</span>' : '';
  const describedBy = field.hint ? ` aria-describedby="${hintId}"` : '';
  const hint = field.hint ? `<p class="hint" id="${hintId}">${escapeHtml(field.hint)}</p>` : '';
  const common = `id="${id}" data-setting="${field.key}"${describedBy}`;

  if (field.type === 'boolean') {
    const checked = isTrue(field.value);
    const on = field.onLabel || 'Enabled';
    const off = field.offLabel || 'Disabled';
    return `<div class="field${wide}">
      <span class="field-label">${escapeHtml(field.label)}${shell}</span>
      <label class="switch-row">
        <input type="checkbox" ${checked ? 'checked' : ''} ${common}>
        <span class="switch"></span>
        <span class="switch-text" data-on="${escapeHtml(on)}" data-off="${escapeHtml(off)}">${escapeHtml(checked ? on : off)}</span>
      </label>
      ${hint}
    </div>`;
  }

  if (field.type === 'select') {
    const options = (field.options || [])
      .map((option) => {
        const selected = String(option.value) === String(field.value) ? ' selected' : '';
        return `<option value="${escapeHtml(option.value)}"${selected}>${escapeHtml(option.label)}</option>`;
      })
      .join('');
    return `<div class="field${wide}">
      <label class="field-label" for="${id}">${escapeHtml(field.label)}${shell}</label>
      <div class="control"><select ${common}>${options}</select></div>
      ${hint}
    </div>`;
  }

  const type =
    field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : field.type === 'url' ? 'url' : 'text';
  const min = type === 'number' && field.min !== undefined ? ` min="${field.min}"` : '';
  const required = field.required ? ' required' : '';
  const placeholder = field.placeholder ? ` placeholder="${escapeHtml(field.placeholder)}"` : '';
  const suffix = field.suffix ? `<span class="suffix">${escapeHtml(field.suffix)}</span>` : '';

  return `<div class="field${wide}">
    <label class="field-label" for="${id}">${escapeHtml(field.label)}${shell}</label>
    <div class="control${field.suffix ? ' has-suffix' : ''}">
      <input type="${type}" value="${escapeHtml(field.value)}"${min}${required}${placeholder} ${common} autocomplete="off" autocapitalize="off" spellcheck="false">
      ${suffix}
    </div>
    ${hint}
  </div>`;
}

function readFormValues() {
  const values = {};
  for (const input of form.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    values[key] = input.type === 'checkbox' ? (input.checked ? 'true' : 'false') : input.value;
  }
  return values;
}

function fillForm(values) {
  for (const input of form.querySelectorAll('[data-setting]')) {
    const key = input.dataset.setting;
    const value = String(values[key] ?? '');
    if (input.type === 'checkbox') {
      input.checked = isTrue(value);
      const row = input.closest('.switch-row');
      const text = row && row.querySelector('.switch-text');
      if (text) text.textContent = input.checked ? text.dataset.on : text.dataset.off;
    } else {
      input.value = value;
    }
  }
  updateDirtyUI();
}

function updateDirtyUI() {
  if (!state.settings || !state.settingsRendered) return;

  state.draft = readFormValues();
  state.dirty = !sameValues(state.draft, state.settings.values);

  $('settings-dirty-dot').hidden = !state.dirty;
  $('dirty-dot').hidden = !state.dirty;
  $('settings-status').textContent = state.dirty ? 'Unsaved changes' : 'No unsaved changes';
  $('save-settings').disabled = !state.dirty;
  $('discard-settings').disabled = !state.dirty;
  $('run-dirty').hidden = !state.dirty;
}

function renderSettings() {
  if (!state.settings) return;

  if (state.settingsRendered) {
    for (const details of form.querySelectorAll('details[data-group]')) {
      if (details.open) state.openGroups.add(details.dataset.group);
      else state.openGroups.delete(details.dataset.group);
    }
  } else {
    state.openGroups = new Set(state.settings.groups.filter((group) => group.open).map((group) => group.id));
  }

  form.innerHTML = state.settings.groups
    .map((group) => {
      const open = state.openGroups.has(group.id);
      return `<details class="settings-group" data-group="${escapeHtml(group.id)}"${open ? ' open' : ''}>
        <summary>
          <span class="group-title">${escapeHtml(group.title)}</span>
          <span class="group-count">${group.fields.length}</span>
        </summary>
        <div class="group-body">
          <p class="group-desc">${escapeHtml(group.description)}</p>
          <div class="fields-grid">${group.fields.map(renderField).join('')}</div>
        </div>
      </details>`;
    })
    .join('');

  state.settingsRendered = true;
  $('settings-file').textContent = state.settings.envFile || '.env';

  const error = $('settings-error');
  if (state.settings.invalid) {
    error.textContent = `Some settings need attention: ${state.settings.invalid}`;
    error.hidden = false;
  } else {
    error.hidden = true;
    error.textContent = '';
  }

  const shell = state.settings.shellOverrides || [];
  const shellBanner = $('settings-shell');
  shellBanner.hidden = shell.length === 0;
  if (shell.length) {
    shellBanner.textContent = `${shell.length} value${shell.length === 1 ? '' : 's'} come${
      shell.length === 1 ? 's' : ''
    } from your shell environment (${shell.join(', ')}). They stay visible here, but future reads and the CLI prefer the shell value over the file.`;
  }

  renderInvalidRunNotice();
  updateDirtyUI();
  renderSidebar();
  renderRunFacts();
}

async function loadSettings() {
  state.settings = await api('/api/settings');
  renderSettings();
}

async function saveSettings() {
  if (!state.settings || !state.settingsRendered) return;
  const invalidField = form.querySelector(':invalid');
  if (invalidField) {
    const group = invalidField.closest('details');
    if (group) group.open = true;
    invalidField.scrollIntoView({ behavior: 'smooth', block: 'center' });
    invalidField.focus({ preventScroll: true });
  }
  if (!form.reportValidity()) return;

  const button = $('save-settings');
  button.disabled = true;
  button.textContent = 'Saving...';
  $('settings-error').hidden = true;

  try {
    const saved = await api('/api/settings', { method: 'POST', body: { values: readFormValues() } });
    toast(`Settings saved to ${saved.file}.`, 'success');
    await loadSettings();
  } catch (error) {
    const banner = $('settings-error');
    banner.textContent = error.message;
    banner.hidden = false;
    banner.scrollIntoView({ behavior: 'smooth', block: 'center' });
    toast('Could not save settings.', 'error');
  } finally {
    button.textContent = 'Save settings';
    updateDirtyUI();
  }
}

function discardChanges() {
  if (!state.settings) return;
  fillForm(state.settings.values);
  const error = $('settings-error');
  if (state.settings.invalid) {
    error.textContent = `Some settings need attention: ${state.settings.invalid}`;
    error.hidden = false;
  } else {
    error.hidden = true;
    error.textContent = '';
  }
}

// --- results ---------------------------------------------------------------

function latestJobFor(action) {
  return state.job && state.job.action === action ? state.job : null;
}

function renderRunResult() {
  const container = $('run-result');
  const job = state.job;
  const failed = job && (job.action === 'run' || job.action === 'dry') && job.status === 'error';

  if (failed) {
    container.hidden = false;
    container.innerHTML = `<div class="result-head"><h3>Run failed</h3><span class="badge error">Error</span></div>
      <p class="result-note">${escapeHtml(job.error || 'The run stopped with an error.')}</p>`;
    return;
  }

  const live = state.results.run;
  const dry = state.results.dry;
  let latest = null;
  let latestKind = null;

  if (live && (!dry || new Date(live.at) >= new Date(dry.at))) {
    latest = live;
    latestKind = 'run';
  } else if (dry) {
    latest = dry;
    latestKind = 'dry';
  }

  if (!latest) {
    container.hidden = true;
    container.textContent = '';
    return;
  }

  const summary = latest.data;
  const isDry = Boolean(summary.dryRun);
  const stopped =
    job && job.action === latestKind && job.status === 'stopped' ? job : null;
  const failedCount = Number(summary.failed) || 0;
  const badge = stopped ? 'warning' : failedCount > 0 ? 'warning' : 'success';
  const title = `${isDry ? 'Dry run' : 'Live run'} ${stopped ? 'stopped' : 'complete'}`;

  const metrics = [];
  if (isDry) {
    metrics.push(['Filled', summary.submitted]);
    metrics.push(['Failed', summary.failed]);
  } else {
    metrics.push(['Submitted', summary.submitted]);
    metrics.push(['Failed', summary.failed]);
    if (summary.skipped) metrics.push(['Skipped', summary.skipped]);
  }
  metrics.push(['Elapsed', formatDuration(summary.elapsedMs)]);

  let html = `<div class="result-head"><h3>${escapeHtml(title)}</h3><span class="badge ${badge}">${
    stopped ? 'Stopped' : failedCount > 0 ? 'With failures' : 'Complete'
  }</span></div>
  <p class="result-note">${
    isDry
      ? 'Nothing was submitted to the portal.'
      : summary.total === 0
        ? 'Nothing was pending. Every topic is already acknowledged.'
        : `Finished at ${escapeHtml(formatWhen(latest.at))}.`
  }</p>
  <div class="metrics">${metrics
    .map(
      ([label, value]) =>
        `<div class="metric"><strong>${escapeHtml(value)}</strong><span>${escapeHtml(label)}</span></div>`
    )
    .join('')}</div>`;

  const perCourse = Array.isArray(summary.perCourse) ? summary.perCourse : [];
  if (perCourse.length) {
    const rows = perCourse
      .map((course) => {
        const durations = Object.entries(course.durations || {})
          .map(([value, count]) => `${count}x${value}m`)
          .join(', ');
        return `<tr>
          <td>${escapeHtml(course.course)}</td>
          <td class="num">${Number(course.submitted) || 0}</td>
          <td class="num">${Number(course.failed) || 0}</td>
          <td>${escapeHtml(durations || '-')}</td>
        </tr>`;
      })
      .join('');
    html += `<div class="table-wrap"><table class="data">
      <thead><tr><th>Course</th><th class="num">Submitted</th><th class="num">Failed</th><th>Durations</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  container.innerHTML = html;
  container.hidden = false;
}

function renderTopics() {
  const error = $('topics-error');
  const failed = latestJobFor('list');
  if (failed && failed.status === 'error') {
    error.textContent = failed.error || 'The scan failed.';
    error.hidden = false;
    $('topics-empty').hidden = true;
    $('topics-meta').hidden = true;
    $('topics-result').innerHTML = '';
    return;
  }
  error.hidden = true;

  const latest = state.results.list;
  if (!latest) {
    $('topics-empty').hidden = false;
    $('topics-meta').hidden = true;
    $('topics-result').innerHTML = '';
    return;
  }

  const data = latest.data;
  $('topics-empty').hidden = true;
  $('topics-meta').hidden = false;
  $('topics-meta').innerHTML = `<span>${data.total} pending topic${
    data.total === 1 ? '' : 's'
  }</span><span>Scanned ${escapeHtml(formatWhen(latest.at))}</span>`;

  const withTopics = (data.courses || []).filter((course) => course.topics && course.topics.length);
  if (data.total === 0 || !withTopics.length) {
    $('topics-result').innerHTML =
      '<div class="banner success">No pending topics. Everything is already acknowledged.</div>';
    return;
  }

  $('topics-result').innerHTML = withTopics
    .map((course) => {
      const rows = course.topics
        .map(
          (topic) =>
            `<tr><td class="duration">${escapeHtml(topic.duration)}m</td><td>${escapeHtml(topic.topic)}</td></tr>`
        )
        .join('');
      return `<details class="course" open>
        <summary>
          <span class="course-name">${escapeHtml(course.course)}</span>
          <span class="badge ${course.lab ? 'lab' : 'theory'}">${course.lab ? 'Lab' : 'Theory'}</span>
          <span class="badge">${course.topics.length} pending</span>
        </summary>
        <div class="course-body"><div class="table-wrap"><table class="data">
          <thead><tr><th>Duration</th><th>Topic</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div></div>
      </details>`;
    })
    .join('');
}

function renderVerify() {
  const error = $('verify-error');
  const failed = latestJobFor('verify');
  if (failed && failed.status === 'error') {
    error.textContent = failed.error || 'The check failed.';
    error.hidden = false;
    $('verify-empty').hidden = true;
    $('verify-meta').hidden = true;
    $('verify-result').innerHTML = '';
    return;
  }
  error.hidden = true;

  const latest = state.results.verify;
  if (!latest) {
    $('verify-empty').hidden = false;
    $('verify-meta').hidden = true;
    $('verify-result').innerHTML = '';
    return;
  }

  const data = latest.data;
  $('verify-empty').hidden = true;
  $('verify-meta').hidden = false;
  $('verify-meta').innerHTML = `<span>${data.total} pending in total</span><span>Checked ${escapeHtml(
    formatWhen(latest.at)
  )}</span>`;

  const rows = (data.rows || [])
    .map((row) => {
      const pending = Number(row.pending) || 0;
      return `<tr>
        <td>${escapeHtml(row.course)}</td>
        <td><span class="badge ${row.lab ? 'lab' : 'theory'}">${row.lab ? 'Lab' : 'Theory'}</span></td>
        <td class="num ${pending > 0 ? 'pending-warn' : 'pending-ok'}">${pending}</td>
        <td>${escapeHtml((row.durations || []).map((value) => `${value}m`).join(', ') || '-')}</td>
      </tr>`;
    })
    .join('');

  const success =
    data.total === 0
      ? '<div class="banner success">Everything is acknowledged.</div>'
      : '';

  $('verify-result').innerHTML = `${success}<div class="table-wrap"><table class="data">
    <thead><tr><th>Course</th><th>Type</th><th class="num">Pending</th><th>Durations</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><td colspan="2">Total</td><td class="num">${data.total}</td><td></td></tr></tfoot>
  </table></div>`;
}

function renderResults() {
  renderRunResult();
  renderTopics();
  renderVerify();
}

function hideActionNotices() {
  $('topics-error').hidden = true;
  $('verify-error').hidden = true;
  const result = $('run-result');
  result.hidden = true;
  result.textContent = '';
}

// --- live events -----------------------------------------------------------

function logClass(line) {
  const body = line.replace(/^\[[^\]]+\]\s?/, '');
  if (/ERROR|FAILED/.test(body)) return 'error';
  if (body.includes('[dry]')) return 'dry';
  if (/^\[\d+\/\d+\]/.test(body)) return 'success';
  if (/^\s{2}/.test(body)) return 'dim';
  if (/Everything is acknowledged|Nothing pending/.test(body)) return 'success';
  return '';
}

function appendLog(entry) {
  if (!entry || typeof entry.line !== 'string') return;

  const nearBottom = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;
  state.logs.push(entry);
  if (state.logs.length > 1200) state.logs.shift();

  const line = document.createElement('div');
  line.className = `log-line ${logClass(entry.line)}`.trim();

  const match = /^(\[[^\]]+\])\s?(.*)$/.exec(entry.line);
  if (match) {
    const time = document.createElement('span');
    time.className = 'log-time';
    time.textContent = `${match[1]} `;
    const message = document.createElement('span');
    message.className = 'log-msg';
    message.textContent = match[2];
    line.append(time, message);
  } else {
    const message = document.createElement('span');
    message.className = 'log-msg';
    message.textContent = entry.line;
    line.appendChild(message);
  }

  logEl.appendChild(line);
  while (logEl.childElementCount > 1200) logEl.firstElementChild.remove();
  if (nearBottom) logEl.scrollTop = logEl.scrollHeight;
}

function replaceLogs(entries) {
  state.logs = [];
  logEl.textContent = '';
  for (const entry of (entries || []).slice(-500)) appendLog(entry);
  logEl.scrollTop = logEl.scrollHeight;
}

function clearLogs() {
  state.logs = [];
  logEl.textContent = '';
}

function applySnapshot(snapshot) {
  if (!snapshot) return;
  state.job = snapshot.job || null;
  state.browser = snapshot.browser || state.browser;
  state.results = snapshot.results || state.results;
  renderGlobal();
  renderResults();
}

function applyJob(nextJob, { notify = true } = {}) {
  const previous = state.job;
  state.job = nextJob || null;
  if (nextJob && nextJob.status !== 'running') state.stopping = false;

  renderGlobal();
  renderResults();

  if (!nextJob) return;

  if (nextJob.status === 'running') {
    if (!previous || previous.id !== nextJob.id) hideActionNotices();
    return;
  }

  if (
    notify &&
    nextJob.status === 'error' &&
    !state.notifiedJobs.has(nextJob.id)
  ) {
    state.notifiedJobs.add(nextJob.id);
    toast(nextJob.error || 'The job failed.', 'error');
  }
}

function connectEvents() {
  const events = new EventSource('/api/events');

  events.addEventListener('hello', (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }
    applySnapshot(payload.state);
    if (Array.isArray(payload.logs)) replaceLogs(payload.logs);
    renderGlobal();
    renderResults();
  });

  events.addEventListener('reset', () => {
    clearLogs();
    hideActionNotices();
  });

  events.addEventListener('job', (event) => {
    try {
      applyJob(JSON.parse(event.data).job);
    } catch {
      /* ignore malformed event */
    }
  });

  events.addEventListener('progress', (event) => {
    let progress;
    try {
      progress = JSON.parse(event.data).progress;
    } catch {
      return;
    }
    if (!state.job) return;
    state.job.progress = progress;
    renderProgress();
  });

  events.addEventListener('result', (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!payload || !payload.action) return;
    state.results[payload.action] = payload.result;
    renderResults();
  });

  events.addEventListener('browser', (event) => {
    try {
      state.browser = JSON.parse(event.data).browser;
    } catch {
      return;
    }
    renderSidebar();
  });
}

// --- actions ---------------------------------------------------------------

function confirmAction({ title, body, confirmLabel = 'Continue', danger = false }) {
  const dialog = $('confirm-dialog');
  if (dialog.open) return Promise.resolve(false);

  $('confirm-title').textContent = title;
  $('confirm-body').textContent = body;

  const yes = $('confirm-yes');
  yes.textContent = confirmLabel;
  yes.className = `button ${danger ? 'danger' : 'primary'}`;
  dialog.returnValue = '';

  return new Promise((resolve) => {
    const done = () => {
      dialog.removeEventListener('close', done);
      resolve(dialog.returnValue === 'confirm');
    };
    dialog.addEventListener('close', done);
    dialog.showModal();
  });
}

function showRequestError(action, message) {
  if (action === 'list') {
    const banner = $('topics-error');
    banner.textContent = message;
    banner.hidden = false;
    $('topics-empty').hidden = true;
    $('topics-meta').hidden = true;
    $('topics-result').innerHTML = '';
  } else if (action === 'verify') {
    const banner = $('verify-error');
    banner.textContent = message;
    banner.hidden = false;
    $('verify-empty').hidden = true;
    $('verify-meta').hidden = true;
    $('verify-result').innerHTML = '';
  } else {
    const panel = $('run-result');
    panel.hidden = false;
    panel.innerHTML = `<div class="result-head"><h3>Could not start</h3><span class="badge error">Error</span></div>
      <p class="result-note">${escapeHtml(message)}</p>`;
  }
}

async function startJob(action) {
  if (!state.settings || (state.job && state.job.status === 'running')) return;

  if (action === 'run') {
    const values = state.settings.values;
    const courses = String(values.COURSES || '').trim() || 'all selected courses';
    const session = String(values.SESSION || '').trim();
    const confirmed = await confirmAction({
      title: 'Start a live run?',
      body: `This will submit acknowledgements for every pending topic in ${courses}${
        session ? ` (${session})` : ''
      }. The browser window opens and stays visible. Only continue for lectures that were actually delivered.`,
      confirmLabel: 'Start live run',
    });
    if (!confirmed) return;
  }

  try {
    const result = await api('/api/jobs', {
      method: 'POST',
      body: { action, values: state.settings.values },
    });
    applyJob(result.job, { notify: false });
    if (action === 'list') navigate('topics');
    else if (action === 'verify') navigate('verify');
    else navigate('run');
  } catch (error) {
    toast(error.message, 'error');
    showRequestError(action, error.message);
  }
}

async function stopJob() {
  if (!state.job || state.job.status !== 'running' || state.stopping) return;
  state.stopping = true;
  renderGlobal();
  try {
    await api('/api/stop', { method: 'POST', body: {} });
  } catch (error) {
    state.stopping = false;
    renderGlobal();
    toast(error.message, 'error');
  }
}

async function openBrowser() {
  if (!state.settings || state.browserBusy) return;
  state.browserBusy = true;
  state.browserAction = 'open';
  renderSidebar();
  try {
    const result = await api('/api/browser/open', {
      method: 'POST',
      body: { values: state.settings.values },
    });
    if (result && result.browser) state.browser = result.browser;
    toast(state.browser.open ? 'Browser is ready. Sign in there if needed.' : 'Browser opened.');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    state.browserBusy = false;
    state.browserAction = null;
    renderSidebar();
  }
}

async function closeBrowser() {
  if (!state.settings || state.browserBusy) return;
  state.browserBusy = true;
  state.browserAction = 'close';
  renderSidebar();
  try {
    const result = await api('/api/browser/close', {
      method: 'POST',
      body: { values: state.settings.values },
    });
    if (result && result.browser) state.browser = result.browser;
    toast('Browser closed. The saved session is kept.');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    state.browserBusy = false;
    state.browserAction = null;
    renderSidebar();
  }
}

async function restoreDefaults() {
  if (!state.settings) return;
  const confirmed = await confirmAction({
    title: 'Restore defaults?',
    body: 'Every field will show its built-in default. Nothing is written to the file until you press Save settings.',
    confirmLabel: 'Restore defaults',
  });
  if (!confirmed) return;

  const defaults = {};
  for (const group of state.settings.groups) {
    for (const field of group.fields) defaults[field.key] = field.default;
  }
  fillForm(defaults);
  toast('Defaults loaded. Save to apply them.');
}

// --- events ----------------------------------------------------------------

function bindEvents() {
  document.addEventListener('click', (event) => {
    const nav = event.target.closest('.nav-item');
    if (nav) {
      navigate(nav.dataset.view);
      return;
    }
    const goto = event.target.closest('[data-goto]');
    if (goto) navigate(goto.dataset.goto);
  });

  window.addEventListener('hashchange', () => {
    const view = location.hash.replace(/^#/, '');
    navigate(VIEWS[view] ? view : 'run', { replace: true });
  });

  $('start-run').addEventListener('click', () => startJob('run'));
  $('start-dry').addEventListener('click', () => startJob('dry'));
  $('scan-topics').addEventListener('click', () => startJob('list'));
  $('run-verify').addEventListener('click', () => startJob('verify'));
  $('stop-button').addEventListener('click', stopJob);
  $('open-browser').addEventListener('click', openBrowser);
  $('close-browser').addEventListener('click', closeBrowser);
  $('edit-settings').addEventListener('click', () => navigate('settings'));
  $('save-settings').addEventListener('click', saveSettings);
  $('discard-settings').addEventListener('click', discardChanges);
  $('defaults-settings').addEventListener('click', restoreDefaults);
  $('clear-log').addEventListener('click', clearLogs);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    saveSettings();
  });

  form.addEventListener('input', (event) => {
    const input = event.target.closest('[data-setting]');
    if (!input) return;
    if (input.type === 'checkbox') {
      const text = input.closest('.switch-row').querySelector('.switch-text');
      if (text) text.textContent = input.checked ? text.dataset.on : text.dataset.off;
    }
    $('settings-error').hidden = true;
    updateDirtyUI();
  });

  window.addEventListener('beforeunload', (event) => {
    if (!state.dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  setInterval(renderSidebar, 60000);
}

async function init() {
  bindEvents();

  const initial = location.hash.replace(/^#/, '');
  navigate(VIEWS[initial] ? initial : 'run', { replace: true });

  connectEvents();

  try {
    const [settings, snapshot] = await Promise.all([api('/api/settings'), api('/api/state')]);
    state.settings = settings;
    state.job = snapshot.job || null;
    state.browser = snapshot.browser || state.browser;
    state.results = snapshot.results || state.results;
    renderSettings();
    renderGlobal();
    renderResults();
  } catch (error) {
    showGlobalError(`Could not connect to the auto-ack server: ${error.message}`);
  }
}

init();
