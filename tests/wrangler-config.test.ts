import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

// Lines of a JSONC file with whole-line `//` comments removed.
function activeLines(file: string): string[] {
  return readFileSync(resolve(__dirname, "..", file), "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"));
}

describe("Cloudflare wrangler config", () => {
  // The Workers Free plan rejects any CPU limit at deploy time (API error
  // 100328), so the default config must deploy without one.
  it.each(["wrangler.jsonc", "wrangler.remote.jsonc"])(
    "%s sets no CPU limit",
    (file) => {
      expect(activeLines(file).join("\n")).not.toMatch(/"cpu_ms"\s*:/);
    },
  );
});
