import { create } from 'zustand';
import { resolveUpdater, type StateUpdater } from './storeUtils';

export interface CloudProjectListItem {
  projectId: string;
  projectName: string;
  updatedAt: number;
  vercelProjectId?: string | null;
  vercelDomainUrl?: string | null;
  vercelDeployedAt?: string | null;
  pocketbaseUrl?: string | null;
  pocketbaseAdminUrl?: string | null;
}

interface CloudProjectsStoreState {
  cloudProjects: CloudProjectListItem[];
  cloudProjectsLoading: boolean;
  cloudProjectsError: string | null;
  cloudProjectsFetched: boolean;
  projectOpeningBusy: boolean;
  projectDeleteBusyId: string | null;
  projectRenameBusyId: string | null;

  setCloudProjects: (value: StateUpdater<CloudProjectListItem[]>) => void;
  setCloudProjectsLoading: (value: StateUpdater<boolean>) => void;
  setCloudProjectsError: (value: StateUpdater<string | null>) => void;
  setCloudProjectsFetched: (value: StateUpdater<boolean>) => void;
  setProjectOpeningBusy: (value: StateUpdater<boolean>) => void;
  setProjectDeleteBusyId: (value: StateUpdater<string | null>) => void;
  setProjectRenameBusyId: (value: StateUpdater<string | null>) => void;
}

function createInitialState() {
  return {
    cloudProjects: [] as CloudProjectListItem[],
    cloudProjectsLoading: false,
    cloudProjectsError: null as string | null,
    cloudProjectsFetched: false,
    projectOpeningBusy: false,
    projectDeleteBusyId: null as string | null,
    projectRenameBusyId: null as string | null,
  };
}

export const useCloudProjectsStore = create<CloudProjectsStoreState>((set) => ({
  ...createInitialState(),

  setCloudProjects: (value) => set((s) => ({ cloudProjects: resolveUpdater(s.cloudProjects, value) })),
  setCloudProjectsLoading: (value) => set((s) => ({ cloudProjectsLoading: resolveUpdater(s.cloudProjectsLoading, value) })),
  setCloudProjectsError: (value) => set((s) => ({ cloudProjectsError: resolveUpdater(s.cloudProjectsError, value) })),
  setCloudProjectsFetched: (value) => set((s) => ({ cloudProjectsFetched: resolveUpdater(s.cloudProjectsFetched, value) })),
  setProjectOpeningBusy: (value) => set((s) => ({ projectOpeningBusy: resolveUpdater(s.projectOpeningBusy, value) })),
  setProjectDeleteBusyId: (value) => set((s) => ({ projectDeleteBusyId: resolveUpdater(s.projectDeleteBusyId, value) })),
  setProjectRenameBusyId: (value) => set((s) => ({ projectRenameBusyId: resolveUpdater(s.projectRenameBusyId, value) })),
}));

/**
 * Restores the initial state. Called when the generation page unmounts so a
 * client-side navigation back starts fresh, like freshly-mounted useState.
 */
export function resetCloudProjectsStore(): void {
  useCloudProjectsStore.setState(createInitialState());
}
