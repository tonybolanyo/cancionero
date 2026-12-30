import { useEffect, useMemo, useState } from 'react';
import type { AudioTake } from '../types/song';
import { IndexedDbStore } from '../services/indexedDbStore';
import { filterAvailableAudioTakes, isLocalOnlyTake } from '../lib/audio/takeAvailability';

export interface UseAvailableAudioTakesResult {
  visibleTakes: AudioTake[];
  availableLocalKeys: Set<string>;
  isCheckingLocalTakes: boolean;
}

/**
 * Resolves which audio takes are actually available on this PC/browser.
 * Local-only takes whose `localBlobKey` does not exist in IndexedDB (and are not in memory)
 * are excluded from `visibleTakes` so another PC never displays phantom local takes.
 */
export function useAvailableAudioTakes(
  takes: AudioTake[],
  inMemoryTakeIds?: ReadonlySet<string>
): UseAvailableAudioTakesResult {
  const localKeys = useMemo(() => {
    const keys: string[] = [];
    for (const take of takes) {
      if (take?.localBlobKey && isLocalOnlyTake(take)) {
        keys.push(take.localBlobKey);
      }
    }
    return Array.from(new Set(keys)).sort();
  }, [takes]);

  const localKeysSignature = localKeys.join('|');
  const [availableLocalKeys, setAvailableLocalKeys] = useState<Set<string>>(() => new Set());
  const [checkedSignature, setCheckedSignature] = useState<string>('');

  useEffect(() => {
    let cancelled = false;

    if (localKeys.length === 0) {
      setAvailableLocalKeys((prev) => (prev.size === 0 ? prev : new Set()));
      setCheckedSignature('');
      return;
    }

    const checkKeys = async () => {
      try {
        const found = await IndexedDbStore.getExistingAudioBlobKeys(localKeys);
        if (!cancelled) {
          setAvailableLocalKeys(found);
          setCheckedSignature(localKeysSignature);
        }
      } catch {
        if (!cancelled) {
          setAvailableLocalKeys(new Set());
          setCheckedSignature(localKeysSignature);
        }
      }
    };

    void checkKeys();
    return () => {
      cancelled = true;
    };
  }, [localKeysSignature]);

  const isCheckingLocalTakes = localKeys.length > 0 && checkedSignature !== localKeysSignature;

  const visibleTakes = useMemo(
    () => filterAvailableAudioTakes(takes, availableLocalKeys, inMemoryTakeIds),
    [takes, availableLocalKeys, inMemoryTakeIds]
  );

  return {
    visibleTakes,
    availableLocalKeys,
    isCheckingLocalTakes
  };
}
