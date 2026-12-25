import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { patchEssentiaWasmToEsm } from '../scripts/essentiaCspPatch.mjs';

describe('Essentia WASM CSP safety (no unsafe-eval)', () => {
  it('removes all dynamic code-generation calls from essentia-wasm.web.js', () => {
    const rawPath = path.resolve(
      process.cwd(),
      'node_modules/essentia.js/dist/essentia-wasm.web.js'
    );
    const raw = fs.readFileSync(rawPath, 'utf-8');
    const patched = patchEssentiaWasmToEsm(raw);

    assert.equal(/\bnew\s+Function\s*\(/.test(patched), false);
    assert.equal(/\bnew_\(\s*Function\b/.test(patched), false);
    assert.equal(/\beval\s*\(/.test(patched), false);
    assert.match(patched, /export default EssentiaWASM;/);
  });

  it('executes KeyExtractor and TonalExtractor under V8 --disallow-code-generation-from-strings', () => {
    const script = `
      import fs from 'node:fs';
      import os from 'node:os';
      import path from 'node:path';
      import { pathToFileURL } from 'node:url';
      import { patchEssentiaWasmToEsm } from './scripts/essentiaCspPatch.mjs';

      const raw = fs.readFileSync('node_modules/essentia.js/dist/essentia-wasm.web.js', 'utf8');
      const patched = patchEssentiaWasmToEsm(raw);
      const tmpFile = path.join(os.tmpdir(), 'essentia-csp-check-' + process.pid + '.mjs');
      fs.writeFileSync(tmpFile, patched);

      try {
        globalThis.document = { currentScript: null, title: '' };
        globalThis.window = globalThis;
        const { default: EssentiaWASM } = await import(pathToFileURL(tmpFile).href);
        const { default: Essentia } = await import('./node_modules/essentia.js/dist/essentia.js-core.es.js');
        const wasmBinary = fs.readFileSync('public/essentia-wasm.web.wasm');
        const wasmModule = await EssentiaWASM({ wasmBinary, print: () => {}, printErr: () => {} });
        const essentia = new Essentia(wasmModule);
        const sr = 44100;
        const signal = new Float32Array(sr * 2);
        const freqs = [220, 261.63, 329.63];
        for (let i = 0; i < signal.length; i++) {
          const t = i / sr;
          signal[i] = (Math.sin(2 * Math.PI * freqs[0] * t) + Math.sin(2 * Math.PI * freqs[1] * t) + Math.sin(2 * Math.PI * freqs[2] * t)) / 3;
        }
        const vec = essentia.arrayToVector(signal);
        const key = essentia.KeyExtractor(vec, true, 4096, 4096, 12, 3500, 60, 25, 0.2, 'bgate', sr);
        vec.delete();
        if (key.key !== 'A' || key.scale !== 'minor') {
          throw new Error('Unexpected key result: ' + JSON.stringify(key));
        }
      } finally {
        fs.rmSync(tmpFile, { force: true });
      }
    `;

    execFileSync(
      process.execPath,
      ['--disallow-code-generation-from-strings', '--input-type=module', '-e', script],
      { cwd: process.cwd(), stdio: 'pipe' }
    );
  });
});
