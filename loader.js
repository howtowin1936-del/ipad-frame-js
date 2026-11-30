
(function (root) {
  'use strict';

  const PUBLIC_KEY_B64 = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1dEbkcgOsqsU7ChAeDc4QRPspUR4QwCe6X13aimshOhoRJx6S2WE0IghZv5jqTfrBEFhjEy93ENHTKysZxqPTw==';
  const BASE_URL = 'https://howtowin1936-del.github.io/ipad-frame-js/';
  const BODY = 'bundle.js';
  const STORE_KEY = 'ipad-frame-js:last-good';
  const TIMEOUT_MS = 15000;

  class Bad extends Error {}

  function msg(e) {
    return e && e.message ? e.message : String(e);
  }

  function b64(text, what) {
    if (typeof text !== 'string' || text.length === 0 || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
      throw new Bad(what + ': base64 の形でない');
    }
    const bin = atob(text);
    if (btoa(bin) !== text) throw new Bad(what + ': base64 の形でない（読み直すと違う字になる）');
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function hex(buf) {
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function utf8(bytes, what) {
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch (e) {
      throw new Bad(what + ': UTF-8 でない');
    }
  }

  async function importKey(env) {
    const der = b64(env.publicKey, '公開の鍵');
    try {
      return await env.subtle.importKey('spki', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    } catch (e) {
      throw new Bad('公開の鍵を P-256 の SPKI として読めない（' + msg(e) + '）');
    }
  }

  async function checkManifest(env, key, manifestBytes, sigText) {
    const sig = b64(sigText, 'manifest.sig');
    if (sig.length !== 64) throw new Bad('manifest.sig: 64 バイトでない（' + sig.length + ' バイト）');
    const ok = await env.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, manifestBytes);
    if (!ok) throw new Bad('署名が合わない');
    let m;
    try {
      m = JSON.parse(utf8(manifestBytes, 'manifest.json'));
    } catch (e) {
      throw new Bad('manifest.json を読めない（' + msg(e) + '）');
    }
    if (m === null || typeof m !== 'object' || Array.isArray(m)) throw new Bad('manifest.json が {…} でない');
    if (Object.keys(m).sort().join(',') !== 'files,version') throw new Bad('manifest.json の項目が version・files だけでない');
    if (!Number.isSafeInteger(m.version) || m.version < 1) throw new Bad('version が正の安全な整数でない');
    const files = m.files;
    if (files === null || typeof files !== 'object' || Array.isArray(files)) throw new Bad('files が {…} でない');
    const sha = Object.prototype.hasOwnProperty.call(files, BODY) ? files[BODY] : undefined;
    if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha)) throw new Bad('files に ' + BODY + ' の sha256 が無い');
    return { version: m.version, sha };
  }

  async function checkBody(env, bodyBytes, sha) {
    const got = hex(await env.subtle.digest('SHA-256', bodyBytes));
    if (got !== sha) throw new Bad(BODY + ' の sha256 が manifest と違う');
    return utf8(bodyBytes, BODY);
  }

  async function get(env, name) {
    const url = env.baseUrl + name;
    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        if (ctrl) ctrl.abort();
        reject(new Bad(name + ': ' + env.timeoutMs + ' ms で読めない'));
      }, env.timeoutMs);
    });
    try {
      const res = await Promise.race([
        env.fetch(url, { cache: 'no-store', credentials: 'omit', redirect: 'follow', signal: ctrl ? ctrl.signal : undefined }),
        late,
      ]);
      if (!res || !res.ok) throw new Bad(name + ': HTTP ' + (res ? res.status : '返り無し'));
      return new Uint8Array(await Promise.race([res.arrayBuffer(), late]));
    } catch (e) {
      if (e instanceof Bad) throw e;
      throw new Bad(name + ': 読めない（' + msg(e) + '）');
    } finally {
      clearTimeout(timer);
    }
  }

  async function readSaved(env, key, reasons) {
    let raw = null;
    try {
      raw = env.storage ? env.storage.getItem(STORE_KEY) : null;
    } catch (e) {
      reasons.push('残した版を読めない（' + msg(e) + '）');
      return { ok: false, raw: null, item: null };
    }
    if (raw === null || raw === undefined) return { ok: true, raw: null, item: null };
    try {
      const s = JSON.parse(raw);
      if (!s || typeof s.manifest !== 'string' || typeof s.sig !== 'string' || typeof s.body !== 'string') {
        throw new Bad('形が違う');
      }
      const enc = new TextEncoder();
      const m = await checkManifest(env, key, enc.encode(s.manifest), s.sig);
      const code = await checkBody(env, enc.encode(s.body), m.sha);
      return { ok: true, raw, item: { version: m.version, code, saved: raw } };
    } catch (e) {
      reasons.push('残した版が壊れている（' + msg(e) + '）');
      return { ok: true, raw, item: null };
    }
  }

  async function keep(env, key, rec, chosen) {
    if (!env.storage) {
      rec.reasons.push('残せない（localStorage が無い）');
      return;
    }
    for (let tries = 0; tries < 3; tries++) {
      const now = await readSaved(env, key, []);
      if (!now.ok) {
        rec.reasons.push('残せない（残した版を読めない）');
        return;
      }
      if (now.item && now.item.version > chosen.version) {
        rec.reasons.push('残しが上の版 ' + now.item.version + ' に替わっていた。版 ' + chosen.version + ' で替えない');
        return;
      }
      if (now.raw === chosen.saved) return;
      try {
        if (env.storage.getItem(STORE_KEY) !== now.raw) continue;
        env.storage.setItem(STORE_KEY, chosen.saved);
      } catch (e) {
        rec.reasons.push('残せない（' + msg(e) + '）');
      }
      return;
    }
    rec.reasons.push('残せない（残しが替わり続けた）');
  }

  async function loadFresh(env, key, floor) {
    const [manifestBytes, sigBytes] = await Promise.all([get(env, 'manifest.json'), get(env, 'manifest.sig')]);
    let sigText = '';
    for (let i = 0; i < sigBytes.length; i++) sigText += String.fromCharCode(sigBytes[i]);
    const m = await checkManifest(env, key, manifestBytes, sigText);
    if (m.version < floor) throw new Bad('版が下がる（残した版 ' + floor + '・置き場 ' + m.version + '）。拒む');
    const code = await checkBody(env, await get(env, BODY), m.sha);
    const saved = JSON.stringify({ manifest: utf8(manifestBytes, 'manifest.json'), sig: sigText, body: code });
    return { version: m.version, code, saved };
  }

  function frozenCopy(cfg) {
    return Object.freeze(cfg !== null && typeof cfg === 'object' ? Object.assign({}, cfg) : {});
  }

  function runBody(code, frame, root) {
    const Fn = root.Function || Function;
    let fn;
    try {
      fn = new Fn('frame', code);
    } catch (e) {
      if (e && e.name === 'EvalError') return runByScript(code, frame, root);
      throw e;
    }
    fn.call(undefined, frame);
    return 'function';
  }

  function runByScript(code, frame, root) {
    const doc = root.document;
    if (!doc || !doc.createElement) throw new Bad('new Function が止められ、script を差し込む document も無い');
    const slot = '__frameRun_' + Math.random().toString(36).slice(2);
    const name = JSON.stringify(slot);
    const hand = { frame, can: false, started: false, threw: false, error: undefined };
    const withNonce = doc.querySelector ? doc.querySelector('script[nonce]') : null;
    const nonce = withNonce && withNonce.nonce ? withNonce.nonce : '';
    const put = (text) => {
      const s = doc.createElement('script');
      if (nonce) s.nonce = nonce;
      s.textContent = text;
      (doc.head || doc.documentElement).appendChild(s);
      s.remove();
    };
    root[slot] = hand;
    try {
      put('window[' + name + '].can=true;');
      if (!hand.can) throw new Bad('new Function も script の差し込みも止められた（CSP）');
      put(
        '(function(h){delete window[' + name + '];h.started=true;try{(function(frame){\n' + code +
          '\n}).call(undefined,h.frame);}catch(e){h.threw=true;h.error=e;}})(window[' + name + ']);',
      );
    } finally {
      delete root[slot];
    }
    if (!hand.started) throw new Bad('script は差し込めたが、本体が動き始めない（本体の構文の誤りか）');
    if (hand.threw) throw hand.error;
    return 'script';
  }

  async function runLoader(env) {
    const rec = env.record || {};
    rec.state = 'loading';
    rec.version = null;
    rec.run = null;
    rec.reasons = [];
    const done = (state) => {
      rec.state = state;
      if (env.log) env.log(rec);
      return rec;
    };

    let key;
    try {
      key = await importKey(env);
    } catch (e) {
      rec.reasons.push(msg(e));
      return done('none');
    }
    const saved = (await readSaved(env, key, rec.reasons)).item;
    let fresh = null;
    try {
      fresh = await loadFresh(env, key, saved ? saved.version : 0);
    } catch (e) {
      rec.reasons.push(msg(e));
    }

    const runOne = (chosen, source) => {
      rec.version = chosen.version;
      const frame = Object.freeze({ version: chosen.version, config: frozenCopy(env.config), source });
      try {
        rec.run = env.run(chosen.code, frame);
        return true;
      } catch (e) {
        rec.run = 'threw';
        rec.reasons.push('版 ' + chosen.version + ' の本体が投げた（' + msg(e) + '）');
        return false;
      }
    };

    if (fresh) {
      if (runOne(fresh, 'net')) {
        if (!saved || saved.saved !== fresh.saved) await keep(env, key, rec, fresh);
        return done('net');
      }
      if (!saved || saved.saved === fresh.saved) return done('net');
    }
    if (!saved) return done('none');
    runOne(saved, 'cache');
    return done('cache');
  }

  function start(root) {
    if (root.__FRAME_LOADER__) return;
    const rec = { state: 'loading', version: null, run: null, reasons: [] };
    root.__FRAME_LOADER__ = rec;
    let storage = null;
    try {
      storage = root.localStorage || null;
    } catch (e) {
      storage = null;
    }
    const cfg = root.__FRAME_CONFIG__;
    let baseUrl = BASE_URL;
    if (cfg && typeof cfg.baseUrl === 'string' && cfg.baseUrl) baseUrl = cfg.baseUrl.endsWith('/') ? cfg.baseUrl : cfg.baseUrl + '/';
    const env = {
      record: rec,
      fetch: root.fetch ? root.fetch.bind(root) : () => Promise.reject(new Error('fetch が無い')),
      subtle: root.crypto && root.crypto.subtle,
      storage,
      config: cfg,
      baseUrl,
      publicKey: PUBLIC_KEY_B64,
      timeoutMs: TIMEOUT_MS,
      run: (code, frame) => runBody(code, frame, root),
      log: (r) => {
        const line = '[ipad-frame-js] ' + r.state + ' 版 ' + r.version + ' ' + (r.run || '') + ' ' + r.reasons.join(' / ');
        const fine = r.state === 'net' && r.reasons.length === 0;
        if (root.console) (fine ? root.console.info : root.console.warn).call(root.console, line);
      },
    };
    if (!env.subtle) {
      rec.state = 'none';
      rec.reasons.push('crypto.subtle が無い（https でない頁か）');
      env.log(rec);
      return;
    }
    runLoader(env).catch((e) => {
      rec.state = 'none';
      rec.reasons.push('思わぬ誤り（' + msg(e) + '）');
      env.log(rec);
    });
  }

  start(root);
})(typeof globalThis !== 'undefined' ? globalThis : this);
