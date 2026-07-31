import { useEffect } from 'react';
import { useWorkspaceUiStore } from '@/stores/workspaceUiStore';
import { CURRENT_SESSION_PROJECT_KEY } from '@/lib/generation/constants';

/**
 * Thin adapter over the workspace UI zustand store. The store holds the state
 * so workspace components can subscribe directly; this hook preserves the
 * original return shape for the composition root (useGenerationPage) and keeps
 * the sessionStorage persistence effect tied to the page lifecycle.
 */
export function useWorkspaceUI() {
  const state = useWorkspaceUiStore();
  const { currentSessionProjectId } = state;

  // Persist current session project ID to sessionStorage so it survives refresh
  useEffect(() => {
    try {
      if (currentSessionProjectId) {
        window.sessionStorage.setItem(CURRENT_SESSION_PROJECT_KEY, currentSessionProjectId);
      } else {
        window.sessionStorage.removeItem(CURRENT_SESSION_PROJECT_KEY);
      }
    } catch {
      // ignore
    }
  }, [currentSessionProjectId]);

  return state;
}
