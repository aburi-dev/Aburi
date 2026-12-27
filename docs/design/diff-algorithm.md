# Diff Algorithm

Definition of the `aburi diff` algorithm, which compares two IRs (base / head) and produces a semantic diff.

References:
- [`ir-schema.md`](./ir-schema.md) §3 — Symbol ID conventions
- [`fingerprint.md`](./fingerprint.md) — the 3-axis fingerprint
- [`extension-vocab.md`](./extension-vocab.md) — vocab appearing in diff reports

---

## 1. Purpose

The core feature of Aburi's primary use case: "reviewing PRs at semantic granularity".
Instead of a line-based code diff, it reports what was added / removed / moved / changed at the Symbol level.

The reviewer's workflow becomes:
- Scrolling through huge line diffs → eliminated
- Symbols that are "move only" or edited only outside what `api` and `logic` read are collapsed → out of sight
- Focus only on places where the "public contract / business logic / side effects" changed

## 2. Inputs and outputs

### 2.1 Inputs

Two IRs (`aburi.ir.v1`):
- `baseIR`: comparison source
- `headIR`: comparison target

Both must have matching `schema` versions (a mismatch is a fatal error).

### 2.2 Input supply methods

```bash
aburi diff <base>..<head>             # specify git refs (both regenerated)
aburi diff --base ir-base.json --head ir-head.json  # supply existing IRs directly
```

For git refs, Aburi internally:
1. Checks out the base ref and runs `aburi scan` (IR generation)
2. Returns to the head ref (or uses a worktree in the first place)
3. Compares the two IRs

Using a git worktree allows generating the base IR while keeping head intact, so this is the default approach.

### 2.3 Outputs

```bash
<output-dir>/diff.json     # diff result (aburi.diff.v1.json schema)
<output-dir>/diff.md       # Markdown projection for pasting into PR comments
<output-dir>/diff.full.md  # diff.md without its size cap, only when --max-bytes shortened it
<output-dir>/annotations.json  # the report's entries at their lines, only under --annotations (aburi.annotations.v1.json schema)
```

`<output-dir>` is `--output-dir`, then `config.output.dir`, then `.aburi` — resolved against the
working directory in every case. The filenames are the contract; the rest of this document
writes them as `.aburi/diff.json` / `.aburi/diff.md`, which is the default run. `diff.full.md` exists
only beside a `diff.md` whose size cap changed it, and every other run removes it
([`cli-spec.md`](./cli-spec.md) §6.3).

A one-line summary goes to `stdout`; details are referred to the Markdown file.

## 3. Matching algorithm

Pairs up base/head Symbols.

```
input:  baseIR.symbols, headIR.symbols
output: matchedPairs[], remainingBase[], remainingHead[]
```

### 3.1 Stage 1: exact ID match

```
baseById = {s.id: s for s in baseIR.symbols}
headById = {s.id: s for s in headIR.symbols}

for id in keys(baseById) ∩ keys(headById):
  pair = (baseById[id], headById[id])
  matched.push({base: pair[0], head: pair[1], rationale: 'id-match'})
  remove from remainingBase / remainingHead
```

The most common case. Symbols with no file move and no rename are settled here.

### 3.2 Stage 2: git rename detection (only when git is available)

```
if git available and ref-based diff:
  renameMap = git diff --find-renames --name-status -z base..head   # a head checked out apart
            | git diff --find-renames --name-status -z base         # a head that is the working tree
              → {oldpath: newpath}
  
  claimants = {}
  for sym in remainingBase:
    if sym.source.file not in renameMap: continue
    expectedId = sym.id with old path replaced by renameMap[sym.source.file]
    if expectedId in remainingHead:
      claimants[expectedId].append(sym)

  for (headId, bases) in claimants:
    pair the lowest base.id with headId, rationale: 'git-rename'
    remove from remaining
```

git's rename detection returns a physical-level mapping, making it the most reliable move-detection mechanism.

The map is read between the two trees the scans read ([`cli-spec.md`](./cli-spec.md) §6.3). A
head checked out in a worktree of its own is a commit, so the map is the range's. A head that is
the working tree is compared with the base directly, which takes in what is staged and what is
not, and through a scratch index rather than the caller's: a copy of the index in the run's
temporary directory, named by `GIT_INDEX_FILE`, to which
`git add --intent-to-add --ignore-errors --no-warn-embedded-repo -- :/` adds every file git does
not track yet and does not ignore. The head scan reads those files, so a file moved with a plain
`mv` and not yet added pairs with its old path as one moved with `git mv` does, and the caller's
index, which a commit in progress may be reading, is never written. A repository with no index yet
starts the scratch one empty. A range would describe the committed head instead, and a rename not
yet committed — the one a commit hook is there to check — would be left to its name and body
(§3.3, §3.4), and to the `removed` + `added` pair where both changed.

Adding the untracked files is the step that can fall short, and it costs only those files. git
refuses a path it cannot stage — a name the platform reserves (`NUL` on Windows), one it keeps for
its own directory (`git~1`), and in some versions an untracked repository with no commit — and `--ignore-errors` keeps that refusal from leaving every other
untracked file out with it. Whatever the add says, and its failure if it fails, goes into one
warning that untracked files may be missing from rename detection, and the diff is read over the
scratch index as it stands, so a move `git mv` staged still pairs. `--no-warn-embedded-repo` keeps
out git's advice on committing an untracked repository, which says nothing about renames. Before
the add, `git rev-parse --git-path index` is asked under the same environment which index the add
would write: an embedder's `GitRunner` that does not apply `env` names the caller's, and the add is
then skipped, with that warning, rather than run against it.

`-z` is part of the contract, not a detail of the invocation. Without it git separates the
fields with a tab and renders a path outside printable ASCII the way `core.quotePath` asks —
double-quoted and octal-escaped — so `src/a b.ts` and `src/日本語.ts` reach the reader in a shape
that matches no `sym.source.file`, and the move they belong to loses the evidence this stage
exists to read. Under `-z` each field is NUL-terminated and git's path
quoting is bypassed entirely; the record length is decided by the status, since `R` (rename) and
`C` (copy) carry a second path and every other status carries one. Only `R` enters the map: a
copy's source file is still there, so it is not a move.

The reader has two obligations beyond splitting. It normalizes each path to NFC, because
`sym.source.file` is normalized (`toRelativePosix`) and the lookup here is a bare `Map.get` — a
repository holding a path decomposed would otherwise build a map that cannot match anything. And
it refuses a stream whose records it cannot delimit rather than returning the part it read: a
desynced reader produces plausible pairs, and a wrong rename settles a move between two unrelated
Symbols, which is worse for this stage than having no hint at all.

git can also succeed while declining to detect renames: over `diff.renameLimit` it exits 0, warns
on stderr, and reports every move as a delete plus an add. That degradation is invisible in the
records — they parse, the map is just empty — so the caller warns on whatever this invocation
writes to stderr. Each warning about a hint that is missing says what that costs: a moved Symbol is
paired by its name and body (§3.3, §3.4) or, when both changed, comes out `removed` + `added`. A diff that reads the working tree is the one place it leaves anything out:
there git also notes, file by file, how it would convert line endings under `core.autocrlf`
(`in the working copy of '<path>', LF will be replaced by CRLF the next time Git touches it`, or
the two-line form git printed before 2.37), which changes no record. Those notes alone are dropped,
matched as whole lines so a path cannot make one look like anything else, and that diff runs
under `LC_ALL=C` so they are recognisable in any locale. Everything else git says there still
reaches the caller.

`aburi watch --diff` compares two readings of one working tree, which git keeps no record of, so it
makes the map itself from the hash of each file's text: a path only the earlier scan read goes with
one only the later scan read that holds the same text, one of the same basename ahead of any other,
each path once and in path order. That is git's detection at 100% similarity: a file edited in the
same batch as it moved pairs with none here, and is left to the later stages. The rationale stays
`git-rename`, since a value of its own would be breaking (§10.1).

Two base files renamed onto one target predict the same head id, so the claimants are collected before one is chosen and the lowest `base.id` is the move source. §3.8 does not apply — there is no score to order by — but the reason for fixing the choice is the one it gives.

#### 3.2.1 Stage 2.5: the same endpoint

A registration is named by the method and the path it writes (`router__delete__$users$Zid__d0`, [`lang-plugin.md`](./lang-plugin.md) LP20i1), so renaming `:id` to `:userId` gives the route another id. Stage 3 paired it only while its logic stayed as it was, and stage 4 reads no registration, which has no signature (§3.4.3). So a route whose parameter was renamed and whose `requireAdmin` was dropped in one edit was a removal the author did not make and a new route that looked harmless, with the lost check listed on the removed side alone. What the two serve says they are one route:

```
file(b) = renameMap[b.source.file] ?? b.source.file      # §3.2's map
key(s, r) for http = (language, kind, file, http, r.method, r.path with each {name} read as {}
                                                            and a last {name...} as {...},
                      registrar(s) where r.path opens with */)      # ir-schema.md §5.12
key(s, r) for trpc = (language, kind, file, trpc, r.method, r.path)
                                                         # another protocol's routes have none
registrar(s) = the receiver of s's call-statement: entry (lang-plugin.md LP20i1),
               else the owner part of s's name, else its name
b ~ h  when some route of b and some route of h have one key

for b in the unpaired bases:
  if b ~ h for exactly one unpaired head h, and h ~ no other unpaired base:
    pair (b, h), rationale: 'name-signature', throughRoutes: the number of keys they share
```

**One to one, or nothing.** Two registrations of one endpoint in a file, a chain split into two statements, and two statements joined into one each leave a Symbol with two counterparts, and which of them it became is not written anywhere. Those go on to stage 3 as they were.

**Under a prefix no file says.** A path that opens with `*/` names an endpoint only up to that prefix ([`endpoint-matching.md`](./endpoint-matching.md) §4). `adminRouter.delete("/users/:id", requireAdmin, h)` and `publicRouter.delete("/users/:id", h)` in one file are both `DELETE */users/{id}`, and one deleted while the other is added is an endpoint gone and another opened, not a route that lost a check. So such a key also holds what the route is registered on: the router a statement calls, the class a method is written in, or, for an app whose own declaration chains its routes, that app. Where the whole path is said, two routers that serve it serve one endpoint, and the key holds neither.

**Which routes.** Any kept Symbol's, whichever plugin declared them: an Express or Hono registration, a `.route(path)` chain that gained or lost its last method and with it its name, a NestJS method renamed under its `@Delete(":id")`, a tRPC procedure renamed at one path. A tRPC path is compared as it is written, since a key spelled `{id}` is no parameter there, and the routes of a protocol this version does not know are passed over ([`ir-schema.md`](./ir-schema.md) §5.12). A path in which anything but a parameter's name changed, `/users/:id` that became `/v2/users/:id`, is another endpoint to whoever calls it, and stays `removed` + `added` unless a later stage pairs it on its logic. So does a registration whose path the plugin could not translate, which declares no route ([`endpoint-matching.md`](./endpoint-matching.md) §2).

**Before stage 3.** A logic fingerprint is shared by any two bodies that do the same, and two handlers of one file often do. The endpoint is a stronger claim to identity than that, and a weaker one than an id or a path git followed.

**What the entry says.** The rationale is `name-signature`, for the reason §3.4.8 gives: the method and the path are what the registration's name spells, and a value of its own would be breaking (§10.1). `throughRoutes` tells the pair from one scored on a name and a signature.

### 3.3 Stage 3: logic fingerprint match

For cases git rename could not catch, or when git is unavailable.

```
group both sides by (sym.language, sym.kind, sym.fingerprint.logic) (excluding dropped)
  → a group is {bases, heads} that can only pair with each other

for each group:
  if the group's logic names nothing:
    # a value unrelated bodies share (fingerprint.md §4.8): no evidence of identity
    drop every base and head with nameEvidence(name) <= 1      # §3.4.3, inadmissible
  if len(bases) > 1 or the group's logic names nothing:
    candidates = [(b, h, nameSimilarity(b.name, h.name))
                  for b in bases for h in heads       # read through an index, below
                  if nameSimilarity >= 0.85]
    accepted = acceptInScoreOrder(candidates)     # §3.8
    pair each, rationale: 'logic-fingerprint+name-disambiguation'
    remove them from bases and heads
  if len(bases) == 1 and heads remain and the group's logic names something:
    # identical logic is proof enough on its own; no similarity test
    pair with the head of highest nameSimilarity, ties to the lower head id
    rationale: 'logic-fingerprint'
  # what is left falls through to stage 4
```

One round of names is enough: §3.8 passes over a candidate only when one of its two Symbols is paired, so no two Symbols it leaves are near.

**The index.** A group whose logic names nothing holds every class, every constant or every call-only method of what moved, so scoring each base against each head took 8 of the 9.6 seconds of a diff over 10,000 Symbols a side whose directory was renamed with no git rename information. Two readings settle the names without it, and neither loses a pair:

- **Names of the same words** score 1, the highest there is, so §3.8 takes them first, lower ids first. Grouping both sides by their set of tokens and pairing each group off in id order gives the same pairs with nothing scored.
- **Any other pair at 0.85** shares at least ⌈0.85 × n⌉ of the tokens of each of its names, *n* being how many that name has. With both names' tokens in one order, two that agree on that many agree on one of the first n − ⌈0.85 × n⌉ + 1 of each: one token for a name of up to six, two up to thirteen. The order is the rarest first among the bases the pass above left, ties by code unit, so a base is found by the words that tell it apart (`42` of `OrderService42.handle`) and not by the ones the whole group shares, which an index on every token (§3.4.0) would walk. Only the bases a head reaches this way are scored.

Matching logic fingerprint = same meaning. This catches a good share of "file move without rename" and "file move with a minor refactor".

**Except where the logic names nothing.** A rule's `type` and `loopKind` say what shape a body has, not what it does, and a declared value, a loop's header or a branch's condition recurs across unrelated declarations ([`fingerprint.md`](./fingerprint.md) §4.8), and so does what the platform gives any body (`Date`, `fs.readFile`), so a Symbol with no other effect and no rule carrying more — a class, an enum or a constant whose only rules are its declared values, a constructor, a body that only calls something or returns a literal, a body that is one `for` loop over calls whatever its header, one `if` around a call whatever its condition, one `try`, a route whose handler is named and whose only logic is the middleware in front of it — shares its logic value with every unrelated body of that shape. Its group is keyed on its shape instead of its hash (fingerprint.md §4.8), so a constant whose value changed or an enum that gained a member as it moved still shares a group with what it was, and agreement on an axis that says nothing is no evidence that they are one Symbol, as sharing the dropped sentinel is none. Such a group therefore has no lone-candidate branch: every pair in it must reach the 0.85 name bar, and both names must say more than one word. That is the name half of what §3.4.3 skips in stage 4, for the same reason — the name is all there is to go on. The other half, `h.signature === null`, is not taken: every class carries a null signature, so it would refuse every class this group exists to pair. Without this, a deleted function paired with whatever head of its group was closest by name — an unrelated function, or, before the kind joined the key, an unrelated class added anywhere in the workspace — and `--fail-on removed` never saw the deletion.

A pair below the bar is now refused whether or not its base was the last one left in the group, where the lone branch used to take it. Which of several bases above the bar takes a shared head is still §3.8's call, so group membership still decides that much.

**What this gives up.** In such a group a move is settled by its name alone. A class that moved file without git rename information pairs when its name barely changed (similarity ≥ 0.85) and says two words or more: `InvoiceRenderer` that moved is a move, while `Invoice` that moved and `InvoiceRenderer` renamed to `InvoicePrinter` (similarity 1/3) leave this stage unpaired. An owner gets a second reading, on its members: stage 4 pairs a class whose members all paired into one class, under a name §3.4.6's gate accepts (§3.4.8). So `Invoice` that moved with a method is a move after all, and `InvoiceRenderer` → `InvoicePrinter` is added + removed whatever its methods did, because `renderer` has no partner. Nothing else takes these back. Stage 4 skips a head with a null signature (§3.4.3), and every class, interface, type alias and enum carries one, as does a `const` that does not hold a function. `DEFAULT_TIMEOUT` → `REQUEST_TIMEOUT` goes the same way as the class rename, and so does a class with no member Symbol to read, or an interface, a type alias or an enum, whose members have none. Stage 4.5 takes only dropped Symbols. A function or method has a signature and gets stage 4 under its own rules, which refuse `Cls.getUser` → `Cls.fetchUser` too (member similarity 1/3, under the 0.95 row): with a body that only calls something, that rename was one `moved+changed` through the lone branch and is added + removed now.

This stage pairs an owner and its members independently. `class Invoice { render() }` moved file leaves it with `Invoice.render` paired, since that name says two words, and `Invoice` unpaired. Stage 4 reconciles the two (§3.4.8).

The kind is part of the group key for the reason it is part of stage 4's bucket key (§3.4.0): a function and a class are never one Symbol, whatever their bodies hash to. It also stops a Symbol whose kind changes while it moves file, on any logic fingerprint, non-empty included: a method extracted into a top-level function, or an `enum` rewritten as an `as const` object in another file, is added + removed, because stage 4's bucket carries the kind as well. Within one file the id survives the kind change and stage 1 pairs the two.

The language is part of the key too, here, in stage 4's bucket and in stage 4.5's keys (§3.4.5). A class ported from TypeScript to Python is a removal and an addition however alike the two are ([`multi-language-id.md`](./multi-language-id.md) §7.1): paired on its name and shape it read as one `moved+changed`, and `--fail-on removed` passed the old API's removal.

Every Symbol stage 3 does not pair is handed to stage 4, a group that missed the bar included. What stage 4 can do with it is stage 4's rule: it skips a Symbol on either side whose name says one word or that has a null signature (§3.4.3), so for those Symbols stage 3 was the last stage to read them by name. An owner among them can still be paired on its members (§3.4.8).

Dropped symbols all share the fingerprint `"000000000000"`, so they would collide massively under the same hash. Dropped-to-dropped matching is excluded from stages 3/4 and handled by a dedicated weak matcher (§3.4.5).

### 3.4 Stage 4: name + signature similarity (last resort)

```
# Bucket pre-filter (O(N) hash bucketing) suppresses K^2
buckets = group remainingBase by (language, kind)
        → { (language, kind): [base symbols] }
        skipping any base with nameEvidence(b.name) <= 1        # §3.4.3, inadmissible
        and then any base with b.signature === null             # §3.4.3, inadmissible

candidates = []
for h in remainingHead:
  if nameEvidence(h.name) <= 1: continue                  # §3.4.3, inadmissible
  if h.signature === null: continue                       # §3.4.3, inadmissible
  bucket = buckets.get((h.language, h.kind))
  if !bucket: continue
  threshold = config.diff.nameSignatureThreshold          # §3.4.4
              ?? thresholdFor(h.name)                     # §3.4.3
  for b in bucket:
    if not ownersAreCompatible(b.name, h.name): continue  # §3.4.6, the owner gate
    score = (5 * memberSimilarity(b.name, h.name)         # §3.4.1, the last segment
           + 3 * signatureSimilarity(b.signature, h.signature)
           + 2) / 10                                      # §3.4.6, satisfied by the gate
    if score >= threshold:                                # §3.4.3, in exact fractions
      candidates.append((b, h, score))

candidates += followedByCallers(the bases and heads      # §3.4.3, each scored 1.0
                                 refused for their name,
                                 every pair of stages 1 to 3)

for (b, h, score) in acceptInScoreOrder(candidates):      # §3.8
  pair, rationale: 'name-signature'

pairOwnersThroughMembers(every pair so far)               # §3.4.8, rationale: 'name-signature'
```

#### 3.4.0 Bucket pre-filter (mandatory)

Stage 4 implemented as O(K^2) drops below practical speed at K=500 (heavy use of the Repository pattern / Zod schemas).
As a bucket pre-filter, hash-partition by `language` and `kind` and evaluate each head only within its own bucket. A Symbol with no signature never reaches a bucket (§3.4.3).

**That key alone is not a partition of anything.** A directory rename with no git rename information — the §9.4 plugin-difference and §11.5 shallow-clone situations — leaves every method of the codebase in one bucket, so "a few dozen per bucket" describes the easy case rather than the hard one. Measured at 4000 symbols in one bucket, stage 4 took 64 s against §8.3's 2 s target when that was reported. Two later changes to the per-comparison cost — a per-pass token memo, and settling candidates in one sweep rather than per head — brought it to 14 s, which is what the table below measures against.

So within a bucket the bases are indexed by the tokens of their **member** names, and a head is offered only the bases sharing one:

```
for each base in the bucket:
  for each token of tokenize(lastSegment(base.name)):
    index[token].append(base)

for each head:
  candidates = the union of index[token] for the head's member tokens
```

**This costs no recall.** The composite is `0.5 * member + 0.3 * signature + 0.2`, the lowest row of §3.4.3's table is 0.85, and the signature axis is worth at most 0.3 — so `member >= 0.7` for any pairing that survives, whichever row applies. A Jaccard that high is a Jaccard above zero, and a Jaccard above zero is a shared token. Nothing outside the union could have paired.

The same bound, row by row, is the member floor below: `(10 × threshold − 5) / 5`, which is 7/10 at the 0.85 row, 9/10 at 0.95 and 1 at 1.0. The floor is a fraction compared as exactly as the score (§3.4.3), so a pairing at the floor with an identical signature, 7/10 and 1, reaches the score and pairs; summed in floating point it passed the floor and then fell a rounding error short of 0.85. The bound holds for a configured threshold (§3.4.4) as long as the floor is above zero, that is, for a threshold above 0.5. At 0.5 or below the floor is zero or less, a pair sharing no token reaches the threshold on its signature and owner alone, and stage 4 walks each bucket whole for every head: the index would lose those pairings.

Two details the rule needs:

- **A member name with no tokens** is indexed under a key of its own. `Foo.Bar.` has an empty last segment and two tokens in its qualified name, so §3.4.3 admits it, and two such Symbols score 1.0 on an axis comparing two empty sets. Without a key they would be unreachable — a pairing lost to the index rather than to the score.
- **A head whose postings cover the bucket** is walked over the bucket directly. A base is reached once per token it shares, so a head whose postings add up to at least the whole bucket is not being narrowed — only charged for the overlap: every Symbol named `handleRequest` puts the entire bucket under both of its tokens. This is a bound, not a promise of the cheaper branch, since the sum double-counts and a head can trip it while covering far less than the bucket. What it guarantees is that the index never costs more than not having one.

The member floor is read **before** §3.4.6's gate, and on a corpus of varied names that is worth as much as the index. The floor is one Jaccard over token sets the pass already holds; the gate splits both owners into segments, tokenises each and runs an augmenting-path matching. It is the only early exit — the gate short-circuits internally on identical owners and on first segments that cannot correspond, and hoisting either into the loop buys nothing, because the gate reaches them on the same two lookups.

The reverse order suits the opposite corpus, where the member names are identical and the owners differ: there the gate is the selective test and the floor refuses nothing. Neither order dominates, and this one favours the case the index cannot already help with.

Measured on a directory rename with an edited body, no git rename information, everything in one bucket:

| | before | after |
|---|---|---|
| 4000 symbols, varied names | 14.0 s | 1.3 s |
| 4000 symbols, every member name identical | 13.4 s | 13.5 s |

The second row is the shape the index cannot help with — one token, shared by everything — and the point of the fallback is that it does not make it worse.

#### 3.4.3 Thresholds by name token count

To avoid false positives on short names (1–2 token names like `getUser` vs `getUsers`), the threshold is adjusted by the token count of the head's last name segment.

The symbol kind does not enter into it. This section was headed "per-symbol-kind thresholds" and its pseudocode took a `kind` parameter that neither it nor the implementation ever read; §3.4.6 then quoted "for kind=method the threshold is 0.85" for a two-token name the table gives 0.95. Kind already does the work it can do in §3.4.0's bucket key, which stops a class body from being compared against a function at all.

```
thresholdFor(headName):
  tokenCount = tokenize(lastSegment(headName)).length
  if tokenCount <= 1:
    return 1.0                  # an exact match on both remaining axes
  if tokenCount == 2:
    return 0.95                 # strict (e.g. 'getUser' vs 'getUsers' scores 1/3 → does not pass)
  return 0.85                   # default
```

**The comparison is exact.** Every axis is a ratio of two counts — shared tokens over all tokens on the member axis (§3.4.1), agreeing positions over positions and shared throws over all throws on the signature axis (§3.4.2) — and every row is a fraction: 1, 19/20, 17/20. So the composite is kept as one fraction, `(5 × member + 3 × signature + 2 × 1) / 10` over those counts, and `score >= threshold` is decided by cross-multiplying integers. A score equal to its row therefore pairs, however it is made up.

Summed in floating point, such a score could land a rounding error to either side of its row, so the nominal `>=` behaved as `>` for some of them. `0.5 * 3/4 + 0.3 * 11/12 + 0.2` and `0.5 * 7/10 + 0.3 + 0.2` are both `0.8499999999999999`: a member that gained a fourth token with one of four inputs retyped was `added` + `removed`, as was a pair at the member floor with an identical signature, while `0.5 + 0.3 * 1/2 + 0.2` came out `0.8500000000000001` and paired.

The integers are products of at most four counts — the member names' token union, the input count, the output count and the throws union — and a few small constants: the score's denominator is those four times 30, and the comparison multiplies it by the row's denominator, at most 20. So a double holds them exactly while the four multiply to under 2^53 / 600, about 1.5 × 10^13: nearly two thousand of each at once. A configured threshold (§3.4.4) is kept over 100, which lowers the bound to 2^53 / 3000, about 3.0 × 10^12, or some 1,300 of each; reducing it by the greatest common divisor would not help the worst case, 73/100. Stage 3's 0.85 bar (§3.3) needs none of this. Its score is a single quotient of two counts, and a double rounds such a quotient to the same value as 17/20 only when it is 17/20. Nor does the admissibility gate below, though `nameEvidence(name) > 1` is a sum of fractions: every term is a multiple of 1/6, so no sum falls between 1 and 7/6, and each combination that makes exactly 1 sums to exactly `1.0`.

1.0 is the top of the scale and a reachable score: an identical member name and signature, past §3.4.6's gate, give `(5 + 3 + 2) / 10`, which is 1. The comparison is `score >= threshold`, so the first row pairs an unchanged `UserRepo.get` that moved file with an edited body — which stage 3 does not catch. The owner need not be identical, only compatible, so `UserRepo.get` → `UserRepos.get` reaches it too. Making it `>` would empty the row rather than tighten it.

##### Symbols stage 4 does not read

Two kinds of Symbol are skipped before any threshold applies, a configured one (§3.4.4) included, because for them a high score means the evidence is missing rather than that the two names resemble each other. Neither is expressible as a threshold, and one of them wants a bar above the top of the scale:

```
if nameEvidence(s.name) <= 1:       skip the Symbol, either side, leave for added/removed
if s.signature === null:            skip the Symbol, either side, leave for added/removed
```

The name is read first, so a Symbol that fails both is skipped for its name, which is what §3.4.7 traces.

**A null signature** makes `signatureSimilarity(null, null)` return 1.0, so two signature-less Symbols would pair on their names alone. A head with no signature is the case the rule exists for. A base with none could only meet a head with a signature, where the axis is 0 and the composite at most 0.7, under every row of the table — so the rule reads both sides at no cost to recall, and a signature-less base stays out of the buckets. A configured threshold of 0.7 or below (§3.4.4) could reach such a pairing, and the rule refuses it there too: with the signature axis at 0, the pairing rests on the name alone, which is the evidence this rule says is not enough. An owner skipped here is read again by §3.4.8, on its members rather than its name.

**A one-token qualified name** is the whole of what §3.4 has to read about that Symbol's identity. `main` supplies one word and an empty owner, so a top-level `main(x: string): void` scores 1.0 against any other top-level `main(x: string): void` and two unrelated CLI entry points are reported as one `moved+changed` — which `--fail-on moved` gates on. The first threshold row was written to prevent exactly this and could not, because 1.0 is the top of the scale.

The measure is over the **whole qualified name** — the member and its owner together, which is everything §3.4 knows a Symbol by — and not over the last segment alone, which is what `thresholdFor` reads. `UserRepo.get` supplies three and goes on pairing though its last segment supplies one; the threshold row that still governs it is the one above. Tokens are deduped (§3.4.1), so `Main.main` supplies one and is skipped: the formula cannot tell it from a bare `main`.

It is `nameEvidence` (§3.4.1) and not the distinct-token count. The two agree on a name whose words the tokeniser can find, and part company on a run it cannot segment, where the measure reads the run and not the token: `ユーザー.取得` is two tokens and `1 1/6` words. The two rules in this section therefore read the same name differently on purpose: `thresholdFor` asks how coarse the Jaccard will be, which really is the token count, and this rule asks how much the name says, which is not.

The rule reads **both sides**, because the property belongs to a pairing rather than to one end of it.

It once read the head alone, on an arithmetic licence: a one-token name on either side capped the score at `0.5 * 0.5 + 0.3 + 0.2 = 0.75`, under the table's lowest row, so a one-token base was unreachable without a check of its own. That held while the name axis was a Jaccard over the whole qualified name. §3.4.6's gate moved the axis to the last segment, and the ceiling went with it: `Main.main` is one deduped token, it clears the gate against `Mains.main` by inflection, and their member names are identical, so the pair scores 1.0. Reading both sides costs one test per Symbol and needs no licence.

**What this gives up.** A one-token name that moved file *and* changed body is now `added` + `removed` where it was one `moved+changed`. That band is narrow: stage 1 takes it if the id survives, stage 2 if git recorded the rename, stage 3 if the logic fingerprint is unchanged and names something (§3.3), and the callers below if they followed it. What is left is a cross-file move git did not record, with an edited body and no caller to say where it went — and for a name of one word, that pairing was never better than a guess.

**Unless its callers followed it.** The name is not the only thing the IR knows about a Symbol: both sides record which Symbol each call resolves to (`calls[].resolved`), and the callers are usually Symbols the earlier stages already paired. So a base Symbol refused for its name pairs with a head Symbol refused for the same name where:

- the base Symbol has callers among the pairs of stages 1 to 3, and every one of those callers' head counterparts calls the head Symbol;
- the head Symbol has the base Symbol's language, kind and exact qualified name, and a signature that scores 1.0 against the base's (§3.4.2). That reads the input, output and throws types alone, so a parameter renamed or made optional, `async` or a type parameter does not stop it. Neither Symbol may lack a signature: two absent ones score 1.0 and say nothing;
- the head Symbol is the only remaining head Symbol of that language, kind, name and signature the callers all call;
- no paired caller of another base Symbol of that language, kind and name calls it.

Such a pair scores 1.0, the score the first row asks, and is accepted as any other candidate (§3.8), with rationale `name-signature`. `fail(message)` moved from `route.ts` into `shared.ts` with one guard edited, its caller `resolve` now importing it from there, is one `moved+changed`; two unrelated `main`s have no caller that followed one to the other and stay `added` + `removed`. It is a question asked of the IR rather than a looser string rule, which §3.4.6 prefers. What it still refuses: a name no paired caller calls; a caller that calls the head Symbol under no resolved id; a signature that changed, which the first row would refuse anyway; a head Symbol of another kind; and two Symbols merged into one, which the callers of both reach even where only one's callers all do, or two head Symbols of its name, kind and signature the callers all call, where the callers do not say which pairing is meant.

The band was once much wider on codebases with non-Latin identifiers, because the rule read the distinct-token count and §3.4.1's tokeniser reads `ユーザー情報を取得する` as one token however much it says. That refused it on the same footing as `main`, where the proxy is simply wrong: two unrelated Symbols do not carry that name by coincidence. `nameEvidence` is what closed that, and it closes it for the reason rather than for the script — a name of one word is still refused whatever wrote it. `главная` and `مستخدم` alongside `main`; and, since the measure is a floor on words rather than a count of characters, `メイン` and `초기화` and `ハンドラー` alongside the same three.

What a morphemic name gets back is narrower than the rule's own band, and the reason is the threshold table rather than this rule. Such a name is one token, so `thresholdFor` hands it `EXACT_MATCH_ONLY` and only an identical signature past a compatible owner reaches 1.0: `ユーザー情報を取得する` moved file with an edited body is a pair, and the same move with one added input is not, where `getUser` — two tokens in its last segment — has the 0.95 row to fall back on, which one input added after an existing one still reaches (§3.4.2). Admissibility opens the door; the row still decides who comes through.

Stage 3 asks the same of a name only where the logic names nothing (§3.3). An identical logic fingerprint that names something — a guard, a returned expression, an effect — is proof on its own and does not ask the name to carry anything, so a `main` with such a body that moved file unchanged is still a move. A `main` whose body only calls something is added + removed: its fingerprint is shared with every other such body, and its name says one word.

#### 3.4.4 Tuning via configuration

`config.diff.nameSignatureThreshold` ([`config.md`](./config.md) §9.1) replaces §3.4.3's table: every head is held to the one threshold, whatever its member name's token count. `null`, the default, keeps the table. A codebase whose names are long and systematic can lower it to pair renames the table leaves `added` + `removed`; one whose names are short can raise it to stop pairing unrelated Symbols.

- **Stage 4 alone.** Stage 3's 0.85 bar for a group whose logic names nothing (§3.3) is a different question, how much a name has to say before an identical body is trusted, and it stays where it is.
- **Not the rules before the threshold.** A Symbol whose name says one word, and one with no signature, are skipped before any threshold applies (§3.4.3), and a threshold of 0 skips them too: a high score there means the evidence is missing.
- **In hundredths, from 0 to 1.** The comparison is exact (§3.4.3), so the threshold is kept as a fraction over 100, and a value with more decimal places is refused rather than rounded: by the config loader (`config-invalid`), and by `buildDiff` for a caller that passes one (`invalid-name-signature-threshold`), before any stage runs and whether or not stage 4 has anything to compare, so a report never claims a threshold it did not apply.
- **At 0.5 or below**, the member floor is zero or less and the token index is set aside (§3.4.0): stage 4 compares every pair of a bucket, which is the cost of asking for pairs that share no word.
- **Bounded.** Every candidate is held until the sweep ranks them (§3.8), and at a low threshold most owner-compatible pairs are candidates: top-level functions all share the empty owner, so a refactor adding and removing thousands of them would hold millions. Past 1,000,000 candidates under a configured threshold, `buildDiff` stops with `name-signature-candidates-exceeded`, naming the threshold and asking for a higher one or `null`; the CLI exits 2, as for any config it cannot apply. The table's thresholds are not bounded this way, since their member floor keeps the candidates to names that share most of their words.
- **Recorded.** `diff.json` carries the value as `matching.nameSignatureThreshold` (§7.1), and `diff.md` says it under the Summary ([`markdown-projection.md`](./markdown-projection.md) §6.1), so a reader of either knows the pairing was tuned. A diff with no `matching` was paired by the table.

#### 3.4.5 Stage 4.5: dedicated weak matcher for dropped

Dropped symbols have zero fingerprints and cannot use stages 3/4. To catch dropped symbols that moved in environments without git rename, a lightweight dropped-only matcher runs after stage 4. Two signals remain: the trailing segment of the qualified name, and the file basename. Either one alone is enough to pair.

A signal counts only when it **identifies** a Symbol — when exactly one dropped base and one dropped head of that language and kind carry the key:

```
for keyOf in [ (language, kind, lastSegment(name)), (language, kind, basename(source.file)) ]:
  for key carried by exactly one dropped base AND exactly one dropped head:
    candidates.append((that base, that head))  # both keys may name the same pairing

for (b, h) in the largest subset of candidates that pairs each Symbol at most once:
  pair, rationale: 'dropped-weak-match'
```

As a result, a change such as "only renamed the directory of DTO files" is recorded as `moved:10` rather than `droppedAdded:10 / droppedRemoved:10`.

**Why identifying, and not just matching.** A key several Symbols carry names a group, and a group is not a pairing. `index.ts` is the most common filename in a TypeScript monorepo, so a bare basename match paired every dropped Symbol of one kind under one with every other — at a score they all tied on, which left the choice among unrelated classes to the tie-break. Those pairings land in `summary.moved`, which `--fail-on moved` gates on, so the false-positive budget this section grants itself was being spent on the default case rather than an unusual one. Requiring the key to identify costs the pairings where the surviving signal was ambiguous, which are the ones with nothing to distinguish the candidates by — the fingerprint is zeroed, so there is no second opinion to consult.

**The candidates carry no weight, so §3.8 does not apply.** Every candidate here is worth the same: a pairing both halves identify cannot be contested — both keys are sole on both sides and point at each other, so neither Symbol appears in any other candidate — and the case that remains, one base offered different heads by the two halves, is one the 0.5-per-half scale scored equally anyway. §3.8's sweep settles conflicts by score, and its licence to be greedy is that it never passes over the best available pairing; with no score there is no best, and it would drop one identified pairing for another over nothing but the id it sorts under. Three identified pairings over four Symbols where two can hold is not a hypothetical.

So this stage takes a **maximum matching**. Each axis identifies a Symbol at most once, so a Symbol carries at most two candidates and the set is the union of two matchings — a disjoint union of simple paths and even cycles, where alternate candidates along each component are a maximum matching and walking from a fixed end makes the choice among them canonical. That is also what bounds the work: at most one pairing per identifying key, two axes, against the cross-product a shared basename used to produce.

**"Exactly one" is counted over what reaches this stage**, not over every dropped symbol in the Document. Stages 1 and 2 have already taken theirs, so a key they emptied out identifies again. That is the intended reading — the question is which leftover a key picks out, and the stage is handed the leftovers — but it is also the ordinary way a shared `index.ts` still pairs unrelated symbols: three dropped classes under one, two of them unchanged and matched by id, and the basename identifies the two that remain.

So there is still a false-positive risk — that case, and two unrelated classes that are genuinely the sole carriers of one basename — but dropped symbols are outside the IR's primary field of view, so the impact is small.

#### 3.4.1 nameSimilarity

Token split (camelCase / snake_case / `.` / `::`) → Jaccard similarity. Levenshtein is too sensitive and was rejected.

```
tokenize("InvoiceService.createInvoice") = ["invoice", "service", "create", "invoice"] (lowercase, dedupe)
jaccard(A, B) = |A ∩ B| / |A ∪ B|
```

**Where a word opens.** At a capital after a lower-case letter, between a letter and a digit, and at the last capital of a run of three or more that a lower-case letter follows, so an acronym is a word of its own however the author capitalised it:

```
tokenize("URLBuilder")      = ["url", "builder"]            # as "UrlBuilder"
tokenize("HTTPServer")      = ["http", "server"]
tokenize("XMLHttpRequest")  = ["xml", "http", "request"]
tokenize("getHTTPResponse") = ["get", "http", "response"]
tokenize("parseURLs")       = ["parse", "urls"]             # a lone `s` is the run's plural
tokenize("OAuthClient")     = ["oauth", "client"]           # two capitals open one word, as in "IPv4"
```

Left whole, `URLBuilder` was one token, which §3.4.3 refuses at the door, so a class that moved file paired or not by how its acronym was written.

**The camel boundary is Unicode case.** The split tests `\p{Ll}`, `\p{Lu}`/`\p{Lt}` and `\p{Nd}` rather than the ASCII ranges, so a hump is a hump in every cased script. What no case rule can find is a boundary in a script that has no case, so such a name comes back whole:

```
tokenize("получитьПользователя")  = ["получить", "пользователя"]   (2 — the hump registers)
tokenize("ユーザー情報を取得する") = ["ユーザー情報を取得する"]     (1)
tokenize("获取用户信息")           = ["获取用户信息"]               (1)
tokenize("مستخدم")                = ["مستخدم"]                     (1 — caseless, and one word)
tokenize("ユーザー.取得")          = ["ユーザー", "取得"]           (2 — a separator still splits)
tokenize("UserRepo.取得")          = ["user", "repo", "取得"]       (3 — the Latin half splits)
```

Jaccard is unharmed by this: two names that tokenise whole still score 1.0 against each other and 0 against anything else, which is the right answer for identical and for unrelated names alike. The count is likewise the right measure of the Jaccard's *granularity*, which is what §3.4.3's threshold table reads: one token against a name of `n` scores 0 or `1/n`, so nothing but an identical single token reaches 1.0, and the composite tops out at `0.5 × 0.5 + 0.3 + 0.2 = 0.75` below that — under every row of the table. A one-token name is therefore all-or-nothing on its name axis whatever script wrote it, which is what the first row is calibrated to.

What the count is not is a measure of **how much a name says**. `获取用户信息` is one token and a phrase. §3.4.3's admissibility rule is the one place that asks that question, and it reads `nameEvidence` instead:

```
nameEvidence(qname) = (number of distinct tokens holding anything else)
                    + (distinct Han characters)      / 3
                    + (distinct kana and Hangul)     / 6

over the NFC form of the name; combining marks are not counted
```

A token of a script that writes its word boundaries is one word however long it runs, because length is not what makes a name coincidental: `initialize` is ten characters and one word, exactly as `main` is four and one. A run of a script that writes no boundary cannot be segmented, so it is counted instead, and the divisor is **the longest a single word of that script runs**. Han writes a morpheme per character and spells its longest single words in three — `初期化`, `数据库`, `处理器`. Kana and Hangul write a syllable per character and take more: `ハンドラー` is one word in five, `コンピュータ` and `데이터베이스` one in six.

The quotient is therefore a *floor* on the number of words in the run, which is what the rule needs — it admits only when the run cannot be a single word. It is fractional where a run is: `取得` is two thirds of a word and `getUser` is exactly 2.

`Script_Extensions` rather than `Script` so that a character belonging to a run comes with it. U+30FC, the prolonged sound mark in `ユーザー`, is a modifier letter of script `Common`; read as foreign it would count as a word of its own, and `ユーザー` — three kana and two marks — would be admitted on the strength of them. Characters are counted once each, as tokens are, so `取得取得` says what `取得` says. NFC first, so a decomposed `ガ` is the one character it spells and Hangul jamo are the syllable they compose.

An alphabetic script with no case is deliberately not in either bucket. Its characters are letters rather than morphemes or syllables, so a run of them is one word and the token count was already right; a multi-word identifier in such a script writes a separator, and the tokeniser splits on it (`مستخدم.احصل` → 2).

```
nameEvidence("main")                = 1       nameEvidence("获取用户信息")           = 2
nameEvidence("initialize")          = 1       nameEvidence("ユーザー情報を取得する") = 2 1/3
nameEvidence("مستخدم")              = 1       nameEvidence("사용자정보조회")         = 1 1/6
nameEvidence("Main.main")           = 1       nameEvidence("получитьПользователя") = 2
nameEvidence("初期化")              = 1       nameEvidence("UserRepo.取得")          = 2 2/3
nameEvidence("ハンドラー")          = 5/6     nameEvidence("ユーザー.取得")          = 1 1/6
```

Six is the longest word the measure assumes, not the longest there is: `アプリケーション` is one word in eight and is admitted as though it were more. The constants sit where they do because a name of seven syllables is more often a phrase (`사용자정보조회`) than a loanword, and a wrong pairing costs less than the band of real moves a higher divisor would refuse.

#### 3.4.6 The owner gate (R-8: avoiding same-name method collisions)

Two things must hold at once. A method whose class was renamed (`UserRepo.getUser` → `UsersRepository.getUser`) must pair, and a same-named method of a *different* class (`AdminRepo.getUser`) must not.

The owner is therefore a **gate**, not a term in the score: a pair whose owners are incompatible is never scored for pairing. §3.4.7's trace scores one only to decide whether to name it.

```
ownerOf(qname):
  cut = the later of the last index of '::' and the last index of '.'
  if there is one: return qname[:cut]                     # everything the member sits in
  return ''
  # 'Class::method'      → 'Class'
  # 'A.B.C.method'       → 'A.B.C'
  # 'A::B::c'            → 'A::B'
  # 'Repo::helpers.save' → 'Repo::helpers'
  # 'topLevel'           → ''   (empty)

ownersAreCompatible(baseName, headName):
  baseOwner = ownerOf(baseName)
  headOwner = ownerOf(headName)
  if baseOwner === '' && headOwner === '': return true    # both top-level: one shared scope
  if baseOwner === '' || headOwner === '': return false   # different depths
  if baseOwner === headOwner: return true                 # the common case

  # an owner is a path, so it corresponds segment by segment; within a segment every token on
  # each side needs a distinct partner on the other, under sameWord. Only '.' divides a
  # segment: 'Billing::Store' is one segment, its tokens matched as any segment's are
  baseSegments = baseOwner.split('.')
  headSegments = headOwner.split('.')
  if len(baseSegments) != len(headSegments): return false
  return all(seg == cnt or perfectMatching(tokenize(seg), tokenize(cnt), sameWord)
             for seg, cnt in zip(baseSegments, headSegments))

sameWord(a, b):
  return a == b or inflectionOf(a, b)     # user/users, entity/entities. Nothing else.
```

As a result:

| pair | owners | verdict |
|---|---|---|
| `UserRepo.getUser` vs `UserRepos.getUser` | `repo` -> `repos` | compatible, scored 1.0, **pairs** |
| `EntityStore.findById` vs `EntitiesStore.findById` | `entity` -> `entities` | compatible, **pairs** |
| `Users.UserRepo.getUser` vs `Users.UserRepos.getUser` | segment by segment | compatible, **pairs** |
| `UserRepo.getUser` vs `AdminRepo.getUser` | `user` has no partner | **refused** |
| `RepoManager.load` vs `ReportManager.load` | `repo` is not `report` inflected | **refused** |
| `Billing::Store::create` vs `Billing::Cart::create` | `Billing::Store` -> `Billing::Cart`: `store` has no partner | **refused** |
| `Billing::Store::x` vs `Billing::Stores::x` | `Billing::Store` -> `Billing::Stores`, one segment each | compatible, **pairs** |
| `Ns.UserRepo::create` vs `Ns.AdminRepo::create` | `Ns.UserRepo` -> `Ns.AdminRepo`, cut at the later `::`: `user` has no partner | **refused** |

**Why a gate and not a weight.** The previous design added `0.2 * jaccardTokens(baseOwner, headOwner)` to the score, and could satisfy neither requirement.

It could not pair the rename, because the owner was counted twice. §3.4.1's name axis is a Jaccard over the *whole* qualified name, so a renamed owner already depressed the name term, and the owner term then charged for the same difference again: `UserRepo.getUser` vs `UsersRepository.getUser` scored `0.5*0.4 + 0.3 + 0.2*0 = 0.5`, not the 0.9 this section claimed. End to end, renaming a class and keeping three methods with edited bodies reported `added: 3 / removed: 3`.

And it could not refuse the collision, because a weight cannot outvote a perfect member name and signature. Reading the name axis on the last segment fixes the double count but inverts the ordering — `AdminRepo` *shares* the `repo` token where `UsersRepository` shares none:

| pair, both `.findById` | owner Jaccard | w=0.2 | w=0.3 | threshold |
|---|---|---|---|---|
| `UserRepo` vs `AdminRepo` — must refuse | 0.333 | 0.8667 | 0.8000 | 0.85 |
| `UserRepo` to `UsersRepository` — must pair | 0 | 0.8000 | 0.7000 | 0.85 |
| `UserRepoService` vs `AdminRepoService` — must refuse | 0.5 | 0.9000 | 0.8500 | 0.85 |

The collision outscores the rename at either weight, and the three-token collision passes at both. There is no weight at which "different class" reliably loses, because the quantity being weighed is not evidence of degree.

Past the gate there is no owner left to grade, so the owner axis is satisfied in full and the composite keeps the 0.5/0.3/0.2 shape §3.4.3's rows are calibrated against. Dropping the term and renormalising would move every threshold without changing what any of them means.

**Why inflection and nothing looser.** A prefix test is the obvious way to admit `repo` -> `repository`, and it cannot be made to work: it admits `repo`/`report`, `cache`/`cached`, `con`/`controller` — distinct classes, which is the collision this section exists to refuse. Nor is there a threshold to find, because the two populations interleave:

| | dice | levenshtein |
|---|---|---|
| accept `UserRepo`/`UsersRepository` | 0.571 | 7 |
| refuse `RepoManager`/`ReportManager` | 0.818 | 2 |
| accept `Repo`/`Repository` | 0.500 | 6 |
| refuse `CacheStore`/`CachedStore` | 0.842 | 1 |

The renames to accept score *lower* than the collisions to refuse, on both measures. A length-growth rule fares no better: `con` -> `controller` grows by 7 and `user` -> `users` by 1, so anything admitting the second admits the first.

Inflection is not on that spectrum. It is a closed, mechanical relation between two spellings of one word, so it can be recognised rather than estimated, and it covers the rename a plain equality test misses most often — a class pluralised in place.

**What the gate costs.** Three things, all falling through to `added` + `removed`, which is R-8's preferred direction of error:

- **The abbreviation family.** `UserRepo` -> `UsersRepository`, this section's original headline example, no longer clears the gate. That is the price of refusing `repo`/`report`, which no rule over the two strings alone can tell apart.
- **An added or dropped token.** `UserRepo` and `UserRepoV2` are two classes rather than one renamed; an added token is as much evidence of a sibling as of a rename.
- **A changed nesting depth.** A rename changes what a class is called, not where it lives, so `Services.UserRepo` and `UserRepo` are different scopes.

The evidence that would settle the first is not in the strings. The owner is itself a Symbol in the IR, so "was this class paired as a rename" is a question the stage could ask rather than guess at. §3.4.8 asks the converse, which owner a class's members paired into, and still puts the two owner names through this gate, so the abbreviation family stays added + removed: what the members say does not overrule what the names refuse. Admitting a method because its class was paired would mean stage 4 consuming its own output in the other direction, and that, not a looser string rule, is the direction a future revision should take.

#### 3.4.2 signatureSimilarity

null + null → 1.0
null + non-null or the reverse → 0.0
Both non-null →
- match ratio of input types (order-sensitive): the positions at which the two lists name the same type, over the positions of the longer list; two empty lists agree whole
- the same ratio of output types
- set match ratio of throws (order-insensitive)
averaged.

Two types are the same where they read alike without the names of the parameters in them ([ir-schema.md](./ir-schema.md) §7, `positionalTypes`), as the api fingerprint compares them, so a callback whose parameter was renamed (`cb: (x: string) => void` → `cb: (item: string) => void`) costs its position nothing. Two types written alike are the same as well, where one side's Document predates that field.

A parameter added at the end of two keeps the two that agree, `2/3`, and one added ahead of a lone parameter moves it, `0/2`. Where types repeat, a shifted list can still line some up: `(string, string)` → `(number, string, string)` is `1/3`. The first parameter added to an empty list is `0/1`, so `getUser()` → `getUser(id)` still scores `0.5 + 0.3 × 2/3 + 0.2 = 0.9`, under its 0.95 row. The ratio once read lists of different lengths as disagreeing outright, so one added parameter took the whole input axis: an identical two-token member scored at most `0.5 + 0.3 × (0 + 1 + 1) / 3 + 0.2 = 0.9` and never reached its 0.95 row (§3.4.3), and `routeStart(segments, base)` moved into another module as `routeStart(segments, base, dir)` was `removed` + `added` where `routeStartIndex`, of three tokens, paired. Read by position it scores `29/30` and pairs; with one parameter added and another retyped, `0.5 + 0.3 × (1/3 + 1 + 1) / 3 + 0.2 ≈ 0.93`, it still does not.

#### 3.4.7 What stage 4 says about a refusal

Four of stage 4's refusals are traced: a Symbol whose name says too little and a Symbol with no signature (both §3.4.3), a pair whose owners do not correspond (§3.4.6), and a pair of one member name that scored below its row (§3.4.3). So are three of the reasons §3.4.8 leaves an owner unpaired although its members paired. The report says nothing about why a Symbol was left unpaired — the gate refuses `UserRepo` → `UsersRepository` deliberately, but a reviewer looking at the churn has nothing pointing them here. So each refusal is written to the run's `Logger` at `debug`, when `DiffInput.logger` is given, as one line naming the Symbol, or both Symbols of the refused pair, and the rule:

```
diff/stage4: ts:src/a.ts#render is not compared by name: its name says too little to pair on
diff/stage4: ts:src/a.ts#buildConfig is not compared by name: it has no signature, and a name alone does not pair
diff/stage4: ts:src/a.ts#UserRepo.findUser and ts:src/b.ts#UsersRepository.findUser are not paired: their owners do not correspond
diff/stage4: ts:src/a.ts#getUser and ts:src/b.ts#getUser are not paired: they scored 0.9, under 0.95
diff/stage4: ts:src/old.ts#Invoice is not paired through its members: they did not all pair into one owner
diff/stage4: ts:src/old.ts#Invoice and ts:src/new.ts#Receipt are not paired through their members: their names do not correspond
diff/stage4: ts:src/a.ts#Invoice and ts:src/c.ts#Invoice are not paired through their members: the head also holds members paired from elsewhere
```

- **A Symbol line** is written for every non-dropped Symbol either rule turns away and neither its callers (§3.4.3) nor §3.4.8 pair, including one with nothing to pair with, and stands for one entry of the report: `added` or `removed`, or `unknown` where the other side skipped its file (§3.5.1). A Symbol that fails both rules is traced once, for its name, which §3.4.3 reads first. The lines are written once §3.4.8 has settled the owners, because an owner it pairs is an entry of neither kind.
- **A gate line** is written after the pairings are chosen (§3.8), for a pair whose base and head both reach stage 5 unpaired and which cleared its row's threshold. So each line names two Symbols the report lists separately, which only the gate kept from being a candidate. A pair either of whose Symbols paired elsewhere is not traced. The line is per pair, so N such bases and M such heads write up to N × M lines.
- **A score line** is written then too, for a pair the gate admits whose member names are the same and which scored below its row, with the score, rounded down to hundredths, and the row's threshold. The report shows one name both removed and added, so this is the pair a reader asks about, and the score says what kept it apart: the signature, the one axis left. A pair of two names that scored below its row is not traced. It is a judgement on the evidence rather than a rule, and every two Symbols that share a word are such a pair.
- **An owner line** is written for a base owner whose members paired and which §3.4.8 refused, for one of three of its rules: the members did not all pair into one head owner; the two owners' names do not correspond, because the gate refuses them or one sits a scope deeper than the other; or the head owner also holds members paired from another owner, or from none. Every Symbol such a line names reaches stage 5 unpaired, and each keeps its Symbol line too, since stage 4 did not read its name either. The other refusals are not traced: a head owner that paired elsewhere, as for the gate line, or that §3.4.8 does not read; and one of another kind, as for the bucket key below.

The language and the kind in §3.4.0's bucket key are rules too and are not traced: a function and a class are never one Symbol, nor a class and its port to another language (§3.3), so there is no near miss for a line to explain.

The channel is a diagnostic one: nothing it writes reaches the diff result or `aburi.diff.v1.json`, and `buildDiff`'s answer is the same with and without a logger. Tracing the gate walks the buckets again for the Symbols left unpaired, so it runs only when a logger is given, and `aburi diff` gives the matcher one only at `--log-level debug` or `ABURI_LOG_LEVEL=debug`, where the lines show on stderr.

#### 3.4.8 Owners paired through their members

Stage 3 reads a class by its name alone, and stage 4 does not read it at all (§3.4.3). So `class Invoice { render() }` that moved file, with no git rename information and a body that names nothing, reached stage 5 as `added Invoice` and `removed Invoice` beside `moved Invoice.render`: `--fail-on removed` and `--fail-on moved` both fired on one unchanged class. A class whose name was pluralised in place went the same way while §3.4.6's gate paired each of its methods. The pair the names cannot settle is settled by the members. An owner is itself a Symbol, and where its members went is already decided by the stages before, so the question can be asked rather than guessed:

```
after stage 4's pairs are accepted (§3.8):
  pairs = every pair of stages 1 to 4
  ownerOf(s) = the nearest Symbol of s's own document whose qualified name s's extends,
               in s's file    # `api.v1.get` belongs to `api`: the object between has no Symbol
  depth(s) = the segments of s's qualified name, split at each '.' and '::'

  for b in the unpaired bases with a null signature, not dropped,
           deepest qualified name first, then by id:
    members = the pairs p with ownerOf(p.base) == b
    if members is empty: continue                       # nothing to go on
    if some ownerOf(p.head) differs, or is none: refuse # its members went more than one way
    h = that head owner
    if h is paired, dropped or has a signature: refuse
    if (h.language, h.kind) != (b.language, b.kind): refuse  # §3.3: a class is never a namespace
    if depth(h) != depth(b): refuse                     # §3.4.6: a scope deeper is another scope
    if not ownersCorrespond(b.name, h.name): refuse     # §3.4.6's gate, on the owners' own names
    if some pair p with ownerOf(p.head) == h has ownerOf(p.base) != b: refuse
                                                        # h also took members from elsewhere
    pair (b, h), rationale: 'name-signature', throughMembers: len(members)
    pairs.append((b, h))                                # evidence for ownerOf(b) in its turn
```

**The Symbols it reads** are the ones stage 4 skips for a null signature, which is every owner a TypeScript document has: a class, a namespace, an object literal a binding holds. One with a signature is stage 4's to score, whatever it made of the name, and a dropped one is stage 4.5's. An interface, a type alias or an enum has no member Symbols ([`ir-schema.md`](./ir-schema.md) §3.2), so there is nothing for it to be paired on. A one-word name is no bar: it is what stage 3 could not read, and the members are the evidence here, not the name.

**Every member, both ways.** The members of `b` must all have gone into `h`, and every member `h` received must have come from `b`. A class split into two (one method into `Printer`), a namespace function that moved to the top level, two classes merged into one, and a namespace that took in a top-level function beside its own each have no single counterpart, and pairing one of them would hide the other half of the change. A member that is added or removed says nothing about where its owner went and does not count either way, so a class that moved, losing one method and gaining another, still pairs on the method that came with it. A method that became a top-level function is one of those: it changed kind, which no stage pairs across (§3.3).

**The gate still applies.** A member's pair can rest on its body alone: stage 3's lone branch pairs a method whose logic names something without reading its owner. Without the gate, `Invoice.render` moving unchanged into `Receipt` would make `Invoice` and `Receipt` one class. The gate is asked of the owners' own qualified names, as stage 4 asks it of a member's owner, so every pair it admits is one stage 4 would have admitted for their members: `UserRepo` → `UsersRepo` pairs, `UserRepo` → `UsersRepository` does not.

**Nested owners, in one pass.** An owner is settled after every owner nested in it, so a pair this loop makes is evidence for the next owner out: namespace `Billing` → `Billing` pairs on `Billing.Invoice` → `Billing.Invoices`, which paired on its method. An owner always has a lower depth than its members, so its evidence is complete by its turn. Two owners pair only at one depth, so the head side's is complete too: an owner this loop pairs into a member of `h` is deeper than `h`, and so than `b`, and had its turn first. The depth is not the gate's to judge. The gate splits an owner's path at `.` alone, so a static nested `Billing::Invoice` is one segment whose tokens correspond to a top-level `BillingInvoices`; counted at `::` too, it is a scope deeper, which §3.4.6 makes another scope. Without the check, the pair (`BillingInvoices`, `Billing::Invoice`) could come up beside (`Billing`, `Billing`) and give the head `Billing` a member from outside its partner, and refusing one of the two would follow which file's id sorts first. With it, the outcome is the same in any layout. There is no choice to make among candidates otherwise: `b` has one target, and two bases that target one head both fail the reverse check, so no score is needed.

**What the entry says.** The rationale is `name-signature`, because stage 4 made the pair, and the entry carries `throughMembers`, the number of member pairs it rests on. A rationale of its own would say this more directly, but adding a `MatchRationale` value is breaking (§10.1) and `--fail-on` readers key on the values there are. The count is an optional scalar written only on such a pair, and a writer that predates it never paired an owner this way, so its absence is unambiguous (§10.1). The members are listed as entries of their own, so a count is enough to send a reader to them; a list would be an array, which §10.1 would have every moved entry carry.

**What it does not do.** It never pairs a member because its owner was paired; that is the direction §3.4.6 leaves to a future revision. A member's pair is as strong as the stage that made it, so an owner paired on one method stage 3 paired by name carries that pairing's risk, and the count says how much the pairing stands on. And it reads only what stages 1 to 4 decided: stage 4.5's weak matches of dropped Symbols are not evidence, because that stage's false-positive budget (§3.4.5) is granted on the premise that its pairs stay outside the IR's primary field of view.

What it costs is one map per side from id to Symbol, a walk up a qualified name for each member pair, and a sort of the unpaired owners.

### 3.5 Stage 5: the remainder is added / removed / unknown

Symbols not paired by this point are finalized:

- `remainingHead` → status: `added`
- `remainingBase` → status: `removed`
- …unless the *other* document never analysed the file the Symbol lives in, in which case the status is `unknown` (§3.5.1)

A `removed` entry also names the head Symbol it duplicated, when one holds its body (§3.5.2).

#### 3.5.1 `unknown`: the other document could not look

A leftover Symbol whose `source.file` appears in the other document's `stats.skippedFiles[]` is not evidence of an addition or a deletion. That document did not read the file, so it cannot say whether the Symbol is there. The entry carries `absentFrom` (`base` or `head` — the document that lost the file, so `head` reads as "this may still exist" and `base` as "this may not be new") and the skip `reason`, which is what decides the reader's next move: `parse-timeout` depends on how loaded the machine was and usually clears on a re-run, while `parse-failed`, `extraction-failed`, `over-size` and `unroutable` describe the file and clear only when something is fixed.

Four properties this rests on:

- **Read after every stage, never before.** A Symbol that moved *out of* a lost file into a file the other document has is matched by stage 3 or 4, and that document holds real evidence for it — it is `moved`. Filtering the base list up front would throw that answer away.
- **Both directions.** A file fine at head and withdrawn at base makes phantom `added` entries exactly as a file withdrawn at head makes phantom `removed` ones.
- **Across a git rename.** A leftover names its file the way its own document does, and when git renamed that file between the revisions the other document recorded it under the other name. So the lookup is the leftover's own path first, then the path the rename map gives it on the other side: `src/big.ts → src/billing.ts` with `src/billing.ts` skipped at head leaves the base Symbols of `src/big.ts` `unknown`, not `removed`, and the mirror case is `unknown` with `absentFrom: "base"`, not `added`. Such an entry carries `lostPath`, the name the absent document skipped the file under: that is where its skip record is, and `symbol.source.file` is a path that document does not have, so naming it would send the reader to raise a size cap or fix a parse for the wrong file. `lostPath` is left out whenever the two names agree, on the terms §10.1 gives an optional scalar. Without the map (`--base`/`--head` IR files) only the first lookup is possible. A map that renames two base paths onto one head path — git writes none, but `buildDiff` accepts any — is read in path order, so which record answers does not depend on the order the map lists them in.
- **`dropped` leftovers keep their counters.** They produce no `symbols[]` entry on either side today and nothing gates on them, so they stay in `droppedAdded` / `droppedRemoved` rather than becoming `unknown` entries where there were none.

When the other document omits `stats.skippedFiles` entirely — written before the field existed — nothing changes: the leftovers keep `added` / `removed`. The list cannot be inferred from `totalFiles > parsedFiles` without attaching the doubt to whichever Symbols happened to be missing, so `aburi diff` reports what it can see and warns on stderr that the check was unavailable (cli-spec.md §6.6).

`dependencies[]` gets the same treatment on its own terms — see §6.2.1. What stays outside both is a file **both** revisions skipped: neither document holds a Symbol or an edge from it, so there is no leftover to classify and the diff is silent about a file it never compared. That is a statement about the run rather than about any entry, and `aburi diff` makes it on stderr (cli-spec.md §6.6) and in the artifact, in `notCompared[]` (§6.3).

#### 3.5.2 `duplicateOf`: a removal whose body a head Symbol holds

Matching is one-to-one, so deduplicating N identical helpers into one — two byte-identical `emptyIR` builders in two test files becoming one in a shared fixture — pairs one of them with the survivor (§3.3) and leaves N−1 `removed`. No care on the author's side changes that, and a bare removal reads like deleted behaviour, so `--fail-on removed` blocked a deduplication every reviewer would approve. The evidence that the behaviour survived is already in the documents: the survivor holds the removed Symbol's body.

It is still a removal, so `removed` stays its status and `duplicateOf` names the survivor beside it. The Symbol is gone, and what the same body proves stops at its behaviour (below), so a reader that does not know the field reads the entry as a deletion, which is true, and errs toward caution. That is the shape §4.2 turns down for a Symbol whose file one side never read, and for the opposite reason: there `removed` would claim a deletion nothing showed. `--fail-on removed` reads the field and counts the removals that duplicate nothing, and `removed:duplicate` counts the others ([cli-spec.md](./cli-spec.md) §6.7).

```
for each removed Symbol r with no extKind whose logic names something (fingerprint.md §4.8):
  candidates = head Symbols, paired or not, not dropped, with r's language, r's kind, r's logic
               fingerprint and r's syntax fingerprint, outside test code and generated files or of r's
               origin (test code or not, generated or not, both alike)
  r.duplicateOf = the candidate of highest nameSimilarity to r, ties to the lower id   # as §3.3's lone branch
                | null when there is none
every other removed Symbol: r.duplicateOf = null
```

The language, the kind and the refusal of logic that names nothing are stage 3's, read from the removed side. A function is never the duplicate of a class, nor of its port to another language, and a body whose logic names nothing — one that only calls something, one that returns a literal — is never a duplicate, even of a head Symbol that holds it byte for byte, because its logic fingerprint is one every body of that shape shares.

The syntax fingerprint is what stage 3 does not ask for. A shared logic fingerprint is enough for stage 3 to pair a lone base, because a wrong pairing there is still reported, as a change. Here it would take a deletion out of the gate, and unrelated bodies share a logic fingerprint often: one `if (tree === null) throw new Error(…)` guard is the whole logic of many helpers. On a change of this repository that moved its test helpers into a shared package, logic alone named a survivor for 22 removals, seven of them a function that only shares its guard with the removed one; with the syntax as well it names nine, each a helper that moved unchanged. The other six were deduplicated into a survivor generalized on the way, whose body differs, and those removals stay bare: a gate that passes on less evidence than an unchanged body would pass on a coincidence.

The `extKind` is a second thing stage 3 need not ask about. A plugin gives a Symbol one when it reads the Symbol's role from outside its body: a Next.js route handler serves a route because of the file it is in, and a NestJS route method because of the path in its decorator. Two `GET` handlers in `app/api/v1/users/route.ts` and `app/api/v2/users/route.ts` can share a body byte for byte, and deleting the first retires an endpoint whatever the second holds. The syntax fingerprint covers the body alone (fingerprint.md §5), so nothing the comparison reads tells the two routes apart, and such a removal is reported bare. The rule is read off the `extKind` rather than asked of each plugin, so a React hook or component deleted beside an identical one is bare too. The helper this section exists for has no `extKind`.

The file a candidate is in is a third thing stage 3 need not ask about. A body that lives on only in test code or a generated file no longer ships: `roundCents` deleted from `src/money.ts` while `test/money.test.ts` keeps its own copy as an oracle retires the shipped function, and a regenerated client keeps a body only until the next generation. So a removal from authored code, neither test code (`inTestFile` or `testCode`, [ir-schema.md](./ir-schema.md) §5.7) nor `inGeneratedFile`, takes a survivor from authored code alone. A removal from test code or a generated file takes one from authored code, where the body still ships, or from code of its own origin, which is the deduplication this section exists for: test helpers folded into a shared fixture. A test helper is not the duplicate of a generated survivor, nor the other way round, and a file carrying both marks, a generated test fixture, admits a survivor from authored code or from another file carrying both. Among the candidates the file admits, the closest name still wins, so authored code deleted beside an identical test copy and an identical authored one names the authored one whatever the names say.

The candidates are every head Symbol, not only the unpaired ones. The survivor is usually paired, with the duplicate it kept (`moved`) or with itself when a twin beside it was deleted (unchanged), and it can be `added` when it took a name none of the duplicates had and stage 3 could not choose among them.

`summary.removed` still counts every `removed` entry, and `summary.removedDuplicates` counts the ones with a `duplicateOf` within it. A current writer emits both on the terms §10.1 gives an optional field whose absence an older writer could have meant differently: `duplicateOf: null` on every other entry, and `removedDuplicates: 0`. `duplicateOf` is a property of the entry rather than a status of its own because adding a status is breaking (§10.1).

**What this does not prove.** The same body says the survivor computes what the removed Symbol computed. It does not say every caller moved to the survivor: a removed exported helper still breaks an importer the change did not update, as a `moved` one does. The entry stays in `removed` and in the report's Removed section, naming the survivor, so a reviewer sees both.

### 3.6 Handling dropped symbols

Symbols with `dropped: true` are **excluded** from matching in stages 3/4:

- Their fingerprints are all zero, so they collide 100% in stage 3
- Judging identity by name+signature alone carries too little information

Instead, the dropped-only weak matcher of stage 4.5 (§3.4.5) runs:

1. If caught by stage 1 (exact ID match), settled
2. Otherwise stage 4.5 attempts the `lastSegment(name) + basename(file)` weak match, on whichever of the two identifies a symbol (§3.4.5)
3. If still unmatched, counted independently as "dropped disappeared/appeared" (aggregated in the "dropped + changes" section of the diff report)

Dropped symbols are outside the IR's primary field of view, so the false-positive risk of stage 4.5 is accepted.

A pair of dropped Symbols is compared on the members of its data model alone, the `shape` fingerprint ([`fingerprint.md`](./fingerprint.md) §6.1): a pair stage 1 made whose members changed is `changed`, and one stage 4.5 made `moved+changed` (§4). No stage reads `shape` to pair, so the members decide what a pair reports and never which pair is made.

### 3.7 Identity collisions (fail-fast)

The diff keys three collections by identity. Stage 1 pairs Symbols by `id` (§3.1) and stages 2 to 4.5 track the base Symbols they have consumed by `id`; §6.1 maps Components by `id`; §6.2 maps Dependencies by the `(from, to, via)` triple. Repeat any of them and the diff still produces an answer — with an entry left out, an entry classified twice, or a change the two revisions do not contain — and nothing downstream can tell that answer from the real one. ir-schema §14 #1, #2 and #13 forbid all three for that reason, and this section is where that reason lives: the code and its tests refer here rather than restating it.

**At extraction time**, the Aburi core stops with a fatal error on:

- Multiple Symbols generated with the same ID (e.g., multiple `export default function` in the same file, or CJS `module.exports.default` coexisting with ESM `export default`)
- Two or more `<default>` symbols detected within the same file
- A dropped and a non-dropped symbol colliding on the same ID

The error message is `Symbol ID collision at <file>: <id>`, prompting the user to fix the offending location.

**At the diff entry point**, `buildDiff` checks the same three identities again before the first stage runs, because it is public API: an IR read off disk has been through the integrity checker, but one a caller assembled in memory has been through nothing. A collision raises `DiffError` with code `ir-identity-collision`, naming the side, the collection, the repeated value, and both positions.

The identity pass runs behind a shape gate, and both exist for the same reason. `buildDiff` calls `checkDocumentShape` — invariant #20, and only #20 — on each side first, raising `ir-shape-invalid` named by the record the breach sits in and the field inside it. Without it, every field the diff dereferences crashed with a `TypeError` naming neither: `fingerprint` and `source` during classification (§4), `calls`, `decorators`, `effects` and `rules` during the delta (§5), `components[].roots` in §6.1, and `stats` in the side view §6.2 builds, which reads `stats.skippedFiles` unconditionally. That enumeration is the shape of the class rather than the whole of it, and it is one change to the matcher away from being out of date — which is the argument for a gate that is not scoped to the fields the matcher happens to read. What the gate establishes is what the `IR` brand asserts, so a scope that moved with the matcher would leave a caller's Document conditionally valid. With it in place, the identity pass's own type guards have no live path, and `DiffError` carries the full violation array beside the message so a caller repairing a Document is not made to run the diff once per field.

The entry-point check stops at shape and identity rather than delegating to the whole integrity checker. Most of the remaining rules would make `buildDiff` refuse a Document over something that does not change its answer — #3 (a `component` reference that resolves), #7 (the effect vocabulary) and #15 (the `callResolution` census) are all read by no part of the diff. Note that this argument does *not* extend to every rule. #4 and #12 (a Symbol-shaped dependency endpoint names a declared Symbol) reach the answer through §6.2, which keys a base edge under the head ids of its paired endpoints: a stray endpoint can spell the id another base edge is translated to. The translation refuses that collision itself, with `ir-identity-collision`, so the gate does not need the rule. #19 (Unicode normalisation) changes the answer, because matching compares raw strings and an NFD id on one side misses the NFC spelling of the same name on the other. #11 (array ordering) changes it too, through §5.2: an array delta pairs elements in array order, so when a body moves twenty lines, two same-typed rules written in the other order on one side report one of them as added and removed, where the canonical order reports nothing. Neither is enforced here because the diff has no standing to rewrite its inputs, not because they are harmless — and note that #11 no longer reaches *matching*, which §3.8 makes independent of array order.

### 3.8 Choosing among candidate pairings

Stages 3, 4 and 4.5 each produce a set of possible pairings and have to settle them. `acceptInScoreOrder` sorts the candidates and sweeps once, taking a pairing when neither side has been taken already:

```
sort by (score descending, base.id ascending, head.id ascending)
for each candidate:
  if base and head are both still free:
    accept it
```

Two properties follow, and neither held when each head chose its own best in turn.

**The diff is a function of the two Documents, not of their array order.** `(base.id, head.id)` is a total order on candidates of equal score, because ids are unique within a Document (ir-schema §14 #1) — which §3.7 has `buildDiff` establish before the first stage runs. Without it, equal scores resolve to whichever candidate was enumerated first, and permuting `symbols[]` changes the bytes of `diff.json`.

**Equal means equal as fractions.** Stage 4 sorts on its exact composite (§3.4.3) divided out once, so two composites that are the same fraction are the same number, whichever axes they are made of, and go to the ids. A base that renamed its member, at 3/4 with a signature of 11/12, and one that kept it, at 1 with a signature of 1/2, both score 0.85 for one head, and the lower base id takes it. Summed in floating point they came out `0.8499999999999999` and `0.8500000000000001`, and rounding chose. Stage 3's score is a single quotient of two counts, which already divides out to one number per fraction.

**A better pairing is never passed over for a worse one.** Choosing per head consumed a base the moment some head wanted it, so an earlier head could take the base that was a later head’s exact match — putting one name in the output as an addition and as the source of a move at the same time.

The sweep is greedy, not an optimal assignment: a pairing can still be stranded because both of its partners were taken by higher-scoring ones. That is a deliberate stop — the case that misleads a reader is the *best available* pairing being skipped, and a greedy sweep in score order never does that.

## 4. Status determination

For each matched pair:

```
droppedToggled = base.dropped != head.dropped     // §4.1
pathChanged    = base.source.file != head.source.file || base.id != head.id
apiChanged     = base.fingerprint.api    != head.fingerprint.api
logicChanged   = base.fingerprint.logic  != head.fingerprint.logic
syntaxChanged  = base.fingerprint.syntax != head.fingerprint.syntax
shapeChanged   = (base.fingerprint.shape ?? null) != (head.fingerprint.shape ?? null)

routesChanged  = pathChanged && servesOtherRoutes(base, head)

confidenceChanged = !head.dropped && base.confidence != head.confidence

contentChanged = apiChanged || logicChanged || syntaxChanged || shapeChanged || routesChanged || confidenceChanged

if droppedToggled:
  status = "dropped-toggled"                       // takes precedence over all others
elif pathChanged && contentChanged:
  status = "moved+changed"
elif pathChanged:
  status = "moved"
elif contentChanged:
  status = "changed"
else:
  status = "unchanged"
```

unchanged is not included in the default output (only counted in the summary).

`pathChanged` covers an in-file rename as well as a relocation: any id mismatch in a matched pair means the identifier moved, which DF9 (a method renamed in place) relies on. Stage 1 pairs by exact id, so only a pair a later stage matched can take the id branch; a changed id no stage pairs is a removal and an addition.

`confidence` is compared on its own because no fingerprint reads it. The same code classified less surely — a framework role matched on the identifier alone where an import used to prove it — is something a reviewer has to see, and an `unchanged` pair is never reported, so a confidence change that moved no fingerprint would otherwise vanish. It counts like any other change of its status: toward `summary.changed` and `--fail-on changed` when the Symbol stayed put, toward `summary.movedChanged` and `--fail-on moved+changed` when it also moved. The blast radius can be wide. A plugin may decide confidence from a file-level signal (the Express plugin asks whether the file imports `express`), so deleting one import moves every Symbol that plugin classified in that file at once; and when the two IRs were read off disk rather than scanned in one run, they may come from different plugin versions, whose confidence rules differ for code nobody touched. `--fail-on confidence-changed` gates on this axis alone and takes a threshold (`confidence-changed:>20`); a gate that should ignore it writes the fingerprint axes (`api-changed,logic-changed`) instead of `changed` ([`cli-spec.md`](./cli-spec.md) §6.7). A pair dropped on both sides is exempt (DF18c): of a dropped Symbol, the diff asks a reviewer to read its members alone. `component` is the contrast: it comes from `Component.roots[]` rather than from the code, so a re-rooted package changes it under every Symbol without anyone editing them, and it is recorded on the delta only.

`shapeChanged` is true for a pair dropped on both sides whose members changed, and for a kept pair an interface is merged into whose interface's members changed ([`ir-schema.md`](./ir-schema.md) §5.10); on a kept pair the edit moves `syntax` as well, whose string holds the interface's text. A pair dropped on one side is `dropped-toggled` first. A side without `fingerprint.shape` compares as `null`, so a data model on one side and a Symbol its plugin does not describe on the other is a change, as an interface written with members where the base held an empty function of its name is. It counts like any other change of its status, toward `summary.changed` or `summary.movedChanged`, `--fail-on changed` or `moved+changed`, and `--fail-on shape-changed` gates on this axis alone ([`cli-spec.md`](./cli-spec.md) §6.7). A gate that should leave type changes out writes the other axes (`api-changed,logic-changed`) instead of `changed`.

A base IR written before `shape` existed carries none, so comparing it with a head that does reports every Symbol that declares a data shape as changed, each with members only added, and the report says why beside them ([`markdown-projection.md`](./markdown-projection.md) §6.2). That is a difference in what the two generators record, not in the code, as a difference in plugin configuration is (§9.4); a base scanned by the same release (`aburi diff <base>..<head>` scans both) has none.

`routesChanged` is what tells a file that moved from an endpoint that moved. In a framework that routes by file, `app/api/orders/route.ts` renamed to `app/api/admin/orders/route.ts` holds the same code under the same fingerprints, and every client of `DELETE /api/orders` now gets a 404. `servesOtherRoutes` compares the endpoints the two Symbols serve ([`ir-schema.md`](./ir-schema.md) §5.12) as sets of protocol, method and path, in this reading:

- **A parameter's name is the handler's own**, as in §3.2.1: `/orders/{id}` and `/orders/{orderId}` are one path, and `{name}` and `{name...}` are two.
- **A prefix one side alone could not read is no difference.** `*/orders` and `/api/orders` are one path, since one scan may have read a mount the other's could not ([`endpoint-matching.md`](./endpoint-matching.md) §4). Two paths under `*/` are compared as written.
- **A base that serves nothing is not compared.** An IR written before `routes` existed records none for any Symbol, and so does a release whose plugin declared none, so a base without them says nothing about what it served. A head that serves nothing where the base served something did lose its endpoints.
- **What one side placed nowhere is not compared.** A side whose Symbol carries `unplacedRoutes` ([`ir-schema.md`](./ir-schema.md) §5.12) serves an endpoint its scan found no path for, so a route of the other side that it does not list may be that one. A tRPC router moved to `server/routers/post.ts`, whose root now imports it by an alias the scan cannot follow, has lost no procedure. A route such a side does list is still compared: `/a` that became `/b` changed, whatever else the head placed nowhere, where the base placed all of its own.

A pair that stayed where it was is not compared either. Its endpoints change only with what it is mounted under, a router's `use` or a controller's `@Controller("…")`, which is a Symbol of its own and is reported as its own change. Reporting it again on every handler below would list one edit as many. The change counts like any other of its status, toward `summary.movedChanged` and `--fail-on moved+changed`, and `--fail-on api-changed` counts it too, since the callers of a route are the ones an API change is about ([`cli-spec.md`](./cli-spec.md) §6.7).

What became of the endpoints under such a mount is a question about the two documents and not about any entry, and `@aburi/diff` answers it apart from the diff, for `--fail-on route-removed` and `route-changed`: `removedRoutes` gives the endpoints no head Symbol serves, and `changedRoutes` the pairs, unchanged ones included, that serve one endpoint in place of another. Both read endpoints as above. `diff.json` holds neither, since each is read off the two IRs whenever it is asked for.

### 4.1 Why the `dropped-toggled` status exists

The transition `dropped: false → true` (kept → dropped) or `dropped: true → false` (dropped → kept) is **caused by changes to drop rules or plugin configuration**:

- Adding a stronger DTO-detection rule → many classes become `dropped: true` at once
- Adding a framework plugin turns previously dropped symbols (no decorators) into boundaries → `dropped: false`

In this case the fingerprints inevitably all change (`a..b` → `0..0` or the reverse).
Treating this as `changed` produces the classic false report: **"a DTO rule change alone lists every DTO as api-changed in the API changes section (the highest-severity section)"**.

Treating `dropped-toggled` as an independent status means:

- delta (`apiChanged`, etc.) is **not computed** (always treated as false)
- The Markdown projection stores these in a dedicated collapsed section, "Drop rule changes"
- `--fail-on dropped-toggled` can make it an explicit CI gate

### 4.2 Why the `unknown` status exists

The alternatives were both silence of a kind. Suppressing the entry hides a Symbol that may genuinely have been deleted; keeping `removed` and adding a flag beside it shows an API deletion to every reader that does not know to look for the flag — including `--fail-on removed`, which is the reason the phantom mattered. A status of its own makes `--fail-on removed` mean what it says and gives a strict pipeline `--fail-on unknown` to catch the case where the answer is missing on **one** side.

A removed duplicate (§3.5.2) does keep `removed` and add a field beside it. There the status is true: the Symbol is gone, and a reader that misses the field reads a deletion that happened. Here the status would be false, and a reader that missed the flag would read a deletion nobody saw.

It does not catch the case where both sides lost the same file, and no status could. `unknown` is derived from the matcher's leftovers, and a file skipped in both revisions contributes Symbols to neither document, so there is no leftover to carry a status at all. That loss is reported at document level instead — see §6.3.

## 5. Delta computation (changed / moved+changed only)

Compute per-field "what" changed:

### 5.1 Fingerprint axes

```
delta.apiChanged    = base.fp.api    != head.fp.api
delta.logicChanged  = base.fp.logic  != head.fp.logic
delta.syntaxChanged = base.fp.syntax != head.fp.syntax
```

If all three axes changed: "implementation, contract, and meaning all changed".

```
delta.shapeChanged  = (base.fp.shape ?? null) != (head.fp.shape ?? null)
```

`shapeChanged` is optional in the schema only so a diff written before it existed stays valid; a current writer always emits it, `false` included, as it does `confidenceChanged` (§10.1). The members that moved are §5.7.

```
delta.routesChanged = (base.file != head.file || base.id != head.id) && servesOtherRoutes(base, head)    // §4
```

`routesChanged` reads no fingerprint: a route a file's path spells is not in the Symbol's code. It is optional in the schema on the same terms as `shapeChanged`, and always emitted. The routes themselves are on `before` and `after`.

### 5.2 Array diff (rules / effects / calls / decorators)

For each array, **three kinds of delta** are computed:

- `added[]`: elements in head but not in base
- `removed[]`: elements in base but not in head
- `modified[]`: elements present in both but with differing content (e.g., a rule where only `condition` changed), each as the head holds it. `modifiedFrom[]` holds the base element each was paired with, in the same order

Element identity criteria — the key that makes two elements *candidates*; choosing among
several candidates is §5.2.0:
- Rule: `(type)`; an edited one is paired within ±2 lines of where it sat in its Symbol (§5.2.1)
- Effect: `(id, target)`, with no line window at all
- Call: `(target)`, as the head writes it where a name in it was renamed, or the callee where the
  diff paired it under another name; an edited one is paired within the line window
- Decorator: `(name)`; an edited one is paired within the line window (§5.2.2)

An element whose content is unchanged has no line window in any array: it pairs with its
counterpart however far the body moved (§5.2.0).

A Symbol id in a base element is read as the id the pairing (§3) gave that Symbol in the head: a
call's `resolved`, and each entry of an effect's `derivedFrom`. The call to a function that moved
file or was renamed beside it still resolves to that function, so it is no change of the caller,
as §6.2 reads the edge it draws. A rename changes the call's `target` too, so a call to a renamed
function pairs by its callee and its `target` is not compared: `computeTotal()` that became
`computeFinal()` with the function it calls is the same call. Where the callee kept its name, a
`target` that changed is a change of the caller (`total()` for `billing.total()`). A call that now
resolves to another Symbol, or to none, is one. A call's `passed` ([`ir-schema.md`](./ir-schema.md)
§10) is not compared: `xs.map((x) => save(x))` rewritten as `xs.map(save)` runs the same `save`.
A call can hold a renamed name ahead of its callee, one the caller declares: a call through a
parameter (`repo.save()` that became `store.save()` with the parameter), a field of its class
(`this.repo.save()`) or a member read off `this`. The renames §5.8 finds evidence of are read in a
base `target` as they are in a rule, so that is the same call too, whether or not the pair's logic
changed. A local variable has no declaration in the IR, so a call through one that was renamed is a
call lost and one gained: `client.query()` that became `replica.query()` reads exactly that way.
`modifiedFrom` and `removed` hold the base element as the base wrote it.

A rule's content is its `condition`, `what`, `expr`, `loopKind` and `given` ([`ir-schema.md`](./ir-schema.md)
§8.3), so a guard whose condition reads as it did and whose constant was given another value is one rule
`modified`.

An effect's content is its `plugin`, its `confidence`, `propagated`, its `derivedFrom` as a set, its
`clauses` ([`ir-schema.md`](./ir-schema.md) §9.6), so a `deleteMany` whose `where` lost `userId` is one
effect `modified`, and the `protocol`, `method` and `path` of the request it sends ([`ir-schema.md`](./ir-schema.md) §9.5), so
`fetch` sending `POST` where it sent `DELETE`, or to `/api/archive/*` where it sent to
`/api/invoices/*`, is one effect `modified`. The clauses and the request are compared as the IR holds them, which is
how `logic` hashes them, so the two cannot disagree. `derivedBy` is evidence text, and a request's
`servedBy` follows the routes other Symbols declare, so neither is compared.

Every line this section compares is an **offset**: the element's `line` less its own Symbol's
`source.startLine`, so a base element and a head element are measured from the first line of the
base and the head Symbol respectively. A propagated effect, which has no line, sits at offset 0 on
both sides.

##### 5.2.0 Choosing among elements that share a key

A key does not identify one element. A Symbol routinely holds two `guard` rules, two calls to
one target, two `@Get` — so which base element a head element takes is a choice.

It is made in passes, and each pass chooses a **set** of pairings rather than one at a
time:

```
for admissible in [exact, renamed, near]:
  exact(b, h)   = same key and content equal
  renamed(b, h) = both calls, to one callee the head names anew
  // a base call's key is its target with the renames of §5.8 written in
  near(b, h)    = same key and |b.offset - h.offset| <= lineFuzz
  for each key, take the best set of admissible pairings over its elements still free, where
    - the pairings do not cross: i1 < i2 implies j1 < j2
    - more pairings beats fewer
    - among sets of equal size, less total |b.offset - h.offset| wins

unpaired head -> added
unpaired base -> removed
paired, contents differ -> modified   (the head element), modifiedFrom (the base element)
```

The first pass is what makes the answer readable. An element nothing touched has an exact
counterpart, so the pass that only considers exact counterparts claims it before an edited or
deleted neighbour can; whatever is left over is then paired by proximity, which is where a
genuine edit lands.

**Why the exact pass has no line window.** Non-crossing, below, is what stops an element from
pairing with one it was never beside. A window on the exact pass would add a refusal of exactly
the case that pass exists for. A function that moved
14 lines down its file with nothing edited — one guard inserted above it is enough — would
otherwise lose every pairing it had, and each call and rule would come back as one `added`
and one `removed`, listed under both headings with only the line suffix to tell them apart.
Distance stays in the pass as the tie-breaker of the score, which is where it ranks two
otherwise equal sets. The window belongs to the last pass: once the contents disagree,
proximity is the only evidence that two elements are one edited element rather than a
deletion and an unrelated insertion that share a key.

The window did one other thing, and dropping it gives that up: it stopped a *distant* exact
counterpart from outranking a *near* edit. With base `guard@10 "!x"` and head `guard@11 "!y"`,
`guard@60 "!x"`, the exact pass pairs `!x` with its copy fifty lines down, so `!y` has nothing
left to be an edit of and reads as added, where the window used to report `!y` modified and `!x`
added. Likewise base `!a@10`, `!b@20` against head `!b@10`, `!c@20` reads as `!a` removed and
`!c` added rather than two edits. Both readings are defensible, and this one is what the first
pass promises: an element nothing touched is claimed by its own counterpart before an edited
neighbour can take it. The trade is lopsided in its favour — a body that moved is the ordinary
case, and a near edit beside a far identical copy the unusual one.

**Why non-crossing, and only within a key.** ir-schema §14 #11 orders these arrays by line, so
`i < j` means element `i` sits above element `j` in the file. Two pairings of one key that
crossed would have an element move above another of its key that it was below — not a line
shift but a different element. Elements of different keys are never candidates for each other,
so their relative order identifies nothing: a call to `scan` that moved below a call to `mkdir`
is still the call to `scan`, and holding it to the order of every other call would report it
as added and removed. The constraint is also what makes the best set reachable by a suffix
recurrence rather than by a general assignment algorithm, and what settles ties: between two
otherwise indistinguishable candidates the one that keeps the pairings in order is the one
taken.

**What the best set costs.** The recurrence is over the pairings that leave few elements of the
shorter side unpaired, and is widened only until the best set it finds leaves no more than that: a
set outside it would leave more. A seed script of 6,000 writes to one target that lost one is so
compared in a few cells an element rather than in 36 million.

**Why a set and not one element at a time.** A greedy pass takes the pairing in front of it,
and a nearer pairing can cost a farther one its only partner:

| base | head | first key hit | nearest line, greedy | this rule |
|---|---|---|---|---|
| `guard@1 "!user"`, `guard@3 "!invoice"` | `guard@3 "!invoice"` | removed **and** modified `!invoice` | removed `!user` | removed `!user` |
| `guard@1 "!a"`, `guard@2 "!b"` | `guard@2 "!a"`, `guard@3 "!b"` | nothing | modified `!a`, modified `!b` | nothing |
| `guard@1 "!a"`, `guard@2 "!b"` | `guard@3 "!c"`, `guard@4 "!d"` | modified `!c`, modified `!d` | modified `!c`, added `!d`, removed `!a` | modified `!c`, modified `!d` |

Row 1 is a deleted guard: taking the first key hit inside the window let the surviving guard
claim the deleted one's slot, so an untouched element was reported as `removed` and `modified`
at once, under contradictory buckets, and the element actually deleted appeared nowhere.

Row 2 is two guards shifted down a line together with nothing edited — the noise the exact
pass exists to suppress, which pairing by proximity alone reintroduces.

Row 3 is the same shift where both guards were also *edited*, so the exact pass has nothing to
claim and the whole block is the second pass's. Greedily, the first head element is nearest
the **second** base element; claiming it strands the other head outside the window, and two
edits come back as an edit, an add and a remove. Choosing the pair of pairings together costs
more total movement and reports two edits, which is the right answer.

**What is not promised.** The result depends on the order of the arrays, and cannot not: it
pairs by line, and #11 is what fixes that order. Reversing an array produces a different
answer — and a non-canonical Document. §3.8 achieves order-independence for Symbol pairing
because ids give it a total order that comes from content; §5.2 has no counterpart, and
§3.7 records the distinction.

**Why offsets and not file lines.** A Symbol whose file gained a function above it moves down
the file whole, and every element in it moves with it. Measured in file lines, the near pass then
saw an edited guard thirty lines from its predecessor and reported a deletion and an unrelated
insertion; over 45 of Aburi's own pull requests, 595 of the 699 changed Symbols had shifted in their file, and
298 removed and added pairs in them were edits the window refused only for that reason. Measured
from the Symbol's first line, the edit sits beside its predecessor, as it does in the code. Lines
inserted inside the body, above the element, still move its offset, and that is the movement the
window is for.

##### 5.2.1 Rationale for line fuzz

Line fuzz decides one question: whether an edited element is the same element as the one it
replaced. A guard whose condition changed from `!user` to `!admin` one line lower is an edit
and reads as `modified`; the same pair forty lines apart is more likely a deletion and an
unrelated insertion, and reads as `removed` and `added`. By default a difference of up to ±2
lines between the two offsets (§5.2) is tolerated for this; beyond that the two are treated as
distinct elements.

It does not decide whether an *unchanged* element survived. That one is paired by the exact
pass (§5.2.0), which has no window, so a body that moved any distance reports nothing for the
rules, calls and decorators it kept.

The window defaults to `2` and is not an `aburi.json` setting, because it changes only how an
edit reads, never which Symbols changed. A caller of `@aburi/diff` can pass another value through
`DeltaOptions.lineFuzz`, whose docblock states what it accepts. `0` pairs an edit only with an
element on the same line; it does not stop an unchanged element from pairing.

However, fingerprints themselves contain no line information (D4 §4), so line fuzz is **for delta display only**. It does not affect fingerprint equality checks.

##### 5.2.2 Handling of arguments and receivers in Decorator deltas

Decorators are identified by `(name)`, but differences in `arguments` and `qualifier` are shown in the delta, each side as recorded ([`markdown-projection.md`](./markdown-projection.md) §6.2):

```
- decorator modified: `@Post("/invoices")` → `@Post("/invoices/v2")`
- decorator modified: `@UseGuards(AuthGuard)` → `@UseGuards(AuthGuard, RoleGuard)`
```

`arguments` is combined with line fuzz for the modified determination:
- Same name + within line fuzz + differing arguments → modified
- Same name + within line fuzz + differing `qualifier` (the receiver: `@nest.Post` → `@tsed.Post`, or a receiver gained or lost) → modified. The api fingerprint hashes the normalized `raw`, which quotes the receiver, so a receiver edit moves that fingerprint, and a delta that ignored it would leave the move unexplained
- An absent `qualifier` compares as absent. Two Documents written before the field existed report nothing, but a base stored by such a producer and diffed through `--base` against a head that carries the field reports each qualified decorator as modified, once. `aburi diff <base>..<head>` re-scans the base with the head's producer, so it never meets this case
- `raw` itself is never compared: `(name, qualifier, arguments)` is its structured decomposition, and comparing the quoted text would report a reformat as an edit
- `boundary` is not compared either: plugins derive it rather than the source writing it, so a flip would show as a modified decorator that reads the same on both sides. A boundary flip still moves the api fingerprint with nothing in the decorator delta to explain it; how to show it is a display question of its own
- A same-name pair further apart than the line fuzz is not paired by the near pass, so a receiver edit that also moved that far reports as `added` + `removed`, as a changed argument list does
- Same name + same arguments + same qualifier + only line differs, by any distance → implicitly the same (not shown in the delta)

##### 5.2.3 `modified` determination for Component diffs

Components have no `modified` (only the three states added / removed / changed).
Inside `changed`, delta fields indicate the differences via the booleans `rootsChanged` / `publicApiChanged` / `frameworksChanged`, and `publicNames` lists the names its entry points gained, lost or lead elsewhere (§6.1.1). For each field that actually changed, the **full before/after arrays are emitted** (no per-element modified diff — output is field-granular):
```
Component changed: billing
  roots: ['apps/billing'] → ['apps/billing', 'packages/billing-domain']
  frameworks: [] → ['nestjs']
```

##### 5.2.4 Effects that appear in another order

```
delta.effectsReordered = LCS(local(base), local(head)) < shared(local(base), local(head))
```

The `logic` fingerprint reads locally detected effects in source order ([`fingerprint.md`](./fingerprint.md) §4.7), so swapping two writes moves it. A pure reorder pairs every effect with its counterpart, though, and `delta.effects` holds nothing, so without this flag the Symbol reports a logic change with no detail and `--fail-on logic-changed` trips with nothing in the report to say why.

`local(side)` is the sequence `logic` hashes for that side's locally detected effects: each one's target, its clauses and the request it sends, canonicalized as the fingerprint reads them ([`fingerprint.md`](./fingerprint.md) §4.1), in the order the IR holds them. The two sequences are compared as middleware lists are (§5.6): `effectsReordered` is true when their longest common subsequence is shorter than the entries they share as multisets, so it is true exactly when the order `logic` reads moved. An effect added or removed between the others is not a reorder, and one that moved past a repeat of another target is (`[save, emit, save]` → `[save, save, emit]`). Two effects on one target that trade places, whatever their ids or plugins, are not a reorder, since `logic` reads the same sequence, unless they name different clauses or send different requests; two targets that trade places while one's id changes are, and the id change is named as an effect removed and one added beside it. An effect whose clauses or request changed as it moved is not an entry both sides share, as one whose target changed is not: `[fetch POST /a, prisma.save]` → `[prisma.save, fetch DELETE /a]` names the `fetch` effect `modified` and sets no flag, and the modified line is what explains the logic change. Propagated effects are left out: the fingerprint reads their targets sorted and once each, so their order moves nothing.

Source order is the order effects run in only for calls written one after another ([`fingerprint.md`](./fingerprint.md) §4.7). So the flag, like `logic`, is set by `x.save(y.publish())` → `const r = y.publish(); x.save(r)`, which keeps the order they run in, and not by `x.save(y.publish())` → `x.save(); y.publish()`, which changes it.

`effectsReordered` is optional in the schema only so a diff written before it existed stays valid. A current writer always emits it, `false` included (§10.1). The orders themselves are on `before` and `after`.

##### 5.2.5 Rules that moved

```
delta.rulesMoved = [{ before, after }, …]     # [] when the order `logic` reads did not change
```

The `logic` fingerprint reads rules in order too ([`fingerprint.md`](./fingerprint.md) §4.4): a banned admin gets another answer when the check for admins is put above the check for bans. An unchanged rule is paired with its counterpart, by the exact pass and, for one that passed another of its own type, by the near pass within the line window (§5.2.0), so a pure reorder leaves `delta.rules` empty, as it leaves `delta.effects` (§5.2.4). A Symbol can hold many rules, so rather than a flag and both orders, the diff names the rules that moved:

```
reads(rule)  = the rule as `logic` hashes it (fingerprint.md §4.1)
if LCS(reads(base.rules), reads(head.rules)) == shared(reads(base.rules), reads(head.rules)): []
was, now     = the base and the head rules §5.2.0 paired, in source order
stayed       = LCS(reads(was), reads(now))
rulesMoved   = each rule of now outside stayed, in order,
               with the first rule of was outside stayed, not yet taken, that reads alike;
               a rule of now with no such rule is left out
```

The comparison on the second line is the one that leaves `effectsReordered` and `middleware.reordered` false, so a rule added or removed between two others moves none, nor does dropping one of two equal rules around a third. What is left out of the longest common subsequence is the fewest rules whose move accounts for the change: of `[guard banned, throw, guard admin, return]` → `[guard admin, guard banned, throw, return]` it is `guard admin` alone. An edited rule that also moved is `modified` and is not repeated here, since that already explains the change; nor is a rule that passed another of its own type by more than the line window, which §5.2.0 leaves as `removed` and `added`.

An object constant's keys and an enum's members are `value` rules, which `logic` reads in order for the reason [`fingerprint.md`](./fingerprint.md) §4.4 gives, so a key that moved is reported the same way. Its order means less to most readers than the order of two guards, but `--fail-on logic-changed` trips on both, and the report has to say on what.

`rulesMoved` is optional in the schema only so a diff written before it existed stays valid; a current writer always emits it, empty included (§10.1). `modifiedFrom` is written wherever `modified` is not empty, so where `modified` holds something its absence means the writer predates the field (§10.1).

### 5.3 signature delta

```
delta.signature = {
  inputs: { added: [...], removed: [...], modified: [...] },
  outputs: { added: [...], removed: [...], modified: [] },
  throws:  { added: [...], removed: [...], modified: [] },
  asyncChanged: bool,
  generatorChanged: bool,
  receiverChanged: bool,                                          // only when a side has a receiver
  typeParametersChanged: bool,
  overloads: { added: [...], removed: [...], reordered: bool }   // only when a side is overloaded
}
```

If both signatures are null → delta.signature = null.

Inputs pair by name, in one non-crossing assignment over the whole list (§5.2.0), and of two with one name (`_`) the one that did not change is the one kept. An input put in front of the others is so the one input `added`, and one that changed places with another is `removed` and `added`: the order is what a positional caller depends on. Which inputs an added or removed one shifts can be read off `before` and `after`, and the Markdown names the first ([`markdown-projection.md`](./markdown-projection.md) §6.2.1). A paired input is `modified` when its `type`, `optional`, `rest`, `modifiers` or `decorators` differs — everything the api fingerprint reads about it ([fingerprint.md](./fingerprint.md) §3.1) — so a parameter that turns optional or rest, or a parameter property whose modifier changes, is named in the delta that explains the `api` change. An absent `optional` or `rest` compares as `false`, and absent `modifiers` or `decorators` as an empty list. `decorators` compare in any order, since the api fingerprint sorts them, so a parameter whose decorators were only reordered is not `modified`. `type` compares as it is written: a parameter whose type differs in the name of a callback's parameter alone is `modified`, though that moves no `api`, so the entry of a change that moved the syntax alone says what was renamed.

`receiverChanged` says that the two sides take the value they are called on differently ([`ir-schema.md`](./ir-schema.md) §7), a method that gained or lost its receiver included. The key is absent where neither side has one, which is every signature of a language that declares none, and in a diff written before receivers were recorded.

`overloads` compares the overloads each side declares ([`ir-schema.md`](./ir-schema.md) §7) as whole signatures: `added` holds those only the head declares and `removed` those only the base does, each counted as often as it is written, so a retyped overload is one of each, and so is one whose parameter was renamed, though the rename alone moves no `api`. `reordered` says that the ones both sides declare run in another order. A signature is compared on what an input is compared on, its outputs, its throws in any order, its flags, its receiver and its type parameters. A signature that appeared or went brings its overloads whole. The key is optional, so a diff written before it existed stays valid.

### 5.4 component / visibility / confidence delta

```
delta.componentChanged = base.component != head.component
delta.visibilityChanged = base.visibility != head.visibility
delta.confidenceChanged = !head.dropped && base.confidence != head.confidence
```

A pair dropped on both sides is exempt from the last as it is in §4, so a type whose members changed does not report a confidence that would have been nothing alone (DF18c1).

`confidenceChanged` is optional in the schema only so a diff written before it existed stays valid. A current writer always emits it, `false` included, so a reader can tell "unchanged" from "this writer could not say" (§10.1). The values themselves are on `before` and `after`.

A Component change means "responsibility relocation", so the diff report emphasizes it. A Symbol that moved into another Component and changed in nothing else has no delta to say so, and is the most ordinary relocation there is, so a `moved` entry carries `componentChanged` itself, on the terms of §10.1: always written, `false` included, and absent only from a diff written before it existed. A Component change alone, with no move, is no entry: the boundary was redrawn, and §6.1 reports it.

### 5.5 export name delta

```
delta.exportedAs = { added: [...], removed: [...], modified: [] }
```

The names the module exports each side under ([fingerprint.md](./fingerprint.md) §3.8), compared as a set: `export { handler as GET }` becoming `export { handler as GET, handler as DELETE }` gives `added: ["DELETE"]`, and `export default function Page` becoming `export function Page` gives `added: ["Page"], removed: ["default"]`. A name is a string with nothing else to differ in, so `modified` stays empty. The api fingerprint leaves the names out when they are the declaration's own name alone; the delta compares them whole, the own name included, so it says which name an export gained or lost wherever the fingerprint moved for it, and a declaration that stops being exported names the export it lost beside its visibility change. A renamed declaration exported under its own name records both, `removed: ["isAdminUser"], added: ["canAdministerSite"]`; the Markdown leaves that pair to its name row ([`markdown-projection.md`](./markdown-projection.md) MP17d). The key is emitted unconditionally, empty included (§10.1).

### 5.6 middleware delta

```
delta.middleware = {
  added:     [...],   // names the head holds more often than the base, in head order
  removed:   [...],   // names the base holds more often than the head, in base order
  reordered: bool     // the names both sides hold run in a different order
}
```

Present when either side's Symbol carries `middleware` ([`ir-schema.md`](./ir-schema.md) §5.8), the two lists being equal included, and absent when neither does, so a reader can tell "unchanged" from "nothing to compare". A side without the key compares as an empty list, so a route that loses its last middleware reports it removed.

The lists are compared as multisets of names, not by position: removing the first of three middleware is one removal, not three changes. Where a name repeats, its earlier occurrences are the ones paired. `reordered` is true when the longest common subsequence of the two lists is shorter than the names they share. The lists themselves are on `before` and `after`, which is where the report reads the order from.

A changed middleware is a removal and an addition: `requireRole("admin")` → `requireRole("user")` removes one name and adds the other, as `cors({ origin: "https://app.example.com" })` → `cors({ origin: "*" })` does. A name is the whole of what the IR records about an entry, so there is nothing for a `modified` bucket to say that the two rows do not.

### 5.7 shape delta

```
delta.shape = {
  added:    [ { name, text }, ... ],              // members only the head holds
  removed:  [ { name, text }, ... ],              // members only the base holds
  modified: [ { name, before, after }, ... ]      // one name written otherwise
}
```

Present when either side's Symbol carries `shape` ([`ir-schema.md`](./ir-schema.md) §5.10), the two lists being equal included, so a reader can tell "unchanged" from "neither side declares a data shape"; absent otherwise. A side without the key compares as an empty list, so a declaration that stops being described reports every member removed.

The members pair in two passes, as the array deltas of §5.2 do, with the name as the key and no line to fuzz by:

1. A member pairs with a member of the other side holding the same `name` and `text`. Where several hold one pair of strings, they pair in their order, and the extra ones on either side are left.
2. The members still left pair by `name`, in their order: each such pair is `modified`, its base `text` as `before` and its head `text` as `after`.

What remains is `added` from the head and `removed` from the base. `amount: number` becoming `amount?: number` is one `modified` member; a union constituent edited (`"draft"` to `"drafted"`) is a removal and an addition, since a constituent's name is its text. Each bucket is in the order the members are held, by (`name`, `text`), `modified` by `name` and then its `before`. The fingerprint hashes the lists, so a pair whose lists differ has `shapeChanged` set and an entry in some bucket. The one `shapeChanged` with every bucket empty is a data model of no members (`interface I {}`) on one side and a Symbol its plugin did not describe on the other, which the report writes as a note ([`markdown-projection.md`](./markdown-projection.md) §6.2).

### 5.8 Logic changes a rename accounts for

```
delta.logicRenames = [{ kind, from, to }, ...]   // empty unless logicChanged
```

`logic` hashes the names a body is written with ([`fingerprint.md`](./fingerprint.md) §4.6.1), so renaming a field moves the `logic` of every method that reads it: `if (this.storedCats.length === 0)` and `if (this.cats.length === 0)` are two conditions. `logicRenames` lists the renames that alone account for a pair's logic change, which the report then files apart from the Logic changes ([`markdown-projection.md`](./markdown-projection.md) §6.2) and `--fail-on logic-changed` leaves to `logic-changed:renamed` ([`cli-spec.md`](./cli-spec.md) §6.7).

**The renames the diff knows of.** A name counts as renamed only on evidence of a declaration, never because one body reads a new name where it read an old one: `if (isAdmin(user))` → `if (isOwner(user))` reads exactly that way and is a change of which function decides.

| `kind` | Evidence | Read as | Where |
|---|---|---|---|
| `symbol` | A pair any stage made (§3) whose qualified names end in different segments, both identifiers | `this.<name>` for a class member; the bare name for a top-level Symbol | A member: the members of its class with its `static`-ness, the two classes paired. A top-level Symbol: a pair that calls it by name on both sides, where every base call whose target leads with `<from>` resolves to its base Symbol or a member of it, every head call whose target leads with `<to>` to its head Symbol or a member of it, and neither side's signature binds either name as a parameter, a receiver or a destructured binding |
| `symbol`, called as a member | The same pair | `<name>` after a `.`, `?.` or `::` where it is called: `repo.<name>(id)`, `Repo::<name>(id)`, `utils.<name>()`, type arguments before the call aside | A pair that calls it on both sides, where every base call whose target ends in `<from>` resolves to its base Symbol and every head call whose target ends in `<to>` to its head Symbol |
| `field` | A class's data member, which is no Symbol, so no stage pairs it. The class's `fields` ([`ir-schema.md`](./ir-schema.md) §5.11), or the `shape` of a type that is a data model, as a Go or a Rust struct with methods is, declare `<from>` in the base alone and `<to>` in the head alone, both with one `static`-ness, the two declarations alike token for token but for the name. Across the members of the class with that `static`-ness, the class Symbol itself included, no head member reads `this.<from>` and no base member reads `this.<to>`; no member Symbol of the class is named either name on either side; and wherever a rule text, a local effect target or a call target the two sides of a member hold in the same place differs in names alone, `this.<from>` lines up with `this.<to>`, and neither lines up with any other name | `this.<name>` | The members of that class with that `static`-ness, the two classes paired |
| `parameter` | An input at one position of both sides' signatures, which have as many inputs, of one `type` as §3.4.2 compares two, `optional` and `rest`, neither destructured, under two names; or the two sides' `receiverName`s, where both sides' `receiver`s are alike | The bare name | That pair alone |

A name is read as written in a rule's condition, `what`, `expr` and `given`, an effect's target and a middleware entry, outside string and template text and outside a regular expression literal; a `/` after an operand divides, and anywhere else opens one. A call's target is read the same way, as a field's evidence and to tell a call through a renamed name from another call (§5.2). `this.<name>` is a member read off `this` itself (`this.items`, `this?.items`, `this.#items`), not off a member of it or off anything else, so `shelter.storedCats` is not read: nothing in the IR says which object `shelter` is. In a method whose signature carries a `receiverName` ([`ir-schema.md`](./ir-schema.md) §7), the value is read by that name in place of `this`, on each side by its own: `self.items` in Rust, `s.items` under `(s *Store)` in Go. A bare name is one no `.` comes before, outside an object's key. An object's shorthand property (`{ items }`) is a key as well as a name, so renaming it renames the key.

**Accounting for a pair.** For a pair with `logicChanged`, the renames that apply where it sits and whose `from` its base reads are taken. A name renamed two ways there, or two names renamed into one, is taken in neither. Then:

1. If the base already reads a rename's `to` in the way it is read, or reads its `from` or `to` as a shorthand property where the rename reads a bare name, `logicRenames` is empty: the rewrite would merge two names, or rename a key.
2. The base's rules, effect targets and middleware are rewritten, each `from` read in its way written as its `to`, and compared with the head's as the `logic` fingerprint reads them (`fingerprint.md` §4.1): rules in order, each its three texts after the rewrite and every other part the fingerprint hashes of a rule as it is; effects and middleware through the fingerprint itself.
3. Equal, `logicRenames` lists the renames taken, ascending by `from`, then `to`, then `kind`. Otherwise it is empty, and the logic change stands as it is.

A rule string cut at its limit (ir-schema.md §8.2) is all `logic` reads of it, so the head's must be read whole off the rewritten base. Where the head is cut, the rewritten base begins with what the head shows: a rename that lengthens the text moves the cut, and the head's part is still all the base's. Where the head is whole, the base must be whole too and rewrite to it exactly. A rename that shortens a cut text pulls into the head's part what the base never showed, and the change stands.

**What it does not reach.** Each is a logic change no declaration in the IR accounts for, or one whose reading the IR cannot place:

- a local variable: no Symbol or signature declares it, so a renamed one cannot be told from a body that reads another variable
- a Symbol read through a namespace (`utils.countAll`), a static member through its class (`Shelter.create`) or a method off a value (`repo.find`) without a call to it (`cats.map(utils.countAll)`), or where a call of another Symbol of its name stands beside it: the reading is a member of a name, which could be any object
- a top-level Symbol read without a call to it, such as a constant, or one whose calls under its name do not all resolve to it, as where a parameter or a local of that name shadows it
- a field of a class whose language plugin declares no `fields`, and one no declaration names, such as a JavaScript class that only assigns `this.cache` in its constructor
- a rename the matcher did not pair: a function whose body changed too far for §3.3 and §3.4 comes out removed and added, and its callers' logic changes stand
- a data field of an object literal, and of a class whose two sides the matcher did not pair
- a Symbol a namespace or a function owns, read by the bare name its own body binds: the diff binds a bare name to a top-level Symbol alone

A pair whose `logicChanged` is false always has an empty list. The key is emitted on every delta, empty included (§10.1).

## 6. Component / Dependency diff

Not only Symbols but also Components / Dependencies are diffed, in separate arrays.

### 6.1 Component diff

```
componentDiff = {
  added:   [Component],         // head only
  removed: [Component],         // base only
  changed: [{
    before: Component,
    after:  Component,
    delta: { rootsChanged, publicApiChanged, frameworksChanged, publicNames }
  }]
}
```

Component identity is `id`. **Which fields make a Component `changed` and which fields the
`delta` summarises are two different questions**, and answering them with one list is a bug this
document once invited: a Component is `changed` when *any* field differs, while the booleans of
`delta` name only the three axes a reviewer scans for architectural movement.

Reading the three booleans as the definition of change means a renamed component, an added
language, or a new description produces `componentsChanged: 0` and an empty `changed[]` — and
with no entry there is not even a before/after pair for the Markdown layer to render. The delta
needs no fourth boolean to fix that: `changed[]` already carries `before` and `after`, so a
consumer renders a name change by comparing them, and an entry whose three booleans are all
`false` is well-formed and means "something outside those axes moved".

Comparison is over the whole record but for `publicModules`, which is compared name by name
(§6.1.1), so a field added to `v1` later counts without this section being revisited, and two
spellings of "no value" are reduced to one before it: a `description` that is `null` compares equal to an absent key, and a `publicApi` / `frameworks` that is `[]`
compares equal to an absent key.

Those two rules are scoped to the fields that license them, not to a class. `description` is
Class A (ir-schema.md §1.1), where a reader MUST treat an absent key as `null`. `publicApi` and
`frameworks` are Class B, whose *own* writer rule is "omitted when empty" — which is what makes
`[]` a non-conforming spelling of absence. Class B does not say that in general: §1.1 is explicit
that there "absent" and "empty" are different facts, with `stats.lspEnrichment.hintsRejected` as
its own counterexample. So the one future shape that forces a revisit here is a Class B
`Component` field whose *presence* is the information — dropping that by shape would swallow a
real difference. `publicModules` is one, and §6.1.1 reads its presence. Every other new field
compares as written, which is the case that needs nothing.

#### 6.1.1 Names the entry points export

```
delta.publicNames = [{ file, baseFile?, before?, after?, newSymbols?, unread? }, …]
```

A Component's `publicModules` ([`ir-schema.md`](./ir-schema.md) §4.1) are compared by name, once the
Symbols are paired: `before` alone is a name lost, `after` alone one gained, and both one that leads
elsewhere or is exported as something else. A Component with an entry here is `changed`, whatever its other fields say, and
`publicModules` counts toward that in no other way.

**Which modules are compared.** A module of the base is compared with the head's at the same path,
else with the one git renamed it to. An entry point left over on each side, where each has only one,
is compared with the other: a package that moves `src/index.ts` to `src/main.ts` and its manifest with
it is imported as it was. More than one left over are compared as a set, each side's names together,
so a name is lost only where no entry point left over exports it; where several export one name, as
each may a `default`, those that lead alike are matched first. An entry point the other side found and
did not read is no such entry point: it is compared with nothing, and its names are `unread`. A module
is an entry point where `publicApi` names or matches its file ([`ir-schema.md`](./ir-schema.md) §4),
whichever modules export it whole as well, itself included. A module public only because
another exports it whole (`export * as db`) is compared with the module that name leads to on the
other side. Where there is none, its names are not listed one by one: the name that led to it is gone,
and says as much.

**When a name leads elsewhere.** The Symbols it leads to are compared through the pairs the matcher
made, so one that moved to another file is the same Symbol. A package is compared by its specifier, a
file by its path or the one it was renamed or paired to, and a name taken from either by `member`.
`typeOnly` on one side alone is a change: a class exported as a type alone can no longer be
constructed. It is none where the other side's name leads to types alone, which carry no `typeOnly`:
an interface exported as a type that becomes a class is still a type to its importers. A name one side
could not follow to anything is not compared with where the other leads.

**What a star export of the same module gives.** `export { z } from "zod"` and `export * from "zod"`
both let an importer write `z`, so where one takes the other's place, `*` is gained or lost and `z` is
neither. It is where the star passes the name on no longer: `default`, a name the entry point renames,
or a value where the star gives types alone.
`file` is the module's path in the head, and the base's where the head has no such module; `baseFile` is
written where the two differ.

**What counts as an API change.** Every entry but two kinds. The report counts them in its Summary
and `--fail-on api-changed` counts them beside the Symbols (`changesPublicApi` of `@aburi/types`
answers for both):

- `newSymbols` marks a name gained with every Symbol it leads to, none of which the matcher paired. It
  is those Symbols' addition, which `added` counts, and a feature that exports what it adds breaks
  nobody. A module exported whole under a new name is read so through every name it exports. A name
  gained that leads to a Symbol the base held is an entry like any other: what was internal is now
  something importers rely on.
- `unread` names the files a side did not read that the name may come through: a star export of one it
  found and skipped (`stats.skippedFiles`), an entry point that is one or, for a name that leads
  elsewhere, the file it leads to. For an entry point left over, it names as well what it may have
  become: an entry point the other side alone has and skipped, and built output there of which the scan
  found no source (`dist/index.mjs`), where it is named as the entry point is (`src/index.ts`) or that
  side read no entry point at all. Other new output says nothing of a name that is gone. The comparison says nothing about such a name, as `unknown` says nothing of a Symbol (§3.5.1).

A side with no `publicModules` cannot be compared: the document predates the field, or the Component
declares no `publicApi`. `publicNames` is then `[]`, as it is where nothing changed. A side whose list
is `[]` can: it has no entry point the scan read, so a package whose only one was deleted lost every
name it exported. A Component on one side alone is in `added` or `removed`, and its names are not listed.

The entries are sorted by `file`, then by name, package and file led to. The key is emitted on every
`changed` entry, empty included (§10.1).

### 6.2 Dependency diff

```
dependencyDiff = {
  added:   [Dependency],
  removed: [Dependency],
  unknown: [{ dependency, absentFrom, lostFiles }]   // §6.2.1
}
```

Dependency identity is judged by (from, to, via). Changes to direction / effect are treated as an added+removed pair (no modified needed).

A base edge is keyed under the ids the Symbol pairing gave its endpoints: an endpoint the base wrote as the `before` of a `moved`, `moved+changed`, `changed` or `dropped-toggled` entry is read as that entry's `after` id — the translation `φ` that [`slice-view.md`](./slice-view.md) §5.1 applies to base call edges. A Symbol's id carries its file and its name, so without it a call whose caller or callee was paired under a new id — moved, renamed, or either with its body changed — reads as the old edge removed and a new one added, though it is the same call between the same two Symbols. A removed edge is still reported as the base wrote it, and a Component endpoint is never in the mapping.

No two base edges of a valid Document fold onto one key. That takes three things: the pairing is one-to-one; stage 1 pairs every id both documents hold, so no later pair's `after` id is an endpoint some other base edge wrote untranslated; and every Symbol-shaped endpoint names a declared Symbol (ir-schema §14 #4, #12). `buildDiff` does not check the last (§3.7), so an in-memory base whose stray endpoint spells a translated id would lose one of the two edges without a trace. The translation refuses that instead: two base edges that read as one key raise `DiffError` with code `ir-identity-collision`, naming both edges and the key.

#### 6.2.1 `unknown`: the other document could not have held this edge

`dependencies[]` is projected from the resolved call graph, so a Symbol that never reached a document takes every edge it participated in with it. Comparing the two arrays by identity alone therefore reports those edges as deletions — the same confident-but-wrong report §3.5.1 exists to prevent, one array over, and the half that is easiest to miss is an edge whose *other* end survived: both revisions hold that Symbol, so the edge reads as a call the author removed.

An edge one document holds is `unknown` when the other document never analysed the file an endpoint of it lives in. `absentFrom` names that document, on the same reading as §3.5.1 (`head` means "this may still exist", `base` means "this may not be new"), and `lostFiles[]` names the files with the reason each was skipped.

Four properties, two of them differing from the Symbol side:

- **The endpoint's file comes from the document that holds the edge.** An endpoint is matched against `symbols[].source.file` in that document, which is written in the form `stats.skippedFiles[].path` is and is the space §3.5.1 classifies Symbols by — the same form, though after a git rename not the same name, which the third property deals with. Reading the file out of the id's path segment instead would be a second answer to the same question, and nothing in the schema forces the two to agree — a re-export or a generated file is where they come apart. Both sides read one `DependencySideView` per document, built once, so the agreement is a property of the wiring rather than a convention to be maintained.
- **`lostFiles` is a list, where `SymbolUnknown` carries one `reason`.** An edge has two endpoints: they can sit in two files skipped for two different reasons, one of which says re-run and the other says fix something. An intra-file edge collapses to the single file it lost.
- **A renamed endpoint file is looked up under both names**, as §3.5.1 does for a leftover Symbol, and `lostFiles[].path` is the path the absent document recorded — the one its `stats.skippedFiles[]` holds — not the holder's. A reader joining `lostFiles[].path` against the holder's `symbols[].source.file` therefore misses a renamed file; the list joins against the absent document's skip list, which is what it was copied from. It is deduplicated and sorted on those names, so an intra-file edge in a renamed file still collapses to one entry.
- **A Component-level edge is looked up by the Component it leaves.** The scan draws one where a file of `from` imports a module of `to` ([`ir-schema.md`](./ir-schema.md) §11.3), and the edge does not say which file, so it is `unknown` when the absent document skipped any file its own `components[]` attribute to `from`, and `lostFiles[]` lists all of them. A lost file of `to` changes no import of `from`, so it is not looked up, and neither is a file that lies in no Component.

A direction or effect flip stays an added + removed pair, and no loss check runs on it. The reason is not that neither document lost an endpoint file — nothing forbids a path from being both a `symbols[].source.file` and a skipped one, so that inference has no invariant behind it. It is that both documents *hold* the edge, so neither is silent about it, and `unknown` exists only to explain a silence.

An edge touching a Symbol that **moved** can be `unknown` while the Symbol itself is confidently `moved`. If `S` goes `src/a.ts` → `src/b.ts` and head skipped `src/a.ts`, stage 2/3/4 pairs the Symbol from real evidence on both sides. A base edge naming `ts:src/a.ts#S` is compared against the head under `ts:src/b.ts#S` (§6.2), and when the head holds no such edge, the loss check reads the endpoint's file from the base side, where it is `src/a.ts`. Erring toward `unknown` there is correct — head skipped `src/a.ts`, which may still hold the original `S` and its call — and it is the one case where the Symbol and dependency sides report different confidence about the same entity. "Cannot disagree about which file went missing" is a claim about file identity, not about the two classifications matching.

`dependencies.unknown[]` and `summary.depsUnknown` are optional in the schema only so a diff written before they existed stays valid. A current writer always emits both, empty array and zero included — unlike the IR's `stats.skippedFiles`, there is no arithmetic elsewhere in the document that would let a reader tell "nothing was unknown" from "this writer could not say".

### 6.3 Files neither revision analysed

`notCompared[]` names every file both `stats.skippedFiles` lists hold, with the reason each
scan gave. Usually both lists hold it under one path; a file git renamed between the revisions
is one file under two names, and it is one entry, under the head path, with the base path in
`basePath` — written on the terms §10.1 gives an optional scalar. Sorted by path, then by the
base's name for the file (`basePath`, else `path`).

The second key only decides anything for a rename map `buildDiff` is handed directly, since git
renames no two files onto one path and never renames onto a path the base has. Such a map can
lead two base records to one head path, and each is its own entry: keeping only one would drop
a skip record on the strength of whichever the map or the skip list happened to list first.

It exists because the Symbol level cannot express the loss. A file skipped on **one** side
leaves Symbols on the other, and those become `unknown` (§3.5.1); a file skipped on **both**
leaves nothing anywhere, so the document said nothing about it — and a diff that says nothing
about a path is exactly what a diff that compared it and found it unchanged looks like. Most
skip reasons are properties of the file rather than of the revision (a generated bundle over
the size cap, a path holding `#`, a file unparseable since before the branch was cut),
so this is the ordinary case: a workspace with a standing blind spot got a clean-looking diff
on every pull request while a whole directory sat outside the comparison.

**Lost by both, not by either.** A one-sided loss is already reported as `unknown`, and
listing it here as well would count one loss twice in two vocabularies that mean different
things.

**Both reasons, never one.** They can differ — `parse-timeout` at the base and `over-size` at
the head is one file that timed out once and is permanently too large — and the pair is what
tells a reader whether a re-run is enough.

**No summary counter.** `unknown` and `depsUnknown` complete a census: they correct the
counters beside them, which are undercounts by exactly that much. These files contributed no
entry to any array on either side, so there is nothing to correct — the field scopes the
document rather than qualifying a count. A gate written to mean "fail if this diff is
incomplete" therefore sees neither this nor `dependencies.unknown`; `--fail-on` has no token
for either (cli-spec.md §6.7).

**A document that predates `stats.skippedFiles` produces nothing here.** It reports
`totalFiles > parsedFiles` and no list, so no path can be named; `aburi diff` warns about that
state per side (cli-spec.md §6.6) and the artifact does not invent it.

### 6.4 Calls left unclassified

An effect plugin that knows a call as its library's and cannot say its effect declines it, and the
call stays in `calls[]` with an entry in `stats.declinedCalls` ([`effect-plugin.md`](./effect-plugin.md)
§4.5). A read replaced by a raw query whose text the call site does not spell is then an effect removed
and a call added like any other, and nothing in the diff says the new call reaches the database.

`declinedCalls` lists what each side's `stats.declinedCalls` holds beyond the other's: `added` the
head's, `removed` the base's, each in the order its scan wrote them. Two entries are one where they
agree on the plugin, the target, the reason and the Symbol, a base entry's `symbolId` read as the id the
pairing (§3) gave that Symbol in the head, and a repeat is counted, so a second raw query of a Symbol is
listed. The line is not compared: a call that only moved is no change.

Each entry of the two lists is `{ call, amongLines? }`. Two calls that agree on the four read alike in the
IR whatever text they are handed, so where the other side holds one too, which of them is the one it
lacks is not known: `db.execute(text)` with `db.execute(other)` written on the line above it is one call
gained, on either line. `amongLines` then holds the line of every such call of the entry's side,
ascending, and `call` is one of them. It is absent where the other side holds none, and where they are all
on one line.

An entry whose Symbol is in a file the other side's scan skipped is on neither list, since that side may
hold the call too; its Symbol is `unknown` (§3.5.1). Neither is one counted in `summary`: the Symbol that
makes the call is `added` or `changed` already.

A current writer always emits the key, both lists empty included (§10.1).

### 6.5 Files read in part

A parse that recovers from an error leaves the file in the IR and what the error covers out of it,
so a guard removed from a function the parser could not read moves nothing in the Symbol arrays.
`partlyRead[]` names the files where that can have happened: each file either side's
`stats.partlyReadFiles` holds ([`ir-schema.md`](./ir-schema.md) §2), with that side's `errorCount`
and `firstErrorLine` under `base` and `head`. A side that skipped the file has the `skipReason` its
`stats.skippedFiles` gives, and one that names no error in it, having read it in full or not
holding it, is `null`. A file git renamed is one entry under the head path, with the base path in
`basePath`, and the array is sorted as `notCompared[]` is.

**A file both sides name with one `contentHash` is left out.** The two texts are one, so nothing
the parser missed can have changed, and a workspace that keeps a broken fixture would otherwise
have it named on every pull request. A file the base alone names and one the head alone names are
left out together where they share a `contentHash`: that file moved, which `--base` / `--head` has no
git to ask about. Each entry accounts for one of the other side, so a second copy the head adds is
named.

**An entry does not say that the text differs.** It does where both sides name the file. Where one
side is `null`, that side read the file in full or does not hold it, and two plugin versions can
read one text differently; where one side skipped the file, nothing says what it held. The report
therefore says that nothing shows the files to be the same.

**The Symbols keep their statuses.** What an error cost is not known, only where the parse first
broke, and marking every Symbol of the file `unknown` would hide the changes the two readings do
show. The entry says how far to trust them.

**No summary counter**, for the reason §6.3 gives.

**A document that predates `stats.partlyReadFiles` leaves the array empty.** It cannot tell a file
that changed from one that did not, and naming every broken file of the other side would name the
same fixtures on every diff until the base is scanned again. `aburi diff` says on stderr which files
the other document names (cli-spec.md §6.6).

### 6.6 Module directives

`moduleDirectives[]` names each module that opens with other directives than it did
(`"use client"`, [`ir-schema.md`](./ir-schema.md) §2.1): the head's path under `file`, the base's
under `baseFile` where it differs, and the directives it `added` and `removed`, each list
ascending. The array is ascending by `file`. No Symbol of the module says any of it, and one that
moved between the server and the client answers its importers otherwise than it did.

**A module is compared with the one it was.** That is the file at its path, unless git renamed the
file, or, for one git says nothing of, every Symbol the base has in it went to one file only the head
holds. `--base` / `--head` has no git to ask, and a file is often renamed as it gains a directive
(`form.tsx` → `form.client.tsx`). A side holds a file it has a Symbol of or a directive of. So a
module that keeps its directive and re-exports what moved out of it is compared with itself, a barrel
the base had that takes a component in is too, and a deleted module one of whose helpers lives on
elsewhere is a module gone, not one that lost its directive. Several files that went to one are one
module: it `removed` what any of them opened with and it does not, `added` what any of them lacked,
and `baseFile` is the first of them, by path, whose directives are not its own.

**A module one side alone holds is left out.** It came with its directive or went with it, and its
Symbols are listed as added or removed. One that holds no Symbol on either side, as a barrel that only
re-exports holds none, is in no other list, so its directives are named as gained or lost whole:
the IR does not say whether the other side has the file.

**A module a side skipped is left out**, since that side's text is not known (§6.3 names the file,
or §3.5.1 its Symbols).

**A document that predates `moduleDirectives` leaves the array empty.** Every directive of the
other side would otherwise read as gained or lost.

**No summary counter**, for the reason §6.3 gives.

## 7. Output formats

### 7.1 Diff result JSON (`.aburi/diff.json`)

```jsonc
{
  "$schema": "https://aburi.dev/schema/aburi.diff.v1.json",
  "generator": { "name": "aburi", "version": "1.0.0" },
  "matching": { "nameSignatureThreshold": 0.75 },    // only when the config set one — see §3.4.4
  "base": {
    "ref": "main",                                   // git ref or "ir-base.json"
    "mergeBaseOf": "main",                           // only when ref is the merge base `<base>...<head>` found
    "irSchema": "https://aburi.dev/schema/aburi.ir.v1.json",  // the IR's own $schema
    "config": "main:aburi.json"                      // only when the sides read different configs
  },
  "head": {
    "ref": "HEAD",
    "irSchema": "https://aburi.dev/schema/aburi.ir.v1.json",
    "config": "aburi.json"
  },
  "summary": {
    "added":           5,
    "removed":         3,
    "moved":           2,
    "movedChanged":    1,
    "changed":         12,
    "droppedToggled":  4,
    "unchanged":       142,
    "droppedAdded":    4,
    "droppedRemoved":  1,
    "componentsAdded":   1,
    "componentsRemoved": 0,
    "componentsChanged": 2,
    "depsAdded":     3,
    "depsRemoved":   1,
    "unknown":       2,
    "depsUnknown":   1,
    "removedDuplicates": 1
  },
  "symbols": [
    { "status": "added",   "symbol": { /* Symbol */ } },
    { "status": "removed", "symbol": { /* Symbol */ }, "duplicateOf": "ts:src/fixtures.ts#emptyIR" | null /* §3.5.2 */ },
    { "status": "moved",   "before": {...}, "after": {...}, "rationale": "git-rename", "componentChanged": false /* §5.4 */ },
    { "status": "changed", "before": {...}, "after": {...}, "delta": { /* see §5 */ } },
    { "status": "moved+changed", "before": {...}, "after": {...}, "rationale": "...", "delta": {...} },
    { "status": "moved", "before": {...}, "after": {...}, "rationale": "name-signature", "componentChanged": true, "throughMembers": 2 /* only on an owner paired through its members — see §3.4.8 */ },
    { "status": "moved+changed", "before": {...}, "after": {...}, "rationale": "name-signature", "throughRoutes": 1 /* only on a pair made on the endpoints both serve — see §3.2.1 */, "delta": {...} },
    { "status": "dropped-toggled", "before": {...}, "after": {...}, "direction": "to-dropped" | "to-kept" },
    { "status": "unknown", "symbol": {...}, "absentFrom": "head", "reason": "over-size", "lostPath": "..." /* only after a git rename — see §3.5.1 */ }
  ],
  "components": {
    "added":   [ /* Component[] */ ],
    "removed": [ /* Component[] */ ],
    "changed": [ /* {before, after, delta} */ ]
  },
  "dependencies": {
    "added":   [ /* Dependency[] */ ],
    "removed": [ /* Dependency[] */ ],
    "unknown": [ /* {dependency, absentFrom, lostFiles} — see §6.2.1 */ ]
  },
  "slices": [ /* {id: "slice:<anchor>", members: [<anchor>, ...]} — see slice-view.md */ ],
  "notCompared": [ /* {path, basePath?, baseReason, headReason} — see §6.3 */ ],
  "moduleDirectives": [ /* {file, baseFile?, added: ["use client"], removed: []} — see §6.6 */ ],
  "partlyRead": [ /* {path, basePath?, base: {errorCount, firstErrorLine} | {skipReason} | null, head: … } — see §6.5 */ ],
  "declinedCalls": { "added": [ /* {call, amongLines?} */ ], "removed": [ /* the same */ ] }  // see §6.4
}
```

`status: "unchanged"` is not included in the output (counted in the summary only).

`base.config` and `head.config` name the config each side was scanned with, and are written only
when the two differ, which `aburi diff --base-config` can make them ([`cli-spec.md`](./cli-spec.md)
§6.4 step 3): `<ref>:<path>` for a revision's own copy, as `git show` spells it, and otherwise the
file's path from the working directory. The schema lets a side scanned with no config file go
unnamed beside one that has a name, but `aburi diff` never writes that: a head with no config file
loads no language plugin and is refused before either scan. Absent from both, the two sides read one config, or the IRs came from files and the diff
cannot say. The matcher reads neither: it compares what the scans wrote, whichever config wrote it.

`base.mergeBaseOf` is the ref a merge base was taken with. `aburi diff main...HEAD` compares the
head with a commit no ref names, so `base.ref` is that commit's id, and `mergeBaseOf` keeps the word
the reader typed: the report's title names both ([`markdown-projection.md`](./markdown-projection.md)
§6.1). Absent, `ref` is the ref as it was given.

### 7.2 Markdown projection (`.aburi/diff.md`)

A format intended for pasting into PR comments. [`markdown-projection.md`](./markdown-projection.md) §6 specifies it, with an example of each section.

Section order is **high importance → low**. [`markdown-projection.md`](./markdown-projection.md) §6.1 is the list the renderer and the size cap follow; this copy must match it:

1. API changes (warning)
2. Package exports (the names entry points export)
3. Module directives (what modules open with, `"use client"`)
4. Logic changes
5. Type changes (the members of a data model — collapsed)
6. Internal API changes (no code outside the module can name the Symbol)
7. Slice View
8. Added (new)
9. Removed (deleted)
10. Calls left unclassified
11. Unknown
12. Not compared
13. Partly read
14. Moved+Changed (moved and changed)
15. Moved (no semantic change — collapsed)
16. Component changes
17. Other code changes (nothing the sections above read; collapsed, but for the Symbols whose calls changed)
18. Dependency changes
19. Dropped changes (collapsed)
20. Confidence changes
21. Rename-only changes (collapsed)

Collapsed sections are visible at **zero review cost**.

## 8. Performance characteristics

### 8.1 Complexity

| Stage | Complexity |
|---|---|
| Stage 1 (ID match) | O(N) hash map lookup |
| Stage 2 (git rename) | O(R) where R = renamed files |
| Stage 2.5 (served routes) | O(E) hash map lookup where E = routes the unpaired Symbols serve (§3.2.1) |
| Stage 3 (logic fingerprint) | O(N) grouping, then per group of B bases and H heads O(H) for the lone branch, a sort of both for the names of the same words, and O(H x C) for the rest, where C = bases sharing one of a name's rarest tokens (§3.3); O(B x H) when many names of seven words or more differ from each other in one |
| Stage 4 (name+signature) | O(K x C) where K = remaining unmatched and C = bases sharing a member token (§3.4.0); O(K^2) when one token is shared by everything. Pairing owners through their members (§3.4.8) adds O(P x D) for P pairs and a qualified-name depth D, and a sort of the unpaired owners |

K is usually < 100 (most symbols are settled in stage 1). Effectively O(N), i.e. linear.

### 8.2 Memory

Both base and head Documents are held in memory, parsed, while they are compared: about 2.5 KiB a
Symbol each, 245 MiB for a Document of 100,000 Symbols. The comparison adds little to them. Reading
two indented IR files of 100,000 Symbols each, building the diff and rendering `diff.md` peaked at
1.0 GiB RSS, while the second Document's text was parsed beside the first Document, and the diff
and its report raised the live heap by under 2 MiB.

What grows with the workspace in `aburi diff <base>..<head>` is the scans
([`cli-spec.md`](./cli-spec.md) §14.1), which hold their workspaces until each has written its IR.
Neither writes a Document's text whole ([`performance.md`](./performance.md) §6.5), and the IRs they
write for the comparison are unindented ([`cli-spec.md`](./cli-spec.md) §14.1). Measured on
generated workspaces of NestJS controllers and services, React components and plain modules, about
eight Symbols a file, with 2% of the files edited between the two commits, on 4 processors and 16
GiB, both scans at once:

| Symbols a side | Peak RSS | Wall time |
| --- | --- | --- |
| 25,000 | 0.89 GiB | 28 s |
| 50,000 | 1.56 GiB | 53 s |
| 100,000 | 2.47 GiB | 100 s |
| 150,000 | 3.89 GiB | 143 s |

Past a base of roughly 0.3 GiB, each further Symbol a side adds about 25 KiB. At 25,000, 50,000 and
100,000 Symbols, `diff.json` and `diff.md` are byte for byte what holding each Document's text whole
writes, and holding it whole peaked at 1.26, 1.99 and 3.91 GiB. Running the scans one after the
other (`--no-parallel-scans`) lowered the 150,000-Symbol peak only from 3.89 to 3.62 GiB, and took
184 s rather than 143 s, because the peak is one scan's own working set rather than two scans side
by side. Comparing file by file as the base is read, holding only what stages 1 and 2 leave
unpaired, would save at most the second Document's 2.5 KiB a Symbol, which is not where the peak is,
so it is not done.

Stage 4 additionally holds one record per candidate pairing (§3.8) — every (base, head) pair in a bucket that clears the head's threshold. That is O(1) in the ordinary case, where the table's thresholds of 0.85 or above admit few pairs, and O(base × head) for a bucket whose members are near-identically named. A configured threshold below the table (§3.4.4) admits more, and at 0.5 or below every owner-compatible pair of a bucket is scored and may be held; past 1,000,000 held pairs the run is refused (§3.4.4) rather than left to exhaust the heap. The per-head loop it replaced held one record; the trade buys the guarantee that the best available pairing is never skipped, and §3.4.0's bucket pre-filter is what keeps the bound to a bucket rather than to the Document.

Stage 4.5 does not pay this. Its candidates are the keys that identify a pairing (§3.4.5), at most one each over two axes, so the list is bounded by the dropped Symbols themselves rather than by their pairs. The rule that bounds it is the same one that stops a shared `index.ts` from pairing unrelated Symbols: a key several Symbols carry identifies none of them.

### 8.3 Targets

For a medium monorepo (~1000 files, ~5000 Symbols): **diff computation <2 seconds** (excluding IR generation).
Including IR generation: <30 seconds (including a full Workspace scan).

## 9. Edge cases

### 9.1 Schema version mismatch

base.$schema != head.$schema → fatal error, unless both are URLs of IR v1: the two hosts of [`ir-schema.md`](./ir-schema.md) §15.1 name one version.
When a future v2 ships, an upgrader will be provided.

### 9.2 Empty base / empty head

- Empty base → every head Symbol is added
- Empty head → every base Symbol is removed
- Both empty → empty diff

### 9.3 Component id collision

If base/head share the same Component id but with different roots:
- Recorded as componentDiff.changed with delta.rootsChanged = true
- If a Symbol moved to the new component, it is recorded with componentChanged = true, on the `moved` entry itself or on the delta of a `moved+changed` one (§5.4)

### 9.4 Differing plugin configurations

If base has the effects-prisma plugin enabled and head does not:
- What was db.write in base remains as calls in head
- The Symbol's logic fingerprint changes, so it appears as "changed"
- Nothing in the Diff says the cause is a plugin configuration difference. `aburi diff --base --head` compares the `generator.plugins[]` both IRs record and names every difference on stderr ([`cli-spec.md`](./cli-spec.md) §6.6, CL62), which is where a reviewer reading the run learns it. In ref mode the case does not arise: both scans load the head's plugins ([`cli-spec.md`](./cli-spec.md) §6.4 step 3)

### 9.5 Massive moved counts

When a directory rename turns every symbol into moved:
- Aggregated in the summary (`moved: 1234`)
- The Markdown displays them grouped as "inferred directory rename" (future feature; individual listing is acceptable today)

### 9.6 Failed dropped-to-dropped matches

Dropped symbols are tried in the order stage 1 (exact ID match) → stage 4.5 (weak matcher, §3.4.5).
If they survive with the same ID they are treated as unchanged; if caught by stage 4.5 they become `moved` (rationale: `dropped-weak-match`); otherwise they are counted independently as droppedRemoved.

## 10. Verifiable properties

| ID | Input | Expected |
|---|---|---|
| DF1 | Feed the same IR as base/head, with nothing in `stats.skippedFiles` | every summary count but `unchanged` is 0, changes/components/dependencies/notCompared/declinedCalls all empty |
| DF1b | Feed the same IR as base/head, with a file in `stats.skippedFiles` | every summary count but `unchanged` is still 0, but 1 entry in notCompared — the comparison covered less than the counts suggest |
| DF1c | A file in `stats.partlyReadFiles` of the base alone, of the head alone, of both with two `contentHash`es, and of both with one; the same with the file renamed by git; one the other side skipped, under one path and renamed; one text under two paths with no rename, and with a second copy at the head; a document that omits the key | One `partlyRead` entry with what each side recovered from and `null` for a side that names no error, under the head path with `basePath` when renamed; none where the hashes agree, renamed or not; the side that skipped it by its `skipReason`; none, and the copy alone; `[]`; the Symbol counts as they are without the list |
| DF1d | Modules whose `moduleDirectives` differ: one that lost `"use client"`, gained it, or swapped `"use cache"` for another; the same with the file renamed by git, and with no git but all its Symbols at a new path; one whose Symbols moved out from behind it, or into a barrel the base had; one deleted with a helper of it kept elsewhere; two merged into one; one with the same directives moved; a module added or removed with its directive, holding a Symbol or none; one the other side skipped; a document that omits the key | One entry naming what the module `added` and `removed`, with `baseFile` where it moved; none for the module that moved with its directives, the ones that kept theirs as Symbols came and went, the one added or removed with a Symbol, the skipped one and the older document |
| DF2 | 1 new Symbol in head | added: 1, 1 entry in the Markdown Added section |
| DF3 | 1 Symbol deleted from base | removed: 1 |
| DF4 | Only a rule's condition changed | changed: 1, delta.logicChanged: true, delta.apiChanged: false |
| DF5 | signature outputs changed | changed: 1, delta.apiChanged: true |
| DF5a | An overload added, removed, retyped or moved past another, beside an unchanged implementation; and a parameter of one renamed | changed: 1, delta.apiChanged: true, and `delta.signature.overloads` naming the overloads; the renamed parameter leaves delta.apiChanged: false |
| DF5b | A parameter added in front of the others; removed from there; moved past another; renamed in place; one of two `_` removed | `inputs.added` or `inputs.removed` holding that one alone; the one that moved in both; the old and the new name; the `_` whose type is gone (§5.3) |
| DF6 | File rename (git rename detectable) | moved: 1, rationale: "git-rename" |
| DF6a | DF6 within one Component, into another, and out of every one | moved: 1, `componentChanged` false, true and true (§5.4) |
| DF7 | File rename + rule added | moved+changed: 1, rationale: "git-rename" |
| DF8 | File rename (no git) with a matching logic fp that names something | moved: 1, rationale: "logic-fingerprint" |
| DF9 | Method rename (same file, same logic, which names something) | moved+changed: 1, rationale: "logic-fingerprint", `delta.apiChanged: true`: the api fingerprint reads the short name ([fingerprint.md](./fingerprint.md) §3.3). A Symbol whose owner alone was renamed keeps its short name and is `moved`. Where the logic names nothing, only a name past §3.3's bar pairs the two, and `getUser` renamed to `fetchUser` over one call is added: 1, removed: 1 |
| DF10 | Multiple Symbols in base/head share the same logic fp | Disambiguated by name similarity, paired correctly |
| DF11 | Component added | 1 entry in components.added |
| DF11a | A Component whose entry point, its Symbols the same on both sides, stops re-exporting one, re-exports it under another name, takes a name from another file's or package's, or exports a class as a type alone | components.changed: 1, its three booleans false, `publicNames` holding the name with `before` alone, one with each alone, and one with both for the last two (§6.1.1) |
| DF11b | The same name leading to a Symbol that moved to another file; to one paired nowhere, the name new; to one the base held, the name new | no entry; one with `newSymbols: true`; one without it |
| DF11c | An entry point git renamed; the only one of each side at two paths; one split into two files, a name in neither | compared as one module, `baseFile` naming the base's; the same; the one name lost |
| DF11d | `export * as db` leading to a module that lost a name; to another module; gone | the module's name lost; the names of the two compared, `db` itself not listed; `db` lost and none of the module's names |
| DF11e | A name lost while the head's entry point has a star export of a file it did not read; an entry point the head could not parse beside one it could | `unread` naming the file, on each name either accounts for |
| DF11f | A side with no `publicModules`; one whose list is `[]`, its only entry point deleted | `publicNames: []` and no Component changed; each name lost |
| DF11g | Two entry points of each side at other paths, each with a `default`: one default leading elsewhere, one gone, the two swapped | the one name led elsewhere; the one lost; no entry |
| DF11h | An entry point the head could not read beside a new one; one whose place a skipped file or `dist/b.mjs` for `src/b.ts` takes; one gone while `dist/cli.js` is new | its names lost with `unread` naming it, the new one's gained; `unread` naming the file or the output; no `unread` |
| DF11i | `export { z } from "zod"` made `export * from "zod"`, and back; `default`, a renamed name, and any value where the star is `export type *` | `*` gained, and lost, and no entry for `z`; each lost |
| DF11j | `export type { Options }` of an interface made a class, and of a class made a type alias; a class's `export` made `export type` | no entry; the name with both sides |
| DF11k | `export * as db from "./fresh"` of a new file; of one that exports a Symbol the base held | `newSymbols: true`; an entry without it |
| DF12 | Dependency added | 1 entry in dependencies.added |
| DF12a | A call edge whose caller, callee or both are `moved` or `moved+changed`, renamed in their file included, the head holding the same call (same `via`, `direction` and `effect`) under the new ids | no dependency change (§6.2); a `direction` or `effect` flip is still a removed + added pair |
| DF12a1 | A caller edited beside its callee's move or rename, the call at its line or 36 lines down, written with the new name or, through an aliased import, as it was; a recursive function that moved or was renamed, and changed; the call resolving to another function, or to none | no `delta.calls` and no `delta.effects` entry for the first two; the call `modified` for the last (§5.2) |
| DF12a2 | A caller whose call to one function is written another way, `total()` for `billing.total()`, the callee named as it was | the old call in `delta.calls.removed`, the new one in `added` (§5.2) |
| DF12a3 | A caller whose parameter, whose class's field, `#field` or method was renamed, calling through it on both sides, `repo.save()` → `store.save()`; the same through a local variable | no `delta.calls` entry; the old call in `delta.calls.removed` and the new one in `added` (§5.2) |
| DF12a4 | `xs.map((x) => save(x))` rewritten as `xs.map(save)`; `xs.map(save)` as `xs.map(drop)` | no `delta.calls` entry and no `logicChanged`; `drop` in `delta.calls.added` and `save` in `removed`, each with `passed: true` (§5.2) |
| DF12b | DF12a without the call on the head side, neither endpoint's file skipped | the base edge, under the ids the base wrote, in dependencies.removed |
| DF12c | DF12a and DF12b with the moved endpoint's old file skipped by the head | no dependency change when the head holds the call; otherwise the base edge, as the base wrote it, in dependencies.unknown (§6.2.1) |
| DF12d | Two base edges that read as one key under the head ids (a stray endpoint spelling a translated id) | `DiffError` `ir-identity-collision` |
| DF13 | Dropped Symbol paired (same ID), its `shape` fingerprint the same on both sides or absent from both | Treated as unchanged |
| DF13a | `interface Invoice { id: string; amount: number }` → `{ id: string; amount?: number; currency: string }`, `type Status = "draft" \| "paid"` → `"draft" \| "paid" \| "void"`, `class CreateInvoiceDto { amount!: number; note!: string }` → `{ amount!: number }`, in one file beside a function whose signature names them | changed: 3, unchanged: 1, each with `delta.shapeChanged` true and the other flags false; `delta.shape` is `{ added: [currency], removed: [], modified: [amount: number → amount?: number] }`, `{ added: ["void"], … }` and `{ removed: [note!: string], … }` (§5.7) |
| DF13b | A dropped interface moved to another directory (same basename) with a member added | moved+changed: 1, rationale: "dropped-weak-match", `delta.shapeChanged` true |
| DF13c | Two members of one name on each side (`get g(): number`, `set g(v: number)`), one of them edited; and one side without `shape` | the unedited one paired exactly, the edited one `modified`; every member of the described side `added` or `removed` |
| DF13d | `interface Invoice { id: string }` beside `namespace Invoice { export function empty(): Invoice { … } }`, the interface's member becoming `id?: string` | changed: 1, the namespace, with `delta.shapeChanged` and `syntaxChanged` true and `apiChanged` and `logicChanged` false; `delta.shape.modified` holds `id: string` → `id?: string` |
| DF14 | Dropped Symbol disappeared (basename also changed) | Counted in droppedRemoved |
| DF14b | Dropped Symbol moved to another directory (same basename) | moved: 1, rationale: "dropped-weak-match" |
| DF15 | Schema version mismatch | fatal error |
| DF16 | Same rule differing only in its offset from the Symbol's first line (within ±2) | no delta.rules.modified — the exact pass pairs it, at any `lineFuzz` including `0`; DF17a is the same at any distance |
| DF17 | Rule of one type whose condition changed, with a large difference in offset (>2) | delta as added + removed |
| DF17a | Same-condition rule with a large difference in offset (>2) — lines inserted in the body above it | no delta.rules entry; the exact pass has no window (§5.2.0) |
| DF17b | Two same-type rules where one moved past the other by more than the window | the one that crossed as added + removed; the other unchanged — non-crossing takes the nearer exact pairing, and the window then refuses the one it displaced. A crossing within the window is repaired by the second pass and reports nothing |
| DF17c | A Symbol that moved 30 lines down its file, one guard's condition edited, a call's resolution changed and a decorator's arguments edited, each at the same offset from the Symbol's first line | each in `modified`; the window compares offsets, not file lines (§5.2). A guard edited on the same file line as its predecessor but at an offset 14 lines away reads as added + removed. Of two effects with one key, the one at the same offset is the one kept: base `db.write` at offsets 2 and 10, head one at offset 2, reports the second removed |
| DF18 | Only syntax changed (logic/api unchanged) | changed, only delta.syntaxChanged true → in Markdown: the Other code changes section |
| DF18a | Only `confidence` changed (`high` → `medium`), fingerprints equal | changed: 1, only delta.confidenceChanged true → in Markdown: the Confidence changes section |
| DF18b | DF18a on a Symbol that also moved file | moved+changed: 1 |
| DF18c | DF18a on a pair dropped on both sides | unchanged, as DF13 |
| DF18c1 | DF18c with the members changed too | changed: 1, delta.shapeChanged true and delta.confidenceChanged false |
| DF18d | Only the names a declaration is exported under changed: `export { handler as GET }` → `export { handler as GET, handler as DELETE }` | changed: 1, delta.apiChanged true, `delta.exportedAs.added: ["DELETE"]` (§5.5). Writing `export function f` as `function f` with `export { f }` is unchanged ([`fingerprint.md`](./fingerprint.md) A25) |
| DF18e | `router.get("/users", requireAdmin, h)` → `router.get("/users", h)` | changed: 1, delta.logicChanged true, delta.middleware `{ added: [], removed: ["requireAdmin"], reordered: false }` → in Markdown: a Logic changes entry with `- middleware requireAdmin`; swapping two middleware gives `reordered: true`, and a route that names none on either side has no delta.middleware (§5.6) |
| DF18f | `router.get("/a", requireAdmin, listA)` → `router.post("/b", requireAdmin, createB)`, in one file or with the two routes in different files, with or without a third route behind `requireAdmin` left as it was | added: 1, removed: 1 — middleware alone names nothing (§3.3), and neither route name passes the 0.85 bar |
| DF18f1 | `router.delete("/users/:id", requireAdmin, h)` → `router.delete("/users/:userId", h)`; the same in a file git renamed; a chain `.route("/users/:id").get(…).put(…)` gaining `.delete(…)`; a rest parameter renamed | moved+changed: 1, rationale: "name-signature", with `throughRoutes` 1, 1, 2 and 1 (§3.2.1); the first with `delta.middleware.removed: ["requireAdmin"]` |
| DF18f2 | DF18f1's first edit with the path becoming `/v2/users/:id`, a literal becoming a parameter, a `{name}` becoming a `{name...}`, or the method changing; the same path under `*/` moved from one router, class or app of the file to another; two bases or two heads of one file serving the route; a chain split into a statement per method, or the reverse; the two in different files git did not rename; the two of different kinds | no pair on the routes: `removed` + `added`, unless stage 3 pairs them on their logic |
| DF18f3 | A handler whose file git renamed, its code untouched, where the two sides serve another path, another method, one route more or fewer, `{id}` where a word was, `{path...}` where `{path}` was, or nothing where the base served something; two paths under `*/` that differ | moved+changed: 1, rationale: "git-rename", `delta.routesChanged` true and every other flag false (§4) → in Markdown: an API changes entry with a `- route` and a `+ route` line, and `--fail-on api-changed` counts it |
| DF18f4 | The same rename where the routes are equal, differ in a parameter's name alone, or in a prefix only one side spells (`*/orders` and `/api/orders`), or where the base serves none, or where a route only one side lists is missing from a side with `unplacedRoutes` | moved: 1 |
| DF18f5 | A handler that stayed where it was, whose routes alone differ: the router it registers on is mounted elsewhere | unchanged; the mount's own Symbol is the change |
| DF18h | A class field renamed (`private storedCats` → `private cats`), every member reading `this.storedCats` now reading `this.cats` | each such member changed, delta.logicChanged true, `delta.logicRenames: [{ kind: "field", from: "Shelter.storedCats", to: "Shelter.cats" }]` (§5.8) → in Markdown: the Rename-only changes section. A member whose guard was also edited, or a class where another member still reads `this.storedCats`, already read `this.cats`, declares a member Symbol named either, declares both fields on both sides or changed the declaration beyond its name, has `logicRenames: []` and stays a logic change |
| DF18i | A method renamed and paired (`release` → `free`), a function renamed and paired (`countAll` → `countCats`), and a parameter renamed in place (`adopt(name)` → `adopt(cat)`), each read in a rule | the readers' `logicRenames` name `Shelter.release` → `Shelter.free`, `countAll` → `countCats` (wherever its calls resolve to it on both sides), and the parameter `name` → `cat`. A parameter retyped too, one a shorthand property names (`{ list }` → `{ cats }`), a function read with no call resolved to it, and one whose new name a parameter of the reader binds account for nothing |
| DF18n | A method renamed and paired, called in a rule on a value (`repo.find(id)` → `repo.load(id)`) or through a path to its class (`Repo::find(id)?`), and a function called through its module (`db::count()?`); a method whose receiver is declared under another name (`(s *Store)` → `(st *Store)`), and one whose field, declared by a data model, was renamed too | the readers' `logicRenames` name `Repo.find` → `Repo.load`, `count` → `total`, the parameter `s` → `st`, and the field. Where another call of the reader ends in the old name on the base, or in the new one on the head, where the name is read without a call, and where the receiver is taken another way too (`*Store` → `Store`), nothing is accounted for |
| DF18g | `await prisma.account.update(…)` above `await prisma.audit.create(…)` → the two swapped, on two lines or on one | changed: 1, delta.logicChanged true, delta.effects empty, delta.effectsReordered true (§5.2.4) → in Markdown: `- effects    db.write prisma.account.update, db.write prisma.audit.create  # order` and the head's `+` line, the base's order before the head's, and no "no field-level detail" note. Two propagated effects in another order set nothing |
| DF18k | `if (user.banned) throw …` above `if (user.admin) return "all"` → the two swapped; two keys of an object constant swapped; two guards twenty lines apart swapped | changed: 1, delta.logicChanged true, delta.rules empty, delta.rulesMoved the `user.admin` guard with its base and its head line (§5.2.5) → in Markdown: `- guard      user.admin  base L3  # order` / `+ guard      user.admin  L2  # order`, and no "no field-level detail" note; the same with one `value` rule; delta.rules names one guard removed and added, delta.rulesMoved empty |
| DF18m | `const canEdit = isOwner \|\| isAdmin` above `if (!canEdit) return` → `isOwner && isAdmin` | changed: 1, delta.logicChanged true, one guard in delta.rules.modified and its base in modifiedFrom, their conditions alike and their `given` not → in Markdown: `- guard      !canEdit given canEdit = isOwner \|\| isAdmin  base L3` / `+ guard      !canEdit given canEdit = isOwner && isAdmin  L3` |
| DF18l | `if (items.length === 0) throw …` and `if (credit < total) throw …`, the conditions of both edited | delta.rules.modified holds the two head guards and delta.rules.modifiedFrom their two base guards, in the same order |
| DF18j | ``await fetch(`/api/invoices/${id}`, { method: "POST" })`` → `method: "DELETE"`; the same request sent to `` `/api/archive/${id}` ``; two `fetch` requests to `/a` and `/b` that trade places; a request whose `servedBy` alone differs | changed: 1, delta.logicChanged true, delta.effects.modified the head's `fetch` effect with its new `request`, none added or removed → in Markdown under Logic changes, `- effect     network.http fetch → HTTP POST /api/invoices/*  base L3 [effects-fetch]` and the head's `+` line; the swap delta.effects empty and delta.effectsReordered true → `- effects    network.http fetch → HTTP POST /a, network.http fetch → HTTP POST /b  # order` and the head's `+` line; the last no change |
| DF18j1 | An effect whose `clauses` lose one, lose one of two equal ones, lose the last or gain one; two calls on one target that trade places, told apart by their clauses alone | the effect `modified`, `delta.logicChanged` true; `delta.effectsReordered` true, `delta.effects` empty (§5.2.4) |
| DF18j2 | `prisma.order.findMany(…)` → `prisma.$queryRawUnsafe(text)`; a second such call in one Symbol, above the first or below it; one that moved to another line; one whose Symbol the diff pairs with a renamed one; one in a file the other side skipped | `declinedCalls.added` names the new call; one entry whose `amongLines` holds both lines; nothing in either list for the last three (§6.4) |
| DF19 | Two unrelated top-level `main(x: string)` in different files | added: 1, removed: 1 — §3.4.3 does not read a name of one word, and §3.3 applies the same rule where the logic names nothing |
| DF19a | A name of one word in any script — `главная`, `مستخدم`, `initialize` | as DF19; the rule is about how much the name says, not which script says it |
| DF19b | `ユーザー情報を取得する` moved file with an edited body | moved+changed: 1, rationale: "name-signature" — `nameEvidence` floors an unsegmentable run to the words it must hold (§3.4.1) |
| DF19c | `получитьПользователя` moved file with an edited body | as DF19b, on its token count alone: the camel boundary is Unicode case, so the hump splits |
| DF19d | A name of one word written without word boundaries — `メイン`, `초기화`, `ハンドラー`, `取得` | as DF19; the floor puts each under a word, as `main` and `handler` are |
| DF19e | `ユーザー情報を取得する` moved file with an edited body **and** an added input | added: 1, removed: 1 — one token in its last segment, so §3.4.3's first threshold row asks the full 1.0 |
| DF19r | `fail(message: string)` moved from `route.ts` to `shared.ts` with its guard edited, its caller `resolve` (stage 1) now calling the new one; the same with callers in two files; the same beside an unrelated `fail` of that signature the caller does not call; then with no caller, with a caller that calls nothing it resolves, with a caller the diff left unpaired, with one of two callers no longer calling it, with the signature changed, with the head `fail` now a `const`, with two base `fail`s whose callers lead to the one head, with `cli.ts`'s `fail` merged into it too while one of its callers dropped the call, and with two head `fail`s of one signature the caller calls | moved+changed: 1, rationale: "name-signature", for the first three (§3.4.3), and with a logger no `is not compared by name` line for either `fail` (§3.4.7); removed for the base `fail` and added for the head one in each of the rest |
| DF19s | `routeStart(segments: string[], base: number)` moved file as `routeStart(segments, base, dir: string)`, with its body edited; then with a parameter added and another retyped, and `UserRepo.getUser(id: string)` with one added ahead of its lone one | moved+changed: 1, rationale: "name-signature", the input axis `2/3` and the composite `29/30` (§3.4.2); then added + removed, at about 0.93 and at 0.9 |
| DF19f | A function whose body only calls something is deleted, and an unrelated class with one method is added elsewhere | removed: 1, added: 2 (the class and its method) — §3.3 never pairs across kinds |
| DF19f1 | `src/invoice.ts` deleted and its port `src/invoice.py` added, each class, method, function and dropped DTO of one name, shape and logic fingerprint in both | each kept Symbol removed: 1 and added: 1, with `duplicateOf: null`; each dropped one droppedRemoved: 1 and droppedAdded: 1 — no stage pairs across languages (§3.3) |
| DF19g | A class with one method moved file, without git rename information, and neither body names anything on the logic axis | moved: 2 whatever the class name says. When it says two words or more, §3.3 pairs the class; when it says one, §3.4.8 pairs it through its method, rationale: "name-signature", `throughMembers: 1` |
| DF19o | A class whose members paired into two classes; a namespace whose function moved to the top level; a class whose method moved into a class of a name §3.4.6's gate refuses (`Invoice` → `Receipt`), or into one a scope deeper (`BillingInvoices` → `Billing::Invoice`); two classes merged into one; a namespace that took in a top-level function beside its own; an owner whose kind changed (`let api = { get }` → `const api = { get }` in another file); one whose counterpart stage 1 already paired | every owner added or removed, or removed: 1 beside the paired counterpart, and no `throughMembers` anywhere (§3.4.8); with a logger, one owner line per base owner refused for a split, for its name, or for a head that also holds members from elsewhere (§3.4.7) |
| DF19p | A class pluralised in place (`UserRepo` → `UsersRepo`) with three methods; namespace `Billing` holding class `Billing.Invoice` → `Billing.Invoices` and its method; `const api = { v1: { get } }` moved file | the class `moved+changed`, its own name being new, `throughMembers: 3`, and its methods `moved`; both owners paired, the namespace through the class's pair, `throughMembers: 1` each, in either order of `symbols[]`; `api` paired through `api.v1.get`, the object between having no Symbol (§3.4.8) |
| DF19q | A class that moved file losing one method and gaining another; a static nested `Billing::Invoice` whose method came from a top-level `BillingInvoices` beside `Billing`, whose method moved with it, in whichever file `BillingInvoices` sits | the class paired on the one method that came along, `throughMembers: 1`; `Billing` paired, `BillingInvoices` removed and `Billing::Invoice` added in every layout: two owners a scope apart never pair, so no owner this pass pairs gains a member from outside its partner (§3.4.8) |
| DF19h | A function whose body only calls something, or is one `for` loop over calls, or has no effect but the platform's (`row.at = new Date()` with `effects-node`), is deleted, and an unrelated function of the same shape is added elsewhere; both names say two words or more | removed: 1, added: 1 — §3.3 has no lone-candidate branch where the logic names nothing |
| DF19h1 | DF19h's bodies, 2,000 a side: each under its own name in both directories, all under one name, each name gaining a seventh word, and each renamed by one of three (`OrderService42.run` → `OrderQueue42.run`); a name of twenty words beside others of the same words, keeping 17 of them, and keeping 16 | paired one to one in id order with no pair scored, the same, paired, and none, at most one score for each head in the last two; paired, at exactly 0.85, and not (§3.3) |
| DF19i | A function whose body returns a non-trivial expression moved file and was renamed, without git rename information — written as a concise arrow (`export const isAdminUser = (u) => u.role === "admin"`) or with a block body | moved+changed: 1, rationale: "logic-fingerprint", for both spellings — the arrow's expression is its `return` rule ([`lang-plugin.md`](./lang-plugin.md) LP19a), so its logic names something and §3.3's lone-candidate branch applies |
| DF19j | git renames `src/big.ts` → `src/billing.ts`; the head skips `src/billing.ts` (or the base skips `src/big.ts`, or both do) | the base Symbols are `unknown` with `absentFrom: "head"` and `lostPath: "src/billing.ts"` (or the head Symbols `unknown` with `absentFrom: "base"` and `lostPath: "src/big.ts"`), never `removed` / `added`; skipped on both sides, one `notCompared[]` entry with `path: "src/billing.ts"` and `basePath: "src/big.ts"` (§3.5.1, §6.3) |
| DF19k | DF19j with the head skipping `src/billing.ts`, and the base holding an edge `ts:src/big.ts#Billing` → `ts:src/kept.ts#kept` | the edge is in `dependencies.unknown` with `absentFrom: "head"` and `lostFiles: [{ path: "src/billing.ts", … }]` — the head's name for the file, not the holder's `src/big.ts` — never in `removed` (§6.2.1) |
| DF19l | A rename map handed to `buildDiff` sends two base paths onto one head path, or onto a path the base also skipped — git writes neither | the same `symbols[]` and `notCompared[]`, byte for byte, whatever order the map and the skip lists are in; a `notCompared[]` entry for each base record that reaches a head one (§3.5.1, §6.3) |
| DF19m | Two Symbols of one kind with no `extKind`, one logic fingerprint that names something and one syntax fingerprint, in two files, become one in a third file | the one the survivor pairs with is `moved` (§3.3); the other is `removed` with `duplicateOf` naming the survivor, and `summary.removedDuplicates` is 1. With the logic naming nothing, the survivor of another kind, its body written otherwise (same logic, other syntax), or an `extKind` on the removed Symbol (a Next.js `GET` in `app/api/v1/users/route.ts` deleted beside an identical one in `app/api/v2/users/route.ts`), the removal carries `duplicateOf: null`. A deleted twin of an unchanged Symbol names that Symbol; of several head Symbols with its body, the closest name, and the lower id of two equally close, whatever order the head lists them in (§3.5.2) |
| DF19m1 | `roundCents` removed from `src/money.ts` beside an unchanged byte-identical `roundCents` in `test/money.test.ts` (`inTestFile`), or in a generated file; a test helper removed beside an identical one in a generated file, and generated code beside an identical test helper | `duplicateOf: null`, so `--fail-on removed` counts the removal. A test helper removed beside an identical one in authored code or in another test file, generated code beside one in authored code or another generated file, and a Symbol of a generated test file beside one in another generated test file, name that Symbol; the last beside one in a plain test file, and a test helper beside one in a generated test file, are bare. Authored code removed beside identical copies in a test file and in authored code names the authored copy, whichever name is closer (§3.5.2) |
| DF19n | The base holds a Component edge `billing` → `pricing`; the head skips a file under `billing`'s root, or only one under `pricing`'s (or the base skips one under `billing`'s and the head holds the edge) | `dependencies.unknown` with `absentFrom: "head"` and every skipped file of `billing` in `lostFiles[]`, never `removed`; a file of `pricing` alone leaves the edge `removed`; the base skipping is `unknown` with `absentFrom: "base"` (§6.2.1) |
| DF20 | A pair whose stage-4 composite equals its row exactly: member 3/4 with signature 11/12, and member 7/10 with an identical signature, at 0.85; an identical member with signature 5/6 at 0.95; an identical member and signature at 1.0. End to end, `AccountService.createUserAccount(a: string, b: number, c: Date, d: boolean)` moved file and renamed `createUserAccountRecord` with `d: Options` | paired, rationale: "name-signature" — the composite is a fraction compared exactly (§3.4.3); one step below (two of four inputs retyped, a member of 7/11, its only input retyped at 0.95 or 1.0) added: 1, removed: 1 |
| DF20a | Two bases score the same composite for one head, made of different axes — one renamed its member (3/4, signature 11/12), the other kept it (1, signature 1/2) | the lower base id pairs, whichever of the two it is (§3.8) |
| DF20b | A Symbol whose name says too little, a Symbol with no signature, and a pair the owner gate refuses after clearing its row, each with a logger | the same result as without one, byte for byte, and one `debug` line per Symbol or refused pair naming the rule (§3.4.7); one naming the score and the threshold for a pair of one member name that scored below its row, and none for a pair stage 4 made, one of two names that scored below its row, one whose Symbols pair elsewhere, or an owner §3.4.8 paired through its members |
| DF20c | `diff.nameSignatureThreshold` set: `UserRepo.getUser` → `UserRepo.getUsers`, scoring 2/3, at 0.66 and at 0.67; DF20's three-token pair scoring exactly 0.85 at 0.85 and at 0.86; `UserRepo.get` whose only input changed type at 0.9, and with no threshold set | paired, rationale: "name-signature", at 0.66, 0.85 and 0.9; added: 1, removed: 1 at 0.67, 0.86 and with none — one threshold for every head, whatever its member name's token count (§3.4.4) |
| DF20d | A head `UserRepo.delete` and a base `UserRepo.save` of the same signature, at 0.5, 0.3, 0 and 0.51; the same pair with another signature at 0; with a logger, `UserRepo.findUser` and `InvoiceClient.sendReminder`, the same signature, at 0.5 | Paired at 0.5, 0.3 and 0, though no token is shared and the index would reach no base, and nothing at 0.51; paired at 0; one `debug` line naming the pair the owner gate refused (§3.4.0, §3.4.7) |
| DF20e | A threshold of 0, with two top-level `main`s of one signature, or two `OrderService` classes with no signature | Neither pairs: the rules of §3.4.3 come before any threshold |
| DF20f | `buildDiff` given a threshold of 0.855, -0.01, 1.01 or `NaN`; 0.855 with two empty IRs; 0 over 1,000 removed and 1,001 added methods of one owner, sharing no token | `DiffError` `invalid-name-signature-threshold` naming the value, and no diff, though stage 4 has nothing to compare in the second; `name-signature-candidates-exceeded` naming 0 and the limit in the third |
| DF20f1 | `buildDiff` given a `delta.lineFuzz` of 999, with a pair that changed and with none | `DiffError` `invalid-line-fuzz` in both |
| DF20g | A diff built with a threshold of 0.7, and of 0; with `null`, or with none; a `matching` that is empty, names another key, or holds 1.01 | `matching: { nameSignatureThreshold: 0.7 }`, valid against `aburi.diff.v1.json`, and `{ nameSignatureThreshold: 0 }`; no `matching` key (§7.1); each refused by the schema |
| DF20h | `Repo.getAlphaBetaGammaDelta` → `Repo.getEpsilonZetaEtaThetaIota`, one word of ten kept and an identical signature, at 0.55 and at 0.56 | Paired at 0.55, whose score it equals exactly, and not at 0.56: the threshold is the hundredths written, not their binary approximation |

## 10.1 Diff schema compatibility policy

The compatibility policy of `aburi.diff.v1.json` matches the IR schema (ir-schema.md §15).
In particular, because the CI gate (`aburi diff --fail-on`) depends on it:

- Adding a `MatchRationale` enum value is **breaking** (consumers' `--fail-on` settings depend on fixed values)
- Adding a status enum value (`added` / `removed` / `changed` / `moved` / `moved+changed` / `dropped-toggled` / `unknown`) is **breaking**
- Adding a `summary` field is non-breaking
- Adding an optional boolean to `SymbolDelta` or to a `moved` entry is non-breaking, and the producer emits it unconditionally, `false` included, for the reason the next row gives
- Adding an optional array is non-breaking on the same terms — to `componentDiff` / `dependencyDiff` or to the document itself — and carries one extra obligation: a reader must be able to tell "the writer had nothing to report" from "the writer predates the field". Where no arithmetic elsewhere in the document supplies that — which is everywhere in a diff but one, below — the producer emits the key unconditionally, empty included, and optionality in the schema covers only documents written before it existed. This is where the diff parts company with the IR, whose Class B fields (ir-schema.md §1.1) are omitted when empty: an IR reader can fall back on `totalFiles - parsedFiles`, and a diff reader has nothing to fall back on. The exception is `ArrayDelta.modifiedFrom`, which is omitted where `modified` is empty: it is as long as `modified`, so there its absence says nothing is missing, and beside a `modified` that holds something it says the writer predates the field (§5.2.5)
- Adding an optional object to the document is non-breaking when its absence is unambiguous by construction. `matching` is written only when a caller replaced a default the matcher would otherwise apply (§3.4.4), and a writer that predates it had no way to replace one, so in a document of either age, absence means every default held
- Adding an optional scalar to an entry is non-breaking, and unlike an array it may be left out when it has nothing to say, provided its absence is unambiguous by construction. `NotComparedFile.basePath` and `SymbolUnknown.lostPath` are the cases: each is written only when git renamed the file between the revisions, and a writer that predates them did not look across a rename at all, so it never produced an entry that needed one. In a document of either age, absence means "the other name is the same", and nothing has to be emitted to say so. `throughMembers` on a `moved` or `moved+changed` entry is another: a writer that predates it never paired an owner through its members (§3.4.8), so in a document of either age, absence means the pairing rests on its rationale alone. `throughRoutes` is a third, on the same terms (§3.2.1), and `IRRef.mergeBaseOf` a fourth: a writer that predates it wrote the merge base's commit as `ref`, which is still what `ref` holds (§7.1). A scalar whose absence an older writer could have meant differently is emitted unconditionally, as the `SymbolDelta` booleans are, and as `SymbolRemoved.duplicateOf` is, `null` included: a writer that predates it reported every removal bare, duplicate or not (§3.5.2). `SymbolDelta.logicRenames` is an optional array on the same terms: emitted on every delta, empty included, so an empty list says no rename accounts for the change and a missing key says the writer did not look (§5.8).

## 11. Design decisions

### 11.1 Why a staged matching pipeline

A single mechanism (ID match only) produces massive false add/remove on file renames, method renames, and refactors.
Applying multiple mechanisms sequentially, settling from the most trustworthy stage down, raises precision:

1. ID match (definitive information)
2. git rename (physically definitive), then the endpoint both serve (what its callers know it by, §3.2.1)
3. logic fingerprint match (semantic identity)
4. name + signature similarity (heuristic)

The stage-4 threshold of 0.85 is provisional; it will be tuned on real projects. Until then a workspace whose names the table does not suit sets its own (§3.4.4).

### 11.2 Why dropped is excluded from stage 3

Dropped symbols with `fingerprint.logic = "000000000000"` would "match" each other in bulk, producing meaningless pairs.
Dropped symbols are settled first by stage 1 (exact ID match); the remainder is picked up cheaply by the dedicated weak matcher of stage 4.5 (`lastSegment + basename`, §3.4.5).
Stage 4.5 runs with the false-positive risk priced in, under the premise that "dropped is outside the IR's primary field of view, so the impact is small" — but only on a key that identifies one symbol on each side, because a basename every symbol shares prices in no risk, it pairs at random.

### 11.3 Why line fuzz (±2) is used only for delta display

Including line numbers in fingerprint computation would change every logic FP the moment a single blank line is inserted. Fingerprints are kept line-free ([`fingerprint.md`](./fingerprint.md) §4).
However, listing rules that differ only in line as distinct items hurts delta readability. Lines therefore enter the delta only as offsets from the Symbol's first line, to pair an edited element with its predecessor (±2) and to rank equal sets of pairings (§5.2.0); both happen at display time only.

### 11.4 Why unchanged is excluded from the output

Emitting every unchanged Symbol would make the diff as large as the IR itself and impractical. Only a count is provided in the summary; for details, refer to the IR itself.

### 11.5 Why git is not required

In CI environments, git history can be shallow (`shallow clone`), so git rename detection is not always available. Making the fingerprint-based fallback (stage 3) mandatory keeps the diff working without git.

### 11.6 Purpose of collapsed Markdown sections

Symbols that only moved, or whose logic only a rename changed, need not be seen by reviewers. Collapsing them keeps PR comments readable while preserving all information. GitHub's `<details>` element is collapsed by default.

A Symbol only whose syntax fingerprint moved is not one of them. The fingerprint is blind to formatting, so its code did change, and what changed can be a call no rule reads: such a Symbol whose calls changed is left open, and the others are collapsed with the lines that differ, not a name alone.

Type changes are collapsed for another reason: they are worth reading, but they are many where the logic is few. One field renamed in a request body edits the DTO, the interface the client declares and every type alias over them, and listing each one open would push the logic changes that use them down the comment. It still ranks above the Slice View, so the size cap keeps it as long as any section below the logic changes.

### 11.7 Why component / dependency diffs are separated from the Symbol diff

Component / Dependency changes are architecture-level changes. Mixing them with Symbol additions/removals hurts clarity. They are managed in separate top-level fields and given separate sections in the Markdown as well.

### 11.8 Why a plugin-set difference is a warning, not a field of the Diff

If base and head have different plugin sets, the same source yields different IRs. This is a difference in "observation", not "meaning".
The diff works under the premise of "trusting the IR", so it does not discount a change it can trace to a plugin: it reports what the two documents say. That holds for a language plugin's grammar too: two IRs that record different `grammarRevision`s have their syntax fingerprints compared as written, and the warning names the grammar ([`fingerprint.md`](./fingerprint.md) §5.6). The CLI compares the `generator.plugins[]` each IR records and warns on stderr when they differ ([`cli-spec.md`](./cli-spec.md) §6.6), which needs no schema change and reaches the reviewer reading the run. A field in `diff.json` would be an additive change to `aburi.diff.v1`, and is left until a consumer of the artefact needs it.

### 11.9 Why a rename is accounted for by the diff, not normalized away by the fingerprint

A fingerprint is computed from one document, and a rename is a relation between two: no value `logic` could hash for `this.cats` says it was `this.storedCats` before. Hashing a field's position or its member id instead of its name would not help either, since the id holds the name, and a position moves whenever a field is added above it. The diff holds both documents and the pairs it made, so the evidence that a name was renamed, and where it is read, is there (§5.8).

Leaving `logic` as it is also keeps it meaning one thing: the hash of the rules, effects and middleware as written. `logicChanged` still says that hash moved, and `logicRenames` says why, so a reader that gates on the fingerprints sees what it always saw, and one that reads the explanation can set the change aside. Accounting for a rename only where a declaration says it happened is what lets the report and `--fail-on logic-changed` do so: a body that starts reading a different binding under a new name is a logic change, and the diff cannot tell it from a rename without that declaration.
