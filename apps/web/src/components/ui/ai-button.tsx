import * as React from "react";
import { ArrowPathIcon, SparklesIcon } from "@heroicons/react/20/solid";
import { Button } from "./button";

export function AiButton({
  children,
  loading = false,
  disabled,
  icon: Icon = SparklesIcon,
  type = "button",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "variant" | "asChild"> & {
  loading?: boolean;
  icon?: typeof SparklesIcon;
}) {
  return (
    <Button type={type} variant="ai" disabled={disabled || loading} aria-busy={loading || undefined} {...props}>
      {loading ? (
        <ArrowPathIcon data-icon={children ? "inline-start" : undefined} aria-hidden="true" className="motion-safe:animate-spin" />
      ) : (
        <Icon data-icon={children ? "inline-start" : undefined} aria-hidden="true" />
      )}
      {children}
    </Button>
  );
}
