import { isBuiltin } from "node:module"
import type { Component, ComponentId, FileComponent, FilePackage, RelativePath } from "@aburi/types"
import { toNfc } from "../codepoints"
import { packageName } from "../component-manifest"
import type { ScannedPackage } from "./packages"

export type ComponentAttribution = (file: string) => ComponentId | null

export type ComponentPlacement = (file: string) => FileComponent | null

export function buildComponentAttribution(components: readonly Component[]): ComponentAttribution {
  const place = buildComponentPlacement(components)
  return (file) => place(file)?.id ?? null
}

export function buildComponentPlacement(components: readonly Component[]): ComponentPlacement {
  const byRoot = new Map<string, Component>()
  for (const component of components) {
    for (const root of component.roots) {
      const key = rootKey(root)
      if (key === null) continue
      const claimed = byRoot.get(key)
      if (claimed === undefined || component.id < claimed.id) byRoot.set(key, component)
    }
  }
  const placed = new Map<string, FileComponent>()
  for (const [key, component] of byRoot) {
    placed.set(key, {
      id: component.id,
      root: key === WORKSPACE_ROOT_KEY ? WORKSPACE_ROOT : (key as RelativePath),
      frameworks: component.frameworks ?? [],
    })
  }
  return (file) => attributeFile(placed, file)
}

const WORKSPACE_ROOT_KEY = ""
const WORKSPACE_ROOT = "." as RelativePath

function pathSegments(path: string): string[] {
  return toNfc(path)
    .split("/")
    .filter((segment) => segment.length > 0 && segment !== ".")
}

function rootKey(root: string): string | null {
  const segments = pathSegments(root)
  if (segments.some((segment) => segment === "..")) return null
  if (segments.length > 0) return segments.join("/")
  return toNfc(root).split("/").includes(".") ? WORKSPACE_ROOT_KEY : null
}

function attributeFile(
  byRoot: ReadonlyMap<string, FileComponent>,
  file: string,
): FileComponent | null {
  if (byRoot.size === 0) return null
  const segments = pathSegments(file)
  if (segments.length === 0) return null
  if (segments.some((segment) => segment === "..")) return null
  return nearest(segments, (key) => byRoot.get(key)) ?? null
}

/** What `read` first gives for the directory `segments` lead to or one above it, by its key. */
function nearest<T>(
  segments: readonly string[],
  read: (key: string) => T | undefined,
): T | undefined {
  for (let end = segments.length; end > 0; end--) {
    const found = read(segments.slice(0, end).join("/"))
    if (found !== undefined) return found
  }
  return read(WORKSPACE_ROOT_KEY)
}

/** Whether a `package.json` at or above a file names a package among its dependencies. */
export type DependencyPlacement = (file: string, name: string) => boolean

export function buildDependencyPlacement(packages: readonly ScannedPackage[]): DependencyPlacement {
  const byRoot = new Map<string, ReadonlySet<string>>()
  for (const { root, dependencies } of packages) {
    const key = rootKey(root)
    if (key !== null) byRoot.set(key, new Set(dependencies))
  }
  return (file, name) =>
    nearest(directoryOf(file), (key) => byRoot.get(key)?.has(name) || undefined) === true
}

function directoryOf(file: string): string[] {
  return pathSegments(file).slice(0, -1)
}

/**
 * Whether a bare specifier of an ECMAScript file names a package the file is known to import: a
 * builtin, or one a `package.json` at or above the file declares.
 */
export function buildKnownPackageTest(
  packages: readonly ScannedPackage[],
): (file: string, specifier: string) => boolean {
  const dependsOn = buildDependencyPlacement(packages)
  return (file, specifier) => {
    if (isBuiltin(specifier)) return true
    const name = packageName(specifier)
    return name !== null && dependsOn(file, name)
  }
}

export type PackagePlacement = (file: string) => FilePackage | null

/** The nearest of `packages` at or above a file, with the frameworks that decide for its files. */
export function buildPackagePlacement(packages: readonly ScannedPackage[]): PackagePlacement {
  const declaring = new Map<string, FilePackage>()
  const roots = new Map<string, RelativePath>()
  for (const { root, frameworks, declaresDependencies } of packages) {
    const key = rootKey(root)
    if (key === null) continue
    const directory = key === WORKSPACE_ROOT_KEY ? WORKSPACE_ROOT : (key as RelativePath)
    roots.set(key, directory)
    if (declaresDependencies) declaring.set(key, { root: directory, frameworks })
  }
  const placed = new Map<string, FilePackage>()
  for (const [key, root] of roots) {
    const above = nearest(pathSegments(key), (each) => declaring.get(each))
    placed.set(
      key,
      declaring.get(key) ?? {
        root,
        frameworks: above?.frameworks ?? [],
        frameworksFrom: above?.root ?? WORKSPACE_ROOT,
      },
    )
  }
  return (file) => nearest(directoryOf(file), (key) => placed.get(key)) ?? null
}
