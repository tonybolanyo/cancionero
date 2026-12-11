import { Song } from '../../types/song';
import { CHORD_BRACKET_REGEX } from '../lyrics/parseLrc';
import { ResolvedSongAlbumContext } from './albumResolver';
import { formatYearMonth } from '../../utils/releaseDate';
import { renderChordDiagramOnCanvas } from './chordDiagramCanvas';
import {
  formatVideoTime,
  getVideoDimensions,
  resolveCanvasFontFamily
} from './presets';
import { ResolvedTemplateLayer, resolveTemplateLayers } from './templateRegistry';
import {
  AspectRatioId,
  BackgroundTheme,
  ChordFrameState,
  CoverShape,
  LyricFrameState,
  Particle,
  SectionFrameState,
  VideoColorPalette,
  VideoQualityId,
  VideoStudioSettings,
  VideoTemplateSpec,
  VisualizerEffect
} from './types';

export function createInitialParticles(
  aspectRatio: AspectRatioId,
  quality: VideoQualityId,
  count = 85
): Particle[] {
  const dim = getVideoDimensions(aspectRatio, quality);
  const particles: Particle[] = [];
  for (let i = 0; i < count; i++) {
    const size = Math.random() * 2.8 + 0.9;
    particles.push({
      x: Math.random() * dim.width,
      y: Math.random() * dim.height,
      vx: (Math.random() - 0.5) * 0.7,
      vy: -Math.random() * 0.85 - 0.18,
      size,
      baseSize: size,
      alpha: Math.random() * 0.55 + 0.2,
      hue: Math.random() * 40 + 20
    });
  }
  return particles;
}

export function computeFrameAudioMetrics(
  analyser: AnalyserNode | null,
  isPlaying: boolean,
  hasRealAudio: boolean,
  currentTime: number
): {
  bufferLength: number;
  frequencyData: Uint8Array;
  timeDomainData: Uint8Array;
  bassEnergy: number;
} {
  const bufferLength = analyser ? analyser.frequencyBinCount : 128;
  const frequencyData = new Uint8Array(bufferLength);
  const timeDomainData = new Uint8Array(bufferLength);

  if (analyser && isPlaying && hasRealAudio) {
    analyser.getByteFrequencyData(frequencyData);
    analyser.getByteTimeDomainData(timeDomainData);
  } else if (isPlaying) {
    const t = currentTime * 3;
    const beatPulse = (Math.sin(t * 2) + 1) * 0.5;
    for (let i = 0; i < bufferLength; i++) {
      const falloff = Math.max(0, 1 - i / (bufferLength * 0.8));
      const wave = Math.sin(t * 1.5 + i * 0.15) * 45;
      const bass = i < 15 ? beatPulse * 90 : 0;
      frequencyData[i] = Math.min(255, Math.max(15, (wave + bass + 60) * falloff));
      timeDomainData[i] = 128 + Math.sin(t * 4 + i * 0.2) * (20 + beatPulse * 30);
    }
  } else {
    const idleWave = Math.sin(Date.now() * 0.002) * 10;
    for (let i = 0; i < bufferLength; i++) {
      frequencyData[i] = Math.max(10, 25 + idleWave - i * 0.15);
      timeDomainData[i] = 128;
    }
  }

  let bassEnergy = 0;
  for (let i = 0; i < Math.min(16, bufferLength); i++) {
    bassEnergy += frequencyData[i];
  }
  bassEnergy = bassEnergy / (16 * 255);

  return { bufferLength, frequencyData, timeDomainData, bassEnergy };
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
): void {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !current) {
      current = test;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: BackgroundTheme,
  palette: VideoColorPalette,
  template: VideoTemplateSpec,
  customImage: HTMLImageElement | null,
  albumCoverImage: HTMLImageElement | null,
  particles: Particle[],
  bassEnergy: number
): void {
  ctx.save();
  const bgMode = template.background?.mode || 'theme-or-cover-blur';
  const blurPx = template.background?.coverBlurPx ?? 48;
  const scrimOpacity = template.background?.scrimOpacity ?? 0.68;

  const activeBgImage =
    theme === 'custom-image' && customImage && customImage.complete
      ? customImage
      : (theme === 'cover-art' || bgMode === 'cover-blur') &&
          albumCoverImage &&
          albumCoverImage.complete
        ? albumCoverImage
        : null;

  if (activeBgImage) {
    if (theme !== 'custom-image') {
      ctx.save();
      ctx.filter = `blur(${Math.max(12, Math.round(blurPx * (width / 1280)))}px) saturate(1.25)`;
      drawImageCover(ctx, activeBgImage, -width * 0.08, -height * 0.08, width * 1.16, height * 1.16);
      ctx.restore();
    } else {
      drawImageCover(ctx, activeBgImage, 0, 0, width, height);
    }

    ctx.fillStyle = `rgba(6, 7, 10, ${scrimOpacity})`;
    ctx.fillRect(0, 0, width, height);

    if (template.background?.vignette !== false) {
      const vignette = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.2,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.78
      );
      vignette.addColorStop(0, 'rgba(0, 0, 0, 0.15)');
      vignette.addColorStop(1, 'rgba(0, 0, 0, 0.78)');
      ctx.fillStyle = vignette;
      ctx.fillRect(0, 0, width, height);
    }
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, palette.bgStops[0]);
    bgGrad.addColorStop(0.52, palette.bgStops[1]);
    bgGrad.addColorStop(1, palette.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const spotRadius = Math.max(width, height) * 0.48 * (1 + bassEnergy * 0.14);
    const spot = ctx.createRadialGradient(width * 0.5, height * 0.44, 12, width * 0.5, height * 0.44, spotRadius);
    spot.addColorStop(0, palette.spotlightRgba);
    spot.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = spot;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();

  // Floating ambient particles
  if (template.background?.particles !== false && !palette.isLight) {
    ctx.save();
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.y += p.vy * (1 + bassEnergy * 1.8);
      p.x += p.vx;
      if (p.y < 0) {
        p.y = height + 10;
        p.x = Math.random() * width;
      }
      if (p.x < 0) p.x = width;
      if (p.x > width) p.x = 0;

      const currentSize = p.baseSize * (1 + bassEnergy * 1.35);
      ctx.beginPath();
      ctx.arc(p.x, p.y, currentSize, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${palette.particleRgb}, ${p.alpha * (0.55 + bassEnergy * 0.45)})`;
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawCoverFallbackArt(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  songTitle: string,
  albumTitle: string,
  palette: VideoColorPalette
): void {
  const grad = ctx.createLinearGradient(cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2);
  grad.addColorStop(0, palette.surfaceBg);
  grad.addColorStop(1, palette.bgStops[1]);
  ctx.fillStyle = grad;
  ctx.fillRect(cx - size / 2, cy - size / 2, size, size);

  ctx.strokeStyle = palette.surfaceBorder;
  ctx.lineWidth = Math.max(1.5, size * 0.01);
  ctx.strokeRect(cx - size / 2 + 6, cy - size / 2 + 6, size - 12, size - 12);

  const initials = (albumTitle || songTitle || '♪')
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');

  ctx.font = `700 ${Math.round(size * 0.24)}px "Fraunces", Georgia, serif`;
  ctx.fillStyle = palette.primary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials || '♪', cx, cy - size * 0.05);

  ctx.font = `500 ${Math.max(10, Math.round(size * 0.075))}px "Plus Jakarta Sans", sans-serif`;
  ctx.fillStyle = palette.textSecondary;
  ctx.fillText((albumTitle || songTitle).slice(0, 22), cx, cy + size * 0.22);
}

function drawCoverLayer(
  ctx: CanvasRenderingContext2D,
  layer: ResolvedTemplateLayer,
  rect: { x: number; y: number; w: number; h: number },
  albumCoverImage: HTMLImageElement | null,
  songTitle: string,
  albumTitle: string,
  palette: VideoColorPalette,
  coverShape: CoverShape,
  currentTime: number,
  isPlaying: boolean,
  bassEnergy: number
): void {
  const shape = (layer.config.shape as CoverShape) || coverShape;
  const size = Math.min(rect.w, rect.h);
  if (size < 20) return;

  const cx =
    layer.align === 'left'
      ? rect.x + size / 2
      : layer.align === 'right'
        ? rect.x + rect.w - size / 2
        : rect.x + rect.w / 2;
  const cy =
    layer.valign === 'top'
      ? rect.y + size / 2
      : layer.valign === 'bottom'
        ? rect.y + rect.h - size / 2
        : rect.y + rect.h / 2;

  const spinEnabled = Boolean(layer.config.spinWhenPlaying ?? (shape === 'vinyl-disc' || shape === 'vinyl-sleeve'));
  const rotationAngle = spinEnabled ? currentTime * (isPlaying ? 0.55 : 0.05) : 0;

  ctx.save();

  if (shape === 'vinyl-sleeve') {
    const sleeveSize = size * 0.84;
    const sleeveX = cx - size * 0.5;
    const sleeveY = cy - sleeveSize / 2;
    const vinylR = sleeveSize * 0.46;
    const vinylCx = sleeveX + sleeveSize * 0.82;
    const vinylCy = cy;

    // Peeking spinning vinyl disc
    ctx.save();
    ctx.translate(vinylCx, vinylCy);
    ctx.rotate(rotationAngle);
    ctx.beginPath();
    ctx.arc(0, 0, vinylR, 0, Math.PI * 2);
    ctx.fillStyle = '#0d0d10';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.16)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    for (let g = 0.42; g <= 0.88; g += 0.14) {
      ctx.beginPath();
      ctx.arc(0, 0, vinylR * g, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(0, 0, vinylR * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = palette.primary;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(0, 0, Math.max(3, vinylR * 0.07), 0, Math.PI * 2);
    ctx.fillStyle = '#0d0d10';
    ctx.fill();
    ctx.restore();

    // Front square sleeve
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 24;
    ctx.beginPath();
    ctx.roundRect(sleeveX, sleeveY, sleeveSize, sleeveSize, 12);
    ctx.clip();

    if (albumCoverImage && albumCoverImage.complete && albumCoverImage.naturalWidth > 0) {
      drawImageCover(ctx, albumCoverImage, sleeveX, sleeveY, sleeveSize, sleeveSize);
    } else {
      drawCoverFallbackArt(ctx, sleeveX + sleeveSize / 2, sleeveY + sleeveSize / 2, sleeveSize, songTitle, albumTitle, palette);
    }
    ctx.restore();
    return;
  }

  if (shape === 'vinyl-disc') {
    const outerR = (size / 2) * (1 + bassEnergy * 0.025);
    ctx.translate(cx, cy);
    ctx.rotate(rotationAngle);

    ctx.shadowColor = 'rgba(0,0,0,0.6)';
    ctx.shadowBlur = 26;
    ctx.beginPath();
    ctx.arc(0, 0, outerR, 0, Math.PI * 2);
    ctx.fillStyle = '#0d0d10';
    ctx.fill();
    ctx.shadowBlur = 0;

    // Vinyl grooves
    for (let rRatio = 0.56; rRatio <= 0.94; rRatio += 0.07) {
      ctx.beginPath();
      ctx.arc(0, 0, outerR * rRatio, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Center artwork label
    const labelR = outerR * 0.52;
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, labelR, 0, Math.PI * 2);
    ctx.clip();
    if (albumCoverImage && albumCoverImage.complete && albumCoverImage.naturalWidth > 0) {
      drawImageCover(ctx, albumCoverImage, -labelR, -labelR, labelR * 2, labelR * 2);
    } else {
      drawCoverFallbackArt(ctx, 0, 0, labelR * 2, songTitle, albumTitle, palette);
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, 0, labelR, 0, Math.PI * 2);
    ctx.strokeStyle = palette.primary;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Spindle hole
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(4, outerR * 0.055), 0, Math.PI * 2);
    ctx.fillStyle = '#0b0b0e';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.restore();
    return;
  }

  // Square, rounded, or circle cover
  const pulseSize = size * (1 + bassEnergy * 0.015);
  const left = cx - pulseSize / 2;
  const top = cy - pulseSize / 2;
  const radius =
    shape === 'circle'
      ? pulseSize / 2
      : shape === 'square'
        ? 4
        : Math.min(28, Math.max(8, Number(layer.config.radius) || Math.round(pulseSize * 0.07)));

  if (layer.config.shadow !== false) {
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = Math.round(pulseSize * 0.12);
    ctx.shadowOffsetY = Math.round(pulseSize * 0.04);
  }

  ctx.beginPath();
  ctx.roundRect(left, top, pulseSize, pulseSize, radius);
  ctx.fillStyle = palette.surfaceBg;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, pulseSize, pulseSize, radius);
  ctx.clip();

  if (albumCoverImage && albumCoverImage.complete && albumCoverImage.naturalWidth > 0) {
    drawImageCover(ctx, albumCoverImage, left, top, pulseSize, pulseSize);
  } else {
    drawCoverFallbackArt(ctx, cx, cy, pulseSize, songTitle, albumTitle, palette);
  }
  ctx.restore();

  if (layer.config.border !== false) {
    ctx.beginPath();
    ctx.roundRect(left, top, pulseSize, pulseSize, radius);
    ctx.strokeStyle = palette.surfaceBorder;
    ctx.lineWidth = Math.max(1.5, pulseSize * 0.008);
    ctx.stroke();
  }

  ctx.restore();
}

function drawMetadataLayer(
  ctx: CanvasRenderingContext2D,
  layer: ResolvedTemplateLayer,
  rect: { x: number; y: number; w: number; h: number },
  song: Song,
  albumCtx: ResolvedSongAlbumContext,
  settings: VideoStudioSettings,
  palette: VideoColorPalette,
  fontName: string
): void {
  const fields = new Set(settings.metadataFields);
  const scale = settings.metadataFontScale || 1;
  const align = layer.align || 'left';

  const titleSize = Math.max(14, Math.min(rect.h * 0.42, rect.w * 0.065)) * scale;
  const subSize = Math.max(10, Math.round(titleSize * 0.48));
  const noteSize = Math.max(10, Math.round(titleSize * 0.4));

  const anchorX =
    align === 'center'
      ? rect.x + rect.w / 2
      : align === 'right'
        ? rect.x + rect.w
        : rect.x;

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x - 4, rect.y - 4, rect.w + 8, rect.h + 8);
  ctx.clip();

  ctx.textAlign = align;
  ctx.textBaseline = 'top';

  let cursorY = rect.y;

  // Title + optional watermark on top line
  if (fields.has('title')) {
    ctx.font = `700 ${Math.round(titleSize)}px ${fontName}`;
    ctx.fillStyle = palette.textPrimary;
    const titleLines = wrapTextLines(ctx, song.title, rect.w * (fields.has('watermark') && settings.watermarkText.trim() && align === 'left' ? 0.72 : 1));
    const displayTitle = titleLines[0] || song.title;
    ctx.fillText(displayTitle, anchorX, cursorY);

    if (fields.has('watermark') && settings.watermarkText.trim() && align === 'left') {
      ctx.save();
      ctx.textAlign = 'right';
      ctx.font = `600 ${Math.round(subSize * 0.92)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(settings.watermarkText.trim(), rect.x + rect.w, cursorY + Math.round(titleSize * 0.16));
      ctx.restore();
    }

    cursorY += titleSize * 1.18;
  }

  // Secondary line: Artist · Album · Year · Track
  const line1Tokens: string[] = [];
  if (fields.has('artist') && albumCtx.artistName) line1Tokens.push(albumCtx.artistName);
  if (fields.has('albumTitle') && albumCtx.albumTitle) line1Tokens.push(albumCtx.albumTitle);
  if (fields.has('year') && (albumCtx.year || albumCtx.month)) {
    const dateLabel = formatYearMonth(albumCtx.year, albumCtx.month, 'short');
    if (dateLabel) line1Tokens.push(dateLabel);
  }
  if (fields.has('trackNumber') && albumCtx.trackNumber) line1Tokens.push(`Pista ${albumCtx.trackNumber}`);

  if (line1Tokens.length > 0 && cursorY + subSize <= rect.y + rect.h) {
    ctx.font = `600 ${Math.round(subSize)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = palette.textSecondary;
    const lines = wrapTextLines(ctx, line1Tokens.join('  ·  '), rect.w);
    if (lines[0]) {
      ctx.fillText(lines[0], anchorX, cursorY);
      cursorY += subSize * 1.32;
    }
  }

  // Musical metadata line: Genre · Key · BPM · TimeSignature · Tuning
  const line2Tokens: string[] = [];
  if (fields.has('genre') && song.genre) line2Tokens.push(song.genre);
  if (fields.has('key') && song.key) line2Tokens.push(`Tono ${song.key}`);
  if (fields.has('tempo') && song.tempo) line2Tokens.push(`${song.tempo} BPM`);
  if (fields.has('timeSignature') && song.timeSignature) line2Tokens.push(song.timeSignature);
  if (fields.has('tuning') && song.tuning) line2Tokens.push(song.tuning);

  if (line2Tokens.length > 0 && cursorY + subSize * 0.9 <= rect.y + rect.h) {
    ctx.font = `500 ${Math.round(subSize * 0.9)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.primary;
    const lines = wrapTextLines(ctx, line2Tokens.join(' · '), rect.w);
    if (lines[0]) {
      ctx.fillText(lines[0], anchorX, cursorY);
      cursorY += subSize * 1.25;
    }
  }

  // Optional songwriting notes
  if (fields.has('notes') && song.notes && cursorY + noteSize <= rect.y + rect.h) {
    ctx.font = `italic 400 ${Math.round(noteSize)}px ${fontName}`;
    ctx.fillStyle = palette.textMuted;
    const noteLines = wrapTextLines(ctx, song.notes, rect.w);
    if (noteLines[0]) {
      ctx.fillText(noteLines[0], anchorX, cursorY);
      cursorY += noteSize * 1.25;
    }
  }

  // Watermark when centered/right or title disabled
  if (fields.has('watermark') && settings.watermarkText.trim() && (align !== 'left' || !fields.has('title'))) {
    if (cursorY + noteSize <= rect.y + rect.h) {
      ctx.font = `600 ${Math.round(noteSize)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = palette.textMuted;
      ctx.fillText(settings.watermarkText.trim(), anchorX, cursorY);
    }
  }

  ctx.restore();
}

function drawKaraokeLyricsLayer(
  ctx: CanvasRenderingContext2D,
  layer: ResolvedTemplateLayer,
  rect: { x: number; y: number; w: number; h: number },
  lyricState: LyricFrameState,
  songTitle: string,
  settings: VideoStudioSettings,
  palette: VideoColorPalette,
  fontName: string
): void {
  const align = settings.lyricAlign || layer.align || 'center';
  const scale = (settings.lyricFontScale || 1) * (Number(layer.config.fontScale) || 1);
  const showInlineChords = Boolean(settings.showChords && layer.config.showInlineChords);

  const baseActiveSize = Math.max(16, Math.min(rect.h * 0.22, rect.w * 0.068)) * scale;
  const contextSize = Math.max(12, Math.round(baseActiveSize * 0.64));
  const anchorX =
    align === 'left'
      ? rect.x + 8
      : align === 'right'
        ? rect.x + rect.w - 8
        : rect.x + rect.w / 2;
  const centerY = rect.y + rect.h / 2;

  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  ctx.textAlign = align;
  ctx.textBaseline = 'middle';

  // Previous line
  if (lyricState.prev && rect.h > baseActiveSize * 2.8) {
    const prevClean = lyricState.prev.text.replace(CHORD_BRACKET_REGEX, '').trim();
    ctx.font = `italic 500 ${Math.round(contextSize)}px ${fontName}`;
    ctx.fillStyle = palette.textMuted;
    const prevWrapped = wrapTextLines(ctx, prevClean, rect.w - 16);
    if (prevWrapped[0]) {
      ctx.fillText(prevWrapped[0], anchorX, centerY - rect.h * 0.31);
    }
  }

  // Active Karaoke Line (with multi-line wrapping and progressive left-to-right sweep)
  if (lyricState.active) {
    const rawText = lyricState.active.text;
    const chordMatches = rawText.match(CHORD_BRACKET_REGEX);
    const cleanLyric = rawText.replace(CHORD_BRACKET_REGEX, '').trim() || '♪';

    ctx.font = `700 ${Math.round(baseActiveSize)}px ${fontName}`;
    let wrapped = wrapTextLines(ctx, cleanLyric, rect.w - 20);
    if (wrapped.length > 2) {
      const reducedSize = Math.max(14, Math.round(baseActiveSize * 0.8));
      ctx.font = `700 ${reducedSize}px ${fontName}`;
      wrapped = wrapTextLines(ctx, cleanLyric, rect.w - 20).slice(0, 3);
    }

    const lineHeight = baseActiveSize * 1.18;
    const blockStartY = centerY - ((wrapped.length - 1) * lineHeight) / 2;

    if (showInlineChords && chordMatches && chordMatches.length > 0) {
      const chordLine = chordMatches.map((c) => c.replace(/[\[\]]/g, '').trim()).join('   ·   ');
      const chordSize = Math.max(12, Math.round(baseActiveSize * 0.54));
      ctx.font = `700 ${chordSize}px "JetBrains Mono", monospace`;
      ctx.fillStyle = palette.chordAccent;
      ctx.fillText(chordLine, anchorX, blockStartY - lineHeight * 0.78);
    }

    // Re-apply active font
    ctx.font = `700 ${Math.round(wrapped.length > 2 ? baseActiveSize * 0.8 : baseActiveSize)}px ${fontName}`;

    // Total character width across wrapped lines for smooth continuous karaoke sweep
    const widths = wrapped.map((line) => ctx.measureText(line).width);
    const totalWidth = Math.max(1, widths.reduce((sum, w) => sum + w, 0));
    let remainingSweep = lyricState.lineProgress * totalWidth;

    wrapped.forEach((line, idx) => {
      const ly = blockStartY + idx * lineHeight;
      const lineW = widths[idx];
      const lineLeft =
        align === 'left'
          ? anchorX
          : align === 'right'
            ? anchorX - lineW
            : anchorX - lineW / 2;

      // Pass 1: un-sung base text
      ctx.save();
      ctx.shadowColor = palette.isLight ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.75)';
      ctx.shadowBlur = 10;
      ctx.fillStyle = palette.lyricBase;
      ctx.fillText(line, anchorX, ly);
      ctx.restore();

      // Pass 2: progressive karaoke highlight clipped to sung portion
      const litW = Math.max(0, Math.min(lineW, remainingSweep));
      remainingSweep = Math.max(0, remainingSweep - lineW);

      if (litW > 0.5) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(lineLeft - 4, ly - lineHeight * 0.65, litW + 6, lineHeight * 1.3);
        ctx.clip();

        ctx.shadowColor = palette.primary;
        ctx.shadowBlur = palette.isLight ? 0 : 14;
        ctx.fillStyle = palette.lyricHighlight;
        ctx.fillText(line, anchorX, ly);
        ctx.restore();
      }
    });
  } else {
    ctx.font = `italic 600 ${Math.round(baseActiveSize * 0.85)}px ${fontName}`;
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(`♫ ${songTitle} ♫`, anchorX, centerY);
  }

  // Next line
  if (lyricState.next && rect.h > baseActiveSize * 2.8) {
    const nextClean = lyricState.next.text.replace(CHORD_BRACKET_REGEX, '').trim();
    ctx.font = `500 ${Math.round(contextSize)}px ${fontName}`;
    ctx.fillStyle = palette.textSecondary;
    const nextWrapped = wrapTextLines(ctx, nextClean, rect.w - 16);
    if (nextWrapped[0]) {
      ctx.fillText(nextWrapped[0], anchorX, centerY + rect.h * 0.31);
    }
  }

  ctx.restore();
}

function drawChordsLayer(
  ctx: CanvasRenderingContext2D,
  layer: ResolvedTemplateLayer,
  rect: { x: number; y: number; w: number; h: number },
  chordState: ChordFrameState,
  song: Pick<Song, 'key' | 'tuning'>,
  settings: VideoStudioSettings,
  palette: VideoColorPalette
): void {
  if (!settings.showChords) return;
  const showDiagram = settings.showChordDiagram && layer.config.showDiagram !== false && rect.h >= 72 && rect.w >= 110;
  const activeChord = chordState.current?.chord || song.key || '—';
  const nextChord = chordState.next?.chord || null;
  const chordScale = settings.chordFontScale || 1;

  ctx.save();
  // Subtle container surface
  ctx.fillStyle = palette.surfaceBg;
  ctx.strokeStyle = palette.surfaceBorder;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.w, rect.h, 14);
  ctx.fill();
  ctx.stroke();

  const pad = Math.max(8, Math.min(rect.w, rect.h) * 0.07);
  const innerX = rect.x + pad;
  const innerY = rect.y + pad;
  const innerW = rect.w - pad * 2;
  const innerH = rect.h - pad * 2;

  const isHorizontalLayout =
    layer.config.layout === 'horizontal' || (!showDiagram && rect.w > rect.h * 1.4) || (showDiagram && rect.w > rect.h * 1.65);

  if (showDiagram && isHorizontalLayout) {
    const textColW = innerW * 0.46;
    const diagramW = innerW * 0.5;

    // Left column: current + next + countdown bar
    const chordFontSize = Math.max(18, Math.min(innerH * 0.45, textColW * 0.45)) * chordScale;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = `700 ${Math.max(9, Math.round(innerH * 0.11))}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.textMuted;
    ctx.fillText('ACORDE ACTUAL', innerX, innerY);

    ctx.font = `800 ${Math.round(chordFontSize)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.chordAccent;
    ctx.fillText(activeChord, innerX, innerY + innerH * 0.14);

    if (nextChord) {
      ctx.font = `600 ${Math.max(11, Math.round(chordFontSize * 0.36))}px "JetBrains Mono", monospace`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(`Sigue: ${nextChord}`, innerX, innerY + innerH * 0.66);
    }

    // Transition progress bar
    const barY = innerY + innerH * 0.89;
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.roundRect(innerX, barY, textColW, 5, 3);
    ctx.fill();

    ctx.fillStyle = palette.primary;
    ctx.beginPath();
    ctx.roundRect(innerX, barY, textColW * chordState.progressToNext, 5, 3);
    ctx.fill();

    // Right column: diagram
    renderChordDiagramOnCanvas(
      ctx,
      activeChord,
      settings.chordInstrument,
      innerX + innerW - diagramW,
      innerY,
      diagramW,
      innerH,
      palette,
      song.tuning
    );
  } else if (showDiagram) {
    // Vertical stack: header chord + diagram + footer next chord
    const headerH = innerH * 0.28;
    const footerH = innerH * 0.16;
    const diagramH = innerH - headerH - footerH;

    const chordFontSize = Math.max(16, Math.min(headerH * 0.78, innerW * 0.25)) * chordScale;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(chordFontSize)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.chordAccent;
    ctx.fillText(activeChord, innerX + innerW / 2, innerY + headerH * 0.5);

    renderChordDiagramOnCanvas(
      ctx,
      activeChord,
      settings.chordInstrument,
      innerX + innerW * 0.08,
      innerY + headerH,
      innerW * 0.84,
      diagramH,
      palette,
      song.tuning
    );

    const footerY = innerY + headerH + diagramH;
    if (nextChord) {
      ctx.font = `600 ${Math.max(10, Math.round(footerH * 0.52))}px "JetBrains Mono", monospace`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(`Siguiente: ${nextChord}`, innerX + innerW / 2, footerY + footerH * 0.35);
    }

    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.roundRect(innerX, footerY + footerH * 0.78, innerW, 4, 2);
    ctx.fill();

    ctx.fillStyle = palette.primary;
    ctx.beginPath();
    ctx.roundRect(innerX, footerY + footerH * 0.78, innerW * chordState.progressToNext, 4, 2);
    ctx.fill();
  } else {
    // Compact chord badge (mobile / minimal templates)
    const chordFontSize = Math.max(15, Math.min(innerH * 0.58, innerW * 0.26)) * chordScale;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `800 ${Math.round(chordFontSize)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = palette.chordAccent;
    ctx.fillText(activeChord, innerX + 4, innerY + innerH * 0.42);

    if (nextChord) {
      ctx.textAlign = 'right';
      ctx.font = `600 ${Math.max(10, Math.round(chordFontSize * 0.52))}px "JetBrains Mono", monospace`;
      ctx.fillStyle = palette.textSecondary;
      ctx.fillText(`→ ${nextChord}`, innerX + innerW - 4, innerY + innerH * 0.42);
    }

    const barY = innerY + innerH * 0.84;
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.beginPath();
    ctx.roundRect(innerX + 4, barY, innerW - 8, 4, 2);
    ctx.fill();

    ctx.fillStyle = palette.primary;
    ctx.beginPath();
    ctx.roundRect(innerX + 4, barY, (innerW - 8) * chordState.progressToNext, 4, 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawVisualizerLayer(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; w: number; h: number },
  effect: VisualizerEffect,
  palette: VideoColorPalette,
  frequencyData: Uint8Array,
  timeDomainData: Uint8Array,
  bufferLength: number,
  bassEnergy: number,
  currentTime: number,
  peakCaps: number[]
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.w, rect.h);
  ctx.clip();

  const primaryColor = palette.primary;
  const secondaryColor = palette.secondary;

  if (effect === 'spectrum-bars') {
    const barCount = Math.max(18, Math.min(56, Math.floor(rect.w / 14)));
    const barWidth = rect.w / barCount;
    const barSpacing = barWidth * 0.26;
    const actualW = Math.max(2, barWidth - barSpacing);
    const baseY = rect.y + rect.h - 4;
    const maxH = rect.h - 10;

    for (let i = 0; i < barCount; i++) {
      const freqIdx = Math.floor((Math.abs(i - barCount / 2) / (barCount / 2)) * (bufferLength * 0.72));
      const val = (frequencyData[freqIdx] || 0) / 255;
      const barH = Math.max(4, val * maxH);
      const bx = rect.x + i * barWidth + barSpacing * 0.5;
      const by = baseY - barH;

      if (!peakCaps[i] || barH > peakCaps[i]) peakCaps[i] = barH;
      else peakCaps[i] = Math.max(0, peakCaps[i] - 1.4);

      const grad = ctx.createLinearGradient(0, baseY, 0, by);
      grad.addColorStop(0, primaryColor);
      grad.addColorStop(0.75, secondaryColor);
      grad.addColorStop(1, palette.textPrimary);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(bx, by, actualW, barH, [Math.min(actualW / 2, 4), Math.min(actualW / 2, 4), 0, 0]);
      ctx.fill();

      ctx.fillStyle = palette.textPrimary;
      ctx.fillRect(bx, Math.max(rect.y, baseY - peakCaps[i] - 4), actualW, 2.5);
    }
  } else if (effect === 'dual-mirror-bars') {
    const barCount = Math.max(20, Math.min(64, Math.floor(rect.w / 12)));
    const barWidth = rect.w / barCount;
    const actualW = Math.max(2, barWidth * 0.72);
    const midY = rect.y + rect.h / 2;
    const maxHalf = rect.h * 0.46;

    for (let i = 0; i < barCount; i++) {
      const freqIdx = Math.floor((Math.abs(i - barCount / 2) / (barCount / 2)) * (bufferLength * 0.72));
      const val = (frequencyData[freqIdx] || 0) / 255;
      const halfH = Math.max(3, val * maxHalf);
      const bx = rect.x + i * barWidth + (barWidth - actualW) / 2;

      const grad = ctx.createLinearGradient(0, midY - halfH, 0, midY + halfH);
      grad.addColorStop(0, secondaryColor);
      grad.addColorStop(0.5, primaryColor);
      grad.addColorStop(1, secondaryColor);

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.roundRect(bx, midY - halfH, actualW, halfH * 2, Math.min(actualW / 2, 4));
      ctx.fill();
    }
  } else if (effect === 'wave-ribbon') {
    const midY = rect.y + rect.h / 2;
    const waveAmp = rect.h * 0.34 * (0.45 + bassEnergy * 0.75);
    const points = 72;
    const step = rect.w / points;

    ctx.shadowColor = primaryColor;
    ctx.shadowBlur = 14;
    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const px = rect.x + i * step;
      const tdIdx = Math.floor((i / points) * (bufferLength - 1));
      const val = (timeDomainData[tdIdx] - 128) / 128;
      const py = midY + val * waveAmp + Math.sin(currentTime * 4 + i * 0.16) * (rect.h * 0.08);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const px = rect.x + i * step;
      const tdIdx = Math.floor((i / points) * (bufferLength - 1));
      const val = (timeDomainData[tdIdx] - 128) / 128;
      const py = midY - val * (waveAmp * 0.75) - Math.sin(currentTime * 3.4 + i * 0.12) * (rect.h * 0.05);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.strokeStyle = palette.textSecondary;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.shadowBlur = 0;
  } else if (effect === 'circular-orb') {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const radiusBase = Math.min(rect.w, rect.h) * 0.32 * (1 + bassEnergy * 0.08);
    const spikes = 64;
    const angleStep = (Math.PI * 2) / spikes;

    for (let i = 0; i < spikes; i++) {
      const angle = i * angleStep;
      const freqIdx = Math.floor((i / spikes) * (bufferLength * 0.6));
      const val = (frequencyData[freqIdx] || 0) / 255;
      const spikeLen = Math.max(4, val * Math.min(rect.w, rect.h) * 0.17);

      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * radiusBase, cy + Math.sin(angle) * radiusBase);
      ctx.lineTo(cx + Math.cos(angle) * (radiusBase + spikeLen), cy + Math.sin(angle) * (radiusBase + spikeLen));
      ctx.strokeStyle = i % 2 === 0 ? primaryColor : secondaryColor;
      ctx.lineWidth = 2.6;
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.arc(cx, cy, radiusBase * 0.94, 0, Math.PI * 2);
    ctx.strokeStyle = palette.surfaceBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else if (effect === 'pulse-ring') {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const maxR = Math.min(rect.w, rect.h) * 0.46;

    for (let ring = 0; ring < 3; ring++) {
      const phase = ((currentTime * 0.6 + ring * 0.33) % 1);
      const r = maxR * (0.48 + phase * 0.52) * (1 + bassEnergy * 0.08);
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = ring % 2 === 0 ? primaryColor : secondaryColor;
      ctx.globalAlpha = Math.max(0.08, (1 - phase) * (0.45 + bassEnergy * 0.5));
      ctx.lineWidth = 2 + bassEnergy * 3;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  } else if (effect === 'particle-burst') {
    const cx = rect.x + rect.w / 2;
    const cy = rect.y + rect.h / 2;
    const rays = 36;
    const maxLen = Math.min(rect.w, rect.h) * 0.46;

    for (let i = 0; i < rays; i++) {
      const angle = (i / rays) * Math.PI * 2 + currentTime * 0.15;
      const freqIdx = Math.floor((i / rays) * 32);
      const intensity = (frequencyData[freqIdx] || 0) / 255;
      const len = maxLen * (0.35 + intensity * 0.65);

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(angle) * len, cy + Math.sin(angle) * len);
      ctx.strokeStyle = `rgba(${palette.particleRgb}, ${0.2 + intensity * 0.65})`;
      ctx.lineWidth = 1.8 + intensity * 3.2;
      ctx.stroke();
    }
  } else {
    // acoustic-minimal
    const midY = rect.y + rect.h / 2;
    const segments = 56;
    const step = rect.w / segments;
    ctx.beginPath();
    ctx.moveTo(rect.x, midY);
    for (let i = 0; i <= segments; i++) {
      const px = rect.x + i * step;
      const freqIdx = Math.floor((Math.abs(i - segments / 2) / (segments / 2)) * 24);
      const energy = (frequencyData[freqIdx] || 0) / 255;
      const py = midY + (i % 2 === 0 ? 1 : -1) * (energy * rect.h * 0.36);
      ctx.lineTo(px, py);
    }
    ctx.strokeStyle = primaryColor;
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  ctx.restore();
}

function drawWaveformLayer(
  ctx: CanvasRenderingContext2D,
  layer: ResolvedTemplateLayer,
  rect: { x: number; y: number; w: number; h: number },
  peaks: number[],
  progressRatio: number,
  palette: VideoColorPalette
): void {
  if (!peaks || peaks.length === 0) return;
  ctx.save();

  const mirror = layer.config.mirror !== false;
  const targetBarSlot = Math.max(4, Math.round(rect.w / 180));
  const barCount = Math.min(peaks.length, Math.max(48, Math.floor(rect.w / targetBarSlot)));
  const slotW = rect.w / barCount;
  const barW = Math.max(1.8, slotW * 0.64);
  const midY = rect.y + rect.h / 2;
  const maxAmp = rect.h * 0.9;

  for (let i = 0; i < barCount; i++) {
    const peakIdx = Math.min(peaks.length - 1, Math.floor((i / barCount) * peaks.length));
    const amp = Math.max(0.08, peaks[peakIdx] || 0.15);
    const barH = amp * maxAmp;
    const bx = rect.x + i * slotW + (slotW - barW) / 2;
    const ratio = i / barCount;
    const isPlayed = ratio <= progressRatio;

    ctx.fillStyle = isPlayed ? palette.primary : palette.surfaceBorder;
    if (mirror) {
      ctx.beginPath();
      ctx.roundRect(bx, midY - barH / 2, barW, barH, Math.min(barW / 2, 2));
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.roundRect(bx, rect.y + rect.h - barH, barW, barH, [2, 2, 0, 0]);
      ctx.fill();
    }
  }

  // Playhead cursor
  const playX = rect.x + rect.w * progressRatio;
  ctx.fillStyle = palette.textPrimary;
  ctx.fillRect(playX - 1, rect.y, 2, rect.h);

  ctx.restore();
}

function drawProgressLayer(
  ctx: CanvasRenderingContext2D,
  layer: ResolvedTemplateLayer,
  rect: { x: number; y: number; w: number; h: number },
  currentTime: number,
  duration: number,
  sectionState: SectionFrameState | null,
  settings: VideoStudioSettings,
  palette: VideoColorPalette
): void {
  if (!settings.showProgressBar) return;
  const safeDuration = Math.max(1, duration || 180);
  const ratio = Math.min(1, Math.max(0, currentTime / safeDuration));

  ctx.save();
  const barH = Math.max(4, Math.min(8, rect.h * 0.18));
  const barY = rect.y + rect.h - barH;

  // Track & fill
  ctx.fillStyle = palette.surfaceBorder;
  ctx.beginPath();
  ctx.roundRect(rect.x, barY, rect.w, barH, barH / 2);
  ctx.fill();

  ctx.fillStyle = palette.primary;
  ctx.beginPath();
  ctx.roundRect(rect.x, barY, Math.max(barH, rect.w * ratio), barH, barH / 2);
  ctx.fill();

  // Time & optional section badge
  const fontSize = Math.max(11, Math.min(18, Math.round(rect.h * 0.44)));
  ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;
  ctx.textBaseline = 'bottom';

  if (settings.showSectionBadge && sectionState && layer.config.showSection !== false) {
    ctx.textAlign = 'left';
    ctx.fillStyle = palette.chordAccent;
    ctx.fillText(sectionState.label, rect.x, barY - 6);
  }

  if (layer.config.showTime !== false) {
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.textSecondary;
    ctx.fillText(`${formatVideoTime(currentTime)} / ${formatVideoTime(safeDuration)}`, rect.x + rect.w, barY - 6);
  }

  ctx.restore();
}

function drawSafeZonesOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  aspectRatio: AspectRatioId
): void {
  ctx.save();
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';

  if (aspectRatio === '9:16' || aspectRatio === '4:5') {
    const topSafe = height * 0.1;
    const bottomSafe = height * 0.16;
    const rightSafe = width * 0.14;

    ctx.strokeRect(16, topSafe, width - rightSafe - 16, height - topSafe - bottomSafe);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('Zona segura TikTok / Reels / Shorts', 24, topSafe + 8);
  } else {
    const padX = width * 0.04;
    const padY = height * 0.05;
    ctx.strokeRect(padX, padY, width - padX * 2, height - padY * 2);
  }
  ctx.restore();
}

export interface RenderVisualizerFrameParams {
  canvas: HTMLCanvasElement;
  analyser: AnalyserNode | null;
  customImage: HTMLImageElement | null;
  albumCoverImage: HTMLImageElement | null;
  particles: Particle[];
  peakCaps: number[];
  isPlaying: boolean;
  isRecording: boolean;
  hasRealAudio: boolean;
  currentTime: number;
  duration: number;
  template: VideoTemplateSpec;
  settings: VideoStudioSettings;
  palette: VideoColorPalette;
  currentLyricState: LyricFrameState;
  chordState: ChordFrameState;
  sectionState: SectionFrameState | null;
  waveformPeaks: number[];
  song: Song;
  albumContext: ResolvedSongAlbumContext;
}

export function renderVisualizerFrame({
  canvas,
  analyser,
  customImage,
  albumCoverImage,
  particles,
  peakCaps,
  isPlaying,
  isRecording,
  hasRealAudio,
  currentTime,
  duration,
  template,
  settings,
  palette,
  currentLyricState,
  chordState,
  sectionState,
  waveformPeaks,
  song,
  albumContext
}: RenderVisualizerFrameParams): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const width = canvas.width;
  const height = canvas.height;
  const { bufferLength, frequencyData, timeDomainData, bassEnergy } = computeFrameAudioMetrics(
    analyser,
    isPlaying,
    hasRealAudio,
    currentTime
  );

  // 1. Background & particles
  drawBackground(
    ctx,
    width,
    height,
    settings.theme,
    palette,
    template,
    customImage,
    albumCoverImage,
    particles,
    bassEnergy
  );

  // 2. Declarative template layers
  const fontName = resolveCanvasFontFamily(settings.fontStyle);
  const layers = resolveTemplateLayers(template, settings.aspectRatio);
  const hasAnyChords = Boolean(chordState.current || chordState.next || song.key);
  const progressRatio = Math.min(1, Math.max(0, currentTime / Math.max(1, duration || 180)));

  for (const layer of layers) {
    if (layer.type === 'cover' && !settings.showCover) continue;
    if (layer.type === 'metadata' && !settings.showMetadataBadge) continue;
    if (layer.type === 'chords' && (!settings.showChords || (layer.visibleIf?.requiresChords && !hasAnyChords))) {
      continue;
    }
    if (layer.type === 'waveform' && !settings.showWaveform) continue;
    if (layer.type === 'progress' && !settings.showProgressBar) continue;

    const rect = {
      x: layer.frame.x * width,
      y: layer.frame.y * height,
      w: layer.frame.w * width,
      h: layer.frame.h * height
    };

    switch (layer.type) {
      case 'cover':
        drawCoverLayer(
          ctx,
          layer,
          rect,
          albumCoverImage,
          song.title,
          albumContext.albumTitle,
          palette,
          settings.coverShape,
          currentTime,
          isPlaying,
          bassEnergy
        );
        break;
      case 'metadata':
        drawMetadataLayer(ctx, layer, rect, song, albumContext, settings, palette, fontName);
        break;
      case 'lyrics':
        drawKaraokeLyricsLayer(ctx, layer, rect, currentLyricState, song.title, settings, palette, fontName);
        break;
      case 'chords':
        drawChordsLayer(ctx, layer, rect, chordState, song, settings, palette);
        break;
      case 'visualizer':
        drawVisualizerLayer(
          ctx,
          rect,
          settings.effect,
          palette,
          frequencyData,
          timeDomainData,
          bufferLength,
          bassEnergy,
          currentTime,
          peakCaps
        );
        break;
      case 'waveform':
        drawWaveformLayer(ctx, layer, rect, waveformPeaks, progressRatio, palette);
        break;
      case 'progress':
        drawProgressLayer(ctx, layer, rect, currentTime, duration, sectionState, settings, palette);
        break;
    }
  }

  // 3. Preview-only safe zone guides (never included in exported recording)
  if (settings.showSafeZones && !isRecording) {
    drawSafeZonesOverlay(ctx, width, height, settings.aspectRatio);
  }
}
