# @aburi/effects-typeorm

TypeORM effect plugin for `@aburi/core`. Classifies what a TypeORM 0.2, 0.3 or
1.0 call sends to the database into the core `db.read`, `db.write`,
`db.transaction` and `db.migration` effects, so a NestJS service that reads
through an injected repository shows it, and its controllers get the effect by
propagation.

## Receivers

A receiver is placed by what the source says it is, read in this order. Its
declared type and what an imported name holds decide alone; the call it is the
result of places it where that call is TypeORM's or its method's name says what
it gives back, and its name only where nothing before it does, so `qb` beside
`const qb = this.listQueryBuilder.build(…)` is read as a builder.

| Placed by | Example |
|---|---|
| a type `typeorm` exports | `this.users.find()` beside `@InjectRepository(User) private users: Repository<User>`; `EntityManager`, `DataSource`, `QueryRunner`, `SelectQueryBuilder`, … |
| a class of your own that extends one | `this.findOneBy(…)` in `class UsersRepository extends Repository<User>`, and `this.people.softDelete(id)` beside `people: UsersRepository`; `user.save()` beside `class User extends BaseEntity` |
| the call it is the result of | `this.dataSource.getRepository(User).find()`, `const runner = this.dataSource.createQueryRunner()`, a `createQueryBuilder(…)` chain, `extend(…)` on what `getRepository(User)` gives back, and 0.2's and 0.3's `getRepository(User)`, `getManager()`, `getConnection()` and the chains written on them (`getConnection().createQueryBuilder().delete()…`) |
| what an imported name holds | `AppDataSource.transaction(…)` beside `export const AppDataSource = new DataSource(…)` in another module |
| its name, where the file reaches TypeORM | `usersRepository`, `userRepo`, `manager`, `entityManager`, `mongoManager`, `em`, `dataSource`, `AppDataSource`, `queryRunner`, `queryBuilder`, `qb`, and a builder so named continued by its own calls (`qb.update().set(…).execute()`) |

A member that holds another receiver carries its role on:
`this.dataSource.manager`, `queryRunner.manager`, `repository.manager`.

A receiver its type places as anything else is left alone, whatever it is
called: `this.userRepository.delete(key)` beside `userRepository: Map<…>` is not
a repository. A builder a method of your own gives back and that the call reads
straight off it, `this.listQueryBuilder.build(…).getMany()`, is not placed. A name behind a Prisma client (`prisma.manager.update(…)`) is a
Prisma model's, and `tx` and `trx`, Prisma's and Drizzle's names for their
transactions, place nothing.

## Methods

| Receiver | Method | Effect |
|---|---|---|
| repository | `find`, `findBy`, `findOne`, `findOneBy` and their `OrFail` forms, `findAndCount`, `findAndCountBy`, `findByIds`, `count`, `countBy`, `exist`, `exists`, `existsBy`, `sum`, `average`, `minimum`, `maximum`, `preload`; a tree's `findTrees`, `findRoots`, `findDescendants`, `findAncestors`, their `Tree` forms, `countDescendants`, `countAncestors` | `db.read` |
| repository | `save`, `insert`, `update`, `updateAll`, `upsert`, `delete`, `deleteAll`, `remove`, `softDelete`, `softRemove`, `restore`, `recover`, `increment`, `decrement`, `clear` | `db.write` |
| manager | the same, the entity first (`manager.find(User, options)`) | as above |
| manager, data source | `transaction` | `db.transaction` |
| data source | `runMigrations`, `undoLastMigration`, `synchronize`, `dropDatabase`; `showMigrations` | `db.migration`; `db.read` |
| query runner | `startTransaction` | `db.transaction` |
| query runner | `createTable`, `addColumn`, `dropIndex` and the rest of the schema a migration changes | `db.migration` |
| query runner | `hasTable`, `getTable` and the rest of the catalog; `clearTable` | `db.read`; `db.write` |
| entity | `save`, `remove`, `softRemove`, `recover`; `reload` | `db.write`; `db.read` |
| query builder | a select's `getMany`, `getOne`, `getRawMany`, `getRawOne`, `getManyAndCount`, `getRawAndEntities`, `getCount`, `getExists`, `stream`, `execute` | `db.read` |
| query builder | `execute` after `insert()`, `update()`, `delete()`, `softDelete()` or `restore()` | `db.write` |
| query builder | a relation's `add`, `remove`, `set`, `addAndRemove`; `loadOne`, `loadMany` | `db.write`; `db.read` |

Each is `high`, and `medium` with more arguments than the method takes in any of
the three versions. `derivedBy` is `effects-plugin:typeorm:read`, `:write`,
`:tx` or `:migration`.

```ts
const query = this.users.createQueryBuilder("user").where("user.active")
return query.getMany()
// db.read `query.getMany`, effects-plugin:typeorm:read
```

A builder is told by the calls written after `createQueryBuilder`, in the same
expression or in the `const` that holds it, by the builder's own calls written
after a name that places it (`qb.update().set(…).where(…).execute()` writes), or
by its declared class. Its `where`, `leftJoin` and the rest build the query and
are left in `calls[]`.

Declined, so `aburi explain` lists them under `## Declined effects`:

- `query(sql)` and the `sql` tag, on a repository, a manager, a data source, a
  query runner or an entity (`effects-plugin:typeorm:raw-query`), handed SQL the
  call does not spell or whose text does not settle what it does. SQL the call
  spells, in place or through a `const` of the file, is classified by its first keyword, with its keywords in `clauses`:
  `this.users.query("DELETE FROM users WHERE id = $1", [id])` is a `db.write` that
  names `delete` and `where`.
- `execute()` on a builder placed by its name alone, with no write or relation
  among the calls written after the name, or declared as the `QueryBuilder`
  every builder extends (`effects-plugin:typeorm:query-builder`): it runs
  whatever was built.

`create`, `merge`, `hasId`, `getId` and `createQueryBuilder` itself send
nothing and are left in `calls[]`, and so are `commitTransaction` and
`rollbackTransaction`, which end the transaction `startTransaction` opened.

## Beside Prisma and Drizzle

`this.usersRepository.update(id, dto)` has a Prisma delegate's shape and
`manager.delete(User, id)` a Drizzle client's. `@aburi/effects-prisma` and
`@aburi/effects-drizzle` step aside for a receiver a TypeORM type declares and,
in a file that reaches TypeORM, for one that is named as above, whatever other
type is declared for it; they keep one their own type declares, whatever it is
called. This
plugin places no receiver by `prisma`, `db`, `tx` or any other name of theirs,
and the three read the names from one list in `@aburi/plugin-registry`, so
which plugin claims a call does not depend on the order `effects` lists them
in.

## Known limitations

- **The entity is not in the effect.** `Effect.target` is the callee
  (`this.users.find`), as for every plugin. The `User` of `Repository<User>` and
  of `manager.find(User)` reaches the plugin nowhere: a type's arguments are set
  aside and a name passed as an argument is no literal.
- **Static Active Record calls are not read.** `User.find()` beside
  `class User extends BaseEntity` is a call through the class itself, which no
  declared type places; `user.save()` on an instance is read.
- **A builder held in a `let`, or continued past the `const` that holds it,** is
  placed only by its name: `let query = repo.createQueryBuilder("u")` followed
  by `query.getMany()` is read as `query` reads, which is no TypeORM name, and
  `const query = …` followed by `query.where(…).getMany()` the same way. A name
  TypeORM gives a builder (`qb`, `queryBuilder`) is read through the builder's
  own calls written after it.
- **A receiver declared with a class of your own that the scan cannot read** is
  decided by that type alone, which places nothing, so the call is left in
  `calls[]`, whatever the receiver is called.
- **A repository `extend` makes in a module that imports nothing from TypeORM**
  (`export const UserRepository = dataSource.getRepository(User).extend(…)`
  beside `import { dataSource } from "./data-source"`) is not read where it is
  imported. The import of a name decides what the name is, and the module
  declaring it neither imports TypeORM nor holds a TypeORM value its own import
  names. An `import type { Repository } from "typeorm"` there is enough.
- **MongoDB's own methods** — `insertOne`, `updateMany`, `aggregate`,
  `bulkWrite` and the rest of `MongoRepository` and `MongoEntityManager` — are
  not read; the methods they share with a repository are.

## Install

```bash
pnpm add -D @aburi/effects-typeorm
```

## Usage

```ts
import { typeormEffectsPlugin } from "@aburi/effects-typeorm"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-typeorm"] }
```

`aburi init` lists it for a workspace that depends on `typeorm` or
`@nestjs/typeorm`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
