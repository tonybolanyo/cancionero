# Capítulo 1: Señal Digital, Web Audio API y Arquitectura del Motor DSP

> **Navegación:** [← Índice del Curso](README.md) · [Capítulo 2: Tempo, Onsets y Compás →](02-deteccion-tempo-bpm-y-pulso.md) · [Glosario](glosario.md)

---

## 1. De la onda acústica al vector numérico (`AudioBuffer` y PCM)

Un archivo `.mp3`, `.aac`, `.ogg` o `.flac` no almacena directamente muestras de amplitud listas para operar matemáticamente: almacena un flujo de bits comprimido mediante modelos psicoacústicos (enmascaramiento frecuencial y temporal en MP3/AAC) o codificación predictiva sin pérdida (FLAC).

Para analizar la música mediante algoritmos DSP (*Digital Signal Processing*), el primer paso obligatorio es la **decodificación a PCM** (*Pulse-Code Modulation*):

1. **Lectura binaria:** `AudioAnalysisService.analyzeAudio()` (`src/services/audioAnalysisService.ts`) valida el tipo MIME y la extensión del archivo.
2. **Decodificación nativa:** `analyzeAudioWithWebAudio()` (`src/utils/webAudioAnalyzer.ts`) lee el `ArrayBuffer` y llama a `audioContext.decodeAudioData(arrayBuffer)`.
3. **Representación en memoria:** El navegador entrega un `AudioBuffer` compuesto por canales de punto flotante IEEE-754 de 32 bits (`Float32Array`) normalizados en el rango $[-1.0, +1.0]$, típicamente a una frecuencia de muestreo $f_s = 44\,100\text{ Hz}$ o $48\,000\text{ Hz}$.
4. **Reducción monoaural:** El análisis armónico, rítmico y estructural opera sobre una única señal mono. En `extractMonoChannelData()` (`src/lib/audio/bufferUtils.ts`) se promedian los canales izquierdo y derecho:

$$x[n] = \frac{1}{2}\left(x_L[n] + x_R[n]\right)$$

> **Implicación técnica:** Promediar $L$ y $R$ a mono reduce a la mitad el coste de CPU y memoria, pero introduce una debilidad conocida: si una mezcla posee elementos paneados con fase invertida (efecto *stereo widener* agresivo o guitarra doblada en oposición de fase), parte de la energía armónica puede cancelarse por interferencia destructiva (*phase cancellation*). En producciones estándar, no obstante, el bajo y el bombo están centrados (*mono-summed*), por lo que la suma $(L+R)/2$ refuerza la relación señal/ruido del centro rítmico-armónico.

---

## 2. Teoremas Fundamentales del Análisis Espectral

Para comprender cualquier algoritmo de los capítulos siguientes es imprescindible dominar cuatro restricciones físicas y matemáticas del análisis tiempo-frecuencia.

### 2.1 Teorema de muestreo de Nyquist-Shannon y *Aliasing*
Una señal discreta muestreada a frecuencia $f_s$ solo puede representar sin ambigüedad frecuencias estrictamente inferiores a la **frecuencia de Nyquist**:

$$f_{\text{Nyquist}} = \frac{f_s}{2}$$

Si una señal contiene energía por encima de $f_s / 2$ y se submuestrea (*downsampling*) tomando una de cada $k$ muestras sin un filtro paso bajo previo (*anti-aliasing filter*), las frecuencias altas se «pliegan» (*aliasing*) sobre las bajas generando notas fantasma.

En la aplicación encontramos dos enfoques:
- **Submuestreo controlado en `computeMidiBandPowers()` (`src/lib/audio/chroma.ts`):** Para evitar *aliasing* al analizar bandas de graves (40–180 Hz) o medias (180–1200 Hz), el paso de submuestreo `step` se limita estrictamente con un margen de seguridad sobre Nyquist:

  $$\text{maxSafeStep} = \left\lfloor \frac{f_s}{2.5 \cdot f_{\max}} \right\rfloor$$

  Garantizar $f_{s,\text{eff}} \ge 2.5 \cdot f_{\max}$ mantiene la banda objetivo por debajo de $0.4 \cdot f_{s,\text{eff}}$, aunque sigue siendo vulnerable a armónicos superiores no filtrados (un punto débil que analizamos en la [sección 6](#6-puntos-fuertes-debilidades-y-opciones-de-mejora)).
- **Submuestreo para tempo en `detectBPM()` (`src/utils/webAudioAnalyzer.ts`):** Reduce $f_s$ a $\sim 2\,205\text{ Hz}$ para calcular únicamente la envolvente de energía RMS cada $20\text{ ms}$, donde la información espectral fina no es necesaria.

### 2.2 Principio de Incertidumbre Tiempo-Frecuencia (Gabor-Heisenberg)
No es posible obtener simultáneamente resolución temporal infinita y resolución frecuencial infinita. Para una ventana de análisis de duración $\Delta t$ (o longitud $N$ muestras a tasa $f_s$):

$$\Delta f \approx \frac{f_s}{N} = \frac{1}{\Delta t}$$

Esta ecuación explica el dilema central del análisis musical:
- **En graves (40–100 Hz):** Dos semitonos contiguos como $E_1$ ($41.20\text{ Hz}$) y $F_1$ ($43.65\text{ Hz}$) distan solo **$2.45\text{ Hz}$**. Para separarlos en frecuencia se requiere $\Delta t \ge \frac{1}{2.45} \approx 0.41\text{ s}$ (o aún mayor con ventana Hann).
- **En ataques rítmicos (*onsets*):** Para localizar un golpe de caja o rasgueo con precisión de $\sim 10\text{ ms}$, la ventana debe ser corta ($N = 512$ o $1024$ muestras a $44.1\text{ kHz}$, es decir, $11.6\text{–}23.2\text{ ms}$), pero entonces $\Delta f \approx 43\text{–}86\text{ Hz}$, imposible para distinguir notas graves.

### 2.3 Ventanas de Análisis y Fuga Espectral (*Spectral Leakage*)
Cortar abruptamente un fragmento de audio de longitud $N$ equivale a multiplicar la señal por una **ventana rectangular**, cuya transformada de Fourier es una función $\operatorname{sinc}$ con lóbulos laterales muy altos ($-13\text{ dB}$). Si una nota no completa un número entero de ciclos dentro de la ventana, su energía se «derrama» hacia frecuencias vecinas (*spectral leakage*), ensuciando el cromagrama.

Por ello, tanto `computeMidiBandPowers()` (`chroma.ts`), `estimateDetuningCents()` (`tuning.ts`) como `Essentia.Windowing` (`keyAnalysis.worker.ts`) multiplican la señal por una **ventana de Hann**:

$$w[n] = \frac{1}{2}\left(1 - \cos\left(\frac{2\pi n}{N - 1}\right)\right), \quad 0 \le n < N$$

La ventana de Hann atenúa los lóbulos laterales a $-31.5\text{ dB}$ a costa de duplicar el ancho del lóbulo principal. Para compensar la pérdida de amplitud debida al enventanado (ganancia coherente $G_c = 0.5$), `computeMidiBandPowers()` normaliza la potencia obtenida por $(0.5 \cdot M)^2$, haciendo comparables las potencias entre bandas con distintos factores de submuestreo.

---

## 3. Tres Paradigmas Espectrales: STFT, Goertzel y CQT

En MIR existen tres formas principales de pasar del dominio del tiempo al dominio de las frecuencias musicales. La aplicación combina las dos primeras y deja la tercera como opción de mejora.

| Característica | **STFT (FFT clásica)** | **Banco de Filtros Goertzel** | **CQT (*Constant-Q Transform*)** |
| :--- | :--- | :--- | :--- |
| **Espaciado frecuencial** | Lineal ($\Delta f$ constante en Hz) | Arbitrario (se evalúa exactamente en cada frecuencia MIDI) | Logarítmico (resolución constante en semitonos/octava, $Q = f / \Delta f$) |
| **Uso en esta app** | `Essentia.Spectrum` ($N=4096$) y `@audio/beat` | `chroma.ts` (MIDI 27–87) y `tuning.ts` (histograma de cents) | No implementada nativamente (recomendada en [Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md)) |
| **Complejidad** | $O(N \log_2 N)$ para todos los *bins* | $O(N \cdot K)$ para $K$ frecuencias objetivo | $O(N_{\max} \log_2 N_{\max})$ mediante kernels dispersos (Schörkhuber & Klapuri) |
| **Resolución en graves** | Pobre si $N$ es pequeño ($44100/4096 = 10.77\text{ Hz/bin}$) | Limitada por la duración de la ventana $T_w$, pero centrada exactamente en el semitono | Óptima: ventanas largas en graves y cortas en agudos |

### 3.1 El algoritmo de Goertzel en detalle
Implementado en `chroma.ts` y `tuning.ts`, el algoritmo de Goertzel calcula un único término de la Transformada Discreta de Fourier (DFT) a una frecuencia exacta $f_0$ sin calcular todo el espectro, usando un filtro IIR de segundo orden:

$$\omega_0 = \frac{2\pi f_0}{f_s}, \qquad c = 2\cos(\omega_0)$$

Para cada muestra $m = 0, \dots, M-1$ de la señal enventanada $x_w[m]$:

$$s[m] = x_w[m] + c \cdot s[m-1] - s[m-2]$$

Con $s[-1] = s[-2] = 0$. Al finalizar la ventana, la potencia espectral en $f_0$ se obtiene mediante:

$$P(f_0) = s[M-1]^2 + s[M-2]^2 - c \cdot s[M-1] \cdot s[M-2]$$

**¿Por qué Goertzel aquí?**
- Permite evaluar **directamente las frecuencias temperadas calibradas** $f(m) = A_4 \cdot 2^{(m - 69)/12}$ sin interpolación entre *bins* lineales de FFT.
- Requiere muy pocas líneas de TypeScript puro, sin dependencias externas, y su coste es bajo porque solo se evalúan $K = 61$ notas MIDI (del MIDI 27 $\approx 38.89\text{ Hz}$ al MIDI 87 $\approx 1244.5\text{ Hz}$), ajustando el número de muestras efectivas $M$ por banda (`1024` en graves, `2400` en medios, `2048` en agudos).

---

## 4. Calibración de Afinación ($A_4$) y Detección Monofónica (YIN)

Muchas grabaciones acústicas, maquetas caseras o discos clásicos (por ejemplo, afinados a $A_4 = 432\text{ Hz}$, $444\text{ Hz}$ o medio cuarto de tono desviados por velocidad de cinta) no están exactamente en $440\text{ Hz}$. Si un cromagrama asume $440\text{ Hz}$ rígidamente, la energía de cada nota se desplaza hacia el semitono adyacente.

### 4.1 Estimación global de desafinación (`estimateDetuningCents` en `tuning.ts`)
1. Submuestrea la señal a $\approx 4\,410\text{ Hz}$ y extrae hasta 8 tramas de $\sim 0.45\text{ s}$ repartidas por el 75 % central de la canción (saltando el 12 % inicial).
2. Evalúa con Goertzel un conjunto de 14 notas representativas en registro medio (MIDI 48 a 71: $C_3$ a $B_4$) y selecciona las **3 notas más potentes** de cada trama (descartando tramas silenciosas con $\text{RMS} < 0.008$).
3. Alrededor de cada nota dominante, barre un retículo fino de **20 bins de 5 cents** desde $-50$ hasta $+45\text{ cents}$:
   $$f(\text{midi}, c) = 440 \cdot 2^{\frac{\text{midi} - 69 + c/100}{12}}$$
4. Si la agudeza espectral (*sharpness* = pico / media) supera $1.35$, acumula $\sqrt{P_{\max}} \cdot \text{sharpness}$ en un **histograma circular** (necesario porque $-50\text{ cents}$ envuelve con $+50\text{ cents}$).
5. Suaviza el histograma con un kernel $[0.25, 0.5, 0.25]$, aplica **interpolación parabólica** alrededor del máximo y convierte el resultado a frecuencia de referencia:
   $$A_4^{\text{cal}} = 440 \cdot 2^{\frac{\Delta\text{cents}}{1200}}$$

Solo se aplica si la confianza supera `0.35` (y si $|\Delta\text{cents}| < 4$ con confianza $< 0.45$, se mantiene $440\text{ Hz}$ para evitar *jitter*). En paralelo, `Essentia.KeyExtractor` también activa `averageDetuningCorrection = true`.

### 4.2 Detección de altura fundamental en tiempo real: Algoritmo YIN (`detectPitchYIN` en `tuning.ts`)
Para el afinador/entrada monofónica por micrófono, la aplicación implementa el célebre algoritmo **YIN** (de Cheveigné & Kawahara, 2002), superior a la autocorrelación simple porque reduce drásticamente los errores de octava:

1. **Función de diferencia cuadrática** $d(\tau)$ para retardos $\tau \in [\tau_{\min}, \tau_{\max}]$ (rango $62\text{ Hz}$ a $1\,200\text{ Hz}$):
   $$d(\tau) = \sum_{j=0}^{N/2 - 1} \left(x[j] - x[j + \tau]\right)^2$$
2. **Función de diferencia normalizada acumulada en la media (CMNDF)** $d'(\tau)$:
   $$d'(\tau) = \begin{cases} 1, & \tau = 0 \\ \dfrac{d(\tau)}{\frac{1}{\tau} \sum_{j=1}^{\tau} d(j)}, & \tau > 0 \end{cases}$$
   Esta normalización evita que $d(\tau)$ favorezca retardos muy cortos o cero y establece una escala adimensional independiente de la amplitud.
3. **Umbral absoluto:** Busca el **primer mínimo local** donde $d'(\tau) < 0.14$ (en lugar del mínimo global, evitando saltar al doble período / octava inferior). Si ninguno cae bajo $0.14$, recurre al mínimo global siempre que sea $< 0.28$.
4. **Interpolación parabólica** sobre $(d'(\tau-1), d'(\tau), d'(\tau+1))$ para alcanzar precisión sub-muestra y calcular $f_0 = f_s / \tau_{\text{interp}}$ junto con una métrica de claridad $1 - d'(\tau)$.

---

## 5. Arquitectura de Ejecución, Concurrencia y Modo Híbrido

El procesamiento de audio de una canción de 4 minutos a $44.1\text{ kHz}$ implica manejar $\approx 10.6$ millones de muestras por canal ($\sim 42\text{ MB}$ por arreglo `Float32Array`). Si se ejecutara en el hilo principal del navegador, congelaría la interfaz de usuario durante segundos.

```mermaid
sequenceDiagram
    participant UI as Hilo Principal (webAudioAnalyzer.ts)
    participant BeatW as BeatWorker (@audio/beat)
    participant KeyW as KeyAnalysisWorker (Essentia.js WASM)
    participant StructW as StructureWorker (SSM)

    UI->>UI: decodeAudioData() -> extractMonoChannelData()
    UI->>UI: analyzeTempo() [web-audio-beat-detector Worker interno]
    UI->>BeatW: postMessage(channelData, [channelData.buffer] zero-copy)
    BeatW-->>UI: onsets[], beats[], tempo
    UI->>UI: estimateMeter(beats, onsets, channelData)
    UI->>KeyW: postMessage(channelData + beats + downbeats + meter)
    KeyW->>KeyW: Carga WASM -> KeyExtractor + TonalExtractor + Viterbi
    KeyW-->>UI: key, scale, chroma, chords[], detuningCents
    UI->>UI: computeWindowedChromagrams() [Triple Banda Goertzel]
    UI->>StructW: postMessage(windowedChroma + beats + chords)
    StructW-->>UI: sections[] (Intro, Estrofa, Estribillo, Puente, Outro)
```

### Detalles clave de ingeniería:
- **Transferencia *Zero-Copy*:** En `onsets.ts` y `keyAnalysis.ts`, el `Float32Array` se transfiere al Web Worker mediante *Transferable Objects* (`worker.postMessage(request, [channelData.buffer])`), transfiriendo la propiedad del puntero de memoria en $O(1)$ sin clonar decenas de megabytes. (Por ello `extractMonoChannelData` crea un `Float32Array` fresco cuando va a transferirse).
- **Ciclo de vida seguro de WASM:** `keyAnalysis.worker.ts` carga el binario `essentia-wasm.web.wasm` con fallback automático a CDN, libera explícitamente todos los objetos C++ de Emscripten en bloques `finally` (`.delete()`) para evitar fugas en el *heap* lineal de WASM, y `keyAnalysis.ts` termina el worker (`worker.terminate()`) tras recibir respuesta o tras un *timeout* de 120 s.
- **Vía opcional de IA en servidor:** Si el usuario autoriza `useServerAi` (`audioAnalysisService.ts` → `serverAudioClient.ts` → `server.ts`), el archivo se envía a `/api/analyze-audio` donde Gemini analiza el audio multimodalmente de forma semántica. Si no hay sesión autorizada o falla/se agotan créditos, el flujo cae automáticamente al motor DSP local sin interrupción.

---

## 6. Puntos Fuertes, Debilidades y Opciones de Mejora

### Puntos Fuertes
- **Privacidad, latencia cero de red y coste nulo:** 100 % operativo offline, compatible con despliegues estáticos y PWA.
- **Calibración automática de afinación:** Evita errores sistemáticos de semitono en grabaciones no temperadas a $440\text{ Hz}$.
- **Aislamiento de hilos y resiliencia:** Cada etapa crítica (`@audio/beat`, `Essentia WASM`, `SSM`) corre en su propio Web Worker con *fallbacks* encadenados en TypeScript puro.

### Puntos Débiles
1. **Ausencia de filtro *anti-aliasing* explícito antes del submuestreo:** En `computeMidiBandPowers()` (`chroma.ts`) y `estimateDetuningCents()` (`tuning.ts`), el submuestreo por decimación directa (`n += step`) sin un filtro paso bajo previo permite que armónicos agudos de platillos o guitarra distorsionada por encima de $f_{s,\text{eff}}/2$ se plieguen (*aliasing*) hacia la banda de análisis.
2. **Resolución espectral fija en Goertzel por banda:** Dentro de la banda de graves (40–180 Hz), todas las notas comparten la misma longitud de ventana efectiva (`targetEffectiveSamples = 1024`), que para un beat rápido de $0.4\text{ s}$ implica $\Delta f \approx 2.5\text{ Hz}$: justo en el límite para separar notas graves adyacentes ($E_1$ vs $F_1$).
3. **Mezcla mono simple $(L+R)/2$:** Puede cancelar instrumentos con correlación de fase negativa en estéreo (*mid-side* extremo).
4. **Doble trabajo parcial entre Goertzel y Essentia:** Cuando Essentia WASM se ejecuta correctamente, `webAudioAnalyzer.ts` también calcula `windowedChroma` con Goertzel para la matriz SSM y el respaldo, aunque en `keyAnalysis.worker.ts` ya se calcularon cromagramas síncronos.

### Opciones de Mejora Posibles
1. **Filtro paso bajo IIR Butterworth / Biquad previo al submuestreo:** Aplicar un filtro biquad de 2º o 4º orden en cascada antes de decimar a `effectiveSampleRate` elimina el *aliasing* de armónicos agudos con coste $O(N)$ despreciable.
2. **Transformada Q Constante (CQT) o Banco de Filtros Multi-tasa:** Sustituir las ventanas uniformes de Goertzel por una CQT rápida (Schörkhuber & Klapuri, 2010) proporcionaría ventanas adaptativas por octava ($Q$ constante), resolviendo graves con máxima precisión sin emborronar ataques agudos.
3. **Normalización de sonoridad (ITU-R BS.1770 / LUFS) y filtrado DC:** Aplicar un filtro paso alto a $20\text{–}30\text{ Hz}$ para eliminar deriva DC y ruido subsónico de manejo de micrófono antes de calcular energía RMS.
4. **Canal *Mid* adaptativo:** Verificar la correlación cruzada $r_{LR}$ entre canales; si $r_{LR} < -0.3$, usar el canal izquierdo o la energía cuadrática media $\sqrt{(L^2+R^2)/2}$ en lugar de $(L+R)/2$.

---

**Siguiente capítulo:** [Capítulo 2: Detección de Tempo (BPM), Onsets, Beat Tracking y Compás →](02-deteccion-tempo-bpm-y-pulso.md)
