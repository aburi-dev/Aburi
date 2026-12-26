/** What a `go.mod` declares that Aburi reads: the module's path and the modules it requires. */
export interface GoModFile {
  readonly module: string | null
  /** The modules the module itself imports from: a requirement marked `// indirect` is none. */
  readonly requires: readonly string[]
}

/** A `go.mod` or `go.work` the go tool would refuse: a quote or a block is left open. */
export class MalformedGoFile extends Error {}

interface Directive {
  readonly verb: string
  readonly args: readonly string[]
  readonly comment: string
}

/**
 * A `go.mod`'s `module` and direct `require` directives, in a single line or in a block. Throws,
 * naming `file`, where a quote or a block is left open.
 */
export function parseGoMod(text: string, file: string): GoModFile {
  let module: string | null = null
  const requires: string[] = []
  for (const directive of directivesOf(text, file)) {
    if (directive.verb === "module" && module === null) module = directive.args[0] ?? null
    if (directive.verb !== "require") continue
    const [path] = directive.args
    if (path !== undefined && !/\bindirect\b/.test(directive.comment)) requires.push(path)
  }
  return { module, requires }
}

/**
 * The directories a `go.work`'s `use` directives name, with `/` for the `\` the go tool also
 * reads as a separator. Throws, naming `file`, where a quote or a block is left open.
 */
export function parseGoWork(text: string, file: string): string[] {
  return directivesOf(text, file).flatMap((directive) => {
    const [directory] = directive.args
    return directive.verb === "use" && directory !== undefined
      ? [directory.replaceAll("\\", "/")]
      : []
  })
}

/** A module read from a directory in place of the one its path names elsewhere. */
export interface LocalReplacement {
  readonly path: string
  /** As written, from the directory of the file that replaces it, with `/` for `\`. */
  readonly directory: string
}

/**
 * The `replace` directives of a `go.mod` or a `go.work` that name a directory rather than another
 * module. Throws, naming `file`, where a quote or a block is left open.
 */
export function parseLocalReplacements(text: string, file: string): LocalReplacement[] {
  return directivesOf(text, file).flatMap(({ verb, args }) => {
    if (verb !== "replace") return []
    const arrow = args.indexOf("=>")
    const [path] = args
    const target = args[arrow + 1]?.replaceAll("\\", "/")
    if (arrow < 1 || path === undefined || target === undefined) return []
    return DIRECTORY.test(target) ? [{ path, directory: target }] : []
  })
}

// What the go tool takes for a directory where a module path may stand too.
const DIRECTORY = /^(?:\.{0,2}\/|\.{1,2}$|[A-Za-z]:)/

// The go tool's line grammar: a verb and its arguments, or a verb opening a parenthesized block
// whose lines each take that verb; `//` starts a comment, and an argument may be quoted.
function directivesOf(text: string, file: string): Directive[] {
  const directives: Directive[] = []
  let block: { readonly verb: string; readonly line: number } | null = null
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const { tokens, comment } = lexLine(raw, file, index + 1)
    if (block !== null) {
      if (tokens[0] === ")") {
        block = null
        continue
      }
      if (tokens.length > 0) directives.push({ verb: block.verb, args: tokens, comment })
      continue
    }
    const [verb, ...args] = tokens
    if (verb === undefined) continue
    if (args[0] === "(") {
      block = { verb, line: index + 1 }
      continue
    }
    directives.push({ verb, args, comment })
  }
  if (block !== null)
    throw malformed(file, block.line, `the \`${block.verb} (\` block is not closed`)
  return directives
}

function malformed(file: string, line: number, fault: string): MalformedGoFile {
  return new MalformedGoFile(`${file}:${line}: ${fault}, so what it declares cannot be read`)
}

function lexLine(
  line: string,
  file: string,
  number: number,
): { tokens: string[]; comment: string } {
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
      if (end === null) throw malformed(file, number, "a quoted argument is not closed")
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

function closingQuote(line: string, open: number, quote: string): number | null {
  for (let at = open + 1; at < line.length; at++) {
    if (quote === '"' && line[at] === "\\") {
      at++
      continue
    }
    if (line[at] === quote) return at
  }
  return null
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
