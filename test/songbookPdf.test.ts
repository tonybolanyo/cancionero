import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSongbookHtml,
  resolveAlbumSongsInOrder,
  sanitizePdfText,
  buildSongbookPdfDocument
} from '../src/utils/songbookPdf';
import { Song } from '../src/types/song';
import { Album } from '../src/types/album';

const MOCK_SONGS: Song[] = [
  {
    id: 'noches-de-cristal',
    title: 'Noches de Cristal',
    genre: 'Balada Folk',
    year: 2024,
    status: 'published',
    key: 'Am',
    timeSignature: '4/4',
    tuning: 'Estándar',
    tempo: 96,
    duration: '3:45',
    lyrics: `## Intro
[Am]  [F]  [C]  [G]

## Estrofa 1
[Am]Camino por las calles de esta [C]vieja ciudad
[G]Buscando entre las sombras la [F]verdad

## Estribillo
[Dm]Noches de cristal, [Am]sueños de papel
[E7]Todo lo que fuimos se marchó con [Am]él`,
    notes: 'Tocar con arpegio suave en las estrofas y rasgueo dinámico en el estribillo.',
    createdAt: '2024-01-01',
    updatedAt: '2024-01-02'
  },
  {
    id: 'si-me-pierdo',
    title: 'Si Me Pierdo',
    genre: 'Acústico',
    year: 2025,
    status: 'published',
    key: 'G',
    timeSignature: '3/4',
    tempo: 120,
    duration: '3:15',
    lyrics: `## Estrofa 1
[G]Si me pierdo en el [C]camino
[D]Búscame cerca del [G]mar`,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-02'
  }
];

test('generateSongbookHtml produces complete HTML with A4 print styles and metadata', () => {
  const html = generateSongbookHtml(MOCK_SONGS, {
    title: 'Cancionero de Prueba',
    author: 'Tony',
    includeCover: true,
    includeIndex: true,
    showChords: true,
    chordPosition: 'above'
  });

  // Verify doctype and title
  assert.ok(html.includes('<!DOCTYPE html>'));
  assert.ok(html.includes('Cancionero de Prueba - Edición Atril'));

  // Verify fonts and CSS variables
  assert.ok(html.includes('Fraunces'));
  assert.ok(html.includes('JetBrains Mono'));
  assert.ok(html.includes('@page {'));
  assert.ok(html.includes('size: A4 portrait;'));

  // Verify cover page
  assert.ok(html.includes('musician-cover-page'));
  assert.ok(html.includes('Cancionero de Prueba'));
  assert.ok(html.includes('Tony'));

  // Verify Table of Contents
  assert.ok(html.includes('musician-toc-page'));
  assert.ok(html.includes('Índice del Cancionero'));
  assert.ok(html.includes('Noches de Cristal'));
  assert.ok(html.includes('Si Me Pierdo'));

  // Verify individual song sheets
  assert.ok(html.includes('data-song-id="noches-de-cristal"'));
  assert.ok(html.includes('data-song-id="si-me-pierdo"'));
  assert.ok(html.includes('TONO'));
  assert.ok(html.includes('AFINACIÓN'));
  assert.ok(html.includes('COMPÁS'));
  assert.ok(html.includes('TEMPO'));
});

test('generateSongbookHtml supports chordPosition above and inline', () => {
  const htmlAbove = generateSongbookHtml(MOCK_SONGS, {
    chordPosition: 'above',
    includeCover: false,
    includeIndex: false
  });
  assert.ok(htmlAbove.includes('musician-chord-segment'));
  assert.ok(htmlAbove.includes('musician-chord-text'));

  const htmlInline = generateSongbookHtml(MOCK_SONGS, {
    chordPosition: 'inline',
    includeCover: false,
    includeIndex: false
  });
  assert.ok(htmlInline.includes('musician-chord-inline'));
  assert.ok(htmlInline.includes('musician-line-inline'));
});

test('generateSongbookHtml handles per-song transposition correctly', () => {
  // Transpose 'Noches de Cristal' (Am) +2 semitones -> Bm
  const html = generateSongbookHtml(MOCK_SONGS, {
    semitonesMap: {
      'noches-de-cristal': 2
    },
    includeCover: false,
    includeIndex: false
  });

  assert.ok(html.includes('Bm (+2)'));
  assert.ok(html.includes('Bm')); // transposed chord
});

test('generateSongbookHtml respects section headers and chorus styling', () => {
  const html = generateSongbookHtml([MOCK_SONGS[0]], {
    includeCover: false,
    includeIndex: false
  });

  assert.ok(html.includes('musician-print-section'));
  assert.ok(html.includes('musician-print-section-header'));
  assert.ok(html.includes('is-chorus')); // [ ESTRIBILLO ]
  assert.ok(html.includes('musician-notes-box'));
  assert.ok(html.includes('Tocar con arpegio suave'));
});

test('generateSongbookHtml escapes special characters safely', () => {
  const unsafeSong: Song = {
    id: 'unsafe-1',
    title: '<script>alert("xss")</script> & Canción',
    genre: 'Folk <Rock>',
    year: 2026,
    status: 'published',
    key: 'C',
    lyrics: 'Letra con <etiqueta> y & ampersand',
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01'
  };

  const html = generateSongbookHtml([unsafeSong], {
    includeCover: true,
    includeIndex: true
  });

  assert.ok(!html.includes('<script>alert("xss")</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
  assert.ok(html.includes('&amp; Canción'));
});

test('resolveAlbumSongsInOrder sorts strictly by track.order and resolves songs by ID and title fallback', () => {
  const mockAlbum: Album = {
    id: 'album-prueba',
    title: 'Álbum de Prueba',
    artist: 'Tony Bolaño',
    year: 2026,
    tracks: [
      { id: 't3', title: 'Pista sin ficha', order: 3, duration: '2:00' },
      { id: 't2', title: 'Si Me Pierdo', order: 2 }, // no songId -> normalized title match
      { id: 't1', songId: 'noches-de-cristal', title: 'Noches de Cristal', order: 1 }
    ]
  };

  const resolution = resolveAlbumSongsInOrder(mockAlbum, MOCK_SONGS);
  assert.equal(resolution.orderedTracks.length, 3);
  assert.deepEqual(
    resolution.songs.map((s) => s.id),
    ['noches-de-cristal', 'si-me-pierdo']
  );
  assert.equal(resolution.trackNumbers['noches-de-cristal'], 1);
  assert.equal(resolution.trackNumbers['si-me-pierdo'], 2);
  assert.equal(resolution.missingTracks.length, 1);
  assert.equal(resolution.missingTracks[0].title, 'Pista sin ficha');
  assert.equal(resolution.totalDurationLabel, '9 min');
});

test('sanitizePdfText preserves Spanish accents while converting non-WinAnsi musical symbols', () => {
  const raw = 'Érase una vez · España ñandú — F♯m → B♭7 ○ × 🎸';
  const cleaned = sanitizePdfText(raw);
  assert.ok(cleaned.includes('Érase una vez · España ñandú —'));
  assert.ok(cleaned.includes('F#m -> Bb7 o ×'));
  assert.ok(!cleaned.includes('🎸'));
});

test('buildSongbookPdfDocument generates valid commercial songbook PDF for an album', async () => {
  const mockAlbum: Album = {
    id: 'album-prueba',
    title: 'El lugar al que volver',
    artist: 'Tony Bolaño',
    year: 2026,
    notes: 'Disco acústico grabado en directo.',
    tracks: [
      { id: 't1', songId: 'noches-de-cristal', title: 'Noches de Cristal', order: 1, duration: '3:45' },
      { id: 't2', songId: 'si-me-pierdo', title: 'Si Me Pierdo', order: 2, duration: '3:15' }
    ]
  };

  const resolution = resolveAlbumSongsInOrder(mockAlbum, MOCK_SONGS);
  const doc = await buildSongbookPdfDocument(resolution.songs, {
    album: mockAlbum,
    title: mockAlbum.title,
    author: mockAlbum.artist,
    trackNumbers: resolution.trackNumbers,
    includeCover: true,
    includeIndex: true,
    includeChordDiagrams: true,
    includeNotes: true,
    showChords: true,
    chordPosition: 'above'
  });

  const totalPages = doc.internal.pages.length - 1;
  // Cover (1) + Credits/Guide (2) + TOC (3) + Song 1 (4) + Song 2 (5+)
  assert.ok(totalPages >= 5, `Expected at least 5 pages, got ${totalPages}`);

  const pdfBytes = new Uint8Array(doc.output('arraybuffer'));
  const pdfHeader = new TextDecoder('ascii').decode(pdfBytes.slice(0, 5));
  assert.equal(pdfHeader, '%PDF-');
});

test('short-verse multi-stanza song automatically uses two columns in HTML and reduces PDF pages', async () => {
  const shortVerseSong: Song = {
    id: 'short-verse-ballad',
    title: 'Balada en Dos Columnas',
    genre: 'Folk',
    year: 2025,
    status: 'published',
    key: 'Am',
    timeSignature: '4/4',
    lyrics: [
      '## Estrofa 1',
      '[Am]Camino lento bajo la [C]lluvia',
      '[G]Busco en silencio tu vieja [F]voz',
      '[Am]Cada esquina guarda una [C]historia',
      '[G]Que el viento frío nunca bo[E7]rró',
      '',
      '## Estribillo',
      '[F]Vuelve despacio hacia el [C]puerto',
      '[G]Donde encendimos aquella [Am]luz',
      '[F]Aunque la noche cubra el [C]sendero',
      '[G]Siempre nos queda esta can[Am]ción',
      '',
      '## Estrofa 2',
      '[Am]Sobre la mesa quedan las [C]cartas',
      '[G]Con tinta verde de otro lu[F]gar',
      '[Am]Y en la guitarra duermen las [C]notas',
      '[G]Que prometimos volver a to[E7]car',
      '',
      '## Puente',
      '[Dm]No tengas miedo si tarda el [Am]alba',
      '[F]Cada acorde sabe espe[E7]rar',
      '[Dm]Mientras respire nuestra me[Am]moria',
      '[F]Ninguna sombra nos calla[E7]rá',
      '',
      '## Estrofa 3',
      '[Am]Guardo tu nombre entre las [C]cuerdas',
      '[G]De esta madera vieja y fi[F]el',
      '[Am]Cuando amanezca sobre los [C]tejados',
      '[G]Volverá el canto a flore[Am]cer'
    ].join('\n'),
    notes: 'Mantener arpegio constante y abrir dinámica en el puente.',
    createdAt: '2025-01-01',
    updatedAt: '2025-01-02'
  };

  const htmlAuto = generateSongbookHtml([shortVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 'auto'
  });
  assert.ok(htmlAuto.includes('data-columns="2"'));
  assert.ok(htmlAuto.includes('musician-lyrics-flow is-two-columns'));

  const htmlForcedSingle = generateSongbookHtml([shortVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 1
  });
  assert.ok(htmlForcedSingle.includes('data-columns="1"'));
  assert.ok(!htmlForcedSingle.includes('musician-lyrics-flow is-two-columns'));

  const pdfOneCol = await buildSongbookPdfDocument([shortVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 1
  });
  const pdfAuto = await buildSongbookPdfDocument([shortVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 'auto'
  });

  const pages1 = pdfOneCol.internal.pages.length - 1;
  const pagesAuto = pdfAuto.internal.pages.length - 1;
  assert.ok(pages1 >= 2, `Expected 1-column PDF to need >=2 pages, got ${pages1}`);
  assert.ok(pagesAuto < pages1, `Expected 2-column auto PDF (${pagesAuto}) to use fewer pages than 1-column (${pages1})`);
});

test('long-verse song remains in one column automatically in both HTML and PDF', async () => {
  const longVerseSong: Song = {
    id: 'long-verse-song',
    title: 'Versos Muy Largos de Atril',
    genre: 'Trova',
    year: 2025,
    status: 'published',
    key: 'G',
    lyrics: [
      '## Estrofa 1',
      '[G]Caminaba sin descanso atravesando absolutamente toda la avenida principal mientras llovía sin parar sobre los tejados',
      '[D]Recordando cada una de aquellas conversaciones interminables que mantuvimos junto a la estación central del norte',
      '[Em]Y buscando entre los bolsillos gastados del abrigo viejo aquella carta doblada que nunca llegaste a leerme entera',
      '[C]Mientras el último tren nocturno silbaba a lo lejos cruzando el puente de hierro sobre el río dormido de la ciudad',
      '',
      '## Estribillo',
      '[G]Porque algunas historias necesitan versos interminables que no caben en márgenes estrechos ni en columnas pequeñas',
      '[D]Y prefieren extenderse por todo el ancho del papel para respirar con libertad absoluta durante todo el concierto'
    ].join('\n'),
    createdAt: '2025-01-01',
    updatedAt: '2025-01-02'
  };

  const htmlAuto = generateSongbookHtml([longVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 'auto'
  });
  assert.ok(htmlAuto.includes('data-columns="1"'));
  assert.ok(!htmlAuto.includes('musician-lyrics-flow is-two-columns'));

  const htmlForcedTwo = generateSongbookHtml([longVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 2
  });
  assert.ok(htmlForcedTwo.includes('data-columns="2"'));

  const pdfAuto = await buildSongbookPdfDocument([longVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 'auto'
  });
  const pdfOneCol = await buildSongbookPdfDocument([longVerseSong], {
    includeCover: false,
    includeIndex: false,
    columnLayout: 1
  });
  assert.equal(pdfAuto.internal.pages.length, pdfOneCol.internal.pages.length);
});

test('blank-line separated stanzas without section headers split into stanza blocks and use two columns', () => {
  const unheadedSong: Song = {
    id: 'no-headers-song',
    title: 'Sin Cabeceras de Sección',
    genre: 'Acústico',
    year: 2025,
    status: 'published',
    key: 'C',
    lyrics: [
      '[C]Primera estrofa de verso corto',
      '[G]Segunda línea sin cabecera',
      '[Am]Tercera línea del bloque uno',
      '[F]Cuarta línea que cierra aquí',
      '',
      '[C]Segunda estrofa separada en blanco',
      '[G]Para que pueda partir columnas',
      '[Am]Sin cortar versos por la mitad',
      '[F]Leyendo limpio en el atril',
      '',
      '[C]Tercera estrofa para llenar',
      '[G]La columna izquierda y derecha',
      '[Am]Con buena aireación vertical',
      '[F]Y menos hojas que imprimir',
      '',
      '[C]Cuarta estrofa de cierre final',
      '[G]Con acordes suaves al terminar',
      '[Am]Cada pausa queda en su lugar',
      '[F]Listo para tocar en directo'
    ].join('\n'),
    createdAt: '2025-01-01',
    updatedAt: '2025-01-02'
  };

  const html = generateSongbookHtml([unheadedSong], {
    includeCover: false,
    includeIndex: false
  });
  const stanzaCount = (html.match(/class="musician-stanza-block"/g) || []).length;
  assert.equal(stanzaCount, 4);
  assert.ok(html.includes('data-columns="2"'));
});

test('full catalog and album songbooks use two-column TOC when large and minimize PDF sheets', async () => {
  const shortLyrics = [
    '## Estrofa 1',
    '[Am]Verso corto número uno',
    '[C]Verso corto número dos',
    '[G]Verso corto número tres',
    '[F]Verso corto número cuatro',
    '',
    '## Estribillo',
    '[Dm]Estribillo corto y claro',
    '[Am]Para ahorrar papel en atril',
    '[E7]En una sola hoja cabe',
    '[Am]Sin necesidad de pasar',
    '',
    '## Estrofa 2',
    '[Am]Seguimos con la segunda parte',
    '[C]Con medida breve y directa',
    '[G]Para que todo entre en orden',
    '[F]En dos columnas perfectas',
    '',
    '## Final',
    '[Dm]Última vuelta de acordes',
    '[Am]Cerrando suave el tema',
    '[E7]Respirando entre compases',
    '[Am]Hasta el último rasgueo',
    '',
    '## Estrofa 3',
    '[Am]Más versos breves de ejemplo',
    '[C]Para pasar de una hoja',
    '[G]Cuando se imprime en columna',
    '[F]Única sobre el papel',
    '',
    '## Outro',
    '[Dm]Al dividir en dos columnas',
    '[Am]Toda la letra entra limpia',
    '[E7]En una única lámina',
    '[Am]Lista para el atril'
  ].join('\n');

  const mixedSelection: Song[] = Array.from({ length: 24 }, (_, idx) => ({
    id: `song-${idx + 1}`,
    title: `Canción Número ${idx + 1}`,
    genre: 'Folk',
    year: 2025,
    status: 'published',
    key: 'Am',
    timeSignature: '4/4',
    lyrics:
      idx === 23
        ? '[G]Esta última canción tiene versos extremadamente largos que superan ampliamente el ancho disponible de una columna estrecha en formato A4\n[D]Así comprobamos que convive en el mismo libreto una canción de una columna junto al resto en dos columnas'
        : shortLyrics,
    createdAt: '2025-01-01',
    updatedAt: '2025-01-02'
  }));

  const html = generateSongbookHtml(mixedSelection, {
    includeCover: true,
    includeIndex: true
  });
  assert.ok(html.includes('musician-toc-list is-two-columns'));
  assert.ok(html.includes('data-song-id="song-1"') && html.includes('data-columns="2"'));
  assert.ok(html.includes('data-song-id="song-24"'));

  const album: Album = {
    id: 'album-dos-columnas',
    title: 'Disco Optimizado',
    artist: 'Tony Bolaño',
    year: 2026,
    tracks: mixedSelection.slice(0, 6).map((s, idx) => ({
      id: `tr-${idx + 1}`,
      songId: s.id,
      title: s.title,
      order: idx + 1
    }))
  };
  const resolution = resolveAlbumSongsInOrder(album, mixedSelection);

  const albumPdf1 = await buildSongbookPdfDocument(resolution.songs, {
    album,
    trackNumbers: resolution.trackNumbers,
    columnLayout: 1
  });
  const albumPdfAuto = await buildSongbookPdfDocument(resolution.songs, {
    album,
    trackNumbers: resolution.trackNumbers,
    columnLayout: 'auto'
  });

  assert.ok(
    albumPdfAuto.internal.pages.length < albumPdf1.internal.pages.length,
    `Expected auto album PDF (${albumPdfAuto.internal.pages.length - 1}) to have fewer pages than 1-col (${albumPdf1.internal.pages.length - 1})`
  );
});

test('album songbook cover centers tracked texts accurately relative to lines in PDF and HTML', async () => {
  const album: Album = {
    id: 'el-lugar-al-que-volver',
    title: 'El lugar al que volver',
    artist: 'Tony Bolaño',
    year: 2026,
    tracks: [
      { id: 't1', songId: 'noches-de-cristal', title: 'Noches de Cristal', order: 1 },
      { id: 't2', songId: 'si-me-pierdo', title: 'Si Me Pierdo', order: 2 }
    ]
  };
  const resolution = resolveAlbumSongsInOrder(album, MOCK_SONGS);

  const doc = await buildSongbookPdfDocument(resolution.songs, {
    album,
    title: album.title,
    author: album.artist,
    trackNumbers: resolution.trackNumbers,
    includeCover: true,
    includeIndex: true
  });

  const coverStream = doc.internal.pages[1].join('\n');
  const pageCenterPt = (210 / 2) * (72 / 25.4); // 297.6378 pt

  // Verify top kicker, author, and bottom imprint all compute their origin with charSpace compensation
  const checkTrackedCentered = (label: string, fontSizePt: number, charSpaceMm: number) => {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = coverStream.match(
      new RegExp(`([\\d.]+)\\s+Tc\\s*([\\d.]+)\\s+[\\d.]+\\s+Td\\s*\\(${escaped}\\)`)
    );
    assert.ok(match, `Expected tracked cover text "${label}" in PDF stream`);
    const tcPt = parseFloat(match[1]);
    const startXPt = parseFloat(match[2]);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(fontSizePt);
    const unspacedWidthPt = doc.getTextWidth(label) * (72 / 25.4);
    const visualWidthPt = unspacedWidthPt + (label.length - 1) * tcPt;
    const visualCenterPt = startXPt + visualWidthPt / 2;
    assert.ok(
      Math.abs(visualCenterPt - pageCenterPt) < 0.25,
      `Expected "${label}" center (${visualCenterPt.toFixed(2)}pt) to match page center (${pageCenterPt.toFixed(2)}pt) with charSpace=${charSpaceMm}mm`
    );
  };

  checkTrackedCentered('EDICIÓN OFICIAL PARA ATRIL', 8.5, 1.2);
  checkTrackedCentered('TONY BOLAÑO', 12, 0.9);
  checkTrackedCentered('CANCIONERO DE VERSOS PERDIDOS', 8, 0.8);

  // Verify HTML print cover compensates trailing letter-spacing and resets paragraph margins
  const html = generateSongbookHtml(resolution.songs, {
    album,
    title: album.title,
    author: album.artist,
    includeCover: true,
    includeIndex: true
  });
  assert.ok(html.includes('padding-left: 0.25em;'));
  assert.ok(html.includes('margin: 1.6rem auto;'));
  assert.ok(html.includes('.musician-cover-meta p'));
});


