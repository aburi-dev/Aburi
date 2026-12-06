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
    const type = readWrittenValue(parameter.type)
    return type.kind === "name" ? { name: type.path } : null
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

// A name spread twice, or an array that spreads itself, is read once. The container registers what
// either branch of a conditional holds, whichever one runs.
function entriesOf(
  value: WrittenValue,
  constants: FileConstants,
  read: Set<string>,
): WrittenValue[] {
  switch (value.kind) {
    case "name": {
      if (read.has(value.path)) return []
      read.add(value.path)
      const held = constants(value.path)
      return held === null ? [] : entriesOf(held, constants, read)
    }
    case "conditional":
      return [
        ...entriesOf(value.consequence, constants, read),
        ...entriesOf(value.alternative, constants, read),
      ]
    case "array":
      return value.elements.flatMap((element) =>
        element.kind === "spread"
          ? entriesOf(element.argument, constants, read)
          : providedBy(element, constants, new Set()),
      )
    default:
      return []
  }
}

// A name no `const` of the file declares is the class it names. One that a `const` declares is
// what the `const` holds, which NestJS reads as a provider only where it is an object or a class.
function providedBy(
  element: WrittenValue,
  constants: FileConstants,
  aliases: Set<string>,
): WrittenValue[] {
  if (element.kind === "conditional") {
    return [
      ...providedBy(element.consequence, constants, aliases),
      ...providedBy(element.alternative, constants, aliases),
    ]
  }
  if (element.kind !== "name") return [element]
  if (aliases.has(element.path)) return []
  aliases.add(element.path)
  const held = constants(element.path)
  if (held === null) return [element]
  return held.kind === "name" || held.kind === "object" || held.kind === "conditional"
    ? providedBy(held, constants, aliases)
    : []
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
  const tokens = provide === undefined ? [] : branchesOf(provide).flatMap(tokenOrNothing)
  return providedFor(entry).flatMap((provides) => tokens.map((token) => ({ token, provides })))
}

function providedFor(
  entry: Extract<WrittenValue, { kind: "object" }>,
): ProviderRegistration["provides"][] {
  // A spread, a method or a computed key may write any of the keys, so what the entry registers
  // is not written here.
  if (entry.entries.some((property) => property.key === null)) return [null]
  const properties = propertiesOf(entry.entries)
  // NestJS reads the keys in this order, whichever else the entry writes.
  const useClass = properties.get("useClass")
  if (useClass !== undefined) {
    return branchesOf(useClass).map((branch) =>
      branch.kind === "name" ? { class: branch.path } : null,
    )
  }
  if (properties.has("useValue") || properties.has("useFactory")) return [null]
  const useExisting = properties.get("useExisting")
  if (useExisting === undefined) return []
  return branchesOf(useExisting).map((branch) => {
    const existing = tokenOfValue(branch)
    return existing === null ? null : { token: existing }
  })
}

function branchesOf(value: WrittenValue): WrittenValue[] {
  return value.kind === "conditional"
    ? [...branchesOf(value.consequence), ...branchesOf(value.alternative)]
    : [value]
}

function tokenOrNothing(value: WrittenValue): InjectionToken[] {
  const token = tokenOfValue(value)
  return token === null ? [] : [token]
}
