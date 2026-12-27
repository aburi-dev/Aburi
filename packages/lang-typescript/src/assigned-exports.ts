import { unwrapValue } from "@aburi/core"
import { EXPORT_ASSIGNMENT_DERIVED_BY } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { exportTokenOf, tokenOfExportNamed, topLevelAssignments } from "./commonjs-exports"
import { literalsOf, memberWritten } from "./given-members"
import { memberPathOf } from "./member-path"

const NAMES: ReadonlySet<string> = new Set(["identifier", "shorthand_property_identifier"])

/** What each key is last given: a name the module reads, or null for any other value. */
type LastGiven = Map<string, string | null>

/**
 * By export token, the name whose value a CommonJS module leaves under that export: `run` for
 * `exports.run = run`, and for `create.run = run` or `const api = { run }` where the module exports
 * `create` or `api`, since a member of the value it exports is what `require("./m").run` reads.
 */
export function namesAssignedToExports(program: Node): ReadonlyMap<string, string> {
  const exported: LastGiven = new Map()
  const members = new Map<string, LastGiven>()
  const membersOf = (name: string): LastGiven => {
    const known = members.get(name) ?? new Map()
    members.set(name, known)
    return known
  }
  let names: string[] = []
  for (const { binding, value, targets } of topLevelAssignments(program)) {
    const name = nameRead(value)
    for (const target of targets) {
      const token = exportTokenOf(target)
      if (token !== null) exported.set(token, name)
      if (token === EXPORT_ASSIGNMENT_DERIVED_BY)
        names = [name, binding].filter((each) => each !== null)
      const [holder, member, ...deeper] = memberPathOf(target) ?? []
      if (holder === undefined || member === undefined || deeper.length > 0) continue
      membersOf(holder).set(member, name)
    }
    if (binding === null) continue
    for (const [member, held] of membersWritten(value)) membersOf(binding).set(member, held)
  }
  for (const [member, name] of names.flatMap((each) => [...(members.get(each) ?? [])])) {
    const token = tokenOfExportNamed(member)
    if (!exported.has(token)) exported.set(token, name)
  }
  return new Map([...exported].flatMap(([token, name]) => (name === null ? [] : [[token, name]])))
}

/** By member, the name a member of the object literal `module.exports` is last given holds. */
export function namesInExportsObject(program: Node): ReadonlyMap<string, string> {
  let members: ReturnType<typeof membersWritten> = []
  for (const { value, targets } of topLevelAssignments(program)) {
    if (targets.some((target) => exportTokenOf(target) === EXPORT_ASSIGNMENT_DERIVED_BY)) {
      members = membersWritten(value)
    }
  }
  return new Map(members.flatMap(([member, name]) => (name === null ? [] : [[member, name]])))
}

function nameRead(value: Node): string | null {
  const inner = unwrapValue(value)
  return NAMES.has(inner.type) ? inner.text : null
}

function membersWritten(value: Node): (readonly [string, string | null])[] {
  return literalsOf(value).flatMap((literal) =>
    literal.namedChildren.flatMap((entry) => {
      const { member, held } = memberWritten(entry)
      return member === null || held === null ? [] : [[member, nameRead(held)] as const]
    }),
  )
}
