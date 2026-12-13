import { matchesModuleOrSubpath } from "@aburi/plugin-registry/plugin-input"

export const KYSELY_MODULES_LIST = ["kysely"] as const

export const isKyselyModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...KYSELY_MODULES_LIST,
)
