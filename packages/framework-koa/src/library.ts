import { type LibraryNames, libraryNamesOf } from "@aburi/javascript-support"
import type { FrameworkClassifyContext } from "@aburi/types"

/** What a name of Koa's packages is to what the scan reads. */
export type KoaRole =
  | "app"
  | "router"
  /** `koa-mount`'s, which serves an app or a middleware under a path. */
  | "mount"
  /** Makes one middleware of those it is handed. */
  | "compose"
  /** `koa-combine-routers`', which gives a function whose result serves every router it is handed. */
  | "combine"
  /** `koa-route`'s, whose methods each make a middleware that answers one route. */
  | "route"
  | "middleware-type"
  | "context-type"
  | "next-type"

export type KoaNames = LibraryNames<KoaRole>

const KOA = "koa"
const KOA_SCOPE = "@koa/"
const KOA_PREFIX = "koa-"

const ROUTER_EXPORTS: ReadonlyMap<string, KoaRole> = new Map([
  ["default", "router"],
  ["Router", "router"],
  ["Middleware", "middleware-type"],
  ["RouterMiddleware", "middleware-type"],
  ["IMiddleware", "middleware-type"],
  ["RouterContext", "context-type"],
  ["IRouterContext", "context-type"],
])

export const koaNamesOf: (ctx: Pick<FrameworkClassifyContext, "imports">) => KoaNames =
  libraryNamesOf<KoaRole>({
    exports: new Map<string, ReadonlyMap<string, KoaRole>>([
      [
        KOA,
        new Map<string, KoaRole>([
          ["default", "app"],
          ["Middleware", "middleware-type"],
          ["Context", "context-type"],
          ["ParameterizedContext", "context-type"],
          ["ExtendableContext", "context-type"],
          ["Next", "next-type"],
        ]),
      ],
      ["@koa/router", ROUTER_EXPORTS],
      ["koa-router", ROUTER_EXPORTS],
      ["koa-mount", new Map([["default", "mount"]])],
      ["koa-compose", new Map([["default", "compose"]])],
      ["koa-combine-routers", new Map([["default", "combine"]])],
      ["koa-route", new Map([["default", "route"]])],
    ]),
    // Each is a class or a type of one, which a parameter is annotated with too.
    types: new Set<KoaRole>(["app", "router", "middleware-type", "context-type", "next-type"]),
    exportsAssigned: true,
    owns: (specifier) =>
      specifier === KOA || specifier.startsWith(KOA_PREFIX) || specifier.startsWith(KOA_SCOPE),
  })
