const Heartbeat = (() => {
  'use strict';

  const DEFAULTS = Object.freeze({ everyMs: 300000, timeoutMs: 15000, retryMs: 15000 });

  function target(url, kind) {
    if (typeof url !== 'string' || url === '') return null;
    let u;
    try {
      u = new URL(url);
    } catch (e) {
      return null;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (kind === 'fail') u.pathname = u.pathname.replace(/\/+$/, '') + '/fail';
    return u.href;
  }

  function start(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const rec = { sent: 0, skipped: 0, last: null, why: null };
    const nop = { record: rec, beat: async () => null, stop() {} };
    if (!target(o.url, 'ok')) {
      rec.why = 'no-url';
      return nop;
    }
    const send = o.fetch || (globalThis.fetch ? globalThis.fetch.bind(globalThis) : null);
    if (typeof send !== 'function') {
      rec.why = 'no-fetch';
      return nop;
    }
    const setI = o.setInterval || setInterval;
    const clearI = o.clearInterval || clearInterval;
    const setT = o.setTimeout || setTimeout;
    const clearT = o.clearTimeout || clearTimeout;
    let retry = null;
    const now = o.now || (() => Date.now());
    let stopped = false;

    async function beat() {
      if (stopped) return null;
      let s;
      try {
        s = o.status();
      } catch (e) {
        s = { send: 'fail', why: 'status-threw' };
      }
      const kind = s && (s.send === 'ok' || s.send === 'fail') ? s.send : 'skip';
      const why = String((s && s.why) || kind).slice(0, 80);
      const at = now();
      if (kind === 'skip') {
        rec.skipped++;
        rec.last = { at, send: 'skip', why };
        if (s && s.retry === true && o.retryMs > 0 && retry === null) {
          retry = setT(() => {
            retry = null;
            beat();
          }, o.retryMs);
        }
        return rec.last;
      }
      rec.sent++;
      const last = { at, send: kind, why, status: null };
      rec.last = last;
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), o.timeoutMs) : null;
      try {
        const r = await send(target(o.url, kind), {
          method: 'POST',
          body: why,
          credentials: 'omit',
          cache: 'no-store',
          keepalive: true,
          signal: ctrl ? ctrl.signal : undefined,
        });
        last.status = r && typeof r.status === 'number' ? r.status : 'none';
      } catch (e) {
        last.status = 'error';
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
      return last;
    }

    beat();
    const id = setI(beat, o.everyMs);
    return {
      record: rec,
      beat,
      stop() {
        stopped = true;
        clearI(id);
        if (retry !== null) clearT(retry);
        retry = null;
      },
    };
  }

  return { DEFAULTS, target, start };
})();
