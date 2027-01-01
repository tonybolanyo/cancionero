export type SongStatus = 'published' | 'draft' | 'private';

/**
 * Only `draft` songs are private to the author.
 * Both `published` (commercial release with platform code) and `private` ("Inédita")
 * are publicly visible.
 */
export function isPublicSongStatus(status?: SongStatus | string | null): boolean {
  return status === 'published' || status === 'private';
}

export type SongViewMode = 'grid' | 'expanded' | 'compact';

export interface ChordCandidate {
  chord: string;
  score: number;
}

export interface SavedChordSegment {
  startTime: number;
  endTime: number;
  chord: string;
  confidence?: number;
  strength?: number;
  section?: string;
  lowestMidi?: number;
  centroidMidi?: number;
  suggestedBaseFret?: number;
  inversion?: 'root' | '1st' | '2nd' | '3rd' | 'slash';
  locked?: boolean;
  editedByUser?: boolean;
  candidates?: ChordCandidate[];
}

export interface SavedMusicalSection {
  id: string;
  type: 'Intro' | 'Estrofa' | 'Estribillo' | 'Puente' | 'Instrumental' | 'Outro';
  label: string;
  startTime: number;
  endTime: number;
  confidence: number;
  avgRms: number;
  repetitionGroup?: number;
  isVocal?: boolean;
  locked?: boolean;
  editedByUser?: boolean;
}

export interface SavedAudioAnalysis {
  analyzedAt: string;
  schemaVersion?: number;
  pipelineTag?: string;
  source?: 'gemini_ai' | 'client_dsp' | 'essentia_wasm' | 'hybrid_ai_dsp';
  tempo?: number;
  tempoConfidence?: number;
  tempoOffset?: number;
  rawTempo?: number;
  alternativeTempos?: number[];
  key?: string;
  scale?: string;
  timeSignature?: string;
  tuning?: string;
  detuningCents?: number;
  referenceA4Hz?: number;
  suggestedCapoFret?: number;
  suggestedCapoKey?: string;
  leadingSilenceSec?: number;
  sourceTakeId?: string;
  beats?: number[];
  downbeats?: number[];
  beatSaliences?: number[];
  tempoCurve?: Array<{ time: number; endTime?: number; bpm: number; label?: string }>;
  tempoDriftBpm?: number;
  isRubato?: boolean;
  beatElasticity?: 'strict' | 'balanced' | 'rubato';
  durationSeconds?: number;
  chordProgression?: string;
  chords?: SavedChordSegment[];
  sections?: SavedMusicalSection[];
  musicalNotes?: string;
  rhythmAnalysis?: import('../lib/audio/rhythmPatternExtractor').ExtractedRhythmAnalysis;
}

export interface TakeSyncEntry {
  lrc?: string;
  audioAnalysis?: SavedAudioAnalysis;
  offsetMs?: number;
  leadingSilenceSec?: number;
  capoFret?: number;
}

export type AudioTakeCategory =
  | 'Acústica'
  | 'Voz y guitarra'
  | 'Demo'
  | 'Banda'
  | 'Directo'
  | 'Ensayo'
  | 'Otra';

export interface AudioTake {
  id: string;
  label: string;
  category?: AudioTakeCategory | string;
  audioUrl?: string;
  localBlobKey?: string;
  driveFileId?: string;
  driveFileName?: string;
  isPrivateDemo?: boolean;
  mimeType?: string;
  durationSeconds?: number;
  leadingSilenceSec?: number;
  notes?: string;
  createdAt: string;
}

export interface Song {
  id: string; // unique slug e.g. 'noches-de-cristal'
  title: string;
  status: SongStatus;
  year: number;
  month?: number; // Mes opcional (1-12)
  genre: string;
  key: string; // Musical key e.g. 'Am', 'G', 'D', 'C#m'
  tempo?: number; // BPM
  timeSignature?: string; // '4/4', '3/4', '6/8'
  tuning?: string; // 'Standard EADGBE', 'Drop D', 'DADGAD', etc.
  capoFret?: number; // Default capo fret (0..9) persisted in frontmatter
  duration?: string; // '3:45'
  spotifyDuration?: string; // Duración obtenida desde Spotify
  soundcloudDuration?: string; // Duración obtenida desde SoundCloud
  albumId?: string; // ID of the album e.g. 'cartas-sin-sello'
  albumTitle?: string; // Name of the album
  trackNumber?: number; // Track order in album
  spotifyUrl?: string;
  youtubeUrl?: string;
  appleMusicUrl?: string;
  soundcloudUrl?: string;
  audioUrl?: string;
  driveFileId?: string; // Google Drive file ID for private maqueta
  driveFileName?: string; // Original filename in Google Drive
  isPrivateDemo?: boolean; // True if audio is a private author demo
  audioTakes?: AudioTake[]; // Multiple labeled audio takes / demos
  primaryAudioTakeId?: string; // Selected primary take ID
  takeSyncMap?: Record<string, TakeSyncEntry>; // Per-take isolated LRC, analysis, and offsetMs
  coverImage?: string;
  notes?: string; // Songwriting notes, history, instrumentation
  tags?: string[]; // Thematic tags e.g. 'acústico', 'en vivo', 'colaboración', 'maqueta'
  lyrics: string; // Markdown formatted lyrics with [Chords] and section headers
  lrc?: string; // Optional synchronized lyrics in LRC format
  audioAnalysis?: SavedAudioAnalysis; // Persistent audio analysis results
  hasAudioAnalysis?: boolean; // Lightweight marker emitted when analysis/<id>.json exists
  referenceA4Hz?: number; // Cached A4 reference Hz for tuner without downloading full audioAnalysis
  analysisUpdatedAt?: string; // Lightweight timestamp summary from audioAnalysis.analyzedAt
  analysisSource?: string; // Lightweight source summary from audioAnalysis.source
  chordVoicings?: Record<string, {
    frets: number[];
    baseFret: number;
    barre?: number;
    positionName?: string;
    chord?: string;
  }>; // Per-song selected or fitted chord positions
  createdAt: string; // ISO date
  updatedAt: string; // ISO date
  gitHash?: string;
}

export interface GitCommit {
  hash: string;
  message: string;
  author: string;
  timestamp: string;
  filesChanged: string[];
  snapshot: Record<string, string>; // songId -> markdown content snapshot
}

export interface GitStatusSummary {
  modified: string[];
  created: string[];
  deleted: string[];
  isClean: boolean;
}

export interface SetlistSongOverride {
  semitones?: number;
  capoFret?: number;
}

export interface SavedSetlist {
  id: string;
  name: string;
  songIds: string[];
  cues: Record<string, string>;
  overrides?: Record<string, SetlistSongOverride>;
  updatedAt: string;
}

