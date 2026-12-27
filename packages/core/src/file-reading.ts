import type { FrameworkClassifyContext } from "@aburi/types"
import { moduleRoot, type SyntaxNode } from "./syntax-node"

/** What the core hands a framework plugin with each Symbol of a file alike. */
export type ClassifiedFile = Pick<FrameworkClassifyContext, "imports" | "file">

/**
 * `read` run for the first Symbol of a file a framework plugin classifies and remembered for the
 * rest. Every one of them is handed the same reading, so none may change it.
 */
export function oncePerFile<T>(read: (ctx: ClassifiedFile) => T): (ctx: ClassifiedFile) => T {
  const remember = readings<T>()
  return (ctx) => remember(ctx, () => read(ctx))
}

/**
 * `oncePerFile` for what is read of the whole module: `read` is handed the module `node` is
 * written in, whichever node asks first. A reading may hold nodes of the module; they are released
 * with the file's last Symbol, so nothing may keep them past it.
 */
export function oncePerModule<T, C extends ClassifiedFile = ClassifiedFile>(
  read: (ctx: C, program: SyntaxNode) => T,
): (ctx: C, node: SyntaxNode) => T {
  const remember = readings<T>()
  return (ctx, node) => remember(ctx, () => read(ctx, moduleRoot(node)))
}

function readings<T>(): (ctx: ClassifiedFile, read: () => T) => T {
  const found = new WeakMap<
    ClassifiedFile["file"],
    { readonly imports: ClassifiedFile["imports"]; readonly reading: T }
  >()
  return ({ file, imports }, read) => {
    const known = found.get(file)
    // A file extracted again is parsed into another tree, and its imports are read again with it.
    if (known !== undefined && known.imports === imports) return known.reading
    const reading = read()
    found.set(file, { imports, reading })
    return reading
  }
}
