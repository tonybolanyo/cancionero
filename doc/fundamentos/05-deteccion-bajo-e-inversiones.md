# Capítulo 5: Detección de Bajo, Acordes con Barra (*Slash Chords*) e Inversiones

> **Navegación:** [← Capítulo 4: Acordes y Viterbi](04-deteccion-acordes-y-viterbi.md) · [Índice](README.md) · [Capítulo 6: Estructura Musical (SSM) →](06-estructura-musical-y-analisis-avanzado.md) · [Glosario](glosario.md)

---

## 1. ¿Por qué un Cromagrama Estándar es Ciego a las Inversiones?

Un cromagrama clásico colapsa todas las octavas en 12 clases de altura. Por definición matemática, un acorde de **Do mayor en estado fundamental** (`C` = $\{C_3, E_3, G_3\}$), su **primera inversión** (`C/E` = $\{E_2, C_3, G_3\}$) y su **segunda inversión** (`C/G` = $\{G_2, C_3, E_3\}$) producen prácticamente el mismo vector cromático de 12 dimensiones $\{C, E, G\}$.

Sin embargo, musicalmente la diferencia es enorme:
- **Estado fundamental (`root`):** La nota más grave coincide con la fundamental del acorde (estabilidad máxima).
- **1ª inversión (`1st`):** La 3ª del acorde está en el bajo (ej. `C/E`, `D/F#`, intervalo de $3$ o $4$ semitonos). Muy usada para líneas melódicas suaves en el bajo (*voice leading*).
- **2ª inversión (`2nd`):** La 5ª está en el bajo (ej. `C/G`, `G/D`, intervalo de $6$, $7$ u $8$ semitonos). Frecuente en bajos alternados y cadencias.
- **3ª inversión (`3rd`):** La 7ª está en el bajo (ej. `G7/F`, `Am7/G`, intervalo de $10$ u $11$ semitonos).
- **Acorde con barra híbrido (`slash`):** El bajo ejecuta una nota pedal o de paso ajena a la tríada (ej. `G/C`, `F/G`).

Para distinguir estos casos, la aplicación desacopla el análisis en **bandas frecuenciales dedicadas** (`src/lib/audio/chroma.ts`) y aplica un **pipeline de validación temporal y contextual** (`src/lib/audio/chords.ts`).

---

## 2. Extracción Multibanda del Bajo (`computeDualBandFrameChroma` en `chroma.ts`)

En `src/lib/audio/chroma.ts`, en lugar de calcular un único espectro global, la señal se evalúa con filtros Goertzel en bandas separadas:

```mermaid
flowchart TD
    Frame["Ventana de Audio (Beat-sync o 1.5s)"] --> Bass["Banda Grave: 40-180 Hz<br/>(MIDI 27-53: ~E1 a F3)"]
    Frame --> Mid["Banda Media: 180-1200 Hz<br/>(Tríada armónica superior)"]
    Bass --> Check1{"¿Energía grave suficiente<br/>y tonalidad espectral >= umbral?"}
    Check1 -- "Sí" --> ScanBass["Escaneo ascendente desde MIDI más bajo:<br/>1er pico local >= 42% del máximo grave"]
    Check1 -- "No (ej. guitarra acústica)" --> Fallback["Respaldo Low-Mid: 180-370 Hz<br/>(F#3 a F#4, pico >= 38% lowMidMax)"]
    ScanBass --> Est["BassPitchEstimate<br/>(pitchClass, confidence, energyRatio, band)"]
    Fallback --> Est
    Mid --> Est
    Est --> Smooth["smoothBassEstimates()<br/>Votación temporal vecina"]
    Smooth --> Valid["isValidBassPitch() + resolveSlashChord()<br/>Umbrales por función armónica"]
    Valid --> Collapse["consolidateTransientSlashChords()<br/>y classifyChordInversion()"]
```

### 2.1 Detección Primaria en Banda Grave (40–180 Hz)
El rango $40\text{–}180\text{ Hz}$ cubre el registro fundamental del bajo eléctrico de 4/5 cuerdas ($B_0 \approx 30.9\text{ Hz}$, $E_1 = 41.2\text{ Hz}$ hasta $F\#3 \approx 185\text{ Hz}$), la mano izquierda del piano y las cuerdas graves de la guitarra.

El algoritmo ejecuta cuatro comprobaciones clave:
1. **Relación de energía grave/media (`energyRatio`):**
   $$\text{bassAmp} = \sqrt{P_{\max,\text{bass}}}, \qquad \text{midAmp} = \sqrt{P_{\max,\text{mid}}}, \qquad \text{energyRatio} = \frac{\text{bassAmp}}{\text{bassAmp} + \text{midAmp}}$$
   Exige que $\text{bassAmp} \ge 0.08 \cdot \text{midAmp}$ para descartar mezclas sin presencia real en graves.
2. **Comprobación de tonalidad espectral (*Peak-to-Mean Ratio*):** Un golpe seco de bombo o ruido de aire produce un espectro plano en toda la banda grave, mientras que un bajo afinado produce un pico estrecho. El código mide:
   $$\text{peakToMean} = \frac{P_{\max,\text{bass}}}{\bar{P}_{\text{bass}}}, \qquad \text{tonality} = \operatorname{clip}\left(\frac{\text{peakToMean} - 2.0}{7.5},\; 0,\; 1\right)$$
   Si $\text{peakToMean} < 2.0$ (golpe percusivo sordo), la tonalidad cae a $0$.
3. **Búsqueda ascendente del pico más grave (no del máximo global):** Un detalle crucial es que **no** toma simplemente la nota más fuerte en $40\text{–}180\text{ Hz}$ (que podría ser el 2º armónico del bajo o la fundamental de la guitarra en $E_3 = 164.8\text{ Hz}$). Escanea desde la nota MIDI más baja hacia arriba y selecciona el **primer pico local prominente** que alcance al menos el **$42\%$** del pico máximo en graves ($P[i] \ge 0.42 \cdot P_{\max,\text{bass}}$ y $P[i] \ge P[i\pm 1]$).
4. **Cálculo de confianza:** Combina tonalidad espectral ($60\%$) y fuerza relativa del pico elegido ($40\%$).

### 2.2 Respaldo Acústico en Banda *Low-Mid* (180–370 Hz)
¿Qué ocurre en una grabación de guitarra acústica sola o ukelele tocando `D/F#` con cejilla media o acorde abierto donde el $F\#3 = 185.0\text{ Hz}$ cae **justo por encima** del límite de $180\text{ Hz}$?
El motor incluye un respaldo inteligente (`band: 'low-mid'`, líneas 373–424 de `chroma.ts`):
- Si la banda $40\text{–}180\text{ Hz}$ no detectó ningún bajo válido (`pitchClass < 0`), inspecciona la región $180\text{–}370\text{ Hz}$ ($F\#3$ a $F\#4$).
- Exige $\text{midTonality} \ge 0.15$ y que la energía en $180\text{–}370\text{ Hz}$ represente al menos el $25\%$ del máximo de la banda media.
- Localiza el pico local más grave que supere $\max(0.38 \cdot P_{\max,\text{lowMid}}, 0.20 \cdot P_{\max,\text{mid}})$.
- Este mecanismo permite detectar correctamente inversiones acústicas como `D/F#` (verificado en `test/inversionAndPositionDetection.test.ts`).

---

## 3. Estabilización Temporal y Validación Musical (`chords.ts`)

Un detector de graves frame a frame sufriría continuos saltos por notas de paso de semicorchea o transitorios de bombo. Por ello, `chords.ts` aplica cuatro filtros secuenciales:

### 3.1 Suavizado Temporal por Vecindad (`smoothBassEstimates`)
Para cada ventana $i$, recoge votos ponderados por confianza en un radio de vecindad ($\pm 2$ frames si $\text{hop} < 0.35\text{ s}$, o $\pm 1$ ventana si el salto es mayor; peso $1.0$ en el centro y $0.7$ en vecinos). Si la confianza local es moderada ($< 0.72$) y los vecinos consensúan otra clase de altura, adopta el consenso vecino.

### 3.2 Validación de Duración y Pertenencia (*Mejora C*: `estimateBassNoteDuration` e `isValidBassPitch`)
- `estimateBassNoteDuration()` mide cuántas ventanas consecutivas se mantiene estable una nota del bajo ($\pm 1$ semitono para tolerar vibrato), clasificándola como **nota sostenida** (`isHeldTone > 300 ms`) o **transitoria/de paso** (`isTransient < 100 ms`).
- `isValidBassPitch()` rechaza notas transitorias menores de $100\text{ ms}$, exige confianza $\ge 0.42$ en banda `low-mid` (o `energyRatio >= 0.08` / `confidence >= 0.50` en banda `bass`) y exige confianza $\ge 0.65$ si la nota no pertenece al acorde.

### 3.3 Resolución Contextual con Umbrales Armónicos Escalonados (`resolveSlashChord`)
Una vez que el decodificador Viterbi ha determinado el acorde base (por ejemplo, `C`, `D` o `Am`), `resolveSlashChord()` decide si añadir `/Bajo` aplicando **cuatro niveles de exigencia musical** según el intervalo desde la fundamental del acorde:

| Relación del Bajo con el Acorde / Tonalidad | Ejemplo | Confianza Mínima (`bass` / `low-mid`) | Justificación Musical |
| :--- | :--- | :---: | :--- |
| **Igual a la fundamental** | `C` con bajo en `C` | *(Sin barra)* | Posición fundamental (`root`). |
| **Nota del acorde** (3ª, 5ª o 7ª) | `C/E`, `C/G`, `D/F#` | `0.36` / `0.42` | Inversión canónica (1ª, 2ª o 3ª); muy probable. |
| **Bajo caminante / pedal común** (m7, M7, 2ª, 4ª) | `Am/G`, `C/B`, `G/A`, `D/G` | `0.42` / `0.52` | Cliché armónico habitual en composición (*descending bassline*). |
| **Nota diatónica de la tonalidad** | `F/D`, `G/E` en Do mayor | `0.48` / `0.58` | Compatible con la escala detectada. |
| **Nota cromática ajena** | `C/F#` en Do mayor | `0.68` / `0.68` | Exige altísima certeza espectral para evitar falsos positivos. |

### 3.4 Consolidación de Fluctuaciones Breves (`consolidateTransientSlashChords`)
En estilos con bajo alternado (*country*, *folk*, *bossa nova*: `C -> C/G (0.5 s) -> C`), cambiar el cifrado cada medio compás ensucia la partitura. `consolidateTransientSlashChords()` colapsa cualquier *slash chord* más breve que `minSlashDurationSec` ($\approx \max(\text{minDurationSec}, 1.45 \cdot \text{beatSec})$) dentro del acorde padre adyacente (`C`), conservando intactas las inversiones sostenidas.

---

## 4. Clasificación de Inversión, Registro MIDI y Selección de *Voicing*

### 4.1 Clasificación Formal de Inversión (`classifyChordInversion`)
A partir del intervalo en semitonos $\Delta = (\text{bassPc} - \text{rootPc} + 12) \bmod 12$:
- $\Delta = 0$ o sin barra $\implies$ `'root'` (Estado fundamental).
- $\Delta \in \{3, 4\}$ (3ª menor o mayor) $\implies$ `'1st'` (1ª inversión).
- $\Delta \in \{6, 7, 8\}$ (5ª dim, justa o aum) $\implies$ `'2nd'` (2ª inversión).
- $\Delta \in \{10, 11\}$ (7ª menor o mayor) $\implies$ `'3rd'` (3ª inversión).
- Cualquier otro intervalo (2ª, 4ª, 6ª) $\implies$ `'slash'` (Acorde híbrido con bajo ajeno).

### 4.2 Estimación de Registro y Traste Base Sugerido (`estimateSuggestedBaseFretFromRegister`)
Más allá del bajo, `computeDualBandFrameChroma()` calcula dos descriptores de tesitura en el rango $40\text{–}1200\text{ Hz}$:
- **`lowestMidi`:** Nota MIDI prominente más grave (umbral $\ge 22\%$ del máximo global).
- **`centroidMidi`:** Centroide espectral ponderado por potencia en escala MIDI:
  $$\text{centroidMidi} = \frac{\sum_{m} m \cdot P(m)}{\sum_m P(m)} \quad (\text{para } P(m) \ge 0.10 \cdot P_{\max})$$
- **`spectralSpreadSemitones`:** Desviación estándar en semitonos respecto al centroide.

Con `lowestMidi` y `centroidMidi`, `enrichSegmentsWithVoicingContext()` toma la mediana robusta dentro de los frames centrales del segmento y `estimateSuggestedBaseFretFromRegister()` infiere el traste base aproximado en guitarra (1 a 12). Finalmente, `chordDictionaryService.ts` (`filterPositionsForChordBass`, `getBestDictionaryPositionIndex`) y `chordDiagrams.ts` (`resolveSongChordVoicings`) **filtran las posturas de guitarra cuya cuerda más grave no coincida con la nota del bajo** (p. ej., nunca usarán el `D` abierto `[-1,-1,0,2,3,2]` para representar `D/F#`) y priorizan digitaciones cercanas al registro acústico real detectado.

---

## 5. Puntos Fuertes, Debilidades y Opciones de Mejora

### Puntos Fuertes
- **Arquitectura dual `40–180 Hz` + respaldo `180–370 Hz`:** Funciona tanto en producciones modernas con bajo eléctrico/sintetizado como en grabaciones acústicas de guitarra o piano solista.
- **Protección contra golpes de bombo:** El criterio de tonalidad *peak-to-mean* y el umbral de duración evitan confundir un bombo afinado en Sol con un acorde invertido constante.
- **Integración integral hasta el diagrama de instrumento:** La inversión detectada no es meramente informativa; condiciona el filtro de digitaciones de guitarra y la disposición de notas en el piano.

### Puntos Débiles
1. **El problema del armónico faltante (*Missing Fundamental*) y errores de octava en altavoces pequeños / grabaciones *lo-fi*:** Si el bajo tiene poca energía en su fundamental ($41\text{–}82\text{ Hz}$) por compresión MP3 o ecualización paso alto y su 2º o 3er armónico ($82\text{–}246\text{ Hz}$) es dominante, el escaneo ascendente al $42\%$ puede saltar al 3er armónico (la 5ª justa, p. ej., detectar $E$ cuando la nota es $A_1 = 55\text{ Hz}$ con 3er armónico en $E_3 = 165\text{ Hz}$!). Este es un error clásico en detección de bajo polifónico: confundir la fundamental con su 5ª justa (3er armónico).
2. **Resolución de Goertzel en subgraves con ventanas de beat rápidas:** En temas a $140\text{ BPM}$ ($\text{dur} \approx 0.43\text{ s}$, tras `attackTrim` $\approx 0.38\text{ s}$), la resolución frecuencial $\Delta f \approx 1/0.38 \approx 2.6\text{ Hz}$ es comparable a la distancia entre $E_1$ ($41.2\text{ Hz}$) y $F_1$ ($43.65\text{ Hz}$), provocando fugas entre semitonos muy graves.
3. **Confusión entre bombo afinado y nota del bajo:** En géneros electrónicos o pop moderno donde el bombo 808 tiene un decaimiento tonal largo ($> 300\text{ ms}$) en una nota fija (p. ej. la tónica o la quinta), la banda grave puede interpretarlo como nota de bajo sostenida durante acordes distintos.
4. **Falta de seguimiento continuo de altura (YIN/pYIN) sobre la banda grave:** El método actual se basa en picos espectrales discretos por semitono en cada ventana, sin un modelo HMM propio para la línea de bajo (*bassline tracking*) que penalice saltos inverosímiles de octava o quinta.

### Opciones de Mejora Posibles
1. **Suma Subarmónica / Cepstrum en Banda Grave (*Harmonic Product Spectrum*, HPS):** Multiplicar o ponderar el espectro en $f$, $2f$ y $3f$ al puntuar candidatos de bajo. Así, si aparece energía en $110\text{ Hz}$ ($A_2$) y $165\text{ Hz}$ ($E_3$), la presencia simultánea de $55\text{ Hz}$ + $110\text{ Hz}$ + $165\text{ Hz}$ identifica inequívocamente $A_1$ frente a $E_3$, mitigando los falsos positivos de la 5ª.
2. **Ventana de análisis asimétrica (más larga en graves):** Usar una ventana centrada más ancha ($\ge 0.8\text{–}1.0\text{ s}$) exclusivamente para `bassRes` aunque la tríada `midRes` se evalúe dentro del beat $[b_i, b_{i+1}]$, mejorando la resolución en $40\text{–}90\text{ Hz}$.
3. **pYIN (Probabilistic YIN, Mauch & Dixon 2014) sobre señal filtrada paso bajo ($< 220\text{ Hz}$):** Aplicar un filtro IIR paso bajo a $220\text{ Hz}$ y decodificar la frecuencia fundamental del bajo mediante Viterbi sobre múltiples candidatos YIN.
4. **Separación de fuentes (*Bass Stem Isolation*):** Aislar la pista de bajo mediante un modelo ligero de separación de fuentes en navegador (ej. Demucs/HTDemucs o MDX cuantizado en ONNX WebGPU) y extraer $f_0$ directamente sobre el *stem* limpio de bajo, eliminando por completo la interferencia de bombo y guitarra.

---

**Siguiente capítulo:** [Capítulo 6: Segmentación Estructural (SSM) y Análisis Híbrido con IA →](06-estructura-musical-y-analisis-avanzado.md)
