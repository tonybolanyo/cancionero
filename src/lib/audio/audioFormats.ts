/**
 * Shared registry of supported audio formats (lossless, low-loss, and standard)
 * used consistently across client upload pickers, Web Audio DSP analysis,
 * Google Drive sync, export utilities, and backend Gemini endpoints.
 */

export const MAX_AUDIO_FILE_BYTES = 200 * 1024 * 1024; // 200 MB limit (accommodates uncompressed WAV/AIFF & FLAC)

export const ALLOWED_AUDIO_MIMES = new Set<string>([
  // Uncompressed lossless
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/vnd.wave',
  'audio/l16',
  'audio/aiff',
  'audio/x-aiff',
  'sound/aiff',
  // Lossless compressed
  'audio/flac',
  'audio/x-flac',
  'application/x-flac',
  'audio/alac',
  'audio/x-caf',
  'audio/caf',
  // High-efficiency / low-loss & standard
  'audio/opus',
  'audio/ogg',
  'application/ogg',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/aac',
  'audio/x-aac',
  'audio/aacp',
  'audio/webm',
  'audio/mp3',
  'audio/mpeg'
]);

export const ALLOWED_AUDIO_EXTENSIONS = new Set<string>([
  '.wav',
  '.wave',
  '.flac',
  '.aiff',
  '.aif',
  '.aifc',
  '.alac',
  '.caf',
  '.m4a',
  '.mp4',
  '.opus',
  '.ogg',
  '.oga',
  '.aac',
  '.webm',
  '.weba',
  '.mp3'
]);

export const AUDIO_FILE_INPUT_ACCEPT =
  'audio/*,.wav,.wave,.flac,.aiff,.aif,.aifc,.alac,.caf,.m4a,.mp4,.opus,.ogg,.oga,.aac,.webm,.weba,.mp3';

export const SUPPORTED_AUDIO_FORMATS_LABEL =
  'WAV, FLAC, AIFF, M4A (ALAC/AAC), OGG/Opus, AAC, WebM, MP3';

export const SUPPORTED_AUDIO_SHORT_LABEL = 'WAV, FLAC, AIFF, M4A, OGG/Opus, MP3';

export function normalizeAudioMimeType(
  requestedMime: unknown,
  filename?: string,
  fallbackMime: string = 'audio/mpeg'
): string {
  const rawMime =
    typeof requestedMime === 'string'
      ? requestedMime.split(';')[0].toLowerCase().trim()
      : '';
  const lowerName = (filename || '').toLowerCase().trim();

  if (
    rawMime.includes('wav') ||
    rawMime === 'audio/l16' ||
    lowerName.endsWith('.wav') ||
    lowerName.endsWith('.wave')
  ) {
    return 'audio/wav';
  }
  if (
    rawMime.includes('aiff') ||
    lowerName.endsWith('.aiff') ||
    lowerName.endsWith('.aif') ||
    lowerName.endsWith('.aifc')
  ) {
    return 'audio/aiff';
  }
  if (rawMime.includes('flac') || lowerName.endsWith('.flac')) {
    return 'audio/flac';
  }
  if (rawMime === 'audio/opus' || lowerName.endsWith('.opus')) {
    return 'audio/opus';
  }
  if (
    rawMime === 'audio/ogg' ||
    rawMime === 'application/ogg' ||
    lowerName.endsWith('.ogg') ||
    lowerName.endsWith('.oga')
  ) {
    return 'audio/ogg';
  }
  if (rawMime.includes('caf') || lowerName.endsWith('.caf')) {
    return 'audio/x-caf';
  }
  if (
    rawMime === 'audio/x-m4a' ||
    rawMime === 'audio/m4a' ||
    rawMime === 'audio/mp4' ||
    rawMime === 'audio/alac' ||
    lowerName.endsWith('.m4a') ||
    lowerName.endsWith('.mp4') ||
    lowerName.endsWith('.alac')
  ) {
    return 'audio/mp4';
  }
  if (
    rawMime === 'audio/aac' ||
    rawMime === 'audio/x-aac' ||
    rawMime === 'audio/aacp' ||
    lowerName.endsWith('.aac')
  ) {
    return 'audio/aac';
  }
  if (
    rawMime === 'audio/webm' ||
    lowerName.endsWith('.webm') ||
    lowerName.endsWith('.weba')
  ) {
    return 'audio/webm';
  }
  if (rawMime === 'audio/mp3' || rawMime === 'audio/mpeg' || lowerName.endsWith('.mp3')) {
    return 'audio/mpeg';
  }
  if (rawMime && ALLOWED_AUDIO_MIMES.has(rawMime)) {
    return rawMime;
  }

  return fallbackMime;
}

export function resolveAudioMimeType(
  file: { type?: string | null; name?: string | null },
  fallbackMime: string = 'audio/mpeg'
): string {
  return normalizeAudioMimeType(file?.type, file?.name || undefined, fallbackMime);
}

export function isSupportedAudioFile(
  file: { type?: string | null; name?: string | null } | null | undefined
): boolean {
  if (!file) return false;
  const baseMime = (file.type || '').split(';')[0].toLowerCase().trim();
  const lowerName = (file.name || '').toLowerCase().trim();

  if (baseMime && (ALLOWED_AUDIO_MIMES.has(baseMime) || baseMime.startsWith('audio/'))) {
    return true;
  }

  for (const ext of ALLOWED_AUDIO_EXTENSIONS) {
    if (lowerName.endsWith(ext)) {
      return true;
    }
  }

  return false;
}

export function getAudioExtensionFromMimeOrUrl(
  mimeType?: string | null,
  urlOrName?: string | null,
  fallbackExt: string = 'mp3'
): string {
  const mime = (mimeType || '').split(';')[0].toLowerCase().trim();
  const cleanTarget = (urlOrName || '').split('?')[0].split('#')[0].toLowerCase().trim();

  if (mime.includes('wav') || mime === 'audio/l16' || cleanTarget.endsWith('.wav') || cleanTarget.endsWith('.wave')) {
    return 'wav';
  }
  if (mime.includes('flac') || cleanTarget.endsWith('.flac')) {
    return 'flac';
  }
  if (
    mime.includes('aiff') ||
    cleanTarget.endsWith('.aiff') ||
    cleanTarget.endsWith('.aif') ||
    cleanTarget.endsWith('.aifc')
  ) {
    return 'aiff';
  }
  if (mime.includes('opus') || cleanTarget.endsWith('.opus')) {
    return 'opus';
  }
  if (mime.includes('ogg') || cleanTarget.endsWith('.ogg') || cleanTarget.endsWith('.oga')) {
    return 'ogg';
  }
  if (mime.includes('caf') || cleanTarget.endsWith('.caf')) {
    return 'caf';
  }
  if (mime.includes('alac') || cleanTarget.endsWith('.alac')) {
    return 'alac';
  }
  if (mime.includes('m4a') || mime.includes('mp4') || cleanTarget.endsWith('.m4a') || cleanTarget.endsWith('.mp4')) {
    return 'm4a';
  }
  if (mime.includes('aac') || cleanTarget.endsWith('.aac')) {
    return 'aac';
  }
  if (mime.includes('webm') || cleanTarget.endsWith('.webm') || cleanTarget.endsWith('.weba')) {
    return 'webm';
  }
  if (mime.includes('mpeg') || mime.includes('mp3') || cleanTarget.endsWith('.mp3')) {
    return 'mp3';
  }

  return fallbackExt;
}
