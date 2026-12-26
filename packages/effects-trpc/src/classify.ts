import {
  assertNonEmptySegments,
  fileImportGate,
  identifierMentions,
  type LibraryNaming,
  type NonEmptySegments,
  nameImportGate,
  otherApiOfType,
  type PluginInputOrigin,
} from "@aburi/plugin-registry/plugin-input"
import {
  type CallCandidate,
  type ClassifyContext,
  COMPUTED_TARGET_SEGMENT,
  type EffectClassification,
  type EffectDecline,
} from "@aburi/types"
import { EFFECTS_TRPC_DERIVED_BY_PREFIX, EFFECTS_TRPC_PLUGIN_NAME } from "./constants"
import { isTrpcClientModule } from "./imports"
import {
  isTrpcMutationTerminal,
  isTrpcQueryTerminal,
  isTrpcSubscriptionTerminal,
  TRPC_OPTIONS_TERMINALS,
  type TrpcQueryTerminal,
} from "./methods"

const PROCEDURE_BUILDER_TERMINAL: TrpcQueryTerminal = "query"

// tRPC's documentation and create-t3-app name a base procedure `procedure` or `…Procedure`.
const PROCEDURE_NAME = /(^p|P)rocedure$/

const MIN_CLIENT_SEGMENTS = 3

const TRPC: LibraryNaming = { matches: isTrpcClientModule, word: "trpc" }

const TRPC_WORDS: ReadonlySet<string> = new Set(["trpc"])
const CLIENT_WORDS: ReadonlySet<string> = new Set([...TRPC_WORDS, "client"])

// RxJS and event emitters share `subscribe`, and every database driver `query`.
const SHARED_TERMINALS: ReadonlySet<string> = new Set(["query", "subscribe"])

export function classifyTrpcCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_TRPC_PLUGIN_NAME, filePath: ctx.file.path }

  const { segments, last: terminal } = assertNonEmptySegments(call.target, origin)

  const placement = placementOf(call, segments, ctx, origin)
  if (placement === null) return null

  const clientPath = segments[0] === "this" ? segments.slice(1) : segments
  if (clientPath.length < MIN_CLIENT_SEGMENTS) return null

  // The router's own builder (`publicProcedure.input(schema).query(resolver)`) is spelled alike.
  if (terminal === PROCEDURE_BUILDER_TERMINAL && buildsOnProcedure(clientPath)) {
    return { declined: `${EFFECTS_TRPC_DERIVED_BY_PREFIX}:procedure-query` }
  }

  const family = terminalFamily(terminal)
  // A procedure's path is read off the client member by member, never through a call's result.
  if (family === null || call.receiverCall !== undefined) return null

  const isClient = placement === "client" || namesClient(clientPath.slice(0, -2), placement)
  if (!isClient && SHARED_TERMINALS.has(terminal)) return null

  const keys = clientPath.slice(1, -1)
  const procedurePath = keys.join(".")

  return {
    effectId: "network.rpc",
    // Options can be built and never handed to anything that sends them.
    confidence:
      !isClient || call.dynamicReceiver === true || TRPC_OPTIONS_TERMINALS.has(terminal)
        ? "medium"
        : "high",
    derivedBy: `${EFFECTS_TRPC_DERIVED_BY_PREFIX}:${family}:${procedurePath}`,
    // A key the call does not spell names no one procedure.
    ...(keys.includes(COMPUTED_TARGET_SEGMENT)
      ? {}
      : { request: { protocol: "trpc", method: family, path: procedurePath } }),
  }
}

type Placement = "client" | "file" | "other-package"

/**
 * What says a call's leading name is a tRPC client: `client` where the import that binds it, the
 * type it is declared with or the call it is initialized with (`const trpc = useTRPC()`) leads to
 * the client's module, and `file` where only the file's own import of that module does, or the one
 * a workspace class it is declared with is written beside, or `other-package` where the name is
 * besides declared with another package's type. A module the file imports another name from is not
 * enough, since a client goes by any name.
 */
function placementOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  { file }: ClassifyContext,
  origin: PluginInputOrigin,
): Placement | null {
  const { imports } = file
  const leadsToClient = (name: string) => nameImportGate(imports, name, origin, isTrpcClientModule)
  // A scope inside the module that declares the name hides the import.
  const head = call.localHead === true ? "unfollowed" : leadsToClient(segments[0])
  if (head !== "unfollowed") return head === null ? null : "client"

  const { receiverRootType, receiverRootCall } = call
  const [holds] = (receiverRootType ?? receiverRootCall?.target ?? "").split(".")
  const held = holds ? leadsToClient(holds) : null
  // A class written beside an import of the client, for its errors even, is no client itself.
  if (held === "bound" && call.receiverRootTypeDeclaration === "class") return "file"
  if (held === "direct" || held === "bound") return "client"
  const otherApi = otherApiOfType(file, receiverRootType, origin, TRPC)
  if (otherApi === "platform") return null
  if (fileImportGate(imports, origin, isTrpcClientModule) !== "direct") return null
  return otherApi === null ? "file" : "other-package"
}

// `client: Redis` is Redis's client whatever its name says, and a member of `event: RequestEvent`
// may be tRPC's: a type says what its own name holds and nothing of the members.
function namesClient([root = "", ...members]: readonly string[], placement: Placement): boolean {
  return (
    identifierMentions(root, placement === "other-package" ? TRPC_WORDS : CLIENT_WORDS) ||
    members.some((name) => identifierMentions(name, CLIENT_WORDS))
  )
}

// `t.procedure` is read off the instance, so a `procedure` deeper down is a router key.
function buildsOnProcedure([root, next]: readonly string[]): boolean {
  return (root !== undefined && PROCEDURE_NAME.test(root)) || next === "procedure"
}

function terminalFamily(terminal: string): "query" | "mutation" | "subscription" | null {
  if (isTrpcQueryTerminal(terminal)) return "query"
  if (isTrpcMutationTerminal(terminal)) return "mutation"
  if (isTrpcSubscriptionTerminal(terminal)) return "subscription"
  return null
}
