# Glosario Técnico de MIR, DSP y Teoría Musical Aplicada

> **Navegación:** [← Capítulo 8: Bibliografía y Recursos](08-bibliografia-y-recursos-online.md) · [Índice del Curso](README.md)

---

### A

- **ACR (*Automatic Chord Recognition*):** Subcampo de la recuperación de información musical cuyo objetivo es transcribir automáticamente una señal de audio en una secuencia temporal de cifrados de acordes. ([Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **Acorde con Barra (*Slash Chord*):** Notación `Acorde/Bajo` (por ejemplo, `C/E`, `D/F#`, `Am/G`) que indica que la nota más grave ejecutada difiere de la fundamental del acorde. Puede representar una inversión o un bajo ajeno/pedal. ([Cap. 5](05-deteccion-bajo-e-inversiones.md))
- **Aliasing:** Distorsión espectral producida cuando una señal contiene frecuencias superiores a la mitad de la frecuencia de muestreo ($f_s / 2$) y se muestrea o submuestrea sin filtrado paso bajo previo, haciendo que las frecuencias altas se «plieguen» como falsos tonos graves. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Armónico (*Overtone / Harmonic*):** Componente sinusoidal cuya frecuencia es un múltiplo entero $k \cdot f_0$ ($k = 2, 3, 4\dots$) de la frecuencia fundamental $f_0$. Por ejemplo, el 3er armónico ($3 f_0$) suena una octava más una quinta justa por encima de la fundamental. ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md), [Cap. 5](05-deteccion-bajo-e-inversiones.md))
- **AudioBuffer:** Objeto nativo de la Web Audio API que almacena audio decodificado en memoria como arreglos `Float32Array` de muestras PCM por canal. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Autocorrelación:** Medida de similitud de una señal consigo misma desplazada un retardo temporal $\tau$. Permite descubrir periodicidades ocultas como el tempo en una envolvente de ataques o la periodicidad de compás en un vector de saliencia. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))

---

### B

- **Beat (Pulso / *Tactus*):** Unidad temporal periódica principal a la que un oyente humano sincroniza el movimiento (llevar el ritmo con el pie). ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))
- **Beat-Synchronous Chroma:** Técnica en la que los cromagramas no se calculan sobre ventanas de reloj fijas (p. ej. cada $0.5\text{ s}$), sino integrados exactamente entre dos pulsos consecutivos $[b_i, b_{i+1}]$, reduciendo ruido transitorio y alineando los cambios de acorde al ritmo. ([Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **Beat Tracking:** Proceso de localizar en una señal de audio la secuencia exacta de marcas temporales $\{b_0, b_1, \dots\}$ correspondientes a cada pulso musical, incluso cuando el tempo fluctúa ligeramente. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))
- **bgate:** Perfil tonal específico incluido en `Essentia.KeyExtractor` basado en grabaciones reales de música popular con compuerta espectral, optimizado frente al sesgo de tonos puros de Krumhansl-Schmuckler. ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md))
- **BPM (*Beats Per Minute*):** Pulsaciones por minuto; medida escalar de la velocidad o tempo musical ($\text{BPM} = 60 / \text{IOI}_{\text{beat}}$). ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))

---

### C

- **Cent:** Unidad logarítmica de intervalo musical equivalente a la centésima parte de un semitono temperado ($1\,200\text{ cents} = 1\text{ octava}$). Se usa para medir microdesafinaciones respecto a $A_4 = 440\text{ Hz}$. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Centroide Espectral (*Spectral Centroid*):** «Centro de masa» del espectro ponderado por potencia o amplitud. En esta aplicación se calcula en escala MIDI (`centroidMidi`) para estimar si un acorde se toca en registro grave (cuerdas al aire) o agudo (cejilla en trastes altos). ([Cap. 5](05-deteccion-bajo-e-inversiones.md))
- **Checkerboard Kernel (Kernel en Tablero de Ajedrez):** Matriz cuadrada con cuadrantes diagonales positivos ($+1$) y no diagonales negativos ($-1$) ponderada por una gaussiana, deslizada sobre la diagonal de una SSM para detectar transiciones entre secciones musicales (Foote, 2000). ([Cap. 6](06-estructura-musical-y-analisis-avanzado.md))
- **Círculo de Quintas:** Organización geométrica de las 12 clases de altura separadas por intervalos de quinta justa ($7$ semitonos). Los acordes adyacentes en este círculo presentan máxima afinidad armónica y alta probabilidad de transición en progresiones tonales. ([Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **Clase de Altura (*Pitch Class*):** Conjunto de todas las notas separadas por un número entero de octavas (p. ej., todos los Do: $C_1, C_2, C_3, C_4\dots$). En el temperamento igual existen 12 clases numeradas de `0` (`C`) a `11` (`B`). ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md))
- **CMNDF (*Cumulative Mean Normalized Difference Function*):** Función de diferencia normalizada por su media acumulada que constituye el núcleo del algoritmo de detección de altura fundamental YIN, evitando falsos saltos a retardo cero o subarmónicos. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Compás (*Meter / Time Signature*):** Organización periódica de los pulsos musicales en ciclos regulares o aditivos con acentos jerárquicos (p. ej. `4/4`, `3/4`, `6/8`, `5/4`, `7/8`). ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))
- **CQT (*Constant-Q Transform*):** Transformada espectral con espaciado frecuencial logarítmico en la que la relación $Q = f / \Delta f$ es constante, proporcionando ventanas largas en graves y cortas en agudos, ideal para música occidental. ([Cap. 1](01-arquitectura-dsp-y-senal.md), [Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md))
- **Cromagrama (PCP):** Vector de 12 dimensiones que resume la distribución de energía espectral proyectada sobre las 12 clases de altura independientemente de la octava. ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md))

---

### D

- **DBN (*Dynamic Bayesian Network*):** Red Bayesiana Dinámica; generalización probabilística de los HMM usada en rastreadores neuronales modernos (como *madmom* y *BeatNet*) para modelar conjuntamente fase del pulso, tempo y posición dentro del compás. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md), [Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md))
- **Downbeat:** El primer pulso («tiempo 1» o tiempo fuerte) de cada compás musical, caracterizado acústicamente por mayor presencia de bombo/bajo y alta probabilidad de cambio de acorde. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md), [Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **DSP (*Digital Signal Processing*):** Conjunto de técnicas matemáticas y algorítmicas para analizar, transformar o sintetizar señales discretizadas en tiempo y amplitud. ([Cap. 1](01-arquitectura-dsp-y-senal.md))

---

### E

- **Error de Octava Métrica:** Fallo de estimación de tempo en el que el algoritmo selecciona la mitad ($0.5\times$) o el doble ($2\times$) del BPM percibido por un oyente humano. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md), [Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md))
- **Essentia.js:** Port a WebAssembly (Emscripten) de la biblioteca C++ Essentia desarrollada por el *Music Technology Group* (UPF Barcelona), utilizada en esta aplicación para calcular HPCP, `KeyExtractor` y `TonalExtractor`. ([Cap. 1](01-arquitectura-dsp-y-senal.md), [Cap. 3](03-cromagramas-y-deteccion-tonalidad.md))

---

### F

- **FFT (*Fast Fourier Transform*):** Algoritmo eficiente ($O(N \log N)$) para calcular la Transformada Discreta de Fourier (DFT) de un bloque de $N$ muestras en frecuencias linealmente espaciadas. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Flujo Espectral (*Spectral Flux*):** Medida frame a frame del cambio positivo de magnitud en las distintas bandas del espectro, utilizada como función de detección de ataques (*onsets*) insensible a cambios suaves de amplitud global. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))
- **Frecuencia Fundamental ($F_0$):** Frecuencia de vibración más baja de un sonido periódico, que determina la altura musical percibida (*pitch*). ([Cap. 1](01-arquitectura-dsp-y-senal.md), [Cap. 5](05-deteccion-bajo-e-inversiones.md))
- **Fuga Espectral (*Spectral Leakage*):** Dispersión artificial de energía desde una frecuencia pura hacia *bins* adyacentes debido al truncamiento finito de la señal con una ventana temporal. Se mitiga usando ventanas suaves como Hann. ([Cap. 1](01-arquitectura-dsp-y-senal.md))

---

### G

- **Goertzel (Algoritmo de):** Filtro recursivo IIR de segundo orden capaz de evaluar la potencia espectral en una única frecuencia exacta arbitraria sin calcular toda la FFT. Usado en `chroma.ts` y `tuning.ts`. ([Cap. 1](01-arquitectura-dsp-y-senal.md), [Cap. 5](05-deteccion-bajo-e-inversiones.md))

---

### H

- **HMM (*Hidden Markov Model* — Modelo Oculto de Markov):** Modelo estadístico secuencial donde una cadena de estados ocultos (acordes reales) con probabilidades de transición genera observaciones ruidosas (cromagramas). Se resuelve de forma óptima mediante el algoritmo de Viterbi. ([Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **HPCP (*Harmonic Pitch Class Profile*):** Cromagrama mejorado (Gómez, 2006) que extrae únicamente picos espectrales interpolados, aplica ponderación $\cos^2$, suma contribuciones armónicas y corrige la desafinación respecto a $440\text{ Hz}$. ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md))
- **HPS (*Harmonic Product Spectrum*):** Método clásico para reforzar la frecuencia fundamental $f_0$ multiplicando el espectro en frecuencias $f, 2f, 3f\dots$, útil para evitar confundir un bajo grave con su 3er armónico. ([Cap. 5](05-deteccion-bajo-e-inversiones.md))

---

### I

- **Intercambio Modal (*Modal Interchange*):** Recurso armónico consistente en tomar prestados acordes de modos paralelos con la misma tónica (por ejemplo, usar `Fm` o `Bb` en la tonalidad de Do mayor). ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md), [Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **Interpolación Parabólica:** Ajuste de una parábola de segundo grado sobre tres muestras consecutivas alrededor de un máximo o mínimo discreto para estimar su ubicación exacta con precisión sub-muestra o sub-bin. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Inversión de Acorde:** Disposición de un acorde en la que la nota más grave no es su fundamental, sino su 3ª (`1st`), su 5ª (`2nd`) o su 7ª (`3rd`). ([Cap. 5](05-deteccion-bajo-e-inversiones.md))
- **IOI (*Inter-Onset Interval*):** Distancia temporal en segundos entre dos ataques o pulsos consecutivos. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))

---

### K

- **Krumhansl-Schmuckler (Perfiles de):** Vectores de 12 pesos empíricos obtenidos mediante experimentos cognitivos de tono sonda (*probe-tone*) que describen la jerarquía tonal esperada de las 12 notas en los modos mayor y menor. ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md))

---

### M

- **MFCC (*Mel-Frequency Cepstral Coefficients*):** Descriptores compactos de la envolvente espectral en escala perceptual Mel que caracterizan el timbre e instrumentación más que la altura melódica. ([Cap. 6](06-estructura-musical-y-analisis-avanzado.md), [Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md))
- **MIDI (Número de Nota):** Codificación entera de altura temperada donde $69 = A_4$ ($440\text{ Hz}$) y cada unidad equivale a un semitono: $\text{MIDI} = 69 + 12 \log_2(f / A_4)$. ([Cap. 1](01-arquitectura-dsp-y-senal.md), [Cap. 5](05-deteccion-bajo-e-inversiones.md))
- **MIR (*Music Information Retrieval*):** Disciplina científica interdisciplinar (DSP, aprendizaje automático, musicología y psicoacústica) dedicada a extraer conocimiento musical estructurado a partir de audio o partituras. ([README](README.md))
- **MIREX:** *Music Information Retrieval Evaluation eXchange*; campaña internacional anual de evaluación comparativa y estandarizada de algoritmos MIR. ([Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md), [Cap. 8](08-bibliografia-y-recursos-online.md))

---

### N

- **NNLS (*Non-Negative Least Squares*):** Optimización lineal con restricción de no negatividad ($\mathbf{x} \ge 0$) usada en *Chordino* para transcribir mezclas espectrales en notas fundamentales descontando la serie armónica antes de formar el cromagrama. ([Cap. 4](04-deteccion-acordes-y-viterbi.md), [Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md))
- **Nyquist (Frecuencia de):** Mitad de la frecuencia de muestreo ($f_s / 2$); límite superior absoluto de frecuencias representables sin *aliasing* en una señal discreta. ([Cap. 1](01-arquitectura-dsp-y-senal.md))

---

### O

- **ODF (*Onset Detection Function*):** Curva temporal unidimensional cuyos picos indican momentos probables de ataque de eventos sonoros (por diferencia rectificada de energía o flujo espectral). ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))
- **Onset:** Instante de inicio o ataque transitorio de una nota o golpe percusivo. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))

---

### P

- **Parsimonia Armónica:** Principio heurístico que favorece explicaciones simples (tríadas mayores/menores) frente a cualidades raras o complejas (`aug`, `dim`, `power`, `sus`) a igualdad aproximada de evidencia acústica. ([Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **PCM (*Pulse-Code Modulation*):** Representación digital sin comprimir de una onda sonora como secuencia de amplitudes muestreadas a intervalos regulares. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **PCP (*Pitch Class Profile*):** Véase *Cromagrama*.
- **Peak-to-Mean Ratio:** Cociente entre la potencia máxima de una banda espectral y su potencia media; distingue señales tonales estrechas (bajo eléctrico) de impactos percusivos de banda ancha (bombo sordo). ([Cap. 5](05-deteccion-bajo-e-inversiones.md))
- **Principio de Incertidumbre Tiempo-Frecuencia:** Relación inversa fundamental $\Delta f \cdot \Delta t \ge \text{cte}$ que impide lograr simultáneamente alta resolución temporal y alta resolución frecuencial con una sola ventana de análisis fija. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **pYIN:** Extensión probabilística del algoritmo YIN (Mauch & Dixon, 2014) que genera múltiples candidatos de altura por trama y los decodifica con un HMM/Viterbi para obtener trayectorias $f_0$ suaves. ([Cap. 5](05-deteccion-bajo-e-inversiones.md), [Cap. 8](08-bibliografia-y-recursos-online.md))

---

### R

- **Rectificación de Media Onda (*Half-Wave Rectification*):** Operación no lineal $H(x) = \max(0, x)$ usada en detección de *onsets* para conservar únicamente aumentos de energía o magnitud espectral e ignorar caídas. ([Cap. 2](02-deteccion-tempo-bpm-y-pulso.md))
- **RMS (*Root Mean Square*):** Raíz cuadrada de la media de los cuadrados de la amplitud en una ventana; medida física estándar de energía o nivel medio de una señal. ([Cap. 1](01-arquitectura-dsp-y-senal.md), [Cap. 6](06-estructura-musical-y-analisis-avanzado.md))

---

### S

- **Similitud Coseno:** Producto escalar normalizado entre dos vectores ($\frac{\mathbf{a}\cdot\mathbf{b}}{\|\mathbf{a}\|\|\mathbf{b}\|}$), invariante a la escala global de volumen y ampliamente usada para comparar cromagramas contra plantillas de acordes o entre sí en una SSM. ([Cap. 4](04-deteccion-acordes-y-viterbi.md), [Cap. 6](06-estructura-musical-y-analisis-avanzado.md))
- **Softmax con Temperatura:** Función exponencial normalizada $\frac{e^{u_i / T}}{\sum_j e^{u_j / T}}$ que convierte puntuaciones arbitrarias en una distribución de probabilidad cuya nitidez se controla mediante la temperatura inversa. ([Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **SSM (*Self-Similarity Matrix* — Matriz de Auto-Similitud):** Matriz cuadrada $N \times N$ donde cada celda $(i, j)$ cuantifica la similitud armónica, tímbrica o dinámica entre los instantes $i$ y $j$ de una canción, revelando su estructura formal. ([Cap. 6](06-estructura-musical-y-analisis-avanzado.md))
- **STFT (*Short-Time Fourier Transform*):** Transformada de Fourier en Tiempo Corto; calcula la evolución temporal del espectro aplicando la FFT sobre ventanas deslizantes enventanadas. ([Cap. 1](01-arquitectura-dsp-y-senal.md))

---

### T

- **Tonalidad Relativa:** Par de tonalidades (una mayor y una menor natural, separadas por 3 semitonos, como `C` y `Am`) que comparten exactamente las mismas 7 notas y armadura, siendo una fuente frecuente de ambigüedad en análisis global. ([Cap. 3](03-cromagramas-y-deteccion-tonalidad.md), [Cap. 7](07-comparativa-limitaciones-y-hoja-de-ruta.md))
- **Transferable Objects (Zero-Copy):** Mecanismo de la API de Web Workers para transferir la propiedad de un `ArrayBuffer` entre hilos en tiempo constante sin duplicar memoria. ([Cap. 1](01-arquitectura-dsp-y-senal.md))

---

### V

- **Ventana de Hann:** Función de suavizado en campana $w[n] = 0.5(1 - \cos(2\pi n/(N-1)))$ aplicada antes de calcular espectros para suprimir discontinuidades en los bordes y reducir la fuga espectral. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Viterbi (Algoritmo de):** Algoritmo exacto de programación dinámica ($O(T \cdot N^2)$) que halla la secuencia de estados más probable en un HMM dados los costos de emisión y transición. ([Cap. 4](04-deteccion-acordes-y-viterbi.md))
- **Voicing:** Disposición específica de las notas de un acorde en altura e instrumento (traste base, cuerdas pulsadas o inversión de teclado). ([Cap. 5](05-deteccion-bajo-e-inversiones.md))

---

### W

- **WASM (WebAssembly):** Formato binario de ejecución casi nativa en navegadores web, utilizado por `Essentia.js` para ejecutar algoritmos DSP en C++ dentro de un Web Worker. ([Cap. 1](01-arquitectura-dsp-y-senal.md), [Cap. 3](03-cromagramas-y-deteccion-tonalidad.md))
- **Web Audio API:** API estándar del W3C para decodificación, síntesis y análisis de audio de baja latencia directamente en el navegador. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
- **Web Worker:** Hilo de ejecución en segundo plano aislado del hilo principal de la interfaz de usuario, indispensable para cálculos DSP pesados sin congelar el navegador. ([Cap. 1](01-arquitectura-dsp-y-senal.md))

---

### Y

- **YIN:** Algoritmo clásico de estimación de frecuencia fundamental monofónica en dominio temporal (de Cheveigné & Kawahara, 2002) basado en la función de diferencia normalizada acumulada (CMNDF) y umbral absoluto. ([Cap. 1](01-arquitectura-dsp-y-senal.md))
