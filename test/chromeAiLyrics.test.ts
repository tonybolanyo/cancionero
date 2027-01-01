import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CHROME_AI_MODEL_LABEL,
  NativeLanguageModelAPI,
  checkChromeAiSupport,
  generateLyricsWithChromeAi,
  mergeStreamingChunk
} from '../src/services/chromeAiLyricsService';
import { LyricsGenerationService } from '../src/services/lyricsGenerationService';
import type { LyricsGenerationProgressInfo, LyricsGenerationRequest } from '../src/types/lyricsGeneration';

function makeRequest(overrides: Partial<LyricsGenerationRequest> = {}): LyricsGenerationRequest {
  return {
    engine: 'chrome_ai',
    description: 'Una despedida serena en una estación de tren lluviosa',
    language: 'es',
    mood: 'melancolico',
    genre: 'cancion_autor',
    structure: 'corta',
    rhymeScheme: 'ABAB',
    keySignature: 'Am',
    includeSuggestedChords: true,
    ...overrides
  };
}

describe('chromeAiLyricsService', () => {
  it('detects unsupported browsers when LanguageModel is absent', async () => {
    const support = await checkChromeAiSupport('es', null);
    assert.equal(support.supported, false);
    assert.equal(support.availability, 'unsupported');
    assert.equal(support.canUse, false);
    assert.match(support.message, /LanguageModel/i);
  });

  it('maps Chrome availability states accurately', async () => {
    const makeApi = (state: 'available' | 'downloadable' | 'downloading' | 'unavailable'): NativeLanguageModelAPI => ({
      availability: async () => state,
      create: async () => {
        throw new Error('should not be called');
      }
    });

    const available = await checkChromeAiSupport('es', makeApi('available'));
    assert.equal(available.supported, true);
    assert.equal(available.availability, 'available');
    assert.equal(available.canUse, true);

    const downloadable = await checkChromeAiSupport('es', makeApi('downloadable'));
    assert.equal(downloadable.availability, 'downloadable');
    assert.equal(downloadable.canUse, true);
    assert.equal(downloadable.requiresUserActivation, true);

    const downloading = await checkChromeAiSupport('es', makeApi('downloading'));
    assert.equal(downloading.availability, 'downloading');
    assert.equal(downloading.canUse, true);

    const unavailable = await checkChromeAiSupport('es', makeApi('unavailable'));
    assert.equal(unavailable.availability, 'unavailable');
    assert.equal(unavailable.canUse, false);
  });

  it('handles iframe permissions policy SecurityError cleanly', async () => {
    const err = new Error('Disallowed by permissions policy');
    err.name = 'SecurityError';
    const api: NativeLanguageModelAPI = {
      availability: async () => {
        throw err;
      },
      create: async () => {
        throw err;
      }
    };

    const support = await checkChromeAiSupport('es', api);
    assert.equal(support.canUse, false);
    assert.equal(support.availability, 'unavailable');
    assert.match(support.message, /iframe|pestaña/i);
  });

  it('merges both incremental delta chunks and legacy cumulative chunks', () => {
    // Incremental delta chunks (Chrome 138+/148+)
    let acc = '';
    acc = mergeStreamingChunk(acc, '## Estrofa 1\n');
    acc = mergeStreamingChunk(acc, '[Am] Llueve sobre ');
    acc = mergeStreamingChunk(acc, 'el andén.');
    assert.equal(acc, '## Estrofa 1\n[Am] Llueve sobre el andén.');

    // Cumulative chunks
    let cum = '';
    cum = mergeStreamingChunk(cum, '## Estrofa 1');
    cum = mergeStreamingChunk(cum, '## Estrofa 1\n[Am] Llueve');
    cum = mergeStreamingChunk(cum, '## Estrofa 1\n[Am] Llueve aquí');
    assert.equal(cum, '## Estrofa 1\n[Am] Llueve aquí');
  });

  it('streams lyrics, reports download progress, sanitizes output, and destroys session', async () => {
    let destroyed = false;
    let capturedCreateOptions: Record<string, unknown> | null = null;
    const progressEvents: LyricsGenerationProgressInfo[] = [];

    const mockApi: NativeLanguageModelAPI = {
      availability: async () => 'downloadable',
      create: async (options) => {
        capturedCreateOptions = options as unknown as Record<string, unknown>;
        if (options?.monitor) {
          options.monitor({
            addEventListener: (_type, listener) => {
              listener({ loaded: 0.5, total: 1 });
              listener({ loaded: 1, total: 1 });
            }
          });
        }
        return {
          prompt: async () => '',
          promptStreaming: () =>
            new ReadableStream<string>({
              start(controller) {
                controller.enqueue('Claro, aquí tienes la letra:\n\n');
                controller.enqueue('## Estrofa 1\n[Am] Llueve en la estación\n');
                controller.enqueue('## Estribillo\n[F] Partir sin mirar atrás');
                controller.close();
              }
            }),
          destroy: () => {
            destroyed = true;
          }
        };
      }
    };

    const result = await generateLyricsWithChromeAi(
      makeRequest(),
      (info) => progressEvents.push(info),
      undefined,
      mockApi
    );

    assert.equal(result.engine, 'chrome_ai');
    assert.equal(result.model, CHROME_AI_MODEL_LABEL);
    assert.equal(result.lyrics, '## Estrofa 1\n[Am] Llueve en la estación\n## Estribillo\n[F] Partir sin mirar atrás');
    assert.ok(result.suggestedTitle && result.suggestedTitle.length > 0);
    assert.equal(destroyed, true);
    assert.ok(capturedCreateOptions);
    assert.ok(progressEvents.some((e) => e.phase === 'downloading-model' && e.progress === 50));
    assert.ok(progressEvents.some((e) => e.phase === 'generating' && e.partialText));
  });

  it('destroys session and rejects cleanly on empty output', async () => {
    let destroyed = false;
    const mockApi: NativeLanguageModelAPI = {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => '   ',
        destroy: () => {
          destroyed = true;
        }
      })
    };

    await assert.rejects(
      () => generateLyricsWithChromeAi(makeRequest(), undefined, undefined, mockApi),
      /respuesta vacía/i
    );
    assert.equal(destroyed, true);
  });

  it('routes chrome_ai engine through LyricsGenerationService', async () => {
    const scope = globalThis as unknown as { LanguageModel?: NativeLanguageModelAPI };
    const previous = scope.LanguageModel;
    scope.LanguageModel = {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => '## Estrofa 1\n[Am] Bajo la lluvia gris',
        destroy: () => {}
      })
    };

    try {
      const result = await LyricsGenerationService.generate(makeRequest());
      assert.equal(result.engine, 'chrome_ai');
      assert.equal(result.model, CHROME_AI_MODEL_LABEL);
      assert.equal(result.lyrics, '## Estrofa 1\n[Am] Bajo la lluvia gris');
    } finally {
      if (previous === undefined) {
        delete scope.LanguageModel;
      } else {
        scope.LanguageModel = previous;
      }
    }
  });
});
