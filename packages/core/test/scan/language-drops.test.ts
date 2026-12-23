import { describe, expect, it } from "vitest"
import { type LanguageFileDrops, languageDropMatcher, languageFileDrops } from "../../src"
import { stubLanguagePlugin } from "../fixtures/plugins"

describe("languageFileDrops", () => {
  it("scopes each language's file-drop patterns to the extensions it claims, in plugin order", () => {
    expect(
      languageFileDrops([
        stubLanguagePlugin({ fileDropPatterns: ["**/*.d.stub", "gen/**"] }),
        stubLanguagePlugin({ fileExtensions: [".other"] }),
        stubLanguagePlugin({ fileExtensions: [".min"], fileDropPatterns: ["**/_*/**"] }),
      ]),
    ).toEqual([
      { extensions: [".stub"], patterns: ["**/*.d.stub", "gen/**"] },
      { extensions: [".min"], patterns: ["**/_*/**"] },
    ])
  })
})

const GO: LanguageFileDrops = { extensions: [".go"], patterns: ["**/_*/**", "**/caf\u00e9/**"] }

describe("languageDropMatcher", () => {
  it.each<[string, string, boolean, readonly LanguageFileDrops[]]>([
    ["a file of the language under a directory it names", "srv/_old/main.go", true, [GO]],
    ["another language's file there", "srv/_old/main.ts", false, [GO]],
    ["the language's file elsewhere", "srv/main.go", false, [GO]],
    ["an extension spelled in another case", "srv/_old/MAIN.GO", true, [GO]],
    [
      "a claimed extension spelled in another case",
      "srv/_old/main.go",
      true,
      [{ ...GO, extensions: [".GO"] }],
    ],
    ["a directory spelled decomposed", "srv/cafe\u0301/main.go", true, [GO]],
    [
      "a pattern spelled decomposed",
      "srv/caf\u00e9/main.go",
      true,
      [{ ...GO, patterns: ["**/cafe\u0301/**"] }],
    ],
    [
      "a file below a directory a pattern ending in `*` names",
      "gen/sub/deep/main.go",
      true,
      [{ ...GO, patterns: ["gen/*"] }],
    ],
    [
      "a file below a directory whose name a pattern ending in `*` matches",
      "srv/_old/main.go",
      true,
      [{ ...GO, patterns: ["**/_*"] }],
    ],
    ["a file with no extension", "srv/_old/Makefile", false, [GO]],
    [
      "patterns that are all `!` entries, which the walk skips",
      "srv/_old/main.go",
      false,
      [{ ...GO, patterns: ["!**/_*/**"] }],
    ],
    [
      "a `!` entry beside a written one, which brings nothing back",
      "srv/_old/main.go",
      true,
      [{ ...GO, patterns: ["**/_*/**", "!srv/_old/**"] }],
    ],
    ["no language's patterns", "srv/_old/main.go", false, []],
  ])("%s (%s) is dropped: %s", (_, path, dropped, drops) => {
    expect(languageDropMatcher(drops)(path)).toBe(dropped)
  })
})
