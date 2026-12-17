import { useEffect, useRef, useState } from 'react';

const BATCH_SIZE = 12; // Complete rows at each of the existing 1/2/3/4-column widths.

function RelicCardBatch({ items, renderItem, eager }) {
  const [ready, setReady] = useState(eager);
  const root = useRef(null);

  useEffect(() => {
    if (ready) return;
    if (typeof IntersectionObserver === 'undefined') {
      setReady(true);
      return;
    }
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (active && entries.some((entry) => entry.isIntersecting)) {
        setReady(true);
        observer.disconnect();
      }
    }, { root: root.current.closest('[data-log-scroll-id="page.content"]'), rootMargin: '600px' });
    observer.observe(root.current);
    return () => { active = false; observer.disconnect(); };
  }, [ready]);

  return (
    <div ref={root} data-relic-card-batch className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-3">
      {ready ? items.map(renderItem) : <div
        aria-hidden="true"
        className="relic-batch-placeholder col-span-full"
        style={{ '--rows': items.length, '--rows-md': Math.ceil(items.length / 2), '--rows-xl': Math.ceil(items.length / 3), '--rows-2xl': Math.ceil(items.length / 4) }} />}
    </div>
  );
}

// Keep offscreen reward rows and images out of the initial page. Merely making
// images lazy still constructs hundreds of cards and thousands of reward rows.
export default function RelicCardGrid({ items, renderItem, eager = false }) {
  const batches = [];
  for (let start = 0; start < items.length; start += BATCH_SIZE) {
    const batch = items.slice(start, start + BATCH_SIZE);
    batches.push(<RelicCardBatch key={batch[0].unique_name} items={batch} renderItem={renderItem} eager={eager && start === 0} />);
  }
  return <div className="space-y-3">
    {/* Reserve approximate rows until the batch approaches the scroll area. */}
    <style>{`
      .relic-batch-placeholder { height: calc(var(--rows) * 190px); }
      @media (min-width: 768px) { .relic-batch-placeholder { height: calc(var(--rows-md) * 190px); } }
      @media (min-width: 1280px) { .relic-batch-placeholder { height: calc(var(--rows-xl) * 190px); } }
      @media (min-width: 1536px) { .relic-batch-placeholder { height: calc(var(--rows-2xl) * 190px); } }
    `}</style>
    {batches}
  </div>;
}
