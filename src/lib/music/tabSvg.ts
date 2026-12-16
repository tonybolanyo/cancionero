import {
  computeTabVectorLayout,
  ParsedTabBlock,
  TAB_INSTRUMENT_LABELS
} from './tabNotation';

function escapeXml(str: string): string {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface TabSvgMarkupOptions {
  maxWidth?: number;
  compact?: boolean;
  showHeader?: boolean;
}

/**
 * Renders a `ParsedTabBlock` to pure, crisp vector HTML+SVG markup for Atril print
 * and static HTML songbooks (uses high-contrast ink colors for A4 paper).
 */
export function renderTabSvgMarkup(
  block: ParsedTabBlock,
  options: TabSvgMarkupOptions = {}
): string {
  const compact = options.compact ?? block.sourceFormat === 'inline';
  const maxWidth = options.maxWidth ?? (compact ? 240 : 540);
  const showHeader = options.showHeader ?? !compact;

  const layout = computeTabVectorLayout(block, {
    maxWidth,
    compact,
    stringSpacing: compact ? 10 : 13,
    stepWidth: compact ? 18 : 23,
    barWidth: compact ? 8 : 11,
    labelWidth: compact ? 18 : 24,
    verticalPad: compact ? 7 : 10,
    systemGap: compact ? 8 : 12,
    fontSize: compact ? 9 : 10
  });

  const parts: string[] = [];

  for (const sys of layout.systems) {
    // String horizontal lines + left tuning labels + closing barlines
    const nutX = sys.leftPad;
    const endX = sys.rightX;

    parts.push(
      `<line x1="${nutX}" y1="${sys.topY}" x2="${nutX}" y2="${sys.bottomY}" stroke="#1c1917" stroke-width="1.4" />`
    );
    parts.push(
      `<line x1="${endX}" y1="${sys.topY}" x2="${endX}" y2="${sys.bottomY}" stroke="#44403c" stroke-width="1.1" />`
    );

    sys.stringY.forEach((sy, sIdx) => {
      const label = escapeXml(block.stringNames[sIdx] || '');
      parts.push(
        `<text x="${nutX - 6}" y="${sy + 3.2}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="${layout.fontSize - 1}" font-weight="700" fill="#57534e">${label}</text>`
      );
      parts.push(
        `<line x1="${nutX}" y1="${sy}" x2="${endX}" y2="${sy}" stroke="#a8a29e" stroke-width="0.9" />`
      );
    });

    // Barlines
    for (const bx of sys.barlinesX) {
      parts.push(
        `<line x1="${bx}" y1="${sys.topY}" x2="${bx}" y2="${sys.bottomY}" stroke="#44403c" stroke-width="1" />`
      );
    }

    // Slurs, slides, and bends (drawn behind fret masks)
    for (const note of sys.notes) {
      if (note.linkToNext && note.nextX !== undefined && note.nextY !== undefined) {
        if (note.linkToNext === 'h' || note.linkToNext === 'p') {
          const midX = (note.x + note.nextX) / 2;
          const arcY = note.y - layout.stringSpacing * 0.65;
          parts.push(
            `<path d="M ${note.x + 3} ${note.y - 3} Q ${midX} ${arcY} ${note.nextX - 3} ${note.nextY - 3}" fill="none" stroke="#1c1917" stroke-width="1" />`
          );
          parts.push(
            `<text x="${midX}" y="${arcY - 0.5}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="7.5" font-weight="700" font-style="italic" fill="#44403c">${note.linkToNext}</text>`
          );
        } else if (note.linkToNext === '/' || note.linkToNext === '\\') {
          const dy = note.linkToNext === '/' ? 2.5 : -2.5;
          parts.push(
            `<line x1="${note.x + 4.5}" y1="${note.y + dy}" x2="${note.nextX - 4.5}" y2="${note.nextY - dy}" stroke="#1c1917" stroke-width="1.2" />`
          );
        } else if (note.linkToNext === 'b') {
          const midX = (note.x + note.nextX) / 2;
          parts.push(
            `<path d="M ${note.x + 4} ${note.y - 1} Q ${midX} ${note.y - 7} ${note.nextX - 4} ${note.nextY - 2}" fill="none" stroke="#1c1917" stroke-width="1.1" />`
          );
        }
      }
    }

    // Rest glyphs
    for (const rest of sys.rests) {
      parts.push(
        `<rect x="${rest.x - 5}" y="${rest.y - 6}" width="10" height="12" rx="2" fill="#ffffff" />`
      );
      if (rest.durationBeats >= 1.5) {
        parts.push(
          `<rect x="${rest.x - 3.5}" y="${rest.y - 1.5}" width="7" height="2.8" fill="#57534e" />`
        );
      } else {
        parts.push(
          `<path d="M ${rest.x - 1.4} ${rest.y - 4} L ${rest.x + 1.4} ${rest.y - 1.2} L ${rest.x - 1.4} ${rest.y + 1.4} L ${rest.x + 1.4} ${rest.y + 4}" fill="none" stroke="#57534e" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />`
        );
      }
    }

    // Fret number masks & digits
    for (const note of sys.notes) {
      const boxW = note.label.length > 1 ? 13 : 9.5;
      const boxH = layout.fontSize + 2;
      parts.push(
        `<rect x="${note.x - boxW / 2}" y="${note.y - boxH / 2}" width="${boxW}" height="${boxH}" rx="2" fill="#ffffff" />`
      );
      const displayLabel = escapeXml(
        `${note.label}${note.ornament === '~' ? '~' : note.ornament === 'b' ? '↑' : ''}`
      );
      parts.push(
        `<text x="${note.x}" y="${note.y + layout.fontSize * 0.34}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="${layout.fontSize}" font-weight="700" fill="#000000">${displayLabel}</text>`
      );
    }
  }

  const svgTag = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${layout.totalWidth} ${layout.totalHeight}" width="${layout.totalWidth}" height="${layout.totalHeight}" class="musician-tab-svg" role="img" aria-label="${escapeXml(block.title || TAB_INSTRUMENT_LABELS[block.instrument])}">${parts.join('')}</svg>`;

  if (compact) {
    return `<span class="musician-inline-tab">${svgTag}</span>`;
  }

  const headerParts: string[] = [];
  if (block.title) headerParts.push(escapeXml(block.title));
  headerParts.push(escapeXml(TAB_INSTRUMENT_LABELS[block.instrument]));
  if (block.transpositionMeta && block.transpositionMeta.octavesShifted !== 0) {
    headerParts.push('Octava ajustada');
  }

  const headerHtml = showHeader
    ? `<div class="musician-tab-header">${headerParts.join(' · ')}</div>`
    : '';

  return `<div class="musician-tab-block">${headerHtml}${svgTag}</div>`;
}
