/** The workspace tools Aburi's own detectors record, which no language plugin may declare. */
export const CORE_WORKSPACE_TOOLS: ReadonlySet<string> = new Set([
  "bun",
  "npm",
  "nx",
  "pnpm",
  "turbo",
  "yarn",
])
