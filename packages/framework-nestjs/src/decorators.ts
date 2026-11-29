export type NestjsClassRole =
  | "module"
  | "controller"
  | "provider"
  | "filter"
  | "resolver"
  | "gateway"

export interface NestjsClassDecorator {
  extKind: string
  role: NestjsClassRole
}

export const NESTJS_CLASS_DECORATORS: ReadonlyMap<string, NestjsClassDecorator> = new Map([
  ["Module", { extKind: "framework:nestjs:module", role: "module" }],
  ["Controller", { extKind: "framework:nestjs:controller", role: "controller" }],
  ["Injectable", { extKind: "framework:nestjs:provider", role: "provider" }],
  ["Catch", { extKind: "framework:nestjs:filter", role: "filter" }],
  ["Resolver", { extKind: "framework:nestjs:resolver", role: "resolver" }],
  ["WebSocketGateway", { extKind: "framework:nestjs:gateway", role: "gateway" }],
])

/** The class roles whose handlers NestJS runs a class-level guard, interceptor, pipe or filter around. */
export const NESTJS_HANDLER_HOST_ROLES: ReadonlySet<NestjsClassRole> = new Set([
  "controller",
  "resolver",
  "gateway",
])

export const NESTJS_HTTP_METHOD_DECORATORS: ReadonlySet<string> = new Set([
  "Get",
  "Post",
  "Put",
  "Delete",
  "Patch",
  "Options",
  "Head",
  "Search",
  "All",
  "Sse",
])

export const NESTJS_HANDLER_DECORATORS: ReadonlySet<string> = new Set([
  "UseGuards",
  "UseInterceptors",
  "UsePipes",
  "UseFilters",
])

export const NESTJS_PATTERN_DECORATORS: ReadonlySet<string> = new Set([
  "MessagePattern",
  "EventPattern",
  "SubscribeMessage",
  "GrpcMethod",
  "GrpcStreamMethod",
  "GrpcStreamCall",
])

export const NESTJS_GRAPHQL_OPERATION_DECORATORS: ReadonlySet<string> = new Set([
  "Query",
  "Mutation",
  "Subscription",
  "ResolveField",
  "ResolveReference",
])

const SCHEDULE = "@nestjs/schedule"

/** Methods NestJS calls on a schedule or an in-process event rather than a request, by the package that defines each. */
const TRIGGER_PACKAGES: ReadonlyMap<string, string> = new Map([
  ["Cron", SCHEDULE],
  ["Interval", SCHEDULE],
  ["Timeout", SCHEDULE],
  ["OnEvent", "@nestjs/event-emitter"],
])

export const NESTJS_TRIGGER_DECORATORS: ReadonlySet<string> = new Set(TRIGGER_PACKAGES.keys())

const GRAPHQL = "@nestjs/graphql"

// Other libraries give these names a meaning of their own (`Query` is also `@nestjs/common`'s
// parameter decorator, `Resolver` is type-graphql's, `Timeout` is everyone's), so a written name
// says nothing until the scan traces it to the one package that defines this one.
export const NESTJS_DECORATOR_PACKAGES: ReadonlyMap<string, string> = new Map([
  ["Resolver", GRAPHQL],
  ...Array.from(NESTJS_GRAPHQL_OPERATION_DECORATORS, (name): [string, string] => [name, GRAPHQL]),
  ...TRIGGER_PACKAGES,
])

/** `nestjsPackage` is the `@nestjs/*` package the scan traced the name to, `null` when it traced none. */
export function isFromDefiningPackage(name: string, nestjsPackage: string | null): boolean {
  const required = NESTJS_DECORATOR_PACKAGES.get(name)
  return required === undefined || required === nestjsPackage
}

/** The order a method takes its role in: a route says what calls it, a trigger when, a handler only what runs around it. */
export const NESTJS_METHOD_ROLES = ["route", "trigger", "handler"] as const

export type NestjsMethodRole = (typeof NESTJS_METHOD_ROLES)[number]

export function methodRoleOf(name: string): NestjsMethodRole | null {
  if (
    NESTJS_HTTP_METHOD_DECORATORS.has(name) ||
    NESTJS_PATTERN_DECORATORS.has(name) ||
    NESTJS_GRAPHQL_OPERATION_DECORATORS.has(name)
  ) {
    return "route"
  }
  if (NESTJS_TRIGGER_DECORATORS.has(name)) return "trigger"
  if (NESTJS_HANDLER_DECORATORS.has(name)) return "handler"
  return null
}

/** `nestjsPackage` is the one `resolveDecoratorName` traced the name to. */
export function isMethodBoundaryDecorator(
  name: string,
  nestjsPackage: string | null = null,
): boolean {
  return methodRoleOf(name) !== null && isFromDefiningPackage(name, nestjsPackage)
}

/** `nestjsPackage` is the one `resolveDecoratorName` traced the name to. */
export function classifyClassDecorator(
  name: string,
  nestjsPackage: string | null = null,
): NestjsClassDecorator | undefined {
  return isFromDefiningPackage(name, nestjsPackage) ? NESTJS_CLASS_DECORATORS.get(name) : undefined
}
