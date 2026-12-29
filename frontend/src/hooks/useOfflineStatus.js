import { useState, useEffect } from 'react';
import { loadMeta, syncOfflineCopy, OFFLINE_SYNCED_EVENT } from '../utils/offlineStore';
import { t } from '../i18n/index.js';

/** `networkOffline` while the server answers with an error (500): the app works from its copies then, but it is not offline. */
export const SERVER_FAULT = 'fault';

/**
 * Network state and the offline copy. `onOnlineRef.current()` runs when the browser comes back online (a ref, so it
 * can point at functions defined after this hook). `offlineCopyAt` follows every stored snapshot and a logout.
 * `serverFault`: the offline mode comes from an error of the server, so the texts do not blame the connection.
 */
export default function useOfflineStatus({ user, onOnlineRef }) {
  const [networkOffline, setNetworkOffline] = useState(!navigator.onLine);
  const isOfflineMode = Boolean(networkOffline) || Boolean(user?.offline);
  const serverFault = networkOffline === SERVER_FAULT && !user?.offline;
  const [offlineCopyAt, setOfflineCopyAt] = useState(null);
  const [refreshingCopy, setRefreshingCopy] = useState(false);
  const [refreshError, setRefreshError] = useState(null);

  // Online / Offline Network Listeners
  useEffect(() => {
    const handleOnline = () => {
      setNetworkOffline(false);
      onOnlineRef.current();
    };
    const handleOffline = () => {
      setNetworkOffline(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [onOnlineRef]);

  useEffect(() => {
    const onSynced = (event) => setOfflineCopyAt(event.detail?.synced_at ?? null);
    window.addEventListener(OFFLINE_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OFFLINE_SYNCED_EVENT, onSynced);
  }, []);

  useEffect(() => {
    let active = true;
    // a sync that finished while loadMeta was reading must not be replaced by the older value
    loadMeta().then((meta) => {
      if (active) setOfflineCopyAt((prev) => Math.max(prev || 0, meta?.synced_at || 0) || null);
    });
    return () => { active = false; };
  }, [user?.offline]);

  const handleRefreshOfflineCopy = async () => {
    setRefreshingCopy(true);
    setRefreshError(null);
    try {
      const ok = await syncOfflineCopy({ force: true });
      if (!ok) setRefreshError(t('Aktualisierung fehlgeschlagen'));
    } finally {
      setRefreshingCopy(false);
    }
  };

  return {
    networkOffline, setNetworkOffline, isOfflineMode, serverFault, offlineCopyAt, refreshingCopy, refreshError, handleRefreshOfflineCopy
  };
}
