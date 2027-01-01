import { Song } from '../types/song';
import { AccidentalPreference } from './markdownParser';
import {
  SongbookColumnLayout,
  SongbookExportOptions,
  exportSongbookToAtrilPrint,
  exportSingleSongToAtrilPrint,
  exportSongbookToPdfFile,
  generateSongbookHtml
} from './songbookPdf';
import type { LooperPedalProfile, LooperStrategyMode } from '../lib/music/looperArrangement';

export interface PdfExportOptions {
  showChords?: boolean;
  semitones?: number;
  chordPosition?: 'above' | 'inline';
  accidentalPreference?: AccidentalPreference;
  fontSize?: 'sm' | 'base' | 'lg';
  includeNotes?: boolean;
  columnLayout?: SongbookColumnLayout;
  includeLooperSheet?: boolean;
  looperPedalProfile?: LooperPedalProfile;
  looperStrategyMode?: LooperStrategyMode;
}

/**
 * Generate and download an optimized, high-contrast, print-ready PDF for song lyrics.
 * Designed with pure white canvas, serif typography, structured metadata, and clean chord notation.
 */
export async function exportSongToPdf(song: Song, options: PdfExportOptions = {}): Promise<void> {
  const {
    showChords = true,
    semitones = 0,
    chordPosition = 'above',
    accidentalPreference = 'sharps',
    fontSize = 'base',
    includeNotes = true,
    columnLayout = 'auto',
    includeLooperSheet = false,
    looperPedalProfile = 'rc20xl',
    looperStrategyMode = 'auto'
  } = options;

  await exportSongbookToPdfFile([song], {
    showChords,
    chordPosition,
    accidentalPreference,
    defaultSemitones: semitones,
    fontSize,
    includeNotes,
    columnLayout,
    includeLooperSheet,
    looperPedalProfile,
    looperStrategyMode,
    includeCover: false,
    includeIndex: false
  });
}

/**
 * Re-export complete songbook export functions for atril and multi-song books
 */
export {
  exportSongbookToAtrilPrint,
  exportSingleSongToAtrilPrint,
  exportSongbookToPdfFile,
  generateSongbookHtml
};
export type { SongbookExportOptions, SongbookColumnLayout };
