import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { mailEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("mail-effects-diff")

const sending = (message: string) =>
  [
    'import { Resend } from "resend"',
    "const resend = new Resend(key)",
    "export async function invite(to: string, audit: string) {",
    `  await resend.emails.send(${message})`,
    "}",
  ].join("\n")

describe("scan + diff — a message a library mails", () => {
  it("reports a recipient it gains as a logic change", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [mailEffectsPlugin] },
      "src/invite.ts",
      sending("{ to }"),
      sending("{ to, bcc: audit }"),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ id: "email.send", target: "resend.emails.send", clauses: ["bcc", "to"] }],
          },
        },
      },
    ])
  })
})
