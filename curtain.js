const Curtain = (() => {
  'use strict';
  const ID = 'ipad-frame-curtain';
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

  function create(doc) {
    let el = null;
    const node = () => {
      if (!el) {
        el = doc.createElement('div');
        el.id = ID;
        el.setAttribute('aria-hidden', 'true');
        for (const [k, v] of STYLE) el.style.setProperty(k, v, 'important');
      }
      if (!el.isConnected) doc.documentElement.appendChild(el);
      return el;
    };
    return {
      show() {
        node().style.setProperty('display', 'block', 'important');
      },
      hide() {
        if (el) el.style.setProperty('display', 'none', 'important');
      },
      get shown() {
        return !!el && el.isConnected && el.style.getPropertyValue('display') === 'block';
      },
    };
  }

  return { ID, create };
})();
