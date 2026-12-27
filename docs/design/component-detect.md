# Component Autodetect

The algorithm by which `aburi init` and `aburi scan` (when the config declares no `components[]`) infer logical Components from the physical structure of a monorepo.
If the config explicitly declares `components[]`, it takes precedence over the autodetect result ([`config.md`](./config.md) §6.1).

References:
- [`ir-schema.md`](./ir-schema.md) §4 — Component structure
- [`config.md`](./config.md) §6 / §12 — Component override / autodetect overview

---

## 1. Purpose

Aburi infers "which set of files forms one logical unit (Component)" with zero user input.

This enables:
- `aburi init` to generate `aburi.json` with pre-populated `components[]`
- `aburi scan` to find Components a config does not declare
- Newcomers to get an overview of the workspace structure before writing any config

## 2. Two-stage algorithm

```
1. Workspace root detection
   - Walk upward from the working directory (`--cwd`, when given)
   - Take the first `.git` as root, or the outermost workspace marker when there is none

2. Component extraction
   - Run each detector in parallel from the root
   - Merge and dedupe detection results
   - Fill in id / name / languages / frameworks / publicApi / description via inference rules
```

### 2.1 Workspace root detection

Walk from cwd toward parents. The workspace root is the first directory holding a `.git` git reads as a repository — a git directory, or a file opening with `gitdir: ` that names one, the pointer a linked worktree or a submodule has in its place — by the test discovery applies ([`drop-list.md` §3](./drop-list.md)). A `.git` directory git reads as no repository, such as an empty one, is passed like any other entry. A `.git` file git refuses as a pointer ends the walk with `workspace-git-file-refused` naming it, because git stops there with an error rather than look further up (`fatal: not a git repository: …`), and climbing past it would root a worktree whose pointer has gone stale at the checkout around it: one that does not open with `gitdir: `, names no path, names a directory that is gone or is no git directory, or is larger than the 1 MiB git reads a pointer from. While `GIT_DIR` or `GIT_WORK_TREE` tells git where the repository is, git reads no `.git` on the way up, and the walk passes such a file. Below it, or when the walk reaches the filesystem root without meeting one, the root is the **outermost (closest to the filesystem root)** directory in which any of the following is found:

- `.git`, as above
- `pnpm-workspace.yaml`
- `turbo.json`
- `nx.json`
- `lerna.json`
- `go.work`
- `Cargo.toml` (containing a `[workspace]` section)
- `pyproject.toml` declaring, as TOML parses it, a `tool.uv.workspace` table, a `tool.poetry` table, or a Hatch environment's workspace: a `workspace` table in some `tool.hatch.envs.<env>`, however the keys are written (`[tool.hatch.envs.default]` with `workspace.members = […]`, a quoted env name, an inline table). A file that does not parse marks nothing
- `hatch.toml` declaring a `workspace` table in some `envs.<env>`
- `package.json` (containing a `workspaces` field)
- `.aburi-workspace` (reserved for future use, Aburi-specific marker)

If markers are found at multiple levels, the outer one wins: a sub-project's `package.json` inside a monorepo does not shrink the workspace to that sub-project. The walk does not go past a `.git`, so a repository nested under another marker is a workspace of its own (§11.1).

A working tree whose repository is kept elsewhere, under `GIT_DIR` or with `GIT_WORK_TREE` naming a tree away from the `.git` git finds, has no `.git` at its top. While either variable is set, the CLI asks git for the top with `git rev-parse --show-toplevel`, run in the directory `aburi` runs in, and the walk follows the answer:

- A top that `GIT_WORK_TREE` or `core.worktree` names is a root the walk stops at as it does at a `.git`. The walk meets it as the ancestor of the start whose real path is the top's, however links spell either. A `.git` between the start and the top still stops the walk first: it is a repository of its own, such as the base worktree `aburi diff` checks out under a `TMPDIR` inside the working tree. A start none of whose ancestors is the top, one outside the tree or one reached through a link from outside it, walks as if git had not answered.
- With neither set, which git is asked through `git config --get core.worktree`, git takes the directory it runs in as the top, and so does the walk, unless it meets a `.git` above that directory: a hook exports `GIT_DIR`, and run from a package directory below its `.git`, git's answer is only that package.
- A bare repository has no working tree, and git refuses there as it does outside a repository. The walk then goes on as it would without the variables, and so it does when git cannot be run.

`detectWorkspaceRoot` takes git's answer as `workTree`, `{ top }` or `"start"`, and spawns nothing.

### 2.2 Component extraction

Each detector declares the tools it records and the marker files that mean one of them is in use. It is asked when the workspace root holds one of its markers, or always where it searches below the root (§3.6), and answers with the workspaces it found, each with the members a manifest declares or the search met (§6):

```
detector.detect({ workspaceRoot, tools }) → [
  { tool, manifest?, patterns?, members: [{ root, manifest, name?, publicApi?, frameworks? }] }
]
```

Aburi's own detectors (§3.1) and those a language plugin adds answer through the same contract. All answers are merged, one candidate per directory (§7), and each candidate is then converted into a Component.

## 3. Detectors

### 3.1 JS/TS ecosystem

| Detector | Marker | Workspace extraction method |
|---|---|---|
| pnpm | `pnpm-workspace.yaml` | Resolve the globs in the `packages:` field |
| npm/yarn | `workspaces` in `package.json` | Resolve globs from the array or `{packages: [...]}` |
| bun | Same as above (npm-compatible) | Same as above |
| turbo | `turbo.json` | Treated as a monorepo hint. Actual workspaces come from pnpm/npm detectors |
| nx | `nx.json` + `project.json` | Every directory containing a `project.json` that neither `.gitignore` nor `config.ignore` excludes (§8) |

#### 3.1.1 Glob resolution conventions

- POSIX globs (forward slashes)
- Relative to the workspace root
- **A pattern names a directory that holds the manifest, and is resolved against the manifest**: `p` is matched as `p/package.json` (a trailing slash replaced), and the directory holding each match is the candidate. This is how pnpm and npm resolve these patterns, and the nx detector finds a directory by its `project.json` the same way — though, unlike these patterns, its search does not follow links (below). Three consequences worth stating:
  - `.` and `./` name the workspace root itself, and nothing else. Matched as a directory instead, `.` is a pattern that reaches every directory in the workspace.
  - A literal path names that directory, not its subtree.
  - A matched directory with no manifest is not a package, and is not a candidate.
- A negated pattern (`!packages/legacy`) takes the same transform and removes the package it names
- An empty pattern declares nothing
- **`package.json` is the only manifest recognized.** pnpm also accepts `package.yaml` and `package.json5`, and globs `package.{json,yaml,json5}`; a package declared in either is not detected here, because the manifest is parsed as JSON for the id, name, frameworks and public API. Supporting them is a parser change, not a resolution one.
- **Which resolved directories become Components is §5's rule, not the manager's.** pnpm counts the workspace root as a workspace project unconditionally — *"The root package is always included, even when custom location wildcards are used"* — and a pattern naming it changes nothing for pnpm. Here it does: the root is a Component when a pattern names it, and otherwise only through §5's no-detector fallback. A root Component's `roots: ["."]` contains every other component's root, so making one unconditionally would give every workspace a component whose census covers the whole tree.
- **Links are followed**, as pnpm and npm follow them: `pnpm ls -r` lists a package reached through a directory link at the link's path as well as at its own. A pattern matching such a link makes the package at the link's path a candidate, and so a Component. Discovery does not follow links (§8), so that Component owns no scanned file and shows as a `0` row in the workspace table — the same report §12 gives any component that fails closed. The nx detector's search for `project.json` does not follow them (§8)
- **A wildcard does not match a name that starts with a dot**, as pnpm's and npm's resolution does not: `packages/*` passes over `packages/.template`, while a pattern that spells the dot (`.github/actions/*`) reaches `.github/actions/deploy`. Discovery and the nx detector's search for `project.json` walk dot directories (§8), so a package such a pattern does not declare is not a Component even where its files are scanned, unless another detector finds it: with `nx.json` present, `packages/.template/project.json` makes `packages/.template` a Component whatever `packages/*` says, because the detectors' results are merged
- **A package whose directory has no Document spelling is not a candidate.** A name holding a backslash, or a top-level name opening with one ASCII letter and `:` (`a:pkg`), cannot be a `roots` entry ([`ir-schema.md`](./ir-schema.md) §14 #10), so the package is neither a Component nor on `managers[].roots`, for the nx detector as for these patterns. It is not outside the workspace either, so detection does not stop: the rest of the workspace is detected and scanned. Detection reports the package instead — the tool, the manifest of the detector that found it, the directory and the segment to rename, both as spelled on disk — and `aburi scan` (exit 3) and `aburi init` (exit 0) name it on stderr ([`cli-spec.md`](./cli-spec.md) §5.8). Discovery lists the package's files as ones it cannot name only when a language plugin claims one of them, so without that report a package holding just its `package.json` and a README would leave no trace. Its pattern did name a package, so it is not one that named none (§5). A root `relative` gives as absolute is the other thing — a package on another Windows drive, which is outside — and is refused as `..` is; and a root under `..` is refused whatever its name, since a backslash or a drive further down does not bring it inside
- Maximum depth of `**` is 10 (to avoid false positives)
- A path matching multiple globs counts as a single entry
- Anything under `node_modules/` is always excluded

Aburi's own detectors are these. Those of §3.2–§3.5 are a language plugin's to add, through the contract of §6, beside the plugin that reads the language; the tables say what such a detector is expected to read.

### 3.2 Go ecosystem

| Detector | Marker | Workspace extraction method |
|---|---|---|
| go | `go.work` | The directories its `use` directives name, in a line or a block, each holding a `go.mod` |
| go | `go.mod` at any depth, where no `go.work` is at the root | Every `go.mod` the search of §3.1's nx detector finds, honouring `.gitignore` and `config.ignore` as it does and passing over `vendor`, `testdata`, `node_modules` and directories whose name starts with `_`; the root's among them where it is a module (§3.6). One below the root that the go tool would refuse is passed over with a warning (§6.2), while one that is there and cannot be read ends detection (§7) |

`@aburi/lang-go` answers both ([`lang-go.md`](./lang-go.md) §6), naming each member by its `go.mod`'s `module` path. Without a `go.work`, a `go.mod` below another module's root starts a module the root's does not hold, so each is a Component; a standalone `go.mod` at the root is a single module = a single Component. A `go.work`, a `go.mod` it uses or a root `go.mod` with a quote or a block left open fails the detection with `workspace-detector-failed`, naming the file and the line.

### 3.3 Rust ecosystem

| Detector | Marker | Workspace extraction method |
|---|---|---|
| cargo | `Cargo.toml` with `[workspace]` | The directories holding a `Cargo.toml` that `members` matches, less those `exclude` matches, resolved as §3.1.1 resolves pnpm's patterns; the root too when it declares `[package]`, and not when it only declares the workspace |
| cargo | `Cargo.toml` at any depth, where none at the root declares a `[workspace]` | Every `Cargo.toml` that declares a `[package]`, found by the search of §3.1's nx detector, honouring `.gitignore` and `config.ignore` as it does and passing over `target` and `node_modules`; the root's among them where it is a package (§3.6). A manifest there that Cargo would refuse is passed over with a warning (§6.2), while one that is there and cannot be read ends detection (§7) |

`@aburi/lang-rust` answers both ([`lang-rust.md`](./lang-rust.md) §6), naming each member by its `package.name`. A root `Cargo.toml` that does not parse, or whose `workspace.members` or `workspace.exclude` is not a list of strings, fails the detection with `workspace-detector-failed`, naming the file and the line and column or the key; one that cannot be read names the file and the reason. A standalone `Cargo.toml` at the root is a single crate = a single Component.

### 3.4 Python ecosystem

| Detector | Marker | Workspace extraction method |
|---|---|---|
| uv | `pyproject.toml` with `[tool.uv.workspace]` | The directories holding a `pyproject.toml` that `members` matches, less those `exclude` matches; the root too when it declares `[project]`, and not when it only declares the workspace |
| hatch | `pyproject.toml` with `[tool.hatch.envs.<env>.workspace]`, or `hatch.toml` with `[envs.<env>.workspace]` | Every environment's `members` (each a path, or a table naming one with `path`), less its `exclude`, read from both files |
| poetry (multi-project) | Two or more `pyproject.toml` files with a `[tool.poetry]` table, at any depth (§3.6) | The search of §3.1's nx detector, honouring `.gitignore` and `config.ignore` as it does, and passing over virtual environments (`.venv`, `venv`, `.tox`, `.nox`, `site-packages`) and `node_modules`; one such project is no workspace, and a `pyproject.toml` it finds that does not parse is passed over with a warning (§6.2), while one that is there and cannot be read ends detection (§7) |
| python | A `pyproject.toml` with a `[project]` or `[tool.poetry]` table, at any depth (§3.6) | The root alone where it declares one, else every such project the same search finds; less the `poetry` detector's members; none where the root declares a uv or Hatch workspace, whose members are the whole set |

Python workspace standards are fragmented, so multiple detectors exist. `@aburi/lang-python` answers all four ([`lang-python.md`](./lang-python.md) §6), naming each member by its `project.name`, or `tool.poetry.name` where a Poetry project declares no `[project]`. A `pyproject.toml` or `hatch.toml` at the root that is not TOML that parses ends detection naming the file, the line and the column; one that cannot be read names the file and the reason; one whose workspace keys are not tables and lists of strings names the file and the key, quoted as TOML quotes it. Its patterns are resolved as the pnpm detector resolves its own (§3.1.1), and its search is the nx detector's: `@aburi/core` exports both, `resolveMemberPatterns` and `findWorkspaceManifests`, for any language plugin's detector. `findWorkspaceManifests` never enters `node_modules`, whatever a detector asks it to ignore, since an installed package is no member.

### 3.5 Others

| Manager | Marker | Notes |
|---|---|---|
| Lerna | `lerna.json` | Overlaps with npm/yarn detection |
| Bazel | `WORKSPACE` / `WORKSPACE.bazel` / `MODULE.bazel` | Extract workspaces from BUILD files |
| Maven | `pom.xml` with `<modules>` | Parent project + modules |
| Gradle | `settings.gradle(.kts)` with `include(...)` | Included projects |
| Elixir | `mix.exs` umbrella project | Everything under `apps_path` |
| Composer | `composer.json` (when using composer/installers) | Not generalized; deferred |

Aburi itself implements the JS/TS detectors of §3.1 and no other. A workspace of another manager is detected once a loaded language plugin declares a detector for it (§6); until then its directories are no candidates, and the workspace reaches §5's fallback unless a JS/TS manifest declares packages in it.

### 3.6 Projects no file at the root declares

Go, Cargo, Poetry and Python projects may sit anywhere in a repository with nothing at its root to say so: `services/api/go.mod` beside an npm workspace, or two Poetry projects under `services/` and nothing else. Their detectors therefore search whatever the root holds (`search`, §6.1), so what is a Component does not turn on whether a `go.mod` or a `poetry.lock` happens to sit at the root.

A root that is a project itself is a member like any other under Go and Cargo, which build each module and package on its own. A Python root that declares a project holds the ones below it, as a library holds its examples, and is the one member, named by its manifest and recording its frameworks, unless uv, Hatch or Poetry says otherwise.

What such a search finds declares nothing about the rest of the repository, so the rest is not taken for no one's: where every candidate was found by a search and the root is not one of them, the workspace root is a Component too as long as a file in a language of §4.4's table lies below none of them, with the `languages` of those files alone, counted at every depth. Go services under `services/` beside a TypeScript application at the root give a Component each and one for the application; two Poetry projects and a README give two. Beside a workspace a file does declare, such as npm's, the root is what that file makes it, and the files no Component holds are reported instead (§6.5).

## 4. Inference of Component fields

Mapping from each workspace to a Component.

### 4.1 `id`

Priority order:
1. `package.json#name` (JS/TS): fold the scope into the name and kebab-case the result (`@scope/billing` → `scope-billing`)
2. `project.json#name` (nx): the project name, for a directory that has no `package.json`
3. `package.name` in `Cargo.toml` (Rust)
4. `project.name` in `pyproject.toml` (Python)
5. The `module` path in `go.mod` (Go): its last element, or the one before a major version's `/vN` suffix (N ≥ 2), kebab-cased: `github.com/acme/billing/v2` → `billing`, `example.com/my_service` → `my-service`
6. Kebab-case the trailing segment of the workspace directory's full path

This is a priority over **sources**, not a single source: neither a manifest that carries no `name` nor one whose `name` yields no id is an answer, and the next source is asked before the directory name is. `@scope/` is a name §4.2 can use and §4.1 cannot, so a Component can take its `id` and its `name` from different manifests.

A directory that several detectors claim is described by all of their manifests at once (§7), and they are read in this order — by filename, so the order the detectors happened to run in cannot move an id. Two manifests of one filename, which only detectors reporting different files for one directory give, are read in the order of their paths, then of the tools that reported them. The `package.json` under a candidate's root is read whether or not a detector reported it: a directory holding one is an npm package however it was found, and nx reports only `project.json`. Aburi reads the name of a `package.json` or `project.json` itself; the name in any other manifest is the one the language plugin's detector read from it and handed over with the member (§6.2), since only the plugin parses its language's manifests. A member handed over with no name gives none, and the next source is asked.

The scope is folded in rather than discarded because it is the part of a published name that already tells two same-named packages apart, and the collision rule below cannot: in the usual layout every package sits directly under `packages/`, so `@alpha/utils` and `@beta/utils` collide on `utils` and suffix alike to `utils-packages`.

The fold is over the *bare* name's id, not over the raw string: `@acme/---` yields the empty id and aborts as the rule below says, rather than kebab-casing to the scope alone and giving every unusable name in one scope the same silent id. It also erases the namespace boundary, so `@foo/bar-baz`, `@foo-bar/baz` and an unscoped `foo-bar-baz` are one id where the first two were distinct; that is a collision like any other and the rule below resolves it.

On collision (multiple workspaces yielding the same id) → append the parent directory name as a suffix (`billing` → `billing-apps` / `billing-packages`). Where that is still not enough — `team1/shared/pkg` and `team2/shared/pkg` both suffix to `pkg-shared` — the suffix takes one more step up the path for every id still shared, until each is unique or its root has no more ancestors (`pkg-shared-team1` / `pkg-shared-team2`). A suffix that lands on another, already-unique id puts that id in the next round too, so it moves as well. What is left after the path runs out — two roots whose ancestor segments all kebab-case to nothing, or a group in which every member has consumed its whole path — takes a short hash of `roots[0]` **appended to the id it reached** (`utils-packages-b9b98f98`), every member of the group included. A root with no ancestors at all, `.`, is only in that position when the collision outlasts every other member's path too: `.` against `packages/foo` resolves to `app` / `app-packages` with no hash.

Two things this does and does not promise, because the difference is the whole point of the rule:

- **It never reads a component's position.** The suffix is built from that component's own base id and `roots[0]`, and how far up the path it goes is decided by the *set* of ids in contention — not by the order the components arrive in, and not by which of them sorted first. The positional `-2`, `-3`, … counter it replaces did exactly that: adding `@alpha/utils` ahead of `@beta/utils` and `@gamma/utils` demoted both of them by one, and since the id keys `Symbol.component`, both `Dependency` endpoints and cross-revision comparison, a single new package read downstream as every component having been replaced.
- **It does not promise an id never moves.** A package that arrives claiming an id already in use moves whoever holds it: adding `packages/x` named `shared-libs` takes `team/libs/shared` from `shared-libs` to `shared-libs-team`. What has changed is the reach of that — before, *any* package under the same parent renumbered its neighbours; now only a package contending for the same id moves anything, and components elsewhere in the tree are untouched.

Hash suffixes separate a group by digest rather than by construction, so uniqueness is checked once on exit. A duplicate that survives — no run has produced one — aborts with `component-id-collision-unresolved` rather than being handed back: `aburi init` writes `components[]` without building an IR, so the §14 #2 uniqueness invariant would not be the one to catch it.

Kebab-casing decomposes the name first (Unicode NFKD) and drops the combining marks, so an accented letter gives its base letter and a full-width one its ASCII form: `café-app` → `cafe-app`, `Ünïcode` → `unicode`. A letter that has no decomposition into ASCII (`ø`, `日`) is a separator, as punctuation is.

The result must satisfy `aburi.ir.v1.json#/$defs/ComponentId`. A name with no ASCII letter or digit left, such as a directory named `日本語プロジェクト`, yields no id. At the workspace root the id is then `root`: that directory is named by whoever checked it out, and a repository described as one Component has nothing else to be told from. A manifest name with none, such as `日本語`, gives `root` there for the same reason, the directory's name notwithstanding. `name` keeps the manifest's or the directory's own (§4.2). Anywhere else detection aborts with `invalid-component-id` naming the manifest or directory it came from, since the directory is the repository's to rename and `root` would be the wrong word for it. Declare the component explicitly in `aburi.json` `components[]` to override the derivation.

### 4.2 `name`

Priority order:
1. Full name from `package.json#name` (including the scope, e.g. `@scope/billing`)
2. The `name` field of other manifests, in §4.1's order
3. The trailing segment of the workspace directory as-is

At the workspace root that segment is `root` where it holds no letter or digit of any script: the root of a filesystem, which has no name, and a directory such as `@`, which tells a reader nothing and which git gives no worktree, so that no base checkout could repeat it ([`cli-spec.md`](./cli-spec.md) §6.4).

### 4.3 `roots`

A single element: the detected workspace path.
POSIX path relative to the workspace root.

### 4.4 `languages`

Shallow-scan each component's subtree (up to 3 directory levels below its own root) and tally extension frequencies, over the files the workspace has not excluded — see §8. Include the language id for each extension that reaches the threshold: at least 10 files, and at least 5% of the files counted. A Component in which none does, too small for any language to reach the threshold, is given every language it holds, sorted by id: a uv member of three `.py` files is `["py"]`, and one of eight `.ts` and nine `.py` files is `["py", "ts"]`, so that `aburi init` proposes a plugin for each and neither language's files go unread. Naming only the most frequent would leave the others unread and flip as files are added. One that holds no file of a language in the table is given `["ts"]`, since the schema keeps `languages` non-empty. Detection lists the Components given languages either way apart (`languageFallbacks`), so that `aburi doctor` warns only of a language the census named by its threshold, and those of them that hold no such file (`withoutLanguage`), whose `ts` `aburi init` says is a default.

The census counts every extension in the table below, whether or not a lang plugin claims it. That is deliberate and is the point of the paragraph after next: the field answers "what is this component written in", not "what did this run parse", and `aburi init` has to answer it before any plugin is resolved. A file too large for `maxFileSizeBytes` counts for the same reason.

**Minority-language files below the threshold** are handled as follows:

- Not included in `Component.languages[]` (autodetect lists primary languages only)
- However, if the corresponding lang plugin is enabled, those files are still scanned normally and Symbols are extracted
- "Symbols in a language not listed in `Component.languages`" is normal (e.g., a mostly-TS component containing a few `.py` scripts with the py plugin enabled)
- Files in a language with no corresponding lang plugin are not scanned and count nowhere, as in §6.5, and warn of nothing below the same threshold, counted over the Component's files at every depth

The role of `Component.languages[]` is to indicate "the primary languages needed to understand this component". It is independent of the Symbol extraction scope.

Extension mapping:

| Extension | language id |
|---|---|
| `.ts`/`.mts`/`.cts` | `ts` |
| `.tsx` | `tsx` |
| `.js`/`.mjs`/`.cjs` | `js` |
| `.jsx` | `jsx` |
| `.vue` | `vue` |
| `.svelte` | `svelte` |
| `.py` | `py` |
| `.go` | `go` |
| `.rs` | `rs` |
| `.java` | `java` |
| `.kt`/`.kts` | `kt` |
| `.scala` | `scala` |
| `.rb` | `rb` |
| `.php` | `php` |
| `.cs` | `cs` |
| `.swift` | `swift` |
| `.ex`/`.exs` | `ex` |

This mapping is not fixed: it can be reverse-derived from the `fileExtensions` each language plugin declares ([`lang-plugin.md`](./lang-plugin.md) §4.1).

### 4.5 `frameworks`

Detect known frameworks from dependency manifests:

| Source | Detection pattern → framework id |
|---|---|
| `package.json` `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies` | `@nestjs/core` → `nestjs` |
| Same as above | `next` → `nextjs` |
| Same as above | `@react-router/dev` → `react-router` |
| Same as above | `@remix-run/dev` → `remix` |
| Same as above | `react` → `react`, with or without `react-dom`, so a React Native app and a package of hooks count |
| Same as above | `vue` → `vue` |
| Same as above | `express` → `express` |
| Same as above | `fastify` → `fastify` |
| Same as above | `koa` → `koa` |
| Same as above | `hono` → `hono` |
| Same as above | `astro` → `astro` |
| Same as above | `svelte` → `svelte` |
| Same as above | `@sveltejs/kit` → `sveltekit` |
| Same as above | `solid-js` → `solid` |
| Same as above | `@trpc/server` → `trpc` |
| Same as above | `nuxt` → `nuxt` |
| Same as above | `nitropack`, `nitro` → `nitro` |
| `go.mod` | `github.com/gin-gonic/gin` → `gin` |
| Same as above | `github.com/labstack/echo` → `echo` |
| Same as above | `github.com/gofiber/fiber` → `fiber` |
| `Cargo.toml` `[dependencies]` and `[dev-dependencies]`, by the name each is published under | `axum` → `axum` |
| Same as above | `actix-web` → `actix` |
| Same as above | `rocket` → `rocket` |
| Same as above | `warp` → `warp` |
| `pyproject.toml` deps | `django` → `django` |
| Same as above | `fastapi` → `fastapi` |
| Same as above | `flask` → `flask` |

Peer and optional dependencies count because a package that extends a framework, such as an Express middleware or a library of React hooks, lists it there and its files are written against it all the same.

The list is owned by the Aburi core, and a framework plugin extends it with `provides.frameworkDetection` ([`extension-vocab.md`](./extension-vocab.md) §3.6): each entry maps a `package.json` dependency to one of the plugin's own `provides.frameworks[]` (`elysia` → `elysia`). The core's entries are read first and a plugin's never replace them: an entry for a dependency the core maps to the same id adds nothing, and one for a dependency the core, or another loaded plugin, maps to another id refuses the plugin at startup, naming both. The table holds only the plugins the config loads, so `aburi init`, which runs before any plugin is configured, reads the core's entries alone, and a Component declared in `aburi.json` records the `frameworks` it lists, whatever its dependencies ([`config.md`](./config.md) §6.1).

Detected frameworks are **only recorded in `Component.frameworks[]`**; the corresponding plugin is not auto-enabled ([`config.md`](./config.md) §15.1). What is recorded limits the plugins that are enabled: a file of a Component that records frameworks is not handed to a framework plugin that provides only frameworks this table, with the loaded plugins' entries, maps to and none the Component records (`nextjs`, `react-router` and `remix` each implying `react`, `nuxt` `vue` and `nitro`, `sveltekit` `svelte`, and each framework a loaded plugin's entry `implies`, [`extension-vocab.md`](./extension-vocab.md) §3.6), so a monorepo's API package is not classified by the React plugin its front end needs ([`lang-plugin.md`](./lang-plugin.md) §5.2.1). Under a `package.json` nested below the Component's root, one no workspace lists, the frameworks this table maps that manifest's dependencies to decide instead. One that declares no dependency, written only to set `"type"`, decides nothing, and what is above it does. The rows for `go.mod`, `Cargo.toml` and `pyproject.toml` are the language plugins' to record: a detector hands each member's frameworks over with it (§6.2), and they are recorded beside the ones its `package.json` gives. Those ids are not in this table, and stay out of it when the detector's manifest lists them (§6.1), so a plugin providing one of them is never left out by this rule; a Component that records one still leaves out a plugin whose frameworks the table maps and the Component does not record, as any other recorded framework does.

### 4.6 `publicApi`

Read the paths `package.json` names:

```jsonc
// packages/sdk/package.json
{
  "exports": {
    ".": "./src/index.ts",
    "./client": "./src/client.ts"
  }
}
```

→

```jsonc
{
  "roots": ["packages/sdk"],
  "publicApi": ["packages/sdk/src/client.ts", "packages/sdk/src/index.ts"]
}
```

Every string target of `exports`, through conditions and arrays, and `main`, `module`, `types` and `typings` are read, whether or not `exports` is present; the entries are their union, deduplicated and sorted.

Each value is a path relative to the package directory, and its entry is that path written from the workspace root, as `roots[]` and every Symbol id are: the component's root, then the value in one spelling. That spelling is NFC, with no leading `./` however often it repeats, and no `.` or empty segment inside it, so `././src/index.ts`, `./src/./index.ts` and `src//index.ts` in `packages/sdk/package.json` are all `packages/sdk/src/index.ts`. A package at the workspace root (root `.`) adds no prefix: its entry is `src/index.ts`.

A target under a key with a `*` in it (`"./*": "./src/*.ts"`) is a subpath pattern, whose `*` Node.js replaces with any text, slashes included: `lib/deep/b` reaches `./src/deep/b.ts`. A glob's `*` stops at a slash, so the entry is written as one that does not: `src/**/*.ts`, `src/*/**/index.ts` for `./src/*/index.ts`, and the two of `src/lib-*.ts` and `src/lib-*/**/*.ts` for `./src/lib-*.ts`, whose `*` is part of a name. A `*` anywhere else is left as it is written.

A key whose every value is `null` keeps a subpath private that a pattern would open: Node.js takes the closest key, the one with the most text before its `*`. Each file a pattern leads such a subpath to is written as a `!` entry ([`ir-schema.md`](./ir-schema.md) §4): `{ "./*": "./src/*.ts", "./secret": null, "./internal/*": null }` gives `!src/secret.ts`, `!src/internal/**/*.ts` and `src/**/*.ts`. No `!` entry is written where a pattern that does not lead to the subpath gives files at the same place, as `"./internal/api/*": "./src/internal/api/*.ts"` does under the last key, since the entry would take those out as well; the files the key blocks then read as public.

These values contribute no entry:

- the package directory itself: `""`, `"."`, `"./"`, `"./."`. `"main": "./"` is a legal npm value (it resolves to `./index.js`), and `"./": "./"` is the folder-mapping form of `exports` that Node accepted before subpath patterns
- any other directory, which is a value whose last segment is empty or `.`: `"./lib/"`, `"./lib/."`, or the target of a folder mapping such as `"./lib/": "./lib/"`
- an absolute path (`"/"`, `"/dist/index.js"`), one whose first segment reads as a Windows drive (`"C:/dist/index.js"`, `"a:index.js"`, though `"ab:index.js"` is kept), or one holding a `..` segment, even `"./src/../index.js"`, which stays inside the package: an entry is the value's own spelling, never a path resolved from it
- a value holding a backslash, which a Document cannot spell ([`ir-schema.md`](./ir-schema.md) §14 #10)
- a value that is not a string, such as `"main": 42`

An entry is the file the manifest names, not a file a resolver would find for it. `index.js` inside a directory is Node's lookup, and a folder mapping exports whatever the directory holds at the time; neither is a path the manifest wrote. An empty entry in particular would be no glob at all, and the schema refuses it.

Detection reports every string value on that list beside the Components, by component id and then in the order its manifest holds them, naming the component, the manifest, where in it the value sits (`main`, or a place in `exports` such as `exports["./lib/"]` or `exports["."]["import"][0]`), the value and which of the cases above it is. A value that fits more than one case is reported under the first that applies, in this order: an absolute path, the package directory, another directory, a first segment that reads as a drive or a backslash, then a `..` segment. So `"/lib/"` is an absolute path, `"../"` and `"C:/"` are directories, and between a drive and a backslash the backslash wins only when it sits in the first segment itself: `"C:\\x"` is a backslash, `"C:/..\\x"` a drive. `aburi scan` writes one line on stderr for each ([`cli-spec.md`](./cli-spec.md) §5.6), since a value that gives no entry otherwise leaves the IR looking like that of a package that declared nothing. A value that is not a string is not reported: `null` is how `exports` keeps a subpath private, read as above, and a number names no path at all.

An entry names what the manifest writes, which is often built output the workspace does not hold (`packages/sdk/dist/index.mjs`) and no Symbol lives in. `aburi scan` therefore writes, in place of an entry that names one file and no file the scan read, the source that file is built from where that is a file the scan read, found as a call into the package by its name finds it ([`call-resolution.md`](./call-resolution.md) §4.4.1, step 2): the source the language plugin's build configuration says, else the first of the places such sources are commonly kept. So `types: ./dist/index.d.mts` and `default: ./dist/index.mjs` over `src/index.ts` give the one entry `packages/sdk/src/index.ts`. The same holds for a `publicApi` entry a configured Component declares. An entry that is a glob or a Symbol id, one naming a file the scan read, and one whose sources the scan read none of, are written as they stand. The names each of those files exports are then read into `publicModules` ([`ir-schema.md`](./ir-schema.md) §4.1).

If no value gives an entry, the `publicApi` key is **omitted** — it is Class B under [`ir-schema.md`](./ir-schema.md) §1.1, so "no public surface declared" is spelled as an absent key, never as `[]`. `frameworks` follows the same rule; `description` is Class A and is written as an explicit `null` when detection has nothing to put there.

Every other language's public API is its language plugin's to infer, since only the plugin knows what its language exports: a detector hands each member's entries over with it (§6.2) — globs or Symbol ids, written from the workspace root as these are — and they are added to the entries read here, the union written sorted and once. An entry a plugin hands over is none of the values above, so it is never reported as one that gives no entry; one the IR could not hold fails the detection instead (§6.2).

## 5. Single project (non-monorepo)

If no detector hits, the workspace root is treated as **a single Component** (where only a search does, it may be one beside what was found, §3.6):

```jsonc
{
  "id": "<inferred from package.json name>",   // or the workspace root's directory name, or "root" (§4.1)
  "name": "<same as above>",
  "roots": ["."]
}
```

This lets Aburi work even for the smallest single-project setups (e.g., a standalone TypeScript repository).

**"No detector hits" means no candidate directory, not no marker.** A manifest that parsed and declared no package reaches the same fallback, and there are two ways to get there:

- A `pnpm-workspace.yaml` whose `packages:` field is absent or empty, or a `package.json` with no `workspaces`. pnpm reads the first the same way — *"If the `packages` field is omitted, only the root package is included in the workspace"* — and an empty list identically, so the whole repository as one Component is the right answer.
- Patterns that matched nothing: a mistyped pattern, a monorepo with no packages in it yet, or packages whose manifest is one §3.1.1 does not recognize. The whole repository becomes one Component, which is the wrong answer for a workspace that declared packages — so detection reports it and `aburi scan` and `aburi init` name it on stderr. One entry **per manifest**, not per manager: `pnpm-lock.yaml` beside a `package.json#workspaces` makes both manifests spell `pnpm`, so the manifest path is what identifies the file to open and what orders two reports. The IR itself keeps no trace a reader can act on: `workspace.managers[].roots` is empty, which is also what a turbo co-marker writes on purpose.

A workspace whose only packages sit in directories with no Document spelling (§3.1.1) reaches the fallback as well, since none of them is a candidate. Its patterns did name packages, so they are not reported as patterns that named none; each package is reported instead, and `aburi scan` and `aburi init` follow those lines with the fallback's, worded `No other workspace package was found` since one was.

A third shape does not reach the fallback at all. A `packages:` or `workspaces` that is present and is **not a list of strings** — a trailing colon making the entry a map, a bare scalar, a number in the list — is refused with `workspace-manifest-malformed` naming the manifest and the entry. pnpm refuses all three itself, the remedy differs from a dead pattern's (write it as a list, rather than fix the pattern), and filtering the element away quietly would put every package the manifest meant to declare on the fallback with nothing said. A `pnpm-workspace.yaml` that holds a list or a scalar where its mapping of settings belongs is refused the same way, naming the manifest and what it holds, as pnpm refuses it; an empty one declares no package, for pnpm as here. A misspelt key (`package:`) is read as pnpm reads it, as a setting neither knows, so it declares nothing either.

## 6. Detector contract

Every detector, Aburi's own (§6.3) and a language plugin's, is declared by the tools it records and the markers that mean one of them is in use, asked only when the workspace root holds a marker or the detector searches below it, and answers with plain data that Aburi checks and merges. Detection is the same pipeline whoever answers.

### 6.1 Declaring a detector

A language plugin declares its detectors in its manifest ([`extension-vocab.md`](./extension-vocab.md) §3.7):

```jsonc
"provides": {
  // …
  "workspaceDetectors": [
    { "tool": "uv", "markers": ["pyproject.toml"], "frameworks": ["django", "fastapi", "flask"] },
    { "tool": "poetry", "markers": ["poetry.lock", "pyproject.toml"], "search": true }
  ]
}
```

- `tool` is what `workspace.managers[].tool` records for the workspaces the detector finds, matching `^[a-z][a-z0-9-]*$` as that field does.
- `markers` are file names, at least one: the detector is asked about the tool only while the workspace root holds an entry by one of them. A marker is a name in the root directory, not a path or a glob, so it holds no `/`, `\` or glob metacharacter (`*`, `?`, `[`, `]`, `{`, `}`) and is not `.` or `..`. What the file says is the detector's to read: `pyproject.toml` marks a uv workspace only when it holds `[tool.uv.workspace]`, and the detector answers no workspace when it does not.
- `search`, `true` where the detector looks for the tool's projects below the root (§3.6), has it asked about the tool whatever the root holds. Absent or `false`, the markers decide.
- `frameworks` lists the ids the detector can record on a member (§4.5), each once and matching `^[a-z][a-z0-9-]*$`. A Component declared in the config that lists one is then known to name a framework, and draws no warning that it names nothing ([`config.md`](./config.md) §6.1). It limits nothing: an id a detector hands over is recorded whether or not its manifest lists it.
- Only a `type: lang` manifest declares detectors. A workspace is the unit a language's own toolchain builds, and the plugin that parses the language is the one that can read its manifests.
- One source records each tool. Aburi's own detectors record `bun`, `npm`, `nx`, `pnpm`, `turbo` and `yarn`, and a plugin declaring one of those is refused at startup, as is a plugin declaring a tool another loaded plugin declares, and a manifest declaring one tool twice. Which plugin's answer a tool's roots come from is then never a question of load order.
- Markers do not move the workspace root. §2.1's walk runs before the config that loads plugins is read, so it knows only the markers it lists.

### 6.2 Asking a detector

```ts
interface LanguagePlugin {
  // …
  detectWorkspaces?(ctx: WorkspaceDetectionContext): Promise<readonly DetectedWorkspace[]>
}

interface WorkspaceDetectionContext {
  workspaceRoot: string            // absolute
  tools: readonly string[]         // the declared tools whose markers the root holds, or that search, in the manifest's order
  respectGitignore: boolean        // config.respectGitignore, true when absent (§8)
  configIgnore?: readonly string[] // config.ignore, whose directories a search passes over (§8)
  log: Logger                      // where the detector says what it passes over
}

type DetectedWorkspace = DeclaredWorkspace | SearchedWorkspace

interface DeclaredWorkspace {
  tool: string                     // one of ctx.tools
  manifest: string                 // the file declaring the members, from the workspace root: "Cargo.toml"
  patterns?: readonly string[]     // the member patterns that file declares, as written (§5)
  members: readonly WorkspaceMember[]
}

interface SearchedWorkspace {      // projects no file declares, which a search found (§3.6)
  tool: string                     // one of ctx.tools
  manifest?: never
  patterns?: never
  members: readonly WorkspaceMember[]
}

interface WorkspaceMember {
  root: string                     // the member's directory from the workspace root; "." for the root itself
  manifest: string                 // the member's own manifest from the workspace root: "crates/core/Cargo.toml"
  name?: string                    // the name that manifest declares (§4.1, §4.2)
  publicApi?: readonly string[]    // globs or Symbol ids, written from the workspace root (§4.6)
  frameworks?: readonly string[]   // the framework ids its dependencies record (§4.5)
}
```

A plugin is asked once per detection, with every tool whose markers the root holds or that searches, and answers with each workspace it found: none, for a marker whose contents declare no workspace or a search that found no project. One with neither a `manifest` nor a member says no more than none, and records no manager. Detection runs whenever a command needs `workspace.managers[]`, so `aburi scan` asks whether or not the config declares `components[]`. It runs before any plugin's `init`, and `aburi init` asks with no `init` at all, so a detector depends on nothing `init` sets up and releases whatever it opens before it returns (§6.4). Every detector of a run is asked at once.

`aburi init` runs no scan and loads no config, so it asks the language plugins its catalog names that are installed at the workspace root, where a scan would load them from ([`cli-spec.md`](./cli-spec.md) §4.3). The Components it writes into `components[]` are the ones every later scan reads, so a workspace only a plugin's detector knows has to be found there. An install it cannot load is the scan's to refuse: `aburi init` asks no plugin's detector then, and warns that the Components it writes may leave such a workspace out.

`log` is where a detector says what it passes over without ending detection, such as a manifest its search finds that does not parse: a warning `aburi scan` and `aburi init` print, and `aburi doctor` lists under `components`. An import resolver that searches for the same manifests ([`lang-plugin.md`](./lang-plugin.md) §4.8) meets the same fault, and `aburi scan` prints a warning it repeats word for word once. What makes the workspace unreadable is a rejection instead, which ends detection (below).

`name`, `publicApi` and `frameworks` are what Aburi cannot read itself (§4.1, §4.5, §4.6): only the plugin parses its language's manifests. Everything else about a member is Aburi's to decide, as it is for its own: `languages` from the census (§4.4), and the id and the name in §4.1's order across every manifest at the directory.

A member is a candidate on the terms of §3.1.1:

- Its `root` is spelled as the IR spells a root: `.` and empty segments are dropped, so `./crates/core/` is `crates/core` and `./` is `.`, and it is written in NFC.
- A root outside the workspace, absolute or holding a `..` segment, ends detection with `workspace-root-outside`. One no Document can spell, holding a backslash or opening with a drive-shaped segment, is left out of the candidates and of `managers[].roots` and reported with the workspace's `manifest`, or the member's own where the workspace has none, as a package a pattern declares is.
- A workspace whose `patterns` named no member is reported by its `manifest`, as §5 reports a JS/TS manifest's.
- Members at one directory are one candidate, whatever order the detectors, or one detector, listed them in (§7). One that a file declares and a search met as well is declared, so the root's own files are not taken for a project's (§3.6).

The answer is JSON data, so a plugin whose parser runs as a process hands on its process's answer as it stands (§6.4). Aburi checks it rather than trusting it, and a fault ends detection with `workspace-detector-invalid`, naming the plugin and the fault: an answer that is no list; a workspace that is no object or whose `tool` is not one of `ctx.tools`; a `manifest` that is no path from the workspace root (empty once spelled, absolute, holding `..` or a backslash); `patterns` that are no list of strings, or that no `manifest` declares; a member that is no object; a `root` or a `name` that is no string; a `publicApi` entry that is empty or holds a backslash, which the IR could not hold ([`ir-schema.md`](./ir-schema.md) §14 #10); or a framework id outside `^[a-z][a-z0-9-]*$`. A detector that throws or rejects ends detection with `workspace-detector-failed`, reading `Language plugin "<name>" failed to detect workspaces: <reason>`. A plugin that declares detectors and has no `detectWorkspaces` function ends detection with `workspace-detector-invalid` before it would be asked; one with the function and no declared detector is never asked. Each is a fault of the plugin, so `aburi scan` and `aburi init` exit `3` ([`cli-spec.md`](./cli-spec.md) §9): carried on without the detector, the run would describe the workspace's Components without that tool's, and a diff against an earlier run would read every one of them as gone.

### 6.3 Aburi's own detectors

The JS/TS detectors of §3.1 answer through the same contract, so their answers are spelled, checked and merged as a plugin's are:

| Detector | Tools | Markers | Members |
|---|---|---|---|
| pnpm | `pnpm` | `pnpm-workspace.yaml` | Each `package.json` its `packages:` patterns match (§3.1.1) |
| `package.json` workspaces | `npm`, `yarn`, `bun` or `pnpm`, by the lockfile beside it | `package.json` | Each `package.json` its `workspaces` patterns match |
| turbo | `turbo` | `turbo.json` | None: `turbo.json` is a hint |
| nx | `nx` | `nx.json` | Each `project.json` the search of §3.1 finds |

Their members carry no `name`, `publicApi` or `frameworks`: Aburi reads the `package.json` under every candidate's root, and the `project.json` the nx detector reports, itself.

### 6.4 A detector whose parser is a process

A plugin that drives a parser as a process of its own ([`plugin-process.md`](./plugin-process.md)) asks it through a process it starts for the question and closes before it answers, since detection comes before `init` and may come without one (plugin-process.md §2.1). The process's answer is the plugin's answer, checked as §6.2 says.

## 6.5 Handling mixed languages/runtimes

A monorepo mixing multiple managers, such as `apps/web` (pnpm) + `apps/api` (cargo) + `services/ml` (uv), lets each detector hit independently.

- Record all detected tools in `workspace.managers[]` (e.g. `[{tool:"pnpm",...}, {tool:"cargo",...}, {tool:"uv",...}]`)
- Each workspace becomes a Component under its own manager's naming conventions
- Each Component's `languages` is determined automatically by scanning its subtree (§4.4)
- When no loaded language plugin reads a workspace's language:
  - The Component is still created (to preserve the full architectural picture)
  - The language is included in `languages`, but Symbol extraction is skipped
  - Its files are counted nowhere in the Document. Discovery lists no file whose extension no loaded plugin claims, as it lists no `README.md`, so they are in neither `stats.totalFiles` nor `stats.skippedFiles[]` (to be revisited when more languages land — see the [roadmap](../roadmap.md))
  - So the scan says so, once per Component, naming each such language whose files the Component holds in the number the census names a language for (§4.4: at least 10, and at least 5% of the files discovery found in the Component, read or not), and how many of them discovery passed over: `Component "<id>" has files no loaded language plugin reads (<n> <lang>, …): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.` A file counts towards the Component that owns it, the innermost one whose root holds it, and only while `.gitignore` and `ignore` leave it in. The files no Component owns are counted apart, on the same terms, and have a line of their own after the Components': `The workspace has files in no Component that no loaded language plugin reads (<n> <lang>, …): …`, ending as the others do. The files are counted at every depth, where the census reads three levels, so a language whose files sit too deep for the census to give the Component still warns. A handful of files warns of nothing, whatever its language: two `.py` scripts beside a TypeScript package, or the few `.ts` files of a Component the census falls back to `ts` for with no TypeScript plugin loaded
- `aburi init` proposes a plugin for the languages of the files no Component it writes owns as well, in the numbers the census names a language for, counted at every depth: a Go service beside an npm workspace is in none of its Components while the Go plugin, whose detector would find it, is not installed. It says on stderr how many files of each language there are ([`cli-spec.md`](./cli-spec.md) §4.3)

## 7. Conflict resolution

When multiple detectors return the same path (e.g., both pnpm and turbo detect `packages/billing`):

- **Merge into one** workspace candidate (dedupe by path)
- Record `manager` information from both (two entries in `workspace.managers[]`)
- Two manifests that spell one tool — `pnpm-workspace.yaml` and a `package.json#workspaces` beside `pnpm-lock.yaml` — give that tool one entry in `workspace.managers[]`, holding every root either declares, and each directory one candidate
- A single Component
- Keep **every** manifest the detectors found for that directory, plus the `package.json` under its root whether or not one of them reported it, and read them in §4.1's order for `id` and `name`. A directory claimed by pnpm and nx at once has a `package.json` and a `project.json`, and they routinely name it differently: the first is the published npm name the rest of the Document is written against, the second an nx project name
- A manifest that is present and does not parse — bad JSON, or a `pnpm-workspace.yaml` that is not YAML — aborts detection with `workspace-manifest-malformed` naming the file and the parser's reason, a YAML parser's with the line and column it stopped at. One that is present and cannot be read — an IO failure that is not "no such file", such as a permission or a directory of that name — aborts with `workspace-manifest-unreadable` naming the file and the errno: the first is the reader's to fix, the second the machine's ([`cli-spec.md`](./cli-spec.md) §9). Absent is the ordinary case and says nothing; unreadable is an identity this run cannot see, and answering with the next manifest's name would hide it
- One byte order mark (U+FEFF) opening a manifest is read past, in every manifest detection reads — a candidate's `package.json` or `project.json`, the root `package.json` and `pnpm-workspace.yaml`, and the markers §2.1's walk opens, `Cargo.toml` and `pyproject.toml` included. PowerShell 5's `Out-File` and `Set-Content` write one under `-Encoding utf8`, and in a JSON manifest Node's `require()`, npm and pnpm read past it, as RFC 8259 §8.1 allows. In a JSON manifest, a second one or one after the first character is bad JSON, and the message names the parser's detail, or says the file opens with more than one mark: an editor that hides them shows valid JSON
- `frameworks` (§4.5) and `publicApi` (§4.6) are read from the `package.json`, and joined by what each language plugin's detector handed over with a member at that directory (§6.2): the union of them all, written sorted and once, whichever detector answered first. Aburi reads neither from any other manifest. They are defined over `dependencies` and `exports`, which are npm's fields; an nx `project.json` holds targets whose options are arbitrary JSON, so a key of either name in one is not the npm field it resembles
- Each tool has one source: Aburi's own detectors, or the one loaded plugin that declares it (§6.1). Two plugins never answer for one tool, so a tool's `managers[]` entry holds one detector's roots, apart from Aburi's two manifests that spell `pnpm` above

When multiple detectors generate the same id with different paths (§4.1):
- Append suffixes per the collision-avoidance convention in §4.1

## 8. `.gitignore` / exclusions

- Honour `.gitignore` per `config.respectGitignore`, by the rules in [`drop-list.md` §3.3](./drop-list.md) — every directory's file, asked about each directory and each candidate rather than folded into the traversal's exclusion globs
- Category A's core patterns apply too, the same list discovery uses rather than a copy of part of it: `node_modules/`, `dist/`, `__pycache__/`, `.venv/`, `*.d.ts` and the rest of [`drop-list.md` §3.1](./drop-list.md)
- `config.ignore[]` and the loaded language plugins' file-drop globs apply when the caller has them. A plugin's globs leave out only the files of the extensions it claims, as they do in discovery ([`drop-list.md` §3.2](./drop-list.md)): they do not prune the walk, so another language's files under a directory they name still count. The census is one walk from the **workspace root**, bucketed by component root afterwards, because those patterns are workspace-root relative by contract and cannot be matched against a walk rooted inside a package
- The one caller that has neither is `aburi init`, which detects components in order to write the first config. It honours `.gitignore` and the core patterns, which is everything knowable before a config exists
- Dot directories: the language census and the nx detector's search for `project.json` walk them, as discovery does ([`drop-list.md` §3](./drop-list.md)), so a dot directory's files count towards its component's languages and an nx project kept in one is a Component, as nx itself finds it. The resolution of declared package patterns reads a leading dot as the package manager does (§3.1.1)
- Another checkout: the language census and the nx detector's search for `project.json` list nothing in a directory below the workspace root that holds a `.git` git reads as a repository, as discovery lists nothing there ([`drop-list.md` §3](./drop-list.md)): its files are not the outer checkout's, so they count towards no language, and an nx project in it would own no scanned file. The resolution of declared package patterns walks into it, as pnpm and npm do (§3.1.1)
- Symlinks: of detection's three filesystem searches, two do not follow them and one does. The language census and the nx detector's search for `project.json` do not, because discovery does not ([`drop-list.md` §3](./drop-list.md)): a file only a link reaches is never scanned, so it does not count towards a language, and a project only a link reaches would be a Component no scanned file belongs to. The resolution of declared package patterns (pnpm, npm, yarn, bun) does, as the package manager does (§3.1.1), so a package declared through a link is a Component that owns no scanned file
- A directory one of the three searches cannot list ends detection, naming it, by discovery's rule ([`drop-list.md` §3](./drop-list.md)): one gone by the time it is listed is passed over, and any other failure ends the run. A directory `.gitignore` excludes is not listed, and so cannot fail (below). For the census the files under such a directory would go uncounted. For the detectors a manifest under it is a package this run cannot see — §7 already refuses to answer around a manifest that is there and cannot be read, and a directory that cannot be listed hides every manifest below it, whether the failure is a permission or a descriptor table that ran out for one directory and not the next. A link the resolution of declared package patterns follows and cannot resolve ends detection the same way, naming the link; one that dangles or loops (`ENOENT`, `ELOOP`) is what the commit holds, so every checkout passes it over alike
- `.gitignore` reaches each search as it reaches the tool the search stands for. The census and the nx detector's search for `project.json` honour it while `config.respectGitignore` holds: the census counts no git-ignored file, and a `project.json` in a git-ignored directory is no nx project, as nx's own file walk skips what `.gitignore` excludes. Neither lists a directory it excludes, since nothing under it could count. The resolution of declared package patterns never reads it, as pnpm and npm do not: a pattern names its directories, so a package in a git-ignored one is still a package, and failing to list it ends detection whatever the setting. The detectors reach directories discovery never lists, such as `.next/` and `.output/`: one of those that cannot be listed ends detection unless the nx search alone reaches it and `.gitignore` or `config.ignore[]` excludes it
- `config.ignore[]` reaches the searches for projects no file declares, the nx detector's and the ones language plugins make like it (§3.6), and not the resolution of declared package patterns: a directory it names, `vendor/**` of vendored crates, holds none of the scan's files, so a project found there would be a Component that owns nothing, while a package a manifest declares is one whatever the scan reads. An entry is read as discovery reads it ([`config.md`](./config.md) §3), so the absolute path of a directory in the workspace names it here too. A pattern is asked about directories alone, so one that names files (`**/*.toml`) keeps those files out of the scan and not the projects they declare. A directory it names is not listed, so one the process cannot read ends no search
- No file in a `.git` directory is listed: every search drops a `.git` from the listing of the directory that holds it, at any depth and whatever its patterns spell. Of a `.git` only what git reads to tell a repository is read — the git directory's `HEAD` and `commondir`, whether `objects/` and `refs/` are there, and a `.git` file of up to the 1 MiB git reads a pointer from. One git reads as a repository ends the workspace-root walk, and so does a `.git` file git refuses as a pointer (§2.1)

## 9. Performance

The autodetect portion of `aburi init` / `aburi scan` targets **<200ms (medium-sized monorepo)**.

Implementation guidance:
- Filesystem traversal is asynchronous and parallel
- Manifest reads are memoized
- Glob resolution uses an efficient fast-glob-style implementation

## 10. Verifiable properties

| ID | Input | Expected |
|---|---|---|
| CD1 | `pnpm-workspace.yaml: packages: ["packages/*"]` + `packages/{a,b,c}/package.json` | 3 Components detected, ids from each package.json#name |
| CD2 | npm workspaces `["apps/*", "libs/*"]` | Every package under apps and libs becomes a Component |
| CD3 | turbo.json + pnpm-workspace.yaml | Same workspace as 1 Component, 2 entries in managers[] |
| CD4 | `Cargo.toml` `[workspace] members = ["crate-a"]` | 1 Component (crate-a) |
| CD5 | `go.work` `use ./mod-a ./mod-b` | 2 Components |
| CD6 | Single TS project with no markers | 1 Component (root, id = package.json name) |
| CD7 | `package.json#name = "@scope/billing"` | Component.id = "scope-billing", Component.name = "@scope/billing" |
| CD8 | 2 workspaces generate the same id (both "shared") | Suffixes appended ("shared-apps" / "shared-packages"). Adding a third workspace elsewhere moves them only if it contends for one of those ids; where the path separates nothing, each id ends in a digest of its own `roots[0]` and adding a fourth leaves the first three byte-identical |
| CD9 | `dependencies: {"@nestjs/core": "..."}` | frameworks = ["nestjs"] |
| CD10 | `packages/a/package.json#exports: {".": "./src/index.ts"}`, or the same at the workspace root | publicApi = ["packages/a/src/index.ts"], or ["src/index.ts"] |
| CD11 | Autodetect finds nothing and there is no package.json | id = directory name (kebab-case), name = directory name |
| CD12 | a non-empty config.components | autodetect does not run; the IR holds exactly the declared Components ([`config.md`](./config.md) §6.1) |
| CD13 | Both pnpm and nx detect the same workspace | Deduped into 1 Component |
| CD14 | `packages: [".", "packages/*"]` on a tree that also holds `src/` and `a/b/c/d/` | 2 Components: the workspace root (`roots: ["."]`) and the package |
| CD15 | `packages: ["packages/*"]` where `packages/dist/` holds no manifest | `packages/dist` is not a Component |
| CD16 | `packages: ["packages/*"]` where *no* matched directory holds a manifest | `managers[]` records pnpm with `roots: []`, §5's fallback makes the whole repository one Component, and both facts are named on stderr |
| CD17 | pnpm and nx both claim `apps/billing`; `package.json#name = "@acme/billing-api"`, `project.json#name = "billing-e2e"` | 1 Component, id `acme-billing-api`, name `@acme/billing-api`, with the `package.json`'s frameworks and publicApi |
| CD18 | nx alone claims `apps/billing`, `project.json#name = "billing-web"` and a `dependencies` key in it | id and name `billing-web`, no frameworks, no publicApi |
| CD19 | nx alone claims `apps/billing`, and a `package.json` sits beside the `project.json` | Identity, frameworks and publicApi come from the `package.json` |
| CD20 | `apps/billing/package.json` is not valid JSON, or `pnpm-workspace.yaml` is not valid YAML | Detection aborts with `workspace-manifest-malformed` naming the file and the parser's reason; for the YAML, the line and column, without the lines the parser quotes |
| CD20a | One byte order mark (U+FEFF) opening a candidate's `package.json` or `project.json`, the root `package.json` (with or without `workspaces`), `pnpm-workspace.yaml`, or the `package.json`, `Cargo.toml` or `pyproject.toml` §2.1's walk takes for a marker | Detected as without it: the same workspace root, Components and ids. Two of them, or one after the first character, in a `package.json` aborts as CD20 does, and two opening it are named as more than one byte order mark |
| CD20b | `apps/billing/package.json`, the root `package.json` or `pnpm-workspace.yaml` is a directory | Detection aborts with `workspace-manifest-unreadable` naming the file and the errno |
| CD21 | `pnpm-workspace.yaml` with no `packages:` key, or with `packages: []` | Nothing is reported — pnpm includes only the root package either way |
| CD22 | `turbo.json` alone, or `nx.json` with no `project.json` | Nothing is reported — neither declares package patterns |
| CD23 | `packages:` whose entry carries a trailing colon, or a `workspaces` entry that is not a string | Detection aborts with `workspace-manifest-malformed` naming the manifest and the entry |
| CD23a | `pnpm-workspace.yaml` holding `- packages/*`, or a bare `packages/*` | Detection aborts with `workspace-manifest-malformed` naming the manifest and the list or string it holds. An empty one declares no package |
| CD24 | Components at `.` and `packages/api`; a Symbol in `packages/api/src/orders.ts` | `Symbol.component` is `api` — the longest root wins, not the first that matches |
| CD25 | A Component at `packages/api`; a Symbol in `packages/api-legacy/src/orders.ts` | `Symbol.component` is `null` — roots match whole path segments, not string prefixes |
| CD26 | A Component at `packages/api`; a Symbol in `scripts/release.ts` | `Symbol.component` is `null` |
| CD27 | Components `web` and `api` both declaring `roots: ["packages/shared"]` | Every Symbol under it is `api`, whichever order the two were declared in |
| CD28 | A Symbol the Category B / C rules dropped, in `packages/api` | `Symbol.component` is `api`, as it is for a kept Symbol in the same file |
| CD29 | A Component at `apps/web`; a Symbol whose file is spelled `./apps/web/x.ts` | `Symbol.component` is `web` — the file side is normalized as the root side is |
| CD30 | A Component rooted at `packages//api`; a Symbol in `packages/api/x.ts` | `Symbol.component` is `api` — an empty segment names nothing on either side |
| CD31 | A Component rooted at `""`, at `"/"`, or at `../vendor` | It claims no file at all, the workspace root included |
| CD32 | cwd inside a repository that sits under another marker — a linked worktree at `.worktrees/feat` in the main checkout, a repository nested in another, a submodule | The workspace root is that checkout's own top level, the directory holding its `.git` (a directory or a `gitdir:` file), not the outer one |
| CD33 | cwd inside a monorepo subdirectory holding a `.git` directory git reads as no repository: an empty one, or one without `objects/` | The walk passes it: the workspace root is the monorepo's |
| CD33a | cwd inside a monorepo subdirectory holding a `.git` file git refuses as a pointer: an empty one left behind, one that does not open with `gitdir:`, `gitdir: ` with no path, or a `gitdir:` pointer to a directory that is gone or is no git directory; then the same with git told where the repository is (`GIT_WORK_TREE`, or `GIT_DIR` alone) | The walk ends with `workspace-git-file-refused` naming the file, as git stops there. Told where the repository is, it passes the file |
| CD34 | A component holding twelve `.ts` files and a link to a directory outside the workspace that holds twelve `.py` files | `languages` is `["ts"]` — the census does not walk through the link |
| CD35 | `nx.json`, `apps/billing/project.json`, and `apps/alias` a link to `apps/billing` | One Component, rooted at `apps/billing` |
| CD36 | `packages: ["packages/*"]`, `packages/billing/package.json`, and `packages/alias` a link to `packages/billing` | Two Components, rooted at `packages/alias` and `packages/billing`; no scanned file belongs to the one at `packages/alias` |
| CD37 | `packages: ["*"]` and `nx.json`, with a `package.json` and a `project.json` in each of `ok/` and `a:pkg/` (or `x\pkg/`) | Detection completes: pnpm's and nx's roots are each `["ok"]`, and no Component is rooted at the odd directory. Both tools report it as left out, each with its own manifest (`pnpm-workspace.yaml`, `nx.json`), the reason and the segment to rename |
| CD38 | `packages: ["*"]` whose only match is `a:pkg/package.json` | `managers[]` records pnpm with `roots: []`, `a:pkg` is reported as left out, the pattern is not reported as one that named no package, and §5's fallback makes the whole repository one Component. `ab:pkg/` in its place is a root |
| CD39 | `packages: ["*/*"]` matching `d:data/pkg/package.json`, or `["*"]` matching a directory whose name opens with U+212A KELVIN SIGN and `:` | Each is reported as left out with its directory as spelled on disk, not as NFC spells it; the segment to rename is `d:data` for the first and the directory itself for the second |
| CD40 | `repo/pnpm-workspace.yaml` declaring `../outside/*`, with `outside/x\pkg/package.json` | Detection aborts with `workspace-root-outside`, as for any package under `..`: the backslash does not make it a name the workspace holds |
| CD41 | `src/locked` or `.config/locked` cannot be listed and holds what one search looks for: `.py` files for the language census, a `project.json` beside `nx.json`, or a `package.json` that `packages: ["src/**"]` (or `[".config/**"]`) declares | Detection ends with `scan-directory-unreadable` naming the directory, and `aburi init` exits 1 |
| CD42 | The same, at `data/pg`, with `.gitignore` holding `pg/` | The census and the nx search pass over `data/pg`, and with `respectGitignore` off end as in CD41. The resolution of `packages: ["data/*"]` ends as in CD41 either way |
| CD42a | `nx.json`, `libs/shared/project.json` and `build/project.json`, with `.gitignore` holding `build/` | nx's roots are `["libs/shared"]`; with `respectGitignore` off, `["build", "libs/shared"]` |
| CD42b | `packages: ["packages/*"]`, with `packages/foo` a link to `vendor/foo` whose resolution fails with `EACCES`, `EPERM` or `EIO` | Detection ends with `scan-directory-unreadable` naming `packages/foo`. With `ENOENT` or `ELOOP` it runs, without `packages/foo` |
| CD42c | `nx.json`, `libs/shared/project.json` and `third_party/tool/project.json`, with `ignore` holding `third_party/**`, that directory's absolute path followed by `/**`, or `**/*.json` | nx's roots are `["libs/shared"]`; with `**/*.json`, both. The same for a searched `Cargo.toml`, `go.mod` and `pyproject.toml`, whose files the scan reads belong to the Components left |
| CD43 | Twelve `.ts` files in `src` and twelve `.py` files in `.config`, in `.git`, in `.yarn`, or in a linked worktree at `.claude/worktrees/feat` | `languages` is `["py", "ts"]` for `.config`, and `["ts"]` for the other three |
| CD44 | `nx.json` beside `libs/shared/project.json`, `.github/actions/deploy/project.json`, `.git/modules/vendored/project.json` and, in a linked worktree at `.worktrees/feat`, `libs/shared/project.json` | Two candidates, `.github/actions/deploy` and `libs/shared` |
| CD44a | `nx.json` and `libs/shared/project.json`, with a `project.json` under `.nx/cache`, `.nx/workspace-data` and `.yarn/cache`, and `respectGitignore` off | nx's roots are `["libs/shared"]`, as nx's own file walk passes over those three |
| CD45 | `packages: ["packages/*", ".github/actions/*"]` with a `package.json` in `packages/app`, `packages/.template` and `.github/actions/deploy` | Two candidates, `.github/actions/deploy` and `packages/app` |
| CD46 | `.git/` and `.github/actions/deploy/.git/` cannot be listed, beside what each of the three searches looks for in `.github/actions/deploy`, which `packages: [".github/actions/**"]` reaches | Detection runs: no search lists a `.git` directory |
| CD47 | `package.json#main: "./"`, or `exports: {".": "./src/ok.js", "./": "./"}` | No entry for the package directory: no `publicApi` key, or `publicApi = ["src/ok.js"]`. The IR satisfies its schema |
| CD48 | `main`, `module`, `types` or `typings` set to `"."`, `"./."`, `"././"`, `"./lib/"`, `"./lib/."`, `"/"`, `"/dist/index.mjs"`, `"C:/dist/index.d.ts"`, `"a:index.js"`, `"../shared/index.d.ts"` or `"./src/../index.js"`, or to a value that is not a string; or an `exports` folder mapping `"./lib/": "./lib/"` | No entry for any of them |
| CD49 | `main: "././dist/index.js"`, `module: "./dist/./index.js"` or `types: "dist//index.js"` | publicApi = ["dist/index.js"] for each |
| CD49a | `exports: {"./*": "./src/*.ts"}`; the target `./src/*`, `./src/lib-*.ts` or `./src/*/index.ts` instead; `"./a": "./src/*.ts"`, whose key has no `*` | `["src/**/*.ts"]`; `["src/**/*"]`, `["src/lib-*.ts", "src/lib-*/**/*.ts"]`, `["src/*/**/index.ts"]`; `["src/*.ts"]` |
| CD49b | `exports: {"./*": "./src/*.ts"}` with `"./secret": null`, with `"./internal/*": null`, with `"./*.internal": null`, with `"./internal/*": null` and `"./internal/api/*": "./src/internal/api/*.ts"`; `{".": "./src/index.ts", "./secret": null}` | `src/**/*.ts` and `!src/secret.ts`; `!src/internal/**/*.ts`; `!src/**/*.internal.ts`; no `!` entry for the last two. None is reported as a value that gives no entry |
| CD50 | `pnpm-workspace.yaml: packages: ["apps/*"]` and `package.json#workspaces: ["libs/*", "apps/*"]` beside `pnpm-lock.yaml`, with `apps/billing` and `libs/shared` | One `managers[]` entry, `{tool: "pnpm", roots: ["apps/billing", "libs/shared"]}`, and one candidate per directory |
| CD51 | A value of CD47 and one of CD48 in the `package.json` of two components whose id collision resolution renames (`apps/web`, `libs/web`), beside a component whose root sorts first and whose id sorts last (`aaa/zed`); and a manifest whose ignored values come in another order than `exports` then `main`, `module`, `types`, `typings` | Each value is reported with its component's final id, its manifest's path, its place in the manifest (`main`, `exports["."]`), the value and its case, ordered by component id and, within one manifest, as the manifest holds them. Every value CD47 and CD48 name is reported with its own place and case, `exports["./lib/"]` among them |
| CD52 | `exports: {"./internal/*": null}`, or `main: 42` | No entry and nothing reported |
| CD53 | A pnpm workspace whose `packages/web` holds one file a loaded plugin claims, and whose `packages/ml` holds ten `.py` and twelve `.go` files, scanned with no plugin for either; then, beside the claimed file in `packages/web`, three `.ts` files with no TypeScript plugin loaded, or nine `.py` files; then ten `.py` files beside 200 claimed ones; then ten `.py` files four levels into `packages/ml`; then a Component nested in `packages/ml`, each holding `.py` files of its own; then ten `.py` files under `scripts/`, which no Component holds, beside nine `.go` files under `tools/`; then `packages/ml` with ten of its twenty `.py` files in a git-ignored directory | `ml` has `languages: ["go", "py"]`, `stats.totalFiles` is 1, `stats.skippedFiles` is empty, and one warning names `ml` with `12 go, 10 py`. The three `.ts`, the nine `.py` and the ten beside 200 warn of nothing. The deep files name `10 py` for `ml`, whose `languages` is `["ts"]`; each nested Component names its own files; the files no Component holds have a line naming `10 py`, after every Component's; and the git-ignored case names `10 py` (§6.5) |
| CD54 | A loaded language plugin declaring `{ tool: "cargo", markers: ["Cargo.toml"] }` and `{ tool: "go", markers: ["go.work", "go.mod"] }`, over a workspace whose root holds `go.mod` alone, then `Cargo.toml` and `go.mod`, then neither | Asked with `tools: ["go"]`, then `["cargo", "go"]`; not asked when neither is there, and the workspace reaches §5's fallback. With `search: true` on `go`, asked about it over an empty root as well. Aburi's own detectors are asked as their markers say (§6.3) |
| CD55 | The plugin answering `cargo` from `Cargo.toml` with members `crates/core` (`name: "core-lib"`, `publicApi: ["crates/core/src/lib.rs"]`, `frameworks: ["axum"]`) and `./crates/cli/` (no name) | `managers[]` holds `{ tool: "cargo", roots: ["crates/cli", "crates/core"] }`; Components `cli`, named after its directory, and `core-lib`, with that `publicApi` and `frameworks` |
| CD56 | `apps/web` claimed by pnpm (`package.json#name = "@acme/web"`, `exports: {".": "./src/index.ts"}`, depending on `react`) and by the plugin (`apps/web/Cargo.toml`, `name: "web-wasm"`, `publicApi: ["apps/web/src/lib.rs"]`, `frameworks: ["axum"]`) | One Component, id `acme-web`, name `@acme/web`, `publicApi` `["apps/web/src/index.ts", "apps/web/src/lib.rs"]`, `frameworks` `["axum", "react"]`; `managers[]` records `cargo` and `pnpm` with `apps/web` |
| CD57 | Two plugins whose members share a directory, one from `pyproject.toml` (`name: "ml-py"`), the other from `Cargo.toml` (`name: "ml-rs"`), loaded in either order, each listing its workspaces and members in either order | Id `ml-rs` and name `ml-rs` every time, and the Document byte-identical |
| CD58 | Members rooted at `../shared`; at `x\pkg`; and a workspace declaring `patterns: ["crates/*"]` with no member | `workspace-root-outside`; `x\pkg` left out of the candidates and of `managers[].roots` and reported with the workspace's `manifest`; the patterns reported as naming no package |
| CD59 | A detector that rejects; one answering a tool it was not asked about, a `publicApi` entry holding a backslash, a framework `Axum`, a member `root` of `42`, or no list; a plugin declaring a detector and no `detectWorkspaces` | `workspace-detector-failed`, then `workspace-detector-invalid`, each naming the plugin and the fault; `aburi scan` and `aburi init` exit `3` |
| CD60 | `aburi init` with a language plugin of its catalog installed at the workspace root, whose detector answers two members; then with the plugin not installed; then installed with nothing to import | The written `components[]` holds both members; without the plugin, the one Component of §5; unloadable, that Component too, and a warning naming the import failure, exit `0` |
| CD61 | A plugin declaring `tool: "pnpm"`, two plugins declaring `cargo`, or one declaring `cargo` twice; a framework or effects manifest declaring a detector; a marker `src/Cargo.toml` or `*.toml` | A startup error naming the plugin, and for a taken tool its holder ([`extension-vocab.md`](./extension-vocab.md) §3.7) |
| CD62 | A walk up from a directory under a `pyproject.toml` declaring `[tool.hatch.envs.default]` with `workspace.members = […]` (also after a multi-line array holding a line that opens with `[`), `[tool.hatch.envs.dev.workspace]`, `[tool.hatch.envs."the env".workspace]`, `envs.default.workspace.members` as a dotted key of `[tool.hatch]`, or `tool.uv.workspace = { members = […] }`; under a `hatch.toml` declaring `[envs.default.workspace]`; and under a `pyproject.toml` whose `[tool.hatch.envs.default]` declares no workspace beside a `workspace` key in another table, one that does not parse, and a `hatch.toml` without a workspace | The first six root the workspace at that directory; the last three do not (§2.1) |
| CD63 | `@aburi/lang-python` over a root `pyproject.toml` declaring `[project]` and `[tool.uv.workspace]` with `members = ["packages/*"]`, `exclude = ["packages/legacy"]`; the same without `[project]` | `uv` members at each matched directory holding a `pyproject.toml`, named by its `project.name`, less `packages/legacy`, and `.` too in the first case alone (§3.4) |
| CD64 | `[tool.hatch.envs.default]` with `workspace.members = ["libs/*", { path = "tools/cli", features = ["dev"] }]` in `pyproject.toml` and `[envs.docs.workspace]` with `members = ["docs"]` in `hatch.toml`; two Poetry projects, a third `pyproject.toml` without `[tool.poetry]` and one under `.venv`; a single Poetry project | `hatch` members `libs/a`, `tools/cli` and `docs`; `poetry` members the two projects alone; no `poetry` workspace for the last |
| CD65 | A root `pyproject.toml` that is not TOML that parses; one whose `tool.uv.workspace.members` is a string; one whose `tool.uv.workspace` is not a table | Detection ends with `workspace-detector-failed`, the reason naming the file and, for the last two, the key |
| CD66 | A Component of three `.py` files; of four `.py` and two `.ts`; of two `.ts` and two `.py`; of no file in §4.4's table | `languages` is `["py"]`, `["py", "ts"]`, `["py", "ts"]` and `["ts"]` (§4.4) |
| CD67 | `@aburi/lang-python` over uv members depending on `FastAPI[all]>=0.110` and, optionally, on `Django ; python_version >= '3.11'`; on `flask` in a Poetry group; on neither | `frameworks` `["django", "fastapi"]`, `["flask"]`, and none (§4.5) |
| CD68 | `@aburi/lang-go` over a `go.work` using `./api`, `"./libs/core"` and `./tools` beside a `scratch/go.mod` it does not use; then, without a `go.work`, a root `go.mod`, `tools/go.mod`, and a `go.mod` under `vendor/`, `internal/testdata/` and `_archive/`; then `services/api/go.mod` beside two under `examples/` with a quote and a block left open; then a root `go.mod` with a quote left open | the `go` members `api`, `libs/core` and `tools`, each named by its module path; then `.` and `tools` alone; then `services/api`, with a warning naming each of the other two; then `workspace-detector-failed` naming the file and the line |
| CD69 | `go.mod` members whose module paths are `example.com/app` and `github.com/acme/billing/v2`; and `toIdFromGoModulePath` over `…/v10`, `…/v1`, `…/v0`, `…/v02`, a bare `v2`, `example.com/my_service` and `""` | ids `app` and `billing`, names the whole paths; then `billing`, `v1`, `v0`, `v02`, `v2`, `my-service` and none |
| CD70 | `@aburi/lang-go` over modules requiring `github.com/gin-gonic/gin`, `github.com/labstack/echo/v4` and `github.com/gofiber/fiber/v2` in a block, gin marked `// indirect`, and nothing | `frameworks` `["gin"]`, `["echo", "fiber"]`, `[]` and `[]` |
| CD71 | `@aburi/lang-rust` over a `[workspace]` whose `members` are `crates/*` and `tools/gen`, less `exclude` `crates/old`, beside a `scratch/Cargo.toml` it does not name; one that also declares `[package]`; then, without a workspace, a root package, `tools/Cargo.toml`, one under `target/`, one that does not parse, one whose `workspace.members` is not a list and one declaring no `[package]` | the `cargo` members the patterns match less `crates/old`, each named by its `package.name`; the root as well; then `.` and `tools` alone, with a warning naming each of the two Cargo would refuse |
| CD72 | `@aburi/lang-rust` over a root `Cargo.toml` that does not parse, one whose `workspace.members` or `workspace.exclude` is not a list of strings, and one that cannot be read | detection ends with `workspace-detector-failed`, naming the file and the line and column, the key, or the reason |
| CD73 | `@aburi/lang-rust` over packages depending on `axum`; on `actix-web` renamed `server` and on `warp` as a dev-dependency; and on neither | `frameworks` `["axum"]`, `["actix", "warp"]` and `[]` |
| CD74 | A workspace root named `日本語プロジェクト` with no `package.json`, one without a `name`, or one whose `name` is `日本語`; directories named `café-app` (precomposed or not) and `Ünïcode`; a workspace member named `---`; a workspace root named `@` or `--`, or at the root of a filesystem | One Component `root`, named after the directory, or `日本語` where the manifest says so; ids `cafe-app` and `unicode`; `invalid-component-id` naming the member's directory; `root` for both the id and the name (§4.1, §4.2) |
| CD75 | `@aburi/lang-python` over two Poetry projects under `services/` with nothing at the root; over one Poetry project in `worker/`; over a root `pyproject.toml` holding `[tool.ruff]` alone, beside two Poetry projects and `api/pyproject.toml` with `[project]`; over a root project with `examples/basic/pyproject.toml`; over a uv workspace beside `sandbox/pyproject.toml` its `members` do not match | `poetry` members the two; `python` member `worker`; `poetry` members the two and `python` member `api`; `python` member `.` alone, a Component named by its `project.name`; the `uv` members alone (§3.4) |
| CD76 | `services/api/go.mod` and `services/worker/go.mod`, and `crates/core/Cargo.toml` beside `rust/Cargo.toml` declaring a workspace of `rust/cli`, with none of either at the root | `go` members `services/api` and `services/worker`; `cargo` members `crates/core` and `rust/cli` (§3.6) |
| CD77 | A detector's search finding `services/api` and `services/billing`: beside a root `package.json` naming `@acme/shop`, depending on `react`, and two `.ts` files four directories deep under `src/`; beside a root `package.json` and a README; beside a pnpm workspace of `web` and twelve `.ts` files under `scripts/`; finding `.` too; finding `services/api` alone, which a `Cargo.toml` declares as well, beside `scripts/`; finding nothing | A Component `acme-shop` at `.` with `languages` `["ts"]` and `frameworks` `["react"]`, beside those found; those found alone; those found and `web`, and none at `.`; one at `.`, the search's; `services/api` alone; no manager recorded (§3.6, §6.2) |
| CD78 | An npm workspace of `web`, with `services/api/go.mod`, `crates/core/Cargo.toml` and `py/worker/pyproject.toml` (`[project]`, depending on `fastapi`) beside it: scanned with the four language plugins; with TypeScript's alone, `services/api` holding eleven `.go` files; `aburi init` with none of them installed and ten `.go` files under `services/api`, then with `@aburi/lang-go` installed and those files in no module; a root `package.json` declaring no workspace beside `src/index.ts`, with a Go, a Cargo or a Python project at `services/api` | Components `web`, `api`, `core` and `worker`, the last recording `fastapi`, each owning its Symbols; the Component `web` alone and a line naming `11 go` in no Component; `languages` written with `lang-go` and `lang-typescript`, and a warning reading `10 go`, which says to install `@aburi/lang-go` in the first case alone; two Components, the application's at `.` (§3.6, §6.5) |

## 11. Design decisions

### 11.1 Why the workspace root is the first `.git`, or else the outermost marker

When markers are found at multiple levels (e.g., a sub-project inside a monorepo also has a `package.json`), taking the inner one as root would miss the structure of the entire monorepo. Taking the outermost as root avoids unintended subset detection.

The walk stops at the first `.git` all the same, because a repository is the unit `aburi diff` checks a revision out of: a root above it is a tree the base side cannot reproduce. Three layouts put one there, and in each the two sides of a ref diff scanned different trees:

- A linked worktree kept inside the main checkout (`.worktrees/feat`). The head scan climbed to the main checkout and read its files, so `main..feat` reported nothing.
- A repository nested in another, or a submodule. The head side rooted at the outer directory and the base side at the repository, so every Symbol read as moved under the inner directory's name.
- A `TMPDIR` inside the repository. The base worktree is created under the head's own tree, and the base scan climbed out of the worktree into it, so both sides scanned the working tree.

A monorepo whose root is the directory holding its `.git` is unaffected; a submodule or a vendored repository inside one now roots at itself.

The file walks keep the same boundary from the other side: discovery, the language census and the nx search list nothing in a directory below the workspace root that holds a `.git` git reads as a repository ([`drop-list.md` §10.8](./drop-list.md)). So the checkout around each of these layouts does not read it either: the main checkout's scan leaves a worktree at `.worktrees/feat` out, and the head scan leaves out the base worktree under an in-repository `TMPDIR`.

The stop is a `.git` on disk that git reads as a repository, and git is asked only while `GIT_DIR` or `GIT_WORK_TREE` is set (§2.1). Asking always would cost a `git` process for every command, a scan outside any repository included, and without those variables git finds the repository through a `.git` on disk too. A working tree whose repository is kept elsewhere, such as `GIT_DIR=~/.dotfiles.git GIT_WORK_TREE=~` or a `GIT_DIR` whose config sets `core.worktree`, is the fourth layout. Walking for markers alone, the head scan climbed past it to any marker above, while the base worktree, which `git worktree add` gives a `.git` file, rooted at itself, and every Symbol read as moved under the work tree's name. The variables alone do not settle the top, because `core.worktree` and `core.bare` live in the repository's config, so git is asked rather than the variables read.

The stop bounds the root walk only. Config discovery still climbs to the filesystem root ([`cli-spec.md`](./cli-spec.md) §13), so a worktree under `.worktrees/feat` roots at itself while still reading the main checkout's `aburi.json`, whose `ignore`, `components[].roots` and relative plugin refs then resolve against the worktree.

### 11.2 Why framework plugins are not auto-enabled

Same reasoning as [`config.md`](./config.md) §15.1: rogue dependencies, unpredictable behavior, hard to trace. Detected framework names are only recorded on the Component; plugin enablement is a user decision (`aburi init` merely suggests candidates on the console).

### 11.3 Why package.json name takes top priority for id inference

The package.json name in a monorepo is an identifier deliberately chosen by a human. Directory names change easily (e.g., renaming apps → workspaces during refactoring). Prioritizing the package.json name makes Component ids resilient to path changes.

### 11.4 Why a single project always yields exactly 1 Component

Allowing a "zero Components" state breaks the structure of the whole IR (Symbols would have `component: null`). Guaranteeing at least one Component simplifies Markdown projection / diff.

### 11.5 Why a language plugin brings its own detectors

Reading a workspace means parsing its manifests: TOML for Cargo and uv, `go.work`'s own syntax, Gradle's Kotlin or Groovy, Maven's XML. The core would carry a parser for each and follow every toolchain's changes, while the language plugin parses its language's files anyway and is released with what it reads. So the core keeps the npm family, whose manifests are the JSON it already reads, and a language plugin answers for its own, handing over the names, public API and frameworks only it can read. Aburi's own detectors answer through the same contract (§6.3), so a plugin's answer is spelled, checked and merged as theirs is, and the contract is known to carry everything a working set of detectors needs.

Markers are declared in the manifest rather than looked for by the plugin, so that a workspace holding none of them costs no plugin call: a plugin whose parser is a process would otherwise start it for every scan of an unrelated repository. They also put what a plugin looks at where the registry, and a reader of the manifest, can see it.

### 11.6 Limits of publicApi auto-inference

The public API expressed by `package.json#exports` is file-granular; it cannot express fine-grained symbol-level selection (Aburi's `publicApi[]` accepts globs or symbol ids).
Autodetect stops at file output; if symbol-level filtering is needed, users specify it manually in the config.

The names those files export are not written into `publicApi`. They follow from the source rather than from a declaration, a re-exported one leads to a Symbol of another file, and one from another package to no Symbol at all, so an id could not spell them. The scan records them beside it, in `publicModules` ([`ir-schema.md`](./ir-schema.md) §4.1), once the call resolver has every module's exports to follow.

## 12. Attributing Symbols to Components

Detection writes `components[]`; this is how the scan reads it back to fill `symbols[].component` ([`ir-schema.md`](./ir-schema.md) §5).

The rule is over paths and nothing else:

- A Component claims a file when one of its `roots[]` is the file itself or a **whole-segment** prefix of it. `packages/api` claims `packages/api/src/orders.ts` and does not claim `packages/api-legacy/src/orders.ts`
- When several roots claim the same file, the **longest** one wins. Nesting is ordinary rather than exceptional: a workspace root that is a package of its own has `roots: ["."]` containing every other component's root (§3.1.1), so "the first root that matches" would give the whole monorepo to it
- A file under no root at all is attributed `null` — the Class A value [`ir-schema.md` §1.1](./ir-schema.md) defines as "outside every Component". §5 guarantees at least one Component, not that its roots cover every file: `scripts/` beside `packages/*` is the ordinary shape that lands here
- Two Components may name the same root — nothing forbids it, and a config declaring one Component per framework over a shared directory produces it. The **lower `Component.id`** takes the files. Lowest rather than first, because `id` is unique ([`ir-schema.md`](./ir-schema.md) §14 #2) and already orders `components[]`, whereas "first" would make attribution depend on the order a config happened to list its components in
- Both sides of the comparison — the root and the file path — go through one normalization, because they arrive from different places (a config, a filesystem walk) and normalizing one alone turns a match into a miss:
  - **NFC**, the form every Document string is in ([`ir-schema.md`](./ir-schema.md) §1.2, enforced by §14 #19)
  - **Path shape** per [`ir-schema.md`](./ir-schema.md) §14 #10: no leading `./`, and the bare `.` for the workspace root
  - **A trailing `/`, and any empty segment** (`packages//api`), dropped. Neither is something #10 refuses — it admits both — so this is the attribution index's own repair, and it exists because a component rooted at a path holding one would otherwise hold no Symbols at all and say nothing about why
- A root that names *nothing* — `""` or `"/"` — claims no files rather than the workspace root, and a root or a file holding `..` names something outside the workspace and is refused. Failing closed costs a component its Symbols, which its `0` in the workspace table reports; failing open would hand it every file in the workspace and report nothing
- A **dropped** Symbol is attributed exactly like a kept one. The drop is a statement about the Symbol's shape, and the per-component page lists both

What it deliberately does not do: read `publicApi[]`, the import graph, or the manifest. Attribution answers "which package is this file in", which is what `Component.roots[]` already says; a Symbol re-exported by another component's barrel stays with the file that declares it.

The scan asks the question once per **file** rather than once per Symbol, since every Symbol from one file shares its answer. The value reaches an effect plugin as `owner.component` on `ClassifyContext`, and the call resolver's component-scope tier (§4.5 of [`call-resolution.md`](./call-resolution.md)) keys on it — so attribution narrows call resolution as well as filling the per-component views. Two consequences follow from that tier, in opposite directions:

- A qualified name that exists in **two packages at once** now resolves, inside the caller's own component, where the two candidates used to make both tiers ambiguous and the call resolved to nothing
- A qualified call **crossing a package boundary** now falls through §4.5 to §4.6, so its edge carries `low` rather than `medium`. The tier is internal (`CallEdge.confidence` is not serialized), and the honest claim of the two: nothing about two packages says they are one scope
