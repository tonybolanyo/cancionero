import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Song } from '../src/types/song';
import {
  LEGACY_RENAMED_SONG_ID_MAP,
  LEGACY_TIMESTAMP_ID_REGEX,
  buildDiscriminatedSongTitleAndSlug,
  buildUniqueSlugForSong,
  findDuplicateSongByTitle,
  getSongMdFilename,
  sanitizeCustomSongSlug,
  slugifySongTitle
} from '../src/utils/songSlug';
import { markdownToSong } from '../src/utils/markdownParser';
import { validateSafeGitHubRepoPath } from '../src/lib/server/authSession';
import { INITIAL_SONGS } from '../src/data/initialSongs';
import { INITIAL_ALBUMS } from '../src/data/initialAlbums';

const makeSong = (overrides: Partial<Song> & { id: string; title: string }): Song => ({
  status: 'draft',
  year: 2026,
  genre: 'Canción de Autor',
  key: 'Am',
  lyrics: '## Estrofa\n[Am] Verso de prueba',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides
});

describe('Song slug generation & duplicate title detection', () => {
  it('slugifies titles into lowercase ASCII hyphen-separated slugs compatible with GitHub paths', () => {
    assert.strictEqual(slugifySongTitle('Érase una vez el mañana'), 'erase-una-vez-el-manana');
    assert.strictEqual(slugifySongTitle('La niña de los libros'), 'la-nina-de-los-libros');
    assert.strictEqual(slugifySongTitle('Corazón cobarde (Cover)'), 'corazon-cobarde-cover');
    assert.strictEqual(slugifySongTitle('  ¡Hola, Pingüino! — Año 2026  '), 'hola-pinguino-ano-2026');

    const longTitle = 'A '.repeat(100);
    const slug = slugifySongTitle(longTitle);
    assert.ok(slug.length <= 120);
    assert.ok(!slug.endsWith('-'));

    assert.strictEqual(validateSafeGitHubRepoPath(`songs/${slugifySongTitle('Érase una vez el mañana')}.md`), true);
    assert.strictEqual(sanitizeCustomSongSlug('mi_cancion_custom.md'), 'mi_cancion_custom');
  });

  it('detects duplicate titles regardless of case, accents, extra whitespace, or matching slug', () => {
    const catalog: Song[] = [
      makeSong({ id: 'vasos-y-risas', title: 'Vasos y risas' }),
      makeSong({ id: 'companera', title: 'Compañera' }),
      makeSong({ id: 'erase-una-vez-el-manana', title: 'Érase una vez el mañana' })
    ];

    assert.strictEqual(findDuplicateSongByTitle('vasos y risas', catalog)?.id, 'vasos-y-risas');
    assert.strictEqual(findDuplicateSongByTitle('  VASOS   Y  RISAS ', catalog)?.id, 'vasos-y-risas');
    assert.strictEqual(findDuplicateSongByTitle('Companera', catalog)?.id, 'companera');
    assert.strictEqual(findDuplicateSongByTitle('Erase una vez el manana', catalog)?.id, 'erase-una-vez-el-manana');

    // Excludes self when checking against an existing song being edited
    assert.strictEqual(findDuplicateSongByTitle('Vasos y risas', catalog, 'vasos-y-risas'), undefined);
  });

  it('builds unique discriminated titles and slugs when keeping a duplicate song', () => {
    const existing: Song[] = [
      makeSong({ id: 'vasos-y-risas', title: 'Vasos y risas' })
    ];

    const firstKeep = buildDiscriminatedSongTitleAndSlug('Vasos y risas', existing);
    assert.strictEqual(firstKeep.title, 'Vasos y risas (2)');
    assert.strictEqual(firstKeep.slug, 'vasos-y-risas-2');
    assert.strictEqual(firstKeep.discriminatorNumber, 2);

    const existingWithTwo: Song[] = [
      ...existing,
      makeSong({ id: 'vasos-y-risas-2', title: 'Vasos y risas (2)' })
    ];

    const secondKeep = buildDiscriminatedSongTitleAndSlug('Vasos y risas', existingWithTwo);
    assert.strictEqual(secondKeep.title, 'Vasos y risas (3)');
    assert.strictEqual(secondKeep.slug, 'vasos-y-risas-3');
    assert.strictEqual(secondKeep.discriminatorNumber, 3);

    // Also increments cleanly when user explicitly typed "(2)"
    const explicitTwoKeep = buildDiscriminatedSongTitleAndSlug('Vasos y risas (2)', existingWithTwo);
    assert.strictEqual(explicitTwoKeep.title, 'Vasos y risas (3)');
    assert.strictEqual(explicitTwoKeep.slug, 'vasos-y-risas-3');

    assert.strictEqual(buildUniqueSlugForSong('Vasos y risas', existing), 'vasos-y-risas-2');
  });

  it('derives slug IDs when parsing markdown without id and produces slug .md filenames', () => {
    const parsed = markdownToSong('---\ntitle: "Canción de Prueba Ñ"\nstatus: "draft"\n---\n[Am] Verso');
    assert.strictEqual(parsed.id, 'cancion-de-prueba-n');
    assert.strictEqual(getSongMdFilename(parsed), 'cancion-de-prueba-n.md');

    // Legacy timestamp IDs also resolve download filename to title slug
    assert.strictEqual(
      getSongMdFilename({ id: 'cancion-1796151630876', title: 'Vasos y risas' }),
      'vasos-y-risas.md'
    );
  });

  it('has migrated all repository songs/*.md files and albums.json away from cancion-<timestamp> IDs', () => {
    const songsDir = path.resolve(process.cwd(), 'songs');
    const mdFiles = fs.readdirSync(songsDir).filter((f) => f.endsWith('.md'));

    assert.ok(mdFiles.length > 0);

    for (const file of mdFiles) {
      assert.strictEqual(
        LEGACY_TIMESTAMP_ID_REGEX.test(file.replace(/\.md$/, '')),
        false,
        `Legacy timestamp file still present: ${file}`
      );
    }

    for (const targetSlug of Object.values(LEGACY_RENAMED_SONG_ID_MAP)) {
      const filePath = path.join(songsDir, `${targetSlug}.md`);
      assert.ok(fs.existsSync(filePath), `Expected migrated file missing: ${filePath}`);
      const content = fs.readFileSync(filePath, 'utf-8');
      const parsed = markdownToSong(content);
      assert.strictEqual(parsed.id, targetSlug, `Frontmatter id mismatch in ${targetSlug}.md`);
    }

    // Verify catalog.json and albums.json integrity
    assert.strictEqual(INITIAL_SONGS.length, mdFiles.length);
    const songIds = new Set(INITIAL_SONGS.map((s) => s.id));
    for (const legacyId of Object.keys(LEGACY_RENAMED_SONG_ID_MAP)) {
      assert.strictEqual(songIds.has(legacyId), false, `Legacy ID found in catalog.json: ${legacyId}`);
    }

    for (const targetSlug of Object.values(LEGACY_RENAMED_SONG_ID_MAP)) {
      assert.ok(songIds.has(targetSlug), `Migrated songId missing from catalog.json: ${targetSlug}`);
    }

    for (const album of INITIAL_ALBUMS) {
      for (const track of album.tracks) {
        assert.strictEqual(
          LEGACY_TIMESTAMP_ID_REGEX.test(track.songId),
          false,
          `Legacy songId in album ${album.id}: ${track.songId}`
        );
        assert.ok(
          songIds.has(track.songId),
          `Album ${album.id} references missing songId: ${track.songId}`
        );
      }
    }

    // Zero duplicate titles across canonical catalog
    const seenSlugs = new Set<string>();
    for (const song of INITIAL_SONGS) {
      const titleSlug = slugifySongTitle(song.title);
      assert.strictEqual(
        seenSlugs.has(titleSlug),
        false,
        `Duplicate title slug in catalog.json: ${titleSlug} (${song.id} / ${song.title})`
      );
      seenSlugs.add(titleSlug);
    }
  });
});
