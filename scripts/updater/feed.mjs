// The published data feed: one small data file plus a note that describes it exactly,
// so the app can check the download before using it. The file carries no build time, so
// unchanged data gives the same version and nothing is republished.
import { createHash } from 'node:crypto'

export function makeFeed({ total, groups }, builtAt) {
  const fileText = JSON.stringify({ total, groups }) + '\n'
  const sha256 = createHash('sha256').update(fileText).digest('hex')
  return { fileText, latest: { version: sha256.slice(0, 12), sha256, bytes: Buffer.byteLength(fileText), total, builtAt } }
}

export const feedChanged = (latest, lastSha256) => latest.sha256 !== lastSha256
