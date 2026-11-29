import { preemptNodeColorWarning } from "./node-color-warning"

preemptNodeColorWarning()

// Only now, since a module may check colour as it loads.
const { serveParseRequests } = await import("./parse-pool")
serveParseRequests()
