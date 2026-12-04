# Capítulo 6: Segmentación Estructural (SSM) y Análisis Híbrido con IA

> **Navegación:** [← Capítulo 5: Bajo e Inversiones](05-deteccion-bajo-e-inversiones.md) · [Índice](README.md) · [Capítulo 7: Comparativa, Fallos y Hoja de Ruta →](07-comparativa-limitaciones-y-hoja-de-ruta.md) · [Glosario](glosario.md)

---

## 1. Análisis de Forma Musical mediante Matriz de Auto-Similitud (SSM)

Más allá de los acordes individuales, comprender una canción exige detectar su **macro-estructura temporal**: dónde empieza la `Intro`, qué bloques se repiten como `Estrofa` o `Estribillo`, dónde aparece un `Puente` o solo `Instrumental`, y dónde cierra el `Outro`.

La aplicación resuelve este problema de forma 100 % determinista en `src/lib/audio/structure.ts` (ejecutado en un Web Worker dedicado: `src/workers/structureAnalysis.worker.ts`) aplicando el paradigma clásico introducido por **Jonathan Foote (2000)** y sistematizado por **Meinard Müller (2015)**.

```mermaid
flowchart LR
    W["WindowedChroma[] + RMS"] --> P["1. Pooling a <= 240 frames<br/>+ Normalización L2 y Percentil 95 RMS"]
    P --> G["2. Suavizado Gaussiano de Textura<br/>(evita cortes en cada cambio de acorde)"]
    G --> SSM["3. Matriz de Auto-Similitud NxN<br/>(58% Armonía + 42% Dinámica)<br/>+ Realce Diagonal"]
    SSM --> Nov["4. Curva de Novedad<br/>(Kernel Tablero de Ajedrez de Foote)"]
    Nov --> Peak["5. Selección de Picos por Prominencia<br/>+ Ajuste a Downbeats / Beats"]
    Peak --> Clust["6. Matriz de Similitud entre Segmentos<br/>(Trayectoria 8 pasos + Media + RMS)"]
    Clust --> Label["7. Etiquetado Funcional<br/>(Intro, Estrofa, Estribillo, Puente, Instrumental, Outro)"]
```

---

## 2. Construcción de la Matriz de Auto-Similitud (`computeSelfSimilarityMatrix`)

### 2.1 Reducción de dimensionalidad y normalización robusta
Para que el cálculo de la matriz $N \times N$ sea instantáneo ($< 2\text{ ms}$, complejidad acotada), `prepareNormalizedFrames()` agrupa la secuencia de ventanas cromáticas a un máximo de $N \le 240$ tramas normalizadas:
- **Vector armónico:** Selecciona `midChroma` ($180\text{–}1200\text{ Hz}$) si contiene señal real (evitando que el bombo contamine la forma musical) y lo normaliza en norma euclídea ($\|\mathbf{c}_i\|_2 = 1$).
- **Dinámica robusta:** Normaliza la energía RMS dividiendo por el **percentil 95** (`refRms`) de toda la pista en lugar del máximo absoluto, evitando que un único pico de ruido o golpe aplaste la escala dinámica del resto de la canción.

### 2.2 Suavizado de Textura Armónica (*Texture Pooling*)
Si calculáramos la SSM directamente sobre acordes individuales, cada cambio de acorde dentro de una estrofa (p. ej. cada 2 segundos) crearía una discontinuidad en la matriz. Para detectar **secciones** (bloques de 8–20 s), `computeSelfSimilarityMatrix()` aplica primero un suavizado gaussiano temporal sobre los cromagramas con un radio de textura de hasta $4.5\text{ s}$ en canciones completas ($\ge 45\text{ s}$). Así, una estrofa con el bucle `Am - F - C - G` se convierte en una «paleta armónica homogénea».

### 2.3 Similitud Combinada y Realce Diagonal
Cada celda $S(i, j)$ de la matriz simétrica $N \times N$ combina similitud armónica (producto escalar de vectores L2-normalizados = similitud coseno) y similitud dinámica:

$$S(i, j) = 0.58 \cdot \langle \tilde{\mathbf{c}}_i, \tilde{\mathbf{c}}_j \rangle + 0.42 \cdot \left(1 - |\tilde{r}_i - \tilde{r}_j|\right)$$

Posteriormente se aplica un **suavizado a lo largo de las diagonales** (`lagRadius = 2` cuando $N \ge 16$):

$$\tilde{S}(i, j) = \frac{1}{|D|}\sum_{d=-r}^{r} S(i+d,\, j+d)$$

En una SSM, los bloques homogéneos aparecen como **cuadrados brillantes sobre la diagonal principal**, mientras que las secciones repetidas en instantes distintos (como Estribillo 1 y Estribillo 2) forman **franjas paralelas a la diagonal** (*path-like structures*), que este filtro realza notablemente.

---

## 3. Detección de Fronteras: Kernel Tablero de Ajedrez de Foote (`computeCheckerboardNovelty`)

¿Cómo se localiza el instante exacto donde termina una sección homogénea y empieza otra diferente?
Foote (2000) demostró que deslizar un **kernel en tablero de ajedrez** (*checkerboard kernel*) de tamaño $2M \times 2M$ ponderado por una campana gaussiana a lo largo de la diagonal principal de la SSM mide la **novedad estructural** $\mathcal{N}(k)$:

$$K(u, v) = \operatorname{sgn}(u \cdot v) \cdot \exp\left(-\frac{u^2 + v^2}{2\sigma^2}\right), \qquad u, v \in [-M, M]$$

- Los cuadrantes diagonales ($u<0, v<0$ y $u>0, v>0$) tienen signo **positivo ($+1$)** $\implies$ miden la auto-similitud *interna* del bloque pasado y del bloque futuro.
- Los cuadrantes fuera de la diagonal ($u<0, v>0$ y $u>0, v<0$) tienen signo **negativo ($-1$)** $\implies$ miden la similitud *cruzada* entre el bloque pasado y el futuro.

Cuando el kernel cruza la frontera entre dos secciones diferentes, la auto-similitud interna es alta ($\approx 1$) y la cruzada es baja, produciendo un **pico agudo en la curva de novedad**. En `structure.ts`:
- El ancho medio del kernel $M$ se calibra a escala de frase/sección ($\sim 8\text{–}12\text{ s}$ en canciones completas).
- Se seleccionan picos que superen un umbral adaptativo ($\bar{\mathcal{N}} + 0.22\,\sigma_{\mathcal{N}}$, mínimo $0.22$) y una **prominencia topográfica** mínima ($0.22$), aplicando supresión no máxima (*greedy NMS*) para garantizar una duración mínima de sección (`minSectionSec` $\approx 8\text{–}12\text{ s}$).
- Finalmente, `snapTimeToGrid()` alinea cada frontera detectada al *downbeat* más cercano (tolerancia $1.25\text{ s}$) o al *beat* ($0.6\text{ s}$).

---

## 4. Agrupamiento de Repeticiones y Etiquetado Funcional

Una vez segmentada la canción en $K$ bloques, el sistema debe decidir qué bloques son repeticiones de la misma parte y qué nombre musical asignarles.

### 4.1 Perfil de Trayectoria Temporal (`buildSegmentProfile` y `computeSegmentSimilarity`)
Dos secciones distintas (por ejemplo, Estrofa `C - G - Am - F` y Estribillo `F - C - G - Am`) usan exactamente los mismos 4 acordes y tendrían casi idéntico cromagrama promedio. Para distinguir el **orden de la progresión**, `buildSegmentProfile()` divide cada segmento en **8 pasos temporales secuenciales** (`trajectory[0..7]`) y `computeSegmentSimilarity()` compara las trayectorias paso a paso (permitiendo un desfase $\text{shift} \in \{-1, 0, +1\}$):

$$\text{Sim}_{\text{seg}}(A, B) = 0.45 \cdot \text{Sim}_{\text{trayectoria}} + 0.31 \cdot \text{Sim}_{\text{media}} + 0.24 \cdot \text{Sim}_{\text{RMS}}$$

Si $\text{Sim}_{\text{seg}}(A, B) \ge 0.78$, ambos segmentos se agrupan bajo el mismo `repetitionGroup`.

### 4.2 Heurísticas de Etiquetado (`Intro`, `Estrofa`, `Estribillo`, `Puente`, `Instrumental`, `Outro`)
1. **`Intro`:** Primer segmento si es más silencioso que el segundo ($< 86\%$) o que la media de la pista ($< 88\%$), o si es un bloque único y corto ($\le 32\%$ de la duración total).
2. **`Outro`:** Último segmento si decae en energía ($< 82\%$ del anterior y $< 88\%$ de la media) o si es un cierre único breve ($\le 28\%$).
3. **`Estribillo` (Coro):** Entre los grupos que se repiten $\ge 2$ veces en el cuerpo central, el grupo con **mayor energía RMS promedio** se etiqueta como `Estribillo`.
4. **`Estrofa`:** El resto de grupos repetidos (o el primer bloque principal del cuerpo).
5. **`Instrumental` vs. `Puente`:** Un segmento único que aparece después del primer $35\%$ de la canción se etiqueta como `Instrumental` si su energía cae por debajo del $78\%$ de la media, o como `Puente` si mantiene contraste armónico con energía alta.

---

## 5. Análisis Híbrido Opcional con IA Multimodal (`server.ts` + Gemini)

Cuando el usuario activa explícitamente `options.useServerAi` con sesión autorizada (`src/services/audioAnalysisService.ts` → `src/lib/audio/serverAudioClient.ts` → `server.ts`), la aplicación envía el archivo al endpoint `/api/analyze-audio` utilizando el SDK `@google/genai`.

A diferencia del motor DSP determinista:
- **Fortalezas de la IA multimodal:** Comprende contexto semántico global (distingue instrumentos, voz cantada vs. solo instrumental, convenciones de género y cifrados complejos como `add9` o compases libres sin batería).
- **Debilidades de la IA multimodal:** No calcula necesariamente marcas de tiempo cuantizadas al milisegundo desde la onda ni garantiza consistencia determinista entre ejecuciones, consume cuota de API, requiere conexión y latencia de subida, y depende de autorización del servidor.

Por ello, la arquitectura **Local-First DSP** es la vía principal, determinista, gratuita y offline, quedando la IA como complemento opcional.

---

## 6. Puntos Fuertes, Debilidades y Opciones de Mejora

### Puntos Fuertes
- **Velocidad $O(1)$ en práctica:** Al limitar la SSM a $N \le 240$ frames, el análisis estructural completo de un tema de 5 minutos toma apenas unos milisegundos en su Web Worker.
- **Trayectoria de 8 pasos:** Resuelve uno de los fallos clásicos de la segmentación por croma promedio: distinguir dos secciones que comparten los mismos 4 acordes en distinto orden.
- **Alineación a *downbeats*:** Las fronteras estructurales coinciden con inicios de compás reales.

### Puntos Débiles
1. **Sensibilidad insuficiente al timbre y la instrumentación:** La SSM usa únicamente Cromagrama + RMS. Si una canción mantiene exactamente la misma rueda de 4 acordes entre la Estrofa (solo guitarra y voz) y el Estribillo (entra batería completa, bajo y guitarra eléctrica) a un nivel de compresión masterizado (*loudness war*) donde el RMS apenas cambia entre secciones, la SSM puede no detectar la frontera o fusionar Estrofa y Estribillo.
2. **Etiquetado basado en RMS relativo:** El supuesto «Estribillo = sección repetida más fuerte» falla en canciones donde el puente o un solo de guitarra tiene más volumen que el estribillo, o en arreglos intimistas donde el estribillo es más suave que la estrofa.
3. **Umbral fijo de similitud (`0.78`):** En géneros con poca variación armónica (hip-hop, funk sobre un acorde, electrónica modal), todos los segmentos superan $0.78$ y colapsan en un solo grupo.

### Opciones de Mejora Posibles
1. **SSM Multifactorial (Croma + MFCC + Flujo Espectral):** Incorporar **MFCC** (*Mel-Frequency Cepstral Coefficients*, coeficientes $1\text{–}12$) en la matriz de auto-similitud junto al croma y la energía RMS. Los MFCC capturan la textura tímbrica (entrada de batería, distorsión, coros), detectando límites estructurales incluso sobre un mismo bucle armónico (Nieto & Bello, 2016 — *MSAF*).
2. **Clustering Espectral o *Laplacian Segmentation* (McFee & Ellis, 2014):** Sustituir el umbral duro (`0.78`) por descomposición espectral del Laplaciano de la SSM, que agrupa repeticiones de forma multiescala y robusta ante variaciones dinámicas.
3. **Detección de presencia vocal para distinguir `Instrumental` vs. `Estrofa`/`Puente`:** Evaluar la energía en el rango formántico vocal ($300\text{–}3400\text{ Hz}$) y la variabilidad espectral (*spectral flux* vocal o VAD neuronal ligero) para rellenar con precisión el campo `isVocal` sin depender únicamente de caídas de RMS.

---

**Siguiente capítulo:** [Capítulo 7: Síntesis Comparativa, Límites Teóricos y Hoja de Ruta hacia el Estado del Arte →](07-comparativa-limitaciones-y-hoja-de-ruta.md)
