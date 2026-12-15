import type { LanguagePlugin, ModuleLayout } from "@aburi/types"
import { ECMASCRIPT_MODULE_LAYOUT, type ModuleLayouts } from "../callgraph-specifier"
import { toNfc } from "../codepoints"
import { CoreError } from "../errors"

export function fileExtension(path: string): string | null {
  const dot = path.lastIndexOf(".")
  return dot < 0 ? null : extensionKey(path.slice(dot))
}

function extensionKey(extension: string): string {
  return toNfc(extension.toLowerCase())
}

export function buildLanguageRouter(
  plugins: readonly LanguagePlugin<unknown, unknown>[],
): LanguageRouter {
  const table = new Map<string, LanguagePlugin<unknown, unknown>>()
  for (const plugin of plugins) {
    assertModuleLayoutWellFormed(plugin)
    for (const ext of plugin.fileExtensions) {
      const key = extensionKey(ext)
      const prior = table.get(key)
      if (prior && prior !== plugin) {
        throw new CoreError(
          `Two language plugins claim extension "${ext}": "${prior.manifest.name}" and "${plugin.manifest.name}"`,
          { code: "language-routing-collision", value: ext },
        )
      }
      table.set(key, plugin)
    }
  }
  return new LanguageRouter(table)
}

export class LanguageRouter {
  readonly #table: ReadonlyMap<string, LanguagePlugin<unknown, unknown>>

  /** @internal — call `buildLanguageRouter` instead. */
  constructor(table: ReadonlyMap<string, LanguagePlugin<unknown, unknown>>) {
    this.#table = table
  }

  get knownExtensions(): readonly string[] {
    return [...this.#table.keys()]
  }

  get languages(): readonly LanguagePlugin<unknown, unknown>[] {
    return [...new Set(this.#table.values())]
  }

  route(path: string): LanguagePlugin<unknown, unknown> | null {
    const extension = fileExtension(path)
    return extension === null ? null : (this.#table.get(extension) ?? null)
  }

  /** By language id, the layout of each language that declares one. */
  get moduleLayouts(): ModuleLayouts {
    const layouts = new Map<string, ModuleLayout>()
    for (const plugin of this.languages) {
      if (plugin.moduleLayout !== undefined) {
        layouts.set(plugin.manifest.languageId, plugin.moduleLayout)
      }
    }
    return layouts
  }

  /** The layout of the language a path is read in, the ECMAScript one where none claims it. */
  layoutOf(path: string): ModuleLayout {
    return this.route(path)?.moduleLayout ?? ECMASCRIPT_MODULE_LAYOUT
  }
}

// A layout the probe cannot read would fail every import of the language, far from its cause.
function assertModuleLayoutWellFormed(plugin: LanguagePlugin<unknown, unknown>): void {
  const layout: unknown = plugin.moduleLayout
  if (layout === undefined) return
  const { extensions, directoryModule, directoryPackage } = (layout ?? {}) as Partial<
    Record<string, unknown>
  >
  const fileModules =
    typeof directoryModule === "string" &&
    directoryModule.length > 0 &&
    !directoryModule.includes("/") &&
    directoryPackage === undefined
  const directoryPackages = directoryPackage === true && directoryModule === undefined
  const wellFormed =
    Array.isArray(extensions) &&
    extensions.length > 0 &&
    extensions.every((ext) => typeof ext === "string" && ext.length > 0 && !ext.startsWith(".")) &&
    (fileModules || directoryPackages)
  if (wellFormed) return
  throw new CoreError(
    `Language plugin "${plugin.manifest.name}" declares moduleLayout ${JSON.stringify(layout)}, but a module layout is { extensions: string[], directoryModule: string } or { extensions: string[], directoryPackage: true }: one extension or more, without their dot, e.g. ["py"], and either the file name a directory's module has, e.g. "__init__", or that a directory is one package of its files, as Go's is.`,
    { code: "scan-plugin-misconfigured", value: plugin.manifest.name },
  )
}
