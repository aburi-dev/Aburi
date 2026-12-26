import { languageId } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { codeLines } from "../src/code-lines"

const read = (language: string, lines: string[]) => codeLines(lines, languageId(language))

describe("codeLines", () => {
  it.each<[string, string, string[], string[]]>([
    ["a line of comment", "ts", ["// a", "b()"], ["", "b()"]],
    ["a comment after code", "ts", ["b() // a"], ["b()"]],
    ["a comment across lines", "go", ["a /* b", " * c", " */ + d"], ["a", "", " + d"]],
    ["a Python comment", "py", ["# a", "b()  # c"], ["", "b()"]],
    ["a comment inside a template's expression", "ts", [`\`\${a /* b */}\``], [`\`\${a }\``]],
  ])("leaves out %s", (_, language, lines, code) => {
    expect(read(language, lines)).toEqual(code)
  })

  it.each<[string, string, string[]]>([
    ["a string", "ts", ['fetch("https://a.dev/*")', "b('// c')"]],
    ["a string that holds its own quote", "ts", ['a("\\"// b")']],
    ["a template across lines", "ts", ["a(`", "// b", `\${c({ d: \`// e\` })}`, "// f", "`)"]],
    ["a raw string across lines", "go", ["a(`\\", "// b", "`)"]],
    ["a Python text across lines", "py", ['a("""', "# b", '""")']],
    ["a regular expression", "ts", ["a = /[/*]/", "return /\\/\\/`/.test(b)"]],
    ["the text of an element", "ts", ["<p>", "  https://a.dev", "</p>"]],
  ])("keeps what looks like a comment inside %s", (_, language, lines) => {
    expect(read(language, lines)).toEqual(lines)
  })

  it("reads a `/` after a value as a division", () => {
    expect(read("ts", ["a = b / 2 // half", "c = d[0] / 2 // `"])).toEqual([
      "a = b / 2",
      "c = d[0] / 2",
    ])
  })

  it.each([
    ["a language it does not know", "lua", ["// a", "b()"]],
    ["lines that end inside a comment", "ts", ["// a", "b() /* c"]],
    ["lines that end inside a template", "ts", ["// a", "b(`c"]],
  ])("leaves %s as they are", (_, language, lines) => {
    expect(read(language, lines)).toEqual(lines)
  })
})
