import type { Config } from "@aburi/types"
import { CliError } from "./errors"
import { type FailOnClause, FailOnParseError, type FailOnScope, parseFailOn } from "./fail-on"

/** The gate a config writes: null for each half it leaves out. */
export interface ConfiguredGate {
  readonly clauses: readonly FailOnClause[] | null
  readonly scope: FailOnScope | null
}

/** Refuses a clause `--fail-on` would, naming the entry of the config at `source` that holds it. */
export function configuredGate({ diff }: Config, source: string): ConfiguredGate {
  const clauses = diff?.failOn?.flatMap((value, index) => {
    try {
      return parseFailOn(value)
    } catch (error) {
      if (!(error instanceof FailOnParseError)) throw error
      throw new CliError(
        `Failed to load Aburi config: Config at ${source}: /diff/failOn/${index} "${value}" is invalid: ${error.reason}`,
        "config-error",
        { cause: error },
      )
    }
  })
  const scope = diff?.failOnScope
  return {
    clauses: clauses ?? null,
    scope:
      scope === undefined
        ? null
        : { nonTest: scope.includes("non-test"), exported: scope.includes("exported") },
  }
}
