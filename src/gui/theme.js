'use strict';

/**
 * One Qt style sheet for the whole desktop app. Colors mirror the portal tool's
 * calm light content area and dark sidebar without using any images or icons.
 */

const COLORS = {
  bg: '#f5f6f8',
  surface: '#ffffff',
  sidebar: '#0b1220',
  sidebarActive: '#1e293b',
  text: '#0f172a',
  body: '#334155',
  muted: '#64748b',
  border: '#e2e8f0',
  borderStrong: '#cbd5e1',
  accent: '#2563eb',
  accentHover: '#1d4ed8',
  danger: '#dc2626',
  success: '#16a34a',
  warning: '#d97706',
};

const STYLESHEET = `
QMainWindow, QWidget#root, QWidget#page, QWidget#pageBody {
  background: ${COLORS.bg};
  color: ${COLORS.text};
}

QLabel {
  background: transparent;
}

QLabel#brand {
  color: #f8fafc;
  font-size: 21px;
  font-weight: 650;
}
QLabel#brandSub {
  color: #64748b;
  font-size: 11px;
}
QLabel#pageTitle {
  font-size: 23px;
  font-weight: 650;
  color: ${COLORS.text};
}
QLabel#pageSubtitle {
  color: ${COLORS.muted};
  font-size: 13px;
}
QLabel#cardTitle {
  color: ${COLORS.text};
  font-size: 15px;
  font-weight: 600;
}
QLabel#muted {
  color: ${COLORS.muted};
  font-size: 12px;
}
QLabel#hint {
  color: ${COLORS.muted};
  font-size: 11px;
}
QLabel#fieldLabel {
  color: ${COLORS.body};
  font-size: 12px;
  font-weight: 600;
}
QLabel#metricValue {
  font-size: 22px;
  font-weight: 600;
  color: ${COLORS.text};
}
QLabel#metricLabel {
  color: ${COLORS.muted};
  font-size: 10px;
  font-weight: 600;
}
QLabel#sidebarStatus {
  color: #cbd5e1;
  font-size: 12px;
}
QLabel#sidebarMinor {
  color: #64748b;
  font-size: 11px;
}
QLabel#version {
  color: #475569;
  font-size: 10px;
}
QLabel#section {
  color: ${COLORS.muted};
  font-size: 10px;
  font-weight: 700;
}
QLabel#errorText {
  color: #991b1b;
  font-size: 12px;
}
QLabel#successText {
  color: #166534;
  font-size: 12px;
}

QWidget#sidebar {
  background: ${COLORS.sidebar};
}
QWidget#divider {
  background: #1e293b;
}
QWidget#sidebarDivider {
  background: #1e293b;
}

QPushButton {
  background: ${COLORS.surface};
  border: 1px solid ${COLORS.borderStrong};
  border-radius: 7px;
  color: ${COLORS.text};
  font-size: 13px;
  font-weight: 500;
  min-height: 22px;
  padding: 6px 13px;
}
QPushButton:hover {
  background: #f8fafc;
  border-color: #94a3b8;
}
QPushButton:pressed {
  background: #f1f5f9;
}
QPushButton:disabled {
  color: #94a3b8;
  border-color: ${COLORS.border};
}
QPushButton#primary {
  background: ${COLORS.accent};
  border: 1px solid ${COLORS.accent};
  color: white;
}
QPushButton#primary:hover {
  background: ${COLORS.accentHover};
  border-color: ${COLORS.accentHover};
}
QPushButton#primary:disabled {
  background: #93c5fd;
  border-color: #93c5fd;
  color: #eff6ff;
}
QPushButton#danger {
  background: ${COLORS.surface};
  border: 1px solid #fecaca;
  color: #b91c1c;
}
QPushButton#danger:hover {
  background: #fef2f2;
  border-color: #fca5a5;
}
QPushButton#danger:disabled {
  background: ${COLORS.surface};
  border-color: ${COLORS.border};
  color: #94a3b8;
}
QPushButton#nav {
  background: transparent;
  border: 0;
  border-radius: 7px;
  color: #94a3b8;
  font-size: 13px;
  font-weight: 500;
  min-height: 20px;
  padding: 9px 12px;
  text-align: left;
}
QPushButton#nav:hover {
  background: #111c2e;
  color: #e2e8f0;
}
QPushButton#nav:checked {
  background: ${COLORS.sidebarActive};
  color: #f8fafc;
}
QPushButton#sidebarLink {
  background: transparent;
  border: 0;
  color: #93c5fd;
  font-size: 11px;
  padding: 0;
  text-align: left;
}
QPushButton#sidebarLink:hover {
  color: #bfdbfe;
}
QPushButton#link {
  background: transparent;
  border: 0;
  color: ${COLORS.muted};
  font-size: 11px;
  padding: 0;
}
QPushButton#link:hover {
  color: ${COLORS.text};
}

QFrame#card {
  background: ${COLORS.surface};
  border: 1px solid ${COLORS.border};
  border-radius: 10px;
}

QLineEdit, QComboBox {
  background: ${COLORS.surface};
  border: 1px solid ${COLORS.borderStrong};
  border-radius: 6px;
  color: ${COLORS.text};
  font-size: 12px;
  min-height: 19px;
  padding: 5px 8px;
  selection-background-color: #bfdbfe;
  selection-color: ${COLORS.text};
}
QLineEdit:focus, QComboBox:focus {
  border: 1px solid ${COLORS.accent};
}
QLineEdit:disabled, QComboBox:disabled {
  background: #f8fafc;
  color: #94a3b8;
}
QComboBox::drop-down {
  border: 0;
  width: 18px;
}

QCheckBox {
  color: ${COLORS.body};
  font-size: 12px;
  spacing: 7px;
}

QTableWidget {
  background: ${COLORS.surface};
  alternate-background-color: ${COLORS.surface};
  border: 0;
  color: ${COLORS.text};
  gridline-color: ${COLORS.surface};
  selection-background-color: #eff6ff;
  selection-color: ${COLORS.text};
  font-size: 12px;
}
QTableWidget::item {
  border-bottom: 1px solid #f1f5f9;
  padding: 5px 8px;
}
QHeaderView::section {
  background: ${COLORS.surface};
  border: 0;
  border-bottom: 1px solid ${COLORS.border};
  color: ${COLORS.muted};
  font-size: 10px;
  font-weight: 700;
  padding: 6px 8px;
}
QTableCornerButton::section {
  background: ${COLORS.surface};
  border: 0;
}

QTextEdit#log {
  background: #0b1220;
  border: 1px solid #1e293b;
  border-radius: 7px;
  color: #cbd5e1;
  font-family: Menlo, Consolas, monospace;
  font-size: 11px;
  padding: 8px;
  selection-background-color: #1e40af;
}
QTextEdit#log:focus {
  border: 1px solid #334155;
}

QProgressBar {
  background: ${COLORS.border};
  border: 0;
  border-radius: 3px;
  max-height: 6px;
  min-height: 6px;
}
QProgressBar::chunk {
  background: ${COLORS.accent};
  border-radius: 3px;
}
QProgressBar#dry::chunk {
  background: ${COLORS.warning};
}
QProgressBar#error::chunk {
  background: ${COLORS.danger};
}

QScrollArea {
  background: transparent;
  border: 0;
}
QScrollArea > QWidget > QWidget {
  background: transparent;
}
QScrollBar:vertical {
  background: transparent;
  margin: 0;
  width: 10px;
}
QScrollBar::handle:vertical {
  background: #cbd5e1;
  border-radius: 5px;
  min-height: 28px;
}
QScrollBar::handle:vertical:hover {
  background: #94a3b8;
}
QScrollBar::add-line:vertical, QScrollBar::sub-line:vertical {
  height: 0;
}
QScrollBar::add-page:vertical, QScrollBar::sub-page:vertical {
  background: transparent;
}
QScrollBar:horizontal {
  background: transparent;
  height: 10px;
}
QScrollBar::handle:horizontal {
  background: #cbd5e1;
  border-radius: 5px;
  min-width: 28px;
}
QScrollBar::add-line:horizontal, QScrollBar::sub-line:horizontal {
  width: 0;
}

`;

module.exports = { COLORS, STYLESHEET };
