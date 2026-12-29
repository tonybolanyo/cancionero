import { resolveAppUrl } from '../../utils/appUrl';
import { getAudioDurationSeconds } from './duration';
import type { HybridDspPromptHints } from './hybridAlignment';
import type { GuitarTabDspHints } from './guitarDspHints';

export function buildAudioUploadFormData(file: File, mimeType: string): FormData {
  const formData = new FormData();
  formData.append('audio', file, file.name);
  formData.append('mimeType', mimeType);
  formData.append('filename', file.name);
  return formData;
}

function buildServerAuthHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'cancionero-client'
  };
  const clean = token?.trim();
  if (clean) {
    headers.Authorization = `Bearer ${clean}`;
  }
  return headers;
}

export async function requestServerAudioAnalysis(
  file: File,
  mimeType: string,
  token?: string | null,
  dspHints?: HybridDspPromptHints | null
): Promise<{
  ok: boolean;
  status: number;
  data: any;
  durationSeconds: number;
}> {
  const formData = buildAudioUploadFormData(file, mimeType);
  if (dspHints && typeof dspHints === 'object' && Object.keys(dspHints).length > 0) {
    formData.append('dspHints', JSON.stringify(dspHints));
  }
  const headers = buildServerAuthHeaders(token);

  const [response, durationSeconds] = await Promise.all([
    fetch(resolveAppUrl('api/analyze-audio'), {
      method: 'POST',
      credentials: 'include',
      headers,
      body: formData
    }),
    getAudioDurationSeconds(file).catch(() => 0)
  ]);

  const data = response.ok ? await response.json() : null;
  return {
    ok: response.ok,
    status: response.status,
    data,
    durationSeconds
  };
}

export interface ServerLyricsTranscriptionOptions {
  mode?: 'transcribe' | 'align';
  referenceLyrics?: string;
}

export async function requestServerLyricsTranscription(
  file: File,
  mimeType: string,
  token?: string | null,
  signal?: AbortSignal,
  options?: ServerLyricsTranscriptionOptions
): Promise<{
  ok: boolean;
  status: number;
  data: any;
}> {
  const formData = buildAudioUploadFormData(file, mimeType);
  if (options?.mode === 'align' && options.referenceLyrics?.trim()) {
    formData.append('mode', 'align');
    formData.append('referenceLyrics', options.referenceLyrics.slice(0, 20000));
  }
  const headers = buildServerAuthHeaders(token);

  const response = await fetch(resolveAppUrl('api/transcribe-lyrics'), {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
    signal
  });

  const data = response.ok ? await response.json() : null;
  return {
    ok: response.ok,
    status: response.status,
    data
  };
}

export interface ServerGuitarTabTranscriptionParams {
  file: File;
  mimeType: string;
  mode: 'solo' | 'arpeggio' | 'auto';
  sourceKind: 'stem' | 'fragment';
  tuning?: string;
  tempo?: number;
  timeSignature?: string;
  keyHint?: string;
  titleHint?: string;
  startSec?: number;
  endSec?: number;
  dspHints?: GuitarTabDspHints | null;
  token?: string | null;
  signal?: AbortSignal;
}

export async function requestServerGuitarTabTranscription(
  params: ServerGuitarTabTranscriptionParams
): Promise<{
  ok: boolean;
  status: number;
  data: any;
}> {
  const formData = buildAudioUploadFormData(params.file, params.mimeType);
  formData.append('mode', params.mode);
  formData.append('sourceKind', params.sourceKind);
  if (params.tuning) formData.append('tuning', params.tuning);
  if (params.tempo && Number.isFinite(params.tempo)) formData.append('tempo', String(Math.round(params.tempo)));
  if (params.timeSignature) formData.append('timeSignature', params.timeSignature);
  if (params.keyHint) formData.append('keyHint', params.keyHint);
  if (params.titleHint) formData.append('titleHint', params.titleHint);
  if (typeof params.startSec === 'number' && Number.isFinite(params.startSec)) {
    formData.append('startSec', params.startSec.toFixed(3));
  }
  if (typeof params.endSec === 'number' && Number.isFinite(params.endSec)) {
    formData.append('endSec', params.endSec.toFixed(3));
  }
  if (params.dspHints && params.dspHints.steps.length > 0) {
    formData.append('dspHints', JSON.stringify(params.dspHints));
  }

  const headers = buildServerAuthHeaders(params.token);
  const response = await fetch(resolveAppUrl('api/transcribe-guitar-tab'), {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
    signal: params.signal
  });

  const data = response.ok ? await response.json() : null;
  return {
    ok: response.ok,
    status: response.status,
    data
  };
}

export async function requestExternalGuitarTabTranscription(
  params: ServerGuitarTabTranscriptionParams
): Promise<{
  ok: boolean;
  status: number;
  data: any;
}> {
  const formData = buildAudioUploadFormData(params.file, params.mimeType);
  formData.append('mode', params.mode);
  formData.append('sourceKind', params.sourceKind);
  if (params.tuning) formData.append('tuning', params.tuning);
  if (params.tempo && Number.isFinite(params.tempo)) formData.append('tempo', String(Math.round(params.tempo)));
  if (params.timeSignature) formData.append('timeSignature', params.timeSignature);
  if (params.keyHint) formData.append('keyHint', params.keyHint);
  if (params.titleHint) formData.append('titleHint', params.titleHint);
  if (typeof params.startSec === 'number' && Number.isFinite(params.startSec)) {
    formData.append('startSec', params.startSec.toFixed(3));
  }
  if (typeof params.endSec === 'number' && Number.isFinite(params.endSec)) {
    formData.append('endSec', params.endSec.toFixed(3));
  }

  const headers = buildServerAuthHeaders(params.token);
  const response = await fetch(resolveAppUrl('api/transcribe-guitar-tab/external'), {
    method: 'POST',
    credentials: 'include',
    headers,
    body: formData,
    signal: params.signal
  });

  const data = await response.json().catch(() => null);
  return {
    ok: response.ok,
    status: response.status,
    data
  };
}

