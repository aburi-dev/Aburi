import { readFileSync } from "node:fs"
import {
  apiContextFrom,
  fail,
  githubError,
  INPUT_ERROR,
  isIntegrationRefusal,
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
const COMMENT_MAX_CHARS = 65536
/** GitHub lists at most 3000 files of a pull request, 100 to a page. */
const FILE_PAGES = 30

const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const DEFAULT_CHECK_NAME = "Aburi annotations"

const REVIEW_MARKER = "<!-- aburi:annotations -->"
const COMMENT_MARKER = /^<!-- aburi:annotation (\S+) -->/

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
  if (headSha !== "" && !COMMIT.test(headSha)) {
    return { error: `HEAD_SHA must be a full commit SHA, or empty (got "${headSha}").` }
  }
  const checkName = env.CHECK_NAME || DEFAULT_CHECK_NAME
  if (/[\r\n]/.test(checkName)) return { error: "CHECK_NAME must be one line." }
  return {
    ...api,
    placedPath,
    prNumber: rawNumber === "" ? null : Number(rawNumber),
    headSha: headSha === "" ? null : headSha,
    checkName,
  }
}

function readPlaced(path) {
  const placed = JSON.parse(readFileSync(path, "utf8"))
  if (placed?.mode !== "check" && placed?.mode !== "review") {
    throw new Error(`its mode is ${JSON.stringify(placed?.mode)}, not check or review`)
  }
  if (typeof placed.commit !== "string" || !Array.isArray(placed.annotations)) {
    throw new Error("it names no commit, or holds no annotations array")
  }
  return placed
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
  // from the event when the caller names one, never from the file alone.
  if (context.headSha !== null && placed.commit !== context.headSha) {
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
    fail(RUNTIME_ERROR, reasonOf(error))
    return
  }
  setOutputs({ "annotations-id": outcome.id ?? "" }, outcome.said)
  process.stdout.write(`${outcome.said}.\n`)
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
  for (const [index, batch] of batches.slice(1).entries()) {
    await writeCheckRun(context, "PATCH", `repos/${context.repository}/check-runs/${created.id}`, {
      ...(index === batches.length - 2 ? done : {}),
      output: { ...output, annotations: batch },
    })
  }
  return {
    id: created.id,
    said: `Check run ${created.id} carries ${counted(located.length, "annotation")}: ${created.html_url}`,
  }
}

async function writeCheckRun(context, method, path, body) {
  const response = await request(context, { method, path, body })
  if (await isIntegrationRefusal(response)) {
    throw new Error(
      "The token may not write check runs (403 Resource not accessible by integration): give the job checks: write. A fork's pull request has a read-only token whatever the workflow asks; post its annotations from a workflow_run companion.",
    )
  }
  if (!response.ok) {
    const error = await githubError(
      method === "POST" ? "create the check run" : "add annotations to the check run",
      response,
    )
    if (response.status === 403) {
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
        ...annotation.details,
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
  const files = await listAll(context, `${pull}/files`, "list the pull request's files", FILE_PAGES)
  const diffLines = diffLinesOf(files)
  const wanted = placed.annotations
    .map((annotation) => reviewComment(annotation, diffLines))
    .filter((comment) => comment !== null)
  const listed = await listAll(
    context,
    `${pull}/comments`,
    "list the pull request's review comments",
  )
  const marked = listed.filter(
    (row) => typeof row?.body === "string" && COMMENT_MARKER.test(row.body),
  )
  const self = marked.length === 0 ? null : await tokenAccount(context)
  const own = marked.flatMap((row) => ownAnnotation(row, self))
  const answered = new Set(listed.map((row) => row?.in_reply_to_id).filter(Number.isInteger))

  const kept = new Set()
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
    if (same.body !== comment.body) {
      await writeReview(
        context,
        "PATCH",
        `repos/${context.repository}/pulls/comments/${same.id}`,
        {
          body: comment.body,
        },
        "update a review comment",
      )
    }
  }
  let review = null
  if (fresh.length > 0) {
    review = await writeReview(
      context,
      "POST",
      `${pull}/reviews`,
      {
        commit_id: placed.commit,
        event: "COMMENT",
        body: reviewBody(fresh.length, placed.annotations.length - wanted.length),
        comments: fresh.map(({ path, line, side, body }) => ({ path, line, side, body })),
      },
      "post the review",
    )
  }
  // After the review, so a refused post leaves the comments it would have replaced.
  let removed = 0
  for (const old of own) {
    if (kept.has(old.id) || answered.has(old.id)) continue
    await writeReview(
      context,
      "DELETE",
      `repos/${context.repository}/pulls/comments/${old.id}`,
      undefined,
      "delete a superseded review comment",
    )
    removed += 1
  }
  const said = `${counted(fresh.length, "new comment")}, ${kept.size} kept, ${removed} removed`
  return {
    id: review?.id ?? null,
    said:
      review === null
        ? `No review posted (${said})`
        : `Review ${review.id} posted (${said}): ${review.html_url}`,
  }
}

async function writeReview(context, method, path, body, operation) {
  const response = await request(context, { method, path, body })
  if (await isIntegrationRefusal(response)) {
    throw new Error(
      "The token may not write to the pull request (403 Resource not accessible by integration): give the job pull-requests: write. A fork's pull request has a read-only token whatever the workflow asks; post its annotations from a workflow_run companion.",
    )
  }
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

function reviewComment(annotation, diffLines) {
  if (annotation.placed === null) return null
  const { path, startLine, endLine } = annotation.placed
  const onBase = annotation.side === "base"
  const file = (onBase ? diffLines.get(`base:${path}`) : undefined) ?? diffLines.get(path)
  if (file === undefined) return null
  const lines = onBase ? file.left : file.right
  let line = null
  for (let candidate = startLine; candidate <= endLine; candidate++) {
    if (lines.has(candidate)) {
      line = candidate
      break
    }
  }
  if (line === null) return null
  const key = `${annotation.side}:${annotation.symbol}`
  return {
    key,
    path: file.filename,
    line,
    side: onBase ? "LEFT" : "RIGHT",
    body: commentBody(key, annotation),
  }
}

function commentBody(key, annotation) {
  const head = [
    `<!-- aburi:annotation ${encodeURIComponent(key)} -->`,
    `**${annotation.heading}**: ${code(annotation.title)}: ${annotation.summary}`,
    ...(annotation.details.length === 0
      ? []
      : ["", ...annotation.details.map((detail) => `- ${detail}`)]),
  ].join("\n")
  if (annotation.lines.length === 0) return head
  const fence = "`".repeat(Math.max(3, longestBacktickRun(annotation.lines.join("\n")) + 1))
  const shown = []
  let size = head.length + 2 * fence.length + 16
  for (const [index, line] of annotation.lines.entries()) {
    const tail = `… ${annotation.lines.length - index} more lines: the report has them all`
    if (size + line.length + 1 + tail.length + 1 > COMMENT_MAX_CHARS) {
      shown.push(tail)
      break
    }
    shown.push(line)
    size += line.length + 1
  }
  return `${head}\n\n${fence}diff\n${shown.join("\n")}\n${fence}`
}

function ownAnnotation(row, self) {
  if (typeof row?.id !== "number" || typeof row.body !== "string") return []
  const marked = COMMENT_MARKER.exec(row.body)
  if (marked === null) return []
  if (typeof row.user?.login !== "string") return []
  if (!writtenBy({ login: row.user.login, isBot: row.user.type === "Bot" }, self)) return []
  // An outdated comment has no line in the pull request as it is now.
  const line = Number.isInteger(row.line) ? row.line : null
  return [
    {
      id: row.id,
      key: decodeURIComponent(marked[1]),
      path: row.path,
      side: row.side,
      line,
      body: row.body,
    },
  ]
}

function reviewBody(posted, notOnLines) {
  const placed = `Aburi notes ${counted(posted, "changed Symbol")} at the lines of this pull request that change ${posted === 1 ? "it" : "them"}.`
  const rest =
    notOnLines === 0
      ? ""
      : ` ${counted(notOnLines, "more change")} of the report's ${notOnLines === 1 ? "is" : "are"} not on lines this pull request changes; the report lists ${notOnLines === 1 ? "it" : "them"}.`
  return `${REVIEW_MARKER}\n${placed}${rest}`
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

function truncate(text, max) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function truncateBytes(text, max) {
  if (Buffer.byteLength(text, "utf8") <= max) return text
  let cut = text.slice(0, max - 3)
  while (Buffer.byteLength(`${cut}…`, "utf8") > max) cut = cut.slice(0, -1)
  return `${cut}…`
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
