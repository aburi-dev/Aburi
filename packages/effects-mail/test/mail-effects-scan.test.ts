import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { type EffectsRead, effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { mailEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("mail-effects")

interface Read extends Pick<EffectsRead, "declined"> {
  readonly effects: readonly string[]
}

async function read(files: Record<string, readonly string[]>, id: string): Promise<Read> {
  const lineup = { languages: [langTypescriptPlugin], effects: [mailEffectsPlugin] }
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

describe("scan — a message a library mails", () => {
  it.each<[string, readonly string[], string, string]>([
    [
      "Nodemailer",
      ['import nodemailer from "nodemailer"', "const post = nodemailer.createTransport({})"],
      "await post.sendMail({ to: id, subject: id })",
      "email.send post.sendMail nodemailer.transporter.sendMail high subject to",
    ],
    [
      "Nodemailer by its namespace",
      ['import * as nodemailer from "nodemailer"'],
      "await nodemailer.createTransport({}).sendMail(input)",
      "email.send nodemailer.createTransport.sendMail nodemailer.transporter.sendMail high *",
    ],
    [
      "Resend",
      ['import { Resend } from "resend"', "const client = new Resend(key)"],
      "await client.emails.send({ to: id, react: input }, { idempotencyKey: id })",
      "email.send client.emails.send resend.emails.send high options.idempotencyKey react to",
    ],
    [
      "Resend, many at once",
      ['import { Resend } from "resend"', "const client = new Resend(key)"],
      "await client.batch.send([{ to: id }], input)",
      "email.send client.batch.send resend.batch.send high * options.*",
    ],
    [
      "SendGrid",
      ['import sgMail from "@sendgrid/mail"'],
      "await sgMail.send({ to: id, templateId: id })",
      "email.send sgMail.send sendgrid.send high templateId to",
    ],
    [
      "Postmark",
      ['import { ServerClient } from "postmark"', "const client = new ServerClient(key)"],
      "await client.sendEmail({ To: id })",
      "email.send client.sendEmail postmark.client.sendEmail high To",
    ],
    [
      "Mailgun, after the domain",
      ['import Mailgun from "mailgun.js"', "const client = new Mailgun(FormData).client({})"],
      'await client.messages.create("example.com", { to: id })',
      "email.send client.messages.create mailgun.messages.create high to",
    ],
  ])("reads one of %s", async (_label, header, statement, effect) => {
    expect(await readBody(header, statement)).toEqual({ effects: [effect], declined: [] })
  })

  it("reads nothing a sender does but send", async () => {
    expect(
      await readBody(
        [
          'import nodemailer from "nodemailer"',
          'import sgMail from "@sendgrid/mail"',
          "const post = nodemailer.createTransport({})",
        ],
        "await post.verify()",
        "post.close()",
        "sgMail.setApiKey(id)",
      ),
    ).toEqual({ effects: [], declined: [] })
  })

  it("leaves an object of the workspace's own to what it does", async () => {
    const files = {
      "src/mail.ts": [
        'import nodemailer from "nodemailer"',
        "const post = nodemailer.createTransport({})",
        "export const mailer = { sendMail: (to: string) => post.sendMail({ to }) }",
      ],
      "src/a.ts": [
        'import { mailer } from "./mail"',
        "export const run = (to: string) => mailer.sendMail(to)",
      ],
    }
    expect(await read(files, "ts:src/a.ts#run")).toEqual({
      effects: [],
      declined: [],
    })
  })

  it("knows a sender by its type", async () => {
    const files = {
      "src/a.ts": [
        'import { MailerService } from "@nestjs-modules/mailer"',
        'import type { Transporter } from "nodemailer"',
        "export class Welcome {",
        "  constructor(private readonly mail: MailerService, private readonly raw: Transporter) {}",
        "  async run(to: string) {",
        '    await this.mail.sendMail({ to, template: "welcome" })',
        "    await this.raw.sendMail({ to })",
        "  }",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#Welcome.run")).toEqual({
      effects: [
        "email.send this.mail.sendMail nestjs.mailer.sendMail high template to",
        "email.send this.raw.sendMail nodemailer.transporter.sendMail high to",
      ],
      declined: [],
    })
  })

  it("takes one a function of the workspace gives back by its name", async () => {
    const files = {
      "src/mail.ts": [
        'import nodemailer from "nodemailer"',
        "export function connect(): unknown {",
        "  return nodemailer.createTransport({})",
        "}",
      ],
      "src/a.ts": [
        'import { connect } from "./mail"',
        "export async function run(to: string) {",
        "  const transporter = connect()",
        "  await transporter.sendMail({ to })",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#run")).toEqual({
      effects: ["email.send transporter.sendMail nodemailer.transporter.sendMail medium to"],
      declined: [],
    })
  })
})
