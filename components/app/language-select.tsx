"use client";

import { useId, useState, useTransition } from "react";
import { useLocale, useTranslations } from "next-intl";
import { setLocale } from "@/i18n/actions";
import { getTextDirection, languageNames, locales } from "@/i18n/config";

export function LanguageSelect() {
  const locale = useLocale();
  const t = useTranslations("Language");
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  return (
    <div dir={getTextDirection(locale)} className="flex flex-wrap items-center gap-2 text-[13px]">
      <label htmlFor={id} className="text-muted">{t("label")}</label>
      <select
        id={id}
        value={locale}
        disabled={pending}
        aria-busy={pending}
        onChange={(event) => {
          const next = event.target.value;
          setFailed(false);
          startTransition(async () => {
            try {
              // Setting a cookie in a Server Action re-renders the page and
              // layouts with the new locale while preserving client state.
              await setLocale(next);
            } catch {
              setFailed(true);
            }
          });
        }}
        className="rounded-md border border-border bg-surface px-2 py-1.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
      >
        {locales.map((value) => (
          <option key={value} value={value} lang={value} dir={getTextDirection(value)}>
            {languageNames[value]}
          </option>
        ))}
      </select>
      {failed ? <span role="alert" className="text-danger">{t("error")}</span> : null}
    </div>
  );
}
