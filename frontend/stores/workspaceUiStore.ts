import { create } from 'zustand';
import type { CloudProjectListItem } from './cloudProjectsStore';
import { CURRENT_SESSION_PROJECT_KEY } from '@/lib/generation/constants';
import { resolveUpdater, type StateUpdater } from './storeUtils';
import type { DeployProvider } from '@/lib/deployProvider';

export interface VercelDeployResult {
  type: 'success' | 'error';
  message: string;
  /** Deployed URL, when known — used for provider-aware branding. */
  url?: string | null;
  provider?: DeployProvider;
}

export interface WorkspaceStatus {
  text: string;
  active: boolean;
}

export interface VercelDeployCard {
  status: 'deploying' | 'success' | 'failed';
  message: string;
  domainUrl?: string;
  projectName?: string;
  siteTitle?: string;
  appUuid?: string;
  deploymentStatus?: string;
  commitMessage?: string;
  isPolling?: boolean;
}

export type PendingNamedAction =
  | { kind: 'save'; saveReason: 'manual' | 'auto-generation-success' }
  | { kind: 'github-open' }
  | { kind: 'vercel-deploy' };

export interface ZipNotice {
  status: 'preparing' | 'ready' | 'error';
  message: string;
}

export interface TemplateCloneError {
  message: string;
}

interface WorkspaceUiStoreState {
  // Loading & status
  loading: boolean;
  showLoadingBackground: boolean;
  status: WorkspaceStatus;

  // Project opening / workspace reload
  projectOpeningStatus: string;
  projectMenuOpen: boolean;
  isReloadingWorkspace: boolean;

  // GitHub / Vercel integration
  lastGithubRepoUrl: string | null;
  vercelDeployCard: VercelDeployCard | null;

  // Rename dialog
  renameProjectDialogOpen: boolean;
  renameProjectTarget: CloudProjectListItem | null;

  // Project selection
  selectedCloudProjectId: string;
  activeProjectId: string | null;
  currentSessionProjectId: string | null;

  // API Key dialog
  showApiKeyDialog: boolean;
  apiKeyInput: string;
  apiKeyError: string | null;
  apiKeySaving: boolean;
  apiKeyReady: boolean;

  // Quota dialog
  showQuotaDialog: boolean;
  quotaErrorText: string | null;

  // Integration dialogs
  databaseDialogOpen: boolean;
  githubPushDialogOpen: boolean;
  githubPushResult: { type: 'success' | 'error'; message: string } | null;
  vercelDeployDialogOpen: boolean;
  vercelDeployResult: VercelDeployResult | null;
  projectNameDialogOpen: boolean;
  projectNameSuggestion: string;
  siteTitleSuggestion: string;
  projectNameConfirming: boolean;
  pendingNamedAction: PendingNamedAction | null;
  integrationBusy: 'github' | 'vercel' | null;

  // Download / Save
  isDownloadingZip: boolean;
  isSavingProject: boolean;

  // Response area (for command logs)
  responseArea: string[];

  // ZIP / Screenshot / Generation flags
  zipNotice: ZipNotice | null;
  screenshotCollapsed: boolean;

  // Template clone error
  templateCloneError: TemplateCloneError | null;

  // Constant placeholders kept for interface compatibility with the previous
  // useState-based hook (no setter ever changed them).
  loadingStage: 'gathering' | 'planning' | 'generating' | null;
  isStartingNewGeneration: boolean;
  isCapturingScreenshot: boolean;
  isPreparingDesign: boolean;
  urlScreenshot: string | null;

  setLoading: (value: StateUpdater<boolean>) => void;
  setShowLoadingBackground: (value: StateUpdater<boolean>) => void;
  setStatus: (value: StateUpdater<WorkspaceStatus>) => void;
  setProjectOpeningStatus: (value: StateUpdater<string>) => void;
  setProjectMenuOpen: (value: StateUpdater<boolean>) => void;
  setIsReloadingWorkspace: (value: StateUpdater<boolean>) => void;
  setLastGithubRepoUrl: (value: StateUpdater<string | null>) => void;
  setVercelDeployCard: (value: StateUpdater<VercelDeployCard | null>) => void;
  setRenameProjectDialogOpen: (value: StateUpdater<boolean>) => void;
  setRenameProjectTarget: (value: StateUpdater<CloudProjectListItem | null>) => void;
  setSelectedCloudProjectId: (value: StateUpdater<string>) => void;
  setActiveProjectId: (value: StateUpdater<string | null>) => void;
  setCurrentSessionProjectId: (value: StateUpdater<string | null>) => void;
  setShowApiKeyDialog: (value: StateUpdater<boolean>) => void;
  setApiKeyInput: (value: StateUpdater<string>) => void;
  setApiKeyError: (value: StateUpdater<string | null>) => void;
  setApiKeySaving: (value: StateUpdater<boolean>) => void;
  setApiKeyReady: (value: StateUpdater<boolean>) => void;
  setShowQuotaDialog: (value: StateUpdater<boolean>) => void;
  setQuotaErrorText: (value: StateUpdater<string | null>) => void;
  setDatabaseDialogOpen: (value: StateUpdater<boolean>) => void;
  setGithubPushDialogOpen: (value: StateUpdater<boolean>) => void;
  setGithubPushResult: (value: StateUpdater<{ type: 'success' | 'error'; message: string } | null>) => void;
  setVercelDeployDialogOpen: (value: StateUpdater<boolean>) => void;
  setVercelDeployResult: (value: StateUpdater<VercelDeployResult | null>) => void;
  setProjectNameDialogOpen: (value: StateUpdater<boolean>) => void;
  setProjectNameSuggestion: (value: StateUpdater<string>) => void;
  setSiteTitleSuggestion: (value: StateUpdater<string>) => void;
  setProjectNameConfirming: (value: StateUpdater<boolean>) => void;
  setPendingNamedAction: (value: StateUpdater<PendingNamedAction | null>) => void;
  setIntegrationBusy: (value: StateUpdater<'github' | 'vercel' | null>) => void;
  setIsDownloadingZip: (value: StateUpdater<boolean>) => void;
  setIsSavingProject: (value: StateUpdater<boolean>) => void;
  setResponseArea: (value: StateUpdater<string[]>) => void;
  setZipNotice: (value: StateUpdater<ZipNotice | null>) => void;
  setScreenshotCollapsed: (value: StateUpdater<boolean>) => void;
  setTemplateCloneError: (value: StateUpdater<TemplateCloneError | null>) => void;
}

function readSessionProjectId(): string | null {
  try {
    return window.sessionStorage.getItem(CURRENT_SESSION_PROJECT_KEY) || null;
  } catch {
    return null;
  }
}

function createInitialState() {
  return {
    // The generation page boots into a loading state (the previous hook was
    // always called with initialLoading: true).
    loading: true,
    showLoadingBackground: false,
    status: { text: 'Not connected', active: false } as WorkspaceStatus,
    projectOpeningStatus: '',
    projectMenuOpen: false,
    isReloadingWorkspace: false,
    lastGithubRepoUrl: null as string | null,
    vercelDeployCard: null as VercelDeployCard | null,
    renameProjectDialogOpen: false,
    renameProjectTarget: null as CloudProjectListItem | null,
    selectedCloudProjectId: readSessionProjectId() || '',
    activeProjectId: null as string | null,
    currentSessionProjectId: readSessionProjectId(),
    showApiKeyDialog: false,
    apiKeyInput: '',
    apiKeyError: null as string | null,
    apiKeySaving: false,
    apiKeyReady: false,
    showQuotaDialog: false,
    quotaErrorText: null as string | null,
    databaseDialogOpen: false,
    githubPushDialogOpen: false,
    githubPushResult: null as { type: 'success' | 'error'; message: string } | null,
    vercelDeployDialogOpen: false,
    vercelDeployResult: null as VercelDeployResult | null,
    projectNameDialogOpen: false,
    projectNameSuggestion: '',
    siteTitleSuggestion: '',
    projectNameConfirming: false,
    pendingNamedAction: null as PendingNamedAction | null,
    integrationBusy: null as 'github' | 'vercel' | null,
    isDownloadingZip: false,
    isSavingProject: false,
    responseArea: [] as string[],
    zipNotice: null as ZipNotice | null,
    screenshotCollapsed: false,
    templateCloneError: null as TemplateCloneError | null,
    loadingStage: null as 'gathering' | 'planning' | 'generating' | null,
    isStartingNewGeneration: false,
    isCapturingScreenshot: false,
    isPreparingDesign: false,
    urlScreenshot: null as string | null,
  };
}

export const useWorkspaceUiStore = create<WorkspaceUiStoreState>((set) => ({
  ...createInitialState(),

  setLoading: (value) => set((s) => ({ loading: resolveUpdater(s.loading, value) })),
  setShowLoadingBackground: (value) => set((s) => ({ showLoadingBackground: resolveUpdater(s.showLoadingBackground, value) })),
  setStatus: (value) => set((s) => ({ status: resolveUpdater(s.status, value) })),
  setProjectOpeningStatus: (value) => set((s) => ({ projectOpeningStatus: resolveUpdater(s.projectOpeningStatus, value) })),
  setProjectMenuOpen: (value) => set((s) => ({ projectMenuOpen: resolveUpdater(s.projectMenuOpen, value) })),
  setIsReloadingWorkspace: (value) => set((s) => ({ isReloadingWorkspace: resolveUpdater(s.isReloadingWorkspace, value) })),
  setLastGithubRepoUrl: (value) => set((s) => ({ lastGithubRepoUrl: resolveUpdater(s.lastGithubRepoUrl, value) })),
  setVercelDeployCard: (value) => set((s) => ({ vercelDeployCard: resolveUpdater(s.vercelDeployCard, value) })),
  setRenameProjectDialogOpen: (value) => set((s) => ({ renameProjectDialogOpen: resolveUpdater(s.renameProjectDialogOpen, value) })),
  setRenameProjectTarget: (value) => set((s) => ({ renameProjectTarget: resolveUpdater(s.renameProjectTarget, value) })),
  setSelectedCloudProjectId: (value) => set((s) => ({ selectedCloudProjectId: resolveUpdater(s.selectedCloudProjectId, value) })),
  setActiveProjectId: (value) => set((s) => ({ activeProjectId: resolveUpdater(s.activeProjectId, value) })),
  setCurrentSessionProjectId: (value) => set((s) => ({ currentSessionProjectId: resolveUpdater(s.currentSessionProjectId, value) })),
  setShowApiKeyDialog: (value) => set((s) => ({ showApiKeyDialog: resolveUpdater(s.showApiKeyDialog, value) })),
  setApiKeyInput: (value) => set((s) => ({ apiKeyInput: resolveUpdater(s.apiKeyInput, value) })),
  setApiKeyError: (value) => set((s) => ({ apiKeyError: resolveUpdater(s.apiKeyError, value) })),
  setApiKeySaving: (value) => set((s) => ({ apiKeySaving: resolveUpdater(s.apiKeySaving, value) })),
  setApiKeyReady: (value) => set((s) => ({ apiKeyReady: resolveUpdater(s.apiKeyReady, value) })),
  setShowQuotaDialog: (value) => set((s) => ({ showQuotaDialog: resolveUpdater(s.showQuotaDialog, value) })),
  setQuotaErrorText: (value) => set((s) => ({ quotaErrorText: resolveUpdater(s.quotaErrorText, value) })),
  setDatabaseDialogOpen: (value) => set((s) => ({ databaseDialogOpen: resolveUpdater(s.databaseDialogOpen, value) })),
  setGithubPushDialogOpen: (value) => set((s) => ({ githubPushDialogOpen: resolveUpdater(s.githubPushDialogOpen, value) })),
  setGithubPushResult: (value) => set((s) => ({ githubPushResult: resolveUpdater(s.githubPushResult, value) })),
  setVercelDeployDialogOpen: (value) => set((s) => ({ vercelDeployDialogOpen: resolveUpdater(s.vercelDeployDialogOpen, value) })),
  setVercelDeployResult: (value) => set((s) => ({ vercelDeployResult: resolveUpdater(s.vercelDeployResult, value) })),
  setProjectNameDialogOpen: (value) => set((s) => ({ projectNameDialogOpen: resolveUpdater(s.projectNameDialogOpen, value) })),
  setProjectNameSuggestion: (value) => set((s) => ({ projectNameSuggestion: resolveUpdater(s.projectNameSuggestion, value) })),
  setSiteTitleSuggestion: (value) => set((s) => ({ siteTitleSuggestion: resolveUpdater(s.siteTitleSuggestion, value) })),
  setProjectNameConfirming: (value) => set((s) => ({ projectNameConfirming: resolveUpdater(s.projectNameConfirming, value) })),
  setPendingNamedAction: (value) => set((s) => ({ pendingNamedAction: resolveUpdater(s.pendingNamedAction, value) })),
  setIntegrationBusy: (value) => set((s) => ({ integrationBusy: resolveUpdater(s.integrationBusy, value) })),
  setIsDownloadingZip: (value) => set((s) => ({ isDownloadingZip: resolveUpdater(s.isDownloadingZip, value) })),
  setIsSavingProject: (value) => set((s) => ({ isSavingProject: resolveUpdater(s.isSavingProject, value) })),
  setResponseArea: (value) => set((s) => ({ responseArea: resolveUpdater(s.responseArea, value) })),
  setZipNotice: (value) => set((s) => ({ zipNotice: resolveUpdater(s.zipNotice, value) })),
  setScreenshotCollapsed: (value) => set((s) => ({ screenshotCollapsed: resolveUpdater(s.screenshotCollapsed, value) })),
  setTemplateCloneError: (value) => set((s) => ({ templateCloneError: resolveUpdater(s.templateCloneError, value) })),
}));

/**
 * Restores the initial state. Called when the generation page unmounts so a
 * client-side navigation back starts fresh, like freshly-mounted useState.
 */
export function resetWorkspaceUiStore(): void {
  useWorkspaceUiStore.setState(createInitialState());
}
