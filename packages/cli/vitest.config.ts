import { defineConfig, mergeConfig } from "vitest/config"
import shared from "../../vitest.shared.ts"

export default mergeConfig(
  shared,
  defineConfig({
    test: {
      // test/e2e runs real git, tree-sitter and language servers, in its hooks as well as its tests.
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  }),
)
