const Curtain = (() => {
  'use strict';
  const ID = 'ipad-frame-curtain';
  const TAP_MOVE = 0.05;
  const STYLE = [
    ['position', 'fixed'],
    ['left', '0'],
    ['top', '0'],
    ['width', '100vw'],
    ['height', '100vh'],
    ['margin', '0'],
    ['padding', '0'],
    ['border', '0'],
    ['background', '#000'],
    ['z-index', '2147483647'],
    ['pointer-events', 'auto'],
    ['touch-action', 'none'],
  ];

  function isTap(down, up, width) {
    if (!down || !up || !(typeof width === 'number' && width > 0)) return false;
    const d = Math.hypot(up.x - down.x, up.y - down.y);
    return isFinite(d) && d <= width * TAP_MOVE;
  }

  function create(doc, opts) {
    const onTap = opts && typeof opts.onTap === 'function' ? opts.onTap : null;
    let el = null;
    let down = null;
    const width = () => {
      const w = el && el.clientWidth;
      if (typeof w === 'number' && w > 0) return w;
      const v = doc.defaultView;
      return v && typeof v.innerWidth === 'number' ? v.innerWidth : 0;
    };
    const listen = (node) => {
      if (!onTap || typeof node.addEventListener !== 'function') return;
      node.addEventListener('pointerdown', (e) => {
        if (!e.isTrusted || e.isPrimary === false) return;
        down = { id: e.pointerId, x: e.clientX, y: e.clientY };
      });
      node.addEventListener('pointerup', (e) => {
        const d = down;
        if (!d || !e.isTrusted || e.pointerId !== d.id) return;
        down = null;
        if (isTap(d, { x: e.clientX, y: e.clientY }, width())) onTap();
      });
      node.addEventListener('pointermove', (e) => {
        const d = down;
        if (d && e.isTrusted && e.pointerId === d.id && !isTap(d, { x: e.clientX, y: e.clientY }, width())) down = null;
      });
      node.addEventListener('pointercancel', (e) => {
        if (down && e.pointerId === down.id) down = null;
      });
    };
    const node = () => {
      if (!el) {
        el = doc.createElement('div');
        el.id = ID;
        el.setAttribute('aria-hidden', 'true');
        for (const [k, v] of STYLE) el.style.setProperty(k, v, 'important');
        if (typeof el.appendChild === 'function') {
          const wrap = doc.createElement('div');
          for (const [k, v] of [
            ['display', 'flex'],
            ['align-items', 'center'],
            ['justify-content', 'center'],
            ['width', '100%'],
            ['height', '100%'],
            ['pointer-events', 'none'],
            ['user-select', 'none'],
            ['color', 'rgba(255, 255, 255, 0.35)'],
            ['font-size', '20px'],
            ['text-align', 'center'],
          ]) wrap.style.setProperty(k, v, 'important');
          wrap.textContent = '画面をタッチするとお話できます';
          el.appendChild(wrap);
        }
        listen(el);
      }
      if (!el.isConnected) doc.documentElement.appendChild(el);
      return el;
    };
    return {
      show() {
        node().style.setProperty('display', 'block', 'important');
      },
      hide() {
        down = null;
        if (el) el.style.setProperty('display', 'none', 'important');
      },
      get shown() {
        return !!el && el.isConnected && el.style.getPropertyValue('display') === 'block';
      },
    };
  }

  return { ID, TAP_MOVE, isTap, create };
})();
const Call = (() => {
  'use strict';
  const LABELS = Object.freeze(['通話']);
  const IN_CALL = Object.freeze(['通話を終了']);

  function find(doc, labels, inCallLabels) {
    const want = labels || LABELS;
    const busy = inCallLabels || IN_CALL;
    const hits = [];
    let inCall = false;
    for (const b of doc.querySelectorAll('button[aria-label]')) {
      const label = (b.getAttribute('aria-label') || '').trim();
      if (busy.includes(label)) inCall = true;
      if (want.includes(label)) hits.push(b);
    }
    if (inCall) return { button: null, reason: 'in-call' };
    if (hits.length === 0) return { button: null, reason: 'none' };
    if (hits.length > 1) return { button: null, reason: 'many:' + hits.length };
    const b = hits[0];
    if (b.disabled || b.getAttribute('aria-disabled') === 'true') return { button: null, reason: 'disabled' };
    return { button: b, reason: 'ok' };
  }

  function press(doc, labels, inCallLabels) {
    const r = find(doc, labels, inCallLabels);
    if (r.button) r.button.click();
    return r.reason;
  }

  const MIC = Object.freeze({ on: 'ミュート', muted: 'ミュートを解除' });

  function mic(doc) {
    const hits = [];
    for (const b of doc.querySelectorAll('button[aria-label]')) {
      const label = (b.getAttribute('aria-label') || '').trim();
      if ((label === MIC.on || label === MIC.muted) && !b.closest('[aria-hidden="true"], [inert]')) hits.push(b);
    }
    if (hits.length === 0) return { state: 'none', button: null };
    if (hits.length > 1) return { state: 'many:' + hits.length, button: null };
    const b = hits[0];
    const label = (b.getAttribute('aria-label') || '').trim();
    const pressed = b.getAttribute('aria-pressed');
    if (label === MIC.on && pressed === 'false') return { state: 'not-muted', button: b };
    if (label === MIC.muted && pressed === 'true') return { state: 'muted', button: b };
    return { state: 'unclear', button: b };
  }

  function unmute(doc) {
    const m = mic(doc);
    if (m.state !== 'muted') return m.state;
    const b = m.button;
    if (b.disabled || b.getAttribute('aria-disabled') === 'true') return 'disabled';
    b.click();
    return 'pressed';
  }

  return { LABELS, IN_CALL, MIC, find, press, mic, unmute };
})();
const Presence = (() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    nearWidth: 0.15,
    frontal: 0.45,
    eyeRatio: 0.88,
    irisOff: 0.2,
    minScore: 0.5,
    holdMs: 900,
    hitRatio: 0.75,
    graceMs: 1250,
    maxGapMs: 1500,
    moveMax: 0.2,
    awayMs: 3000,
    absentMs: 60000,
    stallMs: 10000,
  });

  const BASE_URL = 'https://howtowin1936-del.github.io/ipad-frame-js/';
  const FILES = Object.freeze({
    glue: Object.freeze({ name: 'mediapipe/vision_wasm_internal.js.txt', sha256: '2aa5fd3fdd3d8208cd7587df0bb19fb6925c4ea16a76dd025aedc1f64d6a6309' }),
    wasm: Object.freeze({ name: 'mediapipe/vision_wasm_internal.wasm', sha256: '225bc06c0f51a9cf31fea0e9e0b0243e9e01fb5ef332cc1a7fa6656dbdfdaabf' }),
    vision: Object.freeze({ name: 'mediapipe/vision_bundle.js.txt', sha256: '9c2d4373d0f50dfcc91b07b6a884a74c42e163e067757b40fcf24b0edf800f3d' }),
    model: Object.freeze({ name: 'mediapipe/blaze_face_short_range.tflite', sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f' }),
    landmarker: Object.freeze({ name: 'mediapipe/face_landmarker.task', sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff' }),
  });
  const REQUIRED = Object.freeze(['glue', 'wasm', 'vision', 'model']);
  const LM_SLOW_MS = 500;
  const LM_SLOW_MAX = 3;
  const LM_MATCH = 0.25;
  const GAZE_MAX = 600;

  function judgeFace(face, frameW, o) {
    const score = face && typeof face.score === 'number' ? face.score : 0;
    const w = face && face.box && typeof face.box.width === 'number' ? face.box.width : 0;
    const ratio = frameW > 0 ? w / frameW : 0;
    const ox = face && face.box && typeof face.box.originX === 'number' ? face.box.originX : null;
    const x = ox !== null && frameW > 0 ? (ox + w / 2) / frameW : null;
    const seen = score >= o.minScore;
    let turn = 0;
    const k = face && Array.isArray(face.keypoints) ? face.keypoints : [];
    if (k.length >= 6 && k[2] && k[4] && k[5]) {
      const a = k[2].x - k[4].x;
      const b = k[5].x - k[2].x;
      if (a * b > 0) turn = Math.min(Math.abs(a), Math.abs(b)) / Math.max(Math.abs(a), Math.abs(b));
    }
    const near = seen && ratio >= o.nearWidth;
    const gz = face ? face.gaze : undefined;
    let mode = 'turn';
    let gazeOk = turn >= o.frontal;
    let eyeRatio = null;
    let irisOff = null;
    if (gz === null) {
      mode = 'lm';
      gazeOk = false;
    } else if (gz && typeof gz.eyeRatio === 'number' && isFinite(gz.eyeRatio)) {
      mode = 'lm';
      eyeRatio = gz.eyeRatio;
      irisOff = typeof gz.irisOff === 'number' && isFinite(gz.irisOff) ? gz.irisOff : null;
      gazeOk = eyeRatio >= o.eyeRatio && (irisOff === null || irisOff <= o.irisOff);
    }
    return { seen, near, frontal: seen && turn >= o.frontal, looking: near && gazeOk, mode, eyeRatio, irisOff, ratio, turn, score, x };
  }

  function createMachine(opts, boot) {
    const o = Object.freeze(Object.assign({}, DEFAULTS, opts || {}));
    let state = 'waiting';
    let inCall = false;
    let tracks = [];
    let lastObs = null;
    let lastFace = null;
    let lastSeen = null;
    let lastLook = null;
    let armed = false;
    let lastLookHold = null;

    function follow(t, cands) {
      tracks = tracks.filter((k) => t - k.lastHit <= o.graceMs);
      const pairs = [];
      tracks.forEach((k, i) =>
        cands.forEach((c, j) => {
          const d = k.x === null || c.x === null ? 0 : Math.abs(c.x - k.x);
          if (d <= o.moveMax) pairs.push([d, i, j]);
        }),
      );
      pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
      const matchOf = new Map();
      const usedC = new Set();
      for (const [, i, j] of pairs) {
        if (!matchOf.has(i) && !usedC.has(j)) {
          matchOf.set(i, j);
          usedC.add(j);
        }
      }
      tracks.forEach((k, i) => {
        const hit = matchOf.has(i);
        if (hit) {
          k.lastHit = t;
          k.x = cands[matchOf.get(i)].x;
        }
        k.obs.push({ t, hit });
        k.obs = k.obs.filter((w) => w.t >= t - o.holdMs);
      });
      cands.forEach((c, j) => {
        if (!usedC.has(j)) {
          tracks.push({ start: t, lastHit: t, x: c.x, obs: [{ t, hit: true }] });
          if (boot) boot.mark('nearFrontalStartMs');
        }
      });
      return tracks.some(
        (k) => k.lastHit === t && t - k.start >= o.holdMs && k.obs.filter((w) => w.hit).length / k.obs.length >= o.hitRatio,
      );
    }

    function observe(t, faces, frameW) {
      if (typeof t !== 'number' || !isFinite(t)) throw new TypeError('t が数でない');
      if (lastObs !== null && t - lastObs > o.maxGapMs) tracks = [];
      lastObs = t;
      const js = (Array.isArray(faces) ? faces : []).map((f) => judgeFace(f, frameW, o));
      const any = js.some((j) => j.seen);
      if (js.some((j) => j.near)) lastSeen = t;
      const cands = js.filter((j) => j.looking);
      if (boot && any) {
        boot.mark('firstFaceMs');
        boot.count('faceHits');
        if (js.some((j) => j.near)) boot.mark('firstNearMs');
        if (js.some((j) => j.frontal)) boot.mark('firstFrontalMs');
        if (cands.length) boot.count('nearFrontalHits');
      }

      if (state === 'lit') {
        if (any) lastFace = t;
        if (cands.length) lastLook = t;
        if (inCall) {
          tracks = [];
          return null;
        }
        if (t - lastFace >= o.absentMs) {
          state = 'waiting';
          armed = false;
          tracks = [];
          return 'lower';
        }
        if (!armed && t - lastLook >= o.awayMs) {
          armed = true;
          tracks = [];
        }
        if (!follow(t, cands)) return null;
        lastLookHold = t;
        if (!armed) return null;
        armed = false;
        tracks = [];
        return 'lift';
      }

      if (follow(t, cands)) {
        state = 'lit';
        armed = false;
        lastFace = t;
        lastLook = t;
        lastLookHold = t;
        tracks = [];
        return 'lift';
      }
      return null;
    }

    function setInCall(v, t) {
      inCall = !!v;
      if (!inCall && state === 'lit' && typeof t === 'number') {
        lastFace = t;
        lastLook = t;
        armed = false;
        tracks = [];
      }
    }

    return {
      observe,
      setInCall,
      get state() {
        return state;
      },
      get inCall() {
        return inCall;
      },
      get lastSeen() {
        return lastSeen;
      },
      get lastLookHold() {
        return lastLookHold;
      },
      get armed() {
        return armed;
      },
      options: o,
    };
  }

  function toFaces(result) {
    const ds = result && Array.isArray(result.detections) ? result.detections : [];
    return ds.map((d) => ({
      box: d.boundingBox
        ? { originX: d.boundingBox.originX, width: d.boundingBox.width, height: d.boundingBox.height }
        : { originX: 0, width: 0, height: 0 },
      score: d.categories && d.categories[0] ? d.categories[0].score : 0,
      keypoints: (d.keypoints || []).map((p) => ({ x: p.x, y: p.y })),
    }));
  }

  const EYE_LOOKS = [
    'eyeLookInLeft', 'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeLookDownLeft',
    'eyeLookDownRight',
  ];
  const r3 = (v) => (typeof v === 'number' && isFinite(v) ? Math.round(v * 1000) / 1000 : null);

  function anglesOf(mat) {
    const d = mat && mat.data;
    if (!d || d.length < 16 || (mat.rows !== undefined && mat.rows !== 4) || (mat.columns !== undefined && mat.columns !== 4)) {
      return { yaw: null, pitch: null };
    }
    const R = (i, j) => d[j * 4 + i];
    const deg = 180 / Math.PI;
    const yaw = Math.asin(Math.max(-1, Math.min(1, -R(2, 0)))) * deg;
    const pitch = Math.atan2(R(2, 1), R(2, 2)) * deg;
    return { yaw: isFinite(yaw) ? Math.round(yaw * 10) / 10 : null, pitch: isFinite(pitch) ? Math.round(pitch * 10) / 10 : null };
  }

  function gazeOf(pts, shapes, mat) {
    if (!Array.isArray(pts) || pts.length < 474) return null;
    const X = (i) => (pts[i] && typeof pts[i].x === 'number' ? pts[i].x : NaN);
    const a = X(133) - X(33);
    const b = X(263) - X(362);
    const wa = Math.abs(a);
    const wb = Math.abs(b);
    const big = Math.max(wa, wb);
    if (!(big > 0)) return null;
    const x = (X(33) + X(133) + X(263) + X(362)) / 4;
    if (!isFinite(x)) return null;
    const eyeRatio = Math.min(wa, wb) / big;
    let irisOff = null;
    if (wa > 0 && wb > 0) {
      const v = Math.abs(((X(468) - X(33)) / a + (X(473) - X(362)) / b) / 2 - 0.5);
      if (isFinite(v)) irisOff = v;
    }
    const cats = shapes && Array.isArray(shapes.categories) ? shapes.categories : [];
    const eyeLook = {};
    for (const n of EYE_LOOKS) {
      const c = cats.find((q) => q && q.categoryName === n);
      eyeLook[n] = c ? r3(c.score) : null;
    }
    const { yaw, pitch } = anglesOf(mat);
    return { x, eyeRatio, irisOff, yaw, pitch, eyeLook };
  }

  function attachGaze(faces, res, frameW) {
    const lms = res && Array.isArray(res.faceLandmarks) ? res.faceLandmarks : [];
    const bs = res && Array.isArray(res.faceBlendshapes) ? res.faceBlendshapes : [];
    const ms = res && Array.isArray(res.facialTransformationMatrixes) ? res.facialTransformationMatrixes : [];
    const gs = lms.map((pts, i) => gazeOf(pts, bs[i], ms[i]));
    const xs = faces.map((f) => {
      const w = f.box && typeof f.box.width === 'number' ? f.box.width : 0;
      const ox = f.box && typeof f.box.originX === 'number' ? f.box.originX : null;
      return ox !== null && frameW > 0 ? (ox + w / 2) / frameW : null;
    });
    const pairs = [];
    xs.forEach((fx, i) =>
      gs.forEach((g, j) => {
        if (!g) return;
        const d = fx === null ? 0 : Math.abs(g.x - fx);
        if (d <= LM_MATCH) pairs.push([d, i, j]);
      }),
    );
    pairs.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
    const usedF = new Set();
    const usedG = new Set();
    faces.forEach((f) => {
      f.gaze = null;
    });
    for (const [, i, j] of pairs) {
      if (usedF.has(i) || usedG.has(j)) continue;
      usedF.add(i);
      usedG.add(j);
      faces[i].gaze = gs[j];
    }
    return faces;
  }

  async function sha256Hex(bytes) {
    const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    let s = '';
    for (const b of d) s += b.toString(16).padStart(2, '0');
    return s;
  }

  function fetchFrom(baseUrl) {
    const base = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
    return async (name) => {
      const r = await fetch(base + name, { cache: 'no-cache', credentials: 'omit' });
      if (!r.ok) throw new Error(name + ': HTTP ' + r.status);
      return new Uint8Array(await r.arrayBuffer());
    };
  }

  async function getVerified(getFile, f) {
    const b = await getFile(f.name);
    if (!(b instanceof Uint8Array)) throw new Error(f.name + ': バイトでない');
    if ((await sha256Hex(b)) !== f.sha256) throw new Error(f.name + ' の sha256 が FILES と違う');
    return b;
  }

  const STORE_DB = 'ipad-frame-js';
  const STORE_OS = 'files';
  const STORE_WAIT_MS = 3000;
  const STORE_LATE_MS = 30000;

  function within(p, ms, what) {
    let timer;
    const late = new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error(what + ' が ' + ms + ' ms で終わらない')), ms);
    });
    return Promise.race([p, late]).finally(() => clearTimeout(timer));
  }

  function idbStore(idb, dbName) {
    if (!idb || typeof idb.open !== 'function') return null;
    let opening = null;
    const open = () => {
      if (!opening) {
        opening = new Promise((ok, ng) => {
          const r = idb.open(dbName || STORE_DB, 1);
          r.onupgradeneeded = () => r.result.createObjectStore(STORE_OS);
          r.onsuccess = () => ok(r.result);
          r.onerror = () => ng(r.error || new Error('IndexedDB を開けない'));
          r.onblocked = () => ng(new Error('IndexedDB を開けない（blocked）'));
        });
        opening.catch(() => {
          opening = null;
        });
      }
      return opening;
    };
    return {
      async get(name) {
        const db = await open();
        const v = await new Promise((ok, ng) => {
          const q = db.transaction(STORE_OS, 'readonly').objectStore(STORE_OS).get(name);
          q.onsuccess = () => ok(q.result);
          q.onerror = () => ng(q.error || new Error('IndexedDB から読めない'));
        });
        if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        if (Object.prototype.toString.call(v) === '[object ArrayBuffer]') return new Uint8Array(v);
        return null;
      },
      async put(name, bytes) {
        const db = await open();
        if (!bytes || !bytes.byteLength) throw new Error(name + ': 残すバイトが空');
        await new Promise((ok, ng) => {
          const tx = db.transaction(STORE_OS, 'readwrite');
          tx.oncomplete = () => ok();
          tx.onerror = () => ng(tx.error || new Error('IndexedDB に書けない'));
          tx.onabort = () => ng(tx.error || new Error('IndexedDB に書けない（abort）'));
          tx.objectStore(STORE_OS).put(bytes, name);
        });
      },
    };
  }

  async function loadFiles(opts) {
    const o = opts || {};
    const getFile = o.getFile || fetchFrom(o.baseUrl || BASE_URL);
    let store = o.store;
    if (store === undefined) {
      store = null;
      if (!o.getFile) {
        try {
          store = idbStore(globalThis.indexedDB);
        } catch (e) {
          store = null;
        }
      }
    }
    const waitMs = typeof o.storeWaitMs === 'number' ? o.storeWaitMs : STORE_WAIT_MS;
    const lateMs = typeof o.storeLateMs === 'number' ? o.storeLateMs : STORE_LATE_MS;
    const told = new Set();
    const tell = (kind, name, e) => {
      if (told.has(kind) || !o.onError) return;
      told.add(kind);
      const what = kind === 'get' ? '顔の検知の型を端末の残しから読めない' : '顔の検知の型を端末に残せない';
      try {
        o.onError(new Error(what + '（' + name + ': ' + (e && e.message ? e.message : String(e)) + '）'));
      } catch (x) {
      }
    };
    const files = {};
    const where = {};
    const saves = [];
    const keys = Array.isArray(o.keys) ? o.keys : REQUIRED;
    await Promise.all(
      keys.map(async (k) => {
        const f = FILES[k];
        if (!f) throw new Error(k + ': FILES に無い');
        let late = null;
        if (store) {
          const reading = Promise.resolve().then(() => store.get(f.name));
          try {
            const b = await within(reading, waitMs, '残しの読み');
            if (b instanceof Uint8Array && (await sha256Hex(b)) === f.sha256) {
              files[k] = b;
              where[k] = 'store';
              return;
            }
          } catch (e) {
            tell('get', f.name, e);
            late = reading;
          }
        }
        try {
          files[k] = await getVerified(getFile, f);
        } catch (e) {
          const b = late ? await within(late, lateMs, '残しの読み（待ち直し）').catch(() => null) : null;
          if (!(b instanceof Uint8Array && (await sha256Hex(b)) === f.sha256)) throw e;
          files[k] = b;
          where[k] = 'store';
          return;
        }
        where[k] = 'net';
        if (store) {
          saves.push(
            Promise.resolve()
              .then(() => store.put(f.name, files[k]))
              .then(
                () => 1,
                (e) => {
                  tell('put', f.name, e);
                  return 0;
                },
              ),
          );
        }
      }),
    );
    const kinds = new Set(Object.values(where));
    const from = kinds.size === 1 ? Array.from(kinds)[0] : 'mixed';
    return { files, from, saved: Promise.all(saves).then((a) => a.reduce((x, y) => x + y, 0)) };
  }

  function runVendor(code, exportName) {
    const tail = '\n;return typeof ' + exportName + " === 'undefined' ? undefined : " + exportName + ';';
    try {
      return new Function(code + tail)();
    } catch (e) {
      if (!(e && e.name === 'EvalError')) throw e;
    }
    const doc = globalThis.document;
    if (!doc || !doc.createElement) throw new Error('new Function が止められ、script を差し込む document も無い');
    const slot = '__presenceVendor_' + Math.random().toString(36).slice(2);
    const hand = { done: false, value: undefined, error: undefined };
    const withNonce = doc.querySelector('script[nonce]');
    const s = doc.createElement('script');
    if (withNonce && withNonce.nonce) s.nonce = withNonce.nonce;
    s.textContent =
      '(function(h){try{h.value=(function(){' + code + tail + '\n})();}catch(e){h.error=e;}h.done=true;})(window[' +
      JSON.stringify(slot) + ']);';
    globalThis[slot] = hand;
    try {
      (doc.head || doc.documentElement).appendChild(s);
      s.remove();
    } finally {
      delete globalThis[slot];
    }
    if (!hand.done) throw new Error('new Function も script の差し込みも止められた（CSP）');
    if (hand.error) throw hand.error;
    return hand.value;
  }

  let taskQueue = Promise.resolve();
  function createTask(files, kind, taskOpts) {
    const run = async () => {
      const dec = new TextDecoder();
      const factory = runVendor(dec.decode(files.glue), 'ModuleFactory');
      const Vision = runVendor(dec.decode(files.vision), 'Vision');
      if (typeof factory !== 'function') throw new Error('読み込み役の JS が ModuleFactory を作らない');
      if (!Vision || !Vision[kind]) throw new Error('vision_bundle が ' + kind + ' を作らない');
      let wasmFail;
      const wasmFailed = new Promise((_, rej) => {
        wasmFail = rej;
      });
      const g = globalThis;
      const had = Object.prototype.hasOwnProperty.call(g, 'ModuleFactory');
      const keep = g.ModuleFactory;
      const mine = (m) =>
        factory(
          Object.assign(m || {}, {
            instantiateWasm(imports, ok) {
              WebAssembly.instantiate(files.wasm, imports).then((r) => ok(r.instance), (e) => wasmFail(e));
              return {};
            },
          }),
        );
      g.ModuleFactory = mine;
      try {
        return await Promise.race([
          Vision[kind].createFromOptions({ wasmLoaderPath: '', wasmBinaryPath: 'vision_wasm_internal.wasm' }, taskOpts),
          wasmFailed,
        ]);
      } finally {
        if (g.ModuleFactory === mine) {
          if (had) g.ModuleFactory = keep;
          else delete g.ModuleFactory;
        }
      }
    };
    const p = taskQueue.then(run, run);
    taskQueue = p.catch(() => {});
    return p;
  }

  async function loadDetectorWith(opts) {
    const o = opts || {};
    const got = await loadFiles(o);
    if (o.onFiles) o.onFiles(got.from);
    const det = await createTask(got.files, 'FaceDetector', {
      baseOptions: { modelAssetBuffer: got.files.model, delegate: 'CPU' },
      runningMode: 'IMAGE',
      minDetectionConfidence: o.minScore || DEFAULTS.minScore,
    });
    return { det, files: got.files };
  }

  async function loadDetector(opts) {
    return (await loadDetectorWith(opts)).det;
  }

  async function loadLandmarker(opts) {
    const o = opts || {};
    const base = o.files || {};
    const keys = ['landmarker'].concat(['glue', 'wasm', 'vision'].filter((k) => !(base[k] instanceof Uint8Array)));
    const got = await loadFiles(Object.assign({}, o, { keys, onError: undefined }));
    const files = Object.assign({}, base, got.files);
    const ms = o.minScore || DEFAULTS.minScore;
    return createTask(files, 'FaceLandmarker', {
      baseOptions: { modelAssetBuffer: files.landmarker, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 1,
      outputFaceBlendshapes: false,
      outputFacialTransformationMatrixes: false,
      minFaceDetectionConfidence: ms,
      minFacePresenceConfidence: ms,
    });
  }

  function watchFirstFrame(video, onFirstFrame) {
    if (!video || !onFirstFrame) return;
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(onFirstFrame);
    else if (video.readyState === undefined || video.readyState >= 2) onFirstFrame();
    else video.addEventListener('loadeddata', onFirstFrame, { once: true });
  }

  async function openCamera(onFirstFrame, opts) {
    const md = navigator.mediaDevices;
    const c = { video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 5 } }, audio: false };
    const raw = globalThis.MediaDevices && MediaDevices.prototype.getUserMedia;
    const stream = await (raw ? raw.call(md, c) : md.getUserMedia(c));
    const stopStream = () => {
      for (const t of stream.getTracks()) t.stop();
    };
    if (opts && typeof opts.isCancelled === 'function' && opts.isCancelled()) {
      stopStream();
      throw new Error('camera open cancelled');
    }
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.srcObject = stream;
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
    let stopped = false;
    const cleanup = () => {
      if (stopped) return;
      stopped = true;
      stopStream();
      v.remove();
    };
    let timer = null;
    let unreg = null;
    try {
      document.documentElement.appendChild(v);
      watchFirstFrame(v, onFirstFrame);
      const playMs = opts && Number.isFinite(opts.playTimeoutMs) && opts.playTimeoutMs > 0 ? opts.playTimeoutMs : REVIVE_WAIT_MS;
      await new Promise((resolve, reject) => {
        let done = false;
        const finish = (ok, val) => {
          if (done) return;
          done = true;
          if (timer !== null) clearTimeout(timer);
          if (unreg) unreg();
          ok ? resolve(val) : reject(val);
        };
        timer = setTimeout(() => finish(false, new Error('camera play timeout')), playMs);
        if (opts && typeof opts.onCancel === 'function') {
          unreg = opts.onCancel(() => finish(false, new Error('camera open cancelled')));
        }
        Promise.resolve(v.play()).then(
          () => finish(true),
          (e) => finish(false, e),
        );
      });
    } catch (e) {
      cleanup();
      throw e;
    }
    return {
      video: v,
      stream,
      stop: cleanup,
    };
  }

  const REVIVE_GAP_MS = 10000;
  const REVIVE_MAX_GAP_MS = 120000;
  const REVIVE_TELL = 3;
  const REVIVE_WAIT_MS = 5000;

  function makeTick(p) {
    const { machine, det, canvas, boot } = p;
    const now = p.now || (() => performance.now());
    const stallMs = machine.options.stallMs;
    const g = canvas.getContext('2d');
    let cam = null;
    let v = null;
    let track = null;
    let rvfc = false;
    let frames = 0;
    let seen = 0;
    let handle = null;
    let stopped = false;
    let lastTime = null;
    let staleSince = null;
    let told = false;
    let fixing = null;
    let fails = 0;
    let nextTry = 0;
    let fixTold = false;
    let okFix = null;
    const mo = machine.options;
    let lm = p.landmarker || null;
    let lmSlow = 0;
    let lmTold = false;
    const gaze = [];
    function attach(c) {
      if (rvfc && handle !== null && typeof v.cancelVideoFrameCallback === 'function') v.cancelVideoFrameCallback(handle);
      handle = null;
      cam = c;
      v = c.video;
      const tracks = c.stream && typeof c.stream.getVideoTracks === 'function' ? c.stream.getVideoTracks() : [];
      track = tracks[0] || null;
      rvfc = typeof v.requestVideoFrameCallback === 'function';
      seen = frames;
      lastTime = null;
      if (rvfc) {
        const mine = v;
        const onFrame = () => {
          if (mine !== v) return;
          frames++;
          if (!stopped) handle = mine.requestVideoFrameCallback(onFrame);
        };
        handle = mine.requestVideoFrameCallback(onFrame);
      }
    }
    attach(p.cam);
    const fail = (e) => {
      if (p.onError) p.onError(e);
    };
    const msgOf = (e) => (e && e.message ? e.message : String(e));
    function dropLandmarker(why) {
      const x = lm;
      lm = null;
      lmSlow = 0;
      if (x && typeof x.close === 'function') {
        try {
          x.close();
        } catch (e) {
        }
      }
      if (!lmTold) {
        lmTold = true;
        fail(new Error('目線の判定（段 2）を使えない（' + why + '）。横向きの数（turn）だけで判定する'));
      }
    }
    function setLandmarker(x) {
      if (stopped || !x || typeof x.detect !== 'function') return false;
      lm = x;
      lmSlow = 0;
      return true;
    }
    const noteFix = (f, ok, e) => {
      if (!p.onRevive) return;
      try {
        p.onRevive(ok ? { why: f.why, did: f.did, ok } : { why: f.why, did: f.did, ok, error: msgOf(e) });
      } catch (x) {
        fail(x);
      }
    };
    const fixOk = (f) => {
      fixing = null;
      okFix = { at: now(), f };
      noteFix(f, true);
    };
    const fixFailed = (f, e) => {
      fixing = null;
      countFail(f, e);
    };
    const countFail = (f, e) => {
      fails++;
      nextTry = now() + Math.min(REVIVE_GAP_MS * 2 ** (fails - 1), REVIVE_MAX_GAP_MS);
      noteFix(f, false, e);
      if (fails >= REVIVE_TELL && !fixTold) {
        fixTold = true;
        fail(new Error('カメラを動かし直せない（' + f.did + '・' + fails + ' 回続けて・' + msgOf(e) + '）'));
      }
    };
    const stuck = () => (track && track.readyState === 'ended' ? 'track ended' : v.paused === true ? 'video paused' : '');
    const expire = (t) => {
      if (!fixing || t - fixing.at < REVIVE_WAIT_MS) return false;
      const f = fixing;
      fixFailed(f, new Error(f.done ? f.did + ' の後 ' + REVIVE_WAIT_MS + ' ms 新しいコマが来ない' : f.did + ' が ' + REVIVE_WAIT_MS + ' ms で終わらない'));
      return true;
    };
    function revive(why) {
      if (stopped) return 'stopped';
      const t = now();
      if (fixing && !expire(t)) return 'busy';
      const ended = !!track && track.readyState === 'ended';
      if (!ended && v.paused !== true) return 'ok';
      if (ended && machine.inCall) return 'call';
      if (okFix) {
        const since = staleSince !== null ? staleSince : t;
        if (since - okFix.at < REVIVE_GAP_MS) {
          countFail(okFix.f, new Error('動かし直した後 ' + Math.round((since - okFix.at) / 1000) + ' 秒でまた止まった'));
        }
        okFix = null;
      }
      if (why !== 'wait' && t < nextTry) return 'later';
      const f = { at: t, did: ended ? 'reopen' : 'play', why };
      fixing = f;
      let work;
      try {
        if (ended) {
          if (!p.reopen) throw new Error('取り直す口が無い');
          work = Promise.resolve(p.reopen()).then((c) => {
            if (fixing !== f || stopped) {
              if (c && c.stop) c.stop();
              return;
            }
            const old = cam;
            attach(c);
            try {
              if (old && old.stop) old.stop();
            } catch (e) {
              fail(e);
            }
            if (p.onCamera) p.onCamera(c);
          });
        } else work = Promise.resolve(v.play());
      } catch (e) {
        work = Promise.reject(e);
      }
      work.then(
        () => {
          if (fixing !== f) return;
          const still = stuck();
          if (still) fixFailed(f, new Error(f.did + ' の後も ' + still));
          else f.done = true;
        },
        (e) => {
          if (fixing === f) fixFailed(f, e);
        },
      );
      return f.did;
    }
    const stall = (on) => {
      if (!p.onStall) return;
      try {
        p.onStall(on);
      } catch (e) {
        fail(e);
      }
    };
    const fresh = () => {
      let f = true;
      if (rvfc) f = frames !== seen;
      else if (typeof v.currentTime === 'number') f = v.currentTime !== lastTime;
      seen = frames;
      lastTime = v.currentTime;
      if (v.paused === true) return false;
      if (track && (track.readyState !== 'live' || track.muted)) return false;
      return f;
    };
    function tick() {
      if (stopped) return;
      if (machine.inCall) return null;
      const t = now();
      let faces = [];
      let w = canvas.width || 320;
      let nearNow = false;
      let lmMs = null;
      const vw = v.videoWidth || v.width;
      const vh = v.videoHeight || v.height;
      const ok = fresh() && vw > 0 && vh > 0 && !(typeof v.readyState === 'number' && v.readyState < 2);
      if (ok) {
        staleSince = null;
        if (told) {
          told = false;
          stall(false);
        }
        if (fixing) fixOk(fixing);
        else if (!okFix || t - okFix.at >= REVIVE_GAP_MS) {
          okFix = null;
          fails = 0;
          nextTry = 0;
          fixTold = false;
        }
        try {
          const k = 320 / Math.max(vw, vh);
          const cw = Math.round(vw * k);
          const ch = Math.round(vh * k);
          if (canvas.width !== cw) canvas.width = cw;
          if (canvas.height !== ch) canvas.height = ch;
          g.drawImage(v, 0, 0, cw, ch);
          if (boot) boot.count('detections');
          faces = toFaces(det.detect(canvas));
          w = cw;
          nearNow = faces.some((f) => judgeFace(f, w, mo).near);
          if (lm && nearNow) {
            const t1 = now();
            let res = null;
            try {
              res = lm.detect(canvas);
            } catch (e) {
              dropLandmarker('例外: ' + msgOf(e));
            }
            if (res) {
              lmMs = now() - t1;
              attachGaze(faces, res, w);
              lmSlow = lmMs > LM_SLOW_MS ? lmSlow + 1 : 0;
              if (lmSlow >= LM_SLOW_MAX) dropLandmarker('1 回 ' + LM_SLOW_MS + 'ms 超が ' + LM_SLOW_MAX + ' 回続いた');
            }
          }
        } catch (e) {
          fail(e);
        }
      } else {
        expire(t);
        if (staleSince === null) staleSince = t;
        if (!told && t - staleSince >= stallMs) {
          told = true;
          const why = [track ? 'track ' + track.readyState + (track.muted ? '・muted' : '') : '', v.paused === true ? 'video paused' : '']
            .filter(Boolean).join('・');
          fail(new Error('カメラの新しいコマが ' + Math.round((t - staleSince) / 1000) + ' 秒来ない' + (why ? '（' + why + '）' : '')));
          stall(true);
        }
        if (t - staleSince >= stallMs) revive('stall');
      }
      let ev = null;
      try {
        ev = machine.observe(t, faces, w);
        if (ev === 'lift' && p.onLift) p.onLift();
        if (ev === 'lower' && p.onLower) p.onLower();
      } catch (e) {
        fail(e);
      }
      try {
        if (p.onSeen && machine.lastSeen === t) p.onSeen();
      } catch (e) {
        fail(e);
      }
      try {
        if (p.onLook && machine.lastLookHold === t) p.onLook();
      } catch (e) {
        fail(e);
      }
      if (nearNow) {
        const js = faces.map((f) => judgeFace(f, w, mo));
        let i = js.findIndex((j) => j.looking);
        if (i < 0) i = js.reduce((b, j, k) => (j.near && (b < 0 || j.ratio > js[b].ratio) ? k : b), -1);
        if (i >= 0) {
          const j = js[i];
          const gz = faces[i].gaze || null;
          gaze.push({
            t: Math.round(t), near: j.near, looking: j.looking, mode: j.mode, eyeRatio: r3(j.eyeRatio), irisOff: r3(j.irisOff),
            turn: r3(j.turn), yaw: gz ? gz.yaw : null, pitch: gz ? gz.pitch : null, eyeLook: gz ? gz.eyeLook : null,
            ms: lmMs === null ? null : Math.round(lmMs),
          });
          if (gaze.length > GAZE_MAX) gaze.splice(0, gaze.length - GAZE_MAX);
        }
      }
      return ev;
    }
    return {
      tick,
      revive,
      setLandmarker,
      dropLandmarker,
      stop() {
        stopped = true;
        fixing = null;
        if (rvfc && handle !== null && typeof v.cancelVideoFrameCallback === 'function') v.cancelVideoFrameCallback(handle);
      },
      get cam() {
        return cam;
      },
      get landmarker() {
        return lm;
      },
      gaze,
    };
  }

  async function start(opts) {
    const o = opts || {};
    const boot = o.boot;
    if (o.camera) watchFirstFrame(o.camera.video, o.onFirstFrame);
    const machine = createMachine(o.options, boot);
    const own = !o.detector;
    let det = o.detector;
    let files = null;
    if (!det) {
      const got = await loadDetectorWith({
        getFile: o.getFile,
        baseUrl: o.baseUrl,
        store: o.store,
        minScore: machine.options.minScore,
        onError: o.onError,
        onFiles: o.onFiles,
      });
      det = got.det;
      files = got.files;
    }
    if (boot) boot.mark('detectorReadyMs');
    let cam;
    try {
      cam = o.camera || (await openCamera(o.onFirstFrame));
    } catch (e) {
      if (own && det.close) det.close();
      throw e;
    }
    const canvas = document.createElement('canvas');
    const step = makeTick({
      machine, cam, det, canvas, boot, onLift: o.onLift, onLower: o.onLower, onSeen: o.onSeen, onLook: o.onLook, onError: o.onError,
      onStall: o.onStall, reopen: o.reopen || (o.camera ? undefined : () => openCamera()), onCamera: o.onCamera, onRevive: o.onRevive,
      landmarker: o.landmarker || null,
    });
    let stopped = false;
    const make = o.landmarker
      ? null
      : o.loadLandmarker ||
        (own
          ? () => loadLandmarker({ files, getFile: o.getFile, baseUrl: o.baseUrl, store: o.store, minScore: machine.options.minScore })
          : null);
    const lmState = make
      ? Promise.resolve()
          .then(make)
          .then((x) => {
            if (stopped) {
              if (x && typeof x.close === 'function') x.close();
              return 'stopped';
            }
            if (!step.setLandmarker(x)) {
              if (x && typeof x.close === 'function') x.close();
              throw new Error('detect の無い物が返った');
            }
            return 'on';
          })
          .catch((e) => {
            if (stopped) return 'stopped';
            step.dropLandmarker('作れない: ' + (e && e.message ? e.message : String(e)));
            return 'off';
          })
      : Promise.resolve(o.landmarker ? 'on' : 'none');
    const timer = setInterval(step.tick, 500);
    return {
      machine,
      setInCall: (v) => machine.setInCall(v, performance.now()),
      revive: (why) => step.revive(why),
      gaze: step.gaze,
      landmarker: lmState,
      stop() {
        stopped = true;
        clearInterval(timer);
        const x = step.landmarker;
        step.stop();
        step.cam.stop();
        if (own && det.close) det.close();
        if (x && x !== o.landmarker && typeof x.close === 'function') x.close();
      },
    };
  }

  return {
    DEFAULTS, BASE_URL, FILES, REQUIRED, judgeFace, createMachine, toFaces, gazeOf, attachGaze, sha256Hex, fetchFrom, idbStore, loadFiles,
    runVendor, loadDetector, loadLandmarker, openCamera, makeTick, start,
  };
})();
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
const Listen = (() => {
  'use strict';

  const LOG = '[role="log"][aria-label="チャットメッセージ"]';
  const USER = '[data-message-role="user"]';
  const DEFAULTS = Object.freeze({
    settleMs: 800,
    sameMs: 60000,
  });

  const SELF = /^\s*自分\s*:\s*/;
  const LEAD = /^[\p{P}\p{S}]+/u;
  const TERMINAL = /^[。.!?]/;
  const WHAT = /これ[\p{P}\p{S}]*(?:何|なに)/gu;
  const NOT_AFTER_WHAT = Object.freeze(['回', '時', '度', 'でも']);
  const LOOK = /(?:見て|みて)[ーっ]*/g;
  const LOOK_NEXT = Object.freeze([
    ['よ', ['か', 'く']], ['ね', ['え']], ['ごらん', []], ['ほら', []], ['ちょうだい', []], ['くれ', ['た', 'て', 'なかっ']],
    ['くだ', ['さっ', 'さいまし']], ['下さ', ['っ', 'いまし']], ['ほし', ['かっ', 'くな']], ['欲し', ['かっ', 'くな']], ['見て', []],
    ['みて', []], ['これ', ['から']], ['この', []], ['こっち', []],
    ['早く', []], ['はやく', []],
  ].map(([w, not]) => Object.freeze({ w, not: Object.freeze(not) })));

  function against(tail, nots) {
    if (nots.some((f) => tail.startsWith(f))) return 'no';
    if (nots.some((f) => f.length > tail.length && f.startsWith(tail))) return 'maybe';
    return 'ok';
  }

  function clean(text) {
    return String(text == null ? '' : text).normalize('NFKC').replace(SELF, '').replace(/\s+/g, '');
  }

  function judge(text, settled) {
    const s = clean(text);
    let wait = false;
    for (const m of s.matchAll(WHAT)) {
      const i = m.index;
      if (s.slice(Math.max(0, i - 2), i) === 'あれ') continue;
      const rest = s.slice(i + m[0].length);
      const a = against(rest, NOT_AFTER_WHAT);
      if (a === 'no') continue;
      if (a === 'maybe' && !settled) {
        wait = true;
        continue;
      }
      return { kind: 'hit', word: 'これ何' };
    }
    for (const m of s.matchAll(LOOK)) {
      const i = m.index;
      const prev = s[i - 1];
      if (prev === 'て' || prev === 'で') continue;
      const rest = s.slice(i + m[0].length);
      if (TERMINAL.test(rest)) return { kind: 'hit', word: '見て' };
      const body = rest.replace(LEAD, '');
      if (body === '') {
        if (settled) return { kind: 'hit', word: '見て' };
        wait = true;
        continue;
      }
      const next = LOOK_NEXT.find((n) => body.startsWith(n.w));
      if (!next) continue;
      const a = against(body.slice(next.w.length), next.not);
      if (a === 'no') continue;
      if (a === 'maybe' && !settled) {
        wait = true;
        continue;
      }
      return { kind: 'hit', word: '見て' };
    }
    return { kind: wait ? 'wait' : 'no', word: null };
  }

  function createMachine(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const known = new WeakSet();
    const old = new WeakSet();
    const state = new WeakMap();
    let pending = null;
    let last = null;
    const queued = [];

    function reset(keys) {
      for (const k of keys) {
        known.add(k);
        old.add(k);
      }
      pending = null;
    }

    function finish(key, t, st, j) {
      st.done = true;
      if (pending === key) pending = null;
      const flat = clean(st.text);
      if (last && last.key !== key && !last.alive && last.flat === flat && t - last.t <= o.sameMs) {
        last.key = key;
        last.alive = true;
        return null;
      }
      last = { key, flat, t, alive: true };
      return Object.defineProperty({ word: j.word, text: st.text, t }, 'key', { value: key });
    }

    function update(t, keys, textOf, skip) {
      const all = Array.from(keys);
      const list = typeof skip === 'function' ? all.filter((k) => !skip(k)) : all;
      if (last) {
        last.alive = all.includes(last.key);
        if (last.alive) {
          last.flat = clean(textOf(last.key));
          last.t = t;
        }
      }
      const fresh = all.filter((k) => !known.has(k));
      for (const k of fresh) known.add(k);
      if (fresh.length >= 2) for (const k of fresh) old.add(k);
      const key = list.length ? list[list.length - 1] : null;
      let ended = null;
      if (pending && pending !== key) {
        const pk = pending;
        const pst = state.get(pk);
        pending = null;
        if (pst && !pst.done && list.includes(pk)) {
          pst.text = String(textOf(pk) == null ? '' : textOf(pk));
          const j = judge(pst.text, true);
          if (j.kind === 'hit') ended = finish(pk, t, pst, j);
        }
      }
      const hit = latest(t, key, textOf);
      if (ended && hit) queued.push(hit);
      return ended || hit;
    }

    function latest(t, key, textOf) {
      if (key === null || old.has(key)) return null;
      let st = state.get(key);
      if (!st) {
        st = { text: null, since: t, done: false };
        state.set(key, st);
      }
      if (st.done) return null;
      const text = String(textOf(key) == null ? '' : textOf(key));
      if (text === st.text) return null;
      st.text = text;
      st.since = t;
      const j = judge(text, false);
      if (j.kind === 'hit') return finish(key, t, st, j);
      pending = j.kind === 'wait' ? key : null;
      return null;
    }

    function poll(t) {
      if (queued.length) return queued.shift();
      if (!pending) return null;
      const st = state.get(pending);
      if (!st || st.done || t - st.since < o.settleMs) return null;
      const key = pending;
      pending = null;
      const j = judge(st.text, true);
      return j.kind === 'hit' ? finish(key, t, st, j) : null;
    }

    return {
      options: o,
      reset,
      update,
      poll,
      get dueAt() {
        if (queued.length) return queued[0].t;
        const st = pending && state.get(pending);
        return st ? st.since + o.settleMs : null;
      },
    };
  }

  const withPhoto = (el) => !!(el && typeof el.querySelector === 'function' && el.querySelector('img'));

  function start(opts) {
    const o = opts || {};
    const doc = o.doc || document;
    const now = o.now || (() => performance.now());
    const machine = createMachine(o.options);
    const users = (log) => (log ? Array.from(log.querySelectorAll(USER)) : []);
    const textOf = (el) => el.textContent || '';
    let timer = null;
    let stopped = false;

    const emit = (hit) => {
      if (!hit || !o.onHit) return;
      try {
        o.onHit(hit);
      } catch (e) {
        if (o.onError) o.onError(e);
      }
    };
    const arm = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      const at = machine.dueAt;
      if (stopped || at === null) return;
      timer = setTimeout(() => {
        timer = null;
        if (stopped) return;
        emit(machine.poll(now()));
        arm();
      }, Math.max(0, at - now()));
    };
    const scan = () => {
      if (stopped) return;
      emit(machine.update(now(), users(doc.querySelector(LOG)), textOf, withPhoto));
      arm();
    };

    machine.reset(users(doc.querySelector(LOG)));
    const mo = new MutationObserver(scan);
    mo.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
    return {
      machine,
      stop() {
        stopped = true;
        mo.disconnect();
        if (timer !== null) clearTimeout(timer);
        timer = null;
      },
    };
  }

  return { LOG, USER, DEFAULTS, clean, judge, withPhoto, createMachine, start };
})();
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
const Chime = (() => {
  'use strict';

  const NOTES = Object.freeze([
    Object.freeze({ freq: 1318.51, at: 0, dur: 0.18 }),
    Object.freeze({ freq: 1046.5, at: 0.15, dur: 0.6 }),
  ]);
  const DEFAULTS = Object.freeze({ volume: 0.25, resumeMs: 1000 });

  let ctx = null;

  const msg = (e) => (e && e.message ? e.message : String(e));

  function within(p, ms) {
    let id = null;
    const late = new Promise((r) => {
      id = setTimeout(r, ms);
    });
    return Promise.race([Promise.resolve(p).finally(() => clearTimeout(id)), late]);
  }

  async function play(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const AC = o.AudioContext || globalThis.AudioContext || globalThis.webkitAudioContext;
    if (typeof AC !== 'function') return { ok: false, why: 'no-audio', notes: 0 };
    try {
      if (!ctx || ctx.state === 'closed' || (o.AudioContext && !(ctx instanceof o.AudioContext))) ctx = new AC();
      if (ctx.state !== 'running' && typeof ctx.resume === 'function') {
        try {
          await within(ctx.resume(), o.resumeMs);
        } catch (e) {
        }
      }
      if (ctx.state !== 'running') return { ok: false, why: String(ctx.state || 'not-running'), notes: 0 };
      const t0 = ctx.currentTime + 0.02;
      for (const n of NOTES) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(n.freq, t0 + n.at);
        gain.gain.setValueAtTime(0.0001, t0 + n.at);
        gain.gain.exponentialRampToValueAtTime(o.volume, t0 + n.at + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.at + n.dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0 + n.at);
        osc.stop(t0 + n.at + n.dur + 0.05);
      }
      return { ok: true, why: 'played', notes: NOTES.length };
    } catch (e) {
      return { ok: false, why: 'error', error: msg(e), notes: 0 };
    }
  }

  return { NOTES, DEFAULTS, play };
})();
const Overlay = (() => {
  'use strict';

  const ID = 'ipad-frame-photo';
  const DEFAULTS = Object.freeze({ ms: 2000, loadMs: 1000 });
  const STYLE = [
    ['position', 'fixed'],
    ['left', '50%'],
    ['top', '45%'],
    ['transform', 'translate(-50%, -50%)'],
    ['max-width', '80vw'],
    ['max-height', '70vh'],
    ['margin', '0'],
    ['padding', '0'],
    ['border', '6px solid #fff'],
    ['border-radius', '12px'],
    ['box-shadow', '0 4px 24px rgba(0, 0, 0, 0.5)'],
    ['background', '#000'],
    ['z-index', '2147483646'],
    ['pointer-events', 'none'],
    ['visibility', 'visible'],
    ['opacity', '1'],
  ];

  let current = null;

  function clear(urlApi, clearT) {
    const c = current;
    if (!c) return;
    current = null;
    if (c.timer !== null) clearT(c.timer);
    if (c.cap !== null) clearT(c.cap);
    c.img.removeAttribute('src');
    c.img.remove();
    try {
      urlApi.revokeObjectURL(c.url);
    } catch (e) {
    }
    c.done();
  }

  function show(blob, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const doc = o.doc || globalThis.document;
    const urlApi = o.URL || globalThis.URL;
    const setT = o.setTimeout || setTimeout;
    const clearT = o.clearTimeout || clearTimeout;
    if (!blob) return { shown: false, why: 'no-photo', hidden: Promise.resolve() };
    if (!doc || !doc.documentElement || typeof doc.createElement !== 'function') {
      return { shown: false, why: 'no-document', hidden: Promise.resolve() };
    }
    if (!urlApi || typeof urlApi.createObjectURL !== 'function') return { shown: false, why: 'no-url', hidden: Promise.resolve() };
    clear(urlApi, clearT);
    const img = doc.createElement('img');
    img.id = ID;
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    for (const [k, v] of STYLE) img.style.setProperty(k, v, 'important');
    const url = urlApi.createObjectURL(blob);
    img.src = url;
    let done;
    const hidden = new Promise((r) => {
      done = r;
    });
    const c = { img, url, timer: null, cap: null, done };
    current = c;
    doc.documentElement.appendChild(img);
    let armed = false;
    const arm = () => {
      if (armed || current !== c) return;
      armed = true;
      if (c.cap !== null) clearT(c.cap);
      c.cap = null;
      c.timer = setT(() => {
        c.timer = null;
        if (current === c) clear(urlApi, clearT);
      }, o.ms);
    };
    if (typeof img.decode === 'function') {
      c.cap = setT(arm, o.loadMs);
      img.decode().then(arm, arm);
    } else arm();
    return { shown: true, why: 'shown', hidden };
  }

  return { ID, DEFAULTS, show };
})();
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
const Remind = (() => {
  'use strict';
  const LOG = '[role="log"][aria-label="チャットメッセージ"]';
  const BUBBLE = '[data-message-id][data-message-role]';
  const KEY = 'ipad-frame-js:remind';
  const DEFAULTS = Object.freeze({
    cue: 'お話の時間',
    graceMs: 60000,
    replyMs: 60000,
    settleMs: 30000,
    keep: 200,
    saveMs: 10000,
  });

  const clean = (text) => String(text == null ? '' : text).normalize('NFKC').replace(/\s+/g, '');
  const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null);

  function createMachine(opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const cue = clean(o.cue);
    const store = o.store || null;
    const seen = [];
    const seenSet = new Set();
    const open = new Map();
    let cand = null;
    let userAt = null;
    let lastAt = null;
    let based = false;
    let needBase = true;
    let dirty = false;
    let savedAt = null;

    function see(id) {
      if (seenSet.has(id)) return;
      seenSet.add(id);
      seen.push(id);
      dirty = true;
      while (seen.length > o.keep) seenSet.delete(seen.shift());
    }

    if (store) {
      try {
        const s = JSON.parse(store.load() || 'null');
        if (s && Array.isArray(s.ids)) {
          for (const id of s.ids) if (typeof id === 'string' && id) see(id);
          userAt = num(s.userAt);
          lastAt = num(s.at);
          if (s.cand && typeof s.cand.id === 'string' && s.cand.id && num(s.cand.at) !== null) cand = { id: s.cand.id, at: s.cand.at };
          based = true;
          needBase = false;
        }
      } catch (e) {
      }
      dirty = false;
    }

    const textOf = (b) => (typeof b.text === 'function' ? b.text() : b.text);

    function judge(items, anchor, wall) {
      for (let i = 0; i < items.length; i++) {
        const b = items[i];
        if (seenSet.has(b.id) || (cand && cand.id === b.id)) continue;
        if (i < anchor && !open.has(b.id)) {
          see(b.id);
          continue;
        }
        if (b.role === 'user') {
          see(b.id);
          userAt = wall;
          continue;
        }
        if (b.role !== 'assistant') {
          see(b.id);
          continue;
        }
        const first = open.has(b.id) ? open.get(b.id) : wall;
        if (userAt !== null && first >= userAt && first - userAt <= o.replyMs) {
          open.delete(b.id);
          see(b.id);
        } else if (clean(textOf(b)).includes(cue)) {
          open.delete(b.id);
          if (cand) see(cand.id);
          cand = { id: b.id, at: wall };
          dirty = true;
        } else if (wall - first >= o.settleMs) {
          open.delete(b.id);
          see(b.id);
        } else {
          open.set(b.id, first);
        }
      }
    }

    function scan(wall, list) {
      if (num(wall) === null) return keys();
      const items = (Array.isArray(list) ? list : []).filter((b) => b && typeof b.id === 'string' && b.id !== '');
      if (items.length) {
        if (lastAt !== null && wall - lastAt > o.graceMs) needBase = true;
        lastAt = wall;
        let anchor = -1;
        for (let i = 0; i < items.length; i++) if (seenSet.has(items[i].id)) anchor = i;
        if (needBase || anchor < 0) {
          for (const b of items) if (!(cand && cand.id === b.id)) see(b.id);
          open.clear();
          userAt = wall;
          based = true;
          needBase = false;
          dirty = true;
        } else {
          judge(items, anchor, wall);
        }
      }
      if (cand && !(wall - cand.at < o.graceMs)) {
        see(cand.id);
        cand = null;
      }
      if (store && based && (dirty || savedAt === null || wall - savedAt >= o.saveMs)) {
        try {
          store.save(JSON.stringify({ ids: seen, userAt, at: lastAt, cand }));
          dirty = false;
          savedAt = wall;
        } catch (e) {
        }
      }
      return keys();
    }

    function keys() {
      return cand ? ['remind ' + cand.id] : [];
    }

    return { scan };
  }

  function create(doc, g, opts) {
    let s = null;
    try {
      s = (g && g.sessionStorage) || null;
    } catch (e) {
      s = null;
    }
    const store = s ? { load: () => s.getItem(KEY), save: (v) => s.setItem(KEY, v) } : null;
    const o = opts || {};
    let m = null;
    let lastErr = null;
    const fail = (e) => {
      const t = String((e && e.message) || e);
      if (t !== lastErr && typeof o.onError === 'function') o.onError(e);
      lastErr = t;
      return [];
    };
    try {
      m = createMachine(Object.assign({}, o, { store }));
    } catch (e) {
      fail(e);
    }
    return {
      scan(wall) {
        if (!m) return [];
        try {
          const log = doc && typeof doc.querySelector === 'function' ? doc.querySelector(LOG) : null;
          const list = log
            ? Array.from(log.querySelectorAll(BUBBLE), (el) => ({
              id: el.getAttribute('data-message-id'),
              role: el.getAttribute('data-message-role'),
              text: () => el.textContent,
            }))
            : [];
          return m.scan(wall, list);
        } catch (e) {
          return fail(e);
        }
      },
    };
  }

  return { LOG, BUBBLE, clean, createMachine, create };
})();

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
const FRAME_CSS = "html[data-ipad-frame-lock][data-ipad-frame-call] {\n  -webkit-touch-callout: none !important;\n  -webkit-user-select: none !important;\n  user-select: none !important;\n  touch-action: none !important;\n}\nhtml[data-ipad-frame-call] body *:not([data-ipad-frame-surface]):not([data-ipad-frame-surface] *) {\n  visibility: hidden !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-up] {\n  transform: none !important;\n  translate: none !important;\n  scale: none !important;\n  rotate: none !important;\n  perspective: none !important;\n  transform-style: flat !important;\n  offset-path: none !important;\n  content-visibility: visible !important;\n  filter: none !important;\n  -webkit-backdrop-filter: none !important;\n  backdrop-filter: none !important;\n  contain: none !important;\n  container-type: normal !important;\n  will-change: auto !important;\n  clip-path: none !important;\n  -webkit-mask: none !important;\n  mask: none !important;\n  opacity: 1 !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] {\n  position: fixed !important;\n  inset: 0 !important;\n  width: auto !important;\n  height: auto !important;\n  min-width: 0 !important;\n  min-height: 0 !important;\n  max-width: none !important;\n  max-height: none !important;\n  margin: 0 !important;\n  border-radius: 0 !important;\n  transform: none !important;\n  translate: none !important;\n  scale: none !important;\n  rotate: none !important;\n  opacity: 1 !important;\n  visibility: visible !important;\n  z-index: 2147483646 !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] :is(button, [role=\"button\"]):not([data-ipad-frame-allow]),\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] [role=\"status\"] {\n  visibility: hidden !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] [data-testid=\"voice-video-controls\"] {\n  opacity: 1 !important;\n  visibility: visible !important;\n  pointer-events: auto !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-allow] {\n  visibility: visible !important;\n  pointer-events: auto !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] [data-testid=\"voice-video-controls\"] > [role=\"group\"] {\n  width: auto !important;\n  max-width: none !important;\n  height: auto !important;\n  max-height: none !important;\n  gap: 8px !important;\n  padding: 8px !important;\n  border-radius: 9999px !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] [data-testid=\"voice-video-controls\"] :is(button, [role=\"button\"], [data-ipad-frame-allow]) {\n  width: 64px !important;\n  height: 64px !important;\n  min-width: 64px !important;\n  min-height: 64px !important;\n  max-width: none !important;\n  max-height: none !important;\n  flex: 0 0 64px !important;\n  padding: 0 !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] [data-testid=\"voice-video-controls\"] :is(button, [role=\"button\"], [data-ipad-frame-allow]) > span {\n  width: 40px !important;\n  height: 40px !important;\n  min-width: 40px !important;\n  min-height: 40px !important;\n  margin: 4px !important;\n  flex: 0 0 40px !important;\n}\nhtml[data-ipad-frame-call] [data-ipad-frame-surface] [data-testid=\"voice-video-controls\"] :is(button, [role=\"button\"], [data-ipad-frame-allow]) svg {\n  width: 100% !important;\n  height: 100% !important;\n}\n";
document.documentElement.dataset.frame = String(frame.version);
Lifecycle.start(frame, { css: FRAME_CSS });
