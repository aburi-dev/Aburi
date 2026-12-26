import { callEdges, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { rust, scanWithoutWarnings, symbolsOf } from "./fixtures/rust"

async function testCodeIn(...lines: string[]): Promise<string[]> {
  const symbols = await symbolsOf(rust(...lines))
  return symbols.filter((symbol) => symbol.testCode === true).map((symbol) => symbol.name)
}

describe("test code", () => {
  it.each([
    "#[test]",
    "#[tokio::test]",
    '#[tokio::test(flavor = "multi_thread")]',
    "#[bench]",
    "#[rstest]",
    "#[test_case(1, 2)]",
    "#[wasm_bindgen_test]",
    "#[quickcheck]",
    "#[cfg(test)]",
    '#[cfg(all(unix, all(test, feature = "db")))]',
    "#[inline]\n#[test]\n#[ignore]",
  ])("is a function under %s", async (attributes) => {
    expect(await testCodeIn(attributes, "fn f() { go1(); }", "fn g() { go1(); }")).toEqual(["f"])
  })

  it.each([
    "#[cfg(not(test))]",
    '#[cfg(any(test, feature = "mocks"))]',
    "#[cfg(unix)]",
    '#[cfg(feature = "test")]',
    "#[cfg_attr(test, inline)]",
    "#[inline]",
    "// #[test]",
  ])("is no function under %s", async (attribute) => {
    expect(await testCodeIn(attribute, "fn f() { go1(); }")).toEqual([])
  })

  it("is every item of a module, an `impl` or a trait built for the tests alone", async () => {
    expect(
      await testCodeIn(
        "struct Store { size: u32 }",
        "#[cfg(test)]",
        "impl Store { const EMPTY: u32 = 0; fn fake() {} }",
        "impl Store { fn open() {} }",
        "#[cfg(test)]",
        "trait Fake { fn reset(&self); }",
        "#[cfg(test)]",
        "mod tests {",
        "  struct Mock { size: u32 }",
        "  impl Mock { fn size(&self) -> u32 { self.size } }",
        "  mod nested { fn helper() {} }",
        "}",
        "mod inner {",
        "  #![cfg(test)]",
        "  static SEED: u32 = 7;",
        "}",
      ),
    ).toEqual([
      "Fake",
      "Fake.reset",
      "Store.EMPTY",
      "Store.fake",
      "inner",
      "inner.SEED",
      "tests",
      "tests.Mock",
      "tests.Mock.size",
      "tests.nested",
      "tests.nested.helper",
    ])
  })

  it("is every item of a file that opens with `#![cfg(test)]`", async () => {
    expect(await testCodeIn("#![cfg(test)]", "fn a() {}", "struct B;")).toEqual(["B", "a"])
  })

  it.each([
    ["is a name each of whose declarations is", "#[cfg(test)]", ["Store.get"]],
    ["is no name one of whose declarations is not", "", []],
  ])("%s", async (_, second, names) => {
    expect(
      await testCodeIn(
        "#[cfg(test)]",
        "impl Store { fn get(&self) {} }",
        second,
        "impl Named for Store { fn get(&self) {} }",
      ),
    ).toEqual(names)
  })
})

describe("a scan of a file with its tests beside the code", () => {
  const workspace = useScratchWorkspace("rust-test-code")

  it("marks the tests, and binds a call through a trait past their fake", async () => {
    await workspace.writeSource(
      "src/lib.rs",
      rust(
        "pub trait Store { fn get(&self) -> u32; }",
        "pub struct Real { size: u32 }",
        "impl Store for Real { fn get(&self) -> u32 { self.size + 1 } }",
        "pub fn run(store: &dyn Store) -> u32 { store.get() + 1 }",
        "#[cfg(test)]",
        "mod tests {",
        "  use super::*;",
        "  struct Fake { size: u32 }",
        "  impl Store for Fake { fn get(&self) -> u32 { self.size + 2 } }",
        "  fn check(store: &dyn Store) { assert!(store.get() > 0); }",
        "}",
      ),
    )
    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.filter((symbol) => symbol.testCode === true).map(({ name }) => name)).toEqual(
      ["tests", "tests.Fake", "tests.Fake.get", "tests.check"],
    )
    expect(callEdges(ir)).toEqual(["rs:src/lib.rs#run -> rs:src/lib.rs#Real.get"])
  })
})
