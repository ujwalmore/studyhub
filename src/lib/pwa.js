// PWA install helpers for StudyHub.
// The deferred beforeinstallprompt event is captured as early as possible
// (from main.jsx) so the Install App buttons can open the native prompt.

export function captureInstallPrompt() {
  if (typeof window === 'undefined' || window.__studyhubInstallCaptureReady) return;
  window.__studyhubInstallCaptureReady = true;
  window.__studyhubInstallPrompt = null;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    window.__studyhubInstallPrompt = event;
    window.dispatchEvent(new CustomEvent('studyhub:install-available'));
  });

  window.addEventListener('appinstalled', () => {
    window.__studyhubInstallPrompt = null;
    try { localStorage.setItem('sh_app_installed', '1'); } catch {}
    window.dispatchEvent(new CustomEvent('studyhub:app-installed'));
  });
}

export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (!import.meta.env.PROD) return;

  const register = async () => {
    try {
      // updateViaCache 'none': the worker script itself is never served
      // from HTTP cache, so a new deploy is detected on the next check
      // instead of up to 24h later.
      const registration = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });

      // A new worker installed while an old one controls the page means
      // an update is ready. Notify listeners but do NOT auto-reload:
      // a reload could interrupt a payment-proof upload or a form.
      // Navigations are network-first, so the next page load picks up
      // the new build on its own.
      registration.addEventListener('updatefound', () => {
        const worker = registration.installing;
        if (!worker) return;
        worker.addEventListener('statechange', () => {
          if (worker.state === 'installed' && navigator.serviceWorker.controller) {
            window.dispatchEvent(new CustomEvent('studyhub:update-available'));
          }
        });
      });

      // Installed PWAs can stay open for days; re-check for a new
      // worker when the app returns to the foreground or reconnects
      // (throttled to once an hour).
      let lastCheck = Date.now();
      const checkForUpdate = () => {
        if (Date.now() - lastCheck < 60 * 60 * 1000) return;
        lastCheck = Date.now();
        registration.update().catch(() => {});
      };
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkForUpdate();
      });
      window.addEventListener('online', checkForUpdate);
    } catch (error) {
      console.error('[StudyHub] Service worker registration failed', error);
    }
  };

  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

export function isStandaloneApp() {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches
    || window.matchMedia?.('(display-mode: fullscreen)').matches
    || window.navigator.standalone === true
    || document.referrer.startsWith('android-app://');
}

export function wasAppInstalled() {
  try { return localStorage.getItem('sh_app_installed') === '1'; } catch { return false; }
}

export function isIosDevice() {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const iPadOnMac = window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1;
  return /iPad|iPhone|iPod/.test(ua) || iPadOnMac;
}

export function isIosSafari() {
  if (!isIosDevice()) return false;
  const ua = window.navigator.userAgent || '';
  // Chrome/Firefox/Edge on iOS still use WebKit, but Add to Home Screen is
  // a Safari flow, so guide those users to open the site in Safari.
  return /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}
