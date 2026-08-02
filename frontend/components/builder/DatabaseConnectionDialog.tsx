"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/shadcn/dialog";
import { cn } from "@/utils/cn";
import {
  provisionProjectDatabase,
  getProjectDatabase,
  deleteProjectDatabase,
  extractPlanLimitError,
  type ProjectDatabase
} from "@/lib/api/client";
import { useWorkspaceUiStore } from "@/stores/workspaceUiStore";
import { useEntitlementsStore } from "@/stores/entitlementsStore";
import { panelClass, DialogSurfaceDecor } from "./DialogSurfaceDecor";

export type DatabaseConnectionValue = {
  type: "supabase" | "mongodb";
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  mongoUri?: string;
};

type DatabaseConnectionDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  value: DatabaseConnectionValue | null;
  onSave: (v: DatabaseConnectionValue) => void;
};

type ManagedTabState = {
  loading: boolean;
  database: ProjectDatabase | null;
  error: string | null;
};

function ManagedPostgresTab({ projectId }: { projectId: string | null }) {
  const [state, setState] = useState<ManagedTabState>({ loading: true, database: null, error: null });
  /** One-time connection string from the provision response — never fetchable again. */
  const [connectionString, setConnectionString] = useState<string | null>(null);
  const [busy, setBusy] = useState<"provision" | "delete" | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) {
      setState({ loading: false, database: null, error: null });
      return;
    }
    setState((prev) => ({ ...prev, loading: true, error: null }));
    const result = await getProjectDatabase(projectId);
    if (!result.ok) {
      setState({ loading: false, database: null, error: result.error || "Could not load database status" });
      return;
    }
    setState({ loading: false, database: result.data.database, error: null });
  }, [projectId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const handleProvision = async () => {
    if (!projectId || busy) return;
    setBusy("provision");
    try {
      const result = await provisionProjectDatabase(projectId);
      const planLimit = extractPlanLimitError(result);
      if (planLimit) {
        useEntitlementsStore.getState().openUpgradeDialog(planLimit);
        setState((prev) => ({ ...prev, error: planLimit.message }));
        return;
      }
      if (!result.ok) {
        setState((prev) => ({ ...prev, error: result.error || "Could not provision database" }));
        return;
      }
      setConnectionString(result.data.database.connectionString ?? null);
      setCopied(false);
      setState({ loading: false, database: result.data.database, error: null });
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    if (!projectId || busy) return;
    const confirmed = window.confirm(
      "Delete the managed database for this project? All data in it will be lost. This cannot be undone."
    );
    if (!confirmed) return;
    setBusy("delete");
    try {
      const result = await deleteProjectDatabase(projectId);
      if (!result.ok) {
        setState((prev) => ({ ...prev, error: result.error || "Could not delete database" }));
        return;
      }
      setConnectionString(null);
      setState({ loading: false, database: null, error: null });
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async () => {
    if (!connectionString || !navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(connectionString);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  if (!projectId) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-6 text-center text-sm text-zinc-500">
        Generate or open a project first.
      </div>
    );
  }

  if (state.loading) {
    return (
      <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-6 text-center text-sm text-zinc-500">
        Checking database status…
      </div>
    );
  }

  const { database } = state;

  return (
    <div className="space-y-3">
      {database ? (
        <>
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-500">Status</span>
              <span className="font-medium text-emerald-400">{database.status}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-500">Schema</span>
              <span className="font-mono text-zinc-200">{database.schemaName}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-500">Role</span>
              <span className="font-mono text-zinc-200">{database.roleName}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-500">Created</span>
              <span className="text-zinc-200">{new Date(database.createdAt).toLocaleString()}</span>
            </div>
          </div>

          {connectionString && (
            <div className="space-y-2 rounded-xl border border-amber-400/30 bg-amber-400/[0.06] p-4">
              <p className="text-xs font-medium text-amber-300">
                Connection string — shown once, store it safely. It will not be displayed again.
              </p>
              <div className="flex items-start gap-2">
                <code className="flex-1 break-all rounded-lg bg-black/40 px-2 py-1.5 font-mono text-[11px] text-zinc-100">
                  {connectionString}
                </code>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-white/10"
                >
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          )}

          <p className="text-xs text-zinc-500">
            This database is wired in automatically — the AI uses it (DATABASE_URL) in generated code and
            deployments, no further setup needed.
          </p>

          <button
            type="button"
            onClick={handleDelete}
            disabled={busy !== null}
            className="w-full rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-2 text-sm font-medium text-red-300 transition hover:bg-red-400/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === "delete" ? "Deleting…" : "Delete database"}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-zinc-400">
            Provision a managed Postgres database for this project. The AI will automatically use it
            (DATABASE_URL) in generated code and deployments.
          </p>
          <button
            type="button"
            onClick={handleProvision}
            disabled={busy !== null}
            className="w-full rounded-xl bg-gradient-to-r from-primary to-primary-soft px-4 py-2 text-sm font-semibold text-white shadow-soft-glow transition hover:opacity-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === "provision" ? "Provisioning…" : "Provision database"}
          </button>
        </>
      )}

      {state.error && <p className="text-xs text-red-400">{state.error}</p>}
    </div>
  );
}

export function DatabaseConnectionDialog({
  open,
  onOpenChange,
  value,
  onSave
}: DatabaseConnectionDialogProps) {
  const [kind, setKind] = useState<"supabase" | "mongodb" | "managed">("supabase");
  const [supabaseUrl, setSupabaseUrl] = useState("");
  const [supabaseAnonKey, setSupabaseAnonKey] = useState("");
  const [mongoUri, setMongoUri] = useState("");
  const currentSessionProjectId = useWorkspaceUiStore((s) => s.currentSessionProjectId);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (value?.type === "mongodb") {
        setKind("mongodb");
        setMongoUri(value.mongoUri ?? "");
        setSupabaseUrl("");
        setSupabaseAnonKey("");
      } else {
        setKind("supabase");
        setSupabaseUrl(value?.supabaseUrl ?? "");
        setSupabaseAnonKey(value?.supabaseAnonKey ?? "");
        setMongoUri("");
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, value]);

  const handleSave = () => {
    if (kind === "supabase") {
      onSave({
        type: "supabase",
        supabaseUrl: supabaseUrl.trim(),
        supabaseAnonKey: supabaseAnonKey.trim()
      });
    } else {
      onSave({
        type: "mongodb",
        mongoUri: mongoUri.trim()
      });
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn(panelClass, "max-w-md gap-0 p-0")}>
        <DialogSurfaceDecor variant="database" />
        <div className="relative z-[1] space-y-4 p-6">
        <DialogHeader className="space-y-2 text-left">
          <DialogTitle className="text-xl font-semibold tracking-tight text-zinc-50">
            Connect to database
          </DialogTitle>
          <DialogDescription className="text-zinc-400">
            Supabase or MongoDB details are added to AI context for this session so generated code can use your
            backend. Treat keys as sensitive — only use projects you own.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-1">
          {(["supabase", "mongodb", "managed"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={cn(
                "flex-1 rounded-lg px-3 py-2 text-xs font-medium transition",
                kind === k
                  ? "bg-gradient-to-r from-primary/50 to-primary-soft/40 text-white shadow-[0_0_20px_rgba(124,58,237,0.2)]"
                  : "text-zinc-500 hover:bg-white/5 hover:text-zinc-300"
              )}
            >
              {k === "supabase" ? "Supabase" : k === "mongodb" ? "MongoDB" : "Managed Postgres"}
            </button>
          ))}
        </div>

        {kind === "supabase" ? (
          <div className="space-y-3">
            <label className="block text-xs font-medium text-zinc-400">
              Project URL
              <input
                value={supabaseUrl}
                onChange={(e) => setSupabaseUrl(e.target.value)}
                placeholder="https://xxxx.supabase.co"
                className="mt-1 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-glow-cyan/50"
                autoComplete="off"
              />
            </label>
            <label className="block text-xs font-medium text-zinc-400">
              Anon (public) key
              <input
                value={supabaseAnonKey}
                onChange={(e) => setSupabaseAnonKey(e.target.value)}
                placeholder="eyJ..."
                type="password"
                className="mt-1 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-glow-cyan/50"
                autoComplete="off"
              />
            </label>
          </div>
        ) : kind === "mongodb" ? (
          <label className="block text-xs font-medium text-zinc-400">
            Connection string
            <input
              value={mongoUri}
              onChange={(e) => setMongoUri(e.target.value)}
              placeholder="mongodb+srv://..."
              type="password"
              className="mt-1 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-glow-cyan/50"
              autoComplete="off"
            />
          </label>
        ) : (
          <ManagedPostgresTab projectId={currentSessionProjectId} />
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {kind === "managed" ? (
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-medium text-zinc-300 transition hover:bg-white/10"
            >
              Close
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-medium text-zinc-300 transition hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="rounded-xl bg-gradient-to-r from-primary to-primary-soft px-4 py-2 text-sm font-semibold text-white shadow-soft-glow transition hover:opacity-95"
              >
                Save for this session
              </button>
            </>
          )}
        </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
