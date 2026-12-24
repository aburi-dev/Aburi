import {
  type ContentTypeDecoder,
  ErrorCodes,
  type Message,
  type ResponseMessage,
} from "vscode-jsonrpc/node"

// Held to what an answer opens with: past its `result` an id may be any, and in a request of the
// server's own it is a number the server chose.
const ANSWERED_REQUEST =
  /^\s*\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?"id"\s*:\s*(\d+)\s*,\s*"(?:result|error)"/

// A notification or a request of the server's own, which answers nothing.
const SENT_BY_SERVER =
  /^\s*\{\s*(?:"jsonrpc"\s*:\s*"2\.0"\s*,\s*)?(?:"id"\s*:\s*(?:\d+|"[^"]*")\s*,\s*)?"method"\s*:/

/** Text that is no JSON, and whether it may be the answer to a request. */
export class UnreadableMessage extends Error {
  constructor(
    message: string,
    readonly mayAnswer: boolean,
  ) {
    super(message)
    this.name = "UnreadableMessage"
  }
}

/**
 * Reads an answer whose JSON does not parse as the failure of the request it names, so that request
 * alone fails, and at once. Any other text that does not parse reaches the connection's `onError` as
 * an `UnreadableMessage`.
 */
export const messageDecoder: ContentTypeDecoder = {
  name: "application/json",
  async decode(body, { charset }) {
    const text = Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString(charset)
    try {
      return JSON.parse(text) as Message
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const id = ANSWERED_REQUEST.exec(text)?.[1]
      if (id === undefined) throw new UnreadableMessage(message, !SENT_BY_SERVER.test(text))
      const failure: ResponseMessage = {
        jsonrpc: "2.0",
        id: Number(id),
        error: { code: ErrorCodes.ParseError, message },
      }
      return failure
    }
  },
}
