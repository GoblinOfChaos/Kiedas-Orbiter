// Previously forced the toolbar into a single-column grid and the sort/
// filter/category rows into `flex-wrap: nowrap` + horizontal scroll via
// attribute-selector CSS overrides - actively fighting the JSX's own
// `flex-wrap` class rather than complementing it, so Preview scrolled
// horizontally where Stable simply wrapped. The JSX in Mods.jsx already
// wraps correctly on its own and the category navigator sidebar now
// replaces the horizontal categories row at wide widths, so no override is
// needed here any more.
import { useRef } from 'react'
import { useSectionWidth } from '../lib/useSectionWidth'
import { useUi } from '../contexts/UiContext'

// TASK-131: reports the section's measured width (for the shared item
// panel's side-by-side room decision) and reserves a right gap equal to the
// panel width while an item is open side-by-side - same pattern as
// PreviewRivensLayout.
export default function PreviewModsLayout({ enabled, children, onSectionWidth, reserveRight = 0 }) {
  const { t } = useUi()
  const sectionRef = useRef(null)

  useSectionWidth(sectionRef, enabled, onSectionWidth)

  if (!enabled) return children;
  return (
    <section
      aria-label={t('preview.landmark.mods')}
      ref={sectionRef}
      className="min-w-0 min-h-0 h-full flex flex-col flex-1"
      style={reserveRight ? { paddingRight: `${reserveRight}px` } : undefined}
    >
      {children}
    </section>
  );
}
