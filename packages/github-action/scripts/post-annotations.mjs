import { readFileSync } from "node:fs"
import {
  apiContextFrom,
  COMMIT_SHA,
  fail,
  githubError,
  INPUT_ERROR,
  isIntegrationRefusal,
  isRateLimited,
  listAll,
  notice,
  RUNTIME_ERROR,
  reasonOf,
  request,
  setOutputs,
  tokenAccount,
  writtenBy,
} from "./github-api.mjs"

const ANNOTATIONS_PER_REQUEST = 50
const TITLE_MAX_CHARS = 255
const MESSAGE_MAX_BYTES = 64 * 1024
const OUTPUT_MAX_CHARS = 65535
/** GitHub's limit on a comment body, which the comment the action upserts is held to as well. */
const COMMENT_MAX_BYTES = 65536
/** GitHub lists at most 3000 files of a pull request, 100 to a page. */
const FILE_PAGES = 30

const CHECK_NAME = "Aburi annotations"
const SIDES = new Set(["base", "head"])

const REVIEW_MARKER = "<!-- aburi:annotations -->"
const COMMENT_MARKER = /^<!-- aburi:annotation (\S+) (\S+) -->/

/** A change that can break a caller is a warning; the rest are notes. */
const LEVELS = {
  api: "warning",
  removed: "warning",
  logic: "notice",
  types: "notice",
  added: "notice",
}

function readInputs(env) {
  const api = apiContextFrom(env)
  if (api.error) return api
  const placedPath = env.PLACED_PATH ?? ""
  if (placedPath === "") return { error: "PLACED_PATH is empty: there are no annotations to post." }
  const rawNumber = env.PR_NUMBER ?? ""
  if (rawNumber !== "" && !/^[1-9][0-9]*$/.test(rawNumber)) {
    return { error: `PR_NUMBER must be a positive integer, or empty (got "${rawNumber}").` }
  }
  const headSha = env.HEAD_SHA ?? ""
  if (headSha === "") {
    return {
      error:
        "HEAD_SHA is empty: name the commit the annotations must have been placed at, the pull request's head from the event (workflow_run.head_sha in a companion).",
    }
  }
  if (!COMMIT_SHA.test(headSha)) {
    return { error: `HEAD_SHA must be a full commit SHA (got "${headSha}").` }
  }
  const directory = env.WORKING_DIRECTORY || "."
  if (/[\r\n]/.test(directory)) return { error: "WORKING_DIRECTORY must be one line." }
  return {
    ...api,
    placedPath,
    prNumber: rawNumber === "" ? null : Number(rawNumber),
    headSha,
    checkName: directory === "." ? CHECK_NAME : `${CHECK_NAME} (${directory})`,
    scope: encodeURIComponent(directory),
  }
}

/** The file `place-annotations.mjs` wrote, which a fork's contributor may have written instead. */
function readPlaced(path) {
  const placed = JSON.parse(readFileSync(path, "utf8"))
  if (placed?.mode !== "check" && placed?.mode !== "review") {
    throw new Error(`its mode is ${JSON.stringify(placed?.mode)}, not check or review`)
  }
  if (typeof placed.commit !== "string" || !COMMIT_SHA.test(placed.commit)) {
    throw new Error("it names no full commit SHA")
  }
  if (!Array.isArray(placed.annotations)) throw new Error("it holds no annotations array")
  for (const [index, entry] of placed.annotations.entries()) {
    const wrong = entryError(entry)
    if (wrong !== null) throw new Error(`its annotation ${index} ${wrong}`)
  }
  return placed
}

function entryError(entry) {
  if (typeof entry !== "object" || entry === null) return "is no object"
  for (const field of ["section", "heading", "symbol", "title", "summary", "file"]) {
    if (typeof entry[field] !== "string" || entry[field] === "") return `has no ${field}`
  }
  if (!SIDES.has(entry.side)) return `is on side ${JSON.stringify(entry.side)}, not base or head`
  if (!isSpan(entry)) return "has no lines from a startLine of 1 or more to an endLine as late"
  if (!Array.isArray(entry.details) || !entry.details.every(isDetail)) {
    return "has details that are not label and text pairs"
  }
  if (!Array.isArray(entry.lines) || !entry.lines.every((line) => typeof line === "string")) {
    return "has lines that are not strings"
  }
  if (entry.placed === null) return null
  if (typeof entry.placed?.path !== "string" || entry.placed.path === "" || !isSpan(entry.placed)) {
    return "is placed neither at a path's lines nor nowhere (null)"
  }
  return null
}

function isSpan({ startLine, endLine }) {
  return (
    Number.isSafeInteger(startLine) &&
    Number.isSafeInteger(endLine) &&
    startLine >= 1 &&
    startLine <= endLine
  )
}

function isDetail(detail) {
  return (
    typeof detail?.label === "string" &&
    detail.label !== "" &&
    typeof detail.text === "string" &&
    detail.text !== ""
  )
}

async function main() {
  if (typeof fetch !== "function") {
    fail(
      INPUT_ERROR,
      `This Node has no global fetch (${process.version}); Node 18 or newer is required to post annotations.`,
    )
    return
  }
  const context = readInputs(process.env)
  if (context.error) {
    fail(INPUT_ERROR, context.error)
    return
  }
  let placed
  try {
    placed = readPlaced(context.placedPath)
  } catch (error) {
    fail(INPUT_ERROR, `${context.placedPath} could not be read (${reasonOf(error)}).`)
    return
  }
  // A file a fork's run uploaded is the contributor's to write: the commit it is posted on comes
  // from the event, never from the file alone.
  if (placed.commit !== context.headSha) {
    fail(
      INPUT_ERROR,
      `${context.placedPath} was placed at ${placed.commit}, not at HEAD_SHA ${context.headSha}: its lines are not that commit's, so nothing was posted.`,
    )
    return
  }
  if (placed.mode === "review" && context.prNumber === null) {
    notice(
      `No pull request to review: this ${process.env.GITHUB_EVENT_NAME ? `${process.env.GITHUB_EVENT_NAME} ` : ""}event carries none and pr-number is empty, so the annotations in ${context.placedPath} were not posted. Set pr-number to post them, or annotations: check to put them on a check run.`,
    )
    setOutputs({ "annotations-id": "" }, "No annotations were posted")
    return
  }
  let outcome
  try {
    outcome =
      placed.mode === "check"
        ? await postCheckRun(context, placed)
        : await postReview(context, placed)
  } catch (error) {
    // A run or review already written is still the caller's to find, whatever failed after it.
    if (typeof error?.postedId === "number") {
      setOutputs({ "annotations-id": error.postedId }, "Some annotations were posted")
    }
    fail(RUNTIME_ERROR, reasonOf(error))
    return
  }
  setOutputs({ "annotations-id": outcome.id ?? "" }, outcome.said)
  process.stdout.write(`${outcome.said}.\n`)
}

/** `error`, carrying the id of what was written before it, for the `annotations-id` output. */
function afterPosting(error, id) {
  return Object.assign(error, { postedId: id })
}

// ── check run ────────────────────────────────────────────────────────────────

async function postCheckRun(context, placed) {
  const located = placed.annotations.filter((annotation) => annotation.placed !== null)
  const elsewhere = placed.annotations.filter((annotation) => annotation.placed === null)
  const batches = chunks(located.map(checkAnnotation), ANNOTATIONS_PER_REQUEST)
  const output = {
    title:
      located.length === 0
        ? "No change to annotate"
        : `${counted(located.length, "change")} annotated`,
    summary: checkSummary(located.length, elsewhere),
  }
  const done = { status: "completed", conclusion: "neutral" }
  const created = await writeCheckRun(context, "POST", `repos/${context.repository}/check-runs`, {
    name: context.checkName,
    head_sha: placed.commit,
    ...(batches.length <= 1 ? done : { status: "in_progress" }),
    output: { ...output, annotations: batches[0] ?? [] },
  })
  const runPath = `repos/${context.repository}/check-runs/${created.id}`
  let sent = batches[0]?.length ?? 0
  try {
    for (const [index, batch] of batches.slice(1).entries()) {
      await writeCheckRun(context, "PATCH", runPath, {
        ...(index === batches.length - 2 ? done : {}),
        output: { ...output, annotations: batch },
      })
      sent += batch.length
    }
  } catch (error) {
    throw await abandonRun(context, created, runPath, output, { sent, of: located.length, error })
  }
  return {
    id: created.id,
    said: `Check run ${created.id} carries ${counted(located.length, "annotation")}: ${created.html_url}`,
  }
}

/**
 * Completes a run whose annotations could not all be added, saying so in its summary, so the pull
 * request is not left with a check that never finishes; the error names the run either way.
 */
async function abandonRun(context, run, runPath, output, { sent, of, error }) {
  const why = reasonOf(error)
  const said = `Only ${sent} of ${counted(of, "annotation")} could be added to this run (${why}); the report has every change.`
  let completed = true
  try {
    await writeCheckRun(context, "PATCH", runPath, {
      status: "completed",
      conclusion: "neutral",
      output: {
        title: `${sent} of ${counted(of, "change")} annotated`,
        summary: truncate(`${said}\n\n${output.summary}`, OUTPUT_MAX_CHARS),
      },
    })
  } catch {
    completed = false
  }
  return afterPosting(
    new Error(
      `Check run ${run.id} (${run.html_url}) holds ${sent} of ${counted(of, "annotation")}: adding the rest failed (${why})${completed ? ", and the run was completed saying so" : ", and so did completing it, so it is still in progress"}.`,
    ),
    run.id,
  )
}

async function writeCheckRun(context, method, path, body) {
  const response = await request(context, { method, path, body })
  if (await isIntegrationRefusal(response)) {
    throw new Error(
      "The token may not write check runs (403 Resource not accessible by integration): give the job checks: write. A fork's pull request has a read-only token whatever the workflow asks; post its annotations from a workflow_run companion.",
    )
  }
  if (!response.ok) {
    const limited = await isRateLimited(response)
    const error = await githubError(
      method === "POST" ? "create the check run" : "add annotations to the check run",
      response,
    )
    if (response.status === 403 && !limited) {
      error.message +=
        " Check runs are written with an installation token, github.token or a GitHub App's; a personal access token cannot write one."
    }
    throw error
  }
  const run = await response.json()
  if (typeof run?.id !== "number") throw new Error("GitHub returned a check run without an id.")
  return run
}

function checkAnnotation(annotation) {
  return {
    path: annotation.placed.path,
    start_line: annotation.placed.startLine,
    end_line: annotation.placed.startLine,
    annotation_level: LEVELS[annotation.section] ?? "notice",
    title: truncate(`${annotation.heading}: ${annotation.title}`, TITLE_MAX_CHARS),
    message: truncateBytes(
      [
        annotation.summary,
        ...annotation.details.map(({ label, text }) => `${label}: ${text}`),
        ...(annotation.lines.length === 0 ? [] : ["", ...annotation.lines]),
      ].join("\n"),
      MESSAGE_MAX_BYTES,
    ),
  }
}

function checkSummary(located, elsewhere) {
  const lead =
    located === 0
      ? "Aburi found no change of the report's to annotate on this commit's lines."
      : `Aburi annotated ${counted(located, "change")} of the report's at the lines of the Symbols they are about.`
  if (elsewhere.length === 0) return lead
  const intro = `${counted(elsewhere.length, "more change")} ${elsewhere.length === 1 ? "is" : "are"} not on this commit's lines: a removed Symbol is only in the base, and a file this commit holds otherwise than the report read it may have the Symbol elsewhere.`
  return fitted(`${lead}\n\n${intro}\n`, elsewhere.map(listedElsewhere), OUTPUT_MAX_CHARS)
}

function listedElsewhere(annotation) {
  const at = code(`${annotation.file}:${annotation.startLine}`)
  return `- **${annotation.heading}**: ${code(annotation.title)}: ${annotation.summary} · ${at}${annotation.side === "base" ? " (base)" : ""}`
}

/** `head` and as many of `items` as `max` characters hold, the rest counted. */
function fitted(head, items, max) {
  const lines = []
  let size = head.length
  for (const [index, item] of items.entries()) {
    const rest = items.length - index
    const tail = `\n- … and ${rest} more; the report lists every one.`
    if (size + item.length + 1 + tail.length > max) return `${head}\n${lines.join("\n")}${tail}`
    lines.push(item)
    size += item.length + 1
  }
  return `${head}\n${lines.join("\n")}`
}

// ── review ───────────────────────────────────────────────────────────────────

async function postReview(context, placed) {
  const pull = `repos/${context.repository}/pulls/${context.prNumber}`
  // Runs finish in any order: one placed at an older head would comment that head's lines on the
  // newer diff and take down the newer run's comments.
  const current = await headOf(context, pull)
  if (current !== placed.commit) {
    notice(
      `The pull request's head is ${current}, not ${placed.commit}, the commit these annotations were placed at: the run for the newer head posts its own, so this one posted and removed nothing.`,
    )
    return { id: null, said: `No review posted: the pull request moved on to ${current}` }
  }
  const files = await listAll(context, `${pull}/files`, "list the pull request's files", FILE_PAGES)
  const diffLines = diffLinesOf(files)
  const located = placed.annotations.filter((annotation) => annotation.placed !== null)
  const wanted = located
    .map((annotation) => reviewComment(annotation, diffLines, context.scope))
    .filter((comment) => comment !== null)
  const left = {
    offDiff: located.length - wanted.length,
    elsewhere: placed.annotations.length - located.length,
  }
  const listed = await listAll(
    context,
    `${pull}/comments`,
    "list the pull request's review comments",
  )
  const marked = listed.filter(
    (row) => typeof row?.body === "string" && COMMENT_MARKER.test(row.body),
  )
  const self = marked.length === 0 ? null : await tokenAccount(context)
  const own = marked.flatMap((row) => ownAnnotation(row, self, context.scope))
  const answered = new Set(listed.map((row) => row?.in_reply_to_id).filter(Number.isInteger))

  const kept = new Set()
  const gone = new Set()
  const fresh = []
  for (const comment of wanted) {
    const same = own.find(
      (old) =>
        !kept.has(old.id) &&
        old.key === comment.key &&
        old.path === comment.path &&
        old.side === comment.side &&
        old.line === comment.line,
    )
    if (same === undefined) {
      fresh.push(comment)
      continue
    }
    kept.add(same.id)
    if (same.body === comment.body) continue
    const patched = await writeReview(
      context,
      "PATCH",
      `repos/${context.repository}/pulls/comments/${same.id}`,
      { body: comment.body },
      "update a review comment",
    )
    // Deleted since it was listed, by a person or an overlapping run: it is posted afresh.
    if (patched === GONE) {
      kept.delete(same.id)
      gone.add(same.id)
      fresh.push(comment)
    }
  }
  const review =
    fresh.length === 0
      ? null
      : await writeReview(
          context,
          "POST",
          `${pull}/reviews`,
          {
            commit_id: placed.commit,
            event: "COMMENT",
            body: reviewBody(fresh.length, left),
            comments: fresh.map(({ path, line, side, body }) => ({ path, line, side, body })),
          },
          "post the review",
        )
  // After the review, so a refused post leaves the comments it would have replaced.
  let removed = 0
  try {
    for (const old of own) {
      if (kept.has(old.id) || gone.has(old.id) || answered.has(old.id)) continue
      await writeReview(
        context,
        "DELETE",
        `repos/${context.repository}/pulls/comments/${old.id}`,
        undefined,
        "delete a superseded review comment",
      )
      removed += 1
    }
  } catch (error) {
    if (review === null) throw error
    throw afterPosting(
      new Error(
        `Review ${review.id} was posted (${review.html_url}), but its superseded comments could not all be removed: ${reasonOf(error)}`,
      ),
      review.id,
    )
  }
  const said = `${counted(fresh.length, "new comment")}, ${kept.size} kept, ${removed} removed, ${left.offDiff + left.elsewhere} left to the report`
  return {
    id: review?.id ?? null,
    said:
      review === null
        ? `No review posted (${said})`
        : `Review ${review.id} posted (${said}): ${review.html_url}`,
  }
}

async function headOf(context, pull) {
  const response = await request(context, { method: "GET", path: pull })
  if (!response.ok) throw await githubError("read the pull request", response)
  const sha = (await response.json())?.head?.sha
  if (typeof sha !== "string") throw new Error("GitHub returned a pull request without a head.")
  return sha
}

/** What a write to a comment someone has deleted since it was listed answers. */
const GONE = Symbol("gone")

async function writeReview(context, method, path, body, operation) {
  const response = await request(context, { method, path, body })
  if (await isIntegrationRefusal(response)) {
    throw new Error(
      "The token may not write to the pull request (403 Resource not accessible by integration): give the job pull-requests: write. A fork's pull request has a read-only token whatever the workflow asks; post its annotations from a workflow_run companion.",
    )
  }
  if (response.status === 404 && method !== "POST") return GONE
  if (!response.ok) throw await githubError(operation, response)
  return method === "DELETE" ? null : await response.json()
}

/** For each file of the pull request, the lines a review comment can be left on, by side. */
function diffLinesOf(files) {
  const byPath = new Map()
  for (const file of files) {
    if (typeof file?.filename !== "string" || typeof file.patch !== "string") continue
    const lines = { filename: file.filename, ...commentableLines(file.patch) }
    byPath.set(file.filename, lines)
    if (typeof file.previous_filename === "string")
      byPath.set(`base:${file.previous_filename}`, lines)
  }
  return byPath
}

/**
 * The lines of a patch a comment can sit on: an added or unchanged line on the right, by its line
 * in the head, and a deleted one on the left, by its line in the base.
 */
function commentableLines(patch) {
  const right = new Set()
  const left = new Set()
  let baseLine = 0
  let headLine = 0
  for (const line of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk !== null) {
      baseLine = Number(hunk[1])
      headLine = Number(hunk[2])
    } else if (line.startsWith("+")) {
      right.add(headLine++)
    } else if (line.startsWith("-")) {
      left.add(baseLine++)
    } else if (line !== "" && !line.startsWith("\\")) {
      right.add(headLine++)
      baseLine++
    }
  }
  return { right, left }
}

function reviewComment(annotation, diffLines, scope) {
  const { path, startLine, endLine } = annotation.placed
  const onBase = annotation.side === "base"
  const file = (onBase ? diffLines.get(`base:${path}`) : undefined) ?? diffLines.get(path)
  if (file === undefined) return null
  let line = null
  for (const candidate of onBase ? file.left : file.right) {
    if (candidate >= startLine && candidate <= endLine && (line === null || candidate < line)) {
      line = candidate
    }
  }
  if (line === null) return null
  const key = `${annotation.side}:${annotation.symbol}`
  return {
    key,
    path: file.filename,
    line,
    side: onBase ? "LEFT" : "RIGHT",
    body: commentBody(`<!-- aburi:annotation ${scope} ${encodeURIComponent(key)} -->`, annotation),
  }
}

/**
 * The comment for `annotation`, under `marker`: its heading, details and as many of the report's
 * diff lines as GitHub's limit on a comment holds, the rest counted.
 */
function commentBody(marker, annotation) {
  const head = [
    marker,
    `**${annotation.heading}**: ${code(annotation.title)}: ${annotation.summary}`,
    ...(annotation.details.length === 0
      ? []
      : // An entry point's `@Cron` would mention the account of that name, and `/files/*` set italics.
        ["", ...annotation.details.map(({ label, text }) => `- **${label}**: ${code(text)}`)]),
  ].join("\n")
  if (annotation.lines.length === 0) return truncateBytes(head, COMMENT_MAX_BYTES)
  const fence = "`".repeat(Math.max(3, longestBacktickRun(annotation.lines.join("\n")) + 1))
  const opening = `${head}\n\n${fence}diff\n`
  const closing = `\n${fence}`
  const shown = []
  let size = byteLength(opening) + byteLength(closing)
  for (const [index, line] of annotation.lines.entries()) {
    const tail = `… ${annotation.lines.length - index} more lines: the report has them all`
    const separator = shown.length === 0 ? 0 : 1
    if (size + separator + byteLength(line) + 1 + byteLength(tail) > COMMENT_MAX_BYTES) {
      shown.push(tail)
      break
    }
    shown.push(line)
    size += separator + byteLength(line)
  }
  return truncateBytes(`${opening}${shown.join("\n")}${closing}`, COMMENT_MAX_BYTES)
}

function ownAnnotation(row, self, scope) {
  if (typeof row?.id !== "number" || typeof row.body !== "string") return []
  const marked = COMMENT_MARKER.exec(row.body)
  // Another `working-directory`'s run leaves its comments under its own scope.
  if (marked === null || marked[1] !== scope) return []
  if (typeof row.user?.login !== "string") return []
  if (!writtenBy({ login: row.user.login, isBot: row.user.type === "Bot" }, self)) return []
  // An outdated comment has no line in the pull request as it is now.
  const line = Number.isInteger(row.line) ? row.line : null
  return [
    {
      id: row.id,
      key: decodeURIComponent(marked[2]),
      path: row.path,
      side: row.side,
      line,
      body: row.body,
    },
  ]
}

function reviewBody(posted, { offDiff, elsewhere }) {
  const lead = `Aburi notes ${counted(posted, "changed Symbol")} at the lines of this pull request that change ${posted === 1 ? "it" : "them"}.`
  const parts = [
    ...(offDiff === 0 ? [] : [`${offDiff} on no line the pull request's diff shows`]),
    ...(elsewhere === 0
      ? []
      : [`${elsewhere} in a file the commit holds otherwise than the report read it`]),
  ]
  const rest =
    parts.length === 0
      ? ""
      : ` The report has ${counted(offDiff + elsewhere, "more change")}: ${parts.join(", and ")}.`
  return `${REVIEW_MARKER}\n${lead}${rest}`
}

// ── text ─────────────────────────────────────────────────────────────────────

function counted(count, noun) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

function chunks(items, size) {
  const out = []
  for (let start = 0; start < items.length; start += size)
    out.push(items.slice(start, start + size))
  return out
}

/** `text` cut to `max` UTF-16 units with `…`, never between the halves of a surrogate pair. */
function truncate(text, max) {
  if (text.length <= max) return text
  const cut = text.slice(0, max - 1)
  return `${/[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut}…`
}

const ELLIPSIS_BYTES = 3

/** `text` cut to `max` UTF-8 bytes with `…`, never inside a character. */
function truncateBytes(text, max) {
  const bytes = Buffer.from(text, "utf8")
  if (bytes.length <= max) return text
  // A character the cut splits decodes as one U+FFFD at the end.
  const cut = new TextDecoder().decode(bytes.subarray(0, max - ELLIPSIS_BYTES))
  return `${cut.endsWith("\uFFFD") ? cut.slice(0, -1) : cut}…`
}

function byteLength(text) {
  return Buffer.byteLength(text, "utf8")
}

function longestBacktickRun(text) {
  return Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length))
}

/** A code span that holds `text` whatever backticks it carries. */
function code(text) {
  const fence = "`".repeat(longestBacktickRun(text) + 1)
  const padded = text.startsWith("`") || text.endsWith("`") ? ` ${text} ` : text
  return `${fence}${padded}${fence}`
}

await main()
