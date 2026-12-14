'use strict';

const fs = require('fs');
const path = require('path');

const { getPage } = require('./browser');
const { Portal, sleep } = require('./portal');
const { durationFor, isLabCourse } = require('./config');

const jitter = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

/**
 * Local record of everything this tool submitted, so a resumed run never
 * touches a topic twice and you keep an audit trail of what was sent.
 */
class State {
  constructor(file) {
    this.file = file;
    this.data = { version: 1, portal: null, session: null, submitted: {} };
    this.dirty = false;
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (parsed && parsed.submitted) this.data = { ...this.data, ...parsed };
      }
    } catch {
      /* a corrupt state file is not fatal */
    }
  }

  has(courseId, topicId) {
    return Boolean(this.data.submitted[courseId] && this.data.submitted[courseId][topicId]);
  }

  add(courseId, topicId, record) {
    this.data.submitted[courseId] = this.data.submitted[courseId] || {};
    this.data.submitted[courseId][topicId] = record;
    this.dirty = true;
    this.save();
  }

  save() {
    if (!this.dirty) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
    this.dirty = false;
  }
}

function courseFilter(cfg) {
  const include = cfg.selection.courses.map((s) => s.toLowerCase());
  const exclude = cfg.selection.excludeCourses.map((s) => s.toLowerCase());

  return (course) => {
    const id = course.value.toLowerCase();
    const name = course.text.toLowerCase();
    const listed = (values) => values.some((value) => value === id || value === name);
    if (include.length && !listed(include)) return false;
    if (exclude.length && !listed(exclude)) return false;
    return true;
  };
}

function topicFilter(cfg) {
  return (topic) => {
    if (!cfg.selection.topicMatch) return true;
    return cfg.selection.topicMatch.test(topic.text);
  };
}

/**
 * Logs in (if needed), selects the session and reads every pending topic of
 * every selected course. Read-only: nothing is submitted here.
 */
async function scan(cfg, { context, log, shouldStop }) {
  const portal = new Portal(await getPage(context), cfg, { log });
  await portal.open();
  await portal.selectSession(cfg.portal.session);

  const allCourses = await portal.readCourses();
  const selected = allCourses.filter(courseFilter(cfg));
  if (!selected.length) {
    throw new Error(`No courses matched. Available: ${allCourses.map((c) => c.text).join(', ')}`);
  }
  log(`Courses: ${selected.length} selected of ${allCourses.length} available`);

  const plan = [];
  let total = 0;

  for (const course of selected) {
    if (shouldStop()) break;
    const snap = await portal.selectCourse(course);
    const topics = (snap.topics || []).filter(topicFilter(cfg)).slice(
      0,
      cfg.selection.maxPerCourse > 0 ? cfg.selection.maxPerCourse : undefined
    );
    const isLab = isLabCourse(cfg, course.text);

    plan.push({ course, topics, isLab });
    total += topics.length;

    const durations = [...new Set(topics.map((t) => durationFor(cfg, course.text, t.text)))].sort(
      (a, b) => b - a
    );
    log(
      `  ${course.text}: ${topics.length} pending` +
        (durations.length ? ` (${durations.map((d) => `${d}m`).join(', ')})` : '')
    );
    await sleep(jitter(cfg.pacing.coursePauseMin, cfg.pacing.coursePauseMax));
  }

  return { plan, total, allCourses };
}

async function acknowledgeTopic(portal, course, topic, duration, cfg) {
  const selected = await portal.selectTopic(topic);
  if (!selected) return { ok: false, reason: 'topic could not be selected' };

  const filled = await portal.fillForm({
    delivered: cfg.form.delivered,
    duration,
    rating: cfg.form.rating,
    comments: cfg.form.comments,
  });
  if (!filled.ok) return filled;

  return portal.submitAndConfirm(topic);
}

async function run(cfg, { context, log, shouldStop, onProgress }) {
  const progressEvent = (event) => {
    if (typeof onProgress === 'function') onProgress(event);
  };
  const startedAt = Date.now();
  const state = new State(cfg.behaviour.stateFile);
  state.data.portal = cfg.portal.baseUrl;
  state.data.session = cfg.portal.session || null;

  progressEvent({ phase: 'scan', done: 0, total: 0 });
  const { plan, total } = await scan(cfg, { context, log, shouldStop });

  const summary = {
    dryRun: cfg.behaviour.dryRun,
    total,
    submitted: 0,
    failed: 0,
    skipped: 0,
    perCourse: [],
    elapsedMs: 0,
  };

  if (!total) {
    log('Nothing pending — every topic is already acknowledged.');
    summary.elapsedMs = Date.now() - startedAt;
    progressEvent({ phase: 'done', total: 0, done: 0 });
    return summary;
  }
  log(`Total pending: ${total}${cfg.behaviour.dryRun ? ' (dry run — nothing will be submitted)' : ''}`);
  progressEvent({ phase: cfg.behaviour.dryRun ? 'dry' : 'submit', total, done: 0 });

  // --- dry run: fill the form, log the would-be submission, never click ----
  if (cfg.behaviour.dryRun) {
    const portal = new Portal(await getPage(context), cfg, { log });

    for (const { course, topics } of plan) {
      if (shouldStop()) break;
      if (!topics.length) continue;
      const stats = { course: course.text, submitted: 0, failed: 0, durations: {} };
      summary.perCourse.push(stats);
      await portal.selectCourse(course);

      for (const topic of topics) {
        if (shouldStop()) break;
        const duration = durationFor(cfg, course.text, topic.text);
        const selectedOk = await portal.selectTopic(topic);
        const filled = selectedOk
          ? await portal.fillForm({
              delivered: cfg.form.delivered,
              duration,
              rating: cfg.form.rating,
              comments: cfg.form.comments,
            })
          : { ok: false, reason: 'topic could not be selected' };

        if (filled.ok) {
          summary.submitted += 1;
          stats.submitted += 1;
          stats.durations[duration] = (stats.durations[duration] || 0) + 1;
          log(`[dry] ${course.text} | ${duration}m | ${topic.text}`);
        } else {
          summary.failed += 1;
          stats.failed += 1;
          log(`[dry] FAILED ${topic.text} (${filled.reason})`);
        }
        progressEvent({
          phase: 'dry',
          total,
          done: summary.submitted + summary.failed,
          course: course.text,
        });
        await sleep(jitter(cfg.pacing.delayMin, cfg.pacing.delayMax));
      }
    }
    summary.elapsedMs = Date.now() - startedAt;
    progressEvent({ phase: 'done', total, done: summary.submitted + summary.failed });
    return summary;
  }

  // --- live run -----------------------------------------------------------
  const portal = new Portal(await getPage(context), cfg, { log });
  const failedKeys = new Set();
  let progress = 0;

  for (const { course, topics } of plan) {
    if (shouldStop()) break;

    const stats = { course: course.text, submitted: 0, failed: 0, durations: {} };
    summary.perCourse.push(stats);

    try {
      await portal.selectCourse(course);
    } catch (error) {
      log(`!! skipping course "${course.text}": ${error.message}`);
      stats.failed += topics.length;
      summary.failed += topics.length;
      if (cfg.behaviour.stopOnError) throw error;
      continue;
    }

    let consecutiveFailures = 0;
    const tried = new Set();

    for (;;) {
      if (shouldStop()) break;

      let pending;
      try {
        pending = await portal.readTopics();
      } catch {
        pending = null;
      }

      if (pending === null) {
        log('  portal hiccup, reloading ...');
        await sleep(cfg.pacing.retryBackoff);
        await portal.reload();
        await portal.selectCourse(course);
        continue;
      }

      const next = pending.find(
        (topic) => !failedKeys.has(`${course.value}:${topic.value}`) && !tried.has(topic.value)
      );
      if (!next) break;
      tried.add(next.value);

      const label = next.text.length > 90 ? `${next.text.slice(0, 87)}...` : next.text;

      if (state.has(course.value, next.value)) {
        summary.skipped += 1;
        log(`  skipped (already recorded locally): ${label}`);
        continue;
      }

      const duration = durationFor(cfg, course.text, next.text);
      let result = await acknowledgeTopic(portal, course, next, duration, cfg);

      if (!result.ok) {
        log(`  retrying "${label}" (${result.reason}) ...`);
        await sleep(cfg.pacing.retryBackoff);
        try {
          await portal.reload();
          await portal.selectCourse(course);
          result = await acknowledgeTopic(portal, course, next, duration, cfg);
        } catch (error) {
          result = { ok: false, reason: error.message };
        }
      }

      if (result.ok) {
        progress += 1;
        consecutiveFailures = 0;
        stats.submitted += 1;
        stats.durations[duration] = (stats.durations[duration] || 0) + 1;
        summary.submitted += 1;

        state.add(course.value, next.value, {
          course: course.text,
          topic: next.text,
          duration,
          rating: cfg.form.rating,
          comments: cfg.form.comments,
          delivered: cfg.form.delivered,
          at: new Date().toISOString(),
        });
        log(`[${progress}/${total}] ${course.text} | ${duration}m | ${label}`);
      } else {
        consecutiveFailures += 1;
        stats.failed += 1;
        summary.failed += 1;
        failedKeys.add(`${course.value}:${next.value}`);
        log(`  FAILED "${label}" (${result.reason})`);

        if (cfg.behaviour.stopOnError) throw new Error(`Stopping after failure: ${result.reason}`);
        if (consecutiveFailures >= cfg.pacing.maxConsecutiveFailures) {
          throw new Error(
            `${consecutiveFailures} consecutive failures — the portal is likely throttling or the session expired. Re-run to resume.`
          );
        }
        if (consecutiveFailures % 3 === 0) {
          log(`  cooling down for ${Math.round(cfg.pacing.failureCooldown / 1000)}s ...`);
          await sleep(cfg.pacing.failureCooldown);
        }
        try {
          await portal.reload();
          await portal.selectCourse(course);
        } catch (error) {
          log(`  could not recover: ${error.message}`);
        }
      }

      progressEvent({
        phase: 'submit',
        total,
        done: summary.submitted + summary.failed,
        course: course.text,
      });
      await sleep(jitter(cfg.pacing.delayMin, cfg.pacing.delayMax));
    }

    const durations = Object.entries(stats.durations)
      .map(([value, count]) => `${count}x${value}m`)
      .join(', ');
    log(
      `Done "${stats.course}": ${stats.submitted} saved${stats.failed ? `, ${stats.failed} failed` : ''}` +
        (durations ? ` (${durations})` : '')
    );
    await sleep(jitter(cfg.pacing.coursePauseMin, cfg.pacing.coursePauseMax));
  }

  state.save();
  summary.elapsedMs = Date.now() - startedAt;
  progressEvent({ phase: 'done', total, done: total });
  return summary;
}

/** Read-only pending counts per course. */
async function verify(cfg, { context, log, shouldStop }) {
  const { plan, total } = await scan(cfg, { context, log, shouldStop });
  return {
    total,
    rows: plan.map((entry) => ({
      course: entry.course.text,
      pending: entry.topics.length,
      lab: entry.isLab,
      durations: [...new Set(entry.topics.map((t) => durationFor(cfg, entry.course.text, t.text)))].sort(
        (a, b) => b - a
      ),
    })),
  };
}

/** Every pending topic with the duration that would be used. */
async function list(cfg, { context, log, shouldStop }) {
  const { plan, total } = await scan(cfg, { context, log, shouldStop });
  return {
    total,
    courses: plan.map((entry) => ({
      course: entry.course.text,
      lab: entry.isLab,
      topics: entry.topics.map((topic) => ({
        id: topic.value,
        topic: topic.text,
        duration: durationFor(cfg, entry.course.text, topic.text),
      })),
    })),
  };
}

module.exports = { run, verify, list, scan, State, courseFilter };
