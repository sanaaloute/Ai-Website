"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Loader2, Smartphone, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useCheckout } from "@/hooks/useCheckout";
import { getBillingPlans } from "@/lib/api/client";
import { useLandingAuthStore } from "@/stores/landingAuthStore";
import { useEntitlementsStore } from "@/stores/entitlementsStore";

type PaidPlanId = "basic" | "standard" | "pro";
type PlanId = "trial" | PaidPlanId;

const PLAN_ORDER: PlanId[] = ["trial", "basic", "standard", "pro"];

const FALLBACK_PRICES: Record<PlanId, { monthly: number; yearly: number }> = {
  trial: { monthly: 0, yearly: 0 },
  basic: { monthly: 5_000, yearly: 50_000 },
  standard: { monthly: 15_000, yearly: 150_000 },
  pro: { monthly: 35_000, yearly: 350_000 },
};

const formatNumber = (amount: number) => new Intl.NumberFormat("fr-FR").format(Math.round(amount));

const OPERATORS = [
  { label: "Orange Money", bg: "#FF7900", fg: "#FFFFFF" },
  { label: "Moov Money", bg: "#0066B3", fg: "#FFFFFF" },
  { label: "Wave", bg: "#1DC8FF", fg: "#082F49" },
  { label: "Telecel Money", bg: "#E30613", fg: "#FFFFFF" },
];

export default function PricingSection() {
  const t = useTranslations("pricing");
  const locale = useLocale();
  const { checkout, loading: checkoutLoading, error: checkoutError } = useCheckout();
  const isAuthenticated = useLandingAuthStore((s) => s.isAuthenticated);
  const openLoginDialog = useLandingAuthStore((s) => s.openLoginDialog);
  const entitlements = useEntitlementsStore((s) => s.entitlements);
  const loadEntitlements = useEntitlementsStore((s) => s.loadEntitlements);

  const [yearly, setYearly] = useState(false);
  const [busyPlan, setBusyPlan] = useState<PaidPlanId | null>(null);
  const [apiPrices, setApiPrices] = useState<Record<string, { monthly: number; yearly: number }>>({});
  const [paymentsEnabled, setPaymentsEnabled] = useState<boolean>(true);

  useEffect(() => {
    let cancelled = false;
    void getBillingPlans().then((result) => {
      if (cancelled || !result.ok) return;
      const prices: Record<string, { monthly: number; yearly: number }> = {};
      for (const plan of result.data.plans) {
        prices[plan.id] = { monthly: plan.priceMonthly, yearly: plan.priceYearly };
      }
      setApiPrices(prices);
      if (typeof result.data.paymentsEnabled === "boolean") {
        setPaymentsEnabled(result.data.paymentsEnabled);
      }
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (isAuthenticated && !entitlements) void loadEntitlements();
  }, [isAuthenticated, entitlements, loadEntitlements]);

  const currentPlan = entitlements?.plan ?? null;

  const handleChoose = async (plan: PaidPlanId) => {
    if (!isAuthenticated) {
      openLoginDialog();
      return;
    }
    setBusyPlan(plan);
    try {
      const url = await checkout({
        plan,
        interval: yearly ? "year" : "month",
        billingMode: "payment",
        successUrl: `${window.location.origin}/${locale}/checkout/return`,
        cancelUrl: `${window.location.href.split("#")[0]}#pricing`,
      });
      if (url) window.location.href = url;
    } finally {
      setBusyPlan(null);
    }
  };

  const priceFor = useMemo(
    () => (plan: PlanId) => {
      const api = apiPrices[plan];
      const fallback = FALLBACK_PRICES[plan];
      return yearly ? (api?.yearly ?? fallback.yearly) : (api?.monthly ?? fallback.monthly);
    },
    [apiPrices, yearly]
  );

  return (
    <section id="pricing" className="scroll-mt-24 space-y-8 py-12">
      <div className="space-y-4">
        <p className="text-sm font-semibold uppercase tracking-[0.2em] text-emerald-300">{t("overline")}</p>
        <p className="max-w-2xl text-sm leading-relaxed text-zinc-400">{t("subheading")}</p>
        <div className="flex flex-wrap items-center gap-2">
          {OPERATORS.map((op) => (
            <span key={op.label} style={{ backgroundColor: op.bg, color: op.fg }} className="rounded-lg px-2.5 py-1 text-[11px] font-bold">
              {op.label}
            </span>
          ))}
          <span className="text-xs font-medium text-zinc-400">via YengaPay · FCFA (XOF)</span>
        </div>
        <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-background-soft/60 p-1 text-xs">
          <button
            type="button"
            onClick={() => setYearly(false)}
            className={`rounded-full px-3 py-1.5 font-medium transition ${!yearly ? "bg-primary text-white" : "text-zinc-400 hover:text-white"}`}
          >
            {t("monthly")}
          </button>
          <button
            type="button"
            onClick={() => setYearly(true)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium transition ${yearly ? "bg-primary text-white" : "text-zinc-400 hover:text-white"}`}
          >
            {t("yearly")}
            <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">{t("yearlyBadge")}</span>
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {PLAN_ORDER.map((plan) => {
          const price = priceFor(plan);
          const isCurrent = currentPlan === plan;
          const isPopular = plan === "standard";
          const isPaid = plan !== "trial";
          const ctaDisabled = isCurrent || (isPaid && !paymentsEnabled);
          const features = t.raw(`plans.${plan}.features`) as string[];

          return (
            <div
              key={plan}
              className={`relative flex flex-col rounded-2xl border p-5 transition ${
                isPopular ? "border-emerald-500/60 bg-background-soft/70 shadow-soft-glow" : "border-white/10 bg-background-soft/50 hover:border-white/20"
              }`}
            >
              {isPopular && (
                <span className="absolute -top-2.5 right-4 inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-950">
                  <Sparkles size={10} /> {t("mostPopular")}
                </span>
              )}
              <h3 className="text-base font-semibold text-white">{t(`plans.${plan}.name`)}</h3>
              <p className="mt-1 min-h-10 text-xs leading-relaxed text-zinc-400">{t(`plans.${plan}.description`)}</p>
              <div className="mt-4 flex items-baseline gap-1.5">
                <span className="text-3xl font-extrabold text-white">{formatNumber(price)}</span>
                {price > 0 ? (
                  <>
                    <span className="text-sm font-bold text-emerald-300">FCFA</span>
                    <span className="text-xs text-zinc-500">{yearly ? t("perYear") : t("perMonth")}</span>
                  </>
                ) : (
                  <span className="text-xs text-zinc-500">FCFA</span>
                )}
              </div>
              <ul className="mt-4 flex-1 space-y-2">
                {features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2 text-xs text-zinc-300">
                    <Check size={14} className="mt-0.5 shrink-0 text-emerald-400" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
              {isCurrent ? (
                <div className="mt-5 inline-flex items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-semibold text-emerald-300">
                  {t("currentPlan")}
                </div>
              ) : !isPaid ? (
                <Link href="/studio" className="mt-5 inline-flex items-center justify-center rounded-xl border border-white/15 bg-background/70 px-4 py-2.5 text-xs font-semibold text-zinc-200 transition hover:border-emerald-400/60 hover:text-white">
                  {t(`plans.${plan}.cta`)}
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={ctaDisabled || busyPlan === plan || checkoutLoading}
                  onClick={() => void handleChoose(plan as PaidPlanId)}
                  title={!paymentsEnabled ? t("checkoutUnavailable") : undefined}
                  className={`mt-5 inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                    isPopular
                      ? "bg-emerald-500 text-zinc-950 shadow-soft-glow hover:bg-emerald-400"
                      : "border border-white/15 bg-background/70 text-zinc-200 hover:border-emerald-400/60 hover:text-white"
                  }`}
                >
                  {busyPlan === plan && <Loader2 size={14} className="animate-spin" />}
                  {isAuthenticated ? t("choosePlan", { plan: t(`plans.${plan}.name`) }) : locale === "fr" ? "Se connecter" : t("signInToUpgrade")}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs text-zinc-400">
        <span className="flex items-center gap-2"><Smartphone size={15} className="text-emerald-300" /> Paiement Mobile Money confirmé par webhook YengaPay · activation en quelques secondes.</span>
        <span>Forfait prépayé (30 jours / 12 mois), sans débit automatique surprise.</span>
      </div>

      {checkoutError && <p className="text-xs text-red-300">{checkoutError}</p>}

      <p className="text-center text-xs text-zinc-500">
        {t("agreement")}{" "}
        <Link href="/terms" className="underline hover:text-zinc-300">{t("agreementTerms")}</Link>{" "}
        {t("agreementAnd")}{" "}
        <Link href="/refund-policy" className="underline hover:text-zinc-300">{t("agreementRefund")}</Link>.
      </p>
    </section>
  );
}
