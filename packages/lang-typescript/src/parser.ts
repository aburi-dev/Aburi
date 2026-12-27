import { fileURLToPath } from "node:url"
import { type Patch, reparsePatched, VendoredGrammar } from "@aburi/tree-sitter-support"
import type { ParseError, ParseResult, SourceFile } from "@aburi/types"
import { type Node, Parser, type Tree } from "web-tree-sitter"
import { walkDescendants } from "./ast-helpers"
import { callSignatureSeparators } from "./call-signature-separator"
import {
  COMPONENT_FILE_EXTENSIONS,
  type ComponentMarkup,
  type ComponentProblem,
  type ComponentScript,
  componentFormatOf,
  componentMarkup,
} from "./component-markup"
import {
  maskedToScripts,
  rememberComponent,
  scriptEnding,
  scriptsCrossed,
} from "./component-scripts"
import { moduleDirectives } from "./directives"
import { exportedNames } from "./exported-names"
import { type ImportTypePatch, importTypePatches, rememberImportTypes } from "./import-type-reparse"
import { extractImports, isTypeStarKeyword } from "./imports"
import { jsxStringCommentPatches } from "./jsx-string-comment"
import { lineOpeningNamePatches } from "./line-opening-names"
import {
  type RefusedModifierPatch,
  refusedModifierPatches,
  rememberRefusedModifiers,
} from "./refused-modifiers"
import { rememberJavaScript, typedTagCalledBy, typedTagOf } from "./typed-tag"

// Kept literal: bundlers rewrite only `new URL("<literal>", import.meta.url)` into an emitted asset,
// and a consumer's re-bundle of any other form looks for `wasm/` beside their own bundle.
const TYPESCRIPT_GRAMMAR = new VendoredGrammar(
  "@aburi/lang-typescript",
  fileURLToPath(new URL("../wasm/tree-sitter-typescript.wasm", import.meta.url)),
)
const TSX_GRAMMAR = new VendoredGrammar(
  "@aburi/lang-typescript",
  fileURLToPath(new URL("../wasm/tree-sitter-tsx.wasm", import.meta.url)),
)

const EXTENSION_GRAMMAR: ReadonlyMap<string, VendoredGrammar> = new Map([
  [".ts", TYPESCRIPT_GRAMMAR],
  [".mts", TYPESCRIPT_GRAMMAR],
  [".cts", TYPESCRIPT_GRAMMAR],
  [".tsx", TSX_GRAMMAR],
  [".js", TSX_GRAMMAR],
  [".mjs", TSX_GRAMMAR],
  [".cjs", TSX_GRAMMAR],
  [".jsx", TSX_GRAMMAR],
])

export const TYPESCRIPT_FILE_EXTENSIONS: readonly string[] = [
  ...EXTENSION_GRAMMAR.keys(),
  ...COMPONENT_FILE_EXTENSIONS,
]

const JAVASCRIPT_EXTENSIONS: ReadonlySet<string> = new Set([".js", ".mjs", ".cjs", ".jsx"])

export async function loadGrammars(): Promise<void> {
  await Promise.all([TYPESCRIPT_GRAMMAR, TSX_GRAMMAR].map((grammar) => grammar.load()))
}

export async function parseTypescriptFile(file: SourceFile): Promise<ParseResult<Tree>> {
  const { grammar, javascript, component } = readingOf(file)
  const language = await grammar.load()

  const parser = new Parser()
  try {
    parser.setLanguage(language)
    const {
      first,
      source,
      errors: readingErrors,
      anchor,
    } = firstParse(parser, file.content, component)
    const { tree, errors: repairErrors } = repairedOrFirst(parser, first, source, javascript)
    if (tree === null) {
      return {
        tree: null,
        errors: [
          {
            message: "web-tree-sitter Parser.parse returned null",
            line: 1,
            column: 1,
            recoverable: false,
          },
        ],
        imports: [],
      }
    }
    if (javascript) rememberJavaScript(tree)
    if (component !== null) rememberComponent(tree, { scripts: component.scripts, anchor })
    try {
      const syntaxErrors = collectParseErrors(tree, javascript)
      const { edges, errors: importErrors } = extractImports(tree, source)
      return {
        tree,
        errors: [...readingErrors, ...repairErrors, ...syntaxErrors, ...importErrors],
        imports: edges,
        exportedNames: exportedNames(tree),
        // A component's scripts are functions and modules of the compiler's making.
        ...(component === null ? { directives: moduleDirectives(tree) } : {}),
      }
    } catch (postParseError) {
      tree.delete()
      throw postParseError
    }
  } finally {
    parser.delete()
  }
}

function repairedOrFirst(
  parser: Parser,
  first: Tree | null,
  source: string,
  javascript: boolean,
): { tree: Tree | null; errors: ParseError[] } {
  if (first === null || !first.rootNode.hasError) return { tree: first, errors: [] }
  let importTypes: readonly ImportTypePatch[] = []
  let modifiers: readonly RefusedModifierPatch[] = []
  const repairs: readonly (readonly [string, () => readonly Patch[]])[] = [
    [
      "import() types",
      () => {
        importTypes = importTypePatches(first)
        return importTypes
      },
    ],
    ["generic call signatures", () => callSignatureSeparators(first, source)],
    ["names that open a line with in", () => lineOpeningNamePatches(first, source)],
    ["JSX strings opening with <!--", () => jsxStringCommentPatches(source)],
    [
      "modifiers the grammar refuses",
      () => {
        modifiers = refusedModifierPatches(source)
        return modifiers
      },
    ],
  ]
  const errors: ParseError[] = []
  let best = first
  let kept: readonly Patch[] = []
  // One repair at a time, each kept only where it leaves the tree less broken than those before.
  for (const [name, patchesOf] of repairs) {
    try {
      const patches = patchesOf()
      if (patches.length === 0) continue
      const repaired = reparsePatched(parser, best, source, [...kept, ...patches], (tree) =>
        damageOf(tree, javascript),
      )
      if (repaired === null) continue
      if (best !== first) best.delete()
      best = repaired.tree
      kept = repaired.patches
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      const message = `reparse of ${name} failed, keeping the parse without it: ${reason}`
      errors.push({ message, line: 1, column: 1, recoverable: true })
    }
  }
  if (best === first) return { tree: first, errors }
  rememberImportTypes(
    best,
    importTypes.filter((patch) => kept.includes(patch)),
  )
  rememberRefusedModifiers(
    best,
    modifiers.filter((patch) => kept.includes(patch)),
  )
  first.delete()
  return { tree: best, errors }
}

interface FileReading {
  readonly grammar: VendoredGrammar
  readonly javascript: boolean
  /** A component's markup; null for a module file. */
  readonly component: ComponentMarkup | null
}

function readingOf(file: SourceFile): FileReading {
  const extension = extensionOf(file.path)
  const format = componentFormatOf(extension)
  if (format === null) {
    return {
      grammar: pickGrammarForPath(file.path),
      javascript: JAVASCRIPT_EXTENSIONS.has(extension),
      component: null,
    }
  }
  const component = componentMarkup(file.content, format)
  const languages = new Set(component.scripts.map((script) => script.language))
  const typed = languages.has("ts") || languages.has("tsx")
  const jsx = languages.has("tsx") || languages.has("jsx")
  return {
    grammar: typed && !jsx ? TYPESCRIPT_GRAMMAR : TSX_GRAMMAR,
    javascript: !typed,
    component,
  }
}

interface FirstParse {
  readonly first: Tree | null
  /** The text the tree was read from. */
  readonly source: string
  /** What reading a component found wrong where the grammar would not, or not there. */
  readonly errors: ParseError[]
  /** Where the `;` written before a component's scripts is, if one is. */
  readonly anchor: number | null
}

/**
 * The file's first parse. The compiler makes one module of a component's blocks, so they are read
 * as one program, each at its own offsets, lines and columns; read so, the module script sees the
 * instance script's names, which the compiler keeps from it. The compiler parses each block apart,
 * so a statement read on into a later block is ended where its block ends, once what the block
 * leaves open is closed, and the file is read again.
 */
function firstParse(
  parser: Parser,
  content: string,
  component: ComponentMarkup | null,
): FirstParse {
  if (component === null) {
    return { first: parser.parse(content), source: content, errors: [], anchor: null }
  }
  const { scripts } = component
  const errors = component.problems.map((problem) => errorAt(content, problem))
  const plain = maskedToScripts(content, scripts)
  const first = parser.parse(plain.text)
  const crossed = first === null ? [] : scriptsCrossed(first, scripts)
  if (first === null || crossed.length === 0) {
    return { first, source: plain.text, errors, anchor: plain.anchor }
  }
  first.delete()
  const separators = new Map<ComponentScript, string>()
  for (const script of crossed) {
    const { separator, problems } = scriptEnding(content, script)
    separators.set(script, separator)
    errors.push(...problems.map((problem) => errorAt(content, problem)))
  }
  const separated = maskedToScripts(content, scripts, separators)
  const repaired = parser.parse(separated.text)
  const unseparated = repaired === null ? [] : scriptsCrossed(repaired, scripts)
  for (const script of unseparated) {
    const message = "statement runs past the end of its <script>"
    errors.push(errorAt(content, { offset: script.start, message }))
  }
  return { first: repaired, source: separated.text, errors, anchor: separated.anchor }
}

/** A problem at its line and column, counted as the grammar counts them. */
function errorAt(content: string, problem: ComponentProblem): ParseError {
  const before = content.slice(0, problem.offset)
  return {
    message: problem.message,
    line: (before.match(/\n/g)?.length ?? 0) + 1,
    column: problem.offset - (before.lastIndexOf("\n") + 1) + 1,
    recoverable: true,
  }
}

function extensionOf(path: string): string {
  const dot = path.lastIndexOf(".")
  return dot < 0 ? "" : path.slice(dot).toLowerCase()
}

function pickGrammarForPath(path: string): VendoredGrammar {
  const ext = extensionOf(path)
  const grammar = EXTENSION_GRAMMAR.get(ext)
  if (grammar === undefined) {
    throw new Error(
      `@aburi/lang-typescript: no grammar registered for extension "${ext}" (path: ${path}). ` +
        `Accepted extensions: ${TYPESCRIPT_FILE_EXTENSIONS.join(", ")}.`,
    )
  }
  return grammar
}

function collectParseErrors(tree: Tree, javascript: boolean): ParseError[] {
  return reportedErrors(tree, javascript).map((node) => ({
    message: node.isError ? "syntax error" : "missing token",
    line: node.startPosition.row + 1,
    column: node.startPosition.column + 1,
    recoverable: true,
  }))
}

/** How broken a tree reads: its errors, then how much of the file they cover. */
function damageOf(tree: Tree, javascript: boolean): readonly [number, number] {
  const errors = reportedErrors(tree, javascript)
  return [errors.length, errors.reduce((sum, node) => sum + node.endIndex - node.startIndex, 0)]
}

// JavaScript has no type arguments, so neither typed-tag repair applies to a tree read from it.
function reportedErrors(tree: Tree, javascript: boolean): Node[] {
  const root = tree.rootNode
  if (!root.hasError) return []
  const errors: Node[] = []
  const descend = (n: Node) => n.hasError && !isTaggedTemplateEscapeArtifact(n, javascript)
  for (const node of walkDescendants(root, { anonymous: true, descend })) {
    if (!node.isError && !node.isMissing) continue
    if (!javascript && isTypedTagCompletion(node)) continue
    if (
      node.isError &&
      (isJsxEntityArtifact(node) ||
        isVarianceModifierArtifact(node) ||
        isTaggedTemplateEscapeArtifact(node, javascript) ||
        isTypeStarKeyword(node))
    ) {
      continue
    }
    errors.push(node)
  }
  return errors
}

/**
 * A tag reads a template's raw text, so since ES2018 a tagged template may hold an escape no
 * string could, as the `\u` before a backslash in `String.raw` over `C:\Users\u\Aburi` is. The
 * grammar holds every template to a string's escapes. Recovery can fold a broken substitution
 * written right after such an escape into the same ERROR, which must still report.
 */
function isTaggedTemplateEscapeArtifact(node: Node, javascript: boolean): boolean {
  const template = node.parent
  if (!node.isError || template?.type !== "template_string") return false
  if (!node.text.startsWith("\\") || node.text.includes("${")) return false
  const call = template.parent
  if (call?.type === "call_expression") {
    if (call.childForFieldName("arguments")?.equals(template) === true) return true
  }
  return !javascript && typedTagOf(template) !== null
}

function isTypedTagCompletion(node: Node): boolean {
  const asserted = node.parent
  const call = asserted?.parent
  return (
    node.isMissing &&
    node.type === "!" &&
    asserted?.type === "non_null_expression" &&
    call !== null &&
    call !== undefined &&
    call.childForFieldName("function")?.equals(asserted) === true &&
    typedTagCalledBy(call) !== null
  )
}

const JSX_TEXT_DELIMITERS: ReadonlySet<string> = new Set(["{", "}", "<", ">"])

function isJsxEntityArtifact(node: Node): boolean {
  if (node.child(0)?.type.startsWith("&") !== true) return false
  const parent = node.parent
  if (parent === null) return false
  if (parent.type === "jsx_element") return !holdsJsxTextDelimiter(node)
  return parent.type === "string" && parent.parent?.type === "jsx_attribute"
}

function holdsJsxTextDelimiter(node: Node): boolean {
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i)
    if (child !== null && JSX_TEXT_DELIMITERS.has(child.type)) return true
  }
  return false
}

const VARIANCE_OWNERS: ReadonlySet<string> = new Set([
  "interface_declaration",
  "class_declaration",
  "abstract_class_declaration",
  "class",
  "type_alias_declaration",
])

const CONST_OWNERS: ReadonlySet<string> = new Set([
  "class_declaration",
  "abstract_class_declaration",
  "class",
])

const VARIANCE_MODIFIERS: ReadonlySet<string> = new Set(["in", "out", "in out"])

const UNNAMEABLE: ReadonlySet<string> = new Set([
  ...["break", "case", "catch", "class", "const", "continue", "debugger", "default", "delete"],
  ...["do", "else", "enum", "export", "extends", "false", "finally", "for", "function", "if"],
  ...["import", "in", "instanceof", "new", "null", "return", "super", "switch", "this", "throw"],
  ...["true", "try", "typeof", "var", "void", "while", "with"],
  ...["implements", "interface", "let", "package", "private", "protected", "public", "static"],
  ...["yield", "await"],
  ...["any", "unknown", "never", "string", "number", "boolean", "symbol", "object", "undefined"],
  "bigint",
])

function isVarianceModifierArtifact(node: Node): boolean {
  const list = node.parent?.type === "type_parameter" ? node.parent.parent : node.parent
  const owner = list?.parent?.type ?? ""
  if (list?.type !== "type_parameters" || !VARIANCE_OWNERS.has(owner)) return false
  const words = parameterHead(list, node)
  if (words === null) return false
  const constAt = words.indexOf("const")
  if (constAt !== -1) {
    if (!CONST_OWNERS.has(owner)) return false
    words.splice(constAt, 1)
  }
  const name = words.pop()
  if (name === undefined || UNNAMEABLE.has(name)) return false
  return VARIANCE_MODIFIERS.has(words.join(" "))
}

function parameterHead(list: Node, error: Node): string[] | null {
  const pieces: Node[] = []
  let found = false
  for (let i = 0; i < list.childCount; i++) {
    const child = list.child(i)
    if (child === null) continue
    if (child.type === ",") {
      if (found) break
      pieces.length = 0
      continue
    }
    pieces.push(child)
    if (child.id === error.id || child.id === error.parent?.id) found = true
  }

  const words: string[] = []
  let inHead = false
  let closed = false
  const take = (run: Node): boolean => {
    for (let i = 0; i < run.childCount; i++) {
      const word = run.child(i)
      if (word?.type !== "identifier") return false
      words.push(word.text)
    }
    if (run.id === error.id) inHead = true
    return true
  }
  for (const piece of pieces) {
    if (piece.type === "ERROR") {
      if (closed || !take(piece)) return null
    } else if (piece.type === "type_parameter") {
      for (let i = 0; i < piece.childCount && !closed; i++) {
        const part = piece.child(i)
        if (part === null) continue
        if (part.type === "ERROR") {
          if (!take(part)) return null
        } else if (part.type === "const" || part.type === "type_identifier") {
          words.push(part.text)
        } else {
          closed = true
        }
      }
    }
  }
  return inHead ? words : null
}
