import { assertNonEmptySegments } from "@aburi/plugin-registry/plugin-input"
import {
  type AccessCandidate,
  type AccessClassification,
  type ClassifyContext,
  COMPUTED_TARGET_SEGMENT,
} from "@aburi/types"
import { EFFECTS_NODE_DERIVED_BY_PREFIX, EFFECTS_NODE_PLUGIN_NAME } from "./constants"
import { platformNameOf } from "./names"

/** Where a program finds its environment: the process's, and what a bundler writes in its place. */
const ENVIRONMENTS: readonly (readonly string[])[] = [
  ["process", "env"],
  ["import", "meta", "env"],
]

const EXIT_CODE = "process.exitCode"

/** A read or a write of an environment variable, or the exit status the program sets. */
export function classifyNodeAccess(
  { target, access, unboundHead }: AccessCandidate,
  ctx: ClassifyContext,
): AccessClassification | null {
  const origin = { plugin: EFFECTS_NODE_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments } = assertNonEmptySegments(target, origin)
  const binding = unboundHead === true ? "global" : "import"
  const name = segments[0] === "import" ? target : platformNameOf(ctx.file, target, binding, origin)
  if (name === null) return null
  if (name === EXIT_CODE) {
    if (access === "read") return null
    const derivedBy = `${EFFECTS_NODE_DERIVED_BY_PREFIX}:${EXIT_CODE}`
    return { effectId: "process.exit", confidence: "high", derivedBy }
  }
  const names = name.split(".")
  const environment = ENVIRONMENTS.find((path) =>
    path.every((part, index) => names[index] === part),
  )
  if (environment === undefined) return null
  const [variable = COMPUTED_TARGET_SEGMENT, ...past] = names.slice(environment.length)
  const spelled = variable === COMPUTED_TARGET_SEGMENT ? "*" : variable
  return {
    effectId: access === "read" ? "env.read" : "env.write",
    ...(access === "read" ? {} : { clauses: [access] }),
    confidence: "high",
    derivedBy: `${EFFECTS_NODE_DERIVED_BY_PREFIX}:${environment.join(".")}:${spelled}`,
    target: segments.slice(0, segments.length - past.length).join("."),
  }
}
