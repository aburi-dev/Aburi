import { describe, expect, it } from "vitest"
import { mayServeWorkspace } from "../src/index"

describe("mayServeWorkspace", () => {
  it.each(["localhost", "LOCALHOST:3000", "127.0.0.1:80", "[::1]:3000", "user@localhost", "*:*"])(
    "is true of %s",
    (authority) => {
      expect(mayServeWorkspace(authority)).toBe(true)
    },
  )

  it.each(["api.stripe.com", "*.stripe.com", "api.stripe.com:*", ""])(
    "is false of %j",
    (authority) => {
      expect(mayServeWorkspace(authority)).toBe(false)
    },
  )
})
