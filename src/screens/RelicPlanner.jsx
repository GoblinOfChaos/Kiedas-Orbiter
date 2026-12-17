import { useState, useMemo, useEffect, useRef } from 'react';
import { Search, X, Trash2, Package, Sparkles } from 'lucide-react';
import { PageLayout, Card, Input, Button, MonitorState } from '../components/UI';
import { convertFileSrc, invoke } from '../lib/logging/tauri';
import { useMonitoring } from '../contexts/MonitoringContext';
import { getAllRelicRewards, getRelicCatalog, getPartObtainedStatus } from '../lib/relicParser';
import { useUi } from '../contexts/UiContext';
import { IS_PREVIEW } from '../lib/buildProfile';
import PreviewRelicPlannerLayout from '../components/PreviewRelicPlannerLayout';
import FarmingTargetAction from '../components/FarmingTargetAction';
import { compareText } from '../lib/textCompare';

export default function RelicPlanner() {
  const { t, locale } = useUi();
  const { inventoryData, exportData, isInventoryLoading } = useMonitoring();
  const [partSearch, setPartSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [partFilter, setPartFilter] = useState('all'); // 'all' | 'never-obtained' | 'missing'
  const [need, setNeed] = useState([]); // array of {uniqueName, name}
  const [ownershipFilter, setOwnershipFilter] = useState('all');
  const [iconsPath, setIconsPath] = useState('');
  const partScrollRef = useRef(null);
  const partRowRef = useRef(null);
  const [partWindow, setPartWindow] = useState({ scrollTop: 0, viewportHeight: 0, rowHeight: 0 });

  // Debounce search input to eliminate UI freezing while typing
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(partSearch);
    }, 120);
    return () => clearTimeout(timer);
  }, [partSearch]);

  useEffect(() => {
    invoke('get_icons_path').then((path) => setIconsPath(path)).catch(() => {});
  }, []);

  // Vanguard relics are Axi relics (owner ruling 2026-12-09), and there is no Vanguard.png.
  const iconSrc = (name) => iconsPath ? convertFileSrc(`${iconsPath}/${name === 'Vanguard' ? 'Axi' : name}.png`) : null;

  // Catalog of distinct prime parts
  const allParts = useMemo(() => {
    if (!exportData) return [];
    return getAllRelicRewards(exportData, locale)
      .filter((part) => part.isPrimePart || /Forma(?:Blueprint)?$/i.test(part.uniqueName || ''))
      .sort((a, b) => compareText(a.name, b.name));
  }, [exportData, locale]);

  const relicCatalog = useMemo(() => getRelicCatalog(exportData, locale), [exportData, locale]);

  // Pre-indexed owned relics by exact normalized key for instant O(1) matching
  const ownedRelics = useMemo(() => {
    const owned = new Map();
    for (const relic of inventoryData?.relics || []) {
      const baseName = (relic.name || '')
        .replace(new RegExp(`^${relic.era}\\s+`, 'i'), '')
        .replace(/\s+Relic$/i, '')
        .trim();
      const key = `${relic.era} ${baseName}`;
      const ownedCount = Object.values(relic.refinements || {}).reduce((sum, count) => sum + (count || 0), 0);
      owned.set(key.toLowerCase(), { ...relic, ownedCount, era: relic.era, name: baseName });
    }
    return owned;
  }, [inventoryData]);

  // Fast memoized per-part ownership statuses
  const partStatuses = useMemo(() => {
    if (!allParts.length) return new Map();
    return new Map(allParts.map((p) => [
      p.uniqueName,
      getPartObtainedStatus(p.uniqueName, p.name, inventoryData, exportData, locale),
    ]));
  }, [allParts, inventoryData, exportData, locale]);

  const getPartStatus = (uniqueName) => partStatuses.get(uniqueName) || { directOwned: false, everObtained: false, hasEnough: false, need: 1 };

  const filteredParts = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    let parts = q ? allParts.filter((p) => p.name.toLowerCase().includes(q)) : allParts;
    if (partFilter === 'never-obtained') {
      parts = parts.filter((p) => !getPartStatus(p.uniqueName).everObtained);
    } else if (partFilter === 'missing') {
      parts = parts.filter((p) => !getPartStatus(p.uniqueName).hasEnough);
    }
    return parts;
  }, [allParts, debouncedSearch, partFilter, partStatuses]);

  // The picker owns its scroll container, so measure that element directly.
  // The button's rendered height is observed instead of assuming a row size;
  // the existing space-y-1 contributes a 4px gap between adjacent rows.
  useEffect(() => {
    const container = partScrollRef.current;
    if (!container) return;

    const measure = () => {
      const rowHeight = partRowRef.current?.getBoundingClientRect().height || 0;
      setPartWindow((previous) => {
        const next = { scrollTop: container.scrollTop, viewportHeight: container.clientHeight, rowHeight };
        return previous.scrollTop === next.scrollTop && previous.viewportHeight === next.viewportHeight && previous.rowHeight === next.rowHeight ? previous : next;
      });
    };

    measure();
    let resizeTimer = null;
    const scheduleMeasure = () => {
      if (resizeTimer !== null) return;
      resizeTimer = setTimeout(() => {
        resizeTimer = null;
        measure();
      }, 50);
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(container);
    if (partRowRef.current) observer.observe(partRowRef.current);
    container.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      container.removeEventListener('scroll', measure);
    };
  }, [filteredParts.length]);

  const needKeys = useMemo(() => new Set(need.map((n) => n.uniqueName)), [need]);

  const addPart = (part) => {
    if (needKeys.has(part.uniqueName)) return;
    setNeed((prev) => [...prev, part]);
  };
  const removePart = (uniqueName) => {
    setNeed((prev) => prev.filter((n) => n.uniqueName !== uniqueName));
  };
  const clearNeed = () => setNeed([]);

  const addAllMissing = () => {
    const statuses = allParts.map((p) => ({ part: p, status: getPartStatus(p.uniqueName) }));
    const toAdd = statuses.filter(({ part, status }) => {
      if (needKeys.has(part.uniqueName)) return false;
      return !status.hasEnough;
    }).map(({ part }) => part);
    if (toAdd.length) setNeed((prev) => [...prev, ...toAdd]);
  };

  const addNeverObtained = () => {
    const statuses = allParts.map((p) => ({ part: p, status: getPartStatus(p.uniqueName) }));
    const toAdd = statuses.filter(({ part, status }) => !needKeys.has(part.uniqueName) && !status.everObtained).map(({ part }) => part);
    if (toAdd.length) setNeed((prev) => [...prev, ...toAdd]);
  };

  // Instant O(1) Relic Matching Loop
  const results = useMemo(() => {
    if (!relicCatalog.length || needKeys.size === 0) return [];
    const out = [];
    for (const relic of relicCatalog) {
      const lookupKey = `${relic.era} ${relic.name}`.toLowerCase();
      const owned = ownedRelics.get(lookupKey) || ownedRelics.get(relic.key.toLowerCase()) || ownedRelics.get(`${relic.era} ${relic.name} relic`.toLowerCase());
      const ownedCount = owned?.ownedCount || 0;
      if (ownershipFilter === 'owned' && ownedCount === 0) continue;
      if (ownershipFilter === 'unowned' && ownedCount > 0) continue;
      const matches = (relic.rewards || []).filter((rw) => needKeys.has(rw.uniqueName));
      if (matches.length === 0) continue;
      out.push({
        key: relic.key,
        name: relic.name,
        era: relic.era,
        ownedCount,
        matches,
        vaulted: relic.vaulted,
      });
    }
    out.sort((a, b) => (b.matches.length - a.matches.length) || (b.ownedCount - a.ownedCount));
    return out;
  }, [relicCatalog, ownedRelics, needKeys, ownershipFilter]);

  const ownedShown = results.filter((r) => r.ownedCount > 0).length;
  const ownedParts = [...partStatuses.values()].filter((status) => status.directOwned).length;
  const partRowGap = 4;
  const partRowStride = partWindow.rowHeight > 0 ? partWindow.rowHeight + partRowGap : 1;
  const firstPartIndex = partWindow.rowHeight > 0
    ? Math.max(0, Math.floor(partWindow.scrollTop / partRowStride) - 3)
    : 0;
  const lastPartIndex = partWindow.rowHeight > 0
    ? Math.min(filteredParts.length, Math.ceil((partWindow.scrollTop + partWindow.viewportHeight) / partRowStride) + 3)
    : Math.min(filteredParts.length, 1);
  const windowedParts = filteredParts.slice(firstPartIndex, lastPartIndex);
  const partsContentHeight = filteredParts.length > 0
    ? filteredParts.length * partWindow.rowHeight + Math.max(0, filteredParts.length - 1) * partRowGap
    : 0;

  if (isInventoryLoading) return <PageLayout title={t('nav.relic-planner')}><MonitorState isLoading className="py-20" /></PageLayout>;

  return (
    <PageLayout title={t('nav.relic-planner')} subtitle={t('relic_planner.subtitle')}>
      <PreviewRelicPlannerLayout enabled={IS_PREVIEW}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4" data-preview-relic-planner-stats={IS_PREVIEW ? '' : undefined}>
        {[
          { label: t('relic_planner.stat_prime_parts'), value: allParts.length, icon: Package },
          { label: t('relic_planner.stat_selected'), value: need.length, icon: Sparkles },
          { label: t('relic_planner.stat_owned_matches'), value: `${ownedShown}/${results.length}`, icon: Package },
        ].map((s) => {
          const Icon = s.icon;
          return (
            <Card key={s.label} className="p-3 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-kronos-accent/10 flex items-center justify-center shrink-0">
                <Icon size={18} className="text-kronos-accent" />
              </div>
              <div>
                <p className="text-[10px] uppercase font-black tracking-wider text-kronos-dim">{s.label}</p>
                <p className="text-base font-black text-kronos-text">{s.value}</p>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Each card's maxHeight was a fixed 640px - taller than the visible
          area on shorter windows once the title bar + stats row above are
          accounted for, so the outer page had to scroll to reach the "need"
          card's action buttons even though its own internal layout (scroll
          list + buttons pinned below) was already correct (GitHub issue
          #109). `min(640px, calc(100vh - 260px))` caps it to whatever's
          actually visible instead, so the card's own internal scroll area
          shrinks first and the buttons stay in view. */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)] gap-3 min-w-0" data-preview-relic-planner-workspace={IS_PREVIEW ? '' : undefined}>
        {/* Left: part picker */}
        <Card glow className="p-3 flex flex-col min-h-0 min-w-0 overflow-hidden" style={{ maxHeight: 'min(640px, calc(100vh - 260px))' }} data-preview-relic-planner-panel={IS_PREVIEW ? 'picker' : undefined}>
          <div className="flex items-center justify-between mb-2" data-preview-relic-planner-heading={IS_PREVIEW ? '' : undefined}>
            <h2 className="text-xs font-black uppercase tracking-widest text-kronos-dim">{t('relic_picker.prime_parts')}</h2>
            <span className="text-[10px] font-black text-kronos-accent">{ownedParts} owned</span>
          </div>
          <div className="relative mb-2">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-kronos-dim" size={14} />
            <Input placeholder={t('relic_planner.search_placeholder')} value={partSearch} onChange={(e) => setPartSearch(e.target.value)} className="pl-9 h-9 text-xs" />
          </div>
          <div className="flex gap-1 mb-2 p-1 bg-black/20 rounded-lg border border-white/5" data-preview-relic-planner-rail={IS_PREVIEW ? 'parts' : undefined}>
            {[
              { id: 'all', label: t('mods.cat_all') },
              { id: 'never-obtained', label: t('relic_planner.filter_never_obtained') },
              { id: 'missing', label: t('relic_planner.filter_missing') },
            ].map((f) => (
              <button
                key={f.id}
                onClick={() => setPartFilter(f.id)}
                className={`flex-1 px-2 py-1 rounded text-[10px] font-black uppercase transition-all ${partFilter === f.id ? 'bg-kronos-accent text-kronos-bg' : 'text-kronos-dim hover:text-white hover:bg-white/5'}`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div ref={partScrollRef} className="flex-1 overflow-y-auto min-h-0 space-y-1 pr-1 custom-scrollbar">
            <div style={{ height: partsContentHeight }} className="relative">
              <div className="absolute inset-x-0 top-0 space-y-1" style={{ transform: `translateY(${firstPartIndex * partRowStride}px)` }}>
                {windowedParts.map((p, index) => {
                  const owned = getPartStatus(p.uniqueName).directOwned;
                  return (
                    <button
                      ref={index === 0 ? partRowRef : undefined}
                      key={p.uniqueName}
                      onClick={() => addPart(p)}
                      disabled={needKeys.has(p.uniqueName)}
                      className={`w-full flex items-center gap-2 text-left px-2.5 py-1.5 rounded-lg text-xs transition-colors ${needKeys.has(p.uniqueName) ? 'bg-kronos-accent/10 text-kronos-dim' : 'text-kronos-text hover:bg-white/5'}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${owned ? 'bg-green-400' : 'bg-white/15'}`} />
                      <span className="truncate flex-1">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </Card>

        {/* Middle: need list */}
        <Card glow className="p-3 flex flex-col min-h-0 min-w-0 overflow-hidden" style={{ maxHeight: 'min(640px, calc(100vh - 260px))' }} data-preview-relic-planner-panel={IS_PREVIEW ? 'need' : undefined}>
          <div className="flex items-center justify-between mb-2" data-preview-relic-planner-heading={IS_PREVIEW ? '' : undefined}>
            <h2 className="text-xs font-black uppercase tracking-widest text-kronos-dim">{t('relic_planner.need_list')}</h2>
            <span className="text-[10px] font-black text-kronos-accent">{t('relic_planner.selected_count', { n: need.length })}</span>
          </div>
          <div className="flex-1 overflow-y-auto space-y-1 min-h-0 mb-3 custom-scrollbar">
            {need.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center gap-2 py-10 px-3">
                <Sparkles size={22} className="text-kronos-dim/60" />
                <p className="text-xs text-kronos-dim italic">{t('relic_planner.add_parts_hint')}</p>
              </div>
            ) : (
              need.map((n) => (
                <div key={n.uniqueName} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-black/20 border border-white/5">
                  <span className="text-xs text-kronos-text truncate">{n.name}</span>
                  {IS_PREVIEW && <FarmingTargetAction item={{ uniqueName: n.uniqueName, name: n.name }} />}
                  <button onClick={() => removePart(n.uniqueName)} aria-label={IS_PREVIEW ? t('relic_planner.remove_part', { name: n.name }) : undefined} className="text-kronos-dim hover:text-red-400 shrink-0">
                    <X size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="flex flex-col gap-2" data-preview-relic-planner-actions={IS_PREVIEW ? '' : undefined}>
            <div className="flex gap-2">
              <Button onClick={clearNeed} className="flex-1 text-xs" variant="secondary">
                <Trash2 size={12} className="mr-1" /> {t('relic_planner.clear_button')}
              </Button>
            </div>
            <Button onClick={addAllMissing} className="text-xs w-full" variant="secondary" title={t('relic_planner.add_all_missing_title')}>
              {t('relic_planner.add_all_missing_button')}
            </Button>
            <Button onClick={addNeverObtained} className="text-xs w-full" variant="secondary" title={t('relic_planner.add_never_obtained_title')}>
              {t('relic_planner.add_never_obtained_button')}
            </Button>
          </div>
        </Card>

        {/* Right: matching relics */}
        <Card glow className="p-3 flex flex-col min-h-0 min-w-0 overflow-hidden" style={{ maxHeight: 'min(640px, calc(100vh - 260px))' }} data-preview-relic-planner-panel={IS_PREVIEW ? 'results' : undefined}>
          <div className="flex items-center justify-between mb-2" data-preview-relic-planner-heading={IS_PREVIEW ? '' : undefined}>
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-black uppercase tracking-widest text-kronos-dim">{t('relic_planner.best_relics')}</h2>
              {need.length > 0 && <span className="px-1.5 py-0.5 rounded bg-kronos-accent/10 text-kronos-accent text-[9px] font-black">{results.length}</span>}
            </div>
            <div className="flex items-center gap-1 p-1 bg-black/20 rounded-xl border border-white/5" data-preview-relic-planner-rail={IS_PREVIEW ? 'ownership' : undefined}>
              {[
                { id: 'all', label: t('relics.ownership_all') },
                { id: 'owned', label: t('relics.ownership_owned') },
                { id: 'unowned', label: t('relics.ownership_unowned') },
              ].map((opt) => (
                <button key={opt.id} type="button" onClick={() => setOwnershipFilter(opt.id)} className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-colors ${ownershipFilter === opt.id ? 'bg-kronos-accent text-kronos-bg' : 'text-kronos-dim hover:text-white hover:bg-white/5'}`}>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          {need.length === 0 ? (
            <p className="text-xs text-kronos-dim italic">{t('relic_planner.add_parts_hint')}</p>
          ) : (
            <>
              <div className="flex-1 overflow-y-auto space-y-2 min-h-0 custom-scrollbar">
                {results.map((r) => (
                  <div key={r.key} className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-white/5 bg-white/2" data-preview-relic-planner-result={IS_PREVIEW ? '' : undefined}>
                    <div className="w-10 h-10 rounded-lg bg-kronos-accent/10 flex items-center justify-center shrink-0">
                      {iconSrc(r.era) ? <img src={iconSrc(r.era)} alt="" className="w-6 h-6 object-contain opacity-90" /> : <Package size={16} className="text-kronos-accent" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-kronos-text truncate">{r.era} {r.name}</span>
                        {r.ownedCount > 0 && (
                          <span className="text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-green-500/10 text-green-400 border border-green-500/25 shrink-0">{r.ownedCount} owned</span>
                        )}
                        {r.vaulted === true && (
                          <span className="text-[9px] font-black uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 shrink-0">{t('relics.vaulted')}</span>
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {r.matches.map((m) => (
                          <span key={m.uniqueName} className="text-[10px] font-bold text-kronos-accent bg-kronos-accent/10 border border-kronos-accent/20 rounded px-1.5 py-0.5">
                            {m.name}
                          </span>
                        ))}
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-kronos-dim shrink-0 font-mono">{t('relic_planner.needed_count', { n: r.matches.length })}</span>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-kronos-dim mt-2 pt-2 border-t border-white/5" data-preview-relic-planner-summary={IS_PREVIEW ? '' : undefined}>
                {t('relic_planner.match_summary', { matches: results.length, owned: ownedShown, notOwned: results.length - ownedShown })}
              </p>
            </>
          )}
        </Card>
      </div>
      </PreviewRelicPlannerLayout>
    </PageLayout>
  );
}
