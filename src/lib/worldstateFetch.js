export const WORLDSTATE_URL = 'https://api.warframe.com/cdn/worldState.php'

// One shared download of the official world state for both windows. Tries twice; returns the parsed object, or null if both fail.
// Throws only if the downloaded text is not valid JSON (callers keep their own try/catch).
export async function fetchOfficialWorldstate(invoke) {
  const text = await invoke('fetch_url', { url: WORLDSTATE_URL }).catch(() => null)
    || await invoke('fetch_url', { url: WORLDSTATE_URL }).catch(() => null)
  return text ? JSON.parse(text) : null
}
