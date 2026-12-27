# @aburi/effects-mail

Mail effect plugin for `@aburi/core`. Classifies a message a library is handed
to mail into the core `email.send` effect.

```ts
await transporter.sendMail({ to, subject, html })
// email.send `transporter.sendMail`, effects-plugin:mail:nodemailer.transporter.sendMail
// clauses `html`, `subject`, `to`
```

The clauses go into the IR beside the effect, so a recipient a message gains is
a logic change in `aburi diff`. They are the message's keys, and those of the
options Resend takes beside it (`options.idempotencyKey`), and never values.

## Libraries

| Library | Call |
|---|---|
| `nodemailer` | `sendMail` of what `createTransport` gives, or of a `Transporter` |
| `@nestjs-modules/mailer` | `sendMail` of a `MailerService` |
| `resend` | `emails.send`, `emails.create`, `batch.send`, `batch.create`, `broadcasts.send` |
| `@sendgrid/mail` | `send`, `sendMultiple` |
| `postmark` | `sendEmail`, `sendEmailWithTemplate`, `sendEmailBatch`, `sendEmailBatchWithTemplates` |
| `mailgun.js` | `messages.create(domain, message)` |

A message Amazon SES sends is
[`@aburi/effects-aws`](../effects-aws/README.md)'s.

## Senders

What the source declares places a sender at `high`: what makes it, its type, or
what an imported name holds. Where it declares nothing, a name does, at
`medium`, in a file that reaches one of the libraries: `transporter`,
`transport`, `mailer`, `smtp`, and one holding `resend`, `postmark` or
`sendgrid`.

## Known limitations

- **The messages of a list are not read**: `resend.batch.send([…])` has the
  clause `*`.

## Install

```bash
pnpm add -D @aburi/effects-mail
```

## Usage

```ts
import { mailEffectsPlugin } from "@aburi/effects-mail"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-mail"] }
```

`aburi init` lists it for a workspace that depends on one of the libraries above.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
