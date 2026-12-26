import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  annotation,
  type PlacedAnnotation,
  placedAtItsLines,
  unplaced,
} from "./fixtures/annotations"
import {
  inTurn,
  listing,
  type RecordedRequest,
  type Reply,
  withApi,
  writesOf,
} from "./fixtures/github-api"
import { parseOutputs, type RunResult, runScript } from "./fixtures/scripts"

const scratch = useScratchWorkspace("post-annotations")

const COMMIT = "a".repeat(40)
const REPO = "/repos/kage1020/Aburi"

interface Post extends RunResult {
  readonly outputs: Record<string, string>
}

/** Runs the script on `placed`, written where `place-annotations.mjs` writes its file. */
async function postFile(
  base: string,
  placed: unknown,
  env: Readonly<Record<string, string>> = {},
): Promise<Post> {
  await scratch.writeSource("report/github-annotations.json", JSON.stringify(placed))
  await scratch.writeSource("github-output", "")
  const outputPath = join(scratch.root, "github-output")
  const run = await runScript("post-annotations.mjs", {
    env: {
      GITHUB_API_URL: base,
      GITHUB_TOKEN: "secret-token",
      GITHUB_REPOSITORY: "kage1020/Aburi",
      PR_NUMBER: "42",
      HEAD_SHA: COMMIT,
      PLACED_PATH: join(scratch.root, "report", "github-annotations.json"),
      GITHUB_OUTPUT: outputPath,
      ...env,
    },
  })
  return { ...run, outputs: parseOutputs(await readFile(outputPath, "utf8")) }
}

function post(
  base: string,
  mode: "check" | "review",
  annotations: readonly PlacedAnnotation[],
  env: Readonly<Record<string, string>> = {},
): Promise<Post> {
  return postFile(base, { mode, commit: COMMIT, annotations }, env)
}

type Route = Reply | ((request: RecordedRequest) => Reply)

/** Answers each `METHOD /path` from `table`, and anything else with a 404. */
function routes(table: Readonly<Record<string, Route>>): (request: RecordedRequest) => Reply {
  return (request) => {
    const { pathname } = new URL(request.path, "http://localhost")
    const route = table[`${request.method} ${pathname}`]
    if (route === undefined) return { status: 404, json: { message: "Not Found" } }
    return typeof route === "function" ? route(request) : route
  }
}

function bodiesOf(requests: readonly RecordedRequest[], route: string): unknown[] {
  return requests
    .filter((request) => `${request.method} ${request.path}` === route)
    .map((request) => JSON.parse(request.body) as unknown)
}

/** The numbers `text` says, in order: what a test pins of the script's prose. */
function countsIn(text: string | undefined): number[] {
  return [...(text ?? "").matchAll(/\d+/g)].map(([digits]) => Number(digits))
}

/** The counts in the first parentheses of what the script printed. */
function tallyOf(stdout: string): number[] {
  return countsIn(/\(([^)]*)\)/.exec(stdout)?.[1])
}

const INTEGRATION_REFUSAL: Reply = {
  status: 403,
  json: { message: "Resource not accessible by integration" },
}
const SERVER_ERROR: Reply = { status: 500, json: { message: "Server Error" } }
const DELETED: Reply = { status: 204, text: "" }

// ── check run ────────────────────────────────────────────────────────────────

const CHECK_RUN: Reply = {
  status: 201,
  json: { id: 77, html_url: "https://github.example/runs/77" },
}
const RATE_LIMITED: Reply = {
  status: 403,
  headers: { "retry-after": "0" },
  json: { message: "You have exceeded a secondary rate limit." },
}

interface CreatedRun {
  name: string
  head_sha: string
  status: string
  conclusion?: string
  output: {
    title: string
    summary: string
    annotations: { path: string; start_line: number; title: string; message: string }[]
  }
}

const CHARGE = annotation()
const REFUND = annotation({
  section: "logic",
  heading: "Logic changes",
  symbol: "src/refund.ts#refund",
  title: "refund (function)",
  summary: "now calls notify",
  file: "src/refund.ts",
  startLine: 10,
  endLine: 20,
  details: [
    { label: "Callers", text: "1 in 1 file" },
    { label: "Entry points", text: "RefundsController.create" },
  ],
  lines: ["+ call notify"],
})
const GONE = annotation({
  section: "removed",
  heading: "Removed",
  side: "base",
  symbol: "src/gone.ts#gone",
  title: "gone (function)",
  summary: "removed",
  file: "src/gone.ts",
  startLine: 1,
  endLine: 4,
})

/** `count` annotations of `pay.ts`, one to a line from line 1. */
function manyPlaced(count: number): PlacedAnnotation[] {
  return Array.from({ length: count }, (_, i) =>
    placedAtItsLines(annotation({ symbol: `src/pay.ts#f${i}`, startLine: i + 1, endLine: i + 1 })),
  )
}

describe("post-annotations.mjs: a check run", () => {
  it("puts every placed annotation on one completed run at its Symbol's first line, and lists the rest in the summary", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        const run = await post(base, "check", [
          placedAtItsLines(CHARGE),
          placedAtItsLines(REFUND),
          unplaced(GONE),
        ])
        expect(run.status).toBe(0)
        expect(writesOf(requests)).toEqual([`POST ${REPO}/check-runs`])
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as CreatedRun[]
        const { summary, ...output } = created?.output ?? { summary: "" }
        expect({ ...created, output }).toEqual({
          name: "Aburi annotations",
          head_sha: COMMIT,
          status: "completed",
          conclusion: "neutral",
          output: {
            title: "2 changes annotated",
            annotations: [
              {
                path: "src/pay.ts",
                start_line: 3,
                end_line: 3,
                annotation_level: "warning",
                title: "API changes: charge (function)",
                message: "signature changed",
              },
              {
                path: "src/refund.ts",
                start_line: 10,
                end_line: 10,
                annotation_level: "notice",
                title: "Logic changes: refund (function)",
                message: [
                  "now calls notify",
                  "Callers: 1 in 1 file",
                  "Entry points: RefundsController.create",
                  "",
                  "+ call notify",
                ].join("\n"),
              },
            ],
          },
        })
        const [annotated, elsewhere, list] = summary.split("\n\n")
        expect([countsIn(annotated), countsIn(elsewhere)]).toEqual([[2], [1]])
        expect(list).toBe("- **Removed**: `gone (function)`: removed · `src/gone.ts:1` (base)")
        expect(run.outputs).toEqual({ "annotations-id": "77" })
        expect(run.stdout).toContain("https://github.example/runs/77")
      },
    )
  })

  it("names the run after the working directory, whatever the file holds", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        await postFile(
          base,
          { mode: "check", name: "build", commit: COMMIT, annotations: [] },
          { WORKING_DIRECTORY: "packages/web" },
        )
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as CreatedRun[]
        expect(created?.name).toBe("Aburi annotations (packages/web)")
      },
    )
  })

  it("posts nothing when the file was placed at another commit than the one the caller names", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        const run = await post(base, "check", [placedAtItsLines(CHARGE)], {
          HEAD_SHA: "b".repeat(40),
        })
        expect(run.status).toBe(2)
        expect(run.stderr).toContain(`was placed at ${COMMIT}, not at HEAD_SHA ${"b".repeat(40)}`)
        expect(requests).toEqual([])
      },
    )
  })

  it("sends the annotations past each fiftieth in a PATCH, completing the run with the last", async () => {
    await withApi(
      {
        replies: routes({
          [`POST ${REPO}/check-runs`]: CHECK_RUN,
          [`PATCH ${REPO}/check-runs/77`]: { json: { id: 77 } },
        }),
      },
      async (base, requests) => {
        expect((await post(base, "check", manyPlaced(120))).status).toBe(0)
        expect(writesOf(requests)).toEqual([
          `POST ${REPO}/check-runs`,
          `PATCH ${REPO}/check-runs/77`,
          `PATCH ${REPO}/check-runs/77`,
        ])
        const sent = requests
          .filter((request) => request.method !== "GET")
          .map((request) => {
            const body = JSON.parse(request.body) as Partial<CreatedRun> & {
              output: CreatedRun["output"]
            }
            return {
              status: body.status,
              conclusion: body.conclusion,
              title: body.output.title,
              lines: body.output.annotations.map((entry) => entry.start_line),
            }
          })
        const lines = (from: number, to: number) =>
          Array.from({ length: to - from + 1 }, (_, i) => from + i)
        expect(sent).toEqual([
          {
            status: "in_progress",
            conclusion: undefined,
            title: "120 changes annotated",
            lines: lines(1, 50),
          },
          {
            status: undefined,
            conclusion: undefined,
            title: "120 changes annotated",
            lines: lines(51, 100),
          },
          {
            status: "completed",
            conclusion: "neutral",
            title: "120 changes annotated",
            lines: lines(101, 120),
          },
        ])
      },
    )
  })

  it("completes a run it could not add every annotation to, saying how many it holds, and outputs its id", async () => {
    await withApi(
      {
        replies: routes({
          [`POST ${REPO}/check-runs`]: CHECK_RUN,
          [`PATCH ${REPO}/check-runs/77`]: inTurn({ json: { id: 77 } }, SERVER_ERROR, {
            json: { id: 77 },
          }),
        }),
      },
      async (base, requests) => {
        const run = await post(base, "check", manyPlaced(120))
        expect(run.status).toBe(1)
        expect(writesOf(requests)).toEqual([
          `POST ${REPO}/check-runs`,
          ...Array<string>(3).fill(`PATCH ${REPO}/check-runs/77`),
        ])
        const completed = bodiesOf(requests, `PATCH ${REPO}/check-runs/77`).at(-1) as CreatedRun
        expect([completed.status, completed.conclusion]).toEqual(["completed", "neutral"])
        expect(countsIn(completed.output.title)).toEqual([100, 120])
        expect(completed.output.annotations).toBeUndefined()
        expect(run.stderr).toContain("https://github.example/runs/77")
        expect(run.outputs).toEqual({ "annotations-id": "77" })
      },
    )
  })

  it("still outputs the run's id when completing it fails too", async () => {
    await withApi(
      {
        replies: routes({
          [`POST ${REPO}/check-runs`]: CHECK_RUN,
          [`PATCH ${REPO}/check-runs/77`]: inTurn({ json: { id: 77 } }, SERVER_ERROR),
        }),
      },
      async (base) => {
        const run = await post(base, "check", manyPlaced(120))
        expect(run.status).toBe(1)
        expect(run.stderr).toContain("https://github.example/runs/77")
        expect(run.outputs).toEqual({ "annotations-id": "77" })
      },
    )
  })

  it("completes a run with no annotation when none is on the commit's lines", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        expect((await post(base, "check", [unplaced(GONE)])).status).toBe(0)
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as CreatedRun[]
        expect(created?.status).toBe("completed")
        expect(created?.output.title).toBe("No change to annotate")
        expect(created?.output.annotations).toEqual([])
        expect(countsIn(created?.output.summary.split("\n\n")[1])).toEqual([1])
      },
    )
  })

  it("cuts a title past 255 UTF-16 units and a message past 64 KiB, each between two characters", async () => {
    const long = annotation({ title: "😀".repeat(200), summary: "😀".repeat(20_000) })
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        await post(base, "check", [placedAtItsLines(long)])
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as CreatedRun[]
        const [sent] = created?.output.annotations ?? []
        // "API changes: " leaves 241 units, which split the 121st emoji.
        expect(sent?.title).toBe(`API changes: ${"😀".repeat(120)}…`)
        // 65533 bytes split the 16384th four-byte emoji.
        expect(sent?.message).toBe(`${"😀".repeat(16_383)}…`)
      },
    )
  })

  it("lists as many changes as the summary's 65535 characters hold, and counts the rest", async () => {
    const elsewhere = Array.from({ length: 1000 }, (_, i) =>
      unplaced(
        annotation({
          symbol: `src/pay.ts#f${i}`,
          title: `f${i} (function)`,
          summary: "x".repeat(100),
        }),
      ),
    )
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        await post(base, "check", elsewhere)
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as CreatedRun[]
        const summary = created?.output.summary ?? ""
        expect(summary.length).toBeLessThanOrEqual(65_535)
        expect(summary.length).toBeGreaterThan(65_535 - 200)
        const listed = summary.split("\n").filter((line) => line.startsWith("- **"))
        expect(listed[0]).toContain("`f0 (function)`")
        expect(countsIn(summary.split("\n").at(-1))).toEqual([1000 - listed.length])
      },
    )
  })

  it("names the permission and the fork companion when the token may not write check runs", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: INTEGRATION_REFUSAL }) },
      async (base) => {
        const run = await post(base, "check", [placedAtItsLines(CHARGE)])
        expect(run.status).toBe(1)
        expect(run.stderr).toContain("give the job checks: write")
        expect(run.stderr).toContain("workflow_run companion")
      },
    )
  })

  it("names the token as a cause of any other 403", async () => {
    await withApi(
      {
        replies: routes({
          [`POST ${REPO}/check-runs`]: {
            status: 403,
            json: { message: "Must have admin rights to Repository." },
          },
        }),
      },
      async (base) => {
        const run = await post(base, "check", [placedAtItsLines(CHARGE)])
        expect(run.status).toBe(1)
        expect(run.stderr).toContain("a personal access token cannot write one")
      },
    )
  })

  it("waits out a secondary rate limit and sends the write again", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: inTurn(RATE_LIMITED, CHECK_RUN) }) },
      async (base, requests) => {
        expect((await post(base, "check", [placedAtItsLines(CHARGE)])).status).toBe(0)
        expect(writesOf(requests)).toEqual([`POST ${REPO}/check-runs`, `POST ${REPO}/check-runs`])
      },
    )
  })

  it("gives up after three retries of a rate limit, without naming the token as its cause", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: RATE_LIMITED }) },
      async (base, requests) => {
        const run = await post(base, "check", [placedAtItsLines(CHARGE)])
        expect(run.status).toBe(1)
        expect(writesOf(requests)).toEqual(Array<string>(4).fill(`POST ${REPO}/check-runs`))
        expect(run.stderr).toContain("secondary rate limit")
        expect(run.stderr).not.toContain("personal access token")
      },
    )
  })
})

// ── review ───────────────────────────────────────────────────────────────────

/** A head file whose one hunk shows lines 5 to 8; base line 6 is deleted. */
const PAY_FILE = {
  filename: "src/pay.ts",
  patch: "@@ -5,3 +5,4 @@\n context\n-old\n+new\n+newer\n context",
}
const GONE_FILE = { filename: "src/gone.ts", patch: "@@ -1,4 +0,0 @@\n-a\n-b\n-c\n-d" }
const RENAMED_FILE = {
  filename: "src/new-name.ts",
  previous_filename: "src/old-name.ts",
  patch: "@@ -2,2 +2,2 @@\n-x\n+y\n z",
}
const FILES = [PAY_FILE, GONE_FILE, RENAMED_FILE]

const SPANS_HUNK = annotation({ startLine: 2, endLine: 6 })
const RENAMED_AWAY = annotation({
  section: "removed",
  heading: "Removed",
  side: "base",
  symbol: "src/old-name.ts#x",
  title: "x (const)",
  summary: "removed",
  file: "src/old-name.ts",
  startLine: 2,
  endLine: 2,
})
const UNTOUCHED = annotation({ symbol: "src/other.ts#y", file: "src/other.ts" })
const OUTSIDE_HUNK = annotation({ symbol: "src/pay.ts#early", startLine: 1, endLine: 3 })

const REVIEW: Reply = { json: { id: 900, html_url: "https://github.example/reviews/900" } }

interface ReviewComment {
  id: number
  body: string
  path: string
  side: "LEFT" | "RIGHT"
  line: number | null
  user: { login: string; type: string }
  in_reply_to_id?: number
}

interface PostedReview {
  commit_id: string
  event: string
  body: string
  comments: { path: string; line: number; side: string; body: string }[]
}

function reviewComment(
  id: number,
  body: string,
  at: Partial<Omit<ReviewComment, "id" | "body">> = {},
): ReviewComment {
  return {
    id,
    body,
    path: "src/pay.ts",
    side: "RIGHT",
    line: 5,
    user: { login: "github-actions[bot]", type: "Bot" },
    ...at,
  }
}

/** The pull request at `COMMIT` with `FILES`, holding `comments`; `overrides` answer instead. */
function reviewApi(
  comments: readonly ReviewComment[] = [],
  overrides: Readonly<Record<string, Route>> = {},
): (request: RecordedRequest) => Reply {
  return routes({
    [`GET ${REPO}/pulls/42`]: { json: { head: { sha: COMMIT } } },
    [`GET ${REPO}/pulls/42/files`]: { json: FILES },
    [`GET ${REPO}/pulls/42/comments`]: { json: comments },
    [`POST ${REPO}/pulls/42/reviews`]: REVIEW,
    ...overrides,
  })
}

function postedReview(requests: readonly RecordedRequest[]): PostedReview | undefined {
  return bodiesOf(requests, `POST ${REPO}/pulls/42/reviews`)[0] as PostedReview | undefined
}

const markerOf = (key: string, scope = "."): string =>
  `<!-- aburi:annotation ${scope} ${encodeURIComponent(key)} -->`

const chargeComment = (scope = "."): string =>
  `${markerOf("head:src/pay.ts#charge", scope)}\n**API changes**: \`charge (function)\`: signature changed`

/** A comment of the action's for a Symbol no change asks about any more. */
const STALE = reviewComment(3, `${markerOf("head:src/pay.ts#fixed")}\nno longer changed`)

describe("post-annotations.mjs: a review", () => {
  it("comments each Symbol at its first line the pull request's diff shows, on the side it is on", async () => {
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      const run = await post(base, "review", [
        placedAtItsLines(SPANS_HUNK),
        placedAtItsLines(GONE),
        placedAtItsLines(RENAMED_AWAY),
        placedAtItsLines(UNTOUCHED),
        placedAtItsLines(OUTSIDE_HUNK),
        unplaced(REFUND),
      ])
      expect(run.status).toBe(0)
      expect(writesOf(requests)).toEqual([`POST ${REPO}/pulls/42/reviews`])
      const { body, ...review } = postedReview(requests) ?? { body: "" }
      expect(review).toEqual({
        commit_id: COMMIT,
        event: "COMMENT",
        comments: [
          { path: "src/pay.ts", line: 5, side: "RIGHT", body: chargeComment() },
          {
            path: "src/gone.ts",
            line: 1,
            side: "LEFT",
            body: `${markerOf("base:src/gone.ts#gone")}\n**Removed**: \`gone (function)\`: removed`,
          },
          {
            path: "src/new-name.ts",
            line: 2,
            side: "LEFT",
            body: `${markerOf("base:src/old-name.ts#x")}\n**Removed**: \`x (const)\`: removed`,
          },
        ],
      })
      const [marker, said] = body.split("\n")
      expect(marker).toBe("<!-- aburi:annotations -->")
      // Posted, left to the report, on no line of the diff, in a file the commit holds otherwise.
      expect(countsIn(said)).toEqual([3, 3, 2, 1])
      expect(run.outputs).toEqual({ "annotations-id": "900" })
      // New, kept, removed, left to the report.
      expect(tallyOf(run.stdout)).toEqual([3, 0, 0, 3])
      expect(run.stdout).toContain("https://github.example/reviews/900")
    })
  })

  it("lists the details by label, each as code, and fences the report's lines, both in more backticks than they hold", async () => {
    const fenced = annotation({
      details: [
        { label: "Callers", text: "none resolved" },
        { label: "Entry points", text: "@Cron Jobs.sweep, GET /files/*, GET /`raw`" },
      ],
      lines: ["- return `a`", "+ return ```b```"],
    })
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      await post(base, "review", [placedAtItsLines(fenced)])
      expect(postedReview(requests)?.comments[0]?.body).toBe(
        [
          chargeComment(),
          "",
          "- **Callers**: `none resolved`",
          "- **Entry points**: `` @Cron Jobs.sweep, GET /files/*, GET /`raw` ``",
          "",
          "````diff",
          "- return `a`",
          "+ return ```b```",
          "````",
        ].join("\n"),
      )
    })
  })

  it("fits a comment to GitHub's 65536 bytes, counting the report's lines in bytes, and counts the lines it leaves out", async () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `+ ${"漢".repeat(20)} ${i}`)
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      await post(base, "review", [placedAtItsLines(annotation({ lines }))])
      const body = postedReview(requests)?.comments[0]?.body ?? ""
      expect(Buffer.byteLength(body, "utf8")).toBeLessThanOrEqual(65_536)
      expect(Buffer.byteLength(body, "utf8")).toBeGreaterThan(65_536 - 200)
      const rows = body.split("\n")
      const shown = rows.filter((row) => row.startsWith("+ "))
      expect(shown).toEqual(lines.slice(0, shown.length))
      expect(rows.at(-1)).toBe("```")
      expect(countsIn(rows.at(-2))).toEqual([lines.length - shown.length])
    })
  })

  it("finds the line in a vast span without walking it", async () => {
    const vast: PlacedAnnotation = {
      ...CHARGE,
      placed: { path: "src/pay.ts", startLine: 1, endLine: 1e12 },
    }
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      expect((await post(base, "review", [vast])).status).toBe(0)
      expect(postedReview(requests)?.comments.map(({ line }) => line)).toEqual([5])
    })
  })

  it("counts lines through both hunks of a patch, past deletions, additions and a missing newline", async () => {
    const hunks = {
      filename: "src/hunks.ts",
      patch: [
        "@@ -3,4 +3,5 @@",
        " c",
        "-d",
        "+D",
        "+E",
        " f",
        " g",
        "@@ -20,6 +21,6 @@ export function tail() {",
        " a",
        "-b",
        "-c",
        "+B",
        " d",
        "+e",
        " f",
        "-g",
        "\\ No newline at end of file",
        "+g;",
        "\\ No newline at end of file",
      ].join("\n"),
    }
    const binary = { filename: "assets/logo.png" }
    const at = (side: "base" | "head", startLine: number, endLine: number, file = hunks.filename) =>
      placedAtItsLines(
        annotation({
          ...(side === "base" ? { section: "removed", heading: "Removed" } : {}),
          side,
          symbol: `${file}#${side}${startLine}`,
          file,
          startLine,
          endLine,
        }),
      )
    await withApi(
      { replies: reviewApi([], { [`GET ${REPO}/pulls/42/files`]: { json: [binary, hunks] } }) },
      async (base, requests) => {
        const run = await post(base, "review", [
          at("head", 5, 5),
          at("head", 6, 6),
          at("base", 4, 10),
          at("head", 8, 20),
          at("head", 22, 22),
          at("base", 22, 23),
          at("base", 25, 25),
          at("head", 26, 40),
          at("head", 27, 40),
          at("head", 1, 9, binary.filename),
        ])
        expect(run.status).toBe(0)
        expect(postedReview(requests)?.comments.map(({ side, line }) => [side, line])).toEqual([
          ["RIGHT", 5],
          ["RIGHT", 6],
          ["LEFT", 4],
          ["RIGHT", 22],
          ["LEFT", 22],
          ["LEFT", 25],
          ["RIGHT", 26],
        ])
      },
    )
  })

  it("keeps its comment where it stands, rewrites one that says something else, and removes one no change asks for", async () => {
    const comments = [
      reviewComment(1, chargeComment()),
      reviewComment(2, `${markerOf("base:src/gone.ts#gone")}\nold words`, {
        path: "src/gone.ts",
        side: "LEFT",
        line: 1,
      }),
      STALE,
      reviewComment(4, `${markerOf("head:src/pay.ts#discussed")}\nno longer changed`),
      reviewComment(5, "a reply", { in_reply_to_id: 4 }),
      reviewComment(6, `${markerOf("head:src/pay.ts#someone")}\ncopied`, {
        user: { login: "someone", type: "User" },
      }),
    ]
    await withApi(
      {
        replies: reviewApi(comments, {
          [`PATCH ${REPO}/pulls/comments/2`]: { json: { id: 2 } },
          [`DELETE ${REPO}/pulls/comments/3`]: DELETED,
        }),
      },
      async (base, requests) => {
        const run = await post(base, "review", [
          placedAtItsLines(CHARGE),
          placedAtItsLines(GONE),
          placedAtItsLines(RENAMED_AWAY),
        ])
        expect(run.status).toBe(0)
        expect(writesOf(requests)).toEqual([
          `PATCH ${REPO}/pulls/comments/2`,
          `POST ${REPO}/pulls/42/reviews`,
          `DELETE ${REPO}/pulls/comments/3`,
        ])
        expect(bodiesOf(requests, `PATCH ${REPO}/pulls/comments/2`)).toEqual([
          {
            body: `${markerOf("base:src/gone.ts#gone")}\n**Removed**: \`gone (function)\`: removed`,
          },
        ])
        expect(postedReview(requests)?.comments.map(({ path }) => path)).toEqual([
          "src/new-name.ts",
        ])
        expect(tallyOf(run.stdout)).toEqual([1, 2, 1, 0])
      },
    )
  })

  it("posts no review when every comment already stands, and counts what it left to the report", async () => {
    await withApi(
      { replies: reviewApi([reviewComment(1, chargeComment())]) },
      async (base, requests) => {
        const run = await post(base, "review", [placedAtItsLines(CHARGE), unplaced(REFUND)])
        expect(writesOf(requests)).toEqual([])
        expect(run.outputs).toEqual({ "annotations-id": "" })
        expect(tallyOf(run.stdout)).toEqual([0, 1, 0, 1])
      },
    )
  })

  it("replaces its comment once the line it was on is outdated", async () => {
    await withApi(
      {
        replies: reviewApi([reviewComment(1, chargeComment(), { line: null })], {
          [`DELETE ${REPO}/pulls/comments/1`]: DELETED,
        }),
      },
      async (base, requests) => {
        await post(base, "review", [placedAtItsLines(CHARGE)])
        expect(writesOf(requests)).toEqual([
          `POST ${REPO}/pulls/42/reviews`,
          `DELETE ${REPO}/pulls/comments/1`,
        ])
      },
    )
  })

  it("posts afresh a comment deleted since it was listed, and counts one deleted before it could be as removed", async () => {
    const comments = [
      reviewComment(1, chargeComment()),
      reviewComment(2, `${markerOf("base:src/gone.ts#gone")}\nold words`, {
        path: "src/gone.ts",
        side: "LEFT",
        line: 1,
      }),
      STALE,
    ]
    await withApi({ replies: reviewApi(comments) }, async (base, requests) => {
      const run = await post(base, "review", [placedAtItsLines(CHARGE), placedAtItsLines(GONE)])
      expect(run.status).toBe(0)
      expect(writesOf(requests)).toEqual([
        `PATCH ${REPO}/pulls/comments/2`,
        `POST ${REPO}/pulls/42/reviews`,
        `DELETE ${REPO}/pulls/comments/3`,
      ])
      expect(
        postedReview(requests)?.comments.map(({ path, side, line }) => [path, side, line]),
      ).toEqual([["src/gone.ts", "LEFT", 1]])
      expect(tallyOf(run.stdout)).toEqual([1, 1, 1, 0])
    })
  })

  it("removes none of its comments when the review is refused", async () => {
    await withApi(
      {
        replies: reviewApi([STALE], {
          [`POST ${REPO}/pulls/42/reviews`]: {
            status: 422,
            json: { message: "Unprocessable Entity" },
          },
        }),
      },
      async (base, requests) => {
        const run = await post(base, "review", [placedAtItsLines(CHARGE)])
        expect(run.status).toBe(1)
        expect(writesOf(requests)).toEqual([`POST ${REPO}/pulls/42/reviews`])
        expect(run.outputs).toEqual({})
      },
    )
  })

  it("names the review it posted, and outputs its id, when a superseded comment cannot be removed", async () => {
    await withApi(
      { replies: reviewApi([STALE], { [`DELETE ${REPO}/pulls/comments/3`]: SERVER_ERROR }) },
      async (base) => {
        const run = await post(base, "review", [placedAtItsLines(CHARGE)])
        expect(run.status).toBe(1)
        expect(run.stderr).toContain("https://github.example/reviews/900")
        expect(run.outputs).toEqual({ "annotations-id": "900" })
      },
    )
  })

  it("posts and removes nothing, with a notice, once the pull request's head has moved on", async () => {
    const newer = "c".repeat(40)
    await withApi(
      {
        replies: reviewApi([STALE], {
          [`GET ${REPO}/pulls/42`]: { json: { head: { sha: newer } } },
        }),
      },
      async (base, requests) => {
        const run = await post(base, "review", [placedAtItsLines(CHARGE)])
        expect(run.status).toBe(0)
        expect(writesOf(requests)).toEqual([])
        expect(run.stderr).toMatch(new RegExp(`^::notice::.*${newer}`, "m"))
        expect(run.outputs).toEqual({ "annotations-id": "" })
      },
    )
  })

  it("keeps to its own working directory's comments, under a marker that names it", async () => {
    const web = encodeURIComponent("packages/web")
    const comments = [
      reviewComment(1, chargeComment()),
      reviewComment(2, `${markerOf("head:src/pay.ts#fixed")}\nno longer changed`),
      reviewComment(3, `${markerOf("head:src/pay.ts#fixed", web)}\nno longer changed`),
    ]
    await withApi(
      { replies: reviewApi(comments, { [`DELETE ${REPO}/pulls/comments/3`]: DELETED }) },
      async (base, requests) => {
        const run = await post(base, "review", [placedAtItsLines(CHARGE)], {
          WORKING_DIRECTORY: "packages/web",
        })
        expect(run.status).toBe(0)
        expect(writesOf(requests)).toEqual([
          `POST ${REPO}/pulls/42/reviews`,
          `DELETE ${REPO}/pulls/comments/3`,
        ])
        expect(postedReview(requests)?.comments.map(({ body }) => body)).toEqual([
          chargeComment(web),
        ])
      },
    )
  })

  it("finds its comments past the first page of the listing", async () => {
    const people = Array.from({ length: 100 }, (_, i) =>
      reviewComment(1000 + i, "a person's comment", { user: { login: "someone", type: "User" } }),
    )
    await withApi(
      {
        replies: reviewApi([], {
          [`GET ${REPO}/pulls/42/comments`]: listing([people, [STALE]]),
          [`DELETE ${REPO}/pulls/comments/3`]: DELETED,
        }),
      },
      async (base, requests) => {
        await post(base, "review", [placedAtItsLines(CHARGE)])
        expect(writesOf(requests)).toEqual([
          `POST ${REPO}/pulls/42/reviews`,
          `DELETE ${REPO}/pulls/comments/3`,
        ])
      },
    )
  })

  it("matches its own comments by the personal token's login", async () => {
    const stale = `${markerOf("head:src/pay.ts#fixed")}\nno longer changed`
    const comments = [
      reviewComment(1, stale, { user: { login: "kage1020", type: "User" } }),
      reviewComment(2, stale),
    ]
    await withApi(
      {
        user: { json: { login: "kage1020" } },
        replies: reviewApi(comments, { [`DELETE ${REPO}/pulls/comments/1`]: DELETED }),
      },
      async (base, requests) => {
        await post(base, "review", [placedAtItsLines(CHARGE)])
        expect(writesOf(requests)).toEqual([
          `POST ${REPO}/pulls/42/reviews`,
          `DELETE ${REPO}/pulls/comments/1`,
        ])
      },
    )
  })

  it("names the permission and the fork companion when the token may not review", async () => {
    await withApi(
      { replies: reviewApi([], { [`POST ${REPO}/pulls/42/reviews`]: INTEGRATION_REFUSAL }) },
      async (base) => {
        const run = await post(base, "review", [placedAtItsLines(CHARGE)])
        expect(run.status).toBe(1)
        expect(run.stderr).toContain("give the job pull-requests: write")
        expect(run.stderr).toContain("workflow_run companion")
      },
    )
  })

  it("posts nothing, with a notice, when the run has no pull request to review", async () => {
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      const run = await post(base, "review", [placedAtItsLines(CHARGE)], {
        PR_NUMBER: "",
        GITHUB_EVENT_NAME: "push",
      })
      expect(run.status).toBe(0)
      expect(requests).toEqual([])
      expect(run.stderr).toContain("::notice::No pull request to review: this push event")
      expect(run.outputs).toEqual({ "annotations-id": "" })
    })
  })
})

describe("post-annotations.mjs: inputs", () => {
  it.each([
    ["no token", { GITHUB_TOKEN: "" }, "GITHUB_TOKEN is empty"],
    ["no placed path", { PLACED_PATH: "" }, "PLACED_PATH is empty"],
    [
      "a pull request that is not a number",
      { PR_NUMBER: "x" },
      'PR_NUMBER must be a positive integer, or empty (got "x")',
    ],
    ["no head commit", { HEAD_SHA: "" }, "HEAD_SHA is empty"],
    ["a short head commit", { HEAD_SHA: "abc" }, 'HEAD_SHA must be a full commit SHA (got "abc")'],
    [
      "a working directory of two lines",
      { WORKING_DIRECTORY: "web\nx" },
      "WORKING_DIRECTORY must be one line.",
    ],
  ])("refuses %s with exit 2", async (_case, env, said) => {
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      const run = await post(base, "check", [placedAtItsLines(CHARGE)], env)
      expect(run.status).toBe(2)
      expect(run.stderr).toContain(`::error::${said}`)
      expect(requests).toEqual([])
    })
  })

  /** A review file whose second entry is `entry`. */
  const placedWith = (entry: unknown) => ({
    mode: "review",
    commit: COMMIT,
    annotations: [placedAtItsLines(CHARGE), entry],
  })

  it.each([
    [
      "in neither mode",
      { mode: "comment", commit: COMMIT, annotations: [] },
      'its mode is "comment", not check or review',
    ],
    [
      "naming no full commit",
      { mode: "check", commit: "abc", annotations: [] },
      "it names no full commit SHA",
    ],
    ["holding no annotations", { mode: "check", commit: COMMIT }, "it holds no annotations array"],
    ["with an entry that is no object", placedWith(null), "its annotation 1 is no object"],
    [
      "with an entry that has no summary",
      placedWith(placedAtItsLines(annotation({ summary: "" }))),
      "its annotation 1 has no summary",
    ],
    [
      "with an entry on neither side",
      placedWith({ ...placedAtItsLines(CHARGE), side: "left" }),
      'its annotation 1 is on side "left"',
    ],
    [
      "with an entry whose lines end before they start",
      placedWith(placedAtItsLines(annotation({ startLine: 5, endLine: 3 }))),
      "its annotation 1 has no lines",
    ],
    [
      "with an entry placed from line 0",
      placedWith({ ...CHARGE, placed: { path: "src/pay.ts", startLine: 0, endLine: 3 } }),
      "its annotation 1 is placed neither",
    ],
    [
      "with an entry placed past the safe integers",
      placedWith({ ...CHARGE, placed: { path: "src/pay.ts", startLine: 1, endLine: 2 ** 53 } }),
      "its annotation 1 is placed neither",
    ],
    [
      "with an entry that says nothing of its place",
      placedWith(CHARGE),
      "its annotation 1 is placed neither",
    ],
    [
      "with details written as text",
      placedWith({ ...placedAtItsLines(CHARGE), details: ["Callers: 1 in 1 file"] }),
      "its annotation 1 has details that are not label and text pairs",
    ],
    [
      "with lines that are not text",
      placedWith({ ...placedAtItsLines(CHARGE), lines: [1] }),
      "its annotation 1 has lines that are not strings",
    ],
  ])("refuses a placed file %s with exit 2, posting nothing", async (_case, placed, said) => {
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      const run = await postFile(base, placed)
      expect(run.status).toBe(2)
      expect(run.stderr).toContain(said)
      expect(requests).toEqual([])
    })
  })
})
