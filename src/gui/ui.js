'use strict';

/**
 * Small factory functions around NodeGui's Qt widgets. Keeping the repetitive
 * layout code here makes the pages read like the interface they build.
 */

const {
  QWidget,
  QBoxLayout,
  Direction,
  QLabel,
  QPushButton,
  QFrame,
  QTableWidget,
  QTableWidgetItem,
  QHeaderViewResizeMode,
  QScrollArea,
  QBrush,
  QColor,
  EditTrigger,
  SelectionMode,
  AlignmentFlag,
  FocusPolicy,
  QSizePolicyPolicy,
} = require('@nodegui/nodegui');

const { COLORS } = require('./theme');

// Qt owns the native objects, but NodeGui requires the JavaScript wrappers to
// stay reachable or they get collected while still on screen.
const retained = [];

function keep(view) {
  retained.push(view);
  return view;
}

function box(direction, { spacing = 0, margins = [0, 0, 0, 0] } = {}) {
  const layout = new QBoxLayout(direction);
  layout.setSpacing(spacing);
  layout.setContentsMargins(margins[0], margins[1], margins[2], margins[3]);
  return layout;
}

function column(options) {
  return box(Direction.TopToBottom, options);
}

function row(options) {
  return box(Direction.LeftToRight, options);
}

function widget(layout, objectName) {
  const view = new QWidget();
  if (objectName) view.setObjectName(objectName);
  view.setLayout(layout);
  return keep(view);
}

function label(text = '', objectName) {
  const view = new QLabel();
  view.setText(text);
  if (objectName) view.setObjectName(objectName);
  return keep(view);
}

function wrappedLabel(text = '', objectName) {
  const view = label(text, objectName);
  view.setWordWrap(true);
  view.setSizePolicy(QSizePolicyPolicy.Expanding, QSizePolicyPolicy.Preferred);
  return view;
}

function hint(text) {
  return wrappedLabel(text, 'hint');
}

function button(text, { objectName, onClick, enabled = true } = {}) {
  const view = new QPushButton();
  view.setText(text);
  if (objectName) view.setObjectName(objectName);
  view.setEnabled(enabled);
  if (onClick) view.addEventListener('clicked', onClick);
  return keep(view);
}

function divider(objectName = 'divider') {
  const view = new QWidget();
  view.setObjectName(objectName);
  view.setFixedHeight(1);
  return keep(view);
}

function card({ title, description, right } = {}) {
  const frame = new QFrame();
  keep(frame);
  frame.setObjectName('card');
  const layout = column({ spacing: 0, margins: [20, 17, 20, 19] });
  frame.setLayout(layout);

  if (title || right) {
    const head = row({ spacing: 12 });
    const copy = column({ spacing: 2 });
    if (title) copy.addWidget(label(title, 'cardTitle'));
    if (description) copy.addWidget(wrappedLabel(description, 'muted'));
    head.addWidget(widget(copy), 1);
    if (right) head.addWidget(right, 0, AlignmentFlag.AlignTop);
    layout.addLayout(head);
    layout.addSpacing(description ? 14 : 12);
  }

  const body = column({ spacing: 12 });
  layout.addLayout(body);
  return { frame, body, layout };
}

function badge(text, kind = 'neutral') {
  const palette = {
    neutral: ['#f1f5f9', '#475569'],
    theory: ['#eff6ff', '#1d4ed8'],
    lab: ['#fef3c7', '#92400e'],
    success: ['#dcfce7', '#166534'],
    warning: ['#fef3c7', '#92400e'],
    error: ['#fee2e2', '#991b1b'],
    accent: ['#eff6ff', '#1d4ed8'],
  }[kind] || ['#f1f5f9', '#475569'];

  const view = label(String(text).toUpperCase(), 'badge');
  view.setStyleSheet(
    `background: ${palette[0]}; color: ${palette[1]}; border-radius: 4px;` +
      ' font-size: 9px; font-weight: 700; padding: 2px 6px;'
  );
  return view;
}

function fact(labelText, { valueObjectName = '', labelObjectName = 'section' } = {}) {
  const value = wrappedLabel('', valueObjectName);
  const name = label(labelText.toUpperCase(), labelObjectName);
  const copy = column({ spacing: 2 });
  copy.addWidget(name);
  copy.addWidget(value);
  const view = widget(copy);
  return { view, value, name };
}

function metric(labelText) {
  return fact(labelText, { valueObjectName: 'metricValue', labelObjectName: 'metricLabel' });
}

function table(headers) {
  const view = keep(new QTableWidget(0, headers.length));
  const headerBrush = new QBrush(new QColor('#334155'));
  view.headerItems = [];
  headers.forEach((header, index) => {
    const item = new QTableWidgetItem(header.toUpperCase());
    item.setForeground(headerBrush);
    item.setTextAlignment(AlignmentFlag.AlignLeft | AlignmentFlag.AlignVCenter);
    view.setHorizontalHeaderItem(index, item);
    view.headerItems.push(item);
  });
  view.verticalHeader().hide();
  view.verticalHeader().setDefaultSectionSize(32);
  view.setShowGrid(false);
  view.setWordWrap(false);
  view.setEditTriggers(EditTrigger.NoEditTriggers);
  view.setSelectionMode(SelectionMode.SingleSelection);
  view.setFocusPolicy(FocusPolicy.NoFocus);
  view.horizontalHeader().setHighlightSections(false);
  view.horizontalHeader().setSectionsClickable(false);
  view.horizontalHeader().setDefaultSectionSize(120);
  for (let i = 0; i < headers.length; i += 1) {
    view.horizontalHeader().setSectionResizeMode(i, QHeaderViewResizeMode.Interactive);
  }
  return view;
}

function fillTable(view, headers, rows, { stretches = [] } = {}) {
  view.clearContents();
  view.setRowCount(rows.length);

  const itemBrush = new QBrush(new QColor(COLORS.text));
  for (let r = 0; r < rows.length; r += 1) {
    const cells = rows[r];
    for (let c = 0; c < cells.length; c += 1) {
      const cell = new QTableWidgetItem(String(cells[c]));
      cell.setForeground(itemBrush);
      cell.setTextAlignment(
        c > 0 && /^\d+$/.test(String(cells[c]))
          ? AlignmentFlag.AlignRight | AlignmentFlag.AlignVCenter
          : AlignmentFlag.AlignLeft | AlignmentFlag.AlignVCenter
      );
      view.setItem(r, c, cell);
    }
  }

  for (let i = 0; i < headers.length; i += 1) {
    const numeric = rows.length > 0 && rows.every((cells) => /^\d+$/.test(String(cells[i])));
    if (view.headerItems && view.headerItems[i]) {
      view.headerItems[i].setTextAlignment(
        numeric
          ? AlignmentFlag.AlignRight | AlignmentFlag.AlignVCenter
          : AlignmentFlag.AlignLeft | AlignmentFlag.AlignVCenter
      );
    }
    view.horizontalHeader().setSectionResizeMode(
      i,
      stretches.includes(i) ? QHeaderViewResizeMode.Stretch : QHeaderViewResizeMode.Interactive
    );
  }
}

/** Keep a table compact; extra rows scroll inside it. */
function fitTable(view, rows, maxRows = 12) {
  const visible = Math.max(1, Math.min(rows, maxRows));
  view.setFixedHeight(52 + visible * 32);
}

function scrollPage(contentLayout) {
  const body = widget(contentLayout, 'pageBody');
  const area = keep(new QScrollArea());
  area.setWidgetResizable(true);
  area.setWidget(body);

  const page = widget(column({ spacing: 0 }), 'page');
  page.layout().addWidget(area, 1);
  return page;
}

/** Title, subtitle and optional trailing action, with no outer margins. */
function pageHeader(titleText, subtitleText, right) {
  const head = row({ spacing: 16 });
  const copy = column({ spacing: 3 });
  copy.addWidget(label(titleText, 'pageTitle'));
  if (subtitleText) copy.addWidget(wrappedLabel(subtitleText, 'pageSubtitle'));
  head.addWidget(widget(copy), 1);
  if (right) head.addWidget(right, 0, AlignmentFlag.AlignTop);
  return head;
}

function mutedLine(text) {
  return wrappedLabel(text, 'muted');
}

function errorLabel() {
  const view = wrappedLabel('', 'errorText');
  view.hide();
  return view;
}

function statusDot(color = '#64748b') {
  const dot = keep(new QWidget());
  dot.setFixedSize(8, 8);
  dot.setStyleSheet(`background: ${color}; border-radius: 4px;`);
  return dot;
}

module.exports = {
  COLORS,
  keep,
  box,
  column,
  row,
  widget,
  label,
  wrappedLabel,
  hint,
  button,
  divider,
  card,
  badge,
  fact,
  metric,
  table,
  fillTable,
  fitTable,
  scrollPage,
  pageHeader,
  mutedLine,
  errorLabel,
  statusDot,
};
