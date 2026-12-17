import { usePanelClosingRule } from '../lib/panelClosingRule';
import { useEffect, useMemo, useState, useRef, useLayoutEffect } from 'react'
import { Search, Sparkles, ArrowUpDown } from 'lucide-react'
import { invoke } from '../lib/logging/tauri'
import { useUi } from '../contexts/UiContext'
import { PageLayout, Card, Input, Tabs } from '../components/UI'
import { useMonitoring } from '../contexts/MonitoringContext'
import { resolveAnyImage } from '../lib/warframeUtils'
import { getAcquisitionInfo } from '../lib/acquisitionInfo'
import AcquisitionDrawer, { useAcquisitionDrawer } from '../components/AcquisitionDrawer'
import PreviewAcquisitionDrawer from '../preview/acquisition/PreviewAcquisitionDrawer'
import ItemImage from '../components/ItemImage'
import { IS_PREVIEW } from '../lib/buildProfile'
import PreviewCosmeticsLayout from '../components/PreviewCosmeticsLayout'
import { scrollRowIntoView } from '../lib/scrollRowIntoView'
import { useSidePanelRoom } from '../lib/useSidePanelRoom'
import { cosmeticsPanelTop } from '../lib/sidePanelRoom'
import { startsCollapsed } from '../lib/shortWindow'
import { compareText } from '../lib/textCompare'
import { buildCosmeticsItems, ownedUniqueNames } from '../lib/cosmeticsCatalog'
import honoriaData from '../../src-tauri/data/assets/data/honorias.json'
import capturaData from '../../src-tauri/data/assets/data/captura-scenes.json'

const CARD_WIDTH = 220
const COL_GAP = 12
const CARD_HEIGHT = 332
const GRID_ROW_STRIDE = 344
const WINDOW_OVERSCAN_ROWS = 3

function cosmeticImage(entry, uniqueName, exportData, EI, nameToImage) {
  const icon = entry?.icon
  if (typeof icon === 'string' && icon.startsWith('/')) {
    const hash = exportData?.ExportImages?.[icon]?.contentHash
    if (hash) return `asset-cache://content.warframe.com/PublicExport${icon}!${hash}`
    return `asset-cache://browse.wf${icon}`
  }
  // Hand-curated catalog additions (see cosmetic-catalog-additions.json) use a
  // direct, verified CDN URL instead of a DE-internal path when the item is
  // missing from the primary export entirely - no DE PublicExport hash exists
  // to build an asset-cache:// URL from.
  if (typeof icon === 'string' && icon.startsWith('http')) return icon
  return resolveAnyImage(uniqueName, EI, nameToImage)
}

function CosmeticCard({ item, onAcquire, open = false }) {
  const { t } = useUi()
  return (
    <Card
      className={`overflow-hidden cursor-pointer transition-colors hover:border-kronos-accent/40 scroll-my-4 ${item.owned ? 'border-emerald-500/60' : 'border-white/10'}${open ? ' outline-2 outline-kronos-accent outline-offset-4' : ''}`}
      onClick={() => onAcquire(item.uniqueName)}
      data-preview-cosmetic-card={IS_PREVIEW ? '' : undefined}
      data-preview-cosmetic-open={open ? '' : undefined}
    >
      <div className="relative h-48 flex items-center justify-center bg-black/20">
        <ItemImage src={item.icon} alt={item.name} className="max-h-44 max-w-[90%] object-contain" placeholderClassName="w-full h-full bg-white/5" />
        <span className={`absolute bottom-2 left-2 rounded-full px-2 py-1 text-[9px] font-black ${item.owned ? 'bg-emerald-400 text-black' : 'bg-black/70 text-kronos-dim'}`}>
          {item.owned ? t('cosmetics.owned_badge') : t('cosmetics.missing_badge')}
        </span>
        <span className="absolute top-2 right-2 rounded-full bg-black/70 px-2 py-1 text-[9px] font-black text-kronos-accent">{item.kind}</span>
      </div>
      <div className="p-3">
        <p className="truncate text-sm font-black" title={item.name}>{item.name}</p>
        <button type="button" onClick={(e) => { e.stopPropagation(); onAcquire(item.uniqueName); }} className="mt-3 w-full rounded-lg border border-kronos-accent/30 px-3 py-2 text-[10px] font-black uppercase tracking-wider text-kronos-accent hover:bg-kronos-accent/10">
          {t('cosmetics.acquisition_button')}
        </button>
      </div>
    </Card>
  )
}

export default function Cosmetics() {
  const { t } = useUi()
  const SORT_OPTIONS = [
    { id: 'name', label: t('mods.sort_name') },
  ]
  const { exportData, rawInventory, EI, nameToImage, dropIndex, recipeResultIndex, exaltedWeaponIndex, marketIndex, alwaysAvailableIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, wikiBlueprintIndex, wikiResearchIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, exportVendorIndex, glyphSupplementIndex, exportComponentIndex } = useMonitoring()
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState('all')
  const [ownershipFilter, setOwnershipFilter] = useState('all')
  const [animationTierFilter, setAnimationTierFilter] = useState('all')
  const [sortCriteria, setSortCriteria] = useState('name')
  const [sortDirection, setSortDirection] = useState('asc')
  const pageScrollRef = useRef(null)
  const [virtualRoot, setVirtualRoot] = useState(null)
  const [windowMetrics, setWindowMetrics] = useState({ scrollTop: 0, viewportHeight: 0, columns: 1 })
  // Measured width of the content column hosting the card list (reported by
  // PreviewCosmeticsLayout's ResizeObserver) - drives the item panel's room
  // decision below. Excludes the category navigator column.
  const [sectionWidth, setSectionWidth] = useState(0)
  const [overrides, setOverrides] = useState(null)
  const { openKey, toggle, close } = useAcquisitionDrawer()
  usePanelClosingRule({ open: !!openKey, onClose: close, cardSelector: '[data-preview-cosmetic-card]', enabled: IS_PREVIEW, escape: false });

  useEffect(() => {
    invoke('read_file_bytes', { relative: 'data/assets/data/acquisition_overrides.json' })
      .then((bytes) => setOverrides(JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)))))
      .catch(() => setOverrides({ components: {}, mods: {} }))
  }, [])

  const owned = useMemo(() => ownedUniqueNames(rawInventory), [rawInventory])
  const items = useMemo(() => buildCosmeticsItems({
    exportData, rawInventory, owned, honoriaData, capturaData,
    imageFor: (entry, uniqueName) => cosmeticImage(entry, uniqueName, exportData, EI, nameToImage),
    fallbackImageFor: (uniqueName) => resolveAnyImage(uniqueName, EI, nameToImage),
  }), [exportData, owned, EI, nameToImage, rawInventory])

  const handleSortChange = (id) => {
    if (id === sortCriteria) {
      setSortDirection((d) => d === 'desc' ? 'asc' : 'desc')
    } else {
      setSortCriteria(id)
      setSortDirection('asc')
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const dir = sortDirection === 'desc' ? -1 : 1
    return items
      .filter((item) => (!q || [item.name, item.kind].filter(Boolean).join(' ').toLowerCase().includes(q)) && (kindFilter === 'all' || item.type.toLowerCase() === kindFilter) && (ownershipFilter === 'all' || (ownershipFilter === 'owned' ? item.owned : !item.owned)) && (kindFilter !== 'animation' || animationTierFilter === 'all' || item.ownershipTier === animationTierFilter))
      .sort((a, b) => compareText(a.name, b.name) * dir)
  }, [items, search, kindFilter, ownershipFilter, animationTierFilter, sortCriteria, sortDirection])

  // The page scroll area is shared with the header controls, so measure the
  // virtual content's position inside that owner rather than adding a nested
  // scrolling region. Cards have fixed geometry, which makes a native row
  // window sufficient without a virtualizer dependency.
  useEffect(() => {
    const container = pageScrollRef.current
    if (!container || !virtualRoot) return

    const measure = () => {
      const rootRect = virtualRoot.getBoundingClientRect()
      const containerRect = container.getBoundingClientRect()
      const columns = Math.max(1, Math.floor((virtualRoot.clientWidth + COL_GAP) / (CARD_WIDTH + COL_GAP)))
      const scrollTop = Math.max(0, containerRect.top - rootRect.top)
      setWindowMetrics((previous) => {
        const next = { scrollTop, viewportHeight: container.clientHeight, columns }
        return previous.scrollTop === next.scrollTop && previous.viewportHeight === next.viewportHeight && previous.columns === next.columns ? previous : next
      })
    }

    measure()
    let resizeTimer = null
    const scheduleMeasure = () => {
      if (resizeTimer !== null) return
      resizeTimer = setTimeout(() => {
        resizeTimer = null
        measure()
      }, 50)
    }
    const observer = new ResizeObserver(scheduleMeasure)
    observer.observe(container)
    observer.observe(virtualRoot)
    container.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      if (resizeTimer !== null) clearTimeout(resizeTimer)
      container.removeEventListener('scroll', measure)
    }
  }, [virtualRoot])

  useEffect(() => {
    pageScrollRef.current?.scrollTo({ top: 0 })
  }, [search, kindFilter, ownershipFilter, animationTierFilter, sortCriteria, sortDirection])

  useEffect(() => {
    if (kindFilter !== 'animation') setAnimationTierFilter('all')
  }, [kindFilter])

  const rowCount = Math.ceil(filtered.length / windowMetrics.columns)
  const firstRow = Math.max(0, Math.floor(windowMetrics.scrollTop / GRID_ROW_STRIDE) - WINDOW_OVERSCAN_ROWS)
  const lastRow = Math.min(rowCount, Math.ceil((windowMetrics.scrollTop + windowMetrics.viewportHeight) / GRID_ROW_STRIDE) + WINDOW_OVERSCAN_ROWS)
  const windowedCosmetics = filtered.slice(firstRow * windowMetrics.columns, lastRow * windowMetrics.columns)

  const openItem = useMemo(() => {
    if (!openKey || !overrides) return null
    const item = items.find((candidate) => candidate.uniqueName === openKey)
    if (!item) return null
    return {
      uniqueName: item.uniqueName,
      displayName: item.name,
      image: item.icon,
      category: item.kind || item.type,
      owned: item.owned,
      info: (item.type === 'Honoria' || item.type === 'Captura') ? { sources: item.acquisitionText ? [{ type: 'non-drop', text: item.acquisitionText, source: 'Warframe Wiki' }] : [] } : getAcquisitionInfo(item.uniqueName, item.name, dropIndex, overrides, recipeResultIndex, marketIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, exportVendorIndex, alwaysAvailableIndex, glyphSupplementIndex, wikiBlueprintIndex, wikiResearchIndex, undefined, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, exaltedWeaponIndex, exportComponentIndex),
    }
  }, [openKey, overrides, items, dropIndex, recipeResultIndex, exaltedWeaponIndex, marketIndex, alwaysAvailableIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, wikiBlueprintIndex, wikiResearchIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, exportVendorIndex, glyphSupplementIndex, exportComponentIndex])

  // TASK-131: when the section is wide enough to hold the item panel plus a
  // card column, the panel opens side-by-side (no backdrop): the list
  // reserves a right gap equal to the panel width and re-flows so no card
  // sits under it. Otherwise the panel keeps today's floating-overlay
  // behaviour (backdrop + focus trap).
  const { reserve: panelReserve, sideBySide } = useSidePanelRoom({ enabled: IS_PREVIEW, open: !!openItem, sectionWidth })
  const titleRef = useRef(null)
  const panelElementRef = useRef(null)
  const [windowHeight, setWindowHeight] = useState(() => typeof window === 'undefined' ? 0 : window.innerHeight)
  const [measuredPanelTop, setMeasuredPanelTop] = useState(0)
  const reserveBelowTitle = IS_PREVIEW && sideBySide && startsCollapsed(windowHeight)
  const panelTop = cosmeticsPanelTop(windowHeight, sideBySide, measuredPanelTop)

  useLayoutEffect(() => {
    const measure = () => {
      setWindowHeight(window.innerHeight)
      const title = titleRef.current
      const parent = panelElementRef.current?.offsetParent
      if (title && parent) setMeasuredPanelTop(title.getBoundingClientRect().bottom - parent.getBoundingClientRect().top)
    }
    measure()
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (titleRef.current) observer?.observe(titleRef.current)
    return () => { window.removeEventListener('resize', measure); observer?.disconnect() }
  }, [openItem, sideBySide, exportData])

  // After an item opens (or the reserve re-flows the list), scroll its card
  // into view inside the page scroll area so it stays fully visible in the
  // part of the list the open panel does not cover.
  // The grid only draws rows near the screen, so scroll by the open card's
  // row (from its position in the list and the current column count) rather
  // than looking for a drawn card.
  const panelItemOpen = !!openItem;
  useLayoutEffect(() => {
    if (!IS_PREVIEW || !panelItemOpen) return
    scrollRowIntoView({
      container: pageScrollRef.current,
      root: virtualRoot,
      index: filtered.findIndex((item) => item.uniqueName === openKey),
      columns: windowMetrics.columns,
      rowStride: GRID_ROW_STRIDE
    })
  }, [IS_PREVIEW, panelItemOpen, openKey, panelReserve, windowMetrics.columns, virtualRoot])

  const kindFilterKeys = {
    all: 'foundry.cat_all',
    warframe: 'foundry.cat_warframe',
    primary: 'foundry.cat_primary',
    secondary: 'foundry.cat_secondary',
    melee: 'foundry.cat_melee',
    archwing: 'mastery.cat_archwing',
    sentinel: 'mastery.cat_sentinel',
    sugatra: 'cosmetics.kind_sugatra',
    syandana: 'cosmetics.kind_syandana',
    armor: 'cosmetics.kind_armor',
    animation: 'cosmetics.kind_animation',
    glyph: 'cosmetics.kind_glyph',
    honoria: 'cosmetics.kind_honoria',
    captura: 'cosmetics.kind_captura',
    sigil: 'cosmetics.kind_sigil',
    operator: 'cosmetics.kind_operator',
    emblem: 'cosmetics.kind_emblem',
    ephemera: 'cosmetics.kind_ephemera',
    railjack: 'cosmetics.kind_railjack',
    kaithe: 'cosmetics.kind_kaithe',
    necramech: 'cosmetics.kind_necramech',
    vehicle: 'cosmetics.kind_vehicle',
    companion: 'cosmetics.kind_companion',
    holster: 'cosmetics.kind_holster',
    signa: 'cosmetics.kind_signa',
    voidshell: 'cosmetics.kind_voidshell',
    parazon: 'cosmetics.kind_parazon',
    palette: 'cosmetics.kind_palette',
    instrument: 'cosmetics.kind_instrument',
    interface: 'cosmetics.kind_interface',
    lotus: 'cosmetics.kind_lotus',
    decoration: 'cosmetics.kind_decoration',
    emote: 'cosmetics.kind_emote',
    other: 'ui.inventory.other',
  }
  const ownershipFilterKeys = {
    all: 'ui.inventory.tab_all',
    owned: 'ui.inventory.filter_owned',
    unowned: 'ui.inventory.unowned',
  }
  // "frame_only" / "universal" only meaningfully distinguish Animation Sets
  // (a default per-Warframe unlock vs. a purchased-for-every-Warframe
  // license - see buildOwnedWarframeFamilies above); every other cosmetic
  // kind is inherently unrestricted once owned, so this filter only appears
  // when the Animation kind tab is active, rather than replacing the normal
  // All/Owned/Unowned filter for every category.
  const animationTierFilterKeys = {
    all: 'ui.inventory.tab_all',
    frame_only: 'cosmetics.filter_frame_only',
    universal: 'cosmetics.filter_universal',
  }

  const KIND_VALUES = ['all', 'warframe', 'primary', 'secondary', 'melee', 'sugatra', 'archwing', 'sentinel', 'syandana', 'armor', 'animation', 'glyph', 'honoria', 'captura', 'sigil', 'operator', 'emblem', 'ephemera', 'railjack', 'kaithe', 'necramech', 'vehicle', 'companion', 'holster', 'signa', 'voidshell', 'parazon', 'palette', 'instrument', 'interface', 'lotus', 'decoration', 'emote', 'other']

  // Preview-only persistent category sidebar (wide widths), replacing the
  // kind Tabs strip as the primary selector there (it remains, wrapping
  // normally rather than forced into a hidden horizontal rail, as the
  // compact/narrow-width selector).
  const renderCategoryNavigator = () => (
    <nav className="hidden lg:flex flex-col gap-1 w-48 shrink-0 overflow-y-auto py-1 custom-scrollbar" aria-label={t('cosmetics.page_title')}>
      {KIND_VALUES.map((value) => {
        const isActive = kindFilter === value
        return (
          <button
            key={value}
            type="button"
            onClick={() => setKindFilter(value)}
            aria-current={isActive ? 'page' : undefined}
            className={`px-3 py-2 rounded-lg text-[11px] font-bold uppercase tracking-tight text-left transition-all whitespace-nowrap ${isActive ? 'bg-kronos-accent text-kronos-bg' : 'text-kronos-dim hover:text-white hover:bg-white/5'}`}
          >
            {t(kindFilterKeys[value])}
          </button>
        )
      })}
    </nav>
  )

  if (!exportData) return <PageLayout screenLoading title={t('cosmetics.page_title')}><Card className="p-8 text-center text-kronos-dim">{t('cosmetics.loading')}</Card></PageLayout>

  // Rendered via PageLayout's `headerPanel` prop (see UI.jsx), which wraps it
  // in `sticky top-0` inside the scroll container - matching the pattern
  // Mods.jsx/Relics.jsx already use. Previously this toolbar was inlined into
  // mainContent instead, which put it in normal document flow inside the
  // scrollable area, so it scrolled away with the grid instead of staying on
  // screen.
  const renderHeaderPanel = () => (
    <div className="flex flex-col gap-3" data-preview-cosmetics-controls={IS_PREVIEW ? '' : undefined}>
      <div className="flex items-center gap-3 flex-wrap" data-preview-cosmetics-toolbar={IS_PREVIEW ? '' : undefined}>
        <div className="relative max-w-sm flex-1 min-w-[200px]" data-preview-cosmetics-search={IS_PREVIEW ? '' : undefined}><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-kronos-dim" size={14} /><Input placeholder={t('cosmetics.search_placeholder')} value={search} onChange={(e) => setSearch(e.target.value)} className="h-9 pl-9 text-xs" /></div>
        <div className={`flex items-center gap-1.5 p-1 bg-black/20 rounded-xl border border-white/5 px-2 ${IS_PREVIEW ? 'min-h-9 min-w-0 max-w-full' : 'h-9'}`} data-preview-cosmetics-sort={IS_PREVIEW ? '' : undefined}>
          <ArrowUpDown size={12} className={`text-kronos-accent mx-1 ${IS_PREVIEW ? 'shrink-0' : ''}`} />
          <div className={`flex gap-1 ${IS_PREVIEW ? 'flex-wrap min-w-0' : ''}`}>
            {SORT_OPTIONS.map((c) => {
              const isActive = sortCriteria === c.id
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => handleSortChange(c.id)}
                  className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase transition-all flex items-center gap-1.5 ${isActive ? 'bg-kronos-accent text-kronos-bg shadow-[0_0_10px_rgba(var(--kronos-accent-rgb),0.3)]' : 'text-kronos-dim hover:text-white hover:bg-white/5'}`}
                >
                  {c.label}
                  {isActive && <ArrowUpDown size={10} className={sortDirection === 'desc' ? 'rotate-180' : ''} />}
                </button>
              )
            })}
          </div>
        </div>
      </div>
      <Tabs
        tabs={KIND_VALUES.map((value) => ({ id: value, label: t(kindFilterKeys[value]) }))}
        activeTab={kindFilter}
        onChange={setKindFilter}
        className={IS_PREVIEW ? 'lg:hidden' : undefined}
      />
      <Tabs
        tabs={['all', 'owned', 'unowned'].map((value) => ({ id: value, label: t(ownershipFilterKeys[value]) }))}
        activeTab={ownershipFilter}
        onChange={setOwnershipFilter}
      />
      {kindFilter === 'animation' &&
        <Tabs
          tabs={['all', 'frame_only', 'universal'].map((value) => ({ id: value, label: t(animationTierFilterKeys[value]) }))}
          activeTab={animationTierFilter}
          onChange={setAnimationTierFilter}
        />
      }
    </div>
  )

  const mainContent = (
    filtered.length === 0 ? (
      <Card className="p-8 text-center text-kronos-dim">
        <Sparkles className="mx-auto mb-2" size={20} />
        {t('cosmetics.no_match')}
      </Card>
    ) : (
      <div
        ref={setVirtualRoot}
        className="relative pb-4"
        data-preview-cosmetics-grid={IS_PREVIEW ? '' : undefined}
        style={{ height: `${rowCount * GRID_ROW_STRIDE}px` }}
      >
        <div
          className="absolute inset-x-0 grid"
          style={{
            top: `${firstRow * GRID_ROW_STRIDE}px`,
            gridTemplateColumns: `repeat(${windowMetrics.columns}, ${CARD_WIDTH}px)`,
            gap: `${COL_GAP}px`,
            justifyContent: 'center',
          }}
        >
          {windowedCosmetics.map((item) => (
            <CosmeticCard key={item.uniqueName} item={item} onAcquire={toggle} open={IS_PREVIEW && item.uniqueName === openKey} />
          ))}
        </div>
      </div>
    )
  )

  const pageLayoutProps = {
    title: t('cosmetics.page_title'),
    subtitle: t('cosmetics.subtitle', { owned: items.filter((item) => item.owned).length, total: items.length }),
    headerPanel: renderHeaderPanel(),
    contentRef: pageScrollRef,
    titleRef,
    contentReserveRight: reserveBelowTitle ? panelReserve : 0,
  }

  // The acquisition panel is rendered as a sibling OUTSIDE PageLayout's
  // internal scroll container (same as Mods.jsx/Relics.jsx), not inside
  // mainContent. Its `panel` variant uses `absolute inset-y-0 right-0`,
  // anchored to the nearest *positioned* ancestor - when it was nested
  // inside the scrollable area, that ancestor scrolled with the page, so the
  // panel scrolled away instead of staying pinned to the viewport.
  if (IS_PREVIEW) {
    return (
      <>
        <div className="flex gap-4 flex-1 min-h-0 h-full">
          {renderCategoryNavigator()}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            <PreviewCosmeticsLayout enabled={IS_PREVIEW} onSectionWidth={IS_PREVIEW ? setSectionWidth : undefined} reserveRight={panelReserve} reserveBelowTitle={reserveBelowTitle}>
              <PageLayout {...pageLayoutProps}>{mainContent}</PageLayout>
            </PreviewCosmeticsLayout>
          </div>
        </div>
        {openItem && <PreviewAcquisitionDrawer item={openItem} onClose={close} sideBySide={sideBySide} topOffset={panelTop} panelElementRef={panelElementRef} />}
      </>
    )
  }

  return (
    <>
      <PreviewCosmeticsLayout enabled={IS_PREVIEW} onSectionWidth={IS_PREVIEW ? setSectionWidth : undefined} reserveRight={panelReserve}>
        <PageLayout {...pageLayoutProps}>{mainContent}</PageLayout>
      </PreviewCosmeticsLayout>
      {openItem && <AcquisitionDrawer item={openItem} onClose={close} />}
    </>
  )
}
