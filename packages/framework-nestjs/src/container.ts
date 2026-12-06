import { asSyntaxNode, declaratorValue, type SyntaxNode, writtenChildren } from "@aburi/core"
import type {
  Decorator,
  ImportEdge,
  Injection,
  InjectionToken,
  ProviderRegistration,
  Signature,
} from "@aburi/types"
import { type ImportedBindings, isNestjsModule, resolveDecoratorName } from "./imports"
import { propertiesOf, readWrittenValue, type WrittenValue } from "./written-value"

type Parameter = Signature["inputs"][number]

const INJECT = "Inject"
// Leaves the token to the parameter's type, as no decorator does.
const OPTIONAL = "Optional"
const FORWARD_REF = "forwardRef"

export function importsNestjs(imports: readonly ImportEdge[]): boolean {
  return imports.some(
    (edge) =>
      isNestjsModule(edge.source) ||
      [...(edge.origins?.values() ?? [])].some((origin) => isNestjsModule(origin)),
  )
}

/** Each parameter property NestJS fills by a token, in parameter order. */
export function injectionsOf(
  parameters: readonly Parameter[],
  bindings: ImportedBindings,
): Injection[] {
  return parameters.flatMap((parameter) => {
    if ((parameter.modifiers?.length ?? 0) === 0) return []
    const token = tokenOfParameter(parameter, bindings)
    return token === null ? [] : [{ member: parameter.name, token }]
  })
}

// Another library's decorator (`@InjectRepository(User)`) decides what the parameter is handed.
function tokenOfParameter(parameter: Parameter, bindings: ImportedBindings): InjectionToken | null {
  let injected: WrittenValue | null = null
  for (const written of parameter.decorators ?? []) {
    const decorator = readWrittenValue(written)
    const path =
      decorator.kind === "call" ? decorator.callee : decorator.kind === "name" ? decorator.path : ""
    const resolved = resolveDecoratorName(decoratorNamed(path), bindings)
    if (resolved?.canonical === OPTIONAL) continue
    if (resolved?.canonical !== INJECT || decorator.kind !== "call") return null
    injected = decorator
  }
  if (injected?.kind !== "call" || injected.args.length === 0) {
    return tokenOfValue(readWrittenValue(parameter.type))
  }
  const [argument] = injected.args
  if (argument?.kind === "call" && decoratorNamed(argument.callee).name === FORWARD_REF) {
    const [reference] = argument.args
    return reference?.kind === "arrow" && reference.body.kind === "name"
      ? { name: reference.body.path }
      : null
  }
  return argument === undefined ? null : tokenOfValue(argument)
}

function decoratorNamed(path: string): Pick<Decorator, "name" | "qualifier"> {
  const dot = path.lastIndexOf(".")
  return dot < 0 ? { name: path } : { name: path.slice(dot + 1), qualifier: path.slice(0, dot) }
}

function tokenOfValue(value: WrittenValue): InjectionToken | null {
  if (value.kind === "name") return { name: value.path }
  if (value.kind === "string") return { literal: value.value }
  return null
}

/** The value a `const` the file declares at its top level holds, by its name. */
export type FileConstants = (name: string) => WrittenValue | null

/**
 * What each entry of the `providers` array a `@Module` argument writes registers, in order, an
 * array a `const` of the module's file holds read where the decorator names or spreads it.
 */
export function providersOf(
  decorator: Decorator,
  constants: FileConstants,
): ProviderRegistration[] {
  const [argument] = decorator.arguments
  if (argument === undefined) return []
  const metadata = readWrittenValue(argument)
  if (metadata.kind !== "object") return []
  const providers = propertiesOf(metadata.entries).get("providers")
  if (providers === undefined) return []
  return entriesOf(providers, constants, new Set()).flatMap(registrationOf)
}

// A name spread twice, or an array that spreads itself, is read once.
function entriesOf(
  value: WrittenValue,
  constants: FileConstants,
  read: Set<string>,
): WrittenValue[] {
  if (value.kind === "name") {
    if (read.has(value.path)) return []
    read.add(value.path)
    const held = constants(value.path)
    return held === null ? [] : entriesOf(held, constants, read)
  }
  if (value.kind !== "array") return []
  return value.elements.flatMap((element) =>
    element.kind === "spread" ? entriesOf(element.argument, constants, read) : [element],
  )
}

/** Reads the `const` declarations of the file `node` is written in, once a name is asked for. */
export function fileConstantsAround(node: unknown): FileConstants {
  let byName: ReadonlyMap<string, SyntaxNode> | null = null
  return (name) => {
    byName ??= topLevelConstants(asSyntaxNode(node))
    const value = byName.get(name)
    return value === undefined ? null : readWrittenValue(value.text)
  }
}

// A `let` or a `var` may hold another array by the time the decorator runs.
function topLevelConstants(node: SyntaxNode | null): ReadonlyMap<string, SyntaxNode> {
  const constants = new Map<string, SyntaxNode>()
  if (node === null) return constants
  for (const statement of writtenChildren(moduleRoot(node))) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (declaration?.type !== "lexical_declaration" || declaration.children[0]?.type !== "const") {
      continue
    }
    for (const declarator of writtenChildren(declaration)) {
      const declared = declarator.childForFieldName("name")
      if (declared?.type !== "identifier" || constants.has(declared.text)) continue
      const value = declaratorValue(declaration, declared.text)
      if (value !== null) constants.set(declared.text, value)
    }
  }
  return constants
}

function moduleRoot(node: SyntaxNode): SyntaxNode {
  let cursor = node
  for (;;) {
    const parent = "parent" in cursor ? asSyntaxNode(cursor.parent) : null
    if (parent === null) return cursor
    cursor = parent
  }
}

function registrationOf(entry: WrittenValue): ProviderRegistration[] {
  if (entry.kind === "name") {
    return [{ token: { name: entry.path }, provides: { class: entry.path } }]
  }
  if (entry.kind !== "object") return []
  const properties = propertiesOf(entry.entries)
  const provide = properties.get("provide")
  const token = provide === undefined ? null : tokenOfValue(provide)
  if (token === null) return []
  // A spread, a method or a computed key may write any of the keys, so what the entry registers
  // is not written here.
  if (entry.entries.some((property) => property.key === null)) return [{ token, provides: null }]
  // NestJS reads the keys in this order, whichever else the entry writes.
  const useClass = properties.get("useClass")
  if (useClass !== undefined) {
    return [{ token, provides: useClass.kind === "name" ? { class: useClass.path } : null }]
  }
  if (properties.has("useValue") || properties.has("useFactory")) return [{ token, provides: null }]
  const useExisting = properties.get("useExisting")
  if (useExisting === undefined) return []
  const existing = tokenOfValue(useExisting)
  return [{ token, provides: existing === null ? null : { token: existing } }]
}
