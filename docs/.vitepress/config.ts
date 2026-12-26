import { type DefaultTheme, defineConfig, type UserConfig } from "vitepress"
import llmstxt from "vitepress-plugin-llms"
import { readShowcase } from "../showcase/showcase.ts"
import { DESCRIPTION, pageHead, REPOSITORY, SITE } from "./head.ts"
import { LLMS_TXT } from "./llms.ts"
import { sourceOf } from "./source.ts"

const config: UserConfig<DefaultTheme.Config> = defineConfig({
  title: "Aburi",
  description: DESCRIPTION,
  lang: "en-US",
  lastUpdated: true,
  cleanUrls: true,
  sitemap: {
    hostname: SITE,
  },
  vite: {
    // The vite.config.ts beside this directory builds the Worker that serves the finished site.
    configFile: false,
    // The local search index, about 1.2 MB, is the one chunk over Vite's 500 kB default, and it
    // loads only when the search box opens.
    build: { chunkSizeWarningLimit: 1536 },
    plugins: [
      llmstxt({
        domain: SITE,
        customLLMsTxtTemplate: LLMS_TXT,
        // The reports' collapsed sections are `<details>` blocks, part of the Markdown Aburi prints.
        stripHTML: false,
        // The design notes alone would make the bundle larger than most agents' context.
        ignoreFilesPerOutput: { llmsFullTxt: ["design/**"] },
      }),
    ],
  },
  transformPageData: (page) => ({ filePath: sourceOf(page) }),
  transformHead: ({ pageData }) => pageHead(pageData.relativePath),
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    ["link", { rel: "icon", type: "image/png", sizes: "32x32", href: "/brand/favicon-32.png" }],
    ["link", { rel: "icon", type: "image/png", sizes: "16x16", href: "/brand/favicon-16.png" }],
    ["link", { rel: "apple-touch-icon", href: "/brand/apple-touch-icon.png" }],
    ["meta", { name: "theme-color", content: "#B87514" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:title", content: "Aburi" }],
    [
      "meta",
      {
        property: "og:description",
        content: "Semantic IR extraction for high-level code review.",
      },
    ],
    ["meta", { property: "og:image", content: `${SITE}/brand/og.png` }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ["meta", { name: "twitter:image", content: `${SITE}/brand/og.png` }],
  ],
  themeConfig: {
    logo: { light: "/brand/mark.svg", dark: "/brand/mark-dark.svg", alt: "Aburi" },
    nav: [
      { text: "Guide", link: "/guide/getting-started" },
      { text: "Showcase", link: "/showcase/" },
      { text: "Reference", link: "/reference/cli" },
      { text: "Extend", link: "/extend/architecture" },
      { text: "Roadmap", link: "/roadmap" },
    ],
    sidebar: [
      {
        text: "Guide",
        items: [
          { text: "What is Aburi?", link: "/guide/what-is-aburi" },
          { text: "Getting started", link: "/guide/getting-started" },
          { text: "Reading the report", link: "/guide/reading-the-report" },
          { text: "Supported stacks", link: "/guide/supported-stacks" },
          { text: "Configuration", link: "/guide/configuration" },
          { text: "CI integration", link: "/guide/ci-integration" },
          { text: "MCP server for AI coding agents", link: "/guide/ai-agents" },
          { text: "Editor integration", link: "/guide/editors" },
        ],
      },
      {
        text: "Showcase",
        link: "/showcase/",
        items: readShowcase().map(({ slug, title }) => ({
          text: title,
          link: `/showcase/${slug}`,
        })),
      },
      {
        text: "Reference",
        items: [{ text: "CLI", link: "/reference/cli" }],
      },
      {
        text: "Extend",
        items: [
          { text: "Architecture", link: "/extend/architecture" },
          { text: "Plugin development", link: "/extend/plugin-development" },
        ],
      },
      {
        text: "Project",
        items: [
          { text: "Roadmap", link: "/roadmap" },
          { text: "Benchmarks", link: "/benchmarks/" },
        ],
      },
      {
        text: "Design notes",
        collapsed: true,
        items: [
          { text: "Overview", link: "/design/overview" },
          { text: "IR schema", link: "/design/ir-schema" },
          { text: "Multi-language ids", link: "/design/multi-language-id" },
          { text: "Language plugins", link: "/design/lang-plugin" },
          { text: "Python plugin", link: "/design/lang-python" },
          { text: "Go plugin", link: "/design/lang-go" },
          { text: "Rust plugin", link: "/design/lang-rust" },
          { text: "Plugin processes", link: "/design/plugin-process" },
          { text: "Effect plugins", link: "/design/effect-plugin" },
          { text: "Extension vocabulary", link: "/design/extension-vocab" },
          { text: "FP extension vocabulary", link: "/design/fp-extension-impl" },
          { text: "Fingerprints", link: "/design/fingerprint" },
          { text: "Component detection", link: "/design/component-detect" },
          { text: "Drop list", link: "/design/drop-list" },
          { text: "Diff algorithm", link: "/design/diff-algorithm" },
          { text: "Call resolution", link: "/design/call-resolution" },
          { text: "Effect propagation", link: "/design/effect-propagation" },
          { text: "Endpoint matching", link: "/design/endpoint-matching" },
          { text: "Slice view", link: "/design/slice-view" },
          { text: "Markdown projection", link: "/design/markdown-projection" },
          { text: "Graph view", link: "/design/graph-view" },
          { text: "CLI spec", link: "/design/cli-spec" },
          { text: "Config", link: "/design/config" },
          { text: "Parallel parsing", link: "/design/performance" },
          { text: "LSP enrichment", link: "/design/lsp-enrichment" },
          { text: "GitHub Action", link: "/design/github-action" },
          { text: "MCP server", link: "/design/mcp-server" },
          { text: "Language server", link: "/design/language-server" },
        ],
      },
    ],
    socialLinks: [{ icon: "github", link: REPOSITORY }],
    search: { provider: "local" },
    outline: { level: [2, 3] },
    editLink: {
      pattern: `${REPOSITORY}/edit/main/:path`,
      text: "Edit this page on GitHub",
    },
    footer: {
      message: "Released under the Apache License 2.0.",
      copyright: "Copyright © 2026 kage1020",
    },
  },
})

export default config
