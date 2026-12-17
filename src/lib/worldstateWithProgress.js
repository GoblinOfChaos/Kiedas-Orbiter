import { parseWorldstate } from './worldstateParser'
import { officialVaultTrader } from './officialVaultTrader'

// One shared step for the main window and the overlay: read the player's
// challenge progress out of the raw inventory, then parse the world-state with it.
export function parseWorldstateWithProgress(ws, rawInventory, args) {
  const challengeProgress = new Map()
  if (Array.isArray(rawInventory?.ChallengeProgress)) {
    rawInventory.ChallengeProgress.forEach((cp) => {
      if (cp.Name && typeof cp.Progress === 'number') challengeProgress.set(cp.Name, cp.Progress)
    })
  }
  const parsed = parseWorldstate(ws, { ...args, challengeProgress })
  // Varzia's stock, official first (stage 4); the screen falls back to the fan copy when this is null.
  return parsed ? { ...parsed, primeVaultTrader: officialVaultTrader(ws) } : parsed
}
