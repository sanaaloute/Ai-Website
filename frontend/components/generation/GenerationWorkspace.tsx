'use client';

import { useEffect, useState, useCallback, useRef, useMemo, memo } from 'react';
import dynamic from 'next/dynamic';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import { GenerationCognitionLoader, GenerationOrb, GenerationThinkingStrip } from '@/components/builder/GenerationCognitionLoader';
import { GenerationFileExplorer } from '@/components/generation/GenerationFileExplorer';
import { isBinaryFilePath, MAX_EDITABLE_FILE_BYTES } from '@/components/generation/codeEditorUtils';

// Monaco is heavy and client-only; load it on demand when a file is opened.
const CodeEditor = dynamic(() => import('@/components/generation/CodeEditor'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-glow-cyan/30 border-t-glow-cyan" />
    </div>
  ),
});
import { GenerationPreviewPanel } from '@/components/generation/GenerationPreviewPanel';
import type { CodeApplicationState, GenerationProgress } from '@/hooks/useGenerationProgress';
import { useSandboxStore } from '@/stores/sandboxStore';
import { useWorkspaceFilesStore } from '@/stores/workspaceFilesStore';
import { cn } from '@/utils/cn';
import { X, FileCode2 } from 'lucide-react';

export interface GenerationWorkspaceProps {
  generationProgress: GenerationProgress;
  codeApplicationState: CodeApplicationState;
  codeDisplayRef: React.RefObject<HTMLDivElement>;
  iframeRef: React.RefObject<HTMLIFrameElement>;
  handlePreviewIframeLoad: () => void;
  reloadPreview: () => void;
  handleCopyPreviewError: () => void;
  handleFixPreviewError: () => void;
  handleFixPreviewHealthIssue: () => void;
  renameSandboxFile?: (oldPath: string, newName: string) => Promise<void> | void;
  deleteSandboxFile?: (path: string) => Promise<void> | void;
}

const MIN_EXPLORER_WIDTH = 160;
const MAX_EXPLORER_WIDTH = 600;
const DEFAULT_EXPLORER_WIDTH = 220;

function GenerationWorkspace({
  generationProgress,
  codeApplicationState,
  codeDisplayRef,
  iframeRef,
  handlePreviewIframeLoad,
  reloadPreview,
  handleCopyPreviewError,
  handleFixPreviewError,
  handleFixPreviewHealthIssue,
  renameSandboxFile,
  deleteSandboxFile,
}: GenerationWorkspaceProps) {
  const activeTab = useWorkspaceFilesStore((s) => s.activeTab);
  const expandedFolders = useWorkspaceFilesStore((s) => s.expandedFolders);
  const setExpandedFolders = useWorkspaceFilesStore((s) => s.setExpandedFolders);
  const selectedFile = useWorkspaceFilesStore((s) => s.selectedFile);
  const setSelectedFile = useWorkspaceFilesStore((s) => s.setSelectedFile);
  const toggleFolder = useWorkspaceFilesStore((s) => s.toggleFolder);
  const handleFileClick = useWorkspaceFilesStore((s) => s.handleFileClick);
  const sandboxData = useSandboxStore((s) => s.sandboxData);
  const generationEstimatedPercent = generationProgress.estimatedPercent;

  const loaderTitle = useMemo(() => {
    const s = (generationProgress.status || '').toLowerCase();
    if (s.includes('analyz')) return 'AI is analyzing your request';
    if (s.includes('design') || s.includes('select') || s.includes('template') || s.includes('component')) return 'AI is designing your website';
    if (s.includes('database') || s.includes('pocketbase')) return 'AI is preparing the database';
    if (s.includes('plan') || s.includes('validat')) return 'AI is planning your app';
    if (s.includes('writing') || s.includes('execut') || s.includes('implement') || s.includes('check')) return 'AI is writing your code';
    if (s.includes('review') || s.includes('verif') || s.includes('audit') || s.includes('test')) return 'AI is reviewing code';
    if (s.includes('debug') || s.includes('fix')) return 'AI is fixing issues';
    if (s.includes('building') || s.includes('finaliz') || s.includes('install') || s.includes('preview')) return 'AI is building the preview';
    return 'AI is working on your request';
  }, [generationProgress.status]);

  const { loaderSteps, loaderActiveStep } = useMemo(() => {
    if (generationProgress.todoList && generationProgress.todoList.length > 0) {
      const steps = generationProgress.todoList.map((t, i) => ({
        label: t.label,
        key: String(i),
      }));
      const firstIncomplete = generationProgress.todoList.findIndex((t) => !t.done);
      const activeStep = firstIncomplete >= 0 ? firstIncomplete : steps.length;
      return { loaderSteps: steps, loaderActiveStep: activeStep };
    }
    return {
      loaderSteps: [
        { label: 'Parse request', key: 'parse' },
        { label: 'Plan structure', key: 'plan' },
        { label: 'Generate code', key: 'generate' },
      ],
      loaderActiveStep: generationProgress.isGenerating ? 2 : generationProgress.status ? 1 : 0,
    };
  }, [generationProgress.todoList, generationProgress.isGenerating, generationProgress.status]);

  const [explorerWidth, setExplorerWidth] = useState(DEFAULT_EXPLORER_WIDTH);
  const isDraggingRef = useRef(false);
  const dragStartXRef = useRef(0);
  const dragStartWidthRef = useRef(DEFAULT_EXPLORER_WIDTH);
  const autoScrollEnabledRef = useRef(true);
  const streamedFilePathRef = useRef<string | null>(null);


  useEffect(() => {
    if (generationProgress.isGenerating && generationProgress.currentFile) {
      const path = generationProgress.currentFile.path;
      setSelectedFile(path);

      // Expand only the root and the top-level folder (e.g. `src`) so the
      // current file's area is visible. Deeper subfolders stay collapsed —
      // the user can expand them manually.
      const parts = path.split('/');
      const foldersToExpand = new Set(expandedFolders);
      let changed = false;
      if (!foldersToExpand.has('root')) {
        foldersToExpand.add('root');
        changed = true;
      }
      if (parts.length > 1 && !foldersToExpand.has(parts[0])) {
        foldersToExpand.add(parts[0]);
        changed = true;
      }
      if (changed) {
        setExpandedFolders(foldersToExpand);
      }
    }
    if (!generationProgress.isGenerating && !generationProgress.isStreaming) {
      setSelectedFile(null);
    }
  }, [
    generationProgress.currentFile,
    generationProgress.isGenerating,
    generationProgress.isStreaming,
    setSelectedFile,
    expandedFolders,
    setExpandedFolders,
  ]);

  const handleCodeScroll = useCallback(() => {
    const el = codeDisplayRef.current;
    if (!el) return;
    const threshold = 80;
    autoScrollEnabledRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
  }, [codeDisplayRef]);

  useEffect(() => {
    const currentPath = generationProgress.currentFile?.path;
    if (currentPath && currentPath !== streamedFilePathRef.current) {
      streamedFilePathRef.current = currentPath;
      autoScrollEnabledRef.current = true;
    }

    if (!generationProgress.isStreaming || !generationProgress.currentFile) return;

    const el = codeDisplayRef.current;
    if (!el || !autoScrollEnabledRef.current) return;

    el.scrollTop = el.scrollHeight;
  }, [
    generationProgress.currentFile,
    generationProgress.isStreaming,
    codeDisplayRef,
  ]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    isDraggingRef.current = true;
    dragStartXRef.current = e.clientX;
    dragStartWidthRef.current = explorerWidth;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    // Prevent text selection / focus issues
    e.preventDefault();
  }, [explorerWidth]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDraggingRef.current) return;
      const delta = e.clientX - dragStartXRef.current;
      const newWidth = Math.max(
        MIN_EXPLORER_WIDTH,
        Math.min(MAX_EXPLORER_WIDTH, dragStartWidthRef.current + delta)
      );
      setExplorerWidth(newWidth);
    };

    const handleMouseUp = () => {
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  // The selected file opens in the Monaco code editor unless it is actively
  // streaming, binary, or oversized — those keep the read-only view.
  const selectedFileEntry = selectedFile
    ? generationProgress.files.find((f) => f.path === selectedFile)
    : undefined;
  const selectedFileContent =
    generationProgress.currentFile?.path === selectedFile
      ? generationProgress.currentFile.content
      : selectedFileEntry?.content ?? '';
  const isStreamingSelectedFile =
    generationProgress.isStreaming && generationProgress.currentFile?.path === selectedFile;
  const canEditSelectedFile =
    !!selectedFile &&
    !!sandboxData?.sandboxId &&
    !isStreamingSelectedFile &&
    !isBinaryFilePath(selectedFile) &&
    !selectedFileContent.includes('\u0000') &&
    selectedFileContent.length <= MAX_EDITABLE_FILE_BYTES;

  if (activeTab === 'generation') {
    return (
      <div className="absolute inset-0 flex overflow-hidden">
        {/* File Explorer */}
        {!generationProgress.isEdit && (
          <>
            <GenerationFileExplorer
              files={generationProgress.files}
              expandedFolders={expandedFolders}
              selectedFile={selectedFile}
              onToggleFolder={toggleFolder}
              onSelectFile={handleFileClick}
              width={explorerWidth}
              onRenameFile={renameSandboxFile}
              onDeleteFile={deleteSandboxFile}
            />
            {/* Draggable Resizer */}
            <div
              onMouseDown={handleMouseDown}
              className="w-2 flex-shrink-0 cursor-col-resize bg-transparent hover:bg-white/[0.08] active:bg-white/[0.15] transition-colors relative z-10 -ml-1"
              style={{ cursor: 'col-resize' }}
            />
          </>
        )}

        {/* Code Content */}
        <div className="flex-1 flex flex-col overflow-hidden bg-zinc-950/30">
          {/* Thinking strip */}
          {generationProgress.isGenerating && (generationProgress.isThinking || generationProgress.thinkingText) && (
            <GenerationThinkingStrip
              isThinking={generationProgress.isThinking}
              thinkingDuration={generationProgress.thinkingDuration}
              thinkingText={generationProgress.thinkingText}
            />
          )}

          {/* Live Code Display */}
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden p-3 sm:p-4">
            <div className="flex-1 overflow-y-auto min-h-0 scrollbar-hide" ref={codeDisplayRef} onScroll={handleCodeScroll}>
              {/* Active file takes priority so each file opens as it is written. */}
              {selectedFile ? (
                <div className={cn(
                  'animate-in fade-in slide-in-from-top-2 duration-300',
                  canEditSelectedFile && 'flex h-full min-h-0 flex-col'
                )}>
                  <div className={cn(
                    'overflow-clip rounded-xl border border-white/[0.06] bg-black/40',
                    canEditSelectedFile && 'flex flex-1 min-h-0 flex-col'
                  )}>
                    {/* File header */}
                    <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.06] bg-zinc-950/90 px-3 py-2 backdrop-blur-md">
                      <div className="flex items-center gap-2 min-w-0">
                        {generationProgress.currentFile?.path === selectedFile ? (
                          <GenerationOrb size="xs" className="shrink-0" />
                        ) : (
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                        )}
                        <span className="font-mono text-xs text-zinc-300 truncate">{selectedFile}</span>
                        {generationProgress.currentFile?.path === selectedFile && (
                          <span className="text-[10px] text-glow-cyan animate-pulse shrink-0 font-medium">● streaming</span>
                        )}
                      </div>
                      <button
                        onClick={() => setSelectedFile(null)}
                        className="rounded p-1 text-zinc-500 transition hover:bg-white/[0.06] hover:text-zinc-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {/* Code */}
                    {canEditSelectedFile ? (
                      <div className="flex-1 min-h-0 bg-black/30">
                        <CodeEditor
                          sandboxId={sandboxData?.sandboxId ?? ''}
                          filePath={selectedFile}
                          fallbackContent={selectedFileContent}
                        />
                      </div>
                    ) : (
                    <div className="bg-black/30">
                      {(() => {
                        const streamingThisFile =
                          generationProgress.isStreaming &&
                          generationProgress.currentFile?.path === selectedFile;
                        const content = (() => {
                          if (generationProgress.currentFile && generationProgress.currentFile.path === selectedFile) {
                            return generationProgress.currentFile.content;
                          }
                          const file = generationProgress.files.find(f => f.path === selectedFile);
                          return file?.content || '// File content will appear here';
                        })();

                        // During active streaming, use a lightweight <pre> instead
                        // of SyntaxHighlighter so the browser stays responsive while
                        // hundreds of token updates arrive.
                        if (streamingThisFile) {
                          return (
                            <pre className="m-0 whitespace-pre p-3 font-mono text-[0.8125rem] leading-relaxed text-zinc-200">
                              {content}
                              <span className="ml-1 inline-block h-3 w-2 animate-pulse rounded-sm bg-glow-cyan/80" />
                            </pre>
                          );
                        }

                        return (
                          <>
                            <SyntaxHighlighter
                              language={(() => {
                                const ext = selectedFile.split('.').pop()?.toLowerCase();
                                if (ext === 'css') return 'css';
                                if (ext === 'json') return 'json';
                                if (ext === 'html') return 'html';
                                return 'jsx';
                              })()}
                              style={vscDarkPlus}
                              customStyle={{
                                margin: 0,
                                padding: '0.75rem 1rem',
                                fontSize: '0.8125rem',
                                background: 'transparent',
                                lineHeight: 1.6,
                              }}
                              showLineNumbers={true}
                            >
                              {content}
                            </SyntaxHighlighter>
                            {generationProgress.currentFile?.path === selectedFile && (
                              <span className="ml-4 mb-3 inline-block h-3 w-2 animate-pulse rounded-sm bg-glow-cyan/80" />
                            )}
                          </>
                        );
                      })()}
                    </div>
                    )}
                  </div>
                </div>
              ) : generationProgress.isThinking || (generationProgress.isGenerating && !generationProgress.currentFile) ? (
                <GenerationCognitionLoader
                  title={loaderTitle}
                  subtitle={generationProgress.status || 'Mapping structure, dependencies, and UI intent…'}
                  progress={generationEstimatedPercent}
                  autoProgress
                  taskId={`analysis:${generationProgress.status || "mapping"}`}
                  steps={loaderSteps}
                  activeStep={loaderActiveStep}
                />
              ) : generationProgress.currentFile ? (
                <div className="overflow-clip rounded-xl border border-white/[0.06] bg-black/40">
                  <div className="sticky top-0 z-10 flex items-center justify-between border-b border-white/[0.06] bg-zinc-950/90 px-3 py-2 backdrop-blur-md">
                    <div className="flex min-w-0 items-center gap-2">
                      <GenerationOrb size="xs" className="shrink-0" />
                      <span className="truncate font-mono text-xs text-zinc-300">{generationProgress.currentFile.path}</span>
                      <span className={cn(
                        'shrink-0 rounded px-1.5 py-px text-[10px] font-medium',
                        generationProgress.currentFile.type === 'css' ? 'bg-blue-500/15 text-blue-400 border border-blue-500/20' :
                        generationProgress.currentFile.type === 'javascript' ? 'bg-amber-500/15 text-amber-400 border border-amber-500/20' :
                        generationProgress.currentFile.type === 'json' ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20' :
                        'bg-zinc-500/15 text-zinc-400 border border-zinc-500/20'
                      )}>
                        {generationProgress.currentFile.type === 'javascript' ? 'JSX' : generationProgress.currentFile.type.toUpperCase()}
                      </span>
                    </div>
                  </div>
                  <div className="bg-black/30">
                    {generationProgress.isStreaming ? (
                      <pre className="m-0 whitespace-pre p-3 font-mono text-[0.75rem] leading-relaxed text-zinc-200">
                        {generationProgress.currentFile.content}
                        <span className="ml-1 inline-block h-3 w-2 animate-pulse rounded-sm bg-glow-cyan/80" />
                      </pre>
                    ) : (
                      <>
                        <SyntaxHighlighter
                          language={
                            generationProgress.currentFile.type === 'css' ? 'css' :
                            generationProgress.currentFile.type === 'json' ? 'json' :
                            generationProgress.currentFile.type === 'html' ? 'html' :
                            'jsx'
                          }
                          style={vscDarkPlus}
                          customStyle={{
                            margin: 0,
                            padding: '0.75rem 1rem',
                            fontSize: '0.75rem',
                            background: 'transparent',
                            lineHeight: 1.6,
                          }}
                          showLineNumbers={true}
                        >
                          {generationProgress.currentFile.content}
                        </SyntaxHighlighter>
                        <span className="ml-4 mb-3 inline-block h-3 w-2 animate-pulse rounded-sm bg-glow-cyan/80" />
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 py-16 text-center">
                  <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-white/[0.06] bg-white/[0.02]">
                    <FileCode2 className="h-4 w-4 text-zinc-600" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-zinc-400">
                      {generationProgress.files.length > 0
                        ? `${generationProgress.files.length} files generated`
                        : 'No files yet'}
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-600">
                      {generationProgress.files.length > 0
                        ? 'Select a file from the explorer to view its contents'
                        : 'Start chatting to generate code'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Component progress */}
          {generationProgress.components.length > 0 && (
            <div className="px-4 pb-3">
              <div className="h-1 overflow-hidden rounded-full bg-white/[0.04]">
                <div
                  className="h-full bg-gradient-to-r from-glow-purple via-glow-cyan to-glow-purple transition-all duration-500"
                  style={{
                    width: `${(generationProgress.currentComponent / Math.max(generationProgress.components.length, 1)) * 100}%`,
                  }}
                />
              </div>
              <p className="mt-1 text-xs text-zinc-600">
                Component {generationProgress.currentComponent + 1} of {generationProgress.components.length}
              </p>
            </div>
          )}
        </div>

        {/* Hidden iframe for health pings */}
        {sandboxData?.url ? (
          <iframe
            ref={iframeRef}
            src={sandboxData.url}
            className="pointer-events-none absolute -left-[9999px] top-0 h-px w-px opacity-0"
            title="AI-Website sandbox preview background"
            allow="clipboard-write"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            onLoad={handlePreviewIframeLoad}
            aria-hidden
          />
        ) : null}
      </div>
    );
  } else if (activeTab === 'preview') {
    return (
      <GenerationPreviewPanel
        iframeRef={iframeRef}
        onPreviewIframeLoad={handlePreviewIframeLoad}
        generationProgress={generationProgress}
        codeApplicationState={codeApplicationState}
        handleCopyPreviewError={handleCopyPreviewError}
        handleFixPreviewError={handleFixPreviewError}
        handleFixPreviewHealthIssue={handleFixPreviewHealthIssue}
        reloadPreview={reloadPreview}
      />
    );
  }
  return null;
}

export const GenerationWorkspaceMemo = memo(GenerationWorkspace);
export { GenerationWorkspaceMemo as GenerationWorkspace };
