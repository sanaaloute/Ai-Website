'use client';

import React, { memo, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { motion } from 'framer-motion';
import { MousePointerClick, Code2, Eye, RefreshCw, ExternalLink, Clock } from 'lucide-react';
import { cn } from '@/utils/cn';
import type { CodeApplicationState, GenerationProgress } from '@/hooks/useGenerationProgress';
import { useSandboxStore } from '@/stores/sandboxStore';
import { useWorkspaceFilesStore } from '@/stores/workspaceFilesStore';

const GenerationWorkspace = dynamic(
  () =>
    import('@/components/generation/GenerationWorkspace').then(
      (mod) => mod.GenerationWorkspace
    ),
  {
    loading: () => (
      <div className="flex h-full items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-glow-cyan/30 border-t-glow-cyan" />
      </div>
    ),
    ssr: false,
  }
);

export interface GenerationRightPanelProps {
  generationProgress: GenerationProgress;
  codeApplicationState: CodeApplicationState;
  codeDisplayRef: React.RefObject<HTMLDivElement>;
  iframeRef: React.RefObject<HTMLIFrameElement>;
  reloadPreview: () => void;
  handlePreviewIframeLoad: () => void;
  handleCopyPreviewError: () => void;
  handleFixPreviewError: () => void;
  handleFixPreviewHealthIssue: () => void;
  renameSandboxFile?: (oldPath: string, newName: string) => Promise<void> | void;
  deleteSandboxFile?: (path: string) => Promise<void> | void;
}

function formatElapsed(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Elapsed-time counter shown while a generation is running. Resets whenever
 * generation stops and starts again.
 */
function GenerationTimer({ isGenerating }: { isGenerating: boolean }) {
  const t = useTranslations('generation');
  const [startMs, setStartMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Start/stop the clock when generation toggles. The timestamp can only be
  // captured after commit, so this stays in an effect by design.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!isGenerating) {
      setStartMs(null);
      return;
    }
    const now = Date.now();
    setStartMs(now);
    setNowMs(now);
    const intervalId = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(intervalId);
  }, [isGenerating]);
  /* eslint-enable react-hooks/set-state-in-effect */

  if (!isGenerating || startMs === null) return null;

  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startMs) / 1000));

  return (
    <div
      className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1 text-xs font-medium text-zinc-400"
      title={t('rightPanel.elapsedTitle')}
    >
      <Clock className="h-3 w-3 shrink-0 text-glow-cyan/70" />
      <span className="tabular-nums text-zinc-200">{formatElapsed(elapsedSeconds)}</span>
      <span className="hidden text-zinc-500 lg:inline">
        {t('rightPanel.fullProjectsHint')}
      </span>
    </div>
  );
}

function GenerationRightPanelComponent({
  generationProgress,
  codeApplicationState,
  codeDisplayRef,
  iframeRef,
  reloadPreview,
  handlePreviewIframeLoad,
  handleCopyPreviewError,
  handleFixPreviewError,
  handleFixPreviewHealthIssue,
  renameSandboxFile,
  deleteSandboxFile,
}: GenerationRightPanelProps) {
  const t = useTranslations('generation');
  const activeTab = useWorkspaceFilesStore((s) => s.activeTab);
  const setActiveTab = useWorkspaceFilesStore((s) => s.setActiveTab);
  const visualSelectMode = useSandboxStore((s) => s.visualSelectMode);
  const setVisualSelectMode = useSandboxStore((s) => s.setVisualSelectMode);
  const sandboxData = useSandboxStore((s) => s.sandboxData);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-black/40 px-3 py-2">
        <div className="flex items-center gap-3">
          {/* Tab switcher */}
          <div className="inline-flex rounded-lg border border-white/[0.06] bg-white/[0.02] p-0.5">
            <button
              data-testid="generation-tab-code"
              type="button"
              onClick={() => setActiveTab('generation')}
              className={cn(
                'relative flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all',
                activeTab === 'generation'
                  ? 'text-white'
                  : 'text-zinc-500 hover:text-zinc-300'
              )}
            >
              {activeTab === 'generation' && (
                <motion.div
                  layoutId="active-tab"
                  className="absolute inset-0 rounded-md bg-white/[0.08]"
                  transition={{ type: 'spring', duration: 0.4, bounce: 0.15 }}
                />
              )}
              <Code2 className="relative h-3.5 w-3.5" />
              <span className="relative">{t('rightPanel.codeTab')}</span>
            </button>
            <button
              data-testid="generation-tab-view"
              type="button"
              onClick={() => setActiveTab('preview')}
              className={cn(
                'relative flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all',
                activeTab === 'preview'
                  ? 'text-white'
                  : 'text-zinc-500 hover:text-zinc-300'
              )}
            >
              {activeTab === 'preview' && (
                <motion.div
                  layoutId="active-tab"
                  className="absolute inset-0 rounded-md bg-white/[0.08]"
                  transition={{ type: 'spring', duration: 0.4, bounce: 0.15 }}
                />
              )}
              <Eye className="relative h-3.5 w-3.5" />
              <span className="relative">{t('rightPanel.previewTab')}</span>
            </button>
          </div>

          {activeTab === 'generation' && !generationProgress.isEdit && generationProgress.files.length > 0 && (
            <span className="text-xs text-zinc-600">
              {t('rightPanel.fileCount', { count: generationProgress.files.length })}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {activeTab === 'generation' && generationProgress.isGenerating && (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-glow-cyan/15 bg-glow-cyan/5 px-2 py-1 text-xs font-medium text-glow-cyan">
              <div className="h-1.5 w-1.5 animate-pulse rounded-full bg-glow-cyan shadow-[0_0_6px_rgba(34,211,238,0.6)]" />
              {generationProgress.isEdit ? t('rightPanel.editing') : t('rightPanel.generating')}
            </div>
          )}

          <GenerationTimer isGenerating={generationProgress.isGenerating} />

          {activeTab === 'preview' && sandboxData?.url ? (
            <button
              type="button"
              onClick={() => setVisualSelectMode((v) => !v)}
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium transition',
                visualSelectMode
                  ? 'border-glow-cyan/20 bg-glow-cyan/10 text-glow-cyan'
                  : 'border-white/[0.06] bg-white/[0.02] text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
              )}
              title={visualSelectMode ? t('rightPanel.exitSelection') : t('rightPanel.selectEdit')}
            >
              <MousePointerClick className="h-3 w-3 shrink-0" />
              <span className="hidden sm:inline">{visualSelectMode ? t('rightPanel.selecting') : t('rightPanel.select')}</span>
            </button>
          ) : null}

          {activeTab === 'preview' && (
            <button
              type="button"
              data-testid="generation-reload-view-toolbar"
              onClick={() => void reloadPreview()}
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.06] bg-white/[0.02] px-2 py-1 text-xs font-medium text-zinc-400 transition hover:bg-white/[0.04] hover:text-zinc-200"
              title={t('rightPanel.reloadPreviewTitle')}
            >
              <RefreshCw className="h-3 w-3" />
              <span className="hidden sm:inline">{t('rightPanel.reload')}</span>
            </button>
          )}

          {sandboxData && (
            <div className="inline-flex items-center gap-1 rounded-md border border-emerald-500/10 bg-emerald-500/5 px-2 py-1 text-xs font-medium text-emerald-400/80">
              <div className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_4px_rgba(52,211,153,0.5)]" />
              {t('rightPanel.live')}
            </div>
          )}

          {sandboxData && (
            <a
              href={sandboxData.url}
              target="_blank"
              rel="noopener noreferrer"
              title={t('rightPanel.openInNewTab')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-md text-zinc-500 transition hover:bg-white/[0.04] hover:text-glow-cyan"
            >
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>

      <div className="relative flex-1 overflow-hidden">
        <GenerationWorkspace
          generationProgress={generationProgress}
          codeApplicationState={codeApplicationState}
          codeDisplayRef={codeDisplayRef}
          iframeRef={iframeRef}
          handlePreviewIframeLoad={handlePreviewIframeLoad}
          reloadPreview={reloadPreview}
          handleCopyPreviewError={handleCopyPreviewError}
          handleFixPreviewError={handleFixPreviewError}
          handleFixPreviewHealthIssue={handleFixPreviewHealthIssue}
          renameSandboxFile={renameSandboxFile}
          deleteSandboxFile={deleteSandboxFile}
        />
      </div>
    </div>
  );
}

export const GenerationRightPanel = memo(GenerationRightPanelComponent);
