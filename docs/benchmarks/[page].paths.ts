import { DEFAULT_FILES } from "@aburi/benchmark-perf-1k/corpus.mjs"
import { SLA } from "@aburi/benchmark-perf-1k/report.mjs"
import { ABURI_COMMENT_BODY_MAX_BYTES } from "@aburi/github-action"
import { benchmarksPage } from "./page.ts"
import { readSweeps } from "./sweeps.ts"

export default {
  paths(): { params: { page: string }; content: string }[] {
    const standards = {
      commentLimitBytes: ABURI_COMMENT_BODY_MAX_BYTES,
      scan: {
        files: DEFAULT_FILES,
        wallMs: SLA.wallMs,
        processors: SLA.cpus,
        peakRssMiB: SLA.peakRssKb / 1024,
      },
    }
    return [{ params: { page: "index" }, content: benchmarksPage(readSweeps(), standards) }]
  },
}
