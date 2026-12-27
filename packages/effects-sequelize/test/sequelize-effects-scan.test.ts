import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { sequelizeEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("sequelize-effects")

/** What `id` does: each effect's id, table, confidence and clauses, and what was declined. */
async function read(files: Record<string, readonly string[]>, id = "ts:src/a.ts#run") {
  const { effects, declined } = await readEffects(
    workspace,
    { languages: [langTypescriptPlugin], effects: [sequelizeEffectsPlugin] },
    Object.fromEntries(Object.entries(files).map(([name, lines]) => [`src/${name}`, lines])),
    id,
  )
  return { effects: effects.map(effectLine), declined }
}

const DB = {
  "db.ts": [
    'import { Sequelize } from "sequelize"',
    "export const sequelize = new Sequelize(process.env.DATABASE_URL)",
  ],
}

const USER = {
  "user.ts": [
    'import { Model, type HasManyGetAssociationsMixin } from "sequelize"',
    'import { sequelize } from "./db"',
    "export class User extends Model {",
    "  declare getOrders: HasManyGetAssociationsMixin<Order>",
    "  static byTeam(team: string) { return this.findAll({ where: { team } }) }",
    "  async rename(name: string) { await this.update({ name }) }",
    "  async latest() { return this.getOrders({ limit: 1 }) }",
    "}",
    'User.init({}, { sequelize, tableName: "users" })',
  ],
}

const running = (header: readonly string[], ...body: string[]) => ({
  "a.ts": [...header, "export async function run(id: string, input: Input) {", ...body, "}"],
})

const IMPORTS = ['import { User } from "./user"', 'import { sequelize } from "./db"']

describe("scan — a model's calls", () => {
  it.each<[string, string, string]>([
    [
      "a read, by what it asks for",
      'await User.findAll({ where: { team: id }, attributes: ["id"], limit: 3 })',
      "db.read User.findAll read high attributes limit where.team",
    ],
    [
      "a read by its key, and how it is asked",
      "await User.findByPk(id, { paranoid: false })",
      "db.read User.findByPk read high paranoid",
    ],
    [
      "each table a read includes",
      "await User.findOne({ include: [{ model: Order, where: { open: true } }, Team] })",
      "db.read User.findOne read high include.* include.model include.where.open",
    ],
    [
      "an aggregate, by its column",
      'await User.max("age", { where: { team: id } })',
      "db.read User.max read high field.age where.team",
    ],
    [
      "options the source does not spell",
      "await User.count(input)",
      "db.read User.count read high options.*",
    ],
    [
      "a row, by what it writes",
      "await User.create({ name: id })",
      "db.write User.create write high values.name",
    ],
    [
      "an update, by what it sets and what it matches",
      "await User.update({ name: id }, { where: { id } })",
      "db.write User.update write high values.name where.id",
    ],
    [
      "a delete",
      "await User.destroy({ where: { id } })",
      "db.write User.destroy write high where.id",
    ],
    [
      "a row made where there is none",
      "await User.findOrCreate({ where: { id }, defaults: { name: id } })",
      "db.write User.findOrCreate write high defaults.name where.id",
    ],
    [
      "a table made to match its model",
      "await User.sync({ alter: true })",
      "db.migration User.sync migration high alter",
    ],
  ])("reads %s", async (_label, statement, effect) => {
    expect(await read({ ...DB, ...USER, ...running(IMPORTS, statement) })).toEqual({
      effects: [effect],
      declined: [],
    })
  })

  it("reads the calls a model makes on itself and on its instances", async () => {
    const files = { ...DB, ...USER }
    expect((await read(files, "ts:src/user.ts#User::byTeam")).effects).toEqual([
      "db.read this.findAll read high where.team",
    ])
    expect((await read(files, "ts:src/user.ts#User.rename")).effects).toEqual([
      "db.write this.update write high values.name",
    ])
    expect((await read(files, "ts:src/user.ts#User.latest")).effects).toEqual([
      "db.read this.getOrders read high limit",
    ])
  })

  it("reads what a static method hands on to the class it overrides", async () => {
    const files = {
      "user.ts": [
        'import { Model } from "sequelize"',
        "export class User extends Model {",
        "  static async findAll(options) {",
        "    return super.findAll({ ...options, where: { active: true } })",
        "  }",
        "  async destroy(options) { return super.destroy(options) }",
        "}",
      ],
    }
    expect((await read(files, "ts:src/user.ts#User::findAll")).effects).toEqual([
      "db.read super.findAll read high options.* where.active",
    ])
    expect((await read(files, "ts:src/user.ts#User.destroy")).effects).toEqual([
      "db.write super.destroy write high options.*",
    ])
  })

  it.each<[string, readonly string[]]>([
    ["behind an import", ['import { User } from "./user"']],
    [
      "in the file",
      [
        'import { Model } from "sequelize"',
        "class User extends Model { async destroy(options) { return super.destroy(options) } }",
      ],
    ],
  ])("reads a bulk call whose name an instance's method has too, %s", async (_label, header) => {
    const files = {
      "user.ts": [
        'import { Model } from "sequelize"',
        "export class User extends Model {",
        "  async destroy(options) { return super.destroy(options) }",
        "}",
      ],
      ...running(header, "await User.destroy({ where: { id } })"),
    }
    expect((await read(files)).effects).toEqual(["db.write User.destroy write high where.id"])
  })

  it.each<[string, Record<string, readonly string[]>, ...string[]]>([
    [
      "`define` gives, in another module",
      {
        ...DB,
        "order.ts": [
          'import { sequelize } from "./db"',
          'export const Order = sequelize.define("Order", {})',
        ],
        ...running(
          ['import { Order } from "./order"'],
          "await Order.findAll()",
          "const order = new Order({ id })",
          "await order.save()",
        ),
      },
      "db.read Order.findAll read high",
      "db.write order.save write high",
    ],
    [
      "`define` gives, in the file",
      running(
        [
          'import { Sequelize } from "sequelize"',
          "const Order = new Sequelize(url).define('Order', {})",
        ],
        "await Order.findAll()",
        "const order = new Order({ id })",
        "await order.save()",
      ),
      "db.read Order.findAll read high",
      "db.write order.save write high",
    ],
    [
      "a connection holds",
      { ...DB, ...running(IMPORTS.slice(1), "await sequelize.models.User.findOne()") },
      "db.read sequelize.models.User.findOne read high",
    ],
    [
      "sequelize-typescript's class is",
      {
        "cat.ts": [
          'import { Model, Table } from "sequelize-typescript"',
          "@Table",
          "export class Cat extends Model<Cat> {}",
        ],
        ...running(
          ['import { Cat } from "./cat"'],
          "await Cat.findAll()",
          "const cat = new Cat()",
          'await cat.$get("toys", { limit: 1 })',
          'await cat.$set("toys", [])',
        ),
      },
      "db.read Cat.findAll read high",
      "db.read cat.$get read high limit",
      "db.write cat.$set write high",
    ],
    [
      "a type of a module inside the package declares",
      running(
        ['import type { ModelStatic } from "sequelize/types"', "const cats: ModelStatic = make()"],
        "await cats.count()",
      ),
      "db.read cats.count read high",
    ],
    [
      "a type declares",
      running(
        [
          'import type { ModelStatic } from "sequelize"',
          'import type { User } from "./user"',
          "const users: ModelStatic<User> = make()",
        ],
        "await users.count()",
      ),
      "db.read users.count read high",
    ],
    [
      "a scope narrows",
      { ...DB, ...USER, ...running(IMPORTS, 'await User.scope("active").findAll()') },
      "db.read User.scope.findAll read medium",
    ],
  ])("reads a model %s", async (_label, files, ...effects) => {
    expect((await read(files)).effects).toEqual(effects)
  })
})

describe("scan — an instance's calls", () => {
  it.each<[string, readonly string[], readonly string[]]>([
    [
      "one a model gives",
      ["const found = await User.findByPk(id)", "await found.update({ name: id })"],
      ["db.read User.findByPk read high", "db.write found.update write medium values.name"],
    ],
    [
      "one `new` makes",
      ["const made = new User({ id })", 'await made.increment("visits")', "await made.reload()"],
      ["db.write made.increment write high field.visits", "db.read made.reload read high"],
    ],
    [
      "its associations",
      [
        "const made = new User({ id })",
        "await made.getOrders({ where: { id } })",
        "await made.countOrders()",
        "await made.createOrder({ item: id })",
        "await made.setTeam(id)",
      ],
      [
        "db.read made.getOrders read high where.id",
        "db.read made.countOrders read high",
        "db.write made.createOrder write high values.item",
        "db.write made.setTeam write high",
      ],
    ],
    [
      "one named after its model",
      ["await input.user.destroy()", "await input.currentUser.save()"],
      ["db.write input.user.destroy write medium", "db.write input.currentUser.save write medium"],
    ],
  ])("reads %s", async (_label, body, effects) => {
    expect((await read({ ...DB, ...USER, ...running(IMPORTS, ...body) })).effects).toEqual(effects)
  })

  it.each<[string, string, readonly string[]]>([
    [
      "what the model gives",
      "const found = await User.findByPk(id)\nawait found.createToken()\nawait found.createOrder({ id })",
      ["db.read User.findByPk read high", "db.write found.createOrder write medium values.id"],
    ],
    [
      "one named after it",
      "await input.user.createToken()\nawait input.user.setTeam(id)",
      ["db.write input.user.setTeam write medium"],
    ],
  ])("leaves the class's own methods to it, on %s", async (_label, body, effects) => {
    const files = {
      "user.ts": [
        'import { Model } from "sequelize"',
        "export class User extends Model { async createToken() { return sign(this) } }",
      ],
      ...running(IMPORTS.slice(0, 1), body),
    }
    expect((await read(files)).effects).toEqual(effects)
  })

  it.each([
    ["what it holds", "new User().get('name')"],
    ["a value of a column", "new User().setDataValue('name', id)"],
    [
      "a method nothing waits for",
      "const found = await User.build({})\nreturn found.getFullName()",
    ],
  ])("reads nothing of %s", async (_label, statement) => {
    expect(await read({ ...DB, ...USER, ...running(IMPORTS, statement) })).toEqual({
      effects: [],
      declined: [],
    })
  })
})

describe("scan — a connection's calls", () => {
  it.each<[string, string, readonly string[]]>([
    [
      "a transaction, and what it holds",
      "await sequelize.transaction(async (t) => { await User.create({ id }, { transaction: t }) })",
      [
        "db.transaction sequelize.transaction tx high",
        "db.write User.create write high transaction values.id",
      ],
    ],
    [
      "a statement, by its text",
      'await sequelize.query("delete from users where id = ?", { replacements: [id] })',
      ["db.write sequelize.query write high delete where"],
    ],
    [
      "every table made to match its model",
      "await sequelize.sync({ force: true })",
      ["db.migration sequelize.sync migration high force"],
    ],
    [
      "a transaction its caller ends",
      "const t = await sequelize.startUnmanagedTransaction()\nawait t.commit()",
      ["db.transaction sequelize.startUnmanagedTransaction tx high"],
    ],
    [
      "what its query interface lists and empties",
      "const tables = sequelize.getQueryInterface()\n" +
        'await tables.listTables()\nawait tables.showConstraints("users")\nawait tables.truncate("users")',
      [
        "db.read tables.listTables read high",
        "db.read tables.showConstraints read:users high",
        "db.write tables.truncate write:users high",
      ],
    ],
    [
      "a table changed through its query interface",
      'await sequelize.getQueryInterface().addColumn("users", "age", {})',
      ["db.migration sequelize.getQueryInterface.addColumn migration:users high"],
    ],
  ])("reads %s", async (_label, statement, effects) => {
    expect(await read({ ...DB, ...USER, ...running(IMPORTS, statement) })).toEqual({
      effects,
      declined: [],
    })
  })

  it.each([
    [
      "an object holds",
      'await sequelize.query({ query: "update users set a = ?", values: [id] })',
      "db.write sequelize.query write high update",
    ],
    [
      "the package's `sql` tags",
      `await sequelize.query(sql\`delete from users where id = \${id}\`)`,
      "db.write sequelize.query write high delete where",
    ],
    [
      "a literal holds",
      'await sequelize.query(sequelize.literal("select id from users"))',
      "db.read sequelize.query read high select",
    ],
    [
      "goes to the driver as it is",
      'await sequelize.queryRaw("update users set a = 1")',
      "db.write sequelize.queryRaw write high update",
    ],
  ])("reads a statement whose text %s", async (_label, statement, effect) => {
    const header = [...IMPORTS.slice(1), 'import { sql } from "@sequelize/core"']
    expect(await read({ ...DB, ...running(header, statement) })).toEqual({
      effects: [effect],
      declined: [],
    })
  })

  it("declines a statement whose text it cannot read", async () => {
    const files = { ...DB, ...running(IMPORTS.slice(1), "await sequelize.query(input.sql)") }
    expect(await read(files)).toEqual({
      effects: [],
      declined: ["sequelize.query effects-plugin:sequelize:raw-sql"],
    })
  })
})

describe("scan — what a name says of Sequelize", () => {
  const MODELS = {
    "models/index.js": [
      'const Sequelize = require("sequelize")',
      "const db = {}",
      "db.sequelize = new Sequelize(process.env.DATABASE_URL)",
      "module.exports = db",
    ],
  }

  it("reads the models an object holds, in a project of the command line tool's", async () => {
    const files = {
      ...MODELS,
      "a.js": [
        'const db = require("./models")',
        'const { Pet } = require("./models")',
        "exports.run = async (id) => {",
        "  await db.User.findAll({ where: { id } })",
        "  const pet = await Pet.findByPk(id)",
        "  await pet.destroy()",
        "  await db.sequelize.transaction(async () => {})",
        "}",
      ],
    }
    expect((await read(files, "ts:src/a.js#exports.run")).effects).toEqual([
      "db.read db.User.findAll read medium where.id",
      "db.read Pet.findByPk read medium",
      "db.write pet.destroy write medium",
      "db.transaction db.sequelize.transaction tx medium",
    ])
  })

  it.each<[string, string, string]>([
    [
      "a table it makes",
      'await queryInterface.createTable("users", {})',
      "db.migration queryInterface.createTable migration:users medium",
    ],
    [
      "a table in a schema",
      'await queryInterface.dropTable({ tableName: "users", schema: "app" })',
      "db.migration queryInterface.dropTable migration:users medium",
    ],
    [
      "rows it adds",
      'await queryInterface.bulkInsert("users", [{ name: "a" }])',
      "db.write queryInterface.bulkInsert write:users medium values.*",
    ],
    [
      "rows it takes away",
      'await queryInterface.bulkDelete("users", { name: "a" })',
      "db.write queryInterface.bulkDelete write:users medium where.name",
    ],
  ])("reads what a migration is handed: %s", async (_label, statement, effect) => {
    const files = { "a.js": [`export async function run(queryInterface) { ${statement} }`] }
    expect((await read(files, "ts:src/a.js#run")).effects).toEqual([effect])
  })

  it("reads a model a class is handed", async () => {
    const files = {
      "cat.ts": [
        'import { Model } from "sequelize-typescript"',
        "export class Cat extends Model<Cat> {}",
      ],
      "a.ts": [
        'import { InjectModel } from "@nestjs/sequelize"',
        'import { Cat } from "./cat"',
        "export class Cats {",
        "  constructor(",
        "    @InjectModel(Cat) private readonly catModel: typeof Cat,",
        '    @Inject("CATS") private readonly catsRepository: typeof Cat,',
        "  ) {}",
        "  async run(id: string) {",
        "    await this.catModel.count()",
        "    await this.catsRepository.findAll()",
        "  }",
        "}",
      ],
    }
    expect((await read(files, "ts:src/a.ts#Cats.run")).effects).toEqual([
      "db.read this.catModel.count read medium",
      "db.read this.catsRepository.findAll read medium",
    ])
  })

  it.each<[string, string, readonly string[]]>([
    [
      "CommonJS exports one by one",
      'const UserService = require("./service")',
      ['const { Op } = require("sequelize")', "exports.create = async (id) => Op.and"],
    ],
    [
      "CommonJS exports in one object",
      'const UserService = require("./service")',
      [
        'const { Op } = require("sequelize")',
        "const add = async (id) => Op.and",
        "module.exports = { create: add }",
      ],
    ],
    [
      "an object holds by its name",
      'import { UserService } from "./service"',
      [
        'import { Op } from "sequelize"',
        "const create = async (id: string) => Op.and",
        "export const UserService = { create }",
      ],
    ],
    [
      "a class holds in a static field",
      'import { UserService } from "./service"',
      [
        'import { Model } from "sequelize"',
        "const create = async (id: string) => id",
        "export class UserService extends Model { static override create = create }",
      ],
    ],
  ])("reads nothing of a function %s", async (_label, header, service) => {
    const files = { "service.ts": service, ...running([header], "await UserService.create(id)") }
    expect(await read(files)).toEqual({ effects: [], declined: [] })
  })

  it.each<[string, Record<string, readonly string[]>]>([
    [
      "the workspace's own static method",
      {
        "service.ts": [
          'import { Op } from "sequelize"',
          "export class UserService { static async create(id: string) { return Op.and } }",
        ],
        ...running(['import { UserService } from "./service"'], "await UserService.create(id)"),
      },
    ],
    [
      "a name that only mentions Sequelize",
      running(['import { Op } from "sequelize"'], "await sequelizeCache.sync()", "return Op.and"),
    ],
    [
      "the language's own objects",
      running(['import { Op } from "sequelize"'], "return Math.max(Object.create(input), 1)"),
    ],
    [
      "another library's model",
      running(
        ['import { Op } from "sequelize"', 'import { User } from "other-orm"'],
        "await User.findAll()",
        "const user = new User()",
        "await user.save()",
      ),
    ],
    [
      "a class of a file that reaches no Sequelize",
      {
        "user.ts": ["export const User = make()"],
        ...running(IMPORTS.slice(0, 1), "User.create()"),
      },
    ],
    [
      "a class that extends another library's",
      {
        "user.ts": ['import { Model } from "other-orm"', "export class User extends Model {}"],
        ...running(['import { Op } from "sequelize"', ...IMPORTS.slice(0, 1)], "User.findAll()"),
      },
    ],
  ])("reads nothing of %s", async (_label, files) => {
    expect(await read(files)).toEqual({ effects: [], declined: [] })
  })
})
