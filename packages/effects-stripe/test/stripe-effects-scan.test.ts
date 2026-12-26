import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { type EffectsRead, effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { stripeEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("stripe-effects")

interface Read extends Pick<EffectsRead, "declined"> {
  readonly effects: readonly string[]
}

async function read(files: Record<string, readonly string[]>, id: string): Promise<Read> {
  const lineup = { languages: [langTypescriptPlugin], effects: [stripeEffectsPlugin] }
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

const CLIENT = ['import Stripe from "stripe"', "const client = new Stripe(key)"]

describe("scan — a call of the Stripe API", () => {
  it.each<[string, readonly string[], readonly string[]]>([
    [
      "a resource by its parameters and its options",
      ["await client.charges.create({ amount: 1 }, { idempotencyKey: id })"],
      ["network.http client.charges.create charges.create high amount idempotencyKey"],
    ],
    [
      "a resource under a namespace",
      ['await client.checkout.sessions.create({ mode: "payment", line_items: [{ price: id }] })'],
      [
        "network.http client.checkout.sessions.create checkout.sessions.create high line_items.price mode",
      ],
    ],
    [
      "a resource under a version, the first of which goes unsaid",
      ["await client.v1.customers.retrieve(id)", "await client.v2.core.events.retrieve(id)"],
      [
        "network.http client.v1.customers.retrieve customers.retrieve high",
        "network.http client.v2.core.events.retrieve v2.core.events.retrieve high",
      ],
    ],
    [
      "a list once, however it is paged",
      ["await client.customers.list({ limit: 9 }).autoPagingToArray({ limit: 99 })"],
      ["network.http client.customers.list customers.list high limit"],
    ],
    [
      "a request with no resource",
      ['await client.rawRequest("POST", "/v1/beta")'],
      ["network.http client.rawRequest rawRequest high"],
    ],
    [
      "nothing the client does itself",
      ["client.webhooks.constructEvent(id, id, id)", 'client.on("request", log)'],
      [],
    ],
    [
      "nothing a result of a call does",
      [
        "const session = await client.checkout.sessions.retrieve(id)",
        'session.metadata.order.split(",")',
      ],
      ["network.http client.checkout.sessions.retrieve checkout.sessions.retrieve high"],
    ],
  ])("reads %s", async (_label, body, effects) => {
    expect(await readBody(CLIENT, ...body)).toEqual({ effects, declined: [] })
  })

  it("knows a client by its type, and what the API gives back by its own", async () => {
    const files = {
      "src/a.ts": [
        'import type Stripe from "stripe"',
        "export class Payments {",
        "  constructor(private readonly api: Stripe) {}",
        "  async capture(intent: Stripe.PaymentIntent) {",
        '    intent.metadata.order.split(",")',
        "    await this.api.paymentIntents.capture(intent.id, { amount_to_capture: 1 })",
        "  }",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#Payments.capture")).toEqual({
      effects: [
        "network.http this.api.paymentIntents.capture paymentIntents.capture high amount_to_capture",
      ],
      declined: [],
    })
  })

  it("reads what the browser's client confirms", async () => {
    expect(
      await readBody(
        ['import { useStripe } from "@stripe/react-stripe-js"'],
        "const client = useStripe()",
        "await client.confirmPayment({ elements: id })",
        "client.elements({})",
      ),
    ).toEqual({
      effects: ["network.http client.confirmPayment confirmPayment high elements"],
      declined: [],
    })
  })

  it.each<[string, string, string]>([
    [
      "handed to a function",
      "await stripe.refunds.create({ charge: id })",
      "network.http stripe.refunds.create refunds.create medium charge",
    ],
    [
      "a service of the workspace's holds",
      "await input.stripeService.client.refunds.list()",
      "network.http input.stripeService.client.refunds.list refunds.list medium",
    ],
    [
      "a function gives in place",
      "await input.getStripe().refunds.create({ charge: id })",
      "network.http input.getStripe.refunds.create refunds.create medium charge",
    ],
  ])("takes a client %s by its name, with no import in the file", async (_label, body, effect) => {
    expect(await readBody([], "const { stripe } = input", body)).toEqual({
      effects: [effect],
      declined: [],
    })
  })

  it("leaves an element of a page of that name alone", async () => {
    expect(
      await readBody(
        [],
        'const stripe = document.createElement("div")',
        'stripe.classList.add("wide")',
        'stripe.style.setProperty("width", id)',
      ),
    ).toEqual({ effects: [], declined: [] })
  })
})
