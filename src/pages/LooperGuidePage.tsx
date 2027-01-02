import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Footprints, Music2, Waves } from 'lucide-react';
import { SavedAudioAnalysis, Song } from '../types/song';
import { useAppNavigation } from '../context/NavigationContext';
import { PageBackNav } from '../components/routing/PageBackNav';
import { LooperTutorialGuide } from '../components/LooperTutorialGuide';
import { LooperWalkthroughView } from '../components/LooperWalkthroughView';
import { LooperPlanPanel } from '../components/LooperPlanPanel';
import {
  buildLooperArrangementPlan,
  type LooperPedalProfile,
  type LooperStrategyMode,
  type LooperStructureSourcePref
} from '../lib/music/looperArrangement';
import { buildLooperSongWalkthrough } from '../lib/music/looperTutorial';
import { loadSongAudioAnalysis } from '../services/songAnalysisService';
import { resolveTakeSyncContext } from '../lib/audio/takeSync';

export interface LooperGuidePageProps {
  songs: Song[];
  initialSongId?: string;
  isAuthor?: boolean;
}

type GuideTab = 'tutorial' | 'song' | 'script';

export const LooperGuidePage: React.FC<LooperGuidePageProps> = ({
  songs,
  initialSongId,
  isAuthor = false
}) => {
  const { navigate } = useAppNavigation();
  const [selectedSongId, setSelectedSongId] = useState<string>(
    () => initialSongId || songs[0]?.id || ''
  );
  const [activeTab, setActiveTab] = useState<GuideTab>(initialSongId ? 'song' : 'tutorial');
  const [pedalProfile, setPedalProfile] = useState<LooperPedalProfile>(() => {
    try {
      const saved = localStorage.getItem('cancionero_looper_profile');
      return saved === 'multitrack' ? 'multitrack' : 'rc20xl';
    } catch {
      return 'rc20xl';
    }
  });
  const [strategyMode, setStrategyMode] = useState<LooperStrategyMode>('auto');
  const [structurePref, setStructurePref] = useState<LooperStructureSourcePref>('auto');
  const [lazyAnalysis, setLazyAnalysis] = useState<SavedAudioAnalysis | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  useEffect(() => {
    if (initialSongId) {
      setSelectedSongId(initialSongId);
    }
  }, [initialSongId]);

  const selectedSong = useMemo(
    () => songs.find((s) => s.id === selectedSongId) || songs[0] || null,
    [songs, selectedSongId]
  );

  useEffect(() => {
    let active = true;
    setLazyAnalysis(null);
    if (!selectedSong || selectedSong.audioAnalysis || !selectedSong.hasAudioAnalysis) {
      return;
    }
    void loadSongAudioAnalysis(selectedSong.id).then((loaded) => {
      if (active && loaded) {
        setLazyAnalysis(loaded);
      }
    });
    return () => {
      active = false;
    };
  }, [selectedSong]);

  const effectiveAudioAnalysis = useMemo(() => {
    if (!selectedSong) return null;
    return resolveTakeSyncContext(selectedSong, selectedSong.primaryAudioTakeId, lazyAnalysis ?? undefined)
      .effectiveAnalysis;
  }, [selectedSong, lazyAnalysis]);

  const handleRefreshAnalysis = useCallback(async () => {
    if (!selectedSong) return;
    setIsRefreshing(true);
    try {
      const fresh = await loadSongAudioAnalysis(selectedSong.id, { forceRefresh: true });
      if (fresh) {
        setLazyAnalysis(fresh);
      }
    } finally {
      setIsRefreshing(false);
    }
  }, [selectedSong]);

  const plan = useMemo(
    () =>
      selectedSong
        ? buildLooperArrangementPlan({
            title: selectedSong.title,
            lyrics: selectedSong.lyrics,
            tempo: selectedSong.tempo,
            timeSignature: selectedSong.timeSignature,
            audioAnalysis: effectiveAudioAnalysis,
            pedalProfile,
            strategyMode,
            structureSourcePreference: structurePref
          })
        : null,
    [selectedSong, effectiveAudioAnalysis, pedalProfile, strategyMode, structurePref]
  );

  const walkthrough = useMemo(
    () =>
      selectedSong && plan
        ? buildLooperSongWalkthrough({
            title: selectedSong.title,
            lyrics: selectedSong.lyrics,
            tempo: selectedSong.tempo,
            timeSignature: selectedSong.timeSignature,
            key: selectedSong.key,
            audioAnalysis: effectiveAudioAnalysis,
            pedalProfile,
            strategyMode,
            plan
          })
        : null,
    [selectedSong, plan, effectiveAudioAnalysis, pedalProfile, strategyMode]
  );

  const handlePedalChange = (next: LooperPedalProfile) => {
    setPedalProfile(next);
    try {
      localStorage.setItem('cancionero_looper_profile', next);
    } catch {
      // ignore
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
      <PageBackNav fallback={{ name: 'catalog' }} catalogLabel="Volver al catálogo" />

      <header className="space-y-2 pb-5 border-b border-[var(--border-subtle)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="font-mono text-[11px] uppercase tracking-widest text-[var(--accent-primary)] font-semibold">
              Academia de directo · Boss RC-20XL
            </p>
            <h1 className="font-serif text-3xl sm:text-4xl font-bold text-[var(--text-primary)] tracking-tight">
              Guía de versiones con looper
            </h1>
          </div>

          {songs.length > 0 && (
            <div className="flex items-center gap-2 text-xs bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-xl px-3 py-2">
              <Music2 className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <label htmlFor="looper-guide-song" className="text-[var(--text-muted)] whitespace-nowrap">
                Canción de estudio:
              </label>
              <select
                id="looper-guide-song"
                value={selectedSong?.id || ''}
                onChange={(e) => {
                  setSelectedSongId(e.target.value);
                  if (activeTab === 'tutorial') setActiveTab('song');
                }}
                className="bg-transparent font-medium text-[var(--text-primary)] focus:outline-none max-w-[200px] sm:max-w-[240px] cursor-pointer"
              >
                {songs.map((s) => (
                  <option key={s.id} value={s.id} className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
                    {s.title}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <p className="text-sm text-[var(--text-secondary)] max-w-3xl">
          Domina cómo escuchar cualquier grabación original, extraer su pulso y convertirlo en un loop acústico
          dinámico por capas utilizando el mínimo número de pistas, silencios y la función UNDO/REDO.
        </p>
      </header>

      {/* Main section switcher */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] w-fit text-xs sm:text-sm">
        <button
          type="button"
          onClick={() => setActiveTab('tutorial')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
            activeTab === 'tutorial'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <BookOpen className="w-4 h-4" />
          <span>Tutorial y simulador</span>
        </button>

        <button
          type="button"
          disabled={!selectedSong}
          onClick={() => setActiveTab('song')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
            activeTab === 'song'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Waves className="w-4 h-4" />
          <span>Del audio al loop (por canción)</span>
        </button>

        <button
          type="button"
          disabled={!selectedSong}
          onClick={() => setActiveTab('script')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
            activeTab === 'script'
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Footprints className="w-4 h-4" />
          <span>Guión en directo</span>
        </button>
      </div>

      {activeTab === 'tutorial' && (
        <LooperTutorialGuide
          practiceBlock={walkthrough?.practicePercussionBlock}
          tempo={walkthrough?.bpm || 94}
          timeSignature={walkthrough?.timeSignature || '4/4'}
        />
      )}

      {activeTab === 'song' && selectedSong && walkthrough && (
        <LooperWalkthroughView
          walkthrough={walkthrough}
          songId={selectedSong.id}
          onOpenAudioAnalyzer={() =>
            navigate(
              isAuthor
                ? { name: 'song-edit', songId: selectedSong.id, initialTab: 'audio' }
                : { name: 'audio-analyzer' }
            )
          }
          onSwitchToScript={() => setActiveTab('script')}
          onSwitchToTutorial={() => setActiveTab('tutorial')}
          onOpenStageMode={() => navigate({ name: 'song-detail', songId: selectedSong.id })}
        />
      )}

      {activeTab === 'script' && selectedSong && plan && (
        <LooperPlanPanel
          plan={plan}
          songId={selectedSong.id}
          songTitle={selectedSong.title}
          songKey={selectedSong.key}
          lyrics={selectedSong.lyrics}
          audioAnalysis={effectiveAudioAnalysis}
          pedalProfile={pedalProfile}
          onPedalProfileChange={handlePedalChange}
          strategyMode={strategyMode}
          onStrategyModeChange={setStrategyMode}
          structureSourcePreference={structurePref}
          onStructureSourcePreferenceChange={setStructurePref}
          onRefreshAnalysis={handleRefreshAnalysis}
          isRefreshingAnalysis={isRefreshing}
          onOpenStageMode={() => navigate({ name: 'song-detail', songId: selectedSong.id })}
          onOpenAudioAnalyzer={() =>
            navigate(
              isAuthor
                ? { name: 'song-edit', songId: selectedSong.id, initialTab: 'audio' }
                : { name: 'audio-analyzer' }
            )
          }
        />
      )}
    </div>
  );
};
