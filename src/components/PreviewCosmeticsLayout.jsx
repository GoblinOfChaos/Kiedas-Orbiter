// Previously forced the toolbar into a single-column grid and the 15-kind
// category Tabs strip into `flex-wrap: nowrap` + horizontal scroll via
// attribute/class selector overrides - creating exactly the "hidden
// horizontal rail" defect the master plan calls out for Cosmetics ("category
// controls may wrap or move into a menu, but may not become a hidden
// horizontal rail"). A category navigator sidebar now replaces the kind Tabs
// at wide widths; the toolbar and remaining Tabs wrap on their own via the
// existing `flex-wrap` classes already in Cosmetics.jsx's JSX.
import { useRef } from 'react'
import { useSectionWidth } from '../lib/useSectionWidth'
import { useUi } from '../contexts/UiContext'

// TASK-131: reports the section's measured width (for the shared item
// panel's side-by-side room decision) and reserves a right gap equal to the
// panel width while an item is open side-by-side - same pattern as
// PreviewRivensLayout. Measures the content column only (the section sits
// to the right of the category navigator), not the whole screen.
export default function PreviewCosmeticsLayout({ enabled, children, onSectionWidth, reserveRight = 0, reserveBelowTitle = false }) {
  const { t } = useUi()
  const sectionRef = useRef(null)

  useSectionWidth(sectionRef, enabled, onSectionWidth)

  if (!enabled) return children;
  return (
    <section
      aria-label={t('preview.landmark.cosmetics')}
      ref={sectionRef}
      className="min-w-0 min-h-0 h-full flex flex-col flex-1"
      style={reserveRight && !reserveBelowTitle ? { paddingRight: `${reserveRight}px` } : undefined}
    >
      {children}
    </section>
  );
}
