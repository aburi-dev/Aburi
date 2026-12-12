import { Writable } from "node:stream"

/** Where the protocol writes, and how to give every other writer stdout back. */
export interface ReservedStdout {
  readonly protocol: Writable
  release(): void
}

/**
 * Hands the protocol the process's stdout, and sends every other write to it to stderr: a plugin's
 * `console.log`, or a parser worker's, would otherwise land between two messages.
 */
export function reserveStdout(
  stdout: NodeJS.WriteStream,
  stderr: NodeJS.WriteStream,
): ReservedStdout {
  const original = stdout.write
  const write = original.bind(stdout)
  stdout.write = stderr.write.bind(stderr)
  const protocol = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      write(chunk, callback)
    },
  })
  return {
    protocol,
    release: () => {
      stdout.write = original
    },
  }
}
