# IR Schema (`aburi.ir.v1`)

Schema definition of the Intermediate Representation (IR) emitted by Aburi.
The JSON Schema at `schema/aburi.ir.v1.json` is the single source of truth; this document states the rationale behind the design decisions.

---

## 1. File Format, Ordering, and Key Presence

- Format: JSON (UTF-8, LF), written with no byte order mark. An IR read back from a path the user
  names (`aburi diff --base/--head`, `aburi explain --ir`) may have been re-saved by PowerShell 5's
  `Out-File` or `Set-Content` under `-Encoding utf8`, which add one, so one opening the file is read
  past, and the position a parse error names counts from after it; a second one, or one after the
  first character, is not JSON
- Indentation: 2 spaces (default), single line with `--compact`
- Top-level keys: ascending, by UTF-16 code unit
- Array ordering (fixed for diff stability):
  - `components[]`: ascending by `id`
  - `symbols[]`: ascending by `id`
  - `dependencies[]`: lexicographic by (`from`, `to`, `via`)
  - `publicApi[]` within a Component: ascending by value, each value once
  - `publicModules[]` within a Component: ascending by `file`, each file once, and the `names[]` of each lexicographic by (`name`, `package`, `file`), an absent key as the empty string and no two alike (§4.1)
  - `moduleDirectives[]`: ascending by `file`, each file once, and the `directives[]` of each ascending by value, each value once (§2.1)
  - `stats.skippedFiles[]` and `stats.partlyReadFiles[]`: ascending by `path`
  - `stats.declinedCalls[]`: by (`symbolId`, `line`, `target`, `plugin`), with `line` compared as a number
  - `shape[]` within a Symbol: lexicographic by (`name`, `text`) (§5.10)
  - `fields[]` within a Symbol: lexicographic by (`name`, `text`) (§5.11)
  - `routes[]` within a Symbol: lexicographic by (`protocol`, `path`, `method`), each route once (§5.12)
  - `clauses[]` within an Effect: ascending by value, a repeated name kept (§9.6)
  - `decorators[]` / `rules[]` / `effects[]` / `calls[]` within a Symbol: ascending by `line` (source order within the same line). Propagated effects are one exception and sit in their own segment, ordered by (`id`, `target`) - see section 9.4. The calls a framework plugin adds are the other: on a line the Symbol's own calls share, they come after them, since a call records no column to place them by (section 10)

Every string ordering above is by **UTF-16 code unit**, not by locale and not "alphabetical". Within the Basic Multilingual Plane that coincides with codepoint order; astral-plane strings differ, but the serializer, the integrity checker and every consumer using the default `<` / `>` operators or `Array.prototype.sort` all agree on it, which is what matters.

The ordering convention is a **precondition for diff stability**. Spurious diffs caused by array order must never occur.

### 1.1 Absent key vs explicit `null`

An absent key and an explicit `null` are **not** interchangeable. Every optional property fixes one of the two as its way of saying "no value", and which one it is follows mechanically from the property's type:

> A property whose type admits `null` is **Class A (always-written)**.
> A property whose type does not admit `null` is **Class B (presence-carrying)**.
> No property may be both. A field that could be absent, `null`, *and* value-carrying would spend three states on two meanings; v1 contains none, and none may be added.

**Class A** — the value is unknown or does not apply, but the field itself always belongs on the record.

- A writer MUST emit the key on every record, carrying `null` when there is no value. It MUST NOT omit the key and MUST NOT substitute a placeholder (`0`, `""`, `[]`).
- A reader MUST treat an absent key exactly as `null`. It MUST NOT read absence as a state distinct from `null`.

The reader rule is what carries backward compatibility, and it is the more important of the two. A writer rule only governs code not yet written; documents already committed to a user's repository cannot be rewritten, and `aburi diff` reads a committed IR as its base ([cli-spec.md](./cli-spec.md) §6.3). Because absence and `null` are indistinguishable to a conforming reader, an older document that omits a Class A key stays correct rather than becoming a special case. The `?? null` normalizations throughout the core, diff, and projection packages are this rule's implementation, not defensive clutter.

**Class B** — the *presence* of the key is itself the information: "this pass ran", "this entry was propagated", "this document is new enough to carry the field".

- A writer MUST omit the key entirely when the condition does not hold. It MUST NOT substitute `[]`, `false`, or `null`, all of which would erase the distinction the field exists to draw.
- A reader MAY branch on `Object.hasOwn`. "Absent" and "empty" are different facts here.

| Field | Type admits `null` | Class | Writer rule |
|---|---|---|---|
| `generatedAt` | no | B | reserved for the producer's clock; **no writer emits it today**, so the key is always absent. `--no-timestamp` (implied by `CI`) drops the clock from `aburi-vocab-discovered.json` (`discoveredAt`) and from the Markdown projection's "Generated" line, which has none to drop while this key is absent |
| `stats.effectClassifyTimeouts` | no | B | omitted when no `classify()` or `dropsCall()` call overran its budget |
| `stats.effectClassifyFailures` | no | B | omitted when no effect plugin threw on a call or answered one with no object |
| `stats.declinedCalls` | no | B | omitted when no call an effect plugin declined stayed in `calls[]` |
| `stats.lspEnrichment` | no | B | omitted when the LSP pass did not run, which is when `lsp.enabled` is not `true` |
| `stats.lspEnrichment.hintsProduced` | no | B | emitted by the current pipeline whenever the enclosing record is; absence means the document predates the counter |
| `stats.lspEnrichment.hintsConsumed` | no | B | as above |
| `stats.lspEnrichment.hintsRejected` | no | B | as above; emitted with all five buckets at `0` rather than omitted when nothing was rejected |
| `stats.callResolution` | no | B | always emitted by the current pipeline; absence means the document predates the counter |
| `stats.callResolution.generated` | no | B | present iff a Symbol carries `inGeneratedFile` (§5.9); absent otherwise, which in a document that predates the field says nothing about generated files |
| `stats.skippedFiles` | no | B | omitted when the scan lost nothing; absence with `totalFiles > parsedFiles` means the document predates the field |
| `stats.partlyReadFiles` | no | B | always emitted by the current pipeline, `[]` when every parsed file was read in full; absence means the document predates the field |
| `moduleDirectives` | no | B | always emitted by the current pipeline, `[]` when no module opens with a directive; absence means the document predates the field (§2.1) |
| `Component.publicApi` | no | B | omitted when empty |
| `Component.publicModules` | no | B | present iff `publicApi` is; absence with a `publicApi` means the document predates the field. `[]` says that the scan looked and read no module `publicApi` names, and a module that exports nothing is one whose `names` is `[]` (§4.1) |
| `PublicName.symbols` / `.file` / `.package` | no | B | at most one of the three, for where the name leads (§4.1); all absent when the scan cannot say |
| `PublicName.member` | no | B | omitted when `file` or `package` exports the name as it is spelled |
| `PublicName.typeOnly` | no | B | present iff `true` |
| `Component.frameworks` | no | B | omitted when empty |
| `Component.description` | **yes** | **A** | always emitted; `null` when the component carries no description |
| `Symbol.component` | **yes** | **A** | always emitted; `null` when the Symbol lies outside every Component |
| `Symbol.signature` | **yes** | **A** | always emitted; `null` for Symbols with no callable signature, which an algebraic data type is not (§7) |
| `Symbol.inTestFile` | no | B | present iff `true`: the Symbol's file matched the config's `testFiles` (schema-enforced by `const: true`, §5.7) |
| `Symbol.testCode` | no | B | present iff `true`: the Symbol's language says its declaration is test code (schema-enforced by `const: true`, §5.7) |
| `Symbol.inGeneratedFile` | no | B | present iff `true`: the Symbol's file opens with a comment that says it is generated (schema-enforced by `const: true`, §5.9) |
| `Symbol.middleware` | no | B | omitted when the Symbol names no middleware; never `[]` (§5.8) |
| `Symbol.shape` | no | B | present iff its language plugin described a declaration of the Symbol as a data shape: a dropped data model, or a kept Symbol an interface is merged into; `[]` for a declaration of no members, which is a shape the plugin read (§5.10) |
| `Fingerprint.shape` | no | B | present iff `Symbol.shape` is (§13) |
| `Symbol.fields` | no | B | present iff the Symbol is a kept class that declares a data member; never `[]` (§5.11) |
| `Symbol.routes` | no | B | present iff the Symbol is kept and serves an endpoint the scan placed; never `[]` (§5.12) |
| `Symbol.unplacedRoutes` | no | B | present iff `true`: the scan found no path for an endpoint the kept Symbol serves (schema-enforced by `const: true`, §5.12) |
| `Route.fallback` | no | B | present iff `true`: the Symbol answers at the path only the methods no other route names (schema-enforced by `const: true`, §5.12) |
| `Decorator.qualifier` | no | B | omitted when the decorator was written as a bare name; never `""` (§6) |
| `Signature.receiver` | no | B | omitted for a function that declares no receiver apart from its parameters (§7). Absence in a document that predates the field says nothing about receivers |
| `Signature.receiverName` | no | B | omitted for a function without a `receiver`, and for a method whose declaration names none (§7). Absence in a document that predates the field means "not recorded", so the diff reads the members of `this` alone in it |
| `Signature.inferredThrows` | no | B | omitted when nothing was inferred; never `[]` (§7) |
| `Signature.overloads` | no | B | omitted where nothing is overloaded; never `[]` (§7). Absence in a document that predates the field says nothing about overloads |
| `Signature.positionalTypes` | no | B | omitted where no type of the signature names a parameter; never `[]` (§7). Absence in a document that predates the field says nothing about such names |
| `Signature.inputs[].optional` | no | B | present iff `true`: a caller may omit the argument (schema-enforced by `const: true`, which refuses `false`, §7) |
| `Signature.inputs[].rest` | no | B | present iff `true`: the parameter collects the remaining arguments (schema-enforced the same way, §7) |
| `Signature.inputs[].keywordOnly` | no | B | present iff `true`: no argument is passed to the parameter by position (schema-enforced the same way, §7) |
| `Signature.inputs[].bindings` | no | B | present iff a destructuring pattern binds at least one name the parser placed; omitted for a parameter that is a single name, and for a pattern that binds none (`{}`); never `[]` (§7) |
| `Signature.inputs[].modifiers` | no | B | present iff the parameter is written with at least one of `public`, `private`, `protected`, `override` and `readonly`; never `[]` (§7) |
| `Signature.inputs[].decorators` | no | B | present iff the parameter is written with at least one decorator; never `[]` (§7) |
| `Rule.given` | no | B | omitted where the condition reads no name its body gives a value for good; never `[]`, and only beside a string `condition` (both schema-enforced, §8.3) |
| `Call.local` | no | B | present iff `true`: the target is a single name a scope inside the caller declares (schema-enforced by `const: true`, §10) |
| `Call.passed` | no | B | present iff `true`: the caller hands the target to another call by reference rather than calling it (schema-enforced the same way, §10). Absence in a document that predates the field says nothing |
| `Effect.line` | no | B | present iff the entry is locally detected (schema-enforced by the `allOf`'s required/forbidden flip, §9.4) |
| `Effect.propagated` | no | B | present iff `true`. Convention only — the schema's `if` treats `false` and absent alike, so `propagated: false` validates while violating this rule (§9.4) |
| `Effect.derivedFrom` | no | B | present iff `propagated` is `true` (schema-enforced by the same flip, §9.4) |
| `Effect.clauses` | no | B | omitted where the plugin names no clause; never `[]`, and never on a propagated entry (schema-enforced by `minItems` and by the same flip, §9.6) |
| `SourceRange.startColumn` | **yes** | **A** | always emitted; `null` until LSP enrichment fills it (§12) |
| `SourceRange.endColumn` | **yes** | **A** | always emitted; `null` until LSP enrichment fills it (§12) |

None of the Class A fields appear in `required`. That is a consequence of the v1 freeze (§15.2 makes optional → required breaking), not a statement about their meaning; §15.4 records the promotion as a v2 candidate.

Most of the table is convention that the schema cannot express, and the rows marked schema-enforced are the exception rather than the rule: JSON Schema can say "this key is forbidden here and required there", which is what pins `Effect.line` and `Effect.derivedFrom`, and "this key holds only `true`", which pins the two parameter markers, but it cannot say "prefer absence over a `null` that validates". A document that breaks a Class A or Class B rule is therefore usually still a valid `aburi.ir.v1` document — the rules exist so that consumers do not have to handle both spellings, not so that validators reject one.

**How this reaches the JSON.** The canonical serializer drops object properties whose value is `undefined` and preserves `null` verbatim. A TypeScript `undefined` therefore *is* the Class B omission — which means assigning `undefined` to a Class A field is a convention violation that changes the emitted bytes while still type-checking. Nothing else in the pipeline rewrites key presence, so what a writer assigns is exactly what lands on disk.

**Why the schema does not use `"default": null`.** JSON Schema's `default` is an annotation; it does not participate in validation. Writing it would look like a declaration that absence means `null` while no validator treats it that way. The rule lives here and in each property's `description` instead.

**Adding an optional field to v1** means adding a row to the table above and stating the class in the property's `description` in `schema/aburi.ir.v1.json`. An optional property with no `description` has not declared its class.

### 1.2 Unicode normalization

**Every string in a Document is in Unicode NFC.** The canonical serializer normalizes on write, so this is not a preference: it is the form the bytes on disk are in, and anything else means the Document says one thing and its producer believed another.

The rule is load-bearing rather than tidy, for two reasons.

**Ordering.** Sixteen of §1's orderings are on strings: `components[]` and `symbols[]` by `id`, `dependencies[]` by (`from`, `to`, `via`), `publicApi[]` by value, `publicModules[]` by `file` and its `names[]` by (`name`, `package`, `file`), `moduleDirectives[]` by `file` and its `directives[]` by value, `stats.skippedFiles[]` and `stats.partlyReadFiles[]` by `path`, `stats.declinedCalls[]` by `symbolId`, `target` and `plugin` around its `line`, the propagated segment of `effects[]` by (`id`, `target`) per §9.4, `shape[]` by (`name`, `text`) per §5.10, `fields[]` the same way per §5.11, `routes[]` by (`protocol`, `path`, `method`) per §5.12, and an Effect's `clauses[]` by value per §9.6. Every ordering decision in the pipeline compares the string held in memory, while the serializer writes the normalized one. Where the two differ, a Document satisfies the sort rule in memory and lands on disk violating it — `é` written as one codepoint and as `e` plus a combining acute sort on opposite sides of `z`, and are the same name.

**Identity.** Two spellings of one value are two entries: two Symbol ids for one construct, two effect targets for one table, a rename degraded into a delete plus an add. Which spelling a string arrives in is decided by how the text was created — an archive, an HFS+ volume, a `git` checkout of a name someone typed on a Mac — and it survives copying to any platform, so one source tree can hand back both.

Normalization therefore happens **where a string enters the process**, not where it is compared:

| Entry point | What it normalizes |
|---|---|
| `makeSymbolId` / `trySymbolId` | the three id parts, before validating them, so the ids the guard accepts are the ids the constructors can mint |
| `toDocumentPath` | every path the file walk produces — `symbols[].source.file`, `moduleDirectives[].file`, `stats.partlyReadFiles[].path`, and `stats.skippedFiles[].path` for one the walk gave up on — and every `RelativePath` that workspace detection, the CLI config load and the plugin boundary hand on (§3.5) |
| `toRelativePosix` (workspace detection) | the separator conversion and NFC of a found package directory, before `toDocumentPath` mints it as a `components[].roots` / `workspace.managers[].roots` entry |
| `resolveComponents` (CLI config load) | `components[].roots` when they come from `aburi.json` rather than from detection |
| `normalizePackagePath` (component detection) | `components[].publicApi` |
| the scan pipeline's plugin boundary | `symbols[].source.file`, `symbols[].name` and every token of `symbols[].derivedBy`, so the name an `export-clause:` token gives, `signature.inputs[].name` and `signature.inputs[].bindings`, an overload's included, the import edges the call resolver matches, whose names and specifiers are those of `components[].publicModules[].names[]`, the directives that become `moduleDirectives[].directives[]`, the call target that becomes `calls[].target` (a framework plugin's added calls included), `effects[].target`, `stats.declinedCalls[].target` or `stats.effectClassifyFailures[].target`, the reason an effect plugin gives for a decline (`stats.declinedCalls[].reason`), and the names a framework plugin hands back as `symbols[].middleware[]`, the `name` and `text` of each member a language plugin describes as `symbols[].shape[]` or declares as `symbols[].fields[]`, and the `method` and `path` of each route a framework plugin declares and each request an effect plugin reports, which become `symbols[].routes[]` and `effects[].request`, and each clause it names, which becomes `effects[].clauses[]` |
| `buildDropCFilter` | the `suppress` / `keep` / `dropCallees` prefixes those call targets are matched against |

Normalization is all these entry points do to a path. None of them converts a native path into a POSIX one, because the conversion is not decidable from the string: `\` is a separator on Windows and an ordinary filename character on POSIX, so a rewrite applied to every path silently renames any file whose name holds one. A caller that knows it holds a native path converts it — `toRelativePosix` does, on the platform separator, which is a separator exactly where a filename cannot hold one — and everything else hands over a path that is already POSIX and is validated as it stands.

**A normalized path is not a filename.** What comes out of these entry points addresses the Document, and a filesystem that stores the name it was given — NTFS, ext4 — does not answer to it: a `stat` or a `readFile` under the normalized spelling of a decomposed name misses, and a `file://` URI built from it names nothing. Whatever opens a file keeps the spelling the filesystem handed back, which is why `DiscoveredFile` carries both and only `path` reaches the Document.

Two declarations whose names differ only in composition are two bindings to ECMAScript, which compares identifiers by code point, and one Symbol name here: in one file they mint one id, and the per-file duplicate-id check withdraws that file ([`lang-plugin.md`](./lang-plugin.md) §7.2), as it does for any two declarations that claim one id. Declarations of one name, spelled alike, are one entity the plugin folds, a `var` declared twice included ([`lang-plugin.md`](./lang-plugin.md) §4.3.1). A name the plugin wrote decomposed otherwise reaches the Document composed, as the call targets that name it do, and so matches its id, which `makeSymbolId` mints in NFC whatever form the name was written in.

Two names that differ only in composition therefore claim one Document path. That is not a spelling to choose between: the scan withdraws every claimant and reports them, because one path naming two files mints the same Symbol id for both, which invariant #1 refuses. (The mirror case — one file reachable under two spellings, and so holding two ids — is the one #10 exists for, and the one #1 by construction cannot see.)

The last row is not a separate rule: normalization has to be **total across a comparison**. A value normalized on one side and left alone on the other turns a match into a miss, and these misses are quiet - a suppressed call reappears in the Document, a resolved edge points at an unrelated Symbol, a call lands in the `no-match` diagnostic bucket instead of `external`.

Normalizing at the comparator instead would fix an ordering and leave the two spellings in the Document as two entries, which is the larger of the two problems.

§14 invariant #19 checks this on a Document read off disk, scoped to the strings whose spelling decides an order or an identity. Two categories sit outside it:

- **Values #17 already refuses a non-NFC spelling of** - `components[].id`, whose grammar is ASCII kebab-case and so leaves nothing for NFC to change, and `symbols[].id`, whose constructor checks NFC in its own right rather than as a side effect of an ASCII grammar. Reporting either under #19 as well would have the reader chase one string twice. `symbols[].name` sat here on the ASCII argument alone and moved onto #19's list when the qualified-name grammar widened to ECMAScript's IdentifierName — a decomposed `café` now satisfies the grammar, so only #19 tells the two spellings apart.
- **Strings whose spelling decides nothing** - a decorator's `raw` and `arguments` and a signature type, which the language plugin writes in a canonical spelling of the source (§6, §7), and the reason an effect plugin gave for a decline (`stats.declinedCalls[].reason`), which the Document quotes. None of them orders or identifies anything, so checking their spelling would report nothing a reader could act on, and rewriting the reason would misquote it. They still reach disk normalized, since the serializer normalizes everything.

**NFC, not NFKC.** NFC composes characters that are *canonically* equivalent: one character, spelled two ways. NFKC additionally folds compatibility characters - `ﬁ` to `fi`, fullwidth `Ａ` to `A` - which are different characters. Under NFKC two Symbols whose ids differ only by such a character would collapse onto one, and a string read off the source, a decorator's `raw` or a type, would hold a character that never appeared in the file.

**Two keys that collide under normalization are a Document error.** `{"é": 1, "é": 2}` with one key composed and one decomposed is JSON a parser accepts and silently collapses, losing an entry, so `serializeCanonical` refuses it with `canonical-key-collision` rather than writing it.

## 2. Top-Level Structure (Document)

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.ir.v1.json",  // required
  "generator": {                              // required
    "name": "aburi",
    "version": "1.0.0",
    "plugins": [                               // required; records ALL plugins (lang/framework/effects)
      { "name": "lang-typescript",  "type": "lang",      "version": "1.0.0", "grammarRevision": "@vscode/tree-sitter-wasm@0.3.1" },  // the manifest's, or <name>@<version>
      { "name": "framework-nestjs", "type": "framework", "version": "1.0.0", "grammarRevision": null },
      { "name": "effects-prisma",   "type": "effects",   "version": "1.0.0", "grammarRevision": null }
    ]
  },
  "generatedAt": "2026-06-19T15:30:00Z",      // Class B (§1.1); no writer emits it today
  "workspace": {                              // required
    "root": ".",
    "managers": [                             // required (empty array allowed)
      { "tool": "pnpm", "roots": ["packages/*", "apps/*"] }
    ],
    "languages": ["ts"]                       // required (the languageId of each language plugin that ran, e.g. ts/py/go/rs)
  },
  "components": [ /* Component[] */ ],        // required
  "symbols": [ /* Symbol[] */ ],              // required
  "dependencies": [ /* Dependency[] */ ],     // required
  "moduleDirectives": [                       // Class B (§1.1); [] when no module opens with one (§2.1)
    { "file": "app/page.tsx", "directives": ["use client"] }
  ],
  "stats": {                                  // required
    "totalFiles": 19,
    "parsedFiles": 18,
    "keptSymbols": 27,
    "droppedSymbols": 7,
    "effectPropagation": {                    // required — emitted even when nothing propagated
      "sccCount": 34, "maxSccSize": 1, "propagatedEffectCount": 4, "symbolsWithPropagatedEffects": 2
    },
    "callResolution": {                       // Class B (§1.1); always emitted by the current pipeline
      "totalCalls": 131,
      "resolvedCalls": 120,
      "unresolved": {
        "localScope": 0, "external": 6, "dynamic": 4, "ambiguous": 0, "noMatch": 1
      }
    },
    "skippedFiles": [                         // Class B (§1.1); omitted when nothing was lost
      { "path": "src/route.ts", "reason": "parse-failed" }
    ],
    "partlyReadFiles": [                      // Class B (§1.1); [] when every parsed file was read in full
      { "path": "src/legacy.ts", "errorCount": 2, "firstErrorLine": 41, "contentHash": "9f2c41d07ab3" }
    ]
  }
}
```

- `$schema`: canonical URL. Used for IDE JSON Schema resolution and integrated validation
- `generatedAt`: operational metadata of the producer. **Excluded from fingerprint computation**. Class B per §1.1 — the key is omitted rather than nulled when there is no timestamp to record. No writer emits it today: the scan pipeline never sets it. `--no-timestamp` reaches the Markdown projection, where it would suppress the time on the "Generated" line, and `aburi-vocab-discovered.json`, whose `discoveredAt` is the only clock a scan writes. A producer that does record a clock must drop the key when committing the IR, so that re-scanning an unchanged workspace produces an unchanged file
- `workspace.root`: always `"."`. Never write absolute paths (IR portability)
- `workspace.managers[].tool`: runtime-independent string. Representative values: `pnpm`/`npm`/`yarn`/`bun`/`uv`/`poetry`/`pip`/`cargo`/`go`/`mvn`/`gradle`/`hatch`/`pixi`. Unknown values are not rejected (so that adding a new tool never requires a schema revision)
- `workspace.managers[]`: one entry per tool, sorted by `tool`. Two manifests that spell the same tool, such as `pnpm-workspace.yaml` beside a `package.json#workspaces` with `pnpm-lock.yaml`, give one entry whose `roots` are every root either declares. A reader does not refuse a Document holding two entries for one tool, which a scan before this rule wrote and which is valid v1
- `stats`: for human/CI logs. Excluded from fingerprint
- `stats.skippedFiles`: every file the scan gave up on, and why — the projection of `ScanResult.skipped` into the Document. Sorted by path; invariant #21 holds the length to `totalFiles - parsedFiles`. Without it the only trace of a loss is `totalFiles > parsedFiles`, which names no file and is equally true of an over-size file, a timed-out one and a withdrawn one — so `aburi diff` reads a Symbol's absence as a deletion and reports API nobody removed. Optional so documents produced before the field existed remain valid v1; the current pipeline always emits it when anything was lost, so absence with `totalFiles > parsedFiles` means "this IR predates the field", not "nothing was lost". **No `detail`**: the scan carries one per entry, but the `unreadable` detail is an OS error message containing the absolute path, and a canonical document whose bytes depend on where the repository was checked out is not byte-stable
- `stats.partlyReadFiles`: every file whose Symbols are in the Document although its parse recovered from an error, sorted by path. What an error covers is in none of them: a rule or a call at best, a whole declaration at worst, and a declaration that is missing looks like one nobody wrote. So the Document says which files' Symbols may be short, and `aburi diff` can say it of a change ([`diff-algorithm.md`](./diff-algorithm.md) §6.5). A file the scan gave up on is in `stats.skippedFiles` alone, whatever errors its parse met first. `errorCount` is how many errors the parse recovered from and `firstErrorLine` the line of the first, 1 where a plugin gives no line a file can have. The messages are not kept: they are the parser's words rather than the source's, and the scan's stderr says the first of each file. `contentHash` is of the text the scan read, 12 hex digits as the fingerprints are, with CRLF read as LF, so that two checkouts of one commit agree on it; two Documents that hold a file with one hash miss the same of it. Optional so documents produced before the field existed remain valid v1; the current pipeline always emits it, `[]` included, so absence means "this IR cannot say", not "every file was read in full"
- `stats.declinedCalls`: the calls an effect plugin recognized and declined to classify, and why ([`effect-plugin.md`](./effect-plugin.md) §4.5). One entry per plugin that declined a call which no plugin then classified: `plugin`, the owner's `symbolId`, the call's `target` and `line` as `calls[]` records them, and the plugin's `reason`. A call some plugin did classify has no entry, whichever plugins declined it first. Without the field, a call left unclassified on purpose looks the same as a call no plugin recognized, so the reviewer cannot tell a missing effect from an effect the plugin could not name. Unlike the call-resolution buckets below, these entries are persisted, for two reasons. A plugin returns a decline only for a shape it names (a raw query, a `query` in a file that also serves tRPC), so they grow with the uses of those shapes rather than with every call the workspace makes. And each entry is the plugin's statement about the source, which `aburi explain --no-rescan` and any later reader of a committed IR need, rather than a trace of how the resolver reached its answer. Invariant #22 holds every entry to a call its owner still carries
- `stats.effectClassifyFailures`: each time an effect plugin's `classify()` threw on a call, or answered it with something other than an object or `null` ([`effect-plugin.md`](./effect-plugin.md) §5.1.2): `plugin`, the owner's `symbolId`, and the call's `target` and `line`. Each was read as that plugin's `null`, so the next plugin was asked, and the call sits in `effects[]` when a later plugin claimed it and in `calls[]` when none did. In the order the scan met them, file by file, as `stats.effectClassifyTimeouts` is; a file withdrawn for another fault, a plugin that threw on it later included, keeps its entries, as it keeps its overruns, though its Symbols are not in `symbols[]`. One abandoned for its `parseTimeoutMs` budget keeps neither ([`lang-plugin.md`](./lang-plugin.md) §7.2). What the plugin threw is not kept: it describes the plugin rather than the source, can carry a machine's paths, and the scan's stderr says it. Without the field, a diff of two stored Documents cannot tell an effect a plugin failed to find from one the code no longer has
- `stats.callResolution`: the call-resolution census of [`call-resolution.md`](./call-resolution.md) §8.1 — how many call sites the resolver saw, how many it identified, and why the rest stayed `null`. Optional so documents produced before the field existed remain valid v1; the current scan pipeline always emits it, so absence means "this IR predates the counter", not "nothing was unresolved". The per-call reasons behind these counts are deliberately **not** persisted — see §8.1. Which bucket a call is counted under is the classification of the writing version's resolver, not a property of the field: a release that sorts a cause into another bucket moves counts, as one that resolves more calls moves `resolvedCalls`, without changing the schema, so compare counts between documents one version wrote. Its `generated` block is the same census over the Symbols that carry `inGeneratedFile` (§5.9) alone: the top-level counts still count every call site, so a reader that predates the block reads what it always did, and the authored code's census is the difference, bucket by bucket

### 2.1 `moduleDirectives`

The modules that open with a directive, and the directives each opens with: `"use client"`, `"use server"`, `"use cache"`. A directive is an instruction to a bundler or a framework about the whole module, where to run what it exports above all. Removing `"use client"` from a page moves it, and everything it imports, to the server, and where the page calls `useState` breaks it, yet no Symbol of the file reads any different: a directive is no declaration, so without this field the two Documents would be one.

`file` is a path in the form `source.file` has, and `directives` is never empty: a module that opens with none has no entry. They are the language plugin's `ParseResult.directives` ([`lang-plugin.md`](./lang-plugin.md) §4.2), which leaves out `"use strict"`, a module's strictness being the engine's concern alone. The order they are written in says nothing, so they are held ascending. A directive at the top of a function's body, as a server action written inside a component has, is that function's and not here.

The field is **Class B** (§1.1). The current pipeline always writes it, `[]` included, so a Document without it predates it and cannot say, and the diff compares only two Documents that both carry it ([`diff-algorithm.md`](./diff-algorithm.md) §6.6). A file the scan gave up on is in `stats.skippedFiles` alone. No fingerprint reads it: it is a fact of the file, and moving the fingerprints of every Symbol in the file would report each as changed.

## 3. Symbol ID Convention

### 3.1 Format

```
<language>:<file-path>#<qualified-name>
```

- `<language>`: identifier declared by the language plugin (`ts`, `tsx`, `js`, `py`, `go`, `rs`, ...)
- `<file-path>`: POSIX path relative to the workspace root (forward slashes enforced). §14 invariant #10 states the rule every path in the Document obeys; a file path adds two restrictions of its own, because it is part of an id: it holds neither `:` nor `#` (the id is split on the first of each), and it is never the bare `.` (that names the workspace root, and a directory holds no Symbol)
- `<qualified-name>`: name unique within the file. `.` and `::` are separators that join two named constructs, so every segment they delimit is a non-empty identifier: `A.`, `.A`, `A..B` and `::` are not qualified names. `<default>` and `<module>` (§3.3) are the two reserved exceptions to the identifier rule, and each is a whole qualified name: `<module>.m` is not one. "Identifier" is ECMAScript's IdentifierName — `ID_Start`/`ID_Continue` plus `$`, `_`, ZWNJ and ZWJ — so `ユーザー取得` and `café` are qualified names, and a destructuring pattern's text or a computed member's brackets are not. A segment after a separator may also open with one `#`, which makes it a PrivateIdentifier (`Q.#v`, `Q::#v`); the first segment never does, so the id's own `#` is always the first one after the language and stays unambiguous. `Symbol.name` (§5) carries a qualified name too and obeys the same grammar — it is what `apiFingerprint` reduces to a short name, and nothing in the Document ties it to the qualified name inside the id, so §14 invariant #17 checks both

### 3.2 Building the qualified name

| Symbol | qualified name |
|---|---|
| top-level function / const / var | `createInvoice` |
| class | `InvoiceService` |
| instance method | `InvoiceService.createInvoice` |
| static method | `InvoiceService::fromJson`, where the language keeps a class's static side apart from its instances, as TypeScript does. Python has one attribute namespace, so its static and class methods are `InvoiceService.from_json`, as its instance methods are ([`lang-python.md`](./lang-python.md) §3.1) |
| `#`-private member (`#v() {}`) | `InvoiceService.#v`, with the `#`: `#v` and a `v` written beside it are two members. A quoted `"#v"() {}` is the public property with those characters and has **no Symbol**: the producer refuses a leading `#` on a decoded string key, because the segment `#v` names the private member. The refusal is the producer's, not the grammar's (`lang-plugin.md` LP8m) |
| export of a namespace merged into a class (`class C {}` beside `namespace C { export function m() {} }`) | `C::m`: the export is on the class's static side, a type (`export type m`) as much as a value, and `C.m` is the instance member's name. An ambient namespace exports what it declares without the keyword. What the namespace does not export is local to it and keeps the dot, and everything under an exported declaration sits under its segment (`C::Inner.g`, and `C::K::s` for a nested class's static member) |
| nested namespace / class | `Billing.Invoice.create` |
| interface / type alias | `Invoice` |
| default export (including anonymous functions/classes, and a call, `export default withAuth(() => …)`, `export default defineConfig({ … })`), and a Vue or Svelte component, whose instance script runs each time it is created ([`lang-plugin.md`](./lang-plugin.md) §4.2.1) | `<default>` |
| what the file does when it is evaluated: its top-level statements that are not declarations (`await seed()`, `process.on(…)`, a top-level `for` or `try`) | `<module>`, one per file and only when the file has such a statement, `kind = "module"` (§3.3) |
| a test, a suite or a benchmark the file declares (`describe("parse", () => { it("reads a number", …) })`) | the role and the title, slugged, under the suites around it: `describe__parse` and `describe__parse.test__reads_a_number`, `kind = "call"`. A name — role and slug — that an earlier one of its suite, or of the file's top level, already has takes `__2`, `__3` (§3.3). The runner reaches each by its title, and a report that names one can say which test was added, removed or edited ([`lang-plugin.md`](./lang-plugin.md) LP20p, LP20p1) |
| function/class expression assigned to a variable | the variable name becomes the qname (e.g. `const handler = () => ...` → `handler`). A class expression is named by the binding and not by a name of its own, which is in scope only inside its body: `const Registry = class Inner { reset() {} }` → `Registry` and `Registry.reset` ([`lang-plugin.md`](./lang-plugin.md) LP7h) |
| function an object literal holds, the object initialising a binding (`const api = { get: () => …, post() {} }`) | `api.get` and `api.post`, with `.`, as a class's instance members: defining the object creates the closure, and calling the property runs it. An object nested under a named entry adds its key as a segment (`api.v1.get`), and the object in between has no Symbol. An entry whose key names no segment — computed, numeric, a quoted key that is not an identifier — has **no Symbol**, as a class member's, and its body stays on the binding. So does a `#` name, where the object diverges from a class: a class's `#v` is its private member, and outside a class body `#v` is a SyntaxError the grammar parses anyway ([`lang-plugin.md`](./lang-plugin.md) LP7d–LP7g). An object no binding holds directly, such as `export default { fetch() {} }`, declares no member: `<default>.fetch` is not a qualified name |
| function or class expression a top-level statement assigns to a member (`res.json = function () {}`, `exports.parse = …`) | the path the target spells, `res.json` and `exports.parse`, or `Foo::make` where `Foo` is a class the file declares, whose static side the assignment writes. `module.exports = function createApp() {}` is named as `export =` names its value, `createApp`, and an anonymous one is `<default>` ([`lang-plugin.md`](./lang-plugin.md) LP7j) |
| a name a module takes from one it loads (`const m = require("./m")`, `const { a, b: c } = require("./m")`, `const R = require("./m").Router`, and the same of an awaited `import()`) | **no Symbol**, as for `import { a } from "./m"`: the `ImportEdge` says it ([`lang-plugin.md`](./lang-plugin.md) §4.2). A name the module exports keeps its Symbol, and so does one the pattern gives a default (LP7m there) |
| destructuring declaration | one Symbol per **binding**, each named by the binding (e.g. `const { GET, POST } = handlers` → `GET` and `POST`). The pattern's text is not a name; `{ a: b }` binds `b`, and `{ a = fallback }` binds `a` and reads `fallback` |
| class member with a computed name (`[Symbol.iterator]() {}`) | **no Symbol**, and no diagnostic. The brackets are not a name static analysis can record, and mangling them into a segment would invent one the source does not contain. A **call target** answers the same shape differently and for the same reason ([`lang-plugin.md`](./lang-plugin.md) §4.4): a qualified name is a resolution target, so an invented segment mints an id that names nothing, while a call target is a reading of what the source calls, which a *dropped* segment falsifies — hence `<computed>` there and no Symbol here |
| class member with a quoted name (`"createInvoice"() {}`) | the segment the literal *decodes* to, when that is an identifier (a decoded `"#v"` is not; see the `#`-private row) — a property key is a string, so `"createInvoice"` and `createInvoice` are one member and fold onto one Symbol |
| class member with a quoted name that is not an identifier (`"a-b"() {}`), or a numeric one (`1() {}`) | **no Symbol**, and no diagnostic, as for a computed name. `C["a-b"]` is how the source addresses it and `C.a-b` is not a qualified name; the body stays on the class |
| class member whose name is written with a unicode escape (`\u006bay() {}`) | **no Symbol**. The grammar is IdentifierName *less the escape forms*, and a bare name arrives as its own source text with the backslash still on it. Quoted, the same key decodes and is a member — one property spelled two ways, answered two ways |
| class member whose name the parser recovered rather than read (`"\uZZZZ"() {}`) | **no Symbol**. A literal that failed entirely leaves no literal behind: recovery re-emits the surviving characters as a plain name, and believing it would record a member the source does not spell |

### 3.3 Handling anonymous symbols

Anonymous symbols do not become independent Symbol entries. Callbacks, immediately-invoked function expressions, and anonymous function arguments are **absorbed into the parent Symbol's `calls` / `effects` / `rules`**. Position-dependent IDs (of the `<anon@L42>` kind) must not be used (they break diff stability).

The only exceptions are `<default>`, "function expressions assigned to a variable", those a top-level statement assigns to a member, the functions held by an object literal a binding holds, and the function a test or a suite is handed, from §3.2. These are named entry points, reached by the name, the path or the title the source writes, so they get a Symbol.

`<module>` is the parent the rule above needs at the top of a file. A statement there that declares nothing — `await prisma.user.deleteMany({})`, `doThing()`, `process.on("SIGTERM", () => shutdown())`, a top-level `if`, `for` or `try`, and the statements of a namespace body, which run when the module does — would otherwise be absorbed into no Symbol at all, so what a file does when it is imported reported no effect anywhere. Every such statement of a file goes to its one `<module>` Symbol, in source order, and a callback written in one is absorbed into it as into any parent. What has a Symbol of its own stays there: a declaration, a function or a class assigned to a member (§3.2), an import or export, a registration named by what it is written with (below), which walks its own call when it is handed no function (`app.use(cors())`), a test, a suite or a benchmark named by its title (§3.2), and a directive (`"use client"`), which runs nothing. The call of a declaration whose value is one, `const n = await prisma.user.deleteMany({})` or `export default defineConfig({ … })`, is walked by its const or `<default>` ([`lang-plugin.md`](./lang-plugin.md) LP7c, LP7c1), and so is what an object written as the default export computes, a call among its values included (`export default { db: createDb() }`, LP7g1). What that reading does not reach still runs on import on no Symbol: a `new` (`const prisma = new PrismaClient()`), a value that is a call only in part (`makeClient().pool`), a destructuring declaration, and a default export that is neither a call nor an object (`export default new Router()`). Nothing calls `<module>`, since no binding names it, and an import edge is not a call, so a file that imports one inherits none of its effects ([`effect-propagation.md`](./effect-propagation.md) §12.10). A Vue or Svelte component's instance script runs each time the component is created rather than once, so its statements are the component's `<default>` instead ([`lang-plugin.md`](./lang-plugin.md) §4.2.1).

Position is admitted in two places, and only as a **uniqueness tiebreaker**: the `__d<N>` suffix of a module-level registration's name ([`lang-plugin.md`](./lang-plugin.md) LP20i1), and the `__<N>` suffix of a test, a suite or a benchmark whose name an earlier one of its suite already has (LP20p1 there). A registration statement (`app.use(cors())`) declares nothing, so its name is built from what it is written with — the path it is handed, or the names its arguments carry — and `N` counts only the earlier registrations that agree on all of that. A test's `N` is its place among those of its suite, or of the file's top level, that share its name — its role and its slug, not its title, so `it("a b")` and `it("a_b")` share one and `describe("x")` and `it("x")` do not — `2` for the second, and the first has none. Each separates what nothing else tells apart, and never names one that something does: an ordinal standing in for the content is what this section forbids, because inserting one registration above the others renames every one below it.

### 3.4 ID stability

- IDs generated by the same Aburi version for the same input match exactly
- Renaming parameters or local variables does not change the ID
- Renaming a module-level binding that a registration passes as an argument (`app.use(authMw)`, with `authMw` renamed) changes *that registration's* ID: with no path, the names its arguments carry are its name ([`lang-plugin.md`](./lang-plugin.md) LP20i1). That is the price of not naming it by its position (§3.3), which renamed every registration below an inserted one
- Moving a file changes the ID (the `<file-path>` part changes) → the Diff algorithm assigns the `moved` status via git rename + fingerprint matching

### 3.5 ID namespaces

Aburi mints three kinds of identifier, and each owns a namespace the other two must not reach into:

| Identifier | Shape | Minted by |
|---|---|---|
| Symbol ID | `<language>:<file>#<qname>` (§3.1) | `makeSymbolId` / `trySymbolId` in `@aburi/core` |
| Component ID | ASCII kebab-case (§4) | `makeComponentId` in `@aburi/core` |
| Slice ID | `"slice:" + <anchor Symbol ID>` ([slice-view.md](./slice-view.md) §7.1) | `sliceIdFor` in `@aburi/diff` |

Two rules keep the namespaces from overlapping:

1. **`slice` is a reserved language token.** A language plugin claiming it would mint Symbol IDs shaped exactly like Slice IDs, and deriving a Slice ID from one of those would produce `slice:slice:…`. `makeSymbolId` rejects the token; see [multi-language-id.md](./multi-language-id.md) Rule L-11.
2. **The three types are nominal, not structural.** On the wire all three are JSON strings, and JSON Schema has no way to say otherwise. `@aburi/types` layers a brand onto each generated alias so `SymbolId`, `ComponentId`, and `SliceId` are mutually non-assignable in TypeScript and a bare `string` satisfies none of them.

A brand is minted only by the constructors above. Assertions (`x as SymbolId`) live in the places below and nowhere else:

| Where | Why |
|---|---|
| `packages/core/src/id.ts` | The two id constructors and the two path constructors. Each runs its full grammar check first |
| `sliceIdFor` in `packages/diff/src/slice.ts` | The only `SliceId` constructor |
| `sliceRecordViolation` in `packages/diff/src/slice.ts` | Takes `unknown` by contract — it inspects records that have not been type-checked |
| `readIR` in `packages/cli/src/ir-io.ts` | Brands a whole parsed document at once (`as unknown as IR`), which is the only way to type a JSON parse. Invariant #17 in §14 is what checks the ids inside it |
| per-package test fixtures | A case that feeds a *malformed* id to the code that rejects it has to be able to write one |

**Paths are branded on the same terms.** `RelativePath`, the type of every path invariant #10 in §14 names — `symbols[].source.file`, `components[].roots[]` and `workspace.managers[].roots[]` — carries a brand too, so a string nothing checked is a compile error at the site that would write it, not a Document `assertIRIntegrity` refuses after every file was extracted. A bare alias left each producer to remember the check: the plugin boundary read `source.file` through NFC alone, so one bad path refused the whole Document at `assertIRIntegrity`. The two path constructors in `packages/core/src/id.ts` mint it, each after running its grammar: `documentPathOrViolation` the grammar of invariant #10, handing a refusal back, with `toDocumentPath` throwing it instead, and `toPosixRelative` the stricter grammar of a Symbol id's file segment. Discovery, workspace-package detection, component detection's fallback root `.`, the configured `components[].roots` and the language-plugin boundary each go through the first, and `SourceFile.path` carries the brand to the plugin that writes it back as `source.file`. A path the Document records without that type — `stats.skippedFiles[].path`, or a rename git reports — stays a `string`, and code that compares it with a branded one reads both as strings.

The brands are erased at runtime and are absent from the JSON. They constrain what the codebase can build, not what a document may contain — shape checking on the wire remains the job of the schema and of §14.

`dependencies[].from` / `.to` are typed `SymbolId | ComponentId` because §11 lets a single array hold both endpoint kinds. Which one a given endpoint *is* gets recovered from its shape. Two flavours of that test exist and they are not interchangeable: `isSymbolId` / `isComponentId` in `@aburi/core` answer "is this a well-formed id?" and narrow, while the integrity checker and the Markdown projection use deliberately looser silhouette tests that return a plain `boolean` — a malformed endpoint still has to be routed to the Symbol-id invariants so the breach is reported, and handing it the brand would break the property that holding a `SymbolId` means having gone through a constructor.

## 4. Component

A logical boundary of the monorepo. Independent of physical packages.

```jsonc
{
  "id": "billing",                            // required, unique, ASCII kebab-case
  "name": "Billing",                          // required, human-facing label
  "roots": ["apps/billing", "packages/billing-domain"],  // required, POSIX relative
  "publicApi": [                              // optional, Class B (§1.1) — omitted when empty
    "apps/billing/src/routes/**",
    "ts:packages/billing-domain/src/index.ts#Invoice"
  ],
  "publicModules": [                          // optional, Class B (§1.1) — see §4.1
    {
      "file": "packages/billing-domain/src/index.ts",
      "names": [
        { "name": "Invoice", "symbols": ["ts:packages/billing-domain/src/invoice.ts#Invoice"] },
        { "name": "money", "package": "@acme/money", "member": "*" }
      ]
    }
  ],
  "languages": ["ts"],                        // required, short-form lang ids
  "frameworks": ["nestjs"],                   // optional, Class B (§1.1) — omitted when empty
  "description": null                         // Class A (§1.1) — always present, null when unset
}
```

- `description` is Class A per §1.1 — always written, `null` when nothing supplied it. Only the config path (`components[].description`) can supply one today; automatic detection has no source for it and always writes `null`
- `id` is fixed to ASCII kebab-case (`^[a-z0-9]+(-[a-z0-9]+)*$`) so it can be used in URLs and CLI arguments. A segment may start with a digit: the id is derived by kebab-casing a package or directory name ([component-detect.md](./component-detect.md) §4.1), and `3d-force-graph` is an ordinary npm package name
- Each element of `publicApi` is either a **glob** or a **symbol id**, non-empty and with no backslash (§14 #10); an entry holding `#` is a symbol id, since no path in the IR holds one. A glob that starts with `!` (but not `!(`) takes the files it matches out of what the other globs match, whatever their order, and never a file another entry names by its path. A glob is written from the workspace root, as `roots[]` are, whichever root of the component it falls under; component detection joins the package directory to each `package.json` path, and the scan writes, for one naming built output it did not read, the source that output is built from ([component-detect.md](./component-detect.md) §4.6). It joins the directory as written, and a schema without the backslash leaves no escape to write, so a detected entry under a directory whose name holds a glob metacharacter (`packages/[legacy]`) does not match its own file when read as a glob. The scan writes the entries sorted (§1) and each once, whichever source gave them: a config's order and repeats say nothing about the surface, and kept, a reordered list would read as a Component change
- Each element of `frameworks` is a framework id: one a framework plugin lists in `provides.frameworks[]`, or one the component detector records from a dependency (`nestjs`, `nextjs`, `vue`). A value declared through config (`components[].frameworks`) is carried verbatim, so a plugin's own name (`framework-nestjs`) can appear; `aburi scan` reports that on stderr rather than rewriting it, since the IR records what the config said ([config.md](./config.md) §6)
- Physical Component boundary inference automatically reads package manager configuration (`pnpm-workspace.yaml`, `turbo.json`, `go.work`, `Cargo.toml` workspace, `pyproject.toml`/uv workspaces, etc.); see the separate document `component-detect.md` for details

### 4.1 `publicModules`: the names a Component's entry points export

`publicApi` says which files are public. What importers write is a name, and the set of names an entry point exports can change while no declaration does: `export { save, load } from "./db"` that loses `load` leaves `load` exported by `src/db.ts` as it was. `publicModules` records those names.

A module is listed when an entry of `publicApi` names its file, or is a glob that matches it, no `!` entry takes it out and the file is no test file (`testFiles`, [`config.md`](./config.md)), and the scan read it in a language whose modules export by name (an ECMAScript module layout, [`lang-plugin.md`](./lang-plugin.md) §4.1). A file the scan withdrew (`stats.skippedFiles`) is not read, whatever its import edges say, neither here nor where a re-export leads. A module one of those exports whole under a name (`export * as db from "./db"`) is listed too, and so is one that module exports whole, since an importer reaches its names as `db.save`. A Symbol id in `publicApi` lists none. A Component whose `publicApi` leads to no such module has the list `[]`.

`names` holds each name the module exports, its star exports followed: `default` for the default export, `export=` for the value TypeScript's `export =` or an assignment to `module.exports` makes the module. A type is a name like any other. What a module declares and does not export is none, though a star export gives another module's declaration of the same name. Where a name leads is where its re-exports end ([`call-resolution.md`](./call-resolution.md) §4.4.2), written one of three ways:

| Key | The name leads to |
|---|---|
| `symbols` | the Symbols that declare it, kept or dropped: one, or each that two star exports disagree on. ECMAScript exports no name two star exports give different things, and TypeScript reports it |
| `package` | another package, by the specifier the re-export writes |
| `file` | a module of the workspace where no Symbol stands for the name: one exported whole (`member` is `*`), one the scan did not read, or one it read, which declares no such name or exports a value the scan gives no Symbol (`export default new Client()`, `export import A = NS.x`). A file the scan did not find, such as a generated one git ignores, is spelled as the specifier spells it, with no extension where that has none |

`member` is the name `package` or `file` exports it under, absent when that is the name itself. An entry with none of the three is a name the scan cannot follow: its re-exports loop, or a module has star exports of two modules the scan did not read, either of which may give it. An entry named `*` is a star export of a module the scan did not read, whose names it cannot list; there is one for each such module. A name written as the string `"*"` or `""`, which ECMAScript allows, is left out: the first would read as a star export, and the second is no name the schema holds.

`typeOnly` marks a name exported as a type alone (`export type { Store }`, `export type *`, an `import type` exported by any clause), which an importer cannot use as a value. It is read over the whole chain: a name `export { Store } from "./mid"` takes is a type where `mid` passes it on as one, and a star export is one where no star export of values leads to its module. It is left out for one that leads to interfaces and type aliases alone, which are types however they are exported.

What the lists do not hold:

- a name CommonJS gives in a value the scan does not read by name: `module.exports = { save, load }`, `module.exports = require("./db")` ([`lang-plugin.md`](./lang-plugin.md) LP7l). `exports.save = save` is read
- the names of an entry point in a language whose modules do not export by name (Python, Go, Rust): there `visibility` says what is public
- a class, or another value, that the module declaring it exports by `export type { Store }` alone, which leaves the Symbol no evidence of an export ([`lang-plugin.md`](./lang-plugin.md) LP6c)

The diff compares the names of the two sides ([`diff-algorithm.md`](./diff-algorithm.md) §6.1.1).

## 5. Symbol

The core entity of the review unit.

```jsonc
{
  "id": "ts:apps/billing/src/InvoiceService.ts#InvoiceService.createInvoice",  // required
  "kind": "method",                           // required, enum §5.1
  "extKind": null,                            // required, nullable; language extension §5.2
  "name": "InvoiceService.createInvoice",     // required, qualified name
  "language": "ts",                           // required, the id of the language plugin that read it (ts / py / go / rs)
  "component": "billing",                     // Class A (§1.1) — always present, null = outside any component
  "visibility": "public",                     // required, enum §5.3
  "decorators": [ /* Decorator[] */ ],        // required
  "signature": { /* Signature */ },           // Class A (§1.1) — always present, null = no signature
  "rules": [ /* Rule[] */ ],                  // required
  "effects": [ /* Effect[] */ ],              // required
  "calls": [ /* Call[] */ ],                  // required
  "middleware": ["requireAdmin"],             // Class B (§1.1) — omitted when the Symbol names no middleware (§5.8)
  "source": { /* SourceRange */ },            // required
  "fingerprint": { /* Fingerprint */ },       // required
  "confidence": "high",                       // required, enum §5.4
  "derivedBy": ["framework:nestjs:controller", "branch-condition"],  // required
  "dropped": false,                           // required
  "dropReason": null,                         // required, non-null when dropped=true
  "shape": [ /* ShapeMember[] */ ],           // Class B (§1.1) — present where a declaration of the Symbol is a data shape, §5.10
  "fields": [ /* FieldMember[] */ ],          // Class B (§1.1) — present on a kept class that declares a data member, §5.11
  "routes": [ /* Route[] */ ],                // Class B (§1.1) — present on a kept Symbol that serves an endpoint, §5.12
  "unplacedRoutes": true,                     // Class B (§1.1) — present where the scan found no path for one it serves, §5.12
  "inTestFile": true,                         // Class B (§1.1) — present only on a Symbol of a test file, §5.7
  "testCode": true                            // Class B (§1.1) — present only where the language marks the declaration, §5.7
}
```

`component` is Class A per §1.1, so the key is on every Symbol and `null` means "outside every declared Component". The scan assigns it from `components[].roots[]` alone: the Component whose root is the longest path-segment prefix of `symbols[].source.file` claims the Symbol, and a file under no root at all carries `null` — the rule, its tie-break, and what it does not attempt are [`component-detect.md` §12](./component-detect.md). Dropped Symbols are attributed like any other: a drop says something about a Symbol's shape, not about where it lives.

### 5.1 `kind` (core enum)

`"function" | "method" | "class" | "interface" | "type" | "const" | "module" | "namespace" | "variable" | "enum" | "constructor" | "call"`

`module` is the kind of `<module>` (§3.3) and of nothing else. `call` is the kind of a module-level registration call a language plugin promotes to a Symbol of its own (`app.get("/x", handler)`), whose qualified name is built from the receiver, the method, the route path or argument names, and an ordinal. It is also the kind of a test, a suite or a benchmark a file declares (`it("reads a number", …)`), whose qualified name is built from its role and its title (§3.2).

Anything outside the core enum is expressed via `extKind`. A consumer may treat an unknown `kind` as an error (= strict enum).

### 5.2 `extKind` (language extension)

Either `null` or a string of the form `<namespace>(:<segment>)+`. At least 2 segments, arbitrarily deep. The namespace is a language/paradigm identifier:

| namespace | examples | owning plugin |
|---|---|---|
| `fp:*` | `fp:match`, `fp:adt`, `fp:effect` | functional-language plugins |
| `oop:*` | `oop:abstract`, `oop:trait` | OOP extension plugins |
| `meta:*` | `meta:macro`, `meta:proc-macro` | macro-language plugins |
| `framework:*` | `framework:nestjs:guard`, `framework:react:hook` | framework plugins |

When `extKind` is non-null, `kind` must hold the closest core kind (`kind: "function"` when `extKind: "fp:match"`). Consumers that only read the core vocabulary can ignore `extKind`.

### 5.3 `visibility` (enum)

`"public" | "private" | "protected" | "internal" | "package"`

- `public`: explicit export or public modifier
- `private` / `protected`: in-class visibility as-is
- `internal`: visible within the workspace but not exposed externally
- `package`: visible within the monorepo package but not exposed outside the component

### 5.4 `confidence` (enum)

`"high" | "medium" | "low"`

Criteria:

| Value | Criterion |
|---|---|
| `high` | Explicit in the AST (export modifier, throw statement, if statement), or explicitly declared by a framework/effect plugin: `db.write` on `prisma.invoice.create`, whose receiver names a client binding ([`effect-plugin.md`](./effect-plugin.md) §5.4) |
| `medium` | Identifier match on a receiver the plugin cannot place (`db.write` on `store.invoice.create`, whose receiver names no client binding, or on one reached through a call), or determination from naming conventions (`*Service`, `*Controller`) |
| `low` | Heuristic (symbol connectivity or file location is the only evidence) |

Symbols with `medium` or `low` confidence get a badge on every Markdown heading, and every names-only row, that names them ([`markdown-projection.md`](./markdown-projection.md) §3.5), so reviewers clearly know the machine is not confident. No fingerprint reads `confidence`, so `aburi diff` compares it on its own: a Symbol whose confidence moved is `changed` with `delta.confidenceChanged` ([`diff-algorithm.md`](./diff-algorithm.md) §4, §5.4).

### 5.5 `derivedBy` (evidence)

A string array indicating why this symbol was extracted in this form. Each entry takes one of the following forms:

- `<rule>` — a core extraction rule (`branch-condition`, `throw-statement`, `export-keyword`)
- `framework:<name>:<role>` — determined by a framework plugin (`framework:nestjs:controller`)
- `convention:<name>` — determined by a naming/structural convention (`convention:service-suffix`)

An empty array means "picked up automatically by the core extraction path".

An effect plugin's evidence is not among them: it is the single `derivedBy` of the Effect it classified (§9), spelled `effects-plugin:<name>:<action>` (`effects-plugin:prisma:write`), because it is evidence for one call rather than for the Symbol ([`effect-plugin.md`](./effect-plugin.md) §11.3).

The export entries — `export-keyword`, `export-default`, `export-clause:<name>` and `export-assignment` ([`lang-plugin.md`](./lang-plugin.md) LP6a–LP6c, LP6e, LP7j) — say which names the module exports the Symbol under, and the names are an input of the `api` fingerprint ([`fingerprint.md`](./fingerprint.md) §3.8). No fingerprint input is built from any other entry, though some reach a fingerprint by what they steer. Some steer the drop decision, and dropping a Symbol zeroes all three: `re-export` drops one, and `abstract-declaration` and `ambient-declaration` keep a function or method that has no body, which would otherwise be dropped as `empty body` ([`drop-list.md`](./drop-list.md) B8). Others steer call resolution, which decides the effects `logic` propagates: `ambient-declaration`, `object-literal-initializer`, `assigned-member`, `merged-kind:<kind>` and the export entries ([`call-resolution.md`](./call-resolution.md) §4).

A Symbol's `derivedBy` entry that names something the source wrote — the call a framework plugin classified, `framework:express:route:app.get` — is composed from the names the syntax tree holds, never copied from an expression's text: that text carries the formatting it was written with, so a chain wrapped over several lines would put line breaks and indentation into the entry, and a `;` in a comment inside it would split the entry. Reformatting the code an entry names, or adding a comment inside it, leaves the entry as it was ([`lang-plugin.md`](./lang-plugin.md) §5.2.3 gives the framework plugins' reading of a call).

### 5.6 `dropped`

- `false` (default): included in the IR output
- `true`: judged to be decoration, but kept for transparency about what was dropped

Symbols with `dropped: true` have `rules`/`effects`/`calls`/`fingerprint` set to their prescribed values (empty arrays / `api`, `logic` and `syntax` = "0"*12), and carry no `middleware`. A dropped data model also carries its members as `shape` and their hash as `fingerprint.shape` (§5.10), as a kept Symbol an interface is merged into does. The Markdown projection aggregates them in a collapsed `## Dropped` section (see [markdown-projection.md](./markdown-projection.md) §3.6). `aburi explain` outputs the full details. `dropReason` is a short human-readable phrase (e.g. `"pure DTO"`, `"logger boilerplate"`, `"generated file"`).

### 5.7 `inTestFile` and `testCode`

`inTestFile` is `true` on every Symbol whose `source.file` matches the config's `testFiles` patterns, or the default list when the config gives none ([`config.md`](./config.md) §4.1). `testCode` is `true` on every Symbol whose language marks its declaration as test code in whatever file it is written: a Rust `#[test]` function, or an item under `#[cfg(test)]` ([`lang-rust.md`](./lang-rust.md) §3.6). A Symbol may carry both, and each is absent where it does not hold. Dropped Symbols are marked like any other.

A Symbol that carries either is test code, and `isTestCode` of `@aburi/types` is how every reader asks: which of the two says so makes no difference to any of them. The marks are apart because they are known apart: the scan reads one off the file's path, which a consumer can check against the config, and the language plugin the other off the source.

The marks say the Symbol is test code, and nothing about how it was analysed: such a Symbol has the same rules, effects, calls and edges it would have anywhere else, so a call graph through a fixture stays whole. The one exception is a route it serves, which only a request sent from test code is matched to ([`endpoint-matching.md`](./endpoint-matching.md) §6): a test's stub server does not serve the application. No fingerprint reads them, so a change to `testFiles` alone moves no Symbol in `aburi diff`. Their readers are downstream: the Markdown projection lists the changes of marked Symbols apart ([`markdown-projection.md`](./markdown-projection.md) §6.2), and `aburi diff --fail-on-scope non-test` leaves them out of the gate ([`cli-spec.md`](./cli-spec.md) §6.7). A diff entry with both a base and a head Symbol is judged by the head's marks, as the report places it by the head's file.

### 5.8 `middleware`

The middleware a framework-classified Symbol runs ahead of its handlers, as the framework plugin names them, in the order the declaration writes them, a tRPC router's aside (below) ([`lang-plugin.md`](./lang-plugin.md) §5.2.5): what a registration hands its handler to, or what a tRPC procedure or base procedure is built with. `router.get("/users", requireAdmin, validate(query), listUsers)` carries `["requireAdmin", "validate(query)"]`, and `protectedProcedure.use(isAdmin).mutation(remove)` carries `["protectedProcedure", "isAdmin"]`. Where one Symbol holds several routes, as a `.route(path)` chain or a statement chaining several registrations does, a route's entry is `<method>:<name>`, the method it guards ahead of the name (`put:requireAdmin`), and a route that takes none is the bare `<method>:` mark, which runs nothing but records the method: `router.route("/users/:id").get(getUser).put(requireAdmin, updateUser)` carries `["get:", "put:requireAdmin"]`. A `.route(path)` chain qualifies its entries even while it holds one method, and what a `use` takes is never prefixed. An Express function that registers on an app holds the routes of every statement in it, so each entry follows the method and the path of its registration, written as one string literal: `function registerRoutes(app: Express) { app.use(audit); app.delete("/users/:id", requireAdmin, dropUser) }` carries `["\"use /\" audit", "\"delete /users/:id\" requireAdmin"]`, a registration that takes none being the literal alone. A tRPC router names, for each procedure its object literal writes in place, what that procedure is built on, as `<key path>:<name>` with the path a client calls the procedure by: `t.router({ list: publicProcedure.query(f), post: t.router({ remove: protectedProcedure.use(isAdmin).mutation(g) }) })` carries `["list:publicProcedure", "post.remove:protectedProcedure", "post.remove:isAdmin"]`. Its entries are ordered by that path, each procedure's own in the order its chain runs them, because tRPC looks a procedure up by its path and the order the keys are written in runs nothing.

It exists because such middleware is neither a rule nor an effect, and the call a framework plugin may add for one passed by name (§10) moves `logic` only through the effects it brings, so before it the only axis a gate moved was `syntax`: a route that lost its authorization check was reported as a reformat. The `logic` fingerprint reads it ([`fingerprint.md`](./fingerprint.md) §4.1), so adding, removing or reordering one is a logic change, and the diff names which ([`diff-algorithm.md`](./diff-algorithm.md) §5.6).

It is **Class B** per §1.1: a Symbol that names no middleware — every Symbol no framework plugin names middleware for, a single route or `use` whose only handlers are written inline (a route of a `.route(path)` chain or of a statement registering several carries its mark instead), and a procedure built on the instance's `t.procedure` with no `use` — omits the key, never `[]`, and the schema enforces `minItems: 1` and `minLength: 1` on each entry. A dropped Symbol carries none (§5.6).

A name holds what the middleware is handed as well as what it is called, an object's members among them (`cors({ credentials: true, origin: "*" })`, `rateLimit({ max: 5 })`), so an option that decides what it lets through moves `logic`. A handler a framework finds by its name or its file is handed to nothing, and names the functions the app wraps it in, `withAuth(…, { role: "admin" })` for `export const GET = withAuth(async () => { … }, { role: "admin" })`.

Each name is held in the form the fingerprint reads text in: NFC (§1.2), each run of whitespace collapsed to one space, the ends trimmed. The scan normalizes a name where it enters the IR and drops one left empty, so the `logic` fingerprint hashes the names as held and the diff's middleware delta compares the same strings. Because the key is absent wherever there is nothing to record, a Symbol without middleware hashes exactly as it did before the field existed.

### 5.9 `inGeneratedFile`

`true` on every Symbol of a file whose opening comments say it is generated; absent on every other Symbol. Dropped Symbols are marked like any other.

The opening comments are those before anything else in the file: after a byte-order mark, each `/* … */` block and each run of `//` or `#` line comments on consecutive lines, with only whitespace between them, up to the first character that starts neither. A shebang is a `#` line. A line comment ends at any line terminator — `\n`, `\r`, U+2028 or U+2029 — so a file with carriage-return line endings is not one long comment whose strings could mark it. A comment is read with the `//`, `#` or ` * ` that opens each of its lines set aside, so a phrase may run across its lines. The file is generated when one comment holds any of

- the tag `@generated`, in that case, followed by no letter, digit, `_`, `/` or `-` — `@generated/prisma` is a path Prisma writes its client to, `@generatedBy` another tag;
- `this` or `the following`, then `file` or `code`, then `is`, `was` or `has been` and a *generated word*, or `this is a` (or `an`) and a generated word before `file` or `code` — `This file is autogenerated by …`, `THIS CODE IS AUTOMATICALLY GENERATED`, `THIS IS AN AUTOGENERATED FILE`;
- a generated word that opens one of its lines or is followed by `by`, `file` or `code`, together with `do not edit`, `do not modify`, `don't edit` or `don't modify` — `Code generated by protoc-gen-ts_proto. DO NOT EDIT.`, `Generated by orval. Do not edit manually.`, Thrift's `Autogenerated by Thrift Compiler` above `DO NOT EDIT UNLESS YOU ARE SURE …`;

where a generated word is `generated`, `autogenerated`, `auto-generated`, `auto generated` or `automatically generated`, and everything but the tag is matched without regard to case. These are the conventions generators write, and the opening comments are where they write them: the same words further down describe some other code, or sit in a string. A mark costs a file's changes their entries in the diff report, so the rules are drawn narrow. The second names the file itself as the subject, so a generator script's `The file is generated from the components folder` is not about the script. The third holds both halves to one comment, and its word to the place a header puts it, so the first declaration's doc comment — `Returns an auto-generated id`, or `Do not edit the returned map; its ids are generated lazily` below a licence header — says nothing about the file and matches none of them. A file is marked because its own text says it is generated: a hand-written file that says so is corrected by its comment, not by configuration. `.gitattributes` is not read: its `linguist-generated` is another rule language, and the header is what the reported generators write. A file whose name already says it is generated (`*.generated.*`, `*.gen.*`) is not scanned at all ([`drop-list.md`](./drop-list.md) §3.1).

The mark says the code was written by a program, and, as `inTestFile` (§5.7), nothing about how it was analysed: the Symbols of a generated file keep their rules, effects, calls and edges, so a call into a generated client still resolves and its effects still propagate. No fingerprint reads it, so a file that gains or loses its marker moves no Symbol in `aburi diff`. Its readers are downstream: `stats.callResolution.generated` (§2) counts their calls apart, so a build script's output does not set the resolution rate a workspace reports for its authored code, and the Markdown projection reports their changes on one line ([`markdown-projection.md`](./markdown-projection.md) §6.2). A diff entry with both a base and a head Symbol is judged by the head's mark, as for `inTestFile`.

### 5.10 `shape`

The members of the declarations of a Symbol that are data shapes — an interface, a type alias, a class of fields — as its language plugin describes them ([`drop-list.md`](./drop-list.md) §4.5, [`lang-plugin.md`](./lang-plugin.md) §4.6a):

```jsonc
"shape": [
  { "name": "amount", "text": "amount?: number" },
  { "name": "extends", "text": "extends Base" },
  { "name": "id", "text": "readonly id: string" }
]
```

`name` pairs a member with its counterpart in the other revision; `text` is the member as the declaration writes it, in the plugin's canonical spelling. Both are non-empty, hold no run of whitespace and no whitespace at either end, and are in NFC; the entries are sorted by (`name`, `text`) by UTF-16 code unit (§1), so the order the source lists them in is not recorded. Two members may share a name — a getter and its setter, an overloaded method signature — and two may be identical, as in `"a" | "a"`.

The drop exists because a data model has no logic for a reviewer to read, and the shape is what it has instead: a field made optional or a union that gained a member is a contract change. `fingerprint.shape` hashes it ([`fingerprint.md`](./fingerprint.md) §6.1), the diff compares that hash, and the report lists the members that changed ([`diff-algorithm.md`](./diff-algorithm.md) §5.7). On a dropped Symbol the other three axes stay zero, so a shape never decides how the Symbol is matched.

An interface merged with a namespace or with a class of behaviour is one entity with it, and the entity is kept, led by the declaration that is not the interface ([`lang-plugin.md`](./lang-plugin.md) §4.3.1). Its members are still a contract — `interface Invoice` beside `namespace Invoice { export function empty(): Invoice … }` is how a companion object is written — so the kept Symbol carries them as its `shape` beside its other three fingerprints, which the interface's text reaches only through `syntax`. Matching reads the shape no more for a kept Symbol than for a dropped one.

It is **Class B** per §1.1: present iff the plugin described a declaration of the Symbol, and `[]` for an `interface I {}`, which is a shape with no members. A Symbol the plugin did not describe — a re-export, an empty function, a function, a namespace or a class with no interface merged into it — carries neither `shape` nor `fingerprint.shape` (§14 #24). A Document written before the field existed carries none on any Symbol.

### 5.11 `fields`

The data members a kept class declares, as its language plugin describes them ([`lang-plugin.md`](./lang-plugin.md) §4.6b):

```jsonc
"fields": [
  { "name": "#count", "text": "#count = 0" },
  { "name": "limit", "text": "static readonly limit: number = 10", "static": true },
  { "name": "owner", "text": "private readonly owner: string" },
  { "name": "storedCats", "text": "private storedCats: string[] = []" }
]
```

Each is a property, an auto-accessor or a constructor parameter property the class declares by name. `name` is the member as a read of it off `this` spells it, a private name with its `#`; `text` is the declaration as the class writes it, its decorators, modifiers, type and initializer included, in the plugin's canonical spelling. A member that holds a function is a Symbol of its own (§3.2) and is not listed, nor is one with a computed name, which no read off `this` spells. `static: true` marks a member of the class itself, the one its static members read off `this`; an instance member omits the key. Both strings are non-empty, hold no run of whitespace and no whitespace at either end, and are in NFC; the entries are sorted by (`name`, `text`) by UTF-16 code unit (§1).

A data member is no Symbol, so the matcher never pairs one, and renaming a field moves the `logic` of every member that reads it. The diff reads `fields` as the evidence that a field was renamed: a declaration under the old name in the base alone and one under the new name in the head alone, alike but for the name ([`diff-algorithm.md`](./diff-algorithm.md) §5.8). Without it, a member that starts reading `this.replica` where it read `this.primary` cannot be told from a rename of `primary`. No fingerprint reads `fields`, so a Symbol hashes the same with the key as without it.

It is **Class B** per §1.1: present on a kept class that declares at least one such member, and omitted, never `[]`, on any other class and on every Symbol that is not a class (§14 #25). A dropped class carries its members as its `shape` instead (§5.10). A Document written before the field existed carries none on any Symbol, and the diff finds no field renamed in it.

### 5.12 `routes`

The endpoints a kept Symbol serves, as a framework plugin declares them and the scan composes them
([`endpoint-matching.md`](./endpoint-matching.md) §2):

```jsonc
"routes": [
  { "protocol": "http", "method": "GET", "path": "/api/users/{id}" },
  { "protocol": "trpc", "method": "query", "path": "post.byId" }
]
```

`protocol` is a lower-case name (`^[a-z][a-z0-9-]*$`): the scan writes `http` and `trpc`, a later
release may write another, and a reader passes over a route of a protocol it does not know. For
`http`, `method` is a token opening with a letter (`^[A-Za-z][A-Za-z0-9-]*$`) or `*` for any method,
and `path` opens with `/`, or with `*/` for a prefix the declaring file does not say; between
slashes each segment is a literal holding no `{`, `}`, `*`, `?` or `#` and neither `.` nor `..`,
`{name}`, or, last, `{name...}`, and no segment is empty. For `trpc`, `method` is `query`,
`mutation`, `subscription` or `*`, and `path` the procedure's keys joined by `.`, none empty or
`<computed>`. The schema holds both grammars, so a reader can split a path without checking it. Every mount prefix is already applied, so a Symbol a router serves
under two prefixes lists both. The strings are in NFC; the entries are sorted by (`protocol`,
`path`, `method`), each once (§1). An `http` route carries `fallback: true` where the Symbol answers
there only the methods no other route names, as SvelteKit's `fallback` export does
([`endpoint-matching.md`](./endpoint-matching.md) §5); the key is absent on every other route.

`unplacedRoutes: true` says a framework plugin declares the Symbol an endpoint the scan found no path
for: the name it is registered on binds no router or app the scan knows, or no mount the scan reads
reaches a tRPC router ([`endpoint-matching.md`](./endpoint-matching.md) §4). `routes`, where present,
is then not all the Symbol serves, so a route missing from it is not a route that is gone, which is
how the diff reads it ([`diff-algorithm.md`](./diff-algorithm.md) §4). It is Class B, absent on every
other Symbol and on a dropped one.

The scan matches the requests effects carry (§9.5) to these routes and draws a `via: "http"`
Dependency between them (§11). No fingerprint reads `routes`: each is derived from what the
Symbol already holds — a decorator's arguments, a registration's path in its id, a route file's
path and its exports — so a Symbol hashes the same with the key as without it. The diff reads them
to tell that two Symbols whose ids differ are one endpoint
([`diff-algorithm.md`](./diff-algorithm.md) §3.2.1), and that a Symbol which moved serves another
than it did (§4 there): a route file's path is in no fingerprint.

It is **Class B** per §1.1: present on a kept Symbol that serves an endpoint, and omitted, never
`[]`, otherwise. A dropped Symbol serves none. A Document written before the field existed carries
none, and has no `via: "http"` edges either.

## 6. Decorator

```jsonc
{
  "name": "Post",                             // required
  "qualifier": "nest",                        // Class B (§1.1): absent unless the decorator was written through a receiver
  "raw": "nest.Post(\"/invoices\")",          // required, the text after `@`, canonically spelled
  "arguments": ["\"/invoices\""],             // required, each argument, canonically spelled
  "boundary": true,                           // required
  "line": 14                                  // required
}
```

The `boundary: true` determination is made by the framework plugin. The Aburi core does not hardcode it.

`name` is the decorator's leaf identifier, read through any parentheses it was written in (`@(nest.Post)` is `Post`). Where the expression leaves no name to read — `@(x as any)`, `@(a[b])` — it is the reserved **`<expression>`**, exported as `UNNAMED_DECORATOR`, and the text is in `raw`. `<` cannot begin an identifier, so that name matches no framework's vocabulary; a consumer reads it as a decorator whose name is unknown ([lang-plugin.md](./lang-plugin.md) LP14h). `qualifier` is the receiver the decorator was written through, verbatim: `@nest.Post()` gives `nest`, `@a.b.C()` gives `a.b`, and `@Post()` gives none. It is **Class B** per §1.1 — a bare decorator omits the key outright, never `null` and never `""`, and the schema enforces `minLength: 1` so an empty string cannot be written by accident. A consumer resolving it against `ImportEdge.namespaceBinding` takes its first dot-separated segment, which is the only part that can name a local binding ([lang-plugin.md](./lang-plugin.md) §5.2.2). Splitting it out of `name` is what lets a namespace import be told from a bare one; `raw` still holds the whole form, so nothing that reads `raw` needs to change.

`raw` and each of `arguments` are the decorator's tokens on one line in the canonical spelling a rule's strings take (§8.2, [lang-plugin.md](./lang-plugin.md) §4.4), uncut, a line break in a template's own text written `\n`: `@Post('/invoices')` and `@Post(\n  "/invoices",\n)` both record `Post("/invoices")`. The api fingerprint reads `raw` ([fingerprint.md](./fingerprint.md) §3.4), so the quotes, the line breaks and the trailing comma a formatter picks move no fingerprint and put no row in the report.

## 7. Signature

```jsonc
{
  "inputs": [
    { "name": "createInvoiceDto", "type": "CreateInvoiceDto" },
    { "name": "{ save, persist: write }", "type": "Deps", "bindings": ["save", "write"] }  // bindings: Class B (§1.1)
  ],
  "outputs": ["Promise<Invoice>"],
  "throws": ["CreditLimitExceeded"],
  "inferredThrows": ["NetworkError"],         // Class B (§1.1): absent unless LSP enrichment inferred something
  "async": true,
  "generator": false,
  "receiver": "&self",                        // Class B (§1.1): absent unless declared apart from the inputs
  "receiverName": "self",                     // Class B (§1.1): absent unless the declaration names the receiver
  "typeParameters": [],
  "overloads": [ /* Signature, without overloads of its own */ ],  // Class B (§1.1): absent unless overloaded
  "positionalTypes": [ /* { type, positional } */ ]                // Class B (§1.1): absent unless a type names a parameter
}
```

- `name` is the parameter's binding as written: its name, or the source text of its pattern when it destructures. A rest parameter's `...` is not part of it (`...ids` → `ids`, `...[x]` → `[x]`). A pattern's text is not a name, so a destructuring parameter also carries `bindings`: the identifiers the pattern binds, in source order, read as §3.2 reads a destructuring declaration (`{ a: b }` binds `b`; `{ a = fallback }` binds `a`; a rest element binds what it holds). The call resolver's local-scope step treats each of them as a parameter ([call-resolution.md](./call-resolution.md) §4.2). It is **Class B** per §1.1: a parameter that is a single name omits the key, a rest parameter included (`...ids` is named `ids` and carries `rest`), and so does a pattern that binds no name (`{}: Props`); the schema enforces `minItems: 1`. `bindings` is not part of the api fingerprint, any more than `name` is ([fingerprint.md](./fingerprint.md) §3.1). Only names the parser placed in binding position are listed. Neither a MISSING identifier, nor text the parser could not place, nor an expression it placed where a binding belongs (`{ a: obj.b }`) is a binding, and each is passed over rather than costing the file; where the parser kept a malformed pattern only as an expression (`[a, ?, b]`), the names written in it are listed ([lang-plugin.md](./lang-plugin.md) LP11d)
- `type` is the string representation as read from the AST: an input's annotation and nothing else, `""` when there is none, written as it reads on one line, in the canonical spelling a rule's strings take (§8.2), uncut, a line break in a template literal type's own text written `\n`. The plugin leaves out the comments, and the layout, trailing comma and union's leading `|` a formatter adds when it breaks the type over lines, separates an object type's members with `;` as a formatter does on one line, and writes a string literal type as its value between `"` ([lang-plugin.md](./lang-plugin.md) LP11e); `outputs` and `typeParameters` are read the same way. No type resolution is performed, and no later pass rewrites it — LSP enrichment included, which changes no fingerprint ([lsp-enrichment.md](./lsp-enrichment.md)). A rewritten `type` would make `api` differ with LSP on and off, which is what the `inferredThrows` split below exists to prevent
- `optional` and `rest` record what a caller sees of an input's form. The api fingerprint reads them beside `type`, and does not read `name` ([fingerprint.md](./fingerprint.md) §3.1). `optional: true` when a call may leave the argument out, whether the parameter is written optional or with a default: `limit = 10` → `{ "name": "limit", "type": "", "optional": true }`; the default's value is not recorded. `rest: true` when the parameter collects the remaining arguments: `...ids: string[]` → `{ "name": "ids", "type": "string[]", "rest": true }`, with `name` the bare binding. Both are **Class B** per §1.1: a writer omits the key rather than writing `false`. Renderers print them in the parameter's spelling — `a?: string`, `...ids: string[]`, and `limit?` for a default ([lang-plugin.md](./lang-plugin.md) LP11b)
- `keywordOnly: true` marks a parameter no argument is passed to by position: in Python, one after a bare `*` or after `*args`, and `**kwargs` ([lang-python.md](./lang-python.md) §5.3). A parameter put in front of one shifts no caller's arguments, so the report does not say it stands before it ([markdown-projection.md](./markdown-projection.md) §6.2). **Class B** per §1.1. The api fingerprint does not read it, so a parameter that becomes keyword-only moves `syntax` alone
- `modifiers` and `decorators` record what a parameter is besides its binding and its type. `modifiers` holds the modifiers written on a parameter (a parameter property's, in valid TypeScript), in source order, each one of `public`, `private`, `protected`, `override` and `readonly`: `constructor(private readonly repo: Repo)` → `{ "name": "repo", "type": "Repo", "modifiers": ["private", "readonly"] }`. Such a parameter declares a member of the class, and its accessibility says who can read it. `decorators` holds each decorator written on the parameter, in source order, as its text after `@` reads on one line in the canonical spelling `Decorator.raw` takes (§6), so the comments, the layout, a trailing comma and the quotes a formatter picks are left out ([lang-plugin.md](./lang-plugin.md) LP11f): `find(@Param("id") id: string)` → `"decorators": ["Param(\"id\")"]`, and `@Inject(` … `TOKEN,` … `)` → `["Inject(TOKEN)"]`. A parameter's decorator decides what a framework hands the parameter, an injection token or a route parameter. The api fingerprint reads both, the decorators sorted ([fingerprint.md](./fingerprint.md) §3.1). Both are **Class B** per §1.1: a parameter with none omits the key, and the schema enforces `minItems: 1`. Renderers print them before the name, decorators first, as they are recorded: `@Inject(TOKEN) private readonly repo: Repo`
- `name` is never empty (`minLength: 1`). Where a recovered parse leaves no binding the source wrote — a MISSING node, which [fingerprint.md](./fingerprint.md) §5.1(6) treats as not written — the plugin names the input by the nearest text the source did write, so both rules hold ([lang-plugin.md](./lang-plugin.md) LP11c)
- `receiver` says how a method takes the value it is called on, where its language declares that apart from the parameters and lets it be declared more than one way: Rust's `self` as written, `&self`, `&mut self`, `self` or `self: Box<Self>`, less the `mut` only the body sees ([lang-rust.md](./lang-rust.md) §5.3), and `pointer` or `value` for Go's ([lang-go.md](./lang-go.md) §5.3). It decides who can call the method, what the call leaves the caller holding, and in Go which interfaces the type satisfies, so the api fingerprint reads it ([fingerprint.md](./fingerprint.md) §3.1). It is no input: no argument is passed to it. **Class B** per §1.1: TypeScript, whose `this` is declared only as a parameter, and Python, whose `self` and `cls` say nothing a decorator does not, omit it
- `receiverName` is the name the body of such a method reads that value by: `self` in Rust, and in Go the name the receiver is declared under (`s` of `(s *Store)`). The diff reads a member off it as it reads one off `this`, so a field or a method renamed, or the receiver itself, accounts for the rules that spell it ([diff-algorithm.md](./diff-algorithm.md) §5.8). No caller sees it, so no fingerprint reads it. **Class B** per §1.1: omitted where the declaration names no receiver (`func (*Store) Close()`, `func (_ *Store) Close()`) and wherever `receiver` is
- `throws` combines explicit throw statements and JSDoc `@throws`. A throw statement contributes the constructor it calls `new` on, the callee of the call it throws, or the identifier it throws, as written, unless the Symbol binds the name it starts from itself: a parameter, a `catch` binding or a local says nothing a caller can rely on, so `catch (e) { throw e }` contributes nothing (a name the module, a namespace, an import or the class around a method binds is recorded, a chain that starts from `this` or `super` is recorded as written, and one that starts from no name records nothing; [lang-plugin.md](./lang-plugin.md) LP13b). A tag with braces contributes their text, unchecked (`{@link X}` contributes `X`); a tag without braces contributes a word only when that word is its whole text and reads as a type name. So a multi-word description cannot reach `throws`, but a single capitalised word is taken as a type (`@throws Unknown` records `Unknown`; `@throws Unknown.` records nothing), and whatever is written in braces is recorded as it stands ([lang-plugin.md](./lang-plugin.md) §9.2)
- `inferredThrows` holds throws the LSP enrichment pass read off the *callees'* declared signatures ([lsp-enrichment.md](./lsp-enrichment.md) §7.1), each `@throws` in a hover read by the rule above. It is a field of its own rather than an addition to `throws` precisely so that turning LSP on never perturbs the `api` fingerprint, whose input list names `throws` and not `inferredThrows` ([fingerprint.md](./fingerprint.md) §3.1)
- `inferredThrows` is **Class B** per §1.1: when the pass inferred nothing — because no callee declared a throw, or because it fell back — the key is omitted outright. It is never emitted as `[]`, and the schema enforces `minItems: 1` so that an empty array cannot be written by accident
- `overloads` holds the entity's other signatures, in source order: each overload written beside an implementation (`function parse(input: string): number` before `function parse(input: string | number): number { … }`, a method's, a constructor's, Python's `@overload` stubs), or, where the declarations have no implementation, each one beside the signature that leads (`declare function`, an abstract method, a module of Python `@overload` stubs alone, whose last one leads). The fields above stay the leading declaration's, which is what the call resolver and the body's rules are read against. A caller is type-checked against the overloads and takes the first that matches, so the order is part of the record, and the api fingerprint reads it ([fingerprint.md](./fingerprint.md) §3.1). An entry is a whole Signature, its own type parameters and documented throws included, and never carries `overloads`: the schema and the integrity check refuse one that does. An accessor pair is no overload set. The field is **Class B** per §1.1: omitted where nothing is overloaded, never `[]`, and the schema enforces `minItems: 1`
- `positionalTypes` says how each type above reads without the names of the parameters in it, which its language does not compare: `type` is the text an `inputs[].type`, an `outputs` entry or a `typeParameters` entry holds, and `positional` the same type without them, one entry per text in the order the signature first writes them. The recorded type keeps the names, which a reader needs, and the api fingerprint and the diff compare the other reading ([fingerprint.md](./fingerprint.md) §3.1, [diff-algorithm.md](./diff-algorithm.md) §3.4.2), so renaming a callback's parameter is no change of contract. A name nothing in the type reads is left out where the language lets it be, as Go and Rust do (`func(ctx context.Context) error` → `func(context.Context) error`, `fn (id: i32) -> bool` → `fn (i32) -> bool`); TypeScript writes its position in its place, since a type can read it by name ([lang-plugin.md](./lang-plugin.md) LP11g). An overload carries its own. The field is **Class B** per §1.1: omitted where no type names a parameter, never `[]`, and the schema enforces `minItems: 1`
- A Symbol's entire `signature` may be `null` (class bodies, whole interfaces). It is **Class A** per §1.1, so the key is present on every Symbol
- An algebraic data type, a Symbol whose `extKind` lies under `fp:adt:`, has a signature although it is not called: its variants are the constructors its values are built with. `outputs` lists one entry per variant, written as its constructor with its fields (`Some(value: A)`, `None`) and sorted by variant name, `typeParameters` holds the type's own, and `inputs` and `throws` are empty ([fp-extension-impl.md](./fp-extension-impl.md) §3.4)

## 8. Rule

Semantically meaningful branches, exceptions, loops, compound returns and declared values in the control flow.

```jsonc
{
  "type": "guard",                            // required, enum §8.1
  "line": 58,                                 // required
  "condition": "customer.creditLimit < invoice.total",  // type=guard/branch/switch/case/match; a loop's header, or null
  "what": null,                               // type=throw only
  "expr": null,                               // type=return/value/defer/spawn only
  "loopKind": null,                           // type=loop only ("for"|"while"|"do")
  "given": ["total = sum(invoice.lines)"]     // beside a condition: what the names in it hold, §8.3
}
```

### 8.1 `type` (enum)

`"guard" | "branch" | "throw" | "return" | "value" | "loop" | "try" | "switch" | "case" | "match" | "propagate" | "defer" | "spawn"`

- `guard`: an `if` statement whose consequence can leave the flow the `if` sits in, through a `throw`, a `process.exit()` call, a call a configured plugin declares never returns, or a `return`, through a `break` whose loop, `switch` or label is outside the `if`, or through a `continue` whose loop or label is outside it. Only the consequence is read, so `if (a) {} else { return }` is not a guard. A `return`, `break` or `continue` inside a function, method or class static block written in the consequence cannot leave that function or block and does not count; a `throw`, a `process.exit()` or a call that never returns there does, since a callback called synchronously throws or exits through the `if`. A plugin declares such a call in its manifest's `provides.exitCalls` ([extension-vocab.md](./extension-vocab.md) §3.5): `@aburi/framework-next` declares `redirect`, `permanentRedirect`, `notFound`, `forbidden` and `unauthorized` from `next/navigation`, each of which throws on every call (`forbidden` and `unauthorized` answer 403 and 401 only under `experimental.authInterrupts`, and throw a plain error without it). The call is read through the import that binds its name ([lang-plugin.md](./lang-plugin.md) LP16d), so whether an `if` is a guard depends on which plugins the scan loads: `if (!session) redirect("/login")` is a guard with framework-next configured and a `branch` without it
- `branch`: every other `if` statement, by its condition. `if (user.isAdmin) openVault(user)` decides as much of what the body does as a guard does, and an edit to its condition is an edit to the body's logic. An assertion is a guard on what it asserts
- `throw`: a throw statement, by what it throws. An error made where it is thrown is its class and what the class is given, without the `new`: `throw new HttpError(404, "missing")` gives `HttpError(404, "missing")`, and `throw new NotFound()` gives `NotFound`, so a status that changes is a change of the rule
- `return`: any non-trivial return (trivial determination per `drop-list.md`), a walk-root arrow's expression body included
- `value`: a value a declaration holds rather than computes, by its text (`expr`): the initializer of a `const` (or a module-level `let` / `var`) that is not an object literal and holds, anywhere in it, no function, class, call, `new` or `await` (`export const TIMEOUT_MS = 5000` gives `5000`, and `createClient({ retries: 3 }).db` gives nothing); each entry of an object literal a `const` holds, at any depth, that is neither a Symbol of its own, a method, an object literal whose entries are read in turn, nor an entry holding any of those (`export const config = { retries: 3, db: { host: "x" } }` gives `retries: 3` and `host: "x"`); and each member of an `enum`, every enum declaration of a merged one included, whichever is written first, and never a merged namespace's statements (`Red = "red"`, or `Up` for a member with no initializer). A call that only holds the literal it is handed is read through, and is data where a larger literal holds it: `new Set([…])`, `new Map([…])`, `new WeakSet([…])` and `new WeakMap([…])` give one rule per element, so an entry added at the end of a long table is read past the cut below, and `Object.freeze(…)` gives what its argument alone would (`new Map([["owner", 100]])` gives `["owner", 100]`, `Object.freeze({ attempts: 3 })` gives `attempts: 3`). Each other language plugin names its own such calls (lang-python.md §5.2, lang-rust.md §5.2). A schema a validation library builds is the exception among calls: which data the program lets in is what it says, so `z.object({ age: z.number().min(18) })` gives `z.object(…)` and `age: z.number().min(18)`, by the rule each language plugin states ([lang-plugin.md](./lang-plugin.md) LP16c2). The arguments of any other call a declaration holds are no rule, as no call's are (fingerprint.md §4.6), and a destructured binding has no initializer of its own
- `loop`: for / while / do, with `loopKind` and, in `condition`, what decides how often it runs: a `while` or `do` loop's condition, or the whole header between a `for` statement's parentheses (`let i = 0; i < xs.length; i++`, `const x of xs`), prefixed with `await ` for a `for await`. `null` only when the header is empty
- `try`: a `try` statement, with or without a `catch` or a `finally` clause (what each clause contributes to the Symbol is §8.2)
- `switch`: a switch statement
- `case`: a clause of a `switch` statement, by its label (`"admin"`), and `default` for the default clause; or an arm of a match expression, by its pattern and any guard, and `_` for a wildcard arm
- `match`: a pattern-match expression, by its scrutinee, followed by a `case` rule for each of its arms, in any Symbol that contains one. `extKind: "fp:match"` marks only a Symbol whose primary construct the match is ([fp-extension-impl.md](./fp-extension-impl.md) §4.3)
- `propagate`: an operator that leaves the function with the error of the expression it is written on, by that expression (`expr`), Rust's `load(…)?` ([lang-rust.md](./lang-rust.md) §5.2). It is no guard: it names no condition the body decides on, and says of an expression only that its error is handed on, so unrelated functions share one as they share a deferred call ([fingerprint.md](./fingerprint.md) §4.8)
- `defer`: a statement that puts a call off until the function returns, by the call (`expr`), Go's `defer mu.Unlock()`
- `spawn`: a statement that runs a call beside the function, which does not wait for it, by the call (`expr`), Go's `go audit(event)`. The call either one names is recorded as any other is; the rule says when it runs. What a call is given is left out of the `expr` of a `propagate`, a `defer` and a `spawn` (`audit(…)`), since an argument is no rule ([fingerprint.md](./fingerprint.md) §4.6)

A Rule is one input to the `logic` fingerprint ([fingerprint.md](./fingerprint.md) §4), so what the types above leave out moves `syntax` alone; fingerprint.md §4.6 lists it.

### 8.2 Extraction conventions

- The same AST node must not produce multiple Rules
- `condition`/`what`/`expr` are the code's tokens in one canonical spelling on one line, whitespace-normalized (consecutive whitespace collapsed to one, newlines removed, trailing `...` when over 120 characters)
  - The spelling is the language plugin's to write, because telling the code from what a formatter chose takes the grammar ([`lang-plugin.md`](./lang-plugin.md) §4.4, rule-string contract): comments are left out, the spacing is regenerated, and a string's quotes and escapes, trailing separators, optional semicolons, `new` without an argument list, parentheses and a number's letter case are written one way, so two spellings of one program give one string (LP19b–LP19d). A `/* … */` inside a string literal is string content and stays. The collapse reaches inside a literal too, so the plugin escapes what it would merge in a string, a template, a regular expression or a character: `"a  b"` is written `"a \u0020b"`, and a line break in a template `\n`. The spaces that indent a line of a string or a template laid out over lines are left to it, as is the layout of JSX
  - Characters are code points, which is what the schema's `maxLength: 123` counts; a cut keeps the first 120 and appends `...`, and never splits a surrogate pair
  - The scan applies the whitespace collapse and the cut again at the plugin boundary (`normalizeRuleText` in `@aburi/core`), so a plugin that skips them still writes a Document the schema accepts. The cut is idempotent, so a string a plugin already cut passes unchanged
  - The outer parentheses an `if`, `switch`, `while`, `do` or `for` requires are not part of the `condition`, and nor are those the grouping does not need (`if ((a) || (b))` gives `a || b`, and `case (1):` gives `1`)
- A payload the type requires is a string even where the source writes nothing for it: Python's bare `raise`, Rust's `unreachable!()`, Go's `switch {` and `select {` give `""`, as does a construct a syntax error left without it (`switch () {`, `case :`), which the projection prints as `(empty)` ([markdown-projection.md](./markdown-projection.md) §5.6). `null` belongs only in the fields a type does not take, and in a loop's `condition` when its header is empty. The schema refuses a `null` where it requires a string, and so does the scan, which withdraws the file whose plugin wrote one ([lang-plugin.md](./lang-plugin.md) §7.2)
- Simple returns such as `return x` / `return true` do not become Rules (inclusion follows the trivial determination in `drop-list.md`)
- A `try` statement's `try` block and its `finally` block are walked like any block: their rules and their calls are the Symbol's. The `finally` block is included because it runs on every path through the statement.
- A `catch` clause contributes its calls only. A call inside it is the Symbol's exactly when it would be in the `try` block, since the drop list applies to both alike, and so is any effect an effect plugin classifies from that call. Rules inside it — a guard, a `throw`, a nested `try` — are not expanded into the Symbol's rules, so rewriting an error handler's control flow does not move the `logic` fingerprint. Nothing on such an effect says it runs only when the `try` block throws: it is recorded, and propagated to callers, like an effect on any other path.

### 8.3 What the names in a condition were given

`const canEdit = isOwner || user.role === "admin"` above `if (!canEdit) return` is the guard `if (!(isOwner || user.role === "admin")) return` with its condition named, and what decides who gets past it is the constant. `given` holds it: for each name the condition reads that the same body gives a value once and for good, `name = value`, so the guard is `condition: "!canEdit"` and `given: ["canEdit = isOwner || user.role === \"admin\""]`.

- It is written on a rule with a string `condition`: a `guard`, a `branch`, a `switch`, a `match`, and a `loop` by the header that decides how often it runs. A loop over elements (`for (const x of xs)`) and a `case` label carry none
- The names a value reads are read in turn, once: `const b = a + 1` and `const a = user.a` above `if (b)` give `["b = a + 1", "a = user.a"]`. A value two names away is as far as a reader follows, and the list stops at eight
- The order is the one the names are read in, those of the condition first, each once
- A name destructured out of a value is written as its pattern with the names beside it left out: `const { userId, orgId } = await auth()` above `if (!userId)` gives `["{ userId } = await auth()"]`
- Each entry is written as `condition` is (§8.2), the cut at 120 characters included
- A name that can be assigned again is left out, since the condition may read another value: a `let`, a `var`, a parameter, Rust's `let mut`. Python and Go have no local that cannot, so their rules carry no `given`
- A name the module declares is left out: its value is a `value` rule of its own Symbol. So is a function with statements of its own and a class, whose rules the walk reads where they are written; a function that is one expression is written whole

A reader that does not know the field loses the values and keeps the condition. Its absence in a Document that predates it says nothing about the names, so comparing one with a later one reports each such rule modified once.

## 9. Effect

The result of side-effect detection.

```jsonc
{
  "id": "db.write",                           // required, effect tag §9.1
  "target": "prisma.invoice.create",          // required, callee string
  "line": 75,                                 // required
  "plugin": "effects-prisma",                 // required, detection source
  "confidence": "high",                       // required, same enum as Symbol
  "derivedBy": "effects-plugin:prisma:write"  // required, the plugin's evidence for this call
}
```

### 9.1 Core effect vocabulary

A fixed set in `namespace:action` form. Only concepts that hold universally across any runtime/language.

| Category | Value | Description |
|---|---|---|
| `db.*` | `db.read` | Database read |
| | `db.write` | Database write |
| | `db.transaction` | Database transaction |
| | `db.migration` | Database schema migration |
| `network.*` | `network.http` | HTTP request |
| | `network.ws` | WebSocket connection or message |
| | `network.rpc` | Remote procedure call |
| `queue.*` | `queue.publish` | Message published to a queue |
| | `queue.consume` | Message consumed from a queue |
| `event.*` | `event.publish` | Event emitted |
| | `event.subscribe` | Event listener registered |
| `fs.*` | `fs.read` | File system read |
| | `fs.write` | File system write |
| `state.*` | `state.mutate` | Shared state mutated |
| | `collection.mutate` | Collection mutated in place |
| `time.*` | `time.now` | Current time read |
| | `time.timer` | Timer scheduled |
| `random` | `random` | Random value drawn |
| `env.*` | `env.read` | Environment variable read |
| | `env.write` | Environment variable written |
| `process.*` | `process.exit` | Process exit |
| | `process.signal` | Process signal sent or handled |
| | `process.spawn` | Child process started |
| `storage.*` | `storage.read` | Object storage read |
| | `storage.write` | Object storage written |
| `email.*` | `email.send` | Email sent |

The descriptions are what `aburi vocab` lists beside each id ([`cli-spec.md`](./cli-spec.md) §8).

An id says nothing by its absence: a Symbol has an effect where a loaded plugin emits it, and the ids of `fs.*`, `time.*`, `random`, `env.*`, and `process.*` come from `@aburi/effects-node` alone among Aburi's own plugins ([`effect-plugin.md`](./effect-plugin.md) §8.11), those of `storage.*` from `@aburi/effects-aws` and `@aburi/effects-supabase` (§8.14 and §8.15 there). `state.mutate` and `collection.mutate` come from none of them. Both are about the program's own memory, which no call names, and are kept for a plugin that reads it: the set only grows.

Within schema version `aburi.ir.v1`, this set is additive-only; deletion and semantic change are forbidden.

### 9.2 Plugin-extended effects

Effects specific to a particular runtime/library/domain are declared by the plugin with the `x-<plugin>:<action>` prefix.

Examples:
- `x-stripe:charge`
- `x-s3:upload`
- `x-acme:invoice.issue`
- `x-auth:permission-check`
- `x-react:state-update`

Consumers must tolerate unknown `x-` effects; the Markdown projection sections them by prefix.

### 9.3 Separation of Effect and Call

If a call_expression is recognized by an effect plugin, it is recorded in `effects[]` only, not in `calls[]`. No duplicate output.

An effect need not be a call: `process.env.PORT` reads the environment ([`effect-plugin.md`](./effect-plugin.md) §4.6). Its `target` is the member read or written and its `line` where it is written. A read or a write no plugin recognizes is in neither list.

### 9.4 Propagated effects

`Effect` records may carry the optional fields `propagated: boolean` and `derivedFrom: SymbolId[]` when produced by the effect-propagation pass; see [`effect-propagation.md`](./effect-propagation.md) §5. On entries with `propagated: true`, the `line` field is **omitted from the JSON output** — not set to `null`, not set to a placeholder — because the effect originates N hops away and has no line in the containing Symbol's body. The JSON Schema (`aburi.ir.v1.json`) narrows `line` accordingly: required when `propagated` is absent or `false`; forbidden when `propagated` is `true`. These extensions are non-breaking under §15.2.

**Ordering.** Within one Symbol, `effects[]` is in two segments: the locally-detected entries first, ascending by `line` per §1, then the propagated entries, ascending by (`id`, `target`). A propagated entry has no `line` to order on, so it orders on the pair that identifies it. That makes `target` a sort key, which is why §1.2's normalization rule reaches it - the two spellings of one target sort differently and the serializer writes only one of them.

`propagated` is itself Class B per §1.1, so a writer records a locally-detected entry by **omitting** the key, never by writing `propagated: false`. The schema's condition is `propagated` present *and* `true`, which puts absent and `false` on the same branch — so a `false` validates and is read correctly by every consumer, but it spends a key to say what absence already says. The distinction matters when reading these rules together: the schema pins where `line` and `derivedFrom` may appear, while the choice between absent and `false` is convention only.

### 9.5 `request`

What a request the effect's call sends asks for, where an effect plugin says it
([`endpoint-matching.md`](./endpoint-matching.md) §3):

```jsonc
{ "id": "network.http", "target": "fetch", "line": 12, "plugin": "effects-fetch",
  "confidence": "high", "derivedBy": "effects-plugin:fetch:POST:/api/invoices",
  "request": { "protocol": "http", "method": "POST", "path": "/api/invoices",
               "servedBy": ["ts:apps/web/app/api/invoices/route.ts#POST"] } }
```

`protocol` and `method` read as a route's do (§5.12). An `http` `path` opens with `/`, or with `*/`
for a base the source leaves to a substitution, and `*` stands for each run of substitutions within
a segment; it holds no query, no fragment, no brace, no empty segment and neither `.` nor `..`, which
are resolved. A `trpc` `path` is the procedure path the client names, none of its keys empty.
`servedBy` lists the kept Symbols, other than the sender, whose `routes` the request matches most
closely ([`endpoint-matching.md`](./endpoint-matching.md) §5, §6), ascending and each once; it is
Class B, absent where none does, on a dropped Symbol's effects and wherever `matchEndpoints` is
off. `request` is Class B itself: absent where the plugin says
nothing, the URL names a host outside the workspace or no path can be read from it, and on every
propagated entry. The `logic` fingerprint reads its `protocol`, `method` and `path` ([`fingerprint.md`](./fingerprint.md) §4.1), and the diff compares an effect
with them ([`diff-algorithm.md`](./diff-algorithm.md) §5.2), so a request sent elsewhere is a logic change
with its effect `modified`. Neither reads `servedBy`, which the routes of other Symbols decide.

### 9.6 `clauses`

What the effect's call asks for besides its target, where an effect plugin says it
([`effect-plugin.md`](./effect-plugin.md) §4.4.1):

```jsonc
{ "id": "db.write", "target": "prisma.order.deleteMany", "line": 12, "plugin": "effects-prisma",
  "confidence": "high", "derivedBy": "effects-plugin:prisma:write",
  "clauses": ["where.id", "where.userId"] }
```

`deleteMany({ where: { id, userId } })` and `deleteMany({ where: { id } })` have one `id` and one
`target`, and delete the rows of one user and of everyone. A clause is one of

- a key path of the options the call is handed: `where.userId`, `select.email`, `headers.authorization`;
- the name of a method chained on the call: `where`, `limit`, `leftJoin`;
- a keyword of the statement it runs: `delete`, `where`;
- `write`, for a member of the platform the code assigns where its reads have the same target:
  `process.env.DEBUG = "1"`.

`*` stands for what the call site does not spell: alone for options written as a name or a call and for
a fragment a statement is built with, and at the end of a path (`where.*`) for each spread, computed key
or condition built elsewhere. A clause names a thing and never the value
beside it, so a password a query compares, or the text a statement holds in quotes, is in no Document
for being there.

The list is ascending, and a name is in it as often as the call writes it, so one of two chained
`where`s lost is a change. `clauses` is Class B: absent where the plugin names none, which covers a plugin
that reads none and a call that asks for none, and on every propagated entry, whose call is in another
Symbol. The `logic` fingerprint reads the list ([`fingerprint.md`](./fingerprint.md) §4.1) and the diff
compares an effect with it ([`diff-algorithm.md`](./diff-algorithm.md) §5.2), so a write that loses a
condition is a logic change with its effect `modified`.

## 10. Call

A call that does not qualify as an effect.

```jsonc
{
  "target": "pricing.calculateTotal",         // required
  "line": 70,                                 // required
  "resolved": null                            // required, resolved symbol id or null
}
```

`resolved` is filled in by the call-resolution feature (separate document). The key is always present, `null` while unresolved.

`"local": true` marks a call whose target is a single name the caller itself declares: a parameter,
a nested function, a variable of its body. Such a call runs what that name holds there, so its
`resolved` is `null` and a Symbol that shares the name is not its callee
([`call-resolution.md`](./call-resolution.md) §8.1). The key is Class B, absent on every other call;
one through a local receiver, `repo.save()`, carries none, since the method it reaches may well be a
Symbol's.

`"passed": true` marks a function the caller hands to another call by name, for what it is handed to
to run: `save` in `xs.map(save)`, `load` in `useQuery({ queryFn: load })`, `create` in
`<form action={create}>`. It is what an arrow in its place would have made a call,
`xs.map((x) => save(x))`, so it is an entry of `calls[]` as that call is, spelled in `target` as a
call through it would be, at the line it is written on, and the function's effects propagate to the
caller. Only a reference that names a function, a method or a variable holding one that the document
declares is kept ([`call-resolution.md`](./call-resolution.md) §6.1), so its `resolved` is never
`null`. Each place one is written is an entry of its own, as each call is, so
`<D ok={close} no={close} />` holds two, and on one line they follow the calls written there. The diff compares it as the call it stands for ([`diff-algorithm.md`](./diff-algorithm.md)
§5.2). The key is Class B, absent on a call the caller makes.

`target` is the callee as the language plugin normalized it ([`lang-plugin.md`](./lang-plugin.md)
§4.4), and one segment spelling is reserved: **`<computed>`** — exported as
`COMPUTED_TARGET_SEGMENT` — stands where the source addressed a property through brackets with
something that is not a name, so `prisma[model].create()` is `prisma.<computed>.create`, and where
the receiver is an expression no name spells, so `[...names].sort()` is `<computed>.sort` and an
IIFE is `<computed>` alone. The segment pattern of §3.1 admits no `<`, so a call carrying it resolves against nothing rather than
against whatever the shortened name would have matched. `effects[].target` (§9) carries the same
string under the same rule, and is where a call an effect plugin claimed records it — such a call
is not in `calls[]` (§9.3) and reaches no call-resolution bucket.

A consumer reading a fixed position of a target — the model of a delegate call, the receiver
before a verb — meets this segment where a name was expected, and it names none: absent evidence,
never a name spelled oddly.

A framework plugin may add a call for a Symbol the framework runs on the Symbol's behalf by reference, which its body does not call: the base procedure a tRPC procedure is built on, and the middleware its `.use(isAdmin)` names ([`lang-plugin.md`](./lang-plugin.md) §5.2.6). Its `target` is the plugin's, spelled as a call through the reference would be and brought to NFC by the core (§1.2), not the language plugin's. It is recorded at the line the reference is written on, after the Symbol's own calls on that line, in place of a `passed` entry of the same target there and not at all where the body calls that target itself on the line, and resolved as any call is, so the callee's effects propagate to the Symbol.

## 11. Dependency

An edge between symbols or between components. `aburi scan` writes three kinds: Symbol edges, `via: "call"`, from the resolved call graph; Symbol edges, `via: "http"`, from a Symbol that sends a request (§9.5) to one that serves the route it matches (§5.12, [`endpoint-matching.md`](./endpoint-matching.md) §6); and Component edges, `via: "import"`, from the imports that cross a Component boundary (§11.3). Both endpoint kinds live in the same `dependencies[]` array — the schema for `from`/`to` is a plain `string`, and the endpoint kind is recovered from the id shape (`<language>:<file>#<qname>` for a Symbol id, ASCII kebab-case for a Component id).

```jsonc
{
  "from": "billing",                          // required, symbol id or component id
  "to":   "pricing",
  "via":  "import",                           // required, enum
  "direction": "outbound",                    // required, enum
  "effect": null                              // required, related effect tag or null
}
```

### 11.1 `via` (enum)

`"import" | "call" | "inherit" | "implement" | "compose" | "http" | "event" | "sql"`

`"http"` joins the Symbol that sends a request to the Symbol that serves it, HTTP and tRPC alike, with `direction: "outbound"` and `effect` naming the request's effect (`network.http`, `network.rpc`); no effect propagates along it.

`"call"` is reserved for symbol-to-symbol edges emitted from the resolved call graph (see `call-resolution.md` §7). Its Dependencies are always emitted with `direction: "outbound"` and `effect: null`. Per-edge confidence and caller-site line are held on the resolver's internal `CallEdge` shape (`call-resolution.md` §7.1) and deliberately NOT projected onto Dependency — `Call.resolved` is `SymbolId | null` alone. The caller-site line still survives on `Symbol.calls[].line`; per-edge confidence is not persisted at all in v1 and is a candidate for a `Call.confidence` extension in a later phase.

### 11.2 `direction` (enum)

`"outbound" | "inbound" | "bidirectional"`

The direction as seen from `from`. `bidirectional` is limited to cases such as bidirectional RPC.

### 11.3 Component edges

`aburi scan` writes one `{ from: A, to: B, via: "import", direction: "outbound", effect: null }` for each ordered pair of distinct Components where a file attributed to A — as a Symbol in it is ([`component-detect.md`](./component-detect.md) §12) — imports a module of B. Every import edge the language plugin reports counts — static, dynamic, a re-export, a side-effect import, `import x = require(…)`, a CommonJS `require("…")`, and a type-only import, which [`lang-plugin.md`](./lang-plugin.md) reports in the same shape (§4.2 there). A query such as `?raw` or `?inline` asks a bundler for the module in another form, so it is dropped first. Then the specifier decides which Component the module belongs to:

- **A relative specifier** joins the importing file's directory. The joined path belongs to the Component a file at that path would belong to, so it need not be a file the scan read: a JSON module, a stylesheet or a directory's index lies in the Component whose root holds its path. A specifier that climbs exactly to the workspace root names the module at its top level, which the Component rooted at `.` holds, if one is; one that climbs above the root names none.
- **A bare specifier** written in a file whose language keeps the ECMAScript module layout ([`lang-plugin.md`](./lang-plugin.md) §4.1) names a workspace package by its package name: `@scope/name` for a scoped specifier, otherwise its first segment, so `@acme/billing/invoice` imports `@acme/billing`. The names are npm's, so a Python `import config` names no npm package `config`, and goes to the next rule. The workspace packages are the `package.json#name` at each `workspace.managers[].roots` entry and each Component root, and a package belongs to the Component that holds its `package.json`, if one does. A package no Component holds is the end of no edge; its name still tells the decorator trace a workspace package from one outside the workspace ([lang-plugin.md](./lang-plugin.md) §5.2.4). A name two Components' manifests both declare names neither, and the scan warns once for each such name an import uses, naming the Components, so an edge left out for it is not missing silently.
- **Any other bare specifier** that the language plugin maps to a file the scan read — a path alias such as `compilerOptions.paths` writes, a path under `baseUrl` ([`call-resolution.md`](./call-resolution.md) §4.4.1, step 2), or the module path Python's resolver gives — belongs to the Component that holds that file: the first of the plugin's paths, in its order, that names one, each probed with the language's module layout, so Python's `core.models` reaches `core/models.py`. Unlike a relative specifier's path, the mapped path has to be a file the scan read, its parse finished in time or not: `baseUrl` maps every bare specifier, a registry package's included, to a path under it. A workspace package's name is read by the name alone, so an alias written the same way draws no edge where two Components claim the name or none holds it. So in an nx workspace, where projects import each other through `tsconfig.base.json` aliases, each such import draws the edge a relative import of the same file would. Every other bare specifier — a registry dependency, a Node built-in, an alias to nothing the scan read — is outside the graph.

A file the Document leaves out (`stats.skippedFiles`) contributes no edge, and neither does a file outside every Component. A `package.json` a Component holds that cannot be read or parsed ends the scan as Component detection's does ([`component-detect.md`](./component-detect.md) §7), since edges built without it would be missing silently. One no Component holds is passed over, since no edge ends at it, and `aburi scan` names it as an incident ([cli-spec.md](./cli-spec.md) §5.6): without its name, the decorator trace reads an import of that package as one from outside the workspace.

A resolved call between two Components adds no Component edge. A call into another Component goes through an import of it, which is already an edge. The resolved calls that do not are the ones workspace scope matched by a globally unique name alone ([`call-resolution.md`](./call-resolution.md) §4.6). Drawing a dependency from that evidence would put an arrow in the graph that no import supports. So every Component edge the scan writes is `via: "import"`.

## 12. SourceRange

```jsonc
{
  "file": "apps/billing/src/InvoiceService.ts",  // required, POSIX relative
  "startLine": 42,                            // required, 1-based
  "endLine": 91,                              // required
  "startColumn": null,                        // Class A (§1.1), 1-based; null until LSP enrichment
  "endColumn": null                           // Class A (§1.1), 1-based; null until LSP enrichment
}
```

`startColumn` / `endColumn` are filled in during LSP enrichment ([lsp-enrichment.md](./lsp-enrichment.md) §4.2). Until then — and under any LSP fallback ([lsp-enrichment.md](./lsp-enrichment.md) §6.2) — they are `null`, not absent: "no column recorded" is a value, not a missing field.

The Tree-sitter tier is not *unable* to produce a column — the parse tree carries one — but the in-tree TypeScript plugin deliberately does not publish it, so that every column in an Aburi IR comes from `textDocument/documentSymbol` and one convention about what a column counts. A plugin that has a column and wants to publish it may ([lang-plugin.md](./lang-plugin.md) §4.3); a successful LSP pass overwrites it either way.

A column counts **UTF-16 code units** from 1, whatever writes it: the unit an LSP server counts in unless a client asks for another, and a JavaScript string's index plus one. `startColumn` is the range's first unit and `endColumn` is one past its last, so a range that ends its line has the line's length plus one. A consumer counting code points (Python's `str`) or bytes (Go, Rust) converts on a line holding a character outside ASCII. A plugin publishing columns of its own follows the same rule.

They are **Class A** per §1.1. A writer MUST emit both keys on every `SourceRange`; a reader MUST read an absent key as `null`. They stay out of `required` only because promoting an optional field is breaking under §15.2 — see §15.4.

## 13. Fingerprint

```jsonc
{
  "api": "9ee77913af43",                      // required, 12 hex
  "logic": "7ecf8c1cebe7",                    // required, 12 hex
  "syntax": "a3f2e1d0c9b8",                   // required, 12 hex
  "shape": "51c0e7a29d14"                     // Class B (§1.1), 12 hex — present iff Symbol.shape is (§5.10)
}
```

See the separate document `fingerprint.md` for the exact computation. This document only stipulates that "there are three 12-hex strings", a fourth beside `Symbol.shape`, and that "the fingerprint computation includes no noise other than `generatedAt` / `stats` / array order".

Roles of the three axes:

| Axis | Changes when | Invariant under |
|---|---|---|
| `api` | kind / extKind / short name / signature / visibility / decorator (boundary or not) / export-name changes | body implementation changes |
| `logic` | changes to the rules, effects or middleware, or to the order of rules, local effects or middleware | local variable renames / method reordering / comments / added decoration calls / the order of propagated effects |
| `syntax` | any AST structural change | formatting-only changes |
| `shape` | a member of a data shape the Symbol declares added, removed or written otherwise (§5.10) | the order its members are written in, formatting, comments |

For symbols with `dropped: true`, `api`, `logic` and `syntax` are fixed to the 12-hex string `"000000000000"`, and `shape` is present only beside `Symbol.shape`.

## 14. Invariants

Guaranteed by Aburi internals. Item 20 restates the schema's own structural requirements, because nothing in the pipeline runs a schema validator — `readIR` checks `$schema` and hands the parsed object to the integrity checker — and the nineteen relational rules above it are statements about a Document of that shape:

1. `symbols[].id` is unique within the Document. A scan decides this per file as well, while the offending file can still be withdrawn and named (`lang-plugin.md` §7.2): an id carries the file its Symbol was declared in, so that check refuses both a file whose own candidates collide and a file that wrote an id naming some other file. Those two together are where a scan's duplicate is decided, and they are what a plugin author's test should assert against. What they cannot see is a duplicate that is correct in every file: two `DiscoveredFile`s reduced to one Document path read two files, and each mints ids naming its own path and unique among its own candidates, so both pass and only this rule sees the pair — discovery removes that group before extraction (`scan/discover.ts`) precisely so it stays unreachable. Beyond it this rule is the backstop for a Document *this* scan did not build: an artifact read back through `readIR`, or a future assembly path that does not go through the per-file check.
2. `components[].id` is unique within the Document
3. If `symbols[].component` is non-null, it exists in `components[].id`
4. If `dependencies[].from` / `to` is in symbol-id form, it exists in `symbols[].id`
5. If `dropped: true`, `dropReason` is non-null
6. `confidence` ∈ §5.4 enum
7. `effects[].id` is in the §9.1 core vocabulary or carries an `x-<plugin>:` prefix
8. `kind` is in the §5.1 enum
9. `extKind` is `null` or of the form `<namespace>(:<segment>)+` (at least 2 segments, arbitrarily deep)
10. Every path — `symbols[].source.file`, `moduleDirectives[].file`, `components[].roots[]`, `workspace.managers[].roots[]` — is non-empty, POSIX (forward slash, no backslash), not absolute, free of `..` segments, and free of `.` segments except for the bare `.` that names the workspace root; every `components[].publicApi[]` entry, a glob or a Symbol id rather than a path, is held only to being non-empty and free of backslashes, which is what the schema states for one, so `../shared/**` and `./src/**` pass. `workspace.root` anchors every path in the Document, so one that ascends past it names something the Document has no way to be about; and `./src/a.ts` beside `src/a.ts` is one file with two spellings, which by §3.1 is one file with two Symbol ids that #1 cannot see as a duplicate. This is the rule `makeSymbolId` applies on the way out, shared rather than restated, so the paths Aburi writes and the paths it accepts are one set. A consequence worth stating: a file whose *name* holds a backslash — legal on a POSIX filesystem — has no spelling in a Document at all, not even as a `stats.skippedFiles[].path`, so the scan leaves it out of `totalFiles` as well and reports it only to the caller. The same goes for a file whose first segment opens with one ASCII letter and `:` (`a:notes.ts`, or anything under a directory `d:data/`): this rule reads that as a Windows drive, and keeps reading it so on POSIX, because a Document written there has to mean the same thing read on Windows. That is unlike `:` and `#` anywhere else (`ab:notes.ts`, `src/x:y.ts`), which this rule admits and only §3.1 refuses, which is why a file those disqualify is still recorded by path. The files of `components[].publicModules[]` and of its names are paths under this rule as well. A Document holding an empty `publicApi` entry or one with a backslash fails the schema its own `$schema` names, so the scan stops rather than write one, and `aburi diff` and `aburi explain` refuse to read one
11. The array-ordering conventions (§1) are satisfied
12. If `dependencies[].via` is `"call"`, both `from` and `to` are symbol ids present in `symbols[].id` (strengthens #4 for call edges — a call edge with a component-id endpoint or a dangling symbol id is rejected outright)
13. Within `dependencies[]`, the triple `(from, to, via)` is unique — the same directed edge cannot be recorded twice
14. For every `Symbol.calls[]` entry with a non-null `resolved`, there is a matching Dependency `{ from: caller.id, to: resolved, via: "call" }` in `dependencies[]`, and conversely every `via: "call"` Dependency corresponds to at least one such Call entry (the call-graph projection is total and lossless in both directions). An entry with `passed: true` has a non-null `resolved`: a reference that names no Symbol is no call (§10)
15. When `stats.callResolution` is present, it is a faithful census of `symbols[].calls[]`: `totalCalls` equals the number of call sites, `resolvedCalls` equals the number with a non-null `resolved`, and the five `unresolved` buckets sum to the difference. A drift here would report unresolved calls the document does not contain, or hide ones it does. Its `generated` block is present exactly when a Symbol carries `inGeneratedFile`, holds the same census over those Symbols, and no bucket of it exceeds the same bucket of the whole: absent beside a marked Symbol, the authored census would count generated calls. A Symbol that carries `inGeneratedFile` needs `stats.callResolution` as well: the scan that marks a file writes the census beside the mark, so the two together are not a document that predates the counter
16. No `symbols[].id` and no `dependencies[].from` / `.to` uses a reserved language token (§3.5) — today that means no id begins `slice:`, which would be indistinguishable from a Slice id and would make the Slice-id derivation produce `slice:slice:…`
17. `symbols[].id` and `components[].id` satisfy the grammars of §3.1 and §4, and `symbols[].name` satisfies the qualified-name grammar of §3.1. Every other route to an id runs a constructor that enforces this; a document read from disk has its ids branded by a single whole-document assertion, and this is where they are actually checked
18. `workspace.languages` is non-empty, every entry satisfies the `LanguageId` grammar of §3.1, and every `symbols[].language` appears in it. The Document declares which languages it covers, so a Symbol in a language the Document does not list means either an incomplete declaration or a Symbol that does not belong to this scan
19. Every string the Document orders or identifies by is in Unicode NFC. §1.2 defines the rule, the fields it covers, and the two categories it deliberately excludes
20. The Document has the shape `aburi.ir.v1` requires: every field the schema lists as `required`, of the declared kind, at every depth. This one is different in kind from the nineteen above — they relate fields to each other, this one establishes that the fields are there to relate. The scope is the schema's requirements rather than "whatever the other invariants happen to read", because `readIR` brands its result `IR` on the strength of this check alone: a narrower check would hand `@aburi/diff` a Document with no `fingerprint` and let it fail outside anyone's error handling. When #20 fails it is reported **alone** — the nineteen are statements about a Document, and a value that fails #20 is not one. The restatement is kept honest by a test that reads `schema/aburi.ir.v1.json` and fails on a `required` entry with no counterpart
21. `stats.parsedFiles` never exceeds `stats.totalFiles`, and when `stats.skippedFiles` is present, its length is exactly `stats.totalFiles - stats.parsedFiles` and no path appears twice; no path appears twice in `stats.partlyReadFiles` either, and none that `stats.skippedFiles` holds, since a file the scan gave up on was not read in part. A **read-side** check: inside Aburi's own scan both sides reduce to the same sum of the same two counts, so the census clause cannot fire on a document it wrote. What it guards is a document arriving from disk or from another generator, which `aburi diff` is about to read to decide that an absent Symbol is a loss rather than a deletion — a list short by one entry sends it back to reporting a deletion nobody made. It does not, and cannot, cover a file that parsed successfully and yielded no Symbols: that file is counted in `parsedFiles`, appears in no array, and satisfies the check. The census clause is conditional on presence, because a document written before the field existed has no way to satisfy it and its absence is itself the answer — the enumeration is unavailable. The ordering clause is unconditional, and has to be: for such a document the subtraction is the only trace of a loss there is, so a reader that reaches for it needs it to mean what it says. `parsedFiles > totalFiles` otherwise satisfies every invariant here, and a reader taking the difference for a count reads a negative one as "nothing was lost"
22. Every `stats.declinedCalls[]` entry names a kept Symbol in `symbols[]` whose `calls[]` holds a call with the entry's `target` and `line`. A decline is recorded only for a call no plugin classified, so the call is still in `calls[]`. An entry naming an `effects[]` entry, a dropped Symbol or no Symbol at all describes a call the Document does not contain
23. The Symbols that share a `source.file` agree on `inTestFile` (§5.7), and on `inGeneratedFile` (§5.9): either every one of them carries the mark or none does. Both marks describe the file, and a reader files each Symbol's changes by them, so a file half marked would be reported in two places at once and counted in neither correctly. `testCode` describes one declaration, and is not held to this
24. A Symbol carries `shape` exactly when its `fingerprint` carries `shape`, and `fingerprint.shape` is the hash of `shape` ([`fingerprint.md`](./fingerprint.md) §6.1). The diff tells whether the members changed from the hash and which did from the members (§5.10), so a hash without its members gives it a change it cannot name, members without their hash a change it cannot see, and a hash over other members a change it names wrongly or one it misses. Of the four fingerprints this is the one a reader can recompute from the Document alone. The members' order is #11's, their spelling #19's
25. Only a kept class carries `fields`, and never an empty list (§5.11). The diff reads a class's `fields` as what it declares ([`diff-algorithm.md`](./diff-algorithm.md) §5.8), so a list on any other Symbol declares members of something that has none, and an empty one says a class declares nothing where a writer that found nothing omits the key. The members' order is #11's, their spelling #19's
26. Only a kept Symbol carries `routes`, never an empty list, or `unplacedRoutes`, and the `via: "http"` Dependencies are exactly the requests' `servedBy`: for each Symbol a kept Symbol's request lists, which is another kept Symbol holding `routes`, one Dependency `{ from: sender, to: server, via: "http", direction: "outbound" }` whose `effect` is the least id among the sender's effects whose request lists it, and no other (§5.12, §9.5). A `servedBy` is ascending and never empty. The two say the same thing as #14's pair does, so one without the other is an edge the Document cannot account for or a match it does not draw. Where any request lists what serves it, the matching was on, and each locally detected request of a kept Symbol is matched again against the `routes` the Document records ([`endpoint-matching.md`](./endpoint-matching.md) §5, §6): its `servedBy` is exactly the Symbols that answer gives, so an entry naming the sender, no Symbol, a dropped one, one serving no route, no route the request matches, a test file's route for a request a test file does not send, or a route matched less closely than another's, and a Symbol the answer gives that `servedBy` leaves out, are each a violation. One whose route matches as closely but for ending in a catch-all (the fourth count of §5 there) is none: a Document written before that count was compared lists it beside the others. A Document where no request lists one may have been scanned with `matchEndpoints: false` (§7 there), and is not matched again. The routes' order is #11's, their spelling #19's
27. Each name of `components[].publicModules[].names[]` leads to at most one of `symbols`, `package` and `file` (§4.1), and every Symbol it leads to is in `symbols[]`. The diff reads a name's Symbols through the pairs it made of them, so an id the Document does not hold would read as a name led elsewhere. The names' order is #11's, their spelling #19's
28. Each `moduleDirectives[]` entry lists at least one directive, and names no file `stats.skippedFiles` holds, whose text the Document says nothing of (§2.1). The files' order and the directives' is #11's, that each is listed once with it, and their spelling #19's

An invariant violation is a **fatal error**, not a warning.

## 15. Versioning

### 15.1 `$schema` URL

- Aburi writes `https://aburi.dev/schema/aburi.ir.v1.json`, the schema's `$id`
- `https://aburi.kage1020.com/schema/aburi.ir.v1.json` names the same v1. The schemas were served from that host before `aburi.dev`, and v1 being frozen, a Document written then stays valid: the schema accepts both values, `aburi diff` and `aburi explain` read both, and two Documents that differ only in which of the two they carry are one schema version to the mismatch check of [`diff-algorithm.md`](./diff-algorithm.md) §9.1. The config, diff and plugin manifest schemas accept their own `aburi.kage1020.com` URL beside the `aburi.dev` one in the same way
- Backward-compatible field additions: allowed within v1
- Field removal / type change / semantic change: goes to v2. Change `$schema` to `aburi.ir.v2.json`

### 15.2 Compatibility policy

| Change | Compatibility |
|---|---|
| Adding a required field | breaking |
| Adding an optional field | non-breaking |
| Adding an enum value (only where consumers tolerate unknowns) | non-breaking |
| Removing an enum value | breaking |
| Required → optional | non-breaking |
| Optional → required | breaking |
| Renaming a field | breaking |
| Changing array-ordering rules | breaking |

Because consumers may treat unknown `kind` values as errors, additions to the `kind` enum are also treated as breaking. `call` (§5.1) is the exception v1 made: it was added within v1, as an additive change, for registration calls, and covers the tests, suites and benchmarks a file declares as well. The rule types `propagate`, `defer` and `spawn` (§8.1) were added within v1 too: a consumer reads a rule it does not know by its payload, which every type writes in one of the same three fields. `extKind` / `derivedBy` / `effects[].id` (x- extensions) are close to free-form strings, so additions are unrestricted. `via` is not: the schema closes it with an `enum` (§11.1), so a value added to it is held to the same rule as `kind`.

### 15.3 Freezing the core effect vocabulary

The core effect vocabulary of §9.1 is **additive-only** within version v1. Deletion and semantic change are forbidden. Plugin extensions are fully separated by the `x-` prefix, so freezing the core does not hinder plugin evolution.

### 15.4 Deferred to v2

Shapes the schema would have if v1 were not frozen, recorded here so the reasoning is not rediscovered:

- **Promote the five Class A fields of §1.1 — `Symbol.component`, `Symbol.signature`, `Component.description`, `SourceRange.startColumn`, `SourceRange.endColumn` — into `required`.** Breaking per §15.2, and the breakage is concrete rather than theoretical: every document generated before the promotion becomes invalid, and `aburi diff` reads a committed IR as its base, so a repository that commits its IR would see a green CI turn red without anyone touching the repository. That every writer in this codebase already satisfies the constraint does not change that.

Whether the promotion is worth doing in v2 at all is open. The §1.1 reader rule already makes an absent key and `null` indistinguishable to every conforming consumer, so promoting buys stricter validation of third-party producers and nothing else.

- **Split `stats.skippedFiles[].reason: "unroutable"` into the two things it means.** It covers "this name holds `:` or `#`, so nothing in it can be given a Symbol id" and, for a scan that loads no language plugin at all and so gives discovery no extension to filter by, "no loaded plugin claims this extension". The two want different fixes — a rename, and a plugin — and the skip detail is currently what tells them apart. A distinct value (`unnameable`, say) would put the distinction where a machine reads it. A file of a language no plugin claims is otherwise never recorded: discovery lists none, and the scan names the Component that holds them instead ([`component-detect.md`](./component-detect.md) §6.5).

  Not v1: `reason` is a closed `enum` here and, as an inline copy (its `SkipReason`), in `aburi.diff.v1.json`, so a document carrying a new value is rejected by any validating reader. §15.2 permits enum additions "only where consumers tolerate unknowns", and this is the same condition the `kind` enum fails — Aburi's own CLI maps the reason through a table that is total over the union by design.

- **Give a Document path a way to spell a backslash.** A filename may contain one on any POSIX filesystem, and #10 refuses the character outright because `/` is the only separator a Document path has — so such a file is not merely unnameable by a Symbol id, it is unrecordable, and the scan has to drop it from `totalFiles` and report it out of band. An escape (`\\` for the literal, say) would let it be counted and skipped like any other loss.

  Not v1: every path in every document written so far would have to be read through the unescaping rule to stay correct, and a reader that does not know the rule turns `a\\b.ts` into a two-segment path — silently, and in the direction that invents a directory. The change is to how paths are *read*, which is the one kind of change a frozen wire format cannot absorb.

  What the gap costs downstream, so the v2 case is on the record: `aburi diff` separates a deletion from a loss using `stats.skippedFiles`, and a file the format cannot name is in no list at all. A file renamed into such a name between two revisions therefore has its base Symbols read as deletions somebody made. `aburi scan` gates on it in the run that hits it, but two documents compared later carry no trace.

## 16. Extension Points

Places where Aburi can be extended without forking the core:

| Extension target | Location | Extension form |
|---|---|---|
| Special concepts of a new language | `extKind` | `<namespace>:<kind>` |
| Runtime/library-specific effects | `effects[].id` | `x-<plugin>:<action>` |
| Additional extraction evidence | `derivedBy` | free-form string (by convention `<plugin>:<reason>`) |
| Logical Component boundaries | `components[]` (via config) | arbitrary |

To avoid breaking compatibility, the design is deliberately asymmetric: fields consumed by the Aburi core are strict enums, while fields extended by plugins are free-form strings.
