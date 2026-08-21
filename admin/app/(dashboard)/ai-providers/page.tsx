"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Cpu,
  KeyRound,
  ListChecks,
  ListOrdered,
  Plus,
  RotateCcw,
  Save,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  clearAiProviderKey,
  getAiProviders,
  getAiRoleModels,
  resetAiProviderModels,
  resetAiRoleModels,
  saveAiProviderKey,
  saveAiProviderModels,
  saveAiRoleModels,
  setAiProviderPriority,
} from "@/lib/api/client";
import { useToastStore } from "@/store/ui-store";
import { useTranslation } from "@/lib/i18n";
import type { AiProviderConfig, AiProviderId, AiRoleModels, AiTaskRole } from "@/lib/types";

const ROLES: AiTaskRole[] = ["reasoning", "code", "review", "fast"];
const PRIORITIES = [1, 2, 3, 4];

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export default function AiProvidersPage() {
  const queryClient = useQueryClient();
  const { addToast } = useToastStore();
  const { t } = useTranslation();

  const providersQuery = useQuery({
    queryKey: ["ai-providers"],
    queryFn: getAiProviders,
  });
  const rolesQuery = useQuery({
    queryKey: ["ai-role-models"],
    queryFn: getAiRoleModels,
  });

  const providers = useMemo(
    () => [...(providersQuery.data?.providers ?? [])].sort((a, b) => a.priority - b.priority),
    [providersQuery.data]
  );
  const serverRoles = rolesQuery.data?.roles;
  const roleSources = rolesQuery.data?.sources ?? {};

  // Local editable drafts. A draft entry only exists once the user edits (or a
  // mutation confirms) that list; until then the UI falls back to server data,
  // so refetches never clobber unsaved edits elsewhere.
  const [keyInputs, setKeyInputs] = useState<Record<string, string>>({});
  const [keyWarnings, setKeyWarnings] = useState<Record<string, string>>({});
  const [modelDrafts, setModelDrafts] = useState<Record<string, string[]>>({});
  const [modelInputs, setModelInputs] = useState<Record<string, string>>({});
  const [roleDrafts, setRoleDrafts] = useState<Partial<AiRoleModels>>({});
  const [roleInputs, setRoleInputs] = useState<Record<string, string>>({});

  const providerModels = (providerId: string): string[] =>
    modelDrafts[providerId] ??
    providers.find((p) => p.id === providerId)?.models ??
    [];

  const roleModels = (role: AiTaskRole): string[] =>
    roleDrafts[role] ?? serverRoles?.[role] ?? [];

  const invalidateProviders = () =>
    queryClient.invalidateQueries({ queryKey: ["ai-providers"] });
  const invalidateRoles = () =>
    queryClient.invalidateQueries({ queryKey: ["ai-role-models"] });

  // ─── Mutations ────────────────────────────────────────────────────

  const priorityMutation = useMutation({
    mutationFn: (order: string[]) => setAiProviderPriority(order),
    onSuccess: () => {
      invalidateProviders();
      addToast({ title: t("aiProviders.toast.prioritySaved"), variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: t("aiProviders.toast.prioritySaveFailed"),
        description: errorMessage(err),
        variant: "error",
      });
    },
  });

  const saveKeyMutation = useMutation({
    mutationFn: ({ provider, apiKey }: { provider: string; apiKey: string }) =>
      saveAiProviderKey(provider, apiKey),
    onSuccess: (result, vars) => {
      setKeyInputs((prev) => ({ ...prev, [vars.provider]: "" }));
      setKeyWarnings((prev) => {
        const next = { ...prev };
        if (result.validationWarning) next[vars.provider] = result.validationWarning;
        else delete next[vars.provider];
        return next;
      });
      invalidateProviders();
      addToast({ title: t("aiProviders.toast.keySaved"), variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: t("aiProviders.toast.keySaveFailed"),
        description: errorMessage(err),
        variant: "error",
      });
    },
  });

  const clearKeyMutation = useMutation({
    mutationFn: (provider: string) => clearAiProviderKey(provider),
    onSuccess: (_result, provider) => {
      setKeyWarnings((prev) => {
        const next = { ...prev };
        delete next[provider];
        return next;
      });
      invalidateProviders();
      addToast({ title: t("aiProviders.toast.keyCleared"), variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: t("aiProviders.toast.keyClearFailed"),
        description: errorMessage(err),
        variant: "error",
      });
    },
  });

  const saveModelsMutation = useMutation({
    mutationFn: ({ provider, models }: { provider: string; models: string[] }) =>
      saveAiProviderModels(provider, models),
    onSuccess: (result, vars) => {
      setModelDrafts((prev) => ({ ...prev, [vars.provider]: [...result.models] }));
      invalidateProviders();
      addToast({ title: t("aiProviders.toast.modelsSaved"), variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: t("aiProviders.toast.modelsSaveFailed"),
        description: errorMessage(err),
        variant: "error",
      });
    },
  });

  const resetModelsMutation = useMutation({
    mutationFn: (provider: string) => resetAiProviderModels(provider),
    onSuccess: (result, provider) => {
      setModelDrafts((prev) => ({ ...prev, [provider]: [...result.models] }));
      invalidateProviders();
      addToast({ title: t("aiProviders.toast.modelsReset"), variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: t("aiProviders.toast.modelsResetFailed"),
        description: errorMessage(err),
        variant: "error",
      });
    },
  });

  const saveRoleMutation = useMutation({
    mutationFn: ({ role, models }: { role: AiTaskRole; models: string[] }) =>
      saveAiRoleModels(role, models),
    onSuccess: (result, vars) => {
      setRoleDrafts((prev) => ({ ...prev, [vars.role]: [...result.models] }));
      invalidateRoles();
      addToast({ title: t("aiProviders.toast.roleSaved"), variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: t("aiProviders.toast.roleSaveFailed"),
        description: errorMessage(err),
        variant: "error",
      });
    },
  });

  const resetRoleMutation = useMutation({
    mutationFn: (role: AiTaskRole) => resetAiRoleModels(role),
    onSuccess: (result, role) => {
      setRoleDrafts((prev) => ({ ...prev, [role]: [...result.models] }));
      invalidateRoles();
      addToast({ title: t("aiProviders.toast.roleReset"), variant: "success" });
    },
    onError: (err) => {
      addToast({
        title: t("aiProviders.toast.roleResetFailed"),
        description: errorMessage(err),
        variant: "error",
      });
    },
  });

  // ─── Handlers ─────────────────────────────────────────────────────

  const handlePriorityChange = (providerId: AiProviderId, newPriority: number) => {
    const order: string[] = providers.map((p) => p.id);
    const from = order.indexOf(providerId);
    if (from === -1) return;
    order.splice(from, 1);
    order.splice(newPriority - 1, 0, providerId);
    priorityMutation.mutate(order);
  };

  const addModel = (providerId: string) => {
    const value = (modelInputs[providerId] ?? "").trim();
    if (!value) return;
    setModelDrafts((prev) => {
      const list = prev[providerId] ?? providerModels(providerId);
      if (list.includes(value)) return prev;
      return { ...prev, [providerId]: [...list, value] };
    });
    setModelInputs((prev) => ({ ...prev, [providerId]: "" }));
  };

  const removeModel = (providerId: string, index: number) => {
    setModelDrafts((prev) => ({
      ...prev,
      [providerId]: (prev[providerId] ?? providerModels(providerId)).filter(
        (_, i) => i !== index
      ),
    }));
  };

  const addRoleModel = (role: AiTaskRole) => {
    const value = (roleInputs[role] ?? "").trim();
    if (!value) return;
    setRoleDrafts((prev) => {
      const list = prev[role] ?? roleModels(role);
      if (list.includes(value)) return prev;
      return { ...prev, [role]: [...list, value] };
    });
    setRoleInputs((prev) => ({ ...prev, [role]: "" }));
  };

  const removeRoleModel = (role: AiTaskRole, index: number) => {
    setRoleDrafts((prev) => ({
      ...prev,
      [role]: (prev[role] ?? roleModels(role)).filter((_, i) => i !== index),
    }));
  };

  const moveRoleModel = (role: AiTaskRole, index: number, dir: -1 | 1) => {
    setRoleDrafts((prev) => {
      const list = [...(prev[role] ?? roleModels(role))];
      const target = index + dir;
      if (target < 0 || target >= list.length) return prev;
      [list[index], list[target]] = [list[target], list[index]];
      return { ...prev, [role]: list };
    });
  };

  // ─── Render helpers ───────────────────────────────────────────────

  const keySourceBadge = (p: AiProviderConfig) => {
    if (!p.hasKey) {
      return <Badge variant="outline">{t("aiProviders.providers.source.notSet")}</Badge>;
    }
    if (p.keySource === "db") {
      return <Badge variant="default">{t("aiProviders.providers.source.dashboard")}</Badge>;
    }
    return <Badge variant="secondary">{t("aiProviders.providers.source.env")}</Badge>;
  };

  const isLoading = providersQuery.isLoading || rolesQuery.isLoading;
  const isError = providersQuery.isError || rolesQuery.isError;

  if (isLoading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {t("aiProviders.title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("aiProviders.subtitle")}</p>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {PRIORITIES.map((n) => (
            <Skeleton key={n} className="h-56 rounded-2xl" />
          ))}
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            {t("aiProviders.title")}
          </h1>
          <p className="text-sm text-muted-foreground">{t("aiProviders.subtitle")}</p>
        </div>
        <p className="text-sm text-red-400">{t("aiProviders.loadError")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          {t("aiProviders.title")}
        </h1>
        <p className="text-sm text-muted-foreground">{t("aiProviders.subtitle")}</p>
      </div>

      {/* Providers */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-cyan" />
          <h2 className="text-base font-medium text-foreground">
            {t("aiProviders.sections.providers")}
          </h2>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {providers.map((p, index) => {
            const keyValue = keyInputs[p.id] ?? "";
            const savingKey =
              saveKeyMutation.isPending && saveKeyMutation.variables?.provider === p.id;
            const clearingKey =
              clearKeyMutation.isPending && clearKeyMutation.variables === p.id;
            return (
              <motion.div
                key={p.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: index * 0.05 }}
                className="glass rounded-2xl p-6 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <h3 className="text-base font-medium text-foreground">{p.label}</h3>
                    <p className="text-xs font-mono text-muted-foreground">{p.baseUrl}</p>
                  </div>
                  {keySourceBadge(p)}
                </div>
                <Separator />

                <div className="flex items-center justify-between gap-3">
                  <Label className="text-sm">{t("aiProviders.providers.priority")}</Label>
                  <Select
                    value={String(index + 1)}
                    onValueChange={(v) => handlePriorityChange(p.id, Number(v))}
                    disabled={priorityMutation.isPending}
                  >
                    <SelectTrigger className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRIORITIES.map((n) => (
                        <SelectItem key={n} value={String(n)}>
                          {t(`aiProviders.providers.positions.p${n}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label className="text-sm">{t("aiProviders.providers.apiKey")}</Label>
                  <Input
                    type="password"
                    autoComplete="off"
                    value={keyValue}
                    onChange={(e) =>
                      setKeyInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                    placeholder={
                      p.hasKey && p.keyPreview
                        ? t("aiProviders.providers.keyPlaceholderSet", {
                            preview: p.keyPreview,
                          })
                        : t("aiProviders.providers.keyPlaceholderUnset")
                    }
                  />
                  {keyWarnings[p.id] && (
                    <p className="flex items-start gap-1.5 text-xs text-amber-400">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {keyWarnings[p.id]}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      disabled={!keyValue.trim() || savingKey || clearingKey}
                      onClick={() =>
                        saveKeyMutation.mutate({ provider: p.id, apiKey: keyValue.trim() })
                      }
                    >
                      <Save className="h-3.5 w-3.5" />
                      {savingKey
                        ? t("aiProviders.providers.saving")
                        : t("aiProviders.providers.save")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={p.keySource !== "db" || savingKey || clearingKey}
                      onClick={() => clearKeyMutation.mutate(p.id)}
                    >
                      <X className="h-3.5 w-3.5" />
                      {clearingKey
                        ? t("aiProviders.providers.clearing")
                        : t("aiProviders.providers.clear")}
                    </Button>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* Provider models */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <ListOrdered className="h-5 w-5 text-purple" />
          <h2 className="text-base font-medium text-foreground">
            {t("aiProviders.sections.models")}
          </h2>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          {providers.map((p, index) => {
            const draft = modelDrafts[p.id] ?? p.models;
            const dirty = JSON.stringify(draft) !== JSON.stringify(p.models);
            const customized =
              JSON.stringify(p.models) !== JSON.stringify(p.defaultModels);
            const savingModels =
              saveModelsMutation.isPending &&
              saveModelsMutation.variables?.provider === p.id;
            const resettingModels =
              resetModelsMutation.isPending && resetModelsMutation.variables === p.id;
            return (
              <motion.div
                key={p.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 + index * 0.05 }}
                className="glass rounded-2xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-base font-medium text-foreground">{p.label}</h3>
                  {customized && (
                    <Badge variant="warning">{t("aiProviders.models.customized")}</Badge>
                  )}
                </div>
                <Separator />

                <div className="flex flex-wrap gap-2">
                  {draft.length ? (
                    draft.map((model, i) => (
                      <Badge key={`${model}-${i}`} variant="outline" className="gap-1.5">
                        <span className="font-mono">{model}</span>
                        <button
                          type="button"
                          aria-label={t("aiProviders.taskModels.remove")}
                          onClick={() => removeModel(p.id, i)}
                          className="text-muted-foreground hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    ))
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {t("aiProviders.models.empty")}
                    </p>
                  )}
                </div>

                <div className="flex gap-2">
                  <Input
                    value={modelInputs[p.id] ?? ""}
                    onChange={(e) =>
                      setModelInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addModel(p.id);
                      }
                    }}
                    placeholder={t("aiProviders.models.addPlaceholder")}
                    className="font-mono"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!(modelInputs[p.id] ?? "").trim()}
                    onClick={() => addModel(p.id)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t("aiProviders.models.add")}
                  </Button>
                </div>

                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={!dirty || !draft.length || savingModels || resettingModels}
                    onClick={() =>
                      saveModelsMutation.mutate({ provider: p.id, models: draft })
                    }
                  >
                    <Save className="h-3.5 w-3.5" />
                    {t("aiProviders.models.save")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!customized || savingModels || resettingModels}
                    onClick={() => resetModelsMutation.mutate(p.id)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("aiProviders.models.resetToDefaults")}
                  </Button>
                </div>
              </motion.div>
            );
          })}
        </div>
      </section>

      {/* Task models */}
      <section className="space-y-4">
        <div className="flex items-center gap-2">
          <ListChecks className="h-5 w-5 text-emerald-400" />
          <h2 className="text-base font-medium text-foreground">
            {t("aiProviders.sections.taskModels")}
          </h2>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("aiProviders.taskModels.helper")}
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          {ROLES.map((role, index) => {
            const serverList = serverRoles?.[role] ?? [];
            const draft = roleDrafts[role] ?? serverList;
            const dirty = JSON.stringify(draft) !== JSON.stringify(serverList);
            const source = roleSources[role] ?? "default";
            const savingRole =
              saveRoleMutation.isPending && saveRoleMutation.variables?.role === role;
            const resettingRole =
              resetRoleMutation.isPending && resetRoleMutation.variables === role;
            return (
              <motion.div
                key={role}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.2 + index * 0.05 }}
                className="glass rounded-2xl p-6 space-y-4"
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-base font-medium text-foreground">
                    {t(`aiProviders.taskModels.roles.${role}`)}
                  </h3>
                  {source === "db" ? (
                    <Badge variant="default">
                      {t("aiProviders.taskModels.source.custom")}
                    </Badge>
                  ) : (
                    <Badge variant="outline">
                      {t("aiProviders.taskModels.source.default")}
                    </Badge>
                  )}
                </div>
                <Separator />

                <div className="space-y-1.5">
                  {draft.length ? (
                    draft.map((model, i) => (
                      <div
                        key={`${model}-${i}`}
                        className="flex items-center gap-2 rounded-lg border border-white/5 bg-white/5 px-3 py-1.5"
                      >
                        <Cpu className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="flex-1 truncate font-mono text-xs text-foreground">
                          {model}
                        </span>
                        <button
                          type="button"
                          aria-label={t("aiProviders.taskModels.moveUp")}
                          disabled={i === 0}
                          onClick={() => moveRoleModel(role, i, -1)}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors cursor-pointer"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={t("aiProviders.taskModels.moveDown")}
                          disabled={i === draft.length - 1}
                          onClick={() => moveRoleModel(role, i, 1)}
                          className="text-muted-foreground hover:text-foreground disabled:opacity-30 transition-colors cursor-pointer"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label={t("aiProviders.taskModels.remove")}
                          onClick={() => removeRoleModel(role, i)}
                          className="text-muted-foreground hover:text-red-400 transition-colors cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {t("aiProviders.taskModels.empty")}
                    </p>
                  )}
                </div>

                <div className="flex gap-2">
                  <Input
                    value={roleInputs[role] ?? ""}
                    onChange={(e) =>
                      setRoleInputs((prev) => ({ ...prev, [role]: e.target.value }))
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addRoleModel(role);
                      }
                    }}
                    placeholder={t("aiProviders.models.addPlaceholder")}
                    className="font-mono"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!(roleInputs[role] ?? "").trim()}
                    onClick={() => addRoleModel(role)}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {t("aiProviders.models.add")}
                  </Button>
                </div>

                <div className="flex gap-2">
                  <Button
                    size="sm"
                    disabled={!dirty || !draft.length || savingRole || resettingRole}
                    onClick={() => saveRoleMutation.mutate({ role, models: draft })}
                  >
                    <Save className="h-3.5 w-3.5" />
                    {t("aiProviders.models.save")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={source !== "db" || savingRole || resettingRole}
                    onClick={() => resetRoleMutation.mutate(role)}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {t("aiProviders.models.resetToDefaults")}
                  </Button>
                </div>
              </motion.div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
