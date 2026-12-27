import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { type EffectsRead, effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { awsEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("aws-effects")

interface Read extends Pick<EffectsRead, "declined"> {
  readonly effects: readonly string[]
}

async function read(files: Record<string, readonly string[]>, id: string): Promise<Read> {
  const lineup = { languages: [langTypescriptPlugin], effects: [awsEffectsPlugin] }
  const { effects, declined } = await readEffects(workspace, lineup, files, id)
  return { effects: effects.map(effectLine), declined }
}

/** What a function with `body` does, beside what `header` imports and makes. */
const readBody = (header: readonly string[], ...body: readonly string[]): Promise<Read> =>
  read(
    {
      "src/a.ts": [
        ...header,
        "export async function run(id: string, input: Input) {",
        ...body,
        "}",
      ],
    },
    "ts:src/a.ts#run",
  )

describe("scan — a command a client of the AWS SDK is sent", () => {
  it.each<[command: string, client: string, input: string, effect: string]>([
    [
      "GetObject",
      "client-s3",
      '{ Bucket: "a", Key: id }',
      "storage.read s3.GetObject:a high Bucket GetObject Key",
    ],
    [
      "ListObjectsV2",
      "client-s3",
      "{ Bucket: id }",
      "storage.read s3.ListObjectsV2:* high Bucket ListObjectsV2",
    ],
    [
      "PutObject",
      "client-s3",
      '{ Bucket: "a", Key: id }',
      "storage.write s3.PutObject:a high Bucket Key PutObject",
    ],
    [
      "DeleteBucket",
      "client-s3",
      '{ Bucket: "a" }',
      "storage.write s3.DeleteBucket:a high Bucket DeleteBucket",
    ],
    [
      "PutPublicAccessBlock",
      "client-s3",
      "input",
      "storage.write s3.PutPublicAccessBlock:* high * PutPublicAccessBlock",
    ],
    [
      "GetItem",
      "client-dynamodb",
      '{ TableName: "t" }',
      "db.read dynamodb.GetItem:t high GetItem TableName",
    ],
    [
      "TransactWriteItems",
      "client-dynamodb",
      "input",
      "db.write dynamodb.TransactWriteItems:* high * TransactWriteItems",
    ],
    [
      "CreateTable",
      "client-dynamodb",
      '{ TableName: "t" }',
      "db.migration dynamodb.CreateTable:t high CreateTable TableName",
    ],
    [
      "TagResource",
      "client-dynamodb",
      "input",
      "network.http dynamodb.TagResource:* high * TagResource",
    ],
    [
      "Query",
      "lib-dynamodb",
      '{ TableName: "t", KeyConditionExpression: id }',
      "db.read dynamodb.Query:t high KeyConditionExpression Query TableName",
    ],
    [
      "Update",
      "lib-dynamodb",
      '{ TableName: "t", Key: { id } }',
      "db.write dynamodb.Update:t high Key.id TableName Update",
    ],
    [
      "SendMessage",
      "client-sqs",
      '{ QueueUrl: "q" }',
      "queue.publish sqs.SendMessage:q high QueueUrl SendMessage",
    ],
    [
      "ReceiveMessage",
      "client-sqs",
      '{ QueueUrl: "q" }',
      "queue.consume sqs.ReceiveMessage:q high QueueUrl ReceiveMessage",
    ],
    [
      "DeleteMessage",
      "client-sqs",
      '{ QueueUrl: "q" }',
      "network.http sqs.DeleteMessage:q high DeleteMessage QueueUrl",
    ],
    [
      "PutRecords",
      "client-kinesis",
      '{ StreamName: "s" }',
      "queue.publish kinesis.PutRecords:s high PutRecords StreamName",
    ],
    [
      "Publish",
      "client-sns",
      '{ TopicArn: "t" }',
      "event.publish sns.Publish:t high Publish TopicArn",
    ],
    [
      "PutEvents",
      "client-eventbridge",
      "{ Entries: [] }",
      "event.publish eventbridge.PutEvents high Entries PutEvents",
    ],
    [
      "SendEmail",
      "client-sesv2",
      "{ Destination: { ToAddresses: [id] } }",
      "email.send sesv2.SendEmail high Destination.ToAddresses SendEmail",
    ],
    [
      "Invoke",
      "client-lambda",
      '{ FunctionName: "f" }',
      "network.rpc lambda.Invoke:f high FunctionName Invoke",
    ],
    [
      "GetSecretValue",
      "client-secrets-manager",
      "{ SecretId: id }",
      "network.http secrets-manager.GetSecretValue high GetSecretValue SecretId",
    ],
  ])("reads %s of %s", async (command, client, input, effect) => {
    const [id, ...rest] = effect.split(" ")
    expect(
      await readBody(
        [`import { ${command}Command } from "@aws-sdk/${client}"`],
        `await client.send(new ${command}Command(${input}))`,
      ),
    ).toEqual({ effects: [[id, "client.send", ...rest].join(" ")], declined: [] })
  })

  it("reads a statement of PartiQL's by what it does", async () => {
    expect(
      await readBody(
        ['import { ExecuteStatementCommand } from "@aws-sdk/client-dynamodb"'],
        "await db.send(new ExecuteStatementCommand({ Statement: 'DELETE FROM \"t\" WHERE id = ?' }))",
        "await db.send(new ExecuteStatementCommand({ Statement: id }))",
      ),
    ).toEqual({
      effects: ["db.write db.send dynamodb.ExecuteStatement high ExecuteStatement delete where"],
      declined: ["db.send effects-plugin:aws:statement"],
    })
  })

  it("follows a command to the name it is held by, and to a namespace", async () => {
    expect(
      await readBody(
        ['import * as sdk from "@aws-sdk/client-s3"'],
        'const command = new sdk.PutObjectCommand({ Bucket: "a" })',
        "await client.send(command, { abortSignal })",
      ),
    ).toEqual({
      effects: ["storage.write client.send s3.PutObject:a high Bucket PutObject"],
      declined: [],
    })
  })

  it("declines a command it cannot see on a client that is the SDK's, and no other `send`", async () => {
    expect(
      await readBody(
        ['import { S3Client } from "@aws-sdk/client-s3"', "const s3 = new S3Client({})"],
        "await s3.send(input)",
        "await socket.send(input)",
        "s3.destroy()",
      ),
    ).toEqual({ effects: [], declined: ["s3.send effects-plugin:aws:command"] })
  })
})

describe("scan — a call of the AWS SDK's with no command", () => {
  it.each<[string, readonly string[], readonly string[], readonly string[]]>([
    [
      "a method of a whole client",
      ['import { S3 } from "@aws-sdk/client-s3"', "const s3 = new S3({})"],
      ['await s3.putObject({ Bucket: "a" })', "await s3.config.region()"],
      ["storage.write s3.putObject s3.PutObject:a high Bucket PutObject"],
    ],
    [
      "a method of the document client",
      [
        'import { DynamoDBClient } from "@aws-sdk/client-dynamodb"',
        'import { DynamoDBDocument } from "@aws-sdk/lib-dynamodb"',
        "const docs = DynamoDBDocument.from(new DynamoDBClient({}))",
      ],
      ['await docs.delete({ TableName: "t", Key: { id } })'],
      ["db.write docs.delete dynamodb.Delete:t high Delete Key.id TableName"],
    ],
    [
      "a paginator",
      ['import { paginateScan } from "@aws-sdk/lib-dynamodb"'],
      ['for await (const page of paginateScan({ client }, { TableName: "t" })) use(page)'],
      ["db.read paginateScan dynamodb.Scan:t high Scan TableName"],
    ],
    [
      "a managed upload",
      ['import { Upload } from "@aws-sdk/lib-storage"'],
      ["const upload = new Upload({ client, params: input })", "await upload.done()"],
      ["storage.write upload.done s3.Upload:* high Upload"],
    ],
    [
      "a managed upload of version 2",
      ['import AWS from "aws-sdk"', 'import S3 from "aws-sdk/clients/s3"'],
      [
        "const upload = new AWS.S3.ManagedUpload({ params: input })",
        "upload.abort()",
        "await upload.promise()",
        "new S3.ManagedUpload({ params: input }).send(done)",
      ],
      [
        "storage.write upload.promise s3.Upload:* high Upload",
        "storage.write <computed>.send s3.Upload:* high * Upload",
      ],
    ],
    [
      "a paginator of a whole client, and no waiter",
      ['import { S3 } from "@aws-sdk/client-s3"', "const s3 = new S3({})"],
      [
        's3.paginateListObjectsV2({ Bucket: "a" })',
        's3.waitUntilObjectExists({ Bucket: "a" }, 10)',
      ],
      ["storage.read s3.paginateListObjectsV2 s3.ListObjectsV2:a high Bucket ListObjectsV2"],
    ],
    [
      "none of version 2's helpers, which convert what an operation gives",
      ['import AWS from "aws-sdk"'],
      ["AWS.DynamoDB.Converter.unmarshall(input)"],
      [],
    ],
    [
      "a URL signed for a browser, which sends nothing",
      [
        'import { GetObjectCommand } from "@aws-sdk/client-s3"',
        'import { getSignedUrl } from "@aws-sdk/s3-request-presigner"',
      ],
      ['await getSignedUrl(client, new GetObjectCommand({ Bucket: "a" }))'],
      [],
    ],
  ])("reads %s", async (_label, header, body, effects) => {
    expect(await readBody(header, ...body)).toEqual({ effects, declined: [] })
  })

  it("reads version 2, whole and by the module of one service", async () => {
    const files = {
      "src/a.js": [
        'const AWS = require("aws-sdk")',
        'const S3 = require("aws-sdk/clients/s3")',
        'const StepFunctions = require("aws-sdk/clients/stepfunctions")',
        "const s3 = new S3()",
        "const table = new AWS.DynamoDB.DocumentClient()",
        "exports.run = async (id) => {",
        '  await s3.upload({ Bucket: "a" }).promise()',
        '  s3.getSignedUrl("getObject", { Bucket: "a" })',
        '  await table.get({ TableName: "t" }).promise()',
        '  await new AWS.SQS().sendMessage({ QueueUrl: "q" }).promise()',
        "  await new AWS.SecretsManager().getSecretValue({ SecretId: id }).promise()",
        "  await new StepFunctions().startExecution({ input: id }).promise()",
        "  await new AWS.SharedIniFileCredentials().refreshPromise()",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.js#exports.run")).toEqual({
      effects: [
        "storage.write s3.upload s3.Upload:a high Bucket Upload",
        "db.read table.get dynamodb.Get:t high Get TableName",
        "queue.publish <computed>.sendMessage sqs.SendMessage:q high QueueUrl SendMessage",
        "network.http <computed>.getSecretValue secretsmanager.GetSecretValue high GetSecretValue SecretId",
        "network.http <computed>.startExecution stepfunctions.StartExecution high StartExecution input",
      ],
      declined: [],
    })
  })

  it("reads no operation off what one gives back, by its type", async () => {
    const files = {
      "src/a.ts": [
        'import type { GetObjectCommandOutput, S3 } from "@aws-sdk/client-s3"',
        "export const run = (got: GetObjectCommandOutput, s3: S3) =>",
        "  [got.Body.transformToString(), s3.config.region.toString()]",
      ],
    }
    expect(await read(files, "ts:src/a.ts#run")).toEqual({ effects: [], declined: [] })
  })

  it("takes a client by its name for the operations a service is known by", async () => {
    const files = {
      "src/s3.ts": [
        'import { S3 } from "@aws-sdk/client-s3"',
        "export function makeS3(): unknown {",
        "  return new S3({})",
        "}",
      ],
      "src/a.ts": [
        'import { makeS3 } from "./s3"',
        "export async function run(id: string) {",
        "  const s3Client = makeS3()",
        '  await s3Client.deleteObject({ Bucket: "a" })',
        "  await s3Client.describe(id)",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#run")).toEqual({
      effects: ["storage.write s3Client.deleteObject s3.DeleteObject:a medium Bucket DeleteObject"],
      declined: [],
    })
  })
})
