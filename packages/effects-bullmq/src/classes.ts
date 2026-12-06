import { matchesModuleOrSubpath, type PackagePath } from "@aburi/plugin-registry/plugin-input"

export const BULLMQ_MODULE = "bullmq"

/** BullMQ Pro, whose classes extend BullMQ's under names of their own. */
export const BULLMQ_PRO_MODULE = "@taskforcesh/bullmq-pro"

/** The packages whose classes the plugin reads queues and workers through. */
export const BULLMQ_MODULES_LIST: readonly string[] = [BULLMQ_MODULE, BULLMQ_PRO_MODULE]

const isBullmqModule: (source: string) => boolean = matchesModuleOrSubpath(...BULLMQ_MODULES_LIST)

/**
 * What a class BullMQ exports is: a `queue` jobs are added to, a `flow` producer that adds a tree of
 * jobs across queues at once, or a `worker` that takes a queue's jobs and runs them.
 */
export type BullmqRole = "queue" | "flow" | "worker"

const BULLMQ_CLASSES: ReadonlyMap<string, BullmqRole> = new Map<string, BullmqRole>([
  ["Queue", "queue"],
  ["QueuePro", "queue"],
  ["FlowProducer", "flow"],
  ["Worker", "worker"],
  ["WorkerPro", "worker"],
])

export function bullmqRoleOf({ source, path }: PackagePath): BullmqRole | null {
  if (!isBullmqModule(source)) return null
  // Under CommonJS a default import is the module object, whose members are the exports.
  const [name, ...rest] = path[0] === "default" && path.length > 1 ? path.slice(1) : path
  if (name === undefined || rest.length > 0) return null
  return BULLMQ_CLASSES.get(name) ?? null
}
