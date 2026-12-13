import { defineWranglerConfig, type WranglerConfigExport } from "wrangler/experimental-config"

// What `cf` hands the bundler; everything about the deployed Worker is in cloudflare.config.ts.
const config: WranglerConfigExport = defineWranglerConfig({
  assetsDirectory: "./.vitepress/dist",
  types: { generate: false },
})

export default config
