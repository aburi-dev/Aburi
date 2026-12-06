import type { ResourceLimits } from "node:worker_threads"

// V8 gives the main thread 984 KiB of stack, and Node keeps 192 KiB of a worker's for itself: a
// worker so sized nests to within 2% of the main thread's depth, where its default 4 MiB nests four
// times as deep, so only a file nested within that 2% extracts on the main thread and not on a worker.
const STACK_MB = (984 + 192) / 1024

// V8 sizes a worker's young generation from the machine's memory, 128 MiB on 16 GiB, and the
// process keeps a worker's heap pages after it exits, so every worker's high-water mark stays in
// the scan's RSS to its end. Below 32 MiB the old generation grows by what the young one saves.
const YOUNG_GENERATION_MB = 32

/** The limits every worker a scan starts runs under, whether it parses files or scans a base. */
export const WORKER_RESOURCE_LIMITS: ResourceLimits = {
  stackSizeMb: STACK_MB,
  maxYoungGenerationSizeMb: YOUNG_GENERATION_MB,
}
