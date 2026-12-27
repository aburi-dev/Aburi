import { importEdge, type ScratchWorkspace, spend } from "@aburi/test-support"
import {
  type CallArguments,
  type CallCandidate,
  type CallSiteRef,
  type Decorator,
  EXPORT_ASSIGNMENT_DERIVED_BY,
  EXPORT_CLAUSE_DERIVED_BY_PREFIX,
  EXPORT_DEFAULT_DERIVED_BY,
  EXPORT_KEYWORD_DERIVED_BY,
  type ImportEdge,
  type ImportResolver,
  type ImportResolverContext,
  type LanguagePlugin,
  type ModuleLayout,
  type SymbolCandidate,
} from "@aburi/types"
import { MODULE_SCOPE_QNAME } from "../../src/id"
import { fileCandidate, stubCandidate, stubLanguagePlugin } from "./plugins"

/**
 * How a `.stub` file exports a declaration: by its own name, as its default, as the value its
 * `export =` makes it, or under another name.
 */
export type StubExport = "keyword" | "default" | "assignment" | { readonly as: string }

export interface StubClass {
  readonly name: string
  readonly superclass?: string
  /** Its methods. */
  readonly members?: readonly string[]
  /** Its static methods. */
  readonly statics?: readonly string[]
  /** The members it gives a value that is no method. */
  readonly fields?: readonly string[]
  /** The same of the class itself. */
  readonly staticFields?: readonly string[]
  readonly exported?: StubExport
}

/** A `const` declared with a type, or holding a call's result, as the module writes each. */
export interface StubValue {
  readonly name: string
  readonly type?: string
  readonly call?: string
  /** What the language plugin says that call is handed, which may be anything. */
  readonly args?: unknown
  /** What that call is made on, as the language plugin reads it. */
  readonly on?: Pick<CallSiteRef, "receiverType" | "receiverCall">
  /** By its own name where absent. */
  readonly exported?: StubExport
}

/** A constant that holds an object: its methods, and the names or paths it gives its other members. */
export interface StubObject {
  readonly name: string
  readonly members?: readonly string[]
  readonly holds?: Readonly<Record<string, string>>
}

/**
 * What a `.stub` file holds, as JSON: its import edges, the decorators and calls of the Symbol
 * named after the file, and the classes and other names it declares.
 */
export interface StubModule {
  readonly imports?: readonly ImportEdge[]
  readonly decorators?: readonly Decorator[]
  readonly calls?: readonly CallCandidate[]
  /** The Symbol whose body makes the calls, by its name, where it is not the one named after the file. */
  readonly caller?: string
  readonly classes?: readonly StubClass[]
  readonly objects?: readonly StubObject[]
  /** Functions it declares, by a name or by the member of `exports` it assigns each to. */
  readonly functions?: readonly { readonly name: string; readonly exported: StubExport }[]
  /** What the object it assigns to its exports gives each member. */
  readonly exportsObject?: Readonly<Record<string, string>>
  /** Names it declares and exports under their own, besides its classes. */
  readonly exports?: readonly string[]
  /** Interfaces it declares and exports under their own names. */
  readonly interfaces?: readonly string[]
  readonly values?: readonly StubValue[]
}

export type StubModules = Readonly<Record<string, StubModule>>

export type Aliases = Readonly<Record<string, readonly string[]>>

export const CONSUMER = "src/app.stub"

/** An import that binds names and republishes none of them. */
export function named(source: string, ...symbols: string[]): ImportEdge {
  return importEdge({ source, symbols })
}

export async function writeModules(
  workspace: Pick<ScratchWorkspace, "writeSource">,
  modules: StubModules,
): Promise<void> {
  for (const [path, module] of Object.entries(modules)) {
    await workspace.writeSource(path, JSON.stringify(module))
  }
}

export interface Recorder {
  parsed: string[]
  released: unknown[]
  resolversCreated: number
}

export const newRecorder = (): Recorder => ({ parsed: [], released: [], resolversCreated: 0 })

export interface ModuleLanguage {
  /** What the resolver maps a bare specifier to, where `resolve` is not given. */
  aliases?: Aliases
  recorder?: Recorder
  resolve?: (specifier: string) => Promise<readonly string[]>
  createResolver?: (ctx: ImportResolverContext) => ImportResolver
  /** A file whose parse throws. */
  unparsable?: string
  /** Files whose trees cannot be released. */
  unreleasable?: readonly string[]
  /** A file whose every parse takes this long. */
  slow?: { readonly path: string; readonly ms: number }
  /** How it lays modules out, where not as TypeScript does. */
  moduleLayout?: ModuleLayout
}

/** A `.stub` language that reads each file as a `StubModule`. */
export function moduleLanguage(options: ModuleLanguage = {}): LanguagePlugin {
  const recorder = options.recorder ?? newRecorder()
  const aliases = options.aliases ?? {}
  const resolve = options.resolve ?? (async (specifier: string) => aliases[specifier] ?? [])
  return stubLanguagePlugin({
    ...(options.moduleLayout === undefined ? {} : { moduleLayout: options.moduleLayout }),
    parseFile: async (file) => {
      recorder.parsed.push(file.path)
      if (file.path === options.unparsable) throw new Error("grammar crashed")
      if (file.path === options.slow?.path) spend(options.slow.ms)
      return {
        tree: { file: file.path },
        errors: [],
        imports: [...(read(file.content).imports ?? [])],
      }
    },
    releaseTree: (tree) => {
      recorder.released.push(tree)
      if (options.unreleasable?.includes((tree as { file: string }).file)) {
        throw new Error("tree pinned")
      }
    },
    extractSymbols: (_tree, ctx) => {
      const file = ctx.file.path
      const module = read(ctx.file.content)
      return [
        fileCandidate(file, { decorators: [...(module.decorators ?? [])] }),
        ...(module.classes ?? []).flatMap((declared) => classCandidates(file, declared)),
        ...(module.exports ?? []).map((name) =>
          stubCandidate(name, { file, kind: "const", derivedBy: exportTokens("keyword") }),
        ),
        ...(module.objects ?? []).flatMap(({ name, members = [], holds }) => [
          stubCandidate(name, {
            file,
            kind: "const",
            derivedBy: exportTokens("keyword"),
            ...(holds === undefined ? {} : { valueMembers: holds }),
          }),
          ...members.map((member) => stubCandidate(`${name}.${member}`, { file, kind: "method" })),
        ]),
        ...(module.functions ?? []).map(({ name, exported }) =>
          stubCandidate(name, { file, derivedBy: exportTokens(exported) }),
        ),
        ...(module.exportsObject === undefined
          ? []
          : [
              stubCandidate(MODULE_SCOPE_QNAME, {
                file,
                kind: "module",
                valueMembers: module.exportsObject,
              }),
            ]),
        ...(module.interfaces ?? []).map((name) =>
          stubCandidate(name, { file, kind: "interface", derivedBy: exportTokens("keyword") }),
        ),
        ...(module.values ?? []).map((value) =>
          stubCandidate(value.name, {
            file,
            kind: "const",
            derivedBy: exportTokens(value.exported ?? "keyword"),
            ...(value.type === undefined ? {} : { valueType: value.type }),
            ...(value.call === undefined
              ? {}
              : {
                  valueCall: {
                    target: value.call,
                    line: 1,
                    ...value.on,
                    ...(value.args === undefined ? {} : { args: value.args as CallArguments }),
                  },
                }),
          }),
        ),
      ]
    },
    walkBody: (symbol, ctx) => {
      const { calls = [], caller } = read(ctx.file.content)
      const makesThem = caller === undefined ? symbol.kind === "function" : symbol.name === caller
      return { rules: [], calls: makesThem ? [...calls] : [] }
    },
    createImportResolver: (ctx) => {
      recorder.resolversCreated++
      return options.createResolver === undefined ? { resolve } : options.createResolver(ctx)
    },
  })
}

const read = (content: string): StubModule => JSON.parse(content) as StubModule

function classCandidates(file: string, declared: StubClass): SymbolCandidate[] {
  const { members = [], statics = [], fields = [], staticFields = [] } = declared
  return [
    stubCandidate(declared.name, {
      file,
      kind: "class",
      ...(declared.exported === undefined ? {} : { derivedBy: exportTokens(declared.exported) }),
      ...(declared.superclass === undefined
        ? {}
        : { superclass: declared.superclass, instanceMembers: [...members, ...fields] }),
      ...(staticFields.length === 0 ? {} : { staticMembers: [...statics, ...staticFields] }),
    }),
    ...members.map((member) =>
      stubCandidate(`${declared.name}.${member}`, { file, kind: "method" }),
    ),
    ...statics.map((member) =>
      stubCandidate(`${declared.name}::${member}`, { file, kind: "method" }),
    ),
  ]
}

function exportTokens(exported: StubExport): string[] {
  if (exported === "keyword") return [EXPORT_KEYWORD_DERIVED_BY]
  if (exported === "default") return [EXPORT_DEFAULT_DERIVED_BY]
  if (exported === "assignment") return [EXPORT_ASSIGNMENT_DERIVED_BY]
  return [`${EXPORT_CLAUSE_DERIVED_BY_PREFIX}${exported.as}`]
}
