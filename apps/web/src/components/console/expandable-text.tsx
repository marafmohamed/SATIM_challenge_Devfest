"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const PREVIEW_LINES = 2;

export function ExpandableText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const t = useTranslations("common");
  const id = React.useId();
  const textRef = React.useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = React.useState(false);
  const [overflows, setOverflows] = React.useState(false);

  React.useEffect(() => {
    const element = textRef.current;
    if (!element) return;

    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      setOverflows(element.scrollHeight > PREVIEW_LINES * lineHeight + 1);
    };

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [text]);

  return (
    <div className={cn("min-w-0", className)}>
      <p
        id={id}
        ref={textRef}
        className={cn(
          "wrap-anywhere whitespace-pre-line leading-relaxed",
          !expanded && "line-clamp-2"
        )}
      >
        {text}
      </p>
      {overflows && (
        <Button
          type="button"
          variant="link"
          size="xs"
          className="mt-0.5 px-0"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t(expanded ? "showLess" : "showMore")}
        </Button>
      )}
    </div>
  );
}
