import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execSync } from 'child_process';
import {
  analyzeCommitsList,
  analyzeGitRepository,
  classifyCommitBump,
  computeNextVersion,
  isNonCodeFile
} from '../scripts/version-analyzer.mjs';
import { generateVersionFile } from '../scripts/generate-version.js';

describe('File-aware semantic versioning', () => {
  it('identifies sitemaps, songs, covers, audio, media, and docs as non-code files', () => {
    const nonCodeSamples = [
      'sitemap.xml',
      'public/sitemap.xml',
      'public/cancionero/sitemap-songs.xml',
      'sitemap_index.xml',
      'robots.txt',
      'public/robots.txt',
      'songs/mi-cancion.md',
      'songs/erase-una-vez.md',
      'catalog.json',
      'public/catalog.json',
      'albums.json',
      'public/albums.json',
      'setlists.json',
      'public/setlists.json',
      'public/covers/el-lugar-al-que-volver/cover-320w.webp',
      'covers/portada.png',
      'public/assets/aistudio/screenshot.jpg',
      'public/icon.svg',
      'audio/maqueta.mp3',
      'public/audio/toma-1.wav',
      'pistas/directo.ogg',
      'grabacion.m4a',
      'master.flac',
      'letra-sincronizada.lrc',
      'video/visualizer.mp4',
      'docs/CHANGELOG_MANAGEMENT.md',
      'README.md',
      'CHANGELOG.md',
      'src/config/version.ts'
    ];

    for (const filePath of nonCodeSamples) {
      assert.equal(
        isNonCodeFile(filePath),
        true,
        `Expected "${filePath}" to be classified as non-code`
      );
    }
  });

  it('identifies source, build, server, workflow, and test files as code files', () => {
    const codeSamples = [
      'src/App.tsx',
      'src/pages/SongEditorPage.tsx',
      'src/services/githubSyncService.ts',
      'src/data/initialSongs.ts',
      'src/index.css',
      'server.ts',
      'scripts/generate-version.js',
      'package.json',
      'vite.config.ts',
      'index.html',
      '.github/workflows/release.yml',
      'test/versioning.test.ts'
    ];

    for (const filePath of codeSamples) {
      assert.equal(
        isNonCodeFile(filePath),
        false,
        `Expected "${filePath}" to be classified as code`
      );
    }
  });

  it('caps non-code commits (songs, covers, sitemap, audio) to patch even with feat: or BREAKING CHANGE', () => {
    const songFeat = classifyCommitBump({
      message: 'feat: actualizar canción "Imagina"',
      files: ['songs/imagina.md', 'catalog.json']
    });
    assert.equal(songFeat.bump, 'patch');

    const coverBreaking = classifyCommitBump({
      message: 'feat(album)!: nueva portada\n\nBREAKING CHANGE: cambia formato',
      files: ['public/covers/mi-album/cover-640w.webp', 'albums.json']
    });
    assert.equal(coverBreaking.bump, 'patch');

    const sitemapCommit = classifyCommitBump({
      message: 'feat(seo): regenerar sitemap',
      files: ['public/sitemap.xml', 'public/robots.txt']
    });
    assert.equal(sitemapCommit.bump, 'patch');

    const audioCommit = classifyCommitBump({
      message: 'feat(audio): añadir pista de audio y lrc',
      files: ['public/audio/tema.mp3', 'songs/tema.lrc', 'songs/tema.md']
    });
    assert.equal(audioCommit.bump, 'patch');

    const choreSongCommit = classifyCommitBump({
      message: 'chore: add song erase una vez el mañana',
      files: ['songs/erase-una-vez.md', 'catalog.json']
    });
    assert.equal(choreSongCommit.bump, 'patch');

    const songWithGeneratedVersion = classifyCommitBump({
      message: 'feat: actualizar canción',
      files: ['songs/tema.md', 'src/config/version.ts']
    });
    assert.equal(songWithGeneratedVersion.bump, 'patch');
  });

  it('preserves full semver bumps when commits include code changes', () => {
    assert.equal(
      classifyCommitBump({
        message: 'feat(ui): agregar nuevo visualizador',
        files: ['src/components/VideoVisualizerModal.tsx']
      }).bump,
      'minor'
    );

    assert.equal(
      classifyCommitBump({
        message: 'feat!: cambiar contrato de API',
        files: ['server.ts']
      }).bump,
      'major'
    );

    assert.equal(
      classifyCommitBump({
        message: 'fix(parser): corregir lectura de acordes',
        files: ['src/utils/chordParser.ts']
      }).bump,
      'patch'
    );

    assert.equal(
      classifyCommitBump({
        message: 'refactor: limpiar utilidades',
        files: ['src/utils/helpers.ts']
      }).bump,
      'none'
    );

    assert.equal(
      classifyCommitBump({
        message: 'chore: release v2.12.0',
        files: ['package.json', 'CHANGELOG.md']
      }).bump,
      'none'
    );
  });

  it('computes batch version bumps and avoids existing tag collisions', () => {
    const nonCodeBatch = analyzeCommitsList([
      { message: 'feat: actualizar canción 1', files: ['songs/uno.md', 'catalog.json'] },
      { message: 'feat(album)!: nueva portada', files: ['public/covers/a/c.webp', 'albums.json'] },
      { message: 'chore: actualizar sitemap', files: ['public/sitemap.xml'] }
    ]);
    assert.equal(nonCodeBatch.bump, 'patch');
    assert.deepStrictEqual(
      computeNextVersion({
        baseVersion: '2.12.0',
        bump: nonCodeBatch.bump,
        existingVersions: ['2.12.0']
      }),
      { version: '2.12.1', tag: 'v2.12.1', shouldRelease: true }
    );

    const mixedBatch = analyzeCommitsList([
      { message: 'feat: actualizar canción 1', files: ['songs/uno.md'] },
      { message: 'feat(player): agregar ecualizador', files: ['src/components/Equalizer.tsx'] }
    ]);
    assert.equal(mixedBatch.bump, 'minor');
    assert.deepStrictEqual(
      computeNextVersion({
        baseVersion: '2.12.0',
        bump: mixedBatch.bump,
        existingVersions: ['2.12.0']
      }),
      { version: '2.13.0', tag: 'v2.13.0', shouldRelease: true }
    );

    // Collision avoidance
    assert.deepStrictEqual(
      computeNextVersion({
        baseVersion: '2.12.0',
        bump: 'patch',
        existingVersions: ['2.12.0', '2.12.1', '2.12.2']
      }),
      { version: '2.12.3', tag: 'v2.12.3', shouldRelease: true }
    );
  });

  it('analyzes real git commits and generates version.ts without over-versioning non-code commits', async () => {
    const tempRepo = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cancionero-ver-'));
    const run = (cmd: string) =>
      execSync(cmd, { cwd: tempRepo, stdio: ['pipe', 'pipe', 'ignore'] });

    try {
      run('git init');
      run('git config user.email "test@example.com"');
      run('git config user.name "Test User"');

      await fs.promises.writeFile(
        path.join(tempRepo, 'package.json'),
        JSON.stringify({ name: 'test-app', version: '2.12.0' }, null, 2)
      );
      await fs.promises.mkdir(path.join(tempRepo, 'src'), { recursive: true });
      await fs.promises.writeFile(path.join(tempRepo, 'src/App.tsx'), 'export const App = () => null;\n');
      run('git add .');
      run('git commit -m "chore: initial commit"');
      run('git tag v2.12.0');

      // 1. Add non-code files (song with accent + cover + audio + sitemap) using feat! message
      await fs.promises.mkdir(path.join(tempRepo, 'songs'), { recursive: true });
      await fs.promises.mkdir(path.join(tempRepo, 'public/covers/album'), { recursive: true });
      await fs.promises.mkdir(path.join(tempRepo, 'public/audio'), { recursive: true });
      await fs.promises.writeFile(path.join(tempRepo, 'songs/mañana.md'), '---\ntitle: Mañana\n---\n');
      await fs.promises.writeFile(path.join(tempRepo, 'catalog.json'), '[]\n');
      await fs.promises.writeFile(path.join(tempRepo, 'public/covers/album/portada.webp'), 'img');
      await fs.promises.writeFile(path.join(tempRepo, 'public/audio/pista.mp3'), 'mp3');
      await fs.promises.writeFile(path.join(tempRepo, 'public/sitemap.xml'), '<urlset/>');
      run('git add .');
      run('git commit -m "feat!: actualizar canción Mañana, portada, audio y sitemap"');

      const nonCodeResult = analyzeGitRepository(tempRepo);
      assert.equal(nonCodeResult.bump, 'patch');
      assert.equal(nonCodeResult.version, '2.12.1');
      assert.equal(nonCodeResult.shouldRelease, true);

      const generatedNonCode = generateVersionFile(tempRepo);
      assert.equal(generatedNonCode.version, '2.12.1');

      // 2. Add a real code feature commit -> should bump minor to 2.13.0
      await fs.promises.writeFile(path.join(tempRepo, 'src/NewFeature.tsx'), 'export const x = 1;\n');
      run('git add src/NewFeature.tsx');
      run('git commit -m "feat(ui): agregar nueva característica"');

      const codeFeatureResult = analyzeGitRepository(tempRepo);
      assert.equal(codeFeatureResult.bump, 'minor');
      assert.equal(codeFeatureResult.version, '2.13.0');
      assert.equal(codeFeatureResult.shouldRelease, true);
    } finally {
      await fs.promises.rm(tempRepo, { recursive: true, force: true });
    }
  });
});
