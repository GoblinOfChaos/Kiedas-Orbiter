import { useState, useEffect, useRef } from 'react';
import { Palette, Bell, RefreshCw, X, FolderOpen, Keyboard, MousePointer, AlignStartVertical, AlignEndVertical, AlignVerticalJustifyStart, VolumeX, Play, PanelLeft, PanelRight, FileSearch } from 'lucide-react';

import { open as openDialog } from '@tauri-apps/plugin-dialog';
import { invoke, loggedFetch, safeReload } from '../lib/logging/tauri';
import { convertFileSrc } from '../lib/logging/tauri';
import { getVersion } from '@tauri-apps/api/app';
import { useUpdate } from '../contexts/UpdateContext';
import { useUi } from '../contexts/UiContext';
import { getSetting, setSetting, onSettingsChanged } from '../lib/settings';
import { useTheme } from '../contexts/ThemeContext';
import { useMonitoring } from '../contexts/MonitoringContext';
import { formatLastUpdate } from '../lib/warframeUtils';
import { PageLayout, Card, Button, Toggle } from '../components/UI';
import NotificationManager from '../components/NotificationManager';
import LanguagePicker from '../components/LanguagePicker';
import FeatureGuideModal from '../components/FeatureGuideModal';
import BugReporterModal from '../components/BugReporterModal';
import { Bug } from 'lucide-react';
import { Compass, BookOpen } from 'lucide-react';
import { IS_PREVIEW } from '../lib/buildProfile';
import PreviewSettingsLayout from '../components/PreviewSettingsLayout';
import { eeLogDirectory, formatEeLogStatus } from '../lib/eeLogPaths';

function EeLogStatusLine({ path }) {
  const [status, setStatus] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let interval;
    const refresh = () => {
      if (document.hidden) return;
      invoke('ee_log_status', { path })
        .then((nextStatus) => { if (!cancelled) setStatus(nextStatus); })
        .catch(() => { if (!cancelled) setStatus(null); });
    };
    const timeout = setTimeout(() => {
      refresh();
      interval = setInterval(refresh, 10000);
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      if (interval) clearInterval(interval);
    };
  }, [path]);

  if (!status) return null;
  return (
    <span className="text-[10px] text-zinc-500 font-bold uppercase">
      {formatEeLogStatus(status)}
    </span>
  );
}

function HotkeyRecorder({ value, onChange, placeholder = 'None' }) {
  const { t } = useUi();
  const [recording, setRecording] = useState(false);
  const [needsModifier, setNeedsModifier] = useState(false);
  const buttonRef = useRef(null);

  useEffect(() => {
    if (!recording) return;

    const handleKeyDown = (e) => {
      e.preventDefault();
      e.stopPropagation();

      // Ignore modifier-only presses
      if (['Control', 'Shift', 'Alt', 'Meta', 'Command', 'CapsLock'].includes(e.key)) return;

      const parts = [];
      if (e.ctrlKey || e.metaKey) parts.push('CmdOrControl');
      if (e.altKey) parts.push('Alt');
      if (e.shiftKey) parts.push('Shift');

      // Bare keys (no modifier) can't be grabbed over a fullscreen game.
      // Reject and flash the button red - previously silent, which looked
      // identical to "broken" for anyone pressing a single key expecting it
      // to record (see qa-findings.md 2026-08-20).
      if (parts.length === 0) {
        const btn = buttonRef.current;
        if (btn) {
          btn.classList.add('border-red-500', 'bg-red-500/20');
          setTimeout(() => btn.classList.remove('border-red-500', 'bg-red-500/20'), 600);
        }
        setNeedsModifier(true);
        setTimeout(() => setNeedsModifier(false), 1500);
        return;
      }

      let key = e.key.toUpperCase();
      if (key === ' ') key = 'Space';
      if (key === 'ARROWUP') key = 'Up';
      if (key === 'ARROWDOWN') key = 'Down';
      if (key === 'ARROWLEFT') key = 'Left';
      if (key === 'ARROWRIGHT') key = 'Right';
      if (key === 'ESCAPE') key = 'Esc';

      parts.push(key);
      const shortcut = parts.join('+');
      onChange(shortcut);
      setRecording(false);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [recording, onChange]);

  return (
    <div>
      <button
        ref={buttonRef}
        onClick={() => setRecording(!recording)}
        onBlur={() => setRecording(false)}
        className={`h-9 px-4 rounded-lg border text-xs font-mono transition-all ${recording ?
        'border-kronos-accent bg-kronos-accent/20 text-white animate-pulse' :
        'border-white/10 bg-black/20 text-kronos-dim hover:border-white/20'}`
        }>

        {needsModifier ? 'Hold Ctrl/Alt/Shift + a key' : recording ? t('settings.hotkey_recording') : value || placeholder}
      </button>
      {recording && !needsModifier &&
      <p className="text-[10px] text-kronos-dim mt-1">{t('settings.hotkey_modifier_required')}</p>
      }
    </div>);

}

export default function SettingsScreen() {
  const { theme, setTheme, themes, cursorStyle, setCursorStyle, cursorTint, setCursorTint } = useTheme();
  const { isMonitoring, startMonitoring, stopMonitoring, manualRefresh, lastUpdate, statusText, autoStart, setAutoStart, monitorResult, nextRetryAt, refreshPrices, isPriceLoading, priceFetchProgress, priceLastUpdated, retryCardImages,
    exportData, inventoryData, dropIndex, recipeResultIndex, exaltedWeaponIndex, marketIndex, bundleIndex, syndicateIndex, wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, exportVendorIndex, alwaysAvailableIndex, glyphSupplementIndex, wikiBlueprintIndex, wikiResearchIndex, relicStateIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex, exportComponentIndex } = useMonitoring();
  const [loading, setLoading] = useState(false);
  // Prepared game data delivered by the data feed (src-tauri/src/data_feed.rs): which version is in use, and the undo.
  const [dataFeed, setDataFeed] = useState(null);
  const [dataFeedBusy, setDataFeedBusy] = useState(false);
  const loadDataFeed = async () => { try { setDataFeed(await invoke('data_feed_status')); } catch { setDataFeed(null); } };
  useEffect(() => { loadDataFeed(); }, []);
  const goBackDataFeed = async () => {
    setDataFeedBusy(true);
    try { setDataFeed(await invoke('data_feed_go_back')); } catch (err) { console.error('Could not go back to the earlier data:', err); }
    setDataFeedBusy(false);
  };
  const [error, setError] = useState(null);
  const [linkError, setLinkError] = useState(null);
  const [scannerStatus, setScannerStatus] = useState('idle'); // 'idle' | 'waiting' | 'active'
  const [localeLoading, setLocaleLoading] = useState(false);
  const { t } = useUi();
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [coverageAuditStatus, setCoverageAuditStatus] = useState(null); // { text, error } | null
  const [showBugModal, setShowBugModal] = useState(false);
  const [tick, setTick] = useState(0);
  const handleReloadUi = () => {
    if (window.confirm(t('settings.reload_ui_confirm'))) {
      safeReload();
    }
  };
  useEffect(() => {
    if (!isMonitoring) return;
    const iv = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(iv);
  }, [isMonitoring]);

  const [hotkeys, setHotkeys] = useState(
    () => getSetting('hotkeys', [
      { action: 'manual_ocr', shortcut: '' },
      { action: 'toggle_sidebar', shortcut: '' },
      ...(IS_PREVIEW ? [{ action: 'grade_rivens', shortcut: 'Ctrl+Alt+R' }] : []),
    ])
  );
  const [sidebarSide, setSidebarSide] = useState(
    () => getSetting('sidebar_side', 'left')
  );
  const [sidebarWidth, setSidebarWidth] = useState(
    () => parseInt(getSetting('sidebar_width', 480)) || 480
  );
  const [sidebarHideOnFocusLoss, setSidebarHideOnFocusLoss] = useState(
    () => getSetting('sidebar_hide_on_focus_loss', true)
  );

  // Existing installs may have saved a hotkeys list from before "Toggle
  // Ingame Menu" was added - without this it never appears for them since
  // there's no default binding and nothing else surfaces this feature at all.
  useEffect(() => {
    const seeded = getSetting('grade_rivens_hotkey_seeded', false);
    setHotkeys((prev) => {
      const next = [...prev];
      if (!next.some((hk) => hk.action === 'toggle_sidebar')) {
        next.push({ action: 'toggle_sidebar', shortcut: '' });
      }
      if (IS_PREVIEW && !seeded && !next.some((hk) => hk.action === 'grade_rivens')) {
        next.push({ action: 'grade_rivens', shortcut: next.some((hk) => hk.shortcut === 'Ctrl+Alt+R') ? '' : 'Ctrl+Alt+R' });
      }
      return next;
    });
    if (IS_PREVIEW && !seeded) setSetting('grade_rivens_hotkey_seeded', true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleUpdateHotkeys = async (newHotkeys) => {
    setHotkeys(newHotkeys);
    await setSetting('hotkeys', newHotkeys);
    if (IS_PREVIEW && !newHotkeys.some((hk) => hk.action === 'grade_rivens')) {
      await setSetting('grade_rivens_hotkey_seeded', true);
    }

    // Unregister and re-register all with Rust
    try {
      await invoke('set_hotkeys', { hotkeys: newHotkeys.filter((hk) => hk.shortcut && hk.action) });
    } catch (err) {
      console.error('Hotkey sync failed:', err);
    }
  };

  const HOTKEY_ACTIONS = [
  { id: 'manual_ocr', label: t('settings.hotkey_action_manual_ocr') },
  { id: 'toggle_sidebar', label: t('settings.hotkey_action_toggle_sidebar') },
  ...(IS_PREVIEW ? [{ id: 'grade_rivens', label: t('settings.hotkey_action_grade_rivens') }] : [])];


  const [version, setVersion] = useState('');
  const [updateOnStartup, setUpdateOnStartup] = useState(
    () => getSetting('update_on_startup', true)
  );

  const { updateState, checkForUpdates, installLatestUpdate } = useUpdate();

  const handleInstallUpdate = async () => {
    try {
      await installLatestUpdate();
    } catch (err) {
      console.error('Install update failed:', err);
    }
  };

  const handleDownloadUpdate = async (url) => {
    if (!url) return;
    setLinkError(null);
    try {
      await invoke('open_url', { url });
    } catch (err) {
      const message = typeof err === 'string' ? err : err?.message || String(err);
      console.error('Failed to open update download link:', err);
      setLinkError(message);
    }
  };

  const handleSetUpdateOnStartup = async (val) => {
    setUpdateOnStartup(val);
    await setSetting('update_on_startup', val);
  };

  // Notification settings
  const [notifPosition, setNotifPosition] = useState(
    () => getSetting('notif_position', 'top-right')
  );
  const [notifSound, setNotifSound] = useState(
    () => getSetting('notif_sound', 'notification1.wav')
  );

  const [uiPath, setUiPath] = useState('');
  useEffect(() => {invoke('get_ui_path').then(setUiPath).catch(() => {});}, []);

  const [tintedCursors, setTintedCursors] = useState({});
  useEffect(() => {
    if (!uiPath || !cursorTint) {setTintedCursors({});return;}
    const build = async () => {
      const result = {};
      for (const name of ['CursorDefault', 'CursorRetro']) {
        try {
          const src = convertFileSrc(`${uiPath}/${name}.png`);
          const resp = await loggedFetch(src);
          const blob = await resp.blob();
          const img = await createImageBitmap(blob);
          const scale = 24 / Math.max(img.width, img.height);
          const w = Math.round(img.width * scale) || 1;
          const h = Math.round(img.height * scale) || 1;
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const accent = getComputedStyle(document.documentElement).getPropertyValue('--color-accent').trim() || '#00aaff';
          ctx.globalCompositeOperation = 'multiply';
          ctx.fillStyle = accent;
          ctx.fillRect(0, 0, w, h);
          ctx.globalCompositeOperation = 'destination-in';
          ctx.drawImage(img, 0, 0, w, h);
          result[name] = canvas.toDataURL();
        } catch {

          // fallback - leave undefined
        }}
      setTintedCursors(result);
    };
    build();
  }, [cursorTint, uiPath, theme]);
  // Fissure Overlay Settings
  const [fissureOverlayEnabled, setFissureOverlayEnabled] = useState(
    () => getSetting('fissure_overlay_enabled')
  );
    const [useEELog, setUseEELog] = useState(
    () => getSetting('use_ee_log') ?? false
  );
  const [eeLogPath, setEeLogPath] = useState(
    () => getSetting('ee_log_path') ?? ''
  );
  const [eeLogCandidates, setEeLogCandidates] = useState([]);
  const eeLogPathRestartTimerRef = useRef(null);
  const [wfmToken, setWfmToken] = useState(
    () => getSetting('wfm_token') ?? ''
  );
  const [warframeCachePath, setWarframeCachePath] = useState(
    () => getSetting('warframe_cache_path', '')
  );
  const [fissureUiScale, setFissureUiScale] = useState(
    () => parseInt(getSetting('fissure_ui_scale', 100))
  );
  const [fissureTargetMonitor, setFissureTargetMonitor] = useState(
    () => getSetting('fissure_target_monitor', 'auto')
  );
  const [autoMonitor, setAutoMonitor] = useState(
    () => getSetting('fissure_target_monitor', 'auto') === 'auto'
  );
  const [availableMonitors, setAvailableMonitors] = useState([]);

  // Poll scanner status
  useEffect(() => {
    let interval;
    if (fissureOverlayEnabled) {
      const poll = () => {
        invoke('get_scanner_status').then((s) => {
          setScannerStatus((prev) => {
            if (prev === 'waiting' && s === 'idle') return prev;
            return s;
          });
        }).catch(() => setScannerStatus('idle'));
      };
      poll();
      interval = setInterval(poll, 2000);
    } else {
      setScannerStatus('idle');
    }
    return () => clearInterval(interval);
  }, [fissureOverlayEnabled]);

  // Re-read scanner settings when another window saves to disk
  useEffect(() => {
    return onSettingsChanged((settings) => {
      if (settings.fissure_overlay_enabled !== undefined) {
        setFissureOverlayEnabled(settings.fissure_overlay_enabled);
      }
    });
  }, []);

  const handleStart = async () => {
    setLoading(true);
    setError(null);
    try {
      await startMonitoring();
    } catch (err) {
      setError(err?.message ?? String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSetPosition = async (pos) => {
    setNotifPosition(pos);
    await setSetting('notif_position', pos);
  };

  useEffect(() => {
    getVersion().then(setVersion).catch(() => setVersion('?'));
    // Sync current sound to Rust backend on mount
    const savedSound = getSetting('notif_sound', 'notification1.wav');
    invoke('set_notification_sound', { sound: savedSound }).catch(console.error);

    // Sync current UI scale to Rust backend on mount
    const savedScale = parseInt(getSetting('fissure_ui_scale', 100));
    invoke('set_fissure_ui_scale', { scale: savedScale }).catch(console.error);

    // Fetch available monitors
    invoke('get_available_monitors').
    then(setAvailableMonitors).
    catch(console.error);

    // Sync current target monitor to Rust backend on mount
    const savedMonitor = getSetting('fissure_target_monitor', 'auto');
    invoke('set_target_monitor', { monitor: savedMonitor }).catch(console.error);

    // Sync sidebar hide-on-focus-loss to Rust backend on mount
    const savedSidebarHide = getSetting('sidebar_hide_on_focus_loss', true);
    invoke('set_sidebar_hide_on_focus_loss', { hide: savedSidebarHide }).catch(console.error);

    // Auto-check is handled by UpdateProvider
  }, []);

  const handleSetTargetMonitor = async (val) => {
    setFissureTargetMonitor(val);
    await setSetting('fissure_target_monitor', val);
    await invoke('set_target_monitor', { monitor: val }).catch(console.error);
  };

  const handleAutoMonitorToggle = async (enabled) => {
    setAutoMonitor(enabled);
    if (enabled) {
      await handleSetTargetMonitor('auto');
    } else {
      let list = availableMonitors;
      if (list.length === 0) {
        // Switching to manual before the monitor list has loaded left
        // fissure_target_monitor unset on the backend while the UI radio
        // still showed "manual" selected - fetch it directly here instead
        // of silently doing nothing.
        try {
          list = await invoke('get_available_monitors');
          setAvailableMonitors(list);
        } catch {
          list = [];
        }
      }
      const first = list[0];
      if (first) {
        await handleSetTargetMonitor(first.index);
      }
    }
  };

  const handleSetSound = async (sound) => {
    setNotifSound(sound);
    await setSetting('notif_sound', sound);

    // Update Rust state for ALL future notifications
    await invoke('set_notification_sound', { sound }).catch(console.error);

    // Preview sound via Rust (one-time manual play)
    if (sound !== 'none') {
      await invoke('play_notification_sound', { sound }).catch(console.error);
    }
  };

  // Fissure Overlay handlers
  const handleSetFissureEnabled = async (val) => {
    setFissureOverlayEnabled(val);
    await setSetting('fissure_overlay_enabled', val);
    if (val) {
      setScannerStatus('waiting');
      await invoke('stop_log_scanner').catch(console.error);
      invoke('start_log_scanner').catch(console.error);
    } else {
      setScannerStatus('idle');
      invoke('stop_log_scanner').catch(console.error);
    }
  };

  const handleSetUiScale = async (val) => {
    setFissureUiScale(val);
    await setSetting('fissure_ui_scale', val);
    invoke('set_fissure_ui_scale', { scale: val }).catch(console.error);
  };

  const handleBrowseCache = async () => {
    try {
      const selected = await openDialog({ directory: true, multiple: false });
      if (selected) {
        setWarframeCachePath(selected);
        await setSetting('warframe_cache_path', selected);
        retryCardImages();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleSetSidebarSide = async (side) => {
    setSidebarSide(side);
    await setSetting('sidebar_side', side);
    const width = parseInt(getSetting('sidebar_width', 480)) || 480;
    invoke('set_sidebar_width', { width, side, persist: true }).catch(() => {});
  };

    const handleUseEELogChange = async (val) => {
    setUseEELog(val);
    await setSetting('use_ee_log', val);
    try {
      await invoke('stop_log_scanner');
      await invoke('start_log_scanner');
    } catch (e) {
      console.error(e);
    }
  };

  const handleEeLogPathChange = async (val) => {
    setEeLogPath(val);
    await setSetting('ee_log_path', val);
    if (useEELog) {
      // Debounced: this field previously restarted the scanner on every
      // keystroke, so typing a full path (the placeholder example is 90+
      // characters) caused dozens of rapid stop/start cycles, each trying
      // to open a partial/invalid path.
      if (eeLogPathRestartTimerRef.current) clearTimeout(eeLogPathRestartTimerRef.current);
      eeLogPathRestartTimerRef.current = setTimeout(async () => {
        try {
          await invoke('stop_log_scanner');
          await invoke('start_log_scanner');
        } catch (e) {
          console.error(e);
        }
      }, 800);
    }
  };

  const handleBrowseEeLog = async () => {
    try {
      const candidates = eeLogCandidates.length > 0 ? eeLogCandidates : await invoke('detect_ee_log_paths');
      const selected = await openDialog({
        directory: false,
        multiple: false,
        defaultPath: eeLogDirectory(eeLogPath || candidates[0] || '') || undefined,
        filters: [{ name: 'EE.log', extensions: ['log'] }],
      });
      if (selected && typeof selected === 'string') await handleEeLogPathChange(selected);
    } catch (err) {
      console.error(err);
    }
  };

  const handleDetectEeLogs = async () => {
    try {
      setEeLogCandidates(await invoke('detect_ee_log_paths'));
    } catch (err) {
      console.error(err);
      setEeLogCandidates([]);
    }
  };

  const handleWfmTokenChange = (val) => {
    setWfmToken(val);
    setSetting('wfm_token', val);
  };

  const handleSetSidebarWidth = async (width) => {
    setSidebarWidth(width);
    await setSetting('sidebar_width', width);
    invoke('set_sidebar_width', { width, side: sidebarSide, persist: true }).catch(() => {});
  };

  const handleSetSidebarHideOnFocusLoss = async (val) => {
    setSidebarHideOnFocusLoss(val);
    await setSetting('sidebar_hide_on_focus_loss', val);
    invoke('set_sidebar_hide_on_focus_loss', { hide: val }).catch(console.error);
  };

  const handleExportAcquisitionCoverageReport = async () => {
    setCoverageAuditStatus({ text: t('settings.acquisition_coverage_running'), error: false });
    try {
      const { runAcquisitionCoverageAudit, formatAuditReport, buildCosmeticsCatalog, buildModsCatalog, buildRelicsCatalog, buildInventoryCatalog } = await import('../lib/acquisitionAudit.js');
      let overridesData = { components: {}, mods: {} };
      try {
        const bytes = await invoke('read_file_bytes', { relative: 'data/assets/data/acquisition_overrides.json' });
        overridesData = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes)));
      } catch (err) {
        console.error('Failed to load acquisition overrides for coverage audit:', err);
      }
      const catalogs = {
        cosmetics: buildCosmeticsCatalog(exportData),
        mods: buildModsCatalog(inventoryData),
        inventory: buildInventoryCatalog(inventoryData),
        relics: buildRelicsCatalog(exportData, inventoryData),
      };
      const indices = {
        dropIndex, overridesData, recipeResultIndex, marketIndex, bundleIndex, syndicateIndex,
        wikiSigilIndex, wikiVendorIndex, wikiTennoGenIndex, wikiBaroIndex, exportVendorIndex,
        alwaysAvailableIndex, glyphSupplementIndex, wikiBlueprintIndex, wikiResearchIndex,
        relicStateIndex, wikiResourceIndex, wikiPageAcquisitionIndex, wikiAcquisitionStatusIndex,
        exaltedWeaponIndex, exportComponentIndex,
      };
      const audit = runAcquisitionCoverageAudit(catalogs, indices);
      const report = formatAuditReport(audit);
      const dataRoot = await invoke('get_data_root_path');
      const relativePath = 'data/user/acquisition_coverage_report.txt';
      const absolutePath = `${dataRoot}/${relativePath}`;
      await invoke('write_file', { path: absolutePath, data: new TextEncoder().encode(report) });
      setCoverageAuditStatus({
        text: t('settings.acquisition_coverage_done', { count: audit.totalMissing, path: absolutePath }),
        error: false,
      });
      invoke('show_notification', {
        title: t('settings.acquisition_coverage_button'),
        message: t('settings.acquisition_coverage_done', { count: audit.totalMissing, path: absolutePath }),
        position: 'bottom-right',
      }).catch(() => {});
    } catch (err) {
      console.error('Acquisition coverage audit failed:', err);
      setCoverageAuditStatus({ text: t('settings.acquisition_coverage_failed'), error: true });
    }
  };

  const handleTestNotification = (position, delay = 0) => {
    setTimeout(() => {
      // Every real notification path (MonitoringContext.jsx) pairs
      // play_notification_sound with a silent show_notification so the
      // sound is played exactly once (the Rust side would otherwise play
      // it a second time).
      const sound = getSetting('notif_sound', 'notification1.wav');
      invoke('play_notification_sound', { sound }).catch(console.error);
      invoke('show_notification', {
        title: 'Foundry Complete',
        message: 'Harrow Chassis has finished crafting and is ready to claim.',
        position,
        silent: true
      }).catch(console.error);
    }, delay);
  };

  const handleTestRelicReward = async () => {
    const mockRelics = [
    { era: 'Lith', tier: 'T1', refinement: 'Intact', unique_name: 'Lith S9 Relic' },
    { era: 'Lith', tier: 'T1', refinement: 'Exceptional', unique_name: 'Lith B6 Relic' },
    { era: 'Meso', tier: 'T2', refinement: 'Intact', unique_name: 'Meso N16 Relic' },
    { era: 'Meso', tier: 'T2', refinement: 'Flawless', unique_name: 'Meso V9 Relic' }];

    const mockRewards = [
    'Forma Blueprint',
    'Paris Prime Blueprint',
    'Bronco Prime Barrel',
    'Vasto Prime Receiver'];

    try {
      await invoke('show_test_overlay_window', { label: 'overlay-relic' });
      await invoke('relay_event', {
        event: 'scanner-relic-phase-start',
        payload: { squad_size: 4, test_overlay: true }
      });
      // The overlay discards overlay-update-ocr events until its `data` state
      // is non-null (see RelicRewardOverlay.jsx), which only overlay-update-relics
      // (or overlay-squad-size) sets. The real OCR pipeline always sends the
      // relic list before per-slot OCR results; mirror that order here or every
      // OCR update below gets silently dropped and slots stay stuck "Analyzing".
      await invoke('relay_event', {
        event: 'overlay-update-relics',
        payload: { squad_relics: mockRelics, squad_size: 4 }
      });
      // Await each staggered per-slot update in sequence before firing the
      // summary event - it previously fired immediately after only
      // *scheduling* the setTimeouts, so the summary arrived before any of
      // the per-slot OCR updates it's meant to follow.
      for (let i = 0; i < mockRelics.length; i++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        await invoke('relay_event', {
          event: 'overlay-update-ocr',
          payload: { slot: i + 1, confirmed_reward: mockRewards[i], item: { ...mockRelics[i], name: mockRewards[i], ducats: [0, 100, 45, 35][i] } }
        }).catch(() => {});
      }
    } catch (err) {
      console.error(err);
    }
  };

  const relicChoiceTestTimerRef = useRef(null);
  const handleTestRelicChoice = async () => {
    // Made-up display rows (not game facts): one row per era, same shape the real relic picker builds.
    const by_era = [
      { era: 'Lith', ducat: { name: 'Lith S9', value: 24.5 }, plat: { name: 'Lith B6', value: 12 }, missing: { name: 'Lith S9', count: 2 } },
      { era: 'Meso', ducat: { name: 'Meso N16', value: 31 }, plat: { name: 'Meso V9', value: 16.5 }, missing: { name: 'Meso N16', count: 1 } },
      { era: 'Neo', ducat: { name: 'Neo T7', value: 28 }, plat: { name: 'Neo S14', value: 14 }, missing: null },
      { era: 'Axi', ducat: { name: 'Axi G12', value: 36.5 }, plat: { name: 'Axi P6', value: 21 }, missing: { name: 'Axi G12', count: 3 } }
    ];
    try {
      clearTimeout(relicChoiceTestTimerRef.current);
      await invoke('show_test_overlay_window', { label: 'overlay-relic-picker' });
      await invoke('relay_event', { event: 'relic-picker-data', payload: { by_era } });
      // The real pop-up closes when the game sends relic-picker-closed; the sample closes itself after 8 seconds.
      relicChoiceTestTimerRef.current = setTimeout(() => {
        invoke('relay_event', { event: 'relic-picker-closed', payload: {} }).catch(console.error);
      }, 8000);
    } catch (err) { console.error(err); }
  };

  const handleTestRiven = async (cards) => {
    try {
      await invoke('hide_overlay_window', { label: 'overlay-riven-new' });
      await invoke('show_test_overlay_window', { label: 'overlay-riven-current' });
      if (cards === 2) await invoke('show_test_overlay_window', { label: 'overlay-riven-new' });
      await invoke('relay_event', { event: 'riven-test-card', payload: { cards } });
    } catch (err) { console.error(err); }
  };

  return <>
    <PageLayout titleKey="screen.settings">
      <PreviewSettingsLayout
        enabled={IS_PREVIEW}
        sections={[
          { id: 'appearance', label: t('settings.theme') },
          { id: 'notifications', label: t('settings.notifications') },
          { id: 'language', label: t('game_language') },
          { id: 'help', label: t('settings.help_diagnostics') },
          { id: 'sidebar', label: t('settings.sidebar') },
          { id: 'hotkeys', label: t('settings.global_hotkeys') },
          { id: 'safe-mode', label: t('settings.safe_mode_tracking') },
          { id: 'market', label: 'Warframe.Market' },
          { id: 'updates', label: t('settings.updates') },
        ]}
      >
      <div className="space-y-6">

        {/* Theme Selector with Accessibility Badges */}
        <Card glow className="p-5" id={IS_PREVIEW ? 'preview-settings-appearance' : undefined} data-preview-settings-section={IS_PREVIEW ? 'appearance' : undefined}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2.5">
              <Palette className="text-kronos-accent" size={22} />
              <div>
                <h2 className="text-lg font-black uppercase tracking-tight">{t('settings.theme')}</h2>
                <p className="text-[10px] text-kronos-dim uppercase font-bold tracking-widest mt-0.5">
                  {t('settings.theme_accessibility_hint')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] text-kronos-dim uppercase font-bold tracking-wider">{t('settings.active_label')}</span>
              <span className="px-2.5 py-0.5 rounded-full bg-kronos-accent/15 border border-kronos-accent/30 text-xs font-black uppercase text-kronos-accent">
                {themes.find((t) => t.id === theme)?.name}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3" data-preview-settings-grid={IS_PREVIEW ? 'themes' : undefined}>
            {themes.map((th) => {
              const isSelected = theme === th.id;
              const badgeText = th.badgeKey ? t(th.badgeKey) : th.badge;
              const descText = th.descKey ? t(th.descKey) : th.desc;
              return (
                <button
                  key={th.id}
                  onClick={() => setTheme(th.id)}
                  data-theme={th.id}
                  title={descText || th.name}
                  className={`
                    min-h-[64px] p-2.5 rounded-xl border transition-all duration-200 relative group flex flex-col items-center justify-center text-center overflow-hidden
                    ${isSelected ?
                      'border-white ring-2 ring-white/40 scale-[1.02] shadow-[0_0_20px_rgba(255,255,255,0.15)]' :
                      'border-white/10 hover:border-white/30 hover:scale-[1.01]'}
                  `}
                  style={{ backgroundColor: 'var(--color-bg)' }}
                >
                  <div
                    className="absolute inset-0 rounded-xl opacity-10 group-hover:opacity-25 transition-opacity"
                    style={{ backgroundColor: 'var(--color-accent)' }}
                  />

                  {/* Accessibility Badge */}
                  {th.badge && (
                    <span
                      className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider leading-none shadow-xs"
                      style={{
                        backgroundColor: 'var(--color-accent)',
                        color: 'var(--color-bg)',
                      }}
                    >
                      {badgeText}
                    </span>
                  )}

                  <span
                    className="relative text-xs font-black uppercase tracking-tight leading-tight mt-1"
                    style={{ color: 'var(--color-accent)' }}
                  >
                    {th.name}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selected Theme Accessibility & Design Note */}
          {(() => {
            const current = themes.find((th) => th.id === theme);
            if (!current?.desc) return null;
            const badgeText = current.badgeKey ? t(current.badgeKey) : current.badge;
            const descText = current.descKey ? t(current.descKey) : current.desc;
            return (
              <div className="mt-4 p-3 rounded-xl bg-black/25 border border-white/5 flex items-center gap-2.5 text-xs text-kronos-dim">
                <span className="text-kronos-accent font-black uppercase text-[10px] tracking-wider shrink-0">
                  {badgeText ? t('settings.vision_profile_label', { badge: badgeText }) : t('settings.theme_info_label')}
                </span>
                <span className="text-white/80">{descText}</span>
              </div>
            );
          })()}
        </Card>

        {/* Cursor Selector */}
        <Card glow className="p-4" data-preview-settings-section={IS_PREVIEW ? 'cursor' : undefined}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <MousePointer className="text-kronos-accent" size={20} />
              <h2 className="text-lg font-semibold uppercase tracking-tight">{t('settings.cursor')}</h2>
            </div>
          </div>
          <div className="flex items-center gap-4" data-preview-settings-row={IS_PREVIEW ? 'cursor' : undefined}>
            {['system', 'default', 'retro'].map((cs) =>
            <button
              key={cs}
              onClick={() => setCursorStyle(cs)}
              className={`relative p-2 rounded-lg border transition-all duration-200 flex flex-col items-center gap-1.5 ${cursorStyle === cs ?
              'border-white ring-2 ring-white/30' :
              'border-white/5 hover:border-white/20'}`
              }>
              
                <div className="w-10 h-10 flex items-center justify-center bg-black/20 rounded-lg relative overflow-hidden">
                  {cs === 'system' ?
                <MousePointer size={18} className="text-kronos-dim" /> :
                uiPath ?
                <>
                      <img
                    src={cursorTint && tintedCursors[cs === 'default' ? 'CursorDefault' : 'CursorRetro'] ?
                    tintedCursors[cs === 'default' ? 'CursorDefault' : 'CursorRetro'] :
                    cs === 'default' ? convertFileSrc(`${uiPath}/CursorDefault.png`) : convertFileSrc(`${uiPath}/CursorRetro.png`)
                    }
                    alt={cs}
                    className="max-w-[70%] max-h-[70%] object-contain relative z-10" />
                  
                    </> :
                null}
                </div>
                <span className="text-[10px] font-black uppercase tracking-tight text-kronos-text">{cs}</span>
              </button>
            )}
            <div className="flex items-center gap-2 ml-4">
              <label className="relative inline-flex items-center cursor-pointer">
                <input type="checkbox" checked={cursorTint} onChange={(e) => setCursorTint(e.target.checked)} className="sr-only peer" />
                <div className="w-9 h-5 bg-white/10 rounded-full peer peer-checked:bg-kronos-accent/30 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all" />
              </label>
              <span className="text-xs font-black uppercase text-kronos-dim tracking-tight">{t('settings.tint_with_theme')}</span>
            </div>
          </div>
        </Card>

        {/* Notifications & Overlays */}
        <Card glow className="p-5" id={IS_PREVIEW ? 'preview-settings-notifications' : undefined} data-preview-settings-section={IS_PREVIEW ? 'notifications' : undefined}>
          <div className="flex items-center gap-2 mb-5">
            <Bell className="text-kronos-accent" size={24} />
            <h2 className="text-xl font-semibold uppercase tracking-tight">{t('settings.notifications')}</h2>
          </div>

          {/* Position & Sound - side by side on wide, stacked on narrow */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-5" data-preview-settings-grid={IS_PREVIEW ? 'notification-preferences' : undefined}>
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.toast_position')}</p>
              <div className="grid grid-cols-3 gap-2">
                {['top-left', 'top-center', 'top-right'].map((pos) =>
                <button
                  key={pos}
                  onClick={() => handleSetPosition(pos)}
                  className={`py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 ${notifPosition === pos ?
                  'bg-kronos-accent/20 border-kronos-accent text-kronos-accent' :
                  'bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20'}`
                  }>
                  
                    {pos === 'top-left' && <AlignStartVertical size={14} />}
                    {pos === 'top-center' && <AlignVerticalJustifyStart size={14} />}
                    {pos === 'top-right' && <AlignEndVertical size={14} />}
                    {pos.replace('top-', '').replace('-', ' ')}
                  </button>
                )}
              </div>
            </div>
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.notification_sound')}</p>
              <div className="grid grid-cols-3 gap-2">
                {[
                { label: t('settings.sound_none'), value: 'none', icon: VolumeX },
                { label: t('settings.sound_1'), value: 'notification1.wav', icon: Play },
                { label: t('settings.sound_2'), value: 'notification2.wav', icon: Play }].
                map((s) =>
                <button
                  key={s.value}
                  onClick={() => handleSetSound(s.value)}
                  className={`py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 ${notifSound === s.value ?
                  'bg-kronos-accent/20 border-kronos-accent text-kronos-accent' :
                  'bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20'}`
                  }>
                  
                    <s.icon size={14} />
                    {s.label}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Test buttons */}
          <div className="mb-5 pt-4 border-t border-white/5">
            <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.test_buttons')}</p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" data-preview-settings-grid={IS_PREVIEW ? 'notification-tests' : undefined}>
              <button
                onClick={() => handleTestNotification(notifPosition)}
                className="py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20">{t('settings.test_notification')}


              </button>
              <button
                onClick={() => handleTestNotification(notifPosition, 5000)}
                className="py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20">{t('settings.test_notification_delayed')}


              </button>
              <button
                onClick={handleTestRelicReward}
                className="py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20">{t('settings.test_relic_overlay')}


              </button>
              <button onClick={handleTestRelicChoice} className="py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20">{t('settings.test_relic_picker_overlay')}</button>
              <button onClick={() => handleTestRiven(1)} className="py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20">{t('settings.test_riven_overlay_1')}</button>
              <button onClick={() => handleTestRiven(2)} className="py-2 px-3 rounded-lg border text-xs font-black uppercase tracking-wider transition-all bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20">{t('settings.test_riven_overlay_2')}</button>
            </div>
          </div>

          {/* Inventory Sync + Log Scanner */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4 pt-4 border-t border-white/5" data-preview-settings-grid={IS_PREVIEW ? 'monitoring' : undefined}>
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-1">{t('sync.success')}</p>
              <p className="text-[10px] text-zinc-500 mb-3">{t('settings.sync_inventory')}</p>
              <div className="p-3 bg-kronos-panel/20 rounded-lg border border-white/5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <div className={`w-2 h-2 rounded-full shrink-0 transition-all duration-500 ${monitorResult === 'success' ? 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.7)]' :
                    monitorResult === 'cached' ? 'bg-yellow-500 shadow-[0_0_8px_rgba(234,179,8,0.7)]' :
                    monitorResult === 'error' ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.7)]' :
                    'bg-zinc-600'}`
                    } />
                    <span className={`text-[10px] font-black uppercase tracking-widest transition-colors duration-500 ${monitorResult === 'success' ? 'text-green-400' : monitorResult === 'cached' ? 'text-yellow-400' : monitorResult === 'error' ? 'text-red-400' : 'text-zinc-600'}`}>
                      {monitorResult === 'success' ?
                      t('sync.syncing') + (() => {
                        const ms = Math.max(0, (nextRetryAt || (lastUpdate ? parseInt(lastUpdate) + 180000 : 0)) - Date.now());
                        const m = Math.floor(ms / 60000);
                        const s = Math.floor(ms % 60000 / 1000);
                        return ms > 0 ? t('sync.next_update', { time: m > 0 ? `${m}m ${s}s` : `${s}s` }) : '';
                      })() :
                      monitorResult === 'cached' ?
                      t('sync.waiting') + (nextRetryAt ? (() => {
                        const ms = Math.max(0, nextRetryAt - Date.now());
                        const m = Math.floor(ms / 60000);
                        const s = Math.floor(ms % 60000 / 1000);
                        return t('sync.next_attempt', { time: m > 0 ? `${m}m ${s}s` : `${s}s` });
                      })() : '') :
                      monitorResult === 'error' ?
                      t('sync.error') :
                      t('sync.idle')}
                    </span>
                    <button onClick={manualRefresh} className="p-1 hover:bg-white/10 rounded transition-colors" title={t('settings.manual_refresh')}>
                      <RefreshCw size={10} className="text-kronos-dim" />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <Toggle checked={isMonitoring} onChange={async (val) => {
                      setAutoStart(val);
                      if (val) {
                        await startMonitoring();
                      } else {
                        stopMonitoring();
                      }
                    }} />
                  </div>
                </div>
              </div>
            </div>
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-1">{t('settings.log_scanner')}</p>
              <p className="text-[10px] text-zinc-500 mb-3">{t('settings.log_scanner_desc')}</p>
              <div className="p-3 bg-kronos-panel/20 rounded-lg border border-white/5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`w-2 h-2 rounded-full shrink-0 transition-colors duration-700 ${scannerStatus === 'active' ? 'bg-green-400 shadow-[0_0_6px_rgba(74,222,128,0.9)]' :
                    scannerStatus === 'waiting' ? 'bg-yellow-400 shadow-[0_0_5px_rgba(250,204,21,0.7)] animate-pulse' :
                    scannerStatus === 'stale_offset' ? 'bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.8)]' :
                    'bg-zinc-700'}`
                    } />
                    <span className={`text-[10px] font-black uppercase tracking-widest transition-colors duration-500 ${scannerStatus === 'active' ? 'text-green-400' :
                    scannerStatus === 'waiting' ? 'text-yellow-400' :
                    scannerStatus === 'stale_offset' ? 'text-red-400' :
                    'text-zinc-600'}`
                    }>
                      {scannerStatus === 'active' ? t('settings.scanner_active') :
                      scannerStatus === 'waiting' ? t('settings.scanner_waiting') :
                      scannerStatus === 'stale_offset' ? t('settings.scanner_stale') :
                      t('settings.scanner_offline')}
                    </span>
                  </div>
                    <Toggle checked={fissureOverlayEnabled} onChange={handleSetFissureEnabled} />
                </div>
              </div>
            </div>
          </div>

          {/* Warframe Cache Path */}
          <div className="mb-4 pt-4 border-t border-white/5">
            <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.game_assets')}</p>
            <div className="p-3 bg-kronos-panel/20 rounded-lg border border-white/5">
              <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
                <div className="flex-1 flex gap-2" data-preview-settings-row={IS_PREVIEW ? 'cache-path' : undefined}>
                  <input
                    type="text"
                    value={warframeCachePath}
                    readOnly
                    placeholder={t('settings.cache_folder_placeholder')}
                    className="flex-1 min-w-0 glass-panel rounded-lg px-4 py-2 text-xs font-mono focus:outline-hidden focus:glow-border" />
                  
                  <Button variant="secondary" onClick={handleBrowseCache} className="px-3">
                    <FolderOpen size={16} className="mr-2" />{t('ui.setup.browse')}

                  </Button>
                </div>
              </div>
              <div className="mt-3 flex flex-col sm:flex-row gap-4 text-[10px] text-zinc-500 uppercase leading-relaxed font-bold" data-preview-settings-row={IS_PREVIEW ? 'common-paths' : undefined}>
                <div>
                  <p className="text-zinc-400 mb-1 tracking-widest">{t('settings.common_windows_path')}</p>
                  <p className="font-mono text-kronos-accent/70">steamapps\common\Warframe\Cache.Windows</p>
                </div>
                <div>
                  <p className="text-zinc-400 mb-1 tracking-widest">{t('settings.common_linux_path')}</p>
                  <p className="font-mono text-kronos-accent/70">.steam/steam/steamapps/common/Warframe/Cache.Windows</p>
                </div>
              </div>
            </div>
            <div className="mt-3 p-3 bg-kronos-panel/20 rounded-lg border border-white/5" data-preview-settings-row={IS_PREVIEW ? 'ee-log-path' : undefined}>
            <div>
              <label className="text-xs font-bold text-white mb-1 block">{t('settings.custom_ee_log_path')}</label>
              <p className="text-[10px] text-kronos-dim leading-relaxed mb-3">
                {t('settings.ee_log_path_hint')}
              </p>
              <div className="flex gap-2" data-preview-settings-row={IS_PREVIEW ? 'cache-path' : undefined}>
                <input
                  type="text"
                  className="flex-1 min-w-0 h-10 bg-black/40 border border-white/10 rounded-lg px-3 text-sm font-mono text-kronos-dim focus:outline-hidden focus:border-kronos-accent/50 transition-colors"
                  placeholder="e.g. /home/user/.steam/steam/steamapps/compatdata/230410/pfx/drive_c/users/steamuser/AppData/Local/Warframe/EE.log"
                  value={eeLogPath}
                  onChange={(e) => handleEeLogPathChange(e.target.value)}
                />
                <Button variant="secondary" onClick={handleBrowseEeLog} className="px-3">
                  <FolderOpen size={16} className="mr-2" />{t('ui.setup.browse')}
                </Button>
              </div>
              <div className="flex items-center gap-2 mt-2">
                <Button variant="secondary" onClick={handleDetectEeLogs} className="px-3">
                  <FileSearch size={16} className="mr-2" />{t('settings.ee_log_auto_detect')}
                </Button>
                <EeLogStatusLine path={eeLogPath} />
              </div>
              {eeLogCandidates.length > 0 && (
                <div className="mt-2 space-y-1">
                  <p className="text-[10px] text-kronos-dim uppercase font-bold">{t('settings.ee_log_candidates')}</p>
                  {eeLogCandidates.map((candidate) => (
                    <button key={candidate} type="button" onClick={() => handleEeLogPathChange(candidate)} className="block w-full text-left text-[10px] font-mono text-kronos-accent hover:text-white truncate">
                      {candidate}
                    </button>
                  ))}
                </div>
              )}
            </div>
            </div>
          </div>

          {/* UI Scale & Notification Monitor */}
          <div className="mb-4 space-y-3">
            <div className="p-3 bg-kronos-panel/20 rounded-lg border border-white/5">
              <div className="flex items-center justify-between" data-preview-settings-row={IS_PREVIEW ? 'ui-scale' : undefined}>
                <div>
                  <p className="text-sm font-bold text-kronos-text uppercase">{t('settings.ui_scale')}</p>
                  <p className="text-xs text-kronos-dim uppercase">{t('settings.ui_scale_hint')}</p>
                </div>
                <div className="relative w-28">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    value={fissureUiScale}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '');
                      setFissureUiScale(val);
                      const parsed = parseInt(val);
                      if (!isNaN(parsed) && parsed >= 50 && parsed <= 100) {
                        setSetting('fissure_ui_scale', parsed);
                        invoke('set_fissure_ui_scale', { scale: parsed }).catch(console.error);
                      }
                    }}
                    onBlur={() => {
                      let parsed = parseInt(fissureUiScale);
                      if (isNaN(parsed)) parsed = 100;
                      const clamped = Math.max(50, Math.min(100, parsed));
                      setFissureUiScale(clamped);
                      setSetting('fissure_ui_scale', clamped);
                      invoke('set_fissure_ui_scale', { scale: clamped }).catch(console.error);
                    }}
                    className="w-full rounded-lg pl-3 pr-8 py-2 text-right text-xs font-mono font-bold focus:outline-hidden focus:border-white/20 bg-black/20 border border-white/10 text-white" />
                  
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-black text-kronos-dim font-mono pointer-events-none">%</span>
                </div>
              </div>
            </div>
            <div className="p-3 bg-kronos-panel/20 rounded-lg border border-white/5">
              <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.notification_monitor')}</p>
              <p className="text-[10px] text-kronos-dim leading-relaxed mb-3">{t('settings.notification_monitor_desc')}</p>
              <div className="space-y-2">
                <div className="flex items-center gap-3" data-preview-settings-row={IS_PREVIEW ? 'monitor-auto' : undefined}>
                  <input
                    type="radio"
                    name="notif-monitor"
                    checked={autoMonitor}
                    onChange={() => handleAutoMonitorToggle(true)}
                    className="w-4 h-4 accent-kronos-accent cursor-pointer shrink-0" />
                  
                  <span className="text-xs font-black uppercase text-kronos-text shrink-0">{t('settings.spawn_active_monitor')}</span>
                  <span className="text-[10px] text-kronos-dim">{t('settings.spawn_active_monitor_hint')}</span>
                </div>
                <div className="flex items-center gap-3" data-preview-settings-row={IS_PREVIEW ? 'monitor-manual' : undefined}>
                  <input
                    type="radio"
                    name="notif-monitor"
                    checked={!autoMonitor}
                    onChange={() => handleAutoMonitorToggle(false)}
                    className="w-4 h-4 accent-kronos-accent cursor-pointer shrink-0" />
                  
                  <span className="text-xs font-black uppercase text-kronos-text shrink-0 whitespace-nowrap">{t('settings.spawn_monitor')}</span>
                  <select
                    value={autoMonitor ? '' : fissureTargetMonitor}
                    disabled={autoMonitor}
                    onChange={(e) => {
                      const val = e.target.value;
                      handleSetTargetMonitor(parseInt(val));
                    }}
                    className={`w-48 kronos-select text-xs font-mono font-bold bg-black/20 border-white/10 text-white rounded-lg px-2 py-1.5 focus:outline-hidden ${autoMonitor ? 'opacity-40' : ''}`}>
                    
                    {availableMonitors.map((mon) =>
                    <option key={mon.index} value={mon.index}>
                        {mon.name} ({mon.width}x{mon.height}){mon.is_primary ? ' [Primary]' : ''}
                      </option>
                    )}
                  </select>
                  <button
                    onClick={() => invoke('get_available_monitors').then(setAvailableMonitors).catch(console.error)}
                    className={`p-1.5 rounded-lg bg-black/20 border border-white/10 text-kronos-dim hover:text-white transition-colors ${autoMonitor ? 'opacity-40' : ''}`}
                    title={t('settings.refresh_monitors')}>
                    
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Notification Triggers */}
          <div className="pt-4 border-t border-white/5">
            <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.notification_triggers')}</p>
            <NotificationManager />
          </div>
        </Card>

        {/* Game Locale */}
        <Card glow className="p-5" id={IS_PREVIEW ? 'preview-settings-language' : undefined} data-preview-settings-section={IS_PREVIEW ? 'language' : undefined}>
          <div className="flex items-center gap-3 mb-6" data-preview-settings-row={IS_PREVIEW ? 'language' : undefined}>
            <div>
              <h2 className="text-xl font-black uppercase tracking-tight">{t('game_language')}</h2>
              <p className="text-[10px] text-kronos-dim uppercase font-bold tracking-widest mt-0.5">
                {t('game_language_hint')}
              </p>
            </div>
          <LanguagePicker
              value={getSetting('gameLocale', 'en')}
              onChange={async (locale) => {
                if (locale === getSetting('gameLocale', 'en')) return;
                setLocaleLoading(true);
                // A rejected check_exports must still reload: without this the
                // full-screen loading overlay never clears and the app is stuck
                // until it's force-quit. Matches SetupScreen's handleLocaleChange.
                let checkTimeout;
                try {
                  await setSetting('gameLocale', locale);
                  await Promise.race([
                    invoke('check_exports', { locale, force: true }),
                    new Promise((resolve) => {
                      checkTimeout = setTimeout(() => {
                        console.error('Language data check timed out after 120 s; reloading anyway');
                        resolve();
                      }, 120000);
                    }),
                  ]);
                } catch (err) {
                  console.error('Failed to switch game language:', err);
                } finally {
                  clearTimeout(checkTimeout);
                }
                await safeReload();
              }} />
            
          </div>
        </Card>

                {/* Feature Guide & Support */}
        <Card glow className="p-5" id={IS_PREVIEW ? 'preview-settings-help' : undefined} data-preview-settings-section={IS_PREVIEW ? 'help' : undefined}>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4" data-preview-settings-row={IS_PREVIEW ? 'help' : undefined}>
            <div className="flex items-center gap-3">
              <Compass className="text-kronos-accent" size={28} />
              <div>
                <h2 className="text-xl font-black uppercase tracking-tight">{t('settings.help_diagnostics')}</h2>
                <p className="text-[10px] text-kronos-dim uppercase font-bold tracking-widest mt-0.5">
                  {t('settings.help_diagnostics_desc')}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setShowGuideModal(true)}
                className="py-2.5 px-4 rounded-xl border border-kronos-accent/30 bg-kronos-accent/15 text-kronos-accent text-xs font-black uppercase tracking-wider hover:bg-kronos-accent/25 transition-all flex items-center justify-center gap-2 shrink-0"
              >
                <BookOpen size={16} />
                {t('settings.feature_guide_button')}
              </button>
              <button
                onClick={() => setShowBugModal(true)}
                className="py-2.5 px-4 rounded-xl border border-red-500/30 bg-red-500/15 text-red-400 text-xs font-black uppercase tracking-wider hover:bg-red-500/25 transition-all flex items-center justify-center gap-2 shrink-0"
              >
                <Bug size={16} />
                {t('settings.report_issue_button')}
              </button>
              <button
                onClick={handleReloadUi}
                className="py-2.5 px-4 rounded-xl border border-kronos-accent/30 bg-kronos-accent/15 text-kronos-accent text-xs font-black uppercase tracking-wider hover:bg-kronos-accent/25 transition-all flex items-center justify-center gap-2 shrink-0"
              >
                <RefreshCw size={16} />
                {t('settings.reload_ui_button')}
              </button>
              <button
                onClick={handleExportAcquisitionCoverageReport}
                className="py-2.5 px-4 rounded-xl border border-kronos-accent/30 bg-kronos-accent/15 text-kronos-accent text-xs font-black uppercase tracking-wider hover:bg-kronos-accent/25 transition-all flex items-center justify-center gap-2 shrink-0"
              >
                <FileSearch size={16} />
                {t('settings.acquisition_coverage_button')}
              </button>
            </div>
          </div>
          {coverageAuditStatus &&
            <p className={`text-[10px] font-bold uppercase tracking-widest mt-3 ${coverageAuditStatus.error ? 'text-red-400' : 'text-kronos-dim'}`}>
              {coverageAuditStatus.text}
            </p>
          }
        </Card>

        {/* In-Game Sidebar */}
        <Card glow className="p-5" id={IS_PREVIEW ? 'preview-settings-sidebar' : undefined} data-preview-settings-section={IS_PREVIEW ? 'sidebar' : undefined}>
          <div className="flex items-center gap-3 mb-6">
            <PanelLeft className="text-kronos-accent" size={28} />
            <div>
              <h2 className="text-xl font-black uppercase tracking-tight">{t('settings.sidebar')}</h2>
              <p className="text-[10px] text-kronos-dim uppercase font-bold tracking-widest mt-0.5">{t('settings.sidebar_desc')}

              </p>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.sidebar_side')}</p>
              <div className="flex gap-2" data-preview-settings-row={IS_PREVIEW ? 'sidebar-side' : undefined}>
                {['left', 'right'].map((s) =>
                <button
                  key={s}
                  onClick={() => handleSetSidebarSide(s)}
                  className={`flex-1 py-2.5 px-4 rounded-xl border text-xs font-black uppercase tracking-wider transition-all flex items-center justify-center gap-2 ${sidebarSide === s ?
                  'bg-kronos-accent/20 border-kronos-accent text-kronos-accent' :
                  'bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20'}`
                  }>
                  
                    {s === 'left' ? <PanelLeft size={16} /> : <PanelRight size={16} />}
                    {s === 'left' ? t('settings.side_left') : t('settings.side_right')}
                  </button>
                )}
              </div>
            </div>
            <div>
              <p className="text-sm font-black uppercase tracking-widest text-kronos-dim mb-3">{t('settings.sidebar_width')}</p>
              <div className="grid grid-cols-4 gap-2" data-preview-settings-grid={IS_PREVIEW ? 'sidebar-width' : undefined}>
                {[
                  { label: t('settings.width_compact'), width: 380 },
                  { label: t('settings.width_default'), width: 480 },
                  { label: t('settings.width_wide'), width: 640 },
                  { label: t('settings.width_full'), width: 800 },
                ].map(({ label, width }) => (
                  <button
                    key={width}
                    onClick={() => handleSetSidebarWidth(width)}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-black uppercase tracking-wider transition-all flex flex-col items-center justify-center gap-1 ${
                      sidebarWidth === width
                        ? 'bg-kronos-accent/20 border-kronos-accent text-kronos-accent shadow-[0_0_15px_rgba(85,144,171,0.2)]'
                        : 'bg-kronos-panel/20 border-white/5 text-kronos-dim hover:border-white/20'
                    }`}
                  >
                    <span>{label}</span>
                    <span className="text-[10px] opacity-60 font-mono">{width}px</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="pt-3 border-t border-white/5">
              <Toggle
                checked={sidebarHideOnFocusLoss}
                onChange={handleSetSidebarHideOnFocusLoss}
                label={t('settings.hide_sidebar_alt_tab')} />
              
            </div>
          </div>

        </Card>

        {/* Global Hotkeys */}
        <Card glow className="p-5" id={IS_PREVIEW ? 'preview-settings-hotkeys' : undefined} data-preview-settings-section={IS_PREVIEW ? 'hotkeys' : undefined}>
          <div className="flex items-center gap-3 mb-6">
            <Keyboard className="text-kronos-accent" size={28} />
            <div>
              <h2 className="text-xl font-black uppercase tracking-tight">{t('settings.global_hotkeys')}</h2>
              <p className="text-[10px] text-kronos-dim uppercase font-bold tracking-widest mt-0.5">{t('settings.global_hotkeys_desc')}</p>
            </div>
          </div>

          <div className="space-y-3">
            {hotkeys.map((hk, idx) =>
            <div key={idx} className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 bg-kronos-panel/20 rounded-xl border border-white/5" data-preview-settings-row={IS_PREVIEW ? 'hotkey' : undefined}>
                <div className="flex-1">
                  <p className="text-[10px] font-black uppercase text-kronos-dim mb-1.5 tracking-wider">{t('settings.action')}</p>
                  <select
                  value={hk.action}
                  onChange={(e) => {
                    const next = [...hotkeys];
                    next[idx].action = e.target.value;
                    handleUpdateHotkeys(next);
                  }}
                  className="w-full kronos-select bg-black/20">
                  
                    <option value="">{t('settings.select_action')}</option>
                    {HOTKEY_ACTIONS.map((a) =>
                  <option key={a.id} value={a.id}>{a.label}</option>
                  )}
                  </select>
                </div>

                <div className="flex-1">
                  <p className="text-[10px] font-black uppercase text-kronos-dim mb-1.5 tracking-wider">{t('settings.shortcut')}</p>
                  <HotkeyRecorder
                  value={hk.shortcut}
                  onChange={(val) => {
                    const next = [...hotkeys];
                    next[idx].shortcut = val;
                    handleUpdateHotkeys(next);
                  }} />
                
                </div>

                <div className="sm:self-end">
                  <button
                  onClick={() => {
                    const next = hotkeys.filter((_, i) => i !== idx);
                    handleUpdateHotkeys(next);
                  }}
                  className="p-2 text-red-400/50 hover:text-red-400 transition-colors"
                  title={t('settings.remove_hotkey')}>
                  
                    <X size={18} />
                  </button>
                </div>
              </div>
            )}

            <button
              onClick={() => handleUpdateHotkeys([...hotkeys, { action: '', shortcut: '' }])}
              className="w-full py-3 border border-dashed border-white/10 rounded-xl text-[10px] font-black uppercase tracking-[0.2em] text-kronos-dim hover:border-kronos-accent/30 hover:text-kronos-accent transition-all group">
              
              <span className="flex items-center justify-center gap-2">
                <Keyboard size={12} className="group-hover:animate-bounce" />{t('settings.add_shortcut')}
              </span>
            </button>
          </div>
          <p className="text-[9px] text-zinc-600 mt-4 italic uppercase tracking-wider px-1">{t('settings.shortcut_note')}

          </p>
        </Card>

                {/* Safe Mode Tracking */}
        <Card glow className="p-5 mb-6" id={IS_PREVIEW ? 'preview-settings-safe-mode' : undefined} data-preview-settings-section={IS_PREVIEW ? 'safe-mode' : undefined}>
          <div className="flex items-start gap-4 mb-6">
            <div className="p-3 rounded-xl bg-kronos-accent/10 border border-kronos-accent/20">
              <FolderOpen className="text-kronos-accent" size={24} />
            </div>
            <div className="flex-1 min-w-0 flex items-start justify-between gap-3" data-preview-settings-row={IS_PREVIEW ? 'safe-mode' : undefined}>
              <div className="min-w-0">
                <h2 className="text-xl font-black uppercase tracking-tight">{t('settings.safe_mode_tracking')}</h2>
                <p className="text-xs text-kronos-dim mt-1">{t('settings.safe_mode_tracking_desc')}</p>
              </div>
              <div className="shrink-0"><Toggle checked={useEELog} onChange={handleUseEELogChange} /></div>
            </div>
          </div>

        </Card>

        {/* Warframe Market Integration */}
        <Card glow className="p-5 mb-6" id={IS_PREVIEW ? 'preview-settings-market' : undefined} data-preview-settings-section={IS_PREVIEW ? 'market' : undefined}>
          <div className="flex items-start gap-4 mb-6">
            <div className="p-3 rounded-xl bg-kronos-accent/10 border border-kronos-accent/20">
              <RefreshCw className="text-kronos-accent" size={24} />
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-xl font-black uppercase tracking-tight wrap-break-word">Warframe.Market</h2>
              <p className="text-xs text-kronos-dim mt-1">{t('settings.wfm_card_desc')}</p>
            </div>
          </div>
          
          <div className="space-y-4">
            <div>
              <label className="text-xs font-bold text-white mb-1 block">{t('settings.api_token_jwt')}</label>
              <p className="text-[10px] text-kronos-dim leading-relaxed mb-3">
                {t('settings.jwt_instructions')}
              </p>
              <input
                type="password"
                className="w-full h-10 bg-black/40 border border-white/10 rounded-lg px-3 text-sm font-mono text-kronos-dim focus:outline-hidden focus:border-kronos-accent/50 transition-colors"
                placeholder="JWT eyJhbGciOiJIUzI1NiIs..."
                value={wfmToken}
                onChange={(e) => handleWfmTokenChange(e.target.value)}
              />
            </div>
          </div>
        </Card>

        {/* Updates & Price Cache */}
        <Card glow className="p-5" id={IS_PREVIEW ? 'preview-settings-updates' : undefined} data-preview-settings-section={IS_PREVIEW ? 'updates' : undefined}>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6" data-preview-settings-grid={IS_PREVIEW ? 'maintenance' : undefined}>
            {/* App Updates */}
            <div>
              <div className="flex items-center gap-3 mb-4">
                <RefreshCw className="text-kronos-accent" size={24} />
                <h2 className="text-xl font-black uppercase tracking-tight">{t('settings.updates')}</h2>
              </div>

              <div className="bg-kronos-panel/30 rounded-xl p-4 border border-white/5 space-y-3">
                <div className="flex items-center justify-between mb-2" data-preview-settings-row={IS_PREVIEW ? 'updates' : undefined}>
                  <p className="text-[10px] font-black uppercase tracking-widest text-kronos-dim">{t('settings.version')}
                    {version}
                  </p>
                  <Toggle
                    checked={updateOnStartup}
                    onChange={handleSetUpdateOnStartup}
                    label={t('settings.check_on_startup')} />
                  
                </div>

                {updateState.status === 'idle' &&
                <p className="text-xs text-kronos-dim">{t('settings.check_for_update')}</p>
                }
                {updateState.status === 'checking' &&
                <p className="text-xs text-kronos-accent font-mono flex items-center gap-2">
                    <RefreshCw size={12} className="animate-spin" />{t('settings.checking')}
                </p>
                }
                {updateState.status === 'available' && updateState.manifest &&
                <div className="space-y-2">
                    <p className="text-xs text-green-400 font-mono font-bold">{t('settings.update_available')}
                    {updateState.manifest.version}
                    </p>
                    <p className="text-[10px] text-kronos-dim font-mono leading-relaxed max-h-20 overflow-y-auto">
                      {updateState.manifest.body || t('settings.no_release_notes')}
                    </p>
                    <p className="text-[10px] text-zinc-600 font-mono">{t('settings.released')}
                    {new Date(updateState.manifest.date).toLocaleDateString()}
                    </p>
                  </div>
                }
                {updateState.status === 'up-to-date' &&
                <p className="text-xs text-green-400 font-mono">{t('settings.up_to_date')}</p>
                }
                {updateState.status === 'installing' &&
                <p className="text-xs text-kronos-accent font-mono flex items-center gap-2">
                    <RefreshCw size={12} className="animate-spin" />{t('settings.installing')}
                </p>
                }
                {updateState.status === 'error' &&
                <div className="space-y-1">
                    <p className="text-xs text-red-400 font-mono">{t('settings.error')}{updateState.error}</p>
                    {updateState.manifest?.downloadUrl &&
                  <button
                    onClick={() => handleDownloadUpdate(updateState.manifest.downloadUrl)}
                    className="text-xs text-blue-400 font-mono underline hover:text-blue-300">{t('settings.download_manually')}


                  </button>
                  }
                  </div>
                }
                {linkError &&
                <div role="alert" className="p-2.5 rounded-lg bg-red-950/80 border border-red-500/30 text-red-300 text-xs flex items-center justify-between gap-2">
                    <span>{linkError}</span>
                    <button type="button" onClick={() => setLinkError(null)} className="text-red-300 hover:text-white px-1 cursor-pointer">×</button>
                  </div>
                }

                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    onClick={checkForUpdates}
                    disabled={updateState.status === 'checking' || updateState.status === 'installing'}
                    className={`py-2 px-4 rounded-xl text-xs font-black uppercase tracking-wider transition-all border ${updateState.status === 'checking' || updateState.status === 'installing' ?
                    'bg-kronos-panel/20 border-white/5 text-kronos-dim cursor-not-allowed' :
                    'bg-kronos-accent/20 border-kronos-accent/40 text-kronos-accent hover:bg-kronos-accent/30'}`
                    }>
                    
                    {updateState.status === 'checking' ? t('settings.btn_checking') : updateState.status === 'installing' ? t('settings.btn_installing') : t('settings.btn_check_updates')}
                  </button>
                  {updateState.status === 'available' &&
                  <button
                    onClick={handleInstallUpdate}
                    className="py-2 px-4 rounded-xl text-xs font-black uppercase tracking-wider transition-all border bg-green-500/20 border-green-500/40 text-green-400 hover:bg-green-500/30">{t('settings.install_update')}


                  </button>
                  }
                </div>
              </div>
            </div>

            {/* Game data delivered by the data feed */}
            <div className="mb-6" data-preview-settings-row={IS_PREVIEW ? 'data-feed' : undefined}>
              <div className="flex items-center gap-3 mb-4">
                <RefreshCw className="text-kronos-accent" size={24} />
                <h2 className="text-xl font-black uppercase tracking-tight">{t('settings.data_feed_title')}</h2>
              </div>
              <div className="bg-kronos-panel/30 rounded-xl p-4 border border-white/5 space-y-3">
                <p className="text-xs text-kronos-dim">{t('settings.data_feed_desc')}</p>
                <p className="text-[10px] text-zinc-600 font-mono" data-testid="data-feed-version">
                  {dataFeed?.delivered
                    ? `${t('settings.data_feed_version')}: ${dataFeed.version}${dataFeed.builtAt ? ' (' + new Date(dataFeed.builtAt).toLocaleString() + ')' : ''}`
                    : t('settings.data_feed_packed')}
                </p>
                <div className="flex gap-2 pt-2 items-center">
                  <button
                    onClick={goBackDataFeed}
                    disabled={dataFeedBusy || !dataFeed?.canGoBack}
                    data-testid="data-feed-go-back"
                    className={`py-2 px-4 rounded-xl text-xs font-black uppercase tracking-wider transition-all border ${dataFeed?.canGoBack && !dataFeedBusy ?
                    'bg-kronos-accent/20 border-kronos-accent/40 text-kronos-accent hover:bg-kronos-accent/30' :
                    'bg-kronos-panel/20 border-white/5 text-kronos-dim cursor-not-allowed'}`}>
                    {t('settings.data_feed_go_back')}
                  </button>
                  {!dataFeed?.canGoBack && <span className="text-[10px] text-zinc-600">{t('settings.data_feed_none_earlier')}</span>}
                  {dataFeed?.pinned && <span className="text-[10px] text-kronos-accent/70">{t('settings.data_feed_pinned')}</span>}
                </div>
              </div>
            </div>

            {/* Price Cache */}
            <div>
              <div className="flex items-center gap-3 mb-4">
                <RefreshCw className="text-kronos-accent" size={24} />
                <h2 className="text-xl font-black uppercase tracking-tight">{t('settings.price_cache')}</h2>
              </div>

              <div className="bg-kronos-panel/30 rounded-xl p-4 border border-white/5 space-y-3">
                <p className="text-[10px] font-black uppercase tracking-widest text-kronos-dim">{t('settings.market_prices')}

                </p>
                <p className="text-xs text-kronos-dim">{t('settings.price_cache_desc')}

                </p>
                {priceLastUpdated ?
                <p className="text-[10px] text-zinc-600 font-mono">{t('settings.last_fetched')}
                  {new Date(Number(priceLastUpdated)).toLocaleString()}
                  </p> :

                <p className="text-[10px] text-zinc-600 font-mono">{t('settings.not_fetched')}</p>
                }
                <div className="flex gap-2 pt-2 items-center">
                  <button
                    onClick={refreshPrices}
                    disabled={isPriceLoading}
                    className={`py-2 px-4 rounded-xl text-xs font-black uppercase tracking-wider transition-all border ${!isPriceLoading ?
                    'bg-kronos-accent/20 border-kronos-accent/40 text-kronos-accent hover:bg-kronos-accent/30' :
                    'bg-kronos-panel/20 border-white/5 text-kronos-dim cursor-not-allowed'}`
                    }>
                    
                    {isPriceLoading ? t('settings.fetching_prices') : t('settings.refresh_prices_button')}
                  </button>
                  {priceFetchProgress &&
                  <span className="text-[10px] font-mono text-kronos-accent/60">{priceFetchProgress.current} / {priceFetchProgress.total}</span>
                  }
                </div>
              </div>
            </div>
          </div>
        </Card>
      </div>
      </PreviewSettingsLayout>

      <FeatureGuideModal isOpen={showGuideModal} onClose={() => setShowGuideModal(false)} />
      <BugReporterModal isOpen={showBugModal} onClose={() => setShowBugModal(false)} />
    </PageLayout>

      {/* Locale change loading overlay */}
      {localeLoading &&
    <div className="fixed inset-0 z-9999 bg-black/80 flex items-center justify-center">
          <div className="text-center">
            <div className="w-8 h-8 border-2 border-kronos-accent border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-sm font-bold text-white uppercase tracking-widest">{t('changing_language')}</p>
            <p className="text-xs text-kronos-dim mt-1">{t('reloading')}</p>
          </div>
        </div>
    }
    </>;

}
