import React, { useState, useEffect } from 'react';
import {
  CheckCircle2,
  Circle,
  AlertCircle,
  SkipForward,
  Copy,
  Check,
  ExternalLink,
  ArrowLeft,
  ArrowRight,
  Loader2,
  Cloud,
  RefreshCw,
  ShieldCheck,
  KeyRound,
  Lock
} from 'lucide-react';
import type {
  SetupConfigState,
  SetupGuitarTranscriberModel,
  SetupPublicStatus,
  SetupStepStatus
} from '../../types/setup';
import type { SetupStepDefinition } from '../../data/setupSteps';
import type { GoogleAuthUser, GoogleDriveTokenStatus } from '../../types/auth';
import { listOllamaModels } from '../../services/ollamaLyricsService';
import { checkGuitarTranscriberStatus, checkStemSeparatorStatus } from '../../services/setupService';

export interface SetupStepPanelProps {
  step: SetupStepDefinition;
  stepIndex: number;
  totalSteps: number;
  stepStatus: SetupStepStatus;
  config: SetupConfigState;
  serverStatus: SetupPublicStatus | null;
  firebaseProjectId?: string;
  hasConfiguredUser: boolean;
  isFirstRunLocked: boolean;
  isAuthor: boolean;
  isSaving: boolean;
  googleUser: GoogleAuthUser | null;
  isGoogleDriveConnected: boolean;
  driveTokenStatus: GoogleDriveTokenStatus;
  driveTokenExpiresAt: number | null;
  onChangeConfig: (updater: (prev: SetupConfigState) => SetupConfigState) => void;
  onSaveAndContinue: () => void;
  onBootstrapUser: () => void;
  onSkipStep: () => void;
  onPrevStep: () => void;
  onOpenAuthModal?: () => void;
  onLoginGoogle: () => Promise<{ success: boolean; error?: string }>;
  onLogoutGoogle: () => Promise<void>;
}

const STATUS_DISPLAY: Record<
  SetupStepStatus,
  { label: string; className: string; icon: React.ReactNode }
> = {
  configured: {
    label: 'Configurado',
    className: 'text-emerald-700 dark:text-emerald-400',
    icon: <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
  },
  pending: {
    label: 'Pendiente',
    className: 'text-amber-700 dark:text-amber-400',
    icon: <AlertCircle className="w-3.5 h-3.5 shrink-0" />
  },
  skipped: {
    label: 'Omitido',
    className: 'text-[var(--text-muted)]',
    icon: <SkipForward className="w-3.5 h-3.5 shrink-0" />
  },
  optional: {
    label: 'Opcional',
    className: 'text-[var(--text-secondary)]',
    icon: <Circle className="w-3.5 h-3.5 shrink-0" />
  }
};

const INPUT_CLASS =
  'w-full px-3.5 py-2.5 bg-[var(--bg-input)] border border-[var(--border-subtle)] rounded-lg text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] transition-colors disabled:opacity-60 disabled:cursor-not-allowed';

const LABEL_CLASS = 'block text-xs font-semibold text-[var(--text-primary)] mb-1.5';

const HINT_CLASS = 'text-xs text-[var(--text-muted)] mt-1 leading-relaxed';

export const SetupStepPanel: React.FC<SetupStepPanelProps> = ({
  step,
  stepIndex,
  totalSteps,
  stepStatus,
  config,
  serverStatus,
  firebaseProjectId,
  hasConfiguredUser,
  isFirstRunLocked,
  isAuthor,
  isSaving,
  googleUser,
  isGoogleDriveConnected,
  driveTokenStatus,
  driveTokenExpiresAt,
  onChangeConfig,
  onSaveAndContinue,
  onBootstrapUser,
  onSkipStep,
  onPrevStep,
  onOpenAuthModal,
  onLoginGoogle,
  onLogoutGoogle
}) => {
  const [copiedExample, setCopiedExample] = useState(false);

  // Live probe states (Ollama, Stems, Google Drive)
  const [ollamaProbe, setOllamaProbe] = useState<{
    loading: boolean;
    models?: string[];
    error?: string;
  }>({ loading: false });

  const [stemProbe, setStemProbe] = useState<{
    loading: boolean;
    result?: { available: boolean; configured: boolean } | null;
    error?: string;
  }>({ loading: false });

  const [guitarProbe, setGuitarProbe] = useState<{
    loading: boolean;
    result?: {
      available: boolean;
      configured: boolean;
      model: SetupGuitarTranscriberModel;
      supportsFretboard: boolean;
    } | null;
    error?: string;
  }>({ loading: false });

  const [driveAction, setDriveAction] = useState<{
    loading: boolean;
    message?: { type: 'success' | 'error'; text: string };
  }>({ loading: false });

  // Reset transient feedback when changing step
  useEffect(() => {
    setCopiedExample(false);
    setOllamaProbe({ loading: false });
    setStemProbe({ loading: false });
    setGuitarProbe({ loading: false });
    setDriveAction({ loading: false });
  }, [step.id]);

  const statusMeta = STATUS_DISPLAY[stepStatus];
  const example = step.buildExample(config);
  const authorLockedByEnv = serverStatus?.userSource === 'env';

  const handleCopyExample = async () => {
    try {
      await navigator.clipboard.writeText(example.code);
      setCopiedExample(true);
      window.setTimeout(() => setCopiedExample(false), 1800);
    } catch {
      setCopiedExample(false);
    }
  };

  const handleTestOllama = async () => {
    setOllamaProbe({ loading: true });
    try {
      const models = await listOllamaModels(config.ollama.baseUrl);
      const names = models.map((m) => m.name);
      setOllamaProbe({ loading: false, models: names });
      if (names.length > 0 && !names.includes(config.ollama.model)) {
        onChangeConfig((prev) => ({
          ...prev,
          ollama: { ...prev.ollama, model: names[0] }
        }));
      }
    } catch (err) {
      setOllamaProbe({
        loading: false,
        error: err instanceof Error ? err.message : 'No se pudo conectar con Ollama.'
      });
    }
  };

  const handleCheckStems = async () => {
    setStemProbe({ loading: true });
    try {
      const result = await checkStemSeparatorStatus();
      setStemProbe({ loading: false, result });
    } catch {
      setStemProbe({
        loading: false,
        error: 'No se pudo consultar el estado del separador de pistas.'
      });
    }
  };

  const handleCheckGuitarTranscriber = async () => {
    setGuitarProbe({ loading: true });
    try {
      const result = await checkGuitarTranscriberStatus();
      setGuitarProbe({ loading: false, result });
    } catch {
      setGuitarProbe({
        loading: false,
        error: 'No se pudo consultar el estado del transcriptor externo de guitarra.'
      });
    }
  };

  const handleConnectGoogle = async () => {
    setDriveAction({ loading: true });
    const res = await onLoginGoogle();
    if (res.success) {
      setDriveAction({
        loading: false,
        message: { type: 'success', text: 'Google Drive conectado correctamente.' }
      });
    } else {
      setDriveAction({
        loading: false,
        message: { type: 'error', text: res.error || 'No se pudo conectar Google Drive.' }
      });
    }
  };

  const handleDisconnectGoogle = async () => {
    setDriveAction({ loading: true });
    await onLogoutGoogle();
    setDriveAction({
      loading: false,
      message: { type: 'success', text: 'Google Drive desconectado.' }
    });
  };

  const formattedDriveExpiry = driveTokenExpiresAt
    ? new Date(driveTokenExpiresAt).toLocaleTimeString('es-ES', {
        hour: '2-digit',
        minute: '2-digit'
      })
    : null;

  const renderInteractiveFields = () => {
    switch (step.id) {
      case 'author':
        return (
          <div className="space-y-5">
            {authorLockedByEnv && (
              <div className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-lg px-4 py-3">
                <Lock className="w-4 h-4 text-[var(--accent-primary)] shrink-0 mt-0.5" />
                <span>
                  El usuario de GitHub y el correo propietario están fijados mediante variables de
                  entorno del servidor (<code className="font-mono">AUTHORIZED_GITHUB_USER</code> /{' '}
                  <code className="font-mono">AUTHORIZED_AUTHOR_EMAIL</code>). Para cambiarlos,
                  actualiza esas variables en el entorno de despliegue.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setup-github-user" className={LABEL_CLASS}>
                  Usuario de GitHub (obligatorio)
                </label>
                <input
                  id="setup-github-user"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={authorLockedByEnv}
                  value={config.author.githubUser}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      author: { ...prev.author, githubUser: e.target.value.replace(/^@/, '') }
                    }))
                  }
                  placeholder="ejemplo: tonygb"
                  className={`${INPUT_CLASS} font-mono`}
                />
                <p className={HINT_CLASS}>
                  Se usa sin arroba y en minúsculas para validar el inicio de sesión con GitHub.
                </p>
              </div>

              <div>
                <label htmlFor="setup-author-email" className={LABEL_CLASS}>
                  Correo electrónico del autor (obligatorio)
                </label>
                <input
                  id="setup-author-email"
                  type="email"
                  autoComplete="off"
                  disabled={authorLockedByEnv}
                  value={config.author.email}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      author: { ...prev.author, email: e.target.value }
                    }))
                  }
                  placeholder="ejemplo: autor@dominio.com"
                  className={INPUT_CLASS}
                />
                <p className={HINT_CLASS}>
                  Debe coincidir con la cuenta de Google que autorices para Google Drive.
                </p>
              </div>

              <div>
                <label htmlFor="setup-display-name" className={LABEL_CLASS}>
                  Nombre artístico / corto
                </label>
                <input
                  id="setup-display-name"
                  type="text"
                  value={config.author.displayName}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      author: { ...prev.author, displayName: e.target.value }
                    }))
                  }
                  placeholder="ejemplo: Tony"
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label htmlFor="setup-full-name" className={LABEL_CLASS}>
                  Nombre completo / créditos
                </label>
                <input
                  id="setup-full-name"
                  type="text"
                  value={config.author.fullName}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      author: { ...prev.author, fullName: e.target.value }
                    }))
                  }
                  placeholder="ejemplo: Tony GB"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                <span>
                  {serverStatus ? (
                    <>
                      AUTH_SESSION_SECRET:{' '}
                      <strong className="text-[var(--text-primary)]">
                        {serverStatus.features.sessionSecret
                          ? 'Configurado en servidor'
                          : 'No definido (se recomienda en producción)'}
                      </strong>
                    </>
                  ) : (
                    'Modo estático (sin backend Node.js detectado).'
                  )}
                </span>
              </div>

              {hasConfiguredUser && !isAuthor && onOpenAuthModal && (
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Iniciar sesión como autor</span>
                </button>
              )}
            </div>
          </div>
        );

      case 'github-sync':
        return (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setup-gh-repo" className={LABEL_CLASS}>
                  Nombre del repositorio
                </label>
                <input
                  id="setup-gh-repo"
                  type="text"
                  spellCheck={false}
                  value={config.github.repo}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      github: { ...prev.github, repo: e.target.value.trim() }
                    }))
                  }
                  placeholder="cancionero"
                  className={`${INPUT_CLASS} font-mono`}
                />
                <p className={HINT_CLASS}>
                  Propietario vinculado:{' '}
                  <code className="font-mono text-[var(--text-primary)]">
                    @{config.author.githubUser || 'tu_usuario'}
                  </code>
                </p>
              </div>

              <div>
                <label htmlFor="setup-gh-branch" className={LABEL_CLASS}>
                  Rama principal
                </label>
                <input
                  id="setup-gh-branch"
                  type="text"
                  spellCheck={false}
                  value={config.github.branch}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      github: { ...prev.github, branch: e.target.value.trim() }
                    }))
                  }
                  placeholder="main"
                  className={`${INPUT_CLASS} font-mono`}
                />
                <p className={HINT_CLASS}>Habitualmente main o master.</p>
              </div>
            </div>

            <label className="flex items-start gap-3 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={config.github.autoCommit}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    github: { ...prev.github, autoCommit: e.target.checked }
                  }))
                }
                className="mt-0.5 w-4 h-4 rounded accent-[var(--accent-primary)] cursor-pointer"
              />
              <span>
                <span className="block text-sm font-medium text-[var(--text-primary)]">
                  Activar guardado automático (auto-commit y push)
                </span>
                <span className="block text-xs text-[var(--text-muted)] mt-0.5">
                  Cada cambio en una canción o álbum se enviará automáticamente a GitHub cuando tengas
                  sesión activa. El token PAT nunca se guarda en este asistente.
                </span>
              </span>
            </label>
          </div>
        );

      case 'r2-storage':
        return (
          <div className="space-y-5">
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              {serverStatus?.features.r2Storage ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>El servidor detecta un bucket R2 o URL pública configurada.</span>
                </>
              ) : (
                <>
                  <Circle className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                  <span>
                    Sin bucket R2 activo en este servidor (las maquetas locales usarán IndexedDB).
                  </span>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setup-r2-bucket" className={LABEL_CLASS}>
                  Nombre del bucket R2
                </label>
                <input
                  id="setup-r2-bucket"
                  type="text"
                  spellCheck={false}
                  value={config.r2.bucketName}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      r2: { ...prev.r2, bucketName: e.target.value.trim() }
                    }))
                  }
                  placeholder="cancionero-audio"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="setup-r2-visibility" className={LABEL_CLASS}>
                  Visibilidad por defecto al subir
                </label>
                <select
                  id="setup-r2-visibility"
                  value={config.r2.defaultVisibility}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      r2: {
                        ...prev.r2,
                        defaultVisibility: e.target.value === 'private' ? 'private' : 'public'
                      }
                    }))
                  }
                  className={INPUT_CLASS}
                >
                  <option value="public">Públicas (public/*)</option>
                  <option value="private">Privadas (private/*)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="setup-r2-url" className={LABEL_CLASS}>
                URL pública base (opcional)
              </label>
              <input
                id="setup-r2-url"
                type="url"
                spellCheck={false}
                value={config.r2.publicBaseUrl}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    r2: { ...prev.r2, publicBaseUrl: e.target.value.trim() }
                  }))
                }
                placeholder="https://media.tudominio.com"
                className={`${INPUT_CLASS} font-mono`}
              />
              <p className={HINT_CLASS}>
                Si lo dejas vacío, el Worker sirve los audios públicos en{' '}
                <code className="font-mono">/api/media/public/...</code> con soporte Range para
                móvil.
              </p>
            </div>
          </div>
        );

      case 'google-drive':
        return (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 py-3 border-y border-[var(--border-subtle)]">
              <div className="space-y-1 text-sm">
                <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                  <Cloud className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                  <span>
                    {driveTokenStatus === 'connected'
                      ? 'Google Drive conectado'
                      : driveTokenStatus === 'expired'
                        ? 'Sesión de Drive caducada'
                        : 'Google Drive no conectado'}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  {driveTokenStatus === 'connected'
                    ? `${googleUser?.email || 'Cuenta autorizada'}${formattedDriveExpiry ? ` · token válido hasta ~${formattedDriveExpiry}` : ''}`
                    : driveTokenStatus === 'expired'
                      ? `Cuenta ${googleUser?.email || 'autorizada'}: renueva el acceso para volver a escuchar o subir maquetas privadas.`
                      : 'Conecta tu cuenta de Google autorizada para guardar maquetas privadas fuera de GitHub.'}
                </p>
                {firebaseProjectId && (
                  <p className="text-xs font-mono text-[var(--text-muted)]">
                    Proyecto Firebase activo: {firebaseProjectId}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isGoogleDriveConnected && driveTokenStatus === 'connected' ? (
                  <button
                    type="button"
                    onClick={handleDisconnectGoogle}
                    disabled={driveAction.loading}
                    className="px-4 py-2 text-xs font-semibold text-red-600 dark:text-red-400 border border-red-500/30 hover:bg-red-500/10 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Desconectar
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleConnectGoogle}
                    disabled={driveAction.loading}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {driveAction.loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Cloud className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {driveTokenStatus === 'expired' ? 'Renovar acceso' : 'Conectar Google Drive'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {driveAction.message && (
              <p
                className={`text-xs font-medium ${
                  driveAction.message.type === 'success'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {driveAction.message.text}
              </p>
            )}

            <p className={HINT_CLASS}>
              Estado en archivo de proyecto:{' '}
              <strong className="text-[var(--text-primary)]">
                {serverStatus?.hasFirebaseConfig
                  ? 'firebase-applet-config.json detectado'
                  : 'No se detectó firebase-applet-config.json en el servidor'}
              </strong>
              .
            </p>
          </div>
        );

      case 'spotify-api':
        return (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 text-sm py-3 border-y border-[var(--border-subtle)]">
              {serverStatus?.features.spotifyApi ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">
                      API de Spotify lista en el servidor
                    </p>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Las variables privadas SPOTIFY_CLIENT_ID y SPOTIFY_CLIENT_SECRET están
                      definidas. El importador de discos usará la API oficial.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <Circle className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">
                      Credenciales de Spotify no detectadas en el servidor
                    </p>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Mientras no se definan en el servidor, la app usará automáticamente el modo
                      público de respaldo (oEmbed/Embed y carga manual).
                    </p>
                  </div>
                </>
              )}
            </div>

            <p className={HINT_CLASS}>
              Por seguridad, este asistente no solicita ni almacena{' '}
              <code className="font-mono">SPOTIFY_CLIENT_SECRET</code> en el navegador ni en archivos
              JSON. Configúralo únicamente en el archivo <code className="font-mono">.env</code> del
              servidor o con <code className="font-mono">wrangler secret put</code>.
            </p>
          </div>
        );

      case 'gemini-ai':
        return (
          <div className="space-y-5">
            <div className="flex items-start gap-2.5 text-sm py-3 border-y border-[var(--border-subtle)]">
              {serverStatus?.features.geminiApi ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">
                      Clave GEMINI_API_KEY activa en el servidor
                    </p>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      Modelo de audio activo en servidor:{' '}
                      <code className="font-mono">{serverStatus.activeAudioModel}</code>
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <Circle className="w-4 h-4 text-[var(--text-muted)] shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold text-[var(--text-primary)]">
                      GEMINI_API_KEY no configurada en el servidor
                    </p>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">
                      El analizador seguirá funcionando en tu navegador mediante Web Audio DSP +
                      Essentia.js y Whisper local.
                    </p>
                  </div>
                </>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setup-gemini-audio" className={LABEL_CLASS}>
                  Modelo preferido para análisis de audio
                </label>
                <input
                  id="setup-gemini-audio"
                  type="text"
                  spellCheck={false}
                  value={config.gemini.audioModel}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      gemini: { ...prev.gemini, audioModel: e.target.value.trim() }
                    }))
                  }
                  placeholder="gemini-4-hydrogen"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="setup-gemini-transcribe" className={LABEL_CLASS}>
                  Modelo preferido para transcripción de letra
                </label>
                <input
                  id="setup-gemini-transcribe"
                  type="text"
                  spellCheck={false}
                  value={config.gemini.transcribeModel}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      gemini: { ...prev.gemini, transcribeModel: e.target.value.trim() }
                    }))
                  }
                  placeholder="gemini-4-hydrogen"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>
            </div>

            <p className={HINT_CLASS}>
              La clave privada <code className="font-mono">GEMINI_API_KEY</code> nunca se introduce
              ni se guarda en el navegador; añádela solo en el entorno del servidor.
            </p>
          </div>
        );

      case 'ollama-local':
        return (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setup-ollama-url" className={LABEL_CLASS}>
                  URL del servidor local Ollama
                </label>
                <input
                  id="setup-ollama-url"
                  type="url"
                  spellCheck={false}
                  value={config.ollama.baseUrl}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      ollama: { ...prev.ollama, baseUrl: e.target.value.trim() }
                    }))
                  }
                  placeholder="http://localhost:11434"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="setup-ollama-model" className={LABEL_CLASS}>
                  Modelo por defecto
                </label>
                <input
                  id="setup-ollama-model"
                  type="text"
                  spellCheck={false}
                  value={config.ollama.model}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      ollama: { ...prev.ollama, model: e.target.value.trim() }
                    }))
                  }
                  placeholder="llama3.2"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleTestOllama}
                disabled={ollamaProbe.loading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {ollamaProbe.loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Probar conexión</span>
              </button>

              {ollamaProbe.models && (
                <span className="text-xs text-emerald-700 dark:text-emerald-400">
                  Conectado · {ollamaProbe.models.length}{' '}
                  {ollamaProbe.models.length === 1 ? 'modelo detectado' : 'modelos detectados'}
                </span>
              )}
            </div>

            {ollamaProbe.models && ollamaProbe.models.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-xs text-[var(--text-muted)]">
                  Modelos instalados (pulsa para elegir):
                </p>
                <div className="flex flex-wrap gap-2">
                  {ollamaProbe.models.map((name) => (
                    <button
                      key={name}
                      type="button"
                      onClick={() =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          ollama: { ...prev.ollama, model: name }
                        }))
                      }
                      className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors cursor-pointer ${
                        config.ollama.model === name
                          ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)] font-semibold'
                          : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-medium)]'
                      }`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {ollamaProbe.error && (
              <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
                {ollamaProbe.error}
              </p>
            )}
          </div>
        );

      case 'stem-separator':
        return (
          <div className="space-y-5">
            <div>
              <label htmlFor="setup-stem-url" className={LABEL_CLASS}>
                URL del microservicio Demucs (documentación / plantilla .env)
              </label>
              <input
                id="setup-stem-url"
                type="url"
                spellCheck={false}
                value={config.stems.separatorUrl}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    stems: { separatorUrl: e.target.value.trim() }
                  }))
                }
                placeholder="https://tu-demucs.ejemplo.com"
                className={`${INPUT_CLASS} font-mono`}
              />
              <p className={HINT_CLASS}>
                Esta URL se usa al exportar tu plantilla <code className="font-mono">.env</code>. Si
                el servicio requiere token, defínelo solo en el servidor como{' '}
                <code className="font-mono">STEM_SEPARATOR_TOKEN</code>.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleCheckStems}
                disabled={stemProbe.loading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {stemProbe.loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Comprobar estado</span>
              </button>

              {stemProbe.result && (
                <span
                  className={`text-xs ${
                    stemProbe.result.configured
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {stemProbe.result.configured
                    ? 'Servicio Demucs configurado y activo en el servidor.'
                    : 'El servidor no tiene STEM_SEPARATOR_URL configurado actualmente.'}
                </span>
              )}

              {stemProbe.result === null && !stemProbe.loading && !stemProbe.error && (
                <span className="text-xs text-[var(--text-muted)]">
                  Sin respuesta de /api/separate-stems/status (modo estático o servidor inactivo).
                </span>
              )}

              {stemProbe.error && (
                <span className="text-xs text-red-600 dark:text-red-400">{stemProbe.error}</span>
              )}
            </div>
          </div>
        );

      case 'guitar-transcriber':
        return (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="setup-guitar-transcriber-url" className={LABEL_CLASS}>
                  URL del servicio FretNet / YourMT3+ (plantilla .env)
                </label>
                <input
                  id="setup-guitar-transcriber-url"
                  type="url"
                  spellCheck={false}
                  value={config.guitarTranscriber.url}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      guitarTranscriber: {
                        ...prev.guitarTranscriber,
                        url: e.target.value.trim()
                      }
                    }))
                  }
                  placeholder="https://tu-fretnet.ejemplo.com"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="setup-guitar-transcriber-model" className={LABEL_CLASS}>
                  Motor externo
                </label>
                <select
                  id="setup-guitar-transcriber-model"
                  value={config.guitarTranscriber.model}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      guitarTranscriber: {
                        ...prev.guitarTranscriber,
                        model: e.target.value as SetupGuitarTranscriberModel
                      }
                    }))
                  }
                  className={INPUT_CLASS}
                >
                  <option value="fretnet">FretNet (cuerda y traste nativos)</option>
                  <option value="yourmt3">YourMT3+ (MIDI polifónico)</option>
                  <option value="generic">Compatible genérico</option>
                </select>
              </div>
            </div>

            <p className={HINT_CLASS}>
              Estos valores no sensibles se incluyen al exportar tu plantilla{' '}
              <code className="font-mono">.env</code>. Si el microservicio requiere token Bearer,
              defínelo únicamente en el servidor como{' '}
              <code className="font-mono">GUITAR_TRANSCRIBER_TOKEN</code> (nunca en el navegador ni
              en JSON).
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleCheckGuitarTranscriber}
                disabled={guitarProbe.loading}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {guitarProbe.loading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Comprobar estado</span>
              </button>

              {guitarProbe.result && (
                <span
                  className={`text-xs ${
                    guitarProbe.result.configured
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {guitarProbe.result.configured
                    ? `Backend activo (${guitarProbe.result.model}${
                        guitarProbe.result.supportsFretboard ? ' · cuerda/traste nativo' : ' · MIDI'
                      }).`
                    : 'El servidor no tiene GUITAR_TRANSCRIBER_URL configurado actualmente.'}
                </span>
              )}

              {guitarProbe.result === null && !guitarProbe.loading && !guitarProbe.error && (
                <span className="text-xs text-[var(--text-muted)]">
                  Sin respuesta de /api/transcribe-guitar-tab/external/status (modo estático o servidor inactivo).
                </span>
              )}

              {guitarProbe.error && (
                <span className="text-xs text-red-600 dark:text-red-400">{guitarProbe.error}</span>
              )}
            </div>
          </div>
        );

      case 'site-features': {
        const featureItems: Array<{
          key: keyof SetupConfigState['site']['features'];
          label: string;
          hint: string;
        }> = [
          {
            key: 'offlinePack',
            label: 'Paquete offline para atril',
            hint: 'Permite guardar el repertorio para lectura sin conexión.'
          },
          {
            key: 'listeningQueue',
            label: 'Cola de escucha continua',
            hint: 'Reproductor con salto entre pistas de un álbum o repertorio.'
          },
          {
            key: 'universalImporter',
            label: 'Importador universal',
            hint: 'Facilita importar letras y acordes desde texto o formatos externos.'
          },
          {
            key: 'languageSwitcher',
            label: 'Selector de idioma (ES / EN)',
            hint: 'Muestra el botón para cambiar entre español e inglés en la cabecera.'
          },
          {
            key: 'ogImages',
            label: 'Imágenes sociales OpenGraph',
            hint: 'Genera vistas previas enriquecidas al compartir enlaces de canciones.'
          }
        ];

        return (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setup-site-name" className={LABEL_CLASS}>
                  Nombre del cancionero
                </label>
                <input
                  id="setup-site-name"
                  type="text"
                  value={config.site.name}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      site: { ...prev.site, name: e.target.value }
                    }))
                  }
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label htmlFor="setup-site-locale" className={LABEL_CLASS}>
                  Idioma por defecto
                </label>
                <select
                  id="setup-site-locale"
                  value={config.site.defaultLocale}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      site: {
                        ...prev.site,
                        defaultLocale: e.target.value === 'en' ? 'en' : 'es'
                      }
                    }))
                  }
                  className={INPUT_CLASS}
                >
                  <option value="es">Español (es)</option>
                  <option value="en">Inglés (en)</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="setup-site-subtitle" className={LABEL_CLASS}>
                Subtítulo
              </label>
              <input
                id="setup-site-subtitle"
                type="text"
                value={config.site.subtitle}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    site: { ...prev.site, subtitle: e.target.value }
                  }))
                }
                className={INPUT_CLASS}
              />
            </div>

            <div>
              <label htmlFor="setup-site-desc" className={LABEL_CLASS}>
                Descripción SEO
              </label>
              <textarea
                id="setup-site-desc"
                rows={2}
                value={config.site.description}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    site: { ...prev.site, description: e.target.value }
                  }))
                }
                className={`${INPUT_CLASS} resize-y`}
              />
            </div>

            <div>
              <label htmlFor="setup-site-url" className={LABEL_CLASS}>
                URL pública canónica
              </label>
              <input
                id="setup-site-url"
                type="url"
                spellCheck={false}
                value={config.site.url}
                onChange={(e) =>
                  onChangeConfig((prev) => ({
                    ...prev,
                    site: { ...prev.site, url: e.target.value.trim() }
                  }))
                }
                placeholder="https://tudominio.com/cancionero"
                className={`${INPUT_CLASS} font-mono`}
              />
            </div>

            <div className="pt-2 border-t border-[var(--border-subtle)] space-y-3">
              <p className="text-xs font-semibold text-[var(--text-primary)]">Módulos activos</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {featureItems.map((item) => (
                  <label
                    key={item.key}
                    className="flex items-start gap-2.5 cursor-pointer select-none"
                  >
                    <input
                      type="checkbox"
                      checked={config.site.features[item.key]}
                      onChange={(e) =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          site: {
                            ...prev.site,
                            features: {
                              ...prev.site.features,
                              [item.key]: e.target.checked
                            }
                          }
                        }))
                      }
                      className="mt-0.5 w-4 h-4 rounded accent-[var(--accent-primary)] cursor-pointer"
                    />
                    <span>
                      <span className="block text-sm text-[var(--text-primary)]">{item.label}</span>
                      <span className="block text-xs text-[var(--text-muted)]">{item.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        );
      }

      case 'analytics-deploy': {
        const targets: Array<{
          id: SetupConfigState['analyticsDeploy']['deployTarget'];
          label: string;
        }> = [
          { id: 'github-pages', label: 'GitHub Pages' },
          { id: 'cloudflare-workers', label: 'Cloudflare Workers + R2' },
          { id: 'node-server', label: 'Servidor Node.js' }
        ];

        return (
          <div className="space-y-5">
            <div>
              <span className={LABEL_CLASS}>Objetivo de despliegue</span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {targets.map((target) => {
                  const selected = config.analyticsDeploy.deployTarget === target.id;
                  return (
                    <button
                      key={target.id}
                      type="button"
                      onClick={() =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          analyticsDeploy: {
                            ...prev.analyticsDeploy,
                            deployTarget: target.id
                          }
                        }))
                      }
                      className={`px-3 py-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer text-center ${
                        selected
                          ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] border-[var(--accent-border)] font-semibold'
                          : 'bg-[var(--bg-surface-subtle)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-medium)]'
                      }`}
                    >
                      {target.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="setup-domain" className={LABEL_CLASS}>
                  Dominio canónico
                </label>
                <input
                  id="setup-domain"
                  type="text"
                  spellCheck={false}
                  value={config.analyticsDeploy.domain}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      analyticsDeploy: {
                        ...prev.analyticsDeploy,
                        domain: e.target.value.trim()
                      }
                    }))
                  }
                  placeholder="tonygb.com"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>

              <div>
                <label htmlFor="setup-base-path" className={LABEL_CLASS}>
                  Ruta base (VITE_BASE_URL)
                </label>
                <input
                  id="setup-base-path"
                  type="text"
                  spellCheck={false}
                  value={config.analyticsDeploy.basePath}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      analyticsDeploy: {
                        ...prev.analyticsDeploy,
                        basePath: e.target.value.trim()
                      }
                    }))
                  }
                  placeholder="/ o /cancionero"
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start pt-2 border-t border-[var(--border-subtle)]">
              <div>
                <label htmlFor="setup-ga-id" className={LABEL_CLASS}>
                  Google Analytics 4 ID (opcional)
                </label>
                <input
                  id="setup-ga-id"
                  type="text"
                  spellCheck={false}
                  value={config.analyticsDeploy.googleAnalyticsId}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      analyticsDeploy: {
                        ...prev.analyticsDeploy,
                        googleAnalyticsId: e.target.value.trim()
                      }
                    }))
                  }
                  placeholder="G-XXXXXXXXXX"
                  className={`${INPUT_CLASS} font-mono`}
                />
                <p className={HINT_CLASS}>Si lo dejas vacío no se carga ningún script externo.</p>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer select-none sm:pt-6">
                <input
                  type="checkbox"
                  checked={config.analyticsDeploy.analyticsEventsEnabled}
                  onChange={(e) =>
                    onChangeConfig((prev) => ({
                      ...prev,
                      analyticsDeploy: {
                        ...prev.analyticsDeploy,
                        analyticsEventsEnabled: e.target.checked
                      }
                    }))
                  }
                  className="mt-0.5 w-4 h-4 rounded accent-[var(--accent-primary)] cursor-pointer"
                />
                <span>
                  <span className="block text-sm text-[var(--text-primary)]">
                    Registrar eventos personalizados
                  </span>
                  <span className="block text-xs text-[var(--text-muted)]">
                    Solo activo si defines un ID de medición GA4.
                  </span>
                </span>
              </label>
            </div>
          </div>
        );
      }

      default:
        return null;
    }
  };

  const isFirstStep = stepIndex === 0;
  const isAuthorBootstrapAction = step.id === 'author' && !hasConfiguredUser;

  return (
    <article className="space-y-8">
      {/* Header */}
      <header className="pb-6 border-b border-[var(--border-subtle)] space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[var(--text-muted)] tabular-nums">
          <span>
            Paso {step.number} / {String(totalSteps).padStart(2, '0')}
          </span>
          <span aria-hidden="true">·</span>
          <span className={`inline-flex items-center gap-1 font-sans font-semibold ${statusMeta.className}`}>
            {statusMeta.icon}
            <span>{statusMeta.label}</span>
          </span>
          {step.requiredOnFirstRun && !hasConfiguredUser && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-sans font-medium text-[var(--accent-primary)]">
                Obligatorio para empezar
              </span>
            </>
          )}
        </div>

        <h2 className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)] tracking-tight">
          {step.title}
        </h2>
      </header>

      {/* 1. Purpose */}
      <section className="space-y-2">
        <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
          ¿Para qué se usa?
        </h3>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{step.purpose}</p>
      </section>

      {/* 2. Interactive Config */}
      <section className="space-y-4 pt-6 border-t border-[var(--border-subtle)]">
        <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
          Configuración
        </h3>
        {renderInteractiveFields()}
      </section>

      {/* 3. Example */}
      <section className="space-y-2.5 pt-6 border-t border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Ejemplo de configuración · {example.label}
          </h3>
          <button
            type="button"
            onClick={handleCopyExample}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] rounded-md transition-colors cursor-pointer shrink-0"
          >
            {copiedExample ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copiado</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar</span>
              </>
            )}
          </button>
        </div>

        <pre className="p-4 rounded-xl bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] text-xs font-mono text-[var(--text-primary)] overflow-x-auto leading-relaxed">
          <code>{example.code}</code>
        </pre>
      </section>

      {/* 4. What happens if skipped */}
      <section className="space-y-2 pt-6 border-t border-[var(--border-subtle)]">
        <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
          ¿Qué pasa si no se configura?
        </h3>
        <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{step.ifSkipped}</p>
      </section>

      {/* 5. Instructions */}
      {step.instructions.length > 0 && (
        <section className="space-y-3 pt-6 border-t border-[var(--border-subtle)]">
          <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Cómo obtener los datos
          </h3>
          <ol className="space-y-2.5 list-decimal list-inside text-sm text-[var(--text-secondary)] leading-relaxed">
            {step.instructions.map((instruction, idx) => (
              <li key={idx} className="pl-1">
                {instruction}
              </li>
            ))}
          </ol>

          {step.links.length > 0 && (
            <div className="flex flex-wrap gap-4 pt-2">
              {step.links.map((link) => (
                <a
                  key={link.url}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-primary)] hover:underline"
                >
                  <span>{link.label}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Footer Actions */}
      <footer className="pt-6 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <button
          type="button"
          onClick={onPrevStep}
          disabled={isFirstStep || isSaving}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] bg-[var(--bg-surface-subtle)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] rounded-lg transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Anterior</span>
        </button>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          {!step.requiredOnFirstRun && !isFirstRunLocked && (
            <button
              type="button"
              onClick={onSkipStep}
              disabled={isSaving}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)] hover:border-[var(--border-medium)] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Omitir paso</span>
            </button>
          )}

          {isAuthorBootstrapAction ? (
            <button
              type="button"
              onClick={onBootstrapUser}
              disabled={isSaving}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>{isSaving ? 'Guardando...' : 'Guardar usuario inicial'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSaveAndContinue}
              disabled={isSaving}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-[var(--accent-text)] bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] rounded-lg transition-colors cursor-pointer disabled:opacity-60"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ArrowRight className="w-4 h-4" />
              )}
              <span>
                {isSaving
                  ? 'Guardando...'
                  : stepIndex === totalSteps - 2
                    ? 'Guardar y ver resumen'
                    : 'Guardar y continuar'}
              </span>
            </button>
          )}
        </div>
      </footer>
    </article>
  );
};
