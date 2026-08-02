"use client";

import { useState, useEffect, useCallback, useRef } from "react";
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
  checkVercelDomain,
  getDeployProvider,
  addDeployCustomDomain,
  verifyDeployCustomDomain,
  extractPlanLimitError,
  type VercelDnsRecord
} from "@/lib/api/client";
import { useEntitlementsStore } from "@/stores/entitlementsStore";
import { detectDeployProvider, type DeployProvider } from "@/lib/deployProvider";
import { panelClass, DialogSurfaceDecor } from "./DialogSurfaceDecor";

const CUSTOM_DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;

export type VercelDeployDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectName: string;
  existingDomainUrl?: string | null;
  existingAppUuid?: string | null;
  projectId?: string | null;
  onConfirmDeploy: (customDomain: string) => void | Promise<void>;
  deploying?: boolean;
  /** Result of the last deploy attempt. */
  result?: { type: 'success' | 'error'; message: string; url?: string | null; provider?: DeployProvider } | null;
  /** Called when the user dismisses the result view. */
  onClearResult?: () => void;
};

export function VercelDeployDialog({
  open,
  onOpenChange,
  projectName,
  existingDomainUrl,
  existingAppUuid,
  projectId,
  onConfirmDeploy,
  deploying = false,
  result,
  onClearResult,
}: VercelDeployDialogProps) {
  const [domain, setDomain] = useState("");
  const protocol = "https://" as const;
  const [domainCheck, setDomainCheck] = useState<{
    available?: boolean;
    message?: string;
    checking?: boolean;
  }>({});
  const isUpdate = !!existingAppUuid;
  const debounceRef = useRef<number | null>(null);

  // The backend tells us the deploy provider up front (GET /api/deploy/provider),
  // so even a first-time deploy renders the right form. Payload-based detection
  // (deploy result / existing URL) remains as a fallback.
  const [backendProvider, setBackendProvider] = useState<DeployProvider | null>(null);
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void getDeployProvider().then((res) => {
      if (cancelled || !res.ok || !res.data.success) return;
      const provider = detectDeployProvider({ provider: res.data.provider });
      setBackendProvider(provider);
      if (provider === "openhost") setDomain("");
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Provider is only knowable from a backend payload: the deploy/status
  // result (post-deploy) or the previously deployed URL (updates). A fresh
  // deploy has no such payload, so the pre-deploy form keeps the
  // Vercel-flavored *.vercel.app flow; only these two cases branch.
  const resultProvider = result?.type === "success"
    ? detectDeployProvider({ provider: result.provider, url: result.url })
    : "unknown";
  const existingProvider = detectDeployProvider(existingDomainUrl);
  const openHostResult = resultProvider === "openhost";
  // Self-hosted (OpenHost): the domain is derived from the project slug, so
  // the *.vercel.app subdomain input/check is meaningless — for updates AND
  // for fresh deploys once the backend provider is known.
  const isOpenHostPreDeploy = !result && backendProvider === "openhost";
  const hideSubdomainInput = isOpenHostPreDeploy || (!result && isUpdate && existingProvider === "openhost");

  // Custom domain (post-deploy) state
  const [customDomain, setCustomDomain] = useState("");
  const [customDomainState, setCustomDomainState] = useState<{
    adding?: boolean;
    verifying?: boolean;
    addedDomain?: string;
    records?: VercelDnsRecord[];
    verified?: boolean;
    error?: string;
  }>({});

  // Initialize the form whenever the dialog (re)opens with fresh props.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!open) return;
    if (existingDomainUrl) {
      setDomain(existingDomainUrl.replace(/^https?:\/\//, ""));
    } else {
      const dnsSafe = projectName
        .toLowerCase()
        .replace(/[^a-z0-9-]/g, "-")
        .replace(/^-+|-+$/g, "");
      setDomain(`${dnsSafe}.vercel.app`);
    }
    setDomainCheck({});
    setCustomDomain("");
    setCustomDomainState({});
  }, [open, projectName, existingDomainUrl]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const checkDomain = useCallback(async (value: string) => {
    const trimmed = value.trim().toLowerCase().replace(/^https?:\/\//, "");
    if (!trimmed || !projectId || isUpdate) {
      setDomainCheck({});
      return;
    }
    setDomainCheck({ checking: true });
    try {
      const fullDomain = `https://${trimmed}`;
      const result = await checkVercelDomain(fullDomain, projectId);
      if (!result.ok) {
        setDomainCheck({});
        return;
      }
      if (result.data.success) {
        setDomainCheck({
          available: result.data.available,
          message: result.data.message,
        });
      } else {
        setDomainCheck({ available: false, message: result.data.message || 'Check failed' });
      }
    } catch {
      setDomainCheck({});
    }
  }, [projectId, isUpdate]);

  const handleDomainChange = (value: string) => {
    setDomain(value);
    setDomainCheck({ checking: true });
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => checkDomain(value), 600);
  };

  const handleDeploy = () => {
    // OpenHost derives the URL from the project slug server-side — no domain input.
    if (isOpenHostPreDeploy) {
      void onConfirmDeploy("");
      return;
    }
    const raw = domain.trim().toLowerCase();
    if (!raw) return;
    if (!isUpdate && domainCheck.available === false) return;
    const withoutProtocol = raw.replace(/^https?:\/\//, "");
    void onConfirmDeploy(`${protocol}${withoutProtocol}`);
  };

  const handleAddCustomDomain = async () => {
    const value = customDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!value || !projectId) return;
    if (!CUSTOM_DOMAIN_REGEX.test(value)) {
      setCustomDomainState({ error: "Enter a valid domain, e.g. app.example.com" });
      return;
    }
    setCustomDomainState({ adding: true });
    try {
      const result = await addDeployCustomDomain({ projectId, domain: value });
      const planLimit = extractPlanLimitError(result);
      if (planLimit) {
        useEntitlementsStore.getState().openUpgradeDialog(planLimit);
        setCustomDomainState({ error: planLimit.message });
        return;
      }
      if (!result.ok) {
        setCustomDomainState({ error: result.error || "Could not add domain" });
        return;
      }
      setCustomDomainState({
        addedDomain: result.data.domain,
        records: result.data.records,
      });
    } catch {
      setCustomDomainState({ error: "Could not add domain" });
    }
  };

  const handleVerifyCustomDomain = async () => {
    const value = customDomainState.addedDomain;
    if (!value || !projectId) return;
    setCustomDomainState((prev) => ({ ...prev, verifying: true, error: undefined }));
    try {
      const result = await verifyDeployCustomDomain({ projectId, domain: value });
      const planLimit = extractPlanLimitError(result);
      if (planLimit) {
        useEntitlementsStore.getState().openUpgradeDialog(planLimit);
        setCustomDomainState((prev) => ({ ...prev, verifying: false, error: planLimit.message }));
        return;
      }
      if (!result.ok) {
        setCustomDomainState((prev) => ({
          ...prev,
          verifying: false,
          error: result.error || "Verification request failed",
        }));
        return;
      }
      if (result.data.verified) {
        setCustomDomainState((prev) => ({ ...prev, verifying: false, verified: true }));
      } else {
        setCustomDomainState((prev) => ({
          ...prev,
          verifying: false,
          error: "Not verified yet — DNS changes can take a few minutes to propagate.",
        }));
      }
    } catch {
      setCustomDomainState((prev) => ({ ...prev, verifying: false, error: "Verification request failed" }));
    }
  };

  const handleCloseResult = () => {
    onClearResult?.();
    onOpenChange(false);
  };

  const handleCloseDialog = () => {
    onClearResult?.();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleCloseDialog}>
      <DialogContent className={cn(panelClass, "max-w-md gap-0 p-0")}>
        <DialogSurfaceDecor variant="github" />
        <div className="relative z-[1] space-y-4 p-6">
          <DialogHeader className="space-y-2 text-left">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-500/30 bg-gradient-to-br from-cyan-500/25 to-teal-600/10 font-mono text-sm font-bold text-cyan-200">
                {openHostResult || hideSubdomainInput ? "OH" : "VC"}
              </span>
              <DialogTitle className="text-xl font-semibold tracking-tight text-zinc-50">
                {openHostResult
                  ? "Deployed to OpenHost"
                  : hideSubdomainInput
                    ? isUpdate
                      ? "Update OpenHost Deploy"
                      : "Deploy to OpenHost"
                    : isUpdate
                      ? "Update Vercel Deploy"
                      : "Deploy to Vercel"}
              </DialogTitle>
            </div>
            <DialogDescription className="text-zinc-400">
              {isOpenHostPreDeploy && !isUpdate
                ? "Deploy your site to OpenHost. The URL is derived from your project and shown after deployment."
                : isUpdate
                  ? `This project is already deployed. Updating will redeploy the existing app with your latest code and domain settings.`
                  : `Choose a custom domain for your deployment. It will be served over HTTPS.`}
            </DialogDescription>
          </DialogHeader>

          {result ? (
            <div className="space-y-3">
              <div
                className={`rounded-xl border px-4 py-3 text-sm ${
                  result.type === "success"
                    ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
                    : "border-red-400/30 bg-red-500/10 text-red-200"
                }`}
              >
                {result.message}
              </div>
              {openHostResult && result?.url && (
                <a
                  href={result.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block break-all rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-2 font-mono text-xs text-emerald-100 transition hover:bg-emerald-500/20"
                >
                  {result.url}
                </a>
              )}
              {result.type === "success" && projectId && (
                <div className="space-y-2 rounded-xl border border-white/10 bg-white/5 px-3 py-3">
                  <p className="text-xs font-medium text-zinc-400">Custom domain (optional)</p>
                  {customDomainState.verified ? (
                    <p className="text-xs text-emerald-400">
                      ✓ {customDomainState.addedDomain} is live on your deployment
                    </p>
                  ) : (
                    <>
                      <div className="flex gap-2">
                        <input
                          value={customDomain}
                          onChange={(e) => setCustomDomain(e.target.value)}
                          placeholder="app.example.com"
                          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 font-mono text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-glow-cyan/50"
                          autoComplete="off"
                          disabled={customDomainState.adding || !!customDomainState.records}
                        />
                        {!customDomainState.records && (
                          <button
                            type="button"
                            onClick={() => void handleAddCustomDomain()}
                            disabled={customDomainState.adding || !customDomain.trim()}
                            className="shrink-0 rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-white/10 disabled:opacity-50"
                          >
                            {customDomainState.adding ? "Adding…" : "Add domain"}
                          </button>
                        )}
                      </div>
                      {customDomainState.records && (
                        <div className="space-y-2">
                          <p className="text-xs text-zinc-500">
                            Create this DNS record at your domain provider, then verify:
                          </p>
                          <div className="space-y-1 rounded-lg border border-white/10 bg-black/30 px-3 py-2 font-mono text-xs">
                            <div className="grid grid-cols-[3.5rem_1fr_1fr] gap-2 text-zinc-500">
                              <span>Type</span>
                              <span>Name</span>
                              <span>Value</span>
                            </div>
                            {customDomainState.records.map((record) => (
                              <div
                                key={`${record.type}-${record.name}`}
                                className="grid grid-cols-[3.5rem_1fr_1fr] gap-2 text-zinc-200"
                              >
                                <span>{record.type}</span>
                                <span className="truncate">{record.name}</span>
                                <span className="truncate">{record.value}</span>
                              </div>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleVerifyCustomDomain()}
                            disabled={customDomainState.verifying}
                            className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/20 disabled:opacity-50"
                          >
                            {customDomainState.verifying ? "Verifying…" : "Verify"}
                          </button>
                        </div>
                      )}
                      {customDomainState.error && (
                        <p className="text-xs text-red-400">{customDomainState.error}</p>
                      )}
                    </>
                  )}
                </div>
              )}
              <DialogFooter className="gap-2 sm:gap-2">
                <button
                  type="button"
                  onClick={handleCloseResult}
                  className="w-full rounded-xl bg-gradient-to-r from-primary to-primary-soft px-4 py-2 text-sm font-semibold text-white shadow-soft-glow transition hover:opacity-95"
                >
                  Close
                </button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-3">
              {hideSubdomainInput ? (
                <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
                  <p className="text-xs font-medium text-zinc-500">Deployment URL</p>
                  {existingDomainUrl ? (
                    <p className="mt-0.5 break-all font-mono text-sm text-zinc-300">
                      {existingDomainUrl}
                    </p>
                  ) : (
                    <p className="mt-0.5 font-mono text-sm text-zinc-300">
                      Assigned automatically after deployment
                    </p>
                  )}
                  <p className="mt-1 text-xs text-zinc-500">
                    The domain is derived from the project slug and can&apos;t be changed here.
                  </p>
                </div>
              ) : (
                <>
              <label className="block text-xs font-medium text-zinc-400">
                <span className="flex items-center gap-2">
                  Custom domain
                  {!isUpdate && domainCheck.checking && (
                    <span className="text-[10px] text-zinc-500">checking…</span>
                  )}
                  {!isUpdate && domainCheck.available === true && (
                    <span className="text-[10px] text-emerald-400">✓ available</span>
                  )}
                  {!isUpdate && domainCheck.available === false && (
                    <span className="text-[10px] text-red-400">✗ taken</span>
                  )}
                </span>
                <input
                  value={domain}
                  onChange={(e) => handleDomainChange(e.target.value)}
                  placeholder="my-app.vercel.app"
                  className={`mt-1 w-full rounded-xl border bg-white/5 px-3 py-2 font-mono text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-glow-cyan/50 ${
                    !isUpdate && domainCheck.available === false
                      ? 'border-red-400/50'
                      : !isUpdate && domainCheck.available === true
                        ? 'border-emerald-400/50'
                        : 'border-white/10'
                  }`}
                  autoComplete="off"
                  disabled={deploying}
                />
                {!isUpdate && domainCheck.available === false && domainCheck.message && (
                  <p className="mt-1 text-xs text-red-400">{domainCheck.message}</p>
                )}
              </label>
              <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
                <p className="text-xs font-medium text-zinc-500">Complete URL</p>
                <p className="mt-0.5 font-mono text-sm text-zinc-300">
                  {protocol}{domain.trim().toLowerCase().replace(/^https?:\/\//, "") || "—"}
                </p>
              </div>
              {isUpdate && existingDomainUrl && (
                <p className="text-xs text-cyan-400">
                  Current domain: {existingDomainUrl}
                </p>
              )}
                </>
              )}
              <DialogFooter className="gap-2 sm:gap-2">
                <button
                  type="button"
                  onClick={handleCloseDialog}
                  disabled={deploying}
                  className="rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-sm font-medium text-zinc-300 transition hover:bg-white/10 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={
                    deploying ||
                    (!isOpenHostPreDeploy &&
                      (!domain.trim() || (!isUpdate && domainCheck.available === false)))
                  }
                  onClick={() => void handleDeploy()}
                  className="rounded-xl bg-gradient-to-r from-primary to-primary-soft px-4 py-2 text-sm font-semibold text-white shadow-soft-glow transition hover:opacity-95 disabled:opacity-50"
                >
                  {deploying
                    ? isUpdate
                      ? "Redeploying…"
                      : "Deploying…"
                    : isUpdate
                      ? "Redeploy"
                      : "Deploy"}
                </button>
              </DialogFooter>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
