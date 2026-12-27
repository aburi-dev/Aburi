import type { ModuleDirectiveChange } from "@aburi/types"
import { inlineCode } from "../format"
import { type ElementLine, line, renderDiffBlock, type Side } from "./diff-block"

/** A line for each directive a module lost or gained, the file beside it. */
export function renderModuleDirectives(changes: readonly ModuleDirectiveChange[]): string[] {
  if (changes.length === 0) return []
  return [
    "_What a bundler or a framework reads at the top of a module, such as where to run it._",
    "",
    ...renderDiffBlock(changes.flatMap(directiveLines)),
    "",
  ]
}

function directiveLines({ file, baseFile, added, removed }: ModuleDirectiveChange): ElementLine[] {
  const directiveLine = (sign: Side, directive: string, path: string): ElementLine =>
    line(sign, "directive", `"${directive}"`, { comment: path })
  return [
    ...removed.map((directive) => directiveLine("-", directive, baseFile ?? file)),
    ...added.map((directive) => directiveLine("+", directive, file)),
  ]
}

/** A row for each module, where the lines do not fit. */
export function indexModuleDirectives(changes: readonly ModuleDirectiveChange[]): string[] {
  return changes.map(({ file, added, removed }) => {
    const did = [
      ...(removed.length === 0 ? [] : [`lost ${quoted(removed)}`]),
      ...(added.length === 0 ? [] : [`gained ${quoted(added)}`]),
    ]
    return `- ${inlineCode(file)} — ${did.join(", ")}`
  })
}

function quoted(directives: readonly string[]): string {
  return directives.map((directive) => inlineCode(`"${directive}"`)).join(", ")
}
