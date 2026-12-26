import { exportedNamesOf } from "@aburi/plugin-registry/plugin-input"

/**
 * What a receiver is to TypeORM: an `entity` is an instance of a class that extends `BaseEntity`.
 * A query builder is told by what it builds: `select` reads, `write` inserts, updates, deletes or
 * restores, `relation` adds to or loads a relation, and `query` is a builder of any of them.
 */
export type TypeormRole =
  "repository" | "manager" | "dataSource" | "queryRunner" | "entity" | QueryBuilderRole

const QUERY_BUILDER_ROLES_LIST = ["select", "write", "relation", "query"] as const

export type QueryBuilderRole = (typeof QUERY_BUILDER_ROLES_LIST)[number]

const QUERY_BUILDER_ROLES: ReadonlySet<TypeormRole> = new Set(QUERY_BUILDER_ROLES_LIST)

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

/**
 * The methods that give back what they are called on: a repository's `extend({ … })`, with the
 * methods it adds, and a data source's `setOptions` and, promised, `initialize`.
 */
const GIVES_ITSELF: ReadonlySet<string> = new Set(["extend", "initialize", "setOptions"])

/** The calls of a builder's chain that say it writes rather than reads. */
const WRITING_BUILDERS: ReadonlySet<string> = new Set([
  "insert",
  "update",
  "delete",
  "softDelete",
  "restore",
])

const RELATION_BUILDER = "relation"

/** The calls a builder gives itself, or the builder it turns into, back from. */
const BUILDER_CHAIN_METHODS: ReadonlySet<string> = new Set([
  ...WRITING_BUILDERS,
  RELATION_BUILDER,
  "of",
  "select",
  "addSelect",
  "from",
  "addFrom",
  "into",
  "values",
  "set",
  "where",
  "andWhere",
  "orWhere",
  "whereExists",
  "andWhereExists",
  "orWhereExists",
  "whereInIds",
  "andWhereInIds",
  "orWhereInIds",
  "whereEntity",
  "andWhereEntity",
  "orWhereEntity",
  "having",
  "andHaving",
  "orHaving",
  "groupBy",
  "addGroupBy",
  "orderBy",
  "addOrderBy",
  "limit",
  "offset",
  "take",
  "skip",
  "innerJoin",
  "leftJoin",
  "innerJoinAndSelect",
  "leftJoinAndSelect",
  "innerJoinAndMapOne",
  "innerJoinAndMapMany",
  "leftJoinAndMapOne",
  "leftJoinAndMapMany",
  "loadRelationIdAndMap",
  "loadRelationCountAndMap",
  "loadAllRelationIds",
  "setParameter",
  "setParameters",
  "setLock",
  "setOnLocked",
  "setFindOptions",
  "setQueryRunner",
  "withDeleted",
  "cache",
  "distinct",
  "distinctOn",
  "useIndex",
  "maxExecutionTime",
  "comment",
  "returning",
  "output",
  "orIgnore",
  "orUpdate",
  "updateEntity",
  "callListeners",
  "useTransaction",
  "addCommonTableExpression",
  "printSql",
])

/** Whether every call of a chain is one a builder gives a builder back from. */
export function isBuilderChain(chain: readonly string[]): boolean {
  return chain.every((segment) => BUILDER_CHAIN_METHODS.has(segment))
}

/**
 * The role of a name `typeorm` exports, past the import's own name: `["Repository"]` after a named
 * import, `["default", "Repository"]` through CommonJS's module object.
 */
export function exportedRole(path: readonly string[]): TypeormRole | null {
  const [name, ...rest] = exportedNamesOf(path)
  if (name === undefined || rest.length > 0) return null
  return TYPEORM_CLASSES.get(name) ?? TYPEORM_FUNCTIONS.get(name) ?? null
}

/** The calls written after a `createQueryBuilder` up to the one read: what they build. */
export function builderRoleOf(chain: readonly string[]): QueryBuilderRole {
  if (chain.some((segment) => WRITING_BUILDERS.has(segment))) return "write"
  return chain.includes(RELATION_BUILDER) ? "relation" : "select"
}

/**
 * What the calls written on a builder its name places build: a write or a relation where one of
 * them says so, and otherwise any query, since the builder may already be one.
 */
export function continuedBuilderRole(chain: readonly string[]): QueryBuilderRole {
  const built = builderRoleOf(chain)
  return built === "select" ? "query" : built
}

/**
 * What a chain of calls that starts at a name `typeorm` exports gives back, past the import's own
 * name: `createQueryBuilder`'s builder, the exported function's or class's own role, or what the
 * calls written on what it gives back produce (`getConnection().createQueryRunner()`).
 */
export function exportedChainRole(path: readonly string[]): TypeormRole | null {
  const [name, ...chain] = exportedNamesOf(path)
  if (name === undefined) return null
  if (name === CREATE_QUERY_BUILDER) return builderRoleOf(chain)
  const exported = exportedRole([name])
  const calls = pastItself(chain, 0)
  if (exported === null || calls.length === 0) return exported
  return producedRole([name, ...calls])
}

/**
 * What the call a receiver is the result of gives back, read off its target: a builder's chain, or
 * a method that gives back a receiver, seen past those that give back their own. `null` for a call of a
 * plain name, which only its import can place.
 */
export function producedRole(segments: readonly string[]): TypeormRole | null {
  const builder = segments.lastIndexOf(CREATE_QUERY_BUILDER)
  if (builder > 0) return builderRoleOf(segments.slice(builder + 1))
  const calls = pastItself(segments, 2)
  const method = calls.length > 1 ? calls.at(-1) : undefined
  return method === undefined ? null : (PRODUCING_METHODS.get(method) ?? null)
}

// The segments before the calls that end them and give back their own receiver, `kept` of them at least.
function pastItself(segments: readonly string[], kept: number): readonly string[] {
  let end = segments.length
  while (end > kept && GIVES_ITSELF.has(segments[end - 1] ?? "")) end--
  return segments.slice(0, end)
}
