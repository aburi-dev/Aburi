import { type LibraryNames, libraryNamesOf } from "@aburi/javascript-support"
import type { FrameworkClassifyContext } from "@aburi/types"

/** What a name of Hono's packages is to what the scan reads. */
export type HonoImportRole =
  /** A class a `new` of which makes an app. */
  | "app-class"
  /** A function a call of which defines a middleware handler. */
  | "middleware-definer"
  /** A function a call of which makes a factory, whose `createApp` and `createMiddleware` are Hono's. */
  | "factory-maker"
  /** A function that makes one handler of those it is handed, which Hono registers one by one. */
  | "handler-composer"
  /** Hono's type of a middleware handler. */
  | "middleware-type"

export type HonoNames = LibraryNames<HonoImportRole>

const HONO = "hono"
const HONO_SCOPE = "@hono/"

const exportsOf = (...exports: readonly (readonly [string, HonoImportRole])[]) => new Map(exports)

export const honoNamesOf: (ctx: Pick<FrameworkClassifyContext, "imports">) => HonoNames =
  libraryNamesOf<HonoImportRole>({
    exports: new Map([
      [HONO, exportsOf(["Hono", "app-class"], ["MiddlewareHandler", "middleware-type"])],
      // The presets differ from `hono` in the router they build an app with.
      ["hono/tiny", exportsOf(["Hono", "app-class"])],
      ["hono/quick", exportsOf(["Hono", "app-class"])],
      ["hono/types", exportsOf(["MiddlewareHandler", "middleware-type"])],
      [
        "hono/factory",
        exportsOf(["createMiddleware", "middleware-definer"], ["createFactory", "factory-maker"]),
      ],
      [
        "hono/handler",
        exportsOf(
          ["defineMiddleware", "middleware-definer"],
          ["defineHandler", "handler-composer"],
          ["composeHandlers", "handler-composer"],
        ),
      ],
      // A subclass of Hono's that adds `openapi()` to the methods it routes with.
      ["@hono/zod-openapi", exportsOf(["OpenAPIHono", "app-class"])],
    ]),
    // A type is named in an annotation, which a type-only import binds as well as any.
    types: new Set<HonoImportRole>(["middleware-type"]),
    exportsAssigned: false,
    owns: isHonoSpecifier,
  })

export function isHonoSpecifier(source: string): boolean {
  return source === HONO || source.startsWith(`${HONO}/`) || source.startsWith(HONO_SCOPE)
}

const OTHER_ROUTERS: ReadonlySet<string> = new Set(["express", "fastify", "fastify-plugin"])
const FASTIFY_SCOPE = "@fastify/"

/** Whether the file imports Express or Fastify, whose apps register routes by Hono's method names. */
export function importsOtherRouter({ otherPackages }: HonoNames): boolean {
  return [...otherPackages].some(
    (name) => OTHER_ROUTERS.has(name) || name.startsWith(FASTIFY_SCOPE),
  )
}
