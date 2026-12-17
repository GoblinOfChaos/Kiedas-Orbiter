import { useMemo, useEffect, useState, useCallback, useRef } from 'react'
import { useUi } from '../contexts/UiContext'
import { invoke, convertFileSrc } from '../lib/logging/tauri'
import { PageLayout } from '../components/UI'
import { useMonitoring } from '../contexts/MonitoringContext'
import ItemImage from '../components/ItemImage'
import { isWikiUrl, useWikiNavigation } from '../contexts/WikiNavigationContext'
import { compareText, compareTextNumeric } from '../lib/textCompare'

// The newer /SongItems/ Somachord tracks have no entries in
// collectible-locations.json (that file only covers the classic
// /MusicFragments/ scan-based tracks). Their real acquisition routes are all
// documented in one place on the wiki's main "Somachord" page (the per-track
// wiki pages for these are largely bare, and ExportVendors.json only covers
// a handful) - every entry below is transcribed directly from that page's
// vendor table, not inferred from the item's name/category.
const SONG_ITEM_VENDORS = {
  // Baro Ki'Teer - originally a limited-time login bonus for that update's
  // release window; resold afterward for Credits + Platinum if missed.
  LotusEatersSongItem: "Originally a login bonus during The Lotus Eaters update. If missed, purchasable from Baro Ki'Teer for 150,000 Credits and 165 Platinum.",
  AbyssofDagathSongItem: "Originally a login bonus during the Abyss of Dagath update. If missed, purchasable from Baro Ki'Teer for 155,000 Credits and 150 Platinum.",
  EmpyreanSongItem: "Originally a login bonus during the Empyrean update. If missed, purchasable from Baro Ki'Teer for 155,000 Credits and 160 Platinum.",
  WhispersInTheWallLoginSongItem: "Originally a login bonus during the Whispers in the Walls update. If missed, purchasable from Baro Ki'Teer for 170,000 Credits and 165 Platinum.",
  ZarimanLoginSongItem: "Originally a login bonus during the Angels of the Zariman update. If missed, purchasable from Baro Ki'Teer for 180,000 Credits and 160 Platinum.",
  CorpusRailjackLoginSongItem: "Originally a login bonus during the Railjack Retrofit update. If missed, purchasable from Baro Ki'Teer for 165,000 Credits and 150 Platinum.",
  DanteUnboundLoginSongItem: "Originally a login bonus during the Dante Unbound update. If missed, purchasable from Baro Ki'Teer for 150,000 Credits and 150 Platinum.",
  TenthAnniversaryLoginSongItem: "Originally a login bonus for Warframe's 10th Anniversary. If missed, purchasable from Baro Ki'Teer for 165,000 Credits and 145 Platinum.",
  DeimosLoginSongItem: "Originally a login bonus during the Heart of Deimos update. If missed, purchasable from Baro Ki'Teer for 160,000 Credits and 155 Platinum.",
  KuvaLichLoginSongItem: "Originally a login bonus during The Old Blood update. If missed, purchasable from Baro Ki'Teer for 170,000 Credits and 140 Platinum.",
  JadeShadowsLoginSongItem: "Originally a login bonus during the Jade Shadows update. If missed, purchasable from Baro Ki'Teer for 170,000 Credits and 150 Platinum.",
  TheNewWarLoginSongItem: "Originally a login bonus during The New War update. If missed, purchasable from Baro Ki'Teer for 160,000 Credits and 145 Platinum.",
  DuviriKullervoLoginSongItem: "Originally a login bonus during The Seven Crimes of Kullervo update. If missed, purchasable from Baro Ki'Teer for 170,000 Credits and 140 Platinum.",
  VoidEclipseLoginSongItem: "Originally a login bonus during the Lua's Prey update. If missed, purchasable from Baro Ki'Teer for 200,000 Credits and 135 Platinum.",
  TheSacrificeLoginSongItem: "Originally a login bonus during The Sacrifice update. If missed, purchasable from Baro Ki'Teer for 180,000 Credits and 135 Platinum.",
  VeilbreakerLoginSongItem: "Originally a login bonus during the Veilbreaker update. If missed, purchasable from Baro Ki'Teer for 150,000 Credits and 150 Platinum.",
  CorpusLichLoginSongItem: "Originally a login bonus during the Sisters of Parvos update. If missed, purchasable from Baro Ki'Teer for 155,000 Credits and 150 Platinum.",

  // Varzia (Prime Resurgence) - every Prime Theme track, 5 Aya each.
  GaraPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  GaussPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  GrendelPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  HildrynPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  HydroidPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  KhoraPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  NekrosPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  NidusPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  OberonPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  OctaviaPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  ProteaPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  RevenantPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  VaubanPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  WispPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',
  YareliPrimeSongItem: 'Purchased from Varzia (Prime Resurgence) for 5 Aya.',

  // Other confirmed vendors.
  DripSongItem: 'Purchased from Aspirant Zorba in Relays (after Chains of Harrow) for 200 Atramentum.',
  StainedVespersSongItem: 'Purchased from Aspirant Zorba in Relays (after Chains of Harrow) for 200 Atramentum.',
  DreadnaughtSongItem: 'Purchased from Aspirant Zorba in Relays (after Chains of Harrow) for 200 Atramentum.',
  SacredLightSongItem: 'Purchased from Pontis Tower (Hunhow) for 60 Emerald Talent.',
  CelestialClashSongItem: 'Purchased from Pontis Tower (Hunhow) for 60 Crimson Talent.',
  TheTeacherSongItem: "Purchased from Teshin's Steel Path Honor Store for 25 Steel Essence.",
  WhatIsMyFateSongItem: "Purchased from Koumei's Shrine for 100 Fate Pearl.",
  SevagothDeluxeSongItem: 'Included with the Sevagoth Glaukus Skin (Market, 165 Platinum) or the Sevagoth Glaukus Collection (Market, 245 Platinum).',

  // Aoi, in the Höllvania Central Mall / Round Table Pub - 5,000 Credits
  // each, gated behind an exact Hex reputation rank per track.
  CC16BitGirlsSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 1 - Leftovers with The Hex.',
  CCAnnaKiGOBSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 1 - Leftovers with The Hex.',
  OnlyneArsenalSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 1 - Leftovers with The Hex.',
  OnlyneCoreContainmentSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 1 - Leftovers with The Hex.',
  CCPsychoKillianSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 2 - Fresh Slice with The Hex.',
  CCLundoraCallingSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 2 - Fresh Slice with The Hex.',
  OnlyneCutThroughSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 2 - Fresh Slice with The Hex.',
  OnlyneInfectionSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 2 - Fresh Slice with The Hex.',
  CCAnnaKiPunkSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 3 - 2-For-1 with The Hex.',
  CCKickOutTheGunsSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 3 - 2-For-1 with The Hex.',
  OnlyneNumbSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 3 - 2-For-1 with The Hex.',
  OnlynePartyOfYourLifetimeSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 3 - 2-For-1 with The Hex.',
  CCIWannaBeYourGOBSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 4 - Hot & Fresh with The Hex.',
  CCBizMarqueBopSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 4 - Hot & Fresh with The Hex.',
  OnlynePickASideSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 4 - Hot & Fresh with The Hex.',
  OnlyneRottenLivesSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 4 - Hot & Fresh with The Hex.',
  OnlyneShutItDownSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 4 - Hot & Fresh with The Hex.',
  OnlyneTheCallSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 5 - Pizza Party with The Hex.',
  OnlyneTheGreatDespairSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 5 - Pizza Party with The Hex.',
  OnlyneTheGreatKIMSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 5 - Pizza Party with The Hex.',
  AliveAgainSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 5 - Pizza Party with The Hex.',
  BelowZeroSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 5 - Pizza Party with The Hex.',
  CrashCourseSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 5 - Pizza Party with The Hex.',
  FromTheStarsSongItem: 'Purchased from Aoi in the Höllvania Central Mall for 5,000 Credits after reaching Rank 5 - Pizza Party with The Hex.',
}

function getSongItemLocationText(leaf) {
  return SONG_ITEM_VENDORS[leaf] ?? null
}

// `label` doubles as an internal lookup key into collectibleLocations.json /
// codexCatalog (keyed by these exact English strings) - never change it to a
// translated value. `labelKey` is the i18n key used only for display text;
// see collectibleDisplayLabel() below.
const CATEGORIES = [
  // Series
  { type: 'series', key: '/Lotus/Objects/Orokin/Props/CollectibleSeriesOne', label: 'Kuria', labelKey: 'collectibles.cat_kuria', icon: 'IconOrokitty.png', color: '#d4a843' },
  { type: 'series', key: '/Lotus/Types/Lore/Fragments/DuviriFragments/DuviriCollectibleDeco', label: 'Lost Islands of Duviri', labelKey: 'collectibles.cat_duviri_islands', icon: 'DuviriFragment.png', color: '#7ec8e3' },
  { type: 'series', key: '/Lotus/Types/Lore/Fragments/DuviriMITWFragments/DuviriMITWCollectibleDeco', label: 'Isleweaver Fragments', labelKey: 'collectibles.cat_isleweaver', icon: 'IsleweaverFragment.png', color: '#c084fc' },

  // Open World
  { type: 'marker', key: 'EidolonPlainsDiscoverable', label: 'Plains of Eidolon Caves', labelKey: 'collectibles.cat_eidolon_caves', icon: 'IconPlainsOfEidolon.png', color: '#4ade80' },
  { type: 'marker', key: 'OrbVallisCaveDiscoverable', label: 'Orb Vallis Caves', labelKey: 'collectibles.cat_vallis_caves', icon: 'VallisLandscape.png', color: '#60a5fa' },
  { type: 'marker', key: 'FortunaMarker', label: 'Fortuna', labelKey: 'collectibles.cat_fortuna', icon: 'FortunaTown.png', color: '#fbbf24' },
  { type: 'marker', key: 'NecraliskMarker', label: 'Necralisk', labelKey: 'collectibles.cat_necralisk', icon: 'IconNecralisk.png', color: '#c084fc' },

  // Lore Fragments - totals are computed live from ExportCodex.json (DE's own
  // authoritative catalog), not hardcoded. See qa-findings.md 2026-08-19: three
  // different hand-entered/wiki-derived totals for this section (Somachord,
  // Frame Fighter, Leverian) all turned out wrong compared to the real catalog.
  { type: 'fragment', label: 'Somachord Tunes', labelKey: 'collectibles.cat_somachord', codexSection: 'songs', icon: 'IconSomachord.png', color: '#f472b6', match: (type) => type.includes('/MusicFragments/') },
  { type: 'fragment', label: 'Frame Fighter Fragments', labelKey: 'collectibles.cat_frame_fighter', codexSection: 'fighterFrames', icon: 'IconFrameFighter.png', color: '#fb923c', match: (type) => type.includes('/FrameFighterFragments/') },
  { type: 'fragment', label: 'Cephalon Fragments', labelKey: 'collectibles.cat_cephalon', icon: 'IconCephalonFragment.png', color: '#60a5fa', match: (type) => type.startsWith('/Lotus/Types/Lore/Fragments/') && !type.includes('/Eidolon') && !type.includes('/Music') && !type.includes('/FrameFighter') && !type.includes('/LoreCard') && !type.includes('/Solaris') && !type.includes('/GrineerGhoul') && !type.includes('/Albrect') && !type.includes('/Revenant') && !type.includes('/CorpusRelief') && !type.includes('/GasCity') && !type.includes('/GlassFragments') && !type.includes('/Duviri') },
  { type: 'fragment', label: 'Leverian Prex Cards', labelKey: 'collectibles.cat_leverian', icon: 'IconTarotCards.png', color: '#a78bfa', match: (type) => type.includes('/LoreCardFragments/') },
  { type: 'fragment', label: 'Thousand-Year Fish', labelKey: 'collectibles.cat_fish', icon: 'GlassFish.png', color: '#34d399', match: (type) => type.includes('/EidolonFragments/') },
  { type: 'fragment', label: 'Encrypted Journal Fragments', labelKey: 'collectibles.cat_journal', icon: 'GhoulDataFragment.png', color: '#a3e635', match: (type) => type.includes('/GrineerGhoulFragments/') },
  { type: 'fragment', label: 'Glass Shard Fragments', labelKey: 'collectibles.cat_glass_shard', icon: 'GlassFragment.png', color: '#6ee7b7', match: (type) => type.includes('/GlassFragments/') },
  { type: 'fragment', label: 'Fortuna Fragments', labelKey: 'collectibles.cat_fortuna_fragments', icon: 'DebtTokenD.png', color: '#facc15', match: (type) => type.includes('/SolarisFragments/') },
  { type: 'fragment', label: "Albrecht's Notes", labelKey: 'collectibles.cat_albrecht', icon: 'Grimoire.png', color: '#818cf8', match: (type) => type.includes('/AlbrectFragments/') },
  { type: 'fragment', label: 'Nakak Memory Fragments', labelKey: 'collectibles.cat_nakak', icon: 'RevenantQuestKeyChain.png', color: '#c084fc', match: (type) => type.includes('/RevenantFragments/') },
  { type: 'fragment', label: 'The Tenets', labelKey: 'collectibles.cat_tenets', icon: 'IconCorpusRelief.png', color: '#67e8f9', match: (type) => type.includes('/CorpusReliefFragments/') },
  { type: 'fragment', label: 'Partnership Fragments', labelKey: 'collectibles.cat_partnership', icon: 'IconGasCityLoreFragment.png', color: '#22d3ee', match: (type) => type.includes('/GasCityFragments/') },
]

function collectibleDisplayLabel(cat, t) {
  return (cat.labelKey && t(cat.labelKey) !== cat.labelKey) ? t(cat.labelKey) : cat.label
}

function countBits(n) {
  let c = 0
  while (n) { c += n & 1; n >>>= 1 }
  return c
}

function getSeriesTrackingBits(cs) {
  if (!cs || !cs.Tracking || typeof cs.Tracking !== 'string') return null
  const total = cs.ReqScans || 0
  const t = cs.Tracking
  if (t.length < total) return null
  if (total === 90) return t

  const expectedCount = cs.Count ?? t.split('').filter(c => c === '1').length
  for (let start = 0; start <= t.length - total; start++) {
    const window = t.slice(start, start + total)
    const count = window.split('').filter(c => c === '1').length
    if (count === expectedCount) {
      return window
    }
  }
  return t.slice(t.length - total)
}

function Subpanel({ cat, items, onClose }) {
  const { t } = useUi()
  const { openWiki } = useWikiNavigation()
  const panelRef = useRef(null)
  const [linkError, setLinkError] = useState(null)
  const handleOpenLink = async (url) => {
    setLinkError(null)
    if (isWikiUrl(url)) {
      openWiki(url)
      return
    }
    try {
      await invoke('open_url', { url })
    } catch (err) {
      const message = typeof err === 'string' ? err : err?.message || String(err)
      console.error('Failed to open collectible link:', err)
      setLinkError(message)
    }
  }

  useEffect(() => {
    setLinkError(null)
    if (cat) document.body.style.overflow = 'hidden'
    else document.body.style.overflow = ''
    return () => { document.body.style.overflow = '' }
  }, [cat])

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-end transition-opacity duration-300 ${cat ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'}`}
    >
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={panelRef}
        className={`relative w-full max-w-xl bg-(--color-panel) border-l border-white/10 h-full overflow-y-auto custom-scrollbar transition-transform duration-300 ${cat ? 'translate-x-0' : 'translate-x-full'}`}
      >
        {cat && (
          <>
            <div className="sticky top-0 z-10 flex items-center gap-4 px-5 py-4 bg-(--color-panel) border-b border-white/10">
              {cat.icon && <ItemImage src={cat.icon} alt="" className="w-16 h-16 rounded-xl object-cover shrink-0" placeholderClassName="w-16 h-16 rounded-xl shrink-0" />}
              <div className="flex-1 min-w-0">
                <p className="text-lg font-bold text-white truncate">{cat.label}</p>
                <p className="text-sm" style={{ color: cat.color }}>{cat.count} / {cat.total}</p>
              </div>
              <button onClick={onClose} className="text-white/50 hover:text-white p-1">
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            {cat.guide && (
              <div className="px-5 py-3 bg-white/3 border-b border-white/10">
                <p className="text-xs text-kronos-dim leading-relaxed">{cat.guide}</p>
                <div className="flex gap-3">
                  {cat.guideSource && (
                    <button onClick={() => handleOpenLink(cat.guideSource)} className="mt-1.5 text-xs font-bold text-kronos-accent hover:underline cursor-pointer">
                      {t('ui.collectibles.wiki_guide_link')}
                    </button>
                  )}
                  {cat.videoGuide && (
                    <button onClick={() => handleOpenLink(cat.videoGuide)} className="mt-1.5 text-xs font-bold text-kronos-accent hover:underline cursor-pointer">
                      {t('ui.collectibles.video_guide_link')}
                    </button>
                  )}
                </div>
                {linkError && (
                  <div role="alert" className="mt-2 p-2 rounded-lg bg-red-950/80 border border-red-500/30 text-red-300 text-xs flex items-center justify-between gap-2">
                    <span>{linkError}</span>
                    <button type="button" onClick={() => setLinkError(null)} className="text-red-300 hover:text-white px-1 cursor-pointer">×</button>
                  </div>
                )}
              </div>
            )}
            <div className="divide-y divide-white/5">
              {items.map((item, i) => (
                <div key={item.key ?? i} className="flex items-center gap-3 px-4 py-2.5">
                  <div className={`w-2 h-2 rounded-full shrink-0 ${item.found === true ? 'bg-emerald-400' : item.found === null ? 'bg-amber-300/60' : 'bg-white/10'}`} title={item.found === null ? 'Individual scan status unavailable' : undefined} />
                  {item.icon && <ItemImage src={item.icon} alt="" className="w-7 h-7 rounded object-cover shrink-0" placeholderClassName="w-7 h-7 rounded shrink-0" />}
                  <div className="min-w-0 flex-1">
                    <span className="block text-sm text-white/80 truncate">{item.name}</span>
                    {item.location && <span className="block text-xs text-kronos-dim leading-relaxed mt-0.5 wrap-break-word">{item.location}</span>}
                  </div>
                  {item.found && (
                    <svg className="w-4 h-4 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

function ProgressCard({ icon, label, subtitle, count, total, color, onClick }) {
  const { t } = useUi()
  const pct = total > 0 ? Math.round((count / total) * 100) : 0
  return (
    <div
      className={`glass-panel rounded-[18px] overflow-hidden flex h-32 ${onClick ? 'cursor-pointer hover:brightness-110' : ''}`}
      onClick={onClick}
    >
      <div className="shrink-0 w-24 sm:w-32 h-full overflow-hidden">
        {icon ? (
          <ItemImage src={icon} alt="" className="w-full h-full object-cover" placeholderClassName="w-full h-full" />
        ) : (
          <div className="w-full h-full flex items-center justify-center" style={{ backgroundColor: color + '22' }}>
            <span style={{ color, fontWeight: 'bold', fontSize: '28px' }}>{label?.[0] || '?'}</span>
          </div>
        )}
      </div>
      <div className="flex-1 relative overflow-hidden">
        <div className="absolute inset-0" style={{ background: `linear-gradient(to right, transparent, var(--color-panel) 40px)` }} />
        <div className="relative z-10 h-full flex flex-col justify-center px-3 py-2 min-w-0">
          <p className="text-sm font-bold text-white leading-tight line-clamp-3 wrap-break-word">{label}</p>
          {subtitle && <p className="text-[10px] text-kronos-dim leading-tight line-clamp-2 wrap-break-word">{subtitle}</p>}
          {total > 0 ? (
            <>
              <p className="text-xs font-bold mt-1" style={{ color }}>{count} / {total}</p>
              <div className="w-full h-1 rounded-full bg-white/10 overflow-hidden mt-1">
                <div className="h-full rounded-full transition-all duration-500" style={{ width: `${pct}%`, backgroundColor: color, boxShadow: `0 0 4px ${color}66` }} />
              </div>
            </>
          ) : count > 0 && (
            <p className="text-xs font-bold mt-1" style={{ color }}>{t('ui.collectibles.found_total_unverified', { count })}</p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Collectibles() {
  const { t } = useUi()
  const { inventoryData, dict, exportData } = useMonitoring()
  const [uiPath, setUiPath] = useState('')
  const [selectedCat, setSelectedCat] = useState(null)
  const [subpanelItems, setSubpanelItems] = useState([])
  const [collectibleLocations, setCollectibleLocations] = useState({})
  useEffect(() => {
    invoke('get_ui_path').then(setUiPath).catch(() => { })
    invoke('read_file_bytes', { relative: 'data/assets/data/collectible-locations.json' })
      .then((bytes) => setCollectibleLocations(JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)))))
      .catch(() => setCollectibleLocations({}))
  }, [])

  const collectibleSeries = inventoryData?.collectibleSeries ?? []
  const discoveredMarkers = inventoryData?.discoveredMarkers ?? []
  const loreFragmentScans = inventoryData?.loreFragmentScans ?? []
  const songItemsOwned = inventoryData?.songItems ?? []

  const fragName = useCallback((type, codexEntry) => {
    const leaf = type.split('/').pop()
    return (codexEntry?.name && dict[codexEntry.name])
      || dict['/Lotus/Language/Fragments/' + leaf + 'Name']
      || dict['/Lotus/Language/Fragments/' + leaf]
      || leaf.replace(/(Fragment|Name)$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').trim()
  }, [dict])

  const openSubpanel = useCallback((cardCat, buildItems) => {
    setSelectedCat(cardCat)
    setSubpanelItems(buildItems())
  }, [])

  const closeSubpanel = useCallback(() => {
    setSelectedCat(null)
    setSubpanelItems([])
  }, [])

  const seriesCards = useMemo(() => CATEGORIES.filter(c => c.type === 'series').map((cat) => {
    const cs = collectibleSeries.find(s => s.CollectibleType === cat.key)
    const trackingBits = getSeriesTrackingBits(cs)
    const card = {
      key: cat.key,
      icon: cat.icon && uiPath ? convertFileSrc(`${uiPath}/${cat.icon}`) : null,
      label: collectibleDisplayLabel(cat, t),
      color: cat.color,
      count: cs?.Count ?? 0,
      total: cs?.ReqScans ?? 0,
      guide: collectibleLocations.seriesMeta?.[cat.key]?.note || collectibleLocations.fragmentGuides?.[cat.label]?.note,
      guideSource: collectibleLocations.seriesMeta?.[cat.key]?.source || collectibleLocations.fragmentGuides?.[cat.label]?.source,
    }
    return {
      ...card,
      onClick: () => openSubpanel(card, () => {
        const groupSize = collectibleLocations.seriesMeta?.[cat.key]?.groupSize ?? 4
        return Array.from({ length: card.total }, (_, i) => {
          const itemKey = `${Math.floor(i / groupSize) + 1}-${(i % groupSize) + 1}`
          const data = collectibleLocations.series?.[cat.key]?.[itemKey]
          const isFound = trackingBits ? trackingBits[i] === '1' : null
          return {
            key: itemKey,
            name: `${data?.name || collectibleDisplayLabel(cat, t)} (${itemKey})`,
            location: data?.location,
            found: isFound,
          }
        }).sort((a, b) => (a.found === b.found ? compareTextNumeric(a.name, b.name) : a.found ? 1 : -1))
      }),
    }
  }), [collectibleSeries, collectibleLocations, uiPath, openSubpanel])

  const markerCards = useMemo(() => CATEGORIES.filter(c => c.type === 'marker').map((cat) => {
    const m = discoveredMarkers.find(m => m.tag === cat.key)
    const markerMeta = collectibleLocations.markers?.[cat.key]
    const definedTotal = markerMeta?.total ?? (m ? (m.discoveryState || []).length * 32 : 0)
    
    let foundCount = 0
    if (m?.discoveryState) {
      if (definedTotal === 1) {
        foundCount = m.discoveryState.some(bits => bits > 0) ? 1 : 0
      } else {
        m.discoveryState.forEach((bits, areaIdx) => {
          for (let bit = 0; bit < 32; bit++) {
            const globalIdx = areaIdx * 32 + bit
            if (globalIdx < definedTotal && (bits & (1 << bit))) {
              foundCount++
            }
          }
        })
      }
    }

    const card = {
      key: cat.key,
      icon: cat.icon && uiPath ? convertFileSrc(`${uiPath}/${cat.icon}`) : null,
      label: collectibleDisplayLabel(cat, t),
      subtitle: cat.key.includes('Cave') ? t('ui.collectibles.subtitle_caves') : t('ui.collectibles.subtitle_areas'),
      color: cat.color,
      count: foundCount,
      total: definedTotal,
      guide: markerMeta?.note,
      guideSource: markerMeta?.source,
    }
    return {
      ...card,
      onClick: () => openSubpanel(card, () => {
        if (!m || !m.discoveryState) return [{ key: 'placeholder', name: t('ui.collectibles.not_loaded'), found: false }]
        const items = (markerMeta?.items || []).map((info, idx) => {
          let isFound = false
          if (definedTotal === 1) {
            isFound = m.discoveryState.some(bits => bits > 0)
          } else {
            const areaIdx = Math.floor(idx / 32)
            const bit = idx % 32
            const bits = m.discoveryState[areaIdx] ?? 0
            isFound = (bits & (1 << bit)) !== 0
          }
          return {
            key: `${cat.key}_${idx}`,
            name: info.name || `Cave ${idx + 1}`,
            location: info.location,
            found: isFound,
          }
        })
        return items.length
          ? items.sort((a, b) => (a.found === b.found ? compareTextNumeric(a.name, b.name) : a.found ? 1 : -1))
          : [{ key: 'placeholder', name: t('ui.collectibles.none_discovered'), found: false }]
      }),
    }
  }), [discoveredMarkers, collectibleLocations, uiPath, openSubpanel])

  // Real, authoritative per-category item catalog from DE's own ExportCodex.json
  // (loreFragments/songs/fighterFrames sections) - not a hand-maintained count.
  // This is what actually exists in the game, whether the player has found it yet
  // or not, so the subpanel can list every item (not just what's been scanned).
  const codexCatalog = useMemo(() => {
    const codex = exportData?.ExportCodex
    if (!codex) return {}
    const out = {}
    for (const cat of CATEGORIES) {
      if (cat.type !== 'fragment') continue
      const section = codex[cat.codexSection ?? 'loreFragments'] ?? {}
      out[cat.label] = Object.entries(section)
        .filter(([itemType]) => cat.match(itemType))
        .map(([itemType, entry]) => ({ itemType, leaf: itemType.split('/').pop(), entry }))
    }
    // Newer Somachord-style tracks (Caliber Chicks, Onlyne, etc.) are granted
    // as owned MiscItems (/SongItems/) instead of scan-based codex progress,
    // and have no ExportCodex "songs" entries at all - fold them into the
    // same Somachord Tunes catalog (sourced from ExportResources.json
    // instead) so they show up as more tracks in the same collectible, not a
    // separate card.
    const resourceExports = exportData?.ExportResources
    if (resourceExports) {
      const songItemEntries = Object.entries(resourceExports)
        .filter(([itemType]) => itemType.startsWith('/Lotus/Types/Items/SongItems/'))
        .map(([itemType, entry]) => ({ itemType, leaf: itemType.split('/').pop(), entry }))
      out['Somachord Tunes'] = [...(out['Somachord Tunes'] ?? []), ...songItemEntries]
    }
    return out
  }, [exportData])

  const foundSet = useMemo(() => {
    const s = new Set()
    for (const f of loreFragmentScans) {
      if (f.Progress > 0) s.add(f.ItemType)
    }
    for (const it of songItemsOwned) {
      s.add(it.unique_name)
    }
    return s
  }, [loreFragmentScans, songItemsOwned])

  const fragmentCards = useMemo(() => {
    return CATEGORIES.filter(c => c.type === 'fragment').map((cat) => {
      const catalog = codexCatalog[cat.label] ?? []
      const foundCount = catalog.filter((it) => foundSet.has(it.itemType)).length
      const card = {
        key: cat.label,
        icon: cat.icon && uiPath ? convertFileSrc(`${uiPath}/${cat.icon}`) : null,
        label: collectibleDisplayLabel(cat, t),
        color: cat.color,
        count: foundCount,
        total: catalog.length,
        guide: collectibleLocations.fragmentGuides?.[cat.label]?.note,
        guideSource: collectibleLocations.fragmentGuides?.[cat.label]?.source,
        videoGuide: collectibleLocations.fragmentGuides?.[cat.label]?.video_guide,
      }
      return {
        ...card,
        onClick: () => openSubpanel(card, () => {
          if (!catalog.length) return [{ key: 'placeholder', name: t('ui.collectibles.catalog_not_loaded'), found: false }]
          return catalog
            .map((it) => {
              const locData = collectibleLocations.fragmentItems?.[cat.label]?.[it.leaf]
              const name = fragName(it.itemType, it.entry)
              const isSongItem = it.itemType.startsWith('/Lotus/Types/Items/SongItems/')
              return {
                key: it.itemType,
                name,
                location: locData?.location ?? (isSongItem ? getSongItemLocationText(it.leaf) : undefined),
                found: foundSet.has(it.itemType),
              }
            })
            .sort((a, b) => (a.found === b.found ? compareText(a.name, b.name) : a.found ? 1 : -1))
        }),
      }
    })
  }, [codexCatalog, foundSet, uiPath, openSubpanel, collectibleLocations, fragName])

  return (
    <PageLayout titleKey="screen.collectibles">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-4 pb-4">
        {seriesCards.map(({ key, ...card }) => <ProgressCard key={key} {...card} />)}
        {markerCards.map(({ key, ...card }) => <ProgressCard key={key} {...card} />)}
        {fragmentCards.map(({ key, ...card }) => <ProgressCard key={key} {...card} />)}
      </div>
      <Subpanel cat={selectedCat} items={subpanelItems} onClose={closeSubpanel} />
    </PageLayout>
  )
}
