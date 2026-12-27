---
description: "How to read an aburi diff report: the summary line, its sections, one entry, a Slice, confidence and gaps."
---

# Reading the report

`aburi diff` writes `.aburi/diff.md`. This page walks you through it, from the top
line down.

## The summary line

```md
**Summary**: +5 added · -3 removed · ~12 changed · 2 moved · 1 moved+changed · ?2 unknown
```

A symbol is a function, method, or class that survived boilerplate removal.
Each one lands in a single bucket:

| Bucket | Meaning |
|---|---|
| `added` | Did not exist in the base revision. |
| `removed` | Existed in the base revision and is gone. |
| `changed` | Same symbol, different behaviour, or Aburi grew more or less sure of it. |
| `moved` | Same behaviour and same name, in a different file or under a renamed owner. A symbol renamed itself is `moved+changed` where Aburi paired its two names: a name is part of the API. |
| `moved+changed` | Both. A route handler whose move gave it another path or method counts, its code untouched: its clients have to follow. |
| `unknown` | Aburi could not read one side. See [Gaps](#gaps-in-the-report). |

A rename Aburi cannot pair is one `added` and one `removed`. That is what a new name on a
constant, or on a body that only calls something, gives unless the two names are close: nothing in
such a body tells the symbol from another. An interface or a data class renamed in
place can be `moved` alone, since Aburi fingerprints its members and not its name.

`?N unknown` shows up when that count is non-zero. When you see it, read the
added and removed counts beside it as lower bounds.

`-3 removed (2 duplicates)` says two of the three removed symbols were
duplicates: the head revision still has a symbol of the same kind with the same
body, as when two identical helpers become one. `--fail-on removed` does not
count them, and `--fail-on removed:duplicate` does. Only a body with something
to compare counts: a guard (an `if` that returns or throws), a `throw`, a
`switch`, a computed return value or an effect. A body that only calls
something, or returns a literal, a variable or a property, never counts, and
neither does a symbol a framework plugin classified, such as a route handler or
a React component, because its role is not in its body. A function deleted from
your own code is not a duplicate of a copy only test code or a generated file
keeps, since that copy does not ship: deleting `roundCents` from `src/money.ts`
while `test/money.test.ts` keeps its own copy counts as a plain removal.

## The sections

Sections appear in a fixed order, most important first. Aburi drops the empty
ones and folds Type changes, Moved, Dropped changes, Rename-only changes and Test code behind a `<details>`,
the Other code changes that make the same calls, and the symbol-to-symbol calls inside Dependency changes too.
Generated files, last, is a single line. With `output.emoji: false` in the
[config](./configuration.md#shape-the-output) the headings read in words alone,
`## API changes` and so on.

| Section | What it tells you | Your next move |
|---|---|---|
| 📋 Overview | Every API, logic or confidence change, and every other edit that changed a call, in one table, with how many symbols call it and the entry points it reaches. | Pick where to start. |
| ⚠ API changes | A surface other code can reach moved: the signature, throws or decorators of an exported symbol or a route handler, or the names a declaration is exported under, such as a new `DELETE` route handler. A route handler whose file moved to another path is here too, with the old route on a `-` line and the new one on a `+` line. | Check every caller, and every client of a route that moved. |
| 📤 Package exports | A name an entry point of a package exports went, came, or leads somewhere else: a re-export removed from `src/index.ts` while the function stays exported where it is declared. Entry points are the files `package.json#exports`, `main` or a component's `publicApi` name; a file a `null` in `exports` keeps private is none. A name that came with its new function is listed under the block and not counted. | Check what the package's users import. A lost name breaks them. |
| 🧭 Module directives | A module gained or lost a directive at its top: `"use client"`, `"use server"`, `"use cache"`. No symbol in it reads any different, but where all it exports runs, or whether it is cached, did change. | Check that what the module uses exists where it now runs: a hook or a click handler on the client, a database on the server. |
| 🔧 Logic changes | Control flow or effects changed inside a body, a query that lost a condition or reads one more column among them. | This is the review. |
| 🧬 Type changes | An interface, a type alias or a class of fields gained, lost or rewrote a member: a request body's field made optional, a union that took one more value. | Check what each signature that names the type sends or accepts. |
| 🔩 Internal API changes | The signature or decorators of a TypeScript or JavaScript symbol no other module can name, an unexported function or a private method, moved, and its logic did not. One whose logic changed too is under Logic changes. | Skim: every place that names it is in the same module. |
| 🧵 Slice View | The changed symbols that call one another, grouped into one slice per call chain. The tests that reach a slice are counted under the symbol they call (`3 test symbols in test/svc.test.ts reach this`), not drawn. | Read a feature end to end. |
| ➕ Added | New symbols, rendered in full. | Read the effects and rules. |
| ➖ Removed | Symbols that disappeared. A duplicate names the symbol that still holds its body. | Confirm you meant to delete them, and that a duplicate's callers moved to the survivor. |
| 🕳 Calls left unclassified | A new call a plugin knows as its library's whose effect the call does not say, such as a raw query built in a variable. Where the function already made such a call, each line it can be on is named. | Read the query: the report cannot say what it does. |
| ❔ Unknown | One revision never analysed the file. | Fix the scan, not the code. |
| 🚫 Not compared | Neither revision analysed the file. | A standing blind spot. |
| 🧩 Partly read | A changed file holds code the parser could not read, so a change there is in no other section. | Read that file's change in the source. |
| 🔀 Moved + Changed | Relocated and modified. A move whose API, logic or members changed is written in the section above for that change, with where it moved from, and named here. | Read it like a Logic change. |
| 🔀 Moved | Relocated, behaviour identical. A move into another component is listed outside the fold, under the component it left and the one it entered. Aburi reads no route off a page (a Next.js `page.tsx`, a SvelteKit `+page`, a React Router component), so a page that moved to another URL is here. | Check that the code belongs where it went, and the links to a page; skim the rest. |
| 🧱 Component changes | A component appeared, vanished, or changed — roots, public API, frameworks, name, languages, or description. | Architectural. Worth a look. |
| 📝 Other code changes | Edits outside the API, rules, effects and middleware, which Aburi shows without weighing: a call that came or went, an argument, the value a query compares a column to (`role: "user"` to `role: "admin"`), an operator outside a rule, an `await`, a `break` taken out of a `switch`. A symbol whose calls changed has its entry in the open; the others are folded, with the lines that differ on `source` lines. A reformat changes nothing Aburi compares, so it is not here. | Read the open entries: a check such as `requireUser()` that is no longer called lands here. Skim the fold. |
| 🔗 Dependency changes | A component that now imports another, and, folded, the calls between symbols that appeared or went, one row per pair of files. | Watch for layering violations: a file now reaching one it should not. |
| 💧 Dropped changes | Boilerplate that came or went. | Usually nothing. |
| 🎚 Confidence changes | Aburi is more or less sure of a symbol, and nothing it fingerprints changed. | Check the new badge (see [Confidence](#confidence)). |
| 🏷 Rename-only changes | Logic that changed only because something it reads was renamed: a class field, a symbol Aburi paired under its new name, or a parameter. Each row names the renames. One edited besides, a call that came or went or a line that differs in more than the name, is under Other code changes. A field counts only where its declaration was renamed too, so a method that starts reading another field is still a logic change, as is a local variable's rename. | Check the rename once, where it was made. |
| 🧪 Test code | Every change to a symbol of test code, by name, and the call edges those symbols gained or lost. A change listed here is not listed in the sections above, though a Slice counts those that reach it. The Summary line ends with how many changes there are. | Open it when the tests are the point of the change. |
| ⚙ Generated files | Changes to symbols of generated code and the call edges they gained or lost, counted in one line that names each generated file with its changes by status (`+2016 -24`). A change counted here is not listed in the sections above, though a Slice that reaches beyond generated files still draws its generated members. | Check the generator ran, and that a removal it counts is one you expected. |

A moved entry outside 🧪 Test code ends with how Aburi paired the two sides, as in
``from `src/utils/money.ts` to `src/lib/money.ts` (`git-rename`)``:

| Pairing | What it rests on | How far to trust it |
|---|---|---|
| `git-rename` | Git recorded the file as renamed, and the symbol kept its name in it. | Strong. |
| `logic-fingerprint` | A removed symbol and an added one have identical logic. Where several added ones have it, the closest name was taken. | Strong. Check the name when the body is short. |
| `logic-fingerprint+name-disambiguation` | Several removed symbols have that logic, and the names chose among them. Or the logic says nothing (a constant, a class, a body that only calls something), and the name alone paired the two. | Strong for the body in the first case. In the second the body may differ: a constant can have moved and changed its value. Check it. |
| `name-signature` | A similar name and signature; the body may differ. | A judgement. Check that it is the same symbol. |
| `dropped-weak-match` | Of the symbols nothing above paired, the only boilerplate ones of that kind with that name, or in a file of that name, on the two sides. | A judgement. Check the members when it is `moved+changed`. |

Two entries say more after `name-signature`, and neither compared a name or a signature:

- `through 2 members` is a class or another owner paired because that many of its members paired
  into one owner. It is as sure as those member entries are.
- `through 1 route` is a route paired because both sides serve that endpoint, as when
  `/users/:id` becomes `/users/:userId`.

Learn the split between **API changes** and **Logic changes** first. An API
change can break code outside the module it was made in. A logic change alters
what the code itself does. A CommonJS module marks no export Aburi reads, so
all of its signature changes are listed under API changes.

Package exports follows `export … from` and `export *` through every barrel, in
TypeScript and JavaScript. It does not read the names inside
`module.exports = { … }`, though it reads `exports.save = save`.

## The overview

When three or more symbols changed their API, logic or confidence, the report
opens with a table of them,
one row each: the section it is in, its file, how many rules, effects and
calls it gained (`+`), lost (`−`) or had edited (`~`), how many symbols call
it, and the entry points those callers lead up to.

```md
|  | Symbol | File | Rules | Effects | Calls | Callers | Entry points |
|---|---|---|---|---|---|---|---|
| ⚠ | `submitOrder` | `src/app/orders/actions.ts:18` | ~1 | +1 | +1 −1 | 2 (2 files) | `POST /api/orders` |
| 🔧 | `chargeCard` | `src/lib/payments.ts:7` | ~1 | +1 |  | 3 (2 files) | `POST /api/orders` +1 |
| 🔧 | `recordOrder` | `src/app/orders/actions.ts:40` | +2 |  | +1 | 1 (1 file) | `POST /api/orders` |
```

Read it to decide where to start: a row with many callers or an entry point
you care about is the change that reaches furthest. Added and removed symbols
are not in it, as their sections are lists already, and neither are changes to
syntax alone or to a type's members. A report cut down to fit
a pull request comment leaves the table out.

## An entry

````md
### `submitOrder` *(function)*
**File**: `src/app/orders/actions.ts:18`
**Callers**: 2 in 2 files · 1 in tests
**Entry points**: `POST /api/orders`

```diff
- returns    Promise<Order>
+ returns    Promise<OrderWithReceipt>
+ throws     PaymentDeclined
- guard      !cart.items.length  base L21
+ guard      cart.items.length === 0 || cart.locked  L21
+ effect     db.write prisma.receipt.create  L40 [effects-prisma]
- calls      legacyCharge  # unresolved
+ call       chargeCard  # logic and syntax changed
```
````

An entry is named after the symbol it is about. Two names are not written in
the source: `<default>` is a file's anonymous default export, and `<module>` is
what a file does when it is imported, the statements at its top level that
declare nothing (`await seed()`, `process.on("SIGTERM", …)`). A function or a
class such a statement assigns to a member is an entry of its own, named as the
assignment spells it: `res.json = function () {…}` is `res.json`, and
`exports.handler = async () => {…}` is `exports.handler`. A value of any other
shape is not, so in a CommonJS file `<module>` includes the functions of an
object assigned to `module.exports` and those handed to a call there
(`exports.handler = withAuth(() => {…})`).

A test, a suite or a benchmark is named by its title and the suites around it.
Each run of characters a name cannot hold becomes one `_`, and a run at either
end is dropped: `describe("parse", () => { it("reads a number", …) })` is
`describe__parse.test__reads_a_number`. A second test of the same name in one
suite ends in `__2`.

The body is a diff of what Aburi extracted, not of the source: `-` is what
the base revision had, `+` what the head has, red and green on GitHub. A rule,
effect or decorator that was edited shows its old line above its new one. A
rule that only moved, such as one guard put above another, is shown at both
places and marked `# order`. A line marked `# changed` stands alone, without the
old one: the two would read the same, or the `diff.json` was written by a
version that did not record which old element became which new one.

A condition that reads a `const` of the function, or a `let` of a Rust one, is followed by what that was
given, so an edit to a check that has a name is an edit to the rule:

```diff
- guard      !canEdit given canEdit = isOwner(user) && !order.locked  base L12
+ guard      !canEdit given canEdit = isOwner(user)  L12
```

An effect names what its call asks for in parentheses, by key and never by value: the columns a query
filters by, reads or writes, the clauses chained on it, the keywords of a raw statement, the headers of a
request. One that was edited shows what each side alone names, after a `…` for what they share, and `*`
stands for what the call does not spell, such as options held in a variable, a spread or a condition built
elsewhere:

```diff
- effect     db.write prisma.order.deleteMany (…, where.userId)  base L21 [effects-prisma]
+ effect     db.write prisma.order.deleteMany (…)  L21 [effects-prisma]
```

For Drizzle and Kysely the clause is the method, so `where` in the parentheses says the statement has a
condition and not on which column, and an edit inside one is under Other code changes.

A `param` line marked `# before customerId` is a parameter added or removed in front of that one,
which moves it and every one after it: check the callers that pass arguments by position.

Line numbers are the head's, unless they say otherwise. A `-` line's is the base
revision's, so it reads `base L21`, and a removed symbol's file reads
`` `src/lib/legacy.ts:9` (base) ``, as does that of a symbol the head could not
analyse, whose lines read `(base L9)`: open the head at that line and you would be
looking at whatever replaced it. In the GitHub Action's comment each `file:line`
is a link to that line, in the revision it names. The lines inside a diff block
are not, as a code block holds no links, and a report too large for a comment
is posted without any, which the note at its top says.

A symbol that serves an endpoint names it: ``**Route**: HTTP `DELETE */users/{id}` ``, with `*/`
for a mount prefix its file does not say. A route registered with
`router.delete("/users/:id", …)` is named `router__delete__$users$Zid__d0`, after its call
and its path, so this line is the one to read. Renaming the parameter keeps it one entry, with
`- route` and `+ route` lines; another path is another endpoint, removed and added unless the
handler's logic still pairs the two. A symbol that stopped serving one has the `- route` line alone.

A call line says what this change did to the function it calls: `# new
function`, `# logic and syntax changed`, `# removed function`. That is the call to
follow. Calls Aburi could not resolve to a symbol share one line marked
`# unresolved`, and `×2` means two calls to the same target. A function handed to
another call by its name, `save` in `xs.map(save)`, reads `# passed by reference`:
it counts as a call, as `xs.map((x) => save(x))` does, and its effects reach the
symbol that hands it over. Call lines carry no line number; the source diff beside
the report has them.

**Callers** counts the symbols whose calls Aburi resolved to this one, test
code apart, and how many of them this change edited too. Not every call is
resolved, so read it as at least that many; `none resolved` does not mean
nothing calls it. **Entry points** follows the callers up to the handler the
framework calls when a request comes in — a route handler, a page, a server
action, a tRPC procedure, a NestJS route or a decorated job — or to an exported
function no resolved call reaches, and names them: a route by its method and
path, `POST /api/orders`, a page as `page /orders/[id]`, and one Aburi knows no
such name for by its symbol. A handler reads `itself`.
Hooks, components and providers are passed through, not stopped at, but
rendering a component in JSX is not a call, so the walk from a hook ends at the
outermost exported component. Entry points that read alike, such as the `loader`
of two route modules, are each followed by their file:
`` `loader` (`orders.tsx`) ``.

A type change lists the members that changed, each as written, a field made
optional as `- member amount: number` above `+ member amount?: number`. An
interface written beside a namespace or a class of the same name is one symbol
with it, so its members are listed under that namespace or class. Nothing
calls a type, so in place of Callers its entry reads **Named by**: how many
signatures name it, as a parameter's type, a return type, a thrown type or a
type parameter, and in how many files. Aburi matches the last part of the
type's name, so two types of one name share one count, and the line then says
how many others share it; a signature that names it through an import alias is
missed, so `none found in signatures` is what Aburi found rather than proof.
Its **Entry points** are those of the symbols that name it.

For an added or removed symbol, Aburi shows the whole thing, every line
marked `+` or `-`:

````md
### `refundOrder` *(function)*
**File**: `src/app/orders/actions.ts:64`

```diff
+ signature  (orderId: OrderId): Promise<void>
+ guard      !order.canRefund  L67
+ throw      RefundNotAllowed  L68
+ effect     db.write prisma.order.update  L72 [effects-prisma]
+ call       findOrder  # new function
+ calls      audit.log ×2  # unresolved
```
````

Three field groups carry most of the meaning.

**Boundary** lists the decorators that make the symbol reachable from outside:
NestJS's `@Post()` or `@MessagePattern()`, or one a
[`frameworkHints`](./configuration.md#teach-it-your-in-house-framework) rule marks
with `boundary: true`. A framework without decorators, such as Next.js, records
its route handlers under Derived by instead, which `aburi explain` shows, and the
entry has no Boundary line.

**Rules** are the control flow Aburi kept. Guards, throws, returns, loops,
`try` blocks and `switch`es. A `- guard` line means somebody removed a condition.
In Rust a `propagate` line is a `?`, `load(…)?`, which returns early with the error. In
Go a `defer` line is a call that runs when the function returns, and a `spawn` line
one a `go` statement runs beside it.

A constant's rules are its values, and those of a validation schema (Zod, Valibot,
Yup, Joi and the like) its checks, one line a field: `value email: z.string().email()`.

**Effects** are what the symbol does to the world: `db.read`, `db.write`,
`db.transaction`, `event.publish`, `network.rpc`. A method that gained
`db.write` now writes to your database.

A route, or another symbol a framework plugin classified, also lists its
**Middleware**, the functions that run before its handler, in order: Express,
Hono, Koa and React Router middleware, Fastify hooks, the handlers SvelteKit's and Astro's
`sequence` joins, h3's `onRequest` or `middleware`, the procedures a tRPC router builds on,
gin's middleware, and axum's layers and the workspace's own extractors a handler asks for.
A route handler, page, loader or action in Next.js, React Router, SvelteKit, Astro or Nitro
lists the functions of your own it is wrapped in, `withAuth(async () => { … })`.
Removing one is a logic change that names it, and so is changing an option it is handed:

```diff
- middleware requireAdmin
- middleware rateLimit({ max: 5, windowMs: 60000 })
+ middleware rateLimit({ max: 5000, windowMs: 60000 })
```

A route that lost its authorization check reads as that, not as a reformat. `…` stands for
a function handed to one: its body is part of the route's own.

Where one symbol holds many routes, each entry starts with the route it is for:
a Fastify plugin's (`"get /users/:id" requireUser`), a gin or an axum function that
registers routes (`"get /users/{id}" requireUser`), and React Router's
`app/routes.ts`, whose entries name the modules a path goes through. So a route
that moved to another URL reads as

```diff
- middleware "route /orders/:id" order
+ middleware "route /admin/orders/:id" order
```

## A slice

The Slice View groups the changed symbols that call one another, so a feature
reads end to end. Each slice is drawn as its calls, from the symbol nothing else
in it calls, with each member on one line saying what happened to it:

```md
### `POST /api/orders` (3 symbols)

Files: `src/app/api/orders/route.ts`, `src/lib/payments.ts`

- `POST` — API and logic changed · `route.ts:18`
  - `chargeCard` — logic and syntax changed · `payments.ts:7`
  - `recordOrder` — logic and syntax changed · `route.ts:40`
```

A slice is named after the entry point it holds, the way your framework reaches
it: `POST /api/orders` for a route, `page /orders/[id]` for a page,
`mutation createOrder` for a tRPC procedure, `@OnEvent order.paid` or
`@Cron Jobs.sweep` for a NestJS handler. One that holds none is named after the
entry point above it in the call graph, `Reached from POST /api/orders`, and a
slice nothing names that way reads `From` the symbols its calls start from.
Several entry points read `2 entry points under /orders` when their paths share
a prefix, and as the first plus a count when they do not. The path is the one
the code writes, so a prefix a router is mounted under is not in it.

A member reached twice is written out once, and *(see above)* where it recurs.
A call that only the base made is still drawn, since it is what joined the
slice, and says *(call removed)*. The symbols with no resolved call to or from
another symbol in the view are folded under **Standalone changes**, one line
each.

Two slices that should be one can come apart when Aburi could not tell what a
call reaches. When an unresolved call looks like a call to a changed symbol in
another slice, the member says so, and a note under the heading counts them:

```md
- `submitOrder` — logic changed · `actions.ts:18` · ⚠ unresolved call to `getRepo.save`
```

Read the slice that holds `Repo.save` together with this one. A call is marked
only when its name matches a changed symbol in another slice, so calls into
libraries and built-ins rarely are.

## Confidence

Aburi flags anything it is less sure about. A symbol carries the badge on its
heading; an effect, at the end of its row. When the badge on a symbol moves, the
entry says so with a `- confidence` line and a `+ confidence` line; when an
effect's moves, its old line and its new one carry their badges.

| Marker | Meaning |
|---|---|
| *(no badge)* | Confident. |
| `⚠ medium` | The signal matched through an indirection, such as a decorator re-exported through a barrel Aburi could not trace, or an aliased import. |
| `⚠ low` | A weak match. Verify before you rely on it. |

## Gaps in the report

Two sections tell you what the report could not cover. Both point at the scan
rather than the code.

**❔ Unknown** means one revision analysed the file and the other did not, so a
symbol appears or disappears for reasons unrelated to your change. The entry
names the file and the cause:

```md
### `handleRequest` *(function)*
**File**: `src/app/api/legacy/route.ts:12` (base)
**Why**: the head scan skipped `src/app/api/legacy/route.ts` (parse-failed), so this Symbol may still exist
```

If git renamed the file between the two revisions, the entry reads
`this file under its head name` (or `base name`) followed by the path the
skipping scan used, because that is the file to fix.

A `parse-timeout` clears on a re-run most of the time. For the rest, fix the
file or leave it out with [`ignore`](./configuration.md#exclude-files).

**🚫 Not compared** means neither revision could read the file, so nothing in
the report says anything about it. This is often a standing property of the
repository, such as a generated bundle over the size limit or a language with no
plugin installed, and it will keep showing up until you change the cause.

**🧩 Partly read** means a file changed and the parser could not read all of it in
one revision or in both, because of a syntax error or of syntax newer than the
parser. The symbols it did read are compared as usual. A guard deleted from the
part it did not is in no section, so the entry says where to look:

```md
- `store/repo.go` — 1 parse error at base L8; 1 parse error at L8
```

A file with parse errors that your change does not touch, or only moves, is not
listed.

## The other reports

`aburi scan` writes two more documents, useful outside pull request review.

**`.aburi/workspace.md`** covers the repository at a glance: components and their
roots, the most common effects, and any files the scan could not read, or read only
in part. Hand this one to a new joiner. Its Component dependencies graph draws an arrow from one
component to another wherever a file in the first imports the second, by a
relative path or by its package name. A CommonJS `require("…")` counts as an
import.

**`.aburi/components/<id>.md`** covers one component in full. Every kept symbol,
grouped by file, with its boundaries, signature, rules, effects, and calls.

```md
#### `submitOrder` *(function)*
**Signature**: `(cart: Cart): Promise<Order>` throws `EmptyCart` ⚡async
**Rules**:
- guard: `cart.items.length === 0` (L21)
- throw: `EmptyCart` (L22)

**Effects**:
- db.write: `prisma.order.create` (L34) [effects-prisma]
```

To look at one symbol, skip the file and ask for it:

```bash
aburi explain submitOrder
```

To browse all of it, add `--graph` to `aburi scan` or `aburi diff` and open
`.aburi/graph/index.html` in a browser. It draws the components and their dependencies, lists
each component's routes with the effects they reach, walks callers and calls a level at a time,
and traces an effect from a route down to the code that performs it. After `aburi diff --graph`
every changed symbol is marked, and the slices are listed with each member's status. See
[the graph view](../reference/cli.md#the-graph-view).
