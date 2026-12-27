# Config (`aburi.config.v1`)

Complete specification of `aburi.json`, Aburi's per-project configuration file.
The JSON Schema [`aburi.config.v1.json`](https://github.com/aburi-dev/Aburi/blob/main/schema/aburi.config.v1.json) is the single source of truth.

References:
- [`ir-schema.md`](./ir-schema.md) — Component structure
- [`extension-vocab.md`](./extension-vocab.md) — plugin manifests and vocab registration
- [`drop-list.md`](./drop-list.md) — where suppress/keep/frameworkHints take effect
- [`lang-plugin.md`](./lang-plugin.md) / [`effect-plugin.md`](./effect-plugin.md) — plugin enablement

---

## 1. File Format and Placement

- File name: `aburi.json` or `aburi.jsonc`. In a directory that holds both, discovery reads `aburi.jsonc` and never the other
- Placement: workspace root (same level as `pnpm-workspace.yaml` / `package.json`, etc.).
  A config in a subdirectory is also honoured — discovery walks up from `cwd` ([CLI reference](../reference/cli.md#config-discovery)) — but every relative path *inside* it (`ignore`,
  `components[].roots`, relative plugin refs) still resolves against the workspace root,
  and the scan still covers the whole workspace. `aburi scan` warns when the two differ.
- Format: JSONC (comments allowed) or JSON
- Encoding: UTF-8, LF. One byte order mark (U+FEFF) opening the file is read past, because PowerShell
  5's `Out-File` and `Set-Content` write one under `-Encoding utf8` and Node's `require()` and npm read
  past it; a second one, or one after the first character, is a parse error (`config-parse-failed`).
  Line and column in a message count from after it, as an editor shows them, and so does the offset of
  a parse error
- Indentation: 2 spaces

Why JSONC is allowed: this is a human-authored config, so comments on each section carry value. Generated JSON must be passable to a parser by consumers as-is, so pure JSON is supported too.

`aburi.config.ts` / `aburi.config.yaml` are not adopted (on the premise that AI interprets the config, everything is unified as static JSON).

## 2. Overall Structure

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.config.v1.json",

  // File exclusion (drop-list Category A)
  "ignore": ["docs/**", "scripts/legacy/**"],
  "respectGitignore": true,

  // Test code: scanned, but reported and gated apart (§4.1)
  "testFiles": ["...", "examples/**"],

  // Plugin enablement (extension-vocab §4)
  "languages": ["lang-typescript"],
  "frameworks": ["framework-nestjs"],
  "effects": ["effects-prisma", "effects-pino"],

  // Component override (autodetect is the default)
  "components": [
    { "id": "billing", "roots": ["apps/billing"] }
  ],

  // drop-list extension (Category D)
  "suppress": ["myLogger", "metrics"],
  "keep": ["myLogger.audit"],

  // Framework hints (Tier 3 plugin, extension-vocab §11.3)
  "frameworkHints": [
    {
      "name": "acme-framework",
      "decorators": {
        "AcmeController": { "boundary": true, "extKind": "framework:acme:controller" }
      }
    }
  ],

  // Output destination and form
  "output": {
    "dir": ".aburi",
    "format": "both",
    "compact": false,
    "mermaid": true,
    "emoji": true
  },

  // How aburi diff pairs renamed Symbols, and what it fails on — §9.1
  "diff": {
    "nameSignatureThreshold": null,   // automatic (default); a number from 0 to 1 in hundredths replaces it
    "failOn": ["removed", "route-removed"],   // absent by default: aburi diff only reports
    "failOnScope": ["non-test"]       // absent by default: every change counts
  },

  // Execution mode
  "strict": true,

  // Resource limits for parsing/extraction
  "maxFileSizeBytes": 2097152,        // 2 MB (default); files exceeding this are skipped
  "parseTimeoutMs": 5000,             // per-file parse+extract+walk budget (default 5s); an over-budget file is skipped whole — lang-plugin.md §7.1.2
  "classifyTimeoutMs": 50,            // per-call budget for an effect plugin's classify() and dropsCall() (default 50 ms) — §10.2

  // Optional LSP enrichment, off by default — §10.3
  "lsp": { "enabled": false },

  // Join requests to the routes that serve them, on by default — §10.4
  "matchEndpoints": true,

  // Coverage floor — absent by default
  "minParsedFileRatio": 0.9           // exit 3 when fewer than 90% of discovered files were parsed — cli-spec.md §5.7
}
```

Every field is optional to the schema. An empty `{ "$schema": "..." }` is a valid config, but `aburi scan` refuses it at exit 2: Components are autodetected (§12), plugins are not, and with no language plugin no file can be parsed.

## 3. `ignore`

Array of glob patterns appended to drop-list Category A.

```jsonc
{
  "ignore": ["docs/**", "scripts/legacy/**", "**/*.fixture.ts"]
}
```

- POSIX globs (forward slashes)
- Relative to the workspace root. A leading `/` says so and changes nothing: `/docs/**` is `docs/**`, as a line of the root's `.gitignore` is anchored by one. Read as a path of the filesystem, it would match nothing and leave the files in with no sign of it. The absolute path of something inside the workspace (`/home/me/app/fixtures/**` in `/home/me/app`) names it too
- micromatch-compatible, except that `*` and `**` match a name that starts with a dot, as git's globs do: `docs/**` covers `docs/.vitepress/` (drop-list.md §3)

These are **appended** to the core standard patterns of drop-list §3.1 (existing patterns are not replaced).

## 4. `respectGitignore`

```jsonc
{ "respectGitignore": true }
```

- Default: `true`
- Applies every directory's `.gitignore` with git's own rules — the root's and each nested one, deepest first (see drop-list.md §3.3) — alongside drop-list Category A. `$GIT_DIR/info/exclude` and `core.excludesFile` are per-machine and deliberately not read
- Component detection reads it too: the language census counts no git-ignored file, and the nx detector takes no git-ignored `project.json` for a project. The resolution of declared package patterns never reads it, as pnpm and npm do not (component-detect.md §8)
- While it holds, a directory it excludes is not listed, so one that cannot be listed ends no run (drop-list.md §3)

Setting it to `false` makes git-ignored files (generated code, a `build/` directory, etc.) extraction targets as well, apart from what drop-list §3.1 names, `dist/` among it. Intended for special cases such as deliberately inspecting built code in CI.

## 4.1 `testFiles`

Glob patterns naming the files that hold test code.

```jsonc
{
  "testFiles": ["...", "examples/**"]
}
```

- The syntax of `ignore` (§3): POSIX, relative to the workspace root with or without a leading `/`, a `*` or `**` matching a name that starts with a dot, and a pattern that does not end in `*` naming a directory as well as a file, as the walk reads an `ignore` entry: `test` and `test/` mark every file under the root's `test/`. A pattern is read in NFC, the form every IR path is in
- A pattern that starts with `!` (but not `!(`) takes the files it names out of what the others mark, whatever their order: `["**/test/**", "!src/test"]` marks every `test/` directory but `src/test/`. A list of `!` patterns alone marks nothing. The walk skips a `!` entry of `ignore`, so this is where the two syntaxes part; reading `!src/test/**` as a glob of its own would mark every other file in the workspace
- Absent, the default list applies: `**/*.test.*`, `**/*.spec.*`, `**/*.test-d.*`, `**/*.spec-d.*`, `**/*_test.go`, `**/test_*.py`, `**/*_test.py`, `**/conftest.py`, `**/tests.py`, `**/tests.rs`, `**/__tests__/**`, `**/__mocks__/**`, `**/__fixtures__/**`, `**/test/**`, `**/tests/**`, `**/e2e/**`, `**/benches/**`. The Go and Python names are the ones `go test`, pytest and Django find tests by, `tests.rs` is the file `#[cfg(test)] mod tests;` names in a Rust module, and `benches/` is where Cargo looks for benchmarks. Given, the list **replaces** the default one unless it holds `"..."`, so a workspace whose tests follow a layout of their own writes only that layout (`["src/**/*.check.ts"]`); `[]` marks no file
- An entry `"..."` stands for the whole default list, wherever it is written: `["...", "packages/test-support/**"]` marks what the default marks and one directory more. A workspace that only adds patterns writes this rather than a copy of the default, which would keep the list it copied when a later release adds a pattern to the default. A `!` pattern takes files out of the combined list as it does out of any other, so `["...", "!src/test"]` keeps a production `src/test/` out of the default, and `"..."` alone is the default list. `"!..."` is `config-invalid`: read as a `!` pattern it would name a directory called `...` and take nothing out, where whoever wrote it meant the default left out, which a list says by not writing `"..."`
- A file it names is scanned like any other. Its Symbols keep their calls, effects and edges, so Slice View and `aburi explain` still read them, and each carries `inTestFile: true` (ir-schema.md §5.7)
- What the mark changes is downstream: `diff.md` lists those Symbols' changes in a trailing folded section instead of the sections above it (markdown-projection.md §6.2), and `aburi diff --fail-on-scope non-test` leaves them out of the gate (cli-spec.md §6.7)

`ignore` is the other way to keep tests out of a report, and the wrong one for them: a file it names is never read, so the calls out of a test file leave the dependency graph with its Symbols.

A language that marks its test code in the source needs no pattern for it: a Rust `#[test]` function, or a module under `#[cfg(test)]`, in a file no pattern names is test code by the mark (`testCode`, [ir-schema.md](./ir-schema.md) §5.7), and everything above reads it as it reads `inTestFile`. No pattern takes that mark off.

## 5. Plugin Enablement

### 5.1 `languages` / `frameworks` / `effects`

```jsonc
{
  "languages": ["lang-typescript"],
  "frameworks": ["framework-nestjs", "framework-next"],
  "effects": ["effects-prisma", "effects-pino", "effects-fetch"]
}
```

Each array element is a **plugin manifest name** (the `name` field).

### 5.2 Resolution Order

For a string `<id>`, Aburi resolves to exactly one specifier — there is no fallback chain.
Paths below are written as the string's value; in `aburi.json` each backslash is doubled.

0. `<id>` is refused → config error (exit 2), raised before any plugin is imported, when it:
   - names a Windows drive in a way the platform cannot load. On Windows that is a path
     rooted with no drive (`/opt/x.mjs`, `\x.mjs`), which would take the workspace root's
     drive, or a drive with no root (`C:x.mjs`), which would resolve against whatever
     directory is current on that drive. On any other platform it is any ref naming a drive
     (`C:/x.mjs`, `C:\x.mjs`)
   - has the shape of a language or framework id (`^[a-z][a-z0-9]*$`). Rule 3 would look
     for `@aburi/<id>`, and the plugins published there are named with their kind as a
     prefix (`lang-`, `framework-`, `effects-`; a convention the manifest schema does not
     enforce), so the ref names none of them. The error names the plugin `aburi init` would
     have written for that id (`"ts"` → `"lang-typescript"`, `"nestjs"` →
     `"framework-nestjs"`) when there is one, and in `effects` the name an effects plugin
     with that `xPrefix` would have (`"prisma"` → `"effects-prisma"`). The schema's
     `PluginRef` does not carry this rule, because tightening it breaks v1 (§14.1)
1. `<id>` is an absolute filesystem path, or starts with `./` or `../` → normalized and
   converted to a `file:` URL. Relative paths resolve against the workspace root; absolute
   paths do not depend on it. On Windows an absolute path is drive-qualified (`C:/x.mjs` or
   `C:\x.mjs`) or a UNC share (`\\server\share\x.mjs`). A relative path has to start with
   `./` or `../`; `.\x.mjs` falls through to rule 3
2. `<id>` is scoped or contains `/` (`@myorg/pkg`, `some-pkg/subpath`, a `file:` URL) → used
   verbatim
3. Otherwise → prefixed, becoming `@aburi/<id>`

Examples:
- `"effects-prisma"` → `@aburi/effects-prisma`
- `"@myorg/aburi-effects"` → `@myorg/aburi-effects`
- `"./aburi-plugins/internal-framework.mjs"` → direct relative path
- `"C:/aburi-plugins/internal-framework.mjs"` → absolute path on Windows
- `"/opt/aburi-plugins/internal-framework.mjs"` → absolute path on POSIX; refused on Windows
- `"file:///opt/aburi-plugins/internal-framework.mjs"` → that URL

A bare name is therefore *only* resolvable under the `@aburi` scope. Third-party plugins
must be listed by their full package name.

A specifier from rule 2 or 3 that names a package, not a `file:` URL, is looked for where the
workspace's own modules would find it: the `node_modules` of the workspace root and of each
directory above it, up to the first that has a directory of the package's name, which is where
Node's own walk stops. When that directory holds a `package.json`, the plugin is imported from it,
resolved as Node's `import` resolves it: through its `exports` with the conditions Node's `import`
matches (`node`, `import`, `module-sync`, and any `--conditions` given on Node's command line or in
`NODE_OPTIONS`), else its `main`. Only when the walk finds no such directory, or one with no
`package.json` (what an interrupted or pruned install leaves), is the plugin imported from where
the CLI is installed — what a CLI run by `pnpm dlx` or installed globally finds the plugins
installed beside it with. So a CLI run from anywhere loads the plugin the project pinned, and the
config means the same under every way of running it. A package the workspace holds but that cannot
be imported fails there (exit 3) with the reason — an `exports` map with no entry for the
specifier, an entry file that is not there, a module it imports that is not installed — because
the install the project pinned is the one to fix. Neither having it fails the same way, naming
both places; a package the CLI holds that fails to import gives the import's own reason.

The walk reads `node_modules` alone, so a workspace root that is itself the plugin's package is
not found by its own name, as Node's self-reference would find it: name its entry by path
(`./dist/index.js`) instead.

### 5.3 Meaning of Array Order

| Array | Meaning of order |
|---|---|
| `languages` | Order is meaningless (unless extensions collide) |
| `frameworks` | Order is meaningless (unless decorator names etc. collide; on collision, config order wins) |
| `effects` | **Order is priority** (effect-plugin §5.1 first-match-wins) |

Earlier entries in `effects` have higher priority. Placing a project-specific plugin first gives it priority over standard plugins.

### 5.4 `pluginOptions`

Opaque per-plugin configuration. Of the plugins that ship with Aburi, two read an option:

| Plugin | Option | What it names |
|---|---|---|
| `effects-prisma` | `clientModules` | the modules a Prisma client generated to a custom path is imported from, each a module specifier ([`effect-plugin.md`](./effect-plugin.md) §9.1) |
| `effects-fetch` | `requestFunctions` | the workspace's own functions that send a request, such as the one a generated API client calls, each with where a call spells its URL and its method (effect-plugin.md §8.1) |

A value of any other shape refuses the plugin at startup (exit 3), and each plugin's README describes its option. The other options are third-party plugins'.

```jsonc
{
  "effects": ["@myorg/aburi-effects"],
  "pluginOptions": {
    // keyed by the manifest name of @myorg/aburi-effects
    "effects-myorg": { "queues": ["billing", "mail"] }
  }
}
```

- Keys are plugin manifest names
- Values are arbitrary JSON values interpreted by the plugin (the Aburi core does not inspect their contents). The core hands every plugin the whole config (`config` on the extraction and classification contexts), and a plugin reads the value under its own manifest name
- Each plugin is responsible for validating its options and documenting their schema
- A key that is not the manifest name of a plugin the scan loaded — a misspelling, or a plugin none of `languages` / `frameworks` / `effects` enables — is a warning, one per key in config order, naming the key and the plugins that did load. The exit code is the one the run would have had without the key. The loaded plugins are the manifest names the registry holds once the plugins are loaded, so the `hint-<name>` plugin of each `frameworkHints` entry (§8.3) counts as loaded (it is listed under `loaded:`; its key is the next bullet's case), and a plugin loaded by package id or path matches only under its manifest name
- A key that names the `hint-<name>` plugin of a `frameworkHints` entry is a warning too, in the same config order: Aburi builds that plugin from the entry and it reads no options, so the line names the entry its rules belong in
- `aburi diff` says each line of either kind once, without a side label, because by default both of its scans load the head's config and plugin set ([`cli-spec.md`](./cli-spec.md) §5.6). Under `--base-config`, when the two configs differ, each scan says its own config's lines under its side's label

## 6. `components`

Overrides the logical component boundaries of a monorepo.
When not specified explicitly, the core Component autodetect infers them from `pnpm-workspace.yaml`, `package.json` `workspaces` and nx's `project.json` files, with `turbo.json` as a hint ([`component-detect.md`](./component-detect.md) §3), and from the workspaces each loaded language plugin's detectors find, such as a Cargo or uv workspace (component-detect.md §6).

```jsonc
{
  "components": [
    {
      "id": "billing",
      "name": "Billing",
      "roots": ["apps/billing", "packages/billing-domain"],
      "publicApi": [
        "apps/billing/src/routes/**",
        "ts:packages/billing-domain/src/index.ts#Invoice"
      ],
      "frameworks": ["nestjs"]
    }
  ]
}
```

Each field has the same shape as [`ir-schema.md`](./ir-schema.md) §4. **However, `languages` and `name` may be omitted on the config side.** Autodetect fills in neither: an omitted `name` is the entry's `id`, and an omitted or empty `languages` is `["ts"]`. In the schema, both are required on the IR Component; the config Component is lenient.

A `publicApi` entry is carried into the IR as written, in NFC, so one the IR schema refuses is refused here, with exit 2 naming the component, before anything is scanned: an entry holding a backslash, which this schema admits and the IR's does not. An entry holding `#` that is not a Symbol id, `<language>:<path>#<name>`, is refused with it: no path the IR records holds a `#`, so it is a Symbol id written without its language, or misspelled, and no glob. A root the IR cannot record is refused the same way. An entry that starts with `!` (but not `!(`) takes the files it matches out of what the list's other globs match, whatever their order, as a `!` pattern of `testFiles` does (§4.1), and leaves a file the list names by its path: `["src/**", "!src/internal/**"]` makes every file under `src/` public but those under `src/internal/`, and a list of `!` entries alone makes none public. The list's order and repeats are not carried: the IR holds its entries sorted, each once ([`ir-schema.md`](./ir-schema.md) §1), so reordering it, or naming an entry twice, changes nothing a diff can see.

`frameworks` holds framework ids (`nestjs`, what a plugin's `provides.frameworks[]` or the
detector names), not plugin names. A value that is a plugin's own name (`framework-nestjs`),
of a loaded plugin or a first-party one, is kept as written and reported on stderr with the
id that plugin provides, or with the advice to remove it when that plugin provides none: the
schema admits it, since a framework hint's name is an id that may carry a hyphen.

A non-empty list also decides which framework plugins read the Component's files
(lang-plugin.md §5.2.1). A plugin is left out when every framework it provides is one the
detector records (Aburi's own table, or a loaded plugin's `frameworkDetection`, extension-vocab
§3.6), none of them is in the list or implied by a value that is (`nextjs`, `react-router` and
`remix` each imply `react`, `nuxt` implies `vue` and `nitro`, `sveltekit` implies `svelte`, and a
loaded plugin's entry can say what its framework implies, as one for `gatsby` would `react`), and
the list does not name the plugin itself. A plugin providing no framework, or any
id the detector never records, and every `frameworkHints` entry, still read every file. Leaving
`frameworks` out, or empty, leaves every configured plugin on. Under a `package.json` nested below
a root of the Component, the frameworks that manifest's dependencies name decide instead.

A value that the detector never records, no loaded plugin provides, no loaded language plugin's
workspace detector lists (extension-vocab §3.7) and no plugin is named, such as a typo (`reactjs`)
or a package's name (`next`), is kept in the IR as written, since a list may
describe frameworks no plugin reads. But in a non-empty list such a value switches off the plugin
of the framework it was meant to name, so where the list leaves a loaded plugin out, stderr names
the value and every plugin the list leaves out.

### 6.1 Merge Rules

Components explicitly declared in the config **replace** the autodetect results as a whole (no merging):

- A non-empty `components[]` → autodetect does not run at all; the IR holds exactly the declared Components, and a package the list leaves out is in none. `aburi scan` names, on stderr, each workspace package the list leaves out that the IR has Symbols from, with their count ([`cli-spec.md`](./cli-spec.md) §5.6): a list `aburi init` wrote stops covering the workspace the moment a package is added, and nothing else would say so. A package whose files `ignore` leaves out gives the IR no Symbols, so leaving one out on purpose is said that way. A package a declared root lies inside is not named either: declaring part of it says the rest is left out on purpose
- An absent or empty `components[]` → the autodetect result is adopted as-is

No ad-hoc merge is provided for "I only want to tweak part of the autodetect result". Once one component is declared, every component the IR should hold must be written out explicitly.

## 7. `suppress` / `keep` (drop-list Extension)

```jsonc
{
  "suppress": ["myLogger", "metrics", "tracer"],
  "keep": ["myLogger.audit", "@Transaction"]
}
```

- `suppress[]`: identifier prefixes. Excludes all of `myLogger.*` from effects/calls, and a member read or written without a call the same way: `process.env.NODE_ENV` excludes that variable's reads
- `keep[]`: identifier prefixes kept though the core or a plugin would drop them. A leading `@` is ignored, so `@Transaction` keeps every `Transaction.*` call and `@console` keeps `console.*`

Follows the evaluation order of drop-list §6.1 / §6.2 / §7 (keep > suppress > plugin > core).

## 8. `frameworkHints` (Tier 3 Plugin)

A mechanism to declaratively add framework Boundary recognition and extKind mapping with no code at all.
The concrete form of the Tier 3 plugin of extension-vocab §11.3.

```jsonc
{
  "frameworkHints": [
    {
      "name": "acme-framework",
      "decorators": {
        "AcmeController": {
          "boundary": true,
          "extKind": "framework:acme:controller",
          "derivedBy": "framework-hint:acme:controller"
        },
        "AcmeInternal": {
          "boundary": false,
          "drop": true
        }
      },
      "classNamePatterns": {
        "*Handler": {
          "extKind": "framework:acme:handler"
        }
      }
    }
  ]
}
```

### 8.1 `decorators`

Keys are decorator names (the `AcmeController` part of the decorator `@AcmeController`).
A key matches the decorator's leaf name, so `@acme.AcmeController()` meets `AcmeController` too; imports are not read, so a decorator renamed on import is not recognized.
A rule applies to any Symbol carrying the decorator, a method as well as a class.
Fields of each value:

| Field | Effect |
|---|---|
| `boundary` | Overrides `Decorator.boundary` with this value, on the decorator the rule matched |
| `extKind` | Sets `Symbol.extKind` for Symbols carrying this decorator |
| `derivedBy` | Appended to `Symbol.derivedBy[]` as one entry. A value holding `;` is a config error (exit 2) naming the hint and the rule: a classification hands its entries to the core joined with `;` (lang-plugin.md §5.2.3), so the value would be split into entries the hint does not own |
| `drop` | Category-B drop of Symbols carrying this decorator |

All are optional.

### 8.2 `classNamePatterns`

Keys are class-name globs (`*Handler`, `*Service`, `Abstract*`): `*` matches any run of characters, `?` exactly one, and every other character itself.
A pattern is matched against the whole of a class's own name (`Outer.OrderHandler` is matched as `OrderHandler`), and against classes only.
Values take the same fields as decorators (`extKind`/`derivedBy`/`drop`; `boundary` is decorator-only).

### 8.3 Automatic Ad-hoc Plugin Conversion

Each `frameworkHints` entry is internally registered as a single ad-hoc plugin:

```
name: hint-<name>
version: 0.0.0
type: framework
provides.extKindPrefixes:  each extKind value's namespace with "hint:" prepended, the outermost only
provides.derivedByPrefixes: each derivedBy value's namespace, as written, the outermost only
provides.frameworks: [<name>]
```

The registry reserves `framework:hint` (extension-vocab §5.1), and admits a namespace under it only through the path that registers these manifests; a plugin listed in `frameworks` still cannot declare one.

#### 8.3.1 Namespace Isolation via Automatic `hint:` Prefixing

The user-written `extKind: "framework:acme:controller"` is internally transformed into **`framework:hint:acme:controller`**.
This avoids:

- Collision accidents on the `framework:acme` prefix when an `@aburi/framework-acme` plugin is already installed
- frameworkHints later breaking an existing plugin

The `hint:` prefixing is done transparently by the core, so users keep writing `extKind: "framework:acme:controller"`. It appears in the generated IR and Markdown as `framework:hint:acme:controller`.

Example: `extKind: "framework:acme:controller"` → internally `framework:hint:acme:controller` → `extKindPrefixes: ["framework:hint:acme"]` is inferred automatically.

A value's namespace is the value without its last segment, or the value itself where it has one segment, as a `derivedBy` of `acme` may. Where one entry's values differ in depth, a namespace under another of the same list is left out, since the outer one already owns it: `framework:acme:controller` beside `framework:acme:job:cron` infers `["framework:hint:acme"]`.

Users never need to think about prefix declarations.

#### 8.3.2 Where the rules run

Each ad-hoc plugin is a framework plugin like any other, placed after every plugin listed in `frameworks`, in `frameworkHints` order.
Since the first framework plugin to classify a Symbol wins (lang-plugin.md §5.2.1), a Symbol that a configured plugin recognizes keeps that plugin's classification, boundary flags included, and the hint applies to the rest.

Within one entry, decorator rules come first, in the order the decorators are written on the Symbol, then `classNamePatterns` in config order.
The first `extKind` among the rules that apply is the Symbol's, every `derivedBy` is appended, and each `boundary` overrides the decorator it was written for.

`drop` is not a classification, so it does not depend on who won.
Every framework plugin is asked for a drop after the core's shape rules and before the language plugin's (drop-list §6.3), and a Symbol a `drop: true` rule applies to is dropped with the `dropReason` `frameworkHints "<name>": @<decorator>` or `frameworkHints "<name>": class <pattern>`.
A Symbol with a boundary decorator is kept, as it is from every Category-B rule.

### 8.4 Collisions

- Multiple entries with the same `name` → config validation error
- Two entries whose owned prefixes are equal or nested → the registry refuses the later one at startup (extension-vocab §6.1). An entry owns its extKind without the last segment, under `framework:hint:`: `framework:acme:controller` owns `framework:hint:acme`, so two three-segment extKinds of one vendor collide, while `framework:acme:sub:x` (owning `framework:hint:acme:sub`) and `framework:acme:other:y` do not
- A plugin listed in `frameworks` already owns a namespace an entry derives (a `derivedBy` prefix) → the registry refuses the entry at startup
- The entry's `name` is registered as a framework id, so one equal to an id a loaded plugin declares in `provides.frameworks` (`nestjs` beside `framework-nestjs`) → the registry refuses the entry at startup. Listing a plugin that declares the id refuses an entry that loaded until then
- The `name` `core` or `aburi`, both reserved (extension-vocab §5.1) → the registry refuses the entry at startup

A refused entry is a config error (exit 2) naming the entry, since the entry is what the reader has to change.

## 9. `output`

```jsonc
{
  "output": {
    "dir": ".aburi",
    "format": "both",
    "compact": false,
    "mermaid": true,
    "emoji": true
  }
}
```

- `dir` (default `".aburi"`): output destination for IR/Markdown. It fills the same slot as
  `--output-dir`, which wins when both are given, and it resolves against the working
  directory exactly as that flag does — so writing the default `".aburi"` explicitly changes
  nothing, which is what a schema `default` has to mean: the `.gitignore` a run gives the
  default directory when it creates it ([`cli-spec.md`](./cli-spec.md) §5.3) goes by the place,
  not by whether the config spelled it out. An absolute value names one
  directory from wherever the command is run.

- `format` (default `"both"`): what `aburi scan`, `aburi watch` and `aburi diff` write — `"json"`
  the IR and `diff.json`, `"md"` `workspace.md`, the component pages and `diff.md`, `"both"` all
  of them. It stands in for the format flags when the command line gives none of them: `--format`,
  and the `--no-md` and `--no-json` of `aburi scan` and `aburi watch`, decide on their own whenever any of them is given,
  so `"format": "json"` with `--no-json` writes the Markdown alone rather than nothing. A scan the
  CLI runs for its own reading — each side of `aburi diff <base>..<head>`, the one `aburi explain`
  runs when it finds no IR — writes the IR whatever this says, and so does each scan the MCP
  server runs ([`mcp-server.md`](./mcp-server.md)), which writes both.
- `compact` (default `false`): `true` writes the IR and `diff.json` on one line, without
  indentation. The keys are in the same canonical order either way, so the two forms hold the same
  document and differ only in whitespace. `--compact` and `--no-compact` win over it.
- `mermaid` (default `true`): `false` leaves the Mermaid graph out of `workspace.md`'s Component
  dependencies, which then holds the list of dependencies alone, without the `Fallback list:`
  label that introduces it beside a graph ([`markdown-projection.md`](./markdown-projection.md)
  §4.2). For a renderer that shows a Mermaid block as raw text. No other page draws a graph.
- `emoji` (default `true`): `false` writes each section heading of `diff.md` in words alone
  (`## API changes` for `## ⚠ API changes`), and every place the report stands a section's emoji
  for the section names it instead: the Overview's first column, and the count of dropped changes
  in Generated files ([`markdown-projection.md`](./markdown-projection.md) §6.1). The ⚠ of a
  confidence badge and of a warning note, the ℹ of a note and the ⚡ of `⚡async` stay: they are
  marks that say something, not a section's emoji.

No flag stands for `mermaid` or `emoji`: they are a choice about where the Markdown is read,
which is the project's, not the run's.

## 9.1 `diff`

```jsonc
{
  "diff": {
    "nameSignatureThreshold": 0.75,
    "failOn": ["removed", "effect-added:db.write", "changed:>50"],
    "failOnScope": ["non-test", "exported"]
  }
}
```

- `nameSignatureThreshold` (default `null`): the score a renamed or moved Symbol must reach in
  stage 4 of the diff, the stage that pairs on name and signature
  ([`diff-algorithm.md`](./diff-algorithm.md) §3.4.4). `null` keeps the automatic threshold,
  which follows the head's member name: 1 for one token, 0.95 for two, 0.85 for more. A number
  replaces it for every name
- From `0` to `1`, in hundredths: `0.75` and `0.8` load, `0.755` is `config-invalid` naming
  `/diff/nameSignatureThreshold`, what was written and the hundredths either side (`use 0.75 or
  0.76`). The diff compares scores as exact fractions, and a value it
  would have to round is refused rather than applied as something else. The schema cannot say
  it: a `multipleOf: 0.01` is decided by dividing in binary floating point in Ajv and in
  Python's `jsonschema`, which then reject `0.29`, so the loader checks it after the schema
- Lower pairs more renames and risks pairing unrelated Symbols; higher does the opposite. At
  `0.5` or below two members sharing no word can pair, and stage 4 compares every pair of
  Symbols of a kind to find them; a threshold that leaves more than 1,000,000 candidate pairs is
  refused, exit 2, rather than left to exhaust the heap
- Stage 3's bar for logic that names nothing, and the rules that skip a one-word name or a
  Symbol with no signature, do not move with it
- `aburi diff` reads it from the config discovered from the working directory, or the one
  `--config` names (the one ref mode's scans read), with refs or with `--base` / `--head` files
  alike, and records it in `diff.json` as `matching.nameSignatureThreshold` and in `diff.md`
  under the Summary

No CLI flag mirrors `nameSignatureThreshold`, for `minParsedFileRatio`'s reason (§10.1): how
renames are paired is a property of the workspace, and a CI run reproduces it only if the config
says it.

- `failOn` (absent by default): the gate `aburi diff` exits 3 on, each entry a value `--fail-on`
  takes ([`cli-spec.md`](./cli-spec.md) §6.7). An entry `--fail-on` would refuse is a config
  fault that names it, and so is an empty list, which would read as a gate and check nothing. The
  schema holds an entry only to being a string: the grammar grows with the CLI, and an editor's
  copy of the schema would refuse a token it has not heard of
- `failOnScope` (absent by default): what the gate counts, `non-test`, `exported` or both, as
  `--fail-on-scope` says it. There is no `all`: leaving the key out says it
- `--fail-on` and `--fail-on-scope` each take the place of their key
- A diff of two refs reads both keys from the base revision's config, and the head's only where the
  base sets no `failOn`, so a change is not judged by a gate it edits
  ([`cli-spec.md`](./cli-spec.md) §6.7.1). A gate that leaves test code out takes the base's
  `testFiles` (§4.1) with them. Every other key of the config is still the head's, and a change to
  one that decides what a scan holds is warned about
- `aburi scan`, `aburi watch` and `aburi serve` read neither

## 10. `strict`

```jsonc
{ "strict": true }
```

- Default: `true`
- When `true`, a plugin emitting vocab not declared in its manifest is an extraction-time error: the run stops at the first one and exits 3, naming the plugin, the value and where it was emitted
- When `false` (= making the equivalent of `aburi scan --discover` permanent), it is a warning only and execution continues; `aburi scan` writes every such value to `aburi-vocab-discovered.json` ([`extension-vocab.md`](./extension-vocab.md) §11.5.1), and `aburi diff` lists them on each scan's incident report

"Declared" means claimed by the plugin that emitted it, directly or through a prefix it owns: an id another plugin owns is as undeclared as one nobody does. The core effect ids ([`ir-schema.md`](./ir-schema.md)) belong to no plugin and pass whoever emits them. An extKind is charged to the framework plugin that assigned it, or to the language plugin when no framework replaced its own. The `derivedBy` entries of a framework plugin's classification are undeclared where none of them falls under a prefix the plugin owns ([`extension-vocab.md`](./extension-vocab.md) §6.3).

The default is `true` in CI and outside it alike; use `false` or the CLI's `--discover` when you want discovery in local development.

When both are specified, the CLI flag overrides the config.

## 10.1 `minParsedFileRatio`

```jsonc
{ "minParsedFileRatio": 0.9 }
```

- Absent by default, and absent means no floor rather than a floor of zero
- Range `0 < r <= 1`; a floor of `0` is refused because nothing can fall below it, and a config
  key that cannot change an outcome is a policy that lies
- `aburi scan` exits `3` when `parsedFiles / totalFiles` is **below** it — `<`, not `<=`, so
  exactly the floor passes
- Counts every skip reason, not `parse-timeout` alone: which reason produced the loss decides the
  fix, not whether coverage collapsed

Independent of this key, a scan that discovered nothing, or parsed nothing of what it discovered,
exits `3` — see [`cli-spec.md`](./cli-spec.md) §5.7. The floor is only about the ground between
that and a clean run, which is where the answer depends on the repository.

No CLI flag mirrors it. A coverage floor is a property of the workspace rather than of one
invocation, and a flag would need the key in the config anyway for the CI run to be reproducible.

## 10.2 `classifyTimeoutMs`

```jsonc
{ "classifyTimeoutMs": 200 }
```

- Default `50`; an integer from `10` to `5000`
- The per-call budget for an effect plugin's `classify()` and `dropsCall()`, one value shared by
  every plugin
- A call that runs past it keeps its answer: the overrun is recorded in
  `stats.effectClassifyTimeouts[]` and counted in one warning, and nothing else in the Document
  changes ([`effect-plugin.md`](./effect-plugin.md) §5.1.1). Raise it to 200-500 for an effect
  plugin that parses SQL or runs heavy regular expressions

## 10.3 `lsp`

```jsonc
{
  "lsp": {
    "enabled": false,
    "servers": {
      "ts": { "command": "typescript-language-server", "args": ["--stdio"] }
    }
  }
}
```

- Optional LSP enrichment, off by default. `lsp.enabled` is the master switch; `false` makes the
  pass a no-op whatever `servers` holds, and so does a language with no `servers` entry
- `lsp.servers` is keyed by a loaded language plugin's language id (`ts` for
  `@aburi/lang-typescript`, which covers `.js` / `.jsx` / `.tsx` too). A key that names no loaded
  plugin is never looked up, and the scan warns about it
- Each server entry takes `command` (required), `args`, `initializeTimeoutMs`,
  `requestTimeoutMs`, `fileBudgetMs`, `concurrency` and `initializationOptions`, the last
  forwarded to the server verbatim
- `--lsp` / `--no-lsp` on `aburi scan`, `aburi watch` and `aburi serve` override `lsp.enabled` (§11)

[`lsp-enrichment.md`](./lsp-enrichment.md) §12 is the full reference: the defaults, what each
budget bounds and how a missing or failing server falls back.

## 10.4 `matchEndpoints`

```jsonc
{ "matchEndpoints": false }
```

- Default `true`
- Whether the scan matches the requests effect plugins report to the routes framework plugins
  declare, recording on each request the Symbols that serve it and drawing a `via: "http"`
  Dependency to each ([`endpoint-matching.md`](./endpoint-matching.md) §6). `false` matches
  nothing; the routes and the requests themselves are recorded either way
- Turn it off for a workspace of services whose paths overlap without one calling the other, where
  every `/health` would otherwise reach every other

## 11. Overrides from the CLI

Config values can be overridden by CLI flags:

| CLI flag | Config overridden |
|---|---|
| `--ignore <glob>` | Appended to `ignore[]` |
| `--respect-gitignore` / `--no-respect-gitignore` | `respectGitignore` |
| `--strict` / `--no-strict` | `strict` |
| `--discover` | Equivalent to `strict: false` |
| `--lsp` / `--no-lsp` | `lsp.enabled` ([`lsp-enrichment.md`](./lsp-enrichment.md) §12) |
| `--output-dir <path>` | `output.dir` |
| `--fail-on <spec>` | `diff.failOn`, the whole list |
| `--fail-on-scope <scope>` | `diff.failOnScope`; `all` for none |

See [`cli-spec.md`](./cli-spec.md) for details.

## 12. autodetect

What Aburi infers when the config leaves it out:

```
Determining the workspace root:
  - Location of the .git directory (or the nearest one when inside a subdirectory)
  - pnpm-workspace.yaml / package.json workspaces / turbo.json / nx.json, and the other markers of component-detect §2.1

Monorepo detection:
  - Infer components[].roots from the manifests above

Language detection:
  - Determine languages per component from extension frequency

Framework detection:
  - Look for nestjs / next / react / express etc. in package.json dependencies, into components[].frameworks
```

Plugins are not inferred. `aburi scan` loads exactly the plugins `languages` / `frameworks` /
`effects` name, so with no config, or one naming no language plugin, it exits 2 and names
`aburi init` ([`cli-spec.md`](./cli-spec.md) CL6). `aburi init` runs the detection above and
writes it down, mapping each detected language and framework, and each library an effects plugin
classifies, to the first-party plugin for it (§13).

## 13. Output of `aburi init`

`aburi init` writes the autodetect results out as `aburi.json`. Example:

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.config.v1.json",
  "languages": ["lang-typescript"],
  "frameworks": [],
  "effects": ["effects-prisma"],
  "components": [
    { "id": "billing", "name": "Billing", "roots": ["apps/billing"], "languages": ["ts"], "frameworks": [] },
    { "id": "shared",  "name": "Shared",  "roots": ["packages/shared"], "languages": ["ts"], "frameworks": [] }
  ],
  "lsp": {
    "enabled": false,
    "servers": { "ts": { "command": "typescript-language-server", "args": ["--stdio"] } }
  }
}
```

`lsp` names the server of each language plugin written that has a known one, and stays off whether or not `init` found it installed ([`lsp-enrichment.md`](./lsp-enrichment.md) §12.4): turning LSP on is the project's decision, made once for every environment whose scans are compared. The TypeScript server is typescript-language-server, as above, beside a TypeScript that ships `lib/tsserver.js`; beside TypeScript 7 or later, or none, it is TypeScript's own, `{ "command": "tsc", "args": ["--lsp", "--stdio"] }`.

`languages` names the plugin of each language the Components record that has one: `lang-typescript` for `ts`, `tsx`, `js`, `jsx`, `vue` and `svelte`, `lang-python` for `py`, `lang-go` for `go`, `lang-rust` for `rs`. A language with none is reported on stdout instead, and written into no ref.

`init` fills in the language and framework plugin refs it has a mapping for, and `effects` from the dependencies the manifests at the workspace root and at each Component's roots declare, in any of `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies`:

| Dependency | `effects` entry |
|---|---|
| `@prisma/client` | `effects-prisma` |
| `drizzle-orm` | `effects-drizzle` |
| `kysely` | `effects-kysely` |
| `typeorm`, `@nestjs/typeorm` | `effects-typeorm` |
| `mongoose`, `@nestjs/mongoose`, `@typegoose/typegoose` | `effects-mongoose` |
| `pg`, `pg-pool`, `@neondatabase/serverless`, `postgres`, `mysql2`, `mysql`, `better-sqlite3`, `sqlite3`, `sqlite` | `effects-sql` |
| `mongodb` | `effects-mongodb` |
| `knex` | `effects-knex` |
| `sequelize`, `@sequelize/core`, `sequelize-typescript`, `@nestjs/sequelize` | `effects-sequelize` |
| `kafkajs`, `@confluentinc/kafka-javascript`, `amqplib`, `amqp-connection-manager` | `effects-messaging` |
| `@supabase/supabase-js`, `@supabase/ssr`, `@supabase/auth-helpers-nextjs`, `@supabase/auth-helpers-react`, `@supabase/auth-helpers-remix`, `@supabase/auth-helpers-sveltekit`, `@supabase/postgrest-js`, `@supabase/storage-js`, `@supabase/functions-js`, `@supabase/realtime-js`, `@nuxtjs/supabase` | `effects-supabase` |
| any `@aws-sdk/client-*`, `@aws-sdk/lib-dynamodb`, `@aws-sdk/lib-storage`, `aws-sdk` | `effects-aws` |
| `stripe`, `@stripe/stripe-js`, `@stripe/react-stripe-js` | `effects-stripe` |
| `socket.io`, `socket.io-client` | `effects-socketio` |
| `nodemailer`, `@nestjs-modules/mailer`, `resend`, `@sendgrid/mail`, `postmark`, `mailgun.js` | `effects-mail` |
| `bullmq`, `@taskforcesh/bullmq-pro` | `effects-bullmq` |
| `ioredis`, `iovalkey`, `redis`, `@redis/client`, `@upstash/redis` | `effects-redis` |
| `@nestjs/event-emitter`, `eventemitter2`, `@nestjs/cqrs` | `effects-nest` |
| `@trpc/client`, `@trpc/react-query`, `@trpc/next`, `@trpc/tanstack-react-query` | `effects-trpc` |
| `axios`, `@nestjs/axios` | `effects-axios` |
| `undici`, `node-fetch`, `cross-fetch`, `ofetch`, `hono`, `openapi-fetch`, `oazapfts`, `@oazapfts/runtime`, `got`, `ky`, `ky-universal` | `effects-fetch` |
| `pino`, `pino-http`, `nestjs-pino` | `effects-pino` |
| `winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston` | `effects-winston` |
| `@opentelemetry/api`, `@opentelemetry/api-logs` | `effects-otel` |
| `@types/node`, `fs-extra`, `graceful-fs`, `execa`, `zx`, `cross-spawn`, `dotenv`, `ws`, `isomorphic-ws` | `effects-node` |

Each names a package an effects plugin's import gate reads, so a plugin is written where the manifests declare a library it classifies or drops the calls of: a NestJS service that depends on neither an event emitter nor `@nestjs/cqrs` gets no `effects-nest`. `hono` is there for its client, `hono/client`, which is part of the server's own package. A declared dependency is not a call, so a library a root `devDependencies` entry or a test alone names still gets its plugin. The other modules `effects-prisma`'s gate reads, a driver adapter, a client extension and a generated client, are installed beside `@prisma/client`, so they need no entry of their own. The global `fetch` is the runtime's, which no manifest declares, so `init` also writes `effects-fetch` where it writes `framework-next`, `framework-nitro`, `framework-react-router`, `framework-sveltekit` or `framework-astro`, whose server code requests other services through it. Node.js is in no manifest either, so `init` writes `effects-node` beside the same five and `framework-express`, `framework-fastify`, `framework-koa` and `framework-nestjs`, whose code runs on it, and where a manifest declares its types. Any other workspace that calls only the global `fetch` gets no `effects-fetch` from `init`: listing it is the user's call, as it is for every plugin. The components it writes are the whole set from then on (§6.1), so a package added later is in none until it is added to them.

## 14. Verifiable Properties

| ID | Input | Expectation |
|---|---|---|
| C1 | A config that is only `{}` | Valid; `aburi scan` exits 2, saying no language plugin is configured |
| C2 | `effects` is an empty array | No effect classification; everything remains in calls |
| C3 | `effects: ["effects-prisma", "effects-stripe"]` | Classification is evaluated in order |
| C4 | Two entries with the same component id | Config validation error |
| C5 | The same callee in both `keep` and `suppress` | keep wins (drop-list §7) |
| C6 | Two `frameworkHints` entries with the same name | Config validation error |
| C7 | Prefixes auto-inferred from `frameworkHints` extKind values | Registered in the registry |
| C7a | The §8 example on a class decorated `@AcmeController()` and a class named `OrderHandler` | `extKind` `framework:hint:acme:controller` with `boundary: true` on the decorator, and `framework:hint:acme:handler` |
| C7b | `"AcmeInternal": { "drop": true }` on a class decorated `@AcmeInternal()` | `dropped: true`, `dropReason` `frameworkHints "acme-framework": @AcmeInternal` |
| C7c | `frameworks: ["framework-nestjs"]` and `"*Handler"` on a NestJS `@Controller()` class named `UsersHandler` | NestJS's classification; the hint applies only to classes no configured plugin recognized |
| C7d | Two entries writing `framework:acme:a` and `framework:acme:b` | Exit 2 naming the second entry |
| C8 | Extracting undeclared vocab with `strict: false` | Warning only; recorded in `.aburi/aburi-vocab-discovered.json` |
| C9 | Passing CLI `--strict` | Overrides config `strict: false` |
| C10 | A `pluginOptions` key that names no loaded plugin, misspelled (`effects-prsima` beside `effects: ["effects-prisma"]`) or not enabled; and, alongside, a loaded plugin's name and the `hint-acme` of a `frameworkHints` entry named `acme` | Exit code unchanged; one warning per key, in config order: `pluginOptions["effects-prsima"] names no loaded plugin (loaded: lang-typescript, effects-prisma, hint-acme).` for the unmatched one, `pluginOptions["hint-acme"] names the plugin built from the frameworkHints entry "acme", which takes no options; write its rules in that entry.` for the hint plugin's. Nothing for the loaded plugin's name |
| C11 | `minParsedFileRatio` omitted, and a scan that parsed some files and lost others | Exit 0 |
| C12 | `minParsedFileRatio: 0.9`, and a scan that parsed half the files it found | Exit 3, naming both counts and the floor |
| C13 | `minParsedFileRatio` equal to the ratio the scan achieved | Exit 0 |
| C14 | `minParsedFileRatio: 0` | Config validation error |
| C15 | `languages: ["<absolute path to a plugin file>"]`, on any platform, with spaces, `#` or `%` in the file name | Loads that file, wherever the workspace root is |
| C16 | On Windows, `languages: ["./ok.mjs"], effects: ["/opt/plugins/x.mjs"]` (no drive) | Exit 2, naming the drive to add; `./ok.mjs` is not imported either |
| C17 | On Windows, `languages: ["C:plugins/x.mjs"]` (drive, no root) | Exit 2, suggesting `C:/plugins/x.mjs` |
| C18 | On POSIX, `languages: ["C:/plugins/x.mjs"]` | Exit 2, saying the platform has no drive C: |
| C19 | One object naming a key twice, at any depth — `{ "ignore": ["a/**"], "ignore": ["b/**"] }` — including inside a `pluginOptions` value, where the first is lost the same way; or naming `__proto__` at all, which the parser assigns instead of defining, so it never becomes a key the schema can see | Config validation error naming the key, the object and the line |
| C20 | `languages: ["ts"]`, or `frameworks: ["nestjs"]` | Exit 2 before any plugin is imported, naming `lang-typescript` or `framework-nestjs` |
| C21 | `components: [{ …, "frameworks": ["framework-nestjs"] }]` | Exit 0; stderr names the component and suggests `nestjs`; the IR carries `framework-nestjs` |
| C21a | `components: [{ …, "frameworks": ["lang-typescript"] }]`, a plugin that provides no framework | Exit 0; stderr says to remove it or write the component's framework id. The same for `effects-prisma` or `lang-python`, loaded or not |
| C21b | `frameworks: ["framework-next", "framework-react"]` and `components: [{ …, "frameworks": ["reactjs"] }]`, or `["next"]`; the same with `["react", "graphql"]` | Exit 0; stderr names the value and both plugins, in config order; for the third, `graphql` and `framework-next` alone |
| C21c | The same plugins and `["nextjs", "vue"]`; `framework-react` alone and `["react", "graphql"]`; a `frameworkHints` entry `acme-rpc` and `["react", "acme-rpc"]` | Exit 0, and stderr says nothing of the list |
| C22 | A config that opens with one byte order mark (U+FEFF) | Loads as without it; a key named twice is reported at the column an editor shows. Two of them, or one after the first character, is `config-parse-failed` naming `InvalidSymbol` and its offset |
| C23 | `components: [{ …, "publicApi": ["src\\index.ts"] }]` | Exit 2 naming the component and the entry |
| C23a | `components: [{ …, "publicApi": ["src/z/**", "src/a/**", "src/z/**"] }]` | The IR's Component holds `["src/a/**", "src/z/**"]`; a diff against the same config with the list as `["src/a/**", "src/z/**"]` reports no Component change |
| C23b | `components: [{ …, "publicApi": ["src/index.ts#Invoice"] }]`; `["ts:src/index.ts#Invoice"]` | Exit 2 naming the component and the entry; carried as written |
| C24 | `testFiles` omitted, over `src/a.test.ts`, `src/__tests__/b.ts`, `test/c.ts`, `tools/.harness/test/d.ts` and `src/testing.ts` | Every Symbol of the first four carries `inTestFile: true`; the last file's carry no key |
| C24a | `testFiles` omitted, over `shop/test_models.py`, `shop/models_test.py`, `conftest.py`, `shop/tests.py`, `shop/latest.py` and `shop/contest.py`; `store/db_test.go`; `core/benches/parse.rs` and `core/src/parser/tests.rs` | Every Symbol carries `inTestFile: true` but those of `shop/latest.py` and `shop/contest.py` |
| C25 | `testFiles: ["src/order.ts"]` | Only that file's Symbols carry the key: the default list no longer applies |
| C25a | `testFiles: ["...", "src/order.ts"]`, the two in either order, and `testFiles: ["...", "!tools"]` | The first marks every file C24 marks and `src/order.ts`; the second marks those of C24 but `tools/.harness/test/d.ts` |
| C25b | `testFiles: ["...", "!..."]` | Exit 2, `config-invalid`, naming `/testFiles/1`, the value and that a list leaves the default out by not writing `"..."`. A Component root holding a backslash is reported the same way, with the value and the separator a path takes |
| C26 | `testFiles: []` | No Symbol carries the key, and every fingerprint is the one the default list gives |
| C27 | `testFiles: ["test", "src/__mocks__/"]` | The Symbols of `test/helpers.ts` and `src/__mocks__/db.ts` carry the key; those of `tools/test/run.ts` do not, as neither pattern starts with `**/` |
| C27a | `testFiles: ["/test"]`, `testFiles: ["**/test/**", "!/tools"]`, and `ignore: ["/fixtures/**"]` or `["/fixtures"]`, the last also from `--ignore` | What each gives without the `/`: C27's `test`, C28's `!tools`, and no file of the root's `fixtures/` scanned, `src/fixtures/a.ts` among those that still are |
| C28 | `testFiles: ["**/test/**", "!tools"]`, and `testFiles: ["!tools/**"]` | The first marks `test/helpers.ts` and not `tools/test/run.ts`; the second marks no file |
| C29 | C24 with a plugin that drops the Symbol of `src/a.test.ts` | That Symbol carries `dropped: true` and `inTestFile: true` |
| C30 | `effects: ["@myorg/aburi-x"]` with the package in the `node_modules` of the workspace root, or of a directory above it, and not beside the CLI; `effects: ["effects-prisma"]` with a copy in each, with none in the workspace or only a directory with no `package.json`, with a workspace copy whose `exports` has no `.` entry, whose `exports` target or `main` (and no `index.js`) is not there, or whose module imports a package not installed; `effects: ["@myorg/aburi-missing"]` with neither; `effects: ["@aburi/schema/aburi.no-such-plugin.json"]`, a module the CLI's copy of the package does not have | The workspace's plugin loads; the workspace's copy; the CLI's; exit 3 with the reason, naming the workspace's copy; exit 3 naming the workspace root and the CLI's location; exit 3 with the import's own reason, naming neither |
| C31 | `aburi diff main..HEAD` whose head config names a package only the head's `node_modules` holds | The base scan loads it from there |
| C32 | `effects: ["@myorg/aburi-x"]`, its `exports` `{ "development": …, "module-sync": …, "default": … }`, with no conditions given to Node; with `--conditions development` on Node's command line, `--conditions=development`, `-C development` or `--conditions "development"` in `NODE_OPTIONS` | The `module-sync` entry loads; the `development` entry in each of the others |
| C33 | `diff: { "nameSignatureThreshold": 0.72 }`, `0`, `1` and `null` | Valid |
| C34 | `diff: { "nameSignatureThreshold": 0.855 }`, `1E-3`, `0.995`; `1.01`, `-0.01`, `"0.8"`; `diff: { "lineFuzz": 3 }` | `config-invalid`; for the first three, naming `/diff/nameSignatureThreshold` and the value as written, and saying it must have at most two decimal places: `use 0.85 or 0.86`, `use 0 or 0.01`, `use 0.99 or 1` |
| C34a | `diff: { "failOn": ["removed", "changed:>10"], "failOnScope": ["non-test", "exported"] }`; `failOn` empty, a string, or with an entry twice; `failOnScope` empty or `["all"]` | Valid; `config-invalid` for the rest |
| C35 | `output.format` `"json"`, `"md"` and `"both"` under `aburi scan` and `aburi diff` with no format flag; `"json"` with `scan --format both` and with `scan --no-json`; `"md"` with `scan --no-md` and with `diff --format both`; `"json"` under `aburi watch --diff`, then a source edited | The IR and `diff.json` alone; the Markdown alone; both; both; `workspace.md` and the pages alone; the IR alone; `diff.json` and `diff.md`; the IR and `diff.json` alone, and no `→` line for the diff |
| C36 | `output.compact: true` with no flag, and with `--no-compact`; `output.compact: false` with `--compact` | The IR and `diff.json` on one line; indented by two spaces; on one line |
| C37 | `output.mermaid: false` and `output.emoji: false` | `workspace.md`'s Component dependencies lists the dependencies with no Mermaid block and no `Fallback list:`; `diff.md`'s headings read `## Added`, `## Removed` and so on, with no emoji |
| C38 | `matchEndpoints: false`, and a request a route in the workspace matches | No `via: "http"` Dependency and no `servedBy`; the route and the request are recorded |
| C39 | One `frameworkHints` entry whose rules give the extKinds `framework:acme:controller` and `framework:acme:job:cron`, or the `derivedBy` values `acme:x:a` and `acme:y` | The entry registers, owning `framework:hint:acme`, or `acme`; both rules apply |
| C40 | A `frameworkHints` rule, a decorator's or a class-name pattern's, whose `derivedBy` is `acme;x` | Exit 2 naming the hint, the rule and the value |

## 14.1 Config Schema Compatibility Policy

The compatibility of `aburi.config.v1.json` follows the same policy as the IR schema (ir-schema.md §15).
Particularly important:

- The **contents of `pluginOptions` values** are managed by each plugin's own schema and are outside the compatibility scope of the Aburi core
- Adding fields to `frameworkHints` is non-breaking
- Changing the default values of `output.dir` / `strict` is treated as **breaking** (behavior changes in CI, so it goes to v2)

Deferred to v2, because each tightens a pattern that v1 documents validate against today:

- A `PluginRef` pattern that rejects a bare id (§5.2 rule 0 checks it at load time instead)
- A `components[].frameworks` pattern that rejects plugin names (§6 warns instead)
- `$ref`s from `components[].languages` / `.frameworks` to branded id types, so the generated
  `Config` type stops accepting plain strings there

## 15. Design Decisions

### 15.1 Why Explicit Plugin Enablement Is Adopted

There is an "implicit" alternative — scanning `node_modules` and auto-loading anything with an `aburi-plugin.json` — but it is rejected to avoid:

- A single rogue package influencing Aburi's output
- Developers struggling to trace "why is this effect appearing"
- Unpredictable vocab collisions

Explicit enablement is used uniformly. `aburi init` proposes and writes candidates from the package.json dependencies, so the manual burden is effectively zero.

### 15.2 Why Plugin Names Are Manifest Names

Using npm package names (`@aburi/effects-prisma`) alongside manifest names (`effects-prisma`) makes naming redundant. The config is more readable written with short manifest names. Aburi trying `@aburi/<name>` during npm resolution preserves the DX of official plugins.

### 15.3 Why `pluginOptions` Is an Opaque Object

Controlling each plugin's behavior is the plugin's responsibility. If the Aburi core enforced a schema, plugin evolution would slow down.

Instead, each plugin documents its own `pluginOptions` schema, and users consult the plugin docs.

### 15.4 Why `components` Merging Is Not Supported

Ad-hoc merging causes the accident where "I wrote a config, but a change in autodetect behavior silently changed the values". By standardizing on **replacement**, the behavior of a written config is predictable independently of autodetect changes.

### 15.5 Automatic Prefix Inference for `frameworkHints`

Making users hand-write `extKindPrefixes: ["framework:acme"]` is redundant and error-prone. Auto-inferring from `extKind` values lets a Tier 3 plugin come together with minimal code.

### 15.6 Why `aburi.config.ts` Is Not Adopted

- On the premise that AI consumers read the config, static JSON is overwhelmingly easier to handle
- TypeScript completion is fully achievable via JSON Schema (`$schema`) — the `biome.json` / `tsconfig.json` worldview
- The need for dynamic logic (e.g. deciding suppress via a function) is low; when needed, writing a plugin has higher reusability
