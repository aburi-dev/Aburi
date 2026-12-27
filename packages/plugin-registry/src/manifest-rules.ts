import {
  FRAMEWORK_ID_GRAMMAR,
  FRAMEWORK_ID_PATTERN,
  GRAMMAR_REVISION_PATTERN,
  LANGUAGE_ID_GRAMMAR,
  LANGUAGE_ID_PATTERN,
  NPM_DEPENDENCY_PATTERN,
  type PluginManifest,
  RESERVED_LANGUAGE_IDS,
} from "@aburi/types"
import {
  deriveXPrefix,
  isReserved,
  isUnderPrefix,
  type PluginType,
  TYPE_NAMESPACE_RULES,
} from "./constants"
import { type RegistryErrorCode, raise } from "./errors"
import { ownFrameworkDetection, ownWorkspaceDetectors } from "./provides-shape"

/**
 * The rules a manifest meets or breaks on its own, whatever else is registered. `granted` is a
 * reserved namespace this registration may hold below, never at.
 */
export function validateManifestRules(m: PluginManifest, granted: string | null): void {
  validateReserved(m, granted)
  validateTypeNamespaces(m)
  validateXPrefix(m)
  validateLanguageId(m)
  validateGrammarRevision(m)
  validateOwnDuplicates(m)
  validateFrameworkDetection(m)
  validateWorkspaceDetectors(m)
}

function validateReserved(m: PluginManifest, granted: string | null): void {
  const checkOne = (value: string, kind: string): void => {
    if (granted !== null && value !== granted && isUnderPrefix(value, granted)) return
    if (isReserved(value)) {
      raise(
        `Plugin "${m.name}" declares ${kind} "${value}" inside a reserved namespace ` +
          `(core / aburi / _ / framework:hint).`,
        "reserved-namespace",
        [m.name],
        value,
      )
    }
  }
  for (const eff of m.provides.effects) checkOne(eff.id, "effect id")
  for (const p of m.provides.effectPrefixes) checkOne(p, "effect prefix")
  for (const ek of m.provides.extKinds) checkOne(ek.id, "extKind id")
  for (const p of m.provides.extKindPrefixes) checkOne(p, "extKind prefix")
  for (const fw of m.provides.frameworks) checkOne(fw, "framework name")
  for (const p of m.provides.derivedByPrefixes) checkOne(p, "derivedBy prefix")
}

function validateTypeNamespaces(m: PluginManifest): void {
  // Own keys only: a hand-built manifest's `type: "toString"` would find the prototype's.
  if (!Object.hasOwn(TYPE_NAMESPACE_RULES, m.type)) {
    raise(`Plugin "${m.name}" has unknown type "${m.type}"`, "manifest-invalid", [m.name])
  }
  const rules = TYPE_NAMESPACE_RULES[m.type as PluginType]
  if (
    !rules.canOwnEffects &&
    (m.provides.effects.length > 0 || m.provides.effectPrefixes.length > 0)
  ) {
    raise(
      `Plugin "${m.name}" (type ${m.type}) declares effects but only effects-type ` +
        `plugins may own x-* namespaces.`,
      "namespace-type-mismatch",
      [m.name],
    )
  }
  if (!rules.canOwnFrameworks && m.provides.frameworks.length > 0) {
    raise(
      `Plugin "${m.name}" (type ${m.type}) declares frameworks but only framework-type ` +
        `plugins may own framework names.`,
      "namespace-type-mismatch",
      [m.name],
    )
  }
  const allowedRoots = rules.allowedExtKindRoots
  const checkRoot = (value: string, kind: "extKind id" | "extKind prefix"): void => {
    if (allowedRoots.length === 0) {
      raise(
        `Plugin "${m.name}" (type ${m.type}) declares ${kind} "${value}" but cannot own any ` +
          `extKind namespace.`,
        "namespace-type-mismatch",
        [m.name],
        value,
      )
    }
    if (!allowedRoots.some((r) => isUnderPrefix(value, r))) {
      raise(
        `Plugin "${m.name}" (type ${m.type}) declares ${kind} "${value}" outside its allowed ` +
          `roots (${allowedRoots.join(", ")}).`,
        "namespace-type-mismatch",
        [m.name],
        value,
      )
    }
    if (!value.includes(":")) {
      raise(
        `Plugin "${m.name}" declares ${kind} "${value}", the root every ${m.type} plugin shares: ` +
          `write a name below it, as in "${value}:<name>".`,
        "manifest-invalid",
        [m.name],
        value,
      )
    }
  }
  for (const ek of m.provides.extKinds) checkRoot(ek.id, "extKind id")
  for (const p of m.provides.extKindPrefixes) checkRoot(p, "extKind prefix")
}

function validateXPrefix(m: PluginManifest): void {
  if (m.type !== "effects") return
  const xPrefix = m.xPrefix ?? deriveXPrefix(m.name)
  const expectedRoot = `x-${xPrefix}`
  for (const eff of m.provides.effects) {
    if (!eff.id.startsWith(`${expectedRoot}:`)) {
      raise(
        `Plugin "${m.name}" declares effect id "${eff.id}" but xPrefix "${xPrefix}" requires ` +
          `the form "${expectedRoot}:<action>".`,
        "xprefix-mismatch",
        [m.name],
        eff.id,
      )
    }
  }
  for (const p of m.provides.effectPrefixes) {
    if (p !== expectedRoot) {
      raise(
        `Plugin "${m.name}" declares effectPrefix "${p}" but xPrefix "${xPrefix}" requires ` +
          `"${expectedRoot}" exactly.`,
        "xprefix-mismatch",
        [m.name],
        p,
      )
    }
  }
}

function validateLanguageId(m: PluginManifest): void {
  const declared: unknown = m.languageId
  const shown = JSON.stringify(declared)
  if (m.type !== "lang") {
    if (declared === undefined) return
    raise(
      `Plugin "${m.name}" (type ${m.type}) declares languageId ${shown} but only lang-type ` +
        `plugins own a language token.`,
      "namespace-type-mismatch",
      [m.name],
      typeof declared === "string" ? declared : shown,
    )
  }
  if (declared === undefined) {
    raise(
      `Plugin "${m.name}" (type lang) declares no languageId: a lang manifest names the ` +
        `<language> token its Symbol ids open with, e.g. "ts". If the plugin object sets ` +
        `languageId, move it into the manifest.`,
      "manifest-invalid",
      [m.name],
    )
  }
  if (typeof declared !== "string") {
    raise(
      `Plugin "${m.name}" (type lang) declares languageId ${shown}, which is not a string.`,
      "manifest-invalid",
      [m.name],
      shown,
    )
  }
  if (!LANGUAGE_ID_PATTERN.test(declared)) {
    raise(
      `Plugin "${m.name}" declares languageId "${declared}", but a language token must match ` +
        `${LANGUAGE_ID_GRAMMAR}.`,
      "manifest-invalid",
      [m.name],
      declared,
    )
  }
  if (RESERVED_LANGUAGE_IDS.has(declared)) {
    raise(
      `Plugin "${m.name}" declares languageId "${declared}", which is reserved: its Symbol ids ` +
        `would read as ids of another kind.`,
      "reserved-namespace",
      [m.name],
      declared,
    )
  }
}

function validateGrammarRevision(m: PluginManifest): void {
  const declared: unknown = m.grammarRevision
  if (declared === undefined) return
  const shown = JSON.stringify(declared)
  if (m.type !== "lang") {
    raise(
      `Plugin "${m.name}" (type ${m.type}) declares grammarRevision ${shown} but only lang-type ` +
        `plugins parse with a grammar.`,
      "namespace-type-mismatch",
      [m.name],
      typeof declared === "string" ? declared : shown,
    )
  }
  if (typeof declared !== "string" || !GRAMMAR_REVISION_PATTERN.test(declared)) {
    raise(
      `Plugin "${m.name}" declares grammarRevision ${shown}, but a grammar revision is ` +
        `"<grammar-package>@<MAJOR.MINOR.PATCH>", e.g. "tree-sitter-typescript@0.23.2".`,
      "manifest-invalid",
      [m.name],
      typeof declared === "string" ? declared : shown,
    )
  }
}

function validateOwnDuplicates(m: PluginManifest): void {
  const checkOnce = (kind: string, entries: readonly { id: string }[]): void => {
    const seen = new Set<string>()
    for (const { id } of entries) {
      if (seen.has(id)) {
        raise(
          `${kind} "${id}" is declared twice by plugin "${m.name}".`,
          "duplicate-id",
          [m.name],
          id,
        )
      }
      seen.add(id)
    }
  }
  checkOnce("Effect id", m.provides.effects)
  checkOnce("extKind id", m.provides.extKinds)
  const checkNesting = (
    kind: string,
    prefixes: readonly string[],
    code: RegistryErrorCode,
  ): void => {
    for (const [i, later] of prefixes.entries()) {
      for (const earlier of prefixes.slice(0, i)) {
        // An exact repeat gives no lookup two owners; the schema's `uniqueItems` refuses it.
        if (earlier === later) continue
        if (isUnderPrefix(later, earlier) || isUnderPrefix(earlier, later)) {
          raise(
            `${kind} "${later}" overlaps with prefix "${earlier}", both declared by plugin ` +
              `"${m.name}".`,
            code,
            [m.name],
            later,
          )
        }
      }
    }
  }
  checkNesting("extKind prefix", m.provides.extKindPrefixes, "prefix-prefix-overlap")
  checkNesting("derivedBy prefix", m.provides.derivedByPrefixes, "derivedby-prefix-overlap")
}

function validateFrameworkDetection(m: PluginManifest): void {
  const entries = ownFrameworkDetection(m.provides)
  if (entries.length === 0) return
  if (!TYPE_NAMESPACE_RULES[m.type as PluginType].canOwnFrameworks) {
    raise(
      `Plugin "${m.name}" (type ${m.type}) declares frameworkDetection but only framework-type ` +
        `plugins own the frameworks it records.`,
      "namespace-type-mismatch",
      [m.name],
    )
  }
  const own = new Set(m.provides.frameworks)
  const seen = new Set<string>()
  for (const { dependency, framework, implies } of entries) {
    if (!NPM_DEPENDENCY_PATTERN.test(dependency)) {
      raise(
        `Plugin "${m.name}" detects dependency ${JSON.stringify(dependency)}, which no ` +
          `package.json dependency field can key: name the package alone, e.g. "elysia" or ` +
          `"@elysiajs/eden", with no version range, alias or subpath.`,
        "manifest-invalid",
        [m.name],
        dependency,
      )
    }
    for (const id of [framework, ...(implies ?? [])]) {
      if (FRAMEWORK_ID_PATTERN.test(id)) continue
      raise(
        `Plugin "${m.name}" detects dependency "${dependency}" with framework ` +
          `${JSON.stringify(id)}, but a framework id must match ${FRAMEWORK_ID_GRAMMAR}.`,
        "manifest-invalid",
        [m.name],
        id,
      )
    }
    if (!own.has(framework)) {
      raise(
        `Plugin "${m.name}" detects dependency "${dependency}" as framework "${framework}", which ` +
          `its provides.frameworks does not declare.`,
        "manifest-invalid",
        [m.name],
        framework,
      )
    }
    if (seen.has(dependency)) {
      raise(
        `Dependency "${dependency}" is detected twice by plugin "${m.name}".`,
        "duplicate-id",
        [m.name],
        dependency,
      )
    }
    seen.add(dependency)
  }
}

const WORKSPACE_TOOL = /^[a-z][a-z0-9-]*$/
const FRAMEWORK_ID = /^[a-z][a-z0-9-]*$/
// A name in the workspace root: no path, no glob, and neither of the names a directory has for itself.
const WORKSPACE_MARKER = /^(?!\.{1,2}$)[^/\\*?[\]{}]+$/

function validateWorkspaceDetectors(m: PluginManifest): void {
  const detectors = ownWorkspaceDetectors(m.provides)
  if (detectors.length === 0) return
  if (m.type !== "lang") {
    raise(
      `Plugin "${m.name}" (type ${m.type}) declares workspaceDetectors but only lang-type ` +
        `plugins read a language's workspace manifests.`,
      "namespace-type-mismatch",
      [m.name],
    )
  }
  const seen = new Set<string>()
  for (const { tool, markers, frameworks = [] } of detectors) {
    if (!WORKSPACE_TOOL.test(tool)) {
      raise(
        `Plugin "${m.name}" declares workspace tool "${tool}", which is not ${WORKSPACE_TOOL.source}.`,
        "manifest-invalid",
        [m.name],
        tool,
      )
    }
    if (seen.has(tool)) {
      raise(
        `Workspace tool "${tool}" is declared twice by plugin "${m.name}".`,
        "duplicate-id",
        [m.name],
        tool,
      )
    }
    seen.add(tool)
    if (markers.length === 0) {
      raise(
        `Plugin "${m.name}" declares workspace tool "${tool}" with no markers, and a detector names at least one, whether or not it searches.`,
        "manifest-invalid",
        [m.name],
        tool,
      )
    }
    const named = new Set<string>()
    for (const marker of markers) {
      if (!WORKSPACE_MARKER.test(marker) || named.has(marker)) {
        raise(
          `Plugin "${m.name}" declares marker "${marker}" for workspace tool "${tool}": a marker ` +
            `is a file name in the workspace root, once each, with no "/", "\\" or glob ` +
            `metacharacter, and not "." or "..".`,
          "manifest-invalid",
          [m.name],
          marker,
        )
      }
      named.add(marker)
    }
    for (const framework of frameworks) {
      if (FRAMEWORK_ID.test(framework)) continue
      raise(
        `Plugin "${m.name}" declares framework "${framework}" for workspace tool "${tool}", which is not ${FRAMEWORK_ID.source}.`,
        "manifest-invalid",
        [m.name],
        framework,
      )
    }
  }
}
