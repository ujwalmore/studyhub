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

  const register = () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .catch((error) => console.error('[StudyHub] Service worker registration failed', error));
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
