
const Lifecycle = (() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    openCall: true,
    tickMs: 1000,
    callWaitMs: 6000,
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
  const STALE_GONE_MS = 5000;
  const SWAP_MS = 5000;
  const AFTERCALL_AWAY_MS = 60000;
  const ZERO_MAX = 20;
  const STALE_GAPS_MS = Object.freeze([120000, 240000, 480000, 600000]);
  const RELOAD_VIA_APP = true;
  const RELOAD_ACK_MS = 3000;
  const RELOAD_KEY = 'ipad-frame-js:reload';
  const RELOAD_ACK = '__FRAME_RELOAD_ACK__';
  const TAP_RELOAD = '__FRAME_TAP_RELOAD__';
  const RELOAD_COUNTS = Object.freeze({ stale: 1, nocurtain: 0, aftercall: 0 });
  const TAP_MARK_MS = 30000;
  const BLANK_MS = 15000;
  const BLANK_FAST_MS = 5000;
  const WAKE_PAD_MS = 5;
  const WHITE_EVERY_MS = 5000;
  const WHITE_GAP_MS = 180000;
  const WHITE_MAX_MS = 3600000;
  const WHITE_LATE_GAP_MS = 600000;
  const WHITE_FLOOR_MS = 40000;
  const MISS_MAX = 2;
  const MISS_KEY = 'ipad-frame-js:misses';
  const HUMAN_KEY = 'ipad-frame-js:human';
  const HUMAN_HOLD_MS = 10 * 60 * 1000;
  const LOGIN_SEEN_MS = 60 * 60 * 1000;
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
    let curtainHeld = false;
    let keepCurtain = false;
    let near = false;
    let nearDone = false;
    let nearTry = -Infinity;
    let seenAt = null;
    let lookAt = null;
    let noted = null;
    let pendingKey = null;
    let ghostAt = null;
    let ghostHung = false;
    let stuck = false;
    let misses = Number.isInteger(o.misses) && o.misses > 0 ? o.misses : 0;
    const halted = () => misses >= MISS_MAX;
    let tapUntil = typeof o.tapUntil === 'number' && isFinite(o.tapUntil) ? o.tapUntil : null;
    let nearUntil = typeof o.nearUntil === 'number' && isFinite(o.nearUntil) ? o.nearUntil : null;

    function curtainActs(acts) {
      const want = state === 'wait' && (logged || pressedAt !== null || curtainHeld || keepCurtain);
      if (want !== curtain) {
        curtain = want;
        acts.push(want ? 'curtain:show' : 'curtain:hide');
      }
      return acts;
    }

    function holdCurtain(v) {
      curtainHeld = !!v;
      return curtainActs([]);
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
      keepCurtain = !!(view && view.keepCurtain);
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
        curtainHeld = false;
        openPending = false;
        nearDone = true;
        misses = 0;
        tapUntil = null;
        nearUntil = null;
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
        misses++;
        acts.push('press:late');
      }
      const tkey = typeof wall === 'number' && isFinite(wall) ? dueKey(wall, sched.mins, o.graceMs) : null;
      const rkey = view && Array.isArray(view.remind) ? view.remind.find((k) => typeof k === 'string' && !fired.has(k)) : undefined;
      const key = (tkey === null || fired.has(tkey)) && rkey !== undefined ? rkey : tkey;
      const kind = key === tkey ? 'time' : 'remind';
      const due = key !== null && !fired.has(key);
      if (openPending && openUntil !== null && !(typeof wall === 'number' && wall < openUntil)) openPending = false;
      if (openPending && quiet(t)) openPending = false;
      if (tapUntil !== null && !(typeof wall === 'number' && wall <= tapUntil)) tapUntil = null;
      if (tapUntil !== null && state === 'wait' && logged && !inCall && pressedAt === null && view.callReady) {
        pressedAt = t;
        acts.push('press:retap');
      }
      if (nearUntil !== null && !(typeof wall === 'number' && wall <= nearUntil)) nearUntil = null;
      if (nearUntil !== null && state === 'wait' && logged && !inCall && pressedAt === null && view.callReady && !halted() &&
        seenAt !== null && t - seenAt <= o.nearSeenMs) {
        pressedAt = t;
        nearTry = t;
        acts.push('press:renear');
      }
      if (openPending && !halted() && state === 'wait' && logged && !inCall && pressedAt === null && view.callReady) {
        if (due) pendingKey = key;
        pressedAt = t;
        acts.push('press:open');
      } else if (due) {
        if (state === 'call') {
          remember(key);
          acts.push('skip:' + kind + ':in-call');
        } else if (!logged || pressedAt !== null || inCall) {
          const why = !logged ? 'logged-out' : pressedAt !== null ? 'pressing' : 'ghost';
          if (noted !== key + ' ' + why) {
            noted = key + ' ' + why;
            acts.push('skip:' + kind + ':' + why);
          }
        } else if (halted()) {
          if (noted !== key + ' halted') {
            noted = key + ' halted';
            acts.push('skip:' + kind + ':halted');
          }
        } else {
          pendingKey = key;
          pressedAt = t;
          acts.push('press:' + kind);
        }
      }
      const fresh = lookAt !== null && t - lookAt <= o.nearSeenMs;
      if (state === 'wait' && logged && pressedAt === null && near && fresh && !nearDone && !halted() && t - nearTry >= o.nearRetryMs) {
        pressedAt = t;
        nearTry = t;
        acts.push('press:near');
      }
      return curtainActs(acts);
    }

    function seen(t) {
      if (typeof t === 'number' && isFinite(t)) seenAt = t;
    }

    function look(t) {
      if (typeof t === 'number' && isFinite(t)) lookAt = t;
    }

    function lift(t) {
      const acts = [];
      near = true;
      seen(t);
      look(t);
      nearDone = state === 'call';
      if (state === 'wait' && logged && pressedAt === null && !halted()) {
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

    function nearBusy(t) {
      return near || (seenAt !== null && typeof t === 'number' && t - seenAt <= o.nearSeenMs);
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
      tapUntil = null;
      nearUntil = null;
      if (pendingKey !== null) remember(pendingKey);
      pendingKey = null;
    }

    function pressFailed() {
      pendingKey = null;
      if (state === 'wait') pressedAt = null;
      return curtainActs([]);
    }

    function reopen(wall, t) {
      if (o.openCall === false || state !== 'wait' || pressedAt !== null || typeof wall !== 'number' || !isFinite(wall) || quiet(t) || halted()) return false;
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
      look,
      lift,
      lower,
      nearBusy,
      tap,
      holdCurtain,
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
        return curtain === true;
      },
      get misses() {
        return misses;
      },
      get halted() {
        return halted();
      },
      get tapPending() {
        return tapUntil !== null;
      },
      get tapUntil() {
        return tapUntil;
      },
      get nearPending() {
        return nearUntil !== null;
      },
      get nearUntil() {
        return nearUntil;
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
      get ghost() {
        return ghostAt !== null;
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

  function faultOf(startFault, stalled, stuck, stop) {
    return startFault || (stalled ? 'camera' : null) || (stuck ? 'call-stuck' : null) || (typeof stop === 'string' && stop ? stop : null);
  }

  function createBlank(opts) {
    const o = Object.assign({ n: 0, since: null, last: null, ms: BLANK_MS, fastMs: BLANK_FAST_MS, gapMs: WHITE_GAP_MS, lateGapMs: WHITE_LATE_GAP_MS,
      floorMs: WHITE_FLOOR_MS, maxMs: WHITE_MAX_MS, holeMs: 3000 }, opts || {});
    const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
    const carried = Number.isInteger(o.n) && o.n > 0 && num(o.since) !== null && num(o.last) !== null;
    let n = carried ? o.n : 0;
    let since = carried ? o.since : null;
    let last = carried ? o.last : null;
    let white = carried;
    let from = 0;
    let prev = null;
    let shown = false;
    let stopped = false;
    let undo = null;
    let soon = false;
    function observe(t, v) {
      const p = v || {};
      const hole = prev !== null && t - prev > o.holeMs;
      prev = t;
      if (p.shown && !shown) {
        shown = true;
        white = false;
        stopped = false;
        n = 0;
        since = null;
        last = null;
        undo = null;
        soon = false;
      }
      if (shown) return null;
      if (!p.visible || p.login) {
        from = null;
        if (p.login) white = false;
        return null;
      }
      if (from === null || hole) from = t;
      if (since !== null && t - since >= o.maxMs) stopped = true;
      if (t - from < (p.fast && n === 0 ? o.fastMs : o.ms)) return null;
      white = true;
      if (since === null) since = t;
      if (n > 0 && t - last < (stopped ? o.lateGapMs : soon ? o.floorMs : o.gapMs)) return null;
      undo = { n, last, soon };
      n += 1;
      last = t;
      soon = false;
      return 'reload';
    }
    function tap(t) {
      if (shown) return 'shown';
      if (!white) return 'not-white';
      if (since !== null && t - since >= o.maxMs) stopped = true;
      if (stopped) return 'stopped';
      if (n > 0 && t - last < o.floorMs) {
        soon = true;
        return 'gap';
      }
      undo = { n, last, soon };
      n += 1;
      last = t;
      soon = false;
      return 'reload';
    }
    return {
      observe,
      tap,
      due(fast) {
        return shown || white || from === null ? null : from + (fast && n === 0 ? o.fastMs : o.ms);
      },
      rearm() {
        if (shown) return;
        if (undo) {
          n = undo.n;
          last = undo.last;
          soon = undo.soon;
          undo = null;
        }
        from = null;
      },
      get shown() {
        return shown;
      },
      get white() {
        return white;
      },
      get n() {
        return n;
      },
      get since() {
        return since;
      },
      get stopped() {
        return stopped;
      },
    };
  }

  const LOGIN_TYPES = ['password', 'email', 'tel'];
  const LOGIN_AUTOCOMPLETE = ['username', 'email', 'tel', 'current-password', 'new-password', 'one-time-code', 'webauthn'];
  const LOGIN_INPUTMODE = ['email', 'tel', 'numeric'];
  function isLoginInput(e) {
    if (!e || typeof e.getAttribute !== 'function') return false;
    const attr = (k) => String(e.getAttribute(k) || '').trim().toLowerCase();
    if (LOGIN_TYPES.includes(attr('type'))) return true;
    if (attr('autocomplete').split(/\s+/).some((w) => LOGIN_AUTOCOMPLETE.includes(w))) return true;
    return LOGIN_INPUTMODE.includes(attr('inputmode'));
  }
  function loginVisible(doc, g) {
    const shown = (e) => {
      try {
        if (typeof e.checkVisibility === 'function') return e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
        const cs = g.getComputedStyle(e);
        return e.getClientRects().length > 0 && cs.visibility === 'visible' && String(cs.opacity) !== '0';
      } catch (x) {
        return false;
      }
    };
    const walk = (root) => {
      for (const e of root.querySelectorAll('input')) {
        if (isLoginInput(e) && shown(e)) return true;
      }
      for (const e of root.querySelectorAll('*')) if (e && e.shadowRoot && walk(e.shadowRoot)) return true;
      return false;
    };
    return walk(doc);
  }

  const videoTimes = new WeakMap();
  function waitVideos(doc, skip, each) {
    let present = 0;
    let playing = 0;
    const walk = (root) => {
      for (const v of root.querySelectorAll('video')) {
        if (!v || v === skip || v.loop !== true || v.srcObject) continue;
        const a = typeof v.getAttribute === 'function' ? v.getAttribute('src') : null;
        if (String(a !== null && a !== undefined ? a : v.currentSrc || '').trim() === '') continue;
        present++;
        if (each) each(v);
        const ct = typeof v.currentTime === 'number' && isFinite(v.currentTime) ? v.currentTime : null;
        const before = videoTimes.get(v);
        videoTimes.set(v, ct);
        if (!v.paused && ct !== null && typeof before === 'number' && ct !== before) playing++;
      }
      for (const e of root.querySelectorAll('*')) if (e && e.shadowRoot) walk(e.shadowRoot);
    };
    walk(doc);
    return { present, playing };
  }

  function createStale(opts) {
    const o = Object.assign({ n: 0, goneMs: STALE_GONE_MS, holeMs: 3000, lastAsk: null, gaps: STALE_GAPS_MS }, opts || {});
    let n = Number.isInteger(o.n) && o.n >= 0 ? o.n : 0;
    let lastAsk = typeof o.lastAsk === 'number' && isFinite(o.lastAsk) ? o.lastAsk : null;
    let askUndo = null;
    let seen = false;
    let goneSince = null;
    let firstGone = null;
    let last = null;
    let late = false;
    let asked = false;
    let stopped = false;
    let after = null;

    function observe(t, v) {
      const p = v || {};
      const hole = last !== null && t - last > o.holeMs;
      last = t;
      if (gone(t, p, hole) === 'reload') return 'reload';
      return afterCall(t, p, hole);
    }

    function afterCall(t, p, hole) {
      if (after === null) return null;
      if (!p.wait || !p.visible || !p.curtain || p.pressing || p.near || p.watch !== true || hole) {
        after = t;
        return null;
      }
      if (late || asked || goneSince !== null || t - after < AFTERCALL_AWAY_MS) return null;
      if (lastAsk !== null && t - lastAsk < o.gaps[Math.min(n, o.gaps.length - 1)]) return null;
      askUndo = { at: lastAsk };
      lastAsk = t;
      asked = true;
      return 'aftercall';
    }

    function gone(t, p, hole) {
      const s = p.wait && p.visible ? p.videos : null;
      if (!s) {
        goneSince = null;
        return null;
      }
      if (s.present > 0) {
        if (s.playing > 0) {
          seen = true;
          if (p.curtain) n = 0;
        }
        goneSince = null;
        firstGone = null;
        stopped = false;
        return null;
      }
      if (!seen) return null;
      if (firstGone === null) firstGone = t;
      if (goneSince === null || hole) goneSince = t;
      if (t - goneSince < o.goneMs || !p.curtain || p.pressing || p.near || late || asked) return null;
      if (n >= o.gaps.length) stopped = true;
      if (lastAsk !== null && t - lastAsk < o.gaps[Math.min(n, o.gaps.length - 1)]) return null;
      askUndo = { at: lastAsk };
      lastAsk = t;
      asked = true;
      return 'reload';
    }

    function callStart() {
      n = 0;
      seen = false;
      goneSince = null;
      firstGone = null;
      late = false;
      asked = false;
      stopped = false;
      after = null;
    }

    return {
      observe,
      callStart,
      callEnd(t) {
        after = t;
      },
      rearm() {
        asked = false;
        goneSince = null;
        if (askUndo) {
          lastAsk = askUndo.at;
          askUndo = null;
        }
        if (after !== null) after = last;
      },
      get asked() {
        return asked;
      },
      pressLate() {
        late = true;
      },
      get n() {
        return n;
      },
      get seen() {
        return seen;
      },
      get goneSince() {
        return goneSince;
      },
      get due() {
        return seen && goneSince !== null && !asked ? goneSince + o.goneMs : null;
      },
      get firstGone() {
        return firstGone;
      },
      get stopped() {
        return stopped;
      },
    };
  }

  function sessionOf(g) {
    try {
      return g.sessionStorage || null;
    } catch (e) {
      return null;
    }
  }

  function reloadPage(g, why, note, still, viaApp = RELOAD_VIA_APP, onDone = null) {
    const at = Date.now();
    const r = { why, at, via: 'self', result: null };
    const notify = () => {
      if (typeof onDone === 'function') {
        try { onDone(r.result); } catch (_) {}
      }
    };
    const s = sessionOf(g);
    try {
      if (s) s.setItem(RELOAD_KEY, JSON.stringify(Object.assign({}, note || {}, { why, at })));
    } catch (e) {
    }
    const self = () => {
      try {
        g.location.reload();
        r.result = 'self';
      } catch (e) {
        r.result = 'error';
      }
      notify();
    };
    const h = viaApp && g.webkit && g.webkit.messageHandlers ? g.webkit.messageHandlers.frameState : null;
    if (h && typeof h.postMessage === 'function') {
      try {
        g[RELOAD_ACK] = null;
        h.postMessage({ reload: why });
        r.via = 'app';
      } catch (e) {
        r.via = 'self';
      }
    }
    if (r.via === 'self') {
      self();
      return r;
    }
    g.setTimeout(() => {
      if (g[RELOAD_ACK] === why) {
        r.result = 'ack';
        notify();
        return;
      }
      if (typeof still === 'function' && !still()) {
        r.result = 'held';
        try {
          if (s) s.removeItem(RELOAD_KEY);
        } catch (e) {
        }
        notify();
        return;
      }
      self();
    }, RELOAD_ACK_MS);
    return r;
  }

  function takeReloadNote(g) {
    const s = sessionOf(g);
    if (!s) return null;
    let d = null;
    try {
      const v = s.getItem(RELOAD_KEY);
      if (v === null || v === undefined) return null;
      s.removeItem(RELOAD_KEY);
      d = JSON.parse(v);
    } catch (e) {
      return null;
    }
    if (!d || typeof d !== 'object' || typeof d.why !== 'string') return null;
    const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);
    return {
      why: d.why, n: Number.isInteger(d.n) && d.n >= 0 ? d.n : 0, goneAt: num(d.goneAt), at: num(d.at), tapAt: num(d.tapAt), nearAt: num(d.nearAt),
      whiteN: Number.isInteger(d.whiteN) && d.whiteN > 0 ? d.whiteN : 0, whiteSince: num(d.whiteSince),
    };
  }

  function sessionMisses(g) {
    const s = sessionOf(g);
    try {
      const n = s ? Number(s.getItem(MISS_KEY)) : 0;
      return Number.isInteger(n) && n > 0 ? n : 0;
    } catch (e) {
      return 0;
    }
  }

  function beatStatus(v) {
    const p = v || {};
    const why = typeof p.why === 'string' ? p.why : '';
    if (p.kind === 'frame' || p.kind === 'skip' || !p.kind) return { send: 'skip', why: 'not-top' };
    if (why.startsWith('loop:')) return { send: 'fail', why };
    if (p.kind !== 'muse') return { send: 'skip', why: p.kind };
    if (p.fault === 'nocurtain') return { send: 'fail', why: p.fault };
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
    const presenceEnabled = cfg.presenceEnabled === true;
    const staleReload = cfg.staleReload === true;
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
      hold: 'off:wait',
      presses: [],
      revives: [],
      gaze: [],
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
    let scheduleTick = () => {};
    let curtainAt = null;
    const curtain = Curtain.create(doc, {
      onTap: () => {
        try {
          if (!machine.pressing && deadPage()) {
            apply(reloadDead('tap', { tapAt: Date.now() }));
            return;
          }
          apply(machine.tap(now()));
        } catch (e) {
          err('tap', e);
        }
      },
    });
    const wall0 = Date.now();
    const opened = sessionOpened(g, wall0);
    const note = takeReloadNote(g);
    const locked = cfg.locked === true;
    const up = typeof cfg.uptimeSec === 'number' && isFinite(cfg.uptimeSec) && cfg.uptimeSec >= 0 ? cfg.uptimeSec : null;
    const bootLeft = up !== null && up * 1000 < BOOT_QUIET_MS ? BOOT_QUIET_MS - up * 1000 : null;
    const quietOpen = locked || bootLeft !== null || note !== null;
    const tapOf = (x) => (typeof x === 'number' && isFinite(x) && x <= wall0 + 1000 && wall0 - x <= TAP_MARK_MS ? x : null);
    const taps = [tapOf(note ? note.tapAt : null), tapOf(cfg.tapAt)].filter((x) => x !== null);
    const tapAt = taps.length ? Math.max(...taps) : null;
    const mo = {
      times: cfg.times, openCall: cfg.openCall, openNow: opened.open === 'launch' && !quietOpen, openUntil: quietOpen ? null : opened.until,
      locked, bootUntil: bootLeft === null ? null : startedAt + bootLeft, fired: sessionFired(g),
      misses: sessionMisses(g), tapUntil: tapAt === null ? null : tapAt + TAP_MARK_MS,
    };
    const nearAt = tapOf(note ? note.nearAt : null);
    if (nearAt !== null) mo.nearUntil = nearAt + TAP_MARK_MS;
    if (typeof cfg.ghostMs === 'number' && isFinite(cfg.ghostMs) && cfg.ghostMs >= 1000) mo.ghostMs = cfg.ghostMs;
    const machine = createMachine(mo);
    const remind = typeof Remind === 'object' && Remind ? Remind.create(doc, g, { graceMs: machine.options.graceMs, onError: (e) => err('remind', e) }) : null;
    const pageTime = (wall) => Math.min(startedAt, startedAt - (wall0 - wall));
    const goneMs = typeof cfg.testStaleGoneMs === 'number' && isFinite(cfg.testStaleGoneMs) && cfg.testStaleGoneMs >= 1000 ? cfg.testStaleGoneMs : STALE_GONE_MS;
    const stale = createStale({ n: note ? note.n : 0, goneMs, lastAsk: note ? (note.at !== null ? pageTime(note.at) : startedAt) : null });
    const staleBorn = !!note && note.why === 'stale';
    const blank = createBlank(note && note.why === 'nocurtain' && note.whiteN > 0 && note.whiteSince !== null && note.at !== null
      ? { n: note.whiteN, since: pageTime(note.whiteSince), last: pageTime(note.at) } : {});
    const wallOf = (t) => Math.round(Date.now() - (now() - t));
    let whiteSent = null;
    let reloading = null;
    let reloadWaiters = [];
    rec.reload = note;
    rec.stale = { n: stale.n, seen: false, stopped: false };
    rec.zeros = [];
    rec.white = { on: blank.white, n: blank.n, since: blank.since === null ? null : wallOf(blank.since), stopped: false, sent: 0, login: false };
    rec.reloadAsk = null;
    rec.tapAt = tapAt;
    rec.misses = machine.misses;
    rec.open = note ? 'reload' : opened.open;
    rec.openUntil = machine.openUntil;
    rec.locked = locked;
    rec.bootUntil = bootLeft === null ? null : Math.ceil(wall0 + bootLeft);
    rec.shows = 0;
    rec.lastShow = null;
    const setFault = () => {
      rec.fault = faultOf(fault, stalled, machine.stuck, stale.stopped ? 'stale' : blank.stopped ? 'nocurtain' : machine.halted ? 'nowin' : null);
    };
    const saveMisses = () => {
      rec.misses = machine.misses;
      try {
        const s = sessionOf(g);
        if (s && machine.misses > 0) s.setItem(MISS_KEY, String(machine.misses));
        else if (s) s.removeItem(MISS_KEY);
      } catch (e) {
        err('misses', e);
      }
    };
    function onReloadDone(fn) {
      if (typeof fn === 'function' && reloading && reloading.result === null) reloadWaiters.push(fn);
    }
    function ask(why, extra, still, onDone) {
      if (reloading && (reloading.result === null || reloading.result === 'self')) return false;
      const n = Object.prototype.hasOwnProperty.call(RELOAD_COUNTS, why) ? stale.n + RELOAD_COUNTS[why] : 0;
      const tap = extra && typeof extra.tapAt === 'number' ? extra.tapAt : machine.tapPending ? machine.tapUntil - TAP_MARK_MS : undefined;
      const nearAt = extra && typeof extra.nearAt === 'number' ? extra.nearAt : machine.nearPending ? machine.nearUntil - TAP_MARK_MS : undefined;
      const sent = Object.assign({}, extra || {}, { n }, tap === undefined ? {} : { tapAt: tap }, nearAt === undefined ? {} : { nearAt });
      const waiters = onDone ? [onDone] : [];
      reloadWaiters = waiters;
      reloading = reloadPage(g, why, sent, still, RELOAD_VIA_APP, (res) => {
        if (reloadWaiters === waiters) reloadWaiters = [];
        for (const fn of waiters) {
          try { fn(res); } catch (_) {}
        }
      });
      rec.reloadAsk = reloading;
      return true;
    }
    const postCover = (kind) => {
      const h = g.webkit && g.webkit.messageHandlers ? g.webkit.messageHandlers.frameState : null;
      if (!h || typeof h.postMessage !== 'function') return false;
      try {
        h.postMessage({ cover: kind });
        return true;
      } catch (e) {
        err('cover', e);
        return false;
      }
    };
    const releaseHoldCurtain = () => {
      if (reloading && (reloading.result === null || reloading.result === 'self')) return;
      const acts = machine.holdCurtain(false);
      if (acts.length) apply(acts);
      postCover('clear');
    };
    function deadPage() {
      if (!machine.curtain || doc.visibilityState === 'hidden' || machine.state !== 'wait') return false;
      if (staleReload) {
        const gone = stale.goneSince;
        const first = stale.firstGone;
        const due = stale.due;
        const swap = gone !== null && first !== null && curtainAt !== null && first >= curtainAt && gone - curtainAt < SWAP_MS &&
          due !== null && now() < due;
        return gone !== null && !swap && waitVideos(doc, camera ? camera.video : null).present === 0;
      }
      if (Call.find(doc).reason === 'none') return true;
      if (!hadWaitVideos) return false;
      const swap = curtainAt !== null && now() - curtainAt < SWAP_MS;
      return !swap && waitVideos(doc, camera ? camera.video : null).present === 0;
    }
    function reloadDead(why, mark) {
      const acts = [];
      const inFlight = reloading && (reloading.result === null || reloading.result === 'self');
      if (!inFlight) push(rec.presses, { at: Date.now(), why: why + '-stale', result: 'reload' });
      const still = () => machine.state === 'wait' && !machine.pressing && doc.visibilityState !== 'hidden';
      const onDone = (res) => {
        if (res === 'held' || res === 'error') releaseHoldCurtain();
      };
      if (ask('nowin', mark, still, onDone)) {
        if (reloading && reloading.result !== 'error') acts.push(...machine.holdCurtain(true));
      } else if (reloading && (reloading.result === null || reloading.result === 'self')) {
        acts.push(...machine.holdCurtain(true));
        try {
          const s = sessionOf(g);
          const cur = s ? JSON.parse(s.getItem(RELOAD_KEY) || 'null') : null;
          if (s && cur && typeof cur === 'object') s.setItem(RELOAD_KEY, JSON.stringify(Object.assign(cur, mark)));
        } catch (_) {}
        onReloadDone((res) => {
          if (res === 'held' || res === 'error') {
            if (still() && ask('nowin', mark, still, onDone)) {
              if (reloading && reloading.result !== 'error') {
                const h = machine.holdCurtain(true);
                if (h.length) apply(h);
              }
            } else {
              releaseHoldCurtain();
            }
          }
        });
      }
      return acts;
    }
    const human = { human: null, login: null };
    try {
      const s = sessionOf(g);
      const v = s ? JSON.parse(s.getItem(HUMAN_KEY) || 'null') : null;
      if (v && typeof v === 'object') for (const k of ['human', 'login']) if (typeof v[k] === 'number' && isFinite(v[k])) human[k] = v[k];
    } catch (_) {}
    const keepHuman = () => {
      try {
        const s = sessionOf(g);
        if (s) s.setItem(HUMAN_KEY, JSON.stringify(human));
      } catch (_) {}
    };
    const within = (at, ms) => {
      const d = at === null ? NaN : Date.now() - at;
      return d >= 0 && d < ms;
    };
    const markHuman = (e) => {
      if (!e || e.isTrusted !== true || !within(human.login, LOGIN_SEEN_MS)) return;
      human.human = Date.now();
      keepHuman();
    };
    if (typeof doc.addEventListener === 'function') {
      for (const type of ['pointerdown', 'touchstart', 'keydown', 'input']) doc.addEventListener(type, markHuman, true);
    }
    function loginNow() {
      if (loginVisible(doc, g)) {
        const t = Date.now();
        if (human.login === null || t - human.login >= 1000) {
          human.login = t;
          keepHuman();
        }
        return true;
      }
      return within(human.login, LOGIN_SEEN_MS) && within(human.human, HUMAN_HOLD_MS);
    }
    function stillWhite() {
      const ok = !blank.shown && !machine.curtain && machine.state !== 'call' && doc.visibilityState !== 'hidden' && !loginNow();
      if (!ok) blank.rearm();
      return ok;
    }
    g[TAP_RELOAD] = () => {
      if (doc.visibilityState === 'hidden') return 'hidden';
      if (machine.curtain || machine.state === 'call') return 'shown';
      if (loginNow()) return 'login';
      if (reloading && (reloading.result === null || reloading.result === 'self')) return 'busy';
      const b = blank.tap(now());
      if (b !== 'reload') return b;
      if (ask('nocurtain', { whiteN: blank.n, whiteSince: wallOf(blank.since) }, stillWhite)) return 'asked';
      blank.rearm();
      return 'busy';
    };
    if (machine.bad.length) err('times', '読めない時刻 ' + machine.bad.join('・'));
    let presence = null;
    let camera = null;
    let listen = null;
    let activeCall = null;
    let openPressWaiting = false;
    let voiceBeforeCall = false;
    let lastPress = null;
    let returning = false;
    let presenceStarted = false;
    let presenceTimer;
    let presenceRetryAt = null;
    let presenceLastErr = null;
    let busy = false;
    let onDemandOpening = false;
    let cancelOnDemandOpen = null;
    let hadWaitVideos = false;
    let lastSentSig = null;
    let presendAfter = 0;
    let presending = null;
    let hold = null;
    rec.state = 'wait';
    root.dataset.frameState = 'wait';

    function reviveCamera(why = 'wait') {
      if (!presence || typeof presence.revive !== 'function') return;
      try {
        presence.revive(why);
      } catch (e) {
        err('presence', e);
      }
    }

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
    const stopTempCam = (tempCam) => {
      if (!tempCam) return;
      if (camera === tempCam) camera = null;
      if (!cfg.camera && typeof tempCam.stop === 'function') {
        try { tempCam.stop(); } catch (e) { err('photo', e); }
      }
    };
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
      if (!camera && !presenceEnabled && onDemandOpening) {
        shot.why = 'busy';
        return;
      }
      let tempCam = null;
      let tempStopped = false;
      const closeTemp = () => {
        if (!tempCam || tempStopped) return;
        tempStopped = true;
        stopTempCam(tempCam);
      };
      try {
        if (!camera) {
          if (presenceEnabled) {
            const camEnd = now() + HOLD_WAIT_MS;
            while (!camera && presenceLate && rec.presence !== 'failed' && inSameCall() && now() < camEnd) {
              await new Promise((r) => g.setTimeout(r, 50));
            }
          } else {
            let openAborted = false;
            let innerCancel = null;
            let rejectCancel = null;
            let openTimer = null;
            const openOpts = {
              isCancelled: () => openAborted || !inSameCall(),
              onCancel: (fn) => {
                innerCancel = fn;
                return () => {
                  if (innerCancel === fn) innerCancel = null;
                };
              },
            };
            const abortOpen = (why) => {
              if (openAborted) return;
              openAborted = true;
              if (innerCancel) {
                const fn = innerCancel;
                innerCancel = null;
                try { fn(); } catch (_) {}
              }
              if (rejectCancel) rejectCancel(new Error(why));
            };
            const cancelP = new Promise((_, rej) => { rejectCancel = rej; });
            const open = typeof cfg.openCamera === 'function' ? () => cfg.openCamera(openOpts) : () => Presence.openCamera(undefined, openOpts);
            onDemandOpening = true;
            cancelOnDemandOpen = () => abortOpen('camera open ended');
            const openP = Promise.resolve().then(() => (cfg.camera ? cfg.camera : open()));
            openP.then((lateCam) => {
              if (openAborted && lateCam) stopTempCam(lateCam);
            }, () => {});
            try {
              if (typeof g.setTimeout === 'function' && !cfg.camera) {
                openTimer = g.setTimeout(() => abortOpen('camera open timeout'), HOLD_WAIT_MS);
              }
              tempCam = await Promise.race([openP, cancelP]);
            } catch (e) {
              if (!inSameCall() || openAborted && !inSameCall()) {
                shot.why = 'ended';
              } else {
                shot.why = 'no-camera';
                err('photo', e);
              }
              return;
            } finally {
              if (openTimer !== null && typeof g.clearTimeout === 'function') g.clearTimeout(openTimer);
              cancelOnDemandOpen = null;
              onDemandOpening = false;
            }
            if (!inSameCall()) {
              closeTemp();
              shot.why = 'ended';
              return;
            }
            camera = tempCam;
          }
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
      } finally {
        closeTemp();
      }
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
        if (lastSentSig) gopts.lastFrameSig = lastSentSig;
        shot.held = gopts.raise === null;
        try {
          got = await Photo.grab(camera, gopts);
        } catch (e) {
          const codes = Array.isArray(Photo.GRAB_ERROR_CODES) ? Photo.GRAB_ERROR_CODES : ['no-frame'];
          shot.why = e && typeof e.code === 'string' && codes.includes(e.code) ? e.code : 'grab';
          err('photo', e);
          return;
        }
        if (got.resumed) shot.resumed = true;
        if (got.refreshed) shot.refreshed = true;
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
        if (r.ok && got.frameSig) lastSentSig = got.frameSig;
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
          if (!curtain.shown) curtainAt = now();
          curtain.show();
          markBoot('curtainDownMs');
          if (!staleReload) pauseWaitVideos();
        } else if (a === 'curtain:hide') {
          if (machine.curtain) return null;
          const wasShown = curtain.shown;
          curtain.hide();
          if (wasShown) {
            markBoot('curtainUpMs');
            openPressWaiting = false;
            allowScene(activeCall);
          }
        } else if ((a === 'press:near' || a === 'press:renear') && deadPage()) {
          return [...machine.pressFailed(now()), ...reloadDead(a.slice(6), a === 'press:near' ? { nearAt: Date.now() } : {})];
        } else if (a === 'press:open' || a === 'press:near' || a === 'press:time' || a === 'press:remind' || a === 'press:tap' || a === 'press:retap' || a === 'press:renear') {
          lock.hold(true);
          postCover('press');
          voiceBeforeCall = false;
          lastPress = a.slice(6);
          const started = now();
          const r = Call.press(doc);
          push(rec.presses, { at: Date.now(), why: a.slice(6), result: r });
          if (r !== 'ok') {
            postCover('clear');
            return machine.pressFailed(now());
          }
          markBoot('pressedMs', started);
          openPressWaiting = a === 'press:open';
          machine.pressed();
        } else if (a === 'press:late') {
          openPressWaiting = false;
          voiceBeforeCall = false;
          stale.pressLate();
          push(rec.presses, { at: Date.now(), why: 'late', result: 'no-call' });
          saveMisses();
          reviveCamera('wait');
          if (!returning && doc.visibilityState !== 'hidden') {
            const onLateDone = (res) => {
              if (res === 'held' || res === 'error') releaseHoldCurtain();
            };
            const mark = lastPress === 'tap' ? { tapAt: Date.now() } : lastPress === 'near' ? { nearAt: Date.now() } : null;
            const asked = ask('nowin', mark, () =>
              machine.state === 'wait' && !(machine.pressing && lastPress === 'tap') && doc.visibilityState !== 'hidden', onLateDone);
            if (asked) {
              if (reloading && reloading.result !== 'error') return machine.holdCurtain(true);
              return null;
            }
            if (reloading && (reloading.result === null || reloading.result === 'self')) {
              if (reloading.result === null) onReloadDone(onLateDone);
              return machine.holdCurtain(true);
            }
            postCover('clear');
          } else {
            postCover('clear');
          }
        } else if (a.startsWith('skip:')) {
          push(rec.presses, { at: Date.now(), why: a.slice(5), result: 'skipped' });
        } else if (a === 'call:start') {
          const call = {
            sample: null, stopSampling: null, previous: null, motion: null, stillSince: null, lastPhoto: null,
            holdReady: false, sceneAllowed: false, sceneTimer: undefined,
          };
          activeCall = call;
          if (presend) {
            if (voiceBeforeCall) allowScene(call);
            else call.sceneTimer = g.setTimeout(() => allowScene(call), SCENE_WAIT_MS);
          }
          voiceBeforeCall = false;
          rec.state = 'call';
          root.dataset.frameState = 'call';
          stale.callStart();
          try {
            const s = sessionOf(g);
            if (s) s.removeItem(RELOAD_KEY);
          } catch (e) {
            err('stale', e);
          }
          saveMisses();
          call.mic = { entry: null, done: false, pressedAt: null, startedAt: now() };
          if (presence) presence.setInCall(true);
          if (presenceEnabled) holdStart();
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
          if (cancelOnDemandOpen) {
            const fn = cancelOnDemandOpen;
            cancelOnDemandOpen = null;
            try { fn(); } catch (_) {}
          }
          if (!presenceEnabled && camera) stopTempCam(camera);
          reviveCamera('wait');
          if (staleReload) stale.callEnd(now());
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
      scheduleTick();
    }

    const presenceDeadline = startedAt + PRESENCE_WAIT_MS;
    function maybeStartPresence() {
      if (!presenceEnabled || presenceStarted || doc.visibilityState === 'hidden') return;
      if (presenceRetryAt !== null) {
        if (now() >= presenceRetryAt) startPresence();
        return;
      }
      if (!presenceLate) return;
      if (now() >= presenceDeadline || machine.nearPending ||
          (!machine.openPending && !openPressWaiting && boot.callButtonReadyMs !== undefined)) startPresence();
    }

    function observePage() {
      try {
        const v = view(machine.openPending || machine.tapPending || machine.nearPending || boot.callButtonReadyMs === undefined);
        if (!staleReload && curtainAt !== null && !v.logged && !v.inCall && !loginNow()) v.keepCurtain = true;
        if (doc.visibilityState === 'hidden') v.callReady = false;
        if (remind) v.remind = remind.scan(Date.now());
        apply(machine.observe(now(), Date.now(), v));
      } catch (e) {
        err('tick', e);
      }
      watchStale();
      if (activeCall) checkMic(activeCall);
    }

    const woke = { stale: null, blank: null };
    function wakeAt(kind, at) {
      if (at === null || at === woke[kind] || !(at > now())) return;
      woke[kind] = at;
      g.setTimeout(tick, at - now() + WAKE_PAD_MS);
    }

    const watchedVideos = new WeakSet();
    const watchedRoots = new WeakSet();
    const hasVideo = (n) => !!n && (n.nodeName === 'VIDEO' || (typeof n.querySelector === 'function' && !!n.querySelector('video')));
    function watchVideo(v) {
      if (watchedVideos.has(v) || typeof v.addEventListener !== 'function') return;
      watchedVideos.add(v);
      for (const type of ['emptied', 'abort', 'pause']) v.addEventListener(type, observePage);
      const r = typeof v.getRootNode === 'function' ? v.getRootNode() : null;
      if (!r || r === doc || !r.host || watchedRoots.has(r)) return;
      watchedRoots.add(r);
      try {
        new g.MutationObserver((ms) => {
          if ((ms || []).some((m) => [...(m.addedNodes || []), ...(m.removedNodes || [])].some(hasVideo))) observePage();
        }).observe(r, { childList: true, subtree: true });
      } catch (e) {
        err('observer', e);
      }
    }
    function pauseWaitVideo(v) {
      if (typeof v.pause === 'function' && !v.paused) {
        try { v.pause(); } catch (_) {}
      }
      if (!watchedVideos.has(v) && typeof v.addEventListener === 'function') {
        watchedVideos.add(v);
        v.addEventListener('play', () => {
          if (machine.state === 'wait' && machine.curtain && !staleReload && typeof v.pause === 'function') {
            try { v.pause(); } catch (_) {}
          }
        });
      }
    }
    function pauseWaitVideos() {
      const s = waitVideos(doc, camera ? camera.video : null, pauseWaitVideo);
      if (s.present > 0) hadWaitVideos = true;
      return s.present;
    }
    let zero = null;
    let zeroFrom = null;
    function watchStale() {
      try {
        const visible = doc.visibilityState !== 'hidden';
        const wait = machine.state === 'wait';
        const t = now();
        let videos = null;
        if (staleReload) {
          videos = wait && visible ? waitVideos(doc, camera ? camera.video : null, watchVideo) : null;
          const d = stale.observe(t, { visible, wait, curtain: machine.curtain, pressing: machine.pressing, near: machine.nearBusy(t), watch: rec.presence === 'on' && !stalled, videos });
          const fg = stale.firstGone;
          if (zero === null && fg !== null && !machine.pressing) {
            zero = { at: wallOf(fg), from: machine.curtain && curtainAt !== null ? Math.round(fg - curtainAt) : null, ms: null, end: null };
            zeroFrom = fg;
            rec.zeros.push(zero);
            if (rec.zeros.length > ZERO_MAX) rec.zeros.shift();
          } else if (zero !== null && fg === null) {
            const back = !!videos && videos.present > 0;
            zero.end = back ? 'back' : 'call';
            if (back) zero.ms = Math.round(t - zeroFrom);
            zero = null;
          }
          if (d === 'reload' || d === 'aftercall') {
            const mark = d === 'reload' ? { goneAt: Math.round(Date.now() - (t - stale.firstGone)) } : {};
            const asked = ask(d === 'reload' ? 'stale' : 'aftercall', mark, () => {
              const ok = stale.asked && doc.visibilityState !== 'hidden' && machine.state === 'wait' && machine.curtain && !machine.pressing &&
                !machine.nearBusy(now()) && (d === 'reload' || (rec.presence === 'on' && !stalled));
              if (!ok) stale.rearm();
              return ok;
            });
            if (!asked) stale.rearm();
          }
          wakeAt('stale', stale.due);
        } else if (wait && visible && machine.curtain) {
          pauseWaitVideos();
        }
        const shownNow = machine.curtain || machine.state === 'call';
        const login = visible && !blank.shown && !shownNow && loginNow();
        const fast = machine.tapPending || machine.nearPending || staleBorn;
        const b = blank.observe(t, { visible, shown: shownNow, login, fast });
        if (blank.white && (whiteSent === null || t - whiteSent >= WHITE_EVERY_MS)) {
          const h = g.webkit && g.webkit.messageHandlers ? g.webkit.messageHandlers.frameState : null;
          if (h && typeof h.postMessage === 'function') {
            whiteSent = t;
            try {
              h.postMessage({ cover: 'white' });
              rec.white.sent++;
            } catch (e) {
              err('white', e);
            }
          }
        }
        if (b === 'reload') {
          const asked = ask('nocurtain', { whiteN: blank.n, whiteSince: wallOf(blank.since) }, stillWhite);
          if (!asked) blank.rearm();
        }
        wakeAt('blank', blank.due(fast));
        rec.stale.n = stale.n;
        rec.stale.seen = stale.seen;
        rec.stale.stopped = stale.stopped;
        rec.white.on = blank.white;
        rec.white.n = blank.n;
        rec.white.since = blank.since === null ? null : wallOf(blank.since);
        rec.white.stopped = blank.stopped;
        rec.white.login = login;
      } catch (e) {
        err('stale', e);
      }
      setFault();
    }
    const tickMs = machine.options.tickMs;
    const idleTickMs = Number.isFinite(cfg.idleTickMs) && cfg.idleTickMs >= tickMs ? cfg.idleTickMs : 10000;
    const moThrottleMs = Number.isFinite(cfg.moThrottleMs) && cfg.moThrottleMs >= 0 ? cfg.moThrottleMs : 500;
    const isIdleWait = () =>
      !staleReload && machine.state === 'wait' && machine.curtain && !machine.pressing &&
      !machine.ghost && !machine.openPending && !machine.tapPending && !machine.nearPending && !blank.white;
    let tickTimer = null;
    let tickDelay = null;
    scheduleTick = function () {
      if (typeof g.setTimeout !== 'function') return;
      const want = isIdleWait() ? idleTickMs : tickMs;
      if (tickTimer !== null) {
        if (tickDelay === want) return;
        if (typeof g.clearTimeout === 'function') g.clearTimeout(tickTimer);
        tickTimer = null;
      }
      tickDelay = want;
      tickTimer = g.setTimeout(() => {
        tickTimer = null;
        tickDelay = null;
        tick();
      }, want);
    };
    const tick = () => {
      observePage();
      maybeStartPresence();
      scheduleTick();
    };
    let wasHidden = doc.visibilityState === 'hidden';
    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState !== 'visible') {
          wasHidden = true;
          watchStale();
          return;
        }
        if (!wasHidden) return;
        wasHidden = false;
        rec.shows++;
        rec.lastShow = Date.now();
        returning = true;
        try {
          observePage();
        } finally {
          returning = false;
        }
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
    let moTimer = null;
    let moPending = false;
    let lastMoAt = -Infinity;
    const onMutate = () => {
      if (!isIdleWait() || moThrottleMs <= 0) {
        if (moTimer !== null && typeof g.clearTimeout === 'function') {
          g.clearTimeout(moTimer);
          moTimer = null;
          moPending = false;
        }
        tick();
        return;
      }
      const elapsed = now() - lastMoAt;
      if (elapsed >= moThrottleMs) {
        lastMoAt = now();
        tick();
      } else if (!moPending && typeof g.setTimeout === 'function') {
        moPending = true;
        moTimer = g.setTimeout(() => {
          moTimer = null;
          moPending = false;
          lastMoAt = now();
          tick();
        }, moThrottleMs - elapsed);
      }
    };
    try {
      new g.MutationObserver(onMutate).observe(root, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'disabled', 'aria-disabled', 'aria-hidden', 'inert', 'hidden'],
      });
    } catch (e) {
      err('observer', e);
    }

    async function startPresence() {
      if (!presenceEnabled || presenceStarted) return;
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
          onLook: () => machine.look(now()),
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
        if (Array.isArray(presence.gaze)) rec.gaze = presence.gaze;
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
    if (presenceLate && presenceEnabled) {
      rec.presence = 'wait';
      presenceTimer = g.setTimeout(maybeStartPresence, Math.max(0, presenceDeadline - now()));
    }
    tick();
    if (typeof g.setTimeout !== 'function') g.setInterval(tick, tickMs);
    if (!presenceLate && presenceEnabled) startPresence();
    return rec;
  }

  return {
    DEFAULTS, FIRED_KEY, MAX_REMARKS, TEXT, textFor, parseTimes, dueKey, createMachine, sessionOpened, endButtons, drain, keepMarks, faultOf, beatStatus, start,
    RELOAD_VIA_APP, RELOAD_KEY, RELOAD_ACK, TAP_RELOAD, createStale, reloadPage, takeReloadNote,
    MISS_KEY, createBlank, HUMAN_KEY, HUMAN_HOLD_MS,
  };
})();
