# Manual de Usuario de Cancionero

Guia completa de uso de **Cancionero de Versos Perdidos** para visitantes, musicos e interpretes, y autores autenticados.

## Tabla de Contenidos

1. [Modos de acceso y roles](#modos-de-acceso-y-roles)
2. [Navegacion y catalogo de canciones](#navegacion-y-catalogo-de-canciones)
3. [Albumes y discografia](#albumes-y-discografia)
4. [Ficha de cancion y herramientas para tocar](#ficha-de-cancion-y-herramientas-para-tocar)
5. [Diccionarios y Cancionero PDF](#diccionarios-y-cancionero-pdf)
6. [Herramientas de autor y edicion](#herramientas-de-autor-y-edicion)
7. [Estudio de Video Musical](#estudio-de-video-musical)
8. [Atajos de teclado y uso sin conexion](#atajos-de-teclado-y-uso-sin-conexion)

---

## Modos de acceso y roles

La aplicacion distingue dos perfiles de uso:

* **Visitante / Musico**: Puede explorar todas las canciones publicadas y albumes, buscar y filtrar el repertorio, transponer acordes, consultar diagramas de guitarra/ukelele/teclado, usar el metronomo y el afinador, activar el modo escenario y exportar el Cancionero PDF.
* **Autor autenticado**: Ademas de las funciones de lectura, dispone del menu **Herramientas** y el boton **Nueva Cancion** para crear y editar canciones o albumes, analizar audios, sincronizar letras LRC, importar discos de Spotify, gestionar tomas de audio, sincronizar cambios con GitHub y generar videos musicales en el **Estudio de Video Musical**.

Para iniciar sesion como autor:

1. Pulsa **Acceso Autor** en la esquina superior derecha de la barra de navegacion.
2. Introduce tu **GitHub Personal Access Token (PAT)** con permisos de repositorio.
3. El token se verifica contra la API de GitHub y se guarda exclusivamente en tu navegador (`localStorage` o `sessionStorage`).

---

## Navegacion y catalogo de canciones

### Secciones de la barra superior

* **Canciones**: Muestra el repertorio completo accesible segun tu rol.
* **Albumes**: Abre el catalogo de discos y lanzamientos agrupados.
* **Publicadas**: Filtra unicamente las composiciones marcadas como publicadas.
* **Borradores / Ineditas** *(solo autor)*: Acceso directo a canciones en progreso o privadas.
* **Recursos**: Desplegable con acceso a **Cancionero PDF**, **Diccionario de Acordes**, **Diccionario de Escalas** y **Manifiesto**.
* **Herramientas** *(solo autor)*: Desplegable dividido en **Publicacion y Gestion** (*Sincronizacion Git*, *Dashboard y Respaldos*, *Nuevo Album*) y **Estudio y Produccion** (*Detector de Audio*, *Importar Disco (Spotify)*, *Video YouTube*).
* **Selector de tema**: Alterna entre tema claro y tema oscuro (tambien con `Ctrl + T`).

### Busqueda, filtros y vistas

En la pagina del catalogo dispones de:

1. **Buscador instantaneo**: Pulsa `/` o `Ctrl + K` desde cualquier vista para enfocar la caja de busqueda. Busca por titulo, versos, tonalidad, genero, notas o ano.
2. **Filtros avanzados**:
   * **Estado**: Todas, Publicadas, Borradores o Ineditas.
   * **Plataforma**: Filtra canciones con enlace a Spotify, YouTube o SoundCloud.
   * **Tonalidad y BPM**: Filtra por acorde raiz o rango de tempo.
   * **Multimedia**: Filtra temas con audio adjunto o letra sincronizada LRC.
   * **Etiquetas**: Seleccion combinada de una o varias etiquetas.
   * **Ordenacion**: Por fecha, titulo o tempo.
3. **Tres modos de visualizacion**:
   * **Tarjetas**: Vista visual con portada/etiquetas, extracto y acciones rapidas.
   * **Lista ampliada**: Filas detalladas con informacion de estrofas y notas.
   * **Lista comprimida (Tabla de atril)**: Tabla densa con tonalidad, compas, BPM y columnas ordenables, pensada para ensayos y repertorios largos.

---

## Albumes y discografia

En la seccion **Albumes** puedes consultar los discos completos del cancionero:

* Cada album muestra su portada, ano, artista, lista ordenada de pistas y notas de produccion.
* Desde la ficha de un album puedes abrir cualquiera de sus canciones o acceder a los enlaces externos configurados (Spotify, Apple Music, YouTube, SoundCloud).
* Los autores pueden crear nuevos discos desde **Herramientas -> Nuevo Album** o editar los existentes. La portada y metadatos de cada album se aprovechan automaticamente en el **Estudio de Video Musical**.

---

## Ficha de cancion y herramientas para tocar

Al abrir una cancion accedes a cuatro pestanas principales y a una barra superior de interpretacion:

### Pestanas de la ficha

* **Letra y Acordes**: Vista principal para cantar y tocar.
* **Letras Sincronizadas (LRC)**: Reproduccion en modo karaoke interactivo sincronizada con la pista de audio (si la cancion dispone de marcas de tiempo LRC).
* **Notas y Contexto**: Historia de la composicion, observaciones de interpretacion e informacion armonica.
* **Markdown**: Codigo fuente en texto plano con frontmatter YAML y boton de descarga `.md`.

### Controles de interpretacion

1. **Transposicion en tiempo real**: Usa los botones `-1` y `+1` para subir o bajar semitonos y el boton de reinicio para volver al tono original.
2. **Preferencia de alteraciones**: Alterna entre sostenidos (`#`) y bemoles (`b`).
3. **Posicion de acordes**:
   * **Arriba**: Coloca los cifrados sobre la silaba exacta donde cambian.
   * **En linea**: Muestra los acordes integrados dentro del texto como `[Am]`.
   * **Sin acordes**: Oculta el cifrado para lectura limpia de la letra.
4. **Tamano de texto**: Botones `A-`, `A` y `A+` adaptados a lectura a distancia.
5. **Metronomo integrado**: Pulsa para iniciar o detener el pulso visual y sonoro al BPM y compas de la cancion.
6. **Auto-Scroll**: Desplaza automaticamente la pagina a velocidad configurable (`0.7x`, `1x`, `1.3x`) para tocar sin usar las manos.
7. **Oir progresion**: Sintetiza en audio la secuencia de acordes de la cancion al tempo configurado.
8. **Diagramas interactivos y cejilla (Capo)**: Muestra los acordes detectados en la cancion con su digitacion para **Guitarra**, **Ukelele** o **Teclado**, sugerencias de cejilla y exportacion a **ChordPro** o **MIDI**.
9. **Modo Escenario y Afinador**:
   * El boton de pantalla completa abre el **Modo Escenario**, optimizado para atril en directo con alto contraste y navegacion limpia.
   * El **Afinador Cromatico** usa el microfono del dispositivo para afinar el instrumento en tiempo real.
10. **Reproductor de audio y tomas**: Reproduce el audio principal o cualquiera de las tomas alternativas (`audioTakes`) con control de tono (pitch-shift) y ecualizacion.

---

## Diccionarios y Cancionero PDF

Desde el menu **Recursos** (o botones superiores) puedes abrir:

* **Diccionario de Acordes**: Consulta posiciones y voicings por raiz, cualidad e instrumento, con previsualizacion sonora.
* **Diccionario de Escalas**: Visualizador sobre el mastil para estudiar escalas, modos y patrones compatibles con las tonalidades del repertorio.
* **Cancionero PDF**: Configura e imprime o guarda en PDF el repertorio completo (o una seleccion filtrada) maquetado para atril de musico.

---

## Herramientas de autor y edicion

Con la sesion de autor activa dispones de flujos completos de produccion:

### Crear y editar canciones (`Nueva Cancion` / `Editar`)

* Edita metadatos (titulo, album, pista, ano, genero, tonalidad, BPM, compas, afinacion, enlaces multimedia y etiquetas).
* Escribe la letra con acordes entre corchetes (`[Am]`) y marcadores de seccion (`[Estrofa]`, `[Estribillo]`).
* Adjunta audio principal, multiples tomas (`audioTakes` con etiqueta y categoria), archivos de Google Drive o enlaces externos.

### Detector de Audio y Armonia (`Herramientas -> Detector de Audio`)

* Analiza archivos `.mp3`, `.wav` u otros formatos de audio mediante procesamiento DSP en navegador (Web Audio API) o analisis asistido por Gemini cuando esta configurado.
* Detecta BPM, tonalidad, compas, estructura por secciones y progresion de acordes con marcas de tiempo.
* Permite insertar automaticamente los acordes detectados sobre las silabas de la letra y guardar el analisis en el frontmatter de la cancion.

### Sincronizacion LRC

* Desde la pestana **Letras Sincronizadas (LRC)** o desde el editor, el asistente permite marcar los tiempos de cada verso al vuelo (tap-to-sync) y guardar las marcas `[mm:ss.xx]`.

### Importar Disco desde Spotify (`Herramientas -> Importar Disco (Spotify)`)

* Importa rapidamente la ficha de un album y su lista de pistas desde Spotify para crear el disco y los borradores de canciones en el catalogo.

### Dashboard, Respaldos y Sincronizacion Git

* **Dashboard y Respaldos**: Consulta estadisticas del repertorio, completitud de fichas y exporta copias de seguridad completas.
* **Sincronizacion Git** (`Ctrl + G`): Revisa canciones y albumes creados, modificados, renombrados o eliminados, escribe el mensaje de commit y sincroniza directamente con el repositorio en GitHub.

---

## Estudio de Video Musical

El **Estudio de Video Musical** transforma cualquier cancion en un video listo para **YouTube**, **Instagram (1:1 y 4:5)**, **TikTok**, **Reels**, **YouTube Shorts** o pantallas **16:10 / 4:3**, combinando:

* Plantillas declarativas en formato JSON con ubicacion y adaptacion automatica por orientacion.
* Portada del album asociada y extraccion automatica de su paleta cromatica.
* Metadatos configurables (titulo, autor, disco, ano, numero de pista, genero, tonalidad, BPM, compas, afinacion, notas y marca de agua).
* Letra sincronizada en modo karaoke linea a linea con ajuste fino de sincronizacion (`-2000 ms` a `+2000 ms`).
* Acordes simultaneos *play-along* con diagramas de Guitarra, Ukelele o Teclado y barra de transicion al siguiente acorde.
* Forma de onda completa calculada desde el `AudioBuffer` real y 7 algoritmos de visualizacion reactiva.

Consulta las guias dedicadas para sacarle el maximo partido:

* **[Guía completa del Estudio de Vídeo Musical](../features/VIDEO_VISUALIZER.md)**: Flujo de trabajo paso a paso, formatos, estilos, fuentes de audio y exportacion.
* **[Guía de Plantillas JSON de Vídeo](../features/VIDEO_TEMPLATES.md)**: Como modificar plantillas existentes y crear plantillas nuevas desde cero o importando archivos `.json`.

---

## Atajos de teclado y uso sin conexion

### Atajos esenciales

| Atajo | Accion |
|-------|--------|
| `/` o `Ctrl + K` | Enfocar barra de busqueda del catalogo |
| `Ctrl + N` | Crear una nueva cancion |
| `Ctrl + S` | Guardar cambios en el editor activo |
| `Ctrl + G` | Abrir modal de Sincronizacion Git |
| `Ctrl + T` | Cambiar entre tema claro y oscuro |
| `Shift + ?` | Mostrar panel interactivo de atajos |
| `Esc` | Cerrar modal o dialogo abierto |

### Aplicacion Web Progresiva (PWA)

Cancionero puede instalarse como aplicacion de escritorio o movil desde el boton de instalacion de la barra superior o el menu del navegador. Las canciones consultadas y los recursos estaticos permanecen disponibles para lectura y ensayo incluso con conectividad limitada.

---

## Vease Tambien

* [Estudio de Video Musical](../features/VIDEO_VISUALIZER.md) - Creacion y exportacion de videos multiformato
* [Guia de Plantillas JSON de Video](../features/VIDEO_TEMPLATES.md) - Creacion y modificacion de plantillas
* [Guia de Atajos de Teclado](KEYBOARD_SHORTCUTS_GUIDE.md) - Referencia completa de accesibilidad y teclado
* [Guia de Sincronizacion de Letras y Acordes](../LYRICS_SYNC_USER_GUIDE.md) - Flujo detallado de LRC y analisis armonico
* [Configuracion desde Cero](CONFIGURACION_DESDE_CERO.md) - Puesta en marcha de cuentas, claves y despliegue
