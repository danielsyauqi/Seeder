import { beforeEach, describe, expect, it, vi } from "vitest";

const { set } = vi.hoisted(() => ({ set: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set }) }));
import { setLocale } from "@/i18n/actions";

describe("language cookie action", () => {
  beforeEach(() => set.mockClear());

  it("persists the public visitor's preference without requiring an account", async () => {
    await setLocale("zh-CN");
    expect(set).toHaveBeenCalledWith("seeder-locale", "zh-CN", expect.objectContaining({
      path: "/", httpOnly: true, sameSite: "lax", maxAge: 31536000,
    }));
  });

  it("rejects unsupported values before writing a cookie", async () => {
    await expect(setLocale("../../en")).rejects.toThrow("Unsupported locale");
    expect(set).not.toHaveBeenCalled();
  });
});
