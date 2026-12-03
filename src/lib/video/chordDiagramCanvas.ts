import {
  getChordVoicing,
  InstrumentType,
  FrettedVoicing,
  PianoVoicing
} from '../music/chordDiagrams';
import { VideoColorPalette } from './types';

function drawFrettedDiagram(
  ctx: CanvasRenderingContext2D,
  voicing: FrettedVoicing,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: VideoColorPalette
): void {
  const stringCount = voicing.frets.length;
  const fretRows = 4;

  const padX = w * 0.16;
  const padTop = h * 0.18;
  const padBottom = h * 0.12;
  const gridW = w - padX * 2;
  const gridH = h - padTop - padBottom;
  if (gridW <= 12 || gridH <= 12) return;

  const stringSpacing = gridW / Math.max(1, stringCount - 1);
  const fretSpacing = gridH / fretRows;

  // Nut or base fret indicator
  if (voicing.baseFret <= 1) {
    ctx.fillStyle = palette.textPrimary;
    ctx.fillRect(x + padX - 1, y + padTop - 2.5, gridW + 2, 4);
  } else {
    ctx.font = `700 ${Math.max(10, Math.round(h * 0.13))}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.chordAccent;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${voicing.baseFret}fr`, x + padX - 6, y + padTop + fretSpacing * 0.5);
  }

  // Horizontal frets
  ctx.strokeStyle = palette.surfaceBorder;
  ctx.lineWidth = 1.4;
  for (let f = 0; f <= fretRows; f++) {
    const fy = y + padTop + f * fretSpacing;
    ctx.beginPath();
    ctx.moveTo(x + padX, fy);
    ctx.lineTo(x + padX + gridW, fy);
    ctx.stroke();
  }

  // Vertical strings
  for (let s = 0; s < stringCount; s++) {
    const sx = x + padX + s * stringSpacing;
    ctx.beginPath();
    ctx.moveTo(sx, y + padTop);
    ctx.lineTo(sx, y + padTop + gridH);
    ctx.strokeStyle = palette.textMuted;
    ctx.lineWidth = Math.max(1, 2.2 - s * 0.22);
    ctx.stroke();
  }

  // Optional barre
  if (voicing.barre && voicing.barre >= voicing.baseFret) {
    const relBarre = voicing.barre - voicing.baseFret + 1;
    if (relBarre >= 1 && relBarre <= fretRows) {
      const by = y + padTop + (relBarre - 0.5) * fretSpacing;
      const barreIndices = voicing.frets
        .map((fr, idx) => (fr === voicing.barre ? idx : -1))
        .filter((idx) => idx >= 0);
      if (barreIndices.length >= 2) {
        const firstX = x + padX + barreIndices[0] * stringSpacing;
        const lastX = x + padX + barreIndices[barreIndices.length - 1] * stringSpacing;
        const barH = Math.min(fretSpacing * 0.52, stringSpacing * 0.65);
        ctx.fillStyle = palette.primary;
        ctx.beginPath();
        ctx.roundRect(firstX - barH * 0.45, by - barH * 0.5, lastX - firstX + barH * 0.9, barH, barH * 0.5);
        ctx.fill();
      }
    }
  }

  // Finger dots + O / X markers
  const dotRadius = Math.min(stringSpacing * 0.34, fretSpacing * 0.34, 9);
  const markerFontSize = Math.max(9, Math.round(h * 0.11));
  ctx.font = `700 ${markerFontSize}px "JetBrains Mono", monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';

  voicing.frets.forEach((fret, sIdx) => {
    const sx = x + padX + sIdx * stringSpacing;
    if (fret === -1) {
      ctx.fillStyle = palette.textMuted;
      ctx.fillText('×', sx, y + padTop - 4);
    } else if (fret === 0) {
      ctx.strokeStyle = palette.textSecondary;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(sx, y + padTop - Math.max(6, dotRadius * 0.75), Math.max(3, dotRadius * 0.52), 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const relFret = fret - voicing.baseFret + 1;
      if (relFret >= 1 && relFret <= fretRows) {
        const fy = y + padTop + (relFret - 0.5) * fretSpacing;
        ctx.fillStyle = palette.chordAccent;
        ctx.beginPath();
        ctx.arc(sx, fy, dotRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = palette.textPrimary;
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
  });
}

function drawPianoDiagram(
  ctx: CanvasRenderingContext2D,
  voicing: PianoVoicing,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: VideoColorPalette
): void {
  const whitePitchClasses = [0, 2, 4, 5, 7, 9, 11];
  const blackOffsets: Array<{ pc: number; afterWhiteIdx: number }> = [
    { pc: 1, afterWhiteIdx: 0 },
    { pc: 3, afterWhiteIdx: 1 },
    { pc: 6, afterWhiteIdx: 3 },
    { pc: 8, afterWhiteIdx: 4 },
    { pc: 10, afterWhiteIdx: 5 }
  ];

  const activeSet = new Set(voicing.pitchClasses);
  const keyW = w / 7;
  const keyH = h * 0.86;
  const topY = y + (h - keyH) / 2;

  // White keys
  whitePitchClasses.forEach((pc, idx) => {
    const kx = x + idx * keyW;
    const isActive = activeSet.has(pc);
    ctx.fillStyle = isActive ? palette.chordAccent : 'rgba(255, 255, 255, 0.9)';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(kx + 1, topY, keyW - 2, keyH, [0, 0, 4, 4]);
    ctx.fill();
    ctx.stroke();
  });

  // Black keys
  const blackW = keyW * 0.62;
  const blackH = keyH * 0.6;
  blackOffsets.forEach(({ pc, afterWhiteIdx }) => {
    const bx = x + (afterWhiteIdx + 1) * keyW - blackW / 2;
    const isActive = activeSet.has(pc);
    ctx.fillStyle = isActive ? palette.primary : '#18181b';
    ctx.strokeStyle = isActive ? '#ffffff' : 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx, topY, blackW, blackH, [0, 0, 3, 3]);
    ctx.fill();
    ctx.stroke();
  });
}

/**
 * Draws a vector chord diagram (guitar, ukulele, or piano) directly on a 2D canvas.
 */
export function renderChordDiagramOnCanvas(
  ctx: CanvasRenderingContext2D,
  chordSymbol: string,
  instrument: InstrumentType,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: VideoColorPalette,
  tuningStr?: string
): void {
  if (!chordSymbol || w < 24 || h < 24) return;
  const voicing = getChordVoicing(chordSymbol, instrument, tuningStr);
  ctx.save();
  if (voicing.instrument === 'piano') {
    drawPianoDiagram(ctx, voicing, x, y, w, h, palette);
  } else {
    drawFrettedDiagram(ctx, voicing, x, y, w, h, palette);
  }
  ctx.restore();
}
