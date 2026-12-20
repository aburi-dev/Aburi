import { describe, expect, it } from "vitest"
import { scriptModule } from "./fixtures/scripts"

interface RateLimits {
  rateLimitWait(response: Response): Promise<number | null>
  isRateLimited(response: Response): Promise<boolean>
}

const { rateLimitWait, isRateLimited } = await scriptModule<RateLimits>("github-api.mjs")

const nowSeconds = (): number => Math.floor(Date.now() / 1000)

function refused(
  status: number,
  headers: Readonly<Record<string, string>>,
  message = "API rate limit exceeded",
): () => Response {
  return () => new Response(JSON.stringify({ message }), { status, headers })
}

describe("github-api.mjs: rate limits", () => {
  it.each([
    ["a 403 with retry-after", refused(403, { "retry-after": "7" }), 7, true],
    ["a 429 with retry-after: 0", refused(429, { "retry-after": "0" }), 0, true],
    ["a retry-after past a minute", refused(403, { "retry-after": "61" }), null, true],
    [
      "a primary limit whose reset has passed",
      () =>
        refused(403, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(nowSeconds() - 5),
        })(),
      0,
      true,
    ],
    [
      "a primary limit that resets in an hour",
      () =>
        refused(403, {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(nowSeconds() + 3600),
        })(),
      null,
      true,
    ],
    ["a primary limit naming no reset", refused(403, { "x-ratelimit-remaining": "0" }), null, true],
    [
      "a secondary limit naming no wait",
      refused(403, {}, "You have exceeded a secondary rate limit. Please wait a few minutes."),
      60,
      true,
    ],
    [
      "a token its permissions refuse",
      refused(403, {}, "Resource not accessible by integration"),
      null,
      false,
    ],
    ["a server error with retry-after", refused(500, { "retry-after": "1" }), null, false],
  ])(
    "tells how long to wait out %s, and whether it is a rate limit at all",
    async (_case, response, wait, limited) => {
      expect(await rateLimitWait(response())).toBe(wait)
      expect(await isRateLimited(response())).toBe(limited)
    },
  )
})
