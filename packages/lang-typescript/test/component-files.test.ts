import { describe, expect, it } from "vitest"
import { callsOf, idsOf, importsOf, parseErrorsOf, symbolOf, symbolsOf } from "./fixtures/ctx"

const VUE = "src/Counter.vue"
const SVELTE = "src/Counter.svelte"

/** The qualified names of the Symbols a component file declares. */
async function namesIn(source: string, path: string): Promise<string[]> {
  return (await idsOf(source, path)).map((id) => id.slice(id.indexOf("#") + 1))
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
    expect(await namesIn(lines.join("\n"), path)).toEqual(names)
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
    const symbols = await symbolsOf(COUNTER, VUE)

    expect(symbols.map((s) => [s.name, s.kind, s.visibility])).toEqual([
      ["<default>", "function", "public"],
      ["count", "const", "internal"],
      ["data", "const", "internal"],
      ["save", "function", "internal"],
    ])
    expect(await callsOf(COUNTER, "ts:src/Counter.vue#count", VUE)).toEqual(["ref"])
    expect(await callsOf(COUNTER, "ts:src/Counter.vue#save", VUE)).toEqual(["api.save"])
  })

  it.each([
    ["a construction", "const store = new Store()", ["Store"]],
    ["a destructured rune", "let { label } = $props()", ["$props"]],
    ["a reactive statement", "$: doubled = double(count)", ["double"]],
    ["a value calling only in a function it holds", "const { f } = { f: () => track() }", null],
    ["a value calling nothing", 'const label = "count"', null],
  ])("takes %s as Svelte's component code, or leaves it", async (_label, code, calls) => {
    const source = `<script>\nexport let count\n${code}\n</script>\n`
    const ids = await idsOf(source, SVELTE)

    if (calls === null) {
      expect(ids).not.toContain("ts:src/Counter.svelte#<default>")
    } else {
      expect(await callsOf(source, "ts:src/Counter.svelte#<default>", SVELTE)).toEqual(calls)
    }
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

  it("is no Symbol where it declares alone", async () => {
    const source =
      "<script setup>\nconst step = 1\nfunction next(n) { return n + step }\n</script>\n"

    expect(await namesIn(source, VUE)).toEqual(["next", "step"])
  })
})

describe("the end of a component's script", () => {
  it.each([
    ["on one line", ["<script>const config = load()</script><script setup>run(config)</script>"]],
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
    ],
  ])("ends its last statement %s", async (_label, lines) => {
    const source = lines.join("\n")

    expect(await parseErrorsOf(source, VUE)).toEqual([])
    expect(await callsOf(source, "ts:src/Counter.vue#config", VUE)).toEqual(["load"])
    expect(await callsOf(source, "ts:src/Counter.vue#<default>", VUE)).toEqual(["run"])
  })
})
