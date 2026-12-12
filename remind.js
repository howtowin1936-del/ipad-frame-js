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
