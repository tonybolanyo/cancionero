# Estudio de Video Musical y Visualizador

Guia funcional y tecnica del generador de video multiformato de **Cancionero de Versos Perdidos**.

## Tabla de Contenidos

1. [Vision general](#vision-general)
2. [Como abrir el Estudio de Video](#como-abrir-el-estudio-de-video)
3. [Formatos, relaciones de aspecto y calidades](#formatos-y-relaciones-de-aspecto-y-calidades)
4. [Fuentes de audio y forma de onda](#fuentes-de-audio-y-forma-de-onda)
5. [Plantillas de disposicion JSON](#plantillas-de-disposicion-json)
6. [Personalizacion de estilo, color y tipografia](#personalizacion-de-estilo-color-y-tipografia)
7. [Capas, portada, metadatos, karaoke y acordes](#capas-portada-metadatos-karaoke-y-acordes)
8. [Grabacion y exportacion](#grabacion-y-exportacion)
9. [Arquitectura tecnica](#arquitectura-tecnica)

---

## Vision general

El **Estudio de Video Musical** permite convertir cualquier cancion del repertorio en un video listo para publicar en **YouTube**, **Instagram**, **TikTok**, **Reels**, **YouTube Shorts** o pantallas panoramicas y clasicas.

Renderiza en tiempo real sobre un `<canvas>` de alta resolucion combinando:

* **Plantillas declarativas en JSON** que reorganizan cada elemento segun la relacion de aspecto elegida.
* **Portada y metadatos del album** (resueltos automaticamente desde el disco vinculado o de la propia cancion).
* **Letra karaoke linea a linea** con barrido progresivo e indicacion de verso previo y siguiente.
* **Acordes simultaneos (play-along)** con diagrama de trastes o teclas (Guitarra, Ukelele o Teclado), acorde siguiente y barra de transicion.
* **Forma de onda real** calculada desde la pista de audio y **7 visualizaciones reactivas** al espectro y dinamica sonora.

> **Nota de acceso**: La generacion de video esta protegida por sesion de autor (`AuthContext`). Debes iniciar sesion con tu token de GitHub para acceder al estudio.

---

## Como abrir el Estudio de Video

Puedes acceder de tres formas:

1. **Desde el menu superior**: Abre **Herramientas -> Video YouTube** para ir a la vista completa del estudio (`/video-visualizer`), donde podras cambiar de cancion desde el selector de la cabecera.
2. **Desde la ficha de una cancion**: Pulsa el boton de video en la barra de acciones de la cancion para abrir el estudio directamente sobre ese tema en ventana modal.
3. **Desde el catalogo**: Usa la accion contextual de video en la tarjeta o fila de la cancion (visible con sesion de autor).

Tus preferencias de diseno (`cancionero_video_studio_settings_v1`) se guardan automaticamente en `localStorage` entre sesiones.

---

## Formatos, relaciones de aspecto y calidades

El estudio soporta seis relaciones de aspecto y tres niveles de calidad de exportacion. Puedes cambiar de formato desde la barra superior del lienzo o desde **Diseño y Capas -> Formato y Plantillas**.

| Formato | Orientacion | Plataformas recomendadas | 1080p | 720p | 360p |
|---------|-------------|--------------------------|-------|------|------|
| `16:9` | Horizontal | YouTube, TV y escritorio | 1920x1080 | 1280x720 | 640x360 |
| `16:10` | Horizontal | Monitores 16:10 y tabletas | 1920x1200 | 1280x800 | 640x400 |
| `4:3` | Horizontal | Formato clasico y iPad | 1440x1080 | 1024x768 | 640x480 |
| `1:1` | Cuadrado | Instagram Feed y caratula | 1080x1080 | 720x720 | 480x480 |
| `4:5` | Vertical | Instagram Feed vertical | 1080x1350 | 720x900 | 480x600 |
| `9:16` | Vertical | TikTok, Reels y YouTube Shorts | 1080x1920 | 720x1280 | 360x640 |

* Los bitrates de grabacion se ajustan automaticamente segun formato y calidad (entre 1.1 Mbps en `360p` y 6.2 Mbps en `1080p`).
* **Zonas seguras**: Activa el boton **Zonas seguras** sobre el lienzo (o la casilla *Guia zona segura movil* en *Capas y Acordes*) para visualizar las margenes recomendadas en `9:16` y `4:5` (evitando los botones de TikTok, Reels y Shorts). Esta guia solo se muestra en previsualizacion y nunca se incluye en el video grabado.
* Durante una grabacion activa, el selector de formato y calidad queda bloqueado para mantener constante la resolucion del flujo de captura.

---

## Fuentes de audio y forma de onda

Debajo de la barra de reproduccion se muestra la pista activa. El estudio soporta cinco origenes de audio:

1. **Tomas de audio (`audioTakes`)**: Si la cancion tiene multiples tomas guardadas (demo acustica, mezcla final, etc.), aparece un selector en la cabecera junto al selector de cancion para elegir **Audio principal** o cualquier toma especifica.
2. **Google Drive privado**: Si el audio esta almacenado en Drive y tienes sesion conectada, se descarga de forma segura para alimentar el elemento `<audio>` y el analizador espectral.
3. **Archivo local (`Cargar otro audio`)**: Puedes cargar cualquier `.mp3`, `.wav`, `.m4a` u `.ogg` desde tu dispositivo sin subirlo al servidor.
4. **URL de audio vinculada**: Enlace directo configurado en la cancion.
5. **Modo acustico procedimental (sintetico)**: Si la cancion no tiene pista de audio adjunta, el sistema genera en Web Audio API un acompanamiento acustico basado en la tonalidad (`song.key`), tempo (`song.tempo`) y progresion de acordes diatonicos para que puedas previsualizar y exportar el video con ritmo real.

### Forma de onda completa

Al cargar una pista real, `waveformExtractor.ts` decodifica el audio mediante `AudioContext.decodeAudioData()` y calcula la envolvente RMS normalizada para dibujar la **forma de onda completa** con cursor de progreso. En modo sintetico o si un origen externo bloquea CORS para lectura de bytes, se genera una silueta determinista de respaldo para no dejar vacia la capa.

---

## Plantillas de disposicion JSON

Cada composicion se controla mediante un archivo de plantilla JSON ubicado en `src/lib/video/templates/`. El estudio incluye 6 plantillas listas para usar:

| ID | Nombre | Enfoque principal |
|----|--------|-------------------|
| `editorial-clasico` | Editorial Clásico | Portada, cabecera editorial, karaoke central, diagrama de acordes, espectro y forma de onda |
| `vinilo-acordes` | Vinilo Giratorio y Acordes | Disco de vinilo rotatorio sobre orbe radial, cifrado horizontal amplio y letra limpia |
| `vertical-social` | Reels, TikTok & Shorts | Disposicion vertical `9:16` / `4:5` respetando zonas seguras con portada protagonista |
| `karaoke-cinematografico` | Karaoke Cinematográfico | Letra de gran tamano a toda pantalla sobre portada difuminada y acordes sobre el verso |
| `estudio-musico` | Estudio Play-Along (Acordes + Onda) | Panel lateral grande de diagrama de guitarra/ukelele/piano, acorde siguiente y onda completa |
| `cuadrado-album` | Portada y Anillo Armónico | Caratula circular giratoria rodeada de anillos concentricos, ideal para `1:1` e Instagram |

Al seleccionar una plantilla se aplican sus capas y sus valores sugeridos en `defaults` (tema, efecto, tipografia, forma de portada y capas visibles), que luego puedes seguir ajustando libremente desde el panel derecho.

* **Importar o crear plantillas propias**: En **Formato y Plantillas** dispones de los botones **Esquema base** (descarga `plantilla-video-cancionero.json`) e **Importar JSON** (valida el esquema, guarda la plantilla en tu navegador y la aplica al instante). Consulta la [Guia de Plantillas JSON de Video](VIDEO_TEMPLATES.md) para aprender a crear nuevas plantillas o editar las existentes.

---

## Personalizacion de estilo, color y tipografia

En la pestana **Diseño y Capas -> Estilo y Color** puedes ajustar la estetica completa:

### Temas de colores y atmosfera

Dispones de 9 temas predefinidos mas imagen personalizada:

* **Paletas integradas**: *Crepúsculo Ámbar* (`warm-amber`), *Estudio Nocturno* (`midnight`), *Vinilo Clásico* (`classic-vinyl`), *Bosque Acústico* (`emerald-folk`), *Noche Íntima* (`deep-space`), *Escenario Carmesí* (`crimson-stage`) y *Papel de Cancionero* (`paper-editorial`, fondo claro tipo cuaderno impreso).
* **Paleta del Disco** (`album-palette`): Analiza los pixeles de la portada del album en un lienzo oculto y genera automaticamente un fondo oscuro coherente junto con colores primario, secundario y de acento extraidos de la caratula.
* **Portada Difuminada** (`cover-art`): Usa la portada del disco desenfocada como fondo atmosferico con oscurecimiento y vineta configurable.
* **Color de Acento**: Selector hexadecimal para sobrescribir el color principal de barras, acordes y progreso (con boton **Restablecer**).
* **Fondo propio**: Permite cargar cualquier fotografia o textura local como fondo del video (`custom-image`).

### Visualizaciones reactivas

El estudio ofrece 7 algoritmos reactivos al espectro FFT y energia de graves:

1. **Barras de Espectro** (`spectrum-bars`): Barras ecualizadas con picos flotantes.
2. **Espectro Espejo Dual** (`dual-mirror-bars`): Barras simetricas desde el eje horizontal central.
3. **Onda Sinusoidal** (`wave-ribbon`): Cinta doble fluida reactiva al dominio temporal.
4. **Orbe / Vinilo Radial** (`circular-orb`): Rayos radiales concentricos alrededor de un centro.
5. **Anillo Armónico** (`pulse-ring`): Tres aros concentricos expansivos al compas de los graves.
6. **Nebulosa Radial** (`particle-burst`): Haz de rayos luminosos rotatorios por banda de frecuencia.
7. **Minimalista Acústico** (`acoustic-minimal`): Trazo continuo fino e intimista.

### Tipografia, alineacion y escalas

* **7 familias tipograficas**: *Fraunces*, *Playfair*, *Cormorant*, *Plus Jakarta*, *DM Sans*, *Oswald* y *JetBrains Mono*.
* **Alineacion de letra**: `Izquierda`, `Centro` o `Derecha`.
* **Escalas independientes**: Deslizadores para ajustar por separado el **Tamaño de letra** (`70%` - `145%`), **Tamaño de acordes** (`75%` - `140%`) y **Tamaño de metadatos** (`75%` - `140%`).

---

## Capas, portada, metadatos, karaoke y acordes

En **Diseño y Capas -> Capas y Acordes** controlas que informacion aparece y como se sincroniza:

### Portada del disco y visibilidad de capas

Activa o desactiva de forma independiente:

* **Portada del disco** con 5 estilos: `Redondeada`, `Cuadrada`, `Circular`, `Vinilo` (disco con surcos y etiqueta rotatoria) y `Funda + Vinilo`. Si la cancion/album no tiene imagen, se dibuja una caratula editorial tipografica de respaldo con las iniciales del titulo.
* **Metadatos de canción**
* **Forma de onda completa**
* **Tiempo y barra de progreso**
* **Sección musical actual** (`Intro`, `Estrofa`, `Estribillo`, etc., detectada desde etiquetas de la letra o `audioAnalysis.sections`)
* **Guía zona segura móvil**

### Acordes para tocar en simultaneo

* **Mostrar acordes sincronizados**: Extrae la linea temporal de acordes desde `audioAnalysis.chords` o, en su defecto, directamente de los acordes entre corchetes `[Am]` presentes en la letra sincronizada/LRC.
* **Mostrar diagrama de trastes / teclas**: Dibuja el voicing del acorde activo (respetando la afinacion `song.tuning` cuando aplica) para **Guitarra**, **Ukelele** o **Teclado**, acompanado de la etiqueta del siguiente acorde y una barra de cuenta regresiva hacia el cambio.

### Campos de metadatos y sincronizacion LRC

* Puedes marcar exactamente que campos mostrar entre: *Título*, *Autor / Artista*, *Disco / Álbum*, *Año*, *Nº de pista*, *Género*, *Tonalidad*, *Tempo (BPM)*, *Compás*, *Afinación*, *Notas / Historia* y *Marca de agua*.
* **Marca de Agua / Firma**: Campo de texto libre (por defecto `Tony GB · Cancionero de autor`).
* **Ajuste fino LRC / Acordes**: Deslizador de `-2000 ms` a `+2000 ms` (pasos de 50 ms) para adelantar o atrasar simultaneamente el karaoke y los cambios de acordes respecto al audio sin tener que editar el archivo `.md`.

---

## Grabacion y exportacion

1. Revisa la composicion pulsando **Reproducir** o mueve el deslizador de tiempo a cualquier segundo del tema. Si quieres grabar en silencio sin oirlo por altavoces, pulsa el icono de **Silenciar** (la pista grabada seguira conteniendo todo el audio).
2. Pulsa **Grabar Vídeo**:
   * El lienzo se reinicia en `0:00` y comienza a capturar a 30 FPS con `canvas.captureStream(30)` combinado con la pista `MediaStreamAudioDestinationNode` de Web Audio API.
   * Un nodo *keep-alive* mantiene continuo el flujo de paquetes de audio para evitar bloqueos del multiplexor WebM/MP4 en Chromium.
   * Al llegar al final de la duracion (o al pulsar **Detener**), se invoca `requestData()` y se ensambla el archivo final.
3. El panel derecho cambia automaticamente a la pestana **Exportar**, donde puedes:
   * Previsualizar el video generado y comprobar su formato, resolucion y peso exacto.
   * **Descargar Vídeo**: Guarda el archivo con nombre normalizado incluyendo relacion de aspecto y calidad (por ejemplo `si-me-pierdo-9x16-1080p.webm`).
   * **Guardar en Google Drive**: Sube el video directamente a tu carpeta de Drive mediante `GoogleDriveService`.

Formatos de codificacion negociados automaticamente segun soporte del navegador (en orden de prioridad):

* `video/webm;codecs=vp9,opus`
* `video/webm;codecs=vp8,opus`
* `video/webm;codecs=h264,opus`
* `video/webm`
* `video/mp4`

---

## Arquitectura tecnica

| Modulo | Responsabilidad |
|--------|-----------------|
| `src/lib/video/types.ts` | Contratos TypeScript de formatos, temas, capas, esquema `cancionero-video-template/v1` y estado de estudio |
| `src/lib/video/presets.ts` | Presets `16:9`, `16:10`, `4:3`, `1:1`, `4:5`, `9:16`, 9 paletas, 7 tipografias, 7 efectos y utilidades |
| `src/lib/video/templates/*.json` | Plantillas declarativas integradas descubiertas automaticamente por Vite |
| `src/lib/video/templateRegistry.ts` | Descubrimiento via `import.meta.glob`, validacion JSON, resolucion de `aspectOverrides` y persistencia local |
| `src/lib/video/albumResolver.ts` | Resolucion del album asociado, URL de portada con respaldo y extraccion de paleta cromatica |
| `src/lib/video/timelineEngine.ts` | Motor de karaoke continuo (`lineProgress`), linea temporal de acordes y secciones |
| `src/lib/video/waveformExtractor.ts` | Decodificacion `AudioBuffer` RMS, cache por URL y silueta de respaldo |
| `src/lib/video/chordDiagramCanvas.ts` | Renderizado en Canvas 2D de voicings de guitarra, ukelele y teclado |
| `src/lib/video/canvasRenderer.ts` | Compositor multicapa, particulas, safe zones y renderizado de fotogramas |
| `src/lib/video/useVideoVisualizerRecorder.ts` | Hook de audio, Web Audio API, bucle `requestAnimationFrame` y `MediaRecorder` |
| `src/components/SongVideoVisualizerModal.tsx` | Espacio de trabajo compartido para vista modal y pagina completa |
| `src/components/video/VisualizerSettingsTab.tsx` | Inspector de formatos, galeria/importacion de plantillas, estilos y capas |
| `src/components/video/VisualizerExportTab.tsx` | Vista de previsualizacion, descarga local y subida a Google Drive |

---

## Vease Tambien

* [Guia de Plantillas JSON de Video](VIDEO_TEMPLATES.md) - Especificacion completa para crear o modificar plantillas
* [Manual de Usuario](../getting-started/MANUAL_USUARIO.md) - Guia general de la aplicacion
* [Guia de Sincronizacion de Letras y Acordes](../LYRICS_SYNC_USER_GUIDE.md) - Como crear marcas LRC e insertar acordes
