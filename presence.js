const Presence = (() => {
  'use strict';

  const DEFAULTS = Object.freeze({
    nearWidth: 0.15,
    frontal: 0.35,
    minScore: 0.5,
    holdMs: 2000,
    hitRatio: 0.75,
    graceMs: 1250,
    maxGapMs: 1500,
    moveMax: 0.2,
    absentMs: 60000,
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
    let lastFace = null;

    function observe(t, faces, frameW) {
      if (typeof t !== 'number' || !isFinite(t)) throw new TypeError('t が数でない');
      if (lastObs !== null && t - lastObs > o.maxGapMs) tracks = [];
      lastObs = t;
      const js = (Array.isArray(faces) ? faces : []).map((f) => judgeFace(f, frameW, o));
      const any = js.some((j) => j.seen);
      const cands = js.filter((j) => j.near && j.frontal);
      if (boot && any) {
        boot.mark('firstFaceMs');
        boot.count('faceHits');
        if (js.some((j) => j.near)) boot.mark('firstNearMs');
        if (js.some((j) => j.frontal)) boot.mark('firstFrontalMs');
        if (cands.length) boot.count('nearFrontalHits');
      }

      if (state === 'lit') {
        if (any) lastFace = t;
        if (!inCall && t - lastFace >= o.absentMs) {
          state = 'waiting';
          tracks = [];
          return 'lower';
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
        lastFace = t;
        tracks = [];
        return 'lift';
      }
      return null;
    }

    function setInCall(v, t) {
      inCall = !!v;
      if (!inCall && state === 'lit' && typeof t === 'number') lastFace = t;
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
    const getFile = o.getFile || fetchFrom(o.baseUrl || BASE_URL);
    const [glue, wasm, vision, model] = await Promise.all(
      [FILES.glue, FILES.wasm, FILES.vision, FILES.model].map((f) => getVerified(getFile, f)),
    );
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

  function makeTick(p) {
    const { machine, cam, det, canvas, boot } = p;
    const now = p.now || (() => performance.now());
    const stallMs = machine.options.stallMs;
    const g = canvas.getContext('2d');
    const v = cam.video;
    const tracks = cam.stream && typeof cam.stream.getVideoTracks === 'function' ? cam.stream.getVideoTracks() : [];
    const track = tracks[0] || null;
    const rvfc = typeof v.requestVideoFrameCallback === 'function';
    let frames = 0;
    let seen = 0;
    let handle = null;
    let stopped = false;
    let lastTime = null;
    let staleSince = null;
    let told = false;
    if (rvfc) {
      const onFrame = () => {
        frames++;
        if (!stopped) handle = v.requestVideoFrameCallback(onFrame);
      };
      handle = v.requestVideoFrameCallback(onFrame);
    }
    const fail = (e) => {
      if (p.onError) p.onError(e);
    };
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
      if (track && (track.readyState !== 'live' || track.muted)) return false;
      return f;
    };
    function tick() {
      if (stopped) return;
      const t = now();
      let faces = [];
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
        if (staleSince === null) staleSince = t;
        if (!told && t - staleSince >= stallMs) {
          told = true;
          const why = track ? '（track ' + track.readyState + (track.muted ? '・muted' : '') + '）' : '';
          fail(new Error('カメラの新しいコマが ' + Math.round((t - staleSince) / 1000) + ' 秒来ない' + why));
          stall(true);
        }
      }
      let ev = null;
      try {
        ev = machine.observe(t, faces, w);
        if (ev === 'lift' && p.onLift) p.onLift();
        if (ev === 'lower' && p.onLower) p.onLower();
      } catch (e) {
        fail(e);
      }
      return ev;
    }
    return {
      tick,
      stop() {
        stopped = true;
        if (rvfc && handle !== null && typeof v.cancelVideoFrameCallback === 'function') v.cancelVideoFrameCallback(handle);
      },
    };
  }

  async function start(opts) {
    const o = opts || {};
    const boot = o.boot;
    if (o.camera) watchFirstFrame(o.camera.video, o.onFirstFrame);
    const machine = createMachine(o.options, boot);
    const own = !o.detector;
    const det = o.detector || (await loadDetector({ getFile: o.getFile, baseUrl: o.baseUrl, minScore: machine.options.minScore }));
    if (boot) boot.mark('detectorReadyMs');
    let cam;
    try {
      cam = o.camera || (await openCamera(o.onFirstFrame));
    } catch (e) {
      if (own && det.close) det.close();
      throw e;
    }
    const canvas = document.createElement('canvas');
    const step = makeTick({ machine, cam, det, canvas, boot, onLift: o.onLift, onLower: o.onLower, onError: o.onError, onStall: o.onStall });
    const timer = setInterval(step.tick, 500);
    return {
      machine,
      setInCall: (v) => machine.setInCall(v, performance.now()),
      stop() {
        clearInterval(timer);
        step.stop();
        cam.stop();
        if (own && det.close) det.close();
      },
    };
  }

  return { DEFAULTS, BASE_URL, FILES, judgeFace, createMachine, toFaces, sha256Hex, fetchFrom, runVendor, loadDetector, openCamera, makeTick, start };
})();
