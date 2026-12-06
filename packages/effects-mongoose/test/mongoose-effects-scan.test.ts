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
        "export function latestPosts() {",
        "  return Post.find().sort({ _id: -1 }).limit(10)",
        "}",
        "",
        "export function tags() {",
        "  return Tag.find()",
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
        ["register", "deactivate", "countActive", "latestPosts", "tags", "forget"].map(
          (name) => `ts:src/routes/users.ts#${name}`,
        ),
      ),
    ).toEqual({
      register: { effects: ["db.write user.save high"], calls: ["User"] },
      deactivate: {
        effects: ["db.read User.findOne high", "db.write user.save medium"],
        calls: [],
      },
      countActive: { effects: ["db.read User.countDocuments high"], calls: [] },
      latestPosts: {
        effects: ["db.read Post.find high"],
        calls: ["Post.find.sort.limit", "Post.find.sort"],
      },
      tags: { effects: ["db.read Tag.find medium"], calls: [] },
      forget: { effects: [], calls: ["posts.delete", "users.find"] },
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
})
