import type { ReactNode } from "react";
import { ChevronDownIcon } from "@heroicons/react/20/solid";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { COLLAPSIBLE_MOTION_CLASS, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";

export function AnalysisCollapseButton({ open }: { open: boolean }) {
  const t = useTranslations("pages.alerts");
  const label = t(open ? "hideAnalysis" : "showAnalysis");

  return (
    <CollapsibleTrigger asChild>
      <Button type="button" variant="ghost" size="icon" aria-label={label} title={label} className="text-muted-foreground">
        <ChevronDownIcon aria-hidden="true" className="size-4 motion-safe:transition-transform group-aria-expanded/button:rotate-180" />
      </Button>
    </CollapsibleTrigger>
  );
}

export function AnalysisDisclosureContent({
  busy,
  children,
  className,
}: {
  busy: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <CollapsibleContent
      aria-live="polite"
      aria-busy={busy}
      className={cn("w-full", COLLAPSIBLE_MOTION_CLASS)}
    >
      <div className={className}>{children}</div>
    </CollapsibleContent>
  );
}
