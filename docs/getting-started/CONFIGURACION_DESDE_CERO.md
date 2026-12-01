# Guía Rápida: Configurar el Cancionero desde Cero

Guía paso a paso para instalar, configurar y desplegar el proyecto **Cancionero** partiendo completamente desde cero, incluso si todavía no tienes cuentas creadas en GitHub, Google Cloud/Firebase, Google AI Studio o Spotify.

---

## Tabla de Contenidos

1. [Resumen de modos y servicios necesarios](#1-resumen-de-modos-y-servicios-necesarios)
2. [Requisitos previos en tu ordenador](#2-requisitos-previos-en-tu-ordenador)
3. [GitHub: crear cuenta, repositorio, PAT y GitHub Pages](#3-github-crear-cuenta-repositorio-pat-y-github-pages)
4. [Variables de entorno y secretos (`.env` y GitHub Actions)](#4-variables-de-entorno-y-secretos-env-y-github-actions)
5. [Gemini API: crear cuenta y obtener `GEMINI_API_KEY`](#5-gemini-api-crear-cuenta-y-obtener-gemini_api_key)
6. [Spotify API: crear cuenta y obtener `Client ID` y `Client Secret`](#6-spotify-api-crear-cuenta-y-obtener-client-id-y-client-secret)
7. [Google Drive y Firebase Auth: maquetas privadas](#7-google-drive-y-firebase-auth-maquetas-privadas)
8. [Servicios opcionales: Google Analytics y Cloudflare](#8-servicios-opcionales-google-analytics-y-cloudflare)
9. [Personalizar el cancionero para tu proyecto](#9-personalizar-el-cancionero-para-tu-proyecto)
10. [Verificación final y solución de problemas](#10-verificacion-final-y-solucion-de-problemas)

---

## 1. Resumen de modos y servicios necesarios

El cancionero puede funcionar en dos modalidades según cómo lo despliegues:

| Servicio / Credencial | Modo Estático (GitHub Pages) | Modo Completo (`server.ts` en Node.js) | ¿Obligatorio? |
| :--- | :--- | :--- | :--- |
| **GitHub (Cuenta + PAT)** | Sí (autenticación + auto-commit/push) | Sí (validado en cookie HttpOnly) | **Sí** |
| **Variables `.env` de autor** | `VITE_GITHUB_ALLOWED_USER` en Actions | `AUTHORIZED_GITHUB_USER`, `AUTHORIZED_AUTHOR_EMAIL`, `AUTH_SESSION_SECRET` | **Sí** |
| **Google AI Studio (`GEMINI_API_KEY`)** | No aplica (usa DSP local + Whisper en navegador) | Análisis musical IA y transcripción en `/api/*` | Opcional (hay fallback local gratis) |
| **Spotify (`CLIENT_ID` / `CLIENT_SECRET`)** | No aplica (importación manual / enlaces) | Consulta oficial de álbumes vía `/api/spotify/album/:id` | Opcional (hay fallback Embed/oEmbed) |
| **Firebase + Google Drive API** | Sí (OAuth popup cliente con `drive.file`) | Sí (OAuth popup cliente + verificación email) | Opcional (solo para maquetas privadas) |
| **Google Analytics 4 / Cloudflare** | Opcional | Opcional | Opcional |

> **Importante**: Nunca subas archivos `.env`, tokens personales (`ghp_...`) ni secretos de servidor (`GEMINI_API_KEY`, `SPOTIFY_CLIENT_SECRET`, `AUTH_SESSION_SECRET`) al repositorio público de GitHub.

---

## 2. Requisitos previos en tu ordenador

Antes de empezar, instala estas herramientas gratuitas:

1. **Node.js (v22 LTS recomendada, mínimo v18)**:
   * Descarga el instalador oficial desde [nodejs.org](https://nodejs.org/).
   * Verifica en la terminal: `node -v` y `npm -v`.
2. **Git**:
   * Descarga desde [git-scm.com](https://git-scm.com/).
   * Verifica en la terminal: `git --version`.
3. **Editor de código (opcional, recomendado)**: [Visual Studio Code](https://code.visualstudio.com/).

---

## 3. GitHub: crear cuenta, repositorio, PAT y GitHub Pages

### 3.1 Crear cuenta de GitHub (si no tienes una)

1. Entra en [github.com/signup](https://github.com/signup).
2. Introduce tu correo electrónico, crea una contraseña y elige un **nombre de usuario** (ejemplo: `tunombre`). Ese nombre será el que uses después en `VITE_GITHUB_ALLOWED_USER` y `AUTHORIZED_GITHUB_USER`.
3. Completa la verificación y confirma tu correo electrónico.
4. *(Recomendado)* Activa la verificación en dos pasos (2FA) en **Settings -> Password and authentication**.

### 3.2 Obtener tu propia copia del repositorio

**Opción A — Hacer Fork desde GitHub (más rápido):**

1. Entra al repositorio original en GitHub y haz clic en **Fork** (arriba a la derecha).
2. Deja el nombre del repositorio como `cancionero` (o el que prefieras) y pulsa **Create fork**.
3. Clona tu fork en tu ordenador:

```bash
git clone https://github.com/TU_USUARIO/cancionero.git
cd cancionero
npm install
```

**Opción B — Subirlo a un repositorio nuevo desde cero:**

```bash
git clone https://github.com/OWNER_ORIGINAL/cancionero.git mi-cancionero
cd mi-cancionero
npm install
git remote set-url origin https://github.com/TU_USUARIO/cancionero.git
git push -u origin main
```

### 3.3 Generar un Personal Access Token (PAT) para el Modo Autor

El cancionero no tiene base de datos tradicional de usuarios ni contraseñas en el código: el autor entra pulsando **Acceso Autor** en la web e introduciendo un **Personal Access Token (PAT)** de GitHub.

Con este token la aplicación verifica que eres el propietario y realiza commits y push automáticos de `songs/*.md`, `catalog.json`, `albums.json`, `setlists.json` y portadas en `public/covers/`.

#### Opción recomendada 1: Token Fine-grained (permisos limitados al repositorio)

1. Inicia sesión en GitHub y ve a **Settings** (foto de perfil arriba a la derecha) -> **Developer settings** (al final del menú izquierdo).
2. Entra en **Personal access tokens -> Fine-grained tokens -> Generate new token**.
3. Configura:
   * **Token name**: `Cancionero Autor`
   * **Expiration**: elige duración (ej. `90 days` o `Custom`)
   * **Repository access**: **Only select repositories** -> selecciona `cancionero`
   * **Repository permissions**: despliega **Contents** y selecciona **Read and write** (`Metadata: Read-only` se marcará automáticamente).
4. Pulsa **Generate token** y copia el valor (`github_pat_...`). Guárdalo en tu gestor de contraseñas.

#### Opción 2: Token Clásico (más sencillo de crear)

1. Ve a **Settings -> Developer settings -> Personal access tokens -> Tokens (classic) -> Generate new token (classic)** (también accesible desde el enlace **Generar token con 'repo'** dentro del modal *Acceso Autor* de la aplicación).
2. Configura:
   * **Note**: `Cancionero Auto Commit`
   * **Scopes**: marca `repo` (o `public_repo` si tu repositorio es público) y `read:user`.
3. Pulsa **Generate token** y copia el token (`ghp_...`).

> **Nota**: El PAT **no** se guarda en `.env` ni en GitHub Secrets. Solo se introduce en el navegador cuando entras como autor en la aplicación.

### 3.4 Activar GitHub Pages y Actions

El proyecto ya incluye el flujo `.github/workflows/deploy-pages.yml` para compilar y publicar automáticamente en cada push a `main` o `master`.

1. En tu repositorio de GitHub ve a **Settings -> Pages**.
2. En **Build and deployment -> Source**, selecciona **GitHub Actions**.
3. Ve a **Settings -> Secrets and variables -> Actions -> Variables** y pulsa **New repository variable**:
   * **Name**: `VITE_GITHUB_ALLOWED_USER`
   * **Value**: tu nombre de usuario exacto de GitHub (en minúsculas, ej. `tunombre`).
4. *(Opcional)* Si usas dominio propio, configúralo en **Settings -> Pages -> Custom domain** y actualiza `DOMAIN` en `.github/workflows/deploy-pages.yml`.
5. Para permitir que los workflows de releases (`release.yml`) creen tags y releases si los utilizas, verifica en **Settings -> Actions -> General -> Workflow permissions** que esté marcado **Read and write permissions**.

Tu sitio quedará publicado en `https://TU_USUARIO.github.io/cancionero/` (o en tu dominio personalizado).

---

## 4. Variables de entorno y secretos (`.env` y GitHub Actions)

### 4.1 Crear el archivo `.env` local (o del servidor)

Copia la plantilla incluida en la raíz del proyecto:

```bash
cp .env.example .env
```

Edita `.env` con tus datos. El archivo `.env` está en `.gitignore` para que nunca se suba a GitHub.

```env
# --- Identidad del Autor ---
VITE_GITHUB_ALLOWED_USER="tu_usuario_github"
AUTHORIZED_GITHUB_USER="tu_usuario_github"
AUTHORIZED_AUTHOR_EMAIL="tu_correo_google@gmail.com"
VITE_AUTHORIZED_AUTHOR_EMAIL="tu_correo_google@gmail.com"

# --- Seguridad de Sesión del Servidor (server.ts) ---
# Genera una clave aleatoria larga (ver comando abajo)
AUTH_SESSION_SECRET="cambia_esto_por_una_cadena_aleatoria_de_64_caracteres"

# --- Gemini API (Solo servidor: análisis IA y transcripción) ---
GEMINI_API_KEY=""
GEMINI_AUDIO_MODEL="gemini-4-hydrogen"

# --- Spotify Web API (Opcional, solo servidor) ---
SPOTIFY_CLIENT_ID=""
SPOTIFY_CLIENT_SECRET=""

# --- URL y Analítica (Opcionales) ---
APP_URL="http://localhost:3000"
VITE_GOOGLE_ANALYTICS_ID=""
VITE_ANALYTICS_EVENTS_ENABLED=true
```

Para generar un `AUTH_SESSION_SECRET` seguro desde la terminal:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### 4.2 Referencia completa de variables y dónde se configuran

| Variable | Dónde va | Uso | Obligatoria |
| :--- | :--- | :--- | :--- |
| `VITE_GITHUB_ALLOWED_USER` | `.env` y GitHub Actions **Variables** | Usuario GitHub permitido en el frontend estático | Sí |
| `AUTHORIZED_GITHUB_USER` | `.env` / Servidor (`server.ts`) | Usuario GitHub autorizado en rutas `/api/*` (obligatoria en producción) | Sí en servidor |
| `AUTHORIZED_AUTHOR_EMAIL` | `.env` / Servidor (`server.ts`) | Email Google autorizado para Firebase/Drive en backend | Sí en servidor |
| `VITE_AUTHORIZED_AUTHOR_EMAIL` | `.env` / Build frontend | Email Google autorizado para Firebase/Drive en navegador | Si cambias de autor |
| `AUTH_SESSION_SECRET` | `.env` / Servidor (`server.ts`) | Clave AES-256-GCM para firmar/cifrar cookies HttpOnly de sesión | Recomendada en prod |
| `GEMINI_API_KEY` | `.env` / Servidor (`server.ts`) | Clave de Google AI Studio para `/api/analyze-audio` y `/api/transcribe-lyrics` | Opcional |
| `GEMINI_AUDIO_MODEL` | `.env` / Servidor (`server.ts`) | Modelo Gemini para audio (por defecto `gemini-4-hydrogen`) | Opcional |
| `GEMINI_TRANSCRIBE_MODEL` | `.env` / Servidor (`server.ts`) | Modelo Gemini específico para transcripción (por defecto usa `GEMINI_AUDIO_MODEL`) | Opcional |
| `GEMINI_INLINE_AUDIO_LIMIT_BYTES` | `.env` / Servidor (`server.ts`) | Umbral en bytes para usar Gemini Files API (por defecto `12582912`, 12 MB) | Opcional |
| `SPOTIFY_CLIENT_ID` | `.env` / Servidor (`server.ts`) | Client ID de Spotify para `/api/spotify/album/:id` | Opcional |
| `SPOTIFY_CLIENT_SECRET` | `.env` / Servidor (`server.ts`) | Client Secret de Spotify (nunca exponer en cliente) | Opcional |
| `APP_URL` | `.env` / Servidor | URL pública del sitio | Opcional |
| `VITE_BASE_URL` / `BASE_PATH` | `.env` / GitHub Actions | Ruta base (ej. `/` en local o `/cancionero/` en GitHub Pages) | Automática en CI |
| `DOMAIN` / `VITE_SITE_URL` | Build / GitHub Actions | Dominio usado para generar `sitemap.xml`, `robots.txt` y HTML prerenderizado | Opcional |
| `VITE_GOOGLE_ANALYTICS_ID` | `.env` / Build frontend | ID de Google Analytics 4 (`G-XXXXXXXXXX`) en React | Opcional |
| `GOOGLE_ANALYTICS_ID` | GitHub Actions **Secrets** | ID de GA4 para scripts SEO | Opcional |
| `VITE_ANALYTICS_EVENTS_ENABLED` | `.env` / GitHub Actions **Variables** | `true` o `false` para eventos personalizados | Opcional |
| `CLOUDFLARE_ZONE_ID` | GitHub Actions **Secrets** | Zone ID de Cloudflare si configuras purga de caché en Actions | Opcional |
| `CLOUDFLARE_API_TOKEN` | GitHub Actions **Secrets** | Token API de Cloudflare con permiso `Zone.Cache.Purge` | Opcional |

---

## 5. Gemini API: crear cuenta y obtener `GEMINI_API_KEY`

La clave de Gemini se utiliza exclusivamente en el servidor (`server.ts`) para las funciones de **Detector de Audio con IA** (`/api/analyze-audio`) y **Transcripción de letras** (`/api/transcribe-lyrics`).

> **Nota sobre uso sin clave**: Si despliegas solo en GitHub Pages o no configuras `GEMINI_API_KEY`, el cancionero sigue funcionando al 100% usando el motor local **Web Audio DSP** (tempo, tonalidad, acordes) y **Whisper** en el navegador sin coste ni claves API.

### Pasos para crear la cuenta y obtener la clave

1. Si no tienes cuenta de Google, crea una gratis en [accounts.google.com/signup](https://accounts.google.com/signup).
2. Entra en **Google AI Studio**: [aistudio.google.com](https://aistudio.google.com/).
3. Inicia sesión con tu cuenta de Google y acepta los términos de servicio la primera vez que accedas.
4. En el menú lateral izquierdo (o parte superior), haz clic en **Get API key** (o entra directamente a [aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey)).
5. Haz clic en **Create API key**:
   * Si ya tienes un proyecto de Google Cloud (por ejemplo el de Firebase), puedes seleccionarlo.
   * Si no tienes ninguno, elige **Create API key in new project**.
6. Copia la clave generada (empieza por `AIza...`).
7. Pégala en tu archivo `.env` del servidor:

```env
GEMINI_API_KEY="AIzaSy..."
GEMINI_AUDIO_MODEL="gemini-4-hydrogen"
```

8. *(Opcional)* Si superas el límite gratuito (*free tier*) o analizas archivos pesados con frecuencia, activa la facturación en Google Cloud desde el mismo panel de API Keys en AI Studio.

---

## 6. Spotify API: crear cuenta y obtener `Client ID` y `Client Secret`

Estas credenciales permiten que la pantalla **Importar Disco** (`/api/spotify/album/:id`) consulte la API oficial de Spotify para obtener automáticamente título del álbum, artista, año de lanzamiento, portada en alta resolución y lista completa de pistas.

> **Nota sobre uso sin credenciales**: Si dejas `SPOTIFY_CLIENT_ID` y `SPOTIFY_CLIENT_SECRET` vacíos, el servidor intenta extraer los datos públicos mediante Spotify Embed/oEmbed y, si falla, permite rellenar los campos manualmente.

### Pasos para crear la cuenta y registrar la aplicación

1. Si no tienes cuenta de Spotify, regístrate gratis en [spotify.com/signup](https://www.spotify.com/signup) (no hace falta suscripción Premium; una cuenta gratuita sirve).
2. Entra en el panel de desarrolladores: [developer.spotify.com/dashboard](https://developer.spotify.com/dashboard) e inicia sesión con tu cuenta de Spotify.
3. Si es tu primera vez, acepta los **Developer Terms of Service** y verifica tu correo si te lo solicita.
4. Haz clic en el botón **Create app** y rellena el formulario:
   * **App name**: `Cancionero Personal`
   * **App description**: `Importación de metadatos de álbumes para cancionero web`
   * **Website**: `http://localhost:3000` (o la URL de tu cancionero)
   * **Redirect URIs**: escribe `http://localhost:3000` y pulsa **Add** (es un campo obligatorio del formulario, aunque el servidor utiliza *Client Credentials Flow* sin redirección OAuth de usuario).
   * **Which API/SDKs are you planning to use?**: marca **Web API**.
5. Acepta los términos y haz clic en **Save**.
6. Dentro de la aplicación recién creada, ve a **Settings** (arriba a la derecha).
7. Copia el **Client ID** y pulsa **View client secret** para revelar y copiar el **Client Secret**.
8. Añádelos a tu archivo `.env`:

```env
SPOTIFY_CLIENT_ID="tu_client_id_de_spotify"
SPOTIFY_CLIENT_SECRET="tu_client_secret_de_spotify"
```

---

## 7. Google Drive y Firebase Auth: maquetas privadas

La integración con Google Drive permite al autor subir y reproducir maquetas de audio privadas y exportar vídeos directamente en su Google Drive personal sin subir archivos multimedia pesados al repositorio de GitHub.

Técnicamente funciona mediante **Firebase Authentication (Google Sign-In)** en el navegador pidiendo el permiso mínimo `https://www.googleapis.com/auth/drive.file`, leyendo la configuración desde `firebase-applet-config.json`.

### 7.1 Crear cuenta de Google y proyecto en Firebase

1. Si no tienes cuenta de Google, créala en [accounts.google.com/signup](https://accounts.google.com/signup).
   * Este correo electrónico será el que configures en `AUTHORIZED_AUTHOR_EMAIL` y `VITE_AUTHORIZED_AUTHOR_EMAIL`.
2. Entra en **Firebase Console**: [console.firebase.google.com](https://console.firebase.google.com/).
3. Haz clic en **Create a project** (o **Add project**):
   * Escribe un nombre (ej. `mi-cancionero`).
   * Puedes desactivar Google Analytics en este asistente si no lo necesitas ahora y pulsa **Create project**.

### 7.2 Registrar la App Web en Firebase

1. En la pantalla principal del proyecto (**Project Overview**), haz clic en el icono Web (`</>`).
2. Introduce un apodo (ej. `cancionero-web`) y pulsa **Register app**.
3. Firebase te mostrará un bloque `firebaseConfig` con valores como `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId` y `appId`. Guárdalos para el paso 7.5.

### 7.3 Activar Google Sign-In y dominios autorizados

1. En el menú izquierdo de Firebase Console ve a **Build -> Authentication** y pulsa **Get started**.
2. En la pestaña **Sign-in method**, haz clic en **Google**:
   * Activa el interruptor **Enable**.
   * Selecciona tu correo en **Project support email**.
   * Pulsa **Save**.
3. En **Authentication -> Settings -> Authorized domains**, añade todos los dominios donde se abrirá la app:
   * `localhost` (suele venir incluido)
   * `TU_USUARIO.github.io` (si usas GitHub Pages)
   * Tu dominio personalizado (ej. `tudominio.com`) si lo tienes.

### 7.4 Habilitar Google Drive API y configurar OAuth en Google Cloud

1. Entra en [console.cloud.google.com](https://console.cloud.google.com/) con la misma cuenta de Google y selecciona en el selector superior el **mismo proyecto** que creaste en Firebase.
2. Habilita la API de Drive:
   * Ve a **APIs & Services -> Library**.
   * Busca **Google Drive API**, ábrela y pulsa **Enable**.
3. Configura la pantalla de consentimiento OAuth (**Google Auth Platform** o **APIs & Services -> OAuth consent screen**):
   * **App name**: `Cancionero`
   * **User support email** y **Developer contact email**: tu correo de Google.
   * **Audience / User type**: selecciona **External**.
   * **Test users** *(muy importante)*: mientras la app esté en estado *Testing* (no publicada), haz clic en **Add users** y añade tu propio correo de Google (`AUTHORIZED_AUTHOR_EMAIL`). Si omites este paso, Google bloqueará el acceso con error `403 access_denied`.
   * **Data Access / Scopes**: añade el scope `https://www.googleapis.com/auth/drive.file` (solo permite acceder a los archivos creados por la propia aplicación).
4. Obtén el **OAuth Client ID** (`oAuthClientId`):
   * Ve a **Google Auth Platform -> Clients** (o **APIs & Services -> Credentials**).
   * Busca el cliente de tipo **Web application** creado automáticamente por Firebase (o crea uno nuevo con **Create credentials -> OAuth client ID -> Web application**).
   * Ábrelo y verifica que en **Authorized JavaScript origins** estén:
     * `http://localhost:3000`
     * `https://TU_USUARIO.github.io` (si usas GitHub Pages)
     * `https://tudominio.com` (si usas dominio propio)
   * Verifica que en **Authorized redirect URIs** esté:
     * `https://TU_PROJECT_ID.firebaseapp.com/__/auth/handler`
   * Copia el **Client ID** (formato `1234567890-xxxxx.apps.googleusercontent.com`).

### 7.5 Actualizar `firebase-applet-config.json`

Abre el archivo `firebase-applet-config.json` en la raíz del proyecto y sustituye los valores por los de tu proyecto:

```json
{
  "projectId": "tu-project-id",
  "appId": "1:1234567890:web:abcdef123456",
  "apiKey": "AIzaSy...",
  "authDomain": "tu-project-id.firebaseapp.com",
  "storageBucket": "tu-project-id.firebasestorage.app",
  "messagingSenderId": "1234567890",
  "measurementId": "",
  "oAuthClientId": "1234567890-xxxxx.apps.googleusercontent.com",
  "recaptchaSiteKey": ""
}
```

> **Nota**: Los valores de `firebase-applet-config.json` son identificadores públicos del cliente web de Firebase/OAuth; no contienen claves privadas de servidor. El acceso de escritura al modo autor se valida por tu correo en `AUTHORIZED_AUTHOR_EMAIL` / `VITE_AUTHORIZED_AUTHOR_EMAIL` y por los usuarios de prueba/OAuth de Google Cloud.

---

## 8. Servicios opcionales: Google Analytics y Cloudflare

### 8.1 Google Analytics 4 (Opcional)

1. Crea una cuenta gratuita en [analytics.google.com](https://analytics.google.com/).
2. Crea una **Propiedad** y añade un **Flujo de datos Web** con la URL de tu cancionero.
3. Copia el **ID de medición** (`G-XXXXXXXXXX`).
4. Configúralo en `.env` como `VITE_GOOGLE_ANALYTICS_ID="G-XXXXXXXXXX"` y, si despliegas con scripts SEO en CI, añádelo también en GitHub Actions Secrets como `GOOGLE_ANALYTICS_ID`.

### 8.2 Cloudflare (Opcional, para dominio propio y caché)

1. Regístrate gratis en [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) si tienes un dominio propio.
2. Agrega tu dominio y apunta los nameservers de tu registrador a los de Cloudflare.
3. Si configuras un flujo de purga automática en GitHub Actions, guarda en **Settings -> Secrets and variables -> Actions -> Secrets**:
   * `CLOUDFLARE_ZONE_ID` (en Cloudflare -> Overview, columna derecha).
   * `CLOUDFLARE_API_TOKEN` (en Cloudflare -> My Profile -> API Tokens -> Create Token con permiso `Zone.Cache.Purge`).

Para detalles avanzados de DNS, caché y SEO consulta [GITHUB_PAGES_CLOUDFLARE_SETUP.md](../deployment/GITHUB_PAGES_CLOUDFLARE_SETUP.md) y [SECRETS_CONFIGURATION.md](../development/SECRETS_CONFIGURATION.md).

---

## 9. Personalizar el cancionero para tu proyecto

Si estás instalando el cancionero para tu propio repertorio (y no solo colaborando en el original), revisa estos archivos:

1. **Identidad de la web (`metadata.json` y `src/utils/siteConfig.ts`)**:
   * Cambia `name`, `subtitle`, `description`, `url` y `author`.
   * Sincroniza `<title>` y meta tags en `index.html`.
2. **Autor por defecto en desarrollo (`src/utils/authConfig.ts`)**:
   * Asegúrate de definir `VITE_GITHUB_ALLOWED_USER`, `AUTHORIZED_GITHUB_USER`, `AUTHORIZED_AUTHOR_EMAIL` y `VITE_AUTHORIZED_AUTHOR_EMAIL` en `.env` y en GitHub Actions Variables.
   * Opcionalmente actualiza los valores fallback `DEV_FALLBACK_GITHUB_USER` / `DEV_FALLBACK_AUTHOR_EMAIL` en `src/lib/server/authSession.ts` y los valores por defecto en `src/utils/authConfig.ts`.
3. **Dominio de SEO y despliegue**:
   * Actualiza `DOMAIN` en `.github/workflows/deploy-pages.yml` y la URL base en `scripts/generate-sitemap.mjs` / `scripts/prerender-seo.mjs` si usas dominio propio.
4. **Tu catálogo inicial**:
   * Las canciones viven como archivos Markdown en `songs/*.md`.
   * Los discos y repertorios en `albums.json` y `setlists.json`.
   * Ejecuta `npm run generate-catalog` para regenerar `catalog.json` tras editar archivos manualmente en disco.

---

## 10. Verificación final y solución de problemas

### 10.1 Arranque local y comprobación rápida

```bash
# 1. Arrancar servidor de desarrollo (puerto 3000)
npm run dev

# 2. En otra terminal, comprobar estado de configuración del servidor
curl http://localhost:3000/api/health
```

El endpoint `/api/health` devolverá JSON indicando si el servidor detectó `hasGeminiKey: true` y `hasServerAuthorConfig: true`.

Ejecuta también la suite de pruebas y la compilación completa:

```bash
npm test
npm run lint
npm run build
```

### 10.2 Comprobación en la interfaz web

1. Abre `http://localhost:3000`.
2. Pulsa **Acceso Autor** en la cabecera e introduce tu PAT de GitHub -> debe reconocer tu usuario `@tu_usuario` y habilitar los botones de edición.
3. Dentro del mismo modal **Acceso Autor**, pulsa **Conectar Google Drive** -> debe abrir el popup de Google y quedar en estado **Activo** con tu correo.
4. Prueba **Herramientas -> Importar Disco (Spotify)** pegando la URL de un álbum para comprobar la extracción de metadatos.
5. Prueba **Herramientas -> Detector de Audio** con un `.mp3` o `.wav` para comprobar el análisis (IA con Gemini si hay clave configurada, o motor local Web Audio DSP).

### 10.3 Problemas frecuentes

* **Error `403 access_denied` al conectar Google Drive**: tu cuenta de Google no está añadida en **Test users** dentro de *OAuth consent screen* en Google Cloud, o la app aún no incluye el scope `drive.file`.
* **Error `Popup closed by user` o dominio no autorizado en Firebase**: falta añadir `localhost` o tu dominio de GitHub Pages en **Firebase Console -> Authentication -> Settings -> Authorized domains** o en **Authorized JavaScript origins** del Client ID OAuth.
* **Error `Acceso denegado` al entrar como autor con GitHub**: el login del token no coincide exactamente con `VITE_GITHUB_ALLOWED_USER` (o `AUTHORIZED_GITHUB_USER` en el servidor).
* **Error `404` o `403` al hacer Push desde la web**: el repositorio remoto configurado en **Git Sync -> Configuración remota** no coincide con `usuario/repositorio` o el PAT no tiene permiso `repo` / `Contents: Read and write`.
* **Error `GEMINI_API_KEY no configurada`**: normal en despliegue estático (GitHub Pages) o si dejaste vacía la clave en `.env`; desactiva el modo servidor y usa el análisis local Web Audio DSP + Whisper del navegador.

---

## Véase también

* [QUICKSTART.md](QUICKSTART.md) - Resumen de despliegue con Cloudflare y SEO
* [SECRETS_CONFIGURATION.md](../development/SECRETS_CONFIGURATION.md) - Detalles de variables y secretos de CI/CD
* [README_DEPLOYMENT.md](../deployment/README_DEPLOYMENT.md) - Guía de despliegue en GitHub Pages
* [SPOTIFY_ALBUM_IMPORT.md](../development/SPOTIFY_ALBUM_IMPORT.md) - Uso detallado de la importación de álbumes
