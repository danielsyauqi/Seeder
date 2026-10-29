import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { getTextDirection, isLocale, locales, resolveLocale } from "@/i18n/config";
import { formatDisplayDate } from "@/i18n/format";
import { dictionaries, getMessagesForLocale, mergeMessages } from "@/i18n/messages";
import en from "@/messages/en.json";

describe("locale preferences", () => {
  it("accepts supported locales and defaults invalid or absent cookies to English", () => {
    for (const locale of locales) {
      expect(isLocale(locale)).toBe(true);
      expect(resolveLocale(locale)).toBe(locale);
    }
    for (const value of [undefined, null, "", "../en", "unsupported", "zh", "__proto__"]) {
      expect(isLocale(value)).toBe(false);
      expect(resolveLocale(value)).toBe("en");
    }
  });
});

describe("translation dictionaries", () => {
  it("falls back to English for missing, blank and malformed nested translations", () => {
    const base = { Panel: { title: "Title", count: "{count, plural, one {# task} other {# tasks}}", action: "Open" } };
    const messages = mergeMessages(base, { Panel: { title: "标题", action: " " }, extra: "ignored" });
    const t = createTranslator({ locale: "zh-CN", messages });
    expect(t("Panel.title")).toBe("标题");
    expect(t("Panel.count", { count: 2 })).toBe("2 tasks");
    expect(t("Panel.action")).toBe("Open");
    expect(messages).not.toHaveProperty("extra");
    expect(mergeMessages(base, { Panel: "invalid" })).toEqual(base);
    expect(base.Panel.title).toBe("Title");
  });

  it("renders English plurals and Chinese interpolation", () => {
    const english = createTranslator({ locale: "en", messages: getMessagesForLocale("en") });
    const chinese = createTranslator({ locale: "zh-CN", messages: getMessagesForLocale("zh-CN") });
    expect(english("ClientBoard.updateCount", { count: 1 })).toBe("1 update");
    expect(english("ClientBoard.updateCount", { count: 2 })).toBe("2 updates");
    expect(chinese("ClientBoard.updateCount", { count: 2 })).toBe("2 条动态");
    expect(chinese("Board.inStatusSince", { status: "Client review", date: "2026/10/29" }))
      .toBe("自 2026/10/29 起处于 Client review");
  });

  it("ships matching translation keys and valid ICU messages", () => {
    const keys = (tree: object, prefix = ""): string[] => Object.entries(tree).flatMap(([key, value]) =>
      typeof value === "string" ? [`${prefix}${key}`] : keys(value, `${prefix}${key}.`));
    for (const locale of locales) {
      expect(keys(dictionaries[locale]).sort()).toEqual(keys(en).sort());
      const errors: unknown[] = [];
      const t = createTranslator({ locale, messages: getMessagesForLocale(locale), onError: (error) => errors.push(error) });
      for (const key of keys(en)) {
        // Exercise every Arabic plural category as well as singular/plural
        // forms in the other dictionaries, including zero and larger counts.
        for (const count of [0, 1, 2, 3, 11, 100]) {
          t(key as Parameters<typeof t>[0], { count, total: 3, done: 1, date: "29/10/2026", name: "Demo", sha: "abc123", status: "Review", title: "Demo" });
        }
      }
      expect(errors).toEqual([]);
    }
  });
});

describe("Arabic support", () => {
  it("uses right-to-left layout only for Arabic", () => {
    expect(getTextDirection("ar")).toBe("rtl");
    for (const locale of locales.filter((value) => value !== "ar")) {
      expect(getTextDirection(locale)).toBe("ltr");
    }
  });

  it("renders distinct zero, singular and dual update counts", () => {
    const t = createTranslator({ locale: "ar", messages: getMessagesForLocale("ar") });
    expect(t("ClientBoard.updateCount", { count: 0 })).toBe("لا توجد تحديثات");
    expect(t("ClientBoard.updateCount", { count: 1 })).toBe("تحديث واحد");
    expect(t("ClientBoard.updateCount", { count: 2 })).toBe("تحديثان");
  });
});

describe("localized dates", () => {
  it("uses a consistent calendar day across server and browser time zones", () => {
    const originalTZ = process.env.TZ;
    try {
      for (const zone of ["America/Los_Angeles", "Asia/Kuala_Lumpur", "UTC"]) {
        process.env.TZ = zone;
        expect(formatDisplayDate("2026-10-29T00:00:00.000Z", "en")).toBe("29/10/2026");
        expect(formatDisplayDate("2026-10-29T00:00:00.000Z", "zh-CN")).toBe("2026/10/29");
        expect(formatDisplayDate("2026-10-29T00:00:00.000Z", "es")).toBe("29/10/2026");
        expect(formatDisplayDate("2026-10-29T00:00:00.000Z", "fr")).toBe("29/10/2026");
        expect(formatDisplayDate("2026-10-29T00:00:00.000Z", "ar").replace(/\u200f/g, "")).toBe("29/10/2026");
      }
    } finally {
      if (originalTZ === undefined) delete process.env.TZ;
      else process.env.TZ = originalTZ;
    }
  });

  it("handles missing and invalid dates without exposing Invalid Date", () => {
    for (const value of [null, undefined, "", "not-a-date"]) {
      expect(formatDisplayDate(value, "zh-CN", "未设置")).toBe("未设置");
    }
  });
});
