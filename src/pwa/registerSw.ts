import { registerSW } from 'virtual:pwa-register';

export const PWA_OFFLINE_READY_EVENT = 'cancionero:sw-offline-ready';
export const PWA_NEED_REFRESH_EVENT = 'cancionero:sw-need-refresh';

let registered = false;

export function registerAppServiceWorker(): void {
  if (registered || typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }
  registered = true;

  try {
    const updateSW = registerSW({
      immediate: true,
      onOfflineReady() {
        window.dispatchEvent(new CustomEvent(PWA_OFFLINE_READY_EVENT));
      },
      onNeedRefresh() {
        window.dispatchEvent(new CustomEvent(PWA_NEED_REFRESH_EVENT));
        void updateSW(true);
      },
      onRegisterError(error) {
        console.warn('Service Worker registration notice:', error);
      }
    });
  } catch (err) {
    console.warn('Service Worker unavailable:', err);
  }
}
