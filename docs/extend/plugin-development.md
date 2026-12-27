---
description: "Write an Aburi plugin, a language to parse, a framework to recognise or effects to detect, then register, test and publish it."
---

# Plugin development

A plugin teaches Aburi something it does not already know: a language to parse,
a framework whose decorators mean something, or a library whose calls have
effects. There are three kinds, and they plug into different stages of
[the pipeline](./architecture.md#the-pipeline).

| Kind | You implement | It produces |
|---|---|---|
| **Language** | `parseFile`, `extractSymbols`, `walkBody`, `normalizeAst` | Symbols, plus the rules and calls in their bodies |
| **Framework** | `classifySymbol` | A framework kind and boundary flags for a symbol |
| **Effects** | `classify` | An effect for a call: `db.write`, `network.rpc`, and so on |

Type signatures live in
[`@aburi/types`](https://github.com/aburi-dev/Aburi/blob/main/packages/types/src/plugins.ts);
the full contracts are in the [design docs](../design/overview.md).

::: tip Before writing one
A decorator-based framework often needs no code at all.
[`frameworkHints`](../guide/configuration.md#teach-it-your-in-house-framework) covers
it from config.
:::

## Manifest

Every plugin exports a `PluginManifest`, and Aburi validates it against
`schema/aburi.plugin.v1.json` when it loads the plugin: a field off its pattern, a
key the schema does not know or a missing `$schema` or `engines` stops the scan at
exit `3`, naming the path. The manifest is the *only* place a plugin
declares what vocabulary it owns. The runtime `VocabRegistry` reads that
declaration to enforce namespace ownership and reject cross-plugin collisions at
load time.

```ts
import { type FrameworkManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }

export const myFrameworkManifest: FrameworkManifest = {
  $schema: PLUGIN_SCHEMA_URL, // "https://aburi.dev/schema/aburi.plugin.v1.json"
  name: "framework-mytool",
  version: packageManifest.version,
  type: "framework",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [
      {
        id: "framework:mytool:widget",
        baseKind: "class",
        description: "MyTool widget class declared with @Widget().",
      },
    ],
    extKindPrefixes: ["framework:mytool"],
    derivedByPrefixes: ["framework:mytool"],
    frameworks: ["mytool"],
  },
}
```

Key rules:

- `version` is your package's release. The IR records it, and `aburi diff` of two
  IR files warns where the two sides loaded different versions, so take it from your
  `package.json` rather than writing it by hand.
- An extension kind is yours when `extKinds` lists it or it falls under one of
  `extKindPrefixes`. A listed id does not have to sit under your own prefix, but the
  registry refuses the plugin at startup, with exit `3`, where one starts with a root your
  plugin type may not own (a framework plugin's all start with `framework:`), or falls under
  a prefix another loaded plugin owns. Under your own prefix it can do neither.
- `derivedByPrefixes` claims the tag prefixes your plugin will emit in
  `derivedBy`. At least one entry the plugin returns for a Symbol must fall
  under one of these prefixes, so the entry says which plugin classified it: a
  scan refuses a classification with none as it refuses an undeclared `extKind`;
  shared vocabulary such as `route-path:<path>`, which the route plugins all
  write, may stand beside it.
- `frameworks` claims the framework ids your plugin provides (`mytool`), the
  values a component's `frameworks` in `aburi.json` holds. Two plugins claiming
  one id are refused at load time. `aburi init` does not read it: it detects
  the first-party frameworks alone.
- `frameworkDetection` (optional) names the npm dependencies that mean a package
  uses one of your `frameworks`, such as `{ dependency: "mytool", framework:
  "mytool" }`. Where `aburi.json` declares no `components`, detection then
  records `mytool` for every package that depends on it. A declared component,
  such as those `aburi init` writes, records only the `frameworks` it lists, so
  `mytool` has to be added there by hand. Once every framework you provide can be
  detected, a file whose record names other frameworks and none of yours is not
  handed to your plugin, as a NestJS API's files are kept from the React plugin.
  A framework neither you nor Aburi detects leaves your plugin reading every
  file. A dependency Aburi already maps to another framework, or another plugin
  maps first, is refused at load time, and so is one written with a version
  range, alias or subpath (`mytool@^1`, `npm:mytool`, `mytool/server`).
  When your framework is built on another, say so with `implies`:
  `{ dependency: "gatsby", framework: "gatsby", implies: ["react"] }`
  keeps the React plugin on for a package that records `gatsby` alone, as
  `nextjs` keeps it on. Without it, detecting `gatsby` takes the React plugin off
  such a package's files.
- `exitCalls` (optional) names functions a library exports that never return to
  their caller, such as `{ module: "next/navigation", exports: ["redirect"] }`.
  An `if` whose consequence calls one, through its import, is recorded as a
  guard, as a `throw` would make it. Two plugins may name the same function.

Two plugins declaring the same `extKind` id make the registry throw at register
time. We chose a loud failure over a silent takeover. `aburi scan` then exits `3`
and names the entry in `aburi.json` that loaded the refused plugin.

To see what the registry made of your manifest, list your plugin in `aburi.json`
and run `aburi vocab list`, or `aburi vocab who-owns framework:mytool:widget` for
one value: it names the plugin that owns it and whether by id or by prefix, as a
scan would resolve it, without scanning.

### What a file's extraction may depend on

A scan keeps what it extracted from each file and takes it again for a later scan
of the same file ([performance.md §12a](../design/performance.md)). An entry is
checked against the file, the config, every plugin's manifest and code, and what
the core handed the plugin from outside the file: the imports it resolved, the
barrels it read through, the declarations of another module. Whatever your
plugin gives for a file must depend on those alone. A plugin that reads other
files itself, through `workspaceRoot` or a process that loads the workspace, has
nothing an entry could check, so it declares that in its manifest:

```ts
capabilities: { readsWorkspace: true },
```

A scan that loads such a plugin keeps no cache, and says so at debug level.
Leave it out otherwise: it costs every scan that loads your plugin its cache.

A framework plugin that needs another file of the workspace to classify one,
such as the route table that says which modules are routes, names it in
`companionFiles` instead (see [Framework plugin](#framework-plugin)): the core
reads it, and an entry is checked against what it held, so the cache stays on.

## Language plugin

Parses a file, extracts Symbols, walks bodies to collect Rules + Calls, and
computes a normalised AST string for fingerprinting.

```ts
import { makeLanguageId } from "@aburi/core"
import {
  type BodyExtraction,
  type DropHint,
  type ExtractionContext,
  type LangManifest,
  type LanguagePlugin,
  type ParsedTree,
  type ParseResult,
  PLUGIN_SCHEMA_URL,
  type ShapeMember,
  type SourceFile,
  type SymbolCandidate,
  type WalkContext,
} from "@aburi/types"
import packageManifest from "../package.json" with { type: "json" }

export const myLangManifest: LangManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "lang-mylang",
  version: packageManifest.version,
  type: "lang",
  // The LanguageId you stamp on every Symbol id, and what lands in
  // IR.workspace.languages. It must match `^[a-z][a-z0-9]*$`, no other loaded
  // plugin may declare it, and an id opening with any other token ends the
  // run. The manifest name ("lang-mylang") is a plugin ref and cannot be used
  // here. `makeLanguageId` checks the grammar and brands the string.
  languageId: makeLanguageId("my"),
  // The exact grammar you parse with, as `<package>@<MAJOR.MINOR.PATCH>`. The
  // IR records it, and `aburi diff` over two stored IRs warns when it differs,
  // since every syntax fingerprint moves with the grammar. Leave it out and the
  // IR records "lang-mylang@0.1.0": your manifest's `version` stands for the
  // grammar, so bump it whenever the grammar changes.
  grammarRevision: "tree-sitter-mylang@0.21.0",
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [],
    extKindPrefixes: [],
    derivedByPrefixes: [],
    frameworks: [],
  },
}

class MyLangPlugin implements LanguagePlugin {
  readonly manifest = myLangManifest
  readonly fileExtensions = [".my"]
  readonly capabilities = { /* boolean matrix */ }

  async init() {}

  async parseFile(file: SourceFile): Promise<ParseResult> {
    // Return { tree, errors, imports }. `tree` is opaque to the pipeline.
  }

  extractSymbols(tree: ParsedTree, ctx: ExtractionContext): SymbolCandidate[] {
    // Return SymbolCandidate<Node>[]. Every id must start with `<language>:`.
  }

  walkBody(symbol: SymbolCandidate, ctx: WalkContext): BodyExtraction {
    return { rules: [], calls: [] }
  }

  normalizeAst(symbol: SymbolCandidate): string {
    // Canonical AST string. Whitespace / comment insensitive. Identifiers, literals,
    // operators, keywords and modifiers preserved (fingerprint.md §5.1).
    return ""
  }

  symbolDropHint(symbol: SymbolCandidate, ctx: ExtractionContext): DropHint | null {
    // Optional: language-specific drop candidates the shape-only core rules
    // cannot judge (e.g. `{}` empty body detection).
    return null
  }

  describeShape(symbol: SymbolCandidate, ctx: ExtractionContext): readonly ShapeMember[] | null {
    // Optional: the members of the Symbol's data shapes (an interface, a type
    // alias, a class of fields), so the diff can report a field made optional.
    return null
  }
}
```

Contracts to know:

- Every `SymbolCandidate.id` must begin with `<language>:` (the language prefix
  claimed by your manifest). The pipeline throws otherwise.
- `walkBody`'s `Rule` output is line-sorted by the pipeline before entering the
  IR, so you do not sort it yourself. Same for `calls`.
- **Mark a call whose leading name a local declares.** Set `localHead: true` on
  a call whose head a scope inside the module binds — a local, a nested
  function, a callback's parameter, a `catch` binding. The call resolver reads
  only the Symbol's own parameters by itself, so without the mark `save()` beside
  `const save = …` links to a `save` the module declares or imports, and the
  caller takes that function's effects. The
  [`localHead` contract](../design/lang-plugin.md#localhead) has the details.
- **Return the names a body hands to its calls as `passed`.** `save` in
  `xs.map(save)` runs as it does in `xs.map((x) => save(x))`, so the core makes
  it a call where it names a function the workspace declares. The
  [`passed` contract](../design/lang-plugin.md#passed) says which names to list.
- **Take comments out of rule strings yourself, and use the shared helper for the
  rest.** A rule's `condition`, `what` and `expr` hold no comments, one space for
  each run of whitespace, and at most 120 code points plus `...`. Only your plugin
  has the grammar that tells a comment from the code around it, so replace each
  one with a space before anything else sees the string. Nothing downstream can
  notice a comment left in: the Document still validates, and the only symptom is
  a `logic` fingerprint that moves when someone edits the comment. Do not
  re-implement the collapse and the cut: `normalizeRuleText` from `@aburi/core`
  does both to one string, counting code points as the schema's `maxLength` does,
  and `normalizeRuleStrings` does all three strings of a `Rule`. The scan applies
  them again at the plugin boundary, so a string they already produced passes
  unchanged. The [rule-string contract](../design/lang-plugin.md#rule-string-contract)
  has the reasoning.
- **Build each rule with `makeRule` from `@aburi/core`.** It takes the rule's
  type and a payload typed by it, so a `throw` without its `what` or a `switch`
  without its `condition` does not compile, and it writes `null` in every field
  the type does not take. Where the source writes nothing for the payload, as
  Python's bare `raise` or Rust's `unreachable!()` does, write `""`. A rule the
  schema refuses, `null` where it requires a string among them, withdraws the
  file with `rule-malformed`; `ruleViolation` says why it would.
- **Mark test code the language itself marks.** Set `testCode: true` on a
  candidate whose declaration is test code whatever file it is in, as a Rust
  `#[test]` function is. The report, the gate and the call graph then read it as
  they read a Symbol of a file the config's `testFiles` names. Leave tests a
  file's name tells to `testFiles`.
- **Say what a module exports through its imports.** An edge's `symbols` are the
  names it takes from its source. On a re-export, and on an import the module
  republishes in an export clause, also set `reexports` to each
  `{ imported, exported }` pair. The scan follows a decorator's name through a
  barrel by those entries alone, so an edge without them is never read as a
  re-export. Leave `origins` out: the scan sets it and drops one you return. To
  map bare specifiers such as path aliases to workspace files, implement
  `createImportResolver`.
- **Write a relative import as a path, and say how modules are laid out.** An
  edge whose `source` starts `./` or `../`, or is `.` or `..`, is a path the core
  probes with your `moduleLayout`, `{ extensions, directoryModule }`: Python's
  `from .models import x` is `./models`, probed as `models.py`, then
  `models/__init__.py`. Without one, the core probes TypeScript's extensions and
  `index`. Any other `source` is bare and mapped by your resolver alone; it is
  read as an npm package's name only where you keep that ECMAScript layout.
  `namespaceBinding` may be dotted, as `import a.b` binds `a.b` through `a`; an
  import that binds for one function alone sets `bindsIn` to that Symbol's
  qualified name; one that binds what loading the module gives as the program
  runs, as `const m = require("./m")` does, sets `loaded`; and a statement that names either a declaration or a submodule,
  as `from a import b` does, writes both edges on its line: `a` naming `b`, and
  `a.b` bound whole to `b`. The scan keeps the one that holds. The
  [`ImportEdge` contract](../design/lang-plugin.md#_4-2-sourcefile-parseresult)
  has the rules.
- `symbolDropHint` returns `{ reason, category: "B" | "C" }` or `null`. Any
  hint drops the Symbol: it stays in the IR with `dropped: true` and `reason` as
  its `dropReason`, its body is not walked, and it carries no rules, effects or
  calls. The core does not read `category`, so `"C"` drops exactly as `"B"`
  does; write `"B"`, and use the hint for genuine boilerplate.
- **Describe a data model by its members.** The scan asks `describeShape`
  about every Symbol, kept or dropped. Return one `{ name, text }` per member of
  each of its declarations that is an interface, a type alias or a class of
  fields, the merged ones included, and `null` where none is: an interface merged
  into a namespace that leads a kept Symbol is described as one standing alone is.
  `name` pairs a member with itself in the other revision (a property's name, or a
  mark such as `[]` for an index signature or `extends` for a supertype); `text` is
  the member as written, without comments or layout, which the report prints.
  The core normalizes and sorts them, and fingerprints them, so a member made
  optional is a type change. Anything but a list of string pairs or `null`
  withdraws the file with `shape-malformed`. A plugin without the method leaves
  every Symbol undescribed, and the diff sees no change to a dropped one. The
  [`ShapeMember` contract](../design/lang-plugin.md#_4-6a-shapemember) has the
  rules, and links the ones the TypeScript plugin follows.
- A syntax error is not a reason to give up: return the tree you built and add a
  `recoverable: true` error. The file is extracted as usual.
- Refuse a file by adding an error with `recoverable: false`, or by returning
  `tree: null`. The file is withdrawn and recorded as skipped, and the run still
  exits `0`. An unusable source file tells you about your repository, not about
  a failure.
- **Throw only when your plugin has a bug or cannot run with the options it was
  given ([Options](#options)).** A throw withdraws the file *and* exits the scan
  `3`.

::: details The exact contract for refusing and throwing
`recoverable: false` must be the literal `false`; omitting the key means
recoverable. A refused file gets no Symbols, is left out of `stats.parsedFiles`,
and appears in `ScanResult.skipped` under `reason: "parse-failed"` with your
message. Set both the flag and `tree: null` when you have no tree; set only the
flag when you have one but refuse it, such as a wrong-dialect source or a
generated blob.

Refusals leave the exit code at `0` until they take the whole workspace: a scan
that parsed no file at all exits `3`, so a dialect check with its comparison
backwards is caught rather than shipped as an empty IR.

A throw is recorded as `reason: "extraction-failed"` along with what you threw.
The exception is an error whose `code` names a fault in the plugin set rather
than in the file, such as `scan-plugin-misconfigured`, `invalid-language-id`, or
`vocab-undeclared`. Those are re-thrown and end the run immediately with exit
`3`, because they would otherwise repeat for every file and report the workspace
as broken instead of the plugin. The code decides, not the class: a refusal from
`ctx.registry.assertEffectDeclared` is the registry's error, and it ends the run
the same way.
:::

### Workspaces it detects

Aburi detects the npm family of workspaces itself: pnpm, npm, Yarn and Bun
workspaces, and nx projects. A language plugin adds its own language's, such as
Cargo or uv workspaces, so each of their members becomes a Component. Declare the
tool and the files at the workspace root that mean it is in use, and answer
`detectWorkspaces`:

```ts
// in the manifest's provides
workspaceDetectors: [
  // `frameworks` lists the ids a member can come back with, so a config may name them too.
  { tool: "cargo", markers: ["Cargo.toml"], frameworks: ["axum", "actix"] },
],

// in the plugin object
async detectWorkspaces(ctx) {
  // ctx.tools lists the declared tools whose markers the workspace root holds, or that search.
  const root = await readCargoToml(join(ctx.workspaceRoot, "Cargo.toml"))
  if (root.workspace === undefined) return []
  const members = await expandMembers(ctx.workspaceRoot, root.workspace.members)
  return [
    {
      tool: "cargo",
      manifest: "Cargo.toml",
      patterns: root.workspace.members,
      members: members.map((member) => ({
        root: member.dir, // from the workspace root: "crates/core"
        manifest: `${member.dir}/Cargo.toml`,
        name: member.package.name,
        publicApi: [`${member.dir}/src/lib.rs`],
      })),
    },
  ]
},
```

A project of your language may also sit below a root that holds none of its
files, such as a Go service beside an npm workspace. Add `search: true` to the
detector to be asked whatever the root holds, find the projects with
`findWorkspaceManifests` from `@aburi/core`, and leave `manifest` and `patterns`
out of the answer: no file declares the members, so the files at the root may
still be a project of their own. Hand the search the `respectGitignore` and the
`configIgnore` of the context, so that it finds no project in a directory the
scan does not read.

`detectWorkspaces` is asked before `init`, and `aburi init` asks it without
calling `init` at all, so read the files you need there and release what you open
before you return. Hand over what only your plugin can read: each member's
`name`, its `publicApi` (globs or Symbol ids from the workspace root) and the
`frameworks` its dependencies record. Aburi spells the roots, works out ids and
languages, and merges your members with its own and other plugins' at the same
directory. A tool Aburi detects itself, or another plugin declares, is refused at
load time, and an answer Aburi cannot use ends the scan with exit `3`, naming
your plugin. The [detector contract](../design/component-detect.md) has every
rule.

### A parser in another language

`init` and `cleanup` bracket each scan: every plugin's `init` is awaited before
the first file is read, and every `cleanup` runs after the last plugin call,
newest first, even when a fault ends the scan. An `init` that throws ends the
scan with exit `3`, naming your plugin, so it is the place to fail when a tool
you need is missing.

That is what lets a plugin use a parser or type checker written in Python, Go or
anything else. [`@aburi/plugin-process`](https://github.com/aburi-dev/Aburi/tree/main/packages/plugin-process)
runs it as one process per scan, or one per parser worker when the scan extracts on several, and
sends it JSON-RPC requests over stdio:

```ts
import { createPluginProcess, type PluginProcess } from "@aburi/plugin-process"

let parser: PluginProcess

// in the plugin object
async init(ctx) {
  parser = createPluginProcess({
    command: "python3",
    args: ["-m", "my_parser"],
    cwd: ctx.workspaceRoot,
    // Sent to every process it starts, the one replacing a parser that crashed included.
    onStart: (started) => started.request("initialize", { workspaceRoot: ctx.workspaceRoot }),
  })
  try {
    // Starts the process and runs onStart, so a parser that cannot run fails here.
    await parser.start()
  } catch (error) {
    // A plugin whose init fails is not cleaned up, so it ends what it started.
    await parser.close()
    throw error
  }
},
async cleanup() {
  await parser.close()
},
async parseFile(file) {
  const tree = (await parser.request("parse", file)) as MyTree
  return { tree, errors: tree.errors, imports: tree.imports }
},
```

The process reads one request per line from stdin and writes one answer per line
to stdout, `{"jsonrpc":"2.0","id":<id>,"result":<tree>}`, and exits when stdin
closes. The tree is yours: `extractSymbols`, `walkBody` and `normalizeAst` read
the JSON it answered with. A request that fails throws from `parseFile`, so that
one file is withdrawn. An error answer keeps the process; after a crash, or no
answer within `timeoutMs`, the next request starts a fresh one, and `onStart`
tells it what the first was told before the request reaches it. `onStart` sends
through the process it is given, since a request through `parser` waits for
`onStart` to finish. The
[plugin process contract](../design/plugin-process.md) has the protocol and every
way a request can fail.

A parser that loads the whole workspace, as the `initialize` above suggests,
answers for one file from what it read of others. Declare
[`capabilities.readsWorkspace`](#what-a-file-s-extraction-may-depend-on) then.

A workspace detector that asks the process starts one of its own for the
question, as `init` has not run yet, and closes it before it answers
([plugin process contract](../design/plugin-process.md), Workspace detection).

## Framework plugin

Classifies a `SymbolCandidate` into a framework-owned `extKind` and optionally
overrides decorator boundaries.

```ts
import { DEFAULT_EXPORT_NAME, splitAliasedImportName } from "@aburi/core"
import { assertImportBinding, assertImportEdgeSource } from "@aburi/plugin-registry/plugin-input"
import type {
  Confidence,
  FrameworkClassifyContext,
  FrameworkPlugin,
  ImportEdge,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"

type From = "mine" | "unknown" | "theirs"

// Frameworks of their own whose decorators share your names. Any other package may wrap yours.
const OTHER_FRAMEWORKS = ["othertool", "@other/"]

function isOtherFramework(specifier: string): boolean {
  return OTHER_FRAMEWORKS.some((entry) =>
    entry.endsWith("/") ? specifier.startsWith(entry) : specifier === entry || specifier.startsWith(`${entry}/`),
  )
}

/** Written identifier → the exported name it resolves to, and where its module is. */
function importedNames(imports: readonly ImportEdge[], filePath: string) {
  const origin = { plugin: "framework-mytool", filePath }
  const names = new Map<string, { imported: string; from: From }>()
  for (const edge of imports) {
    // Validate every edge before answering, or the throw depends on import order.
    assertImportEdgeSource(edge, origin)
    if (edge.symbols === "*") continue
    for (const raw of edge.symbols) {
      const binding = splitAliasedImportName(raw)
      assertImportBinding(binding, raw, edge, origin)
      // The scan keys a name it traced outside the workspace, through any barrels, to the package
      // it ends at. A name without a key may sit in a barrel it could not follow.
      const outside = edge.origins?.get(binding.imported)
      const from: From = (outside ?? edge.source).startsWith("@mytool/")
        ? "mine"
        : outside !== undefined && isOtherFramework(outside)
          ? "theirs"
          : "unknown"
      names.set(binding.local, { imported: binding.imported, from })
    }
  }
  return names
}

class MyFrameworkPlugin implements FrameworkPlugin {
  readonly manifest = myFrameworkManifest

  async init() {}

  classifySymbol(
    candidate: SymbolCandidate,
    ctx: FrameworkClassifyContext,
  ): SymbolClassification | null {
    const names = importedNames(ctx.imports, ctx.file.path)
    let confidence: Confidence = "high"
    const hit = candidate.decorators.find((d) => {
      // A qualified `@ui.Widget` is found under its name here; to check its provenance, resolve
      // the qualifier through `ImportEdge.namespaceBinding`, as framework-nestjs does.
      const origin = names.get(d.name)
      // No edge mentions it: nothing to resolve, so the written name stands.
      if (origin === undefined) return d.name === "Widget"
      // A default import arrives as `"default as Widget"`: `default` is in no vocabulary, so
      // the written name is the only evidence of which decorator it is.
      const exported = origin.imported === DEFAULT_EXPORT_NAME ? d.name : origin.imported
      // Same name, another framework's package: not yours.
      if (exported !== "Widget" || origin.from === "theirs") return false
      // Same name, a module that may re-export yours. Classify, but say you are less sure.
      confidence = origin.from === "mine" ? "high" : "medium"
      return true
    })
    // Return null to abstain; the next framework plugin gets a turn.
    if (hit === undefined) return null
    return {
      extKind: "framework:mytool:widget",
      derivedBy: "framework:mytool:widget",
      // Keyed on the decorator as the source wrote it: `name`, or `qualifier.name` for a
      // qualified one (`@ui.Widget`). Optional: flip boundary flag for specific decorators.
      decoratorBoundaries: { [hit.qualifier === undefined ? hit.name : `${hit.qualifier}.${hit.name}`]: true },
      // Omit the key for `high`: the pipeline reads an absent `confidence` as exactly that.
      ...(confidence === "high" ? {} : { confidence }),
    }
  }
}
```

`framework-nestjs` is the same shape with the duplicate-binding rule and the per-file
memo filled in; read [`packages/framework-nestjs/src/imports.ts`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-nestjs/src/imports.ts)
before shipping a plugin that matches names against a package's vocabulary.

Contracts:

- First non-null classification wins. Order matters, because the CLI walks
  frameworks in the order they appear in `aburi.json`.
- `derivedBy` may contain `;`-separated multi-signal reasons; the pipeline
  splits them into individual `derivedBy[]` entries.
- Build an entry that names something in the source from the names in the
  syntax tree, never from an expression node's `.text`: that text carries the
  line breaks, indentation and comments the code was written with, and a `;` in
  a comment splits the entry. `calleeName(call)` from `@aburi/core` returns
  `{ name, leaf }`, or `null` for a callee that is neither a name nor a member
  access; `name` is `<receiver>.<method>`, the receiver being the name the chain
  starts from, read through parentheses, `as`, `satisfies`, `!` and every call
  on the way — `app.get` for `app.get(…)`, `(app as Express).get(…)` and
  `app.route("/x").get(…)` alike. To read more of a chain than its name, take
  the nodes from the same walk: `walkReceiverChain(node)` returns `{ steps, root }`,
  every call, member access and index on the way down, outermost first, and the
  node the chain starts from; `chainCalls(call)` returns the calls the chain
  passes, the call itself first.
- A plugin for a framework that registers handlers by call can return
  `middleware`: what the Symbol runs before its handler, in the order the
  declaration writes it, named from the syntax tree by the same rule as
  `derivedBy`. The pipeline writes it to
  `Symbol.middleware`, which the logic fingerprint reads, so a removed
  authorization step is a logic change the report names. Hand the arguments
  that are middleware to `middlewareNames(nodes)` from `@aburi/core`, which
  names them as `framework-express` and `framework-trpc` do, a factory with
  the options it is handed, and leaves inline functions out: their bodies are
  already the Symbol's. Where the framework finds a handler by its name or its
  file, hand the declaration and the Symbol's name in it to
  `wrappingOfDeclared(declaration, name)`: its `names` are the calls the function
  goes through (`withAuth(…, { role: "admin" })`), its `calls` what those are
  handed by name, for the `calls` below.
- A plugin can also return `calls`: what the framework runs on the Symbol's
  behalf by reference, which its body does not call, such as the base procedure
  a tRPC procedure is built on. Each entry is a `FrameworkCall`, `{ target, line }`:
  `target` spelled as a call through the reference would be (`isAdmin`,
  `auth.required`), and `line` 1-based, `node.startPosition.row + 1` for the
  node the reference is written as. The pipeline appends them to `Symbol.calls`,
  after the body's calls on a line both share, and resolves them as it resolves
  the body's, so the callee's effects propagate to the Symbol. Hand the
  arguments the framework runs to `referenceCalls(nodes)` from `@aburi/core`,
  which spells each reference as `framework-express` and `framework-trpc` do
  and leaves out what is not a name: an inline function, a call, a spread. Where
  the reference is a member of a value the Symbol holds (`guard.Require` beside
  `guard := auth.New()`), add what the source says of the value, as a call's
  candidate does: `receiverType`, the type it is declared with, or
  `receiverCall`, the call it is the result of.
- A plugin for a framework that serves requests can return `routes`: each
  endpoint the Symbol serves, `{ kind: "endpoint", protocol, method, path }`,
  the HTTP path translated to `{name}` parameters and a last `{name...}`
  (`routePathsOfPattern` from `@aburi/core` translates the `:id`, `*name` and
  `{/:id}` syntax Express and NestJS share, an optional part giving one path
  with it and one without), led by `*/` where a prefix is set outside the file;
  `{ kind: "mount", protocol, path, name }`, serving whatever the Symbol `name`
  binds serves under `path`; and `{ kind: "scope", protocol, root? }`, saying
  the Symbol is a router or an app, served from the root with `root` and
  otherwise only where a mount reaches it. `on` names the router or app the file
  registers an endpoint or a mount on. A mount of a module loaded in place
  (`require("./users")`) names its specifier as `module`, and what is read off
  it as `name`, empty for the whole of it. An endpoint whose function is written
  elsewhere (`app.add_api_route("/users", users.show)`) names it as `handler`,
  and that function's Symbol lists the route; a `handler` or a mount's `name`
  takes `receiverType` or `receiverCall` as a call does. A router that leads its
  own routes with a path (`APIRouter(prefix="/users")`) says so as its scope's `prefix`,
  which follows each mount's path but one with `replacesPrefix`. Where the
  framework routes the methods of a class, inherited ones included, declare each
  method's endpoint with `member: true` and its own path, and `at`, the paths
  the class is served at, on a scope of the class: the core serves the method
  within every such class that has it, and with an empty `at` only where a mount
  reaches it. The core resolves `on`, `name` and `handler` where the Symbol is
  written, as it resolves the head of a call, composes the mounts, writes the
  routes to `Symbol.routes` and matches requests to them. An endpoint `on` a
  name no plugin declares a scope serves nothing. A path you cannot translate is
  no route rather than a wrong one, and a declaration outside the grammar is
  left out with a warning.
  [`endpoint-matching.md`](../design/endpoint-matching.md) has the contract.
- A plugin for a dependency-injection container can return what it hands a
  class, so a call through an injected member resolves to the class the
  container constructs rather than to every class its declared type allows:
  `injections` on a constructor, each parameter property's `member` and the
  `token` the container fills it by, and `providers` on the class that
  registers tokens, each `token` and what the container `provides` for it
  (`{ class }`, `{ token }`, or `null` for a value or a factory). A token is
  `{ name }`, as the file binds it, or `{ literal }`, a string compared by
  value. The core binds each name from the Symbol's file and joins the two
  across the workspace; the IR does not carry them. They are read off the
  classification that wins, so returning them on a constructor or a module
  wins that Symbol, and a plugin listed earlier that classifies it keeps
  yours from being read. A classification that only carries them can return
  `derivedBy: ""`: the pipeline drops an empty reason, so it adds no rationale
  to the Symbol. `framework-nestjs` reads them from `@Inject` and a `@Module`'s
  `providers`, as [the contract](../design/lang-plugin.md#_5-2-7-naming-what-a-container-injects)
  says.
- `asSyntaxNode` returns `null` for a node without a numeric `startPosition.row`,
  so a language plugin must hand over nodes that carry one, or every framework
  plugin that reads its nodes classifies nothing.
- Any `extKind` you emit must be listed in your manifest's `extKinds` or fall under one of
  its `extKindPrefixes`, and at least one `derivedBy` entry of each classification under its
  `derivedByPrefixes`.
- Match a decorator on the name it was **imported** under, not the one the source
  wrote, and read `ImportEdge.origins` for provenance before `ImportEdge.source`.
  Matching the written name alone loses `import { Widget as W }` and claims a
  `@Widget` that came from some other library. A default import's imported name
  is `default`, so match its written name instead. The scan follows a decorator's
  import through the workspace's barrels, relative or through a path alias, and
  records on `origins` the package outside the workspace that the name comes
  from, even when that is the edge's own specifier; a name with no key ended
  inside the workspace or where the scan could not follow it. Refuse a decorator
  only when `origins` names a package you know as another framework with
  decorators of the same names. For any other module you do not own, classify at
  `confidence: "medium"`: a package outside the workspace may re-export or wrap
  yours, and a barrel the scan could not follow, such as one that re-exports
  through `export *`, has no key at all. See the
  [language plugin spec](../design/lang-plugin.md#_5-2-2-matching-a-decorator-against-the-import-edges).
- `ctx.imports` is the live array the pipeline reports as the file's imports, not a copy.
  Read it, memoize on its identity if you like, and never mutate it.
- A `const` Symbol's `fullNode` is its whole declaration statement, which can
  declare several names (`export const PAGE_SIZE = 20, Row = memo(RowImpl)`), so
  read one name's initializer from its own declarator. Given the statement
  (`asSyntaxNode(symbol.fullNode)`) and the name's last segment
  (`lastQnameSegment(symbol.name)`), `declaratorValue` returns that initializer
  read through `as`, `satisfies`, `!`, parentheses and an assignment on the way
  (`const router = module.exports = Router()`). It returns `null` for a
  name with no initializer of its own (`declare const Ctx: Context<string>`,
  `let x`) and for one a destructuring pattern binds. A default export written
  as a call (`export default memo(function Row() { … })`,
  `export default defineConfig({ … })`) is a `const` named `<default>` whose
  `fullNode` is the `export_statement`; for it
  the same call returns the statement's value, read through the same wrappers.
  All three come from `@aburi/core`. Searching the whole statement for its first call finds one
  that may belong to another name.
- A plugin whose answer for a file depends on another file of the workspace,
  such as a route table, returns that file's workspace-relative POSIX path, with
  no `./` or empty segments, from an optional `companionFiles(ctx)`, asked once per file before any of its Symbols
  is classified, with the context `classifySymbol` gets less `companions`. The
  core reads each path once however many plugins name it and hands it on
  `ctx.companions`: `{ file, tree }`, `file` being its source and `tree` what
  the language that reads it gave from `parseFile`, or `null` where the scan
  discovered no file there that a language reads. `null` is no proof that the
  file is absent: one left out by `ignore` or the size limit reads the same.
  Memoize nothing read off a `tree` that is `null` because the parse threw: the
  next reader's parse may succeed. The core releases the tree
  after the file's last Symbol is classified, so keep nothing of it past that
  call but what you read from it, and memoize that on the `file` object, which
  is the same for every file a thread extracts. A cached extraction of the file
  is taken again only while each companion still holds what it held, or is
  still absent, so a companion costs the cache nothing; name only the files you
  read, since a change to any of them extracts the file again.
- To read past the Symbol's own declaration, `@aburi/core` gives `parentNode(node)` and
  `moduleRoot(node)` (the node a node is written in, and the module), `moduleExportNames(program)`
  (the names each top-level binding is exported under, by the `export` keyword or a clause) and
  `propertyKeyName(key)` (the property an object key makes, `"by-id"` and `["by-id"]` alike).
  `declaredFunction(node, name)` is the function a Symbol declares, however it is declared, and
  `statementCall(statement)` the call a statement of its body makes, through `await` and `void`.
  What you read of the whole module, read through `oncePerModule((ctx, program) => …)`, which hands
  `read` the module of the first node it is asked about and remembers the answer for the rest of the
  file's Symbols: `classifySymbol` runs for each one, so a module read every time costs the square
  of its length, and a file that runs past `parseTimeoutMs` leaves the IR. `oncePerFile(ctx => …)`
  does so for what needs no node, such as the text. Every Symbol gets the same answer, so change
  nothing in it. A node in it is good until the file's last Symbol is classified.
- `importBindsLocal(edge, name)` says whether a static import edge binds `name` in the file. It reads
  neither `edge.bindsIn`, which limits an import written in a function to that function's Symbol, nor
  `edge.typeOnlyLocals`, the names bound as a type alone: ask those yourself where a value is meant.
- An optional `symbolDropHint(symbol, ctx)` drops a Symbol the way a language
  plugin's does. Every framework plugin is asked, not only the one that
  classified the Symbol, and the Symbol already carries the winning
  classification. Leave a Symbol with a boundary decorator alone.

Decorator-free classification (name / shape / body signals) is also supported:
see [`packages/framework-react`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-react)
for a reference plugin that keys off PascalCase naming, `use[A-Z]` naming, JSX
return detection, and `createContext(...)` / `forwardRef(...)` / `memo(...)`
call-shape recognition, with no decorators involved. A role read off a name
alone is graded `medium` unless the file imports React (`ctx.imports`), so the
report badges a composable named `useCounter` in a file that imports Vue.

## Effects plugin

Classifies a `CallCandidate` into a core effect vocabulary
(`db.read` / `db.write` / `db.transaction` / `event.publish` / `network.http` /
`fs.read` / `fs.write` / …).

```ts
import { defineEffectsManifest } from "@aburi/plugin-registry/plugin-input"
import packageManifest from "../package.json" with { type: "json" }
import type {
  AccessCandidate,
  AccessClassification,
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
} from "@aburi/types"

// An effects manifest that declares no effect ids of its own and one derivedBy prefix. Write the
// manifest out in full, as for the other plugin types, to declare `x-` effects.
export const myEffectsManifest = defineEffectsManifest(
  "effects-mytool",
  "effects-plugin:mytool",
  packageManifest.version,
)

class MyEffectsPlugin implements EffectPlugin {
  readonly manifest = myEffectsManifest

  async init() {}

  classify(call: CallCandidate, ctx: ClassifyContext): EffectClassification | EffectDecline | null {
    // Keep it pure: no I/O, no state, no async. The per-call budget is 50ms
    // by default and stateful classifiers are the reason it exists.
    if (!looksLikeMyEffect(call, ctx)) return null
    // Recognised, but which effect is not in the call site: say so instead of guessing.
    if (call.target.endsWith(".raw")) return { declined: "effects-plugin:mytool:raw" }
    return {
      effectId: "network.http",
      confidence: "high",
      derivedBy: `effects-plugin:mytool:${call.target}`,
    }
  }

  // Optional: what a member of the platform is when it is read or assigned, not called.
  classifyAccess(access: AccessCandidate): AccessClassification | null {
    if (!access.target.startsWith("process.env.MYTOOL_")) return null
    return {
      effectId: access.access === "read" ? "env.read" : "env.write",
      confidence: "high",
      derivedBy: "effects-plugin:mytool:environment",
    }
  }

  // Optional: drop callees you know are pure-boilerplate (Category C).
  readonly dropCallees = ["mytool.helper.formatUrl"]

  // Optional: drop one call at a time, for a receiver no prefix names.
  dropsCall(call: CallCandidate, ctx: ClassifyContext): boolean {
    return isMyToolTracer(call, ctx)
  }
}
```

Contracts:

- First classification wins across the effects plugin list. `null` and a
  decline both pass the call to the next plugin.
- **Decline what you recognise but cannot classify.** Return
  `{ declined: "effects-plugin:<plugin>:<reason>" }` instead of `null` when the
  call is your library's but the effect is not in the call site: raw SQL that
  may read or write, or a verb your library spells two ways. If no later plugin
  classifies the call, it stays in `calls[]` and the scan records your reason in
  `stats.declinedCalls`, which `aburi explain` shows for the Symbol and
  `aburi diff` lists when the call is new. A `null` is
  indistinguishable from a call you never recognised. An empty or non-string
  reason fails the run, and so does an answer that carries both `effectId` and
  `declined`. [`effect-plugin.md` §4.5](../design/effect-plugin.md)
  has the contract.
- A client library's plugin can return `request` beside the effect: the
  method and the whole URL the call sends (`{ protocol: "http", method, url }`),
  `*` for each run of substitutions in a template and for a method the source
  leaves open, or the procedure family and path of an RPC
  (`{ protocol: "trpc", method, path }`). The core reads the path from the URL,
  records it on the effect, which the logic fingerprint reads, and joins the
  request to the Symbols whose routes serve it. A release that starts returning
  one, or returns another, moves `logic` once for every Symbol that sends such a
  request. [`endpoint-matching.md`](../design/endpoint-matching.md) §3.
- `classifyAccess` is asked of what a body reads and writes of the platform
  without calling it, `process.env.PORT`, which `classify` never sees. An access
  no plugin claims is left out of the IR. The logic fingerprint reads an effect's
  target and clauses and not its id, so answer a write with a clause where a read
  of the same member would have the same target.
  [`effect-plugin.md` §4.6](../design/effect-plugin.md) has the contract.
- An effect can carry `clauses`, the names of what the call asks for besides its
  target: the key paths of its options (`where.userId`), the methods chained on it
  (`where`), the keywords of a statement (`delete`), `*` for what the call does
  not spell. The logic fingerprint and the diff read them, so a query that loses a
  condition is a change of its effect. **Return names, never values**: a report is
  posted where the source may not be. `argumentClauses` of
  `@aburi/plugin-registry/clauses` reads an options object and
  `readStatementArgument` of `@aburi/plugin-registry/statements` raw SQL. A release
  that starts returning them, or returns others, moves `logic` once for every
  Symbol that makes such a call.
  [`effect-plugin.md` §4.4.1](../design/effect-plugin.md).
- The classifier is timed against a per-call budget (`classifyTimeoutMs`). A
  call over it keeps its answer and is listed in `stats.effectClassifyTimeouts`.
  Keep the classifier pure and synchronous so a slow classification is a bug,
  not a design decision.
- A throw from `classify` costs that call its classification, not the file,
  and so does an answer that is no object (`undefined` from a missing
  `return null`, a string, a list): the scan reads it as your `null`, asks the
  next plugin, warns once naming your plugin and the call, counts each one
  among the run's incidents and records it in the IR's
  `stats.effectClassifyFailures`. Return `null` or a decline for a call you
  cannot decide; a throw is for a bug. The exceptions end more: a guard's
  `PluginInputError` withdraws the file, and a fault in the plugin set, such
  as `scan-plugin-misconfigured` ([Options](#options)), `invalid-language-id`
  or `vocab-undeclared`, ends the run.
- **Two-signal layered gate is strongly recommended**: check for both an
  import-time signal (does the file import the target library at all?) AND a
  call-site signal (does the target's segment shape match?). See
  `packages/effects-prisma` for the reference pattern. A random `foo.findMany()`
  in a file that never imports `@prisma/client` should return `null`, and so
  should `prisma.foo.bar()` in a file that never uses Prisma's method vocabulary.
- **If your verbs are shared vocabulary, weigh the receiver too.** The import
  gate says the file uses your library, not that *this* call does — a file is
  free to hold an Express router beside its queries, and `delete` / `create` /
  `select` belong to `Map`, the DOM and every HTTP router as much as to an ORM.
  Reject the argument shapes your library's own signatures cannot produce at
  all, and let the receiver's name and the argument count set the tier: `high`
  when the receiver names a client binding and the call fits the signature,
  `medium` when it does not, rather than `high` for everything the shape
  matched. Keep the tier and the gate apart —  `argumentCount` is a syntactic
  count, so an unexpected arity should cost confidence rather than erase the
  effect. [`effect-plugin.md` §5.4](../design/effect-plugin.md) has the rule and
  the reasoning.
- **Use the shared input guards, do not re-implement them.**
  `@aburi/plugin-registry/plugin-input` exports `assertNonEmptySegments` (splits
  a `CallCandidate.target` and rejects an empty target or empty segment) and
  `hasMatchingImport` (matches a module specifier after checking every
  `ImportEdge.source`). Both enforce the language plugin's normalized-output
  contract from the [language plugin spec](../design/lang-plugin.md), and both
  take a `{ plugin, filePath }` record so the `PluginInputError` they throw
  names your plugin and the offending file. Its `code` says what was malformed
  (`unnormalized-callee`, `unnormalized-import-source`, …), and the scan keeps it
  on the withdrawn file's `extractionFailures` entry. The same module carries the readers for the receiver
  check — `identifierWords` / `identifierMentions` (a word split, so `feedback`
  does not read as `db`) and `hasLiteralFirstArgument`:

  ```ts
  import {
    assertNonEmptySegments,
    hasLiteralFirstArgument,
    hasMatchingImport,
    identifierMentions,
  } from "@aburi/plugin-registry/plugin-input"

  // Words that actually separate your client from everything else sharing the verbs.
  // `client` is not one: it matches `apiClient`, `httpClient`, `redisClient`, ...
  const MY_CLIENT_WORDS = new Set(["mytool", "gateway"])
  const MAX_ARGUMENTS = new Map([["send", 2]])

  classify(call, ctx) {
    const origin = { plugin: "effects-mytool", filePath: ctx.file.path }

    // Run the fail-fast BEFORE the import gate. The other order lets an upstream
    // normalization bug surface only in files that import your library and stay
    // silent everywhere else.
    const { segments, last } = assertNonEmptySegments(call.target, origin)
    if (!hasMatchingImport(ctx.file.imports, origin, (source) => source === "mytool")) return null

    if (segments.length < 2 || !MY_VERBS.has(last)) return null
    // A first argument your library's signatures could never take is not your call.
    if (hasLiteralFirstArgument(call)) return null

    // The receiver and the arity set the tier; neither gates the classification.
    const receiver = segments.at(-2)
    const named = receiver !== undefined && identifierMentions(receiver, MY_CLIENT_WORDS)
    const fits = call.argumentCount <= (MAX_ARGUMENTS.get(last) ?? 1)
    const confidence = named && fits && call.dynamicReceiver !== true ? "high" : "medium"

    return { effectId: "network.http", confidence, derivedBy: `effects-plugin:mytool:${last}` }
  }
  ```

  The same module packages the two steps the first-party effects plugins share.
  `matchesModuleOrSubpath(...roots)` returns the predicate `hasMatchingImport`
  takes, true for a root itself and for any subpath under it
  (`matchesModuleOrSubpath("mytool")` matches `mytool` and `mytool/client`).
  `receiverConfidence(clientSegment, call, maxArguments, namesClient)` is the
  tier above in one call: `medium` for a dynamic receiver or more than
  `maxArguments` arguments, `high` when `namesClient(clientSegment)` holds, and
  `medium` otherwise.

  For a receiver an import places rather than names, `packagePathOf(imports,
  written, origin)` reads a name the file writes back to the package export it
  reaches through the import of its leading name, a workspace barrel's
  re-exports followed, renamed or not: `{ source: "axios", path: ["default",
  "create"] }` for `axios.create` after `import axios from "axios"`, and
  `{ source: "sqlalchemy.orm", path: ["Session"] }` for `Session` after Python's
  `from sqlalchemy.orm import Session`. It reads the import that binds the most
  of a dotted name, as `importBindingOfPath(imports, segments, origin)` does, so
  `a.b.c` after `import a.b` is `c` read off `a.b`; `importBindingOf(imports,
  local, origin)` is the import binding one local name. Where a statement binds
  a name both as a declaration and as a submodule, both take the declaration,
  unless the scan settled the pair before handing you `imports`.
  `importedReceiverOf(imports, segments, origin)` reads what a name imported
  from a workspace module holds there (`ImportEdge.values`), and
  `packagePathOfReference` puts that in the shape `packagePathOf` gives. The
  scan sets `values` only where a loaded plugin sets `readsImportedValues: true`
  on its `EffectPlugin`, since reading them parses each module a receiver is
  imported from. `call.receiverTypeDeclaration` says what the workspace declares
  the name in `receiverType` as: a `class`, whose instances are the workspace's
  own whatever its module imports, another `type`, or a `value`, whose instances
  are of whatever class the variable holds; `receiverRootTypeDeclaration` says
  it of `receiverRootType`. A call of a method a workspace class declares is not
  put to an effects plugin at all, unless it sets `readsWorkspaceMethods: true`;
  each then carries `call.workspaceMethod`, and is yours only where your
  `pluginOptions` name the method. A call of what the workspace declares by the
  path it writes, `billing.charge()` beside `import * as billing from
  "./billing"`, carries `call.workspaceMember`: do not place it by its
  receiver's name. For a request's arguments, `spelledArgument(call, index)` and
  `spelledMember(call, index, name)` spell an argument, or a member of an object
  literal argument, as the source writes it, each run of a template's
  substitutions one `UNSPELLED` (`*`), cut by `capSpelling` to 120 code points.
  `@aburi/plugin-registry/requests` reads an option of a request
  (`requestOption`), the base an instance was made with (`instanceBase`), and
  the URL the two make (`underBase`).
  A plugin whose shapes overlap an ORM's reads that ORM's vocabulary from the
  same module rather than copying it, so the two cannot drift apart:
  `namesPrismaClient` for Prisma's client names, and for TypeORM
  `declaredByTypeorm` (a receiver its classes declare), `namedForTypeorm` (one
  that goes by a name `effects-typeorm` places) and `typeormRoleNamed`.

  Import the dedicated `/plugin-input` subpath rather than the package root,
  which would pull the manifest validator and its schema compilation into your
  classifier's startup path.
- **Drop a library's calls with `dropsCall`, not a prefix.** A logger or a
  tracer is called through whatever name it was given (`log`, `this.logger`,
  `span`), so `dropCallees` drops only the spelling you list, wherever it
  appears. `dropsCall(call, ctx)` is asked of each call `config.keep` does not
  keep, before any plugin classifies it, and `true` takes it out of `effects[]`
  and `calls[]`. It is held to `classify`'s rules: pure, synchronous and
  timed. A Promise fails the run, and a throw or an answer that is not a
  boolean reads as `false`.
  `isLibraryCall(call, imports, origin, model)` from
  `@aburi/plugin-registry/library-calls` answers it from a model of your
  library: its modules, the roles its objects play, what each member gives
  back, and the names a receiver goes by. `packages/effects-otel` is the
  reference. [`effect-plugin.md` §7](../design/effect-plugin.md) has the
  contract.
- **Classify a library's calls from the same model.** `libraryReceiverOf` gives
  the object a call is made on, by its role, and says whether only its name
  tells it (`byName`, a `medium`); `libraryCalleeOf` does it for an object that
  is itself called; `receiverMaker` gives the call that made the receiver, for
  what that one was handed. `packages/effects-mongodb` is the reference, and
  `packages/effects-sql` reads statements this way too. A library with more
  members than a table can list says the rest with `unlisted`, as
  `packages/effects-stripe` does for the resources of an API. One whose users
  declare classes on it, `class User extends Model`, says with `instances` which
  role a class's instances play, as `packages/effects-sequelize` does. For a
  library whose chain of calls builds one statement, `call.chainedCalls` and
  `call.chainedArgs` give the rest of the chain at its first call, as
  `packages/effects-knex` reads them.

## Registering with the CLI

Once your manifest and plugin object are ready, the CLI's plugin-loader
discovers them by package name from `aburi.json`:

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.config.v1.json",
  "languages": ["lang-typescript"],
  "frameworks": ["framework-mytool"],
  "effects": ["effects-mytool"]
}
```

Each entry resolves to one specifier. There is no fallback chain:

| Written | Resolves to |
|---|---|
| `framework-mytool` | `@aburi/framework-mytool` |
| `@myorg/mypkg` | `@myorg/mypkg`, verbatim |
| `./plugins/mytool.mjs` | That path, relative to the workspace root |
| `/opt/plugins/mytool.mjs` on POSIX | That file |
| `C:/plugins/mytool.mjs` on Windows | That file |
| A Windows path without a drive (`/opt/…`), or a drive letter on POSIX | A config error (exit 2), before any plugin is loaded |
| A bare name of lowercase letters and digits only (`mytool`, `ts`) | A config error (exit 2), before any plugin is loaded |

No bucket prefix is inferred, and a bare name shaped like a language or framework id is
refused rather than resolved: `frameworks: ["mytool"]` stops the run instead of looking for
`@aburi/mytool` or `@aburi/framework-mytool`. Publish under a scope and write the full
package name.

The list a plugin appears in must match its manifest `type`, or the loader fails
the run.

Your module must export the plugin object as a default export, a `plugin` export, or
any top-level export whose value has a `manifest` field. The first whose manifest
declares a `name` and a `type` wins, and the first of any where none does. A
top-level `manifest` export on its own is not a plugin and is not read.

## Options

Users configure your plugin under `pluginOptions`, keyed by your manifest
`name`:

```jsonc
{
  "effects": ["@myorg/aburi-effects"],
  "pluginOptions": {
    "effects-myorg": { "queues": ["billing", "mail"] }
  }
}
```

Aburi does not look inside the value: the config schema accepts any JSON value
there. The whole config is on the `ctx` of each per-file hook (`extractSymbols`,
`walkBody` and `symbolDropHint` of a language plugin, `classifySymbol` and
`symbolDropHint` of a framework plugin, `classify` of an effects plugin), so
read your key as `ctx.config.pluginOptions?.["effects-myorg"]`, check its shape
before you rely on it, and document the options in your README. A value you
cannot use is a fault in the plugin set rather than in a file: throw an error
whose `code` is `scan-plugin-misconfigured`, and the run ends with exit `3`
instead of recording the same failure against every file.

## Testing

- Unit-test your plugin in isolation. See
  [`packages/framework-nestjs/test`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-nestjs/test)
  and
  [`packages/framework-react/test`](https://github.com/aburi-dev/Aburi/tree/main/packages/framework-react/test)
  for the pattern (fake `ExtractionContext`, hand-authored `SymbolCandidate`s;
  the React tests also drive the real `@aburi/lang-typescript` parser for
  JSX-body walkers).
- Snapshot-verify the manifest against `schema/aburi.plugin.v1.json`, reusing
  the schema validation helpers in `@aburi/plugin-registry`.
- Add an integration pass in the plugin's own `test/`: write a small source
  tree with `useScratchWorkspace` from `@aburi/test-support` and scan it for
  real with `scanWith` from `@aburi/test-harness`, the TypeScript plugin in the
  lineup beside yours.

## Publishing

- Namespace under `@aburi/*` if first-party. A third-party plugin publishes
  under a scope of its own (`@myorg/aburi-effects-foo`) and is named in
  `aburi.json` by that full name. An unscoped package cannot be named by package
  name alone: a bare name resolves under `@aburi/` (`aburi-effects-foo` is
  `@aburi/aburi-effects-foo`), so it is reached by a package subpath
  (`aburi-effects-foo/plugin`, where its `exports` allow it), which is used as
  written, or by a path such as `./node_modules/aburi-effects-foo/dist/index.mjs`.
- Follow the workspace tsdown / tsconfig config so the plugin ships ESM
  (`.mjs` + `.d.mts`).
- Export the plugin object itself, by default or under any name: the loader
  takes the first export whose `manifest` declares a `name` and a `type`, and a
  bare `manifest` export carries none.
