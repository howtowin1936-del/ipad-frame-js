const Photo = (() => {
  'use strict';

  const LOG = '[role="log"][aria-label="チャットメッセージ"]';
  const USER_IMG = '[data-message-role="user"] img';
  const SEND = Object.freeze(['送信', 'Send']);
  const DROP = Object.freeze(['添付ファイルを削除']);
  const FIELD = 'メッセージ';
  const USER = '[data-message-role="user"]';
  const wrote = new Set();
  const flat = (s) => String(s == null ? '' : s).normalize('NFKC').replace(/\s+/g, '');
  const DEFAULTS = Object.freeze({
    long: 640,
    short: 480,
    quality: 0.7,
    maxBytes: 45000,
    minQuality: 0.2,
    raise: Object.freeze({ width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 15 } }),
    frameWaitMs: 1200,
    settleMs: 3000,
    settleRatio: 0.85,
    settlePollMs: 100,
    landMs: 15000,
    tries: 2,
    pollMs: 100,
    constraintMs: 3000,
    encodeMs: 5000,
    dropMs: 3000,
    playWaitMs: 1500,
    frameRefreshMs: 600,
    text: null,
    textWaitMs: 300,
  });

  const GRAB_ERROR_CODES = Object.freeze(['no-frame', 'video-paused', 'track-ended', 'track-muted', 'video-frozen']);
  const makeErr = (code, text) => {
    const e = new Error(text);
    e.code = code;
    return e;
  };
  const checkTrack = (track) => {
    if (!track) return;
    if (track.readyState !== 'live') throw makeErr('track-ended', 'カメラの track が終了している（' + track.readyState + '）');
    if (track.muted === true) throw makeErr('track-muted', 'カメラの track が muted');
  };
  function waitNextFrame(src, ms) {
    if (!(ms > 0)) return Promise.resolve();
    if (src && typeof src.requestVideoFrameCallback === 'function') {
      return new Promise((res) => {
        let done = false;
        let handle = null;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(id);
          res();
        };
        const id = setTimeout(() => {
          if (handle !== null && typeof src.cancelVideoFrameCallback === 'function') {
            try { src.cancelVideoFrameCallback(handle); } catch (_) {}
          }
          finish();
        }, ms);
        try {
          handle = src.requestVideoFrameCallback(finish);
        } catch (_) {
          finish();
        }
      });
    }
    return sleep(Math.min(ms, 50));
  }
  async function ensurePlaying(src, playWaitMs, refreshMs) {
    if (!src || typeof src.paused !== 'boolean' || !src.paused) return false;
    if (typeof src.play !== 'function') throw makeErr('video-paused', 'カメラの video が一時停止している（play 不可）');
    try {
      await within(Promise.resolve(src.play()), playWaitMs, 'video.play');
    } catch (e) {
      throw makeErr('video-paused', 'カメラの video を再開できない（' + msg(e) + '）');
    }
    if (src.paused === true) throw makeErr('video-paused', 'play 後もカメラの video が一時停止のまま');
    await waitNextFrame(src, refreshMs);
    if (src.paused === true) throw makeErr('video-paused', '再開後にカメラの video が再び一時停止した');
    return true;
  }
  function frameHash(ctx, w, h) {
    if (!ctx || typeof ctx.getImageData !== 'function') return null;
    let data;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch (_) {
      return null;
    }
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b1;
    const u32 = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >>> 2);
    for (let i = 0; i < u32.length; i++) {
      const v = u32[i];
      if ((i & 1) === 0) h1 = Math.imul(h1 ^ v, 0x01000193);
      else h2 = Math.imul(h2 ^ v, 0x01000193);
    }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
  }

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

  async function biggerFrame(v, area, ms, stop) {
    const end = now() + ms;
    while (now() < end) {
      if (stop && stop()) return;
      const [w, h] = sizeOf(v);
      if (w * h > area) break;
      await sleep(50);
    }
    if (stop && stop()) return;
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

  const luma = (d, k) => 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2];

  function light(src) {
    const c = document.createElement('canvas');
    try {
      c.width = 32;
      c.height = 32;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(src, 0, 0, 32, 32);
      const d = g.getImageData(0, 0, 32, 32).data;
      let s = 0;
      for (let k = 0; k < d.length; k += 4) s += luma(d, k);
      return s / (d.length / 4);
    } catch (e) {
      return null;
    } finally {
      c.width = 0;
      c.height = 0;
    }
  }

  function frameSampler(doc) {
    const canvas = doc.createElement('canvas');
    const width = canvas.width = 64;
    const height = canvas.height = 48;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    return (src) => {
      if (!ctx || !src || (typeof src.readyState === 'number' && src.readyState < 2)) return null;
      try {
        ctx.drawImage(src, 0, 0, width, height);
        const pixels = ctx.getImageData(0, 0, width, height).data;
        const frame = new Uint8Array(width * height);
        for (let i = 0; i < frame.length; i++) frame[i] = Math.round(luma(pixels, i * 4));
        return frame;
      } catch {
        return null;
      }
    };
  }

  async function settle(src, out, o, stop) {
    const t0 = now();
    if (typeof out.light0 !== 'number' || !(o.settleMs > 0)) return;
    const goal = out.light0 * o.settleRatio;
    const end = t0 + o.settleMs;
    let l = light(src);
    while ((l === null || l < goal) && now() < end && !(stop && stop())) {
      await sleep(o.settlePollMs);
      l = light(src);
    }
    out.light1 = l;
    out.settleMs = Math.round(now() - t0);
  }

  async function grab(cam, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const src = cam && cam.video ? cam.video : cam;
    if (!src) throw new Error('カメラが無い');
    const stream = cam && cam.video ? cam.stream : null;
    const tracks = stream && typeof stream.getVideoTracks === 'function' ? stream.getVideoTracks() : [];
    const track = tracks[0] || null;
    const out = { raised: false, restored: null };
    checkTrack(track);
    if (typeof src.paused === 'boolean' && src.paused === true) {
      await ensurePlaying(src, o.playWaitMs, o.frameRefreshMs);
      out.resumed = true;
    }
    let before = null;
    let late = false;
    if (o.raise && track && track.readyState === 'live' && typeof track.applyConstraints === 'function') {
      out.light0 = light(src);
      before = typeof track.getConstraints === 'function' ? track.getConstraints() : {};
      const [w0, h0] = sizeOf(src);
      try {
        await within(track.applyConstraints(Object.assign({}, before, o.raise)), o.constraintMs, 'applyConstraints');
        out.raised = true;
      } catch (e) {
        out.raiseError = msg(e);
        late = e && e.code === 'timeout';
      }
      if (out.raised) {
        await biggerFrame(src, w0 * h0, o.frameWaitMs);
        await settle(src, out, o);
      }
    }
    const canvas = document.createElement('canvas');
    try {
      const captureOnce = async () => {
        checkTrack(track);
        if (typeof src.paused === 'boolean' && src.paused === true) {
          await ensurePlaying(src, o.playWaitMs, o.frameRefreshMs);
          out.resumed = true;
        }
        const [w, h] = sizeOf(src);
        const f = fit(w, h, o);
        if (!f || (typeof src.readyState === 'number' && src.readyState < 2)) {
          throw makeErr('no-frame', 'コマが無い（' + w + '×' + h + '）');
        }
        canvas.width = f.width;
        canvas.height = f.height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(src, 0, 0, f.width, f.height);
        if (o.sample) out.frame = o.sample(canvas);
        const hash = frameHash(ctx, f.width, f.height);
        const enc = (q) => within(new Promise((res, rej) =>
          canvas.toBlob((b) => (b ? res(b) : rej(new Error('JPEG にできない'))), 'image/jpeg', q)), o.encodeMs, 'toBlob');
        let q = o.quality;
        let blob = await enc(q);
        while (o.maxBytes > 0 && blob.size > o.maxBytes && q - 0.1 >= o.minQuality - 1e-9) {
          q = Math.round((q - 0.1) * 10) / 10;
          blob = await enc(q);
        }
        const frameSig = hash !== null ? { bytes: blob.size, hash } : null;
        return { blob, width: f.width, height: f.height, quality: q, frameSig };
      };
      let shot = await captureOnce();
      const prev = o.lastFrameSig;
      if (prev && shot.frameSig && shot.frameSig.bytes === prev.bytes && shot.frameSig.hash === prev.hash && typeof src.play === 'function') {
        try {
          await within(Promise.resolve(src.play()), o.playWaitMs, 'video.play');
        } catch (_) {
        }
        await waitNextFrame(src, o.frameRefreshMs);
        shot = await captureOnce();
        if (shot.frameSig && shot.frameSig.bytes === prev.bytes && shot.frameSig.hash === prev.hash) {
          if (o.rejectFrozen !== false) throw makeErr('video-frozen', '直前送信と完全に同じ静止フレームが連続している');
        } else {
          out.refreshed = true;
        }
      }
      return Object.assign(out, shot);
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

  let releasing = Promise.resolve();

  function hold(cam, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const src = cam && cam.video ? cam.video : null;
    const stream = src ? cam.stream : null;
    const tracks = stream && typeof stream.getVideoTracks === 'function' ? stream.getVideoTracks() : [];
    const track = tracks[0] || null;
    const st = { raised: false, late: false, done: false, released: false, why: null, error: null, before: null, info: {} };
    const stop = () => st.released;
    const prev = releasing;
    const t0 = now();
    const ready = (async () => {
      try {
        await prev;
        if (st.released) {
          st.why = 'released';
          return false;
        }
        if (!o.raise) {
          st.why = 'no-raise';
          return false;
        }
        if (!src || !track || track.readyState !== 'live' || track.muted || typeof track.applyConstraints !== 'function') {
          st.why = track && track.muted ? 'track-muted' : 'no-track';
          return false;
        }
        if (typeof src.paused === 'boolean' && src.paused === true) {
          try {
            await ensurePlaying(src, o.playWaitMs, o.frameRefreshMs);
          } catch (e) {
            st.error = msg(e);
            st.why = 'video-paused';
            return false;
          }
          if (st.released) {
            st.why = 'released';
            return false;
          }
          if (track.readyState !== 'live' || track.muted) {
            st.why = track.muted ? 'track-muted' : 'no-track';
            return false;
          }
        }
        const out = { light0: light(src) };
        st.before = typeof track.getConstraints === 'function' ? track.getConstraints() : {};
        const [w0, h0] = sizeOf(src);
        try {
          await within(track.applyConstraints(Object.assign({}, st.before, o.raise)), o.constraintMs, 'applyConstraints');
        } catch (e) {
          st.error = msg(e);
          st.late = !!e && e.code === 'timeout';
          st.why = st.late ? 'timeout' : 'raise';
          return false;
        }
        st.raised = true;
        await biggerFrame(src, w0 * h0, o.frameWaitMs, stop);
        await settle(src, out, o, stop);
        st.info = { light0: out.light0, light1: out.light1, settleMs: out.settleMs, ms: Math.round(now() - t0) };
        if (st.released) {
          st.why = 'released';
          return false;
        }
        st.done = true;
        return true;
      } catch (e) {
        st.error = msg(e);
        st.why = 'error';
        return false;
      }
    })();
    let rel = null;
    function release() {
      if (rel) return rel;
      st.released = true;
      rel = (async () => {
        await ready;
        if (!(st.raised || st.late)) return { restored: null };
        try {
          await within(track.applyConstraints(st.before), o.constraintMs, 'applyConstraints');
          return { restored: true };
        } catch (e) {
          return { restored: false, restoreError: msg(e) };
        }
      })();
      releasing = rel.then(() => undefined, () => undefined);
      return rel;
    }
    return {
      ready,
      opts: () => (st.raised && !st.released ? { raise: null } : {}),
      release,
      get state() {
        if (st.released) return 'off:released';
        if (st.done) return 'on';
        return st.why ? 'off:' + st.why : 'off:raising';
      },
      get error() {
        return st.error;
      },
      get info() {
        return Object.assign({}, st.info);
      },
    };
  }

  const labelOf = (b) => (b.getAttribute('aria-label') || '').trim();
  const formOf = (el) => el.form || (el.closest && el.closest('form')) || null;

  const buttons = (doc, labels) => Array.from(doc.querySelectorAll('button[aria-label]')).filter((b) => labels.includes(labelOf(b)));

  function inputOf(doc) {
    const inputs = Array.from(doc.querySelectorAll('input[type="file"]')).filter((i) => !i.accept || /image/.test(i.accept));
    if (inputs.length === 0) return { input: null, why: 'no-input' };
    const sends = buttons(doc, SEND);
    const paired = inputs.find((i) => formOf(i) && sends.some((b) => formOf(b) === formOf(i)));
    return { input: paired || inputs[0], why: null };
  }

  function sendOf(doc, input) {
    const sends = buttons(doc, SEND);
    if (sends.length === 0) return { send: null, why: 'no-send' };
    const mates = sends.filter((b) => formOf(input) && formOf(b) === formOf(input));
    if (mates.length === 1) return { send: mates[0], why: null };
    if (sends.length === 1) return { send: sends[0], why: null };
    return { send: null, why: 'many-send:' + sends.length };
  }

  const canPress = (b) => !!b && b.isConnected && !b.disabled && b.getAttribute('aria-disabled') !== 'true';

  const drops = (doc) => {
    const log = doc.querySelector(LOG);
    return buttons(doc, DROP).filter((b) => !(log && log.contains(b)));
  };

  async function drop(doc, o) {
    const end = now() + o.dropMs;
    let pressed = 0;
    for (;;) {
      const list = drops(doc);
      const left = list.length || (buttons(doc, SEND).length > 0 ? 1 : 0);
      if (left === 0 || now() >= end) return { pressed, left };
      const b = list.find(canPress);
      if (!b) {
        await sleep(o.pollMs);
        continue;
      }
      b.click();
      pressed++;
      await until(() => !b.isConnected || drops(doc).length < list.length, end, o.pollMs);
    }
  }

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

  function fieldOf(doc) {
    const log = doc.querySelector(LOG);
    const all = Array.from(doc.querySelectorAll('textarea')).filter((t) => !(log && log.contains(t)));
    const named = all.filter((t) => (t.getAttribute('aria-label') || '').trim() === FIELD);
    if (named.length === 1) return named[0];
    return named.length === 0 && all.length === 1 ? all[0] : null;
  }

  function write(field, text) {
    const win = field.ownerDocument && field.ownerDocument.defaultView;
    const T = (win && win.HTMLTextAreaElement) || globalThis.HTMLTextAreaElement;
    const d = T ? Object.getOwnPropertyDescriptor(T.prototype, 'value') : null;
    if (d && typeof d.set === 'function') d.set.call(field, text);
    else field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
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
    const canSend = o.canSend || (() => true);
    const want = typeof o.text === 'string' && o.text.trim() !== '' ? o.text : null;
    let sentText = null;
    let textWhy = null;
    let textMs = null;
    let textLanded = null;
    let keptText = null;
    const clearText = () => {
      if (!want) return;
      const f = fieldOf(doc);
      if (f && f.value !== '' && wrote.has(f.value)) write(f, '');
    };
    let kept = null;
    const clearField = () => {
      const f = fieldOf(doc);
      if (!f || f.value === '') return;
      if (wrote.has(f.value)) write(f, '');
      else if (kept === null) {
        kept = f.value;
        write(f, '');
      }
    };
    const t0 = now();
    const base = new Set(userImgs(doc));
    let tries = 0;
    let clicks = 0;
    let puts = 0;
    let dropped = 0;
    let pressMs = null;
    let seen = false;
    let input = null;
    const landed = () => {
      if (clicks === 0) return false;
      const list = userImgs(doc);
      return list.length > base.size && list.some((i) => !base.has(i));
    };
    let left = 0;
    let sendWhy = null;
    const pressable = () => {
      const s = sendOf(doc, input);
      sendWhy = s.why;
      if (s.send) seen = true;
      return canPress(s.send) ? s.send : null;
    };
    const many = () => !!sendWhy && sendWhy.startsWith('many-send');
    async function attempt() {
      while (tries < o.tries) {
        if (!canSend()) return { ok: false, why: 'ended' };
        const p = inputOf(doc);
        if (p.why) return { ok: false, why: p.why };
        input = p.input;
        tries++;
        if (tries === 1 || (clicks === 0 && !pressable())) {
          clearField();
          const d = await drop(doc, o);
          dropped += d.pressed;
          left = d.left;
          if (!canSend()) return { ok: false, why: 'ended' };
          if (d.left > 0) return { ok: false, why: 'draft-left' };
          put(input, blob);
          puts++;
        }
        const ready = await until(() => landed() || !canSend() || pressable() || many(), now() + o.landMs, o.pollMs);
        if (landed()) return { ok: true, why: 'landed' };
        if (!canSend()) return { ok: false, why: 'ended' };
        if (many()) return { ok: false, why: sendWhy };
        if (!ready || typeof ready.click !== 'function') continue;
        const n = drops(doc).length;
        if (n > 1) return { ok: false, why: 'many-draft:' + n };
        let b = ready;
        if (want && clicks === 0) {
          const tt = now();
          const f = fieldOf(doc);
          if (!f) textWhy = 'no-field';
          else {
            if (f.value !== want) {
              wrote.add(want);
              write(f, want);
            }
            await sleep(o.textWaitMs);
            if (!(f.isConnected && f.value === want)) textWhy = 'not-taken';
          }
          b = await until(() => !canSend() || pressable() || many(), now() + o.landMs, o.pollMs);
          if (!canSend()) return { ok: false, why: 'ended' };
          if (many()) return { ok: false, why: sendWhy };
          if (!b || typeof b.click !== 'function') continue;
          const n2 = drops(doc).length;
          if (n2 > 1) return { ok: false, why: 'many-draft:' + n2 };
          if (n2 === 0) return { ok: false, why: 'draft-gone' };
          const f2 = fieldOf(doc);
          sentText = f2 && f2.value === want ? want : null;
          if (sentText !== null) textWhy = null;
          else if (textWhy === null) textWhy = 'not-taken';
          textMs = Math.round(now() - tt);
        }
        if (!canSend()) return { ok: false, why: 'ended' };
        if (pressMs === null) pressMs = Math.round(now() - t0);
        b.click();
        clicks++;
        await until(() => landed() || !canSend(), now() + o.landMs, o.pollMs);
        if (landed()) return { ok: true, why: 'landed' };
        if (!canSend()) return { ok: false, why: 'ended' };
      }
      return { ok: false, why: seen ? 'timeout' : 'no-send' };
    }
    let r = null;
    try {
      r = await attempt();
    } finally {
      empty(input);
      clearText();
      if (puts > 0 && !(r && r.ok)) {
        const d = await drop(doc, o);
        dropped += d.pressed;
        left = d.left;
      }
      if (kept !== null) {
        const f = fieldOf(doc);
        if (f && f.value === '') write(f, kept);
        keptText = !!f && f.value === kept;
      }
    }
    if (want && r && r.ok) {
      const mine = userImgs(doc).filter((i) => !base.has(i));
      const has = () => mine.some((i) => {
        const u = i.closest(USER);
        return !!u && flat(u.textContent).includes(flat(want));
      });
      textLanded = !!(await until(has, now() + o.textWaitMs, o.pollMs));
    }
    const more = Object.assign({}, left > 0 ? { left } : {}, want ? { text: clicks > 0 ? sentText : null } : {}, want && textWhy && clicks > 0 ? { textWhy } : {},
      textMs !== null ? { textMs } : {}, textLanded !== null ? { textLanded } : {}, keptText !== null ? { keptText } : {});
    return Object.assign({ ok: r.ok, why: r.why, tries, clicks, dropped, ms: Math.round(now() - t0), pressMs }, more);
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
        const code = e && typeof e.code === 'string' && GRAB_ERROR_CODES.includes(e.code) ? e.code : 'grab';
        return { ok: false, why: code, error: msg(e), tries: 0, clicks: 0 };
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

  return { DEFAULTS, GRAB_ERROR_CODES, LOG, SEND, DROP, fit, frameSampler, grab, hold, send, shoot };
})();
