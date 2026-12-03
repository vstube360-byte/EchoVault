import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { applyThemeToDocument, getSavedTheme } from './utils/themes';

// Apply persisted UI theme before React mounts to avoid flash
applyThemeToDocument(getSavedTheme());

// Register PWA service worker for full offline shell caching
if ('serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onOfflineReady() {
      window.dispatchEvent(new CustomEvent('echovault:sw-offline-ready'));
    },
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        window.dispatchEvent(new CustomEvent('echovault:sw-registered'));
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
