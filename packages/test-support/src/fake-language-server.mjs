import { appendFileSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"

const behaviour = process.argv[2]
const {
  log,
  refusesRoot,
  bodies = {},
  unanswered = [],
  beats,
} = JSON.parse(process.argv[3] ?? "{}")
if (beats !== undefined) {
  const beat = () => appendFileSync(beats, ".")
  beat()
  setInterval(beat, 20)
}
if (behaviour === "exits") {
  process.stderr.write("fake-language-server: cannot start\n")
  process.exit(3)
}
if (behaviour === "hangs-up") {
  process.stdin.destroy()
  process.stderr.write("fake-language-server: hung up\n")
  setTimeout(() => process.exit(5), 200)
}
const write = (text) => {
  const body = Buffer.from(text)
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`)
  process.stdout.write(body)
}
const send = (message) => write(JSON.stringify({ jsonrpc: "2.0", ...message }))

const open = new Map()

const moduleOf = (specifier, uri) => {
  if (specifier.startsWith(".")) return new URL(`${specifier}.ts`, uri)
  try {
    return pathToFileURL(createRequire(uri).resolve(specifier))
  } catch {
    return null
  }
}
const ownerOf = (method, uri, text) => {
  let owner = null
  for (const line of text.split("\n")) {
    owner = /\bclass (\w+)/.exec(line)?.[1] ?? owner
    if (owner !== null && new RegExp(`^\\s+${method}\\(.*\\{`).test(line)) return owner
  }
  for (const [, specifier] of text.matchAll(/ from "([^"]*)"/g)) {
    const imported = moduleOf(specifier, uri)
    if (imported === null) continue
    const found = ownerOf(method, imported.href, readFileSync(imported, "utf8"))
    if (found !== null) return found
  }
  return null
}
const hoverAt = ({ textDocument: { uri }, position }) => {
  const text = open.get(uri) ?? ""
  const line = text.split("\n")[position.line] ?? ""
  const method = /^\w+/.exec(line.slice(position.character))?.[0] ?? null
  const owner = method === null ? null : ownerOf(method, uri, text)
  return owner === null ? null : { contents: `(method) ${owner}.${method}(): void` }
}
const handle = (message) => {
  const uri = message.params?.textDocument?.uri
  if (log !== undefined && message.method !== undefined) {
    appendFileSync(
      log,
      `${message.method}${uri === undefined ? "" : ` ${uri.split("/").at(-1)}`}\n`,
    )
  }
  if (behaviour === "silent" || unanswered.includes(message.method)) return
  if (behaviour === "crashes") {
    process.stderr.write("fake-language-server: crashed\n", () => process.exit(4))
    return
  }
  if (bodies[message.method] !== undefined) {
    write(bodies[message.method].replace("<id>", message.id))
  } else if (message.method === "initialize") {
    const refused = refusesRoot !== undefined && message.params.rootUri.includes(refusesRoot)
    send(
      behaviour === "refuses" || refused
        ? { id: message.id, error: { code: -32603, message: "no workspace" } }
        : {
            id: message.id,
            result: {
              capabilities: {},
              serverInfo: { name: "fake-language-server", version: "1.0.0" },
            },
          },
    )
  } else if (message.method === "textDocument/didOpen") {
    open.set(uri, message.params.textDocument.text)
  } else if (message.method === "textDocument/documentSymbol") {
    send({ id: message.id, result: [] })
  } else if (message.method === "textDocument/hover") {
    send({ id: message.id, result: hoverAt(message.params) })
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
    const end = buffer.indexOf("\r\n\r\n")
    if (end < 0) return
    const length = Number(/Content-Length: *(\d+)/i.exec(buffer.subarray(0, end).toString())?.[1])
    if (buffer.length < end + 4 + length) return
    const message = JSON.parse(buffer.subarray(end + 4, end + 4 + length).toString())
    buffer = buffer.subarray(end + 4 + length)
    handle(message)
  }
})
