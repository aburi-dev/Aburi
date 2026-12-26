import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import { type ImportGate, identifierWords } from "@aburi/plugin-registry/plugin-input"

/**
 * What an object of the library's is: its module, a client, or one of the API's resources by its
 * path, `resource:checkout.sessions`.
 */
export type StripeRole = "library" | "client" | `resource:${string}`

/** The packages whose exports make a client: the server's, and the browser's. */
export const STRIPE_PACKAGES_LIST: readonly string[] = [
  "stripe",
  "@stripe/stripe-js",
  "@stripe/react-stripe-js",
]

const MODULES: ReadonlySet<string> = new Set([
  ...STRIPE_PACKAGES_LIST,
  "@stripe/stripe-js/pure",
  "@stripe/react-stripe-js/checkout",
])

const RESOURCE = "resource:"

const MEMBERS: LibraryModel<StripeRole>["members"] = {
  library: { Stripe: "client", default: "client", loadStripe: "client", useStripe: "client" },
  // The API's versions are namespaces of the same resources, the first of which goes unsaid. A
  // service of the workspace's named for Stripe holds the client under one of the other names.
  client: {
    client: "client",
    default: "client",
    stripe: "client",
    v1: "client",
    withStripeContext: "client",
  },
}

const NO_RESOURCES: ReadonlySet<string> = new Set([
  "VERSION",
  "authorizeUrl",
  "elements",
  "emit",
  "errors",
  "off",
  "on",
  "once",
  "paymentRequest",
  "registerAppInfo",
  "webhooks",
])

/** The words a method of a resource's begins with: what one gives back is no resource. */
const VERB = new RegExp(
  `^(?:${[
    "accept acknowledge activate add advance apply approve archive attach authorize cancel capture",
    "close collect confirm create deactivate deauthorize decline del delete deliver detach disable",
    "disconnect enable expire fail finalize find fund handle increment list mark migrate pause pay",
    "pdf ping post present preview process reactivate redact redirect refresh reject release remove",
    "renew report(?!Runs|Types) resume retrieve return reverse search send set ship submit subscribe succeed",
    "timeout token unarchive uninstall unreject unsubscribe update validate verify void",
  ]
    .join(" ")
    .replaceAll(" ", "|")})(?![a-z])`,
)
// `credit` and `refund` begin the names of resources too, `creditNotes`.
const WHOLE_VERBS: ReadonlySet<string> = new Set(["credit", "refund", "refundPayment"])

function isVerb(member: string): boolean {
  return VERB.test(member) || WHOLE_VERBS.has(member)
}

/** The methods of a client's own that send a request: a raw one, and those of the browser's. */
const CLIENT_CALL = /^(?:(?:collect|confirm|handle|retrieve|verify)[A-Z]|rawRequest$|redirectTo)/
// The browser's client makes the same objects of the API's that a resource of the server's does.
const BROWSER_CREATES =
  /^create(?:ConfirmationToken|EphemeralKeyNonce|PaymentMethod|Radar|Source|Token)/

function resourceOf(role: StripeRole, member: string): StripeRole | null | undefined {
  // A name in capitals is a type or a class of the package's, `Stripe.Customer`.
  if (role === "library" || !/^[a-z]/.test(member)) return undefined
  if (isVerb(member) || NO_RESOURCES.has(member)) return null
  if (role !== "client") return `${role}.${member}`
  return isClientCall(member) ? null : `${RESOURCE}${member}`
}

function isClientCall(method: string): boolean {
  return CLIENT_CALL.test(method) || BROWSER_CREATES.test(method)
}

// `stripe` names an element of a page too, whose `classList.add()` and `style.setProperty()` read as
// a resource's.
const NAMED_CLIENT_CALL =
  /^(?:cancel|capture|confirm|create|del|expire|finalize|list|pay|retrieve|search|send|update|void)(?![a-z])/

/** The methods that are handed parameters first, where any other's first argument is an id. */
const TAKES_NO_ID: ReadonlySet<string> = new Set([
  "create",
  "createPreview",
  "deauthorize",
  "find",
  "list",
  "search",
  "token",
])
// `rawRequest("POST", "/v1/charges", params)`
const RAW_REQUEST_IDS = 2

/** Which argument the parameters of a call are, where the source does not spell the first of them. */
export function parametersAt(method: string): number {
  if (method === "rawRequest") return RAW_REQUEST_IDS
  return TAKES_NO_ID.has(method) ? 0 : 1
}

/** The call of the API a method is, by its path: `checkout.sessions.create`. */
export function stripeCallOf(role: StripeRole, method: string, byName: boolean): string | null {
  if (role === "library" || !/^[a-z]/.test(method) || NO_RESOURCES.has(method)) return null
  if (byName && !NAMED_CLIENT_CALL.test(method)) return null
  if (role === "client") return isClientCall(method) ? method : null
  return `${role.slice(RESOURCE.length)}.${method}`
}

const isStripe = (name: string): boolean => identifierWords(name).includes("stripe")

// `stripe` is nothing else's name, so a client handed to a function goes by it with no import.
const ANYWHERE: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached", null])

export const STRIPE: LibraryModel<StripeRole> = {
  module: (source) => (MODULES.has(source) ? "library" : null),
  members: MEMBERS,
  unlisted: resourceOf,
  named: (name) => (isStripe(name) ? "client" : null),
  gates: () => ANYWHERE,
}
