'use client';

import { Suspense, useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { AppLoaderFullscreen } from '@/components/shared/AppLoader';
import { HeaderProvider } from '@/components/shared/header/HeaderContext';
import { GenerationLoadingStates } from '@/components/generation/GenerationLoadingStates';
import { GenerationHeader } from '@/components/generation/GenerationHeader';
import GenerationChatSidebar from '@/components/generation/GenerationChatSidebar';
import { GenerationRightPanel } from '@/components/generation/GenerationRightPanel';
import GenerationDialogOverlays from '@/components/generation/GenerationDialogOverlays';
import { UpgradeDialog } from '@/components/shared/UpgradeDialog';
import { ResizableGenerationWorkspace } from '@/components/generation/ResizableGenerationWorkspace';
import { useGenerationPage } from '@/hooks/useGenerationPage';
import { useSandboxInitialization } from '@/hooks/useSandboxInitialization';

function AISandboxPage() {
  const t = useTranslations('generation');
  const page = useGenerationPage();

  // Workspace UI / files / sandbox / cloud state lives in zustand stores; the
  // workspace components subscribe to those directly. Only hook-derived values
  // (streaming chat/generation state, refs, and page-level actions) are passed
  // down as props.
  const {
    router,
    searchParams,
    sandbox,
    ui,
    gen,
    chat,
    cloud,
    sandboxActions,
    cloudActions,
    previewActions,
    integrations,
    sendChatMessage,
    abortChatMessage,
    saveAiWebsiteApiKey,
    isWorkspaceLoading,
    lastSavedProjectIdRef,
    openCloudProjectRef,
    autoRestorePreferredProjectRef,
  } = page;

  // ── Sandbox Initialization ──
  useSandboxInitialization({
    searchParams,
    sandboxData: sandbox.sandboxData,
    setSandboxData: sandbox.setSandboxData,
    setLoading: ui.setLoading,
    setIsLandingBoot: sandbox.setIsLandingBoot,
    createSandbox: sandboxActions.createSandbox,
    attachE2bSandbox: sandboxActions.attachE2bSandbox,
    sendChatMessage,
    loadCloudProjects: cloudActions.loadCloudProjects,
    openCloudProjectRef,
    lastSavedProjectIdRef,
    autoRestorePreferredProjectRef,
    setProjectOpeningBusy: cloud.setProjectOpeningBusy,
    setProjectOpeningStatus: ui.setProjectOpeningStatus,
    setIsReloadingWorkspace: ui.setIsReloadingWorkspace,
    fetchSandboxFiles: sandboxActions.fetchSandboxFiles,
    waitForPreviewHealthy: page.preview.waitForPreviewHealthy,
    reloadPreview: sandboxActions.reloadPreview,
    addChatMessage: chat.addChatMessage,
    setTemplateCloneError: ui.setTemplateCloneError,
    router,
  });

  const { setTemplateCloneError } = ui;
  const generationChatInputRef = useRef<HTMLTextAreaElement>(null);
  const codeDisplayRef = useRef<HTMLDivElement>(null);
  const handleCloseTemplateCloneError = useCallback(() => {
    setTemplateCloneError(null);
    router.push('/');
  }, [setTemplateCloneError, router]);

  // ── Render Loading State ──
  if (isWorkspaceLoading) {
    return <GenerationLoadingStates generationProgress={gen.generationProgress} />;
  }

  return (
    <HeaderProvider>
      <div className="relative flex h-screen min-h-0 flex-col overflow-hidden bg-background font-sans text-foreground">
        {ui.templateCloneError && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/90 backdrop-blur-sm">
            <div className="max-w-md rounded-2xl border border-red-500/30 bg-red-500/10 p-6 text-center">
              <h2 className="text-lg font-semibold text-red-200">{t('page.cloneFailedTitle')}</h2>
              <p className="mt-2 text-sm text-red-300">{ui.templateCloneError.message}</p>
              <button
                type="button"
                onClick={handleCloseTemplateCloneError}
                className="mt-4 rounded-xl bg-gradient-to-r from-red-500 to-red-400 px-4 py-2 text-sm font-semibold text-white shadow-soft-glow transition hover:opacity-95"
              >
                {t('page.cloneFailedClose')}
              </button>
            </div>
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-radial-glow opacity-40" aria-hidden />
        <div className="pointer-events-none absolute inset-0 bg-noise opacity-[0.15] mix-blend-overlay" aria-hidden />

        <GenerationHeader
          loadCloudProjects={cloudActions.loadCloudProjects}
          openCloudProject={cloudActions.openCloudProject}
          openRenameProjectDialog={cloudActions.openRenameProjectDialog}
          deleteCloudProject={cloudActions.deleteCloudProject}
          ensureProjectNameForAction={integrations.ensureProjectNameForAction}
          persistProjectDurably={cloudActions.persistProjectDurably}
          downloadZip={integrations.downloadZip}
          openGithubPushDialog={integrations.openGithubPushDialog}
          integrationReadiness={cloudActions.integrationReadiness}
          hostOnVercel={integrations.hostOnVercel}
        />

        <ResizableGenerationWorkspace
          renderChatSidebar={(width) => (
            <GenerationChatSidebar
              width={width}
              conversationContext={chat.conversationContext}
              mainChatVisibleMessages={chat.mainChatVisibleMessages}
              chatMessagesRef={chat.chatMessagesRef}
              codeApplicationState={gen.codeApplicationState}
              generationProgress={gen.generationProgress}
              aiChatInput={chat.aiChatInput}
              setAiChatInput={chat.setAiChatInput}
              sendChatMessage={sendChatMessage}
              abortChatMessage={abortChatMessage}
              generationChatInputRef={generationChatInputRef}
            />
          )}
          rightPanel={
            <GenerationRightPanel
              generationProgress={gen.generationProgress}
              codeApplicationState={gen.codeApplicationState}
              codeDisplayRef={codeDisplayRef}
              iframeRef={sandbox.iframeRef}
              reloadPreview={sandboxActions.reloadPreview}
              handlePreviewIframeLoad={previewActions.handlePreviewIframeLoad}
              handleCopyPreviewError={previewActions.handleCopyPreviewError}
              handleFixPreviewError={previewActions.handleFixPreviewError}
              handleFixPreviewHealthIssue={previewActions.handleFixPreviewHealthIssue}
              renameSandboxFile={sandboxActions.renameSandboxFile}
              deleteSandboxFile={sandboxActions.deleteSandboxFile}
            />
          }
        />

        <GenerationDialogOverlays
          conversationContext={chat.conversationContext}
          saveAiWebsiteApiKey={saveAiWebsiteApiKey}
          saveDatabaseConnection={integrations.saveDatabaseConnection}
          defaultGithubRepoName={integrations.defaultGithubRepoName}
          executeGithubPush={integrations.executeGithubPush}
          executeVercelDeploy={integrations.executeVercelDeploy}
          cancelProjectNameAndPendingAction={integrations.cancelProjectNameAndPendingAction}
          suggestProjectName={cloudActions.suggestProjectName}
          confirmProjectNameAndContinue={integrations.confirmProjectNameAndContinue}
          submitProjectRename={cloudActions.submitProjectRename}
        />

        <UpgradeDialog />
      </div>
    </HeaderProvider>
  );
}

export default function Page() {
  const t = useTranslations('generation');
  return (
    <Suspense
      fallback={
        <AppLoaderFullscreen
          title={t('page.loadingWorkspace')}
          steps={[{ label: t('page.preparing'), key: 'prepare' }]}
          activeStep={0}
          progress={40}
        />
      }
    >
      <AISandboxPage />
    </Suspense>
  );
}
