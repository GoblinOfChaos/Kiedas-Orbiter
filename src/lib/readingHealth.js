// Decides whether the app can still read the game, and what the in-app banner says.
// Pure on purpose: the Rust side only has to report the facts below.
const GRACE_SECONDS = 180 // the sign-in is not in memory for the first minutes after the game starts

export function readingHealth({ gameRunning, gameVersion, lastGoodVersion, signInFound, secondsSinceStart }) {
  if (!gameRunning || signInFound) return { status: 'ok', banner: null, keepLastGood: false }
  if (secondsSinceStart < GRACE_SECONDS) return { status: 'checking', banner: null, keepLastGood: false }
  const afterPatch = !!gameVersion && !!lastGoodVersion && gameVersion !== lastGoodVersion
  return {
    status: 'broken',
    keepLastGood: true,
    banner: afterPatch
      ? { key: 'reading.broken_after_patch', params: { version: gameVersion } }
      : { key: 'reading.sign_in_not_found', params: {} },
  }
}

// When the app first saw the game running (null while it is closed). The grace period counts from here.
export const trackGameStart = (startedAt, gameRunning, nowMs) => (gameRunning ? (startedAt ?? nowMs) : null)
