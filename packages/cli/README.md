# @aburi/cli

The `aburi` command-line entry — wires
[`@aburi/config`](../config) +
[`@aburi/core`](../core) +
[`@aburi/diff`](../diff) +
[`@aburi/markdown-projection`](../markdown-projection) +
[`@aburi/graph-view`](../graph-view) into the subcommands
defined in [`docs/design/cli-spec.md`](../../docs/design/cli-spec.md).

## Subcommands

- **`aburi init`** — autodetect the workspace, write `aburi.json` with the
  detected languages / frameworks / components. `--force` overwrites, and says so on
  stderr. Without `--output` it is written at the workspace root, whichever directory below it the
  command runs in; `--with-suggestions` names each detected first-party plugin the workspace has not
  installed, with the install command for the workspace's package manager (and as a
  `// Suggested install:` comment when the output is `.jsonc`);
  `--respect-gitignore` / `--no-respect-gitignore` decides whether the language census
  and the nx project search read `.gitignore` (honoured by default).
- **`aburi scan`** — load config, resolve plugins, run `@aburi/core` scan,
  emit IR JSON + workspace / component Markdown. `--format json|md|both`,
  `--ignore <glob>` (repeatable),
  `--respect-gitignore` / `--no-respect-gitignore`, `--compact` / `--no-compact` (default:
  the config's `output.compact`, as `--format` defaults to its `output.format`), `--quiet` (the census
  lines alone on stdout), `--no-timestamp`, `--strict` / `--no-strict` / `--discover` (undeclared plugin
  vocabulary: exit 3, or keep it and write `aburi-vocab-discovered.json`),
  `--lsp` / `--no-lsp` (override `lsp.enabled`), `--concurrency <n>` (worker
  threads extracting the files: one fewer than the processors by default, fewer for
  a small workspace or little free memory, `1` for none; the output is the same at
  any value), `--graph` (also write the graph view, static files a browser opens from disk, to
  `graph/` in the output directory). A config that loads no language plugin exits 2.
- **`aburi watch`** — `aburi scan`, then again each time a file in the workspace changes (a
  batch closes 200 ms after its first change; the scans' own outputs and what the walk passes
  over, `ignore`, the drop patterns, nested checkouts and `.gitignore`, start none; the config
  does wherever it lies), naming the change on stderr. A failed scan is said and the watch goes
  on. `--diff` writes the changes since the scan before as `aburi diff` would, `diff.md` and
  `diff.json` as `--format` says, and prints their glyph line. Runs until a signal; plugins load
  once, and a change to their code ends it with exit 1.
- **`aburi diff`** — two dispatch paths:
  - `<base>..<head>` — `git rev-parse --verify` on both refs, shallow-repo
    guard, `git worktree add --detach` to materialise base, scan both sides,
    diff. On two or more CPUs the two scans run at once, the base on a worker
    thread, with the output of running them in turn; `--no-parallel-scans` runs
    them in turn, which uses less memory, and `--parallel-scans` runs them at
    once on one CPU; `--concurrency <n>` sizes each scan's worker threads, and
    two scans running at once each have half the free memory, and by default
    half the processors. Rename collection failures warn on stderr rather than silently
    leaving a move to its name and body, and to `removed + added` when both
    changed.
  - `<base>...<head>` — the same, with the merge base of the two refs
    (`git merge-base --all`) as the base, as a GitHub compare URL reads; no
    merge base, or more than one, is exit 2.
  - `--base <ir.json> --head <ir.json>` — file mode, skips git entirely.
  `--fail-on <spec>` supports the full grammar (see below) and returns
  `EXIT.GATE = 3` when a clause trips. Without it the config's `diff.failOn` is the gate, read from
  the base revision of a ref diff, so a change is not judged by a gate it edits. `--filter <statuses>` lists only those statuses'
  changes in `diff.md`, with a note saying how many it left out; `diff.json`, the glyph line
  and `--fail-on` still read every change. `--quiet` prints the glyph line alone. `--graph`
  writes the graph view of the head with each change marked on its Symbol.
- **`aburi explain`** — four-arm dispatch: full Symbol id (`ts:src/foo.ts#Foo.bar`),
  file path (all Symbols in the file, workspace-root-relative), glob over the whole
  `Symbol.name` (`*Service.create*`: `*` any run, `?` one character; every match, exit 0),
  or a case-sensitive `Symbol.name`, whole or, when no Symbol has that name, a substring.
  Several hits exit 2 with the candidate list. `--max-bytes <n>` caps a file's or a glob's answer, keeping whole Symbols
  under a note; `--debug-resolution` rescans and appends the per-call resolution table.
- **`aburi vocab`** — `list | effects | extkinds | plugins | who-owns <value>`: load the
  configured plugins and `frameworkHints` without scanning, and list the core effect ids
  beside what each manifest declares, or name what owns one value in each vocabulary it is
  in (exit 1 when nothing does). `--json` writes one JSON object instead of the table.
- **`aburi doctor`** — check the config, each plugin entry (loaded and initialized one at a
  time), how the plugins fit the workspace's languages, frameworks and dependencies, the
  language servers `lsp.enabled` starts, and what a ref diff needs from git, without scanning.
  One `pass` / `warn` / `fail` / `skip` line per finding, or `--json`; exit 1 when a check fails.
- **`aburi serve`** — a Language Server Protocol server on stdin and stdout
  ([`docs/design/language-server.md`](../../docs/design/language-server.md)): hovers with the
  `aburi explain` answer and what changed since `--base` (default `HEAD`), a code lens naming
  each Symbol's effects, the call hierarchy, and an Information diagnostic on each Symbol the
  change did more than reformat. It scans as `aburi diff <base>..HEAD` does on each save, every
  side on worker threads, sharing the extraction cache; stdout carries the protocol alone.

Every command takes `--cwd <path>`, before it or after it, and runs as if it were started in
`<path>`: the config is looked for from there, a relative path in another option or argument, or
in `ABURI_CONFIG`, resolves against it, and `aburi diff` reads the git repository it is in. A link
in it is followed, as `cd` follows one.

## `--max-bytes`

`aburi diff --max-bytes <n>` caps `diff.md` at n UTF-8 bytes, least-important-first: sections are
kept most important first at their smallest — a section of whole symbols as one name-and-location
line per symbol — and one is dropped only when it cannot fit even beside every more important one
cut that far; the lists then get their full entries back from the top as the budget allows, and a
list too long to fit even as names keeps as many of them as the room left holds and counts the
rest. A note under the Summary names each kind — a byte cut would leave a `<details>` block or a
code fence open. It exists because a GitHub comment body cannot exceed
65536 bytes and the report is written to be pasted into one: at roughly 210 bytes per symbol, a
few hundred added symbols is enough to be refused. `diff.json` is never capped, and when the cap
changed the report the uncapped Markdown is written beside it as `diff.full.md`.

## `--fail-on` grammar

Comma-separated clauses, or one `--fail-on` per clause: a repeated `--fail-on` adds
its clauses after the earlier ones. Every clause supports an optional `:>N` count
threshold. Empty `--fail-on ""` is rejected (silent gate = green pipeline = bug), and so is
an empty clause (`added,`, `added,,removed`).

- Status tokens: `added`, `removed`, `changed`, `moved`, `moved+changed`, `dropped-toggled`, `unknown`.
  `removed` leaves out a removed duplicate: a removal whose head revision holds a Symbol of its
  kind with the same body, when that body names something and no framework plugin classified it.
  A copy kept only in a test or generated file makes no removal from authored code a duplicate.
- Subtypes: `dropped-toggled:to-dropped`, `dropped-toggled:to-kept`, and `removed:duplicate` for the
  removed duplicates `removed` leaves out. A `removed` clause with no `removed:duplicate` beside it
  names those it left out on stderr.
- Delta axes: `api-changed`, `logic-changed`, `syntax-changed`, `shape-changed`, `confidence-changed`.
  `shape-changed` counts the interfaces, type aliases and classes of fields whose members changed,
  an interface merged into a namespace or a class included, which `changed` counts as well.
  `logic-changed` leaves out a logic change a rename alone accounts for (a class field, a Symbol
  the diff paired under its new name, a parameter), which `logic-changed:renamed` counts. A
  `logic-changed` clause with no `logic-changed:renamed` beside it names those on stderr.
- Effects: `effect-added` and `effect-removed`, or of one kind, `effect-added:db.write`: the Symbols
  that gained or lost an effect, the ones that come to it through a function they call included.
- What a request meets: `middleware-removed` for a route left without a middleware it had,
  `route-removed` for an endpoint nothing serves any more, and `route-changed` for a handler that
  answers another endpoint, each read under `--fail-on-scope exported` as without it.

Examples: `--fail-on removed`, `--fail-on changed:>5`, `--fail-on effect-added:db.write,middleware-removed`.

A tripped clause prints `--fail-on <clause> tripped (observed: N <token>)` on stderr and names the
Symbols or endpoints it counted below it, one per indented line, ten at most, each with what was
gained, lost or moved where the id does not say.

## Terminal output

stdout carries results and is never coloured. On a terminal, stderr colours warnings, errors and
the log, and draws a progress line for each scan (`extracting 412/5002 files`), erased before
the results are printed. `--no-color`, `NO_COLOR`, `FORCE_COLOR` (which wins over `NO_COLOR`)
and CI mode (`CI` set, or `--ci`) decide the colour; the progress line is drawn only on a terminal
outside CI mode. At `--log-level debug` an error that exits 1 or 3 is followed by its stack trace.

## Exit codes

| Code | Meaning |
|---|---|
| `0` `SUCCESS` | Command finished, no gate tripped. |
| `1` `RUNTIME` | Unexpected runtime failure (IO, a `--cwd` the filesystem fails to read, unhandled exception). |
| `2` `INPUT_ERROR` | Bad argv (an option that takes one value given twice, an empty path, or a `--cwd` that names no directory it can read and enter, included), missing / malformed input, ambiguous explain target, `--fail-on` grammar error. |
| `3` `GATE` | `--fail-on` clause tripped, a plugin failed to load or broke a contract that holds for every file (a Promise from `classify`, a Symbol id with no valid language prefix, a value it refused through `ctx.registry`, which `--discover` does not let through), a scan the command ran did not exit clean, or the answer would not be safe — `aburi explain` against an IR that names the file in question as one it never analysed. |

## Install

```bash
pnpm add -D @aburi/cli
pnpm exec aburi --version
```

`@aburi/cli` also exports the same command handlers programmatically
(`runInit`, `runScan`, `runDiff`, `runExplain`, `runVocab`, `runCli`, `parseFailOn`,
`evaluateFailOn`, `DIFF_JSON_FILENAME`, `DIFF_MD_FILENAME`, …) so integration
tests can drive the CLI without spawning a subprocess. `directoryFault(path)` says
what keeps a run from starting in a directory, as `--cwd` checks it: `null`, or
what to say of the path and whether the path is at fault (`EACCES`) or the
filesystem is (`EIO`).

`runCli({ argv, stdout, stderr, env, cwd })` returns the exit code and never
calls `process.exit` itself — the caller decides whether to `process.exit(code)`,
assign `process.exitCode`, or ignore it entirely. That is what lets the
integration suite drive the CLI with captured streams and assert on the exit
code without terminating the test process. A CLI entry point should assign
`process.exitCode`, as the `aburi` bin does: `process.exit()` can truncate
output still being written to a pipe (`aburi scan … | head`). Like the bin, it
should also listen for `error` on its output streams, ignore `EPIPE`, and keep
any other error rather than throw it, setting a non-zero `process.exitCode`
once the event loop drains (`beforeExit`). Node reports both a reader that
closed early (`| head -1`) and a write the descriptor refused as that event;
with no listener, or one that rethrows, the process ends at that write, before
`aburi diff` removes its base worktree. The streams to listen on are the
`stdout` and `stderr` it passes, unless they are in-memory captures, and
`process.stdout` and `process.stderr` in any case. The scan's log goes to the
`stderr` passed in, but what a plugin prints with `console.log` or
`console.error` goes to the process's own streams, whichever were passed.

## See also

- [`docs/reference/cli.md`](../../docs/reference/cli.md) — per-subcommand flags and examples.
- [`docs/design/cli-spec.md`](../../docs/design/cli-spec.md) — CLI contract.
- [`packages/github-action`](../github-action) — GH Action wrapper.
