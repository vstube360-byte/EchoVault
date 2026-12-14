import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';
import { applyThemeToDocument, getSavedTheme } from './utils/themes';

// Apply persisted UI theme before React mounts to avoid flash
applyThemeToDocument(getSavedTheme());

// Register PWA service worker in production builds; in Vite dev mode, cleanly unregister
// any previously installed dev SW so cached /node_modules/.vite/deps chunks never cause
// mismatched duplicate React instances across dev server restarts.
if ('serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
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
  } else {
    navigator.serviceWorker
      .getRegistrations()
      .then(async (regs) => {
        if (regs.length === 0) return;
        await Promise.all(regs.map((r) => r.unregister()));
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys();
          await Promise.all(
            keys
              .filter((k) => k.startsWith('echovault-') || k.startsWith('workbox-'))
              .map((k) => caches.delete(k))
          );
        }
      })
      .catch(() => {
        // Ignore SW cleanup errors in restricted browsing modes
      });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
