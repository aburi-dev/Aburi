import { matchesModuleOrSubpath } from "@aburi/plugin-registry/plugin-input"

/** `@nestjs/typeorm` is where a NestJS module injects a repository or a data source from. */
export const TYPEORM_MODULES_LIST: readonly string[] = ["typeorm", "@nestjs/typeorm"]

export const isTypeormModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...TYPEORM_MODULES_LIST,
)
