// Browser half of the headless stand-in: pretends to be the Tauri (Rust) layer.
// Injected into index.html by serve.mjs. Every request goes to /__invoke on the same origin.
(() => {
  // Private copy of fetch, taken before the app wraps it: otherwise the app's request logging
  // would log our own stand-in calls and loop forever.
  const rawFetch = window.fetch.bind(window);
  const callbacks = new Map();
  const listeners = new Map();
  const reg = (cb, once) => {
    const id = crypto.getRandomValues(new Uint32Array(1))[0];
    callbacks.set(id, (d) => { if (once) callbacks.delete(id); return cb && cb(d); });
    return id;
  };
  const run = (id, d) => { const cb = callbacks.get(id); if (cb) cb(d); };
  const fire = (event, payload) => (listeners.get(event) || []).forEach((h) => run(h, { event, id: 0, payload }));
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  window.__KO_HEADLESS__ = { calls: [], emit: fire };

  // asset-cache://host/path is a private address the Rust side serves; here it maps to /__asset-cache/host/path.
  const rewrite = (v) => (typeof v === 'string' && v.startsWith('asset-cache://') ? '/__asset-cache/' + v.slice('asset-cache://'.length) : v);
  const srcDesc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', { ...srcDesc, set(v) { srcDesc.set.call(this, rewrite(v)); } });
  const rawSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    return rawSetAttribute.call(this, name, name === 'src' || name === 'poster' ? rewrite(value) : value);
  };
  const appFetch = window.fetch;
  window.fetch = function (input, init) {
    if (typeof input === 'string') input = rewrite(input);
    return appFetch.call(this, input, init);
  };

  window.__TAURI_INTERNALS__ = {
    // task 165: ?label=overlay-sidebar opens the side-panel window instead of the main window
    metadata: (() => { const label = new URLSearchParams(location.search).get('label') || 'main'; return { currentWindow: { label }, currentWebview: { label, windowLabel: label } }; })(),
    transformCallback: reg,
    unregisterCallback: (id) => callbacks.delete(id),
    convertFileSrc: (p) => '/__asset?path=' + encodeURIComponent(p),
    async invoke(cmd, args) {
      if (cmd === 'plugin:event|listen') {
        if (!listeners.has(args.event)) listeners.set(args.event, []);
        listeners.get(args.event).push(args.handler);
        return args.handler;
      }
      if (cmd === 'plugin:event|unlisten') return null;
      if (cmd === 'plugin:event|emit') { fire(args.event, args.payload); return null; }
      window.__KO_HEADLESS__.calls.push(cmd);
      const r = await rawFetch('/__invoke', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }) });
      const j = await r.json();
      if (j.error !== undefined) throw j.error;
      // Events the real Rust side would have emitted as part of this command.
      if (j.emits) setTimeout(() => j.emits.forEach((e) => fire(e.event, e.payload)), 0);
      return j.ok;
    },
  };
})();
