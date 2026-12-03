import { getOrientationForAspect } from './presets';
import {
  AspectRatioId,
  NormalizedRect,
  TemplateLayerType,
  TextAlignment,
  VerticalAlignment,
  VideoTemplateLayer,
  VideoTemplateSpec
} from './types';

const CUSTOM_TEMPLATES_STORAGE_KEY = 'cancionero_custom_video_templates_v1';

const VALID_LAYER_TYPES = new Set<TemplateLayerType>([
  'cover',
  'metadata',
  'lyrics',
  'chords',
  'visualizer',
  'waveform',
  'progress'
]);

const builtInModules: Record<string, unknown> =
  typeof (import.meta as unknown as { glob?: unknown }).glob === 'function'
    ? import.meta.glob('./templates/*.json', { eager: true })
    : {};

function extractModuleJson(mod: unknown): unknown {
  if (mod && typeof mod === 'object' && 'default' in mod) {
    return (mod as { default: unknown }).default;
  }
  return mod;
}

export interface TemplateValidationResult {
  valid: boolean;
  template: VideoTemplateSpec | null;
  errors: string[];
}

export function validateTemplateSpec(raw: unknown): TemplateValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, template: null, errors: ['El archivo JSON debe ser un objeto válido.'] };
  }

  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) {
    errors.push('Falta el campo obligatorio "id" (cadena no vacía).');
  }
  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    errors.push('Falta el campo obligatorio "name" (nombre visible de la plantilla).');
  }
  if (!Array.isArray(obj.layers) || obj.layers.length === 0) {
    errors.push('La plantilla debe incluir un array "layers" con al menos una capa.');
  } else {
    obj.layers.forEach((layer, idx) => {
      if (!layer || typeof layer !== 'object') {
        errors.push(`La capa #${idx + 1} no es un objeto válido.`);
        return;
      }
      const l = layer as Record<string, unknown>;
      if (!VALID_LAYER_TYPES.has(l.type as TemplateLayerType)) {
        errors.push(`La capa #${idx + 1} tiene un tipo inválido: "${String(l.type)}".`);
      }
      const f = l.frame as Record<string, unknown> | undefined;
      if (
        !f ||
        typeof f.x !== 'number' ||
        typeof f.y !== 'number' ||
        typeof f.w !== 'number' ||
        typeof f.h !== 'number'
      ) {
        errors.push(`La capa "${String(l.id || idx + 1)}" requiere "frame": { x, y, w, h } numérico (0..1).`);
      }
    });
  }

  if (errors.length > 0) {
    return { valid: false, template: null, errors };
  }

  const normalized: VideoTemplateSpec = {
    $schema: 'cancionero-video-template/v1',
    id: String(obj.id).trim(),
    name: String(obj.name).trim(),
    description: typeof obj.description === 'string' ? obj.description : 'Plantilla personalizada',
    version: typeof obj.version === 'string' ? obj.version : '1.0.0',
    author: typeof obj.author === 'string' ? obj.author : undefined,
    supportedAspects: Array.isArray(obj.supportedAspects)
      ? (obj.supportedAspects as AspectRatioId[])
      : ['16:9', '16:10', '4:3', '1:1', '4:5', '9:16'],
    defaults: (obj.defaults as VideoTemplateSpec['defaults']) || {},
    background: (obj.background as VideoTemplateSpec['background']) || {},
    layers: (obj.layers as VideoTemplateLayer[]).map((layer, index) => ({
      ...layer,
      id: layer.id || `${layer.type}-${index}`,
      zIndex: typeof layer.zIndex === 'number' ? layer.zIndex : index + 1
    }))
  };

  return { valid: true, template: normalized, errors: [] };
}

export function getBuiltInVideoTemplates(): VideoTemplateSpec[] {
  const entries = Object.entries(builtInModules).sort(([a], [b]) => a.localeCompare(b));
  const templates: VideoTemplateSpec[] = [];

  for (const [, mod] of entries) {
    const raw = extractModuleJson(mod);
    const res = validateTemplateSpec(raw);
    if (res.valid && res.template) {
      templates.push(res.template);
    }
  }

  if (templates.length === 0) {
    const fallbackRes = validateTemplateSpec(JSON.parse(createStarterTemplateJson('editorial-clasico')));
    if (fallbackRes.valid && fallbackRes.template) {
      templates.push(fallbackRes.template);
    }
  }

  return templates;
}

export function loadCustomVideoTemplates(): VideoTemplateSpec[] {
  try {
    const raw = localStorage.getItem(CUSTOM_TEMPLATES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validTemplates: VideoTemplateSpec[] = [];
    for (const item of parsed) {
      const check = validateTemplateSpec(item);
      if (check.valid && check.template) {
        validTemplates.push(check.template);
      }
    }
    return validTemplates;
  } catch {
    return [];
  }
}

export function saveCustomVideoTemplate(template: VideoTemplateSpec): VideoTemplateSpec[] {
  const existing = loadCustomVideoTemplates().filter((t) => t.id !== template.id);
  const next = [...existing, template];
  try {
    localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function deleteCustomVideoTemplate(templateId: string): VideoTemplateSpec[] {
  const next = loadCustomVideoTemplates().filter((t) => t.id !== templateId);
  try {
    localStorage.setItem(CUSTOM_TEMPLATES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function getAllVideoTemplates(): VideoTemplateSpec[] {
  const builtIn = getBuiltInVideoTemplates();
  const custom = loadCustomVideoTemplates();
  const byId = new Map<string, VideoTemplateSpec>();
  for (const t of builtIn) byId.set(t.id, t);
  for (const t of custom) byId.set(t.id, t);
  return Array.from(byId.values());
}

export interface ResolvedTemplateLayer {
  id: string;
  type: TemplateLayerType;
  zIndex: number;
  frame: NormalizedRect;
  align: TextAlignment;
  valign: VerticalAlignment;
  visibleIf?: VideoTemplateLayer['visibleIf'];
  config: Record<string, unknown>;
}

/**
 * Resolves a template's layers for the selected aspect ratio, applying exact
 * aspectOverrides first, then orientation overrides ('portrait' | 'square' | 'landscape').
 */
export function resolveTemplateLayers(
  template: VideoTemplateSpec,
  aspectRatio: AspectRatioId
): ResolvedTemplateLayer[] {
  const orientation = getOrientationForAspect(aspectRatio);
  const resolved: ResolvedTemplateLayer[] = [];

  for (const layer of template.layers) {
    const exactOverride = layer.aspectOverrides?.[aspectRatio];
    const orientationOverride = layer.aspectOverrides?.[orientation];
    const override = {
      ...(orientationOverride || {}),
      ...(exactOverride || {})
    };

    if (override.hidden) continue;

    const frame: NormalizedRect = {
      x: typeof override.x === 'number' ? override.x : layer.frame.x,
      y: typeof override.y === 'number' ? override.y : layer.frame.y,
      w: typeof override.w === 'number' ? override.w : layer.frame.w,
      h: typeof override.h === 'number' ? override.h : layer.frame.h
    };

    resolved.push({
      id: layer.id,
      type: layer.type,
      zIndex: layer.zIndex,
      frame,
      align: override.align || layer.align || 'center',
      valign: override.valign || layer.valign || 'middle',
      visibleIf: layer.visibleIf,
      config: {
        ...(layer.config || {}),
        ...(override.config || {})
      }
    });
  }

  return resolved.sort((a, b) => a.zIndex - b.zIndex);
}

export function createStarterTemplateJson(templateId = 'mi-plantilla-personalizada'): string {
  const starter: VideoTemplateSpec = {
    $schema: 'cancionero-video-template/v1',
    id: templateId,
    name: 'Mi Plantilla Personalizada',
    description: 'Plantilla base editable en JSON con portada, karaoke, acordes y forma de onda.',
    version: '1.0.0',
    supportedAspects: ['16:9', '16:10', '4:3', '1:1', '4:5', '9:16'],
    defaults: {
      themeId: 'warm-amber',
      effect: 'spectrum-bars',
      fontStyle: 'serif',
      align: 'center',
      coverShape: 'rounded'
    },
    background: {
      mode: 'theme-or-cover-blur',
      coverBlurPx: 48,
      scrimOpacity: 0.68,
      particles: true,
      vignette: true
    },
    layers: [
      {
        id: 'cover',
        type: 'cover',
        zIndex: 2,
        frame: { x: 0.06, y: 0.12, w: 0.22, h: 0.39 },
        config: { shape: 'rounded', radius: 16, shadow: true },
        aspectOverrides: {
          portrait: { x: 0.26, y: 0.12, w: 0.48, h: 0.24 }
        }
      },
      {
        id: 'metadata',
        type: 'metadata',
        zIndex: 3,
        frame: { x: 0.31, y: 0.12, w: 0.63, h: 0.15 },
        align: 'left',
        aspectOverrides: {
          portrait: { x: 0.08, y: 0.38, w: 0.84, h: 0.10, align: 'center' }
        }
      },
      {
        id: 'lyrics',
        type: 'lyrics',
        zIndex: 4,
        frame: { x: 0.31, y: 0.30, w: 0.63, h: 0.34 },
        align: 'center',
        aspectOverrides: {
          portrait: { x: 0.08, y: 0.50, w: 0.84, h: 0.22 }
        }
      },
      {
        id: 'chords',
        type: 'chords',
        zIndex: 5,
        frame: { x: 0.06, y: 0.54, w: 0.22, h: 0.27 },
        aspectOverrides: {
          portrait: { x: 0.08, y: 0.73, w: 0.38, h: 0.12 }
        }
      },
      {
        id: 'visualizer',
        type: 'visualizer',
        zIndex: 3,
        frame: { x: 0.31, y: 0.66, w: 0.63, h: 0.15 },
        aspectOverrides: {
          portrait: { x: 0.48, y: 0.73, w: 0.44, h: 0.12 }
        }
      },
      {
        id: 'waveform',
        type: 'waveform',
        zIndex: 4,
        frame: { x: 0.06, y: 0.84, w: 0.88, h: 0.065 }
      },
      {
        id: 'progress',
        type: 'progress',
        zIndex: 6,
        frame: { x: 0.06, y: 0.92, w: 0.88, h: 0.05 }
      }
    ]
  };
  return JSON.stringify(starter, null, 2);
}
