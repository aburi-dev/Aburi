import { preemptNodeColorWarning } from "./node-color-warning"

preemptNodeColorWarning()

// Only now, since a module may check colour as it loads.
const { serveScan } = await import("./commands/scan-thread")
serveScan()
