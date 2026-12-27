import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseRulerTickStep,
  clampFragmentRange,
  computeMaxZoomForDuration,
  computeWaveformWindowPeaks,
  formatRulerTime,
  formatTimecodeMs,
  getZoomWindow,
  parseTimecodeMs,
  roundToMs,
  stepZoomFactor
} from '../src/lib/audio/timecode';

describe('timecode MM:SS:mmm formatting and parsing', () => {
  it('formats seconds into zero-padded MM:SS:mmm with rounding carry', () => {
    assert.equal(formatTimecodeMs(0), '00:00:000');
    assert.equal(formatTimecodeMs(-5), '00:00:000');
    assert.equal(formatTimecodeMs(12.345), '00:12:345');
    assert.equal(formatTimecodeMs(65.007), '01:05:007');
    assert.equal(formatTimecodeMs(59.9996), '01:00:000');
    assert.equal(formatTimecodeMs(3661.25), '61:01:250');
  });

  it('parses MM:SS:mmm, MM:SS.mmm, MM:SS, HH:MM:SS:mmm, and seconds', () => {
    assert.equal(parseTimecodeMs('00:00:000'), 0);
    assert.equal(parseTimecodeMs('01:23:450'), 83.45);
    assert.equal(parseTimecodeMs('1:5:50'), 65.05);
    assert.equal(parseTimecodeMs('00:12.345'), 12.345);
    assert.equal(parseTimecodeMs('02:30'), 150);
    assert.equal(parseTimecodeMs('01:02:03:400'), 3723.4);
    assert.equal(parseTimecodeMs('14.25'), 14.25);
    assert.equal(parseTimecodeMs('14,250'), 14.25);
  });

  it('rejects malformed or out-of-range timecodes', () => {
    assert.equal(parseTimecodeMs(''), null);
    assert.equal(parseTimecodeMs('abc'), null);
    assert.equal(parseTimecodeMs('00:60:000'), null);
    assert.equal(parseTimecodeMs('00:12:1000'), null);
    assert.equal(parseTimecodeMs('-00:05:000'), null);
  });

  it('clamps fragment ranges cleanly inside audio duration', () => {
    assert.deepEqual(clampFragmentRange(-2, 5, 30), { startSec: 0, endSec: 5 });
    assert.deepEqual(clampFragmentRange(25, 40, 30), { startSec: 25, endSec: 30 });
    assert.deepEqual(clampFragmentRange(10, 10, 30, 0.05), { startSec: 10, endSec: 10.05 });
    assert.deepEqual(clampFragmentRange(29.99, 30, 30, 0.05), { startSec: 29.95, endSec: 30 });
    assert.deepEqual(clampFragmentRange(0, 0, 0), { startSec: 0, endSec: 0 });
  });

  it('rounds strictly to millisecond precision', () => {
    assert.equal(roundToMs(1.23456), 1.235);
    assert.equal(roundToMs(-1), 0);
  });
});

describe('waveform window peaks and viewport helpers', () => {
  it('computes accurate zoomed min/max peaks localized to the visible window', () => {
    const sr = 1000;
    const len = 4000; // 4 seconds
    const ch0 = new Float32Array(len);
    const ch1 = new Float32Array(len);
    // Place a sharp spike at t = 2.5s (sample 2500)
    ch0[2500] = 0.8;
    ch1[2500] = 0.4; // stereo average = 0.6
    ch0[2501] = -0.6;
    ch1[2501] = -0.2; // stereo average = -0.4

    const buf = {
      numberOfChannels: 2,
      length: len,
      sampleRate: sr,
      getChannelData: (ch: number) => (ch === 0 ? ch0 : ch1)
    };

    const silentWindow = computeWaveformWindowPeaks(buf, 0, 1, 10);
    assert.ok(silentWindow.every((p) => p.max === 0 && p.min === 0));

    const spikeWindow = computeWaveformWindowPeaks(buf, 2.0, 3.0, 10);
    assert.equal(spikeWindow.length, 10);
    assert.ok(Math.abs(spikeWindow[5].max - 0.6) < 0.001);
    assert.ok(Math.abs(spikeWindow[5].min - -0.4) < 0.001);
  });

  it('computes clamped zoom windows and adaptive ruler ticks', () => {
    const full = getZoomWindow(100, 1, 50);
    assert.deepEqual(full, { viewStartSec: 0, viewEndSec: 100, visibleDurationSec: 100 });

    const leftEdge = getZoomWindow(100, 4, 2);
    assert.equal(leftEdge.viewStartSec, 0);
    assert.equal(leftEdge.viewEndSec, 25);

    const rightEdge = getZoomWindow(100, 4, 98);
    assert.equal(rightEdge.viewStartSec, 75);
    assert.equal(rightEdge.viewEndSec, 100);

    const msTicks = chooseRulerTickStep(0.3);
    assert.equal(msTicks.showMs, true);
    assert.equal(formatRulerTime(1.25, true, false), '0:01:250');

    const tenthTicks = chooseRulerTickStep(3);
    assert.equal(tenthTicks.showTenths, true);
    assert.equal(formatRulerTime(1.2, false, true), '0:01.2');

    const maxZ = computeMaxZoomForDuration(120);
    assert.ok(maxZ >= 128);
    assert.equal(stepZoomFactor(2, 'in', maxZ), 4);
    assert.equal(stepZoomFactor(2, 'out', maxZ), 1);
  });
});
