"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { motion } from "framer-motion";
import {
  ArrowUp,
  Loader2,
  Shuffle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  pickRandomIdeas,
  type PromptIdea
} from "@/lib/promptIdeas";
import { createAgentSession } from "@/lib/api/client";
import { getCurrentUser, type AuthUser } from "@/lib/auth/backendAuth";
import { useLandingAuthStore } from "@/stores/landingAuthStore";

async function preflightAuth(): Promise<AuthUser | null> {
  return getCurrentUser().catch((err) => {
    console.error("[preflightAuth] getCurrentUser failed", err);
    return null;
  });
}

export default function PromptInput() {
  const t = useTranslations("promptInput");
  const tIdeas = useTranslations("promptIdeas");
  const rawIdeas = tIdeas.raw("list");
  const allIdeas = useMemo<PromptIdea[]>(() => {
    if (Array.isArray(rawIdeas)) return rawIdeas;
    // Defensive fallback so a malformed translation never crashes the page.
    return [];
  }, [rawIdeas]);
  const router = useRouter();
  const [value, setValue] = useState("");
  const [activeIdeaId, setActiveIdeaId] = useState<string | null>(null);
  const [shownIdeas, setShownIdeas] = useState<PromptIdea[]>(allIdeas.slice(0, 3));

  // Randomize after hydration so server and client render the same initial set.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setShownIdeas(pickRandomIdeas(allIdeas, 3));
  }, [allIdeas]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const [generationNotice, setGenerationNotice] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { openLoginDialog } = useLandingAuthStore();

  const handleIdeaClick = (idea: PromptIdea) => {
    setValue(idea.description);
    setActiveIdeaId(idea.id);
  };

  const handleShuffleIdeas = () => {
    setShownIdeas(pickRandomIdeas(allIdeas, 3));
    setActiveIdeaId(null);
  };

  const preflightRef = useRef<Promise<AuthUser | null> | null>(null);
  const generationPrefetchedRef = useRef(false);

  // Preflight auth as soon as the component mounts so that submitting from the
  // landing page only has to await an already-in-flight (or completed) request
  // instead of starting a round-trip on click.
  useEffect(() => {
    preflightRef.current = preflightAuth();
  }, []);

  const prefetchGenerationRoute = () => {
    if (generationPrefetchedRef.current) return;
    generationPrefetchedRef.current = true;
    try {
      router.prefetch("/generation");
    } catch {
      // Prefetch is best-effort; ignore unsupported-router errors.
    }
  };

  const doSubmit = async () => {
    const prompt = value.trim();
    if (!prompt) {
      setIsSubmitting(false);
      return;
    }

    setGenerationNotice(null);
    setIsSubmitting(true);

    try {
      // Create a server-side session that holds the prompt. This keeps the
      // prompt out of the URL for privacy and survives refreshes/private browsing.
      const sessionResult = await createAgentSession({ prompt });
      if (!sessionResult.ok) {
        throw new Error(sessionResult.error || 'Failed to create generation session');
      }

      try {
        window.localStorage.removeItem("ai-website:savedGeneratedProject:v1");
      } catch {
        // ignore
      }

      const params = new URLSearchParams();
      params.set("new", "1");
      params.set("session", sessionResult.data.sessionId);
      router.push(`/generation?${params.toString()}`);
    } catch (err) {
      console.error(err);
      setIsSubmitting(false);
      setGenerationNotice(
        err instanceof Error ? err.message : t("noticeCouldNotStart")
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const prompt = value.trim();
    if (!prompt) return;

    setIsSubmitting(true);
    setGenerationNotice(null);

    try {
      // Use the preflight promise if available; otherwise run the auth check
      // now. The preflight runs once at mount and can go stale — e.g. the user
      // logs in after the landing page has loaded — so whenever the cached
      // result would block submission, verify it with a fresh round-trip
      // before opening the login dialog.
      let user = preflightRef.current
        ? await preflightRef.current
        : await preflightAuth();

      if (!user) {
        user = await preflightAuth();
        preflightRef.current = Promise.resolve(user);
      }

      if (!user) {
        openLoginDialog();
        setGenerationNotice(t("noticeLoginRequired"));
        setIsSubmitting(false);
        return;
      }

      await doSubmit();
    } catch (err) {
      console.error(err);
      setIsSubmitting(false);
      setGenerationNotice(
        err instanceof Error ? err.message : t("noticeCouldNotStart")
      );
    }
  };

  return (
    <section
      id="prompt"
      className="flex w-full flex-col items-center scroll-mt-28"
    >
      <motion.div
        initial={{ opacity: 0, y: 18 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        className="w-full max-w-3xl"
      >
        <form onSubmit={handleSubmit} className="relative">
          <div className="flex min-h-[3.75rem] items-center gap-3 rounded-2xl border border-white/10 bg-background-soft/80 px-4 py-3 shadow-sm transition focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/40">
            <input
              data-testid="landing-prompt-input"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setActiveIdeaId(null);
              }}
              onFocus={prefetchGenerationRoute}
              placeholder={t("placeholder")}
              className="min-w-0 flex-1 border-0 bg-transparent text-base text-white outline-none ring-0 placeholder:text-zinc-500"
            />
            <button
              data-testid="landing-generate-button"
              type="submit"
              disabled={!value.trim() || isSubmitting}
              aria-label={t("generate")}
              title={t("generate")}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white shadow-soft-glow transition hover:bg-primary/90 active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} aria-hidden />
              ) : (
                <ArrowUp className="h-4 w-4" strokeWidth={2.5} aria-hidden />
              )}
            </button>
          </div>
        </form>

        {generationNotice ? (
          <p className="mt-2 text-xs text-amber-300">{generationNotice}</p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
          {shownIdeas.map((idea) => (
            <button
              key={idea.id}
              type="button"
              title={idea.title}
              aria-label={`Use suggestion: ${idea.title}. Fills the prompt with a detailed description.`}
              onClick={() => handleIdeaClick(idea)}
              className={`max-w-full rounded-full border px-2.5 py-1 text-left text-xs transition ${
                activeIdeaId === idea.id
                  ? "border-primary/60 bg-primary/10 text-white"
                  : "border-white/10 bg-transparent text-zinc-400 hover:border-white/20 hover:text-zinc-200"
              }`}
            >
              <span className="line-clamp-2 sm:line-clamp-1">{idea.title}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={handleShuffleIdeas}
            aria-label={t("shuffleIdeas")}
            className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2.5 py-1 text-xs text-zinc-400 transition hover:border-white/20 hover:text-zinc-200"
            title={t("shuffleIdeas")}
          >
            <Shuffle className="h-3 w-3 shrink-0" aria-hidden />
            <span>{t("shuffleIdeas")}</span>
          </button>
        </div>
      </motion.div>
    </section>
  );
}
