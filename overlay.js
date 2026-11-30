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
