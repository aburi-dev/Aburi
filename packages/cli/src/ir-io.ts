import { readFile } from "node:fs/promises"
import { assertIRIntegrity, stripUtf8Bom } from "@aburi/core"
import { type IR, IR_SCHEMA_URL, isIRSchemaURL } from "@aburi/types"
import { IR_JSON_FILENAME } from "./artifact-paths"
import { CliError, errorMessage } from "./errors"

export async function readIR(path: string): Promise<IR> {
  // The text is never bound here, so it is unreachable before the checks below walk the Document.
  const parsed = parseIRText(path, await readIRText(path))
  if (!isPlainObject(parsed)) {
    throw new CliError(`IR file "${path}" is not an object at the root.`, "config-error")
  }
  if (parsed.$schema === undefined) {
    throw new CliError(
      `IR file "${path}" has no $schema; is it an Aburi IR (${IR_JSON_FILENAME})? Expected "${IR_SCHEMA_URL}".`,
      "config-error",
    )
  }
  if (!isIRSchemaURL(parsed.$schema)) {
    throw new CliError(
      `IR file "${path}" has unexpected $schema "${String(parsed.$schema)}"; expected "${IR_SCHEMA_URL}".`,
      "config-error",
    )
  }
  try {
    assertIRIntegrity(parsed)
  } catch (error) {
    throw new CliError(
      `IR file "${path}" failed integrity check: ${errorMessage(error)}`,
      "config-error",
      { cause: error },
    )
  }
  return parsed as unknown as IR
}

async function readIRText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8")
  } catch (error) {
    throw new CliError(`Failed to read IR file "${path}": ${errorMessage(error)}`, "input-error", {
      cause: error,
    })
  }
}

function parseIRText(path: string, raw: string): unknown {
  try {
    return JSON.parse(stripUtf8Bom(raw))
  } catch (error) {
    throw new CliError(
      `IR file "${path}" is not valid JSON: ${errorMessage(error)}`,
      "input-error",
      { cause: error },
    )
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
