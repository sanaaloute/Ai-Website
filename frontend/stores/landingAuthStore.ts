import { create } from "zustand";

interface LandingAuthState {
  // Auth
  isAuthenticated: boolean;
  authChecked: boolean;

  // Profile
  profileAvatarUrl: string | null;
  profileDisplayName: string;

  // Login dialog
  loginDialogOpen: boolean;

  // Actions — auth / profile
  setIsAuthenticated: (v: boolean) => void;
  setAuthChecked: (v: boolean) => void;
  setProfile: (avatarUrl: string | null, displayName: string) => void;
  resetProfile: () => void;

  // Actions — login dialog
  openLoginDialog: () => void;
  closeLoginDialog: () => void;
}

export const useLandingAuthStore = create<LandingAuthState>((set) => ({
  // Auth
  isAuthenticated: false,
  authChecked: false,

  // Profile
  profileAvatarUrl: null,
  profileDisplayName: "Profile",

  // Login dialog
  loginDialogOpen: false,

  // Auth / profile
  setIsAuthenticated: (v) => set({ isAuthenticated: v }),
  setAuthChecked: (v) => set({ authChecked: v }),
  setProfile: (avatarUrl, displayName) =>
    set({ profileAvatarUrl: avatarUrl, profileDisplayName: displayName }),
  resetProfile: () =>
    set({ profileAvatarUrl: null, profileDisplayName: "Profile" }),

  // Login dialog
  openLoginDialog: () => set({ loginDialogOpen: true }),
  closeLoginDialog: () => set({ loginDialogOpen: false }),
}));
