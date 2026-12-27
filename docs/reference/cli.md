---
description: "Every aburi command and flag: init, scan, watch, diff, explain, vocab, doctor, serve, exit codes and the --fail-on grammar."
---

# CLI reference

```
aburi <command> [flags]
```

| Command | Purpose |
|---|---|
| [`init`](#aburi-init) | Detect the project and write `aburi.json`. |
| [`scan`](#aburi-scan) | Analyse the workspace; write the JSON analysis and Markdown. |
| [`watch`](#aburi-watch) | Scan, then scan again each time a file in the workspace changes. |
| [`diff`](#aburi-diff) | Compare two revisions; write the review report. |
| [`explain`](#aburi-explain) | Print the detail for one symbol. |
| [`vocab`](#aburi-vocab) | List the effect ids and extension kinds your plugins declare, and who owns each. |
| [`doctor`](#aburi-doctor) | Check the config, the plugins, the language servers and git before a scan or diff needs them. |
| [`serve`](#aburi-serve) | Run a language server, so your editor shows what Aburi sees as you edit. |

`-v` / `--version` and `-h` / `--help` work anywhere and exit `0`.

`--cwd <path>` runs any command as if you had started it in `<path>`, before the
command or after it: the config is looked for from there, a relative path in
another flag or argument, or in `ABURI_CONFIG`, resolves against it, and
`aburi diff` reads the git repository that directory is in. A relative `<path>`
resolves against the directory you are in, and a link is followed as `cd`
follows one. One that does not exist, is not a directory, or cannot be read or
entered exits `2` before anything is read or written; `--help` and `--version`
do not check it. Below, *the working directory* is `<path>` when `--cwd` is
given.

```bash
aburi --cwd packages/billing scan
aburi diff main..HEAD --cwd ../service --fail-on removed
```

`--log-level debug|info|warn|error` works on every command too, before it or after it. It
sets how much of the run's log
(`warn: Skipped src/legacy.ts: parse reported a non-recoverable error at 12:4 — …`) reaches
stderr, from `aburi scan` and from the scans `aburi diff` and `aburi explain` run. The default,
`warn`, shows the `warn:` lines; `info` adds a line for each file `aburi scan` removes, `debug`
a line for every file extracted as well, and `error` shows none of it. Its lines
name no scan; `aburi diff` writes the base's before the head's. At `debug`, `aburi diff` also
writes a `diff/stage4:` line for what it would not pair by name, saying why: a Symbol whose name
says too little (`render`) or that has no signature; a pair whose owners do not correspond; a pair
of one name whose signatures differ too much, with its score and the threshold
(`they scored 0.9, under 0.95`); and a class, namespace or object whose members paired but which it
would not pair through them. A removed and an added Symbol of two names that only came close get no
line. The `⚠` warnings are printed whatever the level. Any other value exits `2`. At `debug`, an error that ends the run with exit `1`
or `3` is followed by its stack trace and those of its causes.

On a terminal, stderr is coloured (warnings yellow, errors red, the log dim) and a progress line
names the phase of each scan — `extracting 412/5002 files` — redrawn in place and erased before
the results are printed. stdout is never coloured, so piping it gives the same bytes wherever you
run. `--no-color` turns the colour off, before the command or after it, and `--ci` behaves as
the `CI` variable does (below) for a CI that does not set it.

An option that takes a value takes one. Given twice (`--config a.json --config b.json`), the
command exits `2` and names it rather than keep one and drop the other without a word.
`--ignore` and `--fail-on` add up instead. A flag, which takes no value, can be repeated, and of
a `--x` / `--no-x` pair the last one written applies. An option that takes a path exits `2` on an
empty one (`--config ""`, `--output-dir ""`) rather than read it as the option left out or as the
working directory.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Success, no gate tripped. |
| `1` | Runtime failure: an I/O error (a write the disk refused to an output file says which command and which output; one refused on stdout or stderr lets the run finish and clean up, then names the stream on the other: `aburi: could not write to stdout: EBADF: bad file descriptor, write`; a file or directory the scan may not read is named), an unexpected exception, `explain` found no match, `vocab who-owns` found no owner, or a `doctor` check failed. |
| `2` | Bad invocation: an unknown flag, an option that takes one value given twice, an empty path, a `--cwd` that names no directory it can read and enter, a missing input file, a malformed IR file, a malformed `--fail-on`, an ambiguous `explain` target, a ref `diff` cannot resolve, an output path a file already stands on, a config that loads no language plugin. |
| `3` | **Gate.** A `--fail-on` clause tripped, a plugin failed, or the scan read too little of the workspace to be trusted. `vocab` exits `3` for a plugin that fails to load too. |

CI gates on `3`. A reader that stops early does not change the code:
`aburi diff main..HEAD | head -1` exits `0` or `3` as it would without the pipe.

## Environment variables

| Variable | Effect |
|---|---|
| `ABURI_CONFIG` | Config file path. The `--config` flag wins over it. |
| `ABURI_LOG_LEVEL` | The same as `--log-level`, which wins over it. A value other than the four levels is ignored. |
| `CI` | CI mode: no progress line, no colour unless `FORCE_COLOR` is set, and `aburi scan` behaves as under `--no-timestamp`. The same as `--ci`. |
| `NO_COLOR` | Set to anything but blanks, no colour. |
| `TERM` | `dumb`: stderr counts as no terminal, so no progress line and no colour unless `FORCE_COLOR` is set. |
| `FORCE_COLOR` | Empty, `1`, `true`, `2` or `3`: colour even when stderr is not a terminal, and in CI mode. Any other value, `0` and `false` among them, turns it off; the value is read as Node reads it, case and blanks included. It wins over `NO_COLOR`, and `--no-color` wins over it. It never brings the progress line, which is drawn only on a terminal outside CI mode. |

## Config discovery

1. `--config <path>`
2. `ABURI_CONFIG`
3. `aburi.jsonc`, else `aburi.json`, walking up from the working directory
4. Built-in defaults. They load no plugin, so a command that scans exits `2` and asks you to run
   `aburi init`.

Paths you give to `--config` resolve against the working directory. Paths
*inside* the config resolve against the workspace root, which need not be the
same directory. `aburi scan` warns you when the two differ.

`aburi diff` in ref mode settles *which config file to read* once, before it
checks the base revision out, and by default scans **both** revisions with it;
`--base-config` gives the base scan one of its own. The workspace root stays
per-scan. See [`aburi diff`](#aburi-diff) below.

---

## `aburi init`

```
aburi init [--output <path>] [--force] [--with-suggestions]
           [--respect-gitignore | --no-respect-gitignore]
```

Detects the workspace layout, languages, frameworks, and components, and writes
a config file. The config names the language server for TypeScript under
`lsp.servers`, with `lsp.enabled` false: `typescript-language-server` beside a
TypeScript before 7, and TypeScript's own `tsc --lsp --stdio` from 7 or with
none installed. `init` says whether it found the command, and you turn LSP on
with `"enabled": true` or `aburi scan --lsp`. A `tsc` that serves no language
server, such as a global TypeScript 6, is named with the reason.

The config goes to the workspace root, whichever directory you run `init` in,
because its component paths are relative to the root and every command below it
finds the config there. If a config already stands between the working directory
and the root, `init` is about that one: it exits `2` naming it, or overwrites it
under `--force`.

| Flag | Effect |
|---|---|
| `--output <path>` | Write somewhere else, relative to the working directory. An `aburi.json` beside an `aburi.jsonc` is refused, since discovery reads the `.jsonc` instead. An `aburi.jsonc` beside an `aburi.json` takes `--force`, since discovery would read it in place of the `.json`. Directories in the path are created if they are missing; a path that cannot hold a file — an existing directory, or a file sitting on its parent path — exits 2 and names it. |
| `--force` | Overwrite an existing file, or write an `aburi.jsonc` that hides an existing `aburi.json`. Without it, either exits `2`. |
| `--with-suggestions` | Name the plugin packages it wrote that your project has not installed, with the command that installs them for your package manager (`pnpm add -D -w …`, `npm install -D …`, …). An `aburi.jsonc` also gets the command as a comment; an `aburi.json` stays plain JSON. When the language server the config names was not found, or did not answer, `lsp install:` gives the command that installs its package too. |
| `--no-respect-gitignore` | Include git-ignored files when taking the language census, and git-ignored `project.json` files when finding nx projects. A git-ignored directory Aburi may not list then stops `init`. |

```bash
aburi init
aburi init --with-suggestions --output config/aburi.jsonc
```

---

## `aburi scan`

```
aburi scan [--output-dir <dir>] [--format json|md|both] [--no-md|--no-json]
           [--ignore <glob>]... [--respect-gitignore | --no-respect-gitignore]
           [--strict | --no-strict | --discover] [--lsp | --no-lsp]
           [--compact | --no-compact] [--graph] [--quiet] [--no-timestamp] [--concurrency <n>]
           [--no-cache] [--config <path>]
```

Analyses the workspace and writes `aburi.ir.json`, `workspace.md`, and
`components/*.md`. After writing, it removes what an earlier run wrote there that this one
does not: the output a `--format` leaves out, and the page of a component that has since been
renamed or removed. `aburi.ir.json` and `workspace.md` are recognised by name alone, so a file
of yours under either name goes too. A page in `components/` is recognised by its name and its
first line both: it is Aburi's only when it is named after a component id and its first line is
that component's `# Component: <id>` heading, so your own files there stay. A scan that fails
before it has written everything removes nothing. `--log-level info` prints a line for each
file removed.

| Flag | Effect |
|---|---|
| `--output-dir <dir>` | Where to write. Falls back to `output.dir` in the config, then `.aburi`. Created if missing; a path a file already stands on exits `2` and names it. A `.aburi` the run creates directly in the working directory gets a `.gitignore` that ignores all of it, so git passes over it; a directory that was already there, or one anywhere else, is left as it is. |
| `--format <fmt>` | `json`, `md`, or `both`. Falls back to `output.format` in the config, then `both`. Without `--format`, `--no-md` and `--no-json` each drop one output. With it, a `--no-*` that would drop an output `--format` includes exits `2`, and so does dropping both. Any of the three replaces `output.format` for the run: `--no-json` writes the Markdown alone whatever the config says. |
| `--ignore <glob>` | An extra exclusion for this run. Repeatable. An empty one exits `2`. |
| `--respect-gitignore` / `--no-respect-gitignore` | Override the config for this run. |
| `--strict` / `--no-strict` | Override `strict` for this run. Strict stops at a value a plugin emits without its manifest declaring it; off, the scan keeps it and records it in `aburi-vocab-discovered.json`, which a strict scan that completes removes again. |
| `--discover` | The same as `--no-strict`. With `--strict`, exits `2`. |
| `--lsp` / `--no-lsp` | Override `lsp.enabled` for this run. `--lsp` still needs a server under `lsp.servers` to talk to. |
| `--compact` / `--no-compact` | JSON on one line, or indented. Falls back to `output.compact`, then indented. |
| `--graph` | Also write the [graph view](#the-graph-view) to `graph/` in the output directory, in place of an earlier one. A scan without it leaves an earlier view as it was. |
| `--quiet` | Print the two census lines alone on stdout, not the path of each file written. stderr is unchanged. The first line gains ` · <n> unnameable` when files were left out because the IR cannot spell their names. Read a count by its label, not its position: a field may be added at the end of a line. Of the `calls` line, read the part before the `;`, since what follows counts the calls of generated files alone under the same labels. |
| `--concurrency <n>` | How many worker threads extract the files. By default one fewer than the processors, fewer when free memory or a small workspace calls for it; `1` extracts every file on the main thread. The output is the same at any value. |
| `--no-cache` | Neither read nor write the extraction cache (below). The output is the same either way. |
| `--no-timestamp` | Omit `discoveredAt` from `aburi-vocab-discovered.json`. Implicit when `CI` is set. `aburi.ir.json` carries no timestamp either way. |
| `--config <path>` | Use a different config file. |

```bash
aburi scan
aburi scan --format json --compact --output-dir dist/aburi
aburi scan --ignore 'src/generated/**'
aburi scan --quiet
aburi scan --graph
```

### The graph view

`--graph` writes a set of static files to `graph/` in the output directory. Open
`graph/index.html` in a browser, straight from disk: it needs no server and makes no network
request, so a view of private code can be attached to a CI run or shared as a zip.

- **Components** draws each component above the ones it depends on, with its symbol count, how
  many of them changed and the effects they perform. The table under it lists every dependency.
- **A component** lists its dependencies, its boundaries (the routes, handlers and jobs it is
  entered by, with every effect each reaches) and its symbols by file.
- **A symbol** shows its callers and its calls as trees you open a level at a time, and, for an
  effect it reaches through other functions, a **Trace** from it down to the code that performs
  it: from `POST /orders` to the `prisma.order.create` behind it.
- **Changes**, on a view `aburi diff --graph` wrote, lists the counts, the slices with each
  member's status and the removed symbols. Every changed symbol carries its status and the lines
  `diff.md` shows for it.

The search box (`/` focuses it) finds a symbol by name. The view loads a component's symbols when
you open it, so a large workspace opens as fast as a small one.

### The extraction cache

Every scan keeps what it extracted from each file in `cache/extraction/` under the output
directory, and the next scan takes a file from there instead of parsing it again when the file,
your config, the installed Aburi and plugins, and whatever the file's extraction read from other
files — a barrel it imports through, where a path alias leads, the file a relative import finds —
are all as they were. The output is the same with the cache or without it; only the time changes.
`aburi diff` keeps one cache for both of its scans, so the base it checks out takes what the head
wrote for the files they share. At `--log-level debug` each scan says how many files it took from
the cache.

The directory ignores itself in git, and entries no scan has used for seven days are removed.
Deleting it is always safe. A cache that cannot be written makes the scan warn once and carry on.
To keep it between CI runs, see
[Keeping the extraction cache between runs](../guide/ci-integration.md#keeping-the-extraction-cache-between-runs).

### Files that produce nothing

The scan lists the files it could not use on stderr, grouped by reason, and
points at the setting that governs each one. The run still passes. An
unparseable file tells you something about your source, not about the scan.

::: details When a scan does exit 3
- **Nothing was parsed at all.** An `ignore` pattern ate the tree, a
  `components[].roots` matched nothing, or no installed plugin claims any
  extension present. The output is still written.
- **Coverage fell below `minParsedFileRatio`**, if you set one.
- **A plugin could not be loaded.** It failed to import, or the registry refused
  its manifest: a prefix or name another listed plugin already declared, a
  reserved namespace, a namespace its type may not own. No output is written,
  and the message names the entry in `aburi.json` that loaded it. A
  `frameworkHints` entry the registry refuses exits `2` instead, naming the entry.
- **A plugin threw** on a file, as opposed to declining it.
- **A plugin broke a contract that holds for every file**: it returned a Promise
  from `classify`, stamped Symbol ids with no valid language prefix, or refused
  a value through `ctx.registry`. The run stops at the first one and no output
  is written. `--discover` does not change this: a plugin that refuses a value
  asked for the refusal itself.
- **A plugin emitted a value its manifest does not declare**, in a strict run
  (the default). No output is written. Declare the value, or run with
  `--discover` to keep it and see the full list.
- **A filename cannot be written down.** The analysis has no representation for
  a path containing a backslash, or for a top-level name that opens with one
  ASCII letter and a colon (`a:notes.ts`, `d:data/`), which reads as a Windows
  drive. Filenames differing in Unicode composition alone collapse to one. The
  scan names each kind on stderr and still analyses the rest. Rename them, or
  exclude them with `ignore`, doubling the backslash in the glob pattern.
- **A workspace package sits in such a directory.** It cannot be a component,
  so the scan names it on stderr, even when it holds no source file. Rename the
  directory. `aburi init` names it too, and still writes the config.
:::

Every command that scans reports the same way. `aburi diff` runs two scans and
labels each one's `⚠` lines: the base by its ref, and the head as `head (working tree)`,
or by its ref when Aburi checked it out apart (see [`aburi diff`](#aburi-diff)).
A `pluginOptions` key that names no loaded plugin, or the plugin of a
`frameworkHints` entry, is about the config both scans read, so `aburi diff`
says it once, with no label, unless `--base-config` gave the two scans different
configs: then each scan's line carries its label.

---

## `aburi watch`

```
aburi watch [--diff] [any flag of aburi scan]
```

Scans as [`aburi scan`](#aburi-scan) does, then scans again each time a file in the workspace
changes, until you stop it with Ctrl-C. Keep it running beside an editor or an agent and
`aburi.ir.json`, the pages and [`aburi explain`](#aburi-explain) stay current. Unless you pass
`--no-cache`, each scan takes every file that did not change from the
[extraction cache](#the-extraction-cache), so a rescan costs about what the changed files do.

```
$ aburi watch --quiet
12 kept · 3 dropped · 40 files
calls 85 · resolved 80 · unresolved 5 (external 5)
↻ 1 file(s) changed: src/orders.ts
13 kept · 3 dropped · 40 files
calls 88 · resolved 83 · unresolved 5 (external 5)
```

Each scan prints and writes what `aburi scan` would. The `↻` line goes to stderr, naming what
started the scan; saves within 200 ms of the first are one scan, and changes during a scan start
one more when it ends. A scan that fails says why and the watch goes on, so a config you are
halfway through editing does not end it.

It watches every file in the workspace except what your `ignore`, Aburi's own drop patterns
(`node_modules`, `dist`, …), a nested checkout such as a submodule or, unless `respectGitignore`
is off, `.gitignore` exclude, and the files the scans write. It does not narrow that to the files
a language reads, so saving a README starts a scan too. A change to the config file starts a scan
wherever the file lives, even where `.gitignore` names it or it failed to load, and an
`output.dir` or `ignore` you change there is followed. A change inside `node_modules` is not seen;
the next scan reads it.

| Flag | Effect |
|---|---|
| `--diff` | After each scan but the first, write what changed since the one before as `aburi diff` would, `diff.md` and `diff.json` as `--format` says, and print its glyph line (`+1 -0 ~1 ↔0 ⤴0`) after the census. A file you moved without editing is reported as moved. A report an earlier run left in the output directory is removed when the watch starts, and each scan replaces the one before. |

Every flag of `aburi scan` works the same way here; with `--graph`, each scan writes the graph view
again, and a page left open asks to be reloaded. Plugins load once: edit, rebuild or reinstall
one while the watch runs and the next scan ends it with exit `1`, asking you to start it again.
While a plugin cannot be read at all, as part way through a rebuild, scans do not run and say so.

---

## `aburi diff`

```
aburi diff <base>..<head>       [flags]
aburi diff <base>...<head>      [flags]
aburi diff --base <a.json> --head <b.json>  [flags]
```

Compares two revisions and writes `diff.json` and `diff.md` (and `diff.full.md` when
`--max-bytes` shortened `diff.md`).

**Ref mode** verifies both refs with git, checks out the base into a temporary
worktree, and scans it. When the head names the commit you have checked out
(`HEAD`, or a branch, tag or SHA at that commit), Aburi scans your working tree
for it, so uncommitted changes and files you have not added yet are part of the
head, and a file you moved without committing is reported as moved. Any other
head is checked out into a temporary worktree of its own, so
`aburi diff v1.2.0..v1.3.0` compares the two tags as tagged, unless you have
`v1.3.0` checked out: then the head is your working tree, uncommitted changes
included. A ref that names no commit, such as `HEAD^{tree}`, exits `2`.

Three dots compare the head with the **merge base** of the two refs, the last
commit both descend from, as a GitHub compare URL and `git diff main...HEAD` do:
the commit your branch started from, or the last `main` commit it merged in.
On a branch whose `main` has gained commits you have not merged,
`aburi diff main..HEAD` reports each of their changes as undone by your branch;
`aburi diff main...HEAD` reports only what your branch did. The head is read as
with two dots, and the report is titled ``merge base of `main` (0123456)..`HEAD` ``:
`diff.json` holds the commit's full id as `base.ref` and `main` as
`base.mergeBaseOf`, and warnings and errors name it `merge base <abbreviated id>
of "main" and "HEAD"`. Refs with no common history exit `2` pointing at the two-dot form; refs
with more than one merge base (criss-cross merges) exit `2` naming each, so you
can pick one and compare with two dots.

By default both scans read your working tree's config — the one discovery finds
from your working directory, or the one `--config` names there — even when the
head is checked out apart. The base revision's own
`aburi.json` is ignored unless `--base-config base` asks for it, even when the base
ref carries a different one, and a head with no config at all exits `2` without
scanning either, with or without `--base-config`. Otherwise editing
`ignore` would count as a change to every Symbol the setting covers, and
`aburi diff HEAD~1..HEAD --fail-on added` would fail a pull request that
touched no source.

To see what a branch changed *including* its config edits, give the base scan a
config of its own with `--base-config`: `base` for the base revision's copy of
the file the head reads, or the path of a config file.

```bash
aburi diff main..HEAD --base-config base
```

The base scan then reads `main:aburi.json`, or under three dots the merge base's
copy, `<abbreviated id>:aburi.json`. When the two configs differ (as
read: comments, layout, key order, line endings and a byte-order mark do not
count), `diff.json` names each side's config under `base.config` and
`head.config`, `diff.md` says so under its Summary, and a change the config made,
such as a file the base's `ignore` left out showing up as added, is listed like
any other. The plugins it lists still load from your working tree, and when the
two configs list different ones, a warning names each difference. `base` exits
`2`, before either side is checked out, when the base revision has no file at
that path (or holds a directory, a submodule or a symbolic link there) and when
its copy does not parse or is invalid.

The paths *inside* that config still resolve per scan: `ignore` and
`components[].roots` are matched against each revision's own workspace root, so
for a revision checked out apart that is its temporary worktree. Plugin refs are the
exception. A relative one (`./plugins/x.mjs`) belongs to the plugin set, which
[comes from the head](../extend/architecture.md) along with
`node_modules`, so it is loaded from your working tree for both scans. An
absolute one (`/opt/plugins/x.mjs`) names the same file for both scans,
whichever workspace root each has.

**File mode** compares two `aburi.ir.json` files you already have. No git, no
scanning. Each file records the plugins that made it, and when the two lists
differ, `aburi diff` names each difference in one warning on stderr: a plugin
only one side loaded, or one loaded at another version. An effect plugin only
the base loaded leaves its effects on the base side alone, so every Symbol that
carried one reads as changed. Rescan both with one plugin set, or diff the refs,
whose two scans load your working tree's plugins. File mode is also how to
compare against the plugin versions the base had: scan a checkout of the base
with its dependencies installed, and diff that IR against yours.

Both modes read your config, file mode included: for `output.dir`, and for
`diff.nameSignatureThreshold`, the score a renamed symbol must reach to be paired
by its name and signature (see [Configuration](../guide/configuration.md#tune-rename-pairing)).

| Flag | Effect |
|---|---|
| `<base>..<head>` | Ref-spec dispatch. A ref git cannot resolve exits `2`, and the message says whether that is because the directory is not a repository, the repository has no commits, or the name is unknown. |
| `<base>...<head>` | The same, comparing the head with the merge base of the two refs. See above. |
| `--base <path>` `--head <path>` | File-mode dispatch. Mutually exclusive with the ref-spec. |
| `--base-config <path>` | Ref spec only: the config the base scan reads, a file or `base` for the base revision's own copy (`./base` for a file named `base`). See above. |
| `--fail-on <spec>` | The CI gate. Repeatable. Default: the config's [`diff.failOn`](#a-gate-in-the-config). See below. |
| `--fail-on-scope <scope>` | `all`, or `non-test`, `exported` or both comma-separated: whether the gate counts the Symbols of test code, and those no other module can reach. Default: the config's [`diff.failOnScope`](#a-gate-in-the-config), or `all`. See below. |
| `--output-dir <dir>` | Where to write. Falls back to `output.dir`, then `.aburi`, which ignores itself as `aburi scan`'s does when this run creates it directly in the working directory. Created if missing; a path a file already stands on exits `2` and names it. Any `diff.json`, `diff.md`, `diff.full.md` or `annotations.json` already there is removed before the comparison starts, so a run that fails leaves no earlier report to be mistaken for its own. |
| `--format <fmt>` | `json`, `md`, or `both`. Falls back to `output.format`, then `both`. |
| `--compact` / `--no-compact` | JSON on one line, or indented. Falls back to `output.compact`, then indented. |
| `--graph` | Also write the [graph view](#the-graph-view) of the head, each change marked on its symbol, to `graph/` in the output directory. An earlier view goes with the earlier report before the comparison starts; a diff without the flag leaves one as it was. |
| `--filter <statuses>` | List only these statuses' changes in `diff.md`. See below. |
| `--quiet` | Print the glyph line (`+5 -3 ~12 ↔2 ⤴1`) alone on stdout. stderr, the files written and the exit code are unchanged. |
| `--max-bytes <n>` | Cap `diff.md` at n bytes. See below. |
| `--source-url <template>` | Link each `file:line` in `diff.md` to your repository host. See below. |
| `--annotations` | Also write `annotations.json`, the report's entries placed at their symbols' lines, for a code host to show beside the code. See below. |
| `--parallel-scans` / `--no-parallel-scans` | Whether the two scans run at once. By default they do on a machine with two or more CPUs, and run in turn on one. The output is the same either way; `--no-parallel-scans`, one at a time, uses less memory. |
| `--concurrency <n>` | How many worker threads each scan extracts its files on, as for `aburi scan`. Two scans running at once each have half the free memory, and by default half the processors. |
| `--no-cache` | Neither scan reads or writes the extraction cache, which they otherwise share under the output directory. |
| `--config <path>` | Use a different config file. |

In ref mode, a scan that did not finish cleanly exits `3` even with no
`--fail-on`. A workspace that `aburi scan` refuses to call green cannot go green
here instead.

```bash
aburi diff main..HEAD
aburi diff main...HEAD
aburi diff main..HEAD --fail-on 'removed,dropped-toggled:to-dropped:>10'
aburi diff --base ir-main.json --head ir-branch.json --format md
aburi diff main..HEAD --graph
```

### `--max-bytes`

A GitHub comment body cannot exceed 65536 bytes, and the report is written to be pasted into
one. A minimal symbol takes about 210 bytes of it, so a branch adding a few hundred symbols
produces a report GitHub refuses outright — the review that needed it most gets nothing.

`--max-bytes` caps `diff.md`. It is met least important first, not by cutting the text mid-fence.
Sections are kept most important first, each at its smallest — a section of whole symbols as one
name-and-location line per symbol — and a section is dropped only when it cannot fit even beside
every more important one cut that far. The name lists then get their full entries back, from the
top, as far as the budget allows, and a list too long to fit even as names lists as many of them
as the room left holds, then counts the rest (`- … and <n> more`). The report says at the top which
sections are short, which were cut short and which went:

```
> ⚠ **2 sections were omitted** to keep this report within 65507 bytes: 💧 Dropped changes, 🏷 Rename-only changes. The full report, the same diff without a size cap, is `diff.full.md` beside `diff.md`.
```

The sections that survive are the important ones. The source links go first, as soon as
anything must go, then the 📋 Overview where that was not enough, each whole. The sections follow
from the bottom of the report: Generated files, Test code, Rename-only changes, and API changes
last. A small section can stay where a larger one ranked above it did not fit.
`diff.json` is never capped, so nothing is lost from the artefact you can query. When the cap
changed anything, the uncapped report is written beside the capped one as `diff.full.md`, which
is what the note points at. Like `diff.json` and `diff.md`, one left from an earlier run is
removed before the comparison starts (see `--output-dir` above).

The CLI has no cap unless you pass one: omitting `--max-bytes` writes the whole document.
`--max-bytes 0` is not the way to say that — it exits `2`, along with every other value that is
not a positive integer.

The [GitHub Action](../guide/ci-integration.md) passes `65507` for you —
65536 less the hidden marker it prepends — so you only reach for this flag to choose a smaller
comment. There, `max-bytes: 0` *is* the spelling for no cap: the action input takes it and passes
no flag at all.

```bash
aburi diff main..HEAD --max-bytes 65507
```

### `--filter`

`--filter` narrows `diff.md` to the changes of the statuses you name, comma-separated:
`added`, `removed`, `changed`, `moved`, `moved+changed`, `dropped-toggled`, `unknown`.

```bash
aburi diff main..HEAD --filter added,removed
```

It narrows that file and nothing else. The Summary line counts every change, and a note under it
says how many the filter left out:

```
> ℹ **Only `added` and `removed` changes are listed.** 12 other Symbol changes are left out of this report; the Summary counts them.
```

A Slice that holds a change you kept is drawn whole, its other members included, so a call
path is not cut in two. Package exports, Module directives, Component changes, Not compared
and Partly read are listed in full. A call a plugin
left unclassified leaves the report with the change that made it, and so does a dependency
change, so `--filter removed` does not list the calls an added module makes, and the note counts
it. One an unchanged symbol makes stays.
`diff.json` keeps every change, and so does the glyph line on stdout.

`--fail-on` counts every change too, whatever the filter: a display option does not decide
whether the build fails. So `--filter added --fail-on removed` still exits `3` on a removal, and
because `diff.md` does not list the removal, stderr says so ahead of the gate's lines:

```
⚠ --filter leaves out of diff.md every change that tripped --fail-on removed (1 removed).
```

An empty value, an empty segment (`added,`) and a word that is no status, `removed:duplicate`
among them, exit `2`. Under `--format json` there is no `diff.md` to narrow, and `--filter`
warns that it does nothing.

### `--source-url`

`--source-url` turns every `file:line` in `diff.md` into a link. Give it the URL of a line on your
repository host, with `{commit}`, `{path}` and `{line}` where they go:

```bash
aburi diff main..HEAD --source-url 'https://github.com/acme/shop/blob/{commit}/{path}#L{line}'
```

Each link points into the side it is read in. A removed Symbol is linked at the base commit, as
is any other location the report marks as the base's — `` `src/a.ts:9` (base) ``, or `base L12`
in a move's route — and everything else at the head commit. A head read from your working tree is
linked at the commit checked out. The lines in a diff block are not links, as a code block holds
none, and neither are an entry's rule, effect and call lines, under its linked **File** line.

A link is about 130 bytes. With `--max-bytes`, a linked report over the budget is written without
links before any section is shortened, and the note at the top says so; `diff.full.md` keeps them.

A template that names another placeholder, holds a brace outside one, or names no `{path}`,
exits `2`. Two IR files compared with
`--base`/`--head` carry no commit, so there `{commit}` exits `2` too: write the revision into the
template instead. The [GitHub Action](../guide/ci-integration.md) passes a template for the
repository it runs in.

### `--annotations`

`--annotations` also writes `annotations.json` to the output directory: the entries of the
report a reviewer is best told at the line, each with the file and lines of its symbol, for a
code host to show beside the code.

```bash
aburi diff main..HEAD --annotations
```

It holds every API, logic and type change, an added symbol a framework calls or that has effects,
and a removal that duplicates nothing — each with its section's heading, `name (kind)`, what
changed in the words the report notes a changed callee with, the report's diff lines, and its
callers and entry points in plain text. A
removal is placed at the base's lines, the rest at the head's. Test code and generated files are
left out, as the report folds them away. In ref mode the file names the commit each side was read
from, so whatever shows it can check that the file it shows is the one these lines are in; two IR
files name none.

`annotations.json` is written under every `--format`, and like `diff.json` it is not narrowed by
`--filter` nor capped by `--max-bytes`. Its schema is
[`aburi.annotations.v1.json`](https://aburi.dev/schema/aburi.annotations.v1.json). The
[GitHub Action](../guide/ci-integration.md#annotations-on-the-changed-lines) posts it as a check
run or a review.

### `--fail-on` grammar

Write comma-separated clauses. Each one may carry a `:>N` threshold. Without a
threshold, one occurrence trips the gate.

```
--fail-on 'removed,changed:>20,api-changed'
```

Repeating `--fail-on` adds its clauses after the earlier ones, so
`--fail-on removed --fail-on 'changed:>20'` gates exactly as
`--fail-on 'removed,changed:>20'` does.

| Clause | Matches |
|---|---|
| `added` `removed` `changed` `moved` `moved+changed` `dropped-toggled` `unknown` | Symbols with that status. `removed` leaves out a removed duplicate. |
| `removed:duplicate` | Removed duplicates: removals whose head revision holds a symbol of the same kind with the same body, as deduplicating two identical helpers into one leaves the other removed. A body with nothing to compare (only calls, or a literal returned) and a symbol a framework plugin classified (a route handler, a React component) are never duplicates. Neither is a removal from your own code whose body survives only in test code or a generated file; a test helper or generated code still counts as a duplicate of a copy in your own code or in a file of its kind. `removed,removed:duplicate` trips on every removal; a threshold on `removed` counts only the removals that are not duplicates. |
| `dropped-toggled:to-dropped` `dropped-toggled:to-kept` | One direction of a boilerplate toggle. |
| `api-changed` `logic-changed` `syntax-changed` `confidence-changed` | Symbols whose change touched that axis. `api-changed` counts a route handler whose file moved to another path too, its code untouched, and each name a package's entry point lost, gained for a symbol the base already had, or exports from somewhere else, in every `--fail-on-scope`; and each module that opens with other directives (`"use client"`) than it did, which `non-test` leaves out where its symbols are test code. `logic-changed` leaves out a logic change a rename alone accounts for. |
| `logic-changed:renamed` | Logic changes a rename alone accounts for: a class field, a symbol Aburi paired under its new name, or a parameter renamed, with nothing else in the rules, effects or middleware changed. A field's rename otherwise trips `logic-changed` for every method that reads it. `logic-changed,logic-changed:renamed` trips on every logic change. |
| `shape-changed` | Interfaces, type aliases and classes of fields whose members changed: a field added, removed or made optional. They count under `changed` and `moved+changed` too, so a gate meant for code alone writes `api-changed,logic-changed`. |
| `effect-added` `effect-removed` | Symbols that gained or lost an effect. Name a kind to count that one alone: `effect-added:db.write` trips when something writes to the database that did not. A symbol that comes to an effect through a function it calls counts too, so one new write can count several symbols; a write moved into a helper is neither gained nor lost by the function that calls it, nor is one whose client was renamed (`prisma.order.create` to `db.order.create`) or that a transaction wraps now. `aburi vocab effects` lists the ids. |
| `middleware-removed` | Routes left without a middleware that ran ahead of them: a guard deleted from a route, an `app.use(requireUser)` or a Fastify hook deleted or narrowed to a path, a package's plugin a Fastify app no longer registers, or a guarded endpoint registered again without its guard. A route deleted with its guard does not count, nor does a guard moved to another place in the list, from the router to each of its routes, or to the mount above them. Changing what the guard is called with, `allow("admin")` to `allow("user")`, does, and so does giving a guard written in place a name. Where Aburi cannot read which routes a guard ran for, its loss counts. A NestJS guard is a decorator, which `api-changed` counts. |
| `route-removed` | Endpoints nothing serves any more, whichever symbol served them: a handler deleted, its path edited, or the router it belongs to mounted under another path. A handler that moved to another file, or a renamed parameter (`/users/:id` to `/users/:userId`), removes nothing. Read for Astro, Express, Fastify, Hono, Koa, NestJS, Next.js, Nitro, React Router, SvelteKit, tRPC, FastAPI, Flask, Django, gin and axum. Where a plugin classifies routes without recording their paths, a line on stderr says so. |
| `route-changed` | Symbols that answer another endpoint than before, their own code changed or not. Read for the frameworks `route-removed` is. |

Evaluation stops at the first clause that fires, which keeps CI logs short. The
line it prints names the symbols, endpoints, package exports and modules that tripped it, ten at
most, one per indented line below it, with what was gained, lost or moved:

```
--fail-on middleware-removed tripped (observed: 1 middleware-removed)
  ts:src/app.ts#app__delete__$users$Zid__d0 (requireUser)
```

A `removed` clause with no `removed:duplicate` beside it adds a
line naming the removed duplicates it did not count, whether it fired or not, and
a `logic-changed` clause with no `logic-changed:renamed` beside it does the same
for the logic changes a rename accounts for.

::: warning Quote the value
`>` is a shell redirect. Write `--fail-on 'changed:>5'`, not
`--fail-on changed:>5`.
:::

Unknown tokens, an effect id that is neither the core's nor a plugin's (`effect-added:db.wirte`),
comparators other than `>`, non-integer thresholds, an empty
clause (`added,`, `added,,removed`), and an empty value all exit `2`, and with
`--fail-on` repeated the message quotes the occurrence at fault. Aburi
treats an empty gate as a mistake rather than as "no gate", because it would
turn a regression into a green pipeline.

### `--fail-on-scope`

A Symbol of a file your config's [`testFiles`](../guide/configuration.md#mark-test-code)
names is test code, and so is what a Rust file marks for its tests (`#[test]`, `#[cfg(test)]`).
`diff.md` lists its changes in a folded `🧪 Test code` section at the end,
and `--fail-on-scope non-test` leaves them out of the gate, so deleting a fixture does not fail
the build:

```bash
aburi diff main..HEAD --fail-on removed --fail-on-scope non-test
```

```
--fail-on removed tripped (observed: 1 removed outside test code)
  ts:src/billing/legacy.ts#refundInvoice
```

Every clause counts that way. A pair is judged by its head: a helper moved out of a test file
into `src/` counts, one moved into a test file does not. `middleware-removed` reads the base instead: a guard
whose code moved into a test file no longer guards the application, and counts. The default, `all`, counts every change.

`--fail-on-scope exported` counts only what another module can reach: a Symbol its module
exports, or a public member of one. Deleting an unexported helper, or a method of a class the
module keeps to itself, is the module's own business and does not fail the build. A change
counts when either revision exports the Symbol, so un-exporting a function is caught. The two
combine:

```bash
aburi diff main..HEAD --fail-on removed --fail-on-scope non-test,exported
```

```
--fail-on removed tripped (observed: 1 removed among exported Symbols outside test code)
  ts:src/billing/index.ts#refundInvoice
```

In a CommonJS module, `exported` counts a function or a class written where it is exported
(`exports.refund = function () {…}`, `module.exports = class {…}`), and not a declaration exported
by its name (`module.exports = { refund }`), whose export Aburi does not read. It also counts a
function assigned to a member of something the file does not declare (`window.track = …`), which
other code reaches by that name.

`middleware-removed`, `route-removed` and `route-changed` count the same under `exported` as
without it: a request reaches a handler by its path, whether or not the module exports it.

### A gate in the config

Write the gate in `aburi.json` and every `aburi diff` of the workspace is held to it, in CI and
in your own terminal, without a flag:

```jsonc
{
  "diff": {
    "failOn": ["removed", "route-removed", "middleware-removed"],
    "failOnScope": ["non-test"]
  }
}
```

`--fail-on` takes the place of the whole list, and `--fail-on-scope` of the scope. A tripped
clause says where it is written:

```
diff.failOn route-removed (main:aburi.json) tripped (observed: 1 route-removed)
  HTTP GET /v1/users (ts:src/users.ts#users__get__$__d0)
```

A diff of two refs is held to the gate the **base** revision writes, so a pull request cannot
loosen the gate it is judged by. When the head writes it otherwise, a line on stderr says which
one held, and the new gate applies once it is merged. A base that sets no `failOn` leaves the
head's, so the pull request that introduces a gate is the first one held to it.

The base's `testFiles` go with its gate, so naming `src/**` test code in the pull request does not
empty a `non-test` gate. What the scans read is still the head's to say, `ignore` and the plugins
included: a pull request that edits one of those gets a warning naming the keys, since the gate
cannot count what a scan leaves out. With `--base-config base` the base is scanned by its own
config, and what the pull request ignores counts as removed.

---

## `aburi explain`

```
aburi explain <target> [--ir <path>] [--output <path>] [--no-rescan] [--debug-resolution]
              [--concurrency <n>] [--no-cache] [--max-bytes <n>] [--config <path>]
```

Prints the full detail for one symbol, or for every symbol in a file or every symbol a glob matches. The target can be:

| Form | Example |
|---|---|
| A full symbol id | `ts:src/app/orders/actions.ts#submitOrder` |
| A file path | `src/app/orders/actions.ts`, or `root.ts` for a file in the directory you run it from, giving you every symbol in that file |
| A glob | `*Service.create*`, giving you every symbol whose whole qualified name it spells: `*` is any run of characters, `?` one character, case-sensitive |
| A name, or part of one | `submitOrder`, case-sensitive: the symbol whose whole qualified name it is, or, when there is none, every symbol whose name contains it |

| Flag | Effect |
|---|---|
| `--ir <path>` | Read an existing analysis instead of scanning. |
| `--output <path>` | Write to a file instead of stdout. Directories in the path are created if they are missing; a path that cannot hold a file — an existing directory, or a file sitting on its parent path — exits 2 and names it. |
| `--no-rescan` | Fail rather than scanning when no analysis file is found. |
| `--concurrency <n>` | How many worker threads the scan extracts its files on, as for `aburi scan`. No effect when an analysis file is read. |
| `--no-cache` | The scan neither reads nor writes the extraction cache. No effect when an analysis file is read. |
| `--max-bytes <n>` | Cap the answer for a file or a glob at `n` bytes: its symbols are kept in order while they fit, under a first line saying how many are shown (`> ⚠ **The first 2 of 40 Symbols that match "*Service*" are shown**, …). The first is kept however large. A single symbol is never cut. |
| `--debug-resolution` | Append a `## Call resolution` table: each call site, what it resolved to, and for an unresolved one the reason and the candidates. The analysis file does not keep the reasons, so it always scans, and with `--ir` or `--no-rescan` it exits `2`. |
| `--config <path>` | Use a different config file. |

Without `--ir`, Aburi looks for `aburi.ir.json` in the output directory, walking
up from the working directory to the workspace root. It scans when it finds
nothing.

Several matches of a name exit `2` and print the candidates, the first 50 of them, so you can
requalify; a glob prints every match, one after another, and exits `0`. No match
exits `1`, and names how many files the analysis never read, since your match may
sit in one of them. Ask about a file the analysis skipped and you get `3`
instead. There is no answer to give, and "no matches" would claim more than the
document can support. A file no analysis can name, such as `a:notes.ts`, also
gets `3`, with the name to change.

```bash
aburi explain submitOrder
aburi explain src/app/orders/actions.ts
aburi explain submitOrder --output docs/submitOrder.md
aburi explain '*Service.create*'
```

---

## `aburi vocab`

```
aburi vocab list | effects | extkinds | plugins | who-owns <value>  [--json] [--config <path>]
```

Lists what a scan holds your plugins to: the core effect ids, and every effect id, extension kind,
framework name and `derivedBy` prefix the plugins in your config declare. It loads the plugins the
way `aburi scan` does, `frameworkHints` included, but scans nothing and runs no plugin code beyond
importing it, so it works in a workspace with no sources and with no language plugin configured.

| Subcommand | Prints |
|---|---|
| `list` | The `plugins`, `effects` and `extkinds` lists, plus `Frameworks` and `derivedBy prefixes`. |
| `effects` | The core effect ids, then each plugin's effect ids and the prefixes it owns. |
| `extkinds` | Each plugin's extension kinds, with their base kind, and the prefixes it owns. |
| `plugins` | Each loaded plugin's name, version, type, and the config entry that loaded it. |
| `who-owns <value>` | What owns the value in each vocabulary it belongs to, and how: listed by id, covered by a prefix, or core. |

```
$ aburi vocab effects
core           db.read            Database read
…
effects-redis  x-redis:read       Redis keyspace read
effects-redis  x-redis:write      Redis keyspace write
effects-acme   (prefix x-acme)

$ aburi vocab who-owns x-acme:invoice.create
Vocabulary:  effect
Plugin:      effects-acme (v1.2.0)
Type:        effects
Listed in:   effects "./plugins/effects-acme.mjs"
Declaration: prefix x-acme (provides.effectPrefixes[])
```

Rows follow your config: language plugins, then framework plugins, then effect plugins, then the
`frameworkHints` entries, each list in the order you wrote it. A value can belong to more than one
vocabulary, such as an extension kind under a framework plugin's `derivedBy` prefix, and
`who-owns` prints a block for each. A value nothing owns exits `1` and says so on stderr, with
`--json` too.

| Flag | Effect |
|---|---|
| `--json` | Print one JSON object instead: the lists the table shows, keyed as a plugin manifest names them (`effects`, `effectPrefixes`, `extKinds`, …), or `{ "value", "owners" }` for `who-owns`. A core effect id has `"owner": null`. |
| `--config <path>` | Use a different config file. |

Both flags can go before the subcommand or after it. With no config file found, no plugin loads:
the lists hold the core effect ids alone, and stderr says so. A plugin that fails to load exits
`3`, as it does for `aburi scan`.

---

## `aburi doctor`

```
aburi doctor [--json] [--config <path>]
```

Checks what `aburi scan` and `aburi diff` depend on, without scanning. A scan stops at the first
problem it meets; `doctor` reports every one it can reach, one line each, then counts them.

```
$ aburi doctor
pass  config      /work/app/aburi.json
pass  plugin      languages "lang-typescript": lang-typescript 0.10.0, from /work/app/node_modules/@aburi/lang-typescript/dist/index.mjs
fail  plugin      effects "effects-prsima": Failed to import plugin "effects-prsima" (resolved to "@aburi/effects-prsima"): …
skip  components  not checked: a scan stops at the failure above
…
warn  git         Repository is shallow. aburi diff requires base ref history. Run: git fetch --unshallow
2 passed, 1 warning(s), 1 failed, 5 skipped
```

| Check | What it looks at |
|---|---|
| `config` | Which config file a scan would read, and that it loads. A config outside the workspace root or below it warns, and so does an `aburi.json` beside the `aburi.jsonc` it read, which discovery never reads. |
| `plugin` | Every entry of `languages`, `frameworks`, `effects` and `frameworkHints`, loaded and initialized one at a time, so one that fails does not hide the next, and the language plugins held to what a scan asks of them before its first file, two claiming one extension included. Warns of an entry that loads a plugin an earlier one loaded, of an `engines.aburi` that is no semver range or one this CLI's version is outside, and of a `pluginOptions` key no plugin answers to. |
| `components` | That the components resolve, as declared or as detected, and that the `package.json` of each workspace package a component holds parses. Warns of one no component holds that cannot be read. |
| `languages` | A language your components hold, or the files in no component are in, that no listed language plugin reads. |
| `frameworks` | A framework a component records that no listed plugin provides, and a framework plugin nothing in the workspace uses. |
| `effects` | A library your `package.json` files depend on that a first-party effects plugin reads, the plugin not listed. |
| `lsp` | With `lsp.enabled`, that each server starts and answers `initialize` within its `initializeTimeoutMs`. |
| `git` | What `aburi diff <base>..<head>` needs: git on `PATH`, a repository with a commit, neither shallow nor sparse. Only a ref diff needs it, so it only warns. |

A warning names the first-party plugin to add where there is one. A failure in `config` or
`plugin` skips the checks that need them, as a scan would stop there; `git` always runs. An error
`doctor` did not expect is a `fail` line of the check that met it, and the other checks still run.

| Flag | Effect |
|---|---|
| `--json` | Print one JSON object instead: `results`, each `{ "check", "status", "message" }`, then `passed`, `warnings`, `failed` and `skipped`. |
| `--config <path>` | Check a different config file. |

It exits `1` when a check fails and `0` otherwise, warnings included: a config or plugin that
fails, which ends `aburi scan` with `2` or `3`, is a line here, not a reason to stop.

## `aburi serve`

```
aburi serve [--stdio] [--base <ref>] [--concurrency <n>] [--no-cache]
            [--lsp | --no-lsp] [--config <path>]
```

A [language server](https://microsoft.github.io/language-server-protocol/) on stdin and stdout, for
your editor to start in the workspace. [Editor integration](../guide/editors.md) shows how to set
one up. It scans as `aburi diff <base>..HEAD` does, the head read from your working tree, once when
the editor connects and again on each save, and answers from the last scan that completed:

| Ask | Answer |
|---|---|
| Hover | What `aburi explain` prints for the function or class under the cursor, what changed in it since the base, and the Slice it belongs to. |
| Code lens | `effects: db.write, network.http` above each Symbol that reaches an effect. |
| Call hierarchy | Who calls a function, and what it calls, as Aburi resolved the calls. |
| Diagnostics | An Information on each Symbol the change since the base did more than reformat: `cancelOrder: new function with network.http`, then the lines of its report entry. |

| Flag | Effect |
|---|---|
| `--base <ref>` | The revision to compare with. Default `HEAD`, so you see what your uncommitted edits do; `main` shows what the whole branch does. |
| `--concurrency <n>` | How many worker threads each scan extracts its files on, as for `aburi scan`. |
| `--no-cache` | The scans neither read nor write the extraction cache, and keep nothing from one another. |
| `--lsp` / `--no-lsp` | Override `lsp.enabled` for the session. |
| `--config <path>` | Use a different config file. |
| `--stdio` | Accepted, since editors pass it; the server always speaks on stdin and stdout. |

With no commit to compare with, it tells the editor once and answers everything but the changes.
A scan that fails is reported to the editor, and the answers stay those of the scan before.
stdout carries the protocol alone: anything a plugin prints goes to stderr, which the editor shows
as the server's log. It exits `0` once the editor has sent `shutdown` and `exit`, and `1` if the
editor leaves without `shutdown`.

---

## Programmatic use

`@aburi/cli` exports every command as a function, so your tests and tooling can
drive it without spawning a process:

```ts
import { runCli, runInit, runScan, runDiff, runExplain, runVocab, runDoctor, runServe } from "@aburi/cli"
import { parseFailOn, evaluateFailOn, EXIT } from "@aburi/cli"

const code = await runCli({ argv, stdout, stderr, env, cwd })
```

`runCli` returns the code rather than calling `process.exit`, leaving the
decision to you. A CLI entry point should assign `process.exitCode`, as the
`aburi` bin does: `process.exit()` can truncate output still being written to a
pipe (`aburi scan … | head`). Like the bin, it should also listen for `error`
on its output streams, ignore `EPIPE`, and keep any other error rather than
throw it, setting a non-zero `process.exitCode` once the event loop drains
(`beforeExit`). Node reports both a reader that closed early and a write the
descriptor refused as that event; with no listener, or one that rethrows, the
process ends at that write, before `aburi diff` removes its base worktree. The
streams to listen on are the `stdout` and `stderr` it passes, unless they are
in-memory captures, and `process.stdout` and `process.stderr` in any case. The
scan's log goes to the `stderr` passed in, but what a plugin prints with
`console.log` or `console.error` goes to the process's own streams, whichever
were passed.

---

The [CLI spec](../design/cli-spec.md) holds the behavioural contract behind this
page, including the reasoning for each exit code.
