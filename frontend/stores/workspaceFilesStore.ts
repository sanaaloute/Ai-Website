import { create } from 'zustand';
import { resolveUpdater, type StateUpdater } from './storeUtils';

const ACTIVE_TAB_KEY = 'ai-website:activeTab';

export type WorkspaceTab = 'generation' | 'preview';

function extractFolderPaths(files: Record<string, string>): Set<string> {
  const folders = new Set<string>(['root']);
  for (const filePath of Object.keys(files)) {
    const parts = filePath.split('/');
    for (let i = 1; i < parts.length; i++) {
      folders.add(parts.slice(0, i).join('/'));
    }
  }
  return folders;
}

function readSavedTab(): WorkspaceTab | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(ACTIVE_TAB_KEY);
    if (raw === 'generation' || raw === 'preview') return raw;
  } catch {
    // ignore
  }
  return null;
}

function writeSavedTab(tab: WorkspaceTab) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(ACTIVE_TAB_KEY, tab);
  } catch {
    // ignore
  }
}

interface WorkspaceFilesStoreState {
  expandedFolders: Set<string>;
  selectedFile: string | null;
  activeTab: WorkspaceTab;
  sandboxFiles: Record<string, string>;
  fileStructure: string;
  structureContent: string;

  setExpandedFolders: (value: StateUpdater<Set<string>>) => void;
  setSelectedFile: (value: StateUpdater<string | null>) => void;
  setActiveTab: (value: StateUpdater<WorkspaceTab>) => void;
  setSandboxFiles: (value: StateUpdater<Record<string, string>>) => void;
  setFileStructure: (value: StateUpdater<string>) => void;
  setStructureContent: (value: StateUpdater<string>) => void;
  toggleFolder: (folderPath: string) => void;
  handleFileClick: (filePath: string) => void;
}

function createInitialState() {
  return {
    // 'root' starts expanded, matching the previous mount effect which merged
    // it into the set on the first run.
    expandedFolders: new Set<string>(['root']),
    selectedFile: null as string | null,
    // Default to Code tab if the user previously had it open; otherwise preview.
    activeTab: (readSavedTab() || 'preview') as WorkspaceTab,
    sandboxFiles: {} as Record<string, string>,
    fileStructure: '',
    structureContent: 'No sandbox created yet',
  };
}

export const useWorkspaceFilesStore = create<WorkspaceFilesStoreState>((set) => ({
  ...createInitialState(),

  setExpandedFolders: (value) =>
    set((s) => ({ expandedFolders: resolveUpdater(s.expandedFolders, value) })),
  setSelectedFile: (value) =>
    set((s) => ({ selectedFile: resolveUpdater(s.selectedFile, value) })),
  setActiveTab: (value) =>
    set((s) => {
      const next = resolveUpdater(s.activeTab, value);
      writeSavedTab(next);
      return { activeTab: next };
    }),
  setSandboxFiles: (value) =>
    set((s) => {
      const sandboxFiles = resolveUpdater(s.sandboxFiles, value);
      const partial: Partial<WorkspaceFilesStoreState> = { sandboxFiles };

      // When files appear and there is no saved tab preference, switch to Code
      // so the Explorer is visible. This fixes the "Explorer disappears" issue
      // after reload / Supabase project open. (Previously a mount effect; now
      // applied atomically with the file update.)
      const hasFiles = Object.keys(sandboxFiles).length > 0;
      if (hasFiles && !readSavedTab() && s.activeTab === 'preview') {
        partial.activeTab = 'generation';
        writeSavedTab('generation');
      }

      // Auto-expand all folders whenever the file set changes. Merges into the
      // user-controlled set, so this cannot be a pure derivation.
      const allFolders = extractFolderPaths(sandboxFiles);
      if (allFolders.size > 0) {
        const merged = new Set([...s.expandedFolders, ...allFolders]);
        if (merged.size !== s.expandedFolders.size) {
          partial.expandedFolders = merged;
        }
      }

      return partial;
    }),
  setFileStructure: (value) =>
    set((s) => ({ fileStructure: resolveUpdater(s.fileStructure, value) })),
  setStructureContent: (value) =>
    set((s) => ({ structureContent: resolveUpdater(s.structureContent, value) })),
  toggleFolder: (folderPath) =>
    set((s) => {
      const next = new Set(s.expandedFolders);
      if (next.has(folderPath)) {
        next.delete(folderPath);
      } else {
        next.add(folderPath);
      }
      return { expandedFolders: next };
    }),
  handleFileClick: (filePath) => set({ selectedFile: filePath }),
}));

/**
 * Restores the initial state. Called when the generation page unmounts so a
 * client-side navigation back starts fresh, like freshly-mounted useState.
 */
export function resetWorkspaceFilesStore(): void {
  useWorkspaceFilesStore.setState(createInitialState());
}
