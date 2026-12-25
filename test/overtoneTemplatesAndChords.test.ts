import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TemplateChordRecognizer,
  buildAllChordTemplates,
  buildOvertoneTemplateVector,
  parseChordSymbol,
  recognizeChordsWithViterbi,
  scoreChordTemplateWithPenalty
} from '../src/lib/audio/chords';
import type { WindowedChroma } from '../src/lib/audio/chroma';

describe('overtoneTemplatesAndChords (Paso 9)', () => {
  it('builds L2-normalized overtone templates with exact fundamental pitchMask', () => {
    const templates = buildAllChordTemplates();
    assert.equal(templates.length, 12 * 18); // 12 roots x 18 chord qualities

    const expectedTypes = [
      'C', 'Cm', 'C5', 'C7', 'Cmaj7', 'Cm7', 'Csus2', 'Csus4', 'C7sus4',
      'Cadd9', 'Cmadd9', 'C6', 'Cm6', 'Cm9', 'Cdim', 'Cdim7', 'Cm7b5', 'Caug'
    ];
    for (const label of expectedTypes) {
      const tmpl = templates.find(t => t.chord === label);
      assert.ok(tmpl, `missing template for ${label}`);

      let normSq = 0;
      for (let i = 0; i < 12; i++) normSq += tmpl.vector[i] * tmpl.vector[i];
      assert.ok(Math.abs(Math.sqrt(normSq) - 1) < 1e-4, `expected L2 norm 1 for ${label}, got ${Math.sqrt(normSq)}`);
    }

    const cMaj = buildOvertoneTemplateVector(0, [0, 4, 7], [1.0, 0.88, 0.78]);
    // Exact pitchMask only includes C (0), E (4), G (7) — NOT synthetic overtone B (11) or D (2)
    assert.equal(cMaj.pitchMask, (1 << 0) | (1 << 4) | (1 << 7));
    // Yet the template vector captures natural 3rd harmonics at B (11) from E and D (2) from G
    assert.ok(cMaj.vector[11] > 0.02, `expected natural B overtone from E, got ${cMaj.vector[11]}`);
    assert.ok(cMaj.vector[2] > 0.02, `expected natural D overtone from G, got ${cMaj.vector[2]}`);
  });

  it('distinguishes plain acoustic C (with natural overtones) from Cmaj7, Cadd9, and Em', () => {
    const recognizer = new TemplateChordRecognizer();
    const templates = buildAllChordTemplates();

    // Plain acoustic guitar C with realistic faint 3rd harmonics at B (11) and D (2)
    const acousticC = [1.0, 0, 0.16, 0, 0.88, 0, 0, 0.9, 0, 0, 0, 0.18];
    assert.equal(recognizer.recognize(acousticC).chord, 'C');

    // Genuine Cmaj7 with real played B (11) fundamental
    const realCmaj7 = [1.0, 0, 0, 0, 0.88, 0, 0, 0.8, 0, 0, 0, 0.85];
    const cTmpl = templates.find(t => t.chord === 'C')!;
    const cmaj7Tmpl = templates.find(t => t.chord === 'Cmaj7')!;
    assert.ok(
      scoreChordTemplateWithPenalty(realCmaj7, cmaj7Tmpl) >
        scoreChordTemplateWithPenalty(realCmaj7, cTmpl) + 0.12,
      'expected out-of-chord penalty to separate real Cmaj7 decisively from C'
    );
    assert.equal(recognizer.recognize(realCmaj7).chord, 'Cmaj7');
  });

  it('recognizes extended acoustic vocabulary (add9, madd9, 7sus4, 6, m6, m9, dim7) and parses suffixes', () => {
    const recognizer = new TemplateChordRecognizer();

    const cases: Array<{ label: string; chroma: number[]; expectedType: string }> = [
      { label: 'Cadd9', chroma: [1, 0, 0.85, 0, 0.86, 0, 0, 0.78, 0, 0, 0, 0], expectedType: 'add9' },
      { label: 'Amadd9', chroma: [0.86, 0, 0, 0, 0.78, 0, 0, 0, 0, 1, 0, 0.85], expectedType: 'madd9' },
      { label: 'G7sus4', chroma: [0.86, 0, 0.78, 0, 0, 0.82, 0, 1, 0, 0, 0, 0], expectedType: '7sus4' },
      { label: 'C6', chroma: [1, 0, 0, 0, 0.86, 0, 0, 0.76, 0, 0.82, 0, 0], expectedType: '6' },
      { label: 'Am6', chroma: [0.86, 0, 0, 0, 0.76, 0, 0.82, 0, 0, 1, 0, 0], expectedType: 'm6' },
      { label: 'Am9', chroma: [0.86, 0, 0, 0, 0.76, 0, 0, 0.82, 0, 1, 0, 0.82], expectedType: 'm9' },
      { label: 'Bdim7', chroma: [0, 0, 0.86, 0, 0, 0.84, 0, 0, 0.82, 0, 0, 1], expectedType: 'dim7' }
    ];

    for (const c of cases) {
      const parsed = parseChordSymbol(c.label);
      assert.equal(parsed.type, c.expectedType, `parseChordSymbol(${c.label}) type mismatch`);
      assert.equal(recognizer.recognize(c.chroma).chord, c.label, `expected ${c.label}`);
    }
  });

  it('decodes acoustic progression G - D/F# - Em7 - Cadd9 - Dsus4 - D with Viterbi', () => {
    const beatSec = 0.5;
    const gMaj = [0, 0, 0.82, 0, 0, 0, 0, 1.0, 0, 0, 0, 0.9]; // G, B, D
    const dMaj = [0, 0, 1.0, 0, 0, 0, 0.9, 0, 0, 0.82, 0, 0]; // D, F#, A
    const eMin7 = [0, 0, 0.86, 0, 1.0, 0, 0, 0.88, 0, 0, 0, 0.78]; // E, G, B, D
    const cAdd9 = [1.0, 0, 0.88, 0, 0.88, 0, 0, 0.8, 0, 0, 0, 0]; // C, D, E, G
    const dSus4 = [0, 0, 1.0, 0, 0, 0, 0, 0.92, 0, 0.82, 0, 0]; // D, G, A

    const plan: Array<{ vec: number[]; bassPc: number; bassName: 'G' | 'F#' | 'E' | 'C' | 'D' }> = [
      ...Array.from({ length: 4 }, () => ({ vec: gMaj, bassPc: 7, bassName: 'G' as const })),
      ...Array.from({ length: 4 }, () => ({ vec: dMaj, bassPc: 6, bassName: 'F#' as const })),
      ...Array.from({ length: 4 }, () => ({ vec: eMin7, bassPc: 4, bassName: 'E' as const })),
      ...Array.from({ length: 4 }, () => ({ vec: cAdd9, bassPc: 0, bassName: 'C' as const })),
      ...Array.from({ length: 4 }, () => ({ vec: dSus4, bassPc: 2, bassName: 'D' as const })),
      ...Array.from({ length: 4 }, () => ({ vec: dMaj, bassPc: 2, bassName: 'D' as const }))
    ];

    const windows: WindowedChroma[] = plan.map((item, idx) => ({
      startTime: idx * beatSec,
      endTime: (idx + 1) * beatSec,
      chroma: item.vec,
      midChroma: item.vec,
      ...(item.bassPc !== undefined && item.bassName
        ? {
            bassEstimate: {
              pitchClass: item.bassPc,
              pitchName: item.bassName,
              confidence: 0.9,
              energyRatio: 0.55,
              band: 'bass' as const
            }
          }
        : {})
    }));

    const decoded = recognizeChordsWithViterbi(windows, {
      keyContext: { key: 'G', scale: 'major', confidence: 0.92 },
      detectedTempo: 120,
      beats: windows.map(w => w.startTime),
      enableSlashChords: true
    });

    assert.deepEqual(
      decoded.map(d => d.chord),
      ['G', 'D/F#', 'Em7', 'Cadd9', 'Dsus4', 'D']
    );
  });
});
