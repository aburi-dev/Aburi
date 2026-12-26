import {
  changesPublicApi,
  type DiffResult,
  type PublicName,
  type PublicNameChange,
  publicNameChanges,
} from "@aburi/types"
import { inlineCode, joinCode, joinWithAnd, symbolIdParts } from "../format"
import { type ElementLine, line, renderDiffBlock, type Side } from "./diff-block"

/** How many names a line of them writes before it counts the rest. */
const MAX_NAMED = 20

/** The names each Component's entry points export that changed, one entry for each module. */
export function renderPackageExports(diff: DiffResult): string[] {
  const byModule = new Map<string, { heading: string[]; changes: PublicNameChange[] }>()
  for (const { component, change } of publicNameChanges(diff)) {
    const key = JSON.stringify([component, change.file, change.baseFile])
    const entry = byModule.get(key) ?? { heading: moduleHeading(component, change), changes: [] }
    entry.changes.push(change)
    byModule.set(key, entry)
  }
  return [...byModule.values()].flatMap(({ heading, changes }) => {
    const block = renderDiffBlock(changes.filter(changesPublicApi).flatMap(changeLines))
    return [
      ...heading,
      "",
      ...(block.length === 0 ? [] : [...block, ""]),
      ...namesLine(
        "New, with what they lead to",
        changes.filter((change) => change.newSymbols === true),
      ),
      ...unreadLines(changes.filter((change) => change.unread !== undefined)),
    ]
  })
}

/** A row for each name that changed what importers can write. */
export function indexPackageExports(diff: DiffResult): string[] {
  return publicNameChanges(diff)
    .filter(({ change }) => changesPublicApi(change))
    .map(({ component, change }) => {
      const did =
        change.after === undefined
          ? "lost"
          : change.before === undefined
            ? "gained"
            : "led elsewhere"
      return `- ${inlineCode(nameOf(change))} of ${inlineCode(component)} — ${inlineCode(change.file)} (${did})`
    })
}

function moduleHeading(component: string, { file, baseFile }: PublicNameChange): string[] {
  const moved = baseFile === undefined ? "" : ` (from ${inlineCode(baseFile)})`
  return [`### ${inlineCode(component)}`, `**File**: ${inlineCode(file)}${moved}`]
}

function changeLines({ before, after }: PublicNameChange): ElementLine[] {
  return [
    ...(before === undefined ? [] : [exportLine("-", before)]),
    ...(after === undefined ? [] : [exportLine("+", after)]),
  ]
}

function exportLine(sign: Side, name: PublicName): ElementLine {
  const end = endOf(name)
  return line(sign, "export", end === null ? name.name : `${name.name} → ${end}`, {
    comment: name.typeOnly === true ? "type only" : null,
  })
}

/** Where the name leads, spelled as a Symbol id without its language. */
function endOf({ symbols, file, package: from, member }: PublicName): string | null {
  if (symbols !== undefined) {
    return symbols
      .map((id) => {
        const parts = symbolIdParts(id)
        return parts === null ? id : `${parts.file}#${parts.name}`
      })
      .join(" or ")
  }
  const module = file ?? from
  if (module === undefined) return null
  return member === undefined || member === "*" ? module : `${module}#${member}`
}

function namesLine(what: string, changes: readonly PublicNameChange[]): string[] {
  if (changes.length === 0) return []
  const named = joinCode(changes.slice(0, MAX_NAMED).map(nameOf))
  const rest = changes.length - MAX_NAMED
  return [`_${what}:_ ${named}${rest > 0 ? ` and ${rest} more` : ""}`, ""]
}

function unreadLines(changes: readonly PublicNameChange[]): string[] {
  const byFiles = new Map<string, PublicNameChange[]>()
  for (const change of changes) {
    const files = joinWithAnd((change.unread ?? []).map(inlineCode))
    byFiles.set(files, [...(byFiles.get(files) ?? []), change])
  }
  return [...byFiles].flatMap(([files, unread]) =>
    namesLine(`Not compared, since a side did not read ${files}`, unread),
  )
}

function nameOf({ before, after }: PublicNameChange): string {
  return (after ?? before)?.name ?? ""
}
