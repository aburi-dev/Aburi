---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

A field made optional, a union that took one more value, or a DTO that lost a property is now a change `aburi diff` reports, where before every interface, type alias and class of fields was dropped with zero fingerprints and stayed `unchanged` whatever its members became. A language plugin may implement `describeShape`, which `@aburi/lang-typescript` does: the scan records the members of a Symbol's data shapes as `Symbol.shape` (`{ name, text }`, normalized and sorted) and hashes them into `fingerprint.shape`. A dropped data model carries them beside its three zero fingerprints, and so does a kept Symbol an interface is merged into, as `interface Invoice` beside `namespace Invoice { … }` or a class of behaviour, beside its own three. The diff compares that hash, sets `delta.shapeChanged`, and lists the members added, removed or written otherwise in `delta.shape`; the pair is `changed`, or `moved+changed` where it also moved. `diff.md` writes these under a folded `## 🧬 Type changes` after Logic changes, as `- member amount: number` / `+ member amount?: number` lines, each entry with a **Named by** line counting the head's signatures that name the type, and the **Entry points** above them. `--fail-on shape-changed` gates on them alone; they count under `changed` as well, so a gate meant for code alone writes `api-changed,logic-changed`. `aburi explain` lists a Symbol's members and their hash.

A `describeShape` answer that is neither null nor a list of string `name` and `text` pairs withdraws its file with `code: "shape-malformed"`, naming the plugin and the Symbol, and `readIR` refuses a Document whose `fingerprint.shape` is not the hash of its `shape`.

A base IR written before this release carries no shape, so comparing it with a new head reports every Symbol that declares a data shape as changed, each member added, and `diff.md` says so beside them. The canonical spelling of a class field written with `!` loses the space before it (`createdAt!: Date`), which reaches the rule text, and so the `logic` fingerprint, of a function that returns a class expression holding such a field: against an IR stored by an earlier release, that function reports a logic change. A `base..head` diff scans both sides with one release and is unaffected.
