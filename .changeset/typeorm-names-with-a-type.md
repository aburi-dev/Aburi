---
"@aburi/plugin-registry": minor
"@aburi/effects-drizzle": patch
"@aburi/effects-prisma": patch
---

In a file that reaches TypeORM, `effects-prisma` and `effects-drizzle` leave a receiver named as TypeORM names its own to `effects-typeorm` whatever type is declared for it, but for their own: `this.usersRepository.delete(id)` beside `private usersRepository = new UsersRepository()`, a class the scan cannot find, is no longer reported as Prisma's `db.write`. `namedForTypeorm(imports, segments, origin)` of `@aburi/plugin-registry` takes no call any more, and answers for the name alone.
