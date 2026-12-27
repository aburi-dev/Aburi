import { argumentClauses } from "@aburi/plugin-registry/clauses"
import { type LibraryObject, libraryReceiverOf } from "@aburi/plugin-registry/library-calls"
import {
  assertNonEmptySegments,
  headMayBeImported,
  type PluginInputOrigin,
  packagePathOf,
  spelledMember,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import { readStatement, type Statement } from "@aburi/plugin-registry/statements"
import type {
  CallArguments,
  CallCandidate,
  ClassifyContext,
  Confidence,
  EffectClassification,
  EffectDecline,
  ImportEdge,
} from "@aburi/types"
import {
  AWS,
  type AwsRole,
  commandOperation,
  methodOperation,
  paginatedOperation,
  SENDS_UPLOAD,
  type ServiceOperation,
  splitRole,
} from "./clients"
import { EFFECTS_AWS_DERIVED_BY_PREFIX, EFFECTS_AWS_PLUGIN_NAME } from "./constants"
import { operationOf, RUNS_STATEMENTS, resourceMemberOf, statementMemberOf } from "./services"

type Answer = EffectClassification | EffectDecline | null

const UNREAD_COMMAND: EffectDecline = { declined: `${EFFECTS_AWS_DERIVED_BY_PREFIX}:command` }
const UNREAD_STATEMENT: EffectDecline = { declined: `${EFFECTS_AWS_DERIVED_BY_PREFIX}:statement` }

/** What an operation is handed: a call, or the construction of a command, and which argument is it. */
interface Input {
  readonly call: CallArguments & Pick<CallCandidate, "outlineArgs">
  readonly index: number
}

export function classifyAwsCall(call: CallCandidate, ctx: ClassifyContext): Answer {
  if (call.inNew) return null
  const origin: PluginInputOrigin = { plugin: EFFECTS_AWS_PLUGIN_NAME, filePath: ctx.file.path }
  const { last: method } = assertNonEmptySegments(call.target, origin)
  const { imports } = ctx.file
  if (method === "send") {
    const command = commandSent(call, imports, origin)
    if (command !== null) return command
  }
  const page = headMayBeImported(call) ? packagePathOf(imports, call.target, origin) : null
  const paginated = page === null ? null : paginatedOperation(page)
  if (paginated !== null) return classified(paginated, { call, index: 1 }, "high")
  const receiver = libraryReceiverOf(call, imports, origin, AWS)
  return receiver === null ? null : calledOn(receiver, method, call)
}

/** The operation of the command a client is sent, whatever says that it is a client. */
function commandSent(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Answer {
  const command = call.constructionArgs?.[0] ?? null
  if (command === null) return null
  const path = packagePathOf(imports, command.target, origin)
  const operation = path === null ? null : commandOperation(path)
  return operation === null ? null : classified(operation, { call: command, index: 0 }, "high")
}

function calledOn(
  { role, byName }: LibraryObject<AwsRole>,
  method: string,
  call: CallCandidate,
): Answer {
  if (role === null) return null
  const [kind, service] = splitRole(role)
  if (kind === "upload") {
    if (!SENDS_UPLOAD.has(method)) return null
    return classified({ service, name: "Upload" }, { call, index: 0 }, "high")
  }
  // A name says no more of what is sent than that something is.
  if (method === "send") return byName ? null : UNREAD_COMMAND
  if (kind !== "service") return null
  const operation = methodOperation(service, method)
  if (operation === null) return null
  if (byName && !operationOf(service, operation.name).known) return null
  return classified(operation, { call, index: 0 }, byName ? "medium" : "high")
}

function classified(
  { service, name }: ServiceOperation,
  input: Input,
  confidence: Confidence,
): EffectClassification | EffectDecline {
  const derivedBy = `${EFFECTS_AWS_DERIVED_BY_PREFIX}:${service}.${name}`
  const statementMember = statementMemberOf(service, name)
  if (statementMember !== null) {
    const statement = statementIn(input, statementMember)
    if (statement === null || statement.effect === "none") return UNREAD_STATEMENT
    return {
      effectId: statement.effect,
      confidence,
      derivedBy,
      clauses: [name, ...statement.clauses],
    }
  }
  if (RUNS_STATEMENTS.has(`${service}.${name}`)) return UNREAD_STATEMENT
  const resource = resourceMemberOf(service)
  const about =
    resource === null ? null : (spelledMember(input.call, input.index, resource) ?? UNSPELLED)
  return {
    effectId: operationOf(service, name).effectId,
    confidence,
    derivedBy: about === null ? derivedBy : `${derivedBy}:${about}`,
    // Every command goes through one `send`, so the operation is what tells two of them apart.
    clauses: [name, ...argumentClauses(input.call, input.index)],
  }
}

function statementIn({ call, index }: Input, member: string): Statement | null {
  const literal = call.objectArgs?.[index]?.[member] ?? null
  const pieces = call.objectTemplateArgs?.[index]?.[member] ?? (literal === null ? null : [literal])
  return pieces === null ? null : readStatement(pieces)
}
