'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as monaco from 'monaco-editor';
import MonacoEditor, { loader, type BeforeMount, type OnMount } from '@monaco-editor/react';
import { AlertTriangle, Check, Loader2 } from 'lucide-react';
import { getSandboxFile, writeSandboxFile } from '@/lib/api/client';
import {
  languageForPath,
  registerPendingSave,
  resolvePendingSave,
  takePendingSave,
} from '@/components/generation/codeEditorUtils';
import { cn } from '@/utils/cn';
// Side effect: configures MonacoEnvironment.getWorker so Monaco language
// services run in web workers instead of on the main thread. Must land
// before the editor mounts.
import '@/components/generation/monacoEnvironment';

// Self-contained bundle: use the locally installed monaco-editor package
// instead of the default CDN loader.
loader.config({ monaco });

const AUTOSAVE_DELAY_MS = 800;

type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

export interface CodeEditorProps {
  sandboxId: string;
  filePath: string;
  /** Content used when the single-file fetch fails, so the editor still opens. */
  fallbackContent?: string;
  readOnly?: boolean;
}

export default function CodeEditor({ sandboxId, filePath, fallbackContent, readOnly = false }: CodeEditorProps) {
  // Loaded content is keyed by path so we only render the editor once the
  // model for the *current* file is available.
  const [loaded, setLoaded] = useState<{ path: string; content: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');

  // Pending unsaved edits, tagged with the path they belong to.
  const pendingRef = useRef<{ path: string; value: string } | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const performSave = useCallback(
    async (path: string, value: string) => {
      setSaveStatus('saving');
      const res = await writeSandboxFile(sandboxId, path, value);
      const ok = res.ok && res.data.success !== false;
      if (ok) resolvePendingSave(path, value);
      setSaveStatus(ok ? 'saved' : 'error');
    },
    [sandboxId]
  );

  /** Save any pending edits immediately (fire-and-forget). */
  const flushSave = useCallback(() => {
    clearSaveTimer();
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    // Go through the registry so a rename/delete cancel actually prevents
    // this write.
    const save = takePendingSave(pending.path);
    if (!save) return;
    void performSave(save.path, save.content);
  }, [clearSaveTimer, performSave]);

  // The Monaco keybinding command is registered once per mount, so it calls
  // the latest flushSave through a ref (updated in an effect, never during
  // render).
  const flushSaveRef = useRef(flushSave);
  useEffect(() => {
    flushSaveRef.current = flushSave;
  }, [flushSave]);

  // Load file content from the sandbox whenever the selected file changes.
  // Any unsaved edits to the previous file are flushed first (autosave on
  // file/tab switch), then the editor remounts keyed by path.
  useEffect(() => {
    let cancelled = false;
    getSandboxFile(sandboxId, filePath)
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setLoaded({ path: filePath, content: res.data.content });
          setLoadError(null);
        } else {
          setLoaded({ path: filePath, content: fallbackContent ?? '' });
          setLoadError(res.error || `Failed to load file (${res.status})`);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoaded({ path: filePath, content: fallbackContent ?? '' });
        setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      // Autosave pending edits when switching files or unmounting.
      flushSaveRef.current();
    };
    // fallbackContent is a display fallback only; changes to it must not
    // retrigger the fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sandboxId, filePath]);

  const handleBeforeMount: BeforeMount = useCallback((m) => {
    const compilerOptions = {
      jsx: m.languages.typescript.JsxEmit.React,
      esModuleInterop: true,
      allowNonTsExtensions: true,
      allowJs: true,
    };
    m.languages.typescript.typescriptDefaults.setCompilerOptions(compilerOptions);
    m.languages.typescript.javascriptDefaults.setCompilerOptions(compilerOptions);
    // Sandboxed apps don't have their node_modules visible to the editor.
    m.languages.typescript.typescriptDefaults.setDiagnosticsOptions({ diagnosticCodesToIgnore: [2792] });
    m.languages.typescript.javascriptDefaults.setDiagnosticsOptions({ diagnosticCodesToIgnore: [2792] });
  }, []);

  const handleMount: OnMount = useCallback((editor, m) => {
    editor.addCommand(m.KeyMod.CtrlCmd | m.KeyCode.KeyS, () => {
      flushSaveRef.current();
    });
  }, []);

  const handleChange = useCallback(
    (value: string | undefined) => {
      if (readOnly) return;
      const content = value ?? '';
      pendingRef.current = { path: filePath, value: content };
      registerPendingSave({ sandboxId, path: filePath, content });
      setSaveStatus('dirty');
      clearSaveTimer();
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        flushSaveRef.current();
      }, AUTOSAVE_DELAY_MS);
    },
    [readOnly, filePath, sandboxId, clearSaveTimer]
  );

  const language = languageForPath(filePath);

  return (
    <div className="relative h-full min-h-0 w-full">
      {loaded && loaded.path === filePath ? (
        <MonacoEditor
          key={filePath}
          path={filePath}
          language={language}
          defaultValue={loaded.content}
          theme="vs-dark"
          beforeMount={handleBeforeMount}
          onMount={handleMount}
          onChange={handleChange}
          height="100%"
          width="100%"
          options={{
            readOnly,
            minimap: { enabled: false },
            fontSize: 12.5,
            lineHeight: 1.6,
            automaticLayout: true,
            scrollBeyondLastLine: false,
            wordWrap: 'off',
            tabSize: 2,
            padding: { top: 12, bottom: 12 },
            scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
          }}
          loading={
            <div className="flex h-full items-center justify-center">
              <div className="h-6 w-6 animate-spin rounded-full border-2 border-glow-cyan/30 border-t-glow-cyan" />
            </div>
          }
        />
      ) : (
        <div className="flex h-full items-center justify-center">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-glow-cyan/30 border-t-glow-cyan" />
        </div>
      )}

      {/* Save status indicator */}
      {!readOnly && (saveStatus !== 'idle' || loadError) && (
        <div
          className={cn(
            'absolute right-3 top-2 z-10 inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium backdrop-blur-md',
            saveStatus === 'error' || loadError
              ? 'border-red-500/20 bg-red-500/10 text-red-400'
              : saveStatus === 'saving'
                ? 'border-glow-cyan/15 bg-glow-cyan/5 text-glow-cyan'
                : saveStatus === 'saved'
                  ? 'border-emerald-500/10 bg-emerald-500/5 text-emerald-400/80'
                  : 'border-white/[0.06] bg-zinc-950/80 text-zinc-400'
          )}
          title={loadError ?? (saveStatus === 'error' ? 'Save failed — edits are still in the editor' : undefined)}
        >
          {saveStatus === 'saving' ? (
            <>
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              Saving…
            </>
          ) : saveStatus === 'saved' ? (
            <>
              <Check className="h-2.5 w-2.5" />
              Saved
            </>
          ) : saveStatus === 'error' ? (
            <>
              <AlertTriangle className="h-2.5 w-2.5" />
              Save failed
            </>
          ) : loadError ? (
            <>
              <AlertTriangle className="h-2.5 w-2.5" />
              Load failed
            </>
          ) : (
            <>
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              Unsaved
            </>
          )}
        </div>
      )}
    </div>
  );
}
