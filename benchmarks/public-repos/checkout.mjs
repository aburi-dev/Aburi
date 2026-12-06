import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { containsPath } from "./args.mjs"

const HERE = dirname(fileURLToPath(import.meta.url))
const CHILD = resolve(HERE, "bench-child.mjs")
export const REPO_ROOT = resolve(HERE, "../..")

/** Enough of a failing run's output to read, taken from the head, where the first error is. */
export const CAPTURED_OUTPUT_BYTES = 4000

export function cliEntry(root = REPO_ROOT) {
  return resolve(root, "packages/cli/dist/index.mjs")
}

export function run(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
    })
    let stdout = ""
    let stderr = ""
    const timer = options.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL")
          stderr += `\n[harness] killed after ${options.timeoutMs} ms\n`
        }, options.timeoutMs)
      : null
    child.stdout.on("data", (chunk) => {
      stdout += chunk
    })
    child.stderr.on("data", (chunk) => {
      stderr += chunk
    })
    child.on("error", reject)
    child.on("close", (code, signal) => {
      if (timer) clearTimeout(timer)
      resolvePromise({ code, signal, stdout, stderr })
    })
  })
}

/** Runs one CLI command in a child process of its own, so its peak RSS is the command's alone. */
export function bench(cli, dir, args, timeoutMs) {
  return run(process.execPath, [CHILD, cli, ...args], { cwd: dir, timeoutMs }).then((result) => {
    const marker = result.stdout.lastIndexOf("##BENCH##")
    const measurement =
      marker === -1
        ? { wallMs: null, maxRssKb: null, exitCode: result.code, failure: "no measurement line" }
        : JSON.parse(result.stdout.slice(marker + "##BENCH##".length).trim())
    return { ...measurement, stdout: result.stdout, stderr: result.stderr, signal: result.signal }
  })
}

export async function git(args, cwd) {
  const result = await run("git", args, { cwd })
  if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed:\n${result.stderr}`)
  return result.stdout.trim()
}

export async function aburiVersion() {
  return JSON.parse(await readFile(resolve(REPO_ROOT, "packages/cli/package.json"), "utf8")).version
}

export async function aburiCommit(root = REPO_ROOT) {
  const commit = await git(["rev-parse", "HEAD"], root)
  const status = await git(
    ["status", "--porcelain", "--", ".", ":(exclude)benchmarks/public-repos/results"],
    root,
  )
  return { commit, dirty: status !== "" }
}

export function pluginRef(ref, root = REPO_ROOT) {
  const name = ref.replace(/^@aburi\//, "")
  return pathToFileURL(resolve(root, "packages", name, "dist/index.mjs")).href
}

export function assertRunnable(workDir, baseline = null) {
  const unbuilt = [REPO_ROOT, ...(baseline === null ? [] : [baseline])].filter(
    (root) => !existsSync(cliEntry(root)),
  )
  if (unbuilt.length > 0) {
    throw new Error(
      unbuilt
        .map((root) => `${cliEntry(root)} is missing. Run \`pnpm build\` in ${root} first.`)
        .join(" "),
    )
  }
  if (containsPath(REPO_ROOT, workDir)) {
    throw new Error(
      `--work-dir must sit outside ${REPO_ROOT}; a tree below it is absorbed into this ` +
        "workspace and the scan measures the wrong tree.",
    )
  }
}
