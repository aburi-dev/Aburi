import { PLUGIN_INPUT_ERROR_CODES } from "@aburi/types"

export function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null
  // What a plugin threw can answer a read with a throw of its own.
  try {
    const code = (error as { code?: unknown }).code
    return typeof code === "string" ? code : null
  } catch {
    return null
  }
}

const PLUGIN_SET_FAULT_CODES: ReadonlySet<string> = new Set([
  "scan-plugin-misconfigured",
  "invalid-language-id",
  "vocab-undeclared",
  "plugin-init-failed",
])

/** Matched by code, not class: a plugin raises `vocab-undeclared` through the registry's own error. */
export function isPluginSetFault(error: unknown): boolean {
  const code = errorCode(error)
  return code !== null && PLUGIN_SET_FAULT_CODES.has(code)
}

const PLUGIN_INPUT_CODES: ReadonlySet<string> = new Set(PLUGIN_INPUT_ERROR_CODES)

/** A guard's refusal of what a language plugin produced, which a classifier passes on. */
export function isPluginInputFault(error: unknown): boolean {
  const code = errorCode(error)
  return code !== null && PLUGIN_INPUT_CODES.has(code)
}

export function isVanishedFile(error: unknown): boolean {
  const code = errorCode(error)
  return code === "ENOENT" || code === "ENOTDIR"
}

export function describeThrown(error: unknown): string {
  let described: string
  try {
    described = describeValue(error)
  } catch {
    return `a thrown ${typeof error} that threw again when read`
  }
  return described.length > 0 ? described : `a thrown ${typeof error} described itself as empty`
}

function describeValue(error: unknown): string {
  if (error instanceof Error) {
    const message: unknown = error.message
    return typeof message === "string" && message.length > 0 ? message : safeString(error)
  }
  if (typeof error !== "object" || error === null) return safeString(error)
  try {
    return JSON.stringify(error) ?? safeString(error)
  } catch {
    return safeString(error)
  }
}

function safeString(value: unknown): string {
  try {
    return String(value)
  } catch {
    return Object.prototype.toString.call(value)
  }
}

export function describeJsonType(value: unknown): string {
  if (Array.isArray(value)) return "a list"
  if (value === null || value === undefined) return String(value)
  const type = typeof value
  return `${type === "object" ? "an" : "a"} ${type}`
}
