import {
  type Call,
  type Component,
  type ComponentId,
  type Decorator,
  type Dependency,
  type DependencyEndpoint,
  type Effect,
  type EffectId,
  type EndpointRequest,
  type Fingerprint,
  type IR,
  IR_SCHEMA_URL,
  type Symbol as IRSymbol,
  type LanguageId,
  type PublicModule,
  type PublicName,
  type RelativePath,
  type Route,
  type Rule,
  type ShapeMember,
  type Signature,
  type SliceId,
  type SourceRange,
  type SymbolId,
} from "@aburi/types"

export function symbolId(raw: string): SymbolId {
  return raw as SymbolId
}

/** Component-id counterpart of `symbolId`, same rationale. */
export function componentId(raw: string): ComponentId {
  return raw as ComponentId
}

/** Slice-id counterpart of `symbolId`, same rationale. */
export function sliceId(raw: string): SliceId {
  return raw as SliceId
}

/** Language-id counterpart of `symbolId`; production code goes through `makeLanguageId`. */
export function languageId(raw: string): LanguageId {
  return raw as LanguageId
}

/** Path counterpart of `symbolId`; production code goes through `toDocumentPath`. */
export function relativePath(raw: string): RelativePath {
  return raw as RelativePath
}

/** A range whose `file` is a literal; the builder that takes it brands it. */
export type WithLiteralFile<R extends { file: RelativePath }> = Omit<R, "file"> & { file: string }

export type SourceRangeOverride = WithLiteralFile<SourceRange>

/** Dependency endpoints hold either id kind and are told apart by shape. */
export function endpoint(raw: string): DependencyEndpoint {
  return raw as DependencyEndpoint
}

/** A route an HTTP framework serves, as a Symbol's `routes` lists it. */
export function httpRoute(method: string, path: string): Route {
  return { protocol: "http", method, path }
}

export function makeSymbol(
  overrides: Omit<Partial<IRSymbol>, "id" | "component" | "source"> & {
    id: string
    name: string
    component?: string | null
    source?: SourceRangeOverride
  },
): IRSymbol {
  return {
    id: symbolId(overrides.id),
    kind: overrides.kind ?? "function",
    extKind: overrides.extKind ?? null,
    name: overrides.name,
    language: overrides.language ?? languageId("ts"),
    component:
      overrides.component === undefined || overrides.component === null
        ? null
        : componentId(overrides.component),
    visibility: overrides.visibility ?? "public",
    decorators: overrides.decorators ?? [],
    signature: overrides.signature ?? null,
    rules: overrides.rules ?? [],
    effects: overrides.effects ?? [],
    calls: overrides.calls ?? [],
    ...(overrides.middleware === undefined ? {} : { middleware: overrides.middleware }),
    ...(overrides.routes === undefined ? {} : { routes: overrides.routes }),
    ...(overrides.unplacedRoutes === undefined ? {} : { unplacedRoutes: overrides.unplacedRoutes }),
    source:
      overrides.source === undefined
        ? {
            file: relativePath(filePartOf(overrides.id)),
            startLine: 1,
            endLine: 10,
            startColumn: null,
            endColumn: null,
          }
        : { ...overrides.source, file: relativePath(overrides.source.file) },
    fingerprint: overrides.fingerprint ?? fp("aaa"),
    confidence: overrides.confidence ?? "high",
    derivedBy: overrides.derivedBy ?? [],
    dropped: overrides.dropped ?? false,
    dropReason: overrides.dropReason ?? null,
    ...(overrides.shape === undefined ? {} : { shape: overrides.shape }),
    ...(overrides.fields === undefined ? {} : { fields: overrides.fields }),
    ...(overrides.inTestFile === undefined ? {} : { inTestFile: overrides.inTestFile }),
    ...(overrides.testCode === undefined ? {} : { testCode: overrides.testCode }),
    ...(overrides.inGeneratedFile === undefined
      ? {}
      : { inGeneratedFile: overrides.inGeneratedFile }),
  }
}

/** A Symbol named `name`, declared in `file` from `startLine`. */
export function symbolAt(
  file: string,
  name: string,
  startLine: number,
  overrides: Omit<Partial<IRSymbol>, "id" | "name" | "component" | "source"> = {},
): IRSymbol {
  const symbol = makeSymbol({ ...overrides, id: `ts:${file}#${name}`, name })
  return { ...symbol, source: { ...symbol.source, startLine } }
}

/** `caller` calling each callee, resolved to it, on the line given beside it. */
export function withCallsTo(
  caller: IRSymbol,
  ...callees: ReadonlyArray<readonly [IRSymbol, number]>
): IRSymbol {
  return {
    ...caller,
    calls: callees.map(([callee, line]) =>
      call({ target: callee.name, line, resolved: callee.id }),
    ),
  }
}

/** A `fetch` on `line` sending an HTTP request, `POST /api/invoices/*` where `request` says no other. */
export function httpRequestEffect(line: number, request: Partial<EndpointRequest> = {}): Effect {
  return effect({
    id: "network.http",
    target: "fetch",
    plugin: "effects-fetch",
    line,
    request: { protocol: "http", method: "POST", path: "/api/invoices/*", ...request },
  })
}

/** `sender` sending an HTTP request, on the line given beside each server, that the server serves. */
export function withRequestsTo(
  sender: IRSymbol,
  ...servers: ReadonlyArray<readonly [IRSymbol, number]>
): IRSymbol {
  return {
    ...sender,
    effects: servers.map(([server, line]) =>
      httpRequestEffect(line, { method: "GET", path: "/", servedBy: [server.id] }),
    ),
  }
}

export function fp(seed: string): Fingerprint {
  const pad = (s: string) => s.padStart(12, "0").slice(0, 12)
  return {
    api: pad(`api-${seed}`),
    logic: pad(`log-${seed}`),
    syntax: pad(`syn-${seed}`),
  }
}

export function zeroFp(): Fingerprint {
  return { api: "000000000000", logic: "000000000000", syntax: "000000000000" }
}

/**
 * `symbol` described by `members`, or by none for `undefined`, with `fingerprint.shape` taken by
 * `hash`. The default is a stand-in equal exactly where the members are, in any order; a Document
 * the integrity check reads needs the core's `shapeFingerprint` instead.
 */
export function withShape(
  symbol: IRSymbol,
  members: readonly ShapeMember[] | undefined,
  hash: (members: readonly ShapeMember[]) => string = standInShapeHash,
): IRSymbol {
  const { shape: _members, ...rest } = symbol
  const { api, logic, syntax } = symbol.fingerprint
  if (members === undefined) return { ...rest, fingerprint: { api, logic, syntax } }
  return { ...rest, shape: [...members], fingerprint: { api, logic, syntax, shape: hash(members) } }
}

// FNV-1a over the members in sorted order, widened to the twelve hex digits a fingerprint has.
function standInShapeHash(members: readonly ShapeMember[]): string {
  const written = members.map(({ name, text }) => JSON.stringify([name, text])).sort()
  let hash = 0x811c9dc5
  for (const char of written.join("\n")) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(12, "0")
}

export function sig(overrides: Partial<Signature> = {}): Signature {
  return {
    inputs: overrides.inputs ?? [],
    outputs: overrides.outputs ?? ["void"],
    throws: overrides.throws ?? [],
    async: overrides.async ?? false,
    generator: overrides.generator ?? false,
    ...(overrides.receiver === undefined ? {} : { receiver: overrides.receiver }),
    typeParameters: overrides.typeParameters ?? [],
    ...(overrides.positionalTypes === undefined
      ? {}
      : { positionalTypes: overrides.positionalTypes }),
    ...(overrides.overloads === undefined ? {} : { overloads: overrides.overloads }),
  }
}

export function rule(overrides: Partial<Rule> & { type: Rule["type"] }): Rule {
  return {
    type: overrides.type,
    line: overrides.line ?? 1,
    condition: overrides.condition ?? null,
    what: overrides.what ?? null,
    expr: overrides.expr ?? null,
    loopKind: overrides.loopKind ?? null,
    ...(overrides.given === undefined ? {} : { given: overrides.given }),
  }
}

export function guardedBody(condition: string): Rule[] {
  return [rule({ type: "guard", condition })]
}

/** `raw` carries no leading `@`, as the IR spells it; the Markdown projection adds one. */
export function decorator(overrides: Partial<Decorator> & { name: string }): Decorator {
  return {
    name: overrides.name,
    ...(overrides.qualifier === undefined ? {} : { qualifier: overrides.qualifier }),
    // `raw` is the whole written form, receiver included.
    raw:
      overrides.raw ??
      `${overrides.qualifier === undefined ? "" : `${overrides.qualifier}.`}${overrides.name}()`,
    arguments: overrides.arguments ?? [],
    boundary: overrides.boundary ?? false,
    line: overrides.line ?? 1,
  }
}

export function effect(
  overrides: Omit<Partial<Effect>, "derivedFrom"> & {
    id: EffectId
    target: string
    plugin: string
    derivedFrom?: string[]
  },
): Effect {
  if (overrides.propagated === true && overrides.line !== undefined) {
    throw new Error("propagated effect fixtures must omit line")
  }
  const base: Effect = {
    id: overrides.id,
    target: overrides.target,
    plugin: overrides.plugin,
    confidence: overrides.confidence ?? "high",
    derivedBy: overrides.derivedBy ?? "convention:test",
  }
  if (overrides.propagated !== true) base.line = overrides.line ?? 1
  if (overrides.propagated !== undefined) base.propagated = overrides.propagated
  if (overrides.derivedFrom !== undefined) base.derivedFrom = overrides.derivedFrom.map(symbolId)
  if (overrides.request !== undefined) base.request = overrides.request
  if (overrides.clauses !== undefined) base.clauses = overrides.clauses
  return base
}

export function call(
  overrides: Omit<Partial<Call>, "resolved"> & { target: string; resolved?: string | null },
): Call {
  return {
    target: overrides.target,
    line: overrides.line ?? 1,
    resolved:
      overrides.resolved === undefined || overrides.resolved === null
        ? null
        : symbolId(overrides.resolved),
    ...(overrides.passed === undefined ? {} : { passed: overrides.passed }),
  }
}

export type ComponentOverrides = Omit<Partial<Component>, "id" | "roots"> & {
  id: string
  name: string
  roots?: readonly string[]
}

export function component(overrides: ComponentOverrides): Component {
  return {
    id: componentId(overrides.id),
    name: overrides.name,
    roots: (overrides.roots ?? [`apps/${overrides.id}`]).map(relativePath),
    ...(overrides.publicApi === undefined ? {} : { publicApi: overrides.publicApi }),
    ...(overrides.publicModules === undefined ? {} : { publicModules: overrides.publicModules }),
    languages: overrides.languages ?? [languageId("ts")],
    ...(overrides.frameworks === undefined ? {} : { frameworks: overrides.frameworks }),
    description: overrides.description ?? null,
  }
}

export type PublicNameOverrides = Omit<PublicName, "symbols" | "file"> & {
  symbols?: readonly string[]
  file?: string
}

/** A module a Component publishes, in the order given; a bare name leads nowhere the scan can say. */
export function publicModule(
  file: string,
  ...names: readonly (string | PublicNameOverrides)[]
): PublicModule {
  return { file: relativePath(file), names: names.map(publicName) }
}

export function publicName(written: string | PublicNameOverrides): PublicName {
  if (typeof written === "string") return { name: written }
  const { symbols, file, ...rest } = written
  return {
    ...rest,
    ...(symbols === undefined ? {} : { symbols: symbols.map(symbolId) }),
    ...(file === undefined ? {} : { file: relativePath(file) }),
  }
}

export function dependency(
  overrides: Omit<Partial<Dependency>, "from" | "to"> & { from: string; to: string },
): Dependency {
  return {
    from: endpoint(overrides.from),
    to: endpoint(overrides.to),
    via: overrides.via ?? "import",
    direction: overrides.direction ?? "outbound",
    effect: overrides.effect ?? null,
  }
}

/** A call from one Symbol to another. */
export function callDependency(from: IRSymbol, to: IRSymbol): Dependency {
  return dependency({ from: from.id, to: to.id, via: "call" })
}

export function makeIR(overrides: Partial<IR> & { symbols?: IRSymbol[] } = {}): IR {
  return {
    $schema: overrides.$schema ?? IR_SCHEMA_URL,
    generator: overrides.generator ?? { name: "aburi", version: "0.0.0", plugins: [] },
    workspace: overrides.workspace ?? { root: ".", managers: [], languages: [languageId("ts")] },
    components: overrides.components ?? [],
    symbols: overrides.symbols ?? [],
    dependencies: overrides.dependencies ?? [],
    stats: overrides.stats ?? {
      totalFiles: 0,
      parsedFiles: 0,
      keptSymbols: overrides.symbols?.filter((s) => !s.dropped).length ?? 0,
      droppedSymbols: overrides.symbols?.filter((s) => s.dropped).length ?? 0,
      effectPropagation: {
        sccCount: 0,
        maxSccSize: 0,
        propagatedEffectCount: 0,
        symbolsWithPropagatedEffects: 0,
      },
    },
  }
}

function filePartOf(raw: string): string {
  const colon = raw.indexOf(":")
  const hash = raw.indexOf("#")
  if (colon < 0 || hash < 0) return "src/index.ts"
  return raw.slice(colon + 1, hash)
}
