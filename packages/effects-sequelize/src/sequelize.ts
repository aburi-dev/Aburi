import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import {
  EMITTER_METHODS,
  type ImportGate,
  identifierWords,
  matchesModuleOrSubpath,
  membersOfRole,
  namesInstanceOf,
} from "@aburi/plugin-registry/plugin-input"
import {
  associationCallOf,
  CONNECTION_CALLS,
  INSTANCE_CALLS,
  MODEL_CALLS,
  QUERY_INTERFACE_CALLS,
  RAW_CALLS,
} from "./calls"

/**
 * What an object of Sequelize's is:
 * - `connection`: the package, whose default export is the class, and an instance of it.
 * - `models`: a connection's `models`, or an object that holds a project's.
 * - `model`: a class a table is mapped to.
 * - `instance`: a row of one.
 * - `queryInterface`: what a migration is handed.
 */
export type SequelizeRole = "connection" | "models" | "model" | "instance" | "queryInterface"

/** The packages whose exports are read as Sequelize's. */
export const SEQUELIZE_PACKAGES_LIST: readonly string[] = [
  "sequelize",
  "@sequelize/core",
  "sequelize-typescript",
  "@nestjs/sequelize",
]

export const isSequelizeModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...SEQUELIZE_PACKAGES_LIST,
)

const GIVE_AN_INSTANCE = ["build", "create", "findByPk", "findOne"] as const

const MEMBERS: LibraryModel<SequelizeRole>["members"] = {
  connection: {
    ...membersOfRole(null, Object.keys(CONNECTION_CALLS)),
    ...membersOfRole("connection", [...EMITTER_METHODS, "Sequelize", "default"]),
    ...membersOfRole("model", [
      "ModelCtor",
      "ModelDefined",
      "ModelStatic",
      "Repository",
      "define",
      "getRepository",
      "model",
    ]),
    ...membersOfRole("queryInterface", [
      "AbstractQueryInterface",
      "QueryInterface",
      "getQueryInterface",
      "queryInterface",
    ]),
    ...membersOfRole(null, [...RAW_CALLS]),
    Model: "instance",
    models: "models",
  },
  models: {},
  model: {
    ...membersOfRole(null, Object.keys(MODEL_CALLS)),
    ...membersOfRole("model", [
      "schema",
      "scope",
      "unscoped",
      "withInitialScope",
      "withSchema",
      "withScope",
      "withoutScope",
    ]),
    ...membersOfRole("instance", GIVE_AN_INSTANCE),
    sequelize: "connection",
  },
  instance: {
    ...membersOfRole(null, Object.keys(INSTANCE_CALLS)),
    ...membersOfRole("instance", ["decrement", "increment", "reload", "save", "update"]),
    sequelize: "connection",
  },
  queryInterface: {
    ...membersOfRole(null, Object.keys(QUERY_INTERFACE_CALLS)),
    sequelize: "connection",
  },
}

/** Methods of a model's no other library's class is likely to have. */
const DISTINCTIVE: ReadonlySet<string> = new Set([
  "bulkCreate",
  "findAll",
  "findAndCountAll",
  "findByPk",
  "findCreateFind",
  "findOrBuild",
  "findOrCreate",
])

const CONNECTION_NAMES: ReadonlySet<string> = new Set(["connection", "database", "db"])

function roleNamed(name: string): SequelizeRole | null {
  const words = identifierWords(name)
  const last = words.at(-1) ?? ""
  if (namesInstanceOf("sequelize", name) || CONNECTION_NAMES.has(last)) return "connection"
  if (last === "interface" && words.at(-2) === "query") return "queryInterface"
  if (last === "models") return "models"
  if (last === "model" || last === "repository") return "model"
  return isClassName(name) ? "model" : null
}

const isClassName = (name: string): boolean =>
  /^\p{Lu}[\p{L}\p{N}]*\p{Ll}[\p{L}\p{N}]*$/u.test(name)

const DECLARED_BESIDE: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound"])
const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])
// A migration is handed one with no import in sight, and the name is nothing else's.
const ANYWHERE: ReadonlySet<ImportGate> = new Set<ImportGate>([...REACHED, null])

function gatesOf(name: string, method: string | null): ReadonlySet<ImportGate> {
  const role = roleNamed(name)
  if (role === "queryInterface") return ANYWHERE
  if (role !== "model" || (method !== null && DISTINCTIVE.has(method))) return REACHED
  return identifierWords(name).at(-1) === "model" ? REACHED : DECLARED_BESIDE
}

export const SEQUELIZE: LibraryModel<SequelizeRole> = {
  module: (source) => (isSequelizeModule(source) ? "connection" : null),
  members: MEMBERS,
  unlisted: (role, member) => {
    if (role === "models") return "model"
    if (role !== "instance" || associationCallOf(member) === null) return undefined
    return member.startsWith("create") ? "instance" : null
  },
  named: roleNamed,
  gates: gatesOf,
  instances: { model: "instance" },
}
