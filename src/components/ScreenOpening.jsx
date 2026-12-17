import { useEffect, useRef } from 'react';
import { observeScreenReady } from '../lib/logging/screenInstrumentation.js';

// Inside Suspense: this effect cannot finish while the screen module is loading.
export default function ScreenOpening({ route, navigationRef, children }) {
  const root = useRef(null);
  useEffect(() => {
    const tracker = navigationRef.current;
    if (!tracker || tracker.route !== route) return;
    return observeScreenReady({
      root: root.current,
      isCurrent: () => navigationRef.current === tracker,
      onReady: () => { tracker.complete(); },
    });
  }, [route, navigationRef]);
  return <div ref={root} className="contents">{children}</div>;
}
