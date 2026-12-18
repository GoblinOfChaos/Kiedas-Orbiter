import { useEffect, useRef, useState } from 'react'
import { invoke } from '../lib/logging/tauri'
import { getSetting, setSetting } from '../lib/settings'
import { readingHealth, trackGameStart } from '../lib/readingHealth.js'
import { activeNotices } from '../lib/remoteNotices.js'
import { setCommunityOnlyItems } from '../lib/communityOnlyItems.js'

// Game-reading watchdog: every 30 s it asks the app for the game version and whether the game is running
// (src-tauri/src/reading_facts.rs), applies the rules in readingHealth.js and picks up any notice published
// with the data file. It only judges while syncing is switched on. A failed fetch never replaces the saved inventory.
const POLL_MS = 30_000
const FEED_MS = 30 * 60_000
const OK = { status: 'ok', banner: null, keepLastGood: false }

export function useReadingHealth({ isMonitoring, monitorResult }) {
  const [state, setState] = useState({ health: OK, notices: [] })
  const startRef = useRef(null)
  const live = useRef({})
  live.current = { isMonitoring, monitorResult }

  useEffect(() => {
    let off = false
    const tick = async () => {
      try {
        const facts = await invoke('reading_facts', { eeLogPath: getSetting('ee_log_path') ?? '' })
        const now = Date.now()
        startRef.current = trackGameStart(startRef.current, facts.gameRunning, now)
        const signInFound = live.current.monitorResult === 'success'
        const lastGood = getSetting('last_good_game_version', null)
        const health = live.current.isMonitoring
          ? readingHealth({ gameRunning: facts.gameRunning, gameVersion: facts.buildLabel, lastGoodVersion: lastGood, signInFound, secondsSinceStart: startRef.current == null ? 0 : (now - startRef.current) / 1000 })
          : OK
        if (facts.gameRunning && signInFound && facts.buildLabel && lastGood !== facts.buildLabel) setSetting('last_good_game_version', facts.buildLabel).catch(() => {})
        let notices = []
        try {
          const feed = await invoke('read_data_feed')
          notices = activeNotices(feed?.notices, { now: new Date(), gameVersion: facts.buildLabel })
          setCommunityOnlyItems(feed?.communityOnly)
        } catch { /* no delivered file yet */ }
        if (!off) setState({ health, notices })
      } catch { /* facts unavailable: keep what is shown */ }
    }
    tick()
    // The data file may still be downloading at launch, so ask again shortly after.
    const early = [6000, 15000].map((ms) => setTimeout(tick, ms))
    const poll = setInterval(tick, POLL_MS)
    const feed = setInterval(() => { invoke('data_feed_refresh').catch(() => {}) }, FEED_MS)
    return () => { off = true; early.forEach(clearTimeout); clearInterval(poll); clearInterval(feed) }
  }, [])

  return state
}
