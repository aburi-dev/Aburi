import type { Revision, SourceUrl } from "@aburi/markdown-projection"
import { InvalidArgumentError } from "commander"
import { CliError } from "./errors"

const PLACEHOLDER = /\{([^{}]*)\}/g

const PLACEHOLDERS: ReadonlySet<string> = new Set(["commit", "path", "line"])

export function parseSourceUrl(value: string): string {
  const problem = sourceUrlProblem(value)
  if (problem !== null) throw new InvalidArgumentError(problem)
  return value
}

/** A placeholder outside the three would be left in every link as written. */
export function sourceUrlProblem(template: string): string | null {
  const named = placeholdersOf(template)
  const unknown = named.find((name) => !PLACEHOLDERS.has(name))
  if (unknown !== undefined) {
    return `--source-url names {${unknown}}, which is no placeholder: it takes {commit}, {path} and {line}`
  }
  if (!named.includes("path")) {
    return `--source-url must name {path}, or every location would link to one page (got "${template}")`
  }
  return null
}

/** Two IR files name no commit, so a template that needs one is refused before anything is read. */
export function refuseCommitWithoutRefs(template: string): void {
  if (!placeholdersOf(template).includes("commit")) return
  throw new CliError(
    "--source-url names {commit}, and IR files compared with --base and --head name no commit: write the revision into the template, or compare refs (<base>..<head>).",
    "input-error",
  )
}

export function sourceUrlFrom(
  template: string,
  commits: Readonly<Record<Revision, string>> | null,
): SourceUrl {
  if (commits === null) refuseCommitWithoutRefs(template)
  return ({ revision, file, line }) =>
    template.replace(PLACEHOLDER, (_, name: string) => {
      if (name === "commit") return commits?.[revision] ?? ""
      // A path may hold `#` or `?`, which would end the URL's path early.
      if (name === "path") return file.split("/").map(encodeURIComponent).join("/")
      return String(line)
    })
}

function placeholdersOf(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "")
}
