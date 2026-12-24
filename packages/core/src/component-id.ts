import { basename } from "node:path"
import type { Component, ComponentId } from "@aburi/types"
import { groupBy } from "./collections"
import { NPM_MANIFEST } from "./component-manifest"
import { CoreError } from "./errors"
import { sha256Hex } from "./fingerprint/hash"
import { makeComponentId } from "./id"

export interface CandidateRoot {
  readonly relativeRoot: string
  readonly absoluteRoot: string
}

/** A name a candidate's manifest declares. */
export interface DeclaredName {
  readonly name: string
  /** The file name of the manifest that declares it, such as `go.mod`. */
  readonly manifest: string
}

const ROOT_COMPONENT_ID = "root"

export function decideId(
  entry: CandidateRoot,
  declaredNames: readonly DeclaredName[],
): ComponentId {
  const { candidate, origin } = namedAfter(entry, declaredNames)
  // The workspace root is named by whoever cloned it, and as the one Component there it has none to
  // be told from, so neither its name nor its manifest's is refused.
  const id = candidate === "" && entry.relativeRoot === "." ? ROOT_COMPONENT_ID : candidate
  return componentIdOrThrow(id, origin, entry.relativeRoot)
}

function namedAfter(
  entry: CandidateRoot,
  declaredNames: readonly DeclaredName[],
): { candidate: string; origin: string } {
  for (const declared of declaredNames) {
    const candidate = idFromDeclaredName(declared)
    if (candidate !== null) return { candidate, origin: originOf(declared) }
  }
  const leaf = directoryLeaf(entry)
  return { candidate: toKebabCase(leaf), origin: `directory name "${leaf}"` }
}

function componentIdOrThrow(candidate: string, origin: string, root: string): ComponentId {
  try {
    return makeComponentId(candidate)
  } catch (cause) {
    throw new CoreError(
      `Cannot derive a Component id from ${origin} at "${root}": kebab-casing it yields ` +
        `"${candidate}", which is not ASCII kebab-case. Rename it, or ` +
        `declare the component explicitly under components[] in aburi.json.`,
      { code: "invalid-component-id", value: candidate },
      { cause },
    )
  }
}

export function decideName(entry: CandidateRoot, declaredNames: readonly DeclaredName[]): string {
  return declaredNames[0]?.name ?? directoryLeaf(entry)
}

const GO_MODULE_MANIFEST = "go.mod"

function originOf({ name, manifest }: DeclaredName): string {
  return manifest === NPM_MANIFEST ? `package name "${name}"` : `the name "${name}" in ${manifest}`
}

function idFromDeclaredName({ name, manifest }: DeclaredName): string | null {
  return manifest === GO_MODULE_MANIFEST ? toIdFromGoModulePath(name) : toIdFromNpmName(name)
}

// A major version's suffix names no module: `example.com/billing/v2` is billing's second major.
const MAJOR_VERSION_SUFFIX = /^v(?:[2-9]|[1-9][0-9]+)$/

/** A Go module's path's last element, or the one before a major version's `/vN` suffix. */
export function toIdFromGoModulePath(modulePath: string): string | null {
  const elements = modulePath.split("/").filter((element) => element.length > 0)
  const last = elements.at(-1)
  if (last === undefined) return null
  const named =
    elements.length > 1 && MAJOR_VERSION_SUFFIX.test(last) ? (elements.at(-2) ?? last) : last
  return toKebabCase(named)
}

function directoryLeaf(entry: CandidateRoot): string {
  const segments = entry.relativeRoot.split("/").filter((s) => s.length > 0 && s !== ".")
  return segments[segments.length - 1] ?? workspaceRootName(entry.absoluteRoot)
}

// The root of a filesystem has no name, and one of punctuation alone, `@`, tells a reader nothing.
function workspaceRootName(absoluteRoot: string): string {
  const name = basename(absoluteRoot)
  return /[\p{L}\p{N}]/u.test(name) ? name : ROOT_COMPONENT_ID
}

export function toIdFromNpmName(npmName: string): string | null {
  if (npmName.length === 0) return null
  if (!npmName.startsWith("@")) return toKebabCase(npmName)
  const slash = npmName.indexOf("/")
  if (slash < 0) return null
  const bare = npmName.slice(slash + 1)
  if (bare.length === 0) return null
  const kebabBare = toKebabCase(bare)
  if (kebabBare.length === 0) return ""
  return toKebabCase(`${npmName.slice(1, slash)}-${kebabBare}`)
}

export function toKebabCase(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[_\s]+/g, "-")
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
}

export function resolveIdCollisions(components: Component[]): Component[] {
  applyAncestorSuffixPass(components)
  applyRootHashPass(components)
  assertIdsUnique(components)
  return components
}

const ROOT_HASH_LENGTH = 8

interface IdCandidate {
  readonly component: Component
  readonly base: ComponentId
  readonly ancestors: readonly string[]
  consumedAncestors: number
}

function applyAncestorSuffixPass(components: Component[]): void {
  const candidates: IdCandidate[] = components.map((component) => ({
    component,
    base: component.id,
    ancestors: ancestorSegments(component.roots[0] ?? ""),
    consumedAncestors: 0,
  }))
  for (;;) {
    let extended = false
    for (const group of groupBy(candidates, (candidate) => candidate.component.id).values()) {
      if (group.length <= 1) continue
      for (const candidate of group) {
        if (candidate.consumedAncestors >= candidate.ancestors.length) continue
        candidate.consumedAncestors++
        extended = true
      }
    }
    if (!extended) return
    for (const candidate of candidates) {
      candidate.component.id = suffixedId(
        candidate.base,
        candidate.ancestors,
        candidate.consumedAncestors,
      )
    }
  }
}

function applyRootHashPass(components: Component[]): void {
  for (const group of groupBy(components, (component) => component.id).values()) {
    if (group.length <= 1) continue
    for (const component of group) {
      component.id = hashedId(component.id, component.roots[0] ?? "")
    }
  }
}

function assertIdsUnique(components: readonly Component[]): void {
  for (const [id, group] of groupBy(components, (component) => component.id)) {
    if (group.length <= 1) continue
    const roots = group.map((component) => component.roots[0] ?? "?").join(", ")
    throw new CoreError(
      `Component id "${id}" is claimed by more than one component (${roots}) and collision ` +
        `resolution could not separate them. Declare these components explicitly under ` +
        `components[] in aburi.json.`,
      { code: "component-id-collision-unresolved", value: id },
    )
  }
}

/** Nearest first. */
function ancestorSegments(root: string): string[] {
  const segments = root.split("/").filter((s) => s.length > 0 && s !== ".")
  return segments.slice(0, -1).reverse()
}

function suffixedId(
  base: ComponentId,
  ancestors: readonly string[],
  consumed: number,
): ComponentId {
  const suffix = ancestors
    .slice(0, consumed)
    .map(toKebabCase)
    .filter((segment) => segment.length > 0)
  return suffix.length === 0 ? base : makeComponentId(`${base}-${suffix.join("-")}`)
}

function hashedId(id: ComponentId, root: string): ComponentId {
  return makeComponentId(`${id}-${sha256Hex(root).slice(0, ROOT_HASH_LENGTH)}`)
}
