import { spawnSync } from "node:child_process"

function main() {
  if (process.env.SOURCE_LINKS !== "true") return
  if ((process.env.FORMAT ?? "both") === "json") return
  const server = (process.env.SERVER_URL ?? "").replace(/\/+$/, "")
  const repository = process.env.REPOSITORY ?? ""
  const runner = process.argv.slice(2)
  if (server === "" || repository === "" || runner.length === 0) return

  const probe = spawnSync(runner[0], [...runner.slice(1), "diff", "--help"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  })
  // An older CLI refuses a flag it does not know, and the links are not worth failing the run for.
  if (probe.error !== undefined || probe.status !== 0) return
  if (!`${probe.stdout ?? ""}${probe.stderr ?? ""}`.includes("--source-url")) return

  process.stdout.write(`${server}/${repository}/blob/{commit}/{path}#L{line}`)
}

main()
