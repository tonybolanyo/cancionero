import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeMonoPcm16Wav,
  extractAudioFragmentSamples,
  sliceAudioBufferToWavFile
} from '../src/lib/audio/wavEncoder';
import {
  estimateBpmFromAudioSamples,
  normalizeGeminiGuitarTabResponse,
  transcribeAudioSamplesToGuitarTab
} from '../src/lib/music/guitarTabTranscriber';
import { computeTabVectorLayout, parseCompactTabLine } from '../src/lib/music/tabNotation';
import { requestServerGuitarTabTranscription } from '../src/lib/audio/serverAudioClient';
import { prepareGeminiInteractionAudioContent, type GeminiFilesClientLike } from '../src/lib/server/geminiAudio';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

function synthPluckedNote(midi: number, durationSec: number, sampleRate: number, amp = 0.65): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  const freq = 440 * Math.pow(2, (midi - 69) / 12);
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const attack = Math.min(1, t / 0.008);
    const decay = Math.exp(-t * 4.5);
    const wave =
      0.72 * Math.sin(2 * Math.PI * freq * t) +
      0.22 * Math.sin(2 * Math.PI * freq * 2 * t) +
      0.08 * Math.sin(2 * Math.PI * freq * 3 * t);
    out[i] = amp * attack * decay * wave;
  }
  return out;
}

function concatSegments(segments: Float32Array[], gapSamples = 0): Float32Array {
  const total = segments.reduce((acc, s) => acc + s.length + gapSamples, 0);
  const out = new Float32Array(total);
  let pos = 0;
  for (const seg of segments) {
    out.set(seg, pos);
    pos += seg.length + gapSamples;
  }
  return out;
}

function mixChordBurst(midis: number[], durationSec: number, sampleRate: number): Float32Array {
  const len = Math.floor(durationSec * sampleRate);
  const out = new Float32Array(len);
  for (const midi of midis) {
    const note = synthPluckedNote(midi, durationSec, sampleRate, 0.35);
    for (let i = 0; i < len; i++) out[i] += note[i];
  }
  return out;
}

describe('Audio fragment slicing & WAV encoder', () => {
  it('extracts mono fragment [startSec, endSec] and writes valid RIFF WAV header', () => {
    const sr = 22050;
    const totalSamples = sr * 4;
    const left = new Float32Array(totalSamples).fill(0.25);
    const right = new Float32Array(totalSamples).fill(0.25);
    const mockBuffer = {
      numberOfChannels: 2,
      length: totalSamples,
      sampleRate: sr,
      getChannelData: (ch: number) => (ch === 0 ? left : right)
    };

    const sliced = extractAudioFragmentSamples(mockBuffer, {
      startSec: 1.0,
      endSec: 2.5,
      targetSampleRate: 22050
    });
    assert.equal(sliced.startSec, 1);
    assert.equal(sliced.endSec, 2.5);
    assert.equal(sliced.samples.length, Math.floor(1.5 * sr));

    const wavBytes = encodeMonoPcm16Wav(sliced.samples, sliced.sampleRate);
    assert.equal(String.fromCharCode(wavBytes[0], wavBytes[1], wavBytes[2], wavBytes[3]), 'RIFF');
    assert.equal(String.fromCharCode(wavBytes[8], wavBytes[9], wavBytes[10], wavBytes[11]), 'WAVE');
    assert.equal(wavBytes.byteLength, 44 + sliced.samples.length * 2);

    const fileRes = sliceAudioBufferToWavFile(mockBuffer, {
      startSec: 0.5,
      endSec: 1.5,
      filename: 'solo-corte.mp3'
    });
    assert.equal(fileRes.file.name, 'solo-corte.wav');
    assert.equal(fileRes.file.type, 'audio/wav');
  });
});

describe('Guitar Solo & Arpeggio DSP Transcriber', () => {
  it('transcribes a monophonic guitar solo phrase into valid, pitch-faithful compact tab notation', () => {
    const sr = 22050;
    // Play E4 (64), F#4 (66), G4 (67), A4 (69), G4 (67) -> Standard e-string 0-2-3-5-3
    const expectedMidis = [64, 66, 67, 69, 67];
    const soloPcm = concatSegments(
      expectedMidis.map((m) => synthPluckedNote(m, 0.34, sr)),
      Math.floor(0.03 * sr)
    );

    const result = transcribeAudioSamplesToGuitarTab(soloPcm, sr, {
      mode: 'solo',
      sourceKind: 'stem',
      tuning: 'Estándar (EADGBE)',
      tempo: 100,
      title: 'Solo Prueba'
    });

    assert.equal(result.mode, 'solo');
    assert.ok(result.events.length >= 4);
    assert.ok(result.compactSnippet.startsWith('{tab "Solo Prueba":'));

    // Roundtrip parse verification & sounding MIDI accuracy
    const reparsed = parseCompactTabLine(result.compactSnippet);
    assert.ok(reparsed);
    const noteCols = reparsed.columns.filter((c) => !c.isBarline && c.notes.length > 0);
    assert.ok(noteCols.length >= 4);

    // Every note must produce valid guitar frets and accurate pitch compared to expected sequence
    for (let i = 0; i < Math.min(expectedMidis.length, result.events.length); i++) {
      const n = result.events[i].stringNotes[0];
      assert.ok(n);
      assert.ok(typeof n.fret === 'number' && n.fret >= 0 && n.fret <= 24);
      const soundingMidi = result.tabBlock.openMidi[n.stringIndex] + n.fret;
      assert.ok(
        Math.abs(soundingMidi - expectedMidis[i]) <= 1,
        `Expected MIDI near ${expectedMidis[i]}, got ${soundingMidi}`
      );
    }
  });

  it('transcribes a guitar arpeggio (broken Am chord + pinch) and detects Am chord context', () => {
    const sr = 22050;
    // Am arpeggio: A2+E4 simultaneous (45+64), E3 (52), A3 (57), C4 (60), E4 (64), C4 (60), A3 (57), E3 (52)
    const segs: Float32Array[] = [
      mixChordBurst([45, 64], 0.35, sr),
      synthPluckedNote(52, 0.32, sr),
      synthPluckedNote(57, 0.32, sr),
      synthPluckedNote(60, 0.32, sr),
      synthPluckedNote(64, 0.32, sr),
      synthPluckedNote(60, 0.32, sr),
      synthPluckedNote(57, 0.32, sr),
      synthPluckedNote(52, 0.32, sr)
    ];
    const arpeggioPcm = concatSegments(segs, Math.floor(0.02 * sr));

    const result = transcribeAudioSamplesToGuitarTab(arpeggioPcm, sr, {
      mode: 'arpeggio',
      sourceKind: 'stem',
      tuning: 'Estándar (EADGBE)',
      tempo: 92,
      keyHint: 'Am',
      title: 'Arpegio Intro'
    });

    assert.equal(result.mode, 'arpeggio');
    assert.ok(result.events.length >= 6);
    assert.ok(result.chordsUsed.length >= 1);
    assert.ok(result.chordsUsed[0].startsWith('Am') || result.chordsUsed.includes('Am'));
    assert.ok(result.chordAnnotatedSnippet.includes('[Am]'));

    const reparsed = parseCompactTabLine(result.compactSnippet);
    assert.ok(reparsed);
    assert.ok(reparsed.columns.length >= 6);
  });

  it('respects alternate tunings such as Drop D when transcribing', () => {
    const sr = 22050;
    // Low D2 (38) open 6th string in Drop D -> fret 0 on string 5
    const pcm = concatSegments([
      synthPluckedNote(38, 0.45, sr),
      synthPluckedNote(45, 0.45, sr),
      synthPluckedNote(50, 0.45, sr)
    ]);

    const res = transcribeAudioSamplesToGuitarTab(pcm, sr, {
      mode: 'solo',
      tuning: 'Drop D (DADGBE)',
      tempo: 90
    });

    assert.equal(res.tuning, 'Drop D (DADGBE)');
    assert.equal(res.tabBlock.openMidi[5], 38);
    const firstNote = res.events[0]?.stringNotes[0];
    assert.ok(firstNote);
    assert.equal(firstNote.stringIndex, 5);
    assert.equal(firstNote.fret, 0);
  });

  it('captures varied note durations, silent rest gaps, quantize grids, and fragment BPM', () => {
    const sr = 22050;
    // 120 BPM => 1 beat = 0.5s. Play quarter (0.5s), silent rest (0.5s), half note (1.0s), two eighths (0.25s)
    const silenceHalfSec = new Float32Array(Math.floor(0.5 * sr));
    const phrasePcm = concatSegments([
      synthPluckedNote(64, 0.48, sr),
      silenceHalfSec,
      synthPluckedNote(67, 0.96, sr),
      synthPluckedNote(69, 0.25, sr),
      synthPluckedNote(71, 0.48, sr)
    ]);

    const res = transcribeAudioSamplesToGuitarTab(phrasePcm, sr, {
      mode: 'solo',
      tempo: 120,
      timeSignature: '4/4',
      rhythmQuantize: 'eighth',
      explicitRhythmMeta: true,
      title: 'Frase Medida'
    });

    assert.ok(res.compactSnippet.includes('@120 4/4:'));
    const restCols = res.tabBlock.columns.filter((c) => !c.isBarline && c.isRest);
    assert.ok(restCols.length >= 1, 'Expected at least one silence rest column');
    const noteCols = res.tabBlock.columns.filter((c) => !c.isBarline && !c.isRest);
    assert.ok(noteCols.some((c) => c.durationBeats >= 1.5), 'Expected longer note duration preserved');

    // Steady quarter pulses at 100 BPM (0.6s apart) -> estimateBpmFromAudioSamples near 100 BPM
    const pulseSamples = concatSegments([
      synthPluckedNote(64, 0.3, sr),
      new Float32Array(Math.floor(0.3 * sr)),
      synthPluckedNote(67, 0.3, sr),
      new Float32Array(Math.floor(0.3 * sr)),
      synthPluckedNote(69, 0.3, sr),
      new Float32Array(Math.floor(0.3 * sr)),
      synthPluckedNote(67, 0.3, sr)
    ]);
    const estimated = estimateBpmFromAudioSamples(pulseSamples, sr);
    assert.ok(estimated !== null && estimated >= 90 && estimated <= 110, `Expected ~100 BPM, got ${estimated}`);
  });

  it('transcribes fragments with more than 48 attacks completely and wraps layout into multiple systems', () => {
    const sr = 22050;
    const scale = [64, 66, 67, 69, 71, 69, 67, 66];
    const sixtyFourMidis = Array.from({ length: 64 }, (_, i) => scale[i % scale.length]);
    const longPcm = concatSegments(
      sixtyFourMidis.map((m) => synthPluckedNote(m, 0.24, sr)),
      Math.floor(0.03 * sr)
    );

    const res = transcribeAudioSamplesToGuitarTab(longPcm, sr, {
      mode: 'solo',
      sourceKind: 'stem',
      tuning: 'Estándar (EADGBE)',
      tempo: 110,
      title: 'Intro Completa'
    });

    assert.equal(res.events.length, 64, `Expected all 64 attacks, got ${res.events.length}`);
    assert.ok(
      !res.warnings.some((w) => w.toLowerCase().includes('recortado')),
      `Unexpected truncation warning: ${res.warnings.join('; ')}`
    );

    // Narrow and desktop container widths must wrap cleanly into multiple systems without overflowing
    const narrowLayout = computeTabVectorLayout(res.tabBlock, { maxWidth: 420 });
    assert.ok(narrowLayout.systems.length >= 4, 'Expected narrow container to wrap into 4+ lines');
    assert.ok(narrowLayout.totalWidth <= 420, `Expected totalWidth <= 420, got ${narrowLayout.totalWidth}`);

    const desktopLayout = computeTabVectorLayout(res.tabBlock, { maxWidth: 780 });
    assert.ok(desktopLayout.systems.length >= 2, 'Expected 64 notes to wrap across multiple lines on desktop');
    assert.ok(desktopLayout.totalWidth <= 780, `Expected totalWidth <= 780, got ${desktopLayout.totalWidth}`);
  });

  it('does not generate phantom notes from slow decaying tails with beating/modulation', () => {
    const sr = 22050;
    const durationSec = 1.6;
    const len = Math.floor(durationSec * sr);
    const tailPcm = new Float32Array(len);
    const freq = 440 * Math.pow(2, (57 - 69) / 12); // A3
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const attack = Math.min(1, t / 0.008);
      // Slow natural acoustic decay + mild harmonic beating (~6 Hz) mimicking ringing strings
      const decay = Math.exp(-t * 1.6);
      const beating = 1 + 0.14 * Math.sin(2 * Math.PI * 6 * t);
      const wave =
        0.65 * Math.sin(2 * Math.PI * freq * t) +
        0.24 * Math.sin(2 * Math.PI * freq * 2 * t) +
        0.12 * Math.sin(2 * Math.PI * freq * 3 * t);
      tailPcm[i] = 0.65 * attack * decay * beating * wave;
    }

    const res = transcribeAudioSamplesToGuitarTab(tailPcm, sr, {
      mode: 'solo',
      sourceKind: 'stem',
      tempo: 96,
      title: 'Cola Larga'
    });

    assert.equal(res.events.length, 1, `Expected 1 sustained note without phantom tail notes, got ${res.events.length}`);
  });

  it('detects genuine overlapping arpeggio plucks while skipping a dying tail remnant at t=0', () => {
    const sr = 22050;
    const totalLen = Math.floor(2.0 * sr);
    const mixed = new Float32Array(totalLen);

    const addNoteAt = (midi: number, offsetSec: number, durSec: number, amp: number) => {
      const seg = synthPluckedNote(midi, durSec, sr, amp);
      const start = Math.floor(offsetSec * sr);
      for (let i = 0; i < seg.length && start + i < totalLen; i++) {
        mixed[start + i] += seg[i];
      }
    };

    // Ringing bass A2 starting at 0s, overlapping with E3, A3, C4 plucked while A2 is still ringing
    addNoteAt(45, 0.0, 1.8, 0.65);
    addNoteAt(52, 0.35, 1.4, 0.55);
    addNoteAt(57, 0.70, 1.1, 0.55);
    addNoteAt(60, 1.05, 0.85, 0.55);

    const arpRes = transcribeAudioSamplesToGuitarTab(mixed, sr, {
      mode: 'arpeggio',
      sourceKind: 'stem',
      tempo: 100,
      title: 'Arpegio Solapado'
    });
    assert.ok(arpRes.events.length >= 4, `Expected all 4 overlapping arpeggio notes, got ${arpRes.events.length}`);

    // Fragment starting mid-tail of a previous note followed by 3 clean real notes
    const remnantLen = Math.floor(0.28 * sr);
    const remnant = new Float32Array(remnantLen);
    const fRem = 440 * Math.pow(2, (52 - 69) / 12);
    for (let i = 0; i < remnantLen; i++) {
      const t = i / sr;
      remnant[i] = 0.24 * Math.exp(-t * 14) * Math.sin(2 * Math.PI * fRem * t);
    }
    const afterRemnant = concatSegments([
      remnant,
      synthPluckedNote(64, 0.32, sr, 0.65),
      synthPluckedNote(64, 0.32, sr, 0.65), // genuine repeated same-pitch pluck!
      synthPluckedNote(67, 0.35, sr, 0.65)
    ]);
    const remRes = transcribeAudioSamplesToGuitarTab(afterRemnant, sr, {
      mode: 'solo',
      sourceKind: 'stem',
      tempo: 110,
      title: 'Sin Cola Inicial'
    });
    assert.equal(remRes.events.length, 3, `Expected 3 real notes (skipping dying tail remnant and keeping same-pitch re-pluck), got ${remRes.events.length}`);
  });
});

describe('Gemini guitar tab response normalizer & multipart client', () => {
  it('normalizes structured Gemini AI steps with techniques & chords into valid compact/ASCII tab', () => {
    const normalized = normalizeGeminiGuitarTabResponse(
      {
        mode: 'solo',
        title: 'Solo Final',
        detectedKey: 'Em',
        tempo: 112,
        chordsUsed: ['Em', 'C'],
        steps: [
          { timeSec: 0, durationBeats: 0.5, notes: [{ stringIndex: 2, fret: 7, linkToNext: '/' }] },
          { timeSec: 0.27, durationBeats: 0.5, notes: [{ stringIndex: 2, fret: 9 }] },
          { timeSec: 0.55, durationBeats: 1.0, notes: [{ stringIndex: 1, fret: 8, ornament: '~' }] },
          { timeSec: 2.2, durationBeats: 0.5, notes: [{ stringIndex: 0, fret: 12, linkToNext: 'p' }] },
          { timeSec: 2.48, durationBeats: 1.0, notes: [{ stringIndex: 0, fret: 10 }] }
        ],
        notesSummary: 'Frase pentatónica en Mi menor.'
      },
      {
        requestedMode: 'solo',
        sourceKind: 'fragment',
        tuning: 'Estándar (EADGBE)',
        tempoHint: 110,
        timeSignatureHint: '4/4'
      }
    );

    assert.equal(normalized.mode, 'solo');
    assert.equal(normalized.engine, 'gemini_ai');
    assert.equal(normalized.tempo, 112);
    assert.ok(normalized.compactSnippet.includes('G:7/9'));
    assert.ok(normalized.compactSnippet.includes('B:8~'));
    assert.ok(normalized.compactSnippet.includes('e:12p10'));
    assert.ok(normalized.compactSnippet.includes('|'));
    assert.ok(normalized.asciiSnippet.startsWith('```tab "Solo Final"'));
    assert.ok(parseCompactTabLine(normalized.compactSnippet));
  });

  it('prepares Interaction AudioContent inline cleanly and sends multipart metadata via client', async () => {
    const mockAi: GeminiFilesClientLike = {
      files: {
        upload: async () => ({}),
        get: async () => ({}),
        delete: async () => ({})
      }
    };
    const buf = Buffer.from('wav-bytes');
    const prepared = await prepareGeminiInteractionAudioContent(
      mockAi,
      { buffer: buf, sizeBytes: buf.length, mimeType: 'audio/wav', filename: 'solo.wav' },
      { inlineLimitBytes: 1024 }
    );
    assert.equal(prepared.transport, 'inline');
    assert.deepEqual(prepared.content, {
      type: 'audio',
      mime_type: 'audio/wav',
      data: buf.toString('base64')
    });
    await prepared.cleanup();

    let capturedBody: any = null;
    global.fetch = (async (_url: any, init: any) => {
      capturedBody = init?.body;
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, transcription: { mode: 'arpeggio', steps: [] } })
      } as Response;
    }) as typeof fetch;

    const fakeWav = new File([new Uint8Array(64)], 'arpegio.wav', { type: 'audio/wav' });
    const res = await requestServerGuitarTabTranscription({
      file: fakeWav,
      mimeType: 'audio/wav',
      mode: 'arpeggio',
      sourceKind: 'fragment',
      tuning: 'Drop D (DADGBE)',
      tempo: 88,
      startSec: 12.5,
      endSec: 24.0,
      token: 'tok-123'
    });

    assert.ok(capturedBody instanceof FormData);
    assert.equal(capturedBody.get('mode'), 'arpeggio');
    assert.equal(capturedBody.get('sourceKind'), 'fragment');
    assert.equal(capturedBody.get('tuning'), 'Drop D (DADGBE)');
    assert.equal(capturedBody.get('startSec'), '12.500');
    assert.equal(capturedBody.get('endSec'), '24.000');
    assert.equal(res.data?.success, true);
  });
});
