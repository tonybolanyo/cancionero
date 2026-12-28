import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AudioTake } from '../src/types/song';
import {
  filterAvailableAudioTakes,
  hasRemoteAudioUrl,
  isLocalOnlyTake,
  isTakeAvailableLocallyOrRemotely
} from '../src/lib/audio/takeAvailability';

function makeTake(overrides: Partial<AudioTake>): AudioTake {
  return {
    id: overrides.id || 'take-1',
    label: overrides.label || 'Demo',
    createdAt: overrides.createdAt || '2026-01-01T00:00:00.000Z',
    ...overrides
  };
}

describe('local audio take visibility helpers', () => {
  it('distinguishes persistent remote URLs from ephemeral blob and gdrive URIs', () => {
    assert.equal(hasRemoteAudioUrl('https://cdn.example.com/song.mp3'), true);
    assert.equal(hasRemoteAudioUrl('/audio/demo.mp3'), true);
    assert.equal(hasRemoteAudioUrl('blob:https://app.example.com/1234'), false);
    assert.equal(hasRemoteAudioUrl('gdrive://file123'), false);
    assert.equal(hasRemoteAudioUrl(''), false);
    assert.equal(hasRemoteAudioUrl(undefined), false);
  });

  it('classifies local-only takes accurately', () => {
    assert.equal(isLocalOnlyTake(makeTake({ localBlobKey: 'take_s1_t1' })), true);
    assert.equal(
      isLocalOnlyTake(makeTake({ audioUrl: 'blob:https://example.com/abc' })),
      true
    );
    assert.equal(
      isLocalOnlyTake(makeTake({ localBlobKey: 'take_s1_t1', driveFileId: 'drv-123' })),
      false
    );
    assert.equal(
      isLocalOnlyTake(
        makeTake({ localBlobKey: 'take_s1_t1', audioUrl: 'https://cdn.example.com/a.mp3' })
      ),
      false
    );
    assert.equal(isLocalOnlyTake(makeTake({ driveFileId: 'drv-999' })), false);
  });

  it('hides local-only takes on another PC while keeping Drive, remote, and present local takes', () => {
    const localPresent = makeTake({ id: 'local-ok', label: 'Local OK', localBlobKey: 'k-ok' });
    const localMissing = makeTake({ id: 'local-miss', label: 'Other PC', localBlobKey: 'k-miss' });
    const driveTake = makeTake({ id: 'drive', label: 'Drive', driveFileId: 'drv-1' });
    const driveWithLocal = makeTake({
      id: 'drive-local',
      label: 'Drive + Local',
      driveFileId: 'drv-2',
      localBlobKey: 'k-miss-2'
    });
    const remoteTake = makeTake({
      id: 'remote',
      label: 'Remote URL',
      audioUrl: 'https://example.com/audio.mp3'
    });
    const staleBlobTake = makeTake({
      id: 'stale-blob',
      label: 'Stale Blob',
      audioUrl: 'blob:https://other-pc/uuid'
    });
    const inMemoryTake = makeTake({
      id: 'just-recorded',
      label: 'Just Recorded',
      localBlobKey: 'k-pending'
    });

    const all = [
      localPresent,
      localMissing,
      driveTake,
      driveWithLocal,
      remoteTake,
      staleBlobTake,
      inMemoryTake
    ];

    const availableKeys = new Set(['k-ok']);
    const inMemory = new Set(['just-recorded']);
    const filtered = filterAvailableAudioTakes(all, availableKeys, inMemory);

    assert.deepEqual(
      filtered.map((t) => t.id),
      ['local-ok', 'drive', 'drive-local', 'remote', 'just-recorded']
    );

    assert.equal(isTakeAvailableLocallyOrRemotely(localMissing, availableKeys, inMemory), false);
    assert.equal(isTakeAvailableLocallyOrRemotely(localPresent, availableKeys, inMemory), true);
    assert.equal(isTakeAvailableLocallyOrRemotely(driveTake, availableKeys, inMemory), true);
    assert.equal(isTakeAvailableLocallyOrRemotely(inMemoryTake, availableKeys, inMemory), true);
  });

  it('hides every local-only take when IndexedDB is empty on a visiting PC', () => {
    const takes = [
      makeTake({ id: 't1', localBlobKey: 'pc-a-1' }),
      makeTake({ id: 't2', localBlobKey: 'pc-a-2' })
    ];
    assert.deepEqual(filterAvailableAudioTakes(takes, new Set()), []);
  });
});
