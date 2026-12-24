import { splitAliasedImportName } from "@aburi/core"
import type { FrameworkClassifyContext, ImportEdge } from "@aburi/types"

/** What the file's imports bind of Fastify and of `fastify-plugin`. */
export interface FastifyImports {
  /** Whether the file imports `fastify`, `fastify-plugin` or an `@fastify/` package. */
  readonly any: boolean
  /** The names a call of which makes an instance. */
  readonly factories: ReadonlySet<string>
  /** The names a call of which hands a plugin back to run in its parent's context. */
  readonly wrappers: ReadonlySet<string>
  /** The namespaces whose member of each name is a factory, or a wrapper. */
  readonly factoryMembers: ReadonlyMap<string, ReadonlySet<string>>
  readonly wrapperMembers: ReadonlyMap<string, ReadonlySet<string>>
}

const FASTIFY = "fastify"
const FASTIFY_PLUGIN = "fastify-plugin"
const FASTIFY_SCOPE = "@fastify/"

const FACTORY_EXPORTS: ReadonlySet<string> = new Set(["default", "fastify"])
const WRAPPER_EXPORTS: ReadonlySet<string> = new Set(["default", "fastifyPlugin"])

const read = new WeakMap<readonly ImportEdge[], FastifyImports>()

export function fastifyImportsOf(ctx: Pick<FrameworkClassifyContext, "imports">): FastifyImports {
  const cached = read.get(ctx.imports)
  if (cached !== undefined) return cached
  const found = readImports(ctx.imports)
  read.set(ctx.imports, found)
  return found
}

export function isFastifySpecifier(source: string): boolean {
  return (
    source === FASTIFY ||
    source.startsWith(`${FASTIFY}/`) ||
    source === FASTIFY_PLUGIN ||
    source.startsWith(FASTIFY_SCOPE)
  )
}

function readImports(imports: readonly ImportEdge[]): FastifyImports {
  const factories = new Set<string>()
  const wrappers = new Set<string>()
  const factoryMembers = new Map<string, ReadonlySet<string>>()
  const wrapperMembers = new Map<string, ReadonlySet<string>>()
  for (const edge of imports) {
    if (edge.dynamic) continue
    const exports =
      edge.source === FASTIFY
        ? FACTORY_EXPORTS
        : edge.source === FASTIFY_PLUGIN
          ? WRAPPER_EXPORTS
          : null
    if (exports === null) continue
    const names = edge.source === FASTIFY ? factories : wrappers
    const members = edge.source === FASTIFY ? factoryMembers : wrapperMembers
    const typeOnly = new Set(edge.typeOnlyLocals ?? [])
    if (edge.namespaceBinding !== undefined && !typeOnly.has(edge.namespaceBinding)) {
      // `require` binds the module's export itself, which both packages make the function.
      names.add(edge.namespaceBinding)
      members.set(edge.namespaceBinding, exports)
    }
    if (edge.symbols === "*") continue
    for (const symbol of edge.symbols) {
      const { imported, local } = splitAliasedImportName(symbol)
      if (exports.has(imported) && !typeOnly.has(local)) names.add(local)
    }
  }
  return {
    any: imports.some((edge) => isFastifySpecifier(edge.source)),
    factories,
    wrappers,
    factoryMembers,
    wrapperMembers,
  }
}
