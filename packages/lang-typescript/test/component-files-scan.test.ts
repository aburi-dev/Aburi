import { delta, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { changedSymbols, diffOfEdit, scanWithoutWarnings } from "./fixtures/scan"

const workspace = useScratchWorkspace("component-files")

const COMPOSABLE = [
  "export function useCounter(start = 0) {",
  "  return { count: start, increment(by: number) { return by } }",
  "}",
  "",
].join("\n")

function counter({ start = "", step = "1", label = "{{ count }}" } = {}): string {
  return [
    '<script setup lang="ts">',
    'import { useCounter } from "../composables/counter"',
    `const { count, increment } = useCounter(${start})`,
    `function bump() { increment(${step}) }`,
    "</script>",
    "",
    `<template><button @click="bump">${label}</button></template>`,
    "",
  ].join("\n")
}

/** A Vue component written with the Options API, its one method opening with `guard`. */
function optionsForm(guard = ""): string {
  return [
    "<script>",
    "export default {",
    "  methods: {",
    "    submit() {",
    guard,
    "      archive()",
    "    },",
    "  },",
    "}",
    "</script>",
    "",
    '<template><button @click="submit">Save</button></template>',
    "",
  ].join("\n")
}

const BADGE = [
  "<script>",
  '  import { useCounter } from "../composables/counter"',
  "  const { count } = useCounter()",
  "</script>",
  "",
  "<span>{count}</span>",
  "",
].join("\n")

describe("scan — Vue and Svelte components", () => {
  it("resolves a component's calls into the modules it imports, and a construction of a component", async () => {
    await workspace.writeSource("src/composables/counter.ts", COMPOSABLE)
    await workspace.writeSource("src/components/Counter.vue", counter())
    await workspace.writeSource("src/lib/Badge.svelte", BADGE)
    await workspace.writeSource(
      "src/main.ts",
      'import Badge from "./lib/Badge.svelte"\nexport function mount() { return new Badge({ target: document.body }) }\n',
    )

    const ir = await scanWithoutWarnings(workspace.root)

    const resolvedCalls = (id: string) =>
      ir.symbols.find((s) => s.id === id)?.calls.map((c) => [c.target, c.resolved])
    expect(resolvedCalls("ts:src/components/Counter.vue#<default>")).toEqual([
      ["useCounter", "ts:src/composables/counter.ts#useCounter"],
    ])
    expect(resolvedCalls("ts:src/lib/Badge.svelte#<default>")).toEqual([
      ["useCounter", "ts:src/composables/counter.ts#useCounter"],
    ])
    expect(resolvedCalls("ts:src/main.ts#mount")).toEqual([
      ["Badge", "ts:src/lib/Badge.svelte#<default>"],
    ])
    expect(ir.workspace.languages).toEqual(["ts"])
  })

  it("resolves a construction of a component whose script runs nothing, but not by a path without its extension", async () => {
    await workspace.writeSource(
      "src/lib/Label.svelte",
      "<script>\n  export let text\n</script>\n\n<span>{text}</span>\n",
    )
    await workspace.writeSource(
      "src/main.ts",
      [
        'import Label from "./lib/Label.svelte"',
        'import Unresolved from "./lib/Label"',
        "export function mount() { return new Label({ target: document.body }) }",
        "export function guess() { return new Unresolved({ target: document.body }) }",
        "",
      ].join("\n"),
    )

    const ir = await scanWithoutWarnings(workspace.root)

    const resolvedCalls = (id: string) =>
      ir.symbols.find((s) => s.id === id)?.calls.map((c) => [c.target, c.resolved])
    expect(resolvedCalls("ts:src/main.ts#mount")).toEqual([
      ["Label", "ts:src/lib/Label.svelte#<default>"],
    ])
    expect(resolvedCalls("ts:src/main.ts#guess")).toEqual([["Unresolved", null]])
  })

  it("reports no change for a line added to a template written above the script", async () => {
    const component = (template: string[]) =>
      [
        "<template>",
        ...template,
        "</template>",
        '<script setup lang="ts">',
        'import { useCounter } from "../composables/counter"',
        "const { count, increment } = useCounter()",
        "function bump() { increment(1) }",
        "</script>",
        "",
      ].join("\n")
    await workspace.writeSource("src/composables/counter.ts", COMPOSABLE)

    const diff = await diffOfEdit(
      workspace,
      "src/components/Counter.vue",
      component(['  <button @click="bump">{{ count }}</button>']),
      component(["  <h2>Counter</h2>", '  <button @click="bump">{{ count }}</button>']),
    )

    expect(diff.symbols).toEqual([])
  })

  it.each([
    ["the step a handler passes", { step: "2" }, ["bump"]],
    [
      "the composable call the component makes",
      { start: "10" },
      ["<default>", "count", "increment"],
    ],
    ["the template alone", { label: "Count: {{ count }}" }, []],
  ])("reports an edit of %s on the Symbols that hold it", async (_label, edit, changed) => {
    await workspace.writeSource("src/composables/counter.ts", COMPOSABLE)

    const diff = await diffOfEdit(workspace, "src/components/Counter.vue", counter(), counter(edit))

    expect(changedSymbols(diff).map((change) => change.name)).toEqual(changed)
    expect(diff.symbols.filter((change) => change.status !== "changed")).toEqual([])
  })

  it("reports a guard added to an Options API component's method as a logic change of its <default>", async () => {
    const diff = await diffOfEdit(
      workspace,
      "src/components/Form.vue",
      optionsForm(),
      optionsForm('      if (this.readonly) throw new Error("read-only")'),
    )

    expect(changedSymbols(diff)).toMatchObject([
      { name: "<default>", ...delta({ logicChanged: true, syntaxChanged: true }) },
    ])
    expect(diff.symbols.filter((change) => change.status !== "changed")).toEqual([])
  })
})
