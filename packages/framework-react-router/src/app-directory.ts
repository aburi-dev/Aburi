import { projectRoot } from "@aburi/core"
import type { FrameworkFileContext } from "@aburi/types"

/** What React Router finds `root` and `routes` by in the app directory, in the order it tries them. */
export const ENTRY_EXTENSIONS: readonly string[] = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".mts"]

/** The app directory the framework reads routes from, workspace-relative: `app` in its project. */
export function appDirectoryOf(ctx: FrameworkFileContext): string {
  const project = projectRoot(ctx.component, ctx.nearestPackage, ["app"])
  return project === "." ? "app" : `${project}/app`
}

/** `path` relative to the app directory, or null for a file outside it. */
export function appRelative(path: string, appDirectory: string): string | null {
  return path.startsWith(`${appDirectory}/`) ? path.slice(appDirectory.length + 1) : null
}

/** Where the route config may be, in the order React Router looks. */
export function routeConfigPaths(appDirectory: string): string[] {
  return ENTRY_EXTENSIONS.map((extension) => `${appDirectory}/routes${extension}`)
}

export function isRootModule(relative: string): boolean {
  return ENTRY_EXTENSIONS.some((extension) => relative === `root${extension}`)
}

/** `path` without the extension that ends it, if it ends in one of `extensions`. */
export function withoutExtension(path: string, extensions: readonly string[]): string {
  const extension = extensions.find((candidate) => path.endsWith(candidate))
  return extension === undefined ? path : path.slice(0, -extension.length)
}

/**
 * A path written relative to the app directory, as React Router resolves it: `.` segments and
 * empty ones dropped, `..` taking the segment before it; null where it climbs out of the directory.
 */
export function normalizeAppPath(written: string): string | null {
  const segments: string[] = []
  for (const segment of written.replaceAll("\\", "/").split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment !== "..") segments.push(segment)
    else if (segments.pop() === undefined) return null
  }
  return segments.join("/")
}
