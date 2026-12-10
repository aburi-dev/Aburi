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
  /**
   * A key as a member opens with it: quoted, then the colon. Shared by every call, since hashing
   * writes many small values with the same keys.
   */
  memberOpenings: Map<string, string>
}

const PRETTY: Layout = { indent: "  ", newline: "\n", colon: ": ", memberOpenings: new Map() }
const COMPACT: Layout = { indent: "", newline: "", colon: ":", memberOpenings: new Map() }

/** The schemas name a few hundred keys; a caller's own values may name any number. */
const MEMBER_OPENINGS_LIMIT = 4096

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
 * sends each on can write a document it never holds whole. A value the serializer refuses throws,
 * possibly after a prefix of the text was handed over, which the receiver should discard.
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
  /** A line break and the indent of the line it opens, by depth. */
  private readonly lineStarts: string[] = []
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
    this.push("[")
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
    const entries = sortedEntries(value as Record<string, unknown>, this.spelledPath)
    if (entries.length === 0) {
      this.push("{}")
      return
    }
    this.push("{")
    let index = 0
    for (const [key, entry] of entries) {
      this.item(index++, depth)
      this.push(this.memberOpening(key))
      this.path.push(key)
      this.write(entry, depth + 1)
      this.path.pop()
    }
    this.close("}", depth)
  }

  private item(index: number, depth: number): void {
    if (index > 0) this.push(",")
    this.push(this.lineStart(depth + 1))
  }

  private close(bracket: string, depth: number): void {
    this.push(this.lineStart(depth))
    this.push(bracket)
  }

  private lineStart(depth: number): string {
    for (let level = this.lineStarts.length; level <= depth; level++) {
      this.lineStarts.push(`${this.layout.newline}${this.layout.indent.repeat(level)}`)
    }
    return this.lineStarts[depth] ?? ""
  }

  private memberOpening(key: string): string {
    const openings = this.layout.memberOpenings
    let opening = openings.get(key)
    if (opening === undefined) {
      opening = `${JSON.stringify(key)}${this.layout.colon}`
      if (openings.size < MEMBER_OPENINGS_LIMIT) openings.set(key, opening)
    }
    return opening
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

/** The members whose value is defined, by key in NFC, in code-unit order of that key. */
function sortedEntries(
  value: Record<string, unknown>,
  spelledPath: () => string,
): [string, unknown][] {
  const entries: [string, unknown][] = []
  let recomposed = false
  for (const rawKey of Object.keys(value)) {
    const entry = value[rawKey]
    if (entry === undefined) continue
    const key = toNfc(rawKey)
    recomposed ||= key !== rawKey
    entries.push([key, entry])
  }
  // Keys NFC leaves as they are stay as distinct as an object's own keys are.
  if (recomposed) refuseCollidingKeys(value, spelledPath)
  return entries.sort(([a], [b]) => compareCodeUnit(a, b))
}

function refuseCollidingKeys(value: Record<string, unknown>, spelledPath: () => string): void {
  const seen = new Map<string, string>()
  for (const rawKey of Object.keys(value)) {
    if (value[rawKey] === undefined) continue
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
  }
}
