import type {
  AccessCandidate,
  AccessClassification,
  Call,
  CallCandidate,
  CalleeReading,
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
  PassedReference,
  SourceFile,
  SymbolCandidate,
  VocabRegistry,
} from "@aburi/types"
import { toNfc } from "../codepoints"
import {
  describeDeclared,
  isRefused,
  type RefusedDeclaration,
  type RefusedDeclarationNote,
  writtenRequest,
} from "../endpoints/declarations"
import { CoreError } from "../errors"
import { type CallReadingEntries, CallReadings } from "./call-readings"
import { writtenClauses } from "./clauses"
import type { DropCFilter } from "./drop-c"
import { describeJsonType, describeThrown, isPluginInputFault, isPluginSetFault } from "./faults"
import type { ReceiverTypeDeclarations } from "./import-origins"
import { normalizeCallStrings, normalizeReference } from "./normalize"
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
  /** Calls made on a choice, with the call on each side of it, which the maps below read too. */
  onChoices?: ReadonlyMap<CallCandidate, readonly CallCandidate[]>
  /** What the body reads and writes of the platform without calling it. */
  accesses?: readonly AccessCandidate[]
  passed: readonly PassedReference[]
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

const CALLEE_FIELDS = [
  "computedKeys",
  "dynamicReceiver",
  "receiverType",
  "importedReceiver",
  "receiverCall",
  "receiverAwaitedCall",
  "receiverRootType",
  "receiverRootCall",
  "receiverRootAwaitedCall",
  "calleeType",
  "calleeCall",
  "calleeAwaitedCall",
  "unboundHead",
  "localHead",
  "headParameter",
  "thisBinding",
] as const satisfies readonly (keyof CalleeReading)[]

/** The call on each side of the choice it is made on; none for one that is made on no choice. */
export function callsOnChoices(call: CallCandidate): CallCandidate[] {
  const { choices, ...handed }: CallCandidate = call
  // A plugin outside the tree may write anything here.
  if (!Array.isArray(choices)) return []
  for (const field of CALLEE_FIELDS) delete handed[field]
  return choices
    .filter((choice: CalleeReading | null) => typeof choice?.target === "string")
    .map((choice: CalleeReading) => ({ ...handed, ...choice }))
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

export interface ClassifiedCalls extends CallReadingEntries {
  effects: Effect[]
  /** The calls no effect plugin took, then the references passed. */
  calls: Call[]
  declinedCalls: DeclinedCall[]
}

export function classifyCalls(input: ClassifyCallsInput): ClassifiedCalls {
  const imports = sharedImports(input.imports)
  const classifiedEffects: Effect[] = []
  const survivingCalls: Call[] = []
  const declinedCalls: DeclinedCall[] = []
  const readings = new CallReadings(input.candidate.id, input.file.path)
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

  const readByScan = (produced: CallCandidate): CallCandidate => {
    const inheritedFrom = input.inherited?.get(produced)
    const receiverTypeValue = input.receiverTypeValues?.get(produced)
    const workspaceMethod = input.memberCalls?.has(produced) === true
    return withScanFields(normalizeCallStrings(produced), {
      ...(inheritedFrom === undefined ? {} : { inheritedFrom }),
      ...(receiverTypeValue === undefined ? {} : { receiverTypeValue }),
      ...input.receiverTypeDeclarations?.get(produced),
      ...(workspaceMethod ? { workspaceMethod } : {}),
      ...(input.workspaceMembers?.has(produced) === true ? { workspaceMember: true } : {}),
      ...classesNamedBy(produced, input),
    })
  }
  const isDropped = (call: CallCandidate): boolean => {
    if (input.dropCFilter.keeps(call)) return false
    if (input.dropCFilter.prefixDrops(call)) return true
    // The method is the workspace's, whatever its name or its receiver's says, so none drops it.
    return call.workspaceMethod !== true && input.effects.some((effect) => drops(effect, call))
  }
  /** The effect the first plugin that takes a call gives it, under the target the source writes. */
  const effectOf = (
    call: CallCandidate,
    target: string,
    declines: DeclinedCall[],
  ): Effect | null => {
    const asked =
      call.workspaceMethod === true
        ? input.effects.filter((effect) => effect.readsWorkspaceMethods === true)
        : input.effects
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
        const plugin = effect.manifest.name
        const reason = declineReason(result, effect)
        // The sides of a choice may each be declined for the one call.
        if (declines.some((known) => known.plugin === plugin && known.reason === reason)) continue
        declines.push({ plugin, symbolId: input.candidate.id, target, line: call.line, reason })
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
      return {
        id: result.effectId,
        target,
        line: call.line,
        plugin: effect.manifest.name,
        confidence: result.confidence,
        derivedBy: result.derivedBy,
        ...(request === null ? {} : { request }),
        ...(clauses === null ? {} : { clauses }),
      }
    }
    return null
  }

  for (const produced of input.calls) {
    const call = readByScan(produced)
    if (isDropped(call)) continue
    const { target, line } = call
    const declines: DeclinedCall[] = []
    // A side is what the call is made on, and a name that holds the choice only a name.
    let effect: Effect | null = null
    for (const onSide of input.onChoices?.get(produced) ?? []) {
      const side = readByScan(onSide)
      if (!isDropped(side)) effect = effectOf(side, target, declines)
      if (effect !== null) break
    }
    effect ??= effectOf(call, target, declines)
    if (effect !== null) {
      classifiedEffects.push(effect)
      continue
    }
    declinedCalls.push(...declines)
    survivingCalls.push({ target, line, resolved: null })
    readings.add(call)
  }

  for (const reference of input.passed.map(normalizeReference)) {
    if (!input.dropCFilter.keeps(reference) && input.dropCFilter.prefixDrops(reference)) continue
    const { target, line } = reference
    survivingCalls.push({ target, line, resolved: null, passed: true })
    readings.add(reference)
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

  // Left in the plugin's order, which is source order: the Symbol sorts by line with a stable sort,
  // so two calls on one line keep the order they are written in, which `logic` reads, ahead of what
  // the line reads and writes without a call.
  return {
    effects: classifiedEffects,
    calls: survivingCalls,
    declinedCalls,
    ...readings.entries(),
  }
}

export function spelledOnLine({ line, target }: Pick<Call, "line" | "target">): string {
  return `${line} ${target}`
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
