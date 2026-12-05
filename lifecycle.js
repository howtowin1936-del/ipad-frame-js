const Lifecycle = (() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    openCall: true,
    tickMs: 1000,
    callWaitMs: 20000,
    graceMs: 60000,
    nearRetryMs: 60000,
    nearSeenMs: 3000,
    ghostMs: 30000,
  });
  const FIRED_KEY = 'ipad-frame-js:fired';
  const OPENED_KEY = 'ipad-frame-js:opened';
  const OPEN_WINDOW_MS = 60000;
  const BOOT_QUIET_MS = 300000;
  const PRESENCE_WAIT_MS = 15000;
  const PRESENCE_RETRY_MS = Object.freeze([15000, 30000, 60000]);
  const SCENE_WAIT_MS = 8000;
  const UNMUTE_CHECK_MS = 1000;
  const MAX_LIST = 50;
  const MAX_REMARKS = 50;
  const HOLD_WAIT_MS = 8000;
  const SEND_POLL_MS = 25;
  const TEXT = Object.freeze({ 'これ何': 'これ何？', '見て': '見て' });
  const textFor = (word) => (typeof word === 'string' && Object.prototype.hasOwnProperty.call(TEXT, word) ? TEXT[word] : null);
  const SELF_MS = 5000;
  const SELF_WAIT_MS = 1000;
  const PRESEND_DEFAULTS = Object.freeze({
    presendSampleMs: 200,
    presendMoveDiff: 8,
    presendStillDiff: 3,
    presendSameDiff: 6,
    presendStillMs: 600,
    presendCooldownMs: 3000,
    presendFreshMs: 15000,
  });

  function frameDiff(a, b) {
    if (!a || !b) return Infinity;
    let total = 0;
    for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
    return total / a.length;
  }

  const msg = (e) => (e && e.message ? e.message : String(e));
  const pad = (n) => String(n).padStart(2, '0');

  function parseTimes(list) {
    const mins = [];
    const bad = [];
    for (const s of Array.isArray(list) ? list : []) {
      const m = typeof s === 'string' ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s.trim()) : null;
      if (!m) {
        bad.push(String(s));
        continue;
      }
      const v = Number(m[1]) * 60 + Number(m[2]);
      if (!mins.includes(v)) mins.push(v);
    }
    if (list !== undefined && list !== null && !Array.isArray(list)) bad.push(String(list));
    return { mins, bad };
  }

  function dueKey(wall, mins, graceMs) {
    const d = new Date(wall);
    for (const back of [0, 1]) {
      for (const m of mins) {
        const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() - back, Math.floor(m / 60), m % 60, 0, 0);
        const t = at.getTime();
        if (wall >= t && wall - t < graceMs) {
          return at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate()) + ' ' + pad(at.getHours()) + ':' + pad(at.getMinutes());
        }
      }
    }
    return null;
  }

  function createMachine(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const sched = parseTimes(o.times);
    const store = o.fired || null;
    const fired = new Set();
    if (store) {
      try {
        for (const k of store.load() || []) fired.add(String(k));
      } catch (e) {
      }
    }
    let state = 'wait';
    let logged = false;
    let pressedAt = null;
    const bootUntil = typeof o.bootUntil === 'number' && isFinite(o.bootUntil) ? o.bootUntil : null;
    const quiet = (t) => o.locked === true || (bootUntil !== null && !(typeof t === 'number' && t >= bootUntil));
    let openPending = o.openCall !== false && o.openNow !== false && o.locked !== true;
    let openUntil = typeof o.openUntil === 'number' ? o.openUntil : null;
    let curtain = null;
    let near = false;
    let nearDone = false;
    let nearTry = -Infinity;
    let seenAt = null;
    let noted = null;
    let pendingKey = null;
    let ghostAt = null;
    let ghostHung = false;
    let stuck = false;

    function curtainActs(acts) {
      const want = state === 'wait' && logged && pressedAt === null;
      if (want !== curtain) {
        curtain = want;
        acts.push(want ? 'curtain:show' : 'curtain:hide');
      }
      return acts;
    }

    function remember(key) {
      fired.add(key);
      if (!store) return;
      try {
        store.save(Array.from(fired).slice(-20));
      } catch (e) {
      }
    }

    function observe(t, wall, view) {
      if (typeof t !== 'number' || !isFinite(t)) throw new TypeError('t が数でない');
      const acts = [];
      logged = !!(view && view.logged);
      const inCall = !!(view && view.inCall);
      const live = inCall && (!view || view.live === undefined || !!view.live);
      if (inCall && !live) {
        if (ghostAt === null) ghostAt = t;
      } else {
        ghostAt = null;
        ghostHung = false;
        stuck = false;
      }
      const ghostLong = ghostAt !== null && t - ghostAt >= o.ghostMs;
      if (live && state === 'wait') {
        state = 'call';
        pressedAt = null;
        openPending = false;
        nearDone = true;
        acts.push('call:start');
      } else if (state === 'call' && (!inCall || ghostLong)) {
        state = 'wait';
        acts.push('call:end');
      }
      if (ghostLong && !ghostHung) {
        ghostHung = true;
        acts.push('call:hangup');
      } else if (ghostHung && t - ghostAt >= 2 * o.ghostMs) stuck = true;
      if (state === 'wait' && pressedAt !== null && t - pressedAt >= o.callWaitMs) {
        pressedAt = null;
        acts.push('press:late');
      }
      const key = typeof wall === 'number' && isFinite(wall) ? dueKey(wall, sched.mins, o.graceMs) : null;
      const due = key !== null && !fired.has(key);
      if (openPending && openUntil !== null && !(typeof wall === 'number' && wall < openUntil)) openPending = false;
      if (openPending && quiet(t)) openPending = false;
      if (openPending && state === 'wait' && logged && !inCall && pressedAt === null && view.callReady) {
        if (due) pendingKey = key;
        pressedAt = t;
        acts.push('press:open');
      } else if (due) {
        if (state === 'call') {
          remember(key);
          acts.push('skip:time:in-call');
        } else if (!logged || pressedAt !== null || inCall) {
          const why = !logged ? 'logged-out' : pressedAt !== null ? 'pressing' : 'ghost';
          if (noted !== key + ' ' + why) {
            noted = key + ' ' + why;
            acts.push('skip:time:' + why);
          }
        } else {
          pendingKey = key;
          pressedAt = t;
          acts.push('press:time');
        }
      }
      const fresh = seenAt !== null && t - seenAt <= o.nearSeenMs;
      if (state === 'wait' && logged && pressedAt === null && near && fresh && !nearDone && t - nearTry >= o.nearRetryMs) {
        pressedAt = t;
        nearTry = t;
        acts.push('press:near');
      }
      return curtainActs(acts);
    }

    function seen(t) {
      if (typeof t === 'number' && isFinite(t)) seenAt = t;
    }

    function lift(t) {
      const acts = [];
      near = true;
      seen(t);
      nearDone = state === 'call';
      if (state === 'wait' && logged && pressedAt === null) {
        pressedAt = t;
        nearTry = t;
        acts.push('press:near');
      }
      return curtainActs(acts);
    }

    function lower() {
      near = false;
      return curtainActs([]);
    }

    function tap(t) {
      const acts = [];
      if (typeof t === 'number' && isFinite(t) && state === 'wait' && logged && pressedAt === null && curtain === true) {
        pressedAt = t;
        acts.push('press:tap');
      }
      return curtainActs(acts);
    }

    function pressed() {
      openPending = false;
      if (pendingKey !== null) remember(pendingKey);
      pendingKey = null;
    }

    function pressFailed() {
      pendingKey = null;
      if (state === 'wait') pressedAt = null;
      return curtainActs([]);
    }

    function reopen(wall, t) {
      if (o.openCall === false || state !== 'wait' || pressedAt !== null || typeof wall !== 'number' || !isFinite(wall) || quiet(t)) return false;
      openPending = true;
      openUntil = wall + OPEN_WINDOW_MS;
      return true;
    }

    return {
      options: o,
      bad: sched.bad,
      times: sched.mins,
      observe,
      seen,
      lift,
      lower,
      tap,
      pressed,
      pressFailed,
      reopen,
      get state() {
        return state;
      },
      get pressing() {
        return pressedAt !== null;
      },
      get curtain() {
        return curtain;
      },
      get openPending() {
        return openPending;
      },
      get openUntil() {
        return openUntil;
      },
      get stuck() {
        return stuck;
      },
    };
  }

  function endButtons(doc) {
    const all = [];
    for (const b of doc.querySelectorAll('button[aria-label]')) {
      if (Call.IN_CALL.includes((b.getAttribute('aria-label') || '').trim())) all.push(b);
    }
    return { all, live: all.filter((b) => !b.closest('[aria-hidden="true"], [inert]')) };
  }

  function faultOf(startFault, stalled, stuck) {
    return startFault || (stalled ? 'camera' : null) || (stuck ? 'call-stuck' : null);
  }

  function beatStatus(v) {
    const p = v || {};
    const why = typeof p.why === 'string' ? p.why : '';
    if (p.kind === 'frame' || p.kind === 'skip' || !p.kind) return { send: 'skip', why: 'not-top' };
    if (why.startsWith('loop:')) return { send: 'fail', why };
    if (p.kind !== 'muse') return { send: 'skip', why: p.kind };
    if (!p.logged) return { send: 'skip', why: 'logged-out', retry: true };
    if (p.fault) return { send: 'fail', why: p.fault };
    return { send: 'ok', why: p.state ? 'ok ' + p.state : 'ok' };
  }

  function drain(acts, step) {
    const queue = Array.isArray(acts) ? acts.slice() : [];
    while (queue.length) {
      const more = step(queue.shift());
      if (Array.isArray(more)) queue.push(...more);
    }
  }

  function keepMarks(root, want, onFix, MO, max) {
    let n = 0;
    let done = false;
    const mo = new MO(() => fix());
    function fix() {
      if (done) return;
      const w = want() || {};
      for (const k of Object.keys(w)) {
        const v = w[k];
        if (v === null || v === undefined || root.dataset[k] === v) continue;
        if (n >= max) {
          done = true;
          mo.disconnect();
          onFix(null);
          return;
        }
        root.dataset[k] = v;
        n++;
        onFix(k);
      }
    }
    mo.observe(root, { attributes: true, attributeFilter: ['data-frame', 'data-frame-state'] });
    return {
      fix,
      stop() {
        done = true;
        mo.disconnect();
      },
    };
  }

  function push(list, item) {
    list.push(item);
    if (list.length > MAX_LIST) list.shift();
  }

  function sessionFired(g) {
    let s = null;
    try {
      s = g.sessionStorage || null;
    } catch (e) {
      s = null;
    }
    if (!s) return null;
    return {
      load: () => JSON.parse(s.getItem(FIRED_KEY) || '[]'),
      save: (a) => s.setItem(FIRED_KEY, JSON.stringify(a)),
    };
  }

  function sessionOpened(g, wall) {
    let s = null;
    try {
      s = g.sessionStorage || null;
    } catch (e) {
      s = null;
    }
    const launch = (at) => ({ open: 'launch', until: at + OPEN_WINDOW_MS });
    if (!s) return launch(wall);
    let v = null;
    try {
      v = s.getItem(OPENED_KEY);
    } catch (e) {
      return launch(wall);
    }
    if (v === null || v === undefined) {
      try {
        s.setItem(OPENED_KEY, String(wall));
      } catch (e) {
      }
      return launch(wall);
    }
    const at = /^\d+$/.test(String(v)) ? Number(v) : NaN;
    if (wall - at >= 0 && wall - at < OPEN_WINDOW_MS) return launch(at);
    return { open: 'reload', until: null };
  }

  function start(frame, extra) {
    const g = globalThis;
    const doc = g.document;
    if (!doc || !doc.documentElement || typeof doc.querySelectorAll !== 'function' || typeof g.MutationObserver !== 'function' ||
      !g.location || typeof g.setInterval !== 'function') return null;
    if (g.__FRAME_LIFE__) return g.__FRAME_LIFE__;
    const now = () => g.performance.now();
    const boot = { detections: 0, faceHits: 0, nearFrontalHits: 0 };
    const markBoot = (name, t) => {
      if (boot[name] === undefined) boot[name] = Math.round(t ?? now());
    };
    const startedAt = now();
    markBoot('lifecycleStartMs', startedAt);
    const cfg = (frame && frame.config) || {};
    const presenceLate = cfg.presenceLate !== false;
    const presend = cfg.presend === true;
    const p = {};
    for (const [key, value] of Object.entries(PRESEND_DEFAULTS)) {
      const min = key === 'presendSampleMs' ? 1 : 0;
      p[key] = Number.isFinite(cfg[key]) && cfg[key] >= min ? cfg[key] : value;
    }
    const x = extra || {};
    const rec = {
      version: frame ? frame.version : null,
      kind: null,
      state: null,
      presence: 'off',
      presenceTries: 0,
      presenceFiles: null,
      revives: [],
      hold: 'off:wait',
      presses: [],
      shots: [],
      presends: [],
      selfSkips: 0,
      unmutes: [],
      chimes: [],
      overlays: 0,
      heartbeat: null,
      fault: null,
      remarks: 0,
      errors: [],
      lastVoice: null,
      boot,
    };
    g.__FRAME_LIFE__ = rec;
    const err = (where, e) => push(rec.errors, where + ': ' + msg(e));

    const lock = Lockdown.start({ css: typeof x.css === 'string' ? x.css : '', home: cfg.home, museHosts: cfg.museHosts, loginHosts: cfg.loginHosts });
    const kindNow = () => (lock.decision ? lock.decision.kind : null);
    rec.kind = kindNow();
    if (rec.kind === 'muse') {
      rec.state = 'wait';
      doc.documentElement.dataset.frameState = 'wait';
    }
    try {
      const mark = frame && frame.version !== undefined && frame.version !== null ? String(frame.version) : null;
      keepMarks(doc.documentElement, () => ({ frame: mark, frameState: rec.kind === 'muse' ? rec.state : null }), (k) => {
        if (k === null) err('marks', '印を ' + MAX_REMARKS + ' 回戻したので、見るのをやめた');
        else rec.remarks++;
      }, g.MutationObserver, MAX_REMARKS).fix();
    } catch (e) {
      err('marks', e);
    }
    const view = (checkReady = false) => {
      const { button, reason: r } = Call.find(doc);
      if (rec.kind === 'muse' && boot.callButtonSeenMs === undefined) {
        const buttonReason = r === 'in-call' ? Call.find(doc, undefined, []).reason : r;
        if (buttonReason !== 'none') markBoot('callButtonSeenMs');
      }
      const callReady = checkReady && r === 'ok' && !button.matches(':disabled') && !button.closest('[aria-hidden="true"], [inert], [hidden]') &&
        (button.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ??
          (button.getClientRects().length > 0 && g.getComputedStyle(button).visibility === 'visible'));
      if (callReady) markBoot('callButtonReadyMs');
      return { logged: r !== 'none', inCall: r === 'in-call', live: r === 'in-call' && endButtons(doc).live.length > 0, callReady };
    };
    let fault = null;
    let stalled = false;
    const beat = Heartbeat.start({
      url: cfg.ping,
      status: () =>
        beatStatus({ kind: kindNow(), why: lock.decision ? lock.decision.why : '', logged: kindNow() === 'muse' && view().logged, fault: rec.fault, state: rec.state }),
    });
    rec.heartbeat = beat.record;
    if (rec.kind !== 'muse') return rec;

    const root = doc.documentElement;
    const curtain = Curtain.create(doc, {
      onTap: () => {
        try {
          apply(machine.tap(now()));
        } catch (e) {
          err('tap', e);
        }
      },
    });
    const wall0 = Date.now();
    const opened = sessionOpened(g, wall0);
    const locked = cfg.locked === true;
    const up = typeof cfg.uptimeSec === 'number' && isFinite(cfg.uptimeSec) && cfg.uptimeSec >= 0 ? cfg.uptimeSec : null;
    const bootLeft = up !== null && up * 1000 < BOOT_QUIET_MS ? BOOT_QUIET_MS - up * 1000 : null;
    const quietOpen = locked || bootLeft !== null;
    const mo = {
      times: cfg.times, openCall: cfg.openCall, openNow: opened.open === 'launch' && !quietOpen, openUntil: quietOpen ? null : opened.until,
      locked, bootUntil: bootLeft === null ? null : startedAt + bootLeft, fired: sessionFired(g),
    };
    if (typeof cfg.ghostMs === 'number' && isFinite(cfg.ghostMs) && cfg.ghostMs >= 1000) mo.ghostMs = cfg.ghostMs;
    const machine = createMachine(mo);
    rec.open = opened.open;
    rec.openUntil = machine.openUntil;
    rec.locked = locked;
    rec.bootUntil = bootLeft === null ? null : Math.ceil(wall0 + bootLeft);
    rec.shows = 0;
    rec.lastShow = null;
    const setFault = () => {
      rec.fault = faultOf(fault, stalled, machine.stuck);
    };
    if (machine.bad.length) err('times', '読めない時刻 ' + machine.bad.join('・'));
    let presence = null;
    let camera = null;
    let listen = null;
    let activeCall = null;
    let openPressWaiting = false;
    let voiceBeforeCall = false;
    let awaitingWindow = false;
    let presenceStarted = false;
    let presenceTimer;
    let presenceRetryAt = null;
    let presenceLastErr = null;
    let busy = false;
    let presendAfter = 0;
    let presending = null;
    let hold = null;
    rec.state = 'wait';
    root.dataset.frameState = 'wait';

    function holdStart() {
      const call = activeCall;
      if (hold || !call) return;
      if (!camera) {
        rec.hold = 'off:no-camera';
        return;
      }
      let h;
      try {
        h = Photo.hold(camera);
      } catch (e) {
        rec.hold = 'off:error';
        err('hold', e);
        return;
      }
      hold = h;
      rec.hold = h.state;
      h.ready.then((ok) => {
        if (hold !== h) return;
        rec.hold = h.state;
        if (!ok && h.error) err('hold', h.error);
        call.holdReady = ok;
        maybeWatchScene(call);
      }).catch((e) => err('hold', e));
    }

    function holdEnd() {
      const h = hold;
      hold = null;
      if (!h) {
        if (rec.hold !== 'off:wait') rec.hold = 'off:ended';
        return;
      }
      rec.hold = 'off:ended';
      h.release().then(
        (r) => {
          if (r && r.restored === false) err('hold', '戻せない: ' + r.restoreError);
        },
        (e) => err('hold', e),
      );
    }

    function reviveCamera() {
      if (!presence || typeof presence.revive !== 'function') return;
      try {
        presence.revive('wait');
      } catch (e) {
        err('presence', e);
      }
    }

    function allowScene(call) {
      if (!call || !presend || call.sceneAllowed) return;
      call.sceneAllowed = true;
      g.clearTimeout(call.sceneTimer);
      maybeWatchScene(call);
    }

    function maybeWatchScene(call) {
      if (activeCall !== call || !call.holdReady || !call.sceneAllowed || call.stopSampling) return;
      try {
        watchScene(call);
      } catch (e) {
        err('hold', e);
      }
    }

    function samplerOf(call) {
      if (!call.sample) {
        const track = camera.stream?.getVideoTracks?.()[0];
        const sample = Photo.frameSampler(doc);
        call.sample = (image) => track && (track.readyState !== 'live' || track.muted) ? null : sample(image);
      }
      return call.sample;
    }

    function watchScene(call) {
      const src = camera.video || camera;
      samplerOf(call);
      let pending = null;
      const tick = () => {
        if (typeof src.requestVideoFrameCallback !== 'function') sampleScene(call, src, src.currentTime);
        else if (pending === null) {
          pending = src.requestVideoFrameCallback(() => {
            pending = null;
            sampleScene(call, src);
          });
        }
      };
      tick();
      const timer = g.setInterval(tick, p.presendSampleMs);
      call.stopSampling = () => {
        g.clearInterval(timer);
        if (pending !== null) src.cancelVideoFrameCallback?.(pending);
      };
    }

    function sampleScene(call, src, videoTime) {
      if (activeCall !== call) return;
      const t = now();
      const prev = call.previous;
      const visible = doc.visibilityState !== 'hidden';
      if (visible && prev && typeof videoTime === 'number' && videoTime === prev.videoTime) return;
      const frame = visible ? call.sample(src) : null;
      call.previous = frame ? { frame, at: t, videoTime } : null;
      if (!prev || !frame || t - prev.at > p.presendSampleMs * 2) {
        call.motion = null;
        call.stillSince = null;
        return;
      }
      const delta = frameDiff(frame, prev.frame);
      if (delta >= p.presendMoveDiff) call.motion = delta;
      if (delta >= p.presendMoveDiff || delta > p.presendStillDiff) {
        call.stillSince = null;
        return;
      }
      if (call.motion === null) return;
      call.stillSince ??= prev.at;
      if (t - call.stillSince < p.presendStillMs || busy || t < presendAfter) return;
      const motion = call.motion;
      call.motion = null;
      call.stillSince = null;
      const diff = frameDiff(frame, call.lastPhoto?.frame);
      if (diff <= p.presendSameDiff) return;
      const shot = { at: Date.now(), ok: false, why: null, motion, still: delta, diff: Number.isFinite(diff) ? diff : null };
      push(rec.presends, shot);
      presending = sendPhoto(shot, null, call, t, frame).finally(() => { presending = null; });
    }

    let self = null;
    async function shootFlow(hit, call) {
      const inSameCall = () => activeCall === call;
      if (!inSameCall()) return;
      const t0 = now();
      const at = Date.now();
      if (self && (self.until === null || t0 <= self.until) && hit && hit.key && Listen.clean(hit.text).includes(self.flat)) {
        const end = t0 + SELF_WAIT_MS;
        while (inSameCall() && !Listen.withPhoto(hit.key) && now() < end) await new Promise((r) => g.setTimeout(r, 50));
        if (!inSameCall()) return;
        if (Listen.withPhoto(hit.key)) {
          rec.selfSkips++;
          return;
        }
      }
      const word = hit && hit.word;
      const text = textFor(word);
      const shot = { at, word, ok: false, why: null };
      push(rec.shots, shot);
      const camEnd = now() + HOLD_WAIT_MS;
      while (!camera && presenceLate && rec.presence !== 'failed' && inSameCall() && now() < camEnd) {
        await new Promise((r) => g.setTimeout(r, 50));
      }
      if (!inSameCall()) {
        shot.why = 'ended';
        return;
      }
      if (!camera) {
        shot.why = 'no-camera';
        return;
      }
      const last = call.lastPhoto;
      if (text && !busy && last?.presend && last.at <= t0 && t0 - last.at <= p.presendFreshMs &&
          call.previous && now() - call.previous.at <= p.presendSampleMs * 2 &&
          doc.visibilityState !== 'hidden' && frameDiff(call.sample(camera.video || camera), last.frame) <= p.presendSameDiff) {
        shot.ok = true;
        shot.why = 'present';
        return;
      }
      if (presending) await presending;
      if (!inSameCall()) {
        shot.why = 'ended';
        return;
      }
      if (busy) {
        shot.why = 'busy';
        return;
      }
      await sendPhoto(shot, cfg.photoText === true ? text : null, call, t0);
    }

    async function sendPhoto(shot, text, call, t0, candidate = null) {
      const inSameCall = () => activeCall === call;
      const canSend = () => inSameCall() && (!candidate || doc.visibilityState !== 'hidden');
      busy = true;
      try {
        let got;
        const h = hold;
        const gopts = {};
        if (h) {
          let id = null;
          const ready = await Promise.race([h.ready, new Promise((r) => (id = g.setTimeout(r, HOLD_WAIT_MS)))]);
          g.clearTimeout(id);
          if (!canSend() || hold !== h) {
            shot.why = 'ended';
            return;
          }
          if (ready === undefined) {
            shot.why = 'hold-timeout';
            return;
          }
          Object.assign(gopts, h.opts());
        }
        gopts.sample = presend ? samplerOf(call) : call.sample;
        shot.held = gopts.raise === null;
        try {
          got = await Photo.grab(camera, gopts);
        } catch (e) {
          shot.why = e && e.code === 'no-frame' ? 'no-frame' : 'grab';
          err('photo', e);
          return;
        }
        shot.grabMs = Math.round(now() - t0);
        shot.width = got.width;
        shot.height = got.height;
        shot.bytes = got.blob && typeof got.blob.size === 'number' ? got.blob.size : null;
        if (typeof got.quality === 'number') shot.quality = got.quality;
        if (typeof got.settleMs === 'number') {
          shot.settleMs = got.settleMs;
          shot.light = [got.light0, got.light1].map((x) => (typeof x === 'number' ? Math.round(x) : null));
        }
        if (!canSend()) {
          shot.why = 'ended';
          return;
        }
        if (candidate && frameDiff(candidate, got.frame) > p.presendSameDiff) {
          shot.why = 'changed';
          return;
        }
        const ts = now();
        const mine = text ? { flat: Listen.clean(text), until: null } : null;
        if (mine) self = mine;
        let r = null;
        try {
          const opts = { pollMs: SEND_POLL_MS, canSend };
          if (!candidate) opts.text = text;
          r = await Photo.send(doc, got.blob, opts);
        } finally {
          if (mine && self === mine) {
            if (r && r.clicks > 0) mine.until = now() + SELF_MS;
            else self = null;
          }
        }
        shot.sendMs = Math.round(now() - ts);
        shot.pressMs = r.pressMs;
        shot.text = typeof r.text === 'string' ? r.text : null;
        if (typeof r.textMs === 'number') shot.textMs = r.textMs;
        if (typeof r.textLanded === 'boolean') shot.textLanded = r.textLanded;
        if (r.textWhy) {
          shot.textWhy = r.textWhy;
          err('photo', '字を付けられない（' + r.textWhy + '）・字の無いまま「送信」を押した');
        }
        if (r.textLanded === false && shot.text !== null) err('photo', '載った写真の吹き出しに字「' + shot.text + '」が無い');
        if (typeof r.keptText === 'boolean') {
          shot.keptText = r.keptText;
          if (!r.keptText) err('photo', '送る前に除けた欄の字を欄へ戻せない');
        }
        shot.ok = r.ok;
        shot.why = r.why;
        if (presend && (r.ok || r.clicks > 0)) {
          presendAfter = now() + p.presendCooldownMs;
          if (inSameCall()) call.lastPhoto = r.ok ? { frame: got.frame, at: now(), presend: !!candidate } : null;
          if (candidate && r.ok) shot.landedAt = Date.now();
        }
        shot.tries = r.tries;
        shot.clicks = r.clicks;
        shot.dropped = r.dropped;
        if (r.left > 0) {
          shot.left = r.left;
          err('photo', '下書きが ' + r.left + ' 枚残った（' + r.why + '）');
        }
        if (!candidate && r.ok && inSameCall()) {
          if (cfg.chime === true) Chime.play().then((c) => push(rec.chimes, c.why), (e) => push(rec.chimes, 'error: ' + msg(e)));
          if (cfg.overlay === true && Overlay.show(got.blob, { doc }).shown) rec.overlays++;
        }
      } catch (e) {
        shot.why = 'error';
        err('photo', e);
      } finally {
        busy = false;
      }
    }

    function checkMic(call) {
      const m = call && call.mic;
      if (!m || m.done) return;
      try {
        if (m.pressedAt !== null) {
          const s = Call.mic(doc).state;
          if (s !== 'not-muted' && now() - m.pressedAt < UNMUTE_CHECK_MS) return;
          m.entry.after = s;
          m.done = true;
          if (s !== 'not-muted') err('unmute', '押したが消音が外れなかった（' + s + '）');
          return;
        }
        const r = Call.unmute(doc);
        if (!m.entry) push(rec.unmutes, (m.entry = { at: Date.now(), result: r }));
        else {
          m.entry.result = r;
          m.entry.waitMs = Math.round(now() - m.startedAt);
        }
        if (r === 'pressed') m.pressedAt = now();
        else if (r !== 'none' && r !== 'disabled') {
          m.done = true;
          if (r !== 'not-muted') err('unmute', 'マイクの釦を読めず押さなかった（' + r + '）');
        }
      } catch (e) {
        m.done = true;
        err('unmute', e);
      }
    }
    function endMic(call) {
      const m = call && call.mic;
      if (!m || m.done) return;
      m.done = true;
      if (!m.entry) return;
      if (m.pressedAt !== null) m.entry.after = 'ended';
      else err('unmute', '通話の終わりまでマイクの釦を押せなかった（' + m.entry.result + '）');
    }

    function apply(acts) {
      drain(acts, (a) => {
        if (a === 'curtain:show') {
          curtain.show();
          markBoot('curtainDownMs');
        } else if (a === 'curtain:hide') {
          if (machine.curtain === true) return null;
          const wasShown = curtain.shown;
          curtain.hide();
          if (wasShown) markBoot('curtainUpMs');
          if (wasShown && !machine.pressing) {
            openPressWaiting = false;
            allowScene(activeCall);
          }
        } else if (a === 'press:open' || a === 'press:near' || a === 'press:time' || a === 'press:tap') {
          lock.hold(true);
          voiceBeforeCall = false;
          const started = now();
          const r = Call.press(doc);
          push(rec.presses, { at: Date.now(), why: a.slice(6), result: r });
          if (r !== 'ok') return machine.pressFailed(now());
          markBoot('pressedMs', started);
          openPressWaiting = a === 'press:open';
          awaitingWindow = true;
          machine.pressed();
        } else if (a === 'press:late') {
          openPressWaiting = false;
          voiceBeforeCall = false;
          awaitingWindow = false;
          push(rec.presses, { at: Date.now(), why: 'late', result: 'no-call' });
          reviveCamera();
        } else if (a.startsWith('skip:')) {
          push(rec.presses, { at: Date.now(), why: a.slice(5), result: 'skipped' });
        } else if (a === 'call:start') {
          const call = {
            sample: null, stopSampling: null, previous: null, motion: null, stillSince: null, lastPhoto: null,
            holdReady: false, sceneAllowed: false, sceneTimer: undefined,
          };
          activeCall = call;
          markBoot('callStartMs');
          if (awaitingWindow) openPressWaiting = false;
          if (presend) {
            if (voiceBeforeCall || awaitingWindow) allowScene(call);
            else call.sceneTimer = g.setTimeout(() => allowScene(call), SCENE_WAIT_MS);
          }
          voiceBeforeCall = false;
          awaitingWindow = false;
          rec.state = 'call';
          root.dataset.frameState = 'call';
          call.mic = { entry: null, done: false, pressedAt: null, startedAt: now() };
          if (presence) presence.setInCall(true);
          holdStart();
          if (!listen) {
            try {
              listen = Listen.start({ doc, onHit: (hit) => shootFlow(hit, call), onError: (e) => err('listen', e) });
            } catch (e) {
              err('listen', e);
            }
          }
        } else if (a === 'call:end') {
          endMic(activeCall);
          g.clearTimeout(activeCall?.sceneTimer);
          activeCall?.stopSampling?.();
          activeCall = null;
          rec.state = 'wait';
          root.dataset.frameState = 'wait';
          if (presence) presence.setInCall(false);
          if (listen) listen.stop();
          listen = null;
          holdEnd();
          reviveCamera();
        } else if (a === 'call:hangup') {
          const e = endButtons(doc);
          const b = e.live.length === 0 ? e.all[0] : null;
          if (b) b.click();
          push(rec.presses, { at: Date.now(), why: 'ghost', result: b ? 'hangup' : e.live.length ? 'live' : 'none' });
        }
        return null;
      });
      setFault();
      lock.hold(machine.pressing);
    }

    const presenceDeadline = startedAt + PRESENCE_WAIT_MS;
    function maybeStartPresence() {
      if (presenceStarted || doc.visibilityState === 'hidden') return;
      if (presenceRetryAt !== null) {
        if (now() >= presenceRetryAt) startPresence();
        return;
      }
      if (!presenceLate) return;
      if (now() >= presenceDeadline ||
          (!machine.openPending && !openPressWaiting && boot.callButtonReadyMs !== undefined)) startPresence();
    }

    function observePage() {
      try {
        const v = view(machine.openPending || boot.callButtonReadyMs === undefined);
        if (doc.visibilityState === 'hidden') v.callReady = false;
        apply(machine.observe(now(), Date.now(), v));
      } catch (e) {
        err('tick', e);
      }
      if (activeCall) checkMic(activeCall);
    }
    const tick = () => {
      observePage();
      maybeStartPresence();
    };
    let wasHidden = doc.visibilityState === 'hidden';
    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState !== 'visible') {
          wasHidden = true;
          return;
        }
        if (!wasHidden) return;
        wasHidden = false;
        rec.shows++;
        rec.lastShow = Date.now();
        observePage();
        if (machine.reopen(Date.now(), now())) {
          rec.openUntil = machine.openUntil;
          tick();
        } else maybeStartPresence();
      });
    }
    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('playing', (e) => {
        const el = e && e.target;
        if (!el || el.tagName !== 'AUDIO' || (!activeCall && !machine.pressing)) return;
        if (boot.pressedMs !== undefined) {
          markBoot('voiceMs');
          rec.lastVoice = Date.now();
        }
        if (activeCall) allowScene(activeCall);
        else voiceBeforeCall = true;
        openPressWaiting = false;
        maybeStartPresence();
      }, true);
    }
    try {
      new g.MutationObserver(tick).observe(root, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'disabled', 'aria-disabled', 'aria-hidden', 'inert', 'hidden'],
      });
    } catch (e) {
      err('observer', e);
    }

    async function startPresence() {
      if (presenceStarted) return;
      presenceStarted = true;
      g.clearTimeout(presenceTimer);
      rec.presence = 'off';
      rec.presenceTries++;
      markBoot('presenceStartMs');
      try {
        const onFirstFrame = () => markBoot('firstFrameMs');
        camera = cfg.camera || camera || (await Presence.openCamera(onFirstFrame));
        holdStart();
        presence = await Presence.start({
          camera,
          detector: cfg.detector,
          baseUrl: cfg.baseUrl,
          onFirstFrame: cfg.camera ? onFirstFrame : undefined,
          boot: {
            mark: markBoot,
            count(name) {
              if (boot.pressedMs === undefined) boot[name]++;
            },
          },
          onSeen: () => machine.seen(now()),
          onLift: () => apply(machine.lift(now())),
          onLower: () => apply(machine.lower(now())),
          onFiles: (from) => {
            rec.presenceFiles = from;
          },
          onError: (e) => err('presence', e),
          onStall: (on) => {
            stalled = !!on;
            setFault();
          },
          reopen: cfg.camera ? undefined : () => Presence.openCamera(),
          onCamera: (c) => {
            camera = c;
          },
          onRevive: (r) => push(rec.revives, Object.assign({ at: Date.now() }, r)),
        });
        rec.presence = 'on';
        presenceRetryAt = null;
        fault = null;
        setFault();
        if (machine.state === 'call') presence.setInCall(true);
      } catch (e) {
        fault = 'presence';
        setFault();
        rec.presence = 'failed';
        const m = msg(e);
        if (m !== presenceLastErr) err('presence', e);
        presenceLastErr = m;
        presenceRetryAt = now() + PRESENCE_RETRY_MS[Math.min(rec.presenceTries, PRESENCE_RETRY_MS.length) - 1];
        presenceStarted = false;
      }
    }
    if (presenceLate) {
      rec.presence = 'wait';
      presenceTimer = g.setTimeout(maybeStartPresence, Math.max(0, presenceDeadline - now()));
    }
    tick();
    g.setInterval(tick, machine.options.tickMs);
    if (!presenceLate) startPresence();
    return rec;
  }

  return { DEFAULTS, FIRED_KEY, MAX_REMARKS, TEXT, textFor, parseTimes, dueKey, createMachine, sessionOpened, endButtons, drain, keepMarks, faultOf, beatStatus, start };
})();
