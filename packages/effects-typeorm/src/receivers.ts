import { identifierMentions, identifierWords } from "@aburi/plugin-registry/plugin-input"

/**
 * What a receiver is to TypeORM: an `entity` is an instance of a class that extends `BaseEntity`.
 * A query builder is told by what it builds: `select` reads, `write` inserts, updates, deletes or
 * restores, `relation` adds to or loads a relation, and `query` is a builder of any of them.
 */
export type TypeormRole =
  | "repository"
  | "manager"
  | "dataSource"
  | "queryRunner"
  | "entity"
  | QueryBuilderRole

export type QueryBuilderRole = "select" | "write" | "relation" | "query"

const QUERY_BUILDER_ROLES: ReadonlySet<TypeormRole> = new Set<QueryBuilderRole>([
  "select",
  "write",
  "relation",
  "query",
])

export function isQueryBuilderRole(role: TypeormRole): role is QueryBuilderRole {
  return QUERY_BUILDER_ROLES.has(role)
}

/** The classes `typeorm` exports a receiver is declared with. */
const TYPEORM_CLASSES: ReadonlyMap<string, TypeormRole> = new Map<string, TypeormRole>([
  ["Repository", "repository"],
  ["TreeRepository", "repository"],
  ["MongoRepository", "repository"],
  ["EntityManager", "manager"],
  ["MongoEntityManager", "manager"],
  ["SqljsEntityManager", "manager"],
  ["DataSource", "dataSource"],
  ["Connection", "dataSource"],
  ["QueryRunner", "queryRunner"],
  ["BaseEntity", "entity"],
  ["SelectQueryBuilder", "select"],
  ["InsertQueryBuilder", "write"],
  ["UpdateQueryBuilder", "write"],
  ["DeleteQueryBuilder", "write"],
  ["SoftDeleteQueryBuilder", "write"],
  ["RelationQueryBuilder", "relation"],
  ["QueryBuilder", "query"],
])

/** The functions `typeorm` 0.3 exports, which 1.0 removed, and what each gives back. */
const TYPEORM_FUNCTIONS: ReadonlyMap<string, TypeormRole> = new Map<string, TypeormRole>([
  ["getRepository", "repository"],
  ["getTreeRepository", "repository"],
  ["getMongoRepository", "repository"],
  ["getCustomRepository", "repository"],
  ["getManager", "manager"],
  ["getMongoManager", "manager"],
  ["getConnection", "dataSource"],
])

/** The methods that give back a receiver, on a data source, a manager or a query runner. */
const PRODUCING_METHODS: ReadonlyMap<string, TypeormRole> = new Map<string, TypeormRole>([
  ["getRepository", "repository"],
  ["getTreeRepository", "repository"],
  ["getMongoRepository", "repository"],
  ["getCustomRepository", "repository"],
  ["withRepository", "repository"],
  ["createEntityManager", "manager"],
  ["createQueryRunner", "queryRunner"],
])

export const CREATE_QUERY_BUILDER = "createQueryBuilder"

/** The members that hold another receiver: `dataSource.manager`, `queryRunner.manager`, `manager.queryRunner`. */
const MEMBERS: ReadonlyMap<TypeormRole, ReadonlyMap<string, TypeormRole>> = new Map<
  TypeormRole,
  ReadonlyMap<string, TypeormRole>
>([
  [
    "repository",
    new Map<string, TypeormRole>([
      ["manager", "manager"],
      ["queryRunner", "queryRunner"],
    ]),
  ],
  [
    "dataSource",
    new Map<string, TypeormRole>([
      ["manager", "manager"],
      ["mongoManager", "manager"],
    ]),
  ],
  [
    "manager",
    new Map<string, TypeormRole>([
      ["queryRunner", "queryRunner"],
      ["connection", "dataSource"],
      ["dataSource", "dataSource"],
    ]),
  ],
  [
    "queryRunner",
    new Map<string, TypeormRole>([
      ["manager", "manager"],
      ["connection", "dataSource"],
      ["dataSource", "dataSource"],
    ]),
  ],
])

/** The role of what a chain of members read off a receiver holds, `null` past one no role has. */
export function memberRole(role: TypeormRole, members: readonly string[]): TypeormRole | null {
  let held: TypeormRole | null = role
  for (const member of members) {
    held = held === null ? null : (MEMBERS.get(held)?.get(member) ?? null)
  }
  return held
}

/** `repository.extend({ … })` gives back the repository it extends, with the methods it adds. */
const EXTEND = "extend"

/** The calls of a builder's chain that say it writes rather than reads. */
const WRITING_BUILDERS: ReadonlySet<string> = new Set([
  "insert",
  "update",
  "delete",
  "softDelete",
  "restore",
])

const RELATION_BUILDER = "relation"

/**
 * The role of a name `typeorm` exports, past the import's own name: `["Repository"]` after a named
 * import, `["default", "Repository"]` through CommonJS's module object.
 */
export function exportedRole(path: readonly string[]): TypeormRole | null {
  const [name, ...rest] = path[0] === "default" && path.length > 1 ? path.slice(1) : path
  if (name === undefined || rest.length > 0) return null
  return TYPEORM_CLASSES.get(name) ?? TYPEORM_FUNCTIONS.get(name) ?? null
}

/** The calls written after a `createQueryBuilder` up to the one read: what they build. */
export function builderRoleOf(chain: readonly string[]): QueryBuilderRole {
  if (chain.some((segment) => WRITING_BUILDERS.has(segment))) return "write"
  return chain.includes(RELATION_BUILDER) ? "relation" : "select"
}

/**
 * What the call a receiver is the result of gives back, read off its target: a builder's chain, or
 * a method that gives back a receiver, `extend` passing on what it extends. `null` for a call of a
 * plain name, which only its import can place.
 */
export function producedRole(segments: readonly string[]): TypeormRole | null {
  const builder = segments.lastIndexOf(CREATE_QUERY_BUILDER)
  if (builder > 0) return builderRoleOf(segments.slice(builder + 1))
  let end = segments.length
  while (end > 2 && segments[end - 1] === EXTEND) end--
  const method = end > 1 ? segments[end - 1] : undefined
  return method === undefined ? null : (PRODUCING_METHODS.get(method) ?? null)
}

/**
 * The role the names TypeORM's and NestJS's documentation give each receiver say: `usersRepository`
 * and `repo`, `manager`, `entityManager` and `em`, `dataSource` and `AppDataSource`, `queryRunner`,
 * `queryBuilder` and `qb`. `tx` and `trx` are Prisma's and Drizzle's names for their own.
 */
export function namedRole(segment: string): TypeormRole | null {
  if (segment === "em") return "manager"
  if (segment === "qb") return "query"
  const words = identifierWords(segment)
  const last = words.at(-1)
  const before = words.at(-2)
  if (last === "repository" || last === "repo") return "repository"
  if (last === "manager" && (before === undefined || before === "entity" || before === "mongo")) {
    return "manager"
  }
  if (last === "source" && before === "data") return "dataSource"
  if (last === "runner" && before === "query") return "queryRunner"
  if (last === "builder" && before === "query") return "query"
  return null
}

/** Prisma's client words: a name in front of one is a Prisma model's, `prisma.manager.update(…)`. */
const PRISMA_CLIENT_WORDS: ReadonlySet<string> = new Set([
  "prisma",
  "db",
  "database",
  "orm",
  "tx",
  "trx",
])

export function namesPrismaClient(segment: string): boolean {
  return identifierMentions(segment, PRISMA_CLIENT_WORDS)
}
