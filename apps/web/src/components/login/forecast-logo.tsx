import Image from "next/image";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

interface ForecastLogoProps {
  layout?: "inline" | "stacked";
  surface?: "light" | "dark";
  className?: string;
}

export function ForecastLogo({
  layout = "inline",
  surface = "light",
  className,
}: ForecastLogoProps) {
  const t = useTranslations("login");
  const isStacked = layout === "stacked";
  const isDark = surface === "dark";

  return (
    <div
      className={cn(
        "inline-flex items-center whitespace-nowrap",
        isStacked ? "flex-col gap-3" : "gap-2.5",
        className
      )}
    >
      <span
        className={cn(
          "relative shrink-0 overflow-hidden rounded-full bg-brand-primary",
          isStacked ? "size-12 shadow-sm" : "size-8",
          isDark
            ? "ring-1 ring-white/18 shadow-[0_8px_24px_-6px_rgba(225,37,27,0.45)]"
            : "ring-1 ring-slate-900/10 shadow-[0_6px_18px_-6px_rgba(225,37,27,0.32)]"
        )}
      >
        <Image
          src="/brand/satim-mark-light.jpg"
          alt=""
          width={447}
          height={447}
          sizes={isStacked ? "150px" : "96px"}
          className="absolute top-[-70%] left-[-101%] h-[304%] w-[304%] max-w-none"
        />
      </span>
      <span
        className={cn(
          "font-extrabold tracking-tight",
          isStacked ? "text-[22px] leading-none" : "text-base",
          isDark ? "text-white" : "text-slate-950"
        )}
      >
        {t.rich("wordmark", {
          satim: (word) => (
            <span className={isDark ? "text-[#F43B32]" : "text-brand-primary"}>
              {word}
            </span>
          ),
        })}
      </span>
    </div>
  );
}
