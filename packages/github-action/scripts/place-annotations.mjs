import { spawnSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import {
  COMMIT_SHA,
  fail,
  INPUT_ERROR,
  RUNTIME_ERROR,
  reasonOf,
  setOutputs,
} from "./github-api.mjs"

const PLACED_FILENAME = "github-annotations.json"
const MODES = ["check", "review"]

/** Runs git in the checkout; a failure to start or a non-zero exit throws with git's own words. */
function git(args, input) {
  const run = spawnSync("git", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 })
  // A git that exits before reading all of its input fails the write with EPIPE; its exit says why.
  const exitedEarly = run.error?.code === "EPIPE" && run.status !== null && run.status !== 0
  if (run.error !== undefined && !exitedEarly) throw run.error
  if (run.status !== 0) {
    const said = (run.stderr ?? "").trim().split("\n")[0] || `exit ${String(run.status)}`
    throw new Error(`git ${args[0]}: ${said}`)
  }
  return run.stdout
}

/** The commits of `shas` this clone does not hold; git failing for any other reason throws. */
function missingCommits(shas) {
  const asked = shas.map((sha) => `${sha}^{commit}\n`).join("")
  const answers = git(["cat-file", "--batch-check"], asked).split("\n")
  return shas.filter((_, index) => answers[index]?.endsWith(" missing") ?? true)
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
  if (target !== "" && !COMMIT_SHA.test(target)) {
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
  let missing
  try {
    missing = missingCommits([...new Set([base, head, commit])])
  } catch (error) {
    fail(RUNTIME_ERROR, `The clone could not be asked for the commits: ${reasonOf(error)}`)
    return
  }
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
  setOutputs(
    { "placed-path": path, "placed-commit": commit },
    `The annotations were placed in ${path}`,
  )
  const rest =
    inputs.mode === "check" ? "stay in the run's summary" : "are counted in the review's body"
  process.stdout.write(
    `Placed ${count} of ${placed.length} annotation(s) at ${commit}; ${placed.length - count} ${rest}.\n`,
  )
}

/**
 * Each annotation, with the lines it holds in the commit the check or review is read at: a head
 * Symbol's where that commit holds the file the report read, a removed one's (in a review alone)
 * where the commit's merge base with the report's base does, the left side a review shows.
 * Elsewhere its lines may be other code, so it is placed nowhere.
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
