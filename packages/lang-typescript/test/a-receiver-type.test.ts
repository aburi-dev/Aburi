import { describe, expect, it } from "vitest"
import { readCall } from "../src/callee"
import { classOf, parseSource, requireTree, walkOf } from "./fixtures/ctx"

async function receiverTypeOfCall(
  source: string,
  id: string,
  matches: (target: string) => boolean,
  path = "src/a.ts",
): Promise<string | undefined> {
  const { calls: made } = await walkOf(source, `ts:${path}#${id}`, path)
  const calls = made.filter((c) => matches(c.target))
  expect(calls).toHaveLength(1)
  return calls[0]?.receiverType
}

const emitReceiverType = (source: string, id: string, path?: string): Promise<string | undefined> =>
  receiverTypeOfCall(source, id, (target) => /\.emit!*$/u.test(target), path)

const thisReceiverType = (source: string, id: string): Promise<string | undefined> =>
  receiverTypeOfCall(source, id, (target) => target.replaceAll("!", "") === "this.n")

describe("a call through a field of `this` carries the type the class declares the field with", () => {
  it.each([
    [
      "a constructor parameter property",
      classOf(
        "  constructor(private readonly events: EventEmitter2) {}",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a parameter property beside others",
      classOf(
        "  constructor(private readonly prisma: PrismaClient, private readonly events: EventEmitter2) {}",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a parameter property marked only `readonly`",
      classOf(
        "  constructor(readonly events: EventEmitter2) {}",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a parameter property marked only `override`",
      [
        "export class C extends Base {",
        "  constructor(override events: EventEmitter2) { super() }",
        '  m() { this.events.emit("a") }',
        "}",
      ].join("\n"),
      "C.m",
      "EventEmitter2",
    ],
    [
      "an optional parameter property behind a decorator",
      classOf(
        "  constructor(@Optional() private readonly events?: EventEmitter2) {}",
        '  m() { this.events?.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a typed field",
      classOf("  private events: EventEmitter2", '  m() { this.events.emit("a") }'),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a field declared after a constructor parameter of its name that is not a property",
      classOf(
        "  constructor(events: EventEmitter2) { this.events = events }",
        "  private events: Bus",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
      "Bus",
    ],
    [
      "a `#`-private field",
      classOf("  #events: EventEmitter2", '  m() { this.#events.emit("a") }'),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a static field, from a static method",
      classOf("  static events: EventEmitter2", '  static m() { this.events.emit("a") }'),
      "C::m",
      "EventEmitter2",
    ],
    [
      "a static field, from the class's static block, which the class walks",
      classOf("  static events: EventEmitter2", '  static { this.events.emit("a") }'),
      "C",
      "EventEmitter2",
    ],
    [
      "a type written through a namespace",
      classOf("  events: ee.EventEmitter2", '  m() { this.events.emit("a") }'),
      "C.m",
      "ee.EventEmitter2",
    ],
    [
      "a namespaced type spelled with a space and a comment around the dot",
      classOf("  events: ee . /* c */ EventEmitter2", '  m() { this.events.emit("a") }'),
      "C.m",
      "ee.EventEmitter2",
    ],
    [
      "a generic type, without its arguments",
      classOf("  events: Emitter<Payload>", '  m() { this.events.emit("a") }'),
      "C.m",
      "Emitter",
    ],
    [
      "a type that may be null or undefined",
      classOf(
        "  events: EventEmitter2 | null | undefined = null",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a getter",
      classOf("  events: EventEmitter2", '  get g() { return this.events.emit("a") }'),
      "C.g",
      "EventEmitter2",
    ],
    [
      "a setter",
      classOf("  events: EventEmitter2", "  set s(v: string) { this.events.emit(v) }"),
      "C.s",
      "EventEmitter2",
    ],
    [
      "a generator method",
      classOf("  events: EventEmitter2", '  *m() { this.events.emit("a") }'),
      "C.m",
      "EventEmitter2",
    ],
    [
      "an arrow inside the method, which keeps its `this`",
      classOf(
        "  constructor(private events: EventEmitter2) {}",
        '  m() { return () => this.events.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a field holding an arrow",
      classOf(
        "  constructor(private events: EventEmitter2) {}",
        '  m = () => this.events.emit("a")',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a parameter default",
      classOf(
        "  constructor(private events: EventEmitter2) {}",
        '  m(sent = this.events.emit("a")) { return sent }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a class nested in the method, whose own field it is",
      classOf(
        "  constructor(private events: EventEmitter2) {}",
        '  m() { return class { events!: Bus; n() { this.events.emit("a") } } }',
      ),
      "C.m",
      "Bus",
    ],
    [
      "the computed key of a class nested in the method, which the method's `this` evaluates",
      classOf("  events: EventEmitter2", '  m() { return class { [this.events.emit("a")]() {} } }'),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a member decorator of a class nested in the method",
      classOf(
        "  events: EventEmitter2",
        '  m() { return class { @D(this.events.emit("a")) n() {} } }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a parameter decorator of a class nested in the method",
      classOf(
        "  events: EventEmitter2",
        '  m() { return class { n(@D(this.events.emit("a")) x: string) {} } }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a generic class, whose type parameter names another type",
      [
        "export class C<Payload> {",
        "  constructor(private events: EventEmitter2) {}",
        '  m() { this.events.emit("a") }',
        "}",
      ].join("\n"),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a class the module declares beside it",
      [
        "export class Bus {}",
        "export class C {",
        "  events!: Bus",
        '  m() { this.events.emit("a") }',
        "}",
      ].join("\n"),
      "C.m",
      "Bus",
    ],
    [
      "a class in a namespace that declares no type of the name",
      [
        "export namespace N {",
        "  export class Bus {}",
        "  export class C {",
        "    constructor(private events: EventEmitter2) {}",
        '    m() { this.events.emit("a") }',
        "  }",
        "}",
      ].join("\n"),
      "N.C.m",
      "EventEmitter2",
    ],
    [
      "a `readonly` field constructed from a class",
      classOf("  private readonly events = new EventEmitter2()", '  m() { this.events.emit("a") }'),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a `readonly` field constructed from a namespace's generic class",
      classOf(
        "  readonly #events = new ee.EventEmitter2<Payload>()",
        '  m() { this.#events.emit("a") }',
      ),
      "C.m",
      "ee.EventEmitter2",
    ],
    [
      "a field constructed from a class and assigned again",
      classOf(
        "  private events = new EventEmitter2()",
        "  reset() { this.events = make() }",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a static field constructed from a class",
      classOf("  static events = new EventEmitter2()", '  static m() { this.events.emit("a") }'),
      "C::m",
      "EventEmitter2",
    ],
    [
      "a parameter property whose default is constructed from a class",
      classOf(
        "  constructor(private events = new EventEmitter2()) {}",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
      "EventEmitter2",
    ],
    [
      "an optional field behind a non-null assertion",
      classOf("  events?: EventEmitter2", '  m() { this.events!!.emit("a") }'),
      "C.m",
      "EventEmitter2",
    ],
    [
      "a member called behind a non-null assertion",
      classOf("  events: EventEmitter2", '  m() { this.events.emit!("a") }'),
      "C.m",
      "EventEmitter2",
    ],
  ])("reads %s", async (_label, source, id, type) => {
    expect(await emitReceiverType(source, id)).toBe(type)
  })
})

describe("a call through `this` carries no type where the class does not declare one", () => {
  it.each([
    [
      "a field holding a call's result",
      classOf("  readonly events = make()", '  m() { this.events.emit("a") }'),
      "C.m",
    ],
    [
      "a field only a method gives an instance of a class",
      classOf(
        "  events",
        "  open() { this.events = new EventEmitter2() }",
        '  m() { this.events.emit("a") }',
      ),
      "C.m",
    ],
    [
      "a field constructed from a class a scope around the class binds",
      [
        "export function f(EventEmitter2: any) {",
        "  return class {",
        "    events = new EventEmitter2()",
        '    m() { this.events.emit("a") }',
        "  }",
        "}",
      ].join("\n"),
      "f",
    ],
    [
      "a type that is not a name",
      classOf("  events: () => EventEmitter2", '  m() { this.events.emit("a") }'),
      "C.m",
    ],
    [
      "a union of two types",
      classOf("  events: EventEmitter2 | Bus", '  m() { this.events.emit("a") }'),
      "C.m",
    ],
    [
      "an instance field, from a static method",
      classOf("  events: EventEmitter2", '  static m() { this.events.emit("a") }'),
      "C::m",
    ],
    [
      "a static field, from an instance method",
      classOf("  static events: EventEmitter2", '  m() { this.events.emit("a") }'),
      "C.m",
    ],
    [
      "a field a base class declares",
      'export class C extends Base {\n  m() { this.events.emit("a") }\n}',
      "C.m",
    ],
    [
      "a field a base class declares, beside the parameter properties the class does",
      [
        "export class C extends Base {",
        "  constructor(private readonly prisma: PrismaClient, private readonly events: EventEmitter2) { super() }",
        '  m() { this.socket.emit("a") }',
        "}",
      ].join("\n"),
      "C.m",
    ],
    [
      "a `function` inside the method, which has a `this` of its own",
      classOf(
        "  constructor(private events: EventEmitter2) {}",
        '  m() { return function () { this.events.emit("a") } }',
      ),
      "C.m",
    ],
    [
      "a function declared inside the method",
      classOf(
        "  events: EventEmitter2",
        '  m() { function f() { this.events.emit("a") } return f }',
      ),
      "C.m",
    ],
    [
      "a generator function inside the method",
      classOf("  events: EventEmitter2", '  m() { return function* () { this.events.emit("a") } }'),
      "C.m",
    ],
    [
      "an object literal's method inside the method",
      classOf("  events: EventEmitter2", '  m() { return { n() { this.events.emit("a") } } }'),
      "C.m",
    ],
    [
      "a parameter decorator, which the class evaluates outside the method",
      classOf(
        "  constructor(private events: EventEmitter2) {}",
        '  m(@D(this.events.emit("a")) x: string) {}',
      ),
      "C",
    ],
    [
      "a computed key, which the class evaluates outside the member",
      classOf("  events: EventEmitter2", '  [this.events.emit("a")]() {}'),
      "C",
    ],
    [
      "a member decorator, which the class evaluates outside the member",
      classOf("  events: EventEmitter2", '  @D(this.events.emit("a")) n() {}'),
      "C",
    ],
    ["a member of a field", classOf("  events: Hub", "  m() { this.events.bus.emit() }"), "C.m"],
    [
      "a method whose `this` parameter declares another type",
      classOf("  events: EventEmitter2", '  m(this: Other) { this.events.emit("a") }'),
      "C.m",
    ],
    [
      "a type parameter of the class",
      [
        "export class C<Events> {",
        "  constructor(private events: Events) {}",
        '  m() { this.events.emit("a") }',
        "}",
      ].join("\n"),
      "C.m",
    ],
    [
      "a type parameter of the method a class is nested in",
      classOf('  m<Bus>() { return class { events!: Bus; n() { this.events.emit("a") } } }'),
      "C.m",
    ],
    [
      "a type parameter of the function a class is declared in",
      'export function f<Bus>() { return class { events!: Bus; n() { this.events.emit("a") } } }',
      "f",
    ],
    [
      "the name of the class expression itself",
      'export const make = () => class Bus { events!: Bus; n() { this.events.emit("a") } }',
      "make",
    ],
    [
      "a class the enclosing function declares",
      'export function f() { class Bus {} return class { events!: Bus; n() { this.events.emit("a") } } }',
      "f",
    ],
    [
      "a class a `switch` case declares",
      'export function f(k: number) { switch (k) { case 1: class Bus {} return class { events!: Bus; n() { this.events.emit("a") } } } }',
      "f",
    ],
    [
      "a class the enclosing namespace declares",
      [
        "export namespace N {",
        "  export class EventEmitter2 {}",
        "  export class C {",
        "    constructor(private events: EventEmitter2) {}",
        '    m() { this.events.emit("a") }',
        "  }",
        "}",
      ].join("\n"),
      "N.C.m",
    ],
    [
      "a namespace an enclosing one declares, which a dotted type goes through",
      [
        "export namespace N {",
        "  declare namespace ee { class EventEmitter2 {} }",
        "  export class C {",
        "    constructor(private events: ee.EventEmitter2) {}",
        '    m() { this.events.emit("a") }',
        "  }",
        "}",
      ].join("\n"),
      "N.C.m",
    ],
    [
      "an import alias of the enclosing namespace",
      [
        "export namespace N {",
        "  import EventEmitter2 = lib.Bus",
        "  export class C {",
        "    constructor(private events: EventEmitter2) {}",
        '    m() { this.events.emit("a") }',
        "  }",
        "}",
      ].join("\n"),
      "N.C.m",
    ],
  ])("reads nothing from %s", async (_label, source, id) => {
    expect(await emitReceiverType(source, id)).toBeUndefined()
  })
})

describe("a call through a name carries the type the name is declared with", () => {
  // A typed name around the call, which a declaration nearer it must hide.
  const outer = (body: string) => `export function f(events: EventEmitter2) { ${body} }`

  it.each([
    ["a parameter", "export function f(events: EventEmitter2) { events.emit() }", "f"],
    ["an optional parameter", "export function f(events?: EventEmitter2) { events?.emit() }", "f"],
    [
      "a parameter that may be undefined",
      "export function f(events: EventEmitter2 | undefined) { events.emit() }",
      "f",
    ],
    ["an arrow's parameter", "export const f = (events: EventEmitter2) => events.emit()", "f"],
    ["a method's parameter", classOf("  m(events: EventEmitter2) { events.emit() }"), "C.m"],
    [
      "a parameter read in a closure",
      "export function f(events: EventEmitter2) { return () => events.emit() }",
      "f",
    ],
    [
      "an annotated `const`",
      "export function f() { const events: EventEmitter2 = make(); events.emit() }",
      "f",
    ],
    [
      "a `let` constructed from the class and assigned again",
      "export function f() { let events = new EventEmitter2(); events = make(); events.emit() }",
      "f",
    ],
    [
      "a `var` constructed from the class",
      "export function f() { var events = new EventEmitter2(); events.emit() }",
      "f",
    ],
    [
      "an annotated `let` assigned later",
      "export function f() { let events: EventEmitter2 | null = null; events = make(); events.emit() }",
      "f",
    ],
    [
      "a `var` a block of the function declares",
      "export function f(on: boolean) { if (on) { var events: EventEmitter2 = make() } events.emit() }",
      "f",
    ],
    [
      "a `const` constructed from the class",
      "export function f() { const events = new EventEmitter2(); events.emit() }",
      "f",
    ],
    [
      "a `const` of the module, read in a function",
      "const events = new EventEmitter2()\nexport function f() { events.emit() }",
      "f",
    ],
    [
      "a module `const` an assignment constructs",
      "const events = module.exports = new EventEmitter2()\nexport function f() { events.emit() }",
      "f",
    ],
    [
      "an ambient `const` of the module",
      "declare const events: EventEmitter2\nexport function f() { events.emit() }",
      "f",
    ],
    [
      "a parameter that shadows a `const` of the module",
      "const events = new Bus()\nexport function f(events: EventEmitter2) { events.emit() }",
      "f",
    ],
    [
      "a `const` a `switch` case declares",
      "export function f(k: number) { switch (k) { case 1: const events = new EventEmitter2(); events.emit() } }",
      "f",
    ],
    [
      "a `const` a `for` loop's head declares",
      "export function f() { for (const events = new EventEmitter2(); go(); ) events.emit() }",
      "f",
    ],
    [
      "a `var` a namespace declares",
      "export namespace N {\n  var events: EventEmitter2\n  export function f() { events.emit() }\n}",
      "N.f",
    ],
    [
      "a `var` a static block declares",
      "export class C {\n  static { var events: EventEmitter2 = make(); events.emit() }\n}",
      "C",
    ],
    [
      "a parameter that shadows the function expression's own name",
      "export const f = function events(events: EventEmitter2) { events.emit() }",
      "f",
    ],
    [
      "a name of the module a parameter's decorator reads, outside the method",
      "const events = new EventEmitter2()\nexport class C {\n  m(@Use(events.emit()) events: Bus) {}\n}",
      "C",
    ],
    ["a class constructed in place", "export function f() { new EventEmitter2().emit() }", "f"],
    [
      "a `const` constructed from the class in the class's own body",
      "export class EventEmitter2 {\n  m() { const events = new EventEmitter2(); events.emit() }\n}",
      "EventEmitter2.m",
    ],
    [
      "a class constructed behind a proxy",
      "const events = new Proxy(new Proxy(new EventEmitter2(), {}), {})\nexport function f() { events.emit() }",
      "f",
    ],
    [
      "a `let` a loop's head assigns, in the loop",
      "export function f(all: EventEmitter2[]) { let events = new EventEmitter2(); for (events of all) events.emit() }",
      "f",
    ],
    [
      "a class constructed through a namespace, type arguments aside",
      "export function f() { const events = new ee.EventEmitter2<Payload>(); events.emit() }",
      "f",
      "ee.EventEmitter2",
    ],
    [
      "a parameter typed through a namespace",
      "export function f(events: ee.EventEmitter2<Payload>) { events.emit() }",
      "f",
      "ee.EventEmitter2",
    ],
    [
      "an optional parameter behind a non-null assertion",
      "export function f(events?: EventEmitter2) { events!.emit() }",
      "f",
    ],
    [
      "a member called behind a non-null assertion",
      "export function f(events: EventEmitter2) { events.emit!() }",
      "f",
    ],
  ])("reads %s", async (_label, source, id, type = "EventEmitter2") => {
    expect(await emitReceiverType(source, id)).toBe(type)
  })

  it.each([
    ["a parameter with no annotation", "export function f(events) { events.emit() }"],
    ["an arrow's bare parameter", outer("return [make()].map(events => events.emit())")],
    ["a destructured parameter", "export function f({ events }: Deps) { events.emit() }"],
    ["a rest parameter", "export function f(...events: EventEmitter2[]) { events.emit() }"],
    [
      "a parameter with only a default, whose type its function's context can give",
      "export const f: Listen = (events = new EventEmitter2()) => { events.emit() }",
    ],
    [
      "a `let` only an assignment gives an instance of the class",
      "export function f() { let events; events = new EventEmitter2(); events.emit() }",
    ],
    [
      "a `const` holding what a call returns",
      "export function f() { const events = make(); events.emit() }",
    ],
    ["a union of two types", "export function f(events: EventEmitter2 | Bus) { events.emit() }"],
    [
      "a declaration with no type that shadows a typed one",
      outer("{ const events = make(); events.emit() }"),
    ],
    [
      "a name a `var` declares twice",
      "export function f() { var events: EventEmitter2 = make(); var events: EventEmitter2 = make(); events.emit() }",
    ],
    ["an import", 'import { events } from "./events"\nexport function f() { events.emit() }'],
    ["a `for…of` binding", outer("for (const events of all) events.emit()")],
    ["a `catch` binding", outer("try { make() } catch (events) { events.emit() }")],
    ["a `using` declaration", outer("{ using events = open(); events.emit() }")],
    [
      "an `await using` declaration",
      "export async function f(events: EventEmitter2) { { await using events = open(); events.emit() } }",
    ],
    [
      "a `switch` case's untyped `const`",
      outer("switch (k) { case 1: const events = make(); events.emit() }"),
    ],
    ["a `for` loop's untyped head", outer("for (let events = make(); go(); ) events.emit()")],
    ["a function expression's own name", outer("return function events() { events.emit() }")],
    ["a class's own name in its body", outer("return class events { m() { events.emit() } }")],
    [
      "a `var` a nested function declares, which binds it there alone",
      "export function f() { function g() { var events: EventEmitter2 } events.emit() }",
    ],
    ["a global", "export function f() { events.emit() }"],
    [
      "a type parameter of the function",
      "export function f<EventEmitter2>(events: EventEmitter2) { events.emit() }",
    ],
    [
      "a type the block declares beside the variable",
      "export function f() { class EventEmitter2 {} const events: EventEmitter2 = make(); events.emit() }",
    ],
    [
      "a class a parameter around the `new` names, which shadows the class the module binds",
      "export function f(EventEmitter2: any) { const events = new EventEmitter2(); events.emit() }",
    ],
    [
      "a proxy of what a name holds",
      "const events = new Proxy(target, {})\nexport function f() { events.emit() }",
    ],
    [
      "a class of the module's own named `Proxy`",
      "class Proxy {}\nconst events = new Proxy(new EventEmitter2(), {})\nexport function f(events = new Proxy(new EventEmitter2(), {})) { events.emit() }",
    ],
    ["a member of a name", "export function f(deps: Deps) { deps.events.emit() }"],
  ])("reads nothing from %s", async (_label, source) => {
    expect(await emitReceiverType(source, "f")).toBeUndefined()
  })
})

describe("a call through what a ref holds carries the type of what it holds", () => {
  const inComponent = (declared: string, called = "ref.current.n()") =>
    `import { useRef } from "react"\nexport function f() {\n  ${declared}\n  ${called}\n}`
  const typeOf = (source: string, id = "f", path?: string) =>
    receiverTypeOfCall(source, id, (target) => target.replaceAll("!", "").endsWith(".n"), path)

  it.each([
    ["the class its first value is constructed from", "const ref = useRef(new Set<() => void>())"],
    ["that class behind an assertion", "const ref = useRef((new Set() as Set<string>))"],
    ["the type the ref is made for", "const ref = useRef<Set<() => void>>(make())"],
    ["that type beside a null", "const ref = useRef<Set<string> | null>(null)"],
    ["the type its annotation holds", "const ref: RefObject<Set<string>> = make()"],
    ["that type through a namespace", "const ref: React.MutableRefObject<Set<string>> = make()"],
  ])("from %s", async (_label, declared) => {
    expect(await typeOf(inComponent(declared))).toBe("Set")
  })

  it.each([
    [
      "a ref a namespace's call makes",
      'import * as React from "react"\nexport function f() { const r = React.useRef(new Set()); r.current.n() }',
    ],
    [
      "a ref behind a non-null assertion",
      inComponent("const ref = useRef<Set<string>>(null)", "ref.current!.n()"),
    ],
    [
      "a ref a parameter hands in",
      "export function f(r: RefObject<Set<string>>) { r.current.n() }",
    ],
    [
      "Vue's ref",
      'import { shallowRef } from "vue"\nexport function f() { const s = shallowRef(new Set()); s.value.n() }',
    ],
    [
      "Vue's ref where a build step imports it",
      "export function f() { const s = ref(new Set()); s.value.n() }",
    ],
    [
      "a ref a build step's type annotates",
      "export function f(s: Ref<Set<string>>) { s.value.n() }",
    ],
  ])("for %s", async (_label, source) => {
    expect(await typeOf(source)).toBe("Set")
  })

  it("for a ref a class's field holds", async () => {
    const source = classOf("  seen = createRef<Set<string>>()", "  m() { this.seen.current.n() }")
    expect(await typeOf(`import { createRef } from "react"\n${source}`, "C.m")).toBe("Set")
  })

  it.each([
    ["a ref made for nothing said", inComponent("const ref = useRef(null)")],
    ["a ref made with another call's result", inComponent("const ref = useRef(make())")],
    [
      "a value under the name of a ref's in another object",
      inComponent("const ref = new Cursor(new Set())"),
    ],
    [
      "a ref made by a function the file declares",
      "function useRef(x) { return x }\nexport function f() { const r = useRef(new Set()); r.current.n() }",
    ],
    [
      "a type a scope between declares",
      "export function f<T>() { const r = useRef<T>(null); r.current.n() }",
    ],
    ["another member of the ref", inComponent("const ref = useRef(new Set())", "ref.other.n()")],
  ])("and none for %s", async (_label, source) => {
    expect(await typeOf(source)).toBeUndefined()
  })

  it.each([
    ["nothing else is assigned to one", "", "Set"],
    ["another value is", "ref.current = make()", undefined],
  ])("in JavaScript only where %s", async (_label, assigned, type) => {
    const source = inComponent("const ref = useRef(new Set())", `ref.current.n(); ${assigned}`)
    expect(await typeOf(source, "f", "src/a.js")).toBe(type)
  })
})

describe("a block of a namespace sees what the namespace's other blocks export", () => {
  const call = "export function f(events: EventEmitter2) { events.emit() }"
  const made = "export function f() { const events = new EventEmitter2(); events.emit() }"
  const typed = "export function f() { events.emit() }"

  it.each([
    ["a class a parameter is typed with", "export class EventEmitter2 {}", call],
    ["an interface", "export interface EventEmitter2 {}", call],
    ["a class a `const` constructs", "export class EventEmitter2 {}", made],
    ["a variable the call goes through", "export const events = make()", typed],
  ])("which hides %s from the module", async (_label, exported, calling) => {
    const module = "const events = new EventEmitter2()"
    const source = `${module}\nnamespace N { ${exported} }\nnamespace N { ${calling} }`
    expect(await emitReceiverType(source, "N.f")).toBeUndefined()
  })

  it.each([
    ["what another block keeps to itself", "namespace N { class EventEmitter2 {} }", "N"],
    ["what another namespace exports", "namespace M { export class EventEmitter2 {} }", "N"],
    [
      "what a namespace of the same name in another one exports",
      "namespace M { namespace N { export class EventEmitter2 {} } }",
      "N",
    ],
    [
      "what the inner of a dotted name exports",
      "namespace N.M { export class EventEmitter2 {} }",
      "N",
    ],
  ])("but not %s", async (_label, other, name) => {
    expect(await emitReceiverType(`${other}\nnamespace ${name} { ${made} }`, `${name}.f`)).toBe(
      "EventEmitter2",
    )
  })

  it("nor past the outer of a dotted name, which it sees", async () => {
    const outer = "namespace N { export class EventEmitter2 {} }"
    expect(await emitReceiverType(`${outer}\nnamespace N.M { ${made} }`, "N.M.f")).toBeUndefined()
  })

  it("reads the type another block's variable is declared with", async () => {
    const source = `namespace N { export const events = new EventEmitter2() }\nnamespace N { ${typed} }`
    expect(await emitReceiverType(source, "N.f")).toBe("EventEmitter2")
  })
})

describe("a call of a member of `this` in an instance member carries the class's own name", () => {
  it.each([
    ["a method", classOf("  m() { this.n() }"), "C.m"],
    ["an arrow inside a method", classOf("  m() { [1].map(() => this.n()) }"), "C.m"],
    ["a field's arrow", classOf("  handle = () => this.n()"), "C.handle"],
    ["a constructor", classOf("  constructor() { this.n() }"), "C.constructor"],
    ["an abstract class's method", "export abstract class C {\n  m() { this.n() }\n}", "C.m"],
    ["a default-exported class's method", "export default class C {\n  m() { this.n() }\n}", "C.m"],
    ["a method, through a non-null `this`", classOf("  m() { this!.n() }"), "C.m"],
    [
      "a method, of a member called behind a non-null assertion",
      classOf("  m() { this.n!() }"),
      "C.m",
    ],
  ])("in %s", async (_label, source, id) => {
    expect(await thisReceiverType(source, id)).toBe("C")
  })

  it.each([
    ["a static member, where `this` is the class", classOf("  static m() { this.n() }"), "C::m"],
    ["a class expression", "export const X = class C {\n  m() { this.n() }\n}", "X.m"],
    ["an anonymous default class", "export default class {\n  m() { this.n() }\n}", "<default>"],
    [
      "a class declared in a function, which a reader binds apart",
      "export function f() {\n  class C {\n    m() { this.n() }\n  }\n}",
      "f",
    ],
    [
      "a class declared in a namespace",
      "export namespace N {\n  export class C {\n    m() { this.n() }\n  }\n}",
      "N.C.m",
    ],
    ["an object literal's method", "export const o = {\n  m() { this.n() },\n}", "o.m"],
    [
      "a method whose `this` parameter declares another type",
      classOf("  m(/* bound */ this: Other, x: number) { [x].map(() => this.n()) }"),
      "C.m",
    ],
    [
      "a `function` inside a method, which binds its own `this`",
      classOf("  m() { return function () { this.n() } }"),
      "C.m",
    ],
  ])("reads nothing from %s", async (_label, source, id) => {
    expect(await thisReceiverType(source, id)).toBeUndefined()
  })
})

describe("JavaScript holds what it assigns to no type", () => {
  const field = (...members: string[]) =>
    classOf("  events = new EventEmitter2()", ...members, "  m() { this.events.emit() }")

  it.each([
    ["a field", field(), "C.m"],
    [
      "a private field whose members alone are assigned",
      classOf(
        "  #events = new EventEmitter2()",
        "  m() { this.#events.max = 1; this.#events[key] = 2; this.#events.emit() }",
      ),
      "C.m",
    ],
    ["a `var`", "export function f() { var events = new EventEmitter2(); events.emit() }", "f"],
    [
      "a `var` the module exports, whose namesake member alone is assigned",
      "var events = exports.events = new EventEmitter2()\nexports.bus = { events }\nexport function f() { events.emit() }",
      "f",
    ],
    [
      "a field whose namesake variable alone is assigned",
      `${field()}\nlet events\nevents = connect()`,
      "C.m",
    ],
    [
      "a `const` whose namesake is assigned",
      "export function f() { const events = new EventEmitter2(); events.emit() }\nlet events\nevents = make()",
      "f",
    ],
    [
      "a private field of a class that copies its options onto itself",
      classOf(
        "  #events = new EventEmitter2()",
        "  constructor(options) { Object.assign(this, options) }",
        "  m() { this.#events.emit() }",
      ),
      "C.m",
    ],
    [
      "a field whose class copies onto another object",
      field("  open(options) { Object.assign(options, this); this.on[key] = options }"),
      "C.m",
    ],
    [
      "a field another class constructs from the same class",
      `${field()}\nexport class D { events = new EventEmitter2() }\nexport class E { events }`,
      "C.m",
    ],
  ])("reads the class %s is constructed from", async (_label, source, id) => {
    expect(await emitReceiverType(source, id, "src/a.js")).toBe("EventEmitter2")
  })

  const variable = (body: string) =>
    `export function f() { let events = new EventEmitter2(); ${body}; events.emit() }`

  it.each([
    ["a field a method assigns", field("  open() { this.events = connect() }"), "C.m"],
    ["a field assigned where it is unset", field("  open() { this.events ??= connect() }"), "C.m"],
    [
      "a field assigned through another name for the instance",
      `${field()}\nexport function open(c) { c.events = connect() }`,
      "C.m",
    ],
    ["a field a pattern assigns", field("  open() { [this.events] = connect() }"), "C.m"],
    ["a field a string literal names", field('  open() { this["events"] = connect() }'), "C.m"],
    [
      "a field `Object.assign` may copy an option onto",
      field("  constructor(options) { Object.assign(this, options) }"),
      "C.m",
    ],
    [
      "a field lodash may give a default",
      field("  constructor(options) { _.defaults(/* own */ this, options) }"),
      "C.m",
    ],
    [
      "a field a loop over the options may assign",
      field("  constructor(options) { for (const key in options) this[key] = options[key] }"),
      "C.m",
    ],
    ["a field the class writes twice", field("  events = new Bus()"), "C.m"],
    [
      "a field a subclass gives another value",
      `${field()}\nexport class D extends C { events = connect() }`,
      "C.m",
    ],
    ["a variable assigned again", variable("events = connect()"), "f"],
    ["a variable a pattern assigns", variable("({ events } = connect())"), "f"],
    ["a variable a loop assigns", variable("for (events of all) go()"), "f"],
    [
      "a variable a pattern assigns beside a parenthesized target",
      variable("({ a: (other), b: (events) } = connect())"),
      "f",
    ],
    [
      "a variable a nested pattern assigns past its default",
      variable("({ a: [{ events } = {}] = [] } = connect())"),
      "f",
    ],
    [
      "a `var` the module declares twice",
      "var events = new EventEmitter2()\nvar events = new Bus()\nexport function f() { events.emit() }",
      "f",
    ],
  ])("reads nothing from %s", async (_label, source, id) => {
    expect(await emitReceiverType(source, id, "src/a.js")).toBeUndefined()
  })
})

describe("a component's markup, or its parent, may assign what its JavaScript declares", () => {
  const svelte = (declaration: string, attributes = "") =>
    `<script${attributes}>\n${declaration}\nexport function f() { events.emit() }\n</script>\n`

  it.each([
    ["a prop", svelte("export let events = new EventEmitter2()"), undefined],
    [
      "a prop an export clause names",
      svelte("let events = new EventEmitter2()\nexport { events }"),
      undefined,
    ],
    ["a `const`", svelte("const events = new EventEmitter2()"), "EventEmitter2"],
    [
      "a prop in TypeScript",
      svelte("export let events = new EventEmitter2()", ' lang="ts"'),
      "EventEmitter2",
    ],
  ])("reads %s", async (_label, source, type) => {
    expect(await emitReceiverType(source, "f", "src/Panel.svelte")).toBe(type)
  })

  it("reads a variable of a function, which neither can reach", async () => {
    const source =
      "<script>\nexport function f() { let events = new EventEmitter2(); events.emit() }\n</script>\n"
    expect(await emitReceiverType(source, "f", "src/Panel.svelte")).toBe("EventEmitter2")
  })
})

describe("a call through `super` carries the name of the class the enclosing class extends", () => {
  const superReceiverType = (source: string, id: string, target: string) =>
    receiverTypeOfCall(source, id, (written) => written === target)
  const extending = (...members: string[]) =>
    ['import { Base } from "./base"', "export class C extends Base {", ...members, "}"].join("\n")

  it.each([
    [
      "a constructor's `super(…)`",
      extending("  constructor() { super(1) }"),
      "C.constructor",
      "super",
      "Base",
    ],
    ["a method's `super.<member>`", extending("  m() { super.n() }"), "C.m", "super.n", "Base"],
    [
      "an arrow inside a method",
      extending("  m() { [1].map(() => super.n()) }"),
      "C.m",
      "super.n",
      "Base",
    ],
    ["a field's arrow", extending("  handle = () => super.n()"), "C.handle", "super.n", "Base"],
    [
      "a method whose `this` parameter declares another type, which `super` does not read",
      extending("  m(this: Other) { super.n() }"),
      "C.m",
      "super.n",
      "Base",
    ],
    [
      "a class a binding holds",
      'import { Base } from "./base"\nexport const C = class extends Base {\n  m() { super.n() }\n}',
      "C.m",
      "super.n",
      "Base",
    ],
    [
      "a dotted name the class extends",
      'import * as b from "./base"\nexport class C extends b.Base {\n  m() { super.n() }\n}',
      "C.m",
      "super.n",
      "b.Base",
    ],
  ])("in %s", async (_label, source, id, target, type) => {
    expect(await superReceiverType(source, id, target)).toBe(type)
  })

  it.each([
    ["a static member", extending("  static m() { super.n() }"), "C::m"],
    [
      "a class that extends a call",
      "export class C extends Mixin(Base) {\n  m() { super.n() }\n}",
      "C.m",
    ],
    [
      "a class that extends a name a scope around it binds",
      "export function f(Base: any) {\n  class C extends Base {\n    m() { super.n() }\n  }\n}",
      "f",
    ],
    ["an object literal's method", "export const o = {\n  m() { super.n() },\n}", "o.m"],
  ])("reads nothing from %s", async (_label, source, id) => {
    expect(await superReceiverType(source, id, "super.n")).toBeUndefined()
  })
})

describe("a call through a name marks whether one of the module's imports binds it", () => {
  const importedOf = async (source: string, target = "manager.stop") => {
    const calls = (await walkOf(source, "ts:src/a.ts#f")).calls.filter((c) => c.target === target)
    expect(calls).toHaveLength(1)
    return calls[0]?.importedReceiver
  }
  const calling = (imports: string, ...body: string[]) =>
    [imports, "export function f(list: unknown[], deps: unknown) {", ...body, "}"].join("\n")
  const FROM_MANAGER = 'import { manager } from "./manager"'

  it.each([
    ["a named import", calling(FROM_MANAGER, "  manager.stop()"), "manager.stop"],
    [
      "a default import",
      calling('import manager from "./manager"', "  manager.stop()"),
      "manager.stop",
    ],
    [
      "a namespace import, through the member it reaches",
      calling('import * as managers from "./manager"', "  managers.manager.stop()"),
      "managers.manager.stop",
    ],
    [
      "each link of a chain behind a non-null assertion",
      calling('import * as managers from "./manager"', "  managers!.manager!.stop()"),
      "managers!.manager!.stop",
    ],
    [
      "a member called behind a non-null assertion",
      calling(FROM_MANAGER, "  manager.stop!()"),
      "manager.stop!",
    ],
    [
      "a member read in brackets",
      calling(FROM_MANAGER, '  manager.jobs[":id"][0].stop()'),
      "manager.jobs.<computed>.<computed>.stop",
    ],
  ])("marks a call through %s", async (_label, source, target) => {
    expect(await importedOf(source, target)).toBe(true)
  })

  it.each([
    ["a block's `const`", calling(FROM_MANAGER, "  { const manager = make(); manager.stop() }")],
    [
      "a callback's parameter",
      calling(FROM_MANAGER, "  list.forEach((manager) => manager.stop())"),
    ],
    ["a `for…of` binding", calling(FROM_MANAGER, "  for (const manager of list) manager.stop()")],
    [
      "a `catch` binding",
      calling(FROM_MANAGER, "  try { go() } catch (manager) { manager.stop() }"),
    ],
    [
      "a destructured `const`",
      calling(FROM_MANAGER, "  const { manager } = deps\n  manager.stop()"),
    ],
    ["a variable of the module", calling("const manager = make()", "  manager.stop()")],
    ["a global", calling("", "  manager.stop()")],
  ])("marks nothing where %s binds the name", async (_label, source) => {
    expect(await importedOf(source)).toBeUndefined()
  })

  it("marks nothing for a call of the imported name itself", async () => {
    expect(await importedOf(calling(FROM_MANAGER, "  manager()"), "manager")).toBeUndefined()
  })
})

describe("a call through what another call gave back names that call", () => {
  const receiverCallOf = async (source: string, target: string, symbol = "f") => {
    const { calls: made } = await walkOf(source, `ts:src/a.ts#${symbol}`)
    const calls = made.filter((c) => c.target === target)
    expect(calls).toHaveLength(1)
    return calls[0]?.receiverCall
  }

  it.each([
    ["a call", "export function f() {\n  make().run()\n}", "make.run", { target: "make", line: 2 }],
    [
      "a member's call in a chain",
      "export function f() {\n  builder.with(1).run()\n}",
      "builder.with.run",
      { target: "builder.with", line: 2 },
    ],
    [
      "a `const` a call initializes",
      "export function f() {\n  const s = make()\n  s.run()\n}",
      "s.run",
      { target: "make", line: 2 },
    ],
    [
      "a `const` of the module a call initializes",
      "const s = make()\nexport function f() {\n  s.run()\n}",
      "s.run",
      { target: "make", line: 1 },
    ],
    [
      "a `const` an assignment initializes",
      "const s = module.exports = make()\nexport function f() {\n  s.run()\n}",
      "s.run",
      { target: "make", line: 1 },
    ],
    [
      "a `const` a chain initializes",
      "export function f() {\n  const s = a.b().c()\n  s.run()\n}",
      "s.run",
      { target: "a.b.c", line: 2 },
    ],
    [
      "a call behind a non-null assertion",
      "export function f() {\n  make()!.run()\n}",
      "make.run",
      { target: "make", line: 2 },
    ],
    [
      "a `const` behind a non-null assertion",
      "export function f() {\n  const s = make()\n  s!.run()\n}",
      "s!.run",
      { target: "make", line: 2 },
    ],
  ])("for %s", async (_label, source, target, call) => {
    expect(await receiverCallOf(source, target)).toMatchObject(call)
  })

  const inRun = (field: string, ...body: string[]) =>
    ["class S {", `  ${field}`, "  run() {", ...body, "  }", "}"].join("\n")

  it.each([
    ["a field", "private readonly s = make()", "this.s.run"],
    ["a private one behind a non-null assertion", "#s = make()", "this.#s!.run"],
  ])("for %s a call initializes", async (_label, field, target) => {
    const source = inRun(field, `    ${target}()`)
    expect(await receiverCallOf(source, target, "S.run")).toMatchObject({ target: "make", line: 2 })
  })

  it.each([
    [
      "a field the file gives another value",
      inRun("s = make()", "    this.s = other", "    this.s.run()"),
    ],
    ["an annotated field", inRun("s: { run(): void } = make()", "    this.s.run()")],
    ["a field an awaited call initializes", inRun("static s = await make()", "    this.s.run()")],
    ["a field nothing initializes", inRun("s", "    this.s.run()")],
    [
      "another object's",
      "function f(s) {}\n" + inRun("s = make()", "    (function () { this.s.run() })()"),
    ],
  ])("is absent for %s", async (_label, source) => {
    expect(await receiverCallOf(source, "this.s.run", "S.run")).toBeUndefined()
  })

  it.each([
    ["a `let`", "export function f() {\n  let s = make()\n  s.run()\n}", "s.run"],
    [
      "an annotated `const`, which carries its type instead",
      "export function f() {\n  const s: Session = make()\n  s.run()\n}",
      "s.run",
    ],
    [
      "a `const` an awaited call initializes",
      "export async function f() {\n  const s = await make()\n  s.run()\n}",
      "s.run",
    ],
    [
      "a destructured `const`",
      "export function f() {\n  const { s } = make()\n  s.run()\n}",
      "s.run",
    ],
    ["a parameter", "export function f(s) {\n  s.run()\n}", "s.run"],
    [
      "a member of a call's result",
      "export function f() {\n  make().session.run()\n}",
      "make.session.run",
    ],
    ["a call of the name itself", "export function f() {\n  const s = make()\n  s()\n}", "s"],
  ])("is absent for %s", async (_label, source, target) => {
    expect(await receiverCallOf(source, target)).toBeUndefined()
  })
})

describe("a call through what an awaited call gave back names that call", () => {
  const makerOf = async (body: string, target = "s.run", header = "") => {
    const source = `${header}\nexport async function f() {\n  ${body}\n}`
    const { calls } = await walkOf(source, "ts:src/a.ts#f")
    return calls.find((call) => call.target === target)
  }

  it.each([
    ["a `const`", "const s = await make(); s.run()", "s.run"],
    ["a `const` behind an assertion", "const s = (await make())!; s.run()", "s.run"],
    ["the awaited call itself", "await (await make()).run()", "<computed>.run"],
  ])("for %s", async (_label, body, target) => {
    const call = await makerOf(body, target)
    expect(call?.receiverAwaitedCall).toMatchObject({ target: "make", line: 3 })
    expect(call).not.toHaveProperty("receiverCall")
  })

  it("for a `const` of the module", async () => {
    const call = await makerOf("s.run()", "s.run", "const s = await make()")
    expect(call?.receiverAwaitedCall).toMatchObject({ target: "make", line: 1 })
  })

  it.each([
    ["a `let`", "let s = await make(); s.run()"],
    ["an annotated `const`", "const s: Session = await make(); s.run()"],
    ["a destructured `const`", "const { s } = await make(); s.run()"],
    ["what no call gives", "const s = await pending; s.run()"],
    ["a call nothing awaits", "const s = make(); s.run()"],
  ])("is absent for %s", async (_label, body) => {
    expect(await makerOf(body)).not.toHaveProperty("receiverAwaitedCall")
  })
})

describe("the call that gave a receiver says what it was itself made on", () => {
  const runIn = async (...body: string[]) => {
    const source = ["async function f(pool: Pool) {", ...body, "}"].join("\n")
    const { calls } = await walkOf(source, "ts:src/a.ts#f")
    return calls.find((call) => call.target.endsWith("run"))
  }

  it("by its type", async () => {
    expect((await runIn("pool.db().run()"))?.receiverCall).toMatchObject({
      target: "pool.db",
      receiverType: "Pool",
    })
  })

  it("by the calls before it, awaited or not, four back and no further", async () => {
    const call = await runIn(
      "const a = open()",
      "const b = a.one()",
      "const c = await b.two()",
      "const d = c.three()",
      "const e = d.four()",
      "e.run()",
    )
    expect(call?.receiverCall).toMatchObject({
      target: "d.four",
      receiverCall: {
        target: "c.three",
        receiverAwaitedCall: { target: "b.two", receiverCall: { target: "a.one" } },
      },
    })
    const first = call?.receiverCall?.receiverCall?.receiverAwaitedCall?.receiverCall
    expect(first).not.toHaveProperty("receiverCall")
  })

  it("by nothing for a name that says nothing", async () => {
    const maker = (await runIn("make(pool).run()"))?.receiverCall
    expect(Object.keys(maker ?? {}).sort()).toEqual(["args", "line", "target"])
  })
})

describe("a call whose result is called on in place names the members called down the chain", () => {
  const chainedOf = async (source: string, target: string) => {
    const calls = (await walkOf(source, "ts:src/a.ts#f")).calls.filter((c) => c.target === target)
    expect(calls).toHaveLength(1)
    return calls[0]?.chainedCalls
  }

  it.each([
    [
      "a chain",
      "export function f() {\n  User.find(q).sort(s).countDocuments()\n}",
      "User.find",
      ["sort", "countDocuments"],
    ],
    [
      "a call in the middle of one",
      "export function f() {\n  User.find(q).sort(s).countDocuments()\n}",
      "User.find.sort",
      ["countDocuments"],
    ],
    [
      "a chain over lines",
      "export function f() {\n  User.find(q)\n    .lean()\n    .exec()\n}",
      "User.find",
      ["lean", "exec"],
    ],
    [
      "a result behind a non-null assertion",
      "export function f() {\n  make()!.run()\n}",
      "make",
      ["run"],
    ],
    ["a member called behind one", "export function f() {\n  make().run!()\n}", "make", ["run"]],
    [
      "a result in parentheses or asserted",
      "export function f() {\n  ((make() as Q)).run()\n}",
      "make",
      ["run"],
    ],
    ["an optional call", "export function f() {\n  make()?.run()\n}", "make", ["run"]],
    ["a construction", "export function f() {\n  new Cat(input).save()\n}", "Cat", ["save"]],
  ])("for %s", async (_label, source, target, chained) => {
    expect(await chainedOf(source, target)).toEqual(chained)
  })

  it.each([
    ["a call nothing is called on", "export function f() {\n  make()\n}", "make"],
    ["the last call of a chain", "export function f() {\n  make().run()\n}", "make.run"],
    [
      "a `const` a call initializes",
      "export function f() {\n  const s = make()\n  s.run()\n}",
      "make",
    ],
    ["a member read off the result", "export function f() {\n  make().session.run()\n}", "make"],
    ["a call handed the result", "export function f() {\n  run(make())\n}", "make"],
    ["a computed member called", "export function f() {\n  make()[name]()\n}", "make"],
    ["an awaited result", "export async function f() {\n  (await make()).run()\n}", "make"],
  ])("is absent for %s", async (_label, source, target) => {
    expect(await chainedOf(source, target)).toBeUndefined()
  })
})

describe("the calls a chain starts at say what each call of the chain is handed", () => {
  const handedOn = async (body: string, target: string) => {
    const { calls } = await walkOf(`export async function f() {\n  ${body}\n}`, "ts:src/a.ts#f")
    return calls.find((call) => call.target === target)?.chainedArgs
  }

  it("by the arguments of each, in the order they are called", async () => {
    const chain = `db("users").where({ team: id }).whereRaw(\`a = \${id}\`).first()`
    expect(await handedOn(chain, "db")).toEqual([
      {
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ team: null }],
        outlineArgs: [{ members: { team: null } }],
      },
      { argumentCount: 1, literalArgs: [null], templateArgs: [["a = ", ""]] },
      { argumentCount: 0, literalArgs: [] },
    ])
  })

  it.each([
    ["a member's", "q.where(1).limit(2)", "q.where", ["2"]],
    [
      "one a member read off a result starts",
      "make().session.run(1).end(2)",
      "make.session.run",
      ["2"],
    ],
    ["one on an awaited result", "(await make()).run(1).end(2)", "<computed>.run", ["2"]],
    ["one through assertions", "((q.where(1) as Q)!).limit(2)", "q.where", ["2"]],
    ["a tag's", "sql`a`.values(2)", "sql", ["2"]],
    ["one on what a function gives", "getDb().where(1).limit(2)", "getDb.where", ["2"]],
  ])("for %s", async (_label, body, target, literals) => {
    const handed = await handedOn(body, target)
    expect(handed?.flatMap(({ literalArgs }) => literalArgs)).toEqual(literals)
  })

  it.each([
    ["a call further down the chain", "a().b(1).c(2).d(3)", "a.b.c"],
    ["a call nothing is called on", "a(1)", "a"],
  ])("and nothing for %s", async (_label, body, target) => {
    expect(await handedOn(body, target)).toBeUndefined()
  })
})

describe("the members chained on each call of one chain", () => {
  const CHAINED = {
    a: ["b", "c", "d"],
    "a.b": ["c", "d"],
    "a.b.c": ["d"],
    "a.b.c.d": undefined,
  }

  it.each([
    ["the innermost", ["a()", "a().b()", "a().b().c()", "a().b().c().d()"]],
    ["one in the middle", ["a().b()", "a()", "a().b().c().d()", "a().b().c()"]],
    [
      "the outermost, as a walk of the body does",
      ["a().b().c().d()", "a().b().c()", "a().b()", "a()"],
    ],
  ])("are the same when %s is read first", async (_label, order) => {
    const { tree } = await parseSource("export function f() {\n  a().b().c().d()\n}\n")
    const calls = requireTree(tree).rootNode.descendantsOfType("call_expression")
    const read = order.map((text) => {
      const node = calls.find((call) => call.text === text)
      if (node === undefined) throw new Error(`no call is written ${text}`)
      const call = readCall(node)
      return [call?.target, call?.chainedCalls]
    })
    expect(Object.fromEntries(read)).toStrictEqual(CHAINED)
  })
})
