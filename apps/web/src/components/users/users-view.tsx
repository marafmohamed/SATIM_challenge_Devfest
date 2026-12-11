"use client";

import * as React from "react";
import {
  ArrowDownTrayIcon,
  CheckCircleIcon,
  EllipsisHorizontalIcon,
  KeyIcon,
  MagnifyingGlassIcon,
  NoSymbolIcon,
  PencilSquareIcon,
  PlusIcon,
  TrashIcon,
} from "@heroicons/react/20/solid";
import { useFormatter, useTranslations } from "next-intl";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api/client";
import { IS_API_MODE } from "@/lib/api/config";
import {
  DEMO_ACCOUNTS,
  type UserRole,
} from "@/lib/demo-accounts";
import type { BankId, ManagedUser, UserAccountStatus } from "@/lib/data/types";
import { useDemoSession } from "@/components/providers/demo-session-provider";
import { DataPagination } from "@/components/console/data-pagination";
import { ALL_BANK_IDS } from "@/components/console/bank-combobox";
import { Button } from "@/components/ui/button";
import { ConfirmAction } from "@/components/ui/confirm-action";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PAYMENT_TIME_ZONE } from "@/lib/payment-time";
import { cn } from "@/lib/utils";

const ALL_ROLES: UserRole[] = ["SATIM_ADMIN", "OPERATOR", "BANK_ADMIN", "BANK_USER"];
const BANK_ROLES: UserRole[] = ["BANK_ADMIN", "BANK_USER"];

function downloadCsv(filename: string, headers: string[], rows: string[][]) {
  const escapeCell = (val: string) => `"${val.replaceAll('"', '""')}"`;
  const csv = [headers, ...rows]
    .map((line) => line.map(escapeCell).join(","))
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function UsersView() {
  const t = useTranslations("pages.users");
  const tCommon = useTranslations("common");
  const format = useFormatter();
  const { account, token } = useDemoSession();

  const isSatimAdmin = account.role === "SATIM_ADMIN";
  const assignableRoles = isSatimAdmin ? ALL_ROLES : BANK_ROLES;

  const [usersList, setUsersList] = React.useState<ManagedUser[]>([]);
  const [total, setTotal] = React.useState(0);
  const [loading, setLoading] = React.useState(true);
  const [revision, setRevision] = React.useState(0);

  // Filters & Pagination
  const [search, setSearch] = React.useState("");
  const [roleFilter, setRoleFilter] = React.useState<"all" | UserRole>("all");
  const [statusFilter, setStatusFilter] = React.useState<"all" | UserAccountStatus>("all");
  const [bankFilter, setBankFilter] = React.useState<string>("all");
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(10);

  // Create / Edit dialog state
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingUser, setEditingUser] = React.useState<ManagedUser | null>(null);
  const [formName, setFormName] = React.useState("");
  const [formEmail, setFormEmail] = React.useState("");
  const [formRole, setFormRole] = React.useState<UserRole>(
    isSatimAdmin ? "OPERATOR" : "BANK_USER"
  );
  const [formBankId, setFormBankId] = React.useState<BankId>(
    (account.bankId as BankId) ?? "bank_a"
  );
  const [formPassword, setFormPassword] = React.useState("");
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  // Reset password dialog state
  const [resetTarget, setResetTarget] = React.useState<ManagedUser | null>(null);
  const [resetPassword, setResetPassword] = React.useState("");

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = React.useState<ManagedUser | null>(null);

  React.useEffect(() => {
    setPage(1);
  }, [search, roleFilter, statusFilter, bankFilter]);

  React.useEffect(() => {
    if (!IS_API_MODE || !token) {
      // Fallback mock preview when API is disabled
      const mockItems: ManagedUser[] = DEMO_ACCOUNTS.filter((a) =>
        isSatimAdmin ? true : a.bankId === account.bankId
      ).map((a) => ({
        id: a.id,
        email: a.email,
        name: a.name ?? a.email.split("@")[0],
        role: a.role,
        status: "active",
        bankId: a.bankId,
        lastLoginAt: null,
        createdAt: "2026-10-01T08:00:00Z",
      }));
      setUsersList(mockItems);
      setTotal(mockItems.length);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });
    if (search.trim()) params.set("search", search.trim());
    if (roleFilter !== "all") params.set("role", roleFilter);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (isSatimAdmin && bankFilter !== "all") params.set("bankId", bankFilter);

    apiFetch<{ items: ManagedUser[]; total: number }>(
      `/users?${params.toString()}`,
      { token, signal: controller.signal }
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setUsersList(res.items ?? []);
          setTotal(res.total ?? 0);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setUsersList([]);
          setTotal(0);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [
    token,
    isSatimAdmin,
    account.bankId,
    search,
    roleFilter,
    statusFilter,
    bankFilter,
    page,
    pageSize,
    revision,
  ]);

  function openCreateDialog() {
    setEditingUser(null);
    setFormName("");
    setFormEmail("");
    setFormRole(isSatimAdmin ? "OPERATOR" : "BANK_USER");
    setFormBankId((account.bankId as BankId) ?? "bank_a");
    setFormPassword("");
    setFormError(null);
    setFormOpen(true);
  }

  function openEditDialog(user: ManagedUser) {
    setEditingUser(user);
    setFormName(user.name);
    setFormEmail(user.email);
    setFormRole(user.role);
    setFormBankId((user.bankId as BankId) ?? (account.bankId as BankId) ?? "bank_a");
    setFormPassword("");
    setFormError(null);
    setFormOpen(true);
  }

  async function handleSaveUser(e: React.FormEvent) {
    e.preventDefault();
    if (!token || saving) return;
    setSaving(true);
    setFormError(null);
    try {
      const needsBank = formRole === "BANK_ADMIN" || formRole === "BANK_USER";
      if (editingUser) {
        await apiFetch(`/users/${editingUser.id}`, {
          method: "PATCH",
          token,
          body: {
            name: formName.trim(),
            role: formRole,
            bankId: needsBank ? (isSatimAdmin ? formBankId : account.bankId) : null,
            ...(formPassword.trim() ? { password: formPassword.trim() } : {}),
          },
        });
        toast.success(t("toasts.updated"));
      } else {
        await apiFetch("/users", {
          method: "POST",
          token,
          body: {
            name: formName.trim(),
            email: formEmail.trim().toLowerCase(),
            password: formPassword,
            role: formRole,
            bankId: needsBank ? (isSatimAdmin ? formBankId : account.bankId) : null,
          },
        });
        toast.success(t("toasts.created"));
      }
      setFormOpen(false);
      setRevision((n) => n + 1);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : t("form.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleStatus(user: ManagedUser) {
    if (!token) return;
    const nextStatus: UserAccountStatus =
      user.status === "active" ? "disabled" : "active";
    try {
      await apiFetch(`/users/${user.id}`, {
        method: "PATCH",
        token,
        body: { status: nextStatus },
      });
      toast.success(
        nextStatus === "disabled" ? t("toasts.disabled") : t("toasts.enabled")
      );
      setRevision((n) => n + 1);
    } catch {
      toast.error(tCommon("toasts.actionFailed"));
    }
  }

  async function handleConfirmResetPassword() {
    if (!token || !resetTarget || resetPassword.length < 4) return;
    try {
      await apiFetch(`/users/${resetTarget.id}`, {
        method: "PATCH",
        token,
        body: { password: resetPassword },
      });
      toast.success(t("toasts.passwordReset"));
      setResetTarget(null);
      setResetPassword("");
      setRevision((n) => n + 1);
    } catch {
      toast.error(tCommon("toasts.actionFailed"));
    }
  }

  async function handleConfirmDelete() {
    if (!token || !deleteTarget) return;
    try {
      await apiFetch(`/users/${deleteTarget.id}`, {
        method: "DELETE",
        token,
      });
      toast.success(t("toasts.deleted"));
      setDeleteTarget(null);
      setRevision((n) => n + 1);
    } catch {
      toast.error(tCommon("toasts.actionFailed"));
    }
  }

  function handleExportCsv() {
    downloadCsv(
      "satim-users.csv",
      [
        t("columns.name"),
        t("columns.email"),
        t("columns.role"),
        t("columns.scope"),
        t("columns.status"),
        t("columns.lastLogin"),
      ],
      usersList.map((u) => [
        u.name,
        u.email,
        t(`roles.${u.role}`),
        u.bankId ? tCommon(`banks.${u.bankId}`) : tCommon("banks.global"),
        t(`statuses.${u.status}`),
        u.lastLoginAt ?? "",
      ])
    );
  }

  const formNeedsBank = formRole === "BANK_ADMIN" || formRole === "BANK_USER";

  return (
    <div className="flex flex-col gap-5">
      {/* Toolbar: Search + Filters (left) · Export + Add User (right) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="h-9 bg-card pl-8 text-xs shadow-none"
            />
          </div>

          <Select
            value={roleFilter}
            onValueChange={(v) => setRoleFilter(v as "all" | UserRole)}
          >
            <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem value="all">{t("allRoles")}</SelectItem>
              {assignableRoles.map((r) => (
                <SelectItem key={r} value={r}>
                  {t(`roles.${r}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as "all" | UserAccountStatus)}
          >
            <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem value="all">{t("allStatuses")}</SelectItem>
              <SelectItem value="active">{t("statuses.active")}</SelectItem>
              <SelectItem value="disabled">{t("statuses.disabled")}</SelectItem>
            </SelectContent>
          </Select>

          {isSatimAdmin && (
            <Select value={bankFilter} onValueChange={setBankFilter}>
              <SelectTrigger className="h-9 rounded-md border-border/80 bg-card px-3 text-xs font-medium shadow-none hover:bg-surface-subtle">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem value="all">{tCommon("allBanks")}</SelectItem>
                <SelectItem value="global">{tCommon("banks.global")}</SelectItem>
                {ALL_BANK_IDS.map((b) => (
                  <SelectItem key={b} value={b}>
                    {tCommon(`banks.${b}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-9 gap-1.5 bg-card text-xs shadow-none"
            disabled={usersList.length === 0}
            onClick={handleExportCsv}
          >
            <ArrowDownTrayIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            {t("exportCsv")}
          </Button>
          <Button
            type="button"
            size="sm"
            className="star-action h-9 gap-1.5"
            onClick={openCreateDialog}
          >
            <PlusIcon aria-hidden="true" className="size-4" />
            {t("addUser")}
          </Button>
        </div>
      </div>

      {/* Users DataTable */}
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <Table aria-label={t("title")}>
          <TableHeader>
            <TableRow className="bg-surface-subtle/50 hover:bg-surface-subtle/50">
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.name")}
              </TableHead>
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.role")}
              </TableHead>
              {isSatimAdmin && (
                <TableHead className="px-4 text-xs text-muted-foreground">
                  {t("columns.scope")}
                </TableHead>
              )}
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.status")}
              </TableHead>
              <TableHead className="px-4 text-xs text-muted-foreground">
                {t("columns.lastLogin")}
              </TableHead>
              <TableHead className="w-12 px-4 text-right text-xs text-muted-foreground">
                {t("columns.actions")}
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={isSatimAdmin ? 6 : 5}
                  className="px-4 py-10 text-center text-sm text-muted-foreground"
                >
                  {t("loading")}
                </TableCell>
              </TableRow>
            ) : usersList.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={isSatimAdmin ? 6 : 5}
                  className="px-4 py-10 text-center text-sm text-muted-foreground"
                >
                  {t("empty")}
                </TableCell>
              </TableRow>
            ) : (
              usersList.map((user) => {
                const isSelf =
                  user.id === account.id ||
                  user.email.toLowerCase() === account.email.toLowerCase();
                return (
                  <TableRow key={user.id} className="h-14">
                    <TableCell className="px-4">
                      <div className="min-w-0">
                        <p className="flex items-center gap-2 truncate text-sm font-medium text-foreground">
                          <span>{user.name}</span>
                          {isSelf && (
                            <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground ring-1 ring-border">
                              {t("youBadge")}
                            </span>
                          )}
                        </p>
                        <p className="truncate font-mono text-xs text-muted-foreground">
                          {user.email}
                        </p>
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-4">
                      <span
                        className={cn(
                          "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium",
                          user.role === "SATIM_ADMIN"
                            ? "border-brand-primary/30 bg-brand-tint text-brand-primary"
                            : user.role === "OPERATOR"
                              ? "border-accent-blue/30 bg-accent-blue-tint text-accent-blue"
                              : user.role === "BANK_ADMIN"
                                ? "border-border bg-surface-subtle text-foreground"
                                : "border-border/70 bg-card text-muted-foreground"
                        )}
                      >
                        {t(`roles.${user.role}`)}
                      </span>
                    </TableCell>
                    {isSatimAdmin && (
                      <TableCell className="whitespace-nowrap px-4 text-xs text-muted-foreground">
                        {user.bankId
                          ? tCommon(`banks.${user.bankId}`)
                          : tCommon("banks.global")}
                      </TableCell>
                    )}
                    <TableCell className="whitespace-nowrap px-4">
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            user.status === "active"
                              ? "bg-status-ok"
                              : "bg-slate-400"
                          )}
                        />
                        <span
                          className={
                            user.status === "active"
                              ? "text-foreground"
                              : "text-muted-foreground"
                          }
                        >
                          {t(`statuses.${user.status}`)}
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-4 font-mono text-xs text-muted-foreground tabular-nums">
                      {user.lastLoginAt
                        ? format.dateTime(new Date(user.lastLoginAt), {
                            day: "2-digit",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                            hour12: false,
                            timeZone: PAYMENT_TIME_ZONE,
                          })
                        : t("neverLoggedIn")}
                    </TableCell>
                    <TableCell className="px-4 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t("actionsMenu", { name: user.name })}
                          >
                            <EllipsisHorizontalIcon className="size-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEditDialog(user)}>
                            <PencilSquareIcon className="size-4 text-muted-foreground" />
                            {t("actions.edit")}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setResetTarget(user);
                              setResetPassword("");
                            }}
                          >
                            <KeyIcon className="size-4 text-muted-foreground" />
                            {t("actions.resetPassword")}
                          </DropdownMenuItem>
                          {!isSelf && (
                            <>
                              <DropdownMenuItem
                                onClick={() => void handleToggleStatus(user)}
                              >
                                {user.status === "active" ? (
                                  <>
                                    <NoSymbolIcon className="size-4 text-muted-foreground" />
                                    {t("actions.disable")}
                                  </>
                                ) : (
                                  <>
                                    <CheckCircleIcon className="size-4 text-status-ok" />
                                    {t("actions.enable")}
                                  </>
                                )}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                className="text-brand-primary focus:text-brand-primary"
                                onClick={() => setDeleteTarget(user)}
                              >
                                <TrashIcon className="size-4" />
                                {t("actions.delete")}
                              </DropdownMenuItem>
                            </>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
        <DataPagination
          totalItems={total}
          page={page}
          pageSize={pageSize}
          pageSizeOptions={[10, 20, 50]}
          onPageChange={setPage}
          onPageSizeChange={setPageSize}
        />
      </div>

      {/* Create / Edit User Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent aria-describedby={undefined} className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingUser ? t("form.editTitle") : t("form.createTitle")}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveUser(e)} className="flex flex-col gap-4">
            {formError && (
              <p
                role="alert"
                className="rounded-md border border-brand-primary/30 bg-brand-tint px-3 py-2 text-xs font-medium text-brand-dark"
              >
                {formError}
              </p>
            )}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-name">{t("form.name")}</Label>
              <Input
                id="user-name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder={t("form.namePlaceholder")}
                required
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-email">{t("form.email")}</Label>
              <Input
                id="user-email"
                type="email"
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                placeholder="ops@bank-a.demo"
                disabled={Boolean(editingUser)}
                required
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="user-role">{t("form.role")}</Label>
              <Select
                value={formRole}
                onValueChange={(v) => setFormRole(v as UserRole)}
                disabled={
                  editingUser !== null &&
                  (editingUser.id === account.id ||
                    editingUser.email.toLowerCase() === account.email.toLowerCase())
                }
              >
                <SelectTrigger id="user-role" className="w-full bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {assignableRoles.map((r) => (
                    <SelectItem key={r} value={r}>
                      {t(`roles.${r}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {isSatimAdmin && formNeedsBank && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="user-bank">{t("form.bank")}</Label>
                <Select
                  value={formBankId}
                  onValueChange={(v) => setFormBankId(v as BankId)}
                >
                  <SelectTrigger id="user-bank" className="w-full bg-card">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ALL_BANK_IDS.map((b) => (
                      <SelectItem key={b} value={b}>
                        {tCommon(`banks.${b}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {!editingUser && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="user-password">{t("form.password")}</Label>
                <Input
                  id="user-password"
                  type="password"
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder={t("form.passwordPlaceholder")}
                  minLength={4}
                  required
                />
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
              >
                {t("form.cancel")}
              </Button>
              <Button
                type="submit"
                className="star-action"
                disabled={saving}
              >
                {editingUser ? t("form.saveChanges") : t("form.createSubmit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <ConfirmAction
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setResetTarget(null);
            setResetPassword("");
          }
        }}
        title={t("resetDialog.title")}
        description={
          resetTarget
            ? t("resetDialog.desc", { email: resetTarget.email })
            : ""
        }
        confirmLabel={t("resetDialog.confirm")}
        onConfirm={() => void handleConfirmResetPassword()}
        disabled={resetPassword.length < 4}
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="reset-user-password">{t("resetDialog.newPassword")}</Label>
          <Input
            id="reset-user-password"
            type="password"
            value={resetPassword}
            onChange={(e) => setResetPassword(e.target.value)}
            placeholder={t("form.passwordPlaceholder")}
            minLength={4}
            required
          />
        </div>
      </ConfirmAction>

      {/* Delete User ConfirmAction */}
      <ConfirmAction
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={t("deleteDialog.title")}
        description={
          deleteTarget
            ? t("deleteDialog.desc", { email: deleteTarget.email })
            : ""
        }
        confirmLabel={t("deleteDialog.confirm")}
        onConfirm={() => void handleConfirmDelete()}
        destructive
      />
    </div>
  );
}
