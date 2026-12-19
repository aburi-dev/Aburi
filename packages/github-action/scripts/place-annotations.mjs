import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fail, INPUT_ERROR, RUNTIME_ERROR, reasonOf, setOutputs } from "./github-api.mjs"

const PLACED_FILENAME = "github-annotations.json"
const MODES = ["check", "review"]
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** Runs git in the checkout; a failure to start or a non-zero exit throws with git's own words. */
function git(args, input) {
  const run = spawnSync("git", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 })
  if (run.error !== undefined) throw run.error
  if (run.status !== 0) {
    const said = (run.stderr ?? "").trim().split("\n")[0] || `exit ${String(run.status)}`
    throw new Error(`git ${args[0]}: ${said}`)
  }
  return run.stdout
}

function hasCommit(sha) {
  return spawnSync("git", ["cat-file", "-e", `${sha}^{commit}`], { stdio: "ignore" }).status === 0
}

/** The blob id each `<commit>:<path>` names, or null where the commit holds no file there. */
function blobsOf(names) {
  if (names.length === 0) return new Map()
  const answer = git(
    ["cat-file", "--batch-check=%(objectname) %(objecttype)"],
    `${names.join("\n")}\n`,
  )
  const blobs = new Map()
  answer
    .trimEnd()
    .split("\n")
    .forEach((line, index) => {
      const [id, type] = line.split(" ")
      blobs.set(names[index], type === "blob" ? id : null)
    })
  return blobs
}

function readInputs(env) {
  const annotationsPath = env.ANNOTATIONS_PATH ?? ""
  const mode = env.MODE ?? ""
  const target = env.TARGET_SHA ?? ""
  if (annotationsPath === "") {
    return { error: "ANNOTATIONS_PATH is empty: there are no annotations to place." }
  }
  if (!MODES.includes(mode)) return { error: `MODE must be check or review (got "${mode}").` }
  if (target !== "" && !COMMIT.test(target)) {
    return { error: `TARGET_SHA must be a full commit SHA, or empty (got "${target}").` }
  }
  return { annotationsPath, mode, target }
}

function readAnnotations(path) {
  const document = JSON.parse(readFileSync(path, "utf8"))
  if (!Array.isArray(document?.annotations)) throw new Error("it holds no annotations array")
  return document
}

function main() {
  const inputs = readInputs(process.env)
  if (inputs.error) {
    fail(INPUT_ERROR, inputs.error)
    return
  }
  let document
  try {
    document = readAnnotations(inputs.annotationsPath)
  } catch (error) {
    fail(INPUT_ERROR, `${inputs.annotationsPath} could not be read (${reasonOf(error)}).`)
    return
  }
  const base = document.base?.commit
  const head = document.head?.commit
  if (typeof base !== "string" || typeof head !== "string") {
    fail(
      INPUT_ERROR,
      `${inputs.annotationsPath} names no commit for its sides: the diff compared IR files, whose lines no commit holds, so none can be placed on a pull request's.`,
    )
    return
  }
  // The pull request's head when the event names one: the check or the review goes on it, and a
  // merge commit's lines can sit elsewhere in a file both branches changed.
  const commit = inputs.target === "" ? head : inputs.target
  const missing = [...new Set([base, head, commit])].filter((sha) => !hasCommit(sha))
  if (missing.length > 0) {
    fail(
      INPUT_ERROR,
      `${missing.join(" and ")} ${missing.length === 1 ? "is" : "are"} not in this clone, so the annotations cannot be checked against the lines there. Check out with fetch-depth: 0, as aburi diff needs.`,
    )
    return
  }

  let placed
  try {
    placed = place(document.annotations, { mode: inputs.mode, base, head, commit })
  } catch (error) {
    fail(RUNTIME_ERROR, `The annotations could not be placed: ${reasonOf(error)}`)
    return
  }
  const path = resolve(dirname(inputs.annotationsPath), PLACED_FILENAME)
  const result = { mode: inputs.mode, commit, annotations: placed }
  try {
    writeFileSync(path, `${JSON.stringify(result, null, 2)}\n`)
  } catch (error) {
    fail(RUNTIME_ERROR, `${path} could not be written (${reasonOf(error)}).`)
    return
  }
  const count = placed.filter((annotation) => annotation.placed !== null).length
  setOutputs({ "placed-path": path }, `The annotations were placed in ${path}`)
  process.stdout.write(
    `Placed ${count} of ${placed.length} annotation(s) at ${commit}; ${placed.length - count} stay in the summary.\n`,
  )
}

/**
 * Each annotation, with the lines it holds in the commit the check or review is read at: a head
 * Symbol's where that commit holds the file the report read, a removed one's (in a review alone)
 * where the pull request's base does. Elsewhere its lines may be other code, so it is placed nowhere.
 */
function place(annotations, { mode, base, head, commit }) {
  const reviewsBase = mode === "review" && annotations.some(({ side }) => side === "base")
  const left = reviewsBase ? git(["merge-base", base, commit]).trim() : null
  const pairs = annotations.map(({ side, file }) =>
    side === "head" ? [head, commit, file] : [base, left, file],
  )
  const blobs = blobsOf([
    ...new Set(
      pairs.flatMap(([read, shown, file]) =>
        shown === null ? [] : [`${read}:${file}`, `${shown}:${file}`],
      ),
    ),
  ])
  return annotations.map((annotation, index) => {
    const [read, shown, file] = pairs[index]
    const held = shown === null ? null : blobs.get(`${read}:${file}`)
    const same = held !== null && held !== undefined && held === blobs.get(`${shown}:${file}`)
    return {
      ...annotation,
      placed: same
        ? { path: file, startLine: annotation.startLine, endLine: annotation.endLine }
        : null,
    }
  })
}

main()
