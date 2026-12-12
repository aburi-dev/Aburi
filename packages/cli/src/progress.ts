import type { ScanProgress } from "@aburi/core"
import { type DiffProgress, type DiffSide, SIDES } from "./commands/diff-revisions"
import type { WatchProgress } from "./commands/watch"
import type { Terminal } from "./terminal"

function describeScanProgress(progress: ScanProgress): string {
  switch (progress.phase) {
    case "discovering":
      return "discovering files…"
    case "extracting":
      return `extracting ${progress.done}/${progress.total} files`
    case "resolving":
      return "resolving calls…"
  }
}

/** Whether `progress` is worth drawing at once: a new phase, or the last file extracted. */
function milestone(progress: ScanProgress, before: ScanProgress | undefined): boolean {
  if (progress.phase !== before?.phase) return true
  return progress.phase === "extracting" && progress.done === progress.total
}

/** A scan's progress on `terminal`'s progress line. */
export function showScanProgress(terminal: Terminal): (progress: ScanProgress) => void {
  let before: ScanProgress | undefined
  return (progress) => {
    terminal.progress(describeScanProgress(progress), milestone(progress, before))
    before = progress
  }
}

/** A watch's scans on `terminal`'s progress line, and between them that it waits for a change. */
export function showWatchProgress(terminal: Terminal): (progress: WatchProgress) => void {
  let scan = showScanProgress(terminal)
  return (event) => {
    if (event.kind === "scan") {
      scan(event.progress)
      return
    }
    terminal.progress("watching for changes…", true)
    scan = showScanProgress(terminal)
  }
}

/** A diff's progress on `terminal`'s progress line, each side's scan named while it runs. */
export function showDiffProgress(terminal: Terminal): (progress: DiffProgress) => void {
  const running = new Map<DiffSide, ScanProgress>()
  const draw = (urgent: boolean): void => {
    const sides = SIDES.flatMap((side) => {
      const progress = running.get(side)
      return progress === undefined ? [] : [`${side}: ${describeScanProgress(progress)}`]
    })
    if (sides.length > 0) terminal.progress(sides.join(" · "), urgent)
  }
  return (event) => {
    switch (event.kind) {
      case "scan": {
        const urgent = milestone(event.progress, running.get(event.side))
        running.set(event.side, event.progress)
        draw(urgent)
        return
      }
      case "scanned":
        running.delete(event.side)
        draw(true)
        return
      case "comparing":
        terminal.progress("comparing…", true)
        return
    }
  }
}
