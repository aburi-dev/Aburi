import { mkdir, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { isDeepStrictEqual } from "node:util"
import { gunzipSync, gzipSync } from "node:zlib"
import type { SourceFile } from "@aburi/types"
import { sha256Hex } from "../fingerprint/hash"
import { compareCodeUnit } from "../order"
import type { ExtractionEvent } from "./extraction-events"
import { errorCode, isVanishedFile } from "./faults"
import type { CacheFact } from "./learned"
import type { ExtractedFile, ParseFailedFile } from "./pipeline"
import type { UndeclaredVocabOccurrence } from "./vocab"

/** Where a scan keeps what it extracted from each file, for a later scan to take instead. */
export interface ExtractionCacheSettings {
  /** Absolute; created where missing. */
  readonly directory: string
  /** Names the code that extracts: an entry another identity wrote is never read. */
  readonly identity: string
}

/** One file's extraction, and what it learned from outside the file. */
export interface CachedExtraction {
  readonly facts: readonly CacheFact[]
  readonly events: readonly ExtractionEvent[]
  readonly result: ExtractedFile | ParseFailedFile
  readonly undeclaredVocab: readonly UndeclaredVocabOccurrence[]
}

/** Raised with every change to what an entry holds or how its key is made. */
const FORMAT = 17

// Typed against the outcomes, so a field added to either fails the typecheck here until an entry
// requires it, and an entry written before the field reads as a miss.
const EXTRACTED_KEYS = {
  kind: true,
  path: true,
  parseErrors: true,
  symbols: true,
  imports: true,
  separatePackage: true,
  exportedNames: true,
  directives: true,
  timeoutEvents: true,
  classifyFailures: true,
  dynamicCallSites: true,
  declinedCalls: true,
  thisBindings: true,
  declaredReceiverTypes: true,
  importedReceivers: true,
  classHeritages: true,
  declaredInterfaces: true,
  injections: true,
  providers: true,
  routeDeclarations: true,
  valueTypes: true,
  returnSources: true,
  receiverCalls: true,
  unboundHeads: true,
  localHeads: true,
  wrappedReferences: true,
  specifierPaths: true,
  fault: true,
} satisfies Record<keyof ExtractedFile, true>
const PARSE_FAILED_KEYS = {
  kind: true,
  path: true,
  parseErrors: true,
  imports: true,
  separatePackage: true,
  exportedNames: true,
} satisfies Record<keyof ParseFailedFile, true>

const DAY_MS = 24 * 60 * 60 * 1000

/** Entries no scan has written or taken for this long are removed. */
export const EXTRACTION_CACHE_MAX_AGE_MS: number = 7 * DAY_MS

const PRUNED_MARKER = ".pruned"

// A NUL opens no key the scan writes, so a map or set encoded under one is told from an object.
const MAP = "\u0000map"
const SET = "\u0000set"
/** How an encoded map or set's key reads in JSON; text without it parses without the slower reviver. */
const ENCODED_COLLECTION = /"\\u0000(?:map|set)"/

export class ExtractionCache {
  readonly #directory: string
  readonly #scope: string
  readonly #shards = new Map<string, Promise<void>>()
  readonly #writing = new Set<Promise<void>>()
  #prepared: Promise<void> | null = null
  #refused: unknown = null

  /** `context` is what every file's extraction reads beside the plugins and the file itself. */
  constructor(settings: ExtractionCacheSettings, context: unknown) {
    this.#directory = settings.directory
    this.#scope = sha256Hex(stableJson([FORMAT, settings.identity, context]))
  }

  get directory(): string {
    return this.#directory
  }

  /** Where the entry for the file as it reads now is kept. */
  locate(file: SourceFile): string {
    const key = sha256Hex(JSON.stringify([this.#scope, file.path, sha256Hex(file.content)]))
    return join(this.#directory, key.slice(0, 2), `${key}.json.gz`)
  }

  /** `null` for an entry that is missing or does not read as one. */
  async read(entry: string, file: SourceFile): Promise<CachedExtraction | null> {
    let value: unknown
    try {
      value = decode(gunzipSync(await readFile(entry)).toString("utf8"))
    } catch {
      return null
    }
    return isCachedExtraction(value, file.path) ? value : null
  }

  /** Marks the entry as taken, so pruning keeps it. */
  async keep(entry: string): Promise<void> {
    const now = new Date()
    try {
      await utimes(entry, now, now)
    } catch {
      // Pruning it only costs the next scan an extraction.
    }
  }

  /**
   * Starts writing the entry, and gives `false` instead where it would not read back as the same
   * extraction. A scan that reads an entry while another writes it reads a torn gzip stream, which
   * is a miss, and two scans write the same bytes for one key.
   */
  write(entry: string, extraction: CachedExtraction): boolean {
    let compressed: Buffer
    try {
      const text = encode(extraction)
      if (!isDeepStrictEqual(decode(text), extraction)) return false
      compressed = gzipSync(text, { level: 1 })
    } catch {
      // A plugin's log metadata reaches the entry as it was written: a cycle or a BigInt in it
      // cannot be encoded, which costs that file its entry and nothing more.
      return false
    }
    const shard = dirname(entry)
    let prepared = this.#shards.get(shard)
    if (prepared === undefined) {
      prepared = this.#prepare()
        .then(() => mkdir(shard, { recursive: true }))
        .then(() => {})
      this.#shards.set(shard, prepared)
    }
    const writing = prepared
      .then(() => writeFile(entry, compressed))
      .catch((error: unknown) => {
        this.#refused ??= error
      })
      .finally(() => this.#writing.delete(writing))
    this.#writing.add(writing)
    return true
  }

  /** Waits for every write started, and gives what the file system refused first, if anything. */
  async settle(): Promise<{ readonly refused: unknown } | null> {
    while (this.#writing.size > 0) await Promise.all(this.#writing)
    return this.#refused === null ? null : { refused: this.#refused }
  }

  #prepare(): Promise<void> {
    this.#prepared ??= this.#createDirectory()
    return this.#prepared
  }

  async #createDirectory(): Promise<void> {
    await mkdir(this.#directory, { recursive: true })
    try {
      await writeFile(join(this.#directory, ".gitignore"), "*\n", { flag: "wx" })
    } catch (error) {
      if (errorCode(error) !== "EEXIST") throw error
    }
  }
}

export interface PruneOptions {
  readonly now?: number
  readonly maxAgeMs?: number
  /** The least time between two prunes; a call sooner removes nothing. */
  readonly everyMs?: number
}

/**
 * Removes the entries untouched for `maxAgeMs`, at most once every `everyMs`, and gives how many
 * it removed.
 */
export async function pruneExtractionCache(
  directory: string,
  options: PruneOptions = {},
): Promise<number> {
  const now = options.now ?? Date.now()
  const cutoff = now - (options.maxAgeMs ?? EXTRACTION_CACHE_MAX_AGE_MS)
  const marker = join(directory, PRUNED_MARKER)
  const last = await modifiedAt(marker)
  if (last === undefined) return 0
  if (last !== null && last > now - (options.everyMs ?? DAY_MS)) return 0
  // Marked before the sweep, so a sweep that fails part way still waits its day to run again.
  const touched = new Date(now)
  await writeFile(marker, "")
  await utimes(marker, touched, touched)
  let removed = 0
  for (const shard of await readdir(directory, { withFileTypes: true })) {
    if (!shard.isDirectory()) continue
    const shardPath = join(directory, shard.name)
    for (const name of await listed(shardPath)) {
      const path = join(shardPath, name)
      const modified = await modifiedAt(path)
      if (modified === null || modified === undefined || modified >= cutoff) continue
      if (await removeEntry(path)) removed += 1
    }
  }
  return removed
}

// One entry held open by another process, or a directory where an entry would be, is left for
// the next prune rather than ending this one.
async function removeEntry(path: string): Promise<boolean> {
  try {
    await rm(path, { force: true })
    return true
  } catch {
    return false
  }
}

/** `null` where the path is missing, `undefined` where its directory is. */
async function modifiedAt(path: string): Promise<number | null | undefined> {
  try {
    return (await stat(path)).mtimeMs
  } catch (error) {
    if (errorCode(error) !== "ENOENT") throw error
    return (await exists(dirname(path))) ? null : undefined
  }
}

async function listed(directory: string): Promise<readonly string[]> {
  try {
    return await readdir(directory)
  } catch (error) {
    if (isVanishedFile(error)) return []
    throw error
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

function isCachedExtraction(value: unknown, path: string): value is CachedExtraction {
  if (typeof value !== "object" || value === null) return false
  const entry = value as Record<string, unknown>
  const result = entry.result
  if (
    !Array.isArray(entry.facts) ||
    !Array.isArray(entry.events) ||
    !Array.isArray(entry.undeclaredVocab) ||
    typeof result !== "object" ||
    result === null ||
    Array.isArray(result)
  ) {
    return false
  }
  const outcome = result as Record<string, unknown>
  if (outcome.path !== path) return false
  const keys =
    outcome.kind === "extracted"
      ? EXTRACTED_KEYS
      : outcome.kind === "parse-failed"
        ? PARSE_FAILED_KEYS
        : null
  return keys !== null && Object.keys(keys).every((key) => Object.hasOwn(outcome, key))
}

function encode(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner instanceof Map) return { [MAP]: [...inner] }
    if (inner instanceof Set) return { [SET]: [...inner] }
    return inner
  })
}

function decode(text: string): unknown {
  if (!ENCODED_COLLECTION.test(text)) return JSON.parse(text)
  return JSON.parse(text, (_key, inner: unknown) => {
    if (typeof inner !== "object" || inner === null || Array.isArray(inner)) return inner
    const keys = Object.keys(inner)
    if (keys.length !== 1) return inner
    const encoded = inner as Record<string, unknown>
    if (keys[0] === MAP && Array.isArray(encoded[MAP]))
      return new Map(encoded[MAP] as [unknown, unknown][])
    if (keys[0] === SET && Array.isArray(encoded[SET])) return new Set(encoded[SET])
    return inner
  })
}

/** JSON whose objects list their keys in one order, so equal values give equal text. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner instanceof Map) return { [MAP]: [...inner] }
    if (inner instanceof Set) return { [SET]: [...inner] }
    if (typeof inner !== "object" || inner === null || Array.isArray(inner)) return inner
    return Object.fromEntries(Object.entries(inner).sort(([a], [b]) => compareCodeUnit(a, b)))
  })
}
