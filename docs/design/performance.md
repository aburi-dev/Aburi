# Parallel Parsing Architecture

**Status: implemented.** `aburi scan` — and the scans `aburi diff` and `aburi explain` run — extracts files on a pool of worker threads sized to the machine and to the source, and on its own thread under `--concurrency 1` or when the source is too small to repay a worker (Rule PF-2). This document specifies that pool: how it is sized, what crosses between a worker and the main thread, how the main thread folds the workers' answers so the scan writes and says exactly what one thread would, and what happens when a worker ends under a file. It refines, but does not replace, the concurrency interface in [cli-spec.md](./cli-spec.md) §14.2 and the WASM lifecycle rules in [lang-plugin.md](./lang-plugin.md) §8.1. It also specifies the extraction cache (§12a), which lets a scan take a file's extraction from an earlier scan's instead of running it again. No IR schema change and no config field; the flags are `--concurrency` and `--no-cache`.

## References:

- [cli-spec.md](./cli-spec.md) §9 — exit codes.
- [cli-spec.md](./cli-spec.md) §10 — progress reporting.
- [cli-spec.md](./cli-spec.md) §14.1 — the two scans of `aburi diff`, which share the machine.
- [cli-spec.md](./cli-spec.md) §14.2 — `--concurrency` and the per-worker heap budget.
- [lang-plugin.md](./lang-plugin.md) §4.3 — the `Symbol` and `SymbolCandidate` shape returned from `parseFile`.
- [lang-plugin.md](./lang-plugin.md) §4.8 — the import resolver each worker creates for itself.
- [lang-plugin.md](./lang-plugin.md) §7.2 — the per-file boundary a file a worker ended under is withdrawn through.
- [lang-plugin.md](./lang-plugin.md) §8 — parser implementation options table.
- [lang-plugin.md](./lang-plugin.md) §8.1 — WASM memory-management rules that this document refines.
- [overview.md](./overview.md) §2 — parser layer decision (tree-sitter core + optional LSP).
- [overview.md](./overview.md) §4 — the extraction pipeline this document parallelizes.
- [lsp-enrichment.md](./lsp-enrichment.md) §5 — LSP-level concurrency (a separate axis).
- [call-resolution.md](./call-resolution.md) CR24 — the byte-identical-output invariant style this document adopts.
- [ir-schema.md](./ir-schema.md) §3 — canonical sort order for `symbols[]` and `dependencies[]`.
- [roadmap.md](../roadmap.md) — the scan and diff times the public repositories measure.

---

## 1. Purpose

The target is concrete: more than 1,000 files in 30 seconds on 4 cores, within a 2 GiB peak RSS (§2, PT1). A single thread already meets it on real repositories (§2.1), so the pool is not what makes Aburi fit the pull request loop; it is what keeps a large workspace's scan from growing with its file count on a machine with processors to spare. It preserves four invariants:

1. **Byte-identical output**: `aburi scan --concurrency 1` and `aburi scan --concurrency N` write identical IR JSON bytes for the same input, for any `N`, and say the same on stdout and stderr (Rule PF-11).
2. **Failure isolation**: a worker that ends under one file costs that file, not the others' results (§8).
3. **Memory safety**: the pool is sized so that every worker's declared WASM budget fits in the memory the runtime reports free (Rule PF-2).
4. **The single-threaded path is the reference implementation**: correctness debugging always has a deterministic linear execution to fall back to, and it runs the code a worker runs (§11).

## 2. Reference project shape

The roadmap target is measured against a specific benchmark corpus so CI can regress against it. Any change to the corpus is a documented event.

| Attribute | Value |
| --- | --- |
| File count | 1,200 TypeScript files (`.ts` + `.tsx`) |
| Avg tokens per file | ~800 (815, counted as the leaves of the tree-sitter tree) |
| Component count | 8 (avg 150 files/component, skew ratio ~3×) |
| Framework mix | NestJS controllers (30%), React components (30%), plain modules (40%) |
| LSP available | No (parse-only benchmark; LSP enrichment is a separate phase per §10) |
| Runner | 4 vCPU (in CI, GitHub's `ubuntu-latest` with 16 GiB RAM), cold cache |
| Wall time SLA | ≤ 30 s |
| Peak RSS SLA | ≤ 2 GiB |

The corpus is generated deterministically from templates by [`benchmarks/perf-1k/`](https://github.com/aburi-dev/Aburi/blob/main/benchmarks/perf-1k/README.md), so its structure is reproducible without vendoring 1,200 files. Each Component is an npm workspace whose `package.json` depends on `@nestjs/core` and `react`, so detection finds both frameworks in every one; its files come in features of three — a store module, the NestJS controller that serves it and the React panel that lists it, the controller and the panel each importing the store and the store a shared utility — plus a shared utility module per ten files. The Components hold 400, 190, 150, 140, 120, 90, 60 and 50 files, the largest 3.1× the median.

"Cold cache" means no run reads what an earlier one wrote: each writes to an output directory emptied before it starts, the extraction cache in it (§12a) with it, so every run extracts every file and writes its entries. The operating system's page cache still holds the files the generator has just written, which no unprivileged harness can drop, and one discarded warmup run puts every measured run in that same state. The RSS threshold does not move with the runner's memory.

In December 2026 the `Benchmark` workflow's runner (4 × Xeon Platinum 8573C, 16 GiB) scanned the corpus in a median 8.34 s (8.29–8.39 s) at a peak RSS of 670 MiB at `--concurrency 4`, so PT1 held with 3.6× headroom on the wall time and 3.1× on the memory. Runner generations move both numbers; the job's summary carries the current ones. The corpus holds 9.8 Symbols a file, and every controller method is a route the NestJS plugin classifies.

The corpus is deliberately many small files, which is the shape the pool exists for — and it is therefore blind to the opposite shape. A single generated file holding thousands of declarations sits inside `maxFileSizeBytes` and is one unit of work, so no amount of concurrency touches it: its cost is whatever the language plugin charges per file in the number of declarations ([lang-plugin.md](./lang-plugin.md) §8.2), and the run is not finished until the worker extracting it is. A wall-time regression on the corpus and a wall-time regression on one large file are separate measurements, and passing PT1 says nothing about the second.

### 2.1 What the same SLAs measure on real repositories

Ten public repositories at pinned commits sit beside the corpus, under [`benchmarks/public-repos/`](https://github.com/aburi-dev/Aburi/blob/main/benchmarks/public-repos/README.md), and they carry the same two numbers. On a 4 vCPU / 16 GiB runner, single-threaded, the 2026-09-01 sweep finished 1,081 files in 3.7 s, 1,914 in 3.9 s and 5,002 in 14.7 s, and no *scan*'s peak RSS passed 466 MiB — the diffs in the same sweep, which run two scans each, reached 822 MiB. Cost is roughly linear in file count: a least-squares fit over its nine gives 2.8 ms per file plus 326 ms of fixed grammar-load and config cost, though the residuals are wide enough (`nest` 45% under the fit, `zod` 34% over) that the fit predicts an order of magnitude rather than a wall time.

That prices this document rather than retiring it. On Aburi's own repository (878 files, 4 processors) the pool takes a scan from 6.0 s to 3.9 s — 1.5×, short of the 3× three workers would ideally give, because each worker loads every plugin again and a file costs about 1.4× on a worker what it costs inline (§14.8) — on a workload that already finishes inside both SLAs. The scan worth being impatient with was `aburi diff`'s, which ran two of them at a measured 1.7–2.2× a single scan; those two are *independent* scans, which is a cheaper parallelism than sharding one, and they now run at once ([cli-spec.md](./cli-spec.md) §14.1), each on its share of the processors (Rule PF-2).

The two benchmarks gate differently. The corpus holds the absolute numbers: a pull request that touches the packages fails when its scan of the corpus is over either threshold. The public repositories guard both numbers against regression relative to another build: the same pull request scans `express` five times on its own build and on its base's, interleaved on one runner, and fails when the median wall time or the median peak RSS grows by more than 20%; the monthly sweep holds every repository to the same limit against the commit the previous sweep measured. Only the same-runner comparison gates there, since a comparison across runners moves with the CPU as much as with the code. Peak RSS is also held to the 2 GiB SLA itself in every public-repository run, whatever the base did: a limit relative to a base cannot see a breach the base already carries. The same 2 GiB bounds a diff, though it runs two scans at once, since a diff is what a pull request's CI runs and so the peak a runner has to hold. Neither benchmark replaces the other: a growth of a few percent a pull request passes the relative gate every time until the absolute one stops it, and a doubling well inside the threshold passes the absolute gate and fails the relative one.

Rule PF-11 (§7.1) is measured on both halves. Three consecutive `aburi scan --no-timestamp` runs over an unchanged tree produced byte-identical IR on all nine repositories, and on Aburi's own repository every `--concurrency` from 1 to 4 wrote the same IR; §13 tests the second half as PT2.

## 3. Worker model — decision

| Option | Adopted | Rejected, and why |
| --- | --- | --- |
| Node `worker_threads` pool | ✔︎ | — |
| `child_process` fork pool |  | IPC uses stdout/stderr streams; serializing 1,200 files' worth of `SymbolCandidate[]` back through pipes adds measurable overhead vs. `postMessage` structured clone. Also loses the ability to share `ArrayBuffer` transferable regions if a future optimization needs it. |
| Single-threaded `Promise.all` |  | Tree-sitter parsing is CPU-bound synchronous work inside a single WASM instance. `Promise.all` yields no parallelism — all promises resolve on the same event loop. |
| Native `libuv` thread-pool via a native binding |  | Requires a native binding per platform; conflicts with the "npm install works everywhere" property. Measured, the binding parses no faster than WASM and reads every node more slowly (§12). |

Rule PF-1: the pool is Node `worker_threads`. Each worker loads every plugin the scan loaded — from the same config, with the command line's overrides, the same workspace root and the same root plugin references resolve against — and extracts the files it is handed one at a time, in the order it was handed them, until the scan's extraction ends. A plugin is loaded anew on each worker, since a loaded module cannot cross threads.

Rule PF-2: the pool size is

```
max(1, min(wanted, memory, source, files))
  wanted = --concurrency, or max(1, ceil((processors - 1) / scansAtOnce))
  memory = floor(availableMemoryMiB / scansAtOnce / heapPerWorkerMiB)
  source = floor(sourceBytes / 256 KiB) without --concurrency, no limit with it
  files  = the file count
```

- `processors` is `os.availableParallelism()` and `availableMemoryMiB` is `process.availableMemory()`: the free memory the runtime reports, already net of what the OS holds, not the machine's nominal RAM.
- `heapPerWorkerMiB` is the largest `capabilities.wasmHeapPerWorkerMB` among the loaded language plugins, a plugin that declares none counting as 256 (cli-spec §14.2), since any worker may be handed any file.
- `scansAtOnce` is 2 for each of `aburi diff`'s two scans when they run at once ([cli-spec.md](./cli-spec.md) §14.1) and 1 otherwise. The scans share the machine, so each is sized to half its memory, whatever `--concurrency` asks for, and by default to half its spare processors.
- `sourceBytes` is the size of every discovered file. Without `--concurrency`, a worker is started only for each 256 KiB of source, below which the worker costs more than the extraction it takes off the others (§14.8). `--concurrency` is the caller's own measurement, which the source does not lower.
- Neither starts more workers than there are files, as a worker with no file to extract is all cost.
- `--concurrency` is a ceiling the memory rule still applies to: `--concurrency 8` with room for four workers starts four.
- A pool of one is no pool: the scan extracts every file on its own thread (Rule PF-18).

At `--log-level debug` the scan says what it chose and from what — `scan: extracting on 3 parser workers (4 processors, 1200 files of 9600 KiB, 15000 MiB free at 256 MiB a worker)`, with `--concurrency 8` in place of the processors when it was given and `shared by 2 scans` after it under `aburi diff`. A default that leaves the scan on its own thread says nothing, since that line would change with the machine on every small scan's log.

## 4. Work partitioning

Rule PF-3: shards are file-level, not component-level. Component-level shards were considered and rejected: components skew (in the reference corpus, the largest component is 3× the median), and a component-level shard would idle N-1 workers for the duration of the largest component.

Rule PF-4: files are handed out in file order to the worker with the fewest in flight, at most two on each (§6.3), and a worker that answers is handed the next. Which worker extracts which file follows load and is not deterministic, and need not be: the main thread folds every answer in file order (§7.2), and nothing a file's extraction produces depends on the worker that ran it (§7.2.1), so the assignment reaches no output.

Rule PF-5: component detection ([component-detect.md](./component-detect.md)) runs **before** the pool starts. It is fast (single-threaded, small memory footprint), and its output, with the discovered files and the config, is the job every worker is spawned with. The pool is never asked to detect components.

Rule PF-6: the job — the discovered files in file order, the config with the command line's overrides, the Components — is computed once on the main thread and passed by structured clone to each worker at spawn time. A worker builds the language router, the component attribution and the drop-list filter ([drop-list.md](./drop-list.md)) from it and from the plugins it loaded, as the main thread builds them from the same two. None of it changes during the scan.

## 5. Serialization boundary

The `postMessage` boundary determines which values may cross between workers and the main thread. Getting this wrong causes both correctness bugs (dangling WASM node handles) and performance regressions (serializing 100 KB per file × 1,200 files).

### 5.1 Main → worker

A worker is spawned with the job (Rule PF-6) and what to load the plugins from, and is then sent one message per file:

```ts
interface ParserData {                         // workerData, at spawn
  job: {
    workspaceRoot: string;                     // absolute
    files: DiscoveredFile[];                   // a file is named by its index here
    config: Config;
    components: Component[];
  };
  setup: { config: Config; workspaceRoot: string; pluginRefRoot: string };
}

type ToWorker =
  | { kind: "extract"; fileId: number }
  | { kind: "close" };                         // clean up the plugins after the file in hand (Rule PF-9a)
```

No source text crosses the boundary. The worker reads the file from disk itself. Rationale: the main thread already enumerated the file list (needs the paths); reading the source there too would double the FS I/O.

### 5.2 Worker → main

```ts
type FromWorker =
  | { kind: "ready"; said: PluginLine[] }      // the plugins are loaded and initialized
  | { kind: "failed"; thrown: ThreadThrown; said: PluginLine[] }  // they could not be (Rule PF-15a)
  | { kind: "extracted"; extraction: WireExtraction }
  | { kind: "rejected"; fileId: number; thrown: ThreadThrown }   // extracting it rejected
  | { kind: "closed"; said: PluginLine[] };    // the plugins are cleaned up (Rule PF-9a)

interface PluginLine {                         // logged by a plugin's init or cleanup
  level: "debug" | "info" | "warn" | "error";
  message: string;
  meta?: Record<string, unknown>;
}

interface WireExtraction {
  fileId: number;
  outcome:
    | { kind: "unroutable" }
    | { kind: "vanished"; detail: string }     // deleted since discovery
    | { kind: "threw"; message: string; code?: string }
    | { kind: "fatal"; thrown: ThreadThrown }  // ends the run
    | { kind: "ran"; result: FilePipelineResult; content: string;
        undeclaredVocab: UndeclaredVocabOccurrence[] };
  events: ExtractionEvent[];                   // what the file's extraction said, in order
}
```

A worker answers for its files in the order it was handed them. The events are what the file's extraction would have logged on one thread — its per-file log lines, its import resolver's lines and failures, the trees whose release failed — recorded instead of logged, so that the main thread says them in file order (§7.2). An error that ends the run crosses as a described copy, and only as one: the main thread rebuilds it with the class name, message and code of it and of each error it was caused by, so it ends the run as it would have on one thread. A file whose extraction rejects rather than answering — which on one thread ends the run with that error — crosses as `rejected` with its error described the same way, and the main thread rejects that file's extraction with the error rebuilt, so the fold ends the run at that file (§7.2 step 3) with the error one thread ends it with. The worker goes on to its next file: `failed` says only that the plugins could not be loaded or initialized.

Rule PF-7: what a worker returns is data. The file's pipeline result holds its Symbols — the fully-normalized shape of [lang-plugin.md](./lang-plugin.md) §4.3 — its imports and its parse errors: strings and ranges read out of the tree, never a `bodyNode`, `fullNode` or any other handle into WASM memory, since a node is valid only as long as its tree, which is freed when the file's pipeline run ends (lang-plugin §8.1). An answer that structured clone refuses — a function a plugin left in a Symbol's `source`, say — withdraws its file as a throw does (lang-plugin §7.2), with the code `extraction-uncloneable`: `extraction threw — its extraction holds a value that cannot leave the parser worker: <why>. Run with --concurrency 1 to extract every file on the main thread.` What the file's extraction said is still said, and where it cannot be cloned either — a log line a plugin wrote as something other than a string — the file is withdrawn without it. A log line whose metadata cannot be cloned loses the metadata and is still said.

Rule PF-8: a worker runs the per-file pipeline to its end — extraction, framework classification, the Symbol drop, the body walk, effect classification and the call drop, and the file's fingerprints ([cli-spec.md](./cli-spec.md) §5.3 step 4). What reads the whole workspace — LSP enrichment, call resolution ([call-resolution.md](./call-resolution.md)), effect propagation, the `logic` fingerprint again, the IR's integrity check — runs on the main thread once every file has been folded, because it needs the union of all symbols.

## 6. Backpressure and memory

### 6.1 Concurrency default

`max(1, ceil((processors - 1) / scansAtOnce))`, clamped by memory and by the size of the source (Rule PF-2).

### 6.2 Heap and stack per worker

A worker is spawned with no `maxOldGenerationSizeMb`. Its default heap limit is the main thread's, and the budget a plugin declares is not a figure for the JavaScript heap: a tree-sitter grammar's memory is a WebAssembly memory, outside the old generation such a cap limits. Capping each worker at its declared budget would bound nothing the budget measures and would end workers on files the main thread extracts, breaking Rule PF-11. The budget sizes the pool instead (Rule PF-2). A worker that does run out of memory ends as any other (§8), and the file it was extracting is withdrawn saying it `ran out of memory`.

A worker's young generation is capped at 32 MiB (`maxYoungGenerationSizeMb`). V8 otherwise sizes it from the machine's memory (192 MiB under Node 24 on 16 GiB and on 64 GiB), and the process keeps a worker's heap pages for reuse after the worker exits, so every worker's high-water mark, new space included, stays in the scan's RSS through resolution and the IR write. The cap writes the same IR. Below 32 MiB the old generation grows by what the young one saves. The thread `aburi diff` scans its base on runs under the same limits.

A worker's stack is sized to the main thread's: V8's default of 984 KiB plus the 192 KiB Node keeps of a worker's stack for itself. That brings a worker to within 2% of the main thread's depth — measured, 12,523 frames deep on the main thread and 12,299 on a worker so sized, against 49,675 at a worker's default 4 MiB — and short of it, never past it: a file nested deeply enough to exhaust the main thread's stack exhausts a worker's too, and only one nested within those last 2% extracts on the main thread and fails on a worker (Rule PF-11). The thread `aburi diff` scans its base on ([cli-spec.md](./cli-spec.md) §14.1) is sized the same, so the base side of a diff nests as deep as its head at any `--concurrency`, within the same 2%.

### 6.3 Two files in flight per worker

The main thread keeps at most two files in flight on each worker: the one it is extracting, and the next, so that a worker has its next file before it answers for the one it has. The rest wait on the main thread as file indices. Answers that arrive ahead of an earlier file's are held until that file's has been folded (§7.2); what they hold — the files' Symbols and content — is what the scan keeps of every file it extracts once folded anyway, so running ahead raises peak memory by no more than the finished extraction holds.

### 6.4 Parser lifecycle

The rule from [lang-plugin.md](./lang-plugin.md) §8.1 stands, on both sides of it: `parseFile()` creates a fresh `Parser` and calls `parser.delete()` after obtaining the result, while the tree it hands over is freed by whoever ran the pipeline for that file, through the plugin's `releaseTree`. Node references drawn out of the tree live as long as the tree does — the file's pipeline run — and no longer. This document does NOT change that rule; the plugin API surface is unchanged by the worker pool.

Rule PF-9 (worker follows plugin lifecycle): each worker invokes the plugin's `parseFile()` per file, which owns the parser lifecycle end-to-end per [lang-plugin.md](./lang-plugin.md) §8.1. No parser handle is retained across `parseFile()` calls. Rationale: constructing a parser is not where a file's time goes. Over cal-com's 5,063 TypeScript and JavaScript files, creating a `Parser`, setting its grammar and deleting it took 8 ms in all, under 2 µs a file, against about 3.3 s spent in `parse` itself; one parser reset between the same files parsed them in the same time, within run-to-run noise (§14.3).

Rule PF-9a (each worker brackets its own plugins): a worker initializes the plugins it loaded, in the order and with the context of [lang-plugin.md](./lang-plugin.md) §3, before it extracts its first file, and cleans them up, newest first, when the pool closes or retires it, once the file it is extracting is done; it begins no other. The pool closes at the end of the scan's extraction, whether it finished or a fault ended it, and waits for every worker it started, a replaced one among them, to have cleaned up and exited. A worker retired because an answer of its could not be read cleans up as it goes; one that exited cannot. What a worker's plugins log as they initialize or clean up crosses with `ready`, `failed` and `closed`, and the main thread says each distinct line once, however many workers log it, so the log is the single thread's (Rule PF-11). The plugin objects the scan itself loaded make no call while a pool extracts, and are not initialized.

Rule PF-10 (no parser crosses into a plugin): the worker runtime hands a plugin files, never a parser, and the per-file lifecycle above is the only supported shape. A `capabilities.parserInjection` opt-in, through which a worker would supply one long-lived parser, is not part of the contract: what it could save is the construction Rule PF-9 measures, a quarter of a percent of the parse. The time is the grammar's own work, and the one other Node runtime for the same grammar, the native binding, measured no faster (§12).

### 6.5 Writing the IR

The IR is written on the main thread once the pool has closed, front to back. A writer that returns each value's text to its parent copies it once per level above it, so the top of the tree would hold the document several times over at the scan's peak. The path to a value, which an error names, is spelled only when one is thrown.

Nor is the text held whole on its way to the file. The writer hands it over a few thousand pieces at a time, and each chunk is written to the file as it is made, so the scan holds the IR's objects at its peak and not their text beside them, nor the buffer the text is encoded into. The chunks go to a file beside the IR that takes its place once the last one is written, so a value the writer refuses, or a write that fails, ends the scan with that error and leaves the earlier run's IR as it was. `aburi diff` writes `diff.json` the same way. On a generated workspace of 100,000 Symbols, building the whole text first peaked at 2.14 GiB; writing in chunks peaks at 1.75 GiB, with the same bytes.

## 7. Determinism / canonical merge

The byte-identical output invariant is the strongest correctness property this document specifies. It is what lets users trust the pool and what lets CI compare `aburi scan --concurrency 1` output to `--concurrency 4` output without a special diff mode.

### 7.1 Invariant

Rule PF-11 (byte-identical output): for any input, `aburi scan --concurrency 1` and `aburi scan --concurrency N` write the same bytes — the IR, the pages, the discovered-vocabulary record — for every `N`, print the same stdout, exit with the same code, and write the same stderr but for the debug line that names the pool (Rule PF-2). This holds regardless of file arrival order, worker scheduling, disk cache warmth, or GC timing, and for `aburi diff` and `aburi explain`, which run the same scan. The exceptions have no single-thread counterpart: a worker that ends under a file (§8), where one thread would have ended with the process, an extraction holding a value structured clone refuses (Rule PF-7), which one thread never has to send, and a file nested within the 2% of stack depth a worker falls short of the main thread by (§6.2), which fails on a worker as a stack overflow. A file whose extraction runs close to `parseTimeoutMs` is the one exception that has a counterpart: the budget is wall-clock time on the thread that extracts the file, and a worker shares the processors with the other workers and compiles the plugins' code afresh, so a file near it can reach it on one and not the other, as it can on one machine and not another ([lang-plugin.md](./lang-plugin.md) §7.1.2). A plugin's load stays out of the budget: it loads its runtime and grammars in `init`, which each worker runs before its first file (Rule PF-9a), not in its first `parseFile`, where a pool would charge it to a different file than one thread does. The plugin code a worker compiles afresh is not kept out, and lands on that worker's first files. A run that needs the bytes of `--concurrency 1` under any `N` sets `parseTimeoutMs` above every file's cost.

### 7.2 Merge algorithm

1. The main thread asks for every file's extraction, in file order, as extraction starts.
2. It folds the answers in file order: a file's is folded once every earlier file's has been, however they arrive. The fold is where a file's log is said, a skipped file recorded, a withdrawn one warned about, its Symbols accumulated and a run-ending fault thrown, and it is the fold the single-thread path uses (Rule PF-18), so what the rest of the scan reads is built in the same order from the same parts.
3. A file whose extraction ends the run — a strict scan's undeclared value, a fault of the plugin set, a file that cannot be read — ends it at that file, as one thread does. Later files may have been extracted, but none is folded, so nothing they would have said is said, and the pool is stopped.
4. From there the scan runs as one thread does (Rule PF-8): `symbols[]` sorted by `Symbol.id` lexicographically ([ir-schema.md](./ir-schema.md) §3), call resolution over the sorted array, `dependencies[]` sorted by `(from, to, via)`, and JSON serialized with a stable key order.

Rule PF-12: no step above depends on wall-clock time, PID, which worker extracted a file, or random values. Any implementation that reads any of these is a bug.

#### 7.2.1 What N workers say once

A worker reads what its files need by itself, so what one thread does once N workers may each do: each creates its own import resolver for each language ([lang-plugin.md](./lang-plugin.md) §4.8), and each reads a barrel's import edges when a file it extracts imports through that barrel. What that says is recorded under a key, and the fold says only the first event of each key in the scan, so the scan says it as often as one thread would:

- a barrel's edges read for an importer — the debug line saying the barrel gave none, and a tree whose release failed while reading them — once per barrel, and not at all once the barrel itself has been folded, since one thread reuses the edges of a file it has extracted instead of reading them again;
- an import resolver that could not be created — once per plugin;
- an import resolver that threw on a specifier — once per specifier and the file it is written in;
- a line an import resolver logged — once per plugin, level and text, as each worker's resolver reads the same configuration and says the same of it. One thread folds the same way, so a resolver that says one line twice is heard once on any number of threads.

Which resolver failure is a warning (the first per plugin) and which are debug lines, and the count of them at the end of the scan, are decided at the fold over the failures that survive the keys, so they count what one thread counts.

### 7.3 Forbidden non-determinism sources

The following are banned inside worker code and inside main-thread merge code:

- `Date.now()`, `performance.now()` values in output. The parse and classify budgets read the clock; what they decide — that a file ran out of time — is output, and the time itself is not.
- `Math.random()`.
- Which worker extracted a file, in any output, stderr included.
- Iteration order over `Map` / `Set` objects populated in arrival order rather than file order, unless subsequently sorted.

Rule PF-13: parity tests enforce these bans (PT2, PT9): the same workspace is scanned on one thread and on several pool sizes, and every byte of output compared. A lint rule cannot tell the timers the parse and classify budgets need from a timestamp in output, and a parity test catches what reaches output whatever its source.

## 8. Failure isolation

Rule PF-14: a worker that ends while extracting a file F — it exits (a plugin called `process.exit()`), throws outside the scan's own error handling (from a timer, say), or runs out of memory — costs F and nothing else, in this order:

1. The worker's `exit` event reaches the main thread after every answer the worker sent, and the main thread takes the first of the worker's files still in flight as F. An `error` the worker ended with comes first, and only says what ended it: it comes through a port of its own, which a busy main thread can read ahead of answers the worker sent before it threw, so taking F there could withdraw a file the worker had answered for. A worker whose answer the main thread cannot read (`messageerror`) is ended at once, with that answer's file as F, since nothing else would settle it.
2. F is withdrawn as a file whose extraction threw is ([lang-plugin.md](./lang-plugin.md) §7.2): `stats.skippedFiles` and `ScanResult.skipped` name it with reason `extraction-failed`, `ScanResult.extractionFailures` carries the reason with the code `extraction-thread-ended`, and the fold warns, in F's place among the other files' lines, `Skipped F: the parser worker extracting it <ended with exit code N; a plugin may have called process.exit() | threw outside the scan's own error handling: <the stack, or the value thrown> | ran out of memory: <message> | sent an answer that could not be read: <why>>. Run with --concurrency 1 to extract every file on the main thread.` `aburi scan` exits `3`, as it does for any withdrawn file.
3. The worker's other file goes back to the front of the queue, and the slot gets a new worker when it is next handed a file. No file already extracted is lost.

A worker that ends with no file in flight withdraws none, and still counts towards Rule PF-15.

Rule PF-15: the third worker to end in one scan, on any slot, ends the run with exit `1`, a runtime failure ([cli-spec.md](./cli-spec.md) §9): `Parser workers ended 3 times (extracting <F1>; extracting <F2>; between files), so the plugins, not one file, are ending them. Run with --concurrency 1 to extract every file on the main thread.` Rationale: a repeated end indicates a systemic issue — heap exhaustion under a common file shape, a plugin that exits — that will not resolve by continuing, and a new worker in a slot is just another worker, so counting per slot would let a pool of eight withdraw sixteen files before giving up.

Rule PF-15a: a plugin whose `init` fails on a worker ends the run as it would on one thread — exit `3`, `Plugin "<name>" failed to initialize: <reason>` ([lang-plugin.md](./lang-plugin.md) §3) — since every worker initializes the same plugins. Otherwise a worker that cannot load the scan's plugins, or ends before it has, ends the run with exit `1` — `A parser worker failed: <error>`, or `A parser worker <how it ended> before it had loaded the scan's plugins.` — naming `--concurrency 1`. No file is to blame, and every worker would fail the same way. So does a worker that cannot be started, at the pool's start or in place of one that ended — `A parser worker could not be started: <error>` — once the workers already started are ended, and a worker script that cannot be found, as when a bundle inlines `@aburi/cli` and leaves the script behind.

Rule PF-16: a withdrawn file is reported as any skipped file is — in `stats.skippedFiles` and on stderr — and the IR holds no Symbol for it; downstream (call resolution, effect propagation) sees a file with no Symbols, which is already a valid input.

## 9. Progress reporting integration

The progress line ([cli-spec.md](./cli-spec.md) §10.2) counts a file once its extraction has finished: on one thread as it is folded, on a pool as the worker answers for it, so one slow file does not hold the count back while the workers extract the files after it. A file a worker answers for after the scan has stopped (§7.2 step 3) is not counted. The line never reaches the log, so counting ahead of the fold leaves Rule PF-11 standing.

## 10. LSP enrichment interaction

LSP enrichment ([lsp-enrichment.md](./lsp-enrichment.md)) runs as a **separate phase** from parsing. The pipeline is:

```
enumerate → detect components → parse phase (worker pool)
                                     ↓
                               fold on main
                                     ↓
                              LSP enrichment (if enabled)
                                     ↓
                              call resolution
                                     ↓
                              effect propagation
                                     ↓
                                fingerprint
                                     ↓
                                serialize IR
```

Rule PF-17: no LSP call is made from inside a worker. LSP concurrency is bounded by `lsp.servers.<lang>.concurrency` ([lsp-enrichment.md](./lsp-enrichment.md) §5, default 8) — a separate axis from parse concurrency, so a project may parse at concurrency 4 while enriching at concurrency 8 without contention.

Rationale for the phase split:

- LSP servers are typically single-instance-per-workspace; multiplexing them across workers adds no throughput and increases queue contention on the LSP side.
- Parse output is a stable input for LSP enrichment; running them in the same phase would require a partial-parse state machine on the LSP side.
- Keeping enrichment on the main thread means enrichment can consult the union of all symbols (needed for `this`/`super` resolution across sibling files).

## 11. Fallback: single-thread mode

Rule PF-18: `--concurrency 1`, and a default that sizes the pool to one (Rule PF-2), start no worker. The scan extracts every file inline on the main thread, in file order, through the extractor a worker runs, and folds each answer as it comes. No worker spawn, no `postMessage`, no queue. This mode is the reference implementation for correctness debugging: any parity failure between `--concurrency 1` and `--concurrency N` output is a pool bug, not an extraction bug.

Rule PF-19: a worker runs the extractor the main thread runs — the same function, given the same job, holding plugins loaded the same way — and the main thread folds its answers with the fold it uses for its own. The envelope adds the structured clone of each answer (Rule PF-7), the worker ends of §8 and the keys of §7.2.1, and nothing else.

## 12. Native binding — not adopted

A tree-sitter language plugin runs its grammar on WASM only. The Node `tree-sitter` binding, the one other Node runtime for the same grammar, was measured against it: `tree-sitter` 0.25.1 with the npm `tree-sitter-typescript` 0.23.2, on their prebuilt linux-x64 binaries, against `web-tree-sitter` 0.27.2 with the grammars `@vscode/tree-sitter-wasm` 0.3.1 builds from that same `tree-sitter-typescript` release, on Node 24, one thread.

| Measured on cal-com (5,025 `.ts`/`.tsx` files) and nest (1,828) | Native | WASM |
| --- | --- | --- |
| Tree of every file, compared as its S-expression | identical on all 6,853 | — |
| Parse cal-com, native and WASM taking turns file by file, four rounds | 3.7–6.6 s | 4.3–5.1 s |
| Visit every node of nest's trees (1.1 million) through `children`, reading `type` and `startIndex`, three rounds | 3.9–5.1 s | 0.9–1.1 s |
| The same visit through a `TreeCursor` | 0.74–0.88 s | 0.48–0.49 s |

Each round of the parse row parses every file twice, once on each runtime in turn, so its figures compare the two runtimes rather than restate the 3.3 s of Rule PF-9, which times `parse` alone over cal-com's 5,063 TypeScript and JavaScript files on WASM.

The grammar is the same, so a scan on the binding could write the IR it writes on WASM. The speed is not there. The parse runs within the noise of the WASM one: the native rounds scatter more widely and straddle the WASM range on both sides. Every read of a node crosses N-API rather than the WASM boundary `web-tree-sitter` crosses: the same visit of every node takes 1.5 to 1.8 times as long through a cursor, and 3.5 to 5.7 times as long through a node's children. Those are ratios of whole visits, the JavaScript loop both share included, so one crossing on its own costs more than that. Parsing is about a third of extraction: a one-thread profile of cal-com spends 5.0 s of its 14.9 s of extraction parsing, and since the profiler slows both, only their ratio is used here. The rest is reading the tree and working on what it reads, so a scan on the binding would be slower. It would also bring an optional dependency of platform binaries and a second implementation of every node read behind one interface. No `capabilities.preferNative` is reserved, and `capabilities.wasmHeapPerWorkerMB` is the memory rule for every language plugin (Rule PF-2).

A later binding that parses faster or reads nodes more cheaply would be held to two conditions:

1. **Optional.** No published package depends on it, so `npm install` never builds one and works everywhere. A plugin uses it only where the user installed it, and falls back to WASM where it is missing, fails to load, or fails the second condition.
2. **The same IR.** A scan on it writes the bytes it writes on WASM, as Rule PF-11 holds for `--concurrency`. A grammar built from another revision reads some files into other trees, so the plugin takes the native grammar only when it is the revision its WASM grammar was built from.

## 12a. Extraction cache

A scan of a pull request's head and of its base reads mostly the same files, and so does each scan of a branch as it grows. The extraction cache keeps what extracting each file gave, so that a later scan takes it for a file it finds as it was instead of parsing and classifying the file again. The rest of the scan — the fold, LSP enrichment, call resolution, effect propagation, fingerprints and serialization — runs as it does without it.

Rule PF-21 (the cache changes no output): a scan that takes any number of files from the cache writes, prints and exits with exactly what the same scan without it does, at any `--concurrency` — the bytes of Rule PF-11 — but for what it says about the cache itself: the warnings of Rule PF-27, and lines at debug level — `scan: <n> of <m> files came from the extraction cache at <directory>`, the files it kept no entry for (Rule PF-26), why it kept no cache (Rules PF-23, PF-29), and what pruning removed or could not (Rule PF-28).

Rule PF-22 (where it is kept): the CLI keeps the cache in `cache/extraction/` under the command's output directory ([cli-spec.md](./cli-spec.md) §5.2), so the two scans of `aburi diff`, which write into directories of their own, share the one under the command's, and a base scanned in a fresh worktree takes the entries an earlier scan of the head wrote for the files the two share. Two scans that run at once on an empty cache each extract what neither has written yet. `--no-cache` on `aburi scan`, `aburi diff` and `aburi explain` neither reads nor writes it. The directory holds a `.gitignore` of `*`, written when the first entry is, so it never shows in `git status`, and under `respectGitignore` discovery passes over it; it holds no file a language claims either way. A scan run through the core's API keeps no cache unless it is handed a directory and an identity.

Rule PF-23 (what an entry is keyed by): an entry is found by a digest of

1. the format of the entries, raised whenever what an entry holds changes;
2. the identity of the code that extracts: the CLI's version, and the code of the CLI and of each plugin module, followed from the module through what it loads. Code is named by the package it is in — the nearest directory above it whose `package.json` has a `name`, a manifest without one, such as a `{"type":"module"}` beside a build's ES modules, marking none — and by its path there, never by where it is installed, so the same code installed in another directory, as `pnpm dlx` installs the CLI on each run, reads every entry. Code outside every `node_modules` directory — a plugin kept in the workspace, a package linked from it, a checkout of Aburi — is named by the content of each file it loads: the modules its `import`, `export … from`, `import()`, `import.meta.resolve` and `require` name, the files a `new URL("…", import.meta.url)` locates beside it, and the `type`, `main`, `exports` and `imports` of its package's manifest. A package inside `node_modules` is named by its name and version, and so is each package it depends on at run time, followed through its `dependencies`, `optionalDependencies` and `peerDependencies`; a plugin's own package, and the CLI's, are read whole there as well, so one edited in place reads as other code. A build of any of it, a plugin or a module it imports edited in place, and a version installed over another all read none of the entries another wrote. A process names each piece, the CLI's own code and each plugin module with what it loads, as it first read it, which is the code it runs, whatever list of plugins it is named in later. A plugin not loaded from a file, such as one a `data:` URL names, has no code to name: the scan keeps no cache, and says so at debug level, `scan: no extraction cache, as plugin <name> was not loaded from a file whose code can be identified`;
3. what every file's extraction reads beside the plugins: the config, the Components, the workspace packages, the `package.json` files the scan walked and the plugins' manifests, a language's `grammarRevision` among them;
4. the file's workspace path and its content, line endings normalised as extraction reads it.

Neither the workspace root nor the list of files discovered is in the key: a base checked out elsewhere has another root, and a file added beside one does not change it. What they decide is checked instead (Rule PF-24).

Rule PF-24 (what an entry is checked against): a file's extraction reads other files — a barrel a decorator's origin is followed through, the declarations of a class a call is made on, the file a specifier leads to — and asks the language's import resolver where a specifier leads. What it learned that way is kept in the entry as facts, and the entry is taken only while every fact still holds in this scan:

- a module it read, a file a framework plugin read beside it ([lang-plugin.md](./lang-plugin.md) §5.2.1) among them: the module's content digest, or that no discovered file the scan routes is at that path;
- a specifier it probed against the discovered files from a directory: the file it found, or that it found none;
- the language's import resolver: whether it could be created, and what creating it said;
- a specifier written in a file: the paths the resolver gives for it, or that it threw, and the message;
- a package's built output: the sources the resolver gives for it, or that it threw, and the message.

Each fact is asked again of this scan as extraction would ask it, through the answers the thread already holds, so checking an entry costs reads and resolver calls, not parses. A file that changed, a barrel it reads through that changed, a tsconfig path that leads elsewhere, or a file that appeared where a relative specifier now finds one, each extract the file again.

Rule PF-25 (what is said is said again): an entry keeps what extracting the file said, and a scan that takes it says it in the file's place in the fold (§7.2), the events of §7.2.1 with their keys, so that the fold says once what it would have. An answer one file's extraction computed and another reused says what computing it said to every file that reads it, so what a file's extraction says does not depend on which files its thread extracted before it, and an entry holds the same events whichever file was first. What the import resolver said is the exception, since a line it says as it first reads its configuration is said under whichever answer needed that read, and that answer can hold while the line no longer does: checking an entry asks the resolver again, and a line the entry holds is said again only where the check said it too, in the entry's place for it. A line the check says that the entry does not hold extracts the file again, since the entry has no place for it; the fold says each such line once (§7.2.1).

Rule PF-26 (what is not kept): only an extraction that ran to its outcome is kept. A file that could not be read, was not routed, threw, ended its worker, or ran past `parseTimeoutMs`; one whose classification ran past `classifyTimeoutMs`; one whose extraction, or a module read for it, left a tree the language could not release; and one whose outcome, with what it said, does not read back as the same value from the entry's JSON or cannot be written as JSON at all — a log line whose metadata holds a cycle, a BigInt or a property left `undefined` — is extracted again by every scan. A timeout depends on the machine and its load, and a tree left unreleased on the plugin's state, not on the file. The last costs the scan nothing else, and it says at debug level how many files it kept no entry for, `scan: the extraction cache kept no entry for <n> of <m> files, as it would not read back as what extracting the file gave; the first is <path>`, so that a plugin that never lets a file be kept can be found.

Rule PF-27 (a cache that fails costs only time): an entry that cannot be read, does not decompress or parse, or does not hold an extraction is a miss, and the file is extracted and its entry written again. An entry is written beside the next file's extraction, not before it; a write the file system refuses is said once, at the end of the extraction, `The extraction cache at <directory> could not be written (<code>), so a later scan extracts these files again.`, and the scan goes on. Two scans that write one entry at once write the same bytes; a scan that reads an entry while another writes it reads a torn stream, which is a miss. An entry that decompresses and parses but lacks a field an extraction holds, as one an older build wrote under a key it shares would, is a miss too. A scan whose code cannot be read to identify it (Rule PF-23), a file being rebuilt or one it may not read, warns once, `The extraction cache at <directory> is not used: the code that extracts could not be read to identify it (<error>), so every file is extracted.`, and extracts every file; a later scan in the same process reads the code again.

Rule PF-28 (pruning): an entry a scan takes is marked as used. After a scan, entries neither written nor taken for seven days are removed, at most once a day, so a cache restored in CI from an earlier run keeps what the branch still reads and loses what it no longer does. The day is marked before the entries are swept, so a sweep that fails part way waits its day like one that finished, and an entry another process holds open, or a directory where an entry would be, is left for the next prune. The scan says at debug level what it removed, `scan: removed <n> unused entries from <directory>`, and a prune that failed, `scan: could not prune the extraction cache at <directory>: <error>`; neither moves the exit code.

Rule PF-29 (a plugin that reads beyond the file): an entry records what a file's extraction learned through the core — the file, the config, the plugins' manifests and the facts of Rule PF-24 — and cannot record what a plugin reads by its own means, through `workspaceRoot` or a process that loads the workspace ([`plugin-process.md`](./plugin-process.md)). A plugin whose answer for a file depends on such reads declares `capabilities.readsWorkspace: true` in its manifest, and a scan that loads one keeps no cache, neither reading nor writing it, and says so at debug level, `scan: no extraction cache, as plugins that declare capabilities.readsWorkspace are loaded: <names>`.

Entries are JSON compressed with gzip. Measured on Aburi's own repository (1051 files, about 6 MB of entries) on four processors: a scan that takes every file from the cache runs in 4.5 s, against 11.2 s on one thread and 6.9 s on three workers without it — the rest is discovery, call resolution and writing the IR, which the cache does not cover — and a scan that writes every entry takes between a tenth and a fifth longer than one without the cache.

## 13. Verifiable Properties

Rows are prefixed `PT` (performance test) to avoid collision with the rules above (`Rule PF-<n>`), so a citation of either names one property. A row that tests a numbered rule names it in the Expected column.

| ID | Input | Expected |
| --- | --- | --- |
| PT1 | Reference corpus (§2), `--concurrency 4`, cold cache, 4-core runner | Median wall time of three runs after a warmup ≤ 30 s; highest peak RSS of the three ≤ 2 GiB; every run, the warmup included, exits 0 within four times the wall-time threshold, having parsed all 1,200 files clean into the eight Components, each with NestJS and React detected and every controller and panel classified, and kept a Symbol for every declaration the corpus exports; and all three write the same IR. A run that does not stops the measurement, and the report holds its stderr. `benchmarks/perf-1k/run.mjs --fail-on-sla`, which the `Benchmark` workflow runs on every pull request that touches the packages (§2.1) |
| PT2 | `aburi scan --concurrency N` for N ∈ {1, 2, 3, more than there are files}, over files that fail to parse, parse with recoverable errors, parse to no tree, throw in extraction, emit two Symbols under one id and emit an undeclared value; N ∈ {1, 3} over TypeScript with the NestJS framework and effects plugins; `aburi diff main..HEAD --concurrency N` for N ∈ {1, 2}, with its scans at once and in turn; `aburi explain` over the scan it runs, for N ∈ {1, 2} | The IR, the discovered-vocabulary record, the report, stdout, the exit code and stderr of `--concurrency 1`, but for the debug line naming the pool (Rule PF-11; this is the test Rule PF-13 requires). That line says each run above 1 extracted on N workers, the file count for more than there are files, at least 2 for TypeScript, and `shared by 2 scans` for each of the diff's scans at once |
| PT3 | A file whose extraction, on a worker, holds a function; a file whose outcome holds one, and whose events do or do not | That file withdrawn, `extraction threw — its extraction holds a value that cannot leave the parser worker: <why>. Run with --concurrency 1 …` on stderr and the code `extraction-uncloneable`, with what it said, and what the effect plugins got wrong in it, where that can be cloned and without it where it cannot; every other file extracted; exit 3. A log line's metadata a clone refuses left out, and the line kept (Rule PF-7) |
| PT4 | A worker exits, or throws an `Error` or `null` outside the scan's own handling, while extracting one file | That file withdrawn with `the parser worker extracting it` and what ended it on stderr, and `extraction-thread-ended` on its `ScanResult.extractionFailures` entry; every other file extracted; exit 3 (Rule PF-14) |
| PT4a | A worker that throws, on a later tick, under a file — the first it was handed, just after saying it had loaded the plugins, or the second, just after answering for the first — while the main thread is busy, so that its `error` is read ahead of what it sent before it | The file it threw under withdrawn, and the other extracted (Rule PF-14 step 1) |
| PT4b | A worker's answer the main thread cannot read | That file withdrawn, `sent an answer that could not be read: <why>`, and the rest extracted on a new worker (Rule PF-14 step 1) |
| PT4c | A worker that ends as out of memory, or with a value thrown that is not an `Error` | `ran out of memory: <message>`, or `threw outside the scan's own error handling: <the value>` (Rule PF-14 step 2) |
| PT5 | Workers end under three files, on two slots | exit 1, stderr naming the three files and `--concurrency 1` (Rule PF-15) |
| PT5a | A plugin that throws, or calls `process.exit()`, when loaded on a worker | exit 1, `A parser worker failed: <error>`, or `A parser worker ended with exit code N; … before it had loaded the scan's plugins.`, and `--concurrency 1` on stderr (Rule PF-15a) |
| PT5b | A worker that cannot be started as the pool starts, or in place of one that ended; no worker script to start | Every file not yet extracted refused with `A parser worker could not be started: <error>` and `--concurrency 1`, and the workers already started ended; the pool refused before it starts a worker, naming `--concurrency 1` (Rule PF-15a) |
| PT5c | A plugin that logs from `init` and whose `cleanup` throws, and one whose `init` throws, at `--concurrency 1` and `2` | The same stderr and exit code: the line and the warning said once, or exit 3 with `Plugin "<name>" failed to initialize` (Rules PF-9a, PF-15a) |
| PT5d | A pool of two workers, and a pool of one whose worker is retired for an answer it could not read | Each worker that extracted a file initialized its plugins before its first and cleaned them up as the pool closed, the retired one among them (Rule PF-9a) |
| PT6 | The core's extraction run on one extractor per file, on two taking turns, and on three taking runs of two, each holding plugins of its own, over barrels read before and after they are extracted and an import resolver that warns once per instance and throws on some specifiers, one of them written in two files; and over a resolver that no extractor can create | The IR and every log line of the same scan on one extractor: the resolver's warning once, its first failure a warning, a failure for each file the failing specifier is written in, and the rest counted at the end; the failure to create the resolver once; and the trees that failed to release as one extractor reports them (Rule PF-19, §7.2.1) |
| PT7 | Pool size clamped by available memory | `--concurrency 8` with 512 MiB a worker: 8 workers on 4 GiB available, 4 on 2 GiB; with 256 MiB a worker, 3 on 1000 MiB and the main thread on 100 MiB; half the memory each when two scans run at once (Rule PF-2) |
| PT7a | Default pool size | One fewer than the processors; the main thread on one processor or under 256 KiB of source; one worker for each 256 KiB below that; half the spare processors each when two scans run at once. `--concurrency` holds however little the source; both are capped at the file count (Rule PF-2) |
| PT8 | A worker ends under one file with its next file already handed to it | That next file is extracted by another worker, and the IR holds it (Rule PF-14 step 3) |
| PT9 | A strict scan at `--concurrency 3` whose undeclared value sits in a file with later files after it; in the core, a pool on which the file after the fault finishes first | Stops at that file, with the exit code and stderr of `--concurrency 1`, and nothing of the later files said (§7.2 step 3) |
| PT11 | LSP enabled | Parse phase completes fully before LSP phase starts; no worker calls LSP (§10; Rule PF-17) |
| PT12 | Two lang plugins declare `wasmHeapPerWorkerMB` = 256 and 512, or 64 and none | Pool sizing uses 512, or the default 256 (Rule PF-2) |
| PT13 | A node handle outlives the tree it came from — the plugin kept one past `parseFile()`, or the worker kept one past the file's pipeline run (a bug, not a runtime failure) | Plugin conformance tests SHOULD detect this via lang-plugin's own test harness (see [lang-plugin.md](./lang-plugin.md) §9); the pool itself makes no additional check. Listed here for completeness — this is an invariant of the plugin contract. |
| PT14 | A pool on which a file finishes ahead of the files before it; a pool on which a file finishes after the scan has stopped | The progress count takes the file as it finishes, and takes none after the scan has stopped (§9) |
| PT15 | The core's extraction on a pool whose extraction rejects | The scan rejects with that error, and the pool is closed |
| PT15a | A worker asked for a file its extractor rejects, between two it extracts | That file rejects with the extractor's own error, and the worker extracts the next (§5.2) |
| PT16 | A scan with the cache, then the same scan again; each on one thread and on a pool; and with an effects plugin that throws classifying a call | The second takes every file from the cache and parses none; both write the IR, `stats.effectClassifyFailures` with it, and say the warnings of a scan without the cache (Rules PF-21, PF-25) |
| PT17 | A file whose own text changed; whose barrel changed; whose specifier the resolver maps elsewhere; whose language could, or could not, create its resolver; whose package's built output has other sources; a file added where a relative specifier it writes now finds one; and a file a framework plugin reads beside it, changed or added | That file extracted again, every unrelated file taken from the cache, and the IR the scan without the cache writes (Rule PF-24) |
| PT18 | An import resolver that warns as it first reads its configuration, and throws on one specifier; one that cannot be created, with another message than the run that kept the entries | A scan that takes every file says each warning once, and the message of this run (Rules PF-24, PF-25) |
| PT19 | A tree the language could not release; a parse that threw; a parse past its budget; another identity; entries that do not decompress; a cache directory that is a file | The file extracted again by the next scan; nothing taken under another identity; a torn entry extracted and written again; one warning that the cache could not be written, and the IR of a scan without it (Rules PF-23, PF-26, PF-27) |
| PT20 | An entry untouched for eight days, one a scan took since, and a second prune within a day; a directory, aged the same, where an entry would be | The first removed, the second kept, nothing removed by the second prune; the directory left, the entries beside it removed, and the next prune within a day removing nothing (Rule PF-28) |
| PT21 | An import resolver that, as it first reads its configuration, said a line when the entries were kept and says none now; said none then and says one now; said another then | Each answer it gave holding: the warnings of a scan without the cache, every file taken in the first case, and the file whose check said the new line extracted again in the others (Rule PF-25) |
| PT22 | An import resolver whose first read logs metadata holding a cycle, a BigInt or a property left `undefined`; an entry that decompresses and parses but lacks a field an extraction holds | The IR of a scan without the cache; each file that said it extracted again by every scan, and counted at debug level with the first named; the torn entry extracted and written again (Rules PF-26, PF-27) |
| PT23 | A change to the config, the Components, the workspace packages or a plugin's manifest; a plugin declaring `capabilities.readsWorkspace` | Every file extracted again; nothing kept or taken, and the debug line naming the plugin (Rules PF-23, PF-29) |
| PT24 | The code identity of a plugin kept in the workspace and of one installed as a package, each laid out in two directories; then a module the first imports, an asset one of its modules locates, its package's `type`, a file of the second's package outside the directory of its module and the version of a package it depends on, each changed; a read that fails, then succeeds | Each the same in both directories, and other after each change; the failed read not remembered (Rule PF-23) |
| PT25 | `aburi scan` whose code identity cannot be read; whose plugins include one loaded from a `data:` URL | The IR of `aburi scan --no-cache`, one warning that the cache is not used, and no cache written; no cache, and the debug line naming the plugin (Rules PF-23, PF-27) |

## 14. Design Decisions

### 14.1 Why `worker_threads` over `child_process`

Structured-clone `postMessage` is faster than piped stdout for the ~50 KB `SymbolCandidate[]` payload per file, and it exposes `Transferable` if a future optimization needs zero-copy passing of `ArrayBuffer`. `child_process` also incurs a Node startup penalty per worker (~40 ms) that `worker_threads` avoids. The base scan of `aburi diff` already ran on a worker thread ([cli-spec.md](./cli-spec.md) §14.1), so the pool adds no runtime requirement.

### 14.2 Why file-level shards instead of component-level

Component sizes skew heavily in real monorepos. A component-level shard leaves N-1 workers idle for the tail of the largest component. File-level shards give each worker a stream of similarly-sized work units, and the fold in file order (§7.2) preserves byte-identical output whichever worker extracts which file.

### 14.3 Why parser reuse is not adopted

An earlier draft of this document adopted parser reuse across files inside one worker (parser constructed once at worker startup, `parser.delete()` at shutdown), and a later one reserved a `capabilities.parserInjection` opt-in for it, on an estimate of 5–15 ms of construction a file. Measured, construction is three to four orders of magnitude cheaper. The TypeScript plugin loads `web-tree-sitter`'s runtime and each grammar once per thread, in its `init` (Rule PF-9a), and what is left per file is allocating a parser and pointing it at a grammar already loaded: 8 ms across cal-com's 5,063 files, where parsing them took about 3.3 s. Parsing the same files on one parser, `reset()` between them, took 3.2 to 3.7 s against 3.3 to 3.9 s on a parser each, the two ranges overlapping run to run. An API between the worker runtime and every language plugin, and a parser whose state outlives a file, buy nothing at that price, so neither is adopted and the per-file lifecycle of [lang-plugin.md](./lang-plugin.md) §8.1 stands without a pending refinement. Parse time is the grammar's work over the file, and the native binding, the one other Node runtime for the same grammar, does not shorten it (§12).

### 14.4 Why single-thread mode remains the reference implementation

Byte-identical determinism is only useful if the check has a definite ground truth. `--concurrency 1` is that ground truth. It also gives users a debugging escape hatch: any behavior only reproducible under the pool is by definition a pool bug, and it can be reproduced by rerunning under `--concurrency 1` and diffing. Every error the pool raises names it.

### 14.5 Why LSP is a separate phase

LSP servers are typically single-instance-per-workspace and stateful. Multiplexing them from N parse workers would add queue-contention on the LSP side without adding throughput. Running enrichment after parse also means the enricher sees the complete symbol universe, which it needs for cross-file `this`/`super` resolution.

### 14.6 Why two in flight, and every file asked for at once

With one file in flight a worker idles for a round trip after each file, waiting for the main thread to fold its answer and hand it the next. A third buys nothing, as a worker extracts one file at a time. The main thread asks for every file at once so that a worker can run ahead of a slow file rather than idle until it is folded; what it holds ahead is what the scan keeps anyway (§6.3), while the files still waiting are indices.

### 14.7 Why the next free worker, not a hash of the path

An earlier draft assigned each file to `stable_hash(path) mod pool_size`, for determinism at assignment. It bought none that reached output, which the fold in file order already makes independent of assignment (§7.2), and it cost load balance: a worker's share followed the hash rather than the files' cost, so the worker that drew the slow files finished last while the others idled. A barrel parsed on one worker or another is the one place where assignment could have shown, and the keys of §7.2.1 make what it says independent of which worker read it.

### 14.8 Why the default counts source bytes

A worker is not free. Starting one loads every plugin again, grammars included — about 300 ms measured — and a file costs about 1.4× on a worker what it costs inline, the difference being the round trip and the clone of its answer. Measured on Aburi's own repository (878 files) on four processors: 6.0 s on one thread, 4.4 s on two workers, 3.9 s on three and 3.8 s on four; on `packages/core` alone (184 files, 875 KiB): 2.2 s on one thread, 1.8 s on two and 1.9 s on three. Below about 256 KiB of source for each worker, a worker costs more than the extraction it takes off the others, and the default starts none for it. An explicit `--concurrency` is honoured however little the source, since it is the caller's own measurement of their machine.

### 14.9 Why what follows extraction stays on the main thread

Once the last file is folded, the scan resolves calls, propagates effects, fingerprints, checks the IR's integrity, writes the IR and renders the pages on the main thread, at any `--concurrency` (Rule PF-8). On `cal-com` (5,003 files, 113 Components, four processors) that is about 3.5 s of a 19 s scan, about 2 s less than before the changes below. Each step reads the whole Document, and the Document is on the main thread. Another thread would need its own copy of it. Getting a copy across is cheap: preparing cal-com's IR for a structured clone takes about 0.15 s, less than its pages take to render. Holding it is the cost, because the second copy adds the Document's size to peak RSS, and a scan that size is already measured against the 2 GiB budget (§2). So those steps are made cheaper instead of being moved. The pages are gathered in one pass over the IR, where filtering it for each Component cost the IR's size 113 times. NFC is skipped for every key and string with no code unit past U+007F, since NFC leaves those unchanged. The shape check spells a record's path only for a violation that names it. Splitting call resolution by Component has the same cost, because every worker would need the whole symbol table: a call in one Component can resolve into any other.

### 14.10 Why facts, not a dependency graph

A cache keyed by the file alone would hand back a stale classification whenever a barrel or a path alias changed under an unchanged file, and a cache keyed by every file the workspace holds would miss on every edit. The facts of Rule PF-24 are what extraction asked, recorded as it asked them, so an entry is invalidated by exactly the changes that would have changed its answer, and nothing else: an edit to one file re-extracts that file and the files that read it. They are checked by asking again rather than by comparing timestamps, so a fresh checkout of the base, whose files are all new to the file system, takes every entry its head wrote for the files the two share.
