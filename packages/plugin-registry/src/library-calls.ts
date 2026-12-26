import type { CallCandidate, CallSiteRef, ImportEdge, PackageReference } from "@aburi/types"
import {
  assertNonEmptySegments,
  type ImportGate,
  importBindingOf,
  importedReceiverOf,
  importGate,
  type NonEmptySegments,
  nameImportGate,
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
  /**
   * The same of a member `members` does not list, for a library with more of them than a list can
   * hold: `undefined` for one the role does not have.
   */
  readonly unlisted?: (role: Role, member: string) => Role | null | undefined
  /** The role a receiver's name says it plays, or `null`. */
  readonly named: (name: string) => Role | null
  /**
   * The gates under which such a name places a receiver, one an import binds included. Without it
   * any gate does, and a name an import binds is only what its module is seen to declare.
   */
  readonly gates?: (name: string) => ReadonlySet<ImportGate>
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

/** One of a library's objects, as the source shows it. */
export interface LibraryObject<Role extends string> {
  /** `null` for what a module of the library exports under a name the model does not know. */
  readonly role: Role | null
  /** Told by the name it goes by, in a file that reaches the library, and by nothing the source declares. */
  readonly byName: boolean
}

/**
 * Whether a call is the library's: a call of a function one of its modules exports, or a call on
 * one of its objects, read as `libraryReceiverOf` reads it.
 */
export function isLibraryCall<Role extends string>(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  model: LibraryModel<Role>,
): boolean {
  return libraryReceiverOf(call, imports, origin, model) !== null
}

/**
 * The library's object a call is made on, a module of the library for a function it exports. The
 * receiver is read from what the source says it is, the first of these that says anything
 * deciding: the type a package declares it with, the call it is the result of, what the name or the
 * field it is a member of holds, what an imported name holds, then its name, with a member of the
 * role the name says.
 */
export function libraryReceiverOf<Role extends string>(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  model: LibraryModel<Role>,
): LibraryObject<Role> | null {
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  const reader: Reader<Role> = { imports, origin, model }
  const named = (chain: NonEmptySegments, endsInCall: boolean, head: string) =>
    call.inNew ? null : namedObject(chain, endsInCall, method, head, reader)
  if (call.receiverType !== undefined && call.receiverType.length > 0) {
    const typed = typedObject(call.receiverType, call.inheritedFrom, reader)
    if (typed !== null || call.receiverTypeDeclaration !== "value") return declared(typed)
    // A class a variable of the file holds, `const { Pool } = driver`, has a name to go by still.
    const type = assertNonEmptySegments(call.receiverType, origin).segments
    const byType = named(type, false, NO_IMPORT_BINDS)
    if (byType !== null) return byType
  }
  const maker = call.receiverCall ?? call.receiverAwaitedCall
  if (maker !== undefined) {
    const given = resultOf(maker, reader)
    if (given !== undefined) return declared(given)
    if (startsElsewhere(maker, reader)) return null
    const chain = assertNonEmptySegments(maker.target, origin).segments
    const byChain = named(chain, true, chain[0])
    if (byChain !== null) return byChain
    if (chain.slice(0, -1).some((name) => model.named(name) !== null)) return null
    if (!goesByOwnName(call, segments, maker, reader)) return null
  }
  const held = heldByRoot(call, segments, reader)
  if (held !== undefined) return declared(held)
  if (call.localHead !== true) {
    const path = packagePathOf(imports, call.target, origin)
    if (path !== null && model.module(path.source) !== null) {
      return declared(reachedByPath({ ...path, path: path.path.slice(0, -1) }, model))
    }
  }
  // A receiver written through a computed member or another expression has no name to go by.
  if (segments.length < 2 || call.dynamicReceiver === true) return null
  const receiver: NonEmptySegments = [segments[0], ...segments.slice(1, -1)]
  if (call.importedReceiver === true) {
    const exported = heldByImport(receiver, reader)
    if (exported !== undefined) return declared(exported)
  }
  return named(receiver, false, call.localHead === true ? NO_IMPORT_BINDS : segments[0])
}

/**
 * The library's object a call calls, for one that is itself a function: `` sql`select 1` `` beside
 * `const sql = postgres(url)`. Read as `libraryReceiverOf` reads a receiver.
 */
export function libraryCalleeOf<Role extends string>(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  model: LibraryModel<Role>,
): LibraryObject<Role> | null {
  const { segments } = assertNonEmptySegments(call.target, origin)
  const reader: Reader<Role> = { imports, origin, model }
  if (call.calleeType !== undefined)
    return declared(typedObject(call.calleeType, undefined, reader))
  if (call.calleeCall !== undefined) {
    const given = resultOf(call.calleeCall, reader)
    if (given !== undefined) return declared(given)
  }
  if (call.dynamicReceiver === true) return null
  if (call.localHead !== true) {
    const held = heldByImport(segments, reader)
    if (held !== undefined) return declared(held)
  }
  // A member of anything but `this` is named for what it does there, not for what it is.
  const isOwn = segments.length === 1 || (segments[0] === "this" && segments.length === 2)
  if (!isOwn || call.inheritedFrom !== undefined || call.inNew) return null
  const head = call.localHead === true ? NO_IMPORT_BINDS : segments[0]
  const role = placesByName(segments.at(-1) ?? "", head, reader)
  return role === null ? null : { role, byName: true }
}

/** A call that gave a value, by what it is handed and what it is itself made on. */
export type MakingCall = Pick<CallSiteRef, "target" | "args" | "receiverCall">

/**
 * The call whose result a call is made on, in the file or in the module an import of the receiver
 * leads to, for a plugin whose answer is in what that call was handed: `db.collection("users")` for
 * `users.insertOne(user)`.
 */
export function receiverMaker(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): MakingCall | null {
  const maker = call.receiverCall ?? call.receiverAwaitedCall
  if (maker !== undefined) return maker
  if (call.localHead === true) return null
  const { segments } = assertNonEmptySegments(call.target, origin)
  const imported = importedReceiverOf(imports, segments, origin)
  // What a member of the imported value holds is no result of the call that made the value.
  if (imported?.value.call === undefined || imported.members.length !== 1) return null
  const { call: made, args } = imported.value
  return { target: made.written, ...(args === undefined ? {} : { args }) }
}

/** What a receiver is read against. */
interface Reader<Role extends string> {
  readonly imports: readonly ImportEdge[]
  readonly origin: PluginInputOrigin
  readonly model: LibraryModel<Role>
}

function declared<Role extends string>(reached: Reached<Role> | null): LibraryObject<Role> | null {
  return reached === null ? null : { role: reached.role, byName: false }
}

// A type says what the receiver is, so a type of another package's, or the workspace's, says it is
// not the library's whatever it is called.
function typedObject<Role extends string>(
  type: string,
  inheritedFrom: PackageReference | undefined,
  { imports, origin, model }: Reader<Role>,
): Reached<Role> | null {
  const written = packagePathOf(imports, type, origin)
  if (written !== null && model.module(written.source) !== null) {
    return reachedByPath(written, model) ?? UNKNOWN_EXPORT
  }
  if (inheritedFrom === undefined || model.module(inheritedFrom.source) === null) return null
  return reachedByPath(packagePathOfReference(inheritedFrom), model) ?? UNKNOWN_EXPORT
}

/**
 * What a call gives back, where the source declares what it is made on: a module of the library, an
 * object a type or another call says, or an imported name. `undefined` where none of them says.
 */
function resultOf<Role extends string>(
  made: CallSiteRef,
  reader: Reader<Role>,
): Reached<Role> | null | undefined {
  const { imports, origin, model } = reader
  const { segments, last: method } = assertNonEmptySegments(made.target, origin)
  const path = packagePathOf(imports, made.target, origin)
  if (path !== null && model.module(path.source) !== null) return reachedByPath(path, model)
  const maker = made.receiverCall ?? made.receiverAwaitedCall
  const receiver =
    made.receiverType !== undefined
      ? typedObject(made.receiverType, undefined, reader)
      : maker === undefined
        ? undefined
        : resultOf(maker, reader)
  if (receiver !== undefined && receiver !== null) {
    return receiver.role === null ? null : follow(receiver, [method], model)
  }
  const held = heldByRoot(made, segments, reader)
  if (held !== undefined) return held === null ? null : follow(held, [method], model)
  return heldByImport(segments, reader)
}

/**
 * What a member of a name or a field of `this` holds, where that is one of the library's objects by
 * its type or by the call that made it: `supabase.storage` beside `const supabase = createClient()`.
 * `undefined` where nothing says it is one.
 */
function heldByRoot<Role extends string>(
  { receiverRootType, receiverRootCall }: CallSiteRef,
  segments: NonEmptySegments,
  reader: Reader<Role>,
): Reached<Role> | null | undefined {
  const root =
    receiverRootType !== undefined
      ? typedObject(receiverRootType, undefined, reader)
      : receiverRootCall === undefined
        ? undefined
        : resultOf(receiverRootCall, reader)
  if (root === undefined || root === null) return undefined
  return follow(root, segments.slice(segments[0] === "this" ? 2 : 1, -1), reader.model)
}

/**
 * Whether a receiver a call gives goes by its own name all the same: a field does, since a function
 * of the workspace says nothing of what it gives back, and where the model reads names by their
 * gates so does a `const`, unless what gives it is another package's function.
 */
function goesByOwnName<Role extends string>(
  call: CallCandidate,
  segments: NonEmptySegments,
  maker: CallSiteRef,
  reader: Reader<Role>,
): boolean {
  if (receiverIsField(segments, call)) return true
  return reader.model.gates !== undefined && !givenByAnotherPackage(maker, reader)
}

/**
 * Whether what a chain of calls starts from is another library's, whatever it is called, by its
 * type or by the call that gives it: `client` of `client.from("a").select()` beside
 * `const client = createClient()` of a package the scan does not follow.
 */
function startsElsewhere<Role extends string>(made: CallSiteRef, reader: Reader<Role>): boolean {
  const { receiverType } = made
  if (receiverType !== undefined) return typedObject(receiverType, undefined, reader) === null
  const maker = made.receiverCall ?? made.receiverAwaitedCall
  if (maker === undefined) return false
  return givenByAnotherPackage(maker, reader) || startsElsewhere(maker, reader)
}

function givenByAnotherPackage<Role extends string>(
  { target }: CallSiteRef,
  { imports, origin, model }: Reader<Role>,
): boolean {
  const [head] = assertNonEmptySegments(target, origin).segments
  if (importBindingOf(imports, head, origin) === null) return false
  return nameImportGate(imports, head, origin, matcherOf(model)) === "unfollowed"
}

/**
 * What an imported name holds, read off the type or the call its declaration names, then through
 * the rest of the chain. `undefined` where the declaration names neither, so that nothing the
 * source says places it.
 */
function heldByImport<Role extends string>(
  chain: NonEmptySegments,
  { imports, origin, model }: Reader<Role>,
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
  // A role with a part of its own, `resource:${string}`, has a table for none of its values.
  const members: Readonly<Record<string, Role | null>> | undefined = model.members[role]
  if (members !== undefined && Object.hasOwn(members, member)) return members[member]
  return model.unlisted?.(role, member)
}

/**
 * The object a segment of the chain names, and the rest of the chain leads from to one that has
 * `method`. A chain that ends in a call must lead through a member past the name: a function of the
 * workspace says nothing of what it gives back, whatever it is called.
 */
function namedObject<Role extends string>(
  chain: NonEmptySegments,
  endsInCall: boolean,
  method: string,
  head: string,
  reader: Reader<Role>,
): LibraryObject<Role> | null {
  const { model } = reader
  const last = endsInCall ? chain.length - 1 : chain.length
  for (let at = 0; at < last; at++) {
    const role = model.named(chain[at] ?? "")
    if (role === null) continue
    const reached = follow({ role }, chain.slice(at + 1), model)
    if (reached === null || reached.role === null) continue
    if (memberOf(reached.role, method, model) === undefined) continue
    if (placesByName(chain[at] ?? "", head, reader) !== null) {
      return { role: reached.role, byName: true }
    }
  }
  return null
}

/** The role a name says, where the import that binds `head`, or else the file's, reaches the library. */
function placesByName<Role extends string>(
  name: string,
  head: string,
  { imports, origin, model }: Reader<Role>,
): Role | null {
  const role = model.named(name)
  if (role === null) return null
  const bound = importBindingOf(imports, head, origin)
  if (bound !== null && model.gates === undefined) return null
  const matches = matcherOf(model)
  // What the rest of the file imports says nothing of a name another package exports.
  const readGate = bound === null ? importGate : nameImportGate
  const gate = readGate(imports, head, origin, matches)
  if (gate === "unfollowed") return null
  return (model.gates?.(name).has(gate) ?? gate !== null) ? role : null
}

// One per model, so the import gate's per-edge facts are read once for every call of a scan.
const matchers = new WeakMap<LibraryModel<string>["module"], (source: string) => boolean>()

function matcherOf<Role extends string>({
  module,
}: LibraryModel<Role>): (source: string) => boolean {
  let matches = matchers.get(module)
  if (matches === undefined) {
    matches = (source) => module(source) !== null
    matchers.set(module, matches)
  }
  return matches
}
