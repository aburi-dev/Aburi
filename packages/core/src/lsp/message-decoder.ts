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

/**
 * Reads an answer whose JSON does not parse as the failure of the request it names, so that request
 * alone fails, and at once. Any other text that does not parse is left to the connection's `onError`.
 */
export const messageDecoder: ContentTypeDecoder = {
  name: "application/json",
  async decode(body, { charset }) {
    const text = Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString(charset)
    try {
      return JSON.parse(text) as Message
    } catch (error) {
      const id = ANSWERED_REQUEST.exec(text)?.[1]
      if (id === undefined) throw error
      const failure: ResponseMessage = {
        jsonrpc: "2.0",
        id: Number(id),
        error: {
          code: ErrorCodes.ParseError,
          message: error instanceof Error ? error.message : String(error),
        },
      }
      return failure
    }
  },
}
