import { describeCodePoints, toNfc } from "./codepoints"
import { CoreError } from "./errors"
import { compareCodeUnit } from "./order"

export interface SerializeOptions {
  format?: "pretty" | "compact"
}

interface Layout {
  indent: string
  newline: string
  colon: string
}

const PRETTY: Layout = { indent: "  ", newline: "\n", colon: ": " }
const COMPACT: Layout = { indent: "", newline: "", colon: ":" }

/**
 * Flattening every so many pieces keeps the list of small strings from growing with the document.
 */
const PIECES_PER_CHUNK = 4096

export function serializeCanonical(value: unknown, options: SerializeOptions = {}): string {
  const chunks: string[] = []
  writeCanonical(value, (chunk) => chunks.push(chunk), options)
  return chunks.join("")
}

/**
 * The text `serializeCanonical` returns, handed to `write` front to back in chunks, so a caller that
 * sends each on can write a document it never holds whole. A value JSON cannot represent throws
 * after the chunks before it were handed over.
 */
export function writeCanonical(
  value: unknown,
  write: (chunk: string) => void,
  options: SerializeOptions = {},
): void {
  const writer = new Writer(options.format === "compact" ? COMPACT : PRETTY, write)
  writer.write(value, 0)
  writer.flush()
}

/**
 * Appends rather than returns: a nested value's text returned to its parent is copied once per
 * level above it.
 */
class Writer {
  private readonly layout: Layout
  private readonly send: (chunk: string) => void
  private pieces: string[] = []
  private readonly indents: string[] = [""]
  /** The keys and indices down to the value being written, spelled only for an error. */
  private readonly path: (string | number)[] = []

  constructor(layout: Layout, send: (chunk: string) => void) {
    this.layout = layout
    this.send = send
  }

  flush(): void {
    if (this.pieces.length === 0) return
    const chunk = this.pieces.join("")
    this.pieces = []
    this.send(chunk)
  }

  write(value: unknown, depth: number): void {
    if (value === null) this.push("null")
    else if (typeof value === "boolean") this.push(value ? "true" : "false")
    else if (typeof value === "number") this.push(this.number(value))
    else if (typeof value === "string") this.push(JSON.stringify(toNfc(value)))
    else if (Array.isArray(value)) this.array(value, depth)
    else if (typeof value === "object") this.object(value, depth)
    else throw rejectNonJson(typeof value, this.spelledPath())
  }

  private array(items: readonly unknown[], depth: number): void {
    if (items.length === 0) {
      this.push("[]")
      return
    }
    this.open("[")
    for (let index = 0; index < items.length; index++) {
      this.item(index, depth)
      this.path.push(index)
      this.write(items[index], depth + 1)
      this.path.pop()
    }
    this.close("]", depth)
  }

  private object(value: object, depth: number): void {
    assertPlainObject(value, this.spelledPath)
    const entries = normalizedEntries(value as Record<string, unknown>, this.spelledPath)
    if (entries.length === 0) {
      this.push("{}")
      return
    }
    entries.sort(([a], [b]) => compareCodeUnit(a, b))
    this.open("{")
    for (const [index, [key, entry]] of entries.entries()) {
      this.item(index, depth)
      this.push(JSON.stringify(key))
      this.push(this.layout.colon)
      this.path.push(key)
      this.write(entry, depth + 1)
      this.path.pop()
    }
    this.close("}", depth)
  }

  private open(bracket: string): void {
    this.push(bracket)
    this.push(this.layout.newline)
  }

  private item(index: number, depth: number): void {
    if (index > 0) {
      this.push(",")
      this.push(this.layout.newline)
    }
    this.push(this.indent(depth + 1))
  }

  private close(bracket: string, depth: number): void {
    this.push(this.layout.newline)
    this.push(this.indent(depth))
    this.push(bracket)
  }

  private indent(depth: number): string {
    for (let level = this.indents.length; level <= depth; level++) {
      this.indents.push(this.layout.indent.repeat(level))
    }
    return this.indents[depth] ?? ""
  }

  private push(piece: string): void {
    this.pieces.push(piece)
    if (this.pieces.length >= PIECES_PER_CHUNK) this.flush()
  }

  private number(value: number): string {
    if (!Number.isFinite(value)) {
      const path = this.spelledPath()
      throw new CoreError(
        `serializeCanonical at ${path}: non-finite number (${String(value)}) is not representable in JSON`,
        { code: "non-plain-json", value: path },
      )
    }
    return JSON.stringify(value)
  }

  private readonly spelledPath = (): string =>
    `$${this.path.map((step) => (typeof step === "number" ? `[${step}]` : `.${step}`)).join("")}`
}

function assertPlainObject(value: object, spelledPath: () => string): void {
  const proto = Object.getPrototypeOf(value)
  if (proto === Object.prototype || proto === null) return
  const ctor = (value as { constructor?: { name?: string } }).constructor?.name ?? "<anonymous>"
  const path = spelledPath()
  throw new CoreError(
    `serializeCanonical at ${path}: non-plain object (${ctor}) is not representable in JSON; convert to a plain object first`,
    { code: "non-plain-json", value: path },
  )
}

function rejectNonJson(type: string, path: string): CoreError {
  return new CoreError(
    `serializeCanonical at ${path}: value of type "${type}" is not representable in JSON`,
    { code: "non-plain-json", value: path },
  )
}

function normalizedEntries(
  value: Record<string, unknown>,
  spelledPath: () => string,
): [string, unknown][] {
  const out: [string, unknown][] = []
  const seen = new Map<string, string>()
  for (const [rawKey, entry] of Object.entries(value)) {
    if (entry === undefined) continue
    const key = toNfc(rawKey)
    const prior = seen.get(key)
    if (prior !== undefined) {
      const path = spelledPath()
      throw new CoreError(
        `serializeCanonical at ${path}: keys ${describeCodePoints(prior)} and ${describeCodePoints(rawKey)} render identically and are identical after Unicode NFC normalization, so writing both would lose one. Rename one to the composed form.`,
        { code: "canonical-key-collision", value: path },
      )
    }
    seen.set(key, rawKey)
    out.push([key, entry])
  }
  return out
}
