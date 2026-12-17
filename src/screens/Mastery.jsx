/**
 * Mastery.jsx
 *
 * Tracks the user's Mastery Rank (MR) progress, starchart completion, and
 * equipment leveling status.
 *
 * DATA FLOW
 * ─────────────────────────────────────────
 * 1. MonitoringContext provides the full inventory and account stats.
 * 2. This file calculates cumulative Mastery XP based on item ranks and
 *    compares it against the official Warframe MR thresholds.
 *
 * FEATURES
 * ─────────────────────────────────────────
 * - Real-time progress bar towards the next Mastery Rank.
 * - Breakdown of XP sources (Warframes vs Weapons vs Starchart).
 * - "Incomplete" list of items that still need to be mastered.
 * - Dynamic rank icons loaded via Tauri's `get_mastery_icons_path()`.
 */
import { useState, useEffect, useMemo } from 'react';
import { useUi } from '../contexts/UiContext'
import { PageLayout, Card, MonitorState } from '../components/UI';
import { Trophy, X, Check, Circle } from 'lucide-react';
import { useMonitoring } from '../contexts/MonitoringContext';
import { convertFileSrc, invoke } from '../lib/logging/tauri';
import { IS_PREVIEW } from '../lib/buildProfile';
import { formatNumber } from '../lib/formatNumber';
import PreviewMasteryLayout from '../components/PreviewMasteryLayout';
import { compareText } from '../lib/textCompare';

// Each MR1–30 rank costs a flat 75,000 XP. Cumulative at MR30 = 2,250,000.
// Legendary ranks (MR31+) each cost 147,500 XP.

// MR title lookup - wiki Module:MasteryRank
// Slug index = Math.ceil(rank / 3); maps to the mastery.title_* i18n keys.
const MR_TITLE_SLUGS = ['', 'initiate', 'novice', 'disciple', 'seeker', 'hunter', 'eagle', 'tiger', 'dragon', 'sage', 'master'];
function mrTitleKey(rank) {
  if (rank === 0) return 'mastery.title_unranked';
  if (rank === 30) return 'mastery.title_true_master';
  if (rank < 30) return `mastery.title_${MR_TITLE_SLUGS[Math.ceil(rank / 3)] ?? 'master'}`;
  return 'mastery.title_legendary';
}
const RANK_NAMES = [
"Unranked", "Initiate", "SilverInitiate", "GoldInitiate",
"Novice", "SilverNovice", "GoldNovice",
"Disciple", "SilverDisciple", "GoldDisciple",
"Seeker", "SilverSeeker", "GoldSeeker",
"Hunter", "SilverHunter", "GoldHunter",
"Eagle", "SilverEagle", "GoldEagle",
"Tiger", "SilverTiger", "GoldTiger",
"Dragon", "SilverDragon", "GoldDragon",
"Sage", "SilverSage", "GoldSage",
"Master", "MiddleMaster", "GrandMaster"];

function getMRIcon(rank, basePath) {
  if (!basePath) return '';
  let filename = '';
  if (rank <= 30) {
    const name = RANK_NAMES[rank] || '';
    filename = `Rank${rank.toString().padStart(2, '0')}${name}.png`;
  } else {
    filename = `Rank${rank}.png`;
  }
  return convertFileSrc(`${basePath}/${filename}`);
}

function getXPForRank(rank) {
  if (rank <= 0) return 0;
  // MR1-30: quadratic formula (wiki) - rank² × 2500
  // Cumulative at MR30 = 2,250,000
  if (rank <= 30) return rank * rank * 2500;
  // Legendary ranks: 2,250,000 + 147,500 per legendary level
  return 2250000 + (rank - 30) * 147500;
}
function getXPNeededFor(rank) {
  if (rank <= 0) return 0;
  // XP needed for next rank: (2r-1) × 2500
  if (rank <= 30) return (2 * rank - 1) * 2500;
  return 147500;
}

export default function Mastery() {
  const { t, locale } = useUi()
  const { inventoryData, isInventoryLoading, masteryProgress } = useMonitoring();
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [iconsPath, setIconsPath] = useState('');
  const [uiPath, setUiPath] = useState('');
  const [hideNonMastery, setHideNonMastery] = useState(false);

  useEffect(() => {
    invoke('get_mastery_icons_path').then(setIconsPath).catch(console.error);
    invoke('get_ui_path').then(setUiPath).catch(() => {});
  }, []);

  // Recomputes a dedup/reduce over the full inventory for ~19 categories -
  // expensive enough that leaving it as a plain const (recomputed on every
  // render, including trivial UI state changes like closing the detail
  // modal) caused a noticeable freeze before the UI responded. Memoized so
  // it only reruns when the underlying inventory data actually changes.
  const itemCompletion = useMemo(() => {
    if (!inventoryData) return [];

    const getStats = (cat) => {
      let items = [];
      if (cat === 'archgun') {
        items = (inventoryData.archweapons ?? []).filter((i) => i.weapon_type === 'archgun');
      } else if (cat === 'archmelee') {
        items = (inventoryData.archweapons ?? []).filter((i) => i.weapon_type === 'archmelee');
      } else if (cat === 'kitguns') {
        // Display-only breakdown - the mastery-relevant total lives on
        // 'secondary' below (DE tracks Kitguns as Secondary weapons in the
        // game's own mastery count, confirmed against the user's real profile:
        // Secondary mastered matched exactly once Kitguns were folded in).
        items = inventoryData.kitgunChambers ?? [];
      } else if (cat === 'zaws') {
        // Display-only breakdown - see 'melee' below. Folding Zaws into Melee
        // reproduced the user's real in-game Melee total exactly (185/234).
        items = inventoryData.zawStrikes ?? [];
      } else if (cat === 'secondary') {
        items = [...(inventoryData.secondary ?? []), ...(inventoryData.kitgunChambers ?? [])];
      } else if (cat === 'melee') {
        items = [...(inventoryData.melee ?? []), ...(inventoryData.zawStrikes ?? [])];
      } else if (cat === 'moas') {
        items = inventoryData.moaHeads ?? [];
      } else if (cat === 'hounds') {
        items = inventoryData.houndHeads ?? [];
      } else if (cat === 'companion_weapons') {
        items = inventoryData.companion_weapons ?? [];
      } else if (cat === 'plexus') {
        items = inventoryData.plexus ?? [];
      } else if (cat === 'companions') {
        // Kavats/Kubrows/Predasites/Vulpaphylas only - the game tracks this as
        // its own mastery bucket separate from Sentinels/MOAs/Hounds/Plexus
        // ("Robotics" below), confirmed against the user's real profile.
        items = inventoryData.beasts ?? [];
      } else if (cat === 'robotics') {
        // Display-only aggregate matching DE's own combined Sentinels/MOA/Hound/
        // Sentinel-Weapon mastery bucket - excluded from totalXP below since
        // 'sentinels', 'companion_weapons', 'moas' and 'hounds' each already
        // contribute their XP individually above.
        items = [
        ...(inventoryData.sentinels ?? []),
        ...(inventoryData.moaHeads ?? []),
        ...(inventoryData.houndHeads ?? []),
        ...(inventoryData.companion_weapons ?? [])];

      } else if (cat === 'vehicles') {
        // Display-only aggregate - excluded from totalXP below since archwings/
        // necramechs/kdrives/plexus each already contribute their XP
        // individually. Matches DE's own Vehicles mastery bucket (confirmed
        // against the user's real profile: Plexus is the "+1" item missing from
        // the app's previous archwing+kdrive-only total).
        items = [
        ...(inventoryData.archwings ?? []),
        ...(inventoryData.necramechs ?? []),
        ...(inventoryData.kdrives ?? []),
        ...(inventoryData.plexus ?? [])];

      } else {
        items = inventoryData[cat] ?? [];
      }
      // Deduplicate - mastery is only counted once per item type
      const uniqueItems = Object.values(
        items.reduce((acc, item) => {
          // Use sanitized name to collapse duplicates (e.g. Grimoire)
          // Modular items already have the mastery part as their unique_name
          const isModular = ['kitguns', 'zaws', 'amps', 'moas', 'hounds', 'beasts', 'companions', 'kdrives'].includes(cat);
          const key = isModular ? item.unique_name : (item.name || "").trim().toLowerCase();

          if (!acc[key] || (item.mastery_xp || 0) > (acc[key].mastery_xp || 0)) {
            acc[key] = item;
          }
          return acc;
        }, {})
      );
      const mastered = uniqueItems.filter((i) => i.mastered).length;
      const total = uniqueItems.length;
      const earnedXP = uniqueItems.reduce((s, i) => s + (i.mastery_xp || 0), 0);
      return { mastered, total, earnedXP, items: uniqueItems, catKey: cat };
    };

    return [
    { label: t('mastery.cat_warframe'), ...getStats('warframes') },
    { label: t('mastery.cat_primary'), ...getStats('primary') },
    { label: t('mastery.cat_secondary'), ...getStats('secondary') },
    { label: t('mastery.cat_melee'), ...getStats('melee') },
    // Kitgun/Zaw XP is already counted via the merged Secondary/Melee rows
    // above - these are display-only breakdowns of that same total.
    { label: t('mastery.cat_kitgun'), ...getStats('kitguns'), isSummary: true },
    { label: t('mastery.cat_zaw'), ...getStats('zaws'), isSummary: true },
    { label: t('mastery.cat_amp'), ...getStats('amps') },
    { label: t('mastery.cat_sentinel'), ...getStats('sentinels') },
    { label: t('mastery.cat_sentinel_weapon'), ...getStats('companion_weapons') },
    { label: t('mastery.cat_moa'), ...getStats('moas') },
    { label: t('mastery.cat_hound'), ...getStats('hounds') },
    // Combined Sentinels/MOA/Hound/Sentinel-Weapon total DE tracks as a single
    // "Robotics" mastery bucket - display-only, XP already counted above.
    { label: t('mastery.cat_robotics'), ...getStats('robotics'), isSummary: true },
    { label: t('mastery.cat_companions'), ...getStats('companions') },
    { label: t('mastery.cat_archwing'), ...getStats('archwings') },
    { label: t('mastery.cat_archgun'), ...getStats('archgun') },
    { label: t('mastery.cat_archmelee'), ...getStats('archmelee') },
    { label: t('mastery.cat_necramech'), ...getStats('necramechs') },
    { label: t('mastery.cat_kdrive'), ...getStats('kdrives') },
    { label: t('mastery.cat_plexus'), ...getStats('plexus') },
    // Combined Archwing/Necramech/K-Drive/Plexus total DE tracks as a single
    // "Vehicles" mastery bucket - display-only, XP already counted above.
    { label: t('mastery.cat_vehicles'), ...getStats('vehicles'), isSummary: true }];
  }, [inventoryData, t]);

  if (isInventoryLoading || inventoryData === undefined) {
    return (
      <PageLayout titleKey="screen.mastery">
        <MonitorState isLoading className="py-20" />
      </PageLayout>);

  }

  if (inventoryData === null) {
    return (
      <PageLayout titleKey="screen.mastery">
        <MonitorState className="py-20" />
      </PageLayout>);

  }


  const { account, intrinsics, starchart } = inventoryData;

  const rjIntrinsics = (intrinsics ?? []).filter((i) => i.name.startsWith('Railjack'));
  const drifterIntrinsics = (intrinsics ?? []).filter((i) => i.name.startsWith('Drifter'));

  const intrinsicCompletion = [
  {
    label: t('mastery.cat_railjack_intrinsic'),
    mastered: rjIntrinsics.reduce((s, i) => s + i.rank, 0),
    total: 50,
    earnedXP: rjIntrinsics.reduce((s, i) => s + i.mastery_xp, 0),
    items: rjIntrinsics,
    type: 'intrinsic'
  },
  {
    label: t('mastery.cat_drifter_intrinsic'),
    mastered: drifterIntrinsics.reduce((s, i) => s + i.rank, 0),
    total: 40,
    earnedXP: drifterIntrinsics.reduce((s, i) => s + i.mastery_xp, 0),
    items: drifterIntrinsics,
    type: 'intrinsic'
  }];


  const starchartData = inventoryData.starchart ?? {};
  const starchartTotal = starchartData.total ?? 0;
  const starchartCompletion = [
  {
    label: t('mastery.cat_starchart'),
    mastered: starchartData.origin ?? 0,
    total: starchartTotal,
    earnedXP: starchartData.origin_xp ?? 0,
    type: 'starchart',
    nodes: starchartData.nodes ?? [],
    nodeType: 'origin'
  },
  {
    label: t('mastery.cat_steel_path'),
    mastered: starchartData.steel_path ?? 0,
    total: starchartTotal,
    earnedXP: starchartData.steel_path_xp ?? 0,
    type: 'starchart',
    nodes: starchartData.nodes ?? [],
    nodeType: 'sp'
  }];


  const totalXP = [
  ...itemCompletion.filter((i) => !i.isSummary), // exclude Robotic aggregate (double-count)
  ...intrinsicCompletion,
  ...starchartCompletion].
  reduce((s, b) => s + b.earnedXP, 0);

  const currentRank = account.mastery_rank;
  const isLegendary = currentRank > 30;
  const nextRank = currentRank + 1;
  const xpAtCurrent = getXPForRank(currentRank);
  const xpNeeded = getXPNeededFor(nextRank);
  const xpIntoRank = Math.max(0, totalXP - xpAtCurrent);
  const xpUntilNext = Math.max(0, xpNeeded - xpIntoRank);
  const progress = masteryProgress;
  const isRankUpReady = progress >= 100;
  const currentTitle = t(mrTitleKey(currentRank), currentRank > 30 ? { n: currentRank - 30 } : undefined);
  const nextTitle = t(mrTitleKey(nextRank), nextRank > 30 ? { n: nextRank - 30 } : undefined);

  const Section = ({ title, items, kind, gridCols = "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6" }) =>
  <div className="space-y-3" data-preview-mastery-section={IS_PREVIEW ? kind : undefined}>
      <h3 className="text-xs font-bold text-kronos-accent uppercase tracking-widest opacity-70">
        {title}
      </h3>
      <div className={`grid ${gridCols} gap-2`} data-preview-mastery-grid={IS_PREVIEW ? kind : undefined}>
        {items.map((item) =>
      <div
        key={item.label}
        onClick={() => setSelectedCategory(item)}
        onKeyDown={IS_PREVIEW ? (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            setSelectedCategory(item);
          }
        } : undefined}
        role={IS_PREVIEW ? 'button' : undefined}
        tabIndex={IS_PREVIEW ? 0 : undefined}
        aria-label={IS_PREVIEW ? `${item.label}: ${item.mastered} / ${item.total}` : undefined}
        data-preview-mastery-card={IS_PREVIEW ? '' : undefined}
        className={`rounded p-2 flex flex-col items-center justify-center text-center transition-all duration-200 hover:glow-hover cursor-pointer active:scale-95 border-2 ${item.mastered < item.total ?
        'bg-kronos-panel/10 border-dashed border-kronos-accent opacity-100' :
        'bg-kronos-panel border-kronos-panel/40'}`
        }>
        
            <span className="text-[10px] text-kronos-dim uppercase font-bold truncate w-full px-1">
              {item.label}
            </span>
            <span className="text-sm font-mono font-bold text-kronos-accent">
              {item.mastered}/{item.total}
            </span>
            {item.earnedXP > 0 &&
        <span className="text-[10px] text-kronos-dim uppercase font-bold truncate w-full px-1">
                ({formatNumber(item.earnedXP, locale)} {t('mastery.mp_close')}
        </span>
        }
          </div>
      )}
      </div>
    </div>;


  return (
    <PageLayout titleKey="screen.mastery">
      <PreviewMasteryLayout enabled={IS_PREVIEW}>
      <div className="space-y-8">
        {/* MR card */}
        <Card glow className="p-0 overflow-hidden border-kronos-accent/30 shadow-2xl">
          {/* Rank-up banner - shown when ready*/}
          {isRankUpReady &&
          <div
            data-preview-mastery-rank-state={IS_PREVIEW ? 'ready' : undefined}
            className="flex flex-col md:flex-row relative overflow-hidden bg-linear-to-br from-kronos-accent/20 via-kronos-accent/5 to-transparent min-h-[400px]">
              {/* Content on the left */}

              <div className="relative z-10 flex-1 p-4 sm:p-10 flex flex-col items-start text-left">
                <div className="flex flex-wrap items-center gap-4 sm:gap-12 mb-6 sm:mb-8">
                  <div className="relative">
                    <img src={getMRIcon(currentRank, iconsPath)} alt="" className="w-20 h-20 opacity-40 grayscale contrast-125" />
                    <p className="text-[10px] text-kronos-dim uppercase font-black mt-2">{t('mastery.current_rank')}: {currentRank}</p>
                  </div>

                  <div className="flex flex-col items-center">
                    <div className="w-12 h-px bg-linear-to-r from-transparent via-kronos-accent to-transparent mb-1" />
                    <div className="text-kronos-accent font-black text-sm">{t('ui.inventory.ready_status')}</div>
                    <div className="w-12 h-px bg-linear-to-r from-transparent via-kronos-accent to-transparent mt-1" />
                  </div>

                  <div className="relative">
                    <img src={getMRIcon(nextRank, iconsPath)} alt="" className="w-32 h-32 drop-shadow-[0_0_30px_rgba(var(--color-accent-rgb),0.4)]" />
                    <p className="text-xs text-kronos-accent uppercase font-black mt-2 tracking-[0.2em]">{t('mastery.next')}{nextRank > 30 ? `LR${nextRank - 30}` : `MR${nextRank}`}</p>
                  </div>
                </div>

                <h2 className="text-2xl sm:text-4xl font-black text-kronos-text uppercase tracking-tighter mb-2 max-w-lg leading-none">{t('mastery.rank_up_available')}

              </h2>
                <p className="text-xl text-kronos-accent font-bold italic mb-6">
                  {t('mastery.advance_to', { title: nextTitle })}
                </p>

                <div className="text-sm text-kronos-dim max-w-sm leading-relaxed border-t border-kronos-accent/10 pt-6">
                  {t('mastery.rank_up_test')}
                </div>
              </div>

              {/* Teshin Image on the right - transparent png */}
              <div
                data-preview-mastery-art={IS_PREVIEW ? '' : undefined}
                className="relative w-full md:w-[45%] h-80 md:h-[450px] overflow-visible">
                <img
                src={uiPath ? convertFileSrc(`${uiPath}/teshin.png`) : ''}
                alt="Teshin"
                className="absolute bottom-0 right-0 w-full h-full object-contain object-bottom pointer-events-none" />
              
              </div>
            </div>
          }

          {/* Progress card - visible only when NOT ready for rank up */}
          {!isRankUpReady &&
          <div
            data-preview-mastery-rank-state={IS_PREVIEW ? 'progress' : undefined}
            className="bg-linear-to-br from-kronos-accent/10 via-transparent to-transparent p-4 sm:p-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 mb-6">
                <div className="flex items-center gap-3 sm:gap-6">
                  <div className="relative w-14 h-14 sm:w-20 sm:h-20 shrink-0 flex items-center justify-center">
                    <img
                    src={getMRIcon(currentRank, iconsPath)}
                    alt=""
                    className="w-14 h-14 sm:w-20 sm:h-20 object-contain relative z-10 drop-shadow-[0_0_15px_rgba(var(--color-accent-rgb),0.6)]" />
                  
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] text-kronos-accent uppercase font-black tracking-[0.2em] sm:tracking-[0.3em] mb-1 opacity-80">{t('mastery.current_rank')}</div>
                    <h2 className="text-2xl sm:text-4xl font-black text-kronos-text leading-none tracking-tight">
                      {currentRank > 30 ? t('mastery.heading_legendary_rank', { rank: currentRank - 30 }) : t('mastery.heading_mastery_rank', { rank: currentRank })}
                    </h2>
                    <p className="text-base sm:text-lg text-kronos-dim mt-1 font-bold italic tracking-wider flex items-center gap-2">
                      {currentTitle}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col md:items-end">
                  <div className="text-[10px] text-kronos-accent uppercase font-black tracking-[0.3em] mb-2 opacity-80">{t('mastery.next_rank')}</div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <div className="text-2xl font-black text-kronos-accent uppercase tracking-wide leading-none">
                        {nextRank > 30 ? `LR${nextRank - 30}` : `MR${nextRank}`}
                      </div>
                      <div className="text-[10px] text-kronos-dim uppercase font-bold tracking-tighter mt-1 opacity-60">
                        {nextTitle}
                      </div>
                    </div>
                    <img src={getMRIcon(nextRank, iconsPath)} alt="" className="w-12 h-12 drop-shadow-[0_0_10px_rgba(var(--color-accent-rgb),0.2)]" />
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="relative pt-10 pb-2">
                  {/* Floating Label (Top) */}
                  <div
                  className="absolute top-0 flex flex-col items-center -translate-x-1/2 transition-all duration-1000 ease-out"
                  style={{ left: `clamp(max(15%, 85px), ${progress}%, min(85%, calc(100% - 85px)))` }}>
                  
                    <div className="text-[10px] sm:text-xs font-black text-kronos-accent uppercase whitespace-nowrap bg-kronos-bg/80 backdrop-blur-md px-2 sm:px-3 py-1 rounded border border-kronos-accent/30 mb-1 shadow-lg">
                      {formatNumber(totalXP, locale)} {t('mastery.progress_unit')} | {formatNumber(xpUntilNext, locale)} {t('checklist.left')}
                  </div>
                    <div className="w-px h-3 bg-kronos-accent/60" />
                  </div>

                  {/* Progress Track */}
                  <div className="bg-kronos-bg/60 h-7 rounded-full border border-white/5 overflow-hidden shadow-inner relative flex items-center">
                    <div
                    className="absolute inset-y-0 left-0 bg-kronos-accent transition-all duration-1000 ease-out shadow-[0_0_15px_rgba(var(--color-accent-rgb),0.5)]"
                    style={{ width: `${Math.max(0, progress)}%` }} />
                  

                    {/* Percentage Label inside Bar */}
                    <div
                    className={`absolute inset-y-0 flex items-center px-3 transition-all duration-1000 ease-out font-black text-sm pointer-events-none z-20 ${progress > 20 ? 'text-kronos-bg' : 'text-kronos-accent'}`
                    }
                    style={{
                      left: `${progress}%`,
                      transform: progress > 20 ? 'translateX(-100%)' : 'translateX(0%)'
                    }}>
                    
                      {progress.toFixed(1)}%
                    </div>

                    {/* Graduation marks */}
                    {[25, 50, 75].map((p) =>
                  <div key={p} className="absolute top-0 bottom-0 w-px bg-kronos-bg/80 z-10" style={{ left: `${p}%` }} />
                  )}
                  </div>

                  {/* Floor/Ceiling Labels */}
                  <div className="flex justify-between gap-3 mt-3 px-1 items-center">
                    <span className="text-sm text-kronos-dim font-black uppercase tracking-widest opacity-60">{formatNumber(xpAtCurrent, locale)}</span>
                    <span className="text-sm text-kronos-dim font-black uppercase tracking-widest opacity-60">{formatNumber(getXPForRank(nextRank), locale)}</span>
                  </div>
                </div>
              </div>
            </div>
          }
        </Card>

        <div className="space-y-8">
          <Section title={t('mastery.section_item_completion')} items={itemCompletion} kind="items" />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8" data-preview-mastery-secondary={IS_PREVIEW ? '' : undefined}>
            <Section title={t('mastery.section_intrinsic_completion')} items={intrinsicCompletion} kind="intrinsics" gridCols="grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-2" />
            <Section title={t('mastery.section_starchart_completion')} items={starchartCompletion} kind="starchart" gridCols="grid-cols-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-2" />
          </div>
        </div>
      </div>
      </PreviewMasteryLayout>

      {/* Detail Modal */}
      {selectedCategory &&
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-kronos-bg/80 backdrop-blur-xs animate-in fade-in duration-200"
        role={IS_PREVIEW ? 'dialog' : undefined}
        aria-modal={IS_PREVIEW ? true : undefined}
        aria-labelledby={IS_PREVIEW ? 'preview-mastery-dialog-title' : undefined}
        data-preview-mastery-modal={IS_PREVIEW ? '' : undefined}
        onClick={() => setSelectedCategory(null)}>
        
          <Card
          glow
          className="w-full max-w-2xl max-h-[80vh] flex flex-col p-0 overflow-hidden shadow-2xl border border-kronos-panel"
          onClick={(e) => e.stopPropagation()}>
          
            <div className="p-6 border-b border-kronos-panel flex items-center justify-between bg-kronos-panel/20">
              <div className="flex-1">
                <h3 id={IS_PREVIEW ? 'preview-mastery-dialog-title' : undefined} className="text-xl font-bold text-kronos-accent">{selectedCategory.label}{t('mastery.details')}</h3>
                <p className="text-sm text-kronos-dim">
                  {selectedCategory.mastered} / {selectedCategory.total}{t('mastery.completed')}
              </p>
              </div>

              <div className="flex items-center gap-6">
                {selectedCategory.type === 'starchart' &&
              <label className="flex items-center gap-2 cursor-pointer group">
                    <div
                  className={`w-4 h-4 rounded border flex items-center justify-center transition-all duration-200 ${hideNonMastery ?
                  'bg-kronos-accent border-kronos-accent' :
                  'border-kronos-dim group-hover:border-kronos-accent'}`
                  }
                  onClick={() => setHideNonMastery(!hideNonMastery)}>
                  
                      {hideNonMastery && <Check size={12} className="text-kronos-bg" />}
                    </div>
                    <span className="text-[10px] font-black uppercase text-kronos-dim group-hover:text-kronos-accent tracking-widest select-none">{t('mastery.hide_non_mastery')}

                </span>
                  </label>
              }

                <button
                onClick={() => setSelectedCategory(null)}
                className="p-2 hover:bg-kronos-panel rounded-full transition-colors text-kronos-dim hover:text-kronos-text">
                
                  <X size={24} />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 custom-scrollbar space-y-2">
              {selectedCategory.type === 'starchart' ?
            (() => {
              let nodes = selectedCategory.nodes ?? [];
              if (hideNonMastery) {
                nodes = nodes.filter((n) => n.mastery_xp > 0);
              }

              if (!nodes.length) return (
                <div className="text-center py-8 text-kronos-dim italic">{t('mastery.no_mastery_nodes')}

                </div>);

              const bySystem = {};
              nodes.forEach((n) => {
                if (!bySystem[n.system]) bySystem[n.system] = [];
                bySystem[n.system].push(n);
              });
              return Object.entries(bySystem).sort(([a], [b]) => compareText(a, b)).map(([sys, sysNodes]) => {
                const done = selectedCategory.nodeType === 'sp' ?
                sysNodes.filter((n) => n.sp_played).length :
                sysNodes.filter((n) => n.played).length;
                return (
                  <div key={sys}>
                        <p className="text-[10px] font-black text-kronos-accent uppercase tracking-widest mt-4 mb-1">
                          {sys} <span className="text-kronos-dim font-normal normal-case">({done}/{sysNodes.length})</span>
                        </p>
                        {sysNodes.sort((a, b) => compareText(a.name, b.name)).map((node) => {
                      const completed = selectedCategory.nodeType === 'sp' ? node.sp_played : node.played;
                      const hasXP = node.mastery_xp > 0;
                      return (
                        <div key={node.tag} className={`flex items-center justify-between p-2 rounded bg-kronos-panel/10 border border-kronos-panel/20 mb-1 ${completed ? 'opacity-50' : ''}`}>
                              <div className="flex items-center gap-2">
                                {completed ?
                            <Check size={14} className="text-green-500 shrink-0" /> :
                            <Circle size={14} className="text-kronos-dim shrink-0" />}
                                <span className={`text-xs font-medium ${completed ? 'text-kronos-dim line-through' : 'text-kronos-text'}`}>
                                  {node.name}
                                </span>
                                {node.isJunction &&
                            <span className="text-[8px] bg-kronos-accent/20 text-kronos-accent px-1 rounded font-black uppercase tracking-tighter">{t('mastery.junction')}

                            </span>
                            }
                              </div>

                              <div className="text-[10px] font-mono text-right">
                                {hasXP ?
                            <span className="text-kronos-accent">+{formatNumber(node.mastery_xp, locale)} {t('mastery.mp')}</span> :

                            <span className="text-kronos-dim/30 italic uppercase text-[9px]">{t('mastery.non_mastery')}</span>
                            }
                              </div>
                            </div>);

                    })}
                      </div>);

              });
            })() :
            selectedCategory.items && selectedCategory.items.length > 0 ?
            selectedCategory.items.
            slice().
            sort((a, b) => a.mastered === b.mastered ? compareText(a.name, b.name) : a.mastered ? 1 : -1).
            map((item, idx) =>
            <div
              key={item.unique_name || item.name || idx}
              className={`flex items-center justify-between p-3 rounded bg-kronos-panel/10 border border-kronos-panel/20 ${item.mastered ? 'opacity-60' : ''}`}>
              
                      <div className="flex items-center gap-3">
                        {item.mastered ?
                <Check size={18} className="text-green-500" /> :

                <Circle size={18} className="text-kronos-dim" />
                }
                        <span className={`font-medium ${item.mastered ? 'text-kronos-dim line-through decoration-kronos-panel' : 'text-kronos-text'}`}>
                          {item.name}
                        </span>
                      </div>
                      {/* MODIFIED: Now shows rank and XP */}
                      <div className="text-xs font-mono text-kronos-dim text-right">
                        <div>{t('ui.comp.rank')}{item.rank || 0}</div>
                        <div className="text-[10px] opacity-75">
                          {item.mastery_xp ? `${formatNumber(item.mastery_xp, locale)} ${t('mastery.mp')}` : `0 ${t('mastery.mp')}`}
                        </div>
                      </div>
                    </div>
            ) :

            <div className="text-center py-8 text-kronos-dim italic">{t('mastery.no_items_found')}

            </div>
            }
            </div>
          </Card>
        </div>
      }
    </PageLayout>);

}
