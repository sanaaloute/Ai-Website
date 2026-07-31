import { useRef, useEffect } from 'react';
import { useSandboxStore } from '@/stores/sandboxStore';
import { setCurrentSandboxId } from '@/lib/sandbox/sandboxClientSession';

export interface SandboxData {
  sandboxId: string;
  url: string;
  createdAt?: string;
  endAt?: string;
  [key: string]: unknown;
}

/**
 * Thin adapter over the sandbox zustand store. The store holds the plain
 * state so workspace components can subscribe directly; refs and the
 * ref-syncing sandboxData setter stay in this per-page hook.
 */
export function useWorkspaceSandbox() {
  const state = useSandboxStore();
  const { sandboxData, setSandboxData } = state;

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const latestSandboxDataRef = useRef<SandboxData | null>(null);
  const sandboxDataRef = useRef<SandboxData | null>(null);
  const checkSandboxStatusRef = useRef<() => Promise<void>>(async () => {});
  const sandboxCreationRef = useRef<boolean>(false);
  // Preview health tracking refs
  const latestPreviewErrorRef = useRef<string | null>(null);
  const lastPreviewReadyAtRef = useRef<number>(0);
  const lastPreviewIframeLoadAtRef = useRef<number>(0);
  const lastPreviewErrorTextRef = useRef<string>('');
  const lastPreviewErrorAtRef = useRef<number>(0);

  // Keep refs in sync with state so async callbacks see the latest data.
  useEffect(() => {
    latestSandboxDataRef.current = sandboxData;
    sandboxDataRef.current = sandboxData;
  }, [sandboxData]);

  // Wrapped setter that also updates the ref synchronously to eliminate races
  // with callers that read the ref immediately after setting state.
  const setSandboxDataSync = (data: SandboxData | null) => {
    sandboxDataRef.current = data;
    latestSandboxDataRef.current = data;
    setSandboxData(data);
    setCurrentSandboxId(data?.sandboxId ?? null);
  };

  return {
    // State
    sandboxData,
    setSandboxData: setSandboxDataSync,
    previewError: state.previewError,
    setPreviewError: state.setPreviewError,
    previewHealthIssue: state.previewHealthIssue,
    setPreviewHealthIssue: state.setPreviewHealthIssue,
    visualSelectMode: state.visualSelectMode,
    setVisualSelectMode: state.setVisualSelectMode,
    screenshotError: state.screenshotError,
    setScreenshotError: state.setScreenshotError,
    isScreenshotLoaded: state.isScreenshotLoaded,
    setIsScreenshotLoaded: state.setIsScreenshotLoaded,
    isLandingBoot: state.isLandingBoot,
    setIsLandingBoot: state.setIsLandingBoot,
    // Refs
    iframeRef,
    latestSandboxDataRef,
    sandboxDataRef,
    checkSandboxStatusRef,
    // Preview health refs
    latestPreviewErrorRef,
    lastPreviewReadyAtRef,
    lastPreviewIframeLoadAtRef,
    lastPreviewErrorTextRef,
    lastPreviewErrorAtRef,
    sandboxCreationRef,
  };
}
