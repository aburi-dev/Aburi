import type {
  ExitCall,
  FrameworkDetection,
  PluginManifest,
  Provides,
  WorkspaceDetector,
} from "@aburi/types"
import { raise } from "./errors"

type OptionalEntries = "exitCalls" | "frameworkDetection" | "workspaceDetectors"

const PROVIDES_ENTRIES = {
  effects: ["id", "description"],
  effectPrefixes: "string",
  extKinds: ["id", "baseKind", "description"],
  extKindPrefixes: "string",
  frameworks: "string",
  derivedByPrefixes: "string",
} as const satisfies Record<Exclude<keyof Provides, OptionalEntries>, readonly string[] | "string">

const FRAMEWORK_DETECTION_FIELDS = [
  "dependency",
  "framework",
] as const satisfies readonly (keyof FrameworkDetection)[]

function describeType(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  return typeof value
}

/** Refuses a manifest typed `PluginManifest` whose name, version, provides arrays or entries are not. */
export function assertProvidesShape(m: PluginManifest): void {
  if (typeof m.name !== "string") {
    raise(
      `Plugin manifest name must be a string (got ${describeType(m.name)}).`,
      "manifest-invalid",
      [],
    )
  }
  if (typeof m.version !== "string") {
    raise(
      `Plugin "${m.name}" manifest version must be a string (got ${describeType(m.version)}).`,
      "manifest-invalid",
      [m.name],
    )
  }
  if (!m.provides || typeof m.provides !== "object") {
    raise(`Plugin "${m.name}" is missing the required \`provides\` object.`, "manifest-invalid", [
      m.name,
    ])
  }
  // Annotated rather than inferred, so a call narrows the way a call to `raise` does.
  const refuse: (at: string, expected: string, value: unknown) => never = (at, expected, value) =>
    raise(
      `Plugin "${m.name}" provides.${at} must be ${expected} (got ${describeType(value)}).`,
      "manifest-invalid",
      [m.name],
    )
  const provides = m.provides as unknown as Record<string, unknown>
  const own = (entry: object, field: string): unknown =>
    Object.hasOwn(entry, field) ? (entry as Record<string, unknown>)[field] : undefined
  const objectAt = (at: string, entry: unknown): object => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      refuse(at, "an object", entry)
    }
    return entry
  }
  const checkEntries = (key: string, value: unknown, fields: readonly string[] | "string") => {
    if (!Array.isArray(value)) refuse(key, "an array", value)
    for (const [i, entry] of (value as unknown[]).entries()) {
      if (fields === "string") {
        if (typeof entry !== "string") refuse(`${key}[${i}]`, "a string", entry)
        continue
      }
      const object = objectAt(`${key}[${i}]`, entry)
      for (const field of fields) {
        const found = own(object, field)
        if (typeof found !== "string") refuse(`${key}[${i}].${field}`, "a string", found)
      }
    }
  }
  // Own keys only: an inherited array would walk past this gate.
  for (const [key, fields] of Object.entries(PROVIDES_ENTRIES))
    checkEntries(key, own(provides, key), fields)
  if (Object.hasOwn(provides, "frameworkDetection")) {
    const entries = provides.frameworkDetection
    checkEntries("frameworkDetection", entries, FRAMEWORK_DETECTION_FIELDS)
    for (const [i, entry] of (entries as object[]).entries()) {
      if (!Object.hasOwn(entry, "implies")) continue
      checkEntries(`frameworkDetection[${i}].implies`, own(entry, "implies"), "string")
    }
  }
  const checkStrings = (at: string, value: unknown): void => {
    if (!Array.isArray(value)) refuse(at, "an array", value)
    for (const [j, entry] of (value as unknown[]).entries()) {
      if (typeof entry !== "string") refuse(`${at}[${j}]`, "a string", entry)
    }
  }
  if (Object.hasOwn(provides, "workspaceDetectors")) {
    const detectors = provides.workspaceDetectors
    if (!Array.isArray(detectors)) refuse("workspaceDetectors", "an array", detectors)
    for (const [i, entry] of (detectors as unknown[]).entries()) {
      const object = objectAt(`workspaceDetectors[${i}]`, entry)
      const tool = own(object, "tool")
      if (typeof tool !== "string") refuse(`workspaceDetectors[${i}].tool`, "a string", tool)
      checkStrings(`workspaceDetectors[${i}].markers`, own(object, "markers"))
      const search = own(object, "search")
      if (search !== undefined && typeof search !== "boolean") {
        refuse(`workspaceDetectors[${i}].search`, "a boolean", search)
      }
      if (Object.hasOwn(object, "frameworks")) {
        checkStrings(`workspaceDetectors[${i}].frameworks`, own(object, "frameworks"))
      }
    }
  }
  if (!Object.hasOwn(provides, "exitCalls")) return
  const exitCalls = provides.exitCalls
  if (!Array.isArray(exitCalls)) refuse("exitCalls", "an array", exitCalls)
  for (const [i, entry] of (exitCalls as unknown[]).entries()) {
    const object = objectAt(`exitCalls[${i}]`, entry)
    const module = own(object, "module")
    if (typeof module !== "string") refuse(`exitCalls[${i}].module`, "a string", module)
    checkStrings(`exitCalls[${i}].exports`, own(object, "exports"))
  }
}

/** The `exitCalls` the gate checked: an inherited one declares nothing, as it was never read. */
export function ownExitCalls(provides: Provides): readonly ExitCall[] {
  return Object.hasOwn(provides, "exitCalls") ? (provides.exitCalls ?? []) : []
}

/** The `frameworkDetection` the gate checked, as `ownExitCalls` reads `exitCalls`. */
export function ownFrameworkDetection(provides: Provides): readonly FrameworkDetection[] {
  return Object.hasOwn(provides, "frameworkDetection") ? (provides.frameworkDetection ?? []) : []
}

/** The `workspaceDetectors` the gate checked, as `ownExitCalls` reads `exitCalls`. */
export function ownWorkspaceDetectors(provides: Provides): readonly WorkspaceDetector[] {
  return Object.hasOwn(provides, "workspaceDetectors") ? (provides.workspaceDetectors ?? []) : []
}
