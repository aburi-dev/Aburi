import { guardedBody, sig } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { matchStageNameSignature } from "../src"
import { changesBetween, diffSymbols, failCaller, fn, method, pairedNames } from "./helpers"

/** The same name on both sides, in two files, with edited bodies: only stage 4 could pair it. */
function movedAndEdited(name: string, build = fn): string[] {
  return pairedNames([build("src/a.ts", name, "aaa")], [build("src/b.ts", name, "bbb")])
}

describe("a name that says one thing is not evidence of identity", () => {
  it("reports two unrelated top-level `main`s as added and removed, not as a move", () => {
    const diff = diffSymbols(
      [fn("src/legacy/runner.ts", "main", "aaa")],
      [fn("src/tools/scaffold.ts", "main", "bbb")],
    )
    expect(diff.summary).toMatchObject({ added: 1, removed: 1, moved: 0, movedChanged: 0 })
  })

  it("does not pair a set of them in id order", () => {
    const base = ["p", "q", "r"].map((f) => fn(`src/${f}.ts`, "main", `a${f}`))
    const head = ["x", "y", "z"].map((f) => fn(`src/${f}.ts`, "main", `b${f}`))
    expect(pairedNames(base, head)).toEqual([])
  })

  it.each([
    ["an owner that repeats the member", "Main.main", method],
    ["a name with no tokens at all", "_", fn],
    ["a single Cyrillic word", "главная", fn],
    ["a long single English word", "initialize", fn],
    ["a single word of a caseless alphabetic script", "مستخدم", fn],
  ])("refuses %s", (_, name, build) => {
    expect(movedAndEdited(name, build)).toEqual([])
  })

  it.each(["値", "取得", "する", "初期化", "メイン", "초기화", "ユーザー", "ハンドラー"])(
    "refuses a single word written without word boundaries: `%s`",
    (name) => {
      expect(movedAndEdited(name)).toEqual([])
    },
  )

  it("refuses such a word on the base side too", () => {
    expect(
      pairedNames(
        [method("src/a.ts", "ハンドラー.実行", "aaa")],
        [method("src/b.ts", "実行", "bbb")],
      ),
    ).toEqual([])
  })

  it("reads the base as well as the head", () => {
    expect(
      pairedNames(
        [method("src/a.ts", "Main.main", "aaa")],
        [method("src/b.ts", "Mains.main", "bbb")],
      ),
    ).toEqual([])
    expect(
      pairedNames(
        [method("src/a.ts", "Mains.main", "aaa")],
        [method("src/b.ts", "Main.main", "bbb")],
      ),
    ).toEqual([])
  })

  it.each([
    ["a longer top-level name", fn("src/b.ts", "mainRunner", "bbb")],
    ["a method of that name", method("src/b.ts", "Foo.main", "bbb")],
    ["a three-word top-level name", fn("src/b.ts", "mainRunnerEntry", "bbb")],
  ])("refuses to pair a short base with %s", (_, head) => {
    expect(pairedNames([fn("src/a.ts", "main", "aaa")], [head])).toEqual([])
  })

  it("leaves both in the stage's remainder rather than removing them from the diff", () => {
    const base = fn("src/a.ts", "main", "aaa")
    const head = fn("src/b.ts", "main", "bbb")
    expect(matchStageNameSignature([base], [head], { paired: [] })).toEqual({
      matched: [],
      remainingBase: [base],
      remainingHead: [head],
    })
  })
})

describe("a name that says more than one thing is paired", () => {
  it.each([
    ["a method whose member alone is one token", "UserRepo.get", method],
    ["a two-token name whose owner supplies the second token", "Foo.main", method],
    ["a Japanese name", "ユーザー情報を取得する", fn],
    ["a Chinese name", "获取用户信息", fn],
    ["a Korean name", "사용자정보조회", fn],
    ["a Cyrillic name whose camel hump makes a second token", "получитьПользователя", fn],
    ["a method of a caseless alphabetic script", "مستخدم.احصل", method],
    ["a name split on a separator", "ユーザー.取得", method],
    ["a name with a Latin owner", "UserRepo.取得", method],
    ["a phrase built from single words", "初期化処理を実行する", fn],
  ])("pairs %s", (_, name, build) => {
    expect(movedAndEdited(name, build)).toEqual([`${name} -> ${name}`])
  })

  it.each([
    ["composed", "ガイド取得"],
    ["decomposed", "ガイド取得"],
  ])("pairs a name in %s form", (_, name) => {
    expect(movedAndEdited(name)).toEqual([`${name} -> ${name}`])
  })

  it("does not pair two different names that merely share a script", () => {
    expect(
      pairedNames(
        [fn("src/a.ts", "ユーザー情報を取得する", "aaa")],
        [fn("src/b.ts", "注文履歴を保存する", "bbb")],
      ),
    ).toEqual([])
  })

  it("recovers only a signature-identical move, since its member is still one token", () => {
    const signature = sig({
      inputs: [
        { name: "id", type: "string" },
        { name: "y", type: "number" },
      ],
      outputs: ["User"],
    })
    const original = (name: string) => [fn("src/a.ts", name, "aaa", { rules: guardedBody("!a") })]
    const widened = (name: string) => [
      fn("src/b.ts", name, "bbb", { signature, rules: guardedBody("!b") }),
    ]
    expect(
      pairedNames(original("ユーザー情報を取得する"), widened("ユーザー情報を取得する")),
    ).toEqual([])
    expect(pairedNames(original("getUserInformation"), widened("getUserInformation"))).toEqual([
      "getUserInformation -> getUserInformation",
    ])
  })
})

describe("a name of one word its callers followed", () => {
  const FROM = "ts:src/route.ts#fail"
  const TO = "ts:src/shared.ts#fail"
  const CLI = "ts:src/cli.ts#fail"
  const moved = (file: string, seed: string, overrides: Partial<IRSymbol> = {}) =>
    fn(file, "fail", seed, overrides)

  it.each([
    [
      "its one caller now calls it",
      [failCaller("src/main.ts", "m1", FROM)],
      [failCaller("src/main.ts", "m2", TO)],
    ],
    [
      "its callers in two files now call it",
      [failCaller("src/main.ts", "m1", FROM), failCaller("src/cli.ts", "c1", FROM)],
      [failCaller("src/main.ts", "m2", TO), failCaller("src/cli.ts", "c2", TO)],
    ],
    [
      "an unrelated `fail` of the same signature sits in another file",
      [failCaller("src/main.ts", "m1", FROM)],
      [failCaller("src/main.ts", "m2", TO), moved("src/other.ts", "ooo")],
    ],
  ])("pairs it moved with an edited body where %s", (_label, base, head) => {
    expect(
      changesBetween(
        [...base, moved("src/route.ts", "aaa")],
        [...head, moved("src/shared.ts", "bbb")],
      ),
    ).toContain(`moved+changed ${FROM} -> ${TO}`)
  })

  it.each([
    ["no caller", [], [], [moved("src/route.ts", "aaa")], [moved("src/shared.ts", "bbb")]],
    [
      "a caller that calls nothing it resolves any more",
      [failCaller("src/main.ts", "m1", FROM)],
      [failCaller("src/main.ts", "m2", null)],
      [moved("src/route.ts", "aaa")],
      [moved("src/shared.ts", "bbb")],
    ],
    [
      "a caller the diff paired nowhere",
      [failCaller("src/main.ts", "m1", FROM)],
      [],
      [moved("src/route.ts", "aaa")],
      [moved("src/shared.ts", "bbb")],
    ],
    [
      "one of two callers that no longer calls it",
      [failCaller("src/main.ts", "m1", FROM), failCaller("src/cli.ts", "c1", FROM)],
      [failCaller("src/main.ts", "m2", TO), failCaller("src/cli.ts", "c2", null)],
      [moved("src/route.ts", "aaa")],
      [moved("src/shared.ts", "bbb")],
    ],
    [
      "a signature that changed",
      [failCaller("src/main.ts", "m1", FROM)],
      [failCaller("src/main.ts", "m2", TO)],
      [moved("src/route.ts", "aaa")],
      [
        moved("src/shared.ts", "bbb", {
          signature: sig({ inputs: [{ name: "code", type: "number" }] }),
        }),
      ],
    ],
    [
      "a head of another kind",
      [failCaller("src/main.ts", "m1", FROM)],
      [failCaller("src/main.ts", "m2", TO)],
      [moved("src/route.ts", "aaa")],
      [moved("src/shared.ts", "bbb", { kind: "const" })],
    ],
    [
      "two moved Symbols of the name whose callers both lead to it",
      [failCaller("src/main.ts", "m1", FROM, "ts:src/other.ts#fail")],
      [failCaller("src/main.ts", "m2", TO, TO)],
      [moved("src/route.ts", "aaa"), moved("src/other.ts", "ooo")],
      [moved("src/shared.ts", "bbb")],
    ],
    [
      "another `fail` merged into it, one of whose callers no longer calls it",
      [
        failCaller("src/main.ts", "m1", FROM),
        failCaller("src/cli.ts", "c1", CLI),
        failCaller("src/parse.ts", "p1", CLI),
      ],
      [
        failCaller("src/main.ts", "m2", TO),
        failCaller("src/cli.ts", "c2", TO),
        failCaller("src/parse.ts", "p2", null),
      ],
      [moved("src/route.ts", "aaa"), moved("src/cli.ts", "ccc")],
      [moved("src/shared.ts", "bbb")],
    ],
    [
      "two Symbols of the name and signature the callers both call",
      [failCaller("src/main.ts", "m1", FROM)],
      [failCaller("src/main.ts", "m2", TO, "ts:src/extra.ts#fail")],
      [moved("src/route.ts", "aaa")],
      [moved("src/shared.ts", "bbb"), moved("src/extra.ts", "eee")],
    ],
  ])("leaves it removed and added with %s", (_label, baseCallers, headCallers, base, head) => {
    const changes = changesBetween([...baseCallers, ...base], [...headCallers, ...head])
    expect(changes).toContain(`removed ${FROM}`)
    expect(changes).toContain(`added ${TO}`)
  })
})

describe("the rule belongs to stage 4", () => {
  it("leaves stage 3 to pair a one-token name on a logic fingerprint that names something", () => {
    const body = { rules: guardedBody("argv.length === 0") }
    expect(
      pairedNames([fn("src/a.ts", "main", "same", body)], [fn("src/b.ts", "main", "same", body)]),
    ).toEqual(["main -> main"])
    expect(pairedNames([fn("src/a.ts", "main", "same")], [fn("src/b.ts", "main", "same")])).toEqual(
      [],
    )
  })

  it("leaves stage 3 to pair a name that says enough on an evidenceless fingerprint", () => {
    expect(
      pairedNames(
        [fn("src/a.ts", "ユーザー情報を取得する", "same")],
        [fn("src/b.ts", "ユーザー情報を取得する", "same")],
      ),
    ).toEqual(["ユーザー情報を取得する -> ユーザー情報を取得する"])
  })
})
