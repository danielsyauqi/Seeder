import type { NextConfig } from "next";
import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import path from "node:path";
import createNextIntlPlugin from "next-intl/plugin";

// In node mode (RUNTIME=node) we run a plain Node server, so we must NOT
// initialise the OpenNext/Miniflare dev bindings — that path dynamically imports
// wrangler and boots Miniflare, exactly the Cloudflare dependency node mode
// eliminates. The default (unset) branch is unchanged for dev/cloudflare.
if ((process.env.RUNTIME ?? "cloudflare") !== "node") {
  // DEV_REMOTE=1 (set by `npm run dev:remote`) points the local dev D1 + R2
  // bindings at the REAL production resources via Cloudflare remote bindings. It
  // loads wrangler.remote.jsonc, whose D1/R2 entries carry "remote": true; the
  // default wrangler.jsonc has no remote flags, so plain `npm run dev` stays
  // fully local. remoteBindings defaults to true, so configPath alone is enough.
  if (process.env.DEV_REMOTE === "1") {
    initOpenNextCloudflareForDev({
      configPath: "wrangler.remote.jsonc",
      remoteBindings: true,
    });
  } else {
    initOpenNextCloudflareForDev();
  }
}

// Defense-in-depth response headers applied to every route. The public client
// board (/client/[token]) is unauthenticated, so frame-ancestors + X-Frame-Options
// block clickjacking of it; the rest harden all responses. We intentionally do
// NOT set a script/style CSP here — that needs per-render nonces and would risk
// breaking the app/editor; framing, transport, sniffing, and referrer are the
// high-value, low-risk wins. (HSTS is ignored by browsers over plain http, so
// it's a no-op in local dev.)
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

const nextConfig: NextConfig = {
  // The node-mode SQLite driver (@libsql/client) is native and must never be
  // bundled into the Workers build — keep it external. (It's also on Next's
  // built-in auto-externalise list; this is belt-and-braces.)
  serverExternalPackages: ["@libsql/client"],
  // Standalone output traces dependencies and produces a self-contained
  // server.js — essential for a lean Docker runtime image. Only applied in
  // node mode; the Cloudflare build uses opennextjs-cloudflare instead.
  ...(process.env.RUNTIME === "node" ? { output: "standalone" } : {}),
  // The package import falls back to D1. Both bundlers explicitly select the
  // driver for this build so Node's package conditions cannot leak libSQL into
  // a Cloudflare trace.
  turbopack: {
    resolveAlias: {
      "#db-runtime": process.env.RUNTIME === "node"
        ? "./lib/db/node.ts"
        : "./lib/db/cloudflare.ts",
    },
  },
  webpack(config, { isServer }) {
    if (isServer) {
      config.resolve.alias = {
        ...config.resolve.alias,
        "#db-runtime": path.resolve(
          process.env.RUNTIME === "node"
            ? "./lib/db/node.ts"
            : "./lib/db/cloudflare.ts",
        ),
      };
    }
    return config;
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

const withNextIntl = createNextIntlPlugin();
export default withNextIntl(nextConfig);
