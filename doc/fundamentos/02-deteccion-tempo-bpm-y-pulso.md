# Capítulo 2: Detección de Tempo (BPM), Onsets, Beat Tracking y Compás

> **Navegación:** [← Capítulo 1: Señal Digital y Arquitectura](01-arquitectura-dsp-y-senal.md) · [Índice](README.md) · [Capítulo 3: Cromagramas y Tonalidad →](03-cromagramas-y-deteccion-tonalidad.md) · [Glosario](glosario.md)

---

## 1. Anatomía Temporal de la Música: Onset, Beat, Tempo y Compás

En el dominio temporal, la percepción humana organiza los eventos sonoros en una **jerarquía métrica** (Lerdahl & Jackendoff, 1983) compuesta por cuatro niveles distintos que los algoritmos MIR deben resolver en cadena:

1. **Ataque (*Onset*):** Instante en que comienza un evento sonoro discreto (un golpe de bombo, un rasgueo, el inicio de una sílaba). Físicamente se manifiesta como un incremento súbito de energía, flujo espectral o cambio de fase.
2. **Pulso (*Beat* o *Tactus*):** Secuencia periódica (o cuasi-periódica en interpretaciones humanas con *rubato*) de instantes que un oyente marcaría con el pie. No todo *onset* es un *beat*, y un *beat* puede existir incluso en un silencio (síncopa).
3. **Tempo (BPM — *Beats Per Minute*):** Velocidad del pulso principal:
   $$\text{BPM} = \frac{60}{\text{IOI}_{\text{beat}}}$$
   donde $\text{IOI}_{\text{beat}}$ (*Inter-Onset Interval* o intervalo entre pulsos) se mide en segundos.
4. **Compás (*Meter*) y Tiempo Fuerte (*Downbeat*):** Agrupación periódica de $K$ pulsos en compases ($2/4, 3/4, 4/4, 6/8, 5/4, 7/8\dots$) donde el primer pulso de cada compás (*downbeat*) presenta mayor saliencia acústica y armónica.

```mermaid
flowchart LR
    S["Señal PCM Mono"] --> A["1. Tempo Global y Offset<br/>(web-audio-beat-detector / detectBPM)"]
    S --> B["2. Onsets y Beat Tracking<br/>(@audio/beat en BeatWorker)"]
    A --> C["3. Saliencia Acústica y Armónica por Beat"]
    B --> C
    C --> D["4. Estimación de Compás y Downbeats<br/>(meter.ts: 10 compases + rejillas 2x y 3x)"]
```

---

## 2. Detección de Tempo (BPM) y *Offset* del Primer Beat

La aplicación utiliza una arquitectura de doble capa en `src/lib/audio/tempo.ts` y `src/utils/webAudioAnalyzer.ts`.

### 2.1 Motor Principal: `web-audio-beat-detector` (`tempo.ts`)
La función `analyzeTempo(audioBuffer, { minTempo: 60, maxTempo: 180 })` invoca primero `guess()` y, si falla el anclaje de fase (*offset*), recurre a `analyze()`.

El algoritmo interno de `web-audio-beat-detector` (basado en la familia de detectores en dominio temporal de Scheirer, 1998 y la implementación clásica de Joe Sullivan / BeatDetektor para Web Audio) sigue este esquema:
1. **Filtrado paso bajo ($\approx 150\text{ Hz}$):** A través de un `OfflineAudioContext` con un `BiquadFilterNode` paso bajo, aísla el contenido de bombo y bajo eléctrico, eliminando platillos, voz y rasgueos agudos que introducen ruido rítmico de alta frecuencia.
2. **Detección de picos de amplitud:** Divide la señal filtrada en ventanas y busca máximos locales por encima de un umbral adaptativo, respetando un tiempo de guarda mínimo entre picos.
3. **Histograma de intervalos entre picos:** Calcula las diferencias temporales $\Delta t$ entre picos cercanos, las agrupa en *bins* candidatos a tempo dentro del rango $[60, 180]\text{ BPM}$ (plegando octavas $\times 2$ o $/2$ cuando caen fuera del rango) y selecciona el intervalo modal más consistente.
4. **Cálculo de *offset*:** En `guess()`, proyecta el período ganador sobre los picos iniciales para determinar el segundo exacto del primer pulso alineado (`offset` en segundos).

### 2.2 Motor de Respaldo: Autocorrelación de Envolvente (`detectBPM()` en `webAudioAnalyzer.ts`)
Si `analyzeTempo()` lanza una excepción (p. ej., canciones ambientales o sin bombo marcado), `webAudioAnalyzer.ts` ejecuta `detectBPM()`:

1. **Submuestreo rápido:** Reduce la señal a $f_{s,\text{down}} \approx 2\,205\text{ Hz}$.
2. **Envolvente de energía RMS:** Calcula la energía cuadrática media en tramas no solapadas de $20\text{ ms}$ ($f_{\text{frames}} \approx 50\text{ Hz}$):
   $$E[m] = \sqrt{\frac{1}{L}\sum_{i=0}^{L-1} x_{\text{down}}[mL + i]^2}$$
3. **Función de detección de *onsets* (ODF) por diferencia rectificada de primer orden:**
   $$\text{ODF}[m] = \max\big(0,\; E[m] - E[m-1]\big)$$
   La rectificación de media onda (*half-wave rectification*) es crucial: solo nos interesan los **incrementos** de energía (ataques), no los decaimientos (*decays*).
4. **Autocorrelación en el rango 60–180 BPM:** Evalúa retardos $\tau \in [\tau_{\min}, \tau_{\max}]$ correspondientes a $\text{BPM} \in [60, 180]$:
   $$R(\tau) = \frac{1}{M - \tau}\sum_{m=0}^{M-\tau-1} \text{ODF}[m]\cdot \text{ODF}[m+\tau]$$
5. **Normalización de octava:** Si el BPM resultante es $< 65$, lo duplica; si es $> 170$, lo divide entre $2$, acotándolo finalmente a $[50, 220]\text{ BPM}$.

---

## 3. Detección de *Onsets* y *Beat Tracking* (`@audio/beat` en `beatWorker.ts`)

Mientras que `tempo.ts` busca un **tempo escalar global**, la alineación de acordes y el cálculo de compás requieren la lista exacta de **marcas temporales de cada pulso** (`beats[]`) y **ataques** (`onsets[]`). Esto se ejecuta en `beatWorker.ts` (`src/lib/audio/onsets.ts`) mediante la librería `@audio/beat`:

1. **Flujo Espectral (*Spectral Flux*):** A diferencia de la energía RMS global, `@audio/beat` calcula espectrogramas STFT sucesivos y mide el incremento positivo de magnitud por cada banda espectral:
   $$\text{SF}[m] = \sum_{k=0}^{K-1} H\Big(|X[m, k]| - |X[m-1, k]|\Big)$$
   donde $H(z) = \frac{z + |z|}{2}$ es la rectificación de media onda. Esto permite detectar ataques suaves de notas nuevas (como un cambio de acorde en piano o guitarra) aunque el volumen RMS total apenas cambie.
2. **Seguimiento de pulso por Programación Dinámica (algoritmo de Ellis, 2007):** Busca la secuencia de tiempos de pulso $\{t_1, t_2, \dots, t_B\}$ que maximiza simultáneamente la coincidencia con la curva ODF y la regularidad rítmica respecto al período estimado $\Delta_0 = 60 / \text{BPM}$:
   $$C(\{t_i\}) = \sum_{i=1}^{B} \text{ODF}(t_i) - \alpha \sum_{i=2}^{B} \left(\log_2\frac{t_i - t_{i-1}}{\Delta_0}\right)^2$$
   Esta formulación permite seguir ligeras variaciones expresivas de tempo humano (*tempo drift*) sin perder el anclaje al pulso subyacente.

---

## 4. Estimación de Compás y *Downbeats* (`src/lib/audio/meter.ts`)

Uno de los módulos más sofisticados de la aplicación es `estimateMeter()` en `src/lib/audio/meter.ts`, capaz de distinguir entre **10 compases distintos**:
- **Simples y compuestos estándar:** `2/4`, `3/4`, `4/4`, `6/8`.
- **Amalgama, irregulares y compuestos complejos:** `5/4`, `7/4`, `5/8`, `7/8`, `9/8`, `12/8`.

### 4.1 Vector de Saliencia por Beat (`computeBeatSaliences`)
Basándose en las reglas de preferencia métrica de Lerdahl & Jackendoff (1983), cada pulso $b_i$ recibe una puntuación de acentuación (*saliencia*) combinando tres fuentes de evidencia:

1. **Energía acústica local (en ventana de $\pm 40\text{ ms}$):**
   - Energía RMS de banda ancha ($55\%$).
   - Ataque transitorio ($28\%$): incremento respecto a los $60\text{ ms}$ previos, $\max(0, E_{\text{curr}} - E_{\text{pre}})$.
   - Energía en sub-banda grave ($17\%$): extraída mediante un filtro paso bajo IIR de 1 polo con frecuencia de corte $f_c = 220\text{ Hz}$ para resaltar el bombo y el bajo en el tiempo 1.
2. **Proximidad a *onsets*:** Si existe un *onset* dentro de $\pm 45\text{ ms}$, añade hasta $+0.35$ proporcionalmente a su cercanía.
3. **Ritmo armónico (cambios de acorde):** Cuando se dispone de acordes detectados, cualquier beat dentro de $\pm 120\text{ ms}$ de un cambio de acorde recibe un impulso de $+0.60$. En música tonal, los cambios armónicos ocurren abrumadoramente en el *downbeat* (o en el tiempo 3 en 4/4).

### 4.2 Plantillas Métricas Multi-Agrupación y Autocorrelación
Para cada compás candidato de longitud $K$, `evaluateGrid()` evalúa:
- **Todas las fases posibles** $\phi \in \{0, \dots, K-1\}$ (ya que el análisis puede empezar en anacrusa).
- **Variantes de subdivisión aditiva**, por ejemplo para `7/8`: `2+2+3`, `3+2+2`, `2+3+2`, `4+3` y `3+4`.
- **Puntuación combinada:** Error absoluto medio (MAE) frente a la plantilla ($55\%$) + correlación de Pearson ($45\%$), ponderado por el contraste del tiempo fuerte (`profile[0]`) frente al resto y multiplicado por $(1 + 0.65 \cdot r[K])$, donde $r[K]$ es la **autocorrelación de Pearson normalizada por solapamiento** al retardo $K$:
  $$r[K] = \text{Pearson}(s[0 \dots n-K-1],\; s[K \dots n-1]) \cdot \min\left(1, \frac{n-K}{\max(4, K)}\right)$$
- **Reglas de parsimonia (*Navaja de Ockham métrica*):** Evitan que compases múltiplos (`6/8`, `12/8`, `9/8`) ganen falsamente frente a `3/4` o `4/4` simplemente porque $2 \times 3 = 6$ o $3 \times 4 = 12$ también exhiben periodicidad. Se exige jerarquía real entre acento primario y secundario.

### 4.3 Evaluación Multi-Rejilla (2x y 3x) para Compases Irregulares y Compuestos
Un problema clásico del *beat tracking* estándar es que el rastreador de pulsos suele fijarse en la **negra** (en `7/8` = $3.5$ negras por compás, ¡un número no entero!) o en la **negra con puntillo** (en `6/8` o `12/8`). `estimateMeter()` resuelve esto brillantemente mediante dos pasadas adicionales:
1. **Rejilla de subdivisión 2x (`buildSubdivisionGrid2x`):** Inserta los puntos medios (corcheas) entre pulsos cuando $\text{IOI}_{\text{beat}} \ge 0.34\text{ s}$ y busca compases de medio tiempo (`5/8`, `7/8`, `9/8` aksak) verificando que existan *downbeats* genuinos en índices impares (*half-beat downbeats*).
2. **Rejilla de subdivisión 3x (`buildSubdivisionGrid3x`):** Si ganó un compás simple (`2/4`, `3/4`, `4/4`) con $\text{IOI}_{\text{beat}} \ge 0.48\text{ s}$, compara la energía bruta a $1/3$ y $2/3$ del pulso (*triplet feel*) frente a $1/2$ (*duple feel*). Si los tresillos superan en $> 18\%$ al punto medio binario, reevalúa sobre la rejilla 3x como `6/8`, `9/8` o `12/8`.

---

## 5. Puntos Fuertes, Debilidades y Opciones de Mejora

### Puntos Fuertes
- **Resistencia a errores de octava en compases compuestos e irregulares:** La inspección de sub-rejillas 2x y 3x supera la limitación habitual de muchos sistemas MIR comerciales que solo operan en $3/4$ y $4/4$.
- **Fusión de ritmo armónico en `meter.ts`:** Al incorporar cambios de acorde en la segunda pasada de `estimateMeter()` (`webAudioAnalyzer.ts` línea 407), el detector de compás aprovecha la armonía para ubicar el tiempo 1 incluso en baladas sin batería.
- **Parsimonia explícita:** Las penalizaciones cruzadas entre `2/4` vs `4/4`, `3/4` vs `6/8` y `4/4` vs `12/8` evitan el sobreajuste a períodos largos.

### Puntos Débiles
1. **Ambigüedad de octava métrica (BPM doble/mitad):** Es el fallo más célebre de la estimación de tempo (*half-time / double-time error*, p. ej., detectar $70\text{ BPM}$ en un tema *drum & bass* de $140\text{ BPM}$ o $160\text{ BPM}$ en una balada de $80\text{ BPM}$ con subdivisión marcada en corcheas). Tanto `web-audio-beat-detector` como `detectBPM()` aplican heurísticas rígidas de plegado al rango $[65, 170]\text{ BPM}$ sin modelar un prior de distribución humana de tempos (curva gaussiana centrada en $\sim 120\text{ BPM}$).
2. **Asunción de tempo estacionario:** `tempo.ts` devuelve un único BPM global y `alignChordsToBeats()` depende de una rejilla relativamente constante. Canciones grabadas sin metrónomo (*live acoustic*), con *ritardando* al final o cambios de tempo entre estrofa y estribillo pierden sincronía progresiva.
3. **Subdivisiones 2x/3x interpoladas linealmente:** `buildSubdivisionGrid2x()` y `3x` asumen corcheas rectas ($0.5$ o $0.333 / 0.667$), por lo que piezas con *swing* pronunciado (ratios $\approx 0.60\text{–}0.66$) pueden no activar correctamente el umbral de tresillo o sufrir ligeras desviaciones de fase.
4. **Doble ejecución sin compartir ODF:** `analyzeTempo()` (`web-audio-beat-detector`) y `analyzeBeatsAndOnsets()` (`@audio/beat`) procesan el mismo `AudioBuffer` por separado; en ocasiones sus estimaciones de BPM pueden diferir en una octava ($2\times$), produciendo una rejilla de beats incompatible con el `bpm` reportado.

### Opciones de Mejora Posibles
1. **Consenso de Tempo + Prior Bayesiano de Tactus:** Calcular un **Tempograma de Fourier o Autocorrelación Log-Lag** (Grosche & Müller, 2011) combinando la ODF multibanda y ponderando los picos con un *prior* log-normal centrado en $115\text{–}125\text{ BPM}$ (Moelants, 2002).
2. **Unificación `tempo.ts` ↔ `onsets.ts`:** Usar la propia curva ODF de `@audio/beat` o verificar que el `tempo` de `analyzeTempo` y el `IOI` mediano de `detectedBeats` sean coherentes (si la razón es $\approx 2.0$ o $0.5$, reconciliar explícitamente antes de calcular `meter.ts`).
3. **Redes Neuronales Temporales (TCN) + DBN (*Dynamic Bayesian Network*):** Modelos ligeros como **BeatNet** (Heydari et al., 2021) o **madmom** (Böck et al., 2016) predicen conjuntamente probabilidades por frame de *beat* y *downbeat* y las decodifican con un DBN capaz de seguir cambios de tempo y compás en tiempo real. Estos modelos pueden ejecutarse en navegador vía **ONNX Runtime Web** (~2–5 MB cuantizados).
4. **Detección de *Swing Ratio*:** Medir la distribución de energía en el rango $[0.50, 0.70]$ dentro del beat para distinguir *shuffle/swing* en $4/4$ de un auténtico $12/8$.

---

**Siguiente capítulo:** [Capítulo 3: Cromagramas (PCP/HPCP) y Detección de Tonalidad →](03-cromagramas-y-deteccion-tonalidad.md)
