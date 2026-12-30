import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Stops a build that could never sign anybody in, or that would publish a secret key. */
function checkSettings(mode: string): Plugin {
  return {
    name: "check-settings",
    apply: "build",
    buildStart() {
      const env = loadEnv(mode, process.cwd(), "VITE_");
      const url = env.VITE_SUPABASE_URL ?? "";
      const key = env.VITE_SUPABASE_ANON_KEY ?? "";
      if (!/^https:\/\/[^/]+$/.test(url) || url.includes("your-project"))
        this.error("VITE_SUPABASE_URL is missing or wrong in the .env file.");
      if (key.length < 20 || key.startsWith("your-"))
        this.error("VITE_SUPABASE_ANON_KEY is missing in the .env file.");
      if (isSecretKey(key))
        this.error(
          "VITE_SUPABASE_ANON_KEY is a SECRET key. Use the anon (publishable) key."
        );
    },
  };
}

function isSecretKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  const claims = Buffer.from(key.split(".")[1] ?? "", "base64url").toString();
  return claims.includes("service_role");
}

/** The rule that Cloudflare sends, so that the browser tests run with it. */
function contentSecurityPolicy(): string {
  const rule = /Content-Security-Policy: (.+)/.exec(
    readFileSync("public/_headers", "utf8")
  )?.[1];
  if (!rule) throw new Error("public/_headers has no Content-Security-Policy");
  return rule.replace("*.supabase.co", "project.example.test");
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), checkSettings(mode)],
  preview: { headers: { "Content-Security-Policy": contentSecurityPolicy() } },
  build: { outDir: "out", target: "safari16.4" },
  test: { include: ["src/**/*.test.ts"] },
}));
