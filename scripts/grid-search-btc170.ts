#!/usr/bin/env tsx

/**
 * Multi-song CLI grid search for BTC-170 functional Viterbi hyperparameters
 * (`switchPenalty`, `transitionWeight`, `minChordProbability`) over a folder
 * of golden JSON files (`./benchmark/golden`).
 *
 * Usage:
 *   npx tsx scripts/grid-search-btc170.ts --dir ./benchmark/golden
 *   npx tsx scripts/grid-search-btc170.ts --dir ./benchmark/golden \
 *     --switch 0.25,0.38,0.55,0.70 --trans 0.35,0.55,0.75 --min-prob 0.08,0.12,0.18 \
 *     --beam 8 --top 10 --out ./benchmark/calibracion-audio.json
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  decodeNeuralProbsWithFunctionalViterbi,
  type NeuralChordFrameProb
} from '../src/lib/audio/neuralChordAdapter';
import { evaluateChordAlignment } from '../src/lib/audio/benchmarkMetrics';
import {
  DEFAULT_CALIBRATION_PROFILE,
  buildCalibrationCodeSnippet,
  sanitizeCalibrationProfile,
  type Btc170CalibrationParams
} from '../src/lib/audio/calibrationConfig';
import type { FunctionalKeyContext } from '../src/lib/music/functionalTransitions';

interface CliArgs {
  dir: string;
  switchPenalties: number[];
  transitionWeights: number[];
  minChordProbabilities: number[];
  beamWidth: number;
  top: number;
  json: boolean;
  outPath?: string;
  help: boolean;
}

interface GridSongFile {
  id: string;
  referenceChords: Array<{ startTime: number; endTime: number; chord: string }>;
  beats: number[];
  durationSeconds?: number;
  keyContext: FunctionalKeyContext | null;
  vocabulary: string[];
  frames: NeuralChordFrameProb[];
}

interface AggregatedCandidate {
  params: Btc170CalibrationParams;
  avgRootAccuracy: number;
  avgWcsr: number;
  avgSlashFpRate: number;
  score: number;
  songsEvaluated: number;
}

function parseNumberList(raw: string | undefined, fallback: number[]): number[] {
  if (!raw) return fallback;
  const parsed = raw
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);
  return parsed.length > 0 ? parsed : fallback;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    dir: 'benchmark/golden',
    switchPenalties: [0.25, 0.38, 0.55, 0.7],
    transitionWeights: [0.35, 0.55, 0.75],
    minChordProbabilities: [0.08, 0.12, 0.18],
    beamWidth: DEFAULT_CALIBRATION_PROFILE.btc170.beamWidth,
    top: 10,
    json: false,
    help: false
  };

  for (let i = 2; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--dir') args.dir = argv[++i] || args.dir;
    else if (token === '--switch') args.switchPenalties = parseNumberList(argv[++i], args.switchPenalties);
    else if (token === '--trans') args.transitionWeights = parseNumberList(argv[++i], args.transitionWeights);
    else if (token === '--min-prob') args.minChordProbabilities = parseNumberList(argv[++i], args.minChordProbabilities);
    else if (token === '--beam') {
      const n = Number(argv[++i]);
      if (Number.isFinite(n)) args.beamWidth = Math.max(3, Math.min(16, Math.round(n)));
    } else if (token === '--top') {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n > 0) args.top = Math.round(n);
    } else if (token === '--out') {
      args.outPath = argv[++i];
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    }
  }

  return args;
}

function loadEligibleSongs(dirPath: string): { eligible: GridSongFile[]; skipped: string[] } {
  const eligible: GridSongFile[] = [];
  const skipped: string[] = [];

  const files = fs
    .readdirSync(dirPath)
    .filter((file) => file.endsWith('.json'))
    .sort();

  for (const file of files) {
    const fullPath = path.join(dirPath, file);
    try {
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
      const id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : file.replace(/\.json$/i, '');
      const referenceChords = Array.isArray(raw?.referenceChords)
        ? raw.referenceChords.filter(
            (c: any) =>
              c &&
              Number.isFinite(Number(c.startTime)) &&
              Number.isFinite(Number(c.endTime)) &&
              Number(c.endTime) > Number(c.startTime) &&
              typeof c.chord === 'string' &&
              c.chord.trim().length > 0
          )
        : [];
      const vocabulary = Array.isArray(raw?.vocabulary)
        ? raw.vocabulary.filter((v: unknown): v is string => typeof v === 'string')
        : [];
      const frames = Array.isArray(raw?.frames)
        ? raw.frames
            .filter(
              (f: any) => f && Number.isFinite(Number(f.time)) && Array.isArray(f.probs) && f.probs.length > 0
            )
            .map((f: any) => ({ time: Number(f.time), probs: f.probs as number[] }))
        : [];
      const beats = Array.isArray(raw?.referenceBeats ?? raw?.beats)
        ? (raw.referenceBeats ?? raw.beats)
            .map((b: unknown) => Number(b))
            .filter((b: number) => Number.isFinite(b) && b >= 0)
        : [];

      if (referenceChords.length === 0 || vocabulary.length === 0 || frames.length === 0) {
        skipped.push(file);
        continue;
      }

      eligible.push({
        id,
        referenceChords,
        beats,
        durationSeconds:
          typeof raw?.durationSeconds === 'number' && Number.isFinite(raw.durationSeconds)
            ? raw.durationSeconds
            : undefined,
        keyContext:
          raw?.keyContext && typeof raw.keyContext?.key === 'string'
            ? {
                key: raw.keyContext.key,
                scale: raw.keyContext.scale === 'minor' ? 'minor' : 'major',
                ...(typeof raw.keyContext.mode === 'string' ? { mode: raw.keyContext.mode } : {}),
                ...(typeof raw.keyContext.confidence === 'number'
                  ? { confidence: raw.keyContext.confidence }
                  : {})
              }
            : null,
        vocabulary,
        frames
      });
    } catch {
      skipped.push(file);
    }
  }

  return { eligible, skipped };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    console.log(
      'Uso: npx tsx scripts/grid-search-btc170.ts --dir ./benchmark/golden [--switch 0.25,0.38,0.55] [--trans 0.35,0.55,0.75] [--min-prob 0.08,0.12,0.18] [--beam 8] [--top 10] [--out calibracion-audio.json] [--json]'
    );
    process.exit(0);
  }

  const resolvedDir = path.resolve(args.dir);
  if (!fs.existsSync(resolvedDir)) {
    console.error(`No se encontró la carpeta "${resolvedDir}".`);
    process.exit(1);
  }

  const { eligible, skipped } = loadEligibleSongs(resolvedDir);
  if (eligible.length === 0) {
    console.log(
      `No hay archivos en "${resolvedDir}" con referenceChords + vocabulary + frames BTC-170.`
    );
    if (skipped.length > 0) {
      console.log(`Omitidos (sin frames neuronales): ${skipped.join(', ')}`);
    }
    console.log(
      'Consejo: en la app (Analizador → Calibrar → 01. Referencia) activa "Incluir frames BTC-170" al exportar cada canción.'
    );
    process.exit(0);
  }

  const results: AggregatedCandidate[] = [];

  for (const switchPenalty of args.switchPenalties) {
    for (const transitionWeight of args.transitionWeights) {
      for (const minChordProbability of args.minChordProbabilities) {
        let sumRoot = 0;
        let sumWcsr = 0;
        let sumSlashFp = 0;

        for (const song of eligible) {
          const predicted = decodeNeuralProbsWithFunctionalViterbi(
            song.frames,
            song.beats,
            song.vocabulary,
            {
              durationSeconds: song.durationSeconds,
              keyContext: song.keyContext,
              switchPenalty,
              transitionWeight,
              minChordProbability,
              beamWidth: args.beamWidth
            }
          );

          const m = evaluateChordAlignment(song.referenceChords, predicted);
          sumRoot += m.rootAccuracy;
          sumWcsr += m.wcsr;
          sumSlashFp += m.slashFalsePositiveRate;
        }

        const n = eligible.length;
        const avgRootAccuracy = Number((sumRoot / n).toFixed(4));
        const avgWcsr = Number((sumWcsr / n).toFixed(4));
        const avgSlashFpRate = Number((sumSlashFp / n).toFixed(4));
        const score = Number(
          (avgWcsr * 0.65 + avgRootAccuracy * 0.35 - avgSlashFpRate * 0.1).toFixed(4)
        );

        results.push({
          params: {
            switchPenalty,
            transitionWeight,
            minChordProbability,
            beamWidth: args.beamWidth
          },
          avgRootAccuracy,
          avgWcsr,
          avgSlashFpRate,
          score,
          songsEvaluated: n
        });
      }
    }
  }

  results.sort((a, b) => b.score - a.score);
  const topRows = results.slice(0, args.top);
  const winner = results[0];

  if (args.outPath && winner) {
    const profile = sanitizeCalibrationProfile({
      ...DEFAULT_CALIBRATION_PROFILE,
      btc170: winner.params,
      note: `Grid search sobre ${eligible.length} canción(es) en ${args.dir}`,
      updatedAt: new Date().toISOString()
    });
    const outFile = path.resolve(args.outPath);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, JSON.stringify(profile, null, 2), 'utf-8');
  }

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          songsEvaluated: eligible.map((s) => s.id),
          skippedFiles: skipped,
          combinationsTested: results.length,
          winner,
          top: topRows
        },
        null,
        2
      )
    );
    return;
  }

  console.log(
    `Grid search BTC-170: ${results.length} combinaciones sobre ${eligible.length} canción(es)`
  );
  if (skipped.length > 0) {
    console.log(`Omitidos (sin frames): ${skipped.join(', ')}`);
  }
  console.log('');
  console.log('| # | switchPenalty | transitionWeight | minProb | Root Acc | WCSR | Slash FP | Score |');
  console.log('|---:|---:|---:|---:|---:|---:|---:|---:|');
  topRows.forEach((row, idx) => {
    console.log(
      `| ${idx + 1} | ${row.params.switchPenalty} | ${row.params.transitionWeight} | ${row.params.minChordProbability} | ${pct(row.avgRootAccuracy)} | ${pct(row.avgWcsr)} | ${pct(row.avgSlashFpRate)} | ${row.score.toFixed(4)} |`
    );
  });

  if (winner) {
    console.log('');
    if (args.outPath) {
      console.log(
        `Perfil ganador guardado en "${path.resolve(args.outPath)}" (importable en Analizador → Calibrar → 05. Exportar).`
      );
      console.log('');
    }
    const profile = sanitizeCalibrationProfile({
      ...DEFAULT_CALIBRATION_PROFILE,
      btc170: winner.params
    });
    console.log(buildCalibrationCodeSnippet(profile));
  }
}

main();
