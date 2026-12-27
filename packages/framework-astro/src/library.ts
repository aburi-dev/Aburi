import { type LibraryNames, libraryNamesOf } from "@aburi/javascript-support"
import type { FrameworkClassifyContext } from "@aburi/types"

/** What a name of Astro's modules is to what the scan reads. */
export type AstroExportRole =
  | "action-definer"
  | "middleware-definer"
  /** Makes one middleware of those it is handed. */
  | "composer"
  | "middleware-type"
  | "context-type"
  | "next-type"

export type AstroNames = LibraryNames<AstroExportRole>

const MIDDLEWARE_EXPORTS: ReadonlyMap<string, AstroExportRole> = new Map([
  ["defineMiddleware", "middleware-definer"],
  ["sequence", "composer"],
])

export const astroNamesOf: (ctx: Pick<FrameworkClassifyContext, "imports">) => AstroNames =
  libraryNamesOf<AstroExportRole>({
    exports: new Map<string, ReadonlyMap<string, AstroExportRole>>([
      ["astro:actions", new Map([["defineAction", "action-definer"]])],
      ["astro:middleware", MIDDLEWARE_EXPORTS],
      ["astro/middleware", MIDDLEWARE_EXPORTS],
      [
        "astro",
        new Map([
          ["MiddlewareHandler", "middleware-type"],
          ["APIContext", "context-type"],
          ["MiddlewareNext", "next-type"],
        ]),
      ],
    ]),
    types: new Set<AstroExportRole>(["middleware-type", "context-type", "next-type"]),
    exportsAssigned: false,
    owns: (specifier) => /^astro(?:$|[:/])/.test(specifier),
  })
