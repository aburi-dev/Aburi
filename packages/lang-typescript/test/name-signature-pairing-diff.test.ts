import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { diffOfMove, pairingOutcome } from "./fixtures/scan"

const workspace = useScratchWorkspace("name-signature-pairing")

const accountService = (member: string, params: string, guard: string, call: string) =>
  [
    "export class AccountService {",
    `  ${member}(${params}): Account {`,
    `    if (${guard}) throw new Error("name")`,
    `    return build(${call})`,
    "  }",
    "}",
    "",
  ].join("\n")

const BASE = {
  "src/old.ts": accountService(
    "createUserAccount",
    "a: string, b: number, c: Date, d: boolean",
    "!a",
    "a, b, c, d",
  ),
}

describe("diff — pairing a method renamed and moved file on its name and signature", () => {
  it.each([
    [
      "one of four parameters retyped, scoring exactly the threshold",
      "a: string, b: number, c: Date, d: Options",
      [
        "moved+changed AccountService -> AccountService (logic-fingerprint+name-disambiguation)",
        "moved+changed AccountService.createUserAccount -> AccountService.createUserAccountRecord (name-signature)",
      ],
    ],
    [
      "two of four parameters retyped, scoring below it",
      "a: string, b: number, c: Instant, d: Options",
      [
        "added AccountService.createUserAccountRecord",
        "moved+changed AccountService -> AccountService (logic-fingerprint+name-disambiguation)",
        "removed AccountService.createUserAccount",
      ],
    ],
  ])(
    "settles a three-token member that gained a fourth, with %s",
    async (_, headParams, expected) => {
      const diff = await diffOfMove(workspace, BASE, {
        "src/new.ts": accountService(
          "createUserAccountRecord",
          headParams,
          "!a || b < 0",
          "a, b, c, d.flag",
        ),
      })
      expect(pairingOutcome(diff)).toEqual(expected)
    },
  )
})

describe("diff — pairing functions moved into a shared module and adjusted on the way", () => {
  const route = (guard: string, dir: string) => (name: string) =>
    [
      `export function ${name}(segments: string[], base: number${dir}): number | null {`,
      `  if (segments[base] === ${guard}) return base + 1`,
      "  return null",
      "}",
    ].join("\n")
  const fail = (guard: string) =>
    [
      "export function fail(message: string): void {",
      `  if (${guard}) return`,
      "  process.exitCode = 1",
      "}",
    ].join("\n")
  const module = (guard: string, routeGuard: string, dir: string) =>
    [fail(guard), route(routeGuard, dir)("routeStart"), route(routeGuard, dir)("routeStartIndex")]
      .join("\n\n")
      .concat("\n")
  const main = (from: string, dir: string) =>
    [
      `import { fail, routeStart, routeStartIndex } from "./${from}"`,
      "",
      "export function resolve(segments: string[]): number {",
      `  const start = routeStart(segments, 0${dir}) ?? routeStartIndex(segments, 0${dir})`,
      '  if (start === null) fail("no app directory")',
      "  return start",
      "}",
      "",
    ].join("\n")

  it("pairs each, a one-word name through the callers that followed it", async () => {
    const diff = await diffOfMove(
      workspace,
      {
        "src/route.ts": module("message.length === 0", '"app"', ""),
        "src/main.ts": main("route", ""),
      },
      {
        "src/shared.ts": module('message.trim() === ""', "dir", ", dir: string"),
        "src/main.ts": main("shared", ', "app"'),
      },
    )

    expect(pairingOutcome(diff)).toEqual([
      "changed resolve -> resolve",
      "moved+changed fail -> fail (name-signature)",
      "moved+changed routeStart -> routeStart (name-signature)",
      "moved+changed routeStartIndex -> routeStartIndex (name-signature)",
    ])
  })
})
