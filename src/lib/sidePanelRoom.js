// Shared "is there room beside the floating right-side panel?" decision
// (TASK-130). The Rivens screen floats its grade panel over the route
// viewport's right edge while a riven is open; when the section hosting the
// card list is wide enough, the list reserves a right gap equal to the panel
// width and re-flows so no card sits under the panel. The same decision is
// meant to be reused by the other floating panels (Foundry, Cosmetics, Mods,
// Relics) later.

// Width of the floating inspector panel (tailwind max-w-sm = 24rem).
import { startsCollapsed } from './shortWindow.js';

export function cosmeticsPanelTop(height, sideBySide, measuredTop) {
  return startsCollapsed(height) && sideBySide && Number.isFinite(measuredTop) && measuredTop > 0 ? measuredTop : 0;
}

export const SIDE_PANEL_WIDTH = 384;

// Minimum width the card list keeps beside the panel - one grid column
// (Rivens cards use minmax(min(200px, 100%), 200px)), so the open card can
// always be re-flowed into the part of the list the panel does not cover.
export const SIDE_PANEL_MIN_LIST_WIDTH = 200;

// Widths of the shared PreviewAcquisitionDrawer (preview-acquisition.css):
// 520px, dropping to 465px while the media query (max-width: 900px) matches.
// TASK-131: the Mods/Relics/Cosmetics screens pass the matching width to
// sidePanelRoom so the reserve always matches the panel's real width.
export const PREVIEW_ACQ_PANEL_WIDTH = 520;
export const PREVIEW_ACQ_PANEL_WIDTH_NARROW = 465;
export const PREVIEW_ACQ_NARROW_QUERY = '(max-width: 900px)';

export function previewAcqPanelWidth(narrow) {
  return narrow ? PREVIEW_ACQ_PANEL_WIDTH_NARROW : PREVIEW_ACQ_PANEL_WIDTH;
}

/**
 * True when `sectionWidth` - the client width of the section that hosts the
 * card list - can hold the floating panel plus at least one card column.
 * Unknown/unmeasured widths (0, NaN, undefined, non-numbers, ...) are treated
 * as no room, so the panel only ever starts narrowing the list when a real
 * measured number says there is space for it.
 */
export function sidePanelRoom(sectionWidth, panelWidth = SIDE_PANEL_WIDTH, minListWidth = SIDE_PANEL_MIN_LIST_WIDTH) {
  if (typeof sectionWidth !== 'number' || !Number.isFinite(sectionWidth)) return false;
  return sectionWidth - panelWidth >= minListWidth;
}
