# auto-ack

Automates the **Acknowledge Lecture Plan** form on IUST's StudentService portal.

Instead of opening the page, picking a course, picking a topic, typing the duration, fighting the star dropdown and clicking Submit a few hundred times per semester, you log in once and run one command. The tool fills the same form the portal gives you, one topic at a time, and waits for the portal to confirm each save.

> **Not affiliated with IUST.** This is a personal automation tool. Use it only with your own account, and only for lectures that were actually delivered — an acknowledgement is a statement from you, not from this script. Check your institution's rules before using it.

---

## Contents

- [What it does](#what-it-does)
- [Quick start (defaults)](#quick-start-defaults)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Install](#install)
- [First run (login)](#first-run-login)
- [Commands](#commands)
- [Graphical interface](#graphical-interface)
- [Configuration](#configuration)
- [How durations are chosen](#how-durations-are-chosen)
- [Resuming, logs and state](#resuming-logs-and-state)
- [Troubleshooting](#troubleshooting)
- [Project structure](#project-structure)
- [Testing](#testing)
- [License](#license)

---

## What it does

- Finds every **pending** topic for every course you're enrolled in.
- Selects the topic (the portal requires a real postback — see below).
- Fills the form exactly as a human would:
  - Acknowledgement: **Topic delivered** (configurable)
  - Class duration: **60** minutes for theory, **50** for lectures on/after 1 November (configurable)
  - Rate topic: **5 stars** (configurable)
  - Comments: **good** (configurable)
- Submits, waits for the topic to disappear from the pending list, then moves on.
- Paces itself (≈1–2 s per topic by default) so the portal doesn't start returning `Server Busy`.
- Retries failures, recovers from error pages, and stops safely if the session dies.
- Records everything it submitted in `.state.json`, so a re-run never double-submits and you keep an audit trail.
- Also ships a native desktop app (`npm run gui`) with runs, scans, checks and every setting in one window.

It **never** stores your password. Login (registration number, password, captcha) happens manually in the browser window on the first run.

## Quick start (defaults)

The defaults cover the usual case: every course, **Topic delivered**, **5 stars**, comment **`good`**, theory **60** min (**50** from 1 November), labs **120** min (**100** from 1 November), one topic every 1–2 seconds. You do **not** need to create a `.env` file for this.

**Prerequisites:** Node.js 20+ and **Google Chrome installed on your machine**. `npm install` downloads the Node dependencies (`playwright-core` and the NodeGui native module); it does **not** download a browser. If Chrome isn't available, see [Requirements](#requirements).

```bash
git clone https://github.com/0xSalik/auto-ack.git
cd auto-ack
npm install
```

You can use either the desktop app or the CLI; both read the same `.env` and reuse the same browser session.

### Desktop app

```bash
npm run gui
```

Sign in once in the portal browser when it opens. Then use **Topics** for a read-only scan, **Run → Dry run** to fill the forms without submitting, and **Run → Start live run** to submit after the confirmation prompt. **Verify** shows pending counts per course, and **Settings** edits all 45 values. There is no separate "preview" step: the Topics scan lists pending topics and their durations without submitting.

Signing in needs a visible window, so headless mode starts off. After your first successful sign-in the app saves the session and switches **Settings → Browser → Headless mode** on automatically, so later runs have no browser window. If the session expires, the run stops immediately and opens a visible window for you to sign in again. You can turn headless off in Settings whenever you want to watch a run.

### Command line

**1. Preview — read-only, submits nothing.** A Chrome window opens; log in once (registration number, password, captcha). The tool waits, then lists every pending topic and the duration it would use.

```bash
npm run list
```

**2. Dry run — fills the real form but never clicks Submit.**

```bash
npm run dry-run
```

**3. Live run.** Same flow, plus a confirmation prompt. Leave the window open while it works.

```bash
npm start
```

Answer `y`. You'll see one line per saved topic:

```
[12/417] Operating System | 60m | Unit-3--CPU scheduling, dated : 02-09-2026
```

**4. Verify.**

```bash
npm run verify   # every course should show 0 pending
```

To change the rating, comment, durations, cutoff, courses or pacing, copy the template and edit it — see [Configuration](#configuration):

```bash
cp .env.example .env
```

## How it works

The portal is an ASP.NET WebForms app (the `__EVENTTARGET` / `__VIEWSTATE` style). Two details matter:

1. **The topic dropdown must raise its change postback.** Setting the `<select>` value with JavaScript and submitting directly makes the server answer `Server Busy`. The tool selects the option through the DOM, which triggers the page's own `__doPostBack`, and waits for the network response before touching the rest of the form.
2. **Acknowledged topics disappear from the dropdown.** That's how the tool confirms a save: after clicking Submit, it polls until the topic is no longer listed. If it stays, the submission is retried.

The star rating, duration and comment don't need their own postbacks — they're plain form fields, so they're filled client-side before the Submit postback.

## Requirements

- **Node.js 20+**
- **A Chromium-based browser already installed:**
  - **Google Chrome** — recommended and used by default, or
  - Microsoft Edge (`BROWSER_CHANNEL=msedge`), or
  - Playwright's bundled Chromium (`npx playwright install chromium`, then set `BROWSER_CHANNEL=` empty).

Firefox and Safari are not supported.

`npm install` installs this project's dependencies, `playwright-core` and the NodeGui native module. **It does not install or download a browser.** That's why Chrome needs to be on the machine first — or why you run `npx playwright install chromium` yourself if you'd rather use the bundled one.

If no supported browser is found, the tool exits with an error listing what it tried and how to fix it.

## Install

```bash
git clone https://github.com/0xSalik/auto-ack.git
cd auto-ack
npm install
cp .env.example .env   # optional — skip it to use the defaults
```

Edit `.env` only if the defaults in [Quick start](#quick-start-defaults) aren't what you want.

## First run (login)

```bash
npm run list        # read-only preview, does not submit anything
```

On first use a browser window opens on the portal's login page. Sign in with your registration number, password and captcha. The tool waits (10 minutes by default), then continues on its own.

Your session is kept in a local browser profile (`.browser-profile/`) and a cookie snapshot (`.cookies.json`). If the portal drops you on the dashboard instead of the acknowledgement page, the tool opens that page itself. Later runs usually skip the login; when the portal expires the session, the tool pauses and asks you to sign in again — including mid-run.

Then do a dry run:

```bash
npm run dry-run
```

This fills the form for every pending topic and logs what it *would* submit, without ever clicking Submit.

When that looks right:

```bash
npm start
```

You'll get a configuration summary and a confirmation prompt:

```
Configuration:
  Portal                       https://studentservice.iust.ac.in/Services/ls-acknowledge-lecture-plan
  Session                      (portal default)
  Courses                      (all)
  Acknowledgement              Topic delivered
  Rating                       5 stars
  Comments                     "good"
  Duration (theory)            60 min, 50 min from 2026-11-01
  Duration (lab)               120 min, 100 min from 2026-11-01
  Delay between topics         900-1600 ms
  Mode                         LIVE

Submit these acknowledgements? [y/N]
```

Pass `-y` / `--yes` (or set `ASSUME_YES=true`) to skip the prompt for unattended runs.

## Commands

| Command | What it does |
| --- | --- |
| `npm start` | Acknowledge every pending topic (live submission). |
| `npm run dry-run` | Fill forms, log what would happen, never submit. |
| `npm run list` | List pending topics and the duration each would use. |
| `npm run verify` | Pending count per course (`0` = fully acknowledged). |
| `npm run gui` | Native desktop app for runs, scans, checks and settings. |
| `npm run gui:web` | Local web interface, kept as a fallback. |
| `npm test` | Run the end-to-end CLI and web GUI tests against a mock portal. |
| `npm run test:native` | Drive the real Qt window through every action (needs a desktop session). |

All commands accept options:

```bash
npm start -- --course "Operating System" --yes
npm run list -- --course "Operating System Lab" --limit 5
npm run verify -- --json
npm start -- --dry-run --headless
npm start -- --session AUTUMN-2026
```

| Option | Description |
| --- | --- |
| `-y`, `--yes` | Skip the confirmation prompt. |
| `--dry-run` | Fill but never submit. |
| `--headless` | No visible window (only useful after you're already logged in). |
| `--course <name>` | Restrict to one course, by name or numeric id. Repeatable. |
| `--limit <n>` | At most `n` topics per course. |
| `--session <name>` | Select a session, e.g. `AUTUMN-2026`. |
| `--json` | Machine-readable output for `list` / `verify`. |
| `-h`, `--help` | Usage. |
| `-v`, `--version` | Version. |

Command-line options win over `.env`, which wins over built-in defaults.

## Graphical interface

The same features are available as a native desktop window built with Qt through
[NodeGUI](https://docs.nodegui.org/). There is no local web server and no browser shell:

```bash
npm run gui
```

The window has a quiet dark sidebar and four pages:

- **Run** shows the saved configuration, starts a live run or a dry run, and streams progress, logs and per-course results. A live run asks for confirmation in a native dialog before submitting anything.
- **Topics** scans the portal and lists every pending topic with its course, type and duration.
- **Verify** shows the pending count and durations per course.
- **Settings** exposes all 45 environment variables in nine groups. Save writes them to `.env` (creating it from `.env.example` when missing) and preserves comments, so the CLI and the app share one configuration. Values inherited from the shell are marked, because the shell still wins on the next read.

Only one job runs at a time, and **Stop** finishes the current topic before stopping. Scans, checks and dry runs never submit. The portal browser stays visible during a live run so you can sign in again if the session expires. Sidebar status shows whether the run browser is open and when the session snapshot was last saved.

The app runs under `qode`, the NodeGui runtime that ships with the native module
(`npm run gui` invokes it automatically). Native prebuilds are provided for
macOS, Windows and Linux; if `npm run gui` reports a missing `nodegui_core`, run
`npm rebuild @nodegui/nodegui` and follow the
[NodeGui installation notes](https://docs.nodegui.org/docs/guides/getting-started/#installation).

The earlier web interface is still available as a fallback:

```bash
npm run gui:web
```

It listens on <http://127.0.0.1:4317>; use `GUI_PORT` to change the port and
`GUI_HOST` to bind elsewhere. It rejects cross-origin API requests.

## Configuration

Copy `.env.example` to `.env` and edit. Every portal form field is exposed. Full reference:

### Portal and session

| Variable | Default | Description |
| --- | --- | --- |
| `PORTAL_BASE_URL` | `https://studentservice.iust.ac.in` | Portal origin. |
| `ACK_PAGE_PATH` | `/Services/ls-acknowledge-lecture-plan` | Path of the acknowledgement page. |
| `START_URL` | *(empty)* | Full URL override; wins over the two values above. |
| `SESSION` | *(empty)* | Session to select (e.g. `AUTUMN-2026`). Empty keeps the portal default. |

### What to acknowledge

| Variable | Default | Description |
| --- | --- | --- |
| `COURSES` | *(empty)* | Comma separated course names or ids. Empty = all courses. Names must match exactly, case-insensitively (`Operating System` ≠ `Operating System Lab`). |
| `EXCLUDE_COURSES` | *(empty)* | Comma separated names or ids to skip. |
| `TOPIC_MATCH` | *(empty)* | Regex (case-insensitive) applied to the topic label. E.g. `^Unit-3` or `lab` — handy for partially acknowledging a course. |
| `MAX_TOPICS_PER_COURSE` | `0` | Cap per course. `0` = no limit. |

### Form values

| Variable | Default | Description |
| --- | --- | --- |
| `DELIVERED` | `true` | `true` = **Topic delivered**, `false` = **Not delivered**. |
| `RATING` | `5` | Stars, `1`–`5`. |
| `COMMENTS` | `good` | Comment text. Quote values containing spaces: `COMMENTS="covered in class"`. |

### Class duration

| Variable | Default | Description |
| --- | --- | --- |
| `DURATION_THEORY` | `60` | Theory lectures before the cutoff. |
| `DURATION_THEORY_LATE` | `50` | Theory lectures on/after the cutoff. |
| `DURATION_LAB` | `120` | Lab sessions before the cutoff. |
| `DURATION_LAB_LATE` | `100` | Lab sessions on/after the cutoff. |
| `LATE_CUTOFF` | `2026-11-01` | Cutoff date, `YYYY-MM-DD`. |
| `LAB_PATTERN` | `\blab\b` | Course names matching this regex use the lab durations. |

### Pacing and resilience

| Variable | Default | Description |
| --- | --- | --- |
| `DELAY_MIN_MS` / `DELAY_MAX_MS` | `900` / `1600` | Random pause between topics. Raising these is the first fix for throttling. |
| `SETTLE_MS` | `120` | Extra pause after each page update. |
| `POSTBACK_TIMEOUT_MS` | `45000` | Max wait for a postback response. |
| `NAV_TIMEOUT_MS` | `60000` | Page navigation timeout. |
| `RETRIES` | `2` | Retries per course / failed topic. |
| `RETRY_BACKOFF_MS` | `2500` | Wait before a retry. |
| `COURSE_PAUSE_MIN_MS` / `COURSE_PAUSE_MAX_MS` | `1200` / `2200` | Pause between courses. |
| `MAX_CONSECUTIVE_FAILURES` | `5` | Abort after this many failures in a row. |
| `FAILURE_COOLDOWN_MS` | `60000` | Cooldown after every third consecutive failure. |

### Behaviour

| Variable | Default | Description |
| --- | --- | --- |
| `DRY_RUN` | `false` | Fill forms but never submit. |
| `ASSUME_YES` | `false` | Skip the confirmation prompt. |
| `STOP_ON_ERROR` | `false` | Abort the whole run on the first failed topic. |
| `STATE_FILE` | `.state.json` | Local submission record used for resume. |

### Browser

| Variable | Default | Description |
| --- | --- | --- |
| `HEADLESS` | `false` | Hide the browser window. The desktop app switches this on after your first sign-in; turning it off once is an explicit choice and is kept. |
| `BROWSER_CHANNEL` | `chrome` | `chrome`, `msedge`, `chromium`, or empty for Playwright's bundled browser. |
| `BROWSER_EXECUTABLE_PATH` | *(empty)* | Explicit browser binary; overrides the channel. |
| `PROFILE_DIR` | `.browser-profile` | Persistent profile (keeps the login between runs). |
| `PERSIST_COOKIES` | `true` | Snapshot cookies so the session survives a restart. |
| `COOKIE_FILE` | `.cookies.json` | Cookie snapshot location. |
| `VIEWPORT_WIDTH` / `VIEWPORT_HEIGHT` | `1440` / `900` | Window size. |
| `LOCALE` | `en-IN` | Browser locale. |
| `TIMEZONE` | `Asia/Kolkata` | Browser timezone. |
| `LOGIN_TIMEOUT_MS` | `600000` | How long to wait for manual login. |

### Logging and markup

| Variable | Default | Description |
| --- | --- | --- |
| `LOG_DIR` | `logs` | Where run logs are written. |
| `ELEMENT_PREFIX` | `cphMain` | Prefix of the portal's ASP.NET control ids. Only change if the portal renames its fields. |

## How durations are chosen

Each topic label ends with its lecture date, e.g. `dated : 03-11-2026` (day-month-year). The tool:

1. Parses that date.
2. Decides lab vs theory by matching the **course name** against `LAB_PATTERN`.
3. Compares the date with `LATE_CUTOFF` and picks one of the four durations.

| Course | Lecture date | Duration |
| --- | --- | --- |
| `Probability and Statistics` | 2026-09-01 | `DURATION_THEORY` → 60 |
| `Probability and Statistics` | 2026-11-04 | `DURATION_THEORY_LATE` → 50 |
| `Operating System Lab` | 2026-09-08 | `DURATION_LAB` → 120 |
| `Operating System Lab` | 2026-11-12 | `DURATION_LAB_LATE` → 100 |
| Any | no parseable date | the non-late value for its type |

If your institution changes the rule (different cutoff, different minutes, labs named differently), change the env vars — no code edit needed. For example:

```env
LATE_CUTOFF=2027-02-01
DURATION_THEORY=55
DURATION_THEORY_LATE=45
DURATION_LAB=110
DURATION_LAB_LATE=90
LAB_PATTERN=practical|lab
```

## Resuming, logs and state

- **Resume:** re-running is safe. Topics you already acknowledged are gone from the portal; anything recorded locally is skipped. Failures are retried on the next run.
- **State:** `.state.json` maps course → topic → `{ duration, rating, comments, delivered, at }`. Delete it to forget the local history (it does not undo anything on the portal).
- **Logs:** every run writes `logs/run-<timestamp>.log` (or `dry-run-…`, `verify-…`). Each successful topic is a line with its course, duration and label.
- **Privacy:** `.env`, `.state.json`, `.cookies.json`, `.browser-profile/` and `logs/` are gitignored. Don't commit them — they contain your session and personal records.

## Troubleshooting

**It keeps saying “Login required”.** The window must stay open while you sign in, including the captcha. If you take longer than `LOGIN_TIMEOUT_MS`, raise it. The desktop app starts with a visible window and only switches to headless once a session is saved, so there is always a window to sign in.

**`Server Busy Please try after some time`.** The portal is throttling. The tool reloads and retries; if it happens repeatedly, raise `DELAY_MIN_MS` / `DELAY_MAX_MS` (e.g. `2000`/`3200`) and re-run — it resumes where it left off.

**The session expires mid-run.** The tool notices the login page, pauses and waits for you to sign in again, then continues.

**A duration is rejected.** Some deployments validate the class duration. Use a value the portal accepts; nothing else needs changing.

**“Could not launch a browser”.** Install Google Chrome, or run `npx playwright install chromium` and set `BROWSER_CHANNEL=` (empty) so the bundled browser is used.

**The form isn't found after a portal update.** The control ids probably changed. Set `ELEMENT_PREFIX` accordingly, or open an issue with the new ids.

**`EACCES` / profile lock.** Close any other Chrome instance using `.browser-profile`, or delete that directory (you'll log in again).

## Project structure

```
src/
  config.js    environment parsing, validation, duration rules
  browser.js   browser resolution, persistent profile, cookie snapshot
  portal.js    page primitives: postbacks, dropdowns, fill, submit-and-confirm
  runner.js    scan, submit loop, retries, state, summaries
  index.js     CLI: run / list / verify, confirmation, logging
  gui/
    app.js         Qt window, sidebar, pages, native dialogs and job wiring
    controller.js  UI-agnostic jobs: one-job lock, progress, browser reuse
    ui.js          widget factories and table helpers
    theme.js       the single Qt style sheet
    fields.js      labels, groups and hints for every environment variable
    store.js       effective values, validation, comment-preserving .env writes
    server.js      optional web fallback: HTTP + SSE, same features
    public/        web fallback UI
test/
  mock-portal.js  ASP.NET-like fixture with the same element ids
  e2e.js          CLI: list → run → assertions (durations, rating, comments)
  gui.js          web GUI: assets, settings, scan, verify, dry run, live run
  native.js       Qt app: scan, verify, dry run, live run, settings, job lock
  native-smoke.js quick Qt window construction check
```

The portal markup is intentionally isolated in `src/portal.js` and the selectors in `src/config.js`, so a redesign only needs those touched.

## Testing

```bash
npm test
```

The end-to-end tests spin up a local mock of the acknowledgement page (same ids, same postback behaviour). The CLI test checks that:

- `list` sees every pending topic and submits nothing,
- durations are 60 / 50 for theory and 120 / 100 for labs,
- rating, comment and delivered state arrive correctly,
- nothing is left pending afterwards.

The web GUI test loads the page in a headless browser and checks that:

- every static asset, API endpoint and all 45 settings load,
- settings save to `.env` and are read back,
- scan, verify and dry run submit nothing,
- the confirmation dialog and one-job lock work,
- a live run uses the saved rating and acknowledges all four topics.

Run only the web GUI test with `npm run test:gui`. No network access or real account is involved. A small guard test also checks that a headless run fails fast with sign-in instructions instead of waiting on the login screen, and another checks that the desktop app only switches to headless after a saved session.

The native test opens the real Qt window under `qode` and drives the same actions through the actual widgets: scan, verify, dry run, live run, the one-job lock, and saving settings. It also checks that invalid settings are rejected before writing `.env`:

```bash
npm run test:native
npm run test:native:smoke   # window construction only
```

Both need a desktop session, so they are not part of `npm test`.

## License

MIT © [Salik](mailto:contact@salikkhan.com)
