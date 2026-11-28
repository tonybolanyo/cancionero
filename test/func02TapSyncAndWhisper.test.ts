import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  WHISPER_MODEL_PROFILES,
  resolveWhisperModelId,
  TranscriptionProgressInfo
} from '../src/types/transcription';
import {
  LyricsTranscriptionService,
  TranscriptionCancelledError,
  isTranscriptionCancelledError
} from '../src/services/lyricsTranscriptionService';
import {
  applyTapChordAssignmentsToLyrics,
  buildLrcFromVerseTimestamps,
  extractChordsFromLine,
  getSuggestedChordsForTime,
  parseEditorVerseLines,
  placeChordInLyricLine,
  updateLyricLineAtRawIndex
} from '../src/lib/lyrics/tapToSync';

class MockTranscriptionWorker {
  terminated = false;
  postedMessages: any[] = [];
  private listeners: Record<string, Array<(event: any) => void>> = {};
  onPostMessage?: (msg: any, worker: MockTranscriptionWorker) => void;

  addEventListener(type: string, cb: (event: any) => void): void {
    this.listeners[type] = this.listeners[type] || [];
    this.listeners[type].push(cb);
  }

  removeEventListener(type: string, cb: (event: any) => void): void {
    if (!this.listeners[type]) return;
    this.listeners[type] = this.listeners[type].filter((fn) => fn !== cb);
  }

  postMessage(msg: any): void {
    this.postedMessages.push(msg);
    this.onPostMessage?.(msg, this);
  }

  emitMessage(data: any): void {
    for (const cb of this.listeners.message || []) {
      cb({ data });
    }
  }

  terminate(): void {
    this.terminated = true;
  }
}

const originalWindow = (globalThis as any).window;
const originalWorker = (globalThis as any).Worker;

afterEach(() => {
  LyricsTranscriptionService.setWorkerFactoryForTesting(null);
  (globalThis as any).Worker = originalWorker;
  if (originalWindow === undefined) {
    delete (globalThis as any).window;
  } else {
    (globalThis as any).window = originalWindow;
  }
});

function installMockAudioWindow(): void {
  class FakeAudioContext {
    state = 'running';
    async decodeAudioData(): Promise<AudioBuffer> {
      const channel = new Float32Array(1600);
      return {
        numberOfChannels: 1,
        length: channel.length,
        sampleRate: 16000,
        duration: 0.1,
        getChannelData: () => channel
      } as unknown as AudioBuffer;
    }
    async close(): Promise<void> {
      this.state = 'closed';
    }
  }
  (globalThis as any).window = { AudioContext: FakeAudioContext };
}

describe('FUNC-02: Whisper model profiles, progress telemetry & cancellation', () => {
  it('resolves tiny, base, and small Whisper profiles cleanly and defaults to balanced base', () => {
    assert.equal(WHISPER_MODEL_PROFILES.tiny.modelId, 'Xenova/whisper-tiny');
    assert.equal(WHISPER_MODEL_PROFILES.base.modelId, 'Xenova/whisper-base');
    assert.equal(WHISPER_MODEL_PROFILES.small.modelId, 'Xenova/whisper-small');

    assert.equal(resolveWhisperModelId({ profile: 'tiny' }), 'Xenova/whisper-tiny');
    assert.equal(resolveWhisperModelId({ profile: 'base' }), 'Xenova/whisper-base');
    assert.equal(resolveWhisperModelId({ profile: 'small' }), 'Xenova/whisper-small');
    assert.equal(resolveWhisperModelId(), 'Xenova/whisper-base');
    assert.equal(
      resolveWhisperModelId({ profile: 'tiny', model: 'Xenova/whisper-small' }),
      'Xenova/whisper-small'
    );
  });

  it('passes selected profile model ID to worker and forwards structured download/inference progress', async () => {
    installMockAudioWindow();
    const worker = new MockTranscriptionWorker();
    const progressEvents: Array<{ message: string; status: string; details?: TranscriptionProgressInfo }> = [];

    worker.onPostMessage = (msg, w) => {
      if (msg.type === 'transcribe') {
        queueMicrotask(() => {
          w.emitMessage({
            id: msg.id,
            type: 'progress',
            status: 'downloading-model',
            message: 'Descargando modelo (encoder.onnx)... 45%',
            progress: 45,
            loadedBytes: 65_000_000,
            totalBytes: 145_000_000,
            file: 'encoder.onnx'
          });
          w.emitMessage({
            id: msg.id,
            type: 'progress',
            status: 'processing-audio',
            message: 'Transcribiendo segmento 1 de 2... 50%',
            progress: 50,
            chunksCompleted: 1,
            totalChunks: 2,
            partialText: 'En la noche clara'
          });
          w.emitMessage({
            id: msg.id,
            type: 'transcribe',
            success: true,
            result: {
              text: 'En la noche clara\ncanta la guitarra',
              segments: [
                { start: 0.4, end: 2.8, text: 'En la noche clara' },
                { start: 3.1, end: 5.5, text: 'canta la guitarra' }
              ],
              device: 'wasm',
              model: msg.payload.model
            }
          });
        });
      }
    };

    LyricsTranscriptionService.setWorkerFactoryForTesting(() => worker as unknown as Worker);
    const fakeFile = new File([new Uint8Array([1, 2, 3, 4])], 'maqueta.wav', { type: 'audio/wav' });

    const result = await LyricsTranscriptionService.transcribeLocalFromFile(
      fakeFile,
      { profile: 'small', language: 'spanish' },
      (message, status, details) => {
        progressEvents.push({ message, status, details });
      }
    );

    const transcribeRequest = worker.postedMessages.find((m) => m.type === 'transcribe');
    assert.ok(transcribeRequest);
    assert.equal(transcribeRequest.payload.model, 'Xenova/whisper-small');
    assert.equal(result.model, 'Xenova/whisper-small');
    assert.equal(result.lines.length, 2);
    assert.equal(progressEvents.length, 2);
    assert.equal(progressEvents[0].details?.phase, 'downloading-model');
    assert.equal(progressEvents[0].details?.progress, 45);
    assert.equal(progressEvents[1].details?.phase, 'processing-audio');
    assert.equal(progressEvents[1].details?.chunksCompleted, 1);
    assert.equal(progressEvents[1].details?.partialText, 'En la noche clara');
  });

  it('aborts in-flight transcription via AbortSignal and cancelTranscription() without throwing generic error', async () => {
    installMockAudioWindow();
    const worker = new MockTranscriptionWorker();
    LyricsTranscriptionService.setWorkerFactoryForTesting(() => worker as unknown as Worker);

    const controller = new AbortController();
    const fakeFile = new File([new Uint8Array([1, 2, 3, 4])], 'maqueta.wav', { type: 'audio/wav' });

    const pending = LyricsTranscriptionService.transcribeLocalFromFile(fakeFile, {
      profile: 'base',
      signal: controller.signal
    });

    await new Promise((r) => setTimeout(r, 15));
    controller.abort();

    await assert.rejects(pending, (err: unknown) => {
      assert.ok(isTranscriptionCancelledError(err));
      assert.ok(err instanceof TranscriptionCancelledError || (err as Error).name === 'AbortError');
      return true;
    });
    assert.equal(worker.terminated, true);
    assert.equal(LyricsTranscriptionService.hasPendingRequests(), false);
  });
});

describe('FUNC-02: Tap-to-Sync verse parsing, chord suggestions & lossless chord placement', () => {
  it('parses sung verse lines skipping headers/chord-only lines and aligns LRC timestamps', () => {
    const lyrics = [
      '## Intro',
      '[Am]  [G]  [F]  [E7]',
      '',
      '## Estrofa 1',
      '[Am] En la noche clara',
      'canta la guitarra bajo el mar',
      '',
      '## Estribillo',
      'Vuelve a sonar'
    ].join('\n');

    const lrc = [
      '[00:12.40]En la noche clara',
      '[00:16.85]canta la guitarra bajo el mar'
    ].join('\n');

    const verses = parseEditorVerseLines(lyrics, lrc);
    assert.equal(verses.length, 3);
    assert.equal(verses[0].sectionTitle, 'Estrofa 1');
    assert.deepEqual(verses[0].chords, ['Am']);
    assert.equal(verses[0].timestamp, 12.4);
    assert.equal(verses[1].timestamp, 16.85);
    assert.equal(verses[2].sectionTitle, 'Estribillo');
    assert.equal(verses[2].timestamp, null);
  });

  it('suggests active detected chord at current audio playhead ahead of contextual/diatonic chords', () => {
    const options = getSuggestedChordsForTime({
      timeSeconds: 14.2,
      detectedChords: [
        { chord: 'N.C.', startTime: 0, endTime: 4, duration: 4, confidence: 0.9 },
        { chord: 'Am', startTime: 4, endTime: 12, duration: 8, confidence: 0.9 },
        { chord: 'Fmaj7', startTime: 12.5, endTime: 18, duration: 5.5, confidence: 0.92 },
        { chord: 'G', startTime: 18, endTime: 24, duration: 6, confidence: 0.88 }
      ],
      keySignature: 'Am',
      lastChord: 'Am',
      maxOptions: 6
    });

    assert.ok(options.length >= 4);
    assert.equal(options[0].chord, 'Fmaj7');
    assert.equal(options[0].isCurrentAtPlayhead, true);
    assert.equal(options.some((o) => o.chord === 'N.C.'), false);
  });

  it('places chords cleanly on syllables without corrupting Spanish accents or existing chords', () => {
    const firstPass = placeChordInLyricLine('Corazón que sueña en la canción', 'Am');
    assert.ok(firstPass.startsWith('[Am]'));
    assert.ok(firstPass.includes('Corazón') && firstPass.includes('canción'));

    const secondPass = placeChordInLyricLine(firstPass, 'G');
    assert.deepEqual(extractChordsFromLine(secondPass), ['Am', 'G']);
    assert.equal(secondPass.replace(/\[[^\]]+\]\s*/g, '').replace(/\s+/g, ' ').trim(), 'Corazón que sueña en la canción');

    const dedupedPass = placeChordInLyricLine(secondPass, 'G');
    assert.equal(dedupedPass, secondPass);
  });

  it('updates raw lyric lines, serializes LRC timestamps, and applies batch Tap-to-Sync chord assignments', () => {
    const lyrics = '## Estrofa\nPrimer verso aquí\nSegundo verso lejos';
    const verses = parseEditorVerseLines(lyrics);
    verses[0].timestamp = 4.25;
    verses[1].timestamp = 8.9;

    const lrc = buildLrcFromVerseTimestamps(verses, '', { title: 'Faro', artist: 'Tony' });
    assert.ok(lrc.includes('[00:04.25] Primer verso aquí'));
    assert.ok(lrc.includes('[00:08.90] Segundo verso lejos'));

    const updatedSingle = updateLyricLineAtRawIndex(lyrics, verses[0].rawLineIndex, '[Am] Primer verso aquí');
    assert.ok(updatedSingle.includes('[Am] Primer verso aquí'));

    const batchUpdated = applyTapChordAssignmentsToLyrics(lyrics, [
      { verseIndex: 0, chords: ['Am', 'G'] },
      { verseIndex: 1, chords: ['F'] }
    ]);
    const parsedAfter = parseEditorVerseLines(batchUpdated);
    assert.deepEqual(parsedAfter[0].chords, ['Am', 'G']);
    assert.deepEqual(parsedAfter[1].chords, ['F']);
  });
});
