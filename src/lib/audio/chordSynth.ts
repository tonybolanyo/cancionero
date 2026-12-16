import { ChordVoicing, getChordVoicing, InstrumentType } from '../music/chordDiagrams';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume();
  }
  return sharedAudioCtx;
}

export function midiToFrequency(midi: number, referenceA4Hz: number = 440): number {
  return referenceA4Hz * Math.pow(2, (midi - 69) / 12);
}

/**
 * Generates a Karplus-Strong plucked-string AudioBuffer at a target frequency.
 * Pure Web Audio DSP without external samples.
 */
function createKarplusStrongBuffer(
  ctx: AudioContext,
  frequencyHz: number,
  durationSec: number = 1.9,
  damping: number = 0.996
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const totalSamples = Math.max(256, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, totalSamples, sampleRate);
  const out = buffer.getChannelData(0);

  const period = Math.max(2, Math.round(sampleRate / Math.max(55, frequencyHz)));
  const delayLine = new Float32Array(period);

  // Initial pluck excitation: filtered white noise burst + soft low-end impulse
  let prevNoise = 0;
  for (let i = 0; i < period; i++) {
    const white = Math.random() * 2 - 1;
    // One-pole low-pass on burst so acoustic strings sound warm instead of harsh
    prevNoise = 0.6 * white + 0.4 * prevNoise;
    delayLine[i] = prevNoise;
  }

  let ptr = 0;
  let lastSample = 0;
  for (let n = 0; n < totalSamples; n++) {
    const current = delayLine[ptr];
    const nextPtr = (ptr + 1) % period;
    // Classic Karplus-Strong 2-point averaging filter + subtle decay
    const avg = damping * 0.5 * (current + delayLine[nextPtr]);
    // Gentle attack smoothing for first 2ms to avoid clicks
    const env = n < sampleRate * 0.002 ? n / (sampleRate * 0.002) : 1;
    delayLine[ptr] = avg;
    lastSample = avg * env;
    out[n] = lastSample;
    ptr = nextPtr;
  }

  return buffer;
}

function playPluckedNote(
  ctx: AudioContext,
  masterGain: GainNode,
  midi: number,
  startTime: number,
  durationSec: number,
  gainAmount: number,
  damping: number
): void {
  const freq = midiToFrequency(midi);
  const buf = createKarplusStrongBuffer(ctx, freq, durationSec, damping);
  const src = ctx.createBufferSource();
  src.buffer = buf;

  const noteGain = ctx.createGain();
  noteGain.gain.setValueAtTime(gainAmount, startTime);
  noteGain.gain.exponentialRampToValueAtTime(0.001, startTime + durationSec);

  // Subtle body resonance lowpass
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(4800, freq * 6.5), startTime);
  filter.Q.setValueAtTime(0.7, startTime);

  src.connect(filter);
  filter.connect(noteGain);
  noteGain.connect(masterGain);

  src.start(startTime);
  src.stop(startTime + durationSec + 0.05);
}

function playPianoNote(
  ctx: AudioContext,
  masterGain: GainNode,
  midi: number,
  startTime: number,
  durationSec: number,
  gainAmount: number
): void {
  const freq = midiToFrequency(midi);
  const noteGain = ctx.createGain();
  noteGain.gain.setValueAtTime(0.0001, startTime);
  noteGain.gain.linearRampToValueAtTime(gainAmount, startTime + 0.015);
  noteGain.gain.exponentialRampToValueAtTime(gainAmount * 0.45, startTime + 0.35);
  noteGain.gain.exponentialRampToValueAtTime(0.0008, startTime + durationSec);

  // Warm additive electric/acoustic piano timbre (fundamental + 2nd + 3rd harmonic)
  const harmonics: Array<{ mult: number; amp: number; type: OscillatorType }> = [
    { mult: 1, amp: 0.72, type: 'triangle' },
    { mult: 2, amp: 0.22, type: 'sine' },
    { mult: 3, amp: 0.08, type: 'sine' }
  ];

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.min(4200, freq * 5), startTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2), startTime + durationSec);

  filter.connect(noteGain);
  noteGain.connect(masterGain);

  for (const h of harmonics) {
    const osc = ctx.createOscillator();
    osc.type = h.type;
    osc.frequency.setValueAtTime(freq * h.mult, startTime);
    const hGain = ctx.createGain();
    hGain.gain.setValueAtTime(h.amp, startTime);
    osc.connect(hGain);
    hGain.connect(filter);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.04);
  }
}

/**
 * Plays a chord in real time in the browser using Web Audio API:
 *  - Guitar / Ukulele: Karplus-Strong plucked strings with natural 26ms strum offset
 *  - Piano: Warm additive synthesis
 */
export function playChordPreview(
  chordSymbol: string,
  instrument: InstrumentType = 'guitar',
  tuning?: string,
  capoFret: number = 0,
  voicingOverride?: ChordVoicing
): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const voicing = voicingOverride ?? getChordVoicing(chordSymbol, instrument, tuning);
  const now = ctx.currentTime + 0.01;

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.45, now);
  masterGain.connect(ctx.destination);

  // When previewing a chord shape directly while capo is set, capo transposition can be passed via sounding chord
  const notes = voicing.midiNotes.map(n => n + (capoFret > 0 && instrument === 'guitar' ? 0 : 0));

  if (instrument === 'piano') {
    const perNoteGain = Math.min(0.24, 0.75 / Math.max(1, notes.length));
    notes.forEach((midi, idx) => {
      playPianoNote(ctx, masterGain, midi, now + idx * 0.012, 1.85, perNoteGain);
    });
  } else {
    const strumStep = instrument === 'ukulele' ? 0.022 : 0.028;
    const duration = instrument === 'ukulele' ? 1.5 : 2.1;
    const damping = instrument === 'ukulele' ? 0.9945 : 0.9965;
    const perNoteGain = Math.min(0.26, 0.85 / Math.max(1, notes.length));

    notes.forEach((midi, idx) => {
      playPluckedNote(ctx, masterGain, midi, now + idx * strumStep, duration, perNoteGain, damping);
    });
  }
}

/**
 * Plays a single reference tone (for tuner reference pitches).
 */
export function playReferenceNote(frequencyHz: number, durationSec: number = 1.6): void {
  const ctx = getAudioContext();
  if (!ctx || frequencyHz <= 0) return;
  const now = ctx.currentTime + 0.01;

  const buf = createKarplusStrongBuffer(ctx, frequencyHz, durationSec, 0.997);
  const src = ctx.createBufferSource();
  src.buffer = buf;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.32, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

  src.connect(gain);
  gain.connect(ctx.destination);
  src.start(now);
  src.stop(now + durationSec + 0.05);
}

export interface ProgressionChordStep {
  chord: string;
  /** Duration in beats (defaults to beatsPerBar if omitted) */
  beats?: number;
}

export interface ProgressionPlayOptions {
  tempo?: number;
  timeSignature?: string;
  instrument?: InstrumentType;
  tuning?: string;
  /** Default beats per chord when step.beats is omitted (defaults to 1 bar) */
  beatsPerChord?: number;
  loop?: boolean;
  voicingMap?: Record<string, ChordVoicing>;
  onChordChange?: (index: number, chord: string) => void;
  onEnded?: () => void;
}

export interface ProgressionPlaybackHandle {
  stop: () => void;
}

function parseBeatsPerBar(timeSignature?: string): number {
  if (!timeSignature) return 4;
  const parts = timeSignature.split('/').map(Number);
  if (parts.length === 2 && Number.isFinite(parts[0]) && parts[0] > 0) {
    if (parts[0] === 6 && parts[1] === 8) return 2; // 6/8 felt in 2 dotted-quarter beats (or 3s)
    if (parts[0] === 12 && parts[1] === 8) return 4;
    return Math.min(8, Math.max(2, parts[0]));
  }
  return 4;
}

/**
 * Plays a chord progression in real time synced to BPM and time signature
 * using Web Audio Karplus-Strong / additive synthesis with strummed voicing.
 */
export function playChordProgression(
  steps: Array<string | ProgressionChordStep>,
  options: ProgressionPlayOptions = {}
): ProgressionPlaybackHandle {
  const normalized: ProgressionChordStep[] = steps
    .map(s => (typeof s === 'string' ? { chord: s } : s))
    .filter(s => s.chord && s.chord !== 'N.C.');

  if (normalized.length === 0) {
    options.onEnded?.();
    return { stop: () => {} };
  }

  const ctx = getAudioContext();
  if (!ctx) {
    options.onEnded?.();
    return { stop: () => {} };
  }

  const tempo = Math.max(40, Math.min(240, options.tempo || 96));
  const beatSec = 60 / tempo;
  const defaultBeats = options.beatsPerChord ?? parseBeatsPerBar(options.timeSignature);
  const instrument: InstrumentType = options.instrument || 'guitar';

  let stopped = false;
  const activeTimers: number[] = [];
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.42, ctx.currentTime);
  masterGain.connect(ctx.destination);

  const schedulePass = (passStartTime: number) => {
    if (stopped) return;

    let offsetSec = 0;
    normalized.forEach((step, idx) => {
      const chordBeats = Math.max(0.5, step.beats ?? defaultBeats);
      const stepDurationSec = chordBeats * beatSec;
      const startTime = passStartTime + offsetSec;
      const delayMs = Math.max(0, (startTime - ctx.currentTime) * 1000);

      const timer = window.setTimeout(() => {
        if (stopped) return;
        options.onChordChange?.(idx, step.chord);
      }, delayMs);
      activeTimers.push(timer);

      const voicing = options.voicingMap?.[step.chord] ?? getChordVoicing(step.chord, instrument, options.tuning);
      const notes = voicing.midiNotes;
      const ringDuration = Math.min(2.6, Math.max(0.45, stepDurationSec * 0.96));

      if (instrument === 'piano') {
        const perNoteGain = Math.min(0.22, 0.72 / Math.max(1, notes.length));
        notes.forEach((midi, nIdx) => {
          playPianoNote(ctx, masterGain, midi, startTime + nIdx * 0.01, ringDuration, perNoteGain);
        });
      } else {
        const strumStep = instrument === 'ukulele' ? 0.018 : 0.022;
        const damping = instrument === 'ukulele' ? 0.994 : 0.996;
        const perNoteGain = Math.min(0.24, 0.82 / Math.max(1, notes.length));

        // Downstroke on chord start
        notes.forEach((midi, nIdx) => {
          playPluckedNote(ctx, masterGain, midi, startTime + nIdx * strumStep, ringDuration, perNoteGain, damping);
        });

        // Subtle mid-bar acoustic brush on longer bars (>= 3 beats)
        if (chordBeats >= 3 && stepDurationSec >= 1.2) {
          const halfTime = startTime + stepDurationSec * 0.5;
          const upperNotes = notes.slice(-3);
          upperNotes.forEach((midi, nIdx) => {
            playPluckedNote(
              ctx,
              masterGain,
              midi,
              halfTime + nIdx * 0.016,
              Math.max(0.35, stepDurationSec * 0.45),
              perNoteGain * 0.55,
              damping
            );
          });
        }
      }

      offsetSec += stepDurationSec;
    });

    const endMs = Math.max(0, (passStartTime + offsetSec - ctx.currentTime) * 1000);
    const endTimer = window.setTimeout(() => {
      if (stopped) return;
      if (options.loop) {
        schedulePass(ctx.currentTime + 0.04);
      } else {
        options.onEnded?.();
      }
    }, endMs);
    activeTimers.push(endTimer);
  };

  schedulePass(ctx.currentTime + 0.03);

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      activeTimers.forEach(id => clearTimeout(id));
      activeTimers.length = 0;
      try {
        masterGain.gain.cancelScheduledValues(ctx.currentTime);
        masterGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.04);
      } catch {
        // ignore audio context teardown errors
      }
      options.onEnded?.();
    }
  };
}

export interface TabPlayOptions {
  tempo?: number;
  timeSignature?: string;
  loop?: boolean;
  withMetronome?: boolean;
  countInBars?: number;
  startColumnIndex?: number;
  onColumnChange?: (columnIndex: number) => void;
  onBeatTick?: (beatInBar: number, isAccent: boolean) => void;
  onEnded?: () => void;
}

export interface TabPlaybackHandle {
  stop: () => void;
}

function scheduleMetronomeClickAt(
  ctx: AudioContext,
  destination: AudioNode,
  when: number,
  isAccent: boolean
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(isAccent ? 1240 : 880, when);
  osc.frequency.exponentialRampToValueAtTime(isAccent ? 620 : 440, when + 0.03);

  gain.gain.setValueAtTime(0.0001, when);
  gain.gain.linearRampToValueAtTime(isAccent ? 0.22 : 0.12, when + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0008, when + 0.045);

  osc.connect(gain);
  gain.connect(destination);
  osc.start(when);
  osc.stop(when + 0.05);
}

/**
 * Plays an immediate single metronome tick (useful for Tap-Tempo and Tap-Rhythm feedback).
 */
export function playMetronomeClick(isAccent: boolean = false): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  scheduleMetronomeClickAt(ctx, ctx.destination, ctx.currentTime + 0.004, isAccent);
}

function parseMetronomePulseSpec(timeSignature?: string): { pulseStepBeats: number; pulsesPerBar: number } {
  const clean = (timeSignature || '4/4').trim();
  const match = clean.match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
  if (!match) return { pulseStepBeats: 1, pulsesPerBar: 4 };
  const num = parseInt(match[1], 10);
  const den = parseInt(match[2], 10);
  if (den === 8 && num % 3 === 0 && num >= 6) {
    return { pulseStepBeats: 1.5, pulsesPerBar: Math.max(2, Math.round(num / 3)) };
  }
  const quarterBeatsPerBar = Math.max(1, Math.min(12, Math.round(num * (4 / Math.max(1, den)))));
  return { pulseStepBeats: 1, pulsesPerBar: quarterBeatsPerBar };
}

/**
 * Plays a parsed tablature block (`ParsedTabBlock`) in real time using Karplus-Strong
 * plucked-string synthesis with bass/guitar/ukulele timbre profiles, slides, bends,
 * legato hammer-ons/pull-offs, muted hits, rests, exact note durations, and optional metronome.
 */
export function playTabSequence(
  block: import('../music/tabNotation').ParsedTabBlock,
  options: TabPlayOptions = {}
): TabPlaybackHandle {
  const startFrom = Math.max(0, options.startColumnIndex ?? 0);
  const playableColumns = block.columns
    .map((col, idx) => ({ col, idx }))
    .filter(
      (item) =>
        item.idx >= startFrom &&
        !item.col.isBarline &&
        (item.col.isRest || item.col.notes.length > 0)
    );

  if (playableColumns.length === 0) {
    options.onEnded?.();
    return { stop: () => {} };
  }

  const ctx = getAudioContext();
  if (!ctx) {
    options.onEnded?.();
    return { stop: () => {} };
  }

  const resolvedTempo = options.tempo ?? block.tempo ?? 96;
  const tempo = Math.max(35, Math.min(260, resolvedTempo));
  const beatSec = 60 / tempo;
  const timeSig = options.timeSignature ?? block.timeSignature ?? '4/4';
  const { pulseStepBeats, pulsesPerBar } = parseMetronomePulseSpec(timeSig);
  const pulseSec = beatSec * pulseStepBeats;
  const withMetronome = Boolean(options.withMetronome);
  const countInBars = Math.max(0, Math.min(2, options.countInBars ?? 0));

  let stopped = false;
  const activeTimers: number[] = [];

  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.48, ctx.currentTime);
  masterGain.connect(ctx.destination);

  const isBass = block.instrument === 'bass';
  const isUke = block.instrument === 'ukulele';
  const baseDamping = isBass ? 0.9978 : isUke ? 0.9942 : 0.9962;

  const schedulePass = (passStartTime: number, includeCountIn: boolean) => {
    if (stopped) return;
    let offsetSec = 0;

    if (includeCountIn && countInBars > 0) {
      const countInPulses = countInBars * pulsesPerBar;
      for (let b = 0; b < countInPulses; b++) {
        const beatTime = passStartTime + b * pulseSec;
        const beatInBar = b % pulsesPerBar;
        const isAccent = beatInBar === 0;
        scheduleMetronomeClickAt(ctx, masterGain, beatTime, isAccent);
        const tickDelayMs = Math.max(0, (beatTime - ctx.currentTime) * 1000);
        const tId = window.setTimeout(() => {
          if (!stopped) options.onBeatTick?.(beatInBar, isAccent);
        }, tickDelayMs);
        activeTimers.push(tId);
      }
      offsetSec += countInPulses * pulseSec;
    }

    const sequenceStartOffset = offsetSec;
    let totalSequenceBeats = 0;

    for (let p = 0; p < playableColumns.length; p++) {
      const { col, idx } = playableColumns[p];
      const durBeats = Math.max(0.125, col.durationBeats || 0.5);
      const stepDur = Math.max(0.055, durBeats * beatSec);
      const startTime = passStartTime + offsetSec;
      const delayMs = Math.max(0, (startTime - ctx.currentTime) * 1000);

      const timer = window.setTimeout(() => {
        if (stopped) return;
        options.onColumnChange?.(idx);
      }, delayMs);
      activeTimers.push(timer);

      const isRestCol = Boolean(col.isRest || col.notes.length === 0);
      if (isRestCol) {
        offsetSec += stepDur;
        totalSequenceBeats += durBeats;
        continue;
      }

      const nextCol = playableColumns[p + 1]?.col;
      const nextIsRest = Boolean(nextCol && (nextCol.isRest || nextCol.notes.length === 0));
      const perNoteGain = Math.min(0.28, 0.85 / Math.max(1, col.notes.length));

      col.notes.forEach((note, nIdx) => {
        const openMidi = block.openMidi[note.stringIndex] ?? 64;

        if (note.fret === 'x') {
          const mutedFreq = midiToFrequency(openMidi + 2);
          const buf = createKarplusStrongBuffer(ctx, mutedFreq, 0.08, 0.84);
          const src = ctx.createBufferSource();
          src.buffer = buf;
          const g = ctx.createGain();
          g.gain.setValueAtTime(perNoteGain * 0.65, startTime);
          g.gain.exponentialRampToValueAtTime(0.001, startTime + 0.07);
          src.connect(g);
          g.connect(masterGain);
          src.start(startTime);
          src.stop(startTime + 0.09);
          return;
        }

        const midi = openMidi + note.fret;
        const freq = midiToFrequency(midi);
        const ringDur = nextIsRest
          ? Math.min(3.5, Math.max(0.08, stepDur * 0.94))
          : Math.min(4.2, Math.max(stepDur * 1.15, 0.32));
        const buf = createKarplusStrongBuffer(ctx, freq, ringDur, baseDamping);
        const src = ctx.createBufferSource();
        src.buffer = buf;

        // Check if previous note on same string linked into this note via hammer/pull/slide
        let linkedFromPrev = false;
        let linkedAsSlide = false;
        if (p > 0) {
          const prevCol = playableColumns[p - 1].col;
          const prevSameString = prevCol.notes.find(
            (pn) => pn.stringIndex === note.stringIndex && typeof pn.fret === 'number'
          );
          if (prevSameString?.linkToNext) {
            linkedFromPrev = true;
            linkedAsSlide =
              prevSameString.linkToNext === '/' ||
              prevSameString.linkToNext === '\\' ||
              prevSameString.linkToNext === 'b';
          }
        }

        // Apply pitch glide if this note slides or bends into next note on same string
        if (note.linkToNext === '/' || note.linkToNext === '\\' || note.linkToNext === 'b') {
          const nextSame = nextCol?.notes.find(
            (nn) => nn.stringIndex === note.stringIndex && typeof nn.fret === 'number'
          );
          if (nextSame && typeof nextSame.fret === 'number') {
            const targetFreq = midiToFrequency(openMidi + nextSame.fret);
            const ratio = Math.max(0.5, Math.min(2.0, targetFreq / Math.max(30, freq)));
            src.playbackRate.setValueAtTime(1, startTime);
            src.playbackRate.linearRampToValueAtTime(ratio, startTime + stepDur * 0.88);
          }
        } else if (note.ornament === 'b') {
          src.playbackRate.setValueAtTime(1, startTime);
          src.playbackRate.linearRampToValueAtTime(1.122, startTime + Math.min(0.22, stepDur * 0.65));
        }

        const noteGain = ctx.createGain();
        const attackScale = linkedAsSlide ? 0.72 : linkedFromPrev ? 0.82 : 1.0;
        const strumDelay = nIdx * 0.012;
        if (linkedFromPrev) {
          noteGain.gain.setValueAtTime(0.001, startTime + strumDelay);
          noteGain.gain.linearRampToValueAtTime(perNoteGain * attackScale, startTime + strumDelay + 0.018);
        } else {
          noteGain.gain.setValueAtTime(perNoteGain * attackScale, startTime + strumDelay);
        }
        noteGain.gain.exponentialRampToValueAtTime(0.001, startTime + strumDelay + ringDur);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(
          isBass ? Math.min(2200, freq * 5.2) : Math.min(4800, freq * 6.5),
          startTime
        );
        filter.Q.setValueAtTime(0.7, startTime);

        src.connect(filter);
        filter.connect(noteGain);
        noteGain.connect(masterGain);

        src.start(startTime + strumDelay);
        src.stop(startTime + strumDelay + ringDur + 0.05);
      });

      offsetSec += stepDur;
      totalSequenceBeats += durBeats;
    }

    // Synchronized metronome click across the exact pulses of the tab phrase
    if (withMetronome && totalSequenceBeats > 0) {
      const totalClicks = Math.max(1, Math.ceil(totalSequenceBeats / pulseStepBeats - 0.05));
      for (let b = 0; b < totalClicks; b++) {
        const beatTime = passStartTime + sequenceStartOffset + b * pulseSec;
        const beatInBar = b % pulsesPerBar;
        const isAccent = beatInBar === 0;
        scheduleMetronomeClickAt(ctx, masterGain, beatTime, isAccent);
        const tickDelayMs = Math.max(0, (beatTime - ctx.currentTime) * 1000);
        const tId = window.setTimeout(() => {
          if (!stopped) options.onBeatTick?.(beatInBar, isAccent);
        }, tickDelayMs);
        activeTimers.push(tId);
      }
    }

    const endMs = Math.max(0, (passStartTime + offsetSec - ctx.currentTime) * 1000);
    const endTimer = window.setTimeout(() => {
      if (stopped) return;
      if (options.loop) {
        schedulePass(ctx.currentTime + 0.05, false);
      } else {
        options.onEnded?.();
      }
    }, endMs);
    activeTimers.push(endTimer);
  };

  schedulePass(ctx.currentTime + 0.03, true);

  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      activeTimers.forEach((id) => clearTimeout(id));
      activeTimers.length = 0;
      try {
        masterGain.gain.cancelScheduledValues(ctx.currentTime);
        masterGain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.04);
      } catch {
        // ignore audio context teardown errors
      }
      options.onEnded?.();
    }
  };
}


