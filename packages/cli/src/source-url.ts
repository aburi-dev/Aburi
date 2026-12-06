import type { Revision, SourceLocation, SourceUrl } from "@aburi/markdown-projection"
import { InvalidArgumentError } from "commander"
import { CliError } from "./errors"

const PLACEHOLDER = /\{([^{}]*)\}/g

type Placeholder = "commit" | "path" | "line"

const PLACEHOLDERS: ReadonlySet<string> = new Set<Placeholder>(["commit", "path", "line"])

function isPlaceholder(name: string): name is Placeholder {
  return PLACEHOLDERS.has(name)
}

export function parseSourceUrl(value: string): string {
  const problem = sourceUrlProblem(value)
  if (problem !== null) throw new InvalidArgumentError(problem)
  return value
}

/** A placeholder outside the three, or a brace outside any, would be left in every link as written. */
export function sourceUrlProblem(template: string): string | null {
  const named = placeholdersOf(template)
  const unknown = named.find((name) => !isPlaceholder(name))
  if (unknown !== undefined) {
    return `--source-url names {${unknown}}, which is no placeholder: it takes {commit}, {path} and {line}`
  }
  if (/[{}]/.test(template.replace(PLACEHOLDER, ""))) {
    return `--source-url has a brace that opens or closes no placeholder (got "${template}")`
  }
  if (!named.includes("path")) {
    return `--source-url must name {path}, or every location would link to one page (got "${template}")`
  }
  return null
}

export function requireSourceUrl(template: string): void {
  const problem = sourceUrlProblem(template)
  if (problem !== null) throw new CliError(`${problem}.`, "input-error")
}

/** Two IR files name no commit, so a template that needs one is refused before anything is read. */
export function refuseCommitWithoutRefs(template: string): void {
  if (placeholdersOf(template).includes("commit")) throw commitWithoutRefs()
}

function commitWithoutRefs(): CliError {
  return new CliError(
    "--source-url names {commit}, and IR files compared with --base and --head name no commit: write the revision into the template, or compare refs (<base>..<head>).",
    "input-error",
  )
}

export function sourceUrlFrom(
  template: string,
  commits: Readonly<Record<Revision, string>> | null,
): SourceUrl {
  requireSourceUrl(template)
  if (commits === null) refuseCommitWithoutRefs(template)
  const fill = (name: Placeholder, { revision, file, line }: SourceLocation): string => {
    switch (name) {
      case "commit":
        if (commits === null) throw commitWithoutRefs()
        return commits[revision]
      case "path":
        // A `?` in a path would start the URL's query, and a `%` an escape.
        return file.split("/").map(encodeURIComponent).join("/")
      case "line":
        return String(line)
    }
  }
  return (location) =>
    template.replace(PLACEHOLDER, (written, name: string) =>
      isPlaceholder(name) ? fill(name, location) : written,
    )
}

function placeholdersOf(template: string): string[] {
  return [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? "")
}
