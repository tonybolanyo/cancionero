import React from 'react';
import { Wand2 } from 'lucide-react';
import { AudioAnalyzerSection } from '../components/AudioAnalyzerSection';
import { useAppNavigation } from '../context/NavigationContext';
import { useAuth } from '../context/AuthContext';
import { AuthorAccessGuard } from '../components/AuthorAccessGuard';
import { PageBackNav } from '../components/routing/PageBackNav';

import { ChordSegment } from '../lib/audio/chords';
import { SavedAudioAnalysis } from '../types/song';
import { SUPPORTED_AUDIO_FORMATS_LABEL } from '../lib/audio/audioFormats';

interface AudioAnalyzerPageProps {
  onCreateSongFromAudio?: (data: {
    tempo: number;
    key: string;
    timeSignature: string;
    tuning?: string;
    audioUrl?: string;
    chordProgression?: string;
    suggestedLyricsChords?: string;
    tempoOffset?: number;
    chords?: ChordSegment[];
    audioAnalysis?: SavedAudioAnalysis;
  }) => void;
}

export const AudioAnalyzerPage: React.FC<AudioAnalyzerPageProps> = ({
  onCreateSongFromAudio
}) => {
  const { navigate } = useAppNavigation();
  const { isAuthor } = useAuth();

  if (!isAuthor) {
    return (
      <AuthorAccessGuard
        title="Detector de Audio Reservado al Autor"
        description="El análisis acústico de archivos de audio, tempo, afinación, compás y acordes está reservado exclusivamente para el autor propietario."
      />
    );
  }

  const handleApplyDetection = (data: {
    tempo: number;
    key: string;
    timeSignature: string;
    tuning?: string;
    audioUrl?: string;
    chordProgression?: string;
    suggestedLyricsChords?: string;
    tempoOffset?: number;
    chords?: ChordSegment[];
    audioAnalysis?: SavedAudioAnalysis;
  }) => {
    if (onCreateSongFromAudio) {
      onCreateSongFromAudio(data);
    } else {
      navigate({ name: 'song-new' });
    }
  };

  return (
    <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 animate-fade-in">
      <div className="flex items-center justify-between gap-4 mb-6 pb-4 border-b border-[var(--border-subtle)]">
        <PageBackNav />
      </div>

      <div className="mb-8">
        <div className="text-xs font-mono uppercase tracking-widest text-[var(--accent-primary)] font-semibold mb-1 flex items-center gap-2">
          <Wand2 className="w-3.5 h-3.5" />
          <span>Laboratorio Acústico</span>
        </div>
        <h1 className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)]">
          Detector de Audio Musical & Transcriptor
        </h1>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Carga un archivo de audio ({SUPPORTED_AUDIO_FORMATS_LABEL}) para analizar tempo, compás, tonalidad y acordes con Web Audio DSP y Gemini AI.
        </p>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-2xl p-4 sm:p-8 shadow-sm">
        <AudioAnalyzerSection
          onApplyDetection={handleApplyDetection}
        />
      </div>
    </div>
  );
};
