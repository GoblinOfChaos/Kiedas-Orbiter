import { useMemo, useState, useCallback, useEffect } from 'react';
import { Info, ExternalLink, Flag } from 'lucide-react';
import { codexDetailToAcquisition, fetchCodexDetail, isGenericAcquisition } from '../lib/codexSupplement';
import BugReporterModal from './BugReporterModal';
import { useUi } from '../contexts/UiContext';
import { useMonitoring } from '../contexts/MonitoringContext';
import { useWikiNavigation } from '../contexts/WikiNavigationContext';
import { event } from '../lib/logging/logger';
import { buildRelicRarityIndex } from '../lib/relicSources';
import { assembleAcquisitionDrawer, formatChance, getSourceLabel, splitUnconfirmed } from '../lib/acquisitionDrawerContract';
import BlueprintAcquisitionBox from './BlueprintAcquisitionBox';

export { formatChance, getSourceLabel, splitUnconfirmed, formatCredits, formatDuration } from '../lib/acquisitionDrawerContract';

/**
 * Manages which item's acquisition info is currently shown in the drawer.
 * Clicking the open item's own card again closes it; clicking a different
 * item's card swaps content without closing first - per the design spec's
 * interaction model (docs/superpowers/specs/2026-08-09-acquisition-info-drawer-design.md).
 */
export function useAcquisitionDrawer() {
  const [openKey, setOpenKey] = useState(null);
  // Returning from the wiki: the screen was unmounted, so its open drawer was
  // forgotten. Reopen the item the wiki link was opened from.
  const { pendingRestore, consumeRestore, currentScreen } = useWikiNavigation();
  useEffect(() => {
    if (pendingRestore && pendingRestore.screen === currentScreen) {
      setOpenKey(pendingRestore.itemKey);
      consumeRestore();
    }
  }, [pendingRestore, currentScreen, consumeRestore]);

  const toggle = useCallback((key) => {
    setOpenKey((prev) => (prev === key ? null : key));
  }, []);

  const close = useCallback(() => setOpenKey(null), []);

  return { openKey, toggle, close };
}

/**
 * Shared data layer for every acquisition-drawer presentation (Stable's
 * bottom drawer, and Preview's right-side panel/modal). Codex enrichment,
 * source sorting/filtering, and recipe/wiki resolution live here once so
 * each presentation only owns its own layout and interaction chrome.
 */
export function useAcquisitionDrawerData(item) {
  const { openWiki } = useWikiNavigation();
  const { t } = useUi();
  const { dropIndex, exportData } = useMonitoring();
  const rarityIndex = useMemo(() => buildRelicRarityIndex(exportData), [exportData]);
  const displayName = item?.displayName;
  const uniqueName = item?.uniqueName;
  const [codexInfo, setCodexInfo] = useState(null);
  const [codexLoading, setCodexLoading] = useState(false);
  const baseInfo = item?.info;

  useEffect(() => {
    if (!item || !uniqueName) return;
    event('drawer.recipe.summary', {
      item: displayName || uniqueName,
      has_recipe: !!baseInfo?.recipe,
      components: baseInfo?.recipe?.ingredients?.length || 0,
      part_sources: (baseInfo?.sources || []).filter((source) => source?.part).length,
    }, { level: 'info', screen: 'acquisition-drawer' });
  }, [uniqueName]);

  useEffect(() => {
    setCodexInfo(null);
    if (!uniqueName || !baseInfo || !isGenericAcquisition(baseInfo)) return undefined;
    let cancelled = false;
    setCodexLoading(true);
    fetchCodexDetail(uniqueName).then((detail) => {
      if (!cancelled) setCodexInfo(codexDetailToAcquisition(detail));
    }).finally(() => {
      if (!cancelled) setCodexLoading(false);
    });
    return () => { cancelled = true; };
  }, [uniqueName, baseInfo]);

  // Codex fallback responses contain only the enriched source/recipe data;
  // they do not carry the local resolver's wikiLink. Preserve the local link
  // when Codex replaces the base info so opening a generic drawer can never
  // crash the whole React tree.
  const info = codexInfo
    ? { ...baseInfo, ...codexInfo, wikiLink: codexInfo.wikiLink || baseInfo?.wikiLink }
    : baseInfo;
  const wikiLink = info?.wikiLink;

  const openWikiLink = () => {
    if (wikiLink?.url) openWiki(wikiLink.url, { label: displayName, itemKey: uniqueName });
  };

  return {
    ...assembleAcquisitionDrawer(item, { info, codexLoading, dropIndex, exportData, rarityIndex, t }),
    openWikiLink,
  };
}

export default function AcquisitionDrawer({ item, onClose }) {
  const { t, i18nData } = useUi();
  const [showReportModal, setShowReportModal] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState({});
  const { header: { displayName, uniqueName }, wikiLink, openWikiLink, recipe, displaySources, displayComponentSources, sourceStatus, blueprint, ingredients, blueprintCost, buildCost, buildDuration } = useAcquisitionDrawerData(item);

  if (!item) return null;

  // Stable-only bottom drawer. Preview uses PreviewAcquisitionDrawer
  // (src/preview/acquisition/) instead - see GitHub #110.
  const rootClassName = 'fixed bottom-0 left-0 right-0 z-40 bg-kronos-bg border-t border-white/10 shadow-[0_-8px_24px_rgba(0,0,0,0.4)]';
  const innerClassName = 'max-w-6xl mx-auto px-6 py-4';
  const sourcesGridClassName = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-40 overflow-y-auto';

  return (
    <div className={rootClassName}>
      <div className={innerClassName}>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Info size={16} className="text-kronos-accent" />
            <h3 className="text-sm font-black uppercase tracking-widest text-kronos-text">{displayName}</h3>
          </div>
          <button onClick={onClose} className="text-kronos-dim hover:text-kronos-text text-xs font-bold uppercase">
            {t('foundry.close')}
          </button>
        </div>

        {sourceStatus === 'vaulted' ?
          <p className="text-xs text-amber-400/90 italic">{t('acquisition_drawer.vaulted_no_source')}</p>
        : displaySources.length > 0 ?
          <div className={sourcesGridClassName}>
            {displaySources.map((s, i) => {
              const { text, unconfirmed } = splitUnconfirmed(getSourceLabel(s, t, i18nData));
              const groupKey = `${s.type}-${i}`;
              if (s.type.endsWith('-group')) {
                return <div key={groupKey} className="col-span-full px-3 py-2 rounded bg-black/30 border border-white/5">
                  <button type="button" className="w-full text-left text-xs text-kronos-text" aria-expanded={!!expandedGroups[groupKey]} onClick={() => setExpandedGroups((current) => ({ ...current, [groupKey]: !current[groupKey] }))}>
                    <span className="font-bold">{text}</span>
                  </button>
                  {expandedGroups[groupKey] && <div className="mt-2 space-y-2">
                    {s.sources.map((child, childIndex) => <div key={`${groupKey}-${childIndex}`} className="flex items-start justify-between gap-2 px-2 py-1 rounded bg-black/20">
                      <span className="block text-xs text-kronos-text whitespace-normal wrap-break-word">{getSourceLabel(child, t, i18nData)}</span>
                      {typeof child.chance === 'number' && <span className="text-[12px] font-bold text-kronos-accent shrink-0 ml-2">{formatChance(child.chance)}</span>}
                    </div>)}
                  </div>}
                </div>;
              }
              return (
                <div key={i} className="flex items-start justify-between gap-2 px-3 py-2 rounded bg-black/30 border border-white/5">
                  <div className="min-w-0">
                    {unconfirmed &&
                      <span className="inline-block mb-1 px-1.5 py-0.5 rounded text-[11px] font-bold uppercase tracking-wide text-amber-400 bg-amber-400/10 border border-amber-400/30">
                        {t('acquisition_drawer.unconfirmed_badge')}
                      </span>
                    }
                    <span className="block text-xs text-kronos-text whitespace-normal wrap-break-word">{text}</span>
                  </div>
                  {typeof s.chance === 'number' &&
                    <span className="text-[12px] font-bold text-kronos-accent shrink-0 ml-2">{formatChance(s.chance)}</span>
                  }
                </div>
              );
            })}
          </div>
        : sourceStatus === 'recipe' ? null : sourceStatus === 'loading' ?
          <p className="text-xs text-kronos-dim italic">{t('acquisition_drawer.checking_item_data')}</p>
        : <div className="flex items-center justify-between gap-3">
            <p className="text-xs text-kronos-dim italic">{t('acquisition_drawer.unresearched_route')}</p>
            <button
              onClick={() => setShowReportModal(true)}
              className="shrink-0 flex items-center gap-1.5 px-2.5 py-1 rounded text-[12px] font-bold uppercase tracking-wide text-kronos-accent border border-kronos-accent/30 hover:bg-kronos-accent/10"
            >
              <Flag size={11} />
              {t('acquisition_drawer.know_where_found')}
            </button>
          </div>
        }
        {displayComponentSources.length > 0 &&
          <div className="mt-3">
            <p className="mb-2 text-[11px] uppercase font-black text-kronos-dim">{t('acquisition_drawer.component_sources')}</p>
            <div className={sourcesGridClassName}>
              {displayComponentSources.map((s, i) => {
                const { text, unconfirmed } = splitUnconfirmed(`${s.part} - ${getSourceLabel(s, t, i18nData)}`);
                return (
                  <div key={i} className="flex items-start justify-between gap-2 px-3 py-2 rounded bg-black/30 border border-white/5">
                    <div className="min-w-0">
                      {unconfirmed && <span className="inline-block mb-1 px-1.5 py-0.5 rounded text-[11px] font-bold uppercase tracking-wide text-amber-400 bg-amber-400/10 border border-amber-400/30">{t('acquisition_drawer.unconfirmed_badge')}</span>}
                      <span className="block text-xs text-kronos-text whitespace-normal wrap-break-word">{text}</span>
                    </div>
                    {typeof s.chance === 'number' && <span className="text-[12px] font-bold text-kronos-accent shrink-0 ml-2">{formatChance(s.chance)}</span>}
                  </div>
                );
              })}
            </div>
          </div>
        }
        {displaySources.some((s) => splitUnconfirmed(getSourceLabel(s, t, i18nData)).unconfirmed) &&
          <p className="mt-2 text-[13px] text-amber-400/90 italic">
            {t('acquisition_drawer.unconfirmed_price_note')}
          </p>
        }

        {recipe &&
          <div className="mt-3 rounded bg-black/20 border border-white/5 px-3 py-2">
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-kronos-dim">
              {blueprintCost && <span>{t('acquisition_drawer.blueprint_label')} <strong className="text-kronos-text">{blueprintCost}</strong></span>}
              {buildCost && <span>{t('acquisition_drawer.build_label')} <strong className="text-kronos-text">{buildCost}</strong></span>}
              {buildDuration && <span>{t('acquisition_drawer.time_label')} <strong className="text-kronos-text">{buildDuration}</strong></span>}
              {recipe.rushCost > 0 && <span>{t('acquisition_drawer.rush_label')} <strong className="text-kronos-text">{recipe.rushCost} {t('ui.dashboard.platinum')}</strong></span>}
            </div>
            <BlueprintAcquisitionBox
              blueprint={blueprint}
              t={t}
              getSourceLabel={getSourceLabel}
              formatChance={formatChance}
              variant="stable"
            />
            {ingredients.length > 0 &&
              <div className="mt-2 flex flex-wrap gap-1.5">
            {ingredients.map(({ ingredient, drops }, i) => {
              return (
              <div key={`${ingredient.itemType || ingredient.name}-${i}`} className="rounded bg-white/5 px-2 py-1 text-[12px] text-kronos-text">
                <div className="flex items-start justify-between gap-2">
                  <span className="whitespace-normal wrap-break-word">{ingredient.count}x {ingredient.name}</span>
                </div>
                {drops?.length > 0 && <div className="mt-1 space-y-0.5 border-t border-white/5 pt-1">
                  <p className="text-[11px] uppercase font-black text-kronos-dim">{t('acquisition_drawer.how_to_obtain')}</p>
                  {drops.map((drop, dropIndex) => <div key={`${drop.location || 'source'}-${dropIndex}`} className="flex items-start justify-between gap-2 text-[11px] text-kronos-dim">
                    <span className="whitespace-normal wrap-break-word">{getSourceLabel(drop, t)}</span>
                    {typeof drop.chance === 'number' && <span className="shrink-0 font-black text-kronos-accent">{formatChance(drop.chance)}</span>}
                  </div>)}
                </div>}
              </div>
              );
            })}
              </div>
            }
          </div>
        }

        <button
          onClick={openWikiLink}
          className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-bold text-kronos-dim hover:text-kronos-accent transition-colors"
        >
          <ExternalLink size={12} />
          {wikiLink?.isDirect ? t('acquisition_drawer.view_wiki') : t('acquisition_drawer.search_wiki')}
        </button>
      </div>
      <BugReporterModal
        isOpen={showReportModal}
        onClose={() => setShowReportModal(false)}
        initialDescription={t('acquisition_drawer.bug_report_template', { displayName, uniqueName })}
      />
    </div>
  );
}
