import type { Config } from "./generated/config"
import type {
  ComponentId,
  Confidence,
  Decorator,
  EffectId,
  ExtKind,
  FieldMember,
  LanguageId,
  RelativePath,
  Rule,
  ShapeMember,
  Signature,
  SourceRange,
  SymbolId,
  SymbolKind,
  Visibility,
} from "./generated/ir"
import type { PluginManifest } from "./generated/plugin"

export type ParsedTree = unknown
export type OpaqueAstNode = unknown

export interface SourceFile {
  path: RelativePath
  content: string
}

export interface ParseError {
  message: string
  /** 1-based. */
  line: number
  /** 1-based. */
  column: number
  recoverable: boolean
}

/**
 * One module an import statement reads, and the names it binds. Two edges of one statement may bind
 * one local where the statement alone cannot say what the name is: Python's `from a import b` names
 * `b` from `a`, and binds the submodule `a.b` whole to `b` (`isSubmoduleReading`). The whole-module
 * edge is the reading where its module is a workspace module and the named edge reaches no
 * declaration: its module is no workspace module, or declares and re-exports no such name. The
 * named edge is the reading otherwise, and wherever a reader cannot look into the modules.
 */
export interface ImportEdge {
  /**
   * The module, as the core reads it: a specifier that starts `./` or `../`, or is `.` or `..`, is
   * a path from the importing file's directory (`./util`), probed by the language's `moduleLayout`;
   * any other is bare (`@billing/domain`), mapped by the language's `ImportResolver`. A language
   * whose own spelling of a relative import reads otherwise writes the path it names.
   */
  source: string
  symbols: string[] | "*"
  line: number
  /** True for an `import()`, or an equivalent dynamic form, that binds no name of the module. */
  dynamic: boolean
  /**
   * The name a whole-module import binds the module to. It may be dotted, as Python's `import a.b`
   * reaches `a.b` through the `a` it binds: a target reads the module when it starts with every
   * segment.
   */
  namespaceBinding?: string
  /**
   * The Symbol, by its qualified name, whose own scope the import binds its names in, where that is
   * not the module's: Python's import inside a `def` binds for that function alone. A call reads the
   * edge only from inside that Symbol, where it hides an import at module level binding the same
   * name. Absent for an import that binds for the whole module.
   */
  bindsIn?: string
  /**
   * The local names, of those `symbols` and `namespaceBinding` bind, that the import binds as a type
   * alone (`import type { X }`, `import { type X }`, `import type * as ns`): they name no value at
   * run time, so no call reaches through them. Absent when the edge binds none.
   */
  typeOnlyLocals?: readonly string[]
  /**
   * True where a declaration binds the names to what loading the module gives as the program runs,
   * as `const m = require("./m")` does. That is a value like any other, which may have members the
   * module does not declare, so a call of one the module does not declare is searched for past the
   * import. Absent for an import statement, whose module is known by what it declares.
   */
  loaded?: true
  /**
   * What the importing module exports from the edge's module: a named or namespace re-export
   * (`export { A as B } from`, `export * as ns from`), or an import that an export clause or
   * `export default` republishes. `symbols` cannot say it: a re-export binds no local, and an
   * import says nothing of what the module exports. Absent when the module republishes nothing
   * from the edge; `export * from` names nothing, so it adds no entry.
   */
  reexports?: readonly Reexport[]
  /**
   * True for `export * from`: the importing module exports every name of the edge's module but
   * `default`, save those it declares or re-exports by name itself. Absent for `export type *`,
   * which exports no value (`typeReexportsAll`), and for every other edge.
   */
  reexportsAll?: true
  /**
   * What the importing module exports from the edge's module as a type alone (`export type { A }
   * from`, `export { type A } from`, an `export type { A }` of an import), as `reexports` records
   * the rest. No call or decorator reaches through one; it is a name the module publishes. What a
   * type-only import binds and an unmarked clause exports (`import type { A } from`, `export { A }`)
   * is in both lists. Absent when the edge has none.
   */
  typeReexports?: readonly Reexport[]
  /** `reexportsAll` for `export type * from`. */
  typeReexportsAll?: true
  /**
   * Set by the scan, never by the language plugin: for a name a decorator in the file binds while
   * a framework plugin is loaded, and, on the edges an effect plugin is handed, for a name whose
   * re-exports `upstream` follows out of the workspace. Keyed by that name as the edge's module
   * exports it, the bare specifier outside the workspace the name comes through, on the edge itself
   * or on the `reexports` of the modules it leads to: one that no workspace file answers and that
   * names no workspace package. A name without a key may be declared anywhere: in the workspace, in a
   * workspace package, or behind a re-export the scan could not follow.
   */
  origins?: ReadonlyMap<string, string>
  /**
   * Set by the scan beside `origins`, keyed as it is, for a name a re-export on the way renames:
   * the name the package `origins` names exports it under, `default` for a workspace module's
   * `export { default as fetch } from "node-fetch"`, and `*` for one that re-exports the package
   * whole (`export * as http from "undici"`). A name `origins` holds and this does not is the
   * package's own name for it.
   */
  originNames?: ReadonlyMap<string, string>
  /**
   * Set by the scan, never by the language plugin, and only on the edges an effect plugin is
   * handed, for an edge whose module is a workspace file. Keyed by each name the edge binds as the
   * edge's module exports it (`*` for a namespace import): the specifiers of the imports made by
   * the last workspace module the name's re-exports lead to, or the `export *` targets that export
   * it, as that module writes them. Where the chain ends at a package, `origins` names it. A name
   * has no key where a module it may come from could not be read or resolved, or its re-exports
   * loop.
   */
  upstream?: ReadonlyMap<string, readonly string[]>
  /**
   * Set by the scan, never by the language plugin, and only on the edges an effect plugin is
   * handed: of the names the edge binds, as `upstream` keys them, those a package outside the
   * workspace is known to export, the edge's own module or the one `origins` names. It is known by
   * the module that imports it: the runtime's own, or one a `package.json` at or above that module
   * depends on. A name without that evidence is left out, since its specifier may be a path alias
   * whose configuration is not in the checkout.
   */
  external?: ReadonlySet<string>
  /**
   * Set by the scan, never by the language plugin, and only where a loaded effect plugin reads
   * them (`EffectPlugin.readsImportedValues`): on the edges an effect plugin is handed with a call
   * of a name the edge binds or through a member of one (`CallCandidate.importedReceiver`), or with
   * a call whose receiver is declared with such a name (`CallCandidate.receiverType`), for an edge
   * whose module is a workspace file. Keyed by that name as the edge's module exports it, or for a
   * namespace import by the member the call reads off it (`api` for `lib.api.get()` and
   * `lib.api()`, `Post` for a receiver declared as `posts.Post`): what the workspace module declaring the name, at the end of
   * its re-exports, declares it to hold, where an import of a package names it. A name has no key
   * where its declaration says neither.
   */
  values?: ReadonlyMap<string, ImportedValue>
  /**
   * Set by the scan as `values` is, for a name that has no key there since what gave its value is
   * itself a value of the workspace's, called: `users` for `export const users = db("users")`
   * beside `const db = knex(config)`.
   */
  results?: ReadonlyMap<string, ImportedResult>
}

/** What a language plugin writes of an edge: the fields the scan sets are the scan's alone. */
export type WrittenImportEdge = Omit<
  ImportEdge,
  "origins" | "originNames" | "upstream" | "external" | "values" | "results"
>

/**
 * What a workspace module declares a name to hold, read where it declares the name:
 * `type`, the type its declaration names or the class it is constructed from (`valueType`), or
 * else `call`, the call an unannotated `const` holds the result of (`valueCall`).
 */
export type ImportedValue =
  | { readonly type: PackageReference; readonly call?: never; readonly args?: never }
  | {
      readonly call: PackageReference
      readonly type?: never
      /** What that call is handed, where the language plugin says (`CallSiteRef.args`). */
      readonly args?: CallArguments
      /**
       * What that call is made on, for one written on another's result, by the names of the module
       * it is in: `db("users")` for `export const active = db("users").where({ active: true })`.
       */
      readonly receiverCall?: CallSiteRef
    }

/** What a workspace module declares a name to hold where that is the result of calling a value. */
export interface ImportedResult {
  /** What the value that is called holds: the `knex(config)` of `db` for `db("users")`. */
  readonly callee: ImportedValue
  /** The value's name, as the module that calls it writes it: `db`. */
  readonly written: string
  /** What it is handed, as `ImportedValue` has it. */
  readonly args?: CallArguments
}

/** A name a module writes whose leading name the module imports from a package. */
export interface PackageReference {
  /**
   * As the module writes it: `axios.create`, `AxiosInstance`. Its leading name is bound in that
   * module, not in the one handed the reference: `source` and `imported` say what it is, and only
   * the members past it are read off this.
   */
  readonly written: string
  /**
   * The package: the import's specifier, or the one the re-exports of the workspace module it
   * imports end at, as `ImportEdge.origins` names it.
   */
  readonly source: string
  /**
   * The name `source` exports the leading name under, as `ImportEdge.originNames` names it:
   * `default` through `export { default as http } from "axios"`, an export's name, or `*` for
   * the whole module.
   */
  readonly imported: string
  /** The package is known to be outside the workspace, as `ImportEdge.external` says it of a name. */
  readonly external?: true
}

/** An `ImportEdge.symbols` entry split into the name the module exports and the local it binds. */
export interface ImportBinding {
  readonly imported: string
  readonly local: string
}

/** A name a module exports that it takes from an import edge's module. */
export interface Reexport {
  /** The name the edge's module exports, or `*` for the whole module as a namespace. */
  readonly imported: string
  /** The name the importing module exports it under. */
  readonly exported: string
}

export interface ParseResult<TTree = ParsedTree> {
  tree: TTree | null
  errors: ParseError[]
  /** The scan writes `origins`, `originNames`, `upstream`, `external` and `values`, and drops any a plugin returns. */
  imports: WrittenImportEdge[]
  /**
   * For a language whose packages are directories (`moduleLayout.directoryPackage`): the package
   * the file declares where it is not its directory's own, as Go's external test package
   * (`package store_test`) is not. Its top-level declarations are then read apart from the
   * directory's package, and a path naming the directory imports none of them.
   */
  separatePackage?: string
  /**
   * For a language whose modules export by name: the names the file's own statements export,
   * whatever they stand for, as `default` for `export default new Client()`. The scan reads where
   * a name leads off its Symbols' export evidence and the import edges, and off this only that a
   * name neither gives is exported all the same. One exported as a type alone is left out.
   */
  exportedNames?: readonly string[]
  /**
   * For a language whose modules open with directives: those a bundler or a framework reads
   * (`use client`), each as the source writes it between its quotes. `use strict`, which the engine
   * alone reads, is left out.
   */
  directives?: readonly string[]
}

export type WrittenSourceRange = Omit<SourceRange, "startColumn" | "endColumn"> & {
  startColumn: number | null
  endColumn: number | null
}

export interface SymbolCandidate<TNode = OpaqueAstNode> {
  /** Format: `<language>:<file>#<qname>`. Build it with `makeSymbolId` from `@aburi/core`. */
  id: SymbolId
  kind: SymbolKind
  extKind: ExtKind
  /** Qualified name. */
  name: string
  visibility: Visibility
  decorators: Decorator[]
  signature: Signature | null
  source: WrittenSourceRange
  /** Language-level rationale, e.g. `["export-keyword"]`. */
  derivedBy: string[]
  bodyNode: TNode | null
  mergedDeclarations?: MergedDeclaration<TNode>[]
  fullNode: TNode
  /**
   * For a class: the name its `extends` writes, type arguments aside, as the module binds it.
   * Absent for a class that extends nothing, or anything but a name or a member of one, and for a
   * name a scope between the class and the module binds.
   */
  superclass?: string
  /**
   * For a class with a `superclass`: every instance member it declares, by name, a Symbol or not
   * (a method, an accessor, a field, a parameter property, a name its code assigns to `this`), each
   * of which hides the one the class inherits. A field written only with its type is none.
   */
  instanceMembers?: string[]
  /**
   * For a class: the members of the class itself, methods and any other named member it gives a
   * value, read as `instanceMembers` reads an instance's.
   */
  staticMembers?: string[]
  /**
   * For a class or an enum, the names its `implements` clause writes, or the traits the module
   * implements for it; for an interface, the names its `extends` writes: each type arguments
   * aside, as the module binds it, once, in the order written. A name a scope between the
   * declaration and the module binds is left out.
   */
  interfaces?: string[]
  /**
   * For a class: the data members it declares by name, a property, an auto-accessor or a constructor
   * parameter property, each with its declaration as written; a member holding a function, which is
   * a Symbol of its own, aside. What the diff reads as the evidence that a name read off `this` was
   * renamed, so a class whose members the plugin cannot all read leaves it absent.
   */
  fields?: FieldMember[]
  /**
   * For a variable: the named type its value is declared with, type arguments aside, or the class
   * it is constructed from, as its module binds that name.
   */
  valueType?: string
  /**
   * For a `const` with no type of its own: the call its value is the result of, read as a
   * `CallCandidate.receiverCall` reads the binding it names.
   */
  valueCall?: CallSiteRef
  /**
   * For a variable declared with an object literal, and for the module where it assigns one to
   * `module.exports`: the name or the member path each member is given, as the module binds that
   * name, a nested object's by its path. `{ create, by: { id: users.findById } }` is
   * `{ create: "create", "by.id": "users.findById" }`. A member given anything else is left out.
   */
  valueMembers?: Readonly<Record<string, string>>
  /**
   * For a function, a method or a variable naming one: what a call of it gives back, as its
   * declaration says.
   */
  returns?: ReturnedValue
  /** `true` where the language says the declaration is test code, whatever file it is in. */
  testCode?: true
}

/**
 * A named `type`, type arguments aside, as the declaration's module binds that name; the value of
 * the one `call` the body returns, written in the declaration's module; what a call of the
 * function a variable's `reference` names gives back, bound where the variable is declared; or,
 * for an instance member, `self`: the receiver the member is called on.
 */
export type ReturnedValue =
  | { type: string; call?: never; reference?: never; self?: never }
  | { call: CallSiteRef; type?: never; reference?: never; self?: never }
  | { reference: string; type?: never; call?: never; self?: never }
  | { self: true; type?: never; call?: never; reference?: never }

/** A call written in the module at hand, by the target and line its CallCandidate carries. */
export interface CallSiteRef {
  target: string
  line: number
  /**
   * What the call is handed, as its CallCandidate reads it, for a value whose maker decides what a
   * call through it asks for: `hc("http://localhost:8787")`. Absent where the plugin does not say.
   */
  args?: CallArguments
  /**
   * What the call is itself made on, as `CallCandidate` reads a receiver under the same names:
   * `MongoClient` for the `client.db` that gave `db` beside `const client = new MongoClient(url)`.
   * Followed back a few calls and no further.
   */
  receiverType?: string
  receiverCall?: CallSiteRef
  receiverAwaitedCall?: CallSiteRef
  receiverRootType?: string
  receiverRootCall?: CallSiteRef
  receiverRootAwaitedCall?: CallSiteRef
  /**
   * What the call is itself a call of, as `CallCandidate` reads a callee under the same names:
   * `knex` for the `db("users")` that gave `query` beside `const db = knex(config)`.
   */
  calleeType?: string
  calleeCall?: CallSiteRef
  calleeAwaitedCall?: CallSiteRef
  /** Of the target's leading name, as `CallCandidate` says it of a callee's. */
  localHead?: boolean
}

/** What a call is handed, as far as the source spells it, read as `CallCandidate` reads a call's. */
export interface CallArguments
  extends Pick<
    CallCandidate,
    | "argumentCount"
    | "literalArgs"
    | "templateArgs"
    | "heldTextArgs"
    | "objectArgs"
    | "objectTemplateArgs"
    | "openObjectArgs"
  > {
  /**
   * Per argument of the call that made a value, the name or member path it is written as, in the
   * module that call is in: `["exec"]` for `promisify(exec)`. Null for any other argument, one off
   * a name a scope nearer than the module binds included, and absent when no argument is one.
   */
  pathArgs?: readonly (string | null)[]
  /**
   * Per argument of such a call, the export of the module a `require` written in place loads:
   * `exec` of `child_process` for `promisify(require("child_process").exec)`, `written` as the
   * target of a call of it is. Null for any other argument, and absent when no argument is one.
   */
  requiredArgs?: readonly (PackageReference | null)[]
}

/**
 * What the source says of the value a member is read off, where that value is one the code at hand
 * holds: the type it is declared with, or the call it is the result of, as `CallCandidate` says
 * either of a call's receiver.
 */
export type ReceiverReading = Pick<CallCandidate, "receiverType" | "receiverCall">

/** The nodes of one declaration that merged into a Symbol another declaration leads. */
export interface MergedDeclaration<TNode = OpaqueAstNode> {
  bodyNode: TNode | null
  fullNode: TNode
}

export interface CallCandidate {
  target: string
  line: number
  argumentCount: number
  /** Whether an `await` waits on the call, or on a `Promise.all` of an array it is an element of. */
  inAwait: boolean
  inNew: boolean
  /**
   * `true` when a function encloses the call, which then runs where that is called:
   * `asyncHandler(async () => { await save() })` calls `save` when a request comes, and
   * `asyncHandler` as the module is loaded.
   */
  inFunction?: boolean
  /** Per-argument literal value, or null when the argument is not a literal. */
  literalArgs: (string | null)[]
  /**
   * Per argument, a template literal's text around its substitutions: `["/users/", "/posts"]` for
   * `` `/users/${id}/posts` ``. Null for any other argument, a template with no substitution
   * included, whose text `literalArgs` carries. Absent when no argument is such a template.
   */
  templateArgs?: (readonly string[] | null)[]
  /**
   * Per argument, an object literal's members by name: each member's literal value, a string's or a
   * number's at least, as `literalArgs` spells one, or null for any other value. Null for any other argument,
   * and for an object with a spread or a computed key, which can hold any member. Absent when no
   * argument is such an object.
   */
  objectArgs?: (Readonly<Record<string, string | null>> | null)[]
  /**
   * Per argument `objectArgs` reads, its members whose value is a template with a substitution,
   * each the template's text around its substitutions as `templateArgs` holds it. Null for any
   * other argument. Absent when no argument has such a member.
   */
  objectTemplateArgs?: (Readonly<Record<string, readonly string[]>> | null)[]
  /**
   * Per argument, an object literal `objectArgs` does not read, for the spread or the computed key
   * in it: `{ ...init, method: "DELETE" }`. Null for any other argument. Absent when no argument is
   * such an object.
   */
  openObjectArgs?: (OpenObject | null)[]
  /**
   * Per argument, the class a `new` expression constructs, as the source writes its name:
   * `OrderCreated` for `bus.publish(new OrderCreated(id))`. Null for any other argument. Absent when
   * no argument is one.
   */
  constructedArgs?: (string | null)[]
  /**
   * Per argument that is a construction, or the name of a `const` that holds one, that construction:
   * its class as `constructedArgs` names one, and what it is handed. `PutObjectCommand` with its
   * input for `s3.send(command)` beside `const command = new PutObjectCommand({ Bucket: "a" })`.
   * Null for any other argument. Absent when no argument is one.
   */
  constructionArgs?: (Construction | null)[]
  /**
   * Per argument, an object literal's keys to every depth: `{ where: { id } }` holds `where`, which
   * holds `id`. Null for any other argument. Absent when no argument is an object literal.
   */
  outlineArgs?: (ObjectOutline | null)[]
  /**
   * Per argument written as a call that is handed a string or a template, that call: `` sql`…` ``
   * for `` db.execute(sql`delete from person`) ``. Null for any other argument. Absent when no
   * argument is one.
   */
  textCallArgs?: (TextCall | null)[]
  /**
   * Per argument written as a call that is handed an object literal, that call:
   * `json({ ...opts, method: "POST" })` for `request("/albums", json({ ...opts, method: "POST" }))`.
   * Null for any other argument. Absent when no argument is one.
   */
  objectCallArgs?: (ObjectCall | null)[]
  /**
   * Per argument written as a function that gives back a string or a template and does nothing else,
   * that text around its substitutions, as `templateArgs` holds a template's: `["/users/", ""]` for
   * `` useFetch(() => `/users/${id}`) `` and `["/users"]` for `() => "/users"`. Null for any other
   * argument. Absent when no argument is one.
   */
  returnedTextArgs?: (readonly string[] | null)[]
  /**
   * Per argument written as the name of a `const` that holds a string or a template, that text
   * around its substitutions, as `templateArgs` holds a template's: `["DELETE FROM users"]` for
   * `client.query(text)` beside `const text = "DELETE FROM users"`. Null for any other argument.
   * Absent when no argument is one.
   */
  heldTextArgs?: (readonly string[] | null)[]
  /**
   * Per `<computed>` segment of the target, in the order it holds them, the string the brackets
   * write where that is no name: `[":id"]` for `client.users[":id"].$get()`, whose target is
   * `client.users.<computed>.$get`. Null for any other. Absent when none writes one.
   */
  computedKeys?: (string | null)[]
  dynamicReceiver?: boolean
  /**
   * The named type the receiver is declared with, type arguments aside, e.g. `EventEmitter2`: for
   * `this` the class's own name, and for `super` the name the class's `extends` writes.
   */
  receiverType?: string
  /**
   * The receiver's leading name is bound by one of the module's imports, which no scope nearer the
   * call declares again.
   */
  importedReceiver?: boolean
  /**
   * The call whose result the receiver is: the call the receiver is written as, or the one that
   * initializes the `const`, or the field of `this`, the receiver names.
   */
  receiverCall?: CallSiteRef
  /**
   * The call whose awaited result the receiver is, read where `receiverCall` reads a call's own:
   * `pool.connect` for `client.query()` beside `const client = await pool.connect()`, and for
   * `(await pool.connect()).query()`.
   */
  receiverAwaitedCall?: CallSiteRef
  /**
   * Where the receiver is a member read off a name or a field of `this`, the named type that name
   * or field is declared with, as `receiverType` reads a receiver's own: `Stripe` for
   * `stripe.customers.create()` beside `const stripe = new Stripe(key)`.
   */
  receiverRootType?: string
  /**
   * Where the receiver is such a member, the call the name or the field is initialized with where
   * nothing annotates it, which gives it its type whatever it is assigned later: `useTRPC` for
   * `trpc.post.byId.queryOptions()` beside `const trpc = useTRPC()`. For a member read off a call
   * written in place, `useTRPC().post.byId.queryOptions()`, that call.
   */
  receiverRootCall?: CallSiteRef
  /**
   * The call whose awaited result such a member is read off, read as `receiverAwaitedCall` reads a
   * receiver's: `createClient` for `supabase.auth.getUser()` beside
   * `const supabase = await createClient()`, and for `(await createClient()).auth.getUser()`.
   */
  receiverRootAwaitedCall?: CallSiteRef
  /**
   * Where the callee is itself a name or a field of `this`, the named type it is declared with, as
   * `receiverType` reads a receiver's: `AxiosInstance` for `this.api(config)` beside
   * `constructor(private api: AxiosInstance)`, whose `receiverType` is the class `this` is.
   */
  calleeType?: string
  /**
   * The call whose result is called: the call the callee is written as, or the one that initializes
   * the `const` or the field the callee names, as `receiverCall` reads a receiver's: `axios.create`
   * for `api(config)` beside `const api = axios.create()`.
   */
  calleeCall?: CallSiteRef
  /**
   * The call whose awaited result is called, read where `calleeCall` reads a call's own:
   * `sql.reserve` for `` lease`select 1` `` beside `const lease = await sql.reserve()`.
   */
  calleeAwaitedCall?: CallSiteRef
  /**
   * The members called in place, one after another, on what the call gives back:
   * `["sort", "countDocuments"]` for `User.find(filter).sort(s).countDocuments()`. Absent where
   * nothing is called on it in place, as for a member read off it (`make().session.run()`).
   */
  chainedCalls?: string[]
  /**
   * What each of `chainedCalls` is handed: the condition and the columns for the `knex("users")` of
   * `knex("users").where({ id }).update({ name })`. On the first two calls of a chain alone, the
   * second for one on what a function gives (`getDb().select("id").from("users")`), so that a chain
   * costs no more than its length. Absent wherever `chainedCalls` is.
   */
  chainedArgs?: OutlinedArguments[]
  /** `inAwait`, for what the last of `chainedCalls` gives back. Absent where nothing waits on it. */
  chainInAwait?: boolean
  /**
   * `true` when no scope around the call, the module's included, declares the callee's leading
   * name: a global the runtime or the test runner provides, or a name nothing declares.
   */
  unboundHead?: boolean
  /**
   * `true` when a scope nearer the call than the module declares the callee's leading name: a
   * parameter, a callback's parameter, a local, a nested function or a `catch` binding. No
   * declaration of the module or of its imports is then what the name holds.
   */
  localHead?: boolean
  /**
   * What the callee's leading name reads of a parameter, where a function no other function
   * encloses declares it: `{ index: 0 }` for `event.fetch()` in `load(event)`, and
   * `{ index: 0, key: "fetch" }` for `fetch()` in `load({ fetch })`.
   */
  headParameter?: ParameterRead
  /** For a call through `this` or `super`, what `this` is where the call is written. */
  thisBinding?: ThisBinding
  /**
   * Set by the scan, never by the language plugin, on the calls an effect plugin is handed: where
   * `receiverType` names a class the workspace declares and neither it nor a workspace class it
   * extends declares the member called, the package's class the last of them extends, as the
   * module declaring that one writes and imports it. Set with no `receiverType` where the receiver
   * is such a class itself: `Model` for `User.findAll()` beside `class User extends Model`.
   */
  inheritedFrom?: PackageReference
  /**
   * Set by the scan, never by the language plugin, and only where a loaded effect plugin reads
   * values (`EffectPlugin.readsImportedValues`): where `receiverType` names a variable the module
   * itself declares, what its declaration holds, read as `ImportEdge.values` reads a name another
   * workspace module declares: `kitty.save()` after `const kitty = new Cat(…)` beside
   * `const Cat = mongoose.model("Cat", schema)` is handed the `mongoose.model` call.
   */
  receiverTypeValue?: ImportedValue
  /**
   * Set by the scan, never by the language plugin: what the workspace declares the name
   * `receiverType` gives as, in the file or in the module an import of it leads to. Absent for a
   * package's type and for a name the scan could not follow.
   */
  receiverTypeDeclaration?: TypeDeclaration
  /** `receiverTypeDeclaration`, for the name `receiverRootType` gives. */
  receiverRootTypeDeclaration?: TypeDeclaration
  /**
   * Set by the scan, never by the language plugin, on the calls only a plugin that sets
   * `EffectPlugin.readsWorkspaceMethods` is asked about: `true` where the class the receiver is
   * declared with, or a workspace class it extends, declares the member called.
   */
  workspaceMethod?: boolean
  /**
   * Set by the scan, never by the language plugin: `true` where the workspace declares what is
   * called by the path the target writes, from a module or an object the file imports or declares:
   * `billing.charge()` beside `import * as billing from "./billing"`, or beside an import of an
   * object that holds a `charge` of its own or of the workspace class it is made from.
   */
  workspaceMember?: boolean
  /**
   * Set by the scan, never by the language plugin, and only where a loaded effect plugin reads
   * values (`EffectPlugin.readsImportedValues`), on a call whose receiver nothing gives a type:
   * the workspace classes the file declares or imports whose instances have a method of the name
   * called, the class's own or that of a workspace class it extends, by the names the file has for
   * them: `["User"]` for `user.createToken()` beside `import { User } from "./user"`. Whether the
   * receiver is of one of them is for the reader to tell.
   */
  methodOf?: readonly string[]
  /**
   * What the call is made on for each side of the choice its callee is or is read off, in the order
   * written, as it would be with that side in the place of the choice: `trx` and `db` for
   * `(trx ?? db)("users")`, and `trx.select` and `db.select` for `conn.select("id")` beside
   * `const conn = trx ?? db`. A long choice's first few. Absent where the callee holds none. The
   * scan asks the effect plugins of the call on each side in turn, and of the call as it is written
   * where none takes one, so a plugin never has to read this.
   */
  choices?: readonly CalleeReading[]
}

/** What a call is made on: every reading of its callee, and none of its arguments or its place. */
export type CalleeReading = Pick<
  CallCandidate,
  | "target"
  | "computedKeys"
  | "dynamicReceiver"
  | "receiverType"
  | "importedReceiver"
  | "receiverCall"
  | "receiverAwaitedCall"
  | "receiverRootType"
  | "receiverRootCall"
  | "receiverRootAwaitedCall"
  | "calleeType"
  | "calleeCall"
  | "calleeAwaitedCall"
  | "unboundHead"
  | "localHead"
  | "headParameter"
  | "thisBinding"
>

/**
 * An object literal by its keys, for a reader that is to know what a call names and never what it
 * says of it.
 */
export interface ObjectOutline {
  /** By name, each member the literal writes. One whose value is `undefined` is left out. */
  readonly members: Readonly<Record<string, MemberOutline>>
  /** How many of its members this does not list: a spread, a computed key, or all past the depth read. */
  readonly open?: number
}

/** What a member holds: an object literal, an array literal by element, a boolean literal, or null for any other value. */
export type MemberOutline = ObjectOutline | readonly MemberOutline[] | boolean | null

/** A call an argument is written as, its callee and arguments read as `CallCandidate` reads one's. */
export type TextCall = Pick<CallCandidate, "target" | "literalArgs" | "templateArgs">

/** A call an argument is written as, by its callee and what it is handed. */
export interface ObjectCall extends CallArguments {
  target: string
}

/** What a call is handed, with the keys of its object literals to every depth. */
export interface OutlinedArguments extends CallArguments, Pick<CallCandidate, "outlineArgs"> {}

/** A construction an argument is, by its class and what it is handed. */
export interface Construction extends OutlinedArguments {
  target: string
}

/** An object literal whose spread or computed key can give it any member beside those it writes. */
export interface OpenObject {
  /**
   * By name, what each member is last written as: its value as `objectArgs` holds one, a template's
   * text around its substitutions, or null for any other value.
   */
  readonly members: Readonly<Record<string, string | readonly string[] | null>>
  /** The names written after the last spread or computed key, whose values nothing replaces. */
  readonly settled: readonly string[]
}

/**
 * What a module declares a name used as a type as: `class` a class, or a function, which `new`
 * calls as one; `type` an interface, an alias or an enum; `value` a variable, or an export the
 * module assigns with no declaration of the name (`module.exports = model("Cat", schema)`), whose
 * instances are of whatever class it holds.
 */
export type TypeDeclaration = "class" | "type" | "value"

/** A parameter by its position, or with `key`, the property a pattern reads off it. */
export interface ParameterRead {
  index: number
  key?: string
}

/** `class` in a static block or a static member, `instance` in an instance member. */
export type ThisBinding = "class" | "instance"

export interface BodyExtraction {
  rules: Rule[]
  /** Pre-classification call list. */
  calls: CallCandidate[]
  /**
   * The names and member paths the body hands to a call for other code to run, `save` of
   * `xs.map(save)`, whatever they turn out to hold: the core keeps those that name a function the
   * workspace declares.
   */
  passed?: PassedReference[]
  /** What the body reads and writes of the platform without calling it, for `classifyAccess`. */
  accesses?: AccessCandidate[]
}

/** A reference spelled, and its receiver read, as a call through it would be. */
export interface PassedReference
  extends Pick<
    CallCandidate,
    | "target"
    | "line"
    | "receiverType"
    | "importedReceiver"
    | "receiverCall"
    | "localHead"
    | "thisBinding"
  > {
  /**
   * The call it is handed to gives back a function that runs it, and that function is what the
   * body's variable holds, as `save` in `const later = debounce(save)`.
   */
  wrapped?: true
}

/**
 * A member the body reads or writes without calling it, off a global object, a module of the
 * runtime's or `import.meta`: `process.env.PORT`, once for the whole chain.
 */
export interface AccessCandidate {
  /** As a call's target spells it, with no assertion in it: `process.env.PORT`. */
  target: string
  line: number
  /** `write` where the body assigns the member or deletes it. */
  access: "read" | "write"
  /** True when nothing around the access declares the target's leading name. */
  unboundHead?: boolean
}

export interface DropHint {
  /** Goes into Symbol.dropReason verbatim. */
  reason: string
  category: "B" | "C"
}

export interface Logger {
  debug(message: string, meta?: Record<string, unknown>): void
  info(message: string, meta?: Record<string, unknown>): void
  warn(message: string, meta?: Record<string, unknown>): void
  error(message: string, meta?: Record<string, unknown>): void
}

export interface PluginContext {
  registry: VocabRegistry
  config: Config
  /** Absolute path used by plugins to set up parsers. */
  workspaceRoot: string
  log: Logger
}

export interface ImportResolverContext {
  /** Absolute. */
  workspaceRoot: string
  /**
   * `config.respectGitignore`: whether a search the resolver makes for the workspace's members
   * passes over what `.gitignore` excludes, as component detection's does. Absent reads as `true`.
   */
  respectGitignore?: boolean
  /** `config.ignore`, which such a search passes over as component detection's does. */
  configIgnore?: readonly string[]
  /**
   * Set when the workspace is a checkout made without its dependencies installed, such as the base
   * of `aburi diff <base>..<head>`: the absolute root of the checkout of the same repository they
   * are installed in. A dependency the workspace's build config names and the workspace lacks is
   * looked up there, at the same place relative to that root. A file the lookup leads to among that
   * checkout's own sources is read from the workspace's copy at the same path, so the workspace's
   * own revision of it applies; where the workspace has no copy, the installed file is read.
   */
  installedRoot?: string
  log: Logger
}

/** One scan's view of the build config a language reads its non-relative specifiers through. */
export interface ImportResolver {
  /**
   * The workspace-relative POSIX paths `specifier`, written in `fromFile`, maps to, in the order
   * the language tries them. The core probes each as it probes a relative specifier, so a path may
   * leave out the extension or name a directory.
   */
  resolve(specifier: string, fromFile: string): Promise<readonly string[]>
  /**
   * The workspace-relative POSIX paths of the sources the build config compiles to `output`, a
   * workspace-relative file a workspace package's manifest names, in the order the language tries
   * them; none where the config does not say. The core probes each as it probes `resolve`'s paths.
   */
  sourcesOf?(output: string): Promise<readonly string[]>
}

export interface ExtractionContext {
  file: SourceFile
  registry: VocabRegistry
  config: Config
}

export interface WalkContext<TNode = OpaqueAstNode> extends ExtractionContext {
  symbol: SymbolCandidate<TNode>
}

/** The Component a file is attributed to, as the framework plugins classifying the file see it. */
export interface FileComponent {
  id: ComponentId
  /**
   * The Component's root the file lies under, normalised: NFC, no `.` or empty segments, no
   * trailing `/`, and `.` for the workspace root.
   */
  root: RelativePath
  /** `Component.frameworks`, empty where the Component records none. */
  frameworks: readonly string[]
}

/** What a framework plugin is told of a file before any of its Symbols is classified. */
export interface FrameworkFileContext extends ExtractionContext {
  imports: readonly ImportEdge[]
  /** Null for a file no Component holds. */
  component: FileComponent | null
  /** Null when no directory at or above the file holds a `package.json` the scan walked. */
  nearestPackage: FilePackage | null
}

export interface FrameworkClassifyContext extends FrameworkFileContext {
  /**
   * Each path a plugin asked to classify this file's Symbols named in `companionFiles`: the file,
   * or null where the scan discovered no file a language reads at that path, or could not read it.
   * Null does not prove the file absent: one the scan leaves out (`ignore`, the size limit) is null
   * too.
   */
  companions: ReadonlyMap<string, CompanionFile | null>
}

/** A file a framework plugin reads beside the one it classifies. */
export interface CompanionFile {
  /** Shared by every file that reads it on a thread. */
  readonly file: SourceFile
  /**
   * What the language that reads the file gave from `parseFile`, released once the file being
   * classified is; null where it gave none.
   */
  readonly tree: ParsedTree | null
}

/** The nearest `package.json` at or above a file, as the framework plugins classifying it see it. */
export interface FilePackage {
  /** The directory holding it, normalised as `FileComponent.root` is. */
  root: RelativePath
  /**
   * The frameworks its dependency fields name, in the ids Component autodetect records; empty
   * where they name none. One that declares no dependency says nothing of its files, so it has the
   * frameworks of the nearest `package.json` above it that declares any.
   */
  frameworks: readonly string[]
  /**
   * Where it declares no dependency, or does not parse: the directory of the `package.json` its
   * `frameworks` are taken from, `.` where none above it declares any. Absent where it declares one.
   */
  frameworksFrom?: RelativePath
}

export type OwnerDecorator = Pick<Decorator, "name" | "qualifier" | "boundary">

export interface OwnerSummary {
  id: SymbolId
  kind: SymbolKind
  name: string
  /** Already populated by framework plugin. */
  extKind: ExtKind
  decorators: OwnerDecorator[]
  component: ComponentId | null
}

export interface FileSummary {
  path: string
  /**
   * Frozen, and one array for every call that sees the same edges, a Symbol's own calls among
   * them. An import a function makes sets its Symbol's edges apart, and so does `ImportEdge.values`
   * where a loaded plugin reads it.
   */
  imports: readonly ImportEdge[]
  /** The names the file declares at its top level, types included, which hide a global's. */
  declared?: ReadonlySet<string>
}

export interface ClassifyContext {
  owner: OwnerSummary
  file: FileSummary
  /**
   * The frameworks the evidence for the file records, those its package or its Component depends on,
   * for a name a framework makes global. Absent where the caller does not say.
   */
  frameworks?: readonly string[]
  /** ISO language id from manifest, e.g. "ts" / "py" / "rs". */
  language: string
  registry: VocabRegistry
  config: Config
}

export interface EffectClassification {
  /** Core EffectId or `x-<plugin>:<action>`. */
  effectId: EffectId
  confidence: "high" | "medium" | "low"
  /** Plugin-defined rationale, e.g. `"effects-plugin:prisma:read"`. */
  derivedBy: string
  /** What a request the call sends asks for, where the effect is one; the core matches it to the routes it reaches. */
  request?: RequestDeclaration
  /**
   * What the call asks for besides its target, by name and never by value: the key paths of its
   * options (`where.userId`), the clauses chained on it (`where`), the keywords of the statement it
   * runs (`delete`), and `*` for keys the source does not spell. In any order, a name as often as
   * the call writes it; the core sorts them.
   */
  clauses?: readonly string[]
}

/** An access as an effect. `target` is the leading part of the access's that names what is read. */
export interface AccessClassification
  extends Pick<EffectClassification, "effectId" | "confidence" | "derivedBy" | "clauses"> {
  target?: string
}

/** The protocols a plugin declares routes and requests in, and the core matches. */
export type DeclaredProtocol = "http" | "trpc"

/** A tRPC procedure's family, or `*` for any. */
export type TrpcMethod = "query" | "mutation" | "subscription" | "*"

/**
 * A request as the source spells it, `*` where it leaves the method, or each run of substitutions in
 * the URL or path, open: an HTTP method and URL, or a tRPC procedure family and path. The URL is
 * whole, never cut for display: a cut one would be matched as a different request.
 */
export type RequestDeclaration =
  | { readonly protocol: "http"; readonly method: string; readonly url: string }
  | { readonly protocol: "trpc"; readonly method: TrpcMethod; readonly path: string }

/**
 * What a Symbol says of the endpoints it serves: an endpoint, a mount of what another Symbol serves
 * under a path, or a scope routes are registered on. `path` is in the one syntax every framework's
 * routes are translated to: over HTTP it opens with `/`, or with `*` and then `/` for a prefix the
 * file does not say, and writes a parameter `{name}` and a last one matching any segments
 * `{name...}`; over tRPC it is the keys joined by `.`. `on` names, as the file binds it where the
 * Symbol is written, the router or app the declaration is made on; the core resolves it, and a
 * mount's `name`, as call resolution resolves the head of a call there, so an import reaches the
 * Symbol it names.
 */
export type RouteDeclaration = EndpointDeclaration | MountDeclaration | ScopeDeclaration

/**
 * An endpoint served at `path` within the scope of the Symbol, or of the one `on` names. With
 * `member`, the Symbol is an instance method, and the endpoint is served within the scope of each
 * class that says where it is served (`at`) and whose instances have the method, declared or inherited.
 * A `fallback` answers there only the methods no other handler of the path is written for, as
 * SvelteKit's export of that name does; a handler that runs beside the others is none.
 *
 * A `handler` is what answers the endpoint where the declaring Symbol only registers it, named as
 * the file binds it there: the kept Symbol the name reaches serves the endpoint, or the class it is a
 * member of where the class is in the workspace and the member is a package's, and otherwise the
 * declaring one. One that is a scope of its own says which methods it answers, so an endpoint of
 * any method mounts it at `path` instead. With a `ReceiverReading`, the handler is a member of a
 * value the declaring Symbol holds, and is reached as a call through that value is.
 */
export type EndpointDeclaration =
  | ({
      readonly kind: "endpoint"
      readonly protocol: "http"
      readonly method: string
      readonly path: string
      readonly on?: string
      readonly member?: boolean
      readonly fallback?: boolean
      readonly handler?: string
    } & Readonly<ReceiverReading>)
  | {
      readonly kind: "endpoint"
      readonly protocol: "trpc"
      readonly method: TrpcMethod
      readonly path: string
      readonly on?: string
      readonly member?: boolean
    }

/**
 * What the Symbol a call to `name` reaches serves is served under `path`, within this scope. With a
 * `ReceiverReading`, `name` is a member of a value the declaring Symbol holds.
 */
export interface MountDeclaration extends Readonly<ReceiverReading> {
  readonly kind: "mount"
  readonly protocol: DeclaredProtocol
  readonly path: string
  readonly on?: string
  /**
   * The mounted router or procedure, as the file binds it where the Symbol is written; with
   * `module`, what is read off what that module gives, empty for the whole of it.
   */
  readonly name: string
  /** The specifier of a module loaded in place, as `require("./users")` loads one. */
  readonly module?: string
  /** Whether `path` stands in for the `prefix` the mounted scope says, rather than leading it. */
  readonly replacesPrefix?: boolean
}

/**
 * The Symbol, or the one `on` names, is a router or app routes are registered on; with `root`, it
 * is served from the root where no mount reaches it, as an application is; with `at`, it is served
 * at each of those paths whether or not a mount reaches it, as a controller is, and at none but its
 * mounts' where the list is empty. A `prefix` leads what is registered on it wherever it is served.
 */
export interface ScopeDeclaration {
  readonly kind: "scope"
  readonly protocol: DeclaredProtocol
  readonly on?: string
  readonly root?: boolean
  readonly at?: readonly string[]
  readonly prefix?: string
}

/**
 * `classify`'s answer for a call whose shape the plugin recognises and leaves unclassified on
 * purpose, so the IR can say why the call stayed in `calls[]` when no later plugin classifies it.
 * It carries no `effectId`: an answer holding both keys fails the run.
 */
export interface EffectDecline {
  /** Plugin-defined reason, e.g. `"effects-plugin:trpc:procedure-query"`. */
  declined: string
}

export interface SymbolClassification {
  /** Newly assigned extKind, e.g. `"framework:nestjs:controller"`. */
  extKind?: ExtKind
  decoratorBoundaries?: Record<string, boolean>
  /** Plugin-defined rationale. */
  derivedBy: string
  confidence?: Confidence
  /** The middleware the Symbol runs ahead of its handler, in the order they run. */
  middleware?: readonly string[]
  /**
   * What the framework calls on the Symbol's behalf that its body does not, such as the base
   * procedure a tRPC procedure is built on. The core appends them to the Symbol's calls, past the
   * Category C drop and the effect plugins, and resolves them as it resolves the body's.
   */
  calls?: readonly FrameworkCall[]
  /** On a constructor: each parameter property a dependency-injection container fills, by token. */
  injections?: readonly Injection[]
  /** On a module: each token it registers with the container, and what the container hands for it. */
  providers?: readonly ProviderRegistration[]
  /** The endpoints a request reaches the Symbol at, what it mounts under a path, and the scopes it declares. */
  routes?: readonly RouteDeclaration[]
}

/**
 * What a dependency-injection container looks a value up by: a name, as the file that writes it
 * binds it, or a string it compares by value.
 */
export type InjectionToken =
  | { readonly name: string; readonly literal?: never }
  | { readonly literal: string; readonly name?: never }

export interface Injection {
  /** The instance member the parameter declares. */
  readonly member: string
  readonly token: InjectionToken
}

export interface ProviderRegistration {
  readonly token: InjectionToken
  /**
   * An instance of the class the container constructs, named as the file binds it; the value
   * another token is registered to; or `null`, where the registration names no class: a value, a
   * factory, or what the source does not write where the plugin reads it.
   */
  readonly provides:
    | { readonly class: string; readonly token?: never }
    | { readonly token: InjectionToken; readonly class?: never }
    | null
}

/**
 * A Symbol the framework runs by reference, recorded as a call written where the reference is. With
 * a `ReceiverReading`, the target is a member of a value the Symbol at hand holds.
 */
export interface FrameworkCall extends ReceiverReading {
  /** What a call through the reference would target, e.g. `isAdmin` or `auth.required`. */
  target: string
  /** 1-based. */
  line: number
}

export interface LanguageCapabilities {
  hasDecorators: boolean
  hasGenerics: boolean
  hasAsync: boolean
  hasMacros: boolean
  hasPatternMatching: boolean
  /** abstract class / trait / interface. */
  hasAbstractTypes: boolean
  /** ES module / Python module / Go package. */
  hasModules: boolean
  /** TS namespace / C# namespace. */
  hasNamespaces: boolean
  hasTypeParameters: boolean
  /** public/private keyword. */
  hasExplicitVisibility: boolean
  /** JSDoc / docstring / etc. */
  hasJsDoc: boolean
}

export type LangManifest = PluginManifest & { type: "lang"; languageId: LanguageId }
export type EffectsManifest = PluginManifest & { type: "effects"; languageId?: never }
export type FrameworkManifest = PluginManifest & { type: "framework"; languageId?: never }

export interface LanguagePlugin<TTree = ParsedTree, TNode = OpaqueAstNode> {
  manifest: LangManifest
  /** Extension list (not glob), e.g. [".ts", ".tsx"]. */
  fileExtensions: string[]
  capabilities: LanguageCapabilities

  init?(ctx: PluginContext): Promise<void>
  cleanup?(): Promise<void>

  parseFile(file: SourceFile): Promise<ParseResult<TTree>>
  releaseTree?(tree: TTree): void
  extractSymbols(tree: TTree, ctx: ExtractionContext): SymbolCandidate<TNode>[]
  walkBody(symbol: SymbolCandidate<TNode>, ctx: WalkContext<TNode>): BodyExtraction
  normalizeAst(symbol: SymbolCandidate<TNode>): string

  /**
   * Workspace-relative globs (e.g. `["** /*.d.ts"]`, sans the space) dropping a file of this plugin's
   * `fileExtensions` whole, where one names the file or a directory above it. Another language's
   * files there are still scanned.
   */
  fileDropPatterns?: string[]
  symbolDropHint?(symbol: SymbolCandidate<TNode>, ctx: ExtractionContext): DropHint | null
  /**
   * The members of the Symbol's declarations that are data shapes (an interface, a type alias, a
   * class of fields), whether the core keeps or drops the Symbol; null where none is. The core
   * normalizes and sorts them.
   */
  describeShape?(
    symbol: SymbolCandidate<TNode>,
    ctx: ExtractionContext,
  ): readonly ShapeMember[] | null

  /**
   * How the language lays its modules out, which a path-relative specifier its import edges write
   * is probed by. Left out, the ECMAScript layout: TypeScript's and JavaScript's extensions, and a
   * directory's `index`.
   */
  moduleLayout?: ModuleLayout

  /** Called at most once per scan; the resolver may cache what it reads for that scan's length. */
  createImportResolver?(ctx: ImportResolverContext): ImportResolver

  /**
   * The workspaces of the tools `manifest.provides.workspaceDetectors` declares, asked once per
   * Component detection where the workspace root holds one of their markers or a detector searches
   * below it. Asked before `init`, and by `aburi init` without it, so it releases whatever it opens
   * before it returns.
   */
  detectWorkspaces?(ctx: WorkspaceDetectionContext): Promise<readonly DetectedWorkspace[]>
}

/**
 * How a language's modules are laid out as files, as a path-relative import specifier is probed:
 * each file a module, a directory's being the file `directoryModule` names; or, with
 * `directoryPackage`, each directory a package of every file of the language directly in it.
 */
export type ModuleLayout = FileModuleLayout | DirectoryPackageLayout

export interface FileModuleLayout {
  /** Without the dot, in the order a path written without one is tried with them. */
  readonly extensions: readonly string[]
  /** The module a path naming a directory is, its extension aside: `index`, or Python's `__init__`. */
  readonly directoryModule: string
  readonly directoryPackage?: never
}

/**
 * A language whose module is a directory, as Go's package is: a path naming the directory imports
 * every file of the language directly in it, and each of those reads the others' top-level
 * declarations as its own.
 */
export interface DirectoryPackageLayout {
  /** Without the dot. */
  readonly extensions: readonly string[]
  readonly directoryPackage: true
  readonly directoryModule?: never
}

export interface WorkspaceDetectionContext {
  /** Absolute. */
  workspaceRoot: string
  /** The declared tools whose markers the workspace root holds, or that search, in the manifest's order. */
  tools: readonly string[]
  /** `config.respectGitignore`: whether a search for members passes over what `.gitignore` excludes. */
  respectGitignore: boolean
  /**
   * `config.ignore`: a search for members passes over a directory it names, since the scan reads
   * none of its files. A member a manifest declares stays one.
   */
  configIgnore?: readonly string[]
  /** Where a detector says what it passes over, such as a file its search finds that it cannot read. */
  log: Logger
}

/** One workspace a detector found: the members a file declares, or the projects a search met. */
export type DetectedWorkspace = DeclaredWorkspace | SearchedWorkspace

export interface DeclaredWorkspace {
  /** One of `WorkspaceDetectionContext.tools`, recorded as `workspace.managers[].tool`. */
  tool: string
  /** Workspace-relative POSIX path of the file declaring the members, e.g. `Cargo.toml`. */
  manifest: string
  /** The patterns that file declares members with, as written; reported when none names a member. */
  patterns?: readonly string[]
  members: readonly WorkspaceMember[]
}

/**
 * Projects of one tool that no file declares and a search of the tree found. Where every workspace
 * detected is one of these, the workspace root is a Component too as long as a source file lies
 * below none of their members.
 */
export interface SearchedWorkspace {
  /** One of `WorkspaceDetectionContext.tools`, recorded as `workspace.managers[].tool`. */
  tool: string
  manifest?: never
  /** Refused, as only a manifest declares patterns. */
  patterns?: never
  members: readonly WorkspaceMember[]
}

export interface WorkspaceMember {
  /** Workspace-relative POSIX path of the member's directory; `.` for the workspace root. */
  root: string
  /** Workspace-relative POSIX path of the member's own manifest, e.g. `crates/core/Cargo.toml`. */
  manifest: string
  /** The name that manifest declares, which the Component's id and name are derived from. */
  name?: string
  /** The member's public surface, globs or Symbol ids written from the workspace root. */
  publicApi?: readonly string[]
  /** The framework ids its dependencies record. */
  frameworks?: readonly string[]
}

export interface EffectPlugin {
  manifest: EffectsManifest
  init?(ctx: PluginContext): Promise<void>
  cleanup?(): Promise<void>

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null

  /**
   * What reading or writing a member of the platform does, `null` for an access that is no effect,
   * which the IR then holds nothing of.
   */
  classifyAccess?(access: AccessCandidate, ctx: ClassifyContext): AccessClassification | null

  /** Drop-list category C additions (logger-style plugins only). */
  dropCallees?: string[]

  /**
   * `true` to drop the call as drop-list category C, for a receiver no `dropCallees` prefix can
   * name. Asked before any plugin classifies the call, of a call `config.keep` does not keep.
   */
  dropsCall?(call: CallCandidate, ctx: ClassifyContext): boolean

  /**
   * `true` for a plugin that reads `ImportEdge.values`. Reading them parses each workspace module a
   * callee or a receiver is imported from, so the scan sets them only where a loaded plugin asks.
   */
  readsImportedValues?: boolean

  /**
   * `true` for a plugin that classifies calls of the workspace's own methods, which no other plugin
   * is asked about: one whose config names the method. Each such call carries
   * `CallCandidate.workspaceMethod`, and nothing but the config says such a method is a library's.
   */
  readsWorkspaceMethods?: boolean
}

export interface FrameworkPlugin<TNode = OpaqueAstNode> {
  manifest: FrameworkManifest
  init?(ctx: PluginContext): Promise<void>
  cleanup?(): Promise<void>

  /**
   * The workspace-relative paths of other files the plugin's answers for this file depend on, such
   * as a route table that says which modules are routes. Each is written as `FileComponent.root`
   * is: POSIX separators, no `.` or empty segments; any other spelling names no file. The core reads and parses each before it
   * classifies any of the file's Symbols, hands them on `FrameworkClassifyContext.companions`, and
   * keeps what they held among what a cached extraction of the file is checked against.
   */
  companionFiles?(ctx: FrameworkFileContext): readonly string[]

  classifySymbol(
    symbol: SymbolCandidate<TNode>,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null

  symbolDropHint?(symbol: SymbolCandidate<TNode>, ctx: FrameworkClassifyContext): DropHint | null
}

export interface EffectVocab {
  id: EffectId
  description: string | null
  owner: PluginManifest
}

export interface ExtKindVocab {
  id: string
  baseKind: SymbolKind | null
  description: string | null
  owner: PluginManifest
}

export interface FrameworkVocab {
  name: string
  owner: PluginManifest
}

/** A dependency a registered plugin says records one of its frameworks. */
export interface FrameworkDetectionVocab {
  dependency: string
  framework: string
  /** The frameworks `framework` is built on; empty when the entry names none. */
  implies: readonly string[]
  owner: PluginManifest
}

export interface VocabRegistry {
  findEffect(id: string): EffectVocab | null
  findExtKind(id: string): ExtKindVocab | null
  findFramework(name: string): FrameworkVocab | null
  findDerivedByOwner(value: string): PluginManifest | null

  isEffectOwnedBy(id: string, pluginName: string): boolean
  isExtKindOwnedBy(id: string, pluginName: string): boolean

  listEffects(): EffectVocab[]
  listExtKinds(): ExtKindVocab[]
  listFrameworks(): FrameworkVocab[]
  listPlugins(): PluginManifest[]
  /** Whether `pluginName` was registered as a `frameworkHints` entry. */
  isHint(pluginName: string): boolean

  /** Whether a registered plugin declares that `module`'s `exported` never returns to its caller. */
  isExitCall(module: string, exported: string): boolean

  /** The dependencies registered plugins add to Component detection, in registration order. */
  listFrameworkDetection(): FrameworkDetectionVocab[]

  /** Throws if `id` is not owned by `byPlugin` (or its prefixes). */
  assertEffectDeclared(id: string, byPlugin: string): void
  /** Throws if `id` is not owned by `byPlugin` (or its prefixes). */
  assertExtKindDeclared(id: string, byPlugin: string): void
  /**
   * Throws where none of the `derivedBy` entries of one classification falls under a prefix
   * `byPlugin` declares. No entries at all pass.
   */
  assertDerivedByDeclared(entries: readonly string[], byPlugin: string): void
}
