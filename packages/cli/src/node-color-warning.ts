import { WriteStream } from "node:tty"

/**
 * Node warns once in each thread, at its first colour check, that FORCE_COLOR overrides NO_COLOR or
 * NODE_DISABLE_COLORS. Making that check here with the warning dropped keeps it off stderr, and
 * leaves the environment the run's processes inherit as the user set it.
 */
export function preemptNodeColorWarning(): void {
  const emitWarning = process.emitWarning
  process.emitWarning = () => undefined
  try {
    WriteStream.prototype.getColorDepth(process.env)
  } finally {
    process.emitWarning = emitWarning
  }
}
