import annotationsSchema from "@aburi/schema/aburi.annotations.v1.json" with { type: "json" }
import irSchema from "@aburi/schema/aburi.ir.v1.json" with { type: "json" }
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020.js"

let validateIR: ValidateFunction | null = null
let validateAnnotations: ValidateFunction | null = null

/** Every way `document` breaks the IR schema, as `<instancePath> <message>`; empty when none. */
export function irSchemaViolations(document: unknown): string[] {
  validateIR ??= compile(irSchema)
  return violations(validateIR, document)
}

/** Every way `document` breaks the annotations schema, as `irSchemaViolations` reports them. */
export function annotationsSchemaViolations(document: unknown): string[] {
  validateAnnotations ??= compile(annotationsSchema)
  return violations(validateAnnotations, document)
}

function violations(validate: ValidateFunction, document: unknown): string[] {
  if (validate(document)) return []
  return (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? ""}`)
}

function compile(schema: object): ValidateFunction {
  const ajv = new Ajv2020({ allErrors: true, strict: "log" })
  ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/)
  return ajv.compile(schema)
}
