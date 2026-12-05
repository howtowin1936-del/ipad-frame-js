const Presence = (() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    nearWidth: 0.15,
    frontal: 0.45,
    minScore: 0.5,
    holdMs: 500,
    hitRatio: 0.75,
    graceMs: 1250,
    maxGapMs: 1500,
    moveMax: 0.2,
    absentMs: 60000,
    awayMs: 3000,
    stallMs: 10000,
  });

  const BASE_URL = 'https://howtowin1936-del.github.io/ipad-frame-js/';
  const FILES = Object.freeze({
    glue: Object.freeze({ name: 'mediapipe/vision_wasm_internal.js.txt', sha256: '2aa5fd3fdd3d8208cd7587df0bb19fb6925c4ea16a76dd025aedc1f64d6a6309' }),
    wasm: Object.freeze({ name: 'mediapipe/vision_wasm_internal.wasm', sha256: '225bc06c0f51a9cf31fea0e9e0b0243e9e01fb5ef332cc1a7fa6656dbdfdaabf' }),
    vision: Object.freeze({ name: 'mediapipe/vision_bundle.js.txt', sha256: '9c2d4373d0f50dfcc91b07b6a884a74c42e163e067757b40fcf24b0edf800f3d' }),
    model: Object.freeze({ name: 'mediapipe/blaze_face_short_range.tflite', sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f' }),
  });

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
    return { seen, near: seen && ratio >= o.nearWidth, frontal: seen && turn >= o.frontal, ratio, turn, score, x };
  }

  function createMachine(opts, boot) {
    const o = Object.freeze(Object.assign({}, DEFAULTS, opts || {}));
    let state = 'waiting';
    let inCall = false;
    let tracks = [];
    let lastObs = null;
    let lowerDue = false;
    let lastFace = null;
    let awayFrom = null;
    let lastSeen = null;

    function observe(t, faces, frameW) {
      if (typeof t !== 'number' || !isFinite(t)) throw new TypeError('t が数でない');
      const gap = lastObs !== null && t - lastObs > o.maxGapMs;
      if (gap) tracks = [];
      lastObs = t;
      const js = (Array.isArray(faces) ? faces : []).map((f) => judgeFace(f, frameW, o));
      const any = js.some((j) => j.seen);
      if (js.some((j) => j.near)) lastSeen = t;
      const cands = js.filter((j) => j.near && j.frontal);
      if (boot && any) {
        boot.mark('firstFaceMs');
        boot.count('faceHits');
        if (js.some((j) => j.near)) boot.mark('firstNearMs');
        if (js.some((j) => j.frontal)) boot.mark('firstFrontalMs');
        if (cands.length) boot.count('nearFrontalHits');
      }

      if (lowerDue) {
        if (any) lastFace = t;
        if (!inCall && t - lastFace >= o.absentMs) {
          state = 'waiting';
          lowerDue = false;
          awayFrom = null;
          tracks = [];
          return 'lower';
        }
      }
      if (state === 'lit') {
        if (awayFrom !== null && !inCall) {
          if (cands.length || !Array.isArray(faces) || gap) awayFrom = t;
          else if (t - awayFrom >= o.awayMs) {
            state = 'waiting';
            awayFrom = null;
            tracks = [];
          }
        }
        return null;
      }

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
      const ready = tracks.some(
        (k) => k.lastHit === t && t - k.start >= o.holdMs && k.obs.filter((w) => w.hit).length / k.obs.length >= o.hitRatio,
      );
      if (ready) {
        state = 'lit';
        lowerDue = true;
        lastFace = t;
        awayFrom = null;
        tracks = [];
        return 'lift';
      }
      return null;
    }

    function setInCall(v, t) {
      const was = inCall;
      inCall = !!v;
      if (!inCall && lowerDue && typeof t === 'number') lastFace = t;
      const at = typeof t === 'number' && isFinite(t) ? t : null;
      if (!inCall && state === 'lit') awayFrom = at;
      else if (!inCall && was && state === 'waiting' && at !== null) {
        state = 'lit';
        tracks = [];
        awayFrom = at;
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
    await Promise.all(
      Object.keys(FILES).map(async (k) => {
        const f = FILES[k];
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

  async function loadDetector(opts) {
    const o = opts || {};
    const got = await loadFiles(o);
    if (o.onFiles) o.onFiles(got.from);
    const { glue, wasm, vision, model } = got.files;
    const dec = new TextDecoder();
    const factory = runVendor(dec.decode(glue), 'ModuleFactory');
    const Vision = runVendor(dec.decode(vision), 'Vision');
    if (typeof factory !== 'function') throw new Error('読み込み役の JS が ModuleFactory を作らない');
    if (!Vision || !Vision.FaceDetector) throw new Error('vision_bundle が FaceDetector を作らない');
    let wasmFail;
    const wasmFailed = new Promise((_, rej) => {
      wasmFail = rej;
    });
    globalThis.ModuleFactory = (m) =>
      factory(
        Object.assign(m || {}, {
          instantiateWasm(imports, ok) {
            WebAssembly.instantiate(wasm, imports).then((r) => ok(r.instance), (e) => wasmFail(e));
            return {};
          },
        }),
      );
    try {
      return await Promise.race([
        Vision.FaceDetector.createFromOptions(
          { wasmLoaderPath: '', wasmBinaryPath: 'vision_wasm_internal.wasm' },
          {
            baseOptions: { modelAssetBuffer: model, delegate: 'CPU' },
            runningMode: 'IMAGE',
            minDetectionConfidence: o.minScore || DEFAULTS.minScore,
          },
        ),
        wasmFailed,
      ]);
    } finally {
      delete globalThis.ModuleFactory;
    }
  }

  function watchFirstFrame(video, onFirstFrame) {
    if (!video || !onFirstFrame) return;
    if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(onFirstFrame);
    else if (video.readyState === undefined || video.readyState >= 2) onFirstFrame();
    else video.addEventListener('loadeddata', onFirstFrame, { once: true });
  }

  async function openCamera(onFirstFrame) {
    const md = navigator.mediaDevices;
    const c = { video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 5 } }, audio: false };
    const raw = globalThis.MediaDevices && MediaDevices.prototype.getUserMedia;
    const stream = await (raw ? raw.call(md, c) : md.getUserMedia(c));
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.srcObject = stream;
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none';
    try {
      document.documentElement.appendChild(v);
      watchFirstFrame(v, onFirstFrame);
      await v.play();
    } catch (e) {
      for (const t of stream.getTracks()) t.stop();
      v.remove();
      throw e;
    }
    return {
      video: v,
      stream,
      stop() {
        for (const t of stream.getTracks()) t.stop();
        v.remove();
      },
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
      if (t < nextTry) return 'later';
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
      const t = now();
      let faces = null;
      let w = canvas.width || 320;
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
          canvas.width = Math.round(vw * k);
          canvas.height = Math.round(vh * k);
          g.drawImage(v, 0, 0, canvas.width, canvas.height);
          if (boot) boot.count('detections');
          faces = toFaces(det.detect(canvas));
          w = canvas.width;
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
      return ev;
    }
    return {
      tick,
      revive,
      stop() {
        stopped = true;
        fixing = null;
        if (rvfc && handle !== null && typeof v.cancelVideoFrameCallback === 'function') v.cancelVideoFrameCallback(handle);
      },
      get cam() {
        return cam;
      },
    };
  }

  async function start(opts) {
    const o = opts || {};
    const boot = o.boot;
    if (o.camera) watchFirstFrame(o.camera.video, o.onFirstFrame);
    const machine = createMachine(o.options, boot);
    const own = !o.detector;
    const det =
      o.detector ||
      (await loadDetector({
        getFile: o.getFile,
        baseUrl: o.baseUrl,
        store: o.store,
        minScore: machine.options.minScore,
        onError: o.onError,
        onFiles: o.onFiles,
      }));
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
      machine, cam, det, canvas, boot, onLift: o.onLift, onLower: o.onLower, onSeen: o.onSeen, onError: o.onError, onStall: o.onStall,
      reopen: o.reopen || (o.camera ? undefined : () => openCamera()), onCamera: o.onCamera, onRevive: o.onRevive,
    });
    const timer = setInterval(step.tick, 500);
    return {
      machine,
      setInCall: (v) => machine.setInCall(v, performance.now()),
      revive: (why) => step.revive(why),
      stop() {
        clearInterval(timer);
        step.stop();
        step.cam.stop();
        if (own && det.close) det.close();
      },
    };
  }

  return {
    DEFAULTS, BASE_URL, FILES, judgeFace, createMachine, toFaces, sha256Hex, fetchFrom, idbStore, loadFiles, runVendor, loadDetector, openCamera,
    makeTick, start,
  };
})();
