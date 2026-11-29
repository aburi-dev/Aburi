#!/usr/bin/env node
import { preemptNodeColorWarning } from "../node-color-warning"

preemptNodeColorWarning()

// Only now, since a module may check colour as it loads.
const { main } = await import("./main")
await main()
