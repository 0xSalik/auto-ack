'use strict';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Thin wrapper around the ASP.NET WebForms page. The portal only updates its
 * dropdowns / saves data through real postbacks, so every change that the
 * server needs to see is triggered through the DOM (selectOption / click) and
 * awaited on the network.
 */
class Portal {
  constructor(page, cfg, { log }) {
    this.page = page;
    this.cfg = cfg;
    this.log = log;
    this.sel = cfg.selectors;
  }

  // --- navigation / session ------------------------------------------------

  async open() {
    await this.page.goto(this.cfg.portal.startUrl, {
      waitUntil: 'domcontentloaded',
      timeout: this.cfg.pacing.navTimeout,
    });
    await this.page.waitForTimeout(300);
    if (await this.isLoginPage()) {
      await this.waitForLogin();
    }
    await this.goToForm();
  }

  async isLoginPage() {
    if (this.page.url().includes('/Account/Login')) return true;
    if (await this.hasForm()) return false;
    // A 403 or a broken page is not a login screen. Only wait for the user
    // when the page actually asks for credentials.
    return this.hasLoginForm();
  }

  async hasLoginForm() {
    try {
      await this.page.waitForSelector('input[type="password"]', {
        timeout: 500,
        state: 'attached',
      });
      return true;
    } catch {
      return false;
    }
  }

  async hasForm() {
    try {
      await this.page.waitForSelector(this.sel.course, { timeout: 1500, state: 'attached' });
      return true;
    } catch {
      return false;
    }
  }

  async waitForLogin() {
    if (this.cfg.browser.headless) {
      throw new Error(
        'Login required, but HEADLESS is enabled. Set HEADLESS=false (or use the GUI\'s ' +
          'Open portal browser), sign in once, then retry.'
      );
    }

    const seconds = Math.round(this.cfg.browser.loginTimeout / 1000);
    this.log('Login required — sign in inside the browser window (registration number, password, captcha).');
    this.log(`Waiting up to ${seconds}s for the portal session ...`);

    const deadline = Date.now() + this.cfg.browser.loginTimeout;
    let triedForm = false;

    while (Date.now() < deadline) {
      await sleep(2000);

      // Still on the login screen: keep waiting for the user.
      if (this.page.url().includes('/Account/Login')) continue;

      // Signed in. Some flows land on the dashboard instead of the ReturnUrl,
      // so go to the acknowledgement form ourselves (once).
      if (await this.hasForm()) {
        this.log('Logged in.');
        return;
      }
      if (!triedForm) {
        triedForm = true;
        await this.page
          .goto(this.cfg.portal.startUrl, {
            waitUntil: 'domcontentloaded',
            timeout: this.cfg.pacing.navTimeout,
          })
          .catch(() => {});
        await this.page.waitForTimeout(500);
        if (!this.page.url().includes('/Account/Login') && (await this.hasForm())) {
          this.log('Logged in.');
          return;
        }
      }
    }
    throw new Error(
      `Login timed out after ${seconds}s. Increase LOGIN_TIMEOUT_MS or log in and run again.`
    );
  }

  async goToForm() {
    if (!this.page.url().includes(this.cfg.portal.path.split('?')[0])) {
      await this.page.goto(this.cfg.portal.startUrl, {
        waitUntil: 'domcontentloaded',
        timeout: this.cfg.pacing.navTimeout,
      });
    }
    try {
      await this.page.waitForSelector(this.sel.course, { timeout: 15000, state: 'attached' });
    } catch {
      if (await this.isLoginPage()) {
        await this.waitForLogin();
        return this.goToForm();
      }
      throw new Error(
        `The acknowledgement form did not load at ${this.page.url()}. ` +
          (this.cfg.browser.headless
            ? 'If the portal blocks headless browsers, turn Headless mode off in Settings.'
            : 'Check PORTAL_BASE_URL / ACK_PAGE_PATH.')
      );
    }
  }

  async reload() {
    await this.page.goto(this.cfg.portal.startUrl, {
      waitUntil: 'domcontentloaded',
      timeout: this.cfg.pacing.navTimeout,
    });
    await this.page.waitForTimeout(300);
    if (await this.isLoginPage()) await this.waitForLogin();
    await this.goToForm();
  }

  // --- state ---------------------------------------------------------------

  async snapshot() {
    return this.page.evaluate((selectors) => {
      const q = (s) => document.querySelector(s);
      const session = q(selectors.session);
      const course = q(selectors.course);
      const topic = q(selectors.topic);
      const duration = q(selectors.duration);
      const rating = q(selectors.rating);
      const comments = q(selectors.comments);
      const yes = q(selectors.deliveredYes);
      return {
        url: location.href,
        title: document.title,
        body: document.body ? document.body.innerText.slice(0, 600) : '',
        hasForm: Boolean(course),
        session: session ? session.value : null,
        sessionText:
          session && session.selectedIndex >= 0 ? session.options[session.selectedIndex].text.trim() : null,
        course: course ? course.value : null,
        courseText:
          course && course.selectedIndex >= 0 ? course.options[course.selectedIndex].text.trim() : null,
        topics: topic
          ? [...topic.options]
              .filter((option) => option.value && option.value !== '0')
              .map((option) => ({ value: option.value, text: option.text.trim() }))
          : null,
        topicValue: topic ? topic.value : null,
        duration: duration ? duration.value : null,
        rating: rating ? rating.value : null,
        comments: comments ? comments.value : null,
        delivered: yes ? yes.checked : null,
      };
    }, this.sel);
  }

  static isBusy(snap) {
    if (!snap) return true;
    if (!snap.hasForm) return true;
    if (snap.url.includes('ErrorPage')) return true;
    return /server busy/i.test(snap.body);
  }

  // --- interactions --------------------------------------------------------

  async postback(trigger, description) {
    const responsePromise = this.page
      .waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().includes(this.cfg.portal.path.split('?')[0]),
        { timeout: this.cfg.pacing.postbackTimeout }
      )
      .catch(() => null);

    await trigger();
    const response = await responsePromise;

    await this.page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
    await this.page.waitForTimeout(this.cfg.pacing.settle);

    if (!response) this.log(`  (no response observed for ${description || 'postback'})`);
    return response;
  }

  async selectSession(value) {
    if (!value) return;

    const snap = await this.snapshot();
    if (snap.sessionText === value || snap.session === value) return;

    await this.postback(
      () => this.page.selectOption(this.sel.session, value),
      'session'
    );
    const after = await this.snapshot();
    if (!after || (after.sessionText !== value && after.session !== value)) {
      throw new Error(`Session "${value}" could not be selected (available: ${after ? after.sessionText : 'n/a'}).`);
    }
    this.log(`Session: ${value}`);
  }

  async readCourses() {
    const courses = await this.page.$$eval(`${this.sel.course} option`, (options) =>
      options
        .filter((option) => option.value !== '0' && option.value !== '')
        .map((option) => ({ value: option.value, text: option.text.trim() }))
    );
    if (!courses.length) throw new Error('No courses found on the portal.');
    return courses;
  }

  async selectCourse(course) {
    const attempts = Math.max(1, this.cfg.pacing.retries + 1);
    for (let attempt = 1; attempt <= attempts; attempt++) {
      await this.postback(
        () => this.page.selectOption(this.sel.course, course.value),
        `course ${course.text}`
      );
      const snap = await this.snapshot();

      if (!Portal.isBusy(snap) && snap.course === course.value) return snap;

      this.log(`  could not load "${course.text}" (attempt ${attempt}/${attempts}), retrying ...`);
      await sleep(this.cfg.pacing.retryBackoff * attempt);
      await this.reload();
    }
    throw new Error(`Course "${course.text}" could not be selected.`);
  }

  async readTopics() {
    const snap = await this.snapshot();
    if (Portal.isBusy(snap)) return null;
    return snap.topics || [];
  }

  async selectTopic(topic) {
    await this.postback(
      () => this.page.selectOption(this.sel.topic, topic.value),
      `topic ${topic.value}`
    );
    const snap = await this.snapshot();
    if (Portal.isBusy(snap) || snap.topicValue !== topic.value) return false;
    return true;
  }

  async fillForm({ delivered, duration, rating, comments }) {
    const values = await this.page.evaluate(
      ({ selectors, delivered, duration, rating, comments }) => {
        const q = (s) => document.querySelector(s);
        const yes = q(selectors.deliveredYes);
        const no = q(selectors.deliveredNo);
        const durationField = q(selectors.duration);
        const ratingField = q(selectors.rating);
        const commentsField = q(selectors.comments);
        if (!yes || !no || !durationField || !ratingField || !commentsField) return null;

        yes.checked = delivered;
        no.checked = !delivered;
        durationField.value = String(duration);
        ratingField.value = String(rating);
        commentsField.value = comments;

        return {
          delivered: yes.checked,
          duration: durationField.value,
          rating: ratingField.value,
          comments: commentsField.value,
          topic: q(selectors.topic) ? q(selectors.topic).value : null,
        };
      },
      {
        selectors: this.sel,
        delivered,
        duration,
        rating,
        comments,
      }
    );

    if (!values) return { ok: false, reason: 'form fields not found' };

    const expected = {
      delivered: delivered === true,
      duration: String(duration),
      rating: String(rating),
      comments,
    };
    const matches =
      values.delivered === expected.delivered &&
      values.duration === expected.duration &&
      values.rating === expected.rating &&
      values.comments === expected.comments;

    return matches ? { ok: true, values } : { ok: false, reason: `form not set as expected: ${JSON.stringify(values)}` };
  }

  async submitAndConfirm(topic) {
    await this.postback(() => this.page.click(this.sel.submit), 'submit');

    const deadline = Date.now() + 20000;
    let last = null;
    while (Date.now() < deadline) {
      const snap = await this.snapshot();
      last = snap;
      if (!Portal.isBusy(snap)) {
        const stillListed = (snap.topics || []).some((t) => t.value === topic.value);
        if (!stillListed) return { ok: true };
      }
      await sleep(400);
    }

    if (Portal.isBusy(last)) return { ok: false, reason: 'portal returned an error page after submit' };
    return { ok: false, reason: 'topic still listed after submit' };
  }
}

module.exports = { Portal, sleep };
