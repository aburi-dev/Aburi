import { readFile } from "node:fs/promises"
import {
  describeRepeatedKey,
  JSONC_PARSE_OPTIONS,
  scanKeys,
  stripUtf8Bom,
} from "@aburi/plugin-registry/repeated-keys"
import configSchema from "@aburi/schema/aburi.config.v1.json" with { type: "json" }
import { type Config, thresholdInHundredths } from "@aburi/types"
import Ajv2020, {
  type ErrorObject,
  type SchemaObject,
  type ValidateFunction,
} from "ajv/dist/2020.js"
import {
  findNodeAtLocation,
  type ParseError,
  type ParseOptions,
  parse,
  parseTree,
  printParseErrorCode,
} from "jsonc-parser"
import { ConfigError, MISSING_FILE_ERRNOS } from "./errors"

const ajv = new Ajv2020({
  strict: true,
  strictTypes: false,
  allErrors: true,
  allowUnionTypes: false,
  // Each error carries the value it refuses and the schema around the rule it breaks.
  verbose: true,
})
const validate: ValidateFunction<Config> = ajv.compile<Config>(configSchema satisfies SchemaObject)

/** The options `scanKeys` reads with, so the key check sees what `parse` accepted. */
const CONFIG_PARSE_OPTIONS: ParseOptions = JSONC_PARSE_OPTIONS

function getErrno(value: unknown): string {
  if (value === null || typeof value !== "object") return "unknown"
  const code = (value as { code?: unknown }).code
  return typeof code === "string" ? code : "unknown"
}

export function parseConfig(text: string, sourcePath: string): Config {
  const body = stripUtf8Bom(text)
  const errors: ParseError[] = []
  const parsed: unknown = parse(body, errors, CONFIG_PARSE_OPTIONS)
  if (errors.length > 0) {
    const summary = errors
      .map((e) => `${printParseErrorCode(e.error)} at offset ${e.offset} (len ${e.length})`)
      .join("; ")
    throw new ConfigError(
      `Config at ${sourcePath} is not valid JSONC: ${summary}`,
      { code: "config-parse-failed" },
      { cause: errors },
    )
  }

  rejectRepeatedKeys(body, sourcePath)

  if (!validate(parsed)) {
    const ajvErrors = validate.errors ?? []
    const errorDetail = formatAjvErrors(ajvErrors)
    throw new ConfigError(
      `Config at ${sourcePath} does not conform to aburi.config.v1.json: ${errorDetail}`,
      { code: "config-invalid" },
      { cause: ajvErrors },
    )
  }

  enforceDuplicateRules(parsed, sourcePath)
  enforceThresholdPrecision(parsed, body, sourcePath)
  return parsed
}

export async function readConfigFile(path: string): Promise<Config> {
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch (err: unknown) {
    const errno = getErrno(err)
    if (MISSING_FILE_ERRNOS.has(errno)) {
      throw new ConfigError(
        `No config file at ${path}`,
        { code: "config-not-found" },
        { cause: err },
      )
    }
    throw new ConfigError(
      `Failed to read config at ${path} (${errno})`,
      { code: "config-read-failed" },
      { cause: err },
    )
  }
  return parseConfig(text, path)
}

function rejectRepeatedKeys(text: string, sourcePath: string): void {
  const scan = scanKeys(text)
  if (scan.kind === "unreadable") {
    throw new Error("jsonc invariant violation: parse accepted a text scanKeys could not read")
  }
  if (scan.kind !== "clean") {
    throw new ConfigError(
      describeRepeatedKey(scan, `Config at ${sourcePath}`),
      { code: "config-invalid" },
      { cause: scan },
    )
  }
}

function enforceDuplicateRules(config: Config, sourcePath: string): void {
  const componentIds = new Set<string>()
  for (const c of config.components ?? []) {
    if (componentIds.has(c.id)) {
      throw new ConfigError(
        `Config at ${sourcePath} declares components[].id "${c.id}" more than once`,
        { code: "duplicate-component-id", value: c.id },
      )
    }
    componentIds.add(c.id)
  }

  const hintNames = new Set<string>()
  for (const h of config.frameworkHints ?? []) {
    if (hintNames.has(h.name)) {
      throw new ConfigError(
        `Config at ${sourcePath} declares frameworkHints[].name "${h.name}" more than once`,
        { code: "duplicate-hint-name", value: h.name },
      )
    }
    hintNames.add(h.name)
  }
}

// An editor reading the schema accepts such a value, so the message names what to write instead.
function enforceThresholdPrecision(config: Config, body: string, sourcePath: string): void {
  const threshold = config.diff?.nameSignatureThreshold
  if (threshold === undefined || threshold === null) return
  if (thresholdInHundredths(threshold) !== undefined) return
  const nearest = [
    ...new Set([Math.floor(threshold * 100), Math.ceil(threshold * 100)].map((n) => n / 100)),
  ]
  throw new ConfigError(
    `Config at ${sourcePath}: /diff/nameSignatureThreshold must have at most two decimal places (got ${writtenAt(body, ["diff", "nameSignatureThreshold"]) ?? threshold}); use ${nearest.join(" or ")}.`,
    { code: "config-invalid" },
  )
}

function writtenAt(body: string, path: readonly string[]): string | undefined {
  const tree = parseTree(body, [], CONFIG_PARSE_OPTIONS)
  const node = tree === undefined ? undefined : findNodeAtLocation(tree, [...path])
  return node === undefined ? undefined : body.slice(node.offset, node.offset + node.length)
}

function formatAjvErrors(errors: ErrorObject[]): string {
  if (errors.length === 0) {
    throw new Error("ajv invariant violation: validate returned false with empty errors[]")
  }
  return errors
    .map((e) => {
      const where = e.instancePath || "<root>"
      if (e.keyword === "not") return describeRefusedValue(where, e)
      const params = formatAjvParams(e.params)
      return `${where} ${e.message ?? ""}${params}`.trim()
    })
    .join("; ")
}

// Ajv says of a `not` only that the value is invalid, so the schema's own words say why.
function describeRefusedValue(where: string, { data, parentSchema }: ErrorObject): string {
  const description = (parentSchema as { description?: unknown } | undefined)?.description
  const why = typeof description === "string" ? `: ${description}` : ""
  return `${where} must not be ${JSON.stringify(data)}${why}`
}

function formatAjvParams(params: ErrorObject["params"]): string {
  if (params === null || typeof params !== "object") return ""
  const entries = Object.entries(params)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
  return entries.length > 0 ? ` [${entries.join(", ")}]` : ""
}
