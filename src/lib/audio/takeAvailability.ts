import type { AudioTake } from '../../types/song';

/**
 * Returns true if the URL points to a remote/persistent playable source
 * (i.e. NOT an ephemeral browser `blob:` URL and NOT a `gdrive://` pseudo-URI).
 */
export function hasRemoteAudioUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:') || trimmed.startsWith('gdrive://')) return false;
  return true;
}

/**
 * Returns true when an audio take is strictly local to the browser where it was added
 * (no Google Drive copy and no persistent remote audio URL).
 */
export function isLocalOnlyTake(take: Partial<AudioTake> | null | undefined): boolean {
  if (!take) return false;
  if (take.driveFileId && take.driveFileId.trim().length > 0) return false;
  if (hasRemoteAudioUrl(take.audioUrl)) return false;
  if (take.localBlobKey && take.localBlobKey.trim().length > 0) return true;
  if (take.audioUrl && take.audioUrl.trim().startsWith('blob:')) return true;
  return false;
}

/**
 * Filters a list of audio takes to those actually accessible on the current device/browser.
 * - Remote / Google Drive takes are always retained.
 * - Local-only takes are retained only if their `localBlobKey` exists in this browser's
 *   IndexedDB OR if the take ID is currently held in memory (e.g. just uploaded/recorded).
 */
export function filterAvailableAudioTakes(
  takes: AudioTake[],
  availableLocalBlobKeys: ReadonlySet<string>,
  inMemoryTakeIds?: ReadonlySet<string>
): AudioTake[] {
  if (!Array.isArray(takes) || takes.length === 0) return [];
  return takes.filter((take) => {
    if (!take || !take.id) return false;
    if (inMemoryTakeIds?.has(take.id)) return true;
    if (!isLocalOnlyTake(take)) return true;
    if (take.localBlobKey && availableLocalBlobKeys.has(take.localBlobKey)) return true;
    return false;
  });
}

/**
 * Checks whether a take is currently playable/available on this device.
 */
export function isTakeAvailableLocallyOrRemotely(
  take: AudioTake | null | undefined,
  availableLocalBlobKeys: ReadonlySet<string>,
  inMemoryTakeIds?: ReadonlySet<string>
): boolean {
  if (!take || !take.id) return false;
  if (inMemoryTakeIds?.has(take.id)) return true;
  if (!isLocalOnlyTake(take)) return true;
  return Boolean(take.localBlobKey && availableLocalBlobKeys.has(take.localBlobKey));
}
