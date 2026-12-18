import { useEffect, useState } from 'react'

// Shown at the top while the app cannot read the game (see readingHealth.js) and for any notice published
// with the data file. The last saved inventory stays on screen. Dismissing hides it until the message changes.
export default function ReadingBanner({ health, notices, t }) {
  const lines = []
  if (health?.banner) lines.push({ id: health.banner.key + ':' + (health.banner.params?.version ?? ''), text: t(health.banner.key, health.banner.params) })
  for (const n of notices ?? []) lines.push({ id: 'notice:' + n.id, text: n.text })
  const signature = lines.map((l) => l.id).join('|')
  const [dismissed, setDismissed] = useState('')
  useEffect(() => { if (signature !== dismissed) setDismissed('') }, [signature, dismissed])
  if (!lines.length || dismissed === signature) return null
  return (
    <div role="alert" data-testid="reading-banner" className="fixed top-3 left-1/2 -translate-x-1/2 z-9999 max-w-xl glass-panel rounded-xl border border-red-400/50 shadow-2xl px-4 py-3 flex items-start gap-3 bg-kronos-bg">
      <div className="mt-1 w-2 h-2 rounded-full bg-red-400 shrink-0" />
      <div className="text-xs text-kronos-text space-y-1">
        {lines.map((l) => <p key={l.id}>{l.text}</p>)}
      </div>
      <button onClick={() => setDismissed(signature)} className="text-kronos-dim hover:text-white text-xs px-1 shrink-0" aria-label={t('app.dismiss')}>✕</button>
    </div>
  )
}
