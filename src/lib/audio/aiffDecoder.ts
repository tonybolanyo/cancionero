/**
 * Pure TypeScript AIFF/AIFC PCM -> WAV converter and Web Audio decoding helper.
 * Enables lossless AIFF/AIF audio files (common on macOS / Logic Pro / Pro Tools)
 * to decode and play reliably even in browsers without native AIFF support (e.g. Chrome/Firefox).
 */

export function isAiffBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  const form =
    bytes[0] === 0x46 && bytes[1] === 0x4f && bytes[2] === 0x52 && bytes[3] === 0x4d; // "FORM"
  if (!form) return false;

  const isAiff =
    bytes[8] === 0x41 && bytes[9] === 0x49 && bytes[10] === 0x46 && bytes[11] === 0x46; // "AIFF"
  const isAifc =
    bytes[8] === 0x41 && bytes[9] === 0x49 && bytes[10] === 0x46 && bytes[11] === 0x43; // "AIFC"
  return isAiff || isAifc;
}

function readAscii(bytes: Uint8Array, offset: number, len: number): string {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += String.fromCharCode(bytes[offset + i]);
  }
  return out;
}

/**
 * Decodes an 80-bit IEEE 754 extended precision big-endian float (used for AIFF sampleRate).
 */
export function decodeIeee80Extended(bytes: Uint8Array, offset: number): number {
  const sign = (bytes[offset] & 0x80) !== 0 ? -1 : 1;
  const exponent = ((bytes[offset] & 0x7f) << 8) | bytes[offset + 1];

  const hiMantissa =
    ((bytes[offset + 2] << 24) |
      (bytes[offset + 3] << 16) |
      (bytes[offset + 4] << 8) |
      bytes[offset + 5]) >>>
    0;
  const loMantissa =
    ((bytes[offset + 6] << 24) |
      (bytes[offset + 7] << 16) |
      (bytes[offset + 8] << 8) |
      bytes[offset + 9]) >>>
    0;

  if (exponent === 0 && hiMantissa === 0 && loMantissa === 0) {
    return 0;
  }
  if (exponent === 0x7fff) {
    return sign * Infinity;
  }

  const exp = exponent - 16383;
  const value =
    hiMantissa * Math.pow(2, exp - 31) + loMantissa * Math.pow(2, exp - 63);
  return sign * value;
}

/**
 * Converts an uncompressed AIFF or AIFC (NONE / sowt / twos / fl32) buffer into a standard WAV ArrayBuffer.
 * Returns null if the AIFF uses a non-PCM compressed codec or is malformed.
 */
export function convertAiffToWavArrayBuffer(aiffBuffer: ArrayBuffer): ArrayBuffer | null {
  const bytes = new Uint8Array(aiffBuffer);
  if (!isAiffBytes(bytes)) return null;

  const formType = readAscii(bytes, 8, 4);
  const view = new DataView(aiffBuffer);

  let numChannels = 0;
  let numSampleFrames = 0;
  let bitsPerSample = 0;
  let sampleRate = 0;
  let compressionType = 'NONE';
  let ssndDataStart = -1;
  let ssndDataByteLength = 0;

  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const chunkId = readAscii(bytes, offset, 4);
    const chunkSize = view.getUint32(offset + 4, false);
    const dataStart = offset + 8;
    const dataEnd = Math.min(bytes.length, dataStart + chunkSize);

    if (chunkId === 'COMM' && dataStart + 18 <= dataEnd) {
      numChannels = view.getInt16(dataStart, false);
      numSampleFrames = view.getUint32(dataStart + 2, false);
      bitsPerSample = view.getInt16(dataStart + 6, false);
      sampleRate = Math.round(decodeIeee80Extended(bytes, dataStart + 8));

      if (formType === 'AIFC' && dataStart + 22 <= dataEnd) {
        compressionType = readAscii(bytes, dataStart + 18, 4);
      }
    } else if (chunkId === 'SSND' && dataStart + 8 <= dataEnd) {
      const ssndOffset = view.getUint32(dataStart, false);
      ssndDataStart = dataStart + 8 + ssndOffset;
      ssndDataByteLength = Math.max(0, dataEnd - ssndDataStart);
    }

    const paddedSize = chunkSize + (chunkSize % 2);
    if (paddedSize <= 0 && chunkSize === 0) {
      offset = dataStart;
    } else {
      offset = dataStart + paddedSize;
    }
  }

  if (
    numChannels <= 0 ||
    numChannels > 16 ||
    sampleRate <= 0 ||
    ssndDataStart < 0 ||
    ssndDataByteLength <= 0
  ) {
    return null;
  }

  const supportedCompressions = new Set(['NONE', 'twos', 'sowt', 'fl32', 'FL32']);
  if (!supportedCompressions.has(compressionType)) {
    return null;
  }

  const isFloat32 = compressionType === 'fl32' || compressionType === 'FL32';
  const isLittleEndianInput = compressionType === 'sowt';

  if (isFloat32) {
    bitsPerSample = 32;
  } else if (![8, 16, 24, 32].includes(bitsPerSample)) {
    return null;
  }

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = numChannels * bytesPerSample;
  const expectedPcmBytes =
    numSampleFrames > 0
      ? Math.min(ssndDataByteLength, numSampleFrames * frameSize)
      : ssndDataByteLength;
  const alignedPcmBytes = Math.floor(expectedPcmBytes / frameSize) * frameSize;
  if (alignedPcmBytes <= 0) return null;

  const wavBuffer = new ArrayBuffer(44 + alignedPcmBytes);
  const wavView = new DataView(wavBuffer);
  const wavBytes = new Uint8Array(wavBuffer);

  // RIFF/WAVE header
  wavBytes.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  wavView.setUint32(4, 36 + alignedPcmBytes, true);
  wavBytes.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"
  wavBytes.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  wavView.setUint32(16, 16, true); // PCM fmt chunk size
  wavView.setUint16(20, isFloat32 ? 3 : 1, true); // AudioFormat: 1=PCM, 3=IEEE Float
  wavView.setUint16(22, numChannels, true);
  wavView.setUint32(24, sampleRate, true);
  wavView.setUint32(28, sampleRate * frameSize, true); // ByteRate
  wavView.setUint16(32, frameSize, true); // BlockAlign
  wavView.setUint16(34, bitsPerSample, true);
  wavBytes.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  wavView.setUint32(40, alignedPcmBytes, true);

  const src = bytes.subarray(ssndDataStart, ssndDataStart + alignedPcmBytes);
  const dst = wavBytes.subarray(44);

  if (bitsPerSample === 8) {
    // AIFF 8-bit PCM is signed (-128..127); WAV 8-bit PCM is unsigned (0..255)
    for (let i = 0; i < alignedPcmBytes; i++) {
      dst[i] = src[i] ^ 0x80;
    }
  } else if (isLittleEndianInput) {
    dst.set(src);
  } else {
    // Big-endian -> Little-endian byte swap per sample
    for (let i = 0; i < alignedPcmBytes; i += bytesPerSample) {
      for (let b = 0; b < bytesPerSample; b++) {
        dst[i + b] = src[i + bytesPerSample - 1 - b];
      }
    }
  }

  return wavBuffer;
}

/**
 * Decodes an audio ArrayBuffer using Web Audio `decodeAudioData`, with a lossless
 * pure-TS AIFF -> WAV fallback for browsers that lack native AIFF decoding.
 */
export async function decodeAudioArrayBufferWithFallback(
  audioContext: BaseAudioContext,
  arrayBuffer: ArrayBuffer
): Promise<AudioBuffer> {
  try {
    return await audioContext.decodeAudioData(arrayBuffer.slice(0));
  } catch (nativeErr) {
    const bytes = new Uint8Array(arrayBuffer);
    if (isAiffBytes(bytes)) {
      const wavBuffer = convertAiffToWavArrayBuffer(arrayBuffer);
      if (wavBuffer) {
        return await audioContext.decodeAudioData(wavBuffer);
      }
    }
    throw nativeErr;
  }
}

/**
 * Creates a playable Object URL for <audio> elements.
 * If the file is an AIFF and the browser cannot play audio/aiff natively,
 * converts the uncompressed PCM stream losslessly to WAV so HTML5 <audio> works everywhere.
 */
export async function createPlayableAudioObjectUrl(
  file: File | Blob
): Promise<{ url: string; convertedFromAiff: boolean }> {
  const lowerName = 'name' in file && typeof (file as File).name === 'string'
    ? (file as File).name.toLowerCase()
    : '';
  const mime = (file.type || '').toLowerCase();
  const looksLikeAiff =
    mime.includes('aiff') ||
    lowerName.endsWith('.aiff') ||
    lowerName.endsWith('.aif') ||
    lowerName.endsWith('.aifc');

  if (looksLikeAiff && typeof document !== 'undefined') {
    const probe = document.createElement('audio');
    const canPlay = probe.canPlayType('audio/aiff') || probe.canPlayType('audio/x-aiff');
    if (!canPlay) {
      try {
        const buffer = await file.arrayBuffer();
        const wavBuffer = convertAiffToWavArrayBuffer(buffer);
        if (wavBuffer) {
          const wavBlob = new Blob([wavBuffer], { type: 'audio/wav' });
          return { url: URL.createObjectURL(wavBlob), convertedFromAiff: true };
        }
      } catch {
        // Fall through to raw ObjectURL
      }
    }
  }

  return { url: URL.createObjectURL(file), convertedFromAiff: false };
}
