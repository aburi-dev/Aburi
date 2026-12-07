import type { Logger } from "@aburi/types"
import { type ExtractedFiles, ExtractionCollator } from "./collate"
import {
  createFileExtractor,
  type ExtractionJob,
  type ExtractionPlugins,
  type FileExtraction,
} from "./extract-file"
import type { ExtractionCacheSettings } from "./extraction-cache"
import { initializePlugins } from "./lifecycle"

export type { ExtractedFiles, ExtractionFailure, ParseErrorRecord } from "./collate"

/** Extracts a scan's files on threads of its own, each bracketing its own plugins' lifecycle. */
export interface ParsePool {
  /** The answers may settle in any order; the scan folds them in file order. */
  extract(fileId: number): Promise<FileExtraction>
  /** Ends the pool once its threads have cleaned up their plugins; a pending extraction rejects. */
  close(): Promise<void>
}

/** A pool for the job, or `null` for the scan to extract every file on its own thread. */
export type ParsePoolFactory = (job: ExtractionJob) => ParsePool | null

export interface ExtractFilesInput extends ExtractionJob, ExtractionPlugins {
  logger: Logger
  parsePool?: ParsePoolFactory
  progress?: (done: number, total: number) => void
  signal?: AbortSignal
}

export async function extractFiles(input: ExtractFilesInput): Promise<ExtractedFiles> {
  const cache = usableCache(input)
  const job: ExtractionJob = {
    workspaceRoot: input.workspaceRoot,
    ...(input.installedRoot === undefined ? {} : { installedRoot: input.installedRoot }),
    files: input.files,
    config: input.config,
    components: input.components,
    workspacePackages: input.workspacePackages,
    packages: input.packages,
    ...(cache === undefined ? {} : { cache }),
  }
  const collator = new ExtractionCollator(input.files, input.logger)
  const total = input.files.length
  let done = 0
  let fromCache = 0
  const unkept: string[] = []
  const add = (extraction: FileExtraction): void => {
    collator.add(extraction)
    if (extraction.fromCache === true) fromCache += 1
    if (extraction.unkept === true) unkept.push(input.files[extraction.fileId]?.path ?? "")
  }
  const finish = (): ExtractedFiles => {
    const extracted = collator.finish()
    if (cache === undefined) return extracted
    input.logger.debug(
      `scan: ${fromCache} of ${total} files came from the extraction cache at ${cache.directory}`,
    )
    if (unkept.length > 0) {
      input.logger.debug(
        `scan: the extraction cache kept no entry for ${unkept.length} of ${total} files, as it ` +
          `would not read back as what extracting the file gave; the first is ${unkept[0]}`,
      )
    }
    return extracted
  }
  input.progress?.(done, total)
  const pool = input.parsePool?.(job) ?? null
  if (pool === null) {
    const cleanUp = await initializePlugins(input, job, input.logger)
    try {
      const extractor = createFileExtractor(job, input)
      try {
        for (const [fileId] of input.files.entries()) {
          input.signal?.throwIfAborted()
          add(await extractor.extract(fileId))
          input.progress?.(++done, total)
        }
      } finally {
        const refused = await extractor.settle()
        if (refused !== null) input.logger.warn(refused)
      }
    } finally {
      await cleanUp()
    }
    return finish()
  }
  let folding = true
  try {
    const extractions = input.files.map((_, fileId) => pool.extract(fileId))
    // Counted as they finish, not as they are folded, so one slow file does not stall the count;
    // the collator stops at the first file that ends the run, leaving the rest unawaited.
    for (const extraction of extractions) {
      extraction.then(
        () => {
          if (folding) input.progress?.(++done, total)
        },
        () => {},
      )
    }
    for (const extraction of extractions) {
      input.signal?.throwIfAborted()
      add(await extraction)
    }
  } finally {
    folding = false
    await pool.close()
  }
  return finish()
}

// No entry could record what such a plugin read, so while one is loaded none is kept or taken.
function usableCache(input: ExtractFilesInput): ExtractionCacheSettings | undefined {
  if (input.cache === undefined) return undefined
  const reading = [...input.languages, ...input.frameworks, ...input.effects]
    .filter((plugin) => plugin.manifest.capabilities?.readsWorkspace === true)
    .map((plugin) => plugin.manifest.name)
  if (reading.length === 0) return input.cache
  input.logger.debug(
    `scan: no extraction cache, as plugins that declare capabilities.readsWorkspace are loaded: ${reading.join(", ")}`,
  )
  return undefined
}
