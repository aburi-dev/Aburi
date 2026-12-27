import { importEdge, makeCall } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, ImportedValue } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { isLibraryCall, type LibraryModel } from "../src/library-calls"

type Role = "api" | "tracer" | "span"

const TEL: LibraryModel<Role> = {
  module: (source) => (source === "tel" || source === "tel/extra" ? "api" : null),
  members: {
    api: { default: "api", tracer: "tracer", Tracer: "tracer", Span: "span", isValid: null },
    tracer: { start: "span", run: null },
    span: { set: "span", end: null },
  },
  named: (name) => (name === "span" ? "span" : name === "tracer" ? "tracer" : null),
}

const ORIGIN = { plugin: "effects-tel", filePath: "src/a.ts" }

const NAMED = importEdge({ source: "tel", symbols: ["tracer", "isValid", "Unknown", "Span"] })
const DEFAULT = importEdge({ source: "tel", symbols: ["default as tel"] })
const NAMESPACE = importEdge({ source: "tel", symbols: "*", namespaceBinding: "tel" })
const OTHER = importEdge({ source: "./span", symbols: ["Span"] })

function imported(name: string, value: ImportedValue, upstream: readonly string[]): ImportEdge {
  return importEdge({
    source: `./${name}`,
    symbols: [name],
    values: new Map([[name, value]]),
    upstream: new Map([[name, [...upstream]]]),
  })
}

const TRACER_START = { written: "tracer.start", source: "tel", imported: "tracer" }

function isTel(call: Partial<CallCandidate> & { target: string }, imports: ImportEdge[]): boolean {
  return isLibraryCall(makeCall(call), imports, ORIGIN, TEL)
}

describe("isLibraryCall", () => {
  it.each<[string, Partial<CallCandidate> & { target: string }, ImportEdge[]]>([
    ["a function a module exports", { target: "isValid" }, [NAMED]],
    ["a member of an object it exports", { target: "tracer.start" }, [NAMED]],
    ["a default import called whole", { target: "tel" }, [DEFAULT]],
    ["a namespace import called whole", { target: "tel" }, [NAMESPACE]],
    ["a chain through a namespace", { target: "tel.tracer.start.end" }, [NAMESPACE]],
    [
      "a subpath module",
      { target: "x.run" },
      [importEdge({ source: "tel/extra", symbols: ["x"] })],
    ],
    ["an export the model does not name", { target: "Unknown.run" }, [NAMED]],
    ["a receiver typed by the library", { target: "s.end", receiverType: "Span" }, [NAMED]],
    [
      "a workspace class inheriting from the library",
      {
        target: "this.start",
        receiverType: "AppTracer",
        inheritedFrom: { written: "Tracer", source: "tel", imported: "Tracer" },
      },
      [],
    ],
    [
      "what a call into it gives back",
      { target: "s.end", receiverCall: { target: "tracer.start", line: 1 } },
      [NAMED],
    ],
    [
      "what an imported name holds",
      { target: "current.end", importedReceiver: true },
      [imported("current", { call: TRACER_START }, ["tel"])],
    ],
    [
      "what a member of an imported name gives back",
      { target: "s.set", receiverCall: { target: "current.set", line: 1 } },
      [imported("current", { call: TRACER_START }, ["tel"])],
    ],
    ["a name, beside a method of what it names", { target: "span.end", localHead: true }, [NAMED]],
    ["a name, then what its member gives back", { target: "this.tracer.start.set" }, [NAMED]],
    [
      "a name the call that made the receiver is made on",
      { target: "s.end", receiverCall: { target: "this.tracer.start", line: 1 } },
      [DEFAULT],
    ],
    [
      "a name the call written as the receiver is made on",
      {
        target: "this.tracer.start.end",
        dynamicReceiver: true,
        receiverCall: { target: "this.tracer.start", line: 1 },
      },
      [DEFAULT],
    ],
    [
      "a field's name, where a workspace function initializes it",
      { target: "this.span.end", receiverCall: { target: "openSpan", line: 1 } },
      [DEFAULT],
    ],
    [
      "a name in a file that imports another name from a module that imports the library",
      { target: "span.end", localHead: true },
      [
        importEdge({
          source: "./tracing",
          symbols: ["tracer"],
          upstream: new Map([["tracer", ["tel"]]]),
        }),
      ],
    ],
  ])("reads %s as the library's", (_label, call, imports) => {
    expect(isTel(call, imports)).toBe(true)
  })

  it.each<[string, Partial<CallCandidate> & { target: string }, ImportEdge[]]>([
    ["a chain past an export the model does not name", { target: "Unknown.a.run" }, [NAMED]],
    [
      "what a member gives back that is not the library's",
      { target: "r.save", receiverCall: { target: "tracer.run", line: 1 } },
      [NAMED],
    ],
    ["a chain through such a member", { target: "tracer.run.save" }, [NAMED]],
    [
      "a name the call that made the receiver says is something else",
      { target: "span.end", receiverCall: { target: "tracer.run", line: 1 } },
      [NAMED],
    ],
    ["a name past an export the model does not name", { target: "Unknown.span.end" }, [NAMED]],
    [
      "a receiver another module's type declares",
      { target: "span.end", receiverType: "Span" },
      [OTHER],
    ],
    [
      "a receiver a type the workspace declares types",
      { target: "span.end", receiverType: "Holder" },
      [NAMED],
    ],
    [
      "what an imported name holds, from another package",
      { target: "span.end", importedReceiver: true },
      [
        imported("span", { type: { written: "Set", source: "collections", imported: "Set" } }, [
          "tel",
        ]),
      ],
    ],
    ["a name beside a method of something else", { target: "span.run" }, [NAMED]],
    ["a name in a file that does not reach the library", { target: "span.end" }, [OTHER]],
    [
      "a name imported from a module that imports the library, with no value for it",
      { target: "span.end", importedReceiver: true },
      [importEdge({ source: "./span", symbols: ["span"], upstream: new Map([["span", ["tel"]]]) })],
    ],
    [
      "a name imported from another package, in a file that imports the library",
      { target: "span.end", importedReceiver: true },
      [importEdge({ source: "other-tel", symbols: ["span"] }), NAMED],
    ],
    [
      "a namespace imported from a module that imports the library",
      { target: "span.end", importedReceiver: true },
      [
        importEdge({
          source: "./span",
          symbols: "*",
          namespaceBinding: "span",
          upstream: new Map([["*", ["tel"]]]),
        }),
      ],
    ],
    [
      "a name imported from a module that does not import the library",
      { target: "span.end", importedReceiver: true },
      [
        importEdge({
          source: "./span",
          symbols: ["span"],
          upstream: new Map([["span", ["lodash"]]]),
        }),
        NAMED,
      ],
    ],
    [
      "a name through a computed member",
      { target: "spans.at.span.end", dynamicReceiver: true },
      [NAMED],
    ],
    ["a name in a new expression", { target: "span.Child", inNew: true }, [NAMED]],
    [
      "a field's name, where the call that initializes it says it is something else",
      { target: "this.span.end", receiverCall: { target: "this.tracer.run", line: 1 } },
      [DEFAULT],
    ],
    [
      "a workspace function a name calls",
      { target: "s.end", receiverCall: { target: "this.span", line: 1 } },
      [NAMED],
    ],
    [
      "a local hiding an import of the library",
      { target: "tel.run", localHead: true },
      [NAMESPACE],
    ],
    ["a call of nothing the file imports", { target: "run" }, [NAMED]],
  ])("leaves %s alone", (_label, call, imports) => {
    expect(isTel(call, imports)).toBe(false)
  })
})
