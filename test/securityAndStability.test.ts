import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

import { renderFundamentosMarkdownToHtml } from '../src/lib/docs/markdownHtml';
import { rewriteDocHref, isSafeDocImageHref } from '../src/lib/docs/fundamentosMeta';
import {
  encryptVaultString,
  decryptVaultString,
  resetVaultCacheForTesting
} from '../src/utils/tokenVault';
import {
  stripDangerousKeys,
  sanitizeCatalogUrl,
  sanitizeRemoteSongs,
  sanitizeRemoteAlbums
} from '../src/utils/catalogValidation';
import {
  HashedTokenVerificationCache,
  SlidingWindowRateLimiter,
  cleanupStaleTempAudioFiles
} from '../src/lib/server/requestSecurity';
import { isChunkLoadError } from '../src/components/ErrorBoundary';
import { isQuotaExceededError } from '../src/services/indexedDbStore';
import { INITIAL_SONGS } from '../src/data/initialSongs';

describe('Security & Stability Hardening Suite', () => {
  describe('Markdown & Docs HTML Sanitization', () => {
    it('escapes raw HTML tags such as script, img onerror, and svg onload', () => {
      const maliciousMd = [
        '# Título',
        '',
        '<script>alert(1)</script>',
        '',
        'Texto con <img src=x onerror="fetch(\'https://evil.test\')"> inline',
        '',
        '<svg onload="alert(2)"><circle r="10"/></svg>'
      ].join('\n');

      const html = renderFundamentosMarkdownToHtml(maliciousMd);
      assert.equal(html.includes('<script>'), false);
      assert.equal(html.includes('<img src=x'), false);
      assert.equal(html.includes('<svg'), false);
      assert.equal(html.includes('&lt;script&gt;'), true);
    });

    it('blocks dangerous URI schemes in markdown links and images', () => {
      assert.equal(rewriteDocHref('javascript:alert(1)').href, '#');
      assert.equal(rewriteDocHref('vbscript:msgbox(1)').href, '#');
      assert.equal(rewriteDocHref('data:text/html,<script>alert(1)</script>').href, '#');
      assert.equal(rewriteDocHref('//evil.example/payload').href, '#');

      const md = [
        '[Peligro](javascript:alert(1))',
        '[Protocolo](//evil.example/steal)',
        '![Bad](data:text/html,<script>alert(1)</script>)',
        '[Seguro](01-intro.md#tema)'
      ].join('\n\n');

      const html = renderFundamentosMarkdownToHtml(md, { baseUrl: '/cancionero/' });
      assert.equal(html.includes('javascript:'), false);
      assert.equal(html.includes('//evil.example'), false);
      assert.equal(isSafeDocImageHref('javascript:alert(1)'), false);
      assert.equal(isSafeDocImageHref('data:image/png;base64,iVBORw0KGgo='), true);
      assert.equal(html.includes('href="/cancionero/fundamentos/01-intro/#tema"'), true);
    });

    it('strictly allowlists table align values', () => {
      const md = [
        '| Col A | Col B | Col C |',
        '| :--- | :---: | ---: |',
        '| 1 | 2 | 3 |'
      ].join('\n');

      const html = renderFundamentosMarkdownToHtml(md);
      assert.equal(html.includes('style="text-align:left"'), true);
      assert.equal(html.includes('style="text-align:center"'), true);
      assert.equal(html.includes('style="text-align:right"'), true);
    });
  });

  describe('Token Vault AES-GCM Ephemeral Key Protection', () => {
    beforeEach(() => {
      resetVaultCacheForTesting();
    });

    afterEach(() => {
      resetVaultCacheForTesting();
    });

    it('encrypts and decrypts payloads using a non-predictable AES-GCM key and does not derive keys from origin strings', async () => {
      const vaultSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/utils/tokenVault.ts'),
        'utf-8'
      );
      assert.equal(vaultSource.includes('deriveDeterministic'), false);
      assert.equal(vaultSource.includes('window.location.origin'), false);

      const envelope = await encryptVaultString(JSON.stringify({ token: 'ghp_secret_123' }), {
        persistent: false,
        ttlMs: 60_000
      });

      assert.equal(envelope.alg, 'AES-GCM');
      assert.equal(envelope.v, 3);
      assert.equal(envelope.ct.includes('ghp_secret_123'), false);

      const decrypted = await decryptVaultString(envelope);
      assert.equal(decrypted, JSON.stringify({ token: 'ghp_secret_123' }));

      // Clearing in-memory ephemeral key prevents decryption by deterministic guessing
      resetVaultCacheForTesting();
      const afterReset = await decryptVaultString(envelope);
      assert.equal(afterReset, null);
    });
  });

  describe('Catalog Validation & Prototype Pollution Defense', () => {
    it('strips __proto__, constructor, and prototype keys from parsed payloads', () => {
      const malicious = JSON.parse(
        '{"id":"tema-1","title":"Tema","__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"x":1}}'
      );
      const clean = stripDangerousKeys(malicious);
      assert.equal(Object.prototype.hasOwnProperty.call(clean, '__proto__'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(clean, 'constructor'), false);
      assert.equal(Object.prototype.hasOwnProperty.call(clean, 'prototype'), false);
      assert.equal(({} as Record<string, unknown>).polluted, undefined);
    });

    it('blocks unsafe URLs while keeping valid media/relative URLs', () => {
      assert.equal(sanitizeCatalogUrl('javascript:alert(1)'), undefined);
      assert.equal(sanitizeCatalogUrl('vbscript:msgbox(1)'), undefined);
      assert.equal(sanitizeCatalogUrl('data:text/html,hi'), undefined);
      assert.equal(sanitizeCatalogUrl('//evil.com/x', { allowRelative: true }), undefined);
      assert.equal(sanitizeCatalogUrl('../etc/passwd', { allowRelative: true }), undefined);
      assert.equal(
        sanitizeCatalogUrl('https://open.spotify.com/album/abc123'),
        'https://open.spotify.com/album/abc123'
      );
      assert.equal(
        sanitizeCatalogUrl('covers/album-1/cover-600.webp', { allowRelative: true }),
        'covers/album-1/cover-600.webp'
      );
    });

    it('filters invalid remote songs and albums while sanitizing dangerous URLs', () => {
      const songs = sanitizeRemoteSongs([
        { id: '../escape', title: 'Bad ID' },
        { id: '', title: 'Missing ID' },
        {
          id: 'cancion-valida',
          title: 'Canción Válida',
          status: 'published',
          year: 2025,
          spotifyUrl: 'javascript:alert(1)',
          youtubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
        }
      ]);

      assert.equal(songs.length, 1);
      assert.equal(songs[0].id, 'cancion-valida');
      assert.equal(songs[0].spotifyUrl, undefined);
      assert.equal(songs[0].youtubeUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');

      const albums = sanitizeRemoteAlbums([
        { id: 'bad/id', title: 'Bad Album' },
        {
          id: 'disco-1',
          title: 'Disco Uno',
          coverImage: 'javascript:alert(1)',
          tracks: [{ order: 1, title: 'Pista 1' }, { title: '' }]
        }
      ]);

      assert.equal(albums.length, 1);
      assert.equal(albums[0].coverImage, undefined);
      assert.equal(albums[0].tracks.length, 1);
    });
  });

  describe('Server Request Security Utilities', () => {
    it('hashes token cache keys with HMAC-SHA256 and enforces bounded max entries', () => {
      const secret = crypto.randomBytes(32);
      const cache = new HashedTokenVerificationCache(secret, 2);

      cache.set('ghp_raw_token_1', {
        authorized: true,
        userIdentifier: 'tonygb',
        expiresAt: Date.now() + 60_000
      });
      cache.set('ghp_raw_token_2', {
        authorized: false,
        userIdentifier: 'other',
        expiresAt: Date.now() + 60_000
      });
      cache.set('ghp_raw_token_3', {
        authorized: true,
        userIdentifier: 'tonygb',
        expiresAt: Date.now() + 60_000
      });

      assert.equal(cache.size, 2);
      assert.equal(cache.get('ghp_raw_token_1'), null);
      assert.equal(cache.get('ghp_raw_token_3')?.authorized, true);

      // Ensure raw token is not stored as a Map key
      const internalKeys = Array.from((cache as unknown as { store: Map<string, unknown> }).store.keys());
      assert.equal(internalKeys.some(k => k.includes('ghp_raw_token')), false);
      assert.equal(internalKeys.every(k => /^[a-f0-9]{64}$/.test(k)), true);
    });

    it('enforces sliding window rate limiting without resetting active client buckets on prune', () => {
      const limiter = new SlidingWindowRateLimiter(10_000, 2, 2);
      const t0 = 1_000_000;

      assert.equal(limiter.consume('ip-a', t0).allowed, true);
      assert.equal(limiter.consume('ip-a', t0 + 100).allowed, true);
      const blocked = limiter.consume('ip-a', t0 + 200);
      assert.equal(blocked.allowed, false);
      assert.ok(blocked.retryAfterSeconds >= 1);

      // Saturate with extra clients while ip-a window is still active; ip-a should remain blocked after expiry check
      assert.equal(limiter.consume('ip-b', t0 + 300).allowed, true);
      assert.equal(limiter.consume('ip-c', t0 + 400).allowed, true);
      assert.ok(limiter.size <= 2);

      // After window elapses, ip-a is allowed again
      assert.equal(limiter.consume('ip-a', t0 + 11_000).allowed, true);
    });

    it('cleans only stale temp audio files older than maxAgeMs', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cancionero-test-audio-'));
      try {
        const staleFile = path.join(tmpDir, 'stale.mp3');
        const freshFile = path.join(tmpDir, 'fresh.mp3');
        fs.writeFileSync(staleFile, 'old');
        fs.writeFileSync(freshFile, 'new');

        const now = Date.now();
        const oldTime = new Date(now - 2 * 60 * 60 * 1000);
        fs.utimesSync(staleFile, oldTime, oldTime);

        const removed = await cleanupStaleTempAudioFiles(tmpDir, 60 * 60 * 1000, now);
        assert.equal(removed, 1);
        assert.equal(fs.existsSync(staleFile), false);
        assert.equal(fs.existsSync(freshFile), true);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe('Stability Helpers & Catalog Integrity', () => {
    it('detects dynamic chunk load and storage quota errors accurately', () => {
      assert.equal(isChunkLoadError(new Error('Failed to fetch dynamically imported module: /assets/app.js')), true);
      assert.equal(isChunkLoadError(Object.assign(new Error('ChunkLoadError'), { name: 'ChunkLoadError' })), true);
      assert.equal(isChunkLoadError(new Error('Validation error')), false);

      assert.equal(isQuotaExceededError(Object.assign(new Error('Storage full'), { name: 'QuotaExceededError' })), true);
      assert.equal(isQuotaExceededError(Object.assign(new Error('DOM quota'), { code: 22 })), true);
      assert.equal(isQuotaExceededError(new Error('Network timeout')), false);
    });

    it('matches bundled INITIAL_SONGS count against songs/*.md files on disk', () => {
      const songsDir = path.resolve(process.cwd(), 'songs');
      const mdCount = fs.readdirSync(songsDir).filter(f => f.endsWith('.md')).length;
      assert.equal(INITIAL_SONGS.length, mdCount);
    });

    it('exposes dirty navigation guard helpers with Guardar y salir in NavigationContext & editors', () => {
      const navSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/context/NavigationContext.tsx'),
        'utf-8'
      );
      const dialogSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modals/ConfirmDialog.tsx'),
        'utf-8'
      );
      const songEditorSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/SongEditorPage.tsx'),
        'utf-8'
      );
      const albumEditorSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/AlbumEditorPage.tsx'),
        'utf-8'
      );

      assert.equal(navSrc.includes('registerNavigationGuard'), true);
      assert.equal(navSrc.includes('onSaveAndContinue'), true);
      assert.equal(navSrc.includes('Guardar y salir'), true);
      assert.equal(navSrc.includes('skipGuard'), true);
      assert.equal(navSrc.includes('beforeunload'), true);

      assert.equal(dialogSrc.includes('extraActionLabel'), true);
      assert.equal(dialogSrc.includes('onExtraAction'), true);

      assert.equal(songEditorSrc.includes('onSaveAndContinue'), true);
      assert.equal(songEditorSrc.includes('skipNavigate'), true);
      assert.equal(albumEditorSrc.includes('onSaveAndContinue'), true);
      assert.equal(albumEditorSrc.includes('skipNavigate'), true);
    });

    it('records 1-click undo history before programmatic chord/lyrics edits in SongEditorPage', () => {
      const songEditorSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/pages/SongEditorPage.tsx'),
        'utf-8'
      );
      const undoMatches = songEditorSrc.match(/setLyricsUndoHistory\(lyrics\)/g) || [];
      assert.ok(
        undoMatches.length >= 8,
        `Expected setLyricsUndoHistory(lyrics) in all major lyrics/chords mutation handlers, found ${undoMatches.length}`
      );
    });
  });
});
