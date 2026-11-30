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
