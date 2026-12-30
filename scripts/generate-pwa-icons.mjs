#!/usr/bin/env node
/**
 * Generates public/icon.svg and crisp antialiased PNG PWA icons
 * (pwa-192x192.png, pwa-512x512.png, pwa-maskable-512x512.png, apple-touch-icon.png)
 * from a single geometric vector emblem representing Cancionero's guitar & audio lab.
 *
 * Uses `sharp` (already in package.json) so vector and raster outputs stay 100% in sync.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

/**
 * Generates a mathematically exact precision gear path centered at (cx, cy).
 * Slightly tapered trapezoidal teeth read crisply from 16px favicon up to 512px splash.
 */
function buildGearPath({
  cx = 256,
  cy = 256,
  teeth = 12,
  outerR = 204,
  rootR = 172,
  toothTopHalfAngle = 0.095,
  toothBaseHalfAngle = 0.145,
  startAngle = -Math.PI / 2 + Math.PI / 12
} = {}) {
  const step = (Math.PI * 2) / teeth;
  const pt = (r, a) => [
    (cx + r * Math.cos(a)).toFixed(2),
    (cy + r * Math.sin(a)).toFixed(2)
  ];

  const commands = [];
  for (let i = 0; i < teeth; i++) {
    const center = startAngle + i * step;
    const p1 = pt(rootR, center - toothBaseHalfAngle);
    const p2 = pt(outerR, center - toothTopHalfAngle);
    const p3 = pt(outerR, center + toothTopHalfAngle);
    const p4 = pt(rootR, center + toothBaseHalfAngle);

    if (i === 0) {
      commands.push(`M ${p1[0]} ${p1[1]}`);
    } else {
      commands.push(`A ${rootR} ${rootR} 0 0 1 ${p1[0]} ${p1[1]}`);
    }
    commands.push(`L ${p2[0]} ${p2[1]}`);
    commands.push(`A ${outerR} ${outerR} 0 0 1 ${p3[0]} ${p3[1]}`);
    commands.push(`L ${p4[0]} ${p4[1]}`);
  }
  commands.push('Z');
  return commands.join(' ');
}

/**
 * Builds subtle radial audio-dial / lab calibration ticks inside the dark chamber.
 */
function buildDialTicks({
  cx = 256,
  cy = 256,
  count = 24,
  rInner = 125,
  rOuter = 134,
  skipZones = []
} = {}) {
  const lines = [];
  for (let i = 0; i < count; i++) {
    const deg = (i * 360) / count;
    if (skipZones.some(([min, max]) => deg >= min && deg <= max)) continue;
    const rad = ((deg - 90) * Math.PI) / 180;
    const isMajor = i % 3 === 0;
    const r0 = isMajor ? rInner - 3 : rInner;
    const x1 = (cx + r0 * Math.cos(rad)).toFixed(2);
    const y1 = (cy + r0 * Math.sin(rad)).toFixed(2);
    const x2 = (cx + rOuter * Math.cos(rad)).toFixed(2);
    const y2 = (cy + rOuter * Math.sin(rad)).toFixed(2);
    lines.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#fbbf24" stroke-opacity="${
        isMajor ? '0.45' : '0.2'
      }" stroke-width="${isMajor ? '4' : '2.5'}" stroke-linecap="round" />`
    );
  }
  return lines.join('\n      ');
}

/**
 * Shared vector emblem:
 * - Outer 12-tooth precision machined gear (audio lab / luthier worm-gear / acoustic rosette)
 * - Radial calibration ticks inside the dark chamber (analog audio studio dial)
 * - Sculpted classic 3+3 acoustic guitar headstock emerging from the lower gear rim,
 *   complete with 6 side tuning pegs, dual classical slots with tuner rollers,
 *   precision nut bar, and converging neck strings.
 */
function buildEmblemSvg({ scale = 1, rounded = true, fullBleed = false } = {}) {
  const gearOuterPath = buildGearPath({
    cx: 256,
    cy: 256,
    teeth: 12,
    outerR: 204,
    rootR: 173,
    toothTopHalfAngle: 0.086,
    toothBaseHalfAngle: 0.136,
    startAngle: -Math.PI / 2 + Math.PI / 12
  });

  // Skip ticks behind top headstock crown and bottom neck exit
  const ticks = buildDialTicks({
    cx: 256,
    cy: 256,
    count: 24,
    rInner: 132,
    rOuter: 140,
    skipZones: [
      [0, 32],
      [328, 360],
      [152, 208]
    ]
  });

  const bgRect = fullBleed
    ? `<rect width="512" height="512" fill="url(#bgGrad)" />`
    : `<rect width="512" height="512" rx="${rounded ? 112 : 0}" fill="url(#bgGrad)" />`;

  const innerFrame =
    !fullBleed && rounded
      ? `<rect x="18" y="18" width="476" height="476" rx="96" fill="none" stroke="#f59e0b" stroke-opacity="0.24" stroke-width="4" />`
      : '';

  const emblemTransform =
    scale === 1
      ? ''
      : ` transform="translate(256 256) scale(${scale}) translate(-256 -256)"`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1b1815" />
      <stop offset="55%" stop-color="#12100e" />
      <stop offset="100%" stop-color="#090807" />
    </linearGradient>
    <radialGradient id="ambientGlow" cx="50%" cy="46%" r="52%">
      <stop offset="0%" stop-color="#f59e0b" stop-opacity="0.16" />
      <stop offset="65%" stop-color="#d97706" stop-opacity="0.04" />
      <stop offset="100%" stop-color="#090807" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="amberGrad" x1="15%" y1="5%" x2="85%" y2="95%">
      <stop offset="0%" stop-color="#fde68a" />
      <stop offset="30%" stop-color="#fbbf24" />
      <stop offset="72%" stop-color="#f59e0b" />
      <stop offset="100%" stop-color="#b45309" />
    </linearGradient>
    <linearGradient id="headstockGrad" x1="30%" y1="0%" x2="70%" y2="100%">
      <stop offset="0%" stop-color="#fde68a" />
      <stop offset="35%" stop-color="#fbbf24" />
      <stop offset="82%" stop-color="#d97706" />
      <stop offset="100%" stop-color="#b45309" />
    </linearGradient>
    <linearGradient id="stringGrad" gradientUnits="userSpaceOnUse" x1="256" y1="322" x2="256" y2="404">
      <stop offset="0%" stop-color="#fef3c7" />
      <stop offset="55%" stop-color="#fbbf24" />
      <stop offset="100%" stop-color="#d97706" />
    </linearGradient>
    <clipPath id="cavityClip">
      <circle cx="256" cy="256" r="146" />
    </clipPath>
  </defs>

  <!-- Obsidian workshop canvas -->
  ${bgRect}
  <rect width="512" height="512" rx="${!fullBleed && rounded ? 112 : 0}" fill="url(#ambientGlow)" />
  ${innerFrame}

  <g${emblemTransform}>
    <!-- Precision 12-tooth gear / acoustic rosette wheel -->
    <path
      d="${gearOuterPath}"
      fill="url(#amberGrad)"
      fill-rule="evenodd"
    />
    <!-- Dark inner chamber carved out of gear -->
    <circle cx="256" cy="256" r="147" fill="#100e0c" />
    <!-- Crisp inner machined chamfer -->
    <circle cx="256" cy="256" r="146" fill="none" stroke="#92400e" stroke-opacity="0.65" stroke-width="3.5" />

    <!-- Analog audio-lab dial calibration ticks -->
    <g>
      ${ticks}
    </g>

    <!-- Guitar headstock, 3+3 tuning pegs, ivory nut & 6-string fretboard -->
    <g>
      <!-- Left tuning pegs (3x, aligned machine heads) -->
      <rect x="168" y="182" width="24" height="9" rx="4.5" fill="#d97706" />
      <rect x="150" y="176" width="21" height="21" rx="8" fill="url(#amberGrad)" />
      <rect x="168" y="219" width="24" height="9" rx="4.5" fill="#d97706" />
      <rect x="150" y="213" width="21" height="21" rx="8" fill="url(#amberGrad)" />
      <rect x="168" y="256" width="24" height="9" rx="4.5" fill="#d97706" />
      <rect x="150" y="250" width="21" height="21" rx="8" fill="url(#amberGrad)" />

      <!-- Right tuning pegs (3x, aligned machine heads) -->
      <rect x="320" y="182" width="24" height="9" rx="4.5" fill="#d97706" />
      <rect x="341" y="176" width="21" height="21" rx="8" fill="url(#amberGrad)" />
      <rect x="320" y="219" width="24" height="9" rx="4.5" fill="#d97706" />
      <rect x="341" y="213" width="21" height="21" rx="8" fill="url(#amberGrad)" />
      <rect x="320" y="256" width="24" height="9" rx="4.5" fill="#d97706" />
      <rect x="341" y="250" width="21" height="21" rx="8" fill="url(#amberGrad)" />

      <!-- Dark ebony fretboard neck rising cleanly from the lower gear rim -->
      <g clip-path="url(#cavityClip)">
        <rect x="219" y="318" width="74" height="88" fill="#17120e" />
        <!-- Amber neck binding rails -->
        <rect x="217" y="318" width="5" height="88" fill="url(#amberGrad)" />
        <rect x="290" y="318" width="5" height="88" fill="url(#amberGrad)" />
        <!-- Fret wires (subtle machined silver-amber bars) -->
        <rect x="222" y="352" width="68" height="3.5" rx="1.5" fill="#92400e" fill-opacity="0.72" />
        <rect x="222" y="384" width="68" height="3.5" rx="1.5" fill="#92400e" fill-opacity="0.58" />
        <!-- Six crisp guitar strings (rect avoids zero-width line bbox issues across renderers) -->
        <rect x="229.0" y="321" width="3.4" height="85" fill="url(#stringGrad)" />
        <rect x="239.3" y="321" width="3.1" height="85" fill="url(#stringGrad)" />
        <rect x="249.6" y="321" width="2.8" height="85" fill="url(#stringGrad)" />
        <rect x="259.9" y="321" width="2.5" height="85" fill="url(#stringGrad)" />
        <rect x="270.2" y="321" width="2.3" height="85" fill="url(#stringGrad)" />
        <rect x="280.4" y="321" width="2.0" height="85" fill="url(#stringGrad)" />
      </g>

      <!-- Symmetrical sculpted classical/acoustic guitar headstock silhouette -->
      <path
        d="M 256 146
           C 242 146, 232 137, 213 137
           C 196 137, 187 147, 189 164
           L 192 276
           C 193 292, 203 305, 216 315
           L 220 318
           L 292 318
           L 296 315
           C 309 305, 319 292, 320 276
           L 323 164
           C 325 147, 316 137, 299 137
           C 280 137, 270 146, 256 146 Z"
        fill="url(#headstockGrad)"
      />

      <!-- Dual slotted headstock channels (classical/acoustic signature) -->
      <rect x="215" y="168" width="24" height="118" rx="12" fill="#100e0c" />
      <rect x="273" y="168" width="24" height="118" rx="12" fill="#100e0c" />

      <!-- Horizontal tuning-roller pins across the slots -->
      <rect x="213" y="183" width="28" height="7" rx="3.5" fill="#fbbf24" />
      <rect x="213" y="220" width="28" height="7" rx="3.5" fill="#fbbf24" />
      <rect x="213" y="257" width="28" height="7" rx="3.5" fill="#fbbf24" />
      <rect x="271" y="183" width="28" height="7" rx="3.5" fill="#fbbf24" />
      <rect x="271" y="220" width="28" height="7" rx="3.5" fill="#fbbf24" />
      <rect x="271" y="257" width="28" height="7" rx="3.5" fill="#fbbf24" />

      <!-- Guitar nut (cejuela) bar dividing headstock from fretboard -->
      <rect x="215" y="313" width="82" height="10" rx="3.5" fill="#100e0c" />
      <rect x="217" y="315" width="78" height="6" rx="2" fill="#fef3c7" />
    </g>
  </g>
</svg>
`;
}

if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}

// 1. Master vector SVG (favicon & PWA SVG icon)
const masterSvg = buildEmblemSvg({ scale: 1, rounded: true, fullBleed: false });
fs.writeFileSync(path.join(publicDir, 'icon.svg'), masterSvg, 'utf-8');
console.log(`✅ Generated public/icon.svg (${Buffer.byteLength(masterSvg, 'utf-8')} bytes)`);

// 2. Raster PNG variants rendered directly from the same vector geometry
const specs = [
  { file: 'pwa-192x192.png', size: 192, scale: 0.94, rounded: true, fullBleed: false },
  { file: 'pwa-512x512.png', size: 512, scale: 0.94, rounded: true, fullBleed: false },
  { file: 'pwa-maskable-512x512.png', size: 512, scale: 0.72, rounded: false, fullBleed: true },
  { file: 'apple-touch-icon.png', size: 180, scale: 0.88, rounded: false, fullBleed: true }
];

for (const spec of specs) {
  const svg = buildEmblemSvg({
    scale: spec.scale,
    rounded: spec.rounded,
    fullBleed: spec.fullBleed
  });
  const outPath = path.join(publicDir, spec.file);
  const pngBuffer = await sharp(Buffer.from(svg), { density: 288 })
    .resize(spec.size, spec.size, { kernel: 'lanczos3' })
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  fs.writeFileSync(outPath, pngBuffer);
  console.log(`✅ Generated public/${spec.file} (${pngBuffer.length} bytes)`);
}
