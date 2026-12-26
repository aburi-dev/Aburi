import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { typeormEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("typeorm-effects")

async function effectsAndCalls(ids: readonly string[]): Promise<Record<string, object>> {
  const ir = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [typeormEffectsPlugin],
  })
  return Object.fromEntries(
    ids.map((id) => {
      const symbol = symbolById(ir, id)
      return [
        symbol.name,
        {
          effects: symbol.effects.map((effect) => `${effect.id} ${effect.target}`),
          calls: symbol.calls.map((call) => call.target),
        },
      ]
    }),
  )
}

const USER_ENTITY = [
  'import { BaseEntity, Column, Entity, PrimaryGeneratedColumn } from "typeorm"',
  "",
  "@Entity()",
  "export class User extends BaseEntity {",
  "  @PrimaryGeneratedColumn() id: number",
  "  @Column() name: string",
  "}",
]

describe("scan — TypeORM", () => {
  it("records what a NestJS service does through an injected repository and its data source", async () => {
    await workspace.writeSources({
      "src/user.entity.ts": USER_ENTITY,
      "src/users.service.ts": [
        'import { Injectable } from "@nestjs/common"',
        'import { InjectRepository } from "@nestjs/typeorm"',
        'import { DataSource, Repository } from "typeorm"',
        'import { User } from "./user.entity"',
        "",
        "@Injectable()",
        "export class UsersService {",
        "  constructor(",
        "    @InjectRepository(User) private readonly users: Repository<User>,",
        "    private readonly dataSource: DataSource,",
        "  ) {}",
        "",
        "  list(names: string[]) {",
        "    const known = names.find((name) => name.length > 0)",
        "    return this.users.findBy({ name: known })",
        "  }",
        "",
        "  rename(id: number, name: string) {",
        "    return this.dataSource.transaction(async (manager) => {",
        "      await manager.update(User, id, { name })",
        "      await manager.getRepository(User).findOneByOrFail({ id })",
        "    })",
        "  }",
        "",
        "  search(term: string) {",
        '    const query = this.users.createQueryBuilder("user").where("user.name like :term", { term })',
        "    return query.getMany()",
        "  }",
        "",
        "  async importAll(rows: User[]) {",
        "    const runner = this.dataSource.createQueryRunner()",
        "    await runner.startTransaction()",
        "    await runner.manager.save(rows)",
        "    await runner.commitTransaction()",
        "  }",
        "",
        "  purge() {",
        '    return this.users.createQueryBuilder().delete().where("name is null").execute()',
        "  }",
        "}",
      ],
    })
    expect(
      await effectsAndCalls(
        ["list", "rename", "search", "importAll", "purge"].map(
          (method) => `ts:src/users.service.ts#UsersService.${method}`,
        ),
      ),
    ).toEqual({
      "UsersService.list": {
        effects: ["db.read this.users.findBy"],
        calls: ["names.find"],
      },
      "UsersService.rename": {
        effects: [
          "db.transaction this.dataSource.transaction",
          "db.write manager.update",
          "db.read manager.getRepository.findOneByOrFail",
        ],
        calls: ["manager.getRepository"],
      },
      "UsersService.search": {
        effects: ["db.read query.getMany"],
        calls: ["this.users.createQueryBuilder.where", "this.users.createQueryBuilder"],
      },
      "UsersService.importAll": {
        effects: ["db.transaction runner.startTransaction", "db.write runner.manager.save"],
        calls: ["this.dataSource.createQueryRunner", "runner.commitTransaction"],
      },
      "UsersService.purge": {
        effects: ["db.write this.users.createQueryBuilder.delete.where.execute"],
        calls: [
          "this.users.createQueryBuilder.delete.where",
          "this.users.createQueryBuilder.delete",
          "this.users.createQueryBuilder",
        ],
      },
    })
  })

  it("records a repository class's inherited methods, inside it and from the service it is injected into", async () => {
    await workspace.writeSources({
      "src/user.entity.ts": USER_ENTITY,
      "src/users.repository.ts": [
        'import { Injectable } from "@nestjs/common"',
        'import { DataSource, Repository } from "typeorm"',
        'import { User } from "./user.entity"',
        "",
        "@Injectable()",
        "export class UsersRepository extends Repository<User> {",
        "  constructor(dataSource: DataSource) {",
        "    super(User, dataSource.createEntityManager())",
        "  }",
        "",
        "  named(name: string) {",
        "    return this.findOneBy({ name })",
        "  }",
        "}",
      ],
      "src/accounts.service.ts": [
        'import { UsersRepository } from "./users.repository"',
        "",
        "export class AccountsService {",
        "  constructor(private readonly people: UsersRepository) {}",
        "",
        "  close(id: number) {",
        "    return this.people.softDelete(id)",
        "  }",
        "",
        "  find(name: string) {",
        "    return this.people.named(name)",
        "  }",
        "}",
      ],
    })
    expect(
      await effectsAndCalls([
        "ts:src/users.repository.ts#UsersRepository.named",
        "ts:src/accounts.service.ts#AccountsService.close",
        "ts:src/accounts.service.ts#AccountsService.find",
      ]),
    ).toEqual({
      "UsersRepository.named": { effects: ["db.read this.findOneBy"], calls: [] },
      "AccountsService.close": { effects: ["db.write this.people.softDelete"], calls: [] },
      "AccountsService.find": {
        effects: ["db.read this.findOneBy"],
        calls: ["this.people.named"],
      },
    })
  })

  it("records an Active Record entity's save, a migration's schema change, and a data source another module makes", async () => {
    await workspace.writeSources({
      "src/user.entity.ts": USER_ENTITY,
      "src/data-source.ts": [
        'import { DataSource } from "typeorm"',
        "",
        'export const AppDataSource = new DataSource({ type: "postgres" })',
      ],
      "src/signup.ts": [
        'import { AppDataSource } from "./data-source"',
        'import { User } from "./user.entity"',
        "",
        "export async function signUp(name: string) {",
        "  const user = new User()",
        "  user.name = name",
        "  await user.save()",
        "  return AppDataSource.manager.count(User)",
        "}",
      ],
      "src/migrations/1700000000000-AddNickname.ts": [
        'import { type MigrationInterface, type QueryRunner, TableColumn } from "typeorm"',
        "",
        "export class AddNickname1700000000000 implements MigrationInterface {",
        "  async up(queryRunner: QueryRunner) {",
        '    await queryRunner.addColumn("user", new TableColumn({ name: "nickname", type: "text" }))',
        "  }",
        "",
        "  async down(queryRunner: QueryRunner) {",
        '    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN "nickname"`)',
        "  }",
        "}",
      ],
    })
    expect(
      await effectsAndCalls([
        "ts:src/signup.ts#signUp",
        "ts:src/migrations/1700000000000-AddNickname.ts#AddNickname1700000000000.up",
        "ts:src/migrations/1700000000000-AddNickname.ts#AddNickname1700000000000.down",
      ]),
    ).toEqual({
      signUp: {
        effects: ["db.write user.save", "db.read AppDataSource.manager.count"],
        calls: ["User"],
      },
      "AddNickname1700000000000.up": {
        effects: ["db.migration queryRunner.addColumn"],
        calls: ["TableColumn"],
      },
      "AddNickname1700000000000.down": {
        effects: ["db.migration queryRunner.query"],
        calls: [],
      },
    })
  })

  it("records a builder 0.2's exported functions start, and one a const holds and a chain continues", async () => {
    await workspace.writeSources({
      "src/user.entity.ts": USER_ENTITY,
      "src/legacy.ts": [
        'import { getConnection, getManager, getRepository } from "typeorm"',
        'import { User } from "./user.entity"',
        "",
        "export async function purge(id: number) {",
        "  await getConnection().createQueryBuilder().delete().from(User).where({ id }).execute()",
        '  const found = await getRepository(User).createQueryBuilder("u").where({ id }).getOne()',
        '  await getManager().createQueryBuilder().update(User).set({ name: "" }).execute()',
        "  await getConnection().createQueryRunner().startTransaction()",
        "  return found",
        "}",
        "",
        "export async function rename(id: number, name: string) {",
        '  const qb = getRepository(User).createQueryBuilder("u")',
        "  await qb.update().set({ name }).where({ id }).execute()",
        '  return qb.orderBy("u.id").getMany()',
        "}",
      ],
    })
    expect(await effectsAndCalls(["ts:src/legacy.ts#purge", "ts:src/legacy.ts#rename"])).toEqual({
      purge: {
        effects: [
          "db.write getConnection.createQueryBuilder.delete.from.where.execute",
          "db.read getRepository.createQueryBuilder.where.getOne",
          "db.write getManager.createQueryBuilder.update.set.execute",
          "db.transaction getConnection.createQueryRunner.startTransaction",
        ],
        calls: [
          "getConnection.createQueryBuilder.delete.from.where",
          "getConnection.createQueryBuilder.delete.from",
          "getConnection.createQueryBuilder.delete",
          "getConnection.createQueryBuilder",
          "getConnection",
          "getRepository.createQueryBuilder.where",
          "getRepository.createQueryBuilder",
          "getRepository",
          "getManager.createQueryBuilder.update.set",
          "getManager.createQueryBuilder.update",
          "getManager.createQueryBuilder",
          "getManager",
          "getConnection.createQueryRunner",
          "getConnection",
        ],
      },
      rename: {
        effects: ["db.write qb.update.set.where.execute", "db.read qb.orderBy.getMany"],
        calls: [
          "getRepository.createQueryBuilder",
          "getRepository",
          "qb.update.set.where",
          "qb.update.set",
          "qb.update",
          "qb.orderBy",
        ],
      },
    })
  })

  it("records what a data source does where its module sets it up before it exports it", async () => {
    await workspace.writeSources({
      "src/db.ts": [
        'import { DataSource } from "typeorm"',
        "const ds = new DataSource({})",
        "export const store = ds.setOptions({ logging: true })",
      ],
      "src/a.ts": [
        'import { store } from "./db"',
        "export async function run() {",
        "  await store.transaction(async () => {})",
        '  await store.query("DELETE FROM a")',
        "}",
      ],
    })
    expect(await effectsAndCalls(["ts:src/a.ts#run"])).toEqual({
      run: { effects: ["db.transaction store.transaction", "db.write store.query"], calls: [] },
    })
  })
})
