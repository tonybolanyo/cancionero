import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyHpssToSpectrogram,
  applyVocalPresenceAttenuationInPlace,
  buildMidSideAccompaniment
} from '../src/lib/audio/hpssVocalSuppression';

function rms(signal: Float32Array, start = 0, end = signal.length): number {
  let sum = 0;
  const n = Math.max(1, end - start);
  for (let i = start; i < end; i++) sum += signal[i] * signal[i];
  return Math.sqrt(sum / n);
}

describe('hpssVocalSuppression (Paso 8)', () => {
  it('separates sustained horizontal harmonic lines from vertical broadband percussive spikes', () => {
    const T = 24;
    const B = 48;
    const harmonicBin = 14;
    const percussiveFrame = 12;

    const specs: Float32Array[] = [];
    for (let t = 0; t < T; t++) {
      const row = new Float32Array(B);
      row[harmonicBin] = 1.0; // sustained harmonic tone across time
      if (t === percussiveFrame) {
        // broadband drum transient hitting all bins
        for (let k = 0; k < B; k++) {
          row[k] = Math.max(row[k], 0.95);
        }
      }
      specs.push(row);
    }

    const res = applyHpssToSpectrogram(specs, {
      timeKernelSize: 9,
      freqKernelSize: 9,
      wienerPower: 2,
      maskFloor: 0.05
    });

    assert.equal(res.frameCount, T);
    // Harmonic bin away from transient must remain nearly untouched
    assert.ok(res.harmonicMagnitudes[5][harmonicBin] > 0.95);
    // Broadband percussive energy on a non-harmonic bin must be heavily suppressed
    assert.ok(
      res.harmonicMagnitudes[percussiveFrame][30] < 0.1,
      `expected percussive bin suppressed <0.1, got ${res.harmonicMagnitudes[percussiveFrame][30]}`
    );
    // At the exact intersection (H=1.0, P=0.95), Wiener mask splits H^2/(H^2+P^2) ≈ 0.526
    // while broadband percussive bins drop to the 0.05 floor.
    assert.ok(
      res.harmonicMagnitudes[percussiveFrame][harmonicBin] > 0.5 &&
        res.harmonicMagnitudes[percussiveFrame][harmonicBin] >
          res.harmonicMagnitudes[percussiveFrame][30] * 8,
      `expected harmonic bin Wiener-preserved during hit (~0.526), got ${res.harmonicMagnitudes[percussiveFrame][harmonicBin]}`
    );
  });

  it('handles empty and ultra-short spectrograms gracefully', () => {
    const empty = applyHpssToSpectrogram([]);
    assert.equal(empty.frameCount, 0);
    assert.deepEqual(empty.harmonicMagnitudes, []);

    const short = applyHpssToSpectrogram([new Float32Array([1, 2, 3, 4]), new Float32Array([1, 2, 3, 4])]);
    assert.equal(short.frameCount, 2);
    assert.equal(short.harmonicEnergyRatio, 1);
  });

  it('skips Mid/Side vocal suppression on near-mono stereo tracks (sideRatio <= 0.12)', () => {
    const sr = 44100;
    const len = sr;
    const left = new Float32Array(len);
    const right = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const s = 0.4 * Math.sin((2 * Math.PI * 440 * i) / sr);
      left[i] = s;
      right[i] = s * 0.99; // virtually identical mono center
    }

    const res = buildMidSideAccompaniment(left, right, sr);
    assert.equal(res.sideSuppressionApplied, false);
    assert.equal(res.sideMixWeight, 0);
    assert.ok(Math.abs(rms(res.harmonic) - rms(res.mono)) < 1e-5);
  });

  it('attenuates centered vocals (>220 Hz) while preserving mono bass (<220 Hz) and stereo guitars', () => {
    const sr = 44100;
    const len = sr;
    const left = new Float32Array(len);
    const right = new Float32Array(len);

    // Case A: pure centered bass (100 Hz) + stereo guitar (440 Hz panned L/R)
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const bass = 0.45 * Math.sin(2 * Math.PI * 100 * t); // centered <220 Hz
      const stereoGtrL = 0.35 * Math.sin(2 * Math.PI * 330 * t);
      const stereoGtrR = -0.35 * Math.sin(2 * Math.PI * 330 * t); // pure Side >220 Hz
      left[i] = bass + stereoGtrL;
      right[i] = bass + stereoGtrR;
    }

    const bassStereo = buildMidSideAccompaniment(left, right, sr);
    assert.equal(bassStereo.sideSuppressionApplied, true);
    assert.ok(bassStereo.sideMixWeight > 0 && bassStereo.sideMixWeight <= 0.65);

    // Compare 100 Hz energy retained via DFT correlation on second half (after filter settles)
    const energyAt = (sig: Float32Array, freq: number) => {
      let re = 0;
      let im = 0;
      const start = Math.floor(sr * 0.25);
      const n = sr - start;
      for (let i = start; i < sr; i++) {
        const angle = (2 * Math.PI * freq * i) / sr;
        re += sig[i] * Math.cos(angle);
        im -= sig[i] * Math.sin(angle);
      }
      return Math.hypot(re, im) / n;
    };

    const origBass = energyAt(bassStereo.mono, 100);
    const outBass = energyAt(bassStereo.harmonic, 100);
    assert.ok(
      outBass > origBass * 0.85,
      `expected mono bass (<220 Hz) preserved, orig=${origBass.toFixed(4)}, out=${outBass.toFixed(4)}`
    );

    // Case B: centered vocal (1200 Hz) + wide stereo guitar (330 Hz)
    const vLeft = new Float32Array(len);
    const vRight = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const centeredVocal = 0.4 * Math.sin(2 * Math.PI * 1200 * t);
      const sideGuitar = 0.25 * Math.sin(2 * Math.PI * 330 * t);
      vLeft[i] = centeredVocal + sideGuitar;
      vRight[i] = centeredVocal - sideGuitar;
    }

    const vocalMix = buildMidSideAccompaniment(vLeft, vRight, sr);
    assert.equal(vocalMix.sideSuppressionApplied, true);
    const origVocal = energyAt(vocalMix.mono, 1200);
    const outVocal = energyAt(vocalMix.harmonic, 1200);
    assert.ok(
      outVocal < origVocal * 0.65,
      `expected centered vocal attenuated, orig=${origVocal.toFixed(4)}, out=${outVocal.toFixed(4)}`
    );
  });

  it('attenuates modulated vocal-presence energy (800-2400 Hz) while leaving steady chord frames intact', () => {
    const sampleRate = 44100;
    const fftSize = 4096;
    const numBins = fftSize / 2 + 1;
    const hzPerBin = sampleRate / fftSize;
    const binOf = (hz: number) => Math.round(hz / hzPerBin);

    // Steady chord spectrogram: strong 140-750 Hz body, constant gentle 800-2400 Hz harmonics
    const steadySpecs: Float32Array[] = [];
    for (let t = 0; t < 10; t++) {
      const row = new Float32Array(numBins);
      row[binOf(261)] = 1.0;
      row[binOf(329)] = 0.9;
      row[binOf(392)] = 0.9;
      row[binOf(1200)] = 0.25;
      steadySpecs.push(row);
    }

    const steadyRes = applyVocalPresenceAttenuationInPlace(steadySpecs, { sampleRate, fftSize });
    assert.equal(steadyRes.attenuatedFrames, 0);
    assert.equal(steadyRes.averageVocalGain, 1);

    // Singing phrase spectrogram: strong sweeping vibrato/formant energy in 800-2400 Hz
    const vocalSpecs: Float32Array[] = [];
    for (let t = 0; t < 10; t++) {
      const row = new Float32Array(numBins);
      row[binOf(261)] = 0.35;
      row[binOf(392)] = 0.35;
      // Alternating vibrato peak across 1000..1800 Hz creating high flux + dominance
      const vocalFreq = 1000 + (t % 2 === 0 ? 0 : 320);
      row[binOf(vocalFreq)] = 1.2;
      row[binOf(vocalFreq + 50)] = 0.9;
      vocalSpecs.push(row);
    }

    const beforeBody = vocalSpecs[5][binOf(261)];
    const beforeVocal = vocalSpecs[5][binOf(1320)];
    const vocalRes = applyVocalPresenceAttenuationInPlace(vocalSpecs, {
      sampleRate,
      fftSize,
      minGain: 0.42
    });

    assert.ok(vocalRes.attenuatedFrames >= 5, `expected attenuated frames >= 5, got ${vocalRes.attenuatedFrames}`);
    assert.ok(vocalRes.averageVocalGain < 0.85, `expected reduced gain, got ${vocalRes.averageVocalGain}`);
    assert.equal(vocalSpecs[5][binOf(261)], beforeBody, 'instrument body (<750 Hz) must stay untouched');
    assert.ok(vocalSpecs[5][binOf(1320)] < beforeVocal * 0.75, 'vocal band should be smoothly attenuated');
  });
});
