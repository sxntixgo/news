import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './daylight/theme.css'
import './daylight/daylight.css'
import './daylight/shell.css'
import './news.css'
import { registerServiceWorker } from './pwa'
import App from './App.tsx'
import { Crash } from './daylight/Crash'
import { ToastProvider } from './components/Toast'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Crash>
      <ToastProvider>
        <App />
      </ToastProvider>
    </Crash>
  </StrictMode>,
)

registerServiceWorker()
