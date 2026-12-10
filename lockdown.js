const Lockdown = (() => {
  'use strict';

  const ALLOW = Object.freeze(['通話音声をミュート', '通話音声のミュートを解除', 'ミュート', 'ミュートを解除', '通話を終了']);
  const SURFACE = 'section[data-testid="voice-video-surface"]';
  const CONTROLS = '[data-testid="voice-video-controls"]';
  const BUTTONS = 'button, [role="button"]';
  const HOME = 'https://muse.ai/';
  const MUSE_HOSTS = Object.freeze(['muse.ai']);
  const LOGIN_HOSTS = Object.freeze(['auth.meta.com', 'agent.meta.ai', 'www.facebook.com', 'web.facebook.com', 'www.instagram.com']);
  const EVENTS = Object.freeze([
    'touchstart', 'touchmove', 'touchend',
    'pointerdown', 'pointerup',
    'mousedown', 'mouseup',
    'click', 'dblclick', 'auxclick', 'contextmenu',
    'gesturestart', 'gesturechange', 'gestureend',
    'dragstart', 'selectstart',
  ]);
  const MARK = Object.freeze({
    lock: 'data-ipad-frame-lock',
    call: 'data-ipad-frame-call',
    surface: 'data-ipad-frame-surface',
    up: 'data-ipad-frame-up',
    allow: 'data-ipad-frame-allow',
  });
  const STYLE_ID = 'ipad-frame-style';
  const RETURN_KEY = 'ipad-frame-js:returns';
  const DEFAULTS = Object.freeze({ home: HOME, museHosts: MUSE_HOSTS, loginHosts: LOGIN_HOSTS, loopMax: 3, loopMs: 60000 });

  function hostIn(host, list) {
    return list.some((h) => host === h || host.endsWith('.' + h));
  }

  function classify(href, o) {
    if (!o.top) return 'frame';
    let u;
    try {
      u = new URL(href);
    } catch (e) {
      return 'skip';
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return 'skip';
    const host = u.hostname.toLowerCase();
    if (hostIn(host, o.museHosts)) return 'muse';
    if (hostIn(host, o.loginHosts)) return 'login';
    return 'other';
  }

  function decide(href, o, recent, now) {
    const kind = classify(href, o);
    if (kind !== 'other') return { action: 'stay', kind, why: kind };
    const n = recent.filter((t) => now - t >= 0 && now - t < o.loopMs).length;
    if (n >= o.loopMax) return { action: 'stay', kind, why: 'loop:' + n };
    return { action: 'return', kind, why: 'other' };
  }

  function allowedButton(node) {
    const el = node && node.nodeType === 1 ? node : node && node.parentElement ? node.parentElement : null;
    if (!el || typeof el.closest !== 'function') return null;
    const b = el.closest(BUTTONS);
    if (!b || !ALLOW.includes((b.getAttribute('aria-label') || '').trim())) return null;
    const controls = b.closest(CONTROLS);
    return controls && controls.closest(SURFACE) ? b : null;
  }

  function lower(list) {
    return Object.freeze(Array.from(list, (h) => String(h).toLowerCase()));
  }

  let active = null;

  function start(opts) {
    if (active) return active;
    const p = opts || {};
    const win = p.win || globalThis;
    const doc = p.doc || win.document;
    const o = {
      home: p.home || DEFAULTS.home,
      museHosts: lower(p.museHosts || DEFAULTS.museHosts),
      loginHosts: lower(p.loginHosts || DEFAULTS.loginHosts),
      loopMax: p.loopMax || DEFAULTS.loopMax,
      loopMs: p.loopMs || DEFAULTS.loopMs,
      top: true,
    };
    try {
      o.top = win.top === win;
    } catch (e) {
      o.top = false;
    }
    const now = p.now || (() => Date.now());
    const css = typeof p.css === 'string' ? p.css : '';
    const root = doc.documentElement;
    const drops = { total: 0 };
    const marked = { surface: new Set(), up: new Set(), allow: new Set() };
    let decision = null;
    let style = null;
    let stopped = false;
    let timer = null;
    let held = false;

    function onEvent(e) {
      if (!e.isTrusted) return;
      if (marked.surface.size === 0 && !held) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      const b = allowedButton(path.length ? path[0] : e.target);
      if (b && marked.surface.has(b.closest(SURFACE))) return;
      if (e.cancelable) e.preventDefault();
      e.stopImmediatePropagation();
      drops[e.type] = (drops[e.type] || 0) + 1;
      drops.total++;
    }

    function sync(key, list) {
      const want = new Set(list);
      for (const el of marked[key]) if (!want.has(el)) el.removeAttribute(MARK[key]);
      for (const el of want) if (!el.hasAttribute(MARK[key])) el.setAttribute(MARK[key], '');
      marked[key] = want;
    }

    function scan() {
      if (stopped) return;
      if (!root.hasAttribute(MARK.lock)) root.setAttribute(MARK.lock, '');
      if (css) {
        if (!style) {
          style = doc.createElement('style');
          style.id = STYLE_ID;
          style.textContent = css;
        }
        if (!style.isConnected) root.appendChild(style);
      }
      const all = doc.querySelectorAll(SURFACE);
      let s = all[0] || null;
      if (all.length > 1) s = Array.from(all).find((x) => x.getClientRects().length > 0) || s;
      const up = [];
      const allow = [];
      if (s) {
        for (let a = s.parentElement; a && a !== root; a = a.parentElement) up.push(a);
        for (const b of s.querySelectorAll(BUTTONS)) if (allowedButton(b) === b) allow.push(b);
      }
      sync('surface', s ? [s] : []);
      sync('up', up);
      sync('allow', allow);
      if (s && !root.hasAttribute(MARK.call)) root.setAttribute(MARK.call, '');
      if (!s && root.hasAttribute(MARK.call)) root.removeAttribute(MARK.call);
    }

    function readRecent(store) {
      try {
        const a = JSON.parse(store.getItem(RETURN_KEY) || '[]');
        return Array.isArray(a) ? a.filter((t) => Number.isFinite(t)) : [];
      } catch (e) {
        return [];
      }
    }

    function guard() {
      if (stopped) return;
      let store = null;
      try {
        store = p.storage !== undefined ? p.storage : win.sessionStorage;
      } catch (e) {
        store = null;
      }
      const recent = store ? readRecent(store) : [];
      const t = now();
      decision = decide(String(win.location.href), o, recent, t);
      if (decision.action !== 'return') {
        if (decision.why.startsWith('loop:')) retryLater(recent, t);
        return;
      }
      if (store) {
        try {
          store.setItem(RETURN_KEY, JSON.stringify(recent.filter((x) => t - x >= 0 && t - x < o.loopMs).concat(t)));
        } catch (e) {
        }
      }
      win.location.replace(o.home);
    }

    function retryLater(recent, t) {
      if (typeof win.setTimeout !== 'function') return;
      const oldest = Math.min(...recent.filter((x) => t - x >= 0 && t - x < o.loopMs));
      if (timer !== null && typeof win.clearTimeout === 'function') win.clearTimeout(timer);
      timer = win.setTimeout(() => {
        timer = null;
        guard();
      }, o.loopMs - (t - oldest) + 1);
    }

    const onShow = (e) => {
      if (e.persisted) guard();
    };

    for (const type of EVENTS) win.addEventListener(type, onEvent, { capture: true, passive: false });
    win.addEventListener('pageshow', onShow);
    const mo = new MutationObserver(scan);
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-label', 'data-testid', 'role'] });
    scan();
    guard();

    function stop() {
      if (stopped) return;
      stopped = true;
      held = false;
      mo.disconnect();
      if (timer !== null && typeof win.clearTimeout === 'function') win.clearTimeout(timer);
      timer = null;
      for (const type of EVENTS) win.removeEventListener(type, onEvent, { capture: true });
      win.removeEventListener('pageshow', onShow);
      for (const key of Object.keys(marked)) sync(key, []);
      root.removeAttribute(MARK.call);
      root.removeAttribute(MARK.lock);
      if (style) style.remove();
      if (active === inst) active = null;
    }

    const inst = Object.freeze({
      stop,
      stats: () => Object.assign({}, drops),
      hold(on) {
        held = !stopped && !!on;
      },
      get held() {
        return held;
      },
      get decision() {
        return decision;
      },
      get inCall() {
        return marked.surface.size > 0;
      },
    });
    active = inst;
    return inst;
  }

  return { ALLOW, SURFACE, CONTROLS, HOME, MUSE_HOSTS, LOGIN_HOSTS, EVENTS, MARK, STYLE_ID, RETURN_KEY, DEFAULTS, hostIn, classify, decide, allowedButton, start };
})();
