const Lifecycle = (() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    tickMs: 1000,
    callWaitMs: 20000,
    graceMs: 60000,
    nearRetryMs: 60000,
    ghostMs: 30000,
  });
  const FIRED_KEY = 'ipad-frame-js:fired';
  const MAX_LIST = 50;
  const MAX_REMARKS = 50;
  const HOLD_WAIT_MS = 8000;
  const SEND_POLL_MS = 25;
  const TEXT = Object.freeze({ 'これ何': 'これ何？', '見て': '見て' });
  const textFor = (word) => (typeof word === 'string' && Object.prototype.hasOwnProperty.call(TEXT, word) ? TEXT[word] : null);
  const SELF_MS = 5000;
  const SELF_WAIT_MS = 1000;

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
    let curtain = null;
    let near = false;
    let nearDone = false;
    let nearTry = -Infinity;
    let noted = null;
    let pendingKey = null;
    let ghostAt = null;
    let ghostHung = false;
    let stuck = false;

    function curtainActs(acts) {
      const want = state === 'wait' && (logged || pressedAt !== null);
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
      if (key && !fired.has(key)) {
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
      if (state === 'wait' && logged && pressedAt === null && near && !nearDone && t - nearTry >= o.nearRetryMs) {
        pressedAt = t;
        nearTry = t;
        acts.push('press:near');
      }
      return curtainActs(acts);
    }

    function lift(t) {
      const acts = [];
      near = true;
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

    function pressed() {
      if (pendingKey !== null) remember(pendingKey);
      pendingKey = null;
    }

    function pressFailed() {
      pendingKey = null;
      if (state === 'wait') pressedAt = null;
      return curtainActs([]);
    }

    return {
      options: o,
      bad: sched.bad,
      times: sched.mins,
      observe,
      lift,
      lower,
      pressed,
      pressFailed,
      get state() {
        return state;
      },
      get pressing() {
        return pressedAt !== null;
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

  function start(frame, extra) {
    const g = globalThis;
    const doc = g.document;
    if (!doc || !doc.documentElement || typeof doc.querySelectorAll !== 'function' || typeof g.MutationObserver !== 'function' ||
      !g.location || typeof g.setInterval !== 'function') return null;
    if (g.__FRAME_LIFE__) return g.__FRAME_LIFE__;
    const cfg = (frame && frame.config) || {};
    const x = extra || {};
    const rec = {
      version: frame ? frame.version : null,
      kind: null,
      state: null,
      presence: 'off',
      hold: 'off:wait',
      presses: [],
      shots: [],
      selfSkips: 0,
      chimes: [],
      overlays: 0,
      heartbeat: null,
      fault: null,
      remarks: 0,
      errors: [],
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
    const view = () => {
      const r = Call.find(doc).reason;
      return { logged: r !== 'none', inCall: r === 'in-call', live: r === 'in-call' && endButtons(doc).live.length > 0 };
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
    const curtain = Curtain.create(doc);
    const mo = { times: cfg.times, fired: sessionFired(g) };
    if (typeof cfg.ghostMs === 'number' && isFinite(cfg.ghostMs) && cfg.ghostMs >= 1000) mo.ghostMs = cfg.ghostMs;
    const machine = createMachine(mo);
    const setFault = () => {
      rec.fault = faultOf(fault, stalled, machine.stuck);
    };
    if (machine.bad.length) err('times', '読めない時刻 ' + machine.bad.join('・'));
    const now = () => g.performance.now();
    let presence = null;
    let camera = null;
    let listen = null;
    let busy = false;
    let hold = null;
    rec.state = 'wait';
    root.dataset.frameState = 'wait';

    function holdStart() {
      if (hold || machine.state !== 'call') return;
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
      });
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

    let self = null;
    async function shootFlow(hit) {
      const t0 = now();
      if (self && (self.until === null || t0 <= self.until) && hit && hit.key && Listen.clean(hit.text).includes(self.flat)) {
        const end = t0 + SELF_WAIT_MS;
        while (!Listen.withPhoto(hit.key) && now() < end) await new Promise((r) => g.setTimeout(r, 50));
        if (Listen.withPhoto(hit.key)) {
          rec.selfSkips++;
          return;
        }
      }
      const shot = { at: Date.now(), word: hit && hit.word, ok: false, why: null };
      push(rec.shots, shot);
      if (!camera) {
        shot.why = 'no-camera';
        return;
      }
      if (busy) {
        shot.why = 'busy';
        return;
      }
      busy = true;
      try {
        let got;
        const h = hold;
        let gopts;
        if (h) {
          let id = null;
          await Promise.race([h.ready, new Promise((r) => (id = g.setTimeout(r, HOLD_WAIT_MS)))]);
          g.clearTimeout(id);
          if (rec.state !== 'call' || hold !== h) {
            shot.why = 'ended';
            return;
          }
          gopts = h.opts();
        }
        shot.held = !!gopts && gopts.raise === null;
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
        if (typeof got.settleMs === 'number') {
          shot.settleMs = got.settleMs;
          shot.light = [got.light0, got.light1].map((x) => (typeof x === 'number' ? Math.round(x) : null));
        }
        if (rec.state !== 'call') {
          shot.why = 'ended';
          return;
        }
        const ts = now();
        const text = cfg.photoText === false ? null : textFor(hit && hit.word);
        const mine = text ? { flat: Listen.clean(text), until: null } : null;
        if (mine) self = mine;
        let r = null;
        try {
          r = await Photo.send(doc, got.blob, { pollMs: SEND_POLL_MS, text });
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
        shot.ok = r.ok;
        shot.why = r.why;
        shot.tries = r.tries;
        shot.clicks = r.clicks;
        shot.dropped = r.dropped;
        if (r.left > 0) {
          shot.left = r.left;
          err('photo', '下書きが ' + r.left + ' 枚残った（' + r.why + '）');
        }
        if (r.ok && rec.state === 'call') {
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

    function apply(acts) {
      drain(acts, (a) => {
        if (a === 'curtain:show') curtain.show();
        else if (a === 'curtain:hide') curtain.hide();
        else if (a === 'press:near' || a === 'press:time') {
          lock.hold(true);
          const r = Call.press(doc);
          push(rec.presses, { at: Date.now(), why: a.slice(6), result: r });
          if (r !== 'ok') return machine.pressFailed(now());
          machine.pressed();
        } else if (a === 'press:late') push(rec.presses, { at: Date.now(), why: 'late', result: 'no-call' });
        else if (a.startsWith('skip:')) push(rec.presses, { at: Date.now(), why: a.slice(5), result: 'skipped' });
        else if (a === 'call:start') {
          rec.state = 'call';
          root.dataset.frameState = 'call';
          if (presence) presence.setInCall(true);
          holdStart();
          if (!listen) {
            try {
              listen = Listen.start({ doc, onHit: (hit) => shootFlow(hit), onError: (e) => err('listen', e) });
            } catch (e) {
              err('listen', e);
            }
          }
        } else if (a === 'call:end') {
          rec.state = 'wait';
          root.dataset.frameState = 'wait';
          if (presence) presence.setInCall(false);
          if (listen) listen.stop();
          listen = null;
          holdEnd();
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

    const tick = () => {
      try {
        apply(machine.observe(now(), Date.now(), view()));
      } catch (e) {
        err('tick', e);
      }
    };
    tick();
    g.setInterval(tick, machine.options.tickMs);
    try {
      new g.MutationObserver(tick).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'disabled', 'aria-disabled'] });
    } catch (e) {
      err('observer', e);
    }

    (async () => {
      try {
        camera = cfg.camera || (await Presence.openCamera());
        holdStart();
        presence = await Presence.start({
          camera,
          detector: cfg.detector,
          baseUrl: cfg.baseUrl,
          onLift: () => apply(machine.lift(now())),
          onLower: () => apply(machine.lower(now())),
          onError: (e) => err('presence', e),
          onStall: (on) => {
            stalled = !!on;
            setFault();
          },
        });
        rec.presence = 'on';
        if (machine.state === 'call') presence.setInCall(true);
      } catch (e) {
        fault = 'presence';
        setFault();
        rec.presence = 'failed';
        err('presence', e);
      }
    })();
    return rec;
  }

  return { DEFAULTS, FIRED_KEY, MAX_REMARKS, TEXT, textFor, parseTimes, dueKey, createMachine, endButtons, drain, keepMarks, faultOf, beatStatus, start };
})();
