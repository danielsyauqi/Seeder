import type { Locale } from "./config";

// Explicit locale and UTC keep server and browser output identical. Date-only
// deadlines retain their stored calendar day, regardless of the viewer's zone.
export function formatDisplayDate(
  value: Date | string | number | null | undefined,
  locale: Locale,
  fallback = "—",
): string {
  if (value === null || value === undefined || value === "") return fallback;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
    day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC",
  }).format(date);
}
