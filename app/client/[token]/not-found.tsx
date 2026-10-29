import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { getTextDirection } from "@/i18n/config";

export default async function ClientBoardNotFound() {
  const locale = await getLocale();
  const t = await getTranslations("ClientBoard");
  return (
    <main dir={getTextDirection(locale)} className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 py-8">
      <div className="ui-panel max-w-xl p-8 text-center">
        <h1 className="text-[28px] font-medium tracking-tighter text-foreground">
          {t("unavailable")}
        </h1>
        <p className="mt-2 text-[13px] leading-7 text-muted">
          {t("unavailableDescription")}
        </p>
        <Link href="/sign-in" className="ui-button-primary mt-5 inline-flex">
          {t("signIn")}
        </Link>
      </div>
    </main>
  );
}
