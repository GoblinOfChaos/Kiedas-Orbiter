// Runs before the app code loads. The app keeps its own copy of "fetch" when it loads, so the fake must already be there.
globalThis.__koFetchImpl = null;
globalThis.fetch = (input, init) => (globalThis.__koFetchImpl
  ? globalThis.__koFetchImpl(input, init)
  : Promise.reject(new Error('network is off in these tests')));
