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
  maxWidth?: number;
  compact?: boolean;
  className?: string;
}

export const TabDiagramBlock: React.FC<TabDiagramBlockProps> = ({
  tab,
  tempo = 96,
  maxWidth,
  compact = false,
  className = ''
}) => {
  const isInline = compact || tab.sourceFormat === 'inline';
  const effectiveMaxWidth = maxWidth ?? (isInline ? 280 : 640);

  const [isPlaying, setIsPlaying] = useState(false);
  const [activeColumnIdx, setActiveColumnIdx] = useState<number | null>(null);
  const handleRef = useRef<TabPlaybackHandle | null>(null);

  useEffect(() => {
    return () => {
      handleRef.current?.stop();
      handleRef.current = null;
    };
  }, [tab.id, tab.rawSource]);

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
        systemGap: isInline ? 8 : 14,
        fontSize: isInline ? 9.5 : 11
      }),
    [tab, effectiveMaxWidth, isInline]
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
      tempo,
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
                y={sys.topY - 5}
                width={16}
                height={sys.bottomY - sys.topY + 10}
                rx={4}
                fill="var(--accent-subtle)"
                stroke="var(--accent-primary)"
                strokeWidth={0.9}
              />
            )}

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
          title={isPlaying ? 'Detener punteo' : 'Escuchar punteo'}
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

        <button
          type="button"
          onClick={handleTogglePlay}
          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors cursor-pointer shrink-0 ${
            isPlaying
              ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-semibold'
              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] border border-[var(--border-subtle)]'
          }`}
          title={isPlaying ? 'Detener reproducción del punteo' : 'Escuchar punteo'}
        >
          {isPlaying ? (
            <Square className="w-2.5 h-2.5 fill-current" />
          ) : (
            <Volume2 className="w-3 h-3" />
          )}
          <span>{isPlaying ? 'Detener' : 'Oír punteo'}</span>
        </button>
      </div>

      <div className="overflow-x-auto pb-0.5">{renderSvg()}</div>
    </div>
  );
};
