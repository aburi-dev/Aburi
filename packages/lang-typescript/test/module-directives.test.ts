import { describe, expect, it } from "vitest"
import { BACKSLASH, parseSource } from "./fixtures/ctx"

const COMPONENT = "export function Widget() {}"

describe("the directives a module opens with", () => {
  it.each([
    ["in double quotes", `"use client"\n${COMPONENT}`, ["use client"]],
    ["in single quotes, before a comment", `'use client'; // now\n${COMPONENT}`, ["use client"]],
    [
      "behind comments and a byte order mark",
      `\ufeff// a widget\n/* of ours */\n"use client"\n${COMPONENT}`,
      ["use client"],
    ],
    ["behind a hashbang", `#!/usr/bin/env node\n"use server"\n${COMPONENT}`, ["use server"]],
    ["two of them", `"use server"\n"use cache"\n${COMPONENT}`, ["use server", "use cache"]],
    ["and nothing else", `"use client"`, ["use client"]],
    ["beside the engine's own", `"use strict"\n"use client"\n${COMPONENT}`, ["use client"]],
    ["alone, the engine's own", `"use strict"\n${COMPONENT}`, []],
    ["behind an import", `import "./a"\n"use client"\n${COMPONENT}`, []],
    ["behind an empty statement", `;"use client"\n${COMPONENT}`, []],
    ["in parentheses", `("use client")\n${COMPONENT}`, []],
    ["in backticks", `\`use client\`\n${COMPONENT}`, []],
    ["as the start of an expression", `"use client".trim()\n${COMPONENT}`, []],
    [
      "spelled with an escape, which is another directive",
      `"use${BACKSLASH}x20client"\n${COMPONENT}`,
      [`use${BACKSLASH}x20client`],
    ],
    ["in a function's body", `export function f() { "use server" }`, []],
  ])("are read %s", async (_label, source, directives) => {
    for (const path of ["src/a.tsx", "src/a.js"]) {
      expect((await parseSource(source, path)).directives).toEqual(directives)
    }
  })

  it("are none of a component file's, whose scripts are the compiler's to place", async () => {
    const source = `<script setup>\n"use client"\nconst a = 1\n</script>`
    expect((await parseSource(source, "src/a.vue")).directives).toBeUndefined()
  })
})
