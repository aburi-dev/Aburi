export type FakeLanguageServerBehaviour =
  | "answers"
  | "refuses"
  | "silent"
  | "exits"
  | "crashes"
  | "hangs-up"

/**
 * A language server over stdio, for Node to run: given `answers`, it answers `initialize` with a
 * `serverInfo` of `fake-language-server 1.0.0` and `shutdown` with `null`, and exits on `exit`;
 * `refuses` answers `initialize` with an error; `silent` reads every message and answers none;
 * `exits` writes `fake-language-server: cannot start` to stderr and exits with code 3 at once;
 * `crashes` reads `initialize`, then writes `fake-language-server: crashed` and exits with code 4;
 * `hangs-up` closes its stdin unread, writes `fake-language-server: hung up`, and exits with code 5
 * a moment later, so a message too large for the pipe fails to be written before the exit is seen.
 */
export const FAKE_LANGUAGE_SERVER_SOURCE = `const behaviour = process.argv[2]
if (behaviour === "exits") {
  process.stderr.write("fake-language-server: cannot start\\n")
  process.exit(3)
}
if (behaviour === "hangs-up") {
  process.stdin.destroy()
  process.stderr.write("fake-language-server: hung up\\n")
  setTimeout(() => process.exit(5), 200)
}
const send = (message) => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }))
  process.stdout.write(\`Content-Length: \${body.length}\\r\\n\\r\\n\`)
  process.stdout.write(body)
}
const handle = (message) => {
  if (behaviour === "silent") return
  if (behaviour === "crashes") {
    process.stderr.write("fake-language-server: crashed\\n", () => process.exit(4))
    return
  }
  if (message.method === "initialize") {
    send(
      behaviour === "refuses"
        ? { id: message.id, error: { code: -32603, message: "no workspace" } }
        : { id: message.id, result: { capabilities: {}, serverInfo: { name: "fake-language-server", version: "1.0.0" } } },
    )
  } else if (message.method === "shutdown") {
    send({ id: message.id, result: null })
  } else if (message.method === "exit") {
    process.exit(0)
  }
}
let buffer = Buffer.alloc(0)
process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const end = buffer.indexOf("\\r\\n\\r\\n")
    if (end < 0) return
    const length = Number(/Content-Length: *(\\d+)/i.exec(buffer.subarray(0, end).toString())?.[1])
    if (buffer.length < end + 4 + length) return
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
    buffer = buffer.subarray(end + 4 + length)
    handle(message)
  }
})
`

/** The `lsp.servers` entry that runs the fake language server written at `scriptPath`. */
export function fakeLanguageServer(
  scriptPath: string,
  behaviour: FakeLanguageServerBehaviour,
): { command: string; args: string[] } {
  return { command: process.execPath, args: [scriptPath, behaviour] }
}
