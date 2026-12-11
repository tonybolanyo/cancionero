import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getLatestPublishedSong, sortAlbumsByPublishedDesc } from '../src/utils/catalogSorting';
import { DEFAULT_CATALOG_SORT, filterSongsList, sortSongsList } from '../src/hooks/useSongCatalog';
import { formatYearMonth, formatReleaseIsoDate } from '../src/utils/releaseDate';
import { INITIAL_ALBUMS } from '../src/data/initialAlbums';
import { INITIAL_SONGS } from '../src/data/initialSongs';
import { Song } from '../src/types/song';
import { Album } from '../src/types/album';

const makeSong = (overrides: Partial<Song> & { id: string; title: string }): Song => ({
  status: 'published',
  year: 2025,
  genre: 'Canción de Autor',
  key: 'Am',
  lyrics: 'Letra de prueba',
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  ...overrides
});

describe('Default catalog ordering & featured song selection', () => {
  it('selects the most recently added published song as featured song', () => {
    const songs: Song[] = [
      makeSong({
        id: 'old-edited-recently',
        title: 'Antigua editada hoy',
        status: 'published',
        createdAt: '2024-03-01T10:00:00.000Z',
        updatedAt: '2026-12-03T12:00:00.000Z'
      }),
      makeSong({
        id: 'latest-published',
        title: 'Última publicada',
        status: 'published',
        createdAt: '2026-12-01T21:06:14.496Z',
        updatedAt: '2026-12-01T21:06:20.267Z'
      }),
      makeSong({
        id: 'newer-draft',
        title: 'Borrador más nuevo',
        status: 'draft',
        createdAt: '2026-12-03T15:00:00.000Z',
        updatedAt: '2026-12-03T15:00:00.000Z'
      }),
      makeSong({
        id: 'newer-private',
        title: 'Privada más nueva',
        status: 'private',
        createdAt: '2026-12-03T16:00:00.000Z',
        updatedAt: '2026-12-03T16:00:00.000Z'
      })
    ];

    const featured = getLatestPublishedSong(songs);
    assert.ok(featured);
    assert.strictEqual(featured.id, 'latest-published');

    // Returns null when no published song exists
    assert.strictEqual(
      getLatestPublishedSong(songs.filter(s => s.status !== 'published')),
      null
    );

    // Works on canonical bundled catalog
    const canonicalFeatured = getLatestPublishedSong(INITIAL_SONGS);
    assert.ok(canonicalFeatured);
    assert.strictEqual(canonicalFeatured.status, 'published');
    assert.strictEqual(canonicalFeatured.id, 'un-ganglio-en-galia');
  });

  it('orders albums from most recently published backwards', () => {
    // Canonical albums.json order has cartas-sin-sello (2024) before sesiones-acusticas-ineditas (2025)
    assert.deepStrictEqual(
      INITIAL_ALBUMS.map(a => a.id),
      ['es-por-los-jajas', 'subterraneo', 'el-lugar-al-que-volver', 'sesiones-acusticas-ineditas', 'cartas-sin-sello']
    );

    const customAlbums: Album[] = [
      {
        id: 'album-2024',
        title: 'Disco 2024',
        year: 2024,
        tracks: [],
        createdAt: '2024-05-10T12:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z'
      },
      {
        id: 'album-2026-early',
        title: 'Disco 2026 Primero',
        year: 2026,
        tracks: [],
        createdAt: '2026-01-10T12:00:00.000Z',
        updatedAt: '2026-01-10T12:00:00.000Z'
      },
      {
        id: 'album-2026-late',
        title: 'Disco 2026 Último',
        year: 2026,
        tracks: [],
        createdAt: '2026-12-01T18:00:00.000Z',
        updatedAt: '2026-12-01T18:00:00.000Z'
      },
      {
        id: 'album-2025',
        title: 'Disco 2025',
        year: 2025,
        tracks: [],
        createdAt: '2025-03-01T12:00:00.000Z',
        updatedAt: '2025-03-01T12:00:00.000Z'
      }
    ];

    const sorted = sortAlbumsByPublishedDesc(customAlbums);
    assert.deepStrictEqual(
      sorted.map(a => a.id),
      ['album-2026-late', 'album-2026-early', 'album-2025', 'album-2024']
    );
  });

  it('defaults the song catalog list to ascending alphabetical order', () => {
    assert.strictEqual(DEFAULT_CATALOG_SORT, 'title-asc');

    const songs: Song[] = [
      makeSong({ id: 'z', title: 'Zapato sin dueño', updatedAt: '2026-12-03T10:00:00Z' }),
      makeSong({ id: 'e-tilde', title: 'Érase una vez', updatedAt: '2026-12-02T10:00:00Z' }),
      makeSong({ id: 'a', title: 'Agua clara', updatedAt: '2024-01-01T10:00:00Z' }),
      makeSong({ id: 'm', title: 'Mapas de papel', updatedAt: '2025-06-01T10:00:00Z' })
    ];

    const filteredDefault = filterSongsList(songs, false, {
      searchQuery: '',
      statusFilter: 'all',
      platformFilter: 'all',
      keyFilter: 'all',
      tagFilter: 'all'
    });

    assert.deepStrictEqual(
      filteredDefault.map(s => s.id),
      ['a', 'e-tilde', 'm', 'z']
    );
  });

  it('orders songs and albums by year and optional month and searches by month name', () => {
    const sameYearAlbums: Album[] = [
      { id: 'feb', title: 'Disco Febrero', year: 2026, month: 2, tracks: [] },
      { id: 'no-month', title: 'Disco Sin Mes', year: 2026, tracks: [] },
      { id: 'nov', title: 'Disco Noviembre', year: 2026, month: 11, tracks: [] }
    ];

    assert.deepStrictEqual(
      sortAlbumsByPublishedDesc(sameYearAlbums).map(a => a.id),
      ['nov', 'feb', 'no-month']
    );

    const sameYearSongs: Song[] = [
      makeSong({ id: 'mar', title: 'Marzo', year: 2026, month: 3 }),
      makeSong({ id: 'none', title: 'Solo año', year: 2026 }),
      makeSong({ id: 'oct', title: 'Octubre', year: 2026, month: 10 })
    ];

    assert.deepStrictEqual(
      sortSongsList(sameYearSongs, 'year-desc').map(s => s.id),
      ['oct', 'mar', 'none']
    );
    assert.deepStrictEqual(
      sortSongsList(sameYearSongs, 'year-asc').map(s => s.id),
      ['none', 'mar', 'oct']
    );

    const searchByMonthName = filterSongsList(sameYearSongs, true, {
      searchQuery: 'octubre',
      statusFilter: 'all',
      platformFilter: 'all',
      keyFilter: 'all',
      tagFilter: 'all'
    });
    assert.deepStrictEqual(searchByMonthName.map(s => s.id), ['oct']);

    const searchByIso = filterSongsList(sameYearSongs, true, {
      searchQuery: '2026-03',
      statusFilter: 'all',
      platformFilter: 'all',
      keyFilter: 'all',
      tagFilter: 'all'
    });
    assert.deepStrictEqual(searchByIso.map(s => s.id), ['mar']);

    assert.strictEqual(formatYearMonth(2026, 5, 'short'), 'May 2026');
    assert.strictEqual(formatYearMonth(2026, 5, 'long'), 'Mayo 2026');
    assert.strictEqual(formatYearMonth(2026, undefined, 'short'), '2026');
    assert.strictEqual(formatReleaseIsoDate(2026, 5), '2026-05');
    assert.strictEqual(formatReleaseIsoDate(2026, undefined), '2026-01-01');
  });
});
