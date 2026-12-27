# Extension Vocabulary Registry

While Aburi's core schema has a vocabulary fixed by strict enums, language/framework/effect plugins have an extensible "loose" vocabulary. This document defines the registration mechanism for that extension vocabulary.

See: [`ir-schema.md`](./ir-schema.md) §5.2 / §9.2 / §16
Plugin manifest: [`aburi.plugin.v1.json`](https://github.com/aburi-dev/Aburi/blob/main/schema/aburi.plugin.v1.json)

---

## 1. Purpose

Reasons for organizing the extension vocabulary:

- **Discoverability**: make it possible to query what is registered in a given Aburi installation (CLI / diff renderer / IR consumers)
- **Validation**: verify at runtime that the extKind / effect.id values a plugin generates stay within what its manifest declared
- **Documentation**: hold, in machine-readable form, what each extension value "means"
- **Conflict detection**: stop with an error when two or more plugins declare the same identifier

Schema-level validation ([`aburi.ir.v1.json`](https://github.com/aburi-dev/Aburi/blob/main/schema/aburi.ir.v1.json)) only guarantees pattern matching. Deciding semantically whether "this value may be used in this project" is the responsibility of this registry.

## 2. Extension targets (4 kinds)

| Target | Location in the IR | Format |
|---|---|---|
| `extKind` | `Symbol.extKind` | `<ns>(:<segment>)+` |
| Effect id (extension) | `Symbol.effects[].id` | `x-<ns>:<action>` |
| `derivedBy` strings | `Symbol.derivedBy[]` | free-form (convention: `<ns>:<reason>`) |
| Framework ids | `Component.frameworks[]` | `[a-z][a-z0-9-]*` |

The vocabulary is declared via the manifest described in §3 of this document.

## 3. Plugin manifest

Each plugin has exactly **one manifest**, in which it declares its name, its type, and all vocab it provides.

### 3.1 Format

The manifest is the `manifest` property of the plugin object the module exports: its default export, a `plugin` export, or the first top-level export carrying a `manifest`, in that order. Neither `package.json` nor a standalone file is read for it.

```jsonc
// type=effects plugin (effects only, e.g. an in-house billing SDK's calls)
{
  "$schema": "https://aburi.dev/schema/aburi.plugin.v1.json",
  "name": "effects-acme",
  "version": "1.0.0",
  "type": "effects",
  "xPrefix": "acme",                            // owns x-acme:* (§5.2)
  "engines": { "aburi": "^1.0.0" },
  "provides": {
    "effects": [                                // individual enumeration
      { "id": "x-acme:invoice.issue", "description": "..." }
    ],
    "effectPrefixes": [],                        // wildcard ownership (§3.3)
    "extKinds": [],                              // type=effects may not declare extKinds
    "extKindPrefixes": [],
    "derivedByPrefixes": ["effects-plugin:acme"],
    "frameworks": []                             // type=effects may not declare frameworks
  }
}

// type=framework plugin (boundary recognition, extKind assignment)
{
  "$schema": "https://aburi.dev/schema/aburi.plugin.v1.json",
  "name": "framework-nestjs",
  "version": "1.0.0",
  "type": "framework",
  "engines": { "aburi": "^1.0.0" },
  "provides": {
    "effects": [],                               // type=framework may not declare effects
    "effectPrefixes": [],
    "extKinds": [
      { "id": "framework:nestjs:controller", "baseKind": "class", "description": "..." }
    ],
    "extKindPrefixes": ["framework:nestjs"],
    "derivedByPrefixes": ["framework:nestjs"],
    "frameworks": ["nestjs"]
  }
}
```

A library that needs both roles ships two plugins. NestJS's are `@aburi/framework-nestjs`, which reads its boundaries, and `@aburi/effects-nest`, which classifies its event publishing into the core `event.publish` and so declares no effect id of its own; lifecycle hooks are the framework plugin's ([`effect-plugin.md`](./effect-plugin.md) §9.2).

A `type: lang` manifest also declares `languageId`, the `<language>` token every Symbol id the plugin mints opens with (`"languageId": "ts"`, [`multi-language-id.md`](./multi-language-id.md) Rule L-1). The schema makes it optional, so that a lang manifest written before the field stays a valid v1 document (§9.5), and the registry requires it of every lang manifest. It belongs to one type: an effects or framework manifest that declares one is refused. `xPrefix` is not held to the same rule the other way: only an effects manifest's is read, and the registry ignores one on any other type rather than refusing it.

A `type: lang` manifest may declare `grammarRevision`, the exact grammar the plugin parses with, as `<grammar-package>@<MAJOR.MINOR.PATCH>` (`"grammarRevision": "tree-sitter-typescript@0.23.2"`). The scan records it in the IR, so that two IRs say whether their syntax fingerprints were computed over one grammar ([`fingerprint.md`](./fingerprint.md) §5.6). It is optional, and stays so: a lang plugin that declares none is recorded as `<name>@<version>` without build metadata, its manifest's `version` standing for its grammar. That holds only while the manifest's `version` changes with every grammar change: the recorded version is the manifest's own, not `package.json`'s, and two builds of one release (`1.4.0+a`, `1.4.0+b`) record one revision. `scan` refuses a plugin whose fallback would be off the form (a version suffix such as `1.0.0-rc~1`), with `scan-plugin-misconfigured`. Like `languageId` it belongs to `type: lang`, and the registry refuses it on any other type and in any other form.

### 3.2 Individual enumeration vs prefix ownership

There are two styles of vocab declaration:

| Style | Form | Use |
|---|---|---|
| Individual enumeration | `effects: [{id, description}]` | Values are finite and stable, with high documentation value (published plugins) |
| Prefix ownership | `effectPrefixes: ["x-acme"]` | Values change frequently / are numerous / plugin under iterative development |

Both may be combined. With `effects: [{id: "x-acme:explicit"}]` + `effectPrefixes: ["x-acme"]`, the plugin owns all of `x-acme:*`, and `x-acme:explicit` additionally resolves to its individual description.

### 3.3 Prefix format

- Elements of `effectPrefixes[]` match `^x-[a-z][a-z0-9-]*$` (no trailing `:`; a following `:<action>` is implied)
- Elements of `extKindPrefixes[]` match `^[a-z][a-z0-9-]*(:[a-z][a-z0-9-]*)+$` (**at least 2 segments required**, i.e. `<ns>:<sub-ns>` or deeper)

The 2-segment minimum on `extKindPrefixes` is deliberate. Allowing single-segment ownership such as bare `framework` would let multiple framework plugins fight over the same top-level namespace, breaking the registry's prefix exclusivity. `register` refuses a whole root, as a prefix or as an `extKinds[].id`, and names the form to write (`framework:<name>`). Including the plugin name, as in `<ns>:<plugin-id>`, lets `framework:nestjs` and `framework:fastify` coexist.

A prefix means "one or more namespace segments owned by this plugin". A plugin declaring `extKindPrefixes: ["framework:acme"]` may freely emit `framework:acme:controller` / `framework:acme:job` etc. at runtime.

### 3.4 Identifier conventions

| Field | Format |
|---|---|
| `name` | `^[a-z][a-z0-9-]*$` |
| `version` | semver |
| `type` | `lang` / `effects` / `framework` |
| `provides.effects[].id` | `^x-[a-z][a-z0-9-]*:[a-z][a-z0-9.-]+$` |
| `provides.effectPrefixes[]` | `^x-[a-z][a-z0-9-]*$` |
| `provides.extKinds[].id` | `^[a-z][a-z0-9-]*(:[a-z][a-z0-9.-]*)+$` |
| `provides.extKindPrefixes[]` | `^[a-z][a-z0-9-]*(:[a-z][a-z0-9-]*)+$` |
| `provides.extKinds[].baseKind` | IR `SymbolKind` enum |
| `provides.derivedByPrefixes[]` | `^[a-z][a-z0-9-]*(:[a-z][a-z0-9-]*)*$` |
| `provides.frameworks[]` | `^[a-z][a-z0-9-]*$` |

These are machine-validated by [`aburi.plugin.v1.json`](https://github.com/aburi-dev/Aburi/blob/main/schema/aburi.plugin.v1.json), which `register` holds every manifest a config lists to, as `parsePluginManifest` does a manifest file. The rules of §6 whose refusal says what to write instead are checked first, so a manifest that breaks both a rule and the schema is refused in the rule's words. The manifest synthesized for a `frameworkHints` entry (§11.3) is not held to it, since its prefixes come from values the config allows and `provides` does not: a `derivedBy` is any text, and a segment of a hint's `extKind` may hold a dot (`framework:acme.v2:controller` owns `framework:hint:acme.v2`).

`version` is the plugin's own release, and the IR records it (`generator.plugins[].version`). A diff of two IR files warns where it differs ([`cli-spec.md`](./cli-spec.md) §6.6), so a plugin that leaves it at one value hides its upgrades. Aburi's own plugins take it from their `package.json`.

`provides.extKinds[].baseKind` says what kind of Symbol the extKind describes; it does not constrain `Symbol.kind`. A plugin may give the extKind to a Symbol the language plugin read as another kind, as `framework:next:route` (`baseKind: "function"`) goes to a route handler that is a `const` because its value cannot be seen to be a function.

### 3.5 Exit calls

`provides.exitCalls` is optional and names no vocabulary of the IR. It states a fact about a library that the language plugin cannot see without types: functions a module exports that never return to their caller, because each throws, or ends the process, on every call.

```jsonc
"exitCalls": [
  { "module": "next/navigation", "exports": ["redirect", "permanentRedirect", "notFound", "forbidden", "unauthorized"] }
]
```

`module` is the specifier an import names, and `exports` the names the module exports them under (`default` for its default export). The body walk reads a call through the import that binds its callee, and when `registry.isExitCall(module, exported)` answers true, an `if` whose consequence makes the call is a guard, as a `throw` makes it ([`ir-schema.md`](./ir-schema.md) §8, [`lang-plugin.md`](./lang-plugin.md) LP16d). So the fact lives with the plugin that knows the library, and the language plugin knows only that such calls exist.

A declaration owns nothing. Two plugins may name the same module, or the same export of it, and the registry answers for the union. A plugin of any type may declare one, since a library's control flow is not the vocabulary of a type. The registry reads `exitCalls` only as a key of `provides` itself, as the shape check reads it, so an `exitCalls` that `provides` inherits from `Object.prototype` declares nothing.

`isExitCall` is the one registry method a language plugin calls, as it walks a body: `@aburi/lang-typescript` and `@aburi/lang-python` both do. A host whose registry predates it cannot run `@aburi/lang-typescript`: the plugin's `init` refuses such a registry, and the scan ends with `plugin-init-failed` naming the host to update ([`lang-plugin.md`](./lang-plugin.md) LP16e), rather than failing the walk of every file that calls an import. `@aburi/lang-python` was first released after every host lacking the method.

### 3.6 Framework detection

`provides.frameworkDetection` is optional. It adds rows to the table Component detection reads a package's frameworks from ([`component-detect.md`](./component-detect.md) §4.5), so a framework Aburi's own table does not know is recorded in `Component.frameworks[]` and in a file's nearest package like the frameworks it does.

```jsonc
"frameworks": ["elysia"],
"frameworkDetection": [
  { "dependency": "elysia", "framework": "elysia" }
]
```

`dependency` is an npm package name as a `package.json` keys it — `elysia`, `@elysiajs/eden`, with no version range, alias or subpath — matched against the keys of a `package.json`'s `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies`. `framework` is one of the plugin's own `provides.frameworks[]`, an id of the form `[a-z][a-z0-9-]*`, so only a `type: framework` manifest declares one, and a recorded id always names a framework its plugin owns. A framework read from several packages takes one entry for each; one manifest names a dependency once. `register` refuses a `dependency`, a `framework` or an `implies[]` id off its form (`manifest-invalid`), as the schema does, because a row no `package.json` can match still makes its framework one detection records, which rules the plugin out (below) without ever recording it.

A recorded framework rules plugins in and out as Aburi's own do ([`lang-plugin.md`](./lang-plugin.md) §5.2.1): where a file's record names frameworks a `package.json` can declare and leaves `elysia` out, a plugin providing only `elysia` does not classify it. That is what the declaration buys, and what it costs: once every framework a plugin provides is one detection records, Aburi's own or a plugin's, the plugin is left out of a package whose record names other frameworks and none of its own. A plugin providing a framework that neither it nor Aburi's table detects is never ruled out, and so classifies every package's files.

`implies` is optional and names the frameworks `framework` is built on, as Aburi's own rules have `nextjs`, `react-router` and `remix` imply `react`. Where a record names `framework`, plugins are ruled in and out as though it named those too, so a package that records `gatsby` alone, getting `react` from a manifest above its own, still hands its files to the React plugin:

```jsonc
"frameworks": ["gatsby"],
"frameworkDetection": [
  { "dependency": "gatsby", "framework": "gatsby", "implies": ["react"] }
]
```

Without `implies`, detecting `gatsby` leaves a plugin providing only `react` out of that package. What the entries for one framework imply adds up, beside Aburi's own rule, and is never recorded: `Component.frameworks[]` still holds what the dependencies name.

Detection decides a Component's record only where `aburi.json` declares none. A declared Component, such as each one `aburi init` writes, records the `frameworks` it lists ([`config.md`](./config.md) §6.1), so a plugin's framework its list leaves out is not added by detection, while the plugin is still ruled out wherever the list names other frameworks detection records. `aburi doctor` warns of such a Component ([`cli-spec.md`](./cli-spec.md) §8a.3).

Aburi's own rows come first and a plugin's never replace them. A row for a dependency Aburi's own table maps to the same id adds nothing, and one Aburi's table, or another registered plugin, maps to a different id is a startup error naming both sources (§6.1). The registry reads Aburi's table from `@aburi/types` (`CORE_FRAMEWORK_DETECTION`), the table `@aburi/core` detects with, so every registry checks against it. As with `exitCalls`, only an own key of `provides` is read.

`listFrameworkDetection` is a registry method `@aburi/core` calls, as `assertDerivedByDeclared` (§6.3) is, so a host whose registry predates either cannot scan: `scan` refuses such a registry with `scan-registry-outdated`, naming `@aburi/plugin-registry` as the package to update, before it reads a file. A host that detects Components itself hands `detectComponents` the table `scan` reads, `frameworkDetectionTable(registry)`, or `CORE_FRAMEWORK_DETECTION` with no plugin registered. The option is required, so that the Components a scan is given and the scan cannot disagree on which plugins a Component rules out.

### 3.7 Workspace detectors

`provides.workspaceDetectors` is optional. It names the workspace managers a language plugin detects and the files at the workspace root that mean each is in use, so that Component detection asks the plugin's `detectWorkspaces` about them ([`component-detect.md`](./component-detect.md) §6):

```jsonc
"workspaceDetectors": [
  { "tool": "cargo", "markers": ["Cargo.toml"], "frameworks": ["actix", "axum"] },
  { "tool": "go", "markers": ["go.work", "go.mod"], "search": true }
]
```

`tool` is what `workspace.managers[].tool` records, matching `^[a-z][a-z0-9-]*$`. `markers` lists at least one file name, each a name in the workspace root rather than a path or a glob: no `/`, `\` or glob metacharacter (`*`, `?`, `[`, `]`, `{`, `}`), not `.` or `..`, and none twice. `search`, a boolean that is `false` when absent, says that the detector looks for the tool's projects below the root, and so is asked about it whatever the root holds. `frameworks` lists the framework ids the detector can record on a member, each once and matching `^[a-z][a-z0-9-]*$`: a config that lists one in a Component's `frameworks` is then known to name a framework ([`config.md`](./config.md) §6.1). A record that names only such ids rules no framework plugin out ([`lang-plugin.md`](./lang-plugin.md) §5.2.1). Only a `type: lang` manifest declares detectors, since the plugin that parses a language is the one that reads its manifests.

A tool has one owner. A plugin declaring a tool Aburi's own detectors record (`bun`, `npm`, `nx`, `pnpm`, `turbo`, `yarn`), or one another registered plugin declares, is a startup error naming both sources (§6.1), and so is a manifest declaring one tool twice. The registry reads Aburi's tools from `@aburi/types` (`CORE_WORKSPACE_TOOLS`), as it reads Aburi's framework table, so every registry refuses them. As with `exitCalls`, only an own key of `provides` is read.

## 4. Registration lifecycle

```
aburi startup
  ↓ read the plugin lists from config.effects / frameworks / languages
  ↓ resolve each plugin (npm resolution, or an in-project path)
  ↓ obtain the manifest (§3) and schema-validate it against aburi.plugin.v1.json
  ↓ register in the registry (conflict resolution, §6)
  ↓ start the extraction pipeline
  ↓ during extraction, the registry verifies every extKind / effect.id a plugin returns:
    is it declared / under an owned prefix?
       not covered → exit with an error (plugin implementation bug)
       with the --discover flag → warn only and continue, record in aburi-vocab-discovered.json (§11.5)
```

Plugins not listed in the config are not loaded. Explicit opt-in.

A refusal at registration ends the run before extraction starts. `aburi scan` exits 3 and names the
config entry that loaded the plugin ahead of the registry's reason ([`cli-spec.md`](./cli-spec.md)
§5.4). A refused `frameworkHints` entry (§11.3) is a config error instead, exit 2, naming the entry.

## 5. Namespaces

### 5.1 Central reservations (no plugin may declare these)

| Prefix | Purpose |
|---|---|
| `core:*` | The Aburi core engine itself |
| `aburi:*` | Aburi's own metadata |
| `_:*` | Testing/reserved |
| `framework:hint:*` | Auto-prepended for `frameworkHints` (Tier 3) (§11.3). npm plugins may not declare it |

### 5.2 Ownable namespaces by type

| Prefix | Ownable by `type` | Notes |
|---|---|---|
| `fp:*` | `lang` only | 1 ns = 1 language paradigm; sub-namespaces are individually owned by plugins. Concrete `fp:adt` / `fp:match` / `fp:effect` semantics are locked in [`fp-extension-impl.md`](./fp-extension-impl.md) |
| `oop:*` | `lang` only | Same as above |
| `meta:*` | `lang` only | Same as above |
| `framework:*` | `framework` only | Sub-namespaces (`framework:nestjs:`) are individually owned by plugins |
| `x-*` | `effects` only | `x-<xPrefix>:` form. `xPrefix` is declared explicitly in the manifest (default: `name` with the `effects-` prefix removed, e.g. `effects-prisma` → `prisma`) |

There is **no** distinction between "official plugins" and "third-party". Ownership is manifest-declaration based; conflicts are detected at startup.

### 5.3 Exclusive ownership of sub-namespaces

The `framework:` prefix is shared by multiple `type: framework` plugins, but each sub-namespace (`framework:nestjs:` / `framework:react:`) is exclusively owned by the single plugin that declared it.

The same applies to `fp:` / `oop:` / `meta:`: each sub-namespace is owned by exactly one plugin.

## 6. Conflict resolution

### 6.1 Duplicate declarations

| Situation | Behavior |
|---|---|
| Two plugins declare the same `effects[].id` | **startup error** |
| Two plugins declare the same `extKinds[].id` | **startup error** |
| One plugin declares the same `effects[].id` or `extKinds[].id` twice | **startup error** |
| Two plugins declare the same `effectPrefixes[]` | **startup error** |
| Two plugins declare the same `extKindPrefixes[]` | **startup error** |
| Two plugins declare the same `frameworks[]` name | **startup error** |
| Two plugins declare the same `derivedByPrefixes[]` | **startup error** |
| Two plugins declare prefixes of one kind (`effectPrefixes[]`, `extKindPrefixes[]` or `derivedByPrefixes[]`) where one nests under the other (`framework:acme` and `framework:acme:jobs`) | **startup error** |
| One plugin declares two `extKindPrefixes[]`, or two `derivedByPrefixes[]`, where one nests under the other | **startup error**. Each list is compared with itself only: the same string in both lists, as every framework plugin writes it, is accepted |
| Plugin A declares `extKinds[].id: "framework:acme:job"` and plugin B declares `extKindPrefixes: ["framework:acme"]` | **startup error** (B's prefix subsumes A's id) |
| Two plugins with the same `name` and different manifests | **startup error** (an identical manifest is idempotent, V9) |
| Two plugins declare the same `languageId` | **startup error** ([`multi-language-id.md`](./multi-language-id.md) Rule L-1) |
| A `type: lang` manifest declares no `languageId`, or one outside `[a-z][a-z0-9]*` | **startup error** |
| A manifest declares `languageId: "slice"` | **startup error** (a Slice id opens with `slice:`, Rule L-11) |
| A `type` other than `lang` declares `languageId` | **manifest validation error** (schema if/then), and a startup error from `register` |
| A `type: lang` manifest declares a `grammarRevision` that is not `<grammar-package>@<MAJOR.MINOR.PATCH>` (a bare package name, a version range) | **manifest validation error**, and a startup error from `register` |
| A `type` other than `lang` declares `grammarRevision` | **manifest validation error** (schema if/then), and a startup error from `register` |
| A `type` other than `effects` declares `x-*` | **startup error** |
| A `type` other than `lang` declares `fp:*` / `oop:*` / `meta:*` | **startup error** |
| A `type` other than `framework` declares `framework:*` | **startup error** |
| An `extKinds[].id` or `extKindPrefixes[]` entry is a whole root (`framework`, `fp`, `oop`, `meta`) | **manifest validation error**, and a startup error from `register` naming the form to write |
| The prefix part of `x-<prefix>` does not match `xPrefix` (default: `name` with `effects-` removed) | **manifest validation error** |
| A `type: effects` plugin declares `extKinds` / `extKindPrefixes` / `frameworks` | **manifest validation error** (schema if/then) |
| A `type: framework` plugin declares `effects` / `effectPrefixes`, or declares extKinds outside the `framework:` prefix | **manifest validation error** |
| A `type: lang` plugin declares `effects` / `effectPrefixes` / `frameworks`, or declares extKinds outside `(fp\|oop\|meta):` | **manifest validation error** |
| A manifest holding a value JSON cannot carry (such as `undefined`) | **manifest validation error** |
| Two plugins declare the same `exitCalls[]` module, or the same export of it | accepted: an exit call has no owner (§3.5) |
| Two plugins declare `frameworkDetection[]` for the same `dependency` | **startup error** (`detection-conflict`) naming both plugins |
| A plugin declares `frameworkDetection[]` for a `dependency` Aburi's own table maps to another framework id | **startup error** (`detection-conflict`) naming the plugin and Aburi's table. One mapping it to the same id is accepted and adds nothing (§3.6) |
| One plugin declares the same `frameworkDetection[].dependency` twice | **startup error** |
| A `frameworkDetection[].framework` that is not in the plugin's own `frameworks[]` | **startup error** |
| A `type` other than `framework` declares `frameworkDetection` | **manifest validation error** (schema if/then), and a startup error from `register` |
| Two plugins declare `workspaceDetectors[]` for the same `tool`, or a plugin declares one Aburi's own detectors record | **startup error** (`duplicate-id`) naming both sources (§3.7) |
| One plugin declares the same `workspaceDetectors[].tool` twice, a `tool` outside `^[a-z][a-z0-9-]*$`, a `markers` list that is empty or holds a path, a glob, `.`, `..` or one name twice, or a `frameworks[]` id outside `^[a-z][a-z0-9-]*$` | **startup error** |
| A `type` other than `lang` declares `workspaceDetectors` | **manifest validation error** (schema if/then), and a startup error from `register` |
| A `frameworkDetection[].dependency` with a version range, an alias, a subpath or nothing (`elysia@^1.0.0`, `npm:elysia`, `elysia/ws`, `""`), or a `framework` or `implies[]` id outside `[a-z][a-z0-9-]*` | **startup error** naming the plugin and the value, and a manifest validation error |

Mitigation: forcing the plugin namespace via `x-<plugin-name>:` naturally resolves effect-id conflicts between third parties.

### 6.2 Violating central reservations

Any declaration that includes a centrally reserved namespace from §5.1, at either the prefix or the id level → **startup error**.

### 6.3 Undeclared values at extraction time

If a plugin's extraction logic generates an extKind / effect.id that the emitting plugin itself does not declare (individually or through an owned prefix) → the entire extraction **exits with an error** (`vocab-undeclared`, exit 3). A core effect id is owned by no plugin and passes. The check runs when the value is emitted: an effect as each call is classified, an extKind once the framework plugins have classified the Symbol, charged to the framework plugin that assigned it, or to the language plugin when none replaced its own.

A framework plugin's `derivedBy` is checked beside its extKind. The entries of a classification are free-form (§2), and shared vocabulary such as `route-path:<path>` belongs to no plugin, so no single entry has to be declared; but one of them has to fall under a `derivedByPrefixes` entry of the plugin that made the classification, or the entries attribute it to another plugin or to none (§10.5), and it is undeclared as an extKind would be. The value refused or recorded is the classification's `derivedBy` as the plugin returned it. A classification with no entry at all, as one that only names what a container injects ([`lang-plugin.md`](./lang-plugin.md) §5.2.7), puts nothing in `Symbol.derivedBy[]` and passes.

This is a fail-safe against "a plugin silently starts using new vocabulary and breaks time-series comparison".

Exception: with strict off (`config.strict: false`, `--no-strict` or `aburi scan --discover`) this is downgraded to a warning and recorded (§11.5). A value from a file whose Symbols do not reach the IR (withdrawn, or abandoned at its time budget) is not recorded, since the record names Symbols the Document would not hold.

A plugin can also ask for the check itself, through the registry it is handed (`assertEffectDeclared` / `assertExtKindDeclared` / `assertDerivedByDeclared`, §7). The refusal then arrives as the registry's error rather than the core's, under the same code, and ends the run with exit 3 all the same: the code decides, not the class carrying it. The registry does not read `strict`, so strict off does not downgrade this one — the plugin asked for the refusal.

## 7. Registry API (consumer side)

```ts
interface VocabRegistry {
  // lookup (direct by id, or via an owned prefix)
  findEffect(id: string): EffectVocab | null
  findExtKind(id: string): ExtKindVocab | null
  findFramework(name: string): FrameworkVocab | null
  findDerivedByOwner(value: string): PluginManifest | null

  // ownership checks
  isEffectOwnedBy(id: string, pluginName: string): boolean
  isExtKindOwnedBy(id: string, pluginName: string): boolean

  // enumeration
  listEffects(): EffectVocab[]
  listExtKinds(): ExtKindVocab[]
  listFrameworks(): FrameworkVocab[]
  listPlugins(): PluginManifest[]
  isHint(pluginName: string): boolean           // registered through registerHint, as a frameworkHints entry is

  // a library's control flow (§3.5)
  isExitCall(module: string, exported: string): boolean

  // Component detection (§3.6): { dependency, framework, implies, owner }, in registration order
  listFrameworkDetection(): FrameworkDetectionVocab[]

  // validation (at extraction time)
  assertEffectDeclared(id: string, byPlugin: string): void
  assertExtKindDeclared(id: string, byPlugin: string): void
  assertDerivedByDeclared(entries: readonly string[], byPlugin: string): void   // one classification's entries
}
```

`findEffect("x-acme:custom-action")` returns the entry with its description when `x-acme:custom-action` is individually enumerated; if it is covered only by prefix ownership, it returns the owning plugin's information with description=null.

## 8. CLI

`aburi vocab` ([`cli-spec.md`](./cli-spec.md) §8) loads the configured plugins and `frameworkHints`
entries, registers their manifests as a scan would, and lists what the registry then holds, the core
effect ids included, without scanning:

```bash
aburi vocab list                                       # show all vocab
aburi vocab effects                                    # effect ids and prefixes
aburi vocab extkinds                                   # extKinds and prefixes
aburi vocab plugins                                    # list plugins
aburi vocab who-owns x-acme:invoice.issue              # the plugin that owns this id
aburi vocab list --json                                # the same, as JSON
```

`who-owns` resolves a value through `findEffect`, `findExtKind`, `findFramework` and
`findDerivedByOwner` (§7), so it answers as the extraction-time check would: an id a manifest
enumerates resolves to its description, one only a prefix covers to the prefix's owner with no
description.

## 9. Verifiable properties (test criteria)

| ID | Input | Expected |
|---|---|---|
| V1 | Load a single plugin's manifest | All vocab registered in the registry |
| V1a | `parsePluginManifest` / `loadPluginManifest` given JSONC that names one key twice in an object, at any depth, or names `__proto__` at all | manifest validation error naming the key, its object and the line. A manifest exported from a TypeScript module does not pass through JSONC, and repeating a key there is a compile error |
| V1b | `parsePluginManifest` / `loadPluginManifest` given text that opens with one byte order mark (U+FEFF) | Loads as without it. Two of them, or one after the first character, is a manifest parse error saying where |
| V1c | A config lists a plugin whose `name` is `Framework Wide!`, `version` `not-semver`, `extKindPrefixes` `["framework:Wide"]`, `derivedByPrefixes` `["Wide Thing"]`, `frameworks` `["Wide"]`, or `capabilities.wasmHeapPerWorkerMB` `"big"`, `0` or `4097`; or whose manifest lacks `$schema` or `engines`, or carries a key the schema does not name | startup error (`manifest-invalid`) naming each path that broke the schema |
| V1d | A config lists a plugin whose `extKindPrefixes` is `["framework"]`, or whose `extKinds[].id` is `fp` | startup error (`manifest-invalid`) naming the form to write, `framework:<name>` or `fp:<name>` |
| V1e | Each of Aburi's own plugins, loaded from its build | its manifest's `version` is its `package.json`'s |
| V2 | Two plugins declare the same effect id | startup error |
| V3 | Two plugins declare the same extKind | startup error |
| V3a | One plugin declares the same effect id or extKind id twice, whatever the two entries say | startup error |
| V4 | Declaring a central reservation (`core:foo`) | startup error |
| V5 | `type: effects` declares `framework:foo:bar` | startup error |
| V6 | Plugin extraction returns an undeclared effect id (strict mode) | extraction error |
| V6a | A plugin's `classify` calls `ctx.registry.assertEffectDeclared` for an id no manifest declares | the run ends with exit 3, as for V6, though the error is the registry's rather than the core's — under `aburi scan --discover` too |
| V7 | Plugin extraction returns an undeclared extKind (strict mode) | extraction error |
| V7a | A framework plugin owning `framework:acme` classifies a Symbol with the `derivedBy` `framework:nestjs:controller`, or `route-path:/x`; with `route-path:/x;framework:acme:job`; with `""` (strict mode) | extraction error for the first two, with `framework-nestjs` loaded or not; the others pass |
| V8 | `name: stripe` declares the `x-acme:` prefix | manifest validation error |
| V9 | Loading the same manifest twice | idempotent |
| V10 | Emitting `x-acme:anything` at extraction time under a declared `effectPrefixes: ["x-acme"]` | passes |
| V11 | A declares `extKinds[].id: "framework:acme:job"`, B declares `extKindPrefixes: ["framework:acme"]` | startup error (subsumption conflict) |
| V11a | One plugin declares two extKind prefixes or two derivedBy prefixes where one contains the other (`fp:pipe` and `fp:pipe:async`) | startup error. The same prefix written twice in one list is refused by the schema's `uniqueItems` |
| V12 | Emitting undeclared values under `aburi scan --discover` | warning only; recorded in `aburi-vocab-discovered.json` |
| V13 | Treating `@Foo` as a boundary via Framework hints (§11.3) alone | OK; no plugin manifest required |
| V13a | Two lang manifests declare the same `languageId`; a lang manifest declares none, one outside `[a-z][a-z0-9]*`, or `slice`; an effects or framework manifest declares one | startup error naming the plugin (and, for a duplicate, the plugin that declared it first) |
| V13b | A lang manifest declares `grammarRevision` `tree-sitter-typescript`, `tree-sitter-typescript@^0.23.0`, a number or `null`; an effects or framework manifest declares one; a lang manifest declares `@vscode/tree-sitter-wasm@0.3.1`, or none | startup error naming the plugin for the first five, and `scan` handed one of the first four without the registry ends with `scan-plugin-misconfigured` before parsing a file; the last two register, and a scan records `@vscode/tree-sitter-wasm@0.3.1`, or `<name>@<version>` without build metadata, ending with `scan-plugin-misconfigured` instead when that would be off the form (version `1.0.0-rc~1`) |
| V13c | Two manifests declare `exitCalls` for `next/navigation`, one `redirect` and `notFound`, the other `forbidden`; a lang, an effects and a framework manifest each declaring one; `Object.prototype` carrying an `exitCalls`; a manifest whose `exitCalls` is not an array, or holds an entry that is not an object, lacks a string `module`, or has `exports` that is not an array of strings; a JSON manifest whose entry has an empty `module`, no `exports`, an empty or repeated export, or a key the schema does not name | `isExitCall` answers true for the three exports and false for any other export or module, and for every call when no manifest declares one; each type's declaration registers; the inherited one declares nothing; each malformed manifest is a startup error naming the field, and each malformed JSON manifest fails the schema |
| V13d | A framework manifest detecting `elysia`, implying `bun`, and `@elysiajs/eden` as its own `elysia`, and another `@adonisjs/core`; a second plugin detecting `elysia` as its `bun`; against Aburi's table, a plugin detecting `hono` as `bun` and one detecting `hono` as `hono`; a plugin detecting a framework it does not provide, one dependency twice, a dependency `elysia@^1.0.0`, `@elysiajs/eden@1`, `npm:elysia`, `elysia/ws` or `""`, a framework `Elysia`, or an implied `Bun`; a lang or effects manifest declaring one; `Object.prototype` carrying a `frameworkDetection`; a manifest whose `frameworkDetection` is not an array, holds an entry without a string `dependency` or `framework`, or one whose `implies` is not an array of strings; a JSON manifest whose entry names a dependency with a space, a version range, an alias, a bare scope or a subpath, no framework, a framework or implied id outside `[a-z][a-z0-9-]*`, one implied id twice or a key the schema does not name, or that holds one entry twice; `scan` handed a registry without `listFrameworkDetection`, or without `assertDerivedByDeclared` | `listFrameworkDetection` lists the three entries in registration order, each with its `implies` (empty where it names none); the second plugin and the `hono`-as-`bun` one are startup errors (`detection-conflict`) naming both sources, and the `hono`-as-`hono` one registers; each of the rest of that list is a startup error naming the plugin and the value; the lang and effects manifests fail the schema and `register`; the inherited one detects nothing; each malformed manifest is a startup error naming the field, and each malformed JSON manifest fails the schema; `scan` ends with `scan-registry-outdated` before it reads a file. `aburi scan` of a pnpm workspace whose `apps/api` depends on `elysia` and `apps/web` on `react`, with the plugin declaring the entry, records `elysia` for `api` and does not hand `apps/web`'s files to it; without the entry it records nothing for `api` and classifies both. With `framework-react` and a plugin detecting `@remix-run/react` as `remix`, a package depending on it alone, below a root manifest depending on `react`, records `remix`, and its component is classified as one only when the entry implies `react` |
| V13e | A lang manifest declaring `cargo` with markers `["Cargo.toml"]` and `go` with `["go.work", "go.mod"]`; a second declaring `cargo`; one declaring `pnpm`, which Aburi's own detectors record; one declaring `cargo` twice, a tool `Cargo`, markers `[]`, `["crates/Cargo.toml"]`, `["*.toml"]`, `[".."]` or `["go.mod", "go.mod"]`, or a framework `Axum`; a framework or effects manifest declaring one; `Object.prototype` carrying a `workspaceDetectors`; a manifest whose `workspaceDetectors` is not an array, or holds an entry without a string `tool`, with `markers` or `frameworks` that is not an array of strings, or with a `search` that is no boolean; a JSON manifest whose entry has no `markers`, a framework twice or a key the schema does not name | The first registers; the second, and `pnpm`, are startup errors (`duplicate-id`) naming both sources; each of the next is a startup error naming the plugin; the framework and effects manifests fail the schema and `register`; the inherited one declares nothing; each malformed manifest is a startup error naming the field, and each malformed JSON manifest fails the schema |
| V14 | `aburi scan` with a plugin listed in `aburi.json` whose manifest the registry refuses at startup (§6.1–§6.2), for any of the refusals [`cli-spec.md`](./cli-spec.md) CL49 lists | exit 3 before extraction, stderr naming the config entry that loaded the plugin ahead of the registry's reason |

## 9.5 Manifest schema compatibility policy

`aburi.plugin.v1.json` adopts the same compatibility policy as the IR schema ([`ir-schema.md`](./ir-schema.md) §15):

| Change | Compatibility |
|---|---|
| Adding a required field | Breaking (to v2) |
| Adding an optional field | Non-breaking |
| Adding an enum value (to the extent consumers tolerate unknowns) | Non-breaking |
| Removing an enum value | Breaking |
| Tightening a pattern | Breaking |
| Loosening a pattern | Non-breaking |
| Adding an array uniqueness constraint | Breaking |

`languageId` shows how a field one type needs is added within v1: the schema lists it as optional and the registry requires it of `type: lang`. Requiring it in the schema would make every lang manifest written before it invalid, which the table above counts as breaking.

Since consumers may treat unknown values of the `type` enum (`lang` / `effects` / `framework`) as errors, additions to it are also treated as breaking.

## 10. Design decisions

### 10.1 Abolishing "official vs third-party"

Aburi cannot tell whether a plugin is published on npm or local to a repository. Ownership determination is unified on manifest declarations.

### 10.2 IR files themselves may contain undeclared values

An IR consumer (e.g. running the Markdown renderer in a different environment) may not have the plugins used at generation time. The registry guard applies only at generation time; an IR file is valid as long as it satisfies the schema patterns.

### 10.3 Why central reservations are hardcoded

If the reservation list could be changed dynamically via config, an IR generated at one point in time could be judged a "reservation conflict" in a different environment. Each Aburi version carries a fixed reservation list.

### 10.4 Why prefix ownership is allowed

For in-house frameworks and experimental plugins, where the vocab changes frequently or is large, forcing individual enumeration would break the development loop. Prefix ownership lets a plugin assert only "ownership of the namespace" and leaves the contents to runtime, providing flexibility.

### 10.5 Purpose of `derivedByPrefixes`

`derivedBy[]` is a string that lets IR consumers know which plugin made a given determination. Registering prefixes in the registry lets the Markdown renderer control display, e.g. rendering `framework:nestjs:*` derivedBy entries as "NestJS plugin".

---

## 11. Support for minor languages and custom plugins

There are three tiers, by complexity, for bringing a new language / in-house framework / one-off custom rule into Aburi.

### 11.1 Tier 1: Published plugin

- Published on npm, `type: lang | effects | framework`
- Vocab should be **individually enumerated** as a rule (discoverability, documentation value)
- Examples: `@aburi/effects-nest`, `@aburi/lang-typescript`

### 11.2 Tier 2: Project plugin

- Local code inside the repository (e.g. `aburi-plugins/internal-framework.mjs`)
- Referenced via a `package.json` workspace or a direct path in the config
- The manifest format is exactly the same as Tier 1
- **Vocab may use prefix ownership** (§3.3)
- Example:

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.plugin.v1.json",
  "name": "acme-framework",
  "version": "0.0.1",
  "type": "framework",
  "engines": { "aburi": "^1.0.0" },
  "provides": {
    "effects": [],
    "effectPrefixes": [],
    "extKinds": [],
    "extKindPrefixes": ["framework:acme"],
    "derivedByPrefixes": ["framework:acme"],
    "frameworks": ["acme-framework"]
  }
}
```

It may freely emit `framework:acme:controller` / `framework:acme:job` / `framework:acme:saga` etc. at runtime.

### 11.3 Tier 3: Framework hints (no code required)

- Declarations inside `aburi.json` only; no code whatsoever
- Covers needs like "treat `@MyDecorator` as a boundary" or "treat `class *Handler` as `framework:mycorp:handler`"
- Specified in [`config.md`](./config.md); this document only shows the hook point
- **A user-written `extKind: "framework:acme:controller"` is automatically converted internally to `framework:hint:acme:controller`** (details in [`config.md`](./config.md) §8.3.1). By transparently inserting `hint:` as the second segment, the core avoids namespace conflicts with an existing official npm `framework-acme` plugin
- A user directly entering `extKind: "framework:hint:*"` is a **config validation error** (rejected when the hint is loaded, by `@aburi/config`'s `framework-hints.ts`)
- The whole of `framework:hint:*` is a **centrally reserved namespace** (§5.1); third-party npm plugins may not declare it
- Sketch:

```jsonc
{
  "frameworkHints": [
    {
      "name": "acme-framework",
      "decorators": {
        "AcmeController": { "boundary": true, "extKind": "framework:acme:controller" },
        "AcmeJob":        { "boundary": true, "extKind": "framework:acme:job" }
      },
      "classNamePatterns": {
        "*Handler": { "extKind": "framework:acme:handler" }
      }
    }
  ]
}
```

Aburi core treats this internally as an **ad-hoc plugin** and auto-registers the `framework:hint:acme:*` vocab. No code extraction logic is required. The reservation in §5.1 is what keeps that namespace for hints: the registry admits a namespace under `framework:hint` only from the manifests it synthesizes, and a hint still cannot claim `framework:hint` itself or any other reserved root. The ad-hoc plugin runs after every plugin in `frameworks` ([`config.md`](./config.md) §8.3.2).

### 11.4 Choosing a tier

| Situation | Recommended tier |
|---|---|
| A published language / framework in wide use | Tier 1 |
| An in-house / project-specific framework that needs effect-detection logic | Tier 2 |
| Only simple classification, e.g. treating `@MyDecorator` as a boundary | Tier 3 |
| Supporting a minor language (Crystal/Zig etc.) | Tier 1 or Tier 2 (tree-sitter grammar + extraction logic required) |
| Plugin under iterative development, vocab not yet settled | Tier 2 + `--discover` (§11.5) |

### 11.5 For development iteration: `--discover` mode

```bash
aburi scan --discover
```

- Even when plugin extraction emits values not declared in the registry, this is not an error: a warning is issued and the value is recorded in `.aburi/aburi-vocab-discovered.json`
- The developer inspects the record and decides whether to promote entries into the manifest
- The CI default is strict (no `--discover`); discover is recommended for local development only

#### 11.5.1 `aburi-vocab-discovered.json` format

```jsonc
{
  "discoveredAt": "2026-06-21T15:30:00Z",     // absent under --no-timestamp
  "items": [
    {
      "kind": "effect",                       // "effect" | "extKind" | "derivedBy"
      "value": "x-prisma:bulk-delete",
      "firstSeenBy": "effects-prisma",        // the plugin that first generated this value
      "alsoSeenBy": [],                       // other plugins that generated the same value in the same run (rare)
      "occurrences": 3,                       // how many times the run emitted it
      "samples": [                            // the first 3 occurrences
        { "file": "apps/billing/src/x.ts", "line": 42, "symbol": "ts:apps/billing/src/x.ts#foo" }   // a line for an effect alone
      ]
    }
  ]
}
```

- `firstSeenBy`: when multiple plugins generate the same undeclared value in one run, the first plugin owns it
- `alsoSeenBy`: subsequent plugins are downgraded to warnings and appended to the record
- A `derivedBy` item's `value` is a whole classification's entries, joined with `;` as the plugin returned them, since they are undeclared together (§6.3)
- `occurrences`: every emission of the value in the run, whichever plugin emitted it
- Items are in the order the scan first met them, which is path order, so the same workspace gives the same record
- There is no `$schema` key until the schema for this file exists, and no `framework` kind: a framework name is not checked against the manifests

This makes it mechanically decidable at promote time which plugin's manifest an entry should be added to.

### 11.6 Minimal manifest example for a minor-language plugin

If `lang-crystal` were hypothetically written, it could get by on the core vocabulary alone without adding any vocab:

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.plugin.v1.json",
  "name": "lang-crystal",
  "version": "0.1.0",
  "type": "lang",
  "languageId": "cr",
  "engines": { "aburi": "^1.0.0" },
  "provides": {
    "effects": [],
    "effectPrefixes": [],
    "extKinds": [],
    "extKindPrefixes": [],
    "derivedByPrefixes": ["lang:crystal"],
    "frameworks": []
  }
}
```

It simply projects Crystal's `class` / `module` / `def` onto the IR core enum (`class` / `module` / `function`) without using `extKind`. The vocab declaration burden is near zero.

When special concepts (`fp:macro`, `oop:abstract`, etc.) become desirable, add the corresponding prefix to `extKindPrefixes`. Extension can be gradual.
