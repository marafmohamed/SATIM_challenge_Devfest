"use client";

import * as React from "react";
import { UserCircleIcon } from "@heroicons/react/24/outline";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api/client";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function AccountDialogButton({
  className,
}: {
  className?: string;
}) {
  const t = useTranslations("accountDialog");
  const tUsers = useTranslations("pages.users");
  const tBanks = useTranslations("common.banks");
  const { account, token } = useDemoSession();

  const [open, setOpen] = React.useState(false);
  const [currentPassword, setCurrentPassword] = React.useState("");
  const [newPassword, setNewPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!token || saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiFetch("/auth/password", {
        method: "PATCH",
        token,
        body: { currentPassword, newPassword },
      });
      toast.success(t("passwordUpdated"));
      setCurrentPassword("");
      setNewPassword("");
      setOpen(false);
    } catch {
      setError(t("passwordError"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setError(null);
          setCurrentPassword("");
          setNewPassword("");
          setOpen(true);
        }}
        className={cn(
          "h-auto w-full justify-start text-slate-300 hover:bg-transparent hover:text-sidebar-foreground",
          className
        )}
      >
        <UserCircleIcon aria-hidden="true" className="text-slate-400" />
        <span className="truncate">{t("trigger")}</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("title")}</DialogTitle>
          </DialogHeader>

          <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface-subtle/50 p-3.5 text-xs">
            <div className="col-span-2">
              <dt className="text-muted-foreground">{t("email")}</dt>
              <dd className="mt-0.5 font-mono font-medium text-foreground">
                {account.email}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("role")}</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {tUsers(`roles.${account.role}`)}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("scope")}</dt>
              <dd className="mt-0.5 font-medium text-foreground">
                {account.bankId ? tBanks(account.bankId) : tBanks("global")}
              </dd>
            </div>
          </dl>

          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3.5">
            <p className="text-xs font-semibold text-foreground">
              {t("changePasswordTitle")}
            </p>
            {error && (
              <p
                role="alert"
                className="rounded-md border border-brand-primary/30 bg-brand-tint px-3 py-2 text-xs font-medium text-brand-dark"
              >
                {error}
              </p>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="own-current-pw">{t("currentPassword")}</Label>
              <Input
                id="own-current-pw"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="own-new-pw">{t("newPassword")}</Label>
              <Input
                id="own-new-pw"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={4}
                required
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpen(false)}
              >
                {t("cancel")}
              </Button>
              <Button
                type="submit"
                className="star-action"
                disabled={saving || !currentPassword || newPassword.length < 4}
              >
                {t("save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
