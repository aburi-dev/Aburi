// Lists text that cites something that rots — a design-doc section (`§3.4`, `ir-schema.md`), a spec id
// (`CR5`, `LP8q`, `PF-21`), an invariant number, an issue or pull request — in code comments, test titles,
// every line of the YAML files and of the shell and PowerShell scripts, and the `description` of the JSON Schemas (shipped as JSDoc in @aburi/types)
// and of every package.json (shown on npm).
//
//   node scripts/check-references.mjs [pathspecs…]
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { parseSync, Visitor } from "oxc-parser"

const DOCUMENTS = execFileSync("git", ["ls-files", "docs/*.md", "CONTRIBUTING.md", "CLAUDE.md"], {
  encoding: "utf8",
})
  .split("\n")
  .map((path) => path.split("/").at(-1) ?? "")
  .filter((name) => name !== "" && name !== "index.md")
  .map((name) => RegExp.escape(name))
// The ids the design docs define: a table row's first cell (`| GV9 |`), a list item's head (`- LE1:`) and a
// rule's name (`Rule PF-21`).
const DEFINED_ID = /(?:^\|\s*|^- |\bRule )(?<prefix>[A-Z]+)(?<hyphen>-?)\d+(?:[a-z]\d*)?\b/gm

function specIds() {
  const spelled = new Map()
  const documents = execFileSync("git", ["ls-files", "docs/design/*.md"], { encoding: "utf8" })
  for (const path of documents.split("\n").filter((name) => name !== "" && existsSync(name))) {
    for (const { groups } of readFileSync(path, "utf8").matchAll(DEFINED_ID)) {
      const hyphens = spelled.get(groups.prefix) ?? new Set()
      spelled.set(groups.prefix, hyphens.add(groups.hyphen))
    }
  }
  return [...spelled]
    .map(([prefix, hyphens]) => {
      // One letter and a number is also a line, a paper size or a cache, so it is read only as the docs spell it.
      if (prefix.length > 1) return `${prefix}-?`
      return hyphens.has("-") ? `${prefix}-` : null
    })
    .filter((spelling) => spelling !== null)
}

const REFERENCE = new RegExp(
  [
    "§",
    String.raw`(?:^|[^&\w/])#\d+\b`,
    String.raw`\bthe issue\b`,
    String.raw`\b(?:${specIds().join("|")})\d+(?:[a-z]\d*)?\b`,
    String.raw`\binvariant\s*#?\d+`,
    String.raw`(?<![\w.-])(?:${DOCUMENTS.join("|")})\b`,
  ].join("|"),
)

const DEFAULT_PATHSPECS = [
  "*.ts",
  "*.tsx",
  "*.mts",
  "*.mjs",
  "*.yml",
  "*.yaml",
  "*.sh",
  "*.ps1",
  "schema/*.json",
  "*package.json",
]
const patterns = process.argv.slice(2)
const files = execFileSync(
  "git",
  ["ls-files", ...(patterns.length > 0 ? patterns : DEFAULT_PATHSPECS)],
  { encoding: "utf8" },
)
  .split("\n")
  .filter(
    (file) =>
      file &&
      existsSync(file) &&
      file !== "pnpm-lock.yaml" &&
      file !== "scripts/check-references.mjs" &&
      !file.startsWith(".claude/") &&
      !file.includes("/generated/") &&
      !/\/(projects|before|after)\//.test(file),
  )

if (files.length === 0) {
  console.error(
    `no tracked file matches ${(patterns.length > 0 ? patterns : DEFAULT_PATHSPECS).join(" ")}`,
  )
  process.exit(2)
}

let hits = 0
function report(file, line, what, body) {
  console.log(`${file}:${line} ${what}: ${body.replace(/\s+/g, " ").slice(0, 140)}`)
  hits++
}

for (const file of files) {
  const text = readFileSync(file, "utf8")
  if (/\.(?:ya?ml|sh|ps1)$/.test(file)) scanLines(file, text)
  else if (file.endsWith(".json")) scanSchema(file, text)
  else scanScript(file, text)
}

console.log(`\n${hits} reference(s) in ${files.length} file(s)`)
process.exitCode = hits === 0 ? 0 : 1

function scanLines(file, text) {
  const kind = file.split(".").at(-1)
  text.split("\n").forEach((line, index) => {
    if (REFERENCE.test(line)) report(file, index + 1, kind, line)
  })
}

function scanSchema(file, text) {
  const lines = text.split("\n")
  const visit = (value, path) => {
    if (Array.isArray(value)) {
      for (const [i, item] of value.entries()) visit(item, `${path}[${i}]`)
    } else if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (key === "description" && typeof child === "string" && REFERENCE.test(child)) {
          const line = lines.findIndex((l) => l.includes(JSON.stringify(child).slice(1, 40))) + 1
          report(file, line, `description at ${path}`, child)
        }
        visit(child, `${path}/${key}`)
      }
    }
  }
  visit(JSON.parse(text), "")
}

function scanScript(file, text) {
  const { program, comments } = parseSync(file, text)
  const lineOf = (offset) => text.slice(0, offset).split("\n").length
  for (const { start, end } of comments) {
    const body = text.slice(start, end)
    if (REFERENCE.test(body)) report(file, lineOf(start), "comment", body)
  }
  new Visitor({
    CallExpression(node) {
      const title = node.arguments[0]
      if (!isTitled(node) || !isTitleText(title)) return
      const body = text.slice(title.start, title.end)
      if (REFERENCE.test(body)) report(file, lineOf(title.start), "title", body)
    },
  }).visit(program)
}

function isTitled(node) {
  let callee = node.callee
  while (callee.type === "CallExpression") callee = callee.callee
  while (callee.type === "MemberExpression") callee = callee.object
  return callee.type === "Identifier" && ["describe", "it", "test"].includes(callee.name)
}

function isTitleText(node) {
  return (
    node?.type === "TemplateLiteral" || (node?.type === "Literal" && typeof node.value === "string")
  )
}
