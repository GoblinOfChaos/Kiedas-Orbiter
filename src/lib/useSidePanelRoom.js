import { useEffect, useState } from 'react';
import {
  sidePanelRoom,
  previewAcqPanelWidth,
  PREVIEW_ACQ_NARROW_QUERY,
} from './sidePanelRoom';

/**
 * TASK-131: the shared item panel (PreviewAcquisitionDrawer) floats over the
 * route viewport's right edge. When the section hosting a screen's card list
 * is wide enough to hold the panel plus one card column, the screen narrows
 * the list by the panel width (sideBySide: no backdrop, no focus trap) and
 * reserves a right gap equal to the panel width; otherwise the panel keeps
 * today's floating-overlay behaviour (backdrop + focus trap).
 *
 * `sectionWidth` is the measured client width of the section hosting the
 * card list (ResizeObserver in each screen's Preview*Layout), reported like
 * PreviewRivensLayout does for Rivens. The panel width follows the drawer's
 * responsive CSS: 520px, or 465px while (max-width: 900px) matches.
 *
 * Returns { panelWidth, sideBySide, reserve } - `reserve` is the right
 * padding the screen puts on its list section (0 when floating).
 */
export function useSidePanelRoom({ enabled = false, open = false, sectionWidth = 0, minListWidth }) {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(PREVIEW_ACQ_NARROW_QUERY).matches
      : false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia(PREVIEW_ACQ_NARROW_QUERY);
    const onChange = (event) => setNarrow(event.matches);
    setNarrow(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const panelWidth = previewAcqPanelWidth(narrow);
  // `minListWidth` (optional) is how much width the list needs beside the panel;
  // screens whose cards sit in a fixed number of columns pass a larger value so
  // the cards are never squeezed (undefined = the shared one-column default).
  const hasRoom = enabled && open && sidePanelRoom(sectionWidth, panelWidth, minListWidth);
  return { panelWidth, sideBySide: hasRoom, reserve: hasRoom ? panelWidth : 0 };
}
