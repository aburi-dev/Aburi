# CLI Specification

Complete signatures, flags, arguments, exit codes, and stdout/stderr conventions for the `aburi` command.

References:
- [`config.md`](./config.md) — config file resolution and CLI-flag overrides
- [`diff-algorithm.md`](./diff-algorithm.md) — how inputs are supplied to `aburi diff`
- [`markdown-projection.md`](./markdown-projection.md) — output Markdown conventions
- [`extension-vocab.md`](./extension-vocab.md) — the vocabulary `aburi vocab` (§8) lists

---

## 1. Purpose

The single entry point to Aburi. Every capability is exposed through a subcommand.

Design principles:
- **Easy to automate in CI**: stable exit codes, JSON output available, non-interactive by default
- **Friendly to humans**: proper help, and on a terminal coloured warnings and errors and a progress line, on stderr alone (§10)
- **Follow Unix conventions**: stdout/stderr separation, long/short options, env vars

## 2. Command Overview

```
aburi init                                  # generate config file
aburi scan                                  # generate IR
aburi watch                                 # generate IR, then again on each change
aburi diff <base>..<head>                   # compute diff
aburi explain <id-or-pattern>               # show a single symbol/file
aburi vocab list|effects|extkinds|plugins|who-owns   # list the vocabulary the plugins declare
aburi doctor                                # check the setup scan and diff depend on
aburi serve                                 # answer an editor over the Language Server Protocol
aburi --version / aburi -v                  # version
aburi --help / aburi -h                     # global help
```

## 3. Common Options

Available on every command, unless the row says otherwise:

| Option | Short | Meaning |
|---|---|---|
| `--cwd <path>` | — | Run as if started in `<path>`: config discovery starts there (§13), a relative path in another option or argument, or in `ABURI_CONFIG`, resolves against it, and `aburi diff` reads the git repository it is in and its working tree. A relative `<path>` resolves against the directory the process was started in, and a link on the way is followed, as `cd` follows one, so discovery walks up from where the link leads. One that does not exist, is not a directory, or that the process may not list or enter (`EACCES`, `EPERM`, a link loop, a name too long) exits `2` before anything is read or written (`--cwd /repo/pkgs/nope does not exist.`, `--cwd /repo/locked cannot be read (EACCES).`); one the filesystem fails to answer for (`EIO`, `EMFILE`) exits `1`. `--help` and `--version` do not check it. The process's own working directory does not change: a plugin reads the workspace from its context, not from `process.cwd()`. Global, like `--log-level` |
| `--config <path>` | — | Explicitly specify the config file location (§13). Taken by `scan`, `watch`, `diff`, `explain`, `doctor` and `serve` after the command, and by `vocab` before or after its subcommand; `aburi init` has none |
| `--log-level <level>` | — | `debug` / `info` / `warn` / `error`: the lowest level of the run's `Logger` lines (§5.6) that reach stderr. Written before the command or after it, and listed in every command's `--help` among the global options |
| `--no-color` | — | Write no colour on stderr, whatever `FORCE_COLOR` says (§10.1). Global, like `--log-level` |
| `--ci` | — | CI mode (§12) where the `CI` env is not set. Global, like `--log-level` |
| `--help` | `-h` | Show command-specific help |

The log level is resolved in this order, the first one set winning:

```
1. --log-level CLI flag
2. ABURI_LOG_LEVEL env
3. warn
```

A `--log-level` value other than the four levels exits `2`. An `ABURI_LOG_LEVEL` value other than
them is ignored, as if the variable were unset.

Global as well, before the command or after it:
| Option | Short | Meaning |
|---|---|---|
| `--version` | `-v` | Show version |

Of the options the CLI declares, the global `--cwd` and `--log-level` and those of `init`, `scan`, `watch`,
`diff`, `explain`, `vocab`, `doctor` and `serve`, one that takes a value takes one. Given
twice — `--config a.json --config b.json`, or `--format json --format=md` — the command exits 2
before it reads or writes anything, naming the option and both values (`--config is given more than
once ("a.json", then "b.json"): pass one`), the same value twice included, and a second value the
option would refuse on its own as well (`--format json --format bogus`). When the first value is
itself invalid, its own error is the one reported, at the same exit 2, since it is read before the
second occurrence is reached. Keeping the last one would drop a setting the caller wrote without a
word, as a repeated config key would ([`config.md`](./config.md) C19). Two options accumulate
instead, each occurrence adding to the ones before it: `--ignore` (§5.2) and `--fail-on` (§6.7). A
flag carries no value to lose and may be repeated, and of a `--x` / `--no-x` pair the one written
last applies.

Of those options, one that takes a path refuses an empty value, at exit 2 before anything is read or
written (`error: option '--config <path>' argument '' is invalid. a path must not be empty`). Taken
as written, `--config ""` would fall back to `ABURI_CONFIG` or a discovered config, `--cwd ""`
would run where the process was started, and `--output-dir ""` would write into the working directory and remove the report `diff` finds there: a
value the caller wrote, dropped without a word as a repeated one would be. `--ignore` refuses an empty
glob the same way (`a glob must not be empty`), as the config refuses one: `--ignore="$PATTERN"`
with the variable unset would scan the files the caller meant to leave out.

## 4. `aburi init`

Generates `aburi.json` from autodetect results.

### 4.1 Signature

```
aburi init [--output <path>] [--force] [--with-suggestions]
           [--respect-gitignore|--no-respect-gitignore]
```

### 4.2 Options

| Option | Meaning |
|---|---|
| `--output <path>` | Output destination (default: the config discovery reads from the working directory up to the workspace root, or `aburi.json` at that root where it reads none, §4.4) |
| `--force` | Overwrite an existing file |
| `--with-suggestions` | Name the plugins written for the detected languages, frameworks and effect libraries that the workspace has not installed, with the command that installs them; and the command that installs a language server the `lsp` block names that was not found (§4.6) |
| `--respect-gitignore` / `--no-respect-gitignore` | Whether the language census and the nx detector's search for `project.json` honour `.gitignore` (default: honour), as `config.respectGitignore` decides for `aburi scan`: whether a git-ignored file counts, a git-ignored `project.json` is a project, and whether either search lists a git-ignored directory. No config exists yet to override, so this is also the only way past a `.gitignore` that cannot be read |

### 4.3 Behavior

1. Detect the workspace root ([`component-detect.md`](./component-detect.md) §2.1)
2. Load the language plugins of the catalog `init` writes `languages` from that are installed at the
   workspace root, found as a scan finds a plugin ref, for their workspace detectors alone: none is
   initialized, and no other plugin is loaded. A broken install is the scan's to refuse, so when
   they cannot be loaded or registered together, no plugin's detector is asked and a warning names
   the failure: `⚠ No language plugin's workspace detector was asked, so a workspace only one
   detects is not among the components written: <reason>`
3. Run each detector, Aburi's own and those plugins' ([`component-detect.md`](./component-detect.md) §3, §6)
4. Convert results into Component candidates, and take the languages of the files none of them holds
   ([`component-detect.md`](./component-detect.md) §6.5): `languages` lists the plugins for those
   too, and a warning says how many files of each there are: ``⚠ No component written holds these
   files: 15 go. Add their directories to components, or install @aburi/lang-go and run
   `aburi init --force` to have the projects detected there written too.`` The second way is left
   out where every plugin that detects projects of those languages is installed, and so was asked,
   or where none does, as for `ts`. A plugin that detects projects of a language a component written
   holds, and is not installed, is named as well, since the frameworks a `pyproject.toml`, a `go.mod`
   or a `Cargo.toml` depends on are its to read: ``⚠ Install @aburi/lang-python and run
   `aburi init --force` to have the projects it detects, and the frameworks those depend on, written
   too.``
5. Generate JSON and write it to `--output`, creating the directories that path names. Without one
   it goes to the workspace root, whatever directory of the workspace `init` ran in: its
   `components[].roots` are relative to that root, and there every command of the workspace finds it
   ([`config.md`](./config.md) §1). A config written anywhere else, by `--output` or over one that
   stood there (§4.4), draws the warning every scan with it would (§13)
6. Print a summary to stdout

The plugins of each field are written in name order, but the first framework plugin to classify a
Symbol decides it ([`lang-plugin.md`](./lang-plugin.md) §5.2.1), so two kinds of framework plugin
move back:

1. `framework-express`, which reads a route method's call on any receiver at `medium`, goes after
   the plugins that need their framework's import: ahead of `framework-hono` it would take a Hono
   app's routes in a package that records both, while Hono's plugin declines a file that imports
   Express.
2. Last come the plugins of the frameworks another detected one is built on (`framework-react`
   after `framework-next` and `framework-react-router`): React's would take a page's or a route
   module's component.

The first effects plugin to claim a call decides it too ([`effect-plugin.md`](./effect-plugin.md)
§5.1), so three of them go last, in this order:

1. `effects-drizzle` and `effects-prisma`, which take a call of their ORM's shape on any receiver in
   a file that imports the ORM: ahead of `effects-stripe`, Prisma's would take
   `stripe.customers.create(…)` beside `const stripe = getStripe()`.
2. `effects-sql`, which takes a statement or a transaction handed to a `db` or a `tx`: under an ORM
   that is the ORM's own.

### 4.4 When the File Already Exists

- Without `--force` → exit with an error (exit 2): `<path> already exists. Use --force to overwrite or pass --output <path> to write elsewhere.`
- With `--force` → overwrite; warning goes to stderr
- Without `--output`, the path is the config discovery reads, looked for from the working directory
  up to the workspace root and no further, `aburi.jsonc` ahead of `aburi.json` in each directory
  (§13). So beside an `aburi.jsonc`, or below a directory that holds a config, both rules above are
  about that file: every command run there reads it, and never an `aburi.json` written at the root.
  A config above the workspace root may be shared by other repositories, and is not looked at
- An `--output` such a file would hide, `aburi.json` in a directory that holds an `aburi.jsonc`, is
  refused with `--force` or without (exit 2), naming the file discovery reads
- An `--output` that would hide the config that stands there, `aburi.jsonc` in a directory that holds
  only an `aburi.json`, replaces the config every command finds as an overwrite does. So it takes
  `--force` too (exit 2 without, naming both files), and then a warning on stderr names the
  `aburi.json` as the one to remove
- Both rules go by the names discovery looks for, in any case where the directory ignores case. An
  `--output` of any other name hides nothing and is hidden by nothing, so what stands beside it is
  not looked at
- When whether a config stands in the directory cannot be told, nothing is written (exit 1), and the
  message names the directory and the reason
- When a **directory** stands at the path, neither applies: nothing overwrites one, so the answer
  names it and asks for a file path instead — the same sentence the write itself gives (§4.5).
  Offering `--force` here would be advice whose only destination is that refusal

### 4.5 Exit Codes

| code | Meaning |
|---|---|
| 0 | Generation succeeded |
| 1 | Autodetect failure (permissions, etc.) |
| 3 | The workspace detector of a language plugin step 2 loaded fails or answers something Aburi cannot use ([`component-detect.md`](./component-detect.md) §6.2) |
| 2 | Existing file present without `--force`, an `--output` that cannot hold a file — it names a directory, or a file stands on its parent path — or `--output` given twice or empty (§3) |

### 4.6 stdout Example

```
✓ Wrote /repo/aburi.json
  managers: pnpm
  languages: ts
  frameworks: nestjs
  effects: effects-prisma
  components: 3
  lsp: off (ts: typescript-language-server, not found)
  suggested: @aburi/framework-nestjs, @aburi/effects-prisma
  install: pnpm add -D -w @aburi/framework-nestjs @aburi/effects-prisma
  lsp install: pnpm add -D -w typescript-language-server
```

The `languages:` line says which of its languages is no finding, but the `ts` a Component that holds
no file of any language is given ([`component-detect.md`](./component-detect.md) §4.4):
`languages: ts (none detected; the default)` in a directory with no source, and
`languages: py, ts (ts not detected; the default of a component without source)` beside a language
that was found. The config names `lang-typescript` either way.

The `lsp:` line names each server the config's `lsp` block names, and whether `init` found its
command where a scan looks for it ([`lsp-enrichment.md`](./lsp-enrichment.md) §12.2, §12.4), with
why one is no server to turn on: `lsp: off (ts: tsc, found, but it exited with code 1 before it
answered initialize)`. The block is written with `enabled: false` either way. For TypeScript the server is
typescript-language-server beside a TypeScript that ships `lib/tsserver.js`, and TypeScript 7's
own `tsc --lsp --stdio` otherwise. The `suggested:` and `install:` lines appear under
`--with-suggestions` when it names anything, and `lsp install:` when a server's command was not
found, or was no server: it installs the server's package (`typescript-language-server`, or `typescript` for `tsc`),
even one that is installed without its command, with the package manager command of the table
below. Warnings go to
stderr: a `--force` that replaced a file (`⚠ Overwrote /repo/aburi.json; the config that was there
is gone.`), installed language plugins that could not be loaded for their workspace detectors
(§4.3), and a detected language or framework no first-party plugin covers. A framework counts as
covered where its Component also records one with a plugin that builds on it (`svelte` beside
`sveltekit`, `react` beside `nextjs`), since that plugin reads its files.

`languages`, `frameworks` and `effects` always name the first-party plugins for what was detected,
installed or not, because a scan loads nothing it is not told to. `effects` comes from the
dependencies the workspace's manifests declare ([`config.md`](./config.md) §13), and the `effects:`
line names the plugins written there, or `—`. `--with-suggestions` names each plugin among them
that the workspace has not installed: one for which the walk a scan makes first for a plugin named
by package ([`config.md`](./config.md) §5.2) finds no directory with a `package.json`. A copy the
walk finds counts as installed whether or not it imports, since installing the plugin again is not
what fixes it: the scan reports it, with the reason. A plugin the CLI carries beside it is still
named, because the config is the project's and is loaded from the project wherever else the CLI
runs.

The `install:` line is the command that adds them to the workspace root's dev dependencies, for
the package manager the root uses:

| The workspace root holds | `install:` |
|---|---|
| `pnpm-workspace.yaml` | `pnpm add -D -w <packages>` |
| `pnpm-lock.yaml` | `pnpm add -D <packages>` |
| `yarn.lock` of Yarn 1 (`# yarn lockfile v1`), and a `package.json` declaring `workspaces` | `yarn add -D -W <packages>` |
| any other `yarn.lock` | `yarn add -D <packages>` |
| `bun.lockb` or `bun.lock` | `bun add -d <packages>` |
| none of these | `npm install -D <packages>` |

The first row that applies wins, in the order of the table. pnpm refuses to add to the root of a
workspace without `-w`, and Yarn 1 without `-W`, which later versions of Yarn do not accept.

When the output is a `.jsonc` file, the config opens with the command as a comment too. A `.json`
file stays JSON, which `JSON.parse`, `jq` and an editor read as it stands (`config.md` §1):

```jsonc
{
  // Suggested install: pnpm add -D -w @aburi/framework-nestjs @aburi/effects-prisma
  "$schema": "https://aburi.dev/schema/aburi.config.v1.json",
  "languages": ["lang-typescript"],
  "frameworks": ["framework-nestjs"],
  "effects": ["effects-prisma"],
  "components": [/* ... */]
}
```

## 5. `aburi scan`

Scans the workspace and generates the IR.

### 5.1 Signature

```
aburi scan [--output-dir <path>] [--format <json|md|both>] [--no-md|--no-json]
           [--strict|--no-strict] [--discover]
           [--compact|--no-compact] [--graph] [--no-timestamp] [--quiet]
           [--lsp|--no-lsp] [--concurrency <n>] [--no-cache]
           [--respect-gitignore|--no-respect-gitignore]
           [--ignore <glob>] [--config <path>]
```

### 5.2 Options

| Option | Meaning |
|---|---|
| `--output-dir <path>` | Output directory (default: `config.output.dir`, then `.aburi`). Resolved against the working directory, as the config value is. The default directory, when the run creates it, ignores itself (§5.3) |
| `--format <json\|md\|both>` | Output format (default: `config.output.format`, then `both`). What the format leaves out is removed from the output directory, not left from an earlier run (§5.3). `--format`, `--no-md` and `--no-json` decide on their own whenever any of them is given: the config's format is then not read, so `--no-json` over a config's `"json"` writes the Markdown alone ([`config.md`](./config.md) §9) |
| `--no-md` | Drops the Markdown output. Alone, equivalent to `--format json`. With `--no-json`, or with any `--format` that would have written Markdown (`md`, `both`), exit 2 |
| `--no-json` | Drops the IR JSON output. Alone, equivalent to `--format md`. With `--no-md`, or with any `--format` that would have written JSON (`json`, `both`), exit 2 |
| `--strict` / `--no-strict` | Override `config.strict` ([`config.md`](./config.md) §10). Strict stops at the first undeclared value with exit 3; off, the scan keeps every such value and writes `aburi-vocab-discovered.json` into the output directory ([`extension-vocab.md`](./extension-vocab.md) §11.5.1), an empty list included. A strict scan that completes removes a record an earlier run left, so no completed `scan` leaves one naming values that are declared now. `aburi diff` has neither flag: its scans take strictness from `config.strict` alone (CL8b) |
| `--discover` | The same as `--no-strict`, named for the workflow it serves. With `--strict`, exit 2 |
| `--quiet` | Limit stdout to the census lines, leaving out the `→` line of each artefact (§5.5). stderr is unchanged: the warnings say what the census cannot, and `--log-level` (§3) is what quiets the run's log |
| `--compact` / `--no-compact` | Write the IR on one line, or indented by two spaces, in the same canonical key order either way. Override `config.output.compact`; neither, and no config value: indented |
| `--graph` | Also write the graph view: static files that a browser opens from disk to browse the IR's Component graph, call graph and effects, in `graph/` under the output directory ([`graph-view.md`](./graph-view.md) §2). It replaces an earlier view whole; a run without the flag leaves one as it was. A `graph/` there that is not a view Aburi wrote is refused, exit 2, before the scan starts |
| `--no-timestamp` | Omit `discoveredAt` from `aburi-vocab-discovered.json`. Implied by CI mode (§12). The IR carries no timestamp to omit ([`ir-schema.md`](./ir-schema.md) §1.1) |
| `--lsp` / `--no-lsp` | Override `config.lsp.enabled` ([`lsp-enrichment.md`](./lsp-enrichment.md)). `--lsp` with no `lsp.servers` entry for a loaded language starts no server, and says so on stderr |
| `--concurrency <n>` | How many parser workers extract the files (§14.2), `1` extracting every file on the main thread. Default: one fewer than the processors, clamped by free memory, by the size of the source and by the file count. What the run writes, prints and exits with is the same at any value. Anything but a positive integer is exit 2 before anything is read |
| `--no-cache` | Neither read nor write the extraction cache in `<output-dir>/cache/extraction/` (§14.3). The run writes, prints and exits with the same with it or without it |
| `--respect-gitignore` / `--no-respect-gitignore` | Override `config.respectGitignore`. A pair rather than the negative alone, so that a run which typed neither is distinguishable from one that asked for the default — an override the caller did not spell must leave the config alone |
| `--ignore <glob>` | Append to `config.ignore[]` (repeatable). An empty glob is refused, as the config refuses one (§3) |
| `--config <path>` | The config file to read (§13) |

### 5.3 Behavior

1. Resolve the config
2. Load plugins and build the registry
3. Walk the workspace, and hand each file to the parser workers, or extract each in turn on the main thread (§14.2). A file the extraction cache holds an entry for whose facts still hold is taken from it instead (§14.3)
4. Extraction pipeline: per file, on the thread that extracts it, extraction → framework classification → Symbol drop (category B) → body walk → effect classification and call drop (category C) → fingerprint; then, over the whole workspace and on the main thread, once every file's extraction is folded in in file order, LSP enrichment when `lsp.enabled` → call resolution → effect propagation → the `logic` fingerprint again, now reading propagated effects → the IR's integrity check
5. Write `<output-dir>/aburi.ir.json` + `<output-dir>/workspace.md` + `<output-dir>/components/*.md` — the IR first, because every page is derived from it: a page that fails to render leaves the IR on disk rather than taking it down too, and an IR the serializer refuses leaves no pages beside it. A page that fails to render is a bug in Aburi (exit `1`, §9) and names the page; the scan's incidents are reported before the command ends, as they are after a clean run
   - **What this run does not write is removed**, once everything it writes is written, so the directory describes this run alone and not a mix of runs: the `aburi.ir.json` a `--format md` run leaves out, which `aburi explain --no-rescan` would otherwise answer from (§7.3); the `workspace.md` and every component page a `--format json` run leaves out; and, under any format, the page of a Component this IR does not hold — one renamed or removed since. A path that cannot be removed is refused like one that cannot be written, and so is a `components/` that cannot be listed or a page whose first line cannot be read. The message names the step that failed — `could not remove <artefact> at <path>`, `could not list the components directory at <path>`, `could not read the Markdown for component "<id>" at <path>` — and is exit `2` for a directory standing where a removed file would be, exit `1` for any other refusal. Each file `aburi scan` removes, the discovered-vocabulary record (§5.2) included, is logged as one `info:` line, `Removed <artefact> at <path>`, so the default level, `warn`, shows none of them (§5.6)
   - **Only Aburi's own files are removed.** The output directory, and `components/` in particular, may hold files of the caller's — a README, notes, Markdown a person wrote, a subdirectory — and those stay, as `components/` itself does. So does `cache/`, where the scans keep the extraction cache (§14.3), whatever this run writes. `aburi.ir.json` and `workspace.md` are recognised by name alone, as `aburi diff` recognises its report (§6.4), so a file of the caller's under either name is removed with them. A component page is recognised by name and content both, since its name is any Component id: a regular file directly in `components/`, named `<id>.md` for a valid Component id ([`ir-schema.md`](./ir-schema.md) §4), that opens with the heading the page opens with, `# Component: <id>` ([`markdown-projection.md`](./markdown-projection.md) §5.1), and a line ending, LF or CRLF alike. A file whose name is no Component id, or whose first line is anything else — another heading, or that heading with more on its line — is not one. Reading that line is part of removing the page: the scan reads only as many bytes as the heading and a CRLF take, reading again until it has them or the file ends, and a failure to read is refused the same way
   - **A run that stops before this step removes nothing, and a run writes before it removes.** A plugin that fails to load, a strict scan's undeclared value (exit `3`) or a file the scan could not read (exit `1`) leaves the earlier run's files as they were: together they still describe the last scan that completed, as the discovered-vocabulary record is removed only by a strict scan that completes (§5.2). So does a write that fails or a page that fails to render, since every removal follows the last write: a `--format md` run that cannot write `workspace.md` leaves the earlier `aburi.ir.json` where it was. The removals go one file at a time, so a run that fails at one of them has already removed those before it; nothing the run should have produced is lost, and the next run that completes removes the rest. `aburi diff` removes its earlier report before it starts instead (§6.4): its exit `3` is both the gate's and a plugin failure's, and a caller that reads the report after either would take an earlier one for its own
   - **The graph view is not one of these files.** `--graph` writes it after the pages, into `graph/` ([`graph-view.md`](./graph-view.md) §2), whole and in place of an earlier one; a run without the flag removes nothing of it, and neither does the format. Only a view Aburi wrote is replaced: the run refuses any other `graph/` with exit 2 before step 1, so a directory of the caller's is never removed. Step 3 passes over a view Aburi wrote and the directories one is staged in, as if `ignore` named them, so a view in an output directory no `.gitignore` covers is never read as source
   - These removals are `aburi scan`'s, and each scan's of `aburi watch` (§5a), whatever the format: a scan run for another command (`runScan` called with that `command`) removes nothing. The scan `aburi explain` runs (§7.4) writes the IR alone, and the scans `aburi diff` runs write into directories of their own
   - **The default directory ignores itself.** When the output directory is `.aburi` directly in the working directory (`<cwd>/.aburi`) and this run is the one that creates it, a `.gitignore` holding a comment line and `*` is written into it straight after, so the run that creates it leaves `git status` clean without an entry in the repository's own `.gitignore`, and under `respectGitignore` discovery passes over it. The place decides, not the spelling: `--output-dir .aburi`, its absolute path, a path to it through a link, another casing where the filesystem ignores case, and `output.dir: "./.aburi/"` are the default as much as naming nothing is, as the schema's `default` has to mean ([`config.md`](./config.md) §9). A directory that was already there is the caller's, and gets none, so a `.gitignore` the caller rewrote or removed stays as they left it; so does any other directory, which may be one the caller means to commit. A `.gitignore` that appears between the directory's creation and the write is kept, as one the caller put there. A write that fails otherwise ends the run at exit 1, naming the `.gitignore`, and the run first removes the directory it created: left in place, it would read to every later run as one that was already there, and never be ignored. The scan `aburi explain` runs and `aburi diff` (§6.4) create theirs by the same rule
6. Print the census lines and the path of each artefact written to stdout (§5.5)

### 5.4 Exit Codes

| code | Meaning |
|---|---|
| 0 | Extraction succeeded |
| 1 | Extraction error — a file or directory the scan could not read. A source file that stopped being one by the time the scan reached it is skipped rather than fatal, and a directory gone by then is passed over — a concurrent build can do that, and a rerun is the fix — but a permission, descriptor or IO failure still ends the run, because absorbing it would let the same commit produce a different Document on a different day. Three calls read the tree — the walk's listing of each directory, discovery's `stat` and the read before extraction — and one predicate decides all three: which of them a failure lands on is an accident of timing and must not change the outcome. Resolving a link component detection follows is decided the same way, except that a link that loops is passed over as one that dangles is, since the commit holds both (component-detect.md §8). A directory `.gitignore` excludes, while it is respected, is not listed and so cannot fail: none of its files can reach the Document (drop-list.md §3). A file the language plugin *could* read and refused to parse is not this: it is withdrawn and the code stays `0` (lang-plugin.md §7.1) — unless it took every file the scan found, or crossed `minParsedFileRatio`, which is a coverage gate rather than a read failure (§5.7) |
| 2 | Config error (schema violation, resolution failure, a `--config` path that names nothing), format flags that contradict each other or leave nothing to write (§5.2), an option that takes one value given twice, or a path or a glob given empty (§3), or an `--output-dir` that cannot hold the outputs because a file stands where the directory would go. A config that exists and cannot be read is `1` — see §9; so is an output directory the process may not write to, since no edit to what was typed changes that |
| 3 | Gate — the run finished and produced something the caller must not accept silently: a plugin load failure or manifest violation, a language plugin's workspace detector that fails or answers something Aburi cannot use ([`component-detect.md`](./component-detect.md) §6.2), a fault in the plugin set that ends extraction, a file withdrawn during extraction, undeclared vocab detected in strict mode, a scan whose coverage collapsed (§5.7), or a file or a workspace package the Document has no way to name (§5.8). Named by outcome rather than by cause because an empty scan caused by an `ignore` glob is not a plugin fault |

A manifest violation is any refusal by the registry while the configured plugins are registered
([`extension-vocab.md`](./extension-vocab.md) §6.1–§6.2): an id, prefix or name another configured
plugin already declared, a reserved namespace, a namespace the plugin's type may not own, a manifest
value JSON cannot carry, a `name`, `version` or `provides` entry of a type the registry cannot read. The message names the config entry that loaded the plugin, ahead of the
registry's reason, because the registry knows plugins by manifest name and a manifest name need
appear nowhere in `aburi.json`. A plugin listed twice, under two spellings of one package or two
paths to one file, registers the same manifest again and is routed and run once, under the entry
that loaded it first. Two entries that load different modules under one manifest, as a patched copy
listed by path beside the installed package does, are a manifest violation naming both entries:
the manifest is all the registry knows a plugin by, so running either would drop the other's code
without a word. A `frameworkHints` entry the registry refuses is not a plugin fault:
it is a config error (exit `2`) naming the entry, since the fix is in `aburi.json`.

A fault in the plugin set is an error whose code says the plugin set, not the file, is at fault, so
the core lets it end the run instead of withdrawing one file after another
([`lang-plugin.md`](./lang-plugin.md) §7.2): `vocab-undeclared`, `scan-plugin-misconfigured`,
`invalid-language-id` and `plugin-init-failed`. The CLI recognises it by that code, as the core
does, and never by the class carrying it. A plugin that refuses a value through the registry it is handed
(`assertEffectDeclared` / `assertExtKindDeclared` / `assertDerivedByDeclared`, [`extension-vocab.md`](./extension-vocab.md) §7)
raises the registry's error, the core's own vocabulary check raises the core's, and both are the same
refusal.

### 5.5 stdout Example

```
542 kept · 87 dropped · 1234 files
calls 1310 · resolved 1203 · unresolved 107 (external 30 · dynamic 60 · ambiguous 3 · no-match 14)
→ /repo/.aburi/aburi.ir.json
→ /repo/.aburi/workspace.md
```

The kept/dropped line is followed by the call-resolution census in the same format `aburi diff`
uses (§6.6), then one `→` line per artefact written: the IR, `workspace.md` when the format
writes Markdown, and the graph view's `graph/index.html` under `--graph`. The component pages
beside it are not listed one by one, nor the graph view's other files.

The kept/dropped line ends in a fourth field, ` · <n> unnameable`, when files were left out of
the IR because no Document path can name them (§5.8). They are in no other count.

`--quiet` prints the census lines alone, two lines whatever the format, for a script that reads
the counts and knows where the artefacts go:

```
542 kept · 87 dropped · 1234 files
calls 1310 · resolved 1203 · unresolved 107 (external 30 · dynamic 60 · ambiguous 3 · no-match 14)
```

A field may be added at the end of either line, so a script reads a count by its label and not by
its position. Where the workspace holds generated files, the second line ends in
`; generated files: calls 2 · resolved 2`, which counts their calls alone under the same labels, so a
script reads the part before the `;`.

### 5.6 stderr (Warnings)

```
⚠ Component "api" lists "framework-nestjs" in frameworks, which names a plugin, not a framework; the IR carries it as written. Write "nestjs".
⚠ Component "web" lists "reactjs" in frameworks, which no loaded plugin provides and detection never records, and the list leaves these plugins out of its files: framework-next, framework-react. Write the id the framework's plugin provides, or remove the value.
⚠ Component "sdk": packages/sdk/package.json#main is "./lib/", a directory rather than a file, so it gives no publicApi entry.
⚠ packages/legacy/package.json could not be read (EACCES: permission denied), so the package it declares is not known as the workspace's, and an import of its name reads as one from outside the workspace.
⚠ 1 workspace package(s) are in none of the components the config declares, so their Symbols count towards no Component: packages/c (2 Symbols). A declared components list is the whole set: add each package to it, leave its files out with ignore, or remove components to have every package detected.
⚠ pluginOptions["effects-prsima"] names no loaded plugin (loaded: lang-typescript, framework-nestjs, effects-prisma).
⚠ 3 file(s) had recoverable parse errors.
    src/widget.tsx: 4 errors, first at 31:12 — syntax error
    src/panel.tsx: 12:4 — syntax error
    src/table.tsx: 88:9 — syntax error
⚠ Config /repo/apps/web/aburi.json sits below the workspace root /repo. …
⚠ 1 file(s) could not be parsed and were left out of the IR.
⚠ Component "ml" has files no loaded language plugin reads (10 py): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.
⚠ 5 file(s) contributed no Symbols: over-size=3, parse-failed=1, extraction-failed=1
⚠ over-size (3) — larger than maxFileSizeBytes. Raise the budget, or leave them out with ignore.
    vendor/bundle.js: 2100000 > 1048576
    vendor/legacy.js: 1400000 > 1048576
    public/data.js: 1100000 > 1048576
⚠ parse-failed (1) — the language plugin refused the source. Deterministic: fix the file, or the plugin.
    src/broken.ts: parse reported a non-recoverable error at 12:4 — unterminated string
⚠ extraction-failed (1) — a plugin threw while extracting, its Symbols could not enter the Document, or the parser worker extracting it ended. This is the reason the run does not exit clean.
    src/route.ts: qualified name "{ GET, POST }" contains the non-identifier segment "{ GET, POST }"
```

The `frameworks` line comes ahead of the parse lines because the artifact cannot always
reproduce it: a first-party plugin that is not loaded is absent from `plugins[]`, so nothing in
the IR says `framework-next` was a plugin's name ([config.md](./config.md) §6).

The `publicApi` lines follow it, one per string value in a detected component's `package.json`
that component detection gives no entry for ([component-detect.md](./component-detect.md) §4.6),
naming the component, its manifest, the field and the value. The IR holds the entries alone, so a value that
gives none leaves it looking like that of a package that declared nothing; a component
`aburi.json` declares is not detected, and has none of these lines. Like the `frameworks` line
they keep their scan's label, since each describes the IR that scan wrote.

The unread-manifest lines follow them, one per `package.json` at a `workspace.managers[].roots`
entry that no Component holds and that cannot be read or parsed ([ir-schema.md](./ir-schema.md)
§11.3). The scan goes on without it, since no edge ends at that package, but the package's name no
longer tells the decorator trace a workspace package from one outside the workspace
([lang-plugin.md](./lang-plugin.md) §5.2.4), and nothing in the IR says so. They keep their scan's
label too.

The `pluginOptions` line follows them, one per key that names no loaded plugin or the plugin of a
`frameworkHints` entry ([config.md](./config.md) §5.4), for the same reason: the IR records the
plugins that loaded but not the options the config gave. Of the `⚠` lines a scan reports it is
the only one that carries no scan's label while the scans read one config, and a command says it
once however many such scans it runs. The `frameworks` line keeps its label, and under `aburi diff` is said by each scan, because
the value it names lands in that scan's IR (`components[].frameworks` carries it as written), so
each copy describes something its side's artifact holds. A `pluginOptions` key reaches no
artifact at all, and by default `aburi diff`'s two scans read the same config and load the same
plugins (§6.4 step 3, §6.4.1.5), so a label would pin it on one side and a second copy would say
nothing new. The scans of one command share the set of lines already said, which `runScan` takes as
`incidents.said`. Under `--base-config`, when the two configs differ, each scan's line is its own
config's: it is said by that scan, labelled like the rest of its lines.

The parse-error line names its files and quotes each one's first error, which nothing else does:
mostly they are in the IR, so `stats.skippedFiles[]` does not hold them, `stats.partlyReadFiles[]`
holds their count and the first error's line without its text, and no per-file log line is written
for them either. One kind is in `stats.skippedFiles[]` all the same, under a different reason: a file abandoned on its
`parseTimeoutMs` budget is named on both lines, and its skip entry carries the clock rather than
the errors, so the line above is still the only place those are named. A file withdrawn for a
duplicate Symbol id is named on both lines for the same reason: its extraction ran to a result,
so the parse errors it carries are real observations about the file and are kept. A file a
plugin threw on is the one case that is not — the result never materialized, so it has no parse
errors to carry and does not reach this line.

Each file is given the first error reported for it, and a count when there was more than one;
an embedder wanting all of them reads `ScanResult.parseErrors`, which this line summarizes
rather than reprints. The listing is uncapped, for the reason §5.8's is: a `…and N more` tail
over the run's only account of what each error says is the loss rather than a summary of it. The listings
that *are* capped are the ones the artifact records in full — the skip census below, which
`stats.skippedFiles[]` holds entire.

The two parse lines are counted apart rather than summed. The first counts files whose errors the
plugin called recoverable; the second counts files the parse refused. A withdrawn file's errors
appear on `ScanResult.parseErrors` all the same — they are the account of why it went — so summing
the two would call them recoverable, which is the opposite of what the plugin said.

The split is by what the plugin said, not by what reached the IR: a file abandoned on its
`parseTimeoutMs` budget is counted on the first line and is not in the document. That is
deliberate. Its errors really are all recoverable — a refusal is decided before the first deadline
reading — and lang-plugin.md §7.1.2 keeps them precisely so a slow parse of broken input does not
send the reader to raise a budget that was never the problem.

The first line was previously the only account of an unparseable file's errors, so a withdrawn
file's skip detail carries one of them: the refusal when there is one, otherwise the first
recoverable error with its position.

The unread-language line comes ahead of the census, one per Component that holds files in a
language no loaded plugin reads, as many as the census names a language for, naming each such
language with the number of its files there, and one for the files no Component holds
([component-detect.md](./component-detect.md) §6.5). Discovery lists none of those files, so they
are in no count below and in nothing the IR holds; the line is their only account. It keeps its
scan's label.

The "contributed no Symbols" line is a census; under it each reason present gets a line of its
own, saying what to do about it, and then its files with the detail `@aburi/core` recorded for
each. The reasons want different responses — `over-size` points at `maxFileSizeBytes`,
`parse-timeout` at `parseTimeoutMs` and a re-run, `unreadable` at a re-run alone — a tree that
changed while the scan ran is the only thing that produces it, since every other read failure
ends the run — `unroutable` at a bug in the plugin set or at a rename, `parse-failed` at the source,
`extraction-failed` at the plugin — and one neutral line said none of it. The re-run /
fix-something split is the one `SkippedFile.reason` draws in the IR schema.

Reasons appear in a fixed order — `over-size`, `unreadable`, `unroutable`, `parse-failed`,
`parse-timeout`, `extraction-failed`, the order the IR schema's `reason` enum declares — in the
census and in the groups alike, so the groups
arrive in the order the census named them and neither depends on where in the workspace the
losses happened to sit.

The listing is capped at ten files **per reason**, with a "…and N more" tail. Per reason rather
than across the whole listing because one shared budget belongs to whichever reason lost the
most files, and that is not the reason a reader most needs named: a hundred over-size files
would push the one file withdrawn during extraction — the only reason that moves the exit code to `3`
(§5.4) — inside the tail, leaving a non-zero status with nothing on screen to account for it.
Every other reason leaves the code at `0`.

`extraction-failed` is listed by that rule like any other reason rather than by one of its own.
Its files were listed twice while it had its own clause: the message the withdrawal was made
with is written to both `skipped[].detail` and `extractionFailures[].message` at a single site in the
scan. `ScanReport.extractionFailures` is unchanged — it still carries the error's `code`, and it
is still what decides the exit code and what the `diff` fault clause counts.

Where the lines come from is part of the contract. `runScan` writes them to a sink its caller
supplies, so all three commands that scan report them, rather than one command's wrapper
printing them while the other two discard the report. A caller that supplies no sink gets no
incident report.

That is not the same as silence. The run's `Logger` is a separate channel — per file, or per
Symbol or pair from the matcher, rather than per run, governed by `--log-level` (§3) and
`ABURI_LOG_LEVEL` (§11). Under the CLI it reaches the stderr `runCli` is given, as every other
stderr line does. The level is the command's rather than one scan's: `diff` hands it to both of its
scans, and to the matcher when it is `debug`, the only level at which the matcher traces what
stage 4 refuses on a rule ([`diff-algorithm.md`](./diff-algorithm.md) §3.4.7); `explain` hands
it to the one scan it rescans with. So nothing logs at a level the reader did not choose. An
embedder passes it as `logLevel` to `runScan`, `runDiff` or `runExplain`, and gets `warn`
without one; it passes `log` to the same three to receive the lines, and gets `process.stderr`
without one. An embedded scan with no sink is quiet, not mute.
It is also why the files above are listed by the CLI itself rather than left to that channel:
at `ABURI_LOG_LEVEL=error` the per-file lines are gone, and for `over-size`, `unroutable` and an
`unreadable` raised during discovery there is no `Logger` line to lose — those three are decided
before extraction and are not logged at all, so the report is their only account.

The reverse is a known gap: some things have only a `Logger` line, and Aburi's own packages write
that channel at `warn` and `debug` only, apart from the `info:` line `aburi scan` writes for each
file it removes (§5.3), so a reader who asks for `error` loses them. They are a
language server that did not shut down
(`[aburi:lsp] shutting down the <language> server failed (…); it may still be running`), why LSP
was disabled for a language mid-run, which files' `didOpen` failed, and why the first request to
fail in each file did — the `⚠` lines name the language, or count the files that fell back and the
requests that failed, and give no cause. `diff` adds the files past the
listing's cap. A skipped file past a reason's first ten is named only in its scan's IR, which
`diff` deletes before it exits, so unless the comparison names it — in `notCompared[]` when both
scans skipped it, on an `unknown` entry when the other scan has Symbols from it — that scan's
`warn: Skipped …` line is its only account, and for a reason decided before extraction there is
none.

§5.8's paragraph, the unreleased-tree line and the parse-error listing sit under the coverage,
`frameworks` and `pluginOptions` lines and above this census — ahead of everything that is
recoverable from the artifact, because they are the sections that are not. A sink that closes
takes whatever is last, so what exists nowhere else goes first.

A command that runs more than one scan labels every line but the `pluginOptions` one (§5.6),
which is labelled only when the scans read different configs (§6.4 step 3), after the glyph, with
the scan the line came from:

```
⚠ base ref "main": 3 file(s) had recoverable parse errors.
```

`aburi diff` also says in one line of its own which of those files the comparison can have missed a
change in (§6.6):

```
⚠ 2 file(s) hold parse errors and are not known to be the same in both revisions, so a change in what the parser could not read can be missing from this diff; see partlyRead[] in diff.json: src/panel.tsx, src/old.tsx → src/table.tsx.
```

`⚠` starts every line that stands on its own. The only lines without it are the indented
per-file listing and its `…and N more` tail, which belong to the line above them and are
attributed by it.

The warnings precede the stdout summary in a merged view (a terminal, `2>&1`, an Actions log),
where before the reporting moved they followed it. Deliberate: the last thing on screen is then
the kept / dropped line and the artifact paths, which is the part a reader acts on.

### 5.7 Coverage

A scan that read almost none of the workspace exits `3`. The shape it would otherwise produce is
the dangerous one *because* it is a success: an IR with no Symbols diffs against another one as
`+0 -0 ~0`, so every `--fail-on` gate downstream passes, and the run that lost the workspace is
the one that looks healthiest.

**`parsedFiles === 0` gates unconditionally.** Two lines, because the first move differs:

```
⚠ No file was discovered to scan. The IR is empty and will diff clean against any other empty IR. Check ignore and .gitignore, components[].roots, and whether a loaded language plugin claims any extension in this workspace.
⚠ 1200 file(s) discovered, 0 parsed — 1200 as parse-failed. The IR is empty and will diff clean against any other empty IR.
```

Nothing discovered is a question about the config; nothing parsed is a question about whatever
withdrew the files, so the second names the reason that took the most of them — ties broken by the
reason enum's order, so the line is a function of the losses rather than of the walk. The line
goes through the same sink as the rest of §5.6, above the census that is its evidence, so a
two-scan `diff` labels it by side.

**Anything above zero is the workspace's own call**, through `minParsedFileRatio`
([`config.md`](./config.md)). Absent by default: where the line sits between "lost some files"
and "lost the workspace" depends on the repository, and a default would red a build for a
judgement nobody made. Set it and the scan gates when `parsedFiles / totalFiles` falls below it —
`<`, not `<=`, the same reading `--fail-on`'s thresholds use.

The floor counts **every** skip reason. `parse-timeout` is the reason whose loss varies by
machine, and so the one a floor is usually reached for, but it is not the only one that hides a
blind spot: which reason produced the loss decides the fix, not whether coverage collapsed. Each
one is named per file directly below (§5.6) either way.

`keptSymbols` plays no part. A file that parses cleanly and declares nothing is counted as
parsed, which is correct — a repository of configuration and tests is not a failed scan — so a
Symbol count says something about the code where `parsedFiles` says what this policy is about.

Neither gate withholds anything the run would otherwise have written, as neither does for an
extraction fault: a reviewer gets whatever `--format` asked for and a non-zero code rather than
the artifact and a green light. `--format md` writes no IR either way, so "the IR is written" is
a claim about what gating does not change rather than about what a gated run always produces.

### 5.8 Files the Document cannot name

Three things put a file beyond what a Document can name, and all three end the same way: the
file is not skippable — a skip entry is a path plus a reason, and it is the path that is missing —
and not countable either, because invariant #21 holds `stats.skippedFiles`'s length to
`totalFiles - parsedFiles`.

**The first cause: a name a path cannot spell.** A filename may contain a backslash on any POSIX
filesystem, and a Document path may not: `/` is its only separator, so there is no way to write
such a name down that a reader will not take for a directory boundary (ir-schema.md §14
invariant #10).

So it leaves `totalFiles` the way a file no plugin claims does, and the run says so itself:

```
⚠ 3 file(s) were left out of the IR and out of its counts, under 2 name(s) with no spelling here: "/" is the only separator a Document path has, so a name holding a backslash cannot be written down at all. Rename each one below. To leave one out with ignore instead, write its backslash twice — a glob pattern spends a single one as an escape, so the name as printed does not match itself.
    odd\name.ts
    src/v\1 — a directory, and the 2 file(s) under it
```

**It exits `3`.** Every other loss leaves a trace in the artifact that a later reader can find the
file by; this one leaves none, so the exit code, that paragraph and the kept/dropped line's
`unnameable` count (§5.5) are the whole record. A scan
that dropped source and went green would be reporting a clean run over a workspace it did not
describe.

**One line per name that has to change, not per file, and no cap.** A backslash in a directory
name disqualifies every file beneath it and none of those filenames is at fault, which is the
same rule the `unroutable` detail follows for `:` and `#` — so the line names the path up to and
including the offending segment, and the file count under it. That also makes the listing the
length of the work rather than of the damage, which is what lets it go uncapped: every other
listing in §5.6 caps at ten because `stats.skippedFiles[]` holds the rest, and here nothing does.

**The `ignore` spelling is not the printed one.** Patterns reach picomatch, which spends a lone
backslash as an escape:

| pattern | excludes `src/v\1/util.ts` |
|---|---|
| `src/v\1/**` | no |
| `src/v\\1/**` | yes |
| `src/v?1/**` | yes |

The first row is the name exactly as the paragraph above prints it, which is why the advice says
to double the character rather than leaving the reader to infer it from one failed attempt.

The check runs after the extension filter, so a `notes\1.txt` in a TypeScript workspace is
filtered on the extension alone: it was never a candidate, and an incident that gates the exit
code should not be raised about a file the scan was never going to read.

Renaming is the only fix that makes the file *describable*. `ignore` only stops the run
mentioning it — no setting gives the character a spelling here, because it has none rather than a
disallowed one.

`aburi explain` answers for one of these files without consulting the document, since no document
could hold it: see §7.2.

**The second cause: a top-level name that reads as a drive.** A path opening with one ASCII
letter and `:` names a Windows drive, and invariant #10 refuses it as absolute on every platform,
because a Document written on POSIX has to mean the same thing read on Windows. So `a:notes.ts`,
and every file under a top-level directory `d:data/`, has no spelling either, though both are
ordinary workspace-relative names on a POSIX filesystem. The test is on the first segment as the
rule reads it, after normalization to NFC, so a name opening with U+212A KELVIN SIGN and `:` is
one too — NFC turns that sign into `K` — and the listing prints the name as it is spelled on
disk.

A `:` anywhere else is the `unroutable` case §5.6 lists — `ab:notes.ts` and `src/x:y.ts` are
recorded by path, since the rule admits them and only the Symbol id grammar refuses them — so the
line between the two is drawn exactly where the rule draws it, and no name the walk accepts is one
the rule then throws on.

```
⚠ 3 file(s) were left out of the IR and out of its counts, under 2 top-level name(s) a Document path reads as a Windows drive: a path opening with one ASCII letter and ":" names a drive there, and a Document means the same on every platform, so no workspace-relative path can open that way. Rename each one below, or leave it out with ignore, which matches the name as printed.
    a:notes.ts
    d:data — a directory, and the 2 file(s) under it
```

It exits `3`, lists one line per name with no cap, and blames a directory once, for the reasons
given for the backslash above. Its own paragraph, because the `ignore` advice differs: picomatch
gives `:` no meaning, and a pattern naming a directory excludes everything under it, so
`a:notes.ts` and `d:data` exclude these as printed. Where one segment holds both a backslash and a
drive, the backslash's paragraph names it, since doubling is then what the pattern needs; a
drive-shaped directory with a backslash further down is named by the directory, the shallower of
the two.

A workspace package whose directory has no spelling — under either of the first two causes — is
not a Component and not a `workspace.managers[].roots` entry, since no root could name it; the
rest of the workspace is detected and scanned ([`component-detect.md`](./component-detect.md)
§3.1.1). The paragraphs above list its files only when one of them is a file a language plugin
claims, and a package holding nothing but its `package.json` and a README would otherwise leave no
trace anywhere, so detection names the package itself, one line per package and per manifest of
the detector that found it:

```
⚠ pnpm package "a:pkg" (pnpm-workspace.yaml) is not a component and not on workspace.managers[].roots, and none of its files can be scanned: "a:pkg" opens with one ASCII letter and ":", which a Document path reads as a Windows drive, so no IR can name it. Rename it.
```

The quoted name is the directory to rename, which is the package's own unless it sits below one:
a package at `d:data/pkg` names `"d:data"`. Both are printed as spelled on disk. The line comes
first among the incidents, beside a pattern that named no package, and like that one it is
followed by the fallback's line when no other package was found
([`component-detect.md`](./component-detect.md) §5):

```
⚠ No other workspace package was found, so the whole repository is described as one component.
```

`aburi scan` exits `3` for it, whether or not the package holds a source file, for the reason it
exits `3` for a file: the Document leaves out something the workspace declared, and nothing in it
says so. `aburi init` prints the same lines and exits `0`, as it does for a pattern that named no
package: it writes a config rather than a Document, and the config it writes leaves the package
out, which is what every scan of that workspace does too.

**The third cause: two names, one path.** A path is normalized on the way into the Document
(§1.2), and two names differing only in how they are composed normalize to the same string. The
Document then has one path for two files, which is no name for either.

```
⚠ 2 file(s) were left out of the IR and out of its counts, on 1 path(s) that two names claim at once: the Document holds every string in Unicode NFC, and these names differ only in how they are composed, so normalizing them gives one path for more than one file. Rename one of each group. ignore matches the spelling on disk rather than the one below, so the pattern that works there is a wildcard.
    src/café.ts — claimed by 2 file(s) on disk:
        "src/café.ts" (U+0073 U+0072 U+0063 U+002F U+0063 U+0061 U+0066 U+0065 U+0301 U+002E U+0074 U+0073)
        "src/café.ts" (U+0073 U+0072 U+0063 U+002F U+0063 U+0061 U+0066 U+00E9 U+002E U+0074 U+0073)
```

Every claimant is withdrawn, not one kept. A rule granting the path to the NFC-spelled claimant
is partial — two *different* decomposed spellings can normalize to one composed path with no NFC
claimant among them — and it is the pair that is at fault rather than either file, the same
reading a backslash in a directory name gets.

The codepoints are not decoration. The whole property of the pair is that the names are
different bytes and identical glyphs, so the two lines would otherwise print the same.

The pair is decided over every **candidate**, not over the files that were read: one path landing
in `stats.skippedFiles[]` *and* on `symbols[].source.file` is the contradiction `aburi diff`
resolves as a deletion, and two skipped claimants break invariant #21 outright.

Renaming all but one of the group is the fix. `ignore` does something different in each
direction, and the summary "use a wildcard" is false, so the paragraph states both. Measured
against discovery's own options, on a composed and a decomposed spelling of one path:

| `ignore` pattern | candidates left |
|---|---|
| none | both, withdrawn as a collision |
| the path printed above | the claimant *not* spelled that way, scanned normally |
| the other claimant's spelling | the composed one, scanned normally |
| `src/caf*` | none |

So the printed path is not a pattern that fails: it is the one that resolves the collision and
keeps a file, by excluding the claimant it names. It matches nothing only in the case two
paragraphs up — where no claimant is spelled as the normalized path — and that is the case the
"wildcard" advice is actually for.

`aburi explain` has no dedicated answer for this one, the way it does for a name a path cannot
spell: that is decidable from the argument string, and a collision is a property of a group, so
nothing in the argument says whether one exists. On the default path it rescans, so the section
above is printed and the run exits 3 like any other scan that found one. Under `--ir` or
`--no-rescan` there is no scan and the document holds no trace of the group, so the lookup
answers `No matches` at exit 1 — which is the case to know about.

## 5a. `aburi watch`

Scans as `aburi scan` does, then scans again each time a file the scan reads changes, until it is
stopped. It is for whoever edits the tree while reading what Aburi says of it — an editor, or an
agent driving the MCP server — and keeps the IR and the pages beside it current without a full
scan per edit: each scan takes every file that did not change from the extraction cache (§14.3),
unless `--no-cache` turns the cache off.

### 5a.1 Signature

```
aburi watch [--diff] [any option of aburi scan]
```

### 5a.2 Options

Every option of `aburi scan` (§5.2), meaning what it means there: under `--graph` each scan replaces
the graph view, which shows the IR of that scan, `--diff` or not. And:

| Option | Meaning |
|---|---|
| `--diff` | After each scan but the first, write the changes since the scan before it as `aburi diff` writes them (§6.4), into the same output directory and in the format the scans write (`--format`, or the config's `output.format`): `diff.json`, `diff.md`, or both, compared under the config's `diff.nameSignatureThreshold` and written under its `output.compact` and `output.emoji`, as `aburi diff` reads them. A file moved with its text unchanged is reported as moved, as git's renames would have it ([`diff-algorithm.md`](./diff-algorithm.md) §3.2). The first scan writes none. The watch removes a report an earlier run left in the output directory before it watches anything, and each scan removes the report there before it writes its own, so a report holds one scan's changes alone, written by this watch, whatever directory the config moved the output to. A report that cannot be written is removed as far as it can be: the scan's own lines are printed, then the error, as a failed scan's is (§5a.3), and the next scan's report compares with this scan |

### 5a.3 Behavior

1. Resolve the workspace root as `aburi scan` does, read the config, remove an earlier `--diff`
   report, and start watching
2. Scan, exactly as `aburi scan` with the same options: what it writes and removes (§5.3), what it
   prints (§5.5) and warns of (§5.6). A scan that fails says why on stderr, as `aburi scan` would
   before exiting (§9), and the watch goes on: the next change may be the fix. Its outputs are those
   of the last scan that completed, as a failed `aburi scan` leaves them
3. Wait for a change. One the watch takes (below) starts a batch; the batch closes 200 ms after
   its first change, so saves within 200 ms of the first are one scan, while a checkout that takes
   longer starts a scan part way through and another after it. Changes that arrive while a scan
   runs wait for it to end, and start the next one, one scan for all of them. Before the scan, one
   line on stderr names the batch's paths, sorted, five at most: those below the workspace root
   relative to it, a config file outside it by its absolute path:
   `↻ 7 file(s) changed: src/a.ts, src/b.ts, src/c.ts, src/d.ts, src/e.ts and 2 more`. Then read
   the config again (below), and go to 2

The watch takes a change to any file below the workspace root unless the scan's walk would pass
over the path (§5.3 step 3): a drop pattern names it or a directory above it — the core's, `ignore`
and `--ignore` — it lies in a `.git` directory or in a directory below the root that is a checkout
of its own, as a submodule is, or, while `respectGitignore` holds, a `.gitignore` excludes it, as
the `.gitignore` files read at that moment say. Nothing else narrows it: the languages' file
extensions and the plugins' own drop patterns are not applied, so editing a README or an image
starts a scan as editing a `package.json` or a `tsconfig.json`, which the scan does read, must.
The files the scans themselves write never start one: the IR, the pages, the graph view, the
discovered-vocabulary record, the extraction cache, wherever it is kept, the `--diff` report, each file staged to replace
one of them, and the `.gitignore` of the default directory. Directories are not watched below a
path a drop pattern, `.git`, a nested checkout or, while `respectGitignore` holds, a `.gitignore`
excludes, so neither `node_modules` nor a build's `target/` costs a watch. A change to a `.gitignore`
the scan goes by starts one, whatever its own rules or `ignore` say of the file, and starts the watch
over what the rules now leave, as a change to `ignore` does.
Creating or removing a directory is no change in itself: the files in it are. Removing a file
always is one, while an event that leaves a file's size, modification time and inode as the watch
last saw them is none: one that changes its access time or its mode alone, or one macOS reports for
a file written just before the watch began. A rewrite that keeps both the size and the modification
time therefore starts no scan either, as a second save at the same length within one tick of a
filesystem whose timestamps are coarse (HFS+, FAT, some network mounts), or a copy that keeps the
modification time (`cp -p`, `touch -r`); the next scan another change starts reads the file as it
is. The change time is not compared, because setting the access time or the mode moves it.

A change to the config file starts a scan wherever the file lies: outside the root, in a directory
the walk passes over, or named by a `.gitignore`. That holds for a config that does not load, at the
start or since, which is watched where it was found: the next change may be the fix. Before each
scan a change starts, the watch reads the config again, to follow an output directory, an `ignore`
or a `respectGitignore` it changed. Whenever the watch starts watching — at the start, and for what
such a config changed — it is ready before the next scan reads a file, so that scan reads what it
saw of each file until then, and a change it sees afterwards starts another scan. What it watched
before goes on watching until it is ready.

A change below a directory a drop pattern excludes is not seen. That includes `node_modules`, so an
install that changes what an import resolves to is read by the next scan another change starts.

The code that extracts — the CLI and each plugin module, as the extraction cache names it
(§14.3) — is loaded once, by the first scan that loads it, and each piece is named as it read then.
Before it reads the workspace, each scan reads every piece it loads again. One that changed on disk
since — a plugin edited, rebuilt or reinstalled, whatever else the config added or dropped — ends
the watch at exit `1`, saying `The code that extracts the files changed since aburi watch loaded
it: …. Start aburi watch again to scan with it.`: the parser workers would load the new code while
the main thread ran the old, and the extraction cache would keep what the old code extracted under
the new code's name. One that cannot be read to tell, as part way through a build or once a plugin
file is removed, fails that scan alone, with or without the cache: `The code that extracts the
files could not be read to tell whether it changed since aburi watch loaded it (…), so this scan
did not run. The next change scans again.`

### 5a.4 Output

stdout carries, for each scan that completes, the lines `aburi scan` prints (§5.5), `--quiet`
included. Under `--diff`, each scan after the first adds the glyph line of its changes (§6.6)
after the census lines, and, where its `--format` writes `diff.md`, the `→` line of `diff.md` after
those of the scan's artefacts:

```
543 kept · 87 dropped · 1235 files
calls 1312 · resolved 1205 · unresolved 107 (external 30 · dynamic 60 · ambiguous 3 · no-match 14)
+1 -0 ~1 ↔0 ⤴0
→ /repo/.aburi/aburi.ir.json
→ /repo/.aburi/workspace.md
→ /repo/.aburi/diff.md
```

stderr carries the scans' warnings and log, the `↻` line before each scan after the first, and the
error of a scan that failed or whose `--diff` report could not be written. On a terminal, the progress line (§10.2) shows each scan's phase and,
between scans, `watching for changes…`.

### 5a.5 Exit Codes

The watch runs until a signal ends it: `SIGINT`, `SIGTERM` and `SIGHUP` end the process on the
signal, as for every command (§10.2), leaving the outputs of the last scan that completed.

| code | Meaning |
|---|---|
| 1 | The watcher failed, as when the system's limit on watched directories is reached; or the code that extracts changed (§5a.3). Before anything is watched: a workspace root the filesystem failed to answer for, or an earlier `--diff` report the system refuses to remove |
| 2 | Before anything is watched: an unknown option, an option given twice, or a path or a glob given empty (§3), format flags that contradict each other or leave nothing to write (§5.2), a `--concurrency` that is not a positive integer, a workspace root that cannot be determined, as below a `.git` file git refuses as a pointer ([`component-detect.md`](./component-detect.md) §2.1), or a directory standing where a file of the earlier `--diff` report would be removed |

What a scan's own exit code would be is said on stderr and ends nothing.

## 6. `aburi diff`

Compares two IRs.

### 6.1 Signature

```
aburi diff <base>..<head>                                  # specify git refs
aburi diff <base>...<head>                                 # the head against the merge base of the two
aburi diff --base <ir.json> --head <ir.json>               # specify existing IRs directly
```

### 6.2 Options

| Option | Meaning |
|---|---|
| `--base <path>` | Base IR file path (instead of a ref) |
| `--head <path>` | Head IR file path (instead of a ref) |
| `--output-dir <path>` | Destination for diff.json / diff.md / diff.full.md (default: `config.output.dir`, then `.aburi`, ignoring itself when the run creates it directly in the working directory, as `aburi scan`'s does — §5.3) |
| `--format <json\|md\|both>` | Output format (default: `config.output.format`, then `both`) |
| `--filter <statuses>` | List only the Symbol changes of these statuses in `diff.md`, comma-separated from `added`, `removed`, `changed`, `moved`, `moved+changed`, `dropped-toggled` and `unknown` (§6.8). `diff.json`, `annotations.json`, the glyph line and `--fail-on` still read every change |
| `--fail-on <spec>` | Exit 3 when the diff holds a change one of the clauses counts (for CI gates). Repeatable: each occurrence adds its clauses after the earlier ones' (§6.7). Absent: the config's `diff.failOn`, which it takes the place of (§6.7.1) |
| `--fail-on-scope <scope>` | Which changes every `--fail-on` clause counts: `all` of them (default), or, comma-separated, those whose Symbol is not test code (`non-test`), those whose Symbol its module exports (`exported`), or both (§6.7). Absent: the config's `diff.failOnScope` (§6.7.1) |
| `--max-bytes <n>` | Cap `diff.md` at n UTF-8 bytes, keeping sections most important first at their smallest (names only for a section of whole Symbols), growing the name lists back to full entries from the top, and listing as many names as the room left holds of a list too long to fit even as names ([`markdown-projection.md`](./markdown-projection.md) §6.4). `diff.json` is never capped, and when the cap changed the report the uncapped one is written as `diff.full.md` beside it. Absent: no cap — `0` is exit 2 here, not the opt-out it is on the action input. Warns when `--format json` leaves it nothing to cap, and when the budget could not be met, naming what is left once every section is dropped: the title, the summary, each note `diff.md` has under them (the configs', the threshold's, the filter's), and the cap's own |
| `--source-url <template>` | Link each `file:line` in `diff.md` to the URL the template gives for it, `{commit}`, `{path}` and `{line}` filled in for the side the location is read in (§6.9). Warned about under `--format json`, which writes no `diff.md` |
| `--annotations` | Also write `annotations.json`: the report's entries a reviewer is best told beside the code, each at its Symbol's lines, with the commit each side was read from, for a code host to show (§6.10). Written under any `--format` |
| `--compact` / `--no-compact` | Write `diff.json` and `annotations.json` on one line, or indented by two spaces. Override `config.output.compact`; neither, and no config value: indented |
| `--graph` | Also write the graph view of the head's IR, with the diff laid over it, into `graph/` under the output directory ([`graph-view.md`](./graph-view.md) §2, §6), with refs or with `--base/--head` alike. An earlier view is removed with the earlier report before the run starts (§6.4 step 6), once it is known to be a view Aburi wrote: any other `graph/` is refused, exit 2, before the report is removed |
| `--parallel-scans` / `--no-parallel-scans` | Whether the two scans run at once (§14.1). `--no-parallel-scans` runs the base and then the head, which uses less memory; `--parallel-scans` runs both at once even on one CPU. Neither: at once when the machine has two or more CPUs, one after the other on one. No effect with `--base/--head`, which scans nothing |
| `--no-cache` | Neither scan reads or writes the extraction cache, which the two otherwise share in `<output-dir>/cache/extraction/` (§14.3). No effect with `--base/--head`, which scans nothing |
| `--concurrency <n>` | How many parser workers each of the two scans extracts its files on (§14.2). Default: `aburi scan`'s, with the spare processors halved between the two scans when they run at once (§14.1). The free memory is halved between them then at any value. No effect with `--base/--head`, which scans nothing, though anything but a positive integer is exit 2 there too |
| `--config <path>` | The config file both scans read, or the head's alone under `--base-config`, and whose `diff.nameSignatureThreshold` the comparison applies (§13, §6.4 steps 3 and 5). The gate is read from the base revision's copy of it first (§6.7.1) |
| `--base-config <path>` | The config the base scan reads in place of the head's (§6.4 step 3): a config file, resolved against the working directory as `--config` is, or `base` for the base revision's own copy of the file the head reads (`./base` names a file called `base`). Ref spec only: with `--base/--head` nothing is scanned, so it is exit 2. When the two configs differ, `diff.json` names each side's and `diff.md` says so under the Summary. The comparison still applies the head's `diff.nameSignatureThreshold` |
| `--quiet` | Limit stdout to the glyph line, leaving out the call-resolution census and the `→` line (§6.6). stderr is unchanged, the `--fail-on` lines included |

### 6.3 Arguments

Ref forms:
- `main..HEAD` — base=main, head=HEAD
- `v1.2.0..v1.3.0` — tag comparison
- `abc123..def456` — direct commit specification
- `main...HEAD` — base=the merge base of main and HEAD, head=HEAD

Both refs name commits (§6.4.1). The head side is the **working tree**, uncommitted changes and
files git does not track yet included, when `<head>` names the commit checked out: the commit
§6.4.1 peels it to is what `git rev-parse --verify HEAD^{commit}` prints. That is `HEAD` itself,
and any branch, tag or SHA at that commit, an annotated tag included, so a commit hook's
`HEAD..HEAD` reads the changes being committed. Any other head is **checked out** in a temporary
worktree of its own, as the base always is (§6.4 step 2), and the working tree plays no part in
the diff beyond supplying the config, plugins and installed dependencies both scans use (§6.4
step 3, §6.4.1.5). So `aburi diff v1.2.0..v1.3.0` compares the two tags as tagged unless
`v1.3.0`'s commit is the one checked out, and then the head is the working tree, with whatever it
holds that is not committed.

Exactly one `..` or `...` separates the two refs; a run of four or more dots, or a second
separator after the first, is a syntax violation (exit 2, §6.5).

The two forms answer different questions. `<base>..<head>` compares the two revisions as they
stand: on a branch whose `main` has gained commits the branch has not merged, `main..HEAD` reports
each of their changes as undone by the branch. `<base>...<head>` — what a GitHub compare URL and
`git diff a...b` spell — compares the head with the **merge base** of the two, the last commit
both descend from (`git merge-base --all <base> <head>`, resolved once among the checks of §6.4.1,
before any worktree is made), so the report is what the head did since that commit: since the
branch point, or since the last `main` commit the branch merged in. Everything else is as
`<base>..<head>` with the merge base for the base: the head is read as `..` reads it (the working
tree when it names the commit checked out), the merge base is checked out as the base always is,
and `--base-config base` reads the merge base's copy of the config. No ref names the merge base,
so it is named by its commit: `diff.json`'s `base.ref` is its full id, with `<base>` beside it as
`base.mergeBaseOf`, and the title of `diff.md` reads ``merge base of `main` (0123456)``. The base's warnings and failures are labelled `merge base <abbreviated id>
of "<base>" and "<head>"`, and its paths, `--base-config base`'s `base.config` among them, are
written `<abbreviated id>:<path>`. Two refs with no common ancestor, or with more than one best one
(criss-cross merges can leave two or more), are refused at exit 2 rather than guessed at: the
first message names the two-dot form, the second names each merge base in full, for the caller to
compare with the one they mean.

If git is unavailable, pass existing IR files via the `--base / --head` pair.

### 6.4 Behavior

With refs (every git command these steps run gets the caller's environment as §6.4.3 describes):
1. **Pre-validation** (§6.4.1)
2. Create a temporary git worktree and check out the base ref (the merge base under `<base>...<head>`, §6.3), and a second one for the head ref when the head is not the working tree (§6.3)
   - **Directory name**: each worktree's own directory is named after the head workspace's directory (`<temp>/base/<head-workspace-dirname>`, `<temp>/head/<head-workspace-dirname>`), under a level of its own named for its side so the leaf is free to be any name the workspace has — `base-out` and `head-out` included, which as siblings would be the run's own temporary scan outputs
   - Rationale: component autodetection falls back to the directory name for a Component rooted at the workspace root ([`component-detect.md`](./component-detect.md) §4.1 — a Component under `packages/*` takes its name from its own directory and never reaches this one). A fixed name would give the base side a different Component id from the head's, so a workspace whose Component is the root itself and which declares **neither** a package name **nor** explicit `components[]` would report one Component added and one removed on every diff
   - Two leaves the rule cannot use: an empty one (only at the filesystem root) and `@` (which `git worktree add` cannot spell under `.git/worktrees/`, failing with `fatal: not a git repository`). Both are checked out as `root`. That gives the base the head's Component, because a workspace root at either directory that takes its id and name from the directory has `root` for both (component-detect.md §4.1, §4.2), as one named `root` does
3. Run `aburi scan` on the base and store the IR temporarily
   - **Config used**: apply the **head-side `aburi.json`** to the base scan as well (the base is interpreted through the head's view; a stale config remaining in the base is ignored). It is the config discovery finds from the working directory, or the one `--config` names, so a head checked out apart (§6.3) is scanned with the working tree's config too, not with the one its revision holds
   - Rationale: using the config as of the base ref would make "config change = the entire IR changes", breaking the diff. Fixing the view to the head automatically resolves config differences
   - `--base-config <path>` gives the base scan a config of its own, for the question the head's view cannot answer: what a branch changed, its `aburi.json` edits included. A path names a config file. `base` names the base revision's copy of the file the head reads, at the same place in the repository: the head's discovered `aburi.json`, or the file `--config` names. It is refused (exit 2), before the temporary directory or any worktree is made, when the head reads no config file, when that file is outside the repository, and when the base revision holds no file there, or holds a directory, a submodule or a symbolic link (which a checkout writes as a link the scan would follow, or as a file holding its target); a git that cannot list or read the base revision is exit 1 with git's message. The base revision's copy is read as a checkout writes it (git's eol and smudge filters applied) and parsed then, so one that does not parse or is invalid is refused too, as the revision's (`base ref "main" (<sha>): Failed to load Aburi config: Config at main:aburi.json …`); a config file that does not load is refused as `--config`'s is. When the two configs differ, the head's plugins are loaded before the temporary directory is made, so a head that cannot load its own (a head with no config file, which loads no language plugin, among them) fails before either scan as `aburi scan` would. A base scan failure after that is the revision's (§6.6)
   - Only the config is the base's. Its plugin refs still resolve as the head's do (§6.4.1.5): a relative one against the head's workspace root, a package from the head's `node_modules`. So a branch that lists another plugin is scanned with that plugin missing from, or added to, the base, but a branch that edits a plugin's code is not seen as one
   - The two configs are compared as read, not as written: a copy apart from the head's only in comments, layout, key order, line endings or a byte-order mark is the same config, and the run is one with no `--base-config`. Otherwise each scan says its own `pluginOptions` line, labelled by side (§5.6), `diff.json` records each side's config as `base.config` and `head.config` (`main:aburi.json` for the base revision's copy, a path from the working directory otherwise; [`diff-algorithm.md`](./diff-algorithm.md) §7.1), and `diff.md` says under the Summary that the two sides were scanned with different configs ([`markdown-projection.md`](./markdown-projection.md) §6.1)
   - A Symbol whose change comes from the config — a file the base's `ignore` left out read as added, a `frameworkHints` rule the branch added read as an API change — is reported as the change it is, in the section its delta puts it in. Telling it from a change in the code would take a third scan, of the base with the head's config, and a diff of that against each side; the note under the Summary is what says to read the report with the config's diff beside it
4. Run `aburi scan` on the head: the working directory (`--cwd`, when given) when the head is the working tree, and otherwise the head's worktree (step 2)
   - Steps 3 and 4 run at the same time unless `--no-parallel-scans` or a single CPU says otherwise (§14.1), and what the run says, writes and exits is what it would have been with the two one after the other, save for a failure of the base scan's thread itself
   - Each scan is followed by a warning naming the symbolic links on its side that git wrote as plain files and the scan read as source (§6.4.4)
   - Both scans root at the repository: the workspace-root walk stops at the first `.git` ([`component-detect.md`](./component-detect.md) §2.1, CD32), the head checkout's own `.git` (a directory or a file) for a working tree and a temporary worktree's `.git` file for a revision checked out. Rooted anywhere else, the two sides scan different trees (`component-detect.md` §11.1 has the layouts that did), so a scan of a worktree that roots anywhere but that worktree ends the run as a bug in Aburi (exit `1`, §9)
   - Before the worktrees go, the files of the Symbols that may have changed are read from the two trees that were scanned: each file of a side holding a Symbol whose syntax fingerprint the other side does not hold under the same id. The report, its annotations and the graph view take the `source` lines of an edit from them ([`markdown-projection.md`](./markdown-projection.md) §6.2), and nothing else does: no source reaches `diff.json`. A name the disk holds decomposed is read under that spelling, the IR's being composed. A file that can no longer be read, as one deleted from the working tree since its scan, leaves its entries without those lines
5. Compare the two IRs and compute the diff ([`diff-algorithm.md`](./diff-algorithm.md)), holding stage 4 to the config's `diff.nameSignatureThreshold` when it sets one ([`config.md`](./config.md) §9.1): the head's config, under `--base-config` too
6. Write `<output-dir>/diff.json` + `<output-dir>/diff.md`, and `<output-dir>/diff.full.md` (the uncapped `diff.md`, written before `diff.md` so the note never points at a file that failed to land) when `--max-bytes` changed the report, and `<output-dir>/annotations.json` under `--annotations` (§6.10). Any `diff.json`, `diff.md`, `diff.full.md` or `annotations.json` already there was removed when the output directory was created, ahead of step 1 and whatever the `--format`, since each would describe another diff: a `--format md` run leaves no `diff.json` of an earlier run's, a `--format json` run no `diff.md`, so none naming a `diff.full.md` that is gone, and a run without `--annotations` no `annotations.json`. Under `--graph` an earlier graph view goes with them, once it is known to be a view Aburi wrote (a `graph/` that is not one is refused, exit 2, before anything is removed), and the view of this diff is written after the report; without the flag, an earlier view is left as it was, as `aburi scan` leaves it. So a run that stops before this step (a plugin that fails to load, a strict scan's undeclared value) leaves no report at all rather than an earlier one a caller would take for its own. A path there that cannot be removed is refused like one that cannot be written
7. Print the glyph line, the head's call-resolution census, the path of `diff.md` and, under `--graph`, that of `graph/index.html` to stdout (§6.6)
8. Clean up the worktrees. This holds for a run stopped by `SIGINT`, `SIGTERM` or `SIGHUP` too: from just after the temporary directory is created until this cleanup has finished, a listener for each removes the worktrees and the temporary directory synchronously, then raises the same signal again, so on POSIX the exit status stays 128+N. On Windows a signal cannot be raised against the process again; the run exits with that same 128+N instead. A failed removal on this path is reported on stderr. The listener narrows the window rather than closing it: a signal sent to this process alone (not to its process group, as a terminal's Ctrl-C is) does not reach a `git worktree add` still running, and that child can finish registering its worktree after the cleanup has run, leaving it behind. `SIGKILL` cannot be caught, and leaves both behind; `SIGQUIT` and `SIGBREAK` are not handled either

With file inputs: skip steps 1-3 and start at step 5. An IR holds no source, so the report has no `source` lines: an edit no rule, effect or call records is only said to be there.

The config is read either way, before the output directory is created: it says where the report
goes unless `--output-dir` does, how step 5 pairs, and what step 6 writes and how unless a flag
does (`output.format`, `output.compact`, and `output.emoji`, which no flag sets —
[`config.md`](./config.md) §9), and which gate the run is held to (§6.7.1). So a config that is invalid, does not parse, or that `--config`
names and is missing is exit 2 with `--output-dir` and IR files too. A config that exists and
cannot be read is `1`, as everywhere (§9). Under a format of `json` the warnings for
`--max-bytes`, `--filter` and `--source-url` name what set it: `under --format json`, or
`under the config's output.format "json"`.

### 6.4.1 Git Pre-Validation (Ref Form)

Before either worktree is created, the following checks run in order, save that the last reads a head checked out apart (§6.3) in its worktree, the only place it has an index; on failure, a concrete remediation message on stderr. The exit code follows §9's line: a ref that names nothing is what the reader typed, or where they ran the command (exit 2); a checkout whose shape the command cannot work with, or a git that will not answer, is exit 1.

| Check | Failure message | exit |
|---|---|---|
| `git rev-parse --verify <ref>` succeeds for `<base>`, then `<head>` (each message opens `Head ref` when it is the head that failed). When it does not, the run asks git two more questions to say why, because git's own stderr (`Needed a single revision`) does not distinguish a mistyped ref from a repository with nothing to name — and `git fetch` is the wrong remedy for two of the three. Each message ends with what git itself reported, in parentheses | `Base ref '<ref>' could not be resolved: <cwd> is not inside a git repository. Run aburi diff from inside one, or compare IR files with --base/--head.` — when `git rev-parse --is-inside-work-tree` is refused *and* nothing git would open (a `.git`, or `GIT_DIR`) stands at `<cwd>` or above it. A refusal with a `.git` above is not this: it is the row below | 2 |
| | `Base ref '<ref>' could not be resolved: <cwd> is inside a git directory, not a working tree. …` — when that probe prints `false` | 2 |
| | `Base ref '<ref>' could not be resolved: the repository at <cwd> has no commits yet, so there is no revision to compare.` — when `git rev-list --all --max-count=1` prints nothing | 2 |
| | `Base ref '<ref>' could not be resolved: no such revision in this repository. Check the spelling, or fetch the branch first.` — when both questions were answered. No `--deepen` advice: the shallow check below refuses the clone that would follow it | 2 |
| | `Base ref '<ref>' could not be resolved, and git would not say why. What it reported: <git's stderr>` — when git refuses either question inside a repository. Dubious ownership is the everyday case, and git's own report carries the `safe.directory` remedy, which no diagnosis of ours could | 1 |
| Each ref, right after it resolves, names a commit or a tag of one: `git rev-parse --verify <id>^{commit}` succeeds, `<id>` being what the check above printed for it. The id is peeled rather than the ref, since `^{commit}` after `:/<text>` would become part of the text it searches commit messages for | `Base ref '<ref>' names no commit, and aburi diff compares two: name a branch, tag or SHA of one. (<git's stderr>)` — for a tree (`HEAD^{tree}`), a blob, or a tag of either, which `git worktree add` cannot check out | 2 |
| `git` can be spawned at all | `git executable not found in PATH. aburi diff <base>..<head> requires a working git installation. Install git or use --base/--head with pre-generated IR files.` | 1 |
| Repository is not shallow (`git rev-parse --is-shallow-repository` is `false`) | `Repository is shallow. aburi diff requires base ref history. Run: git fetch --unshallow` | 1 |
| Sparse-checkout is disabled (`git config --bool --default false core.sparseCheckout` is `false`; `--bool` reads `1`, `yes` and `on` as `true` too) | `Sparse-checkout detected. aburi diff requires full file tree. Disable with: git sparse-checkout disable` | 1 |
| `<base>...<head>` only: `git merge-base --all <base commit> <head commit>` prints exactly one commit (§6.3). After the shallow check, since a shallow history can hide the common ancestor | `diff argument "<base>...<head>" compares the head with the merge base of the two refs, and '<base>' and '<head>' share no history. Compare them directly as "<base>..<head>".` — when git prints none, or exits 1, which it does only for that, whatever its stderr holds (`GIT_TRACE` writes there) | 2 |
| | `… and '<base>' and '<head>' have <n>, as criss-cross merges leave: <id>, <id>. Name the one to compare with as "<merge base>..<head>".` — when git prints more than one | 2 |
| | `git could not find the merge base of '<base>' and '<head>': <git's message>` — any other failure | 1 |
| The head holds no submodules: no gitlink (mode `160000`) in `git ls-files -z --stage`, run where the head side is read — at the head workspace root before either worktree is created, or, for a head checked out apart, in its worktree once that is created. This is the list `git submodule status` prints. `-z` is what keeps each path whole: without it git renders a path outside printable ASCII the way `core.quotePath` asks — double-quoted and octal-escaped — and under it each record is NUL-terminated and git's path quoting is bypassed entirely. `git worktree add` does not populate submodules, so the base side would see each one empty while the head holds its checkout. Neither **file** scan reads one: the head's walk stops at the submodule's `.git` ([`drop-list.md`](./drop-list.md) §3), and the paths are passed to both scans as `ignore` patterns matching each path literally as well. The warning names them. The resolution of declared package patterns still walks them, as pnpm does and without `ignore`, so a submodule that is itself a workspace package can still appear in the Component delta | `Submodules detected: <list>. Submodule-aware diff is not yet supported, so their files are left out of both file scans. Component detection still walks them, so a workspace package inside one can still be reported as a Component added or removed.` (warning; continue) | — |

The two diagnosing questions are asked only once a ref has failed, so a run whose refs resolve pays for no extra git calls. Only an answer becomes a diagnosis: a question git refuses ends the run with git's own words rather than with a guess, because whatever refused the ref is still refusing, and a guess would replace the one precise sentence there is with a wrong one at the wrong exit code.

#### 6.4.1.5 Plugin Dependency Resolution at the Base Ref

When scanning a revision it checked out for `aburi diff <base>..<head>` — the base, and a head that is not the working tree (§6.3) — Aburi **shares the working tree's `node_modules`** (the worktree only materializes that revision's sources at a separate path; dependency resolution uses the `node_modules` of the working directory, `--cwd` when given). The rest of this section says "the base" for such a revision, and "the head" for the working tree whose environment both scans use.

- **Rationale**: since §6.4 decided to "apply the head's `aburi.json` to the base scan as well", the plugin set also comes from the head. Reinstalling from the base ref's `package.json` for the base scan would explode build time, and `--frozen-lockfile` does not work on shallow clones
- A **relative plugin ref** (`./plugins/x.mjs`) in that config resolves against the head's workspace root, not the worktree, and a **package ref** is imported from the head's `node_modules` first ([`config.md`](./config.md) §5.2), which the worktree has none of, for the same reason: the ref belongs to the head's plugin set, and a commit that adds a plugin file would otherwise make the base scan fail to load a config the head reads fine. Everything else inside the config — `ignore`, `components[].roots` — keeps resolving against the scan's own workspace root, which for the base scan is the worktree, because those name *sources* and the base's sources are what the worktree holds
- The base scan's **import resolvers** look up a dependency in the head's `node_modules` too, since the worktree has none: the scan passes the head's workspace root as `installedRoot` ([lang-plugin.md](./lang-plugin.md) §4.8). A workspace package that the head's install links there, such as a shared `tsconfig` package, is read from the worktree's copy, so the base's own revision of it applies; anything else installed is read as the head has it
- A **language server** (`lsp`, [lsp-enrichment.md](./lsp-enrichment.md)) is the one the head's scan starts: its `command` is looked for in the head's workspace root, `node_modules/.bin` included, and it is spawned there, with the worktree as its `rootUri`. It resolves imports from the files it reads, so while `lsp.enabled` is on for a side, that side's worktree is given the head's dependencies as links: beside each `package.json` the revision tracks, a `node_modules` with a link to each package installed in the same directory of the head, unless the revision tracks one of its own. A workspace package the head's install links there leads to the worktree's copy, as it does for the import resolvers, except where that copy cannot stand in: the revision has no such package, or the directory its manifest names for its types (`exports`, else `types`, `typings` or `main`) is in the head's copy alone, a build that git does not track. The links are made as junctions on Windows, which take no privilege. They are removed one by one before `git worktree remove`, on a fatal signal too, because a git that follows a junction would delete what it leads to. A link that cannot be removed does not keep the others: its worktree alone is left in place, neither git nor Aburi deletes it, and a warning names it with the command that removes it once the link is gone
- **Both sides are enriched, or neither is.** Where one side ends with a language's server lost (it was not found, did not start, or stopped answering: `languagesDisabled` in [lsp-enrichment.md](./lsp-enrichment.md) §7.2) and an answer from that language's server is in either IR, each side whose IR holds one is scanned again without that server, and the comparison is of the two that were not enriched. One warning says so: `⚠ LSP enrichment is left out of both sides for <languages>: <the sides that lost it> lost the language server, and what only one side resolves would read as a change.` A server that answers neither side leaves the two alike, and is only reported as each scan reports it. Dependencies that cannot be linked into a worktree count as that side's servers lost, since a server without them resolves less than the other side's does, and the warning gives that cause instead: `… for <languages>: the installed dependencies could not be linked into the checkout of <side> (<why>), and what only one side resolves would read as a change.`
- **Known limitation**: when the base ref's sources cannot be extracted with the head's plugins (e.g. the base uses syntax from an older framework version and the head's framework plugin only supports the newer one), parsing/extraction may fail
  - This is a consequence of the "IR generator is pinned to the head environment" design
  - A file the head's language plugin refuses to parse is withdrawn with a `warn:` line and leaves the exit code alone; one whose extraction throws is withdrawn as `extraction-failed`, which makes the base scan exit `3` and so gates the diff (§5.4, §6.5)
- The base ref's own plugin code — the versions its lockfile installed — is not something a ref diff can load: its worktree has no dependencies, and installing them is the cost this section avoids. The comparison it asks for is two IR files: scan a checkout of the base with its dependencies installed (`aburi scan`, its own config and plugins), and `aburi diff --base <that IR> --head <this one>`. `aburi diff` warns of every plugin the two IRs record at different versions (§6.6). `--base-config` (§6.4 step 3) changes which plugins the base scan lists, not their code

#### 6.4.2 GitHub Actions Guidance

Required setup when using `aburi diff` in CI:

```yaml
- uses: actions/checkout@v7
  with:
    fetch-depth: 0    # full history (aburi diff fails on shallow clones)
```

Nothing less: the pre-validation above refuses a shallow repository outright, so a `fetch-depth` of `50` produces a clone this command will not diff, and the default of `1` cannot be used either. Nor a partial tree: `sparse-checkout:` on `actions/checkout` turns `core.sparseCheckout` on, which the pre-validation refuses too, so the job that runs `aburi diff` leaves it out.

#### 6.4.3 The Caller's Git Environment

Every git command `aburi diff` runs, from the §6.4.1 pre-validation through the rename collection to the worktree steps, gets the caller's environment without `GIT_INDEX_FILE` and `GIT_PREFIX`. The ones that set `GIT_INDEX_FILE` again are those of the rename collection against a working tree, which name a copy of the index in the run's temporary directory, and set `LC_ALL=C` beside it ([`diff-algorithm.md`](./diff-algorithm.md) §3.2), so the caller's index is never written. A commit hook exports both. `GIT_INDEX_FILE` names the index of the commit being made, and `git worktree add` checks the base out through whatever index it names: inherited as an absolute path, which `commit -a` and `commit <paths>` export in the main worktree and every commit exports in a linked worktree, it would overwrite that index and the commit would record the base revision's tree; inherited as the relative `.git/index` a plain `commit` exports in the main worktree, the worktree step would fail on the new worktree's `.git` file. `GIT_PREFIX` is the hook's directory inside the caller's tree.

Everything else is passed on. `GIT_DIR` names the repository both scans are about, and for a bare repository driven with `GIT_WORK_TREE` it is the only thing that does. `GIT_WORK_TREE` is passed on for that same caller, because `git rev-parse --is-inside-work-tree` in §6.4.1 asks about the caller's working tree, and without it a mistyped ref would be diagnosed as a run from inside a git directory. The caller's `-c` settings (`GIT_CONFIG_PARAMETERS`) stay theirs. While `GIT_DIR` or `GIT_WORK_TREE` is set, the workspace-root walk asks git for the top of the working tree under the same environment ([`component-detect.md`](./component-detect.md) §2.1), so the head scan does not climb past the working tree these git commands see to a marker above it.

#### 6.4.4 Symbolic Links Checked Out as Plain Files

Discovery passes over a symbolic link ([`drop-list.md`](./drop-list.md) §3), but git does not always write one. Under `core.symlinks=false` it writes each link (mode `120000`) as a plain file holding the link's target, and that is the setting a Windows checkout usually has: Git for Windows' installer writes it into the system config, and `git init` and `git clone` can write it into the repository's even where links could be created. Turning the setting on afterwards leaves the files already checked out as they are. Such a file is not a link to discovery, so a scan reads it as source when a language claims its extension: a link `src/alias.ts -> main.ts` becomes a module whose text is `main.ts`, on the side that holds it.

So each side lists its tracked links with `git ls-files -z --stage` — in its worktree once it is checked out, and at the head workspace root for a working tree; the head's listing is the submodule check's (§6.4.1) — and keeps those whose path in that checkout is a regular file. The listing looks at what git wrote rather than at `core.symlinks`: a fresh worktree holds links the way the setting says, but a working tree holds them the way the setting said when each was checked out, and a link the head adds is in no base ref. After a side's scan, one warning, labelled with the side as its scan's own are (§5.6), names those of its links a Symbol in its IR came from: ten of them, then how many more. A link no Symbol came from puts nothing into the diff, so one whose extension no language claims (`AGENTS.md -> CLAUDE.md`) or that points at a directory is never named. The paths are written from the repository root, since both scans root there (§6.4 step 4), wherever the command ran. The files are still read: the warning says why the IR holds them, and the remedy it gives depends on whether the run checked the side out, as it always does the base and does a head that is not the working tree:

```
⚠ base ref "<base>": <n> symbolic link(s) checked out as plain files holding their targets were read as source, where a scan passes over a link: <paths>. git writes a link that way while core.symlinks is false; set it to true where links can be created (on Windows, with Developer Mode).
⚠ head (working tree): <n> symbolic link(s) checked out as plain files holding their targets were read as source, where a scan passes over a link: <paths>. Set core.symlinks to true where links can be created (on Windows, with Developer Mode), then check them out again with `git checkout -- <path>`, since a change to the setting leaves the files already checked out as they are.
```

### 6.5 Exit Codes

| code | Meaning |
|---|---|
| 0 | Diff computed successfully (regardless of whether differences exist) |
| 1 | Computation error (git error, an output the disk refused) |
| 2 | Argument error (`<base>..<head>` syntax violation; a `<base>...<head>` whose refs have no merge base, or more than one — §6.4.1; an `--base`/`--head` IR file that cannot be read, is not JSON, or fails the IR's `$schema` or integrity check; one of `--base/--head` missing, or either beside a ref spec; a ref that resolves to nothing — §6.4.1; an `--output-dir` a file stands on; an option that takes one value given twice, or a path given empty — §3) |
| 3 | Changes matching `--fail-on`, or the config's `diff.failOn`, were detected (CI gate), or one of the two scans this command ran did not exit clean (§5.6) |

The second cause is about greenness, not about counts. A file withdrawn during extraction is recorded in
`stats.skippedFiles`, so its Symbols already classify as `unknown` rather than as deletions and
the diff overstates nothing. The exit code is what would be wrong: the same workspace makes
`aburi scan` exit `3`, and asking it for a diff instead must not turn it green.

A fault at the **base** ref gates as well. That is a policy rather than a side effect, and it
has a cost — a broken base reddens every diff taken against it until the base moves — but a
comparison with a broken half is not evidence about the half that worked.

It gates on the scan's exit code, not on a named incident, and the diagnostic wording is derived
from what the scan actually reported so that a second reason arrives with the code right and the
message still true. Three more have: a scan whose coverage collapsed (§5.7), one that found a
file the Document cannot name (§5.8), and one that found a workspace package it cannot name
(§5.8). The file is named ahead of "discovered no file to read"
and behind the other two faults, because an unnameable file leaves `totalFiles` — so a workspace
whose whole candidate set is unnameable discovers nothing and that fault is this one's
consequence, while leaving the denominator can only raise the parsed ratio and so cannot produce
either of the others. The package is named — `N workspace package(s) sit in directories no
Document path can spell` — only when none of those is, since a file under it is one of the
unnameable files the scan already counts. A coverage collapse reddens a diff the
same way an extraction fault does, and names itself — `The base scan parsed none of the 1200
file(s) it found` — rather than falling back to "did not exit clean". An extraction fault is named
first when both apply, because a scan that withdrew every file has the coverage fault as a
consequence of it rather than as a second finding.

When a gate clause and a scan fault both apply the code is `3` either way, both messages are
printed, and `DiffReport.faultedScans` names the sides so a programmatic caller does not have to
read the warnings to tell the two apart.

### 6.6 stdout Example

Normal:
```
+5 -3 ~12 ↔2 ⤴1
calls 1310 · resolved 1203 · unresolved 107 (external 30 · dynamic 60 · ambiguous 3 · no-match 14)
→ /repo/.aburi/diff.md
```

The glyphs are added, removed, changed, moved and moved+changed, in that order. Under
`--annotations` a `→` line names `annotations.json` after `diff.md`'s, and under `--graph` a last
`→` line names the graph view's `graph/index.html`.

The second line is the head IR's `stats.callResolution` ([`call-resolution.md`](./call-resolution.md) §8.1). It answers "is the Slice View below missing edges?" without a second command. Buckets with a count of zero are omitted; when nothing is unresolved the line reads `calls N · resolved N · unresolved 0`.

When the census holds a `generated` block ([`ir-schema.md`](./ir-schema.md) §5.9), the line counts the authored code — each number, buckets included, less the block's — and ends with the generated files' calls:

```
calls 1310 · resolved 1203 · unresolved 107 (external 30 · dynamic 60 · ambiguous 3 · no-match 14); generated files: calls 15485 · resolved 0
```

The line is read as the health of the call graph a reviewer is looking at, and a build script's output, which nobody reviews, would otherwise set it. The generated count stays on the line so the calls it leaves out are still accounted for.

A head IR produced before the counter existed cannot be back-filled, so the line is omitted rather than printed as zeroes — zeroes would assert a clean call graph the run never observed. Omitting it silently would be its own failure, though: the reviewer would read the Slice View without knowing the signal that explains a suspicious singleton is absent. A one-line note therefore goes to **stderr** (§18.2 — stdout carries result data only), naming the cause and pointing at a re-scan of the head revision.

The `unknown` count is appended to the first line when there is one — `+5 -3 ~12 ↔2 ⤴1 · ?2 unknown` — and omitted otherwise, so the line a reviewer skims on every PR does not grow a permanent `?0`. It qualifies the counts beside it: the added and removed totals are smaller than the truth by that much.

`· 31 package exports changed` ends the line on the same terms: the names entry points export that changed what importers can write ([`markdown-projection.md`](./markdown-projection.md) §6.1). The five counts before it may all be zero then, since the declarations did not change. `· 2 modules' directives changed` follows for the modules that open with other directives than they did (`"use client"`), of which the same holds.

The `unknown` count is of Symbols only. `summary.depsUnknown` counts the same thing for `dependencies[]` ([`diff-algorithm.md`](./diff-algorithm.md) §6.2.1) and stays out of this line for the reason the dependency counts already do: the glyph line reports the Symbol-level shape of a change, and `depsAdded` / `depsRemoved` are not on it either. `depsAdded`, `depsRemoved` and `depsUnknown` all appear in `diff.json`; `diff.md` lists the corresponding edges under Dependency changes and prints no counts at all.

A file skipped by **both** scans produces no `unknown` entry — there are no Symbols from it in either document, so the matcher has no leftover to classify. It is reported at document level instead: `diff.json` carries the path and each scan's reason in `notCompared[]`, and `diff.md` lists it under `## 🚫 Not compared` ([`diff-algorithm.md`](./diff-algorithm.md) §6.3). The stderr line stays, deliberately shorter than the artifact — a count and a capped list of paths, a renamed file as `base → head` as `diff.md` names it, no reasons — because it is the cover note for whoever is watching the command, and a terminal line that grows with the size of a workspace's blind spot stops being read.

An IR that dropped files but predates `stats.skippedFiles` reports the count without the list, and `aburi diff` cannot then tell a lost file from a deleted one — it classifies every leftover as `added` / `removed`, which is the pre-field behaviour, and warns on **stderr** for each side that is in that state. It does not guess: inferring the list from `totalFiles > parsedFiles` would attach the doubt to whichever Symbols happened to be missing.

Ref mode runs two scans, so both scans' incidents (§5.6) appear, labelled by side, apart from the
`pluginOptions` line, which is said once and unlabelled unless `--base-config` gave the two scans
different configs. The base is labelled by its ref, and a merge base by its abbreviated id and
the two refs it is the merge base of (§6.3). The head
is labelled `head (working tree)` when it is the working tree (§6.3), and never then by the ref
spec's head token, which may name the commit the working tree has moved on from; a head checked out
apart is labelled by its ref, `head ref "<head>"`.

A scan of a revision checked out in a worktree (§6.4 step 2) that fails ends the run with the exit
code its error carries (§9), on its own thread or on the main one, and says that error under the
side's label, as its warnings are, followed by the commit's abbreviated id as
`git rev-parse --short` prints it:

```
base ref "HEAD~1" (1a2b3c4): Failed to resolve components: Failed to parse JSON at HEAD~1:packages/a/package.json: …
```

Every path into the worktree, which is removed before the message is read, is written as
`<ref>:<path>` from the repository root, the spelling `git show` opens, in the message and in each
cause `--log-level debug` traces; a directory on such a path may hold spaces and brackets. The id is
left out when the label holds it already, as a merge base's does, and when the ref is itself an
abbreviation of the commit, four to forty hex digits in either case, that git does not read as a
branch or tag. A failure of the base's thread rather than of its
scan (§14.1) is said the same way. An error from a scan on the main thread keeps its class and
fields for a `runDiff` caller; one from the base's thread is rebuilt from what the thread sent.

Both scans load the plugins their config lists from the working tree, and by default both read the
working tree's config (§6.4 step 3), so a scan that fails to load its config or its plugins, before
it reads a file, fails for no revision's sake, on whichever thread it ran: it is said as
`aburi scan` says it, with no side's label, as the working tree's own scan says its errors, its
paths still there. The scan tells such a failure apart by its kind, so the run loads no plugin to
judge it, and `aburi serve`, whose own thread never loads one, says it the same way.
Under `--base-config base` the base scan reads the base revision's own copy, and the run has loaded
the head's plugins before either scan began (§6.4 step 3), so a base scan failure is the revision's
whatever failed: a plugin only its config lists, as much as a file of its tree.

A file lost on **both** sides therefore produces each scan's account of it and then the diff's:
each scan saying what it failed to read, and the diff saying the comparison never happened. That
is not duplication — neither scan is in a position to know the other lost the same file — and
how many lines it comes to depends on the reason. A refusal costs two per scan (the withdrawal
and the skip summary), an over-size file one.

A file whose parse reported *recoverable* errors reached the IR rather than `stats.skippedFiles`,
so nothing about it becomes `unknown` — yet those errors may have cost it a declaration, or a guard
inside one, on both sides alike. `diff.json` names each such file that is not known to be the same
in both revisions in `partlyRead[]`, `diff.md` under `## 🧩 Partly read`
([`diff-algorithm.md`](./diff-algorithm.md) §6.5), and stderr says how many there are, with a capped
list of paths. A file both sides read from the same text is in none of the three: it cannot hold a
change, and each scan's own line still names it. The two documents record what the entries are made
of, so `--base` / `--head` says the same as ref mode does.

A document that predates `stats.partlyReadFiles` cannot say which files it read in part, so
`partlyRead[]` is empty, and when the other document names any, stderr says which:

```
⚠ base IR has no stats.partlyReadFiles, so this diff cannot tell which of the 2 file(s) the head IR read with parse errors have changed, and partlyRead[] names none: src/panel.tsx, src/table.tsx. Re-run `aburi scan` on the base revision to record the list.
```

`--base` / `--head` is not silent about faults either. `stats.skippedFiles[].reason` persists
`extraction-failed`, so file mode can see that a file was withdrawn when a document was written even
though it never watched it happen; it names those paths per side. It does **not** gate on them:
the fault already had its exit code in the run that hit it, and failing here would red a job for
someone else's incident, on documents the caller pinned deliberately. `DiffReport.faultedScans`
is `null` in this mode rather than empty, because "ran no scan" is not the same answer as "ran
two clean scans".

`stats.effectClassifyFailures` ([`ir-schema.md`](./ir-schema.md) §2) is read the same way and does
not gate either: an effect plugin that threw, or answered no object, classifying a call had that
answer read as its `null`, so the call can sit in `calls[]` where a working plugin would have put an
effect, and the diff can show the effect as added or removed when no source moved. File mode names
each such call per side — plugin, target, Symbol and line, capped as the withdrawn paths are — and
says an effect can be missing. Ref mode says nothing more than the scans' own incidents (§5.6), which
name the same calls as they happen.

File mode also compares the `generator.plugins[]` the two documents record, by plugin name, and
when they differ says so on one stderr line: each plugin only one side loaded,
with its version and type, and each that both loaded under another type, version or grammar
revision, ordered by name. The same source scanned with another plugin set is another IR — an
effect plugin that only the base loaded leaves its `db.write` effects on the base side alone, and
every Symbol that carried one reads as `changed` — so without the line a reviewer has no way to
tell that wave from an edit. When a plugin records a grammar revision on each side and the two
differ, the line adds that every Symbol parsed by that plugin can be listed under Other code changes
for the other grammar alone, naming each such plugin once, since the syntax fingerprint is computed over
the grammar's tree ([`fingerprint.md`](./fingerprint.md) §5.6). A plugin recorded as a language on
one side only is named among the differences but not in that sentence. It is a warning, not a
gate, and `diff.json` holds nothing of it. Ref mode says it only under `--base-config`, when the two
configs list different plugins: both scans load their plugins from the working tree (§6.4 step 3),
so only the lists can differ, and the line ends `List the same plugins in both configs, or diff
without --base-config, which scans both with the head's config.` in place of file mode's remedy. A `frameworkHints` entry
records its `hint-<name>` plugin at version `0.0.0` whatever its rules say, so the line names an
entry added or removed but not one whose rules were edited.

`--quiet` prints the glyph line alone, `· ?N unknown` included when there is one:
```
+5 -3 ~12 ↔2 ⤴1
```

### 6.7 Uses of `--fail-on`

Used in CI for gates such as "PRs containing changes of a specific status require approval before merge":

```bash
aburi diff main..HEAD --fail-on changed,removed
# exit 3 if even one symbol is "changed", or "removed" without duplicating a head symbol
```

`unknown` counts Symbols only — it reads `symbols[]`, not `dependencies[]`, and not `notCompared[]`. A gate written meaning "fail if this diff is incomplete" therefore catches neither the dependency side ([`diff-algorithm.md`](./diff-algorithm.md) §6.2.1) nor a file both scans skipped (§6.3), and no token exists for either. A bare token for the second would be the wrong default in any case: a workspace with a permanent over-size bundle would trip it on every pull request, which is an argument for a threshold rather than a flag. Whether the gate vocabulary should grow either family is an open decision.

#### Accepted Values

| Kind | Values |
|---|---|
| Status granularity | `added` / `removed` / `changed` / `moved` / `moved+changed` / `dropped-toggled` / `unknown` |
| Delta granularity | `api-changed` / `logic-changed` / `syntax-changed` / `shape-changed` / `confidence-changed` |
| Subtype granularity | `dropped-toggled:to-dropped` / `dropped-toggled:to-kept` / `removed:duplicate` / `logic-changed:renamed` |
| Effects | `effect-added` / `effect-removed`, of any kind, or of one: `effect-added:db.write`, `effect-removed:x-kafka:produce` |
| What a request meets | `middleware-removed` / `route-removed` / `route-changed` |
| Count threshold | `<value>:><N>` (e.g. `dropped-toggled:>10` fires when the count exceeds 10) |

Multiple values may be given, comma-separated. Every segment must be a clause: an empty one (`added,`, `added,,removed`) exits 2, as a value with no clause at all does.

`--fail-on` may also be repeated, so a script can write one clause per `--fail-on`: each occurrence adds its clauses after those of the occurrences before it, and `--fail-on changed --fail-on removed` gates exactly as `--fail-on changed,removed` does — the order included, which decides the clause a tripped gate names. Keeping only the last occurrence would leave the earlier clauses unchecked, and the run would pass on the change they were written to block. Each occurrence is read as a value of its own: an error quotes the one at fault and counts clauses within it (`--fail-on removed, --fail-on changed` exits 2 with `--fail-on value "removed," is invalid: clause 2 of 2 is empty; …`), and an empty occurrence exits 2 beside a valid one as it does alone. `runDiff`, which also takes the values as a list, refuses an empty one as it refuses an empty value, since either leaves the gate checking nothing.

#### Removed duplicates

`removed` counts the removals that duplicate no head Symbol, and `removed:duplicate` the ones whose `duplicateOf` names a head Symbol holding their body ([`diff-algorithm.md`](./diff-algorithm.md) §3.5.2). That is narrower than every removal whose body survives: a removed Symbol with an `extKind`, or one whose logic names nothing (a body that only calls something, or returns a literal), is never a duplicate, and counts under `removed` even when a head Symbol holds it byte for byte. Nor is a removal from authored code the duplicate of a copy that survives only in a test file or a generated file, which does not ship it: `roundCents` deleted from `src/money.ts` beside the copy `test/money.test.ts` keeps counts under `removed`. A removed test helper or generated Symbol still names a copy in authored code, or in a file carrying the same marks as its own. Deduplicating N identical helpers into one leaves N−1 `removed` entries whatever the author does, so a gate that counted them would fail every such refactor until it was taken out of the workflow.

`--fail-on removed,removed:duplicate` trips on every removal, as a bare `removed` did before duplicates were told apart. A threshold does not carry over that way: `removed:>N` counted every removal and now counts the ones that duplicate nothing, and no combination of clauses holds the two kinds together to one threshold. A diff written before `duplicateOf` existed carries none, and `removed` counts all of its removals.

When the clauses hold `removed`, with or without a threshold, and no `removed:duplicate`, a diff with removed duplicates in it adds a line on stderr, whether the gate trips or not: a count and a capped list of ids, as the line for a file both scans skipped (§6.6) has.

```
⚠ --fail-on removed did not count 2 removal(s) of a duplicate whose body a head Symbol holds (removed:duplicate counts them): ts:src/a.test.ts#makeEmptyIR, ts:src/b.test.ts#blankIR.
```

A workflow that kept `--fail-on removed` across the release that narrowed it would otherwise pass a pull request it used to fail, with nothing in its log to say why.

#### Logic changes a rename accounts for

`logic-changed` counts the changes whose logic moved and whose `delta.logicRenames` is empty or absent, and `logic-changed:renamed` the ones a rename alone accounts for: a renamed field, a Symbol the diff paired under another name, or a renamed parameter, read where the body reads the name, and nothing else of the rules, effects and middleware changed ([`diff-algorithm.md`](./diff-algorithm.md) §5.8). Renaming a field otherwise trips `logic-changed` once for every method that reads it, though none of them does anything new, and the report files those changes apart for the same reason ([`markdown-projection.md`](./markdown-projection.md) §6.2). `syntax-changed` and `changed` still count them: the code was edited.

`--fail-on logic-changed,logic-changed:renamed` trips on every logic change, as a bare `logic-changed` did before renames were told apart, and a threshold narrows as `removed:>N` did (Removed duplicates, above). A diff written before `logicRenames` existed carries none, and `logic-changed` counts all of its logic changes.

When the clauses hold `logic-changed`, with or without a threshold, and no `logic-changed:renamed`, a diff with such changes in it adds a line on stderr, whether the gate trips or not, as `removed` does for duplicates:

```
⚠ --fail-on logic-changed did not count 2 logic change(s) a rename alone accounts for (logic-changed:renamed counts them): ts:src/shelter.ts#Shelter.adopt, ts:src/shelter.ts#Shelter.release.
```

#### Effects gained and lost

`effect-added` counts the Symbols that make an effect they did not: every added Symbol with an effect, and every pair whose head holds one its base lacks, by id and by what its target asks of its client. `effect-removed` counts the reverse. With an id after the token only the effects of that id are read, so `--fail-on effect-added:db.write` asks of a pull request the one question a reviewer of a migration has: does anything write to the database that did not before.

- A call made once more counts, since one more write is one more write. An effect a side only inherits (`propagated: true`) counts as there or not there, because no document says how many calls lie behind it. So a write moved into a helper its function calls is neither gained nor lost by that function, and the helper gains it.
- An inherited effect counts for each Symbol that inherits it: the `observed` number is how many Symbols come to the effect, not how many calls make it, and a threshold is written with that in mind.
- The client a target starts with is a name the code gives it, and tells no two effects apart: `prisma.order.create` renamed to `db.order.create`, or made on the `tx` of a `prisma.$transaction(…)`, is the write it was. The last two names of the target are compared, `order.create`, so a write to another model is another effect. Where a target is its client and the operation alone (`db.insert`, `users.save`) the client can be all that says what is written, and it is compared too, unless the Symbol opens a transaction on it: `tx.insert` inside `db.transaction(…)` is `db.insert`
- A line number does not tell two effects apart, nor does a pair renames alone account for (Logic changes a rename accounts for, above) gain or lose any: its targets are spelled with the new names.
- A removed duplicate of a head Symbol loses none, the body it held being there still, and an `unknown` neither gains nor loses.
- The id is one of the core's, as `aburi vocab effects` lists them, or has the form a plugin's takes (`x-<vendor>:<name>`). Any other is refused, exit 2: `effect-added:db.wirte` would count nothing and pass every diff. A plugin's id no plugin of this workspace declares is not refused, since the gate may be written for several workspaces.

#### Middleware removed

`middleware-removed` counts the changes that take something from ahead of a route: a guard deleted from `app.delete("/users/:id", requireUser, drop)` leaves the endpoint open, and is otherwise one logic change among the others. It reads `middleware[]` ([`ir-schema.md`](./ir-schema.md) §5.8), and counts

- a pair whose base ran an entry ahead of a route its head still serves, and whose head does not. Where a Symbol registers several routes, each route is read apart, so a guard moved from one route of a chain to another is lost by the first; a route the head no longer registers took its middleware with it and lost none. A SvelteKit page's form actions are read apart the same way, though none is a route. An entry edited in what it calls it with, `allow("admin")` to `allow("user")`, is lost and another gained: what it lets through is what the edit decides
- a removed route whose endpoint another Symbol of the head serves, for each name that Symbol does not run ahead of it. The two are matched as `route-removed` matches them (Routes removed and changed, below)
- a registration that ran ahead of the routes of others and no longer does — `app.use(requireUser)`, a mount, a Koa app's or router's `use`, a Fastify hook that runs before the handler or a plugin that adds one, an entry of an Astro `sequence(…)`, a FastAPI router's `dependencies`, a Flask `before_request`, an entry of Django's `MIDDLEWARE`, a gin engine's or group's `Use`, an axum router's `layer`, a file a router reads as middleware — whether its Symbol is gone or was edited. One that wrote its function in place has no name, and reads `no longer registered`. A plugin of a package Fastify registers (`app.register(rateLimit, { max: 100 })`) may add a hook no scan reads, so it counts, and so do other options for it; one of the workspace counts where it adds a hook, or registers a plugin that does, and serves no route of its own. A function registered by reference (`path("secret/", login_required(views.secret))`, `add_api_route`) holds the route, and the guard its registration names runs ahead of it there

Both sides are read per route, from what runs ahead of it: what its own registration names, and each registration whose app, router or plugin it is mounted under and whose path covers its own. So

- a guard that ran for every route of a router, moved to each of them or to the mount above them, is lost by none, and one moved to some of them is lost by the rest
- a guard is still there where the same one is registered elsewhere for the same route, and not where the one elsewhere is another router's, or another path's (`app.use("/admin", requireUser)` narrowed from `app.use(requireUser)`)
- a path the source does not spell, and a mount the scan did not read, leave open which routes a registration runs for. The base's is then taken to run for the routes of its framework in its Component, so that its loss is told, and the head's for none, unless the change added it. A gate that is not sure names the guard

A pair whose middleware was only reordered, or only added to, is not counted, and neither is one whose names renames alone account for: a guard the diff paired under another name is one guard. A guard written in place and then given a name is counted, since nothing says the named function is the one that stood there. A tRPC router whose procedures its scan could not place counts an entry its head lacks, since it cannot say that the procedure is gone too. Under `non-test` an entry is read by its base Symbol's mark, and what test code registers guards nothing outside the tests, so a guard whose code moved into a test file is lost. What guards a route in another way is no entry of `middleware[]`: a NestJS guard is a decorator, which `api-changed` counts, and a check written in the handler's body is a rule, which `logic-changed` does.

#### Routes removed and changed

`route-removed` counts the endpoints the base served and nothing in the head does: each is one, however many Symbols served it, and a Symbol that lost three counts as three. It compares the two documents' `routes` rather than the diff's entries, because a mount's new path (`app.use("/v1", users)` to `/v2`) takes the endpoint of every handler under it away and changes none of those handlers. So a handler that moved to another file, or was replaced by another at the same endpoint, removes nothing; a parameter's name is not part of the endpoint; and a head route of any method keeps every method of its path.

- What test code alone serves in the head keeps no endpoint of the application.
- A route a scan could not place (`*/users`, `unplacedRoutes`; [`ir-schema.md`](./ir-schema.md) §5.12) matches any endpoint its end does, so a prefix one side reads and the other does not is no removal. Two routers mounted out of sight can write one path, and one of them gone is a removal all the same: they are told apart by how many Symbols serve the path. A route the head has anew accounts for one path the base served at most, and one whose end is all that is known, `*/`, only for its own pair's.
- The routes of a file the head's scan skipped, or of a handler the head serves somewhere its scan could not say, are not counted.
- A framework whose plugin records no `routes` ([`ir-schema.md`](./ir-schema.md) §5.12) is not read by either route clause. Where one of them runs over a document that classifies Symbols as a framework's routes and records an endpoint for none of them, stderr says so, once for each side and kind, since a gate that cannot trip otherwise reads as one that passed:

```
⚠ --fail-on counts routes by the endpoints a scan records, and the base IR records none for its 12 framework:acme:route Symbol(s): one the head no longer serves is not counted.
```

`route-changed` counts the Symbols that stopped serving one endpoint and serve another, whichever way it came about: an edited path, a renamed file under a router that reads paths, a mount above them. A Symbol that only gained an endpoint, or only lost one, moved nowhere; the second is `route-removed`'s where nothing else serves it. `api-changed` counts only the ones whose own entry says it, a file that moved ([`diff-algorithm.md`](./diff-algorithm.md) §4), so a gate on what clients call writes `route-removed` or `route-changed`.

#### Test code

`--fail-on-scope non-test` makes every clause count only the changes whose Symbol is not test code: neither in a file the config's `testFiles` names (`inTestFile`, [`config.md`](./config.md) §4.1), the base's config where a ref diff is held to it (§6.7.1), nor marked by its language (`testCode`, a Rust `#[test]` function in a source file; [`ir-schema.md`](./ir-schema.md) §5.7). For a pair it is the head Symbol's marks, as the report places the entry by the head's file: a helper moved out of a test file into the code under test counts, one moved the other way does not. `middleware-removed` reads the base Symbol's marks instead, since what it counts is what the base had. A fixture deleted, renamed or rewritten then trips no gate, while the same change to the code it tests does. The default, `all`, counts every change, as the gate always has.

Neither scope reads `inGeneratedFile` ([`ir-schema.md`](./ir-schema.md) §5.9). A change of a generated file counts as any other change does, under `non-test` too unless the file is also test code: a method a regenerated client lost is an API its callers lost, whoever wrote it, so a `--fail-on removed` gate trips on it while the report counts it on one line ([`markdown-projection.md`](./markdown-projection.md) §6.2). A generated test file is test code to the gate, and `non-test` leaves it out, though the report lists it with the generated files rather than the test code.

The scope narrows the clauses rather than adding one, so `--fail-on removed --fail-on-scope non-test` reads as it is meant: fail on a removal outside the tests. Given with no clause, neither `--fail-on`'s nor a config's, it has nothing to narrow and the diff exits as it would without it. `route-removed` leaves out an endpoint only test code served. The tripped line says it counted that way, and names only the Symbols it counted:

```
--fail-on removed tripped (observed: 1 removed outside test code)
  ts:src/billing/legacy.ts#refundInvoice
```

#### Exported Symbols

`--fail-on-scope exported` makes every clause count only the changes whose Symbol code outside its module can reach by name: one whose `visibility` is `public` ([`ir-schema.md`](./ir-schema.md) §5.3) and every Symbol it is a member of too, the class or object whose qualified name its own extends at a `.` or `::` ([`ir-schema.md`](./ir-schema.md) §3.2). So the removal of an unexported helper, of a member of an unexported class, of a `private` or `protected` member and of a `<module>` trips no gate, while the removal of an exported function, or of a public method of an exported class, does. A removed Symbol is read in the base, an added one in the head, and an `unknown` one in the document that is not `absentFrom`. A pair counts when either side exports its Symbol, since un-exporting a function changes what other modules reach as much as exporting one does; whether a pair is test code is still its head's to say. A CommonJS module's functions and classes are counted where it assigns them to a member of `exports` or to `module.exports` ([`lang-plugin.md`](./lang-plugin.md) LP7j); a declaration it publishes by name, `module.exports = { refund }`, carries no export the scan reads (LP7l there) and is not. A function assigned to a member of a name the file declares no Symbol for, `window.track = …`, is counted, since code outside the module reaches it by that name.

`middleware-removed`, `route-removed` and `route-changed` count the same under `exported` as without it. A request reaches a handler by its path, whether its module exports it or not — `app.get("/users", …)` has no name to export — so a scope that left those out would leave the clauses counting almost nothing, and the gate would pass.

The value is `all`, or a comma-separated list of `non-test` and `exported`, which narrow together: `--fail-on removed --fail-on-scope non-test,exported` fails on the removal of what another module could call, outside the tests. A repeated name counts once; `all` beside another name, an empty name and any other name are refused. The tripped line says which way it counted:

```
--fail-on removed tripped (observed: 1 removed among exported Symbols outside test code)
  ts:src/billing/index.ts#refundInvoice
```

The line naming the removed duplicates a `removed` clause did not count (Removed duplicates, above) reads the same scope, so a duplicate that is test code is not named under `non-test`, where no clause would have counted it.

#### Uses of Direction-Specific fail-on

`--fail-on dropped-toggled:to-kept` detects "symbols previously treated as dropped became kept". Useful for deliberate review of drop-rule relaxation.
The inverse, `dropped-toggled:to-dropped`, detects "symbols that were kept became dropped" (e.g. checking the blast radius of a DTO consolidation).

#### Uses of Count Thresholds

In cases where a drop-rule change legitimately fires `dropped-toggled` in bulk (e.g. changing all DTOs), a plain `--fail-on dropped-toggled` misfires. A threshold such as `--fail-on dropped-toggled:>50` — "block only when there are more than 50" — is the practical choice.

#### Evaluation Rules

- Status granularity (`changed`, etc.): fires if even one Symbol has the given status; `removed` leaves out a removed duplicate of a head Symbol, which `removed:duplicate` counts
- Every clause but the route ones counts `symbols[]` entries, and `api-changed` the names of `components.changed[]` and the modules of `moduleDirectives[]` beside them, never the `summary` counters, so the count and what the line names are one list. `route-removed` counts endpoints and `route-changed` the Symbols that moved between them, both read from the two documents
- Delta granularity (`api-changed`, etc.): fires if even one Symbol has status `changed` or `moved+changed` with the corresponding `delta.<axis>Changed: true`. `api-changed` counts `delta.routesChanged` as well, once for a Symbol with both: a handler that moved to another path answers its old callers no more than one whose signature changed does, and the report lists the two together ([`markdown-projection.md`](./markdown-projection.md) §6.2). It counts the names the entry points of a Component export as well, each entry of `delta.publicNames` that changed what importers can write ([`diff-algorithm.md`](./diff-algorithm.md) §6.1.1): a re-export removed from a package's entry point breaks its users and changes no Symbol. Every scope keeps those, `exported` and `non-test` too, since they are no test code and are what the package exports. And it counts each module whose directives changed ([`diff-algorithm.md`](./diff-algorithm.md) §6.6), once however many it lost and gained: a page that loses `"use client"` renders on the server with every Symbol as it was. Every scope keeps those but `non-test`, which leaves out a module whose Symbols are test code. A diff written before `delta.confidenceChanged` or `delta.shapeChanged` existed carries no key, and `confidence-changed` or `shape-changed` counts nothing in it. `logic-changed` leaves out a logic change renames alone account for, which `logic-changed:renamed` counts
- `shape-changed` counts the data models whose members changed — dropped interfaces, type aliases and classes of fields, and a kept namespace or class an interface is merged into ([`diff-algorithm.md`](./diff-algorithm.md) §5.7). They count under `changed` and `moved+changed` as well, so a gate on `changed` trips on a field made optional; one meant for code alone writes `api-changed,logic-changed`

Examples:

```bash
aburi diff main..HEAD --fail-on api-changed
# exit 3 if even one symbol has delta.apiChanged or delta.routesChanged: true, or a module gained or lost a directive
# changed symbols where only logic changed, and moved (status only), have no effect

aburi diff main..HEAD --fail-on api-changed,removed,dropped-toggled
# fires on API change OR a removal that duplicates nothing OR drop-rule fluctuation
```

This allows fine-grained CI gates, making operational policies such as "only API changes require approval, logic changes are warnings" possible today.

A tripped clause names the Symbols it counted on stderr, under its line and indented, by the id its entry carries (the head's, or the base's for a removal and for an `unknown` whose file the head never analysed), ten at most and then how many more:

```
--fail-on removed tripped (observed: 2 removed)
  ts:src/billing/legacy.ts#refundInvoice
  ts:src/billing/legacy.ts#voidInvoice
```

The names an entry point exports come before the Symbols, each with its Component, what became of it (`lost`, `gained` or `led elsewhere`) and the module that exports it, which for a lost one is the base's:

```
--fail-on api-changed tripped (observed: 2 api-changed)
  billing export load lost (packages/billing/src/index.ts)
  ts:packages/billing/src/db.ts#save
```

The modules whose directives changed come between the two, each with what it lost and gained: `app/page.tsx lost "use client"`.

Where the id does not say what was counted, the line does, three of a Symbol's at most: the effects gained or lost, the middleware lost, or where a route went. `route-removed` names the endpoints, each with the Symbols that served it:

```
--fail-on effect-added:db.write tripped (observed: 1 effect-added:db.write)
  ts:src/orders.ts#closeOrder (db.write prisma.order.delete)
--fail-on middleware-removed tripped (observed: 1 middleware-removed)
  ts:src/app.ts#app__delete__$users$Zid__d0 (requireUser)
--fail-on route-removed tripped (observed: 1 route-removed)
  HTTP GET /v1/users (ts:src/users.ts#users__get__$__d0)
--fail-on route-changed tripped (observed: 1 route-changed)
  ts:src/users.ts#users__get__$__d0 (HTTP GET /v1/users → HTTP GET /v2/users)
```

A red check that said only `removed tripped` sent its reader to the report to find which removal, and on a pull request whose removals were expected left nothing to say why the gate fired but a comment. The first line keeps its form, so a script reading it reads it as before.

A Symbol whose extraction confidence moved is `changed` even when no fingerprint did ([`diff-algorithm.md`](./diff-algorithm.md) §4), so `--fail-on changed` fires on it. A plugin can decide confidence from a file-level signal (the Express plugin reads whether the file imports `express`), so one edit can move every Symbol in a file at once. A gate that should not fire on that writes the axes it cares about (`--fail-on api-changed,logic-changed`, which a confidence-only change does not trip) and, where a mass shift should still be noticed, a threshold on the confidence axis (`confidence-changed:>20`).

### 6.7.1 The gate a config writes

`diff.failOn` and `diff.failOnScope` ([`config.md`](./config.md) §9.1) are the gate of a run whose command line gives none, so that a workspace's pull requests, its other pipelines and a contributor's own terminal are held to one gate without each writing it. A `--fail-on` takes the place of the whole list and a `--fail-on-scope` of the scope, as every flag does its config value ([`config.md`](./config.md) §11). An entry is a value `--fail-on` takes, commas included, and one it would refuse is a config fault, exit 2, before any ref is resolved or an earlier report removed, naming the entry (`Config at aburi.json: /diff/failOn/1 "bogus" is invalid: unknown token "bogus"`) — under a `--fail-on` too, since a gate that cannot be read is a mistake whether or not this run reads it. `aburi doctor` fails its `config` check over the same entry (§8a).

**A ref diff is held to the gate its base revision writes.** The gate judges a change, and a change that edits `aburi.json` would otherwise choose the gate it is judged by: a pull request that drops a route could drop `route-removed` beside it, and pass. So the config is looked up in the base's commit, by the names and directories discovery takes or at the path `--config` names, and

- where the base sets `diff.failOn`, those clauses and the scope beside them apply, whatever the head writes. Where the head writes them otherwise, stderr says which gate held
- where the base sets none, or holds no config, the head's apply: a pull request that introduces a gate is held to it
- beside `--fail-on`, the scope is the base's or none, since a scope the head adds would narrow a gate the pipeline wrote
- which files are tests is the base's `testFiles` to say wherever the base's gate, or a scope of the command line, narrows by them: a pull request that named `src/**` test code would otherwise empty a `non-test` gate. The report still lists the changes by the head's
- a base config that cannot be read, or whose gate is refused, or that the base holds as a symbolic link, leaves the head's gate, with a warning: refusing the run would keep every branch from repairing it
- a config outside the repository, as `--config ../shared/aburi.json` names, is the same for every revision, and so is one discovery comes to above the repository. A base that holds no config takes its gate from the one above, so that adding an `aburi.json` that writes none does not lift it

What the scans read is not decided this way: they read the head's config, or what `--base-config` says (§6.4 step 3), and a gate counts only what the scans hold. A change that edits `ignore`, `frameworks` or another key that shapes them is therefore warned about, naming the keys, unless the base was scanned by a config of its own: under `--base-config base` what the head's leaves out reads as removed. An edited `diff.nameSignatureThreshold` is warned about too, since a removal paired with an addition is none. A diff of two IR files compares no revisions, and is held to the working tree's gate.

A line that names a clause of a config says where it is written, in place of the flag:

```
diff.failOn route-removed (main:aburi.json) tripped (observed: 1 route-removed)
```

and the warnings over an edited gate, over an edit to what the scans read or how Symbols are paired, and over a base config that could not be read:

```
⚠ This diff is held to the diff.failOn and testFiles of main:aburi.json; aburi.json writes them otherwise, which applies once a base holds it.
⚠ aburi.json writes frameworks and ignore otherwise than main:aburi.json, and both revisions are scanned as aburi.json says: the gate cannot count what that leaves out, as it does under --base-config base.
⚠ aburi.json writes diff.nameSignatureThreshold otherwise than main:aburi.json, and this diff pairs Symbols as aburi.json says: the gate counts no removal of a Symbol paired with another.
⚠ The config of the base revision could not be read (main holds aburi.json as a symbolic link, which it does not follow), so this diff is gated by the one aburi.json writes.
```

This is no defence against a change that edits the workflow running the diff; that is the code host's to guard.

### 6.8 `--filter`

`--filter <statuses>` narrows what `diff.md` lists to the Symbol changes of the statuses named,
and narrows nothing else:

- **`diff.md`** lists those changes alone, in every section that lists Symbol changes, as
  [`markdown-projection.md`](./markdown-projection.md) §6.5 sets out. Its Summary line counts
  every change still, and a note under it says how many changes the filter left out. The Slice
  View keeps a Slice that holds a change the filter keeps and draws it whole. Component changes,
  Dependency changes, Not compared and Partly read are not Symbol changes and are listed in full:
  the last two are what say the comparison was incomplete, which no filter should hide. The one exception is an
  edge from test code, which goes with its caller into Test code: it leaves the report with a
  caller the filter leaves out, and the note counts it.
- **`diff.json`** holds every change, as it does under `--max-bytes`: it is the document to query
  in full, and a consumer that wants a subset filters `symbols[]` by `status`.
- **The glyph line** on stdout counts every change, as the Summary line does.
- **`--fail-on`** counts every change, whatever the filter. A display option must not decide
  whether a gate trips: `--filter added --fail-on removed` still exits `3` on a removal. Since the
  report would then not list what tripped it, a clause that trips on a change the filter leaves
  out is warned about on stderr, ahead of the clause's own lines, with how many of its changes
  `diff.md` leaves out, by status:
  `⚠ --filter leaves out of diff.md every change that tripped --fail-on removed (1 removed).`
  A clause on a delta axis counts `changed` and `moved+changed` alike, so one can trip on changes
  the report lists and on changes it does not:
  `⚠ --filter leaves out of diff.md 1 of the 3 changes that tripped --fail-on api-changed (1 moved+changed).`
  The clause weighed is the one whose lines follow (§6.7). A clause that does not trip leaves
  nothing for the report to miss and draws no warning, and neither does a run that writes no
  `diff.md`.
- **`--max-bytes`** caps the filtered report, note included, and `diff.full.md` is the filtered
  report without the cap.

The value is one or more statuses separated by commas, in any order, a status written twice
counting once. An empty value, an empty segment (`added,`) or a word that is no status exits `2`
before either IR is read, naming the statuses there are. `--filter` takes one value (§3); under
`--format json`, which writes no `diff.md`, it is warned about as having nothing to narrow.

`removed:duplicate` and the direction tokens of `dropped-toggled` are `--fail-on`'s and not
statuses: the filter selects whole sections' worth of entries, and a removed duplicate is listed
with the other removals ([`markdown-projection.md`](./markdown-projection.md) §6.2). A value that
is a `--fail-on` clause on a status, such as `removed:duplicate` or `added:>3`, is refused naming
the status whose changes it counts among.

### 6.9 `--source-url`

`--source-url <template>` makes every `file:line` that `diff.md` writes a link
([`markdown-projection.md`](./markdown-projection.md) §6.6). The template is a URL holding
placeholders, each filled in for the location it links:

| Placeholder | Filled in with |
|---|---|
| `{commit}` | The commit of the side the location is read in, as §6.4.1 resolved the ref: the base's for a removed Symbol and the other locations the report marks as the base's, the head's for the rest. A head read from the working tree (§6.3) is the commit checked out, so a line its uncommitted changes moved is linked where the commit has it |
| `{path}` | The file's path, as the IR holds it, each segment percent-encoded: a `?` in a file name would otherwise start the URL's query, and a `%` an escape. The path is relative to the workspace root, which in a git repository is its top level (§6.4 step 4), so it is the path a repository host serves the file under |
| `{line}` | The line, from 1 |

```bash
aburi diff main..HEAD --source-url 'https://github.com/acme/shop/blob/{commit}/{path}#L{line}'
```

A template is refused (exit 2, nothing read or written) when it names a placeholder outside the
three, or holds a brace that opens or closes none (`#L{line`, `{{path}}`), either of which every
link would carry as written, or when it does not name `{path}`, which would link every location
to one page. Two IR files compared with `--base` and `--head` name no
commit, so a template that names `{commit}` is refused beside them, and one that writes the
revision itself is not. The GitHub Action passes one for the repository it runs on
([`github-action.md`](./github-action.md) §5.3).

### 6.10 `--annotations`

`--annotations` writes `<output-dir>/annotations.json` beside the report: the entries of
`diff.md` a reviewer is best told at the line they are about, each placed at its Symbol's source,
for a code host to show in its diff view. The selection and the fields are
[`markdown-projection.md`](./markdown-projection.md) §6.7's, the schema is
[`aburi.annotations.v1.json`](https://github.com/aburi-dev/Aburi/blob/main/schema/aburi.annotations.v1.json),
and the GitHub Action posts it as a check run or a review ([`github-action.md`](./github-action.md)
§6).

The document is the report's, not a second analysis: each entry's lines are the ones its
`diff.md` entry writes, its summary is in the words `diff.md` notes a changed callee with, and the
callers and entry points come from the head's call graph as the report's do. It is written under every `--format`, since `diff.md` is not what it reads, and
is not narrowed by `--filter` nor capped by `--max-bytes`: like `diff.json`, it holds every entry,
and a host that shows fewer decides which. `output.emoji` applies to the section headings it
repeats, and `--compact` and `output.compact` to its layout, as to `diff.json`'s.

With refs, `base.commit` and `head.commit` name the commits the two sides were read from (§6.4.1):
a line number means something only in the file it was read in, and a host placing an annotation on
a commit other than the head (a pull request's head, where the report read its merge) has to know
whether that commit holds the same file. A head read from the working tree is the commit checked
out, so an uncommitted edit can put a Symbol's lines somewhere that commit does not have them.
Two IR files compared with `--base` and `--head` name no commit.

## 7. `aburi explain`

Shows details of a single Symbol, of a file's Symbols, or of the Symbols a pattern matches.

### 7.1 Signature

```
aburi explain <id-or-pattern> [--output <path>] [--ir <path>] [--no-rescan] [--debug-resolution]
              [--concurrency <n>] [--no-cache] [--max-bytes <n>] [--config <path>]
```

### 7.2 Arguments

`<id-or-pattern>` is one of:
- **Full Symbol id** — the string contains `#` and matches the `<language>:<path>#<qname>` form → direct lookup
- **File path** — the string, resolved against the working directory, is a file the IR has Symbols of or names in `stats.skippedFiles` (§7.6) → show all Symbols in that file. It needs no `/`: at the workspace root, `root.ts` names the file there. A string that contains `/` is a path as well when it exists on disk, so a file with no Symbols is a miss (§7.6) rather than a name to match. Without a `/` such a string is matched as a name, since a file called `create` says nothing of a Symbol of that name. A `#` in it does not disqualify it: the id form above is checked first and only claims the argument when it *is* one, and a file whose name holds an id separator is recorded in `stats.skippedFiles` precisely because no Symbol in it could be named
- **Glob** — anything not matching the above that holds `*` or `?` → every Symbol whose whole qualified name the glob spells (§7.2.2)
- **Name** — anything else → the Symbols whose qualified name (`Symbol.name`) is exactly that, or, when there are none, those whose name holds it (§7.2.1)

A file path whose workspace-relative path holds a **backslash**, or whose first segment reads as
a **drive** (`d:data/x.ts`, `./a:notes.ts`), is answered without consulting the document at all,
with exit 3: no IR can name it (§5.8), so neither the skip list nor the file existing on disk
says anything about it, and `No matches` would be a claim about the workspace when the absence is
the format's. The line on stderr says which of the two it is, naming the segment to rename as the
argument spells it. The same answer whether the run scanned or read an IR off disk, because it is
decided from the argument.

The path tested is the workspace-relative one, not the argument: run from `src/`, `./a:notes.ts`
is `src/a:notes.ts`, which a Document can name and which is looked up as any other file, while
`../a:notes.ts` is the drive case. An argument without a `/` gets this answer too when it names a
file on disk — `aburi explain a:notes.ts` beside that file — and otherwise keeps the rule above:
`A::create`, a static member's qualified name, opens the way a drive does and names no file, so it
is matched as a name. On Windows an argument on another drive is outside the workspace rather
than a name, and is looked up as any other path.

#### 7.2.1 Exact Definition of Name Matching

- **case-sensitive** (`getUser` and `getuser` are distinct)
- matched on `Symbol.name`, the qualified name, only
- **the whole name first**: a Symbol whose qualified name equals the argument is the match, whatever other names hold it, since `create` beside `createOrder` could otherwise be reached by its full id alone. Several with that name (one per file, say) are the candidates, and they alone
- **substring match** when no Symbol has that name (`Service.create` hits `InvoiceService.createInvoice`)
- If multiple candidates match, exit 2 + candidate list on stdout (§7.5)

#### 7.2.2 Globs

- `*` stands for any run of characters, none included, and `?` for exactly one character (a code
  point, so `?` covers one character outside the Basic Multilingual Plane too). Every other
  character stands for itself, case-sensitively: there are no character classes, braces or
  escapes, since a qualified name holds none of `*` and `?` to escape
- Matched against the **whole** qualified name, anchored at both ends: `*Service.create*` hits
  `InvoiceService.createInvoice` and `OrderService.create`, not `OrderServiceFactory.create`;
  `*.create` hits `OrderService.create`, not `UserRepo.createdAt`
- Every Symbol it matches is printed, in the document's order (by id), each as a single match
  would be, separated by a `---` line, at exit 0. A glob is asked for every match, so several are an
  answer, not an ambiguity to resolve. `*` alone matches every Symbol, so the answer is as long as
  the workspace is wide unless `--max-bytes` (§7.3) caps it, as the MCP server's `explain` does by
  default ([`mcp-server.md`](./mcp-server.md))
- None is the diffuse miss of §7.6, exit 1
- Only the qualified name is matched. An argument that is a full id or a path is read as one first
  (§7.2), so a `*` there globs nothing

### 7.3 Options

| Option | Meaning |
|---|---|
| `--output <path>` | Write to a file (default: stdout). The directories the path names are created, as `--output-dir` creates its own; a path that cannot hold a file — it names a directory, or a file stands on its parent path — is exit 2 |
| `--ir <path>` | Use an existing IR file. Resolved against the working directory, as every path-bearing flag is. Without it the command looks for `<output-dir>/aburi.ir.json` — `config.output.dir` when the config names one, otherwise `.aburi` — starting at the working directory and walking up to the workspace root, taking the nearest — `aburi scan` writes under the directory it was run from, and a scan covers the whole workspace wherever it was started, so either place holds an answer about the same tree. One found above the working directory is named on stderr, `⚠ Answering from <path>; there is no IR under <working directory>.`, since the answer may come from a scan run elsewhere. Nothing found triggers a scan, or exits 2 under `--no-rescan` |
| `--no-rescan` | Exit `2` when the lookup above finds no IR, instead of scanning. Staleness is not examined: an IR that is found is read whatever its age. An `aburi scan --format md`, or one whose config says `output.format: "md"`, removes the IR an earlier run left in its output directory (§5.3), so a scan that wrote only pages leaves none to be read in its place. Where the config says so, the message names it, since running `aburi scan` again would not help: `` … and --no-rescan was set. The config's output.format "md" keeps `aburi scan` from writing one: run `aburi scan --format both`, or pass --ir <path>. `` |
| `--concurrency <n>` | How many parser workers the scan of §7.4 step 1 extracts its files on (§14.2), with `aburi scan`'s default. No effect when an IR is read, though anything but a positive integer is exit 2 there too |
| `--no-cache` | The scan of §7.4 step 1 neither reads nor writes the extraction cache in the output directory the lookup above names (§14.3). No effect when an IR is read |
| `--max-bytes <n>` | Cap the Markdown of a file's or a glob's Symbols at `n` UTF-8 bytes. Their pages are kept in the document's order while they fit, under a first line saying how many are shown and how to see the rest: `> ⚠ **The first 2 of 40 Symbols that match "*Service*" are shown**, to keep this answer within 4096 bytes: narrow the pattern, or raise --max-bytes.`, or for a file `… Symbols in "src/big.ts" are shown**, … explain the others by id, or raise --max-bytes.`. The first page is kept whatever its size: where it and the line above it do not fit together, the line says `and it alone is over <n> bytes` of a page that is over the cap by itself, and `and with this note it is over <n> bytes` of one that is not. An answer within the cap, and a single Symbol's however large, are printed as they are. Anything but a positive integer is exit 2 |
| `--config <path>` | The config file the rescan reads, and where `config.output.dir` comes from for the lookup above (§13) |
| `--debug-resolution` | Append a `## Call resolution` table: one row per call site with the resolved callee, or the [`call-resolution.md`](./call-resolution.md) §8.1 bucket that explains the `null`, plus the competing candidates for `ambiguous`. Those buckets are per-run diagnostics that the IR deliberately does not persist, so the flag **always rescans** and is rejected (exit 2) alongside `--no-rescan` or `--ir`. It is a reporting flag, not a tuning knob — no IR or diff content changes |

### 7.4 Behavior

1. Read the IR (invoke `aburi scan` internally if missing). That scan writes the IR alone and removes nothing an earlier `aburi scan` wrote beside it (§5.3)
2. Resolve the argument:
   - Full id → direct lookup
   - File → all Symbols in that file
   - Glob → every Symbol whose qualified name it spells (§7.2.2)
   - Pattern → the Symbols of exactly that name, or, when there are none, those whose name holds it (§7.2.1)
3. Generate the Markdown projection ([`markdown-projection.md`](./markdown-projection.md) §7)
4. Emit to stdout (or `--output`)

When step 1 rescans, that scan's incidents (§5.6) go to stderr, unlabelled — only one scan ran.
Reading an existing IR reports nothing live: no scan happened here, and the incidents of the scan
that wrote the file were reported when it did. What the document itself records about those
incidents is a different matter, and step 2 reads it — see §7.6.

### 7.5 When Multiple Candidates Match

```
Multiple matches for "createInvoice":
  ts:apps/billing/src/InvoiceService.ts#InvoiceService.createInvoice
  ts:apps/billing/src/legacy/OldService.ts#OldService.createInvoice

Specify the full id to disambiguate.
```

A function `createInvoice` beside those two methods would be the answer rather than a third candidate (§7.2.1).

The first 50 candidates are listed, in the document's order. Past that, an `…and N more` line counts the rest, and the closing line reads `Specify the full id to disambiguate, or a longer part of the name to shorten the list.`: `--max-bytes` caps pages, and this list is not one.

exit code: 2 (ambiguous).

### 7.6 When the Document Does Not Cover the Question

`stats.skippedFiles` ([`ir-schema.md`](./ir-schema.md) §2) names every file the scan gave up on
and why. A lookup that finds nothing is an assertion of absence, and that list can contradict it:
the file that would have declared the Symbol was withdrawn, so the document does not know.

One principle decides every case. **The answer is `unknown` (exit 3) when the document positively
identifies the file the question named as one it never analysed; it stays "not found" (exit 1),
qualified, when the doubt is diffuse.**

| Arm | Names a file? | Miss becomes |
|---|---|---|
| Full id | yes — the `<path>` segment of the id | `unknown` when that path is in `stats.skippedFiles`; otherwise the diffuse answer below |
| File path | yes — the argument | `unknown` when that path is in `stats.skippedFiles`; otherwise the diffuse answer below |
| Glob, pattern | no | always the diffuse answer below |

The diffuse answer is `not found` (exit 1) with a line counting the files the document says it
never analysed, and it attaches to **every** miss the document could not tie to the file the
question named — including a miss in the two naming arms on a file that was analysed after all.

```
$ aburi explain src/route.ts --ir .aburi/aburi.ir.json
Cannot answer "src/route.ts": this IR never analysed src/route.ts (parse-failed), so it cannot say what that file declares.
EXIT=3
```

Consequences of the principle, each of which is a case that would otherwise be argued separately:

- **The file arm does not require the path to exist on disk.** A path named in
  `stats.skippedFiles` reaches the arm as well. `--ir` and `--no-rescan` exist so a CI job can
  question a pinned artifact from a tree that need not hold the same files, and demanding the
  file locally would drop exactly the motivating case into the pattern arm.
- **The check runs on a miss only, so a hit is never qualified.** A hit is the document speaking
  about a Symbol it holds. An `over-size` file is skipped by every run of a workspace, so
  caveating hits would caveat every answer that workspace ever gives — and where a hit really is
  suspect because the *scan* broke, the §7.7 gate already covers it. This also settles the id
  whose `<path>` segment and `symbols[].source.file` disagree, which a re-export or a generated
  file produces: the Symbol is right there, and is answered.
- **The id arm asks the id grammar, not the `#`.** Dispatch is a silhouette; the file segment is
  only read out of a string that satisfies the whole Symbol-id grammar
  ([`ir-schema.md`](./ir-schema.md) §3.1). A typo that happens to contain a skipped path names no
  file, and gets the pattern arm's diffuse line rather than a positive claim about coverage.
- **A document predating `stats.skippedFiles` can only ever give the diffuse answer.**
  `totalFiles > parsedFiles` with no list says how many files were lost and nothing about which,
  so it can never identify the file the question named, in any arm. `aburi diff` reports the same
  shape per side (§6.6).

The diffuse line is a count and a pointer at `stats.skippedFiles`, not a list: the question was
about one Symbol, and answering it with an inventory of the run buries it.

### 7.7 Exit Codes

| code | Meaning |
|---|---|
| 0 | Success |
| 1 | The requested symbol was not found |
| 2 | Multiple candidates; disambiguation required, an `--output` that cannot hold a file, or an option that takes one value given twice or a path given empty (§3) |
| 3 | The answer would not be safe: the scan this command ran did not exit clean (§5.6), the document names the file the question asked about as one it never analysed (§7.6), or that file is one no IR can name (§7.2) |

Exit `3` outranks the other three, and the two routes to it are the same statement about
different evidence. When the scan broke, every answer is suspect: a `single` hit may have had a
competing candidate in the withdrawn file and should have been `2`, and a `not-found` may be
describing the withdrawal rather than the workspace. When the document is intact but says it
never read the file in question, only that question is unanswerable — which is the case that
matters most, because `No matches` is otherwise indistinguishable from "that Symbol does not
exist". Reading an existing IR reaches this code by the second route only; no scan ran.

## 8. `aburi vocab`

Lists the vocabulary a run of `aburi scan` would hold its plugins to: the core effect ids
([`ir-schema.md`](./ir-schema.md) §9.1), and what each configured plugin's manifest declares
([`extension-vocab.md`](./extension-vocab.md) §3). It reads the config as `aburi scan` does (§13),
loads the plugins of `languages`, `frameworks` and `effects` and one per `frameworkHints` entry, and
registers their manifests (§5.3 steps 1–2). It stops there: it walks no file, and calls no plugin's
`init`, since a manifest is all it reads and `init` may need a workspace to read. It needs no
language plugin either, so a config that lists only an effect plugin answers for that plugin. With
no config found, no plugin loads; the lists hold the core effect ids alone, and stderr says so.

### 8.1 Signature

```
aburi vocab list                            # every vocabulary, and the plugins declaring it
aburi vocab effects                         # effect ids and effect prefixes
aburi vocab extkinds                        # extKinds and extKind prefixes
aburi vocab plugins                         # the loaded plugins
aburi vocab who-owns <value>                # what owns this value, in each vocabulary it is in
```

### 8.2 Options

| Option | Meaning |
|---|---|
| `--json` | Write JSON to stdout instead of the table (§8.6) |
| `--config <path>` | The config file to read (§13) |

Both belong to `aburi vocab` and may be written before the subcommand or after it
(`aburi vocab --json list`, `aburi vocab list --json`).

### 8.3 Exit Codes

| code | Meaning |
|---|---|
| 0 | Success |
| 1 | `who-owns`: the value is in no vocabulary — no core effect id, and nothing a loaded plugin declares, enumerated or under a prefix |
| 2 | Subcommand missing or unknown, `who-owns` without a value, an option given twice or a path given empty (§3), or a config error (§5.4). A `frameworkHints` entry the registry refuses is a config error, as for `aburi scan` |
| 3 | A configured plugin that fails to import, or whose manifest the registry refuses, naming the config entry that loaded it (§5.4, CL49) |

### 8.4 Order

The core effect ids come first, in the order of [`ir-schema.md`](./ir-schema.md) §9.1. The plugins
follow in the order they load: `languages`, then `frameworks`, then `effects`, each in config
order, then the `frameworkHints` entries in config order. One plugin's entries keep its manifest's
order, the values it enumerates before the prefixes it owns. The order is the config's rather than
an alphabetical one so that `plugins` reads as `aburi.json` does, and every other list reads as
`plugins` does.

### 8.5 Table Output

One row per entry, its owner first, in columns. A row leaves off its empty cells at the end, so no
line ends in a space, and each cell but a row's last is padded to the widest cell in its column that
another cell follows, so a row that ends early does not push the next column out. The owner of a
core effect id is `core`, and a prefix is written `(prefix <prefix>)`, since it stands for every
value under it ([`extension-vocab.md`](./extension-vocab.md) §3.2). A plugin listed twice, whose
manifest registers again unchanged ([`extension-vocab.md`](./extension-vocab.md) V9), is one
plugin, under the entry that loaded it first. A scan routes and runs it once too (§5.4), so its
`generator.plugins` names it once and a call it declines is declined once.

`aburi vocab effects` — owner, id, description:
```
core          db.read               Database read
core          db.write              Database write
...
core          email.send            Email sent
effects-acme  x-acme:invoice.issue  Issue an invoice
effects-acme  (prefix x-acme)
```

`aburi vocab extkinds` — owner, id, base kind, description:
```
framework-nestjs  framework:nestjs:controller  class  NestJS controller
framework-nestjs  (prefix framework:nestjs)
hint-acme         (prefix framework:hint:acme)
```

`aburi vocab plugins` — name, version, type, and the config entry that loaded it:
```
lang-typescript   0.6.0  lang       languages "lang-typescript"
framework-nestjs  0.6.0  framework  frameworks "framework-nestjs"
effects-nest      1.2.3  effects    effects "effects-nest"
effects-acme      0.6.0  effects    effects "./plugins/effects-acme.mjs"
hint-acme         0.0.0  framework  frameworkHints "acme"
```

A `frameworkHints` entry's plugin is the one the loader synthesises for it, `hint-<name>` at
version `0.0.0` ([`config.md`](./config.md) §8.3).

`aburi vocab list` writes five sections — `Plugins`, `Effects`, `extKinds`, `Frameworks` (owner,
name) and `derivedBy prefixes` (owner, prefix) — each a title line and its rows indented by two
spaces, a blank line between sections. A section with no row reads `  (none)`.

`aburi vocab who-owns <value>` writes one block for each vocabulary the value is in — effect, extKind,
framework name, derivedBy value — in that order, a blank line between blocks. One value can be in
two: `framework:nestjs:controller` is an extKind and, under the plugin's `derivedByPrefixes`, a
derivedBy value. Each block names the plugin and how its manifest covers the value, as the
registry resolves it during a scan ([`extension-vocab.md`](./extension-vocab.md) §7): an id the
manifest enumerates is `explicit` and carries its description, a value only a prefix covers names
that prefix and has no description, and a framework name is `explicit` with no description, since a
manifest lists its frameworks as bare names.

```
Vocabulary:  effect
Plugin:      effects-acme (v0.6.0)
Type:        effects
Listed in:   effects "./plugins/effects-acme.mjs"
Declaration: explicit (provides.effects[])
Description: Issue an invoice
```

```
Vocabulary:  effect
Plugin:      effects-acme (v0.6.0)
Type:        effects
Listed in:   effects "./plugins/effects-acme.mjs"
Declaration: prefix x-acme (provides.effectPrefixes[])
```

A core effect id has no plugin to name:

```
Vocabulary:  effect
Declaration: core vocabulary, owned by no plugin
Description: Database read
```

An extKind the manifest enumerates adds `Base kind:   <kind>` after its declaration. A value in
no vocabulary writes nothing to stdout and one line to stderr,
`No owner for "<value>": it is no core effect id, and no loaded plugin declares it or a prefix over it.`

### 8.6 JSON Output

`--json` writes one JSON object to stdout, indented by two spaces and ending in a newline; the
note that no config was found, and every error, still go to stderr (§10). Each subcommand writes
the keys its table shows, named as the manifest names them, so a consumer that reads manifests
reads these too:

| Subcommand | Keys |
|---|---|
| `list` | `plugins`, `effects`, `effectPrefixes`, `extKinds`, `extKindPrefixes`, `frameworks`, `derivedByPrefixes` |
| `effects` | `effects`, `effectPrefixes` |
| `extkinds` | `extKinds`, `extKindPrefixes` |
| `plugins` | `plugins` |
| `who-owns` | `value`, `owners` |

```jsonc
{
  "plugins": [
    { "name": "effects-acme", "version": "0.6.0", "type": "effects",
      "listedIn": { "field": "effects", "ref": "./plugins/effects-acme.mjs" } }   // field: languages | frameworks | effects | frameworkHints
  ],
  "effects": [
    { "id": "db.read", "description": "Database read", "owner": null },   // null: the core vocabulary
    { "id": "x-acme:invoice.issue", "description": "Issue an invoice", "owner": "effects-acme" }
  ],
  "effectPrefixes": [{ "prefix": "x-acme", "owner": "effects-acme" }],
  "extKinds": [
    { "id": "framework:nestjs:controller", "baseKind": "class", "description": "NestJS controller", "owner": "framework-nestjs" }
  ],
  "extKindPrefixes": [{ "prefix": "framework:nestjs", "owner": "framework-nestjs" }],
  "frameworks": [{ "name": "nestjs", "owner": "framework-nestjs" }],
  "derivedByPrefixes": [{ "prefix": "framework:nestjs", "owner": "framework-nestjs" }]
}
```

`who-owns` writes `{ "value": "<value>", "owners": [...] }`, one entry per block of §8.5 in the same
order, and `"owners": []` with exit `1` for a value in no vocabulary, the `No owner` line of §8.5
still on stderr:

```jsonc
{
  "vocabulary": "effect",            // effect | extKind | framework | derivedBy
  "declaration": "prefix",           // core | explicit | prefix
  "prefix": "x-acme",                // null unless declaration is prefix
  "description": null,               // null for a value only a prefix covers, and for a framework name
  "plugin": {                        // null for a core effect id; as a plugins[] entry otherwise
    "name": "effects-acme", "version": "0.6.0", "type": "effects",
    "listedIn": { "field": "effects", "ref": "./plugins/effects-acme.mjs" }
  }
}
```

An extKind entry also carries `baseKind`, `null` when a prefix covers the value.

## 8a. `aburi doctor`

Checks what `aburi scan` and `aburi diff <base>..<head>` depend on, without scanning: the config, the
plugins it lists, how they fit the workspace's components, the language servers `lsp` starts, and
git. A scan stops at the first of these problems it meets and names that one alone; `doctor`
reports every one it can reach in one run. It reads no source file and writes no file.

### 8a.1 Signature

```
aburi doctor [--json] [--config <path>]
```

### 8a.2 Options

| Option | Meaning |
|---|---|
| `--json` | Write one JSON document to stdout instead of the lines (§8a.5) |
| `--config <path>` | The config file to check (§13) |

### 8a.3 Checks

The checks run in this order. Each writes one line per finding, or, having found nothing, one
`pass` line saying what it checked. A line has one of four statuses:

| Status | Meaning |
|---|---|
| `pass` | Checked, and nothing found |
| `warn` | A scan runs, but not as the config reads: it leaves something out, or loads something nothing uses. Every finding of `git` is one too, since only a ref diff needs git |
| `fail` | A scan stops on it (§5.4), `aburi diff` refuses the gate the config writes (§6.7.1), or a language server `lsp.enabled` turns on does not answer |
| `skip` | Not checked: a check it needs failed, or the config turns the feature off |

1. **`config`** finds the workspace root and the config as `aburi scan` does (§13), from the working
   directory, and loads the config. `pass` names the file. Finding none is `fail`, since a scan then
   has no language plugin (CL6); so is a config that does not load — not where `--config` or
   `ABURI_CONFIG` points, unparseable, against the schema, a component id or hint name given twice,
   unreadable — with the loader's message, and a workspace root that cannot be determined. A
   `diff.failOn` entry `aburi diff` would refuse (§6.7.1) is `fail` too, and stops no other check,
   since a scan does not read it. A config
   outside the workspace root or below it is `warn`, with the line `aburi scan` writes for it (§5.6).
   So is an `aburi.json` beside the `aburi.jsonc` it read, which discovery never reads (§13), and so
   is not being able to tell whether one stands there, with the reason.
2. **`plugin`** loads the plugins as `aburi scan` does (§5.3 steps 1–2), one config entry at a time,
   so that an entry that fails does not hide the next: each ref of `languages`, `frameworks` and
   `effects` in config order, then each `frameworkHints` entry. Each line names its entry
   (`effects "./plugins/acme.mjs"`, `frameworkHints "acme"`). An entry that fails leaves nothing in
   the registry for a later one to collide with. Every plugin that loaded is then initialized, each on
   its own, as a scan initializes it before its first file, and cleaned up; and the language plugins
   are held to what a scan asks of them before it reads a file: each on its own, then the rest
   together.
   - `pass`: the manifest's name and version, and the file the module was loaded from; for a
     `frameworkHints` entry, that it is a framework plugin built from the entry.
   - `fail`: the ref names no plugin (a bare framework id, a Windows drive this platform lacks), does
     not import, exports no plugin, is listed under another type than its manifest's, loads other
     code than an earlier entry under the same manifest, or its manifest is refused by the registry —
     a vocabulary an earlier entry's plugin owns included ([`extension-vocab.md`](./extension-vocab.md)
     V2–V5, V11, V13a); its `init` throws; or it is a language plugin whose manifest declares no
     `languageId`, or whose grammar revision is off the form the IR records. The message is the one
     `aburi scan` stops with: at `2` for a ref that names no plugin and for a `frameworkHints` entry
     the registry refuses, as for any fault of the config, and at `3` for the rest (§5.4, CL49).
   - `fail`: two of the language plugins that passed claim one extension, on a line of its own that
     names the extension and both plugins, after the entries' lines.
   - `warn`: the entry loads a plugin an earlier entry loaded, so it adds nothing; or the manifest's
     `engines.aburi` is not a semver range, or is one this CLI's version is outside. A scan holds no
     plugin to `engines.aburi` and loads such a plugin all the same, so this is the only place that
     says it was not written for this version.
   - `warn`: a `pluginOptions` key that names no loaded plugin, or a `frameworkHints` entry's plugin,
     with the line `aburi scan` writes for it (§5.6).
   - `fail`: no language plugin is listed, with the message `aburi scan` exits `2` with (CL6).
3. **`components`** resolves the components a scan attributes Symbols to: `components` as the config
   declares them, or as detection finds them ([`component-detect.md`](./component-detect.md)). It
   then reads each workspace package's `package.json` as a scan does: that of a package a component
   holds whole, and that of one no component holds for its name alone.
   `pass` counts the components and names their ids; what makes a scan fail to resolve them, a
   component's `package.json` that does not parse included, is `fail`, with its message. A
   `package.json` no component holds that cannot be read is `warn`, with the line `aburi scan` writes
   for it (§5.6).
4. **`languages`**: a language a component holds that no loaded language plugin reads — names as its
   manifest's `languageId`, or claims an extension of — is `warn`, naming the plugin Aburi ships for
   it where there is one, since a scan reads none of those files. A component's languages are the
   ones the config declares, or the ones the language census names
   ([`component-detect.md`](./component-detect.md) §4.4). A component too small for any language to
   reach the census's threshold, given every language it holds or `ts` where it holds none, is not
   checked: its few files say nothing a scan's own unread-language line would not. A language of
   the files no component holds, in the numbers the census names one for, is `warn` alike, with how
   many there are; a directory that count cannot list is `fail`, since a scan stops there too, and
   leaves the other checks to run. No line
   says a language plugin goes unused: below the census's threshold a component's few files of a
   language are still read.
5. **`frameworks`**:
   - `warn`: a framework a component records that no loaded plugin provides and Aburi ships a plugin
     for, naming the plugin, as `aburi init --with-suggestions` names it (§4.2).
   - `warn`: a declared component's value that names a plugin rather than a framework, or nothing,
     with the line `aburi scan` writes for it (§5.6).
   - `warn`: a declared component whose `frameworks` list rules a loaded framework plugin out of its
     files while the frameworks the `package.json` at its roots records would not, naming the
     component, its list, the plugin, and the recorded frameworks to add (those that each bring
     the plugin back, or all it leaves out where none does alone): a declared component records
     only what it lists ([`extension-vocab.md`](./extension-vocab.md) §3.6).
   - `warn`: a framework plugin whose frameworks are all ones detection records — Aburi's own table
     and the loaded plugins' `frameworkDetection` ([`component-detect.md`](./component-detect.md)) —
     when no component records one of them (or the plugin's name), and no workspace manifest depends
     on a package that signals one, naming the packages detection reads for them: it can classify
     only the files of a component or package that records no framework.
   - `pass` names the recorded frameworks a loaded plugin provides, and those Aburi ships no plugin
     for.
6. **`effects`**: a package the workspace's manifests depend on — the root `package.json`, and each
   workspace package's, a manifest that cannot be read naming none — that an effects plugin Aburi
   ships reads, the config not listing that plugin, is `warn`, naming the plugin. No line says a listed effects plugin goes unused: an import gate may
   open on a module no manifest names, as `effects-fetch`'s does on the global `fetch`.
7. **`lsp`**, when `lsp.enabled` is `true`, starts each server `lsp.servers` names for a loaded
   language plugin as a scan starts it ([`lsp-enrichment.md`](./lsp-enrichment.md) §4.1), sends
   `initialize` with the entry's `initializationOptions`, waits up to its `initializeTimeoutMs`, and
   shuts it down. The servers are taken in the code-unit order of their keys.
   - `pass`: the server answered, naming the `serverInfo` its answer gave.
   - `fail`: its bare command is neither among the workspace root's installed commands
     (`node_modules/.bin`) nor on `PATH`, or it does not start, exits before it answers (so too when
     `initialize` cannot be written to it because it stopped reading first), answers with an error,
     or does not answer in time. Once the server started, the reason ends with the first
     line it wrote to stderr, when it wrote one, and, when it could not be stopped, says that it may
     still be running. A scan goes on without the server and reads the language's calls
     syntactically, which is what turning `lsp` on was meant to avoid.
   - `warn`: a key that names no loaded language plugin, whose server a scan never starts;
     `lsp.enabled` with no server under `lsp.servers`; a server that answered and could not be
     stopped, even by a kill, within the time a scan gives its shutdown.
   - `skip`: `lsp.enabled` is not `true`.
8. **`git`** asks, from the working directory, what `aburi diff <base>..<head>` asks before it makes a
   worktree (§6.4.1): that `git` runs, that the directory is in the working tree of a repository with
   a commit, and that the repository is neither shallow nor sparse. Each answer that would stop a ref
   diff is `warn`, with the message that diff stops with where it has one; `pass` names git's version
   and the top of the working tree. A scan, and a diff of IR files, need none of it.

A `fail` in `config` or `plugin` is where a scan would stop, so the checks after it up to `lsp` are
each one `skip` line: checks 2 to 7 after `config`, 3 to 7 after `plugin`. A `fail` in `components`
skips checks 4 to 6. `git` needs none of the others, and always runs. A check that meets an error
Aburi does not expect writes it as a `fail` line, `unexpected error: <message>`, and the checks after
it still run.

### 8a.4 Output

One line per finding on stdout, in the order of §8a.3: the status, the check padded to the longest
check's name, and the message, two spaces apart. A line of counts ends it.

```
pass  config      /work/app/aburi.json
pass  plugin      languages "lang-typescript": lang-typescript 0.10.0, from /work/app/node_modules/@aburi/lang-typescript/dist/index.mjs
fail  plugin      effects "effects-prsima": Failed to import plugin "effects-prsima" (resolved to "@aburi/effects-prsima"): Cannot find package '@aburi/effects-prsima' …
skip  components  not checked: a scan stops at the failure above
skip  languages   not checked: a scan stops at the failure above
skip  frameworks  not checked: a scan stops at the failure above
skip  effects     not checked: a scan stops at the failure above
skip  lsp         not checked: a scan stops at the failure above
warn  git         Repository is shallow. aburi diff requires base ref history. Run: git fetch --unshallow
2 passed, 1 warning(s), 1 failed, 5 skipped
```

stderr carries only the run's log (§5.6), which a plugin's `init` may write to, and the errors that
end the command before any check runs (§8a.6).

### 8a.5 JSON Output

`--json` writes one JSON object to stdout, indented by two spaces and ending in a newline: the lines
as `results`, in the same order and with the same messages, then the counts.

```jsonc
{
  "results": [
    { "check": "config", "status": "pass", "message": "/work/app/aburi.json" },
    { "check": "plugin", "status": "fail", "message": "effects \"effects-prsima\": Failed to import plugin …" }
  ],
  "passed": 2, "warnings": 1, "failed": 1, "skipped": 5
}
```

### 8a.6 Exit Codes

| code | Meaning |
|---|---|
| 0 | No check failed; warnings and skips leave it at 0 |
| 1 | A check failed |
| 2 | An unknown option, an option given twice, or a path given empty (§3) |

What `doctor` finds is its answer rather than a reason to stop. A config that does not load, which
ends every other command at `2`, and a plugin that fails, which ends a scan at `2` or `3`, are each a
`fail` line, and the run goes on to the checks that do not need them.

## 8b. `aburi serve`

A [Language Server Protocol](https://microsoft.github.io/language-server-protocol/) server on stdin
and stdout, for an editor to start in the workspace: hovers with `aburi explain`'s answer and what
changed since a base revision, a code lens naming each Symbol's effects, the call hierarchy, and a
diagnostic at each Symbol the change since the base did more than reformat. It scans as
`aburi diff <base>..HEAD` does on each save, on worker threads, and answers from the last scan that
completed. Its contract is [`language-server.md`](./language-server.md).

### 8b.1 Signature

```
aburi serve [--stdio] [--base <ref>] [--concurrency <n>] [--no-cache] [--lsp|--no-lsp]
            [--config <path>]
```

`--base` names the revision the working tree is compared with, `HEAD` unless given. The other
options mean what they mean for `aburi diff` (§6.2), and `--lsp` / `--no-lsp` what they mean for
`aburi scan` (§5.2), in every scan of the session; `--stdio` is accepted and changes nothing.

### 8b.2 Exit Codes

| code | Meaning |
|---|---|
| 0 | The session ended after `shutdown`: the client sent `exit`, or closed the connection |
| 1 | The session ended without `shutdown` |
| 2 | Before the server starts: an unknown option, an option given twice or a value given empty (§3), a `--concurrency` that is not a positive integer, or a workspace manifest that does not parse (§9) |

A scan that fails ends nothing: the client is told, and the answers stay those of the scan before.

## 9. Exit Code Conventions (All Commands)

| code | Use |
|---|---|
| 0 | Complete success |
| 1 | Runtime error (IO, extraction, git) |
| 2 | Input error (CLI arguments / config / missing / ambiguous) |
| 3 | Plugin error / fail-on gate / strict violation |

128+N is for fatal signals. Aburi does not choose it: a run stopped by a signal ends on that signal once its cleanup has run, so the status is the one the shell reports for the signal (§6.4, step 8).

A reader that stops reading does not choose the code either. `aburi diff main..HEAD | head -1`
closes the pipe after the summary line, and the command exits with the code it reached: `0` for
a clean diff, `3` for a tripped gate. `aburi diff main..HEAD 2>&1 | head -1` closes it at the
base scan's first warning, and the command still runs to its end — the head scan, the artefacts,
the base worktree's removal. What it writes after the reader left is lost, on stdout and on
stderr alike. A pipeline under `set -o pipefail`, which GitHub Actions uses for `shell: bash`,
reads the command's own answer, and `aburi explain` listing candidates into a closed pipe exits
`2` rather than the `1` that means "not found". Any other failure to write either stream — a
descriptor opened only for reading, a disk that refuses stdout or stderr redirected to a file —
is held until the run has finished, so the run goes on as it would for a reader that left: the
artefacts, and the removal of the base worktree and its temporary directory. The command then
exits `1` whatever code it reached, short of a fatal signal (§6.4 step 8), since the output it
was asked for is incomplete, and writes one line naming the stream and the error on the other:
`aburi: could not write to stderr: EBADF: bad file descriptor, write`. When stderr is the one
that refused, that line goes to stdout, after everything the command wrote there: the exit code
alone would not say which stream failed or why, so a stdout redirected to a file ends in it. When
both streams refuse, that line is lost too, and the code still says `1`.

The line between `1` and `2` is who has to act, not which subsystem failed. `2` covers the whole
of what the reader wrote: a config that does not parse, does not conform, or names the same
component twice; a workspace manifest that does not parse, a `pnpm-workspace.yaml` that holds no
mapping, a `packages:` or `workspaces` that is not a list of strings, and a package one of those
declares outside the workspace root (`pnpm-workspace.yaml`, the root `package.json`, and the
`package.json` or `project.json` of a package a Component holds); and a `--config` path that names
nothing, which is the "missing" in the table above and is a mistyped argument rather than an IO
failure. `1` covers a config that is **there and cannot be read**: a permission, a mount, a
directory of that name, and a workspace manifest in the same state. No edit to `aburi.json` fixes
any of those. And a failure Aburi's own invariants raised is `1` with the run named as a
bug in Aburi, since `2` is a sentence about the reader's file and would send them looking for
something that is not in it.

A plugin error means the same thing in every command that scans. `scan`, `diff` and `explain` all
exit `3` when the scan they ran did not exit clean, whichever of them ran it. `aburi doctor` scans
nothing: what it finds is its answer, so a failed check is its `1`, whatever a scan would exit with
(§8a.6).

Code `3` also covers the narrower statement "this answer would not be safe", which a command can
reach without having scanned anything. `aburi explain` does when the document it read names the
file the question asked about as one that scan never analysed (§7.6): the toolchain is fine and
the document is intact, but the one question put to it is unanswerable, and reporting `1` would
be an assertion of absence. What a command still does **not** do is inherit a status from a
document it merely read — an IR that records losses irrelevant to the question is reported on
and left at the code the answer itself earned.

## 10. stdout / stderr Conventions

| Stream | Use |
|---|---|
| stdout | Results (summary lines, JSON, Markdown body). Pipeable; the target of CI parsing. Never coloured, whatever the terminal or the environment |
| stderr | Warnings, error messages, the run's log, and on a terminal colour (§10.1) and a progress line (§10.2) |

Example: `aburi diff main..HEAD > result.txt 2> log.txt`

Either stream may lose its reader part way through (`| head -1`). That costs the reader the rest of
that stream and nothing else: the other stream, the artefacts and the exit code are what they
would have been (§9).
A stream that refuses a write for another reason costs the rest of that stream and the exit code,
which is `1`; the other stream carries one more line, naming the refused stream and its error (§9).

`aburi vocab --json` dedicates stdout to one JSON document (§8.6): what it says beside the
answer, the note that no config was found included, goes to stderr.

`aburi serve` dedicates stdout to the protocol (§8b). What anything else in the process writes
there, a plugin's `console.log` on any thread included, goes to stderr.

### 10.1 Colour

Colour is decided once per run, by the first rule that applies:

1. `--no-color` → off
2. `FORCE_COLOR` set: the empty value, `1`, `true`, `2` or `3` → on; any other value → off, as
   Node reads it — exactly those strings, so `TRUE`, ` 1` and `yes` are off
3. `NO_COLOR` set to a non-blank value → off
4. CI mode (§12) → off
5. stderr is a terminal and `TERM` is not `dumb` → on
6. Otherwise → off

`FORCE_COLOR` is read as Node reads it, so that aburi and the Node tools beside it in a pipeline
agree, and it wins over `NO_COLOR` as it does for Node itself: it is the one a user sets for a
single run against a `NO_COLOR` exported for every program. Node says so too, in a warning of its
own on stderr, at the first colour check each thread makes while `FORCE_COLOR` holds a value Node
reads as on beside `NO_COLOR` or `NODE_DISABLE_COLORS`. Every thread whose modules or plugins check
colour would add those lines, which no colour-off run writes, to each CI log that forces colour
under an exported `NO_COLOR`. So the CLI, and each worker thread it starts, makes that check itself
before it loads anything else, and drops the warning. Neither variable leaves the environment: a
process the run starts, such as a plugin's parser, reads them as it would outside aburi. With colour
on:

| Line | Colour |
|---|---|
| A warning: a `⚠` line, a `warn:` log line | Yellow |
| An error that ends the run, a `--fail-on` clause that tripped, an `error:` log line | Red |
| An `info:` or `debug:` log line, a stack trace (§10.3) | Dim |

Each line opens and closes its own escape sequence (SGR `33`/`31`/`2`, the 16-colour set every
colour terminal reads), so a line read on its own, through `grep` or a CI log viewer, leaves no
colour open. `FORCE_COLOR`'s depth values (`2`, `3`) change nothing. The text inside the sequences
is the text colour-off writes, so stripping them gives the same bytes.

### 10.2 Progress line

A progress line is shown when stderr is a terminal, `TERM` is not `dumb` and the run is not in CI
mode. `FORCE_COLOR` does not force it, nor `--no-color` remove it: a log file has no line to redraw.
It names the phase of each scan the command runs:

```
discovering files…
extracting 412/5002 files
resolving calls…
```

`aburi scan`, each scan of `aburi watch` and the rescan of `aburi explain` show their scan's phase; between its scans `aburi watch` shows `watching for changes…`. `aburi diff` in ref mode
prefixes each scan's phase with its side, both sides on one line while the two scans run at once
(`base: extracting 412/5002 files · head: extracting 380/5002 files`), the side still running
alone once the other is done, and once the scans are done shows `comparing…`; in file mode it
shows `comparing…` alone. `aburi init` shows none.

The line is redrawn in place, a carriage return and an erase-line sequence before each draw, at
most every 100 ms, and at once when a phase changes, a side's scan ends or the last file is
extracted. A count that arrives within 100 ms of the last draw is drawn when the 100 ms are up,
unless a newer one takes its place first, so the line never shows a count older than that. It is
cut one column short of the terminal's width, counting code points: the line holds no wide
characters, though a terminal that draws `…` and `·` two columns wide can still wrap it. Every
other line on stderr is written above it: the progress line is erased, the line written and the
progress line drawn again. It is erased for good before the command writes its results on
stdout, before an error that ends the run, and on `SIGINT`, `SIGTERM` or `SIGHUP` before the
process ends on the signal or another line is written for it, so nothing of it is left on the
terminal afterwards.

### 10.3 Stack traces

At `--log-level debug`, an error that ends the run with exit `1` or `3` is followed by its stack
trace, then by that of each error it was caused by, each under `caused by:`. At any other level,
and for an error that exits `2`, which is the invocation's and not the code's, the message alone
is written. CI mode changes neither.

## 11. Environment Variables

| Variable | Meaning |
|---|---|
| `ABURI_CONFIG` | Config file path (equivalent to --config) |
| `ABURI_LOG_LEVEL` | Equivalent to --log-level, which wins over it (§3), except that a value other than the four levels is ignored rather than refused |
| `NO_COLOR` | Set to a non-blank value, no colour on stderr (§10.1) |
| `FORCE_COLOR` | Empty, `1`, `true`, `2` or `3`: colour on stderr even off a terminal and in CI mode; any other value, no colour (§10.1). `--no-color` wins over it |
| `CI` | If set, CI mode (§12) |
| `TERM` | `dumb`: stderr is treated as no terminal — no progress line, and no colour unless `FORCE_COLOR` asks for it (§10.1, §10.2) |

Precedence: CLI flags > environment variables > config file.

git's own variables reach the git commands `aburi diff` runs, except `GIT_INDEX_FILE` and `GIT_PREFIX` (§6.4.3).

## 12. CI Mode

CI mode applies when the `CI` env is set (a non-blank value; `CI=true` on GitHub Actions), or under
`--ci`, for a CI whose environment does not set it:

- No progress line (§10.2): a CI log keeps every byte written, and a redrawn line would fill it
- No colour, unless `FORCE_COLOR` turns it on (§10.1)
- `aburi scan` behaves as under `--no-timestamp` (§5.2), so a committed `aburi-vocab-discovered.json`
  does not change on every run

Nothing else changes: stdout, the artefacts, the exit code and the log level are those of the same
run outside CI mode, and stack traces follow `--log-level` alone (§10.3).

## 13. Config Resolution Order

```
1. --config CLI flag
2. ABURI_CONFIG env
3. <cwd>/aburi.jsonc
4. <cwd>/aburi.json
5. Repeat 3-4 recursively in parent directories, up to the **filesystem** root — not the
   workspace root, so a config shared across several repositories is still honoured
6. built-in defaults: an empty config, which loads no plugin, so a command that scans exits 2
   (CL6) and names the fix, `aburi init`
```

Of two configs in one directory discovery reads the first and never the other, which only `--config`
or `ABURI_CONFIG` still reaches. `aburi init` leaves two there only under `--force`, saying which one
to remove (§4.4), and `aburi doctor` warns of the second.

A config that names no language plugin is refused with step 6's exit code, and the message names the
file to add one to.

`--cwd` (§3) moves the origin: `<cwd>` above is the directory it names, and a relative `--config`
or `ABURI_CONFIG` resolves against that directory too.

`aburi diff` in ref mode runs this list **once**, against the working directory (`--cwd`, when given), before it
materialises either worktree — and hands the single answer (an absolute path, or "nothing
found") to both scans, or to the head's alone under `--base-config` (§6.4 step 3). Re-running it from inside the worktree would resolve steps
1-5 against the base revision instead of the head — a relative `ABURI_CONFIG` relocates
exactly like a relative `--config`, since both arrive as the same value — and would turn a
head-side step 6 into a step 3-5 hit whenever the base ref still carries a config the head
deleted. Either is what §6.4 step 3 forbids.

A config found anywhere but at the workspace root is named in the scan's incident report (§5.6):
`⚠ Config <path> sits below the workspace root <root>.` for one inside the workspace, and
`⚠ Config <path> is outside the workspace root <root>.` for one above it or beside it, as a config
shared across repositories or one named by `--config ../shared.json` is. Both go on: `Paths inside
it (ignore, components[].roots, relative plugin refs) resolve against the root, not against the
config's own directory, and the scan covers the whole workspace.` Neither is said for a config the
caller pinned, as `aburi diff <base>..<head>` pins one for each of its scans.

## 14. Concurrency

### 14.1 The two scans of `aburi diff`

`aburi diff <base>..<head>` runs its two scans (§6.4 steps 3 and 4) at the same time: the base on a
worker thread of its own, the head on the main thread. They are independent — each reads its own
tree and writes its own IR, and the comparison starts once both exist — so this needs none of the
work partitioning the parser pool does (§14.2, [`performance.md`](./performance.md) §4–§7), and the
IRs the comparison reads are the ones the scans would write one after the other. The run then takes
about as long as its slower scan rather than both, and holds two scans in memory at once. The two
IRs are written unindented whatever `--compact` or `output.compact` says, and as JSON whatever
`output.format` says, since only the run reads them back, from a directory it deletes.

`--no-parallel-scans` runs the base and then the head, and stays the reference the concurrent run
is held to; `--parallel-scans` runs them at once on any machine. With neither, they run at once
where `os.availableParallelism()` reports two or more CPUs and one after the other where it reports
one, which is where a second thread would only take turns with the first. The option is a switch
rather than a count, and is not named `--concurrency`: that name is the parser pool's within each
scan (§14.2), and means the same thing on `aburi diff` as on `aburi scan`. Running together, each
scan sizes its pool to half the machine.

Running together changes nothing the run says or decides:

- **stderr.** The base's per-file log and incidents (§5.6) come first and the head's after them,
  as in a sequential run: the head's log is held while the base scan runs and written once it is
  through. The `pluginOptions` line is still said once, or by each scan under configs that differ.
- **Failures.** Which failure ends the run, and with which exit code, is the one a sequential run
  would report. A base scan that fails stops the head scan and ends the run with its own error once
  the head has stopped, and what the head said or threw is discarded, as a sequential run would
  never have started it. The head stops at its next file while it extracts or enriches through
  LSP, whether on its own thread or from its parser pool, and otherwise at its next phase
  boundary: once it has found its files, and before it resolves its calls. A head past that last
  boundary finishes, writing its IR under the run's temporary directory, before it stops. Until
  the head has stopped the run says nothing, since the head's log is still held. A head scan that
  fails waits for the base, whose failure, if it has one, comes first.
- **Artefacts and stdout.** `diff.json`, `diff.md` and the glyph line are byte for byte the
  sequential run's.

A failure of the base's thread rather than of its scan has no sequential counterpart, and ends the
run with exit `1` (§9), naming the base ref, its commit and `--no-parallel-scans`. Like a failing base scan it
stops the head scan and waits for it, and the worktree and the temporary directory are removed as on
any other failure:

- a plugin that calls `process.exit()` ends the thread, not the process;
- an error thrown outside the scan's own handling, from a timer for instance, reaches the thread's
  `error` event rather than the scan; one that arrives after the scan finished is a warning instead;
- the worker script cannot be found, as when a bundle inlines `@aburi/cli` and leaves the script
  behind.

### 14.2 Parser concurrency within a scan

`aburi scan` extracts its files on a pool of worker threads, and so do the scans `aburi diff` and
`aburi explain` run. [`performance.md`](./performance.md) specifies the pool; what the command line
sees of it is this:

- `--concurrency <n>` sets how many workers extract the files. `1` starts none: every file is
  extracted on the main thread, which is the reference the pool is held to. The value is a ceiling
  that free memory still lowers, and it is capped at the file count.
- Without it, the pool is one fewer than `os.availableParallelism()` reports, at least one;
  clamped to `floor(availableMemoryMB / wasmHeapPerWorkerMB)`, `availableMemoryMB` being the free
  memory the runtime reports; to one worker for each 256 KiB of source, so a small workspace is
  extracted on the main thread; and to the file count
  ([`performance.md`](./performance.md) Rule PF-2).
- The two scans of `aburi diff` running at once (§14.1) halve the free memory between them,
  whatever `--concurrency` says, and halve the spare processors the default is drawn from.
  - The per-worker budget's source of truth is **`capabilities.wasmHeapPerWorkerMB` in the plugin
    manifest** (range: 16–4096 MiB; 256 MiB when undeclared)
    ([`lang-plugin.md`](./lang-plugin.md) §8.1)
  - When multiple lang plugins coexist in the same run, the **maximum** of the declared values is
    used, since any worker may be handed any file
- At `--log-level debug`, a scan that starts workers, or was given `--concurrency` above 1, says
  how many and from what: `scan: extracting on 3 parser workers (4 processors, 1200 files of
  9600 KiB, 15000 MiB free at 256 MiB a worker)`.

The pool changes nothing the run writes, prints or exits with: the IR, the pages, the
discovered-vocabulary record and the report are byte for byte those of `--concurrency 1`, and so
are stdout, the exit code and stderr, but for the debug line above and the frames of a debug run's
stack traces (§10.3), which name the calls of the thread an error was thrown on: an error and each
of its causes keep their class names and messages across the thread. A worker's stack, and that of
the thread `aburi diff` scans its base on, nests to within 2% of the main thread's depth and no
further, so a file nested that close to the limit extracts on the main thread alone
([`performance.md`](./performance.md) §6.2). Each file's log is said in
file order, and a scan that stops at a file stops there as one thread does, saying nothing of the
files after it. The progress line (§10.2) counts a file once a worker has finished it, so a slow file
does not hold the count back while the workers extract the files after it.

What has no single-thread counterpart is a worker that ends — a plugin that calls `process.exit()`,
an error thrown outside the scan's own handling, a worker out of memory, an answer the main thread
cannot read — and it costs the file the worker was extracting rather than the run. That file is withdrawn as a file whose extraction threw
is ([`lang-plugin.md`](./lang-plugin.md) §7.2), with
`Skipped <file>: the parser worker extracting it <what ended it>. Run with --concurrency 1 to extract every file on the main thread.`
on stderr, and the scan exits `3`; the worker's next file is handed to another worker, and nothing already
extracted is lost. A file whose extraction holds a value that cannot leave the worker is withdrawn as a throw is, with
the same hint.
The third worker to end in one scan ends the run with exit `1`, naming the three files, and so does
a worker that cannot load the scan's plugins, `A parser worker failed: <error>`, or that cannot be
started, `A parser worker could not be started: <error>`; each names `--concurrency 1`, which never
starts a worker.

### 14.3 The extraction cache

Each scan keeps what extracting each file gave in `cache/extraction/` under the command's output
directory, and a later scan takes a file's extraction from there instead of parsing and classifying
the file again, as long as the file, the code that extracts it, the config, and everything the
extraction learned from outside the file — the barrels it read through, where the import resolver
led its specifiers, the files a relative specifier found — are as they were
([`performance.md`](./performance.md) §12a). The two scans of `aburi diff` share the cache under
its own output directory, so the base, checked out fresh, takes what an earlier scan of the head
wrote for the files the two have in common; `aburi explain` keeps it under the directory its IR
lookup names.

- What the run writes, prints and exits with is the same with the cache and without it, at any
  `--concurrency`, but for what it says about the cache: the warnings below, and at `--log-level
  debug` how many files a scan took from it, `scan: 812 of 991 files came from the extraction
  cache at /repo/.aburi/cache/extraction`, how many it kept no entry for, why it kept no cache, and
  what pruning removed or could not.
- The code that extracts is named by the content of each package and file it loads, not by where it
  is installed, so a CLI `pnpm dlx` installs afresh on each run takes what the last run kept. A
  plugin loaded from no file, such as a `data:` URL, or one whose manifest declares
  `capabilities.readsWorkspace`, turns the cache off for the scan, said at debug level.
- `--no-cache` neither reads nor writes it. Removing the directory is always safe: the next scan
  extracts every file and writes it again.
- A cache that cannot be written costs time, not the run: the scan warns once, `The extraction
  cache at <directory> could not be written (<code>), so a later scan extracts these files
  again.`, and goes on. An entry that cannot be read is extracted again. Code that cannot be read
  to name it, such as a plugin's build in progress, is said once as `The extraction cache
  at <directory> is not used: the code that extracts could not be read to identify it
  (<error>), so every file is extracted.`, and the scan goes on without the cache.
- The directory ignores itself with a `.gitignore` of `*`. Entries no scan has written or taken for
  seven days are removed after a scan, at most once a day: `scan: removed <n> unused entries
  from <directory>` at debug level, and a prune that fails says so there without moving the exit
  code.
- In CI, restoring the directory from an earlier run of the same branch, or of the branch the pull
  request targets, lets the run extract only what changed ([`github-action.md`](./github-action.md)).

## 15. Planned Features

| Feature | Summary |
|---|---|
| `aburi vocab list --json` extension | merged with discoverer output |

None of these are implemented yet; see the [roadmap](../roadmap.md). The signatures are reserved to avoid future compatibility breaks.

## 16. Help Output

`aburi --help`:

```
Usage: aburi [options] [command]

Render meaningful code structure as IR for review

Options:
  -v, --version                      output the version number
  --cwd <path>                       run as if started in this directory: the
                                     config is looked for from there, and
                                     relative paths and git are read there
  --log-level <level>                the run's log on stderr: debug | info |
                                     warn | error (default: ABURI_LOG_LEVEL, or
                                     warn); info adds the files scan removes,
                                     debug each file extracted and why diff left
                                     a Symbol unpaired, and error shows none of
                                     it
  --no-color                         no colour on stderr, whatever FORCE_COLOR
                                     says
  --ci                               CI mode where CI is not set: no progress
                                     line, no colour unless FORCE_COLOR, and
                                     scan as under --no-timestamp
  -h, --help                         display help for command

Commands:
  init [options]                     Generate aburi.json from autodetect
  scan [options]                     Generate IR from the current workspace
  watch [options]                    Generate IR, then again on each change
  diff [options] [refspec]           Compute the semantic diff between two IRs
  explain [options] <id-or-pattern>  Show details of a single Symbol, of a
                                     file's Symbols, or of the Symbols a pattern
                                     matches
  serve [options]                    Run a language server for editors
  vocab [options]                    List the extension vocabulary and owners
  doctor [options]                   Check the setup scan and diff depend on
  help [command]                     display help for command
```

Each command's `--help` lists its usage, its options, and the global options (CL38), as
`aburi help <command>` and `aburi vocab help <subcommand>` do. `--config` is
a command's option, not a global one (§3).

## 17. Verifiable Properties

| ID | Input | Expectation |
|---|---|---|
| CL1 | `aburi --version` | One-line version string, exit 0 |
| CL2 | `aburi --help`; `aburi help scan`; `aburi vocab help list` | Help for all commands; for `scan`; for `vocab list`. Each on stdout, exit 0 |
| CL3 | `aburi nope` | Unknown command, exit 2 |
| CL4 | `aburi init` with existing aburi.json | exit 2, error message on stderr |
| CL5 | `aburi init --force` | Overwrites existing file, exit 0, warning on stderr |
| CL5a | `aburi init` in `apps/api/src` of a pnpm workspace; the same with an `aburi.jsonc` at the root, in `apps/api` or in `apps/api/src`; `aburi init --output aburi.json` in `apps/api`, and `--force` there over an `aburi.jsonc` | The config is written at the workspace root, with no warning; exit 2 naming the config that stands; written there, with the warning that a config below the root resolves its paths against the root |
| CL5b | `aburi init` where no source file stands; with one `.ts` file; in a pnpm workspace whose one package holds no source, beside Go files outside it | `languages: ts (none detected; the default)`; `languages: ts`; `languages: go, ts (ts not detected; the default of a component without source)`. The config lists `lang-typescript` in each |
| CL6 | `aburi scan` with no config; with an `aburi.json` or an `aburi.jsonc` holding `{}` | exit 2, saying no language plugin is configured, and naming `aburi init`; naming the file to add one to |
| CL7 | `aburi scan --discover` | Records undeclared vocab, exit 0 |
| CL8 | `aburi scan` strict + undeclared vocab | exit 3 |
| CL8a | `aburi scan --strict --discover` | exit 2 |
| CL8b | `aburi diff` with `strict: false` + undeclared vocab | Listed in each scan's incident report; no `aburi-vocab-discovered.json`, since only `aburi scan` writes or removes the record (§5.3): the scans `aburi diff` runs write their IRs alone |
| CL8c | `aburi scan --discover`, then `aburi scan` once every value is declared | The second run exits 0 and removes `aburi-vocab-discovered.json` |
| CL9 | `aburi diff main..HEAD --fail-on changed` with changes | exit 3 |
| CL10 | `aburi diff` with missing arguments | exit 2 |
| CL11 | `aburi explain <ambiguous>` | exit 2, candidate list on stdout |
| CL11a | `aburi explain kept` over a document holding `kept`, `keptTwice` and `Store.kept`; the same with a second `kept` in another file; `aburi explain kept` over 53 Symbols `kept0` … `kept52` | The page of `kept`, exit 0; exit 2, listing the two `kept` alone; exit 2, 50 ids and `…and 3 more` |
| CL12 | `aburi vocab who-owns <unknown>`, with and without `--json` | exit 1, the `No owner` line on stderr in both; under `--json`, `{ "value": "<unknown>", "owners": [] }` on stdout |
| CL13 | `aburi vocab list --json` | One JSON object on stdout holding the seven lists of §8.6, the core effect ids first with `owner: null`, exit 0 |
| CL14 | `aburi scan --quiet \| wc -l` | `2`: the census lines alone, whatever the format, with no escape sequences |
| CL15 | `NO_COLOR=1 aburi scan` with stderr on a terminal, over a workspace that draws a warning | No escape sequence on stderr; the progress line still drawn. `FORCE_COLOR=1` beside it colours the warning yellow, and `--no-color` beside that leaves it plain |
| CL15a | `FORCE_COLOR=1` beside `NO_COLOR=1`, `NODE_DISABLE_COLORS=1` or both, stderr piped: a scan on parser workers and a ref diff, over a workspace that draws a warning, with a plugin that checks colour as it loads in every thread and starts a process there; and `aburi --version` | The warning yellow, and the process reads each variable as set; none of Node's own warnings on stderr in any of them (§10.1) |
| CL16 | `CI=true aburi scan`, or `aburi scan --ci`, with stderr on a terminal | No progress line and no colour, `discoveredAt` left out as under `--no-timestamp`; stdout and the exit code those of the run outside CI mode |
| CL18 | `aburi scan --config ./custom.json` | Uses the specified config. `aburi --config ./custom.json scan` exits 2: `--config` is the command's option (§3) |
| CL19 | `aburi explain <name>` where a plugin threw during the rescan | exit 3, incident lines on stderr |
| CL20 | `aburi diff main..HEAD` where a plugin threw at the base ref | exit 3 with no `--fail-on` clause, base-labelled lines on stderr |
| CL20a | `aburi scan` where a plugin emitted two Symbols under one id for one file (`lang-plugin.md` LP28b) | exit 3 and the IR still written, with that file on the `extraction-failed` lines a throw reaches — the wording there names both causes, since nothing threw. `aburi diff` gates the same way, and its fault clause says `extraction withdrew N file(s)` rather than naming an exception |
| CL21 | `aburi explain src/route.ts --ir <ir>` where that IR names `src/route.ts` in `stats.skippedFiles` | exit 3, the file and its skip reason on stderr, nothing on stdout |
| CL21a | `aburi explain root.ts` for a file at the workspace root the IR has Symbols of; `aburi explain route.ts` run from `src/`; `aburi explain lost.ts` where the IR names it in `stats.skippedFiles`; `aburi explain kept` beside a file `kept` with no Symbols | The file's Symbols, exit 0; those of `src/route.ts`; exit 3 as CL21; the Symbol `kept` |
| CL22 | `aburi explain <pattern>` with no match, against an IR that skipped files | exit 1, `No matches` plus a line counting them |
| CL23 | `aburi scan` in a workspace holding a source file whose name contains a backslash | exit 3, the name to rename on stderr, and the file not counted in `stats.totalFiles` |
| CL23a | `aburi scan` in a workspace holding `a:notes.ts`, `d:data/x.ts` and `ab:notes.ts` beside `src/ok.ts` | exit 3, the IR written, `a:notes.ts` and `d:data` to rename on stderr and neither counted in `stats.totalFiles`; `ab:notes.ts`, like `src/x:y.ts`, is an `unroutable` skip |
| CL23b | `aburi scan` in a pnpm or nx workspace one of whose packages sits at `a:pkg/`, holding a source file or only its `package.json` and a README | exit 3, a line naming the tool, `a:pkg`, the manifest and the reason on stderr; the other packages are Components and scanned, and `a:pkg` is none. A package at `odd/` in the same state is a Component that owns no file, and the scan exits 0. `aburi diff` with such a scan on one side exits 3, saying `N workspace package(s) sit in directories no Document path can spell` when nothing else faulted |
| CL23c | `aburi init` in the workspace of CL23b | exit 0, the same line on stderr, and no `components[]` entry rooted at `a:pkg`. Where `a:pkg` is the only package, `aburi init` and `aburi scan` both follow the line with `No other workspace package was found, so the whole repository is described as one component.` |
| CL24 | `aburi explain 'src/weird\name.ts'` where that file exists | exit 3, a line saying no IR can name it, nothing on stdout |
| CL24a | `aburi explain d:data/x.ts`, `aburi explain ./a:notes.ts`, `aburi explain ../a:notes.ts` run from `src/`, or `aburi explain a:notes.ts` where that file exists | exit 3, a line saying no IR can name it because the name reads as a drive, nothing on stdout. `./ab:notes.ts`, and `./a:notes.ts` run from `src/`, are looked up as any other file; `A::create`, and a bare `a:notes.ts` that is not on disk, are matched as names |
| CL25 | `aburi init --output config/aburi.jsonc` where `config/` does not exist | Creates the directory, writes the file, exit 0 |
| CL26 | `aburi explain <id> --output docs/alpha.md` where `docs/` does not exist | Creates the directory, writes the Markdown, exit 0 |
| CL27 | `aburi init` or `aburi explain` with an `--output` that names a directory, or whose parent path is an existing file | exit 2, the path and the remedy on stderr |
| CL28 | `aburi scan --output-dir notadir` or `aburi diff … --output-dir notadir` where `notadir` is a file, or `--output-dir notadir/out` below it | exit 2; stderr names the command, the output directory, the path, that a file stands where the directory would go, `--output-dir` and the errno (`EEXIST`, or `ENOTDIR` below the file) |
| CL29 | `aburi scan` into a directory the process may not write to, or under a name the filesystem refuses | exit 1; stderr names the command, the artefact that did not land and the errno — never the bare errno alone, and no flag to point elsewhere, since none would help |
| CL30 | `aburi diff main..HEAD` outside any git repository | exit 2, "is not inside a git repository", git's own report appended, no `git fetch` advice. Inside a repository git refuses to open, exit 1 with that report instead |
| CL31 | `aburi diff HEAD~1..HEAD` in a repository with no commits | exit 2, "has no commits yet", no `git fetch` advice |
| CL32 | `aburi diff nope..HEAD` in a full clone | exit 2, "no such revision", "Check the spelling", no `--deepen` advice |
| CL33 | `aburi scan --format both --no-md`, or `aburi scan --no-md --no-json` | exit 2, naming the flags, and no output directory is created |
| CL34 | `aburi diff … --fail-on 'added,'` | exit 2, "clause 2 of 2 is empty", before any output is written |
| CL35 | `aburi scan`, `aburi diff main..HEAD`, or `aburi explain <name>` with no IR on disk, where each scanned tree holds a file that fails to parse | One `warn:` line per scan naming that file, so two from `diff`, and the same at `--log-level info` or with an `ABURI_LOG_LEVEL` other than the four levels; none at `ABURI_LOG_LEVEL=error`; the per-file `debug:` lines as well at `ABURI_LOG_LEVEL=debug`; `--log-level`, before the command or after it, wins over the variable whichever of the two is the more verbose |
| CL36 | `aburi scan --log-level loud` | exit 2 naming the four levels |
| CL37 | `aburi init --log-level debug` | exit 0: `init` accepts the flag, which has no per-file log there to govern |
| CL38 | `aburi init --help`, `aburi scan --help`, `aburi diff --help`, `aburi explain --help`, `aburi vocab --help` or the `--help` of a `vocab` subcommand | `--cwd` and `--log-level` listed under "Global Options" |
| CL39 | `aburi diff … --fail-on changed --fail-on removed` over one changed Symbol, in either order; over a changed and a removed one, in either order | exit 3 in both orders, as `--fail-on changed,removed` gives, and `--fail-on removed --fail-on added`, or no `--fail-on` at all, exits 0; over both, the tripped line names the clause written first. An invalid occurrence beside a valid one (`--fail-on bogus --fail-on changed`, `--fail-on '' --fail-on changed`) exits 2 quoting that occurrence alone, before either IR is read and with an earlier report in the output directory left as it was. `runDiff` refuses `failOn: []` as it refuses `failOn: ""` |
| CL40 | Any option that takes a value, other than `--ignore` and `--fail-on`, given twice on any command — `init --output`; `scan` and `watch` `--output-dir`, `--format`, `--concurrency`, `--config`; `diff --base`, `--head`, `--output-dir`, `--format`, `--fail-on-scope`, `--max-bytes`, `--source-url`, `--concurrency`, `--config`, `--base-config`; `explain --ir`, `--output`, `--concurrency`, `--config`; `vocab --config`, after the subcommand or once on each side of it; and `--cwd` and `--log-level`, before the command, after it, or once on each side — in either spelling (`--config=a.json --config a.json`), the same value twice included, and a second value the option refuses on its own (`scan --format json --format bogus`, `diff … --max-bytes 1000 --max-bytes 0`) | exit 2, `<option> is given more than once ("<first>", then "<second>"): pass one` on stderr, nothing on stdout, nothing written, and an earlier report left as it was. With the invalid value first (`scan --format bogus --format json`), that value's own error instead, at exit 2. `aburi scan --compact --compact` and `--no-timestamp --no-timestamp` run and exit 0; `--ignore a/** --ignore b/**` leaves out the files under both and exits 0; `--respect-gitignore` and `--no-respect-gitignore` together, in either order, over a config that sets `respectGitignore: false`: the one written last applies |
| CL41 | An empty value for any option that takes a path or a glob — `init --output`; `scan` and `watch` `--output-dir`, `--config`, `--ignore`, after another `--ignore` too; `diff --base`, `--head`, `--output-dir`, `--config`, `--base-config`; `explain --ir`, `--output`, `--config`; `vocab --config`; the global `--cwd`, before the command or after it — in either spelling (`--output-dir=`) | exit 2, `error: option '<option> <path>' argument '' is invalid. a path must not be empty` (`'--ignore <glob>'` and `a glob must not be empty` for the glob) on stderr, nothing on stdout, nothing written, and an earlier report left as it was |
| CL42 | `aburi diff main..HEAD --base b.json`, or `aburi diff main..HEAD --head h.json` | exit 2, `<option> cannot be combined with a ref spec argument. Use one or the other.`, naming the option given |
| CL43 | `aburi scan` after one Component was renamed and another removed | The page of each id the IR no longer holds is removed, with LF or CRLF line endings, and on a filesystem that returns a few bytes per read; nothing else in `components/` goes. A file beside them that is not such a page stays: another extension, a first line naming another id or none, the heading with more on its line, a name no Component id takes, the same page in a subdirectory, or a directory named like a page |
| CL44 | `aburi scan --format json` or `--format md` after an `aburi scan` that wrote both | Only what the format writes is left of Aburi's files: no `workspace.md` or component page under `json`, no `aburi.ir.json` under `md`, and so `aburi explain --no-rescan` exits 2 rather than answering from the earlier IR. The caller's files in the output directory and in `components/` stay. At `--log-level info`, one `info:` line names each file removed, the discovered-vocabulary record a strict scan removes included; at the default level, none |
| CL45 | `aburi scan --format md` with a directory at `aburi.ir.json`, `--format json` with one at `workspace.md`, or a scan where the process may not remove a component page, list `components/` or read a stale page | exit 2 for a directory, naming the artefact, its path, that a directory stands where an earlier run's file would be, and `--output-dir`; exit 1 for the rest, naming the step that failed (remove, list or read), the page's component or the components directory, its path and the errno |
| CL46 | A strict `aburi scan` stopping at an undeclared value (exit 3) after one that completed, or an `aburi scan --format md` stopping at a directory where `workspace.md` would go (exit 2) after an `aburi scan --format json` | The earlier run's IR, `workspace.md` and component pages are left as they were |
| CL47 | `aburi explain <name>` with no IR on disk, after `aburi scan --format md`; `runScan` with `command: "explain"` or `"diff"` and `format: "md"`, after an `aburi scan` that wrote both beside a stale page | The scan it runs writes the IR beside the pages and removes none of them; the `runScan` call removes nothing, neither the IR nor the stale page |
| CL48 | `aburi diff … --format json` or `--format md` after an `aburi diff --max-bytes` that wrote `diff.full.md` | Only the files that run writes are left of the report: no `diff.md` naming a `diff.full.md` that is gone, no earlier `diff.json`. The caller's own file in the output directory stays |
| CL49 | `aburi scan` with a configured plugin that fails to import, or whose manifest the registry refuses (§5.4): a prefix another configured plugin declared, another configured plugin's name with a different manifest, a reserved namespace, a namespace its type may not own, a value JSON cannot carry, a `version` that is not a string, a `frameworkDetection` dependency that Aburi's own table or another configured plugin detects as another framework, one written with a version range, an alias or a subpath, or a detected or implied framework id outside `[a-z][a-z0-9-]*`, or a language plugin's manifest that declares no `languageId` (one set on the plugin object instead is not read), one outside `[a-z][a-z0-9]*`, the reserved `slice`, or a token another configured plugin declared; or a second entry that loads a different module under a manifest an earlier entry registered | exit 3 before anything is written, stderr naming the config entry that loaded the plugin, and for the last the entry that loaded the first module too. A `frameworkHints` entry the registry refuses is exit 2, naming the entry |
| CL50 | `aburi scan` where an effect plugin's `classify` refuses a value through `ctx.registry.assertEffectDeclared`, or returns a Promise | exit 3 with that error's message, nothing on stdout and no IR written, though the first is the registry's error and the second the core's. The first exits 3 under `--discover` too, since the registry does not read `strict`. `aburi explain` and `aburi diff` exit 3 for both, since they run the same scan, and `aburi diff` writes no report |
| CL51 | `aburi scan` in a workspace holding a directory the process may not list, whether the census, a manifest search or discovery meets it, or `aburi init` there; `aburi doctor` where only its count of the files in no component meets one | exit 1, with `Directory "<path>" could not be listed` and the errno on stderr, after `Failed to resolve components: ` (scan) or `Failed to detect components: ` (init) when a component search meets it. With `.gitignore` excluding that directory and no declared package pattern reaching it, `aburi scan` exits 0 and the IR holds the rest of the workspace, and with `--no-respect-gitignore` it exits 1. `aburi doctor` exits 1 with the line as a `fail` of `languages`, its other checks run |
| CL51a | `aburi scan` or `aburi init` with a workspace manifest at fault: a `pnpm-workspace.yaml` that is not YAML, holds a list or a scalar rather than a mapping, has a `packages:` entry that is not a string, or declares `../outside/*`; a root `package.json` that is not JSON; a `package.json` or `project.json` that is not JSON, of a package a Component holds | exit 2 (§9), with `Failed to resolve components: ` (scan) or `Failed to detect components: ` (init) on stderr ahead of the reason: the manifest's path and the parser's reason for one that does not parse, the YAML's with the line and column it stopped at; the manifest's path and the shape it holds for one that is no mapping; the key, the manifest's path and the entry for a list that is not one of strings; the package's root for one outside the workspace root. A `pnpm-workspace.yaml` that is a directory is exit 1 after the same prefix, `Manifest at <path> could not be read:` and the errno |
| CL52 | `aburi diff --base <ir> --head <ir>` or `aburi explain --ir <ir>` where the file opens with one byte order mark (U+FEFF) | Read as without it. Two of them, or one after the first character, is exit 2, `IR file "<path>" is not valid JSON` |
| CL53 | `aburi scan` where `package.json` and `aburi.json` both open with one byte order mark | exit 0, the Component named after the `package.json` |
| CL54 | `aburi diff HEAD~1..HEAD`, with and without a `--fail-on` that trips, or `aburi explain <ambiguous>`, with nothing reading stdout; the same two diffs or `aburi scan` with nothing reading stderr | The code the same run exits with when both streams are read (`0`, `3` or `2`), never `1`; the other stream byte for byte, the same artefacts, and no base worktree or temporary directory left behind |
| CL54a | `aburi scan`, or `aburi diff HEAD~1..HEAD` with and without a `--fail-on` that trips, whose stdout or stderr is a descriptor that refuses writes (one opened read-only), or `aburi explain` listing the candidates for an ambiguous target to a stdout that is one | exit 1 once the run has finished, over `0`, `3` or `2`: the other stream as the run writes it plus `aburi: could not write to <stream>: EBADF: bad file descriptor, write`, the same artefacts, and no base worktree or temporary directory left behind; with both streams faulted, one refusing and the other refusing or unread, exit 1 all the same |
| CL55 | `aburi diff main..HEAD` with a `pluginOptions` key that names no loaded plugin (`config.md` C10) | The warning once, with no side label, while the base scan's own lines keep theirs; the exit code is the one the run has without the key |
| CL56 | `aburi diff … --fail-on removed` over a removed duplicate of a head Symbol, over a removal that duplicates nothing, and over eleven of the second kind | exit 0 for the duplicate, with the stderr line naming it as uncounted, and exit 3 under `--fail-on removed:duplicate`, which names it under its tripped line and adds no such line; exit 3 for the other, stderr naming it on an indented line under `--fail-on removed tripped (observed: 1 removed)`; for eleven, ten ids and `… and 1 more` (§6.7) |
| CL56a | `aburi diff … --fail-on logic-changed` over a logic change a field's rename alone accounts for, and over one it does not | exit 0 for the first, with the stderr line naming it as uncounted, and exit 3 under `--fail-on logic-changed:renamed`, which names it under its tripped line and adds no such line; exit 3 for the second (§6.7) |
| CL57 | `aburi diff … --fail-on removed --fail-on-scope non-test` over the removal of a Symbol that carries `inTestFile` alone; the same with `--fail-on-scope all`; and over that removal beside the removal of a Symbol that carries none | exit 0; exit 3 with `--fail-on removed tripped (observed: 1 removed)`; exit 3 with `--fail-on removed tripped (observed: 1 removed outside test code)` naming the second Symbol alone; the same where the first carries `testCode` instead. A pair counts under `non-test` when its head Symbol carries neither mark, whatever the base's (§6.7) |
| CL58 | `aburi diff … --fail-on-scope tests`, `all,non-test`, `non-test,` | exit 2, `--fail-on-scope must be all, or one or both of non-test \| exported, comma-separated`, before either IR is read |
| CL58a | `aburi diff … --fail-on removed --fail-on-scope exported` over the removal of an exported Symbol in a test file beside that of a Symbol whose `visibility` is `internal`; the same with `non-test,exported`; and that with the removal of an exported Symbol outside test code besides | exit 3 with `--fail-on removed tripped (observed: 1 removed among exported Symbols)` naming the first; exit 0; exit 3 with `(observed: 1 removed among exported Symbols outside test code)` naming the third alone. The removal of a member of an unexported class, or of a `private`, `protected` or `<module>` Symbol, counts under none of them, and a `changed` pair counts when either side exports it (§6.7) |
| CL59 | `aburi diff main..HEAD --parallel-scans`, where both scans finish, where a scan leaves a file out, where the base scan stops, where the head scan stops, and where both stop | The two scans are in flight at the same time, and the exit code, stdout, stderr (the per-file log in its place among the rest) and the report are those of the same run under `--no-parallel-scans`, which has only one in flight at a time; `runDiff` rejects with the same error either way. A base that stops ends the run with the base's error, whatever the head did, once the head has stopped at its next file or phase boundary, and leaves no temporary directory (§14.1) |
| CL60 | `aburi diff main..HEAD --parallel-scans` where a plugin on the base's thread calls `process.exit(7)`, or throws from a timer | exit 1, stderr naming the base ref and commit, what ended the thread and `--no-parallel-scans`; no worktree but the main checkout and no temporary directory left (§14.1) |
| CL60a | `aburi diff main..HEAD`, with and without `--parallel-scans`, where only the base holds a workspace `package.json` that does not parse, a package directory no Component id can be derived from, a file whose presence makes a plugin's `init` throw naming it (with `--log-level debug`), or a file whose Symbol fails the IR's integrity check; `aburi diff main..v2` from `main`, both ways, where only `v2` holds the bad `package.json`; and the first with `main` spelled as its full id, as its id in capitals shorter than git abbreviates, or as a branch named for its first hex digit or its first four | exit 2, 2, 3 and 1, stderr one line: `base ref "main" (<short id>): ` and the scan's error, its paths into the worktree written `main:<path>`, and for the plugin a `caused by:` line saying the path the same way; the same as `head ref "v2" (<short id>): ` with `v2:packages/a/package.json`; and `base ref "<spelling>": ` with no id beside either spelling of the id, and with `(<short id>)` beside each branch (§6.6) |
| CL60b | `aburi diff main..HEAD --output-dir <dir>`, with and without `--parallel-scans`, where only the working tree's `aburi.json` does not parse, a plugin it lists throws as it loads, or its workspace `package.json` does not parse | exit 2, 3 and 2, each error as `aburi scan` says it, with no side's label (§6.6) |
| CL61 | `aburi diff --base <ir> --head <ir> --no-parallel-scans` | The exit code, stdout and stderr of the same run without it |
| CL62 | `aburi diff --base <ir> --head <ir>` where only the base records `effects-prisma`, where only the head does, where both record `lang-typescript` at other versions or grammar revisions, and where both record the same plugins in another order | One stderr line, `⚠ The base and head IRs were made with different plugins: <differences>.`, naming each difference once in name order, and the exit code and `diff.json` of the same run over equal plugin lists; for the reordered lists, no such line. The line says, once, that every Symbol parsed by a plugin can be listed under Other code changes for the other grammar alone, naming each plugin whose grammar revision differs while it is a language on both sides: for a grammar that moved at the same version, beside another plugin's difference, and for two plugins at once; it says nothing of the kind for a plugin recorded as a language on one side only |
| CL63 | `aburi scan` over a detected component whose `package.json` has `"main": "./"`, or `exports: {".": "./src/ok.js", "./": "./"}`; and over a `package.json` with `"main": "./lib/"` whose component `aburi.json` declares | exit 0, with one `⚠ Component "<id>": <manifest>#<field> is "<value>", <why>, so it gives no publicApi entry.` line on stderr for the detected component, naming `main` or `exports["./"]`; nothing on stderr for the declared one |
| CL64 | `aburi diff HEAD~1..HEAD`, run from the repository root and from a subdirectory, where both refs hold symbolic links that git wrote as plain files, two with a source extension (one named outside ASCII), one without and one to a directory; where only the head adds them, with `core.symlinks` `false` and with it turned `true` after they were checked out; and, where links can be created, with both refs holding them as links | The first: one warning for each side naming the two links with a source extension, as written from the repository root, and the exit code the run has without them. The second: the head's warning alone. The third: no warning |
| CL66 | `aburi diff … --quiet` | stdout the glyph line alone, `· ?N unknown` included when the diff has one; the same artefacts, stderr and exit code as without it |
| CL67 | `aburi diff … --filter added,removed` over a diff holding added, removed and changed Symbols, and a Slice joining an added Symbol to a changed one | `diff.md` lists the added and removed Symbols and no changed one, the Slice drawn whole, with the Summary line and the glyph line counting all three and a note naming how many changes it left out; `diff.json` byte for byte the one without `--filter` |
| CL68 | `aburi diff … --filter added --fail-on removed` over a removal; `--filter changed --fail-on api-changed` over an API change in a `changed` Symbol and one in a `moved+changed` Symbol | exit 3 for both, the clause's lines on stderr, and before them the warning that `--filter` leaves out of `diff.md` every change that tripped the clause, or for the second 1 of the 2, by status. `--filter added --fail-on unknown` over no `unknown` change, and `--filter added,changed --fail-on logic-changed` over a logic change, warn about nothing |
| CL69 | `aburi diff … --filter ""`, `--filter added,`, `--filter renamed`, `--filter removed:duplicate`; `--filter added --format json` | exit 2 for each of the first four, before either IR is read, naming the statuses; the last exits 0 with the warning that `--filter` has nothing to narrow |
| CL70 | `aburi scan` with stderr on a terminal, over a workspace that draws a warning, with stdout piped, and with stdout and stderr the same terminal | stderr draws `discovering files…`, `extracting N/M files` up to `M/M` and `resolving calls…`, the warning on a line of its own above the progress line, and ends with the progress line erased; stdout byte for byte that of the run with stderr piped. On the one terminal, the screen holds the warning and the results and none of the progress text |
| CL71 | `aburi diff main..HEAD` under `--parallel-scans` and under `--no-parallel-scans` with stderr on a terminal; `aburi diff --base <ir> --head <ir>` | The progress line names each scan's side, both sides on one line while both run and never under `--no-parallel-scans`, then `comparing…`, and leaves on the terminal what the run with stderr piped writes, stdout byte for byte the same. File mode draws `comparing…` alone |
| CL72 | Any command with stderr piped, `TERM=dumb`, or both streams piped under `FORCE_COLOR=1`, `aburi diff main..HEAD --parallel-scans --log-level debug` among them | No progress line; under `FORCE_COLOR=1` the warnings yellow, errors red, `debug:` lines from either side's scan dim, and stderr with the escape sequences stripped byte for byte that of the run without it |
| CL73 | `aburi explain <id> --ir <missing>` at `--log-level debug`; a run that fails with exit 1 or 3 at `--log-level debug` and at `warn`, its causes including a value that is not an `Error` and a cycle | The first: the message alone, exit 2. The second: at debug the message, then the stack trace and each `caused by:` one, dim under `FORCE_COLOR=1`, a cause that is not an `Error` as `caused by: <value>` and each cause of the cycle once; at warn the message alone |
| CL74 | `aburi scan`, `aburi diff --base <ir> --head <ir>`, `aburi diff main..HEAD` and `aburi explain <name>` rescanning, with neither `--output-dir` nor `config.output.dir`, where `.aburi/` does not exist; `aburi scan` with `--output-dir .aburi`, its absolute path, its path through a link to the working directory, or `output.dir: "./.aburi/"`; with `--output-dir artifacts`, `output.dir: "artifacts"` or `--output-dir nested/.aburi`; where `.aburi/` exists; after the caller rewrote the `.gitignore` a first run wrote; and where the `.gitignore` cannot be written | The first eight create `.aburi/` holding a `.gitignore` of a comment line and `*`, the ref diff writing neither side's IR there, and in a repository whose files are all committed, `git status --porcelain --untracked-files=all` after `aburi scan` prints nothing. The next five write no `.gitignore`, and the caller's stays as they wrote it. The last exits 1 naming the `.gitignore`, with no `.aburi/` left, and the next run creates both |
| CL75 | `aburi vocab who-owns` for an id a manifest enumerates, an id only an `effectPrefixes` entry covers, a core effect id, and an extKind a framework plugin's `derivedByPrefixes` also covers | exit 0. One block each: the first with `explicit` and the manifest's description, the second naming the prefix with no description, the third naming no plugin; the last two blocks, the extKind before the derivedBy value (§8.5) |
| CL76 | `aburi vocab effects --json` with no config found; `aburi vocab plugins` with a config that lists an effect plugin alone, whose `init` throws; `aburi vocab plugins` reading `custom.json` through `--config`, before the subcommand or after it, or through `ABURI_CONFIG` | exit 0 all. The first writes the core effect ids alone and no effect prefix, and says on stderr that no config was found; the second lists that plugin, since nothing calls `init` and no language plugin is needed (§8); the third lists the plugin `custom.json` names, with nothing on stderr |
| CL77 | `aburi vocab`, `aburi vocab nope`, `aburi vocab who-owns` with no value or with two; `aburi vocab list` with a configured plugin that fails to import, or whose manifest has no `version`; with a `frameworkHints` entry the registry refuses | exit 2, nothing on stdout, and stderr opening with the usage of `aburi vocab`, the unknown command, the missing argument or the extra one; exit 3 naming the config entry; exit 2 naming the hint (§8.3) |
| CL78 | `aburi vocab list`, `plugins`, `effects` and `extkinds`, with and without `--json`, over a file listing `frameworkHints`, `effects`, `frameworks` and `languages` in that order; and over two `effects` entries and two `frameworkHints` entries, each pair out of alphabetical order | The plugins in the order `languages`, `frameworks`, `effects`, `frameworkHints`, and within a field in the file's order, each row naming the config entry that loaded it; each plugin's values before its prefixes, columns aligned and no line ending in a space; `list` as its five sections, the `Effects` one the `effects` table indented (§8.4–§8.5) |
| CL79 | `aburi scan --concurrency N` for N ∈ {2, 3, more than there are files}, over files that fail to parse, throw, collide on an id and emit an undeclared value, strict and not; `aburi diff main..HEAD --concurrency 2`, with its scans at once and in turn; `aburi explain <name> --concurrency 2` over the scan it runs | The exit code, stdout, the artefacts and stderr of `--concurrency 1`, but for the `scan: extracting on` debug line and the frames of the stack traces at debug, the strict run's `caused by:` lines naming the same classes (§14.2). The debug line names N workers, the file count for more than there are files, and `shared by 2 scans` on each of the diff's scans at once |
| CL80 | `aburi scan --concurrency 2` where a plugin on a worker calls `process.exit(7)`, or throws an `Error` or `null` from a microtask, while extracting one file, or leaves a function in that file's Symbol | exit 3; that file in `stats.skippedFiles` as `extraction-failed`, `Skipped <file>: ` and what happened on stderr, and every other file's Symbols in the IR (§14.2) |
| CL81 | `aburi scan --concurrency 2` where workers end under three files | exit 1, stderr naming the three files and `--concurrency 1` |
| CL82 | `aburi scan --concurrency 2` where a plugin throws, or calls `process.exit(5)`, when loaded on a worker | exit 1, `A parser worker failed: ` with the plugin's error, or `A parser worker ended with exit code 5; a plugin may have called process.exit() before it had loaded the scan's plugins.`, and `--concurrency 1` on stderr |
| CL83 | `aburi scan --concurrency` 0, -1, 1.5, `two` or a value past the largest safe integer; `runScan`, `runDiff` or `runExplain` with `concurrency` 0, -1, 1.5, `NaN` or 2⁵³ | exit 2 and `--concurrency must be a positive integer (got "<value>")` on stderr; the functions reject with `--concurrency must be a positive integer (got <value>).`, code `input-error`, before reading the workspace or an IR |
| CL84 | `aburi diff HEAD..main` with the commit before `main` checked out and an uncommitted edit in the working tree; `aburi diff HEAD~1..HEAD` and `HEAD~1..main` with `main` checked out and the same edit | The first reports only what `main` added, without the edit, labels the head's lines `head ref "main"`, and leaves no worktree behind; the other two report the edit as well, labelling the head `head (working tree)` (§6.3) |
| CL85 | `aburi diff HEAD..HEAD --fail-on removed` after `git mv src/a.ts src/b.ts`, or after a plain `mv` git was not told of; `aburi diff HEAD..main` with the rename committed on `main` and the commit before it checked out | exit 0, every Symbol of the file moved by `git-rename` and none removed, and the caller's index as it was ([`diff-algorithm.md`](./diff-algorithm.md) §3.2) |
| CL86 | `aburi diff main..HEAD^{tree}`; `aburi diff <tag>..HEAD` where the annotated tag names a tree | exit 2, `Head ref 'HEAD^{tree}' names no commit` (`Base ref '<tag>'` for the second) with git's own report appended, before anything is checked out |
| CL87 | `aburi init` in a workspace whose manifests depend, in any of the four dependency fields, on a package of the table in [`config.md`](./config.md) §13 (`@prisma/client`, `drizzle-orm`, `kysely`, `typeorm`, `@nestjs/typeorm`, `mongoose`, `@nestjs/mongoose`, `@typegoose/typegoose`, `bullmq`, `@taskforcesh/bullmq-pro`, `ioredis`, `iovalkey`, `redis`, `@redis/client`, `@upstash/redis`, `@nestjs/event-emitter`, `eventemitter2`, `@nestjs/cqrs`, `@trpc/client`, `@trpc/react-query`, `@trpc/next`, `@trpc/tanstack-react-query`, `axios`, `@nestjs/axios`, `undici`, `node-fetch`, `cross-fetch`, `pino`, `pino-http`, `nestjs-pino`, `winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston`, `@opentelemetry/api`, `@opentelemetry/api-logs`), in the root manifest alone or in a workspace package's, a manifest that opens with a byte order mark included; with `--with-suggestions` and none installed | `effects` names that package's plugin, each plugin once and in name order, but for `effects-drizzle`, `effects-prisma` and `effects-sql`, which come last in that order (§4.3), and the `suggested:` line and the `install:` command name each after the language and framework plugins; a workspace depending on none gets `"effects": []` |
| CL87a | `aburi init` in a package depending on `next` and `react`; on `@react-router/dev`, `react-router` and `react`; on `@remix-run/dev`, `@remix-run/react` and `react`; and on `react-router` and `react` alone | `frameworks` is `["framework-next", "framework-react"]`, `["framework-react-router", "framework-react"]` twice, then `["framework-react"]`; the component records `["nextjs", "react"]`, `["react", "react-router"]`, `["react", "remix"]` and `["react"]` |
| CL87b | `aburi init` over a `pyproject.toml` depending on `fastapi`, `flask` or `django`, with `@aburi/lang-python` installed at the root; and with it not | `frameworks` is `["framework-fastapi"]`, `["framework-flask"]` or `["framework-django"]`, the component recording the framework; `frameworks` is empty, and stderr says to install the plugin and run `aburi init --force` |
| CL87c | `aburi init` over a `go.mod` requiring `github.com/gin-gonic/gin` with `@aburi/lang-go` installed at the root, a `Cargo.toml` depending on `axum` with `@aburi/lang-rust`, a `package.json` depending on `koa` or on `astro` | `frameworks` is `["framework-gin"]`, `["framework-axum"]`, `["framework-koa"]` and `["framework-astro"]`, the component recording the framework; `effects` holds `effects-fetch` for Astro alone |
| CL88 | `aburi scan` after `aburi init` wrote the components of two packages and a third, `c`, was added; the same scan with the components detected, with all three declared, with `c`'s files under `ignore`, or with a declared root inside `c` | One warning naming `c`'s root and its Symbol count; none in the other four |
| CL89 | `aburi init --with-suggestions` with nothing installed, at a root holding `pnpm-workspace.yaml`; `pnpm-lock.yaml`; a Yarn 1 `yarn.lock` with and without `workspaces` in `package.json`; a later Yarn's `yarn.lock` with `workspaces`; `bun.lock`; `bun.lockb`; `package-lock.json`; no lockfile | `install:` reads `pnpm add -D -w`, `pnpm add -D`, `yarn add -D -W`, `yarn add -D`, `yarn add -D`, `bun add -d`, `bun add -d`, `npm install -D`, `npm install -D`, then the packages |
| CL90 | `aburi init --with-suggestions` writing `aburi.json`, then `--output aburi.jsonc` | The first file parses as JSON, the command on stdout alone; the second opens with `// Suggested install: <command>` and loads as the config |
| CL91 | `aburi init --with-suggestions` with `node_modules/@aburi/lang-typescript` a package the workspace can import, the same in a directory above the workspace root, one whose `exports` has no `.` entry, one whose `main` is not there; then an empty directory | Exit 0, the config written and no suggestion for it in each of the first four; one in the last |
| CL92 | `aburi diff HEAD~1..HEAD --source-url 'https://example.test/blob/{commit}/{path}#L{line}'` over a file whose first function was removed and whose second, now on line 1, changed, run at the repository's top and from `src/`; `aburi diff --base <ir> --head <ir>` with that template, and with `{commit}` written as `main`, over a Symbol in `src/total.ts`, `src/a?b%.ts` and `src/my file (1).ts`, and under `--format json`; a template naming `{sha}`; one ending `#L{line`; one naming `{{path}}`; one naming no `{path}` | From either directory, the changed entry's **File** links `blob/<head commit>/src/a.ts#L1`, the removed one's `blob/<base commit>/src/a.ts#L1` and reads `(base)` after it; exit 2 naming `{commit}` and nothing written; the IR files' locations linked at `blob/main/src/total.ts#L3`, `blob/main/src/a%3Fb%25.ts#L3` and `blob/main/src/my%20file%20%281%29.ts#L3`; under `--format json`, `⚠ --source-url has no effect under --format json: …`; exit 2 naming `{sha}`; exit 2 on each stray brace; exit 2 asking for `{path}` |
| CL93 | `aburi diff … --fail-on shape-changed` over a dropped interface whose member was made optional, and over a function whose logic changed alone; `--fail-on api-changed,logic-changed` over the first; `--fail-on changed` over it | exit 3 naming the interface, then exit 0; exit 0; exit 3 |
| CL93a | `aburi diff … --fail-on api-changed` over a route handler whose file git renamed to another path, its code untouched; over one whose new path is the same in the router's reading | exit 3 naming the handler; exit 0 |
| CL93b | `aburi diff … --fail-on removed,api-changed` over a package whose entry point stops re-exporting a function its file still exports; re-exports another file's function of that name; swaps two named re-exports for a star export of a file that declares one of them; over one whose entry point re-exports the same names by a star, or a new function's with the function | exit 3 naming the export and what became of it, with `## 📤 Package exports` the report's only section, for the first three; exit 0 for the rest |
| CL93c | `aburi diff … --fail-on api-changed` over a page that loses `"use client"`, over one that gains it, its code untouched, and over one that rewrites it in single quotes below a comment | exit 3 naming the page and what it lost or gained, with `## 🧭 Module directives` the report's only section, for the first two; exit 0 for the last |
| CL94 | `aburi scan --no-cache`, then `aburi scan` twice, at `--concurrency 1` and `2`; then again after an edit to the barrel a controller's decorators are imported through, and to the tsconfig path that import leads through | Every run writes the IR and pages, prints stdout and exits as the `--no-cache` run over the same files does, with the same stderr but for the debug line: the second run takes every file from the cache; after either edit, the files that read through what changed are extracted again and the rest taken (§14.3) |
| CL95 | `aburi diff main~1..main --no-cache`, then the same diff twice, its scans at once and in turn; the diff in turn after an `aburi scan` of the head; `aburi explain <id> --no-cache`, then `aburi explain <id>` twice, with no IR on disk each time | The report, stdout and exit code of the `--no-cache` run; on the second run each scan takes every file from the cache under the command's output directory; after the scan, the base takes every file it shares with the head; the second `aburi explain` takes every file (§14.3) |
| CL96 | `aburi scan --no-cache`, `aburi diff main~1..main --no-cache` and `aburi explain <id> --no-cache`, with no cache, and with one an earlier scan kept | No `cache/` made under the output directory, and one that was there left as it was (§14.3) |
| CL97 | `aburi scan`, at `--concurrency 1` and `2`, where `<output-dir>/cache` is a file; where the code that extracts cannot be read; with a framework plugin loaded from a `data:` URL; after an edit to one file and a week with no scan, and where the prune marker is a directory | Exit 0 each time; the IR and pages of `aburi scan --no-cache`, and `The extraction cache at <directory> could not be written (<code>), so a later scan extracts these files again.` once on stderr; the same IR, `The extraction cache at <directory> is not used: …` once, and no cache written; no cache, and `scan: no extraction cache, as plugin <name> was not loaded from a file whose code can be identified` at debug level; `scan: removed 1 unused entries from <directory>`; `scan: could not prune the extraction cache at <directory>: …` (§14.3) |
| CL98 | `aburi diff --base <ir> --head <ir>` where the head records `stats.effectClassifyFailures`, and where neither does | exit 0 both times; for the first, one `⚠ head IR records 1 effect-plugin throw(s) or non-object answer(s), each read as the plugin's null: …` line naming the plugin, target, Symbol and line, and no such line for the base; for the second, none |
| CL99 | `aburi init` beside a `node_modules/typescript` that ships `lib/tsserver.js`, with `typescript-language-server` on `PATH`, in the workspace root's `node_modules/.bin`, nowhere, installed as a package without its command, and as a file on `PATH` without the execute permission; beside one that ships none, with `tsc` in `node_modules/.bin`; with no TypeScript; each with and without `--with-suggestions`; a workspace of Python files alone | The config's `lsp` is `{ "enabled": false, "servers": { "ts": { "command": "typescript-language-server", "args": ["--stdio"] } } }` in the first five and `{ … "ts": { "command": "tsc", "args": ["--lsp", "--stdio"] } }` in the last two; stdout says `lsp: off (ts: <command>, found)` where the command was found, for `tsc` one that answers `initialize`, and `… not found` elsewhere, and under `--with-suggestions` alone `lsp install: pnpm add -D -w typescript-language-server` for each not found beside the first, and `… typescript` with no TypeScript; the Python workspace gets no `lsp` block and no `lsp:` line |
| CL100 | `aburi diff --base <ir> --head <ir>` over a member that turned plural and moved file (`UserRepo.getUser` → `UserRepo.getUsers`, score 2/3), with `diff.nameSignatureThreshold` 0.66, `null` and unset; 0.665; and a config that does not parse, with `--output-dir` | One `moved+changed`, `diff.json`'s `matching` holding 0.66 and the threshold's note under the Summary; `added` and `removed`, with neither; exit 2 naming `/diff/nameSignatureThreshold`; exit 2 with no output directory created |
| CL101 | `aburi --cwd <dir> scan`, `aburi scan --cwd <dir>`, `aburi --cwd ../app scan` and `aburi scan --cwd=../app`, started in another workspace beside one whose config ignores a file; `--cwd ../app scan --config custom.json`, and the same with `ABURI_CONFIG=custom.json`, where each directory holds a different `custom.json`; `--cwd <dir> scan --output-dir reports`; `--cwd <link> scan`, the link leading to a package whose config is in a directory above it; `--cwd <repo> diff main..HEAD` and `diff main..HEAD --cwd ../repo`; `init --cwd ../fresh`; `vocab --cwd <dir> list` and `doctor --cwd <dir>`; `--cwd ../missing scan --help`; a `--cwd` that is missing (absolute, or relative), a file, under a file, a link to itself, a name too long, or a directory the process may not list, enter, or either; one `opendir` refuses with `EPERM`, and one it fails with `EIO` or `EMFILE` | Exit 0, the IR written under `<dir>/.aburi` holding what that config keeps, and nothing where it was started; the IR keeping what `<dir>/custom.json` keeps, both times; `<dir>/reports`; the IR of the package under the config above where the link leads; that repository's diff, both times; `<fresh>/aburi.json`, and none where it was started; the plugins `<dir>`'s config loads, both times; exit 0 with `--cwd <path>` among the Global Options; exit 2 and `--cwd <absolute path> <fault>.` alone on stderr (`does not exist`, `is not a directory`, `cannot be read (ELOOP)`, `… (ENAMETOOLONG)`, `… (EACCES)`, `… (EPERM)`), nothing written and an earlier report left as it was; exit 1 and `--cwd <path> cannot be read (EIO).`, the filesystem's own error under `caused by:` at `--log-level debug`. The empty path and a repeat are CL41 and CL40 |
| CL102 | `aburi explain` over a document holding `InvoiceService.createInvoice`, `InvoiceService.voidInvoice`, `ZebraService.create` (in `src/legacy.ts`, so its id sorts between theirs), `OrderService.create`, the static `OrderService::create`, `OrderServiceFactory.create`, `UserRepo.create` and `UserRepo.createdAt`, of `*Service.create*`, `*.create`, `UserRepo.create???`, `OrderService*.create` and `*Invoice`; of `Repo.*`, `UserRepo.create????` and `*service.create*`; of `?Scaled` over `𝑓Scaled`; `kept*` beside `kept` and `keptTwice`, printed and under `--output`; `ts:src/what?.ts#handle` over a document holding it, and `src/what?.ts` and `ts:src/what?.ts#gone` over one that skipped that file | Exit 0 with `InvoiceService.createInvoice`, `ZebraService.create` and `OrderService.create` in that order, the four ending in `.create` but not `OrderService::create`, `UserRepo.createdAt`, the two `OrderService*.create` ones but not the static one, and the two `InvoiceService` ones; `No matches`, exit 1, with the count of files the document lost; `𝑓Scaled`; both Symbols, separated by `---`, where `kept` alone is ambiguous, on stdout or in the file with `→ <path>` on stdout (§7.2.2); the Symbol, and `unknown` at exit 3 named by the path and by the id, since an id or a path is read as one before any glob (§7.2) |
| CL103 | `aburi scan` and `aburi diff --base <ir> --head <ir>` under a config whose `output` sets `format` (`json`, `md`), `compact: true`, `mermaid: false` or `emoji: false`, with and without the flags that override them; `aburi diff --filter added` under `output.format` `json`; a config that does not parse, with `--output-dir`; under `output.format` `md`, `aburi diff main..HEAD`, `aburi explain <name>` with no IR on disk, and `aburi explain --no-rescan` after `aburi scan` | What C35–C37 ([`config.md`](./config.md)) list; the warning `⚠ --filter has no effect under the config's output.format "json": …`; exit 2 with no output directory created; the ref diff writes its `diff.md` from the IR its scans kept, the explain answers from its scan, and `--no-rescan` is refused naming the config's `output.format "md"` and `aburi scan --format both` |
| CL104 | `aburi diff main..HEAD` over a base whose `aburi.json` ignores `src/b.ts` and a working tree whose config does not, with `--base-config base`, from the command line under `--parallel-scans` and `--no-parallel-scans`; the same over `custom.json` and over `configs/aburi.json` named by `--config`; with `--base-config configs/base.json` holding the base's config, from the repository and from a directory outside it under `--cwd <repo>`, and holding it with a `pluginOptions` key no plugin takes, in the base's config alone and in both; with `--base-config configs/base.json` listing an effects plugin the head's does not; with `--base-config base` where the base's copy differs from the head's only in a byte-order mark, a comment, key order and line endings; with `--base-config base` where the base holds no copy of `--config`'s file, holds a directory there, holds a symbolic link there, where that file is outside the repository, where the head reads no config file, where the base's copy does not parse or is invalid, where both configs list a plugin the working tree cannot load, and where git cannot list the base revision; with `--base-config base` where only the base's copy lists a plugin the working tree cannot load; with `--base-config` a file that does not parse, and a file under a head that reads no config file; `aburi diff --base <ir> --head <ir> --base-config base` | `beta` added, `diff.json`'s `base.config` `main:aburi.json` and `head.config` `aburi.json`, and the configs' note under the Summary, exit 3 from the command line in either mode; the same with `main:custom.json` and `custom.json`, and `main:configs/aburi.json` and `configs/aburi.json`; `beta` added with `configs/base.json`, both times, and the key's line labelled `base ref "main"`, then labelled by each side; the plugin-set warning naming the plugin only in base and ending `List the same plugins in both configs, or diff without --base-config, which scans both with the head's config.`; no change, no `config` on either side and no note; each refused before the temporary directory or any worktree is made: exit 2 naming the path and what the base holds there, exit 2 naming the repository, exit 2 naming the head's missing config, exit 2 labelled `base ref "main" (<sha>)` naming `main:aburi.json`, the plugin's failure unlabelled as `aburi scan` says it, exit 1 with git's message; the plugin's failure labelled `base ref "main" (<sha>)`; refused before any worktree, naming the file, and naming the missing language plugin; exit 2 naming `--base-config` |
| CL105 | `aburi doctor` in a git repository with a commit whose `aburi.json` lists `lang-typescript` alone, over TypeScript files, with no `lsp` block; then the same with `--json` | exit 0; stdout is one `pass` line each for `config`, `plugin`, `components`, `languages`, `frameworks` and `effects`, `skip  lsp`, and `pass  git` naming git's version and the working tree, each as `<status>  <check padded>  <message>`, and `7 passed, 0 warning(s), 0 failed, 1 skipped`; under `--json`, one object holding those lines as `results` of `check`, `status` and `message`, and `passed`, `warnings`, `failed` and `skipped` |
| CL106 | `aburi doctor` with no config above the working directory; with an unparseable `aburi.json`; with `--config` naming no file; with a config in a directory below the workspace root | exit 1 for the first three, each one `fail  config` line — for the first, that no config was found, so a scan has no language plugin to load; for the others, the message the loader gives — and one `skip` line each for `plugin` to `lsp`; exit 0 for the last, with a `warn  config` line saying what `aburi scan` says of it |
| CL107 | `aburi doctor` whose config lists `languages: ["lang-typescript"]`, the framework `"nestjs"`, `effects: ["effects-prsima"]`, two effects plugins that claim one vocabulary, and a language plugin and an effects plugin whose `init` throws; then one listing no language plugin; then one listing a plugin twice, a plugin whose `engines.aburi` is `>=99.0.0`, one whose `engines.aburi` is no range, and a `pluginOptions` key that names no plugin; then language plugins with a version off the grammar-revision form and no `grammarRevision`, with no `fileExtensions`, and two that claim one extension; then an effects plugin listed under `frameworks` and one claiming its vocabulary under `effects`; then two `frameworkHints` entries deriving one namespace and a `pluginOptions` key naming the first one's plugin | exit 1 the first time, with a `fail  plugin` line for each of the five, each naming its config entry, and the loaded plugins' `pass` lines among them; exit 1 the second, with a `fail  plugin` line carrying CL6's message; exit 0 the third, with one `warn  plugin` line for each of the four; exit 1 the fourth, a `fail  plugin` line for each of the first two, the second an `unexpected error`, `pass` for the other two, then one `fail  plugin` line naming the extension and both; exit 1 the fifth, `fail` for the first entry and `pass` for the second; exit 1 the last, `pass` for the first entry, `fail` for the second, and the `warn  plugin` line `aburi scan` writes for the key |
| CL108 | `aburi doctor` over a workspace holding Python files beside its TypeScript, a component recording `nestjs` with no plugin listed for it, `framework-next` listed with no component or manifest signalling Next.js, and a manifest depending on `@prisma/client` with `effects-prisma` not listed; then a config declaring a component with the language `py` and a framework that names a plugin; then a third-party language plugin whose `languageId` no extension of core's maps to, a component declaring that language and one declaring none, and no plugin for `ts`; then a declared component and a workspace package no component holds whose `package.json` does not parse; then a `pnpm-workspace.yaml` the components do not resolve from, and a declared component whose `package.json` does not parse | exit 0 the first two times, with a `warn` line for each finding naming the plugin Aburi ships for it, and the line `aburi scan` writes for the plugin named as a framework; exit 0 the third, `pass  languages`; exit 0 the fourth, `pass  components` and a `warn  components` line with the line `aburi scan` writes for the manifest; exit 1 for each of the last two, with `fail  components` and a `skip` line each for `languages`, `frameworks` and `effects` |
| CL108a | `aburi doctor` with a local framework plugin providing `elysia` and detecting it through `elysia`: with the root manifest depending on `elysia`; the same with a declared component listing no framework; with nothing depending on it, the plugin detecting `@elysiajs/eden` too; then a plugin providing `elysia` and `eden` and detecting only `elysia`, and one detecting nothing, with nothing depending on either; then a declared component listing `react` whose `package.json` depends on `elysia` and `react` | exit 0 each time, the `frameworks` line: `pass` naming `elysia` the first time; `pass` saying no component records a framework the second, fourth and fifth; a `warn` the third naming the plugin and the packages detection reads, `"elysia" or "@elysiajs/eden"`; and the last a `warn` naming the component, its list `react`, the plugin and `"elysia"` to add, beside the `warn` for `react`, which no loaded plugin provides |
| CL109 | `aburi doctor` with `lsp.enabled` `true` and a server that answers `initialize`, one that answers with an error, one that never answers within `initializeTimeoutMs`, one that exits before it reads a message, one that exits once it has read `initialize`, one whose command is found nowhere, a key no loaded language plugin claims, and no server at all | exit 0 for the first, a `pass  lsp` line naming the server's `serverInfo`; exit 1 for each of the next five, one `fail  lsp` line saying why, the two exits with the first line of their stderr, and the run ending once its lines are written; `warn  lsp` for the last two |
| CL110 | `aburi doctor` outside a git repository, in a repository with no commit, in a sparse checkout, and in a shallow clone; then with a git that cannot be started, one that will not say whether the repository it is in is a working tree, a directory inside a git directory, and a git that will not list the commits | Each exit 0, with one `warn  git` line saying what would stop `aburi diff <base>..<head>`: for a sparse checkout and a shallow clone, and a git that cannot be started, the message it stops with; for a git that will not answer, what git reported |
| CL111 | `aburi watch` over a TypeScript workspace, then a source file added; seven sources written at once, then one removed; a source written while a scan runs; a `.gitignore` written that names a source, then that source and another edited | The first scan writes, removes and prints what `aburi scan` would; after the change, one `↻ 1 file(s) changed: src/b.ts` line on stderr, and a scan whose census counts the new file and whose IR holds its Symbol; the process keeps running. One scan for the seven, its `↻` line naming five in order `and 2 more`, and one for the removal, naming the file; one more scan after the running one, naming that source, and none beyond it; a scan for the `.gitignore` whose IR no longer holds the source, then a scan for the other source alone |
| CL112 | `aburi watch` with `ignore: ["legacy"]` and a `.gitignore` naming `tmp/`, then files written below `node_modules/`, `dist/`, `tmp/` and `legacy/`, into the output directory's IR, component pages and extraction cache, an empty directory made, and then a source file written; `runWatch` with `respectGitignore: false` and a `cacheDirectory` inside the root, then files written into the output directory's IR, pages and `.gitignore` and into that cache, then a source file written | No scan until the source file; the `↻` line of the scan it starts names that file alone, and so does the line of the scan the next source file starts, nothing the scans wrote; the same where no `.gitignore` passes over what the scans write |
| CL113 | `aburi watch --diff` in an output directory holding an earlier `diff.json`, `diff.md` and `diff.full.md`, then a function added; `aburi watch --diff --format json`, then a function added; `aburi watch --diff` with a directory made at `diff.md` after the first scan, then a function added | The earlier report is gone once the first scan is printed, and the first scan writes none; the second writes `diff.md` and `diff.json` and prints `+1 -0 ~0 ↔0 ⤴0` after its census lines and `→ <output-dir>/diff.md` after its artefacts; `diff.json` alone, the glyph line, and no `→` line for it; the second scan's census, then `could not remove the diff Markdown at <output-dir>/diff.md` as a failed scan's error, no `diff.json` left, and the watch goes on |
| CL113a | `aburi watch --diff` over a function of a one-word name, then its file renamed; `aburi watch --graph`, then a source file added, then another | One Symbol moved, and none added or removed; each scan writes the graph view anew and prints its page, the view holding that scan's Symbols, and no scan starts for the view |
| CL114 | `aburi watch`, then `aburi.json` made unparseable, then fixed; `aburi watch` in a repository whose discovered config, in the directory above it, does not parse at the start, then fixed | The scan after the first edit writes nothing and says `Failed to load Aburi config: …` on stderr; the watch goes on, and the scan after the fix completes. The first scan says the same; the fix starts a scan, its `↻` line naming the config by its absolute path, and it completes |
| CL115 | `aburi watch` whose config then sets `output.dir` to `reports`, then a source file written; `aburi watch --config ../shared/aburi.json`, then that file edited; `--config aburi.local.json` beside a `.gitignore` naming it, `--config dist/aburi.json`, and `--config local/config/aburi.json` beside a `.gitignore` holding `local/`, each then edited | The scan after the config edit writes into `reports/`, and the next `↻` line names the source file alone, nothing the scan wrote; the edit to the config outside the workspace root starts a scan, its `↻` line naming the file by its absolute path; each edit inside the root starts a scan, its `↻` line naming the config relative to the root |
| CL116 | `aburi watch` loading an effects plugin from `./plugins/effects.mjs`, then that file edited; the same with `./plugins/a.mjs`, then in one batch `a.mjs` edited and `./plugins/b.mjs` added to the config; the plugin file removed while watching, then restored; `aburi watch --no-md --no-json` and `--concurrency 0`; `aburi watch` sent `SIGINT` | Exit 1 with `The code that extracts the files changed since aburi watch loaded it: … Start aburi watch again to scan with it.`, both times; with the file removed, `… could not be read to tell whether it changed since aburi watch loaded it (…), so this scan did not run. The next change scans again.` under `--no-cache` too, and a scan that completes once it is restored; exit 2 for each invocation, before anything is watched; the process ends on `SIGINT` |
| CL117 | `aburi scan --graph`, then `aburi scan --graph` once a chunk of the first view is no longer written, then `aburi scan` | A last `→` line naming `<output-dir>/graph/index.html` beside `viewer.js` and the data files; after the second, none of the first view's files it did not write; after the third, the second view as it was |
| CL118 | `aburi diff --base … --head … --graph`; then a run with `--graph` that stops before it compares; `aburi scan --graph` and `aburi diff --graph` with `--quiet`, and with `--format json` and `md`; either with a `graph/` Aburi did not write in the output directory | The head's view with each change on its Symbol and the removed Symbols listed apart, and a last `→` line naming its page after the report's; after the second, no graph view; the view written under every flag, with no `→` line under `--quiet`; exit 2 naming the path, the directory and an earlier report as they were |
| CL120 | `aburi watch --config dist/aburi.json`, that config and a source file given a modification time below a millisecond before the watch, then a source file written and given the same times; then the access time of those three set before their modification time, the written file's mode changed, and another source file written | The first written file starts a scan naming it alone; the access times and the mode start none, on Windows too, where the watch sees a file first in other stats than its later events; the other source file starts a scan naming it alone |
| CL121 | `aburi watch` over a source file, then that file rewritten at the same length to declare another function | A scan naming that file alone, whose IR holds the new function and not the old |
| CL122 | `aburi watch` with `ignore: ["legacy"]` over `legacy/a.ts`, then `ignore` dropped from the config, or a `.gitignore` naming `legacy/` emptied, one below the root and one that excludes itself included, and `legacy/a.ts` rewritten while the scan that edit starts runs | After the scan the edit starts, one more naming `legacy/a.ts` alone, whose IR holds what the rewrite declares |
| CL123 | `aburi diff main...HEAD` on a branch whose `main` gained a file after the branch point, with an uncommitted edit; the same with `--base-config base` where the branch point's `aburi.json` ignores a file that neither tip's does; a file the branch renamed with `git mv` and `main` deleted after the branch point, the head read from the working tree and checked out apart; `aburi diff main...feature` with `main` checked out; a merge base whose scan warns, and one whose scan fails; over two refs with no common ancestor, and over a criss-cross history with two merge bases; a git whose `merge-base --all` prints nothing, exits 1 with and without stderr, prints two commits, or dies; a shallow clone; `main...`, `...HEAD`, `main....HEAD` and `a...b..c`; `v1.2.0...v1.3.0` on a linear history | Only the branch's own commits and the edit, `diff.json`'s `base.ref` the merge base's full id and `base.mergeBaseOf` `main`, the file `main` gained reported nowhere; the ignored file added, `base.config` `<short id>:aburi.json`; the file's Symbols moved with rationale `git-rename` both ways; `feature`'s commits read as committed; the warning and the failure each labelled `merge base <short id> of "main" and "HEAD"`, the id said once, the failure's paths `<short id>:<path>`; exit 2 naming the two-dot form, and exit 2 naming both merge bases; exit 2 for each but the last, which exits 1 with git's stderr, none of them after a worktree is made; the shallow refusal, with no merge base asked for; exit 2 for each; `+1 -0`, as with two dots |
| CL124 | `aburi diff HEAD~1..HEAD --annotations` over a commit that removes `gone` and adds a throw to `kept` below it in one file; `aburi diff --base <ir> --head <ir> --annotations` with the default format and under `--format json`; a run without the flag after one with it; `--annotations` on the command line, and `diff --help` | `annotations.json` valid against its schema, naming `HEAD~1` and `HEAD` with their commits, an `api` entry for `kept (function)` at `src/a.ts:1` on the head and a `removed` one for `gone (function)` at `src/a.ts:1` on the base; for the IR files the changed Symbol's entry with no commit on either side, under both formats; the earlier `annotations.json` removed; a `→` line naming it after `diff.md`'s; the flag in the help |
| CL119 | `aburi explain 'kept*' --max-bytes <n>` over three Symbols, `n` exactly what the first two and the line above them take, and one byte less; a file's two Symbols one byte under their first page, at exactly it, and one byte under that page and the line together; a Symbol by its id at `--max-bytes 10`, and the glob at `--max-bytes 1000000`; `--max-bytes 0` and `64kb` | `> ⚠ **The first 2 of 3 Symbols that match "kept*" are shown**, to keep this answer within <n> bytes: …` above the first two pages, and `The first of 3 …` above the first alone; `The first of 2 Symbols in "src/many.ts" is shown**, and it alone is over <n> bytes: explain the others by id, …` above the first, then `… and with this note it is over <n> bytes: …` for the other two; both printed as they are uncapped; exit 2 (§7.3) |
| CL126 | `aburi diff … --fail-on effect-added:db.write` over a pair whose head writes to the database and whose base does not, a pair that comes to the write through a function it calls, an added Symbol that reads; `effect-removed` over a write moved into a helper, and over one gone; both over a write whose client was renamed or that a transaction's client makes now, and over a write to another model; `effect-added:db.wirte`, `effect-added:` | exit 3 naming the first two, each with the effect; exit 0, then exit 3; exit 0, then exit 3; exit 2 naming the id |
| CL127 | `aburi diff … --fail-on middleware-removed` over a guard deleted from an Express route, from one route of a chain, from an app's `use`, from a mount, from a Koa router's prefix, from a Fastify `onRequest` hook, from a tRPC procedure, from an Astro `sequence(…)` and an action, over a `register` of a package's Fastify plugin deleted or handed other options, from a FastAPI parameter, router or `include_router`, a Flask blueprint, a Django pattern and `MIDDLEWARE`, a gin engine, group and route, an axum router's `layer`, from one of a SvelteKit page's form actions; over a guarded endpoint another file registers without the guard; over an `app.use` narrowed to a path, moved to another router or kept only by test code, and a router's guard moved to some of its routes; over a route gone with its guard, a guard added, reordered or renamed, an `app.use` moved to another file, a router's guard moved to each of its routes or to its mount | exit 3 naming the Symbol and the guard for each of the first three groups; exit 0 for the fourth |
| CL128 | `aburi diff … --fail-on route-removed` and `--fail-on route-changed` over a route deleted, one another file registers now, and a mount's path edited from `/v1` to `/v2` over two handlers; each with `--fail-on-scope exported` and with `non-test` over a handler in a test file; over IRs whose Symbols of one `:route` kind record no `routes` in the base, in both, and in neither | `route-removed` exits 3 naming the first and both of the third by the endpoint, `route-changed` 3 naming the two handlers with where each went; the second trips neither; `exported` changes no count, `non-test` leaves the test's out; the warning naming the side, the kind and how many, for each side with none |
| CL129 | `aburi diff main..HEAD` whose base's `aburi.json` sets `diff.failOn: ["removed"]` over a removal, with the head's config as it was, without the gate, with a looser clause, with an added `failOnScope`, and renamed; over a base with no gate and a head with one; with `--fail-on changed`; with `--fail-on removed` and a scope only the head sets; with `--config`; under `non-test` where the head's `testFiles` names the removal's file; where the head's `ignore` and `frameworks` are edited, or its `nameSignatureThreshold`; where the head's `ignore` names the base's file, with `--base-config base` and without; over a repository under a directory whose `aburi.json` has the gate, where the head adds an `aburi.json` without one | exit 3 by `diff.failOn removed (main:aburi.json)` in each of the first five, with the warning in all but the first; exit 3 by the head's; exit 0; exit 3 with no scope applied; the gate of the base's copy of that file; exit 3, with the warning naming `testFiles`; the warning naming both keys, and the one naming the threshold; exit 3 naming the file's Symbols, and exit 0 with the warning; exit 3 by the gate above the repository |
| CL130 | A base config that does not parse, is a symbolic link, or writes an unknown clause, and a head config with a gate; `diff.failOn: ["bogus"]` in the working tree's config, under `aburi diff --base … --head …` and `aburi doctor` | The head's gate, with the warning; exit 2 naming `/diff/failOn/0` with an earlier report left in place; `config` is `fail`, and the other checks run |
| CL131 | `aburi diff <base>..<head>` where a file the head adds parses with a recoverable error, and where a file unchanged between the two does; `--base` / `--head` over the documents of the first, over two that hold one broken text under two paths, and over one that predates `stats.partlyReadFiles` beside one that names two files, none, or predates it too | stderr says one file holds parse errors and names it, `partlyRead` in `diff.json` holds it with `base: null`, and `diff.md` lists it under `## 🧩 Partly read`, the documents read as the refs are; for the unchanged file, each scan's own line alone; nothing for the moved one; the line that says which side has no list and names the two files, and no line otherwise |
| CL99a | `aburi init`, with and without `--with-suggestions`, where a `tsc` on `PATH` exits with code 1 on `--lsp`, as TypeScript 6's does | `lsp: off (ts: tsc, found, but it exited with code 1 before it answered initialize)`, the config's `lsp` block as in CL99, and `lsp install: … typescript` under the flag |
| CL125 | In a directory holding an `aburi.jsonc`: `aburi init`; `aburi init --force`; `aburi init --output aburi.json`, with `--force` or without; `aburi init --output other.json` | exit 2 naming the `aburi.jsonc`; the `aburi.jsonc` overwritten; exit 2 naming the `aburi.jsonc` as the file discovery reads first; the file written |
| CL125a | In a directory holding only an `aburi.json`: `aburi init --output aburi.jsonc`; the same with `--force` | exit 2 naming both files, nothing written; the `aburi.jsonc` written, the `aburi.json` left as it was, and a warning that discovery never reads it now |
| CL125b | `aburi doctor` with an `aburi.json` beside the `aburi.jsonc` it read; with an `aburi.json` there that is a link to itself; with `--config aburi.json` or `--config alt.json` beside an `aburi.jsonc` | `warn` naming the `aburi.json` as one discovery never reads; `warn` with the reason, and the other checks run; no warning |

## 18. Design Decisions

### 18.1 Limiting Status-Class Exit Codes to Three

Only the four values 0 / 1 / 2 / 3. Respects Linux convention while reserving code 3 for the CI gate (`--fail-on`).
Finer-grained exit codes increase the burden on consumers, so they are avoided.

### 18.2 Strict stdout / stderr Separation

To avoid confusion when CI uses `2>/dev/null` or `> result.txt`, all progress and warnings go to stderr.
Only result data (summary / JSON / Markdown) goes to stdout.

### 18.3 Why `--fail-on` Ships from the Start

A CI gate is the feature that delivers the most value at review adoption time. Once "automatically block PRs with dangerous changes" works, Aburi adoption accelerates sharply. Retrofitting it would require rewriting CI configurations, so it is provided from the start.

### 18.4 Why `aburi diff` Uses git worktree

Checking out the base ref would require stashing the current work, risking accidental loss of uncommitted changes. With git worktree, the base can be materialized at a separate path while the head's working directory is preserved, its index included, which is why a diff run from a commit hook does not hand `git worktree add` the index being committed (§6.4.3).

### 18.5 Partial Matching in `aburi explain`

Typing the full id every time is burdensome. Returning candidates on a partial match and disambiguating when there are several is the practical UX.
In the majority of cases without ID collisions there is 1 hit; ambiguity is an explicit error.

### 18.6 Why `aburi vocab` Is a Standalone Subcommand

Vocab is a query target independent of the IR. A standalone `aburi vocab` command has higher discoverability than a flag like `aburi scan --show-vocab` (it also appears on its own in the help output), and it answers without a scan: the question "may this plugin emit that value" is about the config, so it should not cost a walk of the workspace or need a language plugin to parse it.

`who-owns` answers for every vocabulary at once rather than taking one as an argument, because the person asking holds a value read off an IR or a plugin's code, not the name of the list it belongs to; and a value can belong to two (§8.5).

### 18.7 Why Environment Variables Substitute for CLI Flags

In CI / Docker / Makefiles, configuring via env is easier than threading flags through. Standard conventions (`NO_COLOR` / `CI`) are respected, and Aburi-specific envs (`ABURI_*`) are provided as well.

### 18.8 Why Planned Features Are Reserved

Reserving the features of §15 today prevents name collisions and compatibility breaks when they are added later: they are documented, but not implemented. `aburi watch`, `aburi doctor` and `aburi serve`, reserved the same way, now run under the names they were given.

### 18.9 Why the Default Output Directory Is `.aburi/`, and Ignores Itself

`out/` is where tsc's `outDir`, Next.js, Electron Forge and VS Code extensions put build output, so Aburi's artefacts would land beside it, go with a `clean` step, and leave a reader of the tree unsure whose they are. A dot-directory named after the tool says whose it is, as `.next/` and `.turbo/` do. The `.gitignore` inside it keeps the change out of the repository's own files: `aburi init` editing the root `.gitignore` would write outside the files Aburi owns, and would not cover a first `aburi scan` run without it. It is written only into a directory the run creates at the default place, so a `.aburi/` the caller made for files of their own — local plugins, notes — is never given a rule that hides them, and a directory named elsewhere, which may be one whose pages the caller commits, is never given one either.
