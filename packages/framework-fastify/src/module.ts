import {
  type ClassifiedFile,
  declaratorValue,
  oncePerModule,
  type SyntaxNode,
  statementCall,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import {
  type Context,
  type Loader,
  load,
  newSink,
  ownInstance,
  registrationsIn,
  rootContext,
  type Sink,
  statementRegistrations,
} from "./context"
import { type FastifyImports, fastifyImportsOf } from "./imports"
import { factoryCallOf, providerAliasOf, type Wrapped, wrapperOf } from "./instances"
import { moduleNames, namesWithin, readStrings } from "./names"
import {
  chainRoot,
  handedOn,
  type LocalPlugin,
  type Names,
  type PluginBody,
  type Registration,
  registrationsOn,
} from "./registrations"
import {
  bodyStatements,
  declaredNames,
  firstParameter,
  isInlineFunction,
  isVariableDeclaration,
} from "./syntax"

/** What a module makes, declares and registers, read once all of it has loaded. */
export interface ModuleReading {
  readonly names: Names
  /** The names it binds to an instance it makes, or to one of those through `withTypeProvider`. */
  readonly instances: ReadonlySet<string>
  /** The functions it hands `fastify-plugin` by name. */
  readonly wrapped: ReadonlySet<string>
  /** What a top-level registration statement collects, by the call it makes. */
  statementSink(call: SyntaxNode): Sink | undefined
  /** What a plugin the module declares collects, once for each place it is registered or loaded. */
  pluginSinks(name: string): readonly Sink[]
  /** What the functions the module calls with an instance it makes register on it. */
  handedSink(instance: string): Sink | undefined
  /** What a function of the module registers on an instance it makes itself. */
  factorySink(name: string): Sink | undefined
}

/** The reading of the module `node` is written in. */
export const moduleOf: (ctx: ClassifiedFile, node: SyntaxNode) => ModuleReading = oncePerModule(
  (ctx, program) => readModule(program, fastifyImportsOf(ctx)),
)

interface Statement {
  /** The name of the instance it registers on, an alias read as the name it stands for. */
  readonly root: string
  readonly sink: Sink
  /** Whether the instance's own Symbol collects it, a call handed the instance being none. */
  readonly own: boolean
  readonly registrations: readonly Registration[]
}

function readModule(program: SyntaxNode, imports: FastifyImports): ModuleReading {
  const declared = declarationsOf(program)
  const { plugins, owners, wrapped } = pluginsOf(declared, imports)
  const strings = new Map<string, string>()
  const names = moduleNames(imports, plugins, strings)
  for (const statement of declared.statements) {
    if (isVariableDeclaration(statement)) readStrings(statement, names.stringOf, strings)
  }
  const instances = new Set<string>()
  const roots = new Map<string, string>()
  const calls = new Map<string, Sink>()
  const handed = new Map<string, Sink>()
  const statements: Statement[] = []
  for (const statement of declared.statements) {
    if (isVariableDeclaration(statement)) {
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
    if (call === null) continue
    const on = handedOn(call, instances, names)
    if (on !== null) {
      const root = roots.get(on.instance) ?? on.instance
      statements.push({ sink: sinkAt(handed, root), root, own: true, registrations: [on] })
      continue
    }
    const root = chainRoot(call)
    if (root === null) continue
    const registrations = registrationsOn(call, root, names)
    const sink = sinkAt(calls, statementKey(call))
    statements.push({ sink, root: roots.get(root) ?? root, own: false, registrations })
  }
  const mounts = new Map<string, Sink[]>()
  const loader: Loader = {
    names,
    mountOf(name) {
      const sink = newSink()
      mounts.set(name, [...(mounts.get(name) ?? []), sink])
      return sink
    },
  }
  const contexts = new Map<string, Context>()
  for (const { sink, root, own, registrations } of statements) {
    const context = contexts.get(root) ?? rootContext()
    contexts.set(root, context)
    const place = { on: own ? undefined : root, prefix: "" }
    load(registrations, { context, place, names }, sink, loader)
  }
  const factories = new Map<string, Sink>()
  for (const [name, fn] of declared.functions) {
    const made = instancesMadeIn(fn, imports)
    if (made.size === 0) continue
    const within = namesWithin(names, fn)
    const registrations = statementRegistrations(bodyStatements(fn), made, within)
    if (registrations.length === 0) continue
    load(registrations, ownInstance(within), sinkAt(factories, name), loader)
  }
  // A plugin the module never registers is read as written, under no prefix: wherever another
  // module registers it, that module's `register` carries the prefix.
  const registered = new Set(owners.flatMap((owner) => namesRegistered(owner, names)))
  const unmounted = (owner: Owner): boolean => !mounts.has(owner.name)
  for (const owner of owners) {
    if (unmounted(owner) && !registered.has(owner.name)) loadAsWritten(owner, loader)
  }
  // Plugins that only register each other are read as written too.
  for (const owner of owners) if (unmounted(owner)) loadAsWritten(owner, loader)
  return {
    names,
    instances,
    wrapped,
    statementSink: (call) => calls.get(statementKey(call)),
    pluginSinks: (name) => mounts.get(name) ?? [],
    handedSink: (instance) => handed.get(instance),
    factorySink: (name) => factories.get(name),
  }
}

function sinkAt(sinks: Map<string, Sink>, key: string): Sink {
  const sink = sinks.get(key) ?? newSink()
  sinks.set(key, sink)
  return sink
}

function instancesMadeIn(fn: SyntaxNode, imports: FastifyImports): ReadonlySet<string> {
  const made = bodyStatements(fn)
    .filter(isVariableDeclaration)
    .flatMap((statement) =>
      declaredNames(statement).filter((name) => {
        const value = declaratorValue(statement, name)
        return value !== null && factoryCallOf(value, imports) !== null
      }),
    )
  return new Set(made)
}

function loadAsWritten(owner: Owner, loader: Loader): void {
  const names = namesWithin(loader.names, owner.fn)
  const sink = loader.mountOf(owner.name)
  load(registrationsIn(owner, names), ownInstance(names), sink, loader, new Set([owner.name]))
}

/** The plugins a body registers by a name the module declares, in place at any depth included. */
function namesRegistered(body: PluginBody, outer: Names): string[] {
  const names = namesWithin(outer, body.fn)
  return registrationsIn(body, names).flatMap((registration) => {
    if (registration.kind !== "register" || registration.body === null) return []
    const { body: registered } = registration
    return registered.name === null ? namesRegistered(registered, names) : [registered.name]
  })
}

// Two statements share a key only where one call is written twice on a line, and those two
// register alike.
function statementKey(call: SyntaxNode): string {
  return `${call.startPosition.row}\u0000${call.text}`
}

// The name the language plugin gives a default export that no declaration names.
const DEFAULT_EXPORT = "<default>"

interface Declared {
  /** Each top-level statement, an export's declaration in place of the export. */
  readonly statements: readonly SyntaxNode[]
  /** Each function written at the top level, by the name of the Symbol it is. */
  readonly functions: ReadonlyMap<string, SyntaxNode>
  /** Those a name of the module binds, which a registration may hand on. */
  readonly bound: ReadonlySet<string>
  /** Each top-level binding's value, by its name. */
  readonly values: ReadonlyMap<string, SyntaxNode>
  /** What `export default` and `module.exports =` give. */
  readonly exported: readonly SyntaxNode[]
}

function declarationsOf(program: SyntaxNode): Declared {
  const statements: SyntaxNode[] = []
  const declared = new Map<string, SyntaxNode>()
  const assigned = new Map<string, SyntaxNode>()
  const values = new Map<string, SyntaxNode>()
  const exported: SyntaxNode[] = []
  for (const statement of writtenChildren(program)) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (declaration === null) {
      const value = statement.childForFieldName("value")
      if (value === null) continue
      exported.push(value)
      if (isInlineFunction(value)) assigned.set(DEFAULT_EXPORT, unwrapValue(value))
      continue
    }
    statements.push(declaration)
    if (declaration.type === "function_declaration") {
      const name = declaration.childForFieldName("name")
      if (name !== null) declared.set(name.text, declaration)
    } else if (isVariableDeclaration(declaration)) {
      for (const name of declaredNames(declaration)) {
        const value = declaratorValue(declaration, name)
        if (value === null) continue
        values.set(name, value)
        if (isInlineFunction(value)) declared.set(name, value)
      }
    } else {
      const { targets, value } = commonJsExport(declaration)
      if (value === null) continue
      if (targets.includes(MODULE_EXPORTS)) exported.push(value)
      if (!isInlineFunction(value)) continue
      for (const target of targets) assigned.set(assignedName(target, unwrapValue(value)), value)
    }
  }
  return {
    statements,
    functions: new Map([...assigned, ...declared]),
    bound: new Set(declared.keys()),
    values,
    exported,
  }
}

const MODULE_EXPORTS = "module.exports"
const EXPORTED_MEMBER = /^(?:module\.)?exports\.([\w$]+)$/

/** `exports = module.exports = value`: each export the statement assigns, and the value they hold. */
function commonJsExport(statement: SyntaxNode): {
  readonly targets: readonly string[]
  readonly value: SyntaxNode | null
} {
  const targets: string[] = []
  let [value] = statement.type === "expression_statement" ? writtenChildren(statement) : []
  while (value?.type === "assignment_expression") {
    const target = value.childForFieldName("left")?.text ?? ""
    if (target === MODULE_EXPORTS || EXPORTED_MEMBER.test(target)) targets.push(target)
    value = value.childForFieldName("right") ?? undefined
  }
  return { targets, value: targets.length === 0 || value === undefined ? null : unwrapValue(value) }
}

/** The name of the Symbol a function assigned to an export is, as the language plugin names it. */
function assignedName(target: string, fn: SyntaxNode): string {
  const member = EXPORTED_MEMBER.exec(target)?.[1]
  return member ?? fn.childForFieldName("name")?.text ?? DEFAULT_EXPORT
}

/** A plugin that is a Symbol of the module, or that a binding of the module wraps. */
type Owner = LocalPlugin & { readonly name: string }

interface Plugins {
  /** By each name a `register` may hand one under: its own, or a binding that wraps it. */
  readonly plugins: ReadonlyMap<string, Owner>
  /** Each function that may be a plugin's Symbol, in the order the module declares them. */
  readonly owners: readonly Owner[]
  readonly wrapped: ReadonlySet<string>
}

function pluginsOf(declared: Declared, imports: FastifyImports): Plugins {
  const wrappers = new Map<string, Wrapped>()
  for (const [name, value] of declared.values) {
    const wrapper = wrapperOf(value, imports)
    if (wrapper !== null) wrappers.set(name, wrapper)
  }
  const exported = declared.exported.flatMap((value) => wrapperOf(value, imports) ?? [])
  // `fastify-plugin` marks the function it is handed and hands that function back, so the function
  // runs in its parent's context under any name.
  const shared = new Map<string, boolean>()
  for (const { plugin, sharesContext } of [...wrappers.values(), ...exported]) {
    const named = unwrapValue(plugin)
    if (named.type === "identifier" && declared.bound.has(named.text)) {
      shared.set(named.text, sharesContext)
    }
  }
  const plugins = new Map<string, Owner>()
  const owners: Owner[] = []
  const own = (name: string, fn: SyntaxNode, sharesContext: boolean): Owner | null => {
    const parameter = firstParameter(fn)
    if (parameter === null) return null
    const owner = { name, fn, instance: parameter.name, sharesContext }
    owners.push(owner)
    return owner
  }
  for (const [name, fn] of declared.functions) {
    const owner = own(name, fn, shared.get(name) ?? false)
    if (owner !== null && declared.bound.has(name)) plugins.set(name, owner)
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
  for (const { plugin, sharesContext } of exported) {
    const written = unwrapValue(plugin)
    if (isInlineFunction(written)) own(DEFAULT_EXPORT, written, sharesContext)
  }
  return { plugins, owners, wrapped: new Set(shared.keys()) }
}
