import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './lib/theme'
import './index.css'
import './landing.css'
import './interactions.css'
import './desktop.css'
import './phone.css'
import App from './App.tsx'
import { watchCrashes } from './lib/crash'

watchCrashes()

// An iPhone zooms into a field with text under 16px and stays there. With this limit it does not, and
// pinching still works: Safari ignores the limit for fingers. On Android it would forbid the pinch.
const isAppleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
if (isAppleTouch) {
  document
    .querySelector('meta[name="viewport"]')
    ?.setAttribute('content', 'width=device-width, initial-scale=1.0, maximum-scale=1.0')
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Lets the app open from the home screen without a connection (public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {
    // Folio works without it, only not offline.
  })
}
