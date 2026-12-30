/**
 * Deterministic, browser- and Node-compatible Mermaid source normalization & hashing.
 * Keep in exact sync with `hashMermaidCode` in `src/lib/docs/fundamentosMeta.ts`.
 */

export function normalizeMermaidCode(code) {
  return String(code ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
}

export function hashMermaidCode(code) {
  const input = normalizeMermaidCode(code);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, 12);
}
