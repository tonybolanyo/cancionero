import React, { useEffect, useMemo, useState, useCallback } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  SkipForward,
  Circle,
  Lock,
  SlidersHorizontal
} from 'lucide-react';
import type { SetupConfigState, SetupPublicStatus, SetupStepId, SetupStepStatus } from '../types/setup';
import { SETUP_STEPS } from '../data/setupSteps';
import {
  buildDefaultClientSetupConfig,
  loadLocalSetupConfig,
  saveLocalSetupConfig,
  hasLocalStaticConfiguredUser,
  fetchSetupPublicStatus,
  fetchAuthorizedSetupConfig,
  bootstrapFirstRunAuthor,
  saveAuthorizedSetupConfig,
  getStepProgressStatus
} from '../services/setupService';
import { useAuth } from '../context/AuthContext';
import { useAppNavigation } from '../context/NavigationContext';
import { AuthorAccessGuard } from '../components/AuthorAccessGuard';
import { SetupStepPanel } from '../components/setup/SetupStepPanel';
import { SetupSummaryPanel } from '../components/setup/SetupSummaryPanel';

export interface SetupWizardPageProps {
  onOpenAuthModal?: () => void;
}

const GITHUB_USER_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function renderStatusIcon(status: SetupStepStatus, locked: boolean) {
  if (locked) {
    return <Lock className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />;
  }
  switch (status) {
    case 'configured':
      return <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    case 'pending':
      return <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />;
    case 'skipped':
      return <SkipForward className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />;
    default:
      return <Circle className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />;
  }
}

export const SetupWizardPage: React.FC<SetupWizardPageProps> = ({ onOpenAuthModal }) => {
  const {
    isAuthor,
    isVerifyingSession,
    authorToken,
    googleUser,
    isGoogleDriveConnected,
    driveTokenStatus,
    driveTokenExpiresAt,
    loginWithGoogle,
    logoutGoogle
  } = useAuth();
  const { navigate } = useAppNavigation();

  const [isCheckingStatus, setIsCheckingStatus] = useState(true);
  const [serverAvailable, setServerAvailable] = useState(false);
  const [serverStatus, setServerStatus] = useState<SetupPublicStatus | null>(null);
  const [firebaseProjectId, setFirebaseProjectId] = useState<string | undefined>(undefined);
  const [hasConfiguredUser, setHasConfiguredUser] = useState<boolean>(true);
  const [config, setConfig] = useState<SetupConfigState>(() => buildDefaultClientSetupConfig());
  const [activeStepId, setActiveStepId] = useState<SetupStepId>('author');
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // 1. Check whether an author user is already configured before revealing anything
  useEffect(() => {
    let active = true;
    const initStatus = async () => {
      setIsCheckingStatus(true);
      const status = await fetchSetupPublicStatus();
      if (!active) return;

      if (status) {
        setServerAvailable(true);
        setServerStatus(status);
        setHasConfiguredUser(status.hasConfiguredUser);
        if (!status.hasConfiguredUser) {
          setConfig(buildDefaultClientSetupConfig());
          setActiveStepId('author');
        }
      } else {
        setServerAvailable(false);
        setServerStatus(null);
        const staticHasUser = hasLocalStaticConfiguredUser();
        setHasConfiguredUser(staticHasUser);
        setConfig(loadLocalSetupConfig());
        if (!staticHasUser) {
          setActiveStepId('author');
        }
      }
      setIsCheckingStatus(false);
    };

    void initStatus();
    return () => {
      active = false;
    };
  }, []);

  // 2. When a user IS configured and the author session is verified, load authorized config
  useEffect(() => {
    if (isCheckingStatus || !hasConfiguredUser || !isAuthor) return;

    let active = true;
    const loadConfig = async () => {
      if (!serverAvailable) {
        setConfig(loadLocalSetupConfig());
        return;
      }
      const res = await fetchAuthorizedSetupConfig(authorToken);
      if (!active) return;
      if (res.ok && res.config) {
        setConfig(res.config);
        if (res.status) setServerStatus(res.status);
        if (res.firebaseProjectId) setFirebaseProjectId(res.firebaseProjectId);
      } else if (res.error) {
        setFeedback({ type: 'error', text: res.error });
      }
    };

    void loadConfig();
    return () => {
      active = false;
    };
  }, [isCheckingStatus, hasConfiguredUser, isAuthor, serverAvailable, authorToken]);

  const isFirstRunLocked = !hasConfiguredUser;

  const stepStatuses = useMemo(() => {
    const map = {} as Record<SetupStepId, SetupStepStatus>;
    for (const s of SETUP_STEPS) {
      map[s.id] = getStepProgressStatus(s.id, config, serverStatus, {
        isAuthor,
        isGoogleDriveConnected
      });
    }
    return map;
  }, [config, serverStatus, isAuthor, isGoogleDriveConnected]);

  const activeStepIndex = useMemo(() => {
    const idx = SETUP_STEPS.findIndex((s) => s.id === activeStepId);
    return idx >= 0 ? idx : 0;
  }, [activeStepId]);

  const activeStep = SETUP_STEPS[activeStepIndex];

  const handleSelectStep = useCallback(
    (stepId: SetupStepId) => {
      if (isFirstRunLocked && stepId !== 'author') return;
      setFeedback(null);
      setActiveStepId(stepId);
    },
    [isFirstRunLocked]
  );

  const handlePrevStep = useCallback(() => {
    setFeedback(null);
    if (activeStepIndex > 0) {
      setActiveStepId(SETUP_STEPS[activeStepIndex - 1].id);
    }
  }, [activeStepIndex]);

  const advanceToNextStep = useCallback(() => {
    if (activeStepIndex < SETUP_STEPS.length - 1) {
      setActiveStepId(SETUP_STEPS[activeStepIndex + 1].id);
    }
  }, [activeStepIndex]);

  const persistConfigState = useCallback(
    async (nextConfig: SetupConfigState, successText: string, goNext: boolean) => {
      setIsSaving(true);
      setFeedback(null);
      try {
        if (serverAvailable) {
          const res = await saveAuthorizedSetupConfig(nextConfig, authorToken);
          if (!res.ok) {
            setFeedback({
              type: 'error',
              text: res.error || 'No se pudo guardar la configuración en el servidor.'
            });
            return;
          }
          if (res.config) setConfig(res.config);
          if (res.status) setServerStatus(res.status);
        } else {
          saveLocalSetupConfig(nextConfig);
          setConfig(nextConfig);
        }
        setFeedback({ type: 'success', text: successText });
        if (goNext) advanceToNextStep();
      } finally {
        setIsSaving(false);
      }
    },
    [serverAvailable, authorToken, advanceToNextStep]
  );

  const handleBootstrapUser = useCallback(async () => {
    const ghUser = config.author.githubUser.trim().toLowerCase();
    const email = config.author.email.trim().toLowerCase();

    if (!GITHUB_USER_PATTERN.test(ghUser)) {
      setFeedback({
        type: 'error',
        text: 'Introduce un usuario de GitHub válido (letras, números o guiones, sin arroba).'
      });
      return;
    }
    if (!EMAIL_PATTERN.test(email)) {
      setFeedback({
        type: 'error',
        text: 'Introduce un correo electrónico válido para el autor propietario.'
      });
      return;
    }

    setIsSaving(true);
    setFeedback(null);
    try {
      const nextConfig: SetupConfigState = {
        ...config,
        author: {
          ...config.author,
          githubUser: ghUser,
          email
        },
        completedSteps: Array.from(new Set([...config.completedSteps, 'author'])),
        skippedSteps: config.skippedSteps.filter((id) => id !== 'author')
      };

      if (serverAvailable) {
        const res = await bootstrapFirstRunAuthor({
          githubUser: ghUser,
          email,
          displayName: config.author.displayName.trim(),
          fullName: config.author.fullName.trim()
        });
        if (!res.ok) {
          setFeedback({
            type: 'error',
            text: res.error || 'No se pudo registrar el usuario inicial.'
          });
          return;
        }
        const refreshed = await fetchSetupPublicStatus();
        if (refreshed) {
          setServerStatus(refreshed);
          setHasConfiguredUser(refreshed.hasConfiguredUser);
        } else {
          setHasConfiguredUser(true);
        }
        if (res.config) {
          setConfig(res.config);
        } else {
          setConfig(nextConfig);
        }
        setFeedback({
          type: 'success',
          text: `Usuario inicial @${ghUser} registrado. El asistente ahora exige iniciar sesión como autor para futuras modificaciones.`
        });
        return;
      }

      // Static mode fallback
      saveLocalSetupConfig(nextConfig);
      setConfig(nextConfig);
      setHasConfiguredUser(true);
      setFeedback({
        type: 'success',
        text: `Usuario inicial @${ghUser} guardado en este navegador. Inicia sesión como autor para acceder de nuevo más adelante.`
      });
    } finally {
      setIsSaving(false);
    }
  }, [config, serverAvailable]);

  const handleSaveAndContinue = useCallback(async () => {
    const stepId = activeStep.id;
    const nextConfig: SetupConfigState = {
      ...config,
      completedSteps: Array.from(new Set([...config.completedSteps, stepId])),
      skippedSteps: config.skippedSteps.filter((id) => id !== stepId)
    };
    await persistConfigState(
      nextConfig,
      `Paso "${activeStep.shortTitle}" guardado correctamente.`,
      true
    );
  }, [activeStep, config, persistConfigState]);

  const handleSkipStep = useCallback(async () => {
    const stepId = activeStep.id;
    const nextConfig: SetupConfigState = {
      ...config,
      skippedSteps: Array.from(new Set([...config.skippedSteps, stepId])),
      completedSteps: config.completedSteps.filter((id) => id !== stepId)
    };
    await persistConfigState(
      nextConfig,
      `Paso "${activeStep.shortTitle}" omitido. Puedes volver a configurarlo cuando quieras.`,
      true
    );
  }, [activeStep, config, persistConfigState]);

  // Loading state while checking server status or verifying active author session
  if (isCheckingStatus || (hasConfiguredUser && isVerifyingSession && !isAuthor)) {
    return (
      <div className="max-w-md mx-auto py-24 text-center space-y-3" role="status" aria-live="polite">
        <div className="w-7 h-7 border-2 border-[var(--accent-primary)] border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-[var(--text-muted)] font-mono">
          Comprobando estado y acceso del asistente...
        </p>
      </div>
    );
  }

  // Strict Gate: once an author user is configured, NEVER render setup config without author login
  if (hasConfiguredUser && !isAuthor) {
    return (
      <AuthorAccessGuard
        title="Asistente de configuración protegido"
        description="Ya existe un usuario autor configurado en este cancionero. Para consultar o modificar las opciones del sistema, inicia sesión primero en modo autor."
        onOpenAuthModal={onOpenAuthModal}
      />
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      {/* Page Title */}
      <header className="mb-8 pb-6 border-b border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-[var(--accent-primary)]">
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isFirstRunLocked ? 'Primera configuración' : 'Configuración del autor'}
            </span>
          </div>
          <h1 className="font-serif text-3xl sm:text-4xl font-bold text-[var(--text-primary)] tracking-tight">
            Asistente de configuración
          </h1>
          <p className="text-sm text-[var(--text-secondary)] max-w-2xl leading-relaxed">
            {isFirstRunLocked
              ? 'Todavía no hay ningún usuario fijado. Configura primero tu cuenta de autor para desbloquear el resto de integraciones.'
              : 'Revisa paso a paso cada integración de tu cancionero, prueba conexiones en vivo y exporta tus archivos de configuración sin exponer secretos.'}
          </p>
        </div>

        <p className="text-xs font-mono text-[var(--text-muted)] tabular-nums shrink-0">
          {SETUP_STEPS.length} pasos ·{' '}
          {serverAvailable ? 'Conectado al servidor' : 'Modo local / estático'}
        </p>
      </header>

      {/* Inline Feedback */}
      {feedback && (
        <div
          role="status"
          className={`mb-6 px-4 py-3 rounded-lg border text-sm flex items-start gap-2.5 ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* 2-Column Layout: Step Rail + Content Panel */}
      <div className="flex flex-col lg:flex-row gap-8 lg:gap-10 items-start">
        {/* Step Rail */}
        <nav
          aria-label="Pasos del asistente de configuración"
          className="w-full lg:w-68 shrink-0 lg:sticky lg:top-24"
        >
          <ol className="flex lg:flex-col gap-1 overflow-x-auto pb-2 lg:pb-0 border-b lg:border-b-0 lg:border-r border-[var(--border-subtle)] lg:pr-5">
            {SETUP_STEPS.map((s) => {
              const isActive = s.id === activeStepId;
              const isLocked = isFirstRunLocked && s.id !== 'author';
              const status = stepStatuses[s.id];

              return (
                <li key={s.id} className="shrink-0">
                  <button
                    type="button"
                    disabled={isLocked}
                    onClick={() => handleSelectStep(s.id)}
                    aria-current={isActive ? 'step' : undefined}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-left text-xs transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--accent-subtle)] text-[var(--accent-primary)] font-semibold'
                        : isLocked
                          ? 'text-[var(--text-muted)] opacity-55 cursor-not-allowed'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-subtle)] cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] opacity-75 tabular-nums">
                        {s.number}
                      </span>
                      <span className="truncate">{s.shortTitle}</span>
                    </span>
                    {renderStatusIcon(status, isLocked)}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Active Step Content */}
        <div className="flex-1 min-w-0 w-full">
          {activeStep.id === 'summary' ? (
            <SetupSummaryPanel
              steps={SETUP_STEPS}
              stepStatuses={stepStatuses}
              config={config}
              onJumpToStep={handleSelectStep}
              onPrevStep={handlePrevStep}
              onGoToCatalog={() => navigate({ name: 'catalog' })}
              onGoToGitSync={() => navigate({ name: 'git-sync' })}
            />
          ) : (
            <SetupStepPanel
              step={activeStep}
              stepIndex={activeStepIndex}
              totalSteps={SETUP_STEPS.length}
              stepStatus={stepStatuses[activeStep.id]}
              config={config}
              serverStatus={serverStatus}
              firebaseProjectId={firebaseProjectId}
              hasConfiguredUser={hasConfiguredUser}
              isFirstRunLocked={isFirstRunLocked}
              isAuthor={isAuthor}
              isSaving={isSaving}
              googleUser={googleUser}
              isGoogleDriveConnected={isGoogleDriveConnected}
              driveTokenStatus={driveTokenStatus}
              driveTokenExpiresAt={driveTokenExpiresAt}
              onChangeConfig={(updater) => {
                setFeedback(null);
                setConfig((prev) => updater(prev));
              }}
              onSaveAndContinue={() => void handleSaveAndContinue()}
              onBootstrapUser={() => void handleBootstrapUser()}
              onSkipStep={() => void handleSkipStep()}
              onPrevStep={handlePrevStep}
              onOpenAuthModal={onOpenAuthModal}
              onLoginGoogle={loginWithGoogle}
              onLogoutGoogle={logoutGoogle}
            />
          )}
        </div>
      </div>
    </div>
  );
};
