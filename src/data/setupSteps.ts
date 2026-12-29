import type { SetupConfigState, SetupStepId } from '../types/setup';

export interface SetupStepLink {
  label: string;
  url: string;
}

export interface SetupStepDefinition {
  id: SetupStepId;
  number: string;
  shortTitle: string;
  title: string;
  requiredOnFirstRun?: boolean;
  optional?: boolean;
  purpose: string;
  ifSkipped: string;
  buildExample: (config: SetupConfigState) => { label: string; code: string };
  instructions: string[];
  links: SetupStepLink[];
}

export const SETUP_STEPS: SetupStepDefinition[] = [
  {
    id: 'author',
    number: '01',
    shortTitle: 'Usuario autor',
    title: 'Identidad del usuario autor',
    requiredOnFirstRun: true,
    purpose:
      'Define quién es el único propietario autorizado para iniciar sesión en modo autor, editar canciones, ver borradores privados, usar las herramientas de estudio y realizar cambios en el repositorio. Nadie más podrá acceder a las funciones de edición ni a este asistente.',
    ifSkipped:
      'Es el único paso obligatorio cuando instalas la app por primera vez: sin un usuario fijado, el resto de funciones administrativas permanecen bloqueadas o no permiten autenticar al autor en producción.',
    buildExample: (cfg) => ({
      label: 'Ejemplo en .env (servidor y compilación)',
      code: [
        `VITE_GITHUB_ALLOWED_USER="${cfg.author.githubUser || 'tu_usuario_github'}"`,
        `AUTHORIZED_GITHUB_USER="${cfg.author.githubUser || 'tu_usuario_github'}"`,
        `VITE_AUTHORIZED_AUTHOR_EMAIL="${cfg.author.email || 'tu_correo@gmail.com'}"`,
        `AUTHORIZED_AUTHOR_EMAIL="${cfg.author.email || 'tu_correo@gmail.com'}"`,
        'AUTH_SESSION_SECRET="cadena_aleatoria_larga_de_64_caracteres"'
      ].join('\n')
    }),
    instructions: [
      'Crea o inicia sesión en tu cuenta gratuita de GitHub y copia tu nombre de usuario exacto en minúsculas.',
      'Elige el correo electrónico de Google que usarás si conectas Google Drive para maquetas privadas.',
      'Para generar un AUTH_SESSION_SECRET seguro en servidor ejecuta en tu terminal: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))".',
      'En despliegues con GitHub Actions, añade VITE_GITHUB_ALLOWED_USER como variable en Settings -> Secrets and variables -> Actions -> Variables.'
    ],
    links: [
      { label: 'Crear cuenta en GitHub', url: 'https://github.com/signup' },
      { label: 'Guía completa desde cero', url: 'https://github.com/tonygb/cancionero' }
    ]
  },
  {
    id: 'github-sync',
    number: '02',
    shortTitle: 'GitHub Sync',
    title: 'Repositorio y sincronización con GitHub',
    purpose:
      'Conecta el cancionero con tu repositorio de GitHub para guardar automáticamente cada canción (songs/*.md), catálogo (catalog.json), álbumes (albums.json) y portadas mediante commits y push atómicos desde el navegador.',
    ifSkipped:
      'Seguirás pudiendo crear y editar canciones, pero los cambios quedarán guardados únicamente en la base de datos local (IndexedDB) de este navegador y tendrás que exportar los archivos Markdown manualmente para publicarlos.',
    buildExample: (cfg) => ({
      label: 'Ejemplo de repositorio destino y token',
      code: [
        `Repositorio: https://github.com/${cfg.author.githubUser || 'tu_usuario'}/${cfg.github.repo || 'cancionero'}`,
        `Rama:        ${cfg.github.branch || 'main'}`,
        `Auto-commit: ${cfg.github.autoCommit ? 'activado' : 'manual'}`,
        'Token PAT:   github_pat_... (Fine-grained con Contents: Read & write)'
      ].join('\n')
    }),
    instructions: [
      'Haz fork o sube una copia del proyecto a tu propio repositorio de GitHub (por ejemplo: tu_usuario/cancionero).',
      'En GitHub ve a Settings -> Developer settings -> Personal access tokens -> Fine-grained tokens -> Generate new token.',
      'En Repository access elige "Only select repositories" y selecciona tu repositorio de cancionero.',
      'En Repository permissions despliega "Contents" y marca "Read and write" (Metadata se añade automáticamente).',
      'Guarda el token en tu gestor de contraseñas e introdúcelo únicamente desde la ventana "Acceso Autor" de la app.'
    ],
    links: [
      { label: 'Crear Fine-grained Token en GitHub', url: 'https://github.com/settings/personal-access-tokens/new' },
      { label: 'Crear Token Clásico (repo, read:user)', url: 'https://github.com/settings/tokens/new?description=Cancionero+Auto+Commit&scopes=repo,read:user' }
    ]
  },
  {
    id: 'r2-storage',
    number: '03',
    shortTitle: 'Maquetas R2',
    title: 'Almacenamiento de maquetas en Cloudflare R2',
    optional: true,
    purpose:
      'Permite subir y reproducir maquetas de audio públicas y portadas desde cualquier dispositivo con 10 GB gratuitos al mes y 0 € de coste de tráfico de salida (egress). El Worker incluye soporte de cabeceras HTTP Range para poder avanzar o retroceder en el audio desde el móvil.',
    ifSkipped:
      'Las maquetas subidas se guardarán únicamente como archivos locales en el navegador (localBlobKey en IndexedDB) y solo podrás escucharlas en el equipo donde las subiste, o bien mediante enlaces externos (Spotify, SoundCloud, URL directa).',
    buildExample: (cfg) => {
      const bucket = cfg.r2.bucketName || 'cancionero-audio';
      const urlPrefix = cfg.r2.publicBaseUrl ? `${cfg.r2.publicBaseUrl}/` : '/api/media/';
      return {
        label: 'Ejemplo en wrangler.toml y subida CLI',
        code: [
          '[[r2_buckets]]',
          'binding = "AUDIO_BUCKET"',
          `bucket_name = "${bucket}"`,
          '',
          '# Subir una maqueta desde tu ordenador:',
          `node scripts/r2-upload.mjs ./maquetas/mi-tema.mp3 --bucket ${bucket} --slug mi-tema --visibility ${cfg.r2.defaultVisibility}`,
          `# URL resultante para audioUrl: ${urlPrefix}${cfg.r2.defaultVisibility}/mi-tema.mp3`
        ].join('\n')
      };
    },
    instructions: [
      'Crea una cuenta gratuita en Cloudflare Dashboard y activa R2 Object Storage (incluye 10 GB/mes sin coste).',
      'Crea el bucket desde el panel o con CLI: npx wrangler r2 bucket create ' + 'cancionero-audio.',
      'Comprueba el bloque [[r2_buckets]] en wrangler.toml vinculando AUDIO_BUCKET al nombre de tu bucket.',
      'Usa node scripts/r2-upload.mjs ruta/al/audio.mp3 --slug mi-cancion --visibility public para subir audios (puedes añadir --dry-run para probar).',
      'Pega la URL devuelta en el campo audioUrl o en una toma dentro de la ficha de la canción. Las claves bajo private/* nunca se exponen públicamente.'
    ],
    links: [
      { label: 'Panel de Cloudflare', url: 'https://dash.cloudflare.com/' },
      { label: 'Documentación de Cloudflare R2', url: 'https://developers.cloudflare.com/r2/' }
    ]
  },
  {
    id: 'google-drive',
    number: '04',
    shortTitle: 'Google Drive',
    title: 'Almacenamiento privado en Google Drive',
    optional: true,
    purpose:
      'Guarda maquetas privadas (inéditas o borradores en proceso) y vídeos musicales exportados directamente en tu cuenta personal de Google Drive usando el permiso mínimo drive.file, sin subir archivos pesados al repositorio público de GitHub.',
    ifSkipped:
      'El catálogo público y las maquetas en R2 o enlaces externos seguirán funcionando, pero no podrás respaldar ni reproducir grabaciones privadas entre dispositivos mediante Google Drive.',
    buildExample: () => ({
      label: 'Ejemplo de configuración pública en firebase-applet-config.json',
      code: JSON.stringify(
        {
          projectId: 'tu-project-id',
          appId: '1:1234567890:web:abcdef123456',
          apiKey: 'AIzaSy...',
          authDomain: 'tu-project-id.firebaseapp.com',
          storageBucket: 'tu-project-id.firebasestorage.app',
          messagingSenderId: '1234567890',
          oAuthClientId: '1234567890-xxxxx.apps.googleusercontent.com'
        },
        null,
        2
      )
    }),
    instructions: [
      'Crea un proyecto en Firebase Console y registra una aplicación Web (</>) para obtener los campos de firebase-applet-config.json.',
      'En Firebase -> Build -> Authentication -> Sign-in method, habilita Google y añade tu dominio (localhost, github.io, dominio propio) en Authorized domains.',
      'En Google Cloud Console (mismo proyecto), entra en APIs & Services -> Library y habilita "Google Drive API".',
      'En Google Auth Platform / OAuth consent screen, selecciona tipo External, añade el scope https://www.googleapis.com/auth/drive.file y agrega tu correo en "Test users" mientras la app esté en pruebas.',
      'Copia el OAuth Client ID web en el campo oAuthClientId de firebase-applet-config.json y pulsa "Conectar Google Drive" aquí mismo para probarlo.'
    ],
    links: [
      { label: 'Firebase Console', url: 'https://console.firebase.google.com/' },
      { label: 'Google Cloud Console', url: 'https://console.cloud.google.com/' }
    ]
  },
  {
    id: 'spotify-api',
    number: '05',
    shortTitle: 'API Spotify',
    title: 'API oficial de Spotify (Importación de discos)',
    optional: true,
    purpose:
      'Permite que la herramienta "Importar Disco (Spotify)" consulte la API oficial (/api/spotify/album/:id) mediante Client Credentials para obtener título, artista, fecha de lanzamiento, portada en alta resolución, lista completa de pistas y duraciones exactas.',
    ifSkipped:
      'No se pierde la importación: cuando no hay credenciales en el servidor, la aplicación intenta extraer los datos públicos mediante Spotify Embed/oEmbed y siempre ofrece modo manual de respaldo.',
    buildExample: () => ({
      label: 'Ejemplo de variables privadas en servidor (.env / Cloudflare secrets)',
      code: [
        'SPOTIFY_CLIENT_ID="tu_client_id_de_spotify"',
        'SPOTIFY_CLIENT_SECRET="tu_client_secret_de_spotify"',
        '',
        '# En Cloudflare Workers:',
        'npx wrangler secret put SPOTIFY_CLIENT_ID',
        'npx wrangler secret put SPOTIFY_CLIENT_SECRET'
      ].join('\n')
    }),
    instructions: [
      'Inicia sesión en Spotify for Developers (sirve una cuenta gratuita de Spotify, no requiere Premium).',
      'Haz clic en "Create app", indica un nombre (ej. Cancionero Personal) y marca "Web API".',
      'Añade http://localhost:3000 en Redirect URIs (el formulario lo exige aunque el servidor use Client Credentials).',
      'Entra en Settings de tu nueva app y copia Client ID y Client Secret.',
      'Guárdalos únicamente en las variables de entorno del servidor (.env o Secrets del proveedor). Nunca los pongas con prefijo VITE_ ni los subas a GitHub.'
    ],
    links: [
      { label: 'Spotify Developer Dashboard', url: 'https://developer.spotify.com/dashboard' }
    ]
  },
  {
    id: 'gemini-ai',
    number: '06',
    shortTitle: 'Gemini IA',
    title: 'Análisis y transcripción con Gemini API',
    optional: true,
    purpose:
      'Potencia el servidor (/api/analyze-audio, /api/transcribe-lyrics y /api/transcribe-guitar-tab) para analizar tempo, tonalidad y progresión de acordes con IA, transcribir y sincronizar letras cantadas (LRC) y convertir solos o arpegios de guitarra a tablatura.',
    ifSkipped:
      'La aplicación sigue siendo 100 % funcional sin costes ni claves API usando el motor local Web Audio DSP + Essentia.js (detección de BPM, tonalidad y acordes) y Whisper directamente en el navegador.',
    buildExample: (cfg) => ({
      label: 'Ejemplo de variables en servidor (.env)',
      code: [
        'GEMINI_API_KEY="AIzaSy..."',
        `GEMINI_AUDIO_MODEL="${cfg.gemini.audioModel || 'gemini-4-hydrogen'}"`,
        `GEMINI_TRANSCRIBE_MODEL="${cfg.gemini.transcribeModel || 'gemini-4-hydrogen'}"`
      ].join('\n')
    }),
    instructions: [
      'Entra en Google AI Studio con tu cuenta de Google y acepta los términos.',
      'Accede a "Get API key" y pulsa "Create API key" (en un proyecto nuevo o existente).',
      'Copia la clave y añádela únicamente en el entorno del servidor como GEMINI_API_KEY (o con wrangler secret put GEMINI_API_KEY).',
      'Opcionalmente ajusta el nombre del modelo preferido en este paso si deseas un alias distinto para audio o transcripción.'
    ],
    links: [
      { label: 'Google AI Studio · API Keys', url: 'https://aistudio.google.com/app/apikey' }
    ]
  },
  {
    id: 'ollama-local',
    number: '07',
    shortTitle: 'Ollama local',
    title: 'Asistente de letras local con Ollama',
    optional: true,
    purpose:
      'Permite conectar un modelo de lenguaje ejecutado en tu propio ordenador para redactar borradores, rimas o ideas de letras sin enviar tus versos a servicios en la nube ni consumir cuota de API.',
    ifSkipped:
      'Escribirás letras manualmente o con las herramientas habituales de edición; el resto de la aplicación (acordes, análisis DSP, tablaturas, sincronización y exportación) no depende de Ollama.',
    buildExample: (cfg) => ({
      label: 'Ejemplo de arranque local con CORS habilitado',
      code: [
        `# URL configurada: ${cfg.ollama.baseUrl || 'http://localhost:11434'}`,
        `ollama pull ${cfg.ollama.model || 'llama3.2'}`,
        'OLLAMA_ORIGINS="*" ollama serve'
      ].join('\n')
    }),
    instructions: [
      'Descarga e instala Ollama en tu ordenador (macOS, Linux o Windows).',
      'Descarga un modelo ligero recomendado para escritura: ollama pull llama3.2 (o qwen2.5:3b).',
      'Inicia el servidor permitiendo peticiones del navegador con: OLLAMA_ORIGINS="*" ollama serve.',
      'Pulsa "Probar conexión" en este paso para comprobar que la URL responde y listar tus modelos instalados.',
      'Nota: si abres el cancionero por HTTPS, algunos navegadores bloquean llamadas HTTP a localhost por contenido mixto (usa un túnel HTTPS o la versión local http://localhost:3000).'
    ],
    links: [
      { label: 'Descargar Ollama', url: 'https://ollama.com/download' },
      { label: 'Biblioteca de modelos Ollama', url: 'https://ollama.com/library' }
    ]
  },
  {
    id: 'stem-separator',
    number: '08',
    shortTitle: 'Stems Demucs',
    title: 'Separación de pistas externa (Demucs)',
    optional: true,
    purpose:
      'Conecta un microservicio externo compatible con Demucs (/separate) para separar una mezcla completa en 4 pistas aisladas (voz, bajo, batería y otros instrumentos), facilitando el análisis armónico y la transcripción de guitarra.',
    ifSkipped:
      'El analizador procesará directamente la mezcla completa con el motor DSP/IA. Si alguien invoca /api/separate-stems, el servidor responderá de forma controlada con un aviso de servicio no configurado.',
    buildExample: (cfg) => ({
      label: 'Ejemplo en .env del servidor',
      code: [
        `STEM_SEPARATOR_URL="${cfg.stems.separatorUrl || 'https://tu-demucs.ejemplo.com'}"`,
        'STEM_SEPARATOR_TOKEN="token_bearer_opcional_del_servicio"'
      ].join('\n')
    }),
    instructions: [
      'Despliega un microservicio HTTP (por ejemplo basado en Demucs) que acepte POST /separate con campo multipart "audio" y devuelva JSON con las pistas.',
      'Copia la URL base del servicio (sin barra final) y guárdala en STEM_SEPARATOR_URL en el servidor.',
      'Si tu microservicio requiere autenticación Bearer, añade el token en STEM_SEPARATOR_TOKEN únicamente en variables de entorno del servidor.',
      'Pulsa "Comprobar estado" en este paso para verificar si el servidor actual detecta el servicio configurado.'
    ],
    links: [
      { label: 'Repositorio oficial de Demucs', url: 'https://github.com/facebookresearch/demucs' }
    ]
  },
  {
    id: 'guitar-transcriber',
    number: '09',
    shortTitle: 'FretNet / MT3',
    title: 'Transcripción de guitarra externa (FretNet / YourMT3+)',
    optional: true,
    purpose:
      'Conecta un microservicio externo opcional de transcripción polifónica de guitarra (FretNet con cuerda y traste nativos, YourMT3+ con MIDI polifónico o un backend compatible) para alimentar el transcriptor de solos y arpegios.',
    ifSkipped:
      'El transcriptor de guitarra seguirá funcionando en local con SwiftF0 ONNX, Basic Pitch ONNX, DSP local y Gemini si está configurado. Si alguien invoca /api/transcribe-guitar-tab/external, el servidor responderá de forma controlada avisando que el servicio no está configurado.',
    buildExample: (cfg) => ({
      label: 'Ejemplo en .env del servidor',
      code: [
        `GUITAR_TRANSCRIBER_URL="${cfg.guitarTranscriber.url || 'https://tu-fretnet.ejemplo.com'}"`,
        `GUITAR_TRANSCRIBER_MODEL="${cfg.guitarTranscriber.model || 'fretnet'}"`,
        'GUITAR_TRANSCRIBER_TOKEN="token_bearer_opcional_del_servicio"'
      ].join('\n')
    }),
    instructions: [
      'Despliega un microservicio HTTP compatible (FretNet, YourMT3+ o genérico) que acepte POST /transcribe con campo multipart "audio" y devuelva JSON con los eventos detectados.',
      'Guarda la URL base (sin barra final) en GUITAR_TRANSCRIBER_URL y el tipo de motor en GUITAR_TRANSCRIBER_MODEL (fretnet, yourmt3 o generic) en el servidor.',
      'Si tu servicio exige autenticación Bearer, define el token únicamente en GUITAR_TRANSCRIBER_TOKEN como variable de entorno del servidor (nunca en el navegador ni en Git).',
      'Pulsa "Comprobar estado" en este paso para confirmar si el servidor actual detecta el backend configurado.'
    ],
    links: []
  },
  {
    id: 'site-features',
    number: '10',
    shortTitle: 'Sitio y funciones',
    title: 'Identidad del cancionero y módulos activos',
    optional: true,
    purpose:
      'Centraliza el nombre, subtítulo, descripción SEO, URL pública, idioma por defecto (ES/EN) y los módulos opcionales del archivo cancionero.config.json (paquete sin conexión, cola de escucha, importador universal, selector de idioma e imágenes OpenGraph).',
    ifSkipped:
      'Se mantendrán el título, descripción y opciones predeterminadas actuales incluidas en cancionero.config.json sin ningún problema.',
    buildExample: (cfg) => ({
      label: 'Ejemplo de cancionero.config.json',
      code: JSON.stringify(
        {
          site: {
            name: cfg.site.name,
            subtitle: cfg.site.subtitle,
            url: cfg.site.url || 'https://tonygb.com/cancionero',
            defaultLocale: cfg.site.defaultLocale
          },
          features: cfg.site.features
        },
        null,
        2
      )
    }),
    instructions: [
      'Personaliza los campos de identidad y marca qué módulos quieres mantener activos.',
      'En el paso final "Resumen y exportación", copia o descarga el archivo cancionero.config.json generado.',
      'Sustituye cancionero.config.json en la raíz del repositorio y ejecuta npm run build para regenerar metadatos, SEO e imágenes sociales.'
    ],
    links: []
  },
  {
    id: 'analytics-deploy',
    number: '11',
    shortTitle: 'Analítica y deploy',
    title: 'Google Analytics 4, dominio y despliegue',
    optional: true,
    purpose:
      'Configura estadísticas de visitas opcionales (GA4), el dominio canónico para sitemap.xml/robots.txt/feed RSS, la ruta base (/ o /cancionero/) y el modo de despliegue preferido (GitHub Pages estático, Cloudflare Workers + R2 o servidor Node.js).',
    ifSkipped:
      'Si dejas vacío el ID de GA4, no se carga ningún script de rastreo (privacidad por defecto). Si no cambias dominio ni ruta base, los scripts de compilación usarán los valores actuales del repositorio.',
    buildExample: (cfg) => ({
      label: 'Ejemplo de variables de despliegue y analítica',
      code: [
        `DOMAIN="${cfg.analyticsDeploy.domain || 'tonygb.com'}"`,
        `VITE_BASE_URL="${cfg.analyticsDeploy.basePath || '/'}"`,
        `VITE_GOOGLE_ANALYTICS_ID="${cfg.analyticsDeploy.googleAnalyticsId || ''}"`,
        `VITE_ANALYTICS_EVENTS_ENABLED=${cfg.analyticsDeploy.analyticsEventsEnabled ? 'true' : 'false'}`
      ].join('\n')
    }),
    instructions: [
      'Para analítica opcional: crea una propiedad en Google Analytics 4, añade un flujo de datos Web y copia el ID de medición (G-XXXXXXXXXX).',
      'Define tu dominio en DOMAIN y la ruta base en VITE_BASE_URL (/ para raíz o /cancionero/ si vive en subruta).',
      'Si publicas en GitHub Pages: Settings -> Pages -> Source: GitHub Actions.',
      'Si publicas en Cloudflare Workers + R2 (0 €/mes): conecta el repositorio en Workers & Pages usando npm run build y npx wrangler deploy.'
    ],
    links: [
      { label: 'Google Analytics', url: 'https://analytics.google.com/' },
      { label: 'Cloudflare Workers & Pages', url: 'https://dash.cloudflare.com/' }
    ]
  },
  {
    id: 'summary',
    number: '12',
    shortTitle: 'Resumen y export',
    title: 'Resumen y exportación de archivos',
    purpose:
      'Revisa el estado de cada módulo configurado y descarga o copia tus plantillas listas para usar (.env sin secretos reales, cancionero.config.json, comandos de Cloudflare R2 y variables de GitHub Actions).',
    ifSkipped:
      'Tus preferencias no sensibles quedan guardadas en este navegador y, si el servidor está activo con sesión de autor, en data/setup-state.json (ignorado por Git).',
    buildExample: () => ({
      label: 'Comprobación rápida tras configurar',
      code: [
        'curl http://localhost:3000/api/setup/status',
        'npm run lint && npm test',
        'npm run build'
      ].join('\n')
    }),
    instructions: [
      'Revisa la tabla de estado superior y salta a cualquier paso pendiente que quieras completar.',
      'Copia o descarga el archivo .env y completa en privado los secretos (GEMINI_API_KEY, SPOTIFY_CLIENT_SECRET, AUTH_SESSION_SECRET).',
      'Si cambiaste nombre, descripción o módulos, reemplaza cancionero.config.json en la raíz del proyecto y vuelve a compilar.'
    ],
    links: []
  }
];
