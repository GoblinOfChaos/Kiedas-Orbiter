import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useUi } from '../../contexts/UiContext'
import { Card } from '../UI';
import ItemImage from '../ItemImage';
import { Loader2, Check, HelpCircle } from 'lucide-react';
import { listen } from '@tauri-apps/api/event';
import { convertFileSrc, invoke } from '../../lib/logging/tauri';
import { getPrice } from '../../lib/marketEngine';
import { getRelicRewardCounts } from '../../lib/relicRewardModel';
import { debug } from '../../lib/logging/logger';

const RELIC_TIMEOUT = 14500;

const SLOT_WIDTHS = {
  1: 260,
  2: 500,
  3: 750,
  4: 1000
};

export default function RelicRewardOverlay() {
  const { t } = useUi()
  const [data, setData] = useState(null);
  const [localReward, setLocalReward] = useState(null);
  const [ocrResults, setOcrResults] = useState({});
  const [squadSize, setSquadSize] = useState(1);
  const [prices, setPrices] = useState({});
  const [remaining, setRemaining] = useState(RELIC_TIMEOUT);
  const [progress, setProgress] = useState(100);
  const containerRef = useRef(null);
  const resizeTimerRef = useRef(null);
  const closeTimerRef = useRef(null);
  const timeoutRef = useRef(null);
  const triggerCount = useRef(0);
  const [triggerKey, setTriggerKey] = useState(0);
  const showingRef = useRef(false);
  const lastSizeRef = useRef({ width: 0, height: 0 });
  const dataRef = useRef(null);
  const sessionIdRef = useRef(0);
  const pendingOcrRef = useRef([]);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const showWindow = useCallback(async (fromRust = false) => {
    if (showingRef.current) return;
    showingRef.current = true;
    if (!fromRust) {
      await invoke('show_overlay_window', { label: 'overlay-relic' }).catch(console.error);
    }
    if (closeTimerRef.current) {clearTimeout(closeTimerRef.current);closeTimerRef.current = null;}
  }, []);

  const hideWindow = useCallback(async () => {
    if (!showingRef.current) return;
    showingRef.current = false;
    await invoke('hide_overlay_window', { label: 'overlay-relic' }).catch(console.error);
  }, []);

  // The overlay is shown by the OCR pipeline via scanner-relic-phase-start event.

  useEffect(() => {
    // 1. Immediately request the cached session data in case the event was missed.
    // A live scanner-relic-phase-start/fissure-reward-closed event can arrive and
    // bump sessionIdRef before this promise resolves - re-check it hasn't moved
    // before applying the cached data, so a slow-resolving stale fetch can never
    // clobber a newer live session's state.
    const requestedSession = sessionIdRef.current;
    invoke('get_active_relic_session').
    then((cachedData) => {
      if (sessionIdRef.current !== requestedSession) return;
      if (cachedData) {
        if (cachedData.squad_relics) {
          setData(cachedData.squad_relics);
          setSquadSize(cachedData.squad_size || 1);
          setRemaining(RELIC_TIMEOUT);
          setProgress(100);
          showWindow();
        }
        if (cachedData.local_reward) {
          setLocalReward(cachedData.local_reward);
          setSquadSize(cachedData.squad_size || 1);
        }
      }
    }).
    catch((err) => console.error('[RelicRewardOverlay] Failed to fetch cached session:', err));

    const subs = [];

    // Immediate state reset when scanner triggers
    subs.push(listen('scanner-relic-phase-start', (e) => {
      sessionIdRef.current = e.payload.session_id;
      debug('relic.overlay.phase_start', { session_id: e.payload.session_id, squad_size: e.payload.squad_size });
      if (closeTimerRef.current) {clearTimeout(closeTimerRef.current);closeTimerRef.current = null;}
      setSquadSize(e.payload.squad_size);
      setOcrResults({});
      setLocalReward(null);
      setRemaining(RELIC_TIMEOUT);
      setProgress(100);
      triggerCount.current += 1;
      setTriggerKey(triggerCount.current);
      showWindow(true);
    }));

    subs.push(listen('overlay-update-relics', (e) => {
      sessionIdRef.current = e.payload.session_id;
      const relicsCount = e.payload.squad_relics?.length || 0;
      debug('relic.overlay.update_relics', { session_id: e.payload.session_id, count: relicsCount });
      if (closeTimerRef.current) {clearTimeout(closeTimerRef.current);closeTimerRef.current = null;}
      // Fill the saved copy now, not after the next redraw: reward results can arrive in the same
      // instant (2026-11-12 22:30:49) and were thrown away as "session inactive", leaving the loading circles.
      dataRef.current = e.payload.squad_relics || [];
      // Apply any results that arrived before this message (same session only).
      const held = pendingOcrRef.current.filter((p) => p.session_id === e.payload.session_id);
      pendingOcrRef.current = [];
      setData(e.payload.squad_relics || []);
      setOcrResults(Object.fromEntries(held.map((p) => [p.slot, { confirmed_reward: p.confirmed_reward, item: p.item, unmatched: p.unmatched, raw_text: p.raw_text }])));
      setSquadSize(e.payload.squad_size);
      setLocalReward(null);
      setRemaining(RELIC_TIMEOUT);
      setProgress(100);
      triggerCount.current += 1;
      setTriggerKey(triggerCount.current);
      showWindow(true);
    }));

    subs.push(listen('overlay-update-reward', (e) => {
      if (e.payload.session_id !== sessionIdRef.current) {
        debug('relic.overlay.stale_reward', { session_id: e.payload.session_id, current_session: sessionIdRef.current });
        return;
      }
      debug('relic.overlay.update_reward', { session_id: e.payload.session_id, reward: e.payload.local_reward?.name });
      setLocalReward(e.payload.local_reward);
      setSquadSize(e.payload.squad_size);
    }));

    subs.push(listen('overlay-update-ocr', (e) => {
      if (e.payload.session_id !== sessionIdRef.current) {
        debug('relic.overlay.stale_ocr', { slot: e.payload.slot, session_id: e.payload.session_id, current_session: sessionIdRef.current });
        return;
      }
      if (!closeTimerRef.current && !dataRef.current) {
        // The relics message has not been seen yet: keep the result and apply it when it arrives,
        // instead of dropping it and leaving the loading circles up for the whole screen.
        debug('relic.overlay.hold_early_ocr', { slot: e.payload.slot });
        pendingOcrRef.current.push(e.payload);
        return;
      }
      if (closeTimerRef.current) {
        debug('relic.overlay.discard_late_ocr', { slot: e.payload.slot });
        return;
      }
      debug('relic.overlay.update_ocr', { slot: e.payload.slot, reward: e.payload.confirmed_reward });
      const { slot, confirmed_reward, item, unmatched, raw_text } = e.payload;
      setOcrResults((prev) => ({ ...prev, [slot]: { confirmed_reward, item, unmatched, raw_text } }));
    }));

    subs.push(listen('overlay-squad-size', (e) => {
      if (e.payload.session_id !== sessionIdRef.current) {
        debug('relic.overlay.stale_squad_size', { session_id: e.payload.session_id, current_session: sessionIdRef.current });
        return;
      }
      debug('relic.overlay.squad_size', { session_id: e.payload.session_id, size: e.payload.squad_size });
      setSquadSize(e.payload.squad_size);
      dataRef.current = dataRef.current || [];
      setData((prev) => prev || []); // Ensure data is not null so it renders skeleton
    }));

    subs.push(listen('fissure-reward-closed', () => {
      sessionIdRef.current += 1;
      debug('relic.overlay.reward_closed', {});
      if (closeTimerRef.current) {clearTimeout(closeTimerRef.current);}
      closeTimerRef.current = setTimeout(() => {
        setData(null);
        setOcrResults({});
        setLocalReward(null);
        hideWindow();
        closeTimerRef.current = null;
      }, 10);
    }));

    return () => {subs.forEach((p) => p.then((f) => f()));};
  }, []);

  // Safety net: if the window somehow ends up shown without data (e.g. focus
  // watcher re-shows after timer expiry), hide it. Idempotent — no-op when
  // already hidden.
  useEffect(() => {
    if (!data) {
      invoke('hide_overlay_window', { label: 'overlay-relic' }).catch(console.error);
    }
  }, [data]);

  // Timer & Auto-close logic — uses real elapsed time so it stays accurate
  // even when the WebView is hidden and JS timers are throttled.
  useEffect(() => {
    if (!data) return;

    const closed = { current: false };
    const startedAt = Date.now();

    const tick = () => {
      if (closed.current) return;
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, RELIC_TIMEOUT - elapsed);
      setRemaining(remaining);
      setProgress(remaining / RELIC_TIMEOUT * 100);

      if (remaining <= 0) {
        closed.current = true;
        setData(null);
        setOcrResults({});
        setLocalReward(null);
        hideWindow();
        return;
      }

      schedule();
    };

    const schedule = () => {
      if (closed.current) return;
      timeoutRef.current = setTimeout(tick, Math.min(100, RELIC_TIMEOUT - (Date.now() - startedAt)));
    };

    schedule();

    return () => {
      closed.current = true;
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [data]);

  // Window Resize logic — re-measure whenever layout/content changes.
  // Skips resize if dimensions haven't changed to avoid the backing-store
  // invalidation flash (1x1 restore cycle) in resize_overlay_window.
  useEffect(() => {
    if (!data) return;
    const width = SLOT_WIDTHS[squadSize] || 640;

    if (resizeTimerRef.current) clearTimeout(resizeTimerRef.current);
    resizeTimerRef.current = setTimeout(() => {
      resizeTimerRef.current = null;
      let height = 0;
      if (containerRef.current) {
        height = containerRef.current.scrollHeight;
      }
      height = Math.max(height, 40);
      const rw = Math.round(width);
      if (rw === lastSizeRef.current.width && height === lastSizeRef.current.height) return;
      lastSizeRef.current = { width: rw, height };
      invoke('resize_overlay_window', {
        label: 'overlay-relic',
        width: rw,
        height
      }).catch((err) => console.error('[RelicOverlay] Resize failed:', err));
    }, 10);
  }, [squadSize, triggerKey, ocrResults, localReward]);

  // Price fetching logic
  useEffect(() => {
    const fetchAllPrices = async () => {
      const promises = [];
      const entries = [];

      if (localReward) {
        entries.push({ uniqueName: localReward.uniqueName, name: localReward.name, ducats: localReward.ducats });
      }

      for (const slotIdx in ocrResults) {
        const item = ocrResults[slotIdx]?.item;
        if (item) {
          entries.push({ uniqueName: item.uniqueName, name: item.confirmed_reward || item.name, ducats: item.ducats });
        }
      }

      await Promise.all(entries.map(async ({ uniqueName, name, ducats }) => {
        const p = await getPrice(uniqueName, name, ducats);
        return { uniqueName, price: p };
      })).then((results) => {
        const newPrices = { ...prices };
        let changed = false;
        for (const { uniqueName, price } of results) {
          if (price !== undefined) {
            newPrices[uniqueName] = price;
            changed = true;
          }
        }
        if (changed) setPrices(newPrices);
      });
    };

    fetchAllPrices();
  }, [ocrResults, localReward]);

  if (!data) return null;

  const totalWidth = SLOT_WIDTHS[squadSize] || 640;

  return (
    <div
      ref={containerRef}
      className="inline-block"
      style={{ width: totalWidth }}>
      
      <div className="relative">
        <div className="absolute -inset-1 bg-linear-to-r from-kronos-accent/20 to-kronos-accent/5 rounded-2xl blur-xl opacity-50" />
        <Card glow className="relative border-white/10 bg-kronos-bg/95 backdrop-blur-md overflow-hidden p-1.5">
          <div className="grid gap-0 mb-1.5" style={{ gridTemplateColumns: `repeat(${squadSize}, 1fr)` }}>
            {Array.from({ length: squadSize }).map((_, i) => {
              const slotIdx = i + 1;
              const result = ocrResults[slotIdx];
              const isLocal = slotIdx === 1;
              const confirmed = isLocal && localReward ?
              { confirmed_reward: localReward.name, item: localReward } :
              result;
              return (
                <div key={i} className="flex flex-col">
                  {confirmed?.unmatched ?
                  <UnmatchedSlot rawText={confirmed.raw_text} /> :
                  confirmed ?
                  <RewardSlot confirmed={confirmed} isLocal={isLocal} price={prices[confirmed.item?.uniqueName]} /> :
                  <LoadingSlot />
                  }
                </div>);

            })}
          </div>
          <div className="h-1 bg-white/10 overflow-hidden rounded-full mx-1">
            <div
              className="h-full shadow-[0_0_8px_rgba(var(--color-accent-rgb),0.6)]"
              style={{
                width: `${progress}%`,
                backgroundColor: 'var(--color-accent)',
                transition: 'width 100ms linear'
              }} />
            
          </div>
        </Card>
      </div>
    </div>);

}

function LoadingSlot() {
  const { t } = useUi();
  return (
    <div className="flex-1 bg-white/5 rounded-xl border border-dashed border-white/10 flex flex-col items-center justify-center p-2 text-center min-h-[140px] mx-1">
      <Loader2 size={12} className="animate-spin text-kronos-accent mb-1" />
      <span className="text-[7px] font-black text-zinc-600 uppercase">{t('ui.relic_reward.analyzing')}</span>
    </div>);

}

// Shown when OCR read real text but it didn't fuzzy-match any known reward
// closely enough to trust - deliberately does not fabricate an item identity
// (see the zero-fallback-text rule in MonitoringContext.jsx). Shows the
// actual raw OCR text instead of leaving the slot stuck on "ANALYZING..."
// forever (GitHub issue #109).
function UnmatchedSlot({ rawText }) {
  const { t } = useUi();
  return (
    <div className="flex-1 bg-white/5 rounded-xl border border-dashed border-white/10 flex flex-col items-center justify-center p-2 text-center min-h-[140px] mx-1">
      <HelpCircle size={12} className="text-zinc-500 mb-1" />
      <span className="text-[7px] font-black text-zinc-600 uppercase">{t('ui.relic_reward.unrecognized')}</span>
      {rawText && <span className="text-[7px] text-zinc-500 mt-1 px-1 wrap-break-word">{rawText}</span>}
    </div>);
}

const FISSURE_BONUS_REWARDS = new Set([
'Riven Sliver',
'Kuva',
'Ayatan Amber Star',
'Exilus Weapon Adapter Blueprint']
);

function RewardSlot({ confirmed, isLocal, price }) {
  const [iconsPath, setIconsPath] = useState('');
  useEffect(() => {invoke('get_icons_path').then((p) => setIconsPath(p)).catch(() => {});}, []);
  const iconSrc = (name) => iconsPath ? convertFileSrc(`${iconsPath}/${String(name).replace(/^\/+/, '')}.png`) : null;
  const item = confirmed?.item;
  const inv = item?.inventory || {};
  const counts = getRelicRewardCounts(item, inv);
  const isRequiem = item?.isRequiem;
  const isForma = inv.isForma;
  const isResource = inv.isResource;
  const subcomponents = inv.subcomponents || [];
  const displayName = confirmed.confirmed_reward;
  const isCountLayout = isRequiem || isForma || FISSURE_BONUS_REWARDS.has(displayName);
  const itemIcon = item?.icon || null;

  if (isCountLayout) {
    return (
      <div className="rounded-xl border overflow-hidden flex flex-col mx-1 transition-all border-white/5 bg-black/40 min-h-[180px]">
        <ItemArt icon={itemIcon} owned={counts.craftedCount} blueprintCount={counts.blueprintCount} />
        <div className="px-2.5 pt-2.5">
          <div className="text-[11px] font-black text-white uppercase leading-tight mb-3 text-center tracking-tight">
            {displayName}
          </div>
          {isRequiem && item.description &&
          <div className="text-[10px] text-zinc-400 text-center whitespace-pre-line mb-3">
              {Array.isArray(item.description) ? item.description.join('\n') : item.description}
            </div>
          }
          {price > 0 &&
          <div className="flex items-center gap-1.5 justify-evenly mb-2">
              <PriceBadge label="Plat" value={`${price ?? 0}p`} color="blue" iconSrc={iconSrc('Platinum')} />
            </div>
          }
        </div>
        <div className="border-t border-white/5" />
        <div className="px-2.5 pt-2 pb-2">
          <div className="flex items-center gap-1.5 justify-evenly">
            <Badge count={counts.craftedCount} label="Owned" />
          </div>
        </div>
        <div className="flex-1" />
      </div>);

  }

  // Normal items - original structure unchanged
  return (
    <div className="rounded-xl border overflow-hidden flex flex-col mx-1 transition-all border-white/5 bg-black/40">
      <ItemArt icon={itemIcon} owned={counts.craftedCount} blueprintCount={counts.blueprintCount} />
      {/* Reward Name */}
      <div className="px-2.5 pt-2.5 pb-2">
        <div className="text-[11px] font-black text-white uppercase leading-tight mb-2 text-center tracking-tight">
          {displayName}
        </div>

        {/* Ducats + Plat badges */}
        {!isForma && !isRequiem &&
        <div className="flex items-center gap-1.5 justify-evenly">
            <PriceBadge label="Ducats" value={`${item?.ducats ?? 0}`} color="amber" iconSrc={iconSrc('Ducats')} />
            {price > 0 &&
              <PriceBadge label="Plat" value={`${price}p`} color="blue" iconSrc={iconSrc('Platinum')} />
            }
          </div>
        }
      </div>

      {/* Divider */}
      <div className="border-t border-white/5" />

      {/* Parent Name - Highlighted if the main blueprint is the dropped reward */}
      {!isRequiem &&
      <div className={`px-2.5 py-2 mb-1.5 text-center transition-all ${subcomponents.length > 0 && !subcomponents.some((c) => c.isDroppedReward) ?
      'bg-amber-500/10 shadow-[inner_0_0_15px_rgba(245,158,11,0.1)] border-y border-amber-500/20' :
      ''}`
      }>
          <span className={`text-[10px] font-black uppercase tracking-widest ${subcomponents.length > 0 && !subcomponents.some((c) => c.isDroppedReward) ?
        'text-amber-400 drop-shadow-[0_0_5px_rgba(245,158,11,0.5)]' :
        'text-kronos-dim'}`
        }>
            {inv.parentName || displayName}
          </span>
        </div>
      }

      {/* BP + Owned + Mastery badges */}
      {!isRequiem &&
      <div className="flex items-center gap-1.5 px-2.5 pb-2 justify-evenly">
          {!isResource && <Badge count={counts.blueprintCount} label="BP" />}
          <Badge count={counts.craftedCount} label="Owned" />
          {!isForma && !isResource &&
        <Badge count={0} label="Mastered" isMastered={counts.isMastered} canMastered={true} />
        }
        </div>
      }

      {/* Divider */}
      {!isRequiem && <div className="border-t border-white/5" />}

      {/* Component circles a la foundry */}
      {!isRequiem && subcomponents.length > 0 &&
      <div className="flex flex-wrap items-center justify-center gap-1.5 px-2.5 pb-2.5">
          {subcomponents.map((comp, idx) => <ComponentBadge key={idx} comp={comp} />)}
        </div>
      }
    </div>);

}

function ItemArt({ icon, owned, blueprintCount }) {
  const { t } = useUi();
  if (!icon) return null;
  return (
    <div className="relative bg-black/30 border-b border-white/5">
      <ItemImage
        src={icon}
        alt=""
        className="w-full h-24 object-contain p-2"
        placeholderClassName="w-full h-24"
      />
      {owned > 0 &&
      <div className="absolute top-1 left-1 flex items-center gap-1 px-1.5 py-0.5 rounded bg-green-500/20 border border-green-500/40 text-green-300 text-[8px] font-black uppercase">
        <Check size={9} />
        {owned > 1 ? t('relic_reward.owned_count', { count: owned }) : t('relics.ownership_owned')}
      </div>
      }
      {blueprintCount > 0 &&
      <div className="absolute top-1 right-1 flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[8px] font-black uppercase">
        {blueprintCount > 1 ? t('relic_reward.bp_count', { count: blueprintCount }) : t('ui.relic_reward.bp')}
      </div>
      }
    </div>
  );
}

const BADGE_LABEL_KEY = {
  'Mastered': 'ui.comp.mastered',
  'Owned': 'relics.ownership_owned',
  'BP': 'ui.relic_reward.bp'
};

function Badge({ label, count, isMastered, canMastered = true }) {
  const { t } = useUi();
  const value = count ?? 0;
  const mastered = canMastered && isMastered;

  let displayValue;
  let isActive = false;
  let colorClass = '';

  if (label === 'Mastered') {
    displayValue = mastered ? t('relic_reward.mastered_caps') : t('relic_reward.unmastered_caps');
    isActive = mastered;
    colorClass = isActive ?
    'bg-blue-500/15 border-blue-500/30 text-blue-300' :
    'bg-white/5 border-white/10 text-zinc-500';
  } else if (label === 'Owned') {
    displayValue = value.toString();
    isActive = value > 0;
    colorClass = isActive ?
    'bg-green-500/15 border-green-500/30 text-green-300' :
    'bg-white/5 border-white/10 text-zinc-500';
  } else if (label === 'BP') {
    displayValue = value.toString();
    isActive = value > 0;
    colorClass = isActive ?
    'bg-amber-500/15 border-amber-500/30 text-amber-300' :
    'bg-white/5 border-white/10 text-zinc-500';
  }

  const showLabel = label !== 'Mastered';
  return (
    <div className={`flex items-center justify-center gap-1 px-2 py-1 rounded-lg border text-[9px] font-black uppercase transition-all ${colorClass}`}>
      {showLabel && <span className={isActive ? 'opacity-80 text-white' : 'opacity-50'}>{t(BADGE_LABEL_KEY[label] || label)}:</span>}
      <span className={showLabel ? "text-[10px]" : ""}>{displayValue}</span>
    </div>);

}

const PRICE_BADGE_LABEL_KEY = {
  'Plat': 'relics.sort_plat',
  'Ducats': 'relics.sort_ducats'
};

function PriceBadge({ label, value, color, iconSrc }) {
  const { t } = useUi();
  const styles = {
    amber: 'bg-amber-500/5 border-white/5 text-amber-500/50',
    blue: 'bg-blue-400/20 border-blue-400/50 text-blue-200 shadow-[0_0_10px_rgba(96,165,250,0.3)]'
  };
  return (
    <div className={`flex items-center gap-1 px-2 py-1 rounded-lg border transition-all ${styles[color]}`}>
      {iconSrc && <img src={iconSrc} className="w-3.5 h-3.5 object-contain" alt="" />}
      <span className="text-[8px] font-black uppercase tracking-wider opacity-70">{t(PRICE_BADGE_LABEL_KEY[label] || label)}</span>
      <span className="text-[10px] font-bold">{value}</span>
    </div>);

}

function ComponentBadge({ comp }) {
  const { have = 0, need = 1, isDroppedReward, isBlueprintReward, name, image } = comp;
  const satisfied = have >= need;
  const highlighted = isDroppedReward || isBlueprintReward;
  const ringClass = highlighted
    ? 'border-amber-400 shadow-[0_0_8px_rgba(245,158,11,0.5)]'
    : satisfied
    ? 'border-emerald-400'
    : 'border-white/15 bg-black/15';
  const countClass = highlighted
    ? 'bg-amber-400 text-black'
    : satisfied
    ? 'bg-emerald-400 text-black'
    : 'bg-black text-white/70';

  return (
    <span
      className={`relative w-9 h-9 rounded-full border-2 flex items-center justify-center ${ringClass}`}
      title={`${name}: ${have}/${need}`}
    >
      {image ? <ItemImage src={image} alt="" className="w-7 h-7 object-contain rounded-full" placeholderClassName="w-7 h-7 rounded-full" /> : <span className="w-5 h-5 rounded-full bg-white/10" />}
      <span className={`absolute -bottom-1 -right-1 text-[7px] rounded-full px-0.5 leading-3 min-w-5 text-center font-black ${countClass}`}>{have}/{need}</span>
    </span>
  );
}
