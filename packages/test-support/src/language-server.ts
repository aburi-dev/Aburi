import { fileURLToPath } from "node:url"

export type FakeLanguageServerBehaviour =
  | "answers"
  | "refuses"
  | "silent"
  | "exits"
  | "crashes"
  | "hangs-up"

export interface FakeLanguageServerOptions {
  /** A file each message is added to as it is read, one a line: its method, and the document's file name. */
  readonly log?: string
  /** Refuses to initialize for a workspace whose URI holds this, as `refuses` does for any. */
  readonly refusesRoot?: string
  /** By method, the body written in place of the answer, as it is but for `<id>`, the request's id. */
  readonly bodies?: Readonly<Record<string, string>>
  /** The methods it reads and leaves unanswered. */
  readonly unanswered?: readonly string[]
  /** A file it adds to every few milliseconds for as long as it runs, which it does once its stdin has closed too. */
  readonly beats?: string
}

/**
 * The `lsp.servers` entry that runs a language server of Node's own over stdio. One that `answers`
 * answers `initialize` with a `serverInfo` of `fake-language-server 1.0.0`, `documentSymbol` with
 * no symbols, a `hover` on a method's name with the first class to declare it, in the open document
 * and then in the modules it imports, by a relative path or from a package, and `shutdown` with
 * `null`, and exits on `exit`; `refuses` answers `initialize` with an error; `silent` reads every
 * message and answers none; `exits` writes `fake-language-server: cannot start` to stderr and exits with code 3 at once;
 * `crashes` reads `initialize`, then writes `fake-language-server: crashed` and exits with code 4;
 * `hangs-up` closes its stdin unread, writes `fake-language-server: hung up`, and exits with code 5
 * a moment later, so a message too large for the pipe fails to be written before the exit is seen.
 */
export function fakeLanguageServer(
  behaviour: FakeLanguageServerBehaviour,
  options: FakeLanguageServerOptions = {},
): { command: string; args: string[] } {
  const script = fileURLToPath(new URL("./fake-language-server.mjs", import.meta.url))
  return { command: process.execPath, args: [script, behaviour, JSON.stringify(options)] }
}
