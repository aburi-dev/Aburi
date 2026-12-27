import { COMPUTED_TARGET_SEGMENT, type Symbol as IRSymbol } from "@aburi/types"
import { isRoutedByReference } from "./routed-by-reference"

/** What of its Symbol an entry is ahead of, where the Symbol registers several things. */
export type Heading =
  /** A `use`, of every route registered after it under its path; null for one its code computes. */
  | { readonly kind: "use"; readonly path: string | null }
  | { readonly kind: "route"; readonly method: string; readonly path: string | null }
  /** The routes of one method, whose paths the entry does not hold. */
  | { readonly kind: "method"; readonly method: string }
  /** A plugin a Fastify app or plugin loads, which may hook every route beside it. */
  | { readonly kind: "register" }
  /** What serves no endpoint a scan records: Fastify's not-found handler, a FastAPI WebSocket. */
  | { readonly kind: "unrecorded" }
  /** A tRPC procedure, by the keys that lead to it in its router. */
  | { readonly kind: "procedure"; readonly path: string }
  /** A SvelteKit form action, by the entry its Symbol's `derivedBy` holds while the page has it. */
  | { readonly kind: "action"; readonly derivedBy: string }

export interface MiddlewareEntry {
  readonly written: string
  readonly heading: Heading | null
  /** The heading as two documents spell it alike, whatever each names a parameter. */
  readonly key: string | null
  /** Null for the mark of a registration that takes none by name. */
  readonly name: string | null
}

const QUOTED_HEADING = /^("(?:[^"\\]|\\.)*")(?: (.+))?$/s
const PREFIXED_HEADING = /^([^\s"'(),:]+):(.*)$/s

export function entriesOf(symbol: IRSymbol): readonly MiddlewareEntry[] {
  return (symbol.middleware ?? []).map((written) => {
    const quoted = QUOTED_HEADING.exec(written)
    const [, key, name] = quoted ?? PREFIXED_HEADING.exec(written) ?? []
    if (key === undefined) return { written, heading: null, key: null, name: written }
    const heading = quoted === null ? prefixedHeading(symbol, key) : quotedHeading(symbol, key)
    return { written, heading, key: withoutParameterNames(key), name: name || null }
  })
}

function prefixedHeading({ extKind }: IRSymbol, prefix: string): Heading {
  if (extKind?.startsWith("framework:trpc:") === true) return { kind: "procedure", path: prefix }
  if (extKind === "framework:sveltekit:actions") {
    return { kind: "action", derivedBy: `framework:sveltekit:action:${prefix}` }
  }
  if (extKind === "framework:astro:actions") {
    return { kind: "route", method: "POST", path: `/_actions/${prefix}` }
  }
  return { kind: "method", method: methodOf(prefix) }
}

const UNRECORDED_VERBS: ReadonlySet<string> = new Set(["not-found", "websocket"])

function quotedHeading(symbol: IRSymbol, quoted: string): Heading {
  const text = String(JSON.parse(quoted))
  const [verb = ""] = text.split(" ", 1)
  if (verb === "register") return { kind: "register" }
  if (UNRECORDED_VERBS.has(verb)) return { kind: "unrecorded" }
  const written = text.slice(verb.length + 1)
  const spelled = isRoutedByReference(symbol) ? withColons(written) : written
  const path = spelled.includes(COMPUTED_TARGET_SEGMENT) ? null : spelled
  return verb === "use" ? { kind: "use", path } : { kind: "route", method: methodOf(verb), path }
}

/** The method a route records for the verb that registers it. */
function methodOf(verb: string): string {
  return verb === "all" ? "*" : verb.toUpperCase()
}

/** `/files/{id}/{path...}` as Express writes it, `/files/:p7/*p12`, whatever each is named. */
function withColons(path: string): string {
  return path.replace(
    /\{[^{}/.]+(\.{3})?\}/g,
    (_, rest: string | undefined, at: number) => `${rest === undefined ? ":" : "*"}p${at}`,
  )
}

function withoutParameterNames(heading: string): string {
  return heading.replace(/\/(?::\w+|\{[^{}/.]+\})/g, "/:")
}
