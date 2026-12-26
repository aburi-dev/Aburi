import { spawnSync } from "node:child_process"
import { existsSync, rmSync, writeSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { availableParallelism, tmpdir } from "node:os"
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { parseConfig } from "@aburi/config"
import { compareCodeUnit, isLanguageId, type LspAnswers, type ScanProgress } from "@aburi/core"
import type { GitRenameMap } from "@aburi/diff"
import type { IR, LanguageId } from "@aburi/types"
import { classifyConfigError, loadPinnedConfig, type PinnedConfig } from "../config-load"
import type { LogLevel } from "../env"
import { CliError, errorMessage, internalFault, ScanSetupError } from "../errors"
import { listIndex } from "../git/index-listing"
import {
  linkInstalledDependencies,
  unlinkInstalledDependencies,
} from "../git/installed-dependencies"
import {
  assertNotShallow,
  assertNotSparse,
  assertRefResolvable,
  assertSingleMergeBase,
} from "../git/preflight"
import { collectRenames } from "../git/renames"
import { defaultGitRunner, type GitRunner, gitChildEnv } from "../git/runner"
import { submoduleIgnorePatterns } from "../git/submodules"
import { describeLinksReadAsSource, linksReadAsSource, plainFileLinks } from "../git/symlinks"
import { readIR } from "../ir-io"
import type { LogWrite } from "../logger"
import { cleanUpOnFatalSignal } from "../signal-cleanup"
import type { WarnFn } from "../warn"
import { resolveWorkspaceRoot } from "../workspace-root"
import { commitReader, readChangedFiles, type SideTexts, treeReader } from "./changed-files"
import type { RefSpec } from "./diff-inputs"
import { thrownByRevision } from "./revision-errors"
import { loadScanSetup, runScan } from "./scan"
import { reportScanIncidents } from "./scan-incidents"
import type { ScanReport } from "./scan-report"
import {
  type PortableScanOptions,
  SCAN_ON_THE_MAIN_THREAD,
  scanInThread,
  type ThreadedScan,
} from "./scan-thread"

export type DiffSide = "base" | "head"

export const SIDES: readonly DiffSide[] = ["base", "head"]

/** What `runDiff` is doing: a scan of one side, the end of that scan, or the comparison. */
export type DiffProgress =
  | { readonly kind: "scan"; readonly side: DiffSide; readonly progress: ScanProgress }
  | { readonly kind: "scanned"; readonly side: DiffSide }
  | { readonly kind: "comparing" }

export type ScanPair = Record<DiffSide, ScanReport>

export interface ScannedRevisions {
  baseIR: IR
  headIR: IR
  gitRenames: GitRenameMap | null
  scans: ScanPair
  /** The commit each side's ref names; a head read from the working tree is the one checked out. */
  commits: Record<DiffSide, string>
  /** How each side's config is named when the two read different ones; `null` when they read one. */
  configs: Partial<Record<DiffSide, string>> | null
  /** The base's scan, for a later run to read in place of scanning it again; null where none can. */
  keptBase: KeptBase | null
  /** What language servers answered about the head's files, where the run was given `lspAnswers`. */
  lspAnswers?: LspAnswers
  /** The files whose code changed, read while the checkouts they are in are still there. */
  changedFiles: SideTexts
}

/** A base scan a later run reads in place of its own while nothing the scan read has changed. */
export interface KeptBase {
  /** What the scan read besides the code: the commit, the config, and the submodules it left out. */
  readonly key: string
  /** The code that extracted it, as the extraction cache names that code. */
  readonly codeIdentity: string
  readonly ir: IR
  readonly report: Omit<ScanReport, "lspAnswers">
  /** The text of the files read so far, by IR path, for the lines a diff shows of them. */
  readonly texts: ReadonlyMap<string, string>
}

export interface RevisionScanContext {
  cwd: string
  git: GitRunner | undefined
  logLevel: LogLevel | undefined
  pinConfigOnce: () => Promise<PinnedConfig>
  warn: WarnFn
  log: LogWrite
  progress: ((progress: DiffProgress) => void) | undefined
  parallelScans: boolean | undefined
  concurrency: number | undefined
  /** The extraction cache both scans share, outside the directories they write into; `null` for none. */
  cacheDirectory: string | null
  /**
   * The workspace's output directory in the working tree: each scan passes over the graph view at
   * its place in the tree the scan reads.
   */
  outputDir: string
  /**
   * Each side scans on a worker thread of its own, so this thread loads no plugin: a process that
   * outlives the run keeps no plugin's module state, and loads a plugin rebuilt since afresh.
   */
  scansOffThread?: boolean
  /** The `--base-config` value: a config file, or `base` for the base revision's own copy. */
  baseConfig: string | undefined
  /** Stops both scans; the run rejects with its reason once neither writes any more. */
  signal?: AbortSignal
  /**
   * Set, even to null, to keep the base's scan for the next run: a head read from the working tree
   * and a base under the working tree's config, scanned with an extraction cache, are kept. The base
   * is read from it while its key and the head's code identity still match.
   */
  keptBase?: KeptBase | null
  /** Turns LSP enrichment on or off in both scans, over what the config says. */
  lsp?: boolean
  /** Set, to `noLspAnswers()` at first, to have both scans take an earlier run's answers and keep the head's. */
  lspAnswers?: LspAnswers
}

/** The `--base-config` value that names the base revision's copy of the head's config. */
const BASE_REVISION_CONFIG = "base"

/** A side's revision, checked out in a worktree of its own at `dir`. */
interface Checkout {
  dir: string
  ref: string
}

export async function scanRevisions(
  spec: RefSpec,
  context: RevisionScanContext,
): Promise<ScannedRevisions> {
  const { cwd, warn } = context
  const git = context.git ?? defaultGitRunner
  const named: Record<DiffSide, string> = {
    base: await assertRefResolvable(git, cwd, spec.base, "base"),
    head: await assertRefResolvable(git, cwd, spec.head, "head"),
  }
  await assertNotShallow(git, cwd)
  await assertNotSparse(git, cwd)
  const commits: Record<DiffSide, string> =
    spec.mergeBase === true
      ? { base: await assertSingleMergeBase(git, cwd, spec, named), head: named.head }
      : named
  // No ref names a merge base: git is given its full id, messages and paths its abbreviation.
  const mergeBase = spec.mergeBase === true ? await shortCommit(git, cwd, commits.base) : null

  const headIsWorkingTree = commits.head === (await checkedOutCommit(git, cwd))
  const pinnedConfig = await context.pinConfigOnce()
  const headWorkspaceRoot = await resolveWorkspaceRoot(cwd)
  const labels: Record<DiffSide, string> = {
    base:
      mergeBase === null
        ? labelFor("base", spec.base)
        : `merge base ${mergeBase} of "${spec.base}" and "${spec.head}"`,
    head: labelFor("head", headIsWorkingTree ? null : spec.head),
  }
  const shownCommits: Record<DiffSide, string | null> = {
    base: mergeBase === null ? await commitBesideRef(git, cwd, spec.base, commits.base) : null,
    head: headIsWorkingTree ? null : await commitBesideRef(git, cwd, spec.head, commits.head),
  }
  // What git checks out for each side, and how a path in that checkout is written.
  const revisions: Record<DiffSide, string> = {
    base: mergeBase === null ? spec.base : commits.base,
    head: spec.head,
  }
  const spelled: Record<DiffSide, string> = { base: mergeBase ?? spec.base, head: spec.head }
  const baseConfig = await baseConfigFor(context.baseConfig, {
    git,
    cwd,
    head: pinnedConfig,
    headWorkspaceRoot,
    ref: spelled.base,
    commit: commits.base,
    said: `${labels.base}${shownCommits.base === null ? "" : ` (${shownCommits.base})`}`,
  })
  const offThread = context.scansOffThread === true
  // A base scan under a config of its own could read the whole revision before a head that cannot
  // load its plugins fails, where under one config both fail before reading a file.
  if (baseConfig.shown !== null && !offThread) {
    await loadScanSetup(pinnedConfig, {}, headWorkspaceRoot)
  }
  // Read before either worktree exists, as every other check is, unless the head has an index
  // only once it is checked out.
  const workingTreeListing = headIsWorkingTree
    ? await headListing(await listIndex(git, headWorkspaceRoot), headWorkspaceRoot, warn)
    : null
  const tempParent = await mkdtemp(resolve(tmpdir(), "aburi-worktree-"))
  // Each side's checkout under a level of its own, so the leaf is free to be any name the workspace has.
  const checkoutOf = (side: DiffSide): Checkout => ({
    dir: resolve(tempParent, side, checkoutLeaf(headWorkspaceRoot)),
    ref: revisions[side],
  })
  const checkouts: Record<DiffSide, Checkout | null> = {
    base: checkoutOf("base"),
    head: headIsWorkingTree ? null : checkoutOf("head"),
  }
  const basePinned: PinnedConfig =
    baseConfig.inRevision === null
      ? baseConfig.pinned
      : { kind: "file", path: resolve(checkoutOf("base").dir, baseConfig.inRevision) }
  const pinnedFor = (side: DiffSide): PinnedConfig => (side === "base" ? basePinned : pinnedConfig)
  // A base the working tree's config and plugins scan reads nothing besides the code that can move
  // unseen: its commit's files, that config, the submodules the head's index leaves out, and the
  // graph view it passes over.
  const keyOfBase =
    context.keptBase !== undefined && workingTreeListing !== null && baseConfig.inRevision === null
      ? JSON.stringify({
          commit: commits.base,
          pinned: basePinned,
          config: (await loadPinnedConfig(basePinned)).config,
          submoduleIgnore: workingTreeListing.submoduleIgnore,
          root: headWorkspaceRoot,
          outputDir: context.outputDir,
        })
      : null
  const kept = keyOfBase !== null && context.keptBase?.key === keyOfBase ? context.keptBase : null
  const planned = SIDES.flatMap((side) => checkouts[side] ?? [])
  const added: string[] = []
  const linked: LinkedDirectory[] = []
  const withoutLspFor = new Set<LanguageId>()
  const checkOut = async (side: DiffSide, { dir, ref }: Checkout): Promise<void> => {
    await mkdir(dirname(dir), { recursive: true })
    await git.run(["worktree", "add", "--detach", dir, ref], { cwd })
    added.push(dir)
    listings[side] = await listIndex(git, dir)
    const enriched = await languagesWithServer(pinnedFor(side), context.lsp)
    if (enriched.length === 0) return
    try {
      await linkInstalledDependencies({
        checkoutRoot: dir,
        checkoutListing: listings[side],
        installedRoot: headWorkspaceRoot,
        made: (directory) => linked.push({ checkout: dir, directory }),
      })
    } catch (error) {
      for (const language of enriched) withoutLspFor.add(language)
      warn(
        `⚠ LSP enrichment is left out of both sides for ${enriched.join(", ")}: the installed dependencies could not be linked into the checkout of ${labels[side]} (${errorMessage(error)}), and what only one side resolves would read as a change.`,
      )
    }
  }

  const said = new Set<string>()
  const together = kept === null && (context.parallelScans ?? availableParallelism() >= 2)
  const listings: Record<DiffSide, string> = { base: "", head: "" }
  const plainLinks: Record<DiffSide, string[]> = { base: [], head: [] }
  const sayPlainFileLinks = (side: DiffSide, ir: IR): IR => {
    const read = linksReadAsSource(plainLinks[side], ir)
    if (read.length > 0) {
      const checkedOut = checkouts[side] === null ? "working-tree" : "fresh-checkout"
      warn(`⚠ ${labels[side]}: ${describeLinksReadAsSource(checkedOut, read)}`)
    }
    return ir
  }
  const writtenBy =
    (side: DiffSide) =>
    async (report: ScanReport): Promise<IR> => {
      const label = labels[side]
      const checkout = checkouts[side]
      if (checkout !== null && report.workspaceRoot !== checkout.dir) {
        throw internalFault(
          ` while scanning ${label}`,
          `the scan rooted at ${report.workspaceRoot} instead of the worktree ${checkout.dir}, so the two sides would describe different trees`,
          null,
        )
      }
      if (report.irPath === null) {
        throw new CliError(`Scan for ${label} produced no IR file.`, "runtime-error")
      }
      return await readIR(report.irPath)
    }
  const readerOf =
    (side: DiffSide) =>
    async (report: ScanReport): Promise<IR> => {
      reportScanIncidents(report, warn, labels[side], baseConfig.shown === null ? said : "labelled")
      return sayPlainFileLinks(side, await writtenBy(side)(report))
    }
  // A scan loads its config and plugins from the working tree, so a failure to load them is no
  // revision's, and is said as `aburi scan` says it; unless the base reads the config its revision holds.
  const failsWithoutRevision = (side: DiffSide, error: unknown): boolean =>
    error instanceof ScanSetupError && !(side === "base" && baseConfig.inRevision !== null)
  const failureOf =
    (side: DiffSide) =>
    async (error: unknown): Promise<unknown> => {
      const checkout = checkouts[side]
      if (checkout === null || failsWithoutRevision(side, error)) return error
      return thrownByRevision(error, {
        label: labels[side],
        ref: spelled[side],
        commit: shownCommits[side],
        worktree: checkout.dir,
      })
    }

  const releaseSignals = cleanUpOnFatalSignal(() => {
    const stillLinked = unlinkDependencies(linked, reportFromSignal)
    for (const { dir } of planned) {
      if (!stillLinked.has(dir)) removeCheckoutSynchronously(cwd, dir)
    }
    if (stillLinked.size === 0) removeTemporaryDirectorySynchronously(tempParent)
  })
  try {
    const gitRenames = await collectRenames(
      git,
      cwd,
      headIsWorkingTree
        ? { base: revisions.base, scratchIndex: resolve(tempParent, "index") }
        : { base: revisions.base, head: revisions.head },
      warn,
    )
    const rootOf = (side: DiffSide): string => checkouts[side]?.dir ?? headWorkspaceRoot
    let checkedOut = false
    const checkOutPlanned = async (): Promise<void> => {
      if (checkedOut) return
      checkedOut = true
      for (const side of SIDES) {
        const checkout = checkouts[side]
        if (checkout !== null) await checkOut(side, checkout)
      }
      plainLinks.base = await plainFileLinks(listings.base, rootOf("base"))
    }
    // A head read from the working tree is all a kept base leaves to check out.
    if (kept === null) await checkOutPlanned()
    const { submoduleIgnore, links } =
      workingTreeListing ?? (await headListing(listings.head, rootOf("head"), warn))
    plainLinks.head = links

    const sideScan = (side: DiffSide): SideScan => {
      const checkout = checkouts[side]
      const onThread = offThread || (together && side === "base")
      return {
        thread: onThread
          ? {
              name: labels[side],
              warn,
              mainThreadHint: offThread ? null : SCAN_ON_THE_MAIN_THREAD,
            }
          : null,
        options: {
          cwd: checkout?.dir ?? cwd,
          command: "diff",
          outputDir: resolve(tempParent, `${side}-out`),
          format: "json",
          pinnedConfig: pinnedFor(side),
          pluginRefRoot: headWorkspaceRoot,
          // A worktree is made without dependencies, so the working tree's installed ones stand in for them.
          ...(checkout === null ? {} : { installedRoot: headWorkspaceRoot }),
          ...(submoduleIgnore.length === 0 ? {} : { ignore: submoduleIgnore }),
          // Only this run reads it back, from a directory it deletes.
          compact: true,
          ...(context.logLevel === undefined ? {} : { logLevel: context.logLevel }),
          ...(context.concurrency === undefined ? {} : { concurrency: context.concurrency }),
          ...(context.lsp === undefined ? {} : { lsp: context.lsp }),
          ...(context.lspAnswers === undefined ? {} : { lspAnswers: context.lspAnswers }),
          ...(withoutLspFor.size === 0 ? {} : { withoutLspFor: [...withoutLspFor] }),
          cacheDirectory: context.cacheDirectory,
          scansAtOnce: together ? 2 : 1,
        },
        read: readerOf(side),
        failed: failureOf(side),
        ...reportOf(side, context.progress),
      }
    }
    const head = sideScan("head")
    const { log, signal } = context
    let scanned: ScannedSides
    if (kept === null) {
      const base = sideScan("base")
      scanned = together
        ? await scanTogether(base, head, log, signal)
        : await scanInTurn(base, head, log, signal)
    } else {
      const headReport = await scanSide(head, log, signal)
      if (
        headReport.codeIdentity === kept.codeIdentity &&
        !lostOnlyByBase({ base: kept.report, head: headReport })
      ) {
        scanned = {
          baseIR: kept.ir,
          headIR: await head.read(headReport),
          scans: { base: kept.report, head: headReport },
        }
      } else {
        // The code that extracts changed since the kept scan, and with it what the base reads as, or
        // the kept scan lost a language server that answers now.
        await checkOutPlanned()
        const base = sideScan("base")
        const baseReport = await scanSide(base, log, signal)
        const baseIR = await base.read(baseReport)
        scanned = {
          baseIR,
          headIR: await head.read(headReport),
          scans: { base: baseReport, head: headReport },
        }
      }
    }
    const { lspAnswers: _, ...baseReport } = scanned.scans.base
    const scannedBase = { ir: scanned.baseIR, report: baseReport }
    // Before a scan without the server, which has none of its answers, takes the place of this one.
    const { lspAnswers } = scanned.scans.head
    for (
      let uneven = unevenlyEnriched(scanned.scans);
      uneven.length > 0;
      uneven = unevenlyEnriched(scanned.scans)
    ) {
      const { scans } = scanned
      const lost = uneven.filter((language) => !withoutLspFor.has(language))
      if (lost.length > 0) {
        const losers = SIDES.filter((side) =>
          lostLanguages(scans[side]).some((language) => lost.includes(language)),
        )
        warn(
          `⚠ LSP enrichment is left out of both sides for ${lost.join(", ")}: ${losers.map((side) => labels[side]).join(" and ")} lost the language server, and what only one side resolves would read as a change.`,
        )
        for (const language of lost) withoutLspFor.add(language)
      }
      const again = async (side: DiffSide): Promise<[ScanReport, IR] | null> => {
        if (!scans[side].lspAnsweredLanguages.some((l) => uneven.includes(l))) return null
        if (side === "base") await checkOutPlanned()
        const { report: _, ...unreported } = sideScan(side)
        // What the scan has to say, its first run said.
        const report = await scanSide(unreported, () => {}, signal)
        return [report, await writtenBy(side)(report)]
      }
      const [baseScan, baseIR] = (await again("base")) ?? [scans.base, scanned.baseIR]
      const [headScan, headIR] = (await again("head")) ?? [scans.head, scanned.headIR]
      scanned = { baseIR, headIR, scans: { base: baseScan, head: headScan } }
    }
    const readBase = checkedOut ? treeReader(rootOf("base")) : commitReader(git, cwd, commits.base)
    const changedFiles = await readChangedFiles(
      { base: scanned.baseIR, head: scanned.headIR },
      {
        base: async (file) => kept?.texts.get(file) ?? (await readBase(file)),
        head: treeReader(rootOf("head")),
      },
    )
    const keptBase: KeptBase | null =
      keyOfBase === null || scannedBase.report.codeIdentity === null
        ? null
        : {
            ...scannedBase,
            key: keyOfBase,
            codeIdentity: scannedBase.report.codeIdentity,
            texts: new Map([...(kept?.texts ?? []), ...changedFiles.base]),
          }
    return {
      ...scanned,
      changedFiles,
      gitRenames,
      commits,
      configs: baseConfig.shown,
      keptBase,
      ...(lspAnswers === undefined ? {} : { lspAnswers }),
    }
  } finally {
    // Failures here only warn: a throw from `finally` would replace the error that ended the scan.
    const stillLinked = unlinkDependencies(linked, warn)
    for (const checkout of added) {
      if (stillLinked.has(checkout)) continue
      try {
        await git.run(["worktree", "remove", "--force", checkout], { cwd })
      } catch (error) {
        warn(
          `⚠ git worktree cleanup failed for "${checkout}"; ${errorMessage(error)}. Consider running \`git worktree prune\`.`,
        )
      }
    }
    if (stillLinked.size === 0) {
      try {
        await rm(tempParent, { recursive: true, force: true })
      } catch (error) {
        warn(
          `⚠ Failed to remove the temporary directory "${tempParent}"; ${errorMessage(error)}. It can be deleted by hand.`,
        )
      }
    }
    releaseSignals()
  }
}

/** The config the base scan reads, and how the report names each side's when they differ. */
interface BaseConfig {
  readonly pinned: PinnedConfig
  /**
   * The workspace-relative path of the base revision's own copy, which the base scan reads from its
   * checkout in place of `pinned`; `null` for a config read from the working tree.
   */
  readonly inRevision: string | null
  readonly shown: Partial<Record<DiffSide, string>> | null
}

async function baseConfigFor(
  requested: string | undefined,
  context: {
    readonly git: GitRunner
    readonly cwd: string
    readonly head: PinnedConfig
    readonly headWorkspaceRoot: string
    readonly ref: string
    readonly commit: string
    /** The base revision as its scan's failures name it: `base ref "main" (abc1234)`. */
    readonly said: string
  },
): Promise<BaseConfig> {
  const { git, cwd, head } = context
  const shared: BaseConfig = { pinned: head, inRevision: null, shown: null }
  if (requested === undefined) return shared
  const headPath = head.kind === "file" ? head.path : null
  // Compared as read, so that two copies apart only in comments, layout, key order, line endings or
  // a byte-order mark are one.
  const headConfig = (await loadPinnedConfig(head)).config
  const shownHead = headPath === null ? {} : { head: shownPath(cwd, headPath) }
  if (requested === BASE_REVISION_CONFIG) {
    if (headPath === null) {
      throw new CliError(
        "--base-config base reads the base revision's copy of the head's config, and the head reads no config file: name a config file instead.",
        "input-error",
      )
    }
    const inRevision = relative(context.headWorkspaceRoot, headPath)
    if (inRevision === ".." || inRevision.startsWith(`..${sep}`) || isAbsolute(inRevision)) {
      throw new CliError(
        `--base-config base reads the base revision's copy of ${headPath}, which is outside the repository at ${context.headWorkspaceRoot}: name a config file instead.`,
        "input-error",
      )
    }
    const spelled = inRevision.split(sep).join("/")
    const source = `${context.ref}:${spelled}`
    const text = await revisionConfigText(git, cwd, context.commit, spelled, context.ref)
    let baseConfig: unknown
    try {
      baseConfig = parseConfig(text, source)
    } catch (error) {
      const refused = classifyConfigError(error)
      throw new CliError(`${context.said}: ${refused.message}`, refused.code, { cause: error })
    }
    if (isDeepStrictEqual(baseConfig, headConfig)) return shared
    return { pinned: head, inRevision, shown: { base: source, ...shownHead } }
  }
  const pinned: PinnedConfig = { kind: "file", path: resolve(cwd, requested) }
  // Refused here as `--config` would refuse it, before any worktree is made.
  if (isDeepStrictEqual((await loadPinnedConfig(pinned)).config, headConfig)) return shared
  return {
    pinned,
    inRevision: null,
    shown: { base: shownPath(cwd, pinned.path), ...shownHead },
  }
}

/** `path` from `cwd`, `/`-separated, or whole where no relative path reaches it. */
function shownPath(cwd: string, path: string): string {
  const fromCwd = relative(cwd, path)
  return (isAbsolute(fromCwd) ? path : fromCwd).split(sep).join("/")
}

/**
 * The text a checkout of `commit` writes at `path`, a file the base revision holds as one. Anything
 * else there is refused by what it is, and a git that will not answer with what it said.
 */
async function revisionConfigText(
  git: GitRunner,
  cwd: string,
  commit: string,
  path: string,
  ref: string,
): Promise<string> {
  const refused = (held: string) =>
    new CliError(
      `The base revision ${ref} holds ${held}, so --base-config base has no config to read: name a config file instead.`,
      "input-error",
    )
  const unanswered = (step: string, error: unknown) =>
    new CliError(
      `git could not ${step} ${path} in the base revision ${ref}: ${errorMessage(error).trim()}`,
      "runtime-error",
      { cause: error },
    )
  let listing: string
  try {
    listing = (await git.run(["ls-tree", "-z", "--full-tree", commit, "--", path], { cwd })).stdout
  } catch (error) {
    throw unanswered("list", error)
  }
  const entry = listing
    .split("\0")
    .map((line) => /^(\d+) (\w+) \w+\t(.*)$/s.exec(line))
    .find((match) => match?.[3] === path)
  if (entry === undefined || entry === null) throw refused(`no ${path}`)
  const [, mode, type] = entry
  if (mode === "120000") throw refused(`${path} as a symbolic link, which it does not follow`)
  if (type === "tree") throw refused(`${path} as a directory`)
  if (type === "commit") throw refused(`${path} as a submodule`)
  try {
    return (await git.run(["cat-file", "--filters", `${commit}:${path}`], { cwd })).stdout
  } catch (error) {
    throw unanswered("read", error)
  }
}

/** The commit the working tree at `cwd` stands for, when it has one. */
async function checkedOutCommit(git: GitRunner, cwd: string): Promise<string | null> {
  try {
    const { stdout } = await git.run(["rev-parse", "--verify", "HEAD^{commit}"], { cwd })
    return stdout.trim()
  } catch {
    // A branch with no commit yet, checked out while the refs compared are elsewhere.
    return null
  }
}

/** What the head's index says the scans must know: its submodules, and its links git wrote as files. */
interface HeadListing {
  submoduleIgnore: string[]
  links: string[]
}

async function headListing(index: string, root: string, warn: WarnFn): Promise<HeadListing> {
  return {
    submoduleIgnore: submoduleIgnorePatterns(index, warn),
    links: await plainFileLinks(index, root),
  }
}

interface SideScan {
  options: PortableScanOptions
  /** Where the side scans when not on this thread; null for this thread. */
  thread: Pick<ThreadedScan, "name" | "warn" | "mainThreadHint"> | null
  read: (report: ScanReport) => Promise<IR>
  /** What the side's scan, wherever it ran, fails with in place of what it threw. */
  failed: (error: unknown) => Promise<unknown>
  report?: SideReport
}

interface SideReport {
  progress: (progress: ScanProgress) => void
  /** Called once the side's scan has returned, whatever it returned. */
  scanned: () => void
}

type LspOutcomes = Record<DiffSide, Pick<ScanReport, "lspEnrichment" | "lspAnsweredLanguages">>

const lostLanguages = (report: LspOutcomes[DiffSide]): readonly LanguageId[] =>
  report.lspEnrichment?.languagesDisabled ?? []

/** Whether a server the base's scan lost answers the head's. */
function lostOnlyByBase({ base, head }: LspOutcomes): boolean {
  return lostLanguages(base).some(
    (language) =>
      head.lspAnsweredLanguages.includes(language) && !lostLanguages(head).includes(language),
  )
}

/**
 * The languages a side lost the server of, where either side's IR holds what a server answered, so
 * the two sides may differ by it.
 */
function unevenlyEnriched(scans: LspOutcomes): LanguageId[] {
  const lost = new Set(SIDES.flatMap((side) => lostLanguages(scans[side])))
  return [...lost]
    .filter((language) => SIDES.some((side) => scans[side].lspAnsweredLanguages.includes(language)))
    .sort(compareCodeUnit)
}

type ScannedSides = Pick<ScannedRevisions, "baseIR" | "headIR" | "scans">

function reportOf(
  side: DiffSide,
  report: ((progress: DiffProgress) => void) | undefined,
): Pick<SideScan, "report"> {
  if (report === undefined) return {}
  return {
    report: {
      progress: (progress) => report({ kind: "scan", side, progress }),
      scanned: () => report({ kind: "scanned", side }),
    },
  }
}

/** `runScan` for one side, on the thread it scans on, its end reported however it ended. */
async function scanSide(side: SideScan, log: LogWrite, signal?: AbortSignal): Promise<ScanReport> {
  const reporting = {
    log,
    ...(side.report === undefined ? {} : { progress: side.report.progress }),
    ...(signal === undefined ? {} : { signal }),
  }
  try {
    return side.thread === null
      ? await runScan({ ...side.options, ...reporting })
      : await scanInThread(side.options, { ...side.thread, ...reporting })
  } catch (error) {
    // A scan stopped, by the caller or for the other side's failure, is discarded unread.
    throw signal?.aborted === true ? error : await side.failed(error)
  } finally {
    side.report?.scanned()
  }
}

async function scanInTurn(
  base: SideScan,
  head: SideScan,
  log: LogWrite,
  signal: AbortSignal | undefined,
): Promise<ScannedSides> {
  const baseScan = await scanSide(base, log, signal)
  const baseIR = await base.read(baseScan)
  const headScan = await scanSide(head, log, signal)
  const headIR = await head.read(headScan)
  return { baseIR, headIR, scans: { base: baseScan, head: headScan } }
}

/**
 * The base on a thread of its own while the head runs beside it. What the run says, and which
 * failure ends it, is what `scanInTurn` would have: the head's log is held until the base is
 * through, and a base that fails stops the head and discards it, as the head would never have
 * started. The head still writes under the run's temporary directory until it stops, so the
 * cleanup waits for it.
 */
async function scanTogether(
  base: SideScan,
  head: SideScan,
  log: LogWrite,
  signal: AbortSignal | undefined,
): Promise<ScannedSides> {
  const headLog = heldLog(log)
  const stopHead = new AbortController()
  const headScan = scanSide(
    head,
    headLog.write,
    signal === undefined ? stopHead.signal : AbortSignal.any([stopHead.signal, signal]),
  )
  const headStopped = headScan.then(
    () => undefined,
    () => undefined,
  )
  const stopped = async (): Promise<void> => {
    stopHead.abort()
    await headStopped
  }
  let baseIR: IR
  let baseScan: ScanReport
  try {
    baseScan = await scanSide(base, log, signal)
    baseIR = await base.read(baseScan)
  } catch (error) {
    await stopped()
    throw error
  }
  headLog.release()
  const headReport = await headScan
  const headIR = await head.read(headReport)
  return { baseIR, headIR, scans: { base: baseScan, head: headReport } }
}

function heldLog(log: LogWrite): { write: LogWrite; release: () => void } {
  let held: Parameters<LogWrite>[] | null = []
  return {
    write: (line, level) => {
      if (held === null) log(line, level)
      else held.push([line, level])
    },
    release: () => {
      for (const [line, level] of held ?? []) log(line, level)
      held = null
    },
  }
}

/**
 * The languages a side's scan asks a server about, `enabled` standing in for what its config says;
 * a config that cannot be read is the scan's to report.
 */
async function languagesWithServer(
  pinned: PinnedConfig,
  enabled: boolean | undefined,
): Promise<LanguageId[]> {
  try {
    const { lsp } = (await loadPinnedConfig(pinned)).config
    return (enabled ?? lsp?.enabled) === true
      ? Object.keys(lsp?.servers ?? {})
          .filter(isLanguageId)
          .sort(compareCodeUnit)
      : []
  } catch {
    return []
  }
}

/** A directory of links to the installed dependencies, made in the worktree `checkout`. */
interface LinkedDirectory {
  readonly checkout: string
  readonly directory: string
}

/**
 * Answers with the checkouts a link is left in, which neither git nor a recursive delete is to
 * remove: a tool that follows the link deletes the working tree's own installed packages.
 */
function unlinkDependencies(linked: readonly LinkedDirectory[], say: WarnFn): Set<string> {
  const stillLinked = new Set<string>()
  for (const { checkout, directory } of linked) {
    try {
      unlinkInstalledDependencies(directory)
    } catch (error) {
      stillLinked.add(checkout)
      say(
        `⚠ Links to the installed dependencies are left in "${directory}"; ${errorMessage(error)}. Its checkout is left in place, since removing it could delete what they lead to: remove the links, then run \`git worktree remove --force "${checkout}"\`.`,
      )
    }
  }
  return stillLinked
}

function removeCheckoutSynchronously(cwd: string, worktreeDir: string): void {
  // Read first, so a checkout the `finally` already removed is not reported as a failed remove.
  const hadCheckout = existsSync(worktreeDir)
  const removal = spawnSync("git", ["worktree", "remove", "--force", worktreeDir], {
    cwd,
    env: gitChildEnv(),
    stdio: "ignore",
  })
  if (hadCheckout && (removal.error !== undefined || removal.status !== 0)) {
    const why = removal.error?.message ?? `git exited ${removal.status ?? removal.signal}`
    // No `git worktree prune`: it would also remove prunable worktrees other people or tools made.
    reportFromSignal(
      `⚠ git worktree cleanup failed for "${worktreeDir}"; ${why}. Consider running \`git worktree prune\`.`,
    )
  }
}

function removeTemporaryDirectorySynchronously(tempParent: string): void {
  try {
    rmSync(tempParent, { recursive: true, force: true })
  } catch (error) {
    reportFromSignal(
      `⚠ Failed to remove the temporary directory "${tempParent}"; ${errorMessage(error)}. It can be deleted by hand.`,
    )
  }
}

function reportFromSignal(message: string): void {
  // Not `warn`: its asynchronous write to a pipe is not flushed before the signal is re-raised.
  try {
    writeSync(2, `${message}\n`)
  } catch {
    // stderr may have gone with the terminal (SIGHUP); a throw would skip the rest of the cleanup.
  }
}

/**
 * The abbreviated id to say beside `ref`, as `git rev-parse --short` prints it; `null` when `ref` is
 * itself an abbreviation of `commit`, which git takes from four hex digits up, in either case.
 */
async function commitBesideRef(
  git: GitRunner,
  cwd: string,
  ref: string,
  commit: string,
): Promise<string | null> {
  if (
    /^[0-9a-f]{4,40}$/i.test(ref) &&
    commit.startsWith(ref.toLowerCase()) &&
    !(await namesARef(git, cwd, ref))
  ) {
    return null
  }
  return await shortCommit(git, cwd, commit)
}

/** `commit` abbreviated as `git rev-parse --short` prints it. */
async function shortCommit(git: GitRunner, cwd: string, commit: string): Promise<string> {
  try {
    return (await git.run(["rev-parse", "--short", commit], { cwd })).stdout.trim()
  } catch {
    return commit.slice(0, 7)
  }
}

/** Whether git reads `ref` as a branch or tag, which it prefers to an id spelled the same. */
async function namesARef(git: GitRunner, cwd: string, ref: string): Promise<boolean> {
  try {
    const { stdout } = await git.run(["rev-parse", "--symbolic-full-name", ref], { cwd })
    return stdout.trim().length > 0
  } catch {
    return false
  }
}

// Git gives no worktree the name `@`, and the root of a filesystem has none. A Component that takes
// its id and name from either directory has `root` for both, which a checkout of that name gives too.
function checkoutLeaf(headWorkspaceRoot: string): string {
  const leaf = basename(headWorkspaceRoot)
  return leaf.length === 0 || leaf === "@" ? "root" : leaf
}

function labelFor(side: DiffSide, ref: string | null): string {
  return ref === null ? "head (working tree)" : `${side} ref "${ref}"`
}
