import React, { useMemo } from 'react';
import type { WaveformBucket, ChordEngineRunSummary } from '../../lib/audio/algorithmLab';
import { PITCH_CLASSES, type WindowedChroma } from '../../lib/audio/chroma';
import type { SwiftF0Contour } from '../../lib/audio/swiftF0';

const CHORD_LANE_COLORS = [
  'bg-amber-600/20 border-amber-700/40 text-amber-950 dark:bg-amber-400/20 dark:border-amber-300/40 dark:text-amber-100',
  'bg-sky-600/20 border-sky-700/40 text-sky-950 dark:bg-sky-400/20 dark:border-sky-300/40 dark:text-sky-100',
  'bg-emerald-600/20 border-emerald-700/40 text-emerald-950 dark:bg-emerald-400/20 dark:border-emerald-300/40 dark:text-emerald-100',
  'bg-rose-600/20 border-rose-700/40 text-rose-950 dark:bg-rose-400/20 dark:border-rose-300/40 dark:text-rose-100',
  'bg-violet-600/20 border-violet-700/40 text-violet-950 dark:bg-violet-400/20 dark:border-violet-300/40 dark:text-violet-100'
];

export const WaveformSvg: React.FC<{
  buckets: WaveformBucket[];
  durationSec: number;
  fragmentStartSec?: number;
  fragmentEndSec?: number;
}> = ({ buckets, durationSec, fragmentStartSec, fragmentEndSec }) => {
  const width = 760;
  const height = 128;
  const midY = height / 2;

  const pathD = useMemo(() => {
    if (buckets.length === 0) return '';
    const step = width / buckets.length;
    const parts: string[] = [];
    for (let i = 0; i < buckets.length; i++) {
      const x = i * step + step * 0.5;
      const yTop = midY - Math.max(-1, Math.min(1, buckets[i].max)) * (midY - 8);
      const yBot = midY - Math.max(-1, Math.min(1, buckets[i].min)) * (midY - 8);
      parts.push(`M${x.toFixed(1)},${yTop.toFixed(1)}L${x.toFixed(1)},${Math.max(yTop + 1, yBot).toFixed(1)}`);
    }
    return parts.join('');
  }, [buckets, midY]);

  const hasRange =
    durationSec > 0 &&
    typeof fragmentStartSec === 'number' &&
    typeof fragmentEndSec === 'number' &&
    fragmentEndSec > fragmentStartSec;
  const selX = hasRange ? Math.max(0, (fragmentStartSec! / durationSec) * width) : 0;
  const selW = hasRange ? Math.min(width - selX, ((fragmentEndSec! - fragmentStartSec!) / durationSec) * width) : 0;

  return (
    <div className="w-full overflow-hidden rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-32 block"
        role="img"
        aria-label="Envolvente temporal de la señal de audio"
      >
        {hasRange && (
          <rect
            x={selX}
            y={0}
            width={selW}
            height={height}
            className="fill-amber-500/15 dark:fill-amber-400/15"
          />
        )}
        <line
          x1={0}
          y1={midY}
          x2={width}
          y2={midY}
          stroke="currentColor"
          strokeOpacity={0.14}
          strokeDasharray="4 4"
        />
        <path
          d={pathD}
          stroke="currentColor"
          strokeWidth={Math.max(1.2, (width / Math.max(1, buckets.length)) * 0.65)}
          strokeLinecap="round"
          className="text-amber-700 dark:text-amber-400"
        />
        {hasRange && (
          <>
            <line x1={selX} y1={0} x2={selX} y2={height} className="stroke-amber-700 dark:stroke-amber-300" strokeWidth={1.5} />
            <line
              x1={selX + selW}
              y1={0}
              x2={selX + selW}
              y2={height}
              className="stroke-amber-700 dark:stroke-amber-300"
              strokeWidth={1.5}
            />
          </>
        )}
      </svg>
      <div className="flex items-center justify-between px-3 py-1.5 text-[11px] font-mono opacity-65 border-t border-black/5 dark:border-white/5">
        <span>0.0 s</span>
        {hasRange && (
          <span>
            Recorte A–B: {fragmentStartSec!.toFixed(2)} s → {fragmentEndSec!.toFixed(2)} s
          </span>
        )}
        <span>{durationSec.toFixed(2)} s</span>
      </div>
    </div>
  );
};

export const BeatsTimelineSvg: React.FC<{
  durationSec: number;
  onsets: number[];
  beats: number[];
  downbeats: number[];
}> = ({ durationSec, onsets, beats, downbeats }) => {
  const width = 760;
  const height = 104;
  const safeDur = Math.max(0.5, durationSec);

  const downbeatSet = useMemo(() => new Set(downbeats.map((d) => Math.round(d * 100))), [downbeats]);

  return (
    <div className="w-full overflow-hidden rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-28 block"
        role="img"
        aria-label="Línea temporal de ataques, pulsos y downbeats"
      >
        {/* Axis labels */}
        <line x1={0} y1={36} x2={width} y2={36} stroke="currentColor" strokeOpacity={0.08} />
        <line x1={0} y1={72} x2={width} y2={72} stroke="currentColor" strokeOpacity={0.08} />

        {/* Onsets row */}
        {onsets.map((t, idx) => {
          const x = Math.max(0, Math.min(width, (t / safeDur) * width));
          return (
            <line
              key={`o-${idx}`}
              x1={x}
              y1={12}
              x2={x}
              y2={32}
              stroke="currentColor"
              strokeOpacity={0.45}
              strokeWidth={1.2}
            />
          );
        })}

        {/* Beats & downbeats row */}
        {beats.map((t, idx) => {
          const x = Math.max(0, Math.min(width, (t / safeDur) * width));
          const isDown = downbeatSet.has(Math.round(t * 100));
          return (
            <g key={`b-${idx}`}>
              <line
                x1={x}
                y1={isDown ? 44 : 52}
                x2={x}
                y2={86}
                strokeWidth={isDown ? 2.4 : 1.4}
                className={isDown ? 'stroke-amber-700 dark:stroke-amber-400' : 'stroke-sky-600 dark:stroke-sky-400'}
              />
              {isDown && (
                <circle
                  cx={x}
                  cy={44}
                  r={3}
                  className="fill-amber-700 dark:fill-amber-400"
                />
              )}
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11px] font-mono opacity-75 border-t border-black/5 dark:border-white/5">
        <span>Arriba: ataques ({onsets.length})</span>
        <span>Azul: pulsos ({beats.length})</span>
        <span>Ámbar: tiempos fuertes ({downbeats.length})</span>
      </div>
    </div>
  );
};

export type ChromaBandMode = 'chroma' | 'bassChroma' | 'midChroma' | 'highChroma';

export const ChromagramHeatmapSvg: React.FC<{
  windows: WindowedChroma[];
  avgChroma: number[];
  band: ChromaBandMode;
}> = ({ windows, avgChroma, band }) => {
  const width = 760;
  const rowH = 14;
  const labelW = 34;
  const height = 12 * rowH + 22;

  const matrix = useMemo(() => {
    return windows.map((w) => {
      const vec = (w[band] && w[band]!.length === 12 ? w[band]! : w.chroma) || [];
      let maxVal = 0;
      for (let p = 0; p < 12; p++) {
        if ((vec[p] ?? 0) > maxVal) maxVal = vec[p] ?? 0;
      }
      return {
        vec,
        maxVal: maxVal > 1e-6 ? maxVal : 1
      };
    });
  }, [windows, band]);

  const maxAvg = Math.max(1e-6, ...avgChroma);
  const colW = matrix.length > 0 ? (width - labelW) / matrix.length : 0;

  return (
    <div className="space-y-3">
      <div className="w-full overflow-x-auto rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full min-w-[460px] block"
          role="img"
          aria-label="Mapa de calor del cromagrama de 12 clases de altura"
        >
          {PITCH_CLASSES.map((pc, rowIdx) => {
            const pitchIndex = 11 - rowIdx; // B on top, C on bottom
            const y = rowIdx * rowH + 6;
            return (
              <g key={pc}>
                <text
                  x={labelW - 6}
                  y={y + rowH * 0.72}
                  textAnchor="end"
                  fontSize={10}
                  className="fill-current opacity-65 font-mono"
                >
                  {PITCH_CLASSES[pitchIndex]}
                </text>
                {matrix.map((col, colIdx) => {
                  const val = Math.max(0, Math.min(1, (col.vec[pitchIndex] ?? 0) / col.maxVal));
                  const opacity = 0.04 + Math.pow(val, 1.35) * 0.92;
                  return (
                    <rect
                      key={`${pitchIndex}-${colIdx}`}
                      x={labelW + colIdx * colW}
                      y={y}
                      width={Math.max(1, colW - 0.5)}
                      height={rowH - 1.5}
                      rx={1}
                      fillOpacity={opacity}
                      className="fill-amber-700 dark:fill-amber-400"
                    />
                  );
                })}
              </g>
            );
          })}
          {windows.length > 0 && (
            <>
              <text x={labelW} y={height - 4} fontSize={10} className="fill-current opacity-55 font-mono">
                {windows[0].startTime.toFixed(1)} s
              </text>
              <text
                x={width - 2}
                y={height - 4}
                textAnchor="end"
                fontSize={10}
                className="fill-current opacity-55 font-mono"
              >
                {windows[windows.length - 1].endTime.toFixed(1)} s
              </text>
            </>
          )}
        </svg>
      </div>

      {/* Average 12-bin Pitch Class Profile */}
      <div className="grid grid-cols-12 gap-1 pt-1">
        {PITCH_CLASSES.map((pc, idx) => {
          const pct = Math.max(4, Math.round(((avgChroma[idx] ?? 0) / maxAvg) * 100));
          return (
            <div key={pc} className="flex flex-col items-center gap-1">
              <div className="w-full h-14 flex items-end bg-black/[0.04] dark:bg-white/[0.05] rounded-sm overflow-hidden">
                <div
                  className="w-full bg-amber-700/80 dark:bg-amber-400/80 transition-all duration-300"
                  style={{ height: `${pct}%` }}
                />
              </div>
              <span className="text-[11px] font-mono opacity-75">{pc}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ChordLanesCompareSvg: React.FC<{
  runs: Array<{ id: string; label: string; segments: Array<{ startTime: number; endTime: number; chord: string }> }>;
  durationSec: number;
}> = ({ runs, durationSec }) => {
  const safeDur = Math.max(0.5, durationSec);

  const colorMap = useMemo(() => {
    const map = new Map<string, string>();
    let next = 0;
    for (const run of runs) {
      for (const seg of run.segments) {
        if (!map.has(seg.chord)) {
          map.set(seg.chord, CHORD_LANE_COLORS[next % CHORD_LANE_COLORS.length]);
          next += 1;
        }
      }
    }
    return map;
  }, [runs]);

  return (
    <div className="space-y-3">
      {runs.map((run) => (
        <div key={run.id} className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">{run.label}</span>
            <span className="font-mono opacity-60">{run.segments.length} seg.</span>
          </div>
          <div className="relative h-9 w-full rounded-md border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02] overflow-hidden">
            {run.segments.map((seg, idx) => {
              const leftPct = Math.max(0, Math.min(100, (seg.startTime / safeDur) * 100));
              const widthPct = Math.max(0.6, Math.min(100 - leftPct, ((seg.endTime - seg.startTime) / safeDur) * 100));
              const tone = colorMap.get(seg.chord) ?? CHORD_LANE_COLORS[0];
              return (
                <div
                  key={`${run.id}-${idx}`}
                  title={`${seg.chord} (${seg.startTime.toFixed(2)}s – ${seg.endTime.toFixed(2)}s)`}
                  className={`absolute top-0 bottom-0 flex items-center justify-center border-r px-1 text-[11px] font-mono font-semibold truncate ${tone}`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                >
                  {widthPct > 5 ? seg.chord : ''}
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <div className="flex items-center justify-between text-[11px] font-mono opacity-60">
        <span>0.0 s</span>
        <span>{(safeDur / 2).toFixed(1)} s</span>
        <span>{safeDur.toFixed(1)} s</span>
      </div>
    </div>
  );
};

export const PitchContourSvg: React.FC<{ contour: SwiftF0Contour }> = ({ contour }) => {
  const width = 760;
  const height = 136;

  const { segments, minMidi, maxMidi, durationSec, voicedRatio } = useMemo(() => {
    const n = Math.min(contour.timesSec.length, contour.pitchHz.length, contour.confidence.length);
    if (n === 0) {
      return { segments: [] as string[], minMidi: 48, maxMidi: 72, durationSec: 1, voicedRatio: 0 };
    }
    let minM = Infinity;
    let maxM = -Infinity;
    let voiced = 0;
    const midis: Array<number | null> = new Array(n).fill(null);

    for (let i = 0; i < n; i++) {
      const hz = contour.pitchHz[i];
      const conf = contour.confidence[i];
      if (hz > 55 && hz < 1500 && conf >= 0.45) {
        const midi = 69 + 12 * Math.log2(hz / 440);
        midis[i] = midi;
        if (midi < minM) minM = midi;
        if (midi > maxM) maxM = midi;
        voiced += 1;
      }
    }

    if (!Number.isFinite(minM) || !Number.isFinite(maxM)) {
      return {
        segments: [] as string[],
        minMidi: 48,
        maxMidi: 72,
        durationSec: Math.max(0.5, contour.timesSec[n - 1] || 1),
        voicedRatio: 0
      };
    }

    const padMin = Math.floor(minM) - 2;
    const padMax = Math.ceil(maxM) + 2;
    const spanM = Math.max(4, padMax - padMin);
    const maxT = Math.max(0.5, contour.timesSec[n - 1] || 1);
    const paths: string[] = [];
    let current = '';

    for (let i = 0; i < n; i++) {
      const m = midis[i];
      if (m === null) {
        if (current) {
          paths.push(current);
          current = '';
        }
        continue;
      }
      const x = (contour.timesSec[i] / maxT) * (width - 40) + 34;
      const y = height - 18 - ((m - padMin) / spanM) * (height - 30);
      current += current ? `L${x.toFixed(1)},${y.toFixed(1)}` : `M${x.toFixed(1)},${y.toFixed(1)}`;
    }
    if (current) paths.push(current);

    return {
      segments: paths,
      minMidi: padMin,
      maxMidi: padMax,
      durationSec: maxT,
      voicedRatio: voiced / n
    };
  }, [contour]);

  return (
    <div className="w-full overflow-hidden rounded-lg border border-black/10 dark:border-white/10 bg-black/[0.02] dark:bg-white/[0.02]">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-36 block"
        role="img"
        aria-label="Contorno continuo de frecuencia fundamental f0(t) de SwiftF0"
      >
        {[0, 0.5, 1].map((frac) => {
          const midi = Math.round(minMidi + frac * (maxMidi - minMidi));
          const y = height - 18 - frac * (height - 30);
          return (
            <g key={frac}>
              <line x1={34} y1={y} x2={width - 6} y2={y} stroke="currentColor" strokeOpacity={0.1} strokeDasharray="3 4" />
              <text x={28} y={y + 3} textAnchor="end" fontSize={10} className="fill-current opacity-60 font-mono">
                M{midi}
              </text>
            </g>
          );
        })}
        {segments.map((d, i) => (
          <path
            key={i}
            d={d}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="stroke-emerald-700 dark:stroke-emerald-400"
          />
        ))}
      </svg>
      <div className="flex items-center justify-between px-3 py-1.5 text-[11px] font-mono opacity-65 border-t border-black/5 dark:border-white/5">
        <span>Contorno f₀(t) continuo · {Math.round(voicedRatio * 100)}% voiced</span>
        <span>0.0 s → {durationSec.toFixed(2)} s</span>
      </div>
    </div>
  );
};

export type { ChordEngineRunSummary };
