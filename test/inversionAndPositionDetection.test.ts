import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeWindowedChromagrams } from '../src/lib/audio/chroma';
import {
  classifyChordInversion,
  recognizeChordsWithViterbi
} from '../src/lib/audio/chords';
import {
  getGuitarVoicing,
  getGuitarVoicingCandidates,
  getPianoVoicing,
  resolveSongChordVoicings,
  GUITAR_TUNINGS
} from '../src/lib/music/chordDiagrams';
import {
  ChordEntry,
  filterPositionsForChordBass,
  getBestDictionaryPositionIndex
} from '../src/services/chordDictionaryService';
import { markdownToSong, songToMarkdown } from '../src/utils/markdownParser';
import { Song } from '../src/types/song';

const SAMPLE_RATE = 22050;

function synthPolyphonicClip(
  segments: Array<{ freqs: number[]; durationSec: number }>,
  sampleRate: number = SAMPLE_RATE
): Float32Array {
  const totalSamples = Math.floor(
    segments.reduce((sum, s) => sum + s.durationSec, 0) * sampleRate
  );
  const out = new Float32Array(totalSamples);
  let cursor = 0;

  for (const seg of segments) {
    const len = Math.floor(seg.durationSec * sampleRate);
    for (let i = 0; i < len && cursor + i < totalSamples; i++) {
      const t = i / sampleRate;
      const fadeIn = Math.min(1, i / (sampleRate * 0.03));
      const fadeOut = Math.min(1, (len - i) / (sampleRate * 0.04));
      const env = fadeIn * fadeOut;

      let sample = 0;
      seg.freqs.forEach((f, idx) => {
        // Stronger fundamental + mild 2nd & 3rd harmonics to emulate acoustic guitar
        const weight = idx === 0 ? 1.15 : 0.78;
        sample +=
          weight *
          (Math.sin(2 * Math.PI * f * t) +
            0.35 * Math.sin(2 * Math.PI * f * 2 * t) +
            0.12 * Math.sin(2 * Math.PI * f * 3 * t));
      });
      out[cursor + i] = (sample / Math.max(1, seg.freqs.length)) * 0.4 * env;
    }
    cursor += len;
  }
  return out;
}

describe('Audio inversion detection, register fitting, and score propagation', () => {
  it('detects root, 1st inversion, 2nd inversion, and acoustic low-mid D/F# bass notes', () => {
    // 1. C (root), C/E (1st inv, E2=82.41Hz), C/G (2nd inv, G2=98.00Hz)
    const pcmC = synthPolyphonicClip([
      { freqs: [130.81, 196.0, 261.63, 329.63, 392.0], durationSec: 2.2 }, // C
      { freqs: [82.41, 164.81, 261.63, 329.63, 392.0], durationSec: 2.2 }, // C/E
      { freqs: [98.0, 196.0, 261.63, 329.63, 392.0], durationSec: 2.2 } // C/G
    ]);

    const winC = computeWindowedChromagrams(pcmC, SAMPLE_RATE, {
      windowSec: 0.75,
      hopSec: 0.25,
      referenceA4Hz: 440
    });
    const chordsC = recognizeChordsWithViterbi(winC, {
      minDurationSec: 0.8,
      enableSlashChords: true,
      keyContext: 'C',
      detectedTempo: 100
    });

    assert.ok(chordsC.some(c => c.chord === 'C' && c.inversion === 'root'), `Expected root C in ${JSON.stringify(chordsC)}`);
    assert.ok(
      chordsC.some(c => c.chord === 'C/E' && c.inversion === '1st'),
      `Expected C/E (1st inv) in ${JSON.stringify(chordsC)}`
    );
    assert.ok(
      chordsC.some(c => c.chord === 'C/G' && c.inversion === '2nd'),
      `Expected C/G (2nd inv) in ${JSON.stringify(chordsC)}`
    );

    // 2. Acoustic guitar D/F# where F#3=185.00Hz lies in the 180-370 Hz low-mid fallback band
    const pcmDFSharp = synthPolyphonicClip([
      { freqs: [185.0, 293.66, 369.99, 440.0, 587.33], durationSec: 2.6 }
    ]);
    const winD = computeWindowedChromagrams(pcmDFSharp, SAMPLE_RATE, {
      windowSec: 0.75,
      hopSec: 0.25,
      referenceA4Hz: 440
    });
    const chordsD = recognizeChordsWithViterbi(winD, {
      minDurationSec: 0.8,
      enableSlashChords: true,
      keyContext: 'G',
      detectedTempo: 100
    });

    assert.ok(
      chordsD.some(c => c.chord === 'D/F#' && c.inversion === '1st'),
      `Expected D/F# detected in low-mid acoustic band, got ${JSON.stringify(chordsD)}`
    );
    assert.equal(classifyChordInversion('D/F#'), '1st');
    assert.equal(classifyChordInversion('G/D'), '2nd');
    assert.equal(classifyChordInversion('C'), 'root');
  });

  it('estimates higher centroidMidi and suggestedBaseFret for upper-neck voicings vs open voicings', () => {
    // Compare open E major (E2=82.4Hz..E4=329.6Hz) vs 7th-fret C# minor / E high triad voicing (B3..G#4..E5)
    const pcmOpenAndHigh = synthPolyphonicClip([
      { freqs: [82.41, 123.47, 164.81, 207.65, 246.94, 329.63], durationSec: 2.4 }, // Open E
      { freqs: [220.0, 329.63, 440.0, 554.37, 659.25], durationSec: 2.4 } // High A triad (fret 5/7 range)
    ]);

    const wins = computeWindowedChromagrams(pcmOpenAndHigh, SAMPLE_RATE, {
      windowSec: 0.75,
      hopSec: 0.25,
      referenceA4Hz: 440
    });
    const segs = recognizeChordsWithViterbi(wins, {
      minDurationSec: 0.8,
      enableSlashChords: true,
      keyContext: 'A',
      detectedTempo: 100
    });

    const eSeg = segs.find(s => s.chord.startsWith('E'));
    const aSeg = segs.find(s => s.chord.startsWith('A'));
    assert.ok(eSeg && aSeg, `Expected both E and A segments in ${JSON.stringify(segs)}`);
    assert.ok(
      (aSeg.centroidMidi ?? 0) > (eSeg.centroidMidi ?? 0) + 4,
      `Expected high voicing centroidMidi (${aSeg.centroidMidi}) > open E centroidMidi (${eSeg.centroidMidi})`
    );
    assert.ok(
      (aSeg.suggestedBaseFret ?? 1) > (eSeg.suggestedBaseFret ?? 1),
      `Expected higher suggestedBaseFret (${aSeg.suggestedBaseFret}) than open E (${eSeg.suggestedBaseFret})`
    );
  });

  it('selects fitted non-open guitar & piano positions in register context while keeping default voicings open', () => {
    // Default behavior untouched
    assert.deepEqual(getGuitarVoicing('C', 'Estándar (EADGBE)').frets, [-1, 3, 2, 0, 1, 0]);
    assert.deepEqual(getGuitarVoicing('A', 'Estándar (EADGBE)').frets, [-1, 0, 2, 2, 2, 0]);

    // Contextual mid/high-neck selection for A at ~5th fret / higher centroid
    const fittedA = getGuitarVoicing('A', 'Estándar (EADGBE)', {
      targetBaseFret: 5,
      targetCentroidMidi: 65,
      targetLowestMidi: 57,
      preferFittedPosition: true
    });
    assert.ok(
      fittedA.baseFret >= 4,
      `Expected fitted A voicing at fret >= 4 instead of open position, got baseFret=${fittedA.baseFret} frets=${JSON.stringify(fittedA.frets)}`
    );
    assert.ok(
      fittedA.midiNotes.every(m => [9, 1, 4].includes(m % 12)),
      'Fitted A voicing must only sound valid A major chord tones'
    );

    const candidates = getGuitarVoicingCandidates('C', 'Estándar (EADGBE)', {
      preferFittedPosition: true
    });
    assert.ok(candidates.length >= 2, `Expected multiple C candidates, got ${candidates.length}`);
    assert.ok(
      candidates.some(c => c.baseFret >= 3),
      `Expected at least one non-open C position in ${JSON.stringify(candidates.map(c => c.positionName))}`
    );

    // Contextual piano voicing chooses closer upper inversion around targetCentroidMidi
    const defaultPianoC = getPianoVoicing('C');
    const highPianoC = getPianoVoicing('C', {
      targetLowestMidi: 48,
      targetCentroidMidi: 72,
      preferFittedPosition: true
    });
    assert.deepEqual(defaultPianoC.midiNotes, [48, 60, 64, 67]);
    const highMean =
      highPianoC.midiNotes.slice(1).reduce((a, b) => a + b, 0) /
      Math.max(1, highPianoC.midiNotes.length - 1);
    assert.ok(
      highMean >= 68,
      `Expected elevated piano right-hand inversion near MIDI 72, got ${JSON.stringify(highPianoC.midiNotes)}`
    );
  });

  it('filters incompatible root-bass dictionary shapes for slash chords and selects matching register positions', () => {
    const rawData = fs.readFileSync(path.join(process.cwd(), 'data', 'chord-dictionary.json'), 'utf8');
    const dict = JSON.parse(rawData) as { chords: Record<string, ChordEntry> };

    // A has 4 dictionary positions including 5th fret
    const aPositions = dict.chords['A'].positions;
    assert.ok(aPositions.length >= 2);
    assert.equal(getBestDictionaryPositionIndex(aPositions, 'A'), 0);

    const fittedIdx = getBestDictionaryPositionIndex(aPositions, 'A', {
      targetBaseFret: 5,
      targetCentroidMidi: 64
    });
    assert.ok(
      fittedIdx > 0 && aPositions[fittedIdx].baseFret >= 5,
      `Expected 5th-fret A position index, got idx=${fittedIdx} (${aPositions[fittedIdx]?.name})`
    );

    // D/F# cannot reuse root-only D open shape whose lowest note is D (pc 2) instead of F# (pc 6)
    const dPositions = dict.chords['D'].positions;
    const filteredForDFSharp = filterPositionsForChordBass(dPositions, 'D/F#', 'Estándar (EADGBE)');
    const stdOpen = GUITAR_TUNINGS[0].openMidi;
    for (const pos of filteredForDFSharp) {
      const lowest = Math.min(
        ...pos.frets.map((f, s) => (f >= 0 ? stdOpen[s] + f : 999))
      );
      assert.equal(lowest % 12, 6, 'Filtered dictionary positions for D/F# must have F# in the bass');
    }
    assert.equal(
      filteredForDFSharp.some(p => JSON.stringify(p.frets) === JSON.stringify([-1, -1, 0, 2, 3, 2])),
      false,
      'Must never reuse open root-position D [-1,-1,0,2,3,2] for D/F#'
    );
  });

  it('resolves fitted song chord voicings, keeps saved overrides, and roundtrips cleanly in Markdown', () => {
    const resolved = resolveSongChordVoicings(['Am', 'C/E', 'F', 'A'], {
      instrument: 'guitar',
      tuning: 'Estándar (EADGBE)',
      referenceKey: 'Am',
      audioAnalysisChords: [
        {
          chord: 'C/E',
          startTime: 2,
          endTime: 4,
          lowestMidi: 40,
          centroidMidi: 55,
          suggestedBaseFret: 1,
          inversion: '1st'
        },
        {
          chord: 'A',
          startTime: 6,
          endTime: 8,
          lowestMidi: 57,
          centroidMidi: 66,
          suggestedBaseFret: 5,
          inversion: 'root'
        }
      ],
      savedVoicings: {
        F: {
          frets: [-1, -1, 3, 2, 1, 1],
          baseFret: 1,
          positionName: 'Posición personal',
          chord: 'F'
        }
      }
    });

    assert.equal(resolved.entries['C/E'].inversionLabel, '1ª inversión');
    const cSlashE = resolved.bySoundingChord['C/E'];
    assert.equal(cSlashE.instrument, 'guitar');
    if (cSlashE.instrument !== 'piano') {
      assert.equal(Math.min(...cSlashE.midiNotes) % 12, 4); // E bass
    }

    const fittedA = resolved.bySoundingChord['A'];
    assert.equal(fittedA.instrument, 'guitar');
    if (fittedA.instrument !== 'piano') {
      assert.ok(fittedA.baseFret >= 4, `Expected fitted A at upper fret, got ${fittedA.baseFret}`);
    }

    // Saved voicing override is respected verbatim
    const savedF = resolved.bySoundingChord['F'];
    assert.equal(savedF.instrument, 'guitar');
    if (savedF.instrument !== 'piano') {
      assert.deepEqual(savedF.frets, [-1, -1, 3, 2, 1, 1]);
    }
    assert.equal(resolved.entries['F'].positionLabel, 'Posición personal');

    // Markdown roundtrip preserves both audioAnalysis voicing hints and song.chordVoicings
    const song: Song = {
      id: 'inversion-test-song',
      title: 'Prueba de Inversión',
      status: 'draft',
      year: 2026,
      genre: 'Acústica',
      key: 'Am',
      tuning: 'Estándar (EADGBE)',
      lyrics: '## Estrofa\n[C/E]Texto de prueba [A]final',
      audioAnalysis: {
        analyzedAt: '2026-12-04T00:00:00.000Z',
        chords: [
          {
            startTime: 0,
            endTime: 2.5,
            chord: 'C/E',
            confidence: 0.91,
            lowestMidi: 40,
            centroidMidi: 55,
            suggestedBaseFret: 1,
            inversion: '1st'
          }
        ]
      },
      chordVoicings: {
        A: {
          frets: [5, 7, 7, 6, 5, 5],
          baseFret: 5,
          barre: 5,
          positionName: 'Cejilla · Traste 5',
          chord: 'A'
        }
      },
      createdAt: '2026-12-04T00:00:00.000Z',
      updatedAt: '2026-12-04T00:00:00.000Z'
    };

    const md1 = songToMarkdown(song);
    const parsed = markdownToSong(md1, song.id);
    const md2 = songToMarkdown(parsed);
    assert.equal(md1, md2);
    assert.equal(parsed.audioAnalysis?.chords?.[0]?.inversion, '1st');
    assert.equal(parsed.audioAnalysis?.chords?.[0]?.suggestedBaseFret, 1);
    assert.deepEqual(parsed.chordVoicings?.A?.frets, [5, 7, 7, 6, 5, 5]);
    assert.equal(parsed.chordVoicings?.A?.barre, 5);
  });
});
