import type { CallCandidate, Config, EffectPlugin } from "@aburi/types"
import { toNfc } from "../codepoints"

const CORE_DROP_PREFIXES: readonly string[] = [
  "console.log",
  "console.info",
  "console.warn",
  "console.error",
  "console.debug",
  "console.trace",
  "console.table",
  "console.dir",
  "console.group",
  "console.groupEnd",
  "process.stdout.write",
  "process.stderr.write",
]

export interface DropCFilterInput {
  suppress?: readonly string[]
  pluginDropCallees?: readonly string[]
  keep?: readonly string[]
}

/** The filter a scan applies: the core's list, each plugin's `dropCallees`, and the config's lists. */
export function scanDropCFilter(
  config: Pick<Config, "suppress" | "keep">,
  effects: readonly Pick<EffectPlugin, "dropCallees">[],
): DropCFilter {
  return buildDropCFilter({
    pluginDropCallees: effects.flatMap((effect) => effect.dropCallees ?? []),
    ...(config.suppress === undefined ? {} : { suppress: config.suppress }),
    ...(config.keep === undefined ? {} : { keep: config.keep }),
  })
}

export function buildDropCFilter(input: DropCFilterInput = {}): DropCFilter {
  return new DropCFilter(
    CORE_DROP_PREFIXES,
    input.pluginDropCallees ?? [],
    input.suppress ?? [],
    input.keep ?? [],
  )
}

export class DropCFilter {
  readonly #dropPrefixes: readonly string[]
  readonly #keepPrefixes: readonly string[]

  /** @internal — call `buildDropCFilter` instead so the `@Decorator` sigil strip is not bypassed. */
  constructor(
    core: readonly string[],
    pluginDropCallees: readonly string[],
    suppress: readonly string[],
    keep: readonly string[],
  ) {
    this.#dropPrefixes = [...core, ...pluginDropCallees, ...suppress].map(toNfc)
    this.#keepPrefixes = keep.map((k) => toNfc(k.startsWith("@") ? k.slice(1) : k))
  }

  shouldDropCall(call: CallCandidate): boolean {
    return !this.keeps(call) && this.prefixDrops(call)
  }

  /** `config.keep` names the call, so no drop rule takes it, a plugin's `dropsCall` included. */
  keeps(call: CallCandidate): boolean {
    return this.matchesAnyPrefix(call.target, this.#keepPrefixes)
  }

  /** The core's list, a plugin's `dropCallees` or `config.suppress` names the call. */
  prefixDrops(call: CallCandidate): boolean {
    return this.matchesAnyPrefix(call.target, this.#dropPrefixes)
  }

  private matchesAnyPrefix(target: string, prefixes: readonly string[]): boolean {
    for (const prefix of prefixes) {
      if (isPrefixMatch(target, prefix)) return true
    }
    return false
  }
}

function isPrefixMatch(target: string, prefix: string): boolean {
  return target === prefix || target.startsWith(`${prefix}.`)
}
