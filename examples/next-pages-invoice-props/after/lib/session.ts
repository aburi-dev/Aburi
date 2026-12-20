import type { IncomingMessage } from "node:http"
import { findSession } from "./db"

export async function getSession(req: IncomingMessage) {
  const token = req.headers.cookie?.match(/session=([^;]+)/)?.[1]
  if (token === undefined) return null
  return findSession(token)
}
