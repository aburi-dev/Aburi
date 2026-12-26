import { makeCall } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { extractOneSymbol, stubEffectsPlugin, stubFrameworkPlugin } from "../fixtures/plugins"

const DECOMPOSED = "Cafe\u0301"

async function callsOf(file: Parameters<typeof extractOneSymbol>[0]) {
  return (await extractOneSymbol(file)).symbols[0]?.calls
}

describe("runFilePipeline — the references a body passes", () => {
  it("follow the calls of their line, in NFC, marked as passed", async () => {
    const calls = await callsOf({
      body: {
        rules: [],
        calls: [makeCall({ target: "xs.map", line: 3 }), makeCall({ target: "done", line: 4 })],
        passed: [{ target: DECOMPOSED, line: 3 }],
      },
    })

    expect(calls).toEqual([
      { target: "xs.map", line: 3, resolved: null },
      { target: DECOMPOSED.normalize("NFC"), line: 3, resolved: null, passed: true },
      { target: "done", line: 4, resolved: null },
    ])
  })

  it("add nothing to a call their line already makes of the name, nor a second of their own", async () => {
    const calls = await callsOf({
      body: {
        rules: [],
        calls: [makeCall({ target: "save", line: 3 })],
        passed: [
          { target: "save", line: 3 },
          { target: "save", line: 4 },
          { target: "save", line: 4 },
        ],
      },
    })

    expect(calls).toEqual([
      { target: "save", line: 3, resolved: null },
      { target: "save", line: 4, resolved: null, passed: true },
    ])
  })

  it("add nothing to the call a framework reads of the name on their line", async () => {
    const calls = await callsOf({
      body: { rules: [], calls: [], passed: [{ target: "handler", line: 2 }] },
      frameworks: [
        stubFrameworkPlugin("framework-route", {
          classifySymbol: () => ({
            derivedBy: "framework-route:hit",
            calls: [{ target: "handler", line: 2 }],
          }),
        }),
      ],
    })

    expect(calls).toEqual([{ target: "handler", line: 2, resolved: null }])
  })

  it("are no call an effect plugin is asked about", async () => {
    const asked: string[] = []
    const effects = stubEffectsPlugin("effects-any", (call) => {
      asked.push(call.target)
      return null
    })

    await extractOneSymbol({
      effects: [effects],
      body: {
        rules: [],
        calls: [makeCall({ target: "xs.map", line: 3 })],
        passed: [{ target: "db.save", line: 3 }],
      },
    })

    expect(asked).toEqual(["xs.map"])
  })
})
