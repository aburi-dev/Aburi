import { declaratorValue, type SyntaxNode, unwrapValue, writtenChildren } from "@aburi/core"
import type { FrameworkClassifyContext, ImportEdge } from "@aburi/types"
import {
  type Context,
  declaredNames,
  type Loader,
  load,
  newSink,
  rootContext,
  type Sink,
  statementRegistrations,
} from "./context"
import type { FastifyImports } from "./imports"
import { factoryCallOf, providerAliasOf, type Wrapped, wrapperOf } from "./instances"
import {
  chainRoot,
  type FastifyFile,
  type LocalPlugin,
  type Registration,
  registrationsOn,
} from "./registrations"
import { bodyStatements, firstParameter, isInlineFunction, statementCall } from "./syntax"

/** What a module makes, declares and registers, read once all of it has loaded. */
export interface ModuleReading {
  readonly file: FastifyFile
  /** The names it binds to an instance it makes, or to one of those through `withTypeProvider`. */
  readonly instances: ReadonlySet<string>
  /** The functions it hands `fastify-plugin` by name. */
  readonly wrapped: ReadonlySet<string>
  /** What a top-level registration statement collects, by the call it makes. */
  statementSink(call: SyntaxNode): Sink | undefined
  /** What a plugin the module declares collects, once for each place it is registered or loaded. */
  pluginSinks(name: string): readonly Sink[]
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

interface Statement {
  readonly key: string
  /** The name of the instance it registers on, an alias read as the name it stands for. */
  readonly root: string
  readonly registrations: readonly Registration[]
}

function readModule(program: SyntaxNode, imports: FastifyImports): ModuleReading {
  const declared = declarationsOf(program)
  const { plugins, owners, wrapped } = pluginsOf(declared, imports)
  const file: FastifyFile = { imports, plugins }
  const instances = new Set<string>()
  const roots = new Map<string, string>()
  const statements: Statement[] = []
  for (const statement of declared.statements) {
    if (statement.type === "lexical_declaration" || statement.type === "variable_declaration") {
      for (const name of declaredNames(statement)) {
        const value = declaratorValue(statement, name)
        if (value === null) continue
        if (factoryCallOf(value, imports) !== null) instances.add(name)
        const of = providerAliasOf(value)
        if (of === null) continue
        roots.set(name, roots.get(of) ?? of)
        if (instances.has(of)) instances.add(name)
      }
      continue
    }
    const call = statementCall(statement)
    const root = call === null ? null : chainRoot(call)
    if (call === null || root === null) continue
    const registrations = registrationsOn(call, root, file)
    statements.push({ key: statementKey(call), root: roots.get(root) ?? root, registrations })
  }
  const mounts = new Map<string, Sink[]>()
  const loader: Loader = {
    file,
    mountOf(name) {
      const sink = newSink()
      mounts.set(name, [...(mounts.get(name) ?? []), sink])
      return sink
    },
  }
  const sinks = new Map<string, Sink>()
  const contexts = new Map<string, Context>()
  for (const { key, root, registrations } of statements) {
    const context = contexts.get(root) ?? rootContext()
    contexts.set(root, context)
    const sink = sinks.get(key) ?? newSink()
    sinks.set(key, sink)
    load(registrations, context, [sink], loader)
  }
  // A plugin the module never registers is read as written, under no prefix: wherever another
  // module registers it, that module's `register` carries the prefix.
  const registered = new Set(owners.flatMap((owner) => namesRegistered(bodyOf(owner, file), file)))
  const unmounted = (owner: LocalPlugin): boolean => !mounts.has(owner.name)
  for (const owner of owners) {
    if (unmounted(owner) && !registered.has(owner.name)) loadAsWritten(owner, loader)
  }
  // Plugins that only register each other are read as written too.
  for (const owner of owners) if (unmounted(owner)) loadAsWritten(owner, loader)
  return {
    file,
    instances,
    wrapped,
    statementSink: (call) => sinks.get(statementKey(call)),
    pluginSinks: (name) => mounts.get(name) ?? [],
  }
}

function loadAsWritten(owner: LocalPlugin, loader: Loader): void {
  const sink = loader.mountOf(owner.name)
  load(bodyOf(owner, loader.file), rootContext(), [sink], loader, new Set([owner.name]))
}

function bodyOf(owner: LocalPlugin, file: FastifyFile): Registration[] {
  return statementRegistrations(bodyStatements(owner.fn), owner.instance, file)
}

/** The plugins a body registers by a name the module declares, in place at any depth included. */
function namesRegistered(registrations: readonly Registration[], file: FastifyFile): string[] {
  return registrations.flatMap((registration) => {
    if (registration.kind !== "register" || registration.body === null) return []
    const { body } = registration
    if (body.name !== null) return [body.name]
    const own = statementRegistrations(bodyStatements(body.fn), body.instance, file)
    return namesRegistered(own, file)
  })
}

// Two statements share a key only where one call is written twice on a line, and those two
// register alike.
function statementKey(call: SyntaxNode): string {
  return `${call.startPosition.row}\u0000${call.text}`
}

interface Declared {
  /** Each top-level statement, an export's declaration in place of the export. */
  readonly statements: readonly SyntaxNode[]
  readonly functions: ReadonlyMap<string, SyntaxNode>
  /** Each top-level binding's value, by its name. */
  readonly values: ReadonlyMap<string, SyntaxNode>
  readonly defaultExport: SyntaxNode | null
  /** What `module.exports =` is assigned. */
  readonly moduleExports: readonly SyntaxNode[]
}

function declarationsOf(program: SyntaxNode): Declared {
  const statements: SyntaxNode[] = []
  const functions = new Map<string, SyntaxNode>()
  const values = new Map<string, SyntaxNode>()
  const moduleExports: SyntaxNode[] = []
  let defaultExport: SyntaxNode | null = null
  for (const statement of writtenChildren(program)) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (declaration === null) {
      defaultExport = statement.childForFieldName("value") ?? defaultExport
      continue
    }
    statements.push(declaration)
    if (declaration.type === "function_declaration") {
      const name = declaration.childForFieldName("name")
      if (name !== null) functions.set(name.text, declaration)
    } else if (
      declaration.type === "lexical_declaration" ||
      declaration.type === "variable_declaration"
    ) {
      for (const name of declaredNames(declaration)) {
        const value = declaratorValue(declaration, name)
        if (value !== null) values.set(name, value)
      }
    } else {
      const assigned = moduleExportsValue(declaration)
      if (assigned !== null) moduleExports.push(assigned)
    }
  }
  return { statements, functions, values, defaultExport, moduleExports }
}

function moduleExportsValue(statement: SyntaxNode): SyntaxNode | null {
  const [assignment] = statement.type === "expression_statement" ? writtenChildren(statement) : []
  if (assignment?.type !== "assignment_expression") return null
  const left = assignment.childForFieldName("left")
  return left?.text === "module.exports" ? assignment.childForFieldName("right") : null
}

interface Plugins {
  /** By each name a `register` may hand one under: its own, or a binding that wraps it. */
  readonly plugins: ReadonlyMap<string, LocalPlugin>
  /** Each function that may be a plugin's Symbol, in the order the module declares them. */
  readonly owners: readonly LocalPlugin[]
  readonly wrapped: ReadonlySet<string>
}

// The name the language plugin gives a default export that no declaration names.
const DEFAULT_EXPORT = "<default>"

function pluginsOf(declared: Declared, imports: FastifyImports): Plugins {
  const functions = new Map(declared.functions)
  const wrappers = new Map<string, Wrapped>()
  for (const [name, value] of declared.values) {
    const unwrapped = unwrapValue(value)
    if (isInlineFunction(unwrapped)) functions.set(name, unwrapped)
    const wrapper = wrapperOf(value, imports)
    if (wrapper !== null) wrappers.set(name, wrapper)
  }
  const exported = [declared.defaultExport, ...declared.moduleExports].flatMap((value) =>
    value === null ? [] : (wrapperOf(value, imports) ?? []),
  )
  // `fastify-plugin` marks the function it is handed and hands that function back, so the function
  // runs in its parent's context under any name.
  const shared = new Map<string, boolean>()
  for (const { plugin, sharesContext } of [...wrappers.values(), ...exported]) {
    const named = unwrapValue(plugin)
    if (named.type === "identifier" && functions.has(named.text)) {
      shared.set(named.text, sharesContext)
    }
  }
  const plugins = new Map<string, LocalPlugin>()
  const owners: LocalPlugin[] = []
  const own = (name: string, fn: SyntaxNode, sharesContext: boolean): LocalPlugin | null => {
    const parameter = firstParameter(fn)
    if (parameter === null) return null
    const owner = { name, fn, instance: parameter.name, sharesContext }
    owners.push(owner)
    return owner
  }
  for (const [name, fn] of functions) {
    const owner = own(name, fn, shared.get(name) ?? false)
    if (owner !== null) plugins.set(name, owner)
  }
  for (const [name, { plugin, sharesContext }] of wrappers) {
    const written = unwrapValue(plugin)
    const owner = isInlineFunction(written)
      ? own(name, written, sharesContext)
      : written.type === "identifier"
        ? (plugins.get(written.text) ?? null)
        : null
    if (owner !== null) plugins.set(name, { ...owner, sharesContext })
  }
  const { defaultExport } = declared
  if (defaultExport !== null) {
    const wrapper = wrapperOf(defaultExport, imports)
    const written = unwrapValue(wrapper?.plugin ?? defaultExport)
    if (isInlineFunction(written)) own(DEFAULT_EXPORT, written, wrapper?.sharesContext ?? false)
  }
  return { plugins, owners, wrapped: new Set(shared.keys()) }
}
