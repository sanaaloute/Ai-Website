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
import type { DeadJob } from "@/lib/types";

const PAGE_SIZE = 20;

export default function QueuePage() {
  const queryClient = useQueryClient();
  const { addToast } = useToastStore();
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
        title: `Requeued as job ${result.jobId.slice(0, 8)}...`,
        variant: "success",
      });
    },
    onError: () => {
      addToast({ title: "Failed to requeue job", variant: "error" });
    },
  });

  const dlqColumns = useMemo<ColumnDef<DeadJob>[]>(
    () => [
      {
        accessorKey: "failed_at",
        header: "Failed at",
        cell: ({ getValue }) => new Date(getValue<string>()).toLocaleString(),
      },
      {
        accessorKey: "job_id",
        header: "Job ID",
        cell: ({ getValue }) => {
          const v = getValue<string>();
          return (
            <span className="font-mono text-xs" title={v}>
              {v.slice(0, 8)}...
            </span>
          );
        },
      },
      { accessorKey: "queue", header: "Queue" },
      {
        accessorKey: "error",
        header: "Error",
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
      { accessorKey: "attempts_made", header: "Attempts" },
      {
        accessorKey: "requeued_at",
        header: "Requeued",
        cell: ({ getValue }) => {
          const v = getValue<string | null>();
          return v ? <Badge variant="success">requeued</Badge> : "—";
        },
      },
      {
        id: "actions",
        header: "Actions",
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
              {pending ? "Requeuing..." : "Requeue"}
            </Button>
          );
        },
      },
    ],
    [requeueMutation]
  );

  const pageCount = dlq ? Math.ceil(dlq.total / PAGE_SIZE) : 1;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Queue</h1>
        <p className="text-sm text-muted-foreground">
          Monitor the agent job queue and replay dead-lettered jobs.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KPICard
          title="Waiting"
          value={queue?.counts.waiting ?? 0}
          icon={<Clock className="h-5 w-5" />}
          color="cyan"
        />
        <KPICard
          title="Active"
          value={queue?.counts.active ?? 0}
          icon={<Activity className="h-5 w-5" />}
          color="emerald"
        />
        <KPICard
          title="Failed"
          value={queue?.counts.failed ?? 0}
          icon={<XCircle className="h-5 w-5" />}
          color="amber"
        />
        <KPICard
          title="Delayed"
          value={queue?.counts.delayed ?? 0}
          icon={<Timer className="h-5 w-5" />}
          color="purple"
        />
      </div>

      <ChartCard title={`Dead-letter queue (${dlq?.total ?? 0} jobs)`}>
        {dlqError ? (
          <p className="py-4 text-sm text-red-400">
            Failed to load dead-letter queue.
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
