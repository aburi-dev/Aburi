import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import type { ImportGate, PackagePath } from "@aburi/plugin-registry/plugin-input"

/**
 * What an object of the SDK's is, and of which service:
 * - `module`: a package of version 3's, or a module of version 2's; `sdk` is version 2 whole.
 * - `client`: a client that is sent commands, `S3Client`.
 * - `service`: one with a method an operation, `S3` of either version.
 * - `upload`: an `Upload` of `@aws-sdk/lib-storage`, or version 2's `S3.ManagedUpload`.
 */
export type AwsRole = "sdk" | `${"client" | "module" | "service" | "upload"}:${string}`

const CLIENT_PACKAGE = /^@aws-sdk\/client-([a-z\d-]+)$/

/** The packages the plugin reads operations through, beside `@aws-sdk/client-*`. */
export const AWS_PACKAGES_LIST: readonly string[] = [
  "@aws-sdk/lib-dynamodb",
  "@aws-sdk/lib-storage",
  "aws-sdk",
]

/** The services of version 2 this plugin names as version 3 does; any other goes by its own name. */
const V2_SERVICES: ReadonlyMap<string, string> = new Map([
  ["CloudWatchEvents", "eventbridge"],
  ["DynamoDB", "dynamodb"],
  ["EventBridge", "eventbridge"],
  ["Firehose", "firehose"],
  ["Kinesis", "kinesis"],
  ["Lambda", "lambda"],
  ["RDSDataService", "rds-data"],
  ["RedshiftData", "redshift-data"],
  ["S3", "s3"],
  ["SES", "ses"],
  ["SESV2", "sesv2"],
  ["SNS", "sns"],
  ["SQS", "sqs"],
])

const V2_CLIENT_MODULE = /^aws-sdk\/clients\/([a-z\d]+)$/
const V2_MODULE_SERVICES: ReadonlyMap<string, string> = new Map(
  [...V2_SERVICES].map(([name, service]) => [name.toLowerCase(), service]),
)

function serviceOfModule(source: string): string | null {
  if (source === "@aws-sdk/lib-dynamodb") return "dynamodb"
  if (source === "@aws-sdk/lib-storage") return "s3"
  return CLIENT_PACKAGE.exec(source)?.[1] ?? null
}

function moduleRole(source: string): AwsRole | null {
  if (source === "aws-sdk") return "sdk"
  const v2 = V2_CLIENT_MODULE.exec(source)?.[1]
  if (v2 !== undefined) return `service:${V2_MODULE_SERVICES.get(v2) ?? v2}`
  const service = serviceOfModule(source)
  return service === null ? null : `module:${service}`
}

const NO_CLIENT = /(?:Command|Exception|Input|Output|Request|Response)$/

function exportRole(service: string, name: string): AwsRole | null {
  if (name === "default") return `module:${service}`
  if (name === "Upload") return `upload:${service}`
  // What an operation takes and gives is no client: `GetObjectCommandOutput`, `PutObjectRequest`.
  if (!/^[A-Z]/.test(name) || NO_CLIENT.test(name)) return null
  return name.endsWith("Client") ? `client:${service}` : `service:${service}`
}

const SDK_MEMBERS: Readonly<Record<string, AwsRole>> = {
  default: "sdk",
  ...Object.fromEntries(
    [...V2_SERVICES].map(([name, service]): [string, AwsRole] => [name, `service:${service}`]),
  ),
}

/** What version 2 exports beside its services. */
const V2_NO_SERVICE =
  /^(?:AWSError|Config|DocumentType|Endpoint|EventListeners|IniLoader|JSON|MetadataService|Model|ParamValidator|Protocol|Request|Response|SequentialExecutor|Service|Signers|Token|VERSION|XML|Http\w+|\w+(?:Credentials|Provider|ProviderChain))$/

const GIVES_ITSELF: ReadonlySet<string> = new Set(["DocumentClient", "default", "from"])

function memberRole(role: AwsRole, member: string): AwsRole | null {
  if (role === "sdk") {
    const isService = /^[A-Z]/.test(member) && !V2_NO_SERVICE.test(member)
    return isService ? `service:${member.toLowerCase()}` : null
  }
  const [kind, service] = splitRole(role)
  if (kind === "module") return exportRole(service, member)
  // `DynamoDBDocumentClient.from(client)`, `new AWS.DynamoDB.DocumentClient()`, and version 2's
  // module of one service, which is its class and has the document client for a member.
  if (GIVES_ITSELF.has(member)) return role
  return kind === "service" && member === "ManagedUpload" ? `upload:${service}` : null
}

export function splitRole(role: AwsRole): readonly [kind: string, service: string] {
  const at = role.indexOf(":")
  return at < 0 ? [role, ""] : [role.slice(0, at), role.slice(at + 1)]
}

const NAMED: ReadonlyMap<string, string> = new Map([
  ["dynamo", "dynamodb"],
  ["dynamodb", "dynamodb"],
  ["eventbridge", "eventbridge"],
  ["kinesis", "kinesis"],
  ["lambda", "lambda"],
  ["s3", "s3"],
  ["ses", "ses"],
  ["sns", "sns"],
  ["sqs", "sqs"],
])

// A digit is part of a service's name, `s3Client`, where a word of an identifier otherwise ends.
const NAME_WORD = /[A-Z]+\d*(?![a-z])|[A-Z]?[a-z]+\d*/g

function roleNamed(name: string): AwsRole | null {
  const words = (name.match(NAME_WORD) ?? []).map((word) => word.toLowerCase())
  const service = words.map((word) => NAMED.get(word)).find((named) => named !== undefined)
  if (service !== undefined) return `service:${service}`
  return /^doc(?:ument)?$/.test(words.at(-2) ?? "") && words.at(-1) === "client"
    ? "service:dynamodb"
    : null
}

const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])

export const AWS: LibraryModel<AwsRole> = {
  module: moduleRole,
  members: { sdk: SDK_MEMBERS },
  unlisted: memberRole,
  named: roleNamed,
  gates: () => REACHED,
}

/** An operation of a service's, by the name AWS gives it: `s3` and `PutObject`. */
export interface ServiceOperation {
  readonly service: string
  readonly name: string
}

/** The operation a command of version 3's asks for: `PutObject` for `PutObjectCommand`. */
export function commandOperation({ source, path }: PackagePath): ServiceOperation | null {
  const service = serviceOfModule(source)
  const name = path.length === 1 ? /^([A-Z]\w*)Command$/.exec(path[0] ?? "")?.[1] : undefined
  return service === null || name === undefined ? null : { service, name }
}

/** The operation a paginator repeats: `ListObjectsV2` for `paginateListObjectsV2`. */
export function paginatedOperation({ source, path }: PackagePath): ServiceOperation | null {
  const service = serviceOfModule(source)
  const name = path.length === 1 ? /^paginate([A-Z]\w*)$/.exec(path[0] ?? "")?.[1] : undefined
  return service === null || name === undefined ? null : { service, name }
}

/** What sends an upload: `done` of version 3's, `promise` or `send` of version 2's. */
export const SENDS_UPLOAD: ReadonlySet<string> = new Set(["done", "promise", "send"])

/** What a service of either version has beside a method an operation, which sends nothing. */
const NO_OPERATION: ReadonlySet<string> = new Set([
  "createPresignedPost",
  "createSet",
  "defineService",
  "destroy",
  "from",
  "getSignedUrl",
  "getSignedUrlPromise",
  "makeRequest",
  "makeUnauthenticatedRequest",
  "on",
  "send",
  "setupRequestListeners",
  "waitFor",
])

/**
 * The operation a method of a service's asks for: `PutObject` for `s3.putObject(input)`, and
 * `ListObjectsV2` for `s3.paginateListObjectsV2(input)`. A waiter repeats one only to look.
 */
export function methodOperation(service: string, method: string): ServiceOperation | null {
  if (!/^[a-z]/.test(method) || NO_OPERATION.has(method) || WAITER.test(method)) return null
  const name = `${method.charAt(0).toUpperCase()}${method.slice(1)}`
  return { service, name: name.replace(/^Paginate(?=[A-Z])/, "") }
}

const WAITER = /^waitUntil[A-Z]/
