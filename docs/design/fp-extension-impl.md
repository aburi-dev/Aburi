# `fp:*` Extension Vocabulary — Concrete Specification

This document locks the concrete shape of the `fp:*` extension vocabulary — `fp:adt`, `fp:match`, `fp:effect`, and reserved successors — so that when the first functional-language plugin ships (Scala or Rust, per the roadmap), the vocabulary is already fixed and every subsequent FP plugin implements against the same target. It is a **vocabulary contract**, not a language selection: nothing here decides which language ships first.

## References:

- [extension-vocab.md](./extension-vocab.md) §3 — plugin manifest format (`provides.extKinds` / `provides.effects`) that declares these values.
- [extension-vocab.md](./extension-vocab.md) §5.2 — the `lang`-only ownership rule that makes `fp:*` an `extKind` namespace ownable by lang plugins.
- [extension-vocab.md](./extension-vocab.md) §5.3 — sub-namespace exclusive ownership.
- [extension-vocab.md](./extension-vocab.md) §6.1 — the duplicate-declaration behavior this document reuses for `fp:*` sub-namespace conflicts.
- [extension-vocab.md](./extension-vocab.md) §7 — the `VocabRegistry` API.
- [extension-vocab.md](./extension-vocab.md) §11 — the three-tier plugin support model (published / project / hint-only).
- [overview.md](./overview.md) §4 — the tag-propagation step where `fp:*` values are emitted; the pipeline already names `fp:match`, `fp:adt`, `fp:effect`.
- [ir-schema.md](./ir-schema.md) §5 — the Symbol record; `derivedBy` is a string array.
- [ir-schema.md](./ir-schema.md) §5.2 — `Symbol.extKind`, the primary carrier for every `fp:*` value in this document.
- [ir-schema.md](./ir-schema.md) §9 — the Effect record shape and §9.1 core vocabulary; §9.2 restricts extension effect ids to the `x-<plugin>:` prefix, which is why `fp:effect` cannot be an effect id and MUST be an `extKind` namespace.
- [fingerprint.md](./fingerprint.md) §3.1 — api input rules (relevant to variant addition).
- [drop-list.md](./drop-list.md) §4.1 — the data-model drop an `fp:adt` Symbol is exempt from.
- [fingerprint.md](./fingerprint.md) §4.1 — logic input rules (relevant to match arms).
- [lang-plugin.md](./lang-plugin.md) §2 — lang plugins own extraction and therefore vocab population.
- [lang-plugin.md](./lang-plugin.md) §4 — where `extKind` and `rules[]` are populated.
- [effect-plugin.md](./effect-plugin.md) — the concrete `effects[]` entries in §5.3 come from effect plugins.
- [multi-language-id.md](./multi-language-id.md) §6 — cross-language effect propagation, relevant to §5.
- [roadmap.md](../roadmap.md) — Later: FP proof of concept.

---

## 1. Purpose

The extraction pipeline in [overview.md](./overview.md) §4 already names three FP tags at the tag-propagation step: `fp:match`, `fp:adt`, `fp:effect`. But their concrete semantic mapping — which language construct emits which tag, how the tag participates in fingerprints, how it composes with existing effects — is undefined. If the first FP language plugin ships without that specification, a second FP plugin will disagree about (say) whether `Result<T, E>` is `fp:effect` or plain data, and the vocabulary will fragment.

This document locks the semantics so that (a) plugins target a stable contract and (b) diff behavior is predictable across languages. It intentionally leaves language selection unresolved: the roadmap says "Scala or Rust"; this document is written to be implementable by either (or by Kotlin, or Haskell, or F#).

Slot placement in the vocabulary framework:

- `fp:*` is a `lang`-plugin-only prefix, ownable exclusively through `provides.extKindPrefixes` and `provides.extKinds` ([extension-vocab.md](./extension-vocab.md) §5.2, §6.1).
- Sub-namespaces `fp:adt`, `fp:match`, `fp:effect` are individually ownable. This document enumerates them as pre-approved slots — a plugin claiming one of them still MUST declare it in its plugin manifest, but the declaration will not conflict with a central reservation ([extension-vocab.md](./extension-vocab.md) §5.1).
- Optional reserved sub-namespaces `fp:typeclass`, `fp:hkt` are also pre-approved but not required by any current plugin (§6).
- Effect ids (`Symbol.effects[].id`) are constrained by [ir-schema.md](./ir-schema.md) §9.1/§9.2 to the core vocabulary or the `x-<plugin>:` prefix, and by [extension-vocab.md](./extension-vocab.md) §6.1 to `type: effects` plugins only. Consequently `fp:*` values MUST land on `Symbol.extKind`, never on `Symbol.effects[].id`.

## 2. Placement in the pipeline

`fp:*` values are emitted during the tag-propagation step of [overview.md](./overview.md) §4. Concretely, they land in two IR slots:

- `Symbol.extKind` — the primary carrier for every `fp:*` value in this document (`fp:adt:*`, `fp:match(:exhaustive)`, `fp:effect:*`). Follows the `<namespace>(:<segment>)+` grammar of [ir-schema.md](./ir-schema.md) §5.2.
- `Symbol.rules[]` — the existing `"match"` and `"case"` rule values ([ir-schema.md](./ir-schema.md) §8.1): one `match` for each match expression the enclosing Symbol contains, and one `case` for each of its arms (§4.3).

No new IR field is introduced. Concrete effect ids inside a Symbol carrying `extKind: "fp:effect:*"` (e.g. `db.write`, `network.http`, `x-prisma:query`) go in `Symbol.effects[]` under their existing shape — see §5.3 for the composition rule.

## 3. `fp:adt` — Algebraic data types

### 3.1 Semantic definition

`fp:adt` classifies a declared sum-of-products type: a closed set of variants where each variant carries zero or more fields. Language mapping:

| Language | Construct that emits `fp:adt` |
| --- | --- |
| Scala | `sealed trait` / `sealed abstract class` + case classes/objects |
| Rust | `enum Foo { A, B(u32), C { x: i32 } }` |
| Kotlin | `sealed class` / `sealed interface` + subclasses |
| Haskell | `data Foo = A \| B Int \| C { x :: Int }` |
| F# | discriminated union `type Foo = A \| B of int` |
| Swift | `enum` with associated values |

### 3.2 Sub-values

Three sub-values are pre-approved. A plugin MUST emit at least `fp:adt:sum`; the others are refinements.

| Sub-value | Meaning | Emission rule |
| --- | --- | --- |
| `fp:adt:sum` | Two or more variants, at least one variant may carry payload | Always emitted for a multi-variant type; default when a plugin cannot determine variant shape |
| `fp:adt:product` | Single variant with fields — a record / struct treated as an ADT-of-one for symmetry | Emitted when the plugin classifies a record as ADT-shaped (Scala `case class` with no sibling, Rust struct-in-enum) |
| `fp:adt:enum` | Multiple variants, all payload-free — a C-style enum | Optional; MAY be omitted, in which case the plugin falls back to `fp:adt:sum` |

Rule FP-A1: exactly one `fp:adt:*` sub-value per Symbol. A Symbol MUST NOT carry both `fp:adt:sum` and `fp:adt:product`.

### 3.3 Symbol shape

Rule FP-A2 (one Symbol per ADT declaration): an ADT declaration produces exactly one Symbol. Variants do **not** get their own Symbols unless a variant carries standalone logic (a method body inside a Scala case class, a Rust `impl Foo::A` block). This mirrors the existing DataModel treatment in [ir-schema.md](./ir-schema.md) §5 — record types are one Symbol per declaration.

The Symbol's fields:

```jsonc
{
  "id": "scala:app/domain/Order.scala#Order",
  "kind": "type",
  "extKind": "fp:adt:sum",
  "derivedBy": ["lang:scala:adt"],
  // ... other fields per ir-schema §5
}
```

Rule FP-A3: `derivedBy` is a string array ([ir-schema.md](./ir-schema.md) §5, §5.5). At least one entry MUST identify the emitting plugin under an owned prefix (per the plugin's `provides.derivedByPrefixes[]`), so the vocabulary registry can attribute ownership. Other entries (e.g. core extraction rules) MAY appear alongside.

### 3.4 Public API implication

Adding or removing a variant on an ADT changes the api fingerprint. Two rules make that hold: the core keeps the Symbol, and the variants are in an input the api fingerprint reads.

Rule FP-A5 (an ADT is not dropped as a data model): the core drops a `type` or `interface` declaration as a data model, which fixes its fingerprints to `000000000000` ([drop-list.md](./drop-list.md) §4.1, [fingerprint.md](./fingerprint.md) §6), and it keeps a Symbol whose `extKind` lies under `fp:adt:` from that drop, whatever kind the plugin gives it. A type alias's shape is not a contract the core reads; an ADT's variants are what callers construct and match on. Every other drop rule still applies: a re-export is dropped, and a language or framework plugin's `symbolDropHint` may drop an ADT as it may any Symbol.

The api input holds no type shape of its own — it reads `kind`, `extKind`, `shortName`, `visibility`, `exportedAs`, `decorators` and `signature` ([fingerprint.md](./fingerprint.md) §3.1) — so the variants go in the ADT's `signature`. A variant is a constructor: `Some(value)` builds an `Option[A]` as a call does, so the constructors are the callable surface the type has ([ir-schema.md](./ir-schema.md) §7). They are written in `outputs` rather than `inputs` because the api input leaves a parameter's name out, and the variant's name is what a renamed variant changes; `outputs` is hashed whole.

Rule FP-A4: an `fp:adt` Symbol's `signature.outputs` MUST list its variants, one entry per variant, written as its constructor with its fields (`Some(value: A)`, `None`) and sorted by variant name since the variants are unordered (FP-M6); the ADT's own type parameters go in `typeParameters`, and `inputs` and `throws` are empty. Adding a variant then surfaces as an api-fingerprint change on that Symbol, exported or not. Renaming a variant, changing a variant's field shape, and removing a variant change the same entries and follow from the same rule.

## 4. `fp:match` — Pattern match expressions

### 4.1 Semantic definition

`fp:match` classifies a control-flow construct that dispatches by structural pattern on an ADT value or a literal, exhaustively considered by the language. Language mapping:

| Language | Construct that emits `fp:match` |
| --- | --- |
| Scala | `x match { case A => ...; case B(y) => ... }` |
| Rust | `match x { A => ..., B(y) => ... }` |
| Kotlin | `when (x) { is A -> ...; is B -> ... }` (structural form) |
| Haskell | `case x of A -> ...; B y -> ...` |
| F# | `match x with \| A -> ... \| B y -> ...` |
| Swift | `switch x { case .a: ...; case .b(let y): ... }` |

Rule FP-M1 (TS `switch` is NOT `fp:match`): a TypeScript `switch(true) { case cond: ... }` or plain `switch(x)` does NOT emit `fp:match`. It falls back to the existing `"switch"` and `"case"` rules, which the logic input reads ([fingerprint.md](./fingerprint.md) §4.1). Rationale: TS `switch` is not structural pattern-matching against an ADT; it is value equality, and treating it as `fp:match` would blur two very different diff signals.

### 4.2 Sub-values

| Sub-value | Meaning | Emission rule |
| --- | --- | --- |
| `fp:match` | Match expression detected; exhaustiveness not asserted | Always emitted for a match expression |
| `fp:match:exhaustive` | The compiler / plugin can prove the match covers all variants of its scrutinee's ADT | Optional; emitted only when the plugin can trivially detect it (e.g. no `_` wildcard, and the scrutinee is a `sealed` type known to the plugin) |

Rule FP-M2: at most one of these two sub-values per Symbol. `fp:match:exhaustive` implies `fp:match` (never emit both on the same Symbol).

### 4.3 Symbol shape

Rule FP-M3: for each match expression, the enclosing Symbol's `rules[]` picks up one `"match"` rule, its `condition` the scrutinee, followed by one `"case"` rule per arm, its `condition` the arm's pattern with any guard (`B(y) if y > 0`), and `_` for a wildcard. That is the shape a TypeScript `switch` statement gives, one `switch` rule and a `case` rule per clause ([ir-schema.md](./ir-schema.md) §8.1). Additionally, if match is the Symbol's primary construct (e.g. an interpreter dispatch function whose body is one big `match`), the Symbol's `extKind` is set to `fp:match` or `fp:match:exhaustive`. When match is only one construct among many inside the Symbol body, `extKind` is left as whatever the enclosing Symbol's classification is; only `rules[]` picks up the `"match"` marker.

Rule FP-M4 (multiple matches, one Symbol): a Symbol body containing several match expressions gets one `"match"` rule for each, each followed by its own arms' `"case"` rules, in source order. The logic input reads every rule in that order ([fingerprint.md](./fingerprint.md) §4.1), so the `match` rules are what tell two matches of two arms from one match of four.

### 4.4 Diff behavior

Match arm addition or removal MUST participate in the `logic` fingerprint input, same treatment as a `switch` clause: each arm is a `case` rule (FP-M3), and the logic input reads every rule ([fingerprint.md](./fingerprint.md) §4.1). An edit to an arm's pattern or guard changes that rule's `condition`, and moves `logic` too. This is the primary diff signal for `fp:match`.

Rule FP-M5 (exhaustiveness transition is an api change): transitioning between `fp:match` and `fp:match:exhaustive` on the same Symbol surfaces as an `api` fingerprint change, whether or not the Symbol is exported, and moves neither `logic` nor `syntax` on its own. `extKind` is an api input of every Symbol and the logic input does not read it ([fingerprint.md](./fingerprint.md) §3.1, §4.1); see §11.3. The arm whose addition makes a match exhaustive moves `logic` and `syntax` as any arm does. Exhaustiveness can also flip with no edit to the Symbol, when a variant is added to or removed from the scrutinee's ADT elsewhere, and then `api` alone moves (FP8).

Rule FP-M6 (arm reorder is not a logic change unless the language cares): if the language's semantics do not depend on arm order (Scala, Rust, Haskell all match first-to-last but the ADT variants are unordered per §3.4), then reordering arms that all match distinct variants MUST NOT change the logic fingerprint. Concretely: when every arm of a match names a distinct variant, with no guard and no wildcard, the plugin writes its `case` rules sorted by variant name, each followed by the rules its arm holds; any other match's `case` rules stay in source order, since there the position of a wildcard or a guard decides which arm runs. A Symbol's rules are in ascending `line` order ([ir-schema.md](./ir-schema.md) §1), and a rule's line is no input of the logic fingerprint ([fingerprint.md](./fingerprint.md) §4.1), so the plugin writes every rule of such a match at the match's own line: reordered arms then move no rule, its line included.

## 5. `fp:effect` — Effect systems

### 5.1 Semantic definition

`fp:effect` classifies a value that represents a deferred / effectful computation — a first-class effect that the language distinguishes from plain data. Language mapping:

| Language | Construct that emits `fp:effect` |
| --- | --- |
| Scala | `IO[A]` (cats-effect), `ZIO[R, E, A]`, `Future[A]` (deferred variant) |
| Rust | `impl Future<Output = A>`, `async fn` return type |
| Kotlin | `suspend fun` return position, `Deferred<A>`, `Flow<A>` (streaming variant) |
| Haskell | `IO a`, `STM a` |
| F# | `Async<A>`, `Task<A>` |

### 5.2 `extKind` integration

`fp:effect:<kind>` is an `extKind` sub-namespace, not an `Effect.id`. This is a hard constraint from the surrounding schema: [ir-schema.md](./ir-schema.md) §9.1/§9.2 restricts `Effect.id` to the core vocabulary or the `x-<plugin>:` prefix, and [extension-vocab.md](./extension-vocab.md) §6.1 says a `type: lang` plugin declaring `effects` / `effectPrefixes` is a manifest validation error. Modelling `fp:effect:*` as `extKind` respects both.

A Symbol whose primary shape is an effect wrapper carries the wrapper in `extKind`, and its concrete side effects (if any) go in `effects[]` under the existing core vocabulary or an `x-<plugin>:` effect id:

```jsonc
{
  "id": "scala:app/service/OrderRepo.scala#OrderRepo.save",
  "kind": "method",
  "extKind": "fp:effect:io",
  "derivedBy": ["lang:scala:effect-wrapper"],
  "effects": [
    { "id": "db.write",          "target": "doobie.update",       "line": 42, "plugin": "effects-doobie", "confidence": "high" },
    { "id": "x-doobie:transact", "target": "IO.transact",         "line": 44, "plugin": "effects-doobie", "confidence": "high" }
  ]
}
```

Rule FP-E1: `<kind>` in `fp:effect:<kind>` is a sub-namespace ownable exclusively by one `type: lang` plugin, via `provides.extKindPrefixes: ["fp:effect"]` or an individually-enumerated `provides.extKinds[]` entry. Two plugins claiming the same `<kind>` is a startup error per [extension-vocab.md](./extension-vocab.md) §6.1.

Rule FP-E2: `<kind>` MUST match `[a-z][a-z0-9-]*` (lowercase kebab-case). This aligns with the `extKind` segment grammar in [extension-vocab.md](./extension-vocab.md) §3.4 (`provides.extKinds[].id` pattern).

### 5.3 Interaction with concrete effects

Rule FP-E3 (composition, not replacement): a Symbol carrying `extKind: "fp:effect:io"` that internally calls `db.query` emits `db.query` in `effects[]` exactly as any non-FP Symbol would. The FP wrapper does not hide the concrete effect; the two facets describe complementary information — `extKind` says "this returns a deferred computation of the given shape" and `effects[]` says "the deferred computation touches these concrete side-effect targets when executed".

Rationale: a downstream consumer that filters for `db.*` effects still finds this Symbol; a consumer that groups Symbols by effect wrapper (via `extKind`) still sees the IO wrapping. Replacing the concrete effect list with an `extKind`-only representation would drop the more precise information.

### 5.4 Boundary detection

Rule FP-E4: an `fp:effect:*` wrapper is carried by `extKind` alone. A Symbol has no Boundary tag of its own to carry it — `boundary` is a decorator's, the framework plugin's finding that a decorator makes its Symbol an entry point ([ir-schema.md](./ir-schema.md) §6) — and none is needed: `extKind` is an api input of every Symbol, exported or not (§8), so wrapping a public function's result in an effect, or unwrapping it, moves its api fingerprint, and a consumer that looks for the effect-returning members of a public API reads the `fp:effect:` prefix beside the Symbol's export, as it reads `Promise<T>` off a TypeScript Symbol's `signature`.

### 5.5 Cross-language interaction

An `fp:effect:*` value on a Symbol whose call sites reach into another language follows [multi-language-id.md](./multi-language-id.md) §6: the caller Symbol's `extKind` and its own `effects[]` are emitted as usual; the receiver's `effects[]` is NOT injected back. This document adds no new cross-language rule.

## 6. Additional vocabulary reserved

Two sub-namespaces are pre-approved for future FP plugin use but are not required by any current plugin. Their reservation prevents a later plugin from claiming them for an unrelated purpose.

| Sub-namespace | Purpose | Status |
| --- | --- | --- |
| `fp:typeclass` | A type class / trait constraint that provides ad-hoc polymorphism. Scala `implicit`/`given`, Rust `trait` bounds, Haskell `class`. | Reserved; plugin MAY emit; not required |
| `fp:hkt` | A higher-kinded type parameter (`F[_]`, `Functor[F]`). Scala, Haskell, Kotlin (via Arrow) express these directly. | Reserved; plugin MAY emit; not required |

Rule FP-R1: any use of these namespaces by a plugin MUST still be declared in the plugin's manifest per [extension-vocab.md](./extension-vocab.md) §3. Reservation here means "central table won't reject the declaration", not "plugin can skip declaring".

Rule FP-R2: `fp:typeclass` and `fp:hkt` are NOT required by any conformance test for a first FP plugin. A plugin that emits only `fp:adt`, `fp:match`, `fp:effect` is a conformant FP language plugin.

## 7. Vocabulary registration

Every `fp:*` value used by a plugin MUST appear in its plugin manifest ([extension-vocab.md](./extension-vocab.md) §3.1). The manifest carries the values under `provides.extKinds[]` (each entry `{ id, baseKind, description }`) and/or `provides.extKindPrefixes[]` when the plugin owns a whole sub-namespace.

Example manifest fragment for a Scala plugin using individual enumeration for the closed set of well-known values and prefix ownership for the open `fp:effect` sub-namespace:

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.plugin.v1.json",
  "name": "lang-scala",
  "version": "1.0.0",
  "type": "lang",
  "languageId": "scala",
  "engines": { "aburi": "^1.0.0" },
  "provides": {
    "effects": [],
    "effectPrefixes": [],
    "extKinds": [
      { "id": "fp:adt:sum",         "baseKind": "type",     "description": "Sealed hierarchy with 2+ variants." },
      { "id": "fp:adt:product",     "baseKind": "type",     "description": "Single-variant record / case class treated as ADT-of-one." },
      { "id": "fp:adt:enum",        "baseKind": "type",     "description": "Payload-free variants." },
      { "id": "fp:match",           "baseKind": "function", "description": "Match expression; exhaustiveness unknown." },
      { "id": "fp:match:exhaustive","baseKind": "function", "description": "Match expression proven exhaustive." }
    ],
    "extKindPrefixes": ["fp:effect"],
    "derivedByPrefixes": ["lang:scala"],
    "frameworks": []
  }
}
```

Rule FP-R3: an extractor emitting an `fp:*` value not covered by either `provides.extKinds[]` (as an individual id) or `provides.extKindPrefixes[]` (as a prefix) is an extraction error per [extension-vocab.md](./extension-vocab.md) §6.3 (undeclared values). This is what forces vocabulary to be visible in the plugin manifest at all times.

Rule FP-R4: this document adds no new central reservation ([extension-vocab.md](./extension-vocab.md) §5.1). §5.2 already permits `type: lang` plugins to own `fp:*` sub-namespaces individually via `extKindPrefixes` or `extKinds`; §6.1 already enforces exclusive sub-namespace ownership. The three sub-namespaces here (`fp:adt`, `fp:match`, `fp:effect`) are enumerated as pre-approved slots so the first FP language plugin's declaration goes through without discovery friction.

## 8. Fingerprint impact summary

| Change | Fingerprint bucket | Notes |
| --- | --- | --- |
| Add a variant to an ADT, exported or not | api | Rules FP-A4 and FP-A5 — the ADT is kept, and the variants are its `signature.outputs`, an api input ([fingerprint.md](./fingerprint.md) §3.1) |
| Rename a variant on an ADT | api | Same rule |
| Change a variant's field shape (add/remove/rename field) | api | Same rule |
| Add or remove a `match` arm, or edit its pattern or guard | logic | Rule FP-M3 — each arm is a `case` rule, which the logic input reads ([fingerprint.md](./fingerprint.md) §4.1) |
| Reorder match arms across distinct variants (no wildcards) | none | Rule FP-M6 — arms normalized before fingerprinting |
| Transition `fp:match` ⇄ `fp:match:exhaustive` | api | Rule FP-M5 — `extKind` is an api input of every Symbol |
| Wrap / unwrap a return value in `fp:effect:io` (etc.), on a public or a private Symbol | api | `extKind` is an api input of every Symbol, exported or not ([fingerprint.md](./fingerprint.md) §3.1) — the wrapper changes what callers see; concrete `effects[]` entries typically move alongside it, and move `logic` |
| Change `<kind>` under `fp:effect:<kind>` (e.g. `future` → `io`) | api | `extKind` changed |

## 9. Non-goals

### 9.1 Language selection

This document does not choose a language. The first plugin to write the vocabulary is Rust's (§12), and every rule here stays language-agnostic within the FP family.

### 9.2 Concrete tree-sitter query examples

Extraction lives in each language plugin and its reference implementation. This document specifies **what** to emit, not **how** to detect it in a specific tree-sitter grammar.

### 9.3 Diff-time exhaustiveness proof

Rule FP-M2 says a plugin MAY emit `fp:match:exhaustive` when the plugin can trivially detect exhaustiveness (sealed type, no wildcard). This document does NOT require the plugin to run a compiler-grade exhaustiveness check at extraction time; those checks require full type resolution which the untyped tier does not have.

### 9.4 Interop between two FP languages in the same monorepo

A Scala plugin and a Rust plugin coexisting in one monorepo falls under [multi-language-id.md](./multi-language-id.md). This document only specifies within-one-language semantics. Cross-language `fp:effect` composition is out of scope here.

## 10. Verifiable Properties

| ID | Input | Expected |
| --- | --- | --- |
| FP1 | Scala plugin emits `extKind: "fp:adt:sum"` and `fp:adt:sum` is declared in the plugin manifest's `provides.extKinds[]` | Extraction succeeds; Symbol's `extKind` is `"fp:adt:sum"` |
| FP2 | Plugin emits `extKind: "fp:adt:xyz"` NOT covered by `provides.extKinds[]` or `provides.extKindPrefixes[]` | Extraction error per [extension-vocab.md](./extension-vocab.md) §6.3 |
| FP3 | Same Symbol carries both `fp:adt:sum` and `fp:adt:product` | Extraction error per Rule FP-A1 |
| FP4 | ADT declaration with 3 variants, plugin emits 1 Symbol for the ADT | `symbols[]` contains exactly 1 Symbol; no per-variant Symbols unless a variant has standalone logic |
| FP5 | Add a variant to an `fp:adt` Symbol between two scans, exported or not | The Symbol is `dropped: false` in both scans (Rule FP-A5), and its api fingerprint changes |
| FP6 | Add an arm to a match expression inside Symbol S | S's `rules[]` gains a `case` rule among that match's (Rule FP-M3), and its logic fingerprint changes |
| FP7 | Reorder two match arms that match distinct variants, no wildcards | logic fingerprint of the enclosing Symbol is UNCHANGED (Rule FP-M6) |
| FP8 | Transition `extKind: "fp:match"` → `"fp:match:exhaustive"` on the same private Symbol | api fingerprint changes; logic fingerprint does NOT change (Rule FP-M5) |
| FP9 | Scala Symbol has `extKind: "fp:effect:io"` and calls `db.query` inside | `extKind` is `"fp:effect:io"` and `effects[]` contains a `db.write` entry with the shape from [ir-schema.md](./ir-schema.md) §9 (Rule FP-E3) |
| FP10 | A public Symbol's return type made `impl Future<Output = User>` from `User` | Its `extKind` is `fp:effect:future`, and its api fingerprint changes while logic does not (Rule FP-E4) |
| FP11 | TS `switch(x)` construct in a TS Symbol | `rules[]` contains `"switch"`; does NOT contain `"match"`; `extKind` does not become `fp:match` (Rule FP-M1) |
| FP12 | Two lang plugins both declare `provides.extKindPrefixes: ["fp:effect"]` | Startup error per [extension-vocab.md](./extension-vocab.md) §6.1 (duplicate `extKindPrefixes`) |
| FP13 | Plugin declares `provides.extKinds[].id: "fp:effect:IO"` (uppercase) | Manifest validation error: id must match `[a-z][a-z0-9-]*(:[a-z][a-z0-9.-]*)+` per [extension-vocab.md](./extension-vocab.md) §3.4 |
| FP14 | Plugin emits `fp:typeclass:trait` declared in its manifest | Extraction succeeds; no central-reservation conflict (Rule FP-R1) |
| FP15 | Plugin A declares `provides.extKindPrefixes: ["fp:typeclass"]`; plugin B independently declares the same prefix | Startup error per [extension-vocab.md](./extension-vocab.md) §6.1 — reserved namespaces still enforce exclusive ownership at declaration time |
| FP16 | `type: effects` plugin declares `provides.extKindPrefixes: ["fp:effect"]` | Manifest validation error per [extension-vocab.md](./extension-vocab.md) §6.1 — `type: effects` may not declare `extKindPrefixes` |

## 11. Design Decisions

### 11.1 Why lock the vocabulary before choosing a language

A first-mover FP plugin will emit whatever vocabulary it needs to describe the Symbols it finds. If Scala ships first with `fp:effect:io`, a later Rust plugin might reach for a different framing (`fp:async` outside the `fp:effect` namespace, say) and the diff behavior between the two would become inconsistent — a diff report on a mixed codebase would look different depending on which subset of files changed. Locking the vocabulary up front avoids that fragmentation.

### 11.2 Why one Symbol per ADT declaration instead of one per variant

Variants are structural, not behavioral: two ADTs with the same variant set are the same ADT. Emitting one Symbol per variant would double-count the type-level information, force downstream consumers to reassemble the variants back into a type, and interact awkwardly with fingerprinting (an api change on the ADT would fan out to many Symbol changes). The chosen model matches DataModel treatment in [ir-schema.md](./ir-schema.md) §5, keeping the mental model uniform.

### 11.3 Why exhaustiveness transitions are api, not logic

Exhaustiveness describes what the Symbol does with its inputs internally, which reads like a logic fact. It is written on `extKind`, though (FP-M3), and the api fingerprint reads `extKind` for every Symbol, exported or not ([fingerprint.md](./fingerprint.md) §3.1, A11): a classifier's name for a Symbol's role is read as part of its contract, so a function that becomes a React component or a route that becomes a plain function is never mistaken for a body edit. A plugin cannot exempt one family of values from that. The noise this costs is bounded: the extKind is set only where match is the Symbol's primary construct (FP-M3), and the arm that completes the match moves `logic` beside it, so the change reads as an API change with the logic change that caused it. It can also flip when the scrutinee's ADT changes elsewhere, and then reads as an api change alone.

### 11.4 Why `fp:effect` lives on `extKind` and composes with concrete `effects[]` entries instead of replacing them

Two constraints combine to fix this design. First, [ir-schema.md](./ir-schema.md) §9.2 restricts `Effect.id` to the core vocabulary or an `x-<plugin>:` prefix, and [extension-vocab.md](./extension-vocab.md) §6.1 forbids `type: lang` plugins from declaring `effects` at all — an `fp:effect:io` effect id would violate both. `extKind` on the other hand explicitly reserves `fp:*` for lang plugins ([ir-schema.md](./ir-schema.md) §5.2 line 160). Modelling `fp:effect:*` on `extKind` is the only shape all three docs agree on.

Second, two audiences read a Symbol: an infrastructure reviewer scanning `effects[]` for `db.*` / `network.*` to sanity-check that new code touches the right systems, and a program-model reviewer scanning `extKind` for `fp:effect:*` to reason about referential transparency. Replacing the concrete `effects[]` entries with an `extKind`-only representation would blind the infrastructure reviewer; suppressing `extKind` would blind the program-model reviewer. Emitting both preserves both signals with no schema violation.

### 11.5 Why reserve `fp:typeclass` and `fp:hkt` now

These are the two next-most-common FP concepts after ADT / match / effect. A first-mover plugin that decides to skip them today leaves the door open for a future plugin to add them — but only if the vocabulary framework hasn't already given `fp:typeclass` to some unrelated feature. Reserving them now costs nothing (no code, no test) and prevents a future collision. The reservation is analogous to how Unicode reserves code-point blocks ahead of allocation.

## 12. The Rust plugin

`@aburi/lang-rust` is the first plugin to write the vocabulary ([lang-rust.md](./lang-rust.md) §5.4). It declares `fp:adt:sum`, `fp:adt:product`, `fp:adt:enum`, `fp:match` and `fp:match:exhaustive` one by one, and owns the prefix `fp:effect`:

| Rule | How the Rust plugin keeps it |
| --- | --- |
| FP-A1, FP-A2 | An `enum` is one Symbol of kind `enum`. Its variants are no Symbols; its `impl` blocks' methods are, under its name. A struct is a class, not an ADT, and is dropped as a `pure DTO` where it has fields |
| §3.2 | An enum whose variants all hold no data is `fp:adt:enum`, one of a single variant among them; an enum of one variant holding data is `fp:adt:product`; any other, an empty one included, is `fp:adt:sum` |
| FP-A4 | The variants are the enum's `signature.outputs`, each as its constructor writes it (`Circle(f64)`, `Rect { w: f64, h: f64 }`, `Unit`, `Red = 1`), sorted by name |
| FP-M2, FP-M3 | Every `match` is a `match` rule and a `case` rule per arm. A function or method whose body is the one `match` and nothing else is `fp:match:exhaustive` where its arms, with no guard and no arm that catches all, name every variant of one enum its module declares, through the enum's name or `Self`, or of the prelude's `Option` or `Result`; `fp:match` otherwise |
| FP-M6 | Arms that each name variants of their own (an or-pattern names several), with no guard and no catch-all, are read in variant order, every rule of the match at the match's line |
| §5 | An `async fn` is `fp:effect:future`, and so is a function returning a `Future`, an `IntoFuture` or a `BoxFuture`, through `impl`, `dyn`, `Pin` and `Box`; one returning a `Stream` or a `BoxStream` is `fp:effect:stream`. The wrapper takes precedence over a match the body is |

