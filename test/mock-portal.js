'use strict';

/**
 * Minimal imitation of the IUST acknowledgement page, used by the e2e test.
 * It reproduces the parts that matter: the same element ids, ASP.NET style
 * postbacks on dropdown changes, and topics disappearing once submitted.
 */

const http = require('http');

const PREFIX = 'cphMain';

const COURSES = [
  {
    id: '1001',
    name: 'Operating System',
    topics: [
      { id: 't1', text: 'Unit-1--Introduction to operating systems, dated : 10-09-2026' },
      { id: 't2', text: 'Unit-3--CPU scheduling, dated : 05-11-2026' },
    ],
  },
  {
    id: '1002',
    name: 'Operating System Lab',
    topics: [
      { id: 'l1', text: 'Unit-1--fork() and exec(), dated : 12-09-2026' },
      { id: 'l2', text: 'Unit-2--file system calls, dated : 12-11-2026' },
    ],
  },
];

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function createState() {
  return {
    session: 'AUTUMN-2026',
    selectedCourse: null,
    selectedTopic: '',
    delivered: 'rdYes',
    duration: '',
    rating: '0',
    comments: '',
    flash: '',
    saved: [],
    pending: Object.fromEntries(COURSES.map((course) => [course.id, course.topics.map((t) => ({ ...t }))])),
  };
}

function render(state) {
  const course = COURSES.find((c) => c.id === state.selectedCourse);
  const topics = state.selectedCourse ? state.pending[state.selectedCourse] || [] : [];

  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Mock acknowledge</title></head>
<body>
<h1>Acknowledge Lecture Plan</h1>
${state.flash ? `<p id="flash">${escapeHtml(state.flash)}</p>` : ''}
<form id="form1" method="post" action="/">
  <input type="hidden" id="__EVENTTARGET" name="__EVENTTARGET" value="">
  <input type="hidden" id="__EVENTARGUMENT" name="__EVENTARGUMENT" value="">

  <label>Select Session</label>
  <select id="${PREFIX}_ddlSession" name="ctl00$${PREFIX}$ddlSession"
          onchange="__doPostBack('ctl00$${PREFIX}$ddlSession','')">
    <option value="AUTUMN-2026">AUTUMN-2026</option>
  </select>

  <label>Select Course</label>
  <select id="${PREFIX}_ddlCourse" name="ctl00$${PREFIX}$ddlCourse"
          onchange="__doPostBack('ctl00$${PREFIX}$ddlCourse','')">
    <option value="0">--Select Course--</option>
    ${COURSES.map(
      (c) =>
        `<option value="${c.id}"${state.selectedCourse === c.id ? ' selected' : ''}>${escapeHtml(c.name)}</option>`
    ).join('')}
  </select>

  <label>Select Topic</label>
  <select id="${PREFIX}_ddlTopic" name="ctl00$${PREFIX}$ddlTopic"
          onchange="__doPostBack('ctl00$${PREFIX}$ddlTopic','')">
    <option value="0">--Select Topic--</option>
    ${topics
      .map(
        (t) =>
          `<option value="${t.id}"${state.selectedTopic === t.id ? ' selected' : ''}>${escapeHtml(t.text)}</option>`
      )
      .join('')}
  </select>

  <p>Acknowledgement</p>
  <label><input type="radio" id="${PREFIX}_rdYes" name="ctl00$${PREFIX}$A" value="rdYes"${
    state.delivered === 'rdYes' ? ' checked' : ''
  }>Topic delivered</label>
  <label><input type="radio" id="${PREFIX}_RdNo" name="ctl00$${PREFIX}$A" value="RdNo"${
    state.delivered === 'RdNo' ? ' checked' : ''
  }>Not delivered</label>

  <label>Class duration</label>
  <input type="text" id="${PREFIX}_txtDuration" name="ctl00$${PREFIX}$txtDuration" value="${escapeHtml(
    state.duration
  )}">

  <label>Rate Topic</label>
  <select id="${PREFIX}_ddlRating" name="ctl00$${PREFIX}$ddlRating">
    ${['0', '1', '2', '3', '4', '5']
      .map((v) => `<option value="${v}"${state.rating === v ? ' selected' : ''}>${v ? '*'.repeat(Number(v)) : '--Rating--'}</option>`)
      .join('')}
  </select>

  <label>Comments</label>
  <textarea id="${PREFIX}_txtComments" name="ctl00$${PREFIX}$txtComments">${escapeHtml(state.comments)}</textarea>

  <input type="submit" id="${PREFIX}_btnSubmit" name="ctl00$${PREFIX}$btnSubmit" value="Submit">
  ${course ? `<p>Course: ${escapeHtml(course.name)}</p>` : ''}
</form>
<script>
function __doPostBack(target, argument) {
  document.getElementById('__EVENTTARGET').value = target;
  document.getElementById('__EVENTARGUMENT').value = argument || '';
  document.getElementById('form1').submit();
}
</script>
</body></html>`;
}

function startMock() {
  const state = createState();

  const server = http.createServer((req, res) => {
    // The real portal rejects headless Chrome with a 403. Reproduce that so the
    // tests catch a missing user-agent mask.
    if (/HeadlessChrome/.test(String(req.headers['user-agent'] || ''))) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('403 - Forbidden: Access is denied.');
      return;
    }

    if (req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        const form = new URLSearchParams(body);
        const target = form.get('__EVENTTARGET') || '';

        if (form.has(`ctl00$${PREFIX}$ddlSession`)) {
          state.session = form.get(`ctl00$${PREFIX}$ddlSession`);
        }
        if (target.endsWith('ddlCourse') || form.has(`ctl00$${PREFIX}$ddlCourse`)) {
          state.selectedCourse = form.get(`ctl00$${PREFIX}$ddlCourse`);
          state.selectedTopic = '';
        }
        if (target.endsWith('ddlTopic') || form.has(`ctl00$${PREFIX}$ddlTopic`)) {
          state.selectedTopic = form.get(`ctl00$${PREFIX}$ddlTopic`) || '';
        }

        if (form.has(`ctl00$${PREFIX}$btnSubmit`)) {
          const courseId = form.get(`ctl00$${PREFIX}$ddlCourse`);
          const topicId = form.get(`ctl00$${PREFIX}$ddlTopic`);
          state.saved.push({
            courseId,
            topicId,
            duration: form.get(`ctl00$${PREFIX}$txtDuration`),
            rating: form.get(`ctl00$${PREFIX}$ddlRating`),
            comments: form.get(`ctl00$${PREFIX}$txtComments`),
            delivered: form.get(`ctl00$${PREFIX}$A`),
          });
          if (state.pending[courseId]) {
            state.pending[courseId] = state.pending[courseId].filter((t) => t.id !== topicId);
          }
          state.flash = 'Response saved successfully';
          state.selectedTopic = '';
        }

        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(render(state));
      });
      return;
    }

    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(render(state));
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        state,
        saved: () => state.saved,
        pending: () => Object.fromEntries(Object.entries(state.pending).map(([k, v]) => [k, v.length])),
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

module.exports = { startMock };

if (require.main === module) {
  startMock().then((mock) => {
    console.log(`mock portal on http://127.0.0.1:${mock.port}`);
  });
}
