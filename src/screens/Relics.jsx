import { usePanelClosingRule } from '../lib/panelClosingRule';
/**
 * Relics.jsx
 *
 * Displays owned Void Relics and their reward pools.
 *
 * DATA FLOW
 * ─────────────────────────────────────────
 * 1. MonitoringContext provides the parsed inventory (including relics).
 * 2. This file groups and filters the relics by Era (Lith, Meso, Neo, Axi, Requiem)
 *    and refinement quality.
 *
 * FEATURES
 * ─────────────────────────────────────────
 * - Search by relic name or reward name (e.g., "Glaive prime").
 * - Filter by Era and refinement status.
 * - Displays all four refinement tiers for each relic in a single card.
 */
import { useState, useMemo, useEffect, useCallback, useLayoutEffect, useRef } from 'react';
import { useUi } from '../contexts/UiContext'
import { Search, AlertCircle, Zap, TrendingUp, Coins, ArrowUpDown } from 'lucide-react';
import { PageLayout, Input, Card, Tabs, MonitorState, Select } from '../components/UI';
import { useMonitoring } from '../contexts/MonitoringContext';
import { convertFileSrc, invoke } from '../lib/logging/tauri';
import { getRelicEV, getRelicCatalog, getRelicRewardChance } from '../lib/relicParser';
import { sortByChanceDesc } from '../lib/chanceSort';
import { getAcquisitionInfo } from '../lib/acquisitionInfo';
import { loadAcquisitionData } from '../lib/acquisitionData';
import AcquisitionDrawer, { useAcquisitionDrawer } from '../components/AcquisitionDrawer';
import PreviewAcquisitionDrawer from '../preview/acquisition/PreviewAcquisitionDrawer';
import ItemImage from '../components/ItemImage';
import { IS_PREVIEW } from '../lib/buildProfile';
import PreviewRelicsLayout from '../components/PreviewRelicsLayout';
import { useSidePanelRoom } from '../lib/useSidePanelRoom';
import RelicCardGrid from '../components/RelicCardGrid';
import { compareTextNumeric } from '../lib/textCompare';

const ERA_ORDER = ['Lith', 'Meso', 'Neo', 'Axi', 'Vanguard', 'Requiem', 'Omnia'];
const QUALITY_ORDER = ['Intact', 'Exceptional', 'Flawless', 'Radiant'];

export default function Relics() {
  const { t } = useUi()
  const { inventoryData, exportData, isInventoryLoading, allPrices, isPriceLoading, priceFetchProgress, dropIndex, recipeResultIndex, exaltedWeaponIndex, marketIndex, alwaysAvailableIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, glyphSupplementIndex, wikiBlueprintIndex, wikiResearchIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, relicStateIndex, exportVendorIndex, exportComponentIndex, ExportImages } = useMonitoring();
  const [acquisitionOverrides, setAcquisitionOverrides] = useState(null);
  useEffect(() => {
    invoke('read_file_bytes', { relative: 'data/assets/data/acquisition_overrides.json' })
      .then((bytes) => setAcquisitionOverrides(JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)))))
      .catch(() => setAcquisitionOverrides({ components: {}, mods: {} }));
  }, []);
  const { openKey, toggle, close } = useAcquisitionDrawer();
  usePanelClosingRule({ open: !!openKey, onClose: close, cardSelector: '[data-preview-relic-card]', enabled: IS_PREVIEW, escape: false });
  const [searchQuery, setSearchQuery] = useState('');
  const pageScrollRef = useRef(null);
  const [ownershipFilter, setOwnershipFilter] = useState('all'); // 'all' | 'owned' | 'unowned'
  const [vaultedFilter, setVaultedFilter] = useState('all'); // 'all' | 'vaulted' | 'unvaulted'
  const [activeEra, setActiveEra] = useState('All');
  const [activeQuality, setActiveQuality] = useState('All');
  const [sortMode, setSortMode] = useState('name'); // 'name' | 'ducat' | 'plat'
  const [sortOrder, setSortOrder] = useState('desc'); // 'asc' | 'desc'
  const [evRefinementOverride, setEvRefinementOverride] = useState('Intact'); // quality
  const [uiPath, setUiPath] = useState('');
  const [iconsPath, setIconsPath] = useState('');
  useLayoutEffect(() => {
    pageScrollRef.current?.scrollTo({ top: 0 });
  }, [searchQuery, ownershipFilter, vaultedFilter, activeEra, activeQuality, sortMode, sortOrder]);
  // Measured width of the section hosting the card list (reported by
  // PreviewRelicsLayout's ResizeObserver) - drives the item panel's room
  // decision below.
  const [sectionWidth, setSectionWidth] = useState(0);

  useEffect(() => {invoke('get_ui_path').then((p) => setUiPath(p)).catch(() => {});}, []);
  useEffect(() => {invoke('get_icons_path').then((p) => setIconsPath(p)).catch(() => {});}, []);

  const ownedRelics = inventoryData?.relics ?? [];

  // Same hashed-asset resolution the inventory parser uses for owned relics,
  // so a catalog-only (unowned) relic resolves the identical artwork.
  const relicIconUrl = useCallback((icon) => {
    if (!icon) return null;
    const path = icon.startsWith('/') ? icon : `/${icon}`;
    const hash = ExportImages?.[path]?.contentHash;
    return hash
      ? `asset-cache://content.warframe.com/PublicExport${path}!${hash}`
      : `asset-cache://browse.wf${path}`;
  }, [ExportImages]);

  // When showing unowned relics too, merge the full catalog (every relic
  // the game has, per getRelicCatalog) with owned data - inventory parsing
  // only ever produces relics the account actually has.
  const relics = useMemo(() => {
    if (ownershipFilter === 'owned' || !exportData) return ownedRelics;
    // Prefer the real DE `code` field (inventoryParser.js) over re-parsing
    // the display string - string-parsing "Lith A10 Relic" back apart with
    // regex was the root cause of some relics (varies by exact name/era
    // formatting) silently failing to match the catalog and vanishing under
    // ownership filters. Fall back to the old regex only for any owned-relic
    // row that predates this field (shouldn't happen post-rebuild, kept as
    // a safety net, not a primary path).
    const ownedByKey = new Map(ownedRelics.map((r) => {
      const category = r.code || (r.name || '').replace(new RegExp(`^${r.era}\\s+`, 'i'), '').replace(/\s+Relic$/i, '').trim();
      return [`${r.era} ${category}`, r];
    }));
    const catalogRelics = getRelicCatalog(exportData, 'en').map((c) => {
      const key = `${c.era} ${c.name}`;
      const existing = ownedByKey.get(key);
      if (existing) {
        ownedByKey.delete(key);
        return { ...existing, image: existing.image || relicIconUrl(c.icon), vaulted: c.vaulted };
      }
      return {
        unique_name: c.uniqueName,
        name: `${c.era} ${c.name} Relic`,
        era: c.era,
        description: '',
        image: relicIconUrl(c.icon),
        category: 'relics',
        refinements: { Intact: 0, Exceptional: 0, Flawless: 0, Radiant: 0 },
        rewards: c.rewards,
        owned: false,
        vaulted: c.vaulted,
      };
    });
    // getRelicCatalog only covers Lith/Meso/Neo/Axi (Requiem-named entries in
    // that export table are T5 mod tables, not Prime relics, so it excludes
    // them on purpose) - any owned relic left unmatched here (e.g. Requiem)
    // would otherwise disappear entirely once the catalog replaces the
    // owned-only list, instead of just missing its "unowned" placeholders.
    return [...catalogRelics, ...ownedByKey.values()];
  }, [ownedRelics, exportData, ownershipFilter, relicIconUrl]);

  const baseFiltered = useMemo(() => {
    const search = searchQuery.toLowerCase().split(/\s+/).filter((w) => w.length > 0);
    return relics.filter((r) => {
      const matchOwnership = ownershipFilter === 'all' || (ownershipFilter === 'owned' ? r.owned : !r.owned);
      if (!matchOwnership) return false;

      const matchVaulted = vaultedFilter === 'all'
        || (vaultedFilter === 'vaulted' && r.vaulted === true)
        || (vaultedFilter === 'unvaulted' && r.vaulted === false);
      if (!matchVaulted) return false;

      const matchEra = activeEra === 'All' || r.era === activeEra;
      if (!matchEra) return false;

      const matchQuality = activeQuality === 'All'
        || (activeQuality === 'has_refinements' && r.refinements && ((r.refinements.Exceptional ?? 0) > 0 || (r.refinements.Flawless ?? 0) > 0 || (r.refinements.Radiant ?? 0) > 0))
        || (r.refinements && (r.refinements[activeQuality] ?? 0) > 0);
      if (!matchQuality) return false;

      if (search.length === 0) return true;

      const matchName = search.every((word) => r.name.toLowerCase().includes(word));
      const matchRewards = r.rewards?.some((rw) =>
        search.every((word) => rw.name.toLowerCase().includes(word))
      );

      return matchName || matchRewards;
    });
  }, [relics, ownershipFilter, vaultedFilter, activeEra, activeQuality, searchQuery]);

  const grouped = useMemo(() => {
    // 1. Prepare data with EV for sorting
    const enriched = baseFiltered.map((relic) => {
      const sortedRewards = sortByChanceDesc([...(relic.rewards || [])]
        .map((reward, index) => ({ reward, index }))
        .sort((a, b) => {
          const aTier = Number.isFinite(a.reward.tier) ? a.reward.tier : null;
          const bTier = Number.isFinite(b.reward.tier) ? b.reward.tier : null;
          if (aTier == null || bTier == null) return a.index - b.index;
          return aTier - bTier || a.index - b.index;
        })
        .map(({ reward }) => reward)
        .map((r) => ({
        ...r,
        plat: allPrices[r.uniqueName] ?? 0
      })), (reward) => getRelicRewardChance(reward, evRefinementOverride, relic.rewards || []));

      const evRefinement = evRefinementOverride;

      const evPlat = getRelicEV(sortedRewards, evRefinement, 'plat');
      const evDucats = getRelicEV(sortedRewards, evRefinement, 'ducats');

      // Refinement Gain (Radiant - Intact)
      const evPlatIntact = getRelicEV(sortedRewards, 'Intact', 'plat');
      const evPlatRadiant = getRelicEV(sortedRewards, 'Radiant', 'plat');
      const evDucatsIntact = getRelicEV(sortedRewards, 'Intact', 'ducats');
      const evDucatsRadiant = getRelicEV(sortedRewards, 'Radiant', 'ducats');

      const platGain = evPlatRadiant - evPlatIntact;
      const ducatGain = evDucatsRadiant - evDucatsIntact;
      const relicPlat = allPrices[relic.unique_name] ?? 0;

      return { ...relic, evPlat, evDucats, platGain, ducatGain, relicPlat, sortedRewards, evRefinement };
    });

    // 2. Sort
    enriched.sort((a, b) => {
      let res = 0;
      if (sortMode === 'ducat') res = b.evDucats - a.evDucats;else
      if (sortMode === 'plat') res = b.evPlat - a.evPlat;else
      if (sortMode === 'ducat_gain') res = b.ducatGain - a.ducatGain;else
      if (sortMode === 'plat_gain') res = b.platGain - a.platGain;else
      res = compareTextNumeric(a.name, b.name);

      return sortOrder === 'desc' ? res : -res;
    });

    // 3. Group
    if (sortMode === 'name') {
      return enriched.reduce((acc, relic) => {
        const era = relic.era || 'Other';
        if (!acc[era]) acc[era] = [];
        acc[era].push(relic);
        return acc;
      }, {});
    } else {
      const SORT_LABEL_KEYS = {
        ducat: 'relics.sort_label_ducat',
        plat: 'relics.sort_label_plat',
        ducat_gain: 'relics.sort_label_ducat_gain',
        plat_gain: 'relics.sort_label_plat_gain'
      };
      const sortLabel = t(SORT_LABEL_KEYS[sortMode] || 'mods.sort_name');
      const orderLabel = sortOrder === 'desc' ? t('relics.order_descending') : t('relics.order_ascending');
      return { [t('relics.sorted_by_group', { label: sortLabel, order: orderLabel })]: enriched };
    }
  }, [baseFiltered, sortMode, sortOrder, allPrices, evRefinementOverride, activeQuality, t]);

  const totalFilteredGroups = baseFiltered.length;
  const totalFilteredItems = baseFiltered.reduce((s, r) => s + Object.values(r.refinements || {}).reduce((a, b) => a + b, 0), 0);

  const openItem = useMemo(() => {
    if (!openKey) return null;
    const allGrouped = Object.values(grouped).flat();
    const item = allGrouped.find((r) => r.unique_name === openKey);
    if (!item) return null;
    // item.unique_name is a synthetic display key ("Meso N17") for owned
    // relics (see inventoryParser.js's relicGroups comment) - acquisition
    // lookups (vaulted status, drop sources) need the genuine DE path,
    // carried separately as real_unique_name. Falls back to unique_name for
    // catalog-only (unowned) relics, which never have a real_unique_name.
    const info = getAcquisitionInfo(item.real_unique_name || item.unique_name, item.name, dropIndex, acquisitionOverrides, recipeResultIndex, marketIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, exportVendorIndex, alwaysAvailableIndex, glyphSupplementIndex, wikiBlueprintIndex, wikiResearchIndex, relicStateIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, exaltedWeaponIndex, exportComponentIndex);
    // Vaulted relics genuinely have no active drop source - say so
    // explicitly instead of showing whatever getAcquisitionInfo returns.
    // Previously only suppressed the generic "no specific source known"
    // fallback (when info.sources was empty), but dropIndex (DropsAll.json)
    // isn't itself vault-aware and can still carry stale/historical Star
    // Chart drop entries for a relic that's since been vaulted - always
    // check vaulted status first and override regardless of what sources
    // came back, rather than only as a fallback for the empty case
    // (GitHub issue #109, Fix Group B).
    if (item.vaulted === true) {
      // TASK-172: keep non-drop sources (Varzia sells vaulted relics for Aya
      // via Prime Resurgence); drop only the stale drop-table rows above.
      return { uniqueName: item.unique_name, displayName: item.name, image: item.image, category: item.era, owned: item.owned, info: { ...info, sources: (info.sources || []).filter((source) => source?.type !== 'drop' && source?.type !== 'relic'), vaulted: true } };
    }
    return { uniqueName: item.unique_name, displayName: item.name, image: item.image, category: item.era, owned: item.owned, info };
  }, [openKey, grouped, dropIndex, acquisitionOverrides, recipeResultIndex, marketIndex, alwaysAvailableIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, glyphSupplementIndex, wikiBlueprintIndex, wikiResearchIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, relicStateIndex, exportVendorIndex, exportComponentIndex]);

  // TASK-131: when the section is wide enough to hold the item panel plus a
  // card column, the panel opens side-by-side (no backdrop): the list
  // reserves a right gap equal to the panel width and re-flows so no card
  // sits under it. Otherwise the panel keeps today's floating-overlay
  // behaviour (backdrop + focus trap).
  const { reserve: panelReserve, sideBySide } = useSidePanelRoom({ enabled: IS_PREVIEW, open: !!openItem, sectionWidth });

  // After an item opens (or the reserve re-flows the list), scroll its card
  // into view inside the page scroll area so it stays fully visible in the
  // part of the list the open panel does not cover. Look the open card
  // up in the document - only one element carries the marker.
  const panelItemOpen = !!openItem;
  useLayoutEffect(() => {
    if (!IS_PREVIEW || !panelItemOpen) return;
    const card = document.querySelector('[data-preview-relic-open]');
    if (card) card.scrollIntoView({ block: 'nearest' });
  }, [IS_PREVIEW, panelItemOpen, openKey, panelReserve]);

  // Owner ruling 2026-12-09: Vanguard relics are Axi relics; there is no Vanguard.png, so the Vanguard era uses the Axi picture.
  const iconSrc = (name) => iconsPath ? convertFileSrc(`${iconsPath}/${String(name === 'Vanguard' ? 'Axi' : name).replace(/^\/+/, '')}.png`) : null;

  const eraTabs = ['All', ...ERA_ORDER, 'Other'].
  filter((e) => e === 'All' || relics.some((r) => r.era === e)).
  map((e) => ({
    id: e,
    label: e === 'All' ? t('relics.era_all') : e === 'Other' ? t('relics.era_other') : e,
    icon: e !== 'All' && e !== 'Other' ? iconSrc(e) : null
  }));

  const qualityTabs = [
    { id: 'All', label: t('relics.quality_all') },
    { id: 'Intact', label: t('relics.quality_intact') },
    { id: 'has_refinements', label: t('relics.refined_tab') },
    { id: 'Exceptional', label: t('relics.quality_exceptional') },
    { id: 'Flawless', label: t('relics.quality_flawless') },
    { id: 'Radiant', label: t('relics.quality_radiant') },
  ];

  const renderHeaderPanel = () =>
  <div className="flex flex-col gap-4" data-preview-relics-header={IS_PREVIEW ? '' : undefined}>
      <div className={IS_PREVIEW ? "flex flex-wrap items-center gap-3 preview-relics-primary-controls" : "flex flex-wrap items-center gap-3"} data-preview-relics-primary-controls={IS_PREVIEW ? '' : undefined}>
        {/* Search Bar */}
        <div className="relative flex-1 min-w-[200px] group" data-preview-relics-search={IS_PREVIEW ? '' : undefined}>
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-kronos-dim group-focus-within:text-kronos-accent transition-colors" size={18} />
          <Input
          placeholder={t('relics.search')}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="pl-12 bg-black/20 border-white/5 h-[42px]" />
        
        </div>

        {/* Ownership Filter */}
        <div className="flex items-center gap-1.5 p-1 bg-black/20 rounded-xl border border-white/5 h-[42px] px-2" data-preview-relics-ownership={IS_PREVIEW ? '' : undefined}>
          {[
            { id: 'all', label: t('relics.ownership_all') },
            { id: 'owned', label: t('relics.ownership_owned') },
            { id: 'unowned', label: t('relics.ownership_unowned') },
          ].map((opt) => (
            <button
              key={opt.id}
              onClick={() => setOwnershipFilter(opt.id)}
              className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase transition-all ${ownershipFilter === opt.id ? 'bg-kronos-accent text-kronos-bg shadow-[0_0_10px_rgba(var(--kronos-accent-rgb),0.3)]' : 'text-kronos-dim hover:text-white hover:bg-white/5'}`}>
              {opt.label}
            </button>
          ))}
        </div>

        {/* Refinement Override (for EV calculation) */}
        <div className="flex items-center gap-1.5 p-1 bg-black/20 rounded-xl border border-white/5 h-[42px] px-2" data-preview-relics-target={IS_PREVIEW ? '' : undefined}>
          <div className="px-2 flex items-center gap-2 border-r border-white/5 h-6">
            <Zap size={14} className="text-kronos-dim" />
            <span className="text-[10px] font-black uppercase text-kronos-dim tracking-wider">{t('relics.target')}</span>
          </div>
          <div className="flex gap-1">
            {QUALITY_ORDER.map((q) =>
          <button
            key={q}
            onClick={() => setEvRefinementOverride(q)}
            className={`w-7 h-7 rounded-lg text-[10px] font-black uppercase transition-all ${evRefinementOverride === q ? 'bg-kronos-accent text-kronos-bg shadow-[0_0_10px_rgba(var(--kronos-accent-rgb),0.3)]' : 'text-kronos-dim hover:text-white'}`}
            title={q}>
            
                {q.charAt(0)}
              </button>
          )}
          </div>
        </div>
      </div>

      {/* `overflow-x-auto` without `flex-wrap` - was previously combined with
          flex-wrap, which wrapped this row onto multiple lines before the
          scroll behavior ever had a chance to engage, consuming up to half
          the screen's vertical space on narrower windows (GitHub issue
          #109). Each rail below still fits on one line at any width; a
          horizontal scrollbar appears instead of vertical stacking. */}
      <div className={IS_PREVIEW ? "flex items-center gap-4 overflow-x-auto preview-relics-secondary-controls" : "flex items-center gap-4 overflow-x-auto"} data-preview-relics-secondary-controls={IS_PREVIEW ? '' : undefined}>
        {/* Era Filter */}
        <div className="flex flex-wrap items-center gap-2 shrink-0" data-preview-relics-rail={IS_PREVIEW ? 'era' : undefined}>
          <span className="text-[10px] font-black text-kronos-accent uppercase tracking-widest px-1">{t('relics.era')}</span>
          <Tabs tabs={eraTabs} activeTab={activeEra} onChange={setActiveEra} className={IS_PREVIEW ? 'preview-relics-tabs' : ''} />
        </div>

        {/* Inventory Quality Filter */}
        <div className="flex flex-wrap items-center gap-2 shrink-0" data-preview-relics-rail={IS_PREVIEW ? 'quality' : undefined}>
          <span className="text-[10px] font-black text-kronos-accent uppercase tracking-widest px-1">{t('relics.owned')}</span>
          <Tabs tabs={qualityTabs} activeTab={activeQuality} onChange={setActiveQuality} className={IS_PREVIEW ? 'preview-relics-tabs' : ''} />
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0" data-preview-relics-rail={IS_PREVIEW ? 'vault' : undefined}>
          <span className="text-[10px] font-black text-kronos-accent uppercase tracking-widest px-1">{t('relics.vault_group_label')}</span>
          <div className="flex flex-wrap bg-black/20 rounded-xl p-1 border border-white/5 gap-1">
            {[
              { id: 'all', label: t('relics.vault_filter_all') },
              { id: 'vaulted', label: t('relics.vault_filter_vaulted') },
              { id: 'unvaulted', label: t('relics.vault_filter_unvaulted') },
            ].map((filter) => (
              <button
                key={filter.id}
                onClick={() => setVaultedFilter(filter.id)}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black uppercase transition-all ${vaultedFilter === filter.id ? 'bg-kronos-accent text-kronos-bg shadow-[0_0_10px_rgba(var(--kronos-accent-rgb),0.3)]' : 'text-kronos-dim hover:text-white hover:bg-white/5'}`}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {/* Sort Controls */}
        <div className="flex flex-wrap items-center gap-2 shrink-0" data-preview-relics-rail={IS_PREVIEW ? 'sort' : undefined}>
          <span className="text-[10px] font-black text-kronos-accent uppercase tracking-widest px-1">{t('relics.sort')}</span>
          <div className="flex flex-wrap bg-black/20 rounded-xl p-1 border border-white/5 gap-1">
            {[
          { id: 'name', label: t('mods.sort_name'), icon: null },
          { id: 'ducat', label: t('relics.sort_ducats'), icon: iconSrc('Ducats') },
          { id: 'plat', label: t('relics.sort_plat'), icon: iconSrc('Platinum') },
          { id: 'ducat_gain', label: t('relics.sort_refine_ducats'), icon: iconSrc('Ducats') },
          { id: 'plat_gain', label: t('relics.sort_refine_plat'), icon: iconSrc('Platinum') }].
          map((mode) => {
            const isActive = sortMode === mode.id;
            return (
              <button
                key={mode.id}
                onClick={() => {
                  if (isActive) {
                    setSortOrder((prev) => prev === 'desc' ? 'asc' : 'desc');
                  } else {
                    setSortMode(mode.id);
                    setSortOrder('desc');
                  }
                }}
                className={`px-4 py-1.5 rounded-lg text-[11px] uppercase tracking-wider transition-all duration-300 whitespace-nowrap font-sans flex items-center gap-1.5 ${isActive ? 'bg-kronos-accent text-kronos-bg font-black shadow-[0_0_15px_rgba(var(--kronos-accent-rgb),0.4)] scale-[1.02]' : 'text-kronos-dim hover:text-white hover:bg-white/5'}`}>
                
                  {mode.icon && <img src={mode.icon} className="w-3.5 h-3.5 object-contain" alt="" />}
                  {mode.label}
                  {isActive && <ArrowUpDown size={12} className={sortOrder === 'desc' ? 'rotate-180' : ''} />}
                </button>);

          })}
          </div>
        </div>

        {/* Void Traces - Aligned Right in the same row */}
        {inventoryData?.account &&
      <div className="ml-auto flex items-center gap-3 bg-black/20 px-3 py-1 rounded-xl border border-white/5 h-[34px]" data-preview-relics-traces={IS_PREVIEW ? '' : undefined}>
            {uiPath && <img src={convertFileSrc(`${uiPath}/VoidTraces.png`)} alt="" className="w-7 h-7 object-contain" />}
            <div className="flex flex-col items-end">
              <span className="text-[9px] font-black text-kronos-accent uppercase tracking-widest leading-none mb-0.5">{t('relics.void_traces')}</span>
              <span className="text-sm font-black text-kronos-text leading-none">
                {inventoryData.account.void_traces}
                <span className="text-kronos-dim text-[10px] ml-1">/ {inventoryData.account.void_traces_max}</span>
              </span>
            </div>
          </div>
      }
      </div>
    </div>;


  return (
    <PreviewRelicsLayout enabled={IS_PREVIEW} onSectionWidth={IS_PREVIEW ? setSectionWidth : undefined} reserveRight={panelReserve}>
    <>
    <PageLayout
      titleKey="screen.relics"
      contentRef={pageScrollRef}
      subtitle={t('relics.subtitle', { groups: totalFilteredGroups, items: totalFilteredItems })}
      headerPanel={renderHeaderPanel()}>

      <div className="space-y-4 pt-2">
        {isInventoryLoading ?
        <MonitorState isLoading className="py-20" /> :
        !inventoryData ?
        <MonitorState className="py-20" /> :
        totalFilteredGroups === 0 ?
        <Card glow>
            <div className="text-center py-12">
              <p className="text-kronos-dim">
                {relics.length === 0 ? t('relics.no_relics_in_inventory') : t('relics.no_relics_match_search')}
              </p>
            </div>
          </Card> :

        <>
            <div className="flex justify-between items-end px-1">
              <div className="flex items-center gap-4">
                {isPriceLoading && priceFetchProgress &&
              <span className="text-[10px] font-black uppercase text-kronos-accent flex items-center gap-2">
                    <div className="flex gap-0.5">
                      <div className="w-1 h-1 bg-kronos-accent rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                      <div className="w-1 h-1 bg-kronos-accent rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                      <div className="w-1 h-1 bg-kronos-accent rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                    </div>{t('inventory.fetching_plat')}
                {priceFetchProgress.current}{t('inventory.fetching_of')}{priceFetchProgress.total}...
                  </span>
              }
                {isPriceLoading && !priceFetchProgress &&
              <span className="text-[10px] font-black uppercase text-kronos-accent flex items-center gap-2">
                    <div className="flex gap-0.5">
                      <div className="w-1 h-1 bg-kronos-accent rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                      <div className="w-1 h-1 bg-kronos-accent rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                      <div className="w-1 h-1 bg-kronos-accent rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                    </div>{t('ui.inventory.fetching_prices')}

              </span>
              }

              </div>
            </div>

            <div className="space-y-12 pb-12">
              {Object.entries(grouped).sort(([a], [b]) => ERA_ORDER.indexOf(a) - ERA_ORDER.indexOf(b)).map(([era, eraRelics], eraIndex) =>
            <div key={era} className="space-y-4">
                  <h3 className="font-black text-sm uppercase tracking-[0.2em] text-kronos-accent border-b border-kronos-accent/20 pb-1 ml-1">
                    {sortMode !== 'name' ? era : t('relics.era_heading', { era })}
                  </h3>
                  <RelicCardGrid items={eraRelics} eager={eraIndex === 0} renderItem={(item, idx) => {
                  const refinements = item.refinements || {};
                  const activeLevels = ['Intact', 'Exceptional', 'Flawless', 'Radiant'].filter((q) => (refinements[q] || 0) > 0);

                  let countLabel = '';
                  if (activeLevels.length === 1) {
                    countLabel = `${activeLevels[0]} ${refinements[activeLevels[0]]}`;
                  } else if (activeLevels.length === 2) {
                    countLabel = `${activeLevels[0]} ${refinements[activeLevels[0]]} | ${activeLevels[1]} ${refinements[activeLevels[1]]}`;
                  } else {
                    countLabel = ['Intact', 'Exceptional', 'Flawless', 'Radiant'].map((q) => refinements[q] || 0).join(' | ');
                  }

                  const { sortedRewards, evPlat, evDucats, evRefinement, relicPlat } = item;
                  const isOpen = IS_PREVIEW && item.unique_name === openKey;

                  return (
                    <Card
                      key={item.unique_name + idx}
                      glow
                      onClick={() => toggle(item.unique_name)}
                      onKeyDown={IS_PREVIEW ? (event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          toggle(item.unique_name);
                        }
                      } : undefined}
                      role={IS_PREVIEW ? 'button' : undefined}
                      tabIndex={IS_PREVIEW ? 0 : undefined}
                      aria-label={IS_PREVIEW ? item.name : undefined}
                      data-preview-relic-card={IS_PREVIEW ? '' : undefined}
                      data-preview-relic-open={isOpen ? '' : undefined}
                      className={`flex group p-1 transition-all duration-300 relative overflow-hidden cursor-pointer scroll-my-4 ${item.owned ? '' : 'grayscale opacity-60'}${isOpen ? ' outline-2 outline-kronos-accent outline-offset-4' : ''}${IS_PREVIEW ? ' focus-visible:outline focus-visible:outline-2 focus-visible:outline-kronos-accent focus-visible:outline-offset-2' : ''}`}>

                          {/* Left: Metadata Stack*/}
                          <div className="w-24 shrink-0 flex flex-col items-center text-center mr-4 py-1">
                            <h4 className="font-black text-[11px] uppercase tracking-tight text-kronos-accent mb-1 truncate w-full px-1">
                              {(item.name || '').replace(' Relic', '')}
                            </h4>
                            {item.vaulted === true &&
                              <span className="text-[8px] font-black uppercase text-red-400 tracking-wider">{t('relics.vaulted')}</span>
                            }

                            <div className="flex-1 flex items-center justify-center p-1 min-h-0 min-w-0">
                              {item.image &&
                          <ItemImage src={item.image} alt="" className="max-w-full max-h-[80px] object-contain grayscale-[0.2] transition-all duration-500 group-hover:grayscale-0 group-hover:scale-110" placeholderClassName="w-full h-[80px]" loading="lazy" />
                          }
                            </div>

                            <p className="font-black text-[9px] uppercase text-kronos-dim mt-1 whitespace-nowrap">
                              {countLabel}
                            </p>
                            {relicPlat > 0 &&
                        <p className="font-black text-[9px] text-kronos-accent mt-0.5 whitespace-nowrap">
                                {relicPlat}P
                              </p>
                        }
                          </div>

                          {/* Divider (Minimal) */}
                          <div className="w-px bg-white/5 ml-0 mr-2 self-stretch" />

                          {/* Right: Rewards + EV Footer */}
                          <div className="flex-1 flex flex-col min-w-0 pr-1 pl-1">
                            <div className="flex-1 flex flex-col justify-center gap-0.5">
                              {sortedRewards.map((reward, ridx) => {
                            const rewardLower = (reward.name || '').toLowerCase();
                            const cleanReward = rewardLower.replace(/[&]/g, '');
                            const searchWords = searchQuery.toLowerCase().split(/\s+/).filter((w) => w.length > 0);
                            const isMatch = searchWords.length > 0 && searchWords.every((word) => rewardLower.includes(word) || cleanReward.includes(word));
                            const rarityColor = reward.rarity === 'COMMON' ? 'text-gray-400/80' : reward.rarity === 'UNCOMMON' ? 'text-white/90' : 'text-orange-400';
                            const plat = reward.plat;
                            return (
                              <div key={ridx} className="flex items-center justify-between gap-2 min-w-0">
                                    <p className={`text-[10px] font-bold leading-tight truncate uppercase ${rarityColor} group-hover:brightness-110 transition-all flex-1`}>
                                      {isMatch && <span className="text-kronos-accent mr-0.5">[</span>}
                                      {reward.name}
                                      {isMatch && <span className="text-kronos-accent ml-0.5">]</span>}
                                    </p>
                                    <div className="flex items-center gap-2 shrink-0">
                                      {reward.ducats > 0 &&
                                  <span className="flex items-center gap-0.5 text-[9px] font-bold text-blue-400 transition-colors tabular-nums">
                                          {iconSrc('Ducats') && <img src={iconSrc('Ducats')} className="w-3 h-3 object-contain" alt="" />}
                                          {reward.ducats}
                                        </span>
                                  }
                                      {plat > 0 &&
                                  <span className="flex items-center gap-0.5 text-[9px] font-black text-kronos-accent transition-colors tabular-nums">
                                          {iconSrc('Platinum') && <img src={iconSrc('Platinum')} className="w-3 h-3 object-contain" alt="" />}
                                          {plat}P
                                        </span>
                                  }
                                    </div>
                                  </div>);

                          })}
                            </div>

                            {/* Expected Value Footer */}
                            <div className="mt-2 pt-2 border-t border-white/5 flex flex-col gap-1.5">
                              <div className="flex items-center justify-between">
                                {item.era !== 'Requiem' &&
                            <div className="flex items-center gap-1.5" title={`Expected Ducats (${evRefinement})`}>
                                    {iconSrc('Ducats') && <img src={iconSrc('Ducats')} className="w-3.5 h-3.5 object-contain" alt="" />}
                                    <span className="text-[12px] font-black text-kronos-dim uppercase tracking-tighter">{t('relics.exp_ducats')}</span>
                                    <span className="text-[12px] font-black text-blue-400">{Math.round(item.evDucats)}</span>
                                  </div>
                            }
                                <div className="flex items-center gap-1.5" title={`Expected Platinum (${evRefinement})`}>
                                  {iconSrc('Platinum') && <img src={iconSrc('Platinum')} className="w-3.5 h-3.5 object-contain" alt="" />}
                                  <span className="text-[12px] font-black text-kronos-dim uppercase tracking-tighter">{t('relics.exp_plat')}</span>
                                  <span className="text-[12px] font-black text-kronos-accent">{Math.round(item.evPlat)}P</span>
                                </div>
                              </div>

                              {(sortMode === 'ducat_gain' || sortMode === 'plat_gain') &&
                          <div className="flex items-center justify-between border-t border-white/5 pt-1.5 mt-0.5">
                                  <div className="flex items-center gap-1.5" title={t('relics.ducats_gain')}>
                                    {iconSrc('Ducats') && <img src={iconSrc('Ducats')} className="w-3.5 h-3.5 object-contain" alt="" />}
                                    <span className="text-[12px] font-black text-kronos-accent/70 uppercase tracking-tighter">{t('relics.gain_ducats')}</span>
                                    <span className="text-[12px] font-black text-blue-400">+{Math.round(item.ducatGain)}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5" title={t('relics.plat_gain')}>
                                    {iconSrc('Platinum') && <img src={iconSrc('Platinum')} className="w-3.5 h-3.5 object-contain" alt="" />}
                                    <span className="text-[12px] font-black text-kronos-accent/70 uppercase tracking-tighter">{t('relics.gain_plat')}</span>
                                    <span className="text-[12px] font-black text-kronos-accent">+{Math.round(item.platGain)}P</span>
                                  </div>
                                </div>
                          }
                            </div>

                          </div>
                        </Card>);

                }} />
                </div>
            )}
            </div>
          </>
        }
      </div>
    </PageLayout>
    {openItem && (IS_PREVIEW
      ? <PreviewAcquisitionDrawer item={openItem} onClose={close} sideBySide={sideBySide} />
      : <AcquisitionDrawer item={openItem} onClose={close} />)}
    </>
    </PreviewRelicsLayout>);

}
