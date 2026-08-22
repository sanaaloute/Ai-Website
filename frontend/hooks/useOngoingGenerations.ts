import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelAgentJob,
  listOngoingAgentJobs,
  type OngoingAgentJob,
} from '@/lib/api/client';
import { useLandingAuthStore } from '@/stores/landingAuthStore';

const POLL_INTERVAL_MS = 20_000;

/**
 * Tracks the user's non-terminal generation jobs so the landing page can
 * surface them after a tab close, browser crash, or network drop. The
 * generation itself keeps running server-side; this hook is how the user
 * finds it again.
 */
export function useOngoingGenerations() {
  const isAuthenticated = useLandingAuthStore((s) => s.isAuthenticated);
  const [jobs, setJobs] = useState<OngoingAgentJob[]>([]);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestSeq = ++requestSeqRef.current;
    try {
      const result = await listOngoingAgentJobs();
      if (requestSeq !== requestSeqRef.current) return;
      if (result.ok && result.data.success) {
        setJobs(Array.isArray(result.data.jobs) ? result.data.jobs : []);
      }
    } catch {
      // Transient network/auth failures are fine — the next poll retries.
    }
  }, []);

  // Data fetch on mount + polling interval: setState happens only in async
  // callbacks, but the rule flags the synchronous `refresh()` call site.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (!isAuthenticated) return;
    void refresh();
    const interval = setInterval(() => void refresh(), POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isAuthenticated, refresh]);
  /* eslint-enable react-hooks/set-state-in-effect */

  const cancelJob = useCallback(
    async (jobId: string) => {
      setCancellingId(jobId);
      try {
        await cancelAgentJob(jobId);
      } catch {
        // Best-effort; the refresh below reconciles the actual state.
      } finally {
        setCancellingId(null);
        await refresh();
      }
    },
    [refresh]
  );

  // Never surface jobs from a previous login session once signed out.
  return { jobs: isAuthenticated ? jobs : [], cancellingId, cancelJob, refresh };
}
