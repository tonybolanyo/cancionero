# Capítulo 3: Cromagramas (PCP / HPCP) y Detección de Tonalidad y Escala

> **Navegación:** [← Capítulo 2: Tempo, Onsets y Compás](02-deteccion-tempo-bpm-y-pulso.md) · [Índice](README.md) · [Capítulo 4: Acordes y Viterbi →](04-deteccion-acordes-y-viterbi.md) · [Glosario](glosario.md)

---

## 1. De la Frecuencia a la Clase de Altura (*Chroma* / PCP)

En la música occidental temperada de 12 tonos, dos frecuencias separadas por una octava (factor $2:1$, por ejemplo $A_2 = 110\text{ Hz}$, $A_3 = 220\text{ Hz}$ y $A_4 = 440\text{ Hz}$) comparten identidad armónica funcional: pertenecen a la misma **clase de altura** (*pitch class*).

El concepto de **hélice tonal** (Shepard, 1982) descompone la altura musical en dos dimensiones ortogonales:
- **Altura (*Pitch Height*):** dimensión lineal ascendente (grave $\to$ agudo, número MIDI).
- **Croma (*Pitch Class*):** dimensión circular periódica de 12 posiciones:
  $$\mathcal{C} = \{\text{C}, \text{C\#}, \text{D}, \text{D\#}, \text{E}, \text{F}, \text{F\#}, \text{G}, \text{G\#}, \text{A}, \text{A\#}, \text{B}\}$$

Un **Cromagrama** o **PCP (*Pitch Class Profile*, Fujishima 1999)** proyecta toda la energía espectral de una ventana temporal sobre un vector de 12 componentes $\mathbf{c} \in [0, 1]^{12}$, colapsando las octavas:

$$c[p] = \sum_{m \equiv p \pmod{12}} E(m), \qquad p \in \{0, 1, \dots, 11\}$$

Esta **invariancia de octava** convierte al cromagrama en la representación fundamental tanto para detectar la **tonalidad** como para clasificar **acordes** y medir **auto-similitud estructural**.

---

## 2. Arquitectura Dual de Cromagramas en la Aplicación

La aplicación implementa dos motores complementarios de extracción cromática, diseñados para cooperar y servir de respaldo mutuo.

```mermaid
flowchart TD
    PCM["Señal PCM Mono + A4 Calibrada"] --> Branch{"¿Essentia WASM disponible?"}
    Branch -- "Sí (keyAnalysis.worker.ts)" --> E1["Windowing -> Spectrum (N=4096)"]
    E1 --> E2["SpectralPeaks (hasta 60 picos, 25-3500 Hz)"]
    E2 --> E3["HPCP (Harmonic Pitch Class Profile)<br/>+ KeyExtractor (perfil 'bgate')"]
    Branch -- "Fallback / Complemento (chroma.ts)" --> G1["Supresión de Onsets (Mejora E)<br/>applyOnsetMask()"]
    G1 --> G2["Goertzel Multi-banda (MIDI 27-87)"]
    G2 --> G3["Banda Grave (40-180 Hz)<br/>Banda Media (180-1200 Hz)<br/>Banda Alta (600-2000 Hz)"]
    G3 --> G4["Promediado Ponderado por RMS<br/>+ Correlación Krumhansl-Schmuckler"]
```

### 2.1 HPCP (*Harmonic Pitch Class Profile*) en Essentia.js WASM (`keyAnalysis.worker.ts`)
El **HPCP** (Gómez, 2006) mejora el PCP ingenuo de Fujishima en cuatro aspectos decisivos, implementados dentro del binario C++/WASM de `Essentia.js`:

1. **Extracción de Picos Espectrales (`SpectralPeaks`):** En lugar de sumar todos los *bins* de la FFT (lo que incluye ruido de fondo y valles espectrales), identifica máximos locales reales e interpola parabólicamente su frecuencia y magnitud.
2. **Ponderación por Función Coseno Elevado:** Cada pico no cae de golpe en un solo semitono; contribuye mediante una ventana $\cos^2$ centrada en la frecuencia exacta del pico, tolerando vibrato y desafinaciones leves.
3. **Suma Armónica (*Harmonic Contribution*):** Cada pico espectral aporta peso no solo a su clase de altura fundamental, sino también ponderado decrecientemente a los subarmónicos compatibles, reforzando la tónica frente a sobretonos aislados.
4. **Corrección de Desafinación (`averageDetuningCorrection: true`):** Estima el desvío respecto a $440\text{ Hz}$ y desplaza la rejilla de referencia antes de proyectar los 12 *bins*.

En `keyAnalysis.worker.ts`, el análisis global para tonalidad procesa hasta **45 segundos representativos** (saltando el 10 % inicial si la canción supera 45 s para evitar intros atípicas o ruido inicial) con `frameSize = 4096` y `hopSize = 4096`.

### 2.2 Cromagrama Goertzel Multi-banda con Supresión Percusiva (`src/lib/audio/chroma.ts`)
En paralelo, `chroma.ts` implementa un extractor en TypeScript puro con mejoras específicas para música popular acústica y eléctrica:

1. **Supresión de Transitorios Percusivos (*Mejora E* — `detectOnsets` y `applyOnsetMask`):**
   Los golpes de caja, bombo y rasgueos secos generan energía de banda ancha (*impulsos blancos*) que contaminan uniformemente los 12 *bins* del cromagrama.
   - `detectOnsets()` calcula la envolvente RMS en saltos de $\sim 23.2\text{ ms}$ y marca un ataque cuando $E[i] > 1.5 \cdot E[i-1]$ y $E[i] > 0.5 \cdot \bar{E}$.
   - `applyOnsetMask()` atenúa la señal alrededor de cada ataque con una envolvente exponencial suave (reducción de hasta el $70\%$ en el centro del ataque):
     $$g[i] = \max\left(0.3,\; 1.0 - 0.7 \cdot e^{-|i - i_{\text{onset}}| / 5}\right)$$
   De este modo se preserva el *sustain* tonal del acorde mientras se suprime el chasquido inarmónico de la percusión.
2. **Descomposición en Tres Bandas (`computeTripleBandFrameChroma`):**
   - **Banda Grave (`bassChroma`, 40–180 Hz):** Exclusiva para el bajo fundamental e inversiones ([Capítulo 5](05-deteccion-bajo-e-inversiones.md)).
   - **Banda Media (`midChroma`, 180–1200 Hz):** Aísla la tríada armónica central libre del retumbo subgrave.
   - **Banda Alta (`highChroma`, 600–2000 Hz):** Captura armónicos superiores y voicings agudos de guitarra cuando supera umbrales de tonalidad (`highPeakToMean >= 2.2`).
3. **Normalización por máximo ($\ell_\infty$):** Cada vector de 12 elementos se divide por su componente máximo para representar la forma relativa del perfil cromático independientemente del volumen.

---

## 3. Detección de Tonalidad (*Key Detection*) y Escala

Una vez obtenido el perfil cromático global de la pieza $\mathbf{c} \in \mathbb{R}^{12}$, ¿cómo decide el algoritmo si la canción está en **Do mayor**, **La menor** o **Fa# menor**?

### 3.1 Perfiles Psicoacústicos de Krumhansl-Schmuckler (`keyDetection.ts`)
En 1990, Carol Krumhansl y Mark Schmuckler realizaron experimentos de *probe-tone*: tras escuchar una cadencia tonal, los oyentes puntuaban de 1 a 7 qué tan bien «encajaba» cada una de las 12 notas cromáticas. De ahí surgieron los célebres **perfiles tonales K-S**, presentes literalmente en `src/lib/audio/keyDetection.ts`:

$$\mathbf{p}_{\text{mayor}} = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]$$

$$\mathbf{p}_{\text{menor}} = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]$$

Nótese la jerarquía tonal codificada en estos vectores (para tónica en índice 0):
- En **Mayor**: Tónica ($6.35$) > Quinta ($5.19$) > Tercera mayor ($4.38$) > Cuarta ($4.09$) > Sexta ($3.66$).
- En **Menor**: Tónica ($6.33$) > Tercera menor ($5.38$) > Quinta ($4.75$) > Sexta menor ($3.98$).

El algoritmo en `detectKeyFromChroma()`:
1. Rota el cromagrama promedio (previamente ponderado por `rmsEnergy` en `averageWindowedChroma()` para que los silencios no distorsionen el perfil) para cada una de las $r \in \{0, \dots, 11\}$ posibles tónicas.
2. Calcula el **coeficiente de correlación de Pearson** entre el vector rotado $\mathbf{c}^{(r)}$ y cada perfil $\mathbf{p}$ (normalizando ambos a media 0 y varianza 1 — *z-score*):
   $$\rho(\mathbf{c}^{(r)}, \mathbf{p}) = \frac{\sum_{i=0}^{11} (c^{(r)}_i - \bar{c})(p_i - \bar{p})}{\sqrt{\sum_{i=0}^{11}(c^{(r)}_i - \bar{c})^2} \sqrt{\sum_{i=0}^{11}(p_i - \bar{p})^2}}$$
3. Evalúa los 24 candidatos (12 mayores + 12 menores) y elige el de mayor correlación.

### 3.2 El Perfil `'bgate'` de Essentia `KeyExtractor` (`keyAnalysis.worker.ts`)
El motor principal usa `essentia.KeyExtractor` con `profileType: 'bgate'`. El perfil **`bgate`** (diseñado por Emilia Gómez en la MTG-UPF y basado en **Beatles/Temperley** con compuerta espectral) fue optimizado específicamente sobre grabaciones reales polifónicas (no solo tonos puros de prueba), corrigiendo un sesgo clásico de Krumhansl-Schmuckler:
- En música grabada, las notas diatónicas contienen armónicos (especialmente la 5ª justa, 3ª armónica acústica), por lo que en el cromagrama real la 5ª aparece artificialmente inflada respecto a los experimentos de tonos puros de Krumhansl.
- Los perfiles `'temperley'` / `'bgate'` ponderan mejor el espectro armónico real de guitarra, piano y voz en música popular.

### 3.3 Extensión Modal y Funcional (`src/lib/music/harmonyEngine.ts`)
Aunque la detección automática de audio clasifica en el binario **Mayor / Menor** (estándar MIREX), el motor armónico teórico de la aplicación (`harmonyEngine.ts`) expande la tonalidad detectada a **7 modos**:
`major` (Jónico), `minor` (Eólico), `harmonic_minor`, `melodic_minor`, `dorian`, `mixolydian` y `phrygian`, generando tríadas diatónicas, cuatríadas, dominantes secundarias ($\text{V7/V}, \text{V7/vi}, \dots$) e intercambio modal ($\text{iv}, \text{bVII}, \text{bVI}, \text{bIII}$).

---

## 4. Puntos Fuertes, Debilidades y Opciones de Mejora

### Puntos Fuertes
- **Robustez frente a percusión (*Mejora E*):** La atenuación de *onsets* antes de calcular el cromagrama Goertzel reduce drásticamente el ruido cromático de batería y rasgueo.
- **Ponderación por RMS en `averageWindowedChroma()`:** Evita que secciones silenciosas o *fade-outs* ruidosos diluyan la tonalidad principal.
- **Perfil `'bgate'` en Essentia + K-S como respaldo:** Combina un estándar moderno para música popular polifónica con un modelo psicoacústico clásico sin dependencias externas.

### Puntos Débiles
1. **Confusión de Tonalidad Relativa y Paralela (ej. `C` vs `Am`, `G` vs `Em`):** Dado que Do mayor y La menor comparten exactamente las mismas 7 clases de altura ($\{C, D, E, F, G, A, B\}$), sus perfiles globales en el promedio de 45 s son muy cercanos. Si una canción en La menor pasa mucho tiempo en el acorde de Do mayor o Fa mayor, el extractor global puede confundirse.
2. **Sordera a la Modulación y Tonalidad Local:** `KeyExtractor` devuelve **una sola tonalidad global** sobre los primeros 45 segundos. Canciones que modulan un semitono o tono arriba en el último estribillo, o que tienen estrofa en menor y estribillo en relativo mayor, recibirán un *prior* tonal incorrecto durante la decodificación de acordes ([Capítulo 4](04-deteccion-acordes-y-viterbi.md)) en esa sección.
3. **Ausencia de Blanqueamiento Espectral (*Spectral Whitening*) / Compresión Logarítmica en `chroma.ts`:** `computeMidiBandPowers()` suma potencias lineales ($s_1^2 + s_2^2$) antes de normalizar. Sin compresión logarítmica ($\log(1 + \gamma \cdot P)$), una nota muy fuerte o un bajo saturado puede dominar todo el vector cromático ocultando las notas medias de la tríada.
4. **Falta de distinción automática de Modos (Dórico, Mixolidio, Frigio):** El análisis de audio fuerza todas las escalas a Mayor o Menor. Por ejemplo, una canción en *Re Dórico* (`Dm - G`) o *Sol Mixolidio* (`G - F - C`) suele diagnosticarse erróneamente como Do mayor o Re menor.

### Opciones de Mejora Posibles
1. **Compresión logarítmica y *Spectral Whitening* (LNCP / CRP):** Aplicar compresión logarítmica $\log(1 + C \cdot |X|)$ y blanqueamiento espectral (*spectral whitening*) o **CRP (*Chroma DCT-Reduced Log Pitch*, Müller & Ewert, 2010)** para descartar coeficientes cepstrales inferiores ligados al timbre del instrumento y ganar invarianza tímbrica.
2. **Detección de Tonalidad Local por Sección (Tonalidad Dinámica):** Ejecutar el detector de tonalidad por cada bloque estructural segmentado por SSM ([Capítulo 6](06-estructura-musical-y-analisis-avanzado.md)) o mediante ventana deslizante con suavizado HMM sobre los 24 estados tonales (Noland & Sandler, 2007), permitiendo modular el *keyPrior* de Viterbi en cada sección.
3. **Desempate por Cadencias y Nota del Bajo Inicial/Final:** En música pop/rock, el acorde sobre el primer *downbeat* estable y la nota del bajo en cadencias finales discriminan eficazmente entre relativas ($C$ vs $Am$) mucho mejor que el histograma promedio de 45 s.
4. **Perfiles Modales Extendidos (Temperley / Albrecht-Shanahan 2013):** Añadir plantillas de 12 bins para los modos Dórico, Mixolidio y Frigio como etapa de post-clasificación cuando los acordes detectados muestren presencia sostenida de $IV$ mayor en tonalidad menor (Dórico) o $bVII$ mayor en tonalidad mayor (Mixolidio).

---

**Siguiente capítulo:** [Capítulo 4: Reconocimiento de Acordes y Decodificación Viterbi (HMM) →](04-deteccion-acordes-y-viterbi.md)
