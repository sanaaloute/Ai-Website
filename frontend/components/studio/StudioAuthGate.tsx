'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link } from '@/i18n/navigation';
import { Loader2, Lock, Mail, Sparkles, User as UserIcon } from 'lucide-react';
import {
  getCurrentUser,
  signInWithEmail,
  signUpWithEmail,
  type AuthUser,
} from '@/lib/auth/backendAuth';

interface StudioAuthContextValue {
  user: AuthUser | null;
  requireLogin: () => void;
  refresh: () => Promise<AuthUser | null>;
}

const StudioAuthContext = createContext<StudioAuthContextValue>({
  user: null,
  requireLogin: () => undefined,
  refresh: async () => null,
});

export function useStudioAuth() {
  return useContext(StudioAuthContext);
}

export default function StudioAuthGate({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const u = await getCurrentUser().catch(() => null);
    setUser(u);
    setChecking(false);
    return u;
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const result =
      mode === 'login'
        ? await signInWithEmail(email, password)
        : await signUpWithEmail(email, password, { full_name: fullName || undefined });
    if (result.error || !result.user) {
      setError(result.error || 'Connexion impossible. Vérifiez vos identifiants.');
      setBusy(false);
      return;
    }
    setUser(result.user);
    setBusy(false);
  };

  const requireLogin = useCallback(() => {
    setUser(null);
  }, []);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0B0F14] text-zinc-200">
        <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/5 px-6 py-4">
          <Loader2 className="animate-spin text-emerald-400" size={20} />
          <span className="text-sm font-medium">Chargement de votre espace Studio…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-[#0B0F14] px-4 py-12 text-white">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(16,185,129,0.16),transparent_40%),radial-gradient(circle_at_80%_10%,rgba(59,130,246,0.14),transparent_35%)]" />
        <div className="relative w-full max-w-md rounded-3xl border border-white/10 bg-zinc-900/80 p-8 shadow-2xl backdrop-blur">
          <div className="mb-6 flex items-center justify-between">
            <Link href="/" className="text-sm font-semibold text-zinc-400 hover:text-white">
              ← Retour à l’accueil
            </Link>
            <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
              Burkina Faso · Mobile Money
            </span>
          </div>
          <div className="mb-6 space-y-2">
            <div className="flex items-center gap-2 text-emerald-300">
              <Sparkles size={20} />
              <span className="text-xs font-bold uppercase tracking-widest">AI-Website Studio</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Connectez-vous pour créer votre site</h1>
            <p className="text-sm text-zinc-400">
              Vos brouillons, paiements YengaPay et noms de domaine sont liés à votre compte.
            </p>
          </div>

          <div className="mb-5 grid grid-cols-2 rounded-xl bg-white/5 p-1 text-sm font-semibold">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(null); }}
              className={`rounded-lg py-2 transition ${mode === 'login' ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-300 hover:text-white'}`}
            >
              Connexion
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(null); }}
              className={`rounded-lg py-2 transition ${mode === 'register' ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-300 hover:text-white'}`}
            >
              Créer un compte
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <label className="block space-y-1.5 text-xs font-semibold text-zinc-300">
                Nom complet (optionnel)
                <div className="relative">
                  <UserIcon size={16} className="pointer-events-none absolute left-3 top-3 text-zinc-500" />
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ex. Aminata Kaboré"
                    className="w-full rounded-xl border border-white/10 bg-black/30 py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-emerald-400/60"
                  />
                </div>
              </label>
            )}
            <label className="block space-y-1.5 text-xs font-semibold text-zinc-300">
              Adresse email
              <div className="relative">
                <Mail size={16} className="pointer-events-none absolute left-3 top-3 text-zinc-500" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="vous@entreprise.bf"
                  className="w-full rounded-xl border border-white/10 bg-black/30 py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-emerald-400/60"
                />
              </div>
            </label>
            <label className="block space-y-1.5 text-xs font-semibold text-zinc-300">
              Mot de passe (8 caractères minimum)
              <div className="relative">
                <Lock size={16} className="pointer-events-none absolute left-3 top-3 text-zinc-500" />
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-xl border border-white/10 bg-black/30 py-2.5 pl-9 pr-3 text-sm text-white outline-none focus:border-emerald-400/60"
                />
              </div>
            </label>
            {error && (
              <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-200">{error}</div>
            )}
            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 text-sm font-bold text-zinc-950 transition hover:bg-emerald-400 disabled:opacity-60"
            >
              {busy && <Loader2 size={16} className="animate-spin" />}
              {mode === 'login' ? 'Se connecter au Studio' : 'Créer mon compte gratuit'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <StudioAuthContext.Provider value={{ user, requireLogin, refresh }}>
      {children}
    </StudioAuthContext.Provider>
  );
}
