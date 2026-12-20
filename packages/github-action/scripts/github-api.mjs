import { appendFileSync } from "node:fs"
import { setTimeout as sleep } from "node:timers/promises"

export const INPUT_ERROR = 2
export const RUNTIME_ERROR = 1
export const PER_PAGE = 100

/** A full commit id, SHA-1 or SHA-256. */
export const COMMIT_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** One line, because the Checks UI shows the first line of an annotation and nothing after it. */
export function fail(code, message) {
  process.stderr.write(`::error::${oneLine(message)}\n`)
  process.exitCode = code
}

export function warn(message) {
  process.stderr.write(`::warning::${oneLine(message)}\n`)
}

export function notice(message) {
  process.stderr.write(`::notice::${oneLine(message)}\n`)
}

function oneLine(message) {
  return message.replace(/\s+/g, " ").trim()
}

export function reasonOf(error, depth = 2) {
  if (!(error instanceof Error)) return String(error)
  const code = typeof error.code === "string" ? `${error.code}: ` : ""
  const cause =
    depth > 0 && error.cause !== undefined && error.cause !== null
      ? ` (caused by ${reasonOf(error.cause, depth - 1)})`
      : ""
  return `${code}${error.message}${cause}`
}

export function headers(token) {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": "2022-11-28",
    "user-agent": "aburi-github-action",
  }
}

export function apiUrl(apiBase, relativePath) {
  const normalised = apiBase.endsWith("/") ? apiBase : `${apiBase}/`
  return new URL(relativePath, normalised)
}

export async function githubError(operation, response) {
  const snippet = await response
    .text()
    .then((raw) => raw.slice(0, 400))
    .catch(() => "<no body>")
  return new Error(
    `GitHub API failed to ${operation}: ${response.status} ${response.statusText}. ${snippet}`,
  )
}

const INTEGRATION_REFUSAL = "Resource not accessible by integration"

/** The 403 an installation token gets for an endpoint its permissions do not reach. */
export async function isIntegrationRefusal(response) {
  if (response.status !== 403) return false
  const body = await response
    .clone()
    .json()
    .catch(() => null)
  return body?.message === INTEGRATION_REFUSAL
}

/**
 * The account the token writes as: its login for a personal token, `null` for an installation
 * token, which `GET /user` refuses and which writes as a `[bot]` account.
 */
export async function tokenAccount(context) {
  const response = await request(context, { method: "GET", path: "user" })
  if (await isIntegrationRefusal(response)) return { login: null }
  if (!response.ok) throw await githubError("identify the token's user", response)
  const user = await response.json()
  if (typeof user?.login !== "string" || user.login === "") {
    throw new Error("GitHub returned a user without a login for this token.")
  }
  return { login: user.login }
}

/** Whether `author` (`{ login, isBot }`) is the account `self` names, as `tokenAccount` gives it. */
export function writtenBy(author, self) {
  return self.login === null ? author.isBot : author.login === self.login
}

/**
 * The longest this action waits before it retries, so a run that drew a limit lifting later fails
 * rather than holding its job: a primary limit can be up to an hour from its reset.
 */
const LONGEST_WAIT_SECONDS = 60
/** What GitHub asks of a client that drew a secondary rate limit and was told no wait. */
const SECONDARY_LIMIT_WAIT_SECONDS = 60
const RETRIES = 3

/**
 * A request that waits out a rate limit that lifts within `LONGEST_WAIT_SECONDS`, as many writes
 * in a row can draw, up to `RETRIES` times. Resolves to the response, ok or not.
 */
export async function request(context, { method, path, query = {}, body }) {
  const url = apiUrl(context.apiBase, path)
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value))
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method,
      headers:
        body === undefined
          ? headers(context.token)
          : { ...headers(context.token), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const wait = await rateLimitWait(response)
    if (wait === null || attempt === RETRIES) return response
    await sleep(wait * 1000)
  }
}

/**
 * The seconds to wait before sending again what `response` refused for a rate limit: what
 * `retry-after` says, the primary limit's reset, or a minute for a secondary limit that names no
 * wait. `null` when it is no rate limit, or one that lifts later than this action waits.
 */
export async function rateLimitWait(response) {
  const limit = await rateLimitOf(response)
  return limit === null || limit > LONGEST_WAIT_SECONDS ? null : limit
}

/** Whether `response` is GitHub refusing a request for a rate limit, primary or secondary. */
export async function isRateLimited(response) {
  return (await rateLimitOf(response)) !== null
}

async function rateLimitOf(response) {
  if (response.status !== 403 && response.status !== 429) return null
  const retryAfter = Number(response.headers.get("retry-after") ?? Number.NaN)
  if (Number.isFinite(retryAfter) && retryAfter >= 0) return retryAfter
  if (response.headers.get("x-ratelimit-remaining") === "0") {
    const reset = Number(response.headers.get("x-ratelimit-reset") ?? Number.NaN)
    const seconds = Math.ceil(reset - Date.now() / 1000)
    return Number.isFinite(seconds) ? Math.max(seconds, 0) : Number.POSITIVE_INFINITY
  }
  const body = await response
    .clone()
    .json()
    .catch(() => null)
  const message = typeof body?.message === "string" ? body.message : ""
  return /secondary rate limit/i.test(message) ? SECONDARY_LIMIT_WAIT_SECONDS : null
}

/** Every item of a listing, page by page, as long as a page comes back full. */
export async function listAll(context, path, operation, maxPages = Number.POSITIVE_INFINITY) {
  const items = []
  for (let page = 1; page <= maxPages; page++) {
    const response = await request(context, {
      method: "GET",
      path,
      query: { per_page: PER_PAGE, page },
    })
    if (!response.ok) throw await githubError(operation, response)
    const rows = await response.json()
    if (!Array.isArray(rows))
      throw new Error(`GitHub returned a non-array response to ${operation}.`)
    items.push(...rows)
    if (rows.length < PER_PAGE) break
  }
  return items
}

/** Reads the token, the repository and the API host every script needs; `{ error }` when one is missing. */
export function apiContextFrom(env) {
  const token = env.GITHUB_TOKEN ?? ""
  const repository = env.GITHUB_REPOSITORY ?? ""
  const apiBase = env.GITHUB_API_URL || "https://api.github.com"
  if (token === "")
    return { error: "GITHUB_TOKEN is empty: nothing can be posted without a token." }
  if (!/^[^/\s]+\/[^/\s]+$/.test(repository)) {
    return { error: `GITHUB_REPOSITORY must be "owner/repo" (got "${repository}").` }
  }
  return { token, repository, apiBase }
}

/** Writes `outputs` to `$GITHUB_OUTPUT`; `what` says what was done, for the warning a failed write leaves. */
export function setOutputs(outputs, what) {
  const target = process.env.GITHUB_OUTPUT
  if (!target) return
  const lines = Object.entries(outputs).map(([name, value]) => `${name}=${value}\n`)
  try {
    appendFileSync(target, lines.join(""))
  } catch (error) {
    warn(
      `${what}, but $GITHUB_OUTPUT could not be written (${reasonOf(error)}); a caller reading ${Object.keys(outputs).join(" or ")} sees an empty value.`,
    )
  }
}
