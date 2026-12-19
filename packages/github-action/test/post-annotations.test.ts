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
import { type RecordedRequest, type Reply, withApi, writesOf } from "./fixtures/github-api"
import { parseOutputs, type RunResult, runScript } from "./fixtures/scripts"

const scratch = useScratchWorkspace("post-annotations")

const COMMIT = "a".repeat(40)
const REPO = "/repos/kage1020/Aburi"

interface Post extends RunResult {
  readonly outputs: Record<string, string>
}

async function post(
  base: string,
  mode: "check" | "review",
  annotations: readonly PlacedAnnotation[],
  env: Readonly<Record<string, string>> = {},
): Promise<Post> {
  await scratch.writeSource(
    "report/github-annotations.json",
    JSON.stringify({ mode, commit: COMMIT, annotations }),
  )
  await scratch.writeSource("github-output", "")
  const outputPath = join(scratch.root, "github-output")
  const run = await runScript("post-annotations.mjs", {
    env: {
      GITHUB_API_URL: base,
      GITHUB_TOKEN: "secret-token",
      GITHUB_REPOSITORY: "kage1020/Aburi",
      PR_NUMBER: "42",
      PLACED_PATH: join(scratch.root, "report", "github-annotations.json"),
      GITHUB_OUTPUT: outputPath,
      ...env,
    },
  })
  return { ...run, outputs: parseOutputs(await readFile(outputPath, "utf8")) }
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

const INTEGRATION_REFUSAL: Reply = {
  status: 403,
  json: { message: "Resource not accessible by integration" },
}

// ── check run ────────────────────────────────────────────────────────────────

const CHECK_RUN: Reply = {
  status: 201,
  json: { id: 77, html_url: "https://github.example/runs/77" },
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
  details: ["Callers: 1 in 1 file", "Entry points: RefundsController.create"],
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
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`)
        expect(created).toEqual({
          name: "Aburi annotations",
          head_sha: COMMIT,
          status: "completed",
          conclusion: "neutral",
          output: {
            title: "2 changes annotated",
            summary: [
              "Aburi annotated 2 changes of the report's at the lines of the Symbols they are about.",
              "",
              "1 more change is not on this commit's lines: a removed Symbol is only in the base, and a file this commit holds otherwise than the report read it may have the Symbol elsewhere.",
              "",
              "- **Removed**: `gone (function)`: removed · `src/gone.ts:1` (base)",
            ].join("\n"),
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
        expect(run.outputs).toEqual({ "annotations-id": "77" })
        expect(run.stdout).toBe(
          "Check run 77 carries 2 annotations: https://github.example/runs/77.\n",
        )
      },
    )
  })

  it("names the run as the caller says, whatever the file holds", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        await scratch.writeSource(
          "report/crafted.json",
          JSON.stringify({ mode: "check", name: "build", commit: COMMIT, annotations: [] }),
        )
        await post(base, "check", [], {
          PLACED_PATH: join(scratch.root, "report", "crafted.json"),
          CHECK_NAME: "Aburi annotations (web)",
        })
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as { name: string }[]
        expect(created?.name).toBe("Aburi annotations (web)")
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
    const many = Array.from({ length: 120 }, (_, i) =>
      placedAtItsLines(
        annotation({ symbol: `src/pay.ts#f${i}`, startLine: i + 1, endLine: i + 1 }),
      ),
    )
    await withApi(
      {
        replies: routes({
          [`POST ${REPO}/check-runs`]: CHECK_RUN,
          [`PATCH ${REPO}/check-runs/77`]: { json: { id: 77 } },
        }),
      },
      async (base, requests) => {
        expect((await post(base, "check", many)).status).toBe(0)
        expect(writesOf(requests)).toEqual([
          `POST ${REPO}/check-runs`,
          `PATCH ${REPO}/check-runs/77`,
          `PATCH ${REPO}/check-runs/77`,
        ])
        const sent = requests
          .filter((request) => request.method !== "GET")
          .map((request) => {
            const body = JSON.parse(request.body) as {
              status?: string
              conclusion?: string
              output: { title: string; annotations: { start_line: number }[] }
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

  it("completes a run with no annotation when none is on the commit's lines", async () => {
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        expect((await post(base, "check", [unplaced(GONE)])).status).toBe(0)
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as {
          status: string
          output: { title: string; summary: string; annotations: unknown[] }
        }[]
        expect(created?.status).toBe("completed")
        expect(created?.output.title).toBe("No change to annotate")
        expect(created?.output.annotations).toEqual([])
        expect(created?.output.summary).toMatch(
          /^Aburi found no change of the report's to annotate on this commit's lines\./,
        )
      },
    )
  })

  it("cuts a title past 255 characters and a message past 64 KiB", async () => {
    const long = annotation({ title: "x".repeat(300), summary: "é".repeat(40_000) })
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: CHECK_RUN }) },
      async (base, requests) => {
        await post(base, "check", [placedAtItsLines(long)])
        const [created] = bodiesOf(requests, `POST ${REPO}/check-runs`) as {
          output: { annotations: { title: string; message: string }[] }
        }[]
        const [sent] = created?.output.annotations ?? []
        expect(sent?.title).toHaveLength(255)
        expect(sent?.title.endsWith("…")).toBe(true)
        expect(Buffer.byteLength(sent?.message ?? "", "utf8")).toBeLessThanOrEqual(64 * 1024)
        expect(sent?.message.endsWith("…")).toBe(true)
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

  it("waits out a secondary rate limit and sends the write again", async () => {
    let refused = false
    const limited = (): Reply => {
      if (refused) return CHECK_RUN
      refused = true
      return {
        status: 403,
        headers: { "retry-after": "0" },
        json: { message: "You have exceeded a secondary rate limit." },
      }
    }
    await withApi(
      { replies: routes({ [`POST ${REPO}/check-runs`]: limited }) },
      async (base, requests) => {
        expect((await post(base, "check", [placedAtItsLines(CHARGE)])).status).toBe(0)
        expect(writesOf(requests)).toEqual([`POST ${REPO}/check-runs`, `POST ${REPO}/check-runs`])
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

function reviewApi(
  comments: readonly ReviewComment[] = [],
  writes: Readonly<Record<string, Route>> = {},
): (request: RecordedRequest) => Reply {
  return routes({
    [`GET ${REPO}/pulls/42/files`]: { json: FILES },
    [`GET ${REPO}/pulls/42/comments`]: { json: comments },
    [`POST ${REPO}/pulls/42/reviews`]: REVIEW,
    ...writes,
  })
}

const markerOf = (key: string): string => `<!-- aburi:annotation ${encodeURIComponent(key)} -->`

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
      const [review] = bodiesOf(requests, `POST ${REPO}/pulls/42/reviews`) as {
        comments: unknown[]
      }[]
      expect(review).toEqual({
        commit_id: COMMIT,
        event: "COMMENT",
        body: "<!-- aburi:annotations -->\nAburi notes 3 changed Symbols at the lines of this pull request that change them. 3 more changes of the report's are not on lines this pull request changes; the report lists them.",
        comments: [
          {
            path: "src/pay.ts",
            line: 5,
            side: "RIGHT",
            body: `${markerOf("head:src/pay.ts#charge")}\n**API changes**: \`charge (function)\`: signature changed`,
          },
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
      expect(run.outputs).toEqual({ "annotations-id": "900" })
      expect(run.stdout).toBe(
        "Review 900 posted (3 new comments, 0 kept, 0 removed): https://github.example/reviews/900.\n",
      )
    })
  })

  it("lists the details and fences the report's lines with more backticks than they hold", async () => {
    const fenced = annotation({
      details: ["Callers: none resolved"],
      lines: ["- return `a`", "+ return ```b```"],
    })
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      await post(base, "review", [placedAtItsLines(fenced)])
      const [review] = bodiesOf(requests, `POST ${REPO}/pulls/42/reviews`) as {
        comments: { body: string }[]
      }[]
      expect(review?.comments[0]?.body).toBe(
        [
          markerOf("head:src/pay.ts#charge"),
          "**API changes**: `charge (function)`: signature changed",
          "",
          "- Callers: none resolved",
          "",
          "````diff",
          "- return `a`",
          "+ return ```b```",
          "````",
        ].join("\n"),
      )
    })
  })

  it("keeps its comment where it stands, rewrites one that says something else, and removes one no change asks for", async () => {
    const charge = `${markerOf("head:src/pay.ts#charge")}\n**API changes**: \`charge (function)\`: signature changed`
    const comments = [
      reviewComment(1, charge),
      reviewComment(2, `${markerOf("base:src/gone.ts#gone")}\nold words`, {
        path: "src/gone.ts",
        side: "LEFT",
        line: 1,
      }),
      reviewComment(3, `${markerOf("head:src/pay.ts#fixed")}\nno longer changed`),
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
          [`DELETE ${REPO}/pulls/comments/3`]: { status: 204, text: "" },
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
        const [review] = bodiesOf(requests, `POST ${REPO}/pulls/42/reviews`) as {
          comments: { path: string }[]
        }[]
        expect(review?.comments.map((entry) => entry.path)).toEqual(["src/new-name.ts"])
        expect(run.stdout).toContain("(1 new comment, 2 kept, 1 removed)")
      },
    )
  })

  it("posts no review when every comment already stands", async () => {
    const charge = `${markerOf("head:src/pay.ts#charge")}\n**API changes**: \`charge (function)\`: signature changed`
    await withApi({ replies: reviewApi([reviewComment(1, charge)]) }, async (base, requests) => {
      const run = await post(base, "review", [placedAtItsLines(CHARGE)])
      expect(writesOf(requests)).toEqual([])
      expect(run.outputs).toEqual({ "annotations-id": "" })
      expect(run.stdout).toBe("No review posted (0 new comments, 1 kept, 0 removed).\n")
    })
  })

  it("replaces its comment once the line it was on is outdated", async () => {
    const charge = `${markerOf("head:src/pay.ts#charge")}\n**API changes**: \`charge (function)\`: signature changed`
    await withApi(
      {
        replies: reviewApi([reviewComment(1, charge, { line: null })], {
          [`DELETE ${REPO}/pulls/comments/1`]: { status: 204, text: "" },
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

  it("matches its own comments by the personal token's login", async () => {
    const stale = `${markerOf("head:src/pay.ts#fixed")}\nno longer changed`
    const comments = [
      reviewComment(1, stale, { user: { login: "kage1020", type: "User" } }),
      reviewComment(2, stale),
    ]
    await withApi(
      {
        user: { json: { login: "kage1020" } },
        replies: reviewApi(comments, {
          [`DELETE ${REPO}/pulls/comments/1`]: { status: 204, text: "" },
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
    [
      "a short head commit",
      { HEAD_SHA: "abc" },
      'HEAD_SHA must be a full commit SHA, or empty (got "abc")',
    ],
    ["a check name of two lines", { CHECK_NAME: "Aburi\nx" }, "CHECK_NAME must be one line."],
  ])("refuses %s with exit 2", async (_case, env, said) => {
    await withApi({ replies: reviewApi() }, async (base, requests) => {
      const run = await post(base, "check", [placedAtItsLines(CHARGE)], env)
      expect(run.status).toBe(2)
      expect(run.stderr).toContain(`::error::${said}`)
      expect(requests).toEqual([])
    })
  })

  it("refuses a placed file in neither mode", async () => {
    await withApi({ replies: reviewApi() }, async (base) => {
      await scratch.writeSource("report/other.json", JSON.stringify({ mode: "comment" }))
      const run = await post(base, "check", [], {
        PLACED_PATH: join(scratch.root, "report", "other.json"),
      })
      expect(run.status).toBe(2)
      expect(run.stderr).toContain('its mode is "comment", not check or review')
    })
  })
})
