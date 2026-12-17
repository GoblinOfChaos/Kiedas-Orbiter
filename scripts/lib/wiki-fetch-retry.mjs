export function parseRetryAfterMs(text, nowMs = Date.now()) {
  const match = String(text || '').match(/retry-after\s*:\s*([^\r\n]+)/i)
  if (!match) return null
  const raw = match[1].trim()
  if (/^\d+$/.test(raw)) {
    return Math.max(0, Number(raw) * 1000)
  }
  const dateMs = Date.parse(raw)
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - nowMs)
  }
  return null
}

export function isRateLimitOrBusy(text) {
  return /\b(?:429|503|too many requests|service unavailable|rate limit)\b/i.test(String(text || ''))
}

export async function runFetchWithRetry({
  runFetch,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  maxTries = 4,
  baseDelayMs = 5000,
  now = () => Date.now(),
  onRetry = () => {},
}) {
  let lastResult = null
  for (let attempt = 1; attempt <= maxTries; attempt += 1) {
    lastResult = await runFetch(attempt)
    if (lastResult && lastResult.ok) return lastResult
    const retryable = !lastResult?.timedOut && isRateLimitOrBusy(lastResult?.output)
    if (!retryable || attempt >= maxTries) {
      return lastResult
    }
    const retryAfter = parseRetryAfterMs(lastResult?.output, now())
    const delayMs = retryAfter !== null ? retryAfter : baseDelayMs * Math.pow(2, attempt - 1)
    onRetry({ attempt, maxTries, delayMs, retryAfterMs: retryAfter })
    await sleep(delayMs)
  }
  return lastResult
}
