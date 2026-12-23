import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectImportFormat,
  importUniversalSongText,
  isChordOnlyLine
} from '../src/lib/lyrics/universalImporter';
import { TRANSLATIONS, translate } from '../src/context/LocaleContext';
import { buildR2ObjectKey, buildR2PlaybackUrl } from '../scripts/r2-upload.mjs';
import { buildOgSvg } from '../scripts/generate-og-images.mjs';

describe('Universal Song Importer', () => {
  it('detects chord-only lines accurately without flagging lyrics', () => {
    assert.equal(isChordOnlyLine('Am   F   C   G'), true);
    assert.equal(isChordOnlyLine('| Em7 | D/F# | Gsus4 |'), true);
    assert.equal(isChordOnlyLine('A veces pienso en ti'), false);
    assert.equal(isChordOnlyLine(''), false);
  });

  it('converts Ultimate Guitar chords-above-lyrics and metadata into Cancionero format', () => {
    const raw = [
      'Title: Versos de Prueba',
      'Key: Am',
      'Tempo: 108 BPM',
      'Capo: 2',
      '',
      '[Verse 1]',
      'Am        F',
      'Caminando por la calle',
      '[Chorus]',
      'C    G    Am',
      'Vuelve otra vez'
    ].join('\n');

    assert.equal(detectImportFormat(raw), 'chords_above');
    const result = importUniversalSongText(raw);
    assert.equal(result.metadata.title, 'Versos de Prueba');
    assert.equal(result.metadata.key, 'Am');
    assert.equal(result.metadata.tempo, 108);
    assert.equal(result.metadata.capo, 2);
    assert.ok(result.lyrics.includes('## Estrofa 1'));
    assert.ok(result.lyrics.includes('## Estribillo'));
    assert.ok(result.lyrics.includes('[Am]'));
    assert.ok(result.lyrics.includes('[F]'));
    assert.equal(result.stats.sectionCount, 2);
    assert.ok(result.stats.chordCount >= 5);
  });

  it('wraps consecutive ASCII guitar tab lines inside ```tab fenced blocks', () => {
    const raw = [
      '[Intro]',
      'e|--0--1--3--|',
      'B|--1--1--0--|',
      'G|--0--2--0--|',
      'D|--2--3--0--|'
    ].join('\n');

    assert.equal(detectImportFormat(raw), 'tab');
    const result = importUniversalSongText(raw);
    assert.ok(result.lyrics.includes('```tab'));
    assert.ok(result.lyrics.includes('e|--0--1--3--|'));
    assert.equal(result.stats.tabBlockCount, 1);
  });

  it('converts ChordPro directives and inline chords cleanly', () => {
    const raw = [
      '{title: Lluvia Gris}',
      '{key: Em}',
      '{tempo: 92}',
      '{start_of_verse}',
      '[Em]Bajo el cielo de [C]noviembre',
      '{end_of_verse}'
    ].join('\n');

    assert.equal(detectImportFormat(raw), 'chordpro');
    const result = importUniversalSongText(raw);
    assert.equal(result.metadata.title, 'Lluvia Gris');
    assert.equal(result.metadata.key, 'Em');
    assert.equal(result.metadata.tempo, 92);
    assert.ok(result.lyrics.includes('[Em]'));
    assert.ok(result.lyrics.includes('[C]'));
  });
});

describe('Centralized config & ES/EN i18n', () => {
  it('ships valid cancionero.config.json with required fields', () => {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'cancionero.config.json'), 'utf-8');
    const cfg = JSON.parse(raw);
    assert.ok(cfg.site?.name);
    assert.ok(cfg.site?.url);
    assert.ok(cfg.author?.email);
    assert.equal(cfg.site?.defaultLocale, 'es');
    assert.deepEqual(cfg.site?.supportedLocales, ['es', 'en']);
  });

  it('keeps ES and EN translation keys strictly aligned', () => {
    const esKeys = Object.keys(TRANSLATIONS.es).sort();
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    assert.deepEqual(esKeys, enKeys);
    assert.equal(translate('en', 'nav.albums'), 'Albums');
    assert.equal(translate('es', 'nav.albums'), 'Álbumes');
  });
});

describe('Cloudflare R2 upload helper & OpenGraph SVG generator', () => {
  it('builds sanitized R2 keys and playback URLs', () => {
    const key = buildR2ObjectKey({
      filePath: './Mi Canción Demo.MP3',
      slug: 'Café de Medianoche',
      visibility: 'public'
    });
    assert.equal(key, 'public/cafe-de-medianoche.mp3');
    assert.equal(buildR2PlaybackUrl({ objectKey: key }), '/api/media/public/cafe-de-medianoche.mp3');
    assert.equal(
      buildR2PlaybackUrl({ objectKey: key, publicBaseUrl: 'https://audio.tonygb.com/' }),
      'https://audio.tonygb.com/public/cafe-de-medianoche.mp3'
    );
  });

  it('generates valid escaped 1200x630 OpenGraph SVG markup', () => {
    const svg = buildOgSvg({
      eyebrow: 'Canción · Tony',
      title: 'Luz & Sombra <Acústico>',
      subtitle: 'Folk · Tono Am · 2026',
      footer: 'Cancionero',
      theme: {
        ogBackground: '#141210',
        ogSurface: '#211c17',
        ogAccent: '#d97706',
        ogText: '#faf5ef',
        ogMuted: '#a8a095'
      }
    });
    assert.ok(svg.includes('width="1200" height="630"'));
    assert.ok(svg.includes('Luz &amp; Sombra &lt;Acústico&gt;'));
  });
});
