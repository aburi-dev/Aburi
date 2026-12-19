// The reference corpus benchmark is plain JavaScript; these are the values the page reads from it.

declare module "@aburi/benchmark-perf-1k/corpus.mjs" {
  export const DEFAULT_FILES: number
}

declare module "@aburi/benchmark-perf-1k/report.mjs" {
  export const SLA: {
    readonly wallMs: number
    readonly peakRssKb: number
    readonly concurrency: number
    readonly cpus: number
  }
}
