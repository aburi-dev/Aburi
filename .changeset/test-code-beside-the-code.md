---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/lang-rust": minor
"@aburi/config": patch
"@aburi/cli": minor
---

A Rust test written in the file it tests is test code. Only a file's path said so, and Rust writes its unit tests under `#[cfg(test)]` beside the code, so every test added or edited was in the report's main sections, `--fail-on-scope non-test` counted it, and a call through a trait could resolve to the tests' fake.

A Symbol of a `#[test]` function (`#[tokio::test]`, `#[rstest]`, `#[bench]` and the like), or of an item under `#[cfg(test)]`, now carries `testCode: true` in the IR, and everything that reads `inTestFile` reads it the same way. `isTestCode` of `@aburi/types` asks for either. A language plugin sets it as `testCode` on the candidate. The default `testFiles` list gains `**/tests.rs`, the file `mod tests;` names.

The report's section is headed `🧪 Test code` instead of `🧪 Test files`, the Summary line ends `· N in test code`, and a tripped gate says `outside test code`. A script that matches the old words needs the new ones.
