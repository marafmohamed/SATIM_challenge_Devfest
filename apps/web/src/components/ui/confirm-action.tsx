"use client";

import type { ReactElement, ReactNode, RefObject } from "react";
import { useTranslations } from "next-intl";
import { AlertDialog } from "radix-ui";
import { Button } from "@/components/ui/button";
import { DialogFooter, DialogHeader } from "@/components/ui/dialog";

type ConfirmActionProps = {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => void;
  destructive?: boolean;
  disabled?: boolean;
  children?: ReactNode;
} & (
  | { trigger: ReactElement; open?: never; onOpenChange?: never; returnFocus?: never }
  | { trigger?: never; open: boolean; onOpenChange: (open: boolean) => void; returnFocus?: RefObject<HTMLElement | null> }
);

export function ConfirmAction({
  title, description, confirmLabel, onConfirm, trigger, open, onOpenChange,
  returnFocus, destructive = false, disabled, children,
}: ConfirmActionProps) {
  const t = useTranslations("common.confirmations");

  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <AlertDialog.Trigger asChild>{trigger}</AlertDialog.Trigger>}
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-foreground/40 motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0" />
        <AlertDialog.Content
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-xl border border-border bg-card p-5 text-sm text-popover-foreground shadow-xl outline-none motion-safe:data-open:animate-in motion-safe:data-open:fade-in-0 motion-safe:data-open:zoom-in-95 motion-safe:data-closed:animate-out motion-safe:data-closed:fade-out-0 motion-safe:data-closed:zoom-out-95"
          onCloseAutoFocus={(event) => {
            if (returnFocus?.current?.isConnected) {
              event.preventDefault();
              returnFocus.current.focus();
            }
          }}
        >
          <DialogHeader>
            <AlertDialog.Title className="wrap-anywhere text-base font-semibold tracking-tight">{title}</AlertDialog.Title>
            <AlertDialog.Description className="wrap-anywhere text-sm leading-relaxed text-muted-foreground">
              {description}
            </AlertDialog.Description>
          </DialogHeader>
          {children}
          <DialogFooter>
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="outline">{t("cancel")}</Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button type="button" variant={destructive ? "destructive" : "default"} onClick={onConfirm} disabled={disabled}>
                {confirmLabel}
              </Button>
            </AlertDialog.Action>
          </DialogFooter>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
