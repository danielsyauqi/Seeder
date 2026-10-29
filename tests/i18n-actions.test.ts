import { beforeEach, describe, expect, it, vi } from "vitest";

const { set } = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));
import { setLocale } from "@/i18n/actions";
import { locales } from "@/i18n/config";

describe("language cookie action", () => {
  beforeEach(() => set.mockClear());

  it.each(locales)("persists the %s preference without requiring an account", async (locale) => {
    await setLocale(locale);
    expect(set).toHaveBeenCalledWith("seeder-locale", locale, expect.objectContaining({
      path: "/", httpOnly: true, sameSite: "lax", maxAge: 31536000,
    }));
  });

  it("rejects unsupported values before writing a cookie", async () => {
    await expect(setLocale("../../en")).rejects.toThrow("Unsupported locale");
    expect(set).not.toHaveBeenCalled();
  });
});
