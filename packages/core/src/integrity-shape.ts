import { isRecord } from "./collections"
import type { IntegrityViolation } from "./errors"

type FieldSpec =
  | { kind: "string" }
  | { kind: "number" }
  | { kind: "boolean" }
  | { kind: "stringArray" }
  | { kind: "nullable"; inner: FieldSpec }
  | { kind: "record"; spec: RecordSpec }
  | { kind: "recordArray"; spec: RecordSpec; filled: boolean }
  | { kind: "optional"; inner: FieldSpec }
  | { kind: "absent" }

interface RecordSpec {
  readonly [field: string]: FieldSpec
}

const str: FieldSpec = { kind: "string" }
const num: FieldSpec = { kind: "number" }
const bool: FieldSpec = { kind: "boolean" }
const strs: FieldSpec = { kind: "stringArray" }
const nullable = (inner: FieldSpec): FieldSpec => ({ kind: "nullable", inner })
const optional = (inner: FieldSpec): FieldSpec => ({ kind: "optional", inner })
const record = (spec: RecordSpec): FieldSpec => ({ kind: "record", spec })
const recordArray = (spec: RecordSpec): FieldSpec => ({ kind: "recordArray", spec, filled: false })
/** A list whose writers leave the key out rather than write it empty. */
const filledRecordArray = (spec: RecordSpec): FieldSpec => ({
  kind: "recordArray",
  spec,
  filled: true,
})
const absent: FieldSpec = { kind: "absent" }

const PLUGIN_REF: RecordSpec = {
  name: str,
  type: str,
  version: str,
  grammarRevision: nullable(str),
}

const GENERATOR: RecordSpec = { name: str, version: str, plugins: recordArray(PLUGIN_REF) }

const WORKSPACE_MANAGER: RecordSpec = { tool: str, roots: strs }

const WORKSPACE: RecordSpec = {
  root: str,
  managers: recordArray(WORKSPACE_MANAGER),
  languages: strs,
}

const PUBLIC_NAME: RecordSpec = {
  name: str,
  symbols: optional(strs),
  file: optional(str),
  package: optional(str),
  member: optional(str),
  typeOnly: optional(bool),
}

const PUBLIC_MODULE: RecordSpec = { file: str, names: recordArray(PUBLIC_NAME) }

const COMPONENT: RecordSpec = {
  id: str,
  name: str,
  roots: strs,
  languages: strs,
  publicApi: optional(strs),
  publicModules: optional(recordArray(PUBLIC_MODULE)),
  frameworks: optional(strs),
  description: optional(nullable(str)),
}

const DECORATOR: RecordSpec = {
  name: str,
  qualifier: optional(str),
  raw: str,
  arguments: strs,
  boundary: bool,
  line: num,
}

const RULE: RecordSpec = {
  type: str,
  line: num,
  condition: nullable(str),
  what: nullable(str),
  expr: nullable(str),
  loopKind: nullable(str),
  given: optional(strs),
}

const EFFECT: RecordSpec = {
  id: str,
  target: str,
  plugin: str,
  confidence: str,
  derivedBy: str,
  line: optional(num),
  propagated: optional(bool),
  derivedFrom: optional(strs),
  request: optional(record({ protocol: str, method: str, path: str, servedBy: optional(strs) })),
  clauses: optional(strs),
}

const CALL: RecordSpec = {
  target: str,
  line: num,
  resolved: nullable(str),
  local: optional(bool),
  passed: optional(bool),
}

const SOURCE_RANGE: RecordSpec = {
  file: str,
  startLine: num,
  endLine: num,
  startColumn: optional(nullable(num)),
  endColumn: optional(nullable(num)),
}

const FINGERPRINT: RecordSpec = { api: str, logic: str, syntax: str, shape: optional(str) }

const SHAPE_MEMBER: RecordSpec = { name: str, text: str }

const FIELD_MEMBER: RecordSpec = { name: str, text: str, static: optional(bool) }

const CALL_SIGNATURE: RecordSpec = {
  inputs: recordArray({
    name: str,
    type: str,
    optional: optional(bool),
    rest: optional(bool),
    keywordOnly: optional(bool),
    bindings: optional(strs),
    modifiers: optional(strs),
    decorators: optional(strs),
  }),
  outputs: strs,
  throws: strs,
  inferredThrows: optional(strs),
  async: bool,
  generator: bool,
  receiver: optional(str),
  receiverName: optional(str),
  typeParameters: strs,
  positionalTypes: optional(filledRecordArray({ type: str, positional: str })),
}

const SIGNATURE: RecordSpec = {
  ...CALL_SIGNATURE,
  overloads: optional(filledRecordArray({ ...CALL_SIGNATURE, overloads: absent })),
}

const SYMBOL: RecordSpec = {
  id: str,
  kind: str,
  extKind: nullable(str),
  name: str,
  language: str,
  component: optional(nullable(str)),
  visibility: str,
  decorators: recordArray(DECORATOR),
  signature: optional(nullable(record(SIGNATURE))),
  rules: recordArray(RULE),
  effects: recordArray(EFFECT),
  calls: recordArray(CALL),
  middleware: optional(strs),
  source: record(SOURCE_RANGE),
  fingerprint: record(FINGERPRINT),
  confidence: str,
  derivedBy: strs,
  dropped: bool,
  dropReason: nullable(str),
  shape: optional(recordArray(SHAPE_MEMBER)),
  fields: optional(recordArray(FIELD_MEMBER)),
  routes: optional(
    recordArray({ protocol: str, method: str, path: str, fallback: optional(bool) }),
  ),
  unplacedRoutes: optional(bool),
  inTestFile: optional(bool),
  testCode: optional(bool),
  inGeneratedFile: optional(bool),
}

const DEPENDENCY: RecordSpec = {
  from: str,
  to: str,
  via: str,
  direction: str,
  effect: nullable(str),
}

const EFFECT_PROPAGATION_STATS: RecordSpec = {
  sccCount: num,
  maxSccSize: num,
  propagatedEffectCount: num,
  symbolsWithPropagatedEffects: num,
}

const EFFECT_CLASSIFY_TIMEOUT: RecordSpec = { plugin: str, symbolId: str, timeoutMs: num }

const EFFECT_CLASSIFY_FAILURE: RecordSpec = { plugin: str, symbolId: str, target: str, line: num }

const DECLINED_CALL: RecordSpec = {
  plugin: str,
  symbolId: str,
  target: str,
  line: num,
  reason: str,
}

const LSP_HINT_REJECTIONS: RecordSpec = {
  unparseableHover: num,
  ownerClassNotFound: num,
  memberNotFound: num,
  kindMismatch: num,
  targetDropped: num,
}

const LSP_ENRICHMENT_STATS: RecordSpec = {
  enabled: bool,
  filesEnriched: num,
  filesFellBack: num,
  requestsIssued: num,
  requestsTimedOut: num,
  requestsFailed: num,
  languagesDisabled: strs,
  hintsProduced: optional(num),
  hintsConsumed: optional(num),
  hintsRejected: optional(record(LSP_HINT_REJECTIONS)),
}

const UNRESOLVED_CALL_BUCKETS: RecordSpec = {
  localScope: num,
  external: num,
  dynamic: num,
  ambiguous: num,
  noMatch: num,
}

const CALL_CENSUS: RecordSpec = {
  totalCalls: num,
  resolvedCalls: num,
  unresolved: record(UNRESOLVED_CALL_BUCKETS),
}

const CALL_RESOLUTION_STATS: RecordSpec = {
  ...CALL_CENSUS,
  generated: optional(record(CALL_CENSUS)),
}

const SKIPPED_FILE: RecordSpec = {
  path: str,
  reason: str,
}

const PARTLY_READ_FILE: RecordSpec = {
  path: str,
  errorCount: num,
  firstErrorLine: num,
  contentHash: str,
}

const STATS: RecordSpec = {
  totalFiles: num,
  parsedFiles: num,
  keptSymbols: num,
  droppedSymbols: num,
  effectPropagation: record(EFFECT_PROPAGATION_STATS),
  effectClassifyTimeouts: optional(recordArray(EFFECT_CLASSIFY_TIMEOUT)),
  effectClassifyFailures: optional(recordArray(EFFECT_CLASSIFY_FAILURE)),
  declinedCalls: optional(recordArray(DECLINED_CALL)),
  lspEnrichment: optional(record(LSP_ENRICHMENT_STATS)),
  callResolution: optional(record(CALL_RESOLUTION_STATS)),
  skippedFiles: optional(recordArray(SKIPPED_FILE)),
  partlyReadFiles: optional(recordArray(PARTLY_READ_FILE)),
}

const MODULE_DIRECTIVES: RecordSpec = {
  file: str,
  directives: strs,
}

const DOCUMENT: RecordSpec = {
  $schema: str,
  generatedAt: optional(str),
  generator: record(GENERATOR),
  workspace: record(WORKSPACE),
  components: recordArray(COMPONENT),
  symbols: recordArray(SYMBOL),
  dependencies: recordArray(DEPENDENCY),
  moduleDirectives: optional(recordArray(MODULE_DIRECTIVES)),
  stats: record(STATS),
}

export function checkDocumentShape(document: unknown): IntegrityViolation[] {
  if (!isRecord(document)) {
    return [violation(DOCUMENT_SUBJECT, `Document is ${describe(document)}, not an object`)]
  }
  const walk = new ShapeWalk()
  walk.record(document, DOCUMENT)
  return walk.out
}

/**
 * Walks a Document against its spec, keeping the fields and indices down to the record it is in
 * and spelling them only for a violation: a Document has a record for every call of every Symbol.
 */
class ShapeWalk {
  readonly out: IntegrityViolation[] = []
  private readonly path: (string | number)[] = []

  record(value: Record<string, unknown>, spec: RecordSpec): void {
    for (const [field, fieldSpec] of fieldsOf(spec)) this.field(value[field], field, fieldSpec)
  }

  private field(value: unknown, field: string, spec: FieldSpec): void {
    switch (spec.kind) {
      case "optional":
        if (value === undefined) return
        this.field(value, field, spec.inner)
        return
      case "absent":
        if (value !== undefined) this.refuse(`"${field}" is written where no record holds one`)
        return
      case "nullable":
        if (value === null) return
        this.field(value, field, spec.inner)
        return
      case "string":
        if (typeof value !== "string") this.refuse(`"${field}" is ${describe(value)}, not a string`)
        return
      case "number":
        if (typeof value !== "number" || !Number.isFinite(value)) {
          this.refuse(`"${field}" is ${describe(value)}, not a finite number`)
        }
        return
      case "boolean":
        if (typeof value !== "boolean")
          this.refuse(`"${field}" is ${describe(value)}, not a boolean`)
        return
      case "stringArray":
        if (!Array.isArray(value)) {
          this.refuse(`"${field}" is ${describe(value)}, not an array`)
          return
        }
        for (let index = 0; index < value.length; index++) {
          const entry: unknown = value[index]
          if (typeof entry === "string") continue
          this.path.push(field, index)
          this.refuse(`entry is ${describe(entry)}, not a string`)
          this.path.length -= 2
        }
        return
      case "record":
        if (!isRecord(value)) {
          this.refuse(`"${field}" is ${describe(value)}, not an object`)
          return
        }
        this.path.push(field)
        this.record(value, spec.spec)
        this.path.pop()
        return
      case "recordArray":
        if (!Array.isArray(value)) {
          this.refuse(`"${field}" is ${describe(value)}, not an array`)
          return
        }
        if (spec.filled && value.length === 0) this.refuse(`"${field}" is empty, not left out`)
        this.path.push(field)
        for (let index = 0; index < value.length; index++) {
          const entry: unknown = value[index]
          this.path.push(index)
          if (isRecord(entry)) this.record(entry, spec.spec)
          else this.refuse(`entry is ${describe(entry)}, not an object`)
          this.path.pop()
        }
        this.path.pop()
        return
    }
  }

  private refuse(message: string): void {
    const subject = this.path.reduce<string>(
      (spelled, step) => (typeof step === "number" ? `${spelled}[${step}]` : `${spelled}.${step}`),
      DOCUMENT_SUBJECT,
    )
    this.out.push(violation(subject, message))
  }
}

const FIELDS = new WeakMap<RecordSpec, readonly (readonly [string, FieldSpec])[]>()

function fieldsOf(spec: RecordSpec): readonly (readonly [string, FieldSpec])[] {
  let fields = FIELDS.get(spec)
  if (fields === undefined) {
    fields = Object.entries(spec)
    FIELDS.set(spec, fields)
  }
  return fields
}

export const DOCUMENT_SUBJECT = "document"

function violation(subject: string, message: string): IntegrityViolation {
  return { invariant: 20, subject: subject.replace(`${DOCUMENT_SUBJECT}.`, ""), message }
}

function describe(value: unknown): string {
  if (value === undefined) return "absent"
  if (value === null) return "null"
  if (Array.isArray(value)) return "an array"
  if (typeof value === "number" && !Number.isFinite(value)) return String(value)
  return `a ${typeof value}`
}
