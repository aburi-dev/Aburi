import { importEdge } from "@aburi/test-support"
import type { ImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  findReturnedJsxElementName,
  findReturnedJsxElementNames,
  hasJsxReturn,
  isProviderElementName,
} from "../src/index"
import { candidateNamed } from "./fixtures/symbol"

async function bodyOf(source: string): Promise<unknown> {
  return (await candidateNamed(source, "C")).bodyNode
}

describe("hasJsxReturn", () => {
  it.each<[string, boolean, string, (readonly ImportEdge[])?]>([
    ["an element", true, "function C() { return <div>hi</div> }"],
    ["a self-closing element", true, "function C() { return <br /> }"],
    ["a fragment", true, "function C() { return <>hi</> }"],
    ["JSX inside a conditional", true, "function C(x) { if (x) return <p /> ; return null }"],
    ["either arm of a conditional", true, "function C(x) { return x ? null : <p /> }"],
    ["the last operand of &&", true, "function C(x) { return x && <p /> }"],
    ["the fallback of ??", true, "function C(x) { return x ?? <p /> }"],
    ["an array of elements", true, "function C() { return [<li key='a' />, <li key='b' />] }"],
    ["a mapped list", true, "function C({ items }) { return items.map((i) => <li>{i}</li>) }"],
    [
      "a list spread into an array",
      true,
      "function C({ items }) { return [<h2 />, ...items.flatMap((i) => [<li>{i}</li>])] }",
    ],
    [
      "Children.map",
      true,
      "function C({ children }) { return Children.map(children, (c) => <li>{c}</li>) }",
    ],
    ["a memoised element", true, "function C() { return useMemo(() => <p />, []) }"],
    ["a name bound to an element", true, "function C() { const content = <p />; return content }"],
    [
      "a name assigned an element on one path",
      true,
      "function C(x) { let content = null; if (x) content = <p />; return content }",
    ],
    ["the children it is handed", true, "function C({ children }) { return children }"],
    ["props.children", true, "function C(props) { return props.children ?? null }"],
    [
      "a portal",
      true,
      "function C({ el }) { return createPortal(<p />, el) }",
      [importEdge({ source: "react-dom", symbols: ["createPortal"] })],
    ],
    ["React.createElement", true, "function C() { return React.createElement('p') }"],
    ["React.cloneElement", true, "function C({ child }) { return React.cloneElement(child) }"],
    [
      "ReactDOM.createPortal",
      true,
      "function C({ el }) { return ReactDOM.createPortal(<p />, el) }",
    ],
    [
      "a factory of a namespace imported from React",
      true,
      "function C() { return R.createElement('p') }",
      [importEdge({ source: "react", symbols: ["default as R"] })],
    ],
    [
      "a factory imported from React",
      true,
      "function C() { return createElement('p') }",
      [importEdge({ source: "react", symbols: ["createElement"] })],
    ],
    [
      "a list mapped by a function the body binds",
      true,
      "function C({ items }) { const renderItem = (i) => <li>{i}</li>; return items.map(renderItem) }",
    ],
    [
      "what a function the body binds hands back",
      true,
      "function C() { const renderBody = () => <p />; return renderBody() }",
    ],
    [
      "what a function the body declares hands back",
      true,
      "function C() { function body() { return <p /> } return body() }",
    ],
    [
      "what a function hands back through a name bound around it",
      true,
      "function C() { const header = <h1 />; const render = () => header; return render() }",
    ],
    [
      "a list mapped by a function bound around the one called",
      true,
      "function C({ items }) { const row = (i) => <li>{i}</li>; const rows = () => items.map(row); return rows() }",
    ],
    ["a concise arrow's element", true, "const C = () => (<p />) as JSX.Element"],
    ["a literal", false, "function C() { return 42 }"],
    [
      "a string, with JSX elsewhere in the body",
      false,
      "function C(v) { const preview = <span>{v}</span>; console.debug(preview); return v.toFixed(2) }",
    ],
    [
      "markup rendered to a string",
      false,
      "function C(name) { return renderToStaticMarkup(<p>Hello {name}</p>) }",
    ],
    ["an object built from JSX", false, "function C() { return new ImageResponse(<div />) }"],
    [
      "a nested function's element",
      false,
      "function C() { const render = () => <p />; return render }",
    ],
    [
      "a list mapped to strings",
      false,
      "function C({ items }) { return items.map((i) => i.name) }",
    ],
    ["a name bound to a string", false, "function C() { const children = 'x'; return children }"],
    ["a name bound to itself", false, "function C() { let a = a; return a }"],
    [
      "functions calling each other",
      false,
      "function C() { const a = () => b(); const b = () => a(); return a() }",
    ],
    [
      "what a function the body binds hands back, a string",
      false,
      "function C() { const label = () => 'x'; return label() }",
    ],
    ["a function the body does not bind", false, "function C() { return renderBody() }"],
    ["a factory of document", false, "function C() { return document.createElement('div') }"],
    ["a factory no import binds", false, "function C() { return createElement('div') }"],
    [
      "a factory of a module that is not React",
      false,
      "function C() { return createElement('div') }",
      [importEdge({ source: "./dom", symbols: ["createElement"] })],
    ],
    ["another object's children", false, "function C(node) { return node.children }"],
    ["another prop", false, "function C(props) { return props.title }"],
    [
      "the children of a props the body binds",
      false,
      "function C() { const props = tree(); return props.children }",
    ],
  ])("reads a body returning %s as JSX: %s", async (_label, expected, source, imports = []) => {
    expect(hasJsxReturn(await bodyOf(source), imports)).toBe(expected)
  })

  it.each([null, { placeholder: true }])(
    "returns false for %o, which is not a syntax node",
    (body) => {
      expect(hasJsxReturn(body)).toBe(false)
    },
  )
})

describe("findReturnedJsxElementNames", () => {
  it.each([
    ["a self-closing element", "function C() { return <Widget /> }", ["Widget"]],
    [
      "a namespaced element",
      "function C() { return <MyContext.Provider>x</MyContext.Provider> }",
      ["MyContext.Provider"],
    ],
    [
      "an arrow whose body is the element",
      "const C = () => <Ctx.Provider value={1} />",
      ["Ctx.Provider"],
    ],
    [
      "an arrow whose body is the element in parentheses",
      "const C = () => (\n  <Ctx.Provider value={1} />\n)",
      ["Ctx.Provider"],
    ],
    [
      "the returned element, past a JSX helper above the return",
      "function C({ children }) { const badge = <div /> ; return <Ctx.Provider>{children}</Ctx.Provider> }",
      ["Ctx.Provider"],
    ],
    [
      "every return, past a guard that returns an element",
      "function C({ user }) { if (!user) return <Spinner /> ; return <Ctx.Provider value={user} /> }",
      ["Spinner", "Ctx.Provider"],
    ],
    [
      "the element past a guard that returns null",
      "function C({ user }) { if (!user) return null ; return <Ctx.Provider value={user} /> }",
      ["Ctx.Provider"],
    ],
    [
      "a returned element in parentheses",
      "function C() { return (\n  <Ctx.Provider value={1} />\n) }",
      ["Ctx.Provider"],
    ],
    [
      "a returned element behind as, satisfies and a comment",
      "function C() { return (/* ready */ <Ctx.Provider value={1} /> as JSX.Element) satisfies object }",
      ["Ctx.Provider"],
    ],
    [
      "both arms of a conditional",
      "function C({ user }) { return user ? <Ctx.Provider value={user} /> : <Spinner /> }",
      ["Ctx.Provider", "Spinner"],
    ],
    [
      "only the last operand of &&, since an element before it is never falsy",
      "function C({ user }) { return user && <Spinner /> && <Ctx.Provider value={user} /> }",
      ["Ctx.Provider"],
    ],
    [
      "both sides of ?? and ||",
      "function C({ a, b }) { return (a ?? <First />) || <Second /> }",
      ["First", "Second"],
    ],
    [
      "only the left of || or ?? when it is an element, which is never falsy or nullish",
      "function C({ a }) { return a ? <A /> || <X.Provider value={1} /> : (<B /> ?? <Y.Provider value={1} />) }",
      ["A", "B"],
    ],
    [
      "the outer element, not a provider inside it",
      "function C() { return <Boundary><Ctx.Provider value={1} /></Boundary> }",
      ["Boundary"],
    ],
    [
      "no name for a fragment, nor for a provider inside it",
      "function C() { return <><Ctx.Provider value={1} /></> }",
      [],
    ],
    ["no JSX", "function C() { return 1 }", []],
    [
      "nothing for a returned call, whatever its callback returns",
      "function C({ items }) { return items.map((item) => <Ctx.Provider value={item} />) }",
      [],
    ],
    [
      "nothing for elements in a returned array",
      "function C() { return [<Ctx.Provider key={1} value={1} />] }",
      [],
    ],
    [
      "nothing for JSX returned only by a nested arrow",
      "function C() { const cb = () => <div /> ; return null }",
      [],
    ],
    [
      "nothing for a return inside a nested function, generator, arrow or method",
      "function C() { function a() { return <A.Provider /> } ; const b = function* () { return <B.Provider /> } ; class K { m() { return <K.Provider /> } } ; const r = (i) => { return <R.Provider value={i} /> } ; const e = function () { return <E.Provider /> } ; function* g() { return <G.Provider /> } ; return <div /> }",
      ["div"],
    ],
  ])("reads %s", async (_label, source, names) => {
    expect(findReturnedJsxElementNames(await bodyOf(source))).toEqual(names)
  })

  it.each([null, { placeholder: true }])(
    "returns no names for %o, which is not a syntax node",
    (body) => {
      expect(findReturnedJsxElementNames(body)).toEqual([])
    },
  )
})

describe("findReturnedJsxElementName", () => {
  it.each([
    [
      "the first of several returned elements",
      "function C({ user }) { if (!user) return <Spinner /> ; return <Ctx.Provider value={user} /> }",
      "Spinner",
    ],
    ["a fragment, which has no name", "function C() { return <>x</> }", null],
    ["no JSX", "function C() { return 1 }", null],
  ])("reads %s", async (_label, source, name) => {
    expect(findReturnedJsxElementName(await bodyOf(source))).toBe(name)
  })
})

describe("isProviderElementName", () => {
  it.each([
    ["MyContext.Provider", true],
    ["foo.bar.Provider", true],
    ["Provider", false],
    ["MyContext.Consumer", false],
    ["div", false],
    ["", false],
    [null, false],
  ])("reads %j as a context provider: %s", (name, expected) => {
    expect(isProviderElementName(name)).toBe(expected)
  })
})
