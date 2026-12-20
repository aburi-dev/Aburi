import { expressionEnd } from "./code-lexing"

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

/** What reading a component found wrong where the grammar would not, or not there. */
export interface ComponentProblem {
  /** Where it is written, as a code-unit offset into the file. */
  readonly offset: number
  readonly message: string
}

export interface ComponentMarkup {
  readonly scripts: readonly ComponentScript[]
  /** Markup the compiler refuses, where reading it may have passed over a script. */
  readonly problems: readonly ComponentProblem[]
}

const COMPONENT_EXTENSIONS: ReadonlyMap<string, ComponentFormat> = new Map([
  [".vue", "vue"],
  [".svelte", "svelte"],
])

export const COMPONENT_FILE_EXTENSIONS: readonly string[] = [...COMPONENT_EXTENSIONS.keys()]

export function componentFormatOf(extension: string): ComponentFormat | null {
  return COMPONENT_EXTENSIONS.get(extension) ?? null
}

// An empty `lang` is no language, which the compilers read as JavaScript, and an empty `type` is a
// classic script.
const LANGUAGES: ReadonlyMap<string, ScriptLanguage> = new Map([
  ["", "js"],
  ["ts", "ts"],
  ["typescript", "ts"],
  ["tsx", "tsx"],
  ["js", "js"],
  ["javascript", "js"],
  ["jsx", "jsx"],
])

// The `type` values a browser runs as script, and the TypeScript ones a preprocessor accepts.
const SCRIPT_TYPES: ReadonlyMap<string, ScriptLanguage> = new Map([
  ["", "js"],
  ["module", "js"],
  ["text/javascript", "js"],
  ["application/javascript", "js"],
  ["text/ecmascript", "js"],
  ["text/typescript", "ts"],
  ["application/typescript", "ts"],
])

const VOID_ELEMENTS: ReadonlySet<string> = new Set([
  ...["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param"],
  ...["source", "track", "wbr"],
])

const RAW_TEXT_ELEMENTS: ReadonlySet<string> = new Set(["script", "style"])

// Svelte closes an element whose end tag HTML lets a page leave out when its parent opens one of
// these, as a browser does: `<p>` before a `<div>`.
const PARAGRAPH_CLOSERS = [
  ...["address", "article", "aside", "blockquote", "div", "dl", "fieldset", "footer", "form"],
  ...["h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "main", "menu", "nav", "ol"],
  ...["p", "pre", "section", "table", "ul"],
]
const OMITTED_END_TAGS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  (
    [
      ["li", ["li"]],
      ["dt", ["dt", "dd"]],
      ["dd", ["dt", "dd"]],
      ["p", PARAGRAPH_CLOSERS],
      ["rt", ["rt", "rp"]],
      ["rp", ["rt", "rp"]],
      ["optgroup", ["optgroup"]],
      ["option", ["option", "optgroup"]],
      ["thead", ["tbody", "tfoot"]],
      ["tbody", ["tbody", "tfoot"]],
      ["tfoot", ["tbody"]],
      ["tr", ["tr", "tbody"]],
      ["td", ["td", "th", "tr"]],
      ["th", ["td", "th", "tr"]],
    ] as const
  ).map(([element, openers]) => [element, new Set<string>(openers)]),
)

// `{/` opens a block's end tag unless a comment follows, as Svelte reads it.
const SVELTE_TAG = /\{\s*([#:@/])([a-z]+)/y

type Attributes = ReadonlyMap<string, string | true>

interface StartTag {
  readonly name: string
  readonly attributes: Attributes
  readonly selfClosing: boolean
  /** Just past the tag's `>`. */
  readonly end: number
}

/** An element, or a Svelte block, read but not yet closed. */
interface Opened {
  readonly name: string
  readonly block: boolean
  readonly start: number
  /** A Vue element under `v-pre`, whose text is never an interpolation. */
  readonly verbatim: boolean
}

interface Scan {
  readonly source: string
  readonly format: ComponentFormat
  readonly open: Opened[]
  readonly scripts: ComponentScript[]
  readonly problems: ComponentProblem[]
}

/**
 * The component's own script blocks, in the order written: the `<script>` elements at the top
 * level of the markup, which the compiler reads as the component's code. One written deeper (in
 * an element or a Svelte block, as `<svelte:head>` holds one) is markup the page renders, one with
 * a `src` holds no code of the file's, and one whose `type` no browser runs as script
 * (`application/ld+json`) is data. Markup that leaves the rest of the file unread, or that the
 * compiler refuses where it reads differently than written, is a problem.
 */
export function componentMarkup(source: string, format: ComponentFormat): ComponentMarkup {
  const scan: Scan = { source, format, open: [], scripts: [], problems: [] }
  const next = format === "svelte" ? /[<{]/g : /<|\{\{/g
  let at = 0
  while (at < source.length) {
    next.lastIndex = at
    const found = next.exec(source)
    if (found === null) break
    at = found[0] === "<" ? readTag(scan, found.index) : readExpression(scan, found.index)
  }
  const outermost = scan.open[0]
  if (outermost !== undefined) {
    const written = outermost.block ? `{#${outermost.name}}` : `<${outermost.name}>`
    problem(scan, outermost.start, `unclosed ${written}`)
  }
  return { scripts: scan.scripts, problems: scan.problems }
}

// A tag the source ends inside is read again as text, which can come upon the same problem twice.
function problem(scan: Scan, offset: number, message: string): void {
  if (scan.problems.some((known) => known.offset === offset)) return
  scan.problems.push({ offset, message })
}

/** Just past `terminator`, or, where nothing closes what opens at `at`, `from` and a problem. */
function through(
  scan: Scan,
  at: number,
  from: number,
  terminator: string,
  message: string,
): number {
  const found = scan.source.indexOf(terminator, from)
  if (found !== -1) return found + terminator.length
  problem(scan, at, message)
  return from
}

function readTag(scan: Scan, at: number): number {
  const { source } = scan
  if (source.startsWith("<!--", at)) return through(scan, at, at + 4, "-->", "unclosed comment")
  const following = source[at + 1] ?? ""
  if (following === "!" || following === "?") return through(scan, at, at + 2, ">", "unclosed tag")
  if (following === "/") return readEndTag(scan, at)
  if (!/[A-Za-z]/.test(following)) return at + 1
  return readElement(scan, at)
}

function readExpression(scan: Scan, at: number): number {
  if (scan.format === "vue") {
    if (scan.open.some((element) => element.verbatim)) return at + 2
    return through(scan, at, at + 2, "}}", "unclosed interpolation")
  }
  SVELTE_TAG.lastIndex = at
  const tag = SVELTE_TAG.exec(scan.source)
  if (tag?.[1] === "/") {
    const index = scan.open.findLastIndex((opened) => opened.block)
    if (index !== -1) scan.open.length = index
    return through(scan, at, at + tag[0].length, "}", "unclosed expression")
  }
  const end = expressionEnd(scan.source, at, tag === null ? at + 1 : at + tag[0].length)
  if (end === null) {
    problem(scan, at, "unclosed expression")
    return at + 1
  }
  if (tag?.[1] === "#")
    scan.open.push({ name: tag[2] ?? "", block: true, start: at, verbatim: false })
  return end
}

function readElement(scan: Scan, at: number): number {
  const tag = startTag(scan, at)
  if (tag === null) {
    problem(scan, at, "unclosed tag")
    return at + 1
  }
  const name = tag.name.toLowerCase()
  if (scan.format === "svelte") closeOmitted(scan.open, name)
  if (tag.selfClosing || VOID_ELEMENTS.has(name)) return tag.end
  const topLevel = scan.open.length === 0
  if (RAW_TEXT_ELEMENTS.has(name) || (topLevel && scan.format === "vue" && isRawBlock(tag))) {
    return readRawText(scan, tag, name, at, topLevel)
  }
  const verbatim = scan.format === "vue" && tag.attributes.has("v-pre")
  scan.open.push({ name, block: false, start: at, verbatim })
  return tag.end
}

// A top-level script left open is the rest of the file, as the compiler reads it. Any other
// element is read on as markup, so the scripts after it are still found.
function readRawText(
  scan: Scan,
  tag: StartTag,
  name: string,
  at: number,
  topLevel: boolean,
): number {
  const { source } = scan
  const close = closingTagAt(source, name, tag.end)
  const isScript = topLevel && name === "script"
  if (close === -1) problem(scan, at, `unclosed <${name}>`)
  if (isScript) {
    const script = scriptOf(
      tag.attributes,
      scan.format,
      tag.end,
      close === -1 ? source.length : close,
    )
    if (script !== null) scan.scripts.push(script)
  }
  if (close === -1) return isScript ? source.length : tag.end
  return through(scan, close, close + 2 + name.length, ">", "unclosed tag")
}

// An end tag closes the innermost element of its name in the innermost block, and every element
// opened inside it, as HTML closes the `<li>` and `<p>` a page leaves open.
function readEndTag(scan: Scan, at: number): number {
  const { source, open } = scan
  let nameEnd = at + 2
  while (nameEnd < source.length && !/[\s/>]/.test(source[nameEnd] ?? "")) nameEnd += 1
  const name = source.slice(at + 2, nameEnd).toLowerCase()
  for (let index = open.length - 1; index >= 0 && open[index]?.block !== true; index--) {
    if (open[index]?.name === name) {
      open.length = index
      break
    }
  }
  return through(scan, at, nameEnd, ">", "unclosed tag")
}

function closeOmitted(open: Opened[], name: string): void {
  const parent = open.at(-1)
  if (parent !== undefined && !parent.block && OMITTED_END_TAGS.get(parent.name)?.has(name)) {
    open.pop()
  }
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

// `lang` names what a preprocessor compiles the block from, so it wins over `type`.
function languageOf(attributes: Attributes): ScriptLanguage | null {
  const lang = attributes.get("lang")
  if (typeof lang === "string") return LANGUAGES.get(lang.toLowerCase()) ?? null
  const type = attributes.get("type")
  if (typeof type === "string") return SCRIPT_TYPES.get(type.toLowerCase()) ?? null
  return "js"
}

/** The start tag at `at`, or null where the source ends before its `>`. */
function startTag(scan: Scan, from: number): StartTag | null {
  const { source, format } = scan
  let at = from + 1
  while (at < source.length && !/[\s/>]/.test(source[at] ?? "")) at += 1
  const name = source.slice(from + 1, at)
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
      at = svelteExpressionEnd(scan, at)
    } else {
      at = attribute(scan, at, attributes)
    }
  }
  return null
}

/** Reads one attribute into `attributes`, returning where the next starts. */
function attribute(scan: Scan, from: number, attributes: Map<string, string | true>): number {
  const { source } = scan
  let at = from
  while (at < source.length && !/[\s=>]/.test(source[at] ?? "")) {
    if (source[at] === "/" && source[at + 1] === ">") break
    if (source[at] === '"' || source[at] === "'") {
      problem(scan, at, "unexpected quote in attribute name")
    }
    at += 1
  }
  at = Math.max(at, from + 1)
  const name = source.slice(from, at).toLowerCase()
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
    const close = quotedValueEnd(scan, at)
    if (close === null) {
      problem(scan, at, "unclosed attribute value")
      return at + 1
    }
    attributes.set(name, source.slice(at + 1, close))
    return close + 1
  }
  const valueStart = at
  while (at < source.length && !/[\s>]/.test(source[at] ?? "")) {
    at = source[at] === "{" && scan.format === "svelte" ? svelteExpressionEnd(scan, at) : at + 1
  }
  attributes.set(name, source.slice(valueStart, at))
  return at
}

/** The closing quote of the value quoted at `from`, past the Svelte expressions written in it. */
function quotedValueEnd(scan: Scan, from: number): number | null {
  const { source } = scan
  const quote = source[from]
  let at = from + 1
  while (at < source.length) {
    const char = source[at]
    if (char === quote) return at
    at = char === "{" && scan.format === "svelte" ? svelteExpressionEnd(scan, at) : at + 1
  }
  return null
}

function svelteExpressionEnd(scan: Scan, at: number): number {
  const end = expressionEnd(scan.source, at)
  if (end !== null) return end
  problem(scan, at, "unclosed expression")
  return at + 1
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
  return -1
}
