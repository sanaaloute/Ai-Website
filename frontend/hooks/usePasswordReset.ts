"use client";

import { useCallback, useState } from "react";
import { useLocale } from "next-intl";
import { requestPasswordReset } from "@/lib/api/client";

export function usePasswordReset() {
  const locale = useLocale();
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = useCallback(async (email: string, redirectTo?: string) => {
    setLoading(true);
    setError(null);
    setSent(false);
    try {
      // The backend forwards redirectTo to Supabase resetPasswordForEmail, so
      // point the recovery link at the localized confirm page by default.
      const target = redirectTo ?? `${window.location.origin}/${locale}/reset-password`;
      const result = await requestPasswordReset({ email, redirectTo: target });
      if (!result.ok) {
        setError(result.error || "Failed to send password reset email.");
        return false;
      }
      setSent(true);
      return true;
    } catch {
      setError("Network error sending password reset email.");
      return false;
    } finally {
      setLoading(false);
    }
  }, [locale]);

  return { loading, sent, error, reset };
}
