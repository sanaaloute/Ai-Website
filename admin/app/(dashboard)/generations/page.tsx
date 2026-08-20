"use client";

import { useState, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Legend,
} from "recharts";
import {
  Activity,
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  Percent,
  Coins,
  RotateCcw,
} from "lucide-react";
import { KPICard } from "@/components/dashboard/kpi-card";
import { ChartCard } from "@/components/dashboard/chart-card";
import { DataTable } from "@/components/dashboard/data-table";
import {
  fetchGenerations,
  fetchGenerationMetrics,
  fetchQueueMetrics,
  fetchSandboxInventory,
} from "@/lib/api/client";
import { useTranslation } from "@/lib/i18n";
import type { Generation } from "@/lib/types";

const STATUS_COLORS: Record<string, string> = {
  completed: "#10B981",
  failed: "#EF4444",
  started: "#F59E0B",
  cancelled: "#94A3B8",
  budget_exhausted: "#F97316",
};

export default function GenerationsPage() {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState("");

  const { data: generations, isLoading: generationsLoading } = useQuery({
    queryKey: ["generations", page, statusFilter],
    queryFn: () => fetchGenerations(page, 20, statusFilter),
  });

  const { data: metrics } = useQuery({
    queryKey: ["generation-metrics"],
    queryFn: fetchGenerationMetrics,
  });

  const { data: queue } = useQuery({
    queryKey: ["queue-metrics"],
    queryFn: fetchQueueMetrics,
    refetchInterval: 5000,
  });

  const { data: sandboxes } = useQuery({
    queryKey: ["sandbox-inventory"],
    queryFn: fetchSandboxInventory,
    refetchInterval: 10000,
  });

  const topFailingNodes = metrics?.topFailingNodes ?? [];

  const generationColumns = useMemo<ColumnDef<Generation>[]>(
    () => [
      {
        accessorKey: "createdAt",
        header: t("generations.columns.created"),
        cell: ({ getValue }) => new Date(getValue<string>()).toLocaleString(),
      },
      {
        accessorKey: "userId",
        header: t("generations.columns.user"),
        cell: ({ getValue }) => {
          const v = getValue<string>();
          return `${v.slice(0, 8)}...`;
        },
      },
      { accessorKey: "workflow", header: t("generations.columns.workflow") },
      {
        accessorKey: "status",
        header: t("generations.columns.status"),
        cell: ({ getValue }) => {
          const v = getValue<string>();
          const color = STATUS_COLORS[v] ?? "#94A3B8";
          return (
            <span className="inline-flex items-center gap-1 text-xs font-medium" style={{ color }}>
              {v === "completed" ? <CheckCircle2 className="h-3.5 w-3.5" /> : v === "failed" ? <XCircle className="h-3.5 w-3.5" /> : <Activity className="h-3.5 w-3.5" />}
              {v}
            </span>
          );
        },
      },
      {
        id: "duration",
        header: t("generations.columns.duration"),
        cell: ({ row }) => {
          const started = row.original.startedAt;
          const completed = row.original.completedAt;
          if (!started || !completed) return "—";
          const seconds = Math.round((new Date(completed).getTime() - new Date(started).getTime()) / 1000);
          return seconds > 0 ? `${seconds}s` : "—";
        },
      },
      {
        accessorKey: "error",
        header: t("generations.columns.error"),
        cell: ({ getValue }) => {
          const v = getValue<string | null>();
          return v ? <span className="text-red-400 truncate max-w-[200px] block" title={v}>{v}</span> : "—";
        },
      },
    ],
    [t]
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">
          {t("generations.title")}
        </h1>
        <p className="text-sm text-muted-foreground">
          {t("generations.subtitle")}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KPICard
          title={t("generations.kpi.total30d")}
          value={metrics?.total ?? 0}
          icon={<Activity className="h-5 w-5" />}
          color="cyan"
        />
        <KPICard
          title={t("generations.kpi.completed")}
          value={metrics?.completed ?? 0}
          icon={<CheckCircle2 className="h-5 w-5" />}
          color="emerald"
        />
        <KPICard
          title={t("generations.kpi.failed")}
          value={metrics?.failed ?? 0}
          icon={<XCircle className="h-5 w-5" />}
          color="amber"
        />
        <KPICard
          title={t("generations.kpi.avgDuration")}
          value={metrics?.avgDurationSeconds ?? 0}
          icon={<Clock className="h-5 w-5" />}
          color="purple"
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KPICard
          title={t("generations.kpi.successRate24h")}
          value={metrics?.successRate?.last24h ?? null}
          isPercent
          icon={<Percent className="h-5 w-5" />}
          color="emerald"
        />
        <KPICard
          title={t("generations.kpi.successRate7d")}
          value={metrics?.successRate?.last7d ?? null}
          isPercent
          icon={<Percent className="h-5 w-5" />}
          color="cyan"
        />
        <KPICard
          title={t("generations.kpi.avgTokens")}
          value={metrics?.avgTotalTokens ?? 0}
          icon={<Coins className="h-5 w-5" />}
          color="purple"
        />
        <KPICard
          title={t("generations.kpi.retryRate")}
          value={metrics?.retryRate ?? 0}
          isPercent
          icon={<RotateCcw className="h-5 w-5" />}
          color="amber"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard title={t("generations.charts.dailyTrend")}>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={metrics?.dailyTrend ?? []}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis dataKey="date" stroke="#94A3B8" fontSize={12} />
              <YAxis stroke="#94A3B8" fontSize={12} />
              <Tooltip
                contentStyle={{ backgroundColor: "#0F172A", borderColor: "#334155" }}
                labelStyle={{ color: "#E2E8F0" }}
              />
              <Legend />
              <Line type="monotone" dataKey="total" name={t("generations.series.total")} stroke="#00E5FF" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="completed" name={t("generations.series.completed")} stroke="#10B981" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="failed" name={t("generations.series.failed")} stroke="#EF4444" strokeWidth={2} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>

        <ChartCard title={t("generations.charts.queueState")}>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart
              data={[
                { name: t("generations.queueStates.waiting"), value: queue?.counts.waiting ?? 0 },
                { name: t("generations.queueStates.active"), value: queue?.counts.active ?? 0 },
                { name: t("generations.queueStates.completed"), value: queue?.counts.completed ?? 0 },
                { name: t("generations.queueStates.failed"), value: queue?.counts.failed ?? 0 },
                { name: t("generations.queueStates.delayed"), value: queue?.counts.delayed ?? 0 },
              ]}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis dataKey="name" stroke="#94A3B8" fontSize={12} />
              <YAxis stroke="#94A3B8" fontSize={12} />
              <Tooltip
                contentStyle={{ backgroundColor: "#0F172A", borderColor: "#334155" }}
                labelStyle={{ color: "#E2E8F0" }}
              />
              <Bar dataKey="value" fill="#00E5FF" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>

      <ChartCard title={t("generations.charts.topFailingNodes", { seconds: Math.round((metrics?.p95DurationMs ?? 0) / 1000) })}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs uppercase text-muted-foreground border-b border-white/5">
              <tr>
                <th className="py-2 pr-4">{t("generations.failingNodes.node")}</th>
                <th className="py-2 pr-4">{t("generations.failingNodes.attempts")}</th>
                <th className="py-2 pr-4">{t("generations.failingNodes.failures")}</th>
                <th className="py-2">{t("generations.failingNodes.failureRate")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {topFailingNodes.length ? (
                topFailingNodes.map((n) => (
                  <tr key={n.node}>
                    <td className="py-2 pr-4 font-mono text-xs">{n.node}</td>
                    <td className="py-2 pr-4">{n.attempts}</td>
                    <td className="py-2 pr-4">{n.failures}</td>
                    <td className="py-2">
                      <span className={n.failureRate > 10 ? "text-red-400" : "text-muted-foreground"}>
                        {n.failureRate}%
                      </span>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={4} className="py-4 text-muted-foreground">{t("generations.failingNodes.empty")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </ChartCard>

      <ChartCard title={t("generations.charts.sandboxes", { healthy: sandboxes?.healthy ?? 0, total: sandboxes?.total ?? 0 })}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="text-xs uppercase text-muted-foreground border-b border-white/5">
              <tr>
                <th className="py-2 pr-4">{t("generations.sandboxes.id")}</th>
                <th className="py-2 pr-4">{t("generations.sandboxes.created")}</th>
                <th className="py-2 pr-4">{t("generations.sandboxes.expiresIn")}</th>
                <th className="py-2 pr-4">{t("generations.sandboxes.renewing")}</th>
                <th className="py-2">{t("generations.sandboxes.health")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {sandboxes?.items.length ? (
                sandboxes.items.map((s) => (
                  <tr key={s.sandboxId}>
                    <td className="py-2 pr-4 font-mono text-xs">{s.sandboxId}</td>
                    <td className="py-2 pr-4">{new Date(s.createdAt).toLocaleString()}</td>
                    <td className="py-2 pr-4">{s.expiresInMinutes}m</td>
                    <td className="py-2 pr-4">{s.renewing ? t("generations.sandboxes.yes") : t("generations.sandboxes.no")}</td>
                    <td className="py-2">
                      {s.healthy ? (
                        <span className="inline-flex items-center gap-1 text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> {t("generations.sandboxes.healthy")}</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-400"><AlertCircle className="h-3.5 w-3.5" /> {t("generations.sandboxes.unhealthy")}</span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={5} className="py-4 text-muted-foreground">{t("generations.sandboxes.empty")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </ChartCard>

      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <label className="text-sm text-muted-foreground">{t("generations.filter.label")}</label>
          <select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            className="rounded-md border border-white/10 bg-background px-3 py-1.5 text-sm text-white"
          >
            <option value="">{t("generations.filter.all")}</option>
            <option value="started">{t("generations.filter.started")}</option>
            <option value="completed">{t("generations.filter.completed")}</option>
            <option value="failed">{t("generations.filter.failed")}</option>
            <option value="cancelled">{t("generations.filter.cancelled")}</option>
            <option value="budget_exhausted">{t("generations.filter.budgetExhausted")}</option>
          </select>
        </div>

        <DataTable
          columns={generationColumns}
          data={generations?.data ?? []}
          loading={generationsLoading}
          pageIndex={page - 1}
          pageSize={20}
          pageCount={generations ? Math.ceil(generations.total / generations.limit) : 1}
          totalRows={generations?.total}
          onPageChange={(idx) => setPage(idx + 1)}
        />
      </div>
    </div>
  );
}
