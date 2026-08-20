"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Mail, Shield, Calendar, Save, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { useAuthStore } from "@/store/auth-store";
import { useToastStore } from "@/store/ui-store";
import { updateProfile, changePassword } from "@/lib/api/client";
import { useTranslation, useFormatters } from "@/lib/i18n";

export default function ProfilePage() {
  const { user, setUser } = useAuthStore();
  const { addToast } = useToastStore();
  const { t } = useTranslation();
  const { formatDate } = useFormatters();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: user?.name ?? "",
    email: user?.email ?? "",
  });
  const [changingPassword, setChangingPassword] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [passwordError, setPasswordError] = useState("");

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await updateProfile({
        full_name: form.name,
        email: form.email,
      });
      setUser({
        id: updated.id,
        name: updated.full_name,
        email: updated.email,
        role: updated.role,
        createdAt: updated.created_at ?? user?.createdAt,
      });
      addToast({ title: t("profile.toast.updated"), variant: "success" });
    } catch (err) {
      addToast({
        title: t("profile.toast.updateFailed"),
        description: err instanceof Error ? err.message : undefined,
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async () => {
    setPasswordError("");

    if (passwordForm.next.length < 8) {
      setPasswordError(t("profile.errors.passwordTooShort"));
      return;
    }

    if (passwordForm.next !== passwordForm.confirm) {
      setPasswordError(t("profile.errors.passwordMismatch"));
      return;
    }

    setChangingPassword(true);
    try {
      await changePassword(passwordForm.current, passwordForm.next);
      setPasswordForm({ current: "", next: "", confirm: "" });
      addToast({ title: t("profile.toast.passwordChanged"), variant: "success" });
    } catch (err) {
      setPasswordError(
        err instanceof Error ? err.message : t("profile.toast.passwordChangeFailed")
      );
    } finally {
      setChangingPassword(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">{t("profile.title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("profile.subtitle")}
        </p>
      </div>

      {/* Profile Card */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass rounded-2xl p-6"
      >
        <div className="flex items-center gap-4">
          <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan/30 to-purple/30 text-3xl font-bold text-white shadow-glow-cyan">
            {user?.name
              ? user.name
                  .split(" ")
                  .map((n) => n[0])
                  .join("")
                  .toUpperCase()
              : t("profile.fallback.initials")}
          </div>
          <div className="space-y-1">
            <h2 className="text-xl font-semibold text-white">{user?.name ?? t("profile.fallback.name")}</h2>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Mail className="h-3.5 w-3.5" />
              {user?.email ?? t("profile.fallback.email")}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <Badge variant="default">
                <Shield className="mr-1 h-3 w-3" />
                {user?.role ?? t("profile.fallback.role")}
              </Badge>
              {user?.createdAt && (
                <Badge variant="outline" className="text-xs">
                  <Calendar className="mr-1 h-3 w-3" />
                  {t("profile.memberSince", { date: formatDate(user.createdAt) })}
                </Badge>
              )}
            </div>
          </div>
        </div>
      </motion.div>

      {/* Edit Form */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="glass rounded-2xl p-6 space-y-6"
      >
        <h3 className="text-base font-medium text-foreground">{t("profile.sections.personalInfo")}</h3>
        <Separator />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="name">{t("profile.fields.fullName")}</Label>
            <Input
              id="name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">{t("profile.fields.email")}</Label>
            <Input
              id="email"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="role">{t("profile.fields.role")}</Label>
            <Input id="role" value={user?.role ?? ""} disabled className="opacity-60" />
          </div>
        </div>

        <div className="flex justify-end">
          <Button onClick={handleSave} disabled={saving}>
            <Save className="mr-2 h-4 w-4" />
            {saving ? t("profile.saving") : t("profile.saveChanges")}
          </Button>
        </div>
      </motion.div>

      {/* Change Password */}
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
        className="glass rounded-2xl p-6 space-y-6"
      >
        <div className="flex items-center gap-2">
          <KeyRound className="h-5 w-5 text-cyan" />
          <h3 className="text-base font-medium text-foreground">{t("profile.sections.security")}</h3>
        </div>
        <Separator />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-2">
            <Label htmlFor="current-password">{t("profile.fields.currentPassword")}</Label>
            <Input
              id="current-password"
              type="password"
              value={passwordForm.current}
              onChange={(e) => setPasswordForm({ ...passwordForm, current: e.target.value })}
              autoComplete="current-password"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="new-password">{t("profile.fields.newPassword")}</Label>
            <Input
              id="new-password"
              type="password"
              value={passwordForm.next}
              onChange={(e) => setPasswordForm({ ...passwordForm, next: e.target.value })}
              autoComplete="new-password"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm-password">{t("profile.fields.confirmPassword")}</Label>
            <Input
              id="confirm-password"
              type="password"
              value={passwordForm.confirm}
              onChange={(e) => setPasswordForm({ ...passwordForm, confirm: e.target.value })}
              autoComplete="new-password"
            />
          </div>
        </div>

        {passwordError && <p className="text-sm text-red-400">{passwordError}</p>}

        <div className="flex justify-end">
          <Button
            onClick={handleChangePassword}
            disabled={
              changingPassword ||
              !passwordForm.current ||
              !passwordForm.next ||
              !passwordForm.confirm
            }
          >
            <KeyRound className="mr-2 h-4 w-4" />
            {changingPassword ? t("profile.changing") : t("profile.changePassword")}
          </Button>
        </div>
      </motion.div>
    </div>
  );
}
