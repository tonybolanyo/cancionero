import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { formatFileSize, RESOLUTION_PRESETS, VideoResolution } from '../src/components/SongVideoVisualizerModal';
import {
  ASPECT_RATIO_LIST,
  getVideoDimensions
} from '../src/lib/video/presets';
import {
  resolveTemplateLayers,
  validateTemplateSpec
} from '../src/lib/video/templateRegistry';
import {
  computeChordFrameState,
  computeLyricFrameState,
  deriveChordTimeline,
  deriveTimelineLyrics
} from '../src/lib/video/timelineEngine';
import { buildFallbackWaveformPeaks } from '../src/lib/video/waveformExtractor';

describe('Video Visualizer & Multi-Format Studio', () => {
  describe('formatFileSize', () => {
    it('should format 0 and negative bytes gracefully', () => {
      assert.equal(formatFileSize(0), '0 KB');
      assert.equal(formatFileSize(-100), '0 KB');
    });

    it('should format kilobyte sizes accurately', () => {
      assert.equal(formatFileSize(1024), '1 KB');
      assert.equal(formatFileSize(512 * 1024), '512 KB');
      assert.equal(formatFileSize(850 * 1024), '850 KB');
    });

    it('should format megabyte sizes with decimal precision', () => {
      assert.equal(formatFileSize(1024 * 1024), '1.0 MB');
      assert.equal(formatFileSize(1.5 * 1024 * 1024), '1.5 MB');
      assert.equal(formatFileSize(15.75 * 1024 * 1024), '15.8 MB');
    });
  });

  describe('RESOLUTION_PRESETS', () => {
    const resolutions: VideoResolution[] = ['1080p', '720p', '360p'];

    it('should provide standard 16:9 aspect ratios for all presets', () => {
      resolutions.forEach(res => {
        const preset = RESOLUTION_PRESETS[res];
        assert.ok(preset, `Preset ${res} should exist`);
        const ratio = preset.width / preset.height;
        assert.ok(Math.abs(ratio - (16 / 9)) < 0.01, `Preset ${res} should have 16:9 ratio`);
      });
    });

    it('should have exact pixel dimensions for YouTube presets', () => {
      assert.equal(RESOLUTION_PRESETS['1080p'].width, 1920);
      assert.equal(RESOLUTION_PRESETS['1080p'].height, 1080);
      assert.equal(RESOLUTION_PRESETS['720p'].width, 1280);
      assert.equal(RESOLUTION_PRESETS['720p'].height, 720);
      assert.equal(RESOLUTION_PRESETS['360p'].width, 640);
      assert.equal(RESOLUTION_PRESETS['360p'].height, 360);
    });

    it('should configure descending bitrates for smaller resolutions', () => {
      assert.ok(RESOLUTION_PRESETS['1080p'].bitrate > RESOLUTION_PRESETS['720p'].bitrate);
      assert.ok(RESOLUTION_PRESETS['720p'].bitrate > RESOLUTION_PRESETS['360p'].bitrate);
    });
  });

  describe('Multi-aspect dimensions', () => {
    it('supports 16:9, 16:10, 4:3, 1:1, 4:5 and 9:16 accurately', () => {
      const ids = ASPECT_RATIO_LIST.map((a) => a.id);
      assert.deepEqual(ids, ['16:9', '16:10', '4:3', '1:1', '4:5', '9:16']);

      assert.deepEqual(
        { w: getVideoDimensions('16:10', '1080p').width, h: getVideoDimensions('16:10', '1080p').height },
        { w: 1920, h: 1200 }
      );
      assert.deepEqual(
        { w: getVideoDimensions('4:3', '1080p').width, h: getVideoDimensions('4:3', '1080p').height },
        { w: 1440, h: 1080 }
      );
      assert.deepEqual(
        { w: getVideoDimensions('1:1', '1080p').width, h: getVideoDimensions('1:1', '1080p').height },
        { w: 1080, h: 1080 }
      );
      assert.deepEqual(
        { w: getVideoDimensions('4:5', '1080p').width, h: getVideoDimensions('4:5', '1080p').height },
        { w: 1080, h: 1350 }
      );
      assert.deepEqual(
        { w: getVideoDimensions('9:16', '1080p').width, h: getVideoDimensions('9:16', '1080p').height },
        { w: 1080, h: 1920 }
      );
    });
  });

  describe('JSON Template Specification & Built-in Files', () => {
    it('validates every *.json template file and resolves layers for landscape, square, and portrait', () => {
      const templatesDir = path.resolve(process.cwd(), 'src/lib/video/templates');
      const files = fs.readdirSync(templatesDir).filter((f) => f.endsWith('.json'));
      assert.ok(files.length >= 6, 'Expected at least 6 built-in JSON templates');

      for (const file of files) {
        const raw = JSON.parse(fs.readFileSync(path.join(templatesDir, file), 'utf-8'));
        const res = validateTemplateSpec(raw);
        assert.equal(res.valid, true, `Template ${file} failed validation: ${res.errors.join(', ')}`);
        assert.ok(res.template);

        for (const ratio of ['16:9', '1:1', '9:16'] as const) {
          const layers = resolveTemplateLayers(res.template, ratio);
          assert.ok(layers.length > 0, `Template ${file} should resolve layers for ${ratio}`);
          for (const layer of layers) {
            assert.ok(layer.frame.x >= 0 && layer.frame.x <= 1);
            assert.ok(layer.frame.y >= 0 && layer.frame.y <= 1);
            assert.ok(layer.frame.w > 0 && layer.frame.w <= 1);
            assert.ok(layer.frame.h > 0 && layer.frame.h <= 1);
          }
        }
      }
    });
  });

  describe('Karaoke, Chord Timeline & Waveform Engine', () => {
    it('computes continuous karaoke lineProgress between LRC lines', () => {
      const lines = deriveTimelineLyrics({
        id: 'test-karaoke',
        title: 'Test',
        lyrics: '',
        lrc: '[00:02.00] Primer verso\n[00:06.00] Segundo verso',
        duration: '01:00'
      });
      const mid = computeLyricFrameState(lines, 4.0, 60);
      assert.equal(mid.active?.text, 'Primer verso');
      assert.equal(mid.next?.text, 'Segundo verso');
      assert.ok(Math.abs(mid.lineProgress - 0.5) < 0.01);
    });

    it('derives play-along chords from lyrics or audioAnalysis and tracks next chord', () => {
      const song = {
        lyrics: '[Am] En la noche [G] clara\n[F] Canto este [E7] verso',
        lrc: '[00:00.00] [Am] En la noche [G] clara\n[00:08.00] [F] Canto este [E7] verso',
        duration: '00:20'
      };
      const synced = deriveTimelineLyrics({ id: 'c-test', title: 'C', ...song });
      const timeline = deriveChordTimeline(song, synced, 20);
      assert.ok(timeline.length >= 4);

      const frame = computeChordFrameState(timeline, 1.0);
      assert.equal(frame.current?.chord, 'Am');
      assert.equal(frame.next?.chord, 'G');
    });

    it('builds bounded deterministic waveform peaks for fallback audio', () => {
      const peaks = buildFallbackWaveformPeaks(120, 'Versos perdidos');
      assert.equal(peaks.length, 120);
      assert.ok(peaks.every((p) => p >= 0.08 && p <= 1));
    });
  });
});
