import { declaratorValue, type SyntaxNode, writtenChildren } from "@aburi/core"
import type { FrameworkClassifyContext, ImportEdge } from "@aburi/types"
import type { FastifyImports } from "./imports"
import { factoryCallOf } from "./instances"
import { chainRoot, type Registration, registrationsOn } from "./registrations"
import { statementCall } from "./syntax"

/** What a module's own top level makes and registers. */
export interface ModuleReading {
  /** The names it binds to an instance it makes. */
  readonly instances: ReadonlySet<string>
  /** Each statement's registrations, by the name its chain starts from, in the order written. */
  readonly registrations: ReadonlyMap<string, readonly Registration[]>
}

const read = new WeakMap<readonly ImportEdge[], { content: string; found: ModuleReading }>()

export function moduleOf(
  program: SyntaxNode,
  ctx: FrameworkClassifyContext,
  imports: FastifyImports,
): ModuleReading {
  const cached = read.get(ctx.imports)
  if (cached !== undefined && cached.content === ctx.file.content) return cached.found
  const found = readModule(program, imports)
  read.set(ctx.imports, { content: ctx.file.content, found })
  return found
}

function readModule(program: SyntaxNode, imports: FastifyImports): ModuleReading {
  const instances = new Set<string>()
  const registrations = new Map<string, Registration[]>()
  for (const statement of writtenChildren(program)) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (declaration === null) continue
    if (declaration.type === "lexical_declaration" || declaration.type === "variable_declaration") {
      for (const name of declaredNames(declaration)) {
        const value = declaratorValue(declaration, name)
        if (value !== null && factoryCallOf(value, imports) !== null) instances.add(name)
      }
      continue
    }
    const call = statementCall(declaration)
    const root = call === null ? null : chainRoot(call)
    if (call === null || root === null) continue
    registrations.set(root, [
      ...(registrations.get(root) ?? []),
      ...registrationsOn(call, root, imports),
    ])
  }
  return { instances, registrations }
}

function declaredNames(declaration: SyntaxNode): string[] {
  return writtenChildren(declaration).flatMap((declarator) => {
    const name =
      declarator.type === "variable_declarator" ? declarator.childForFieldName("name") : null
    return name?.type === "identifier" ? [name.text] : []
  })
}
