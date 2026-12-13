import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { registerBridge, useEditor } from './store/editor'

// window.EDITOR — до первого рендера и один раз: Python может прислать лог в любой момент
registerBridge()
void useEditor.getState().boot()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// для отладки в браузере (мок / dev): window.__store.getState()
if (import.meta.env.DEV || new URLSearchParams(location.search).has('mock')) Object.assign(window, { __store: useEditor })
