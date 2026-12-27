# Markdown Projection

The convention for deterministically deriving human- and AI-readable Markdown from the IR (`aburi.ir.v1`) and the Diff (`aburi.diff.v1`).

See:
- [`ir-schema.md`](./ir-schema.md) — the data structures the projection is derived from
- [`diff-algorithm.md`](./diff-algorithm.md) — the source data for the diff Markdown
- [`extension-vocab.md`](./extension-vocab.md) — display units for vocab

---

## 1. Purpose

The L3 IR is JSON that prioritizes machine readability above all.
It is rendered as Markdown to serve three human + AI use cases: "viewed in a PR comment", "read on first contact with a repository", and "querying a single symbol via `aburi explain`".

The projection is **deterministic**: the same IR always produces the same Markdown.

## 2. Output file layout

```
.aburi/
├─ workspace.md                       # L0 monorepo overview
├─ components/
│  ├─ billing.md                      # L1 + L2 (all symbols of the billing component)
│  ├─ pricing.md                      # L1 + L2
│  └─ shared.md                       # L1 + L2
├─ diff.md                            # output of aburi diff
└─ diff.full.md                       # aburi diff --max-bytes, only when the cap shortened diff.md
```

- workspace.md: always a single file, and removed by an `aburi scan --format json`
- `components/<id>.md`: one file per component (L1 + L2 combined), and, after an `aburi scan`,
  none for a component the IR does not hold: `aburi scan` removes the page of one renamed or
  removed since, and every page under `--format json`, recognising a page by its name and its first
  line, `# Component: <id>` (§5.1), so files of anyone else's in `components/` stay
  ([`cli-spec.md`](./cli-spec.md) §5.3)
- diff.md: generated only when `aburi diff` runs
- diff.full.md: the same diff with no size cap, written only when `--max-bytes` changed `diff.md`
  and removed by every other `aburi diff` run (§6.4)
- `aburi explain` writes nothing here: it prints to stdout, or writes the path `--output` names (§7)

### 2.1 Why L2 is combined per component

One file per symbol would explode the file count (hundreds to thousands) and scatter git diffs.
L1 (architecture) and L2 (symbol details) are combined within a component: 1 component = 1 file.

If a huge component (>500 symbols) becomes hard to read, a future split into `components/<id>/symbols.md` will be considered, but currently the combined form is kept.

## 3. Common format conventions

### 3.1 Markdown dialect

- CommonMark + GitHub-Flavored Markdown (tables / `<details>` / fenced code blocks)
- mermaid diagrams use ```` ```mermaid ```` fences (GitHub native rendering)
- HTML tags are limited to `<details>` / `<summary>` / `<sub>` (kept minimal for CommonMark compatibility)

### 3.2 Ordering conventions (fixed for diff stability)

| Target | Order |
|---|---|
| Component | ascending by `id` |
| Files (within a component) | ascending by `path` |
| Symbol (within a file) | ascending by `source.startLine` (ties broken by `id` ascending) |
| Decorator (display) | ascending by `line` |
| Rule / Effect / Call | ascending by `line` (= source order) |
| Dependency | lexicographic by `(from, to, via)` |
| Diff symbol entries (within each section) | ascending by `id` |

The ordering conventions match the JSON side (ir-schema §1). If the projection changed the order, diffs would become meaningless.

### 3.3 Path display

- Always POSIX (forward slashes)
- Relative to the workspace root
- Wrapped in backticks: `` `apps/billing/src/InvoiceService.ts` ``
- Where a `diff.md` row says where a Symbol is, the path is followed by its line, in the same span:
  `` `apps/billing/src/InvoiceService.ts:42` ``. The line is the head's. A location read in the
  base says so — a removed Symbol, an Unknown one only the base read and the lines of its rules,
  effects and calls, a `-` line of a diff block (§6.2.1) and the base side of a move within a
  file — as `` `src/a.ts:9` (base) ``, and as `base L12` where the row names the file already. Written bare, a base line sends a reader who
  opens the head to whatever is on that line now: in one report a removed function's `src/a.ts:9`
  was, in the head, the line of `main`.
- With `sourceUrl` (§6.6), each such location is a link to its line in its own revision.

### 3.4 Code fragment display

| Length | Display |
|---|---|
| ≤ 80 chars | inline backticks: `` `customer.creditLimit < invoice.total` `` |
| > 80 chars or multiline | fenced code block (no language hint; a `diff.md` entry's block is `diff`, §6.2.1) |
| Original canonical string exceeds 120 chars | already truncated with a trailing `...` at the IR stage ([`ir-schema.md`](./ir-schema.md) §8.2), so used as-is |

Both forms size their fence to the value rather than assuming one. A code span opens and closes
with one more backtick than the longest run inside it. A fenced block opens with three backticks,
or one more than the longest run in the source where that is longer. Everything a projection puts
in a code span goes through this rule: `` key === `x-${plugin}:write` `` is ordinary TypeScript,
and under a fixed single backtick it would close the span at its own first backtick and spill the
rest of the row into the document as Markdown.

A span whose value opens or closes with a backtick or a space also carries a space of padding at
each end, for two separate reasons worth keeping apart:

- **It is needed.** CommonMark reads the delimiter as a run of backticks, so a value beginning
  with one extends that run: two backticks of delimiter against a value starting with a backtick
  is a three-run against a three-run, and the delimiters are consumed instead of delimiting. The
  space is what separates the value from the run — the spec says as much. A value with a space
  at both ends needs it too, or the stripping below would take those spaces off.
- **It is safe.** The parser removes one space from each end again, but only when the content
  *both* begins and ends with a space and is not made entirely of spaces. Hence padding on both
  ends or neither, and none on a value of spaces alone, which the stripping rule leaves whole
  and so renders as written.

Newlines collapse to a single space inside a code span, because a span belongs to one row. A
value that needs its lines is a fenced block instead — and a fenced block cannot sit mid-row:
it ends the list item it was written into unless it is indented to the item's content column
(§5.6).

A value with nothing in it gets no span at all — `` is two literal backticks, not an empty code
span — so it renders as `(empty)`. Emitting nothing is the failure this replaces: it is
indistinguishable from an absent field, and one level up it deletes the row that was about to
report the change.

#### 3.4.1 Table cells

GFM resolves table cells before it parses inlines, so a `|` in a value opens a column the header
row never declared and every cell after it shifts left — inside a code span too, where a reader
would expect the pipe to be literal. Every cell this projection emits therefore escapes `|` as
`\|`, which the row scanner reads as a literal pipe. A row also ends at a newline, so one becomes
`<br>` outside a code span and a space inside one, the space CommonMark would read it as there.
A backslash in front of a line ending outside a span makes it a hard break, which `<br>` already
is; left in front of `<br>`, it would escape the `<` and show the tag as text, so it is dropped.

GFM's row scanner takes the backslash off every `\|` before the cell's inlines are parsed, code
spans included, and a backslash right before the pipe escapes it whatever stands before that
backslash. So a cell reads as the same Markdown reads outside a table when every pipe carries one
backslash more than it would there, in a code span or not. A call target `pipe(a\|b)` is written
`` `pipe(a\\|b)` ``, and the scanner's removal leaves the span holding exactly the target.
Outside a span, `a\|b` is written `a\\|b` and reads `a|b`, as it does outside a table; inside
raw HTML or an autolink, where a backslash is literal, the one more is what keeps it.

Which runs of backticks are code spans is CommonMark's rule: a run opens a span when a run of the
same length closes it later, and a backtick a backslash escapes outside a span opens nothing. It
decides only how a line ending is written, so raw HTML and autolinks, which take precedence over
a backtick inside them, are not read: a span found inside one writes its line ending as a space
rather than `<br>`.

Which cells can actually carry a pipe or a backslash is narrower than it looks: `ComponentId` is
kebab-case, `EffectId` is a frozen enum or an `x-…` pattern, and `RelativePath` and `SymbolId`
forbid backslash outright. `RelativePath` admits `|`, and `Call.target` (`minLength: 1`, nothing
else) admits both. The escaping is applied to every cell regardless — a table whose correctness
depends on which column the value landed in is one schema change away from being wrong.

#### 3.4.2 Values in a row

A value the IR, the diff or the config supplies goes in a code span wherever a row names it,
free-form text included: a thrown type (§5.5), a propagated effect's direct sources (§5.7), a
Component's `name` (§5.1), a component-level Dependency endpoint (§4.1, §5.1), the generator's
`name` and `version` and the `generatedAt` of the `workspace.md` header (§4.1), a `dropReason`
(§3.6, §6.2, §7) and each ref of the `diff.md` title (§6.1). Written bare, the value is read as
Markdown, and what a reviewer sees is no longer what the IR holds:

- `_` and `*` open emphasis: `ts:src/__generated__/client.ts#save` renders `generated` in bold
  and drops the underscores, naming a different path, and a `frameworkHints` drop reason ending
  `class *Payload*` loses its glob to italics.
- A `<…>` that parses as a tag is raw HTML, which GitHub's sanitizer then removes:
  `ApiError<NotFound>` reads `ApiError`, while `Map<string, number>` stays as written.
- A newline starts a block: a name holding `\n## Beta` writes a heading of its own, and one
  holding `<details>` an unclosed fold that swallows the rest of the page.
- GFM's strikethrough takes a single `~`, so a title of `HEAD~2..HEAD~1` would strike out
  `2..HEAD`.
- On GitHub, `@name` becomes a mention and `#123` an issue link. A decorator `frameworkHints`
  drop reason reads `frameworkHints "x": @AcmeDto` and reaches Dropped changes in the PR
  comment, and a Component's `name` defaults to its manifest name, often `@scope/pkg`.

A span is the one construct none of these reach, with its fence sized and its newlines
collapsed as above. Backslash escapes would keep `main..HEAD` byte for byte, and are not used:
the characters to escape are a list that grows with every extension the renderer turns on (`~`
is GFM's), and a newline still cannot sit inside a heading or a list item's row.

What a row writes bare is what admits no Markdown by its grammar: `ComponentId`, `LanguageId`,
`EffectId`, plugin, framework and package-manager names, the schema's enums (`kind`,
`visibility`, `confidence`, a skip reason, a change status), counts, line numbers, and a ref of
the `diff.md` title that is a commit SHA, 7 to 40 lowercase hex digits (§6.1). A component-level
Dependency endpoint names a Component id, but the schema holds it to nothing but `minLength: 1`
and the integrity check reads only the endpoints shaped like a Symbol id, so it is spanned like
any other value. The headings, labels and notes around the values are the projection's own
fixed text (§10).

### 3.5 Confidence badges

| Value | Display |
|---|---|
| `high` | no badge (default) |
| `medium` | `⚠ medium` |
| `low` | `⚠ low` |

Low-confidence symbols/effects explicitly signal "the machine is not confident" to reviewers. An effect carries the badge at the end of its row (§5.7). A Symbol carries it after its name and kind on every heading that names it — the component page (§5.2), every `diff.md` entry that renders the Symbol under its own heading (§6.2), the `explain` title (§7), dropped or not — and on the names-only row that stands in for such a heading when the size cap shortens a section (§6.4), so no Symbol a view gives its own heading or row loses the badge. Rows that list a Symbol among other facts (Moved, Dropped changes, the Slice View members) do not carry it.

### 3.6 dropped display

Dropped symbols are shown in a `## Dropped` section inside a `<details>` fold:

```md
## Dropped

<details>
<summary>14 dropped symbols</summary>

- `ts:apps/billing/src/dto/create-invoice.dto.ts#CreateInvoiceDto` — `pure DTO`
- `ts:apps/billing/src/types.ts#Invoice` — `interface (data model)`

</details>
```

## 4. L0 — `workspace.md`

The monorepo overview.

### 4.1 Structure

````md
# Workspace

**Languages**: ts, py
**Managers**: pnpm (`apps/*`, `packages/*`), uv (`services/*`)
**Symbols**: 542 kept · 87 dropped (across 1231 of 1234 files; 3 not analysed)
**Generated**: `aburi` `1.0.0`

## Components

| id | roots | languages | frameworks | symbols |
|---|---|---|---|---|
| billing | `apps/billing`, `packages/billing-domain` | ts | nestjs | 89 |
| docs    | `docs`                                    | ts | —      | 4  |
| pricing | `packages/pricing` | ts | — | 42 |
| shared  | `packages/shared`  | ts | — | 31 |

## Component dependencies

```mermaid
graph LR
  c_billing["Billing"]
  c_docs["Docs"]
  c_pricing["Pricing"]
  c_shared["Shared"]
  c_billing --> c_pricing
  c_billing --> c_shared
  c_pricing --> c_shared
```

Fallback list:

- `billing` → `pricing` (via `import`)
- `billing` → `shared` (via `import`)
- `pricing` → `shared` (via `import`)

## Files not analysed

3 of 1234 file(s) were not analysed.

- **over-size** (2):
  - `apps/web/public/bundle.js`
  - `packages/gen/schema.ts`
- **parse-failed** (1):
  - `apps/web/src/route.ts`

## Files read in part

The parser could not read all of 2 file(s), so a Symbol of theirs can be missing or cut short.

- `apps/web/src/legacy.ts` — 1 parse error at L41
- `packages/gen/client.ts` — 3 parse errors, the first at L7

## Effect surface (top 10 by count)

| effect | count | components |
|---|---|---|
| db.read | 41 | billing, pricing |
| db.write | 23 | billing |
| network.http | 8 | shared |
| event.publish | 5 | billing |
...
````

**Effect surface** counts, for each effect, the kept Symbols that perform it themselves: a Symbol counts once however many of its calls perform the effect, and an effect propagated from a callee ([`effect-propagation.md`](./effect-propagation.md)) counts at the callee alone, so one `fetch` reached by many routes is `1`. It is the unit [`graph-view.md`](./graph-view.md) counts a Component's effects in, so the two views of a scan agree. `components` lists the Components those Symbols belong to.

**Files not analysed** is emitted only when `stats.skippedFiles` is non-empty (`ir-schema.md` §2), grouped by reason because the shape — one file, or all of them — is the thing to notice before the paths are. A document that predates the field omits the section rather than rendering it empty: "this run lost nothing" and "this writer could not say" are different answers, and the **Symbols** header line above distinguishes them by reporting `parsedFiles` beside `totalFiles` whenever the two differ. Both places say `not analysed`, never that a file has no Symbols: a file the scan read and found nothing in is analysed, and is counted among the rest.

**Files read in part** lists `stats.partlyReadFiles` (`ir-schema.md` §2): files whose Symbols are in the document although the parse recovered from an error in them, each with how many errors it held and the line of the first. They are analysed, so the header counts them among the rest, and they are listed apart because a Symbol the error covered is in no page. The section is left out when the document names none.

### 4.2 mermaid

Every component declared in `ir.components` renders as a mermaid node — even
isolated ones with no incident dependencies — so the L0 view matches the
"full monorepo view" contract of [`overview.md`](./overview.md) §3.1
(`docs` above is such a node). Node declarations are ordered ascending by
`id`; edges are ordered lexicographically by `(from, to, via)`. Component
ids are ASCII kebab-case per [`ir-schema.md`](./ir-schema.md) §4, written
as mermaid node ids in snake_case behind a `c_` prefix (`billing-api` →
`c_billing_api`), in node declarations and edges alike. The mapping is
injective because ComponentId cannot contain `_`. The prefix is there
because mermaid's flowchart grammar reads several valid ComponentIds as
keywords — `graph`, `flowchart`, `subgraph`, `end`, `style`, `class` and
`interpolate` as a declaration, `click`, `call` and `href` at either end of
an edge — and one such node id fails the whole block, or, for `click` at the
start of an edge, turns the line into a click statement that drops the
edge. No prefixed id is one of them, and a prefix keeps holding when a
mermaid release adds a keyword, which a list of the keywords to avoid would
not. Labels use `Component.name` with mermaid-hostile characters (`&`,
`"`, `<`, `>`, `]`) escaped and each line ending, a lone `\r` included,
written as `<br/>`, so the `id["label"]` syntax stays intact and no line of
a label can close the mermaid fence.

The schema holds an edge's endpoint only to being non-empty, so an IR a scan did
not write can carry any text there, a newline and a closing fence included. An
edge is drawn only when both its endpoints have the shape of a ComponentId,
declared or not; any other is in the text list alone, where it is in a code
span. With no Component declared and no edge to draw, the section is that list
by itself.

If the union of declared components and the endpoints of the drawn edges exceeds 100 nodes,
the mermaid block is replaced by an explicit `_Component graph omitted…_`
note so a missing diagram is not mistaken for a broken renderer, and only
the text list is emitted (avoids unreadability).

The mermaid block, or the note that replaces it, is always followed by
`Fallback list:` and the text form of the edges: one bullet per Component
edge, ``- `<from>` → `<to>` (via `<via>`)`` in edge order, or
`_No Component edges recorded._` when there is none. The list is emitted
with no edge too, because a reader looking at a block that failed to render
cannot otherwise tell whether it held any edge; every node is a Components
table row or an endpoint named in the list. The sentence says what the IR
records, not that the components are independent: `aburi scan` draws a
Component edge from an import alone ([`ir-schema.md`](./ir-schema.md) §11.3),
so two components that reach each other only through a call matched by name
have no edge. A workspace with no component and no Component edge has no
diagram, and the section is that sentence alone.

With `mermaid: false` (the config's `output.mermaid`, [`config.md`](./config.md) §9) there is no
diagram at all: the section is the list alone, or the sentence, with neither the block, nor the
note past 100 nodes, nor the `Fallback list:` label, which names the list as what stands in for a
graph that is not there.

### 4.3 generation metadata

The `**Generated**` line names the generator. Its ` at <time>` tail is displayed only when `generatedAt` is present in the IR, which no writer emits today ([`ir-schema.md`](./ir-schema.md) §2), and omitted under `--no-timestamp`.

## 5. L1 + L2 — `components/<id>.md`

The component's logical boundary + full details of every symbol belonging to that component.

### 5.1 Structure

```md
# Component: billing

**Name**: `Billing`
**Roots**: `apps/billing`, `packages/billing-domain`
**Languages**: ts
**Frameworks**: nestjs
**Symbols**: 89 kept · 14 dropped

## Public API

- `apps/billing/src/routes/**`
- `ts:packages/billing-domain/src/index.ts#Invoice`

## Dependencies

- `billing` → `pricing` (via `import`)

### Symbol edges
- `ts:apps/billing/src/InvoiceService.ts#InvoiceService.createInvoice` → `ts:packages/pricing/src/index.ts#calculateTotal` (via `call`)

## Boundary effect surface

- `InvoiceController.create` — db.write(`prisma.invoice.create`), event.publish(`eventBus.emit`)

## Symbols

(symbol rendering per §5.2 follows)

## Dropped

(§3.6)
```

`### Symbol edges` lists the call edges with an end among the component's kept Symbols, after its
component-level edges. `## Boundary effect surface` lists each kept Symbol that is a boundary — a
boundary decorator, or a `framework:` extKind — and has effects, with those effects, a propagated
one ending with its ``[propagated from …]`` suffix (§5.7). Each section is left out when it has
nothing to list.

### 5.2 Symbol display

Grouped by file; within a file, ascending by source.startLine:

```md
### `apps/billing/src/InvoiceService.ts`

#### `InvoiceService.createInvoice` *(method)*
**Boundary**: `@Post("/invoices")` `@UseGuards(AuthGuard)`
**Signature**: `(customerId: CustomerId, items: LineItem[]): Promise<Invoice>` throws `CreditLimitExceeded` ⚡async
**Rules**:
- guard: `customer.creditLimit < invoice.total` (L58)
- throw: `new CreditLimitExceeded(customer.id, invoice.total)` (L60)
- return: `{ ...invoice, status: 'created' }` (L80)

**Effects**:
- db.write: `prisma.invoice.create` (L75) [effects-prisma]
- event.publish: `eventBus.emit` (L78) [effects-nest] ⚠ medium

**Calls**:
- `pricing.calculateTotal` (L70)

<sub>api=`9ee77913af43` logic=`7ecf8c1cebe7` syntax=`a3f2e1d0c9b8`</sub>
```

A Symbol whose `confidence` is not `high` carries the badge (§3.5) at the end of its heading, as
`#### \`XController\` *(class)* ⚠ medium`.

A Symbol that names middleware ([`ir-schema.md`](./ir-schema.md) §5.8), a framework registration or
a tRPC procedure or base procedure, carries a **Middleware** line after the Signature line, the names
in the order the Symbol lists them:
``**Middleware**: `requireAdmin`, `validate(query)` ``.

A target called from more than one line is one **Calls** row that lists each line,
``- `logger.warn` (L12, L30, L44)``, and the rows follow the line each target is first called on.
A body that logs ten times listed `logger.warn` ten times: in the Added and Removed entries of 45
of Aburi's own pull requests, 763 of 4,304 call rows repeated a target already listed. The
`aburi explain` page groups its **Calls** the same way (§7); its Call resolution table, when it has
one, still gives each unresolved call a row of its own, as each has its own reason.

A function the Symbol hands to another call by name ([`ir-schema.md`](./ir-schema.md) §10, `passed`)
is a row that says so, ``- `save` passed by reference (L31)``, apart from the row of the calls the
Symbol makes of the same target: a reader who looks for `save(` on line 31 finds none.

A blank line follows each list section that something comes after. Without it, the next label
or the `<sub>` line is a lazy continuation of the last bullet's paragraph and renders inside that
bullet, except after a fenced rule row, which a paragraph cannot continue (MP14).

### 5.3 Section omission conventions

If a symbol's field is empty, the corresponding section is not emitted:

- `decorators[]` empty → omit the **Boundary** / **Decorators** line
- `signature: null` → omit the **Signature** line
- `signature.overloads` → a list headed **Overloads** after the **Signature** line, one signature per item, in the order recorded. An Added or Removed entry writes one `overload` line for each after its `signature` line, and the Symbol page lists them under **Overloads:** in its Signature section
- `rules[]` empty → omit the **Rules** section
- `effects[]` empty → omit the **Effects** section
- `calls[]` empty → omit the **Calls** section
- `middleware` absent → omit the **Middleware** line

A symbol with everything empty (class without boundary, no methods) is normally dropped, but a module class that carries only a boundary decorator, for example, shows the Boundary line only.

### 5.4 Decorator display

| Kind | Rendered line |
|---|---|
| boundary=true only | `**Boundary**: \`@A\` \`@B\`` |
| boundary=false only | `**Decorators**: \`@A\` \`@B\`` |
| mixed | render both |

### 5.5 Signature display

`(name: type, name: type): output` form, in one code span, as TypeScript spells a signature. Multiple outputs are separated by `|`. An empty `outputs` prints nothing after the inputs, `(x: number)`: the source wrote no return type and nothing inferred one, which is not the `void` a function annotated `(): void` declares. ``throws `A`, `B` `` is appended, each thrown type in a span of its own: `Signature.throws` items are unconstrained strings ([ir-schema.md](./ir-schema.md) §7, §3.4.2).
Type parameters lead the span (`<T,U>(…)`); a method's receiver ([ir-schema.md](./ir-schema.md) §7) follows it as ``receiver `&mut self` ``, then `⚡async` and `*generator*`.

Each input is written as TypeScript writes it, whatever language the IR came from: an input's `optional` and `rest` fields ([ir-schema.md](./ir-schema.md) §7) print as `a?: string` and `...ids: string[]`, and a defaulted input as the optional one it is to a caller, `limit?`. Its `decorators` and `modifiers` print before the name, decorators first and each in its order: `@Inject(TOKEN) private readonly repo: Repo`. An input with an empty `type` prints its name alone, `x`. The `param` lines of a diff entry spell inputs the same way.

Example:
```md
`(id: string): Promise<User | null>` throws `NotFoundError` ⚡async
```

### 5.6 Rule display

| type | Display |
|---|---|
| guard | ``- guard: `<condition>` (L<line>)`` |
| branch | ``- branch: `<condition>` (L<line>)`` |
| throw | ``- throw: `<what>` (L<line>)`` |
| return | ``- return: `<expr>` (L<line>)`` |
| value | ``- value: `<expr>` (L<line>)`` |
| loop | ``- loop: `<condition>` (`<loopKind>`) (L<line>)``, or ``- loop (`<loopKind>`) (L<line>)`` when it has no header: a `while` or `do` whose condition is missing, or a loop in an IR an earlier version wrote. `for (;;)` has the header `;;` |
| try | `- try (L<line>)` |
| switch | ``- switch: `<condition>` (L<line>)`` |
| case | ``- case: `<condition>` (L<line>)`` |
| match | ``- match: `<condition>` (L<line>)`` |
| defer | ``- defer: `<expr>` (L<line>)`` |
| spawn | ``- spawn: `<expr>` (L<line>)`` |

A rule that carries `given` ([`ir-schema.md`](./ir-schema.md) §8.3) lists each entry under its row, `` - given `<name> = <value>` ``, indented two spaces, or `- given:` over a fenced block where the entry is long:

````md
- guard: `!canEdit` (L3)
  - given `canEdit = isOwner || user.role === "admin"`
````

A payload that §3.4 sends to a fenced block — over 80 characters, or multiline — takes a
second row shape, because the compact one cannot hold a block. The line tag moves ahead of the
colon so the fence is last (a loop keeps its kind beside the type, ``- loop (`for`) (L9):``), and
the fence is indented two spaces into the list item:

````md
**Rules**:
- guard (L3):
  ```
  user.role === 'admin' && flags.enabled && !session.expired && ctx.tenant === wantedTenant
  ```
- loop: `const item of items` (`for`) (L9)
````

At column 0 the fence would end the list instead: `(L3)` would become a paragraph of its own
and the rules below it would restart as a second list. Boolean conditions above the threshold
are routine — ir-schema.md §8.2 truncates a payload only past 120 characters — so this is the
shape a reviewer sees whenever a guard is long, not an edge case.

Length is what reaches this shape in practice. §8.2 also has the extractor remove newlines from
`condition` / `what` / `expr`, so a multiline payload means a writer that did not; it renders as
the same fenced block rather than breaking the row.

A payload that is present but empty renders as `- guard: (empty) (L3)`. The schema puts a
`maxLength` on these three fields and no `minLength`, so the empty string is a document to
render rather than an invariant to refuse — unlike `dropReason`, whose `minLength: 1` is what
lets the projection throw on it.

### 5.7 Effect display

```
- <effect.id>: `<target> (<clauses>)` (L<line>) [<plugin>]<confidence-badge>
```

Examples:
```
- db.write: `prisma.invoice.create` (L75) [effects-prisma]
- db.write: `prisma.order.deleteMany (where.id, where.userId)` (L91) [effects-prisma]
- event.publish: `eventBus.emit` (L78) [effects-nest] ⚠ medium
```

The clauses are what the call asks for besides its target ([`ir-schema.md`](./ir-schema.md) §9.6), inside
the target's span: the first twelve, and `and 3 more` after them where there are more, since a `create`
can write every column of a table. An effect that names none has no parentheses.

Extension effects with the `x-` prefix use the same form:
```
- x-stripe:charge: `stripe.charges.create` (L42) [effects-stripe]
```

A propagated effect has no line of its own; its direct sources take the line tag's place, each
Symbol id in a span of its own (§3.4.2). The Boundary effect surface writes the same suffix; a
`diff.md` block names the sources by name, `via Repo.save` (§6.2.1):
```
- db.write: `prisma.invoice.create` [propagated from `ts:src/repo.ts#Repo.save`] [effects-prisma]
```

### 5.8 Call display

```
- `<target>` (L<line>, L<line>, …)
```

One row per target, with every line it is called on, in the order of the first (§5.2).

When `resolved` is non-null this may be elided (a future release will consider internal links to the symbol id — see the [roadmap](../roadmap.md)):
```
- `pricing.calculateTotal` (L70) → [`pricing.calculateTotal`](#pricing-calculatetotal)
```

### 5.9 Fingerprint display

The 3 axes on one line via `<sub>`:
```
<sub>api=`9ee77913af43` logic=`7ecf8c1cebe7` syntax=`a3f2e1d0c9b8`</sub>
```

Symbols whose fingerprint is all zeros (dropped) do not emit a fingerprint line, and neither does a `diff.md` entry for an added, removed or unknown Symbol: with one revision, the hashes have nothing to be compared with (MP19).

## 6. Diff Markdown — `.aburi/diff.md`

The output of `aburi diff`. Its primary use case is pasting into PR comments.

### 6.1 Overall structure

```md
# Aburi diff: `<base.ref>`..`<head.ref>`

**Summary**: +5 added · -3 removed · ~12 changed · 2 moved · 1 moved+changed · ?2 unknown

## 📋 Overview
## ⚠ API changes
## 📤 Package exports
## 🧭 Module directives
## 🔧 Logic changes
## 🧬 Type changes
## 🔩 Internal API changes
## 🧵 Slice View
## ➕ Added
## ➖ Removed
## 🕳 Calls left unclassified
## ❔ Unknown
## 🚫 Not compared
## 🧩 Partly read
## 🔀 Moved + Changed
## 🔀 Moved
## 🧱 Component changes
## 📝 Other code changes
## 🔗 Dependency changes
## 💧 Dropped changes
## 🎚 Confidence changes
## 🏷 Rename-only changes
## 🧪 Test code
## ⚙ Generated files
```

Each ref of the title is in a span (§3.4.2), unless it is a commit SHA, which is written bare: hex
admits no Markdown, and GitHub links a bare SHA, which it does not inside a span. The GitHub
Action passes the two SHAs it resolved, so on its default path the title keeps both commit links.
A base that is a merge base (`base.mergeBaseOf`, [`diff-algorithm.md`](./diff-algorithm.md) §7.1) is
written by the ref it was taken with and its short id, `` # Aburi diff: merge base of `main` (0123456)..`HEAD` ``,
since forty digits name nothing the reader typed. The graph view's title and header write it so too.

With `emoji: false` (the config's `output.emoji`, [`config.md`](./config.md) §9) each heading is
the words alone — `## Overview`, `## API changes`, `## Moved + Changed` — and so is every reference
to a section the report makes: the size cap's note (§6.4), the section named beside a pair written
in full elsewhere (Moved + Changed, Confidence changes), the Overview's first column and the count
of dropped changes in Generated files (§6.2). The order is the same, and so are the marks that are
not a section's: the ⚠ of a confidence badge (§3.5) and of a warning note, the ℹ of a note,
`⚡async` (§5.5). The anchor GitHub derives from a heading changes with it (`#-api-changes` becomes
`#api-changes`), so a link into the report is written for one setting.

The section order is fixed, **highest importance first**, and this list is the order: §6.4 drops
sections from the bottom of it, the Overview aside, which goes first of all (§6.2), and MP13 is stated against it, so a list that has drifted from the
projection is a size cap that drops the wrong thing.

Six sections — **Type changes**, **Moved**, **Other code changes**, **Dropped changes**,
**Rename-only changes** and **Test code** — are folded in `<details>`, Moved but for the moves
into another Component and Other code changes but for the Symbols whose calls changed. They are not contiguous:
Type changes follows Logic changes, Internal API changes and the Slice View follow it, Component changes sits between Moved and
Other code changes, and Dependency changes between that and Dropped changes, both unfolded, and Confidence changes between Dropped changes and Rename-only changes. Dependency changes folds its two Symbol-level groups inside it, under their
headings (§6.2). Moved + Changed is not folded either, because it carries semantic
change worth reading.

A change whose Symbol is test code, by `inTestFile` or by `testCode` ([`ir-schema.md`](./ir-schema.md) §5.7) — the head's
for a pair, as the head's file is the one the entry names — is in **Test code** and not in the
sections above it, and every other change outside generated files is in those sections and not in
**Test code**, so a pull request that only edits fixtures reads as one. A Slice that reaches beyond test code counts its test members rather than drawing them (§6.2). An edge carries no mark, but a Symbol-level edge comes or goes only as its
caller's calls change, so an added or removed one whose `from` is the Symbol of a change in **Test
code** — either id, for a pair — is listed there and not in Dependency changes. Every other edge,
and every Component change, stays where the diff puts it.

A change whose Symbol carries `inGeneratedFile` ([`ir-schema.md`](./ir-schema.md) §5.9), judged the
same way, is in **Generated files** instead, and in no other section, **Test code** included: a
program wrote it, so what a reviewer needs is that it changed, and where, not the changes one by
one — a pull request that regenerates a registry would otherwise fill every section above with
entries nobody reads. That holds for an `unknown` change too: the line names the skip that made it,
which is what the **Unknown** entry would have said. The added or removed edges of those changes go
with them, as a test change's do.

The `· ?N unknown` suffix on the Summary line appears only when `summary.unknown` is non-zero, so the line a reviewer skims on every PR does not carry a permanent `?0`. It qualifies the counts beside it: added and removed are both smaller than the truth by that much.

`· N package exports changed` follows on the same terms, `· 1 package export changed` for one: N of the names entry points export changed what importers can write (Package exports, §6.2). No count before it says so, since the declarations those names lead to may all be `unchanged`, and a line of zeros over a lost export reads as a report with nothing in it. `· N modules' directives changed` comes after it for the same reason, `· 1 module's directives changed` for one: N modules open with other directives than they did (Module directives, §6.2).

The line ends `· N in test code` when N of the diff's Symbol changes, dropped changes included, are
test code. The counts before it still count every change, test code too, and the fold's
`<summary>` counts the same N; a diff with none carries no `· 0 in test code`. `· M in generated
files` follows it on the same terms, and a change of test code in a generated file is counted there and
not in N, as it is listed there.

When `diff.json` names the config each side was scanned with (`base.config`, `head.config`, set
when `aburi diff --base-config` gave them different ones — [`diff-algorithm.md`](./diff-algorithm.md)
§7.1), a note directly under the Summary says so, ahead of the filter's and the size cap's:

```md
> ℹ **The two sides were scanned with different configs**: the base with `main:aburi.json`, the head with `aburi.json`. A change below may come from the config rather than the code.
```

A side with no `config` is named as having no config file. The note is the report's whole account
of the configs: an entry is written as its delta says whichever config made it, since telling the
config's changes from the code's would take a third scan (`cli-spec.md` §6.4 step 3), and the
reader holding the two configs' diff is the one who can.

`-N removed` reads `-N removed (M duplicates)` when `summary.removedDuplicates` is non-zero, `(1 duplicate)` for one: M of the N removals duplicated a head Symbol that holds their body ([`diff-algorithm.md`](./diff-algorithm.md) §3.5.2), and `--fail-on removed` counts only the other N−M. The CLI's glyph line (`+A -R ~C ↔M ⤴MC`) is left as it is: it is read by scripts, and `-R` stays the count of `removed` entries.

When the diff was paired under a threshold the config set (`diff.json`'s `matching`,
[`diff-algorithm.md`](./diff-algorithm.md) §3.4.4), a note directly under the Summary says so,
ahead of the filter's note (§6.5):

```md
> ℹ **Renames were paired at a name-and-signature threshold of 0.75**, set by `diff.nameSignatureThreshold` in place of the automatic one.
```

The counts beside it rest on it: a rename the automatic threshold leaves `added` and `removed` may
be one `moved+changed` here, and the other way round. A diff with no `matching` writes no note.
Like the Summary, the note counts against `maxBytes` (§6.4) and is never dropped.

### 6.2 Display form of each section

#### 📋 Overview

A table of the Symbols the diff changed, one row each, ahead of every section: where each one is,
how much of it moved, and how far it reaches. The rows are those of API changes, Logic changes,
Internal API changes, the Moved + Changed pairs in none of API, Logic, Type, Internal API or Confidence
changes, Confidence changes, and the Other code changes whose calls changed, in that order and in each section's order:

```md
## 📋 Overview

|  | Symbol | File | Rules | Effects | Calls | Callers | Entry points |
|---|---|---|---|---|---|---|---|
| ⚠ | `graded` | `src/imports.ts:151` | ~1 |  |  | 2 (1 file) | `classifyClass` +1 |
| 🔧 | `bindingOf` | `src/name-binding.ts:14` | +2 |  | +3 | 11 (5 files) | `extractSymbols` +2 |
| 🔧 | `fieldHolding` | `src/normalize-ast.ts:99` | ~1 |  | +1 −1 | 1 (1 file) | `normalizeAst` |
```

The first cell is the heading glyph of the section the row comes from (🔀 for a Moved + Changed
pair), and with `emoji: false` that section's name: `API changes`, `Logic changes`, `Internal API changes`,
`Moved + Changed`, `Confidence changes`, `Other code changes`. Rules, Effects and Calls count the delta's buckets, `+` added, `−` removed, `~` modified, and
are empty where the array did not move, a class's calls less those of the members the diff lists
(§6.2). Callers and Entry points are §6.2.2's, the callers as
`N (F files)`, `—` for none resolved, and the first entry point with a count of the rest, followed
by `(partial)` where the walk stopped at its limit. Without the head's call graph, or with one
that resolved no call, the two columns are left out of the table.

Added and removed Symbols have no row: their sections are lists already, and a new Symbol's
callers are new too. Type changes have none either: a data model has no rules, effects or calls,
and what reaches it is a signature that names it, not a call. Nor has an Other code change that makes
the same calls: its row would be three empty cells. A table of one or two rows says nothing the headings below it do not, so the
section is written only for three rows or more. It restates the sections below it, so a report the
size cap changes leaves it out before any other section shrinks, and the note names it (§6.4).

#### ⚠ API changes

Entries with `status: "changed"` or `"moved+changed"` and `delta.apiChanged: true`, whose Symbol code outside its module may name, and those with `delta.routesChanged: true`: a handler whose file moved to another path ([`diff-algorithm.md`](./diff-algorithm.md) §4) breaks its callers as a changed signature does, and no internal rule below applies to it, since a client reaches it by the path and not by a name. The rest are read by what else changed: Logic changes, Type changes, or Internal API changes below.

The `api` fingerprint reads the signature of any Symbol, private or not ([`fingerprint.md`](./fingerprint.md) §3), so an unexported helper's edited parameter raises the same flag as an exported function's. This section is the one a reviewer checks every caller for, and the callers of the first are all in the module that was edited. With the head's Symbols (the `head` option of `projectDiff`), an entry is **internal** when all of these hold:

- Its language is TypeScript (JavaScript included), and on both sides it is `private`, or `internal`: a `private` or `#private` member, or a declaration the module does not export. Un-exporting a function is an API change like exporting one. No other visibility and no other language says that a file keeps a Symbol to itself: a subclass in another file inherits a `protected` member; a public member of an unexported class is called through an instance the module exports (`export const client = new Client()`); and every file of its package names a Go `package` Symbol, a crate or a child module a Rust `internal` or `private` one, and any importer a Python `_name`. This is narrower than what `--fail-on-scope exported` leaves out ([`cli-spec.md`](./cli-spec.md) §6.7), which asks what a module exports and not who is affected.
- On neither side is it a handler (§6.2.2). A framework calls the route whatever the module exports, and the Symbol of an `app.get("/users", …)` is `internal`.
- Where it is `internal`, its head file holds a Symbol other code can reach by name (cli-spec.md §6.7). A CommonJS module marks no export the scan reads ([`lang-plugin.md`](./lang-plugin.md) §4.2), so there `internal` says nothing about who can reach a Symbol, and its changes stay here. `private` is written on the member itself.

An unexported function's value can still leave the module inside an exported one, as in `export const api = { helper }`. The IR does not record that, so the entry is internal, and the section says who can name the Symbol, not who can hold it.

Without the head's Symbols no entry is internal. The groups of Test code (below) do not tell the two apart.

````md
### `InvoiceService.createInvoice` *(method)*
**File**: `apps/billing/src/InvoiceService.ts:42`
**Callers**: 3 in 2 files · 1 in tests
**Entry points**: `InvoiceController.create`

```diff
- returns    Promise<Invoice>
+ returns    Promise<InvoiceWithReceipt>
+ throws     NotFoundError
- param      id: string
+ param      id: InvoiceId
+ generics   <T extends Invoice>
- decorator  @nest.Post("/invoices")
+ decorator  @tsed.Post("/invoices")
- component  billing
+ component  payments
- visibility internal
+ visibility public
```
````

An entry whose Symbol serves an endpoint ([`ir-schema.md`](./ir-schema.md) §5.12) names it under its
**File** and **Moved** lines, ``**Route**: HTTP `DELETE */users/{id}` ``, in the words an effect's
request is written in (§5.7), so the two can be matched by eye. A registration's own name holds the
path only as a slug, `router__delete__$users$Zid__d0`, and a NestJS method's not at all. A path that
opens with `*/` is mounted under a prefix its file does not say. Several are
``**Routes**: HTTP `GET /a`, HTTP `PUT /a` ``: the first three in the IR's order, and the rest counted
(`and 2 more`). A changed entry names the head's, a removed one the base's, and an added or an unknown one
those of the revision it was read in. A folded **Moved** row and a **Renamed only** row name none.

An entry's body is one `diff` block (§6.2.1), so the change reads the way a source diff does: what
the base had on `-` lines, what the head has on `+` lines. A value that changed is its two lines,
base first; a single value with nothing on one side, such as type parameters gained, a Symbol
joining a Component, or `async` turned on, is its one line.

The lines follow the fields in this order: name, kind, extKind, routes, the signature (returns, throws,
receiver, param, overload, `async`, `generator`, generics), decorators, export names, members, middleware, rules,
effects, the effects' order, calls, component, visibility, confidence, source. Within an array, the removed elements
come first, then each modified one beside its base, then the added ones.

Every decorator line prints the decorator's `raw`, arguments and receiver included, as the non-delta
list does (§5.4), and falls back to `qualifier.name` when `raw` is absent. A pair dropped at the head whose
shape gained, lost or changed a member named from `@` writes no decorator line: such a type has its
decorators among its members ([`lang-rust.md`](./lang-rust.md) §7), and the `member` lines say it.

The names the module exports the declaration under ([`diff-algorithm.md`](./diff-algorithm.md) §5.5) follow the decorator lines, one ``export`` line per name. They explain the API flag, since the names are an `api` input ([`fingerprint.md`](./fingerprint.md) §3.8). A renamed pair exported under its own name alone loses the base's name and gains the head's, which the name lines already say, so a pair whose `removed` is exactly the base's name and whose `added` is exactly the head's writes no export line, and the name lines alone decide whether the API flag is explained.

A Symbol whose `kind` or `extKind` differs between its sides gets lines for each, after the name lines and before the signature: `- kind function` / `+ kind class`, and an `extKind` line for each side that has one. The diff records neither as a delta field, since both sides carry them, and both are `api` inputs ([`fingerprint.md`](./fingerprint.md) §3.1), so without them a function that stopped being a React component beside a body edit would read as the body edit alone.

A pair whose base serves an endpoint the head does not, or the reverse, gets a line for each route one side alone serves, after the extKind lines: `- route      HTTP DELETE */users/{id}` / `+ route      HTTP DELETE */users/{userId}`. A NestJS method that lost its `@Delete(":id")` serves nothing at the head, so its entry has no **Route** line, and the `- route` lines are where the endpoint its callers lose is named, the controller's prefix included. A pair whose base serves none gets no line: an IR written before `routes` existed records none for any Symbol, the diff holds only the Symbols that changed and so cannot tell such an IR from a workspace that served nothing, and the **Route** line already names what the head serves. These lines explain no fingerprint flag, since no fingerprint reads `routes`; they are what `delta.routesChanged` stands for, so an entry that has only that flag needs no note.

A change whose `delta.confidenceChanged` is also true adds `- confidence high` / `+ confidence medium`, in whichever section the entry lands. Each fingerprint flag is explained by the lines of the fields that fingerprint reads, and a flag none of them explains gets a note line, `  API fingerprint changed; no field-level detail was recorded`, unmarked, one per such flag in the order API, logic, syntax, members, at the end of the block. A line explains a flag only where what it records is something that fingerprint reads ([`fingerprint.md`](./fingerprint.md) §3.1, §4.1, §5), so that the change alone would have moved it:

- **API**: the name lines (below), and the kind, extKind, signature, decorator, export and visibility lines.
- **Logic**: the middleware and rule lines, and the effect lines, the effect order lines included, where the targets, the clauses and the requests the logic fingerprint reads differ between the sides: those of the effects detected in the body, in call order, then the other propagated targets, each once. Effects that differ only in an id, a plugin, a confidence or their sources explain nothing, nor does one propagated to a target the body's own effects already name.
- **Members**: the `member` lines (Type changes, below). A kept Symbol's members are those of an interface merged into it, whose text the syntax string holds, so on a kept Symbol they explain the syntax flag as well.
- **Syntax**: the lines whose change the parts of the declaration the syntax string describes in every language record, its body and its parameter list. These are the kind lines, since a declaration of another kind is described anew; the `receiver` and `param` lines, which the parameter list and what stands before it hold; the `overload` and `overloads` lines, since an overload is described whole; the middleware and rule lines; the effect lines where the targets, the clauses or the requests of the effects detected in the body differ; the lines of calls added or removed; and the `source` lines, which are the edit itself. A return type, a type parameter, `async`, a generator's `*`, a thrown type, a decorator, the visibility, an export name and the name are on the API axis and outside that string ([`lang-plugin.md`](./lang-plugin.md) LP8p–LP8p2): a `@throws` tag is a comment, and a value the body throws is also a rule line. A call whose resolution alone changed differs only in what it resolves to, which no fingerprint reads.

A line for one axis does not explain another. A logic line beside an API flag nothing else explains leaves the API note. A decorator added beside a body edit says the syntax fingerprint moved, and a decorator's `boundary` flipping beside a body edit, which no line records, says the API fingerprint moved. The component and confidence lines explain nothing, since no fingerprint reads either, so a syntax change moved into Confidence changes still says it happened. The name lines of a pair whose name changed (see Moved + Changed below) explain the API flag only when the last segment of the name changed, since that segment is all of the name the API fingerprint reads ([`fingerprint.md`](./fingerprint.md) §3.3): `Repo.save` to `UserRepo.save` still gets the note. A declaration a language plugin describes whole, such as a TypeScript constant, holds its name in the syntax string as well, so one renamed with its syntax flag set gets the syntax note beside the name lines: a note that a line does explain costs a line, where a missing one would hide an edit.

Every line above is something Aburi extracted, and an edit to a call's argument, an operator or a local value is none of it: `deleteMany({ where: { id } })` → `deleteMany({})` left an entry with nothing to show. So where `syntaxChanged` is true and either no line explains that flag, or the syntax is all that moved beside the calls (an Other code change, wherever it is written), the block ends with the lines of source that differ, `- source` for the base's and `+ source` for the head's (§6.2.1). `projectDiff` takes them from its `changedSource` option, which answers for a changed pair what the two texts say of it:

- the lines one side holds and the other does not, within the Symbol's own range, compared by their code: without their comments, which no fingerprint reads, and without their indentation, so a body wrapped in a new block shows the block and not the body. In Python, where the indentation is the block, it is compared, measured from where the Symbol starts, so a function that moved into a class shows only what changed in it. Where other lines differ, a line of brackets alone is left out, but not one an empty `()`, `[]` or `{}` stands on: that is a value
- less the lines a rename the entry names accounts for (below): a line that reads as the head's once `orderId` is written `id` is not an edit
- less the lines of a Symbol inside it that the diff lists on its own, its decorators included: a class's range holds its methods, and each has an entry. The line the owner itself opens or closes on stays the owner's. Where what is left reads the same on both sides, the block says so in a note, `  only members listed on their own changed`
- twelve at most, each side given at least half the room if it needs it, and then `  and <n> more changed lines`. A line past 200 characters is cut to 200, `...` standing for the rest. Where a line of the other side reads the same that far, the cut keeps the part where the two come to differ, 60 characters ahead of it, so the two never read as one line twice

A class's calls hold those of its decorated members, so `delta.calls` of a class that gained a `@Post()` method gains `Post`. The lines of such calls are left to the member's entry where the diff lists the member, and the class counts as one whose calls did not change: it is folded, and has no row of the Overview for them. `diff.json` keeps them on both.

`diff.json` holds no source, so a caller without the two texts passes no `changedSource`, and the entry shows its calls and the note `syntax fingerprint changed; no field-level detail was recorded` where it has none. `aburi diff` over two revisions has them; over two IR files it does not, nor does `aburi watch`, whose previous scan is an IR of a tree that has changed since ([`cli-spec.md`](./cli-spec.md) §6.4).

An entry whose logic change renames alone account for (`delta.logicRenames`, [`diff-algorithm.md`](./diff-algorithm.md) §5.8) names them above its block, in the words of a Rename-only row: ``**Logic changed only by renames**: parameter `orderId` → `id` ``. Its rule lines are the rename, not a rule that changed, and its `source` lines, where the two texts are at hand, are what else was edited.

#### 📤 Package exports

The names a Component's entry points export that changed: every entry of `delta.publicNames` ([`diff-algorithm.md`](./diff-algorithm.md) §6.1.1), one heading for each module, in the diff's order.

````md
### `billing`
**File**: `packages/billing/src/index.ts` (from `packages/billing/src/main.ts`)

```diff
- export     load → packages/billing/src/db.ts#load
- export     save → packages/billing/src/db.ts#save
+ export     save → packages/billing/src/other.ts#save
+ export     z → zod#z4
- export     Store → packages/billing/src/store.ts#Store
+ export     Store → packages/billing/src/store.ts#Store  # type only
```

_New, with what they lead to:_ `archive`, `restore`

_Not compared, since a side did not read `packages/billing/src/legacy.ts`:_ `refund`
````

It is the second section because it is what a package's users lose or gain by the change, and no other section says so: the function a barrel stops exporting is unchanged. The block holds the entries that count as an API change, a name lost on a `-` line, one gained on a `+` line, and one that leads elsewhere on both, the base first. What follows the arrow is where the name leads: a Symbol's file and name, as its id spells them without the language; a package, or a file no Symbol stands for, with the name it exports it under after a `#` where that is another; `a.ts#save or b.ts#save` where two star exports disagree. A name the scan could follow to nothing has no arrow.

The other two kinds of entry are a line each under the block, the first 20 names of it and `and N more`. A name gained with the Symbol it leads to is in Added already, with its body. One a side could not read is no more a loss than an Unknown Symbol is. A module with neither kind of name has no such line, and one with nothing but them has no block. `(from …)` names the base's path where the module was compared with one at another.

The section's names-only form (§6.4) is a row per entry of the blocks, ``- `load` of `billing` — `packages/billing/src/index.ts` (lost)``, `gained` or `led elsewhere`.

#### 🧭 Module directives

The modules that open with other directives than they did, every entry of `moduleDirectives[]` ([`diff-algorithm.md`](./diff-algorithm.md) §6.6), in the diff's order: a line for each directive a module lost, then one for each it gained, with the file that holds it, the base's for a lost one, after the `#`.

````md
_What a bundler or a framework reads at the top of a module, such as where to run it._

```diff
- directive  "use client"  # app/settings/page.tsx
- directive  "use cache"  # app/orders/list.tsx
+ directive  "use cache: remote"  # app/orders/list.tsx
```
````

It stands with Package exports ahead of the Symbols' changes because it is a fact of a whole module, which no Symbol's entry can say: a page that lost `"use client"` holds nothing but unchanged Symbols, and everything it exports now runs on the server. The sentence above the block says what a directive is for, since the line alone is a string.

The section's names-only form (§6.4) is a row per module, ``- `app/orders/list.tsx` — lost `"use cache"`, gained `"use cache: remote"` ``.

#### 🔧 Logic changes

Entries with `status: "changed"` or `"moved+changed"`, `delta.logicChanged: true` and `apiChanged: false`, or `apiChanged: true` on an internal entry (API changes, above), whose `delta.logicRenames` is empty or absent: any other change with both flags is listed under API changes instead, whose block shows its logic lines too, and one whose logic renames alone account for under Rename-only changes. A change with `delta.shapeChanged: true` and `apiChanged: false`, or an internal entry's `true`, is a Type change where its logic did not change or renames alone account for the logic change.

````md
### `bindingOf` *(function)*
**File**: `packages/lang-typescript/src/name-binding.ts:14`
**Callers**: 11 in 5 files · 1 changed here
**Entry points**: `extractSymbols`, `walkBody`, `parseFile`

```diff
+ guard      arrow !== null && ofArrow !== undefined  L23
+ return     { scope: arrow, declarations: ofArrow }  L23
+ call       arrowAround  # new function
+ call       scopeBindings
+ calls      scopeBindings.get  # unresolved
```
````

An entry whose middleware moved ([`diff-algorithm.md`](./diff-algorithm.md) §5.6) gets a line per name, after the export lines and before the rules: `- middleware requireAdmin`, `+ middleware rateLimit({ max: 5 })`, and, when the names both sides hold run in another order, the base's whole list and the head's, each marked `# order`: `- middleware requireAdmin, audit  # order` / `+ middleware audit, requireAdmin  # order`. A name of more than 200 characters, as a factory handed many options has, is cut to 200 as a `source` line is, keeping the part where it comes to differ from the names on the other side, so an option that changed far into it is on both lines. A `delta.middleware` with nothing in either bucket and `reordered: false` writes nothing. These lines explain the logic flag, so an entry whose only logic change is its middleware gets no note.

An entry whose rules moved (`delta.rulesMoved`, [`diff-algorithm.md`](./diff-algorithm.md) §5.2.5) gets two lines for each, after its rule lines and before its effects: `- guard      user.admin  base L8  # order` / `+ guard      user.admin  L7  # order`. They explain the logic and the syntax flag (below), as any rule line does.

An entry whose locally detected effects appear in another order (`delta.effectsReordered`, [`diff-algorithm.md`](./diff-algorithm.md) §5.2.4) gets two lines after its effect lines and before its calls, each side's locally detected effects by id and target, with the endpoint each request asks for, in the order the Symbol holds them, marked `# order`: `- effects    db.write prisma.account.update, db.write prisma.audit.create  # order` and the head's `+` line, or, for two requests on one target, `- effects    network.http fetch → HTTP POST /a, network.http fetch → HTTP POST /b  # order`. The clauses are written only where the two lines would read alike without them, `- effects    db.write prisma.order.delete (where.a), db.write prisma.order.delete (where.b)  # order`. They list whole sides, added and removed effects included, since an order is only readable whole; propagated effects are left out, as the flag leaves them out. They explain the logic and syntax flags as the effect lines do (above), where the order moved the targets, the clauses or the requests and not only the ids. A flag that is `false`, or absent from a diff written before it existed, writes nothing.

##### 6.2.1 The diff block

A fenced block whose info string is `diff`, which GitHub colours by each line's first character,
so the sign is what a reader sees first. Each line is the sign, a label padded to ten columns, and
the element's text, then where it sits and what it is worth knowing about it:

| Line | Text | After the text |
|---|---|---|
| a rule | `guard`, `branch`, `throw`, `return`, `value`, `loop`, `try`, `switch`, `case`, `match`, `propagate`, `defer`, `spawn`: its condition, `what` or `expr`, a loop's kind after it in parentheses, then `given` and what the names in the condition were given, joined with `; ` (`!canEdit given canEdit = isOwner \|\| isAdmin`). An edited rule's two lines leave out what both sides give | `L<line>`, `base L<line>` on a `-` line |
| an effect | `effect`: its id and target, then its clauses in parentheses as §5.7 writes them (`db.write prisma.order.deleteMany (where.id, where.userId)`), then `→` and the endpoint its request asks for where it sends one (`network.http fetch → HTTP DELETE /api/invoices/*`) | `L<line>` (`base L<line>` on a `-` line), or `via <callee>, …` for a propagated one, then `[<plugin>]` and the confidence badge (§3.5) |
| a resolved call | `call`: its target, `×N` when N calls name it and resolve to the same Symbol; a target that resolves to two Symbols gets a line for each | `# <what this diff did to the callee>`, nothing when the diff did not touch it; a function passed by reference is a line of its own, which ends the comment `passed by reference` |
| unresolved calls | `calls`: every target the bucket's unresolved calls name, each once, `×N` as above, whether or not another call of that target resolved | `# unresolved` |
| a signature part | `returns`, `throws`, `receiver`, `param`, `async`, `generator`, `generics` | `# before <name>` on an added or removed `param` that shifts the one named, and so every one after it |
| a line of source | `source`: the line as it is written, less its indentation | `L<line>`, `base L<line>` on a `-` line |
| an overload | `overload`: its signature, `(input: string): number`; `overloads`: every one of a side in its order, joined with `; `, where the ones both sides declare changed places | `# order` on an `overloads` line |
| anything else | `name`, `kind`, `extKind`, `route`, `decorator`, `export`, `member`, `middleware`, `component`, `visibility`, `confidence`, and `signature`, `boundary` on an Added or Removed entry | |

A call's target is the callee as the source spells it, and a builder's holds its whole chain: a CLI's `new Command().option(…).option(…).action(…)` names `option` twenty times over on one line, and the widest rows of a report were such chains. So every row that names a target writes a segment that repeats in a run of three or more once, with its count, ``<new>.option×21.action``, and a target still longer than 120 characters keeps 120 of them, how it starts and the member it calls, with `...` between. The Slice View's markers and the component page's **Calls** write targets the same way, and calls whose targets are written alike share a row as calls of one target do. `aburi explain`, which a reader opens for one Symbol, writes each target whole.

What the diff did to a callee is the Slice View's member wording (§6.2, Slice View; [`slice-view.md`](./slice-view.md) §12): `new function with db.write`, `logic and syntax changed`, `removed function`, `moved`, `moved; component changed`. That word is why a call line is worth reading: a call to a function this diff added, or to one whose API it changed, is the call a reviewer follows. A call the scan could not resolve says nothing beyond its target, so the unresolved calls of a bucket share one line. A call line gives no line number: the entry already gives the Symbol's `file:line`, and the source diff beside the report shows every call in place. One row per call made the calls the longest part of a large report to scroll past — 118 rows of the 1,262 lines of one pull request's report were the calls of its Added entries — while saying no more than the targets do.

A parameter put in front of the others, or taken from there, breaks every caller that passes its arguments in order, and one put last breaks none that omits it. Both are one `+ param` line, so the first says which parameter it stands before: `+ param      tenantId: string  # before customerId`. The shift is read off the two signatures the entry holds, walked together in the order the diff paired them, so of two parameters that read alike, such as Go's `_ string`, each line takes the place of its own. A parameter that took another's place shifts none, and says nothing, and so does one in front of a parameter no argument reaches by position (`keywordOnly`, [`ir-schema.md`](./ir-schema.md) §7).

Every part of a line is written as the IR holds it, inside the block: a block admits no Markdown, so nothing is escaped, and a line break inside a value is written as a space, so a value cannot start a line of its own. The fence widens past the longest backtick run inside (§3.4).

A `modified` element is written as two lines, the base element the diff paired it with (`modifiedFrom`, [`diff-algorithm.md`](./diff-algorithm.md) §5.2) on a `-` line and the head element on the `+` line under it, so of two guards edited at once each new condition stands below its own old one:

| Array | Lines |
|---|---|
| rules | `- loop       const x of xs (for)  base L3` / `+ loop       xs.length > 0 (while)  L3` |
| effects | `- effect     db.write prisma.user.create  base L5 [effects-drizzle]` / `+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium`; `- effect     network.http fetch → HTTP POST /api/invoices/*  base L3 [effects-fetch]` / `+ effect     network.http fetch → HTTP DELETE /api/invoices/*  L3 [effects-fetch]`; `- effect     db.write prisma.order.deleteMany (…, where.userId)  base L5 [effects-prisma]` / `+ effect     db.write prisma.order.deleteMany (…)  L5 [effects-prisma]` |
| calls | `- call       useInvoices  # resolves to useInvoices` / `+ call       useInvoices  # unresolved` |
| decorators | `- decorator  @UseGuards(AuthGuard)` / `+ decorator  @UseGuards(AuthGuard, RoleGuard)` |
| signature.inputs | `- param      limit: number` / `+ param      limit?: number` |

Of the clauses of a `modified` effect each line writes those the other side does not name, a repeated one as often as it does so, after a `…` for the ones both do: a query names a dozen columns, and what changed is the one condition that went. Where both name the same, as when a confidence fell, neither line writes them.

The head element is written alone, marked `# changed` (a call, `# now unresolved` or `# now resolves to …`), where the diff holds no base element for it or one that cannot be read, as a diff written before `modifiedFrom` existed does. It is as well where the base reads exactly like the head, as a decorator whose arguments changed only in their line breaks does: such a base is none a reader could see. Its line is weighed as the head would write it, so a base on the head's line number reads alike though one says `base L3` and the other `L3`. An element of a bucket that cannot be read writes no line.

##### 6.2.2 Callers and entry points

With the head revision's call graph (the `head` option of `projectDiff`, which `aburi diff` passes
from the head IR), an entry of API changes, Logic changes, Internal API changes, Moved + Changed or
Confidence changes says who calls the Symbol, under its **File**, **Moved** or **Route** line:

```md
**Callers**: 11 in 5 files · 1 changed here · 2 in tests
**Entry points**: `extractSymbols`, `walkBody`, `parseFile` and 2 more
```

The callers are the head's Symbol-level `call` edges into the Symbol, a Symbol's call to itself
left out. Those in test code are counted apart, after the others; `changed here` counts the callers
the diff changed too, so the rest are callers this change reaches without having been edited. Only
a resolved call is an edge, and a call graph resolves a part of a workspace's calls, so the count
is a lower bound: a Symbol with no resolved caller reads `**Callers**: none resolved`, never that
nothing calls it.

A call that builds a class resolves to the class, not to its constructor
([`call-resolution.md`](./call-resolution.md) §10.1), so a constructor's callers are those of its
class as well as its own, and its entry points are walked up from both. Otherwise the signature
change every `new X(…)` has to follow would read `none resolved`.

A head with no Symbol-level `call` edge at all, as from a language plugin that resolves no call,
has nothing to count, and every entry would read `none resolved`. The report is then projected as
it is without the call graph: no entry gets either line, and the Overview has neither column. The
choice is made once for the whole report, from the edges themselves, so it holds for an IR that
records no call resolution figures as well.

The entry points are where the callers lead: walking up the callers, test code left out, each
Symbol that is a handler, or a `public` one no resolved call reaches. A handler is a Symbol the
framework calls when a request or an event comes in:

- a Symbol other than a class that carries a boundary decorator, such as a route method or a
  `@Cron` job. On a class, such a decorator says the framework builds it, not that it calls it.
- a Symbol that serves a route (`routes`, [`ir-schema.md`](./ir-schema.md) §5.8), whatever its
  extKind: a function another file registers has none of its own.
- a Symbol whose extKind is one of these:

  | Plugin | extKinds |
  |---|---|
  | Next.js | `framework:next:page`, `layout`, `template`, `loading`, `error`, `not-found`, `route`, `server-action`, `middleware`, and the Pages Router's `api-route`, `data` (`getServerSideProps` and its kin), `app` and `document` |
  | Express | `framework:express:route`, `middleware`, `error-middleware` and `mount`: the registrations, which call what they register, a mount the guards ahead of its router included; and `registrar`, a function that registers on the app it is handed or makes, which holds the routes it registers |
  | Fastify | `framework:fastify:route`, `hook`, `error-handler`, `not-found-handler`, and `plugin` and `factory`, a function that makes the instance it registers on, which hold the routes they serve |
  | Hono | `framework:hono:route`, `middleware`, `error-handler`, `not-found-handler`: the registrations, which call what they register; and `app`, an app or a `basePath` view of one, which the runtime calls and which holds the routes its own chain registers (`new Hono().get(…).post(…)`) |
  | Koa | `framework:koa:route`, `middleware` and `mount`: the registrations, which call what they register, a mount what runs ahead of its router included; `app` and `router`, which hold the routes their own chain registers; and `registrar`, a function that registers on the app or the router it is handed or makes |
  | NestJS | `framework:nestjs:route` |
  | tRPC | `framework:trpc:procedure` |
  | React Router | `framework:react-router:loader`, `action`, `client-loader`, `client-action`, `middleware`, `client-middleware`, `component`, `layout`, `error-boundary`, `hydrate-fallback`, `meta`, `links`, `headers`, `should-revalidate`: every route module export the framework calls |
  | Nitro (Nuxt) | `framework:nitro:route`, `middleware`: the default export of each file under `server/api`, `server/routes` and `server/middleware` |
  | FastAPI | `framework:fastapi:route`, `websocket`, `middleware`, `exception-handler`, `event-handler`: the functions it calls; and `app`, `registrar` and `factory`, which call the dependencies a request to all of an app or a router runs through |
  | Flask | `framework:flask:route`, `view-method`, `middleware`, `after-request`, `error-handler`; and `app`, `registrar` and `factory`, which hold the routes and the hooks they register |
  | Django | `framework:django:view`, `view-method`, `viewset-method`; and `urlconf` and `registrar`, which call the decorators a pattern wraps its view in |
  | gin | `framework:gin:handler`, `middleware`: the functions it calls; and `registrar` and `factory`, which hold the routes they register |
  | axum | `framework:axum:handler`, `middleware`, `extractor`: the functions it calls; and `registrar`, which holds the routes it registers |
  | Astro | `framework:astro:endpoint`, `static-paths`, `middleware`, `action`: the functions it calls; and `actions`, which holds the actions written in it |
  | SvelteKit | `framework:sveltekit:endpoint`, `page-load`, `layout-load`, `page-server-load`, `layout-server-load`, `actions`, `action`, `entries`, `handle`, `handle-fetch`, `handle-error`, `init`, `reroute`, `transport`: each module export SvelteKit calls, all but a page option |

Other extKinds are not handlers. A React hook or component, a NestJS provider or module, a tRPC
base procedure or middleware, an Express router, a Hono mount or middleware definition, a Koa or an
Astro middleware definition, a FastAPI router, a Flask blueprint, a Django setting, a gin engine or
group, and a
Fastify instance or a registration of a plugin written elsewhere are what the code calls or builds on the way to a handler. Stopping at one would name the hook a change passes through, not the page
behind it, and would call every changed hook its own entry point. An extKind set by a Framework
hint ([`config.md`](./config.md) §8) is not a handler either. A hint's boundary decorator makes one
of a Symbol other than a class, as any boundary decorator does. Rendering a component in JSX is not a call, so a walk up from a
hook ends at the outermost component no resolved call reaches, not at the page that renders it.

The walk stops at a handler and walks no more than 10,000 Symbols. Handlers come first, then the
others, each by id; three are named and the rest counted.

An entry point is written by the label a Slice named after it is headed with
([`slice-view.md`](./slice-view.md) §12.7), so the one route reads `POST /orders` in the Overview, in
the entry and over the Slice, and a registration's made-up Symbol name (`app__post__$orders__d0`) is
in none of them. One with no label there is written by its Symbol's name. Two or more of the head's
Symbols outside test code can be written alike, as every React Router route's `loader` is, or the
`GET /` of two Express routers, whose mounts are not in the label. Each is then followed by its file,
the fewest trailing path segments that tell those Symbols' files apart, `` `GET /` (`orders/api.ts`) ``,
and by its line as well where another of them is in the same file, `` `GET /` (`api.ts:12`) ``. The
entry about a handler itself is still headed by its Symbol's name, as every entry is.

A walk that reaches its limit says so after what it found,
``**Entry points**: `checkout` (the walk stopped at 10,000 Symbols)``, or reads
`**Entry points**: none found (the walk stopped at 10,000 Symbols)`. Either way, the names are a
part of the entry points. A hub called from everywhere is where the limit is reached, and it is the
entry a reviewer most needs to read as unfinished.

A handler reads `**Entry points**: itself`. Any other Symbol is never its own entry point, even a
`public` one no resolved call reaches, as the calls to it may be ones the scan could not resolve.
One whose walk finds none, and stops before its limit, has no Entry points line.

Added and removed Symbols get neither line: a new Symbol's callers are new as well, which the Slice
View draws, and a removed one is not in the head. Without the call graph neither line is written.

#### 🧬 Type changes (folded)

Entries with `status: "changed"` or `"moved+changed"`, `delta.shapeChanged: true`, `apiChanged:
false`, and `logicChanged` false or accounted for by its `delta.logicRenames` alone: the members of a data model — a dropped interface, type alias or
class of fields, or an interface merged into a namespace or a class that is kept — that the diff
found added, removed or written otherwise ([`diff-algorithm.md`](./diff-algorithm.md) §5.7). Each is an entry as API changes writes one,
inside one fold:

`````md
<details>
<summary>2 types (members added, removed or edited)</summary>

### `Invoice` *(interface)*
**File**: `src/billing/invoice.ts:3`
**Named by**: 2 signatures in 2 files · 1 in tests
**Entry points**: `InvoiceController.create`, `exportInvoices`

```diff
- member     amount: number
+ member     amount?: number
+ member     currency: string
```

### `Status` *(type)*
**File**: `src/billing/invoice.ts:9`
**Named by**: none found in signatures

```diff
+ member     | "void"
```

</details>
`````

A `member` line is the member's `text`. The removed members come first, then each modified one, its
`before` on a `-` line above its `after`, then the added ones, each bucket in the order the diff
holds it. A moved pair opens with its **Moved** line, and a renamed one with its name lines, as in
Moved + Changed. Where only one side records members, as a base scanned by a release before
members were recorded does, every member is on one side, and a note line after them says why:
`  the base records no members, so each shows as added`, or `  the head records no members, so
each shows as removed`. A `shapeChanged` with every bucket empty, one side an empty data model and
the other a Symbol its plugin did not describe, gets a note line at the end of the block,
`  members fingerprint changed; no field-level detail was recorded`, as an unexplained flag does in
API changes.

With the head IR (the `head` option of `projectDiff`), an entry says what reaches the data model
under its **File** or **Moved** line. The head records no edge from a Symbol to the types it names,
so the report reads them off the head's signatures: a kept Symbol of the head names the type when
an input's type, an output, a thrown type or a type parameter, its own or an overload's, holds the
last segment of its name as a whole identifier, as `CreateInvoiceDto` is in `create(dto: CreateInvoiceDto)` and in
`Promise<Invoice[]>`. **Named by** counts those Symbols and the files they are in, as **Callers** counts
the callers (§6.2.2), those in test code apart after the others, and reads
`none found in signatures` for none: like **Callers**, the count is a lower bound, since a
signature that names the type through an import alias, or a dropped Symbol's field, is not read. A
name is
matched as written, so it is an upper bound where the head declares two types under one name, and
the line then ends `· N other types share the name`, counting the head's other Symbols whose kind is
`interface`, `type` or `class` and whose name ends in that segment.

**Entry points** follow from the Symbols that name it as they do from callers: each of them that
is a handler, or `public` with no resolved caller outside test code, is one, and the walk goes up
from the others, test code left out, the limit and the wording §6.2.2 gives. Without the head's
call graph the entry gets **Named by** alone; without the head IR, neither line.

The Slice View leaves out a Slice that holds type changes alone. A dropped Symbol makes no call
and no call resolves to one, so its Slice is its own, and the Standalone changes fold would list
each data model a second time. A kept one can be called, a class an interface is merged into by
`new Invoice()`, so its Slice may hold other changes; such a Slice is drawn, and the member's row
reads `syntax and members changed` ([`slice-view.md`](./slice-view.md) §12.2).

The fold's summary counts the entries, `1 type` in the singular. The section sits right after Logic
changes, so the size cap keeps it as long as any section below them, and gives way to its
names-only rows as an unfolded section does (§6.4). Folded, it keeps a pull request that edits its
request bodies from filling the comment with them ([`diff-algorithm.md`](./diff-algorithm.md)
§11.6).

#### 🔩 Internal API changes

The internal entries (API changes, above) whose logic did not change, or changed by renames alone, and whose members did not: an unexported function's parameter typed `readonly`, a `#private` method's return type widened. Each is an entry as API changes writes one. Every place that names such a Symbol is in the module it was made in, so it stands below what other code depends on and what the code does. An entry whose logic changed too is read under Logic changes, its signature lines above its rules.

#### ➕ Added / ➖ Removed

The Symbol's every part on lines of one sign, `+` for an Added entry and `-` for a Removed one, less
the fingerprint (§12.7):

````md
### `InvoiceService.refundInvoice` *(method)*
**File**: `apps/billing/src/InvoiceService.ts:101`

```diff
+ signature  (id: InvoiceId): Promise<void>
+ boundary   @Post("/refund")
+ guard      !invoice.canRefund  L110
+ throw      new RefundNotAllowed()  L111
+ effect     db.write prisma.invoice.update  L120 [effects-prisma]
+ call       this.find  # new method
+ calls      audit.log ×2  # unresolved
```
````

The lines are the signature, the decorators (`boundary` for a boundary decorator), the middleware on
one line, the rules by line, the effects (§5.7's order) and the calls, resolved ones first, as in a
delta block. A Symbol with none of these has its heading and **File** line, with its **Route** line where it serves an endpoint, alone. A Removed entry
is read in the base, so its **File** line ends `(base)` and its lines' positions read `base L<n>`
(§3.3).

An Unknown entry is not a change, so it has no sign to take: it renders its Symbol as §5.2 does, less
the fingerprint, with its calls on one **Calls** line, each target once and `×N` after one called N
times. Its lines are those of the revision that read it, so an entry the head skipped writes them
`base L<n>`, ``- guard: `!order.canRefund` (base L7)``, as its **File** line ends `(base)`.

A removed duplicate of a head Symbol (`duplicateOf`, [`diff-algorithm.md`](./diff-algorithm.md) §3.5.2) names the survivor under its **File** line, so the entry does not read as deleted behaviour:

```md
### `makeEmptyIR` *(function)*
**File**: `packages/cli/test/diff-fs.test.ts:14`
**Duplicate of**: `ts:packages/cli/test/fixtures.ts#emptyIR`, which holds the same body
```

The survivor is named by its id, which carries its file: the diff records only the id, and a survivor nothing else changed has no entry of its own to take a line from.

#### 🕳 Calls left unclassified

`declinedCalls.added` ([`diff-algorithm.md`](./diff-algorithm.md) §6.4): the calls the head gained that an
effect plugin knows as its library's and could not name the effect of. The entry above that makes one
shows a call like any other, so a query built where the plugin does not see its text would pass for a
helper. Each line is the call's target, the Symbol that makes it, the call's own line and the plugin's
reason, by file and line:

```md
_New calls a plugin knows as its library's and cannot say the effect of:_

- `prisma.$queryRawUnsafe` in `total` — `src/orders.ts:9` · `effects-plugin:prisma:raw-query`
- `db.execute` in `purge` — `src/users.ts:5`, `src/users.ts:6`, one of them new · `effects-plugin:drizzle:raw-sql`
```

Where the diff cannot say which of several calls is the new one (`amongLines`), one row names the line of
each and how many are new.

What the base alone declined is not listed: a gap that closed asks nothing of a reader, and what took its
place is in the entry above. A call made by a Symbol whose change is in Test code or Generated files, or
that the status filter leaves out (§6.5), is not listed either. The section is omitted when there is
nothing to list, and when the key is absent, as in a diff written before it existed.

#### ❔ Unknown

Entries with `status: "unknown"` — a Symbol one document has and the other never analysed the file for ([`diff-algorithm.md`](./diff-algorithm.md) §3.5.1). Rendered after Removed, with only the calls left unclassified between them, because a reader who scrolled to Removed needs to see what is missing from it; rendered *apart* from it because the next action is different — an entry here is not a change to review but a gap to close.

```md
### `handleRequest` *(function)*
**File**: `apps/web/src/route.ts:12` (base)
**Why**: the head scan skipped `apps/web/src/route.ts` (parse-failed), so this Symbol may still exist

### `Billing` *(class)*
**File**: `src/big.ts:1` (base)
**Why**: the head scan skipped this file under its head name, `src/billing.ts` (over-size), so this Symbol may still exist
```

The Symbol is the one the other revision read, so the **File** line is in that revision: an entry
the head skipped ends it `(base)` (§3.3), and one the base skipped is the head's, unmarked. The
lines of its rules and effects below say the same, `(base L7)` beside `(L7)`.

`absentFrom: "base"` reads `may not be new` instead. The `reason` is quoted because it decides the next move: `parse-timeout` usually clears on a re-run, the rest clear only when the file is fixed.

The path is the one the absent scan skipped, which is where its skip record is. When git renamed the file between the revisions that is `lostPath`, and the File line shows the other revision's name — a path the absent scan never had, so naming it as the skipped file would send the reader to raise a size cap or fix a parse for the wrong file. The line says how the two names relate instead, and the Slice View's member row does the same: ``unknown: the head scan skipped this file under its head name, `src/billing.ts` (over-size)``, where a file that kept its name reads `skipped this file`.

#### 🚫 Not compared

`notCompared[]` — files **neither** revision analysed ([`diff-algorithm.md`](./diff-algorithm.md) §6.3), so nothing above says anything about them. Beside Unknown, and apart from it for the reason Unknown is itself apart from Removed: the next action differs. Both are gaps rather than changes, so a reader scanning for what the diff does not cover finds them together; what separates them is who can close one — an Unknown Symbol needs one revision re-scanned, while a file here was missed by both, and is usually a standing property of the workspace that every diff will keep missing until the cause is changed. Each line is the path and each revision's reason; a file git renamed between the revisions, one entry under two names, is named `` `head` (renamed from `base`) `` so either revision's skip record can be found.

```md
- `apps/web/src/route.ts` — parse-timeout at base, over-size at head
- `src/billing.ts` (renamed from `src/big.ts`) — over-size on both
- `vendor/bundle.js` — over-size on both
```

Both reasons, and only collapsed to one phrase when they agree. They can differ, and the pair is what says whether a re-run is enough.

The section is omitted when the array is empty, and equally when the key is absent — a diff written before the field existed cannot say what it missed, and rendering the section over an assumed empty list would report "nothing was missed" on every archived document.

#### 🧩 Partly read

`partlyRead[]` — files that a parse error kept a side from reading in full and that are not known to be the same in both revisions ([`diff-algorithm.md`](./diff-algorithm.md) §6.5). Their Symbols are compared and are in the sections above and below, so the section says what those cannot: that a change in the code the error covers is in none of them. It sits beside Not compared as the third gap in what the diff covers, and the next action differs again: read those files' changes in the source.

```md
The parser could not read all of these files, and nothing shows that they are the same in both revisions, so a change in them can be missing from this report.

- `store/repo.go` — 1 parse error at L8
- `store/save.go` (renamed from `store/write.go`) — 1 parse error at base L12; 3 parse errors, the first at L9
- `store/open.go` — parse-timeout at base; 1 parse error at L5
```

Each side that recovered from an error is named with how many and the line of the first, the base's as `base L12` (§3.3), and each line links to its file in its own revision where the report has a `sourceUrl`. A side that skipped the file is named with the reason, as in Not compared, and one that read it in full says nothing. The section is omitted when the array is empty or the key is absent.

#### 🔀 Moved + Changed

Entries with `status: "moved+changed"`. Each pair is written in full once: in API changes, Logic
changes, Type changes or Internal API changes when it lands in one of them, and in this section otherwise, where a pair whose only change is
its confidence, its syntax, or nothing the flags name is written. Wherever it is written, its
entry is a changed one's with a **Moved** line under its **File** line, saying where it came from:

````md
### `formatMoney` *(function)*
**File**: `packages/billing-domain/src/util.ts:3`
**Moved**: from `apps/billing/src/util.ts` to `packages/billing-domain/src/util.ts` (`git-rename`)
**Callers**: 4 in 2 files

```diff
+ effect     db.write prisma.ledger.create  L12 [effects-prisma]
```
````

After its own entries, the section names the pairs API changes, Logic changes, Type changes and
Internal API changes write, one row each, in the section's order, with the section that has the entry:

```md
_Also moved, with the entry in the section named:_

- `formatMoney` *(function)* — `packages/billing-domain/src/util.ts:3` (from `apps/billing/src/util.ts`) · 🔧 Logic changes
```

Written in both, one pair read as two changes, and a long report printed many of them twice.
Confidence changes does the same for a moved pair whose only change is its confidence, which is written here: its row there
is its names-only row, the two values included, closed by `· 🔀 Moved + Changed`. Other code changes names a moved pair the same way.

A Symbol can move without leaving its file: the diff counts any change of id in a matched pair as a move ([`diff-algorithm.md`](./diff-algorithm.md) §4), so a rename or a new owner within one file is one too. Its two paths would read the same twice, so the line names the file once and gives the name it had and the name it has, each with its line, the base's marked (§3.3):

````md
### `UserRepo.save` *(method)*
**File**: `apps/billing/src/repo.ts:30`
**Moved**: within `apps/billing/src/repo.ts` from `Repo.save` (base L12) to `UserRepo.save` (L30) (`name-signature`)

```diff
- name       Repo.save
+ name       UserRepo.save
- effect     db.write prisma.user.upsert  base L31 [effects-prisma]
+ effect     db.write prisma.user.upsert  L33 [effects-prisma] ⚠ medium
```
````

The folded list below reads the same way, less the head name it otherwise opens with, since the route already gives it. A Slice member's row opens its wording with the route, ``moved within `apps/billing/src/repo.ts` from `Repo.save` (base L12) to `UserRepo.save` (L30); logic changed``, as a move between files that kept its name opens with its two paths. A names-only row ends ``(from `Repo.save` at base L12)`` where a move between files that kept its name ends ``(from `<path>`)``.

A move between files that changed the Symbol's name as well gives each path with its name, ``**Moved**: from `parseAmount` in `src/parse.ts` to `readAmount` in `src/amount.ts` ``, and so do the folded row (without the head name it would open with), the Slice member row, and the names-only row, ``(from `parseAmount` in `src/parse.ts`)``. An entry is titled by its head name, so wherever a pair whose name changed renders a delta block, the block opens with its two name lines, `- name <base name>` and `+ name <head name>`. The names-only rows of API changes, Logic changes, Type changes and Confidence changes carry the same ``(from …)`` as the Moved + Changed one (§6.4): the size cap can omit Moved + Changed and keep the other section, and the old name would then be on no line. The old name of an exported function is the name its callers use, which is the fact a reviewer needs.

An owner paired on its members ([`diff-algorithm.md`](./diff-algorithm.md) §3.4.8) adds their count after the rationale, ``**Moved**: from `src/old.ts` to `src/new.ts` (`name-signature` through 2 members)``, `1 member` for one, on its **Moved** line and on its folded row. The rationale is stage 4's, but the pair rests on member pairs rather than a name-and-signature score, and the count sends the reader to the member entries it rests on. Its folded row is its own: the count makes its route differ from the one its members moved along. A pair made on the endpoints both sides serve ([`diff-algorithm.md`](./diff-algorithm.md) §3.2.1) adds theirs the same way, ``(`name-signature` through 1 route)``.

#### 🔀 Moved (folded, but for a move into another Component)

```md
**From Component `billing` to Component `pricing`**

- `computeSalesTax`: from `packages/billing/src/tax.ts` to `packages/pricing/src/tax.ts` (`git-rename`)

<details>
<summary>2 moved (no semantic change)</summary>

- `formatMoney`, `parseAmount`: from `apps/billing/src/util.ts` to `packages/billing-domain/src/util.ts` (`git-rename`)

</details>
```

A move into another Component relocates a responsibility ([`diff-algorithm.md`](./diff-algorithm.md)
§5.4), so those `componentChanged` marks stand above the fold, under the two Components they left and
entered, `no Component` for a side in none. A diff written before the field existed folds every
move, and a section with nothing else to list has no fold.

The Symbols that kept their names along one route share a row, in the section's order. A file that
moved takes every Symbol in it along, and a row each repeated the same two paths down the fold, so
the row a reviewer reads is the file's. A move within a file, or one that changed the name, names
the Symbol in its route and keeps a row of its own.

Each fold's summary says what it counts, and counts one in the singular: `1 moved (no semantic
change)`, `1 entry`, `1 symbol (edited outside the API, rules, effects and middleware)`.

#### 🧱 Component changes

```md
### Added
- `payments` — roots: `apps/payments`

### Removed
- `legacy-auth`

### Changed
- `billing`: name (was `Billing`, now `Billing & Invoicing`)
- `payments`: description (was none, now `Settlement and payouts`)
- `catalog`: roots, publicApi, frameworks
```

The fields listed for a changed Component are read from the entry's `before` / `after`, not from
its `delta`. The delta summarises three axes (roots, publicApi, frameworks); a rename, a new
language, or an edited description moves none of them (diff-algorithm.md §6.1). Entries with all
three booleans `false` did not exist until §6.1 was fixed, and a renderer reading only the
booleans would draw them as a row whose colon is followed by nothing — so both halves moved
together.

Scalar fields — `name`, `description` — carry the value they had and the one they have inline, because for them that
is the whole change; the list-valued fields name themselves and leave the values to the artifact.
An absent `description` renders as `none`, which is the same answer as `null` (ir-schema.md
§1.1); one that is present and empty renders as `(empty)`, which is a different answer.

Both scalars are free-form text out of the config file, and this row reaches a pull request
comment body, so they render through a code span the value cannot break out of: newlines collapse
to a space, and the fence widens past the longest backtick run inside the value (§3.4). A
field this version of the projection has no rendering for — an IR written by a newer Aburi — is
named without its values, ``- `billing`: owners``, so the reader knows which one to look up. A
component whose entry shows no field that differs is named alone, without the colon, unless
Package exports lists what changed in it: a Component that is `changed` by its entry points' names
alone has no row here, and neither the row nor its field list names `publicModules`.

#### 📝 Other code changes (folded, but for the Symbols whose calls changed)

`delta.syntaxChanged: true` with `apiChanged` and `logicChanged` false and neither `shapeChanged` nor `confidenceChanged` true, and
the Rename-only change that was edited besides: one that gained or lost a call, or one whose `source`
lines (above) show an edit the renames do not account for. What was edited is in none of the parts the
other sections read, which says nothing of whether it matters: the call that checked who is asking
is one of these when no rule reads its answer ([`fingerprint.md`](./fingerprint.md) §4.6). So the
section says what changed, and the calls decide what is open:

````md
## 📝 Other code changes

_Code edited outside the API, rules, effects and middleware._

### `deleteOrder` *(function)*
**File**: `apps/web/src/orders.ts:12`
**Callers**: 2 in 1 file

```diff
- calls      requireUser  # unresolved
- source     await requireUser()  base L13
```

<details>
<summary>2 symbols that make the same calls</summary>

### `purgeSessions` *(function)*
**File**: `apps/web/src/sessions.ts:30`

```diff
- source     await db.session.deleteMany({ where: { expiresAt: { lt: now } } })  base L31
+ source     await db.session.deleteMany({})  L31
```

- `OrderRepo` *(class)* — `apps/web/src/repo.ts:4` (only members listed on their own changed)

</details>
````

A Symbol whose `delta.calls` holds a call added, removed or resolved elsewhere has its entry outside
the fold, with who reaches it (§6.2.2). The others are in the fold, without: their entry where the
source lines (above) or a visibility or component change gives it something to show, and otherwise
their names-only row. The fold's summary speaks of the calls the two sides make, not of what they
hand them: `deleteMany({})` is the same call. A moved pair is named after the open entries, under the lead-in Moved + Changed
gives its own, since that section has its entry.

#### 🔗 Dependency changes

```md
### Component-level added
- `billing` imports `payments`

### Component-level removed
- `billing` imports `legacy-auth`

### Symbol-level added

<details>
<summary>5 edges</summary>

- within `src/classify.ts`:
  - `classifyClass` calls `resolveDecorator`
  - `classifyMethod` calls `resolveDecorator`, `assertName`
- from `src/classify.ts` into `src/decorators.ts`: `resolveDecorator` calls `isFromPackage`
- `billing` imports `format` in `src/util.ts`

</details>

### Unknown — the other revision never read one end
- `handleRequest` in `src/route.ts` calls `log` in `src/log.ts` — the head scan skipped `src/route.ts` (parse-failed)
```

Every edge is written with the verb its `via` names — `imports`, `calls`, `extends`, `implements`,
`composes`, `sends HTTP requests to`, `sends events to`, `queries` — so no arrow is left to read as
a change of value. The edges between two Symbols are grouped by the files they join and their `via`,
one row per group: ``from `<file>` into `<file>` ``, or ``within `<file>` `` when both ends are in
it, then each caller with the callees it gained or lost there, ``<caller> calls <callee>, <callee>``. A group with one caller ends its
row with it; a group with several gives each caller a row of its own, nested under the files, so
no row runs on for every call a new module makes inside itself. A reviewer reads this section for
layering, which is a question about which file reaches which; one row per edge wrote both paths on
every row, and the edges of a refactor were a third of its report (130 rows, 14 KB of one pull
request's 41 KB). The groups are ordered by the caller's file, a file's calls within itself first,
then by the callee's file and `via`, in code-unit order; callers and their callees follow the
order of their edges, which is the diff's (from, to, via) order.

Each Symbol-level group is folded under its heading, its `<summary>` counting its edges (`1 edge`,
`5 edges`). Most Symbol-level edges are calls, which the `call` lines of their callers' entries
and the Slice View already name where the change is read; the rest, the imports and the
`extends` and `implements` a Symbol or a Component end has, matter here for the files they join.
The fold keeps the file-to-file view for the reviewer checking layering without putting every
edge in front of the one who is not. The Component-level groups, which say a component now
reaches another, and the Unknown group, which asks for a re-scan, stay open.

A call edge whose caller's entry writes the call is not listed again. That is every call of a
Symbol under **Added** or **Removed**, which its block writes in full, and every call an entry
under **API changes**, **Logic changes**, **Internal API changes**, **Moved + Changed**, **Confidence changes** or **Other code changes** writes as
gained or lost: an added edge whose `to` is what a `+ call` line resolves to, from the head's id,
and a removed one whose `to` is what a `- call` line resolved to, from the base's. A `modified`
call counts only where its entry sets its base line above it (§6.2.1). Where the head line stands
alone, marked `# now resolves to …`, both of its edges stay: when the two callees read alike, as two
functions of one name in two files do, only the edges say which file each is in. The section then opens with how many it left out,
``_N call edges are left out: each caller's entry writes the call. `diff.json` holds every edge._``,
and is not rendered when nothing else is left. What stays is what no entry says: the
Component-level edges, every edge that is not a call, and a call edge whose caller's entry does not
write it — a caller whose code did not change while its callee did (a call that now resolves to a
Symbol this change added or removed), or a **Rename-only** change, listed by
name. Most of this section's bytes were such calls, written
once in their callers' entries and again here.

A document the size cap changed may show one of those entries as a name alone, or not at all,
while this section stays whole (§6.4). So where any of the seven sections above is not shown whole,
the note says where the call is written instead:
``_N call edges are left out: each caller's entry writes the call, in the full report if the size cap shortened its section here. `diff.json` holds every edge._``

The edges with a Component at one end follow the groups, in the diff's order. Each keeps a row of its own, its Symbol end written by name and
file, the way a moved Symbol's route is, and its Component end by its id. A Symbol end is never
written as its id: the id repeats the language on every end. An added or removed edge whose caller
is a change of test code is listed in **Test code** instead, in the same rows, and one whose
caller is a change of a generated file is counted in **Generated files** (§6.1).

The Unknown group is not split by level the way the added and removed groups are: what a reviewer acts on is the file each line names, not the level. A symbol-level edge names the file of an endpoint, and a Component-level one every file of the Component it leaves that the other revision skipped ([`diff-algorithm.md`](./diff-algorithm.md) §6.2.1). Each line names the file and the reason after the edge, because that is what decides the reviewer's next move — `parse-timeout` says re-run, `parse-failed` and `extraction-failed` say fix something.

#### 💧 Dropped changes (folded)

```md
<details>
<summary>2 entries</summary>

**1 to-dropped**
- `ts:apps/billing/src/dto/refund.dto.ts#RefundDto` — `pure DTO`

**1 to-kept**
- `ts:apps/billing/src/dto/legacy.dto.ts#LegacyDto`

</details>
```

#### 🎚 Confidence changes

`delta.confidenceChanged: true` and `apiChanged: false`, and `logicChanged: false` or a `delta.logicRenames` that is not empty. The fingerprints do not read `confidence`, so the same code classified less surely has no other section to land in ([`diff-algorithm.md`](./diff-algorithm.md) §4). It takes a change with `syntaxChanged` set too, ahead of Other code changes, whose fold would keep the before and after out of sight. Unfolded, with the same entry shape as API changes, save for a moved pair, which Moved + Changed writes in full and this section names in a row after its entries (§6.2, Moved + Changed):

````md
### `XController` *(class)* ⚠ medium
**File**: `apps/billing/src/x.controller.ts:12`

```diff
- confidence high
+ confidence medium
```
````

The rows of the moved pairs follow under the lead-in Moved + Changed gives its own, each row the
pair's names-only row, the two values included, and the section that has its entry:

```md
_Also moved, with the entry in the section named:_

- `XController` *(class)* ⚠ medium — `src/moved/x.controller.ts:12` (was `high`, now `medium`) · 🔀 Moved + Changed
```

#### 🏷 Rename-only changes (folded)

`delta.logicChanged: true` with a `delta.logicRenames` that is not empty, `apiChanged: false`,
neither `shapeChanged` nor `confidenceChanged` true, no call in `delta.calls`, and no `source` line: the logic moved, and the renames the diff names alone account for it
([`diff-algorithm.md`](./diff-algorithm.md) §5.8). A call the renames wrote anew is the same call and is not in `delta.calls` (§5.2 there), so any call
there, or a line of source the renames leave different, is an edit no row of this section could write, and the change is an Other code change, its entry naming the
renames. Without the two texts only the calls can say so. One row each, the renames after its location,
in the order the delta lists them, a field's and a parameter's named as such:

```md
<details>
<summary>2 symbols (logic changed only by a rename)</summary>

- `Shelter.adopt` (`src/shelter.ts:13`): field `Shelter.storedCats` → `Shelter.cats`, parameter `name` → `cat`
- `Shelter.release` (`src/shelter.ts:19`): field `Shelter.storedCats` → `Shelter.cats`, `countAll` → `countCats`

</details>
```

A pure rename reaches every Symbol that reads the name, and each of those entries would show the
same pair of lines a reviewer checks once; the rows say which rename each one rests on, so the
rename is checked where it was made. A moved pair is listed here and also written in full under
Moved + Changed.

#### 🧪 Test code (folded)

The changes of test code, by name, grouped in the order of the sections above:

```md
<details>
<summary>3 symbols in test code</summary>

**2 added**
- `documentWith` *(function)* — `packages/cli/test/ir-documents.ts:24`
- `scratch` *(const)* — `packages/cli/test/serializer-refusal.test.ts:31`

**1 moved**
- `mock` *(const)* — `packages/cli/test/serializer.test.ts:21` (from `packages/cli/test/serializer-refusal.test.ts`)

**1 dependency added**
- from `packages/cli/test/ir-documents.ts` into `packages/test-support/src/ir.ts`: `documentWith` calls `makeIR`

</details>
```

Each Symbol row is the names-only row of the section the change would otherwise be in (§6.4), so a
reviewer who does open the fold finds each Symbol where its full entry would have been. The edges
of those Symbols (§6.1) follow the moved groups as `dependency added` and `dependency removed`, in
the rows of Dependency changes, grouped as there; the group's count is of edges. A moved
pair is listed once, under moved + changed or moved, where the sections above list a moved pair
with a changed body in both Moved + Changed and the section of its delta. A group counts one in
the singular (`1 API change`, `1 added`), and so does the fold's summary (`1 symbol in test code`).

The Slice View leaves out a Slice whose members are all test code, and the singleton of a test
Symbol, so a fixture that calls a fixture draws no call tree. A Slice that reaches from test code
into the code under test is drawn from the code: its test members are counted in the heading and in
a line under the member they reach, not drawn as rows ([`slice-view.md`](./slice-view.md) §12.2).

The size cap (§6.4) omits it before any other section but the Overview and Generated files.

#### ⚙ Generated files

One line: how many changes the generated files hold, and each file, with its changes counted by
status:

```md
## ⚙ Generated files

2052 Symbol changes and 3 dependency changes in 3 generated files: `apps/v4/examples/__components__/base.tsx` (+2016 -24), `apps/v4/examples/__components__/radix.tsx` (~11), `apps/v4/registry/__index__.tsx` (~1)
```

A file is named by its Symbol's `source.file`, the head's for a pair, in code-unit order. Its
counts use the glyphs of the one-line summary (§6.3) — `+` added, `-` removed, `~` changed, `↔`
moved, `⤴` moved+changed — and `💧` for a dropped change, in that order, leaving out a status the
file has none of: a `--fail-on removed` gate that tripped on a regeneration is read off the line.
`💧` is the Dropped changes emoji, so with `emoji: false` the dropped changes are counted in words
after the glyphs instead, `(-1 ~1, 1 dropped change)`.
Its `unknown` changes come last, counted by the skip that made them, in the words the **Unknown**
index uses:

```md
2040 Symbol changes in 1 generated file: `apps/v4/examples/__components__/base.tsx` (?2040 skipped at head: over-size)
```

Without the reason the line would read as a regeneration although nothing was compared. The
dependency changes, the edges of those changes (§6.1), are counted for the whole and left out when
there are none. The changes themselves are not listed: names alone would still be one row per
Symbol, and a generated file's Symbols are as many as its generator chose to write. `diff.json`
keeps every one of them.

The Slice View leaves out a Slice whose members are all in generated files, as it does one of
test code, and draws one that reaches beyond them whole.

The section is the last, so the size cap (§6.4) omits it before any other but the Overview.

### 6.3 One-line summary (CLI stdout)

When `aburi diff` runs, a one-line summary is printed to stdout:

```
+5 -3 ~12 ↔2 ⤴1   (added / removed / changed / moved / moved+changed)
```

It points to `.aburi/diff.md` for the details.

### 6.4 Size cap (`maxBytes`)

The document's primary destination has a hard ceiling: GitHub rejects an issue-comment body over
**65536 bytes** with a 422, and posts nothing. A minimal symbol renders at roughly 210 bytes, so a
pull request adding about 310 symbols is already past it — a large refactor is exactly the review
that loses its report.

`projectDiff(diff, { maxBytes })` caps the result. Absent, there is no cap: a file on disk should
hold everything, and `diff.json` always does.

The cap is honoured **section by section**, never by cutting the string. A cut at 65536 bytes
lands inside a `<details>` block or a code fence as often as not, and what GitHub then renders is
an open fence swallowing the rest of the report. Sections give way in ascending order of
importance, which is the §6.1 order read from the bottom: Generated files first, then Test code, then Rename-only changes, API changes last. The links (§6.6) and then the Overview are the exceptions: each goes before all of them, whole, as soon as anything must (below).

A section can give way in three steps. The sections whose entries are whole Symbols — API changes,
Logic changes, Type changes, Internal API changes, Added, Removed, Unknown, Moved + Changed, Other code changes, Confidence changes — and Package exports and Module directives have a **names-only form**: the same
heading, a line saying the entries are short, and one row per Symbol,

```md
- `handleInvoice` *(function)* — `src/billing/invoice.ts:42`
```

(the confidence badge follows the kind as on the heading; Removed adds `` (duplicate of `<id>`) `` to
a removed duplicate; Unknown adds the side and the skip reason,
Moved + Changed where it moved from, Confidence changes the two values, `` (was `high`, now `medium`) ``;
Other code changes the calls an entry gained and lost, ``· no longer calls `requireUser`, now calls `audit` ``
(`calls another` for one that resolves elsewhere), three names of each and then a count, so the call a
reviewer must not miss outlives the cut; a pair whose name changed carries its Moved + Changed row's ``(from …)`` in API changes, Logic
changes, Type changes and Confidence changes too, ahead of the two values, so its old name stays in whichever of
its sections the cap keeps). The row
above is 62 bytes, so a few hundred of them take 18–25 KB, where the full entries of one large
section can take forty. The other sections are already lists (Calls left unclassified, Not compared, Partly read), or are views (Slice View, Component
and Dependency changes) with nothing shorter to say, and have only their full form; Dependency
changes, which leaves to the entries the calls they write, says so in other words where one of
those entries is not shown whole (§6.2). A section is
offered its names-only form only where that form, with its line saying what it is, is smaller
than the section: one or two thin entries can be longer as a list, and shortening them would grow
the document. Other code changes keeps its fold in every form, the entries whose calls changed listed
above it and the rest inside it, and has a form between the two: its open entries whole and the fold's
by name. The third step, for a section with names that the passes below leave out, is to be
**cut short**: the first of its rows that fit, in the section's order, under a line saying how many
of how many it lists, and a last row counting the rest,

```md
## ➖ Removed

_Names and locations of the first <k> of 1200 entries: the rest did not fit within the size cap._

- `handler0000` *(function)* — `src/handlers.ts:1`
…
- … and <1200 − k> more
```

A document that fits whole is emitted as it is. One with links that does not is rendered without
them (§6.6), and emitted so if that fits. Otherwise the Overview is left out next, before
any other section shrinks, and the note names it as it names any section it omits: its rows are the
entries of the sections below, so a reader who misses the table misses no change, but one looking
for it learns where it went. A document that fits without it is emitted so.
Otherwise the form of each other section is decided in
three passes and a cut, each walking the §6.1 order from the top and measuring the whole document, note
included. The note matters: it names every section it shortens or omits, so a names-only form
is not always the smaller document — one thin entry saves a couple of bytes in its lines and
spends more than that on its name in the note — and omitting a one-entry section can grow the
document.

1. **Which sections stay.** Each section is kept in whichever of its forms makes the smaller
   document, whole on a tie, if that fits beside the sections already kept, and omitted if it does
   not.
2. **How much of them.** The names-only sections are made full again from the top, until one does
   not fit. Other code changes, where it does not fit whole, is given its open entries whole and the
   fold's names if those fit, and nothing below it is made longer.
3. **What the first pass left.** The first pass measures each section with every one below it
   still named as omitted. Placing those, or making a list full, takes names out of the note, so
   each section still omitted is tried again as in the first pass. Where the form it takes would
   leave a list below it full although names-only would make that list smaller, that list is made
   names-only too, rather than cost the more important section its place. Then the second pass
   runs again, until nothing changes.
4. **What is left of the room.** Each section the passes still omit that has a names-only form,
   from the top, is cut short to as many of its rows as the room left holds, and stays omitted
   where not one does. A list below it that is still full is made names-only where that makes the
   document smaller, as it is below a names-only section (pass 3), so a less important list gives
   way to names before a more important one loses them; a list below a section that stays omitted
   is left as it was. The passes have settled every other section by then, so a cut takes only
   room nothing more important could use, and each leaves what it does not fill to the ones below.

So a section goes only when it cannot fit, in either form, beside every more important section
that stayed, and a reviewer never loses an API change for an implementation refactor to stay. No
section the document omits would fit back into it, not even with the lists below it that would
then be smaller as names-only made names-only. A section too large to fit even as names no longer
takes the smaller ones below it with it: they stay, and it lists as many of its names as fit in the
room they leave (MP13d). Among the sections with a names-only form, leaving aside the omitted ones,
every one above the first section that is short or cut short is full; below it each is short, cut
short, or full where names-only would be no smaller — a thin section below a long names-only one
stays whole (MP13c). The headings that survive are always in §6.1 order. Each pass
is greedy, so where the note makes sizes interact the result is not always the best arrangement
there is, only one no omitted section can be added to. The title, the Summary line and the notes
under it (the threshold's and the filter's) are never dropped, so a budget smaller than those is
not achievable and the document comes back over it.

This matters most for the largest diffs. Dropping whole sections alone left a diff of 302 removed
Symbols with API changes as its only section, and named none of the 302, although `➖ Removed` is
what `--fail-on removed` gates on: the red check and the section that explains it went together.
Under the passes, every one of them is named (MP13a). A section with more names than the budget
holds — 1,200 removed functions, at 50–60 bytes a row — went whole even so, and the comment named
none of them; cut short, it names as many as fit, and its last row counts the ones it left out.

A capped document says so, directly under the Summary, telling the sections short in the fold alone,
the short ones, the ones cut short and the ones that went apart:

```md
> ⚠ **3 sections were omitted** to keep this report within 65507 bytes: 🔗 Dependency changes, 💧 Dropped changes, 🏷 Rename-only changes. The full report is the same diff rendered without a size cap.
```

```md
> ⚠ **5 sections list names only** and **3 sections were omitted** to keep this report within 65507 bytes. Names only: ⚠ API changes, 🔧 Logic changes, ➕ Added, ➖ Removed, 🔀 Moved + Changed. Omitted: 🧵 Slice View, 📝 Other code changes, 🔗 Dependency changes. The full report is the same diff rendered without a size cap.
```

```md
> ⚠ **2 sections list names only**, **1 section was cut short** and **4 sections were omitted** to keep this report within 12000 bytes. Names only: ⚠ API changes, 🔀 Moved + Changed. Cut short: 🔧 Logic changes. Omitted: ➕ Added, ➖ Removed, 🔀 Moved, 📝 Other code changes. The full report is the same diff rendered without a size cap.
```

```md
> ⚠ **1 section lists names only in the fold** and **1 section was omitted** to keep this report within 6000 bytes. Names only in the fold: 📝 Other code changes. Omitted: 🔗 Dependency changes. The full report is the same diff rendered without a size cap.
```

The last sentence is the pointer to what the cap removed. `projectDiff` cannot know where that
is, so without help it says only that the full report is the same diff rendered without a cap; a
caller that wrote one passes `fullReportLocation`, a Markdown noun phrase, and the sentence names
it. The phrase sits inside the one-line note, so a line break in it is refused (`RangeError`), and
it counts against `maxBytes` like the rest of the note. `aburi diff --max-bytes` writes the
uncapped document as `diff.full.md` whenever the cap changed anything, before `diff.md` so the
note never points at a file that failed to land, and its note reads
``The full report, the same diff without a size cap, is `diff.full.md` beside `diff.md`.``

On the one path that comes back over budget — every section dropped and the remainder still too
large — the note says that instead, because a line promising a budget the bytes below it miss is
worst exactly where it matters most:

```md
> ⚠ **4 sections were omitted** and this report still could not be brought within 300 bytes: …
```

A diff with no sections at all still says it missed its budget: `> ⚠ This report could not be
brought within 100 bytes.`

`aburi diff` also warns on stderr when it writes such a file, so a caller who asked for a number
and got a bigger one hears it from the tool as well as from the document.

Sections are named in document order rather than in the order they gave way: the reader is
looking for a heading that is not there, or reading one that is short, and that is the order they
looked in.

The budget is measured on the whole document in UTF-8 bytes, note included — naming one more
section makes the note longer, so a budget checked against a note that does not yet say what it
will say is missed by exactly the length of the last name.

`aburi diff --max-bytes <n>` is the CLI spelling ([`cli-spec.md`](./cli-spec.md) §6.2). The GitHub
Action passes 65507 by default: the 65536-byte limit less the 29-byte marker line the upsert
prepends ([`github-action.md`](./github-action.md) §5.2).

### 6.5 Status filter (`statuses`)

`projectDiff(diff, { statuses })` lists only the Symbol changes whose `status` is one of
`statuses`, a non-empty list of the seven ([`diff-algorithm.md`](./diff-algorithm.md) §3.5 and §4). An empty
list, or a value that is no status, is refused (`RangeError`): a report filtered to nothing would
read as a diff that found nothing. Absent, every change is listed.

- **The sections of Symbol changes** — API changes through Rename-only changes, Test code and
  Generated files —
  are built from the kept changes alone, so a section none of them reaches is left out as an
  empty section always is.
- **The Slice View** keeps a Slice when one of its members is a kept change outside test code and generated files,
  and draws it whole: a Slice is the feature a change cuts through, and its other members are
  how the kept one is reached. It is the rule test code already follows (§6.1), applied to the
  filter as well. A Slice naming a member no change holds is refused as it is without a filter
  (`ProjectionInvariantError`), rather than read as one whose members were all left out.
- **Package exports, Module directives, Component changes, Not compared and Partly read** are not Symbol changes, and are listed in full.
- **Calls left unclassified** leaves out a call whose Symbol's change is left out.
- **Dependency changes** leaves out the edges a left-out change makes. A Symbol-level edge comes or
  goes as its caller's change does, so with `--filter removed` the added edges of an added module
  are as much of what the reader asked not to see as the module is. An added edge goes with the
  change that holds its `from` in the head, and a removed one with the change that holds it in the
  base: one id can name a Symbol the base lost and another the head gained. An edge of the Unknown
  group (§6.2) goes the same way, with the change that holds its `from` in the revision that read
  it: a file the head skipped would otherwise put every edge it held in a report that leaves its
  Symbols out. What stays is each edge
  a kept change or an unchanged Symbol makes, and every Component-level one. An edge from a kept
  test or generated caller goes with its caller, as §6.1 has it. The note counts the edges that
  leave this way.
- **The Summary line** counts every change, and so do its `· N in test code` and `· M in generated
  files`: it is the diff's account, and the filter is the reader's view of it.

When the filter leaves a change out, a note under the Summary says what is listed and how much is
not, after the threshold's note (§6.1) and ahead of the size cap's note when there is one:

```md
> ℹ **Only `added` and `removed` changes are listed.** 12 other Symbol changes are left out of this report; the Summary counts them.
```

Where those changes make edges, the note counts them too: ``12 other Symbol changes and 5 dependency
changes they make are left out of this report; the Summary counts the Symbol changes.``

When it also took out edges from test code or generated files, the note counts them beside the
Symbol changes, which are what the Summary counts, and says where they came from — `from test code`, `from generated
files`, or `from test code and generated files`:

```md
> ℹ **Only `removed` changes are listed.** 3 other Symbol changes and 1 dependency change from test code are left out of this report; the Summary counts the Symbol changes.
```

A filter that leaves nothing out writes no note. The note counts against `maxBytes` (§6.4), which
caps the filtered document.

### 6.6 Source links (`sourceUrl`)

`projectDiff(diff, { sourceUrl })` makes each location §3.3 describes a link. `sourceUrl` is
called with the location's revision (`base` or `head`), its file as the IR holds it and its line,
and answers the URL, or `null` to leave that one location as text:

```md
**File**: [`src/billing/invoice.ts:42`](https://github.com/acme/shop/blob/4f1c…/src/billing/invoice.ts#L42)
**File**: [`src/billing/legacy.ts:9`](https://github.com/acme/shop/blob/9a0e…/src/billing/legacy.ts#L9) (base)
**Moved**: within `src/repo.ts` from `Repo.save` ([base L12](https://github.com/acme/shop/blob/9a0e…/src/repo.ts#L12)) to `UserRepo.save` ([L30](https://github.com/acme/shop/blob/4f1c…/src/repo.ts#L30)) (`name-signature`)
```

The span stays inside the link, so a location reads the same with or without one, and `(base)`
stays outside it. Every row and cell that writes one links it: entry headings' **File** and
**Moved** lines, the Overview's File column, the Slice View's rows, the folded and names-only
rows. A diff block's `base L<n>` is not linked, since a code block holds no Markdown. A space, an
angle bracket, a parenthesis and a pipe in the URL are percent-encoded, as each would end the
link's destination or a table cell early. Absent, every location is text, as it always was:
`diff.json` holds no URL, and a report rendered without one is the report a file on disk keeps.
`aburi diff --source-url` builds one from a template ([`cli-spec.md`](./cli-spec.md) §6.9).

A link costs about 130 bytes, the URL repeating the path its text already has, so links can make a
report half as large again. Under `maxBytes` (§6.4) the links are what gives way first, before the
Overview: a link says nothing its text does not. A linked report over the budget is rendered
without any link and capped as §6.4 says, and the note opens with what went:

```md
> ⚠ **Locations are not linked** and **1 section lists names only** to keep this report within 65507 bytes. Names only: ➕ Added. The full report, the same diff without a size cap, is `diff.full.md` beside `diff.md`.
```

`> ⚠ **Locations are not linked** to keep this report within 65507 bytes.` when nothing else
went. A report `sourceUrl` gave no URL for, which reads the same without links, claims none
left out. The links go all at once rather than from the bottom up: a report whose links stop
halfway down reads as one whose lower half has nowhere to go. The full report is the linked one.

### 6.7 Annotations (`projectDiffAnnotations`)

`projectDiffAnnotations(diff, { head, emoji, commits })` writes the report's entries as a list a
code host can show beside the code they are about, one per Symbol, at the lines of its source. It
is the document `aburi diff --annotations` writes as `annotations.json`
([`cli-spec.md`](./cli-spec.md) §6.10), validated by
[`aburi.annotations.v1.json`](https://github.com/aburi-dev/Aburi/blob/main/schema/aburi.annotations.v1.json), and what the GitHub Action
posts as a check run's annotations or a review's comments
([`github-action.md`](./github-action.md) §6). It writes the report's own words: the host gets no
diff to interpret.

An entry is one a reviewer is best told at the line, in the report's order:

| Section | Entries |
|---|---|
| `api` | Every entry of ⚠ API changes, at the head's lines |
| `logic` | Every entry of 🔧 Logic changes, at the head's lines |
| `types` | Every entry of 🧬 Type changes, at the head's lines |
| `added` | An added Symbol a framework calls (the handlers §6.2.2 walks up to) or that has effects, at its lines |
| `removed` | A removed Symbol that duplicates nothing, at the base's lines |

The other sections stay in the report alone. An added Symbol's code is all on the lines the pull
request adds, so what is worth a note beside it is that it is an entry point or has an effect;
a removal that duplicates a head Symbol (§6.2) moved rather than went. A move, a rename, a change of other code or of confidence, an unknown Symbol and a dropped one say nothing at a line the reviewer would
not see there already, and an internal API change concerns the module it was made in alone. Test code and generated files are left out, as the report folds them away
(§6.1). `statuses` and `maxBytes` do not apply: like `diff.json`, the list holds every entry, and a
host that shows a few at a time decides which.

Each entry carries:

| Field | Holds |
|---|---|
| `section`, `heading` | The section, and its heading as the report writes it, emoji included unless `emoji: false` |
| `side`, `symbol` | `base` for a removal and `head` otherwise, and the Symbol's id on that side: a moved pair's head id |
| `title` | `<name> (<kind>)` |
| `summary` | What changed, in the words a diff block notes a changed callee with (`API and logic changed`, `new function with db.write`): the report writes no such line for the entry itself |
| `lines` | The entry's diff block's lines (§6.2.1), as the report writes them |
| `details` | The endpoints the Symbol serves, as its **Route** line names them, then the callers and entry points of §6.2.2, or what names a type, which need `head`; each a `label` and its `text` in plain text |
| `file`, `startLine`, `endLine` | The Symbol's source on its side |

`base.commit` and `head.commit` name the commit each side was read from when `commits` gives them,
which a ref diff does, so a host can tell whether the file it shows is the one these lines are in.
Two IR files name none.

## 7. `aburi explain <id>` — single Symbol

Renders L2 standalone. Printed to `stdout`, or written to the path `--output` names.

````md
# `InvoiceService.createInvoice` *(method)*

**Component**: billing
**File**: `apps/billing/src/InvoiceService.ts:42-91`
**Visibility**: public
**Language**: ts

## Boundary
`@Post("/invoices")` `@UseGuards(AuthGuard)`

## Decorators
`@Transactional()`

## Signature
`(customerId: CustomerId, items: LineItem[]): Promise<Invoice>` throws `CreditLimitExceeded` ⚡async

## Rules
- guard: `customer.creditLimit < invoice.total` (L58)
- throw: `new CreditLimitExceeded(customer.id, invoice.total)` (L60)
- return: `{ ...invoice, status: 'created' }` (L80)

## Effects
- db.write: `prisma.invoice.create` (L75) [effects-prisma]
- event.publish: `eventBus.emit` (L78) [effects-nest] ⚠ medium

## Calls
- `pricing.calculateTotal` (L70)

## Called by
- `ts:apps/billing/src/InvoiceController.ts#InvoiceController.create`

## Derived by
- `branch-condition`
- `framework:nestjs:controller`
- `throw-statement`

## Fingerprint
- api: `9ee77913af43`
- logic: `7ecf8c1cebe7`
- syntax: `a3f2e1d0c9b8`
````

The title carries the confidence badge when the Symbol's `confidence` is not `high` (§3.5), as every Symbol heading does.

A Symbol that names middleware gets a `## Middleware` section between Signature and Rules, holding the names in the order the Symbol lists them on one line, as the component page's **Middleware** line does (§5.2).

A Symbol that carries members ([`ir-schema.md`](./ir-schema.md) §5.10), as a namespace an interface is merged into does, gets a `## Members` section after Middleware and before Rules, one line per member in the order the Symbol holds them, each its `text` in code: `` - `amount?: number` ``. Its Fingerprint section ends with a fourth line, `` - shape: `51c0e7a29d14` ``.

A Symbol that serves routes ([`endpoint-matching.md`](./endpoint-matching.md) §2.2) gets a `## Routes` section after Middleware and before Members, one line per route in the order the Symbol holds them, its protocol and then its method and path in code: ``- HTTP `POST */invoices` ``, ``- tRPC `query post.byId` ``. A Symbol whose effects send requests (§3.2 there) gets a `## Requests` section after Effects, one line per request by line, the same way and then its line, and where the scan matched it, an arrow and the ids of what serves it: ``- HTTP `POST /api/invoices` (L12) → `ts:apps/api/src/invoices.ts#create` ``. A request with no arrow is one nothing the scan read serves. `## Requested by` follows `## Called by` and lists the Symbols with an `http` edge to this one, by id.

A Symbol that makes a call an effect plugin declined to classify ([`effect-plugin.md`](./effect-plugin.md) §4.5) gets a `## Declined effects` section between Effects and Calls. It has one line for each `stats.declinedCalls` entry that names the Symbol, ordered by line, then target, then plugin: `` - `t.procedure.query` (L12) [effects-trpc]: `effects-plugin:trpc:procedure-query` ``. The call is also listed under Calls, because a declined call is still a call. The section is the Symbol's view of the IR's record, so `aburi explain --no-rescan` shows it as well.

`## Boundary` holds the boundary decorators and `## Decorators` the others. `## Called by` lists the Symbols with a `call` edge to this one, by id. With `--debug-resolution`, a `## Call resolution` table follows Calls ([`cli-spec.md`](./cli-spec.md) §7). `## Derived by` lists the ids in code-unit order. A section with nothing to show is left out, except Fingerprint, and `## Call resolution`, which says `_(no call sites)_` for a Symbol without calls.

The default output of `aburi explain` is stdout; `--output <path>` writes to a file.

When a dropped symbol is explained:

```md
# `CreateInvoiceDto` *(class)* — dropped

**Component**: billing
**File**: `apps/billing/src/dto/create-invoice.dto.ts:1-8`
**Drop reason**: `pure DTO`

_(dropped symbols carry no rules / effects / calls, and zero api / logic / syntax fingerprints, by IR contract.)_

## Members
- `@IsInt() amount!: number`
- `note?: string`

## Fingerprint
- shape: `51c0e7a29d14`
```

A dropped Symbol has no detail section but these two: Members when it carries any, and Fingerprint whenever its language plugin recorded a shape fingerprint. An empty interface has the Fingerprint alone, since a member added to it later moves that value. One its plugin did not describe, such as a re-export, ends at the note.

## 8. Sanitization

`sanitizeSymbolId` turns a symbol id into a file name, for a caller that writes one file per Symbol. Nothing in Aburi writes such files today (`aburi explain` prints to stdout or to `--output`, §7). It sanitizes the id as follows:
- `:` → `-`
- `/` → `-`
- `#` → `-`
- `.` → `-`
- consecutive `-` compressed to one

Example: `ts:apps/billing/src/InvoiceService.ts#InvoiceService.createInvoice`
   → `ts-apps-billing-src-InvoiceService-ts-InvoiceService-createInvoice.md`

Collision (different ids sanitize to the same file name) → an id hash is appended as a suffix:
   → `...-createInvoice-<6hex>.md`

The hash algorithm is the same as for fingerprints:
- the first 3 bytes of `SHA-256(UTF-8(original Symbol.id))` as lowercase hex (= 6 chars) form the suffix
- the same id therefore always gets the same suffix, keeping file generation deterministic

## 9. Mermaid diagrams (optional)

Emitted in the L0 `workspace.md` `## Component dependencies` section (see §4.2). Slice View has its own `## 🧵 Slice View` section within `.aburi/diff.md`; see [`slice-view.md`](./slice-view.md) §12 for the rendering conventions.

- `graph LR` (left → right) is used for Component dependencies
- every component in `ir.components` renders as a node, including isolated ones with no incident edges
- node ids are the component ids with a `c_` prefix and `-` written `_`, so no component id is read as a mermaid keyword (§4.2)
- omitted above 100 nodes measured against the union of declared components and edge endpoints (falls back to the `Fallback list:`)
- the `Fallback list:` follows every mermaid block and every omission note, with one bullet per Component edge or `_No Component edges recorded._`, so reviewers still see the dependency inventory, empty or not, whenever GitHub's mermaid fails to render

`output.mermaid: false` in the config turns the graph off: the section is the list alone (§4.2).

## 10. Localization

All Markdown projection output is **English, with fixed wording**.

- There is currently no i18n mechanism; every heading, label, and message is a fixed English string.
- Section headings and labels are stable identifiers: CI pipelines and reviewers can rely on their exact text (e.g. matching `## Dropped` or the diff section titles).
- Fixed wording also keeps the projection deterministic and portable across environments and teams.

## 11. Verifiable properties

| ID | Input | Expected |
|---|---|---|
| MP1 | Projecting the same IR twice | Completely identical Markdown |
| MP2 | Reordering the IR, then projecting | Identical Markdown (due to the ordering conventions) |
| MP3 | Symbol with empty `effects[]` | No Effects section is emitted |
| MP4 | Dropped symbols present in the workspace | Dropped section shown folded |
| MP4a | A Symbol performing `network.http` at two calls, and two Symbols it is propagated to | One `network.http` row in `workspace.md`, count `1`, naming the first Symbol's Component alone |
| MP4b | workspace of two files read in part, with one error and with four; of none | `## Files read in part` naming each with its count and the first error's line; no section |
| MP4c | diff whose `partlyRead` names a file the head read in part, one the base did, one both did, one the base skipped and a renamed one, with and without a `sourceUrl`; an empty list; a diff without the key | `## 🧩 Partly read` after Not compared, each side's errors at its own line, a base line as `base L<n>`, the reason a side skipped the file, a renamed file by both its paths, and each line linked to the file as its revision names it; no section |
| MP5 | Effect with confidence=medium | Gets the `⚠ medium` badge |
| MP6 | Effect with confidence=high | No badge |
| MP6a | Symbol with confidence=medium or low, on the component page, in a `diff.md` entry or its names-only row, and in `explain` (kept or dropped) | Every heading and names-only row naming it carries the badge after the kind |
| MP6b | Symbol with confidence=high | No badge on any heading or names-only row |
| MP7 | mermaid nodes > 100 | Falls back to the `Fallback list:` |
| MP7a | Component whose id mermaid's flowchart grammar reads as a keyword (`graph`, `flowchart`, `subgraph`, `end`, `style`, `class`, `interpolate`, `click`, `call`, `href`), with no edge and at either end of an edge | Its node declaration and every edge naming it write `c_<id>`, `-` written `_`, as for every other component |
| MP7b | Components with no Component edge, with the diagram drawn and with it omitted past 100 nodes | The diagram or its omission note is followed by `Fallback list:` and `_No Component edges recorded._` |
| MP8 | `aburi explain <dropped-symbol>`: one no plugin described, one described without members (an empty interface), and one with them | Drop reason shown and no detail sections; a `## Fingerprint` section holding the `shape` hash alone; and that section after a `## Members` one listing each member's text |
| MP8a | `aburi explain` of a kept namespace an interface is merged into | a `## Members` section between Signature and Rules, and a fourth Fingerprint line, `shape` |
| MP9 | Symbol id containing slashes/colons | Written under a sanitized file name |
| MP10 | diff of six Symbols with `delta.syntaxChanged` alone: one that lost a call, one that gained one, one whose call resolves elsewhere, one whose `changedSource` holds a line of each side, one whose holds no line and `membersOnly`, and one it answers `null` for | `## 📝 Other code changes` under its lead-in: the first three as open entries with who reaches them; under `<summary>3 symbols that make the same calls</summary>`, the fourth's entry with its `- source` and `+ source` lines, then the last two's names-only rows, the first of them ending `(only members listed on their own changed)`. Three rows of the Overview, marked 📝, for the first three |
| MP10c | changes whose logic one rename accounts for: beside it a call lost, a call gained, a call resolved elsewhere, no call changed and a `source` line left, no call changed and none left, and no call changed with no `changedSource` | The first four under `## 📝 Other code changes`, the first three open, ``**Logic changed only by renames**: …`` above each block and `other code changed; logic only by renames` wherever the change is summed up in words; the last two under `## 🏷 Rename-only changes`, `renames only` |
| MP10d | an entry whose `changedSource` holds 40 base lines and 3 head ones, 1 and 40, 40 and 40, or 7 and 6; one line of 500 characters; two of 500 that differ in their first 100, or only past their 300th; one whose rule line explains the syntax flag; an API change whose lines do not | 9 and 3 `source` lines, then `  and 31 more changed lines`; 1 and 11, then 29; 6 and 6, then 68; 6 and 6, then `  and 1 more changed line`; the line's first 200 characters and `...`; the first 200 of each; 200 of each from 60 characters ahead of the difference, `...` at either end; no `source` line; the `source` lines in place of the syntax note, in its annotation too |
| MP10e | a class that gained a `@Post()` method the diff lists as added, its `delta.calls.added` holding `Post`, `changedSource` answering `membersOnly`; the same with a call the class makes itself | The class in the fold's names-only rows, `(only members listed on their own changed)`, and in no row of the Overview; an open entry with its own call alone |
| MP10f | ten Symbols that lost a call and thirty with `source` lines, projected with a budget that holds the ten entries and the thirty names, then with one that holds the forty names alone | The ten entries whole, the fold's summary over names only, and the note `**1 section lists names only in the fold**`; then the ten rows above the fold, each ending ``· no longer calls `…` ``, and `**1 section lists names only**` |
| MP10a | diff where `delta.confidenceChanged` is true and neither `apiChanged` nor `logicChanged` is | Classified into the Confidence changes section, its block holding `- confidence <base>` and `+ confidence <head>` |
| MP10b | diff with logic and syntax changes whose `delta.logicRenames` name a field, a Symbol and a parameter; one also flagged on the API axis, one also on confidence, one also on members, and one whose `logicRenames` is empty | the first in the Rename-only section (folded), one row with its renames, `field` and `parameter` named; the API one under API changes, the confidence one under Confidence changes, the members one under Type changes, the last under Logic changes. A moved pair of the first kind is a 🔀 row of the Overview, and a Slice member of it reads `renames only` |
| MP10g | diff whose only change is a Component's `delta.publicNames`: a name lost, one gained, one led to another Symbol, one lost from a module compared with the base's at another path; one with `newSymbols`; one with `unread`; a `maxBytes` one byte short | `## 📤 Package exports` alone, a heading and a block for each module; the last two on a line each and in no count; the Summary and the stdout line ending `· 4 package exports changed`; a names-only row for each of the four |
| MP10h | diff whose only change is `moduleDirectives`: one module that lost `"use client"`, one renamed that swapped it for another; none; a diff without the key; twenty swapped modules under a `maxBytes` one byte short | `## 🧭 Module directives` alone, a line for each directive beside the file that held it; the Summary and the stdout line ending `· 2 modules' directives changed`, `· 1 module's directives changed` for one; no section and no count for the next two; a names-only row for each module |
| MP11 | diff containing a moved+changed symbol | Moved + Changed section (not folded) |
| MP11a | diff containing a moved or moved+changed Symbol whose base and head files are the same | Every place the move is written (the Moved + Changed entry and its names-only row, the folded Moved list, a Slice member's row) names the file once with the base and head names and lines, never the path twice. A move between files still writes both paths |
| MP11b | diff containing a moved or moved+changed Symbol whose name changed, within one file or between files | Every place the move is written carries the base name: a move between files writes each path with its name, every delta block of the pair opens with `- name <base>` and `+ name <head>`, and every names-only row of the pair carries the Moved + Changed row's ``(from …)``, in API changes, Logic changes, Type changes and Confidence changes as in Moved + Changed, so a size cap that omits Moved + Changed still names the base. A change of the last segment explains the API flag, so no note follows; a new owner alone (`Repo.save` to `UserRepo.save`) does not explain it |
| MP11b1 | diff entry flagged on every axis with no line; and entries each carrying one kind of line — a name whose last segment changed, one whose owner alone did, a kind, an extKind, a return type, a thrown type, an input, `async`, a generator, a type parameter, a decorator, an export name, a middleware, a rule, an effect detected in the body, one propagated from a callee, one propagated to a target the body's effects already name, an effect's confidence, an effect's id, the order of the body's effects, a call, what a call resolves to, a component, a visibility, a confidence — under one fingerprint flag at a time; and a renamed entry whose `kind` went from `function` to `class` and whose `extKind` went from `framework:react:component` to none, beside a return type | The first gets one note line per axis in the order API, logic, syntax. Each of the others writes its line, and the note for its flag unless the line explains that flag: API by the name whose last segment changed, kind, extKind, return type, thrown type, input, `async`, generator, type parameter, decorator, export and visibility lines; logic by the middleware, rule, body effect, propagated effect and effect order lines; syntax by the kind, input, middleware, rule, body effect, effect order and call lines; no flag by the others. The last writes `- kind function`, `+ kind class` and `- extKind framework:react:component` after the name lines and before `- returns …` |
| MP11c | diff with several Symbols moved between the same two files under their own names, beside a rename and a move to a third file | The folded Moved list writes the first group on one row, `` `A`, `B`: from `<old>` to `<new>` ``, and the other two on a row each; its summary reads `4 moved (no semantic change)`, and one entry `1 moved (no semantic change)` |
| MP11d | diff with a changed Component differing only in `owners`, a field the projection does not know; and one whose two sides differ in no field, or only in a list absent on one side and empty on the other | `` - `billing`: owners ``, with neither value; `` - `billing` `` |
| MP11e | diff with moved Symbols from one Component into another, out of no Component, and within one; the first alone | The first two above the fold, each under its two Components, `no Component` for the side in none, and the last in the fold, whose summary counts it alone; no `<details>` |
| MP12 | 0 components (empty IR) | workspace.md is emitted, but the Components table is empty |
| MP13 | diff projected with `maxBytes` | Result is at most that many UTF-8 bytes, except where the title, the Summary line, the notes under it (the configs', the threshold's and the filter's) and the cap's note alone exceed the budget — which is not achievable, and says so in the note instead. The Overview is omitted whenever the whole document does not fit without links, before any other section shrinks; any other section is omitted only when it cannot fit, in either form, beside every more important section that stayed, and no such omitted section would fit back into the result, not even with the lists below it made names-only where names-only would then be smaller; among the sections with a names-only form, leaving aside the omitted ones, the full ones come first and every one after the first short or cut-short one is short, cut short, or full where names-only would be no smaller. A note names the short ones, the ones cut short and the omitted ones apart |
| MP13a | diff of a large refactor (+142 · −302 · ~326 · 25 moved · 44 moved+changed) projected with `maxBytes: 65507` | Fits, and every removed Symbol is named with its `file:line` |
| MP13b | diff with one thin removed Symbol and eight rename-only changes, a component added, projected with a budget that holds Removed whole but not as names | `➖ Removed` is kept whole rather than omitted, since its names-only form costs more in the note than it saves; with a budget that also holds Component changes, both are kept |
| MP13c | diff with twelve API changes and one thin removed Symbol, projected with a budget that holds API changes only as names | `➖ Removed` is kept whole below the names-only API changes wherever that fits: not named only in a larger document, and not omitted |
| MP13d | diff of 1,200 removed functions projected with `maxBytes: 65507`; a diff of 600 added Symbols beside six thin sections, projected with 2000 | `➖ Removed` is cut short: the first of its rows in its order, as many as fit, under ``_Names and locations of the first <k> of 1200 entries: the rest did not fit within the size cap._``, then ``- … and <1200 − k> more``, and the note says it was cut short. `➕ Added` is cut short in the room the six leave, each of which keeps its form. A list of which not one row fits stays omitted, and a list below a cut one is cut in the room that one leaves. Two API changes, 400 removed Symbols and 20 Confidence changes with long bodies, projected with 12000: `➖ Removed` is cut short and `🎚 Confidence changes`, full under the passes, lists names only, so Removed names more than it would beside the full list; the note reads ``**1 section lists names only** and **1 section was cut short**``, then ``Names only: 🎚 Confidence changes. Cut short: ➖ Removed.`` |
| MP14 | Symbol block with Rules, Effects, Calls and a fingerprint, the last rule inline or fenced, alone and on a component page | Rendered, the Rules list holds the rule as its one item and `**Effects**:` is the paragraph after it, not part of the item, after an inline or a fenced last rule, in each; a blank line before `**Calls**:` and the `<sub>` line; no blank line before a list or after the last section, and never two in a row |
| MP15 | A signature with an optional input and a rest input; a diff entry whose `signature.inputs.added` holds a rest input | `(a?: string, ...ids: string[])` in the signature line, and `+ param      ...ids: string[]` in the diff block (§5.5). An input with an empty `type` prints as its name alone |
| MP16 | A value holding `_x_`, `*x*`, `<T>`, a backtick, `~~s~~` and a newline followed by `## `, as a thrown type, as a propagated effect's direct source (Symbol block, Boundary effect surface, a line of a diff block), as a Component `name`, as a component-level Dependency endpoint (component page, `workspace.md` list), as the generator's `name` or `version` or the `generatedAt` of the `workspace.md` header, as either ref of the `diff.md` title, and as a `dropReason` (component page, Dropped changes, `explain`) | Rendered as CommonMark, each shows the value as written, its newline as a space: no emphasis, no HTML and no block of its own (§3.4.2) |
| MP16a | A `diff.md` title whose ref is a commit SHA of 40 or of 7 lowercase hex digits, and one whose ref is six hex digits, uppercase hex or a branch name | The SHA bare, which GitHub links; every other ref in a span (§6.1) |
| MP16b | A Component `name` holding `\n`, `\r\n` or a lone `\r`, then a fence line, then `# Injected` | One mermaid node line, each line ending written as `<br/>`: the fence stays open and no heading is written (§4.2) |
| MP16c | A component-level Dependency endpoint holding a newline, a fence line and `# Injected`, a space, an uppercase letter or `_`, beside an edge between two Components; the same with no Component declared; the same beside 100 Components | The edge is not drawn and is in the text list, its endpoint in a span; the other edge is drawn; the list alone, with no mermaid block and no `Fallback list:`; the graph still drawn, the endpoint counted as no node (§4.2) |
| MP17 | diff entry whose delta lists a loop, an effect, a call or a decorator, in any bucket | The loop line carries its header and its kind, `loop <condition> (<loopKind>)  L<line>`, and the effect line its `[plugin]` and, at medium or low confidence, its badge, as on the component page, and after its target the endpoint its request asks for, `→ HTTP POST /api/invoices/*`, which the component page does not write, and its clauses, which it does. A resolved call's line says what the diff did to its callee; the unresolved calls of a bucket share one `calls` line marked `# unresolved`; a call whose resolution changed says what it resolves to on each side; a decorator line prints its `raw`, arguments included, in every bucket |
| MP17a | `modified` rule, effect, call, decorator or input, `modifiedFrom` holding the base element it was paired with; two guards edited at once | The base element is a `-` line above the head's `+` line: `- loop const x of xs (for)  base L3` / `+ loop xs.length > 0 (while)  L3`, or `- loop (while)` for a base loop with no header; an effect's other plugin, origin or confidence on its base line; `- call x  # resolves to <name>` / `+ call x  # unresolved`; `- decorator @nest.Post()`; `- param limit: number`. Each guard's new condition stands below its own old one |
| MP17a1 | diff entry whose `signature.inputs` adds or removes an input in front of another; one put last; one that took another's place; one that moved past another; a diff that pairs inputs by position, each after the insertion removed and added; one of two added inputs that read alike put first and one last; one in front of a `keywordOnly` input | `+ param      tenant: string  # before id`, and `- param …  # before limit`; no comment; none on either line; `# before` the one it passed on its base line; no comment; `# before` on the first alone; no comment |
| MP17a2 | `modified` effect whose clauses went from `data.name, where.id, where.userId` to `data.name, where.id`, from `where, where` to `where`, from `where` to none, and stayed as its confidence fell; an effect of fourteen clauses on a component page | `(…, where.userId)` above `(…)`; `(…, where)` above `(…)`; `(where)` above no parentheses; neither line writes them; twelve and `and 2 more` |
| MP17a3 | rule carrying `given` on a component page; `modified` rule whose `given` alone went from `["canEdit = a \|\| b"]` to `["canEdit = a && b"]` in a diff entry | one `` - given `canEdit = …` `` line under the rule's row for each entry; `- guard !canEdit given canEdit = a \|\| b  base L<n>` above `+ guard !canEdit given canEdit = a && b  L<n>` |
| MP17a3 | diff whose `declinedCalls.added` holds two calls, whose `removed` holds one, with no such key, and with an added call a test file's Symbol makes | `## 🕳 Calls left unclassified` after Removed, a line each by file and line, linked to the call's own line under `sourceUrl`; no section for the last three |
| MP17b | `modified` element of a diff with no `modifiedFrom`; one whose base element cannot be read; one whose base reads exactly like it | The head line alone, ending `# changed` (a call's, `# now …`) |
| MP17c | diff entry whose delta flags `asyncChanged`, `generatorChanged`, `receiverChanged`, `typeParametersChanged`, `componentChanged` or `visibilityChanged` | A line for each side that has a value, base first: `+ async`, `- receiver &self` / `+ receiver &mut self` before the `param` lines, `+ generics <T>`, `- component billing`, `- visibility internal` / `+ visibility public` |
| MP17c1 | diff entry whose `delta.signature.overloads` lists a retyped overload, and one whose overloads changed places | `- overload (id: number): void` / `+ overload (id: Date): void` after the `param` lines; `- overloads …  # order` / `+ overloads …  # order` holding each side's in full |
| MP17d | diff entry whose `delta.exportedAs` holds an added or a removed name | One `- export <name>` or `+ export <name>` line per name, after the decorator lines; either explains the API flag, so no note follows. A renamed pair whose `removed` is exactly the base's name and whose `added` is exactly the head's writes no export line, and keeps the note MP11b gives a new owner alone; one that also gained or lost another name writes every name, the two own names included |
| MP17e | diff with a `removed` entry whose `duplicateOf` names a head Symbol, and `summary.removedDuplicates` 1 | The entry carries ``**Duplicate of**: `<id>`, which holds the same body`` under its **File** line, and its names-only row ends `` (duplicate of `<id>`) ``; the Summary line reads `-1 removed (1 duplicate)`, `(2 duplicates)` for two, and the glyph line `-1`. A `duplicateOf` of `null`, an absent one, and a `removedDuplicates` of 0 or absent add nothing |
| MP17f | diff with a `moved` or `moved+changed` entry carrying `throughMembers` | The route ends ``(`name-signature` through <N> members)``, `1 member` for one, on the **Moved** line and in the folded Moved list, where the owner has a row apart from the members that moved along its route; an entry without the field ends ``(`<rationale>`)`` |
| MP17g | diff with an added, a removed, a changed and an unknown Symbol serving one route; with an added one serving three and one serving five; with one serving none | ``**Route**: HTTP `DELETE */users/{id}` `` under each entry's **File** or **Why** line; ``**Routes**:`` with the three, and with the first three `and 2 more`; no such line |
| MP17h | diff with a pair one of whose two routes changed its parameter's name; with one whose head serves none, and one whose base records none; with one carrying `throughRoutes` | `- route` and `+ route` for the changed one alone, after the extKind lines; a `- route` for each of the base's, and no route line; the route of the move ends ``(`name-signature` through <N> routes)``, `1 route` for one |
| MP17i | diff with a `moved+changed` pair whose `delta.routesChanged` alone is true, its head Symbol `internal`; projected with and without the head IR | An entry under `## ⚠ API changes`, and under no Internal API changes, with a `- route` and a `+ route` line and no note, and its row under 🔀 Moved + Changed ending `· ⚠ API changes`; a callee so changed reads `route changed` on its call line |
| MP17j | calls to a target that repeats a segment 21 times in a run, to one that repeats it twice, and to one of 190 characters ending `.build` | `option×21` in place of the run; the second as written; its first 115 characters and then `...build`, on a delta block, a Slice marker and a component page alike; the whole target in `aburi explain` |
| MP16d | A diff whose `base` is `{ ref: <40 hex digits>, mergeBaseOf: "main" }` | The title reads `` merge base of `main` (<first 7 digits>)..<head> ``, as the graph view's does (§6.1) |
| MP18 | diff whose `dependencies.added` holds call edges between Symbols of one file, from two callers, one of them with two callees; edges from that file to another under two `via`s; one into it from a file that sorts first; and one from a Component to a Symbol | Each Symbol-level group under `<details>` with `<summary>N edges</summary>`, one group per file pair and `via`: the earlier file's row first, then ``within `<file>`:`` with ``  - `a` calls `b`, `c` `` and ``  - `d` calls `b` `` nested under it, then that file's rows to the other, one per `via`, a single caller on the row itself, ``from `<file>` into `<other>`: `a` extends `e` ``; the Component edge last, `` `billing` imports `b` in `<file>` ``; no Symbol id and no arrow appears. The Test code fold writes its edges in the same rows under a count of edges |
| MP18a | diff with an Added Symbol calling `helper` and importing it, a Removed one calling `helper`, an API change whose delta adds a call to `tax`, a logic change whose delta adds a call to `notify` and removes one to `charge`, a Moved + Changed pair under two ids whose delta adds a call to `track` and removes one to `post`, a Confidence change whose call to `rate` now resolves, and the call edges each makes; one with a single such edge; an API change whose call now resolves to a Symbol of another name; the same where it now resolves to another `price` of one name, and where two base calls of one target resolved apart; and one call edge each from a caller the diff does not list, a Rename-only change whose rename made that call, an Added Symbol under `statuses: ["removed"]`, and a logic change whose delta adds another call | `## 🔗 Dependency changes` opens with ``_8 call edges are left out: each caller's entry writes the call. `diff.json` holds every edge._`` and lists the import alone; ``_1 call edge is left out: …_``; the section is not rendered, both of the call's edges written by its entry; it lists both edges, as with no entry; each of the last four edges is listed, with no note. Projected with a size cap that leaves out the Overview alone, the note reads as it does uncapped; with one that also cuts a caller's section to names only, ``_N call edges are left out: each caller's entry writes the call, in the full report if the size cap shortened its section here. `diff.json` holds every edge._`` |
| MP28 | diff with a changed Symbol whose delta adds `helper`, a function the diff added, `audit`, whose logic it changed, `log` on two lines and `Map`, all but the first two unresolved, and removes `legacy`; an added and a removed Symbol calling `find` on two lines | `- calls legacy  # unresolved`, `+ call helper  # new function`, `+ call audit  # logic and syntax changed`, `+ calls log ×2, Map  # unresolved`, with no line number; the added and removed entries' blocks end `+ calls find ×2  # unresolved` and `- calls find ×2  # unresolved`. Two `save` calls, one resolved to a changed Symbol and one not, give `+ call save  # <its change>` and `+ calls save  # unresolved`; a `get` resolving to two Symbols gets a `call` line for each. An unknown Symbol's entry keeps a `**Calls**:` line, each target once, and the component page lists each target with its lines |
| MP29 | diff entry of a changed Symbol, with the head's call graph: two callers in two files, one in a test file, one walk up to a handler (a method with a boundary decorator) and one to a `public` Symbol nothing calls; the same with one caller changed; a handler with no caller; five entry points; no call graph; an added and a removed Symbol | `**Callers**: 2 in 2 files · 1 in tests` and `**Entry points**: <handler>, <public>` under the **File** line; `· 1 changed here` before the tests; `**Callers**: none resolved` and `**Entry points**: itself` for the handler; no Entry points line for a `public` Symbol no resolved call reaches; three named `and 2 more`; neither line without the graph, nor on the added or removed entry |
| MP29a | callers and entry points over small head graphs: two callers in one file; a recursive Symbol; two internal Symbols calling each other under a boundary; a boundary with a `public` caller; an internal Symbol nothing calls; a deep handler and a shallow `public` root fed in reverse order; each changed: a Next.js route, page and server action, an Express route and middleware registration, a NestJS route, a tRPC procedure, a Nitro server route and server middleware, a `@Cron` method, a React hook and component, a tRPC base procedure, an Express router, a NestJS provider class with a boundary decorator, a SvelteKit page option and a Framework hint's extKind; a hook, a base procedure and a service method between the target and a component, a procedure and a NestJS route; a Moved + Changed pair | `2 in 1 file`; the self-call is no caller and not `changed here`; the handler alone; the walk stops at the handler; no entry for the internal Symbol; handlers first, then by id; the first ten read `itself` and the rest do not; a symbol of each SvelteKit extKind but `page-option` reads `itself`; a symbol of each of the fourteen React Router route module extKinds reads `itself`; the walk passes the hook, the base procedure and the method up to the component, the procedure and the route; the pair's callers are its head's |
| MP29b | how an entry point is written: two Next.js routes named `POST` in `app/api/orders/route.ts` and `app/api/users/route.ts`; the Express registrations `app.get("/a", …)` and `app.get("/b", …)`; the `GET /` of two Express routers, in two files and in one; two React Router `loader`s; one `loader` beside a `public` function; a labelled `POST` handler beside a function named `POST`; a changed function an Express route calls, scanned and diffed; a walk past 10,000 Symbols that found one entry first, and one that found none; a head with no Symbol-level `call` edge | `` `POST /api/orders`, `POST /api/users` ``; `` `GET /a`, `GET /b` ``; `` `GET /` (`orders/api.ts`), `GET /` (`users/api.ts`) `` and `` `GET /` (`api.ts:3`), `GET /` (`api.ts:9`) ``; `` `loader` (`orders.tsx`), `loader` (`users.tsx`) ``; the lone names unqualified; `` `POST /api/orders`, `POST` ``; the Overview's cell the first of each and ` +1`; `` **Entry points**: `POST /orders` `` in the entry of a report whose Slice is headed ``### `POST /orders` (2 symbols)``; ``**Entry points**: `<entry>` (the walk stopped at 10,000 Symbols)``, `**Entry points**: none found (the walk stopped at 10,000 Symbols)` and the Overview's `(partial)`; neither line on any entry and no Callers or Entry points column, as without the graph |
| MP29c | a changed constructor whose class a method and a subclass's constructor call, the method under a handler and calling the constructor itself too; the constructor calls the class | `**Callers**: 2 in 2 files`, a caller of both counted once and the constructor itself not at all; the entry points above the method and the subclass's constructor (§6.2.2) |
| MP30 | diff of three changed Symbols, one API, one logic, one confidence, beside an added one, with and without the call graph; the same with two; projected with a budget just under its size | `## 📋 Overview` first, one row per API, logic or confidence change in section order with its glyph, rule, effect and call counts, callers `N (F files)` or `—`, and its first entry point `+N` or `itself`; the added Symbol has no row; the Callers and Entry points columns are left out without the graph; no table for two; under the budget the table is left out, ahead of any other section though after the links (MP33a), and the note names it |
| MP31 | diff with a removed Symbol at `src/a.ts:9` whose head line 9 holds another, an Unknown Symbol the head skipped with a guard at line 7 and an effect at line 9, a pair moved within its file from line 12 to 30, and a changed Symbol whose loop moved from line 3 to 5 | `` `src/a.ts:9` (base) `` on the Removed entry, its names-only row and its Slice row, and on the Unknown entry, whose guard and effect read `(base L7)` and `(base L9)`; ``from `Repo.save` (base L12) to `UserRepo.save` (L30)`` in the route; `- loop … base L3` above `+ loop … L5`; no head location marked |
| MP32 | diff with a moved+changed pair whose API changed, one whose logic changed, one whose syntax alone changed and one whose confidence alone changed | The first two in full under ⚠ API changes and 🔧 Logic changes, a **Moved** line under each **File** line, and as rows ending `· ⚠ API changes` and `· 🔧 Logic changes` after 🔀 Moved + Changed's own entries; the other two in full there, the last as a row under 🎚 Confidence changes ending ``(was `high`, now `medium`) · 🔀 Moved + Changed``; no Symbol's `###` heading written twice |
| MP33 | diff projected with a `sourceUrl` answering `https://example.test/<revision>/<file>#L<line>`; with one answering `null`; a changed Symbol in `src/my file (1).ts` | Each **File** line, Overview File cell, route line and Slice row links its location in its own revision, `(base)` outside the link; with `null` the text alone; the destination reads `src/my%20file%20%281%29.ts#L1` |
| MP33a | twelve added Symbols projected with that `sourceUrl` and a `maxBytes` of the linked report's size, of one byte less, and of one byte less than the report without links; the last with a `sourceUrl` answering `null` | The linked report as it is; the report without a link, its note ``> ⚠ **Locations are not linked** to keep this report within <n> bytes. …``; the same with ``**Locations are not linked** and **1 section lists names only** … Names only: ➕ Added.``; with `null`, the report capped as if no `sourceUrl` were given, its note claiming no link |
| MP34 | diff of the edit in [`diff-algorithm.md`](./diff-algorithm.md) DF13a, projected with the head IR | One folded `## 🧬 Type changes` after `## 🔧 Logic changes`, `<summary>3 types (members added, removed or edited)</summary>`, holding `CreateInvoiceDto` with `- member     note!: string`, `Invoice` with `- member     amount: number`, `+ member     amount?: number` and `+ member     currency: string`, and `Status` with `+ member     \| "void"`; `**Named by**: 1 signature in 1 file` on the two the head's `create` names, `none found in signatures` on `Status`; no Overview row, no Slice of theirs in the Slice View, and no other section names them |
| MP34a | MP34's diff without the head IR; one with the head IR whose call graph resolves nothing; one whose head declares a second `Invoice` interface in another file | the entries without **Named by** or **Entry points**; with **Named by** alone; `Invoice`'s line ending `· 1 other type shares the name` |
| MP34b | a dropped interface that moved file with a member added, and a test file's interface with a member edited | the first written once, in Type changes with its **Moved** line, and named in Moved + Changed's rows closed by `· 🧬 Type changes`; the second listed in `## 🧪 Test code` under `**1 type change**` and in no Type changes entry |
| MP34c | MP34's diff under a `maxBytes` that holds the Logic changes but not the full Type changes | Type changes in its names-only form, `- \`Invoice\` *(interface)* — \`src/a.ts:1\``, folded as it was |
| MP34b1 | a dropped type whose decorator changed, a member named `@serde` in `delta.shape` saying so beside `delta.decorators`; the same with a member named `id` | the `member` lines alone; the decorator lines before the `member` ones |
| MP34d | a pair with `delta.shapeChanged` true and every bucket of `delta.shape` empty | its entry's block holds the one note line `members fingerprint changed; no field-level detail was recorded` |
| MP34e | a pair whose base records no members and whose head records one, and the reverse | the member's `+` line followed by `the base records no members, so each shows as added`; its `-` line followed by `the head records no members, so each shows as removed` |
| MP34f | a kept namespace whose merged interface's member was edited, with `delta.syntaxChanged` and `delta.shapeChanged` true | a Type changes entry holding the two `member` lines and no note: they explain both flags |
| MP34g | API changes of a private member, an unexported function and an unexported class, projected with the head IR; of a protected member, a public member of an unexported class, and an unexported Symbol of another language; the function's with its logic, its members or its syntax changed too; moved from another file; without the head IR | Under `## 🔩 Internal API changes`, after Type changes; under API changes; under Logic changes, Type changes and Internal API changes; written there and named in Moved + Changed; under API changes. The Overview marks them 🔩, after the logic changes, and `annotations.json` leaves them out (§6.2) |
| MP34h | API changes of an exported Symbol, of one exported in the base alone, of a member whose class was, under its name or another, of an unexported Express route, of a method that lost its boundary decorator, and of an unexported class's method in a file that exports nothing, as a CommonJS one | All under `## ⚠ API changes` (§6.2) |
| MP38 | diff whose `base.config` is `main:aburi.json` and `head.config` `aburi.json`; one with `base.config` alone; one with neither; the first projected with `statuses` that leave a change out | ``> ℹ **The two sides were scanned with different configs**: the base with `main:aburi.json`, the head with `aburi.json`. …`` directly under the Summary; the same naming the head as having no config file; no note; the configs' note, then the filter's |
| MP39 | diff with an API change, a logic change and a Type change; an added handler, an added Symbol with an effect and one with neither; a removal duplicating nothing and one duplicating a head Symbol; a change of other code, a move alone, a test file's change and a generated file's added Symbol; a moved+changed pair whose logic changed; projected for annotations with the head IR and both commits, and again without the head IR, without emoji and without commits | One annotation each for the changes, the handler, the Symbol with an effect, the first removal and the pair, in the report's order: the removal on the base side at its base lines, the pair at its head id and lines, the rest at the head's; none for the others. Each `summary` and `lines` equal the report entry's, `details` read `Callers: 1 in 1 file`, `Entry points: <name>` or `Named by: …` without Markdown; without the head IR no `details`; without emoji `heading` is the words alone; without commits neither side names one. The document validates against `aburi.annotations.v1.json` |
| MP19 | diff with an added, a removed and an unknown Symbol, each with a non-zero fingerprint | No entry carries a `<sub>` fingerprint line; the same Symbol on its component page does |
| MP20 | Symbol block whose calls are `log` (L3), `svc.save` (L5), `log` (L9) and `log` (L9) | **Calls** reads ``- `log` (L3, L9)`` then ``- `svc.save` (L5)`` |
| MP20a | Symbol block with a call of `save` (L3) and `save` passed by reference (L5, L9); a delta that adds `helper`, a function the diff added, passed by reference, and `save` both called and passed | **Calls** reads ``- `save` (L3)`` then ``- `save` passed by reference (L5, L9)``; the block reads `+ call helper  # new function, passed by reference`, `+ call save`, `+ call save  # passed by reference` |
| MP21 | diff with an added Symbol outside test code and, in it, two added, one removed, one API, one logic and one other code change, a moved + changed and a moved pair | `## ➕ Added` holds only the first; `## 🧪 Test code` is last, folded under `8 symbols in test code`, with one bold group per section in §6.1's order, each row its names-only row, the moved + changed pair under that group alone; the Summary line ends `· 8 in test code` |
| MP21h | diff with two added Symbols, one of them carrying `testCode` and no `inTestFile` | `## ➕ Added` holds the other alone, `## 🧪 Test code` the marked one, and the Summary line ends `· 1 in test code` |
| MP21a | diff whose one pair moved out of a test file, and one whose pair moved into one | The first in `## 🔀 Moved`, the second in `## 🧪 Test code`: the head decides |
| MP21b | diff with a Slice of two test Symbols, a test singleton, and a Slice from a test Symbol into code under test | No Slice View for the first two; the third drawn from the code under test, its heading ending `, 1 in test code)` and the member the test reaches followed by ``- 1 test symbol in `<file>` reaches this`` |
| MP21c | diff with one change outside test code and ten inside, projected with a budget that holds the first and the note but not the fold | The note names `🧪 Test code` as the one section omitted |
| MP21d | diff with an added test Symbol whose call edge was added, a test pair whose id changed with an edge added from its head id and one removed from its base id, and a changed production Symbol with an added edge | The fold ends with `**2 dependencies added**` and `**1 dependency removed**` after its moved group; `## 🔗 Dependency changes` lists only the production edge, and without it is not rendered |
| MP21e | diff with a change outside generated files and, in two generated files, three changes — an added Symbol with an added call edge and a pair whose base is in an authored file in one, a changed Symbol of a generated test file in the other | `## ⚙ Generated files` is last, reading ``3 Symbol changes and 1 dependency change in 2 generated files: `a.ts` (+1 ↔1), `b.test.ts` (~1)``; no other section lists the three or the edge, `## 🧪 Test code` included; the Summary line ends `· 3 in generated files`, with no `in test code`. A pair moved the other way, out of a generated file into an authored one, is in `## 🔀 Moved` |
| MP21f | diff with a Slice whose members are all in generated files, and one from a generated Symbol into authored code; a diff with one authored change, ten in test code and ten in generated files, projected with a budget that holds all but the generated files' line, and with one that holds the authored change and the note alone | No Slice View for the first Slice, the second drawn whole; the note names `⚙ Generated files` as the one section omitted, then `🧪 Test code` and `⚙ Generated files` as the two |
| MP21g | diff whose head scan skipped a generated file of three Symbols as `over-size`, beside a generated file with one removed Symbol, one changed and one dropped change | ``6 Symbol changes in 2 generated files: `a.ts` (?3 skipped at head: over-size), `b.ts` (-1 ~1 💧1)``, and no `## ❔ Unknown` |
| MP22 | Symbol block, and `aburi explain` page, of a Symbol whose `middleware` is `requireAdmin`, `validate(user)` | ``**Middleware**: `requireAdmin`, `validate(user)` `` straight after the Signature line, and a `## Middleware` section between Signature and Rules; neither for a Symbol without the key |
| MP23 | diff entry whose `delta.middleware` removed `requireAdmin`, added `rateLimit({ max: 5 })`, or reordered `requireAdmin`, `audit` into `audit`, `requireAdmin` | `- middleware requireAdmin`, `+ middleware rateLimit({ max: 5 })`, and `- middleware requireAdmin, audit  # order` / `+ middleware audit, requireAdmin  # order`, and no note; an unmoved `delta.middleware` writes no line; two names of 500 characters that differ in the last option are cut to end on it |
| MP23a | diff entry whose `delta.effectsReordered` is true, its effects swapped and `delta.effects` empty | `- effects db.write a.save, event.publish events.emit  # order` and `+ effects event.publish events.emit, db.write a.save  # order` after the effect lines and before the calls, and no note; two `fetch` requests to `/a` and `/b` that trade places write each with its endpoint, `- effects network.http fetch → HTTP POST /a, network.http fetch → HTTP POST /b  # order`, and two calls on one target told apart by their clauses each with its clauses; `false` or absent writes nothing |
| MP23b | diff entry whose `delta.rulesMoved` holds one guard, `delta.rules` empty; `[]` or absent | `- guard      user.admin  base L8  # order` and `+ guard      user.admin  L7  # order` after the rule lines and before the effects, and no note; nothing |
| MP24 | A table cell holding a pipe, a pipe behind one or two backslashes, a lone or a trailing backslash, or a line ending (LF, CR or CRLF, and behind one or two backslashes), written bare and in a code span; a cell where finding the spans is the question: an escaped backtick or backslash before a span, an unclosed run, a run that closes on another length, a lone backtick inside a double-backtick span, and text mixed with spans; the Components table with roots, and the call resolution table with targets and candidates, holding such values | Rendered, each cell reads as the same Markdown reads outside a table, and every row's cells are the ones it was written with, none spilling into the next: a code span holds the value byte for byte (§3.4.1) |
| MP25 | A code span of a value holding backticks inside or at either end, a leading or trailing space, spaces alone, or a template literal; a fenced block whose source holds a run of three or four backticks, a `~~~` line, or a fence line indented two spaces; a rule's list item fencing a run of three backticks | Rendered, the span holds the value byte for byte and the block's content is the source (§3.4) |
| MP26 | A Symbol's rules, some of them fenced, on a component page | Rendered, one list with an item per rule, each fenced payload inside its own item |
| MP26a | `aburi explain` of a Symbol with two routes, of one whose effects send a request two Symbols serve and one nothing serves, and of a Symbol two others request | `## Routes` after Middleware, a line per route; `## Requests` after Effects, by line, the served one with `→` and both ids; `## Requested by` listing the two requesters sorted |
| MP27 | diff with an added Symbol joined by a Slice to a changed one, a removed one, and in test code an added Symbol whose call edge was added and a removed one, projected with `statuses: ["added"]` | The sections list the two added Symbols alone, the test one in `## 🧪 Test code` under `1 symbol in test code` with its edge, and the Slice is drawn whole; the Summary line counts every change, `· 2 in test code` included, and the note under it reads ``> ℹ **Only `added` changes are listed.** 3 other Symbol changes are left out of this report; the Summary counts them.`` `## 🔗 Dependency changes` lists every edge not from test code that no listed entry writes: the changed Symbol's, and not the added one's |
| MP27a | the same diff projected with `statuses: ["removed"]` | The added test Symbol's edge is in neither `## 🧪 Test code` nor `## 🔗 Dependency changes`, and the note reads ``… 3 other Symbol changes and 1 dependency change they make are left out of this report; the Summary counts the Symbol changes.`` |
| MP27b | `statuses` naming every status the diff holds; `statuses` empty, or holding a value that is no status; a Slice naming a member no change holds, under a filter that lists none of its other members | The document written without `statuses`; `RangeError`; `ProjectionInvariantError`, as without a filter |
| MP27c | diff with a removed change, and an added change in a generated file whose call edge was added, projected with `statuses: ["removed"]`; the same with a test change's edge added beside it | The note reads ``… 1 other Symbol change and 1 dependency change it makes are left out of this report; the Summary counts the Symbol change.``; for the second, ``… 2 other Symbol changes and 2 dependency changes they make …`` |
| MP27d | diff with an added and a removed Symbol under one id, each making an edge, and an unchanged Symbol whose call now resolves to the added one, projected with `statuses: ["added"]` | `## 🔗 Dependency changes` lists the unchanged Symbol's edge and not the removed one's, which the note counts. |
| MP27e | diff with a removed Symbol and an added one under one id and an unknown Symbol of a file the head skipped, and an Unknown edge from each, the first absent from the head and the second from the base, projected with `statuses: ["removed"]` | The Unknown group of `## 🔗 Dependency changes` lists the removed Symbol's edge alone, and the note counts the other two |
| MP35 | diff with `matching: { nameSignatureThreshold: 0.7 }`, projected with `statuses: ["added"]`; with a threshold of 0 and of 1; with 0.7 at a `maxBytes` nothing fits | Under the Summary line, ``> ℹ **Renames were paired at a name-and-signature threshold of 0.7**, set by `diff.nameSignatureThreshold` in place of the automatic one.``, then the filter's note; a diff with no `matching` has no such line. `threshold of 0` and `threshold of 1`. Every section dropped and the note kept |
| MP36 | `projectWorkspace` with `mermaid: false`, over two components with an edge between them, over one with no Component edge, and over 100 components with an edge to an endpoint none declares | `## Component dependencies` holds the bullet list alone; `_No Component edges recorded._` alone; the bullet list alone, with no omission note. None has a Mermaid block or `Fallback list:` |
| MP37 | `projectDiff` with `emoji: false` over a diff holding every section; over three changes and a moved pair whose syntax alone changed; over moved pairs whose API and logic changed beside one whose syntax did; over a moved Symbol whose confidence alone changed; over a generated file with a removed, a changed and a dropped change; over API changes under a `maxBytes` that shortens them | Every heading without its emoji, in the same order; the Overview's first column reads `API changes`, `Logic changes`, `Moved + Changed`, `Confidence changes`; the pairs written elsewhere are named `· Logic changes`, `· API changes` and, under Confidence changes, `· Moved + Changed`; `(-1 ~1, 1 dropped change)`; the shortened section is still headed `## API changes`, and the note names it `Names only: API changes` and the dropped Overview `Omitted: Overview` |

## 12. Design decisions

### 12.1 L1 + L2 combined into one component file

See §2.1. Per-symbol files carry the major downside of file-count explosion.

### 12.2 Keeping dropped entries, folded

The fact of a drop is retained for transparency, but kept out of the reviewer's primary view. A `<details>` fold satisfies both.

### 12.3 No badge for confidence=high

Only medium/low get badges, as a notice relative to the default. The reverse would put a badge on every high-confidence entry, creating visual noise.

### 12.4 Section order fixed by importance

Creates a state where a reviewer can simply read from the top. API changes come first; the changes a rename accounts for sit folded at the bottom.

### 12.5 Text fallback accompanying mermaid

mermaid can fail to render on GitHub (large diagrams / syntax errors), so a text list follows every diagram and every note that replaces one past 100 nodes, and no information is lost. It is emitted when there is no edge as well, saying so, because a diagram that failed to render cannot say it either.

### 12.6 English section headings

Accounts for international teams and OSS usage. All projection output is fixed-wording English (§10).

### 12.7 Why fingerprints are displayed

Unnecessary during review, but valuable for debugging and for explaining "why did this appear in the diff". The `<sub>` rendering keeps the display unobtrusive.

`diff.md` leaves the line out of an Added, Removed or Unknown entry. Such an entry has one side, so
its three hashes explain nothing a reviewer could compare them with, and at some 70 bytes an entry
they were the part of a large refactor's Added list most likely to push the report over the size
cap. The component pages keep it, and the IR keeps every hash.

### 12.8 Whether to use emoji

Emoji in section headings (⚠ / 🔧 / ➕ etc.) serve visibility. Only emoji that are CommonMark-compatible and render stably on GitHub are used. `output.emoji: false` in the config writes the headings in words for a reader or a tool that wants them plain (§6.1). It is the project's setting and not a flag, since where the report is read does not change from one run to the next. The marks that carry a meaning, the ⚠ of a badge or a warning and the ℹ of a note, are kept under it: they are what says the line is a warning, which the words around them do not.

### 12.9 An entry is a diff block, with who it reaches above it

An entry used to list its changes field by field, `rules added:` then each rule, `calls removed:`
then each call with its line, with `→` between a base value and a head one. On a large pull request
that read as a list to scroll past, and the arrow meant four things at once: a change of value, a
call from one Symbol to another, a call's resolution, and, inside the signature span, a return
type. A reviewer could not tell from the row which was meant, and could not tell what a changed call
did to anything.

A `diff` block answers the first with the notation a reviewer already reads in every pull request:
`-` is the base, `+` the head, red and green on GitHub, so no arrow is needed for a change of value.
The arrow's other meanings get words — `calls`, `imports`, `resolves to`, `from … to …` for a move
— and the signature is spelled as TypeScript spells it. The block holds what Aburi extracted
and not the source, so it stays the semantic summary the source diff beside it is not: what condition,
effect or call moved, not every line around it.

An edit nothing extracted explains is the exception, and gets its lines of source (§6.2). Listed by
name alone, under a heading that called it syntax, such an edit read as a reformat, which the scan had
already told apart: a reformat moves no fingerprint, so nothing it did is in the report. What was
under that heading were the edits the IR has no field for, an authorization check whose call was
taken out among them, and the reviewer was told to skim them. The lines are few, and where they are
many the entry says how many it left out, since the source diff is where a long edit is read.

The callee's change on a call line, and the callers and entry points above the block, answer the
second: a call matters for what it reaches, and a change matters for who reaches it. The overview
puts both in one table ahead of the entries, for the reviewer deciding where to start. Both read the
head's call graph, which `diff.json` does not hold, so they are a projection of the IR beside the
diff rather than a field of the diff, and they are left out where the graph is not given.

On one of Aburi's own pull requests, of 113 changed and added Symbols, the report with the overview
and the impact lines came to 57.5 KB, against 56.8 KB for the rows it replaced: the blocks and the
grouped edges paid for the table. A report the size cap changes leaves the table out first, and
says so (§6.4), since every row of it is an entry below.

### 12.10 Dropping sections rather than truncating the string

A byte budget can be met by cutting at the last code point that fits, and for most documents that
would be the smaller change. Not for this one: its sections are `<details>` blocks and fenced code,
and a cut inside either produces Markdown that renders as one unclosed element eating everything
after it — a report that looks broken rather than shortened, and says nothing about what is
missing. Dropping whole sections costs the least important content, keeps every remaining block
well-formed, and leaves a note that names what went and how to get it back. §12.4's importance
order is what makes the choice of victim obvious: it already ranks the sections, so the cap keeps
them from the top.

Dropping a section is still the most expensive thing the cap does, because the reader is left
with a heading's name in the note and nothing else. For the sections whose entries are whole
Symbols there is a cheaper step first: the names and locations, without the entries. That keeps
the one thing a reviewer cannot recover from the Summary — *which* Symbols changed — and it is
what a failing `--fail-on removed` check needs the report to still say. So each section starts in
whichever of its forms makes the smaller document, the note counted, and only then are the lists
made full again, from the top, as far as the budget allows. The alternative ordering, keeping more
sections full and dropping the lists below them, is the one that left a 302-removal report naming
none of the 302.
