import { useEffect, useLayoutEffect } from 'react';

export function observeSectionWidth(section, onWidth, { Observer = globalThis.ResizeObserver, windowResize = false } = {}) {
  if (!section || !Observer) return undefined;
  const measure = () => onWidth?.(section.clientWidth);
  measure();
  const observer = new Observer(measure);
  observer.observe(section);
  if (windowResize) window.addEventListener('resize', measure);
  return () => {
    observer.disconnect();
    if (windowResize) window.removeEventListener('resize', measure);
  };
}

export function useSectionWidth(target, enabled, onWidth, { windowResize = false, plainEffect = false, dependencies = [] } = {}) {
  const effect = plainEffect ? useEffect : useLayoutEffect;
  effect(() => {
    const section = target && 'current' in target ? target.current : target;
    if (!enabled) return undefined;
    return observeSectionWidth(section, onWidth, { windowResize });
  }, [target, enabled, onWidth, windowResize, ...dependencies]);
}
