import React, { useState, useEffect } from 'react';
import { Album } from '../types/album';
import { resolveAppUrl } from '../utils/appUrl';
import {
  buildAlbumCoverSrcSet,
  getSessionCoverPreview,
  isSafeAlbumCoverSrc
} from '../utils/albumCover';
import { GitHubSyncService } from '../services/githubSyncService';

export interface ResponsiveAlbumCoverProps {
  album: Pick<Album, 'id' | 'title' | 'coverImage' | 'coverSrcSet'>;
  sizes: string;
  alt?: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  decoding?: 'async' | 'sync' | 'auto';
  fetchPriority?: 'high' | 'low' | 'auto';
  previewOverrideUrl?: string;
}

function buildRawGitHubCoverUrl(publicPath: string): string {
  const config = GitHubSyncService.getRemoteConfig();
  const clean = publicPath.replace(/^\/+/, '');
  return `https://raw.githubusercontent.com/${config.owner}/${config.repo}/${encodeURIComponent(config.branch)}/public/${clean}`;
}

export const ResponsiveAlbumCover: React.FC<ResponsiveAlbumCoverProps> = ({
  album,
  sizes,
  alt,
  className = 'w-full h-full object-cover',
  loading = 'lazy',
  decoding = 'async',
  fetchPriority = 'auto',
  previewOverrideUrl
}) => {
  const [sourceStage, setSourceStage] = useState<'local' | 'raw_github' | 'failed'>('local');

  useEffect(() => {
    setSourceStage('local');
  }, [album.id, album.coverImage, album.coverSrcSet?.fallbackPath, previewOverrideUrl]);

  const resolvedAlt = alt || `Portada de ${album.title}`;

  if (previewOverrideUrl && isSafeAlbumCoverSrc(previewOverrideUrl)) {
    return (
      <img
        src={previewOverrideUrl}
        alt={resolvedAlt}
        className={className}
        loading={loading}
        decoding={decoding}
      />
    );
  }

  const coverSet = album.coverSrcSet;
  const hasResponsiveVariants =
    coverSet &&
    ((Array.isArray(coverSet.webp) && coverSet.webp.length > 0) ||
      (Array.isArray(coverSet.fallback) && coverSet.fallback.length > 0));

  if (hasResponsiveVariants && coverSet && sourceStage !== 'failed') {
    const resolveVariantUrl = (publicPath: string): string => {
      const sessionCached = getSessionCoverPreview(publicPath);
      if (sessionCached) return sessionCached;
      if (sourceStage === 'raw_github') {
        return buildRawGitHubCoverUrl(publicPath);
      }
      return resolveAppUrl(publicPath);
    };

    const webpSrcSet = buildAlbumCoverSrcSet(coverSet.webp, resolveVariantUrl);
    const fallbackSrcSet = buildAlbumCoverSrcSet(coverSet.fallback, resolveVariantUrl);
    const primaryFallbackPath =
      coverSet.fallbackPath ||
      coverSet.fallback?.[0]?.path ||
      coverSet.webp?.[0]?.path ||
      '';
    const fallbackSrc = primaryFallbackPath ? resolveVariantUrl(primaryFallbackPath) : '';

    if (fallbackSrc && isSafeAlbumCoverSrc(fallbackSrc)) {
      return (
        <picture className="block w-full h-full">
          {webpSrcSet && (
            <source type="image/webp" srcSet={webpSrcSet} sizes={sizes} />
          )}
          <img
            src={fallbackSrc}
            srcSet={fallbackSrcSet || undefined}
            sizes={fallbackSrcSet ? sizes : undefined}
            width={coverSet.width}
            height={coverSet.height}
            alt={resolvedAlt}
            loading={loading}
            decoding={decoding}
            fetchPriority={fetchPriority}
            className={className}
            onError={() => {
              if (sourceStage === 'local') {
                setSourceStage('raw_github');
              } else {
                setSourceStage('failed');
              }
            }}
          />
        </picture>
      );
    }
  }

  if (album.coverImage && isSafeAlbumCoverSrc(album.coverImage)) {
    const rawPath = album.coverImage.trim();
    const isExternal = /^https?:\/\//i.test(rawPath);
    const sessionCached = !isExternal ? getSessionCoverPreview(rawPath) : undefined;
    const resolvedSrc =
      sessionCached ||
      (sourceStage === 'raw_github' && !isExternal && rawPath.startsWith('covers/')
        ? buildRawGitHubCoverUrl(rawPath)
        : resolveAppUrl(rawPath));

    if (!resolvedSrc) {
      return null;
    }

    return (
      <img
        src={resolvedSrc}
        alt={resolvedAlt}
        loading={loading}
        decoding={decoding}
        fetchPriority={fetchPriority}
        className={className}
        referrerPolicy={isExternal ? 'no-referrer' : undefined}
        onError={() => {
          if (!isExternal && sourceStage === 'local' && rawPath.startsWith('covers/')) {
            setSourceStage('raw_github');
          }
        }}
      />
    );
  }

  return null;
};
