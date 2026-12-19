import type { Tree } from "web-tree-sitter"

/** A single-file component format whose code is the `<script>` blocks of a markup file. */
export type ComponentFormat = "vue" | "svelte"

/** The language a script block is written in, as its `lang` or `type` names it. */
export type ScriptLanguage = "ts" | "tsx" | "js" | "jsx"

export interface ComponentScript {
  /** The block's content, between its tags, as code-unit offsets into the file. */
  readonly start: number
  readonly end: number
  readonly language: ScriptLanguage
  /**
   * `instance` for the code that runs once for each instance of the component (Vue's
   * `<script setup>`, Svelte's `<script>`), `module` for the code that runs once, when the module
   * is loaded (Vue's `<script>`, Svelte's `<script module>`).
   */
  readonly scope: "instance" | "module"
}

const COMPONENT_EXTENSIONS: ReadonlyMap<string, ComponentFormat> = new Map([
  [".vue", "vue"],
  [".svelte", "svelte"],
])

export const COMPONENT_FILE_EXTENSIONS: readonly string[] = [...COMPONENT_EXTENSIONS.keys()]

export function componentFormatOf(extension: string): ComponentFormat | null {
  return COMPONENT_EXTENSIONS.get(extension) ?? null
}

const LANGUAGES: ReadonlyMap<string, ScriptLanguage> = new Map([
  ["ts", "ts"],
  ["typescript", "ts"],
  ["tsx", "tsx"],
  ["js", "js"],
  ["javascript", "js"],
  ["jsx", "jsx"],
])

// The `type` values a browser runs as script, and the TypeScript ones a preprocessor accepts.
const SCRIPT_TYPES: ReadonlyMap<string, ScriptLanguage> = new Map([
  ["module", "js"],
  ["text/javascript", "js"],
  ["application/javascript", "js"],
  ["text/ecmascript", "js"],
  ["text/typescript", "ts"],
  ["application/typescript", "ts"],
])

const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
])

const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set(["script", "style"])

type Attributes = ReadonlyMap<string, string | true>

interface StartTag {
  readonly name: string
  readonly attributes: Attributes
  readonly selfClosing: boolean
  /** Just past the tag's `>`. */
  readonly end: number
}

/**
 * The component's own script blocks, in the order written: the `<script>` elements at the top
 * level of the markup, which the compiler reads as the component's code. One written deeper (in
 * an element, as `<svelte:head>` holds one) is markup the page renders, one with a `src` holds no
 * code of the file's, and one whose `type` no browser runs as script (`application/ld+json`) is
 * data.
 */
export function componentScripts(source: string, format: ComponentFormat): ComponentScript[] {
  const scripts: ComponentScript[] = []
  const open: string[] = []
  let at = 0
  while (at < source.length) {
    const next = nextMarkup(source, at, format)
    if (next === -1) break
    at = next
    if (source.startsWith("<!--", at)) {
      at = endOf(source, "-->", at + 4)
      continue
    }
    if (source[at] !== "<") {
      at = format === "vue" ? endOf(source, "}}", at + 2) : skipBraces(source, at)
      continue
    }
    const following = source[at + 1] ?? ""
    if (following === "!" || following === "?") {
      at = endOf(source, ">", at + 2)
      continue
    }
    if (following === "/") {
      at = closeTag(source, at, open)
      continue
    }
    if (!/[A-Za-z]/.test(following)) {
      at += 1
      continue
    }
    const tag = startTag(source, at, format)
    at = tag.end
    const name = tag.name.toLowerCase()
    const topLevel = open.length === 0
    if (tag.selfClosing || VOID_ELEMENTS.has(name)) continue
    if (RAW_TEXT_ELEMENTS.has(name) || (topLevel && format === "vue" && isRawBlock(tag))) {
      const close = closingTagAt(source, name, at)
      if (topLevel && name === "script") {
        const script = scriptOf(tag.attributes, format, at, close)
        if (script !== null) scripts.push(script)
      }
      at = endOf(source, ">", close)
      continue
    }
    open.push(name)
  }
  return scripts
}

const SCRIPTS_BY_TREE = new WeakMap<Tree, readonly ComponentScript[]>()

export function rememberComponentScripts(tree: Tree, scripts: readonly ComponentScript[]): void {
  SCRIPTS_BY_TREE.set(tree, scripts)
}

/** The script blocks a component file's tree was read from, or null for a module file's. */
export function componentScriptsOf(tree: Tree): readonly ComponentScript[] | null {
  return SCRIPTS_BY_TREE.get(tree) ?? null
}

/**
 * The scripts at their own offsets, lines and columns, and everything else spaces but its line
 * breaks, except that the code unit after each script `separated` holds, its end tag's `<`, is a
 * `;` that ends the statement the script ends with.
 */
export function maskedToScripts(
  source: string,
  scripts: readonly ComponentScript[],
  separated: readonly ComponentScript[] = [],
): string {
  const blank = (text: string) => text.replace(/[^\n\r]/g, " ")
  let masked = ""
  let at = 0
  for (const script of scripts) {
    masked += blank(source.slice(at, script.start)) + source.slice(script.start, script.end)
    at = script.end
    if (separated.includes(script) && at < source.length) {
      masked += ";"
      at += 1
    }
  }
  return masked + blank(source.slice(at))
}

/** The scripts a top-level statement starts in and runs on past the end of. */
export function scriptsCrossed(tree: Tree, scripts: readonly ComponentScript[]): ComponentScript[] {
  const crossed = new Set<ComponentScript>()
  for (const statement of tree.rootNode.namedChildren) {
    if (statement === null) continue
    const script = scriptHolding(scripts, statement.startIndex)
    if (script !== null && statement.endIndex > script.end) crossed.add(script)
  }
  return [...crossed]
}

/** The script whose code holds the code unit at `offset`, or null. */
export function scriptHolding(
  scripts: readonly ComponentScript[],
  offset: number,
): ComponentScript | null {
  return scripts.find(({ start, end }) => offset >= start && offset < end) ?? null
}

// A Vue root block other than an HTML template is the content of another language: a `<style>`,
// a custom block (`<i18n>`, `<docs>`), a `<template lang="pug">`.
function isRawBlock(tag: StartTag): boolean {
  if (tag.name.toLowerCase() !== "template") return true
  const lang = tag.attributes.get("lang")
  return typeof lang === "string" && lang.toLowerCase() !== "html"
}

function scriptOf(
  attributes: Attributes,
  format: ComponentFormat,
  start: number,
  end: number,
): ComponentScript | null {
  if (attributes.has("src")) return null
  const language = languageOf(attributes)
  if (language === null) return null
  const scope =
    format === "vue"
      ? attributes.has("setup")
        ? "instance"
        : "module"
      : attributes.has("module") || attributes.get("context") === "module"
        ? "module"
        : "instance"
  return { start, end, language, scope }
}

function languageOf(attributes: Attributes): ScriptLanguage | null {
  const lang = attributes.get("lang")
  if (typeof lang === "string") return LANGUAGES.get(lang.toLowerCase()) ?? null
  const type = attributes.get("type")
  if (typeof type === "string") return SCRIPT_TYPES.get(type.toLowerCase()) ?? null
  return "js"
}

/** Where the next tag, comment or expression starts, or -1 when none does. */
function nextMarkup(source: string, from: number, format: ComponentFormat): number {
  for (let at = from; at < source.length; at++) {
    const char = source[at]
    if (char === "<") return at
    if (char === "{" && (format === "svelte" || source[at + 1] === "{")) return at
  }
  return -1
}

function startTag(source: string, from: number, format: ComponentFormat): StartTag {
  let at = from + 1
  const nameStart = at
  while (at < source.length && !/[\s/>]/.test(source[at] ?? "")) at += 1
  const name = source.slice(nameStart, at)
  const attributes = new Map<string, string | true>()
  while (at < source.length) {
    const char = source[at] ?? ""
    if (/\s/.test(char)) {
      at += 1
    } else if (char === ">") {
      return { name, attributes, selfClosing: false, end: at + 1 }
    } else if (char === "/" && source[at + 1] === ">") {
      return { name, attributes, selfClosing: true, end: at + 2 }
    } else if (char === "{" && format === "svelte") {
      at = skipBraces(source, at)
    } else {
      at = attribute(source, at, format, attributes)
    }
  }
  return { name, attributes, selfClosing: false, end: source.length }
}

/** Reads one attribute into `attributes`, returning where the next starts. */
function attribute(
  source: string,
  from: number,
  format: ComponentFormat,
  attributes: Map<string, string | true>,
): number {
  let at = from
  while (at < source.length && !/[\s=>]/.test(source[at] ?? "")) {
    if (source[at] === "/" && source[at + 1] === ">") break
    at += 1
  }
  const name = source.slice(from, Math.max(at, from + 1)).toLowerCase()
  at = Math.max(at, from + 1)
  let afterSpace = at
  while (afterSpace < source.length && /\s/.test(source[afterSpace] ?? "")) afterSpace += 1
  if (source[afterSpace] !== "=") {
    attributes.set(name, true)
    return at
  }
  at = afterSpace + 1
  while (at < source.length && /\s/.test(source[at] ?? "")) at += 1
  const quote = source[at]
  if (quote === '"' || quote === "'") {
    const close = source.indexOf(quote, at + 1)
    const end = close === -1 ? source.length : close
    attributes.set(name, source.slice(at + 1, end))
    return Math.min(end + 1, source.length)
  }
  if (quote === "{" && format === "svelte") {
    const end = skipBraces(source, at)
    attributes.set(name, source.slice(at, end))
    return end
  }
  const valueStart = at
  while (at < source.length && !/[\s>]/.test(source[at] ?? "")) at += 1
  attributes.set(name, source.slice(valueStart, at))
  return at
}

// An end tag closes the innermost element of its name and every element opened inside it, as
// HTML closes the `<li>` and `<p>` a page leaves open.
function closeTag(source: string, from: number, open: string[]): number {
  let at = from + 2
  const nameStart = at
  while (at < source.length && !/[\s/>]/.test(source[at] ?? "")) at += 1
  const name = source.slice(nameStart, at).toLowerCase()
  const index = open.lastIndexOf(name)
  if (index !== -1) open.length = index
  return endOf(source, ">", at)
}

/** Where the raw text that started at `from` ends: at `</name`, whatever case it is written in. */
function closingTagAt(source: string, name: string, from: number): number {
  for (let at = source.indexOf("</", from); at !== -1; at = source.indexOf("</", at + 2)) {
    const after = at + 2 + name.length
    if (
      source.slice(at + 2, after).toLowerCase() === name &&
      (after === source.length || /[\s/>]/.test(source[after] ?? ""))
    ) {
      return at
    }
  }
  return source.length
}

function endOf(source: string, terminator: string, from: number): number {
  const found = source.indexOf(terminator, from)
  return found === -1 ? source.length : found + terminator.length
}

/** Just past the `}` that closes the brace at `from`, past the strings and templates inside. */
function skipBraces(source: string, from: number): number {
  let depth = 0
  let at = from
  while (at < source.length) {
    const char = source[at]
    if (char === '"' || char === "'") {
      at = skipString(source, at)
    } else if (char === "`") {
      at = skipTemplate(source, at)
    } else if (char === "{") {
      depth += 1
      at += 1
    } else if (char === "}") {
      depth -= 1
      at += 1
      if (depth === 0) return at
    } else {
      at += 1
    }
  }
  return source.length
}

// A string ends at its line's end too, so a quote that opens none (`{don't}`) costs one line.
function skipString(source: string, from: number): number {
  const quote = source[from]
  let at = from + 1
  while (at < source.length) {
    const char = source[at]
    if (char === "\\") at += 2
    else if (char === quote) return at + 1
    else if (char === "\n") return at
    else at += 1
  }
  return source.length
}

function skipTemplate(source: string, from: number): number {
  let at = from + 1
  while (at < source.length) {
    const char = source[at]
    if (char === "\\") at += 2
    else if (char === "`") return at + 1
    else if (char === "$" && source[at + 1] === "{") at = skipBraces(source, at + 1)
    else at += 1
  }
  return source.length
}
