"use client";

import { motion } from "framer-motion";
import { Bell, Globe } from "lucide-react";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePreferencesStore } from "@/store/ui-store";
import { useTranslation, LOCALES, LOCALE_LABELS, Locale } from "@/lib/i18n";

export default function SettingsPage() {
  const { t, locale, setLocale } = useTranslation();
  const { activityAlerts, setActivityAlerts } = usePreferencesStore();

  const handleLanguageChange = (value: string) => {
    setLocale(value as Locale);
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">{t("settings.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("settings.subtitle")}
        </p>
      </div>

      {/* Notifications */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass rounded-2xl p-6 space-y-6"
      >
        <div className="flex items-center gap-2">
          <Bell className="h-5 w-5 text-cyan" />
          <h3 className="text-base font-medium text-foreground">{t("settings.sections.notifications")}</h3>
        </div>
        <Separator />

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label className="text-sm">{t("settings.notifications.activityAlerts.label")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("settings.notifications.activityAlerts.description")}
              </p>
            </div>
            <Switch
              checked={activityAlerts}
              onCheckedChange={setActivityAlerts}
            />
          </div>
        </div>
      </motion.div>

      {/* Appearance */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="glass rounded-2xl p-6 space-y-6"
      >
        <div className="flex items-center gap-2">
          <Globe className="h-5 w-5 text-purple" />
          <h3 className="text-base font-medium text-foreground">{t("settings.sections.appearance")}</h3>
        </div>
        <Separator />

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="space-y-0.5">
              <Label className="text-sm">{t("settings.appearance.language.label")}</Label>
              <p className="text-xs text-muted-foreground">
                {t("settings.appearance.language.description")}
              </p>
            </div>
            <Select
              value={locale}
              onValueChange={handleLanguageChange}
            >
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LOCALES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {LOCALE_LABELS[code]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
