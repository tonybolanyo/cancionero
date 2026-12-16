import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Song } from '../../types/song';
import { Album } from '../../types/album';
import { GoogleDriveService } from '../../services/googleDriveService';
import { getDiatonicChordsForKey } from '../../utils/songwriterHelper';
import {
  extractPaletteFromCoverImage,
  resolveSongAlbumContext
} from './albumResolver';
import { createInitialParticles, renderVisualizerFrame } from './canvasRenderer';
import {
  getVideoDimensions,
  parseSongDurationSeconds,
  resolveEffectivePalette,
  sanitizeVideoFilename
} from './presets';
import {
  computeChordFrameState,
  computeLyricFrameState,
  deriveChordTimeline,
  deriveTimelineLyrics,
  getSectionAtTime
} from './timelineEngine';
import { buildFallbackWaveformPeaks, extractAudioWaveformPeaks } from './waveformExtractor';
import { createPlayableAudioObjectUrl } from '../audio/aiffDecoder';
import { SUPPORTED_AUDIO_SHORT_LABEL, isSupportedAudioFile } from '../audio/audioFormats';
import {
  Particle,
  VideoColorPalette,
  VideoStudioSettings,
  VideoTemplateSpec
} from './types';

export interface UseVideoVisualizerRecorderParams {
  song: Song;
  albums?: Album[];
  isAuthor: boolean;
  settings: VideoStudioSettings;
  template: VideoTemplateSpec;
  customBgUrl: string | null;
  selectedAudioTakeId: string;
  onRecordingComplete: () => void;
}

export function useVideoVisualizerRecorder({
  song,
  albums = [],
  isAuthor,
  settings,
  template,
  customBgUrl,
  selectedAudioTakeId,
  onRecordingComplete
}: UseVideoVisualizerRecorderParams) {
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);

  const selectedTake = useMemo(() => {
    if (!selectedAudioTakeId || selectedAudioTakeId === 'primary') return null;
    return (song.audioTakes || []).find((t) => t.id === selectedAudioTakeId) || null;
  }, [song.audioTakes, selectedAudioTakeId]);

  const parsedSongDuration = useMemo<number>(
    () => selectedTake?.durationSeconds || parseSongDurationSeconds(song.duration),
    [selectedTake?.durationSeconds, song.duration]
  );

  const [duration, setDuration] = useState<number>(parsedSongDuration);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [resolvedAudioUrl, setResolvedAudioUrl] = useState<string>('');
  const [audioSourceType, setAudioSourceType] = useState<'url' | 'drive' | 'take' | 'custom' | 'synthetic'>('url');
  const [customAudioFile, setCustomAudioFile] = useState<File | null>(null);
  const [isLoadingAudio, setIsLoadingAudio] = useState<boolean>(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>(() =>
    buildFallbackWaveformPeaks(220, song.title)
  );
  const [extractedPalette, setExtractedPalette] = useState<VideoColorPalette | null>(null);

  // Recording & Export States
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingProgress, setRecordingProgress] = useState<number>(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const [isUploadingToDrive, setIsUploadingToDrive] = useState<boolean>(false);
  const [driveUploadSuccess, setDriveUploadSuccess] = useState<string | null>(null);
  const [driveUploadError, setDriveUploadError] = useState<string | null>(null);

  // References
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const mediaStreamDestRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const monitorGainNodeRef = useRef<GainNode | null>(null);
  const keepAliveSourceRef = useRef<ConstantSourceNode | AudioBufferSourceNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const animationFrameRef = useRef<number | null>(null);
  const particlesRef = useRef<Particle[]>([]);
  const peakCapsRef = useRef<number[]>([]);
  const customImgElementRef = useRef<HTMLImageElement | null>(null);
  const albumCoverImgRef = useRef<HTMLImageElement | null>(null);
  const isRecordingRef = useRef<boolean>(false);
  const durationRef = useRef<number>(parsedSongDuration);
  const currentTimeRef = useRef<number>(0);
  const beatIndexRef = useRef<number>(-1);

  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    if (!audioRef.current?.duration) {
      setDuration(parsedSongDuration);
    }
  }, [parsedSongDuration]);

  // Reset playback state when song changes
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setCustomAudioFile(null);
    setRecordedBlob(null);
    setRecordedVideoUrl(null);
  }, [song.id]);

  const albumContext = useMemo(
    () => resolveSongAlbumContext(song, albums),
    [song, albums]
  );

  // Load album cover image & extract palette
  useEffect(() => {
    albumCoverImgRef.current = null;
    setExtractedPalette(null);

    if (!albumContext.coverUrl) return;

    let cancelled = false;
    const loadImg = (url: string, allowFallback: boolean) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (cancelled) return;
        albumCoverImgRef.current = img;
        const pal = extractPaletteFromCoverImage(img);
        if (pal) setExtractedPalette(pal);
      };
      img.onerror = () => {
        if (cancelled) return;
        if (allowFallback && albumContext.fallbackCoverUrl) {
          loadImg(albumContext.fallbackCoverUrl, false);
        }
      };
      img.src = url;
    };

    loadImg(albumContext.coverUrl, true);
    return () => {
      cancelled = true;
    };
  }, [albumContext.coverUrl, albumContext.fallbackCoverUrl]);

  // Load custom background image
  useEffect(() => {
    if (!customBgUrl) {
      customImgElementRef.current = null;
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      customImgElementRef.current = img;
    };
    img.src = customBgUrl;

    return () => {
      if (customBgUrl.startsWith('blob:')) {
        URL.revokeObjectURL(customBgUrl);
      }
    };
  }, [customBgUrl]);

  // Resolve Audio Source (Custom upload > Selected Take > Song Drive > Song URL > Synthetic)
  useEffect(() => {
    if (!isAuthor) return;

    let isCancelled = false;
    let objUrlToRevoke: string | null = null;

    const resolveAudio = async () => {
      setIsLoadingAudio(true);
      setAudioError(null);

      try {
        if (customAudioFile) {
          const { url } = await createPlayableAudioObjectUrl(customAudioFile);
          objUrlToRevoke = url;
          if (!isCancelled) {
            setResolvedAudioUrl(url);
            setAudioSourceType('custom');
          }
          return;
        }

        const activeDriveId = selectedTake
          ? selectedTake.driveFileId ||
            (selectedTake.audioUrl?.startsWith('gdrive://')
              ? selectedTake.audioUrl.replace('gdrive://', '')
              : null)
          : song.driveFileId ||
            (song.audioUrl?.startsWith('gdrive://')
              ? song.audioUrl.replace('gdrive://', '')
              : null);

        if (activeDriveId) {
          try {
            const url = await GoogleDriveService.createAudioObjectUrl(activeDriveId);
            objUrlToRevoke = url;
            if (!isCancelled) {
              setResolvedAudioUrl(url);
              setAudioSourceType(selectedTake ? 'take' : 'drive');
            }
            return;
          } catch (driveErr) {
            console.warn('Google Drive audio unavailable:', driveErr);
          }
        }

        const directUrl = selectedTake?.audioUrl || song.audioUrl;
        if (directUrl && !directUrl.startsWith('gdrive://') && !directUrl.startsWith('blob:')) {
          if (!isCancelled) {
            setResolvedAudioUrl(directUrl);
            setAudioSourceType(selectedTake ? 'take' : 'url');
          }
          return;
        }

        if (!isCancelled) {
          setResolvedAudioUrl('');
          setAudioSourceType('synthetic');
        }
      } catch (err: unknown) {
        if (!isCancelled) {
          setAudioError(err instanceof Error ? err.message : 'No se pudo cargar el audio.');
        }
      } finally {
        if (!isCancelled) setIsLoadingAudio(false);
      }
    };

    void resolveAudio();

    return () => {
      isCancelled = true;
      if (objUrlToRevoke) {
        URL.revokeObjectURL(objUrlToRevoke);
      }
    };
  }, [song.audioUrl, song.driveFileId, selectedTake, customAudioFile, isAuthor]);

  // Extract real waveform peaks when audio URL resolves
  useEffect(() => {
    let cancelled = false;
    void extractAudioWaveformPeaks(resolvedAudioUrl, 240, song.title).then((peaks) => {
      if (!cancelled) {
        setWaveformPeaks(peaks);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [resolvedAudioUrl, song.title]);

  // Initialize particles when aspect ratio or quality changes
  useEffect(() => {
    particlesRef.current = createInitialParticles(settings.aspectRatio, settings.quality, 85);
    peakCapsRef.current = new Array(72).fill(0);
  }, [settings.aspectRatio, settings.quality]);

  // Web Audio Graph Setup
  const setupAudioGraph = useCallback(() => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioCtx();
      }
      const ctx = audioContextRef.current;

      if (!analyserRef.current) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.82;
        analyserRef.current = analyser;
      }

      if (!mediaStreamDestRef.current) {
        const mediaStreamDest = ctx.createMediaStreamDestination();
        mediaStreamDestRef.current = mediaStreamDest;

        try {
          if (typeof ctx.createConstantSource === 'function') {
            const keepAlive = ctx.createConstantSource();
            keepAlive.offset.value = 0.0;
            keepAlive.connect(mediaStreamDest);
            keepAlive.start();
            keepAliveSourceRef.current = keepAlive;
          } else {
            const silentBuffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
            const silentSource = ctx.createBufferSource();
            silentSource.buffer = silentBuffer;
            silentSource.loop = true;
            silentSource.connect(mediaStreamDest);
            silentSource.start();
            keepAliveSourceRef.current = silentSource;
          }
        } catch (e) {
          console.warn('Keep-alive audio source initialization failed:', e);
        }
      }

      if (!monitorGainNodeRef.current && analyserRef.current) {
        const monitorGain = ctx.createGain();
        monitorGain.gain.value = isMuted ? 0 : 1;
        analyserRef.current.connect(monitorGain);
        monitorGain.connect(ctx.destination);
        monitorGainNodeRef.current = monitorGain;
      }

      if (analyserRef.current && mediaStreamDestRef.current) {
        try {
          analyserRef.current.connect(mediaStreamDestRef.current);
        } catch {
          // already connected
        }
      }

      if (audioRef.current && !sourceNodeRef.current && analyserRef.current) {
        try {
          const source = ctx.createMediaElementSource(audioRef.current);
          source.connect(analyserRef.current);
          sourceNodeRef.current = source;
        } catch (mediaElemErr) {
          console.warn('Could not connect media element to Web Audio:', mediaElemErr);
        }
      }
    } catch (err) {
      console.warn('AudioContext setup error (user interaction may be required):', err);
    }
  }, [isMuted]);

  useEffect(() => {
    if (monitorGainNodeRef.current && audioContextRef.current) {
      try {
        monitorGainNodeRef.current.gain.setValueAtTime(
          isMuted ? 0 : 1,
          audioContextRef.current.currentTime
        );
      } catch {
        // ignore audio context timing error
      }
    }
  }, [isMuted]);

  useEffect(() => {
    if (!isAuthor) return;
    if (resolvedAudioUrl && audioRef.current) {
      setupAudioGraph();
    }
  }, [resolvedAudioUrl, setupAudioGraph, isAuthor]);

  const getChordFrequencies = useCallback((chordName: string): number[] => {
    const noteFreqs: Record<string, number> = {
      C: 130.81, 'C#': 138.59, Db: 138.59, D: 146.83, 'D#': 155.56, Eb: 155.56,
      E: 164.81, F: 174.61, 'F#': 185.0, Gb: 185.0, G: 196.0, 'G#': 207.65,
      Ab: 207.65, A: 220.0, 'A#': 233.08, Bb: 233.08, B: 246.94
    };

    const match = chordName.match(/^([A-G][#b]?)(.*)$/);
    if (!match) return [110, 164.81, 220, 329.63];

    const root = match[1];
    const modifier = match[2] || '';
    const rootFreq = noteFreqs[root] || 130.81;
    const isMinor = modifier.includes('m') && !modifier.includes('maj');
    const is7th = modifier.includes('7');

    const thirdMult = isMinor ? 1.1892 : 1.2599;
    const fifthMult = 1.4983;
    const seventhMult = is7th ? 1.7818 : 2.0;

    return [
      rootFreq * 0.5,
      rootFreq,
      rootFreq * thirdMult,
      rootFreq * fifthMult,
      rootFreq * seventhMult
    ];
  }, []);

  const playProceduralAcousticBeat = useCallback(
    (timeSeconds: number) => {
      const ctx = audioContextRef.current;
      if (!ctx || ctx.state !== 'running') return;

      const tempo = song.tempo || 96;
      const secondsPerBeat = 60 / tempo;
      const currentBeat = Math.floor(timeSeconds / secondsPerBeat);

      if (currentBeat === beatIndexRef.current) return;
      beatIndexRef.current = currentBeat;

      const diatonic = getDiatonicChordsForKey(song.key);
      const progression =
        diatonic.length >= 4
          ? [diatonic[0], diatonic[4] || diatonic[1], diatonic[5] || diatonic[2], diatonic[3] || diatonic[1]]
          : ['Am', 'F', 'C', 'G'];

      const chordIndex = Math.floor(currentBeat / 4) % progression.length;
      const currentChord = progression[chordIndex];
      const freqs = getChordFrequencies(currentChord);

      const stepInBar = currentBeat % 4;
      const noteFreq = freqs[stepInBar % freqs.length];

      try {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const filter = ctx.createBiquadFilter();

        osc.type = stepInBar === 0 ? 'sine' : 'triangle';
        osc.frequency.setValueAtTime(noteFreq, ctx.currentTime);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1400, ctx.currentTime);
        filter.frequency.exponentialRampToValueAtTime(350, ctx.currentTime + 0.45);

        const now = ctx.currentTime;
        const noteGain = stepInBar === 0 ? 0.16 : 0.1;
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(noteGain, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);

        osc.connect(filter);
        filter.connect(gain);

        if (analyserRef.current) gain.connect(analyserRef.current);
        if (mediaStreamDestRef.current) gain.connect(mediaStreamDestRef.current);
        if (monitorGainNodeRef.current) gain.connect(monitorGainNodeRef.current);

        osc.start(now);
        osc.stop(now + 0.5);
      } catch {
        // Audio scheduling guard
      }
    },
    [song.tempo, song.key, getChordFrequencies]
  );

  const stopRecording = useCallback(() => {
    isRecordingRef.current = false;
    setIsRecording(false);
    setIsPlaying(false);

    if (audioRef.current) {
      audioRef.current.pause();
    }

    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        if (mediaRecorderRef.current.state === 'recording') {
          mediaRecorderRef.current.requestData();
        }
      } catch (err) {
        console.warn('requestData error:', err);
      }
      try {
        mediaRecorderRef.current.stop();
      } catch (err) {
        console.warn('MediaRecorder stop error:', err);
      }
    }
  }, []);

  const togglePlay = async () => {
    setupAudioGraph();
    if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
      try {
        await audioContextRef.current.resume();
      } catch (e) {
        console.warn('Could not resume AudioContext:', e);
      }
    }

    if (audioRef.current && resolvedAudioUrl) {
      if (isPlaying) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        try {
          await audioRef.current.play();
          setIsPlaying(true);
        } catch (err) {
          console.warn('Playback error:', err);
          setIsPlaying(true);
        }
      }
    } else {
      setIsPlaying((prev) => !prev);
    }
  };

  useEffect(() => {
    if (!isPlaying) return;

    const intervalMs = 50;
    const timer = window.setInterval(() => {
      const dur = durationRef.current || 180;

      if (!audioRef.current || !resolvedAudioUrl) {
        setCurrentTime((prevTime) => {
          const nextTime = Math.round((prevTime + intervalMs / 1000) * 100) / 100;
          playProceduralAcousticBeat(nextTime);

          if (isRecordingRef.current && dur > 0) {
            const prog = Math.min(100, Math.max(0, Math.round((nextTime / dur) * 100)));
            setRecordingProgress(prog);
          }

          if (nextTime >= dur) {
            if (isRecordingRef.current) {
              stopRecording();
            } else {
              setIsPlaying(false);
            }
            return dur;
          }

          return nextTime;
        });
      } else {
        const cur = audioRef.current.currentTime;
        setCurrentTime(cur);
        if (isRecordingRef.current && dur > 0) {
          const prog = Math.min(100, Math.max(0, Math.round((cur / dur) * 100)));
          setRecordingProgress(prog);
          if (cur >= dur - 0.25 || audioRef.current.ended) {
            stopRecording();
          }
        }
      }
    }, intervalMs);

    return () => clearInterval(timer);
  }, [isPlaying, resolvedAudioUrl, playProceduralAcousticBeat, stopRecording]);

  const handleSeek = (newTime: number) => {
    setCurrentTime(newTime);
    if (audioRef.current && resolvedAudioUrl) {
      audioRef.current.currentTime = newTime;
    }
    const dur = durationRef.current || 180;
    if (dur > 0) {
      setRecordingProgress(Math.min(100, Math.max(0, Math.round((newTime / dur) * 100))));
    }
  };

  // Timeline derivations
  const syncedLyrics = useMemo(
    () => deriveTimelineLyrics(song, settings.lrcOffsetMs),
    [song, settings.lrcOffsetMs]
  );

  const chordTimeline = useMemo(
    () => deriveChordTimeline(song, syncedLyrics, duration, settings.lrcOffsetMs),
    [song, syncedLyrics, duration, settings.lrcOffsetMs]
  );

  const currentLyricState = useMemo(
    () => computeLyricFrameState(syncedLyrics, currentTime, duration),
    [syncedLyrics, currentTime, duration]
  );

  const chordState = useMemo(
    () => computeChordFrameState(chordTimeline, currentTime),
    [chordTimeline, currentTime]
  );

  const sectionState = useMemo(
    () => getSectionAtTime(song, currentTime),
    [song, currentTime]
  );

  const effectivePalette = useMemo(
    () => resolveEffectivePalette(settings.theme, extractedPalette, settings.customAccentColor),
    [settings.theme, extractedPalette, settings.customAccentColor]
  );

  const renderFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    renderVisualizerFrame({
      canvas,
      analyser: analyserRef.current,
      customImage: customImgElementRef.current,
      albumCoverImage: albumCoverImgRef.current,
      particles: particlesRef.current,
      peakCaps: peakCapsRef.current,
      isPlaying,
      isRecording,
      hasRealAudio: Boolean(resolvedAudioUrl),
      currentTime,
      duration,
      template,
      settings,
      palette: effectivePalette,
      currentLyricState,
      chordState,
      sectionState,
      waveformPeaks,
      song,
      albumContext
    });
  }, [
    isPlaying,
    isRecording,
    resolvedAudioUrl,
    currentTime,
    duration,
    template,
    settings,
    effectivePalette,
    currentLyricState,
    chordState,
    sectionState,
    waveformPeaks,
    song,
    albumContext
  ]);

  // Animation Loop
  useEffect(() => {
    if (!isAuthor) return;

    let active = true;
    const loop = () => {
      if (!active) return;
      renderFrame();
      animationFrameRef.current = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      active = false;
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    };
  }, [renderFrame, isAuthor]);

  useEffect(() => {
    return () => {
      if (recordedVideoUrl && recordedVideoUrl.startsWith('blob:')) {
        URL.revokeObjectURL(recordedVideoUrl);
      }
    };
  }, [recordedVideoUrl]);

  useEffect(() => {
    return () => {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (keepAliveSourceRef.current) {
        try {
          keepAliveSourceRef.current.stop();
        } catch {
          // ignore
        }
        keepAliveSourceRef.current = null;
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        void audioContextRef.current.close().catch(() => {});
        audioContextRef.current = null;
      }
    };
  }, []);

  const handleLoadedMetadata = () => {
    if (
      audioRef.current &&
      audioRef.current.duration &&
      !isNaN(audioRef.current.duration) &&
      audioRef.current.duration > 0
    ) {
      setDuration(Math.round(audioRef.current.duration * 10) / 10);
    }
  };

  const handleTimeUpdate = () => {
    if (audioRef.current) {
      const cur = audioRef.current.currentTime;
      setCurrentTime(cur);
      const dur = durationRef.current || 180;
      if (isRecordingRef.current && dur > 0) {
        setRecordingProgress(Math.min(100, Math.max(0, Math.round((cur / dur) * 100))));
      }
      if (isRecordingRef.current && dur > 0 && cur >= dur - 0.25) {
        stopRecording();
      }
    }
  };

  const handleAudioEnded = () => {
    if (isRecordingRef.current) {
      stopRecording();
    } else {
      setIsPlaying(false);
    }
  };

  const startRecording = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    setupAudioGraph();
    if (audioContextRef.current && audioContextRef.current.state === 'suspended') {
      try {
        await audioContextRef.current.resume();
      } catch (err) {
        console.warn('AudioContext resume error:', err);
      }
    }

    setRecordedBlob(null);
    setRecordedVideoUrl(null);
    setDriveUploadSuccess(null);
    setDriveUploadError(null);
    recordedChunksRef.current = [];

    handleSeek(0);
    setRecordingProgress(0);

    try {
      const dim = getVideoDimensions(settings.aspectRatio, settings.quality);
      renderFrame();
      const canvasStream = canvas.captureStream(30);

      let combinedStream: MediaStream;
      const audioTracks = mediaStreamDestRef.current?.stream.getAudioTracks() || [];
      if (audioTracks.length > 0) {
        combinedStream = new MediaStream([...canvasStream.getVideoTracks(), ...audioTracks]);
      } else {
        combinedStream = canvasStream;
      }

      const mimeTypes = [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=h264,opus',
        'video/webm',
        'video/mp4;codecs=avc1,mp4a.40.2',
        'video/mp4'
      ];
      let selectedMime = '';
      for (const m of mimeTypes) {
        if (MediaRecorder.isTypeSupported(m)) {
          selectedMime = m;
          break;
        }
      }

      const options: MediaRecorderOptions = {
        videoBitsPerSecond: dim.bitrate
      };
      if (selectedMime) {
        options.mimeType = selectedMime;
      }

      const recorder = new MediaRecorder(combinedStream, options);

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          recordedChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const finalType = selectedMime || 'video/webm';
        const finalBlob = new Blob(recordedChunksRef.current, { type: finalType });
        const videoUrl = URL.createObjectURL(finalBlob);
        setRecordedBlob(finalBlob);
        setRecordedVideoUrl(videoUrl);
        setIsRecording(false);
        isRecordingRef.current = false;
        onRecordingComplete();
      };

      mediaRecorderRef.current = recorder;
      recorder.start(500);
      isRecordingRef.current = true;
      setIsRecording(true);

      if (audioRef.current && resolvedAudioUrl) {
        try {
          await audioRef.current.play();
        } catch (playErr) {
          console.warn('Playback error during recording:', playErr);
        }
      }
      setIsPlaying(true);
    } catch (err: unknown) {
      console.error('Error starting video recording:', err);
      setAudioError(
        `No se pudo iniciar la grabación del vídeo: ${err instanceof Error ? err.message : 'Error desconocido'}`
      );
      setIsRecording(false);
      isRecordingRef.current = false;
    }
  };

  const handleDownloadVideo = () => {
    if (!recordedBlob) return;
    const filename = sanitizeVideoFilename(
      song.title,
      settings.quality,
      recordedBlob.type,
      settings.aspectRatio
    );
    const a = document.createElement('a');
    const url = URL.createObjectURL(recordedBlob);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleSaveToDrive = async () => {
    if (!recordedBlob) return;

    setIsUploadingToDrive(true);
    setDriveUploadError(null);
    setDriveUploadSuccess(null);

    try {
      if (!GoogleDriveService.isConnected()) {
        await GoogleDriveService.signInWithGoogle();
      }

      const filename = sanitizeVideoFilename(
        song.title,
        settings.quality,
        recordedBlob.type,
        settings.aspectRatio
      );

      const result = await GoogleDriveService.uploadVideo(recordedBlob, filename, {
        songTitle: song.title,
        description: `Vídeo (${settings.aspectRatio} · ${settings.quality}) de "${song.title}" generado con Cancionero de versos perdidos`
      });

      setDriveUploadSuccess(`Vídeo guardado con éxito en Google Drive: "${result.name}"`);
    } catch (err: unknown) {
      console.error('Error uploading video to Google Drive:', err);
      setDriveUploadError(err instanceof Error ? err.message : 'Error al guardar en Google Drive.');
    } finally {
      setIsUploadingToDrive(false);
    }
  };

  const handleCustomAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (!isSupportedAudioFile(file)) {
        setAudioError(`Formato no soportado. Usa ${SUPPORTED_AUDIO_SHORT_LABEL}.`);
      } else {
        setAudioError(null);
        setCustomAudioFile(file);
      }
    }
    e.target.value = '';
  };

  return {
    canvasRef,
    audioRef,
    isPlaying,
    currentTime,
    duration,
    isMuted,
    setIsMuted,
    resolvedAudioUrl,
    audioSourceType,
    customAudioFile,
    isLoadingAudio,
    audioError,
    setAudioError,
    setIsPlaying,
    isRecording,
    recordingProgress,
    recordedBlob,
    recordedVideoUrl,
    isUploadingToDrive,
    driveUploadSuccess,
    driveUploadError,
    albumContext,
    extractedPalette,
    effectivePalette,
    hasChordTimeline: chordTimeline.length > 0,
    hasAlbumCover: Boolean(albumContext.coverUrl),
    togglePlay,
    handleSeek,
    startRecording,
    stopRecording,
    handleDownloadVideo,
    handleSaveToDrive,
    handleCustomAudioUpload,
    handleLoadedMetadata,
    handleTimeUpdate,
    handleAudioEnded
  };
}
