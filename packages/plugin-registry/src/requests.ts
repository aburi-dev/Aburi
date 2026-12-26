import { type CallArguments, mayServeWorkspace } from "@aburi/types"
import { spelledMember, spelledText, UNSPELLED } from "./plugin-input"

/**
 * What a call's options say of one of them: its text, `null` for a value the source does not spell;
 * `absent` where they have none of the name; `unread` where the source does not say whether they do.
 */
export type RequestOption = { readonly text: string | null } | "absent" | "unread"

const WHOLE = { whole: true } as const

/** An option of the object a call is handed at `index`, `absent` where it is handed none. */
export function requestOption(call: CallArguments, index: number, name: string): RequestOption {
  if (index >= call.argumentCount) return "absent"
  // Neither a literal nor a template is an object: `fetch(url, undefined)` states nothing.
  const text = call.literalArgs[index] ?? call.templateArgs?.[index] ?? null
  if (text !== null) return "absent"
  const members = call.objectArgs?.[index] ?? null
  if (members !== null) {
    if (!Object.hasOwn(members, name)) return "absent"
    return { text: spelledMember(call, index, name, WHOLE) }
  }
  const open = call.openObjectArgs?.[index] ?? null
  return open?.settled.includes(name) === true ? { text: memberText(open.members[name]) } : "unread"
}

/**
 * `requestOption`, taking what an object writes for a member a later spread may replace, as a
 * generated call does that spreads its caller's options last: `{ url: "/albums", ...options }`.
 */
export function writtenOption(call: CallArguments, index: number, name: string): RequestOption {
  const members = call.openObjectArgs?.[index]?.members ?? {}
  return Object.hasOwn(members, name)
    ? { text: memberText(members[name]) }
    : requestOption(call, index, name)
}

function memberText(written: string | readonly string[] | null | undefined): string | null {
  return written === null || written === undefined ? null : spelledText(written, WHOLE)
}

/** An option's text, `*` where the source does not say it, and `absent` where the options have none. */
export function statedOption(option: RequestOption, absent: string): string {
  if (option === "absent") return absent
  return option === "unread" ? UNSPELLED : (option.text ?? UNSPELLED)
}

/** A URL a scheme or `//` leads, which a client sends whatever base it has, and its host. */
const ABSOLUTE_URL = /^(?:(?:[a-z][a-z\d+\-.]*|\*):)?\/\/([^/?#]*)/i

/** `url` under `base`, one `/` between them, `*` for a base the source does not spell. */
export function joinedUrl(base: string | null, url: string): string {
  if (ABSOLUTE_URL.test(url)) return url
  if (url.startsWith(UNSPELLED) && !leavesWorkspace(base)) return underUnknownPrefix(url)
  return `${(base ?? UNSPELLED).replace(/\/+$/, "")}/${url.replace(/^\/+/, "")}`
}

function leavesWorkspace(base: string | null): boolean {
  const host = base === null ? undefined : ABSOLUTE_URL.exec(base)?.[1]
  return host !== undefined && !mayServeWorkspace(host)
}

// What a substitution opens a URL with can be any number of segments, or a whole URL that the
// client sends whatever its base, and a `*` says so only where it leads.
function underUnknownPrefix(url: string): string {
  return /^\*(?:$|[/?#])/.test(url) ? url : `${UNSPELLED}/${url}`
}

/**
 * The base an instance was made with, by the option that names it: one the source does not spell
 * where the call that made it, or what that was handed, goes unsaid.
 */
export function instanceBase(args: CallArguments | undefined, name: string): RequestOption {
  const base = args === undefined ? "unread" : requestOption(args, 0, name)
  return base === "unread" ? { text: null } : base
}

/** `url` under the first base the options state, or as written where none of them states one. */
export function underBase(url: string, ...bases: readonly RequestOption[]): string {
  const stated = bases.find((base) => typeof base === "object")
  return stated === undefined ? url : joinedUrl(stated.text, url)
}
