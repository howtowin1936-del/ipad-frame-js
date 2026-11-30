const Photo = (() => {
  'use strict';

  const LOG = '[role="log"][aria-label="チャットメッセージ"]';
  const USER_IMG = '[data-message-role="user"] img';
  const SEND = Object.freeze(['送信', 'Send']);
  const DEFAULTS = Object.freeze({
    long: 1280,
    short: 960,
    quality: 0.85,
    raise: Object.freeze({ width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 15 } }),
    frameWaitMs: 1200,
    landMs: 15000,
    tries: 2,
    pollMs: 100,
    constraintMs: 3000,
    encodeMs: 5000,
  });

  const msg = (e) => (e && e.message ? e.message : String(e));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const now = () => performance.now();
  function within(p, ms, what) {
    let id = null;
    const late = new Promise((_, rej) => {
      id = setTimeout(() => {
        const e = new Error(what + ' が ' + ms + 'ms で終わらない');
        e.code = 'timeout';
        rej(e);
      }, ms);
    });
    return Promise.race([Promise.resolve(p).finally(() => clearTimeout(id)), late]);
  }

  function fit(w, h, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    if (!(w > 0 && h > 0)) return null;
    const portrait = h >= w;
    const bw = portrait ? o.short : o.long;
    const bh = portrait ? o.long : o.short;
    const k = Math.min(1, bw / w, bh / h);
    return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
  }

  function sizeOf(src) {
    if (!src) return [0, 0];
    if (typeof src.videoWidth === 'number') return [src.videoWidth, src.videoHeight];
    if (typeof src.naturalWidth === 'number') return [src.naturalWidth, src.naturalHeight];
    return [src.width || 0, src.height || 0];
  }

  async function biggerFrame(v, area, ms) {
    const end = now() + ms;
    while (now() < end) {
      const [w, h] = sizeOf(v);
      if (w * h > area) break;
      await sleep(50);
    }
    if (typeof v.requestVideoFrameCallback === 'function') {
      await new Promise((r) => {
        const id = setTimeout(r, 300);
        v.requestVideoFrameCallback(() => {
          clearTimeout(id);
          r();
        });
      });
    }
  }

  async function grab(cam, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const src = cam && cam.video ? cam.video : cam;
    if (!src) throw new Error('カメラが無い');
    const stream = cam && cam.video ? cam.stream : null;
    const tracks = stream && typeof stream.getVideoTracks === 'function' ? stream.getVideoTracks() : [];
    const track = tracks[0] || null;
    const out = { raised: false, restored: null };
    let before = null;
    let late = false;
    if (o.raise && track && track.readyState === 'live' && typeof track.applyConstraints === 'function') {
      before = typeof track.getConstraints === 'function' ? track.getConstraints() : {};
      const [w0, h0] = sizeOf(src);
      try {
        await within(track.applyConstraints(Object.assign({}, before, o.raise)), o.constraintMs, 'applyConstraints');
        out.raised = true;
      } catch (e) {
        out.raiseError = msg(e);
        late = e && e.code === 'timeout';
      }
      if (out.raised) await biggerFrame(src, w0 * h0, o.frameWaitMs);
    }
    const canvas = document.createElement('canvas');
    try {
      const [w, h] = sizeOf(src);
      const f = fit(w, h, o);
      if (!f || (typeof src.readyState === 'number' && src.readyState < 2)) {
        const e = new Error('コマが無い（' + w + '×' + h + '）');
        e.code = 'no-frame';
        throw e;
      }
      canvas.width = f.width;
      canvas.height = f.height;
      canvas.getContext('2d').drawImage(src, 0, 0, f.width, f.height);
      const blob = await within(new Promise((res, rej) =>
        canvas.toBlob((b) => (b ? res(b) : rej(new Error('JPEG にできない'))), 'image/jpeg', o.quality)), o.encodeMs, 'toBlob');
      return Object.assign(out, { blob, width: f.width, height: f.height });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      if (out.raised || late) {
        try {
          await within(track.applyConstraints(before), o.constraintMs, 'applyConstraints');
          out.restored = true;
        } catch (e) {
          out.restored = false;
          out.restoreError = msg(e);
        }
      }
    }
  }

  const labelOf = (b) => (b.getAttribute('aria-label') || '').trim();
  const formOf = (el) => el.form || (el.closest && el.closest('form')) || null;

  function parts(doc) {
    const inputs = Array.from(doc.querySelectorAll('input[type="file"]')).filter((i) => !i.accept || /image/.test(i.accept));
    const sends = Array.from(doc.querySelectorAll('button[aria-label]')).filter((b) => SEND.includes(labelOf(b)));
    if (inputs.length === 0) return { input: null, send: null, why: 'no-input' };
    if (sends.length === 0) return { input: null, send: null, why: 'no-send' };
    const paired = inputs.find((i) => formOf(i) && sends.some((b) => formOf(b) === formOf(i)));
    const input = paired || inputs[0];
    const mates = sends.filter((b) => formOf(input) && formOf(b) === formOf(input));
    if (mates.length === 1) return { input, send: mates[0], why: null };
    if (sends.length === 1) return { input, send: sends[0], why: null };
    return { input: null, send: null, why: 'many-send:' + sends.length };
  }

  const canPress = (b) => !!b && b.isConnected && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const userImgs = (doc) => {
    const log = doc.querySelector(LOG);
    return log ? Array.from(log.querySelectorAll(USER_IMG)) : [];
  };

  function put(input, blob) {
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'photo_' + Date.now() + '.jpg', { type: 'image/jpeg' }));
    input.files = dt.files;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function empty(input) {
    if (input && input.files && input.files.length > 0) input.files = new DataTransfer().files;
  }

  async function until(fn, end, pollMs) {
    for (;;) {
      const v = fn();
      if (v || now() >= end) return v;
      await sleep(pollMs);
    }
  }

  async function send(doc, blob, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const t0 = now();
    const base = new Set(userImgs(doc));
    const landed = () => {
      if (clicks === 0) return false;
      const list = userImgs(doc);
      return list.length > base.size && list.some((i) => !base.has(i));
    };
    const done = (ok, why, extra) => Object.assign({ ok, why, tries, clicks, ms: Math.round(now() - t0) }, extra || {});
    let tries = 0;
    let clicks = 0;
    let input = null;
    try {
      while (tries < o.tries) {
        const p = parts(doc);
        if (p.why) return done(false, p.why);
        input = p.input;
        tries++;
        if (tries === 1 || (clicks === 0 && !canPress(p.send))) put(p.input, blob);
        const ready = await until(() => landed() || canPress(p.send), now() + o.landMs, o.pollMs);
        if (landed()) return done(true, 'landed');
        if (!ready) continue;
        p.send.click();
        clicks++;
        if (await until(landed, now() + o.landMs, o.pollMs)) return done(true, 'landed');
      }
      return done(false, 'timeout');
    } finally {
      empty(input);
    }
  }

  let busy = false;

  async function shoot(opts) {
    const o = opts || {};
    if (busy) return { ok: false, why: 'busy', tries: 0, clicks: 0 };
    busy = true;
    try {
      let g;
      try {
        g = await grab(o.camera, o);
      } catch (e) {
        return { ok: false, why: e && e.code === 'no-frame' ? 'no-frame' : 'grab', error: msg(e), tries: 0, clicks: 0 };
      }
      const info = { width: g.width, height: g.height, bytes: g.blob.size, raised: g.raised, restored: g.restored };
      if (g.raiseError) info.raiseError = g.raiseError;
      if (g.restoreError) info.restoreError = g.restoreError;
      const r = await send(o.doc || document, g.blob, o);
      return Object.assign(r, info);
    } finally {
      busy = false;
    }
  }

  return { DEFAULTS, LOG, SEND, fit, grab, parts, send, shoot };
})();
