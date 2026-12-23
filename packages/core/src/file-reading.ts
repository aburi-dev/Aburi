import type { FrameworkClassifyContext } from "@aburi/types"

/** What the core hands a framework plugin with each Symbol of a file alike. */
export type ClassifiedFile = Pick<FrameworkClassifyContext, "imports" | "file">

/**
 * `read` run for the first Symbol of a file a framework plugin classifies and remembered for the
 * rest, so that what a plugin reads of the whole module is read once however many Symbols ask.
 */
export function oncePerFile<C extends ClassifiedFile, A extends readonly unknown[], T>(
  read: (ctx: C, ...args: A) => T,
): (ctx: C, ...args: A) => T {
  const found = new WeakMap<C["imports"], { content: string; reading: T }>()
  return (ctx, ...args) => {
    const { content } = ctx.file
    const known = found.get(ctx.imports)
    // Files that import nothing may share one list.
    if (known !== undefined && known.content === content) return known.reading
    const reading = read(ctx, ...args)
    found.set(ctx.imports, { content, reading })
    return reading
  }
}
