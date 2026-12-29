import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASIC_PITCH_FRAMES_PER_WINDOW,
  BASIC_PITCH_HOP_SAMPLES,
  BASIC_PITCH_MIDI_OFFSET,
  BASIC_PITCH_N_FREQ_BINS_CONTOUR,
  BASIC_PITCH_N_FREQ_BINS_NOTE,
  BASIC_PITCH_SAMPLE_RATE,
  BASIC_PITCH_WINDOW_SAMPLES,
  extractNotesFromBasicPitchOutputs,
  groupBasicPitchNotesToChordSteps,
  planBasicPitchWindows,
  resolveBasicPitchOutputTensors,
  runBasicPitchOnnxInference,
  unwrapBasicPitchOutput
} from '../src/lib/audio/basicPitch';
import {
  transcribeAudioBufferWithBasicPitch,
  transcribeBasicPitchNotesToGuitarTab
} from '../src/lib/music/guitarTabTranscriber';
import { parseCompactTabLine } from '../src/lib/music/tabNotation';

function fillActiveNote(
  frames: Float32Array,
  onsets: Float32Array,
  nFrames: number,
  midi: number,
  startFrame: number,
  endFrame: number,
  onsetVal = 0.9,
  frameVal = 0.85
) {
  const bin = midi - BASIC_PITCH_MIDI_OFFSET;
  if (bin < 0 || bin >= BASIC_PITCH_N_FREQ_BINS_NOTE) return;
  if (startFrame >= 0 && startFrame < nFrames) {
    onsets[startFrame * BASIC_PITCH_N_FREQ_BINS_NOTE + bin] = onsetVal;
  }
  for (let f = Math.max(0, startFrame); f < Math.min(nFrames, endFrame); f++) {
    frames[f * BASIC_PITCH_N_FREQ_BINS_NOTE + bin] = frameVal;
  }
}

describe('Basic Pitch ONNX Engine', () => {
  it('plans overlapping 43,844-sample windows and unwraps them cleanly', () => {
    const totalSamples = BASIC_PITCH_WINDOW_SAMPLES + BASIC_PITCH_HOP_SAMPLES;
    const windows = planBasicPitchWindows(totalSamples);
    assert.equal(windows.length, 2);
    assert.equal(windows[0].startSample, 0);
    assert.equal(windows[1].startSample, BASIC_PITCH_HOP_SAMPLES);

    const nBins = BASIC_PITCH_N_FREQ_BINS_NOTE;
    const w0 = new Float32Array(BASIC_PITCH_FRAMES_PER_WINDOW * nBins);
    const w1 = new Float32Array(BASIC_PITCH_FRAMES_PER_WINDOW * nBins);
    // Mark window 0 with 0.25 and window 1 with 0.75
    w0.fill(0.25);
    w1.fill(0.75);

    const unwrapped = unwrapBasicPitchOutput([w0, w1], nBins, totalSamples);
    assert.ok(unwrapped.nFrames > BASIC_PITCH_FRAMES_PER_WINDOW);
    // Beginning comes from window 0
    assert.equal(unwrapped.data[0], 0.25);
    // Frame 157 (= 172 - 15) onward comes from window 1
    assert.equal(unwrapped.data[157 * nBins], 0.75);
  });

  it('automatically distinguishes onset vs frame tensors even when ONNX names are reversed', () => {
    const nFrames = 40;
    const nBins = BASIC_PITCH_N_FREQ_BINS_NOTE;
    const frames = new Float32Array(nFrames * nBins);
    const onsets = new Float32Array(nFrames * nBins);
    const contours = new Float32Array(nFrames * BASIC_PITCH_N_FREQ_BINS_CONTOUR);

    fillActiveNote(frames, onsets, nFrames, 57, 4, 30, 0.95, 0.88);
    fillActiveNote(frames, onsets, nFrames, 64, 10, 35, 0.92, 0.84);

    // Deliberately reverse generic PartitionedCall names so index alone would be wrong
    const resolved = resolveBasicPitchOutputTensors(
      ['StatefulPartitionedCall:0', 'StatefulPartitionedCall:1', 'StatefulPartitionedCall:2'],
      {
        'StatefulPartitionedCall:0': { dims: [1, nFrames, 264], data: contours },
        'StatefulPartitionedCall:1': { dims: [1, nFrames, 88], data: frames },
        'StatefulPartitionedCall:2': { dims: [1, nFrames, 88], data: onsets }
      }
    );

    assert.equal(resolved.frames, frames);
    assert.equal(resolved.onsets, onsets);
    assert.equal(resolved.contours, contours);
  });

  it('extracts simultaneous polyphonic chord notes and upward pitch bends from contour bins', () => {
    const nFrames = 80;
    const nBins = BASIC_PITCH_N_FREQ_BINS_NOTE;
    const frames = new Float32Array(nFrames * nBins);
    const onsets = new Float32Array(nFrames * nBins);
    const contours = new Float32Array(nFrames * BASIC_PITCH_N_FREQ_BINS_CONTOUR);

    // 4-note Am chord (A2=45, E3=52, A3=57, C4=60) starting together
    for (const midi of [45, 52, 57, 60]) {
      fillActiveNote(frames, onsets, nFrames, midi, 5, 32, 0.92, 0.86);
    }

    // Solo note G4 (67) with upward whole-step bend (+3 third-semitone contour bins)
    fillActiveNote(frames, onsets, nFrames, 67, 45, 70, 0.95, 0.9);
    const centerContourBin = (67 - BASIC_PITCH_MIDI_OFFSET) * 3;
    for (let f = 45; f < 70; f++) {
      const offset = f >= 54 ? 3 : f >= 51 ? 2 : 0;
      contours[f * BASIC_PITCH_N_FREQ_BINS_CONTOUR + centerContourBin + offset] = 0.95;
    }

    const notes = extractNotesFromBasicPitchOutputs({ frames, onsets, contours, nFrames });
    const chordMidis = notes.filter((n) => n.startTimeSec < 0.15).map((n) => n.midi).sort((a, b) => a - b);
    assert.deepEqual(chordMidis, [45, 52, 57, 60]);

    const bendNote = notes.find((n) => n.midi === 67);
    assert.ok(bendNote, 'Expected bent solo note G4 to be decoded');
    assert.equal(bendNote.hasBend, true);
  });

  it('keeps up to 6 simultaneous voices in arpeggio mode without capping at 2', () => {
    const notes = [45, 52, 57, 60, 64].map((midi) => ({
      startTimeSec: 0.1,
      durationSec: 0.6,
      midi,
      amplitude: 0.85
    }));
    const grouped = groupBasicPitchNotesToChordSteps(notes, {
      mode: 'arpeggio',
      minMidi: 40,
      maxMidi: 84
    });
    assert.equal(grouped.length, 1);
    assert.deepEqual(grouped[0].midiNotes, [45, 52, 57, 60, 64]);
  });

  it('runs full inference pipeline with a mocked ONNX session', async () => {
    const sr = BASIC_PITCH_SAMPLE_RATE;
    const samples = new Float32Array(sr); // 1 second

    const result = await runBasicPitchOnnxInference(samples, sr, {
      createSession: async () => ({
        inputNames: ['serving_default_input_2:0'],
        outputNames: ['StatefulPartitionedCall:0', 'StatefulPartitionedCall:1', 'StatefulPartitionedCall:2'],
        run: async () => {
          const nF = BASIC_PITCH_FRAMES_PER_WINDOW;
          const frames = new Float32Array(nF * BASIC_PITCH_N_FREQ_BINS_NOTE);
          const onsets = new Float32Array(nF * BASIC_PITCH_N_FREQ_BINS_NOTE);
          const contours = new Float32Array(nF * BASIC_PITCH_N_FREQ_BINS_CONTOUR);
          fillActiveNote(frames, onsets, nF, 48, 8, 36);
          fillActiveNote(frames, onsets, nF, 52, 8, 36);
          fillActiveNote(frames, onsets, nF, 55, 8, 36);
          return {
            'StatefulPartitionedCall:0': { dims: [1, nF, 264], data: contours },
            'StatefulPartitionedCall:1': { dims: [1, nF, 88], data: onsets },
            'StatefulPartitionedCall:2': { dims: [1, nF, 88], data: frames }
          };
        }
      })
    });

    assert.deepEqual(result.notes.map((n) => n.midi).sort((a, b) => a - b), [48, 52, 55]);
  });
});

describe('Basic Pitch to Guitar Tab Integration', () => {
  it('maps a 4-note Am chordal arpeggio onto 4 distinct guitar strings matching open Am grip', () => {
    // Am voicing: A2(45), E3(52), A3(57), C4(60)
    const tabRes = transcribeBasicPitchNotesToGuitarTab(
      [
        { startTimeSec: 0.0, durationSec: 0.5, midi: 45, amplitude: 0.9 },
        { startTimeSec: 0.01, durationSec: 0.5, midi: 52, amplitude: 0.85 },
        { startTimeSec: 0.02, durationSec: 0.5, midi: 57, amplitude: 0.82 },
        { startTimeSec: 0.02, durationSec: 0.5, midi: 60, amplitude: 0.88 },
        // Follow-up plucked E4(64) on open high e string
        { startTimeSec: 0.45, durationSec: 0.4, midi: 64, amplitude: 0.86 }
      ],
      {
        mode: 'arpeggio',
        tuning: 'Estándar (EADGBE)',
        tempo: 100,
        title: 'Arpegio Am BP'
      }
    );

    assert.equal(tabRes.engine, 'basic_pitch_onnx');
    assert.equal(tabRes.mode, 'arpeggio');
    assert.equal(tabRes.events.length, 2);
    assert.equal(tabRes.events[0].stringNotes.length, 4);

    // Every note must sit on a unique string and produce the exact target MIDI pitch
    const stringsUsed = new Set(tabRes.events[0].stringNotes.map((n) => n.stringIndex));
    assert.equal(stringsUsed.size, 4);
    const producedMidis = tabRes.events[0].stringNotes
      .map((n) => tabRes.tabBlock.openMidi[n.stringIndex] + (n.fret as number))
      .sort((a, b) => a - b);
    assert.deepEqual(producedMidis, [45, 52, 57, 60]);

    // Roundtrip parse verification
    const parsed = parseCompactTabLine(tabRes.compactSnippet);
    assert.ok(parsed);
    assert.ok(tabRes.chordsUsed.includes('Am'));
  });

  it('applies bend ornament "b" in solo mode when Basic Pitch detects a pitch-bend contour', async () => {
    const sr = BASIC_PITCH_SAMPLE_RATE;
    const mono = new Float32Array(sr);
    const mockBuffer = {
      numberOfChannels: 1,
      length: mono.length,
      sampleRate: sr,
      getChannelData: () => mono
    };

    const res = await transcribeAudioBufferWithBasicPitch(mockBuffer, {
      mode: 'solo',
      tuning: 'Estándar (EADGBE)',
      tempo: 110,
      title: 'Solo Bend BP',
      createSession: async () => ({
        inputNames: ['serving_default_input_2:0'],
        outputNames: ['StatefulPartitionedCall:0', 'StatefulPartitionedCall:1', 'StatefulPartitionedCall:2'],
        run: async () => {
          const nF = BASIC_PITCH_FRAMES_PER_WINDOW;
          const frames = new Float32Array(nF * BASIC_PITCH_N_FREQ_BINS_NOTE);
          const onsets = new Float32Array(nF * BASIC_PITCH_N_FREQ_BINS_NOTE);
          const contours = new Float32Array(nF * BASIC_PITCH_N_FREQ_BINS_CONTOUR);
          fillActiveNote(frames, onsets, nF, 67, 10, 42, 0.95, 0.9);
          const cBin = (67 - BASIC_PITCH_MIDI_OFFSET) * 3;
          for (let f = 10; f < 42; f++) {
            contours[f * BASIC_PITCH_N_FREQ_BINS_CONTOUR + cBin + (f >= 20 ? 3 : 0)] = 0.96;
          }
          return {
            'StatefulPartitionedCall:0': { dims: [1, nF, 264], data: contours },
            'StatefulPartitionedCall:1': { dims: [1, nF, 88], data: onsets },
            'StatefulPartitionedCall:2': { dims: [1, nF, 88], data: frames }
          };
        }
      })
    });

    assert.equal(res.engine, 'basic_pitch_onnx');
    assert.equal(res.mode, 'solo');
    assert.equal(res.events.length, 1);
    assert.equal(res.events[0].stringNotes[0].ornament, 'b');
  });
});
