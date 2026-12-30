#!/usr/bin/env node

/**
 * CLI runner for evaluating Cancionero audio analysis predictions against golden JSON annotations.
 *
 * Usage:
 *   node scripts/benchmark-analysis.mjs --dir ./benchmark/golden
 *   node scripts/benchmark-analysis.mjs --golden song.golden.json --pred analysis/song.json
 *
 * Each golden JSON pair may contain:
 *   { id, referenceChords, predictedChords, referenceBeats, predictedBeats,
 *     referenceBpm, predictedBpm, referenceLrcTimes, predictedLrcTimes }
 */

import fs from 'fs';
import path from 'path';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dir' || token === '--golden' || token === '--pred') {
      args[token.slice(2)] = argv[++i];
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    }
  }
  return args;
}

const NOTE_PC = {
  C: 0, 'B#': 0,
  'C#': 1, Db: 1,
  D: 2,
  'D#': 3, Eb: 3,
  E: 4, Fb: 4,
  F: 5, 'E#': 5,
  'F#': 6, Gb: 6,
  G: 7,
  'G#': 8, Ab: 8,
  A: 9,
  'A#': 10, Bb: 10,
  B: 11, Cb: 11
};

function normalizeChordSymbol(raw) {
  const clean = String(raw || '').trim();
  if (!clean || clean === 'N' || clean === 'X' || clean === 'NC' || clean === 'N.C.') {
    return { rootPc: -1, quality: 'none', bassPc: null, isSlash: false };
  }
  const [mainPart, bassPart] = clean.split('/');
  const m = mainPart.match(/^([A-G][#b]?)(.*)$/);
  if (!m) return { rootPc: -1, quality: 'other', bassPc: null, isSlash: false };
  const rootPc = NOTE_PC[m[1]];
  if (rootPc === undefined) return { rootPc: -1, quality: 'other', bassPc: null, isSlash: false };
  const s = m[2].replace(/[:()]/g, '').toLowerCase();
  let quality = 'maj';
  if (s.startsWith('maj7') || s.startsWith('ma7')) quality = 'maj7';
  else if (s.startsWith('min7') || s.startsWith('m7') || s.startsWith('-7')) quality = 'min7';
  else if (s.startsWith('min') || s.startsWith('m') || s.startsWith('-')) quality = 'min';
  else if (s.startsWith('dim') || s.includes('°')) quality = 'dim';
  else if (s.startsWith('aug') || s.includes('+')) quality = 'aug';
  else if (s.startsWith('sus')) quality = 'sus';
  else if (s.includes('7')) quality = 'dom7';

  let bassPc = null;
  if (bassPart) {
    const bm = bassPart.trim().match(/^([A-G][#b]?)/);
    if (bm && NOTE_PC[bm[1]] !== undefined) bassPc = NOTE_PC[bm[1]];
  }
  return { rootPc, quality, bassPc, isSlash: bassPc !== null && bassPc !== rootPc };
}

function qualityMatches(ref, pred) {
  if (ref === pred) return true;
  if (ref === 'maj' && (pred === 'maj7' || pred === 'dom7')) return true;
  if (ref === 'min' && pred === 'min7') return true;
  return false;
}

function evalChords(reference, predicted) {
  const ref = (reference || []).filter((s) => s.endTime > s.startTime).map((s) => ({ ...s, label: normalizeChordSymbol(s.chord) }));
  const pred = (predicted || []).filter((s) => s.endTime > s.startTime).map((s) => ({ ...s, label: normalizeChordSymbol(s.chord) }));
  if (ref.length === 0) return null;
  const bounds = Array.from(new Set([...ref, ...pred].flatMap((s) => [s.startTime, s.endTime]))).sort((a, b) => a - b);
  let total = 0, rootOk = 0, wcsrOk = 0, slashDur = 0, slashFpDur = 0;
  let ri = 0, pi = 0;
  for (let i = 0; i < bounds.length - 1; i++) {
    const dt = bounds[i + 1] - bounds[i];
    if (dt <= 1e-6) continue;
    const mid = 0.5 * (bounds[i] + bounds[i + 1]);
    while (ri < ref.length && ref[ri].endTime <= mid) ri++;
    while (pi < pred.length && pred[pi].endTime <= mid) pi++;
    const r = ri < ref.length && ref[ri].startTime <= mid ? ref[ri] : null;
    if (!r || r.label.rootPc < 0) continue;
    const p = pi < pred.length && pred[pi].startTime <= mid ? pred[pi] : null;
    total += dt;
    if (!p) continue;
    if (p.label.rootPc === r.label.rootPc) {
      rootOk += dt;
      if (qualityMatches(r.label.quality, p.label.quality)) wcsrOk += dt;
    }
    if (p.label.isSlash) {
      slashDur += dt;
      if (!r.label.isSlash || r.label.bassPc !== p.label.bassPc) slashFpDur += dt;
    }
  }
  return {
    rootAccuracy: total > 0 ? rootOk / total : 0,
    wcsr: total > 0 ? wcsrOk / total : 0,
    slashFpRate: slashDur > 0 ? slashFpDur / slashDur : 0
  };
}

function evalBeats(refBeats, predBeats, refBpm, predBpm, tol = 0.07) {
  const ref = [...(refBeats || [])].filter(Number.isFinite).sort((a, b) => a - b);
  const pred = [...(predBeats || [])].filter(Number.isFinite).sort((a, b) => a - b);
  const used = new Set();
  let matched = 0;
  for (const r of ref) {
    let bestJ = -1;
    let bestD = tol + 1e-9;
    for (let j = 0; j < pred.length; j++) {
      if (used.has(j)) continue;
      const d = Math.abs(pred[j] - r);
      if (d <= tol && d < bestD) { bestD = d; bestJ = j; }
    }
    if (bestJ >= 0) { used.add(bestJ); matched++; }
  }
  const p = pred.length ? matched / pred.length : 0;
  const rec = ref.length ? matched / ref.length : 0;
  const f1 = p + rec > 0 ? (2 * p * rec) / (p + rec) : 0;
  const bpmMae = Number.isFinite(refBpm) && Number.isFinite(predBpm) ? Math.abs(predBpm - refBpm) : null;
  return { fMeasure: f1, bpmMae };
}

function evalLrc(refTimes, predTimes) {
  const n = Math.min(refTimes?.length || 0, predTimes?.length || 0);
  if (n === 0) return null;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs(predTimes[i] - refTimes[i]) * 1000;
  return { maeMs: sum / n, pairedLines: n };
}

function pct(v) {
  return v === null || v === undefined ? '—' : `${(v * 100).toFixed(1)}%`;
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log('Uso: node scripts/benchmark-analysis.mjs --dir <carpeta-golden> [--json]');
    console.log('  o: node scripts/benchmark-analysis.mjs --golden <ref.json> --pred <analysis.json> [--json]');
    process.exit(0);
  }

  const pairs = [];
  if (args.golden && args.pred) {
    const golden = JSON.parse(fs.readFileSync(args.golden, 'utf-8'));
    const pred = JSON.parse(fs.readFileSync(args.pred, 'utf-8'));
    pairs.push({
      id: golden.id || path.basename(args.golden, '.json'),
      referenceChords: golden.referenceChords || golden.chords,
      predictedChords: pred.chords,
      referenceBeats: golden.referenceBeats || golden.beats,
      predictedBeats: pred.beats,
      referenceBpm: golden.referenceBpm ?? golden.tempo,
      predictedBpm: pred.tempo,
      referenceLrcTimes: golden.referenceLrcTimes,
      predictedLrcTimes: pred.lrcTimes
    });
  } else {
    const dir = path.resolve(args.dir || 'benchmark/golden');
    if (!fs.existsSync(dir)) {
      console.log(`ℹ️  No se encontró la carpeta de referencia "${dir}".`);
      console.log('   Crea archivos JSON con anotaciones manuales y vuelve a ejecutar:');
      console.log('   node scripts/benchmark-analysis.mjs --dir ./benchmark/golden');
      process.exit(0);
    }
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    for (const file of files) {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8'));
      pairs.push({ id: parsed.id || path.basename(file, '.json'), ...parsed });
    }
  }

  if (pairs.length === 0) {
    console.log('ℹ️  No hay pares de referencia para evaluar.');
    process.exit(0);
  }

  const results = pairs.map((item) => ({
    id: item.id,
    chords: item.referenceChords && item.predictedChords ? evalChords(item.referenceChords, item.predictedChords) : null,
    beats: (item.referenceBeats || Number.isFinite(item.referenceBpm)) ? evalBeats(item.referenceBeats, item.predictedBeats, item.referenceBpm, item.predictedBpm) : null,
    lrc: item.referenceLrcTimes && item.predictedLrcTimes ? evalLrc(item.referenceLrcTimes, item.predictedLrcTimes) : null
  }));

  if (args.json) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  console.log('| Canción | Root Acc | WCSR | Slash FP | Beat F1 | BPM MAE | LRC MAE |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const r of results) {
    console.log(
      `| ${r.id} | ${pct(r.chords?.rootAccuracy)} | ${pct(r.chords?.wcsr)} | ${pct(r.chords?.slashFpRate)} | ${pct(r.beats?.fMeasure)} | ${r.beats?.bpmMae !== null && r.beats?.bpmMae !== undefined ? `${r.beats.bpmMae.toFixed(1)}` : '—'} | ${r.lrc ? `${r.lrc.maeMs.toFixed(0)} ms` : '—'} |`
    );
  }
}

main();
