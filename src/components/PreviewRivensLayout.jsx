import { useRef, useState, useCallback } from 'react'
import { useSectionWidth } from '../lib/useSectionWidth'
import { useUi } from '../contexts/UiContext'

function getRivensLayout(width) {
  const tier = Math.floor(width / 100) * 100
  return { wide: width >= 760, gap: Math.min(50, Math.max(20, tier * 0.04)) }
}

export default function PreviewRivensLayout({ enabled, children, onSectionWidth, reserveRight = 0 }) {
  const { t } = useUi()
  const sectionRef = useRef(null)
  const [layout, setLayout] = useState({ wide: false, gap: 20 })
  const reportWidth = useCallback((width) => {
    onSectionWidth?.(width)
    const next = getRivensLayout(width)
    setLayout(current => current.wide === next.wide && current.gap === next.gap ? current : next)
  }, [onSectionWidth])
  useSectionWidth(sectionRef, enabled, reportWidth)

  if (!enabled) return children;

  return (
    <section
      data-preview-rivens-layout
      ref={sectionRef}
      data-wide={layout.wide ? '' : undefined}
      data-gap-tier={layout.gap}
      aria-label={t('preview.landmark.rivens')}
      className="preview-rivens-layout h-full min-w-0"
      style={reserveRight ? { paddingRight: `${reserveRight}px` } : undefined}
    >
      <style>{`
        .preview-rivens-layout,
        .preview-rivens-layout > div,
        [data-preview-rivens-header],
        [data-preview-rivens-primary-controls],
        [data-preview-rivens-types-row],
        [data-preview-rivens-grid] {
          min-width: 0;
        }
        [data-preview-rivens-primary-controls] {
          display: grid;
          grid-template-columns: minmax(0, 1fr);
          align-items: stretch;
          gap: .75rem;
        }
        [data-preview-rivens-search] {
          min-width: 0;
        }
        [data-preview-rivens-state],
        [data-preview-rivens-sort] {
          width: 100%;
          height: auto;
          min-height: 42px;
          flex-wrap: nowrap;
          min-width: 0;
        }
        [data-preview-rivens-state] > svg,
        [data-preview-rivens-sort] > svg {
          flex: 0 0 auto;
          align-self: flex-start;
          margin-top: .25rem;
        }
        [data-preview-rivens-state] > div,
        [data-preview-rivens-sort] > div {
          flex: 1 1 0;
          min-width: 0;
          flex-wrap: wrap;
        }
        [data-preview-rivens-types-row] {
          width: 100%;
        }
        .preview-rivens-types {
          width: 100%;
          min-width: 0;
          flex-wrap: wrap;
        }
        [data-preview-rivens-layout][data-gap-tier="20"] [data-preview-rivens-grid] { gap: 20px; }
        [data-preview-rivens-layout][data-gap-tier="24"] [data-preview-rivens-grid] { gap: 24px; }
        [data-preview-rivens-layout][data-gap-tier="28"] [data-preview-rivens-grid] { gap: 28px; }
        [data-preview-rivens-layout][data-gap-tier="32"] [data-preview-rivens-grid] { gap: 32px; }
        [data-preview-rivens-layout][data-gap-tier="36"] [data-preview-rivens-grid] { gap: 36px; }
        [data-preview-rivens-layout][data-gap-tier="40"] [data-preview-rivens-grid] { gap: 40px; }
        [data-preview-rivens-layout][data-gap-tier="44"] [data-preview-rivens-grid] { gap: 44px; }
        [data-preview-rivens-layout][data-gap-tier="48"] [data-preview-rivens-grid] { gap: 48px; }
        [data-preview-rivens-layout][data-gap-tier="50"] [data-preview-rivens-grid] { gap: 50px; }
        [data-preview-rivens-layout][data-wide] [data-preview-rivens-primary-controls] {
            grid-template-columns: minmax(14rem, 1fr) auto auto;
            align-items: center;
        }
        [data-preview-rivens-layout][data-wide] [data-preview-rivens-state],
        [data-preview-rivens-layout][data-wide] [data-preview-rivens-sort] {
            width: 100%;
        }
      `}</style>
      {children}
    </section>
  );
}
