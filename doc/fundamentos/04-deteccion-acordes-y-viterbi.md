# Capítulo 4: Reconocimiento de Acordes y Decodificación Contextual con Viterbi (HMM)

> **Navegación:** [← Capítulo 3: Cromagramas y Tonalidad](03-cromagramas-y-deteccion-tonalidad.md) · [Índice](README.md) · [Capítulo 5: Bajo e Inversiones →](05-deteccion-bajo-e-inversiones.md) · [Glosario](glosario.md)

---

## 1. El Problema del Reconocimiento Automático de Acordes (ACR)

El **Reconocimiento Automático de Acordes** (*Automatic Chord Recognition*, ACR) transforma una secuencia temporal de características acústicas en una secuencia simbólica de segmentos armónicos:

$$\{(t_{\text{inicio}}^{(k)},\; t_{\text{fin}}^{(k)},\; \text{acorde}^{(k)})\}_{k=1}^{M}$$

¿Por qué falla un clasificador ingenuo ventana por ventana (*frame-by-frame*)?
Porque una señal musical real contiene:
- **Notas de paso melódicas** en la voz o guitarra solista que no pertenecen al acorde.
- **Armónicos acústicos** (por ejemplo, un acorde de `C` contiene $G_3$ y $G_4$ como armónicos fuertes de $C$, que pueden confundirse con `Cmaj7` o `G`).
- **Transitorios de batería** que ensucian el espectro justo al principio de cada pulso.
- **Acordes ambiguos** (por ejemplo, `Am7` = $\{A, C, E, G\}$ contiene exactamente las notas de `C` = $\{C, E, G\}$ más `A`).

Para resolver esta ambigüedad, la aplicación implementa una arquitectura moderna en tres fases (`src/lib/audio/chords.ts` y `src/workers/keyAnalysis.worker.ts`):
1. **Extracción síncrona al pulso (*Beat-Synchronous Chroma*):** Alinea las ventanas al ritmo real de la canción.
2. **Puntuación de Emisión por Plantillas y Fusión Multi-banda:** Evalúa 132 plantillas armónicas y/o la salida de `Essentia.TonalExtractor`.
3. **Decodificación Global con Algoritmo de Viterbi (HMM Métrico-Tonal):** Encuentra la progresión más probable considerando tonalidad, círculo de quintas, parsimonia de cualidad y jerarquía del compás.

---

## 2. Diccionario de Plantillas Armónicas (`buildAllChordTemplates` en `chords.ts`)

En `chords.ts`, `buildAllChordTemplates()` construye un vocabulario de **$12 \times 11 = 132$ plantillas** binarias/ponderadas de 12 dimensiones:

| Cualidad (`ChordType`) | Sufijo | Intervalos (semitonos) | Pesos en Plantilla $\mathbf{v}$ |
| :--- | :--- | :--- | :--- |
| Mayor (`major`) | *(vacío)* | $[0, 4, 7]$ | $[1.0, 0.85, 0.75]$ |
| Menor (`minor`) | `m` | $[0, 3, 7]$ | $[1.0, 0.85, 0.75]$ |
| Quinta / *Power* (`power`) | `5` | $[0, 7]$ | $[1.0, 0.85]$ |
| Séptima Dominante (`dom7`) | `7` | $[0, 4, 7, 10]$ | $[1.0, 0.85, 0.70, 0.80]$ |
| Séptima Mayor (`maj7`) | `maj7` | $[0, 4, 7, 11]$ | $[1.0, 0.85, 0.70, 0.80]$ |
| Séptima Menor (`min7`) | `m7` | $[0, 3, 7, 10]$ | $[1.0, 0.85, 0.70, 0.80]$ |
| Suspendido 2ª (`sus2`) | `sus2` | $[0, 2, 7]$ | $[1.0, 0.85, 0.75]$ |
| Suspendido 4ª (`sus4`) | `sus4` | $[0, 5, 7]$ | $[1.0, 0.85, 0.75]$ |
| Disminuido (`dim`) | `dim` | $[0, 3, 6]$ | $[1.0, 0.85, 0.80]$ |
| Semidisminuido (`m7b5`) | `m7b5` | $[0, 3, 6, 10]$ | $[1.0, 0.85, 0.75, 0.80]$ |
| Aumentado (`aug`) | `aug` | $[0, 4, 8]$ | $[1.0, 0.85, 0.80]$ |

La similitud entre un cromagrama observado $\mathbf{c}$ y una plantilla $\mathbf{v}_s$ se calcula mediante **Similitud Coseno**:

$$\operatorname{sim}(\mathbf{c}, \mathbf{v}_s) = \frac{\mathbf{c} \cdot \mathbf{v}_s}{\|\mathbf{c}\|_2 \, \|\mathbf{v}_s\|_2} \in [0, 1]$$

### Fusión Espectral Triple Banda en `recognizeChordsWithViterbi()`
Para evitar que las frecuencias subgraves de bombo o bajo distorsionen la calidad de la tríada (por ejemplo, un bajo muy fuerte en $G$ durante un acorde `C/G`), el vector de tríada se construye mezclando un **70 % de banda media** ($180\text{–}1200\text{ Hz}$) y un **30 % de banda completa**, preservando raíces graves de guitarra/piano ($C_3\text{–}F_3$ por debajo de $180\text{ Hz}$) sin sufrir retumbo. Adicionalmente, cuando existe energía tonal en la **banda alta** ($600\text{–}2000\text{ Hz}$), se fusiona con peso $0.22$ (`0.78 * sim + 0.22 * highSim`) para captar armónicos agudos de guitarra acústica.

---

## 3. Cromagramas Síncronos al Pulso (*Beat-Synchronous Chroma*)

Un avance decisivo en MIR (Bello & Pickens, 2005) es reemplazar las ventanas de tiempo fijas (p. ej., cada $0.75\text{ s}$) por ventanas alineadas con los pulsos detectados $[b_i, b_{i+1}]$. En `computeBeatSynchronousChromagrams()` (`src/lib/audio/chroma.ts`):
- Cada segmento $[b_i, b_{i+1}]$ recorta el **ataque transitorio inicial** (`attackTrim = min(0.045s, 0.14 * dur)` si la duración $\ge 0.28\text{ s}$) para saltar el golpe de púa, bombo o caja en el pulso.
- Aplica la máscara de *onsets* (`onsetSilenceWindowMs = 70`).
- Cuando se usa `Essentia.TonalExtractor` en `keyAnalysis.worker.ts` (que produce predicciones cada `hopSize = 2048` o `4096` muestras), `poolEssentiaFramesToBeatWindows()` agrupa esos micro-frames dentro de cada intervalo de beat mediante **votación ponderada por confianza** (`chords_strength`), reduciendo el ruido y alineando los datos antes de pasarlos a Viterbi.

---

## 4. El Modelo Oculto de Markov (HMM) y el Algoritmo de Viterbi

Tanto `smoothChordsWithViterbi()` (sobre predicciones de `Essentia.TonalExtractor`) como `recognizeChordsWithViterbi()` (sobre matriz de cromagramas) modelan la progresión armónica como un **Modelo Oculto de Markov (HMM)** donde:
- **Estados ocultos** $S = \{s_1, \dots, s_N\}$: los acordes candidatos (24 tríadas mayores/menores básicas más los acordes extendidos observados con soporte suficiente).
- **Observaciones** $O_0, O_1, \dots, O_{T-1}$: las tramas de audio/cromagrama en cada instante $t$.

```mermaid
stateDiagram-v2
    [*] --> C: "Prior Tonal (I = +0.85)"
    C --> G: "Afinidad 5ª (+0.35) - Penalización métrica"
    C --> F: "Afinidad 4ª (+0.35) - Penalización métrica"
    C --> Am: "Relativo menor (+0.25) + 2 notas compartidas (+0.16)"
    C --> C: "Autotransición (coste = 0)"
    G --> C: "Resolución V -> I"
    Am --> F: "Movimiento diatónico"
    F --> G: "Preparación IV -> V"
```

### 4.1 Log-Emisión con Temperatura Adaptativa (`recognizeChordsWithViterbi`)
Para cada frame $t$ y estado $s$, la puntuación de similitud $u_s = \operatorname{sim}(\mathbf{c}_t, \mathbf{v}_s)$ se transforma en **log-probabilidad** mediante una función *log-softmax* con temperatura modulada por claridad armónica:

$$\text{clarity}_t = \operatorname{clip}\left(\frac{\max_s u_s - 0.35}{0.50},\; 0.25,\; 1.0\right), \qquad \tau_t = \tau_{\text{base}} \cdot \text{clarity}_t$$

$$\log P(O_t \mid s) = \tau_t u_s - \log \sum_{k=1}^{N} e^{\tau_t u_k}$$

**Intuición matemática:** Si una trama es puramente percusiva o ruidosa ($\max_s u_s \approx 0.4$), `clarity` baja a $0.25$, aplanando la distribución de emisión. Esto evita que un instante ruidoso fuerce al decodificador a abandonar el acorde estable actual.

### 4.2 Priors Estructurales: Tonalidad (`getKeyPriorLogProb`) y Parsimonia (`getChordQualityParsimonyPrior`)
A cada estado $s$ en el instante $t$ se le suma un *log-prior* estático compuesto por dos términos:

1. **Prior Tonal Diatónico (`getKeyPriorLogProb`):** Según la tonalidad detectada ([Capítulo 3](03-cromagramas-y-deteccion-tonalidad.md)) ponderada por `0.45 + 0.75 * confidence`:
   - En Mayor: `I` ($+0.85$), `IV`/`V` ($+0.65$), `vi` ($+0.60$), `ii`/`iii` ($+0.35$), `vii°` ($+0.15$), préstamos comunes como `bVII`/`iv`/`bVI`/`bIII`/dominantes secundarias ($-0.25$), resto cromático ($-1.25$).
   - En Menor: `i` ($+0.85$), `VI`/`VII`/`III`/`iv`/`v/V` ($+0.60$), `ii°` ($+0.25$), préstamos `IV` dórico / `I` Picardia / `bII` napolitano ($-0.25$), resto cromático ($-1.25$).
2. **Prior de Parsimonia de Cualidad (`getChordQualityParsimonyPrior`):** Penaliza cualidades raras para que un armónico accidental no convierta una tríada limpia en un acorde exótico:
   - `major` / `minor`: $+0.36$
   - `dom7`: $+0.12$ · `min7` / `maj7`: $+0.02$
   - `sus2` / `sus4`: $-0.24$ · `power`: $-0.35$
   - `dim` / `m7b5`: $-0.10$ si es diatónico (`vii°` mayor / `ii°` menor), $-0.62$ si no lo es
   - `aug`: $-0.65$

### 4.3 Transiciones Métricamente Conscientes y Afinidad Armónica
El costo de pasar del estado $i$ (en $t-1$) al estado $j$ (en $t$) se define como:

$$T(i \to j, t) = \begin{cases} 0, & i = j \\ -P_{\text{switch}} \cdot m_t + A(i, j), & i \neq j \end{cases}$$

Donde:
- **Penalización base adaptativa al tempo ($P_{\text{switch}}$):** Se escala inversamente con el BPM (en temas lentos $< 70\text{ BPM}$ la penalización es mayor, $\ge 3.6$, porque los acordes duran más segundos; en temas rápidos $> 130\text{ BPM}$ baja a $1.9\text{–}2.2$ para capturar cambios rápidos).
- **Multiplicador métrico (`computeMetricTransitionMultipliers`, $m_t$):** Usa los *beats* y *downbeats* detectados en el [Capítulo 2](02-deteccion-tempo-bpm-y-pulso.md) para guiar los cambios hacia las fronteras de compás:
  - **Tiempo 1 (*Downbeat*):** $m_t = 0.62$ (facilita cambios armónicos al inicio del compás).
  - **Tiempo semifuerte** (ej. tiempo 3 en 4/4, corchea 4 en 6/8): $m_t = 0.88$.
  - **Tiempo débil** (tiempos 2 y 4): $m_t = 1.45$.
  - **Fuera de pulso:** $m_t = 1.75$ (resiste errores en síncopas o subdivisiones).
- **Matriz de afinidad armónica (`computeHarmonicAffinity`, $A(i, j)$):** Recompensa transiciones con sentido musical:
  - Movimiento por **Círculo de Quintas** ($\pm 5$ o $\pm 7$ semitonos, p. ej. `G -> C`, `Am -> Dm`): $+0.35$.
  - **Misma tónica** cambiando solo cualidad (`G -> G7`): $+0.30$.
  - **Relativo mayor/menor** ($\pm 3$ semitonos, `C <-> Am`): $+0.25$.
  - **Notas compartidas** entre máscaras de bits de 12 bits: $+0.08$ por cada nota común (máx. $+0.25$).

### 4.4 Recurrencia de Viterbi y *Backtracking*
La programación dinámica calcula en cada paso $t$ la ruta óptima acumulada $\delta_t(j)$ y su predecesor $\psi_t(j)$:

$$\delta_t(j) = \max_{0 \le i < N} \Big(\delta_{t-1}(i) + T(i \to j, t)\Big) + \log P(O_t \mid j) + \text{prior}(j)$$

Para evitar desbordamiento numérico (*underflow* / *overflow*), en cada paso $t$ se resta $\max_j \delta_t(j)$ (normalización *log-sum-max*). Al llegar a $T-1$, se reconstruye la secuencia óptima global hacia atrás desde $\arg\max_s \delta_{T-1}(s)$.

### 4.5 Post-procesado y Cuantización al Pulso
Tras el decodificado Viterbi y la resolución de bajo ([Capítulo 5](05-deteccion-bajo-e-inversiones.md)):
1. `aggregateAndMergeSegments()` fusiona tramas consecutivas iguales y absorbe micro-segmentos inferiores a `minDurationSec` (adaptativo al BPM, típicamente $\sim 1.4 \cdot \text{beatSec}$).
2. `alignChordsToBeats()` ajusta las fronteras de cada acorde al pulso más cercano dentro de una tolerancia dinámica ($\approx 0.45 \cdot \text{beatIOI}$), aplicando un sesgo de hasta $140\text{ ms}$ hacia el *downbeat* (tiempo 1 del compás).

---

## 5. Puntos Fuertes, Debilidades y Opciones de Mejora

### Puntos Fuertes
- **Viterbi de segunda generación (Métrico + Tonal + Círculo de Quintas):** Supera ampliamente el enfoque básico de «plantilla + ventana deslizante», integrando ritmo, armonía funcional y parsimonia en una única función objetivo global.
- **Resistencia al ruido percusivo:** La claridad adaptativa de la emisión y la supresión de ataque en cada beat evitan parpadeos de acordes en golpes de caja.
- **Alineación musical final:** Los cambios quedan cuantizados a compases y pulsos reales, facilitando la lectura en el editor de letras/acordes.

### Puntos Débiles
1. **Vocabulario limitado a 11 cualidades sin extensiones complejas:** No distingue acordes `6`, `add9`, `9`, `11`, `13`, `m(maj7)` o `dim7` frente a `dim`. Por ejemplo, un `Cmaj9` se simplificará a `C` o `Cmaj7` (aunque en cancioneros pop esto a menudo es deseable, limita la transcripción de jazz/bossa nova).
2. **Plantillas rígidas sin armónicos espectrales (*Overtones*):** En `buildAllChordTemplates()`, una tríada mayor solo tiene peso en $[0, 4, 7]$. En un instrumento real, la fundamental (ej. $C$) genera un 3er armónico fuerte en su 5ª ($G$), y la 3ª mayor ($E$) genera un armónico en su 5ª ($B$), lo que hace que `C` parezca contener $B$ (`Cmaj7`) si no se modela la serie armónica (como hace **NNLS Chroma** de Mauch & Dixon).
3. **Dependencia del `keyContext` único:** Si la detección de tonalidad global falló (p. ej., eligió `C` en lugar de `Am` o falló en una modulación), `getKeyPriorLogProb` penalizará sistemáticamente con $-1.25$ acordes reales fuera de esa tonalidad errónea.
4. **Incapacidad de representar «Sin Acorde» (`N.C.`) tras Viterbi:** Los 24 estados base no incluyen un estado explícito de silencio/percusión sola (`N.C.`), por lo que intros solo de batería reciben algún acorde forzado de la tonalidad.

### Opciones de Mejora Posibles
1. **Aproximación Espectral No Negativa (NNLS Chroma / Chordino):** Descomponer el espectro log-frecuencial como combinación lineal no negativa de perfiles de notas con sus armónicos ($1, 1/2, 1/3, \dots, s^k$) antes de formar el cromagrama (Mauch & Dixon, 2010). Esto elimina las falsas séptimas mayores causadas por armónicos de la 3ª.
2. **Estado explícito `N.C.` (*No Chord*) con detector de entropía cromática:** Añadir un estado `N.C.` cuya probabilidad de emisión sea alta cuando la entropía espectral del croma sea casi plana o `rmsEnergy` caiga bajo un umbral de silencio.
3. **Matrices de transición aprendidas empíricamente (Corpus McGill Billboard):** Sustituir las constantes heurísticas (`+0.35`, `-0.25`) por probabilidades de bigramas armónicos relativas a la tonalidad extraídas de miles de canciones anotadas (Burgoyne et al., 2011).
4. **Modelos Deep Learning en navegador (BTC / CREMA):** Usar un *Bidirectional Transformer for Chord Recognition* (Park et al., 2019) o *CRNN* (McFee & Bello, 2017 — librería CREMA) exportado a ONNX/WASM, que aprende automáticamente invarianzas tímbricas y vocabularios amplios (incluyendo extensiones y *N.C.*).

---

**Siguiente capítulo:** [Capítulo 5: Detección de Bajo, Acordes con Barra e Inversiones →](05-deteccion-bajo-e-inversiones.md)
