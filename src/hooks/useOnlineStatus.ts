import { useState, useEffect } from 'react';
import { PWA_OFFLINE_READY_EVENT } from '../pwa/registerSw';

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isOfflineReady, setIsOfflineReady] = useState<boolean>(false);
  const [reconnectedRecently, setReconnectedRecently] = useState<boolean>(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      setIsOnline(true);
      setReconnectedRecently(true);
    };
    const handleOffline = () => {
      setIsOnline(false);
      setReconnectedRecently(false);
    };
    const handleOfflineReady = () => {
      setIsOfflineReady(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(PWA_OFFLINE_READY_EVENT, handleOfflineReady);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(PWA_OFFLINE_READY_EVENT, handleOfflineReady);
    };
  }, []);

  return {
    isOnline,
    isOfflineReady,
    reconnectedRecently,
    dismissReconnected: () => setReconnectedRecently(false)
  };
}
