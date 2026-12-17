// Stand-in for the app's background helper (src/lib/dataProcessing.worker.js, imported with "?worker").
// A fake browser cannot start real background helpers, so this runs the very same helper code inside the test,
// connected through a pair of in-memory message endpoints (messages are copied like a real helper would).
const pair = () => {
  const make = () => ({ listeners: new Set(), peer: null, queue: [], ready: false });
  const a = make(), b = make();
  const endpoint = (self) => ({
    addEventListener: (t, cb) => { if (t === 'message') self.listeners.add(cb); },
    removeEventListener: (t, cb) => { if (t === 'message') self.listeners.delete(cb); },
    start() {},
    postMessage: (data) => {
      let copy = data; try { copy = structuredClone(data); } catch { /* keep as is (ports) */ }
      const peer = self.peer;
      const deliver = () => peer.listeners.forEach((cb) => cb({ data: copy, ports: [] }));
      if (peer.ready) setTimeout(deliver, 0); else peer.queue.push(deliver);
    },
  });
  a.peer = b; b.peer = a;
  return { a, b, epA: endpoint(a), epB: endpoint(b) };
};

export default class InlineWorker {
  constructor() {
    const { a, b, epA, epB } = pair();
    Object.assign(this, epA);
    // Load the real helper code with the global message functions pointed at the worker-side endpoint.
    const g = globalThis;
    const saved = { add: g.addEventListener, post: g.postMessage };
    g.addEventListener = (t, cb, o) => (t === 'message' ? epB.addEventListener(t, cb) : saved.add.call(g, t, cb, o));
    // Replies are sent later (not only while loading), so helper replies (they carry a text "id") stay routed to this endpoint.
    g.postMessage = (data, t) => (data && typeof data === 'object' && typeof data.id === 'string' ? epB.postMessage(data, t) : saved.post.call(g, data, t));
    import('../../src/lib/dataProcessing.worker.js').then(() => {
      g.addEventListener = saved.add;
      b.ready = true; a.ready = true;
      b.queue.splice(0).forEach((f) => setTimeout(f, 0));
    });
    a.ready = true; // main side can always receive
  }
  terminate() {}
}
