import type { EffectId } from "@aburi/types"

/** What a service of AWS's does, for the ones with an effect of their own. */
interface Service {
  /** The effect of each operation, by the first pattern its name matches. */
  readonly operations: readonly (readonly [RegExp, EffectId])[]
  /** The input's member that names what an operation is about. */
  readonly resource?: string
  /** The operations that run a statement, and the input's member that holds it. */
  readonly statements?: Readonly<Record<string, string>>
}

const S3_READS =
  /^(?:Get|Head|List|Select)[A-Za-z]*(?:Bucket|Multipart|Object|Part|PublicAccessBlock)/
const S3_WRITES =
  /^(?:Abort|Complete|Copy|Create|Delete|Put|Rename|Restore|Update|Upload|Write)[A-Za-z]*(?:Bucket|Multipart|Object|Part|PublicAccessBlock)|^Upload$/

// The document client's operations are the table's without `Item`: `Put` for `PutItem`.
const DYNAMODB_READS =
  /^(?:BatchGet|Get|TransactGet)(?:Items?)?$|^(?:Query|Scan|SearchVectors)$|^(?:Describe|List)[A-Z]/
const DYNAMODB_WRITES =
  /^(?:BatchWrite|Delete|Put|TransactWrite|Update)(?:Items?)?$|^StartBulkPutItems$/

const sendsMail: Service = { operations: [[/^Send[A-Z]/, "email.send"]] }

const SERVICES: ReadonlyMap<string, Service> = new Map<string, Service>([
  [
    "s3",
    {
      operations: [
        [S3_READS, "storage.read"],
        [S3_WRITES, "storage.write"],
      ],
      resource: "Bucket",
    },
  ],
  [
    "dynamodb",
    {
      operations: [
        [DYNAMODB_READS, "db.read"],
        [DYNAMODB_WRITES, "db.write"],
        [/Backup|Table|TimeToLive/, "db.migration"],
      ],
      resource: "TableName",
      statements: { ExecuteStatement: "Statement" },
    },
  ],
  [
    "rds-data",
    {
      operations: [[/^BeginTransaction$/, "db.transaction"]],
      statements: { ExecuteStatement: "sql", BatchExecuteStatement: "sql" },
    },
  ],
  ["redshift-data", { operations: [], statements: { ExecuteStatement: "Sql" } }],
  [
    "sqs",
    {
      operations: [
        [/^SendMessage(?:Batch)?$/, "queue.publish"],
        [/^ReceiveMessage$/, "queue.consume"],
      ],
      resource: "QueueUrl",
    },
  ],
  [
    "kinesis",
    {
      operations: [
        [/^PutRecords?$/, "queue.publish"],
        [/^(?:GetRecords|SubscribeToShard)$/, "queue.consume"],
      ],
      resource: "StreamName",
    },
  ],
  [
    "firehose",
    {
      operations: [[/^PutRecord(?:Batch)?$/, "queue.publish"]],
      resource: "DeliveryStreamName",
    },
  ],
  ["sns", { operations: [[/^Publish(?:Batch)?$/, "event.publish"]], resource: "TopicArn" }],
  ["eventbridge", { operations: [[/^PutEvents$/, "event.publish"]] }],
  ["ses", sendsMail],
  ["sesv2", sendsMail],
  [
    "lambda",
    {
      operations: [[/^Invoke(?:Async|WithResponseStream)?$/, "network.rpc"]],
      resource: "FunctionName",
    },
  ],
])

/** What an operation is to its service; `known` for one the service has an effect of its own for. */
export interface Operation {
  readonly effectId: EffectId
  readonly known: boolean
}

// Whatever a service does, it is asked to over HTTP.
const REQUEST: Operation = { effectId: "network.http", known: false }

export function operationOf(service: string, name: string): Operation {
  const found = SERVICES.get(service)?.operations.find(([pattern]) => pattern.test(name))
  return found === undefined ? REQUEST : { effectId: found[1], known: true }
}

export function resourceMemberOf(service: string): string | null {
  return SERVICES.get(service)?.resource ?? null
}

/** The input's member that holds the statement an operation runs, `null` for any other operation. */
export function statementMemberOf(service: string, name: string): string | null {
  const statements = SERVICES.get(service)?.statements ?? {}
  return Object.hasOwn(statements, name) ? (statements[name] ?? null) : null
}

/** What runs several statements, each its own, which no one effect can stand for. */
export const RUNS_STATEMENTS: ReadonlySet<string> = new Set([
  "dynamodb.BatchExecuteStatement",
  "dynamodb.ExecuteTransaction",
  "redshift-data.BatchExecuteStatement",
])
