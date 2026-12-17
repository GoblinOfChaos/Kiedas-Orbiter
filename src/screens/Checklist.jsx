/**
 * Checklist.jsx
 *
 * A personal task tracker for daily and weekly Warframe activities.
 *
 * DATA STORAGE
 * ─────────────────────────────────────────
 * - Task definitions are hardcoded in the `tasks` array.
 * - Completion status and visibility preferences are persisted to
 *   `localStorage`.
 * - Standing values and ranks are read from inventoryData.Affiliations.
 * - Focus is read from inventoryData.DailyFocus.
 *
 * FEATURES
 * ─────────────────────────────────────────
 * - Separate sections for Daily, Weekly, and Standings.
 * - Progress counters for all categories.
 * - Ability to hide/show individual tasks.
 * - Auto-resets based on time (daily/weekly).
 */
import { useState, useEffect, useMemo } from 'react';
import { useUi } from '../contexts/UiContext'
import { formatNumber } from '../lib/formatNumber';
import { Check, Circle, Eye, EyeOff } from 'lucide-react';
import { PageLayout } from '../components/UI';
import { useMonitoring } from '../contexts/MonitoringContext';
import { invoke, convertFileSrc } from '../lib/logging/tauri';
import { listen } from '@tauri-apps/api/event';

const tasks = [
{ id: 'baro', label: 'Baro Ki\'Teer', labelKey: 'ui.dashboard.baro_kiteer', reset: 'baro' },
{ id: 'sortie', label: 'Sortie', labelKey: 'ui.dashboard.sortie', reset: 'daily' },
{ id: 'foundry', label: 'Check Foundry', labelKey: 'checklist.task_foundry', reset: 'daily' },
{ id: 'syndicates', label: 'Syndicate Standing', labelKey: 'checklist.task_syndicates', reset: 'daily' },
{ id: 'focus', label: 'Daily Focus Cap', labelKey: 'checklist.task_focus', reset: 'daily' },
{ id: 'steel_path', label: 'Steel Path Incursions', labelKey: 'ui.dashboard.sp_incursions', reset: 'daily' },
{ id: 'acrithis_daily', label: 'Acrithis Daily', labelKey: 'checklist.task_acrithis_daily', reset: 'daily' },
{ id: 'ticker', label: 'Ticker\'s Railjack Crew', labelKey: 'checklist.task_ticker', reset: 'daily' },
{ id: 'marie', label: 'Marie\'s Shop', labelKey: 'checklist.task_marie', reset: 'daily' },
{ id: 'glast', label: 'Ergo Glast: Tenet Melee', labelKey: 'checklist.task_glast', reset: 'glast' },
{ id: 'eleanor', label: 'Eleanor\'s Shop (1999)', labelKey: 'checklist.task_eleanor', reset: 'eleanor' },
{ id: 'grandmother', label: 'Grandmother\'s Tokens', labelKey: 'checklist.task_grandmother', reset: 'other' },
{ id: 'yonta_daily', label: 'Yonta: Daily Voidplumes', labelKey: 'checklist.task_yonta_daily', reset: 'other' },
{ id: 'voca', label: 'Loid: Voca', labelKey: 'checklist.task_voca', reset: 'other' },
{ id: 'nightwave', label: 'Nightwave Season', labelKey: 'checklist.task_nightwave', reset: 'season' },
{ id: 'nightwave_weekly', label: 'Nightwave Weekly Missions', labelKey: 'checklist.task_nightwave_weekly', reset: 'weekly' },
{ id: 'nightwave_spend', label: 'Nightwave Cred Offerings', labelKey: 'checklist.task_nightwave_spend', reset: 'weekly' },
{ id: 'ayatan', label: "Maroo's Ayatan Hunt", labelKey: 'checklist.task_ayatan', reset: 'weekly' },
{ id: 'clem', label: "Help Clem", labelKey: 'checklist.task_clem', reset: 'weekly' },
{ id: 'narmer', label: 'Help Kahl: Break Narmer', labelKey: 'checklist.task_narmer', reset: 'weekly' },
{ id: 'archon', label: 'Archon Hunt', labelKey: 'ui.dashboard.archon_hunt', reset: 'weekly' },
{ id: 'circuit', label: 'Duviri Circuit', labelKey: 'checklist.task_circuit', reset: 'weekly' },
{ id: 'circuit_sp', label: 'Duviri Circuit SP', labelKey: 'checklist.task_circuit_sp', reset: 'weekly' },
{ id: 'pulses', label: 'Pulses: Netracell & Archimedea', labelKey: 'checklist.task_pulses', reset: 'weekly' },
{ id: 'calendar', label: '1999 Calendar', labelKey: 'checklist.task_calendar', reset: 'weekly' },
{ id: 'invigorations', label: 'Helminth Invigoration', labelKey: 'checklist.task_invigorations', reset: 'weekly' },
{ id: 'descendia', label: 'Descendia', labelKey: 'checklist.task_descendia', reset: 'weekly' },
{ id: 'descendia_sp', label: 'Descendia SP', labelKey: 'checklist.task_descendia_sp', reset: 'weekly' },
{ id: 'palladino', label: 'Palladino\'s Shop', labelKey: 'checklist.task_palladino', reset: 'weekly' },
{ id: 'yonta_weekly', label: 'Yonta: Weekly Shop', labelKey: 'checklist.task_yonta_weekly', reset: 'weekly' },
{ id: 'acrithis_weekly', label: 'Acrithis Weekly', labelKey: 'checklist.task_acrithis_weekly', reset: 'weekly' },
{ id: 'teshin', label: 'Teshin Shop', labelKey: 'checklist.task_teshin', reset: 'weekly' },
{ id: 'bird3', label: 'Bird 3 Shop', labelKey: 'checklist.task_bird3', reset: 'weekly' },
{ id: 'nightcap', label: 'Nightcap Shop', labelKey: 'checklist.task_nightcap', reset: 'weekly' }];


const AFFILIATION_TAGS = {
  steel: 'SteelMeridianSyndicate',
  perrin: 'PerrinSyndicate',
  arbiters: 'ArbitersSyndicate',
  suda: 'CephalonSudaSyndicate',
  veil: 'RedVeilSyndicate',
  newloka: 'NewLokaSyndicate',
  simaris: 'LibrarySyndicate',
  ostron: 'CetusSyndicate',
  quills: 'QuillsSyndicate',
  solaris: 'SolarisSyndicate',
  vox: 'VoxSyndicate',
  ventkids: 'VentKidsSyndicate',
  entrati: 'EntratiSyndicate',
  necraloid: 'NecraloidSyndicate',
  cavia: 'EntratiLabSyndicate',
  holdfasts: 'ZarimanSyndicate',
  hex: 'HexSyndicate',
  conclave: 'ConclaveSyndicate',
  event: 'EventSyndicate'
};

const NO_RANK_SYNDICATES = ['simaris'];

// Maps shorthand tag → ExportSyndicates key
const TAG_TO_EXPORT_KEY = {
  steel: 'SteelMeridianSyndicate',
  perrin: 'PerrinSyndicate',
  arbiters: 'ArbitersSyndicate',
  suda: 'CephalonSudaSyndicate',
  veil: 'RedVeilSyndicate',
  newloka: 'NewLokaSyndicate',
  conclave: 'ConclaveSyndicate',
  simaris: 'LibrarySyndicate',
  ostron: 'CetusSyndicate',
  quills: 'QuillsSyndicate',
  solaris: 'SolarisSyndicate',
  vox: 'VoxSyndicate',
  ventkids: 'VentKidsSyndicate',
  entrati: 'EntratiSyndicate',
  necraloid: 'NecraloidSyndicate',
  cavia: 'EntratiLabSyndicate',
  holdfasts: 'ZarimanSyndicate',
  hex: 'HexSyndicate'
};

const toHex = (val) => '#' + val.slice(4).toLowerCase();

function hexToRgb(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return { r, g, b };
}

function rgbToHex({ r, g, b }) {
  return '#' + [r, g, b].map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('');
}

function relativeLuminance({ r, g, b }) {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(hexToRgb(hex1));
  const l2 = relativeLuminance(hexToRgb(hex2));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function darkenBgForContrast(bg, fg, minRatio = 3.5) {
  if (contrastRatio(bg, fg) >= minRatio) return bg;
  let rgb = hexToRgb(bg);
  const fgLum = relativeLuminance(hexToRgb(fg));
  // If fg is dark, lighten bg; if fg is light, darken bg
  const step = fgLum > 0.2 ? -8 : 8;
  for (let i = 0; i < 30; i++) {
    rgb = { r: rgb.r + step, g: rgb.g + step, b: rgb.b + step };
    const candidate = rgbToHex(rgb);
    if (contrastRatio(candidate, fg) >= minRatio) return candidate;
  }
  return rgbToHex(rgb);
}

// Icons that can't be loaded from ExportTextIcons (no matching iconKey) use local PNGs
const LOCAL_ICONS = {
  ostron: 'FactionOstron.png',
  quills: 'FactionQuills.png',
  solaris: 'FactionSolarisUnited.png',
  vox: 'FactionVoxSolaris.png',
  entrati: 'FactionEntrati.png',
  necraloid: 'FactionNecraloid.png',
  cavia: 'FactionCavia.png',
  holdfasts: 'FactionHoldfasts.png',
  hex: 'FactionHex.png'
};

// Icons that load from ExportTextIcons via CDN
const CDN_ICONS = {
  steel: 'MERIDIAN',
  perrin: 'PERRIN',
  arbiters: 'HEXIS',
  suda: 'SUDA',
  veil: 'REDVEIL',
  newloka: 'LOKA',
  conclave: 'CONCLAVE',
  simaris: 'SIMARIS',
  ventkids: 'VENTKIDS'
};

// Non-syndicate entries that need manual config (focus schools etc.)
const EXTRA_CONFIG = {
  focus: { accent: 'var(--color-accent)', iconKey: 'FOCUS' },
  zenurik: { accent: 'var(--color-accent)', iconKey: 'ZENURIK_CLEAN' },
  naramon: { accent: 'var(--color-accent)', iconKey: 'NARAMON_CLEAN' },
  vazarin: { accent: 'var(--color-accent)', iconKey: 'VAZARIN_CLEAN' },
  madurai: { accent: 'var(--color-accent)', iconKey: 'MADURAI_CLEAN' },
  unairu: { accent: 'var(--color-accent)', iconKey: 'UNAIRU_CLEAN' }
};

function buildSyndicateConfig(exportSyndicates) {
  const config = { ...EXTRA_CONFIG };
  // Build exportKey → tag reverse map for alignment lookups
  const exportKeyToTag = {};
  for (const [tag, exportKey] of Object.entries(TAG_TO_EXPORT_KEY)) {
    exportKeyToTag[exportKey] = tag;
  }
  for (const [tag, exportKey] of Object.entries(TAG_TO_EXPORT_KEY)) {
    const data = exportSyndicates?.[exportKey];
    let bg = data?.backgroundColour?.value ? toHex(data.backgroundColour.value) : '#1a1a2e';
    const accent = data?.colour?.value ? toHex(data.colour.value) : '#a0a0a0';
    bg = darkenBgForContrast(bg, accent);
    // Parse alignments → { ally_tag: true, enemy_tag: true }
    const allies = {};
    const enemies = {};
    if (data?.alignments) {
      for (const [otherKey, value] of Object.entries(data.alignments)) {
        const otherTag = exportKeyToTag[otherKey];
        if (!otherTag) continue;
        if (value > 0) allies[otherTag] = true;else
        if (value < 0) enemies[otherTag] = true;
      }
    }
    config[tag] = { bg, accent, allies, enemies };
    if (LOCAL_ICONS[tag]) config[tag].localIcon = LOCAL_ICONS[tag];
    if (CDN_ICONS[tag]) config[tag].iconKey = CDN_ICONS[tag];
  }
  return config;
}

// labelKey values are English-only for now (no verified official DE
// localization on hand for these faction/school names) - kept so a future
// wiki-verified translation pass only needs to add locale entries, not
// touch this code again. standingDisplayLabel() below falls back to
// `label` if a key has no translation, same pattern as Checklist's own
// `task.labelKey` and Collectibles' `collectibleDisplayLabel()`.
const FOCUS_SCHOOLS = [
{ id: 'zenurik', label: 'Zenurik', labelKey: 'checklist.school_zenurik', key: 'AP_POWER' },
{ id: 'naramon', label: 'Naramon', labelKey: 'checklist.school_naramon', key: 'AP_TACTIC' },
{ id: 'vazarin', label: 'Vazarin', labelKey: 'checklist.school_vazarin', key: 'AP_DEFENSE' },
{ id: 'madurai', label: 'Madurai', labelKey: 'checklist.school_madurai', key: 'AP_ATTACK' },
{ id: 'unairu', label: 'Unairu', labelKey: 'checklist.school_unairu', key: 'AP_WARD' }];


const standings = [
// Focus total
{ id: 'focus_total', label: 'Daily Focus', labelKey: 'checklist.standing_daily_focus', color: 'focus' },

// Focus schools
...FOCUS_SCHOOLS.map((s) => ({ id: s.id, label: s.label, labelKey: s.labelKey, color: s.id, focusKey: s.key })),

// Faction Syndicates
{ id: 'steel', label: 'Steel Meridian', labelKey: 'checklist.syn_steel', tag: 'steel' },
{ id: 'perrin', label: 'Perrin Sequence', labelKey: 'checklist.syn_perrin', tag: 'perrin' },
{ id: 'arbiters', label: 'Arbiters of Hexis', labelKey: 'checklist.syn_arbiters', tag: 'arbiters' },
{ id: 'suda', label: 'Cephalon Suda', labelKey: 'checklist.syn_suda', tag: 'suda' },
{ id: 'veil', label: 'Red Veil', labelKey: 'checklist.syn_veil', tag: 'veil' },
{ id: 'newloka', label: 'New Loka', labelKey: 'checklist.syn_newloka', tag: 'newloka' },

// Cephalon Simaris
{ id: 'simaris', label: 'Cephalon Simaris', labelKey: 'checklist.syn_simaris', tag: 'simaris' },

// Open World - Cetus
{ id: 'ostron', label: 'Ostron', labelKey: 'checklist.syn_ostron', tag: 'ostron' },
{ id: 'quills', label: 'The Quills', labelKey: 'checklist.syn_quills', tag: 'quills' },

// Open World - Fortuna
{ id: 'solaris', label: 'Solaris United', labelKey: 'checklist.syn_solaris', tag: 'solaris' },
{ id: 'vox', label: 'Vox Solaris', labelKey: 'checklist.syn_vox', tag: 'vox' },
{ id: 'ventkids', label: 'Ventkids', labelKey: 'checklist.syn_ventkids', tag: 'ventkids' },

// Open World - Necralisk
{ id: 'entrati', label: 'Entrati', labelKey: 'checklist.syn_entrati', tag: 'entrati' },
{ id: 'necraloid', label: 'Necraloid', labelKey: 'checklist.syn_necraloid', tag: 'necraloid' },
{ id: 'cavia', label: 'Cavia', labelKey: 'checklist.syn_cavia', tag: 'cavia' },

// Zariman
{ id: 'holdfasts', label: 'Holdfasts', labelKey: 'checklist.syn_holdfasts', tag: 'holdfasts' },
{ id: 'hex', label: 'The Hex', labelKey: 'checklist.syn_hex', tag: 'hex' },

// Other
{ id: 'conclave', label: 'Conclave', labelKey: 'checklist.syn_conclave', tag: 'conclave' }];

function standingDisplayLabel(entry, t) {
  return (entry.labelKey && t(entry.labelKey) !== entry.labelKey) ? t(entry.labelKey) : entry.label
}


const formatTimeLeft = (ms, nowLabel = 'Now') => {
  if (!ms || ms <= 0 || isNaN(ms)) return nowLabel;
  const days = Math.floor(ms / (1000 * 60 * 60 * 24));
  const hours = Math.floor(ms % (1000 * 60 * 60 * 24) / (1000 * 60 * 60));
  const minutes = Math.floor(ms % (1000 * 60 * 60) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
};

const TaskCard = ({ task, completed, hidden, onToggle, onHide, timeLeft, nextResetTime }) => {
  const { t } = useUi();
  const resetLabels = { daily: t('checklist.reset_daily'), weekly: t('checklist.reset_weekly'), biweekly: t('checklist.reset_biweekly'), other: t('checklist.reset_other'), baro: t('checklist.reset_baro'), glast: t('checklist.reset_glast'), eleanor: t('checklist.reset_eleanor'), season: t('dashboard.season') };
  const displayTime = completed && nextResetTime ?
  `next: ${timeLeft}` :
  timeLeft;
  return (
    <div
      className={`p-3 rounded-lg border transition-all ${completed ?
      'bg-kronos-accent/10 border-kronos-accent/30' :
      hidden ?
      'opacity-30' :
      ''}`
      }
      style={{
        backgroundColor: completed ?
        'rgba(var(--color-accent-rgb), 0.1)' :
        hidden ?
        undefined :
        'rgba(var(--color-panel-rgb, 26, 26, 46), 0.4)',
        borderColor: completed ?
        'rgba(var(--color-accent-rgb), 0.3)' :
        hidden ?
        'rgba(255,255,255,0.05)' :
        'rgba(255,255,255,0.05)'
      }}>
      
      <div className="flex items-start justify-between mb-1">
        <span className={`text-[14px] ${completed ? 'line-through text-kronos-dim' : ''}`}>
          {(task.labelKey && t(task.labelKey) !== task.labelKey) ? t(task.labelKey) : task.label}
        </span>
        <span className="text-[10px] px-1.5 py-0.5 rounded text-kronos-accent shrink-0" style={{ backgroundColor: 'rgba(var(--color-accent-rgb), 0.2)' }}>
          {resetLabels[task.reset]}
        </span>
      </div>
      <div className="flex items-center justify-between mt-2">
        <span className="text-[12px] text-kronos-dim">{displayTime}</span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={onHide}
            className="p-1 rounded hover:bg-white/10"
            title={hidden ? t('checklist.show_label') : t('checklist.hide_label')}>
            
            {hidden ? <Eye size={14} /> : <EyeOff size={14} />}
          </button>
          <button
            onClick={onToggle}
            className="p-1 rounded hover:bg-white/10">
            
            {completed ?
            <Check className="text-kronos-accent" size={16} /> :

            <Circle className="text-kronos-dim" size={16} />
            }
          </button>
        </div>
      </div>
    </div>);

};

const ColorFilters = ({ config }) => {
  const colors = [...new Set(Object.values(config).map((c) => c.accent).filter((c) => c && !c.startsWith('var')))];
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }}>
      <defs>
        {colors.map((color) => {
          const { r, g, b } = hexToRgb(color);
          const rn = (r / 255).toFixed(4);
          const gn = (g / 255).toFixed(4);
          const bn = (b / 255).toFixed(4);
          const id = 'cf-' + color.slice(1);
          return (
            <filter key={id} id={id} colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values="0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 1 0" result="lum" />
              <feColorMatrix type="matrix" in="lum" values={`${rn} 0 0 0 0  ${gn} 0 0 0 0  ${bn} 0 0 0 0  0 0 0 1 0`} />
            </filter>);

        })}
      </defs>
    </svg>);

};

const TintedIcon = ({ src, size = 'w-8 h-8', accent }) => {
  if (accent?.startsWith?.('var')) {
    return <img src={src} alt="" className={`${size} object-contain shrink-0`} style={{ filter: 'brightness(0) invert(1)' }} />;
  }
  const filterId = accent ? `url(#cf-${accent.slice(1)})` : undefined;
  return (
    <img
      src={src}
      alt=""
      className={`${size} object-contain shrink-0`}
      style={{ filter: filterId }} />);


};
const FACTION_TAGS = new Set(['steel', 'perrin', 'arbiters', 'suda', 'veil', 'newloka']);

const StandingCard = ({ standing, affiliation, earnedStanding, rankCap, dailyCap, iconUrl, localIconUrl, supportedSyndicate, syndicateConfig, hoveredTag, onHover }) => {
  const rank = affiliation?.Title ?? 0;
  const { t, locale } = useUi();
  const tagKey = standing.tag || standing.color;
  const config = syndicateConfig[tagKey] || { bg: '#1a1a2e', accent: '#a0a0a0' };
  const isNegative = rank < 0;
  const progress = isNegative ?
  Math.min(100, Math.max(0, (Math.abs(rankCap) - Math.abs(earnedStanding)) / Math.abs(rankCap) * 100)) :
  Math.min(100, earnedStanding / rankCap * 100);
  const isPledged = supportedSyndicate === AFFILIATION_TAGS[standing.tag];
  const isFaction = FACTION_TAGS.has(tagKey);
  const isAlly = hoveredTag && config.allies?.[hoveredTag];
  const isEnemy = hoveredTag && config.enemies?.[hoveredTag];
  const isDimmed = hoveredTag && tagKey !== hoveredTag && !isAlly && !isEnemy;
  const overlayBadge = isAlly ? '+' : isEnemy ? '−' : null;
  const hoverBg = isAlly ? '#166534' : isEnemy ? '#991b1b' : null;
  const iconSrc = iconUrl || localIconUrl;
  const showWasteTip = isFaction && isPledged;

  const handleMouseEnter = () => {if (isFaction) onHover?.(tagKey);};
  const handleMouseLeave = () => {if (isFaction) onHover?.(null);};

  return (
    <div
      className="rounded-lg relative transition-all duration-200 flex min-w-0 sm:min-w-[280px]"
      style={{
        backgroundColor: hoverBg || config.bg,
        border: `2px solid ${config.accent}44`,
        opacity: isDimmed ? 0.3 : 1
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}>
      
      {overlayBadge &&
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-20 overflow-hidden rounded-lg">
          <span className="text-[150px] font-black text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.8)]">{overlayBadge}</span>
        </div>
      }

      {/* Icon column -- full card height, tinted with accent */}
      {iconSrc &&
      <div
        className="w-16 sm:w-24 shrink-0 flex items-center justify-center p-1.5 sm:p-2"
        style={{ backgroundColor: config.accent + '22', borderRight: `2px solid ${config.accent}44` }}>
        
          <TintedIcon src={iconSrc} accent={config.accent} size="w-12 h-12 sm:w-20 sm:h-20" />
        </div>
      }

      {/* Content */}
      <div className="flex-1 min-w-0 p-3 flex flex-col gap-1.5 relative">
        {/* Row 1: Name -- Rank X */}
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[15px] font-mono font-bold" style={{ color: config.accent }}>
            {standingDisplayLabel(standing, t)}{isPledged ? ' ★' : ''}
          </span>
          {rank !== 0 &&
          <span className="text-[11px] shrink-0 font-mono font-bold" style={{ color: config.accent, opacity: 0.6 }}>{t('ui.comp.rank')}
            {rank}
            </span>
          }
        </div>

        {/* Row 2: Progress bar */}
        <div className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: 'rgba(0,0,0,0.35)' }}>
          <div
            className="h-full rounded-full transition-all"
            style={{ width: `${progress}%`, backgroundColor: config.accent }} />
          
        </div>

        {/* Row 3: total / max */}
        <span className="text-[14px] font-mono font-bold" style={{ color: config.accent }}>
          {formatNumber(earnedStanding, locale)}
          <span style={{ opacity: 0.7 }}> / {formatNumber(rankCap, locale)}</span>
        </span>

        {/* Row 4: daily remaining */}
        {dailyCap > 0 &&
        <span className="text-[12px] font-mono font-bold" style={{ color: config.accent, opacity: 0.6 }}>{t('checklist.daily')}
          {formatNumber(dailyCap, locale)}
          </span>
        }

        {/* Waste tip tooltip */}
        {showWasteTip &&
        <div className="absolute bottom-2 right-2 z-50">
            <div className="group relative">
              <span className="text-base cursor-help">ⓘ</span>
              <div className="absolute right-0 bottom-full mb-2 w-72 p-4 rounded-lg bg-kronos-panel border border-white/20 text-sm text-kronos-dim opacity-0 group-hover:opacity-100 transition-opacity shadow-xl z-100 pointer-events-none">{t('checklist.standing_warning')}

            </div>
            </div>
          </div>
        }
      </div>
    </div>);

};

export default function Checklist() {
  const { t, locale } = useUi()
  const { inventoryData, ExportTextIcons, worldState, ES } = useMonitoring();
  const supportedSyndicate = inventoryData?.SupportedSyndicate || null;
  const SYNDICATE_CONFIG = useMemo(() => buildSyndicateConfig(ES), [ES]);
  const [hoveredTag, setHoveredTag] = useState(null);
  const [uiPath, setUiPath] = useState('');

  useEffect(() => {invoke('get_ui_path').then(setUiPath).catch(() => {});}, []);

  const [completed, setCompleted] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('checklist_completed') || '{}');
    } catch {return {};}
  });
  const [hiddenMap, setHiddenMap] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('checklist_hidden') || '{}');
    } catch {return {};}
  });
  const [autoTrack, setAutoTrack] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('checklist_auto_track') || 'true');
    } catch {return true;}
  });
  // Netracell/Deep Archimedea completion has no inventory-data signal at all
  // (checked exhaustively: no PeriodicMissionCompletions tag, no
  // ChallengeProgress entry) - the only detection is log_scanner.rs live-
  // parsing EE.log for the run's completion line and emitting this event, so
  // unlike every other auto-tracked task here, this one is persisted
  // locally rather than read from inventoryData each render.
  const [lastConquestCompletion, setLastConquestCompletion] = useState(() => {
    try {return parseInt(localStorage.getItem('checklist_last_conquest_completion') || '0', 10);} catch {return 0;}
  });
  useEffect(() => {
    const unlisten = listen('conquest-completed', () => {
      const now = Date.now();
      setLastConquestCompletion(now);
      try {localStorage.setItem('checklist_last_conquest_completion', String(now));} catch {}
    });
    return () => {unlisten.then((f) => f());};
  }, []);
  // Reset boundary in effect at the moment each task was marked complete - lets us
  // auto-uncheck a task once its daily/weekly reset has passed instead of leaving
  // it checked forever.
  const [completedResetAt, setCompletedResetAt] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('checklist_completed_reset_at') || '{}');
    } catch {return {};}
  });
  const [showHiddenTasks, setShowHiddenTasks] = useState(false);
  const [cdnBase, setCdnBase] = useState('');
  const periodicCompletions = inventoryData?.PeriodicMissionCompletions ?? inventoryData?.periodicMissionCompletions ?? [];

  // ── Auto-complete from inventory & worldstate ──
  useEffect(() => {
    if (!autoTrack || !inventoryData) return;
    const t = new Date();
    const todayStart = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()));
    const lastMonday = new Date(todayStart);
    lastMonday.setUTCDate(lastMonday.getUTCDate() - (lastMonday.getUTCDay() + 6) % 7);

    const extractEpoch = (val) => {
      if (!val) return 0;
      if (typeof val === "number") return val;
      if (typeof val === "string") return parseInt(val, 10) || 0;
      if (val.$numberLong) return parseInt(val.$numberLong, 10) || 0;
      if (val.$date) return extractEpoch(val.$date);
      if (val.date) return extractEpoch(val.date);
      if (typeof val[""] !== "undefined") return extractEpoch(val[""]);
      return 0;
    };

    const isAfter = (ts, boundary) => ts >= boundary.getTime();

    const auto = {};

    // 1. Periodic Mission Completions (Ayatan, Clem, Steel Path, Arbitration)
    for (const entry of periodicCompletions) {
      const tag = entry?.tag;
      const ts = extractEpoch(entry?.date);
      if (!ts) continue;
      if (tag === "GetClem" && isAfter(ts, lastMonday)) auto.clem = true;
      else if (tag?.startsWith("TreasureHunt") && isAfter(ts, lastMonday)) auto.ayatan = true;
      else if (tag?.startsWith("HardDaily") && isAfter(ts, todayStart)) auto.steel_path = true;
    }

    // 2. Sortie Auto-Tracking
    const activeSortieId = worldState?.sortie?.id;
    const userLastSortieId = inventoryData?.LastSortieReward?.[0]?.SortieId?.$oid || inventoryData?.LastSortieReward?.[0]?.SortieId;
    if (activeSortieId && userLastSortieId && String(activeSortieId) === String(userLastSortieId)) {
      auto.sortie = true;
    }

    // 3. Archon Hunt Auto-Tracking
    const activeArchonId = worldState?.archonHunt?.id;
    const userLastArchonId = inventoryData?.LastLiteSortieReward?.[0]?.SortieId?.$oid || inventoryData?.LastLiteSortieReward?.[0]?.SortieId;
    if (activeArchonId && userLastArchonId && String(activeArchonId) === String(userLastArchonId)) {
      auto.archon = true;
    }

    // 4. Daily Focus Cap Auto-Tracking
    // inventoryData.DailyFocus is the REMAINING focus earnable today (counts down to 0), not earned-so-far
    const dailyFocusRemaining = inventoryData?.DailyFocus;
    if (dailyFocusRemaining != null && dailyFocusRemaining <= 0) {
      auto.focus = true;
    }

    // 5. Syndicate Standing Auto-Tracking
    // inventoryData.DailyAffiliation is the REMAINING main-syndicate standing
    // earnable today (counts down to 0, same shape as DailyFocus above) -
    // confirmed live 2026-09-03 by cross-checking against the in-game
    // standing page showing 0 remaining for Red Veil while this field also
    // read 0. Hub-specific pools (Cetus/Solaris/Ventkids/Zariman/etc.) each
    // have their own separate DailyAffiliation<Hub> field and are not what
    // this task tracks.
    const dailyAffiliationRemaining = inventoryData?.DailyAffiliation;
    if (dailyAffiliationRemaining != null && dailyAffiliationRemaining <= 0) {
      auto.syndicates = true;
    }

    // 6. Netracell / Deep Archimedea ("Pulses") Auto-Tracking
    // See lastConquestCompletion's declaration above - this is a live
    // EE.log-detected event timestamp, not an inventory field.
    if (lastConquestCompletion && isAfter(lastConquestCompletion, lastMonday)) {
      auto.pulses = true;
    }

    const newlyCompleted = [];
    setCompleted((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const [id, val] of Object.entries(auto)) {
        if (!prev[id]) {
          next[id] = val;
          changed = true;
          if (val) newlyCompleted.push(id);
        }
      }
      return changed ? next : prev;
    });
    if (newlyCompleted.length > 0) {
      setCompletedResetAt((prev) => {
        const next = { ...prev };
        for (const id of newlyCompleted) {
          const taskDef = tasks.find((tk) => tk.id === id);
          const boundary = taskDef ? getNextReset(id, taskDef.reset) : 0;
          if (boundary && boundary > Date.now()) next[id] = boundary;
        }
        return next;
      });
    }
  }, [periodicCompletions, inventoryData, worldState, autoTrack, lastConquestCompletion]);
  const hasInventory = !!inventoryData;
  const [now, setNow] = useState(Date.now());
  const masteryRank = hasInventory ? inventoryData?.account?.mastery_rank ?? 16 : 16;
  const affiliations = hasInventory ? inventoryData?.Affiliations || [] : [];
  const focusXP = hasInventory ? inventoryData?.FocusXP || {} : {};
  const dailyFocus = hasInventory ? inventoryData?.DailyFocus || 0 : 0;
  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  // Local storage persistence
  useEffect(() => {
    localStorage.setItem('checklist_completed', JSON.stringify(completed));
  }, [completed]);

  useEffect(() => {
    localStorage.setItem('checklist_hidden', JSON.stringify(hiddenMap));
  }, [hiddenMap]);
  useEffect(() => {
    localStorage.setItem('checklist_auto_track', JSON.stringify(autoTrack));
  }, [autoTrack]);
  useEffect(() => {
    localStorage.setItem('checklist_completed_reset_at', JSON.stringify(completedResetAt));
  }, [completedResetAt]);

  // Auto-uncheck any completed task once the reset boundary in effect when it was
  // completed has passed, instead of leaving it checked across resets forever.
  useEffect(() => {
    const expiredIds = Object.keys(completedResetAt).filter(
      (id) => completed[id] && now >= completedResetAt[id]
    );
    if (expiredIds.length === 0) return;
    setCompleted((prev) => {
      const next = { ...prev };
      for (const id of expiredIds) next[id] = false;
      return next;
    });
    setCompletedResetAt((prev) => {
      const next = { ...prev };
      for (const id of expiredIds) delete next[id];
      return next;
    });
  }, [now, completed, completedResetAt]);
  useEffect(() => {
    invoke('get_cdn_base_url').then(setCdnBase).catch(() => {});
  }, []);

  const getNextReset = (taskId, resetType) => {
    if (taskId === 'baro' && worldState?.voidTrader) {
      const vt = worldState.voidTrader;
      if (vt.active && vt.expiryMs) {
        return vt.expiryMs;
      }
      if (!vt.active && vt.activationMs) {
        return vt.activationMs;
      }
      return 0;
    }
    if (taskId === 'sortie' && worldState?.sortie?.expiry) {
      const expiry = worldState.sortie.expiry;
      if (expiry instanceof Date && !isNaN(expiry.getTime())) return expiry.getTime();
      return 0;
    }
    if (taskId === 'steel_path' && worldState?.incursions?.expiry) {
      const expiry = worldState.incursions.expiry;
      if (expiry instanceof Date && !isNaN(expiry.getTime())) return expiry.getTime();
      return 0;
    }
    if (taskId === 'archon' && worldState?.archonHunt?.expiry) {
      const expiry = worldState.archonHunt.expiry;
      if (expiry instanceof Date && !isNaN(expiry.getTime())) return expiry.getTime();
      return 0;
    }
    if (taskId === 'nightwave' && worldState?.nightwave?.expiry) {
      const expiry = worldState.nightwave.expiry;
      if (expiry instanceof Date && !isNaN(expiry.getTime())) return expiry.getTime();
      return 0;
    }
    if (taskId === 'glast' || resetType === 'glast' || taskId === 'eleanor' || resetType === 'eleanor') {
      // Both Ergo Glast (Tenet melee) and Eleanor (1999 Coda) rotate on a 4-day (96-hour) cycle at 00:00 UTC
      const ROTATION_EPOCH = 1735344000000; // 2024-12-28T00:00:00Z
      const CYCLE_MS = 4 * 24 * 60 * 60 * 1000;
      const nowMs = Date.now();
      const elapsed = Math.max(0, nowMs - ROTATION_EPOCH);
      const currentCycleIndex = Math.floor(elapsed / CYCLE_MS);
      return ROTATION_EPOCH + (currentCycleIndex + 1) * CYCLE_MS;
    }
    if (resetType === 'daily') {
      const now = new Date();
      const tomorrow = new Date(now);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      tomorrow.setUTCHours(0, 0, 0, 0);
      return tomorrow.getTime();
    }
    if (resetType === 'weekly') {
      // Weekly resets every Monday at 00:00 UTC
      const now = new Date();
      const next = new Date(now);
      next.setUTCHours(0, 0, 0, 0);
      // Day 1 = Monday
      const dayOfWeek = next.getUTCDay();
      const daysUntilMonday = (7 - dayOfWeek + 1) % 7;
      next.setUTCDate(next.getUTCDate() + daysUntilMonday);
      // If next Monday is at or before now, push to following Monday
      // Use < (strictly before) so that exactly at midnight returns current Monday
      if (next.getTime() < now.getTime()) {
        next.setUTCDate(next.getUTCDate() + 7);
      }
      return next.getTime();
    }
    if (resetType === 'biweekly') {
      // Biweekly resets every 2 weeks on Monday at 00:00 UTC
      const now = new Date();
      const next = new Date(now);
      next.setUTCHours(0, 0, 0, 0);
      const dayOfCycle = Math.floor((next.getTime() - 1709251200000) / (14 * 24 * 60 * 60 * 1000));
      const nextCycle = new Date(1709251200000 + (dayOfCycle + 1) * 14 * 24 * 60 * 60 * 1000);
      return nextCycle.getTime();
    }
    if (resetType === 'other') {
      // 8-hour resets
      const now = new Date();
      const next = new Date(now);
      next.setUTCHours(next.getUTCHours() + 8 - next.getUTCHours() % 8, 0, 0, 0);
      if (next.getTime() <= now.getTime()) {
        next.setUTCHours(next.getUTCHours() + 8);
      }
      return next.getTime();
    }
    return 0;
  };

  const formatTimeLeft = (ms) => {
    if (!ms || ms <= 0 || isNaN(ms)) return t('checklist.now');
    const days = Math.floor(ms / (1000 * 60 * 60 * 24));
    const hours = Math.floor(ms % (1000 * 60 * 60 * 24) / (1000 * 60 * 60));
    const minutes = Math.floor(ms % (1000 * 60 * 60) / (1000 * 60));
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  };

  const getIconUrl = (iconKey) => {
    if (!iconKey || !ExportTextIcons || !cdnBase) return null;
    const iconData = ExportTextIcons[iconKey];
    if (!iconData) return null;
    const path = iconData.DIT_AUTO || Object.values(iconData)[0];
    if (!path) return null;
    return cdnBase + path;
  };

  const getLocalIconUrl = (iconKey, localIcon) => {
    if (!localIcon || !uiPath) return null;
    return convertFileSrc(`${uiPath}/${localIcon}`);
  };

  const getAffiliation = (tagKey) => {
    const tag = AFFILIATION_TAGS[tagKey];
    return affiliations.find((a) => a.Tag === tag);
  };

  const RANK_CAPS = {
    5: 132000, 4: 99000, 3: 70000, 2: 44000, 1: 22000, 0: 5000,
    [-1]: -22000, [-2]: -44000
  };

  const getRankCap = (rank) => RANK_CAPS[rank] ?? 22000;

  const getCumulativePreviousCaps = (rank) => {
    if (rank <= 0) return 0;
    if (rank >= 5) return 5000 + 22000 + 44000 + 70000 + 99000;
    if (rank === 4) return 5000 + 22000 + 44000 + 70000;
    if (rank === 3) return 5000 + 22000 + 44000;
    if (rank === 2) return 5000 + 22000;
    if (rank === 1) return 5000;
    return 0;
  };

  const getEarnedStanding = (totalStanding, rank) => {
    if (rank < 0) {
      // Real standing can drop further than the displayed rank's cap (DE
      // doesn't hard-clamp the raw value), but a progress bar showing
      // "further along than 100%" reads as broken - clamp to the cap.
      return Math.max(getRankCap(rank), Math.min(0, totalStanding));
    }
    const previousCaps = getCumulativePreviousCaps(rank);
    return Math.max(0, totalStanding - previousCaps);
  };

  const getDailyCap = () => 16000 + masteryRank * 500;
  const getFocusDailyCap = () => 250000 + masteryRank * 5000;

  const getStandingData = (standing) => {
    if (standing.id === 'focus_total') {
      return { earned: 0, cap: 0, daily: getFocusDailyCap(), isFocusTotal: true };
    }
    if (standing.focusKey) {
      const earned = focusXP?.[standing.focusKey] || 0;
      return { earned, cap: 0, daily: 0, isFocusSchool: true };
    }
    const aff = getAffiliation(standing.tag);
    if (aff) {
      const total = aff.Standing ?? 0;
      if (NO_RANK_SYNDICATES.includes(standing.tag)) {
        return { earned: total, cap: 125000, daily: getDailyCap() };
      }
      const rank = aff.Title ?? 0;
      const earned = getEarnedStanding(total, rank);
      const cap = getRankCap(rank);
      return { earned, cap, daily: getDailyCap() };
    }
    return { earned: 0, cap: 24000, daily: getDailyCap() };
  };

  const toggleTask = (taskId) => {
    const willComplete = !completed[taskId];
    setCompleted((prev) => ({
      ...prev,
      [taskId]: willComplete
    }));
    if (willComplete) {
      const taskDef = tasks.find((tk) => tk.id === taskId);
      const boundary = taskDef ? getNextReset(taskId, taskDef.reset) : 0;
      if (boundary && boundary > Date.now()) {
        setCompletedResetAt((prev) => ({ ...prev, [taskId]: boundary }));
      }
    } else {
      setCompletedResetAt((prev) => {
        if (!(taskId in prev)) return prev;
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  };

  const toggleHidden = (taskId) => {
    setHiddenMap((prev) => ({ ...prev, [taskId]: !prev[taskId] }));
  };

  const allTasks = tasks.map((task) => {
    const taskReset = getNextReset(task.id, task.reset);
    const isCompleted = completed[task.id];
    const sortReset = isCompleted ? taskReset : taskReset - now;
    return {
      ...task,
      sortReset,
      nextReset: taskReset,
      nextResetTime: taskReset,
      timeLeft: formatTimeLeft(taskReset - now)
    };
  }).sort((a, b) => a.sortReset - b.sortReset);

  const visibleTasks = allTasks.filter((t) => showHiddenTasks || !hiddenMap[t.id]);
  const completedTasks = visibleTasks.filter((t) => completed[t.id]).length;

  // Expose tasks for notification manager
  useEffect(() => {
    window.__checklistTasks = allTasks.map((t) => ({
      id: t.id,
      label: t.label,
      labelKey: t.labelKey,
      reset: t.reset,
      nextResetTime: t.nextResetTime
    }));
    // Don't delete on unmount - the notification manager reads this
    // even when the Checklist page isn't active.
  }, [allTasks]);

  return (
    <>
      <ColorFilters config={SYNDICATE_CONFIG} />
      <PageLayout titleKey="screen.checklist" subtitle={t('checklist.subtitle')}>
        {/* Focus Section - Full Width */}
        {hasInventory &&
        <div className="mb-6">
            <div className="rounded-lg p-3 border flex flex-wrap items-center justify-between gap-2 mb-3" style={{ backgroundColor: 'rgba(var(--color-accent-rgb), 0.1)', borderColor: 'rgba(var(--color-accent-rgb), 0.3)' }}>
              <div className="flex items-center gap-3">
                {(() => {
                const config = SYNDICATE_CONFIG['focus'] || { accent: '#a0a0a0', iconKey: 'focus' };
                const iconUrl = getIconUrl(config.iconKey);
                return iconUrl ?
                <TintedIcon src={iconUrl} accent={config.accent} size="w-6 h-6" /> :
                null;
              })()}
                <span className="text-[18px] font-semibold text-kronos-text">{t('checklist.daily_focus')}</span>
              </div>
              <span className="text-[18px] font-mono text-kronos-accent">{formatNumber(dailyFocus, locale)} {t('checklist.left')}</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
              {standings.filter((s) => s.focusKey).map((standing) => {
              const { earned } = getStandingData(standing);
              const config = SYNDICATE_CONFIG[standing.color] || { accent: '#a0a0a0' };
              const iconUrl = getIconUrl(config.iconKey);
              return (
                <div key={standing.id} className="rounded-lg border overflow-hidden flex" style={{ backgroundColor: 'rgba(var(--color-accent-rgb), 0.1)', borderColor: 'rgba(var(--color-accent-rgb), 0.2)' }}>
                    {iconUrl &&
                  <div className="w-14 shrink-0 flex items-center justify-center p-1.5" style={{ borderRight: '1px solid rgba(var(--color-accent-rgb), 0.15)' }}>
                        <TintedIcon src={iconUrl} accent={config.accent} size="w-10 h-10" />
                      </div>
                  }
                    <div className="flex-1 min-w-0 p-2 flex flex-col gap-1">
                      <span className="text-[18px] font-medium truncate" style={{ color: config.accent }}>{standingDisplayLabel(standing, t)}</span>
                      <span className="text-[18px] font-mono" style={{ color: config.accent }}>
                        {formatNumber(earned, locale)}
                      </span>
                    </div>
                  </div>);

            })}
            </div>
          </div>
        }

        {/* Standings Section */}
        {hasInventory &&
        <div className="mb-6">
            <div className="rounded-lg p-3 border flex flex-wrap items-center justify-between gap-2 mb-3" style={{ backgroundColor: 'rgba(var(--color-accent-rgb), 0.1)', borderColor: 'rgba(var(--color-accent-rgb), 0.3)' }}>
              <div className="flex items-center gap-3">
                {uiPath && <TintedIcon src={convertFileSrc(`${uiPath}/Syndicates.png`)} accent="var(--color-accent)" size="w-6 h-6" />}
                <span className="text-[18px] font-semibold text-kronos-text">{t('checklist.standings')}</span>
              </div>
            </div>
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(280px, 100%), 1fr))' }}>
              {standings.filter((s) => !s.id.startsWith('focus') && !s.focusKey).map((standing) => {
              const { earned, cap, daily } = getStandingData(standing);
              const affiliation = getAffiliation(standing.tag);
              const config = SYNDICATE_CONFIG[standing.tag] || { bg: '#1a1a2e', accent: '#a0a0a0', iconKey: null };
              const iconUrl = getIconUrl(config.iconKey);
              const localIconUrl = getLocalIconUrl(config.iconKey, config.localIcon);
              return (
                <StandingCard
                  key={standing.id}
                  standing={standing}
                  affiliation={affiliation}
                  earnedStanding={earned}
                  rankCap={cap}
                  dailyCap={daily}
                  iconUrl={iconUrl}
                  localIconUrl={localIconUrl}
                  supportedSyndicate={supportedSyndicate}
                  syndicateConfig={SYNDICATE_CONFIG}
                  hoveredTag={hoveredTag}
                  onHover={setHoveredTag} />);


            })}
            </div>
          </div>
        }

        {/* Tasks Section - Single Grid */}
        <div className="mb-6">
          <div className="rounded-lg p-3 border flex flex-wrap items-center justify-between gap-2 mb-3" style={{ backgroundColor: 'rgba(var(--color-accent-rgb), 0.1)', borderColor: 'rgba(var(--color-accent-rgb), 0.3)' }}>
            <div className="flex items-center gap-3">
              {uiPath && <img src={convertFileSrc(`${uiPath}/RetroChallenge.png`)} alt="" className="w-6 h-6 object-contain shrink-0" />}
              <span className="text-[14px] font-semibold text-kronos-text">{t('checklist.tasks')}</span>
            </div>
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-1.5 text-[13px] text-kronos-text cursor-pointer select-none"
              title={t('checklist.auto_sync')}>
                <input
                  type="checkbox"
                  checked={autoTrack}
                  onChange={(e) => setAutoTrack(e.target.checked)}
                  className="w-3.5 h-3.5 accent-kronos-accent" />{t('checklist.auto_track')}


              </label>
              <span className="text-[18px] font-bold text-kronos-accent">
                {completedTasks}/{visibleTasks.length}
              </span>
              <button
                onClick={() => setShowHiddenTasks(!showHiddenTasks)}
                className="p-1.5 rounded hover:bg-white/10 transition-colors">
                
                {showHiddenTasks ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
            {visibleTasks.map((task) =>
            <TaskCard
              key={task.id}
              task={task}
              completed={completed[task.id] || false}
              hidden={hiddenMap[task.id] || false}
              onToggle={() => toggleTask(task.id)}
              onHide={() => toggleHidden(task.id)}
              timeLeft={task.timeLeft}
              nextResetTime={task.nextResetTime} />

            )}
          </div>
        </div>
      </PageLayout>
    </>);

}
