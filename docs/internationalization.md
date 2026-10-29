# Internationalization

Seeder uses `next-intl` with the Next.js App Router. URLs stay the same in every
language, including public `/client/[token]` links. There is no locale middleware
or locale URL segment.

## Current coverage

English (`en`) and Simplified Chinese (`zh-CN`) cover the public client board,
its filters, cards, task details, status log, and unavailable-board page. Shared
Kanban controls, search selects, and theme controls also use these translations
when rendered elsewhere. The rest of the authenticated workspace is still
English; navigation, authentication, settings, validation, notifications and
other screens can migrate in separate changes. The initial Chinese copy is
available for native-speaker review.

The language selector on a public board works without an account. Its Server
Action validates the locale and saves `seeder-locale` for one year, using an
HttpOnly, SameSite=Lax, root-path cookie (Secure in production). Next.js re-renders
the current page and layouts after the cookie changes, preserving client state.
The preference applies to this browser, not to other devices or all visitors to
that board. Missing or unsupported values resolve to English. Browser language
detection and D1 profile preferences are not part of this first version.

## Adding and maintaining translations

- Keep `messages/en.json` as the source of truth. Use namespaced semantic keys,
  such as `ClientBoard.heading`, and add English keys with each feature.
- Translate the corresponding keys in `messages/zh-CN.json`. Preserve ICU
  placeholders (`{count}`, `{date}`, etc.) and use ICU plurals for whole phrases.
  Do not build sentences by joining translated fragments.
- For another locale, add its JSON dictionary, register it in `i18n/config.ts`
  and `i18n/messages.ts`, and add its native name to `LanguageSelect`. Extend the
  dictionary tests. Use explicit imports so dictionaries are bundled on both
  Node and Cloudflare, without runtime filesystem reads.
- `i18n/messages.ts` recursively merges the selected dictionary over English.
  Missing, blank, or structurally invalid translations fall back to English;
  unknown keys are ignored. This is explicit fallback: `next-intl` alone would
  display an unresolved key. Invalid ICU syntax should be caught by tests.
- Use `await getTranslations("Namespace")` in async Server Components and
  `useTranslations("Namespace")` in Client Components. `i18n/types.d.ts` checks
  keys against the English dictionary. The root layout provides messages and
  updates the HTML `lang` attribute on the server.

Translate UI labels for stored enums; never translate the stored values. Project
names, task titles/descriptions, custom status names, categories, phases,
checklists, and published updates are user content and remain untouched. An
English custom column name is not a missing translation.

The localized board uses `formatDisplayDate` for English `dd/mm/yyyy` and Chinese
`yyyy/mm/dd` dates, with explicit UTC so server and browser agree. Its update log
also uses UTC for both grouping and time labels. Locale is not a time zone;
per-user time zone settings are a separate feature. Existing date keys and
stored timestamps are unchanged. Task search accepts both existing and localized
date display forms.

## Validation

Run `npm test`, `npx tsc --noEmit`, and `npm run lint`. Build Cloudflare first with
`npx opennextjs-cloudflare build`, then Node with `npm run build:node`, matching
CI. A prior Node build can leave libSQL traces in `.next`; start with a clean
build directory when switching back to Cloudflare.

In a local development environment with a shared demo project, check both
languages on desktop and mobile, reload persistence, task filtering and details,
empty states, status-log pagination, unavailable links, and missing-key fallback.
Use an isolated local database; do not use `dev:remote` for this work. Ensure
custom content is unchanged and no hydration or missing-message errors appear.
