import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeExternalGuitarResponse,
  validateExternalTranscriberUrl
} from '../src/lib/audio/externalGuitarTranscriber';
import { normalizeExternalGuitarTabResponse } from '../src/lib/music/guitarTabTranscriber';

test('validateExternalTranscriberUrl accepts http/https and blocks unsafe schemes or metadata hosts', () => {
  assert.equal(validateExternalTranscriberUrl('https://fretnet.example.com/'), 'https://fretnet.example.com');
  assert.equal(validateExternalTranscriberUrl('http://localhost:8008'), 'http://localhost:8008');
  assert.equal(validateExternalTranscriberUrl('ftp://example.com'), null);
  assert.equal(validateExternalTranscriberUrl('javascript:alert(1)'), null);
  assert.equal(validateExternalTranscriberUrl('https://user:pass@example.com'), null);
  assert.equal(validateExternalTranscriberUrl('http://169.254.169.254/latest/meta-data'), null);
  assert.equal(validateExternalTranscriberUrl(''), null);
});

test('normalizeExternalGuitarResponse handles FretNet explicit string+fret and YourMT3+ MIDI-only formats', () => {
  // FretNet-style flat notes with explicit string/fret & simultaneous chord cluster
  const fretnetRaw = {
    model: 'fretnet',
    mode: 'arpeggio',
    notes: [
      { onset: 0.0, duration: 0.5, string: 4, fret: 0, midi: 45, chordSymbol: 'Am' },
      { onset: 0.02, duration: 0.5, string: 1, fret: 1, midi: 60 },
      { onset: 0.5, duration: 0.4, string: 2, fret: 2, technique: 'bend' },
      // Invalid string/fret should be dropped cleanly
      { onset: 0.9, duration: 0.2, string: 9, fret: 3 }
    ]
  };
  const fn = normalizeExternalGuitarResponse(fretnetRaw);
  assert.equal(fn.model, 'fretnet');
  assert.equal(fn.hasExplicitFretboard, true);
  assert.equal(fn.steps.length, 2);
  assert.equal(fn.steps[0].notes.length, 2);
  assert.equal(fn.steps[0].chordSymbol, 'Am');
  assert.equal(fn.steps[1].notes[0].ornament, 'b');

  // YourMT3+-style MIDI-only notes filtering non-guitar instruments
  const mt3Raw = {
    model: 'yourmt3',
    notes: [
      { timeSec: 0.1, durationSec: 0.3, midi: 40, instrument: 'drums' },
      { timeSec: 0.2, durationSec: 0.4, midi: 57, instrument: 'acoustic_guitar' },
      { timeSec: 0.21, durationSec: 0.4, midi: 60, instrument: 'acoustic_guitar' },
      { timeSec: 0.22, durationSec: 0.4, midi: 64, instrument: 'acoustic_guitar' }
    ]
  };
  const mt3 = normalizeExternalGuitarResponse(mt3Raw);
  assert.equal(mt3.model, 'yourmt3');
  assert.equal(mt3.hasExplicitFretboard, false);
  assert.equal(mt3.steps.length, 1);
  assert.equal(mt3.steps[0].notes.length, 3);
});

test('normalizeExternalGuitarTabResponse preserves FretNet coordinates and solves fingerings for YourMT3+', () => {
  const fretnetTab = normalizeExternalGuitarTabResponse(
    {
      model: 'fretnet',
      mode: 'solo',
      steps: [
        {
          timeSec: 0,
          durationSec: 0.5,
          notes: [{ stringIndex: 1, fret: 8, ornament: '~' }]
        },
        {
          timeSec: 0.5,
          durationSec: 0.5,
          notes: [{ stringIndex: 1, fret: 10, linkToNext: '/' }]
        }
      ]
    },
    {
      model: 'fretnet',
      mode: 'solo',
      sourceKind: 'stem',
      tuning: 'Estándar (EADGBE)',
      tempo: 110,
      timeSignature: '4/4'
    }
  );
  assert.equal(fretnetTab.engine, 'external_fretnet');
  assert.equal(fretnetTab.events.length, 2);
  assert.equal(fretnetTab.events[0].stringNotes[0].stringIndex, 1);
  assert.equal(fretnetTab.events[0].stringNotes[0].fret, 8);
  assert.equal(fretnetTab.events[0].stringNotes[0].ornament, '~');
  assert.ok(fretnetTab.compactSnippet.includes('B:'));

  const mt3Tab = normalizeExternalGuitarTabResponse(
    {
      model: 'yourmt3',
      mode: 'arpeggio',
      notes: [
        { timeSec: 0, durationSec: 0.5, midi: 45 }, // A2
        { timeSec: 0.01, durationSec: 0.5, midi: 52 }, // E3
        { timeSec: 0.02, durationSec: 0.5, midi: 57 }, // A3
        { timeSec: 0.02, durationSec: 0.5, midi: 60 } // C4
      ]
    },
    {
      model: 'yourmt3',
      mode: 'arpeggio',
      sourceKind: 'stem',
      tuning: 'Estándar (EADGBE)',
      tempo: 96,
      timeSignature: '4/4'
    }
  );
  assert.equal(mt3Tab.engine, 'external_fretnet');
  assert.equal(mt3Tab.events.length, 1);
  assert.equal(mt3Tab.events[0].stringNotes.length, 4);
  const strings = new Set(mt3Tab.events[0].stringNotes.map((n) => n.stringIndex));
  assert.equal(strings.size, 4, 'All 4 chord notes must map onto distinct guitar strings');
});
