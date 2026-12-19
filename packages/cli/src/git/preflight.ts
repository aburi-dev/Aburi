import { dirname, join, resolve } from "node:path"
import { CliError, errorCode, errorMessage } from "../errors"
import { pathExists } from "../fs-probe"
import { GitCommandError, type GitRunner } from "./runner"

export const GIT_NOT_FOUND =
  "git executable not found in PATH. aburi diff <base>..<head> requires a working git installation. Install git or use --base/--head with pre-generated IR files."

/** The commit `ref` names, a tag peeled to the commit it tags. */
export async function assertRefResolvable(
  git: GitRunner,
  cwd: string,
  ref: string,
  role: "base" | "head",
): Promise<string> {
  let object: string
  try {
    object = (await git.run(["rev-parse", "--verify", ref], { cwd })).stdout.trim()
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      throw new CliError(GIT_NOT_FOUND, "runtime-error", { cause: error })
    }
    throw await diagnoseUnresolvedRef(git, cwd, ref, role, error)
  }
  try {
    // Peeled by its id: a suffix on the ref itself would change the text `:/<text>` searches for.
    const { stdout } = await git.run(["rev-parse", "--verify", `${object}^{commit}`], { cwd })
    return stdout.trim()
  } catch (error) {
    throw new CliError(
      `${roleName(role)} ref '${ref}' names no commit, and aburi diff compares two: name a branch, tag or SHA of one. (${errorMessage(error).trim()})`,
      "input-error",
      { cause: error },
    )
  }
}

function roleName(role: "base" | "head"): string {
  return role === "base" ? "Base" : "Head"
}

async function diagnoseUnresolvedRef(
  git: GitRunner,
  cwd: string,
  ref: string,
  role: "base" | "head",
  cause: unknown,
): Promise<CliError> {
  const prefix = `${roleName(role)} ref '${ref}' could not be resolved`
  const said = errorMessage(cause).trim()
  const outside = "Run aburi diff from inside one, or compare IR files with --base/--head."
  const unanswered = (): CliError =>
    new CliError(
      `${prefix}, and git would not say why. What it reported: ${said}`,
      "runtime-error",
      { cause },
    )

  const inside = await isInsideWorkTree(git, cwd)
  if (inside === null) {
    if (await gitRepositoryAbove(cwd)) return unanswered()
    return new CliError(
      `${prefix}: ${cwd} is not inside a git repository. ${outside} (${said})`,
      "input-error",
      { cause },
    )
  }
  if (!inside) {
    return new CliError(
      `${prefix}: ${cwd} is inside a git directory, not a working tree. ${outside} (${said})`,
      "input-error",
      { cause },
    )
  }
  let commits: boolean
  try {
    commits = await hasCommits(git, cwd)
  } catch {
    return unanswered()
  }
  if (!commits) {
    return new CliError(
      `${prefix}: the repository at ${cwd} has no commits yet, so there is no revision to compare. (${said})`,
      "input-error",
      { cause },
    )
  }
  return new CliError(
    `${prefix}: no such revision in this repository. Check the spelling, or fetch the branch first. (${said})`,
    "input-error",
    { cause },
  )
}

async function isInsideWorkTree(git: GitRunner, cwd: string): Promise<boolean | null> {
  try {
    const { stdout } = await git.run(["rev-parse", "--is-inside-work-tree"], { cwd })
    return stdout.trim() === "true"
  } catch {
    return null
  }
}

export async function hasCommits(git: GitRunner, cwd: string): Promise<boolean> {
  const { stdout } = await git.run(["rev-list", "--all", "--max-count=1"], { cwd })
  return stdout.trim().length > 0
}

export async function gitRepositoryAbove(cwd: string): Promise<boolean> {
  if (process.env.GIT_DIR !== undefined) return true
  let directory = resolve(cwd)
  for (;;) {
    if (await pathExists(join(directory, ".git"))) return true
    const parent = dirname(directory)
    if (parent === directory) return false
    directory = parent
  }
}

/**
 * The commit `<base>...<head>` compares the head with: the one best common ancestor of the two
 * commits. None, or more than one, is refused rather than guessed at.
 */
export async function assertSingleMergeBase(
  git: GitRunner,
  cwd: string,
  refs: { readonly base: string; readonly head: string },
  commits: { readonly base: string; readonly head: string },
): Promise<string> {
  const spec = `"${refs.base}...${refs.head}"`
  const unrelated = (cause?: unknown): CliError =>
    new CliError(
      `diff argument ${spec} compares the head with the merge base of the two refs, and '${refs.base}' and '${refs.head}' share no history. Compare them directly as "${refs.base}..${refs.head}".`,
      "input-error",
      cause === undefined ? undefined : { cause },
    )
  let stdout: string
  try {
    stdout = (await git.run(["merge-base", "--all", commits.base, commits.head], { cwd })).stdout
  } catch (error) {
    // git says nothing and exits 1 for two commits with no common ancestor.
    if (error instanceof GitCommandError && error.exitCode === 1 && error.stderr.trim() === "") {
      throw unrelated(error)
    }
    throw new CliError(
      `git could not find the merge base of '${refs.base}' and '${refs.head}': ${errorMessage(error).trim()}`,
      "runtime-error",
      { cause: error },
    )
  }
  const bases = stdout.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim()]))
  const [only, ...others] = bases
  if (only === undefined) throw unrelated()
  if (others.length > 0) {
    throw new CliError(
      `diff argument ${spec} compares the head with the merge base of the two refs, and '${refs.base}' and '${refs.head}' have ${bases.length}, as criss-cross merges leave: ${bases.join(", ")}. Name the one to compare with as "<merge base>..${refs.head}".`,
      "input-error",
    )
  }
  return only
}

export async function assertNotShallow(git: GitRunner, cwd: string): Promise<void> {
  const { stdout } = await git.run(["rev-parse", "--is-shallow-repository"], { cwd })
  if (stdout.trim() === "true") {
    throw new CliError(
      "Repository is shallow. aburi diff requires base ref history. Run: git fetch --unshallow",
      "runtime-error",
    )
  }
}

export async function assertNotSparse(git: GitRunner, cwd: string): Promise<void> {
  const { stdout } = await git.run(
    ["config", "--bool", "--default", "false", "core.sparseCheckout"],
    { cwd },
  )
  if (stdout.trim() === "true") {
    throw new CliError(
      "Sparse-checkout detected. aburi diff requires full file tree. Disable with: git sparse-checkout disable",
      "runtime-error",
    )
  }
}
