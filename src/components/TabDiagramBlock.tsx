import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import {
  computeTabVectorLayout,
  ParsedTabBlock,
  TAB_INSTRUMENT_LABELS
} from '../lib/music/tabNotation';
import { playTabSequence, TabPlaybackHandle } from '../lib/audio/chordSynth';

export interface TabDiagramBlockProps {
  tab: ParsedTabBlock;
  tempo?: number;
  timeSignature?: string;
  maxWidth?: number;
  compact?: boolean;
  className?: string;
}

function renderRhythmStemSvg(
  x: number,
  topY: number,
  durationBeats: number,
  isActive: boolean
): React.ReactNode {
  const color = isActive ? 'var(--accent-primary)' : 'var(--text-muted)';
  const d = durationBeats || 0.5;
  const stemTop = topY + 2;
  const stemBot = topY + 11.5;

  // Whole note (4 beats): hollow oval, no stem
  if (d >= 3.5) {
    return (
      <ellipse
        cx={x}
        cy={topY + 7.5}
        rx={3.8}
        ry={2.4}
        fill="none"
        stroke={color}
        strokeWidth={1.3}
      />
    );
  }

  // Dotted half (3) or Half note (2): hollow notehead + stem
  if (d >= 1.75) {
    const dotted = d >= 2.6;
    return (
      <g>
        <line x1={x} y1={stemTop} x2={x} y2={stemBot - 1.5} stroke={color} strokeWidth={1.2} />
        <ellipse
          cx={x - 1.4}
          cy={stemBot}
          rx={2.6}
          ry={1.8}
          fill="var(--bg-surface-subtle)"
          stroke={color}
          strokeWidth={1.15}
        />
        {dotted && <circle cx={x + 3.2} cy={stemBot} r={1} fill={color} />}
      </g>
    );
  }

  // Quarter (1) or dotted quarter (1.5): solid stem + optional dot
  if (d >= 0.9) {
    const dotted = d >= 1.3;
    return (
      <g>
        <line x1={x} y1={stemTop} x2={x} y2={stemBot} stroke={color} strokeWidth={1.25} />
        <circle cx={x - 1.3} cy={stemBot} r={1.9} fill={color} />
        {dotted && <circle cx={x + 2.8} cy={stemBot} r={1} fill={color} />}
      </g>
    );
  }

  // Dotted eighth (0.75) or eighth (0.5): stem + 1 flag
  if (d >= 0.4) {
    const dotted = d >= 0.68;
    return (
      <g>
        <line x1={x} y1={stemTop} x2={x} y2={stemBot} stroke={color} strokeWidth={1.2} />
        <path
          d={`M ${x} ${stemBot} Q ${x + 4.2} ${stemBot - 2.5} ${x + 3.2} ${stemBot - 6}`}
          fill="none"
          stroke={color}
          strokeWidth={1.2}
        />
        {dotted && <circle cx={x + 4.5} cy={stemBot - 0.5} r={1} fill={color} />}
      </g>
    );
  }

  // Triplet (0.33)
  if (d >= 0.29 && d < 0.4) {
    return (
      <g>
        <line x1={x} y1={stemTop} x2={x} y2={stemBot} stroke={color} strokeWidth={1.15} />
        <path
          d={`M ${x} ${stemBot} Q ${x + 3.8} ${stemBot - 2.2} ${x + 2.8} ${stemBot - 5.5}`}
          fill="none"
          stroke={color}
          strokeWidth={1.15}
        />
        <text
          x={x + 4.5}
          y={stemBot - 1}
          fontSize={6.8}
          fontWeight={700}
          className="font-mono"
          fill={color}
        >
          3
        </text>
      </g>
    );
  }

  // Sixteenth (0.25) or faster: stem + double flag
  return (
    <g>
      <line x1={x} y1={stemTop} x2={x} y2={stemBot} stroke={color} strokeWidth={1.2} />
      <path
        d={`M ${x} ${stemBot} Q ${x + 4.2} ${stemBot - 2} ${x + 3.2} ${stemBot - 5.2}`}
        fill="none"
        stroke={color}
        strokeWidth={1.1}
      />
      <path
        d={`M ${x} ${stemBot - 2.8} Q ${x + 4.2} ${stemBot - 4.8} ${x + 3.2} ${stemBot - 7.8}`}
        fill="none"
        stroke={color}
        strokeWidth={1.1}
      />
    </g>
  );
}

export const TabDiagramBlock: React.FC<TabDiagramBlockProps> = ({
  tab,
  tempo = 96,
  timeSignature = '4/4',
  maxWidth,
  compact = false,
  className = ''
}) => {
  const isInline = compact || tab.sourceFormat === 'inline';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number>(0);

  useEffect(() => {
    if (isInline || maxWidth !== undefined) return;
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.floor(el.clientWidth);
      if (next > 0) {
        setMeasuredWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
      }
    };

    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const next = Math.floor(entry.contentRect.width);
        if (next > 0) {
          setMeasuredWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [isInline, maxWidth]);

  const effectiveMaxWidth =
    maxWidth ?? (isInline ? 280 : measuredWidth > 0 ? Math.max(260, measuredWidth - 2) : 640);
  const effectiveTempo = tab.tempo ?? tempo;
  const effectiveTimeSig = tab.timeSignature ?? timeSignature;

  const hasVariedRhythm = useMemo(
    () =>
      tab.columns.some(
        (c) => !c.isBarline && (c.isRest || Math.abs((c.durationBeats || 0.5) - 0.5) > 0.02)
      ),
    [tab.columns]
  );
  const showRhythmTrack = !isInline && (hasVariedRhythm || Boolean(tab.explicitRhythmMeta));

  const [isPlaying, setIsPlaying] = useState(false);
  const [withMetronome, setWithMetronome] = useState(false);
  const [activeColumnIdx, setActiveColumnIdx] = useState<number | null>(null);
  const handleRef = useRef<TabPlaybackHandle | null>(null);

  useEffect(() => {
    return () => {
      handleRef.current?.stop();
      handleRef.current = null;
    };
  }, [tab.id, tab.rawSource]);

  const hasColumnChords = useMemo(
    () => tab.columns.some((c) => Boolean(c.chord)),
    [tab.columns]
  );

  const layout = useMemo(
    () =>
      computeTabVectorLayout(tab, {
        maxWidth: effectiveMaxWidth,
        compact: isInline,
        stringSpacing: isInline ? 11 : 14,
        stepWidth: isInline ? 20 : 26,
        barWidth: isInline ? 9 : 12,
        labelWidth: isInline ? 19 : 26,
        verticalPad: isInline ? 7 : 11,
        chordTrackHeight: hasColumnChords ? (isInline ? 11 : 16) : 0,
        rhythmTrackHeight: showRhythmTrack ? 15 : 0,
        systemGap: isInline ? 8 : 14,
        fontSize: isInline ? 9.5 : 11
      }),
    [tab, effectiveMaxWidth, isInline, hasColumnChords, showRhythmTrack]
  );

  const handleTogglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isPlaying) {
      handleRef.current?.stop();
      handleRef.current = null;
      setIsPlaying(false);
      setActiveColumnIdx(null);
      return;
    }

    setIsPlaying(true);
    handleRef.current = playTabSequence(tab, {
      tempo: effectiveTempo,
      timeSignature: effectiveTimeSig,
      withMetronome,
      onColumnChange: (colIdx) => setActiveColumnIdx(colIdx),
      onEnded: () => {
        setIsPlaying(false);
        setActiveColumnIdx(null);
        handleRef.current = null;
      }
    });
  };

  const renderSvg = () => (
    <svg
      viewBox={`0 0 ${layout.totalWidth} ${layout.totalHeight}`}
      style={{ width: '100%', maxWidth: `${layout.totalWidth}px`, height: 'auto' }}
      className="block select-none overflow-visible"
      role="img"
      aria-label={`Tablatura de ${TAB_INSTRUMENT_LABELS[tab.instrument]}${tab.title ? `: ${tab.title}` : ''}`}
    >
      {layout.systems.map((sys) => {
        const nutX = sys.leftPad;
        const endX = sys.rightX;
        const activeX =
          activeColumnIdx !== null ? sys.columnXByGlobalIndex[activeColumnIdx] : undefined;

        return (
          <g key={sys.systemIndex}>
            {/* Active playhead column highlight */}
            {activeX !== undefined && (
              <rect
                x={activeX - 8}
                y={(sys.chords.length > 0 ? sys.chordY - 10 : sys.topY - 5)}
                width={16}
                height={
                  sys.bottomY -
                  (sys.chords.length > 0 ? sys.chordY - 10 : sys.topY - 5) +
                  (showRhythmTrack ? 18 : 6)
                }
                rx={4}
                fill="var(--accent-subtle)"
                stroke="var(--accent-primary)"
                strokeWidth={0.9}
              />
            )}

            {/* Aligned chord symbols above corresponding notes */}
            {sys.chords.map((ch) => {
              const isColActive = activeColumnIdx === ch.columnIndex;
              return (
                <text
                  key={`chord-${ch.columnIndex}`}
                  x={ch.x}
                  y={ch.y}
                  textAnchor="start"
                  className="font-mono font-bold"
                  fontSize={isInline ? 8.5 : 10.5}
                  fill={isColActive ? 'var(--text-primary)' : 'var(--accent-primary)'}
                >
                  {ch.chord}
                </text>
              );
            })}

            {/* Left nut & right end bar */}
            <line
              x1={nutX}
              y1={sys.topY}
              x2={nutX}
              y2={sys.bottomY}
              stroke="var(--text-primary)"
              strokeWidth={1.5}
            />
            <line
              x1={endX}
              y1={sys.topY}
              x2={endX}
              y2={sys.bottomY}
              stroke="var(--text-secondary)"
              strokeWidth={1.1}
            />

            {/* String lines and tuning labels */}
            {sys.stringY.map((sy, sIdx) => (
              <g key={sIdx}>
                <text
                  x={nutX - 6}
                  y={sy + 3.5}
                  textAnchor="end"
                  className="font-mono font-bold"
                  fontSize={layout.fontSize - 1}
                  fill="var(--text-secondary)"
                >
                  {tab.stringNames[sIdx] || ''}
                </text>
                <line
                  x1={nutX}
                  y1={sy}
                  x2={endX}
                  y2={sy}
                  stroke="var(--border-strong)"
                  strokeWidth={0.95}
                />
              </g>
            ))}

            {/* Measure barlines */}
            {sys.barlinesX.map((bx, bIdx) => (
              <line
                key={bIdx}
                x1={bx}
                y1={sys.topY}
                x2={bx}
                y2={sys.bottomY}
                stroke="var(--text-secondary)"
                strokeWidth={1}
              />
            ))}

            {/* Ligatures, slurs, slides, and bends */}
            {sys.notes.map((note, nIdx) => {
              if (!note.linkToNext || note.nextX === undefined || note.nextY === undefined) {
                return null;
              }
              if (note.linkToNext === 'h' || note.linkToNext === 'p') {
                const midX = (note.x + note.nextX) / 2;
                const arcY = note.y - layout.stringSpacing * 0.68;
                return (
                  <g key={`link-${nIdx}`}>
                    <path
                      d={`M ${note.x + 3} ${note.y - 3.5} Q ${midX} ${arcY} ${note.nextX - 3} ${note.nextY - 3.5}`}
                      fill="none"
                      stroke="var(--accent-primary)"
                      strokeWidth={1.15}
                    />
                    <text
                      x={midX}
                      y={arcY - 0.5}
                      textAnchor="middle"
                      fontSize={8}
                      fontWeight={700}
                      fontStyle="italic"
                      fill="var(--accent-primary)"
                    >
                      {note.linkToNext}
                    </text>
                  </g>
                );
              }
              if (note.linkToNext === '/' || note.linkToNext === '\\') {
                const dy = note.linkToNext === '/' ? 2.8 : -2.8;
                return (
                  <line
                    key={`slide-${nIdx}`}
                    x1={note.x + 5}
                    y1={note.y + dy}
                    x2={note.nextX - 5}
                    y2={note.nextY - dy}
                    stroke="var(--accent-primary)"
                    strokeWidth={1.25}
                  />
                );
              }
              if (note.linkToNext === 'b') {
                const midX = (note.x + note.nextX) / 2;
                return (
                  <path
                    key={`bend-${nIdx}`}
                    d={`M ${note.x + 4} ${note.y - 1} Q ${midX} ${note.y - 8} ${note.nextX - 4} ${note.nextY - 2}`}
                    fill="none"
                    stroke="var(--accent-primary)"
                    strokeWidth={1.15}
                  />
                );
              }
              return null;
            })}

            {/* Rest glyphs */}
            {sys.rests.map((rest, rIdx) => {
              const isColActive = activeColumnIdx === rest.columnIndex;
              return (
                <g key={`rest-${rIdx}`}>
                  <rect
                    x={rest.x - 6}
                    y={rest.y - 7}
                    width={12}
                    height={14}
                    rx={2.5}
                    fill={isInline ? 'var(--bg-surface)' : 'var(--bg-surface-subtle)'}
                  />
                  {rest.durationBeats >= 1.5 ? (
                    <rect
                      x={rest.x - 4}
                      y={rest.y - 2}
                      width={8}
                      height={3.2}
                      fill={isColActive ? 'var(--accent-primary)' : 'var(--text-secondary)'}
                    />
                  ) : (
                    <path
                      d={`M ${rest.x - 1.5} ${rest.y - 4.5} L ${rest.x + 1.5} ${rest.y - 1.5} L ${rest.x - 1.5} ${rest.y + 1.5} L ${rest.x + 1.5} ${rest.y + 4.5}`}
                      fill="none"
                      stroke={isColActive ? 'var(--accent-primary)' : 'var(--text-secondary)'}
                      strokeWidth={1.4}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                </g>
              );
            })}

            {/* Fret digits with solid surface mask */}
            {sys.notes.map((note, nIdx) => {
              const isColActive = activeColumnIdx === note.columnIndex;
              const boxW = note.label.length > 1 ? 15 : 11;
              const boxH = layout.fontSize + 3;
              const displayLabel = `${note.label}${
                note.ornament === '~' ? '~' : note.ornament === 'b' ? '↑' : ''
              }`;

              return (
                <g key={`note-${nIdx}`}>
                  <rect
                    x={note.x - boxW / 2}
                    y={note.y - boxH / 2}
                    width={boxW}
                    height={boxH}
                    rx={2.5}
                    fill={isInline ? 'var(--bg-surface)' : 'var(--bg-surface-subtle)'}
                  />
                  <text
                    x={note.x}
                    y={note.y + layout.fontSize * 0.35}
                    textAnchor="middle"
                    className="font-mono font-bold tabular-nums"
                    fontSize={layout.fontSize}
                    fill={isColActive ? 'var(--accent-primary)' : 'var(--text-primary)'}
                  >
                    {displayLabel}
                  </text>
                </g>
              );
            })}

            {/* Rhythm stems below bottom string */}
            {showRhythmTrack &&
              sys.rhythms.map((rItem, rIdx) => (
                <g key={`rhythm-${rIdx}`}>
                  {renderRhythmStemSvg(
                    rItem.x,
                    sys.bottomY + 3,
                    rItem.durationBeats,
                    activeColumnIdx === rItem.columnIndex
                  )}
                </g>
              ))}
          </g>
        );
      })}
    </svg>
  );

  if (isInline) {
    return (
      <span
        className={`inline-flex items-center gap-1.5 px-2 py-1 my-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] align-middle max-w-full overflow-x-auto ${className}`}
      >
        <button
          type="button"
          onClick={handleTogglePlay}
          className={`inline-flex items-center justify-center w-5 h-5 rounded shrink-0 transition-colors cursor-pointer ${
            isPlaying
              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
              : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)]'
          }`}
          title={isPlaying ? 'Detener punteo' : `Escuchar punteo (${effectiveTempo} BPM)`}
        >
          {isPlaying ? <Square className="w-2.5 h-2.5 fill-current" /> : <Volume2 className="w-3 h-3" />}
        </button>
        <span className="inline-block min-w-0">{renderSvg()}</span>
      </span>
    );
  }

  const metaSegments: string[] = [];
  if (tab.title) metaSegments.push(tab.title);
  metaSegments.push(TAB_INSTRUMENT_LABELS[tab.instrument]);
  if (tab.explicitRhythmMeta || hasVariedRhythm) {
    metaSegments.push(`${effectiveTempo} BPM · ${effectiveTimeSig}`);
  }
  if (tab.transpositionMeta && tab.transpositionMeta.octavesShifted !== 0) {
    metaSegments.push('Octava ajustada');
  }

  return (
    <div
      className={`my-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-3.5 py-2.5 max-w-full ${className}`}
    >
      <div className="flex items-center justify-between gap-3 mb-1.5">
        <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] font-medium min-w-0 truncate">
          {metaSegments.map((seg, idx) => (
            <React.Fragment key={`${seg}-${idx}`}>
              {idx > 0 && <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>}
              <span className={idx === 0 && tab.title ? 'text-[var(--text-primary)] font-semibold' : ''}>
                {seg}
              </span>
            </React.Fragment>
          ))}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setWithMetronome((v) => !v);
            }}
            className={`px-2 py-1 rounded-md text-[10px] font-mono border transition-colors cursor-pointer ${
              withMetronome
                ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-bold'
                : 'bg-[var(--bg-surface)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            title="Activar pulso de metrónomo al oír el punteo"
          >
            Pulso
          </button>

          <button
            type="button"
            onClick={handleTogglePlay}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer shrink-0 ${
              isPlaying
                ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)]'
            }`}
            title={
              isPlaying
                ? 'Detener reproducción del punteo'
                : `Escuchar punteo a ${effectiveTempo} BPM (${effectiveTimeSig})`
            }
          >
            {isPlaying ? (
              <Square className="w-2.5 h-2.5 fill-current" />
            ) : (
              <Volume2 className="w-3 h-3" />
            )}
            <span>{isPlaying ? 'Detener' : 'Oír punteo'}</span>
          </button>
        </div>
      </div>

      <div ref={containerRef} className="overflow-x-auto pb-0.5">{renderSvg()}</div>
    </div>
  );
};
