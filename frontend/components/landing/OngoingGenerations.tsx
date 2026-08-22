"use client";

import { Loader2, Square, Play } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useOngoingGenerations } from "@/hooks/useOngoingGenerations";
import { useLandingAuthStore } from "@/stores/landingAuthStore";

function formatRelativeTime(
  startedAt: number | undefined,
  t: (key: string, values?: Record<string, number>) => string,
  locale: string
): string {
  if (!startedAt) return t("justNow");
  const diff = Date.now() - startedAt;
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return t("justNow");
  if (minutes < 60) return t("minutesAgo", { count: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t("hoursAgo", { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 30) return t("daysAgo", { count: days });
  const date = new Date(startedAt);
  return date.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/**
 * Landing-page section listing the user's in-flight generations. The
 * generation keeps running server-side even when the tab/browser is closed;
 * this is how a returning user re-attaches to it (or cancels it on purpose).
 */
export default function OngoingGenerations() {
  const t = useTranslations("ongoingGenerations");
  const tProjects = useTranslations("projects");
  const locale = useLocale();
  const router = useRouter();
  const isAuthenticated = useLandingAuthStore((s) => s.isAuthenticated);
  const { jobs, cancellingId, cancelJob } = useOngoingGenerations();

  if (!isAuthenticated || jobs.length === 0) return null;

  return (
    <section
      aria-label={t("title")}
      className="mx-auto w-full max-w-5xl px-4 pb-16 sm:px-6 md:px-8 lg:px-10"
    >
      <h2 className="mb-4 text-lg font-semibold text-white">{t("title")}</h2>
      <ul className="flex flex-col gap-3">
        {jobs.map((job) => {
          const snippet = job.promptSnippet.trim();
          const isCancelling = cancellingId === job.id;
          return (
            <li
              key={job.id}
              className="flex flex-col gap-3 rounded-xl border border-white/15 bg-background-soft/80 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex items-center gap-2">
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-glow-cyan opacity-75" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-glow-cyan" />
                  </span>
                  <span className="text-xs font-medium uppercase tracking-wide text-glow-cyan">
                    {t("generating")}
                  </span>
                  <span className="text-xs text-zinc-500">
                    {formatRelativeTime(job.startedAt, tProjects, locale)}
                  </span>
                </div>
                <p className="truncate text-sm text-zinc-200">
                  {snippet || t("untitled")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    router.push(`/generation?sandbox=${encodeURIComponent(job.sandboxId)}`)
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-primary via-primary-soft to-primary-accent px-4 py-2 text-sm font-semibold text-white shadow-soft-glow transition hover:opacity-95"
                >
                  <Play className="h-3.5 w-3.5" />
                  {t("continue")}
                </button>
                <button
                  type="button"
                  disabled={isCancelling}
                  onClick={() => {
                    if (window.confirm(t("confirmCancel"))) {
                      void cancelJob(job.id);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-300 transition hover:border-red-400/60 hover:text-red-200 disabled:opacity-50"
                >
                  {isCancelling ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Square className="h-3.5 w-3.5" />
                  )}
                  {t("cancel")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
