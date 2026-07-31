import { useWorkspaceFilesStore } from '@/stores/workspaceFilesStore';

/**
 * Thin adapter over the workspace files zustand store. The store holds the
 * state (including the tab auto-switch and folder auto-expand behaviors, which
 * now apply atomically inside setSandboxFiles instead of post-render effects);
 * this hook preserves the original return shape for the composition root.
 */
export function useWorkspaceFiles() {
  return useWorkspaceFilesStore();
}
