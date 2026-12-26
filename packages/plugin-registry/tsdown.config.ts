import { defineConfig } from "tsdown"

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/clauses.ts",
    "src/library-calls.ts",
    "src/plugin-input.ts",
    "src/repeated-keys.ts",
    "src/requests.ts",
    "src/statements.ts",
  ],
  format: ["esm"],
  outDir: "dist",
  dts: true,
  clean: true,
  sourcemap: false,
  minify: true,
})
