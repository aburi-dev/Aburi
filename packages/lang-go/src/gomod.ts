/** What a `go.mod` declares that Aburi reads: the module's path and the modules it requires. */
export interface GoModFile {
  readonly module: string | null
  /** The modules the module itself imports from: a requirement marked `// indirect` is none. */
  readonly requires: readonly string[]
}

interface Directive {
  readonly verb: string
  readonly args: readonly string[]
  readonly comment: string
}

/** A `go.mod`'s `module` and direct `require` directives, in a single line or in a block. */
export function parseGoMod(text: string): GoModFile {
  let module: string | null = null
  const requires: string[] = []
  for (const directive of directivesOf(text)) {
    if (directive.verb === "module" && module === null) module = directive.args[0] ?? null
    if (directive.verb !== "require") continue
    const [path] = directive.args
    if (path !== undefined && !/\bindirect\b/.test(directive.comment)) requires.push(path)
  }
  return { module, requires }
}

/** The directories a `go.work`'s `use` directives name, as written. */
export function parseGoWork(text: string): string[] {
  return directivesOf(text).flatMap((directive) =>
    directive.verb === "use" && directive.args[0] !== undefined ? [directive.args[0]] : [],
  )
}

// The go tool's line grammar: a verb and its arguments, or a verb opening a parenthesized block
// whose lines each take that verb; `//` starts a comment, and an argument may be quoted.
function directivesOf(text: string): Directive[] {
  const directives: Directive[] = []
  let block: string | null = null
  for (const raw of text.split(/\r?\n/)) {
    const { tokens, comment } = lexLine(raw)
    if (block !== null) {
      if (tokens[0] === ")") {
        block = null
        continue
      }
      if (tokens.length > 0) directives.push({ verb: block, args: tokens, comment })
      continue
    }
    const [verb, ...args] = tokens
    if (verb === undefined) continue
    if (args[0] === "(") {
      block = verb
      continue
    }
    directives.push({ verb, args, comment })
  }
  return directives
}

function lexLine(line: string): { tokens: string[]; comment: string } {
  const tokens: string[] = []
  let at = 0
  while (at < line.length) {
    const char = line[at] ?? ""
    if (/\s/.test(char)) {
      at++
      continue
    }
    if (line.startsWith("//", at)) return { tokens, comment: line.slice(at + 2) }
    if (char === '"' || char === "`") {
      const end = closingQuote(line, at, char)
      const quoted = line.slice(at, end + 1)
      tokens.push(char === '"' ? unquote(quoted) : quoted.slice(1, -1))
      at = end + 1
      continue
    }
    if (char === "(" || char === ")") {
      tokens.push(char)
      at++
      continue
    }
    let end = at
    while (end < line.length && !/[\s()]/.test(line[end] ?? "") && !line.startsWith("//", end))
      end++
    tokens.push(line.slice(at, end))
    at = end
  }
  return { tokens, comment: "" }
}

function closingQuote(line: string, open: number, quote: string): number {
  for (let at = open + 1; at < line.length; at++) {
    if (quote === '"' && line[at] === "\\") {
      at++
      continue
    }
    if (line[at] === quote) return at
  }
  return line.length - 1
}

function unquote(quoted: string): string {
  try {
    const value: unknown = JSON.parse(quoted)
    return typeof value === "string" ? value : quoted.slice(1, -1)
  } catch {
    return quoted.slice(1, -1)
  }
}

// A major version's element names no module of its own: `…/echo/v4` is echo's fourth major.
const MAJOR_VERSION_SUFFIX = /\/v(?:[2-9]|[1-9][0-9]+)$/

/** A module path without the `/vN` suffix of a major version past the first. */
export function withoutMajorVersion(path: string): string {
  return path.replace(MAJOR_VERSION_SUFFIX, "")
}
