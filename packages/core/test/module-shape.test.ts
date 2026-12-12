import { describe, expect, it } from "vitest"
import { moduleExportNames } from "../src/export-names"
import { propertyKeyName } from "../src/property-key"
import { moduleRoot, parentNode, type SyntaxNode } from "../src/syntax-node"

type Fields = Record<string, SyntaxNode>

function node(
  type: string,
  text = "",
  children: SyntaxNode[] = [],
  fields: Fields = {},
): SyntaxNode {
  return {
    type,
    text,
    namedChildren: children,
    children,
    childForFieldName: (name) => fields[name] ?? null,
    startPosition: { row: 0 },
  }
}

const identifier = (text: string) => node("identifier", text)
const fragment = (text: string) => node("string_fragment", text)
const string = (...parts: SyntaxNode[]) => node("string", "", parts)

function exported(fields: Fields, children: SyntaxNode[] = []): SyntaxNode {
  return node("export_statement", "", children, fields)
}

function constant(...names: SyntaxNode[]): SyntaxNode {
  return node(
    "lexical_declaration",
    "",
    names.map((name) => node("variable_declarator", "", [name], { name })),
  )
}

function specifier(name: string, alias?: SyntaxNode): SyntaxNode {
  const local = identifier(name)
  return node(
    "export_specifier",
    "",
    [local],
    alias === undefined ? { name: local } : { name: local, alias },
  )
}

describe("moduleExportNames — what each top-level binding is exported as", () => {
  it("reads the export keyword on a declaration and an export clause with no source", () => {
    const program = node("program", "", [
      exported({ declaration: constant(identifier("actions"), node("object_pattern")) }),
      exported({ declaration: node("function_declaration", "", [], { name: identifier("load") }) }),
      constant(identifier("handler")),
      exported({}, [
        node("export_clause", "", [
          specifier("handler", identifier("GET")),
          specifier("handler", string(fragment("a name"))),
          specifier("helper"),
        ]),
      ]),
      exported({ source: string(fragment("./elsewhere")) }, [
        node("export_clause", "", [specifier("other")]),
      ]),
    ])

    expect(moduleExportNames(program)).toEqual(
      new Map([
        ["actions", ["actions"]],
        ["load", ["load"]],
        ["handler", ["GET", "a name"]],
        ["helper", ["helper"]],
      ]),
    )
  })
})

describe("propertyKeyName — the property an object key makes", () => {
  it.each<[string, SyntaxNode, string | null]>([
    ["a name", node("property_identifier", "byId"), "byId"],
    ["a string", string(fragment("by-id")), "by-id"],
    ["a hexadecimal number", node("number", "0x10"), "16"],
    ["a number with separators", node("number", "1_6"), "16"],
    ["a bigint", node("number", "16n"), "16"],
    ["a computed string", node("computed_property_name", "", [string(fragment("by-id"))]), "by-id"],
    ["a computed name", node("computed_property_name", "", [identifier("key")]), null],
    ["a string with a substitution", string(fragment("a"), node("template_substitution")), null],
  ])("reads %s", (_, key, name) => {
    expect(propertyKeyName(key)).toBe(name)
  })
})

describe("parentNode and moduleRoot", () => {
  it("climbs from a node to the root of its tree", () => {
    const root: SyntaxNode & { parent: null } = { ...node("program"), parent: null }
    const statement = { ...node("lexical_declaration"), parent: root }
    const leaf = { ...identifier("x"), parent: statement }

    expect(parentNode(leaf)).toBe(statement)
    expect(parentNode(root)).toBeNull()
    expect(moduleRoot(leaf)).toBe(root)
    expect(moduleRoot(identifier("alone")).text).toBe("alone")
  })
})
