import type { IR } from "@aburi/types"
import { toNfc } from "./codepoints"
import type { IntegrityViolation } from "./errors"
import { posixWorkspaceRelativeViolation } from "./id"

const LEADS_TO = ["symbols", "package", "file"] as const

/** What `Component.publicModules` says of the Document's own Symbols and files. */
export function checkPublicModules(ir: IR, out: IntegrityViolation[]): void {
  const symbols = new Set<string>(ir.symbols.map((symbol) => symbol.id))
  for (const component of ir.components) {
    for (const { file, names } of component.publicModules ?? []) {
      const subject = `components[id=${component.id}].publicModules[file=${file}]`
      const report = (invariant: number, message: string) =>
        out.push({ invariant, subject, message })
      const checkPath = (path: string) => {
        const violation = posixWorkspaceRelativeViolation(path)
        if (violation !== null) report(10, violation.message)
      }
      checkPath(file)
      for (const entry of names) {
        if (entry.file !== undefined) checkPath(entry.file)
        const ends = LEADS_TO.filter((end) => entry[end] !== undefined)
        if (ends.length > 1) report(27, `"${entry.name}" leads to ${ends.join(" and ")} at once`)
        for (const id of entry.symbols ?? []) {
          if (!symbols.has(id))
            report(27, `"${entry.name}" leads to ${id}, which is no symbols[].id`)
        }
        for (const text of [entry.name, entry.file, entry.package, entry.member]) {
          if (text !== undefined && text !== toNfc(text)) {
            report(19, `"${toNfc(text)}" is not written in Unicode NFC`)
          }
        }
      }
    }
  }
}
