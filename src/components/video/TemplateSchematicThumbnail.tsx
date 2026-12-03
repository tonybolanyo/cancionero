import React from 'react';
import { ASPECT_RATIO_PRESETS } from '../../lib/video/presets';
import { resolveTemplateLayers } from '../../lib/video/templateRegistry';
import { AspectRatioId, TemplateLayerType, VideoTemplateSpec } from '../../lib/video/types';

export interface TemplateSchematicThumbnailProps {
  template: VideoTemplateSpec;
  aspectRatio: AspectRatioId;
  accentColor?: string;
}

const LAYER_COLORS: Record<TemplateLayerType, string> = {
  cover: 'rgba(245, 158, 11, 0.45)',
  metadata: 'rgba(255, 255, 255, 0.25)',
  lyrics: 'rgba(255, 255, 255, 0.72)',
  chords: 'rgba(56, 189, 248, 0.45)',
  visualizer: 'rgba(52, 211, 153, 0.42)',
  waveform: 'rgba(245, 158, 11, 0.35)',
  progress: 'rgba(255, 255, 255, 0.35)'
};

export const TemplateSchematicThumbnail: React.FC<TemplateSchematicThumbnailProps> = ({
  template,
  aspectRatio,
  accentColor
}) => {
  const preset = ASPECT_RATIO_PRESETS[aspectRatio] || ASPECT_RATIO_PRESETS['16:9'];
  const layers = resolveTemplateLayers(template, aspectRatio);

  // Normalize viewBox inside a 96x64 bounding frame
  const maxBoxW = 88;
  const maxBoxH = 54;
  const ratio = preset.ratioWidth / preset.ratioHeight;
  let drawW = maxBoxW;
  let drawH = drawW / ratio;
  if (drawH > maxBoxH) {
    drawH = maxBoxH;
    drawW = drawH * ratio;
  }
  const offsetX = (96 - drawW) / 2;
  const offsetY = (64 - drawH) / 2;

  return (
    <svg
      viewBox="0 0 96 64"
      className="w-24 h-16 shrink-0 rounded-lg bg-zinc-950 border border-white/10"
      aria-hidden="true"
    >
      <rect
        x={offsetX}
        y={offsetY}
        width={drawW}
        height={drawH}
        rx={3}
        fill="#111216"
        stroke="rgba(255,255,255,0.16)"
        strokeWidth={0.8}
      />

      {layers.map((layer) => {
        const lx = offsetX + layer.frame.x * drawW;
        const ly = offsetY + layer.frame.y * drawH;
        const lw = Math.max(2, layer.frame.w * drawW);
        const lh = Math.max(1.5, layer.frame.h * drawH);

        if (layer.type === 'cover') {
          const isCircle =
            layer.config.shape === 'circle' || layer.config.shape === 'vinyl-disc';
          const size = Math.min(lw, lh);
          const cx = lx + lw / 2;
          const cy = ly + lh / 2;
          return isCircle ? (
            <circle
              key={layer.id}
              cx={cx}
              cy={cy}
              r={size / 2}
              fill={accentColor || LAYER_COLORS.cover}
              opacity={0.75}
            />
          ) : (
            <rect
              key={layer.id}
              x={cx - size / 2}
              y={cy - size / 2}
              width={size}
              height={size}
              rx={2}
              fill={accentColor || LAYER_COLORS.cover}
              opacity={0.75}
            />
          );
        }

        if (layer.type === 'lyrics') {
          return (
            <g key={layer.id}>
              <rect
                x={lx + lw * 0.15}
                y={ly + lh * 0.25}
                width={lw * 0.7}
                height={Math.max(1.8, lh * 0.14)}
                rx={1}
                fill="rgba(255,255,255,0.28)"
              />
              <rect
                x={lx + lw * 0.08}
                y={ly + lh * 0.46}
                width={lw * 0.84}
                height={Math.max(2.4, lh * 0.22)}
                rx={1.2}
                fill={LAYER_COLORS.lyrics}
              />
              <rect
                x={lx + lw * 0.18}
                y={ly + lh * 0.74}
                width={lw * 0.64}
                height={Math.max(1.8, lh * 0.14)}
                rx={1}
                fill="rgba(255,255,255,0.28)"
              />
            </g>
          );
        }

        return (
          <rect
            key={layer.id}
            x={lx}
            y={ly}
            width={lw}
            height={lh}
            rx={1.5}
            fill={LAYER_COLORS[layer.type]}
            opacity={0.85}
          />
        );
      })}
    </svg>
  );
};
