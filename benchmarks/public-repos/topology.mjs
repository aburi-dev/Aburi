import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"

/**
 * How many logical processors share a core, or null where the platform does not say: a pool on
 * two threads of one core is not two cores' worth of workers.
 */
export function threadsPerCore(platform = process.platform) {
  try {
    if (platform === "linux") {
      return cpuListSize(
        readFileSync("/sys/devices/system/cpu/cpu0/topology/thread_siblings_list", "utf8"),
      )
    }
    if (platform === "darwin") {
      const [logical, physical] = execFileSync(
        "sysctl",
        ["-n", "hw.logicalcpu", "hw.physicalcpu"],
        {
          encoding: "utf8",
        },
      )
        .trim()
        .split(/\s+/)
        .map(Number)
      return logical > 0 && physical > 0 ? logical / physical : null
    }
  } catch {
    return null
  }
  return null
}

/** How many processors a sysfs CPU list names (`0-1`, `0,4`, `0-1,8-9`), or null for another text. */
export function cpuListSize(list) {
  let count = 0
  for (const part of list.trim().split(",")) {
    const bounds = part.split("-")
    if (bounds.length > 2 || !bounds.every((bound) => /^\d+$/.test(bound))) return null
    const [from, to = from] = bounds.map(Number)
    if (to < from) return null
    count += to - from + 1
  }
  return count
}
