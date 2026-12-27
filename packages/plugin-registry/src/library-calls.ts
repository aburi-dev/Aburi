import type { CallCandidate, ImportEdge, PackageReference } from "@aburi/types"
import {
  assertNonEmptySegments,
  importBindingOf,
  importedReceiverOf,
  importGate,
  type NonEmptySegments,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  receiverIsField,
} from "./plugin-input"

/**
 * A library as its calls are read: the roles its objects play, and what each member of a role holds
 * or, called, gives back.
 */
export interface LibraryModel<Role extends string> {
  /** The role a module of the library plays whole, as a namespace or called whole; `null` for any other module. */
  readonly module: (source: string) => Role | null
  /**
   * For each role, its members: the role a member holds, or its call gives back, or `null` for one
   * whose call gives back something that is not the library's. A target does not say whether a
   * segment was called (`logger.child({}).info()` is `logger.child.info`), so a member is read as
   * what it holds or what it gives back, whichever is the library's.
   */
  readonly members: { readonly [R in Role]: Readonly<Record<string, Role | null>> }
  /** The role a receiver's name says it plays, or `null`. */
  readonly named: (name: string) => Role | null
}

/**
 * One of a library's objects. `role` is `null` for one its module exports under a name the model
 * does not know: the library's still, but with no member to follow.
 */
interface Reached<Role extends string> {
  readonly role: Role | null
}

const UNKNOWN_EXPORT: Reached<never> = { role: null }

// `this` is a keyword, which no import binds, so the gate falls back to the file's imports whole.
const NO_IMPORT_BINDS = "this"

/**
 * Whether a call is the library's: a call of a function one of its modules exports, or a call on
 * one of its objects. The receiver is read from what the source says it is, the first of these that
 * says anything deciding: the type a package declares it with, the call it is the result of, what
 * an imported name holds, then its name, with a member of the role the name says, where no import
 * binds the name.
 */
export function isLibraryCall<Role extends string>(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  model: LibraryModel<Role>,
): boolean {
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  if (call.receiverType !== undefined && call.receiverType.length > 0) {
    return typedByLibrary(call.receiverType, call.inheritedFrom, imports, origin, model)
  }
  const placedByName = (chain: NonEmptySegments, endsInCall: boolean, head: string): boolean =>
    !call.inNew &&
    // What an import binds is what its module declares, which only the import's value says: a
    // namespace, another package's object, or a workspace wrapper beside the library.
    importBindingOf(imports, head, origin) === null &&
    namedByLibrary(chain, endsInCall, method, model) &&
    // A receiver placed by its name alone is the library's where the file reaches the library,
    // if only through a module it imports, as a file that imports a tracer the workspace makes does.
    importGate(imports, head, origin, matcherOf(model)) !== null
  if (call.receiverCall !== undefined) {
    const written = call.receiverCall.target
    const chain = assertNonEmptySegments(written, origin).segments
    const path = packagePathOf(imports, written, origin)
    if (path !== null && model.module(path.source) !== null) {
      return reachedByPath(path, model) !== null
    }
    const held = heldByImport(imports, chain, origin, model)
    if (held !== undefined) return held !== null
    const named = chain.slice(0, -1).some((name) => model.named(name) !== null)
    if (named || !receiverIsField(segments, call)) return placedByName(chain, true, chain[0])
  }
  if (call.localHead !== true) {
    const path = packagePathOf(imports, call.target, origin)
    if (path !== null && model.module(path.source) !== null) {
      const receiver = { source: path.source, path: path.path.slice(0, -1) }
      return reachedByPath(receiver, model) !== null
    }
  }
  // A receiver written through a computed member or another expression has no name to go by.
  if (segments.length < 2 || call.dynamicReceiver === true) return false
  const receiver: NonEmptySegments = [segments[0], ...segments.slice(1, -1)]
  if (call.importedReceiver === true) {
    const held = heldByImport(imports, receiver, origin, model)
    if (held !== undefined) return held !== null
  }
  return placedByName(receiver, false, call.localHead === true ? NO_IMPORT_BINDS : segments[0])
}

// A type says what the receiver is, so a type of another package's, or the workspace's, says it is
// not the library's whatever it is called.
function typedByLibrary<Role extends string>(
  receiverType: string,
  inheritedFrom: PackageReference | undefined,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  model: LibraryModel<Role>,
): boolean {
  const declared = packagePathOf(imports, receiverType, origin)
  if (declared !== null && model.module(declared.source) !== null) return true
  return inheritedFrom !== undefined && model.module(inheritedFrom.source) !== null
}

/**
 * What an imported name holds, read off the type or the call its declaration names, then through
 * the rest of the chain. `undefined` where the declaration names neither, so that nothing the
 * source says places it.
 */
function heldByImport<Role extends string>(
  imports: readonly ImportEdge[],
  chain: NonEmptySegments,
  origin: PluginInputOrigin,
  model: LibraryModel<Role>,
): Reached<Role> | null | undefined {
  const imported = importedReceiverOf(imports, chain, origin)
  if (imported === null) return undefined
  const { value, members } = imported
  const reference = value.type === undefined ? value.call : value.type
  const held = reachedByPath(packagePathOfReference(reference), model)
  return held === null ? null : follow(held, members, model)
}

/** The library's object a path from one of its modules leads to, or `null` where it leaves the library. */
function reachedByPath<Role extends string>(
  { source, path }: PackagePath,
  model: LibraryModel<Role>,
): Reached<Role> | null {
  const root = model.module(source)
  if (root === null) return null
  const [exported, ...members] = path
  if (exported === undefined) return { role: root }
  // Whatever a library module exports is the library's, named by the model or not.
  const held = memberOf(root, exported, model)
  if (held === undefined) return follow(UNKNOWN_EXPORT, members, model)
  return held === null ? null : follow({ role: held }, members, model)
}

function follow<Role extends string>(
  from: Reached<Role>,
  members: readonly string[],
  model: LibraryModel<Role>,
): Reached<Role> | null {
  let reached = from
  for (const member of members) {
    const held = reached.role === null ? undefined : memberOf(reached.role, member, model)
    if (held === undefined || held === null) return null
    reached = { role: held }
  }
  return reached
}

function memberOf<Role extends string>(
  role: Role,
  member: string,
  model: LibraryModel<Role>,
): Role | null | undefined {
  const members = model.members[role]
  return Object.hasOwn(members, member) ? members[member] : undefined
}

/**
 * Whether a segment of the chain names a role from which the rest of the chain leads to one that
 * has `method`. A chain that ends in a call must lead through a member past the name: a function
 * of the workspace says nothing of what it gives back, whatever it is called.
 */
function namedByLibrary<Role extends string>(
  chain: NonEmptySegments,
  endsInCall: boolean,
  method: string,
  model: LibraryModel<Role>,
): boolean {
  const last = endsInCall ? chain.length - 1 : chain.length
  for (let at = 0; at < last; at++) {
    const name = chain[at]
    const role = name === undefined ? null : model.named(name)
    if (role === null) continue
    const reached = follow({ role }, chain.slice(at + 1), model)
    if (reached === null || reached.role === null) continue
    if (memberOf(reached.role, method, model) !== undefined) return true
  }
  return false
}

// One per model, so the import gate's per-edge facts are read once for every call of a scan.
const matchers = new WeakMap<LibraryModel<string>, (source: string) => boolean>()

function matcherOf<Role extends string>(model: LibraryModel<Role>): (source: string) => boolean {
  let matches = matchers.get(model)
  if (matches === undefined) {
    matches = (source) => model.module(source) !== null
    matchers.set(model, matches)
  }
  return matches
}
