// Chooses which copy of the "Unsorted new items" file the tab shows: the one delivered by the
// data feed (src-tauri/src/data_feed.rs) unless it is unreadable or older than the packed copy.
export function pickUnsortedFile({ live, status, packed }) {
  if (!live || !Array.isArray(live.groups) || !status?.delivered) return packed
  if (packed?.builtAt && status.builtAt && packed.builtAt > status.builtAt) return packed
  return live
}

export function unsortedItemsFrom(file) {
  return (file?.groups ?? []).flatMap((group) => group.items.map((item) => ({
    unique_name: item.uniqueName,
    name: item.name || item.uniqueName.split('/').pop(),
    category: group.folder.split('/').pop(),
  })))
}
