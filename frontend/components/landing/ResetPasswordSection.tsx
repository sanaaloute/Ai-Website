"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Lock, Loader2, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import LanguageSwitcher from "@/components/landing/LanguageSwitcher";
import { confirmPasswordReset } from "@/lib/api/client";

interface RecoveryParams {
  accessToken?: string;
  refreshToken?: string;
  code?: string;
  errorDescription?: string;
}

/**
 * Supabase recovery links land on the redirectTo URL with either the session
 * tokens in the hash (implicit flow: #access_token=...&type=recovery) or a
 * `code` query param (PKCE flow). Expired/invalid links carry hash `error`s.
 */
function parseRecoveryParams(): RecoveryParams {
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const query = new URLSearchParams(window.location.search);
  return {
    accessToken: hash.get("access_token") ?? undefined,
    refreshToken: hash.get("refresh_token") ?? undefined,
    code: query.get("code") ?? undefined,
    errorDescription: hash.get("error_description") ?? undefined,
  };
}

export default function ResetPasswordSection() {
  const t = useTranslations("resetPassword");
  // This section is loaded with ssr:false (see the page), so the URL is
  // readable directly during the first client render.
  const [params] = useState<RecoveryParams>(() => parseRecoveryParams());
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [isSuccessMessage, setIsSuccessMessage] = useState(false);

  useEffect(() => {
    // Scrub the recovery tokens from the URL so they cannot leak via
    // history, referrer, or a subsequent navigation.
    if (window.location.hash || window.location.search) {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  const hasRecoveryParams = !!((params.accessToken || params.code) && !params.errorDescription);

  const handleSubmit = async () => {
    if (password.length < 6) {
      setIsSuccessMessage(false);
      setMessage(t("passwordTooShort"));
      return;
    }
    if (password !== confirmPassword) {
      setIsSuccessMessage(false);
      setMessage(t("passwordMismatch"));
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const result = await confirmPasswordReset({
        password,
        accessToken: params.accessToken,
        refreshToken: params.refreshToken,
        code: params.code,
      });
      if (!result.ok) {
        setIsSuccessMessage(false);
        setMessage(result.error || t("genericError"));
      } else {
        setIsSuccessMessage(true);
        setMessage(t("success"));
      }
    } catch {
      setIsSuccessMessage(false);
      setMessage(t("genericError"));
    } finally {
      setLoading(false);
    }
  };

  const inputClassName =
    "w-full rounded-xl border border-white/10 bg-background/60 py-2.5 pl-9 pr-3 text-sm text-white outline-none placeholder:text-zinc-500 focus:border-primary/50";

  return (
    <section className="flex w-full flex-col items-center justify-center">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: "easeOut" }}
        className="flex w-full flex-col items-center"
      >
        {/* Logo */}
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary text-white shadow-soft-glow">
          <Sparkles size={22} />
        </div>

        {/* Title */}
        <h1 className="mt-4 text-2xl font-semibold text-white">{t("title")}</h1>
        <p className="mt-1 text-sm text-zinc-400">{t("subtitle")}</p>

        {/* Card */}
        <div className="mt-6 w-full max-w-sm rounded-2xl border border-white/10 bg-background-soft/80 p-5 shadow-2xl backdrop-blur-2xl">
          <div className="mb-3 flex justify-end">
            <LanguageSwitcher />
          </div>

          {hasRecoveryParams ? (
            <div className="flex flex-col gap-4">
              <div className="space-y-1">
                <label className="text-sm font-medium text-zinc-200">{t("passwordLabel")}</label>
                <div className="relative">
                  <Lock
                    size={16}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                  />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className={inputClassName}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-sm font-medium text-zinc-200">
                  {t("confirmPasswordLabel")}
                </label>
                <div className="relative">
                  <Lock
                    size={16}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                  />
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className={inputClassName}
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={handleSubmit}
                disabled={loading || !password || !confirmPassword || isSuccessMessage}
                className="mt-1 w-full rounded-xl bg-primary py-2.5 text-sm font-semibold text-white transition hover:bg-primary/90 disabled:opacity-50"
              >
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <Loader2 size={16} className="animate-spin" />
                    {t("pleaseWait")}
                  </span>
                ) : (
                  t("submit")
                )}
              </button>

              {message && (
                <div
                  className={`rounded-xl border px-3 py-2 text-sm ${
                    isSuccessMessage
                      ? "border-green-500/40 bg-green-500/10 text-green-200"
                      : "border-red-500/40 bg-red-500/10 text-red-200"
                  }`}
                >
                  {message}
                </div>
              )}

              <div className="flex items-center justify-center text-sm">
                <Link href="/login" className="font-medium text-primary transition hover:text-white">
                  {t("backToLogin")}
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-4">
              <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                {t("invalidLink")}
              </div>
              <div className="flex items-center justify-center text-sm">
                <Link href="/login" className="font-medium text-primary transition hover:text-white">
                  {t("backToLogin")}
                </Link>
              </div>
            </div>
          )}
        </div>
      </motion.div>
    </section>
  );
}
