import Image from "next/image";
import { useTranslations } from "next-intl";

export function ForecastLogo() {
  const t = useTranslations("login");

  return (
    <div className="inline-flex items-center gap-2.5 whitespace-nowrap">
      <span className="relative size-8 shrink-0 overflow-hidden rounded-full">
        <Image
          src="/brand/satim-mark-light.jpg"
          alt=""
          width={447}
          height={447}
          sizes="92px"
          className="absolute top-[-63%] left-[-92%] h-[283%] w-[283%] max-w-none"
        />
      </span>
      <span className="text-base font-extrabold tracking-tight">
        {t.rich("wordmark", {
          satim: (word) => <span className="text-brand-primary">{word}</span>,
        })}
      </span>
    </div>
  );
}
