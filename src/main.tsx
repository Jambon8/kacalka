import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import { requestPersistence } from './lib/storage'
// Self-hosted: a font CDN would break the strict-offline promise and add a
// third-party request to an app that otherwise makes none.
// Latin subset only: the full package ships cyrillic/vietnamese too, which the
// service worker would then precache for an app that has no such UI.
import '@fontsource/oswald/latin-400.css'
import '@fontsource/oswald/latin-500.css'
import '@fontsource/oswald/latin-700.css'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// Ask once per load, before any workout can be lost. Already-persisted origins
// short-circuit, so this is a no-op after the first time it's granted.
void requestPersistence()

// The service worker only exists in a build; in dev there is nothing to precache.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    // BASE_URL, not "/", so the app also works from a subpath (GitHub Pages).
    const base = import.meta.env.BASE_URL
    void navigator.serviceWorker.register(`${base}sw.js`, { scope: base })
  })
}
