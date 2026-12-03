# Guia de Plantillas JSON de Video

Especificacion completa del formato `cancionero-video-template/v1` para crear plantillas nuevas o modificar las plantillas predefinidas del **Estudio de Video Musical**.

## Tabla de Contenidos

1. [Como funciona el sistema de plantillas](#como-funciona-el-sistema-de-plantillas)
2. [Crear una plantilla nueva desde la aplicacion](#crear-una-plantilla-nueva-desde-la-aplicacion)
3. [Agregar o modificar plantillas en el codigo fuente](#agregar-o-modificar-plantillas-en-el-codigo-fuente)
4. [Estructura completa del esquema JSON](#estructura-completa-del-esquema-json)
5. [Sistema de coordenadas y adaptacion por formato](#sistema-de-coordenadas-y-adaptacion-por-formato)
6. [Tipos de capa y opciones de configuracion](#tipos-de-capa-y-opciones-de-configuracion)
7. [Ejemplo completo comentado](#ejemplo-completo-comentado)
8. [Validacion y resolucion de errores](#validacion-y-resolucion-de-errores)

---

## Como funciona el sistema de plantillas

Todas las disposiciones del estudio se definen de forma declarativa en archivos `.json` independientes:

* **Plantillas integradas**: Se almacenan en `src/lib/video/templates/*.json`. El modulo `src/lib/video/templateRegistry.ts` las descubre automaticamente al compilar mediante `import.meta.glob('./templates/*.json', { eager: true })`, ordenadas alfabeticamente por nombre de archivo. **Basta con anadir un archivo `.json` valido en esa carpeta para que aparezca en el selector de plantillas, sin modificar ningun archivo TypeScript.**
* **Plantillas importadas desde la interfaz**: Se validan en el navegador con `validateTemplateSpec()` y se guardan en `localStorage` bajo la clave `cancionero_custom_video_templates_v1`.
* **Prioridad por `id`**: Si importas o guardas una plantilla personalizada con el mismo `id` que una plantilla integrada, la version personalizada reemplaza temporalmente a la integrada en tu navegador (puedes revertirlo pulsando el icono de papelera junto a ella).

### Plantillas integradas actuales

| Archivo | ID | Descripcion |
|---------|----|-------------|
| `01-editorial-clasico.json` | `editorial-clasico` | Portada, cabecera editorial, karaoke central, acordes, espectro y forma de onda |
| `02-vinilo-acordes.json` | `vinilo-acordes` | Vinilo giratorio sobre visualizador radial y panel horizontal de acordes |
| `03-vertical-social.json` | `vertical-social` | Disposicion vertical `9:16` / `4:5` dentro de zonas seguras para TikTok, Reels y Shorts |
| `04-karaoke-cinematografico.json` | `karaoke-cinematografico` | Letra de gran tamano centrada sobre portada difuminada |
| `05-estudio-musico.json` | `estudio-musico` | Diagrama grande de guitarra/ukelele/piano, acorde siguiente y onda completa |
| `06-cuadrado-album.json` | `cuadrado-album` | Caratula circular centrada con anillo armonico, optimizada para `1:1` |

---

## Crear una plantilla nueva desde la aplicacion

Este metodo no requiere editar el repositorio y sirve para probar o usar disenos propios de inmediato en tu navegador:

1. Abre el **Estudio de Video Musical** y ve a **Diseño y Capas -> Formato y Plantillas**.
2. Pulsa **Esquema base** para descargar el archivo inicial `plantilla-video-cancionero.json`.
3. Abre el archivo en cualquier editor de texto:
   * Cambia `id` por un identificador unico en minusculas y guiones (por ejemplo `"mi-acustico-vertical"`).
   * Cambia `name` y `description` por el nombre y resumen que veras en la galeria.
   * Ajusta las coordenadas `frame` de cada capa, sus `aspectOverrides` y los valores por defecto en `defaults`.
4. Pulsa **Importar JSON** en el estudio y selecciona tu archivo editado.
5. Si el esquema es valido, la plantilla se guarda en tu navegador, se aplica inmediatamente al lienzo y genera su miniatura esquematica automatica.

> Para editar una plantilla importada, modifica tu archivo `.json` local manteniendo el mismo `id` y vuelve a importarlo: reemplazara la version anterior.

---

## Agregar o modificar plantillas en el codigo fuente

Para incorporar una plantilla de forma permanente en el proyecto o personalizar las seis incluidas:

### Anadir una plantilla nueva

1. Crea un archivo nuevo en `src/lib/video/templates/`, siguiendo la convencion numerica de orden de aparicion, por ejemplo:
   `src/lib/video/templates/07-acustico-nocturno.json`
2. Asegurate de usar un `id` unico que no colisione con las plantillas existentes.
3. Ejecuta las pruebas automaticas del proyecto para comprobar que el esquema JSON y las capas para horizontal, cuadrado y vertical se validan correctamente:

```bash
npm test
```

4. Al ejecutar `npm run dev` o `npm run build`, la nueva plantilla aparecera automaticamente en la lista de **Plantillas de Disposición (JSON)**.

### Modificar una plantilla existente

1. Abre el archivo correspondiente en `src/lib/video/templates/` (por ejemplo `03-vertical-social.json`).
2. Ajusta `defaults`, `background`, `frame` o `aspectOverrides` de las capas.
3. Ejecuta `npm test` para verificar que ninguna coordenada queda fuera del rango `0..1` ni con ancho o alto igual o menor a `0`.

---

## Estructura completa del esquema JSON

Un archivo de plantilla sigue el esquema `cancionero-video-template/v1`:

### Propiedades de nivel raiz

| Campo | Tipo | Obligatorio | Descripcion |
|-------|------|-------------|-------------|
| `$schema` | `string` | Recomendado | Debe ser `"cancionero-video-template/v1"` |
| `id` | `string` | Si | Identificador unico de la plantilla (sin espacios) |
| `name` | `string` | Si | Nombre visible en la galeria de plantillas |
| `description` | `string` | No | Descripcion breve mostrada debajo del titulo |
| `version` | `string` | No | Version semantica (por defecto `"1.0.0"`) |
| `author` | `string` | No | Nombre opcional del creador de la plantilla |
| `supportedAspects` | `AspectRatioId[]` | No | Lista informativa de formatos soportados. Valores validos: `"16:9"`, `"16:10"`, `"4:3"`, `"1:1"`, `"4:5"`, `"9:16"` |
| `defaults` | `object` | No | Ajustes aplicados automaticamente al seleccionar la plantilla |
| `background` | `object` | No | Configuracion del fondo, desenfoque, particulas y vineta |
| `layers` | `array` | Si | Lista no vacia de capas graficas que componen el fotograma |

### Bloque `defaults`

Todos los campos son opcionales; si se omiten, se conserva la configuracion actual del usuario:

| Campo | Valores permitidos |
|-------|--------------------|
| `themeId` | `"warm-amber"`, `"midnight"`, `"classic-vinyl"`, `"emerald-folk"`, `"deep-space"`, `"crimson-stage"`, `"paper-editorial"`, `"album-palette"`, `"cover-art"` |
| `effect` | `"spectrum-bars"`, `"dual-mirror-bars"`, `"wave-ribbon"`, `"circular-orb"`, `"pulse-ring"`, `"particle-burst"`, `"acoustic-minimal"` |
| `fontStyle` | `"serif"`, `"playfair"`, `"cormorant"`, `"sans"`, `"dm-sans"`, `"oswald"`, `"mono"` |
| `align` | `"left"`, `"center"`, `"right"` |
| `coverShape` | `"square"`, `"rounded"`, `"circle"`, `"vinyl-disc"`, `"vinyl-sleeve"` |
| `showCover` | `boolean` |
| `showMetadata` | `boolean` |
| `showChords` | `boolean` |
| `showChordDiagram` | `boolean` |
| `showWaveform` | `boolean` |
| `showProgress` | `boolean` |
| `showSectionBadge` | `boolean` |

### Bloque `background`

| Campo | Tipo | Por defecto | Descripcion |
|-------|------|-------------|-------------|
| `mode` | `"theme" \| "cover-blur" \| "theme-or-cover-blur"` | `"theme-or-cover-blur"` | `"cover-blur"` fuerza la portada difuminada cuando hay imagen; `"theme"` usa el gradiente de tema; `"theme-or-cover-blur"` usa imagen si el usuario elige `cover-art` o `custom-image` |
| `coverBlurPx` | `number` | `48` | Radio base de desenfoque (escalado segun ancho del lienzo) |
| `scrimOpacity` | `number` (`0..1`) | `0.68` | Opacidad de la capa oscura sobre la imagen de fondo para garantizar legibilidad |
| `particles` | `boolean` | `true` | Activa o desactiva particulas ambientales flotantes (se omiten en temas claros como `paper-editorial`) |
| `vignette` | `boolean` | `true` | Activa o desactiva el vinetado radial oscuro en los bordes |

---

## Sistema de coordenadas y adaptacion por formato

### Coordenadas normalizadas (`frame`)

Cada capa define su rectangulo mediante valores normalizados entre `0` y `1` relativos al tamano actual del lienzo:

* `x`: Distancia desde el borde izquierdo (`0` = izquierda total, `0.5` = centro horizontal).
* `y`: Distancia desde el borde superior (`0` = arriba total).
* `w`: Ancho de la capa como fraccion del ancho total (`w > 0` y `x + w <= 1`).
* `h`: Alto de la capa como fraccion del alto total (`h > 0` y `y + h <= 1`).

### Orden de apilamiento (`zIndex`)

Las capas se ordenan de menor a mayor `zIndex` antes de dibujarse. Por ejemplo, puedes colocar un visualizador circular en `zIndex: 2` detras de una portada circular o vinilo en `zIndex: 3`.

### Adaptaciones por relacion de aspecto (`aspectOverrides`)

Una sola plantilla funciona en todos los formatos gracias a `aspectOverrides`. Puedes usar claves por **categoria de orientacion** o por **relacion de aspecto exacta**:

* **Categorias de orientacion**:
  * `"landscape"`: aplica a `16:9`, `16:10` y `4:3`
  * `"square"`: aplica a `1:1`
  * `"portrait"`: aplica a `4:5` y `9:16`
* **Claves exactas**: `"16:9"`, `"16:10"`, `"4:3"`, `"1:1"`, `"4:5"`, `"9:16"`.

**Regla de prioridad en `resolveTemplateLayers()`**:
1. Toma los valores base de la capa (`frame`, `align`, `valign`, `config`).
2. Si existe override para la orientacion (`landscape` / `square` / `portrait`), lo mezcla encima.
3. Si existe override para la proporcion exacta (por ejemplo `"4:3"` o `"9:16"`), lo mezcla con maxima prioridad.
4. Si el resultado tiene `"hidden": true`, la capa no se renderiza en ese formato.

Cada entrada dentro de `aspectOverrides` admite: `x`, `y`, `w`, `h`, `align`, `valign`, `hidden` y un objeto `config` parcial que se fusiona con `layer.config`.

---

## Tipos de capa y opciones de configuracion

Cada objeto del array `layers` tiene esta estructura comun:

```json
{
  "id": "identificador-capa",
  "type": "lyrics",
  "zIndex": 4,
  "frame": { "x": 0.08, "y": 0.30, "w": 0.84, "h": 0.30 },
  "align": "center",
  "valign": "middle",
  "visibleIf": { "requiresChords": true },
  "config": {},
  "aspectOverrides": {}
}
```

### Condiciones de visibilidad (`visibleIf`)

Permite ocultar automaticamente una capa si no existe el dato necesario:

* `requiresCover`: Boolean; reservado para capas ligadas a portada.
* `requiresChords`: Boolean; oculta la capa de acordes si la cancion no tiene acordes ni tonalidad.
* `requiresWaveform`: Boolean; marca dependencia de forma de onda.
* `requiresAlbum`: Boolean; marca dependencia de album asociado.

*(Nota: Ademas, el usuario puede apagar `cover`, `metadata`, `chords`, `waveform` y `progress` desde los interruptores de **Capas y Acordes**).*

### Configuracion especifica por `type`

#### 1. `cover` — Portada del disco

Dibuja la portada del album (o una caratula tipografica con iniciales si no hay imagen).

| Clave `config` | Tipo | Por defecto | Descripcion |
|----------------|------|-------------|-------------|
| `shape` | `"square" \| "rounded" \| "circle" \| "vinyl-disc" \| "vinyl-sleeve"` | Valor elegido por el usuario | Fuerza una forma concreta de portada para esta plantilla |
| `spinWhenPlaying` | `boolean` | `true` en `vinyl-disc` y `vinyl-sleeve` | Hace girar la portada o disco durante la reproduccion |
| `radius` | `number` | Proporcional | Radio de esquina en px cuando `shape` es `"rounded"` |
| `shadow` | `boolean` | `true` | Proyecta sombra debajo de la caratula |
| `border` | `boolean` | `true` | Dibuja borde sutil del color de superficie |

#### 2. `metadata` — Informacion de cancion y album

Renderiza los campos activados por el usuario (`title`, `artist`, `albumTitle`, `year`, `trackNumber`, `genre`, `key`, `tempo`, `timeSignature`, `tuning`, `notes`, `watermark`) adaptados al ancho y alto del rectangulo.

| Clave `config` | Tipo | Descripcion |
|----------------|------|-------------|
| `layout` | `"editorial-header" \| "compact-center"` | Estilo editorial o centrado compacto |
| `showWatermark` | `boolean` | Permite mostrar la marca de agua junto al titulo cuando `align` es `"left"` |

#### 3. `lyrics` — Letra sincronizada (Karaoke)

Muestra el verso anterior, el verso activo con barrido progresivo de color (`lineProgress`) y el verso siguiente cuando hay altura suficiente.

| Clave `config` | Tipo | Por defecto | Descripcion |
|----------------|------|-------------|-------------|
| `mode` | `"karaoke-line"` | `"karaoke-line"` | Modo de karaoke linea a linea |
| `contextLines` | `number` | `1` | Numero de lineas de contexto |
| `fontScale` | `number` | `1.0` | Multiplicador interno de tamano de fuente (se combina con el deslizador del usuario) |
| `showInlineChords` | `boolean` | `false` | Si es `true` y los acordes estan activos, dibuja los acordes del verso justo encima de la linea activa |

#### 4. `chords` — Acordes play-along y diagramas

Muestra el acorde actual, el diagrama de trastes o teclado (Guitarra/Ukelele/Teclado segun selector del usuario), el acorde siguiente y la barra de transicion temporal.

| Clave `config` | Tipo | Por defecto | Descripcion |
|----------------|------|-------------|-------------|
| `showDiagram` | `boolean` | `true` | Permite ocultar el diagrama dentro de esta plantilla para dejar solo una insignia compacta |
| `showNextChord` | `boolean` | `true` | Muestra el siguiente acorde |
| `showTransitionBar` | `boolean` | `true` | Dibuja la barra de cuenta atras al siguiente cambio |
| `layout` | `"horizontal" \| "vertical"` | Automatico segun proporcion del `frame` | Fuerza disposicion en dos columnas o apilada verticalmente |

#### 5. `visualizer` — Espectro y animacion reactiva

Renderiza el algoritmo de visualizacion elegido por el usuario (`spectrum-bars`, `dual-mirror-bars`, `wave-ribbon`, `circular-orb`, `pulse-ring`, `particle-burst` o `acoustic-minimal`) recortado dentro del `frame`.

#### 6. `waveform` — Forma de onda completa

Dibuja las barras RMS de toda la cancion, coloreando hasta la posicion de reproduccion actual y dibujando el cursor vertical.

| Clave `config` | Tipo | Por defecto | Descripcion |
|----------------|------|-------------|-------------|
| `mirror` | `boolean` | `true` | `true` dibuja onda simetrica arriba/abajo; `false` la dibuja apoyada en la base |
| `barWidth` | `number` | Automatico | Ancho orientativo de barra |
| `gap` | `number` | Automatico | Separacion orientativa entre barras |

#### 7. `progress` — Tiempo, progreso y seccion

Muestra la barra de progreso, el tiempo actual / duracion total (`mm:ss / mm:ss`) y el nombre de la seccion musical activa.

| Clave `config` | Tipo | Por defecto | Descripcion |
|----------------|------|-------------|-------------|
| `showTime` | `boolean` | `true` | Muestra el contador `actual / total` |
| `showSection` | `boolean` | `true` | Muestra el nombre de la seccion actual a la izquierda |
| `style` | `"bar"` | `"bar"` | Estilo visual de la barra |

---

## Ejemplo completo comentado

El siguiente ejemplo define una plantilla adaptada tanto a YouTube `16:9` como a Reels/TikTok `9:16` y cuadrado `1:1` (puedes guardarla como `src/lib/video/templates/07-sesion-acustica.json` o importarla desde la interfaz):

```json
{
  "$schema": "cancionero-video-template/v1",
  "id": "sesion-acustica",
  "name": "Sesión Acústica",
  "description": "Portada lateral con letra centrada, diagrama inferior de guitarra y onda espejo.",
  "version": "1.0.0",
  "author": "Tu Nombre",
  "supportedAspects": ["16:9", "16:10", "4:3", "1:1", "4:5", "9:16"],
  "defaults": {
    "themeId": "warm-amber",
    "effect": "wave-ribbon",
    "fontStyle": "cormorant",
    "align": "center",
    "coverShape": "rounded",
    "showCover": true,
    "showMetadata": true,
    "showChords": true,
    "showChordDiagram": true,
    "showWaveform": true,
    "showProgress": true,
    "showSectionBadge": true
  },
  "background": {
    "mode": "theme-or-cover-blur",
    "coverBlurPx": 52,
    "scrimOpacity": 0.7,
    "particles": true,
    "vignette": true
  },
  "layers": [
    {
      "id": "cover",
      "type": "cover",
      "zIndex": 2,
      "frame": { "x": 0.06, "y": 0.12, "w": 0.22, "h": 0.39 },
      "align": "center",
      "valign": "middle",
      "config": { "shape": "rounded", "radius": 18, "shadow": true, "border": true },
      "aspectOverrides": {
        "square": { "x": 0.07, "y": 0.08, "w": 0.28, "h": 0.28 },
        "portrait": { "x": 0.26, "y": 0.11, "w": 0.48, "h": 0.24 }
      }
    },
    {
      "id": "metadata",
      "type": "metadata",
      "zIndex": 3,
      "frame": { "x": 0.32, "y": 0.12, "w": 0.62, "h": 0.16 },
      "align": "left",
      "valign": "top",
      "config": { "layout": "editorial-header", "showWatermark": true },
      "aspectOverrides": {
        "square": { "x": 0.39, "y": 0.09, "w": 0.54, "h": 0.26 },
        "portrait": { "x": 0.08, "y": 0.37, "w": 0.84, "h": 0.10, "align": "center" }
      }
    },
    {
      "id": "lyrics",
      "type": "lyrics",
      "zIndex": 4,
      "frame": { "x": 0.32, "y": 0.31, "w": 0.62, "h": 0.32 },
      "align": "center",
      "valign": "middle",
      "config": { "mode": "karaoke-line", "fontScale": 1.05, "showInlineChords": true },
      "aspectOverrides": {
        "square": { "x": 0.07, "y": 0.39, "w": 0.86, "h": 0.25 },
        "portrait": { "x": 0.08, "y": 0.49, "w": 0.84, "h": 0.22 }
      }
    },
    {
      "id": "chords",
      "type": "chords",
      "zIndex": 5,
      "frame": { "x": 0.06, "y": 0.55, "w": 0.22, "h": 0.26 },
      "visibleIf": { "requiresChords": true },
      "config": { "showDiagram": true, "showNextChord": true, "showTransitionBar": true },
      "aspectOverrides": {
        "square": { "x": 0.07, "y": 0.66, "w": 0.38, "h": 0.18, "config": { "layout": "horizontal" } },
        "portrait": { "x": 0.08, "y": 0.72, "w": 0.84, "h": 0.13, "config": { "layout": "horizontal" } }
      }
    },
    {
      "id": "visualizer",
      "type": "visualizer",
      "zIndex": 3,
      "frame": { "x": 0.32, "y": 0.66, "w": 0.62, "h": 0.15 },
      "aspectOverrides": {
        "square": { "x": 0.48, "y": 0.66, "w": 0.45, "h": 0.18 },
        "portrait": { "hidden": true }
      }
    },
    {
      "id": "waveform",
      "type": "waveform",
      "zIndex": 4,
      "frame": { "x": 0.06, "y": 0.84, "w": 0.88, "h": 0.06 },
      "config": { "mirror": true },
      "aspectOverrides": {
        "portrait": { "x": 0.08, "y": 0.865, "w": 0.84, "h": 0.04 }
      }
    },
    {
      "id": "progress",
      "type": "progress",
      "zIndex": 6,
      "frame": { "x": 0.06, "y": 0.915, "w": 0.88, "h": 0.05 },
      "config": { "showTime": true, "showSection": true, "style": "bar" },
      "aspectOverrides": {
        "portrait": { "x": 0.08, "y": 0.915, "w": 0.84, "h": 0.04 }
      }
    }
  ]
}
```

### Consejos de diseno para plantillas verticales (`9:16` y `4:5`)

* Deja un margen superior minimo de `y >= 0.10` y margen inferior libre desde `y <= 0.84` (o usa `y <= 0.95` solo para la barra fina de progreso) para no quedar tapado por el titulo, la descripcion y los iconos laterales de TikTok, Reels y Shorts.
* Activa **Zonas seguras** en el visor del estudio para comprobar visualmente el encaje en `9:16` y `4:5`.
* Para la capa `chords` en movil, si la altura de la caja es menor a `72px` o la anchura menor a `110px` (o si configuras `"showDiagram": false`), el motor muestra automaticamente una banda compacta con el acorde actual, el siguiente y la barra de cambio.

---

## Validacion y resolucion de errores

Al importar un archivo o ejecutar `npm test`, `validateTemplateSpec()` comprueba:

| Mensaje de error | Causa y solucion |
|------------------|------------------|
| `El archivo JSON debe ser un objeto válido.` | Error de sintaxis JSON (comas sobrantes, comillas simples, etc.). Verifica el JSON con un validador |
| `Falta el campo obligatorio "id"` | Anade una propiedad `"id"` de texto no vacia |
| `Falta el campo obligatorio "name"` | Anade una propiedad `"name"` descriptiva |
| `La plantilla debe incluir un array "layers" con al menos una capa.` | Define `"layers": [ ... ]` con al menos un elemento |
| `La capa #N tiene un tipo inválido` | El campo `"type"` debe ser uno de: `cover`, `metadata`, `lyrics`, `chords`, `visualizer`, `waveform`, `progress` |
| `La capa "..." requiere "frame": { x, y, w, h } numérico (0..1).` | Asegurate de incluir `x`, `y`, `w` y `h` como numeros dentro de `frame` |

---

## Vease Tambien

* [Estudio de Video Musical](VIDEO_VISUALIZER.md) - Guia completa de uso, formatos y exportacion
* [Manual de Usuario](../getting-started/MANUAL_USUARIO.md) - Guia general de la aplicacion
* `src/lib/video/templateRegistry.ts` - Validador, registro automatico y resolucion de `aspectOverrides`
* `src/lib/video/canvasRenderer.ts` - Implementacion exacta de cada tipo de capa
