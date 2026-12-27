import type { GitRunner } from "./runner"

/** What a revision holds at a path: a file a checkout writes as one, or something else, as said. */
export type RevisionEntry = { readonly kind: "file" } | { readonly kind: "other"; held: string }

/** What `commit` holds at each of `paths`, from the repository's root and `/`-separated. */
export async function revisionEntries(
  git: GitRunner,
  cwd: string,
  commit: string,
  paths: readonly string[],
): Promise<ReadonlyMap<string, RevisionEntry>> {
  const args = ["ls-tree", "-z", "--full-tree", commit, "--", ...paths]
  const { stdout } = await git.run(args, { cwd })
  return new Map(
    stdout.split("\0").flatMap((line) => {
      const [, mode, type, path] = /^(\d+) (\w+) \w+\t(.*)$/s.exec(line) ?? []
      if (path === undefined || !paths.includes(path)) return []
      return [[path, entryOf(path, mode, type)] as const]
    }),
  )
}

function entryOf(path: string, mode: string | undefined, type: string | undefined): RevisionEntry {
  if (mode === "120000") {
    return { kind: "other", held: `${path} as a symbolic link, which it does not follow` }
  }
  if (type === "tree") return { kind: "other", held: `${path} as a directory` }
  if (type === "commit") return { kind: "other", held: `${path} as a submodule` }
  return { kind: "file" }
}

/** The text a checkout of `commit` writes at `path`, a file the revision holds as one. */
export async function revisionText(
  git: GitRunner,
  cwd: string,
  commit: string,
  path: string,
): Promise<string> {
  return (await git.run(["cat-file", "--filters", `${commit}:${path}`], { cwd })).stdout
}
