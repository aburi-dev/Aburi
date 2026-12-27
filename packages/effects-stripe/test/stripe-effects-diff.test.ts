import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { stripeEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("stripe-effects-diff")

const charging = (options: string) =>
  [
    'import Stripe from "stripe"',
    "const stripe = new Stripe(key)",
    "export async function charge(order: string) {",
    `  await stripe.charges.create({ amount: 1 }${options})`,
    "}",
  ].join("\n")

describe("scan + diff — a call of the Stripe API", () => {
  it.each([
    ["an idempotency key", ", { idempotencyKey: order }"],
    ["options the call does not spell", ", options"],
  ])("reports %s it loses as a logic change", async (_label, options) => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [stripeEffectsPlugin] },
      "src/charge.ts",
      charging(options),
      charging(""),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [
              { id: "network.http", target: "stripe.charges.create", clauses: ["amount"] },
            ],
          },
        },
      },
    ])
  })
})
