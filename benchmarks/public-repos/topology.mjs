import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

const CPU_DIR = "/sys/devices/system/cpu"

/**
 * How many physical cores the online logical processors sit on, or null where the platform does
 * not say: a pool on two threads of one core is not two cores' worth of workers.
 */
export function physicalCores(platform = process.platform) {
  try {
    if (platform === "linux") {
      const online = cpuList(readFileSync(`${CPU_DIR}/online`, "utf8")) ?? []
      return coreCount(
        online.map((cpu) =>
          readFileSync(`${CPU_DIR}/cpu${cpu}/topology/thread_siblings_list`, "utf8"),
        ),
      )
    }
    if (platform === "darwin") {
      const cores = Number(execFileSync("sysctl", ["-n", "hw.physicalcpu"], { encoding: "utf8" }))
      return cores > 0 ? cores : null
    }
  } catch (error) {
    process.stderr.write(`  processor topology unread: ${error.message}\n`)
  }
  return null
}

/**
 * How many cores the processors' sibling lists name, one list per processor: the processors that
 * share a core share a list, and a hybrid CPU's cores need not have as many threads as each other.
 */
export function coreCount(siblingLists) {
  const cores = new Set()
  for (const list of siblingLists) {
    const siblings = cpuList(list)
    if (siblings === null) return null
    cores.add(siblings.join(","))
  }
  return cores.size > 0 ? cores.size : null
}

/** The processors a sysfs CPU list names (`0-1`, `0,4`, `0-1,8-9`), or null for another text. */
export function cpuList(list) {
  const cpus = []
  for (const part of list.trim().split(",")) {
    const bounds = part.split("-")
    if (bounds.length > 2 || !bounds.every((bound) => /^\d+$/.test(bound))) return null
    const [from, to = from] = bounds.map(Number)
    if (to < from) return null
    for (let cpu = from; cpu <= to; cpu++) cpus.push(cpu)
  }
  return cpus.sort((a, b) => a - b)
}
