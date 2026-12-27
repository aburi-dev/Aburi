import { importEdge, makeCtx } from "@aburi/test-support"
import type { AccessCandidate } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyNodeAccess } from "../src/index"

const IMPORTS = [
  importEdge({ source: "node:process", symbols: ["env", "default as proc", "exitCode"] }),
  importEdge({ source: "./env", symbols: ["env as config"] }),
]

function classify(target: string, access: AccessCandidate["access"], unboundHead: boolean) {
  const candidate = { target, line: 1, access, ...(unboundHead ? { unboundHead } : {}) }
  return classifyNodeAccess(candidate, makeCtx({ imports: IMPORTS }))
}

describe("classifyNodeAccess", () => {
  it.each<[string, boolean, string, string]>([
    ["process.env.PORT", true, "process.env.PORT", "process.env:PORT"],
    ["process.env.PORT.length", true, "process.env.PORT", "process.env:PORT"],
    ["process.env", true, "process.env", "process.env:*"],
    ["process.env.<computed>", true, "process.env.<computed>", "process.env:*"],
    ["globalThis.process.env.PORT", true, "globalThis.process.env.PORT", "process.env:PORT"],
    ["env.PORT.length", false, "env.PORT", "process.env:PORT"],
    ["proc.env.PORT", false, "proc.env.PORT", "process.env:PORT"],
    ["import.meta.env.VITE_API", false, "import.meta.env.VITE_API", "import.meta.env:VITE_API"],
  ])("reads %s as a variable of the environment", (target, unbound, named, evidence) => {
    const variable = {
      confidence: "high",
      derivedBy: `effects-plugin:node:${evidence}`,
      target: named,
    }
    expect(classify(target, "read", unbound)).toEqual({ ...variable, effectId: "env.read" })
    expect(classify(target, "write", unbound)).toEqual({
      ...variable,
      effectId: "env.write",
      clauses: ["write"],
    })
  })

  it("reads the exit status the process is given as an exit", () => {
    expect(classify("process.exitCode", "write", true)).toEqual({
      effectId: "process.exit",
      confidence: "high",
      derivedBy: "effects-plugin:node:process.exitCode",
    })
  })

  it.each<[string, AccessCandidate["access"], boolean]>([
    ["process.exitCode", "read", true],
    ["process.argv", "read", true],
    ["import.meta.url", "read", false],
    ["window.location.href", "write", true],
    ["config.PORT", "read", false],
    ["env.PORT", "read", true],
  ])("leaves alone %s (%s)", (target, access, unbound) => {
    expect(classify(target, access, unbound)).toBeNull()
  })
})
