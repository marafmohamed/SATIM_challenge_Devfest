import { getTranslations, setRequestLocale } from "next-intl/server";
import { LoginView } from "@/components/login/login-view";

type LoginPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ account?: string | string[]; next?: string | string[] }>;
};

export async function generateMetadata({ params }: LoginPageProps) {
  const { locale } = await params;
  const t = await getTranslations({ locale });
  return { title: `${t("login.title")} | ${t("brand.name")}` };
}

export default async function LoginPage({ params, searchParams }: LoginPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const { account, next } = await searchParams;

  return (
    <LoginView
      key={typeof account === "string" ? account : undefined}
      accountKey={typeof account === "string" ? account : undefined}
      next={typeof next === "string" ? next : "/"}
    />
  );
}
