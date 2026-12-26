import {
  declaratorValue,
  isStringValue,
  namesBoundIn,
  type SyntaxNode,
  unwrapValue,
} from "@aburi/core"
import type { FastifyImports } from "./imports"
import { wrapperOf } from "./instances"
import { bodyWritten, type LocalPlugin, type Names } from "./registrations"
import { bodyStatements, declaredNames, isVariableDeclaration, spelledPath } from "./syntax"

export function moduleNames(
  imports: FastifyImports,
  plugins: ReadonlyMap<string, LocalPlugin>,
  strings: ReadonlyMap<string, string>,
): Names {
  return {
    imports,
    pluginOf: (name) => plugins.get(name),
    stringOf: (name) => strings.get(name),
    isLocal: () => false,
  }
}

/** The names `fn`'s body is written among: those it binds itself, and those around it. */
export function namesWithin(outer: Names, fn: SyntaxNode): Names {
  const bound = namesBoundIn(fn)
  const plugins = new Map<string, LocalPlugin>()
  const strings = new Map<string, string>()
  const stringOf = (name: string): string | undefined =>
    bound.has(name) ? strings.get(name) : outer.stringOf(name)
  for (const statement of bodyStatements(fn)) {
    if (statement.type === "function_declaration") {
      const name = statement.childForFieldName("name")?.text
      if (name !== undefined) declare(name, statement, false)
      continue
    }
    if (!isVariableDeclaration(statement)) continue
    for (const name of declaredNames(statement)) {
      const value = declaratorValue(statement, name)
      if (value === null) continue
      const wrapper = wrapperOf(value, outer.imports)
      declare(name, unwrapValue(wrapper?.plugin ?? value), wrapper?.sharesContext ?? false)
    }
    readStrings(statement, stringOf, strings)
  }
  return {
    imports: outer.imports,
    pluginOf: (name) => (bound.has(name) ? plugins.get(name) : outer.pluginOf(name)),
    stringOf,
    isLocal: (name) => bound.has(name) || outer.isLocal(name),
  }

  // What such a function serves is served by the one it is written in, the Symbol its body is of.
  function declare(name: string, value: SyntaxNode, sharesContext: boolean): void {
    const body = bodyWritten(value)
    if (body !== null) plugins.set(name, { ...body, sharesContext })
  }
}

/** Adds each `const` of `declaration` bound to a string; a `let` may be assigned another. */
export function readStrings(
  declaration: SyntaxNode,
  stringOf: (name: string) => string | undefined,
  strings: Map<string, string>,
): void {
  if (declaration.childForFieldName("kind")?.text !== "const") return
  for (const name of declaredNames(declaration)) {
    const value = declaratorValue(declaration, name)
    if (value !== null && isStringValue(value)) strings.set(name, spelledPath(value, stringOf))
  }
}
