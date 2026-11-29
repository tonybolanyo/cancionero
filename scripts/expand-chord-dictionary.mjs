#!/usr/bin/env node

/**
 * Generador y validador del diccionario de acordes de guitarra (afinación estándar EADGBE).
 * Garantiza:
 *  - Afinación estándar real: E2(40), A2(45), D3(50), G3(55), B3(59), E4(64)
 *  - Cobertura estricta de la raíz y las notas esenciales de cada fórmula
 *  - Jugabilidad física verificada (máx. 4 dedos, span <= 3 trastes, cejillas válidas)
 *  - baseFret >= 1 consistente con un diagrama estándar de 4 trastes
 *  - Posiciones canónicas abiertas/cejilla en primer lugar + voicings CAGED en el mástil
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const chordDictionaryPath = path.join(__dirname, '../data/chord-dictionary.json');

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
// E2=40 (4), A2=45 (9), D3=50 (2), G3=55 (7), B3=59 (11), E4=64 (4)
const STANDARD_OPEN_MIDI = [40, 45, 50, 55, 59, 64];

const CHORD_FORMULAS = {
  // === Tríadas básicas ===
  '': { intervals: [0, 4, 7], required: [0, 4, 7], name: 'Mayor', category: 'triads', minStrings: 4 },
  'm': { intervals: [0, 3, 7], required: [0, 3, 7], name: 'Menor', category: 'triads', minStrings: 4 },
  'dim': { intervals: [0, 3, 6], required: [0, 3, 6], name: 'Disminuido', category: 'triads', minStrings: 3 },
  'aug': { intervals: [0, 4, 8], required: [0, 4, 8], name: 'Aumentado', category: 'triads', minStrings: 4 },

  // === Power chord ===
  '5': { intervals: [0, 7], required: [0, 7], name: 'Power Chord', category: 'power', minStrings: 2, maxStrings: 4 },

  // === Sus chords ===
  'sus2': { intervals: [0, 2, 7], required: [0, 2, 7], name: 'Sus2', category: 'sus', minStrings: 4 },
  'sus4': { intervals: [0, 5, 7], required: [0, 5, 7], name: 'Sus4', category: 'sus', minStrings: 4 },

  // === Séptimas ===
  '7': { intervals: [0, 4, 7, 10], required: [0, 4, 10], name: 'Séptima Dominante', category: 'seventh', minStrings: 4 },
  'maj7': { intervals: [0, 4, 7, 11], required: [0, 4, 11], name: 'Séptima Mayor', category: 'seventh', minStrings: 4 },
  'm7': { intervals: [0, 3, 7, 10], required: [0, 3, 10], name: 'Menor Séptima', category: 'seventh', minStrings: 4 },
  'm7b5': { intervals: [0, 3, 6, 10], required: [0, 3, 6, 10], name: 'Semidisminuido', category: 'seventh', minStrings: 4 },
  'dim7': { intervals: [0, 3, 6, 9], required: [0, 3, 6, 9], name: 'Disminuido Séptima', category: 'seventh', minStrings: 4 },
  'minmaj7': { intervals: [0, 3, 7, 11], required: [0, 3, 11], name: 'Menor Mayor Séptima', category: 'seventh', minStrings: 4 },

  // === Sextas ===
  '6': { intervals: [0, 4, 7, 9], required: [0, 4, 9], name: 'Sexta Mayor', category: 'sixth', minStrings: 4 },
  'm6': { intervals: [0, 3, 7, 9], required: [0, 3, 9], name: 'Menor Sexta', category: 'sixth', minStrings: 4 },
  '6/9': { intervals: [0, 4, 7, 9, 2], required: [0, 4, 9, 2], name: 'Sexta Novena', category: 'sixth', minStrings: 4 },
  'm6/9': { intervals: [0, 3, 7, 9, 2], required: [0, 3, 9, 2], name: 'Menor Sexta Novena', category: 'sixth', minStrings: 4 },

  // === Add chords ===
  'add9': { intervals: [0, 4, 7, 2], required: [0, 4, 2], name: 'Add9', category: 'add', minStrings: 4 },
  'add11': { intervals: [0, 4, 7, 5], required: [0, 4, 5], name: 'Add11', category: 'add', minStrings: 4 },
  'madd9': { intervals: [0, 3, 7, 2], required: [0, 3, 2], name: 'Menor Add9', category: 'add', minStrings: 4 },

  // === Extendidos ===
  '9': { intervals: [0, 4, 7, 10, 2], required: [0, 4, 10, 2], name: 'Novena', category: 'extended', minStrings: 4 },
  '7/9': { intervals: [0, 4, 7, 10, 2], required: [0, 4, 10, 2], name: 'Séptima / Novena', category: 'extended', minStrings: 4 },
  'maj9': { intervals: [0, 4, 7, 11, 2], required: [0, 4, 11, 2], name: 'Novena Mayor', category: 'extended', minStrings: 4 },
  'm9': { intervals: [0, 3, 7, 10, 2], required: [0, 3, 10, 2], name: 'Novena Menor', category: 'extended', minStrings: 4 },
  '13': { intervals: [0, 4, 7, 10, 2, 9], required: [0, 4, 10, 9], name: 'Treceava', category: 'extended', minStrings: 4 },
  'maj13': { intervals: [0, 4, 7, 11, 2, 9], required: [0, 4, 11, 9], name: 'Treceava Mayor', category: 'extended', minStrings: 4 },
  'm13': { intervals: [0, 3, 7, 10, 2, 9], required: [0, 3, 10, 9], name: 'Treceava Menor', category: 'extended', minStrings: 4 },
  '7sus4': { intervals: [0, 5, 7, 10], required: [0, 5, 10], name: 'Séptima Sus4', category: 'sus', minStrings: 4 },
  '9sus4': { intervals: [0, 5, 7, 10, 2], required: [0, 5, 10, 2], name: 'Novena Sus4', category: 'sus', minStrings: 4 },

  // === Alterados y Lidio ===
  '7#5': { intervals: [0, 4, 8, 10], required: [0, 4, 8, 10], name: 'Séptima #5', category: 'altered', minStrings: 4 },
  '7b5': { intervals: [0, 4, 6, 10], required: [0, 4, 6, 10], name: 'Séptima b5', category: 'altered', minStrings: 4 },
  '7#9': { intervals: [0, 4, 7, 10, 3], required: [0, 4, 10, 3], name: 'Séptima #9', category: 'altered', minStrings: 4 },
  '7b9': { intervals: [0, 4, 7, 10, 1], required: [0, 4, 10, 1], name: 'Séptima b9', category: 'altered', minStrings: 4 },
  '7#11': { intervals: [0, 4, 7, 10, 6], required: [0, 4, 10, 6], name: 'Séptima #11', category: 'altered', minStrings: 4 },
  '9#11': { intervals: [0, 4, 7, 10, 2, 6], required: [0, 4, 10, 2, 6], name: 'Novena #11', category: 'altered', minStrings: 5 },
  'maj7#11': { intervals: [0, 4, 7, 11, 6], required: [0, 4, 11, 6], name: 'Mayor 7 #11', category: 'altered', minStrings: 4 },
  'maj7#5': { intervals: [0, 4, 8, 11], required: [0, 4, 8, 11], name: 'Mayor 7 #5', category: 'altered', minStrings: 4 },
  '7alt': {
    intervals: [0, 4, 10, 1, 3, 6, 8],
    required: [0, 4, 10],
    anyRequired: [1, 3, 6, 8],
    name: 'Séptima Alterada',
    category: 'altered',
    minStrings: 4
  }
};

/**
 * Formas canónicas curadas para los acordes más habituales en posición abierta o cejilla clásica.
 */
const CURATED_SHAPES = {
  'C': [{ frets: [-1, 3, 2, 0, 1, 0], label: 'Abierta' }, { frets: [-1, 3, 5, 5, 5, 3], label: 'Cejilla traste 3' }],
  'Cm': [{ frets: [-1, 3, 5, 5, 4, 3], label: 'Cejilla traste 3' }],
  'C7': [{ frets: [-1, 3, 2, 3, 1, 0], label: 'Abierta' }],
  'Cmaj7': [{ frets: [-1, 3, 2, 0, 0, 0], label: 'Abierta' }],
  'Cadd9': [{ frets: [-1, 3, 2, 0, 3, 0], label: 'Abierta' }],
  'Csus4': [{ frets: [-1, 3, 3, 0, 1, 1], label: 'Abierta (cejilla parcial)' }],
  'D': [{ frets: [-1, -1, 0, 2, 3, 2], label: 'Abierta' }],
  'Dm': [{ frets: [-1, -1, 0, 2, 3, 1], label: 'Abierta' }],
  'D7': [{ frets: [-1, -1, 0, 2, 1, 2], label: 'Abierta' }],
  'Dmaj7': [{ frets: [-1, -1, 0, 2, 2, 2], label: 'Abierta' }],
  'Dm7': [{ frets: [-1, -1, 0, 2, 1, 1], label: 'Abierta' }],
  'Dsus2': [{ frets: [-1, -1, 0, 2, 3, 0], label: 'Abierta' }],
  'Dsus4': [{ frets: [-1, -1, 0, 2, 3, 3], label: 'Abierta' }],
  'E': [{ frets: [0, 2, 2, 1, 0, 0], label: 'Abierta' }],
  'Em': [{ frets: [0, 2, 2, 0, 0, 0], label: 'Abierta' }],
  'E7': [{ frets: [0, 2, 0, 1, 0, 0], label: 'Abierta' }],
  'Em7': [{ frets: [0, 2, 2, 0, 3, 0], label: 'Abierta' }],
  'Emaj7': [{ frets: [0, 2, 1, 1, 0, 0], label: 'Abierta' }],
  'F': [{ frets: [1, 3, 3, 2, 1, 1], label: 'Cejilla traste 1' }],
  'Fm': [{ frets: [1, 3, 3, 1, 1, 1], label: 'Cejilla traste 1' }],
  'F7': [{ frets: [1, 3, 1, 2, 1, 1], label: 'Cejilla traste 1' }],
  'Fmaj7': [{ frets: [-1, -1, 3, 2, 1, 0], label: 'Abierta' }],
  'F#': [{ frets: [2, 4, 4, 3, 2, 2], label: 'Cejilla traste 2' }],
  'F#m': [{ frets: [2, 4, 4, 2, 2, 2], label: 'Cejilla traste 2' }],
  'F#7': [{ frets: [2, 4, 2, 3, 2, 2], label: 'Cejilla traste 2' }],
  'F#m7': [{ frets: [2, 4, 2, 2, 2, 2], label: 'Cejilla traste 2' }],
  'G': [{ frets: [3, 2, 0, 0, 0, 3], label: 'Abierta' }],
  'Gm': [{ frets: [3, 5, 5, 3, 3, 3], label: 'Cejilla traste 3' }],
  'G7': [{ frets: [3, 2, 0, 0, 0, 1], label: 'Abierta' }],
  'Gmaj7': [{ frets: [3, 2, 0, 0, 0, 2], label: 'Abierta' }],
  'Gm7': [{ frets: [3, 5, 3, 3, 3, 3], label: 'Cejilla traste 3' }],
  'G#': [{ frets: [4, 6, 6, 5, 4, 4], label: 'Cejilla traste 4' }],
  'G#m': [{ frets: [4, 6, 6, 4, 4, 4], label: 'Cejilla traste 4' }],
  'A': [{ frets: [-1, 0, 2, 2, 2, 0], label: 'Abierta' }],
  'Am': [{ frets: [-1, 0, 2, 2, 1, 0], label: 'Abierta' }],
  'A7': [{ frets: [-1, 0, 2, 0, 2, 0], label: 'Abierta' }],
  'Am7': [{ frets: [-1, 0, 2, 0, 1, 0], label: 'Abierta' }],
  'Amaj7': [{ frets: [-1, 0, 2, 1, 2, 0], label: 'Abierta' }],
  'Asus2': [{ frets: [-1, 0, 2, 2, 0, 0], label: 'Abierta' }],
  'Asus4': [{ frets: [-1, 0, 2, 2, 3, 0], label: 'Abierta' }],
  'A#': [{ frets: [-1, 1, 3, 3, 3, 1], label: 'Cejilla traste 1' }],
  'A#m': [{ frets: [-1, 1, 3, 3, 2, 1], label: 'Cejilla traste 1' }],
  'B': [{ frets: [-1, 2, 4, 4, 4, 2], label: 'Cejilla traste 2' }],
  'Bm': [{ frets: [-1, 2, 4, 4, 3, 2], label: 'Cejilla traste 2' }],
  'B7': [{ frets: [-1, 2, 1, 2, 0, 2], label: 'Abierta' }],
  'Bm7': [{ frets: [-1, 2, 4, 2, 3, 2], label: 'Cejilla traste 2' }],
  'Bm7b5': [{ frets: [-1, 2, 3, 2, 3, -1], label: 'Semidisminuido' }],
  'C#m': [{ frets: [-1, 4, 6, 6, 5, 4], label: 'Cejilla traste 4' }],
  'D#': [{ frets: [-1, -1, 1, 3, 4, 3], label: 'Forma D (traste 1)' }]
};

function evaluatePlayability(frets) {
  const numStrings = frets.length;
  const pos = frets.filter(f => f > 0);
  if (pos.length === 0) {
    return { playable: true, fingersNeeded: 0, barre: null };
  }

  const minF = Math.min(...pos);
  const maxF = Math.max(...pos);
  if (maxF - minF > 3) {
    return { playable: false, fingersNeeded: 99, barre: null };
  }

  // If open strings are present, all fretted notes must fit within frets 1..4 so baseFret=1 holds
  if (frets.some(f => f === 0) && maxF > 4) {
    return { playable: false, fingersNeeded: 99, barre: null };
  }

  const minIndices = [];
  for (let s = 0; s < numStrings; s++) {
    if (frets[s] === minF) minIndices.push(s);
  }
  const firstMin = minIndices[0];
  const lastMin = minIndices[minIndices.length - 1];
  const hasOpenAboveOrInBarre = frets.slice(firstMin).some(f => f === 0);
  const hasMuteInsideBarre = frets.slice(firstMin, lastMin + 1).some(f => f === -1);
  const canBarreAtMin = minIndices.length >= 2 && !hasOpenAboveOrInBarre && !hasMuteInsideBarre;

  if (pos.length <= 4) {
    // Only mark barre when it spans 4+ strings cleanly (e.g. partial 4-string barre)
    const shouldShowBarre = canBarreAtMin && lastMin - firstMin >= 3;
    if (shouldShowBarre && frets.slice(0, firstMin).some(f => f > 0)) {
      return { playable: false, fingersNeeded: 99, barre: null };
    }
    const fingersNeeded = shouldShowBarre ? 1 + pos.filter(f => f > minF).length : pos.length;
    if (fingersNeeded > 4) return { playable: false, fingersNeeded, barre: null };
    return {
      playable: true,
      fingersNeeded,
      barre: shouldShowBarre ? minF : null
    };
  }

  if (!canBarreAtMin) {
    return { playable: false, fingersNeeded: 99, barre: null };
  }

  // Never allow fretted notes on lower-pitched strings above a barre
  if (frets.slice(0, firstMin).some(f => f > 0)) {
    return { playable: false, fingersNeeded: 99, barre: null };
  }

  const fingersAboveMin = pos.filter(f => f > minF).length;
  const totalFingers = 1 + fingersAboveMin;
  if (totalFingers > 4) {
    return { playable: false, fingersNeeded: totalFingers, barre: null };
  }

  return {
    playable: true,
    fingersNeeded: totalFingers,
    barre: minF
  };
}

function computeBaseFret(frets) {
  const pos = frets.filter(f => f > 0);
  if (pos.length === 0) return 1;
  const minF = Math.min(...pos);
  const maxF = Math.max(...pos);
  return maxF <= 4 ? 1 : minF;
}

function validateAndScoreVoicing(frets, rootPc, formulaSpec, requireRootBass = true) {
  const play = evaluatePlayability(frets);
  if (!play.playable) return null;

  const targetPcs = new Set(formulaSpec.intervals.map(iv => (rootPc + iv) % 12));
  const requiredPcs = formulaSpec.required.map(iv => (rootPc + iv) % 12);
  const anyRequiredPcs = formulaSpec.anyRequired
    ? formulaSpec.anyRequired.map(iv => (rootPc + iv) % 12)
    : null;

  const soundedStrings = [];
  const soundedMidi = [];
  for (let s = 0; s < 6; s++) {
    if (frets[s] >= 0) {
      soundedStrings.push(s);
      soundedMidi.push(STANDARD_OPEN_MIDI[s] + frets[s]);
    }
  }

  const minStrings = formulaSpec.minStrings ?? 4;
  const maxStrings = formulaSpec.maxStrings ?? 6;
  if (soundedStrings.length < minStrings || soundedStrings.length > maxStrings) return null;

  const firstSounded = soundedStrings[0];
  const lastSounded = soundedStrings[soundedStrings.length - 1];
  const firstMidi = soundedMidi[0];
  const lowestMidi = Math.min(...soundedMidi);
  if (firstMidi > lowestMidi) return null;

  const lowestPc = lowestMidi % 12;
  if (requireRootBass && lowestPc !== rootPc) return null;

  // Disallow awkward reverse stretches where a bass string is >=2 frets higher than an upper fretted string without barre
  const positiveFrets = frets.filter(f => f > 0);
  const minPositiveFret = positiveFrets.length > 0 ? Math.min(...positiveFrets) : 0;
  if (play.barre === null && frets[firstSounded] > minPositiveFret + 1 && positiveFrets.length >= 4) {
    // Allow classic C-shape/G-shape only when bass is at maxFret and adjacent strings step down smoothly (e.g. C=[-1,3,2,0,1,0], G=[3,2,0,0,0,3])
    const hasInteriorMutedGap = frets.slice(firstSounded + 1, lastSounded).some(f => f === -1);
    if (hasInteriorMutedGap || frets[firstSounded] - minPositiveFret >= 3) {
      return null;
    }
  }

  // Allow at most 1 muted string at s=1 when s=0 is sounded; no other interior mutes
  let interiorMutes = 0;
  for (let s = firstSounded + 1; s < lastSounded; s++) {
    if (frets[s] === -1) {
      if (s === 1 && firstSounded === 0 && interiorMutes === 0) {
        interiorMutes++;
      } else {
        return null;
      }
    }
  }

  // Avoid muting top 2 treble strings unless it's a power chord or compact low-register grip
  const trailingMutes = 5 - lastSounded;
  if (formulaSpec.category !== 'power' && trailingMutes > 1) return null;

  // Disallow harsh minor-2nd / unison rubs between any two adjacent sounded strings
  for (let i = 0; i < soundedMidi.length - 1; i++) {
    const gap = soundedMidi[i + 1] - soundedMidi[i];
    if (gap <= 1) return null;
  }

  const coveredPcs = new Set();
  for (const midi of soundedMidi) {
    const pc = midi % 12;
    if (!targetPcs.has(pc)) return null;
    coveredPcs.add(pc);
  }

  for (const reqPc of requiredPcs) {
    if (!coveredPcs.has(reqPc)) return null;
  }
  if (anyRequiredPcs && !anyRequiredPcs.some(pc => coveredPcs.has(pc))) {
    return null;
  }

  // Low-end interval clarity: penalize major 2nd on lowest two strings
  if (frets[0] >= 0 && frets[1] >= 0) {
    const lowGap = (STANDARD_OPEN_MIDI[1] + frets[1]) - (STANDARD_OPEN_MIDI[0] + frets[0]);
    if (lowGap <= 1) return null;
  }

  const pos = frets.filter(f => f > 0);
  const minF = pos.length > 0 ? Math.min(...pos) : 0;
  const maxF = pos.length > 0 ? Math.max(...pos) : 0;
  const openCount = frets.filter(f => f === 0).length;

  let score = 0;
  score += coveredPcs.size * 24;
  score += soundedStrings.length * 7;
  score += openCount * 5;
  score -= interiorMutes * 10;
  score -= trailingMutes * 8;
  score -= (maxF - minF) * 1.5;
  score -= play.fingersNeeded * 1.4;
  if (play.barre !== null) score -= 2.5;
  if (lowestPc === rootPc) score += 25;
  // Slight bonus when top note isn't overly doubled at bottom
  if (frets[0] >= 0 && frets[1] >= 0) {
    const lowGap = (STANDARD_OPEN_MIDI[1] + frets[1]) - (STANDARD_OPEN_MIDI[0] + frets[0]);
    if (lowGap === 2) score -= 6;
    if (lowGap >= 5) score += 4;
  }

  const baseFret = computeBaseFret(frets);
  return {
    frets: [...frets],
    baseFret,
    barre: play.barre,
    firstSounded,
    minF,
    score
  };
}

function searchAllCandidates(rootPc, formulaSpec, requireRootBass = true) {
  const targetPcs = new Set(formulaSpec.intervals.map(iv => (rootPc + iv) % 12));
  const minStrings = formulaSpec.minStrings ?? 4;
  const maxStrings = formulaSpec.maxStrings ?? 6;
  const seen = new Set();
  const candidates = [];

  const searchWindow = (minPos, maxPos) => {
    const frets = new Array(6).fill(-1);

    const backtrack = (s, hasSounded, minFSoFar, maxFSoFar, interiorMutes, soundedCount) => {
      if (s === 6) {
        if (!hasSounded || soundedCount < minStrings || soundedCount > maxStrings) return;
        const key = frets.join(',');
        if (seen.has(key)) return;
        seen.add(key);
        const evaluated = validateAndScoreVoicing(frets, rootPc, formulaSpec, requireRootBass);
        if (evaluated) candidates.push(evaluated);
        return;
      }

      const openPc = STANDARD_OPEN_MIDI[s] % 12;
      const tryFrets = [];
      if (minPos === 0) tryFrets.push(0);
      const startF = minPos === 0 ? 1 : minPos;
      for (let f = startF; f <= maxPos; f++) tryFrets.push(f);

      for (const f of tryFrets) {
        const pc = (openPc + f) % 12;
        if (!targetPcs.has(pc)) continue;
        if (!hasSounded && requireRootBass && pc !== rootPc) continue;

        const nextMinF = f > 0 ? Math.min(minFSoFar, f) : minFSoFar;
        const nextMaxF = f > 0 ? Math.max(maxFSoFar, f) : maxFSoFar;
        if (nextMaxF > 0 && nextMinF < 99 && nextMaxF - nextMinF > 3) continue;

        frets[s] = f;
        backtrack(s + 1, true, nextMinF, nextMaxF, interiorMutes, soundedCount + 1);
        frets[s] = -1;
      }

      const canMuteLeading = !hasSounded && (5 - s) >= minStrings;
      const canMuteInteriorA = hasSounded && s === 1 && interiorMutes === 0;
      const canMuteTrailing = hasSounded && (s === 5 || (formulaSpec.category === 'power' && soundedCount >= minStrings));
      if (canMuteLeading || canMuteInteriorA || canMuteTrailing) {
        frets[s] = -1;
        backtrack(
          s + 1,
          hasSounded,
          minFSoFar,
          maxFSoFar,
          hasSounded && s < 5 ? interiorMutes + 1 : interiorMutes,
          soundedCount
        );
      }
    };

    backtrack(0, false, 99, 0, 0, 0);
  };

  searchWindow(0, 4);
  for (let start = 1; start <= 11; start++) {
    searchWindow(start, start + 3);
  }

  return candidates;
}

function calculateDifficulty(frets, barre, baseFret) {
  const active = frets.filter(f => f > 0);
  const maxFret = active.length > 0 ? Math.max(...active) : 0;
  const hasOpen = frets.some(f => f === 0);

  if (barre !== null) {
    if (baseFret >= 6 || maxFret >= 9) return 'hard';
    return 'medium';
  }
  if (hasOpen && maxFret <= 4 && active.length <= 4) {
    return 'easy';
  }
  if (baseFret >= 7 || active.length >= 5) {
    return 'hard';
  }
  return baseFret <= 3 && active.length <= 3 ? 'easy' : 'medium';
}

function generateDescription(positionObj, formulaSpec) {
  const parts = [];
  const hasOpen = positionObj.frets.some(f => f === 0);
  if (positionObj.baseFret === 1 && hasOpen) {
    parts.push('Posición abierta');
  } else {
    parts.push(`Traste ${positionObj.baseFret}`);
  }
  if (positionObj.barre !== null) {
    parts.push(`con cejilla en traste ${positionObj.barre}`);
  }
  const bassString = 6 - positionObj.firstSounded;
  parts.push(`· bajo en ${bassString}ª cuerda (${formulaSpec.name})`);
  return parts.join(' ');
}

function selectDiversePositions(chordName, rootPc, formulaSpec) {
  const selected = [];
  const seenKeys = new Set();

  // 1. Curated canonical voicings first
  const curated = CURATED_SHAPES[chordName] || [];
  for (const item of curated) {
    const res = validateAndScoreVoicing(item.frets, rootPc, formulaSpec, true);
    if (res) {
      const key = res.frets.join(',');
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        selected.push({ ...res, customLabel: item.label });
      }
    }
  }

  // 2. Search all valid root-in-bass voicings across the neck
  let all = searchAllCandidates(rootPc, formulaSpec, true);
  if (all.length < 2) {
    const inv = searchAllCandidates(rootPc, formulaSpec, false);
    all = [...all, ...inv];
  }

  // Bucket candidates into distinct neck zones & bass strings so positions offer real variety
  const zones = [
    { name: 'low', minB: 1, maxB: 2 },
    { name: 'lowMid', minB: 3, maxB: 5 },
    { name: 'midHigh', minB: 5, maxB: 8 },
    { name: 'high', minB: 7, maxB: 12 }
  ];

  const isRootBass = (cand) => (STANDARD_OPEN_MIDI[cand.firstSounded] + cand.frets[cand.firstSounded]) % 12 === rootPc;

  // Prefer root-in-bass + open/low voicing as Position 1 if no curated open voicing exists
  const sortedGlobal = [...all].sort((a, b) => {
    const rootDiff = (isRootBass(b) ? 1 : 0) - (isRootBass(a) ? 1 : 0);
    if (rootDiff !== 0) return rootDiff;
    const openBonusA = a.baseFret === 1 && a.frets.some(f => f === 0) ? 18 : 0;
    const openBonusB = b.baseFret === 1 && b.frets.some(f => f === 0) ? 18 : 0;
    return (b.score + openBonusB - b.baseFret * 2.2) - (a.score + openBonusA - a.baseFret * 2.2);
  });

  const isTooSimilar = (cand) => {
    return selected.some(existing => {
      if (existing.frets.join(',') === cand.frets.join(',')) return true;
      // Same base fret AND same bass string is usually just a minor doubling variation
      if (Math.abs(existing.baseFret - cand.baseFret) <= 1 && existing.firstSounded === cand.firstSounded) {
        return true;
      }
      return false;
    });
  };

  if (selected.length === 0 && sortedGlobal.length > 0) {
    selected.push(sortedGlobal[0]);
    seenKeys.add(sortedGlobal[0].frets.join(','));
  }

  // Pick one strong candidate from different zones/bass strings (prefer root-in-bass)
  for (const zone of zones) {
    if (selected.length >= 4) break;
    const zoneMatches = all
      .filter(c => c.baseFret >= zone.minB && c.baseFret <= zone.maxB && !seenKeys.has(c.frets.join(',')))
      .sort((a, b) => {
        const rootDiff = (isRootBass(b) ? 1 : 0) - (isRootBass(a) ? 1 : 0);
        if (rootDiff !== 0) return rootDiff;
        return b.score - a.score;
      });
    const pick = zoneMatches.find(c => !isTooSimilar(c));
    if (pick) {
      selected.push(pick);
      seenKeys.add(pick.frets.join(','));
    }
  }

  // Fill up to 4 positions with highest-scoring distinct voicings
  for (const cand of sortedGlobal) {
    if (selected.length >= 4) break;
    const key = cand.frets.join(',');
    if (!seenKeys.has(key) && !isTooSimilar(cand)) {
      selected.push(cand);
      seenKeys.add(key);
    }
  }

  // Sort non-curated positions cleanly: root-in-bass first, then by baseFret
  const firstCurated = curated.length > 0 ? selected.slice(0, 1) : [];
  const rest = (curated.length > 0 ? selected.slice(1) : selected).sort((a, b) => {
    const rootDiff = (isRootBass(b) ? 1 : 0) - (isRootBass(a) ? 1 : 0);
    if (rootDiff !== 0) return rootDiff;
    return a.baseFret - b.baseFret;
  });
  const ordered = [...firstCurated, ...rest];

  return ordered.map((pos, idx) => {
    const hasOpen = pos.frets.some(f => f === 0);
    const difficulty = calculateDifficulty(pos.frets, pos.barre, pos.baseFret);
    const posLabel =
      pos.customLabel ||
      (pos.baseFret === 1 && hasOpen ? 'Abierta' : `Traste ${pos.baseFret}`);
    return {
      name: `Posición ${idx + 1} (${posLabel})`,
      frets: pos.frets,
      baseFret: pos.baseFret,
      barre: pos.barre,
      difficulty,
      description: generateDescription(pos, formulaSpec)
    };
  });
}

function main() {
  console.log('🎸 Generando y validando diccionario de acordes (EADGBE)...\n');

  const allChords = {};
  let totalChords = 0;
  let totalPositions = 0;
  const categoryStats = {};
  const warnings = [];

  for (let rootPc = 0; rootPc < NOTES.length; rootPc++) {
    const rootNote = NOTES[rootPc];
    for (const [suffix, formulaSpec] of Object.entries(CHORD_FORMULAS)) {
      const chordName = `${rootNote}${suffix}`;
      const positions = selectDiversePositions(chordName, rootPc, formulaSpec);

      if (positions.length === 0) {
        warnings.push(`Sin posiciones válidas para ${chordName}`);
        continue;
      }

      allChords[chordName] = { positions };
      totalChords++;
      totalPositions += positions.length;
      categoryStats[formulaSpec.category] = (categoryStats[formulaSpec.category] || 0) + 1;
    }
  }

  const finalChords = {};
  for (const chordName of Object.keys(allChords).sort()) {
    finalChords[chordName] = allChords[chordName];
  }

  const dictionary = {
    chords: finalChords,
    metadata: {
      version: '3.1.0',
      lastUpdated: new Date().toISOString().split('T')[0],
      instrument: 'guitar',
      tuning: 'standard',
      description: 'Diccionario verificado de acordes para guitarra (EADGBE) con múltiples posiciones tocables',
      totalChords,
      totalPositions,
      generated: true,
      generationDate: new Date().toISOString(),
      categories: Object.keys(CHORD_FORMULAS).length
    }
  };

  fs.writeFileSync(chordDictionaryPath, JSON.stringify(dictionary, null, 2), 'utf8');

  console.log(`✅ Diccionario guardado: ${chordDictionaryPath}`);
  console.log(`   • Total de acordes: ${totalChords}`);
  console.log(`   • Total de posiciones: ${totalPositions}`);
  console.log(`   • Promedio posiciones/acorde: ${(totalPositions / totalChords).toFixed(2)}`);
  console.log('📈 Acordes por Categoría:', categoryStats);
  if (warnings.length > 0) {
    console.warn('⚠️ Advertencias:', warnings);
    process.exitCode = 1;
  }
}

main();
