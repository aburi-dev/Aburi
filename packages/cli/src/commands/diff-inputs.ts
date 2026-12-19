import { CliError } from "../errors"

export interface RefSpec {
  base: string
  head: string
  /** `<base>...<head>`: the head is compared with the merge base of the two, not with the base. */
  mergeBase?: boolean
}

export type DiffInputs =
  | { kind: "refs"; spec: RefSpec }
  | { kind: "files"; base: string; head: string }

export function chooseInputs(options: {
  refSpec?: string | null
  base?: string | null
  head?: string | null
}): DiffInputs {
  if (options.refSpec !== undefined && options.refSpec !== null && options.refSpec.length > 0) {
    const fileOption =
      options.base !== undefined && options.base !== null
        ? "--base"
        : options.head !== undefined && options.head !== null
          ? "--head"
          : null
    if (fileOption !== null) {
      throw new CliError(
        `${fileOption} cannot be combined with a ref spec argument. Use one or the other.`,
        "input-error",
      )
    }
    return { kind: "refs", spec: parseRefSpec(options.refSpec) }
  }
  if (options.base === undefined || options.base === null || options.base.length === 0) {
    throw new CliError(
      `aburi diff needs either <base>..<head> or --base <ir.json> --head <ir.json>.`,
      "input-error",
    )
  }
  if (options.head === undefined || options.head === null || options.head.length === 0) {
    throw new CliError(`--base was supplied without a matching --head <ir.json>.`, "input-error")
  }
  return { kind: "files", base: options.base, head: options.head }
}

function parseRefSpec(spec: string): RefSpec {
  const separator = spec.indexOf("..")
  if (separator === -1) throw malformedRefSpec(spec)
  let afterDots = separator + 2
  while (spec[afterDots] === ".") afterDots++
  const dots = afterDots - separator
  if (dots > 3) throw malformedRefSpec(spec)
  const base = spec.slice(0, separator)
  const head = spec.slice(afterDots)
  if (base.length === 0 || head.length === 0) {
    throw new CliError(
      `diff argument "${spec}" must contain non-empty base and head refs on either side of "${".".repeat(dots)}".`,
      "input-error",
    )
  }
  if (head.includes("..")) throw malformedRefSpec(spec)
  return dots === 3 ? { base, head, mergeBase: true } : { base, head }
}

function malformedRefSpec(spec: string): CliError {
  return new CliError(
    `diff argument "${spec}" is not a valid ref spec. Use <base>..<head> (e.g. main..HEAD), <base>...<head> to compare the head with their merge base, or supply --base and --head with IR paths.`,
    "input-error",
  )
}
