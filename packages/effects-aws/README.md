# @aburi/effects-aws

AWS SDK effect plugin for `@aburi/core`. Classifies what a call of the AWS SDK
for JavaScript asks a service for: the command a client of version 3 is sent,
a method of a whole client, and version 2.

```ts
await s3.send(new PutObjectCommand({ Bucket: "exports", Key: key, Body: body }))
// storage.write `s3.send`, effects-plugin:aws:s3.PutObject:exports
// clauses `Body`, `Bucket`, `Key`, `PutObject`
await docs.send(new QueryCommand({ TableName: "orders", KeyConditionExpression: key }))
// db.read `docs.send`, effects-plugin:aws:dynamodb.Query:orders
```

The clauses go into the IR beside the effect, so a `PutCommand` that loses its
`ConditionExpression`, and one that becomes a `DeleteCommand`, are each a logic
change in `aburi diff`. They are names and never values.

## Operations

| Service | Operations | Effect |
|---|---|---|
| S3 | `Get…`, `Head…`, `List…`, `Select…`; every other of a bucket, an object or an upload | `storage.read`; `storage.write` |
| DynamoDB and its document client | reads of items, `Describe…` and `List…`; writes of items; what changes a table or a backup | `db.read`; `db.write`; `db.migration` |
| RDS Data, Redshift Data | a statement, by its first keyword; `BeginTransaction` | the statement's; `db.transaction` |
| SQS, Kinesis, Firehose | what sends a message or a record; what receives one | `queue.publish`; `queue.consume` |
| SNS, EventBridge | `Publish`, `PublishBatch`, `PutEvents` | `event.publish` |
| SES | `Send…` | `email.send` |
| Lambda | `Invoke`, `InvokeAsync`, `InvokeWithResponseStream` | `network.rpc` |
| any other, and any other operation of these | | `network.http` |

`derivedBy` ends in the bucket, the table, the queue, the stream, the topic or
the function the input names, and in `*` where the source does not spell it.

## Calls

A command is read off its construction, in place or held by a `const`
(`const command = new PutObjectCommand(…)`), so the client that sends it needs
no declaration, and the effect is `high`. So is a method of a client the source
declares: `new S3({}).putObject(…)`, `DynamoDBDocument.from(client).put(…)`,
version 2's `new AWS.S3().upload(…)`, a paginator (`paginateScan(…)`) and
`new Upload(…).done()` of `@aws-sdk/lib-storage`. A client told by its name
alone (`s3`, `sqsClient`, `docClient`), in a file that reaches the SDK, is
`medium`.

`send` of a client the source declares, handed a command it does not show, is
declined, and `aburi explain` lists it as `effects-plugin:aws:command`; so is a
statement whose text does not say what it does, as
`effects-plugin:aws:statement`. A signed URL sends nothing.

## Known limitations

- **A command a function builds is not read**, unless the client is declared,
  where it is declined.
- **What an `Upload` was made with is no clause** of its `done()`.

## Install

```bash
pnpm add -D @aburi/effects-aws
```

## Usage

```ts
import { awsEffectsPlugin } from "@aburi/effects-aws"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-aws"] }
```

`aburi init` lists it for a workspace that depends on `aws-sdk`,
`@aws-sdk/lib-dynamodb`, `@aws-sdk/lib-storage` or any `@aws-sdk/client-*`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
