import { describe, expect, it } from "vitest"
import { callsOf, importsOf, namesOf, parseErrorsOf, symbolOf } from "./fixtures/ctx"

const VUE = "src/Counter.vue"
const SVELTE = "src/Counter.svelte"
const COMPONENT = "<default>"

/** The names a component's scripts declare, beside the component every file of one is. */
async function declaredIn(source: string, path: string): Promise<string[]> {
  return (await namesOf(source, path)).filter((name) => name !== COMPONENT)
}

describe("the code a component file is read for", () => {
  it.each([
    [
      "Vue's two scripts, and neither its template nor its style",
      VUE,
      [
        "<template><p>{{ shared + local }}</p></template>",
        '<script lang="ts">',
        "export const shared = 1",
        "</script>",
        '<script setup lang="ts">',
        "const local = 2",
        "</script>",
        "<style>",
        "p::before { content: '<script>const fake = 1</script>' }",
        "</style>",
      ],
      ["local", "shared"],
    ],
    [
      "Vue's script after custom blocks holding script tags as text",
      VUE,
      [
        "<i18n>",
        '{ "en": { "tag": "<script>const fake = 1</script>" } }',
        "</i18n>",
        '<template lang="pug">',
        "p <script>const fake = 2</script>",
        "</template>",
        "<script setup>",
        "const real = 1",
        "</script>",
      ],
      ["real"],
    ],
    [
      "Vue's script after a custom block whose name holds punctuation",
      VUE,
      [
        "<docs(v1)>",
        "<script>const fake = 1</script>",
        "</DOCS(V1)>",
        "<script setup>",
        "const real = 1",
        "</script>",
      ],
      ["real"],
    ],
    [
      "Vue's script, not one its template renders, nor one written in an interpolation or a comment",
      VUE,
      [
        "<template>",
        "  <div><script>const fake = 1</script></div>",
        "  <p :title=\"a > b ? '<script>' : ''\">{{ a < b ? \"<script>\" : c }}</p>",
        "</template>",
        "<!-- <script>const fake = 2</script> -->",
        "<script setup>",
        "const real = 1",
        "</script>",
      ],
      ["real"],
    ],
    [
      "Vue's script after a v-pre element, whose braces open no interpolation",
      VUE,
      ["<template><p v-pre>{{ </p></template>", "<script setup>", "const real = 1", "</script>"],
      ["real"],
    ],
    [
      "Vue's script whose lang is empty, as JavaScript",
      VUE,
      ['<script setup lang="">', "const real = 1", "</script>"],
      ["real"],
    ],
    [
      "Svelte's module and instance scripts, and not one its <svelte:head> renders",
      SVELTE,
      [
        '<script context="module">',
        "export const shared = 1",
        "</script>",
        "<script>",
        "export let name",
        "</script>",
        "<svelte:head>",
        "  <script>const fake = 1</script>",
        "</svelte:head>",
        "<p>{name}</p>",
      ],
      ["name", "shared"],
    ],
    [
      "Svelte 5's <script module>",
      SVELTE,
      ["<script module>", "export const shared = 1", "</script>"],
      ["shared"],
    ],
    [
      "Svelte's script after expressions, attributes and elements a page leaves open",
      SVELTE,
      [
        `<p title={a > b ? "<script>" : \`\${c}\`}>{a < b ? "<script>" : \`<\${d}>\`}</p>`,
        "<ul><li>one<li>two</ul>",
        "<img src=a.png alt='<script>'><br/>",
        "<script>",
        "const real = 1",
        "</script>",
      ],
      ["real"],
    ],
    [
      "Svelte's script after expressions holding a quote in a regular expression, a comment and a template",
      SVELTE,
      [
        `<p>{name.replace(/'/g, "")}</p>`,
        "<p>{/* don't */ x}</p>",
        `<p title="x{a ? "q" : 'r'}y">{\`a\${"}"}b\`}</p>`,
        "<script>",
        "const real = 1",
        "</script>",
      ],
      ["real"],
    ],
    [
      "Svelte's script after a <p> a <div> closes",
      SVELTE,
      ["<p>Intro", "<div>Body</div>", "<script>", "const real = 1", "</script>"],
      ["real"],
    ],
    [
      "Svelte's script, not one a block renders",
      SVELTE,
      [
        "{#if shown}<script>const fake = 1</script>{/if}",
        "<script>",
        "const real = 1",
        "</script>",
      ],
      ["real"],
    ],
    [
      "no script that holds no code of the file's own",
      SVELTE,
      [
        '<script src="./legacy.js"></script>',
        '<script type="application/ld+json">{ "fake": 1 }</script>',
        '<script lang="coffee">fake = 1</script>',
      ],
      [],
    ],
  ])("is %s", async (_label, path, lines, names) => {
    expect(await declaredIn(lines.join("\n"), path)).toEqual(names)
  })
})

describe("markup a component's compiler refuses", () => {
  it.each([
    [
      "an unclosed comment",
      VUE,
      ["<template><!-- TODO </template>", "<script setup>", "const real = 1", "</script>"],
      ["1:11 unclosed comment"],
      ["real"],
    ],
    [
      "an unclosed interpolation, after text of more than one code unit a character",
      VUE,
      [
        "<template><p>日本語 {{ count</p></template>",
        "<script setup>",
        "const real = 1",
        "</script>",
      ],
      ["1:18 unclosed interpolation"],
      ["real"],
    ],
    [
      "an attribute value no quote closes",
      VUE,
      [
        '<template><div title="oops>{{ msg }}</div></template>',
        "<script setup>",
        "const real = 1",
        "</script>",
      ],
      ["1:22 unclosed attribute value"],
      ["real"],
    ],
    [
      "an attribute value a later attribute's quote closes, which takes the script as the compiler does",
      VUE,
      [
        '<template><div title="oops>{{ msg }}</div></template>',
        '<script setup lang="ts">',
        "const real = 1",
        "</script>",
      ],
      ["2:23 unexpected quote in attribute name", "1:1 unclosed <template>"],
      [],
    ],
    [
      "an unclosed expression",
      SVELTE,
      ["<p>{count</p>", "<script>", "const real = 1", "</script>"],
      ["1:4 unclosed expression"],
      ["real"],
    ],
    [
      "an unclosed tag",
      SVELTE,
      ["<script>", "const real = 1", "</script>", '<div class="a"'],
      ["4:1 unclosed tag"],
      ["real"],
    ],
    [
      "an unclosed element",
      SVELTE,
      ["<script>", "const real = 1", "</script>", "<div>"],
      ["4:1 unclosed <div>"],
      ["real"],
    ],
    [
      "an unclosed block, which takes the script",
      SVELTE,
      ["{#if shown}", "<script>", "const real = 1", "</script>"],
      ["1:1 unclosed {#if}"],
      [],
    ],
    [
      "an unclosed style, read on as markup",
      VUE,
      ["<style>", "p {}", "<script setup>", "const real = 1", "</script>"],
      ["1:1 unclosed <style>"],
      ["real"],
    ],
    [
      "an unclosed script, which runs to the end of the file",
      VUE,
      ["<script setup>", "const real = 1", ""],
      ["1:1 unclosed <script>"],
      ["real"],
    ],
  ])("is %s, a parse error where it is written", async (_label, path, lines, errors, names) => {
    const source = lines.join("\n")

    expect(await parseErrorsOf(source, path)).toEqual(errors)
    expect(await declaredIn(source, path)).toEqual(names)
  })
})

describe("a component file's positions", () => {
  const SOURCE = [
    "<template>",
    "  <p>日本語 {{ count }}</p>",
    "</template>",
    "",
    '<script setup lang="ts">',
    'import { ref } from "vue"',
    "const count = ref(0)",
    "const = 1",
    "</script>",
    "",
  ].join("\n")

  it("are the file's own lines and columns, for a Symbol, an import and a parse error", async () => {
    expect((await symbolOf(SOURCE, "ts:src/Counter.vue#count", VUE)).source).toMatchObject({
      startLine: 7,
      endLine: 7,
    })
    expect((await importsOf(SOURCE, VUE)).imports).toEqual([
      { source: "vue", symbols: ["ref"], line: 6, dynamic: false },
    ])
    expect(await parseErrorsOf(SOURCE, VUE)).toEqual(["8:1 syntax error"])
  })
})

describe("the grammar a component file is read with", () => {
  it.each([
    ['lang="ts"', "const n = <number>value", []],
    ['lang="ts" type="application/ld+json"', "const n = <number>value", []],
    ['type="text/typescript"', "const n = <number>value", []],
    ['lang="tsx"', "const n = <number>value", ["2:1 syntax error"]],
    ['lang="tsx"', "const view = <p />", []],
    ["no lang", "const view = <p />", []],
  ])("for a script with %s reads `%s` with errors %j", async (lang, code, errors) => {
    const attribute = lang === "no lang" ? "" : ` ${lang}`
    const source = `<script setup${attribute}>\n${code}\n</script>\n`

    expect(await parseErrorsOf(source, VUE)).toEqual(errors)
  })
})

describe("a component's instance script", () => {
  const COUNTER = [
    '<script setup lang="ts">',
    'import { onMounted, ref, watch } from "vue"',
    'import { useFetch } from "./fetch"',
    "const count = ref(0)",
    'const { data } = useFetch("/count")',
    "function save() { api.save(count.value) }",
    "onMounted(() => load())",
    "watch(count, save)",
    "</script>",
    '<template><button @click="save">{{ data }}</button></template>',
  ].join("\n")

  it("runs as the component, its default export, what no Symbol of its own walks", async () => {
    expect(await symbolOf(COUNTER, "ts:src/Counter.vue#<default>", VUE)).toMatchObject({
      kind: "function",
      name: "<default>",
      visibility: "public",
      signature: null,
      derivedBy: ["component-script"],
      source: { file: VUE, startLine: 5, endLine: 8 },
    })
    expect(await callsOf(COUNTER, "ts:src/Counter.vue#<default>", VUE)).toEqual([
      "useFetch",
      "onMounted",
      "load",
      "watch",
    ])
  })

  it("leaves its declarations to Symbols of their own, under their own names", async () => {
    const symbols = await namesOf(COUNTER, VUE)

    expect(symbols).toEqual(["<default>", "count", "data", "save"])
    expect(await callsOf(COUNTER, "ts:src/Counter.vue#count", VUE)).toEqual(["ref"])
    expect(await callsOf(COUNTER, "ts:src/Counter.vue#save", VUE)).toEqual(["api.save"])
  })

  it.each([
    ["a construction", "const store = new Store()", ["Store"]],
    ["a destructured rune", "let { label } = $props()", ["$props"]],
    ["a reactive statement", "$: doubled = double(count)", ["double"]],
    ["a class's heritage", "const { A } = { A: class extends mixin(Base) {} }", ["mixin"]],
    [
      "a class's static block",
      "const { A } = { A: class { static { register() } } }",
      ["register"],
    ],
    ["a method's computed key", "const { m } = { [key()]() { track() } }", ["key", "track"]],
    ["a class member's decorator", "const { A } = { A: class { @logged() m() {} } }", ["logged"]],
  ])("calls what %s calls", async (_label, code, calls) => {
    const source = `<script>\nexport let count\n${code}\n</script>\n`

    expect(await callsOf(source, "ts:src/Counter.svelte#<default>", SVELTE)).toEqual(calls)
  })

  it.each([
    ["a value calling only in a function it holds", "const { f } = { f: () => track() }"],
    ["a value calling only in a method it holds", "const { m } = { m() { track() } }"],
    ["a value calling only in an accessor", "const { v } = { get v() { return track() } }"],
    [
      "a class calling only in its methods and instance fields",
      "const { A } = { A: class { f = track(); m() { track() } } }",
    ],
    ["a value calling nothing", 'const label = "count"'],
  ])("calls nothing for %s", async (_label, code) => {
    const source = `<script>\nexport let count\n${code}\n</script>\n`

    expect(await callsOf(source, "ts:src/Counter.svelte#<default>", SVELTE)).toEqual([])
  })

  it("leaves the module script's statements to `<module>`, which runs once", async () => {
    const source = [
      "<script>",
      "registerElement()",
      "</script>",
      "<script setup>",
      "onMounted(load)",
      "</script>",
    ].join("\n")

    expect(await callsOf(source, "ts:src/Counter.vue#<module>", VUE)).toEqual(["registerElement"])
    expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual(["onMounted"])
  })

  it("is folded with the default export the module script writes", async () => {
    const source = [
      '<script lang="ts">',
      'import { defineComponent } from "vue"',
      "export default defineComponent({ inheritAttrs: false })",
      "</script>",
      '<script setup lang="ts">',
      "onMounted(load)",
      "</script>",
    ].join("\n")

    expect((await symbolOf(source, "ts:src/Counter.vue#<default>", VUE)).derivedBy).toEqual([
      "export-default",
      "component-script",
      "declaration-merged",
    ])
    expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual([
      "defineComponent",
      "onMounted",
    ])
  })

  it.each([
    ["alone", [], ["export-default"], ["Error", "archive"]],
    [
      "folded with the instance script",
      ["<script setup>", "onMounted(load)", "</script>"],
      ["export-default", "component-script", "declaration-merged"],
      ["Error", "archive", "onMounted"],
    ],
  ])(
    "walks the functions of an Options API object the module script exports, %s",
    async (_label, setup, derivedBy, calls) => {
      const source = [
        "<script>",
        "export default {",
        "  methods: {",
        "    submit() {",
        '      if (this.readonly) throw new Error("read-only")',
        "      archive()",
        "    },",
        "  },",
        "}",
        "</script>",
        ...setup,
        '<template><button @click="submit">Save</button></template>',
      ].join("\n")

      expect(await symbolOf(source, "ts:src/Counter.vue#<default>", VUE)).toMatchObject({
        kind: "const",
        derivedBy,
      })
      expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual(calls)
    },
  )

  it("survives the repair of a line the grammar misreads", async () => {
    const source = [
      '<script setup lang="ts">',
      'const rules: import("./m").Rule[] = []',
      "onMounted(load)",
      "</script>",
    ].join("\n")

    expect(await parseErrorsOf(source, VUE)).toEqual([])
    expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual(["onMounted"])
  })
})

describe("a component that runs nothing", () => {
  it.each([
    ["whose instance script only declares", "<script setup>\nconst step = 1\n</script>\n", 3],
    ["with no script", "<template><p>{{ 1 }}</p></template>\n", 1],
    ["whose module script exports no component", "<script>\nexport const n = 1\n</script>", 3],
  ])("is still the module's default export, the whole file, %s", async (_label, source, lines) => {
    expect(await symbolOf(source, "ts:src/Counter.vue#<default>", VUE)).toMatchObject({
      kind: "function",
      visibility: "public",
      signature: null,
      derivedBy: ["component-script"],
      source: { file: VUE, startLine: 1, endLine: lines },
    })
    expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual([])
  })

  it("is the declaration its module script exports by name, and no other", async () => {
    const source = [
      "<script>",
      "const Counter = defineComponent({})",
      "export default Counter",
      "</script>",
    ].join("\n")

    expect(await namesOf(source, VUE)).toEqual(["Counter"])
  })

  it("is nothing in a module file, whose values run once", async () => {
    expect(await namesOf('const { data } = useFetch("/count")\n')).toEqual(["data"])
  })
})

describe("the end of a component's script", () => {
  it.each([
    [
      "on one line",
      ["<script>const config = load()</script><script setup>run(config)</script>"],
      1,
    ],
    [
      "in a line comment",
      ["<script>const config = load() // once</script><script setup>run(config)</script>"],
      1,
    ],
    [
      "before a script that opens with a parenthesis",
      [
        "<script>",
        "const config = load()",
        "</script>",
        "<script setup>",
        "(run)(config)",
        "</script>",
      ],
      2,
    ],
  ])("ends its last statement %s", async (_label, lines, line) => {
    const source = lines.join("\n")

    expect(await parseErrorsOf(source, VUE)).toEqual([])
    expect(await symbolOf(source, "ts:src/Counter.vue#config", VUE)).toMatchObject({
      source: { startLine: line, endLine: line },
    })
    expect(await callsOf(source, "ts:src/Counter.vue#config", VUE)).toEqual(["load"])
    expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual(["run"])
  })

  it.each([
    [
      "a template literal",
      ["<script>const note = `once</script><script setup>run()</script>"],
      "1:22 unclosed template literal",
    ],
    [
      "a comment",
      ["<script>", "const n = 1 /* once", "</script>", "<script setup>run() /* again */</script>"],
      "2:13 unclosed comment",
    ],
    [
      "a call",
      ["<script>", "configure(1,", "</script>", "<script setup>run()</script>"],
      "2:10 unclosed (",
    ],
  ])("closes %s its script leaves open, where it is reported", async (_label, lines, error) => {
    const source = lines.join("\n")

    expect(await parseErrorsOf(source, VUE)).toEqual([error])
    expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual(["run"])
  })

  it("reports a statement it cannot end where its script ends, at that script", async () => {
    const source = [
      '<script lang="tsx">',
      "const view = <div>",
      "</script>",
      '<script setup lang="tsx">',
      "const later = 1",
      "</script>",
    ].join("\n")

    expect(await parseErrorsOf(source, VUE)).toEqual([
      "1:20 statement runs past the end of its <script>",
      "2:1 syntax error",
    ])
  })

  it("closes a body its script leaves open, so the next script's code is its own", async () => {
    const source = [
      '<script lang="ts">',
      "export function helper() {",
      "  return 1",
      "</script>",
      '<script setup lang="ts">',
      "const count = ref(0)",
      "function save() {}",
      "</script>",
    ].join("\n")

    expect(await parseErrorsOf(source, VUE)).toEqual(["2:26 unclosed {"])
    expect(await declaredIn(source, VUE)).toEqual(["count", "helper", "save"])
    expect((await symbolOf(source, "ts:src/Counter.vue#helper", VUE)).source).toMatchObject({
      startLine: 2,
      endLine: 3,
    })
    expect(await callsOf(source, "ts:src/Counter.vue#count", VUE)).toEqual(["ref"])
  })
})
