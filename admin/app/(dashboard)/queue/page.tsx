"use client";

import { useState, useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Clock,
  Activity,
  XCircle,
  Timer,
  RotateCcw,
} from "lucide-react";
import { KPICard } from "@/components/dashboard/kpi-card";
import { ChartCard } from "@/components/dashboard/chart-card";
import { DataTable } from "@/components/dashboard/data-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  fetchQueueMetrics,
  fetchDlqJobs,
  requeueDlqJob,
} from "@/lib/api/client";
import { useToastStore } from "@/store/ui-store";
import { useTranslation } from "@/lib/i18n";
import type { DeadJob } from "@/lib/types";

const PAGE_SIZE = 20;

export default function QueuePage() {
  const queryClient = useQueryClient();
  const { addToast } = useToastStore();
  const { t } = useTranslation();
  const [page, setPage] = useState(0);

  const { data: queue } = useQuery({
    queryKey: ["queue-metrics"],
    queryFn: fetchQueueMetrics,
    refetchInterval: 5000,
  });

  const {
    data: dlq,
    isLoading: dlqLoading,
    isError: dlqError,
  } = useQuery({
    queryKey: ["dlq", page],
    queryFn: () => fetchDlqJobs(PAGE_SIZE, page * PAGE_SIZE),
  });

  const requeueMutation = useMutation({
    mutationFn: requeueDlqJob,
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["dlq"] });
      addToast({
        title: t("queue.toast.requeued", { jobId: result.jobId.slice(0, 8) }),
        variant: "success",
      });
    },
    onError: () => {
      addToast({ title: t("queue.toast.requeueFailed"), variant: "error" });
    },
  });

  const dlqColumns = useMemo<ColumnDef<DeadJob>[]>(
    () => [
      {
        accessorKey: "failed_at",
        header: t("queue.dlq.columns.failedAt"),
        cell: ({ getValue }) => new Date(getValue<string>()).toLocaleString(),
      },
      {
        accessorKey: "job_id",
        header: t("queue.dlq.columns.jobId"),
        cell: ({ getValue }) => {
          const v = getValue<string>();
          return (
            <span className="font-mono text-xs" title={v}>
              {v.slice(0, 8)}...
            </span>
          );
        },
      },
      { accessorKey: "queue", header: t("queue.dlq.columns.queue") },
      {
        accessorKey: "error",
        header: t("queue.dlq.columns.error"),
        cell: ({ getValue }) => {
          const v = getValue<string>();
          return (
            <span
              className="text-red-400 truncate max-w-[240px] block"
              title={v}
            >
              {v}
            </span>
          );
        },
      },
      { accessorKey: "attempts_made", header: t("queue.dlq.columns.attempts") },
      {
        accessorKey: "requeued_at",
        header: t("queue.dlq.columns.requeued"),
        cell: ({ getValue }) => {
          const v = getValue<string | null>();
          return v ? <Badge variant="success">{t("queue.dlq.requeuedBadge")}</Badge> : "—";
        },
      },
      {
        id: "actions",
        header: t("queue.dlq.columns.actions"),
        cell: ({ row }) => {
          const job = row.original;
          const alreadyRequeued = !!job.requeued_at;
          const pending =
            requeueMutation.isPending && requeueMutation.variables === job.id;
          return (
            <Button
              variant="ghost"
              size="sm"
              disabled={alreadyRequeued || pending}
              onClick={() => requeueMutation.mutate(job.id)}
            >
              <RotateCcw className="h-3.5 w-3.5 text-cyan" />
              {pending ? t("queue.dlq.requeuing") : t("queue.dlq.requeue")}
            </Button>
          );
        },
      },
    ],
    [requeueMutation, t]
  );

  const pageCount = dlq ? Math.ceil(dlq.total / PAGE_SIZE) : 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">{t("queue.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("queue.subtitle")}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KPICard
          title={t("queue.kpi.waiting")}
          value={queue?.counts.waiting ?? 0}
          icon={<Clock className="h-5 w-5" />}
          color="cyan"
        />
        <KPICard
          title={t("queue.kpi.active")}
          value={queue?.counts.active ?? 0}
          icon={<Activity className="h-5 w-5" />}
          color="emerald"
        />
        <KPICard
          title={t("queue.kpi.failed")}
          value={queue?.counts.failed ?? 0}
          icon={<XCircle className="h-5 w-5" />}
          color="amber"
        />
        <KPICard
          title={t("queue.kpi.delayed")}
          value={queue?.counts.delayed ?? 0}
          icon={<Timer className="h-5 w-5" />}
          color="purple"
        />
      </div>

      <ChartCard title={t("queue.dlq.title", { count: dlq?.total ?? 0 })}>
        {dlqError ? (
          <p className="py-4 text-sm text-red-400">
            {t("queue.dlq.loadFailed")}
          </p>
        ) : (
          <DataTable
            columns={dlqColumns}
            data={dlq?.data ?? []}
            loading={dlqLoading}
            pageIndex={page}
            pageSize={PAGE_SIZE}
            pageCount={pageCount}
            totalRows={dlq?.total}
            onPageChange={setPage}
          />
        )}
      </ChartCard>
    </div>
  );
}
