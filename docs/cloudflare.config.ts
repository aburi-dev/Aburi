import { bindings, type CloudflareConfig, defineConfig } from "cf/config"
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" }

const config: CloudflareConfig = defineConfig({
  worker: {
    name: "aburi",
    compatibilityDate: "2026-07-01",
    entrypoint,
    previewUrls: true,
    assets: {
      notFoundHandling: "404-page",
      // The Worker picks HTML or Markdown for a page and passes any other file through, so the
      // directories that hold no page skip it.
      runWorkerFirst: ["/*", "!/assets/*", "!/brand/*", "!/schema/*"],
    },
    env: { ASSETS: bindings.assets() },
    // Every page request runs the Worker, so a throw from it would fail the whole site.
    observability: { enabled: true },
    domains: ["aburi.dev"],
  },
})

export default config
