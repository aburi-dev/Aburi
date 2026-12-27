import type {
  AccessCandidate,
  AccessClassification,
  Call,
  CallCandidate,
  ClassifyContext,
  ComponentId,
  Config,
  DeclinedCall,
  Decorator,
  Effect,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
  ImportEdge,
  ImportedValue,
  LanguageId,
  OpaqueAstNode,
  OwnerDecorator,
  OwnerSummary,
  PackageReference,
  SourceFile,
  SymbolCandidate,
  VocabRegistry,
} from "@aburi/types"
import {
  type CallSiteBinding,
  type DeclaredReceiverType,
  isCallSiteRef,
  isThisBinding,
  makeCallSiteKey,
  makeSymbolCallKey,
  type ReceiverCallEntry,
} from "../call-site"
import { toNfc } from "../codepoints"
import {
  describeDeclared,
  isRefused,
  type RefusedDeclaration,
  type RefusedDeclarationNote,
  writtenRequest,
} from "../endpoints/declarations"
import { CoreError } from "../errors"
import { writtenClauses } from "./clauses"
import type { DropCFilter } from "./drop-c"
import { describeJsonType, describeThrown, isPluginInputFault, isPluginSetFault } from "./faults"
import type { ReceiverTypeDeclarations } from "./import-origins"
import { normalizeCallStrings } from "./normalize"
import {
  type ClassifyTimeoutEvent,
  type ClassifyWithTimeoutOptions,
  classifyAccessWithTimeout,
  classifyWithTimeout,
  dropsCallWithTimeout,
  type EffectPluginCallMethod,
} from "./timeout"
import type { VocabCheck } from "./vocab"

export interface ClassifyCallsInput {
  calls: readonly CallCandidate[]
  /** What the body reads and writes of the platform without calling it. */
  accesses?: readonly AccessCandidate[]
  effects: readonly EffectPlugin[]
  registry: VocabRegistry
  config: Config
  component: ComponentId | null
  candidate: SymbolCandidate<OpaqueAstNode>
  file: SourceFile
  language: LanguageId
  /** The frameworks the evidence for the file records. */
  frameworks?: readonly string[]
  imports: readonly ImportEdge[]
  /** The names the file declares at its top level. */
  declared?: ReadonlySet<string>
  /**
   * Calls of a method the workspace declares on the receiver's class: only a plugin that reads
   * those is asked.
   */
  memberCalls?: ReadonlySet<CallCandidate>
  /** Calls through a member of a module, an object or a class that call what the workspace declares. */
  workspaceMembers?: ReadonlySet<CallCandidate>
  /** Calls of a member a workspace class inherits from a package's class, with that class. */
  inherited?: ReadonlyMap<CallCandidate, PackageReference>
  /** Calls whose receiver is declared with a variable the file declares, with what it holds. */
  receiverTypeValues?: ReadonlyMap<CallCandidate, ImportedValue>
  /** Calls whose receiver is reached through a type the workspace declares, with what as. */
  receiverTypeDeclarations?: ReadonlyMap<CallCandidate, ReceiverTypeDeclarations>
  /** By method, the workspace classes in reach whose instances have it. */
  classesByMethod?: ReadonlyMap<string, readonly string[]>
  dropCFilter: DropCFilter
  timeoutEvents: ClassifyTimeoutEvent[]
  classifyFailures: ClassifyFailure[]
  /** Each request, or list of clauses, a plugin declared that the scan leaves out. */
  refusedDeclarations: RefusedDeclarationNote[]
  vocab: VocabCheck
  classifyTimeoutMs?: number
}

/**
 * An effect plugin's throw on a call or an access, or an answer that is not one: `dropsCall`'s read
 * as `false`, any other's as its `null`.
 */
export interface ClassifyFailure {
  plugin: string
  method: EffectPluginCallMethod
  file: string
  symbolId: string
  target: string
  line: number
  cause: "threw" | "answered"
  /** What the plugin threw, or what it answered and why that is no answer. */
  message: string
}

const SCAN_FIELDS = [
  "inheritedFrom",
  "receiverTypeValue",
  "receiverTypeDeclaration",
  "receiverRootTypeDeclaration",
  "workspaceMethod",
  "workspaceMember",
  "methodOf",
] as const satisfies readonly (keyof CallCandidate)[]

// The scan's to write, so a language plugin's own are dropped.
function withScanFields(
  call: CallCandidate,
  read: Pick<CallCandidate, (typeof SCAN_FIELDS)[number]>,
): CallCandidate {
  const unwritten = SCAN_FIELDS.every((field) => !(field in call))
  if (unwritten && Object.keys(read).length === 0) return call
  const written = { ...call }
  for (const field of SCAN_FIELDS) delete written[field]
  return { ...written, ...read }
}

// A receiver of a declared type is of that class, whatever others have the method.
function classesNamedBy(
  { target, receiverType, inNew }: CallCandidate,
  { classesByMethod }: ClassifyCallsInput,
): Pick<CallCandidate, "methodOf"> {
  const dot = target.lastIndexOf(".")
  if (classesByMethod === undefined || receiverType !== undefined || inNew || dot < 0) return {}
  const methodOf = classesByMethod.get(toNfc(target.slice(dot + 1)))
  return methodOf === undefined ? {} : { methodOf }
}

function ownerDecorator(decorator: Decorator): OwnerDecorator {
  const { name, qualifier, boundary } = decorator
  return qualifier === undefined ? { name, boundary } : { name, qualifier, boundary }
}

export function classifyCalls(input: ClassifyCallsInput): {
  effects: Effect[]
  calls: Call[]
  dynamicCallSites: string[]
  declinedCalls: DeclinedCall[]
  thisBindings: CallSiteBinding[]
  declaredReceiverTypes: DeclaredReceiverType[]
  importedReceivers: string[]
  receiverCalls: ReceiverCallEntry[]
  unboundHeads: string[]
  localHeads: string[]
} {
  const imports = sharedImports(input.imports)
  const classifiedEffects: Effect[] = []
  const survivingCalls: Call[] = []
  const dynamicCallSites: string[] = []
  const declinedCalls: DeclinedCall[] = []
  const thisBindings: CallSiteBinding[] = []
  // `null` once a key's calls stop naming one type, an untyped call's included.
  const declaredTypes = new Map<string, string | null>()
  // `false` once one of a key's calls goes through a name no import binds.
  const imported = new Map<string, boolean>()
  // `false` once one of a key's calls is not marked `unboundHead`.
  const unbound = new Map<string, boolean>()
  // `false` once one of a key's calls is not marked `localHead`.
  const local = new Map<string, boolean>()
  // `null` once a key's calls stop naming one call, a call with none included.
  const receiverCallSites = new Map<string, string | null>()
  const owner: OwnerSummary = {
    id: input.candidate.id,
    kind: input.candidate.kind,
    name: input.candidate.name,
    extKind: input.candidate.extKind,
    decorators: input.candidate.decorators.map(ownerDecorator),
    component: input.component,
  }

  const ctx: ClassifyContext = {
    owner,
    file: {
      path: input.file.path,
      imports,
      ...(input.declared === undefined ? {} : { declared: input.declared }),
    },
    ...(input.frameworks === undefined ? {} : { frameworks: input.frameworks }),
    language: input.language,
    registry: input.registry,
    config: input.config,
  }

  const timeoutOptions: ClassifyWithTimeoutOptions = {
    onTimeout: (event) => {
      input.timeoutEvents.push(event)
    },
  }
  if (input.classifyTimeoutMs !== undefined) timeoutOptions.timeoutMs = input.classifyTimeoutMs
  const location = { symbolId: input.candidate.id, file: input.file.path }
  const failed = (
    effect: EffectPlugin,
    call: Pick<CallCandidate, "target" | "line">,
    method: ClassifyFailure["method"],
    cause: ClassifyFailure["cause"],
    message: string,
  ): void => {
    input.classifyFailures.push({
      plugin: effect.manifest.name,
      method,
      file: input.file.path,
      symbolId: input.candidate.id,
      target: call.target,
      line: call.line,
      cause,
      message,
    })
  }
  /** What a plugin declared beside an effect, `null` where it declares none and, with a note, where it is refused. */
  const taken = <T extends object>(
    what: string,
    written: T | RefusedDeclaration | null,
    declared: unknown,
    effect: EffectPlugin,
    { target, line }: Pick<CallCandidate, "target" | "line">,
  ): T | null => {
    if (!isRefused(written)) return written
    const plugin = effect.manifest.name
    input.refusedDeclarations.push({
      plugin,
      message: `Plugin ${plugin} declared ${what} for ${target} at ${input.file.path}:${line} that the scan leaves out, since ${written.refused}: ${describeDeclared(declared)}.`,
    })
    return null
  }
  const clausesOf = (
    { clauses }: Pick<EffectClassification, "clauses">,
    effect: EffectPlugin,
    at: Pick<CallCandidate, "target" | "line">,
  ): string[] | null => taken("a list of clauses", writtenClauses(clauses), clauses, effect, at)
  // A failed decision costs the call its drop, as a failed classify costs it its classification.
  const drops = (effect: EffectPlugin, call: CallCandidate): boolean => {
    let answer: unknown
    try {
      answer = dropsCallWithTimeout(effect, call, ctx, location, timeoutOptions)
    } catch (error) {
      if (isPluginSetFault(error) || isPluginInputFault(error)) throw error
      failed(effect, call, "dropsCall", "threw", describeThrown(error))
      return false
    }
    if (typeof answer === "boolean") return answer
    failed(
      effect,
      call,
      "dropsCall",
      "answered",
      `dropsCall() answered ${describeJsonType(answer)}, not a boolean`,
    )
    return false
  }

  for (const produced of input.calls) {
    const inheritedFrom = input.inherited?.get(produced)
    const receiverTypeValue = input.receiverTypeValues?.get(produced)
    const workspaceMethod = input.memberCalls?.has(produced) === true
    const call = withScanFields(normalizeCallStrings(produced), {
      ...(inheritedFrom === undefined ? {} : { inheritedFrom }),
      ...(receiverTypeValue === undefined ? {} : { receiverTypeValue }),
      ...input.receiverTypeDeclarations?.get(produced),
      ...(workspaceMethod ? { workspaceMethod } : {}),
      ...(input.workspaceMembers?.has(produced) === true ? { workspaceMember: true } : {}),
      ...classesNamedBy(produced, input),
    })
    const kept = input.dropCFilter.keeps(call)
    if (!kept && input.dropCFilter.prefixDrops(call)) continue

    // The method is the workspace's, whatever its name or its receiver's says, so none drops it.
    const dropped = !kept && !workspaceMethod && input.effects.some((e) => drops(e, call))
    if (dropped) continue
    const asked = workspaceMethod
      ? input.effects.filter((effect) => effect.readsWorkspaceMethods === true)
      : input.effects

    let classified = false
    const declines: DeclinedCall[] = []
    for (const effect of asked) {
      let result: unknown
      try {
        result = classifyWithTimeout(effect, call, ctx, location, timeoutOptions)
      } catch (error) {
        // A bug in one plugin's decision costs that call its classification, not the file. A
        // malformed input taints the whole file's output, and an unusable plugin set would fail
        // again on every call.
        if (isPluginSetFault(error) || isPluginInputFault(error)) throw error
        failed(effect, call, "classify", "threw", describeThrown(error))
        continue
      }
      if (result === null) continue
      // An answer that is no object says nothing about the call, most often a `return null`
      // left out, so it costs the call what a throw does.
      if (!isAnswer(result)) {
        failed(
          effect,
          call,
          "classify",
          "answered",
          `classify() answered ${describeJsonType(result)}, not an EffectClassification, an EffectDecline or null`,
        )
        continue
      }
      if (isDecline(result, effect)) {
        declines.push({
          plugin: effect.manifest.name,
          symbolId: input.candidate.id,
          target: call.target,
          line: call.line,
          reason: declineReason(result, effect),
        })
        continue
      }
      input.vocab.effect({
        value: result.effectId,
        plugin: effect.manifest.name,
        file: input.file.path,
        line: call.line,
        symbol: input.candidate.id,
      })
      const declared = result.request === undefined ? null : writtenRequest(result.request)
      const request = taken("a request", declared, result.request, effect, call)
      const clauses = clausesOf(result, effect, call)
      classifiedEffects.push({
        id: result.effectId,
        target: call.target,
        line: call.line,
        plugin: effect.manifest.name,
        confidence: result.confidence,
        derivedBy: result.derivedBy,
        ...(request === null ? {} : { request }),
        ...(clauses === null ? {} : { clauses }),
      })
      classified = true
      break
    }
    if (!classified) {
      declinedCalls.push(...declines)
      survivingCalls.push({ target: call.target, line: call.line, resolved: null })
      const key = makeCallSiteKey(input.file.path, call.line, call.target)
      if (call.dynamicReceiver === true) dynamicCallSites.push(key)
      if (isThisBinding(call.thisBinding)) thisBindings.push([key, call.thisBinding])
      const type =
        typeof call.receiverType === "string" && call.receiverType.length > 0
          ? call.receiverType
          : null
      const symbolKey = makeSymbolCallKey(input.candidate.id, call.line, call.target)
      const seen = declaredTypes.get(symbolKey)
      declaredTypes.set(symbolKey, seen === undefined || seen === type ? type : null)
      imported.set(symbolKey, imported.get(symbolKey) !== false && call.importedReceiver === true)
      unbound.set(symbolKey, unbound.get(symbolKey) !== false && call.unboundHead === true)
      local.set(symbolKey, local.get(symbolKey) !== false && call.localHead === true)
      const written = call.receiverCall
      const site = isCallSiteRef(written)
        ? makeCallSiteKey(input.file.path, written.line, written.target)
        : null
      const seenSite = receiverCallSites.get(symbolKey)
      receiverCallSites.set(symbolKey, seenSite === undefined || seenSite === site ? site : null)
    }
  }
  // No access is a call, so one no plugin claims is left out of the IR rather than kept in `calls[]`.
  for (const produced of input.accesses ?? []) {
    const access = { ...produced, target: toNfc(produced.target) }
    if (!input.dropCFilter.keeps(access) && input.dropCFilter.prefixDrops(access)) continue
    for (const effect of input.effects) {
      let result: AccessClassification | null
      try {
        result = classifyAccessWithTimeout(effect, access, ctx, location, timeoutOptions)
      } catch (error) {
        if (isPluginSetFault(error) || isPluginInputFault(error)) throw error
        failed(effect, access, "classifyAccess", "threw", describeThrown(error))
        continue
      }
      if (result === null) continue
      if (!isObject(result)) {
        failed(
          effect,
          access,
          "classifyAccess",
          "answered",
          `classifyAccess() answered ${describeJsonType(result)}, not an AccessClassification or null`,
        )
        continue
      }
      const { effectId, confidence, derivedBy, target = access.target } = result
      const clauses = clausesOf(result, effect, access)
      const plugin = effect.manifest.name
      const { line } = access
      input.vocab.effect({
        value: effectId,
        plugin,
        file: input.file.path,
        line,
        symbol: input.candidate.id,
      })
      classifiedEffects.push({
        id: effectId,
        target,
        line,
        plugin,
        confidence,
        derivedBy,
        ...(clauses === null ? {} : { clauses }),
      })
      break
    }
  }
  const declaredReceiverTypes: DeclaredReceiverType[] = []
  for (const [key, type] of declaredTypes)
    if (type !== null) declaredReceiverTypes.push([key, type])
  const importedReceivers = [...imported].flatMap(([key, through]) => (through ? [key] : []))
  const unboundHeads = [...unbound].flatMap(([key, none]) => (none ? [key] : []))
  const localHeads = [...local].flatMap(([key, inner]) => (inner ? [key] : []))
  const receiverCalls = [...receiverCallSites].flatMap(([key, site]): ReceiverCallEntry[] =>
    site === null ? [] : [[key, site]],
  )

  // Left in the plugin's order, which is source order: the Symbol sorts by line with a stable sort,
  // so two calls on one line keep the order they are written in, which `logic` reads, ahead of what
  // the line reads and writes without a call.
  return {
    effects: classifiedEffects,
    calls: survivingCalls,
    dynamicCallSites,
    thisBindings,
    declaredReceiverTypes,
    importedReceivers,
    receiverCalls,
    unboundHeads,
    localHeads,
    declinedCalls,
  }
}

const sharedByImports = new WeakMap<readonly ImportEdge[], readonly ImportEdge[]>()

// A plugin may keep what it reads off a file's imports by the array it is handed them in. Frozen,
// that array holds for every call what it held for the first.
function sharedImports(imports: readonly ImportEdge[]): readonly ImportEdge[] {
  let shared = sharedByImports.get(imports)
  if (shared === undefined) {
    shared = Object.freeze([...imports])
    sharedByImports.set(imports, shared)
  }
  return shared
}

function isAnswer(result: unknown): result is EffectClassification | EffectDecline {
  return isObject(result)
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isDecline(
  result: EffectClassification | EffectDecline,
  effect: EffectPlugin,
): result is EffectDecline {
  if (!Object.hasOwn(result, "declined")) return false
  if (!Object.hasOwn(result, "effectId")) return true
  // TypeScript accepts an object carrying both keys as either member of the union.
  throw new CoreError(
    `Effect plugin "${effect.manifest.name}" answered one call with both \`effectId\` and \`declined\`: classify() must return an EffectClassification, an EffectDecline or null, not both.`,
    { code: "scan-plugin-misconfigured", value: effect.manifest.name },
  )
}

function declineReason(decline: EffectDecline, effect: EffectPlugin): string {
  const reason: unknown = decline.declined
  if (typeof reason === "string" && reason.trim().length > 0) return reason.normalize("NFC")
  throw new CoreError(
    `Effect plugin "${effect.manifest.name}" declined a call with no reason: \`declined\` must be a non-empty string.`,
    { code: "scan-plugin-misconfigured", value: effect.manifest.name },
  )
}
