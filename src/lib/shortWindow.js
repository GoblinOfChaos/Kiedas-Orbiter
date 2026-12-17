export const SHORT_WINDOW_HEIGHT = 640;

export function startsCollapsed(innerHeight) {
  return Number.isFinite(innerHeight) && innerHeight > 0 && innerHeight < SHORT_WINDOW_HEIGHT;
}
