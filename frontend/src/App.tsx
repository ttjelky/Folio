import { useEffect, useState } from 'react'

type HealthState = 'checking' | 'ok' | 'offline'

export default function App() {
  const [health, setHealth] = useState<HealthState>('checking')

  useEffect(() => {
    const controller = new AbortController()

    fetch('/api/health/', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('API error'))))
      .then((data: { status?: string }) => {
        setHealth(data.status === 'ok' ? 'ok' : 'offline')
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setHealth('offline')
        }
      })

    return () => controller.abort()
  }, [])

  return (
    <main className="shell">
      <h1>Folio</h1>
      <p>Retrospective execution log and personal progress tracker.</p>
      <p className="status">
        API status: <strong>{health}</strong>
      </p>
    </main>
  )
}
