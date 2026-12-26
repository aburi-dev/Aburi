import { OPEN_CLAUSE } from "@aburi/plugin-registry/clauses"

/**
 * The columns a `select` names, each under the relation it is read off: `id` and `posts.title` for
 * `"id, posts(title)"`. A `*` is every column, as is a text the source does not spell.
 */
export function selectedColumns(text: string | null): string[] {
  if (text === null) return [OPEN_CLAUSE]
  const columns: string[] = []
  const relations: string[] = []
  let name = ""
  const end = () => {
    const column = name.replaceAll(/\s+/g, "")
    if (column !== "") columns.push([...relations, column].join("."))
    name = ""
  }
  for (const char of text) {
    if (char === "(") {
      relations.push(name.replaceAll(/\s+/g, ""))
      name = ""
    } else if (char === ")") {
      end()
      relations.pop()
    } else if (char === ",") end()
    else name += char
  }
  end()
  return columns
}
