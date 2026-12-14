import { registerSW } from 'virtual:pwa-register';

export const PWA_OFFLINE_READY_EVENT = 'cancionero:sw-offline-ready';
export const PWA_NEED_REFRESH_EVENT = 'cancionero:sw-need-refresh';

let registered = false;
let pendingUpdateHandler: ((reloadPage?: boolean) => Promise<void>) | null = null;
let updatePending = false;

function isEmbeddedIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function cleanupServiceWorkers(): void {
  try {
    void navigator.serviceWorker.getRegistrations?.().then((registrations) => {
      registrations.forEach((registration) => {
        void registration.unregister();
      });
    });
  } catch {
    // Ignore SW cleanup errors in restricted environments
  }
}

export function hasPendingAppUpdate(): boolean {
  return updatePending;
}

export async function applyAppUpdate(): Promise<void> {
  const updater = pendingUpdateHandler;
  if (!updater) return;
  updatePending = false;
  await updater(true);
}

export function registerAppServiceWorker(): void {
  if (registered || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  registered = true;

  if (import.meta.env.DEV || isEmbeddedIframe()) {
    cleanupServiceWorkers();
    return;
  }

  try {
    const updateSW = registerSW({
      immediate: true,
      onOfflineReady() {
        window.dispatchEvent(new CustomEvent(PWA_OFFLINE_READY_EVENT));
      },
      onNeedRefresh() {
        pendingUpdateHandler = updateSW;
        updatePending = true;
        window.dispatchEvent(new CustomEvent(PWA_NEED_REFRESH_EVENT));
      },
      onRegisterError(error) {
        console.warn('Service Worker registration notice:', error);
      }
    });
  } catch (err) {
    console.warn('Service Worker unavailable:', err);
  }
}
