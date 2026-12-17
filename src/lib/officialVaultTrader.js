// Varzia's Prime Resurgence stock from the official world state (PrimeVaultTraders), in the same
// shape as the fan mirror (api.warframestat.us/pc/vaultTrader) so the screen code is unchanged.
// Checked 2026-12-16: the mirror's list is the official Manifest item for item; its "ducats" is
// PrimePrice and its "credits" is RegularPrice. The fan copy stays as stand-in and checker
// (updater design v2; AGENTS.md rule 4).
const toIso = (d) => {
  const n = Number(d?.$date?.$numberLong)
  return Number.isFinite(n) ? new Date(n).toISOString() : null
}

export function officialVaultTrader(ws, now = Date.now()) {
  const entry = ws?.PrimeVaultTraders?.[0]
  if (!entry?.Manifest?.length) return null
  const expiry = toIso(entry.Expiry)
  if (expiry && Date.parse(expiry) <= now) return null
  return {
    source: 'official',
    activation: toIso(entry.Activation),
    expiry,
    inventory: entry.Manifest.map((m) => ({
      uniqueName: m.ItemType,
      item: m.ItemType.split('/').pop(),
      ducats: m.PrimePrice ?? null,
      credits: m.RegularPrice ?? null,
    })),
  }
}

export function pickVaultTrader(official, fan) {
  if (official) return official
  return fan?.inventory ? { ...fan, source: 'fan' } : null
}

export function compareVaultStock(official, fan) {
  const a = new Set((official?.inventory || []).map((e) => e.uniqueName))
  const b = new Set((fan?.inventory || []).map((e) => e.uniqueName))
  return { onlyOfficial: [...a].filter((u) => !b.has(u)), onlyFan: [...b].filter((u) => !a.has(u)) }
}
