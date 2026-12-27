# @aburi/effects-socketio

## 0.1.0

### Minor Changes

- 347a0d6: Five plugins read what a program asks another service for, where the call was a name with no effect: `@aburi/effects-supabase` (tables, storage, edge functions, users and channels), `@aburi/effects-aws` (the command a client of the AWS SDK is sent, version 2 included), `@aburi/effects-stripe` (any method of any resource), `@aburi/effects-socketio` (what a server, a room or a socket emits) and `@aburi/effects-mail` (Nodemailer, `@nestjs-modules/mailer`, Resend, SendGrid, Postmark and Mailgun). Each records the keys a call is handed, so a `delete` that loses its filter, a charge that loses its idempotency key and a message no longer kept to a room are logic changes. `aburi init` lists each for a workspace that depends on one of those packages, ahead of `effects-drizzle`, `effects-prisma` and `effects-sql`, whose rules would claim some of the same calls.
  
  `@aburi/effects-fetch` reads `got` and `ky`, their method names and the instances they extend, and records `searchParams` beside the query options it already did.
  
  The core vocabulary gains `storage.read`, `storage.write` and `email.send`.
  
  An effects plugin is told what a construction an argument is, or names, is handed (`constructionArgs`): `new PutObjectCommand({ Bucket: "a" })` for `s3.send(command)`. The call that made a receiver now says what it is a member of (`receiverRootType` and `receiverRootCall`), `receiverRootCall` names a call written in place as well, and `receiverRootAwaitedCall` the one whose promise gave what a receiver is a member of, and a model of `@aburi/plugin-registry/library-calls` may say by a function (`unlisted`) what a member it does not list gives back. There a chain that starts from what another package's function gives, or from a name of another package's type, is no longer placed by that name.
  
  A call of what the workspace declares by the path it writes, `billing.charge()` beside `import * as billing from "./billing"`, reaches an effects plugin marked `workspaceMember`, so a function of yours in a module called `stripe` is a call of yours.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`
