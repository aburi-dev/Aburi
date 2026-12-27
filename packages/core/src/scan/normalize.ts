import type {
  CallCandidate,
  CallSiteRef,
  ImportEdge,
  OpaqueAstNode,
  PassedReference,
  Reexport,
  RelativePath,
  ShapeMember,
  SymbolCandidate,
  WrittenImportEdge,
} from "@aburi/types"
import { toNfc } from "../codepoints"
import { documentPathOrViolation, type GrammarViolation } from "../id"
import { compareCodeUnit } from "../order"
import { ruleViolation } from "../rule"
import { describeJsonType } from "./faults"

/**
 * A refused `source.file` is a path the plugin built: `ctx.file.path` was minted at discovery. So
 * the refusal names the plugin, and is handed back for the file's withdrawal rather than thrown.
 */
export function normalizeCandidates(
  written: readonly SymbolCandidate<OpaqueAstNode>[],
  plugin: string,
): SymbolCandidate<OpaqueAstNode>[] | GrammarViolation {
  const subject = `${plugin}'s SymbolCandidate.source.file`
  const candidates: SymbolCandidate<OpaqueAstNode>[] = []
  for (const candidate of written) {
    const file = documentPathOrViolation(candidate.source.file, subject)
    if (typeof file !== "string") return file
    candidates.push(normalizeCandidateStrings(candidate, file))
  }
  return candidates
}

export interface ShapeFault {
  readonly code: "shape-malformed"
  readonly message: string
}

/**
 * What a language plugin's `describeShape` answered for the Symbol `id`: its members, null for no
 * shape, or why the answer is neither, naming the plugin, as a refused path does.
 */
export function writtenShape(
  answer: unknown,
  plugin: string,
  id: string,
): readonly ShapeMember[] | null | ShapeFault {
  if (answer === null || answer === undefined) return null
  if (!Array.isArray(answer)) return shapeFault(describeJsonType(answer), plugin, id)
  const members: unknown[] = answer
  const malformed = members.findIndex((member) => !isShapeMember(member))
  if (malformed < 0) return answer
  return shapeFault(
    `a list whose member ${malformed} is not a string name beside a string text`,
    plugin,
    id,
  )
}

function shapeFault(answered: string, plugin: string, id: string): ShapeFault {
  return {
    code: "shape-malformed",
    message: `${plugin}.describeShape answered ${answered} for ${id}, where a list of members, each a string name and a string text, or null belongs`,
  }
}

export interface RuleFault {
  readonly code: "rule-malformed"
  readonly message: string
}

/**
 * Why the schema refuses the rules `walkBody` wrote for the Symbol `id`, naming the plugin: the
 * list is not one, or the first rule it refuses. Null when each is a Rule. Unchecked, the
 * projection would throw on some of them only when rendering, which costs the run its report and
 * names no file, and the Document would fail the schema on the rest.
 */
export function writtenRulesFault(rules: unknown, plugin: string, id: string): RuleFault | null {
  const wrote = `${plugin}.walkBody, walking ${id}, wrote`
  if (!Array.isArray(rules)) {
    return {
      code: "rule-malformed",
      message: `${wrote} rules as ${describeJsonType(rules)}, where a list of rules belongs`,
    }
  }
  for (const rule of rules) {
    const violation = ruleViolation(rule)
    if (violation !== null) return { code: "rule-malformed", message: `${wrote} ${violation}` }
  }
  return null
}

function isShapeMember(member: unknown): member is ShapeMember {
  if (typeof member !== "object" || member === null) return false
  const { name, text } = member as { name?: unknown; text?: unknown }
  return typeof name === "string" && typeof text === "string"
}

function normalizeCandidateStrings(
  candidate: SymbolCandidate<OpaqueAstNode>,
  file: RelativePath,
): SymbolCandidate<OpaqueAstNode> {
  const writtenName = candidate.name
  const name = typeof writtenName === "string" ? toNfc(writtenName) : writtenName
  const derivedBy = Array.isArray(candidate.derivedBy)
    ? mapPreservingIdentity(candidate.derivedBy, (token) =>
        typeof token === "string" ? toNfc(token) : token,
      )
    : candidate.derivedBy
  const signature = normalizeSignatureStrings(candidate.signature)
  const decorators = normalizeDecoratorNames(candidate.decorators)
  const written = candidate.superclass
  const superclass = typeof written === "string" ? toNfc(written) : written
  const writtenValueType = candidate.valueType
  const valueType =
    typeof writtenValueType === "string" ? toNfc(writtenValueType) : writtenValueType
  const writtenValueCall = candidate.valueCall
  const valueCall = normalizeCallSiteRef(writtenValueCall)
  const writtenReturns = candidate.returns
  const returns = normalizeReturnedValue(writtenReturns)
  const members = candidate.instanceMembers
  const instanceMembers = Array.isArray(members)
    ? mapPreservingIdentity(members, (name) => (typeof name === "string" ? toNfc(name) : name))
    : members
  const writtenInterfaces = candidate.interfaces
  const interfaces = Array.isArray(writtenInterfaces)
    ? mapPreservingIdentity(writtenInterfaces, (name) =>
        typeof name === "string" ? toNfc(name) : name,
      )
    : writtenInterfaces
  if (
    file === candidate.source.file &&
    name === writtenName &&
    derivedBy === candidate.derivedBy &&
    signature === candidate.signature &&
    decorators === candidate.decorators &&
    superclass === written &&
    instanceMembers === members &&
    interfaces === writtenInterfaces &&
    valueType === writtenValueType &&
    valueCall === writtenValueCall &&
    returns === writtenReturns
  ) {
    return candidate
  }
  const next: SymbolCandidate<OpaqueAstNode> = {
    ...candidate,
    name,
    derivedBy,
    source: { ...candidate.source, file },
    signature,
    decorators,
  }
  if (superclass !== undefined) next.superclass = superclass
  if (instanceMembers !== undefined) next.instanceMembers = instanceMembers
  if (interfaces !== undefined) next.interfaces = interfaces
  if (valueType !== undefined) next.valueType = valueType
  if (valueCall !== undefined) next.valueCall = valueCall
  if (returns !== undefined) next.returns = returns
  return next
}

// A plugin outside the tree may write anything here: what is not a string is left for the reader
// to refuse.
function normalizeReturnedValue<T>(written: T): T {
  if (typeof written !== "object" || written === null) return written
  const value: Record<string, unknown> = { ...(written as Record<string, unknown>) }
  let changed = false
  for (const key of ["type", "reference"]) {
    const text = value[key]
    if (typeof text !== "string" || toNfc(text) === text) continue
    value[key] = toNfc(text)
    changed = true
  }
  const call = normalizeCallSiteRef(value.call)
  if (call !== value.call) {
    value.call = call
    changed = true
  }
  return changed ? (value as T) : written
}

function mapPreservingIdentity<L extends readonly unknown[]>(
  items: L,
  transform: (item: L[number]) => L[number],
): L {
  let changed = false
  const next = items.map((item) => {
    const out = transform(item)
    if (out !== item) changed = true
    return out
  })
  return changed ? (next as unknown as L) : items
}

function normalizeDecoratorNames(
  decorators: SymbolCandidate<OpaqueAstNode>["decorators"],
): SymbolCandidate<OpaqueAstNode>["decorators"] {
  return mapPreservingIdentity(decorators, (decorator) => {
    const name = toNfc(decorator.name)
    const written = decorator.qualifier
    const qualifier = typeof written === "string" ? toNfc(written) : written
    if (name === decorator.name && qualifier === written) return decorator
    const next = { ...decorator, name }
    if (qualifier !== undefined) next.qualifier = qualifier
    return next
  })
}

function normalizeSignatureStrings<T extends SymbolCandidate<OpaqueAstNode>["signature"]>(
  signature: T,
): T {
  if (signature === null || signature === undefined) return signature
  const inputs = mapPreservingIdentity(signature.inputs, (input) => {
    const name = toNfc(input.name)
    const written = input.bindings
    if (written === undefined) return name === input.name ? input : { ...input, name }
    const bindings = mapPreservingIdentity(written, toNfc)
    return name === input.name && bindings === written ? input : { ...input, name, bindings }
  })
  const written = signature.overloads
  const overloads =
    written === undefined ? written : mapPreservingIdentity(written, normalizeSignatureStrings)
  const receiverName =
    signature.receiverName === undefined ? undefined : toNfc(signature.receiverName)
  if (
    inputs === signature.inputs &&
    overloads === written &&
    receiverName === signature.receiverName
  ) {
    return signature
  }
  return {
    ...signature,
    inputs,
    ...(receiverName === undefined ? {} : { receiverName }),
    ...(overloads === undefined ? {} : { overloads }),
  } as T
}

export interface ImportEdgeFault {
  readonly code: "import-edge-malformed"
  readonly message: string
}

/**
 * A language plugin's edges, read as `normalizeImportEdge` reads one, or why one cannot be: a name
 * field holding anything but a string, which every later read of it would throw on, far from the
 * plugin and the file.
 */
export interface SeparatePackageFault {
  code: "separate-package-malformed"
  message: string
}

/** The package a parse result sets its file apart in, null for none, or why it cannot be read. */
export function normalizeSeparatePackage(
  written: unknown,
  plugin: string,
): string | null | SeparatePackageFault {
  if (written === undefined) return null
  if (typeof written === "string" && written !== "" && !written.includes("\0")) {
    return toNfc(written)
  }
  return {
    code: "separate-package-malformed",
    message: `${plugin} wrote ParseResult.separatePackage as ${typeof written === "string" ? JSON.stringify(written) : describeJsonType(written)}, where a non-empty string without NUL or no key belongs`,
  }
}

export interface ExportedNamesFault {
  readonly code: "exported-names-malformed"
  readonly message: string
}

/** The names a parse result says its file exports, or why they cannot be read. */
export function normalizeExportedNames(
  written: unknown,
  plugin: string,
): readonly string[] | ExportedNamesFault {
  if (written === undefined) return []
  if (isStringList(written)) return written.map(toNfc)
  return {
    code: "exported-names-malformed",
    message: `${plugin} wrote ParseResult.exportedNames as ${describeJsonType(written)}, where a list of strings or no key belongs`,
  }
}

export interface DirectivesFault {
  readonly code: "directives-malformed"
  readonly message: string
}

/** The directives a parse result says its module opens with, each once and ascending, or why they cannot be read. */
export function normalizeDirectives(
  written: unknown,
  plugin: string,
): readonly string[] | DirectivesFault {
  if (written === undefined) return []
  if (isStringList(written) && !written.includes("")) {
    return [...new Set(written.map(toNfc))].sort(compareCodeUnit)
  }
  return {
    code: "directives-malformed",
    message: `${plugin} wrote ParseResult.directives as ${describeJsonType(written)}, where a list of non-empty strings or no key belongs`,
  }
}

function isStringList(written: unknown): written is string[] {
  return Array.isArray(written) && written.every((entry) => typeof entry === "string")
}

export function normalizeImportEdges(
  written: readonly WrittenImportEdge[],
  plugin: string,
): ImportEdge[] | ImportEdgeFault {
  const edges: ImportEdge[] = []
  for (const edge of written) {
    for (const field of ["namespaceBinding", "bindsIn"] as const) {
      const value: unknown = edge[field]
      if (value === undefined || typeof value === "string") continue
      return {
        code: "import-edge-malformed",
        message: `${plugin} wrote ImportEdge.${field} as ${describeJsonType(value)} on the edge of "${String(edge.source)}" at line ${String(edge.line)}, where a string or no key belongs`,
      }
    }
    edges.push(normalizeImportEdge(edge))
  }
  return edges
}

export function normalizeImportEdge(written: WrittenImportEdge): ImportEdge {
  const source = toNfc(written.source)
  const binding = written.namespaceBinding
  const namespaceBinding = typeof binding === "string" ? toNfc(binding) : binding
  const scope = written.bindsIn
  const bindsIn = typeof scope === "string" ? toNfc(scope) : scope
  const symbols =
    written.symbols === "*" ? written.symbols : mapPreservingIdentity(written.symbols, toNfc)
  const typeOnlyLocals =
    written.typeOnlyLocals === undefined
      ? undefined
      : mapPreservingIdentity(written.typeOnlyLocals, toNfc)
  const reexports =
    written.reexports === undefined
      ? undefined
      : mapPreservingIdentity(written.reexports, normalizeReexport)
  const typeReexports =
    written.typeReexports === undefined
      ? undefined
      : mapPreservingIdentity(written.typeReexports, normalizeReexport)
  if (
    !("origins" in written) &&
    !("originNames" in written) &&
    !("upstream" in written) &&
    !("external" in written) &&
    !("values" in written) &&
    source === written.source &&
    namespaceBinding === binding &&
    bindsIn === scope &&
    symbols === written.symbols &&
    typeOnlyLocals === written.typeOnlyLocals &&
    reexports === written.reexports &&
    typeReexports === written.typeReexports
  ) {
    return written
  }
  const next: ImportEdge = { source, symbols, line: written.line, dynamic: written.dynamic }
  if (namespaceBinding !== undefined) next.namespaceBinding = namespaceBinding
  if (bindsIn !== undefined) next.bindsIn = bindsIn
  if (typeOnlyLocals !== undefined) next.typeOnlyLocals = typeOnlyLocals
  if (written.loaded !== undefined) next.loaded = written.loaded
  if (reexports !== undefined) next.reexports = reexports
  if (written.reexportsAll !== undefined) next.reexportsAll = written.reexportsAll
  if (typeReexports !== undefined) next.typeReexports = typeReexports
  if (written.typeReexportsAll !== undefined) next.typeReexportsAll = written.typeReexportsAll
  return next
}

function normalizeReexport(reexport: Reexport): Reexport {
  const imported = toNfc(reexport.imported)
  const exported = toNfc(reexport.exported)
  return imported === reexport.imported && exported === reexport.exported
    ? reexport
    : { imported, exported }
}

export function normalizeCallStrings(call: CallCandidate): CallCandidate {
  const target = toNfc(call.target)
  const written = call.receiverType
  const receiverType = typeof written === "string" ? toNfc(written) : written
  const writtenCall = call.receiverCall
  const receiverCall = normalizeCallSiteRef(writtenCall)
  const writtenAwaited = call.receiverAwaitedCall
  const receiverAwaitedCall = normalizeCallSiteRef(writtenAwaited)
  const writtenRootType = call.receiverRootType
  const receiverRootType =
    typeof writtenRootType === "string" ? toNfc(writtenRootType) : writtenRootType
  const writtenRootCall = call.receiverRootCall
  const receiverRootCall = normalizeCallSiteRef(writtenRootCall)
  const writtenRootAwaited = call.receiverRootAwaitedCall
  const receiverRootAwaitedCall = normalizeCallSiteRef(writtenRootAwaited)
  const writtenCalleeType = call.calleeType
  const calleeType =
    typeof writtenCalleeType === "string" ? toNfc(writtenCalleeType) : writtenCalleeType
  const writtenCalleeCall = call.calleeCall
  const calleeCall = normalizeCallSiteRef(writtenCalleeCall)
  const writtenCalleeAwaited = call.calleeAwaitedCall
  const calleeAwaitedCall = normalizeCallSiteRef(writtenCalleeAwaited)
  const writtenParameter = call.headParameter
  const headParameter = normalizeParameterRead(writtenParameter)
  const writtenChain = call.chainedCalls
  const chainedCalls = normalizeNames(writtenChain)
  const writtenClasses = call.constructedArgs
  const constructedArgs = normalizeNames(writtenClasses)
  const writtenConstructions = call.constructionArgs
  const constructionArgs = normalizeConstructions(writtenConstructions)
  if (
    target === call.target &&
    receiverType === written &&
    receiverCall === writtenCall &&
    receiverAwaitedCall === writtenAwaited &&
    receiverRootType === writtenRootType &&
    receiverRootCall === writtenRootCall &&
    receiverRootAwaitedCall === writtenRootAwaited &&
    calleeType === writtenCalleeType &&
    calleeCall === writtenCalleeCall &&
    calleeAwaitedCall === writtenCalleeAwaited &&
    headParameter === writtenParameter &&
    chainedCalls === writtenChain &&
    constructedArgs === writtenClasses &&
    constructionArgs === writtenConstructions
  ) {
    return call
  }
  const next: CallCandidate = { ...call, target }
  if (receiverType !== undefined) next.receiverType = receiverType
  if (receiverCall !== undefined) next.receiverCall = receiverCall
  if (receiverAwaitedCall !== undefined) next.receiverAwaitedCall = receiverAwaitedCall
  if (receiverRootType !== undefined) next.receiverRootType = receiverRootType
  if (receiverRootCall !== undefined) next.receiverRootCall = receiverRootCall
  if (receiverRootAwaitedCall !== undefined) next.receiverRootAwaitedCall = receiverRootAwaitedCall
  if (calleeType !== undefined) next.calleeType = calleeType
  if (calleeCall !== undefined) next.calleeCall = calleeCall
  if (calleeAwaitedCall !== undefined) next.calleeAwaitedCall = calleeAwaitedCall
  if (headParameter !== undefined) next.headParameter = headParameter
  if (chainedCalls !== undefined) next.chainedCalls = chainedCalls
  if (constructedArgs !== undefined) next.constructedArgs = constructedArgs
  if (constructionArgs !== undefined) next.constructionArgs = constructionArgs
  return next
}

export function normalizeReference(reference: PassedReference): PassedReference {
  const { receiverType, receiverCall } = reference
  return {
    ...reference,
    target: toNfc(reference.target),
    ...(typeof receiverType === "string" ? { receiverType: toNfc(receiverType) } : {}),
    ...(receiverCall === undefined ? {} : { receiverCall: normalizeCallSiteRef(receiverCall) }),
  }
}

// A plugin outside the tree may write anything here.
function normalizeNames<T extends string | null>(
  written: T[] | undefined,
): (T | string)[] | undefined {
  if (!Array.isArray(written)) return written
  const names = written.map((name) => (typeof name === "string" ? toNfc(name) : name))
  return names.every((name, index) => name === written[index]) ? written : names
}

function normalizeConstructions<T>(written: T[] | undefined): T[] | undefined {
  if (!Array.isArray(written)) return written
  const constructions = written.map(normalizeCallSiteRef)
  return constructions.every((made, index) => made === written[index]) ? written : constructions
}

function normalizeParameterRead<T>(written: T): T {
  if (typeof written !== "object" || written === null || !("key" in written)) return written
  const { key } = written
  if (typeof key !== "string" || toNfc(key) === key) return written
  return { ...written, key: toNfc(key) }
}

function normalizeCallSiteRef<T>(written: T): T {
  if (typeof written !== "object" || written === null || !("target" in written)) return written
  const made: Partial<Record<keyof CallSiteRef, unknown>> = written
  const normal: Partial<Record<keyof CallSiteRef, unknown>> = {}
  for (const key of REF_NAMES) {
    const name = made[key]
    if (typeof name === "string") normal[key] = toNfc(name)
  }
  for (const key of REF_CALLS) {
    if (made[key] !== undefined) normal[key] = normalizeCallSiteRef(made[key])
  }
  const entries = Object.entries(normal) as [keyof CallSiteRef, unknown][]
  return entries.every(([key, value]) => made[key] === value) ? written : { ...written, ...normal }
}

const REF_NAMES = ["target", "receiverType", "receiverRootType"] as const
const REF_CALLS = [
  "receiverCall",
  "receiverAwaitedCall",
  "receiverRootCall",
  "receiverRootAwaitedCall",
] as const
