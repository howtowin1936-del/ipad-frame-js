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
