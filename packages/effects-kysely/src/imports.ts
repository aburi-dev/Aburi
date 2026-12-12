import { hasMatchingImport, matchesModuleOrSubpath } from "@aburi/plugin-registry/plugin-input"
import type { ImportEdge } from "@aburi/types"
import { EFFECTS_KYSELY_PLUGIN_NAME } from "./constants"

export const KYSELY_MODULES_LIST = ["kysely"] as const

export const isKyselyModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...KYSELY_MODULES_LIST,
)

export function hasKyselyImport(imports: readonly ImportEdge[], filePath: string): boolean {
  return hasMatchingImport(
    imports,
    { plugin: EFFECTS_KYSELY_PLUGIN_NAME, filePath },
    isKyselyModule,
  )
}
