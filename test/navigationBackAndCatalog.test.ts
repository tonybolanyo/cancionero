import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  HISTORY_STATE_IDX_KEY,
  readHistoryStateIndex,
  buildHistoryStateWithIndex,
  shouldPopToCatalog
} from '../src/context/NavigationContext';

const readSrc = (relPath: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

describe('Navigation history tracking, goBack, and direct return to catalog', () => {
  describe('History state index helpers', () => {
    it('reads valid non-negative integer history indices and ignores invalid state', () => {
      assert.equal(readHistoryStateIndex(null), null);
      assert.equal(readHistoryStateIndex(undefined), null);
      assert.equal(readHistoryStateIndex({}), null);
      assert.equal(readHistoryStateIndex({ [HISTORY_STATE_IDX_KEY]: -1 }), null);
      assert.equal(readHistoryStateIndex({ [HISTORY_STATE_IDX_KEY]: '2' }), null);
      assert.equal(readHistoryStateIndex({ [HISTORY_STATE_IDX_KEY]: 0 }), 0);
      assert.equal(readHistoryStateIndex({ [HISTORY_STATE_IDX_KEY]: 3.8 }), 3);
    });

    it('builds history state preserving existing keys alongside index', () => {
      const next = buildHistoryStateWithIndex({ customFlag: true }, 2);
      assert.deepEqual(next, {
        customFlag: true,
        [HISTORY_STATE_IDX_KEY]: 2
      });
    });
  });

  describe('shouldPopToCatalog prevents returning to song-detail or other subpages', () => {
    it('returns true only when canGoBack is true and previousRoute is catalog', () => {
      assert.equal(shouldPopToCatalog(true, { name: 'catalog' }), true);
      assert.equal(shouldPopToCatalog(true, { name: 'catalog', section: 'dashboard' }), true);
    });

    it('returns false when previousRoute is song-detail, album-detail, albums, or null', () => {
      assert.equal(shouldPopToCatalog(false, { name: 'catalog' }), false);
      assert.equal(shouldPopToCatalog(true, null), false);
      assert.equal(shouldPopToCatalog(true, { name: 'song-detail', songId: 'mi-cancion' }), false);
      assert.equal(shouldPopToCatalog(true, { name: 'album-detail', albumId: 'mi-album' }), false);
      assert.equal(shouldPopToCatalog(true, { name: 'albums' }), false);
      assert.equal(shouldPopToCatalog(true, { name: 'song-edit', songId: 'mi-cancion' }), false);
    });
  });

  describe('NavigationContext and page back/catalog controls prevent back-navigation loops', () => {
    it('NavigationContext reads state index on popstate instead of incrementing a counter', () => {
      const navSrc = readSrc('src/context/NavigationContext.tsx');
      assert.equal(navSrc.includes('setNavigationHistoryCount'), false);
      assert.ok(navSrc.includes('readHistoryStateIndex'));
      assert.ok(navSrc.includes('buildHistoryStateWithIndex'));
      assert.ok(navSrc.includes('goToCatalog'));
    });

    it('PageBackNav separates contextual goBack from direct goToCatalog', () => {
      const backNavSrc = readSrc('src/components/routing/PageBackNav.tsx');
      assert.ok(backNavSrc.includes('goBack(fallback)'));
      assert.ok(backNavSrc.includes('onClick={goToCatalog}'));
      assert.ok(backNavSrc.includes("previousRoute.name !== 'catalog'"));
    });

    it('AlbumDetailPage and SongDetailPage use PageBackNav instead of mislabeling goBack as Volver al catálogo', () => {
      const albumDetailSrc = readSrc('src/pages/AlbumDetailPage.tsx');
      assert.ok(albumDetailSrc.includes('<PageBackNav'));
      assert.equal(albumDetailSrc.includes('goBack({ name: \'albums\' })'), false);

      const songDetailSrc = readSrc('src/pages/SongDetailPage.tsx');
      assert.ok(songDetailSrc.includes('<PageBackNav'));
    });

    it('Secondary pages use PageBackNav and DocsPage preserves history state on anchor updates', () => {
      for (const page of [
        'src/pages/AboutPage.tsx',
        'src/pages/AudioAnalyzerPage.tsx',
        'src/pages/GitSyncPage.tsx',
        'src/pages/SongbookPage.tsx',
        'src/pages/VideoVisualizerPage.tsx',
        'src/pages/SpotifyImportPage.tsx',
        'src/pages/AlbumsPage.tsx',
        'src/pages/ScaleDictionaryPage.tsx',
        'src/pages/ChordDictionaryDemoPage.tsx',
        'src/pages/AuthorGuidePage.tsx'
      ]) {
        const src = readSrc(page);
        assert.ok(src.includes('<PageBackNav'), `${page} should render PageBackNav`);
      }

      const docsSrc = readSrc('src/pages/DocsPage.tsx');
      assert.ok(docsSrc.includes('onClick={goToCatalog}'));
      assert.equal(docsSrc.includes('window.history.replaceState(null,'), false);
      assert.ok(docsSrc.includes('window.history.replaceState(window.history.state,'));
    });

    it('SongEditorPage and AlbumEditorPage avoid pushing duplicate detail entries when saving or backing out', () => {
      const songEditorSrc = readSrc('src/pages/SongEditorPage.tsx');
      assert.ok(songEditorSrc.includes('{ replace: true }'));
      assert.ok(songEditorSrc.includes("previousRoute?.name === 'song-detail'"));

      const albumEditorSrc = readSrc('src/pages/AlbumEditorPage.tsx');
      assert.ok(albumEditorSrc.includes('{ replace: true }'));
      assert.ok(albumEditorSrc.includes("previousRoute?.name === 'album-detail'"));
    });
  });
});
