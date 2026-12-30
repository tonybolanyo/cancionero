import React from 'react';
import { Cloud, HardDrive, Layers, Lock, Pause, Play, Repeat, Sparkles } from 'lucide-react';
import { AudioTake, Song } from '../../types/song';
import { AudioEqMode } from '../../lib/audio/pitchShiftPlayer';

export interface SongDetailAudioPlayerProps {
  song: Song;
  isAuthor: boolean;
  resolvedAudioUrl: string;
  audioTakes?: AudioTake[];
  selectedTakeId?: string | null;
  onSelectTake?: (takeId: string) => void;
  useDspPlayer: boolean;
  semitones: number;
  syncAudioPitch: boolean;
  onToggleSyncAudioPitch: () => void;
  onEditSong: (song: Song, tab?: 'lyrics' | 'audio' | 'lrc' | 'metadata') => void;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  isPlayingAudio: boolean;
  onTogglePlayAudio: () => void;
  onTimeUpdate: () => void;
  onLoadedMetadata: () => void;
  onAudioEnded: () => void;
  onAudioError: (msg: string) => void;
  currentTime: number;
  duration: number;
  onSeek: (e: React.ChangeEvent<HTMLInputElement>) => void;
  playbackRate: number;
  onSpeedChange: (rate: number) => void;
  loopStart: number | null;
  loopEnd: number | null;
  onSetLoopA: () => void;
  onSetLoopB: () => void;
  onClearLoop: () => void;
  progressiveLoop?: boolean;
  onToggleProgressiveLoop?: () => void;
  practiceSections?: Array<{ id?: string; label: string; startTime: number; endTime: number }>;
  onSelectPracticeSection?: (startTime: number, endTime: number) => void;
  eqMode: AudioEqMode;
  onEqModeChange: (mode: AudioEqMode) => void;
  isLoadingDriveAudio: boolean;
  driveAudioError: string | null;
  driveTokenStatus: string;
  onLoginWithGoogle: () => Promise<unknown> | void;
}

const formatAudioTime = (seconds: number): string => {
  if (isNaN(seconds)) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

export const SongDetailAudioPlayer: React.FC<SongDetailAudioPlayerProps> = ({
  song,
  isAuthor,
  resolvedAudioUrl,
  audioTakes = [],
  selectedTakeId = null,
  onSelectTake,
  useDspPlayer,
  semitones,
  syncAudioPitch,
  onToggleSyncAudioPitch,
  onEditSong,
  audioRef,
  isPlayingAudio,
  onTogglePlayAudio,
  onTimeUpdate,
  onLoadedMetadata,
  onAudioEnded,
  onAudioError,
  currentTime,
  duration,
  onSeek,
  playbackRate,
  onSpeedChange,
  loopStart,
  loopEnd,
  onSetLoopA,
  onSetLoopB,
  onClearLoop,
  progressiveLoop = false,
  onToggleProgressiveLoop,
  practiceSections = [],
  onSelectPracticeSection,
  eqMode,
  onEqModeChange,
  isLoadingDriveAudio,
  driveAudioError,
  driveTokenStatus,
  onLoginWithGoogle
}) => {
  const activeTake = audioTakes.find((t) => t.id === selectedTakeId) || audioTakes[0] || null;
  const hasAnyPrivateAudio = Boolean(
    song.driveFileId ||
      (song.audioUrl && song.audioUrl.startsWith('gdrive://')) ||
      audioTakes.some((t) => Boolean(t.driveFileId || (t.isPrivateDemo && t.localBlobKey)))
  );
  const isProtectedPrivateMaqueta = !isAuthor && hasAnyPrivateAudio;

  return (
    <>
      {isProtectedPrivateMaqueta && (
        <div className="mb-6 p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-[var(--text-secondary)]">
            <div className="w-8 h-8 rounded-lg bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-muted)] shrink-0">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <span className="font-semibold text-[var(--text-primary)] block">
                Maqueta acústica de autor protegida
              </span>
              <span className="text-[11px] text-[var(--text-muted)]">
                Grabación íntima guardada en Google Drive. Inicia sesión como autor para escucharla.
              </span>
            </div>
          </div>
          <span className="text-[10px] font-mono uppercase tracking-wider font-bold px-2.5 py-1 rounded-full bg-[var(--bg-surface-subtle)] text-[var(--text-muted)] border border-[var(--border-subtle)] self-start sm:self-auto">
            Privada (Solo autor)
          </span>
        </div>
      )}

      {isAuthor && (resolvedAudioUrl || audioTakes.length > 0) && (
        <div className="mb-6 p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs pb-2 border-b border-[var(--border-subtle)]">
            <div className="flex items-center gap-2 min-w-0">
              {activeTake?.localBlobKey && !activeTake?.driveFileId ? (
                <HardDrive className="w-4 h-4 text-blue-500 shrink-0" />
              ) : (
                <Cloud className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              )}
              <span className="font-semibold text-[var(--text-primary)] truncate">
                {activeTake?.label || song.driveFileName || 'Pista de Ensayo'}
              </span>
              {activeTake?.category && (
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--accent-subtle)] text-[var(--accent-primary)] border border-[var(--accent-border)]">
                  {activeTake.category}
                </span>
              )}
              {useDspPlayer && (
                <span className="text-[11px] font-mono text-[var(--text-muted)]">
                  · DSP Web Audio{' '}
                  {syncAudioPitch && semitones !== 0
                    ? `(${semitones > 0 ? `+${semitones}` : semitones} st)`
                    : ''}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onEditSong(song, 'audio')}
              className="text-[11px] font-medium text-[var(--accent-primary)] hover:underline flex items-center gap-1 cursor-pointer"
              title="Abrir directamente la pestaña Audio y análisis en el editor de esta canción"
            >
              <Sparkles className="w-3 h-3" />
              <span>Analizar audio en editor</span>
            </button>
          </div>

          {audioTakes.length > 1 && onSelectTake && (
            <div className="flex flex-wrap items-center gap-1.5 pb-1">
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--text-muted)] mr-1">
                <Layers className="w-3 h-3 text-[var(--accent-primary)]" />
                <span>Tomas ({audioTakes.length}):</span>
              </span>
              {audioTakes.map((take) => {
                const isSelected = take.id === (activeTake?.id || selectedTakeId);
                return (
                  <button
                    key={take.id}
                    type="button"
                    onClick={() => onSelectTake(take.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)] font-semibold shadow-2xs'
                        : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--border-medium)]'
                    }`}
                    title={`Escuchar toma: ${take.label}`}
                  >
                    <span>{take.label}</span>
                    {take.category && (
                      <span className="opacity-75 font-mono text-[10px]">({take.category})</span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <audio
            ref={audioRef}
            src={!useDspPlayer && resolvedAudioUrl ? resolvedAudioUrl : undefined}
            onTimeUpdate={onTimeUpdate}
            onLoadedMetadata={onLoadedMetadata}
            onEnded={onAudioEnded}
            onError={(e) => {
              if (!useDspPlayer) {
                console.warn('Error en la reproducción de audio en SongDetailPage:', e);
                onAudioError('No se pudo reproducir la pista de audio.');
              }
            }}
          />

          <div className="flex flex-col sm:flex-row items-center gap-4">
            <button
              onClick={onTogglePlayAudio}
              className="w-10 h-10 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] flex items-center justify-center transition-all shadow-md shrink-0 cursor-pointer"
            >
              {isPlayingAudio ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
            </button>
            <div className="flex-1 w-full space-y-1">
              <input
                type="range"
                min="0"
                max={duration || 100}
                step="0.05"
                value={currentTime}
                onChange={onSeek}
                className="w-full accent-[var(--accent-primary)] cursor-pointer"
              />
              <div className="flex justify-between text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                <span>{formatAudioTime(currentTime)}</span>
                {loopStart !== null && (
                  <span className="text-[var(--accent-primary)] font-semibold">
                    Bucle A-B: {formatAudioTime(loopStart)} →{' '}
                    {loopEnd !== null ? formatAudioTime(loopEnd) : '...'}
                  </span>
                )}
                <span>{formatAudioTime(duration)}</span>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="flex items-center gap-1 bg-[var(--bg-surface-subtle)] p-0.5 rounded-lg border border-[var(--border-subtle)] font-mono">
              <span className="text-[11px] text-[var(--text-muted)] px-1.5">Velocidad:</span>
              {[0.6, 0.75, 0.85, 1.0, 1.15, 1.25].map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => onSpeedChange(rate)}
                  className={`px-1.5 py-0.5 rounded text-[11px] cursor-pointer transition-colors ${
                    playbackRate === rate
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 bg-[var(--bg-surface-subtle)] p-0.5 rounded-lg border border-[var(--border-subtle)] font-mono">
              <Repeat className="w-3 h-3 text-[var(--accent-primary)] ml-1.5" />
              <button
                type="button"
                onClick={onSetLoopA}
                className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                  loopStart !== null
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-bold'
                    : 'text-[var(--text-secondary)]'
                }`}
                title="Marcar punto A del bucle en el tiempo actual"
              >
                {loopStart !== null ? `A ${formatAudioTime(loopStart)}` : 'Marcar A'}
              </button>
              <button
                type="button"
                onClick={onSetLoopB}
                className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                  loopEnd !== null
                    ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-bold'
                    : 'text-[var(--text-secondary)]'
                }`}
                title="Marcar punto B del bucle en el tiempo actual"
              >
                {loopEnd !== null ? `B ${formatAudioTime(loopEnd)}` : 'Marcar B'}
              </button>
              {onToggleProgressiveLoop && (
                <button
                  type="button"
                  onClick={onToggleProgressiveLoop}
                  disabled={loopStart === null || loopEnd === null || loopEnd <= loopStart}
                  className={`px-2 py-0.5 rounded text-[11px] cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    progressiveLoop && loopStart !== null && loopEnd !== null
                      ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] font-bold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                  title="Sube la velocidad automáticamente en cada vuelta del bucle: 0.75x → 0.85x → 1.0x"
                >
                  75→100%
                </button>
              )}
              {(loopStart !== null || loopEnd !== null) && (
                <button
                  type="button"
                  onClick={onClearLoop}
                  className="px-1.5 py-0.5 rounded text-[11px] text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                  title="Limpiar bucle A-B"
                >
                  ×
                </button>
              )}
            </div>

            {useDspPlayer && (
              <div className="flex flex-wrap items-center gap-1 bg-[var(--bg-surface-subtle)] p-0.5 rounded-lg border border-[var(--border-subtle)]">
                {(
                  [
                    { id: 'normal', label: 'Normal' },
                    { id: 'vocal_cut', label: 'Atenuar voz' },
                    { id: 'bass_isolate', label: 'Solo bajo' },
                    { id: 'guitar_focus', label: 'Guitarra' }
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onEqModeChange(item.id)}
                    className={`px-2 py-0.5 rounded text-[11px] whitespace-nowrap cursor-pointer transition-colors ${
                      eqMode === item.id
                        ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] font-semibold shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onToggleSyncAudioPitch}
                  className={`px-2 py-0.5 rounded text-[11px] font-mono whitespace-nowrap cursor-pointer border ${
                    syncAudioPitch
                      ? 'bg-[var(--accent-subtle)] border-[var(--accent-border)] text-[var(--accent-primary)] font-semibold'
                      : 'border-transparent text-[var(--text-muted)]'
                  }`}
                  title="Sincronizar tono del audio con la transposición de la letra"
                >
                  {syncAudioPitch ? 'Tono ligado' : 'Audio original'}
                </button>
              </div>
            )}
          </div>

          {practiceSections.length > 0 && onSelectPracticeSection && (
            <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="font-mono text-[var(--text-muted)] mr-1">Secciones:</span>
              {practiceSections.map((sec, idx) => {
                const isActive =
                  loopStart !== null &&
                  loopEnd !== null &&
                  Math.abs(loopStart - sec.startTime) < 0.35 &&
                  Math.abs(loopEnd - sec.endTime) < 0.35;
                return (
                  <button
                    key={sec.id || `${sec.label}-${idx}`}
                    type="button"
                    onClick={() => onSelectPracticeSection(sec.startTime, sec.endTime)}
                    className={`px-2 py-0.5 rounded-md border font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--accent-primary)] text-[var(--accent-text)] border-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--accent-border)]'
                    }`}
                    title={`Poner en bucle ${sec.label} (${formatAudioTime(sec.startTime)}–${formatAudioTime(sec.endTime)})`}
                  >
                    {sec.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {isAuthor && isLoadingDriveAudio && (
        <div className="mb-6 p-4 rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs flex items-center gap-2.5 animate-pulse text-[var(--text-muted)]">
          <div className="w-4 h-4 border-2 border-[var(--accent-primary)] border-t-transparent rounded-full animate-spin" />
          <span>Cargando maqueta segura desde Google Drive...</span>
        </div>
      )}

      {isAuthor && driveAudioError && (
        <div className="mb-6 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 shrink-0" />
            <span>{driveAudioError}</span>
          </div>
          <button
            type="button"
            onClick={() => void onLoginWithGoogle()}
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs transition-colors cursor-pointer shrink-0"
          >
            {driveTokenStatus === 'expired' ? 'Renovar sesión de Drive' : 'Conectar Google Drive'}
          </button>
        </div>
      )}
    </>
  );
};
