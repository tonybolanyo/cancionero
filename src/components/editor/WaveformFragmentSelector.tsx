import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  CornerDownLeft,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import {
  MIN_FRAGMENT_DURATION_SEC,
  clampFragmentRange,
  chooseRulerTickStep,
  computeMaxZoomForDuration,
  computeWaveformWindowPeaks,
  formatRulerTime,
  formatTimecodeMs,
  getZoomWindow,
  parseTimecodeMs,
  roundToMs,
  stepZoomFactor
} from '../../lib/audio/timecode';

export type PreviewPlayMode = 'none' | 'fragment' | 'cursor';

export interface WaveformFragmentSelectorProps {
  audioBuffer: AudioBuffer;
  startSec: number;
  endSec: number;
  cursorSec: number;
  playMode: PreviewPlayMode;
  onChangeRange: (startSec: number, endSec: number) => void;
  onChangeCursor: (cursorSec: number) => void;
  onPlayFragment: () => void;
  onPlayFromCursor: () => void;
  onStopPlayback: () => void;
  initialLoopStart?: number | null;
  initialLoopEnd?: number | null;
}

const RULER_HEIGHT = 24;
const HANDLE_HIT_PX = 10;
const MAIN_WAVE_HEIGHT = 128;
const MINIMAP_HEIGHT = 36;

type DragMode =
  | { kind: 'start' }
  | { kind: 'end' }
  | { kind: 'move'; grabOffsetSec: number; spanSec: number }
  | { kind: 'sweep'; anchorSec: number; moved: boolean }
  | { kind: 'minimap'; grabOffsetSec: number }
  | null;

interface ThemeColors {
  canvasBg: string;
  rulerBg: string;
  gridLine: string;
  tickText: string;
  waveIdle: string;
  waveSelected: string;
  selectionTint: string;
  outsideDim: string;
  accent: string;
  cursor: string;
  markerText: string;
  border: string;
  isDark: boolean;
}

function readThemeColors(): ThemeColors {
  const root = document.documentElement;
  const isDark =
    root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark';
  const style = getComputedStyle(root);
  const accent = style.getPropertyValue('--accent-primary').trim() || '#d97706';

  if (isDark) {
    return {
      canvasBg: '#141210',
      rulerBg: '#1c1917',
      gridLine: 'rgba(255, 255, 255, 0.08)',
      tickText: '#a8a29e',
      waveIdle: 'rgba(168, 162, 158, 0.42)',
      waveSelected: accent,
      selectionTint: 'rgba(217, 119, 6, 0.16)',
      outsideDim: 'rgba(10, 8, 7, 0.46)',
      accent,
      cursor: '#f8fafc',
      markerText: '#ffffff',
      border: 'rgba(255, 255, 255, 0.14)',
      isDark: true
    };
  }

  return {
    canvasBg: '#faf8f4',
    rulerBg: '#f1ede4',
    gridLine: 'rgba(28, 25, 23, 0.09)',
    tickText: '#57534e',
    waveIdle: 'rgba(87, 83, 78, 0.36)',
    waveSelected: accent,
    selectionTint: 'rgba(217, 119, 6, 0.14)',
    outsideDim: 'rgba(28, 25, 23, 0.09)',
    accent,
    cursor: '#1c1917',
    markerText: '#ffffff',
    border: 'rgba(40, 30, 20, 0.14)',
    isDark: false
  };
}

function formatZoomBadge(zoom: number): string {
  if (zoom >= 10) return `${Math.round(zoom)}×`;
  return `${Number(zoom.toFixed(1))}×`;
}

export const WaveformFragmentSelector: React.FC<WaveformFragmentSelectorProps> = ({
  audioBuffer,
  startSec,
  endSec,
  cursorSec,
  playMode,
  onChangeRange,
  onChangeCursor,
  onPlayFragment,
  onPlayFromCursor,
  onStopPlayback,
  initialLoopStart = null,
  initialLoopEnd = null
}) => {
  const totalDuration = useMemo(
    () => roundToMs(audioBuffer?.duration ?? 0),
    [audioBuffer]
  );
  const maxZoom = useMemo(
    () => computeMaxZoomForDuration(totalDuration),
    [totalDuration]
  );

  const [zoomFactor, setZoomFactor] = useState<number>(1);
  const [viewCenterSec, setViewCenterSec] = useState<number>(totalDuration / 2);
  const [canvasWidth, setCanvasWidth] = useState<number>(720);
  const [themeVersion, setThemeVersion] = useState<number>(0);
  const [hoverCursorStyle, setHoverCursorStyle] = useState<string>('crosshair');

  // Controlled text states for MM:SS:mmm direct inputs
  const [startInput, setStartInput] = useState<string>(() => formatTimecodeMs(startSec));
  const [endInput, setEndInput] = useState<string>(() => formatTimecodeMs(endSec));
  const [startInputError, setStartInputError] = useState<string | null>(null);
  const [endInputError, setEndInputError] = useState<string | null>(null);
  const isEditingStartRef = useRef(false);
  const isEditingEndRef = useRef(false);

  const waveWrapRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragModeRef = useRef<DragMode>(null);

  // Sync view when a new audio buffer is loaded
  useEffect(() => {
    setZoomFactor(1);
    setViewCenterSec(totalDuration / 2);
  }, [audioBuffer, totalDuration]);

  // Keep MM:SS:mmm inputs synced when props update externally (unless user is typing in them)
  useEffect(() => {
    if (!isEditingStartRef.current) {
      setStartInput(formatTimecodeMs(startSec));
      setStartInputError(null);
    }
  }, [startSec]);

  useEffect(() => {
    if (!isEditingEndRef.current) {
      setEndInput(formatTimecodeMs(endSec));
      setEndInputError(null);
    }
  }, [endSec]);

  // Observe theme changes on <html> so canvas colors stay synced
  useEffect(() => {
    const observer = new MutationObserver(() => setThemeVersion((v) => v + 1));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme']
    });
    return () => observer.disconnect();
  }, []);

  // Measure container width with ResizeObserver for sharp HiDPI canvas drawing
  useEffect(() => {
    const el = waveWrapRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(240, Math.floor(el.clientWidth));
      setCanvasWidth(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const colors = useMemo(() => readThemeColors(), [themeVersion]);

  const zoomWindow = useMemo(
    () => getZoomWindow(totalDuration, zoomFactor, viewCenterSec),
    [totalDuration, zoomFactor, viewCenterSec]
  );

  // Follow playhead gently while playing when zoomed in
  useEffect(() => {
    if (playMode === 'none' || zoomFactor <= 1) return;
    const { viewStartSec, viewEndSec, visibleDurationSec } = zoomWindow;
    const margin = visibleDurationSec * 0.08;
    if (cursorSec > viewEndSec - margin) {
      setViewCenterSec(Math.min(totalDuration - visibleDurationSec / 2, cursorSec + visibleDurationSec * 0.35));
    } else if (cursorSec < viewStartSec + margin) {
      setViewCenterSec(Math.max(visibleDurationSec / 2, cursorSec - visibleDurationSec * 0.35));
    }
  }, [cursorSec, playMode, zoomFactor, totalDuration, zoomWindow]);

  // Cached full-track peaks for the overview minimap
  const overviewPeaks = useMemo(() => {
    if (totalDuration <= 0) return [];
    const cols = Math.min(1200, Math.max(300, canvasWidth));
    return computeWaveformWindowPeaks(audioBuffer, 0, totalDuration, cols);
  }, [audioBuffer, totalDuration, canvasWidth]);

  // Dynamic window peaks for crisp zoomed rendering down to individual milliseconds
  const windowPeaks = useMemo(() => {
    if (totalDuration <= 0) return [];
    const cols = Math.max(120, Math.min(2000, Math.floor(canvasWidth)));
    return computeWaveformWindowPeaks(
      audioBuffer,
      zoomWindow.viewStartSec,
      zoomWindow.viewEndSec,
      cols
    );
  }, [audioBuffer, totalDuration, zoomWindow.viewStartSec, zoomWindow.viewEndSec, canvasWidth]);

  const timeToX = useCallback(
    (t: number): number => {
      const span = zoomWindow.visibleDurationSec;
      if (span <= 0) return 0;
      return ((t - zoomWindow.viewStartSec) / span) * canvasWidth;
    },
    [zoomWindow, canvasWidth]
  );

  const xToTime = useCallback(
    (x: number): number => {
      const ratio = Math.max(0, Math.min(1, x / Math.max(1, canvasWidth)));
      return roundToMs(zoomWindow.viewStartSec + ratio * zoomWindow.visibleDurationSec);
    },
    [zoomWindow, canvasWidth]
  );

  // Draw main waveform canvas
  useEffect(() => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const width = canvasWidth;
    const height = RULER_HEIGHT + MAIN_WAVE_HEIGHT;

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Backgrounds
    ctx.fillStyle = colors.canvasBg;
    ctx.fillRect(0, RULER_HEIGHT, width, MAIN_WAVE_HEIGHT);
    ctx.fillStyle = colors.rulerBg;
    ctx.fillRect(0, 0, width, RULER_HEIGHT);

    // Ruler border
    ctx.strokeStyle = colors.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, RULER_HEIGHT - 0.5);
    ctx.lineTo(width, RULER_HEIGHT - 0.5);
    ctx.stroke();

    // Adaptive ruler ticks & faint vertical grid lines
    const { majorStepSec, minorDivisions, showMs, showTenths } = chooseRulerTickStep(
      zoomWindow.visibleDurationSec
    );
    const firstMajor = Math.floor(zoomWindow.viewStartSec / majorStepSec) * majorStepSec;
    const minorStep = majorStepSec / minorDivisions;

    ctx.font = '500 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (let t = firstMajor; t <= zoomWindow.viewEndSec + majorStepSec; t += minorStep) {
      if (t < zoomWindow.viewStartSec - 0.0001 || t > zoomWindow.viewEndSec + 0.0001) continue;
      const x = Math.round(timeToX(t)) + 0.5;
      const nearestMajor = Math.round(t / majorStepSec) * majorStepSec;
      const isMajor = Math.abs(t - nearestMajor) < minorStep * 0.15;

      if (isMajor) {
        ctx.strokeStyle = colors.gridLine;
        ctx.beginPath();
        ctx.moveTo(x, RULER_HEIGHT);
        ctx.lineTo(x, height);
        ctx.stroke();

        ctx.strokeStyle = colors.tickText;
        ctx.beginPath();
        ctx.moveTo(x, RULER_HEIGHT - 7);
        ctx.lineTo(x, RULER_HEIGHT);
        ctx.stroke();

        const label = formatRulerTime(nearestMajor, showMs, showTenths);
        ctx.fillStyle = colors.tickText;
        const textX = Math.min(width - 48, x + 3);
        ctx.fillText(label, Math.max(2, textX), RULER_HEIGHT / 2 - 1);
      } else {
        ctx.strokeStyle = colors.gridLine;
        ctx.beginPath();
        ctx.moveTo(x, RULER_HEIGHT - 4);
        ctx.lineTo(x, RULER_HEIGHT);
        ctx.stroke();
      }
    }

    // Center zero-crossing line
    const midY = RULER_HEIGHT + MAIN_WAVE_HEIGHT / 2;
    ctx.strokeStyle = colors.gridLine;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(midY) + 0.5);
    ctx.lineTo(width, Math.round(midY) + 0.5);
    ctx.stroke();

    // Region highlight behind waveform
    const rawSelX1 = timeToX(startSec);
    const rawSelX2 = timeToX(endSec);
    const clampedX1 = Math.max(0, Math.min(width, rawSelX1));
    const clampedX2 = Math.max(0, Math.min(width, rawSelX2));

    if (clampedX2 > clampedX1) {
      ctx.fillStyle = colors.selectionTint;
      ctx.fillRect(clampedX1, RULER_HEIGHT, clampedX2 - clampedX1, MAIN_WAVE_HEIGHT);
    }

    // Draw waveform peaks (selected range in accent, outside in muted neutral)
    const halfAmp = MAIN_WAVE_HEIGHT * 0.44;
    const peakCount = windowPeaks.length;
    const colW = width / Math.max(1, peakCount);

    for (let i = 0; i < peakCount; i++) {
      const p = windowPeaks[i];
      const x = i * colW;
      const inSelection = x >= rawSelX1 && x <= rawSelX2;
      const yTop = midY - Math.max(0.015, p.max) * halfAmp;
      const yBot = midY - Math.min(-0.015, p.min) * halfAmp;
      const barH = Math.max(1.5, yBot - yTop);
      ctx.fillStyle = inSelection ? colors.waveSelected : colors.waveIdle;
      ctx.fillRect(x, yTop, Math.max(1, colW - (colW >= 2.5 ? 0.5 : 0)), barH);
    }

    // Dim outside selected region slightly for strong focal contrast
    if (clampedX1 > 0) {
      ctx.fillStyle = colors.outsideDim;
      ctx.fillRect(0, RULER_HEIGHT, clampedX1, MAIN_WAVE_HEIGHT);
    }
    if (clampedX2 < width) {
      ctx.fillStyle = colors.outsideDim;
      ctx.fillRect(clampedX2, RULER_HEIGHT, width - clampedX2, MAIN_WAVE_HEIGHT);
    }

    // Start & End boundary lines + draggable flags
    const drawMarker = (x: number, label: 'I' | 'F', side: 'left' | 'right') => {
      if (x < -12 || x > width + 12) return;
      const drawX = Math.round(x) + 0.5;
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(drawX, RULER_HEIGHT);
      ctx.lineTo(drawX, height);
      ctx.stroke();

      // Top grab flag on ruler
      const flagW = 14;
      const flagH = 16;
      const flagX = side === 'left' ? drawX : drawX - flagW;
      ctx.fillStyle = colors.accent;
      ctx.beginPath();
      ctx.roundRect(flagX, RULER_HEIGHT - flagH, flagW, flagH, 3);
      ctx.fill();

      ctx.fillStyle = colors.markerText;
      ctx.font = '700 9px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, flagX + flagW / 2, RULER_HEIGHT - flagH / 2 + 0.5);

      // Subtle bottom grip tab
      const gripW = 8;
      const gripH = 12;
      const gripX = side === 'left' ? drawX : drawX - gripW;
      ctx.fillStyle = colors.accent;
      ctx.fillRect(gripX, height - gripH, gripW, gripH);
    };

    drawMarker(rawSelX1, 'I', 'left');
    drawMarker(rawSelX2, 'F', 'right');

    // Playhead / Cursor line
    const cursorX = timeToX(cursorSec);
    if (cursorX >= -4 && cursorX <= width + 4) {
      const cx = Math.round(cursorX) + 0.5;
      ctx.strokeStyle = colors.cursor;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(cx, 2);
      ctx.lineTo(cx, height);
      ctx.stroke();

      // Top diamond head
      ctx.fillStyle = colors.cursor;
      ctx.beginPath();
      ctx.moveTo(cx, 10);
      ctx.lineTo(cx - 5, 2);
      ctx.lineTo(cx + 5, 2);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }, [
    canvasWidth,
    colors,
    cursorSec,
    endSec,
    startSec,
    timeToX,
    windowPeaks,
    zoomWindow
  ]);

  // Draw minimap canvas when zoomed in
  useEffect(() => {
    if (zoomFactor <= 1) return;
    const canvas = minimapCanvasRef.current;
    if (!canvas || totalDuration <= 0) return;

    const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const width = canvasWidth;
    const height = MINIMAP_HEIGHT;

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    ctx.fillStyle = colors.rulerBg;
    ctx.fillRect(0, 0, width, height);

    const midY = height / 2;
    const halfAmp = height * 0.4;
    const count = overviewPeaks.length;
    const colW = width / Math.max(1, count);

    const selX1 = (startSec / totalDuration) * width;
    const selX2 = (endSec / totalDuration) * width;

    ctx.fillStyle = colors.selectionTint;
    ctx.fillRect(selX1, 0, Math.max(2, selX2 - selX1), height);

    for (let i = 0; i < count; i++) {
      const p = overviewPeaks[i];
      const x = i * colW;
      const inSel = x >= selX1 && x <= selX2;
      const yTop = midY - Math.max(0.02, p.max) * halfAmp;
      const yBot = midY - Math.min(-0.02, p.min) * halfAmp;
      ctx.fillStyle = inSel ? colors.waveSelected : colors.waveIdle;
      ctx.fillRect(x, yTop, Math.max(1, colW), Math.max(1, yBot - yTop));
    }

    // Current viewport indicator box
    const vx1 = (zoomWindow.viewStartSec / totalDuration) * width;
    const vx2 = (zoomWindow.viewEndSec / totalDuration) * width;
    ctx.fillStyle = colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(28,25,23,0.08)';
    ctx.fillRect(vx1, 0, Math.max(6, vx2 - vx1), height);
    ctx.strokeStyle = colors.cursor;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(vx1 + 0.75, 0.75, Math.max(6, vx2 - vx1) - 1.5, height - 1.5);

    // Cursor tick
    const cx = (cursorSec / totalDuration) * width;
    ctx.strokeStyle = colors.accent;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, height);
    ctx.stroke();

    ctx.restore();
  }, [
    canvasWidth,
    colors,
    cursorSec,
    endSec,
    overviewPeaks,
    startSec,
    totalDuration,
    zoomFactor,
    zoomWindow
  ]);

  // Pointer helpers for main waveform canvas
  const getCanvasPointerX = (clientX: number, el: HTMLCanvasElement): number => {
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(rect.width, clientX - rect.left));
  };

  const applyRange = useCallback(
    (nextStart: number, nextEnd: number) => {
      const clamped = clampFragmentRange(
        nextStart,
        nextEnd,
        totalDuration,
        MIN_FRAGMENT_DURATION_SEC
      );
      onChangeRange(clamped.startSec, clamped.endSec);
    },
    [onChangeRange, totalDuration]
  );

  const handleMainPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    canvas.focus({ preventScroll: true });

    const x = getCanvasPointerX(e.clientX, canvas);
    const t = xToTime(x);
    const startX = timeToX(startSec);
    const endX = timeToX(endSec);

    const distStart = Math.abs(x - startX);
    const distEnd = Math.abs(x - endX);

    if (distStart <= HANDLE_HIT_PX && distStart <= distEnd) {
      dragModeRef.current = { kind: 'start' };
      setHoverCursorStyle('ew-resize');
    } else if (distEnd <= HANDLE_HIT_PX) {
      dragModeRef.current = { kind: 'end' };
      setHoverCursorStyle('ew-resize');
    } else if (x > startX + HANDLE_HIT_PX && x < endX - HANDLE_HIT_PX && e.shiftKey) {
      dragModeRef.current = {
        kind: 'move',
        grabOffsetSec: t - startSec,
        spanSec: Math.max(MIN_FRAGMENT_DURATION_SEC, endSec - startSec)
      };
      setHoverCursorStyle('grabbing');
    } else {
      dragModeRef.current = { kind: 'sweep', anchorSec: t, moved: false };
      onChangeCursor(t);
    }

    canvas.setPointerCapture(e.pointerId);
  };

  const handleMainPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    if (!canvas) return;
    const x = getCanvasPointerX(e.clientX, canvas);
    const t = xToTime(x);

    const drag = dragModeRef.current;
    if (!drag) {
      const startX = timeToX(startSec);
      const endX = timeToX(endSec);
      if (Math.abs(x - startX) <= HANDLE_HIT_PX || Math.abs(x - endX) <= HANDLE_HIT_PX) {
        setHoverCursorStyle('ew-resize');
      } else if (e.shiftKey && x > startX && x < endX) {
        setHoverCursorStyle('grab');
      } else {
        setHoverCursorStyle('crosshair');
      }
      return;
    }

    if (drag.kind === 'start') {
      const nextStart = Math.max(0, Math.min(endSec - MIN_FRAGMENT_DURATION_SEC, t));
      applyRange(nextStart, endSec);
      onChangeCursor(nextStart);
    } else if (drag.kind === 'end') {
      const nextEnd = Math.min(totalDuration, Math.max(startSec + MIN_FRAGMENT_DURATION_SEC, t));
      applyRange(startSec, nextEnd);
      onChangeCursor(nextEnd);
    } else if (drag.kind === 'move') {
      const nextStart = Math.max(0, Math.min(totalDuration - drag.spanSec, t - drag.grabOffsetSec));
      applyRange(nextStart, nextStart + drag.spanSec);
      onChangeCursor(nextStart);
    } else if (drag.kind === 'sweep') {
      const anchorX = timeToX(drag.anchorSec);
      if (!drag.moved && Math.abs(x - anchorX) > 6) {
        drag.moved = true;
      }
      if (drag.moved) {
        const s = Math.min(drag.anchorSec, t);
        const en = Math.max(drag.anchorSec, t);
        applyRange(s, Math.max(s + MIN_FRAGMENT_DURATION_SEC, en));
        onChangeCursor(t);
      } else {
        onChangeCursor(t);
      }
    }
  };

  const handleMainPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    dragModeRef.current = null;
    setHoverCursorStyle('crosshair');
  };

  // Wheel zooming anchored at cursor (and horizontal pan with Shift+wheel or deltaX)
  const handleMainWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const canvas = mainCanvasRef.current;
    if (!canvas || totalDuration <= 0) return;

    // Horizontal pan (trackpad or Shift+wheel)
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || (e.shiftKey && zoomFactor > 1)) {
      e.preventDefault();
      const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      const panSec = (deltaPx / Math.max(1, canvasWidth)) * zoomWindow.visibleDurationSec;
      const half = zoomWindow.visibleDurationSec / 2;
      setViewCenterSec((prev) => Math.max(half, Math.min(totalDuration - half, prev + panSec)));
      return;
    }

    e.preventDefault();
    const x = getCanvasPointerX(e.clientX, canvas);
    const ratio = x / Math.max(1, canvasWidth);
    const anchorSec = zoomWindow.viewStartSec + ratio * zoomWindow.visibleDurationSec;
    const direction = e.deltaY < 0 ? 'in' : 'out';
    const nextZoom = stepZoomFactor(zoomFactor, direction, maxZoom);
    const nextVisible = totalDuration / nextZoom;
    const nextStart = anchorSec - ratio * nextVisible;
    setZoomFactor(nextZoom);
    setViewCenterSec(nextStart + nextVisible / 2);
  };

  // Minimap drag to pan viewport smoothly
  const handleMinimapPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = minimapCanvasRef.current;
    if (!canvas || totalDuration <= 0) return;
    const x = getCanvasPointerX(e.clientX, canvas);
    const clickSec = (x / Math.max(1, canvasWidth)) * totalDuration;
    const inViewport =
      clickSec >= zoomWindow.viewStartSec && clickSec <= zoomWindow.viewEndSec;
    const grabOffsetSec = inViewport ? clickSec - viewCenterSec : 0;
    dragModeRef.current = { kind: 'minimap', grabOffsetSec };
    if (!inViewport) {
      setViewCenterSec(clickSec);
    }
    canvas.setPointerCapture(e.pointerId);
  };

  const handleMinimapPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragModeRef.current;
    const canvas = minimapCanvasRef.current;
    if (!drag || drag.kind !== 'minimap' || !canvas) return;
    const x = getCanvasPointerX(e.clientX, canvas);
    const t = (x / Math.max(1, canvasWidth)) * totalDuration;
    setViewCenterSec(t - drag.grabOffsetSec);
  };

  const handleMinimapPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = minimapCanvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    dragModeRef.current = null;
  };

  // Zoom button actions
  const handleZoomStep = (direction: 'in' | 'out') => {
    const nextZoom = stepZoomFactor(zoomFactor, direction, maxZoom);
    setZoomFactor(nextZoom);
    // Anchor around current cursor when zooming in so fine adjustments stay centered
    const anchor =
      cursorSec >= zoomWindow.viewStartSec && cursorSec <= zoomWindow.viewEndSec
        ? cursorSec
        : (startSec + endSec) / 2;
    setViewCenterSec(anchor);
  };

  const handleFitSelection = () => {
    if (totalDuration <= 0) return;
    const span = Math.max(MIN_FRAGMENT_DURATION_SEC, endSec - startSec);
    const padded = Math.min(totalDuration, span * 1.4);
    const nextZoom = Math.max(1, Math.min(maxZoom, totalDuration / padded));
    setZoomFactor(nextZoom);
    setViewCenterSec((startSec + endSec) / 2);
  };

  const handleFitAll = () => {
    setZoomFactor(1);
    setViewCenterSec(totalDuration / 2);
  };

  // Step cursor backward / forward by exact delta (ms, s, 10s)
  const stepCursor = (deltaSec: number) => {
    const next = roundToMs(Math.max(0, Math.min(totalDuration, cursorSec + deltaSec)));
    onChangeCursor(next);
    if (zoomFactor > 1) {
      const { viewStartSec, viewEndSec, visibleDurationSec } = zoomWindow;
      const margin = visibleDurationSec * 0.1;
      if (next < viewStartSec + margin || next > viewEndSec - margin) {
        setViewCenterSec(next);
      }
    }
  };

  // Mark Start / Mark End at current playhead position
  const handleMarkStartHere = () => {
    if (cursorSec >= endSec - MIN_FRAGMENT_DURATION_SEC) {
      const nextEnd = Math.min(totalDuration, roundToMs(cursorSec + MIN_FRAGMENT_DURATION_SEC));
      const nextStart =
        nextEnd - cursorSec < MIN_FRAGMENT_DURATION_SEC
          ? Math.max(0, roundToMs(nextEnd - MIN_FRAGMENT_DURATION_SEC))
          : cursorSec;
      applyRange(nextStart, nextEnd);
    } else {
      applyRange(cursorSec, endSec);
    }
  };

  const handleMarkEndHere = () => {
    if (cursorSec <= startSec + MIN_FRAGMENT_DURATION_SEC) {
      const nextStart = Math.max(0, roundToMs(cursorSec - MIN_FRAGMENT_DURATION_SEC));
      const nextEnd =
        cursorSec - nextStart < MIN_FRAGMENT_DURATION_SEC
          ? Math.min(totalDuration, roundToMs(nextStart + MIN_FRAGMENT_DURATION_SEC))
          : cursorSec;
      applyRange(nextStart, nextEnd);
    } else {
      applyRange(startSec, cursorSec);
    }
  };

  const handleJumpTo = (targetSec: number) => {
    const safe = roundToMs(Math.max(0, Math.min(totalDuration, targetSec)));
    onChangeCursor(safe);
    if (zoomFactor > 1) {
      setViewCenterSec(safe);
    }
  };

  // Direct MM:SS:mmm input commit handlers
  const commitStartInput = () => {
    isEditingStartRef.current = false;
    const parsed = parseTimecodeMs(startInput);
    if (parsed === null) {
      setStartInputError('Usa mm:ss:mmm (ej. 00:12:350)');
      setStartInput(formatTimecodeMs(startSec));
      return;
    }
    setStartInputError(null);
    const clamped = Math.max(0, Math.min(totalDuration - MIN_FRAGMENT_DURATION_SEC, parsed));
    const nextEnd = clamped >= endSec - MIN_FRAGMENT_DURATION_SEC
      ? Math.min(totalDuration, roundToMs(clamped + MIN_FRAGMENT_DURATION_SEC))
      : endSec;
    applyRange(clamped, nextEnd);
    onChangeCursor(clamped);
    setStartInput(formatTimecodeMs(clamped));
  };

  const commitEndInput = () => {
    isEditingEndRef.current = false;
    const parsed = parseTimecodeMs(endInput);
    if (parsed === null) {
      setEndInputError('Usa mm:ss:mmm (ej. 00:28:500)');
      setEndInput(formatTimecodeMs(endSec));
      return;
    }
    setEndInputError(null);
    const clamped = Math.max(MIN_FRAGMENT_DURATION_SEC, Math.min(totalDuration, parsed));
    const nextStart = clamped <= startSec + MIN_FRAGMENT_DURATION_SEC
      ? Math.max(0, roundToMs(clamped - MIN_FRAGMENT_DURATION_SEC))
      : startSec;
    applyRange(nextStart, clamped);
    onChangeCursor(clamped);
    setEndInput(formatTimecodeMs(clamped));
  };

  // Keyboard shortcuts when canvas/waveform has focus
  const handleWaveformKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (e.key === ' ') {
      e.preventDefault();
      if (playMode !== 'none') onStopPlayback();
      else onPlayFragment();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const sign = e.key === 'ArrowRight' ? 1 : -1;
      const step =
        e.altKey && e.shiftKey
          ? 0.001
          : e.altKey
          ? 0.01
          : e.shiftKey
          ? 10
          : 1;
      stepCursor(sign * step);
    } else if (e.key === 'i' || e.key === 'I' || e.key === '[') {
      e.preventDefault();
      handleMarkStartHere();
    } else if (e.key === 'o' || e.key === 'O' || e.key === ']') {
      e.preventDefault();
      handleMarkEndHere();
    } else if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      handleZoomStep('in');
    } else if (e.key === '-' || e.key === '_') {
      e.preventDefault();
      handleZoomStep('out');
    }
  };

  const fragmentDuration = Math.max(0, roundToMs(endSec - startSec));
  const hasAbLoop =
    initialLoopStart !== null &&
    initialLoopEnd !== null &&
    initialLoopEnd > initialLoopStart;

  const backSteps: Array<{ label: string; delta: number; title: string }> = [
    { label: '−10s', delta: -10, title: 'Retroceder 10 segundos' },
    { label: '−1s', delta: -1, title: 'Retroceder 1 segundo' },
    { label: '−100ms', delta: -0.1, title: 'Retroceder 100 milisegundos' },
    { label: '−10ms', delta: -0.01, title: 'Retroceder 10 milisegundos' },
    { label: '−1ms', delta: -0.001, title: 'Retroceder 1 milisegundo' }
  ];

  const forwardSteps: Array<{ label: string; delta: number; title: string }> = [
    { label: '+1ms', delta: 0.001, title: 'Avanzar 1 milisegundo' },
    { label: '+10ms', delta: 0.01, title: 'Avanzar 10 milisegundos' },
    { label: '+100ms', delta: 0.1, title: 'Avanzar 100 milisegundos' },
    { label: '+1s', delta: 1, title: 'Avanzar 1 segundo' },
    { label: '+10s', delta: 10, title: 'Avanzar 10 segundos' }
  ];

  return (
    <div className="space-y-3">
      {/* Row 1: Direct MM:SS:mmm Timecode Inputs & Live Cursor Readout */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
        <div className="sm:col-span-4 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="tab-frag-start-tc"
              className="text-[11px] font-semibold text-[var(--text-secondary)]"
            >
              Inicio (min:seg:ms)
            </label>
            <button
              type="button"
              onClick={() => handleJumpTo(startSec)}
              className="text-[10px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
              title="Llevar el cursor al inicio del fragmento"
            >
              Ir al inicio
            </button>
          </div>
          <input
            id="tab-frag-start-tc"
            type="text"
            inputMode="numeric"
            value={startInput}
            placeholder="00:00:000"
            onFocus={() => {
              isEditingStartRef.current = true;
            }}
            onChange={(e) => {
              setStartInput(e.target.value);
              if (startInputError) setStartInputError(null);
            }}
            onBlur={commitStartInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                isEditingStartRef.current = false;
                setStartInput(formatTimecodeMs(startSec));
                setStartInputError(null);
                e.currentTarget.blur();
              }
            }}
            className={`w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-border)] ${
              startInputError
                ? 'border-rose-500'
                : 'border-[var(--border-subtle)] focus:border-[var(--accent-primary)]'
            }`}
          />
          {startInputError && (
            <p className="text-[10px] text-rose-600 dark:text-rose-400">{startInputError}</p>
          )}
        </div>

        <div className="sm:col-span-4 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="tab-frag-end-tc"
              className="text-[11px] font-semibold text-[var(--text-secondary)]"
            >
              Fin (min:seg:ms)
            </label>
            <button
              type="button"
              onClick={() => handleJumpTo(endSec)}
              className="text-[10px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer whitespace-nowrap shrink-0"
              title="Llevar el cursor al final del fragmento"
            >
              Ir al fin
            </button>
          </div>
          <input
            id="tab-frag-end-tc"
            type="text"
            inputMode="numeric"
            value={endInput}
            placeholder="00:16:000"
            onFocus={() => {
              isEditingEndRef.current = true;
            }}
            onChange={(e) => {
              setEndInput(e.target.value);
              if (endInputError) setEndInputError(null);
            }}
            onBlur={commitEndInput}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                isEditingEndRef.current = false;
                setEndInput(formatTimecodeMs(endSec));
                setEndInputError(null);
                e.currentTarget.blur();
              }
            }}
            className={`w-full px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-border)] ${
              endInputError
                ? 'border-rose-500'
                : 'border-[var(--border-subtle)] focus:border-[var(--accent-primary)]'
            }`}
          />
          {endInputError && (
            <p className="text-[10px] text-rose-600 dark:text-rose-400">{endInputError}</p>
          )}
        </div>

        {/* Unboxed numeric metadata: Cursor & Fragment Length */}
        <div className="sm:col-span-4 flex flex-wrap sm:flex-col items-baseline sm:items-end justify-between gap-x-3 gap-y-0.5 pb-1">
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            Cursor:{' '}
            <span className="font-mono font-semibold text-[var(--text-primary)]">
              {formatTimecodeMs(cursorSec)}
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
            Fragmento:{' '}
            <span className="font-mono font-semibold text-[var(--accent-primary)]">
              {formatTimecodeMs(fragmentDuration)}
            </span>
            <span aria-hidden="true"> / </span>
            <span className="font-mono">{formatTimecodeMs(totalDuration)}</span>
          </div>
        </div>
      </div>

      {/* Row 2: Zoom & Range Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={zoomFactor <= 1}
            onClick={() => handleZoomStep('out')}
            aria-label="Alejar forma de onda"
            title="Alejar zoom (−)"
            className="p-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] font-semibold tabular-nums text-[var(--text-primary)]">
            {formatZoomBadge(zoomFactor)}
          </span>
          <button
            type="button"
            disabled={zoomFactor >= maxZoom}
            onClick={() => handleZoomStep('in')}
            aria-label="Acercar forma de onda"
            title="Acercar zoom (+)"
            className="p-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={handleFitSelection}
            className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            title="Ajustar vista al fragmento seleccionado"
          >
            <Maximize2 className="w-3 h-3" />
            <span>Ver selección</span>
          </button>

          {zoomFactor > 1 && (
            <button
              type="button"
              onClick={handleFitAll}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              title="Mostrar la pista completa"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Todo</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="hidden md:inline text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
            Vista {formatTimecodeMs(zoomWindow.viewStartSec)} – {formatTimecodeMs(zoomWindow.viewEndSec)}
          </span>

          {hasAbLoop && (
            <button
              type="button"
              onClick={() => {
                applyRange(initialLoopStart!, initialLoopEnd!);
                onChangeCursor(roundToMs(initialLoopStart!));
              }}
              className="px-2 py-1 rounded-md bg-[var(--accent-subtle)] border border-[var(--accent-border)] text-[var(--accent-primary)] text-[11px] font-semibold cursor-pointer whitespace-nowrap shrink-0"
            >
              Usar bucle A-B
            </button>
          )}

          <button
            type="button"
            onClick={() => applyRange(0, totalDuration)}
            className="px-2 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            title="Seleccionar toda la duración del audio"
          >
            Pista completa
          </button>
        </div>
      </div>

      {/* Row 3: Interactive Waveform Canvas + Minimap */}
      <div
        ref={waveWrapRef}
        className="w-full rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-canvas)] select-none"
      >
        <canvas
          ref={mainCanvasRef}
          tabIndex={0}
          role="application"
          aria-label="Selector interactivo de forma de onda. Arrastra los marcadores I y F para delimitar inicio y fin, o usa las flechas y las teclas I y O."
          onPointerDown={handleMainPointerDown}
          onPointerMove={handleMainPointerMove}
          onPointerUp={handleMainPointerUp}
          onPointerCancel={handleMainPointerUp}
          onWheel={handleMainWheel}
          onKeyDown={handleWaveformKeyDown}
          onDoubleClick={() => {
            if (zoomFactor < 8) handleZoomStep('in');
            else handleFitAll();
          }}
          style={{ cursor: hoverCursorStyle, touchAction: 'none' }}
          className="block w-full focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[var(--accent-primary)]"
        />

        {zoomFactor > 1 && (
          <div className="border-t border-[var(--border-subtle)]">
            <canvas
              ref={minimapCanvasRef}
              onPointerDown={handleMinimapPointerDown}
              onPointerMove={handleMinimapPointerMove}
              onPointerUp={handleMinimapPointerUp}
              onPointerCancel={handleMinimapPointerUp}
              title="Arrastra para desplazarte por la pista completa"
              style={{ cursor: 'ew-resize', touchAction: 'none' }}
              className="block w-full"
            />
          </div>
        )}
      </div>

      {/* Row 4: Marker Actions & Precision Transport Stepping */}
      <div className="flex flex-col gap-2">
        {/* Step Back | Playback | Step Forward */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Retroceder cursor">
            {backSteps.map((st) => (
              <button
                key={st.label}
                type="button"
                onClick={() => stepCursor(st.delta)}
                title={st.title}
                className="px-1.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] font-mono text-[11px] font-medium tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                {st.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => (playMode === 'fragment' ? onStopPlayback() : onPlayFragment())}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                playMode === 'fragment'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'bg-[var(--bg-surface)] border border-[var(--accent-border)] text-[var(--accent-primary)] hover:bg-[var(--accent-subtle)]'
              }`}
              title="Reproducir únicamente el fragmento seleccionado (Espacio)"
            >
              {playMode === 'fragment' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{playMode === 'fragment' ? 'Detener' : 'Oír fragmento'}</span>
            </button>

            <button
              type="button"
              onClick={() => (playMode === 'cursor' ? onStopPlayback() : onPlayFromCursor())}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                playMode === 'cursor'
                  ? 'bg-[var(--accent-primary)] text-[var(--accent-text)]'
                  : 'bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent-primary)]'
              }`}
              title="Reproducir desde la posición actual del cursor"
            >
              {playMode === 'cursor' ? <Pause className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>Desde cursor</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Avanzar cursor">
            {forwardSteps.map((st) => (
              <button
                key={st.label}
                type="button"
                onClick={() => stepCursor(st.delta)}
                title={st.title}
                className="px-1.5 py-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] font-mono text-[11px] font-medium tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              >
                {st.label}
              </button>
            ))}
          </div>
        </div>

        {/* Mark Start / Mark End + Quiet Hint */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleMarkStartHere}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--accent-border)] hover:bg-[var(--accent-subtle)] text-[var(--text-primary)] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              title="Establece el inicio del fragmento en la posición actual del cursor (Tecla I o [)"
            >
              <ArrowLeftToLine className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Marcar inicio</span>
              <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                ({formatTimecodeMs(cursorSec)})
              </span>
            </button>

            <button
              type="button"
              onClick={handleMarkEndHere}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--bg-surface)] border border-[var(--accent-border)] hover:bg-[var(--accent-subtle)] text-[var(--text-primary)] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors"
              title="Establece el fin del fragmento en la posición actual del cursor (Tecla O o ])"
            >
              <ArrowRightToLine className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Marcar fin</span>
              <span className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                ({formatTimecodeMs(cursorSec)})
              </span>
            </button>
          </div>

          <span className="text-[10px] text-[var(--text-muted)] inline-flex items-center gap-1">
            <CornerDownLeft className="w-3 h-3 shrink-0" />
            <span>
              Arrastra <strong className="text-[var(--text-secondary)]">I / F</strong> o la onda · Rueda para zoom · Teclas{' '}
              <strong className="font-mono text-[var(--text-secondary)]">I</strong> /{' '}
              <strong className="font-mono text-[var(--text-secondary)]">O</strong>
            </span>
          </span>
        </div>
      </div>
    </div>
  );
};
