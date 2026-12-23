import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ExternalLink,
  Music,
  Headphones,
  ListMusic,
  ArrowUpRight
} from 'lucide-react';
import { Song } from '../../types/song';
import { isValidPlayableAudioUrl } from '../../utils/markdownParser';
import { isSafeExternalUrl } from '../../utils/authConfig';
import { parseLrc, stripChordsFromText } from '../../lib/lyrics/parseLrc';
import { useDialogFocusManagement } from './AccessibleModal';
import { resolveSongDurationLabel } from '../../utils/songDuration';
import { useLocale } from '../../context/LocaleContext';

export interface ListeningQueueItem {
  song: Song;
  audioUrl?: string;
  durationLabel?: string;
  trackNumber?: number;
}

export interface ListeningQueueModalProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  items: ListeningQueueItem[];
  initialIndex?: number;
  onSelectSong?: (song: Song) => void;
  onClose: () => void;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const ListeningQueueModal: React.FC<ListeningQueueModalProps> = ({
  isOpen,
  title,
  subtitle,
  items,
  initialIndex = 0,
  onSelectSong,
  onClose
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const { t } = useLocale();

  const [currentIndex, setCurrentIndex] = useState<number>(initialIndex);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [autoAdvance, setAutoAdvance] = useState<boolean>(true);
  const [audioError, setAudioError] = useState<string | null>(null);
  const shouldAutoPlayRef = useRef<boolean>(false);

  useDialogFocusManagement({
    isOpen,
    panelRef,
    onClose,
    closeOnEscape: true,
    lockBodyScroll: true
  });

  useEffect(() => {
    if (isOpen) {
      const clamped = Math.max(0, Math.min(initialIndex, Math.max(0, items.length - 1)));
      setCurrentIndex(clamped);
      setCurrentTime(0);
      setDuration(0);
      setAudioError(null);
      setIsPlaying(false);
      shouldAutoPlayRef.current = false;
    } else if (audioRef.current) {
      audioRef.current.pause();
      setIsPlaying(false);
    }
  }, [isOpen, initialIndex, items.length]);

  const activeItem = items[currentIndex] || null;
  const activeSong = activeItem?.song || null;

  const playableAudioUrl = useMemo(() => {
    if (!activeItem) return '';
    const candidate = activeItem.audioUrl || activeItem.song.audioUrl;
    return isValidPlayableAudioUrl(candidate) ? candidate! : '';
  }, [activeItem]);

  const parsedLrc = useMemo(() => {
    if (!activeSong?.lrc?.trim()) return null;
    const parsed = parseLrc(activeSong.lrc);
    return parsed.hasTimestamps && parsed.lines.length > 0 ? parsed : null;
  }, [activeSong?.lrc]);

  const cleanLyricsLines = useMemo(() => {
    if (!activeSong?.lyrics) return [];
    return stripChordsFromText(activeSong.lyrics)
      .split('\n')
      .map((line) => line.replace(/^#{1,6}\s*/, '').trim());
  }, [activeSong?.lyrics]);

  const activeLrcIndex = useMemo(() => {
    if (!parsedLrc) return -1;
    let idx = -1;
    for (let i = 0; i < parsedLrc.lines.length; i += 1) {
      if (parsedLrc.lines[i].time <= currentTime + 0.15) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [parsedLrc, currentTime]);

  useEffect(() => {
    if (activeLrcIndex >= 0 && activeLineRef.current) {
      activeLineRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLrcIndex]);

  useEffect(() => {
    setCurrentTime(0);
    setDuration(0);
    setAudioError(null);

    if (!isOpen || !audioRef.current) return;
    if (!playableAudioUrl) {
      audioRef.current.pause();
      setIsPlaying(false);
      return;
    }

    audioRef.current.load();
    if (shouldAutoPlayRef.current) {
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => setIsPlaying(false));
    } else {
      setIsPlaying(false);
    }
  }, [playableAudioUrl, currentIndex, isOpen]);

  const goToIndex = useCallback(
    (nextIndex: number, keepPlaying = false) => {
      if (items.length === 0) return;
      const wrapped = ((nextIndex % items.length) + items.length) % items.length;
      shouldAutoPlayRef.current = keepPlaying;
      setCurrentIndex(wrapped);
    },
    [items.length]
  );

  const handleTogglePlay = useCallback(() => {
    if (!audioRef.current || !playableAudioUrl) return;
    if (isPlaying) {
      audioRef.current.pause();
      setIsPlaying(false);
      shouldAutoPlayRef.current = false;
    } else {
      setAudioError(null);
      shouldAutoPlayRef.current = true;
      audioRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {
          setIsPlaying(false);
          setAudioError('No se pudo reproducir el audio de esta pista.');
        });
    }
  }, [isPlaying, playableAudioUrl]);

  const handleAudioEnded = useCallback(() => {
    if (autoAdvance && currentIndex < items.length - 1) {
      // Advance to the next playable track if one exists; otherwise step forward once
      let nextPlayable = -1;
      for (let i = currentIndex + 1; i < items.length; i += 1) {
        const candidate = items[i].audioUrl || items[i].song.audioUrl;
        if (isValidPlayableAudioUrl(candidate)) {
          nextPlayable = i;
          break;
        }
      }
      if (nextPlayable >= 0) {
        goToIndex(nextPlayable, true);
      } else {
        setIsPlaying(false);
        shouldAutoPlayRef.current = false;
      }
    } else {
      setIsPlaying(false);
      shouldAutoPlayRef.current = false;
    }
  }, [autoAdvance, currentIndex, items, goToIndex]);

  const handleSeek = (value: number) => {
    setCurrentTime(value);
    if (audioRef.current && playableAudioUrl) {
      audioRef.current.currentTime = value;
    }
  };

  if (!isOpen || items.length === 0 || !activeSong) return null;

  const playableCount = items.filter((item) =>
    isValidPlayableAudioUrl(item.audioUrl || item.song.audioUrl)
  ).length;

  const externalLinks = [
    { label: 'Spotify', url: activeSong.spotifyUrl, cls: 'bg-[#1DB954]/10 text-[#1DB954] border-[#1DB954]/30 hover:bg-[#1DB954]/20' },
    { label: 'Apple Music', url: activeSong.appleMusicUrl, cls: 'bg-[#FA243C]/10 text-[#FA243C] border-[#FA243C]/30 hover:bg-[#FA243C]/20' },
    { label: 'YouTube', url: activeSong.youtubeUrl, cls: 'bg-[#FF0000]/10 text-[#FF0000] border-[#FF0000]/30 hover:bg-[#FF0000]/20' },
    { label: 'SoundCloud', url: activeSong.soundcloudUrl, cls: 'bg-[#FF5500]/10 text-[#FF5500] border-[#FF5500]/30 hover:bg-[#FF5500]/20' }
  ].filter((link): link is { label: string; url: string; cls: string } => Boolean(link.url && isSafeExternalUrl(link.url)));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-3 sm:p-6 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`Modo Escucha: ${title}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[var(--accent-subtle)] border border-[var(--accent-border)] flex items-center justify-center text-[var(--accent-primary)] shrink-0">
              <Headphones className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-[var(--text-primary)] truncate">
                {title}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                {subtitle || `${items.length} canciones en cola`}
                {playableCount > 0 && ` · ${playableCount} con audio directo`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
            aria-label={t('queue.closeAria')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[1fr_300px] overflow-hidden">
          {/* Lyrics / Active Track View */}
          <div className="flex flex-col min-h-0 overflow-hidden border-b md:border-b-0 md:border-r border-[var(--border-subtle)]">
            <div className="px-4 sm:px-6 py-4 border-b border-[var(--border-subtle)] flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[11px] font-mono text-[var(--accent-primary)] font-semibold mb-0.5">
                  Pista {activeItem.trackNumber ?? currentIndex + 1} de {items.length}
                  {activeSong.key ? ` · Tono ${activeSong.key}` : ''}
                </div>
                <h3 className="font-serif text-xl sm:text-2xl font-bold text-[var(--text-primary)] truncate">
                  {activeSong.title}
                </h3>
              </div>

              {onSelectSong && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectSong(activeSong);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-border)] text-[var(--text-primary)] transition-colors cursor-pointer shrink-0"
                >
                  <span>{t('queue.openSong')}</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-2">
              {parsedLrc ? (
                <div className="space-y-2.5">
                  {parsedLrc.lines.map((line, idx) => {
                    const isActive = idx === activeLrcIndex;
                    return (
                      <button
                        key={line.id || `${line.time}-${idx}`}
                        ref={isActive ? activeLineRef : null}
                        type="button"
                        onClick={() => playableAudioUrl && handleSeek(line.time)}
                        className={`block w-full text-left font-serif transition-all rounded-lg px-2 py-1 ${
                          playableAudioUrl ? 'cursor-pointer hover:bg-[var(--bg-surface-subtle)]' : 'cursor-default'
                        } ${
                          isActive
                            ? 'text-lg sm:text-xl font-bold text-[var(--accent-primary)] bg-[var(--accent-subtle)]/50'
                            : 'text-sm sm:text-base text-[var(--text-secondary)]'
                        }`}
                      >
                        {line.text || '♪'}
                      </button>
                    );
                  })}
                </div>
              ) : cleanLyricsLines.length > 0 ? (
                <div className="space-y-1 font-serif text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed max-w-2xl">
                  {cleanLyricsLines.map((line, idx) =>
                    line ? (
                      <p key={idx} className="m-0">
                        {line}
                      </p>
                    ) : (
                      <div key={idx} className="h-3" />
                    )
                  )}
                </div>
              ) : (
                <div className="py-12 text-center text-sm text-[var(--text-muted)]">
                  <Music className="w-8 h-8 mx-auto mb-2 opacity-50" />
                  <p>{t('queue.noLyrics')}</p>
                </div>
              )}

              {!playableAudioUrl && externalLinks.length > 0 && (
                <div className="mt-6 p-3.5 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] space-y-2">
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">
                    {t('queue.streamingHint')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {externalLinks.map((link) => (
                      <a
                        key={link.label}
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors ${link.cls}`}
                      >
                        <span>{link.label}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {audioError && (
                <div className="mt-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300">
                  {audioError}
                </div>
              )}
            </div>
          </div>

          {/* Queue Panel */}
          <div className="flex flex-col min-h-0 max-h-[220px] md:max-h-none overflow-hidden bg-[var(--bg-surface-subtle)]/40">
            <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <ListMusic className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                {t('queue.queueLabel')} ({items.length})
              </span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer normal-case tracking-normal font-sans text-[11px]">
                <input
                  type="checkbox"
                  checked={autoAdvance}
                  onChange={(e) => setAutoAdvance(e.target.checked)}
                  className="accent-[var(--accent-primary)]"
                />
                {t('queue.auto')}
              </label>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]/60">
              {items.map((item, idx) => {
                const isActive = idx === currentIndex;
                const hasAudio = isValidPlayableAudioUrl(item.audioUrl || item.song.audioUrl);
                const labelDuration = item.durationLabel || resolveSongDurationLabel(item.song);
                return (
                  <button
                    key={`${item.song.id}-${idx}`}
                    type="button"
                    onClick={() => goToIndex(idx, isPlaying && hasAudio)}
                    className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)]'
                        : 'hover:bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-5 text-[11px] font-mono tabular-nums text-center opacity-70 shrink-0">
                        {item.trackNumber ?? idx + 1}
                      </span>
                      <div className="min-w-0">
                        <div className={`text-xs truncate ${isActive ? 'font-bold' : 'font-medium text-[var(--text-primary)]'}`}>
                          {item.song.title}
                        </div>
                        {hasAudio && (
                          <span className="text-[10px] font-mono opacity-70">{t('queue.directAudio')}</span>
                        )}
                      </div>
                    </div>
                    {labelDuration && (
                      <span className="text-[11px] font-mono tabular-nums opacity-70 shrink-0">
                        {labelDuration}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Transport Bar */}
        <div className="px-4 sm:px-6 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] flex flex-col sm:flex-row items-center gap-3">
          <audio
            ref={audioRef}
            src={playableAudioUrl || undefined}
            onTimeUpdate={() => {
              if (audioRef.current) setCurrentTime(audioRef.current.currentTime);
            }}
            onLoadedMetadata={() => {
              if (audioRef.current) setDuration(audioRef.current.duration);
            }}
            onEnded={handleAudioEnded}
            onError={() => {
              setIsPlaying(false);
              setAudioError('No se pudo cargar el audio de esta pista.');
            }}
          />

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => goToIndex(currentIndex - 1, isPlaying)}
              className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
              aria-label="Pista anterior"
              title="Anterior"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={!playableAudioUrl}
              className="w-10 h-10 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[var(--accent-text)] flex items-center justify-center shadow-sm transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
              title={playableAudioUrl ? (isPlaying ? 'Pausar' : 'Reproducir') : 'Sin audio directo en esta pista'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => goToIndex(currentIndex + 1, isPlaying)}
              className="p-2 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] transition-colors cursor-pointer"
              aria-label="Siguiente pista"
              title="Siguiente"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 w-full flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
            <span>{formatTime(currentTime)}</span>
            <input
              type="range"
              min="0"
              max={duration || 100}
              step="0.25"
              value={currentTime}
              onChange={(e) => handleSeek(parseFloat(e.target.value))}
              disabled={!playableAudioUrl}
              className="flex-1 accent-[var(--accent-primary)] cursor-pointer disabled:opacity-40"
              aria-label="Posición de reproducción"
            />
            <span>{formatTime(duration)}</span>
          </div>
        </div>
      </div>
    </div>
  );
};
