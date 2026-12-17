export const SCREEN_SLOW_THRESHOLD_MS = 750;

// Start at the navigation action, before lazy imports and screen calculations.
export function beginScreenNavigation(options) {
  return beginScreenMount({ ...options, screen: options.route, spanName: 'screen.navigation', slowEvent: 'screen.navigation.slow' });
}

// Loading placeholders explicitly opt in; background prices and lazy images do
// not prevent using a screen. Two frames allow the ready content to be painted.
export function observeScreenReady({
  root, onReady, isCurrent = () => true,
  requestFrame = requestAnimationFrame,
  cancelFrame = cancelAnimationFrame,
  Observer = MutationObserver,
}) {
  let stopped = false;
  let frame;
  const ready = () => !stopped && isCurrent() && !root.querySelector('[data-screen-loading="true"]');
  const cleanup = () => {
    stopped = true;
    if (frame !== undefined) cancelFrame(frame);
    observer.disconnect();
  };
  const check = () => {
    if (frame !== undefined) cancelFrame(frame);
    if (!ready()) return;
    frame = requestFrame(() => {
      if (!ready()) return;
      frame = requestFrame(() => {
        if (!ready()) return;
        cleanup();
        onReady();
      });
    });
  };
  const observer = new Observer(check);
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-screen-loading'] });
  check();
  return cleanup;
}

export function completeScreenMount(ref) {
  ref?.current?.tracker?.complete();
}

export function beginScreenMount({
  screen,
  route = screen,
  startSpanFn,
  warnFn,
  setContextFn = () => {},
  now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
  spanName = 'screen.mount',
  slowEvent = 'screen.render.slow',
} = {}) {
  setContextFn({ screen, route });
  const startedAt = now();
  const span = startSpanFn(spanName, { screen, route, payload: { screen, route } });
  let completed = false;

  return {
    complete(payload = {}) {
      if (completed) return 0;
      completed = true;
      const durationMs = Math.max(0, now() - startedAt);
      span.complete({ ...payload, screen, route, duration_ms: durationMs }, { durationMs });
      if (durationMs > SCREEN_SLOW_THRESHOLD_MS) {
        warnFn(slowEvent, { screen, route, duration_ms: durationMs, threshold_ms: SCREEN_SLOW_THRESHOLD_MS }, { screen, route, durationMs });
      }
      return durationMs;
    },
  };
}
