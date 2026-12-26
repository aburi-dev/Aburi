import { basename, dirname, resolve } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { CONFIG_FILENAMES, type LoadedConfig, parseConfig } from "@aburi/config"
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
  readonly warn: WarnFn
}

/** The gate a config writes, and the config as a message names it. */
export interface WrittenGate extends ConfiguredGate {
  readonly source: string
}

const UNGATED: ConfiguredGate = { clauses: null, scope: null }

/** The gate the config of the run writes. Throws where a clause of it is none. */
export function writtenGate(loaded: LoadedConfig, cwd: string): WrittenGate {
  if (!loaded.found) return { ...UNGATED, source: "the working tree" }
  return { ...configuredGate(loaded.config, loaded.source), source: shownPath(cwd, loaded.source) }
}

/**
 * The gate a ref diff is held to is the one its base revision writes, so that a change cannot
 * loosen the gate it is judged by; the head's applies where the base writes none. A scope goes with
 * the clauses it was written beside, and beside `--fail-on` only the base's narrows.
 */
export async function resolveGate(
  flags: GateFlags,
  ofHead: WrittenGate,
  base: BaseRevision | null,
  context: GateContext,
): Promise<Gate> {
  if (flags.clauses !== undefined && flags.scope !== undefined) {
    return { clauses: flags.clauses, scope: flags.scope, setBy: null }
  }
  const ofBase = base === null ? ofHead : await gateOfRevision(base, ofHead, context)
  const isBaseHeld = flags.clauses !== undefined || ofBase.clauses !== null
  const held = isBaseHeld ? ofBase : ofHead
  if (isBaseHeld && differs(ofBase, ofHead, flags)) {
    context.warn(
      `⚠ The diff.failOn and diff.failOnScope this diff is held to are those of ${ofBase.source}; ${ofHead.source} writes them otherwise, which applies once a base holds it.`,
    )
  }
  return {
    clauses: flags.clauses ?? held.clauses ?? [],
    scope: flags.scope ?? held.scope ?? undefined,
    setBy: flags.clauses === undefined ? held.source : null,
  }
}

/** Whether the head writes a half of the gate that no flag takes the place of in another way. */
function differs(base: ConfiguredGate, head: ConfiguredGate, flags: GateFlags): boolean {
  const read = (gate: ConfiguredGate) => [
    flags.clauses === undefined ? gate.clauses : null,
    flags.scope === undefined ? gate.scope : null,
  ]
  return !isDeepStrictEqual(read(base), read(head))
}

async function gateOfRevision(
  { commit, spelled }: BaseRevision,
  ofHead: WrittenGate,
  { cwd, git = defaultGitRunner, configPath, warn }: GateContext,
): Promise<WrittenGate> {
  const unread = (reason: string): WrittenGate => {
    warn(
      `⚠ The gate of the base revision could not be read (${reason}), so this diff is held to the one ${ofHead.source} writes.`,
    )
    return ofHead
  }
  try {
    const paths = await configPathsIn(git, cwd, configPath)
    if (paths.length === 0) return ofHead
    const entries = await revisionEntries(git, cwd, commit, paths)
    const path = paths.find((candidate) => entries.has(candidate))
    if (path === undefined) return { ...UNGATED, source: spelled }
    const source = `${spelled}:${path}`
    const entry = entries.get(path)
    if (entry?.kind === "other") return unread(`${spelled} holds ${entry.held}`)
    const config = parseConfig(await revisionText(git, cwd, commit, path), source)
    return { ...configuredGate(config, source), source }
  } catch (error) {
    return unread(errorMessage(error).trim())
  }
}

/**
 * Where the repository would hold the config, the one discovery takes first ahead and each path
 * from the repository's root. None for a config named outside it, which every revision shares.
 */
async function configPathsIn(
  git: GitRunner,
  cwd: string,
  configPath: string | undefined,
): Promise<string[]> {
  const here = await placeInRepository(git, cwd)
  if (configPath === undefined) {
    return withAncestors(here.prefix).flatMap((directory) =>
      CONFIG_FILENAMES.map((name) => `${directory}${name}`),
    )
  }
  let there: Awaited<ReturnType<typeof placeInRepository>>
  try {
    there = await placeInRepository(git, dirname(resolve(cwd, configPath)))
  } catch {
    // Git answers for a directory in no repository as for one it cannot enter.
    return []
  }
  return there.root === here.root ? [`${there.prefix}${basename(configPath)}`] : []
}

/** The repository `directory` is in, and the directory from its root: `packages/api/`, or empty. */
async function placeInRepository(
  git: GitRunner,
  directory: string,
): Promise<{ root: string; prefix: string }> {
  const asked = async (question: string) =>
    (await git.run(["rev-parse", question], { cwd: directory })).stdout.replace(/\r?\n$/, "")
  return { root: await asked("--show-toplevel"), prefix: await asked("--show-prefix") }
}

/** `a/b/` as `a/b/`, `a/` and the root's empty name. */
function withAncestors(prefix: string): string[] {
  const names = prefix.split("/").slice(0, -1)
  return names.map((_, index) => `${names.slice(0, names.length - index).join("/")}/`).concat("")
}
