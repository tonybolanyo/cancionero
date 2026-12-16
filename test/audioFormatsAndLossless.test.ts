import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_FILE_INPUT_ACCEPT,
  MAX_AUDIO_FILE_BYTES,
  getAudioExtensionFromMimeOrUrl,
  isSupportedAudioFile,
  normalizeAudioMimeType,
  resolveAudioMimeType
} from '../src/lib/audio/audioFormats';
import {
  convertAiffToWavArrayBuffer,
  decodeAudioArrayBufferWithFallback,
  decodeIeee80Extended,
  isAiffBytes
} from '../src/lib/audio/aiffDecoder';

/**
 * Encodes a positive integer sample rate into 10-byte IEEE 754 extended precision (big-endian).
 */
function encodeIeee80Extended(sampleRate: number): Uint8Array {
  const out = new Uint8Array(10);
  if (sampleRate <= 0) return out;
  const exp = Math.floor(Math.log2(sampleRate));
  const biasedExp = exp + 16383;
  out[0] = (biasedExp >> 8) & 0x7f;
  out[1] = biasedExp & 0xff;
  // Normalize so integer bit is bit 31 of hiMantissa
  const mantissa = Math.round(sampleRate * Math.pow(2, 31 - exp)) >>> 0;
  out[2] = (mantissa >>> 24) & 0xff;
  out[3] = (mantissa >>> 16) & 0xff;
  out[4] = (mantissa >>> 8) & 0xff;
  out[5] = mantissa & 0xff;
  return out;
}

function buildSyntheticAiff(options: {
  formType?: 'AIFF' | 'AIFC';
  compressionType?: string;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  sampleBytes: Uint8Array;
}): ArrayBuffer {
  const formType = options.formType || 'AIFF';
  const commSize = formType === 'AIFC' ? 22 : 18;
  const ssndBodySize = 8 + options.sampleBytes.length;
  const totalPayloadSize = 4 + 8 + commSize + 8 + ssndBodySize;
  const buf = new ArrayBuffer(8 + totalPayloadSize);
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      bytes[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, 'FORM');
  view.setUint32(4, totalPayloadSize, false);
  writeAscii(8, formType);

  let offset = 12;
  writeAscii(offset, 'COMM');
  view.setUint32(offset + 4, commSize, false);
  const bytesPerSample = options.bitsPerSample / 8;
  const numFrames = Math.floor(options.sampleBytes.length / (options.channels * bytesPerSample));
  view.setInt16(offset + 8, options.channels, false);
  view.setUint32(offset + 10, numFrames, false);
  view.setInt16(offset + 14, options.bitsPerSample, false);
  bytes.set(encodeIeee80Extended(options.sampleRate), offset + 16);
  if (formType === 'AIFC') {
    writeAscii(offset + 26, options.compressionType || 'NONE');
  }

  offset += 8 + commSize;
  writeAscii(offset, 'SSND');
  view.setUint32(offset + 4, ssndBodySize, false);
  view.setUint32(offset + 8, 0, false); // offset
  view.setUint32(offset + 12, 0, false); // blockSize
  bytes.set(options.sampleBytes, offset + 16);

  return buf;
}

describe('Shared lossless & low-loss audio format registry', () => {
  it('supports lossless and compressed audio files by MIME or extension', () => {
    assert.equal(MAX_AUDIO_FILE_BYTES, 200 * 1024 * 1024);
    assert.ok(AUDIO_FILE_INPUT_ACCEPT.includes('.flac'));
    assert.ok(AUDIO_FILE_INPUT_ACCEPT.includes('.aiff'));
    assert.ok(AUDIO_FILE_INPUT_ACCEPT.includes('.opus'));

    const validFiles = [
      { name: 'master.wav', type: 'audio/wav' },
      { name: 'master.wave', type: '' },
      { name: 'demo.flac', type: '' },
      { name: 'session.aiff', type: 'application/octet-stream' },
      { name: 'session.aif', type: '' },
      { name: 'session.aifc', type: '' },
      { name: 'lossless.alac', type: '' },
      { name: 'logic.caf', type: '' },
      { name: 'mix.m4a', type: 'audio/x-m4a' },
      { name: 'voice.opus', type: '' },
      { name: 'track.ogg', type: 'application/ogg' },
      { name: 'track.oga', type: '' },
      { name: 'stream.aac', type: '' },
      { name: 'note.webm', type: 'audio/webm;codecs=opus' },
      { name: 'song.mp3', type: 'audio/mp3' }
    ];

    for (const file of validFiles) {
      assert.equal(isSupportedAudioFile(file), true, `Expected ${file.name} to be supported`);
    }

    assert.equal(isSupportedAudioFile({ name: 'cover.png', type: 'image/png' }), false);
    assert.equal(isSupportedAudioFile({ name: 'lyrics.txt', type: 'text/plain' }), false);
    assert.equal(isSupportedAudioFile(null), false);
  });

  it('normalizes and resolves MIME types and extensions cleanly across formats', () => {
    assert.equal(normalizeAudioMimeType('', 'studio.aiff'), 'audio/aiff');
    assert.equal(normalizeAudioMimeType('audio/x-aiff', 'studio.aif'), 'audio/aiff');
    assert.equal(normalizeAudioMimeType('application/x-flac', 'master.flac'), 'audio/flac');
    assert.equal(normalizeAudioMimeType('', 'voice.opus'), 'audio/opus');
    assert.equal(normalizeAudioMimeType('application/ogg', 'idea.oga'), 'audio/ogg');
    assert.equal(normalizeAudioMimeType('audio/alac', 'album.m4a'), 'audio/mp4');
    assert.equal(normalizeAudioMimeType('', 'apple.caf'), 'audio/x-caf');
    assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus', 'note.webm'), 'audio/webm');

    assert.equal(resolveAudioMimeType({ name: 'toma.wav', type: '' }), 'audio/wav');
    assert.equal(resolveAudioMimeType({ name: 'toma.flac', type: '' }), 'audio/flac');

    assert.equal(getAudioExtensionFromMimeOrUrl('audio/flac', undefined), 'flac');
    assert.equal(getAudioExtensionFromMimeOrUrl('audio/x-aiff', undefined), 'aiff');
    assert.equal(getAudioExtensionFromMimeOrUrl('audio/opus', undefined), 'opus');
    assert.equal(getAudioExtensionFromMimeOrUrl('', 'https://cdn.example.com/audio/master.aif?token=123'), 'aiff');
    assert.equal(getAudioExtensionFromMimeOrUrl('', 'https://cdn.example.com/audio/master.flac#t=10'), 'flac');
  });
});

describe('AIFF/AIFC lossless PCM decoder & Web Audio fallback', () => {
  it('decodes 80-bit IEEE 754 extended sample rates accurately', () => {
    assert.equal(Math.round(decodeIeee80Extended(encodeIeee80Extended(44100), 0)), 44100);
    assert.equal(Math.round(decodeIeee80Extended(encodeIeee80Extended(48000), 0)), 48000);
    assert.equal(Math.round(decodeIeee80Extended(encodeIeee80Extended(96000), 0)), 96000);
  });

  it('converts 16-bit big-endian AIFF PCM into valid little-endian RIFF/WAVE', () => {
    // 2 frames, 1 channel, 16-bit BE: [0x12, 0x34], [0xFE, 0xDC]
    const pcmBE = new Uint8Array([0x12, 0x34, 0xfe, 0xdc]);
    const aiff = buildSyntheticAiff({
      formType: 'AIFF',
      channels: 1,
      sampleRate: 44100,
      bitsPerSample: 16,
      sampleBytes: pcmBE
    });

    assert.equal(isAiffBytes(new Uint8Array(aiff)), true);

    const wav = convertAiffToWavArrayBuffer(aiff);
    assert.ok(wav);
    const wavBytes = new Uint8Array(wav);
    const wavView = new DataView(wav);

    assert.equal(String.fromCharCode(...wavBytes.slice(0, 4)), 'RIFF');
    assert.equal(String.fromCharCode(...wavBytes.slice(8, 12)), 'WAVE');
    assert.equal(wavView.getUint16(20, true), 1); // PCM
    assert.equal(wavView.getUint16(22, true), 1); // mono
    assert.equal(wavView.getUint32(24, true), 44100);
    assert.equal(wavView.getUint16(34, true), 16);
    assert.equal(wavView.getUint32(40, true), 4);
    // Byte-swapped LE samples: [0x34, 0x12], [0xDC, 0xFE]
    assert.deepEqual(Array.from(wavBytes.slice(44, 48)), [0x34, 0x12, 0xdc, 0xfe]);
  });

  it('converts AIFC sowt (LE) and 8-bit signed AIFF PCM into valid WAV', () => {
    const sowtSamples = new Uint8Array([0x78, 0x56, 0x10, 0x00]);
    const aifcSowt = buildSyntheticAiff({
      formType: 'AIFC',
      compressionType: 'sowt',
      channels: 1,
      sampleRate: 48000,
      bitsPerSample: 16,
      sampleBytes: sowtSamples
    });

    const wavSowt = convertAiffToWavArrayBuffer(aifcSowt)!;
    const wavSowtBytes = new Uint8Array(wavSowt);
    const wavSowtView = new DataView(wavSowt);
    assert.equal(wavSowtView.getUint32(24, true), 48000);
    // sowt preserves little-endian byte order
    assert.deepEqual(Array.from(wavSowtBytes.slice(44, 48)), [0x78, 0x56, 0x10, 0x00]);

    // 8-bit signed (-128 -> 0x80, 0 -> 0x00, +127 -> 0x7F) becomes unsigned (0x00, 0x80, 0xFF)
    const aiff8 = buildSyntheticAiff({
      formType: 'AIFF',
      channels: 1,
      sampleRate: 44100,
      bitsPerSample: 8,
      sampleBytes: new Uint8Array([0x80, 0x00, 0x7f])
    });
    const wav8 = convertAiffToWavArrayBuffer(aiff8)!;
    assert.deepEqual(Array.from(new Uint8Array(wav8).slice(44, 47)), [0x00, 0x80, 0xff]);
  });

  it('falls back to AIFF->WAV conversion in decodeAudioArrayBufferWithFallback when native decoding rejects AIFF', async () => {
    const aiff = buildSyntheticAiff({
      formType: 'AIFF',
      channels: 2,
      sampleRate: 44100,
      bitsPerSample: 16,
      sampleBytes: new Uint8Array([0x01, 0x02, 0x03, 0x04])
    });

    const headersSeen: string[] = [];
    const mockCtx = {
      async decodeAudioData(buf: ArrayBuffer) {
        const magic = String.fromCharCode(...new Uint8Array(buf).slice(0, 4));
        headersSeen.push(magic);
        if (magic === 'FORM') {
          throw new Error('EncodingError: Unable to decode AIFF natively');
        }
        return { duration: 1.5, sampleRate: 44100, numberOfChannels: 2 } as unknown as AudioBuffer;
      }
    } as unknown as BaseAudioContext;

    const decoded = await decodeAudioArrayBufferWithFallback(mockCtx, aiff);
    assert.equal(decoded.sampleRate, 44100);
    assert.deepEqual(headersSeen, ['FORM', 'RIFF']);
  });
});
