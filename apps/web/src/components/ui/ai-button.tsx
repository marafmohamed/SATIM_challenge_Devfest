import * as React from "react";
import { ArrowPathIcon } from "@heroicons/react/20/solid";
import { AiBotIcon } from "@/components/console/ai-bot-icon";
import { Button } from "./button";

type IconComponent = React.ComponentType<React.SVGProps<SVGSVGElement>>;

export function AiButton({
  children,
  loading = false,
  disabled,
  icon: Icon = AiBotIcon,
  type = "button",
  ...props
}: Omit<React.ComponentProps<typeof Button>, "variant" | "asChild"> & {
  loading?: boolean;
  icon?: IconComponent;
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
