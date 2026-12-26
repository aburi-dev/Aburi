import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import {
  EMITTER_METHODS,
  type ImportGate,
  identifierWords,
  membersOfRole,
} from "@aburi/plugin-registry/plugin-input"

/** What an object of a library's is: the library's module, or what is reached from it. */
export type MailRole =
  | "nodemailer"
  | "nodemailer.transporter"
  | "nestjs"
  | "nestjs.mailer"
  | "resend"
  | "resend.client"
  | "resend.emails"
  | "resend.batch"
  | "resend.broadcasts"
  | "sendgrid"
  | "sendgrid.mailer"
  | "postmark"
  | "postmark.client"
  | "mailgun"
  | "mailgun.factory"
  | "mailgun.client"
  | "mailgun.messages"

interface Sender {
  /** The methods that send mail, one of any other sending none. */
  readonly methods: ReadonlySet<string>
  /** Which argument holds the message. */
  readonly message: number
  /** Which holds the options of the request that sends it, for a library that takes them. */
  readonly options: number | null
}

const sender = (methods: string, message = 0, options: number | null = null): Sender => ({
  methods: new Set(methods.split(" ")),
  message,
  options,
})

const SENDS_WITH_SENDGRID = sender("send sendMultiple")

const SENDERS: Readonly<Partial<Record<MailRole, Sender>>> = {
  "nodemailer.transporter": sender("sendMail"),
  "nestjs.mailer": sender("sendMail"),
  "resend.emails": sender("create send", 0, 1),
  "resend.batch": sender("create send", 0, 1),
  "resend.broadcasts": sender("send", 1, 2),
  sendgrid: SENDS_WITH_SENDGRID,
  "sendgrid.mailer": SENDS_WITH_SENDGRID,
  "postmark.client": sender(
    "sendEmail sendEmailBatch sendEmailBatchWithTemplates sendEmailWithTemplate",
  ),
  "mailgun.messages": sender("create", 1),
}

/** The sender a method sends mail by, or `null` for a method that sends none. */
export function senderOf(role: MailRole, method: string): Sender | null {
  const own = SENDERS[role]
  return own?.methods.has(method) === true ? own : null
}

const MODULES: ReadonlyMap<string, MailRole> = new Map<string, MailRole>([
  ["nodemailer", "nodemailer"],
  ["nodemailer/lib/mailer", "nodemailer"],
  ["@nestjs-modules/mailer", "nestjs"],
  ["resend", "resend"],
  ["@sendgrid/mail", "sendgrid"],
  ["postmark", "postmark"],
  ["mailgun.js", "mailgun"],
])

/** The packages whose exports send mail. */
export const MAIL_PACKAGES_LIST: readonly string[] = [
  "nodemailer",
  "@nestjs-modules/mailer",
  "resend",
  "@sendgrid/mail",
  "postmark",
  "mailgun.js",
]

const transporter = "nodemailer.transporter"

const MEMBERS: { readonly [R in MailRole]: Readonly<Record<string, MailRole | null>> } = {
  nodemailer: {
    // The class, of `nodemailer/lib/mailer`; the module, of `nodemailer` itself.
    default: transporter,
    Mail: transporter,
    Transporter: transporter,
    createTransport: transporter,
  },
  [transporter]: {
    ...membersOfRole(transporter, [...EMITTER_METHODS, "use"]),
    createTransport: transporter,
    sendMail: null,
  },
  nestjs: { MailerService: "nestjs.mailer" },
  "nestjs.mailer": { sendMail: null },
  resend: { Resend: "resend.client" },
  "resend.client": {
    batch: "resend.batch",
    broadcasts: "resend.broadcasts",
    emails: "resend.emails",
  },
  "resend.emails": {},
  "resend.batch": {},
  "resend.broadcasts": {},
  sendgrid: { default: "sendgrid", MailService: "sendgrid.mailer" },
  "sendgrid.mailer": {},
  postmark: { default: "postmark", Client: "postmark.client", ServerClient: "postmark.client" },
  "postmark.client": {},
  mailgun: { default: "mailgun.factory" },
  "mailgun.factory": { client: "mailgun.client" },
  "mailgun.client": { messages: "mailgun.messages" },
  "mailgun.messages": {},
}

function roleNamed(name: string): MailRole | null {
  const words = identifierWords(name)
  if (words.includes("resend")) return "resend.client"
  if (words.includes("postmark")) return "postmark.client"
  if (words.includes("sendgrid") || /^sg_?mail$/i.test(name)) return "sendgrid.mailer"
  return /^(?:mailer|smtp|transport|transporter)$/.test(words.at(-1) ?? "") ? transporter : null
}

const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])

export const MAIL: LibraryModel<MailRole> = {
  module: (source) => MODULES.get(source) ?? null,
  members: MEMBERS,
  named: roleNamed,
  gates: () => REACHED,
}
