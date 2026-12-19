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
