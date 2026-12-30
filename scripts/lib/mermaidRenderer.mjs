/**
 * Pure-Node Mermaid-to-SVG renderer (zero browser / Chromium / Puppeteer dependency).
 * Supports:
 * - flowchart / graph (TD, TB, LR, RL, BT)
 * - sequenceDiagram
 * - stateDiagram-v2 / stateDiagram
 *
 * Styled to match the Cancionero Design System in both `light` and `dark` themes.
 */

export const MERMAID_THEMES = {
  light: {
    name: 'light',
    bg: '#f8f6f0',
    panelBg: '#ffffff',
    panelBorder: '#d6cfc2',
    nodeBg: '#ffffff',
    nodeBorder: '#c2b9a8',
    nodeHeaderBg: '#f1ede4',
    nodeAccentBg: '#fef3c7',
    nodeAccentBorder: '#d97706',
    nodeDecisionBg: '#fffbeb',
    nodeDecisionBorder: '#d97706',
    nodeHighlightBg: '#f5f0e6',
    nodeHighlightBorder: '#b45309',
    text: '#1c1917',
    textMuted: '#57534e',
    textAccent: '#92400e',
    accent: '#d97706',
    accentStrong: '#b45309',
    edge: '#6b635a',
    edgeAccent: '#d97706',
    lifeline: '#b8afa0',
    labelBg: '#f8f6f0',
    labelBorder: '#d6cfc2',
    shadow: 'rgba(28, 25, 23, 0.08)',
    startDot: '#1c1917',
    startHalo: 'rgba(217, 119, 6, 0.25)'
  },
  dark: {
    name: 'dark',
    bg: '#14151b',
    panelBg: '#1b1d26',
    panelBorder: '#2f3242',
    nodeBg: '#1e202b',
    nodeBorder: '#3c4054',
    nodeHeaderBg: '#262938',
    nodeAccentBg: '#2c2315',
    nodeAccentBorder: '#f59e0b',
    nodeDecisionBg: '#2a2216',
    nodeDecisionBorder: '#fbbf24',
    nodeHighlightBg: '#232533',
    nodeHighlightBorder: '#fbbf24',
    text: '#f3f4f6',
    textMuted: '#b4b4c0',
    textAccent: '#fcd34d',
    accent: '#fbbf24',
    accentStrong: '#f59e0b',
    edge: '#9494a1',
    edgeAccent: '#fbbf24',
    lifeline: '#454960',
    labelBg: '#14151b',
    labelBorder: '#3c4054',
    shadow: 'rgba(0, 0, 0, 0.35)',
    startDot: '#fbbf24',
    startHalo: 'rgba(251, 191, 36, 0.24)'
  }
};

const FONT_SANS = 'Noto Sans, DejaVu Sans, Liberation Sans, Arial, sans-serif';
const FONT_MONO = 'JetBrains Mono, DejaVu Sans Mono, Liberation Mono, monospace';

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function unquote(str) {
  const s = String(str ?? '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function splitBrLines(raw) {
  return String(raw ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l, idx, arr) => l.length > 0 || arr.length === 1);
}

/**
 * Estimates pixel width of a text string in Noto Sans / DejaVu Sans at `fontSize`.
 * Slightly conservative to prevent clipping in librsvg/sharp and browsers.
 */
function estimateTextWidth(text, fontSize = 13, bold = false) {
  let units = 0;
  for (const ch of String(text ?? '')) {
    if ('ilIj!.,:;\'"|`'.includes(ch)) units += 0.34;
    else if ('ftr()[]{} '.includes(ch)) units += 0.42;
    else if ('mwMW@#%&QOGD'.includes(ch)) units += 0.86;
    else if (/[A-ZÁÉÍÓÚÑÜ]/.test(ch)) units += 0.68;
    else if (/[0-9]/.test(ch)) units += 0.58;
    else if ('+-=<>~/*'.includes(ch)) units += 0.58;
    else units += 0.56;
  }
  const weightFactor = bold ? 1.07 : 1.0;
  return units * fontSize * weightFactor * 1.04;
}

function wrapLine(text, maxWidth, fontSize = 13, bold = false) {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return [''];
  if (estimateTextWidth(trimmed, fontSize, bold) <= maxWidth) {
    return [trimmed];
  }
  const words = trimmed.split(/\s+/);
  const out = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || estimateTextWidth(candidate, fontSize, bold) <= maxWidth) {
      current = candidate;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

function wrapLabelLines(raw, maxLineWidth, fontSize = 13, bold = false) {
  const baseLines = splitBrLines(raw);
  const result = [];
  for (const line of baseLines) {
    result.push(...wrapLine(line, maxLineWidth, fontSize, bold));
  }
  return result.length > 0 ? result : [''];
}

function normalizeMermaidSource(code) {
  return String(code ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
}

function renderTextLines({ x, y, lines, fontSize = 13, lineHeight = 1.32, fill, bold = false, mono = false, anchor = 'middle' }) {
  const step = fontSize * lineHeight;
  const totalHeight = (lines.length - 1) * step;
  const startY = y - totalHeight / 2 + fontSize * 0.35;
  const family = mono ? FONT_MONO : FONT_SANS;
  const weight = bold ? '600' : '400';
  return lines
    .map(
      (line, idx) =>
        `<text x="${r(x)}" y="${r(startY + idx * step)}" text-anchor="${anchor}" font-family="${family}" font-size="${fontSize}" font-weight="${weight}" fill="${fill}">${escapeXml(line)}</text>`
    )
    .join('\n');
}

function renderLabelPill({ x, y, lines, fontSize = 11.5, lineHeight = 1.25, t }) {
  const step = fontSize * lineHeight;
  const maxW = Math.max(...lines.map((l) => estimateTextWidth(l, fontSize, true)), 16);
  const padX = 8;
  const padY = 4;
  const w = maxW + padX * 2;
  const h = lines.length * step + padY * 2;
  return [
    `<rect x="${r(x - w / 2)}" y="${r(y - h / 2)}" width="${r(w)}" height="${r(h)}" rx="6" fill="${t.labelBg}" stroke="${t.labelBorder}" stroke-width="1" />`,
    renderTextLines({ x, y, lines, fontSize, lineHeight, fill: t.textAccent, bold: true })
  ].join('\n');
}

function r(num) {
  return Number(num.toFixed(1));
}

function buildSvgShell({ width, height, title, desc, t, defs = '', body = '' }) {
  const W = Math.ceil(width);
  const H = Math.ceil(height);
  return {
    width: W,
    height: H,
    svg: `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="diagram-title diagram-desc">
  <title id="diagram-title">${escapeXml(title)}</title>
  <desc id="diagram-desc">${escapeXml(desc)}</desc>
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill="${t.edge}" />
    </marker>
    <marker id="arrow-accent" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M 0 1.2 L 9.5 5 L 0 8.8 z" fill="${t.edgeAccent}" />
    </marker>
    <marker id="arrow-open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke="${t.edge}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </marker>
    <filter id="node-shadow" x="-12%" y="-12%" width="124%" height="132%">
      <feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="${t.shadow}" />
    </filter>
    ${defs}
  </defs>
  <rect width="${W}" height="${H}" rx="14" fill="${t.bg}" />
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="13.5" fill="none" stroke="${t.panelBorder}" stroke-width="1" />
  ${body}
</svg>`
  };
}

/* ============================================================================
 * 1. FLOWCHART / GRAPH PARSER & RENDERER
 * ============================================================================ */

function parseNodeToken(rawToken) {
  const token = rawToken.trim();
  const patterns = [
    { re: /^([A-Za-z0-9_.-]+)\(\(([\s\S]+)\)\)$/, shape: 'circle' },
    { re: /^([A-Za-z0-9_.-]+)\[\[([\s\S]+)\]\]$/, shape: 'subroutine' },
    { re: /^([A-Za-z0-9_.-]+)\[\(([\s\S]+)\)\]$/, shape: 'cylinder' },
    { re: /^([A-Za-z0-9_.-]+)\{([\s\S]+)\}$/, shape: 'diamond' },
    { re: /^([A-Za-z0-9_.-]+)\(([\s\S]+)\)$/, shape: 'round' },
    { re: /^([A-Za-z0-9_.-]+)\[([\s\S]+)\]$/, shape: 'rect' },
    { re: /^([A-Za-z0-9_.-]+)$/, shape: 'plain' }
  ];
  for (const { re, shape } of patterns) {
    const m = token.match(re);
    if (m) {
      return {
        id: m[1],
        shape: shape === 'plain' ? null : shape,
        label: m[2] !== undefined ? unquote(m[2]) : null
      };
    }
  }
  return null;
}

function splitFlowchartLine(line) {
  // Tokenize a line into alternating [nodeToken, edgeSpec, nodeToken, ...]
  // respecting quotes inside labels.
  const arrowPatterns = [
    /^--\s*"([^"]+)"\s*(-->|---|-\.->|==>)/,
    /^--\s*([^|>\-\s][^>\-\n]*?)\s*(-->|---|-\.->|==>)/,
    /^(-->|---|-\.->|==>)\|([^|]+)\|/,
    /^(-->|---|-\.->|==>)/
  ];

  const parts = [];
  let i = 0;
  let buf = '';
  let inQuote = false;
  let bracketDepth = 0;

  while (i < line.length) {
    const ch = line[i];
    if (ch === '"' && line[i - 1] !== '\\') {
      inQuote = !inQuote;
      buf += ch;
      i++;
      continue;
    }
    if (!inQuote) {
      if ('[{('.includes(ch)) bracketDepth++;
      else if (']})'.includes(ch) && bracketDepth > 0) bracketDepth--;

      if (bracketDepth === 0) {
        const rest = line.slice(i);
        let matched = null;
        for (let pIdx = 0; pIdx < arrowPatterns.length; pIdx++) {
          const m = rest.match(arrowPatterns[pIdx]);
          if (m) {
            matched = { pIdx, m };
            break;
          }
        }
        if (matched && buf.trim().length > 0) {
          parts.push({ type: 'node', value: buf.trim() });
          buf = '';
          const { pIdx, m } = matched;
          if (pIdx === 0 || pIdx === 1) {
            parts.push({ type: 'edge', label: unquote(m[1]), style: m[2] });
          } else if (pIdx === 2) {
            parts.push({ type: 'edge', label: unquote(m[2]), style: m[1] });
          } else {
            parts.push({ type: 'edge', label: '', style: m[1] });
          }
          i += m[0].length;
          continue;
        }
      }
    }
    buf += ch;
    i++;
  }

  if (buf.trim().length > 0) {
    parts.push({ type: 'node', value: buf.trim() });
  }
  return parts;
}

export function parseFlowchart(code) {
  const lines = normalizeMermaidSource(code).split('\n');
  const header = (lines[0] || '').trim();
  const dirMatch = header.match(/^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i);
  const direction = dirMatch ? dirMatch[1].toUpperCase().replace('TB', 'TD') : 'TD';

  const nodes = new Map();
  const edges = [];

  const ensureNode = (parsed) => {
    if (!parsed) return null;
    if (!nodes.has(parsed.id)) {
      nodes.set(parsed.id, {
        id: parsed.id,
        label: parsed.label ?? parsed.id,
        shape: parsed.shape ?? 'rect',
        order: nodes.size
      });
    } else {
      const existing = nodes.get(parsed.id);
      if (parsed.label !== null) existing.label = parsed.label;
      if (parsed.shape !== null) existing.shape = parsed.shape;
    }
    return parsed.id;
  };

  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('%%') || raw.startsWith('subgraph ') || raw === 'end') continue;
    if (/^(classDef|class|style|linkStyle|click)\s+/i.test(raw)) continue;

    const parts = splitFlowchartLine(raw);
    for (let k = 0; k < parts.length; k++) {
      if (parts[k].type === 'node') {
        ensureNode(parseNodeToken(parts[k].value));
      } else if (parts[k].type === 'edge' && k > 0 && k < parts.length - 1) {
        const fromId = ensureNode(parseNodeToken(parts[k - 1].value));
        const toId = ensureNode(parseNodeToken(parts[k + 1].value));
        if (fromId && toId) {
          edges.push({
            from: fromId,
            to: toId,
            label: parts[k].label || '',
            style: parts[k].style || '-->'
          });
        }
      }
    }
  }

  return { direction, nodes: Array.from(nodes.values()), edges };
}

function measureFlowchartNode(node, isHorizontal) {
  const fontSize = 12.5;
  const lineHeight = 1.32;
  const maxWrapW = node.shape === 'diamond' ? 195 : isHorizontal ? 215 : 235;
  const lines = wrapLabelLines(node.label, maxWrapW, fontSize, false);
  const longest = Math.max(...lines.map((l) => estimateTextWidth(l, fontSize, false)), 48);
  const textH = lines.length * fontSize * lineHeight;

  if (node.shape === 'diamond') {
    const w = Math.max(176, Math.min(310, longest * 1.48 + 56));
    const h = Math.max(92, textH * 1.85 + 34);
    return { ...node, lines, fontSize, lineHeight, w, h };
  }
  const padX = 18;
  const padY = 12;
  const w = Math.max(124, Math.min(280, longest + padX * 2));
  const h = Math.max(48, textH + padY * 2);
  return { ...node, lines, fontSize, lineHeight, w, h };
}

function assignRanks(nodes, edges) {
  const incoming = new Map();
  const outgoing = new Map();
  for (const n of nodes) {
    incoming.set(n.id, []);
    outgoing.set(n.id, []);
  }
  for (const e of edges) {
    if (e.from === e.to) continue;
    outgoing.get(e.from)?.push(e.to);
    incoming.get(e.to)?.push(e.from);
  }

  // Kahn-inspired longest path rank assignment (cycle safe)
  const rank = new Map();
  const indeg = new Map();
  for (const n of nodes) {
    rank.set(n.id, 0);
    indeg.set(n.id, incoming.get(n.id).length);
  }

  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const visited = new Set();

  while (queue.length > 0) {
    const id = queue.shift();
    visited.add(id);
    const curRank = rank.get(id);
    for (const nextId of outgoing.get(id) || []) {
      if (rank.get(nextId) < curRank + 1) {
        rank.set(nextId, curRank + 1);
      }
      indeg.set(nextId, indeg.get(nextId) - 1);
      if (indeg.get(nextId) === 0) {
        queue.push(nextId);
      }
    }
  }

  // Handle any nodes involved in cycles
  for (const n of nodes) {
    if (!visited.has(n.id)) {
      const parentRanks = (incoming.get(n.id) || []).map((p) => rank.get(p) ?? 0);
      rank.set(n.id, parentRanks.length ? Math.max(...parentRanks) + 1 : 0);
    }
  }

  // Slight compaction: pull source nodes closer to their earliest child if rank jump > 1
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 8) {
    changed = false;
    for (const n of nodes) {
      const outs = outgoing.get(n.id) || [];
      if (outs.length === 0) continue;
      const ins = incoming.get(n.id) || [];
      const minChildRank = Math.min(...outs.map((c) => rank.get(c)));
      const minAllowed = ins.length > 0 ? Math.max(...ins.map((p) => rank.get(p))) + 1 : 0;
      const target = Math.max(minAllowed, minChildRank - 1);
      if (target > rank.get(n.id)) {
        rank.set(n.id, target);
        changed = true;
      }
    }
  }

  return rank;
}

function orderNodesInRanks(nodes, edges, rankMap) {
  const ranks = new Map();
  let maxRank = 0;
  for (const n of nodes) {
    const rk = rankMap.get(n.id) ?? 0;
    if (rk > maxRank) maxRank = rk;
    if (!ranks.has(rk)) ranks.set(rk, []);
    ranks.get(rk).push(n.id);
  }
  const layers = [];
  for (let rk = 0; rk <= maxRank; rk++) {
    layers.push(ranks.get(rk) || []);
  }

  const adjIn = new Map();
  const adjOut = new Map();
  for (const n of nodes) {
    adjIn.set(n.id, []);
    adjOut.set(n.id, []);
  }
  for (const e of edges) {
    if (e.from === e.to) continue;
    adjOut.get(e.from)?.push(e.to);
    adjIn.get(e.to)?.push(e.from);
  }

  const posIndex = (layer) => {
    const m = new Map();
    layer.forEach((id, idx) => m.set(id, idx));
    return m;
  };

  for (let pass = 0; pass < 4; pass++) {
    // Forward sweep
    for (let rk = 1; rk < layers.length; rk++) {
      const prevPos = posIndex(layers[rk - 1]);
      layers[rk].sort((a, b) => {
        const pa = (adjIn.get(a) || []).filter((p) => prevPos.has(p)).map((p) => prevPos.get(p));
        const pb = (adjIn.get(b) || []).filter((p) => prevPos.has(p)).map((p) => prevPos.get(p));
        const ba = pa.length ? pa.reduce((s, v) => s + v, 0) / pa.length : layers[rk].indexOf(a);
        const bb = pb.length ? pb.reduce((s, v) => s + v, 0) / pb.length : layers[rk].indexOf(b);
        return ba - bb;
      });
    }
    // Backward sweep
    for (let rk = layers.length - 2; rk >= 0; rk--) {
      const nextPos = posIndex(layers[rk + 1]);
      layers[rk].sort((a, b) => {
        const na = (adjOut.get(a) || []).filter((c) => nextPos.has(c)).map((c) => nextPos.get(c));
        const nb = (adjOut.get(b) || []).filter((c) => nextPos.has(c)).map((c) => nextPos.get(c));
        const ba = na.length ? na.reduce((s, v) => s + v, 0) / na.length : layers[rk].indexOf(a);
        const bb = nb.length ? nb.reduce((s, v) => s + v, 0) / nb.length : layers[rk].indexOf(b);
        return ba - bb;
      });
    }
  }

  return layers;
}

function renderSerpentineFlowchartSvg(parsed, { t, title, desc }) {
  // Ordered chain starting from unique source node
  const outMap = new Map();
  const inCount = new Map();
  for (const n of parsed.nodes) inCount.set(n.id, 0);
  for (const e of parsed.edges) {
    outMap.set(e.from, e);
    inCount.set(e.to, (inCount.get(e.to) || 0) + 1);
  }
  const startNode = parsed.nodes.find((n) => (inCount.get(n.id) || 0) === 0) || parsed.nodes[0];
  const chain = [];
  const edgeSeq = [];
  let cur = startNode?.id;
  const seen = new Set();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const nodeObj = parsed.nodes.find((n) => n.id === cur);
    if (nodeObj) chain.push(measureFlowchartNode(nodeObj, true));
    const e = outMap.get(cur);
    if (!e) break;
    edgeSeq.push(e);
    cur = e.to;
  }

  const cols = Math.ceil(chain.length / 2);
  const padX = 44;
  const padY = 44;
  const gapX = 46;
  const gapY = 66;

  // Uniform row box width/height for balanced grid rhythm
  const boxW = Math.max(...chain.map((m) => m.w), 170);
  const boxH = Math.max(...chain.map((m) => m.h), 64);

  chain.forEach((m, idx) => {
    m.w = Math.min(250, Math.max(boxW, m.w));
    m.h = boxH;
    const row = Math.floor(idx / cols);
    const rawCol = idx % cols;
    const col = row % 2 === 0 ? rawCol : cols - 1 - rawCol;
    m.row = row;
    m.col = col;
    m.cx = padX + col * (m.w + gapX) + m.w / 2;
    m.cy = padY + row * (boxH + gapY) + boxH / 2;
  });

  const colW = chain[0]?.w || 210;
  const totalRows = Math.ceil(chain.length / cols);
  const turnGutter = 32;
  const finalW = padX * 2 + cols * colW + (cols - 1) * gapX + turnGutter;
  const finalH = padY * 2 + totalRows * boxH + (totalRows - 1) * gapY;

  const nodeMap = new Map(chain.map((m) => [m.id, m]));
  const edgeParts = [];
  const labelParts = [];

  for (const e of edgeSeq) {
    const from = nodeMap.get(e.from);
    const to = nodeMap.get(e.to);
    if (!from || !to) continue;
    const isAccent = Boolean(e.label);
    const stroke = isAccent ? t.edgeAccent : t.edge;
    const marker = `url(#${isAccent ? 'arrow-accent' : 'arrow'})`;
    let d = '';
    let lx = 0;
    let ly = 0;

    if (from.row === to.row) {
      const goingRight = to.cx > from.cx;
      const x1 = from.cx + (goingRight ? from.w / 2 : -from.w / 2);
      const x2 = to.cx + (goingRight ? -to.w / 2 : to.w / 2);
      d = `M ${r(x1)} ${r(from.cy)} L ${r(x2)} ${r(to.cy)}`;
      lx = (x1 + x2) / 2;
      ly = from.cy - 18;
    } else {
      const exitRight = from.row % 2 === 0;
      const dir = exitRight ? 1 : -1;
      const x1 = from.cx + dir * (from.w / 2);
      const x2 = to.cx + dir * (to.w / 2);
      const turnX = (exitRight ? Math.max(x1, x2) : Math.min(x1, x2)) + dir * 28;
      const midY = (from.cy + to.cy) / 2;
      d = `M ${r(x1)} ${r(from.cy)} L ${r(turnX - dir * 10)} ${r(from.cy)} Q ${r(turnX)} ${r(from.cy)} ${r(turnX)} ${r(from.cy + 12)} L ${r(turnX)} ${r(to.cy - 12)} Q ${r(turnX)} ${r(to.cy)} ${r(turnX - dir * 10)} ${r(to.cy)} L ${r(x2)} ${r(to.cy)}`;
      lx = turnX;
      ly = midY;
    }
    edgeParts.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" marker-end="${marker}" />`);
    if (e.label) {
      labelParts.push(renderLabelPill({ x: lx, y: ly, lines: wrapLabelLines(e.label, 140, 11, true), fontSize: 11, t }));
    }
  }

  const nodeParts = chain.map((m, idx) => {
    const isEnd = idx === 0 || idx === chain.length - 1;
    const fill = isEnd ? t.nodeAccentBg : t.nodeBg;
    const stroke = isEnd ? t.nodeAccentBorder : t.nodeBorder;
    const textFill = isEnd ? t.textAccent : t.text;
    return (
      `<g filter="url(#node-shadow)">` +
        `<rect x="${r(m.cx - m.w / 2)}" y="${r(m.cy - m.h / 2)}" width="${r(m.w)}" height="${r(m.h)}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${isEnd ? 1.8 : 1.4}" />` +
        renderTextLines({ x: m.cx, y: m.cy, lines: m.lines, fontSize: 12.2, lineHeight: 1.32, fill: textFill, bold: isEnd }) +
      `</g>`
    );
  });

  return buildSvgShell({
    width: finalW,
    height: finalH,
    title,
    desc: desc || chain.map((n) => n.label.replace(/<br\s*\/?>/gi, ' ')).join(' → '),
    t,
    body: [edgeParts.join('\n  '), nodeParts.join('\n  '), labelParts.join('\n  ')].join('\n  ')
  });
}

function renderFlowchartSvg(code, { theme = 'light', title = 'Diagrama de flujo', desc = '' } = {}) {
  const t = MERMAID_THEMES[theme] || MERMAID_THEMES.light;
  const parsed = parseFlowchart(code);
  const isHorizontal = parsed.direction === 'LR' || parsed.direction === 'RL';
  const reverse = parsed.direction === 'RL' || parsed.direction === 'BT';

  // Wrap long pure linear horizontal chains into a readable 2-row serpentine layout
  if (parsed.direction === 'LR' && parsed.nodes.length >= 6 && parsed.edges.length === parsed.nodes.length - 1) {
    const inDeg = new Map();
    const outDeg = new Map();
    for (const n of parsed.nodes) { inDeg.set(n.id, 0); outDeg.set(n.id, 0); }
    for (const e of parsed.edges) {
      outDeg.set(e.from, (outDeg.get(e.from) || 0) + 1);
      inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
    }
    const isLinear =
      Array.from(inDeg.values()).every((v) => v <= 1) &&
      Array.from(outDeg.values()).every((v) => v <= 1);
    if (isLinear) {
      return renderSerpentineFlowchartSvg(parsed, { t, title, desc });
    }
  }

  const nodeMap = new Map();
  for (const n of parsed.nodes) {
    nodeMap.set(n.id, measureFlowchartNode(n, isHorizontal));
  }

  const rankMap = assignRanks(parsed.nodes, parsed.edges);
  const layers = orderNodesInRanks(parsed.nodes, parsed.edges, rankMap);
  if (reverse) layers.reverse();

  // Check if any layer has labeled edges going out -> add extra gap between ranks
  const hasLabeledEdgeBetween = (rk) => {
    const curSet = new Set(layers[rk] || []);
    return parsed.edges.some((e) => e.label && curSet.has(e.from));
  };

  const pad = 40;
  const nodeGapCross = isHorizontal ? 34 : 36;
  const baseRankGap = isHorizontal ? 58 : 54;

  // Compute coordinates along primary and cross axes
  const layerSizes = layers.map((layer) => {
    const crossSum = layer.reduce((acc, id) => {
      const m = nodeMap.get(id);
      return acc + (isHorizontal ? m.h : m.w);
    }, 0) + Math.max(0, layer.length - 1) * nodeGapCross;
    const primaryMax = Math.max(...layer.map((id) => {
      const m = nodeMap.get(id);
      return isHorizontal ? m.w : m.h;
    }), 0);
    return { crossSum, primaryMax };
  });

  const maxCross = Math.max(...layerSizes.map((s) => s.crossSum), 200);
  const totalPrimary =
    layerSizes.reduce((acc, s) => acc + s.primaryMax, 0) +
    layerSizes.slice(0, -1).reduce((acc, _, idx) => acc + baseRankGap + (hasLabeledEdgeBetween(idx) ? 20 : 0), 0);

  let cursor = pad;
  const placedLayers = [];

  for (let rk = 0; rk < layers.length; rk++) {
    const layer = layers[rk];
    const { crossSum, primaryMax } = layerSizes[rk];
    let crossCursor = pad + (maxCross - crossSum) / 2;
    const centerPrimary = cursor + primaryMax / 2;
    placedLayers.push({ centerPrimary, primaryMax, ids: layer });

    for (const id of layer) {
      const m = nodeMap.get(id);
      if (isHorizontal) {
        m.cx = centerPrimary;
        m.cy = crossCursor + m.h / 2;
        crossCursor += m.h + nodeGapCross;
      } else {
        m.cx = crossCursor + m.w / 2;
        m.cy = centerPrimary;
        crossCursor += m.w + nodeGapCross;
      }
      m.rank = rk;
    }

    cursor += primaryMax + baseRankGap + (hasLabeledEdgeBetween(rk) ? 20 : 0);
  }

  // Assign incoming/outgoing slot offsets so multi-edge nodes fan out cleanly
  const outByNode = new Map();
  const inByNode = new Map();
  for (const e of parsed.edges) {
    if (!outByNode.has(e.from)) outByNode.set(e.from, []);
    if (!inByNode.has(e.to)) inByNode.set(e.to, []);
    outByNode.get(e.from).push(e);
    inByNode.get(e.to).push(e);
  }
  for (const list of outByNode.values()) {
    list.sort((a, b) => {
      const ma = nodeMap.get(a.to);
      const mb = nodeMap.get(b.to);
      return isHorizontal ? ma.cy - mb.cy : ma.cx - mb.cx;
    });
  }
  for (const list of inByNode.values()) {
    list.sort((a, b) => {
      const ma = nodeMap.get(a.from);
      const mb = nodeMap.get(b.from);
      return isHorizontal ? ma.cy - mb.cy : ma.cx - mb.cx;
    });
  }

  // Determine right/bottom gutter for long skip edges
  const widthBase = isHorizontal ? totalPrimary + pad * 2 : maxCross + pad * 2;
  const heightBase = isHorizontal ? maxCross + pad * 2 : totalPrimary + pad * 2;

  let extraRight = 0;
  let extraLeft = 0;
  let extraBottom = 0;

  const doesSegmentHitIntermediateNode = (from, to, x1, x2) => {
    const minRk = Math.min(from.rank, to.rank);
    const maxRk = Math.max(from.rank, to.rank);
    if (maxRk - minRk <= 1) return false;
    for (const m of nodeMap.values()) {
      if (m.id === from.id || m.id === to.id) continue;
      if (m.rank > minRk && m.rank < maxRk) {
        const half = (isHorizontal ? m.h : m.w) / 2 + 12;
        const center = isHorizontal ? m.cy : m.cx;
        const minX = Math.min(x1, x2);
        const maxX = Math.max(x1, x2);
        if (center + half >= minX && center - half <= maxX) {
          return true;
        }
      }
    }
    return false;
  };

  let rightLane = 0;
  let leftLane = 0;

  const edgeSvgParts = [];
  const labelSvgParts = [];

  for (const e of parsed.edges) {
    const from = nodeMap.get(e.from);
    const to = nodeMap.get(e.to);
    if (!from || !to) continue;

    const isDashed = e.style === '-.->';
    const isThick = e.style === '==>';
    const isLineOnly = e.style === '---';
    const isAccent = Boolean(e.label);
    const stroke = isAccent ? t.edgeAccent : t.edge;
    const strokeWidth = isThick ? 2.4 : isAccent ? 1.8 : 1.5;
    const dashAttr = isDashed ? ' stroke-dasharray="6 4"' : '';
    const markerAttr = isLineOnly
      ? ''
      : ` marker-end="url(#${isAccent ? 'arrow-accent' : 'arrow'})"`;

    const outs = outByNode.get(e.from) || [e];
    const ins = inByNode.get(e.to) || [e];
    const outIdx = outs.indexOf(e);
    const inIdx = ins.indexOf(e);

    const spreadPort = (node, idx, total, side) => {
      if (total <= 1 || node.shape === 'diamond') return 0;
      const span = Math.min(side * 0.55, (total - 1) * 18);
      return -span / 2 + (idx / (total - 1)) * span;
    };

    let d = '';
    let lx = 0;
    let ly = 0;

    if (!isHorizontal) {
      const goingDown = to.cy >= from.cy;
      const fromOff = from.shape === 'diamond' && Math.abs(to.cx - from.cx) > 35
        ? Math.sign(to.cx - from.cx) * (from.w * 0.34)
        : spreadPort(from, outIdx, outs.length, from.w);
      const toOff = spreadPort(to, inIdx, ins.length, to.w);

      const x1 = from.cx + fromOff;
      const y1 = from.shape === 'diamond' && Math.abs(to.cx - from.cx) > 35
        ? from.cy + from.h * 0.16
        : from.cy + (goingDown ? from.h / 2 : -from.h / 2);
      const x2 = to.cx + toOff;
      const y2 = to.cy + (goingDown ? -to.h / 2 : to.h / 2);

      const rankSpan = Math.abs(to.rank - from.rank);
      const hitsMid = doesSegmentHitIntermediateNode(from, to, x1, x2);

      if (rankSpan >= 2 && hitsMid) {
        // Route cleanly around the outer margin so arrows never slice through boxes!
        const labelLines = e.label ? wrapLabelLines(e.label, 140, 11, true) : null;
        const labelHalfW = labelLines
          ? Math.max(...labelLines.map((l) => estimateTextWidth(l, 11, true)), 16) / 2 + 18
          : 18;
        const goRight = (x1 + x2) / 2 >= widthBase / 2;
        if (goRight) {
          rightLane += 1;
          const laneOffset = rightLane * 24 + (labelLines ? labelHalfW * 0.65 : 0);
          const laneX = widthBase - pad / 2 + laneOffset;
          extraRight = Math.max(extraRight, laneOffset + labelHalfW + 18);
          d = `M ${r(x1)} ${r(y1)} C ${r(x1)} ${r(y1 + 26)}, ${r(laneX)} ${r(y1 + 8)}, ${r(laneX)} ${r(y1 + 42)} L ${r(laneX)} ${r(y2 - 42)} C ${r(laneX)} ${r(y2 - 8)}, ${r(x2)} ${r(y2 - 26)}, ${r(x2)} ${r(y2)}`;
          lx = laneX;
          ly = labelLines ? Math.min(y1 + 78, (y1 + y2) / 2) : (y1 + y2) / 2;
        } else {
          leftLane += 1;
          const laneOffset = leftLane * 24 + (labelLines ? labelHalfW * 0.75 : 0);
          const laneX = pad / 2 - laneOffset;
          extraLeft = Math.max(extraLeft, laneOffset + labelHalfW + 18);
          d = `M ${r(x1)} ${r(y1)} C ${r(x1)} ${r(y1 + 26)}, ${r(laneX)} ${r(y1 + 8)}, ${r(laneX)} ${r(y1 + 42)} L ${r(laneX)} ${r(y2 - 42)} C ${r(laneX)} ${r(y2 - 8)}, ${r(x2)} ${r(y2 - 26)}, ${r(x2)} ${r(y2)}`;
          lx = laneX;
          ly = labelLines ? Math.min(y1 + 88, (y1 + y2) / 2) : (y1 + y2) / 2;
        }
      } else {
        const dy = Math.abs(y2 - y1);
        const ctrl = Math.max(24, Math.min(72, dy * 0.48));
        const c1y = goingDown ? y1 + ctrl : y1 - ctrl;
        const c2y = goingDown ? y2 - ctrl : y2 + ctrl;
        d = `M ${r(x1)} ${r(y1)} C ${r(x1)} ${r(c1y)}, ${r(x2)} ${r(c2y)}, ${r(x2)} ${r(y2)}`;
        // Exact cubic Bézier midpoint at t=0.5 (slightly closer to start for diamond branches)
        const mt = from.shape === 'diamond' ? 0.44 : 0.5;
        const inv = 1 - mt;
        lx = inv ** 3 * x1 + 3 * inv ** 2 * mt * x1 + 3 * inv * mt ** 2 * x2 + mt ** 3 * x2;
        ly = inv ** 3 * y1 + 3 * inv ** 2 * mt * c1y + 3 * inv * mt ** 2 * c2y + mt ** 3 * y2;
      }
    } else {
      const goingRight = to.cx >= from.cx;
      const y1 = from.cy + spreadPort(from, outIdx, outs.length, from.h);
      const x1 = from.cx + (goingRight ? from.w / 2 : -from.w / 2);
      const y2 = to.cy + spreadPort(to, inIdx, ins.length, to.h);
      const x2 = to.cx + (goingRight ? -to.w / 2 : to.w / 2);

      const rankSpan = Math.abs(to.rank - from.rank);
      const hitsMid = doesSegmentHitIntermediateNode(from, to, y1, y2);

      if (rankSpan >= 2 && hitsMid) {
        rightLane += 1;
        const laneY = heightBase - pad / 2 + rightLane * 24;
        extraBottom = Math.max(extraBottom, rightLane * 24 + 28);
        d = `M ${r(x1)} ${r(y1)} C ${r(x1 + 24)} ${r(y1)}, ${r(x1 + 10)} ${r(laneY)}, ${r(x1 + 40)} ${r(laneY)} L ${r(x2 - 40)} ${r(laneY)} C ${r(x2 - 10)} ${r(laneY)}, ${r(x2 - 24)} ${r(y2)}, ${r(x2)} ${r(y2)}`;
        lx = (x1 + x2) / 2;
        ly = laneY;
      } else {
        const dx = Math.abs(x2 - x1);
        const ctrl = Math.max(22, Math.min(60, dx * 0.45));
        const c1x = goingRight ? x1 + ctrl : x1 - ctrl;
        const c2x = goingRight ? x2 - ctrl : x2 + ctrl;
        d = `M ${r(x1)} ${r(y1)} C ${r(c1x)} ${r(y1)}, ${r(c2x)} ${r(y2)}, ${r(x2)} ${r(y2)}`;
        lx = (x1 + x2) / 2;
        ly = (y1 + y2) / 2;
      }
    }

    edgeSvgParts.push(
      `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round"${dashAttr}${markerAttr} />`
    );

    if (e.label) {
      const lines = wrapLabelLines(e.label, 140, 11, true);
      labelSvgParts.push(renderLabelPill({ x: lx, y: ly, lines, fontSize: 11, t }));
    }
  }

  // Shift entire content right if left skip lanes were needed
  const shiftX = extraLeft;
  const finalW = widthBase + extraLeft + extraRight;
  const finalH = heightBase + extraBottom;

  const isSource = (id) => (inByNode.get(id) || []).length === 0;
  const isSink = (id) => (outByNode.get(id) || []).length === 0;

  const nodeSvgParts = [];
  for (const m of nodeMap.values()) {
    const src = isSource(m.id);
    const snk = isSink(m.id);
    const fill =
      m.shape === 'diamond'
        ? t.nodeDecisionBg
        : src || snk
          ? t.nodeAccentBg
          : t.nodeBg;
    const stroke =
      m.shape === 'diamond'
        ? t.nodeDecisionBorder
        : src || snk
          ? t.nodeAccentBorder
          : t.nodeBorder;
    const textFill = src || snk || m.shape === 'diamond' ? t.textAccent : t.text;
    const sw = m.shape === 'diamond' || src || snk ? 1.8 : 1.4;

    if (m.shape === 'diamond') {
      const hw = m.w / 2;
      const hh = m.h / 2;
      nodeSvgParts.push(
        `<g filter="url(#node-shadow)">` +
          `<polygon points="${r(m.cx)},${r(m.cy - hh)} ${r(m.cx + hw)},${r(m.cy)} ${r(m.cx)},${r(m.cy + hh)} ${r(m.cx - hw)},${r(m.cy)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round" />` +
          renderTextLines({ x: m.cx, y: m.cy, lines: m.lines, fontSize: 12, lineHeight: 1.28, fill: textFill, bold: true }) +
        `</g>`
      );
    } else if (m.shape === 'circle') {
      const rad = Math.max(m.w, m.h) / 2;
      nodeSvgParts.push(
        `<g filter="url(#node-shadow)">` +
          `<circle cx="${r(m.cx)}" cy="${r(m.cy)}" r="${r(rad)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" />` +
          renderTextLines({ x: m.cx, y: m.cy, lines: m.lines, fontSize: m.fontSize, lineHeight: m.lineHeight, fill: textFill, bold: src || snk }) +
        `</g>`
      );
    } else {
      const rx = m.shape === 'round' ? 16 : 9;
      nodeSvgParts.push(
        `<g filter="url(#node-shadow)">` +
          `<rect x="${r(m.cx - m.w / 2)}" y="${r(m.cy - m.h / 2)}" width="${r(m.w)}" height="${r(m.h)}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" />` +
          renderTextLines({ x: m.cx, y: m.cy, lines: m.lines, fontSize: m.fontSize, lineHeight: m.lineHeight, fill: textFill, bold: src || snk }) +
        `</g>`
      );
    }
  }

  const body = `<g transform="translate(${r(shiftX)}, 0)">
    ${edgeSvgParts.join('\n    ')}
    ${nodeSvgParts.join('\n    ')}
    ${labelSvgParts.join('\n    ')}
  </g>`;

  return buildSvgShell({
    width: finalW,
    height: finalH,
    title,
    desc: desc || parsed.nodes.map((n) => n.label.replace(/<br\s*\/?>/gi, ' ')).join(' → '),
    t,
    body
  });
}

/* ============================================================================
 * 2. SEQUENCE DIAGRAM PARSER & RENDERER
 * ============================================================================ */

export function parseSequenceDiagram(code) {
  const lines = normalizeMermaidSource(code).split('\n');
  const participants = [];
  const pIndex = new Map();
  const messages = [];

  const ensureParticipant = (id, label) => {
    const cleanId = id.trim();
    if (!pIndex.has(cleanId)) {
      pIndex.set(cleanId, participants.length);
      participants.push({ id: cleanId, label: (label || cleanId).trim() });
    } else if (label) {
      participants[pIndex.get(cleanId)].label = label.trim();
    }
  };

  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('%%')) continue;

    const pMatch = raw.match(/^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i);
    if (pMatch) {
      ensureParticipant(pMatch[1], pMatch[2] || pMatch[1]);
      continue;
    }

    const mMatch = raw.match(/^([A-Za-z0-9_.]+)\s*(-->>|->>|-->|->|--x|-x)\s*([A-Za-z0-9_.]+)\s*:\s*(.*)$/);
    if (mMatch) {
      const from = mMatch[1];
      const arrow = mMatch[2];
      const to = mMatch[3];
      const text = mMatch[4].trim();
      ensureParticipant(from);
      ensureParticipant(to);
      messages.push({
        from,
        to,
        text,
        dashed: arrow.startsWith('--')
      });
    }
  }

  return { participants, messages };
}

function renderSequenceSvg(code, { theme = 'light', title = 'Diagrama de secuencia', desc = '' } = {}) {
  const t = MERMAID_THEMES[theme] || MERMAID_THEMES.light;
  const { participants, messages } = parseSequenceDiagram(code);
  const count = participants.length || 1;
  const pIdx = new Map(participants.map((p, i) => [p.id, i]));

  // Measure participant boxes
  const boxes = participants.map((p) => {
    const lines = wrapLabelLines(p.label, 190, 12.5, true);
    const maxW = Math.max(...lines.map((l) => estimateTextWidth(l, 12.5, true)), 90);
    return {
      ...p,
      lines,
      w: Math.max(150, Math.min(240, maxW + 28)),
      h: Math.max(52, lines.length * 16.5 + 22)
    };
  });

  const maxBoxH = Math.max(...boxes.map((b) => b.h), 54);
  const padX = 40;
  const padTop = 32;
  const padBottom = 32;

  // Base centers ensuring neighboring boxes never touch
  const gaps = new Array(Math.max(0, count - 1)).fill(0);
  for (let i = 0; i < count - 1; i++) {
    gaps[i] = (boxes[i].w + boxes[i + 1].w) / 2 + 54;
  }

  // Widen gaps for single-span horizontal message labels so they stay crisp
  for (const m of messages) {
    const a = pIdx.get(m.from);
    const b = pIdx.get(m.to);
    if (a === b) continue;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const needed = Math.min(340, estimateTextWidth(m.text, 11.5, false) + 38);
    if (hi - lo === 1) {
      gaps[lo] = Math.max(gaps[lo], needed);
    } else {
      const currentSpan = gaps.slice(lo, hi).reduce((s, v) => s + v, 0);
      if (needed > currentSpan) {
        const extra = (needed - currentSpan) / (hi - lo);
        for (let k = lo; k < hi; k++) gaps[k] += extra;
      }
    }
  }

  // Compute extra right space for self-messages on rightmost participant
  let rightExtra = 0;
  for (const m of messages) {
    if (m.from === m.to && pIdx.get(m.from) === count - 1) {
      const w = Math.min(280, estimateTextWidth(m.text, 11.5, false)) + 52;
      rightExtra = Math.max(rightExtra, w);
    }
  }

  const centers = [padX + boxes[0].w / 2];
  for (let i = 0; i < count - 1; i++) {
    centers.push(centers[i] + gaps[i]);
  }

  const totalW = Math.max(centers[count - 1] + boxes[count - 1].w / 2 + padX, centers[count - 1] + rightExtra + padX);

  // Measure row heights
  const topBoxY = padTop;
  let yCursor = topBoxY + maxBoxH + 34;
  const rows = messages.map((m) => {
    const isSelf = m.from === m.to;
    const a = pIdx.get(m.from);
    const b = pIdx.get(m.to);
    const maxW = isSelf
      ? Math.max(200, Math.min(270, gaps[a] ? gaps[a] - 46 : 240))
      : Math.max(180, Math.abs(centers[b] - centers[a]) - 28);
    const lines = wrapLabelLines(m.text, maxW, 11.5, false);
    const labelH = lines.length * 14.8;
    const rowH = isSelf ? Math.max(54, labelH + 34) : Math.max(46, labelH + 26);
    const rowY = yCursor;
    yCursor += rowH;
    return { ...m, a, b, isSelf, lines, y: rowY, h: rowH };
  });

  const lifelineBottom = yCursor + 18;
  const bottomBoxY = lifelineBottom;
  const totalH = bottomBoxY + maxBoxH + padBottom;

  const parts = [];

  // Lifelines
  for (let i = 0; i < count; i++) {
    const cx = centers[i];
    parts.push(
      `<line x1="${r(cx)}" y1="${r(topBoxY + maxBoxH)}" x2="${r(cx)}" y2="${r(lifelineBottom)}" stroke="${t.lifeline}" stroke-width="1.6" stroke-dasharray="5 5" />`
    );
  }

  // Participant header & footer boxes
  const drawParticipantBox = (box, cx, y) => {
    parts.push(
      `<g filter="url(#node-shadow)">` +
        `<rect x="${r(cx - box.w / 2)}" y="${r(y)}" width="${r(box.w)}" height="${r(maxBoxH)}" rx="9" fill="${t.nodeHeaderBg}" stroke="${t.nodeAccentBorder}" stroke-width="1.5" />` +
        `<rect x="${r(cx - box.w / 2 + 12)}" y="${r(y + 1)}" width="${r(box.w - 24)}" height="3" rx="1.5" fill="${t.accent}" opacity="0.85" />` +
        renderTextLines({ x: cx, y: y + maxBoxH / 2 + 2, lines: box.lines, fontSize: 12.2, lineHeight: 1.28, fill: t.text, bold: true }) +
      `</g>`
    );
  };
  for (let i = 0; i < count; i++) {
    drawParticipantBox(boxes[i], centers[i], topBoxY);
    drawParticipantBox(boxes[i], centers[i], bottomBoxY);
  }

  // Messages
  rows.forEach((row, idx) => {
    const stroke = row.dashed ? t.edge : t.edgeAccent;
    const marker = row.dashed ? 'arrow' : 'arrow-accent';
    const dash = row.dashed ? ' stroke-dasharray="6 4"' : '';

    if (row.isSelf) {
      const cx = centers[row.a];
      const loopW = 38;
      const y1 = row.y + 8;
      const y2 = row.y + row.h - 14;
      const labelY = (y1 + y2) / 2;
      const labelX = cx + loopW + 10;
      const labelMaxW = Math.max(...row.lines.map((l) => estimateTextWidth(l, 11.5, false)), 20);
      const pillW = labelMaxW + 14;
      const pillH = row.lines.length * 14.8 + 8;
      parts.push(
        `<path d="M ${r(cx + 4)} ${r(y1)} L ${r(cx + loopW)} ${r(y1)} Q ${r(cx + loopW + 6)} ${r(y1)} ${r(cx + loopW + 6)} ${r(y1 + 6)} L ${r(cx + loopW + 6)} ${r(y2 - 6)} Q ${r(cx + loopW + 6)} ${r(y2)} ${r(cx + loopW)} ${r(y2)} L ${r(cx + 6)} ${r(y2)}" fill="none" stroke="${stroke}" stroke-width="1.7" marker-end="url(#${marker})" />`,
        `<rect x="${r(labelX)}" y="${r(labelY - pillH / 2)}" width="${r(pillW)}" height="${r(pillH)}" rx="6" fill="${t.labelBg}" stroke="${t.labelBorder}" stroke-width="1" opacity="0.96" />`,
        renderTextLines({ x: labelX + 7, y: labelY, lines: row.lines, fontSize: 11.5, lineHeight: 1.28, fill: t.text, anchor: 'start' })
      );
      // Step badge
      parts.push(
        `<circle cx="${r(cx)}" cy="${r(y1)}" r="8.5" fill="${t.accent}" />`,
        `<text x="${r(cx)}" y="${r(y1 + 3.6)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="9.5" font-weight="700" fill="${theme === 'dark' ? '#0c0d10' : '#ffffff'}">${idx + 1}</text>`
      );
    } else {
      const x1 = centers[row.a];
      const x2 = centers[row.b];
      const goingRight = x2 > x1;
      const lineY = row.y + row.h - 14;
      const midX = (x1 + x2) / 2;
      const labelMaxW = Math.max(...row.lines.map((l) => estimateTextWidth(l, 11.5, false)), 20);
      const pillW = labelMaxW + 14;
      const pillH = row.lines.length * 14.8 + 6;
      const labelY = lineY - pillH / 2 - 5;

      parts.push(
        `<line x1="${r(x1 + (goingRight ? 4 : -4))}" y1="${r(lineY)}" x2="${r(x2 + (goingRight ? -4 : 4))}" y2="${r(lineY)}" stroke="${stroke}" stroke-width="1.8"${dash} marker-end="url(#${marker})" />`,
        `<rect x="${r(midX - pillW / 2)}" y="${r(labelY - pillH / 2)}" width="${r(pillW)}" height="${r(pillH)}" rx="6" fill="${t.labelBg}" stroke="${t.labelBorder}" stroke-width="1" opacity="0.96" />`,
        renderTextLines({ x: midX, y: labelY, lines: row.lines, fontSize: 11.5, lineHeight: 1.28, fill: row.dashed ? t.textMuted : t.text })
      );
      parts.push(
        `<circle cx="${r(x1)}" cy="${r(lineY)}" r="8.5" fill="${row.dashed ? t.nodeBorder : t.accent}" />`,
        `<text x="${r(x1)}" y="${r(lineY + 3.6)}" text-anchor="middle" font-family="${FONT_SANS}" font-size="9.5" font-weight="700" fill="${row.dashed ? t.text : theme === 'dark' ? '#0c0d10' : '#ffffff'}">${idx + 1}</text>`
      );
    }
  });

  return buildSvgShell({
    width: totalW,
    height: totalH,
    title,
    desc: desc || participants.map((p) => p.label).join(', '),
    t,
    body: parts.join('\n  ')
  });
}

/* ============================================================================
 * 3. STATE DIAGRAM PARSER & RENDERER
 * ============================================================================ */

export function parseStateDiagram(code) {
  const lines = normalizeMermaidSource(code).split('\n');
  const states = [];
  const stateSet = new Set();
  const transitions = [];

  const ensureState = (id) => {
    const clean = id.trim();
    if (!stateSet.has(clean)) {
      stateSet.add(clean);
      states.push(clean);
    }
    return clean;
  };

  for (let i = 1; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('%%')) continue;
    const m = raw.match(/^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/);
    if (m) {
      const from = ensureState(m[1]);
      const to = ensureState(m[2]);
      const label = m[3] ? unquote(m[3]) : '';
      transitions.push({ from, to, label });
    }
  }

  return { states, transitions };
}

function renderStateSvg(code, { theme = 'light', title = 'Diagrama de estados', desc = '' } = {}) {
  const t = MERMAID_THEMES[theme] || MERMAID_THEMES.light;
  const { states, transitions } = parseStateDiagram(code);
  const realStates = states.filter((s) => s !== '[*]');
  const hasStart = states.includes('[*]');

  // Position nodes with generous breathing room so curved transitions & pills never collide
  const nodeW = 114;
  const nodeH = 56;
  const pos = new Map();

  let W = 960;
  let H = 560;

  if (realStates.length <= 4) {
    // Planar square layout tailored for harmonic state transitions (C, G, Am, F) — zero crossings!
    const leftX = 310;
    const rightX = 690;
    const topY = 195;
    const bottomY = 435;
    if (hasStart) {
      pos.set('[*]', { x: leftX, y: 62, isStart: true });
    }
    // Order slots so primary (C) = top-left, 2nd (G) = top-right, 3rd (F) = bottom-right, 4th (Am) = bottom-left
    const placements = [
      { x: leftX, y: topY },     // C
      { x: rightX, y: topY },    // G
      { x: rightX, y: bottomY }, // F
      { x: leftX, y: bottomY }   // Am
    ];
    realStates.forEach((id, idx) => {
      pos.set(id, { ...placements[idx], isStart: false });
    });
  } else {
    // General circular layout for larger state diagrams
    const radiusX = Math.max(220, realStates.length * 46);
    const radiusY = Math.max(170, realStates.length * 36);
    W = radiusX * 2 + 260;
    H = radiusY * 2 + 240;
    const cx = W / 2;
    const cy = H / 2 + (hasStart ? 24 : 0);
    if (hasStart) {
      pos.set('[*]', { x: cx, y: 56, isStart: true });
    }
    realStates.forEach((id, idx) => {
      const angle = -Math.PI / 2 + (idx / realStates.length) * Math.PI * 2;
      pos.set(id, {
        x: cx + Math.cos(angle) * radiusX,
        y: cy + Math.sin(angle) * radiusY,
        isStart: false
      });
    });
  }

  // Group bidirectional pairs using canonical orientation so opposite curves always separate cleanly
  const pairSeen = new Map();
  const edgeParts = [];
  const labelParts = [];

  for (const tr of transitions) {
    const a = pos.get(tr.from);
    const b = pos.get(tr.to);
    if (!a || !b) continue;

    if (tr.from === tr.to) {
      // Self-transition loop on left of node C
      const sx = a.x - nodeW / 2 + 4;
      const sy = a.y - 12;
      const ex = a.x - nodeW / 2 + 4;
      const ey = a.y + 12;
      const c1x = a.x - nodeW / 2 - 96;
      const c1y = a.y - 54;
      const c2x = a.x - nodeW / 2 - 96;
      const c2y = a.y + 54;
      edgeParts.push(
        `<path d="M ${r(sx)} ${r(sy)} C ${r(c1x)} ${r(c1y)}, ${r(c2x)} ${r(c2y)}, ${r(ex)} ${r(ey)}" fill="none" stroke="${t.edgeAccent}" stroke-width="1.8" marker-end="url(#arrow-accent)" />`
      );
      if (tr.label) {
        const lines = wrapLabelLines(tr.label, 145, 11, true);
        labelParts.push(renderLabelPill({ x: a.x - nodeW / 2 - 118, y: a.y, lines, fontSize: 11, t }));
      }
      continue;
    }

    const sortedPair = [tr.from, tr.to].sort();
    const pairKey = sortedPair.join('::');
    const isForward = tr.from === sortedPair[0];
    const seenCount = pairSeen.get(pairKey) || 0;
    pairSeen.set(pairKey, seenCount + 1);
    const hasReverse = transitions.some((other) => other.from === tr.to && other.to === tr.from);

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;

    // Canonical normal always points perpendicular to sortedPair[0] -> sortedPair[1]
    const pa = pos.get(sortedPair[0]);
    const pb = pos.get(sortedPair[1]);
    const cdx = pb.x - pa.x;
    const cdy = pb.y - pa.y;
    const cdist = Math.hypot(cdx, cdy) || 1;
    const cnx = -cdy / cdist;
    const cny = cdx / cdist;

    const curveOffset = hasReverse ? (isForward ? -72 : 72) : 0;

    const startPad = a.isStart ? 14 : (Math.abs(ux) * (nodeW / 2) + Math.abs(uy) * (nodeH / 2)) * 0.72 + 12;
    const endPad = b.isStart ? 14 : (Math.abs(ux) * (nodeW / 2) + Math.abs(uy) * (nodeH / 2)) * 0.72 + 14;

    const x1 = a.x + ux * startPad + cnx * (curveOffset * 0.22);
    const y1 = a.y + uy * startPad + cny * (curveOffset * 0.22);
    const x2 = b.x - ux * endPad + cnx * (curveOffset * 0.22);
    const y2 = b.y - uy * endPad + cny * (curveOffset * 0.22);

    const midX = (x1 + x2) / 2 + cnx * curveOffset;
    const midY = (y1 + y2) / 2 + cny * curveOffset;

    const isAccent = tr.from === '[*]' || /I\b|V -> I|Prior/i.test(tr.label);
    const stroke = isAccent ? t.edgeAccent : t.edge;
    const marker = isAccent ? 'arrow-accent' : 'arrow';

    edgeParts.push(
      `<path d="M ${r(x1)} ${r(y1)} Q ${r(midX)} ${r(midY)}, ${r(x2)} ${r(y2)}" fill="none" stroke="${stroke}" stroke-width="${isAccent ? 2 : 1.7}" marker-end="url(#${marker})" />`
    );

    if (tr.label) {
      let lx = 0.25 * x1 + 0.5 * midX + 0.25 * x2;
      let ly = 0.25 * y1 + 0.5 * midY + 0.25 * y2;
      if (hasReverse) {
        // Nudge away from the opposite arc so labels always sit cleanly outside the pair
        const side = curveOffset >= 0 ? 1 : -1;
        lx += cnx * side * 22;
        ly += cny * side * 22;
      } else if (tr.from === '[*]') {
        lx += 88;
        ly = a.y + 30;
      } else if (Math.abs(dx) < 10 && tr.from !== '[*]') {
        // Vertical edge (C -> Am or F -> G): place label outward from square center
        const centerX = (310 + 690) / 2;
        lx += a.x < centerX ? -18 : 18;
      }
      const lines = wrapLabelLines(tr.label, 190, 11, true);
      labelParts.push(renderLabelPill({ x: lx, y: ly, lines, fontSize: 11, t }));
    }
  }

  const nodeParts = [];
  for (const [id, p] of pos.entries()) {
    if (p.isStart) {
      nodeParts.push(
        `<circle cx="${r(p.x)}" cy="${r(p.y)}" r="16" fill="${t.startHalo}" />`,
        `<circle cx="${r(p.x)}" cy="${r(p.y)}" r="9" fill="${t.startDot}" />`
      );
    } else {
      const isPrimary = id === realStates[0];
      nodeParts.push(
        `<g filter="url(#node-shadow)">` +
          `<rect x="${r(p.x - nodeW / 2)}" y="${r(p.y - nodeH / 2)}" width="${r(nodeW)}" height="${r(nodeH)}" rx="16" fill="${isPrimary ? t.nodeAccentBg : t.nodeBg}" stroke="${isPrimary ? t.nodeAccentBorder : t.nodeBorder}" stroke-width="${isPrimary ? 2.2 : 1.6}" />` +
          renderTextLines({ x: p.x, y: p.y, lines: [id], fontSize: 17, fill: isPrimary ? t.textAccent : t.text, bold: true }) +
        `</g>`
      );
    }
  }

  return buildSvgShell({
    width: W,
    height: H,
    title,
    desc: desc || `Estados: ${realStates.join(', ')}`,
    t,
    body: [edgeParts.join('\n  '), nodeParts.join('\n  '), labelParts.join('\n  ')].join('\n  ')
  });
}

/* ============================================================================
 * PUBLIC ENTRY POINT
 * ============================================================================ */

export function detectMermaidDiagramType(code) {
  const firstLine = normalizeMermaidSource(code).split('\n')[0]?.trim().toLowerCase() || '';
  if (firstLine.startsWith('sequencediagram')) return 'sequence';
  if (firstLine.startsWith('statediagram')) return 'state';
  if (firstLine.startsWith('flowchart') || firstLine.startsWith('graph')) return 'flowchart';
  return 'unknown';
}

export function renderMermaidToSvg(code, options = {}) {
  const type = detectMermaidDiagramType(code);
  if (type === 'flowchart') {
    return { type, ...renderFlowchartSvg(code, options) };
  }
  if (type === 'sequence') {
    return { type, ...renderSequenceSvg(code, options) };
  }
  if (type === 'state') {
    return { type, ...renderStateSvg(code, options) };
  }
  throw new Error(`Tipo de diagrama Mermaid no soportado para prerenderizado estático: "${type}"`);
}
