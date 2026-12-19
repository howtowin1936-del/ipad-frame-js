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
