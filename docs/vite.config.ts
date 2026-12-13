import { existsSync } from "node:fs"
import { cloudflare } from "@cloudflare/vite-plugin"
import { defineConfig, type UserConfig } from "vite"

const site: string = ".vitepress/dist"

// Vite skips a public directory that is missing, and the Worker would deploy with no pages to serve.
if (!existsSync(`${import.meta.dirname}/${site}/index.html`)) {
  throw new Error(`No site in docs/${site}. Build it first: pnpm --filter @aburi/docs build`)
}

// Builds the Worker for `cf`, with the pages VitePress has already built as its assets.
const config: UserConfig = defineConfig({
  publicDir: site,
  plugins: [cloudflare({ types: { generate: false } })],
})

export default config
