# Capítulo 8: Bibliografía Científica, Referencias Técnicas, Simuladores y Librerías Online

> **Navegación:** [← Capítulo 7: Comparativa y Hoja de Ruta](07-comparativa-limitaciones-y-hoja-de-ruta.md) · [Índice](README.md) · [Glosario de Términos →](glosario.md)

---

## 1. Libros de Referencia Fundamentales

1. **Müller, M. (2015 / 2ª ed. 2021).** *Fundamentals of Music Processing: Using Python and Jupyter Notebooks*. Springer. ISBN: 978-3-030-69807-2.
   - *La biblia moderna del MIR:* cubre STFT, CQT, cromagramas (CRP, CENS), *beat tracking*, tempogramas, análisis de acordes por HMM/Viterbi y segmentación estructural SSM con implementaciones ejecutables en [audiolabs-erlangen.de/FMP](https://www.audiolabs-erlangen.de/resources/MIR/FMP/C0/C0.html).
2. **Lerch, A. (2023, 2ª ed.).** *An Introduction to Audio Content Analysis: Music Information Retrieval Tasks and Applications*. Wiley-IEEE Press.
   - Enfoque ingenieril completo sobre extracción de descriptores, *pitch tracking*, tonalidad, acordes y evaluación MIR. Sitio web: [audiocontentanalysis.org](https://www.audiocontentanalysis.org/).
3. **Klapuri, A., & Davy, M. (Eds.). (2006).** *Signal Processing Methods for Music Transcription*. Springer.
   - Tratado clásico sobre transcripción polifónica, estimación de $F_0$ múltiple, detección de *onsets* y seguimiento métrico.
4. **Lerdahl, F., & Jackendoff, R. (1983).** *A Generative Theory of Tonal Music* (GTTM). MIT Press.
   - Base teórico-cognitiva de la jerarquía métrica y las reglas de preferencia de *downbeats* implementadas en `meter.ts`.
5. **Smith, J. O. (2007 / 2011).** *Mathematics of the Discrete Fourier Transform (DFT)* y *Spectral Audio Signal Processing*. W3K Publishing (acceso abierto en [ccrma.stanford.edu/~jos/](https://ccrma.stanford.edu/~jos/)).
   - Referencia matemática gratuita de Stanford CCRMA sobre ventanas (Hann), interpolación parabólica, *aliasing* y filtros IIR/FIR.

---

## 2. Artículos Académicos y Científicos por Dominio

### 2.1 Transformadas, CQT, Goertzel y Detección de Altura ($F_0$)
- **Brown, J. C. (1991).** *Calculation of a constant Q spectral transform*. Journal of the Acoustical Society of America (JASA), 89(1), 425–434.
- **Schörkhuber, C., & Klapuri, A. (2010).** *Constant-Q transform toolbox for music processing*. Proceedings of the 7th Sound and Music Computing Conference (SMC).
- **de Cheveigné, A., & Kawahara, H. (2002).** *YIN, a fundamental frequency estimator for speech and music*. JASA, 111(4), 1917–1930. *(Base directa de `detectPitchYIN` en `src/lib/audio/tuning.ts`)*.
- **Mauch, M., & Dixon, S. (2014).** *pYIN: A fundamental frequency estimator using probabilistic threshold distributions*. IEEE ICASSP, pp. 659–663.

### 2.2 Detección de *Onsets*, Tempo (BPM), *Beat Tracking* y Compás
- **Scheirer, E. D. (1998).** *Tempo and beat analysis of acoustic musical signals*. JASA, 103(1), 588–601.
- **Bello, J. P., Daudet, L., Abdallah, S., Duxbury, C., Davies, M., & Sandler, M. B. (2005).** *A tutorial on onset detection in music signals*. IEEE Transactions on Speech and Audio Processing, 13(5), 1035–1047.
- **Ellis, D. P. W. (2007).** *Beat tracking by dynamic programming*. Journal of New Music Research, 36(1), 51–60. *(Base del seguimiento de pulso mediante programación dinámica en `@audio/beat`)*.
- **Moelants, D. (2002).** *Preferred tempo reconsidered*. Proceedings of the 7th International Conference on Music Perception and Cognition (ICMPC), pp. 580–583. *(Explica el sesgo perceptual humano hacia 120 BPM)*.
- **Grosche, P., & Müller, M. (2011).** *Extracting predominant local pulse information from music recordings*. IEEE Transactions on Audio, Speech, and Language Processing, 19(6), 1688–1701.
- **Böck, S., Krebs, F., & Widmer, G. (2016).** *Joint beat and downbeat tracking with recurrent neural networks*. Proceedings of ISMIR, pp. 255–261.
- **Heydari, M., Cwitkowitz, F., & Duan, Z. (2021).** *BeatNet: CRNN and particle filtering for online joint beat downbeat and meter tracking*. Proceedings of ISMIR.

### 2.3 Cromagramas (PCP / HPCP) y Detección de Tonalidad
- **Fujishima, T. (1999).** *Realtime chord recognition of musical sound: a system using Common Lisp Music*. Proceedings of the International Computer Music Conference (ICMC), pp. 464–467. *(Artículo original que introduce el Pitch Class Profile)*.
- **Krumhansl, C. L. (1990).** *Cognitive Foundations of Musical Pitch*. Oxford University Press. *(Origen de los perfiles tonales Krumhansl-Schmuckler usados en `keyDetection.ts`)*.
- **Temperley, D. (1999).** *What's key for key? The Krumhansl-Schmuckler key-finding algorithm reconsidered*. Music Perception, 17(1), 65–100.
- **Gómez, E. (2006).** *Tonal Description of Music Audio Signals*. Tesis Doctoral, Universitat Pompeu Fabra (MTG, Barcelona). *(Define el algoritmo HPCP y el extractor de tonalidad de Essentia)*.
- **Müller, M., & Ewert, S. (2010).** *Towards timbre-invariant audio features for harmony-based music*. IEEE Transactions on Audio, Speech, and Language Processing, 18(3), 649–662. *(Introduce CRP)*.
- **Korzeniowski, F., & Widmer, G. (2018).** *Genre-agnostic key classification with convolutional neural networks*. Proceedings of ISMIR, pp. 264–270.

### 2.4 Reconocimiento de Acordes, Viterbi, Bajo e Inversiones
- **Sheh, A., & Ellis, D. P. W. (2003).** *Chord segmentation and recognition using EM-trained hidden Markov models*. Proceedings of ISMIR, pp. 185–191.
- **Bello, J. P., & Pickens, J. (2005).** *A robust mid-level representation for harmonic content in music signals*. Proceedings of ISMIR, pp. 304–311. *(Beat-synchronous chroma + HMM para acordes)*.
- **Mauch, M., & Dixon, S. (2010).** *Approximate note transcription for the improved identification of difficult chords*. Proceedings of ISMIR, pp. 135–140. *(Introduce NNLS Chroma / Chordino)*.
- **Cho, T., & Bello, J. P. (2014).** *On the relative importance of individual components of chord recognition systems*. IEEE/ACM Transactions on Audio, Speech, and Language Processing, 22(2), 477–492.
- **McVicar, M., Santos-Rodríguez, R., Ni, Y., & De Bie, T. (2014).** *Automatic chord estimation from audio: A review of the state of the art*. IEEE/ACM Transactions on Audio, Speech, and Language Processing, 22(2), 556–575.
- **McFee, B., & Bello, J. P. (2017).** *Structured training for large-vocabulary chord recognition*. Proceedings of ISMIR, pp. 188–194. *(Base de CREMA y acordes con barra/inversiones)*.
- **Park, J., Choi, K., Jeon, S., Kim, D., & Park, J. (2019).** *A Bi-Directional Transformer for Musical Chord Recognition*. Proceedings of ISMIR, pp. 620–627. *(Arquitectura BTC)*.
- **Burgoyne, J. A., Wild, J., & Fujinaga, I. (2011).** *An expert ground truth set for audio chord recognition and music analysis*. Proceedings of ISMIR, pp. 633–638. *(Corpus McGill Billboard)*.

### 2.5 Estructura Musical (SSM) y Separación de Fuentes
- **Foote, J. (2000).** *Automatic audio segmentation using a measure of audio novelty*. IEEE International Conference on Multimedia and Expo (ICME), pp. 452–455. *(Kernel en tablero de ajedrez sobre SSM, usado en `structure.ts`)*.
- **McFee, B., & Ellis, D. P. W. (2014).** *Analyzing song structure with spectral clustering*. Proceedings of ISMIR, pp. 405–410.
- **Nieto, O., & Bello, J. P. (2016).** *Systematic exploration of computational music structure research*. Proceedings of ISMIR, pp. 547–553. *(Framework MSAF)*.
- **Rouard, S., Massa, F., & Défossez, A. (2023).** *Hybrid Transformers for Music Source Separation*. IEEE ICASSP. *(Arquitectura HTDemucs)*.
- **Kim, T., & Nam, J. (2023).** *All-In-One Metrical and Functional Structure Analysis with Neighborhood Attentions on Demixed Audio*. IEEE WASPAA.

---

## 3. Librerías, Plataformas y Herramientas Online

### 3.1 Ecosistema JavaScript / WebAssembly (Navegador)
- **Essentia.js** (MTG, Universitat Pompeu Fabra) — Núcleo WASM usado por esta aplicación para `HPCP`, `KeyExtractor` y `TonalExtractor`: [mtg.github.io/essentia.js](https://mtg.github.io/essentia.js/) · [Repositorio GitHub](https://github.com/MTG/essentia.js)
- **Meyda** — Extractor ligero de características de audio en JavaScript (MFCC, Chroma, Spectral Centroid, RMS) compatible con Web Audio API: [meyda.js.org](https://meyda.js.org/)
- **web-audio-beat-detector** — Detección de BPM y *offset* usada en `src/lib/audio/tempo.ts`: [github.com/chrisguttandin/web-audio-beat-detector](https://github.com/chrisguttandin/web-audio-beat-detector)
- **@audio/beat** — Detección de *onsets* y seguimiento de pulsos por programación dinámica usada en `src/lib/audio/beatWorker.ts`: [npmjs.com/package/@audio/beat](https://www.npmjs.com/package/@audio/beat)
- **ONNX Runtime Web** — Ejecución de modelos neuronales (BeatNet, HTDemucs, CREMA/BTC) en WebAssembly y WebGPU dentro del navegador: [onnxruntime.ai/docs/tutorials/web/](https://onnxruntime.ai/docs/tutorials/web/)
- **Tonal.js** — Teoría musical computacional en TypeScript (escalas, acordes, intervalos, inversiones): [github.com/tonaljs/tonal](https://github.com/tonaljs/tonal)
- **MDN Web Audio API** — Documentación oficial del estándar `AudioContext`, `decodeAudioData` y `AudioWorklet`: [developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Audio_API)

### 3.2 Ecosistema Python Científico (Prototipado e Investigación)
- **librosa** — Librería estándar de Python para análisis de música y audio (CQT, cromagramas, *beat tracking*, tempogramas, SSM): [librosa.org](https://librosa.org/)
- **madmom** — Librería Python de MIR orientada a *beat/downbeat tracking* con redes neuronales y DBN: [github.com/CPJKU/madmom](https://github.com/CPJKU/madmom)
- **mir_eval** — Implementación oficial de las métricas de evaluación MIREX (acordes, beats, tonalidad, estructura): [craffel.github.io/mir_eval/](https://craffel.github.io/mir_eval/)
- **MSAF (Music Structure Analysis Framework)** — Colección de algoritmos de segmentación estructural (Foote, SCluster, CNMF): [github.com/urinieto/msaf](https://github.com/urinieto/msaf)
- **Demucs (Meta Research)** — Separación de fuentes musicales (*drums, bass, vocals, other*): [github.com/facebookresearch/demucs](https://github.com/facebookresearch/demucs)

### 3.3 Herramientas Visuales, Simuladores y Recursos Interactivos Online
- **FMP Notebooks (Fundamentals of Music Processing)** — Cuadernos interactivos online con explicaciones paso a paso, visualizaciones de SSM, cromagramas, Viterbi y tempogramas: [audiolabs-erlangen.de/FMP](https://www.audiolabs-erlangen.de/resources/MIR/FMP/C0/C0.html)
- **Sonic Visualiser + Chordino Vamp Plugin** — Herramienta gratuita de escritorio (Windows/macOS/Linux) imprescindible para inspeccionar espectrogramas, cromagramas NNLS, *onsets* y acordes superpuestos sobre el audio: [sonicvisualiser.org](https://www.sonicvisualiser.org/) · [Chordino / NNLS Chroma](https://www.isophonics.net/nnls-chroma)
- **Seeing Circles, Sines, and Signals** (Jackscha) — Simulador visual interactivo en navegador sobre muestreo, teorema de Nyquist, *aliasing*, DFT y ventanas: [jackschaedler.github.io/circles-sines-signals/](https://jackschaedler.github.io/circles-sines-signals/)
- **Musicca / Tone.js Interactive Tonnetz** — Visualizadores de relaciones armónicas y círculos de quintas en navegador: [chromatone.center](https://chromatone.center/)
- **MIREX Wiki (Evaluaciones Anuales)** — Resultados históricos y definiciones de tareas estándar en MIR: [music-ir.org/mirex/wiki](https://www.music-ir.org/mirex/wiki/MIREX_HOME)

---

**Siguiente sección:** [Glosario Técnico Exhaustivo →](glosario.md)
