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
