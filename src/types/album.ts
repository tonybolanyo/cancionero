export interface AlbumTrack {
  id?: string;
  songId?: string; // ID of the Song in the catalog (if linked)
  title: string;
  order: number;
  duration?: string; // e.g. "3:45"
  spotifyDuration?: string; // Duración obtenida desde Spotify
  soundcloudDuration?: string; // Duración obtenida desde SoundCloud
  audioDuration?: string; // Duración obtenida del archivo de audio subido
}

export interface AlbumCoverVariant {
  width: number;
  height: number;
  /** Public app-relative path e.g. "covers/mi-album/cover-a1b2c3d4-320w.webp" */
  path: string;
  format: 'webp' | 'jpeg' | 'png';
  bytes?: number;
}

export interface AlbumCoverSet {
  /** Fallback app-relative path e.g. "covers/mi-album/cover-a1b2c3d4-640w.jpg" */
  fallbackPath: string;
  width?: number;
  height?: number;
  /** Responsive WebP variants sorted ascending by width */
  webp: AlbumCoverVariant[];
  /** Responsive JPEG/PNG fallback variants sorted ascending by width */
  fallback: AlbumCoverVariant[];
}

export interface PendingAlbumCoverFile {
  /** Repository path e.g. "public/covers/mi-album/cover-a1b2c3d4-320w.webp" */
  repoPath: string;
  /** Public app-relative path e.g. "covers/mi-album/cover-a1b2c3d4-320w.webp" */
  publicPath: string;
  /** Base64-encoded binary content (without data URI prefix) */
  base64Content: string;
  width: number;
  height: number;
  format: 'webp' | 'jpeg' | 'png';
  bytes: number;
}

export interface AlbumCoverCommitPayload {
  albumId: string;
  files: PendingAlbumCoverFile[];
  deletePaths?: string[];
}

export interface Album {
  id: string; // Unique slug e.g. 'cartas-sin-sello'
  title: string; // Required (Solo el título es obligatorio)
  artist?: string; // Artista del álbum (opcional)
  year?: number; // Año de publicación (opcional)
  month?: number; // Mes de publicación (opcional, 1-12)
  coverImage?: string; // Enlace o ruta relativa de portada (opcional)
  coverSrcSet?: AlbumCoverSet; // Variantes responsive (srcset WebP + fallback) guardadas en git
  spotifyUrl?: string; // Enlace a Spotify (opcional)
  youtubeUrl?: string; // Enlace a YouTube (opcional)
  appleMusicUrl?: string; // Enlace a Apple Music (opcional)
  soundcloudUrl?: string; // Enlace a SoundCloud (opcional)
  notes?: string; // Notas de publicación o acerca del álbum (opcional)
  tracks: AlbumTrack[]; // Listado de canciones con orden, duración y enlace a la ficha de la canción
  createdAt?: string;
  updatedAt?: string;
}
