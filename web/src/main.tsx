import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './daylight/theme.css'
import './daylight/daylight.css'
import './daylight/shell.css'
import './news.css'
import { registerServiceWorker } from './pwa'
import App from './App.tsx'
import { ToastProvider } from './components/Toast'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </StrictMode>,
)

registerServiceWorker()
