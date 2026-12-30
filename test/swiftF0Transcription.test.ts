import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SWIFTF0_FRAME_RATE_HZ,
  SWIFTF0_SAMPLE_RATE,
  buildSwiftF0Timestamps,
  resolveSwiftF0OutputTensors,
  segmentSwiftF0ContourToSoloNotes,
  type SwiftF0Contour
} from '../src/lib/audio/swiftF0';
import {
  transcribeAudioBufferWithSwiftF0,
  transcribeSwiftF0ContourToGuitarTab
} from '../src/lib/music/guitarTabTranscriber';
import { parseCompactTabLine } from '../src/lib/music/tabNotation';

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function makeContour(midiCurve: Array<number | null>): SwiftF0Contour {
  const n = midiCurve.length;
  const timesSec = buildSwiftF0Timestamps(n);
  const pitchHz = new Float32Array(n);
  const confidence = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const m = midiCurve[i];
    if (m === null) {
      pitchHz[i] = 0;
      confidence[i] = 0.05;
    } else {
      pitchHz[i] = midiToHz(m);
      confidence[i] = 0.96;
    }
  }
  return {
    timesSec,
    pitchHz,
    confidence,
    sampleRate: SWIFTF0_SAMPLE_RATE,
    frameRateHz: SWIFTF0_FRAME_RATE_HZ
  };
}

describe('SwiftF0 ONNX Contour Engine', () => {
  it('disambiguates pitch_hz vs confidence tensors even with reversed generic names', () => {
    const pitch = new Float32Array([220, 220, 440, 440]);
    const conf = new Float32Array([0.95, 0.92, 0.98, 0.97]);
    const resolved = resolveSwiftF0OutputTensors(['out_0', 'out_1'], {
      out_0: { dims: [1, 4], data: conf },
      out_1: { dims: [1, 4], data: pitch }
    });
    assert.equal(resolved.pitchHz, pitch);
    assert.equal(resolved.confidence, conf);
  });

  it('detects sustained upward bend (b) while anchoring MIDI to the fretted starting note', () => {
    // G4 (67) held steady for 8 frames, smoothly bent up +2 semitones to A4 (69) over 14 frames
    const curve: number[] = [];
    for (let i = 0; i < 8; i++) curve.push(67);
    for (let i = 0; i < 6; i++) curve.push(67 + ((i + 1) / 6) * 2);
    for (let i = 0; i < 10; i++) curve.push(69);

    const notes = segmentSwiftF0ContourToSoloNotes(makeContour(curve));
    assert.equal(notes.length, 1);
    assert.equal(notes[0].midi, 67);
    assert.equal(notes[0].hasBend, true);
    assert.equal(notes[0].bendSemitones, 2);
  });

  it('detects periodic vibrato (~) rate and depth on a sustained solo note', () => {
    const curve: number[] = [];
    const totalFrames = 40; // ~0.64s
    for (let i = 0; i < totalFrames; i++) {
      const t = i / SWIFTF0_FRAME_RATE_HZ;
      // 5.5 Hz vibrato, ±0.30 semitone (±30 cents -> 60 cents peak-to-peak)
      curve.push(64 + 0.3 * Math.sin(2 * Math.PI * 5.5 * t));
    }

    const notes = segmentSwiftF0ContourToSoloNotes(makeContour(curve));
    assert.equal(notes.length, 1);
    assert.equal(notes[0].midi, 64);
    assert.equal(notes[0].hasVibrato, true);
    assert.ok((notes[0].vibratoRateHz ?? 0) >= 4.0 && (notes[0].vibratoRateHz ?? 0) <= 7.0);
    assert.ok((notes[0].vibratoDepthCents ?? 0) >= 45 && (notes[0].vibratoDepthCents ?? 0) <= 75);
  });

  it('detects ascending slide (/) and descending slide (\\) from continuous pitch ramps', () => {
    const curve: number[] = [
      // Hold E4 (64)
      64, 64, 64, 64, 64, 64, 64, 64,
      // Smooth ascending slide ramp to A4 (69)
      65, 66.2, 67.5,
      // Hold A4 (69)
      69, 69, 69, 69, 69, 69, 69, 69,
      // Smooth descending slide ramp back to E4 (64)
      67.6, 66.1, 65,
      // Hold E4 (64)
      64, 64, 64, 64, 64, 64, 64, 64
    ];

    const notes = segmentSwiftF0ContourToSoloNotes(makeContour(curve));
    assert.equal(notes.length, 3);
    assert.equal(notes[0].midi, 64);
    assert.equal(notes[0].transitionToNext, '/');
    assert.equal(notes[1].midi, 69);
    assert.equal(notes[1].transitionToNext, '\\');
    assert.equal(notes[2].midi, 64);
  });

  it('detects hammer-on (h) and pull-off (p) for sharp legato jumps with no silent gap', () => {
    const curve: number[] = [
      67, 67, 67, 67, 67, 67, 67, 67,
      69, 69, 69, 69, 69, 69, 69, 69,
      67, 67, 67, 67, 67, 67, 67, 67
    ];

    const notes = segmentSwiftF0ContourToSoloNotes(makeContour(curve));
    assert.equal(notes.length, 3);
    assert.equal(notes[0].transitionToNext, 'h');
    assert.equal(notes[1].transitionToNext, 'p');
  });
});

describe('SwiftF0 to Guitar Tab Integration', () => {
  it('maps real contour techniques onto playable same-string guitar tab with valid compact syntax', async () => {
    const sr = SWIFTF0_SAMPLE_RATE;
    const mono = new Float32Array(sr);
    const mockBuffer = {
      numberOfChannels: 1,
      length: mono.length,
      sampleRate: sr,
      getChannelData: () => mono
    };

    // Phrase: G4 (67) hammer-on A4 (69) slide-up C5 (72) with vibrato
    const curve: number[] = [
      67, 67, 67, 67, 67, 67, 67,
      69, 69, 69, 69, 69, 69, 69,
      70.1, 71.1,
      ...Array.from({ length: 28 }, (_, i) => 72 + 0.28 * Math.sin(2 * Math.PI * 5.5 * (i / SWIFTF0_FRAME_RATE_HZ)))
    ];
    const synthContour = makeContour(curve);

    const res = await transcribeAudioBufferWithSwiftF0(mockBuffer, {
      mode: 'solo',
      tuning: 'Estándar (EADGBE)',
      tempo: 100,
      title: 'Solo SwiftF0',
      createSession: async () => ({
        inputNames: ['input_audio'],
        outputNames: ['pitch_hz', 'confidence'],
        run: async () => ({
          pitch_hz: { dims: [1, synthContour.pitchHz.length], data: synthContour.pitchHz },
          confidence: { dims: [1, synthContour.confidence.length], data: synthContour.confidence }
        })
      })
    });

    assert.equal(res.engine, 'swiftf0_onnx');
    assert.equal(res.mode, 'solo');
    assert.equal(res.events.length, 3);
    assert.equal(res.events[0].stringNotes[0].linkToNext, 'h');
    assert.equal(res.events[1].stringNotes[0].linkToNext, '/');
    assert.equal(res.events[2].stringNotes[0].ornament, '~');

    // All three linked notes must sit on the exact same string for real legato/slide playability
    const s0 = res.events[0].stringNotes[0].stringIndex;
    assert.equal(res.events[1].stringNotes[0].stringIndex, s0);
    assert.equal(res.events[2].stringNotes[0].stringIndex, s0);

    const parsed = parseCompactTabLine(res.compactSnippet);
    assert.ok(parsed);
  });

  it('handles empty contours gracefully with a warning', () => {
    const res = transcribeSwiftF0ContourToGuitarTab(makeContour([null, null, null, null]), {
      title: 'Vacio'
    });
    assert.equal(res.engine, 'swiftf0_onnx');
    assert.equal(res.events.length, 0);
    assert.ok(res.warnings.length > 0);
  });
});
