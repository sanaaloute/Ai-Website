"use client";

import React, { memo, useMemo } from "react";
import { useTranslations } from "next-intl";
import { Loader2, CheckCircle2, XCircle, ExternalLink, GripVertical } from "lucide-react";
import {
  DatabaseConnectionDialog,
  GithubPushDialog,
  ProjectNameDialog,
  DatabaseConnectionValue,
} from "@/components/builder/GenerationDialogs";
import { VercelDeployDialog } from "@/components/builder/VercelDeployDialog";
import type { ConversationContext } from "@/hooks/useWorkspaceChat";
import { AI_WEBSITE_API_KEY_SITE_URL } from "@/lib/ai/aiWebsiteApiKey";
import { useCloudProjectsStore } from "@/stores/cloudProjectsStore";
import { useWorkspaceUiStore, type VercelDeployCard } from "@/stores/workspaceUiStore";

const AI_WEBSITE_KEY_SITE = AI_WEBSITE_API_KEY_SITE_URL;

/* ── Draggable Vercel deploy status card ─────────────────────────────── */

type DeployCardProps = {
  card: VercelDeployCard;
  onClose: () => void;
};

function DraggableDeployCard({ card, onClose }: DeployCardProps) {
  const t = useTranslations("generation");
  const [offset, setOffset] = React.useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = React.useState(false);
  const dragStartRef = React.useRef({ startX: 0, startY: 0, initialOffsetX: 0, initialOffsetY: 0 });

  const handleMouseDown = (e: React.MouseEvent) => {
    setIsDragging(true);
    dragStartRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      initialOffsetX: offset.x,
      initialOffsetY: offset.y,
    };
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    setIsDragging(true);
    dragStartRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      initialOffsetX: offset.x,
      initialOffsetY: offset.y,
    };
  };

  React.useEffect(() => {
    if (!isDragging) return;

    const handleMove = (e: MouseEvent) => {
      const dx = e.clientX - dragStartRef.current.startX;
      const dy = e.clientY - dragStartRef.current.startY;
      setOffset({
        x: dragStartRef.current.initialOffsetX + dx,
        y: dragStartRef.current.initialOffsetY + dy,
      });
    };

    const handleTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      const dx = touch.clientX - dragStartRef.current.startX;
      const dy = touch.clientY - dragStartRef.current.startY;
      setOffset({
        x: dragStartRef.current.initialOffsetX + dx,
        y: dragStartRef.current.initialOffsetY + dy,
      });
    };

    const handleUp = () => setIsDragging(false);

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    window.addEventListener('touchmove', handleTouchMove);
    window.addEventListener('touchend', handleUp);

    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleUp);
    };
  }, [isDragging]);

  const borderClass =
    card.status === 'success' && !card.isPolling
      ? 'border-emerald-400/45 bg-black text-emerald-100'
      : card.status === 'failed'
        ? 'border-red-400/45 bg-black text-red-100'
        : 'border-glow-cyan/45 bg-black text-zinc-100';

  return (
    <div
      className="fixed right-5 top-20 z-[226]"
      style={{
        transform: `translate(${offset.x}px, ${offset.y}px)`,
        cursor: isDragging ? 'grabbing' : 'default',
      }}
    >
      <div
        className={`min-w-[300px] max-w-[400px] select-none rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur-md ${borderClass}`}
      >
        {/* Drag handle */}
        <div
          className="mb-2 flex cursor-grab items-center justify-center gap-1 rounded-md py-1 opacity-40 hover:bg-white/5 hover:opacity-70 active:cursor-grabbing"
          onMouseDown={handleMouseDown}
          onTouchStart={handleTouchStart}
          title={t("dialogs.dragToMove")}
        >
          <GripVertical className="h-3.5 w-3.5" />
          <span className="text-[10px] font-medium uppercase tracking-wider">{t("dialogs.drag")}</span>
          <GripVertical className="h-3.5 w-3.5" />
        </div>

        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 shrink-0">
            {card.isPolling || card.status === 'deploying' ? (
              <Loader2 className="h-4 w-4 animate-spin text-glow-cyan" aria-hidden />
            ) : card.status === 'success' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-300" aria-hidden />
            ) : (
              <XCircle className="h-4 w-4 text-red-300" aria-hidden />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-medium leading-snug">
              {card.siteTitle || card.projectName || t("dialogs.projectFallback")}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed opacity-90">
              {card.message}
            </p>
            {card.deploymentStatus && (
              <p className="mt-1 text-xs opacity-70">
                {t("dialogs.statusLabel")} <span className="font-mono">{card.deploymentStatus}</span>
              </p>
            )}
            {card.domainUrl && (
              <a
                href={card.domainUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1 rounded-md border border-cyan-300/35 bg-cyan-400/10 px-2.5 py-1 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-400/20"
                onClick={(e) => e.stopPropagation()}
              >
                {card.domainUrl}
                <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              </a>
            )}
          </div>
        </div>

        {/* Close button — always visible */}
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-medium opacity-90 transition hover:bg-white/10 hover:opacity-100"
            aria-label={t("dialogs.closeVercelStatusAria")}
          >
            {t("dialogs.close")}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface GenerationDialogOverlaysProps {
  conversationContext: {
    databaseConnection?: ConversationContext['databaseConnection'];
    currentProject?: string;
    siteTitle?: string;
  };
  saveAiWebsiteApiKey: () => Promise<void>;
  saveDatabaseConnection: (v: DatabaseConnectionValue) => void;
  executeGithubPush: (repoName: string) => Promise<void>;
  executeVercelDeploy: (customDomain: string) => Promise<void>;
  defaultGithubRepoName: string;
  confirmProjectNameAndContinue: (name: string, siteTitle: string) => Promise<void>;
  cancelProjectNameAndPendingAction: () => void;
  suggestProjectName: () => string;
  submitProjectRename: (name: string) => Promise<void>;
}

function GenerationDialogOverlays({
  conversationContext,
  saveAiWebsiteApiKey,
  saveDatabaseConnection,
  executeGithubPush,
  executeVercelDeploy,
  defaultGithubRepoName,
  confirmProjectNameAndContinue,
  cancelProjectNameAndPendingAction,
  suggestProjectName,
  submitProjectRename,
}: GenerationDialogOverlaysProps) {
  const showApiKeyDialog = useWorkspaceUiStore((s) => s.showApiKeyDialog);
  const setShowApiKeyDialog = useWorkspaceUiStore((s) => s.setShowApiKeyDialog);
  const apiKeyInput = useWorkspaceUiStore((s) => s.apiKeyInput);
  const setApiKeyInput = useWorkspaceUiStore((s) => s.setApiKeyInput);
  const apiKeyError = useWorkspaceUiStore((s) => s.apiKeyError);
  const apiKeySaving = useWorkspaceUiStore((s) => s.apiKeySaving);
  const showQuotaDialog = useWorkspaceUiStore((s) => s.showQuotaDialog);
  const setShowQuotaDialog = useWorkspaceUiStore((s) => s.setShowQuotaDialog);
  const quotaErrorText = useWorkspaceUiStore((s) => s.quotaErrorText);
  const zipNotice = useWorkspaceUiStore((s) => s.zipNotice);
  const databaseDialogOpen = useWorkspaceUiStore((s) => s.databaseDialogOpen);
  const setDatabaseDialogOpen = useWorkspaceUiStore((s) => s.setDatabaseDialogOpen);
  const githubPushDialogOpen = useWorkspaceUiStore((s) => s.githubPushDialogOpen);
  const setGithubPushDialogOpen = useWorkspaceUiStore((s) => s.setGithubPushDialogOpen);
  const githubPushResult = useWorkspaceUiStore((s) => s.githubPushResult);
  const setGithubPushResult = useWorkspaceUiStore((s) => s.setGithubPushResult);
  const vercelDeployDialogOpen = useWorkspaceUiStore((s) => s.vercelDeployDialogOpen);
  const setVercelDeployDialogOpen = useWorkspaceUiStore((s) => s.setVercelDeployDialogOpen);
  const vercelDeployResult = useWorkspaceUiStore((s) => s.vercelDeployResult);
  const setVercelDeployResult = useWorkspaceUiStore((s) => s.setVercelDeployResult);
  const vercelDeployCard = useWorkspaceUiStore((s) => s.vercelDeployCard);
  const setVercelDeployCard = useWorkspaceUiStore((s) => s.setVercelDeployCard);
  const projectNameDialogOpen = useWorkspaceUiStore((s) => s.projectNameDialogOpen);
  const setProjectNameDialogOpen = useWorkspaceUiStore((s) => s.setProjectNameDialogOpen);
  const projectNameSuggestion = useWorkspaceUiStore((s) => s.projectNameSuggestion);
  const siteTitleSuggestion = useWorkspaceUiStore((s) => s.siteTitleSuggestion);
  const projectNameConfirming = useWorkspaceUiStore((s) => s.projectNameConfirming);
  const renameProjectDialogOpen = useWorkspaceUiStore((s) => s.renameProjectDialogOpen);
  const setRenameProjectDialogOpen = useWorkspaceUiStore((s) => s.setRenameProjectDialogOpen);
  const renameProjectTarget = useWorkspaceUiStore((s) => s.renameProjectTarget);
  const setRenameProjectTarget = useWorkspaceUiStore((s) => s.setRenameProjectTarget);
  const integrationBusy = useWorkspaceUiStore((s) => s.integrationBusy);
  const currentSessionProjectId = useWorkspaceUiStore((s) => s.currentSessionProjectId);
  const cloudProjects = useCloudProjectsStore((s) => s.cloudProjects);

  const currentProjectVercelInfo = useMemo(() => {
    const current = cloudProjects.find(
      (p) => p.projectId === currentSessionProjectId
    );
    return current
      ? {
          appUuid: current.vercelProjectId,
          domainUrl: current.vercelDomainUrl,
        }
      : null;
  }, [cloudProjects, currentSessionProjectId]);

  const t = useTranslations("generation");
  return (
    <>
      {showApiKeyDialog && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-md">
          <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-zinc-950/95 p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-white">
              {t("dialogs.apiKeyRequiredTitle")}
            </h3>
            <p className="mt-2 text-sm text-zinc-300">
              {t("dialogs.apiKeyRequiredDescription")}
            </p>
            <div className="mt-4">
              <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-zinc-400">
                {t("dialogs.apiKeyLabel")}
              </label>
              <input
                type="password"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-zinc-900 px-3 py-2 text-sm text-white outline-none transition focus:border-glow-cyan/60"
                placeholder={t("dialogs.apiKeyPlaceholder")}
                autoFocus
              />
              {apiKeyError && (
                <p className="mt-2 text-xs text-red-300">
                  {apiKeyError}
                </p>
              )}
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <a
                href={AI_WEBSITE_KEY_SITE}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg border border-glow-cyan/50 bg-glow-cyan/10 px-3 py-2 text-xs font-semibold text-glow-cyan transition hover:bg-glow-cyan/20"
              >
                {t("dialogs.getApiKey")}
              </a>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowApiKeyDialog(false)}
                  disabled={apiKeySaving}
                  className="rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/5 disabled:opacity-60"
                >
                  {t("dialogs.close")}
                </button>
                <button
                  type="button"
                  onClick={() => void saveAiWebsiteApiKey()}
                  disabled={
                    apiKeySaving || !apiKeyInput.trim()
                  }
                  className="rounded-lg bg-gradient-to-r from-primary via-primary-soft to-primary-accent px-3 py-2 text-xs font-semibold text-white shadow-soft-glow transition disabled:opacity-60"
                >
                  {apiKeySaving ? t("dialogs.validating") : t("dialogs.saveKey")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showQuotaDialog && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-md">
          <div className="w-full max-w-lg rounded-2xl border border-red-400/35 bg-zinc-950/95 p-5 shadow-2xl">
            <h3 className="text-lg font-semibold text-white">
              {t("dialogs.quotaTitle")}
            </h3>
            <p className="mt-2 text-sm text-zinc-300">
              {t("dialogs.quotaDescription")}
            </p>
            {quotaErrorText ? (
              <p className="mt-3 rounded-lg border border-red-400/25 bg-red-950/35 px-3 py-2 text-xs text-red-200">
                {quotaErrorText}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <a
                href={AI_WEBSITE_KEY_SITE}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-lg border border-glow-cyan/50 bg-glow-cyan/10 px-3 py-2 text-xs font-semibold text-glow-cyan transition hover:bg-glow-cyan/20"
              >
                {t("dialogs.quotaRecharge")}
              </a>
              <button
                type="button"
                onClick={() => setShowQuotaDialog(false)}
                className="rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-white/5"
              >
                {t("dialogs.close")}
              </button>
            </div>
          </div>
        </div>
      )}

      {vercelDeployCard && (
        <DraggableDeployCard
          card={vercelDeployCard}
          onClose={() => setVercelDeployCard(null)}
        />
      )}

      {zipNotice && (
        <div className="pointer-events-none fixed right-5 top-[192px] z-[220]">
          <div
            className={`flex min-w-[260px] max-w-[320px] items-center gap-3 rounded-xl border px-3 py-2.5 text-sm shadow-xl backdrop-blur-md ${
              zipNotice.status === "error"
                ? "border-red-400/40 bg-red-950/85 text-red-100"
                : zipNotice.status === "ready"
                  ? "border-emerald-400/40 bg-emerald-950/85 text-emerald-100"
                  : "border-glow-cyan/35 bg-zinc-900/90 text-zinc-100"
            }`}
          >
            <div className="mt-0.5">
              {zipNotice.status === "preparing" ? (
                <span className="inline-block h-4 w-4 rounded-full border-2 border-glow-cyan/80 border-t-transparent animate-spin" />
              ) : zipNotice.status === "ready" ? (
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-300 shadow-[0_0_10px_rgba(52,211,153,0.8)]" />
              ) : (
                <span className="inline-block h-2.5 w-2.5 rounded-full bg-red-300 shadow-[0_0_10px_rgba(252,165,165,0.8)]" />
              )}
            </div>
            <p className="leading-snug">{zipNotice.message}</p>
          </div>
        </div>
      )}

      <DatabaseConnectionDialog
        open={databaseDialogOpen}
        onOpenChange={setDatabaseDialogOpen}
        value={conversationContext.databaseConnection ?? null}
        onSave={saveDatabaseConnection}
      />
      <GithubPushDialog
        open={githubPushDialogOpen}
        onOpenChange={setGithubPushDialogOpen}
        defaultRepoName={defaultGithubRepoName}
        onConfirmPush={executeGithubPush}
        pushing={integrationBusy === "github"}
        result={githubPushResult}
        onClearResult={() => setGithubPushResult(null)}
      />
      <VercelDeployDialog
        open={vercelDeployDialogOpen}
        onOpenChange={(open) => setVercelDeployDialogOpen(open)}
        projectName={conversationContext.currentProject || 'ai-website-app'}
        existingDomainUrl={currentProjectVercelInfo?.domainUrl}
        existingAppUuid={currentProjectVercelInfo?.appUuid}
        projectId={currentSessionProjectId}
        onConfirmDeploy={(domain) => executeVercelDeploy(domain)}
        deploying={integrationBusy === 'vercel'}
        result={vercelDeployResult}
        onClearResult={() => setVercelDeployResult(null)}
      />
      <ProjectNameDialog
        open={projectNameDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            cancelProjectNameAndPendingAction();
            return;
          }
          setProjectNameDialogOpen(true);
        }}
        title={currentSessionProjectId ? t('dialogs.projectNameUpdateTitle') : t('dialogs.projectNameTitle')}
        description={
          currentSessionProjectId
            ? t('dialogs.projectNameUpdateDescription')
            : t('dialogs.projectNameDescription')
        }
        confirmButtonLabel={currentSessionProjectId ? t('dialogs.projectNameUpdateConfirm') : t('dialogs.projectNameConfirm')}
        suggestedName={
          projectNameSuggestion || suggestProjectName()
        }
        suggestedSiteTitle={siteTitleSuggestion || projectNameSuggestion || suggestProjectName()}
        confirming={projectNameConfirming}
        onConfirm={(name, siteTitle) => void confirmProjectNameAndContinue(name, siteTitle)}
      />
      <ProjectNameDialog
        open={renameProjectDialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setRenameProjectDialogOpen(false);
            setRenameProjectTarget(null);
            return;
          }
          setRenameProjectDialogOpen(true);
        }}
        title={t("dialogs.renameTitle")}
        description={t("dialogs.renameDescription")}
        suggestedName={
          (renameProjectTarget?.projectName || t("dialogs.untitledProject")).trim() ||
          t("dialogs.untitledProject")
        }
        confirmButtonLabel={t("dialogs.renameConfirm")}
        confirmingButtonLabel={t("dialogs.renameConfirming")}
        onConfirm={(name) => void submitProjectRename(name)}
      />
    </>
  );
}

export default memo(GenerationDialogOverlays);
