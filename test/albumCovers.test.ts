import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import {
  buildAlbumCoverSrcSet,
  collectCoverRepoPaths,
  computeTargetCoverWidths,
  isSafeAlbumCoverSrc,
  remapProcessedCoverAlbumId,
  sanitizeAlbumSlug
} from '../src/utils/albumCover';
import { validateSafeGitHubRepoPath } from '../src/lib/server/authSession';
import {
  persistCoverFilesToDisk,
  processAlbumCoverBuffer,
  resolveSafeCoverDiskPath
} from '../src/lib/server/albumCover';
import { GitHubSyncService } from '../src/services/githubSyncService';

describe('Album Cover Responsive SrcSet & Security Helpers', () => {
  it('computes target widths without upscaling and adapts to small/medium/large sources', () => {
    assert.deepStrictEqual(computeTargetCoverWidths(2000), [160, 320, 480, 640, 960, 1280]);
    assert.deepStrictEqual(computeTargetCoverWidths(800), [160, 320, 480, 640, 800]);
    assert.deepStrictEqual(computeTargetCoverWidths(640), [160, 320, 480, 640]);
    assert.deepStrictEqual(computeTargetCoverWidths(120), [120]);
  });

  it('builds srcset strings with base path awareness', () => {
    const variants = [
      { width: 640, height: 640, path: 'covers/demo/cover-a1-640w.webp', format: 'webp' as const },
      { width: 320, height: 320, path: 'covers/demo/cover-a1-320w.webp', format: 'webp' as const }
    ];
    const srcset = buildAlbumCoverSrcSet(variants, (p) => `/cancionero/${p}`);
    assert.equal(
      srcset,
      '/cancionero/covers/demo/cover-a1-320w.webp 320w, /cancionero/covers/demo/cover-a1-640w.webp 640w'
    );
  });

  it('remaps processed cover paths cleanly when album slug changes before save', async () => {
    const pngBuffer = await sharp({
      create: {
        width: 800,
        height: 800,
        channels: 3,
        background: { r: 217, g: 119, b: 6 }
      }
    })
      .png()
      .toBuffer();

    const processed = await processAlbumCoverBuffer(pngBuffer, 'nuevo-album');
    const remapped = remapProcessedCoverAlbumId(processed, 'Cartas de Invierno');

    assert.equal(remapped.albumId, 'cartas-de-invierno');
    assert.ok(remapped.coverImage.startsWith('covers/cartas-de-invierno/'));
    assert.ok(remapped.coverSet.fallbackPath.startsWith('covers/cartas-de-invierno/'));
    assert.ok(remapped.files.every((f) => f.repoPath.startsWith('public/covers/cartas-de-invierno/')));
    assert.ok(remapped.files.every((f) => f.publicPath.startsWith('covers/cartas-de-invierno/')));

    const collected = collectCoverRepoPaths(remapped.coverSet);
    assert.ok(collected.length >= 2);
    assert.ok(collected.every((p) => p.startsWith('public/covers/cartas-de-invierno/')));
  });

  it('validates safe cover URLs and GitHub repository cover paths strictly', () => {
    assert.equal(isSafeAlbumCoverSrc('covers/mi-disco/cover-1234-320w.webp'), true);
    assert.equal(isSafeAlbumCoverSrc('https://cdn.example.com/cover.jpg'), true);
    assert.equal(isSafeAlbumCoverSrc('javascript:alert(1)'), false);
    assert.equal(isSafeAlbumCoverSrc('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeAlbumCoverSrc('covers/../secret.webp'), false);

    assert.equal(
      validateSafeGitHubRepoPath('public/covers/cartas-sin-sello/cover-abcd1234-640w.webp'),
      true
    );
    assert.equal(
      validateSafeGitHubRepoPath('public/covers/cartas-sin-sello/cover-abcd1234-320w.jpg'),
      true
    );
    assert.equal(validateSafeGitHubRepoPath('public/covers/a/nested/file.webp'), false);
    assert.equal(validateSafeGitHubRepoPath('public/covers/a/../b.webp'), false);
    assert.equal(validateSafeGitHubRepoPath('public/covers/a/payload.svg'), false);
    assert.equal(validateSafeGitHubRepoPath('public/covers/a/payload.html'), false);
    assert.equal(sanitizeAlbumSlug('Álbum #1 / Acústico!'), 'album-1-acustico');
  });
});

describe('Server Sharp Resizing, Disk Confinement & Base64 Git Push', () => {
  it('resizes uploaded image into WebP and JPEG srcset variants preserving aspect ratio', async () => {
    const sourcePng = await sharp({
      create: {
        width: 1400,
        height: 1050,
        channels: 4,
        background: { r: 28, g: 25, b: 23, alpha: 1 }
      }
    })
      .png()
      .toBuffer();

    const result = await processAlbumCoverBuffer(sourcePng, 'sesion-acustica');

    assert.equal(result.originalWidth, 1400);
    assert.equal(result.originalHeight, 1050);
    assert.deepStrictEqual(
      result.coverSet.webp.map((v) => v.width),
      [160, 320, 480, 640, 960, 1280]
    );
    assert.deepStrictEqual(
      result.coverSet.fallback.map((v) => v.width),
      [160, 320, 480, 640, 960, 1280]
    );

    // Aspect ratio 4:3 preserved on every variant
    for (const v of result.coverSet.webp) {
      assert.equal(v.height, Math.round((1050 / 1400) * v.width));
      assert.ok((v.bytes || 0) > 0);
    }

    // Rejects invalid / non-image buffers
    await assert.rejects(
      () => processAlbumCoverBuffer(Buffer.from('<svg><script>alert(1)</script></svg>'), 'bad'),
      /Formato de imagen no compatible|unsupported|Error/i
    );
  });

  it('confines cover disk writes/deletes strictly inside public/covers', async () => {
    const tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cancionero-cover-test-'));
    try {
      assert.equal(resolveSafeCoverDiskPath(tempRoot, 'public/covers/a/../../etc/passwd'), null);
      assert.equal(resolveSafeCoverDiskPath(tempRoot, 'public/covers/a/evil.svg'), null);

      const sampleB64 = Buffer.from('fake-webp-bytes').toString('base64');
      const res = await persistCoverFilesToDisk(
        tempRoot,
        [{ repoPath: 'public/covers/test-album/cover-11112222-320w.webp', base64Content: sampleB64 }],
        []
      );
      assert.deepStrictEqual(res.written, ['public/covers/test-album/cover-11112222-320w.webp']);

      const writtenFile = path.join(tempRoot, 'public', 'covers', 'test-album', 'cover-11112222-320w.webp');
      assert.equal(fs.existsSync(writtenFile), true);

      // Delete old file when replaced
      const res2 = await persistCoverFilesToDisk(
        tempRoot,
        [{ repoPath: 'public/covers/test-album/cover-33334444-320w.webp', base64Content: sampleB64 }],
        ['public/covers/test-album/cover-11112222-320w.webp']
      );
      assert.equal(fs.existsSync(writtenFile), false);
      assert.deepStrictEqual(res2.deleted, ['public/covers/test-album/cover-11112222-320w.webp']);
    } finally {
      await fs.promises.rm(tempRoot, { recursive: true, force: true });
    }
  });

  it('pushes binary base64 cover files alongside albums.json without UTF-8 re-encoding', async () => {
    const originalFetch = globalThis.fetch;
    const createdBlobs: Array<{ content: string; encoding: string }> = [];
    let committedTree: any[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/git/ref/heads/')) {
        return new Response(JSON.stringify({ object: { sha: 'basecommitsha' } }), { status: 200 });
      }
      if (url.includes('/git/commits/basecommitsha')) {
        return new Response(JSON.stringify({ tree: { sha: 'basetreesha' } }), { status: 200 });
      }
      if (url.endsWith('/git/blobs')) {
        const body = JSON.parse(String(init?.body || '{}'));
        createdBlobs.push(body);
        return new Response(JSON.stringify({ sha: `blobsha-${createdBlobs.length}` }), { status: 201 });
      }
      if (url.endsWith('/git/trees')) {
        const body = JSON.parse(String(init?.body || '{}'));
        committedTree = body.tree;
        return new Response(JSON.stringify({ sha: 'newtreesha' }), { status: 201 });
      }
      if (url.endsWith('/git/commits')) {
        return new Response(
          JSON.stringify({ sha: 'newcommitsha1234567', html_url: 'https://github.com/tonygb/cancionero/commit/newcommitsha1234567' }),
          { status: 201 }
        );
      }
      if (url.includes('/git/refs/heads/') && init?.method === 'PATCH') {
        return new Response(JSON.stringify({ object: { sha: 'newcommitsha1234567' } }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      const rawBinary = Buffer.from([0x52, 0x49, 0x46, 0x46, 0xff, 0xd8, 0x00, 0xfe]);
      const binaryBase64 = rawBinary.toString('base64');

      const pushRes = await GitHubSyncService.pushMetadataFiles(
        'feat(album): portada responsive',
        'ghp_test_token_123',
        { owner: 'tonygb', repo: 'cancionero', branch: 'main' },
        {
          albums: [{ id: 'test-album', title: 'Test Album', tracks: [] }],
          extraFiles: [
            {
              path: 'public/covers/test-album/cover-a1-320w.webp',
              content: binaryBase64,
              encoding: 'base64'
            }
          ],
          deletedPaths: ['public/covers/test-album/cover-old-320w.webp']
        }
      );

      assert.equal(pushRes.success, true);
      assert.ok(
        createdBlobs.some((b) => b.content === binaryBase64 && b.encoding === 'base64'),
        'Binary cover base64 must be transmitted intact without UTF-8 re-encoding'
      );
      assert.ok(
        committedTree.some((entry) => entry.path === 'public/covers/test-album/cover-old-320w.webp' && entry.sha === null),
        'Replaced cover file should be marked for deletion in the Git tree'
      );
      assert.ok(
        committedTree.some((entry) => entry.path === 'albums.json' && entry.sha),
        'albums.json must be committed atomically with cover files'
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
