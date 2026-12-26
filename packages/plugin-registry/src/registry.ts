import {
  CORE_FRAMEWORK_DETECTION,
  CORE_WORKSPACE_TOOLS,
  type EffectVocab,
  type ExtKindVocab,
  type FrameworkDetectionVocab,
  type FrameworkVocab,
  type PluginManifest,
  type SymbolKind,
  type VocabRegistry as VocabRegistryContract,
} from "@aburi/types"
import { HINT_NAMESPACE, isUnderPrefix } from "./constants"
import { RegistryError, type RegistryErrorCode, raise } from "./errors"
import { validateManifestRules } from "./manifest-rules"
import { checkManifestSchema } from "./manifest-schema"
import {
  assertProvidesShape,
  ownExitCalls,
  ownFrameworkDetection,
  ownWorkspaceDetectors,
} from "./provides-shape"
import { stableStringify } from "./stable-stringify"

interface Owned {
  owner: PluginManifest
}

interface OwnedPrefix extends Owned {
  prefix: string
}

interface OwnedEffect extends Owned {
  id: string
  description: string
}

interface OwnedExtKind extends Owned {
  id: string
  baseKind: SymbolKind
  description: string
}

/** How a conflict message names one vocabulary, at the start of a sentence and inside one. */
interface VocabLabel {
  readonly title: string
  readonly inline: string
}

const EFFECT: VocabLabel = { title: "Effect", inline: "effect" }
const EXT_KIND: VocabLabel = { title: "extKind", inline: "extKind" }
const DERIVED_BY: VocabLabel = { title: "derivedBy", inline: "derivedBy" }

function refuseTakenIds(
  label: VocabLabel,
  m: PluginManifest,
  ids: readonly string[],
  owned: ReadonlyMap<string, Owned>,
  prefixes: ReadonlyMap<string, OwnedPrefix>,
): void {
  for (const id of ids) {
    const dup = owned.get(id)
    if (dup) {
      raise(
        `${label.title} id "${id}" is already declared by plugin "${dup.owner.name}".`,
        "duplicate-id",
        [dup.owner.name, m.name],
        id,
      )
    }
    for (const [prefix, info] of prefixes) {
      if (isUnderPrefix(id, prefix)) {
        raise(
          `${label.title} id "${id}" from plugin "${m.name}" is shadowed by existing prefix ` +
            `"${prefix}" owned by plugin "${info.owner.name}".`,
          "prefix-shadow-id",
          [info.owner.name, m.name],
          id,
        )
      }
    }
  }
}

function refuseTakenPrefixes(
  label: VocabLabel,
  m: PluginManifest,
  newPrefixes: readonly string[],
  prefixes: ReadonlyMap<string, OwnedPrefix>,
  overlap: RegistryErrorCode,
  ids: ReadonlyMap<string, Owned> = new Map(),
): void {
  for (const newPrefix of newPrefixes) {
    const dup = prefixes.get(newPrefix)
    if (dup) {
      raise(
        `${label.title} prefix "${newPrefix}" is already declared by plugin "${dup.owner.name}".`,
        "duplicate-prefix",
        [dup.owner.name, m.name],
        newPrefix,
      )
    }
    for (const [existing, info] of prefixes) {
      if (isUnderPrefix(existing, newPrefix) || isUnderPrefix(newPrefix, existing)) {
        raise(
          `${label.title} prefix "${newPrefix}" (plugin "${m.name}") overlaps with existing ` +
            `prefix "${existing}" (plugin "${info.owner.name}").`,
          overlap,
          [info.owner.name, m.name],
          newPrefix,
        )
      }
    }
    for (const [id, info] of ids) {
      if (isUnderPrefix(id, newPrefix)) {
        raise(
          `New ${label.inline} prefix "${newPrefix}" from plugin "${m.name}" would shadow ` +
            `existing ${label.inline} id "${id}" owned by plugin "${info.owner.name}".`,
          "prefix-shadow-id",
          [info.owner.name, m.name],
          id,
        )
      }
    }
  }
}

function refuseOutsideSchema(m: PluginManifest): void {
  const checked = checkManifestSchema(m)
  if (checked.kind === "valid") return
  throw new RegistryError(
    `Plugin "${m.name}" manifest does not conform to aburi.plugin.v1.json: ${checked.detail}.`,
    { code: "manifest-invalid", plugins: [m.name] },
    { cause: checked.errors },
  )
}

export class VocabRegistry implements VocabRegistryContract {
  readonly #pluginsByName = new Map<string, PluginManifest>()
  readonly #pluginsStable = new Map<string, string>()
  readonly #effects = new Map<string, OwnedEffect>()
  readonly #effectPrefixes = new Map<string, OwnedPrefix>()
  readonly #extKinds = new Map<string, OwnedExtKind>()
  readonly #extKindPrefixes = new Map<string, OwnedPrefix>()
  readonly #frameworks = new Map<string, FrameworkVocab>()
  readonly #derivedByPrefixes = new Map<string, OwnedPrefix>()
  readonly #languages = new Map<string, PluginManifest>()
  // Two plugins may both declare that an export never returns: neither owns the module.
  readonly #exitCalls = new Map<string, Set<string>>()
  readonly #frameworkDetection = new Map<string, FrameworkDetectionVocab>()
  readonly #workspaceTools = new Map<string, PluginManifest>()
  readonly #hints = new Set<string>()

  register(manifest: PluginManifest): void {
    this.#register(manifest, null)
  }

  registerHint(manifest: PluginManifest): void {
    this.#register(manifest, HINT_NAMESPACE)
    this.#hints.add(manifest.name)
  }

  #register(manifest: PluginManifest, granted: string | null): void {
    assertProvidesShape(manifest)

    const serialized = stableStringify(manifest)
    const existingStable = this.#pluginsStable.get(manifest.name)
    if (existingStable !== undefined) {
      if (existingStable === serialized) return
      raise(
        `Plugin "${manifest.name}" is already registered with a different manifest. ` +
          `Idempotent re-register requires identical contents.`,
        "name-collision",
        [manifest.name],
      )
    }

    // Rules first: where both refuse, the rule's message says what to write; the schema's only
    // quotes a pattern.
    validateManifestRules(manifest, granted)
    // A hint owns prefixes no plugin may declare: its `derivedBy` is any text the config gives it,
    // and a segment of its extKind may hold a dot.
    if (granted === null) refuseOutsideSchema(manifest)
    this.#validateConflicts(manifest)

    this.#pluginsByName.set(manifest.name, manifest)
    this.#pluginsStable.set(manifest.name, serialized)
    for (const eff of manifest.provides.effects) {
      this.#effects.set(eff.id, { id: eff.id, description: eff.description, owner: manifest })
    }
    for (const p of manifest.provides.effectPrefixes) {
      this.#effectPrefixes.set(p, { prefix: p, owner: manifest })
    }
    for (const ek of manifest.provides.extKinds) {
      this.#extKinds.set(ek.id, {
        id: ek.id,
        baseKind: ek.baseKind,
        description: ek.description,
        owner: manifest,
      })
    }
    for (const p of manifest.provides.extKindPrefixes) {
      this.#extKindPrefixes.set(p, { prefix: p, owner: manifest })
    }
    for (const fw of manifest.provides.frameworks) {
      this.#frameworks.set(fw, { name: fw, owner: manifest })
    }
    for (const p of manifest.provides.derivedByPrefixes) {
      this.#derivedByPrefixes.set(p, { prefix: p, owner: manifest })
    }
    for (const { module, exports } of ownExitCalls(manifest.provides)) {
      const known = this.#exitCalls.get(module)
      if (known === undefined) this.#exitCalls.set(module, new Set(exports))
      else for (const name of exports) known.add(name)
    }
    for (const { dependency, framework, implies } of ownFrameworkDetection(manifest.provides)) {
      this.#frameworkDetection.set(dependency, {
        dependency,
        framework,
        implies: implies ?? [],
        owner: manifest,
      })
    }
    for (const { tool } of ownWorkspaceDetectors(manifest.provides)) {
      this.#workspaceTools.set(tool, manifest)
    }
    if (manifest.languageId !== undefined) this.#languages.set(manifest.languageId, manifest)
  }

  #validateConflicts(m: PluginManifest): void {
    const { provides } = m
    refuseTakenIds(
      EFFECT,
      m,
      provides.effects.map((e) => e.id),
      this.#effects,
      this.#effectPrefixes,
    )
    refuseTakenPrefixes(
      EFFECT,
      m,
      provides.effectPrefixes,
      this.#effectPrefixes,
      "prefix-prefix-overlap",
      this.#effects,
    )
    refuseTakenIds(
      EXT_KIND,
      m,
      provides.extKinds.map((e) => e.id),
      this.#extKinds,
      this.#extKindPrefixes,
    )
    refuseTakenPrefixes(
      EXT_KIND,
      m,
      provides.extKindPrefixes,
      this.#extKindPrefixes,
      "prefix-prefix-overlap",
      this.#extKinds,
    )
    for (const fw of provides.frameworks) {
      const dup = this.#frameworks.get(fw)
      if (dup) {
        raise(
          `Framework "${fw}" is already declared by plugin "${dup.owner.name}".`,
          "duplicate-id",
          [dup.owner.name, m.name],
          fw,
        )
      }
    }
    this.#refuseTakenDetection(m)
    this.#refuseTakenWorkspaceTools(m)
    refuseTakenPrefixes(
      DERIVED_BY,
      m,
      provides.derivedByPrefixes,
      this.#derivedByPrefixes,
      "derivedby-prefix-overlap",
    )
    const owner = m.languageId === undefined ? undefined : this.#languages.get(m.languageId)
    if (owner !== undefined) {
      raise(
        `Language id "${m.languageId}" is already declared by plugin "${owner.name}".`,
        "duplicate-id",
        [owner.name, m.name],
        owner.languageId,
      )
    }
  }

  #refuseTakenDetection(m: PluginManifest): void {
    for (const { dependency, framework } of ownFrameworkDetection(m.provides)) {
      const core = CORE_FRAMEWORK_DETECTION.get(dependency)
      if (core !== undefined && core !== framework) {
        raise(
          `Dependency "${dependency}" is detected as framework "${core}" by Aburi's own table, ` +
            `so plugin "${m.name}" cannot detect it as "${framework}".`,
          "detection-conflict",
          [m.name],
          dependency,
        )
      }
      const taken = this.#frameworkDetection.get(dependency)
      if (taken !== undefined) {
        raise(
          `Dependency "${dependency}" is already detected as framework "${taken.framework}" by ` +
            `plugin "${taken.owner.name}", so plugin "${m.name}" cannot detect it as "${framework}".`,
          "detection-conflict",
          [taken.owner.name, m.name],
          dependency,
        )
      }
    }
  }

  #refuseTakenWorkspaceTools(m: PluginManifest): void {
    for (const { tool } of ownWorkspaceDetectors(m.provides)) {
      if (CORE_WORKSPACE_TOOLS.has(tool)) {
        raise(
          `Workspace tool "${tool}" is detected by Aburi's own detectors, so plugin "${m.name}" ` +
            `cannot declare it.`,
          "duplicate-id",
          [m.name],
          tool,
        )
      }
      const owner = this.#workspaceTools.get(tool)
      if (owner !== undefined) {
        raise(
          `Workspace tool "${tool}" is already declared by plugin "${owner.name}".`,
          "duplicate-id",
          [owner.name, m.name],
          tool,
        )
      }
    }
  }

  /** `code` names the `register` check that should have kept a second match out. */
  #uniquePrefixOwner(
    id: string,
    prefixes: Map<string, OwnedPrefix>,
    code: RegistryErrorCode,
  ): OwnedPrefix | null {
    let match: OwnedPrefix | null = null
    for (const info of prefixes.values()) {
      if (!isUnderPrefix(id, info.prefix)) continue
      if (match !== null) {
        raise(
          `Internal invariant violation: id "${id}" matches both prefix "${match.prefix}" ` +
            `(plugin "${match.owner.name}") and "${info.prefix}" (plugin "${info.owner.name}"). ` +
            `register() should have rejected the second prefix as ${code}.`,
          code,
          [match.owner.name, info.owner.name],
          id,
        )
      }
      match = info
    }
    return match
  }

  findEffect(id: string): EffectVocab | null {
    const direct = this.#effects.get(id)
    if (direct) {
      return { id: direct.id, description: direct.description, owner: direct.owner }
    }
    const prefixOwner = this.#uniquePrefixOwner(id, this.#effectPrefixes, "prefix-prefix-overlap")
    if (prefixOwner) {
      return { id, description: null, owner: prefixOwner.owner }
    }
    return null
  }

  findExtKind(id: string): ExtKindVocab | null {
    const direct = this.#extKinds.get(id)
    if (direct) {
      return {
        id: direct.id,
        baseKind: direct.baseKind,
        description: direct.description,
        owner: direct.owner,
      }
    }
    const prefixOwner = this.#uniquePrefixOwner(id, this.#extKindPrefixes, "prefix-prefix-overlap")
    if (prefixOwner) {
      return { id, baseKind: null, description: null, owner: prefixOwner.owner }
    }
    return null
  }

  findFramework(name: string): FrameworkVocab | null {
    return this.#frameworks.get(name) ?? null
  }

  findDerivedByOwner(value: string): PluginManifest | null {
    return (
      this.#uniquePrefixOwner(value, this.#derivedByPrefixes, "derivedby-prefix-overlap")?.owner ??
      null
    )
  }

  isEffectOwnedBy(id: string, pluginName: string): boolean {
    return this.findEffect(id)?.owner.name === pluginName
  }

  isExtKindOwnedBy(id: string, pluginName: string): boolean {
    return this.findExtKind(id)?.owner.name === pluginName
  }

  isExitCall(module: string, exported: string): boolean {
    return this.#exitCalls.get(module)?.has(exported) === true
  }

  listEffects(): EffectVocab[] {
    return [...this.#effects.values()].map((e) => ({
      id: e.id,
      description: e.description,
      owner: e.owner,
    }))
  }

  listExtKinds(): ExtKindVocab[] {
    return [...this.#extKinds.values()].map((e) => ({
      id: e.id,
      baseKind: e.baseKind,
      description: e.description,
      owner: e.owner,
    }))
  }

  listFrameworks(): FrameworkVocab[] {
    return [...this.#frameworks.values()]
  }

  listFrameworkDetection(): FrameworkDetectionVocab[] {
    return [...this.#frameworkDetection.values()]
  }

  isHint(pluginName: string): boolean {
    return this.#hints.has(pluginName)
  }

  listPlugins(): PluginManifest[] {
    return [...this.#pluginsByName.values()]
  }

  assertEffectDeclared(id: string, byPlugin: string): void {
    this.#assertDeclared(EFFECT, id, byPlugin, this.findEffect(id))
  }

  assertExtKindDeclared(id: string, byPlugin: string): void {
    this.#assertDeclared(EXT_KIND, id, byPlugin, this.findExtKind(id))
  }

  assertDerivedByDeclared(entries: readonly string[], byPlugin: string): void {
    // None at all attributes the classification to no one, so to no one else.
    if (entries.length === 0) return
    const owners = entries.map((entry) => this.findDerivedByOwner(entry)?.name)
    if (owners.includes(byPlugin)) return
    const others = owners.filter((owner) => owner !== undefined)
    raise(
      `No ${DERIVED_BY.inline} entry of ${entries.map((entry) => `"${entry}"`).join(", ")} is ` +
        `under a prefix plugin "${byPlugin}" declares.`,
      "vocab-undeclared",
      [...new Set([byPlugin, ...others])],
      entries.join(";"),
    )
  }

  #assertDeclared(label: VocabLabel, id: string, byPlugin: string, found: Owned | null): void {
    if (!found) {
      raise(
        `${label.title} id "${id}" is not declared by any registered plugin.`,
        "vocab-undeclared",
        [byPlugin],
        id,
      )
    }
    if (found.owner.name !== byPlugin) {
      raise(
        `${label.title} id "${id}" is owned by plugin "${found.owner.name}", not "${byPlugin}".`,
        "vocab-undeclared",
        [byPlugin, found.owner.name],
        id,
      )
    }
  }
}
