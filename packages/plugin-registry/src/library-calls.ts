import {
  type CallCandidate,
  type CallSiteRef,
  COMPUTED_TARGET_SEGMENT,
  type ImportEdge,
  type ImportedValue,
  type PackageReference,
} from "@aburi/types"
import {
  assertNonEmptySegments,
  type ImportGate,
  importBindingOf,
  importedReceiverOf,
  importedResultOf,
  importGate,
  type NonEmptySegments,
  nameImportGate,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  receiverIsField,
  receiverRootLength,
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
   * The gates under which such a name places a receiver of `method`, `null` for the name of what is
   * itself called, one an import binds included. Without it
   * any gate does, and a name an import binds is only what its module is seen to declare. A member
   * the model does not list then says nothing of what it gives back, where without it that is taken
   * for another library's.
   */
  readonly gates?: (name: string, method: string | null) => ReadonlySet<ImportGate>
  /**
   * The role the name of something called says it plays, where `named` would read too much into it:
   * a `buildQuery` is no `query`, as a `dbClient` is a `client`.
   */
  readonly called?: (name: string) => Role | null
  /**
   * The same of a member of anything but `this`, `ctx.knex("users")`. Without it such a member is
   * named for what it does there, not for what it is.
   */
  readonly calledMember?: (name: string) => Role | null
  /**
   * For each role a class plays, the role its instances do: `order.save()` after
   * `new Order(input)`, where `Order` holds what `sequelize.define` gave. A workspace class that
   * extends the class of such instances plays the first itself: `User.findAll()` beside
   * `class User extends Model`. Without it nothing is read off either.
   */
  readonly instances?: Readonly<Partial<Record<Role, Role>>>
  /**
   * For each role whose objects are themselves called, the role that gives: a query for the
   * instance `db` of `const users = db("users")`. Without it what such a call gives goes by its
   * name alone.
   */
  readonly results?: Readonly<Partial<Record<Role, Role>>>
  /**
   * Set where a function of the workspace's called through one of these names is read as the
   * library's, since the call says all of what it does: `db.query("select 1")` beside
   * `import * as db from "./db"`. Without it such a call is the workspace's.
   */
  readonly readsWrappers?: true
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
 * field it is a member of holds, what an imported name holds, then its name or that of the function
 * that gives it, with a member of the role the name says.
 */
export function libraryReceiverOf<Role extends string>(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
  model: LibraryModel<Role>,
): LibraryObject<Role> | null {
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  if (call.workspaceMember === true && model.readsWrappers !== true) return null
  const reader: Reader<Role> = { imports, origin, model }
  const foreignRoot = rootOfAnotherPackage(call, reader)
  const named = (chain: NonEmptySegments, endsInCall: boolean, head: string) => {
    if (call.inNew) return null
    // `client` of another package's is no client of the library's, where `request.io` may be one.
    const isForeign = foreignRoot.every((name, at) => name === chain[at])
    return namedObject(chain, isForeign ? foreignRoot.length : 0, endsInCall, method, head, reader)
  }
  if (call.receiverType !== undefined && call.receiverType.length > 0) {
    const type = assertNonEmptySegments(call.receiverType, origin).segments
    const typed =
      typedObject(call.receiverType, call.inheritedFrom, reader) ??
      instanceOfHeld(type, call.receiverTypeValue, reader)
    if (typed !== null || model.gates === undefined || call.receiverTypeDeclaration !== "value") {
      return declared(typed)
    }
    // A class a variable of the file holds, `const { Pool } = driver`, has a name to go by still.
    const byType =
      model.instances === undefined
        ? named(type, false, NO_IMPORT_BINDS)
        : instanceOfNamed(type, method, reader)
    if (byType !== null) return byType
  } else if (call.inheritedFrom !== undefined && model.instances !== undefined) {
    return declared(classOfInstances(call.inheritedFrom, model))
  }
  const maker = call.receiverCall ?? call.receiverAwaitedCall
  if (maker !== undefined) {
    const given = resultOf(maker, reader)
    if (given !== undefined) return declared(given)
    const elsewhere = isElsewhere(maker, reader)
    const chain = assertNonEmptySegments(maker.target, origin).segments
    const byChain = elsewhere
      ? null
      : named(chain, true, maker.localHead === true ? NO_IMPORT_BINDS : chain[0])
    if (byChain !== null) return byChain
    const byOwn =
      model.gates === undefined ? goesByOwnName(call, segments, chain, model) : !elsewhere
    if (!byOwn) return null
  }
  const held = heldByRoot(call, segments.slice(0, -1), reader)
  if (held !== undefined) return declared(held)
  if (call.localHead !== true) {
    const path = packagePathOf(imports, call.target, origin)
    if (path !== null && model.module(path.source) !== null) {
      const reached = reachedByPath({ ...path, path: path.path.slice(0, -1) }, model)
      if (reached !== undefined) return declared(reached)
    }
  }
  if (segments.length < 2) return null
  // A receiver written through a computed member or a call's result, `getStripe().charges`, goes by
  // a name on the way only where the model says when one places it.
  if (call.dynamicReceiver === true && model.gates === undefined) return null
  const waited = call.receiverRootAwaitedCall
  if (waited !== undefined && segments[0] === COMPUTED_TARGET_SEGMENT && foreignRoot.length === 0) {
    const [head, ...path] = assertNonEmptySegments(waited.target, origin).segments
    return named([head, ...path, ...segments.slice(1, -1)], false, head)
  }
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
  const maker = call.calleeCall ?? call.calleeAwaitedCall
  if (maker !== undefined) {
    const given = resultOf(maker, reader)
    if (given !== undefined) return declared(given)
    if (isElsewhere(maker, reader)) return null
  }
  // A name says nothing of a computed member, and all there is of `getSql()` where that is called.
  if (call.dynamicReceiver === true && maker === undefined) return null
  if (call.localHead !== true) {
    const held = heldByImport(segments, reader)
    if (held !== undefined) return declared(held)
  }
  const isOwn = segments.length === 1 || (segments[0] === "this" && segments.length === 2)
  if (call.inheritedFrom !== undefined || call.inNew) return null
  if (!isOwn && model.calledMember === undefined) return null
  const head = call.localHead === true ? NO_IMPORT_BINDS : segments[0]
  const roleNamed = isOwn ? model.called : model.calledMember
  const role = placesByName(segments.at(-1) ?? "", null, head, reader, roleNamed)
  return role === null ? null : { role, byName: true }
}

/**
 * A call that gave a value, by what it is handed and what it is itself made on. One another module
 * makes is written with that module's names, so its `localHead` says none of them is an import's.
 */
export type MakingCall = Omit<CallSiteRef, "line">

/**
 * The call whose result a call is made on, in the file or in the module an import of the receiver
 * leads to, for a plugin whose answer is in what that call was handed: `db.collection("users")` for
 * `users.insertOne(user)`. A promise's `catch` or `finally` is seen past to what made the promise.
 */
export function receiverMaker(
  call: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): MakingCall | null {
  let maker = call.receiverCall ?? call.receiverAwaitedCall
  while (maker?.receiverCall !== undefined && isPromiseMethod(maker.target)) {
    maker = maker.receiverCall
  }
  if (maker !== undefined) return maker
  if (call.localHead === true) return null
  const { segments } = assertNonEmptySegments(call.target, origin)
  // What a member of the imported value holds is no result of the call that made the value.
  const imported = importedReceiverOf(imports, segments, origin)
  if (imported?.value.call !== undefined && imported.members.length === 1) {
    const { call: made, ...handed } = imported.value
    return madeElsewhere({ target: made.written, ...handed })
  }
  const given = importedResultOf(imports, segments, origin)
  if (given === null || given.members.length !== 1) return null
  const { callee: _callee, written, ...handed } = given.result
  return madeElsewhere({ target: written, ...handed })
}

function madeElsewhere(made: MakingCall): MakingCall {
  const { receiverCall } = made
  return {
    ...made,
    localHead: true,
    ...(receiverCall === undefined
      ? {}
      : { receiverCall: { ...receiverCall, ...madeElsewhere(receiverCall) } }),
  }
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

/** An instance of a class a name holds, one the file declares or imports. */
function instanceOfHeld<Role extends string>(
  type: NonEmptySegments,
  value: ImportedValue | undefined,
  reader: Reader<Role>,
): Reached<Role> | null {
  const { model } = reader
  if (model.instances === undefined) return null
  const held =
    value === undefined
      ? heldByImport(type, reader)
      : reachedByPath(
          packagePathOfReference(value.type === undefined ? value.call : value.type),
          model,
        )
  const role = instancesOf(held?.role, model)
  return role === null ? null : { role }
}

/** An instance of a class that goes by its name alone, and has `method`. */
function instanceOfNamed<Role extends string>(
  type: NonEmptySegments,
  method: string,
  reader: Reader<Role>,
): LibraryObject<Role> | null {
  const name = type.at(-1) ?? ""
  const role = instancesOf(placesByName(name, method, type[0], reader), reader.model)
  if (role === null || memberOf(role, method, reader.model) === undefined) return null
  return { role, byName: true }
}

function instancesOf<Role extends string>(
  role: Role | null | undefined,
  { instances }: LibraryModel<Role>,
): Role | null {
  return (role && instances?.[role]) ?? null
}

/** The class whose instances the library exports a class of, for a workspace class that extends it. */
function classOfInstances<Role extends string>(
  extended: PackageReference,
  model: LibraryModel<Role>,
): Reached<Role> | null {
  if (model.module(extended.source) === null) return null
  const role = reachedByPath(packagePathOfReference(extended), model)?.role ?? null
  const classes = Object.keys(model.instances ?? {}) as Role[]
  return { role: classes.find((held) => instancesOf(held, model) === role) ?? null }
}

/**
 * What a call gives back, where the source declares what it is made on: a module of the library, an
 * object a type or another call says, or an imported name. `undefined` where none of them says, or
 * where `follow` cannot.
 */
function resultOf<Role extends string>(
  made: CallSiteRef,
  reader: Reader<Role>,
): Reached<Role> | null | undefined {
  const { imports, origin, model } = reader
  const { segments, last: method } = assertNonEmptySegments(made.target, origin)
  const path = made.localHead === true ? null : packagePathOf(imports, made.target, origin)
  if (path !== null && model.module(path.source) !== null) return reachedByPath(path, model)
  const given = givenBy(calleeOf(made, segments, reader), model)
  if (given !== null) return { role: given }
  const maker = made.receiverCall ?? made.receiverAwaitedCall
  const receiver =
    made.receiverType !== undefined
      ? typedObject(made.receiverType, undefined, reader)
      : maker === undefined
        ? undefined
        : resultOf(maker, reader)
  if (receiver !== undefined && receiver !== null) return follow(receiver, [method], model)
  const held = heldByRoot(made, segments, reader)
  if (held !== undefined || made.localHead === true) return held
  // An imported value that is itself called gives something else than it is.
  const imported = importedReceiverOf(imports, segments, origin)
  return imported?.members.length === 0 ? undefined : heldByImport(segments, reader)
}

/** The library's object a call that made a value calls, where the source declares that. */
function calleeOf<Role extends string>(
  made: CallSiteRef,
  segments: NonEmptySegments,
  reader: Reader<Role>,
): Reached<Role> | null | undefined {
  if (reader.model.results === undefined) return null
  if (made.calleeType !== undefined) return typedObject(made.calleeType, undefined, reader)
  const maker = made.calleeCall ?? made.calleeAwaitedCall
  if (maker !== undefined) return resultOf(maker, reader)
  if (made.localHead === true) return null
  const imported = importedReceiverOf(reader.imports, segments, reader.origin)
  return imported?.members.length === 0 ? heldByImport(segments, reader) : null
}

/** The role a call of one of the library's objects gives. */
function givenBy<Role extends string>(
  called: Reached<Role> | null | undefined,
  { results }: LibraryModel<Role>,
): Role | null {
  const role = called?.role ?? null
  return (role === null ? null : results?.[role]) ?? null
}

/**
 * What a chain leads to from what it starts at, where that is one of the library's objects by its
 * type or by the call that made it: `supabase.storage` beside `const supabase = createClient()`.
 * `undefined` where nothing says it is one.
 */
function heldByRoot<Role extends string>(
  site: CallSiteRef,
  chain: readonly string[],
  reader: Reader<Role>,
): Reached<Role> | null | undefined {
  const maker = site.receiverRootCall ?? site.receiverRootAwaitedCall
  const root =
    site.receiverRootType !== undefined
      ? typedObject(site.receiverRootType, undefined, reader)
      : maker === undefined
        ? undefined
        : resultOf(maker, reader)
  if (root === undefined || root === null) return undefined
  return follow(root, chain.slice(receiverRootLength(chain, site)), reader.model)
}

/**
 * Whether what a call gives is another library's, whatever it is called: the call, or one it is
 * made on, is of another package's function, or on a value of another package's type.
 */
function isElsewhere<Role extends string>(made: CallSiteRef, reader: Reader<Role>): boolean {
  if (made.localHead !== true && isOfAnotherPackage(made.target, reader)) return true
  if (made.calleeType !== undefined) return isOfAnotherPackage(made.calleeType, reader)
  const calleeMaker = made.calleeCall ?? made.calleeAwaitedCall
  if (calleeMaker !== undefined && isElsewhere(calleeMaker, reader)) return true
  if (made.receiverType !== undefined) return isOfAnotherPackage(made.receiverType, reader)
  const maker = made.receiverCall ?? made.receiverAwaitedCall
  return maker !== undefined && isElsewhere(maker, reader)
}

/**
 * The segments a call's chain starts from, where that is another package's by its type or by the
 * call that made it, whatever it is called. Empty where nothing says it is.
 */
function rootOfAnotherPackage<Role extends string>(
  site: CallSiteRef,
  reader: Reader<Role>,
): readonly string[] {
  const { receiverRootType } = site
  const rootMaker = site.receiverRootCall ?? site.receiverRootAwaitedCall
  if (receiverRootType !== undefined || rootMaker !== undefined) {
    const elsewhere =
      receiverRootType !== undefined
        ? isOfAnotherPackage(receiverRootType, reader)
        : rootMaker !== undefined && isElsewhere(rootMaker, reader)
    const { segments } = assertNonEmptySegments(site.target, reader.origin)
    return elsewhere ? segments.slice(0, receiverRootLength(segments, site)) : []
  }
  const maker = site.receiverCall ?? site.receiverAwaitedCall
  return maker === undefined ? [] : rootOfAnotherPackage(maker, reader)
}

// What `promisify` gives back is as much another's as the function it is handed.
const WRAPPING_MODULES: ReadonlySet<string> = new Set(["node:util", "util"])

function isOfAnotherPackage<Role extends string>(
  written: string,
  { imports, origin, model }: Reader<Role>,
): boolean {
  const [head] = assertNonEmptySegments(written, origin).segments
  const bound = importBindingOf(imports, head, origin)
  if (bound === null || WRAPPING_MODULES.has(bound.edge.source)) return false
  return nameImportGate(imports, head, origin, matcherOf(model)) === "unfollowed"
}

/**
 * Whether a receiver a call gives goes by its own name in a model that drops calls. A function of
 * the workspace says nothing of what it gives back, so a field does, and so does a `const` that
 * holds what a call promised, unless a name in the call's chain says what gave the field.
 */
function goesByOwnName<Role extends string>(
  call: CallCandidate,
  segments: NonEmptySegments,
  chain: NonEmptySegments,
  model: LibraryModel<Role>,
): boolean {
  if (call.receiverCall === undefined) return true
  return (
    receiverIsField(segments, call) &&
    !chain.slice(0, -1).some((name) => model.named(name) !== null)
  )
}

/**
 * What an imported name holds, read off the type or the call its declaration names, then through
 * the rest of the chain. `undefined` where the declaration names neither, or names what says
 * nothing of it, so that nothing the source says places it.
 */
function heldByImport<Role extends string>(
  chain: NonEmptySegments,
  { imports, origin, model }: Reader<Role>,
): Reached<Role> | null | undefined {
  const imported = importedReceiverOf(imports, chain, origin)
  if (imported !== null) {
    const held = heldIn(imported.value, model)
    return held && follow(held, imported.members, model)
  }
  const given = importedResultOf(imports, chain, origin)
  const role = given === null ? null : givenBy(heldIn(given.result.callee, model), model)
  return given === null || role === null ? undefined : follow({ role }, given.members, model)
}

function heldIn<Role extends string>(
  { type, call }: ImportedValue,
  model: LibraryModel<Role>,
): Reached<Role> | null | undefined {
  const path = packagePathOfReference(type === undefined ? call : type)
  return WRAPPING_MODULES.has(path.source) ? undefined : reachedByPath(path, model)
}

/** The library's object a path from one of its modules leads to, read past the first member as `follow` does. */
function reachedByPath<Role extends string>(
  { source, path }: PackagePath,
  model: LibraryModel<Role>,
): Reached<Role> | null | undefined {
  const root = model.module(source)
  if (root === null) return null
  const [exported, ...members] = path
  if (exported === undefined) return { role: root }
  // Whatever a library module exports is the library's, named by the model or not.
  const held = memberOf(root, exported, model)
  if (held === undefined) return follow(UNKNOWN_EXPORT, members, model)
  return held === null ? null : follow({ role: held }, members, model)
}

// What a promise's own methods give back is what the promise gives.
const PROMISE_METHODS: ReadonlySet<string> = new Set(["catch", "finally"])

function isPromiseMethod(target: string): boolean {
  return PROMISE_METHODS.has(target.slice(target.lastIndexOf(".") + 1))
}

/**
 * What a chain of members leads to from one of the library's objects. `null` where it leaves the
 * library. For a model with gates a member it does not list, and one read off what a call gave
 * back (`pool.query.bind(pool)`), say nothing: `undefined`.
 */
function follow<Role extends string>(
  from: Reached<Role>,
  members: readonly string[],
  model: LibraryModel<Role>,
): Reached<Role> | null | undefined {
  const unsaid = model.gates === undefined ? null : undefined
  let reached = from
  for (const [at, member] of members.entries()) {
    const held = reached.role === null ? undefined : memberOf(reached.role, member, model)
    if (held === undefined && PROMISE_METHODS.has(member)) continue
    if (held === undefined) return unsaid
    if (held === null) return at === members.length - 1 ? null : unsaid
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
 * `method`. A chain that ends in a call must lead through a member past the name, unless the model
 * says when a name places one: a function of the workspace says nothing of what it gives back but
 * by its name, `getPool().query(text)`. The segments before `from` name nothing.
 */
function namedObject<Role extends string>(
  chain: NonEmptySegments,
  from: number,
  endsInCall: boolean,
  method: string,
  head: string,
  reader: Reader<Role>,
): LibraryObject<Role> | null {
  const { model } = reader
  const last = endsInCall && model.gates === undefined ? chain.length - 1 : chain.length
  for (let at = from; at < last; at++) {
    const role = model.named(chain[at] ?? "")
    if (role === null) continue
    const reached = follow({ role }, chain.slice(at + 1), model)
    if (!reached || reached.role === null) continue
    if (memberOf(reached.role, method, model) === undefined) continue
    if (placesByName(chain[at] ?? "", method, head, reader) !== null) {
      return { role: reached.role, byName: true }
    }
  }
  return null
}

/** The role a name says, where the import that binds `head`, or else the file's, reaches the library. */
function placesByName<Role extends string>(
  name: string,
  method: string | null,
  head: string,
  { imports, origin, model }: Reader<Role>,
  roleNamed: LibraryModel<Role>["named"] = model.named,
): Role | null {
  const role = roleNamed(name)
  if (role === null) return null
  const bound = importBindingOf(imports, head, origin)
  if (bound !== null && model.gates === undefined) return null
  const matches = matcherOf(model)
  // What the rest of the file imports says nothing of a name another package exports, nor of one a
  // module that does not import the library declares.
  const readGate = bound === null ? importGate : nameImportGate
  const gate = readGate(imports, head, origin, matches)
  if (gate === "unfollowed" || (bound !== null && gate === null)) return null
  return (model.gates?.(name, method).has(gate) ?? gate !== null) ? role : null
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
