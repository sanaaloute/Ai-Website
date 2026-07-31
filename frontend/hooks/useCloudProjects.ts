import { useCallback, useRef } from 'react';
import { listProjects, deleteProject as apiDeleteProject } from '@/lib/api/client';
import { useCloudProjectsStore, type CloudProjectListItem } from '@/stores/cloudProjectsStore';

export type { CloudProjectListItem };

/**
 * Thin adapter over the cloud projects zustand store. The store holds the
 * state so workspace components can subscribe directly; the async actions stay
 * here (they only read the latest store snapshot via getState()).
 */
export function useCloudProjects() {
  const state = useCloudProjectsStore();
  const requestSeqRef = useRef(0);

  const loadCloudProjects = useCallback(async () => {
    if (useCloudProjectsStore.getState().cloudProjectsLoading) return;
    const { setCloudProjectsLoading, setCloudProjectsError, setCloudProjects, setCloudProjectsFetched } =
      useCloudProjectsStore.getState();
    setCloudProjectsLoading(true);
    setCloudProjectsError(null);
    const seq = ++requestSeqRef.current;

    try {
      const result = await listProjects();
      if (!result.ok) {
        setCloudProjectsError(result.error || 'Failed to load projects');
        return;
      }
      const data = result.data;
      if (seq !== requestSeqRef.current) return; // Ignore stale responses
      if (data.success && Array.isArray(data.projects)) {
        setCloudProjects(data.projects);
        setCloudProjectsFetched(true);
      }
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setCloudProjectsError(err instanceof Error ? err.message : 'Failed to load projects');
    } finally {
      if (seq === requestSeqRef.current) {
        setCloudProjectsLoading(false);
      }
    }
  }, []);

  const deleteCloudProject = useCallback(
    async (project: CloudProjectListItem) => {
      const projectId = project.projectId;
      const { projectOpeningBusy, projectDeleteBusyId, projectRenameBusyId, setProjectDeleteBusyId, setCloudProjects, setCloudProjectsError } =
        useCloudProjectsStore.getState();
      if (!projectId || projectOpeningBusy || projectDeleteBusyId || projectRenameBusyId) return;

      if (!window.confirm(`Delete project "${project.projectName || 'Untitled'}"? This cannot be undone.`)) {
        return;
      }

      setProjectDeleteBusyId(projectId);
      try {
        const result = await apiDeleteProject(projectId);
        if (result.ok) {
          setCloudProjects((prev) => prev.filter((p) => p.projectId !== projectId));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not delete project.';
        console.error('[useCloudProjects] Delete failed:', err);
        setCloudProjectsError(message);
      } finally {
        setProjectDeleteBusyId(null);
      }
    },
    []
  );

  return {
    // State
    cloudProjects: state.cloudProjects,
    cloudProjectsLoading: state.cloudProjectsLoading,
    cloudProjectsError: state.cloudProjectsError,
    cloudProjectsFetched: state.cloudProjectsFetched,
    projectOpeningBusy: state.projectOpeningBusy,
    projectDeleteBusyId: state.projectDeleteBusyId,
    projectRenameBusyId: state.projectRenameBusyId,
    // Setters
    setCloudProjects: state.setCloudProjects,
    setCloudProjectsLoading: state.setCloudProjectsLoading,
    setCloudProjectsError: state.setCloudProjectsError,
    setCloudProjectsFetched: state.setCloudProjectsFetched,
    setProjectOpeningBusy: state.setProjectOpeningBusy,
    setProjectDeleteBusyId: state.setProjectDeleteBusyId,
    setProjectRenameBusyId: state.setProjectRenameBusyId,
    // Actions
    loadCloudProjects,
    deleteCloudProject,
  };
}
