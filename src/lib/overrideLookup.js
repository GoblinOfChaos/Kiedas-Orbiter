// The one place that finds the hand-kept "how to get it" note for an item.
// A note may be kept under the item's permanent game path or, in older entries,
// under its display name. The path is tried first so a rename never loses a note.
export function overrideTextFor(overrides, { dropIndexKey, displayName, resourceRoute = false }) {
  if (resourceRoute) return null
  return overrides?.mods?.[dropIndexKey]
    ?? overrides?.mods?.[displayName]
    ?? overrides?.components?.[dropIndexKey]
    ?? overrides?.components?.[`${displayName}|Blueprint`]
    ?? overrides?.components?.[displayName]
}
