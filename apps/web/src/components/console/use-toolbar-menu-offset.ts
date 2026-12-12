"use client";

import * as React from "react";

export function useToolbarMenuOffset(
  triggerRef: React.RefObject<HTMLElement | null>,
  open: boolean,
  gap: number
) {
  const [offset, setOffset] = React.useState(gap);

  React.useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const toolbar = trigger?.closest("[data-filter-toolbar]");
    if (!open || !trigger || !toolbar) return;

    // Clear wrapped controls below the trigger before showing the menu.
    function measure() {
      if (!trigger || !toolbar) return;
      const clearance = toolbar.getBoundingClientRect().bottom - trigger.getBoundingClientRect().bottom;
      setOffset(gap + Math.max(0, clearance));
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    observer.observe(trigger);
    return () => observer.disconnect();
  }, [triggerRef, open, gap]);

  return offset;
}
