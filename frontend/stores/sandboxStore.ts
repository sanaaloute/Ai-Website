import { create } from 'zustand';
import type { SandboxData } from '@/hooks/useWorkspaceSandbox';
import { resolveUpdater, type StateUpdater } from './storeUtils';

interface SandboxStoreState {
  sandboxData: SandboxData | null;
  previewError: string | null;
  previewHealthIssue: string | null;
  visualSelectMode: boolean;
  screenshotError: string | null;
  isScreenshotLoaded: boolean;
  isLandingBoot: boolean;

  setSandboxData: (value: StateUpdater<SandboxData | null>) => void;
  setPreviewError: (value: StateUpdater<string | null>) => void;
  setPreviewHealthIssue: (value: StateUpdater<string | null>) => void;
  setVisualSelectMode: (value: StateUpdater<boolean>) => void;
  setScreenshotError: (value: StateUpdater<string | null>) => void;
  setIsScreenshotLoaded: (value: StateUpdater<boolean>) => void;
  setIsLandingBoot: (value: StateUpdater<boolean>) => void;
}

function createInitialState() {
  return {
    sandboxData: null as SandboxData | null,
    previewError: null as string | null,
    previewHealthIssue: null as string | null,
    visualSelectMode: false,
    screenshotError: null as string | null,
    isScreenshotLoaded: false,
    isLandingBoot: false,
  };
}

export const useSandboxStore = create<SandboxStoreState>((set) => ({
  ...createInitialState(),

  setSandboxData: (value) => set((s) => ({ sandboxData: resolveUpdater(s.sandboxData, value) })),
  setPreviewError: (value) => set((s) => ({ previewError: resolveUpdater(s.previewError, value) })),
  setPreviewHealthIssue: (value) => set((s) => ({ previewHealthIssue: resolveUpdater(s.previewHealthIssue, value) })),
  setVisualSelectMode: (value) => set((s) => ({ visualSelectMode: resolveUpdater(s.visualSelectMode, value) })),
  setScreenshotError: (value) => set((s) => ({ screenshotError: resolveUpdater(s.screenshotError, value) })),
  setIsScreenshotLoaded: (value) => set((s) => ({ isScreenshotLoaded: resolveUpdater(s.isScreenshotLoaded, value) })),
  setIsLandingBoot: (value) => set((s) => ({ isLandingBoot: resolveUpdater(s.isLandingBoot, value) })),
}));

/**
 * Restores the initial state. Called when the generation page unmounts so a
 * client-side navigation back starts fresh, like freshly-mounted useState.
 */
export function resetSandboxStore(): void {
  useSandboxStore.setState(createInitialState());
}
