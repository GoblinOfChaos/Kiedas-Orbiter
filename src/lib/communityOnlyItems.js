// Items the app's lists have but the official game files do not (old, removed or internal entries). The list
// arrives with the published data file (built by scripts/updater/community-only.mjs) and is kept here so the
// item drawer can say so (owner's rule of 2026-12-17: community data is marked on screen).
let ids = new Set()
export const setCommunityOnlyItems = (list) => { ids = new Set(Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []) }
export const isCommunityOnlyItem = (uniqueName) => ids.has(uniqueName)
