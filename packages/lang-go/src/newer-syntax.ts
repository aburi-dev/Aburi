import { type Patch, reparsePatched, syntaxDamage } from "@aburi/tree-sitter-support"
import type { Parser, Tree } from "web-tree-sitter"
import { codeTokens } from "./code-tokens"
import { genericMethodPatches } from "./generic-methods"
import { rememberMethodTypeParameters } from "./type-parameters"
import { valueArgumentPatches } from "./value-arguments"

/**
 * The file parsed as the vendored grammar can read it where it writes what that grammar has no
 * rule for: `new` given a value and type parameters on a method, which Go took up after it was
 * released, and a call of a `make` the code declares. Null where none is what the parse broke on.
 */
export function withNewerSyntax(parser: Parser, first: Tree, source: string): Tree | null {
  const tokens = codeTokens(source)
  const methods = genericMethodPatches(parser, source, tokens)
  const patches: Patch[] = [...methods, ...valueArgumentPatches(parser, source, tokens)]
  if (patches.length === 0) return null
  const read = reparsePatched(parser, first, source, patches, syntaxDamage)
  if (read === null) return null
  const kept = new Set(read.patches)
  rememberMethodTypeParameters(
    read.tree,
    new Map(
      methods
        .filter((patch) => kept.has(patch))
        .map(({ declaredAt, typeParameters }) => [declaredAt, typeParameters]),
    ),
  )
  return read.tree
}
