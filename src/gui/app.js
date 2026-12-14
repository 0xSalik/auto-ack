'use strict';

/**
 * Native desktop interface for the acknowledgement tool.
 *
 * Run it through qode (npm run gui). Qt widgets are built directly; the job
 * engine lives in controller.js and the settings metadata in fields.js, so
 * this file only wires them to native controls.
 */

const {
  QApplication,
  QMainWindow,
  QStackedWidget,
  QGridLayout,
  QLineEdit,
  QComboBox,
  QCheckBox,
  QPushButton,
  QProgressBar,
  QTextEdit,
  QMessageBox,
  ButtonRole,
  QTextEditLineWrapMode,
  QSizePolicyPolicy,
  AlignmentFlag,
} = require('@nodegui/nodegui');

const pkg = require('../../package.json');
const fields = require('./fields');
const store = require('./store');
const headless = require('./headless');
const { createController } = require('./controller');
const { STYLESHEET } = require('./theme');
const ui = require('./ui');

const {
  keep,
  column,
  row,
  widget,
  label,
  wrappedLabel,
  hint,
  button,
  divider,
  card,
  metric,
  table,
  fillTable,
  fitTable,
  scrollPage,
  pageHeader,
  mutedLine,
  statusDot,
} = ui;

const ACTION_PROGRESS = {
  starting: 'Starting ...',
  scan: 'Scanning the portal ...',
  submit: 'Submitting acknowledgements',
  dry: 'Filling acknowledgement forms',
  done: 'Finished',
};

function formatDuration(ms) {
  const total = Math.round((Number(ms) || 0) / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function clock(iso) {
  try {
    return new Date(iso).toLocaleTimeString('en-GB', { hour12: false });
  } catch {
    return '';
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function selectionSummary(values) {
  const courses = String(values.COURSES || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const scope = courses.length ? courses.join(', ') : 'every course';
  return `${values.SESSION || 'portal default session'} — ${scope}`;
}

function confirmLiveRun(parent, values) {
  const box = new QMessageBox(parent);
  box.setWindowTitle('Start live run');
  box.setText('Submit acknowledgements for pending topics?');
  box.setInformativeText(
    `${selectionSummary(values)}\n\n` +
      `Rating ${values.RATING}, ${values.DELIVERED === 'true' ? 'delivered' : 'not delivered'}. ` +
      'The portal cannot undo an acknowledgement. A dry run fills the same forms without submitting.'
  );
  const start = keep(new QPushButton());
  start.setText('Start live run');
  const cancel = keep(new QPushButton());
  cancel.setText('Cancel');
  box.addButton(start, ButtonRole.AcceptRole);
  box.addButton(cancel, ButtonRole.RejectRole);
  cancel.setDefault(true);
  // NodeGui's QMessageBox returns an opaque code for custom buttons, so track
  // the accepted click directly instead of comparing exec()'s result.
  let confirmed = false;
  start.addEventListener('clicked', () => {
    confirmed = true;
  });
  box.exec();
  box.close();
  return confirmed;
}

function message(parent, text, title = 'auto-ack') {
  const box = new QMessageBox(parent);
  box.setWindowTitle(title);
  box.setText(text);
  const ok = keep(new QPushButton());
  ok.setText('OK');
  box.addButton(ok, ButtonRole.AcceptRole);
  ok.setDefault(true);
  box.exec();
  box.close();
}

function start() {
  const qApp = QApplication.instance();
  qApp.setStyleSheet(STYLESHEET);
  QApplication.setApplicationDisplayName('auto-ack');

  const win = keep(new QMainWindow());
  win.setWindowTitle('auto-ack');
  win.resize(1160, 800);
  win.setMinimumSize(980, 660);

  const root = widget(row({ spacing: 0 }), 'root');
  const stack = keep(new QStackedWidget());
  stack.setObjectName('content');

  const navButtons = [];
  const state = {
    running: false,
    launching: null,
    openingBrowser: false,
  };

  let settingsPage = null;

  const controller = createController({
    quiet: true,
    onEvent: (event) => handleEvent(event),
  });

  // ---------------------------------------------------------------- sidebar
  const sidebar = widget(column({ spacing: 0, margins: [18, 22, 18, 16] }), 'sidebar');
  sidebar.setFixedWidth(212);
  sidebar.setSizePolicy(QSizePolicyPolicy.Fixed, QSizePolicyPolicy.Expanding);

  const sidebarLayout = sidebar.layout();
  sidebarLayout.addWidget(label('auto-ack', 'brand'));
  sidebarLayout.addWidget(label('portal acknowledgements', 'brandSub'));
  sidebarLayout.addSpacing(26);
  sidebarLayout.addWidget(label('WORKSPACE', 'section'));
  sidebarLayout.addSpacing(8);

  const navigation = [
    { title: 'Run', page: 0 },
    { title: 'Topics', page: 1 },
    { title: 'Verify', page: 2 },
  ];

  for (const entry of navigation) {
    const view = button(entry.title, { objectName: 'nav' });
    view.setCheckable(true);
    view.addEventListener('clicked', () => selectPage(entry.page));
    navButtons[entry.page] = view;
    sidebarLayout.addWidget(view);
    sidebarLayout.addSpacing(2);
  }

  sidebarLayout.addSpacing(20);
  sidebarLayout.addWidget(label('CONFIGURE', 'section'));
  sidebarLayout.addSpacing(8);

  const settingsNav = button('Settings', { objectName: 'nav' });
  settingsNav.setCheckable(true);
  settingsNav.addEventListener('clicked', () => selectPage(3));
  navButtons[3] = settingsNav;
  sidebarLayout.addWidget(settingsNav);
  sidebarLayout.addStretch(1);

  const browserDot = statusDot();
  const browserStatus = label('Browser closed', 'sidebarStatus');
  const browserCookie = label('No saved session', 'sidebarMinor');
  browserCookie.setWordWrap(true);
  const browserLink = button('Open browser', { objectName: 'sidebarLink', onClick: toggleBrowser });
  const statusRow = row({ spacing: 8 });
  statusRow.addWidget(browserDot, 0, AlignmentFlag.AlignVCenter);
  statusRow.addWidget(browserStatus, 1);
  sidebarLayout.addWidget(widget(statusRow));
  sidebarLayout.addSpacing(3);
  sidebarLayout.addWidget(browserCookie);
  sidebarLayout.addSpacing(6);
  sidebarLayout.addWidget(browserLink);
  sidebarLayout.addSpacing(16);
  sidebarLayout.addWidget(divider('sidebarDivider'));
  sidebarLayout.addSpacing(10);
  sidebarLayout.addWidget(label(`v${pkg.version}`, 'version'));

  // ------------------------------------------------------------------ pages
  const run = buildRunPage();

  const pages = [run.page, null, null, null];
  const topics = buildTopicsPage();
  pages[1] = topics.page;
  const verify = buildVerifyPage();
  pages[2] = verify.page;
  settingsPage = buildSettingsPage();
  pages[3] = settingsPage.page;

  for (const page of pages) stack.addWidget(page);

  root.layout().addWidget(sidebar);
  root.layout().addWidget(stack, 1);
  win.setCentralWidget(root);

  // Hide the raw frame around the scroll area's viewport.
  stack.setStyleSheet('QFrame#content { border: 0; background: transparent; }');

  selectPage(0);
  updateBrowser(controller.snapshot().browser);
  settingsPage.load();
  enableHeadlessIfReady();
  updateConfigLine();
  refreshRunButtons();
  run.setStatus('Idle', 'idle');

  win.show();

  function selectPage(index) {
    stack.setCurrentIndex(index);
    for (let i = 0; i < navButtons.length; i += 1) {
      if (navButtons[i]) navButtons[i].setChecked(i === index);
    }
    if (index === 0) updateConfigLine();
  }

  // ------------------------------------------------------------ page: run
  function buildRunPage() {
    const content = column({ spacing: 16, margins: [28, 24, 28, 32] });
    const status = label('Idle', '');
    const header = pageHeader(
      'Run acknowledgements',
      'Fill every pending topic live, or rehearse the whole flow without submitting.',
      status
    );
    content.addLayout(header);

    const configLine = mutedLine('');
    content.addWidget(configLine);

    const session = card({
      title: 'Session',
      description: 'One job runs at a time. A live run asks for confirmation first.',
    });

    const actionRow = row({ spacing: 8 });
    const startButton = button('Start live run', {
      objectName: 'primary',
      onClick: () => requestRun('run'),
    });
    const dryButton = button('Dry run', { onClick: () => requestRun('dry') });
    const stopButton = button('Stop', { objectName: 'danger', enabled: false, onClick: stopJob });
    const portalButton = button('Open portal browser', { onClick: toggleBrowser });
    actionRow.addWidget(startButton);
    actionRow.addWidget(dryButton);
    actionRow.addWidget(stopButton);
    actionRow.addStretch(1);
    actionRow.addWidget(portalButton);
    session.body.addLayout(actionRow);

    const progress = keep(new QProgressBar());
    progress.setRange(0, 1);
    progress.setValue(0);
    progress.setTextVisible(false);
    session.body.addWidget(progress);

    const progressText = label('Idle. Nothing is running.', 'muted');
    progressText.setWordWrap(true);
    session.body.addWidget(progressText);
    session.body.addSpacing(4);

    const metricsRow = row({ spacing: 20 });
    const pendingMetric = metric('Pending');
    const submittedMetric = metric('Submitted');
    const failedMetric = metric('Failed');
    const skippedMetric = metric('Skipped');
    const elapsedMetric = metric('Elapsed');
    for (const item of [pendingMetric, submittedMetric, failedMetric, skippedMetric, elapsedMetric]) {
      item.value.setText('—');
      metricsRow.addWidget(item.view, 1);
    }
    session.body.addLayout(metricsRow);
    content.addWidget(session.frame);

    const results = card({
      title: 'Last run',
      description: 'Per-course outcome of the most recent run in this window.',
    });
    const resultsEmpty = mutedLine('No run yet.');
    const resultsTable = table(['Course', 'Submitted', 'Failed', 'Durations']);
    resultsTable.setMinimumHeight(132);
    resultsTable.hide();
    results.body.addWidget(resultsEmpty);
    results.body.addWidget(resultsTable, 1);
    content.addWidget(results.frame);

    const activity = card({
      title: 'Activity',
      description: 'The same lines the CLI writes, including retries and timings.',
    });
    const logView = keep(new QTextEdit());
    logView.setObjectName('log');
    logView.setReadOnly(true);
    logView.setAcceptRichText(true);
    logView.setLineWrapMode(QTextEditLineWrapMode.WidgetWidth);
    logView.setMinimumHeight(230);
    activity.body.addWidget(logView, 1);
    content.addWidget(activity.frame);

    const page = scrollPage(content);

    function setStatus(text, kind = 'idle') {
      const palette = {
        idle: ['#e2e8f0', '#475569'],
        running: ['#eff6ff', '#1d4ed8'],
        success: ['#dcfce7', '#166534'],
        warning: ['#fef3c7', '#92400e'],
        error: ['#fee2e2', '#991b1b'],
      }[kind] || ['#f1f5f9', '#475569'];
      status.setText(text.toUpperCase());
      status.setStyleSheet(
        `background: ${palette[0]}; color: ${palette[1]}; border-radius: 10px;` +
          ' font-size: 10px; font-weight: 700; padding: 5px 10px;'
      );
    }

    function renderRunResult(summary) {
      const dry = Boolean(summary.dryRun);
      const headers = ['COURSE', dry ? 'FILLED' : 'SUBMITTED', 'FAILED', 'DURATIONS'];
      submittedMetric.name.setText(headers[1]);
      if (resultsTable.headerItems && resultsTable.headerItems[1]) {
        resultsTable.headerItems[1].setText(headers[1]);
      }

      pendingMetric.value.setText(String(summary.total));
      submittedMetric.value.setText(String(summary.submitted));
      failedMetric.value.setText(String(summary.failed));
      skippedMetric.value.setText(String(summary.skipped));
      elapsedMetric.value.setText(formatDuration(summary.elapsedMs));
      progress.setRange(0, 1);
      progress.setValue(1);

      const perCourse = Array.isArray(summary.perCourse) ? summary.perCourse : [];
      if (!summary.total || !perCourse.length) {
        resultsTable.hide();
        resultsEmpty.show();
        resultsEmpty.setText(
          summary.total
            ? `${dry ? 'Filled' : 'Submitted'} ${summary.submitted} of ${summary.total} pending topics.`
            : 'Nothing was pending. Every topic is already acknowledged.'
        );
        return;
      }

      const rows = perCourse.map((entry) => {
        const durations = Object.entries(entry.durations || {})
          .map(([value, count]) => `${count}x${value} min`)
          .join(', ');
        return [entry.course, entry.submitted, entry.failed, durations];
      });
      fillTable(resultsTable, headers, rows, { stretches: [3] });
      fitTable(resultsTable, rows.length, 8);
      resultsTable.setColumnWidth(0, 240);
      resultsTable.setColumnWidth(1, 90);
      resultsTable.setColumnWidth(2, 70);
      resultsEmpty.hide();
      resultsTable.show();
    }

    function clearLog() {
      logView.clear();
    }

    function resetRunResult() {
      pendingMetric.value.setText('—');
      submittedMetric.name.setText('SUBMITTED');
      submittedMetric.value.setText('—');
      failedMetric.value.setText('—');
      skippedMetric.value.setText('—');
      elapsedMetric.value.setText('—');
      resultsTable.hide();
      resultsEmpty.show();
      resultsEmpty.setText('Waiting for the run to finish ...');
      clearLog();
      progress.setRange(0, 1);
      progress.setValue(0);
    }

    function setProgress(event) {
      const phase = event.phase;
      if (phase === 'scan' || phase === 'starting') {
        progress.setRange(0, 0);
        progressText.setText(
          phase === 'scan' ? ACTION_PROGRESS.scan : 'Opening the portal browser ...'
        );
        return;
      }
      if (phase === 'submit' || phase === 'dry') {
        const total = Number(event.total) || 0;
        progress.setRange(0, Math.max(total, 1));
        progress.setValue(Math.min(Number(event.done) || 0, Math.max(total, 1)));
        progressText.setText(
          `${ACTION_PROGRESS[phase]} — ${event.done || 0} of ${total}` +
            (event.course ? ` · ${event.course}` : '')
        );
        return;
      }
      if (phase === 'done') {
        progress.setRange(0, 1);
        progress.setValue(1);
      }
    }

    return {
      page,
      setStatus,
      renderRunResult,
      resetRunResult,
      setProgress,
      clearLog,
      logView,
      startButton,
      dryButton,
      stopButton,
      portalButton,
      progressText,
      configLine,
    };
  }

  // --------------------------------------------------------------- page: topics
  function buildTopicsPage() {
    const content = column({ spacing: 14, margins: [28, 24, 28, 24] });
    const scanButton = button('Scan pending', {
      objectName: 'primary',
      onClick: () => startJob('list'),
    });
    content.addLayout(
      pageHeader(
        'Topics',
        'Pending topics and the duration each one would receive.',
        scanButton
      )
    );

    const meta = mutedLine('No scan yet. Scan the portal to see what is pending.');
    content.addWidget(meta);

    const banner = wrappedLabel('', 'successText');
    banner.hide();
    content.addWidget(banner);

    const pending = card({ title: 'Pending topics' });
    const empty = mutedLine('Nothing has been scanned yet.');
    const topicsTable = table(['Course', 'Type', 'Topic', 'Duration']);
    topicsTable.setMinimumHeight(220);
    topicsTable.hide();
    pending.body.addWidget(empty);
    pending.body.addWidget(topicsTable);
    content.addWidget(pending.frame);
    content.addStretch(1);

    function render(data) {
      meta.setText(
        `${data.total} pending topic${data.total === 1 ? '' : 's'} · scanned at ${clock(
          new Date().toISOString()
        )}`
      );
      banner.hide();

      if (!data.total) {
        topicsTable.hide();
        empty.show();
        empty.setText('Everything is acknowledged. There are no pending topics.');
        banner.setText('All caught up. The portal shows 0 pending acknowledgements.');
        banner.show();
        return;
      }

      const rows = [];
      for (const course of data.courses || []) {
        for (const topic of course.topics || []) {
          rows.push([
            course.course,
            course.lab ? 'Lab' : 'Theory',
            topic.topic,
            `${topic.duration} min`,
          ]);
        }
      }
      fillTable(topicsTable, ['Course', 'Type', 'Topic', 'Duration'], rows, {
        stretches: [2],
      });
      fitTable(topicsTable, rows.length);
      topicsTable.setColumnWidth(0, 260);
      topicsTable.setColumnWidth(1, 80);
      topicsTable.setColumnWidth(3, 90);
      empty.hide();
      topicsTable.show();
    }

    function markScanning() {
      meta.setText('Scanning the portal ...');
      banner.hide();
    }

    return { page: widget(content, 'page'), scanButton, meta, render, markScanning };
  }

  // --------------------------------------------------------------- page: verify
  function buildVerifyPage() {
    const content = column({ spacing: 14, margins: [28, 24, 28, 24] });
    const verifyButton = button('Run check', {
      objectName: 'primary',
      onClick: () => startJob('verify'),
    });
    content.addLayout(
      pageHeader(
        'Verify',
        'Read-only check of pending counts per course. Nothing is submitted.',
        verifyButton
      )
    );

    const meta = mutedLine('No check yet.');
    content.addWidget(meta);

    const banner = wrappedLabel('', 'successText');
    banner.hide();
    content.addWidget(banner);

    const report = card({ title: 'Pending per course' });
    const empty = mutedLine('Run a check to see pending acknowledgements by course.');
    const verifyTable = table(['Course', 'Type', 'Pending', 'Durations']);
    verifyTable.setMinimumHeight(220);
    verifyTable.hide();
    report.body.addWidget(empty);
    report.body.addWidget(verifyTable);
    content.addWidget(report.frame);
    content.addStretch(1);

    function render(data) {
      meta.setText(
        `${data.total} pending acknowledgment${data.total === 1 ? '' : 's'} in total · checked at ${clock(
          new Date().toISOString()
        )}`
      );
      banner.hide();

      if (!data.rows || !data.rows.length) {
        verifyTable.hide();
        empty.show();
        empty.setText('No courses were returned by the portal.');
        return;
      }

      const rows = data.rows.map((entry) => [
        entry.course,
        entry.lab ? 'Lab' : 'Theory',
        entry.pending,
        (entry.durations || []).map((value) => `${value} min`).join(', '),
      ]);
      fillTable(verifyTable, ['Course', 'Type', 'Pending', 'Durations'], rows, {
        stretches: [3],
      });
      fitTable(verifyTable, rows.length);
      verifyTable.setColumnWidth(0, 280);
      verifyTable.setColumnWidth(1, 80);
      verifyTable.setColumnWidth(2, 80);
      empty.hide();
      verifyTable.show();

      if (!data.total) {
        banner.setText('Everything is acknowledged. The portal shows 0 pending across all courses.');
        banner.show();
      }
    }

    function markChecking() {
      meta.setText('Checking pending acknowledgements ...');
      banner.hide();
    }

    return { page: widget(content, 'page'), verifyButton, meta, render, markChecking };
  }

  // -------------------------------------------------------------- page: settings
  function buildSettingsPage() {
    const content = column({ spacing: 16, margins: [28, 24, 28, 32] });
    const saveButton = button('Save settings', {
      objectName: 'primary',
      enabled: false,
      onClick: save,
    });
    content.addLayout(
      pageHeader(
        'Settings',
        'Every portal and run value used by the CLI. Saving writes .env and keeps its comments.',
        saveButton
      )
    );

    const error = wrappedLabel('', 'errorText');
    error.hide();
    const success = wrappedLabel('', 'successText');
    success.hide();
    content.addWidget(error);
    content.addWidget(success);

    const entries = new Map();
    let loading = false;

    function changed() {
      if (!loading) setDirty(true);
    }

    for (const group of fields.GROUPS) {
      const section = card({ title: group.title, description: group.description });
      const grid = new QGridLayout();
      grid.setHorizontalSpacing(22);
      grid.setVerticalSpacing(16);
      grid.setColumnStretch(0, 1);
      grid.setColumnStretch(1, 1);

      let rowIndex = 0;
      let columnIndex = 0;
      for (const field of group.fields) {
        const span = field.wide ? 2 : 1;
        if (span === 2 && columnIndex === 1) {
          rowIndex += 1;
          columnIndex = 0;
        }
        grid.addWidget(fieldCell(field, entries, changed), rowIndex, columnIndex, 1, span);
        if (span === 2) {
          rowIndex += 1;
          columnIndex = 0;
        } else {
          columnIndex += 1;
          if (columnIndex === 2) {
            rowIndex += 1;
            columnIndex = 0;
          }
        }
      }

      section.body.addLayout(grid);
      content.addWidget(section.frame);
    }

    const dirtyStatus = label('', 'muted');
    const bottomSave = button('Save settings', {
      objectName: 'primary',
      enabled: false,
      onClick: save,
    });
    const actions = row({ spacing: 8 });
    actions.addWidget(dirtyStatus, 1);
    actions.addWidget(button('Reload from file', { onClick: load }));
    actions.addWidget(bottomSave);
    content.addLayout(actions);

    const page = scrollPage(content);

    function setDirty(dirty) {
      saveButton.setEnabled(dirty);
      bottomSave.setEnabled(dirty);
      dirtyStatus.setText(dirty ? 'Unsaved changes.' : '');
      if (dirty) {
        error.hide();
        success.hide();
      }
    }

    function load() {
      const result = store.effective();
      const overrides = new Set(result.shellOverrides);
      loading = true;
      for (const [key, entry] of entries) {
        entry.write(result.values[key] ?? '');
        entry.note.setVisible(overrides.has(key));
      }
      loading = false;
      setDirty(false);
      error.hide();
      success.hide();
      updateConfigLine();
    }

    function collect() {
      const values = {};
      for (const [key, entry] of entries) values[key] = entry.read();
      return store.pick(values);
    }

    function showError(text) {
      success.hide();
      error.setText(text);
      error.show();
    }

    function showSuccess(text) {
      error.hide();
      success.setText(text);
      success.show();
    }

    function save() {
      const values = collect();
      const problem = store.check(values);
      if (problem) {
        showError(problem);
        return;
      }
      try {
        const result = store.save(values);
        load();
        showSuccess(
          `Saved ${result.keys.length} values to ${store.displayPath(result.file)}. ` +
            'New runs use them immediately.'
        );
      } catch (saveError) {
        showError(`Could not save settings: ${saveError.message}`);
      }
    }

    return {
      page,
      load,
      save,
      collect,
      showError,
      showSuccess,
      entries,
      isDirty: () => saveButton.isEnabled(),
    };
  }

  // --------------------------------------------------------------- settings controls
  function fieldCell(field, entries, onChange) {
    const cell = column({ spacing: 4 });
    const unit = field.suffix ? ` (${field.suffix})` : '';
    cell.addWidget(label(`${field.label}${unit}${field.required ? ' *' : ''}`, 'fieldLabel'));

    let control;
    let read;
    let write;

    if (field.type === 'select') {
      const combo = keep(new QComboBox());
      for (const option of field.options) combo.addItem(undefined, option.label);
      combo.addEventListener('currentIndexChanged', onChange);
      control = combo;
      read = () => {
        const index = Math.max(0, combo.currentIndex());
        return field.options[index] ? field.options[index].value : '';
      };
      write = (value) => {
        const index = field.options.findIndex((option) => option.value === String(value));
        combo.setCurrentIndex(index >= 0 ? index : 0);
      };
    } else if (field.type === 'boolean') {
      const check = keep(new QCheckBox());
      const sync = () => {
        check.setText(check.isChecked() ? field.onLabel || 'Enabled' : field.offLabel || 'Disabled');
      };
      check.addEventListener('toggled', () => {
        sync();
        onChange();
      });
      control = check;
      read = () => (check.isChecked() ? 'true' : 'false');
      write = (value) => {
        check.setChecked(String(value) === 'true');
        sync();
      };
    } else {
      const edit = keep(new QLineEdit());
      if (field.placeholder) edit.setPlaceholderText(field.placeholder);
      else if (field.type === 'number') edit.setPlaceholderText('0');
      else if (field.type === 'date') edit.setPlaceholderText('YYYY-MM-DD');
      edit.addEventListener('textChanged', onChange);
      control = edit;
      read = () => edit.text();
      write = (value) => edit.setText(value);
    }

    cell.addWidget(control);

    if (field.hint) cell.addWidget(hint(field.hint));

    const note = wrappedLabel('Set by the shell environment. Saved value is ignored.', 'errorText');
    note.hide();
    cell.addWidget(note);

    entries.set(field.key, { field, read, write, note });
    return widget(cell);
  }

  // ------------------------------------------------------------------ actions
  /**
   * After the first successful sign-in, hide the browser automatically — but
   * only when the user has not chosen a HEADLESS value themselves.
   */
  function enableHeadlessIfReady() {
    try {
      const enabled = headless.enableIfReady({
        browser: controller.snapshot().browser,
        dirty: settingsPage.isDirty(),
      });
      if (enabled) settingsPage.load();
      return enabled;
    } catch {
      return false;
    }
  }

  async function openBrowserForSignIn() {
    if (state.openingBrowser) return;
    state.openingBrowser = true;
    try {
      await controller.openBrowser();
    } catch (error) {
      message(win, error.message, 'Sign in');
    } finally {
      state.openingBrowser = false;
    }
  }

  function startJob(action) {
    if (state.running) return;

    const values = store.effective().values;
    const problem = store.check(values);
    if (problem) {
      settingsPage.showError(problem);
      message(
        win,
        `Settings need attention before the portal can be used.\n\n${problem}`,
        'Check settings'
      );
      return;
    }

    state.launching = action;
    try {
      controller.start(action);
    } catch (error) {
      state.launching = null;
      message(win, error.message, 'Could not start');
      return;
    }

    if (action === 'list') topics.markScanning();
    if (action === 'verify') verify.markChecking();
  }

  function requestRun(action) {
    if (state.running) return;
    const values = store.effective().values;
    const problem = store.check(values);
    if (problem) {
      settingsPage.showError(problem);
      message(
        win,
        `Settings need attention before the portal can be used.\n\n${problem}`,
        'Check settings'
      );
      return;
    }
    if (action === 'run' && !confirmLiveRun(win, values)) return;
    startJob(action);
  }

  function stopJob() {
    if (controller.stop()) {
      run.progressText.setText('Stopping after the current step ...');
    }
  }

  async function toggleBrowser() {
    try {
      const info = controller.snapshot().browser;
      if (info.open) await controller.closeBrowser();
      else await controller.openBrowser();
    } catch (error) {
      message(win, error.message, 'Browser');
    }
  }

  function updateBrowser(info) {
    browserStatus.setText(info.open ? 'Browser open' : 'Browser closed');
    browserDot.setStyleSheet(
      `background: ${info.open ? '#22c55e' : '#64748b'}; border-radius: 4px;`
    );
    browserLink.setText(info.open ? 'Close browser' : 'Open browser');
    run.portalButton.setText(info.open ? 'Close portal browser' : 'Open portal browser');
    browserCookie.setText(
      info.cookieAt ? `Session saved ${clock(info.cookieAt)}` : 'No saved session yet'
    );
  }

  function updateConfigLine() {
    try {
      const values = store.effective().values;
      const courses = String(values.COURSES || '')
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean);
      run.configLine.setText(
        `${values.SESSION || 'portal default session'} · ` +
          `${courses.length ? `${courses.length} course${courses.length === 1 ? '' : 's'} selected` : 'all courses'} · ` +
          `rating ${values.RATING} · theory ${values.DURATION_THEORY}/${values.DURATION_THEORY_LATE} min · ` +
          `lab ${values.DURATION_LAB}/${values.DURATION_LAB_LATE} min · cutoff ${values.LATE_CUTOFF} · ` +
          `${values.HEADLESS === 'true' ? 'headless browser' : 'visible browser'}`
      );
    } catch {
      run.configLine.setText('Configuration could not be read. Check the Settings page.');
    }
  }

  function refreshRunButtons() {
    const running = state.running;
    run.startButton.setEnabled(!running);
    run.dryButton.setEnabled(!running);
    run.portalButton.setEnabled(!running);
    run.stopButton.setEnabled(running);
    topics.scanButton.setEnabled(!running);
    verify.verifyButton.setEnabled(!running);
    browserLink.setEnabled(!running);
  }

  // ------------------------------------------------------------- controller events
  function handleEvent(event) {
    switch (event.type) {
      case 'reset':
        if (state.launching === 'run' || state.launching === 'dry') {
          run.resetRunResult();
        } else {
          run.clearLog();
        }
        break;

      case 'log': {
        // The shared logger already prefixes each line with its own clock.
        const escaped = escapeHtml(event.line).replace(/^ +/, (spaces) =>
          '&nbsp;'.repeat(spaces.length)
        );
        run.logView.append(`<span>${escaped}</span>`);
        // QTextEdit has no cursor helpers in NodeGui; scroll through the
        // scrollbar instead.
        const bar = run.logView.verticalScrollBar();
        bar.setValue(bar.maximum());
        break;
      }

      case 'progress':
        run.setProgress(event.progress || {});
        break;

      case 'result':
        if (event.action === 'run' || event.action === 'dry') {
          run.renderRunResult(event.result.data);
        } else if (event.action === 'list') {
          topics.render(event.result.data);
        } else if (event.action === 'verify') {
          verify.render(event.result.data);
        }
        break;

      case 'browser':
        updateBrowser(event.browser);
        break;

      case 'job': {
        const job = event.job;
        state.running = Boolean(job && job.status === 'running');
        if (!job) break;
        if (job.status === 'running') {
          run.setStatus('Running', 'running');
          run.progressText.setText(ACTION_PROGRESS.starting);
        } else if (job.status === 'done') {
          run.setStatus('Finished', 'success');
          run.progressText.setText(
            job.action === 'list'
              ? 'Scan finished.'
              : job.action === 'verify'
                ? 'Check finished.'
                : 'Finished. Review the per-course result above.'
          );
          if (enableHeadlessIfReady()) {
            updateConfigLine();
            run.progressText.setText(
              'Signed in. Future runs will hide the browser window (change this in Settings → Browser).'
            );
            if (controller.snapshot().browser.open) {
              controller.closeBrowser().catch(() => {});
            }
          }
        } else if (job.status === 'stopped') {
          run.setStatus('Stopped', 'warning');
          run.progressText.setText('Stopped. Acknowledged topics are kept; a re-run is safe.');
        } else if (job.status === 'error') {
          if (/^Login required/.test(job.error || '')) {
            run.setStatus('Sign in', 'warning');
            run.progressText.setText(
              'Sign in in the browser window, then start the run again. Future runs will stay hidden.'
            );
            openBrowserForSignIn();
          } else {
            run.setStatus('Failed', 'error');
            run.progressText.setText(job.error || 'The job failed. See the activity log.');
          }
        }

        if (job.status === 'error' || job.status === 'stopped') {
          const suffix = job.status === 'error' ? `failed: ${job.error}` : 'stopped.';
          if (job.action === 'list') topics.meta.setText(`Scan ${suffix}`);
          if (job.action === 'verify') verify.meta.setText(`Check ${suffix}`);
        }
        if (job.status !== 'running') state.launching = null;
        refreshRunButtons();
        break;
      }

      default:
        break;
    }
  }

  // -------------------------------------------------------------- close handling
  let closing = false;
  let pump = null;

  qApp.setQuitOnLastWindowClosed(false);
  qApp.addEventListener('lastWindowClosed', async () => {
    if (closing) return;
    closing = true;
    await controller.shutdown();
    stopPump();
    qApp.quit();
    process.exit(0);
  });

  /**
   * Qt's exec() loop starves Playwright's timers under qode; pumping the event
   * queue from the Node loop keeps both the window and the job responsive.
   */
  function startPump() {
    if (pump) return;
    pump = setInterval(() => qApp.processEvents(), 16);
  }

  function stopPump() {
    if (!pump) return;
    clearInterval(pump);
    pump = null;
  }

  const app = {
    win,
    pages: { run, topics, verify, settings: settingsPage },
    controller,
    selectPage,
    startPump,
    stopPump,
    qApp,
  };
  global.__autoAck = app;
  return app;
}

function run() {
  const app = start();
  app.startPump();
}

if (require.main === module) run();

module.exports = { start, run };
