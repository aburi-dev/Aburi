import { importEdge, makeCall } from "@aburi/test-support"
import type { CallCandidate, CallSiteRef, ImportEdge, ImportedValue } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  isLibraryCall,
  type LibraryModel,
  type LibraryObject,
  libraryCalleeOf,
  libraryReceiverOf,
  receiverMaker,
} from "../src/library-calls"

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
    [
      "what an awaited call into it gives back",
      { target: "s.end", receiverAwaitedCall: { target: "tracer.start", line: 1 } },
      [NAMED],
    ],
    [
      "what a call on an object of its type gives back",
      { target: "s.end", receiverCall: { target: "t.start", line: 1, receiverType: "Tracer" } },
      [importEdge({ source: "tel", symbols: ["Tracer"] })],
    ],
    [
      "what a call gives back that is made on what another gives back",
      {
        target: "s.end",
        receiverCall: {
          target: "a.set",
          line: 2,
          receiverAwaitedCall: { target: "tracer.start", line: 1 },
        },
      },
      [NAMED],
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
      "the name of what a workspace function promises",
      { target: "span.end", receiverAwaitedCall: { target: "openSpan", line: 1 } },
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
    [
      "a class a variable of the file holds, whatever it is called",
      { target: "span.end", receiverType: "Span", receiverTypeDeclaration: "value" },
      [DEFAULT],
    ],
  ])("leaves %s alone", (_label, call, imports) => {
    expect(isTel(call, imports)).toBe(false)
  })
})

describe("libraryReceiverOf", () => {
  const BY_GATE: LibraryModel<Role> = {
    ...TEL,
    named: (name) => TEL.named(name.toLowerCase().replace(/^open/, "")),
    gates: (name) =>
      new Set(name === "span" ? ["direct", "bound"] : ["direct", "bound", "reached"]),
  }
  const receiverIn = (
    call: Partial<CallCandidate> & { target: string },
    imports: ImportEdge[],
    model = BY_GATE,
  ) => libraryReceiverOf(makeCall(call), imports, ORIGIN, model)

  const REACHED = importEdge({
    source: "./tracing",
    symbols: ["setup"],
    upstream: new Map([["setup", ["tel"]]]),
  })
  const bound = (name: string, ...upstream: string[]) =>
    importEdge({ source: `./${name}`, symbols: [name], upstream: new Map([[name, upstream]]) })

  it.each<
    [string, Partial<CallCandidate> & { target: string }, ImportEdge[], LibraryObject<Role> | null]
  >([
    [
      "the module, for a function it exports",
      { target: "tel.isValid" },
      [DEFAULT],
      { role: "api", byName: false },
    ],
    [
      "the role a type says",
      { target: "x.end", receiverType: "Span" },
      [NAMED],
      { role: "span", byName: false },
    ],
    [
      "no role for a type the model does not name",
      { target: "x.end", receiverType: "Unknown" },
      [NAMED],
      { role: null, byName: false },
    ],
    [
      "the role a class held in a variable goes by",
      { target: "t.start", receiverType: "Tracer", receiverTypeDeclaration: "value" },
      [NAMED],
      { role: "tracer", byName: true },
    ],
    [
      "nothing for a class the file declares",
      { target: "t.start", receiverType: "Tracer", receiverTypeDeclaration: "class" },
      [NAMED],
      null,
    ],
    [
      "the role a name says",
      { target: "span.end", localHead: true },
      [NAMED],
      { role: "span", byName: true },
    ],
    [
      "the role a name says of a `const` the workspace makes",
      { target: "span.end", receiverCall: { target: "openSpan", line: 1 } },
      [NAMED],
      { role: "span", byName: true },
    ],
    [
      "the role the name of the workspace's function says, for what it gives",
      { target: "x.end", receiverCall: { target: "tracing.span", line: 1 } },
      [NAMED],
      { role: "span", byName: true },
    ],
    [
      "the role a name says where a method the model does not list gave it",
      { target: "span.end", receiverCall: { target: "tracer.open", line: 1 } },
      [NAMED],
      { role: "span", byName: true },
    ],
    [
      "nothing for a name a method gave that gives back something else",
      { target: "span.end", receiverCall: { target: "tracer.run", line: 1 } },
      [NAMED],
      null,
    ],
    [
      "the role of what a promise gives past its `catch`",
      { target: "x.end", receiverAwaitedCall: { target: "tracer.start.catch", line: 1 } },
      [NAMED],
      { role: "span", byName: false },
    ],
    [
      "nothing for what a value of another package's type gives",
      {
        target: "span.end",
        receiverCall: { target: "tracer.open", line: 1, receiverType: "Tracer" },
      },
      [NAMESPACE, importEdge({ source: "other-tel", symbols: ["Tracer"] })],
      null,
    ],
    [
      "nothing for what a value another package's function makes gives",
      {
        target: "span.end",
        receiverCall: {
          target: "tracer.start",
          line: 2,
          receiverCall: { target: "openTracer", line: 1 },
        },
      },
      [NAMESPACE, importEdge({ source: "other-tel", symbols: ["openTracer"] })],
      null,
    ],
    [
      "nothing for a name another package's function makes",
      { target: "span.end", receiverCall: { target: "openSpan", line: 1 } },
      [NAMED, importEdge({ source: "other-tel", symbols: ["openSpan"] })],
      null,
    ],
    [
      "nothing for a chain from what another package's function makes",
      {
        target: "span.set.end",
        receiverCall: {
          target: "span.set",
          line: 2,
          receiverCall: { target: "openSpan", line: 1 },
        },
      },
      [NAMED, importEdge({ source: "other-tel", symbols: ["openSpan"] })],
      null,
    ],
    [
      "the role a name says where a chain starts from an instance of a class the file holds",
      {
        target: "span.set.end",
        receiverCall: { target: "span.set", line: 2, receiverType: "OwnSpan" },
      },
      [NAMED],
      { role: "span", byName: true },
    ],
    [
      "the role a member of what the workspace's function gives in place holds",
      { target: "openTracer.start.end", dynamicReceiver: true },
      [NAMED],
      { role: "span", byName: true },
    ],
    [
      "the role a member of a name holds, by the name's type",
      { target: "s.set.end", receiverRootType: "Span" },
      [NAMED],
      { role: "span", byName: false },
    ],
    [
      "the role a member of a field holds, by the call that made the field's value",
      { target: "this.t.start.end", receiverRootCall: { target: "tel.tracer", line: 1 } },
      [NAMESPACE],
      { role: "span", byName: false },
    ],
    [
      "the role a member of a name holds, by the call the name waited for",
      { target: "t.start.end", receiverRootAwaitedCall: { target: "tel.tracer", line: 1 } },
      [NAMESPACE],
      { role: "span", byName: false },
    ],
    [
      "the role a member of a call written in place holds",
      {
        target: "tel.tracer.start.end",
        dynamicReceiver: true,
        receiverRootCall: { target: "tel.tracer", line: 1 },
      },
      [NAMESPACE],
      { role: "span", byName: false },
    ],
    [
      "the role of the name of a function whose promise is waited for in place",
      {
        target: "<computed>.start.end",
        dynamicReceiver: true,
        receiverRootAwaitedCall: { target: "openTracer", line: 1 },
      },
      [NAMED],
      { role: "span", byName: true },
    ],
    [
      "nothing for the name of another package's",
      {
        target: "<computed>.start.end",
        dynamicReceiver: true,
        receiverRootAwaitedCall: { target: "openTracer", line: 1 },
      },
      [NAMED, importEdge({ source: "other-tel", symbols: ["openTracer"] })],
      null,
    ],
    [
      "nothing for a member the role does not have",
      { target: "s.other.end", receiverRootType: "Span" },
      [NAMED],
      null,
    ],
    [
      "the role of a name imported from a module that imports the library",
      { target: "span.end", importedReceiver: true },
      [bound("span", "tel")],
      { role: "span", byName: true },
    ],
    [
      "nothing for a name another package exports",
      { target: "span.end", importedReceiver: true },
      [NAMED, importEdge({ source: "other-tel", symbols: ["span"] })],
      null,
    ],
    [
      "nothing for a name a module that does not import the library declares",
      { target: "tracer.start", importedReceiver: true },
      [bound("tracer", "elsewhere")],
      null,
    ],
    [
      "nothing for a function of the workspace's, called through a name of the library's",
      { target: "tracer.start", workspaceMember: true },
      [bound("tracer", "tel")],
      null,
    ],
    [
      "nothing for a member of another package's object, by the call that made it",
      { target: "span.inner.end", receiverRootCall: { target: "makeSpan", line: 1 } },
      [NAMED, importEdge({ source: "other-tel", symbols: ["makeSpan"] })],
      null,
    ],
    [
      "nothing for one by the type of a field",
      { target: "this.span.inner.end", receiverRootType: "OtherSpan" },
      [NAMED, importEdge({ source: "other-tel", symbols: ["OtherSpan"] })],
      null,
    ],
    [
      "nothing for what a member of one gives, called in place",
      {
        target: "span.inner.make.end",
        receiverCall: {
          target: "span.inner.make",
          line: 1,
          receiverRootCall: { target: "makeSpan", line: 1 },
        },
      },
      [NAMED, importEdge({ source: "other-tel", symbols: ["makeSpan"] })],
      null,
    ],
    [
      "the role of a member's name on another package's object, which may hold the library's",
      { target: "request.span.end", receiverRootType: "Request" },
      [NAMED, importEdge({ source: "other-http", symbols: ["Request"] })],
      { role: "span", byName: true },
    ],
    [
      "nothing for a name under a gate the model does not take it by",
      { target: "span.end", localHead: true },
      [REACHED],
      null,
    ],
    [
      "the role of a name under one it does",
      { target: "tracer.start", localHead: true },
      [REACHED],
      { role: "tracer", byName: true },
    ],
  ])("gives %s", (_label, call, imports, expected) => {
    expect(receiverIn(call, imports)).toEqual(expected)
  })

  it("reads a function of the workspace's as the library's for a model that reads wrappers", () => {
    const call = { target: "tracer.start", workspaceMember: true }
    const model: LibraryModel<Role> = { ...BY_GATE, readsWrappers: true }
    expect(receiverIn(call, [bound("tracer", "tel")], model)).toEqual({
      role: "tracer",
      byName: true,
    })
  })

  it("asks the model for the gates of a name by the method called on it", () => {
    const model: LibraryModel<Role> = {
      ...BY_GATE,
      gates: (_name, method) => new Set(method === "end" ? [null] : []),
    }
    const on = (method: string) => receiverIn({ target: `span.${method}` }, [], model)
    expect([on("end"), on("set")]).toEqual([{ role: "span", byName: true }, null])
  })

  describe("a model that says what a class's instances are", () => {
    const CLASSES: LibraryModel<Role> = {
      ...TEL,
      gates: () => new Set(["direct", "bound"]),
      instances: { tracer: "span" },
      named: (name) => (name === "Tracing" ? "tracer" : null),
    }
    const EXTENDED = { written: "Span", source: "tel", imported: "Span" }
    const TRACER: ImportedValue = {
      call: { written: "tel.tracer", source: "tel", imported: "default" },
    }

    it.each<
      [
        string,
        Partial<CallCandidate> & { target: string },
        ImportEdge[],
        LibraryObject<Role> | null,
      ]
    >([
      [
        "a class of the workspace's that extends an instance's",
        { target: "Tracing.start", inheritedFrom: EXTENDED },
        [],
        { role: "tracer", byName: false },
      ],
      [
        "an instance of such a class",
        { target: "own.end", receiverType: "Tracing", inheritedFrom: EXTENDED },
        [],
        { role: "span", byName: false },
      ],
      [
        "a class that extends another export of the library's",
        {
          target: "Tracing.start",
          inheritedFrom: { written: "Unknown", source: "tel", imported: "Unknown" },
        },
        [NAMED],
        { role: null, byName: false },
      ],
      [
        "a class that extends another package's",
        {
          target: "Tracing.start",
          inheritedFrom: { written: "Span", source: "other", imported: "Span" },
        },
        [NAMED],
        null,
      ],
      [
        "an instance of what the file holds",
        { target: "own.end", receiverType: "Held", receiverTypeValue: TRACER },
        [],
        { role: "span", byName: false },
      ],
      [
        "an instance of what an imported name holds",
        { target: "own.end", receiverType: "Held" },
        [imported("Held", TRACER, ["tel"])],
        { role: "span", byName: false },
      ],
      [
        "an instance of a variable that goes by a class's name",
        { target: "own.end", receiverType: "Tracing", receiverTypeDeclaration: "value" },
        [NAMED],
        { role: "span", byName: true },
      ],
      [
        "a method such an instance does not have",
        { target: "own.start", receiverType: "Tracing", receiverTypeDeclaration: "value" },
        [NAMED],
        null,
      ],
    ])("reads %s", (_label, call, imports, expected) => {
      expect(libraryReceiverOf(makeCall(call), imports, ORIGIN, CLASSES)).toEqual(expected)
    })

    it("reads neither a class nor an instance off a class without it", () => {
      const { instances: _, ...without } = CLASSES
      const read = (call: Partial<CallCandidate> & { target: string }) =>
        libraryReceiverOf(makeCall(call), [], ORIGIN, without)
      expect(read({ target: "Held.start", inheritedFrom: EXTENDED })).toBeNull()
      expect(
        read({ target: "own.end", receiverType: "Held", receiverTypeValue: TRACER }),
      ).toBeNull()
    })
  })

  describe("a model that says what calling an object gives", () => {
    const CALLED: LibraryModel<Role> = { ...TEL, results: { tracer: "span" } }
    const makes = { target: "tel.tracer", line: 1 }
    const givenBy = (site: Partial<CallSiteRef>): Partial<CallCandidate> & { target: string } => ({
      target: "row.end",
      receiverCall: { target: "held", line: 2, ...site },
    })
    const HELD: ImportedValue = {
      call: { written: "tel.tracer", source: "tel", imported: "default" },
    }
    const TYPES = importEdge({ source: "tel", symbols: ["Tracer", "Span"] })
    const ROWS = importEdge({
      source: "./rows",
      symbols: ["rows"],
      results: new Map([["rows", { callee: HELD, written: "held" }]]),
    })

    it.each<[string, Partial<CallCandidate> & { target: string }, ImportEdge[]]>([
      ["one declared with a type", givenBy({ calleeType: "Tracer" }), [TYPES]],
      ["one a call made", givenBy({ calleeCall: makes }), [DEFAULT]],
      ["one a call was waited for to give", givenBy({ calleeAwaitedCall: makes }), [DEFAULT]],
      ["one another module holds", givenBy({}), [imported("held", HELD, ["tel"])]],
      [
        "one in the module that holds what it gave",
        { target: "rows.end", importedReceiver: true },
        [ROWS],
      ],
    ])("reads what calling an object gives, for %s", (_label, call, imports) => {
      const read = (model: LibraryModel<Role>) =>
        libraryReceiverOf(makeCall(call), imports, ORIGIN, model)
      expect(read(CALLED)).toEqual({ role: "span", byName: false })
      expect(read(TEL)).toBeNull()
    })

    it.each<[string, Partial<CallCandidate> & { target: string }, ImportEdge[]]>([
      ["an object the model does not say it of", givenBy({ calleeType: "Span" }), [TYPES]],
      [
        "another package's object",
        givenBy({ calleeType: "Tracer" }),
        [importEdge({ source: "other", symbols: ["Tracer"] })],
      ],
      [
        "a local that goes by an import's name",
        givenBy({ localHead: true }),
        [imported("held", HELD, ["tel"])],
      ],
    ])("reads nothing of what calling %s gives", (_label, call, imports) => {
      expect(libraryReceiverOf(makeCall(call), imports, ORIGIN, CALLED)).toBeNull()
    })
  })

  it("asks the model of a member its role does not list", () => {
    const model: LibraryModel<Role> = {
      ...TEL,
      unlisted: (role, member) => (role === "span" && member === "links" ? "span" : undefined),
    }
    const target = "tel.tracer.start.links.end"
    expect(receiverIn({ target }, [NAMESPACE], model)).toEqual({ role: "span", byName: false })
    expect(receiverIn({ target }, [NAMESPACE])).toBeNull()
  })
})

describe("libraryCalleeOf", () => {
  const calleeIn = (
    call: Partial<CallCandidate> & { target: string },
    imports: ImportEdge[] = [NAMED],
    model = TEL,
  ) => libraryCalleeOf(makeCall(call), imports, ORIGIN, model)

  it.each<
    [string, Partial<CallCandidate> & { target: string }, ImportEdge[], LibraryObject<Role> | null]
  >([
    ["its type", { target: "s", calleeType: "Span" }, [NAMED], { role: "span", byName: false }],
    [
      "the call that made it",
      { target: "s", calleeCall: { target: "tracer.start", line: 1 } },
      [NAMED],
      { role: "span", byName: false },
    ],
    [
      "the call that promised it",
      { target: "s", calleeAwaitedCall: { target: "tracer.start", line: 1 } },
      [NAMED],
      { role: "span", byName: false },
    ],
    [
      "another package's function that made it",
      { target: "span", localHead: true, calleeCall: { target: "openSpan", line: 1 } },
      [NAMED, importEdge({ source: "other-tel", symbols: ["openSpan"] })],
      null,
    ],
    [
      "what an imported name holds",
      { target: "current" },
      [imported("current", { call: TRACER_START }, ["tel"])],
      { role: "span", byName: false },
    ],
    ["its name", { target: "span", localHead: true }, [NAMED], { role: "span", byName: true }],
    ["a field's name", { target: "this.span" }, [NAMED], { role: "span", byName: true }],
    ["another type", { target: "span", calleeType: "Holder" }, [NAMED], null],
    [
      "a call that gives something else",
      { target: "span", calleeCall: { target: "tracer.run", line: 1 } },
      [NAMED],
      null,
    ],
    ["a member of anything else by its name", { target: "holder.span" }, [NAMED], null],
    [
      "a method a class inherits",
      {
        target: "this.span",
        inheritedFrom: { written: "Base", source: "other", imported: "Base" },
      },
      [NAMED],
      null,
    ],
    ["a construction", { target: "span", inNew: true }, [NAMED], null],
    ["a computed member", { target: "span", dynamicReceiver: true }, [NAMED], null],
    [
      "the name of the function that gave it",
      {
        target: "span",
        dynamicReceiver: true,
        calleeCall: { target: "span", line: 1 },
      },
      [NAMED],
      { role: "span", byName: true },
    ],
    ["a name in a file that does not reach the library", { target: "span" }, [OTHER], null],
  ])("reads %s", (_label, call, imports, expected) => {
    expect(calleeIn(call, imports)).toEqual(expected)
  })

  it.each<[string, Partial<CallCandidate> & { target: string }, ImportEdge[]]>([
    [
      "`promisify` made",
      { target: "span", localHead: true, calleeCall: { target: "promisify.bind", line: 1 } },
      [NAMED, importEdge({ source: "node:util", symbols: ["promisify"] })],
    ],
    [
      "another module binds",
      { target: "span" },
      [
        imported(
          "span",
          { call: { written: "tracer.run.bind", source: "tel", imported: "tracer" } },
          ["tel"],
        ),
      ],
    ],
    [
      "another module makes with `promisify`",
      { target: "span" },
      [
        imported(
          "span",
          { call: { written: "util.promisify", source: "util", imported: "default" } },
          ["tel"],
        ),
      ],
    ],
  ])("reads a function %s by its name, where the model has gates", (_label, call, imports) => {
    const model = { ...TEL, gates: () => new Set(["direct", "bound"] as const) }
    expect(calleeIn(call, imports, model)).toEqual({ role: "span", byName: true })
  })

  it("reads a member of anything by its name for a model that says how", () => {
    const call = { target: "holder.span" }
    const reading: LibraryModel<Role> = { ...TEL, calledMember: TEL.named }
    expect(calleeIn(call, [NAMED], reading)).toEqual({ role: "span", byName: true })
    expect(calleeIn({ target: "span.holder" }, [NAMED], reading)).toBeNull()
  })

  it("reads a function's name as the model says it reads one", () => {
    const model = { ...TEL, named: () => "tracer", called: TEL.named } satisfies LibraryModel<Role>
    expect(calleeIn({ target: "span" }, [NAMED], model)).toEqual({ role: "span", byName: true })
    expect(calleeIn({ target: "buildSpan" }, [NAMED], model)).toBeNull()
  })
})

describe("receiverMaker", () => {
  const args = { argumentCount: 1, literalArgs: ["users"] }
  const makerOf = (call: Partial<CallCandidate> & { target: string }, imports: ImportEdge[] = []) =>
    receiverMaker(makeCall(call), imports, ORIGIN)
  const held = imported("users", { call: TRACER_START, args }, ["tel"])
  const given = importEdge({
    source: "./rows",
    symbols: ["rows"],
    results: new Map([["rows", { callee: { call: TRACER_START }, written: "store", args }]]),
  })

  it.each<[string, Partial<CallCandidate> & { target: string }, object | null]>([
    [
      "the call in the file",
      { target: "x.run", receiverCall: { target: "make", line: 1, args } },
      { target: "make", args },
    ],
    [
      "the awaited call",
      { target: "x.run", receiverAwaitedCall: { target: "make", line: 1 } },
      { target: "make" },
    ],
    [
      "the call before a promise's `catch`",
      {
        target: "x.run",
        receiverAwaitedCall: {
          target: "make.catch",
          line: 1,
          receiverCall: { target: "make", line: 1, args },
        },
      },
      { target: "make", args },
    ],
    [
      "the call in the module it is imported from",
      { target: "users.run" },
      { target: "tracer.start", args },
    ],
    [
      "the call of a value in the module that holds what it gave",
      { target: "rows.run" },
      { target: "store", args, localHead: true },
    ],
    ["none for a member of what is imported", { target: "users.first.run" }, null],
    ["none for a local of the name", { target: "users.run", localHead: true }, null],
    ["none for a name nothing says anything of", { target: "x.run" }, null],
  ])("gives %s", (_label, call, expected) => {
    const maker = makerOf(call, [held, given])
    if (expected === null) expect(maker).toBeNull()
    else expect(maker).toMatchObject(expected)
  })
})
