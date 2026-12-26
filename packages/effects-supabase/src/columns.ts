import { OPEN_CLAUSE } from "@aburi/plugin-registry/clauses"

/**
 * The columns a `select` names, each under the relation it is read off: `id` and `posts.title` for
 * `"id, posts(title)"`. A `*` is every column, as is a text the source does not spell. A relation
 * read for no column of its own is named itself: `team!inner` for `"id, team!inner()"`, which says
 * which rows are read, and `amount.sum` for `"amount.sum()"`.
 */
export function selectedColumns(text: string | null): string[] {
  if (text === null) return [OPEN_CLAUSE]
  const columns: string[] = []
  const relations: { readonly name: string; readonly columnsBefore: number }[] = []
  let name = ""
  const taken = () => {
    const written = name.replaceAll(/\s+/g, "")
    name = ""
    return written
  }
  const pathOf = (column: string) =>
    [...relations.map((relation) => relation.name), column].join(".")
  const end = () => {
    const column = taken()
    // A cast of what a function gives, `amount.sum()::text`.
    if (column.startsWith("::")) columns.push(`${columns.pop() ?? ""}${column}`)
    else if (column !== "") columns.push(pathOf(column))
  }
  for (const char of text) {
    if (char === "(") relations.push({ name: taken(), columnsBefore: columns.length })
    else if (char === ")") {
      end()
      const closed = relations.pop()
      if (closed?.columnsBefore === columns.length) columns.push(pathOf(closed.name))
    } else if (char === ",") end()
    else name += char
  }
  end()
  return columns
}
