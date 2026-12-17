// Keeps one row of a windowed (virtual) card grid fully visible (TASK-131).
//
// Mods and Cosmetics only draw the rows near the screen, so the open card may
// not exist in the page at all after the list narrows (fewer columns = the
// card moves to another row). This works from the card's INDEX, never from the
// drawn card: row = floor(index / columns), its top = the grid's top + row *
// the fixed row height. Pure arithmetic is in `rowScrollDelta` so it can be
// tested without a page.

/**
 * How far to scroll (positive = down) so the row [rowTop, rowTop + rowHeight)
 * sits inside the visible band [visibleTop, visibleBottom], keeping `margin`
 * pixels of air. 0 when it already fits. When the row is taller than the band
 * the top edge wins.
 */
export function rowScrollDelta({ rowTop, rowHeight, visibleTop, visibleBottom, margin = 16, alignBottom = false }) {
  const top = rowTop - margin;
  const bottom = rowTop + rowHeight + margin;
  if (top < visibleTop) return top - visibleTop;
  if (bottom > visibleBottom) return alignBottom ? bottom - visibleBottom : Math.min(bottom - visibleBottom, top - visibleTop);
  return 0;
}

/** Scroll `container` so the grid row holding item number `index` is fully visible. */
export function scrollRowIntoView({ container, root, index, columns, rowStride, rowHeight = rowStride, margin = 16, rowOffsets, drawnRect, alignBottom = false }) {
  if (!container || !root || !Number.isFinite(index) || index < 0) return;
  const containerRect = container.getBoundingClientRect();
  const sticky = container.querySelector('.sticky');
  const visibleTop = sticky ? Math.max(containerRect.top, sticky.getBoundingClientRect().bottom) : containerRect.top;
  const row = Math.floor(index / Math.max(1, columns));
  const offset = rowOffsets ? rowOffsets[row] : row * rowStride;
  if (!Number.isFinite(offset)) return;
  const height = rowOffsets ? (rowOffsets[row + 1] ?? offset + rowStride) - offset : rowHeight;
  const rowTop = drawnRect ? drawnRect.top : root.getBoundingClientRect().top + offset;
  const delta = rowScrollDelta({ rowTop, rowHeight: drawnRect ? drawnRect.height : height, visibleTop, visibleBottom: containerRect.bottom, margin, alignBottom });
  if (delta !== 0) container.scrollTop += delta;
}
