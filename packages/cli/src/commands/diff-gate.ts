import { realpath } from "node:fs/promises"
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path"
import { isDeepStrictEqual } from "node:util"
import {
  CONFIG_FILENAMES,
  findConfig,
  type LoadedConfig,
  parseConfig,
  readConfigFile,
} from "@aburi/config"
import { testFilePredicate } from "@aburi/core"
import type { Config } from "@aburi/types"
import { type ConfiguredGate, configuredGate } from "../configured-gate"
import { errorMessage } from "../errors"
import type { FailOnClause, FailOnScope } from "../fail-on"
import { revisionEntries, revisionText } from "../git/revision-file"
import { defaultGitRunner, type GitRunner } from "../git/runner"
import type { WarnFn } from "../warn"
import { shownPath } from "./diff-revisions"

/** What a run fails on. */
export interface Gate {
  readonly clauses: readonly FailOnClause[]
  readonly scope: FailOnScope | undefined
  /** The config the clauses are written in, as a message names it; null for `--fail-on`'s. */
  readonly setBy: string | null
  /** Which files the gate takes for tests, where the documents were marked by another config. */
  readonly isTestFile: ((file: string) => boolean) | null
}

/** What the command line writes of the gate: each half takes the place of the configs'. */
export interface GateFlags {
  readonly clauses: readonly FailOnClause[] | undefined
  readonly scope: FailOnScope | undefined
}

/** The base revision of a ref diff. */
export interface BaseRevision {
  readonly commit: string
  /** What a path in the revision is led by: `main` in `main:aburi.json`. */
  readonly spelled: string
}

interface GateContext {
  readonly cwd: string
  readonly git: GitRunner | undefined
  /** The config the command line names; undefined where discovery finds it. */
  readonly configPath: string | undefined
  /** Whether one config said what both scans read, so that neither shows what an edit to it hid. */
  readonly areScannedAlike: boolean
  readonly warn: WarnFn
}

/** The gate a config writes, the config, and how a message names it. */
export interface WrittenGate extends ConfiguredGate {
  readonly config: Config
  readonly source: string
}

/** The gate the config of the run writes. Throws where a clause of it is none. */
export function writtenGate(loaded: LoadedConfig, cwd: string): WrittenGate {
  if (!loaded.found) return gateWithout("the working tree")
  return gateOf(loaded.config, loaded.source, shownPath(cwd, loaded.source))
}

function gateOf(config: Config, path: string, source: string): WrittenGate {
  return { ...configuredGate(config, path), config, source }
}

/** The gate of a revision that holds no config. */
function gateWithout(source: string): WrittenGate {
  return { clauses: null, scope: null, config: {}, source }
}

/**
 * The gate a ref diff is held to is the one its base revision writes, so that a change cannot
 * loosen the gate it is judged by; the head's applies where the base writes none. A scope goes with
 * the clauses it was written beside, and beside `--fail-on` only the base's narrows. Which files
 * are tests is the base's to say as well, whichever flag narrows by it.
 */
export async function resolveGate(
  flags: GateFlags,
  ofHead: WrittenGate,
  base: BaseRevision | null,
  context: GateContext,
): Promise<Gate> {
  const ofBase = base === null ? ofHead : await gateOfRevision(base, ofHead, context)
  const isBaseHeld = flags.clauses !== undefined || ofBase.clauses !== null
  const held = isBaseHeld ? ofBase : ofHead
  const clauses = flags.clauses ?? held.clauses ?? []
  const areTestsHeld =
    held !== ofHead && !isDeepStrictEqual(held.config.testFiles, ofHead.config.testFiles)
  if (held !== ofHead && clauses.length > 0) {
    const overruled = [
      ...(flags.clauses === undefined && !isDeepStrictEqual(held.clauses, ofHead.clauses)
        ? ["diff.failOn"]
        : []),
      ...(flags.scope === undefined && !isDeepStrictEqual(held.scope, ofHead.scope)
        ? ["diff.failOnScope"]
        : []),
      ...(areTestsHeld ? ["testFiles"] : []),
    ]
    if (overruled.length > 0) {
      context.warn(
        `⚠ This diff is held to the ${andList(overruled)} of ${held.source}; ${ofHead.source} writes ${overruled.length > 1 ? "them" : "it"} otherwise, which applies once a base holds it.`,
      )
    }
    const scanned = context.areScannedAlike ? keysThatShapeScans(held.config, ofHead.config) : []
    if (scanned.length > 0) {
      context.warn(
        `⚠ ${ofHead.source} writes ${andList(scanned)} otherwise than ${held.source}, and both revisions are scanned as ${ofHead.source} says: the gate cannot count what that leaves out, as it does under --base-config base.`,
      )
    }
    const [was, is] = [held, ofHead].map(({ config }) => config.diff?.nameSignatureThreshold)
    if ((was ?? null) !== (is ?? null)) {
      context.warn(
        `⚠ ${ofHead.source} writes diff.nameSignatureThreshold otherwise than ${held.source}, and this diff pairs Symbols as ${ofHead.source} says: the gate counts no removal of a Symbol paired with another.`,
      )
    }
  }
  return {
    clauses,
    scope: flags.scope ?? held.scope ?? undefined,
    setBy: flags.clauses === undefined ? held.source : null,
    isTestFile: areTestsHeld ? testFilePredicate(held.config) : null,
  }
}

/** The config keys that say how a run writes, or gates, what its scans hold. */
const SHAPES_NO_SCAN: ReadonlySet<string> = new Set([
  "$schema",
  "diff",
  "minParsedFileRatio",
  "output",
  "strict",
  "testFiles",
])

/** The keys two configs write otherwise that decide what a scan holds. */
function keysThatShapeScans(base: Config, head: Config): string[] {
  const written = new Set([...Object.keys(base), ...Object.keys(head)])
  const [was, is] = [new Map(Object.entries(base)), new Map(Object.entries(head))]
  return [...written]
    .filter((key) => !SHAPES_NO_SCAN.has(key) && !isDeepStrictEqual(was.get(key), is.get(key)))
    .toSorted()
}

function andList(items: readonly string[]): string {
  return new Intl.ListFormat("en").format(items)
}

async function gateOfRevision(
  { commit, spelled }: BaseRevision,
  ofHead: WrittenGate,
  { cwd, git = defaultGitRunner, configPath, warn }: GateContext,
): Promise<WrittenGate> {
  const unread = (reason: string): WrittenGate => {
    warn(
      `⚠ The config of the base revision could not be read (${reason}), so this diff is gated by the one ${ofHead.source} writes.`,
    )
    return ofHead
  }
  try {
    const repository = await repositoryAt(git, cwd)
    const paths = await configPathsIn(repository, cwd, configPath)
    if (paths.length === 0) return ofHead
    const entries = await revisionEntries(git, cwd, commit, paths)
    const path = paths.find((candidate) => entries.has(candidate))
    if (path === undefined) {
      const outside = configPath === undefined ? await configAbove(repository, cwd) : null
      return outside ?? gateWithout(spelled)
    }
    const source = `${spelled}:${path}`
    const entry = entries.get(path)
    if (entry?.kind === "other") return unread(`${spelled} holds ${entry.held}`)
    return gateOf(parseConfig(await revisionText(git, cwd, commit, path), source), source, source)
  } catch (error) {
    return unread(errorMessage(error).trim())
  }
}

/** The repository a directory is in, and the directory from its root: `packages/api/`, or empty. */
interface Repository {
  readonly root: string
  readonly prefix: string
}

async function repositoryAt(git: GitRunner, cwd: string): Promise<Repository> {
  const asked = async (question: string) =>
    (await git.run(["rev-parse", question], { cwd })).stdout.replace(/\r?\n$/, "")
  return { root: await asked("--show-toplevel"), prefix: await asked("--show-prefix") }
}

/**
 * Where the repository would hold the config, the one discovery takes first ahead and each path
 * from the repository's root. None for a config named outside it, which every revision shares.
 */
async function configPathsIn(
  repository: Repository,
  cwd: string,
  configPath: string | undefined,
): Promise<string[]> {
  if (configPath === undefined) {
    return withAncestors(repository.prefix).flatMap((directory) =>
      CONFIG_FILENAMES.map((name) => `${directory}${name}`),
    )
  }
  // Placed by its path: git, asked from another directory under a hook's GIT_DIR, names that one
  // the root.
  const directory = await realpath(dirname(resolve(cwd, configPath)))
  const fromRoot = relative(await realpath(repository.root), directory)
  if (isAbsolute(fromRoot) || fromRoot.split(sep)[0] === "..") return []
  return [[...fromRoot.split(sep), basename(configPath)].filter((name) => name !== "").join("/")]
}

/** The gate of the config discovery comes to above the repository, which every revision shares. */
async function configAbove({ root }: Repository, cwd: string): Promise<WrittenGate | null> {
  const path = await findConfig({ cwd: dirname(resolve(root)) })
  return path === null ? null : gateOf(await readConfigFile(path), path, shownPath(cwd, path))
}

/** `a/b/` as `a/b/`, `a/` and the root's empty name. */
function withAncestors(prefix: string): string[] {
  const names = prefix.split("/").slice(0, -1)
  return names.map((_, index) => `${names.slice(0, names.length - index).join("/")}/`).concat("")
}
