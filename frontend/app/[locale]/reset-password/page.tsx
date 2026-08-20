"use client";

import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

// The recovery link carries tokens in the URL hash, which only exists in the
// browser — render the section client-only so it can parse them on mount.
const ResetPasswordSection = dynamic(
  () => import("@/components/landing/ResetPasswordSection"),
  { ssr: false }
);

export default function ResetPasswordPage() {
  const t = useTranslations("loginPage");

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-sm">
        <ResetPasswordSection />
      </div>

      <p className="mt-8 text-center text-sm text-zinc-500">
        {t("backToHome")}{" "}
        <Link href="/" className="text-primary hover:underline">
          {t("homeLink")}
        </Link>
      </p>
    </div>
  );
}
