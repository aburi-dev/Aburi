import pluginSchema from "@aburi/schema/aburi.plugin.v1.json" with { type: "json" }
import { PLUGIN_SCHEMA_URL, type PluginManifest } from "@aburi/types"
import Ajv2020, {
  type DefinedError,
  type ErrorObject,
  type SchemaObject,
  type ValidateFunction,
} from "ajv/dist/2020.js"

const ajv = new Ajv2020({
  strict: true,
  strictTypes: false,
  allErrors: true,
  allowUnionTypes: false,
})
const validate: ValidateFunction<PluginManifest> = ajv.compile<PluginManifest>(
  pluginSchema satisfies SchemaObject,
)

// `DefinedError` leaves out the error of a `false` schema.
type SchemaError = DefinedError | ErrorObject<"false schema", Record<string, never>, false>

export type ManifestSchemaResult =
  | { readonly kind: "valid"; readonly manifest: PluginManifest }
  | { readonly kind: "invalid"; readonly detail: string; readonly errors: readonly ErrorObject[] }

/** Holds a value against `aburi.plugin.v1.json`, every violation in one line. */
export function checkManifestSchema(value: unknown): ManifestSchemaResult {
  if (validate(value)) return { kind: "valid", manifest: value }
  const errors = validate.errors
  if (!errors?.length) {
    throw new Error("ajv invariant violation: validate returned false with no errors")
  }
  return { kind: "invalid", detail: describeErrors(errors as SchemaError[]), errors }
}

function describeErrors(errors: readonly SchemaError[]): string {
  // The per-type branches report the property at fault and then the branch it is in.
  const faults = errors.filter((error) => error.keyword !== "if")
  return [...new Set(faults.map(describeError))].join("; ")
}

function describeError(error: SchemaError): string {
  const at = error.instancePath || "<root>"
  switch (error.keyword) {
    case "additionalProperties":
      return `${at} has the unknown property ${JSON.stringify(error.params.additionalProperty)}`
    case "enum":
      // The other URL the schema allows is one an older manifest may keep, not one to write.
      if (at === "/$schema") return `${at} must be ${JSON.stringify(PLUGIN_SCHEMA_URL)}`
      return `${at} must be one of ${error.params.allowedValues.map((value) => JSON.stringify(value)).join(", ")}`
    case "false schema":
      return `${at} does not belong to a manifest of this type`
    default:
      return `${at} ${error.message}`
  }
}
