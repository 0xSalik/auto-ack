#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const config = require('./config');
const { launch, saveCookies } = require('./browser');
const runner = require('./runner');

const pkg = require('../package.json');

const HELP = `
${pkg.name} v${pkg.version}

Usage:
  npm start -- [options]          acknowledge every pending topic (live)
  npm run dry-run                 fill the form but never submit
  npm run list                    show pending topics and the duration each would use
  npm run verify                  show pending counts per course

Commands:
  run        acknowledge pending topics (default)
  list       list pending topics without submitting anything
  verify     report pending counts per course

Options:
  -y, --yes            do not ask for confirmation before submitting
      --dry-run        fill forms but never click Submit
      --headless       run without a visible browser window
      --course <name>  only this course (repeatable, name or numeric id)
      --limit <n>      at most n topics per course
      --session <name> select a session, e.g. AUTUMN-2026
      --json           machine-readable output for "list" and "verify"
  -h, --help           show this help
  -v, --version        show the version

Configuration is read from environment variables and/or a .env file.
See README.md for the full list. Common ones:
  COURSES, EXCLUDE_COURSES, TOPIC_MATCH, SESSION
  DELIVERED, RATING, COMMENTS
  DURATION_THEORY, DURATION_THEORY_LATE, DURATION_LAB, DURATION_LAB_LATE, LATE_CUTOFF
  DRY_RUN, HEADLESS, DELAY_MIN_MS, DELAY_MAX_MS

Docs: https://github.com/0xSalik/auto-ack
`;

function parseArgs(argv) {
  const options = { command: 'run', flags: {}, rest: [] };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '-h':
      case '--help':
        options.flags.help = true;
        break;
      case '-v':
      case '--version':
        options.flags.version = true;
        break;
      case '-y':
      case '--yes':
        options.flags.yes = true;
        break;
      case '--dry-run':
        options.flags.dryRun = true;
        break;
      case '--headless':
        options.flags.headless = true;
        break;
      case '--json':
        options.flags.json = true;
        break;
      case '--course': {
        const value = argv[++i];
        if (!value) throw new Error('--course needs a value');
        options.flags.courses = [...(options.flags.courses || []), value];
        break;
      }
      case '--limit': {
        const value = argv[++i];
        if (!value) throw new Error('--limit needs a value');
        options.flags.limit = value;
        break;
      }
      case '--session': {
        const value = argv[++i];
        if (!value) throw new Error('--session needs a value');
        options.flags.session = value;
        break;
      }
      default:
        if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
        options.rest.push(arg);
    }
  }

  if (options.rest.length) {
    const [command] = options.rest;
    if (!['run', 'list', 'verify'].includes(command)) {
      throw new Error(`Unknown command: ${command}`);
    }
    options.command = command;
  }

  return options;
}

function envOverrides(flags) {
  const overrides = {};
  if (flags.dryRun) overrides.DRY_RUN = 'true';
  if (flags.yes) overrides.ASSUME_YES = 'true';
  if (flags.headless) overrides.HEADLESS = 'true';
  if (flags.courses) overrides.COURSES = flags.courses.join(',');
  if (flags.limit !== undefined) overrides.MAX_TOPICS_PER_COURSE = String(flags.limit);
  if (flags.session) overrides.SESSION = flags.session;
  return overrides;
}

function timestamp() {
  const date = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function createLogger(cfg, kind, { quiet = false } = {}) {
  fs.mkdirSync(cfg.logging.dir, { recursive: true });
  const file = path.join(cfg.logging.dir, `${kind}-${timestamp()}.log`);
  const stream = fs.createWriteStream(file, { flags: 'a' });
  const log = (message) => {
    const line = `[${new Date().toLocaleTimeString('en-GB')}] ${message}`;
    if (!quiet) console.log(line);
    stream.write(`${line}\n`);
  };
  const close = () =>
    new Promise((resolve) => {
      stream.end(resolve);
    });
  return { log, file, close };
}

function printConfig(cfg) {
  const rows = config.describe(cfg);
  const width = Math.max(...rows.map(([key]) => key.length));
  for (const [key, value] of rows) {
    console.log(`  ${key.padEnd(width)}  ${value}`);
  }
}

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

function formatDuration(ms) {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes ? `${minutes}m ${seconds}s` : `${seconds}s`;
}

function printSummary(summary, log) {
  log(
    `Summary: ${summary.submitted} ${summary.dryRun ? 'would be submitted' : 'submitted'}, ${summary.failed} failed` +
      (summary.skipped ? `, ${summary.skipped} skipped` : '') +
      ` in ${formatDuration(summary.elapsedMs)}`
  );
  for (const course of summary.perCourse) {
    const durations = Object.entries(course.durations || {})
      .map(([value, count]) => `${count}x${value}m`)
      .join(', ');
    log(
      `  ${course.course}: ${course.submitted} submitted${course.failed ? `, ${course.failed} failed` : ''}` +
        (durations ? ` (${durations})` : '')
    );
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.flags.help) {
    console.log(HELP);
    return 0;
  }
  if (options.flags.version) {
    console.log(pkg.version);
    return 0;
  }

  const cfg = config.build(envOverrides(options.flags));
  const { log, file, close } = createLogger(
    cfg,
    `${options.command}${cfg.behaviour.dryRun ? '-dry-run' : ''}`,
    { quiet: Boolean(options.flags.json) }
  );

  let stopping = false;
  const requestStop = (signal) => {
    if (stopping) process.exit(130);
    stopping = true;
    log(`${signal} received — finishing the current topic first (signal again to force).`);
    setTimeout(() => process.exit(130), 30000).unref();
  };
  process.on('SIGINT', () => requestStop('SIGINT'));
  process.on('SIGTERM', () => requestStop('SIGTERM'));

  log(`${pkg.name} v${pkg.version} — ${options.command}`);
  log(`Log file: ${path.relative(cfg.root, file)}`);
  if (cfg.behaviour.dryRun) log('DRY RUN: forms are filled but never submitted.');

  let context;
  let exitCode = 0;

  try {
    context = await launch(cfg, { log });

    if (options.command === 'run') {
      console.log('');
      console.log('Configuration:');
      printConfig(cfg);
      console.log('');

      if (!cfg.behaviour.dryRun && !cfg.behaviour.assumeYes) {
        if (!process.stdin.isTTY) {
          throw new Error('Refusing to submit without confirmation. Pass --yes or set ASSUME_YES=true.');
        }
        const answer = await ask('Submit these acknowledgements? [y/N] ');
        if (!['y', 'yes'].includes(answer)) {
          log('Aborted.');
          return 1;
        }
      }

      const summary = await runner.run(cfg, { context, log, shouldStop: () => stopping });
      printSummary(summary, log);
      if (summary.failed) exitCode = 1;
      if (summary.dryRun) log('Dry run complete — nothing was submitted.');
    }

    if (options.command === 'list') {
      const result = await runner.list(cfg, { context, log, shouldStop: () => stopping });
      if (options.flags.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        for (const course of result.courses) {
          console.log(`\n${course.course}${course.lab ? '  [lab]' : ''} — ${course.topics.length} pending`);
          for (const topic of course.topics) {
            console.log(`  ${String(topic.duration).padStart(3)}m  ${topic.topic}`);
          }
        }
        console.log(`\nTotal pending: ${result.total}`);
      }
    }

    if (options.command === 'verify') {
      const result = await runner.verify(cfg, { context, log, shouldStop: () => stopping });
      if (options.flags.json) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        const width = Math.max(...result.rows.map((row) => row.course.length), 6);
        console.log('');
        console.log(`${'Course'.padEnd(width)}  Pending  Duration`);
        for (const row of result.rows) {
          const durations = row.durations.map((d) => `${d}m`).join(', ') || '-';
          console.log(`${row.course.padEnd(width)}  ${String(row.pending).padStart(7)}  ${durations}`);
        }
        console.log('');
        console.log(result.total === 0 ? 'Everything is acknowledged.' : `Total pending: ${result.total}`);
      }
    }
  } catch (error) {
    log(`ERROR: ${error.message}`);
    exitCode = 1;
  } finally {
    if (context) {
      await saveCookies(context, cfg);
      await context.close().catch(() => {});
    }
    close();
  }

  return exitCode;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
