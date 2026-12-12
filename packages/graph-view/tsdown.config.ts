import { defineConfig } from "tsdown"

export default defineConfig([
  {
    entry: ["src/index.ts"],
    format: ["esm"],
    outDir: "dist",
    dts: true,
    clean: true,
    sourcemap: false,
    minify: true,
  },
  {
    // A page opened from disk runs a classic script, with no imports, as `viewer.js` beside it.
    entry: { viewer: "src/viewer/main.ts" },
    format: ["iife"],
    platform: "browser",
    target: "es2022",
    outDir: "dist",
    dts: false,
    clean: true,
    sourcemap: false,
    minify: true,
    outputOptions: { entryFileNames: "[name].js" },
  },
])
