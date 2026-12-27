import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { mongooseEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("mongoose-effects")

async function effectsAndCalls(ids: readonly string[]): Promise<Record<string, object>> {
  const ir = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [mongooseEffectsPlugin],
  })
  return Object.fromEntries(
    ids.map((id) => {
      const symbol = symbolById(ir, id)
      return [
        symbol.name,
        {
          effects: symbol.effects.map(
            (effect) => `${effect.id} ${effect.target} ${effect.confidence}`,
          ),
          calls: symbol.calls.map((call) => call.target),
        },
      ]
    }),
  )
}

const CAT_SCHEMA = [
  'import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose"',
  'import { HydratedDocument } from "mongoose"',
  "",
  "export type CatDocument = HydratedDocument<Cat>",
  "",
  "@Schema()",
  "export class Cat {",
  "  @Prop() name: string",
  "  @Prop() age: number",
  "}",
  "",
  "export const CatSchema = SchemaFactory.createForClass(Cat)",
]

describe("scan — Mongoose", () => {
  it("records what a NestJS service does through an injected model and connection", async () => {
    await workspace.writeSources({
      "src/cats/schemas/cat.schema.ts": CAT_SCHEMA,
      "src/cats/cats.service.ts": [
        'import { Injectable } from "@nestjs/common"',
        'import { InjectConnection, InjectModel } from "@nestjs/mongoose"',
        'import { Connection, Model } from "mongoose"',
        'import { Cat, CatDocument } from "./schemas/cat.schema"',
        "",
        "@Injectable()",
        "export class CatsService {",
        "  constructor(",
        "    @InjectModel(Cat.name) private catModel: Model<Cat>,",
        "    @InjectConnection() private connection: Connection,",
        "  ) {}",
        "",
        "  async create(dto: { name: string }): Promise<Cat> {",
        "    const createdCat = new this.catModel(dto)",
        "    return createdCat.save()",
        "  }",
        "",
        "  findAll() {",
        "    return this.catModel.find().sort({ name: 1 }).exec()",
        "  }",
        "",
        "  update(id: string, dto: { name: string }) {",
        "    return this.catModel.findByIdAndUpdate(id, dto, { new: true }).exec()",
        "  }",
        "",
        "  async rename(cat: CatDocument, name: string) {",
        "    cat.name = name",
        "    await cat.save()",
        "  }",
        "",
        "  adopt(ids: string[]) {",
        "    return this.connection.transaction(async (session) => {",
        "      await this.catModel.updateMany({ _id: { $in: ids } }, { owner: null }).session(session)",
        "    })",
        "  }",
        "",
        "  ages() {",
        '    return this.catModel.aggregate([{ $group: { _id: "$age" } }]).exec()',
        "  }",
        "}",
      ],
    })
    const methods = ["create", "findAll", "update", "rename", "adopt", "ages"]
    expect(
      await effectsAndCalls(
        methods.map((name) => `ts:src/cats/cats.service.ts#CatsService.${name}`),
      ),
    ).toEqual({
      "CatsService.create": {
        effects: ["db.write createdCat.save medium"],
        calls: ["this.catModel"],
      },
      "CatsService.findAll": {
        effects: ["db.read this.catModel.find high"],
        calls: ["this.catModel.find.sort.exec", "this.catModel.find.sort"],
      },
      "CatsService.update": {
        effects: ["db.write this.catModel.findByIdAndUpdate high"],
        calls: ["this.catModel.findByIdAndUpdate.exec"],
      },
      "CatsService.rename": { effects: ["db.write cat.save medium"], calls: [] },
      "CatsService.adopt": {
        effects: [
          "db.transaction this.connection.transaction high",
          "db.write this.catModel.updateMany high",
        ],
        calls: ["this.catModel.updateMany.session"],
      },
      "CatsService.ages": {
        effects: ["db.read this.catModel.aggregate high"],
        calls: ["this.catModel.aggregate.exec"],
      },
    })
  })

  it("records what an Express route does through the models a module makes", async () => {
    await workspace.writeSources({
      "src/models/user.ts": [
        'import mongoose, { Schema } from "mongoose"',
        "",
        "const userSchema = new Schema({ email: String, active: Boolean })",
        'export const User = mongoose.model("User", userSchema)',
      ],
      "src/models/post.ts": [
        'import { model, Schema } from "mongoose"',
        "",
        'export default model("Post", new Schema({ title: String }))',
      ],
      "src/models/tag.ts": [
        'import mongoose, { model, Schema } from "mongoose"',
        "",
        'export default mongoose.models.Tag || model("Tag", new Schema({ name: String }))',
      ],
      "src/routes/users.ts": [
        'import Post from "../models/post"',
        'import Tag from "../models/tag"',
        'import { User } from "../models/user"',
        "",
        "export async function register(input: { email: string }) {",
        "  const user = new User(input)",
        "  await user.save()",
        "  return user",
        "}",
        "",
        "export async function deactivate(email: string) {",
        "  const user = await User.findOne({ email })",
        "  if (user === null) return",
        "  user.active = false",
        "  await user.save()",
        "}",
        "",
        "export function countActive() {",
        "  return User.countDocuments({ active: true })",
        "}",
        "",
        "export function countMatching(email: string) {",
        "  return User.find({ email }).countDocuments()",
        "}",
        "",
        "export function latestPosts() {",
        "  return Post.find().sort({ _id: -1 }).limit(10)",
        "}",
        "",
        "export function tags() {",
        "  return Tag.find()",
        "}",
        "",
        "export function tag(name: string) {",
        "  return new Tag({ name }).save()",
        "}",
        "",
        "export function forget(posts: Map<string, string>, users: string[]) {",
        '  posts.delete("draft")',
        "  return users.find((user) => user.length > 0)",
        "}",
      ],
    })
    expect(
      await effectsAndCalls(
        [
          "register",
          "deactivate",
          "countActive",
          "countMatching",
          "latestPosts",
          "tags",
          "tag",
          "forget",
        ].map((name) => `ts:src/routes/users.ts#${name}`),
      ),
    ).toEqual({
      register: { effects: ["db.write user.save high"], calls: ["User"] },
      deactivate: {
        effects: ["db.read User.findOne high", "db.write user.save medium"],
        calls: [],
      },
      countActive: { effects: ["db.read User.countDocuments high"], calls: [] },
      countMatching: { effects: ["db.read User.find.countDocuments medium"], calls: ["User.find"] },
      latestPosts: {
        effects: ["db.read Post.find high"],
        calls: ["Post.find.sort.limit", "Post.find.sort"],
      },
      tags: { effects: ["db.read Tag.find medium"], calls: [] },
      tag: { effects: ["db.write <computed>.save medium"], calls: ["Tag"] },
      forget: { effects: [], calls: ["posts.delete", "users.find"] },
    })
  })

  it("records what the model a memoized factory gives back does, by the factory's name", async () => {
    await workspace.writeSources({
      "src/models.ts": [
        'import { model } from "mongoose"',
        'import { memoize } from "lodash"',
        'import { userSchema } from "./schemas"',
        "",
        'export const getUserModel = memoize(() => model("User", userSchema))',
      ],
      "src/schemas.ts": [
        'import { Schema } from "mongoose"',
        "",
        "export const userSchema = new Schema({ name: String })",
      ],
      "src/users.ts": [
        'import { getUserModel } from "./models"',
        "",
        "export function listUsers() {",
        "  return getUserModel().find({})",
        "}",
      ],
    })

    expect(await effectsAndCalls(["ts:src/users.ts#listUsers"])).toEqual({
      listUsers: { effects: ["db.read getUserModel.find medium"], calls: ["getUserModel"] },
    })
  })

  it("records the documents of a model the file makes, as Mongoose's quickstart writes them", async () => {
    await workspace.writeSources({
      "src/kittens.ts": [
        'import mongoose from "mongoose"',
        "",
        'const Cat = mongoose.model("Cat", new mongoose.Schema({ name: String }))',
        "",
        "export async function adopt(name: string) {",
        "  await Cat.find()",
        "  const kitty = new Cat({ name })",
        "  await kitty.save()",
        "  const doc = new Cat({ name })",
        "  await doc.save()",
        "}",
      ],
    })
    expect(await effectsAndCalls(["ts:src/kittens.ts#adopt"])).toEqual({
      adopt: {
        effects: ["db.read Cat.find high", "db.write kitty.save high", "db.write doc.save high"],
        calls: ["Cat", "Cat"],
      },
    })
  })

  const required = [
    'const mongoose = require("mongoose")',
    'module.exports = mongoose.models.Cat || mongoose.model("Cat", new mongoose.Schema({}))',
  ]
  const adopting = (declaration: string, modules: Record<string, string[]> = {}) => ({
    ...modules,
    "src/cats.js": [
      'const mongoose = require("mongoose")',
      declaration,
      "exports.adopt = async (name) => {",
      "  let doc = new Cat({ name })",
      "  await doc.save()",
      "}",
    ],
  })

  it.each([
    ["a `var` holds", adopting('var Cat = mongoose.model("Cat", schema)')],
    [
      "is made once and looked up after",
      adopting('const Cat = mongoose.models.Cat || mongoose.model("Cat", schema)'),
    ],
    [
      "a module of its own makes",
      adopting('const Cat = require("./cat")', { "src/cat.js": required }),
    ],
    [
      "a module exports beside others",
      adopting('const { Cat } = require("./models")', {
        "src/models.js": ['exports.Cat = require("mongoose").model("Cat", schema)'],
      }),
    ],
  ])("places by its name a document of a model %s", async (_case, sources) => {
    await workspace.writeSources(sources)
    expect(await effectsAndCalls(["ts:src/cats.js#exports.adopt"])).toEqual({
      "exports.adopt": { effects: ["db.write doc.save medium"], calls: ["Cat"] },
    })
  })

  it("reads a document of a model made on the module `require` loads as on one it imports", async () => {
    await workspace.writeSources(
      adopting(
        'const connection = mongoose.createConnection(url), Cat = connection.model("Cat", schema)',
      ),
    )
    expect(await effectsAndCalls(["ts:src/cats.js#exports.adopt"])).toEqual({
      "exports.adopt": { effects: ["db.write doc.save high"], calls: ["Cat"] },
    })
  })

  it.each([
    ["the file declares", adopting("class Cat { load() {} }")],
    [
      "another module declares",
      adopting('const Cat = require("./cat")', {
        "src/cat.js": ['const mongoose = require("mongoose")', "module.exports = class Cat {}"],
      }),
    ],
    ["a package exports", adopting('const { PDFDocument: Cat } = require("pdf-lib")')],
  ])("leaves alone an instance of a class %s, whatever it is called", async (_case, sources) => {
    await workspace.writeSources(sources)
    expect(await effectsAndCalls(["ts:src/cats.js#exports.adopt"])).toEqual({
      "exports.adopt": { effects: [], calls: ["Cat", "doc.save"] },
    })
  })

  it("records what a model Typegoose makes from a class does", async () => {
    await workspace.writeSources({
      "src/models/user.ts": [
        'import { getModelForClass, prop } from "@typegoose/typegoose"',
        "",
        "export class User {",
        "  @prop() email!: string",
        "}",
        "",
        "export const UserModel = getModelForClass(User)",
      ],
      "src/users.ts": [
        'import { DocumentType } from "@typegoose/typegoose"',
        'import { User, UserModel } from "./models/user"',
        "",
        "export function byEmail(email: string) {",
        "  return UserModel.findOne({ email })",
        "}",
        "",
        "export async function rename(user: DocumentType<User>, email: string) {",
        "  user.email = email",
        "  await user.save()",
        "}",
      ],
    })
    expect(await effectsAndCalls(["ts:src/users.ts#byEmail", "ts:src/users.ts#rename"])).toEqual({
      byEmail: { effects: ["db.read UserModel.findOne high"], calls: [] },
      rename: { effects: ["db.write user.save high"], calls: [] },
    })
  })

  it("leaves alone what a file reaching Mongoose only through a schema names as one of its receivers", async () => {
    await workspace.writeSources({
      "src/jobs/job.schema.ts": [
        'import { Prop, Schema } from "@nestjs/mongoose"',
        "",
        "@Schema()",
        "export class Job {",
        "  @Prop() name: string",
        "}",
      ],
      "src/jobs/report.ts": [
        'import { PDFDocument } from "pdf-lib"',
        'import { Job } from "./job.schema"',
        "",
        "interface ViewModel {",
        "  update(x: object): void",
        "}",
        "",
        "export async function render(vm: ViewModel, jobs: Job[]) {",
        "  const doc = await PDFDocument.create()",
        "  await doc.save()",
        "  vm.update({ jobs })",
        "}",
      ],
    })
    expect(await effectsAndCalls(["ts:src/jobs/report.ts#render"])).toEqual({
      render: { effects: [], calls: ["PDFDocument.create", "doc.save", "vm.update"] },
    })
  })

  it("leaves a model's name alone in a file that reaches no Mongoose", async () => {
    await workspace.writeSources({
      "src/ml/trainer.ts": [
        "export class Trainer {",
        "  constructor(private readonly userModel: { find(query: string): string[] }) {}",
        "",
        "  load() {",
        '    return this.userModel.find("all")',
        "  }",
        "}",
      ],
    })
    expect(await effectsAndCalls(["ts:src/ml/trainer.ts#Trainer.load"])).toEqual({
      "Trainer.load": { effects: [], calls: ["this.userModel.find"] },
    })
  })

  it.each([
    ["listens on it", 'conn.on("error", console.error)'],
    ["waits for it to open", "conn.asPromise()"],
  ])(
    "records what a connection does where its module %s before it exports it",
    async (_case, held) => {
      await workspace.writeSources({
        "src/db.ts": [
          'import mongoose from "mongoose"',
          "const conn = mongoose.createConnection(url)",
          `export const store = ${held}`,
        ],
        "src/a.ts": [
          'import { store } from "./db"',
          "export const run = () => store.transaction(async () => {})",
        ],
      })
      expect(await effectsAndCalls(["ts:src/a.ts#run"])).toEqual({
        run: { effects: ["db.transaction store.transaction high"], calls: [] },
      })
    },
  )
})
